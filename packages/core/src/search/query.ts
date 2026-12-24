import type { WorkRole, WorkStatus } from "../events.ts";
import { fold } from "../text.ts";
import { eachWord, wordsOfText } from "./tokens.ts";

/**
 * Zapytanie tak, jak pisze je autor:
 *
 *   latarnia mgła          każde słowo, w dowolnej odmianie
 *   "we mgle"              dokładnie te słowa, obok siebie
 *   -statek  -"biała noc"  bez tego słowa albo wyrażenia
 *   latar*                 słowa zaczynające się tak
 *   morze LUB ocean        jedno albo drugie (także OR i |)
 *   tytuł:burza            tylko w tytule
 *   w:Sennik               tylko w zbiorze o takiej nazwie (też zbiór:)
 *   #sen                   tylko z etykietą, która tak się zaczyna (też etykieta:)
 *   #"biała noc"           tylko z etykietą dokładnie o tej nazwie
 *   miejsce:Hel            tylko z takim miejscem pisania
 *   etap:szkic             tylko na tym etapie pracy: pomysł, szkic, redakcja, gotowe albo brak
 *   rola:notatka           tylko z tym miejscem w książce: rękopis, notatka albo odłożone
 *   data:2026-07  od:2026-01-15  do:2026-03    dzień, miesiąc albo rok
 *
 * Filtry z minusem wykluczają: -w:Kosz, -#szkic, -etap:gotowe, -rola:notatka.
 */

/** Jedno słowo albo dokładne wyrażenie do znalezienia. */
export interface Clause {
  /** Słowa małymi literami, tak jak je wpisano. */
  words: string[];
  /** W cudzysłowie: dokładne formy, obok siebie i w tej kolejności, bez odmiany i literówek. */
  exact: boolean;
  /** Ostatnie słowo jest początkiem słowa (gwiazdka albo pisanie w toku). */
  prefix: boolean;
  /** Tylko w tytule. */
  title: boolean;
}

export interface QueryFilters {
  /** Fragmenty nazw zbiorów (bez polskich znaków); tekst musi leżeć w którymś z nich. */
  shelves: string[];
  notShelves: string[];
  /** Etykiety; tekst musi mieć każdą. Wystarcza początek nazwy: autor pisze ją często do połowy. */
  tags: string[];
  /** Etykiety wpisane w cudzysłowie: liczy się cała nazwa, więc „sen” nie ściąga „sennika”. */
  exactTags: string[];
  notTags: string[];
  places: string[];
  /** Etapy pracy; tekst musi być na którymś z nich. `none` to tekst bez etapu. */
  statuses: (WorkStatus | "none")[];
  notStatuses: (WorkStatus | "none")[];
  /** Miejsca w książce; tekst musi mieć któreś z nich. Rękopisem jest każdy tekst, który nie jest notatką ani odłożonym. */
  roles: WorkRole[];
  notRoles: WorkRole[];
  /** Początek daty: RRRR, RRRR-MM albo RRRR-MM-DD. */
  on: string | null;
  from: string | null;
  to: string | null;
}

export interface ParsedQuery {
  /** Każda grupa musi pasować; w grupie wystarczy jedna z możliwości (LUB). */
  groups: Clause[][];
  excluded: Clause[];
  filters: QueryFilters;
  /** Nie ma czego szukać ani po czym filtrować. */
  empty: boolean;
}

const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const KEYS: Record<string, "shelf" | "title" | "tag" | "place" | "status" | "role" | "on" | "from" | "to"> = {
  w: "shelf",
  zbior: "shelf",
  tytul: "title",
  etykieta: "tag",
  miejsce: "place",
  etap: "status",
  rola: "role",
  data: "on",
  od: "from",
  do: "to",
};
const OR = new Set(["LUB", "OR", "|"]);

/**
 * Nazwy etapów i miejsc w książce tak, jak pokazuje je aplikacja, bez polskich znaków i w paru odmianach.
 * Wystarcza początek nazwy: każda zaczyna się inną literą, a autor w trakcie pisania ma już wynik.
 */
const STATUS_NAMES: readonly (readonly [string, WorkStatus | "none"])[] = [
  ["pomysl", "idea"],
  ["pomysly", "idea"],
  ["szkic", "draft"],
  ["szkice", "draft"],
  ["redakcja", "revision"],
  ["redakcji", "revision"],
  ["gotowe", "done"],
  ["gotowy", "done"],
  ["gotowa", "done"],
  ["brak", "none"],
];
const ROLE_NAMES: readonly (readonly [string, WorkRole])[] = [
  ["rekopis", "manuscript"],
  ["rekopisy", "manuscript"],
  ["notatka", "note"],
  ["notatki", "note"],
  ["notatek", "note"],
  ["odlozone", "cut"],
  ["odlozony", "cut"],
];
const named = <T>(names: readonly (readonly [string, T])[], value: string): T | null => {
  // Przecinek albo kropka przyklejone do nazwy („etap:gotowe, potem…”) nie robią z niej innego słowa.
  let end = value.length;
  while (end > 0 && ".,;:!?)".includes(value[end - 1] as string)) end--;
  const bare = value.slice(0, end);
  return bare ? (names.find(([name]) => name.startsWith(bare))?.[1] ?? null) : null;
};

interface Piece {
  negated: boolean;
  key: (typeof KEYS)[string] | null;
  /** Klucz tak, jak autor go wpisał: gdy wartość nic nie znaczy, wraca do zapytania jako zwykłe słowo. */
  word: string;
  value: string;
  quoted: boolean;
  /** Kawałek kończy zapytanie i nie ma po nim odstępu: autor może jeszcze pisać to słowo. */
  open: boolean;
}

function pieces(input: string): (Piece | "or")[] {
  const out: (Piece | "or")[] = [];
  const length = input.length;
  let i = 0;
  while (i < length) {
    if (/\s/.test(input[i] as string)) {
      i++;
      continue;
    }
    let negated = false;
    if (input[i] === "-" && i + 1 < length && !/\s/.test(input[i + 1] as string)) {
      negated = true;
      i++;
    }
    let key: Piece["key"] = null;
    let word = "";
    if (input[i] === "#") {
      key = "tag";
      i++;
    } else {
      const colon = /^(\p{L}{1,10}):(?=\S)/u.exec(input.slice(i, i + 12));
      const known = colon ? KEYS[fold(colon[1] as string)] : undefined;
      if (colon && known) {
        key = known;
        word = colon[1] as string;
        i += colon[0].length;
      }
    }
    let value = "";
    let quoted = false;
    let open = false;
    if (input[i] === '"' || input[i] === "„" || input[i] === "”" || input[i] === "“") {
      quoted = true;
      const close = input.slice(i + 1).search(/["”“]/);
      value = close < 0 ? input.slice(i + 1) : input.slice(i + 1, i + 1 + close);
      i = close < 0 ? length : i + close + 2;
    } else {
      const start = i;
      while (i < length && !/\s/.test(input[i] as string)) i++;
      value = input.slice(start, i);
      open = i === length;
    }
    if (!negated && key === null && !quoted && OR.has(value)) out.push("or");
    else if (value || quoted) out.push({ negated, key, word, value, quoted, open });
  }
  return out;
}

/** `typing`: ostatnie słowo traktuj jak początek słowa, bo autor jeszcze je pisze. */
export function parseQuery(input: string, typing = false): ParsedQuery {
  const groups: Clause[][] = [];
  const excluded: Clause[] = [];
  const filters: QueryFilters = { shelves: [], notShelves: [], tags: [], exactTags: [], notTags: [], places: [], statuses: [], notStatuses: [], roles: [], notRoles: [], on: null, from: null, to: null };
  let joinNext = false;

  const addClause = (clause: Clause, negated: boolean) => {
    if (clause.words.length === 0) return;
    if (negated) excluded.push(clause);
    else if (joinNext && groups.length > 0) (groups[groups.length - 1] as Clause[]).push(clause);
    else groups.push([clause]);
    joinNext = false;
  };

  for (const piece of pieces(input)) {
    if (piece === "or") {
      joinNext = groups.length > 0;
      continue;
    }
    const { key, negated, quoted } = piece;
    const value = piece.value.trim();
    // Wartość z samych znaków akcentu po ich zdjęciu jest pusta, a pusty filtr pasowałby do wszystkiego.
    const plain = fold(value);
    if (key === "shelf" && plain) {
      (negated ? filters.notShelves : filters.shelves).push(plain);
      continue;
    }
    if (key === "tag" && plain) {
      (negated ? filters.notTags : quoted ? filters.exactTags : filters.tags).push(plain);
      continue;
    }
    if (key === "place" && plain && !negated) {
      filters.places.push(plain);
      continue;
    }
    if (key === "status" && plain) {
      const status = named(STATUS_NAMES, plain);
      if (status) {
        (negated ? filters.notStatuses : filters.statuses).push(status);
        continue;
      }
    }
    if (key === "role" && plain) {
      const role = named(ROLE_NAMES, plain);
      if (role) {
        (negated ? filters.notRoles : filters.roles).push(role);
        continue;
      }
    }
    if ((key === "on" || key === "from" || key === "to") && !negated && DATE.test(value)) {
      filters[key] = value;
      continue;
    }
    // Klucz bez sensownej wartości (np. „od:wczoraj”, „etap:kiedyś”) jest zwykłym tekstem.
    const title = key === "title";
    if (quoted) {
      addClause({ words: wordsOfText(value), exact: true, prefix: false, title }, negated);
      continue;
    }
    const star = value.endsWith("*");
    // „etap” i „rola” to także zwykłe słowa: „rola:ojca” szuka obu, tak jak zanim stały się kluczami.
    const words = wordsOfText((key === "status" || key === "role") && !negated ? `${piece.word} ${value}` : value);
    words.forEach((word, index) => {
      const last = index === words.length - 1;
      // Pierwsza litera kolejnego słowa jeszcze nic nie znaczy: nie zawężaj nią wyników.
      if (typing && piece.open && last && !star && !negated && word.length < 2 && groups.length > 0) return;
      addClause({ words: [word], exact: false, prefix: last && (star || (typing && piece.open && !negated)), title }, negated);
    });
  }

  const hasFilter =
    filters.shelves.length + filters.notShelves.length + filters.tags.length + filters.exactTags.length + filters.notTags.length + filters.places.length > 0 ||
    filters.statuses.length + filters.notStatuses.length + filters.roles.length + filters.notRoles.length > 0 ||
    filters.on !== null ||
    filters.from !== null ||
    filters.to !== null;
  return { groups, excluded, filters, empty: groups.length === 0 && !hasFilter };
}

/**
 * Zapytanie po przyjęciu podpowiedzi: słowo `from` zamienione na `to`. Liczą się całe słowa, tak
 * jak widzi je wyszukiwarka, więc ten sam ciąg liter w środku dłuższego słowa zostaje nietknięty.
 */
export function replaceWord(input: string, from: string, to: string): string {
  let out = "";
  let rest = 0;
  eachWord(input, (word, start, end) => {
    if (word !== from) return;
    out += input.slice(rest, start) + to;
    rest = end;
  });
  return out + input.slice(rest);
}

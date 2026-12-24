import type { CardKind } from "./events.ts";
import { blankMarkup, lineReader } from "./markup.ts";
import { isStopword } from "./search/stopwords-pl.ts";
import { eachWord, stemsOf } from "./search/tokens.ts";
import type { Manuscript } from "./shelves.ts";
import type { Work } from "./state.ts";
import { marksOf } from "./style.ts";
import { fold } from "./text.ts";

/**
 * Karty postaci i miejsc.
 *
 * Karta to notatka książki, która mówi, o kim albo o czym jest. Nazwą jest jej tytuł, opisem
 * streszczenie, a resztą sam tekst. Tu jest to, co o kartach da się policzyć: gdzie w rękopisie pada
 * nazwa z karty. Liczenie działa na kopii biblioteki w przeglądarce; nic z niego nie trafia do dziennika
 * zdarzeń ani do Claude.
 */

export const CARD_KINDS: readonly CardKind[] = ["character", "place"];

/** Najwięcej innych nazw na jednej karcie i najdłuższa z nich. */
export const MAX_ALIASES = 20;
export const MAX_ALIAS = 100;

/** Lista innych nazw w kształcie, jaki przyjmuje dziennik: najwyżej `MAX_ALIASES` napisów do `MAX_ALIAS` znaków. */
export function isAliasList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_ALIASES && value.every((name) => typeof name === "string" && name.length <= MAX_ALIAS);
}

/**
 * Inne nazwy tak, jak zostają przy tekście: bez zbędnych odstępów, pustych pozycji i powtórzeń.
 * „Kantor” i „kantor” to dwie nazwy: pisana wielką literą liczy się tylko tak pisana.
 */
export function cleanAliases(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Inne nazwy z pliku albo z pola formularza: oczyszczone i przycięte do granic dziennika. */
export function boundedAliases(list: readonly string[]): string[] {
  return cleanAliases(list.map((name) => name.slice(0, MAX_ALIAS))).slice(0, MAX_ALIASES);
}

/** Rodzaj karty, o ile tekst jest kartą: notatką książki, która mówi, o kim albo o czym jest. */
export function cardKindOf(work: { role?: string; card?: CardKind }): CardKind | undefined {
  return work.role === "note" ? work.card : undefined;
}

/** Znaki, na których kończy się nazwa w tytule karty: „Witold, klient kantoru”, „Lena (kasjerka)”. */
const NAME_END = ",;:()[]/|–—";

/** Nazwa z tytułu karty: to, co stoi przed pierwszym dopowiedzeniem. */
export function cardName(title: string): string {
  let end = title.length;
  for (let at = 0; at < title.length; at++) {
    const char = title[at] as string;
    if (NAME_END.includes(char) || (char === "-" && title[at - 1] === " ")) {
      end = at;
      break;
    }
  }
  return title.slice(0, end).replace(/\s+/g, " ").trim();
}

/** Wszystkie nazwy karty: ta z tytułu, a po niej inne nazwy. */
export function namesOf(card: { title: string; aliases?: readonly string[] }): string[] {
  return cleanAliases([cardName(card.title), ...(card.aliases ?? [])]);
}

const VOWELS = "aąeęioóuy";
const isVowel = (letter: string | undefined) => letter !== undefined && VOWELS.includes(letter);
const DIGIT = /\p{N}/u;
/** Ruchome „e” w ostatniej sylabie: Paweł – Pawła, Marek – Marka, Kozioł – Kozła, Dworzec – Dworca. */
const MOBILE = /^(.*[^aąeęioóuy])(?:ie|io|e)([^aąeęioóuy]{1,2})$/;

/** Fraza dłuższa niż tyle słów jest liczona po swoim początku. */
const MAX_NAME_WORDS = 8;

/** Formy odmiany, o które pytamy stemmer: temat i końcówki, które do niego dochodzą. */
function paradigms(word: string): [base: string, endings: readonly string[]][] {
  const last = word[word.length - 1];
  const base = word.slice(0, -1);
  if (!isVowel(last)) {
    const endings = (stem: string) => ["a", "owi", /[kg]$/.test(stem) ? "iem" : "em", "u"];
    const out: [string, readonly string[]][] = [[word, endings(word)]];
    const mobile = MOBILE.exec(word);
    if (mobile) {
      const [, head = "", tail = ""] = mobile;
      out.push([head + tail, endings(tail)]);
      // „rz” przed ruchomym „e” wraca do „r”: Dworzec – Dworca, marzec – marca.
      if (head.endsWith("rz")) out.push([head.slice(0, -1) + tail, endings(tail)]);
    }
    return out;
  }
  // Ania – Ani, Anię; Maria – Marii, Marię.
  if (last === "a" && base.endsWith("i")) return [[base, ["", "i", "ę", "ą", "u"]]];
  if (last === "a") return [[base, [/[kg]$/.test(base) ? "i" : "y", "ę", "ą", "o"]]];
  // Kowalski – Kowalskiego; Stary – Starego; Tatry – Tatr, Tatrach.
  if (last === "i") return [[base, ["iego", "iemu", "im", "ich"]], [base, ["", "ach", "ami", "om"]]];
  if (last === "y") return [[base, ["ego", "emu", "ym", "ych"]], [base, ["", "ach", "ami", "om"]]];
  // Opole – Opola; Zakopane – Zakopanego; Mieszko – Mieszka; Katowice – Katowic, Katowicach; Bruno – Brunona.
  return [[base, ["a", "u", "em", "owi"]], [base, ["ego", "emu", "ym"]], [base, ["", "ach", "ami", "om"]], [`${word}n`, ["a", "owi", "em", "ie"]]];
}

/**
 * Celownik i miejscownik z wymianą spółgłoski: Marta – Marcie, Ada – Adzie, Olga – Oldze, Wit – Wicie.
 * Stemmer zna te wymiany, ale w krótkim słowie ich nie cofa, więc ta jedna forma liczy się co do litery.
 */
function softened(stem: string): string | null {
  const cut = (letters: number, ending: string) => stem.slice(0, stem.length - letters) + ending;
  if (stem.endsWith("st")) return cut(2, "ście");
  if (stem.endsWith("sł")) return cut(2, "śle");
  if (stem.endsWith("ch")) return cut(2, "sze");
  if (stem.endsWith("t")) return cut(1, "cie");
  if (stem.endsWith("d")) return cut(0, "zie");
  if (stem.endsWith("r")) return cut(0, "ze");
  if (stem.endsWith("ł")) return cut(1, "le");
  if (stem.endsWith("k")) return cut(1, "ce");
  if (stem.endsWith("g")) return cut(1, "dze");
  return /[nmbpwfsz]$/.test(stem) ? cut(0, "ie") : null;
}

/** Forma nazwy, którą stemmer bierze za inne słowo: „Adzie” przy „Ada”, „Mai” przy „Maja”. */
function softForm(word: string): string | null {
  const last = word[word.length - 1];
  if (!isVowel(last)) return softened(word);
  if (last !== "a") return null;
  const stem = word.slice(0, -1);
  return stem.endsWith("j") && isVowel(stem[stem.length - 2]) ? `${stem.slice(0, -1)}i` : softened(stem);
}

/** Końcówki z polskimi znakami i te same bez nich (dla słów, w których zdjęcie znaków przesuwa litery). */
function endings(list: string): { exact: ReadonlySet<string>; plain: ReadonlySet<string> } {
  const exact = new Set(list.split(" "));
  return { exact, plain: new Set([...exact].map(fold)) };
}

/** Końcówki, które stają w miejscu ostatniej samogłoski nazwy: Lena – Leny, Kowalski – Kowalskiego, Tatry – Tatrach. */
const AFTER_STEM = endings("a ą ę i o u y ie ii om em iem owi ami ach ów ego iego emu iemu ym im ych ich ymi imi ej iej zie ze zy");
/** Końcówki, które dochodzą do całej nazwy na samogłoskę: Zakopane – Zakopanego, Kowalski – Kowalskim, Bruno – Brunona. */
const AFTER_VOWEL: Record<string, readonly string[]> = { e: ["go", "mu", "m"], i: ["m", "ch", "mi"], y: ["m", "ch", "mi"], o: ["na", "nowi", "nem", "nie"] };
/** Wymiana ostatniej spółgłoski tematu razem z końcówką: Marta – Marcie, Agnieszka – Agnieszce, Olga – Oldze, Maja – Mai. */
const SHIFTED: Record<string, readonly string[]> = { t: ["cie"], k: ["ce", "cy"], g: ["dze"], j: ["i"] };
/** Końcówki, które dochodzą do nazwy na spółgłoskę: Witold – Witolda, Witoldowi; Noc – Nocą. */
const AFTER_CONSONANT = endings("a ą u e y i owi em ów om ami ach owie");
/** Końcówki po spółgłosce, która w odmianie mięknie: Wrocław – Wrocławia, Staś – Stasiowi, Łódź – Łodzią. */
const AFTER_SOFT = endings("ia ią iu iowi iem iom iami iach");

/**
 * Czy słowo tekstu może być formą nazwy. Wspólny rdzeń to za mało: stemmer daje go też słowom, które
 * tylko zaczynają się tak samo („Adam” przy „Ada”, „Tomasz” przy „Tom”, „Emilia” przy „Emil”, „Marcie”
 * przy „Maria”). Liczy się więc i to, co po wspólnym początku zostaje: ma być końcówką odmiany,
 * z jej polskimi znakami („Alę”, ale nie „Ale”). Gdzie odmiana zmienia środek słowa (Paweł – Pawła,
 * miasto – mieście), rozstrzyga sam rdzeń. Pomyłka w tę stronę daje się naprawić (autor dopisuje
 * formę do innych nazw), w drugą nie.
 */
function plausible(name: NameWord, word: string, folded: string): boolean {
  const mine = name.folded;
  if (folded === mine) return true;
  const exact = folded.length === word.length && mine.length === name.word.length;
  const rest = (from: number) => (exact ? word : folded).slice(from);
  const has = (set: { exact: ReadonlySet<string>; plain: ReadonlySet<string> }, ending: string) => (exact ? set.exact : set.plain).has(ending);
  const last = mine[mine.length - 1] as string;
  if (!isVowel(last)) {
    if (!folded.startsWith(mine)) return true;
    const ending = rest(mine.length);
    if (has(AFTER_CONSONANT, ending)) return true;
    if (ending === "zie") return last === "d";
    if (ending === "ze") return last === "r";
    // „Emilię” to nie Emil: po „l” nie ma ani „-ie”, ani zmiękczenia.
    if (ending === "ie") return last !== "l";
    if (ending === "iem" && (last === "k" || last === "g")) return true;
    return has(AFTER_SOFT, ending) && "wnszcpbmf".includes(last);
  }
  const stem = mine.slice(0, -1);
  if (folded.startsWith(stem)) {
    const ending = rest(stem.length);
    if (ending === "" || has(AFTER_STEM, ending)) return true;
    // „Wisła” – „Wiśle”, „Kowalski” – „Kowalskie”, ale nie „Ala” – „Ale” ani „Róża” – „róże”.
    if (ending === "e") return last !== "a" || (exact ? name.word[stem.length - 1] === "ł" : mine[stem.length - 1] === "l");
    return folded.startsWith(mine) && (AFTER_VOWEL[last]?.includes(rest(mine.length)) ?? false);
  }
  if (stem.length > 1 && folded.startsWith(stem.slice(0, -1))) {
    return SHIFTED[stem[stem.length - 1] as string]?.includes(rest(stem.length - 1)) ?? false;
  }
  return true;
}

/**
 * Rdzenie, jakie stemmer wyszukiwarki daje formom odmiany nazwy. Sam mianownik bywa dla niego czym
 * innym niż reszta odmiany („Adam” bierze za czasownik i zostawia „ad”, a „Adama” już nie), więc pytamy
 * o formy zależne, a mianownik liczy się co do litery. Rdzeń zostaje, gdy dają go co najmniej dwie formy.
 */
function formStems(word: string): string[] {
  const out: string[] = [];
  paradigms(word).forEach(([base, endings], index) => {
    const counts = new Map<string, number>();
    for (const ending of endings) for (const stem of stemsOf(base + ending)) counts.set(stem, (counts.get(stem) ?? 0) + 1);
    let best = 0;
    for (const count of counts.values()) if (count > best) best = count;
    // Odmiana zgadnięta źle (temat z ruchomym „e”, którego słowo nie ma) daje każdej formie inny rdzeń.
    const enough = index === 0 ? Math.min(2, best) : 2;
    for (const [stem, count] of counts) if (count >= enough && !out.includes(stem)) out.push(stem);
  });
  return out;
}

interface NameWord {
  word: string;
  /** To samo bez polskich znaków. */
  folded: string;
  /** Słowo pisane w nazwie wielką literą liczy się w tekście tylko tak pisane. */
  capital: boolean;
  /** Rdzenie form odmiany; pusto, gdy słowo liczy się tylko co do litery (liczba, inicjał, słowo pomocnicze). */
  stems: readonly string[];
  /** Forma z wymianą spółgłoski, która liczy się co do litery („Adzie”). */
  soft: string | null;
  /** Kropka skrótu za słowem („św. Jan”): może stać także w tekście. */
  dot: boolean;
  /** Słowa tekstu już sprawdzone: `OTHER`, `FORM` albo `HELPER`. */
  known: Map<string, number>;
}

/** Słowo tekstu wobec słowa z nazwy: inne słowo, jego forma albo forma, która jest też słowem pomocniczym („ani” przy „Ania”). */
const OTHER = 0;
const FORM = 1;
const HELPER = 2;

/** Tyle różnych słów pamięta jedna nazwa i jedna książka; po przekroczeniu pamięć zaczyna od nowa. */
const KNOWN_MAX = 50_000;

function wordsOfName(name: string): NameWord[] {
  const found: { word: string; start: number; end: number }[] = [];
  eachWord(name, (word, start, end) => {
    if (found.length < MAX_NAME_WORDS) found.push({ word, start, end });
  });
  return found.map(({ word, start, end }, index) => {
    const first = name[start] as string;
    const exact = word.length < 2 || DIGIT.test(word) || isStopword(word);
    return {
      word,
      folded: fold(word),
      // W nazwie z kilku słów pierwsze bywa wielkie tylko dlatego, że zaczyna tytuł: „Pan Kowalski”, „Za torami”.
      capital: first !== first.toLowerCase() && (found.length === 1 || index > 0),
      stems: exact ? [] : formStems(word),
      soft: exact ? null : softForm(word),
      dot: name[end] === ".",
      known: new Map(),
    };
  });
}

/** Czy słowo tekstu jest formą słowa z nazwy; wielkość liter i miejsce w zdaniu rozstrzyga `matchWord`. */
function formOf(name: NameWord, word: string): number {
  if (word === name.word || word === name.soft) return FORM;
  if (name.stems.length === 0) return OTHER;
  let known = name.known.get(word);
  if (known === undefined) {
    known = OTHER;
    const folded = fold(word);
    if (plausible(name, word, folded)) {
      for (const stem of stemsOf(word)) {
        if (!name.stems.includes(stem)) continue;
        // Polski znak w temacie odróżnia słowa, nie formy: „Łoś” to nie „los”.
        if (name.folded.startsWith(stem) && folded.startsWith(stem) && marksOf(name.word, stem.length) !== marksOf(word, stem.length)) continue;
        known = isStopword(word) ? HELPER : FORM;
        break;
      }
    }
    if (name.known.size >= KNOWN_MAX) name.known.clear();
    name.known.set(word, known);
  }
  return known;
}

/** Jedna nazwa (z tytułu albo z innych nazw) i karty, które ją noszą. */
interface Name {
  /** Nazwa małymi literami: taką autor może dopisać, żeby liczyły się też miejsca pisane małą literą. */
  lower: string;
  words: NameWord[];
  cards: number[];
}

interface Matcher {
  exact: Map<string, Name[]>;
  stems: Map<string, Name[]>;
  /** Słowo tekstu → nazwy, które może zaczynać; null, gdy żadnej. Większość słów książki to null. */
  heads: Map<string, Name[] | null>;
  cards: number;
}

function matcherOf(cards: readonly { title: string; aliases?: readonly string[] }[]): Matcher {
  const names = new Map<string, Name>();
  cards.forEach((card, index) => {
    for (const text of namesOf(card)) {
      const words = wordsOfName(text);
      if (words.length === 0) continue;
      const key = words.map((word) => `${word.capital ? "^" : ""}${word.word}${word.dot ? "." : ""}`).join(" ");
      const known = names.get(key);
      if (known) {
        if (!known.cards.includes(index)) known.cards.push(index);
      } else names.set(key, { lower: text.toLowerCase(), words, cards: [index] });
    }
  });
  const exact = new Map<string, Name[]>();
  const stems = new Map<string, Name[]>();
  const put = (map: Map<string, Name[]>, key: string, name: Name) => {
    const list = map.get(key);
    if (list) list.push(name);
    else map.set(key, [name]);
  };
  for (const name of names.values()) {
    const head = name.words[0] as NameWord;
    put(exact, head.word, name);
    if (head.soft !== null) put(exact, head.soft, name);
    for (const stem of head.stems) put(stems, stem, name);
  }
  return { exact, stems, heads: new Map(), cards: cards.length };
}

/** Nazwy, których pierwszym słowem może być to słowo tekstu. */
function headsOf(matcher: Matcher, word: string): Name[] | null {
  const known = matcher.heads.get(word);
  if (known !== undefined) return known;
  const found: Name[] = [];
  const take = (names: Name[] | undefined) => {
    for (const name of names ?? []) if (!found.includes(name) && formOf(name.words[0] as NameWord, word) !== OTHER) found.push(name);
  };
  take(matcher.exact.get(word));
  for (const stem of stemsOf(word)) take(matcher.stems.get(stem));
  if (matcher.heads.size >= KNOWN_MAX) matcher.heads.clear();
  matcher.heads.set(word, found.length > 0 ? found : null);
  return found.length > 0 ? found : null;
}

const isSpace = (char: string | undefined) => char === " " || char === "\t" || char === "\u00A0";
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Słowo stoi w toku zdania: przed nim (pomijając odstępy i znaczniki wyróżnienia) jest słowo, przecinek albo zamknięty nawias. */
function midSentence(text: string, from: number): boolean {
  let at = from - 1;
  while (at >= 0 && (isSpace(text[at]) || text[at] === "*" || text[at] === "_")) at--;
  if (at < 0) return false;
  const before = text[at] as string;
  return before === "," || before === ";" || before === ")" || before === "”" || WORD_CHAR.test(before);
}

const NO = 0;
/** Pasuje wszystko poza wielkością litery: nazwa pisana wielką, słowo w tekście małą. */
const LOWER = 1;
const YES = 2;

/** Czy słowo tekstu w tym miejscu jest słowem z nazwy. */
function matchWord(name: NameWord, word: string, text: string, start: number): number {
  const form = formOf(name, word);
  if (form === OTHER) return NO;
  const first = text[start] as string;
  const capital = first !== first.toLowerCase();
  // „Ale” na początku zdania to nie Ala, a „ani” to nie Ania; liczy się dopiero pisane wielką literą w toku zdania.
  if (form === HELPER && !(capital && midSentence(text, start))) return NO;
  return name.capital && !capital ? LOWER : YES;
}

/** Między słowami jednej nazwy stoi w tekście tylko odstęp, łącznik albo apostrof (i kropka skrótu, jeśli ma ją nazwa). */
function joined(text: string, from: number, to: number, dot: boolean): boolean {
  if (to - from > 3) return false;
  for (let at = from; at < to; at++) {
    const char = text[at] as string;
    if (!(isSpace(char) || char === "-" || char === "'" || char === "’" || (dot && char === "."))) return false;
  }
  return true;
}

export interface CardHits {
  /** Ile miejsc w tekście; imię i nazwisko obok siebie to jedno miejsce. */
  count: number;
  /** Położenie pierwszego miejsca w treści. */
  at: number;
}

interface Scan {
  /** Numer karty → miejsca. */
  hits: Map<number, CardHits>;
  /** Numer karty → nazwa małymi literami → miejsca, w których nazwa pisana wielką literą stoi w tekście małą. */
  lower: Map<number, Map<string, number>>;
}

function scan(text: string, matcher: Matcher): Scan {
  const hits = new Map<number, CardHits>();
  const lower = new Map<number, Map<string, number>>();
  if (matcher.exact.size === 0) return { hits, lower };
  const words: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  eachWord(text, (word, start, end) => {
    words.push(word);
    starts.push(start);
    ends.push(end);
  });
  /** Numer słowa, przed którym skończyło się ostatnie miejsce karty, i słowo, przy którym kartę ostatnio policzono. */
  const lastEnd = new Int32Array(matcher.cards).fill(-1);
  const countedAt = new Int32Array(matcher.cards).fill(-1);
  const total = words.length;
  let at = 0;
  while (at < total) {
    const candidates = headsOf(matcher, words[at] as string);
    if (candidates === null) {
      at++;
      continue;
    }
    let best = 0;
    let winners: Name[] | null = null;
    let near: Name[] | null = null;
    for (const name of candidates) {
      const size = name.words.length;
      if (at + size > total) continue;
      let verdict = YES;
      for (let index = 0; index < size && verdict !== NO; index++) {
        const here = at + index;
        if (index > 0 && !joined(text, ends[here - 1] as number, starts[here] as number, (name.words[index - 1] as NameWord).dot)) verdict = NO;
        else verdict = Math.min(verdict, matchWord(name.words[index] as NameWord, words[here] as string, text, starts[here] as number));
      }
      if (verdict === YES) {
        if (size > best) {
          best = size;
          winners = [name];
        } else if (size === best) winners?.push(name);
      } else if (verdict === LOWER) {
        if (near) near.push(name);
        else near = [name];
      }
    }
    if (winners === null) {
      for (const name of near ?? []) {
        for (const card of name.cards) {
          const known = lower.get(card) ?? new Map<string, number>();
          lower.set(card, known);
          known.set(name.lower, (known.get(name.lower) ?? 0) + 1);
        }
      }
      at++;
      continue;
    }
    for (const name of winners) {
      for (const card of name.cards) {
        if (countedAt[card] === at) continue;
        countedAt[card] = at;
        // „Witold Kowalski” przy nazwach „Witold” i „Kowalski” to jedno miejsce, nie dwa.
        const glued = lastEnd[card] === at && at > 0 && joined(text, ends[at - 1] as number, starts[at] as number, false);
        lastEnd[card] = at + best;
        if (glued) continue;
        const known = hits.get(card);
        if (known) known.count++;
        else hits.set(card, { count: 1, at: starts[at] as number });
      }
    }
    // Najdłuższa nazwa zabiera swoje słowa: „Jan Nowak” nie jest już miejscem dla samego „Jana”.
    at += best;
  }
  return { hits, lower };
}

/** Rozdział, w którym pada nazwa z karty. */
export interface CardChapter extends CardHits {
  work: Work;
  /** Numer rozdziału w kolejności opowiadania. */
  number: number;
}

/** Postać albo miejsce w jednym rozdziale. */
export interface ChapterCard extends CardHits {
  card: Work;
  kind: CardKind;
}

export interface CardView {
  work: Work;
  kind: CardKind;
  /** Nazwy, po których karta jest szukana w rękopisie. */
  names: string[];
  /** Rozdziały rękopisu, w których nazwa pada, w kolejności opowiadania. */
  chapters: CardChapter[];
  /** Miejsca w całym rękopisie. */
  total: number;
  /**
   * Nazwy pisane na karcie wielką literą, które w rękopisie stoją też małą („Kantor” i „w kantorze”):
   * tych miejsc karta nie liczy, dopóki autor nie dopisze nazwy małą literą.
   */
  lower: { name: string; count: number }[];
}

export interface Cast {
  characters: CardView[];
  places: CardView[];
  /** Notatki, które nie są kartami. */
  notes: Work[];
  /** Postaci i miejsca rozdziału, od najczęściej wymienianych. */
  byChapter: Map<string, ChapterCard[]>;
}

/**
 * Treść do liczenia nazw: tej samej długości, więc położenia zostają, a uwagi na marginesie, adresy odnośników
 * i obrazy zastępują w niej spacje. Nazwa w uwadze nie pada w książce: czytelnik jej tam nie zobaczy.
 */
function readableCopy(text: string): string {
  if (!text.includes("%%") && !text.includes("[")) return text;
  const role = lineReader();
  return text
    .split("\n")
    .map((line) => {
      const { kind } = role(line);
      return kind === "code" || kind === "fence" ? line : blankMarkup(line);
    })
    .join("\n");
}

/** Ostatnio liczone książki: rozdział, który się nie zmienił, nie jest czytany drugi raz. */
const remembered = new Map<string, { matcher: Matcher; scans: WeakMap<Work, Scan> }>();
const REMEMBERED_MAX = 6;

function recall(signature: string, cards: readonly Work[]): { matcher: Matcher; scans: WeakMap<Work, Scan> } {
  const known = remembered.get(signature);
  if (known) {
    // Ostatnio używana idzie na koniec kolejki.
    remembered.delete(signature);
    remembered.set(signature, known);
    return known;
  }
  const fresh = { matcher: matcherOf(cards), scans: new WeakMap<Work, Scan>() };
  remembered.set(signature, fresh);
  if (remembered.size > REMEMBERED_MAX) remembered.delete(remembered.keys().next().value as string);
  return fresh;
}

/**
 * Karty książki i miejsca, w których ich nazwy padają w rękopisie.
 *
 * Liczą się rozdziały rękopisu (bez kosza, notatek i odłożonych), w kolejności opowiadania. Nazwa
 * w odmianie liczy się tak samo jak w mianowniku; nazwa z kilku słów tylko jako całość. Tam, gdzie
 * pasuje kilka nazw naraz, wygrywa najdłuższa.
 */
export function castOf(book: Pick<Manuscript, "items" | "notes">): Cast {
  const cards = book.notes.filter((note) => note.card !== undefined);
  const cast: Cast = { characters: [], places: [], notes: book.notes.filter((note) => note.card === undefined), byChapter: new Map() };
  if (cards.length === 0) return cast;
  const views: CardView[] = cards.map((work) => ({ work, kind: work.card as CardKind, names: namesOf(work), chapters: [], total: 0, lower: [] }));
  const { matcher, scans } = recall(JSON.stringify(views.map((view) => view.names)), cards);
  const lower = views.map(() => new Map<string, number>());
  for (const item of book.items) {
    if (item.type !== "chapter") continue;
    let found = scans.get(item.work);
    if (!found) {
      found = scan(readableCopy(item.work.text), matcher);
      scans.set(item.work, found);
    }
    const here: ChapterCard[] = [];
    for (const [index, hit] of found.hits) {
      const view = views[index] as CardView;
      view.chapters.push({ work: item.work, number: item.number, count: hit.count, at: hit.at });
      view.total += hit.count;
      here.push({ card: view.work, kind: view.kind, count: hit.count, at: hit.at });
    }
    for (const [index, names] of found.lower) {
      const known = lower[index] as Map<string, number>;
      for (const [name, count] of names) known.set(name, (known.get(name) ?? 0) + count);
    }
    if (here.length > 0) cast.byChapter.set(item.work.id, here.sort((a, b) => b.count - a.count || a.card.title.localeCompare(b.card.title, "pl")));
  }
  views.forEach((view, index) => {
    // Nazwa, którą autor ma już wpisaną małą literą, liczy te miejsca sama.
    view.lower = [...(lower[index] as Map<string, number>)].filter(([name]) => !view.names.includes(name)).map(([name, count]) => ({ name, count }));
    (view.kind === "character" ? cast.characters : cast.places).push(view);
  });
  return cast;
}

/**
 * Znajdź i zamień w wielu tekstach naraz: rodzina form jednego słowa albo dosłowna fraza, lista miejsc
 * i tekst po zamianie. To czysta część narzędzia „Znajdź i zamień w książce”; nic stąd nie pisze do biblioteki.
 *
 * Książka bywa długa, a tekst dowolnie dziwny, więc wszystko tu jest liniowe względem długości tekstu
 * (długa książka i złośliwe wiersze w `replace.test.ts`). Tam, gdzie wyrażenie musiałoby się cofać po
 * długim ciągu (kod w grawisach, adres w nawiasie, adres poczty), tekst czyta pętla.
 */
import { scanMarks } from "./markup.ts";
import { eachWord, normalizeWord, stemsOf } from "./search/tokens.ts";
import { lineSentences, marksOf } from "./style.ts";
import { fold } from "./text.ts";

/** Najdłuższe zapytanie i najdłuższy zamiennik: dłuższych nikt nie wpisuje, a oba trafiają do opisu wersji. */
export const MAX_REPLACE_QUERY = 200;

/** Dłuższy ciąg liter nie jest słowem do odmieniania (tak samo jak w wyszukiwarce): szuka się go dosłownie. */
const MAX_FAMILY_WORD = 40;

/** Znak, którego w tekście autora nie ma: stoi w kopii do szukania tam, gdzie nie wolno niczego znaleźć. */
const FILL = "\u0000";

export type ReplaceQuery =
  | { kind: "empty" }
  /** Jedno słowo: szukana jest cała rodzina jego form. */
  | { kind: "word"; word: string }
  /** Kilka słów albo znaki spoza słowa: szukane dosłownie. */
  | { kind: "phrase"; phrase: string };

/** Rozbiera to, co autor wpisał w pole „Znajdź”. */
export function parseReplaceQuery(raw: string): ReplaceQuery {
  const text = raw
    .replaceAll(FILL, "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, MAX_REPLACE_QUERY);
  if (!text) return { kind: "empty" };
  let words = 0;
  let whole = false;
  eachWord(text, (_word, start, end) => {
    words++;
    whole = start === 0 && end === text.length;
  });
  return words === 1 && whole && text.length <= MAX_FAMILY_WORD ? { kind: "word", word: text } : { kind: "phrase", phrase: text };
}

/** Tekst do przeszukania: treść rozdziału, tytuł albo streszczenie. */
export interface ReplaceSource {
  id: string;
  text: string;
  /** Zwykły napis, nie Markdown (tytuł, streszczenie): nic w nim nie jest kodem ani adresem. */
  plain?: boolean;
}

export interface ReplaceOptions {
  /** „Marta” i „marta” to różne słowa: każdy zapis ma własny wiersz, a zamiennik wchodzi tak, jak go wpisano. */
  caseSensitive?: boolean;
}

/**
 * Jak pewne jest, że forma należy do szukanego słowa: to samo słowo, ten sam rdzeń, albo tylko rdzeń
 * dodatkowy („Marcie” przy „Marta”, ale i „w marcie”) czy ruchome „e” („Pawła” przy „Paweł”).
 */
export type FormMatch = "exact" | "family" | "maybe";

export interface ReplaceForm {
  /** Klucz wiersza: forma małymi literami, a gdy wielkość liter ma znaczenie — dokładny zapis. */
  key: string;
  /**
   * Zapis pokazywany autorowi: najczęstszy spośród pisanych tak jak zapytanie (od małej litery, od wielkiej
   * albo wersalikami), a gdy takiego nie ma, najczęstszy w ogóle. Wielka litera na początku zdania nie robi
   * więc z rzeczownika imienia, a imię nie staje w wierszu małą literą. Przy remisie zapis, który padł pierwszy.
   */
  shown: string;
  count: number;
  match: FormMatch;
  /** Wszystkie zapisy tej formy z liczbą miejsc, od najczęstszego. */
  spellings: { text: string; count: number }[];
}

export interface ReplacePlace {
  from: number;
  to: number;
  /** Wiersz formy, do którego miejsce należy. */
  key: string;
  found: string;
}

export interface ReplaceScan {
  forms: ReplaceForm[];
  /** Miejsca w każdym źródle, w kolejności tekstu; źródła bez miejsc tu nie ma. */
  places: Map<string, ReplacePlace[]>;
  total: number;
}

// ——— Czego nie wolno ruszać: kod, adresy, znaczniki HTML ———

type Zone = readonly [from: number, to: number];

const MAYBE_LITERAL = /[`<@]|\]\(|\]:|\[\^|:\/\/|www\.|~~~/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** Adres strony pisany wprost i znacznik HTML razem z atrybutami (także adres w ostrych nawiasach). */
const URL_OR_TAG = /\b(?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>"„”]+|<\/?[a-zA-Z][^<>\n]*>/g;
/** Definicja odnośnika: „[nazwa]: adres”. Przypis („[^1]: …”) to zwykły tekst autora. */
const REFERENCE = /^ {0,3}\[(?!\^)[^\]\n]*\]:[ \t]*/;
/** Czy pierwszy wyraz po definicji odnośnika wygląda na adres, a nie na początek zdania. */
const ADDRESS = /^(?:<|[a-zA-Z][a-zA-Z0-9+.-]{1,20}:\S|www\.|\.{0,2}\/|#\S)|^\S*[\p{L}\p{N}]\.[a-zA-Z0-9]{1,8}(?:[/?#]\S*)?$/u;
const MAIL_LOCAL = /[\p{L}\p{N}._%+-]/u;
const MAIL_DOMAIN = /[\p{L}\p{N}.-]/u;

/** Wiersz, w którym podane kawałki zastąpił znak spoza pisma; kawałki idą po kolei i nie nachodzą na siebie. */
function fill(line: string, zones: readonly Zone[]): string {
  if (zones.length === 0) return line;
  const parts: string[] = [];
  let done = 0;
  for (const [from, to] of zones) {
    if (to <= from || from < done) continue;
    parts.push(line.slice(done, from), FILL.repeat(to - from));
    done = to;
  }
  parts.push(line.slice(done));
  return parts.join("");
}

/**
 * Kod między grawisami: zaczyna go ciąg grawisów, a kończy następny ciąg tej samej długości. Ciągi
 * liczy się raz, a zamknięcia szuka wskaźnik osobny dla każdej długości, więc tysiące grawisów
 * nie robią z tego kwadratu.
 */
function codeZones(line: string): Zone[] {
  const runs: { at: number; size: number }[] = [];
  for (let at = line.indexOf("`"); at >= 0; ) {
    let end = at + 1;
    while (line[end] === "`") end++;
    runs.push({ at, size: end - at });
    at = line.indexOf("`", end);
  }
  if (runs.length < 2) return [];
  const bySize = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const same = bySize.get(run.size);
    if (same) same.push(index);
    else bySize.set(run.size, [index]);
  });
  const cursors = new Map<number, number>();
  const zones: Zone[] = [];
  for (let index = 0; index < runs.length; ) {
    const open = runs[index] as { at: number; size: number };
    const same = bySize.get(open.size) as number[];
    let cursor = cursors.get(open.size) ?? 0;
    while (cursor < same.length && (same[cursor] as number) <= index) cursor++;
    cursors.set(open.size, cursor);
    if (cursor >= same.length) {
      index++;
      continue;
    }
    const close = runs[same[cursor] as number] as { at: number; size: number };
    zones.push([open.at, close.at + close.size]);
    index = (same[cursor] as number) + 1;
  }
  return zones;
}

/**
 * Adres odnośnika i obrazka: to, co stoi w nawiasie po „](”. Nawiasy w adresie liczą się parami; gdy raz
 * się nie domkną, dalej adres kończy pierwszy nawias zamykający, żeby wiersz był czytany tylko raz.
 */
function linkZones(line: string): Zone[] {
  const zones: Zone[] = [];
  const lastClose = line.lastIndexOf(")");
  let paired = true;
  for (let at = line.indexOf("]("); at >= 0 && at + 2 <= lastClose; ) {
    const start = at + 2;
    let end = -1;
    if (paired) {
      let depth = 1;
      for (let index = start; index <= lastClose; index++) {
        const char = line[index];
        if (char === "(") depth++;
        else if (char === ")" && --depth === 0) {
          end = index;
          break;
        }
      }
      if (end < 0) paired = false;
    }
    if (end < 0) end = line.indexOf(")", start);
    if (end < 0) break;
    zones.push([start, end]);
    at = line.indexOf("](", end + 1);
  }
  return zones;
}

/** Adresy poczty: od każdej małpy w lewo i w prawo, nigdy dalej niż do poprzedniego adresu. */
function mailZones(line: string): Zone[] {
  const zones: Zone[] = [];
  let bound = 0;
  for (let at = line.indexOf("@"); at >= 0; at = line.indexOf("@", at + 1)) {
    let left = at;
    while (left > bound && MAIL_LOCAL.test(line[left - 1] as string)) left--;
    let right = at + 1;
    while (right < line.length && MAIL_DOMAIN.test(line[right] as string)) right++;
    // Kropka i łącznik na końcu należą do zdania, nie do adresu.
    while (right > at + 1 && (line[right - 1] === "." || line[right - 1] === "-")) right--;
    if (left < at && line.slice(at + 1, right).includes(".")) {
      zones.push([left, right]);
      bound = right;
    } else {
      bound = at + 1;
    }
  }
  return zones;
}

/**
 * Etykiety przypisów, w zdaniu i na początku treści przypisu: łączą jedno z drugim, więc zamiana słowa
 * w jednej z nich zerwałaby przypis. Kod i adresy są już zasłonięte.
 */
function labelZones(line: string): Zone[] {
  const zones: Zone[] = [];
  for (const span of scanMarks(line)) if (span.kind === "ref") zones.push([span.from, span.to]);
  return zones;
}

function regexZones(line: string, pattern: RegExp): Zone[] {
  const zones: Zone[] = [];
  pattern.lastIndex = 0;
  for (let match = pattern.exec(line); match; match = pattern.exec(line)) zones.push([match.index, match.index + match[0].length]);
  return zones;
}

function maskLine(line: string): string {
  if (!MAYBE_LITERAL.test(line)) return line;
  let out = line.includes("`") ? fill(line, codeZones(line)) : line;
  const reference = REFERENCE.exec(out);
  if (reference) {
    const rest = out.slice(reference[0].length);
    const token = /^\S+/.exec(rest)?.[0] ?? "";
    if (token && ADDRESS.test(token)) out = fill(out, [[reference[0].length, reference[0].length + token.length]]);
  }
  if (out.includes("](")) out = fill(out, linkZones(out));
  if (out.includes("[^")) out = fill(out, labelZones(out));
  out = fill(out, regexZones(out, URL_OR_TAG));
  if (out.includes("@")) out = fill(out, mailZones(out));
  return out;
}

/**
 * Kopia tekstu do szukania: tej samej długości, a kod (między grawisami i w blokach), adresy odnośników,
 * adresy stron i poczty, etykiety przypisów oraz znaczniki HTML zastępuje w niej znak, którego nikt nie
 * wpisze. Tekst odnośnika, opis obrazu, treść przypisu, uwagi na marginesie, nagłówki, tabele i komentarze
 * zostają: to są słowa autora.
 */
export function maskLiterals(text: string): string {
  if (!MAYBE_LITERAL.test(text)) return text;
  const out: string[] = [];
  let fence: { char: string; size: number } | null = null;
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line);
    if (fence) {
      const run = mark?.[1] ?? "";
      if (run[0] === fence.char && run.length >= fence.size && line.slice((mark as RegExpExecArray)[0].length).trim() === "") fence = null;
      out.push(FILL.repeat(line.length));
      continue;
    }
    const run = mark?.[1] ?? "";
    // Blok w grawisach nie może mieć grawisu w opisie języka: taki wiersz to zwykły kod w wierszu.
    if (run && (run[0] === "~" || !line.slice((mark as RegExpExecArray)[0].length).includes("`"))) {
      fence = { char: run[0] as string, size: run.length };
      out.push(FILL.repeat(line.length));
      continue;
    }
    out.push(maskLine(line));
  }
  return out.join("\n");
}

// ——— Rodzina form ———

/** Ruchome „e” przed ostatnią spółgłoską rdzenia: Paweł – Pawła, Aleksander – Aleksandra, węgiel – węgla. */
const MOBILE_E = /i?e([lrn])$/;

/** Rdzenie słowa, a do nich rdzeń główny bez ruchomego „e”. */
function keysOf(word: string): string[] {
  const stems = stemsOf(word);
  const first = stems[0];
  if (!first) return [];
  const bare = first.length >= 5 ? first.replace(MOBILE_E, "$1") : first;
  return bare === first ? [...stems] : [...stems, bare];
}

/** Funkcja, która o każdym słowie tekstu mówi, czy należy do rodziny szukanego i jak pewnie. */
function familyOf(query: string): (word: string) => FormMatch | null {
  const target = normalizeWord(query);
  const stems = stemsOf(target);
  const keys = new Set(keysOf(target));
  const plain = fold(target);
  const known = new Map<string, FormMatch | null>();
  const classify = (word: string): FormMatch | null => {
    if (word === target) return "exact";
    const theirs = stemsOf(word);
    if (stems.length === 0 || theirs.length === 0) return null;
    const primary = theirs[0] === stems[0];
    const shared = primary ? stems[0] : keysOf(word).find((key) => keys.has(key));
    if (!shared) return null;
    // Słowa różne tylko polskim znakiem w temacie („sąd” i „sad”, „łaska” i „laska”) to różne słowa.
    if (plain.startsWith(shared) && fold(word).startsWith(shared) && marksOf(target, shared.length) !== marksOf(word, shared.length)) return null;
    return primary ? "family" : "maybe";
  };
  return (word) => {
    const cached = known.get(word);
    if (cached !== undefined) return cached;
    const match = classify(word);
    known.set(word, match);
    return match;
  };
}

// ——— Fraza dosłowna ———

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
const ODD_SPACE = /[\u00A0\u202F\t]/g;

/** Małe litery bez zmiany długości: położenia w kopii muszą zgadzać się z położeniami w tekście. */
function lowerSameLength(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  const parts: string[] = [];
  for (let at = 0; at < text.length; at += 4096) {
    let piece = "";
    for (const unit of text.slice(at, at + 4096).split("")) {
      const small = unit.toLowerCase();
      piece += small.length === 1 ? small : unit;
    }
    parts.push(piece);
  }
  return parts.join("");
}

/** Postać do porównywania frazy: twarda spacja i tabulator liczą się jak spacja. */
function comparable(text: string, caseSensitive: boolean): string {
  const spaced = text.replace(ODD_SPACE, " ");
  return caseSensitive ? spaced : lowerSameLength(spaced);
}

function phrasePlaces(masked: string, phrase: string, caseSensitive: boolean): Zone[] {
  const hay = comparable(masked, caseSensitive);
  const needle = comparable(phrase, caseSensitive);
  if (!needle) return [];
  const startsInWord = WORD_CHAR.test(needle[0] as string);
  const endsInWord = WORD_CHAR.test(needle[needle.length - 1] as string);
  const zones: Zone[] = [];
  for (let at = hay.indexOf(needle); at >= 0; ) {
    const end = at + needle.length;
    // Tylko całe słowa: fraza nie zaczyna się ani nie kończy w środku dłuższego słowa.
    const whole = !(startsInWord && at > 0 && WORD_CHAR.test(hay[at - 1] as string)) && !(end < hay.length && WORD_CHAR.test(hay[end] as string) && (endsInWord || /\p{M}/u.test(hay[end] as string)));
    if (whole) zones.push([at, end]);
    at = hay.indexOf(needle, whole ? end : at + 1);
  }
  return zones;
}

// ——— Szukanie ———

const ORDER: Record<FormMatch, number> = { exact: 0, family: 1, maybe: 2 };

/**
 * Szuka w podanych tekstach: dla słowa wszystkich form jego rodziny, dla frazy jej samej. Oddaje wiersze
 * form z liczbą miejsc i miejsca w każdym tekście. Zawsze całe słowa; kod i adresy są pomijane.
 */
export function scanReplace(sources: readonly ReplaceSource[], query: ReplaceQuery, options: ReplaceOptions = {}): ReplaceScan {
  const scan: ReplaceScan = { forms: [], places: new Map(), total: 0 };
  if (query.kind === "empty") return scan;
  const caseSensitive = options.caseSensitive === true;
  const drafts = new Map<string, { match: FormMatch; count: number; spellings: Map<string, number> }>();
  const classify = query.kind === "word" ? familyOf(query.word) : null;
  const phraseKey = query.kind === "phrase" ? comparable(query.phrase, caseSensitive) : "";

  for (const source of sources) {
    const masked = source.plain ? source.text : maskLiterals(source.text);
    const places: ReplacePlace[] = [];
    const add = (key: string, match: FormMatch, from: number, to: number) => {
      const found = source.text.slice(from, to);
      places.push({ from, to, key, found });
      const draft = drafts.get(key);
      if (draft) {
        draft.count++;
        draft.spellings.set(found, (draft.spellings.get(found) ?? 0) + 1);
      } else {
        drafts.set(key, { match, count: 1, spellings: new Map([[found, 1]]) });
      }
    };
    if (classify) {
      eachWord(masked, (word, from, to) => {
        if (to - from > MAX_FAMILY_WORD) return;
        const match = classify(word);
        if (match) add(caseSensitive ? source.text.slice(from, to) : word, match, from, to);
      });
    } else if (query.kind === "phrase") {
      for (const [from, to] of phrasePlaces(masked, query.phrase, caseSensitive)) add(phraseKey, "exact", from, to);
    }
    if (places.length > 0) {
      scan.places.set(source.id, places);
      scan.total += places.length;
    }
  }

  scan.forms = [...drafts.entries()]
    .map(([key, draft]): ReplaceForm => {
      const spellings = [...draft.spellings.entries()].map(([text, count]) => ({ text, count }));
      // Sortowanie jest stabilne, więc przy remisie zostaje zapis, który padł pierwszy.
      spellings.sort((a, b) => b.count - a.count);
      const shown = query.kind === "phrase" ? query.phrase : (spellings.find((spelling) => sameCasing(spelling.text, query.word)) ?? spellings[0])?.text;
      return { key, shown: shown ?? key, count: draft.count, match: draft.match, spellings };
    })
    .sort((a, b) => ORDER[a.match] - ORDER[b.match] || b.count - a.count || a.shown.localeCompare(b.shown, "pl"));
  return scan;
}

// ——— Wielkość liter ———

type Casing = "lower" | "capital" | "upper";

const cased = (char: string) => char.toLowerCase() !== char.toUpperCase();

/** Jak napis jest pisany: wersalikami, od wielkiej litery albo od małej. Napis bez liter nie mówi nic. */
function casingOf(text: string): Casing | null {
  let first: string | null = null;
  let letters = 0;
  let allUpper = true;
  for (const char of text) {
    if (!cased(char)) continue;
    first ??= char;
    letters++;
    if (char !== char.toUpperCase()) allUpper = false;
  }
  if (first === null) return null;
  if (allUpper && letters > 1) return "upper";
  return first === first.toUpperCase() ? "capital" : "lower";
}

/** Czy dwa napisy są pisane tak samo: oba wersalikami, oba od wielkiej litery albo oba od małej. */
export function sameCasing(a: string, b: string): boolean {
  return casingOf(a) === casingOf(b);
}

/** Zmienia pierwszą literę napisu; znaki przed nią (cudzysłów, cyfra) zostają. */
function withFirstLetter(text: string, change: (letter: string) => string): string {
  let at = 0;
  for (const char of text) {
    if (cased(char)) return text.slice(0, at) + change(char) + text.slice(at + char.length);
    at += char.length;
  }
  return text;
}

/**
 * Zamiennik w wielkości liter miejsca: marta → maria, Marta → Maria, MARTA → MARIA. Miarą jest zapis,
 * przy którym autor wpisał zamiennik (`reference`): miejsce pisane tak samo dostaje zamiennik bez zmian,
 * więc „kot” → „Mruczek” zostaje wielką literą, a „Jan” → „ojciec” małą. Na początku zdania zamiennik
 * i tak zaczyna się wielką literą.
 */
export function adaptCase(found: string, reference: string, replacement: string, sentenceStart = false): string {
  const place = casingOf(found);
  const typed = casingOf(reference);
  if (place === null || typed === null) return replacement;
  if (place === typed) return sentenceStart && place !== "lower" ? withFirstLetter(replacement, (letter) => letter.toUpperCase()) : replacement;
  if (place === "upper") return replacement.toUpperCase();
  if (place === "capital") return typed === "lower" ? withFirstLetter(replacement, (letter) => letter.toUpperCase()) : replacement;
  return typed === "upper" ? replacement.toLowerCase() : withFirstLetter(replacement, (letter) => letter.toLowerCase());
}

// ——— Propozycja zamiennika dla innej formy ———

const VOWEL = /^[aąeęioóuy]/;
/** Ostatnia głoska tematu, także pisana dwiema albo trzema literami. */
const UNITS = ["dzi", "dź", "dż", "dz", "ch", "cz", "sz", "rz", "ci", "si", "zi", "ni"];
const lastUnit = (stem: string) => UNITS.find((unit) => stem.endsWith(unit)) ?? stem.slice(-1);
/** Spółgłoski twarde: po każdej z nich te same końcówki stoją w tym samym zapisie. */
const HARD = new Set("bdfłmnprstwz");
const HARD_ENDINGS = new Set(["y", "a", "o", "ą", "ę", "om", "ami", "ach", "owi", "em", "ów"]);
/** Twarde, które przed „-ie” zostają sobą (Ewie, Annie); pozostałe się wymieniają (Marcie, Magdzie, Barbarze). */
const PLAIN_BEFORE_IE = new Set("bfmnpswz");
/** Temat z możliwym ruchomym „e”: Paweł – Pawła, ale Józef – Józefa, więc nie wiadomo. */
const MAYBE_MOBILE_E = /[^aąeęioóuy]i?e[^aąeęioóuy]$/;
/** Końcówka zaczynająca się spółgłoską zmiękczoną: -cie, -dzie, -nie, -le, -rze. */
const SOFTENED = /^(?:c|dz|n|s|z|l|rz)i?e/;

/**
 * Propozycja zamiennika dla innej formy tego samego słowa: nowy temat ze starą końcówką („Marta” → „Anna”,
 * więc „Marty” → „Anny”). Powstaje tylko wtedy, gdy nowe słowo kończy się tak samo jak szukane i końcówka
 * da się przenieść bez zgadywania pisowni; w pozostałych przypadkach `null`, a formę wpisuje autor.
 * To zawsze propozycja do obejrzenia, nigdy gotowa odpowiedź: polskiej odmiany nie da się wyliczyć z liter.
 */
export function proposeForm(query: string, replacement: string, form: string): string | null {
  const from = query.toLowerCase();
  const to = replacement.toLowerCase();
  const other = form.toLowerCase();
  if (!from || !to || !other || other === from) return null;
  let shared = 0;
  while (shared < from.length && shared < other.length && from[shared] === other[shared]) shared++;
  // Mniej niż połowa wspólnego początku to odmiana nieregularna (pies – psa): nie ma czego przenosić.
  if (shared < 2 || shared * 2 < from.length) return null;
  const stem = from.slice(0, shared);
  const oldTail = from.slice(shared);
  const tail = other.slice(shared);
  if (!to.endsWith(oldTail) || to.length <= oldTail.length) return null;
  const base = replacement.slice(0, replacement.length - oldTail.length);
  const baseLower = base.toLowerCase();
  const before = lastUnit(stem);
  const now = lastUnit(baseLower);
  const safe = (): boolean => {
    if (tail === "") return true;
    // Nowe słowo bez końcówki może gubić „e” w odmianie (Paweł – Pawła); tego nie widać w literach.
    if (oldTail === "" && MAYBE_MOBILE_E.test(baseLower)) return false;
    if (before === now) return true;
    if (!VOWEL.test(tail)) {
      // Końcówka z wymianą spółgłoski (Marta – Marcie, Tomek – Tomka) przechodzi na słowo o tym samym
      // zakończeniu (Agata – Agacie, Bartek – Bartka). Nie po „i”, które przed spółgłoską znika (Jasiek – Jaśka),
      // i nie po „s” ani „z”, gdy miękną razem z następną spółgłoską (Augusta – Auguście).
      if (oldTail === "" || baseLower.endsWith("i")) return false;
      return !(SOFTENED.test(tail) && /[sz]$/.test(baseLower));
    }
    if (oldTail === "a" && (tail === "ę" || tail === "ą")) return true;
    if (HARD.has(before) && HARD.has(now) && HARD_ENDINGS.has(tail)) return true;
    return tail === "ie" && PLAIN_BEFORE_IE.has(before) && PLAIN_BEFORE_IE.has(now) && !/[sz].$/.test(baseLower);
  };
  if (!safe()) return null;
  return base + (casingOf(replacement) === "upper" ? tail.toUpperCase() : tail);
}

// ——— Podgląd i zamiana ———

/** Na co zamienić formę i przy jakim zapisie autor to wpisał. */
export interface ReplaceRule {
  replacement: string;
  reference: string;
}

export interface ReplacePreview extends ReplacePlace {
  /** Co stanie w tym miejscu. */
  text: string;
  /** Miejsce ma już tę postać: zamiana niczego by tu nie zmieniła. */
  same: boolean;
  /** Zdanie przed miejscem i po nim, przycięte, gdy zdanie jest długie. */
  before: string;
  after: string;
}

const CONTEXT = 110;
const isLowSurrogate = (char: string | undefined) => char !== undefined && char >= "\uDC00" && char <= "\uDFFF";

function tailOf(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(-max);
  const space = cut.indexOf(" ");
  if (space >= 0 && space < max / 2) cut = cut.slice(space + 1);
  else if (isLowSurrogate(cut[0])) cut = cut.slice(1);
  return `…${cut}`;
}

function headOf(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  if (space > max / 2) cut = cut.slice(0, space);
  else if (isLowSurrogate(text[max])) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/**
 * Miejsca jednego tekstu z tym, co w nich stanie, i ze zdaniem wokół. Miejsca muszą iść w kolejności tekstu
 * (tak oddaje je `scanReplace`); miejsce, którego forma nie ma zamiennika, jest pomijane. Zdania każdego
 * akapitu liczą się raz, także gdy miejsc jest w nim kilkaset.
 */
export function previewReplace(text: string, places: readonly ReplacePlace[], rules: ReadonlyMap<string, ReplaceRule>, options: ReplaceOptions & { context?: number } = {}): ReplacePreview[] {
  const max = Math.max(10, options.context ?? CONTEXT);
  const out: ReplacePreview[] = [];
  let lineStart = 0;
  let lineEnd = -1;
  let spans: [number, number][] = [];
  let cursor = 0;
  for (const place of places) {
    const rule = rules.get(place.key);
    if (!rule) continue;
    if (place.from >= lineEnd || place.from < lineStart) {
      lineStart = text.lastIndexOf("\n", place.from - 1) + 1;
      const next = text.indexOf("\n", place.from);
      lineEnd = next < 0 ? text.length : next;
      spans = lineSentences(text.slice(lineStart, lineEnd));
      cursor = 0;
    }
    const at = place.from - lineStart;
    while (cursor < spans.length - 1 && at >= (spans[cursor] as [number, number])[1]) cursor++;
    const span = spans[cursor];
    const inside = span !== undefined && at >= span[0] && place.to - lineStart <= span[1];
    const from = inside ? lineStart + (span as [number, number])[0] : lineStart;
    const to = inside ? lineStart + (span as [number, number])[1] : lineEnd;
    // Ze zdania czyta się tylko okolicę miejsca: zdanie bez końca nie może kosztować tyle, ile ma znaków, przy każdym miejscu.
    const leadFrom = Math.max(from, place.from - 4 * max);
    const lead = text.slice(leadFrom, place.from);
    const restTo = Math.min(to, place.to + 4 * max);
    const rest = text.slice(place.to, restTo);
    // Początek zdania: przed miejscem nie ma w zdaniu żadnej litery ani cyfry (myślnik i cudzysłów się nie liczą).
    const sentenceStart = leadFrom === from && !/[\p{L}\p{N}]/u.test(lead);
    const replaced = options.caseSensitive ? rule.replacement : adaptCase(place.found, rule.reference, rule.replacement, sentenceStart);
    out.push({ ...place, text: replaced, same: replaced === place.found, before: tailOf(leadFrom === from ? lead.trimStart() : lead, max), after: headOf(restTo === to ? rest.trimEnd() : rest, max) });
  }
  return out;
}

export interface ReplaceEdit {
  from: number;
  to: number;
  text: string;
}

/**
 * Tekst po zamianie wskazanych miejsc. Zamiennik wchodzi znak w znak, tak jak go wpisano: gwiazdki,
 * podkreślniki, grawisy i znak dolara nie mają tu żadnego znaczenia. Miejsca nie mogą na siebie nachodzić
 * ani wychodzić poza tekst; gdy tak jest, to błąd w liczeniu, a nie w tekście autora, więc funkcja rzuca.
 */
export function applyEdits(text: string, edits: readonly ReplaceEdit[]): string {
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  const parts: string[] = [];
  let done = 0;
  for (const edit of sorted) {
    if (!Number.isInteger(edit.from) || !Number.isInteger(edit.to) || edit.from < done || edit.to < edit.from || edit.to > text.length) throw new RangeError("Miejsca zamiany nachodzą na siebie albo wychodzą poza tekst.");
    parts.push(text.slice(done, edit.from), edit.text);
    done = edit.to;
  }
  parts.push(text.slice(done));
  return parts.join("");
}

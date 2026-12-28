import { WORD_CHAR, charClass, codeClass, isPair, pairClass } from "./chars.ts";
import type { LimitUnit, WorkLimit } from "./events.ts";
import { readerText, shownImages } from "./markup.ts";

const DIACRITICS = /[\u0300-\u036f]/g;

/** Sprowadza tekst do postaci porównywalnej: małe litery, bez polskich znaków. */
export function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(DIACRITICS, "").replace(/ł/g, "l");
}

/** Łącznik, apostrof prosty i drukarski: między literami nie dzielą słowa („biało-czerwony”, „d’Artagnan”). */
const isJoiner = (code: number): boolean => code === 0x2d || code === 0x27 || code === 0x2019;

/**
 * Liczba słów: ciągi liter i cyfr dowolnego alfabetu, sklejone pojedynczym łącznikiem albo apostrofem.
 * To samo liczy wyrażenie `[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*` z flagą `u`; tutaj tekst jest czytany raz,
 * znak po znaku (`chars.ts`), bo liczy się go przy każdym klawiszu i dla całej biblioteki przy starcie.
 * Zgodności z wyrażeniem pilnuje `test/chars.test.ts`, także na losowych napisach.
 */
export function countWords(text: string): number {
  const length = text.length;
  let count = 0;
  let inside = false;
  for (let at = 0; at < length; at++) {
    const code = text.charCodeAt(at);
    const pair = isPair(text, at, code);
    if ((pair ? pairClass(text, at) : codeClass(code)) === WORD_CHAR) {
      if (!inside) count++;
      inside = true;
    } else if (inside && !(isJoiner(code) && charClass(text, at + 1) === WORD_CHAR)) {
      inside = false;
    }
    if (pair) at++;
  }
  return count;
}

/**
 * Słowa, które trafią do złożonego pliku: bez uwag na marginesie. Stopka edytora, cele i statystyki
 * liczą wszystko, co autor napisał (`countWords`); to liczy okno składania.
 */
export function countReaderWords(text: string): number {
  return countWords(readerText(text));
}

/** Strona znormalizowana maszynopisu: tyle znaków ze spacjami liczą wydawnictwa i konkursy. */
export const PAGE_CHARS = 1800;

/** Znaki ze spacjami, jak w liczniku edytora tekstu: końce wierszy się nie liczą. */
export function countChars(text: string): number {
  let breaks = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 10 || code === 13) breaks++;
  }
  return text.length - breaks;
}

export const LIMIT_UNITS: readonly LimitUnit[] = ["words", "chars", "pages"];
/** Największy limit: tyle znaków przyjmuje jeden tekst, a w stronach — tyle, ile nikt nie napisze. */
export const MAX_LIMIT = 2_000_000;
export const MAX_LIMIT_PAGES = 10_000;

/** Powód, dla którego limit jest zły sam w sobie, albo `null`. */
export function limitError(limit: unknown): string | null {
  const { count, unit } = (limit !== null && typeof limit === "object" ? limit : {}) as Partial<WorkLimit>;
  if (!LIMIT_UNITS.includes(unit as LimitUnit)) return "Limit tekstu liczy się w słowach, znakach albo stronach.";
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return "Limit tekstu to liczba większa od zera.";
  if (unit === "pages") {
    // Dziesiąte części strony: tak samo dokładnie objętość pokazuje stopka edytora.
    if (count > MAX_LIMIT_PAGES || Math.abs(count * 10 - Math.round(count * 10)) > 1e-6) return "Limit w stronach to liczba od 0,1 do 10 000, najwyżej z jednym miejscem po przecinku.";
    return null;
  }
  if (!Number.isInteger(count) || count > MAX_LIMIT) return "Limit w słowach albo znakach to liczba całkowita od 1 do 2 000 000.";
  return null;
}

/** Stan tekstu wobec jego limitu. Strony przelicza się na znaki: to w nich widać, ile zostało. */
export interface LimitState {
  unit: "words" | "chars";
  used: number;
  max: number;
  /** Ile zostało do limitu; zero, gdy tekst go osiągnął albo przekroczył. */
  left: number;
  /** O ile tekst przekracza limit; zero, gdy się w nim mieści (także co do znaku). */
  over: number;
  /** Zajęta część limitu w procentach, najwyżej 100; sto dopiero wtedy, gdy limit jest pełny. */
  percent: number;
}

export function limitState(limit: WorkLimit, counts: { words: number; chars: number }): LimitState {
  const unit = limit.unit === "words" ? "words" : "chars";
  const max = limit.unit === "pages" ? Math.round(limit.count * PAGE_CHARS) : limit.count;
  const used = unit === "words" ? counts.words : counts.chars;
  return { unit, used, max, left: Math.max(0, max - used), over: Math.max(0, used - max), percent: max > 0 ? Math.min(100, Math.floor((used / max) * 100)) : 100 };
}

/** Największy cel rozdziału: tyle słów, ile najwyżej ma cel całej książki. */
export const MAX_CHAPTER_GOAL = 1_000_000;

/** Powód, dla którego cel rozdziału jest zły sam w sobie, albo `null`. Odstępy w liczbie są twarde: wąski komunikat jej nie łamie. */
export function chapterGoalError(goal: unknown): string | null {
  if (typeof goal !== "number" || !Number.isInteger(goal) || goal < 1 || goal > MAX_CHAPTER_GOAL) return "Cel rozdziału to liczba słów od 1 do 1\u00a0000\u00a0000.";
  return null;
}

/** Stan rozdziału wobec jego celu. Cel jest metą, nie sufitem: po jego osiągnięciu nic nie jest „za dużo”. */
export interface ChapterGoalState {
  words: number;
  goal: number;
  /** Ile słów brakuje do celu; zero, gdy rozdział go osiągnął. */
  left: number;
  reached: boolean;
  /** Napisana część celu w procentach, najwyżej 100; sto dopiero wtedy, gdy cel jest osiągnięty. */
  percent: number;
}

export function chapterGoalState(goal: number, words: number): ChapterGoalState {
  return { words, goal, left: Math.max(0, goal - words), reached: words >= goal, percent: goal > 0 ? Math.min(100, Math.floor((words / goal) * 100)) : 100 };
}

const counted = new WeakMap<object, number>();

/** Liczba słów utworu, liczona raz dla danej wersji tekstu. */
export function wordsOf(work: { text: string }): number {
  let count = counted.get(work);
  if (count === undefined) {
    count = countWords(work.text);
    counted.set(work, count);
  }
  return count;
}

/** Zapamiętuje policzone już słowa, żeby kolejna wersja nie liczyła tego samego tekstu drugi raz. */
export function rememberWords(work: { text: string }, count: number): void {
  counted.set(work, count);
}

/** Pytanie dziennika jednym wierszem: odstępy i łamania wiersza stają się jedną spacją, brzegi znikają. */
export function questionLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const plainStart = (text: string) =>
  text
    .replace(/^#{1,6}[ \t]+.*$/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Początek tekstu, w którym są same obrazy: ich opisy, a gdy żaden opisu nie ma, samo to, że to obraz. */
function imageStart(text: string): string {
  const shown = shownImages(text);
  if (shown.length === 0) return "";
  const said = plainStart(shown.map((image) => image.alt).filter(Boolean).join(" · "));
  return said || (shown.length === 1 ? "Obraz bez opisu" : "Obrazy bez opisu");
}

/**
 * Pierwsze zdanie lub dwa bez znaczników Markdown, do listy utworów. Uwagi na marginesie nie należą
 * do treści, więc początek ich nie pokazuje; tekst złożony z samych uwag pokazuje je, bo pusty nie jest.
 * Obraz nie jest słowami, więc też go tu nie ma; tekst z samych obrazów pokazuje ich opisy, nie znaczniki.
 */
export function excerpt(text: string, max = 140): string {
  const plain = plainStart(readerText(text)) || imageStart(text) || plainStart(text.replaceAll("%%", " "));
  return plain.length <= max ? plain : `${plain.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

const excerpts = new WeakMap<object, Map<number, string>>();

/**
 * Początek treści tekstu albo zapisku z biblioteki (`excerpt`), liczony raz dla danej wersji i długości.
 * Listy rysują się od nowa przy każdej zmianie stanu aplikacji, a `excerpt` czyta całą treść: bez tej pamięci
 * dziennik z kilkuset wpisami liczyłby je wszystkie przy każdym komunikacie i każdym oknie otwartym nad listą.
 * Tylko dla obiektów z biblioteki: te po powstaniu się nie zmieniają (`apply` zakłada nowy przy każdej zmianie).
 */
export function excerptOf(source: { readonly text: string }, max = 140): string {
  let known = excerpts.get(source);
  if (!known) {
    known = new Map();
    excerpts.set(source, known);
  }
  let start = known.get(max);
  if (start === undefined) {
    start = excerpt(source.text, max);
    known.set(max, start);
  }
  return start;
}

/**
 * Data RRRR-MM-DD, która istnieje w kalendarzu. Sam wzorzec przepuszcza 31 lutego, a `Date.parse`
 * po cichu robi z niego początek marca, więc dzień musi wrócić z daty taki sam, jaki do niej wszedł.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * Chwila w zapisie ISO 8601 (np. `2026-07-20T18:30:00.000Z` albo ze strefą `+02:00`). Zdarzenia
 * niosą tylko taki zapis: z niego powstają klucze śladu pisania i kolejność wersji.
 */
export function isIsoInstant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/.test(value) &&
    isIsoDate(value.slice(0, 10)) &&
    !Number.isNaN(Date.parse(value))
  );
}

/**
 * Tekst, w którym nigdy niczego nie było: bez tytułu, bez treści, bez wcześniejszych wersji
 * i bez niczego, co autor wpisał o nim sam (etykiety, streszczenie, godzina, miejsce, etap, limit, cel
 * rozdziału, inne nazwy na karcie). Taki wpis powstaje od samego kliknięcia „nowy”; nie ma w nim nic do odzyskania.
 * Rodzaj karty (postać, miejsce) to miejsce tekstu w książce, tak jak rola, a nie jego treść: pusta
 * karta jest tak samo pusta jak pusta notatka.
 */
export function isBlankWork(work: {
  title: string;
  text: string;
  revisionCount: number;
  tags: string[];
  synopsis?: string;
  time?: string;
  place?: string;
  status?: string;
  limit?: object;
  aliases?: readonly string[];
  goal?: number;
}): boolean {
  return (
    !work.text.trim() &&
    !work.title.trim() &&
    work.revisionCount <= 1 &&
    work.tags.length === 0 &&
    !work.synopsis?.trim() &&
    !work.time &&
    !work.place?.trim() &&
    !work.status &&
    !work.limit &&
    !work.aliases?.length &&
    !work.goal
  );
}

/** Godzina w postaci GG:MM. */
export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Tekst zapisku po przepisaniu zdjęcia albo nagrania. To, co autor zdążył sam dopisać, czekając na
 * wynik, zostaje nad przepisaną treścią; ponowne przepisanie tej samej treści niczego nie dubluje.
 */
export function joinTranscript(own: string, transcript: string): string {
  const mine = own.trim();
  const read = transcript.trim();
  if (!mine || mine === read) return transcript;
  if (!read || mine.includes(read)) return own;
  return `${mine}\n\n${read}`;
}

/** Nagłówek w treści: wiersz zaczynający się od `#`, poza blokiem kodu. */
export interface TextHeading {
  level: number;
  title: string;
  /** Początek wiersza nagłówka w treści. */
  from: number;
  /** Koniec tego, co pod nagłówkiem: początek następnego nagłówka tego samego albo wyższego poziomu, albo koniec treści. */
  end: number;
}

const HEADING_LINE = /^(#{1,6})[ \t]+(\S.*)$/;
const CODE_FENCE = /^ {0,3}(?:`{3,}|~{3,})/;

/**
 * Tytuł nagłówka bez krzyżyków, którymi Markdown pozwala go zamknąć (`# Tytuł #`). Pisane ręcznie, od końca:
 * wyrażenie z odstępami i krzyżykami na końcu liczyłoby długi wiersz odstępów w czasie kwadratowym.
 */
function headingTitle(raw: string): string {
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === " " || raw[end - 1] === "\t")) end--;
  let hashes = end;
  while (hashes > 0 && raw[hashes - 1] === "#") hashes--;
  // Zamknięciem są tylko krzyżyki po odstępie; „C#” zostaje tytułem.
  if (hashes < end && hashes > 0 && (raw[hashes - 1] === " " || raw[hashes - 1] === "\t")) end = hashes;
  while (end > 0 && (raw[end - 1] === " " || raw[end - 1] === "\t")) end--;
  return raw.slice(0, end) || raw.trim();
}

/** Nagłówki treści w kolejności, z zakresem, który każdy obejmuje. */
export function headingsOf(text: string): TextHeading[] {
  const found: TextHeading[] = [];
  /** Nagłówki, pod którymi wciąż jesteśmy; każdy następny tego samego albo wyższego poziomu je zamyka. */
  const open: TextHeading[] = [];
  let fenced = false;
  for (let from = 0; from <= text.length; ) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = text.slice(from, end).replace(/\r$/, "");
    if (CODE_FENCE.test(line)) fenced = !fenced;
    else if (!fenced) {
      const match = HEADING_LINE.exec(line);
      if (match) {
        const heading: TextHeading = { level: (match[1] as string).length, title: headingTitle(match[2] as string), from, end: text.length };
        while (open.length > 0 && (open[open.length - 1] as TextHeading).level >= heading.level) (open.pop() as TextHeading).end = from;
        open.push(heading);
        found.push(heading);
      }
    }
    from = end + 1;
  }
  return found;
}

/** Gdzie w tekście staje dopisek: na końcu, na początku albo na końcu tego, co pod nagłówkiem o tym numerze z `headingsOf`. */
export type AppendPlace = "end" | "start" | { under: number };

/**
 * Dopisuje zapisek do treści jako osobny akapit. Zwraca nową treść i miejsce, od którego dopisek się
 * zaczyna, żeby edytor mógł je pokazać. Nagłówek, którego w treści już nie ma, znaczy „na końcu”.
 */
export function appendText(text: string, addition: string, place: AppendPlace): { text: string; at: number } {
  const added = addition.trim();
  if (!added) return { text, at: text.length };
  if (place === "start") {
    // Puste wiersze z początku znikają, wcięcie pierwszego wiersza zostaje.
    let first = 0;
    for (let stop = text.indexOf("\n"); stop >= 0 && !text.slice(first, stop).trim(); stop = text.indexOf("\n", first)) first = stop + 1;
    const rest = text.slice(first);
    return { text: rest.trim() ? `${added}\n\n${rest}` : `${added}\n`, at: 0 };
  }
  const heading = place === "end" ? undefined : headingsOf(text)[place.under];
  const cut = heading ? heading.end : text.length;
  const before = text.slice(0, cut).trimEnd();
  const after = text.slice(cut);
  const at = before ? before.length + 2 : 0;
  return { text: `${before ? `${before}\n\n` : ""}${added}${after.trim() ? `\n\n${after}` : "\n"}`, at };
}

const INLINE_SPACE = new Set([" ", "\t"]);
/** Po tych znakach wstawka nie dostaje odstępu: otwierają cudzysłów albo nawias. */
const OPENING = new Set(["„", "‚", "«", "(", "["]);
/** Przed tymi znakami wstawka nie dostaje odstępu: kończą zdanie, cudzysłów albo nawias. */
const CLOSING = new Set([".", ",", ";", ":", "!", "?", "…", ")", "]", "”", "’", "»"]);
/**
 * Pusta para znaków, które same nie mówią, czy otwierają, czy zamykają: proste cudzysłowy i »«. Pierwszy z nich
 * otwiera tylko wtedy, gdy nie stoi za słowem: w „«Tak»|«Nie»” kursor jest między dwoma cytatami, nie w pustym.
 */
function emptyPair(text: string, pos: number): boolean {
  const before = text[pos - 1];
  const after = text[pos];
  if (!((before === '"' && after === '"') || (before === "'" && after === "'") || (before === "»" && after === "«"))) return false;
  return pos < 2 || /[\s([{—–]/.test(text[pos - 2] as string);
}
/**
 * Przed kursorem stoi w wierszu sam znacznik: cytatu, listy (także zagnieżdżonej, w cytacie i z polem wyboru),
 * nagłówka albo myślnik otwierający kwestię dialogu. To, co autor dyktuje, jest wtedy treścią tego wiersza.
 * Każdy człon zaczyna się innym znakiem niż odstęp, więc dopasowanie jest liniowe.
 */
const MARKER_ONLY = /^[ \t]*(?:(?:>[ \t]*)+(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?|#{1,6})?|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?|#{1,6}|[—–])$/;

/**
 * Wstawka w miejscu kursora: treść podyktowana do otwartego tekstu. W środku wiersza zostaje w zdaniu,
 * oddzielona odstępami; na pustym wierszu, na końcu i na początku akapitu staje jako osobny akapit.
 * `from` i `to` to miejsce samej wstawki w treści po wstawieniu `insert` w `at`.
 */
export function pieceAt(text: string, at: number, addition: string): { insert: string; from: number; to: number } {
  const added = addition.trim();
  const pos = Math.min(Math.max(0, Math.trunc(at) || 0), text.length);
  if (!added) return { insert: "", from: pos, to: pos };
  // Odstępy tuż przy kursorze nie decydują o tym, czy po tej stronie wiersza coś jest.
  let left = pos;
  while (left > 0 && INLINE_SPACE.has(text[left - 1] as string)) left--;
  let right = pos;
  while (right < text.length && INLINE_SPACE.has(text[right] as string)) right++;
  const textBefore = left > 0 && text[left - 1] !== "\n";
  const textAfter = right < text.length && text[right] !== "\n";
  const paired = left === pos && right === pos && pos > 0 && emptyPair(text, pos);
  const opened = textBefore && left === pos && (paired || OPENING.has(text[pos - 1] as string));
  let prefix: string;
  let suffix: string;
  if (textBefore && textAfter) {
    prefix = left < pos || opened ? "" : " ";
    suffix = right > pos || paired || CLOSING.has(text[pos] as string) ? "" : " ";
  } else if (textBefore && (opened || MARKER_ONLY.test(text.slice(text.lastIndexOf("\n", left - 1) + 1, left)))) {
    // Koniec wiersza zaczętego znacznikiem („- ”, „> ”, „## ”, „— ”) albo otwartym cudzysłowem: wstawka zostaje w tym wierszu.
    prefix = left < pos || opened ? "" : " ";
    suffix = "";
  } else {
    // Osobny akapit: pusty wiersz z każdej strony, po której jest jakaś treść.
    let before = 0;
    while (before < 2 && text[left - 1 - before] === "\n") before++;
    let after = 0;
    while (after < 2 && text[right + after] === "\n") after++;
    prefix = left === 0 ? "" : "\n".repeat(2 - before);
    suffix = right >= text.length ? "" : "\n".repeat(2 - after);
  }
  const from = pos + prefix.length;
  return { insert: `${prefix}${added}${suffix}`, from, to: from + added.length };
}

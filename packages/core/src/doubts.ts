import { charClass } from "./chars.ts";

/**
 * Miejsca do sprawdzenia w przepisanej treści. Przepisujący (polecenie w `apps/server/src/ai.ts`) stawia `[?]`
 * zaraz po słowie, którego nie jest pewien, a `[nieczytelne]` tam, gdzie nie odczytał nic. Te same znaki czyta
 * panel „Źródło” przy tekście i karta zapisku w Zebranych, więc rozpoznaje je jedno miejsce.
 *
 * Wszystko tu czyta tekst raz (`indexOf`, pętle po znakach): treść zapisku liczy się przy każdym naciśnięciu klawisza.
 */

/** Znak po niepewnym słowie. */
export const DOUBT_WORD = "[?]";
/** Znak w miejscu, którego przepisujący nie odczytał. */
export const DOUBT_GAP = "[nieczytelne]";

export interface Doubt {
  /** Początek i koniec samego znacznika. */
  from: number;
  to: number;
  /** `word`: niepewne słowo przed `[?]`; `gap`: miejsce nieodczytane. */
  kind: "word" | "gap";
  /**
   * Początek tego, czego znacznik dotyczy: słowa stojącego tuż przed `[?]`. Gdy słowa tam nie ma
   * (znacznik na początku wiersza, po znaku przestankowym) i przy `[nieczytelne]`, równy `from`.
   */
  start: number;
}

/** Znak, który łączy dwie części jednego słowa („biało-czerwony”, „vis-à-vis”, „d’Arc”). */
const JOINS = "-'’";

const isWordAt = (text: string, at: number): boolean => at >= 0 && charClass(text, at) !== 0;

/** Pozycja znaku, który kończy się tuż przed `end`: para zastępcza to jeden znak. */
function before(text: string, end: number): number {
  const low = text.charCodeAt(end - 1);
  if (low >= 0xdc00 && low <= 0xdfff && end >= 2) {
    const high = text.charCodeAt(end - 2);
    if (high >= 0xd800 && high <= 0xdbff) return end - 2;
  }
  return end - 1;
}

/** Początek słowa, które kończy się na `end`; gdy przed `end` nie stoi słowo, samo `end`. */
function wordStart(text: string, end: number): number {
  let at = end;
  while (at > 0) {
    const prev = before(text, at);
    if (isWordAt(text, prev)) {
      at = prev;
      continue;
    }
    // Łącznik albo apostrof należy do słowa tylko między jego częściami.
    if (at < end && JOINS.includes(text.charAt(prev)) && prev > 0 && isWordAt(text, before(text, prev))) {
      at = prev;
      continue;
    }
    break;
  }
  return at;
}

/** Wszystkie miejsca do sprawdzenia, w kolejności tekstu. */
export function doubtsOf(text: string): Doubt[] {
  const found: Doubt[] = [];
  let at = 0;
  for (;;) {
    const open = text.indexOf("[", at);
    if (open < 0) return found;
    if (text.startsWith(DOUBT_WORD, open)) {
      // Odstęp między słowem a znakiem zapytania to najwyżej spacje tego samego wiersza.
      let end = open;
      while (end > 0 && (text.charAt(end - 1) === " " || text.charAt(end - 1) === "\u00a0")) end--;
      const start = wordStart(text, end);
      found.push({ from: open, to: open + DOUBT_WORD.length, kind: "word", start: start < end ? start : open });
      at = open + DOUBT_WORD.length;
    } else if (text.startsWith(DOUBT_GAP, open)) {
      found.push({ from: open, to: open + DOUBT_GAP.length, kind: "gap", start: open });
      at = open + DOUBT_GAP.length;
    } else {
      at = open + 1;
    }
  }
}

const isSpace = (char: string) => char === " " || char === "\u00a0";

/**
 * Tekst bez odcinka `from`–`to`. Gdy po wycięciu zostałyby dwa odstępy obok siebie albo odstęp przed znakiem
 * przestankowym, jeden z nich też znika: „więcej [?], niż” daje „więcej, niż”, a nie „więcej , niż”.
 * `at` to miejsce po wycięciu.
 */
function cut(text: string, from: number, to: number): { text: string; at: number } {
  let start = from;
  let end = to;
  const prev = text.charAt(start - 1);
  const next = text.charAt(end);
  if (isSpace(prev) && !isWordAt(text, end)) start--;
  else if (isSpace(next) && (start === 0 || prev === "\n")) end++;
  return { text: text.slice(0, start) + text.slice(end), at: start };
}

/** Słowo było odczytane dobrze (albo nieodczytane miejsce ma zostać puste): sam znacznik znika. */
export function acceptDoubt(text: string, doubt: Doubt): { text: string; at: number } {
  return cut(text, doubt.from, doubt.to);
}

/**
 * Poprawka autora staje w miejscu niepewnego słowa razem z jego znacznikiem; przy `[nieczytelne]` w miejscu
 * znacznika. Pusta poprawka wycina słowo.
 */
export function replaceDoubt(text: string, doubt: Doubt, value: string): { text: string; at: number } {
  const word = value.trim();
  if (!word) return cut(text, doubt.start, doubt.to);
  return { text: text.slice(0, doubt.start) + word + text.slice(doubt.to), at: doubt.start + word.length };
}

/** To, czego znacznik dotyczy, bez niego: niepewne słowo, a przy `[nieczytelne]` nic. */
export function doubtedWord(text: string, doubt: Doubt): string {
  return text.slice(doubt.start, doubt.from).trimEnd();
}

export interface DoubtSnippet {
  before: string;
  /** Niepewne słowo ze znacznikiem albo sam znacznik. */
  marked: string;
  after: string;
}

/**
 * Miejsce do sprawdzenia z kawałkiem zdania po obu stronach, żeby dało się je rozpoznać bez szukania w tekście.
 * Sąsiedztwo to najwyżej `radius` znaków, obcięte na granicy słowa; łamanie wierszy staje się odstępem.
 */
export function doubtSnippet(text: string, doubt: Doubt, radius = 56): DoubtSnippet {
  const flat = (part: string) => part.replace(/\s+/g, " ");
  const left = Math.max(0, doubt.start - radius);
  let before = flat(text.slice(left, doubt.start));
  if (left > 0) {
    // Pierwsze słowo bywa ucięte w połowie: zaczynamy od następnego.
    const space = before.indexOf(" ");
    before = `…${space >= 0 && space < before.length - 1 ? before.slice(space + 1) : before}`;
  }
  const right = Math.min(text.length, doubt.to + radius);
  let after = flat(text.slice(doubt.to, right));
  if (right < text.length) {
    const space = after.lastIndexOf(" ");
    let end = space > 0 ? space : after.length;
    // Kropka albo przecinek tuż przed wielokropkiem wyglądałyby jak cztery kropki.
    while (end > 0 && " .,;:…".includes(after.charAt(end - 1))) end--;
    after = `${after.slice(0, end)}…`;
  }
  return { before: before.trimStart(), marked: text.slice(doubt.start, doubt.to), after: after.trimEnd() };
}

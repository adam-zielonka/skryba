import type { OutlineItem } from "./events.ts";
import { parseInline } from "./manuscript.ts";
import { type FootnoteDef, MAX_NOTE_LABEL, markupOf, noteKey, readerLine } from "./markup.ts";
import { manuscript } from "./shelves.ts";
import type { Library } from "./state.ts";
import { appendText, headingsOf } from "./text.ts";

/**
 * Przenoszenie treści między tekstami: podział w miejscu kursora, wycięcie zaznaczenia do osobnego
 * tekstu i dołączenie innego tekstu. Tutaj są same napisy; zdarzenia i ich kolejność ustala
 * `apps/web/src/lib/moves.ts`.
 *
 * Na szwie znika tylko odstęp: wszystko inne, co autor napisał, jest po podziale w jednej z części.
 * Dochodzi najwyżej znacznik, bez którego część zmieniłaby znaczenie: zamknięcie i otwarcie bloku
 * kodu albo znak listy lub cytatu przed drugą połową przeciętego wiersza.
 *
 * Przypis idzie za swoim odsyłaczem: jego treść stoi zwykle na końcu tekstu, więc sam podział zostawiłby
 * odsyłacz w jednej części, a treść w drugiej (`settleNotes`). Przy dołączaniu tekstu, w którym przypisy
 * mają te same etykiety, dołączane dostają nowe (`withFreeLabels`).
 *
 * Funkcje chodzą po treści liniowo, bez wyrażeń, które mogłyby się cofać: dzielony bywa właśnie tekst
 * za długi, żeby go zapisać.
 */

/** Najdłuższy tytuł, jaki przyjmuje biblioteka (`validate`). */
const MAX_TITLE = 300;
const CODE_FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const HEADING_LINE = /^#{1,6}[ \t]+(\S.*)$/;
/** Znak listy albo cytatu z odstępem po nim, a dalej początek treści wiersza. */
const LINE_MARK = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+|\s*>[ \t]?)\S/;
/** Sam znak listy, cytatu albo nagłówka, bez treści za nim. */
const BARE_MARK = /^\s*(?:[-*+]|\d{1,9}[.)]|>|#{1,6})[ \t]*$/;
/** Znaki, przed którymi nie stawia się odstępu. */
const CLOSING = /^[.,;:!?…)\]”»]/;
const SPACE = /\s/;

function clamp(text: string, at: number): number {
  return Math.min(Math.max(0, Math.trunc(at) || 0), text.length);
}

/** Wiersz, który może otwierać albo zamykać blok kodu; sprawdzany tylko wtedy, gdy zaczyna się jak taki. */
function fenceLine(text: string, from: number, end: number): string | null {
  const first = text.charCodeAt(from);
  // Spacja, odwrócony apostrof albo tylda: żaden inny wiersz nie jest granicą bloku kodu.
  if (first !== 32 && first !== 96 && first !== 126) return null;
  const line = text.slice(from, Math.min(end, from + 400)).replace(/\r$/, "");
  return CODE_FENCE.test(line) ? line : null;
}

interface Seam {
  /** Miejsce cięcia; nigdy w środku wiersza, który otwiera albo zamyka blok kodu. */
  at: number;
  /** Wiersz otwierający blok kodu, w którego środku wypada cięcie. */
  fence: string | null;
  /** Początek tego wiersza: po nim widać, czy dwa miejsca leżą w tym samym bloku. */
  fenceFrom: number;
}

/**
 * Gdzie naprawdę przeciąć treść. Kursor na wierszu otwierającym blok kodu tnie przed blokiem, na
 * zamykającym — za nim; tak samo tuż za otwarciem i tuż przed zamknięciem, bo inaczej po jednej
 * stronie zostałby pusty blok. Tylko cięcie między wierszami samego kodu dzieli blok na dwa.
 */
function seamAt(text: string, position: number): Seam {
  const at = clamp(text, position);
  let open: { line: string; from: number; end: number } | null = null;
  for (let from = 0; ; ) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const fence = fenceLine(text, from, end);
    if (at <= end) {
      const after = Math.min(text.length, end + 1);
      if (fence !== null) return { at: open ? after : from, fence: null, fenceFrom: -1 };
      if (!open) return { at, fence: null, fenceFrom: -1 };
      if (at === from && from === open.end) return { at: open.from, fence: null, fenceFrom: -1 };
      if (at === end && stop >= 0) {
        const next = text.indexOf("\n", after);
        const nextEnd = next < 0 ? text.length : next;
        if (fenceLine(text, after, nextEnd) !== null) return { at: Math.min(text.length, nextEnd + 1), fence: null, fenceFrom: -1 };
      }
      return { at, fence: open.line, fenceFrom: open.from };
    }
    if (fence !== null) open = open ? null : { line: fence, from, end: end + 1 };
    from = end + 1;
  }
}

/** Sam znak bloku kodu z wiersza, który go otwiera: bez nazwy języka. */
function fenceMark(line: string): string {
  return CODE_FENCE.exec(line)?.[0] ?? "```";
}

/** Początek wiersza, w którym leży `at`. */
function lineStartOf(text: string, at: number): number {
  return at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
}

/**
 * Skąd zaczyna się treść za szwem. Puste wiersze znikają, a pierwszy niepusty zostaje ze swoim wcięciem;
 * gdy cięcie wypadło w środku wiersza (`midLine`), znikają też odstępy przed jego dalszym ciągiem.
 * `sameLine` mówi, że treść zaczyna się jeszcze w przeciętym wierszu.
 */
function leadOf(text: string, from: number, midLine: boolean): { start: number; sameLine: boolean; breaks: number } {
  let lineStart = midLine ? -1 : from;
  let breaks = 0;
  let index = from;
  for (; index < text.length && SPACE.test(text[index] as string); index++) {
    if (text[index] !== "\n") continue;
    lineStart = index + 1;
    breaks++;
  }
  if (index >= text.length) return { start: text.length, sameLine: false, breaks };
  return lineStart < 0 ? { start: index, sameLine: true, breaks } : { start: lineStart, sameLine: false, breaks };
}

/** Część przed szwem w bloku kodu: blok dostaje zamknięcie. */
function closeFence(before: string, fence: string): string {
  return `${before}${before.endsWith("\n") ? "" : "\n"}${fenceMark(fence)}\n`;
}

/** Część za szwem w bloku kodu: blok otwiera się od nowa tym samym wierszem. Kod zostaje znak w znak. */
function reopenFence(text: string, at: number, fence: string): string {
  const midLine = at > 0 && text[at - 1] !== "\n";
  // Koniec przeciętego wiersza był jego zakończeniem, a nie pustym wierszem kodu.
  const skip = midLine && text[at] === "\n" ? 1 : midLine && text[at] === "\r" && text[at + 1] === "\n" ? 2 : 0;
  return `${fence}\n${text.slice(at + skip)}`;
}

export interface SplitParts {
  /** To, co zostaje w tekście: treść przed kursorem. */
  head: string;
  /** To, co odchodzi do nowego tekstu: treść za kursorem. */
  tail: string;
}

/** Przypis potrzebny w tej części, a leżący w drugiej: treści, które trzeba przenieść albo skopiować. */
function borrowed(here: string, there: string): FootnoteDef[] {
  if (!here.includes("[^") || !there.includes("[^")) return [];
  const mine = markupOf(here);
  const missing = new Set(mine.refs.filter((ref) => ref.state === "missing").map((ref) => noteKey(ref.label)));
  if (missing.size === 0) return [];
  // Liczy się pierwsza treść o danej etykiecie; powtórzona nie trafia do pliku i zostaje, gdzie jest.
  return markupOf(there).defs.filter((def) => def.state !== "duplicate" && missing.has(noteKey(def.label)));
}

/** Treść z wierszami przypisów dopisanymi na końcu, po pustym wierszu. */
function withDefinitions(text: string, source: string, defs: readonly FootnoteDef[]): string {
  if (defs.length === 0) return text;
  return `${[text.trimEnd(), ...defs.map((def) => source.slice(def.from, def.to).trimEnd())].filter(Boolean).join("\n\n")}\n`;
}

/** Treść bez wskazanych przypisów. Po wyjętym akapicie zostaje jeden odstęp, nie dwa. `at` to miejsce w treści, przeliczone na nową. */
function withoutDefinitions(text: string, defs: readonly FootnoteDef[], at: number): { text: string; at: number } {
  const pieces: string[] = [];
  let copied = 0;
  let moved = at;
  let spaced = true;
  for (const def of defs) {
    const from = lineStartOf(text, def.from);
    let to = Math.min(text.length, def.to + 1);
    // Pusty wiersz przed przypisem zostaje, więc te za nim odchodzą razem z nim. Przypis tuż za wyjętym
    // sąsiaduje z tym samym odstępem co on.
    if (from !== copied) spaced = text.slice(from - 2, from) === "\n\n";
    if (spaced) while (text[to] === "\n") to++;
    pieces.push(text.slice(copied, from));
    copied = to;
    if (at >= to) moved -= to - from;
    else if (at > from) moved -= at - from;
  }
  if (copied === 0) return { text, at };
  pieces.push(text.slice(copied));
  const kept = pieces.join("");
  const core = kept.trimEnd();
  // Odstęp, który dzielił treść od przypisów na jej końcu, nie dzieli już niczego.
  const out = core ? `${core}${kept.length > core.length || text.endsWith("\n") ? "\n" : ""}` : "";
  return { text: out, at: Math.min(moved, out.length) };
}

/**
 * Przypisy po podziale na dwie części: treść staje w tej, w której jest jej odsyłacz. Gdy odsyłacze są
 * w obu, każda dostaje swoją treść. Tekst bez przypisów wychodzi stąd bez zmian. `at` to miejsce
 * w pierwszej części, przeliczone.
 */
function settleNotes(first: string, second: string, at = 0): { first: string; second: string; at: number } {
  const forFirst = borrowed(first, second);
  const forSecond = borrowed(second, first);
  if (forFirst.length === 0 && forSecond.length === 0) return { first, second, at };
  // Ta część, z której treść odeszła, traci ją tylko wtedy, gdy sama nie ma do niej odsyłacza.
  const taken = (text: string, defs: readonly FootnoteDef[]) => {
    const keys = new Set(defs.map((def) => noteKey(def.label)));
    return markupOf(text).defs.filter((def) => def.state === "orphan" && keys.has(noteKey(def.label)));
  };
  // Najpierw odejmowanie, potem dopisywanie: położenia przypisów liczą się w częściach sprzed zmiany.
  const left = withoutDefinitions(first, taken(first, forSecond), at);
  const right = withoutDefinitions(second, taken(second, forFirst), 0);
  return { first: withDefinitions(left.text, second, forFirst), second: withDefinitions(right.text, first, forSecond), at: left.at };
}

/**
 * Dzieli treść w miejscu kursora. Pusta część znaczy, że po tej stronie kursora nie ma nic do
 * zostawienia albo do przeniesienia: także wtedy, gdy za kursorem stoją już tylko przypisy do treści przed nim.
 */
export function splitText(text: string, position: number): SplitParts {
  const { head, tail } = slice(text, position);
  const settled = settleNotes(head, tail);
  return { head: settled.first, tail: settled.second };
}

/** Sam podział, bez pytania o przypisy. */
function slice(text: string, position: number): SplitParts {
  const seam = seamAt(text, position);
  if (seam.fence !== null) return { head: closeFence(text.slice(0, seam.at), seam.fence), tail: reopenFence(text, seam.at, seam.fence) };
  const lineStart = lineStartOf(text, seam.at);
  const prefix = text.slice(lineStart, seam.at);
  // Kursor w samym wcięciu wiersza albo tuż za znakiem listy tnie przed wierszem: wcięcie i znak idą razem z nim.
  const midLine = prefix.trim() !== "" && !BARE_MARK.test(prefix);
  const cut = midLine ? seam.at : lineStart;
  const before = text.slice(0, cut).trimEnd();
  const lead = leadOf(text, cut, midLine);
  // Druga połowa przeciętej pozycji listy albo wiersza cytatu zostaje pozycją listy albo cytatem.
  const mark = lead.sameLine ? (LINE_MARK.exec(prefix)?.[1] ?? "") : "";
  return { head: before ? `${before}\n` : "", tail: `${mark}${text.slice(lead.start)}` };
}

/** Wiersz bez wyróżnień, w jednym kawałku. */
function plain(raw: string): string {
  return parseInline(raw)
    .map((inline) => inline.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Wyróżnienia i zamykające krzyżyki nie należą do tytułu. */
function plainTitle(raw: string): string {
  return plain(raw.replace(/[ \t]+#+[ \t]*$/, ""));
}

/**
 * Nagłówek, od którego zaczyna się treść: jego tytuł i treść bez tego wiersza. `null`, gdy treść zaczyna
 * się czymś innym albo nagłówek jest za długi na tytuł.
 */
export function leadingHeading(text: string): { title: string; rest: string } | null {
  const { start } = leadOf(text, 0, false);
  const stop = text.indexOf("\n", start);
  const end = stop < 0 ? text.length : stop;
  if (end - start > MAX_TITLE + 20) return null;
  const line = text.slice(start, end).replace(/\r$/, "");
  const match = HEADING_LINE.exec(line);
  if (!match) return null;
  // Tytuł jest zwykłym napisem: uwaga, przypis albo obraz z nagłówka zginęłyby razem z wierszem, więc on zostaje w treści.
  const marks = markupOf(line);
  if (marks.notes.length > 0 || marks.refs.length > 0 || marks.images.length > 0) return null;
  const title = plainTitle(match[1] as string);
  if (!title || title.length > MAX_TITLE) return null;
  return { title, rest: stop < 0 ? "" : text.slice(leadOf(text, stop + 1, false).start) };
}

/**
 * Tytuł dla dalszego ciągu tekstu, gdy sam go nie podaje: „Tytuł (2)”, po nim „Tytuł (3)”. `taken` to
 * tytuły, które w zbiorze już są. Tekst bez tytułu nie dostaje propozycji.
 */
export function nextPartTitle(title: string, taken: Iterable<string> = []): string {
  const current = title.trim();
  if (!current) return "";
  const numbered = /^(.*\S)\s*\((\d{1,4})\)$/.exec(current);
  const stem = numbered ? (numbered[1] as string) : current;
  const used = new Set([...taken].map((other) => other.trim()));
  for (let number = numbered ? Number(numbered[2]) + 1 : 2; ; number++) {
    const suffix = ` (${number})`;
    const next = `${stem.slice(0, MAX_TITLE - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(next)) return next;
  }
}

/** Czy treść to same przypisy (i puste wiersze). */
function onlyNotes(text: string): boolean {
  let at = 0;
  for (const def of markupOf(text).defs) {
    if (text.slice(at, def.from).trim() !== "") return false;
    at = def.to;
  }
  return at > 0 && text.slice(at).trim() === "";
}

/** Znak listy, cytatu albo nagłówka i kreska dialogu na początku wiersza: nie są słowami autora. */
const LINE_LEAD = /^\s*(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+|>[ \t]?|[—–][ \t]+)*/;

/**
 * Pierwszy wiersz treści tak, jak się go czyta: bez znaku listy, cytatu i nagłówka, bez kreski dialogu
 * i bez wyróżnień. Wiersz, który otwiera blok kodu, i wiersz z samą uwagą są pomijane. Po tych słowach autor poznaje, od czego
 * zaczyna się fragment. Z `max` wiersz jest skracany na granicy słowa.
 */
export function firstWords(text: string, max = Number.POSITIVE_INFINITY): string {
  let from = leadOf(text, 0, false).start;
  for (let lines = 0; from < text.length && lines < 20; lines++) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = fenceLine(text, from, end) === null ? plain(readerLine(text.slice(from, Math.min(end, from + 600))).replace(LINE_LEAD, "")) : "";
    if (line) return clip(line, max);
    from = end + 1;
  }
  return "";
}

function clip(words: string, max: number): string {
  if (words.length <= max) return words;
  const space = words.lastIndexOf(" ", max - 1);
  return `${words.slice(0, space > max / 3 ? space : max - 1).trimEnd()}…`;
}

/**
 * Tytuł dla wyciętego fragmentu: jego nagłówek albo pierwsze słowa. Długi początek kończy się tam, gdzie
 * kończy się zdanie, a gdy zdanie jest za długie — na ostatnim całym słowie. Kropka na końcu odpada.
 */
export function pieceTitle(piece: string, max = 60): string {
  const heading = leadingHeading(piece);
  if (heading) return heading.title;
  const words = firstWords(piece);
  const bare = (title: string) => (title.endsWith(".") && !title.endsWith("..") ? title.slice(0, -1) : title);
  if (words.length <= max) return bare(words);
  let sentence = -1;
  for (let index = 12; index < max; index++) if (".!?…".includes(words[index] as string) && words[index + 1] === " ") sentence = index + 1;
  return sentence > 0 ? bare(words.slice(0, sentence)) : clip(words, max);
}

export interface CutParts {
  /** Tekst bez wyciętego fragmentu. */
  rest: string;
  /** Wycięty fragment jako samodzielna treść. */
  piece: string;
  /** Miejsce w `rest`, w którym fragment był. */
  at: number;
}

/** Ile końców wiersza ma odstęp, w którym leży `at`: żaden (środek wiersza), jeden (wiersze) albo więcej (akapity). */
function breaksAt(text: string, at: number): number {
  let count = 0;
  for (let index = at - 1; index >= 0 && SPACE.test(text[index] as string); index--) if (text[index] === "\n") count++;
  for (let index = at; index < text.length && SPACE.test(text[index] as string); index++) if (text[index] === "\n") count++;
  return count;
}

/**
 * Skleja to, co zostało przed wyciętym fragmentem, z tym, co za nim. `breaks` mówi, co dzieliło fragment
 * od sąsiadów: nic (wyjęty ze środka wiersza), koniec wiersza albo pusty wiersz. `midLine`: to, co za
 * fragmentem, zaczyna się w środku wiersza, więc odstęp na jego początku nie jest wcięciem.
 */
function joinAround(left: string, right: string, breaks: number, midLine: boolean): { text: string; at: number } {
  const core = left.trimEnd();
  const lead = leadOf(right, 0, midLine);
  if (lead.start >= right.length) return { text: core ? `${core}\n` : "", at: core.length };
  if (!core) return { text: right.slice(lead.start), at: 0 };
  if (breaks === 0) {
    // Zdanie zrasta się, z jednym odstępem tam, gdzie były odstępy.
    const spaced = left.length > core.length || lead.start > 0;
    const glue = spaced && !CLOSING.test(right.slice(lead.start, lead.start + 1)) ? " " : "";
    return { text: `${core}${glue}${right.slice(lead.start)}`, at: core.length };
  }
  // Między akapitami zostaje jeden pusty wiersz, między wierszami listy — sam koniec wiersza.
  const glue = breaks >= 2 ? "\n\n" : "\n";
  return { text: `${core}${glue}${right.slice(lead.start)}`, at: core.length + glue.length };
}

/**
 * Wycina zaznaczenie z treści. Fragment staje się samodzielną treścią (blok kodu przecięty zaznaczeniem
 * jest w nim zamknięty i otwarty), a reszta zrasta się tak, jak zrosłaby się po skreśleniu fragmentu.
 */
export function cutText(text: string, from: number, to: number): CutParts {
  const start = seamAt(text, Math.min(from, to));
  const end = seamAt(text, Math.max(from, to));
  if (end.at <= start.at) return { rest: text, piece: "", at: start.at };
  const piece = slice(slice(text, end.at).head, start.at).tail;
  if (!piece.trim()) return { rest: text, piece: "", at: start.at };
  // Zaznaczone same przypisy idą tam, dokąd autor je wycina; w każdym innym fragmencie idą za odsyłaczami.
  const settled = (rest: string, at: number): CutParts => {
    if (onlyNotes(piece)) return { rest, piece, at };
    const parts = settleNotes(rest, piece, at);
    return { rest: parts.first, piece: parts.second, at: parts.at };
  };
  const before = text.slice(0, start.at);
  // Zaznaczenie w obrębie jednego bloku kodu: blok zostaje jednym blokiem, bez fragmentu.
  if (start.fence !== null && end.fence !== null && start.fenceFrom === end.fenceFrom) return settled(`${before}${text.slice(end.at)}`, start.at);
  const left = start.fence !== null ? closeFence(before, start.fence) : before;
  const right = end.fence !== null ? reopenFence(text, end.at, end.fence) : text.slice(end.at);
  // Po fragmencie zostaje większy z dwóch odstępów, które go otaczały, a nie ich suma: wiersz wyjęty z listy
  // nie zostawia w niej pustego wiersza, a akapit spomiędzy akapitów — dwóch. Granica bloku kodu, który
  // zaznaczenie przecięło, zawsze stoi w osobnym wierszu.
  const breaks = Math.max(breaksAt(text, start.at), breaksAt(text, end.at), start.fence !== null || end.fence !== null ? 1 : 0);
  const joined = joinAround(left, right, breaks, end.fence === null && text[end.at - 1] !== "\n");
  return settled(joined.text, joined.at);
}

/** Etykieta, której żaden z dwóch tekstów jeszcze nie ma: następny wolny numer albo ta sama nazwa z numerem. */
function freeLabel(label: string, used: Set<string>): string {
  let next = "";
  if (/^\d{1,9}$/.test(label)) for (let number = Number(label) + 1; !next; number++) next = used.has(String(number)) ? "" : String(number);
  else {
    for (let number = 2; !next; number++) {
      const suffix = `-${number}`;
      const candidate = `${label.slice(0, MAX_NOTE_LABEL - suffix.length)}${suffix}`;
      if (!used.has(noteKey(candidate))) next = candidate;
    }
  }
  used.add(noteKey(next));
  return next;
}

/**
 * Dołączany tekst z przypisami, które nie mieszają się z przypisami tego, do którego idzie. Ta sama
 * etykieta z inną treścią dostaje w dołączanym nową; z tą samą treścią (dwie połowy dawnego tekstu)
 * zostaje jeden przypis, ten, który już jest.
 */
function withFreeLabels(text: string, other: string): string {
  if (!text.includes("[^") || !other.includes("[^")) return other;
  const here = markupOf(text);
  const there = markupOf(other);
  const words = (source: string, def: FootnoteDef) => source.slice(def.body, def.to).replace(/\s+/g, " ").trim();
  const mine = new Map<string, string>();
  for (const def of here.defs) if (!mine.has(noteKey(def.label))) mine.set(noteKey(def.label), words(text, def));
  const used = new Set([...here.refs, ...here.defs, ...there.refs, ...there.defs].map((mark) => noteKey(mark.label)));
  const renamed = new Map<string, string>();
  /** Etykiety, których treść już w tym tekście jest: odsyłacze zostają, druga taka sama treść nie. */
  const spare = new Set<string>();
  for (const def of there.defs) {
    const key = noteKey(def.label);
    if (def.state === "duplicate" || !mine.has(key)) continue;
    if (mine.get(key) === words(other, def)) spare.add(key);
    else renamed.set(key, freeLabel(def.label, used));
  }
  if (renamed.size === 0 && spare.size === 0) return other;
  // Etykieta stoi za `[^` i w odsyłaczu, i na początku treści; miejsca idą po kolei, więc treść składa się raz.
  const marks = [...there.refs, ...there.defs].filter((mark) => renamed.has(noteKey(mark.label))).sort((a, b) => a.from - b.from);
  const pieces: string[] = [];
  let at = 0;
  for (const mark of marks) {
    const from = mark.from + 2;
    pieces.push(other.slice(at, from), renamed.get(noteKey(mark.label)) as string);
    at = from + mark.label.length;
  }
  pieces.push(other.slice(at));
  const next = pieces.join("");
  if (spare.size === 0) return next;
  // Zdejmowane treści trzeba znaleźć na nowo: zmiana etykiet mogła przesunąć ich położenia.
  const defs = markupOf(next).defs.filter((def) => def.state !== "duplicate" && spare.has(noteKey(def.label)));
  return withoutDefinitions(next, defs, 0).text;
}

/**
 * Dołącza treść innego tekstu na końcu, po pustym wierszu. Z `title` tamten tytuł zostaje nagłówkiem nad
 * dołączoną treścią, na poziomie najwyższych nagłówków tego tekstu. Przypisy o tych samych etykietach
 * nie mieszają się (`withFreeLabels`). `at` to miejsce, od którego zaczyna
 * się to, co doszło.
 */
export function joinText(text: string, other: string, title?: string): { text: string; at: number } {
  const levels = headingsOf(text).map((heading) => heading.level);
  const name = title?.replace(/\s+/g, " ").trim() ?? "";
  const heading = name ? `${"#".repeat(levels.length > 0 ? Math.min(...levels) : 1)} ${name}` : "";
  const joined = withFreeLabels(text, other);
  const addition = [heading, joined.slice(leadOf(joined, 0, false).start).trimEnd()].filter(Boolean).join("\n\n");
  // Niezamknięty blok kodu na końcu pochłonąłby wszystko, co dołączone.
  const open = seamAt(text, text.length);
  return appendText(open.fence !== null && text.trim() ? closeFence(text.trimEnd(), open.fence) : text, addition, "end");
}

/**
 * Konspekt książki, w którym rozdział `movedId` stoi tuż za rozdziałem `afterId`: w tej samej części
 * i przed wszystkim, co dotąd szło po nim, także przed rozdziałem, który leży w koszu i wróci na swoje
 * miejsce. `null`, gdy zbiór nie jest książką (konspekt ma tylko książka) albo któryś z nich nie jest
 * rozdziałem jej rękopisu.
 */
export function outlineAfter(lib: Library, shelf: string, afterId: string, movedId: string): OutlineItem[] | null {
  if (lib.shelves[shelf]?.kind !== "book") return null;
  const { chapters } = manuscript(lib, shelf);
  if (afterId === movedId || !chapters.some((work) => work.id === afterId) || !chapters.some((work) => work.id === movedId)) return null;
  const outline = lib.shelves[shelf]?.outline ?? [];
  const listed = new Set(outline.flatMap((entry) => ("work" in entry ? [entry.work] : [])));
  // Rozdziały, których konspekt jeszcze nie zna, stoją na końcu w kolejności powstania: zapisany konspekt mówi to wprost.
  const full: OutlineItem[] = [...outline, ...chapters.filter((work) => !listed.has(work.id)).map((work) => ({ work: work.id }))];
  const next: OutlineItem[] = [];
  let placed = false;
  for (const entry of full) {
    if ("work" in entry && entry.work === movedId) continue;
    next.push(entry);
    // Konspekt z powtórzonym rozdziałem liczy jego pierwsze wystąpienie, jak `manuscript`.
    if (placed || !("work" in entry) || entry.work !== afterId) continue;
    next.push({ work: movedId });
    placed = true;
  }
  return next;
}

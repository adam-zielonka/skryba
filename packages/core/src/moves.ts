import type { OutlineItem } from "./events.ts";
import { parseInline } from "./manuscript.ts";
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

/**
 * Dzieli treść w miejscu kursora. Pusta część znaczy, że po tej stronie kursora nie ma nic do
 * zostawienia albo do przeniesienia.
 */
export function splitText(text: string, position: number): SplitParts {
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
  const match = HEADING_LINE.exec(text.slice(start, end).replace(/\r$/, ""));
  if (!match) return null;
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

/** Znak listy, cytatu albo nagłówka i kreska dialogu na początku wiersza: nie są słowami autora. */
const LINE_LEAD = /^\s*(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+|>[ \t]?|[—–][ \t]+)*/;

/**
 * Pierwszy wiersz treści tak, jak się go czyta: bez znaku listy, cytatu i nagłówka, bez kreski dialogu
 * i bez wyróżnień. Wiersz, który otwiera blok kodu, jest pomijany. Po tych słowach autor poznaje, od czego
 * zaczyna się fragment. Z `max` wiersz jest skracany na granicy słowa.
 */
export function firstWords(text: string, max = Number.POSITIVE_INFINITY): string {
  let from = leadOf(text, 0, false).start;
  for (let lines = 0; from < text.length && lines < 20; lines++) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = fenceLine(text, from, end) === null ? plain(text.slice(from, Math.min(end, from + 600)).replace(LINE_LEAD, "")) : "";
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
  const piece = splitText(splitText(text, end.at).head, start.at).tail;
  if (!piece.trim()) return { rest: text, piece: "", at: start.at };
  const before = text.slice(0, start.at);
  // Zaznaczenie w obrębie jednego bloku kodu: blok zostaje jednym blokiem, bez fragmentu.
  if (start.fence !== null && end.fence !== null && start.fenceFrom === end.fenceFrom) return { rest: `${before}${text.slice(end.at)}`, piece, at: start.at };
  const left = start.fence !== null ? closeFence(before, start.fence) : before;
  const right = end.fence !== null ? reopenFence(text, end.at, end.fence) : text.slice(end.at);
  // Po fragmencie zostaje większy z dwóch odstępów, które go otaczały, a nie ich suma: wiersz wyjęty z listy
  // nie zostawia w niej pustego wiersza, a akapit spomiędzy akapitów — dwóch. Granica bloku kodu, który
  // zaznaczenie przecięło, zawsze stoi w osobnym wierszu.
  const breaks = Math.max(breaksAt(text, start.at), breaksAt(text, end.at), start.fence !== null || end.fence !== null ? 1 : 0);
  const joined = joinAround(left, right, breaks, end.fence === null && text[end.at - 1] !== "\n");
  return { rest: joined.text, piece, at: joined.at };
}

/**
 * Dołącza treść innego tekstu na końcu, po pustym wierszu. Z `title` tamten tytuł zostaje nagłówkiem nad
 * dołączoną treścią, na poziomie najwyższych nagłówków tego tekstu. `at` to miejsce, od którego zaczyna
 * się to, co doszło.
 */
export function joinText(text: string, other: string, title?: string): { text: string; at: number } {
  const levels = headingsOf(text).map((heading) => heading.level);
  const name = title?.replace(/\s+/g, " ").trim() ?? "";
  const heading = name ? `${"#".repeat(levels.length > 0 ? Math.min(...levels) : 1)} ${name}` : "";
  const addition = [heading, other.slice(leadOf(other, 0, false).start).trimEnd()].filter(Boolean).join("\n\n");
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

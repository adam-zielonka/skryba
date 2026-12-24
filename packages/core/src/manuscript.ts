/**
 * Składanie książki: z rozdziałów w Markdownie powstaje jeden plik
 * (Markdown, HTML do druku, EPUB, DOCX). Rozumiany jest ten zakres Markdownu,
 * którego używa edytor: nagłówki, akapity, cytaty, listy, wyróżnienia, przypisy
 * i przerwa między scenami (`***`). Uwagi na marginesie (`%% … %%`, `markup.ts`) do pliku nie trafiają.
 *
 * Przypisy (`[^etykieta]` i akapit `[^etykieta]: treść`) dostają numery w kolejności pierwszych
 * odsyłaczy, od jedynki w każdym rozdziale, i stają na jego końcu (blok `footnotes`). Wyjątki wynikają
 * z formatu: w pliku Worda są prawdziwymi przypisami dolnymi, które Word numeruje sam przez cały
 * dokument, a w jednym pliku Markdown etykieta musi być jedna, więc numery idą tam przez całą książkę.
 *
 * Obraz ze składu (`![opis](skryba:obraz/…)`) nie jest częścią zdania: staje pod akapitem, w którym go
 * wpisano, jako własny blok (`image`). Bajty podaje `BookSource.images`; obraz, którego tam nie ma
 * (nie dał się wczytać), zostawia w swoim miejscu opis. Opis jest tekstem zastępczym w EPUB i w Wordzie.
 */

import { type BookImage, base64, docxExtent, imageExtension } from "./images.ts";
import { type LineImage, footnoteKeys, hasReaderText, imageMark, lineReader, linkedImage, mayHaveImages, noteKey, scanMarks, splitImages, withoutNotes } from "./markup.ts";
import { typeset, typesetBlocks, typesetInlines } from "./typography.ts";

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  /** Odsyłacz do przypisu: jego numer w rozdziale (ten sam stoi w `text`). */
  note?: number;
}

/** Przypis złożonego rozdziału: numer i treść w wierszach, jak akapit. */
export interface Footnote {
  number: number;
  lines: Inline[][];
}

export type Block =
  | { type: "heading"; level: number; inlines: Inline[] }
  | { type: "paragraph"; lines: Inline[][] }
  | { type: "quote"; lines: Inline[][] }
  | {
      type: "list";
      ordered: boolean;
      items: Inline[][];
      /** Lista numerowana: numer każdej pozycji tak, jak stoi w tekście („12.”, „3)”). */
      marks?: string[];
    }
  | { type: "break" }
  /** Obraz ze składu serwera: `sha` wskazuje plik, `alt` to opis autora (tekst zastępczy). */
  | { type: "image"; sha: string; alt: string }
  /** Przypisy rozdziału, zawsze ostatni blok: tylko te, do których prowadzi odsyłacz. */
  | { type: "footnotes"; items: Footnote[] };

/** Znak, przy którym podkreślnik jest częścią słowa, a nie znacznikiem. */
const WORD = "[\\p{L}\\p{N}_]";

/**
 * Wyróżnienie gwiazdkami albo podkreślnikami. Podkreślniki otwierają je i zamykają tylko na granicy
 * słowa (jak w CommonMark): inaczej „jan_przyklad_88” traciłby je i stawał się kursywą.
 */
const marked = (stars: string, lines: string) =>
  `(${stars})(?=\\S)([\\s\\S]+?)(?<=\\S)${stars}|(?<!${WORD})(${lines})(?=\\S)([\\s\\S]+?)(?<=\\S)${lines}(?!${WORD})`;

const EMPHASIS = new RegExp([marked("\\*\\*\\*", "___"), marked("\\*\\*", "__"), marked("\\*", "_")].join("|"), "u");

type InlineStyle = { bold?: boolean; italic?: boolean };

/** Przypisy jednego tekstu w trakcie składania: które etykiety mają treść i jaki numer dostała każda użyta. */
interface NoteNumbers {
  defined: ReadonlyMap<string, number>;
  numbers: Map<string, number>;
}

/**
 * Znaki, którymi odsyłacz do przypisu przechodzi przez rozpoznawanie wyróżnień: dwa kody Unicode
 * zastrzeżone jako „nie znak”, więc w tekście autora nie mają prawa stać (a gdyby stały, znikają).
 */
const NOTE_OPEN = "\uFDD0";
const NOTE_CLOSE = "\uFDD1";
const NOTE_SIGNS = /[\uFDD0\uFDD1]/g;
const NOTE_SIGN = /\uFDD0(\d+)\uFDD1/g;

/**
 * Wiersz przed rozpoznaniem wyróżnień: po odnośniku zostaje jego tekst, obraz znika, a odsyłacz do
 * przypisu, który ma treść, zamienia się w swój numer. Kod między odwrotnymi apostrofami zostaje dosłowny.
 * Obraz ze składu dochodzi tu tylko z treści przypisu (z akapitu `parseBlocks` wyjmuje go wcześniej):
 * przypis nie ma gdzie go pokazać, więc zostaje po nim opis.
 */
function prepared(source: string, notes: NoteNumbers | null): string {
  const text = source.includes(NOTE_OPEN) || source.includes(NOTE_CLOSE) ? source.replace(NOTE_SIGNS, "") : source;
  if (!text.includes("[")) return text;
  const pieces: string[] = [];
  let at = 0;
  for (const span of scanMarks(text)) {
    if (span.kind === "code") continue;
    let put = "";
    if (span.kind === "ref") {
      const key = noteKey(span.label);
      // Odsyłacz bez treści zostaje w pliku tak, jak go napisano: pomyłkę ma być widać.
      if (!notes?.defined.has(key)) continue;
      let number = notes.numbers.get(key);
      if (number === undefined) {
        number = notes.numbers.size + 1;
        notes.numbers.set(key, number);
      }
      put = `${NOTE_OPEN}${number}${NOTE_CLOSE}`;
    } else if (span.kind === "link") put = text.slice(span.textFrom, span.textTo);
    else if (linkedImage(text.slice(span.addressFrom, span.addressTo)) !== null) put = text.slice(span.textFrom, span.textTo).trim();
    pieces.push(text.slice(at, span.from), put);
    at = span.to;
  }
  return at === 0 ? text : pieces.join("") + text.slice(at);
}

/** Kawałek bez wyróżnień w środku: zwykły tekst, a w nim numery przypisów. */
function plain(source: string, style: InlineStyle): Inline[] {
  const text = source.replace(/\\([*_`#>\\-])/g, "$1");
  if (!text.includes(NOTE_OPEN)) return text ? [{ text, ...style }] : [];
  const out: Inline[] = [];
  let at = 0;
  for (const match of text.matchAll(NOTE_SIGN)) {
    if (match.index > at) out.push({ text: text.slice(at, match.index), ...style });
    out.push({ text: match[1] as string, note: Number(match[1]) });
    at = match.index + match[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), ...style });
  return out;
}

function emphasized(text: string, style: InlineStyle): Inline[] {
  const match = EMPHASIS.exec(text);
  if (!match) return plain(text, style);
  // Z sześciu wariantów pasuje jeden: jego dwie grupy to znacznik i treść.
  const [marker = "", inner = ""] = match.slice(1).filter((group) => group !== undefined);
  const nested = {
    ...style,
    ...(marker.length >= 2 ? { bold: true } : {}),
    ...(marker.length !== 2 ? { italic: true } : {}),
  };
  return [...emphasized(text.slice(0, match.index), style), ...emphasized(inner, nested), ...emphasized(text.slice(match.index + match[0].length), style)];
}

/** Wiersz jako kawałki o jednym kroju. Odsyłacze do przypisów zostają tu dosłowne: numery zna dopiero `parseBlocks`. */
export function parseInline(source: string, style: InlineStyle = {}): Inline[] {
  return emphasized(prepared(source, null), style);
}

/** Wyróżniony fragment wiersza: od pierwszego do ostatniego znaku znacznika włącznie. */
export interface EmphasisSpan {
  from: number;
  to: number;
  /** Krój fragmentu razem z tym, co dziedziczy po fragmencie, w którym leży. */
  bold: boolean;
  italic: boolean;
  /** Długość znacznika po każdej stronie: 1 to kursywa, 2 pogrubienie, 3 jedno i drugie. */
  mark: number;
}

/**
 * Miejsca w wierszu, które złożona książka pokaże pogrubione albo kursywą: te same reguły co
 * w `parseInline`, ale z położeniem, żeby edytor mógł je pokazać w trakcie pisania. Fragment
 * zagnieżdżony stoi na liście po tym, który go obejmuje.
 */
export function emphasisSpans(text: string, offset = 0, style: { bold: boolean; italic: boolean } = { bold: false, italic: false }): EmphasisSpan[] {
  const match = EMPHASIS.exec(text);
  if (!match) return [];
  const [marker = "", inner = ""] = match.slice(1).filter((group) => group !== undefined);
  const nested = { bold: style.bold || marker.length >= 2, italic: style.italic || marker.length !== 2 };
  const from = offset + match.index;
  const to = from + match[0].length;
  return [{ from, to, ...nested, mark: marker.length }, ...emphasisSpans(inner, from + marker.length, nested), ...emphasisSpans(text.slice(match.index + match[0].length), to, style)];
}

/**
 * Numery listy tak, jak napisał je autor: akapit „12. marca wyjechaliśmy” i punkty 3, 5, 9 zostają
 * przy swoich liczbach. Lista pisana jednym numerem (1. 1. 1.) liczy się od niego w górę.
 */
function listMarks(written: { number: number; close: string }[]): string[] {
  const first = written[0]?.number ?? 1;
  const lazy = written.length > 1 && written.every((mark) => mark.number === first);
  return written.map((mark, index) => `${lazy ? first + index : mark.number}${mark.close}`);
}

/** Numer pozycji listy numerowanej razem z kropką albo nawiasem. */
export function itemMark(block: { marks?: string[] }, index: number): string {
  return block.marks?.[index] ?? `${index + 1}.`;
}

/** Wiersz, który jest przerwą między scenami: trzy albo więcej gwiazdek, łączników lub podkreślników. */
export const SCENE_BREAK = /^\s*([*\-_])(\s*\1){2,}\s*$/;

export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  // Miękki enter i znak nowej strony (U+000B, U+000C), wklejane z Worda i PDF-ów, też kończą wiersz.
  const lines = markdown.replace(/\r\n?|[\u000B\u000C]/g, "\n").split("\n");
  /** Wiersz czekający na złożenie; w wierszu bloku kodu odsyłacz do przypisu jest zwykłym tekstem. */
  type Raw = { text: string; code: boolean };
  let paragraph: Raw[] = [];
  let quote: Raw[] = [];
  let list: { ordered: boolean; items: Raw[]; marks: { number: number; close: string }[] } | null = null;
  // Przypisy: najpierw to, które etykiety mają treść, bo odsyłacz bez niej zostaje zwykłym tekstem.
  const notes: NoteNumbers | null = markdown.includes("[^") ? { defined: footnoteKeys(lines).first, numbers: new Map() } : null;
  const inline = (raw: Raw) => emphasized(prepared(raw.text, raw.code ? null : notes), {});
  /** Treść przypisów według etykiety; `noted` to ta, do której należą kolejne wiersze. */
  const contents = new Map<string, string[]>();
  let noted: string[] | null = null;
  /** Obrazy wpisane w wiersze bloku, który jeszcze się składa: staną zaraz pod nim. */
  let pictures: LineImage[] = [];
  const show = (images: readonly LineImage[]) => {
    for (const image of images) blocks.push({ type: "image", sha: image.sha, alt: image.alt });
  };
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: "paragraph", lines: paragraph.map(inline) });
    if (quote.length > 0) blocks.push({ type: "quote", lines: quote.map(inline) });
    if (list) blocks.push({ type: "list", ordered: list.ordered, items: list.items.map(inline), ...(list.ordered ? { marks: listMarks(list.marks) } : {}) });
    paragraph = [];
    quote = [];
    list = null;
    show(pictures);
    pictures = [];
  };
  const role = lineReader();
  lines.forEach((raw, index) => {
    let line = raw.trimEnd();
    const kind = role(line);
    if (kind.kind === "definition") {
      // Treść przypisu nie jest akapitem tekstu: stanie na końcu rozdziału. Druga treść o tej samej
      // etykiecie przepada, jak w każdym Markdownie; edytor ją pokazuje.
      flush();
      noted = notes?.defined.get(kind.start.key) === index ? [] : null;
      if (noted) contents.set(kind.start.key, noted);
      const first = withoutNotes(line.slice(kind.start.body));
      if (first) noted?.push(first.trim());
      return;
    }
    if (kind.kind === "more") {
      const more = withoutNotes(line);
      if (more) noted?.push(more.trim());
      return;
    }
    noted = null;
    const code = kind.kind === "fence" || kind.kind === "code";
    // Uwaga na marginesie znika z wiersza, zanim zacznie się rozpoznawanie bloków; wiersz, z którego
    // nie zostało nic, znika cały i nie dzieli akapitu na dwa. W bloku kodu `%%` to zwykłe znaki.
    /** Obrazy ze składu wpisane w ten wiersz: z wiersza znikają, a stają pod blokiem, do którego wiersz należy. */
    let mine: readonly LineImage[] = [];
    if (kind.kind === "text") {
      const kept = withoutNotes(line);
      if (kept === null) return;
      line = kept;
      const cut = splitImages(line);
      if (cut) {
        if (cut.rest === null) {
          // Wiersz z samym obrazem dzieli akapit jak pusty wiersz: obraz staje między tym, co przed nim i po nim.
          flush();
          show(cut.images);
          return;
        }
        line = cut.rest;
        mine = cut.images;
      }
    }
    if (!line.trim()) {
      flush();
      return;
    }
    if (SCENE_BREAK.test(line)) {
      flush();
      blocks.push({ type: "break" });
      show(mine);
      return;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: (heading[1] ?? "#").length, inlines: inline({ text: heading[2] ?? "", code }) });
      show(mine);
      return;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      if (paragraph.length > 0 || list) flush();
      quote.push({ text: quoted[1] ?? "", code });
      pictures.push(...mine);
      return;
    }
    // Numer ma najwyżej dziewięć cyfr, jak w CommonMark: dłuższy ciąg cyfr z kropką to zwykły akapit.
    const item = /^\s*(?:([-*+])|(\d{1,9})([.)]))\s+(.*)$/.exec(line);
    if (item) {
      const ordered = item[2] !== undefined;
      if (paragraph.length > 0 || quote.length > 0 || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [], marks: [] };
      list.items.push({ text: item[4] ?? "", code });
      if (ordered) list.marks.push({ number: Number(item[2]), close: item[3] ?? "." });
      pictures.push(...mine);
      return;
    }
    if (quote.length > 0 || list) flush();
    paragraph.push({ text: line.trim(), code });
    pictures.push(...mine);
  });
  flush();
  if (notes && notes.numbers.size > 0) {
    // W treści przypisu odsyłacz do innego przypisu nie działa: zostaje dosłowny.
    const items = [...notes.numbers].map(([key, number]) => ({ number, lines: (contents.get(key) ?? []).map((source) => parseInline(source)) }));
    blocks.push({ type: "footnotes", items });
  }
  return blocks;
}

export interface BookChapter {
  /** Nagłówek części zamiast rozdziału. */
  part?: string;
  title: string;
  text: string;
  /** Bez tytułu nie dostaje nagłówka wcale: pojedynczy tekst składany sam, nie rozdział książki. */
  headless?: boolean;
  /**
   * Wiersz pod nagłówkiem, składany kursywą: godzina i miejsce wpisu dziennika. Zwykły napis,
   * nie Markdown, więc gwiazdka albo podkreślnik w nazwie miejsca zostają sobą.
   */
  note?: string;
  /**
   * Początek tekstu bez tytułu. Taki tekst nie jest rozdziałem do ponumerowania: przy samych tytułach
   * jego nagłówkiem są trzy gwiazdki, a w spisie treści stoi ten początek w nawiasie kwadratowym.
   */
  incipit?: string;
}

export interface BookSource {
  title: string;
  subtitle?: string;
  author?: string;
  chapters: BookChapter[];
  /**
   * Strony dodatkowe książki, w Markdownie. Dedykacja i motto stoją przed tekstem, każde na własnej stronie
   * i poza spisem treści; posłowie i nota o autorze po tekście, w spisie treści. Pusta strona nie powstaje.
   */
  dedication?: string;
  motto?: string;
  /** Skąd pochodzi motto: jeden wiersz pod nim, do prawej. */
  mottoSource?: string;
  /** Strona zaczęta własnym nagłówkiem (`# Od autorki`) nosi go zamiast „Posłowie” albo „O autorze”. */
  afterword?: string;
  aboutAuthor?: string;
  /**
   * Pliki obrazów według skrótu. Obraz z tekstu, którego tu nie ma (bez sieci, zniknął ze składu),
   * zostawia w złożonym pliku swój opis zamiast siebie.
   */
  images?: ReadonlyMap<string, BookImage>;
}

export type Numbering = "none" | "arabic" | "roman";

export interface CompileOptions {
  titlePage: boolean;
  toc: boolean;
  numbering: Numbering;
  /** Znak przerwy między scenami. */
  sceneBreak: string;
  /** Polska typografia: cudzysłowy „ ”, półpauzy, wielokropek i twarda spacja po wyrazach z jednej litery. */
  typography: boolean;
  /** Każdy rozdział zaczyna nową stronę w druku i w pliku Worda; bez tego teksty idą jeden pod drugim. */
  pageBreaks: boolean;
  /**
   * Numer u dołu strony w pliku Worda i w druku. Strona tytułowa, dedykacja i motto liczą się, ale numeru
   * nie noszą, jak w drukowanej książce; EPUB i Markdown stron nie mają.
   */
  pageNumbers: boolean;
}

export const DEFAULT_COMPILE: CompileOptions = { titlePage: true, toc: true, numbering: "arabic", sceneBreak: "* * *", typography: true, pageBreaks: true, pageNumbers: true };

export function roman(n: number): string {
  const table: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let rest = Math.max(1, Math.floor(n));
  let out = "";
  for (const [value, sign] of table) {
    while (rest >= value) {
      out += sign;
      rest -= value;
    }
  }
  return out;
}

export interface Section {
  /** `back` to strona po tekście (posłowie, nota o autorze): bez numeru rozdziału i zawsze od nowej strony. */
  kind: "part" | "chapter" | "back";
  heading: string;
  blocks: Block[];
  /** Wiersz pod nagłówkiem (godzina i miejsce wpisu). */
  note?: string;
  /** Pozycja spisu treści, gdy jest inna niż nagłówek. */
  toc?: string;
}

/** Nagłówek tekstu bez tytułu, jak nad wierszem w tomiku. */
export const UNTITLED = "* * *";

/** Nagłówki stron po tekście, gdy autor nie zaczął ich własnym. */
const BACK_PAGES = [
  ["afterword", "Posłowie"],
  ["aboutAuthor", "O autorze"],
] as const;

/** Nagłówek strony jako zwykły napis: trafia też do spisu treści, więc numer przypisu przy nim nie zostaje. */
const headingText = (inlines: readonly Inline[]): string =>
  inlines
    .filter((inline) => inline.note === undefined)
    .map((inline) => inline.text)
    .join("")
    .trim();

/** Strony po tekście: posłowie i nota o autorze, każda pod swoim nagłówkiem. */
function backPages(book: BookSource, options: CompileOptions): Section[] {
  const pages: Section[] = [];
  for (const [field, fallback] of BACK_PAGES) {
    const text = book[field];
    if (!text || !hasReaderText(text)) continue;
    const parsed = parseBlocks(text);
    const [first, ...rest] = options.typography ? typesetBlocks(parsed) : parsed;
    // Autor może nazwać stronę po swojemu („O autorce”, „Od tłumacza”): jej pierwszy nagłówek zastępuje domyślny.
    const own = first?.type === "heading" ? headingText(first.inlines) : "";
    // Domyślny nagłówek składa się jak każdy inny: po „O” w „O autorze” staje twarda spacja.
    pages.push({ kind: "back", heading: own || (options.typography ? typeset(fallback) : fallback), blocks: own || !first ? rest : [first, ...rest] });
  }
  return pages;
}

/** Strona przed tekstem: dedykacja albo motto. Stoi sama na stronie i nie ma jej w spisie treści. */
export interface FrontPage {
  kind: "dedication" | "motto";
  blocks: Block[];
  /** Skąd pochodzi motto: jeden wiersz pod nim. */
  source?: Inline[];
}

/** Dedykacja i motto książki, w tej kolejności; strona bez treści nie powstaje, a źródło bez motta nie ma gdzie stanąć. */
export function frontPages(book: BookSource, options: CompileOptions): FrontPage[] {
  const blocksOf = (text: string) => {
    // Cała strona jest już wyróżniona, więc cytat Markdowna jest na niej zwykłym akapitem.
    const blocks = parseBlocks(text).map((block): Block => (block.type === "quote" ? { type: "paragraph", lines: block.lines } : block));
    return options.typography ? typesetBlocks(blocks) : blocks;
  };
  const pages: FrontPage[] = [];
  if (book.dedication && hasReaderText(book.dedication)) pages.push({ kind: "dedication", blocks: blocksOf(book.dedication) });
  if (book.motto && hasReaderText(book.motto)) {
    const source = parseInline((withoutNotes((book.mottoSource ?? "").replace(/\s+/g, " ")) ?? "").trim());
    pages.push({ kind: "motto", blocks: blocksOf(book.motto), ...(source.length > 0 ? { source: options.typography ? typesetInlines(source) : source } : {}) });
  }
  return pages;
}

/** Rozdziały z gotowymi nagłówkami (numeracja liczy same rozdziały, bez części), a po nich strony po tekście. */
export function sections(book: BookSource, options: CompileOptions): Section[] {
  let number = 0;
  const set = (text: string) => (options.typography ? typeset(text) : text);
  const chapters = book.chapters.map((chapter): Section => {
    if (chapter.part !== undefined) return { kind: "part", heading: set(chapter.part), blocks: [] };
    number++;
    const title = chapter.title.trim();
    const incipit = !title && options.numbering === "none" ? chapter.incipit?.trim() : undefined;
    const heading =
      chapter.headless && !title
        ? ""
        : incipit !== undefined
          ? UNTITLED
          : options.numbering === "none"
            ? title || `Rozdział ${number}`
            : options.numbering === "roman"
              ? title ? `${roman(number)}. ${title}` : roman(number)
              : title ? `Rozdział ${number}. ${title}` : `Rozdział ${number}`;
    const blocks = parseBlocks(chapter.text);
    const note = chapter.note?.trim();
    return {
      kind: "chapter",
      // Gwiazdki nad tekstem bez tytułu to znak, nie zdanie: typografia ich nie rusza.
      heading: incipit !== undefined ? heading : set(heading),
      blocks: options.typography ? typesetBlocks(blocks) : blocks,
      ...(note ? { note: set(note) } : {}),
      ...(incipit ? { toc: `[${set(incipit)}]` } : {}),
    };
  });
  return [...chapters, ...backPages(book, options)];
}

/** Tytuł i podtytuł na stronę tytułową, złożone tak samo jak treść. */
function titled(book: BookSource, options: CompileOptions): BookSource {
  if (!options.typography) return book;
  return { ...book, title: typeset(book.title), ...(book.subtitle ? { subtitle: typeset(book.subtitle) } : {}) };
}

function mdInline(inlines: Inline[], shift = 0): string {
  return inlines
    .map((i) => {
      if (i.note !== undefined) return `[^${i.note + shift}]`;
      const mark = i.bold && i.italic ? "***" : i.bold ? "**" : i.italic ? "*" : "";
      const lead = /^\s*/.exec(i.text)?.[0] ?? "";
      const trail = /\s*$/.exec(i.text)?.[0] ?? "";
      return mark && i.text.trim() ? `${lead}${mark}${i.text.trim()}${mark}${trail}` : i.text;
    })
    .join("");
}

/** Wiersz godziny i miejsca w Markdownie: kursywa, w której gwiazdka i podkreślnik z nazwy miejsca są zwykłymi znakami. */
export function noteLine(note: string): string {
  return `*${note.replace(/([\\*_])/g, "\\$1")}*`;
}

/**
 * Treść rozdziału albo strony dodatkowej z powrotem w Markdownie, blok po bloku. `shift` to liczba przypisów,
 * które stoją w pliku wcześniej: o tyle przesuwają się numery tego rozdziału.
 */
function mdBlocks(blocks: Block[], sceneBreak: string, shift = 0): string[] {
  const md = (inlines: Inline[]) => mdInline(inlines, shift);
  return blocks.flatMap((block): string | string[] => {
    switch (block.type) {
      case "heading":
        return `${"#".repeat(Math.min(6, block.level + 2))} ${md(block.inlines)}`;
      case "paragraph":
        return block.lines.map(md).join("\n");
      case "quote":
        return block.lines.map((l) => `> ${md(l)}`).join("\n");
      case "list":
        return block.items.map((l, i) => `${block.ordered ? itemMark(block, i) : "-"} ${md(l)}`).join("\n");
      case "break":
        return sceneBreak;
      case "image":
        // Jeden plik Markdown nie ma gdzie nieść obrazu: zostaje odwołanie, które Skryba rozumie po wgraniu z powrotem.
        return imageMark(block.alt, block.sha);
      case "footnotes":
        return block.items.map((item) => `[^${item.number + shift}]: ${item.lines.map((l) => mdInline(l)).join("\n")}`);
    }
  });
}

export function compileMarkdown(source: BookSource, options: CompileOptions): string {
  const book = titled(source, options);
  const list = sections(book, options);
  const out: string[] = [];
  if (options.titlePage) {
    out.push(`# ${book.title}`);
    if (book.subtitle) out.push(`*${book.subtitle}*`);
    if (book.author) out.push(book.author);
  }
  // W jednym pliku etykieta przypisu musi być jedna, więc numery nie zaczynają się w rozdziale od nowa.
  let shift = 0;
  const written = (blocks: Block[]) => {
    const lines = mdBlocks(blocks, options.sceneBreak, shift);
    for (const block of blocks) if (block.type === "footnotes") shift += block.items.length;
    return lines;
  };
  for (const page of frontPages(book, options)) {
    const body = [...written(page.blocks), ...(page.source ? [mdInline(page.source)] : [])];
    // Dedykacja stoi zwykłymi akapitami pod tytułem; motto jest cytatem, ze źródłem w ostatnim wierszu.
    if (page.kind === "dedication") out.push(...body);
    else
      out.push(
        body
          .join("\n\n")
          .split("\n")
          .map((line) => (line ? `> ${line}` : ">"))
          .join("\n"),
      );
  }
  // W książce z częściami strona po tekście nie należy do ostatniej z nich, więc stoi na ich poziomie.
  const back = list.some((section) => section.kind === "part") ? "#" : "##";
  for (const section of list) {
    if (section.heading) out.push(`${section.kind === "part" ? "#" : section.kind === "back" ? back : "##"} ${section.heading}`);
    if (section.note) out.push(noteLine(section.note));
    out.push(...written(section.blocks));
  }
  return `${out.join("\n\n")}\n`;
}

/** Znaki, których XML 1.0 nie dopuszcza: jeden wystarczy, żeby Word albo czytnik nie otworzył pliku. */
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(text: string): string {
  return text
    .replace(/[\u000B\u000C]/g, " ") // miękki enter i nowa strona rozdzielały słowa
    .replace(XML_FORBIDDEN, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Gdzie w pliku stoją przypisy rozdziału: `key` odróżnia rozdziały, które trafiają do jednego pliku
 * (każdy liczy przypisy od jedynki), a `epub` dokłada oznaczenia, po których czytnik rozpoznaje przypis.
 */
export interface NotePlace {
  key: string;
  epub?: boolean;
}

/** Napis odnośnika, który z przypisu prowadzi z powrotem do zdania. */
export const NOTE_BACK = "Wróć do tekstu";

function htmlInline(inlines: Inline[], place: NotePlace, seen: Map<number, number>): string {
  return inlines
    .map((i) => {
      if (i.note !== undefined) {
        // Do jednego przypisu może prowadzić kilka odsyłaczy; powrót z przypisu wskazuje pierwszy.
        const again = seen.get(i.note) ?? 0;
        seen.set(i.note, again + 1);
        const id = `fnref-${place.key}-${i.note}${again > 0 ? `-${again + 1}` : ""}`;
        return `<sup class="fn"><a id="${id}" href="#fn-${place.key}-${i.note}"${place.epub ? ` epub:type="noteref"` : ""} role="doc-noteref">${i.note}</a></sup>`;
      }
      let html = escapeXml(i.text);
      if (i.italic) html = `<em>${html}</em>`;
      if (i.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");
}

/** Adres pliku obrazu w składanym dokumencie; `null`, gdy pliku nie ma i w jego miejscu ma zostać opis. */
export type PictureSource = (sha: string) => string | null;

const NO_PICTURES: PictureSource = () => null;

/**
 * Treść rozdziału jako XHTML (poprawny także w EPUB). Przypisy stają na końcu, każdy z odnośnikiem z powrotem.
 * Obraz dostaje adres od `picture`; bez adresu zostaje po nim opis, a bez opisu nic.
 */
export function blocksToHtml(blocks: Block[], sceneBreak: string, place: NotePlace = { key: "t" }, picture: PictureSource = NO_PICTURES): string {
  const seen = new Map<number, number>();
  const inline = (inlines: Inline[]) => htmlInline(inlines, place, seen);
  return blocks
    .map((block) => {
      switch (block.type) {
        case "image": {
          const src = picture(block.sha);
          if (src !== null) return `<figure class="image"><img src="${escapeXml(src)}" alt="${escapeXml(block.alt)}"/></figure>`;
          return block.alt ? `<p class="image-alt">${escapeXml(block.alt)}</p>` : "";
        }
        case "heading":
          return `<h${Math.min(6, block.level + 2)}>${inline(block.inlines)}</h${Math.min(6, block.level + 2)}>`;
        case "paragraph":
          return `<p>${block.lines.map(inline).join("<br/>")}</p>`;
        case "quote":
          return `<blockquote><p>${block.lines.map(inline).join("<br/>")}</p></blockquote>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          // Przeglądarka i czytnik liczą od jedynki w górę; numer dostaje tylko pozycja, która z tego wypada.
          let expected = 1;
          const items = block.items.map((l, i) => {
            const number = block.ordered ? Number.parseInt(itemMark(block, i), 10) : expected;
            const value = number === expected ? "" : ` value="${number}"`;
            expected = number + 1;
            return `<li${value}>${inline(l)}</li>`;
          });
          return `<${tag}>${items.join("")}</${tag}>`;
        }
        case "break":
          return `<p class="scene">${escapeXml(sceneBreak)}</p>`;
        case "footnotes": {
          // Numer pozycji daje sama lista: przypisy rozdziału idą od jedynki, w kolejności odsyłaczy.
          const items = block.items.map((item) => {
            const back = `<a class="fn-back" href="#fnref-${place.key}-${item.number}" role="doc-backlink" title="${NOTE_BACK}" aria-label="${NOTE_BACK}">\u21A9\uFE0E</a>`;
            const text = item.lines.map(inline).join("<br/>");
            // Twarda spacja: strzałka powrotu nie zostaje sama w nowym wierszu.
            return `<li id="fn-${place.key}-${item.number}"><p>${text}${text ? "\u00A0" : ""}${back}</p></li>`;
          });
          return `<section class="footnotes"${place.epub ? ` epub:type="endnotes"` : ""} role="doc-endnotes">\n<ol>\n${items.join("\n")}\n</ol>\n</section>`;
        }
      }
    })
    .filter((html) => html !== "")
    .join("\n");
}

/**
 * Skróty obrazów, które złożony plik pokaże jako obrazy, każdy raz, w kolejności pierwszego użycia. Te pliki
 * trzeba wczytać przed złożeniem i podać w `BookSource.images`; którego zabraknie, po tym zostanie opis.
 * Pyta ten sam czytnik, który składa plik, więc lista zgadza się z nim co do obrazu.
 */
export function bookImages(source: Pick<BookSource, "chapters" | "dedication" | "motto" | "afterword" | "aboutAuthor">): string[] {
  const found = new Set<string>();
  const texts = [source.dedication, source.motto, ...source.chapters.map((chapter) => (chapter.part === undefined ? chapter.text : undefined)), source.afterword, source.aboutAuthor];
  for (const text of texts) {
    if (!text || !mayHaveImages(text)) continue;
    for (const block of parseBlocks(text)) if (block.type === "image") found.add(block.sha);
  }
  return [...found];
}

/** Obrazy, które naprawdę trafią do pliku: te z bloków, dla których są bajty, każdy raz, w kolejności pierwszego użycia. */
function usedImages(list: readonly { blocks: Block[] }[], images: BookSource["images"]): { sha: string; image: BookImage }[] {
  const used: { sha: string; image: BookImage }[] = [];
  if (!images || images.size === 0) return used;
  const seen = new Set<string>();
  for (const section of list) {
    for (const block of section.blocks) {
      if (block.type !== "image" || seen.has(block.sha)) continue;
      const image = images.get(block.sha);
      if (!image) continue;
      seen.add(block.sha);
      used.push({ sha: block.sha, image });
    }
  }
  return used;
}

/** Obrazy całej książki, także ze stron przed tekstem i po nim. Jedna lista dla spisów w pliku i dla samych plików obrazów. */
function pictured(source: BookSource, options: CompileOptions): { sha: string; image: BookImage }[] {
  if (!source.images || source.images.size === 0) return [];
  return usedImages([...frontPages(source, options), ...sections(source, options)], source.images);
}

/** Obraz jako adres `data:`; liczony raz na plik, bo podgląd składa stronę od nowa przy każdej zmianie ustawień. */
const dataUrls = new WeakMap<BookImage, string>();
function dataUrl(image: BookImage): string {
  let url = dataUrls.get(image);
  if (url === undefined) {
    url = `data:${image.mime};base64,${base64(image.data)}`;
    dataUrls.set(image, url);
  }
  return url;
}

export const BOOK_CSS = `
body { font-family: Georgia, "Times New Roman", serif; line-height: 1.55; }
h1, h2, h3, h4 { font-weight: 600; line-height: 1.25; }
.title-page { text-align: center; padding-top: 30%; }
.title-page h1 { font-size: 2.2em; margin: 0 0 0.4em; }
.title-page .subtitle { font-style: italic; font-size: 1.2em; }
.title-page .author { margin-top: 3em; font-size: 1.1em; }
.title-page p { text-align: center; text-indent: 0; }
.part { text-align: center; padding-top: 30%; }
.dedication { padding-top: 22%; margin-left: 35%; font-style: italic; }
.dedication p { margin: 0 0 0.6em; text-align: right; text-indent: 0; }
.motto { padding-top: 22%; margin-left: 42%; font-size: 0.95em; font-style: italic; }
.motto p { margin: 0 0 0.6em; text-align: left; text-indent: 0; }
.motto p.motto-source { margin-top: 1em; text-align: right; font-style: normal; }
.chapter h2 { margin: 2.5em 0 1.5em; text-align: center; }
.chapter h2.noted { margin-bottom: 0.4em; }
p { margin: 0; text-indent: 1.5em; text-align: justify; }
h2 + p, h3 + p, h4 + p, .scene + p, .note + p, blockquote p, li p, p:first-child { text-indent: 0; }
p.note { margin: 0 0 1.5em; text-align: center; text-indent: 0; font-style: italic; }
.scene { text-align: center; text-indent: 0; margin: 1.2em 0; }
blockquote { margin: 1em 1.5em; font-style: italic; }
ul, ol { margin: 1em 0; }
nav ol { list-style: none; padding: 0; }
nav li { margin: 0.3em 0; }
nav li.toc-part { margin-top: 1em; font-weight: 600; }
nav li.toc-chapter + li.toc-back { margin-top: 1em; }
sup.fn { font-size: 0.72em; line-height: 0; }
sup.fn a { color: inherit; text-decoration: none; }
.footnotes { margin-top: 2.5em; padding-top: 0.8em; border-top: 1px solid; font-size: 0.88em; }
.footnotes ol { margin: 0; padding-left: 1.8em; }
.footnotes li { margin: 0.35em 0; }
.footnotes p { text-align: left; text-indent: 0; }
.fn-back { text-decoration: none; }
figure.image { margin: 1.2em 0; text-align: center; }
figure.image img { max-width: 100%; height: auto; }
p.image-alt { margin: 1em 0; text-align: center; text-indent: 0; font-style: italic; }
figure.image + p, p.image-alt + p { text-indent: 0; }
`.trim();

/** Nagłówek rozdziału w HTML z wierszem godziny i miejsca; tekst składany bez tytułu nie ma nagłówka wcale. */
const chapterHeading = (section: Section) =>
  (section.heading ? `<h2${section.note ? ` class="noted"` : ""}>${escapeXml(section.heading)}</h2>\n` : "") + (section.note ? `<p class="note">${escapeXml(section.note)}</p>\n` : "");

/** Dedykacja albo motto jako XHTML; w EPUB strona dostaje znacznik swojego rodzaju dla czytnika. */
function frontHtml(page: FrontPage, sceneBreak: string, picture: PictureSource, epub = false): string {
  const place: NotePlace = { key: page.kind, ...(epub ? { epub } : {}) };
  const mark = epub ? ` epub:type="${page.kind === "dedication" ? "dedication" : "epigraph"}"` : "";
  const source = page.source ? `\n<p class="motto-source">${htmlInline(page.source, place, new Map())}</p>` : "";
  return `<section class="${page.kind}"${mark}>${blocksToHtml(page.blocks, sceneBreak, place, picture)}${source}</section>`;
}

/** Część, rozdział albo strona po tekście jako XHTML. */
function sectionHtml(section: Section, sceneBreak: string, id: string, place: NotePlace, picture: PictureSource): string {
  if (section.kind === "part") return `<section class="part"${id}><h1>${escapeXml(section.heading)}</h1></section>`;
  return `<section class="chapter${section.kind === "back" ? " back" : ""}"${id}>${chapterHeading(section)}${blocksToHtml(section.blocks, sceneBreak, place, picture)}</section>`;
}

/** Pozycja spisu treści: nagłówek, a przy tekście bez tytułu jego początek. */
const tocLabel = (section: Section, fallback: string) => section.toc ?? (section.heading || fallback);

/** Strony druku, które liczą się, ale numeru nie noszą: tytułowa, dedykacja, motto i tytuł części. */
const UNNUMBERED = ".title-page, .dedication, .motto, .part";

/**
 * Marginesy strony w druku. Numer stawia sam dokument, w polu marginesu (CSS Paged Media): w Chrome i Edge
 * wychodzi na wydruku i w PDF. Pole wypełnione choćby pustym napisem wyłącza tam własny nagłówek albo stopkę
 * przeglądarki przy tej krawędzi strony (datę, adres, „1/12”), więc także bez numerów strona zostaje czysta.
 * Przeglądarka, która pól marginesów nie zna, pomija te reguły i drukuje po swojemu. Reguły stoją osobno od
 * marginesu strony, żeby nie pociągnęły go za sobą tam, gdzie są pomijane.
 */
function pageMargins(numbers: boolean): string {
  if (!numbers) return `@page { @top-center { content: ""; } @bottom-center { content: ""; } }`;
  return `@page { @top-center { content: ""; } @bottom-center { content: counter(page); font-family: Georgia, "Times New Roman", serif; font-size: 10pt; color: #1d1b18; } }
@page plain { @bottom-center { content: ""; } }`;
}

/**
 * Jedna strona HTML do czytania i druku (PDF przez „Drukuj” w przeglądarce). Pobrana strona ma być jednym
 * plikiem, więc obraz jedzie w niej samej, jako adres `data:`. Podgląd w aplikacji może podać własne adresy
 * (`addresses`): plik obrazu ma już w pamięci i nie musi go przepisywać na napis przy każdej zmianie ustawień.
 */
export function compileHtml(source: BookSource, options: CompileOptions, addresses?: PictureSource): string {
  const book = titled(source, options);
  const list = sections(book, options);
  const picture: PictureSource =
    addresses ??
    ((sha) => {
      const image = source.images?.get(sha);
      return image ? dataUrl(image) : null;
    });
  const body: string[] = [];
  if (options.titlePage) {
    body.push(
      `<section class="title-page"><h1>${escapeXml(book.title)}</h1>` +
        (book.subtitle ? `<p class="subtitle">${escapeXml(book.subtitle)}</p>` : "") +
        (book.author ? `<p class="author">${escapeXml(book.author)}</p>` : "") +
        "</section>",
    );
  }
  // Dedykacja i motto stoją po stronie tytułowej, przed spisem treści, i nie ma ich w nim.
  for (const page of frontPages(book, options)) body.push(frontHtml(page, options.sceneBreak, picture));
  if (options.toc && list.length > 1) {
    body.push(
      `<nav class="toc"><h2>Spis treści</h2><ol>${list
        .map((s, i) => `<li class="toc-${s.kind}"><a href="#s${i}">${escapeXml(tocLabel(s, book.title))}</a></li>`)
        .join("")}</ol></nav>`,
    );
  }
  list.forEach((section, i) => body.push(sectionHtml(section, options.sceneBreak, ` id="s${i}"`, { key: String(i + 1) }, picture)));
  // Bez osobnych stron nową zaczyna tylko to, co stoi po stronie tytułowej, spisie treści albo nagłówku części.
  const breaks = options.pageBreaks ? ".title-page, .part, .toc, .chapter" : ".title-page, .part, .toc, .title-page + .chapter, .toc + .chapter, .part + .chapter";
  const print = `
@page { margin: 2.2cm 2cm; }
${pageMargins(options.pageNumbers)}
body { max-width: 34em; margin: 0 auto; padding: 2em 1.2em; color: #1d1b18; background: #fff; }
.title-page, .part, .dedication, .motto { min-height: 60vh; }
.toc a { color: inherit; text-decoration: none; }
@media print {
  body { max-width: none; padding: 0; font-size: 11.5pt; }
  ${breaks} { break-before: page; }
  .dedication, .motto, .back, .dedication + .chapter, .motto + .chapter { break-before: page; }
  .title-page { break-before: auto; }${options.pageNumbers ? `\n  ${UNNUMBERED} { page: plain; }` : ""}
  .fn-back { display: none; }
  .footnotes li { break-inside: avoid; }
  figure.image { break-inside: avoid; }
  figure.image img { max-height: 22cm; }
}`.trim();
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeXml(book.title)}</title>
<style>
${BOOK_CSS}
${print}
</style>
</head>
<body>
${body.join("\n")}
</body>
</html>
`;
}

function xhtml(title: string, body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pl" lang="pl">
<head><meta charset="utf-8"/><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`;
}

/** Okładka w pliku EPUB: rodzaj obrazu i jego wymiary w pikselach. */
export interface EpubCover {
  mime: string;
  width: number;
  height: number;
}

/**
 * Ścieżka obrazu okładki w archiwum EPUB. Sam obraz dokłada ten, kto pakuje archiwum: `epubFiles` oddaje
 * tylko pliki tekstowe.
 */
export function epubCoverPath(cover: Pick<EpubCover, "mime">): string {
  return `OEBPS/cover.${cover.mime === "image/png" ? "png" : "jpg"}`;
}

/**
 * To, co okładka wnosi do pliku EPUB: stronę z obrazem na początek kolejności czytania, pozycje spisu
 * plików (obraz z własnością `cover-image`, po której czytnik pokazuje go w swojej bibliotece) i wpis w metadanych
 * dla czytników starszych niż EPUB 3. Obraz stoi w ramce SVG o jego wymiarach: tak każdy czytnik
 * mieści go na jednej stronie w całości, bez przycinania i bez rozciągania. Ramka jest blokiem, nie
 * częścią wiersza: inaczej pod obrazem zostaje miejsce na dolne wydłużenia liter i strona robi się
 * o kilka pikseli wyższa od ekranu, czyli czytnik dokłada po okładce pustą kartkę.
 */
function epubCover(cover: EpubCover, title: string): { page: string; manifest: string[]; meta: string } {
  const file = epubCoverPath(cover).slice("OEBPS/".length);
  const side = (value: number) => (Number.isFinite(value) && value >= 1 ? Math.round(value) : 1);
  const width = side(cover.width);
  const height = side(cover.height);
  const label = escapeXml(`Okładka: ${title}`);
  return {
    page: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pl" lang="pl">
<head><meta charset="utf-8"/><title>Okładka</title><style>@page { margin: 0; padding: 0; } html, body { height: 100%; margin: 0; padding: 0; } svg { display: block; }</style></head>
<body epub:type="cover">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet"><title>${label}</title><image width="${width}" height="${height}" xlink:href="${file}"/></svg>
</body>
</html>
`,
    manifest: [
      `<item id="cover-image" href="${file}" media-type="${cover.mime === "image/png" ? "image/png" : "image/jpeg"}" properties="cover-image"/>`,
      `<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml" properties="svg"/>`,
    ],
    meta: `<meta name="cover" content="cover-image"/>`,
  };
}

/** Ścieżka pliku obrazu w książce EPUB, względem katalogu `OEBPS`. */
const epubImagePath = (sha: string, image: BookImage) => `images/${sha}.${imageExtension(image.mime)}`;

/**
 * Pliki obrazów książki EPUB (ścieżka → bajty), do archiwum obok `epubFiles`. Osobno, bo części
 * tekstowe są napisami, a te nie; lista jest ta sama, którą `epubFiles` wpisuje do spisu plików.
 */
export function epubMedia(source: BookSource, options: CompileOptions): Record<string, Uint8Array> {
  const media: Record<string, Uint8Array> = {};
  for (const { sha, image } of pictured(source, options)) media[`OEBPS/${epubImagePath(sha, image)}`] = image.data;
  return media;
}

/**
 * Pliki książki EPUB 3 (ścieżka → treść). `mimetype` jest pierwszy i musi
 * trafić do archiwum bez kompresji. Z okładką (`meta.cover`) plik dostaje jej stronę i wpisy; obraz
 * pod ścieżką `epubCoverPath` dokłada pakujący, a pliki obrazów z tekstów podaje `epubMedia`.
 */
export function epubFiles(source: BookSource, options: CompileOptions, meta: { id: string; modified: string; cover?: EpubCover }): Record<string, string> {
  const book = titled(source, options);
  const list = sections(book, options);
  const cover = meta.cover ? epubCover(meta.cover, book.title) : null;
  const pictures = pictured(source, options);
  const paths = new Map(pictures.map(({ sha, image }) => [sha, epubImagePath(sha, image)]));
  const picture: PictureSource = (sha) => paths.get(sha) ?? null;
  const files: Record<string, string> = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`,
    "OEBPS/style.css": `${BOOK_CSS}\n`,
  };
  const spine: string[] = [];
  if (cover) {
    files["OEBPS/cover.xhtml"] = cover.page;
    spine.push("cover");
  }
  if (options.titlePage) {
    files["OEBPS/title.xhtml"] = xhtml(
      book.title,
      `<section class="title-page"><h1>${escapeXml(book.title)}</h1>` +
        (book.subtitle ? `<p class="subtitle">${escapeXml(book.subtitle)}</p>` : "") +
        (book.author ? `<p class="author">${escapeXml(book.author)}</p>` : "") +
        "</section>",
    );
    spine.push("title");
  }
  // Dedykacja i motto: każde we własnym pliku, w kolejności czytania przed spisem treści, poza samym spisem.
  const front = frontPages(book, options);
  for (const page of front) {
    files[`OEBPS/${page.kind}.xhtml`] = xhtml(page.kind === "dedication" ? "Dedykacja" : "Motto", frontHtml(page, options.sceneBreak, picture, true));
    spine.push(page.kind);
  }
  // Czytnik zaczyna nową stronę z każdym plikiem. Bez osobnych stron rozdziały idą więc w jednym pliku,
  // jeden pod drugim; nowy plik zaczyna część, pierwszy rozdział po niej i strona po tekście, tak jak w pliku Worda.
  const groups: number[][] = [];
  list.forEach((section, i) => {
    const fresh = options.pageBreaks || section.kind !== "chapter" || i === 0 || list[i - 1]?.kind === "part";
    if (fresh) groups.push([]);
    groups[groups.length - 1]?.push(i);
  });
  const names = groups.map((_, i) => `s${String(i + 1).padStart(3, "0")}`);
  /** Adres rozdziału: plik, a dla rozdziału w głębi pliku także miejsce w nim. */
  const address = new Map<number, string>();
  groups.forEach((group, g) => {
    for (const i of group) address.set(i, i === group[0] ? `${names[g]}.xhtml` : `${names[g]}.xhtml#c${i + 1}`);
  });
  files["OEBPS/nav.xhtml"] = xhtml(
    "Spis treści",
    `<nav epub:type="toc" id="toc"><h2>Spis treści</h2><ol>${list
      .map((s, i) => `<li class="toc-${s.kind}"><a href="${address.get(i)}">${escapeXml(tocLabel(s, book.title))}</a></li>`)
      .join("")}</ol></nav>`,
  );
  if (options.toc && list.length > 1) spine.push("nav");
  groups.forEach((group, g) => {
    const lead = list[group[0] ?? 0];
    files[`OEBPS/${names[g]}.xhtml`] = xhtml(
      lead ? tocLabel(lead, book.title) : book.title,
      group
        .map((i) => {
          const section = list[i];
          return section ? sectionHtml(section, options.sceneBreak, i === group[0] ? "" : ` id="c${i + 1}"`, { key: String(i + 1), epub: true }, picture) : "";
        })
        .join("\n"),
    );
    spine.push(names[g] ?? "");
  });
  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="style.css" media-type="text/css"/>`,
    ...(cover ? cover.manifest : []),
    ...(options.titlePage ? [`<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>`] : []),
    ...front.map((page) => `<item id="${page.kind}" href="${page.kind}.xhtml" media-type="application/xhtml+xml"/>`),
    ...names.map((n) => `<item id="${n}" href="${n}.xhtml" media-type="application/xhtml+xml"/>`),
    ...pictures.map(({ sha, image }, i) => `<item id="img${i + 1}" href="${epubImagePath(sha, image)}" media-type="${image.mime}"/>`),
  ];
  files["OEBPS/content.opf"] = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="pl">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">urn:uuid:${escapeXml(meta.id)}</dc:identifier>
<dc:title>${escapeXml(book.title)}</dc:title>
<dc:language>pl</dc:language>
${book.author ? `<dc:creator>${escapeXml(book.author)}</dc:creator>\n` : ""}<meta property="dcterms:modified">${meta.modified}</meta>${cover ? `\n${cover.meta}` : ""}
</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine>
${spine.map((id) => `<itemref idref="${id}"/>`).join("\n")}
</spine>
</package>
`;
  return files;
}

/**
 * Przypisy dokumentu Worda. Word numeruje je sam, przez cały dokument, więc każdy przypis dostaje tu
 * kolejny identyfikator, a drugi odsyłacz do tego samego przypisu jest zwykłą cyfrą w indeksie górnym
 * (dwa prawdziwe odsyłacze do jednego przypisu Word policzyłby jako dwa przypisy).
 */
interface DocxNotes {
  /** Ile przypisów mają rozdziały już złożone. */
  before: number;
  /** Numery przypisów bieżącego rozdziału, do których odsyłacz już padł. */
  seen: Set<number>;
  /** Gotowe przypisy do `word/footnotes.xml`. */
  parts: string[];
}

function run(inline: Inline, notes?: DocxNotes): string {
  if (inline.note !== undefined && notes) {
    const id = notes.before + inline.note;
    if (notes.seen.has(inline.note)) return `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">${id}</w:t></w:r>`;
    notes.seen.add(inline.note);
    return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
  }
  const props = `${inline.bold ? "<w:b/>" : ""}${inline.italic ? "<w:i/>" : ""}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(inline.text)}</w:t></w:r>`;
}

function para(style: string | null, lines: Inline[][], extra = "", notes?: DocxNotes): string {
  const runs = lines.map((line) => line.map((inline) => run(inline, notes)).join("")).join("<w:r><w:br/></w:r>");
  const props = `${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}`;
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${runs}</w:p>`;
}

const PAGE_BREAK = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;

/** Ścieżka pliku obrazu w dokumencie Worda, względem katalogu `word`: kolejny numer, jak w plikach z Worda. */
const docxImagePath = (index: number, image: BookImage) => `media/image${index + 1}.${imageExtension(image.mime)}`;

/**
 * Identyfikatory powiązań w `word/_rels/document.xml.rels`. Każda część dokumentu ma własny numer: dwa
 * powiązania o tym samym identyfikatorze psują plik tak, że Word go nie otworzy. Style mają `rId1`, stopka albo
 * żywa pagina `rId2`, przypisy i ich ustawienia zaczynają od piątki.
 */
const DOCX_NOTES_RID = 5;
/** Pierwszy identyfikator powiązania obrazu; następne obrazy dostają kolejne numery. */
const DOCX_IMAGE_RID = 10;

/**
 * Akapit z obrazem wstawionym w wiersz (nie pływającym): tak Word i LibreOffice trzymają obraz w miejscu,
 * w którym stoi w tekście. `descr` to tekst zastępczy.
 */
function picturePara(index: number, image: BookImage, alt: string): string {
  const { cx, cy } = docxExtent(image);
  const id = index + 1;
  const name = `Obraz ${id}`;
  const described = `id="${id}" name="${name}" descr="${escapeXml(alt)}"`;
  return (
    `<w:p><w:pPr><w:pStyle w:val="Picture"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr ${described}/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr ${described}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${DOCX_IMAGE_RID + index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  );
}

/**
 * Pliki obrazów dokumentu Worda (ścieżka → bajty), do archiwum obok `docxFiles` albo
 * `manuscriptDocxFiles`: ta sama lista, w tej samej kolejności, którą oba wpisują do powiązań dokumentu.
 */
export function docxMedia(source: BookSource, options: CompileOptions): Record<string, Uint8Array> {
  const media: Record<string, Uint8Array> = {};
  pictured(source, options).forEach(({ image }, index) => {
    media[`word/${docxImagePath(index, image)}`] = image.data;
  });
  return media;
}

/** Obrazy i przypisy wspólne dla całego dokumentu Worda: zbierają się w trakcie składania akapitów. */
interface DocxExtras {
  notes: DocxNotes;
  pictures: { sha: string; image: BookImage }[];
  /** Skrót pliku → jego miejsce w `pictures`. */
  at: Map<string, number>;
}

/**
 * Akapity treści w dokumencie Worda. Pierwszy akapit po nagłówku, po przerwie między scenami i po obrazie ma
 * styl `lead` (bez wcięcia), pozostałe `rest`; dedykacja i motto podają tu własny styl dla wszystkich.
 * Treść przypisu nie staje między akapitami, tylko w osobnej części pliku (`extras.notes`).
 */
function docxBlocks(blocks: Block[], sceneBreak: string, extras: DocxExtras, lead: string | null = "First", rest: string | null = null): string[] {
  const { notes, pictures, at } = extras;
  const out: string[] = [];
  let first = true;
  notes.seen = new Set();
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        out.push(para("Heading3", [block.inlines], "", notes));
        first = true;
        continue;
      case "paragraph":
        out.push(para(first ? lead : rest, block.lines, "", notes));
        break;
      case "quote":
        out.push(para("Quote", block.lines, "", notes));
        break;
      case "list":
        block.items.forEach((item, i) => out.push(para("ListItem", [[{ text: block.ordered ? `${itemMark(block, i)} ` : "– " }, ...item]], "", notes)));
        break;
      case "break":
        out.push(para("Scene", [[{ text: sceneBreak }]]));
        first = true;
        continue;
      case "image": {
        const index = at.get(block.sha);
        const picture = index === undefined ? undefined : pictures[index];
        if (index !== undefined && picture) out.push(picturePara(index, picture.image, block.alt));
        // Bez pliku zostaje opis; bez opisu nic, żeby nie powstał pusty akapit.
        else if (block.alt) out.push(para("PictureAlt", [[{ text: block.alt }]]));
        else continue;
        first = true;
        continue;
      }
      case "footnotes":
        // Numer na początku treści przypisu wstawia Word.
        for (const item of block.items) {
          const mark = `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`;
          const text = item.lines.map((line) => line.map((inline) => run(inline)).join("")).join("<w:r><w:br/></w:r>");
          notes.parts.push(`<w:footnote w:id="${notes.before + item.number}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${mark}${text}</w:p></w:footnote>`);
        }
        notes.before += block.items.length;
        continue;
    }
    first = false;
  }
  return out;
}

const W_NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const R_NS = `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const DRAWING_NS = `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
const XML_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;

/** Pole Worda z numerem bieżącej strony; cyfrę w środku program podmienia, gdy układa strony. */
const PAGE_FIELD = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** Kartka A4 z marginesami 2,5 cm. */
const BOOK_PAGE = `<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>`;

const docxStyle = (id: string, name: string, pPr: string, rPr: string, based = "Normal") =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="${based}"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${pPr}</w:pPr>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}</w:style>`;

/**
 * Dopisuje do akapitu koniec sekcji (`w:sectPr` jest ostatnim dzieckiem `w:pPr`): następna sekcja zaczyna
 * się od nowej strony. Koniec stoi w ostatnim akapicie strony, nie w dodanym pustym, który przy pełnej
 * stronie spadłby na następną i zostawił pustą kartkę.
 */
function endSection(paragraph: string, sectPr: string): string {
  return paragraph.startsWith("<w:p><w:pPr>") ? paragraph.replace("</w:pPr>", () => `${sectPr}</w:pPr>`) : paragraph.replace("<w:p>", () => `<w:p><w:pPr>${sectPr}</w:pPr>`);
}

/**
 * Akapity dokumentu Worda: strony przed tekstem (tytułowa, dedykacja, motto) i sam tekst.
 * `noteGap` to odstęp między nagłówkiem a wierszem godziny i miejsca pod nim.
 */
function docxContent(book: BookSource, options: CompileOptions, noteGap = 120): Pick<DocxLayout, "front" | "body" | "extras"> {
  const list = sections(book, options);
  const front: string[] = [];
  const pictures = pictured(book, options);
  const extras: DocxExtras = { notes: { before: 0, seen: new Set(), parts: [] }, pictures, at: new Map(pictures.map(({ sha }, index) => [sha, index])) };
  const body: string[] = [];
  if (options.titlePage) {
    front.push(para("Title", [[{ text: book.title }]]));
    if (book.subtitle) front.push(para("Subtitle", [[{ text: book.subtitle }]]));
    if (book.author) front.push(para("Author", [[{ text: book.author }]]));
  }
  // Dedykacja i motto: każde na własnej stronie, w jej górnej części, bez nagłówka (więc i poza spisem treści Worda).
  for (const page of frontPages(book, options)) {
    if (front.length > 0) front.push(PAGE_BREAK);
    const style = page.kind === "dedication" ? "Dedication" : "Motto";
    front.push(`<w:p><w:pPr><w:spacing w:before="2400" w:after="0"/></w:pPr></w:p>`, ...docxBlocks(page.blocks, options.sceneBreak, extras, style, style));
    if (page.source) front.push(para("MottoSource", [page.source]));
  }
  const parts = list.some((section) => section.kind === "part");
  list.forEach((section, index) => {
    // Bez osobnych stron nową zaczyna część, pierwszy rozdział po niej i strona po tekście. Pierwsza rzecz
    // w tekście przerwy nie potrzebuje: od stron przed tekstem oddziela ją `docxPackage`.
    const fresh = options.pageBreaks || section.kind !== "chapter" || list[index - 1]?.kind === "part";
    if (fresh && body.length > 0) body.push(PAGE_BREAK);
    // Wiersz godziny i miejsca stoi tuż pod nagłówkiem, więc nagłówek oddaje mu swój odstęp.
    // Strona po tekście wygląda jak rozdział, ale w książce z częściami nie należy do ostatniej z nich.
    const extra = `${section.note ? `<w:spacing w:after="${noteGap}"/>` : ""}${section.kind === "back" && parts ? `<w:outlineLvl w:val="0"/>` : ""}`;
    if (section.heading) body.push(para(section.kind === "part" ? "Heading1" : "Heading2", [[{ text: section.heading }]], extra));
    if (section.note) body.push(para("Note", [[{ text: section.note }]]));
    body.push(...docxBlocks(section.blocks, options.sceneBreak, extras));
  });
  return { front, body, extras };
}

interface DocxLayout {
  front: string[];
  body: string[];
  /** Przypisy i obrazy zebrane przy składaniu akapitów. */
  extras: DocxExtras;
  /** Style akapitów: wnętrze `w:styles`. */
  styles: string;
  /** Style przypisów i obrazów; dokument dostaje tylko te, których używa. */
  extraStyles: { picture: string; pictureAlt: string; footnotes: string };
  /** Rozmiar i marginesy strony (`w:pgSz`, `w:pgMar`). */
  page: string;
  /** Akapit stopki albo nagłówka na stronach tekstu. Strony przed tekstem go nie dostają. */
  margin?: { part: "header" | "footer"; paragraph: string };
  /** Numer pierwszej strony tekstu; bez niego strony przed tekstem liczą się do numeracji. */
  firstPage?: number;
}

/**
 * Pliki dokumentu DOCX z gotowych akapitów. Nagłówek i stopka należą w Wordzie do sekcji, więc gdy tekst
 * je ma, strony przed nim są osobną sekcją bez nich: liczą się, ale numeru nie noszą.
 * Części przypisów, ustawienia z ich kreską, rodzaje plików obrazów i przestrzenie nazw rysunku dochodzą
 * tylko wtedy, gdy dokument ma przypis albo obraz; pliki obrazów podaje `docxMedia`.
 */
function docxPackage(layout: DocxLayout): Record<string, string> {
  const { front, body, page } = layout;
  const { notes, pictures } = layout.extras;
  const noted = notes.parts.length > 0;
  const described = [...front, ...body].some((part) => part.includes(`<w:pStyle w:val="PictureAlt"/>`));
  const margin = body.length > 0 ? layout.margin : undefined;
  const file = margin ? `${margin.part}1.xml` : "";
  const last = `<w:sectPr>${margin ? `<w:${margin.part}Reference w:type="default" r:id="rId2"/>` : ""}${page}${margin && layout.firstPage !== undefined ? `<w:pgNumType w:start="${layout.firstPage}"/>` : ""}</w:sectPr>`;
  const paragraphs =
    front.length === 0 || body.length === 0
      ? [...front, ...body]
      : margin
        ? [...front.slice(0, -1), endSection(front[front.length - 1] ?? "", `<w:sectPr>${page}</w:sectPr>`), ...body]
        : [...front, PAGE_BREAK, ...body];
  const kind = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const extensions = [...new Set(pictures.map(({ image }) => image.mime))].map((mime) => `<Default Extension="${imageExtension(mime)}" ContentType="${mime}"/>`).join("");
  const separator = (id: number, type: string, mark: string) =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/></w:pPr><w:r><w:${mark}/></w:r></w:p></w:footnote>`;
  const styles = [layout.styles, ...(pictures.length > 0 ? [layout.extraStyles.picture] : []), ...(described ? [layout.extraStyles.pictureAlt] : []), ...(noted ? [layout.extraStyles.footnotes] : [])].join("\n");
  return {
    "[Content_Types].xml": `${XML_HEAD}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${extensions}<Override PartName="/word/document.xml" ContentType="${kind}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${kind}.styles+xml"/>${margin ? `<Override PartName="/word/${file}" ContentType="${kind}.${margin.part}+xml"/>` : ""}${noted ? `<Override PartName="/word/footnotes.xml" ContentType="${kind}.footnotes+xml"/><Override PartName="/word/settings.xml" ContentType="${kind}.settings+xml"/>` : ""}</Types>`,
    "_rels/.rels": `${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/styles" Target="styles.xml"/>${margin ? `<Relationship Id="rId2" Type="${relation}/${margin.part}" Target="${file}"/>` : ""}${noted ? `<Relationship Id="rId${DOCX_NOTES_RID}" Type="${relation}/footnotes" Target="footnotes.xml"/><Relationship Id="rId${DOCX_NOTES_RID + 1}" Type="${relation}/settings" Target="settings.xml"/>` : ""}${pictures.map(({ image }, index) => `<Relationship Id="rId${DOCX_IMAGE_RID + index}" Type="${relation}/image" Target="${docxImagePath(index, image)}"/>`).join("")}</Relationships>`,
    "word/styles.xml": `${XML_HEAD}
<w:styles ${W_NS}>${styles}
</w:styles>`,
    ...(noted
      ? {
          "word/footnotes.xml": `${XML_HEAD}
<w:footnotes ${W_NS}>${separator(-1, "separator", "separator")}${separator(0, "continuationSeparator", "continuationSeparator")}${notes.parts.join("")}</w:footnotes>`,
          "word/settings.xml": `${XML_HEAD}
<w:settings ${W_NS}><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr></w:settings>`,
        }
      : {}),
    ...(margin ? { [`word/${file}`]: `${XML_HEAD}\n<w:${margin.part === "header" ? "hdr" : "ftr"} ${W_NS}>${margin.paragraph}</w:${margin.part === "header" ? "hdr" : "ftr"}>` } : {}),
    "word/document.xml": `${XML_HEAD}
<w:document ${W_NS}${margin || pictures.length > 0 ? ` ${R_NS}` : ""}${pictures.length > 0 ? ` ${DRAWING_NS}` : ""}><w:body>${paragraphs.join("")}${last}</w:body></w:document>`,
  };
}

/** Style dokumentu do czytania i redakcji: szeryfowe pismo, wyjustowane akapity z wcięciem. */
const BOOK_STYLES = `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="24"/><w:lang w:val="pl-PL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="336" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="425"/><w:jc w:val="both"/></w:pPr></w:style>
${docxStyle("First", "First Paragraph", `<w:ind w:firstLine="0"/>`, "")}
${docxStyle("Title", "Title", `<w:spacing w:before="3600" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:b/><w:sz w:val="56"/>`)}
${docxStyle("Subtitle", "Subtitle", `<w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/><w:sz w:val="32"/>`)}
${docxStyle("Author", "Author", `<w:spacing w:before="960"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:sz w:val="28"/>`)}
${docxStyle("Heading1", "heading 1", `<w:keepNext/><w:spacing w:before="2400" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>`, `<w:b/><w:sz w:val="44"/>`)}
${docxStyle("Heading2", "heading 2", `<w:keepNext/><w:spacing w:before="720" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/>`, `<w:b/><w:sz w:val="34"/>`)}
${docxStyle("Heading3", "heading 3", `<w:keepNext/><w:spacing w:before="360" w:after="180"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/>`, `<w:b/><w:sz w:val="26"/>`)}
${docxStyle("Quote", "Quote", `<w:spacing w:before="180" w:after="180"/><w:ind w:left="567" w:right="567" w:firstLine="0"/>`, `<w:i/>`)}
${docxStyle("Note", "Entry Note", `<w:keepNext/><w:spacing w:after="360"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`)}
${docxStyle("ListItem", "List Item", `<w:ind w:left="425" w:hanging="283"/><w:jc w:val="left"/>`, "")}
${docxStyle("Scene", "Scene Break", `<w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, "")}
${docxStyle("Dedication", "Dedication", `<w:spacing w:after="120"/><w:ind w:left="3118" w:firstLine="0"/><w:jc w:val="right"/>`, `<w:i/>`)}
${docxStyle("Motto", "Motto", `<w:spacing w:after="120"/><w:ind w:left="3969" w:firstLine="0"/><w:jc w:val="left"/>`, `<w:i/><w:sz w:val="22"/>`)}
${docxStyle("MottoSource", "Motto Source", `<w:spacing w:before="120"/><w:ind w:left="3969" w:firstLine="0"/><w:jc w:val="right"/>`, `<w:sz w:val="22"/>`)}
${docxStyle("Footer", "footer", `<w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:sz w:val="20"/>`)}`;

/** Znak odsyłacza do przypisu: styl znaku, po którym Word rozpoznaje przypis. */
const FOOTNOTE_REFERENCE = `<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>`;

const BOOK_EXTRAS: DocxLayout["extraStyles"] = {
  picture: docxStyle("Picture", "Picture", `<w:spacing w:before="240" w:after="240" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, ""),
  pictureAlt: docxStyle("PictureAlt", "Picture Description", `<w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`),
  footnotes: `${docxStyle("FootnoteText", "footnote text", `<w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>`, `<w:sz w:val="20"/>`)}\n${FOOTNOTE_REFERENCE}`,
};

/**
 * Pliki dokumentu DOCX (ścieżka → treść) ze stylami nagłówków, które rozpozna Word i LibreOffice.
 * Pliki obrazów podaje `docxMedia`.
 */
export function docxFiles(source: BookSource, options: CompileOptions): Record<string, string> {
  return docxPackage({
    ...docxContent(titled(source, options), options),
    styles: BOOK_STYLES,
    extraStyles: BOOK_EXTRAS,
    page: BOOK_PAGE,
    // Numer strony u dołu, pośrodku: pole, które Word i LibreOffice przeliczają same.
    ...(options.pageNumbers ? { margin: { part: "footer" as const, paragraph: `<w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>${PAGE_FIELD}</w:p>` } } : {}),
  });
}

/** Wiersz maszynopisu znormalizowanego mieści tyle znaków, a strona tyle wierszy: razem 1800 znaków. */
export const MANUSCRIPT_LINE = 60;
export const MANUSCRIPT_LINES = 30;

/** Tyle znaków ma żywa pagina, żeby w tym samym wierszu zmieścił się jeszcze numer strony. */
const RUNNING_HEAD = 52;

/** Skraca napis do `max` znaków: na granicy słowa (odstęp albo łącznik w nazwisku), z wielokropkiem na końcu. */
function shortened(text: string, max: number): string {
  const signs = Array.from(text);
  if (signs.length <= max) return text;
  const room = Math.max(1, max - 1);
  const head = signs.slice(0, room).join("");
  const next = signs[room];
  const edge = Math.max(head.lastIndexOf(" "), head.lastIndexOf("-"));
  // Cięcie trafia w koniec słowa albo cofa się do ostatniego odstępu. Słowo dłuższe niż pół wiersza
  // jest cięte w środku: inaczej z napisu zostałby sam początek.
  let kept = next === " " || next === "-" || edge < head.length / 2 ? head : head.slice(0, edge);
  // Przed wielokropkiem nie zostaje znak przestankowy ani wyraz z jednej litery („latarnik z…”).
  // Napis ma tu najwyżej `max` znaków, więc pętla jest krótka.
  for (let before = ""; before !== kept; ) {
    before = kept;
    kept = kept.replace(/[\s.,;:!?…–—-]+$/u, "").replace(/\s[aiouwzAIOUWZ]$/u, "");
  }
  return `${kept}…`;
}

/**
 * Żywa pagina maszynopisu: autor i tytuł w jednym wierszu. Długi tytuł jest skracany, bo nagłówek w dwóch
 * wierszach zepchnąłby tekst w dół strony i wiersze przestałyby się liczyć do trzydziestu.
 */
export function runningHead(book: Pick<BookSource, "title" | "author">, room = RUNNING_HEAD): string {
  const title = book.title.replace(/\s+/g, " ").trim();
  const author = (book.author ?? "").replace(/\s+/g, " ").trim();
  if (!author) return shortened(title, room);
  const full = `${author} / ${title}`;
  if (Array.from(full).length <= room) return full;
  // Autor zostaje cały, dopóki mieści się w połowie wiersza; resztę dostaje tytuł.
  const name = shortened(author, Math.floor(room / 2) - 2);
  return `${name} / ${shortened(title, room - Array.from(name).length - 3)}`;
}

/**
 * Kartka maszynopisu: A4, lewy margines 3,5 cm na uwagi redaktora. Na szerokość tekstu (8700 dwudziestych
 * części punktu) wchodzi 60 znaków pisma Courier New 12 pt (znak ma 0,6 kwadratu, czyli 144 jednostki),
 * a 61. już nie; na wysokość (14 500) 30 wierszy co 24 pt, a 31. już nie.
 */
const MANUSCRIPT_PAGE = `<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1170" w:right="1222" w:bottom="1168" w:left="1984" w:header="567" w:footer="567" w:gutter="0"/>`;
const MANUSCRIPT_WIDTH = 8700;

/**
 * Style maszynopisu znormalizowanego: jedno pismo maszynowe w jednym stopniu, wiersze dokładnie co 24 pt
 * (podwójny odstęp), tekst do lewej z wcięciem akapitowym na pięć znaków, bez przenoszenia wdów i sierot,
 * bo strona ma mieć swoje 30 wierszy. Odstępy nagłówków są wielokrotnością wiersza, żeby siatka się nie rozjechała.
 * Courier New jest w Windows i macOS, a LibreOffice podstawia za niego pismo o tych samych szerokościach.
 */
const MANUSCRIPT_STYLES = `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Courier New" w:eastAsia="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="pl-PL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl w:val="0"/><w:spacing w:before="0" w:after="0" w:line="480" w:lineRule="exact"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="720"/><w:jc w:val="left"/></w:pPr></w:style>
${docxStyle("First", "First Paragraph", `<w:ind w:firstLine="720"/>`, "")}
${docxStyle("Title", "Title", `<w:spacing w:before="4800" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:b/>`)}
${docxStyle("Subtitle", "Subtitle", `<w:spacing w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`)}
${docxStyle("Author", "Author", `<w:spacing w:before="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, "")}
${docxStyle("Heading1", "heading 1", `<w:keepNext/><w:spacing w:before="4800" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>`, `<w:b/>`)}
${docxStyle("Heading2", "heading 2", `<w:keepNext/><w:spacing w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/>`, `<w:b/>`)}
${docxStyle("Heading3", "heading 3", `<w:keepNext/><w:spacing w:before="480"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/>`, `<w:b/>`)}
${docxStyle("Quote", "Quote", `<w:ind w:left="720" w:firstLine="0"/>`, `<w:i/>`)}
${docxStyle("Note", "Entry Note", `<w:keepNext/><w:spacing w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`)}
${docxStyle("ListItem", "List Item", `<w:ind w:left="720" w:hanging="432"/>`, "")}
${docxStyle("Scene", "Scene Break", `<w:ind w:firstLine="0"/><w:jc w:val="center"/>`, "")}
${docxStyle("Dedication", "Dedication", `<w:ind w:left="2880" w:firstLine="0"/><w:jc w:val="right"/>`, `<w:i/>`)}
${docxStyle("Motto", "Motto", `<w:ind w:left="2880" w:firstLine="0"/>`, `<w:i/>`)}
${docxStyle("MottoSource", "Motto Source", `<w:ind w:left="2880" w:firstLine="0"/><w:jc w:val="right"/>`, "")}
${docxStyle("Header", "header", `<w:tabs><w:tab w:val="right" w:pos="${MANUSCRIPT_WIDTH}"/></w:tabs><w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/>`, "")}`;

/**
 * Przypisy i obrazy w maszynopisie. Wiersz obrazu nie może mieć stałej wysokości, bo Word uciąłby obraz do
 * jednego wiersza; przypis zostaje w tym samym piśmie i stopniu, z pojedynczym odstępem.
 */
const MANUSCRIPT_EXTRAS: DocxLayout["extraStyles"] = {
  picture: docxStyle("Picture", "Picture", `<w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, ""),
  pictureAlt: docxStyle("PictureAlt", "Picture Description", `<w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`),
  footnotes: `${docxStyle("FootnoteText", "footnote text", `<w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/>`, "")}\n${FOOTNOTE_REFERENCE}`,
};

/**
 * Maszynopis znormalizowany w pliku DOCX, do wysłania wydawnictwu albo na konkurs: około 1800 znaków na
 * stronie (30 wierszy po 60 znaków), pismo maszynowe, podwójny odstęp, szerokie marginesy, tekst do lewej
 * z wcięciami akapitów, każdy rozdział od nowej strony. Strony tekstu mają u góry autora i tytuł, a po prawej
 * numer liczony od pierwszej strony tekstu; strona tytułowa, dedykacja i motto zostają bez nagłówka.
 * Ten układ numeruje strony zawsze: maszynopisu bez numerów nikt nie przyjmie.
 */
export function manuscriptDocxFiles(source: BookSource, options: CompileOptions): Record<string, string> {
  const book = titled(source, options);
  return docxPackage({
    ...docxContent(book, { ...options, pageBreaks: true }, 0),
    styles: MANUSCRIPT_STYLES,
    extraStyles: MANUSCRIPT_EXTRAS,
    page: MANUSCRIPT_PAGE,
    margin: { part: "header", paragraph: `<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(runningHead(book))}</w:t></w:r><w:r><w:tab/></w:r>${PAGE_FIELD}</w:p>` },
    firstPage: 1,
  });
}

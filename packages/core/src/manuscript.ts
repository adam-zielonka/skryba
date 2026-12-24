/**
 * Składanie książki: z rozdziałów w Markdownie powstaje jeden plik
 * (Markdown, HTML do druku, EPUB, DOCX). Rozumiany jest ten zakres Markdownu,
 * którego używa edytor: nagłówki, akapity, cytaty, listy, wyróżnienia
 * i przerwa między scenami (`***`).
 */

import { typeset, typesetBlocks, typesetInlines } from "./typography.ts";

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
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
  | { type: "break" };

/** Znak, przy którym podkreślnik jest częścią słowa, a nie znacznikiem. */
const WORD = "[\\p{L}\\p{N}_]";

/**
 * Wyróżnienie gwiazdkami albo podkreślnikami. Podkreślniki otwierają je i zamykają tylko na granicy
 * słowa (jak w CommonMark): inaczej „jan_przyklad_88” traciłby je i stawał się kursywą.
 */
const marked = (stars: string, lines: string) =>
  `(${stars})(?=\\S)([\\s\\S]+?)(?<=\\S)${stars}|(?<!${WORD})(${lines})(?=\\S)([\\s\\S]+?)(?<=\\S)${lines}(?!${WORD})`;

const EMPHASIS = new RegExp([marked("\\*\\*\\*", "___"), marked("\\*\\*", "__"), marked("\\*", "_")].join("|"), "u");

export function parseInline(source: string, style: { bold?: boolean; italic?: boolean } = {}): Inline[] {
  const text = source.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const match = EMPHASIS.exec(text);
  if (!match) return text ? [{ text: text.replace(/\\([*_`#>\\-])/g, "$1"), ...style }] : [];
  // Z sześciu wariantów pasuje jeden: jego dwie grupy to znacznik i treść.
  const [marker = "", inner = ""] = match.slice(1).filter((group) => group !== undefined);
  const nested = {
    ...style,
    ...(marker.length >= 2 ? { bold: true } : {}),
    ...(marker.length !== 2 ? { italic: true } : {}),
  };
  return [
    ...parseInline(text.slice(0, match.index), style),
    ...parseInline(inner, nested),
    ...parseInline(text.slice(match.index + match[0].length), style),
  ];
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
  let paragraph: string[] = [];
  let quote: string[] = [];
  let list: { ordered: boolean; items: string[]; marks: { number: number; close: string }[] } | null = null;
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: "paragraph", lines: paragraph.map((l) => parseInline(l)) });
    if (quote.length > 0) blocks.push({ type: "quote", lines: quote.map((l) => parseInline(l)) });
    if (list) blocks.push({ type: "list", ordered: list.ordered, items: list.items.map((l) => parseInline(l)), ...(list.ordered ? { marks: listMarks(list.marks) } : {}) });
    paragraph = [];
    quote = [];
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    if (SCENE_BREAK.test(line)) {
      flush();
      blocks.push({ type: "break" });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: (heading[1] ?? "#").length, inlines: parseInline(heading[2] ?? "") });
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      if (paragraph.length > 0 || list) flush();
      quote.push(quoted[1] ?? "");
      continue;
    }
    // Numer ma najwyżej dziewięć cyfr, jak w CommonMark: dłuższy ciąg cyfr z kropką to zwykły akapit.
    const item = /^\s*(?:([-*+])|(\d{1,9})([.)]))\s+(.*)$/.exec(line);
    if (item) {
      const ordered = item[2] !== undefined;
      if (paragraph.length > 0 || quote.length > 0 || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [], marks: [] };
      list.items.push(item[4] ?? "");
      if (ordered) list.marks.push({ number: Number(item[2]), close: item[3] ?? "." });
      continue;
    }
    if (quote.length > 0 || list) flush();
    paragraph.push(line.trim());
  }
  flush();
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

/** Strony po tekście: posłowie i nota o autorze, każda pod swoim nagłówkiem. */
function backPages(book: BookSource, options: CompileOptions): Section[] {
  const pages: Section[] = [];
  for (const [field, fallback] of BACK_PAGES) {
    const text = book[field];
    if (!text?.trim()) continue;
    const parsed = parseBlocks(text);
    const [first, ...rest] = options.typography ? typesetBlocks(parsed) : parsed;
    // Autor może nazwać stronę po swojemu („O autorce”, „Od tłumacza”): jej pierwszy nagłówek zastępuje domyślny.
    const own = first?.type === "heading" ? first.inlines.map((inline) => inline.text).join("").trim() : "";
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
  if (book.dedication?.trim()) pages.push({ kind: "dedication", blocks: blocksOf(book.dedication) });
  if (book.motto?.trim()) {
    const source = parseInline((book.mottoSource ?? "").replace(/\s+/g, " ").trim());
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

function mdInline(inlines: Inline[]): string {
  return inlines
    .map((i) => {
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

/** Treść rozdziału albo strony dodatkowej z powrotem w Markdownie, blok po bloku. */
function mdBlocks(blocks: Block[], sceneBreak: string): string[] {
  return blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return `${"#".repeat(Math.min(6, block.level + 2))} ${mdInline(block.inlines)}`;
      case "paragraph":
        return block.lines.map(mdInline).join("\n");
      case "quote":
        return block.lines.map((l) => `> ${mdInline(l)}`).join("\n");
      case "list":
        return block.items.map((l, i) => `${block.ordered ? itemMark(block, i) : "-"} ${mdInline(l)}`).join("\n");
      case "break":
        return sceneBreak;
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
  for (const page of frontPages(book, options)) {
    const body = [...mdBlocks(page.blocks, options.sceneBreak), ...(page.source ? [mdInline(page.source)] : [])];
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
    out.push(...mdBlocks(section.blocks, options.sceneBreak));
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

function htmlInline(inlines: Inline[]): string {
  return inlines
    .map((i) => {
      let html = escapeXml(i.text);
      if (i.italic) html = `<em>${html}</em>`;
      if (i.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");
}

/** Treść rozdziału jako XHTML (poprawny także w EPUB). */
export function blocksToHtml(blocks: Block[], sceneBreak: string): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading":
          return `<h${Math.min(6, block.level + 2)}>${htmlInline(block.inlines)}</h${Math.min(6, block.level + 2)}>`;
        case "paragraph":
          return `<p>${block.lines.map(htmlInline).join("<br/>")}</p>`;
        case "quote":
          return `<blockquote><p>${block.lines.map(htmlInline).join("<br/>")}</p></blockquote>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          // Przeglądarka i czytnik liczą od jedynki w górę; numer dostaje tylko pozycja, która z tego wypada.
          let expected = 1;
          const items = block.items.map((l, i) => {
            const number = block.ordered ? Number.parseInt(itemMark(block, i), 10) : expected;
            const value = number === expected ? "" : ` value="${number}"`;
            expected = number + 1;
            return `<li${value}>${htmlInline(l)}</li>`;
          });
          return `<${tag}>${items.join("")}</${tag}>`;
        }
        case "break":
          return `<p class="scene">${escapeXml(sceneBreak)}</p>`;
      }
    })
    .join("\n");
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
`.trim();

/** Nagłówek rozdziału w HTML z wierszem godziny i miejsca; tekst składany bez tytułu nie ma nagłówka wcale. */
const chapterHeading = (section: Section) =>
  (section.heading ? `<h2${section.note ? ` class="noted"` : ""}>${escapeXml(section.heading)}</h2>\n` : "") + (section.note ? `<p class="note">${escapeXml(section.note)}</p>\n` : "");

/** Dedykacja albo motto jako XHTML; `mark` to znacznik rodzaju strony dla czytnika EPUB. */
function frontHtml(page: FrontPage, sceneBreak: string, mark = ""): string {
  const source = page.source ? `\n<p class="motto-source">${htmlInline(page.source)}</p>` : "";
  return `<section class="${page.kind}"${mark}>${blocksToHtml(page.blocks, sceneBreak)}${source}</section>`;
}

/** Część, rozdział albo strona po tekście jako XHTML. */
function sectionHtml(section: Section, sceneBreak: string, id: string): string {
  if (section.kind === "part") return `<section class="part"${id}><h1>${escapeXml(section.heading)}</h1></section>`;
  return `<section class="chapter${section.kind === "back" ? " back" : ""}"${id}>${chapterHeading(section)}${blocksToHtml(section.blocks, sceneBreak)}</section>`;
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

/** Jedna strona HTML do czytania i druku (PDF przez „Drukuj” w przeglądarce). */
export function compileHtml(source: BookSource, options: CompileOptions): string {
  const book = titled(source, options);
  const list = sections(book, options);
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
  for (const page of frontPages(book, options)) body.push(frontHtml(page, options.sceneBreak));
  if (options.toc && list.length > 1) {
    body.push(
      `<nav class="toc"><h2>Spis treści</h2><ol>${list
        .map((s, i) => `<li class="toc-${s.kind}"><a href="#s${i}">${escapeXml(tocLabel(s, book.title))}</a></li>`)
        .join("")}</ol></nav>`,
    );
  }
  list.forEach((section, i) => body.push(sectionHtml(section, options.sceneBreak, ` id="s${i}"`)));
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

/**
 * Pliki książki EPUB 3 (ścieżka → treść). `mimetype` jest pierwszy i musi
 * trafić do archiwum bez kompresji. Z okładką (`meta.cover`) plik dostaje jej stronę i wpisy; obraz
 * pod ścieżką `epubCoverPath` dokłada pakujący.
 */
export function epubFiles(source: BookSource, options: CompileOptions, meta: { id: string; modified: string; cover?: EpubCover }): Record<string, string> {
  const book = titled(source, options);
  const list = sections(book, options);
  const cover = meta.cover ? epubCover(meta.cover, book.title) : null;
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
    files[`OEBPS/${page.kind}.xhtml`] = xhtml(page.kind === "dedication" ? "Dedykacja" : "Motto", frontHtml(page, options.sceneBreak, ` epub:type="${page.kind === "dedication" ? "dedication" : "epigraph"}"`));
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
          return section ? sectionHtml(section, options.sceneBreak, i === group[0] ? "" : ` id="c${i + 1}"`) : "";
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

function run(inline: Inline): string {
  const props = `${inline.bold ? "<w:b/>" : ""}${inline.italic ? "<w:i/>" : ""}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(inline.text)}</w:t></w:r>`;
}

function para(style: string | null, lines: Inline[][], extra = ""): string {
  const runs = lines.map((line) => line.map(run).join("")).join("<w:r><w:br/></w:r>");
  const props = `${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}`;
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${runs}</w:p>`;
}

const PAGE_BREAK = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;

/**
 * Akapity treści w dokumencie Worda. Pierwszy akapit po nagłówku i po przerwie między scenami ma styl
 * `lead` (bez wcięcia), pozostałe `rest`; dedykacja i motto podają tu własny styl dla wszystkich.
 */
function docxBlocks(blocks: Block[], sceneBreak: string, lead: string | null = "First", rest: string | null = null): string[] {
  const out: string[] = [];
  let first = true;
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        out.push(para("Heading3", [block.inlines]));
        first = true;
        continue;
      case "paragraph":
        out.push(para(first ? lead : rest, block.lines));
        break;
      case "quote":
        out.push(para("Quote", block.lines));
        break;
      case "list":
        block.items.forEach((item, i) => out.push(para("ListItem", [[{ text: block.ordered ? `${itemMark(block, i)} ` : "– " }, ...item]])));
        break;
      case "break":
        out.push(para("Scene", [[{ text: sceneBreak }]]));
        first = true;
        continue;
    }
    first = false;
  }
  return out;
}

const W_NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const R_NS = `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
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
function docxContent(book: BookSource, options: CompileOptions, noteGap = 120): { front: string[]; body: string[] } {
  const list = sections(book, options);
  const front: string[] = [];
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
    front.push(`<w:p><w:pPr><w:spacing w:before="2400" w:after="0"/></w:pPr></w:p>`, ...docxBlocks(page.blocks, options.sceneBreak, style, style));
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
    body.push(...docxBlocks(section.blocks, options.sceneBreak));
  });
  return { front, body };
}

interface DocxLayout {
  front: string[];
  body: string[];
  /** Style akapitów: wnętrze `w:styles`. */
  styles: string;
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
 */
function docxPackage(layout: DocxLayout): Record<string, string> {
  const { front, body, page } = layout;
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
  return {
    "[Content_Types].xml": `${XML_HEAD}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${kind}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${kind}.styles+xml"/>${margin ? `<Override PartName="/word/${file}" ContentType="${kind}.${margin.part}+xml"/>` : ""}</Types>`,
    "_rels/.rels": `${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/styles" Target="styles.xml"/>${margin ? `<Relationship Id="rId2" Type="${relation}/${margin.part}" Target="${file}"/>` : ""}</Relationships>`,
    "word/styles.xml": `${XML_HEAD}
<w:styles ${W_NS}>${layout.styles}
</w:styles>`,
    ...(margin ? { [`word/${file}`]: `${XML_HEAD}\n<w:${margin.part === "header" ? "hdr" : "ftr"} ${W_NS}>${margin.paragraph}</w:${margin.part === "header" ? "hdr" : "ftr"}>` } : {}),
    "word/document.xml": `${XML_HEAD}
<w:document ${W_NS}${margin ? ` ${R_NS}` : ""}><w:body>${paragraphs.join("")}${last}</w:body></w:document>`,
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

/** Pliki dokumentu DOCX (ścieżka → treść) ze stylami nagłówków, które rozpozna Word i LibreOffice. */
export function docxFiles(source: BookSource, options: CompileOptions): Record<string, string> {
  return docxPackage({
    ...docxContent(titled(source, options), options),
    styles: BOOK_STYLES,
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
    page: MANUSCRIPT_PAGE,
    margin: { part: "header", paragraph: `<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(runningHead(book))}</w:t></w:r><w:r><w:tab/></w:r>${PAGE_FIELD}</w:p>` },
    firstPage: 1,
  });
}

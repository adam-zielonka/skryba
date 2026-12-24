/**
 * Składanie książki: z rozdziałów w Markdownie powstaje jeden plik
 * (Markdown, HTML do druku, EPUB, DOCX). Rozumiany jest ten zakres Markdownu,
 * którego używa edytor: nagłówki, akapity, cytaty, listy, wyróżnienia
 * i przerwa między scenami (`***`).
 */

import { typeset, typesetBlocks } from "./typography.ts";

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
}

export const DEFAULT_COMPILE: CompileOptions = { titlePage: true, toc: true, numbering: "arabic", sceneBreak: "* * *", typography: true, pageBreaks: true };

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
  kind: "part" | "chapter";
  heading: string;
  blocks: Block[];
  /** Wiersz pod nagłówkiem (godzina i miejsce wpisu). */
  note?: string;
  /** Pozycja spisu treści, gdy jest inna niż nagłówek. */
  toc?: string;
}

/** Nagłówek tekstu bez tytułu, jak nad wierszem w tomiku. */
export const UNTITLED = "* * *";

/** Rozdziały z gotowymi nagłówkami (numeracja liczy same rozdziały, bez części). */
export function sections(book: BookSource, options: CompileOptions): Section[] {
  let number = 0;
  const set = (text: string) => (options.typography ? typeset(text) : text);
  return book.chapters.map((chapter) => {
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

export function compileMarkdown(source: BookSource, options: CompileOptions): string {
  const book = titled(source, options);
  const out: string[] = [];
  if (options.titlePage) {
    out.push(`# ${book.title}`);
    if (book.subtitle) out.push(`*${book.subtitle}*`);
    if (book.author) out.push(book.author);
  }
  for (const section of sections(book, options)) {
    if (section.heading) out.push(`${section.kind === "part" ? "#" : "##"} ${section.heading}`);
    if (section.note) out.push(noteLine(section.note));
    for (const block of section.blocks) {
      switch (block.type) {
        case "heading":
          out.push(`${"#".repeat(Math.min(6, block.level + 2))} ${mdInline(block.inlines)}`);
          break;
        case "paragraph":
          out.push(block.lines.map(mdInline).join("\n"));
          break;
        case "quote":
          out.push(block.lines.map((l) => `> ${mdInline(l)}`).join("\n"));
          break;
        case "list":
          out.push(block.items.map((l, i) => `${block.ordered ? itemMark(block, i) : "-"} ${mdInline(l)}`).join("\n"));
          break;
        case "break":
          out.push(options.sceneBreak);
          break;
      }
    }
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
`.trim();

/** Nagłówek rozdziału w HTML z wierszem godziny i miejsca; tekst składany bez tytułu nie ma nagłówka wcale. */
const chapterHeading = (section: Section) =>
  (section.heading ? `<h2${section.note ? ` class="noted"` : ""}>${escapeXml(section.heading)}</h2>\n` : "") + (section.note ? `<p class="note">${escapeXml(section.note)}</p>\n` : "");

/** Pozycja spisu treści: nagłówek, a przy tekście bez tytułu jego początek. */
const tocLabel = (section: Section, fallback: string) => section.toc ?? (section.heading || fallback);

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
  if (options.toc && list.length > 1) {
    body.push(
      `<nav class="toc"><h2>Spis treści</h2><ol>${list
        .map((s, i) => `<li class="toc-${s.kind}"><a href="#s${i}">${escapeXml(tocLabel(s, book.title))}</a></li>`)
        .join("")}</ol></nav>`,
    );
  }
  list.forEach((section, i) => {
    body.push(
      section.kind === "part"
        ? `<section class="part" id="s${i}"><h1>${escapeXml(section.heading)}</h1></section>`
        : `<section class="chapter" id="s${i}">${chapterHeading(section)}${blocksToHtml(section.blocks, options.sceneBreak)}</section>`,
    );
  });
  // Bez osobnych stron nową zaczyna tylko to, co stoi po stronie tytułowej, spisie treści albo nagłówku części.
  const breaks = options.pageBreaks ? ".title-page, .part, .toc, .chapter" : ".title-page, .part, .toc, .title-page + .chapter, .toc + .chapter, .part + .chapter";
  const print = `
@page { margin: 2.2cm 2cm; }
body { max-width: 34em; margin: 0 auto; padding: 2em 1.2em; color: #1d1b18; background: #fff; }
.title-page, .part { min-height: 60vh; }
.toc a { color: inherit; text-decoration: none; }
@media print {
  body { max-width: none; padding: 0; font-size: 11.5pt; }
  ${breaks} { break-before: page; }
  .title-page { break-before: auto; }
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

/**
 * Pliki książki EPUB 3 (ścieżka → treść). `mimetype` jest pierwszy i musi
 * trafić do archiwum bez kompresji.
 */
export function epubFiles(source: BookSource, options: CompileOptions, meta: { id: string; modified: string }): Record<string, string> {
  const book = titled(source, options);
  const list = sections(book, options);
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
  // Czytnik zaczyna nową stronę z każdym plikiem. Bez osobnych stron rozdziały idą więc w jednym pliku,
  // jeden pod drugim; nowy plik zaczyna część i pierwszy rozdział po niej, tak jak w pliku Worda.
  const groups: number[][] = [];
  list.forEach((section, i) => {
    const fresh = options.pageBreaks || section.kind === "part" || i === 0 || list[i - 1]?.kind === "part";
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
          if (!section) return "";
          const id = i === group[0] ? "" : ` id="c${i + 1}"`;
          return section.kind === "part"
            ? `<section class="part"${id}><h1>${escapeXml(section.heading)}</h1></section>`
            : `<section class="chapter"${id}>${chapterHeading(section)}${blocksToHtml(section.blocks, options.sceneBreak)}</section>`;
        })
        .join("\n"),
    );
    spine.push(names[g] ?? "");
  });
  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="style.css" media-type="text/css"/>`,
    ...(options.titlePage ? [`<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>`] : []),
    ...names.map((n) => `<item id="${n}" href="${n}.xhtml" media-type="application/xhtml+xml"/>`),
  ];
  files["OEBPS/content.opf"] = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="pl">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">urn:uuid:${escapeXml(meta.id)}</dc:identifier>
<dc:title>${escapeXml(book.title)}</dc:title>
<dc:language>pl</dc:language>
${book.author ? `<dc:creator>${escapeXml(book.author)}</dc:creator>\n` : ""}<meta property="dcterms:modified">${meta.modified}</meta>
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

/** Pliki dokumentu DOCX (ścieżka → treść) ze stylami nagłówków, które rozpozna Word i LibreOffice. */
export function docxFiles(source: BookSource, options: CompileOptions): Record<string, string> {
  const book = titled(source, options);
  const body: string[] = [];
  if (options.titlePage) {
    body.push(para("Title", [[{ text: book.title }]]));
    if (book.subtitle) body.push(para("Subtitle", [[{ text: book.subtitle }]]));
    if (book.author) body.push(para("Author", [[{ text: book.author }]]));
  }
  sections(book, options).forEach((section, index, list) => {
    // Bez osobnych stron nową zaczyna część i pierwszy rozdział po niej albo po stronie tytułowej.
    const fresh = options.pageBreaks || section.kind === "part" || index === 0 || list[index - 1]?.kind === "part";
    if (fresh && (index > 0 || options.titlePage)) body.push(PAGE_BREAK);
    // Wiersz godziny i miejsca stoi tuż pod nagłówkiem, więc nagłówek oddaje mu swój odstęp.
    if (section.heading) body.push(para(section.kind === "part" ? "Heading1" : "Heading2", [[{ text: section.heading }]], section.note ? `<w:spacing w:after="120"/>` : ""));
    if (section.note) body.push(para("Note", [[{ text: section.note }]]));
    let first = true;
    for (const block of section.blocks) {
      switch (block.type) {
        case "heading":
          body.push(para("Heading3", [block.inlines]));
          first = true;
          continue;
        case "paragraph":
          body.push(para(first ? "First" : null, block.lines));
          break;
        case "quote":
          body.push(para("Quote", block.lines));
          break;
        case "list":
          block.items.forEach((item, i) =>
            body.push(para("ListItem", [[{ text: block.ordered ? `${itemMark(block, i)} ` : "– " }, ...item]])),
          );
          break;
        case "break":
          body.push(para("Scene", [[{ text: options.sceneBreak }]]));
          first = true;
          continue;
      }
      first = false;
    }
  });
  const style = (id: string, name: string, pPr: string, rPr: string, based = "Normal") =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="${based}"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`;
  const ns = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
  return {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "word/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="24"/><w:lang w:val="pl-PL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="336" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="425"/><w:jc w:val="both"/></w:pPr></w:style>
${style("First", "First Paragraph", `<w:ind w:firstLine="0"/>`, "")}
${style("Title", "Title", `<w:spacing w:before="3600" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:b/><w:sz w:val="56"/>`)}
${style("Subtitle", "Subtitle", `<w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/><w:sz w:val="32"/>`)}
${style("Author", "Author", `<w:spacing w:before="960"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:sz w:val="28"/>`)}
${style("Heading1", "heading 1", `<w:keepNext/><w:spacing w:before="2400" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>`, `<w:b/><w:sz w:val="44"/>`)}
${style("Heading2", "heading 2", `<w:keepNext/><w:spacing w:before="720" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/>`, `<w:b/><w:sz w:val="34"/>`)}
${style("Heading3", "heading 3", `<w:keepNext/><w:spacing w:before="360" w:after="180"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/>`, `<w:b/><w:sz w:val="26"/>`)}
${style("Quote", "Quote", `<w:spacing w:before="180" w:after="180"/><w:ind w:left="567" w:right="567" w:firstLine="0"/>`, `<w:i/>`)}
${style("Note", "Entry Note", `<w:keepNext/><w:spacing w:after="360"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, `<w:i/>`)}
${style("ListItem", "List Item", `<w:ind w:left="425" w:hanging="283"/><w:jc w:val="left"/>`, "")}
${style("Scene", "Scene Break", `<w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>`, "")}
</w:styles>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${ns}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  };
}

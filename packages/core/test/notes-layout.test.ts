import assert from "node:assert/strict";
import { test } from "node:test";
import { type BookImage, type BookSource, DEFAULT_COMPILE, bookImages, compileHtml, compileMarkdown, docxFiles, docxMedia, epubFiles, epubMedia, manuscriptDocxFiles, parseBlocks } from "../src/index.ts";
import { all, checkDocx, parseXml, textOf } from "./ooxml.ts";

/**
 * Przypisy i obrazy razem z tym, co złożony plik ma poza nimi: strony dodatkowe książki, okładka, numery stron,
 * maszynopis. Każde z osobna sprawdza własny plik testów; tutaj chodzi o to, czy się nie zderzają.
 */

const MAPA = "a1".repeat(32);
const LISC = "b2".repeat(32);

function png(width: number, height: number): Uint8Array {
  const data = new Uint8Array(24);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  return data;
}
const picture = (width: number, height: number): BookImage => ({ mime: "image/png", width, height, data: png(width, height) });

const BOOK: BookSource = {
  title: "Latarnia",
  author: "Autor Pokazowy",
  chapters: [
    { part: "Część pierwsza", title: "", text: "" },
    { title: "Mgła", text: `Mgła[^1] stała nad portem[^2].\n\n![Mapa zatoki](skryba:obraz/${MAPA})\n\nNikt nie wypływał[^1].\n\n[^1]: Zapis z dziennika.\n\n[^2]: Dziś przystań.` },
    { title: "Sygnał", text: "Sygnał[^1] szedł po wodzie.\n\n[^1]: Dwa długie." },
  ],
  dedication: "Mojej siostrze[^1]\n\n[^1]: Tej młodszej.",
  motto: "Kto liczy fale, ten nie liczy dni.",
  mottoSource: "Latarnik z Rozewia %% sprawdzić %%",
  afterword: `Ta książka powstała w zimie[^zima].\n\n![Liść](skryba:obraz/${LISC})\n\n[^zima]: Tej długiej.`,
  images: new Map([
    [MAPA, picture(800, 600)],
    [LISC, picture(300, 400)],
  ]),
};
const PLAIN = { ...DEFAULT_COMPILE, typography: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };

test("Word: przypisy i obrazy obok stopki, dedykacji i posłowia dają spójną paczkę w obu układach", () => {
  assert.deepEqual(bookImages(BOOK), [MAPA, LISC]);
  for (const [name, files] of [
    ["zwykły", docxFiles(BOOK, PLAIN)],
    ["bez numerów", docxFiles(BOOK, { ...PLAIN, pageNumbers: false })],
    ["z typografią", docxFiles(BOOK, DEFAULT_COMPILE)],
    ["maszynopis", manuscriptDocxFiles(BOOK, PLAIN)],
  ] as const) {
    const media = docxMedia(BOOK, PLAIN);
    assert.equal(Object.keys(media).length, 2, name);
    const parts = checkDocx(files, Object.keys(media));
    const document = parts["word/document.xml"];
    assert.ok(document);
    // Word numeruje sam, przez cały dokument; drugi odsyłacz do tego samego przypisu to cyfra, nie nowy przypis.
    assert.deepEqual(all(document, "w:footnoteReference").map((node) => node.attrs["w:id"]), ["1", "2", "3", "4", "5"], name);
    const notes = all(parts["word/footnotes.xml"] as NonNullable<typeof document>, "w:footnote").filter((node) => node.attrs["w:type"] === undefined);
    assert.deepEqual(notes.map((node) => textOf(node).replaceAll("\u00A0", " ").trim()), ["Tej młodszej.", "Zapis z dziennika.", "Dziś przystań.", "Dwa długie.", "Tej długiej."], name);
    assert.equal(all(document, "w:drawing").length, 2, name);
    // Uwaga ze źródła motta i treść przypisów nie stoją w samym tekście.
    assert.doesNotMatch(textOf(document), /sprawdzić|Dwa długie/, name);
  }
});

test("maszynopis: obraz nie jest ucięty stałą wysokością wiersza, a przypis ma ten sam krój co tekst", () => {
  const parts = checkDocx(manuscriptDocxFiles(BOOK, PLAIN), Object.keys(docxMedia(BOOK, PLAIN)));
  const document = parts["word/document.xml"];
  const styles = parts["word/styles.xml"];
  assert.ok(document && styles);
  const holder = all(document, "w:p").find((node) => all(node, "w:drawing").length > 0);
  const used = holder ? all(holder, "w:pStyle")[0]?.attrs["w:val"] : undefined;
  const style = all(styles, "w:style").find((node) => node.attrs["w:styleId"] === used);
  assert.ok(style, "akapit z obrazem ma własny styl");
  assert.notEqual(all(style, "w:spacing")[0]?.attrs["w:lineRule"], "exact");
  assert.match(JSON.stringify(all(styles, "w:style").find((node) => node.attrs["w:styleId"] === "FootnoteText")), /FootnoteText/);
  assert.doesNotMatch(JSON.stringify(all(styles, "w:style").find((node) => node.attrs["w:styleId"] === "FootnoteText")), /Garamond|Georgia|Times/);
});

test("EPUB i HTML: przypisy na każdej stronie mają własne identyfikatory, a obrazy są w spisie raz", () => {
  const cover = { mime: "image/jpeg" as const, width: 1200, height: 1800 };
  const files = epubFiles(BOOK, PLAIN, { ...META, cover });
  const media = epubMedia(BOOK, PLAIN);
  assert.equal(Object.keys(media).length, 2);
  const manifest = parseXml(files["OEBPS/content.opf"] ?? "", "content.opf");
  const items = all(manifest, "item");
  assert.equal(new Set(items.map((node) => node.attrs.id)).size, items.length, "identyfikatory w spisie się powtarzają");
  for (const path of Object.keys(media)) assert.equal(items.filter((node) => `OEBPS/${node.attrs.href}` === path).length, 1, path);
  for (const [name, content] of Object.entries(files)) {
    if (!name.endsWith(".xhtml")) continue;
    const page = parseXml(content, name);
    const ids: string[] = [];
    const targets: string[] = [];
    const walk = (node: typeof page) => {
      if (node.attrs.id) ids.push(node.attrs.id);
      if (node.attrs.href?.startsWith("#")) targets.push(node.attrs.href.slice(1));
      node.children.forEach(walk);
    };
    walk(page);
    assert.equal(new Set(ids).size, ids.length, `${name}: identyfikatory się powtarzają`);
    for (const target of targets) assert.ok(ids.includes(target), `${name}: odsyłacz donikąd: ${target}`);
  }
  const html = compileHtml(BOOK, PLAIN);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(target), `odsyłacz donikąd: ${target}`);
  assert.equal([...html.matchAll(/<section class="footnotes"/g)].length, 4);
  assert.equal([...html.matchAll(/<img /g)].length, 2);
  assert.doesNotMatch(html, /sprawdzić/);
});

test("Markdown całej książki: numery idą po kolei od dedykacji po posłowie", () => {
  const markdown = compileMarkdown(BOOK, PLAIN);
  assert.match(markdown, /Mojej siostrze\[\^1\]/);
  assert.match(markdown, /Mgła\[\^2\] stała nad portem\[\^3\]/);
  assert.match(markdown, /wypływał\[\^2\]/);
  assert.match(markdown, /Sygnał\[\^4\]/);
  assert.match(markdown, /zimie\[\^5\]/);
  for (const number of [1, 2, 3, 4, 5]) assert.equal([...markdown.matchAll(new RegExp(`^\\[\\^${number}\\]: `, "gm"))].length, 1, `przypis ${number}`);
  // Plik wczytany z powrotem ma pięć przypisów, każdy ze swoim odsyłaczem.
  const notes = parseBlocks(markdown).filter((block) => block.type === "footnotes");
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.type === "footnotes" ? notes[0].items.length : 0, 5);
});

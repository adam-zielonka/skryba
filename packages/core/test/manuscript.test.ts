import assert from "node:assert/strict";
import { test } from "node:test";
import { BOOK_CSS, DEFAULT_COMPILE, compileHtml, compileMarkdown, docxFiles, epubFiles, escapeXml, parseBlocks, parseInline } from "../src/index.ts";

/** Znaki, których XML 1.0 nie dopuszcza: jeden wystarcza, żeby Word albo czytnik nie otworzył pliku. */
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

test("znaki sterujące wklejone z Worda i PDF-ów nie trafiają do plików książki", () => {
  // U+000B to miękki enter z Worda, U+000C znak nowej strony.
  const text = "Pierwszy wiersz\u000Bdrugi wiersz po miękkim enterze.\n\nKoniec strony\u000Ci dalej, z dzwonkiem\u0007 w środku.";
  const source = { title: "Próba\u0001 druku", author: "Jan\u000BPrzykład", chapters: [{ title: "Jeden\u0002", text }] };
  const files: Record<string, string> = {
    ...docxFiles(source, DEFAULT_COMPILE),
    ...epubFiles(source, DEFAULT_COMPILE, { id: "0000", modified: "2026-12-22T00:00:00Z" }),
    "ksiazka.html": compileHtml(source, DEFAULT_COMPILE),
    "ksiazka.md": compileMarkdown(source, DEFAULT_COMPILE),
  };
  for (const [name, content] of Object.entries(files)) {
    if (name !== "ksiazka.md") assert.doesNotMatch(content, FORBIDDEN, name);
  }

  // Miękki enter i nowa strona zostają końcami wiersza, więc słowa się nie zlepiają.
  const blocks = parseBlocks(text);
  assert.deepEqual(blocks, [
    { type: "paragraph", lines: [[{ text: "Pierwszy wiersz" }], [{ text: "drugi wiersz po miękkim enterze." }]] },
    { type: "paragraph", lines: [[{ text: "Koniec strony" }], [{ text: "i dalej, z dzwonkiem\u0007 w środku." }]] },
  ]);
  assert.match(files["word/document.xml"] ?? "", /Pierwszy wiersz<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">drugi wiersz/);
  assert.match(files["OEBPS/s001.xhtml"] ?? "", /<p>Pierwszy wiersz<br\/>drugi wiersz po miękkim enterze\.<\/p>\n<p>Koniec strony<br\/>i dalej, z dzwonkiem w środku\.<\/p>/);
  assert.match(files["ksiazka.md"] ?? "", /Pierwszy wiersz\ndrugi wiersz/);
  // W polach jednowierszowych taki znak rozdziela słowa jak spacja.
  assert.match(files["OEBPS/content.opf"] ?? "", /<dc:title>Próba druku<\/dc:title>/);
  assert.match(files["OEBPS/content.opf"] ?? "", /<dc:creator>Jan Przykład<\/dc:creator>/);
  assert.equal(escapeXml("a\u0000b\u0008c\tdalej\n<&>\"\uFFFE\uFFFF"), "abc\tdalej\n&lt;&amp;&gt;&quot;");
});

test("podkreślnik w środku słowa nie jest wyróżnieniem i nie znika ze złożonej książki", () => {
  const plain = ["Napisz na adres jan_przyklad_88@example.com jeszcze dziś.", "Plik nazywa się rozdzial_pierwszy_final.docx.", "Zażółć_gęślą_jaźń i 2_3_4."];
  for (const line of plain) assert.deepEqual(parseInline(line), [{ text: line }]);

  // Na granicy słowa podkreślnik dalej wyróżnia, także gdy wyróżnione słowo samo ma podkreślnik.
  assert.deepEqual(parseInline("To _ważne_ słowo, __mocne__ i ___oba naraz___."), [
    { text: "To " },
    { text: "ważne", italic: true },
    { text: " słowo, " },
    { text: "mocne", bold: true },
    { text: " i " },
    { text: "oba naraz", bold: true, italic: true },
    { text: "." },
  ]);
  assert.deepEqual(parseInline("(_plik_roboczy_) i „_cudzysłów_”"), [
    { text: "(" },
    { text: "plik_roboczy", italic: true },
    { text: ") i „" },
    { text: "cudzysłów", italic: true },
    { text: "”" },
  ]);
  // Gwiazdki działają jak dotąd, również w środku słowa.
  assert.deepEqual(parseInline("nie*do*wiary i **mocno**"), [{ text: "nie" }, { text: "do", italic: true }, { text: "wiary i " }, { text: "mocno", bold: true }]);

  const book = { title: "Próba", chapters: [{ title: "Listy", text: plain.join("\n\n") }] };
  const options = { ...DEFAULT_COMPILE, titlePage: false, toc: false };
  assert.match(compileMarkdown(book, options), /adres jan_przyklad_88@example\.com jeszcze/);
  assert.match(compileHtml(book, options), /<p>Napisz na adres jan_przyklad_88@example\.com jeszcze dziś\.<\/p>/);
  assert.match(docxFiles(book, options)["word/document.xml"] ?? "", /<w:t xml:space="preserve">Plik nazywa się rozdzial_pierwszy_final\.docx\.<\/w:t>/);
});

test("strona tytułowa w HTML i EPUB: podtytuł i autor stoją na środku jak tytuł, bez wcięcia akapitu", () => {
  const source = { title: "Kantor", subtitle: "Opowieść o mieście, w którym płaci się wspomnieniami", author: "Autor Pokazowy", chapters: [{ title: "Jeden", text: "Zdanie." }] };
  const html = compileHtml(source, DEFAULT_COMPILE);
  assert.match(html, /<section class="title-page"><h1>Kantor<\/h1><p class="subtitle">[^<]+<\/p><p class="author">Autor Pokazowy<\/p><\/section>/);
  // Podtytuł i autor są akapitami, więc ogólna reguła akapitu (wyjustowanie, wcięcie pierwszego wiersza)
  // objęłaby je mimo wyśrodkowanej strony; mocniejsza reguła strony tytułowej to znosi.
  assert.match(BOOK_CSS, /^p \{[^}]*text-indent: 1\.5em;[^}]*text-align: justify;/m);
  assert.match(BOOK_CSS, /^\.title-page p \{ text-align: center; text-indent: 0; \}$/m);
  assert.ok(html.includes(BOOK_CSS));
  assert.equal(epubFiles(source, DEFAULT_COMPILE, { id: "0000", modified: "2026-12-22T00:00:00Z" })["OEBPS/style.css"], `${BOOK_CSS}\n`);
});

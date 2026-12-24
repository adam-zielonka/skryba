import assert from "node:assert/strict";
import { test } from "node:test";
import { BOOK_CSS, DEFAULT_COMPILE, compileHtml, compileMarkdown, docxFiles, epubFiles, escapeXml, parseBlocks, parseInline } from "../src/index.ts";

/** Znaki, których XML 1.0 nie dopuszcza: jeden wystarcza, żeby Word albo czytnik nie otworzył pliku. */
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

test("znaki sterujące wklejone z Worda i PDF-ów nie trafiają do plików książki", () => {
  // U+000B to miękki enter z Worda, U+000C znak nowej strony.
  const text = "Pierwszy wiersz\u000Bdrugi wiersz po miękkim enterze.\n\nKoniec strony\u000Ci dalej, z dzwonkiem\u0007 w środku.";
  const source = { title: "Próba\u0001 druku", author: "Jan\u000BPrzykład", chapters: [{ title: "Jeden\u0002", text }] };
  // Bez polskiej typografii: tu chodzi o znaki sterujące, a twarde spacje zmieniłyby porównywane wiersze.
  const plain = { ...DEFAULT_COMPILE, typography: false };
  const files: Record<string, string> = {
    ...docxFiles(source, plain),
    ...epubFiles(source, plain, { id: "0000", modified: "2026-12-22T00:00:00Z" }),
    "ksiazka.html": compileHtml(source, plain),
    "ksiazka.md": compileMarkdown(source, plain),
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

const BARE = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false };

test("lista numerowana zostaje przy liczbach autora, a pisana jednym numerem liczy się w górę", () => {
  const text = ["12. marca wyjechaliśmy.", "Zwykły akapit.", "2024. Rok, w którym wszystko stanęło.", "3) trzy\n5) pięć\n9) dziewięć", "1. raz\n1. dwa\n1. trzy", "1. luźna pierwsza", "2. luźna druga", "12345678901. To już nie lista."].join("\n\n");
  const lists = parseBlocks(text).filter((block) => block.type === "list");
  assert.deepEqual(lists.map((block) => block.marks), [["12."], ["2024."], ["3)", "5)", "9)"], ["1.", "2.", "3."], ["1."], ["2."]]);
  // Lista wypunktowana nie ma numerów wcale.
  assert.deepEqual(parseBlocks("- raz\n- dwa"), [{ type: "list", ordered: false, items: [[{ text: "raz" }], [{ text: "dwa" }]] }]);

  const book = { title: "Próba", chapters: [{ title: "Daty", text }] };
  const md = compileMarkdown(book, BARE);
  assert.match(md, /\n\n12\. marca wyjechaliśmy\.\n\nZwykły akapit\.\n\n2024\. Rok, w którym wszystko stanęło\.\n\n3\) trzy\n5\) pięć\n9\) dziewięć\n\n1\. raz\n2\. dwa\n3\. trzy\n\n1\. luźna pierwsza\n\n2\. luźna druga\n\n12345678901\. To już nie lista\.\n$/);

  const html = compileHtml(book, BARE);
  assert.match(html, /<ol><li value="12">marca wyjechaliśmy\.<\/li><\/ol>/);
  assert.match(html, /<ol><li value="2024">Rok, w którym wszystko stanęło\.<\/li><\/ol>/);
  assert.match(html, /<ol><li value="3">trzy<\/li><li value="5">pięć<\/li><li value="9">dziewięć<\/li><\/ol>/);
  // Zwykła lista od jedynki nie potrzebuje numerów w pliku: czytnik liczy ją sam.
  assert.match(html, /<ol><li>raz<\/li><li>dwa<\/li><li>trzy<\/li><\/ol>/);
  assert.match(html, /<ol><li>luźna pierwsza<\/li><\/ol>\n<ol><li value="2">luźna druga<\/li><\/ol>/);
  assert.match(html, /<p>12345678901\. To już nie lista\.<\/p>/);

  const doc = docxFiles(book, BARE)["word/document.xml"] ?? "";
  assert.match(doc, /<w:t xml:space="preserve">12\. <\/w:t><\/w:r><w:r><w:t xml:space="preserve">marca wyjechaliśmy\.<\/w:t>/);
  assert.match(doc, /<w:t xml:space="preserve">9\) <\/w:t><\/w:r><w:r><w:t xml:space="preserve">dziewięć<\/w:t>/);
  assert.match(doc, /<w:t xml:space="preserve">3\. <\/w:t><\/w:r><w:r><w:t xml:space="preserve">trzy<\/w:t>/);
});

test("godzina i miejsce wpisu to osobny wiersz pod nagłówkiem, a znaki Markdownu w nazwie miejsca zostają sobą", () => {
  const book = { title: "Dziennik", chapters: [{ title: "3 marca 2026", note: "07:30 · Kawiarnia *Pod_Gwiazdą* \\ taras", text: "Rano padało." }] };
  const md = compileMarkdown(book, BARE);
  assert.equal(md, "## 3 marca 2026\n\n*07:30 · Kawiarnia \\*Pod\\_Gwiazdą\\* \\\\ taras*\n\nRano padało.\n");

  const html = compileHtml(book, BARE);
  assert.match(html, /<h2 class="noted">3 marca 2026<\/h2>\n<p class="note">07:30 · Kawiarnia \*Pod_Gwiazdą\* \\ taras<\/p>\n<p>Rano padało\.<\/p>/);
  assert.match(BOOK_CSS, /\.note \+ p[^{]*\{ text-indent: 0; \}/);
  const epub = epubFiles(book, BARE, { id: "0000", modified: "2026-12-23T00:00:00Z" });
  assert.match(epub["OEBPS/s001.xhtml"] ?? "", /<p class="note">07:30 · Kawiarnia \*Pod_Gwiazdą\* \\ taras<\/p>/);

  const docx = docxFiles(book, BARE);
  assert.match(docx["word/document.xml"] ?? "", /<w:pStyle w:val="Heading2"\/><w:spacing w:after="120"\/><\/w:pPr>.*<w:pStyle w:val="Note"\/><\/w:pPr><w:r><w:t xml:space="preserve">07:30 · Kawiarnia \*Pod_Gwiazdą\* \\ taras<\/w:t><\/w:r><\/w:p><w:p><w:pPr><w:pStyle w:val="First"\/>/);
  assert.match(docx["word/styles.xml"] ?? "", /w:styleId="Note"/);

  // Typografia składa ten wiersz jak resztę; bez wiersza nagłówek wygląda jak dotąd.
  assert.match(compileHtml({ title: "Dziennik", chapters: [{ title: "Dzień", note: 'Bar "Miś"', text: "Tekst." }] }, { ...BARE, typography: true }), /<p class="note">Bar „Miś”<\/p>/);
  assert.match(compileHtml({ title: "Dziennik", chapters: [{ title: "Dzień", note: "  ", text: "Tekst." }] }, BARE), /<h2>Dzień<\/h2>\n<p>Tekst\.<\/p>/);
});

test("tekst bez tytułu ma nad sobą trzy gwiazdki, a w spisie treści swój początek", () => {
  const book = {
    title: "Teczka",
    chapters: [
      { title: "Mgła", text: "Rano była mgła." },
      { title: "", incipit: "Szedł brzegiem morza…", text: "Szedł brzegiem morza i liczył fale." },
    ],
  };
  const options = { ...BARE, toc: true };
  assert.match(compileMarkdown(book, options), /## Mgła\n\nRano była mgła\.\n\n## \* \* \*\n\nSzedł brzegiem morza i liczył fale\.\n$/);
  const html = compileHtml(book, options);
  assert.match(html, /<a href="#s1">\[Szedł brzegiem morza…\]<\/a>/);
  assert.match(html, /<section class="chapter" id="s1"><h2>\* \* \*<\/h2>/);
  const epub = epubFiles(book, options, { id: "0000", modified: "2026-12-23T00:00:00Z" });
  assert.match(epub["OEBPS/nav.xhtml"] ?? "", /<a href="s002\.xhtml">\[Szedł brzegiem morza…\]<\/a>/);
  assert.match(epub["OEBPS/s002.xhtml"] ?? "", /<title>\[Szedł brzegiem morza…\]<\/title>/);
  // Gdy autor wybrał numerowanie, tekst bez tytułu dostaje numer jak każdy inny.
  assert.match(compileMarkdown(book, { ...options, numbering: "roman" }), /## I\. Mgła\n\nRano była mgła\.\n\n## II\n\n/);
  assert.match(compileMarkdown(book, { ...options, numbering: "arabic" }), /## Rozdział 2\n\n/);
  // Rozdział książki bez tytułu i bez początku zostaje przy numerze, jak dotąd.
  assert.match(compileMarkdown({ title: "Książka", chapters: [{ title: "", text: "Treść." }] }, options), /^## Rozdział 1\n\nTreść\.\n$/);
});

test("EPUB bez osobnych stron trzyma rozdziały w jednym pliku, a spis treści trafia w każdy z nich", () => {
  const book = {
    title: "Dziennik",
    chapters: [
      { title: "Pierwszy", text: "Raz." },
      { title: "Drugi", text: "Dwa." },
      { part: "Marzec", title: "", text: "" },
      { title: "Trzeci", text: "Trzy." },
      { title: "Czwarty", text: "Cztery." },
    ],
  };
  const meta = { id: "0000", modified: "2026-12-23T00:00:00Z" };
  const options = { ...BARE, toc: true };

  const apart = epubFiles(book, { ...options, pageBreaks: true }, meta);
  assert.deepEqual(Object.keys(apart).filter((name) => /s\d+\.xhtml$/.test(name)), ["OEBPS/s001.xhtml", "OEBPS/s002.xhtml", "OEBPS/s003.xhtml", "OEBPS/s004.xhtml", "OEBPS/s005.xhtml"]);
  assert.match(apart["OEBPS/nav.xhtml"] ?? "", /href="s002\.xhtml">Drugi</);

  const together = epubFiles(book, { ...options, pageBreaks: false }, meta);
  // Dwa pierwsze wpisy razem, potem strona części i wpisy po niej razem.
  assert.deepEqual(Object.keys(together).filter((name) => /s\d+\.xhtml$/.test(name)), ["OEBPS/s001.xhtml", "OEBPS/s002.xhtml", "OEBPS/s003.xhtml"]);
  assert.match(together["OEBPS/s001.xhtml"] ?? "", /<section class="chapter"><h2>Pierwszy<\/h2>\n<p>Raz\.<\/p><\/section>\n<section class="chapter" id="c2"><h2>Drugi<\/h2>\n<p>Dwa\.<\/p><\/section>/);
  assert.match(together["OEBPS/s002.xhtml"] ?? "", /<section class="part"><h1>Marzec<\/h1><\/section>/);
  assert.match(together["OEBPS/s003.xhtml"] ?? "", /<h2>Trzeci<\/h2>[\s\S]*<section class="chapter" id="c5"><h2>Czwarty<\/h2>/);
  const nav = together["OEBPS/nav.xhtml"] ?? "";
  assert.deepEqual([...nav.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]), ["s001.xhtml", "s001.xhtml#c2", "s002.xhtml", "s003.xhtml", "s003.xhtml#c5"]);
  const opf = together["OEBPS/content.opf"] ?? "";
  assert.deepEqual([...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((match) => match[1]), ["nav", "s001", "s002", "s003"]);
  assert.equal([...opf.matchAll(/<item id="s\d+"/g)].length, 3);
});

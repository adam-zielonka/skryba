import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_COMPILE, SCENE_BREAK, compileHtml, compileMarkdown, docxFiles, emphasisSpans, epubFiles, parseInline, smartInput, typeset, typesetInlines } from "../src/index.ts";

const NBSP = "\u00A0";

test("typografia gotowego tekstu: cudzysłowy, myślniki, wielokropek i twarda spacja", () => {
  assert.equal(typeset('"Tak" - powiedział i wyszedł... A potem -- cisza.'), `„Tak” – powiedział i${NBSP}wyszedł… A${NBSP}potem – cisza.`);
  assert.equal(typeset('Mówił ("po cichu") o "Panu Tadeuszu".'), `Mówił („po cichu”) o${NBSP}„Panu Tadeuszu”.`);
  assert.equal(typeset("Czekał --- długo."), "Czekał — długo.");
  // Łącznik w wyrazie złożonym i w zakresie liczb zostaje łącznikiem.
  assert.equal(typeset("biało-czerwony, lata 2019-2020"), "biało-czerwony, lata 2019-2020");
  // Dwie kropki i cztery kropki to nie wielokropek.
  assert.equal(typeset("Hm.. no.... tak..."), "Hm.. no.... tak…");
  assert.equal(typeset("----"), "----");
});

test("typografia nie rusza tekstu, który jest już złożony poprawnie", () => {
  const done = `„Tak” – rzekł… i${NBSP}wyszedł — bez słowa.`;
  assert.equal(typeset(done), done);
  assert.equal(typeset(typeset('"Raz" - dwa... w domu')), typeset('"Raz" - dwa... w domu'));
});

test("twarda spacja staje tylko po samodzielnym wyrazie z jednej litery", () => {
  assert.equal(typeset("W domu i w ogrodzie, z psem u boku, o świcie."), `W${NBSP}domu i${NBSP}w${NBSP}ogrodzie, z${NBSP}psem u${NBSP}boku, o${NBSP}świcie.`);
  // Litera na końcu wyrazu, skrót z kropką i litera przed końcem wiersza zostają bez zmian.
  assert.equal(typeset("to i owo"), `to i${NBSP}owo`);
  assert.equal(typeset("Ala ma kota. A. Mickiewicz"), "Ala ma kota. A. Mickiewicz");
  assert.equal(typeset("szli w "), "szli w ");
  assert.equal(typeset("za nim, we mgle, ze snu"), "za nim, we mgle, ze snu");
});

test("cudzysłów po łączniku, wielokropku i dwukropku otwiera cytat, gdy stoi przed słowem", () => {
  assert.equal(typeset('pół-"żartem" i pseudo-"artysta"'), `pół-„żartem” i${NBSP}pseudo-„artysta”`);
  assert.equal(typeset('Rzekł --"dość" i..."Tak" oraz:"nie"'), `Rzekł –„dość” i…„Tak” oraz:„nie”`);
  // Bez słowa po cudzysłowie te same znaki go zamykają.
  assert.equal(typeset('"Tak..." i "Uwaga:" oraz "pół-"'), `„Tak…” i${NBSP}„Uwaga:” oraz „pół-”`);
  assert.equal(typeset('""'), "„”");
});

test("litera po łączniku albo apostrofie nie jest osobnym wyrazem", () => {
  assert.equal(typeset("ZUS-u nie ma, a Joyce'a czytam"), `ZUS-u nie ma, a${NBSP}Joyce'a czytam`);
  assert.equal(typeset("(w domu) i „z psem”"), `(w${NBSP}domu) i${NBSP}„z${NBSP}psem”`);
});

test("typografia zostawia dosłownie kod, adresy, znaczniki HTML, strzałki i wiersz tabeli", () => {
  assert.equal(typeset('Uruchom `git log --oneline "x"` i "gotowe"'), `Uruchom \`git log --oneline "x"\` i${NBSP}„gotowe”`);
  assert.equal(typeset("Zobacz https://example.com/a--b---c oraz www.example.org/x--y."), "Zobacz https://example.com/a--b---c oraz www.example.org/x--y.");
  assert.equal(typeset('<a class="x" href="y">tu</a> i <!-- uwaga --> oraz "tam"'), `<a class="x" href="y">tu</a> i${NBSP}<!-- uwaga --> oraz „tam”`);
  assert.equal(typeset("tu --> tam, tu -> tam, tu <-- tam, tu <- tam"), "tu --> tam, tu -> tam, tu <-- tam, tu <- tam");
  assert.equal(typeset("|---|:---:|"), "|---|:---:|");
  // To samo przez granice wyróżnień w jednym wierszu.
  assert.deepEqual(typesetInlines([{ text: "Uruchom `a " }, { text: "--b", bold: true }, { text: '` i "c"' }]), [{ text: "Uruchom `a " }, { text: "--b", bold: true }, { text: `\` i${NBSP}„c”` }]);
  // Zwykły tekst obok nadal dostaje swoje znaki.
  assert.equal(typeset('`kod` -- "tekst"...'), "`kod` – „tekst”…");
});

test("typografia widzi cały wiersz, także przez granice wyróżnień", () => {
  assert.deepEqual(typesetInlines(parseInline('"*Tytuł*" i **w** domu')), [
    { text: "„" },
    { text: "Tytuł", italic: true },
    { text: `” i${NBSP}` },
    { text: "w", bold: true },
    { text: `${NBSP}domu` },
  ]);
  // Wielokropek zaczęty w jednym kawałku zabiera kropki z następnego; pusty kawałek znika.
  assert.deepEqual(typesetInlines([{ text: "Tak.." }, { text: ".", bold: true }]), [{ text: "Tak…" }]);
  assert.deepEqual(typesetInlines([]), []);
});

test("składanie stosuje typografię do tytułów i treści, a wyłączona zostawia znaki autora", () => {
  const source = {
    title: 'Dom "Pod Lipą"',
    subtitle: "Rzecz o ciszy",
    chapters: [
      { part: 'Część "pierwsza"', title: "", text: "" },
      { title: "W drodze", text: '"Dobrze" - powiedział i wyszedł...\n\n***\n\n- raz w roku\n\n> Cytat z "listu".\n\n## O świcie' },
    ],
  };
  const html = compileHtml(source, DEFAULT_COMPILE);
  assert.match(html, /<h1>Dom „Pod Lipą”<\/h1>/);
  assert.match(html, new RegExp(`<p class="subtitle">Rzecz o${NBSP}ciszy</p>`));
  assert.match(html, /Część „pierwsza”/);
  assert.match(html, new RegExp(`Rozdział 1\\. W${NBSP}drodze`));
  assert.match(html, new RegExp(`<p>„Dobrze” – powiedział i${NBSP}wyszedł…</p>`));
  assert.match(html, new RegExp(`<li>raz w${NBSP}roku</li>`));
  assert.match(html, new RegExp(`Cytat z${NBSP}„listu”\\.`));
  assert.match(html, new RegExp(`O${NBSP}świcie`));
  assert.doesNotMatch(html, /&quot;Dobrze/);

  const md = compileMarkdown(source, DEFAULT_COMPILE);
  assert.match(md, /^# Dom „Pod Lipą”\n/);
  // Przerwa między scenami nie jest myślnikiem ani wielokropkiem.
  assert.match(md, /\n\n\* \* \*\n\n/);
  assert.match(docxFiles(source, DEFAULT_COMPILE)["word/document.xml"] ?? "", /<w:t xml:space="preserve">„Dobrze” – powiedział/);
  assert.match(epubFiles(source, DEFAULT_COMPILE, { id: "0000", modified: "2026-12-23T00:00:00Z" })["OEBPS/content.opf"] ?? "", /<dc:title>Dom „Pod Lipą”<\/dc:title>/);

  const plain = { ...DEFAULT_COMPILE, typography: false };
  assert.match(compileHtml(source, plain), /<p>&quot;Dobrze&quot; - powiedział i wyszedł\.\.\.<\/p>/);
  assert.match(compileMarkdown(source, plain), /^# Dom "Pod Lipą"\n/);
});

test("pisanie: cudzysłów otwiera albo zamyka zależnie od tego, co stoi przed kursorem", () => {
  assert.deepEqual(smartInput("", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("Powiedział: ", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("Powiedział: „Tak", '"'), { remove: 0, insert: "”" });
  assert.deepEqual(smartInput("(", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("– ", '"'), { remove: 0, insert: "„" });
  // Znaczniki wyróżnienia nie są treścią: cudzysłów zaraz po otwierającej gwiazdce nadal otwiera cytat.
  assert.deepEqual(smartInput("Czytał *", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("**", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("Czytał „*Lalkę*", '"'), { remove: 0, insert: "”" });
  // Dwa cudzysłowy pod rząd to pusta para, nie dwa otwierające.
  assert.deepEqual(smartInput("„", '"'), { remove: 0, insert: "”" });
  // Po łączniku i po znaku cytatu Markdownu cytat się zaczyna.
  assert.deepEqual(smartInput("pół-", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput(">", '"'), { remove: 0, insert: "„" });
  // Zapis techniczny zostaje prosty.
  assert.equal(smartInput("<a href=", '"'), null);
});

test("pisanie: trzy kropki dają wielokropek, a łączniki myślnik", () => {
  assert.deepEqual(smartInput("Tak..", "."), { remove: 2, insert: "…" });
  assert.equal(smartInput("Tak.", "."), null);
  assert.equal(smartInput("Tak...", "."), null);
  assert.equal(smartInput("Tak…", "."), null);

  assert.deepEqual(smartInput("słowo -", "-"), { remove: 1, insert: "–" });
  assert.deepEqual(smartInput("słowo –", "-"), { remove: 1, insert: "—" });
  assert.deepEqual(smartInput("słowo -", " "), { remove: 1, insert: "– " });
  assert.equal(smartInput("biało", "-"), null);
  assert.equal(smartInput("biało-", " "), null);
  assert.equal(smartInput("słowo --", "-"), null);
});

test("pisanie: typografia ustępuje Markdownowi na początku wiersza i w odwrotnych apostrofach", () => {
  // Lista i przerwa między scenami powstają z samych łączników: nic ich nie zamienia.
  assert.equal(smartInput("-", " "), null);
  assert.equal(smartInput("-", "-"), null);
  assert.equal(smartInput("--", "-"), null);
  assert.equal(smartInput("  -", "-"), null);
  // Dwa albo trzy łączniki i spacja to początek kwestii dialogowej.
  assert.deepEqual(smartInput("--", " "), { remove: 2, insert: "– " });
  assert.deepEqual(smartInput("---", " "), { remove: 3, insert: "— " });
  assert.equal(smartInput("----", " "), null);

  assert.equal(smartInput("polecenie `git log", '"'), null);
  assert.equal(smartInput("polecenie `a..", "."), null);
  assert.deepEqual(smartInput("polecenie `git log` i ", '"'), { remove: 0, insert: "„" });
  assert.equal(smartInput("zwykła litera", "a"), null);
});

test("pisanie: przerwa między scenami z odstępami i początek komentarza HTML zostają", () => {
  assert.equal(smartInput("- -", " "), null);
  assert.equal(smartInput("- - -", " "), null);
  assert.equal(smartInput("  - -", " "), null);
  assert.equal(smartInput("<!-", "-"), null);
  // W zdaniu łącznik między spacjami dalej staje się myślnikiem.
  assert.deepEqual(smartInput("Tak -", " "), { remove: 1, insert: "– " });
});

test("wyróżnienia mają położenie w wierszu, to samo, które widzi składanie", () => {
  assert.deepEqual(emphasisSpans("To *ważne* i **mocne**."), [
    { from: 3, to: 10, bold: false, italic: true, mark: 1 },
    { from: 13, to: 22, bold: true, italic: false, mark: 2 },
  ]);
  assert.deepEqual(emphasisSpans("**mocne *i pochyłe* słowa**"), [
    { from: 0, to: 27, bold: true, italic: false, mark: 2 },
    { from: 8, to: 19, bold: true, italic: true, mark: 1 },
  ]);
  assert.deepEqual(emphasisSpans("___oba naraz___ oraz _jedno_", 100), [
    { from: 100, to: 115, bold: true, italic: true, mark: 3 },
    { from: 121, to: 128, bold: false, italic: true, mark: 1 },
  ]);
  assert.deepEqual(emphasisSpans("jan_przyklad_88 i 2 * 3 * 4"), []);
  assert.deepEqual(emphasisSpans(""), []);

  for (const line of ["***", "* * *", "---", "___", "  - - -  ", "*****"]) assert.match(line, SCENE_BREAK, line);
  for (const line of ["**", "- - tekst", "*** koniec", "-*-"]) assert.doesNotMatch(line, SCENE_BREAK, line);
});

test("pojedynczy tekst bez tytułu składa się bez nagłówka, a teksty bez osobnych stron idą jeden pod drugim", () => {
  const single = { title: "Bez tytułu", chapters: [{ title: "", text: "Samo zdanie.", headless: true }] };
  const options = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const };
  assert.equal(compileMarkdown(single, options), "Samo zdanie.\n");
  const html = compileHtml(single, options);
  assert.match(html, /<section class="chapter" id="s0"><p>Samo zdanie\.<\/p><\/section>/);
  assert.doesNotMatch(html, /<h2>/);
  const doc = docxFiles(single, options)["word/document.xml"] ?? "";
  assert.doesNotMatch(doc, /Heading2/);
  assert.match(doc, /<w:body><w:p><w:pPr><w:pStyle w:val="First"\/><\/w:pPr>/);
  // Spis treści czytnika potrzebuje nazwy: dostaje tytuł całości.
  assert.match(epubFiles(single, options, { id: "0000", modified: "2026-12-23T00:00:00Z" })["OEBPS/nav.xhtml"] ?? "", /<a href="s001\.xhtml">Bez tytułu<\/a>/);
  // Z tytułem nagłówek jest, jak w książce; `headless` dotyczy tylko tekstu bez tytułu.
  assert.match(compileMarkdown({ title: "T", chapters: [{ title: "Wieczór", text: "Zdanie.", headless: true }] }, options), /^## Wieczór\n\nZdanie\.\n$/);

  const journal = {
    title: "Dziennik",
    chapters: [
      { part: "Maj 2024", title: "", text: "" },
      { title: "12 maja 2024", text: "Raz." },
      { title: "13 maja 2024", text: "Dwa." },
      { title: "14 maja 2024", text: "Trzy." },
    ],
  };
  // Nową stronę zaczyna znak nowej strony albo koniec sekcji stron przed tekstem (gdy plik ma numery stron).
  const breaks = (doc: string) => doc.split(/<w:br w:type="page"\/>|<\/w:sectPr><\/w:pPr>/).length - 1;
  const flowing = { ...DEFAULT_COMPILE, numbering: "none" as const, pageBreaks: false };
  // Strona tytułowa, potem nowa strona na część i na pierwszy wpis po niej; kolejne wpisy już bez przerwy.
  assert.equal(breaks(docxFiles(journal, flowing)["word/document.xml"] ?? ""), 2);
  assert.equal(breaks(docxFiles(journal, { ...flowing, pageBreaks: true })["word/document.xml"] ?? ""), 4);
  assert.match(compileHtml(journal, flowing), /\.title-page, \.part, \.toc, \.title-page \+ \.chapter, \.toc \+ \.chapter, \.part \+ \.chapter \{ break-before: page; \}/);
  assert.match(compileHtml(journal, DEFAULT_COMPILE), /\.title-page, \.part, \.toc, \.chapter \{ break-before: page; \}/);
});

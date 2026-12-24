import assert from "node:assert/strict";
import { test } from "node:test";
import { type BookSource, DEFAULT_COMPILE, MANUSCRIPT_LINE, MANUSCRIPT_LINES, PAGE_CHARS, compileHtml, compileMarkdown, docxFiles, epubFiles, manuscriptDocxFiles, runningHead } from "../src/index.ts";
import { all, checkDocx, parseXml, textOf } from "./ooxml.ts";

const BOOK: BookSource = {
  title: 'Sól & "Piasek" <tom 1>',
  subtitle: "Opowieść znad zatoki",
  author: "Autor Pokazowy",
  chapters: [{ part: "Część pierwsza", title: "", text: "" }, { title: "Mgła", text: "Mgła stała nad portem.\n\nNikt nie wypływał." }, { title: "Sygnał", text: "Sygnał szedł po wodzie." }],
  dedication: "Mojej siostrze",
  motto: "Kto liczy fale, ten nie liczy dni.",
  mottoSource: "Latarnik z Rozewia",
  afterword: "Ta książka powstała w zimie.",
};
const BARE: BookSource = { title: "Notatka", chapters: [{ title: "Notatka", text: "Jedno zdanie.", headless: true }] };
const PLAIN = { ...DEFAULT_COMPILE, typography: false };
const OFF = { ...PLAIN, pageNumbers: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };

/** Akapity dokumentu jako tekst, a przy końcu sekcji znak „§” i to, co sekcja ma w marginesie. */
function outline(document: ReturnType<typeof parseXml>): string[] {
  const body = all(document, "w:body")[0];
  return (body?.children ?? []).map((node) => {
    const section = node.name === "w:sectPr" ? node : all(node, "w:sectPr")[0];
    const margin = section ? ` §${section.children.filter((child) => /Reference$/.test(child.name)).map((child) => child.name.slice(2, -9)).join("+") || "bez"}` : "";
    const breaks = all(node, "w:br").some((br) => br.attrs["w:type"] === "page") ? "[nowa strona]" : "";
    return `${textOf(node)}${breaks}${margin}`.trim();
  });
}

test("druk: numer strony stoi w polu marginesu, a strona tytułowa, dedykacja, motto i tytuł części go nie mają", () => {
  const html = compileHtml(BOOK, PLAIN);
  // Margines strony zostaje osobną regułą: przeglądarka, która pól marginesów nie zna, pomija tylko tę z numerem.
  assert.match(html, /^@page \{ margin: 2\.2cm 2cm; \}$/m);
  assert.match(html, /^@page \{ @top-center \{ content: ""; \} @bottom-center \{ content: counter\(page\); font-family: Georgia, "Times New Roman", serif; font-size: 10pt; color: #1d1b18; \} \}$/m);
  assert.match(html, /^@page plain \{ @bottom-center \{ content: ""; \} \}$/m);
  assert.match(html, /@media print \{[^]*\n  \.title-page, \.dedication, \.motto, \.part \{ page: plain; \}\n[^]*?^\}/m);
  // Pojedynczy tekst nie ma stron bez numeru, ale reguła nikomu nie szkodzi: numer stoi od pierwszej strony.
  assert.match(compileHtml(BARE, { ...PLAIN, titlePage: false, toc: false }), /content: counter\(page\)/);
});

test("druk bez numerów: strona zostaje czysta także wtedy, gdy przeglądarka chce dopisać własny nagłówek i stopkę", () => {
  const html = compileHtml(BOOK, OFF);
  assert.doesNotMatch(html, /counter\(page\)|page: plain|@page plain/);
  // Puste pola przy górnej i dolnej krawędzi wyłączają w Chrome datę, adres i „1/12” z okna drukowania.
  assert.match(html, /^@page \{ @top-center \{ content: ""; \} @bottom-center \{ content: ""; \} \}$/m);
  assert.match(html, /^@page \{ margin: 2\.2cm 2cm; \}$/m);
  // Podział na strony się nie zmienia.
  const breaks = (text: string) => [...text.matchAll(/^ {2}(.*) \{ break-before: (?:page|auto); \}$/gm)].map((hit) => hit[1]);
  assert.deepEqual(breaks(html), breaks(compileHtml(BOOK, PLAIN)));
});

test("EPUB i Markdown nie mają stron, więc ustawienie numerów niczego w nich nie zmienia", () => {
  assert.deepEqual(epubFiles(BOOK, PLAIN, META), epubFiles(BOOK, OFF, META));
  assert.equal(compileMarkdown(BOOK, PLAIN), compileMarkdown(BOOK, OFF));
  assert.doesNotMatch(epubFiles(BOOK, PLAIN, META)["OEBPS/style.css"] ?? "", /@page/);
});

test("DOCX: stopka z polem numeru strony, a strony przed tekstem są osobną sekcją bez stopki", () => {
  const files = docxFiles(BOOK, PLAIN);
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/styles.xml", "word/footer1.xml", "word/document.xml"]);
  const parts = checkDocx(files);
  const footer = parts["word/footer1.xml"];
  assert.ok(footer);
  assert.equal(footer.name, "w:ftr");
  // Pole złożone, jakie zapisuje sam Word: początek, polecenie PAGE, wynik do podmiany, koniec.
  assert.deepEqual(all(footer, "w:fldChar").map((node) => node.attrs["w:fldCharType"]), ["begin", "separate", "end"]);
  assert.equal(all(footer, "w:instrText")[0]?.text, " PAGE ");
  assert.equal(all(footer, "w:instrText")[0]?.attrs["xml:space"], "preserve");
  assert.equal(all(footer, "w:pStyle")[0]?.attrs["w:val"], "Footer");
  assert.match(files["word/styles.xml"] ?? "", /<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"\/>.*<w:ind w:firstLine="0"\/><w:jc w:val="center"\/>/);
  assert.match(files["[Content_Types].xml"] ?? "", /<Override PartName="\/word\/footer1\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.footer\+xml"\/>/);
  assert.match(files["word/_rels/document.xml.rels"] ?? "", /<Relationship Id="rId2" Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/footer" Target="footer1\.xml"\/>/);

  // Strona tytułowa, dedykacja i motto kończą się sekcją bez stopki; tekst, części i posłowie mają stopkę.
  assert.deepEqual(outline(parts["word/document.xml"] as ReturnType<typeof parseXml>), [
    'Sól & "Piasek" <tom 1>',
    "Opowieść znad zatoki",
    "Autor Pokazowy",
    "[nowa strona]",
    "",
    "Mojej siostrze",
    "[nowa strona]",
    "",
    "Kto liczy fale, ten nie liczy dni.",
    "Latarnik z Rozewia §bez",
    "Część pierwsza",
    "[nowa strona]",
    "Rozdział 1. Mgła",
    "Mgła stała nad portem.",
    "Nikt nie wypływał.",
    "[nowa strona]",
    "Rozdział 2. Sygnał",
    "Sygnał szedł po wodzie.",
    "[nowa strona]",
    "Posłowie",
    "Ta książka powstała w zimie.",
    "§footer",
  ]);
  // Obie sekcje mają tę samą kartkę; numeracja nie zaczyna się od nowa, więc strony przed tekstem się liczą.
  const sections = all(parts["word/document.xml"] as ReturnType<typeof parseXml>, "w:sectPr");
  assert.equal(sections.length, 2);
  for (const section of sections) {
    assert.deepEqual(all(section, "w:pgSz")[0]?.attrs, { "w:w": "11906", "w:h": "16838" });
    assert.equal(all(section, "w:pgNumType").length, 0);
  }
  assert.deepEqual(all(sections[1] as ReturnType<typeof parseXml>, "w:footerReference")[0]?.attrs, { "w:type": "default", "r:id": "rId2" });
});

test("DOCX bez stron przed tekstem ma jedną sekcję ze stopką, a sam tytuł na stronie tytułowej kończy sekcję w swoim akapicie", () => {
  const single = checkDocx(docxFiles(BARE, { ...PLAIN, titlePage: false, toc: false, numbering: "none" }));
  assert.deepEqual(outline(single["word/document.xml"] as ReturnType<typeof parseXml>), ["Notatka", "Jedno zdanie.", "§footer"]);

  // Tytuł bez autora i podtytułu: akapit bez własnych odstępów dostaje koniec sekcji obok stylu.
  const titled = docxFiles({ title: "Latarnia", chapters: [{ title: "Mgła", text: "Mgła." }] }, PLAIN);
  assert.match(titled["word/document.xml"] ?? "", /<w:p><w:pPr><w:pStyle w:val="Title"\/><w:sectPr><w:pgSz [^>]*\/><w:pgMar [^>]*\/><\/w:sectPr><\/w:pPr><w:r><w:t xml:space="preserve">Latarnia<\/w:t><\/w:r><\/w:p><w:p><w:pPr><w:pStyle w:val="Heading2"\/>/);
  assert.deepEqual(outline(checkDocx(titled)["word/document.xml"] as ReturnType<typeof parseXml>), ["Latarnia §bez", "Rozdział 1. Mgła", "Mgła.", "§footer"]);

  // Dedykacja zakończona przerwą między scenami: akapit bez stylu własnego też umie zamknąć sekcję.
  const plainEnd = docxFiles({ title: "Latarnia", chapters: [{ title: "Mgła", text: "Mgła." }], dedication: "Tobie\n\n1. raz" }, { ...PLAIN, titlePage: false });
  assert.deepEqual(outline(checkDocx(plainEnd)["word/document.xml"] as ReturnType<typeof parseXml>), ["", "Tobie", "1. raz §bez", "Rozdział 1. Mgła", "Mgła.", "§footer"]);
});

test("DOCX bez numerów nie ma stopki ani sekcji: strony przed tekstem oddziela zwykła nowa strona", () => {
  const files = docxFiles(BOOK, OFF);
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/styles.xml", "word/document.xml"]);
  const parts = checkDocx(files);
  const lines = outline(parts["word/document.xml"] as ReturnType<typeof parseXml>);
  assert.deepEqual(lines.slice(8, 12), ["Kto liczy fale, ten nie liczy dni.", "Latarnik z Rozewia", "[nowa strona]", "Część pierwsza"]);
  assert.equal(lines[lines.length - 1], "§bez");
  for (const content of Object.values(files)) assert.doesNotMatch(content, /footer1|r:id|xmlns:r=|PAGE/);
  // Poza granicą stron przed tekstem akapity są te same co w pliku z numerami.
  const numbered = outline(checkDocx(docxFiles(BOOK, PLAIN))["word/document.xml"] as ReturnType<typeof parseXml>);
  const texts = (list: string[]) => list.map((line) => line.replace(/ ?§.*$/, "")).filter((line) => line !== "[nowa strona]");
  assert.deepEqual(texts(lines), texts(numbered));
});

test("DOCX samej strony tytułowej nie numeruje niczego: bez tekstu stopka nie powstaje", () => {
  const files = docxFiles({ title: "Latarnia", author: "Autor Pokazowy", chapters: [] }, PLAIN);
  assert.equal("word/footer1.xml" in files, false);
  assert.deepEqual(outline(checkDocx(files)["word/document.xml"] as ReturnType<typeof parseXml>), ["Latarnia", "Autor Pokazowy", "§bez"]);
});

test("DOCX w każdym układzie trzyma kolejność elementów ze schematu i spójną paczkę", () => {
  const rich = "Akapit z **pogrubieniem** i *kursywą*.\n\n## Śródtytuł\n\n> Cytat w dwóch\n> wierszach.\n\n- punkt\n- drugi punkt\n\n3. trzeci\n4. czwarty\n\n* * *\n\nPo przerwie <znaki> & \"cudzysłów\".";
  const journal: BookSource = {
    title: "Sennik",
    chapters: [
      { part: "Maj 2024", title: "", text: "" },
      { title: "12 maja 2024", text: rich, note: "6:40 · Rozewie *" },
      { title: "", text: "Wpis bez tytułu.", incipit: "Wpis bez tytułu" },
    ],
    aboutAuthor: "# O autorce\n\nPisze o morzu.",
  };
  for (const source of [BOOK, journal, BARE]) {
    for (const options of [PLAIN, OFF, DEFAULT_COMPILE, { ...PLAIN, pageBreaks: false }, { ...PLAIN, titlePage: false, numbering: "none" as const }, { ...OFF, titlePage: false, pageBreaks: false, numbering: "roman" as const }]) {
      const parts = checkDocx(docxFiles(source, options));
      // Każdy koniec sekcji w środku dokumentu stoi w akapicie, nie luzem.
      const body = all(parts["word/document.xml"] as ReturnType<typeof parseXml>, "w:body")[0];
      assert.equal(body?.children.filter((node) => node.name !== "w:p" && node.name !== "w:sectPr").length, 0);
    }
  }
});

test("sprawdzian paczki Worda odrzuca to, czego Word by nie otworzył albo otworzył źle", () => {
  const good = docxFiles(BOOK, PLAIN);
  const broken = (path: string, from: string | RegExp, to: string) => {
    const content = good[path] ?? "";
    const changed = content.replace(from, to);
    assert.notEqual(changed, content, `próba nie zmieniła ${path}`);
    return { ...good, [path]: changed };
  };
  // Właściwości akapitu w złej kolejności: wyrównanie przed wcięciem.
  assert.throws(() => checkDocx(broken("word/styles.xml", `<w:ind w:firstLine="425"/><w:jc w:val="both"/>`, `<w:jc w:val="both"/><w:ind w:firstLine="425"/>`)), /kolejność schematu/);
  // Stopka wskazana po rozmiarze strony zamiast przed nim.
  assert.throws(() => checkDocx(broken("word/document.xml", /(<w:footerReference [^>]*\/>)(<w:pgSz [^>]*\/>)/, "$2$1")), /kolejność schematu/);
  // Niedomknięty element, goły znak & i tekst bez zachowania spacji.
  assert.throws(() => checkDocx(broken("word/document.xml", "</w:t></w:r></w:p>", "</w:r></w:p>")), /zamyka/);
  assert.throws(() => checkDocx(broken("word/document.xml", "Sól &amp;", "Sól &")), /poza encją|nieznana encja/);
  assert.throws(() => checkDocx(broken("word/document.xml", `<w:t xml:space="preserve">Mojej`, "<w:t>Mojej")), /xml:space/);
  // Paczka niespójna: brak części stopki, brak jej typu treści, styl bez definicji, odwołanie bez powiązania.
  const { "word/footer1.xml": _footer, ...withoutFooter } = good;
  assert.throws(() => checkDocx(withoutFooter), /której nie ma: word\/footer1\.xml/);
  assert.throws(() => checkDocx(broken("[Content_Types].xml", /<Override PartName="\/word\/footer1\.xml"[^>]*\/>/, "")), /część bez typu treści: word\/footer1\.xml/);
  assert.throws(() => checkDocx(broken("word/styles.xml", `w:styleId="Dedication"`, `w:styleId="Inny"`)), /stylu, którego nie ma: Dedication/);
  assert.throws(() => checkDocx(broken("word/_rels/document.xml.rels", /<Relationship Id="rId2"[^>]*\/>/, "")), /bez powiązania/);
  assert.throws(() => checkDocx(broken("word/document.xml", ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`, "")), /przestrzeni nazw r/);
  // Ułamek w mierze strony.
  assert.throws(() => checkDocx(broken("word/document.xml", `w:w="11906" w:h="16838"/><w:pgMar w:top="1417"`, `w:w="11906.5" w:h="16838"/><w:pgMar w:top="1417"`)), /nie jest liczbą całkowitą/);
});

type Node = ReturnType<typeof parseXml>;
const number = (node: Node | undefined, name: string) => Number(node?.attrs[name]);
/** Szerokość znaku pisma Courier New 12 pt w dwudziestych częściach punktu: 1229 z 2048 jednostek kwadratu. */
const SIGN = (12 * 20 * 1229) / 2048;
const LINE = 480;

test("maszynopis znormalizowany: na kartce mieści się 30 wierszy po 60 znaków pisma maszynowego, ani jeden więcej", () => {
  assert.equal(MANUSCRIPT_LINE * MANUSCRIPT_LINES, PAGE_CHARS);
  const parts = checkDocx(manuscriptDocxFiles(BOOK, PLAIN));
  const styles = parts["word/styles.xml"] as Node;
  const defaults = all(styles, "w:docDefaults")[0] as Node;
  // Jedno pismo o stałej szerokości znaku, nazwane we wszystkich czterech miejscach, 12 pt.
  assert.deepEqual(all(defaults, "w:rFonts")[0]?.attrs, { "w:ascii": "Courier New", "w:eastAsia": "Courier New", "w:hAnsi": "Courier New", "w:cs": "Courier New" });
  assert.equal(number(all(defaults, "w:sz")[0], "w:val"), 24);
  // Żaden styl nie zmienia pisma ani jego stopnia: nagłówek ma te same 60 znaków w wierszu co tekst.
  assert.equal(all(styles, "w:rFonts").length, 1);
  assert.equal(all(styles, "w:sz").length, 1);
  // Podwójny odstęp: wiersze dokładnie co 24 pt, bez przenoszenia wdów i sierot, które zabierałyby stronie wiersze.
  assert.deepEqual(all(defaults, "w:spacing")[0]?.attrs, { "w:before": "0", "w:after": "0", "w:line": String(LINE), "w:lineRule": "exact" });
  assert.equal(all(defaults, "w:widowControl")[0]?.attrs["w:val"], "0");
  // Tekst do lewej, z wcięciem akapitowym na pięć znaków; także w pierwszym akapicie po nagłówku.
  const style = (id: string) => all(styles, "w:style").find((node) => node.attrs["w:styleId"] === id) as Node;
  assert.equal(all(style("Normal"), "w:jc")[0]?.attrs["w:val"], "left");
  assert.equal(number(all(style("Normal"), "w:ind")[0], "w:firstLine"), 720);
  assert.equal(number(all(style("First"), "w:ind")[0], "w:firstLine"), 720);
  assert.ok(Math.abs(720 - 5 * SIGN) < 1);
  for (const node of all(styles, "w:jc")) assert.notEqual(node.attrs["w:val"], "both");

  const document = parts["word/document.xml"] as Node;
  const sections = all(document, "w:sectPr");
  assert.equal(sections.length, 2);
  for (const section of sections) {
    const size = all(section, "w:pgSz")[0];
    const margins = all(section, "w:pgMar")[0];
    assert.deepEqual([number(size, "w:w"), number(size, "w:h")], [11906, 16838]);
    const width = number(size, "w:w") - number(margins, "w:left") - number(margins, "w:right");
    const height = number(size, "w:h") - number(margins, "w:top") - number(margins, "w:bottom");
    assert.ok(MANUSCRIPT_LINE * SIGN <= width && width < (MANUSCRIPT_LINE + 1) * SIGN, `szerokość tekstu ${width} nie mieści dokładnie ${MANUSCRIPT_LINE} znaków`);
    assert.ok(MANUSCRIPT_LINES * LINE <= height && height < (MANUSCRIPT_LINES + 1) * LINE, `wysokość tekstu ${height} nie mieści dokładnie ${MANUSCRIPT_LINES} wierszy`);
    // Szerokie marginesy na uwagi: lewy 3,5 cm, pozostałe po co najmniej 2 cm.
    assert.equal(number(margins, "w:left"), 1984);
    for (const side of ["w:top", "w:right", "w:bottom"]) assert.ok(number(margins, side) >= 1134, side);
    // Nagłówek w jednym wierszu mieści się nad tekstem i nie spycha go w dół.
    assert.ok(number(margins, "w:header") + 300 <= number(margins, "w:top"));
    // Prawy tabulator nagłówka stoi na prawym brzegu tekstu.
    assert.equal(number(all(style("Header"), "w:tab")[0], "w:pos"), width);
  }
  // Odstępy trzymają siatkę wierszy: każdy jest wielokrotnością 24 pt.
  for (const [where, root] of [["style", styles], ["dokument", document]] as const) {
    for (const node of all(root, "w:spacing")) {
      for (const side of ["w:before", "w:after"]) if (side in node.attrs) assert.equal(number(node, side) % LINE, 0, `${where}: odstęp ${node.attrs[side]} poza siatką wierszy`);
    }
  }
});

test("maszynopis: strony tekstu mają u góry autora, tytuł i numer liczony od jedynki, a strony przed tekstem nie", () => {
  const files = manuscriptDocxFiles(BOOK, PLAIN);
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/styles.xml", "word/header1.xml", "word/document.xml"]);
  const parts = checkDocx(files);
  const header = parts["word/header1.xml"] as Node;
  assert.equal(header.name, "w:hdr");
  assert.equal(all(header, "w:pStyle")[0]?.attrs["w:val"], "Header");
  // Tytuł pełen znaków, które XML zapisuje inaczej, wraca z pliku taki, jaki był.
  assert.equal(all(header, "w:t")[0]?.text, 'Autor Pokazowy / Sól & "Piasek" <tom 1>');
  assert.match(files["word/header1.xml"] ?? "", /Sól &amp; &quot;Piasek&quot; &lt;tom 1&gt;<\/w:t><\/w:r><w:r><w:tab\/><\/w:r><w:r><w:fldChar w:fldCharType="begin"\/>/);
  assert.equal(all(header, "w:instrText")[0]?.text, " PAGE ");
  assert.match(files["[Content_Types].xml"] ?? "", /<Override PartName="\/word\/header1\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.header\+xml"\/>/);
  assert.match(files["word/_rels/document.xml.rels"] ?? "", /<Relationship Id="rId2" Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/header" Target="header1\.xml"\/>/);

  const lines = outline(parts["word/document.xml"] as Node);
  assert.equal(lines[9], "Latarnik z Rozewia §bez");
  assert.equal(lines[lines.length - 1], "§header");
  const [front, body] = all(parts["word/document.xml"] as Node, "w:sectPr");
  assert.equal(all(front as Node, "w:pgNumType").length, 0);
  assert.equal(all(body as Node, "w:pgNumType")[0]?.attrs["w:start"], "1");

  // Bez strony tytułowej i stron dodatkowych nagłówek stoi od pierwszej strony.
  const bare = checkDocx(manuscriptDocxFiles(BARE, { ...PLAIN, titlePage: false, toc: false, numbering: "none" }));
  assert.deepEqual(outline(bare["word/document.xml"] as Node), ["Notatka", "Jedno zdanie.", "§header"]);
  assert.equal(all(bare["word/header1.xml"] as Node, "w:t")[0]?.text, "Notatka");
});

test("maszynopis: każdy rozdział zaczyna nową stronę i strony mają numery, cokolwiek autor przełączył w oknie", () => {
  const loose = { ...PLAIN, pageBreaks: false, pageNumbers: false };
  const parts = checkDocx(manuscriptDocxFiles(BOOK, loose));
  const lines = outline(parts["word/document.xml"] as Node);
  assert.deepEqual(lines.slice(10), [
    "Część pierwsza",
    "[nowa strona]",
    "Rozdział 1. Mgła",
    "Mgła stała nad portem.",
    "Nikt nie wypływał.",
    "[nowa strona]",
    "Rozdział 2. Sygnał",
    "Sygnał szedł po wodzie.",
    "[nowa strona]",
    "Posłowie",
    "Ta książka powstała w zimie.",
    "§header",
  ]);
  assert.equal(all(parts["word/header1.xml"] as Node, "w:instrText")[0]?.text, " PAGE ");
  // Zwykły plik Worda przy tych samych ustawieniach puszcza rozdziały jeden pod drugim i nie ma numerów.
  const book = outline(checkDocx(docxFiles(BOOK, loose))["word/document.xml"] as Node);
  assert.equal(book.filter((line) => line === "[nowa strona]").length, lines.filter((line) => line === "[nowa strona]").length);
  assert.equal(book[book.length - 1], "§bez");

  // Typografia, numeracja i przerwa między scenami idą za ustawieniami okna, jak w każdym innym pliku.
  const set = manuscriptDocxFiles({ title: "Dom", chapters: [{ title: "Raz", text: 'W domu "cisza"...\n\n***\n\nI już.' }] }, { ...DEFAULT_COMPILE, numbering: "roman", sceneBreak: "#" });
  assert.deepEqual(outline(checkDocx(set)["word/document.xml"] as Node), ["Dom §bez", "I. Raz", "W\u00A0domu „cisza”…", "#", "I\u00A0już.", "§header"]);
});

test("maszynopis dziennika i tekstu z każdym rodzajem akapitu trzyma reguły schematu i siatkę wierszy", () => {
  const rich = "Akapit z **pogrubieniem** i *kursywą*.\n\n## Śródtytuł\n\n> Cytat w dwóch\n> wierszach.\n\n- punkt\n- drugi punkt\n\n3. trzeci\n4. czwarty\n\n* * *\n\nPo przerwie <znaki> & \"cudzysłów\".";
  const journal: BookSource = {
    title: "Sennik",
    author: "Autor Pokazowy",
    chapters: [
      { part: "Maj 2024", title: "", text: "" },
      { title: "12 maja 2024", text: rich, note: "6:40 · Rozewie *" },
      { title: "", text: "Wpis bez tytułu.", incipit: "Wpis bez tytułu" },
    ],
    aboutAuthor: "# O autorce\n\nPisze o morzu.",
  };
  for (const options of [PLAIN, DEFAULT_COMPILE, { ...PLAIN, titlePage: false, numbering: "none" as const }]) {
    const parts = checkDocx(manuscriptDocxFiles(journal, options));
    for (const node of all(parts["word/document.xml"] as Node, "w:spacing")) {
      for (const side of ["w:before", "w:after"]) if (side in node.attrs) assert.equal(number(node, side) % LINE, 0);
    }
  }
  // Nagłówek wpisu oddaje wierszowi godziny i miejsca cały swój odstęp, nie jego część.
  assert.match(manuscriptDocxFiles(journal, PLAIN)["word/document.xml"] ?? "", /<w:pStyle w:val="Heading2"\/><w:spacing w:after="0"\/><\/w:pPr><w:r><w:t xml:space="preserve">Rozdział 1\. 12 maja 2024</);
  assert.match(docxFiles(journal, PLAIN)["word/document.xml"] ?? "", /<w:pStyle w:val="Heading2"\/><w:spacing w:after="120"\/><\/w:pPr>/);
});

test("żywa pagina: długi tytuł jest skracany na granicy słowa, a obok zostaje miejsce na numer strony", () => {
  assert.equal(runningHead({ title: "Latarnia", author: "Autor Pokazowy" }), "Autor Pokazowy / Latarnia");
  assert.equal(runningHead({ title: "  Latarnia\n w porcie  " }), "Latarnia w porcie");
  assert.equal(runningHead({ title: "Latarnia", author: "   " }), "Latarnia");
  const long = "Opowieść o tym, jak latarnik z Rozewia przez czterdzieści lat liczył stopnie i ani razu się nie pomylił";
  const head = runningHead({ title: long, author: "Autor Pokazowy" });
  // Skrót nie kończy się wyrazem z jednej litery: „latarnik z…” wisiałoby przed wielokropkiem.
  assert.equal(head, "Autor Pokazowy / Opowieść o tym, jak latarnik…");
  assert.ok(Array.from(head).length <= 52);
  // Razem z numerem strony (do czterech cyfr) i odstępem nagłówek mieści się w jednym wierszu.
  assert.ok(Array.from(head).length + 2 + 4 <= MANUSCRIPT_LINE);
  assert.equal(runningHead({ title: long }), "Opowieść o tym, jak latarnik z Rozewia przez…");
  // Bardzo długie nazwisko też ustępuje, ale tytuł zostaje rozpoznawalny.
  const crowd = runningHead({ title: long, author: "Anna Maria Wesołowska-Kowalczykiewicz von und zu Rozewie" });
  assert.equal(crowd, "Anna Maria Wesołowska… / Opowieść o tym, jak…");
  assert.ok(Array.from(crowd).length <= 52);
  // Jedno słowo dłuższe niż wiersz jest cięte w środku; znak spoza podstawowej płaszczyzny nie pęka na pół.
  const word = runningHead({ title: "PamiętnikznalezionywszufladziestaregobiurkanastrychuudziadkówwBieszczadach" });
  assert.equal(Array.from(word).length, 52);
  assert.ok(word.endsWith("…"));
  const emoji = runningHead({ title: "🌊".repeat(80) });
  assert.equal(Array.from(emoji).length, 52);
  assert.doesNotMatch(emoji, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  // Kilka wyrazów z jednej litery i przecinek przed miejscem cięcia też schodzą; sam wyraz zostaje.
  assert.equal(runningHead({ title: "Dom, a w nim i o nim, z pamięci, rzeczy" }, 22), "Dom, a w nim i o nim…");
  assert.equal(runningHead({ title: "Dom i w nim, a o nim opowieść" }, 13), "Dom i w nim…");
  assert.equal(runningHead({ title: "Dom i w nim, a o nim opowieść" }, 9), "Dom…");
  assert.equal(runningHead({ title: "A i o u w z a i o u w z" }, 6), "A…");
  // Tytuł o długości dokładnie na granicy zostaje cały.
  const exact = "x".repeat(52);
  assert.equal(runningHead({ title: exact }), exact);
  assert.equal(runningHead({ title: `${exact}y` }), `${"x".repeat(51)}…`);
});

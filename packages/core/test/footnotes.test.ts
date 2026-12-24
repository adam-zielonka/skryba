import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Block,
  type BookSource,
  DEFAULT_COMPILE,
  blankMarkup,
  compileHtml,
  compileMarkdown,
  countReaderWords,
  countWords,
  definitionStart,
  docxFiles,
  docxOmissions,
  docxToMarkdown,
  epubFiles,
  excerpt,
  fileBody,
  markupOf,
  parseBlocks,
  parseInline,
  readDocx,
  readerText,
  scanMarks,
  styleOf,
} from "../src/index.ts";

const NBSP = "\u00A0";
const BARE = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false, pageNumbers: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };
const book = (...texts: string[]): BookSource => ({ title: "Latarnie", chapters: texts.map((text, index) => ({ title: `Rozdział ${index + 1}`, text })) });

/** Treść akapitów i przypisów jako zwykły napis: numer przypisu w nawiasie ostrym. */
function flat(blocks: Block[]): string[] {
  const line = (inlines: { text: string; note?: number }[]) => inlines.map((inline) => (inline.note === undefined ? inline.text : `<${inline.note}>`)).join("");
  return blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return `# ${line(block.inlines)}`;
      case "paragraph":
      case "quote":
        return block.lines.map(line).join(" / ");
      case "list":
        return block.items.map(line).join(" | ");
      case "break":
        return "***";
      case "image":
        return `<obraz ${block.alt}>`;
      case "footnotes":
        return block.items.map((item) => `${item.number}: ${item.lines.map(line).join(" / ")}`).join(" || ");
    }
  });
}

/** Czy każdy znacznik XML ma swoje zamknięcie, we właściwej kolejności. */
function wellFormed(xml: string): boolean {
  const open: string[] = [];
  for (const tag of xml.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (tag[1]) {
      if (open.pop() !== tag[2]) return false;
    } else if (!tag[4]) open.push(tag[2] as string);
  }
  // Poza znacznikami nie może zostać ani jeden znak „<”.
  const rest = xml.replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/g, "").replace(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, "");
  return open.length === 0 && !rest.includes("<");
}

const refs = (text: string) => markupOf(text).refs.map((ref) => `${ref.label}:${ref.number}:${ref.state}`);
const defs = (text: string) => markupOf(text).defs.map((def) => `${def.label}:${def.number}:${def.state}`);

test("przypis: odsyłacz w zdaniu i treść w osobnym akapicie; numer daje kolejność odsyłaczy, nie etykieta", () => {
  const text = ["Latarnik liczył stopnie[^stopnie] i mewy[^7].", "", "[^7]: Mew było zawsze mniej niż stopni.", "", "[^stopnie]: Dwieście trzy, licząc próg."].join("\n");
  assert.deepEqual(flat(parseBlocks(text)), ["Latarnik liczył stopnie<1> i mewy<2>.", "1: Dwieście trzy, licząc próg. || 2: Mew było zawsze mniej niż stopni."]);
  assert.deepEqual(refs(text), ["stopnie:1:ok", "7:2:ok"]);
  assert.deepEqual(defs(text), ["7:2:ok", "stopnie:1:ok"]);
  // Treść może stać przed odsyłaczem i między akapitami: do pliku i tak trafia na koniec rozdziału.
  const early = "[^a]: Najpierw treść.\n\nPotem zdanie[^a].\n\nI jeszcze akapit.";
  assert.deepEqual(flat(parseBlocks(early)), ["Potem zdanie<1>.", "I jeszcze akapit.", "1: Najpierw treść."]);
  // Wielkość liter etykiety nie ma znaczenia; polskie litery, łącznik i podkreślnik są dozwolone.
  assert.deepEqual(refs("Żuraw[^Żuraw-1_a] stał.\n\n[^żuraw-1_A]: Portowy."), ["Żuraw-1_a:1:ok"]);
  // Dwa odsyłacze do jednego przypisu mają ten sam numer.
  assert.deepEqual(flat(parseBlocks("Raz[^x], dwa[^y], trzy[^x].\n\n[^x]: Iks.\n[^y]: Igrek.")), ["Raz<1>, dwa<2>, trzy<1>.", "1: Iks. || 2: Igrek."]);
});

test("treść przypisu kończy pusty wiersz albo następny przypis; kolejne wiersze należą do niej", () => {
  const text = ["Zdanie[^1] i drugie[^2].", "", "[^1]: Pierwszy wiersz przypisu", "drugi wiersz tego samego przypisu", "- nawet taki, który wygląda jak lista", "[^2]: Drugi przypis zaraz pod pierwszym.", "", "Zwykły akapit po przypisach."].join("\n");
  assert.deepEqual(flat(parseBlocks(text)), [
    "Zdanie<1> i drugie<2>.",
    "Zwykły akapit po przypisach.",
    "1: Pierwszy wiersz przypisu / drugi wiersz tego samego przypisu / - nawet taki, który wygląda jak lista || 2: Drugi przypis zaraz pod pierwszym.",
  ]);
  const found = markupOf(text).defs;
  assert.equal(text.slice(found[0]?.from, found[0]?.to), "[^1]: Pierwszy wiersz przypisu\ndrugi wiersz tego samego przypisu\n- nawet taki, który wygląda jak lista");
  assert.equal(text.slice(found[0]?.body, found[0]?.to).split("\n")[0], "Pierwszy wiersz przypisu");
  assert.equal(text.slice(found[1]?.from, found[1]?.to), "[^2]: Drugi przypis zaraz pod pierwszym.");
  // Przypis zamyka akapit, który stał nad nim bez pustego wiersza.
  assert.deepEqual(flat(parseBlocks("Akapit[^a]\n[^a]: Treść.\n\nDalej.")), ["Akapit<1>", "Dalej.", "1: Treść."]);
  // Znacznik musi stać na początku wiersza (najwyżej po trzech spacjach) i mieć dwukropek.
  assert.equal(definitionStart("   [^a]: treść")?.body, 9);
  assert.equal(definitionStart("    [^a]: treść"), null);
  assert.equal(definitionStart("[^a] : treść"), null);
  assert.equal(definitionStart("[^]: treść"), null);
  assert.equal(definitionStart("[^dwa słowa]: treść"), null);
  assert.equal(definitionStart(`[^${"a".repeat(41)}]: treść`), null);
  assert.equal(definitionStart(`[^${"a".repeat(40)}]: treść`)?.label.length, 40);
});

test("pomyłki: odsyłacz bez treści zostaje w pliku dosłownie, treść bez odsyłacza i druga treść do pliku nie trafiają", () => {
  const text = ["Zdanie[^jest] i drugie[^brak].", "", "[^jest]: Pierwsza treść.", "", "[^jest]: Druga treść o tej samej etykiecie.", "", "[^sierota]: Nikt się do niej nie odwołuje."].join("\n");
  assert.deepEqual(flat(parseBlocks(text)), ["Zdanie<1> i drugie[^brak].", "1: Pierwsza treść."]);
  assert.deepEqual(refs(text), ["jest:1:ok", "brak:0:missing"]);
  assert.deepEqual(defs(text), ["jest:1:ok", "jest:0:duplicate", "sierota:0:orphan"]);
  const html = compileHtml(book(text), BARE);
  assert.match(html, /drugie\[\^brak\]\./);
  assert.doesNotMatch(html, /Druga treść|Nikt się do niej/);
  // Sama treść bez odsyłacza: w pliku nie ma po niej ani akapitu, ani pustej listy przypisów.
  assert.deepEqual(parseBlocks("[^a]: Treść bez odsyłacza."), []);
  assert.deepEqual(flat(parseBlocks("Zdanie.\n\n[^a]: Treść bez odsyłacza.")), ["Zdanie."]);
  // Odsyłacz w treści przypisu nie działa: zostaje dosłowny i nie nadaje numeru.
  const nested = "Zdanie[^a].\n\n[^a]: Patrz też[^b].\n\n[^b]: Drugi.";
  assert.deepEqual(flat(parseBlocks(nested)), ["Zdanie<1>.", "1: Patrz też[^b]."]);
  assert.deepEqual(refs(nested), ["a:1:ok", "b:0:nested"]);
  assert.deepEqual(defs(nested), ["a:1:ok", "b:0:orphan"]);
  // Pusta treść jest treścią: przypis ma numer, choć na razie nic w nim nie ma.
  assert.deepEqual(flat(parseBlocks("Zdanie[^1].\n\n[^1]: ")), ["Zdanie<1>.", "1: "]);
  assert.deepEqual(defs("Zdanie[^1].\n\n[^1]:"), ["1:1:ok"]);
});

test("w kodzie i w uwadze na marginesie znacznik przypisu jest zwykłym tekstem", () => {
  const text = ["Kod `[^1]` zostaje, a odsyłacz[^1] działa. %% sprawdzić [^1] i [^2] %%", "", "```", "[^1]: w bloku kodu to nie treść przypisu", "tu też [^1]", "```", "", "[^1]: Prawdziwa treść. %% do skrócenia %%", "%% cały wiersz uwagi w przypisie %%", "i jej dalszy ciąg `[^1]`."].join("\n");
  assert.deepEqual(refs(text), ["1:1:ok"]);
  assert.deepEqual(defs(text), ["1:1:ok"]);
  const blocks = parseBlocks(text);
  assert.deepEqual(flat(blocks).at(-1), "1: Prawdziwa treść. / i jej dalszy ciąg `[^1]`.");
  assert.equal(flat(blocks)[0], "Kod `[^1]` zostaje, a odsyłacz<1> działa.");
  assert.ok(flat(blocks).some((line) => line.includes("[^1]: w bloku kodu to nie treść przypisu")));
  // Uwaga przed znacznikiem zabiera mu początek wiersza: to już nie treść przypisu.
  assert.deepEqual(defs("%% uwaga %% [^1]: nie przypis"), []);
  // Odnośnik i obraz mają pierwszeństwo tylko wtedy, gdy zaczynają się wcześniej.
  assert.deepEqual(
    scanMarks("[tekst [^1]](adres) i [^2] oraz ![opis](plik) `[^3]`").map((span) => span.kind),
    ["ref", "ref", "image", "code"],
  );
  assert.deepEqual(parseInline("[odnośnik](https://przyklad.example) i ![obraz](plik.png)tekst"), [{ text: "odnośnik i tekst" }]);
  // Bez numerów `parseInline` zostawia odsyłacz dosłowny, jak każdy inny napis.
  assert.deepEqual(parseInline("słowo[^1]"), [{ text: "słowo[^1]" }]);
});

test("HTML: numer w indeksie górnym prowadzi do przypisu na końcu rozdziału, a przypis z powrotem", () => {
  const first = "Zdanie[^a], drugie[^b] i znów pierwsze[^a].\n\n[^a]: Treść *pierwszego*.\n[^b]: Treść drugiego.";
  const second = "Inny rozdział[^a].\n\n[^a]: Jego własny przypis.";
  const html = compileHtml(book(first, second), BARE);
  assert.match(html, /Zdanie<sup class="fn"><a id="fnref-1-1" href="#fn-1-1" role="doc-noteref">1<\/a><\/sup>, drugie<sup class="fn"><a id="fnref-1-2" href="#fn-1-2" role="doc-noteref">2<\/a><\/sup>/);
  // Drugi odsyłacz do tego samego przypisu ma własny identyfikator; powrót wskazuje pierwszy.
  assert.match(html, /pierwsze<sup class="fn"><a id="fnref-1-1-2" href="#fn-1-1" role="doc-noteref">1<\/a><\/sup>/);
  assert.match(html, /<section class="footnotes" role="doc-endnotes">\n<ol>\n<li id="fn-1-1"><p>Treść <em>pierwszego<\/em>\.\u00A0<a class="fn-back" href="#fnref-1-1" role="doc-backlink" title="Wróć do tekstu" aria-label="Wróć do tekstu">↩\uFE0E<\/a><\/p><\/li>\n<li id="fn-1-2">/);
  // W drugim rozdziale numery zaczynają się od nowa, a identyfikatory się nie powtarzają.
  assert.match(html, /Inny rozdział<sup class="fn"><a id="fnref-2-1" href="#fn-2-1" role="doc-noteref">1<\/a><\/sup>/);
  assert.match(html, /<li id="fn-2-1"><p>Jego własny przypis\./);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const target of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(target[1] as string), `brak celu ${target[1]}`);
  // Przypisy stoją w swoim rozdziale, przed początkiem następnego.
  assert.ok(html.indexOf('id="fn-1-2"') < html.indexOf('id="s1"'));
  // W druku odnośnik powrotny nie ma sensu.
  assert.match(html, /@media print \{[^}]*\}[\s\S]*\.fn-back \{ display: none; \}/);
});

test("EPUB: odsyłacz i przypisy są oznaczone dla czytnika, także gdy rozdziały idą w jednym pliku", () => {
  const first = "Zdanie[^a].\n\n[^a]: Treść & znak < mniejszości.";
  const second = "Drugie[^a].\n\n[^a]: Inna treść.";
  const separate = epubFiles(book(first, second), BARE, META);
  assert.match(separate["OEBPS/s001.xhtml"] ?? "", /<sup class="fn"><a id="fnref-1-1" href="#fn-1-1" epub:type="noteref" role="doc-noteref">1<\/a><\/sup>/);
  assert.match(separate["OEBPS/s001.xhtml"] ?? "", /<section class="footnotes" epub:type="endnotes" role="doc-endnotes">\n<ol>\n<li id="fn-1-1"><p>Treść &amp; znak &lt; mniejszości\.\u00A0<a class="fn-back" href="#fnref-1-1"/);
  assert.match(separate["OEBPS/s002.xhtml"] ?? "", /id="fnref-2-1" href="#fn-2-1"/);
  const joined = epubFiles(book(first, second), { ...BARE, pageBreaks: false }, META);
  const page = joined["OEBPS/s001.xhtml"] ?? "";
  assert.equal(joined["OEBPS/s002.xhtml"], undefined);
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("fn-1-1") && ids.includes("fn-2-1"));
  for (const [name, content] of Object.entries({ ...separate, ...joined })) if (name.endsWith(".xhtml")) assert.ok(wellFormed(content), `${name} nie jest poprawnym XML-em`);
  assert.match(separate["OEBPS/style.css"] ?? "", /\.footnotes \{/);
});

test("Word: prawdziwe przypisy dolne w osobnej części pliku; bez przypisów plik jest taki jak dotąd", () => {
  const plain = docxFiles(book("Zwykły rozdział."), BARE);
  assert.deepEqual(Object.keys(plain).sort(), ["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/styles.xml"]);
  assert.doesNotMatch(plain["word/styles.xml"] ?? "", /Footnote/);
  assert.doesNotMatch(plain["[Content_Types].xml"] ?? "", /footnotes|settings/);

  const first = "Zdanie[^a], drugie[^b] i znów pierwsze[^a].\n\n[^a]: Treść **pierwszego**\nw dwóch wierszach.\n[^b]: Treść drugiego.";
  const second = "Inny rozdział[^a].\n\n[^a]: Jego własny przypis.";
  const files = docxFiles(book(first, second), BARE);
  const body = files["word/document.xml"] ?? "";
  const notes = files["word/footnotes.xml"] ?? "";
  // Word numeruje sam, przez cały dokument: przypis drugiego rozdziału jest trzeci.
  assert.deepEqual([...body.matchAll(/<w:footnoteReference w:id="(\d+)"\/>/g)].map((match) => match[1]), ["1", "2", "3"]);
  assert.match(body, /Zdanie<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference w:id="1"\/><\/w:r>/);
  // Drugi odsyłacz do tego samego przypisu to cyfra w indeksie górnym, nie drugi przypis.
  assert.match(body, /znów pierwsze<\/w:t><\/w:r><w:r><w:rPr><w:vertAlign w:val="superscript"\/><\/w:rPr><w:t xml:space="preserve">1<\/w:t><\/w:r>/);
  assert.doesNotMatch(body, /Treść|Jego własny/);
  assert.deepEqual([...notes.matchAll(/<w:footnote (?:w:type="\w+" )?w:id="(-?\d+)">/g)].map((match) => match[1]), ["-1", "0", "1", "2", "3"]);
  assert.match(notes, /<w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"\/><\/w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteRef\/><\/w:r><w:r><w:t xml:space="preserve"> <\/w:t><\/w:r><w:r><w:t xml:space="preserve">Treść <\/w:t><\/w:r><w:r><w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">pierwszego<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">w dwóch wierszach\.<\/w:t><\/w:r><\/w:p><\/w:footnote>/);
  assert.match(files["[Content_Types].xml"] ?? "", /PartName="\/word\/footnotes\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.footnotes\+xml"/);
  assert.match(files["[Content_Types].xml"] ?? "", /PartName="\/word\/settings\.xml"/);
  assert.match(files["word/_rels/document.xml.rels"] ?? "", /relationships\/footnotes" Target="footnotes\.xml"/);
  assert.match(files["word/_rels/document.xml.rels"] ?? "", /relationships\/settings" Target="settings\.xml"/);
  assert.match(files["word/settings.xml"] ?? "", /<w:footnotePr><w:footnote w:id="-1"\/><w:footnote w:id="0"\/><\/w:footnotePr>/);
  assert.match(files["word/styles.xml"] ?? "", /w:styleId="FootnoteText"[\s\S]*w:styleId="FootnoteReference"/);
  for (const [name, content] of Object.entries(files)) assert.ok(wellFormed(content), `${name} nie jest poprawnym XML-em`);
  // Ten sam plik wczytany z powrotem oddaje przypisy tam, gdzie były.
  const back = readDocx(body, { footnotes: notes });
  assert.equal(back.lost.notes, 0);
  assert.match(back.text, /Zdanie\[\^1\], drugie\[\^2\] i znów pierwsze1\./);
  assert.match(back.text, /\[\^1\]: Treść \*\*pierwszego\*\*\nw dwóch wierszach\.\n\n\[\^2\]: Treść drugiego\.\n\n\[\^3\]: Jego własny przypis\.$/);
});

test("Markdown całej książki: numery przypisów idą przez cały plik, a treść stoi na końcu rozdziału", () => {
  const first = "Zdanie[^a] i drugie[^b].\n\n[^b]: Drugi.\n[^a]: Pierwszy.";
  const second = "Inny rozdział[^a].\n\n[^a]: Jego własny.";
  assert.equal(
    compileMarkdown(book(first, second), BARE),
    ["## Rozdział 1", "Zdanie[^1] i drugie[^2].", "[^1]: Pierwszy.", "[^2]: Drugi.", "## Rozdział 2", "Inny rozdział[^3].", "[^3]: Jego własny.", ""].join("\n\n").replace(/\n\n$/, "\n"),
  );
  // Plik jednego tekstu to jego treść znak w znak, z etykietami autora.
  assert.equal(fileBody(first), first);
});

test("typografia działa w treści przypisu, a numer przypisu jej nie przeszkadza", () => {
  const text = 'Powiedział "dość"[^1] i wyszedł w noc.\n\n[^1]: Tak w rękopisie - "dość", nie "basta"...';
  const html = compileHtml(book(text), { ...BARE, typography: true });
  assert.match(html, /Powiedział „dość”<sup class="fn">/);
  assert.match(html, new RegExp(`<\\/sup> i${NBSP}wyszedł w${NBSP}noc\\.`));
  assert.match(html, new RegExp(`Tak w${NBSP}rękopisie – „dość”, nie „basta”…${NBSP}<a class="fn-back"`));
  // Numer stojący między literą a spacją nie robi z litery „osobnego wyrazu” ani z cudzysłowu otwarcia.
  const tight = parseBlocks('Litera w[^1] środku i "cytat"[^1].\n\n[^1]: Przypis.');
  assert.deepEqual(flat(tight)[0], 'Litera w<1> środku i "cytat"<1>.');
  const typeset = compileHtml(book('Litera w[^1] środku i "cytat"[^1].\n\n[^1]: Przypis.'), { ...BARE, typography: true });
  assert.match(typeset, new RegExp(`Litera w<sup class="fn">.*?<\\/sup>${NBSP}środku i${NBSP}„cytat”<sup`));
});

test("dokument Worda: przypisy dolne i końcowe wchodzą jako przypisy, a nie jako strata", () => {
  const p = (inner: string) => `<w:p>${inner}</w:p>`;
  const r = (text: string, props = "") => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  const foot = (id: number) => `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
  const end = (id: number) => `<w:r><w:endnoteReference w:id="${id}"/></w:r>`;
  const xml = `<w:document><w:body>${p(`${r("Zdanie")}${foot(3)}${r(" i drugie")}${end(1)}${r(".")}`)}${p(`${r("Znów ten sam")}${foot(3)}${r(", potem inny")}${foot(2)}${r(".")}`)}</w:body></w:document>`;
  const note = (id: number, inner: string) => `<w:footnote w:id="${id}">${inner}</w:footnote>`;
  const mark = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>';
  const footnotes = `<w:footnotes><w:footnote w:type="separator" w:id="-1">${p("<w:r><w:separator/></w:r>")}</w:footnote><w:footnote w:type="continuationSeparator" w:id="0">${p("<w:r><w:continuationSeparator/></w:r>")}</w:footnote>${note(2, p(`${mark}${r(" Drugi w pliku, trzeci w tekście.")}`))}${note(3, p(`${mark}${r(" Pierwszy akapit ")}${r("przypisu", "<w:i/>")}${r(".")}`) + p(r("Drugi akapit przypisu.")) + p(""))}</w:footnotes>`;
  const endnotes = `<w:endnotes><w:endnote w:type="separator" w:id="-1">${p("")}</w:endnote><w:endnote w:id="1">${p(`<w:r><w:endnoteRef/></w:r>${r(" Przypis końcowy.")}`)}</w:endnote></w:endnotes>`;
  const read = readDocx(xml, { footnotes, endnotes });
  assert.equal(
    read.text,
    ["Zdanie[^1] i drugie[^2].", "Znów ten sam[^1], potem inny[^3].", "[^1]: Pierwszy akapit *przypisu*.\nDrugi akapit przypisu.", "[^2]: Przypis końcowy.", "[^3]: Drugi w pliku, trzeci w tekście."].join("\n\n"),
  );
  assert.deepEqual(read.lost, { notes: 0, images: 0, tables: 0, gaps: 0 });
  // To, co wczytane, składa się potem z tymi samymi numerami.
  assert.deepEqual(flat(parseBlocks(read.text)), [
    "Zdanie<1> i drugie<2>.",
    "Znów ten sam<1>, potem inny<3>.",
    "1: Pierwszy akapit przypisu. / Drugi akapit przypisu. || 2: Przypis końcowy. || 3: Drugi w pliku, trzeci w tekście.",
  ]);
  // Sama część z przypisami dolnymi: przypis końcowy przepada i jest policzony.
  const partly = readDocx(xml, { footnotes });
  assert.equal(partly.lost.notes, 1);
  assert.match(partly.text, /^Zdanie\[\^1\] i drugie\.\n/);
  assert.deepEqual(docxOmissions(xml, { footnotes }), { notes: 1, images: 0, tables: 0, gaps: 0 });
  // Bez żadnej z części wszystko jest jak dotąd: przypisy znikają i są policzone.
  assert.equal(docxToMarkdown(xml), "Zdanie i drugie.\n\nZnów ten sam, potem inny.");
  assert.deepEqual(docxOmissions(xml), { notes: 4, images: 0, tables: 0, gaps: 0 });
  assert.equal(readDocx(xml, "<w:numbering/>").text, "Zdanie i drugie.\n\nZnów ten sam, potem inny.");
  // Odsyłacz w zdaniu, które śledzenie zmian oznaczyło jako usunięte, nie wraca.
  const tracked = `<w:body>${p(`${r("Zostaje")}${foot(2)}<w:del w:id="9" w:author="x"><w:r><w:delText>skreślone</w:delText></w:r>${foot(3)}</w:del>${r(".")}`)}</w:body>`;
  assert.deepEqual(readDocx(tracked, { footnotes }), { text: "Zostaje[^1].\n\n[^1]: Drugi w pliku, trzeci w tekście.", lost: { notes: 0, images: 0, tables: 0, gaps: 0 } });
});

test("narzędzie stylu i liczniki: znacznik przypisu nie jest słowem, a treść przypisu jest zdaniem", () => {
  const text = ["Latarnik liczył stopnie[^1] każdego ranka.", "", "[^1]: Stopnie liczył też stary latarnik przed nim.", "", "[^2]: Tej treści nikt nie przywołuje."].join("\n");
  const gap = (length: number) => " ".repeat(length);
  assert.equal(blankMarkup("słowo[^1] i [tekst](adres) oraz ![opis](plik)."), `słowo${gap("[^1]".length)} i ${gap(1)}tekst${gap("](adres)".length)} oraz ${gap("![opis](plik)".length)}.`);
  assert.equal(blankMarkup("[^12]: Treść `[^1]`."), `${gap("[^12]: ".length)}Treść \`[^1]\`.`);
  const report = styleOf(text);
  assert.equal(report.sentences, 3);
  assert.equal(report.words, 5 + 7 + 5);
  assert.deepEqual(
    [...report.longest].sort((a, b) => a.from - b.from).map((sentence) => `${sentence.words}: ${text.slice(sentence.from, sentence.to)}`),
    ["5: Latarnik liczył stopnie[^1] każdego ranka.", "7: Stopnie liczył też stary latarnik przed nim.", "5: Tej treści nikt nie przywołuje."],
  );
  // Numer w znaczniku nie jest słowem: nie ma go ani wśród najczęstszych, ani wśród powtórzeń.
  assert.ok(!report.frequent.some((entry) => /\d/.test(entry.word)));
  assert.ok(!styleOf("Raz[^1] i dwa[^1], i trzy[^1].\n\n[^1]: Treść.").echoes.some((echo) => /\d/.test(echo.word)));
  // Autor napisał wszystko; do pliku idzie zdanie i treść pierwszego przypisu, bez znaczników i bez sieroty.
  assert.equal(readerText(text), "Latarnik liczył stopnie każdego ranka.\n\nStopnie liczył też stary latarnik przed nim.\n");
  assert.equal(countWords(text), 5 + 1 + 1 + 7 + 1 + 5);
  assert.equal(countReaderWords(text), 12);
  assert.equal(excerpt(text), "Latarnik liczył stopnie każdego ranka. Stopnie liczył też stary latarnik przed nim.");
  // Odsyłacz bez treści zostaje w pliku, więc zostaje i w tym, co się liczy.
  assert.equal(readerText("Zdanie[^brak] i [odnośnik](https://przyklad.example) z ![obrazem](plik.png)."), "Zdanie[^brak] i odnośnik z .");
});

test("tekst ze stu przypisami: sto numerów po kolei w każdym formacie", () => {
  const sentences = Array.from({ length: 100 }, (_, index) => `Zdanie numer ${index + 1}[^n${100 - index}].`).join(" ");
  const contents = Array.from({ length: 100 }, (_, index) => `[^n${index + 1}]: Treść przypisu o etykiecie n${index + 1}.`).join("\n");
  const text = `${sentences}\n\n${contents}`;
  const blocks = parseBlocks(text);
  const notes = blocks.at(-1);
  assert.ok(notes?.type === "footnotes");
  assert.deepEqual(notes.items.map((item) => item.number), Array.from({ length: 100 }, (_, index) => index + 1));
  // Pierwszy odsyłacz w tekście wskazuje etykietę n100: to ona jest przypisem numer jeden.
  assert.equal(notes.items[0]?.lines[0]?.[0]?.text, "Treść przypisu o etykiecie n100.");
  assert.deepEqual(markupOf(text).refs.map((ref) => ref.number), Array.from({ length: 100 }, (_, index) => index + 1));
  const html = compileHtml(book(text), BARE);
  assert.equal(html.match(/<sup class="fn">/g)?.length, 100);
  assert.equal(html.match(/<li id="fn-1-\d+">/g)?.length, 100);
  assert.match(html, /Zdanie numer 100<sup class="fn"><a id="fnref-1-100" href="#fn-1-100" role="doc-noteref">100<\/a><\/sup>\./);
  const word = docxFiles(book(text), BARE);
  assert.equal(word["word/document.xml"]?.match(/<w:footnoteReference /g)?.length, 100);
  assert.equal(word["word/footnotes.xml"]?.match(/<w:footnote w:id="\d+">/g)?.length, 100);
  assert.equal(epubFiles(book(text), BARE, META)["OEBPS/s001.xhtml"]?.match(/epub:type="noteref"/g)?.length, 100);
  assert.equal(compileMarkdown(book(text), BARE).match(/^\[\^\d+\]: /gm)?.length, 100);
});

test("dziwny tekst nie zatrzymuje czytania przypisów, odnośników i obrazów", () => {
  const cases: [string, string][] = [
    ["same odsyłacze bez treści", "[^a]".repeat(100_000)],
    ["same odsyłacze do jednego przypisu", `${"[^a]".repeat(60_000)}\n\n[^a]: Treść.`],
    ["same początki odsyłaczy", "[^".repeat(150_000)],
    ["same nawiasy otwierające", "[".repeat(300_000)],
    ["same nawiasy zamykające", "]".repeat(300_000)],
    ["same początki obrazów", "![".repeat(150_000)],
    ["odnośniki bez końca adresu", "[a](".repeat(80_000)],
    ["tekst odnośnika bez adresu", "[a]".repeat(100_000)],
    ["nawiasy na przemian", "[]".repeat(150_000)],
    ["etykieta bez końca", `[^${"a".repeat(300_000)}]`],
    ["etykieta bez końca i dwukropek", `[^${"a".repeat(300_000)}]: treść`],
    ["sto tysięcy treści o tej samej etykiecie", "[^a]: x\n".repeat(100_000)],
    ["sto tysięcy różnych przypisów", Array.from({ length: 30_000 }, (_, index) => `z[^${index}]`).join(" ") + "\n\n" + Array.from({ length: 30_000 }, (_, index) => `[^${index}]: t`).join("\n")],
    ["odsyłacze w uwadze", `%% ${"[^a]".repeat(80_000)} %%`],
    ["apostrofy i nawiasy", "`[".repeat(150_000)],
    ["odstępy przed znacznikiem", `${" ".repeat(300_000)}[^a]: x`],
  ];
  for (const [name, text] of cases) {
    // Czas procesora, nie zegara: na zajętej maszynie zegar mierzy też cudzą pracę.
    const started = process.cpuUsage();
    markupOf(text);
    parseBlocks(text);
    readerText(text);
    styleOf(text);
    for (const line of text.split("\n").slice(0, 3)) blankMarkup(line);
    const used = process.cpuUsage(started);
    const took = (used.user + used.system) / 1000;
    assert.ok(took < 20_000, `${name}: ${Math.round(took)} ms`);
  }
});

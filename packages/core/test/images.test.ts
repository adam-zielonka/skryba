import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Block,
  type BookImage,
  type BookSource,
  DEFAULT_COMPILE,
  IMAGE_LINK,
  TEXT_IMAGE_KEEP_BYTES,
  TEXT_IMAGE_MAX_SIDE,
  base64,
  blankAddresses,
  blankMarkup,
  bookImages,
  compileHtml,
  compileMarkdown,
  countReaderWords,
  docxExtent,
  docxFiles,
  docxMedia,
  epubFiles,
  epubMedia,
  excerpt,
  fileBody,
  fitWithin,
  hasReaderText,
  imageAddress,
  imageInfo,
  imageLabel,
  imageMark,
  imagePlan,
  imagesOf,
  linkedImage,
  markupOf,
  parseBlocks,
  readerText,
  shownImages,
  splitImages,
  styleOf,
} from "../src/index.ts";

const BARE = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false, pageNumbers: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };

/** Wymyślone skróty plików: 64 cyfry szesnastkowe. */
const MAPA = "a1".repeat(32);
const PORT = "b2".repeat(32);
const mapa = (alt = "mapa portu") => `![${alt}](skryba:obraz/${MAPA})`;

/** Najmniejszy plik PNG, jaki rozpozna `imageInfo`: podpis i początek pierwszego kawałka z wymiarami. */
function png(width: number, height: number, extra = 0): Uint8Array {
  const data = new Uint8Array(24 + extra);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  return data;
}

function gif(width: number, height: number): Uint8Array {
  const data = new Uint8Array(13);
  data.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8]);
  return data;
}

/** JPEG z metadanymi przed ramką: tak wygląda zdjęcie z telefonu (APP0, APP1 z miniaturą, tablice, dopiero potem wymiary). */
function jpeg(width: number, height: number, frame = 0xc0, segments: [number, number][] = [[0xe0, 14], [0xe1, 300], [0xdb, 65]]): Uint8Array {
  const bytes: number[] = [0xff, 0xd8];
  for (const [marker, length] of segments) {
    bytes.push(0xff, marker, (length + 2) >> 8, (length + 2) & 255);
    for (let index = 0; index < length; index++) bytes.push(0);
  }
  bytes.push(0xff, frame, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3);
  for (let index = 0; index < 9; index++) bytes.push(0);
  bytes.push(0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9);
  return Uint8Array.from(bytes);
}

const picture = (data: Uint8Array): BookImage => {
  const info = imageInfo(data);
  if (!info) throw new Error("test: to nie jest obraz");
  return { ...info, data };
};

const book = (text: string, images?: Map<string, BookImage>): BookSource => ({ title: "Latarnie", chapters: [{ title: "Port", text }], ...(images ? { images } : {}) });

/** Bloki jako krótkie napisy: akapit to jego wiersze, obraz to opis w nawiasie ostrym. */
function flat(blocks: Block[]): string[] {
  const line = (inlines: { text: string }[]) => inlines.map((inline) => inline.text).join("");
  return blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return `# ${line(block.inlines)}`;
      case "paragraph":
        return block.lines.map(line).join(" / ");
      case "quote":
        return `> ${block.lines.map(line).join(" / ")}`;
      case "list":
        return block.items.map((item, index) => `${block.ordered ? (block.marks?.[index] ?? "") : "-"} ${line(item)}`).join(" | ");
      case "break":
        return "***";
      case "image":
        return `<${block.alt}>`;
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
  const rest = xml.replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/g, "").replace(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, "");
  return open.length === 0 && !rest.includes("<");
}

test("adres obrazu wskazuje plik przez skrót i niczego innego za obraz nie bierze", () => {
  assert.equal(imageAddress(MAPA), `skryba:obraz/${MAPA}`);
  assert.equal(linkedImage(imageAddress(MAPA)), MAPA);
  assert.equal(linkedImage(` ${imageAddress(MAPA)} `), MAPA);
  // Skrót ma dokładnie 64 małe cyfry szesnastkowe, tak jak podaje go skład serwera.
  for (const wrong of ["", "skryba:obraz/", `skryba:obraz/${MAPA.slice(1)}`, `skryba:obraz/${MAPA}0`, `skryba:obraz/${MAPA.toUpperCase()}`, `skryba:obraz/${"g".repeat(64)}`, `skryba:tekst/${MAPA}`, `https://example.org/${MAPA}.png`, `skryba:obraz/${"a".repeat(100_000)}`]) {
    assert.equal(linkedImage(wrong), null, wrong.slice(0, 40));
  }
  assert.equal(imageMark("Mapa  portu\n[szkic]", MAPA), `![Mapa portu (szkic)](skryba:obraz/${MAPA})`);
  assert.equal(imageLabel("  "), "");
  // Obraz bez opisu też jest obrazem.
  assert.equal(markupOf(imageMark("", MAPA)).images.length, 1);
});

test("obrazy w treści: położenie, opis, a w kodzie i w uwadze na marginesie obrazu nie ma", () => {
  const text = `Wstęp ${mapa("  mapa portu ")} i dalej.\n\n\`${mapa()}\` oraz %% ${mapa("w uwadze")} %%\n\n![obcy](https://example.org/a.png) ![drugi](skryba:obraz/${PORT})\n\n\`\`\`\n${mapa()}\n\`\`\``;
  const found = markupOf(text).images;
  assert.deepEqual(found.map((image) => [image.sha, image.alt]), [[MAPA, "mapa portu"], [PORT, "drugi"]]);
  const first = found[0];
  assert.equal(text.slice(first?.from, first?.to), mapa("  mapa portu "));
  assert.equal(text.slice(first?.textFrom, first?.textTo), "  mapa portu ");
  assert.equal(text.slice(first?.addressFrom, first?.addressTo), imageAddress(MAPA));
  assert.deepEqual(imagesOf(text).map((image) => image.sha), [MAPA, PORT]);
  assert.equal(imagesOf("Tekst bez obrazów [z nawiasem](https://example.org).").length, 0);
  // Obraz w treści przypisu też jest obrazem: edytor pokaże go pod wierszem.
  assert.equal(markupOf(`Zdanie[^1].\n\n[^1]: Zobacz ${mapa()}.`).images.length, 1);
});

test("obraz nie jest słowami autora: nie liczy się, nie trafia na listy ani do wyszukiwarki, a narzędzie stylu go nie widzi", () => {
  const text = `Port rano. ${mapa("mapa portu z zaznaczonym falochronem")} Potem mgła.`;
  assert.equal(readerText(text), "Port rano.  Potem mgła.");
  assert.equal(countReaderWords(text), 4);
  assert.equal(excerpt(text), "Port rano. Potem mgła.");
  assert.equal(blankMarkup(text).length, text.length);
  assert.equal(blankMarkup(text).trim().replace(/\s+/g, " "), "Port rano. Potem mgła.");
  assert.equal(styleOf(text).words, 4);
  // Wyszukiwarka nie bierze adresu za słowa; opis zostaje do znalezienia.
  assert.equal(blankAddresses(text).includes(MAPA), false);
  assert.equal(blankAddresses(text).includes("falochronem"), true);
  // Plik Markdown jednego tekstu niesie obraz znak w znak.
  assert.equal(fileBody(text), text);
  // Wpis, który jest samym zdjęciem, pokazuje na liście opis zdjęcia, nie jego znacznik.
  assert.equal(excerpt(mapa()), "mapa portu");
  assert.equal(excerpt(`${mapa()}\n\n![stary *port*](skryba:obraz/${PORT})`), "mapa portu · stary port");
  assert.equal(excerpt(mapa("")), "Obraz bez opisu");
  assert.equal(excerpt(`${mapa("")}\n\n![](skryba:obraz/${PORT})`), "Obrazy bez opisu");
  assert.equal(excerpt(`%% uwaga %% ${mapa()}`), "mapa portu");
  assert.equal(excerpt(`${mapa("opis ".repeat(60).trim())}`, 30), "opis opis opis opis opis opis…");
});

test("składanie stawia obraz pod akapitem, w którym go wpisano, i nie zostawia po nim dziury", () => {
  assert.deepEqual(flat(parseBlocks(`Rano ${mapa()} wyszli z portu.`)), ["Rano wyszli z portu.", "<mapa portu>"]);
  assert.deepEqual(flat(parseBlocks(`Rano wyszli (${mapa()}) z portu ${mapa("druga")}.`)), ["Rano wyszli () z portu.", "<mapa portu>", "<druga>"]);
  // Wiersz z samym obrazem dzieli akapit: obraz staje między tym, co przed nim i po nim.
  assert.deepEqual(flat(parseBlocks(`Przed obrazem.\n${mapa()}\nPo obrazie.`)), ["Przed obrazem.", "<mapa portu>", "Po obrazie."]);
  assert.deepEqual(flat(parseBlocks(`${mapa()}`)), ["<mapa portu>"]);
  assert.deepEqual(flat(parseBlocks(`Akapit.\n\n${mapa()} ${mapa("druga")}\n\nDalej.`)), ["Akapit.", "<mapa portu>", "<druga>", "Dalej."]);
  // Lista, cytat i nagłówek: tekst zostaje na miejscu, obraz staje pod blokiem.
  assert.deepEqual(flat(parseBlocks(`- sieci ${mapa()}\n- liny`)), ["- sieci | - liny", "<mapa portu>"]);
  assert.deepEqual(flat(parseBlocks(`1. sieci\n2. ${mapa()}\n3. liny`)), ["1. sieci", "<mapa portu>", "3. liny"]);
  assert.deepEqual(flat(parseBlocks(`> Cytat ${mapa()}\n> dalej`)), ["> Cytat / dalej", "<mapa portu>"]);
  assert.deepEqual(flat(parseBlocks(`> ${mapa()}`)), ["<mapa portu>"]);
  assert.deepEqual(flat(parseBlocks(`## Port ${mapa()}\n\nTekst.`)), ["# Port", "<mapa portu>", "Tekst."]);
  assert.deepEqual(flat(parseBlocks(`## ${mapa()}\n\nTekst.`)), ["<mapa portu>", "Tekst."]);
  // Uwaga na marginesie znika pierwsza, razem z obrazem, który w niej stoi; obok obrazu nie zostawia śladu.
  assert.deepEqual(flat(parseBlocks(`Tekst %% ${mapa()} %% dalej.`)), ["Tekst dalej."]);
  assert.deepEqual(flat(parseBlocks(`${mapa()} %% podmienić na ostrzejsze %%`)), ["<mapa portu>"]);
  // Przypis nie ma gdzie pokazać obrazu: zostaje po nim opis.
  assert.deepEqual(flat(parseBlocks(`Zdanie[^1].\n\n[^1]: Zobacz ${mapa()}.`)), ["Zdanie1.", "1: Zobacz mapa portu."]);
  // Obcy obraz (adres spoza składu) znika jak dotąd.
  assert.deepEqual(flat(parseBlocks("Tekst ![obcy](https://example.org/a.png) dalej.")), ["Tekst  dalej."]);
  assert.deepEqual(splitImages(`a ${mapa()} b`), { rest: "a b", images: [{ sha: MAPA, alt: "mapa portu" }] });
  assert.equal(splitImages("a ![obcy](https://example.org/a.png) b"), null);
  assert.deepEqual(splitImages(`- ${mapa("")}`), { rest: null, images: [{ sha: MAPA, alt: "" }] });
});

test("złożony plik niesie obraz: HTML w samej stronie, EPUB i Word jako plik z tekstem zastępczym", () => {
  const data = png(320, 240, 40);
  const images = new Map([[MAPA, picture(data)]]);
  const text = `Rano ${mapa('mapa "portu" & mola')} wyszli.\n\nPotem wrócili.\n\n${mapa("ta sama mapa")}`;
  const source = book(text, images);

  const html = compileHtml(source, BARE);
  assert.ok(html.includes(`<p>Rano wyszli.</p>\n<figure class="image"><img src="data:image/png;base64,${base64(data)}" alt="mapa &quot;portu&quot; &amp; mola"/></figure>\n<p>Potem wrócili.</p>`), html);
  assert.equal(html.includes("skryba:"), false);

  const epub = epubFiles(source, BARE, META);
  const chapter = epub["OEBPS/s001.xhtml"] ?? "";
  assert.ok(chapter.includes(`<figure class="image"><img src="images/${MAPA}.png" alt="mapa &quot;portu&quot; &amp; mola"/></figure>`), chapter);
  assert.ok(chapter.includes(`<img src="images/${MAPA}.png" alt="ta sama mapa"/>`));
  assert.ok(wellFormed(chapter));
  // Ten sam plik użyty dwa razy jest w książce raz.
  assert.equal((epub["OEBPS/content.opf"] ?? "").split(`<item id="img1" href="images/${MAPA}.png" media-type="image/png"/>`).length, 2);
  assert.equal((epub["OEBPS/content.opf"] ?? "").includes("img2"), false);
  assert.deepEqual(Object.keys(epubMedia(source, BARE)), [`OEBPS/images/${MAPA}.png`]);
  assert.equal(epubMedia(source, BARE)[`OEBPS/images/${MAPA}.png`], data);

  const docx = docxFiles(source, BARE);
  const document = docx["word/document.xml"] ?? "";
  assert.equal(document.split("<w:drawing>").length, 3);
  assert.ok(document.includes(`descr="mapa &quot;portu&quot; &amp; mola"`));
  assert.ok(document.includes(`<a:blip r:embed="rId10"/>`));
  assert.ok(document.includes(`xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`));
  // 320 × 240 pikseli mieści się w kolumnie, więc zostaje w naturalnym rozmiarze.
  assert.ok(document.includes(`<wp:extent cx="${320 * 9525}" cy="${240 * 9525}"/>`));
  assert.ok((docx["word/_rels/document.xml.rels"] ?? "").includes(`<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>`));
  assert.ok((docx["[Content_Types].xml"] ?? "").includes(`<Default Extension="png" ContentType="image/png"/>`));
  assert.ok((docx["word/styles.xml"] ?? "").includes(`w:styleId="Picture"`));
  for (const part of Object.values(docx)) assert.ok(wellFormed(part));
  assert.deepEqual(Object.keys(docxMedia(source, BARE)), ["word/media/image1.png"]);
  assert.equal(docxMedia(source, BARE)["word/media/image1.png"], data);

  // Jeden plik Markdown nie ma gdzie nieść obrazu: zostaje odwołanie, które Skryba rozumie.
  assert.ok(compileMarkdown(source, BARE).includes(`Rano wyszli.\n\n![mapa "portu" & mola](skryba:obraz/${MAPA})\n\nPotem wrócili.`));
});

test("lista obrazów do wczytania zgadza się z tym, co plik pokaże, a tekst z samym obrazem nie jest pusty", () => {
  const text = [
    `Rano ${mapa()} wyszli.[^1]`,
    "",
    `![port](skryba:obraz/${PORT})`,
    "",
    mapa("ta sama mapa drugi raz"),
    "",
    "```",
    `![w kodzie](skryba:obraz/${"c3".repeat(32)})`,
    "```",
    "",
    `%% ![w uwadze](skryba:obraz/${"d4".repeat(32)}) %%`,
    "",
    `[^1]: Szkic ![w przypisie](skryba:obraz/${"e5".repeat(32)}) z notesu.`,
  ].join("\n");
  // Każdy plik raz, w kolejności pierwszego użycia; z przypisu, z kodu i z uwagi nic.
  assert.deepEqual(bookImages({ chapters: [{ part: "Część pierwsza", title: "", text: "" }, { title: "Port", text }, { title: "Bez obrazów", text: "Sam tekst." }] }), [MAPA, PORT]);
  assert.deepEqual(
    shownImages(text).map((image) => image.alt),
    ["mapa portu", "port", "ta sama mapa drugi raz"],
  );
  assert.deepEqual(
    imagesOf(text).map((image) => image.alt),
    ["mapa portu", "port", "ta sama mapa drugi raz", "w przypisie"],
  );
  assert.deepEqual(shownImages("Sam tekst."), []);

  // Wpis dziennika, który jest samym zdjęciem, trafia do złożonego pliku; sama uwaga albo sam kod z adresem nie.
  assert.equal(hasReaderText(mapa()), true);
  assert.equal(hasReaderText(mapa("")), true);
  assert.equal(hasReaderText(`%% ${mapa()} %%`), false);
  assert.equal(hasReaderText("%% tylko uwaga %%"), false);
  assert.equal(countReaderWords(mapa()), 0);

  // Podgląd w aplikacji podaje własne adresy obrazów; strona do pobrania niesie je w sobie.
  const images = new Map([[MAPA, picture(png(320, 240))]]);
  const preview = compileHtml(book(text, images), BARE, (sha) => (sha === MAPA ? "blob:podglad-mapy" : null));
  assert.ok(preview.includes(`<img src="blob:podglad-mapy" alt="mapa portu"/>`), preview);
  assert.ok(preview.includes(`<p class="image-alt">port</p>`));
  assert.equal(preview.includes("data:image"), false);
  assert.ok(compileHtml(book(text, images), BARE).includes(`<img src="data:image/png;base64,`));
});

test("obraz, którego pliku nie ma, zostawia w złożonym pliku opis, a bez opisu nic", () => {
  const text = `Rano ${mapa("mapa portu")} wyszli.\n\n${mapa("")}\n\nPotem wrócili.`;
  for (const source of [book(text), book(text, new Map([[PORT, picture(png(10, 10))]]))]) {
    const html = compileHtml(source, BARE);
    assert.ok(html.includes(`<p>Rano wyszli.</p>\n<p class="image-alt">mapa portu</p>\n<p>Potem wrócili.</p>`), html);
    assert.equal(html.includes("<figure"), false);
    const epub = epubFiles(source, BARE, META);
    assert.ok((epub["OEBPS/s001.xhtml"] ?? "").includes(`<p class="image-alt">mapa portu</p>`));
    assert.equal((epub["OEBPS/content.opf"] ?? "").includes("images/"), false);
    assert.deepEqual(epubMedia(source, BARE), {});
    const docx = docxFiles(source, BARE);
    const document = docx["word/document.xml"] ?? "";
    assert.equal(document.includes("<w:drawing>"), false);
    assert.equal(document.includes("xmlns:pic"), false);
    assert.ok(document.includes(`<w:pStyle w:val="PictureAlt"/></w:pPr><w:r><w:t xml:space="preserve">mapa portu</w:t></w:r></w:p>`));
    // Obraz bez pliku i bez opisu nie zostawia pustego akapitu: nagłówek, dwa akapity i opis pierwszego obrazu.
    assert.equal(document.split("<w:p>").length - 1, 4);
    assert.ok((docx["word/styles.xml"] ?? "").includes(`w:styleId="PictureAlt"`));
    assert.equal((docx["word/styles.xml"] ?? "").includes(`w:styleId="Picture"`), false);
    assert.deepEqual(docxMedia(source, BARE), {});
    for (const part of Object.values(docx)) assert.ok(wellFormed(part));
  }
  // Dokument bez obrazów jest taki sam jak dotąd: bez stylów i przestrzeni nazw rysunku.
  const plain = docxFiles(book("Sam tekst."), BARE);
  assert.equal(Object.values(plain).some((part) => part.includes("Picture") || part.includes("drawingml")), false);
  // Typografia składa opis jak zdanie: bywa jedynym, co po obrazie zostaje.
  assert.ok(compileHtml(book(mapa('plan "B" - szkic')), { ...BARE, typography: true }).includes(`<p class="image-alt">plan „B” – szkic</p>`));
});

test("kilka obrazów i kilka rodzajów plików: każdy ma własny plik, własne powiązanie i swój rodzaj w spisie", () => {
  const first = jpeg(1600, 1200);
  const second = gif(20, 10);
  const images = new Map([[MAPA, picture(first)], [PORT, picture(second)]]);
  const source: BookSource = { title: "Latarnie", chapters: [{ title: "Port", text: `![port](skryba:obraz/${PORT})` }, { title: "Mapa", text: `${mapa()}\n\n![port raz jeszcze](skryba:obraz/${PORT})` }], images };
  const epub = epubFiles(source, BARE, META);
  assert.ok((epub["OEBPS/content.opf"] ?? "").includes(`<item id="img1" href="images/${PORT}.gif" media-type="image/gif"/>\n<item id="img2" href="images/${MAPA}.jpg" media-type="image/jpeg"/>`));
  assert.deepEqual(Object.keys(epubMedia(source, BARE)), [`OEBPS/images/${PORT}.gif`, `OEBPS/images/${MAPA}.jpg`]);
  const docx = docxFiles(source, BARE);
  assert.deepEqual(Object.keys(docxMedia(source, BARE)), ["word/media/image1.gif", "word/media/image2.jpg"]);
  assert.ok((docx["[Content_Types].xml"] ?? "").includes(`<Default Extension="gif" ContentType="image/gif"/><Default Extension="jpg" ContentType="image/jpeg"/>`));
  const rels = docx["word/_rels/document.xml.rels"] ?? "";
  assert.ok(rels.includes(`Id="rId10"`) && rels.includes(`Target="media/image1.gif"`) && rels.includes(`Id="rId11"`) && rels.includes(`Target="media/image2.jpg"`));
  const document = docx["word/document.xml"] ?? "";
  assert.deepEqual([...document.matchAll(/r:embed="(rId\d+)"/g)].map((match) => match[1]), ["rId10", "rId11", "rId10"]);
  // Zdjęcie szersze niż kolumna tekstu jest w Wordzie pomniejszone z proporcjami.
  const wide = docxExtent({ width: 1600, height: 1200 });
  assert.ok(document.includes(`<wp:extent cx="${wide.cx}" cy="${wide.cy}"/>`));
  assert.equal(wide.cx, (11906 - 2 * 1417) * 635);
  assert.ok(Math.abs(wide.cx / wide.cy - 1600 / 1200) < 0.001);
  // Bardzo wysoki obraz mieści się na stronie.
  const tall = docxExtent({ width: 500, height: 4000 });
  assert.ok(tall.cy < (16838 - 2 * 1417) * 635 && Math.abs(tall.cx / tall.cy - 500 / 4000) < 0.001);
  // Przypisy i obrazy w jednym dokumencie nie wchodzą sobie w identyfikatory powiązań.
  const both = docxFiles({ ...source, chapters: [{ title: "Port", text: `Zdanie[^1]. ${mapa()}\n\n[^1]: Przypis.` }] }, BARE);
  const bothRels = both["word/_rels/document.xml.rels"] ?? "";
  assert.deepEqual([...bothRels.matchAll(/Id="(rId\d+)"/g)].map((match) => match[1]), ["rId1", "rId5", "rId6", "rId10"]);
  for (const part of Object.values(both)) assert.ok(wellFormed(part));
});

test("wymiary i rodzaj obrazu czyta się z samego pliku", () => {
  assert.deepEqual(imageInfo(png(640, 480)), { mime: "image/png", width: 640, height: 480 });
  assert.deepEqual(imageInfo(gif(300, 2)), { mime: "image/gif", width: 300, height: 2 });
  assert.deepEqual(imageInfo(jpeg(4032, 3024)), { mime: "image/jpeg", width: 4032, height: 3024 });
  // Zapis progresywny ma ramkę innego rodzaju; tablice Huffmana (C4) ramką nie są.
  assert.deepEqual(imageInfo(jpeg(800, 600, 0xc2, [[0xe1, 5000], [0xc4, 30], [0xdb, 130]])), { mime: "image/jpeg", width: 800, height: 600 });
  // Plik, który obrazem nie jest albo został ucięty, nie udaje obrazu.
  const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (const wrong of [new Uint8Array(0), Uint8Array.from([1, 2, 3]), webp, png(0, 480), png(640, 480).slice(0, 20), gif(0, 5), jpeg(640, 480).slice(0, 30), Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2]), Uint8Array.from([0xff, 0xd8, 0x00, 0x10]), Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0])]) {
    assert.equal(imageInfo(wrong), null);
  }
});

test("zdjęcie jest zmniejszane do dwóch tysięcy pikseli z zachowaniem proporcji i nigdy nie rośnie", () => {
  assert.equal(TEXT_IMAGE_MAX_SIDE, 2000);
  assert.deepEqual(fitWithin(12_000, 9000, 2000), { width: 2000, height: 1500, scaled: true });
  assert.deepEqual(fitWithin(3024, 4032, 2000), { width: 1500, height: 2000, scaled: true });
  assert.deepEqual(fitWithin(2000, 2000, 2000), { width: 2000, height: 2000, scaled: false });
  assert.deepEqual(fitWithin(640, 480, 2000), { width: 640, height: 480, scaled: false });
  // Bardzo wąski pasek nie traci boku.
  assert.deepEqual(fitWithin(1, 20_000, 2000), { width: 1, height: 2000, scaled: true });
  // Zdjęcie zawsze zapisuje się od nowa (obrót, metadane aparatu); mały rysunek zostaje, jaki jest.
  assert.deepEqual(imagePlan("image/jpeg", 12_000, 9000, 30_000_000), { keep: false, width: 2000, height: 1500 });
  assert.deepEqual(imagePlan("image/jpeg", 640, 480, 50_000), { keep: false, width: 640, height: 480 });
  assert.deepEqual(imagePlan("image/heic", 4032, 3024, 2_000_000), { keep: false, width: 2000, height: 1500 });
  assert.deepEqual(imagePlan("image/webp", 800, 600, 40_000), { keep: false, width: 800, height: 600 });
  assert.deepEqual(imagePlan("image/png", 800, 600, 40_000), { keep: true });
  assert.deepEqual(imagePlan("image/gif", 300, 200, TEXT_IMAGE_KEEP_BYTES), { keep: true });
  assert.deepEqual(imagePlan("image/png", 800, 600, TEXT_IMAGE_KEEP_BYTES + 1), { keep: false, width: 800, height: 600 });
  assert.deepEqual(imagePlan("image/png", 4000, 3000, 40_000), { keep: false, width: 2000, height: 1500 });
});

test("base64 zgadza się z wzorcem dla każdej długości reszty", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 6, 4095, 4096, 12_287, 12_288, 12_289, 100_003]) {
    const data = new Uint8Array(length);
    for (let index = 0; index < length; index++) data[index] = (index * 131 + 7) & 255;
    assert.equal(base64(data), Buffer.from(data).toString("base64"), `długość ${length}`);
  }
});

test("dziwny tekst i dziwny plik nie zatrzymują czytania obrazów", () => {
  const cases: [string, string][] = [
    ["same początki obrazów", "![".repeat(150_000)],
    ["same początki adresów obrazów", `![a](${IMAGE_LINK}`.repeat(60_000)],
    ["sto tysięcy obrazów w jednym wierszu", `${mapa("a")} `.repeat(100_000)],
    ["sto tysięcy obrazów w osobnych wierszach", `${mapa("a")}\n`.repeat(100_000)],
    ["obraz po długim ciągu odstępów", `${" ".repeat(300_000)}${mapa()}${" ".repeat(300_000)}x`],
    ["bardzo długi opis", `![${"opis ".repeat(100_000)}](${IMAGE_LINK}${MAPA})`],
    ["bardzo długi adres", `![a](${IMAGE_LINK}${"a".repeat(400_000)})`],
    ["uwagi i obrazy na przemian", `%% a %% ${mapa("a")} `.repeat(50_000)],
  ];
  for (const [name, text] of cases) {
    const started = process.cpuUsage();
    const found = markupOf(text).images.length;
    imagesOf(text);
    readerText(text);
    blankAddresses(text);
    for (const line of text.split("\n", 3)) {
      splitImages(line);
      blankMarkup(line);
    }
    parseBlocks(text.slice(0, 200_000));
    const used = process.cpuUsage(started);
    const took = (used.user + used.system) / 1000;
    assert.ok(took < 20_000, `${name}: ${Math.round(took)} ms`);
    assert.ok(found >= 0);
  }
  assert.equal(markupOf(`${mapa("a")} `.repeat(100_000)).images.length, 100_000);
  assert.equal(flat(parseBlocks(`${mapa("a")} `.repeat(20_000))).length, 20_000);
  // Plik udający JPEG: sto tysięcy pustych odcinków przed ramką, potem ucięcie.
  const many = new Uint8Array(2 + 400_000);
  many.set([0xff, 0xd8]);
  for (let at = 2; at < many.length; at += 4) many.set([0xff, 0xe2, 0, 2], at);
  const fill = new Uint8Array(500_000).fill(0xff);
  fill.set([0xff, 0xd8]);
  const started = process.cpuUsage();
  assert.equal(imageInfo(many), null);
  assert.equal(imageInfo(fill), null);
  const big = new Uint8Array(6_000_000);
  for (let index = 0; index < big.length; index++) big[index] = index & 255;
  assert.equal(base64(big).length, 8_000_000);
  const used = process.cpuUsage(started);
  assert.ok((used.user + used.system) / 1000 < 20_000);
});

test("zdjęcie z importu dziennika jest takim samym obrazem jak wstawione w edytorze", () => {
  const imported = `![Zdjęcie](/api/blobs/${MAPA})`;
  assert.equal(linkedImage(`/api/blobs/${MAPA}`), MAPA);
  for (const wrong of [`/api/blobs/${MAPA.slice(1)}`, `/api/blobs/${MAPA}/`, `https://skryba.example/api/blobs/${MAPA}`, `api/blobs/${MAPA}`]) assert.equal(linkedImage(wrong), null, wrong);
  const text = `Port o świcie. ${imported}\n\nI jeszcze ${mapa("własne")}.`;
  assert.deepEqual(imagesOf(text).map((image) => [image.sha, image.alt]), [[MAPA, "Zdjęcie"], [MAPA, "własne"]]);
  // Wpis, który jest samym zdjęciem, trafia do pliku, a plik wie, który obraz wczytać.
  assert.equal(hasReaderText(imported), true);
  assert.deepEqual(bookImages({ chapters: [{ title: "Wpis", text: imported }] }), [MAPA]);
  assert.equal(countReaderWords(text), 5);
  // Wyszukiwarka nie bierze adresu za słowa, także gdy oba rodzaje stoją obok siebie na zmianę.
  const mixed = `${imported} ${mapa()} [tekst](skryba:tekst/x) ${imported} [strona](https://example.org/api)`;
  const clean = blankAddresses(mixed);
  assert.equal(clean.length, mixed.length);
  assert.equal(clean.includes("blobs"), false);
  assert.equal(clean.includes("skryba"), false);
  assert.equal(clean.includes("https://example.org/api"), true);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type BookCover, type BookSource, type Library, COVER_MIMES, DEFAULT_COMPILE, apply, emptyLibrary, epubCoverPath, epubFiles, validate } from "../src/index.ts";
import { all, parseXml, textOf } from "./ooxml.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-24T10:00:00.000Z"): AnyDraftEvent {
  return { id: `o${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const COVER: BookCover = { sha: "c0".repeat(32), mime: "image/jpeg", size: 48_211, name: "okladka.jpg", width: 1600, height: 2400 };
const OTHER: BookCover = { sha: "d1".repeat(32), mime: "image/png", size: 9_120, name: "druga.png", width: 900, height: 1200 };

const BOOK: BookSource = {
  title: 'Latarnia & "mgła" <szkic>',
  author: "Autor Pokazowy",
  dedication: "Tym, którzy czekają na brzegu",
  chapters: [{ part: "Część pierwsza", title: "", text: "" }, { title: "Mgła", text: "Mgła stała nad portem." }, { title: "Sygnał", text: "Sygnał szedł po wodzie." }],
};
const PLAIN = { ...DEFAULT_COMPILE, typography: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };
const REFUSED = "Okładka książki musi być obrazem JPEG albo PNG.";

test("okładkę książki zapisuje shelf.set: pole pominięte ją zostawia, null zdejmuje, a zmiana nazwy jej nie gubi", () => {
  let lib = fold([ev("shelf.set", { shelf: "Latarnia", kind: "book", author: "Autor Pokazowy", cover: COVER })]);
  assert.deepEqual(lib.shelves.Latarnia?.cover, COVER);

  // Zmiana innego pola nie rusza okładki; tak wyglądają też zdarzenia z kolejek starszych urządzeń.
  lib = fold([ev("shelf.set", { shelf: "Latarnia", description: "Powieść o latarniku." })], lib);
  assert.deepEqual(lib.shelves.Latarnia?.cover, COVER);
  assert.equal(lib.shelves.Latarnia?.description, "Powieść o latarniku.");

  // Nowa okładka zastępuje poprzednią w całości, razem z wymiarami.
  lib = fold([ev("shelf.set", { shelf: "Latarnia", cover: OTHER })], lib);
  assert.deepEqual(lib.shelves.Latarnia?.cover, OTHER);

  lib = fold([ev("shelf.renamed", { from: "Latarnia", to: "Latarnia morska" })], lib);
  assert.equal(lib.shelves.Latarnia, undefined);
  assert.deepEqual(lib.shelves["Latarnia morska"]?.cover, OTHER);
  assert.equal(lib.shelves["Latarnia morska"]?.author, "Autor Pokazowy");

  lib = fold([ev("shelf.set", { shelf: "Latarnia morska", cover: null })], lib);
  assert.equal("cover" in (lib.shelves["Latarnia morska"] ?? {}), false);
  // Zdjęcie okładki, której nie ma, niczego nie psuje.
  lib = fold([ev("shelf.set", { shelf: "Latarnia morska", cover: null })], lib);
  assert.equal(lib.shelves["Latarnia morska"]?.author, "Autor Pokazowy");
});

test("okładka musi być obrazem JPEG albo PNG z magazynu, z wymiarami: wszystko inne biblioteka odrzuca", () => {
  const lib = emptyLibrary();
  const set = (cover: unknown) => validate(lib, ev("shelf.set", { shelf: "Latarnia", kind: "book", cover: cover as BookCover }), true);
  assert.equal(set(COVER), null);
  assert.equal(set(OTHER), null);
  assert.equal(set(null), null);
  assert.deepEqual([...COVER_MIMES], ["image/jpeg", "image/png"]);
  // Plik, który nie jest obrazem albo którego nie pokaże każdy czytnik.
  for (const mime of ["application/pdf", "text/plain", "image/svg+xml", "image/webp", "image/gif", "audio/mp4", "", "IMAGE/JPEG"]) assert.equal(set({ ...COVER, mime }), REFUSED, mime);
  // Bez wymiarów albo z wymiarami, z których nie da się zrobić strony.
  const { width: _w, ...noWidth } = COVER;
  const { height: _h, ...noHeight } = COVER;
  assert.equal(set(noWidth), REFUSED);
  assert.equal(set(noHeight), REFUSED);
  for (const side of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 30_001, "1600", null]) {
    assert.equal(set({ ...COVER, width: side }), REFUSED, `szerokość ${String(side)}`);
    assert.equal(set({ ...COVER, height: side }), REFUSED, `wysokość ${String(side)}`);
  }
  assert.equal(set({ ...COVER, width: 1, height: 30_000 }), null);
  // Wskazanie pliku, którego magazyn nie mógł wydać.
  assert.equal(set({ ...COVER, sha: "okladka" }), REFUSED);
  assert.equal(set({ ...COVER, sha: "C0".repeat(32) }), REFUSED);
  assert.equal(set({ ...COVER, size: -1 }), REFUSED);
  assert.equal(set({ ...COVER, name: 7 }), REFUSED);
  for (const junk of ["okladka.jpg", 7, true, [], [COVER], {}]) assert.equal(set(junk), REFUSED, JSON.stringify(junk));
});

test("EPUB z okładką: obraz z własnością cover-image, strona okładki pierwsza w kolejności czytania i wpis dla starszych czytników", () => {
  const files = epubFiles(BOOK, PLAIN, { ...META, cover: COVER });
  const opf = parseXml(files["OEBPS/content.opf"] ?? "", "content.opf");
  const items = all(opf, "item");

  // Dokładnie jedna pozycja jest obrazem okładki i wskazuje plik, który dołoży pakujący.
  const images = items.filter((item) => (item.attrs.properties ?? "").split(" ").includes("cover-image"));
  assert.equal(images.length, 1);
  assert.equal(epubCoverPath(COVER), "OEBPS/cover.jpg");
  assert.deepEqual(images[0]?.attrs, { id: "cover-image", href: "cover.jpg", "media-type": "image/jpeg", properties: "cover-image" });
  // `epubFiles` oddaje sam tekst: obrazu tu nie ma.
  assert.equal("OEBPS/cover.jpg" in files, false);

  // Strona okładki: pierwsza w kolejności czytania, przed stroną tytułową, dedykacją i spisem treści.
  const spine = all(opf, "itemref").map((ref) => ref.attrs.idref);
  assert.deepEqual(spine.slice(0, 4), ["cover", "title", "dedication", "nav"]);
  const page = items.find((item) => item.attrs.id === "cover");
  // Dokument z grafiką SVG musi to zgłosić w spisie plików.
  assert.deepEqual(page?.attrs, { id: "cover", href: "cover.xhtml", "media-type": "application/xhtml+xml", properties: "svg" });

  // Czytniki sprzed EPUB 3 szukają okładki po wpisie `meta name="cover"`.
  const old = all(opf, "meta").filter((meta) => meta.attrs.name === "cover");
  assert.equal(old.length, 1);
  assert.equal(old[0]?.attrs.content, "cover-image");
  assert.ok(items.some((item) => item.attrs.id === old[0]?.attrs.content));

  // Każda pozycja spisu plików oprócz obrazu ma swój plik; identyfikatory się nie powtarzają.
  assert.equal(new Set(items.map((item) => item.attrs.id)).size, items.length);
  for (const item of items) if (item.attrs.id !== "cover-image") assert.ok(`OEBPS/${item.attrs.href}` in files, item.attrs.href);
  for (const id of spine) assert.ok(items.some((item) => item.attrs.id === id), id);

  // Sama strona: obraz w ramce o jego wymiarach, dopasowany w całości, z tytułem książki dla czytnika ekranu.
  const cover = parseXml(files["OEBPS/cover.xhtml"] ?? "", "cover.xhtml");
  const svg = all(cover, "svg")[0];
  assert.equal(svg?.attrs.viewBox, "0 0 1600 2400");
  assert.equal(svg?.attrs.preserveAspectRatio, "xMidYMid meet");
  assert.equal(svg?.attrs.xmlns, "http://www.w3.org/2000/svg");
  assert.equal(svg?.attrs["xmlns:xlink"], "http://www.w3.org/1999/xlink");
  const image = all(cover, "image");
  assert.equal(image.length, 1);
  assert.deepEqual(image[0]?.attrs, { width: "1600", height: "2400", "xlink:href": "cover.jpg" });
  assert.equal(textOf(all(svg as never, "title")[0] as never), 'Okładka: Latarnia & "mgła" <szkic>');
  assert.match(files["OEBPS/cover.xhtml"] ?? "", /<title>Okładka: Latarnia &amp; &quot;mgła&quot; &lt;szkic&gt;<\/title>/);
  assert.equal(all(cover, "body")[0]?.attrs["epub:type"], "cover");
  // Ramka jest blokiem na całą stronę: jako część wiersza zostawia pod sobą kilka pikseli i czytnik dokłada pustą kartkę.
  assert.match(textOf(all(cover, "style")[0] as never), /html, body \{ height: 100%; margin: 0; padding: 0; \} svg \{ display: block; \}/);
  assert.equal(svg?.attrs.width, "100%");
  assert.equal(svg?.attrs.height, "100%");
  // Spis treści wymienia rozdziały, nie okładkę.
  assert.doesNotMatch(files["OEBPS/nav.xhtml"] ?? "", /cover/);
});

test("EPUB bez okładki zostaje taki, jaki był, a okładka nie zależy od strony tytułowej ani spisu treści", () => {
  const without = epubFiles(BOOK, PLAIN, META);
  assert.deepEqual(without, epubFiles(BOOK, PLAIN, { ...META, cover: undefined }));
  assert.equal("OEBPS/cover.xhtml" in without, false);
  assert.doesNotMatch(without["OEBPS/content.opf"] ?? "", /cover/);

  // Z okładką przybywa strona i trzy wpisy; reszta plików jest co do znaku ta sama.
  const withCover = epubFiles(BOOK, PLAIN, { ...META, cover: COVER });
  for (const [path, content] of Object.entries(without)) if (path !== "OEBPS/content.opf") assert.equal(withCover[path], content, path);
  assert.deepEqual(Object.keys(withCover).filter((path) => !(path in without)), ["OEBPS/cover.xhtml"]);

  const bare = epubFiles({ ...BOOK, dedication: undefined }, { ...PLAIN, titlePage: false, toc: false }, { ...META, cover: COVER });
  const spine = all(parseXml(bare["OEBPS/content.opf"] ?? "", "content.opf"), "itemref").map((ref) => ref.attrs.idref);
  assert.equal(spine[0], "cover");
  assert.equal(spine.includes("title"), false);
  assert.equal(spine.includes("nav"), false);

  // Książka bez rozdziałów (nic nie wybrano) też ma okładkę na początku.
  const empty = epubFiles({ title: "Pusta", chapters: [] }, PLAIN, { ...META, cover: COVER });
  assert.equal(all(parseXml(empty["OEBPS/content.opf"] ?? "", "content.opf"), "itemref")[0]?.attrs.idref, "cover");
});

test("okładka PNG trafia pod własnym rozszerzeniem, a dziwne wymiary nie psują strony", () => {
  const files = epubFiles(BOOK, PLAIN, { ...META, cover: OTHER });
  assert.equal(epubCoverPath(OTHER), "OEBPS/cover.png");
  assert.match(files["OEBPS/content.opf"] ?? "", /<item id="cover-image" href="cover\.png" media-type="image\/png" properties="cover-image"\/>/);
  assert.match(files["OEBPS/cover.xhtml"] ?? "", /viewBox="0 0 900 1200"/);
  assert.match(files["OEBPS/cover.xhtml"] ?? "", /xlink:href="cover\.png"/);

  // Wymiary spoza rozsądku (biblioteka ich nie przyjmie, ale plik robi też skrypt i wersja pokazowa) dają ramkę, nie zepsuty XML.
  for (const [width, height] of [[0, 0], [Number.NaN, 12.4], [-3, Number.POSITIVE_INFINITY]] as const) {
    const odd = epubFiles(BOOK, PLAIN, { ...META, cover: { mime: "image/jpeg", width, height } });
    const svg = all(parseXml(odd["OEBPS/cover.xhtml"] ?? "", "cover.xhtml"), "svg")[0];
    assert.match(svg?.attrs.viewBox ?? "", /^0 0 [1-9]\d* [1-9]\d*$/);
  }
});

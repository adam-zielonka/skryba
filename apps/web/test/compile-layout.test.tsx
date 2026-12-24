import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { volumeOf } from "../src/views/Compile.tsx";
import { button, click, created, draft, fakeServer, host, launch, menu, openWork, page, shutdown, visit, wait } from "./harness.tsx";

// Testy prowadzą całą aplikację i rozpakowują złożone pliki: na zajętej maszynie potrzebują więcej niż domyślne 20 sekund.
vi.setConfig({ testTimeout: 60_000 });

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Przeglądarka zapisałaby plik na dysku autora; test sprawdza, co do niej trafiło.
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const BOOK = "Latarnia";
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const preview = (title = "Podgląd książki") => dialog().querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`)?.getAttribute("srcdoc") ?? "";

/** Przełącznik okna po jego napisie. */
function toggle(label: string): HTMLElement {
  const found = [...dialog().querySelectorAll("label")].find((el) => el.textContent?.trim() === label)?.querySelector<HTMLElement>('button[role="switch"]');
  if (!found) throw new Error(`Brak przełącznika „${label}”`);
  return found;
}

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Naciska przycisk pobierania i oddaje to, co trafiłoby na dysk autora. */
async function download(label: string): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  const before = saved.length;
  await click(button(label, dialog()));
  const file = saved[before];
  if (!file) throw new Error(`„${label}” niczego nie zapisało`);
  return { name: file.name, bytes: await bytesOf(file.data) };
}
const textOf = async (label: string) => strFromU8((await download(label)).bytes);
const unzipped = async (label: string) => Object.fromEntries(Object.entries(unzipSync((await download(label)).bytes)).map(([path, bytes]) => [path, strFromU8(bytes)]));

/** Każdy plik XML archiwum musi dać się przeczytać: jeden zły znak i Word albo czytnik nie otworzy książki. */
function expectWellFormed(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    if (!/\.(xml|xhtml|opf|rels)$/.test(path)) continue;
    const parsed = new DOMParser().parseFromString(content, "application/xml");
    expect(parsed.querySelector("parsererror")?.textContent ?? "", path).toBe("");
  }
}

function seedBook(server: ReturnType<typeof fakeServer>, extra: object = {}): void {
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book", author: "Autor Pokazowy", dedication: "Mojej siostrze", ...extra }),
    created("c1", "Mgła", "Mgła stała nad portem.", { shelf: BOOK }),
    created("c2", "Sygnał", "Sygnał szedł po wodzie daleko.", { shelf: BOOK }),
  );
}

async function openBook(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, `#/z/${BOOK}`);
  await click(button("Złóż książkę"));
}

test("numery stron: plik Worda dostaje stopkę z numerem, wydruk regułę strony, a przełącznik wyłącza jedno i drugie", async () => {
  const server = fakeServer();
  seedBook(server);
  await openBook(server);
  expect(toggle("Numery stron").getAttribute("aria-checked")).toBe("true");
  // Okno mówi wprost, od czego zależą numery w wydruku: tego aplikacja nie ustawi za przeglądarkę.
  expect(dialog().textContent).toContain("Numery stron mają plik Worda i wydruk: w wydruku stawiają je Chrome i Edge, a w innych przeglądarkach o nagłówku i stopce decyduje okno drukowania.");

  // Dokument, który idzie do druku i do pliku HTML: numer w polu marginesu, strony przed tekstem bez numeru.
  expect(preview()).toContain("@bottom-center { content: counter(page);");
  expect(preview()).toContain(".title-page, .dedication, .motto, .part { page: plain; }");
  expect(await textOf("HTML")).toBe(preview());

  const docx = await unzipped("Word (DOCX)");
  expectWellFormed(docx);
  expect(Object.keys(docx).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/footer1.xml", "word/styles.xml"]);
  expect(docx["word/footer1.xml"]).toContain('<w:instrText xml:space="preserve"> PAGE </w:instrText>');
  // Strona tytułowa i dedykacja kończą sekcję bez stopki; stopkę ma dopiero sekcja z tekstem.
  const body = docx["word/document.xml"] ?? "";
  expect(body).toMatch(/<w:pStyle w:val="Dedication"\/><w:sectPr><w:pgSz [^>]*\/><w:pgMar [^>]*\/><\/w:sectPr><\/w:pPr><w:r><w:t xml:space="preserve">Mojej siostrze<\/w:t><\/w:r><\/w:p><w:p><w:pPr><w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Rozdział 1\. Mgła</);
  expect(body.split("</w:sectPr>")).toHaveLength(3);
  expect(body.split("footerReference")).toHaveLength(2);
  expect(body).toMatch(/<w:sectPr><w:footerReference w:type="default" r:id="rId2"\/><w:pgSz [^>]*\/><w:pgMar [^>]*\/><\/w:sectPr><\/w:body>/);

  await click(toggle("Numery stron"));
  expect(toggle("Numery stron").getAttribute("aria-checked")).toBe("false");
  expect(preview()).not.toContain("counter(page)");
  expect(preview()).not.toContain("page: plain");
  // Bez numerów dokument i tak zamyka przeglądarce drogę do własnej stopki z „1/12”.
  expect(preview()).toContain('@page { @top-center { content: ""; } @bottom-center { content: ""; } }');
  const plain = await unzipped("Word (DOCX)");
  expectWellFormed(plain);
  expect(Object.keys(plain).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/styles.xml"]);
  expect(plain["word/document.xml"]).not.toContain("footerReference");
  expect(plain["word/document.xml"]).toContain("Mojej siostrze");

  // EPUB nie ma stron: ustawienie go nie dotyczy.
  const epub = await unzipped("EPUB");
  expectWellFormed(epub);
  expect(epub["OEBPS/style.css"]).not.toContain("@page");
  await wait(0);
});

test("pojedynczy tekst i dziennik też mają numery stron: od pierwszej strony, gdy nie ma strony tytułowej", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "Morze", "Morze było szare.", { shelf: "Sennik", date: "2024-05-12" }),
    created("d2", "Port", "W porcie cisza.", { shelf: "Sennik", date: "2024-05-13" }),
  );
  await openWork(server.backend, "d1");
  await menu(host.querySelector('header button[aria-label="Więcej działań"]'), "Pobierz jako plik");
  expect(toggle("Numery stron").getAttribute("aria-checked")).toBe("true");
  const single = await unzipped("Word (DOCX)");
  expectWellFormed(single);
  // Jedna sekcja, od razu ze stopką: nie ma stron przed tekstem.
  expect(single["word/document.xml"]).not.toContain("</w:sectPr></w:pPr>");
  expect(single["word/document.xml"]).toContain('<w:footerReference w:type="default" r:id="rId2"/>');
  expect(preview("Podgląd tekstu")).toContain("counter(page)");
  await click(button(/^(Close|Zamknij)$/, dialog()));

  await visit("#/z/Sennik");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  expect(toggle("Numery stron").getAttribute("aria-checked")).toBe("true");
  const journal = await unzipped("Word (DOCX)");
  expectWellFormed(journal);
  // Strona tytułowa dziennika jest sekcją bez stopki, wpisy mają numer.
  expect((journal["word/document.xml"] ?? "").split("</w:sectPr></w:pPr>")).toHaveLength(2);
  expect(journal["word/footer1.xml"]).toContain(" PAGE ");
  await click(toggle("Strona tytułowa"));
  expect((await unzipped("Word (DOCX)"))["word/document.xml"]).not.toContain("</w:sectPr></w:pPr>");
  await wait(0);
});

/** Zdanie o objętości pod przyciskami pobierania. */
const volume = () => /Objętość: ([^.]*)\./.exec(dialog().textContent ?? "")?.[1] ?? "";
/** Zmyślony tekst o zadanej liczbie znaków ze spacjami. */
const prose = (chars: number) => "Mgła stała nad portem i nikt nie wypływał. ".repeat(Math.ceil(chars / 43)).slice(0, chars - 1).concat(".");

test("maszynopis znormalizowany: osobny plik Worda z autorem, tytułem i numerem u góry, a okno podaje objętość wybranych rozdziałów", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book", author: "Autor Pokazowy", dedication: "Mojej siostrze" }),
    created("c1", "Mgła", prose(1800), { shelf: BOOK }),
    created("c2", "Sygnał", `${prose(1350)}\n\n${prose(1350)}`, { shelf: BOOK }),
  );
  await openBook(server);
  // Dwa rozdziały (1800 i 2700 znaków, końce wierszy się nie liczą) i dedykacja: dwie i pół strony.
  expect(volume()).toBe("4514 znaków ze spacjami, czyli 2,5 strony znormalizowanej");
  expect(dialog().textContent).toContain("Maszynopis to plik Worda w układzie, o który proszą wydawnictwa i konkursy: pismo maszynowe, podwójny odstęp, szerokie marginesy, każdy rozdział od nowej strony, a u góry strony autor, tytuł i numer.");

  const file = await download("Maszynopis (DOCX)");
  expect(file.name).toBe("latarnia-maszynopis.docx");
  const docx = Object.fromEntries(Object.entries(unzipSync(file.bytes)).map(([path, bytes]) => [path, strFromU8(bytes)]));
  expectWellFormed(docx);
  expect(Object.keys(docx).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/header1.xml", "word/styles.xml"]);
  expect(docx["word/header1.xml"]).toContain('<w:t xml:space="preserve">Autor Pokazowy / Latarnia</w:t></w:r><w:r><w:tab/></w:r>');
  expect(docx["word/header1.xml"]).toContain('<w:instrText xml:space="preserve"> PAGE </w:instrText>');
  expect(docx["word/styles.xml"]).toContain('<w:rFonts w:ascii="Courier New" w:eastAsia="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>');
  expect(docx["word/styles.xml"]).toContain('<w:spacing w:before="0" w:after="0" w:line="480" w:lineRule="exact"/>');
  expect(docx["word/document.xml"]).toContain('<w:pgMar w:top="1170" w:right="1222" w:bottom="1168" w:left="1984" w:header="567" w:footer="567" w:gutter="0"/><w:pgNumType w:start="1"/></w:sectPr></w:body>');
  // Zwykły plik Worda obok zostaje tym, czym był: szeryfowe pismo, stopka z numerem.
  const plain = await unzipped("Word (DOCX)");
  expect(plain["word/styles.xml"]).toContain('w:ascii="Georgia"');
  expect(Object.keys(plain)).toContain("word/footer1.xml");

  // Objętość i plik idą za wyborem rozdziałów; wyłączone numery stron maszynopisu nie dotyczą.
  await click(button(/^Rozdziały w pliku/, dialog()));
  await click(dialog().querySelector('ul [role="checkbox"][aria-label="Sygnał"]') as Element);
  expect(volume()).toBe("1814 znaków ze spacjami, czyli 1 strona znormalizowana");
  await click(toggle("Numery stron"));
  await click(toggle("Każdy rozdział od nowej strony"));
  const one = Object.fromEntries(Object.entries(unzipSync((await download("Maszynopis (DOCX)")).bytes)).map(([path, bytes]) => [path, strFromU8(bytes)]));
  expectWellFormed(one);
  expect(one["word/document.xml"]).toContain("Rozdział 1. Mgła");
  expect(one["word/document.xml"]).not.toContain("Sygnał");
  expect(one["word/header1.xml"]).toContain(" PAGE ");
  await wait(0);
});

test("objętość jednego tekstu w oknie pobierania zgadza się ze stopką edytora, a maszynopis nosi jego tytuł", async () => {
  const server = fakeServer();
  const long = 'Opowieść o tym, jak latarnik z Rozewia przez czterdzieści lat liczył "stopnie" & fale <i się nie pomylił>';
  server.seed(draft("shelf.set", { shelf: "Opowiadania", kind: "collection", author: "Autor Pokazowy" }), created("a", long, prose(3960), { shelf: "Opowiadania" }));
  await openWork(server.backend, "a");
  expect(page()).toContain("3960 znaków");
  expect(page()).toContain("2,2 strony");
  await menu(host.querySelector('header button[aria-label="Więcej działań"]'), "Pobierz jako plik");
  expect(volume()).toBe("3960 znaków ze spacjami, czyli 2,2 strony znormalizowanej");
  // Jeden tekst nie ma rozdziałów, więc okno nie obiecuje nowej strony dla każdego.
  expect(dialog().textContent).toContain("szerokie marginesy, a u góry strony autor, tytuł i numer.");

  const file = await download("Maszynopis (DOCX)");
  expect(file.name).toMatch(/^opowiesc-o-tym-jak-latarnik.*-maszynopis\.docx$/);
  const docx = Object.fromEntries(Object.entries(unzipSync(file.bytes)).map(([path, bytes]) => [path, strFromU8(bytes)]));
  expectWellFormed(docx);
  // Długi tytuł w nagłówku strony jest skrócony do jednego wiersza i zapisany bez znaków, które psują XML.
  const head = new DOMParser().parseFromString(docx["word/header1.xml"] ?? "", "application/xml").getElementsByTagName("w:t")[0]?.textContent ?? "";
  expect(head).toBe("Autor Pokazowy / Opowieść o tym, jak latarnik…");
  expect(head.length).toBeLessThanOrEqual(52);
  // Tekst pobrany sam nie ma strony tytułowej: nagłówek stoi od pierwszej strony.
  expect(docx["word/document.xml"]).not.toContain("</w:sectPr></w:pPr>");
  await wait(0);
});

test("książka bez autora: okno nie obiecuje go w nagłówku maszynopisu, a u góry strony stoi sam tytuł z numerem", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: BOOK, kind: "book" }), created("c1", "Mgła", "Mgła stała nad portem.", { shelf: BOOK }));
  await openBook(server);
  expect(dialog().textContent).toContain("każdy rozdział od nowej strony, a u góry strony tytuł i numer.");
  expect(dialog().textContent).not.toContain("autor, tytuł i numer");
  const docx = await unzipped("Maszynopis (DOCX)");
  expectWellFormed(docx);
  expect(docx["word/header1.xml"]).toContain('<w:t xml:space="preserve">Latarnia</w:t></w:r><w:r><w:tab/></w:r>');
  expect(docx["word/header1.xml"]).toContain(" PAGE ");
  await wait(0);
});

test("objętość odmienia znaki i strony po polsku: 1, 2–4, 5 i więcej, 22 oraz ułamek strony", () => {
  expect(volumeOf(0)).toBe("0 znaków ze spacjami");
  expect(volumeOf(1)).toBe("1 znak ze spacjami");
  expect(volumeOf(3)).toBe("3 znaki ze spacjami");
  // Mniej niż dziesiąta część strony: same znaki.
  expect(volumeOf(80)).toBe("80 znaków ze spacjami");
  expect(volumeOf(122)).toBe("122 znaki ze spacjami, czyli 0,1 strony znormalizowanej");
  expect(volumeOf(1800)).toBe("1800 znaków ze spacjami, czyli 1 strona znormalizowana");
  expect(volumeOf(2700)).toBe("2700 znaków ze spacjami, czyli 1,5 strony znormalizowanej");
  expect(volumeOf(3600)).toBe("3600 znaków ze spacjami, czyli 2 strony znormalizowane");
  expect(volumeOf(7200)).toBe("7200 znaków ze spacjami, czyli 4 strony znormalizowane");
  expect(volumeOf(9000)).toBe("9000 znaków ze spacjami, czyli 5 stron znormalizowanych");
  expect(volumeOf(21_600)).toBe("21\u00A0600 znaków ze spacjami, czyli 12 stron znormalizowanych");
  expect(volumeOf(39_600)).toBe("39\u00A0600 znaków ze spacjami, czyli 22 strony znormalizowane");
  expect(volumeOf(45_000)).toBe("45\u00A0000 znaków ze spacjami, czyli 25 stron znormalizowanych");
  // Polski zapis rozdziela cyfry dopiero od pięciu: „9000”, ale „21 600”.
  expect(volumeOf(18_000_000)).toBe("18\u00A0000\u00A0000 znaków ze spacjami, czyli 10\u00A0000 stron znormalizowanych");
  expect(volumeOf(1_800_000)).toBe("1\u00A0800\u00A0000 znaków ze spacjami, czyli 1000 stron znormalizowanych");
});

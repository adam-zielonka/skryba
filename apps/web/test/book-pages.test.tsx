import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BOOK_PAGE_LIMIT, bookPages, libraryFiles, parseManifest } from "@skryba/core";
import { button, click, created, draft, fakeServer, hasButton, host, launch, menu, page, settled, shutdown, type, until, visit, wait } from "./harness.tsx";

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
const alert = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const preview = () => dialog().querySelector<HTMLIFrameElement>('iframe[title="Podgląd książki"]')?.getAttribute("srcdoc") ?? "";
/** Pole po etykiecie, tak jak znajduje je autor. */
function field(label: string): HTMLInputElement | HTMLTextAreaElement {
  const found = [...dialog().querySelectorAll("label")].find((el) => el.textContent?.trim() === label);
  const control = found ? dialog().querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id="${found.htmlFor}"]`) : null;
  if (!control) throw new Error(`Brak pola „${label}”: ${[...dialog().querySelectorAll("label")].map((el) => el.textContent).join(" | ")}`);
  return control;
}
const section = () => button(/^Strony dodatkowe/, dialog());
const openSettings = () => menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Ustawienia zbioru");
const shelfSets = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "shelf.set").map((event) => event.payload as Record<string, unknown>);

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Naciska przycisk pobierania i oddaje to, co trafiłoby na dysk autora. */
async function download(label: string): Promise<Uint8Array<ArrayBuffer>> {
  const before = saved.length;
  await click(button(label, dialog()));
  const file = saved[before];
  if (!file) throw new Error(`„${label}” niczego nie zapisało`);
  return bytesOf(file.data);
}
const textOf = async (label: string) => strFromU8(await download(label));
const unzipped = async (label: string) => Object.fromEntries(Object.entries(unzipSync(await download(label))).map(([path, bytes]) => [path, strFromU8(bytes)]));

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
    draft("shelf.set", { shelf: BOOK, kind: "book", author: "Autor Pokazowy", ...extra }),
    created("c1", "Mgła", "Mgła stała nad portem.", { shelf: BOOK }),
    created("c2", "Sygnał", "Sygnał szedł po wodzie daleko.", { shelf: BOOK }),
  );
}

test("strony dodatkowe pisze się w ustawieniach książki: zapis niesie tylko zmienione, puste pole usuwa stronę", async () => {
  const server = fakeServer();
  seedBook(server);
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  // Sekcja jest zwinięta i mówi, że książka nie ma jeszcze żadnej strony.
  expect(section().textContent).toContain("brak");
  expect(dialog().querySelectorAll("textarea")).toHaveLength(1);
  await click(section());
  expect(field("Dedykacja").maxLength).toBe(BOOK_PAGE_LIMIT.dedication);
  expect(field("Źródło motta").maxLength).toBe(300);
  expect(field("Posłowie").maxLength).toBe(BOOK_PAGE_LIMIT.afterword);

  await type(field("Dedykacja"), "  Mojej siostrze  ");
  await type(field("Motto"), "Kto liczy fale, ten nie liczy dni.");
  await type(field("Źródło motta"), "Latarnik z Rozewia");
  expect(section().textContent).toContain("dedykacja, motto");
  await click(button("Zapisz", dialog()));
  await settled();
  // Jedna zmiana, ze stronami bez bieli na końcach i bez pól, których autor nie ruszył.
  expect(shelfSets(server)).toEqual([{ shelf: BOOK, kind: "book", description: "", author: "Autor Pokazowy", subtitle: "", goal: null, dedication: "Mojej siostrze", motto: "Kto liczy fale, ten nie liczy dni.", mottoSource: "Latarnik z Rozewia" }]);
  expect(bookPages(server.library().shelves[BOOK])).toEqual({ dedication: "Mojej siostrze", motto: "Kto liczy fale, ten nie liczy dni.", mottoSource: "Latarnik z Rozewia" });

  // Po ponownym otwarciu pola mają zapisaną treść; zapis bez zmian w stronach nie wysyła ich drugi raz.
  await openSettings();
  expect(section().textContent).toContain("dedykacja, motto");
  await click(section());
  expect(field("Dedykacja").value).toBe("Mojej siostrze");
  expect(field("Źródło motta").value).toBe("Latarnik z Rozewia");
  await type(field("Dedykacja"), "");
  await type(field("O autorze"), "Pisze o morzu.");
  await click(button("Zapisz", dialog()));
  await settled();
  expect(shelfSets(server)[1]).toEqual({ shelf: BOOK, kind: "book", description: "", author: "Autor Pokazowy", subtitle: "", goal: null, dedication: "", aboutAuthor: "Pisze o morzu." });
  expect(bookPages(server.library().shelves[BOOK])).toEqual({ motto: "Kto liczy fale, ten nie liczy dni.", mottoSource: "Latarnik z Rozewia", aboutAuthor: "Pisze o morzu." });

  await openSettings();
  await click(button("Zapisz", dialog()));
  await settled();
  expect(Object.keys(shelfSets(server)[2] ?? {})).toEqual(["shelf", "kind", "description", "author", "subtitle", "goal"]);
});

test("okno ustawień nie zamyka się z niezapisaną stroną bez pytania, a pole blisko granicy mówi, ile jeszcze zmieści", async () => {
  const server = fakeServer();
  seedBook(server, { dedication: "Rodzicom" });
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  // Bez zmian w stronach „Anuluj” zamyka od razu, jak dotąd.
  await click(button("Anuluj", dialog()));
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await openSettings();
  await click(section());
  await type(field("Posłowie"), "Ta książka powstała w zimie.");
  await type(field("Dedykacja"), "Rodzicom i siostrze");
  await click(button("Anuluj", dialog()));
  expect(alert()?.textContent).toContain("Porzucić niezapisane zmiany?");
  expect(alert()?.textContent).toContain("Niezapisane w tym oknie: dedykacja, posłowie.");
  await click(button("Wróć do ustawień", alert() as HTMLElement));
  expect(alert()).toBeNull();
  expect(field("Posłowie").value).toBe("Ta książka powstała w zimie.");

  // Przycisk zamknięcia okna pyta tak samo; „Porzuć” zamyka i niczego nie zapisuje.
  await click(button(/^(Close|Zamknij)$/, dialog()));
  expect(alert()?.textContent).toContain("dedykacja, posłowie");
  await click(button("Porzuć", alert() as HTMLElement));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(shelfSets(server)).toEqual([]);
  expect(bookPages(server.library().shelves[BOOK])).toEqual({ dedication: "Rodzicom" });

  // Samo źródło motta też jest zmianą, którą warto nazwać.
  await openSettings();
  await click(section());
  await type(field("Źródło motta"), "a".repeat(269));
  expect(dialog().textContent).not.toContain("To pole zmieści jeszcze");
  await type(field("Źródło motta"), "a".repeat(278));
  expect(dialog().textContent).toContain("To pole zmieści jeszcze 22 znaki.");
  await type(field("Źródło motta"), "a".repeat(299));
  expect(dialog().textContent).toContain("To pole zmieści jeszcze 1 znak.");
  await type(field("Źródło motta"), "a".repeat(295));
  expect(dialog().textContent).toContain("To pole zmieści jeszcze 5 znaków.");
  await type(field("Źródło motta"), "a".repeat(300));
  expect(dialog().textContent).toContain("To pole jest pełne: mieści 300 znaków.");
  await click(button("Anuluj", dialog()));
  expect(alert()?.textContent).toContain("Niezapisane w tym oknie: źródło motta.");
  await click(button("Porzuć", alert() as HTMLElement));
});

test("złożona książka ma strony dodatkowe w każdym pliku, także po zmianie nazwy i z tytułem pełnym znaków XML", async () => {
  const server = fakeServer();
  const title = 'Sól & "Piasek" <tom 1>';
  seedBook(server, {
    dedication: 'Tym, którzy mówili "nie" - i mieli rację',
    motto: "Wszystko <płynie> & wraca.",
    mottoSource: "Latarnik z Rozewia, *Dziennik wachtowy*",
    afterword: "Pisałam w domu i w pociągu.",
    aboutAuthor: "# O autorce\n\nMieszka nad morzem.",
  });
  await launch(server.backend, `#/z/${BOOK}`);
  // Zmiana nazwy książki zostawia jej strony: zapis ustawień wychodzi przed zmianą nazwy.
  await openSettings();
  await type(dialog().querySelector("#shelf-name"), title);
  await click(button("Zapisz", dialog()));
  await settled();
  expect(server.library().shelves[BOOK]).toBeUndefined();
  expect(bookPages(server.library().shelves[title])).toMatchObject({ afterword: "Pisałam w domu i w pociągu.", mottoSource: "Latarnik z Rozewia, *Dziennik wachtowy*" });
  await until(() => page().includes("Piasek"), "książka pod nową nazwą");

  await click(button("Złóż książkę"));
  // Strony dodatkowe nie są rozdziałami: licznik i lista wyboru ich nie liczą.
  expect(dialog().textContent).toContain("Podgląd · 2 rozdziały · 9 słów");
  const html = preview();
  expect(html).toContain('<section class="dedication"><p>Tym, którzy mówili „nie” – i\u00A0mieli rację</p></section>');
  expect(html).toContain('<section class="motto"><p>Wszystko &lt;płynie&gt; &amp; wraca.</p>\n<p class="motto-source">Latarnik z\u00A0Rozewia, <em>Dziennik wachtowy</em></p></section>');
  expect(html).toContain('<li class="toc-back"><a href="#s2">Posłowie</a></li><li class="toc-back"><a href="#s3">O\u00A0autorce</a></li>');
  // Nagłówek autorki zamiast domyślnego, złożony jak reszta: po „O” stoi twarda spacja.
  expect(html).toContain("<h2>O\u00A0autorce</h2>\n<p>Mieszka nad morzem.</p>");

  const markdown = await textOf("Markdown");
  expect(markdown).toContain("Autor Pokazowy\n\nTym, którzy mówili „nie” – i\u00A0mieli rację\n\n> Wszystko <płynie> & wraca.\n>\n> Latarnik z\u00A0Rozewia, *Dziennik wachtowy*\n\n## Rozdział 1. Mgła");
  expect(markdown).toContain("## Posłowie\n\nPisałam w\u00A0domu i\u00A0w\u00A0pociągu.\n\n## O\u00A0autorce\n\nMieszka nad morzem.\n");

  const epub = await unzipped("EPUB");
  expectWellFormed(epub);
  expect([...(epub["OEBPS/content.opf"] ?? "").matchAll(/<itemref idref="([^"]+)"\/>/g)].map((m) => m[1])).toEqual(["title", "dedication", "motto", "nav", "s001", "s002", "s003", "s004"]);
  expect(epub["OEBPS/content.opf"]).toContain("<dc:title>Sól &amp; „Piasek” &lt;tom 1&gt;</dc:title>");
  expect(epub["OEBPS/motto.xhtml"]).toContain("Wszystko &lt;płynie&gt; &amp; wraca.");
  expect(epub["OEBPS/nav.xhtml"]).toContain('<a href="s004.xhtml">O\u00A0autorce</a>');

  const docx = await unzipped("Word (DOCX)");
  expectWellFormed(docx);
  expect(docx["word/document.xml"]).toContain('<w:pStyle w:val="Dedication"/></w:pPr><w:r><w:t xml:space="preserve">Tym, którzy mówili „nie” – i\u00A0mieli rację</w:t>');
  expect(docx["word/document.xml"]).toContain("Wszystko &lt;płynie&gt; &amp; wraca.");
  expect(docx["word/document.xml"]).toContain(">O\u00A0autorce<");

  // Bez polskiej typografii strony zostają tak, jak je autor zapisał.
  const typography = [...dialog().querySelectorAll("label")].find((label) => label.textContent?.trim() === "Polska typografia")?.querySelector('button[role="switch"]');
  await click(typography as Element);
  expect(preview()).toContain('<section class="dedication"><p>Tym, którzy mówili &quot;nie&quot; - i mieli rację</p></section>');
  await wait(0);
});

test("dziennik i teczka nie mają stron dodatkowych: ani w ustawieniach, ani w złożonym pliku", async () => {
  const server = fakeServer();
  // Zbiór był kiedyś książką i ma po niej dedykację; jako dziennik jej nie składa.
  server.seed(
    draft("shelf.set", { shelf: "Sennik", kind: "journal", dedication: "Rodzicom", afterword: "Koniec." }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12" }),
    created("d2", "Las", "Las był cichy.", { shelf: "Sennik", date: "2024-05-13" }),
  );
  await launch(server.backend, "#/z/Sennik");
  await openSettings();
  expect(hasButton(/^Strony dodatkowe/, dialog())).toBe(false);
  await click(button("Anuluj", dialog()));
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  const html = dialog().querySelector<HTMLIFrameElement>('iframe[title="Podgląd dziennika"]')?.getAttribute("srcdoc") ?? "";
  expect(html).toContain("Śniło mi się morze.");
  expect(html).not.toMatch(/Rodzicom|Koniec\.|class="dedication"|Posłowie/);
  // Strony zostają przy zbiorze: gdy znów stanie się książką, wrócą.
  expect(bookPages(server.library().shelves.Sennik)).toEqual({ dedication: "Rodzicom", afterword: "Koniec." });
  await visit("#/");
  await wait(0);
});

test("kopia biblioteki niesie strony dodatkowe w spisie, a wczytany spis oddaje je przycięte do granicy", () => {
  const server = fakeServer();
  seedBook(server, { dedication: "Rodzicom", motto: "Wszystko płynie.", mottoSource: "Heraklit", afterword: "Koniec.", aboutAuthor: "Pisze o morzu." });
  const { manifest } = libraryFiles(server.library(), { exportedAt: "2026-12-24T10:00:00.000Z" });
  const listed = manifest.shelves.find((shelf) => shelf.name === BOOK);
  expect(bookPages(listed)).toEqual({ dedication: "Rodzicom", motto: "Wszystko płynie.", mottoSource: "Heraklit", afterword: "Koniec.", aboutAuthor: "Pisze o morzu." });
  const read = parseManifest(JSON.stringify(manifest));
  expect(bookPages(read?.shelves.find((shelf) => shelf.name === BOOK))).toEqual(bookPages(listed));
  // Spis poprawiony ręcznie: strona ponad granicę jest przycinana, a nie odrzucana razem z ustawieniami zbioru.
  const edited = parseManifest(JSON.stringify({ ...manifest, shelves: [{ ...listed, mottoSource: "a".repeat(400), dedication: 7, motto: "   " }] }));
  expect(bookPages(edited?.shelves[0])).toEqual({ mottoSource: "a".repeat(300), afterword: "Koniec.", aboutAuthor: "Pisze o morzu." });
});

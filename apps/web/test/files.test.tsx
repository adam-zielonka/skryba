import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, type Library, MANIFEST_NAME, apply, castOf, emptyLibrary, entryOf, libraryFiles, manuscript, parseManifest, shelfViews, timelineView, validate } from "@skryba/core";
import { ImportRun, libraryArchive, readFiles, reviewItems, zip } from "../src/lib/files.ts";
import { button, choose, click, created, draft, fakeServer, hasButton, launch, menu, page, settled, shutdown, sync, type, until, visit } from "./harness.tsx";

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

const file = (name: string, content: BlobPart, lastModified = Date.UTC(2026, 0, 15, 12)) => new File([content], name, { lastModified });
const md = (name: string, content: string, lastModified?: number) => file(name, content, lastModified);

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Biblioteka złożona ze zdarzeń, jak na serwerze. */
function libraryOf(events: AnyDraftEvent[]): Library {
  return events.reduce((lib, event) => {
    expect(validate(lib, event, false)).toBeNull();
    return apply(lib, event);
  }, emptyLibrary());
}

/** Autor wybiera pliki w otwartym oknie „Wgraj pliki”. */
const give = (files: File[]) =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-files"]');
    if (!input) throw new Error("Brak pola wyboru plików");
    Object.defineProperty(input, "files", { configurable: true, value: files });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

const summary = () => document.querySelector('[data-testid="import-summary"]')?.textContent ?? "";
const result = () => document.querySelector('[data-testid="import-result"]')?.textContent ?? "";
const reviewed = () => until(() => summary() !== "", "lista przeczytanych plików");
const finished = () => until(() => result() !== "", "koniec wgrywania", 20_000);
/** Okno na wierzchu: ustawienia też są oknem, a „Wgraj pliki” otwiera się nad nimi. */
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;

const DOCX = zip({
  "word/document.xml":
    '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Latarnia w porcie</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Światło gasło </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>powoli</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p></w:body></w:document>',
});

test("czytanie plików: nagłówek Markdownu, stare kodowania, Word, śmieci systemu i pliki nie do przeczytania", async () => {
  const windows = new Uint8Array([0x5a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x20, 0x67, 0xea, 0x9c, 0x6c, 0xb9, 0x20, 0x6a, 0x61, 0x9f, 0xf1, 0x2e]);
  const iso = new Uint8Array([0x5a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x20, 0x67, 0xea, 0xb6, 0x6c, 0xb1, 0x20, 0x6a, 0x61, 0xbc, 0xf1, 0x2e]);
  const wide = new Uint8Array([0xff, 0xfe, ...[..."Gęś."].flatMap((char) => [char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8])]);
  const batch = await readFiles(
    [
    md("10 Dziesiąty.md", "Dziesiąty."),
    md("2 Drugi.md", "---\ntitle: Drugi rozdział\ntags: [morze, noc]\nstatus: szkic\n---\n\nTreść drugiego."),
    file("windows.txt", windows),
    file("iso.txt", iso),
    file("szeroki.txt", wide),
    file("Opowiadanie.docx", DOCX),
    file("zdjęcie.jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    file("binarny.txt", new Uint8Array([0x50, 0x00, 0x4b, 0x00])),
    md("pusty.md", "# Sam tytuł\n"),
    md(".DS_Store", "śmieć"),
    md("zepsuty.zip", "to nie jest archiwum"),
    md("słowo.txt", "empty"),
    ],
    emptyLibrary(),
  );
  expect(batch.overflow).toBe(0);
  expect(batch.rows.map((item) => [item.name, item.problem ?? item.parsed?.text])).toEqual([
    ["2 Drugi.md", "Treść drugiego."],
    ["10 Dziesiąty.md", "Dziesiąty."],
    ["binarny.txt", "unreadable"],
    ["iso.txt", "Zażółć gęślą jaźń."],
    ["Opowiadanie.docx", "Światło gasło **powoli**."],
    ["pusty.md", "empty"],
    ["słowo.txt", "empty"],
    ["szeroki.txt", "Gęś."],
    ["windows.txt", "Zażółć gęślą jaźń."],
    ["zdjęcie.jpg", "unreadable"],
    ["zepsuty.zip", "unreadable"],
  ]);
  const second = batch.rows[0]?.parsed;
  expect([second?.title, second?.tags, second?.status]).toEqual(["Drugi rozdział", ["morze", "noc"], "draft"]);
  expect(batch.rows[4]?.parsed?.title).toBe("Latarnia w porcie");
  // Plik, którego jedyną treścią jest słowo „empty”, to zwykły tekst, a nie pusty plik.
  expect(batch.rows[6]).toMatchObject({ name: "słowo.txt", parsed: { text: "empty" } });
  expect(batch.rows[6]?.problem).toBeUndefined();
  expect(batch.rows[5]?.problem).toBe("empty");
  expect(batch.rows[0]?.modified).toBe("2026-01-15");
  // O starszym kodowaniu autor dowiaduje się przy pliku; zwykły plik w UTF-8 nie ma żadnej uwagi.
  expect(batch.rows.map((row) => [row.name, row.decoded ?? null]).filter(([, note]) => note)).toEqual([
    ["iso.txt", { legacy: "iso-8859-2" }],
    ["windows.txt", { legacy: "windows-1250" }],
  ]);
});

test("plik w UTF-8 z kilkoma zepsutymi bajtami zostaje plikiem w UTF-8, a kropki w nazwie nie robią z niego pliku ukrytego", async () => {
  const good = new TextEncoder().encode("Zażółć gęślą jaźń. Dalej też po polsku: źdźbło, żółw, łąka.");
  // Jeden bajt, który nie pasuje do żadnego znaku (plik sklejony z dwóch albo ucięty w pół litery).
  const broken = new Uint8Array([...good.slice(0, 20), 0xb3, ...good.slice(20)]);
  const batch = await readFiles([file("...i cisza.md", "Potem była cisza."), file(".notatki.md", "Notatki z kropką."), file("._zasób.md", "x"), file(".gitignore", "x"), file("zepsuty.txt", broken)], emptyLibrary());
  expect(batch.rows.map((row) => [row.name, row.parsed?.title, row.state])).toEqual([
    ["...i cisza.md", "...i cisza", "new"],
    [".notatki.md", ".notatki", "new"],
    ["zepsuty.txt", "zepsuty", "new"],
  ]);
  expect(batch.rows[2]?.decoded).toEqual({ damaged: 1 });
  expect(batch.rows[2]?.parsed?.text).toContain("\uFFFD");
  expect(batch.rows[2]?.parsed?.text.replace("\uFFFD", "")).toBe("Zażółć gęślą jaźń. Dalej też po polsku: źdźbło, żółw, łąka.");
});

test("archiwum: katalogi stają się zbiorami, opakowanie jest pomijane, a spis podaje nazwy zbiorów", async () => {
  // Folder z folderami spakowany w całości: nazwa opakowania nie jest zbiorem.
  const wrapped = await readFiles([file("teksty.zip", zip({ "Moje teksty/Sennik/2024-05-12 Morze.md": "Śniło mi się morze.", "Moje teksty/Opowiadania/Latarnik.md": "Latarnik liczył fale.", "Moje teksty/luzem.txt": "Luzem.", "__MACOSX/Moje teksty/._luzem.txt": "x", "Moje teksty/okładka.png": "x" }))], emptyLibrary());
  expect(wrapped.rows.map((item) => [item.name, item.folder ?? null, item.problem ?? null])).toEqual([
    ["luzem.txt", null, null],
    ["okładka.png", null, "unreadable"],
    ["Opowiadania/Latarnik.md", "Opowiadania", null],
    ["Sennik/2024-05-12 Morze.md", "Sennik", null],
  ]);
  expect(wrapped.rows[3]?.parsed).toMatchObject({ title: "Morze", date: "2024-05-12" });
  expect(wrapped.rows[0]?.modified).toBeUndefined();

  // Jeden katalog z samymi plikami to najpewniej zbiór, a nie opakowanie.
  const single = await readFiles([file("sennik.zip", zip({ "Sennik/a.md": "A.", "Sennik/b.md": "B." }))], emptyLibrary());
  expect(single.rows.map((item) => [item.name, item.folder])).toEqual([
    ["Sennik/a.md", "Sennik"],
    ["Sennik/b.md", "Sennik"],
  ]);

  // Archiwum ze Skryby: zbiór ma w nazwie znak, którego katalog mieć nie może, więc nazwę podaje spis.
  const lib = libraryOf([
    draft("shelf.set", { shelf: "Co? Gdzie?", kind: "journal", color: "sea" }),
    created("a", "Wpis", "Treść wpisu.", { shelf: "Co? Gdzie?", date: "2024-05-12" }),
    draft("capture.added", { captureId: "c", kind: "text", text: "Zapisek z drogi.", blobs: [] }),
  ]);
  const { files } = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" });
  const archive = await readFiles([file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [`kopia/${entry.path}`, entry.content]))))], emptyLibrary());
  expect(archive.manifest?.shelves).toEqual([{ name: "Co? Gdzie?", folder: "Co Gdzie", kind: "journal", works: 1, color: "sea" }]);
  expect(archive.rows.map((item) => [item.name, item.folder, item.parsed?.shelf, item.parsed?.capture ?? false])).toEqual([
    ["Co Gdzie/2024-05-12 Wpis.md", "Co Gdzie", "Co? Gdzie?", false],
    ["Zebrane/2026-12-23 Zapisek z drogi.md".replace("2026-12-23", lib.captures.c?.at.slice(0, 10) ?? ""), "Zebrane", undefined, true],
  ]);
});

test("ocena plików: nowe, już obecne, powtórzone i inna wersja tekstu z tej samej biblioteki", () => {
  const lib = libraryOf([
    created("a", "Mgła", "Rano była mgła.\r\nPotem słońce."),
    created("b", "Kosz", "Wyrzucony tekst."),
    draft("work.trashed", { workId: "b" }),
    draft("capture.added", { captureId: "c", kind: "text", text: "Czekający zapisek.", blobs: [] }),
  ]);
  const text = (title: string, body: string, extra: object = {}) => ({ name: `${title}.md`, parsed: { title, text: body, date: null, tags: [], ...extra } });
  const rows = reviewItems(
    [
      text("Nowy", "Zupełnie nowa treść."),
      text("Ta sama mgła", "Rano była mgła.\nPotem słońce.\n"),
      text("Nowy drugi raz", "  Zupełnie nowa treść.  "),
      text("Mgła po zmianach", "Rano była mgła. Potem deszcz.", { id: "a" }),
      text("Mgła bez zmian", "Rano była mgła.\nPotem słońce.", { id: "a" }),
      text("Z kosza", "Wyrzucony tekst.", { id: "b" }),
      text("Zapisek", "Czekający zapisek.", { capture: true }),
      text("Tekst jak zapisek", "Czekający zapisek."),
      { name: "obraz.png", problem: "unreadable" as const },
      text("Pusty rozdział", "", { id: "z" }),
      text("Drugi pusty rozdział", "", { id: "y" }),
    ],
    lib,
  );
  expect(rows.map((row) => [row.name, row.state, row.match?.id ?? row.twin ?? null])).toEqual([
    ["Nowy.md", "new", null],
    ["Ta sama mgła.md", "present", "a"],
    ["Nowy drugi raz.md", "repeated", "Nowy.md"],
    ["Mgła po zmianach.md", "revision", "a"],
    ["Mgła bez zmian.md", "present", "a"],
    // Tekst z kosza nie blokuje pliku: autor mógł go wyrzucić właśnie po to, żeby wgrać od nowa.
    ["Z kosza.md", "new", null],
    ["Zapisek.md", "present", null],
    ["Tekst jak zapisek.md", "new", null],
    ["obraz.png", "unreadable", null],
    ["Pusty rozdział.md", "new", null],
    ["Drugi pusty rozdział.md", "new", null],
  ]);
});

/** Biblioteka z książką, dziennikiem, tekstem w zbiorze bez ustawień i zapiskiem. */
function seedLibrary(server: ReturnType<typeof fakeServer>): void {
  server.seed(
    draft("shelf.set", { shelf: "Latarnia", kind: "book", author: "Autor Pokazowy", subtitle: "Powieść", description: "Rzecz o świetle.", goal: { words: 60000, deadline: "2027-06-30" } }),
    created("w1", "Mgła", "Rano była mgła.", { shelf: "Latarnia", status: "draft" }, "2026-03-01T10:00:00.000Z"),
    created("w2", "Sztorm", "Wiało od północy.", { shelf: "Latarnia" }, "2026-03-01T11:00:00.000Z"),
    created("w3", "Cisza", "", { shelf: "Latarnia" }, "2026-03-01T12:00:00.000Z"),
    created("n1", "Postacie", "Latarnik, jego córka.", { shelf: "Latarnia", role: "note" }, "2026-03-01T13:00:00.000Z"),
    draft("work.updated", { workId: "w1", tags: ["morze", "świt"], synopsis: "Bohater budzi się we mgle." }),
    draft("work.updated", { workId: "w3", synopsis: "Po sztormie nikt nie mówi." }),
    // Kolejność z konspektu jest inna niż kolejność powstawania i niż kolejność nazw plików.
    draft("shelf.set", { shelf: "Latarnia", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "w2" }, { work: "w3" }, { part: "Część druga", id: "p2" }, { work: "w1" }] }),
    draft("shelf.set", { shelf: "Sennik", kind: "journal", color: "sea" }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12", time: "06:40", place: "Gdynia, molo" }, "2026-03-02T10:00:00.000Z"),
    created("d2", "", "Wpis bez tytułu.", { shelf: "Sennik", date: "2024-05-13" }, "2026-03-02T11:00:00.000Z"),
    created("o1", "Latarnik", "Latarnik liczył fale.", { shelf: "Opowiadania", status: "done" }, "2026-03-03T10:00:00.000Z"),
    draft("capture.added", { captureId: "c1", kind: "text", text: "Pomysł: latarnik, który boi się ciemności.", blobs: [] }),
  );
}

/** To, co w bibliotece widzi autor, bez identyfikatorów i chwil powstania: te po wgraniu są nowe. */
function portrait(lib: Library) {
  const text = (id: string) => {
    const work = lib.works[id];
    return work ? { title: work.title, text: work.text, date: work.date, time: work.time, place: work.place, tags: work.tags, status: work.status, role: work.role, synopsis: work.synopsis } : null;
  };
  return {
    shelves: shelfViews(lib).map((shelf) => ({
      name: shelf.name,
      kind: shelf.kind,
      settings: { description: shelf.meta?.description, color: shelf.meta?.color, author: shelf.meta?.author, subtitle: shelf.meta?.subtitle, goal: shelf.meta?.goal },
      outline: shelf.kind === "book" ? manuscript(lib, shelf.name).items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title)) : null,
      works: shelf.works
        .map((work) => text(work.id))
        .sort((a, b) => `${a?.title}${a?.text}`.localeCompare(`${b?.title}${b?.text}`)),
    })),
    captures: Object.values(lib.captures)
      .filter((capture) => capture.status !== "filed" && capture.status !== "discarded")
      .map((capture) => capture.text),
  };
}

test("kopia biblioteki wgrana do pustej biblioteki odtwarza zbiory, konspekt książki, szczegóły tekstów i zapiski", async () => {
  const first = fakeServer();
  seedLibrary(first);
  await launch(first.backend, "#/ustawienia/biblioteka");
  await click(button("Pobierz"));
  expect(saved).toHaveLength(1);
  expect(saved[0]?.name).toMatch(/^skryba-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(page()).toContain("Kopia biblioteki: 7 tekstów i 1 zapisek");
  const archive = await bytesOf(saved[0]?.data as Blob);
  const names = Object.keys(unzipSync(archive)).sort();
  expect(names).toEqual(["Latarnia/Cisza.md", "Latarnia/Mgła.md", "Latarnia/Postacie.md", "Latarnia/Sztorm.md", "Opowiadania/Latarnik.md", "Sennik/2024-05-12 Morze.md", "Sennik/2024-05-13.md", expect.stringMatching(/^Zebrane\//), MANIFEST_NAME].sort());
  expect(parseManifest(strFromU8(unzipSync(archive)[MANIFEST_NAME] as Uint8Array))?.version).toBe("0.0.0");
  const before = portrait(first.library());
  await shutdown();

  disk.clear();
  const second = fakeServer();
  await launch(second.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([file("skryba-kopia.zip", archive)]);
  await reviewed();
  expect(summary()).toContain("8 plików: 8 do wgrania.");
  // Archiwum samo mówi, dokąd idzie każdy plik.
  expect(dialog().textContent).toContain("Tak jak w plikach");
  expect(dialog().textContent).toContain("zapisek → Zebrane");
  expect(dialog().textContent).toContain("→ Latarnia");
  await click(button("Wgraj 8 plików"));
  await finished();
  expect(result()).toBe("Wgrano: 7 nowych tekstów, 1 zapisek w Zebranych.");
  await settled();

  expect(portrait(second.library())).toEqual(before);
  expect(portrait(sync.getState().library)).toEqual(before);
  // Tekst z pliku pamięta, skąd przyszedł, a statystyki widzą go jako import.
  const imported = Object.values(second.library().works).find((work) => work.title === "Mgła");
  expect(imported?.source).toBe("plik: Latarnia/Mgła.md");
  expect(second.log.filter((event) => event.type === "work.created").every((event) => event.payload.origin === "import")).toBe(true);
  // Nowe identyfikatory: kopia wgrana do biblioteki, która ma już te teksty, niczego by nie nadpisała.
  expect(Object.keys(second.library().works).some((id) => id in first.library().works)).toBe(false);

  // Ta sama kopia wgrana drugi raz niczego nie dubluje.
  await click(button("Zamknij", dialog()));
  await click(button("Wgraj pliki"));
  await give([file("skryba-kopia.zip", archive)]);
  await reviewed();
  expect(summary()).toContain("8 plików: 0 do wgrania, 8 pominiętych.");
  expect(dialog().textContent).toContain("już jest w bibliotece: „Mgła” (Latarnia)");
  expect(dialog().textContent).toContain("taki zapisek już czeka w Zebranych");
  expect(button("Wgraj", dialog()).disabled).toBe(true);
});

test("plik ze Skryby z inną treścią niż tekst w bibliotece wchodzi tylko na życzenie i jako nowa wersja", async () => {
  const server = fakeServer();
  seedLibrary(server);
  await launch(server.backend, "#/ustawienia/biblioteka");
  const { files } = libraryFiles(server.library(), { exportedAt: "2026-12-23T12:00:00.000Z" });
  const edited = Object.fromEntries(files.map((entry) => [entry.path, entry.path === "Latarnia/Mgła.md" ? entry.content.replace("Rano była mgła.", "Rano była mgła, gęsta jak mleko.") : entry.content]));
  await click(button("Wgraj pliki"));
  await give([file("poprawione.zip", zip(edited)), md("Nowe opowiadanie.md", "Zupełnie nowy tekst.")]);
  await reviewed();
  expect(summary()).toContain("9 plików: 1 do wgrania, 1 ze zmienioną treścią, 7 pominiętych.");
  expect(dialog().textContent).toContain("nowa wersja tekstu „Mgła” (Latarnia)");
  // Zmieniony plik nie jest zaznaczony: bez decyzji autora wchodzi tylko to, co nowe.
  expect(hasButton("Wgraj 1 plik", dialog())).toBe(true);
  const changed = dialog().querySelector('section[aria-label="Pliki ze zmienioną treścią"] [role="checkbox"][aria-label="Mgła"]');
  await click(changed as Element);
  await click(button("Wgraj 2 pliki"));
  await finished();
  expect(result()).toBe("Wgrano: 1 nowy tekst, 1 nowa wersja.");
  await settled();
  expect(server.history("w1")).toEqual([
    { origin: "editor", note: undefined, base: null, text: "Rano była mgła." },
    { origin: "import", note: "plik: Latarnia/Mgła.md", base: "r-w1", text: "Rano była mgła, gęsta jak mleko." },
  ]);
  // Plik bez zbioru w nagłówku i bez katalogu trafia do zbioru o nazwie, pod którą widać go też w kopii.
  const loose = Object.values(server.library().works).find((work) => work.title === "Nowe opowiadanie");
  expect(loose?.shelf).toBe("Bez zbioru");
  expect(Object.keys(server.library().works)).toHaveLength(8);
});

test("pliki wgrane do dziennika z menu zbioru: data z nazwy albo z pliku, kolejność jak w nazwach", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Sennik", kind: "journal" }), created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12" }));
  await launch(server.backend, "#/z/Sennik");
  await menu(document.querySelector('main button[aria-label="Więcej działań"]'), "Wgraj pliki");
  const noon = new Date(2025, 2, 9, 12).getTime();
  await give([
    md("10 Dziesiąty sen.md", "Dziesiąty.", noon),
    md("2 Drugi sen.md", "Drugi.", noon),
    md("2023-11-02 Listopad.txt", "Padało całą noc.", noon),
    md("Morze jeszcze raz.md", "Śniło mi się morze."),
  ]);
  await reviewed();
  expect(summary()).toContain("4 pliki: 3 do wgrania, 1 pominięty.");
  // Okno otwarte ze zbioru proponuje ten zbiór, a wpisom bez daty datę pliku.
  expect(document.querySelector("#import-where")?.textContent).toContain("Sennik");
  expect(dialog().textContent).toContain("Wpisom bez daty nadaj datę pliku");
  expect(dialog().textContent).toContain("2025-03-09 (data pliku)");
  await click(button("Wgraj 3 pliki"));
  await finished();
  await settled();
  const entries = Object.values(server.library().works)
    .filter((work) => work.id !== "d1")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  expect(entries.map((work) => [work.title, work.date, work.shelf])).toEqual([
    ["2 Drugi sen", "2025-03-09", "Sennik"],
    ["10 Dziesiąty sen", "2025-03-09", "Sennik"],
    ["Listopad", "2023-11-02", "Sennik"],
  ]);
  // Każdy tekst powstał w innej chwili, więc kolejność plików nie zależy od losowych identyfikatorów.
  expect(new Set(entries.map((work) => work.createdAt)).size).toBe(3);
  await click(button("Otwórz zbiór"));
  expect(location.hash).toBe("#/z/Sennik");
});

test("dokument Worda z przypisami, obrazem i tabelą: lista mówi przed wgraniem, czego w tekście nie będzie", async () => {
  const note = '<w:r><w:footnoteReference w:id="2"/></w:r>';
  const rich = zip({
    "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>Zdanie z przypisem</w:t></w:r>${note}<w:r><w:t>.</w:t></w:r>${note}</w:p><w:p><w:r><w:drawing><pic:pic><pic:blipFill/></pic:pic></w:drawing></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>komórka</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`,
  });
  const batch = await readFiles([file("Esej.docx", rich), file("Opowiadanie.docx", DOCX)], emptyLibrary());
  expect(batch.rows.map((item) => [item.name, item.lost ?? null])).toEqual([
    ["Esej.docx", { notes: 2, images: 1, tables: 1, gaps: 0 }],
    ["Opowiadanie.docx", null],
  ]);

  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Eseje", kind: "collection" }), created("e1", "Pierwszy", "Pierwszy esej.", { shelf: "Eseje" }));
  await launch(server.backend, "#/z/Eseje");
  await menu(document.querySelector('main button[aria-label="Więcej działań"]'), "Wgraj pliki");
  await give([file("Esej.docx", rich), file("Opowiadanie.docx", DOCX)]);
  await reviewed();
  const rows = [...dialog().querySelectorAll('section[aria-label="Nowe teksty"] li')].map((row) => row.textContent ?? "");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("Z Worda bez 2 przypisów i 1 obrazu; tabela wejdzie jako zwykłe akapity.");
  expect(rows[1]).not.toContain("Z Worda");
  await click(button("Wgraj 2 pliki"));
  await finished();
  await settled();
  const essay = Object.values(server.library().works).find((work) => work.title === "Esej");
  expect(essay?.text).toBe("Zdanie z przypisem.\n\nkomórka");
});

test("wpisy bez daty zostają bez niej, gdy autor wyłączy datę pliku, a nowy zbiór powstaje z wybranym rodzajem", async () => {
  const server = fakeServer();
  server.seed(created("o1", "Latarnik", "Latarnik liczył fale."));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([md("Sen pierwszy.md", "Pierwszy.", new Date(2025, 2, 9, 12).getTime()), md("Notatki.md", "---\nrole: notatka\n---\nPostacie.")]);
  await reviewed();
  // Luźne pliki nie mówią, dokąd idą: autor musi wybrać zbiór.
  expect(button("Wgraj 2 pliki", dialog()).disabled).toBe(true);
  await choose(document.querySelector("#import-where"), "Nowy zbiór…");
  await type(dialog().querySelector('input[aria-label="Nazwa nowego zbioru"]'), "Opowiadania");
  expect(dialog().textContent).toContain("Zbiór o tej nazwie już istnieje");
  expect(button("Wgraj 2 pliki", dialog()).disabled).toBe(true);
  await type(dialog().querySelector('input[aria-label="Nazwa nowego zbioru"]'), "Nocne");
  await choose(dialog().querySelector('button[aria-label="Rodzaj zbioru"]'), "Dziennik");
  expect(dialog().textContent).toContain("2025-03-09 (data pliku)");
  await click(dialog().querySelector("#import-file-dates") as Element);
  expect(dialog().textContent).not.toContain("(data pliku)");
  await click(button("Wgraj 2 pliki"));
  await finished();
  await settled();
  expect(shelfViews(server.library()).map((shelf) => [shelf.name, shelf.kind, shelf.works.length])).toEqual([
    ["Nocne", "journal", 2],
    ["Opowiadania", "collection", 1],
  ]);
  // Notatka jest rolą z książki; w dzienniku plik jest zwykłym wpisem.
  expect(Object.values(server.library().works).filter((work) => work.shelf === "Nocne").map((work) => [work.title, work.date, work.role])).toEqual([
    ["Notatki", null, undefined],
    ["Sen pierwszy", null, undefined],
  ]);
});

test("bez połączenia wgrywanie staje przy pełnej kolejce, niczego nie gubi i rusza dalej po wznowieniu", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Szkice", kind: "collection" }));
  await launch(server.backend, "#/z/Szkice");
  await menu(document.querySelector('main button[aria-label="Więcej działań"]'), "Wgraj pliki");
  const count = 340;
  await give(Array.from({ length: count }, (_, index) => md(`${index + 1} Szkic.md`, `Szkic numer ${index + 1}.`)));
  await until(() => summary() !== "", "lista przeczytanych plików", 60_000);
  await server.link("offline");
  await click(button(`Wgraj ${count} plików`));
  await until(() => result() !== "", "koniec wgrywania", 90_000);
  expect(dialog().textContent).toContain("Serwer nie odbiera teraz zmian");
  const waiting = sync.getState().pendingCount;
  expect(waiting).toBe(300);
  expect(dialog().textContent).toContain(`zostało ${count - waiting} plików`);
  expect(Object.keys(server.library().works)).toHaveLength(0);

  await server.link("online");
  await click(button("Wznów"));
  await until(() => result().startsWith(`Wgrano: ${count} nowych tekstów`), "koniec wznowionego wgrywania", 120_000);
  await settled();
  const works = Object.values(server.library().works).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  expect(works).toHaveLength(count);
  expect(works.map((work) => work.title)).toEqual(Array.from({ length: count }, (_, index) => `${index + 1} Szkic`));
  // Najcięższy test pakietu (340 plików przez pełną kolejkę, która odtwarza się przy każdej następnej zmianie):
  // na zajętej maszynie trwa kilka razy dłużej niż zwykle, a przerwany w połowie zostawia aplikację, która psuje
  // następne testy tego pliku. Stąd duży zapas czasu.
}, 300_000);

test("przerwane wgrywanie zostawia to, co już weszło, i daje się dokończyć", async () => {
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  const { rows } = await readFiles(Array.from({ length: 30 }, (_, index) => md(`${index + 1}.md`, `Tekst ${index + 1}.`)));
  const run = new ImportRun(rows, { target: { mode: "shelf", shelf: "Wgrane", kind: "collection" }, manifest: null, fileDates: true });
  let stop = false;
  const first = await act(() => run.go({ progress: (progress) => void (stop = progress.done >= 8), stopped: () => stop }));
  expect(first).toBe("stopped");
  expect(run.done).toBeGreaterThanOrEqual(8);
  expect(run.done).toBeLessThan(30);
  expect(run.created).toBe(run.done);
  stop = false;
  expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  expect(run.created).toBe(30);
  await settled();
  expect(shelfViews(server.library()).map((shelf) => [shelf.name, shelf.kind, shelf.works.length])).toEqual([["Wgrane", "collection", 30]]);
  await visit("#/");
});

test("kopia biblioteki zawiera akapit, którego otwarty edytor jeszcze nie zapisał", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."));
  await launch(server.backend, "#/w/a");
  await until(() => document.querySelector(".cm-editor") !== null, "edytor");
  const { EditorView } = await import("@codemirror/view");
  const editor = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement);
  await act(async () => editor?.dispatch({ changes: { from: editor.state.doc.length, insert: " Zapisywał je w zeszycie." }, userEvent: "input.type" }));
  // Autozapis jeszcze nie minął: w bibliotece jest dawna treść.
  expect(sync.getState().library.works.a?.text).toBe("Latarnik liczył fale.");
  const archive = await act(async () => libraryArchive(new Date(2026, 11, 23, 9)));
  expect(archive.name).toBe("skryba-2026-12-23.zip");
  expect(strFromU8(unzipSync(archive.data)["Opowiadania/Latarnia.md"] as Uint8Array)).toContain("Latarnik liczył fale. Zapisywał je w zeszycie.");
  await settled();
  expect(server.library().works.a?.text).toBe("Latarnik liczył fale. Zapisywał je w zeszycie.");
});

/** Archiwum takie, jakie pakuje Finder na Macu: nazwy w UTF-8, ale bez znacznika, który to mówi. */
function unflagged(archive: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(archive);
  const view = new DataView(copy.buffer);
  for (let at = 0; at + 4 <= copy.length; at++) {
    const signature = view.getUint32(at, true);
    if (signature === 0x04034b50) view.setUint16(at + 6, view.getUint16(at + 6, true) & ~0x800, true);
    else if (signature === 0x02014b50) view.setUint16(at + 8, view.getUint16(at + 8, true) & ~0x800, true);
  }
  return copy;
}

test("nazwy plików z archiwum bez znacznika UTF-8 wracają z polskimi literami, także rozłożonymi na litery i znaki", async () => {
  // „ż” i „ó” zapisane jako litera i osobny znak diakrytyczny: tak nazwy trzyma dysk Maca.
  const nfd = "Sennik/Z\u0307o\u0301łw.md".normalize("NFD");
  const batch = await readFiles([file("z-maca.zip", unflagged(zip({ [nfd]: "Wolno szedł.", "Sennik/Łąka.md": "Zielona." })))], emptyLibrary());
  expect(batch.rows.map((row) => [row.name, row.folder, row.parsed?.title])).toEqual([
    ["Sennik/Łąka.md", "Sennik", "Łąka"],
    ["Sennik/Żółw.md", "Sennik", "Żółw"],
  ]);
});

test("dwa teksty o tej samej treści z kopii Skryby wracają oba, a ponowne wgranie niczego nie dubluje", async () => {
  const first = libraryOf([
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "", "Nic nowego.", { shelf: "Sennik", date: "2024-05-12" }, "2026-03-02T10:00:00.000Z"),
    created("d2", "", "Nic nowego.", { shelf: "Sennik", date: "2024-05-13" }, "2026-03-02T11:00:00.000Z"),
    created("d3", "", "Coś jednak.", { shelf: "Sennik", date: "2024-05-14" }, "2026-03-02T12:00:00.000Z"),
  ]);
  const { files } = libraryFiles(first, { exportedAt: "2026-12-23T12:00:00.000Z" });
  const copy = () => file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content]))));
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  const batch = await readFiles([copy(), md("luzem.md", "Nic nowego.")]);
  // Plik spoza Skryby o tej samej treści jest powtórzeniem; dwa wpisy z kopii to dwa wpisy.
  expect(batch.rows.map((row) => [row.name, row.state])).toEqual([
    ["Sennik/2024-05-12.md", "new"],
    ["Sennik/2024-05-13.md", "new"],
    ["Sennik/2024-05-14.md", "new"],
    ["luzem.md", "repeated"],
  ]);
  const plan = { target: { mode: "files" as const }, manifest: batch.manifest, fileDates: true, seen: batch.seen, matched: batch.matched };
  const run = new ImportRun(batch.rows.filter((row) => row.state === "new"), plan);
  expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  await settled();
  expect(Object.values(server.library().works).map((work) => [work.date, work.text]).sort()).toEqual([
    ["2024-05-12", "Nic nowego."],
    ["2024-05-13", "Nic nowego."],
    ["2024-05-14", "Coś jednak."],
  ]);
  const again = await readFiles([copy()]);
  expect(again.rows.map((row) => row.state)).toEqual(["present", "present", "present"]);
  // Gdy biblioteka ma tylko jeden z dwóch jednakowych wpisów, drugi dalej jest do wgrania.
  const one = Object.values(server.library().works).find((work) => work.date === "2024-05-13");
  await act(async () => void sync.dispatch("work.trashed", { workId: one?.id ?? "" }));
  expect((await readFiles([copy()])).rows.map((row) => row.state)).toEqual(["present", "new", "present"]);
  await settled();
});

test("limit listy liczy tylko pliki, których biblioteka nie ma, więc dużą kopię da się wgrać w kilku podejściach", async () => {
  const total = 2500;
  const have = 400;
  const lib = libraryOf(Array.from({ length: have }, (_, index) => created(`w${index}`, `Tekst ${index + 1}`, `Treść numer ${index + 1}.`)));
  const batch = await readFiles(Array.from({ length: total }, (_, index) => md(`${index + 1}.md`, `Treść numer ${index + 1}.`)), lib);
  const states = batch.rows.map((row) => row.state);
  expect(states.filter((state) => state === "new")).toHaveLength(2000);
  // To, co biblioteka już ma, nie zabiera miejsca na liście: 300 widać z nazwy, resztę tylko policzono.
  expect(states.filter((state) => state === "present")).toHaveLength(300);
  expect(batch.known).toBe(have - 300);
  expect(batch.overflow).toBe(total - have - 2000);
  expect(batch.rows.find((row) => row.state === "new")?.name).toBe(`${have + 1}.md`);
}, 60_000);

test("tekst, który przybył z innego urządzenia między listą a wgraniem, nie wchodzi drugi raz", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Szkice", kind: "collection" }));
  await launch(server.backend, "#/z/Szkice");
  const batch = await readFiles([md("a.md", "Pierwszy szkic."), md("b.md", "Drugi szkic.")]);
  await server.remote(created("x", "Z telefonu", "Drugi szkic.", { shelf: "Szkice" }));
  const run = new ImportRun(batch.rows, { target: { mode: "shelf", shelf: "Szkice" }, manifest: null, fileDates: true, seen: batch.seen, matched: batch.matched });
  expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  expect([run.created, run.skipped]).toEqual([1, 1]);
  await settled();
  expect(Object.values(server.library().works).map((work) => work.text).sort()).toEqual(["Drugi szkic.", "Pierwszy szkic."]);
});

test("konspekt książki wraca dopiero po ostatnim pliku, także gdy wgrywanie przerwano i zaczęto od nowa", async () => {
  const source = fakeServer();
  seedLibrary(source);
  const { files } = libraryFiles(source.library(), { exportedAt: "2026-12-23T12:00:00.000Z" });
  const copy = () => file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content]))));
  const outlineOf = (lib: Library) => manuscript(lib, "Latarnia").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title));
  const wanted = outlineOf(source.library());
  expect(wanted).toEqual(["[Część pierwsza]", "Sztorm", "Cisza", "[Część druga]", "Mgła"]);

  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  const batch = await readFiles([copy()]);
  const plan = (from: typeof batch) => ({ target: { mode: "files" as const }, manifest: from.manifest, fileDates: true, seen: from.seen, matched: from.matched });
  const run = new ImportRun(batch.rows, plan(batch));
  expect(await act(() => run.go({ progress: () => {}, stopped: () => run.done >= 2 }))).toBe("stopped");
  expect(run.done).toBe(2);
  await settled();
  // Po części plików konspekt jeszcze nie przychodzi: części książki stałyby przy złych rozdziałach.
  expect(server.log.filter((event) => event.type === "shelf.set" && event.payload.outline !== undefined)).toHaveLength(0);

  // Autor zamknął okno i wybrał kopię jeszcze raz: nowy przebieg kończy pracę i układa całą książkę.
  const rest = await readFiles([copy()]);
  expect(rest.rows.some((row) => row.state === "present")).toBe(true);
  const second = new ImportRun(rest.rows.filter((row) => row.state === "new"), plan(rest));
  expect(await act(() => second.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  await settled();
  expect(outlineOf(server.library())).toEqual(wanted);
  expect(portrait(server.library())).toEqual(portrait(source.library()));

  // Książki, którą autor sam ułożył, kolejne wgranie tej samej kopii nie przestawia.
  const moved = manuscript(server.library(), "Latarnia").chapters.map((work) => ({ work: work.id })).reverse();
  await act(async () => void sync.dispatch("shelf.set", { shelf: "Latarnia", outline: moved }));
  const third = await readFiles([copy()]);
  const idle = new ImportRun([], plan(third));
  expect(await act(() => idle.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  await settled();
  expect(manuscript(server.library(), "Latarnia").chapters.map((work) => work.title)).toEqual(["Mgła", "Cisza", "Sztorm"]);
});

test("karty postaci i miejsc wracają z kopii jako karty z innymi nazwami, a w dzienniku plik z takim nagłówkiem jest zwykłym wpisem", async () => {
  const source = libraryOf([
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    created("w1", "Mgła", "Witek wyszedł przed świtem na przystań.", { shelf: "Latarnia" }, "2026-03-01T10:00:00.000Z"),
    created("k1", "Witold", "Mówi powoli.", { shelf: "Latarnia", role: "note", card: "character", aliases: ["Witek", "pan Kowalski"] }, "2026-03-01T11:00:00.000Z"),
    // Karta z samą nazwą i karta, która ma tylko inną nazwę: w żadnej nie ma treści.
    created("k2", "Dworzec", "", { shelf: "Latarnia", role: "note", card: "place" }, "2026-03-01T12:00:00.000Z"),
    created("k3", "", "", { shelf: "Latarnia", role: "note", card: "place", aliases: ["przystań"] }, "2026-03-01T13:00:00.000Z"),
    // Notatka, która była kiedyś kartą, i karta odłożona na bok: jedno i drugie wraca tak, jak było,
    // żeby po zmianie zdania autor nie musiał niczego wpisywać drugi raz.
    created("n1", "Zasady", "Kurs ustala się rano.", { shelf: "Latarnia", role: "note", aliases: ["regulamin"] }, "2026-03-01T14:00:00.000Z"),
    created("c1", "Latarnik", "Wypadł z książki.", { shelf: "Latarnia", role: "cut", card: "character" }, "2026-03-01T15:00:00.000Z"),
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12" }, "2026-03-02T10:00:00.000Z"),
  ]);
  const { files } = libraryFiles(source, { exportedAt: "2026-12-23T12:00:00.000Z" });
  expect(files.find((entry) => entry.path === "Latarnia/Witold.md")?.content).toContain('card: "character"\naliases: ["Witek", "pan Kowalski"]');

  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  // Cudze pliki: w dzienniku nie ma kart, a `aliases` bez karty (zwykły klucz notatek z innych programów) niczego nie dopisuje.
  const extra = {
    "Sennik/Sąsiad.md": '---\ncard: postać\naliases: [Staszek]\n---\nMieszka naprzeciwko.',
    "Latarnia/Port.md": '---\nrole: notatka\naliases: [przystań, keja]\n---\nStoją tam trzy kutry.',
    "Latarnia/Kapitan.md": '---\nrole: notatka\ncard: postać\naliases: [Stary]\n---\nNie schodzi na ląd.',
  };
  const batch = await readFiles([file("kopia.zip", zip({ ...Object.fromEntries(files.map((entry) => [entry.path, entry.content])), ...extra }))]);
  expect(batch.rows.map((row) => [row.name, row.state])).toEqual([
    ["Latarnia/Dworzec.md", "new"],
    // Karta bez tytułu i bez treści, z samą inną nazwą, też jest czymś, co autor wpisał.
    ["Latarnia/k3.md", "new"],
    ["Latarnia/Kapitan.md", "new"],
    ["Latarnia/Latarnik.md", "new"],
    ["Latarnia/Mgła.md", "new"],
    ["Latarnia/Port.md", "new"],
    ["Latarnia/Witold.md", "new"],
    ["Latarnia/Zasady.md", "new"],
    ["Sennik/2024-05-12 Morze.md", "new"],
    ["Sennik/Sąsiad.md", "new"],
  ]);
  const run = new ImportRun(batch.rows, { target: { mode: "files" }, manifest: batch.manifest, fileDates: true, seen: batch.seen, matched: batch.matched });
  expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  expect(run.failed).toEqual([]);
  await settled();

  const got = Object.values(server.library().works)
    .map((work) => [work.shelf, work.title, work.role, work.card, work.aliases])
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "pl"));
  expect(got).toEqual([
    ["Latarnia", "", "note", "place", ["przystań"]],
    ["Latarnia", "Dworzec", "note", "place", undefined],
    ["Latarnia", "Kapitan", "note", "character", ["Stary"]],
    ["Latarnia", "Latarnik", "cut", "character", undefined],
    ["Latarnia", "Mgła", undefined, undefined, undefined],
    ["Sennik", "Morze", undefined, undefined, undefined],
    ["Latarnia", "Port", "note", undefined, undefined],
    ["Sennik", "Sąsiad", undefined, undefined, undefined],
    ["Latarnia", "Witold", "note", "character", ["Witek", "pan Kowalski"]],
    ["Latarnia", "Zasady", "note", undefined, ["regulamin"]],
  ]);
  // Karty liczą po wgraniu to samo co przed nim.
  const count = (lib: Library) => {
    const cast = castOf(manuscript(lib, "Latarnia"));
    return [...cast.characters, ...cast.places].map((view) => [view.work.title, view.total]);
  };
  expect(count(source)).toEqual([
    ["Witold", 1],
    ["", 1],
    ["Dworzec", 0],
  ]);
  expect(count(server.library())).toEqual([["Kapitan", 0], ["Witold", 1], ["", 1], ["Dworzec", 0]]);
});

test("oś czasu książki wraca z kopii na nowych identyfikatorach i nie zastępuje osi, którą autor ułożył sam", async () => {
  const chapters = [
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    created("w1", "Sztorm", "Wiało od północy.", { shelf: "Latarnia" }, "2026-03-01T10:00:00.000Z"),
    created("w2", "Cisza", "Po sztormie nikt nie mówił.", { shelf: "Latarnia" }, "2026-03-01T11:00:00.000Z"),
    created("w3", "Mgła", "Rano była mgła, dawno temu.", { shelf: "Latarnia" }, "2026-03-01T12:00:00.000Z"),
    created("w4", "Wyrzucony", "Tego rozdziału już nie ma.", { shelf: "Latarnia" }, "2026-03-01T13:00:00.000Z"),
    draft("shelf.set", { shelf: "Latarnia", outline: [{ work: "w1" }, { part: "Część druga", id: "p2" }, { work: "w2" }, { work: "w3" }] }),
  ];
  const source = libraryOf([
    ...chapters,
    // „Mgła” dzieje się najwcześniej, a książka opowiada ją na końcu; rozdział z kosza zostaje na zapisanej osi.
    draft("shelf.set", { shelf: "Latarnia", timeline: [{ work: "w3", when: "zima 1981" }, { work: "w4", when: "nigdy" }, { work: "w1" }, { work: "w2", when: "rok później" }] }),
    draft("work.trashed", { workId: "w4" }),
  ]);
  const archive = (lib: Library) => {
    const { files } = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" });
    return file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content]))));
  };
  const axis = (lib: Library) => timelineView(manuscript(lib, "Latarnia"), entryOf(lib.shelves, "Latarnia")?.timeline);
  const rows = (lib: Library) => axis(lib).placed.map((row) => [row.work.title, row.when, row.number, row.told]);
  const told = (lib: Library) => manuscript(lib, "Latarnia").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title));
  const wanted = [
    ["Mgła", "zima 1981", 3, "later"],
    ["Sztorm", "", 1, "inline"],
    ["Cisza", "rok później", 2, "inline"],
  ];
  expect(rows(source)).toEqual(wanted);
  const plan = (from: Awaited<ReturnType<typeof readFiles>>) => ({ target: { mode: "files" as const }, manifest: from.manifest, fileDates: true, seen: from.seen, matched: from.matched });
  const load = async (copy: File, pick: (state: string) => boolean = (state) => state === "new") => {
    const batch = await readFiles([copy]);
    const run = new ImportRun(batch.rows.filter((row) => pick(row.state)), plan(batch));
    expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
    expect(run.failed).toEqual([]);
    await settled();
    return run;
  };

  // Pusta biblioteka: oś wraca w tej samej kolejności, z „kiedy”, na nowych identyfikatorach.
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  expect((await load(archive(source))).created).toBe(3);
  expect(rows(server.library())).toEqual(wanted);
  expect(told(server.library())).toEqual(["Sztorm", "[Część druga]", "Cisza", "Mgła"]);
  const stored = entryOf(server.library().shelves, "Latarnia")?.timeline ?? [];
  // Rozdział z kosza nie ma pliku, więc jego pozycja nie ma dokąd wrócić; nic z osi nie wskazuje starych identyfikatorów.
  expect(stored).toHaveLength(3);
  expect(stored.every((entry) => entryOf(server.library().works, entry.work)?.shelf === "Latarnia" && !(entry.work in source.works))).toBe(true);
  // Oś i konspekt wracają osobnymi zmianami: żadna nie niesie drugiego pola.
  const settings = server.log.filter((event) => event.type === "shelf.set");
  expect(settings.filter((event) => event.payload.timeline !== undefined)).toHaveLength(1);
  expect(settings.some((event) => event.payload.timeline !== undefined && event.payload.outline !== undefined)).toBe(false);

  // Autor przestawia oś u siebie; ta sama kopia wgrana jeszcze raz jej nie rusza.
  const mine = [...stored].reverse();
  await act(async () => void sync.dispatch("shelf.set", { shelf: "Latarnia", timeline: mine }));
  await load(archive(source));
  expect(entryOf(server.library().shelves, "Latarnia")?.timeline).toEqual(mine);
  await shutdown();

  // Książka wgrana z dawnej kopii, jeszcze bez osi: nowsza kopia tych samych tekstów dokłada oś, a konspektu,
  // który autor ma już u siebie, nie zmienia.
  disk.clear();
  const old = fakeServer();
  await launch(old.backend, "#/ustawienia/biblioteka");
  await load(archive(libraryOf([...chapters, draft("work.trashed", { workId: "w4" })])));
  expect(entryOf(old.library().shelves, "Latarnia")?.timeline).toBeUndefined();
  const order = manuscript(old.library(), "Latarnia").chapters.map((work) => ({ work: work.id })).reverse();
  await act(async () => void sync.dispatch("shelf.set", { shelf: "Latarnia", outline: order }));
  await settled();
  const again = await load(archive(source));
  expect(again.created).toBe(0);
  expect(told(old.library())).toEqual(["Mgła", "Cisza", "Sztorm"]);
  expect(axis(old.library()).placed.map((row) => [row.work.title, row.when])).toEqual([
    ["Mgła", "zima 1981"],
    ["Sztorm", ""],
    ["Cisza", "rok później"],
  ]);

  // Książka, w której autor ma też rozdział spoza kopii, nie dostaje cudzej osi.
  await act(async () => void sync.dispatch("shelf.set", { shelf: "Latarnia", timeline: [] }));
  await act(async () => void sync.dispatch("work.created", { workId: "własny", revisionId: "r-własny", title: "Dopisany", shelf: "Latarnia", date: null, text: "Tego w kopii nie ma.", origin: "editor" }));
  await load(archive(source));
  expect(entryOf(old.library().shelves, "Latarnia")?.timeline).toBeUndefined();
});

test("kopia oddaje też pusty zbiór, chwilę złapania zapisku, kolejność powstania i tekst z samymi etykietami", async () => {
  const source = libraryOf([
    draft("shelf.set", { shelf: "Plan", kind: "book", description: "Jeszcze nic." }),
    draft("shelf.set", { shelf: "Teczka", kind: "collection" }),
    // Kolejność powstania jest odwrotna do kolejności nazw plików.
    created("t1", "Żuraw", "Stał na jednej nodze.", { shelf: "Teczka" }, "2026-03-01T10:00:00.000Z"),
    created("t2", "Bocian", "Klekotał.", { shelf: "Teczka" }, "2026-03-02T10:00:00.000Z"),
    created("t3", "", "", { shelf: "Teczka" }, "2026-03-03T10:00:00.000Z"),
    draft("work.updated", { workId: "t3", tags: ["do napisania"] }),
    created("x1", "Luźny", "", { shelf: "" }, "2026-03-04T10:00:00.000Z"),
    draft("capture.added", { captureId: "c1", kind: "text", text: "# Lista\n\nchleb", blobs: [] }, "komputer", "2024-05-12T19:40:00.000Z"),
  ]);
  const { files } = libraryFiles(source, { exportedAt: "2026-12-23T12:00:00.000Z" });
  const copy = () => file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content]))));
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([copy()]);
  await reviewed();
  expect(summary()).toContain("5 plików: 5 do wgrania.");
  expect(dialog().textContent).toContain("wróci pusty zbiór ze spisu: Plan");
  await click(button("Wgraj 5 plików"));
  await finished();
  await settled();
  const lib = server.library();
  expect(shelfViews(lib).map((shelf) => [shelf.name, shelf.kind, shelf.works.length, shelf.meta?.description])).toEqual([
    ["Bez zbioru", "collection", 1, undefined],
    ["Plan", "book", 0, "Jeszcze nic."],
    ["Teczka", "collection", 3, undefined],
  ]);
  const folder = Object.values(lib.works).filter((work) => work.shelf === "Teczka").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  expect(folder.map((work) => [work.title, work.tags])).toEqual([
    ["Żuraw", []],
    ["Bocian", []],
    ["", ["do napisania"]],
  ]);
  const capture = Object.values(lib.captures)[0];
  expect(capture?.text).toBe("# Lista\n\nchleb");
  // Chwila złapania wraca jako data i godzina w czasie urządzenia: przy odkładaniu będzie propozycją daty wpisu.
  const moment = new Date("2024-05-12T19:40:00.000Z");
  const two = (value: number) => String(value).padStart(2, "0");
  expect(capture?.recorded).toEqual({ date: `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`, time: `${two(moment.getHours())}:${two(moment.getMinutes())}` });

  // Ponowne wgranie: nic nowego, także pusty tekst z „Bez zbioru” i ten z samymi etykietami są rozpoznane.
  await click(button("Zamknij", dialog()));
  await click(button("Wgraj pliki"));
  await give([copy()]);
  await reviewed();
  expect(summary()).toContain("5 plików: 0 do wgrania, 5 pominiętych.");
});

test("kopia oddaje cel rozdziału i limit tekstu, także pustemu rozdziałowi, który ma tylko cel", async () => {
  const source = libraryOf([
    draft("shelf.set", { shelf: "Latarnia", kind: "book", goal: { words: 60000, deadline: null } }),
    draft("shelf.set", { shelf: "Konkursy", kind: "collection" }),
    created("w1", "Mgła", "Rano była mgła.", { shelf: "Latarnia" }, "2026-03-01T10:00:00.000Z"),
    draft("work.updated", { workId: "w1", goal: 3000, tags: ["morze"], synopsis: "Bohater budzi się we mgle." }),
    // Rozdział zaplanowany: bez tytułu i treści, z samym celem.
    created("w2", "", "", { shelf: "Latarnia" }, "2026-03-01T11:00:00.000Z"),
    draft("work.updated", { workId: "w2", goal: 4500 }),
    created("w3", "Sztorm", "Wiało od północy.", { shelf: "Latarnia" }, "2026-03-01T12:00:00.000Z"),
    draft("work.updated", { workId: "w3", goal: 2000, limit: { count: 20, unit: "pages" } }),
    // Notatka z celem z czasów, gdy była rozdziałem: cel jedzie z nią.
    created("n1", "Postacie", "Latarnik, jego córka.", { shelf: "Latarnia", role: "note" }, "2026-03-01T13:00:00.000Z"),
    draft("work.updated", { workId: "n1", goal: 800 }),
    created("k1", "Na konkurs", "Latarnik liczył fale.", { shelf: "Konkursy" }, "2026-03-02T10:00:00.000Z"),
    draft("work.updated", { workId: "k1", limit: { count: 1.5, unit: "pages" } }),
    created("k2", "Drabble", "Sto słów.", { shelf: "Konkursy" }, "2026-03-02T11:00:00.000Z"),
    draft("work.updated", { workId: "k2", limit: { count: 100, unit: "words" } }),
    created("k3", "", "", { shelf: "Konkursy" }, "2026-03-02T12:00:00.000Z"),
    draft("work.updated", { workId: "k3", limit: { count: 18000, unit: "chars" } }),
  ]);
  const { files } = libraryFiles(source, { exportedAt: "2026-12-23T12:00:00.000Z" });
  const copy = () => file("kopia.zip", zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content]))));
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([copy()]);
  await reviewed();
  expect(summary()).toContain("7 plików: 7 do wgrania.");
  await click(button("Wgraj 7 plików"));
  await finished();
  expect(result()).toBe("Wgrano: 7 nowych tekstów.");
  await settled();

  const measures = (lib: Library) =>
    Object.values(lib.works)
      .map((work) => ({ shelf: work.shelf, title: work.title, role: work.role, goal: work.goal, limit: work.limit, tags: work.tags, synopsis: work.synopsis }))
      .sort((a, b) => `${a.shelf}${a.title}${a.goal}${a.limit?.count}`.localeCompare(`${b.shelf}${b.title}${b.goal}${b.limit?.count}`));
  expect(measures(server.library())).toEqual(measures(source));
  expect(measures(sync.getState().library)).toEqual(measures(source));
  expect(measures(server.library()).filter((work) => work.goal || work.limit)).toHaveLength(7);
  // Cel i limit idą osobną zmianą szczegółów, po etykietach i streszczeniu.
  const fog = Object.values(server.library().works).find((work) => work.title === "Mgła");
  expect(server.posted.filter((event) => event.type === "work.updated" && event.payload.workId === fog?.id).map((event) => event.payload)).toEqual([
    { workId: fog?.id, tags: ["morze"], synopsis: "Bohater budzi się we mgle." },
    { workId: fog?.id, goal: 3000 },
  ]);

  // Ponowne wgranie niczego nie dubluje: puste teksty z samym celem albo limitem też są rozpoznane.
  await click(button("Zamknij", dialog()));
  await click(button("Wgraj pliki"));
  await give([copy()]);
  await reviewed();
  expect(summary()).toContain("7 plików: 0 do wgrania, 7 pominiętych.");
});

test("bez spisu: rola z pliku mówi, że zbiór jest książką, zepsuty spis jest nazwany, a dwa spisy składają się w jeden", async () => {
  const header = (id: string, title: string, shelf: string, extra = "") => `---\nid: "${id}"\ntitle: "${title}"\nshelf: "${shelf}"\n${extra}revisions: 1\ncreated: 2026-03-01T10:00:00.000Z\nupdated: 2026-03-01T10:00:00.000Z\n---\n# ${title}\n\nTreść: ${title}.\n`;
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([md("Mgła.md", header("a", "Mgła", "Latarnia")), md("Postacie.md", header("b", "Postacie", "Latarnia", 'role: "note"\n')), md("skryba.json", "{ zepsuty")]);
  await reviewed();
  expect(dialog().textContent).toContain("Spisu zbiorów (skryba.json) nie udało się przeczytać");
  await click(button("Wgraj 2 pliki"));
  await finished();
  await settled();
  expect(shelfViews(server.library()).map((shelf) => [shelf.name, shelf.kind])).toEqual([["Latarnia", "book"]]);
  expect(Object.values(server.library().works).map((work) => [work.title, work.role]).sort()).toEqual([
    ["Mgła", undefined],
    ["Postacie", "note"],
  ]);

  const manifest = (name: string, kind: string) => JSON.stringify({ format: 1, shelves: [{ name, folder: name, kind, works: 1 }], works: 1, captures: 0 });
  const two = await readFiles(
    [file("a.zip", zip({ "skryba.json": manifest("Sennik", "journal"), "Sennik/wpis.md": header("c", "Wpis", "Sennik") })), file("b.zip", zip({ "skryba.json": manifest("Szkice", "collection"), "Szkice/szkic.md": header("d", "Szkic", "Szkice") }))],
    emptyLibrary(),
  );
  expect(two.badManifest).toBe(false);
  expect(two.manifest?.shelves.map((shelf) => [shelf.name, shelf.kind])).toEqual([
    ["Sennik", "journal"],
    ["Szkice", "collection"],
  ]);
});

test("plik pominięty, bo taka treść już jest, wchodzi na życzenie jako osobny tekst", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Wiersze", kind: "collection" }), created("w", "Mgła", "Rano była mgła.", { shelf: "Wiersze" }));
  await launch(server.backend, "#/z/Wiersze");
  await menu(document.querySelector('main button[aria-label="Więcej działań"]'), "Wgraj pliki");
  await give([md("Mgła raz jeszcze.md", "Rano była mgła.")]);
  await reviewed();
  expect(summary()).toContain("1 plik: 0 do wgrania, 1 pominięty.");
  expect(button("Wgraj", dialog()).disabled).toBe(true);
  expect(dialog().textContent).toContain("możesz zaznaczyć");
  await click(dialog().querySelector('[role="checkbox"][aria-label="Mgła raz jeszcze"]') as Element);
  await click(button("Wgraj 1 plik"));
  await finished();
  expect(result()).toBe("Wgrano: 1 nowy tekst.");
  await settled();
  expect(Object.values(server.library().works).map((work) => `${work.title}: ${work.text}`).sort()).toEqual(["Mgła raz jeszcze: Rano była mgła.", "Mgła: Rano była mgła."]);
});

test("okno otwarte z ustawień: plik zaznaczony mimo pominięcia ma gdzie wejść, a wpis bez daty dostaje przełącznik daty pliku", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Sennik", kind: "journal" }), created("w", "Mgła", "Rano była mgła.", { shelf: "Opowiadania" }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await give([md("Mgła raz jeszcze.md", "Rano była mgła.", new Date(2025, 2, 9, 12).getTime())]);
  await reviewed();
  expect(summary()).toContain("1 plik: 0 do wgrania, 1 pominięty.");
  // Nic nie jest nowe, ale plik da się zaznaczyć, więc lista „Dokąd” musi być od początku: bez niej przycisk
  // wgrywania zostałby wyłączony na zawsze.
  expect(document.querySelector("#import-where")).not.toBeNull();
  // Powód pominięcia stoi cały, razem z tytułem i zbiorem tekstu, który już jest.
  expect(dialog().textContent).toContain("Mgła raz jeszcze.md · już jest w bibliotece: „Mgła” (Opowiadania)");
  await click(dialog().querySelector('[role="checkbox"][aria-label="Mgła raz jeszcze"]') as Element);
  expect(button("Wgraj 1 plik", dialog()).disabled).toBe(true);
  await choose(document.querySelector("#import-where"), "Sennik · dziennik");
  expect(dialog().textContent).toContain("2025-03-09 (data pliku)");
  await click(dialog().querySelector("#import-file-dates") as Element);
  expect(dialog().textContent).not.toContain("(data pliku)");
  await click(button("Wgraj 1 plik"));
  await finished();
  expect(result()).toBe("Wgrano: 1 nowy tekst.");
  await settled();
  expect(Object.values(server.library().works).map((work) => `${work.shelf} / ${work.title} / ${work.date}`).sort()).toEqual(["Opowiadania / Mgła / null", "Sennik / Mgła raz jeszcze / null"]);
});

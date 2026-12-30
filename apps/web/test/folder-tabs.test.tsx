import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_TAB_NAME, libraryFiles, tabOfWork } from "@skryba/core";
import { ImportRun, readFiles, zip } from "../src/lib/files.ts";
import { button, choose, click, created, draft, fakeServer, hasButton, host, launch, menu, openWork, page, settled, shutdown, sync, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

// Testy prowadzą całą aplikację przez kilkanaście kroków; o tym, że coś nie działa, mówi wcześniej `until` (8 s na krok).
vi.setConfig({ testTimeout: 120_000 });

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const WISHES = `#/z/${encodeURIComponent("Życzenia")}`;
const BIRTHDAY = { id: "t-urodziny", name: "Urodzinowe" };
const HOLIDAYS = { id: "t-swieta", name: "Święta" };
const NEW_YEAR = { id: "t-nowy-rok", name: "Noworoczne" };
const folder = (extra: object = {}) => draft("shelf.set", { shelf: "Życzenia", kind: "collection", ...extra });
const wish = (id: string, title: string, extra: object = {}) => created(id, title, `${title}: wszystkiego dobrego.`, { shelf: "Życzenia", ...extra });
const library = () => sync.getState().library;

const listed = () => [...host.querySelectorAll<HTMLAnchorElement>('main a[href^="#/w/"]')].map((a) => a.querySelector("span")?.textContent ?? "");
/** Pasek zakładek nad listą: nazwa i liczba tekstów każdej pozycji. */
const strip = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="Zakładki teczki"] [role="tab"]')];
const stripText = () => strip().map((item) => item.textContent?.replace(/\s+/g, " ").trim() ?? "");
const openTab = (name: string) =>
  act(async () => {
    const found = strip().find((item) => item.textContent?.trim().startsWith(name));
    if (!found) throw new Error(`Brak zakładki „${name}”: ${stripText().join(" | ")}`);
    found.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
const selected = () => strip().find((item) => item.getAttribute("aria-selected") === "true")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const more = () => host.querySelector('button[aria-label="Więcej działań"]');
/** Okno na wierzchu: okno zakładek bywa otwarte nad ustawieniami zbioru. */
const top = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) ?? null;
const windowTitle = () => top()?.querySelector("h2")?.textContent ?? "";
const rows = () => [...(top()?.querySelectorAll('ol[aria-label="Zakładki teczki"] > li > button:first-child') ?? [])].map((row) => [...row.querySelectorAll("span")].map((span) => span.textContent ?? "").join(" · "));
const submit = (form: HTMLFormElement | null | undefined) =>
  act(async () => {
    if (!form) throw new Error("Brak formularza");
    form.requestSubmit();
  });
const fresh = () => top()?.querySelector<HTMLInputElement>("#tab-new");
const notice = () => document.querySelector("[data-notice]")?.textContent ?? "";
const tabsOnServer = (server: ReturnType<typeof fakeServer>, shelf = "Życzenia") => (server.library().shelves[shelf]?.tabs ?? []).map((tab) => tab.name);

async function tabsWindow(): Promise<void> {
  await menu(more(), "Zakładki");
  await until(() => windowTitle() === "Zakładki", "okno zakładek");
}

async function addTab(name: string): Promise<void> {
  await type(fresh(), name);
  await submit(fresh()?.closest("form"));
}

test("teczka bez zakładek wygląda jak dotąd; autor zakłada zakładki w oknie i od razu widzi je nad listą", async () => {
  const server = fakeServer();
  server.seed(folder(), wish("w1", "Dla babci"), wish("w2", "Dla sąsiadów"));
  await launch(server.backend, WISHES);
  await until(() => listed().length === 2, "teksty teczki");
  expect(strip()).toHaveLength(0);
  expect(hasButton("Ustaw zakładki")).toBe(false);

  await tabsWindow();
  expect(top()?.textContent).toContain("Ta teczka nie ma jeszcze zakładek.");
  expect(fresh()?.maxLength).toBe(MAX_TAB_NAME);
  expect(button("Dodaj zakładkę", top() ?? undefined).disabled).toBe(true);
  await addTab("  Urodzinowe ");
  // Pole jest od razu gotowe na następną nazwę.
  expect(fresh()?.value).toBe("");
  await addTab("Święta");
  await addTab("Noworoczne");
  expect(rows()).toEqual(["Urodzinowe · Bez tekstów", "Święta · Bez tekstów", "Noworoczne · Bez tekstów"]);
  // Ta sama nazwa pisana inaczej to dalej ta sama zakładka.
  await type(fresh(), "swieta");
  expect(top()?.textContent).toContain("Ta teczka ma już zakładkę o tej nazwie.");
  expect(button("Dodaj zakładkę", top() ?? undefined).disabled).toBe(true);
  await type(fresh(), "");
  await settled();
  expect(tabsOnServer(server)).toEqual(["Urodzinowe", "Święta", "Noworoczne"]);
  // Okno zakładek zapisuje tylko zakładki: rodzaj i opis teczki zostają, jakie były.
  expect(server.posted.filter((event) => event.type === "shelf.set").map((event) => Object.keys(event.payload))).toEqual([["shelf", "tabs"], ["shelf", "tabs"], ["shelf", "tabs"]]);

  await click(button("Gotowe", top() ?? undefined));
  await until(() => top() === null, "zamknięcie okna zakładek");
  expect(stripText()).toEqual(["Wszystkie 2", "Urodzinowe 0", "Święta 0", "Noworoczne 0", "Bez zakładki 2"]);
  expect(selected()).toBe("Wszystkie 2");
  expect(hasButton("Ustaw zakładki")).toBe(true);
});

test("nowy tekst powstaje w otwartej zakładce, a pusty i porzucony znika jak każdy pusty tekst", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY, HOLIDAYS, NEW_YEAR] }), wish("w1", "Dla babci", { tab: BIRTHDAY.id }), wish("w2", "Dla sąsiadów", { tab: HOLIDAYS.id }), wish("w3", "Na każdą okazję"));
  await launch(server.backend, WISHES);
  await until(() => listed().length === 3, "teksty teczki");
  expect(stripText()).toEqual(["Wszystkie 3", "Urodzinowe 1", "Święta 1", "Noworoczne 0", "Bez zakładki 1"]);
  // Na liście wszystkich tekstów wiersz mówi, w której zakładce tekst stoi.
  const row = (title: string) => [...host.querySelectorAll('main a[href^="#/w/"]')].find((a) => a.textContent?.includes(title))?.textContent ?? "";
  expect(row("Dla babci")).toContain("· Urodzinowe");
  expect(row("Na każdą okazję")).not.toContain("Urodzinowe");

  await openTab("Noworoczne");
  expect(selected()).toBe("Noworoczne 0");
  expect(listed()).toEqual([]);
  expect(host.querySelector('[data-testid="empty-tab"]')?.textContent).toContain("W zakładce „Noworoczne” nie ma jeszcze tekstów.");

  await type(host.querySelector('input[aria-label="Tytuł nowego tekstu"]'), "Na Nowy Rok");
  await click(button("Nowy tekst"));
  await until(() => view() !== null && location.hash.startsWith("#/w/"), "edytor nowego tekstu");
  const id = decodeURIComponent(location.hash.slice(4));
  expect(library().works[id]?.tab).toBe(NEW_YEAR.id);
  await settled();
  expect(server.library().works[id]).toMatchObject({ title: "Na Nowy Rok", shelf: "Życzenia", tab: NEW_YEAR.id });

  // Powrót „wstecz” wraca do tej samej zakładki, już z nowym tekstem.
  await act(async () => history.back());
  await until(() => strip().length > 0 && listed().length === 1, "powrót do zakładki");
  expect(selected()).toBe("Noworoczne 1");
  expect(listed()).toEqual(["Na Nowy Rok"]);

  // Tekst bez tytułu i bez treści, zostawiony od razu, nie zostaje w zakładce.
  await openTab("Święta");
  await click(button("Nowy tekst"));
  await until(() => view() !== null && location.hash.startsWith("#/w/"), "edytor pustego tekstu");
  const blank = decodeURIComponent(location.hash.slice(4));
  expect(library().works[blank]?.tab).toBe(HOLIDAYS.id);
  await visit(WISHES);
  await until(() => strip().length > 0, "powrót do teczki");
  await settled();
  expect(server.library().works[blank]?.trashed).toBe(true);
  expect(stripText()).toEqual(["Wszystkie 4", "Urodzinowe 1", "Święta 1", "Noworoczne 1", "Bez zakładki 1"]);
});

test("zakładka zawęża listę, etapy i filtr; zaznaczone teksty przechodzą między zakładkami jednym działaniem", async () => {
  const server = fakeServer();
  server.seed(
    folder({ tabs: [BIRTHDAY, HOLIDAYS] }),
    wish("w1", "Dla babci", { tab: BIRTHDAY.id, status: "done" }),
    wish("w2", "Dla brata", { tab: BIRTHDAY.id, status: "draft" }),
    wish("w3", "Dla sąsiadów", { tab: HOLIDAYS.id, status: "draft" }),
    wish("w4", "Na każdą okazję"),
  );
  await launch(server.backend, WISHES);
  await until(() => listed().length === 4, "teksty teczki");

  await openTab("Urodzinowe");
  expect(listed().sort()).toEqual(["Dla babci", "Dla brata"]);
  // Etapy liczą teksty otwartej zakładki, nie całej teczki.
  const stages = () => [...host.querySelectorAll('[role="group"][aria-label="Filtr etapu pracy"] button')].map((item) => item.textContent?.replace(/\s+/g, " ").trim());
  expect(stages()).toEqual(["Szkic1", "Gotowe1"]);
  await type(host.querySelector('input[aria-label="Filtruj teksty"]'), "sąsiadów");
  await until(() => page().includes("Nic nie pasuje do filtra."), "filtr bez wyników w tej zakładce");
  await type(host.querySelector('input[aria-label="Filtruj teksty"]'), "");
  await until(() => listed().length === 2, "lista bez filtra");

  await openTab("Bez zakładki");
  expect(listed()).toEqual(["Na każdą okazję"]);

  // Zaznaczone teksty trafiają do zakładki; pozostałe zostają, gdzie były.
  await openTab("Wszystkie");
  await menu(more(), "Zaznacz teksty");
  const check = (title: string) => click([...host.querySelectorAll('[role="checkbox"]')].find((item) => item.textContent?.includes(title)) as Element);
  await check("Dla brata");
  await check("Na każdą okazję");
  await click(button("Przenieś do…"));
  await until(() => windowTitle() === "Przenieś do…", "okno przenoszenia");
  // Okno prowadzi najpierw do zakładek tej teczki, z liczbą tekstów, potem do innych zbiorów.
  expect([...(top()?.querySelectorAll('section[aria-label="Zakładki tej teczki"] button') ?? [])].map((item) => item.textContent)).toEqual(["Urodzinowe2", "Święta1", "Bez zakładki1"]);
  await click(button(/^Święta/, top() ?? undefined));
  await until(() => top() === null, "zamknięcie okna przenoszenia");
  expect(notice()).toContain("2 teksty stoją teraz w zakładce „Święta”.");
  await settled();
  expect(Object.fromEntries(Object.values(server.library().works).map((work) => [work.id, work.tab ?? null]))).toEqual({ w1: BIRTHDAY.id, w2: HOLIDAYS.id, w3: HOLIDAYS.id, w4: HOLIDAYS.id });
  // Nikt już nie stoi poza zakładkami, więc tej pozycji na pasku nie ma.
  expect(stripText()).toEqual(["Wszystkie 4", "Urodzinowe 1", "Święta 3"]);

  await menu(more(), "Zaznacz teksty");
  await check("Dla sąsiadów");
  await click(button("Przenieś do…"));
  await until(() => windowTitle() === "Przenieś do…", "okno przenoszenia");
  await click(button(/^Bez zakładki/, top() ?? undefined));
  expect(notice()).toContain("1 tekst stoi teraz bez zakładki.");
  await settled();
  expect(server.library().works.w3?.tab).toBeUndefined();
  // Zdjęcie z zakładki idzie jako `null`, nie jako brak pola.
  expect(server.posted.filter((event) => event.type === "work.updated").at(-1)?.payload).toEqual({ workId: "w3", tab: null });
  expect(stripText()).toEqual(["Wszystkie 4", "Urodzinowe 1", "Święta 2", "Bez zakładki 1"]);
});

test("okno zakładek: nowa nazwa, kolejność i usunięcie z „Cofnij”; teksty zostają w teczce i wracają z zakładką", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY, HOLIDAYS, NEW_YEAR] }), wish("w1", "Dla babci", { tab: BIRTHDAY.id }), wish("w2", "Dla brata", { tab: BIRTHDAY.id }), wish("w3", "Dla sąsiadów", { tab: HOLIDAYS.id }));
  await launch(server.backend, WISHES);
  await until(() => listed().length === 3, "teksty teczki");
  await openTab("Urodzinowe");

  await click(button("Ustaw zakładki"));
  await until(() => windowTitle() === "Zakładki", "okno zakładek");
  expect(rows()).toEqual(["Urodzinowe · 2 teksty", "Święta · 1 tekst", "Noworoczne · Bez tekstów"]);

  // Nowa nazwa: teksty zostają w tej samej zakładce, bo wskazują ją identyfikatorem.
  await click(button("Zmień nazwę zakładki: Urodzinowe", top() ?? undefined));
  const name = () => top()?.querySelector<HTMLInputElement>('input[aria-label="Nazwa zakładki"]');
  await type(name(), "Święta");
  expect(button("Zapisz nazwę", top() ?? undefined).disabled).toBe(true);
  await type(name(), " Na  urodziny ");
  await submit(name()?.closest("form"));
  expect(rows()[0]).toBe("Na urodziny · 2 teksty");
  await settled();
  expect(server.library().shelves.Życzenia?.tabs?.[0]).toEqual({ id: BIRTHDAY.id, name: "Na urodziny" });
  expect(server.library().works.w1?.tab).toBe(BIRTHDAY.id);

  await click(button("Przesuń dalej: Na urodziny", top() ?? undefined));
  expect(rows().map((row) => row.split(" · ")[0])).toEqual(["Święta", "Na urodziny", "Noworoczne"]);
  expect(button("Przesuń wcześniej: Święta", top() ?? undefined).disabled).toBe(true);
  expect(button("Przesuń dalej: Noworoczne", top() ?? undefined).disabled).toBe(true);

  await click(button("Usuń zakładkę: Na urodziny", top() ?? undefined));
  expect(rows().map((row) => row.split(" · ")[0])).toEqual(["Święta", "Noworoczne"]);
  expect(notice()).toContain("Usunięto zakładkę „Na urodziny”. 2 teksty zostały w teczce, bez zakładki.");
  await settled();
  expect(tabsOnServer(server)).toEqual(["Święta", "Noworoczne"]);
  // Teksty niczego nie zgubiły: stoją w teczce i pamiętają, gdzie stały.
  expect(tabOfWork(server.library(), server.library().works.w1!)).toBeUndefined();
  expect(server.library().works.w1).toMatchObject({ shelf: "Życzenia", trashed: false, tab: BIRTHDAY.id });
  // Widok pod oknem nie został w zakładce, której już nie ma.
  expect(selected()).toBe("Wszystkie 3");
  expect(stripText()).toEqual(["Wszystkie 3", "Święta 1", "Noworoczne 0", "Bez zakładki 2"]);

  await click(button("Cofnij", document.querySelector("[data-notice]") ?? undefined));
  await settled();
  // Zakładka wraca na swoje miejsce razem z tekstami.
  expect(tabsOnServer(server)).toEqual(["Święta", "Na urodziny", "Noworoczne"]);
  expect(rows()).toEqual(["Święta · 1 tekst", "Na urodziny · 2 teksty", "Noworoczne · Bez tekstów"]);

  // Niedodana nazwa w polu nie przepada po cichu.
  await type(fresh(), "Imieninowe");
  await click(button("Gotowe", top() ?? undefined));
  expect(top()?.textContent).toContain("Zakładka w polu nie została dodana.");
  await click(button("Pisz dalej", top() ?? undefined));
  await submit(fresh()?.closest("form"));
  await click(button("Gotowe", top() ?? undefined));
  await until(() => top() === null, "zamknięcie okna zakładek");
  await settled();
  expect(tabsOnServer(server)).toEqual(["Święta", "Na urodziny", "Noworoczne", "Imieninowe"]);
});

test("zakładka zmieniona na innym urządzeniu: okno idzie za biblioteką i nie zdejmuje tego, co tam dodano", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY] }), wish("w1", "Dla babci", { tab: BIRTHDAY.id }));
  await launch(server.backend, WISHES);
  await until(() => listed().length === 1, "teksty teczki");
  await click(button("Ustaw zakładki"));
  await until(() => windowTitle() === "Zakładki", "okno zakładek");
  await type(fresh(), "Noworoczne");
  await server.remote(draft("shelf.set", { shelf: "Życzenia", tabs: [BIRTHDAY, HOLIDAYS] }, "telefon"));
  await until(() => rows().length === 2, "zakładka z telefonu");
  await submit(fresh()?.closest("form"));
  await settled();
  expect(tabsOnServer(server)).toEqual(["Urodzinowe", "Święta", "Noworoczne"]);

  // Teczce zmieniono nazwę na telefonie: okno zapisuje pod nową, zamiast zakładać starą na nowo.
  await server.remote(draft("shelf.renamed", { from: "Życzenia", to: "Kartki" }, "telefon"));
  await until(() => top()?.textContent?.includes("Teczka „Kartki”") === true, "okno pod nową nazwą");
  await addTab("Imieninowe");
  await settled();
  expect(Object.keys(server.library().shelves)).toEqual(["Kartki"]);
  expect(tabsOnServer(server, "Kartki")).toEqual(["Urodzinowe", "Święta", "Noworoczne", "Imieninowe"]);
});

test("zbiór bez ustawień staje się teczką wprost, gdy dostaje zakładki", async () => {
  const server = fakeServer();
  server.seed(created("l1", "Luźna kartka", "Coś na później.", { shelf: "Luzem" }));
  await launch(server.backend, `#/z/${encodeURIComponent("Luzem")}`);
  await until(() => listed().length === 1, "tekst zbioru");
  expect(server.library().shelves.Luzem).toBeUndefined();
  await tabsWindow();
  await addTab("Do przepisania");
  await settled();
  expect(server.library().shelves.Luzem).toMatchObject({ kind: "collection", tabs: [{ name: "Do przepisania" }] });
});

test("„Szczegóły tekstu” w teczce z zakładkami mają pole „Zakładka”; zapis niesie tylko to, co autor zmienił", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY, HOLIDAYS] }), wish("w1", "Dla babci", { tab: BIRTHDAY.id }), created("o1", "Latarnik", "Latarnik liczył fale."));
  await openWork(server.backend, "w1");
  const details = async () => {
    await menu(host.querySelector('header button[aria-label="Więcej działań"]'), "Szczegóły tekstu");
    await until(() => document.querySelector("#work-title") !== null, "okno szczegółów");
  };
  const tabField = () => document.querySelector<HTMLElement>("#work-tab");
  await details();
  expect(tabField()?.textContent).toBe("Urodzinowe");
  // „Zapisz” bez zmiany niczego nie wysyła.
  await submit(tabField()?.closest("form"));
  await until(() => top() === null, "zamknięcie okna");
  expect(server.posted.filter((event) => event.type === "work.updated")).toEqual([]);

  await details();
  await choose(tabField(), "Święta");
  await submit(tabField()?.closest("form"));
  await until(() => top() === null, "zamknięcie okna");
  await settled();
  expect(server.posted.filter((event) => event.type === "work.updated").map((event) => event.payload)).toEqual([{ workId: "w1", tab: HOLIDAYS.id }]);

  await details();
  expect(tabField()?.textContent).toBe("Święta");
  await choose(tabField(), "Bez zakładki");
  await submit(tabField()?.closest("form"));
  await until(() => top() === null, "zamknięcie okna");
  await settled();
  expect(server.library().works.w1?.tab).toBeUndefined();

  // Tekst w teczce bez zakładek pola nie ma.
  await visit("#/w/o1");
  await until(() => view()?.state.doc.toString() === "Latarnik liczył fale.", "drugi tekst");
  await details();
  expect(tabField()).toBeNull();
});

test("zapisek z Zebranych trafia do wybranej zakładki teczki", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY, HOLIDAYS] }), draft("shelf.set", { shelf: "Opowiadania", kind: "collection" }), draft("capture.added", { captureId: "k1", kind: "text", text: "Sto lat i jeden dzień dłużej.", blobs: [] }, "telefon"));
  localStorage.setItem("skryba.inbox.shelf", "Życzenia");
  await launch(server.backend, "#/zebrane");
  await until(() => host.querySelector("article") !== null, "zapisek");
  const card = host.querySelector("article") as HTMLElement;
  await click(button("Nowy tekst", card));
  const tabField = () => card.querySelector<HTMLElement>('[aria-labelledby="tab-k1"]');
  const shelfField = () => card.querySelector<HTMLElement>('[aria-labelledby="dest-k1"]');
  // Pole jest tylko przy teczce, która ma zakładki.
  if (shelfField()?.textContent !== "Życzenia") await choose(shelfField(), "Życzenia");
  expect(tabField()?.textContent).toBe("Bez zakładki");
  await choose(shelfField(), "Opowiadania");
  expect(tabField()).toBeNull();
  await choose(shelfField(), "Życzenia");
  await choose(tabField(), "Urodzinowe");
  await click(button("Utwórz tekst", card));
  await until(() => location.hash.startsWith("#/w/"), "przejście do nowego tekstu");
  await settled();
  const made = Object.values(server.library().works).find((work) => work.text.includes("Sto lat"));
  expect(made).toMatchObject({ shelf: "Życzenia", tab: BIRTHDAY.id });
  expect(server.library().captures.k1?.status).toBe("filed");
});

test("„Usuń zbiór” pyta o pustą teczkę, która ma zakładki, a w ustawieniach teczki jest do nich wejście", async () => {
  const server = fakeServer();
  server.seed(folder({ tabs: [BIRTHDAY, HOLIDAYS] }));
  await launch(server.backend, WISHES);
  await until(() => strip().length > 0, "pasek zakładek");
  await menu(more(), "Ustawienia zbioru");
  await until(() => top() !== null, "ustawienia zbioru");
  expect(button(/^Zakładki/, top() ?? undefined).textContent).toContain("2 zakładki");
  await click(button("Usuń zbiór", top() ?? undefined));
  await until(() => document.querySelector('[role="alertdialog"]') !== null, "pytanie o usunięcie");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Razem ze zbiorem usuniesz 2 zakładki.");
  expect(server.library().shelves.Życzenia).toBeDefined();
});

test("kopia biblioteki wraca z zakładkami: zbiór dostaje listę ze spisu, a teksty stają w zakładkach po nazwie", async () => {
  const source = fakeServer();
  source.seed(
    folder({ tabs: [BIRTHDAY, HOLIDAYS, NEW_YEAR] }),
    wish("w1", "Dla babci", { tab: BIRTHDAY.id }),
    wish("w2", "Dla sąsiadów", { tab: HOLIDAYS.id }),
    wish("w3", "Na każdą okazję"),
    draft("shelf.set", { shelf: "Pomysły", kind: "collection" }),
    created("p1", "Wypożyczalnia dni", "Bibliotekarka wypożycza cudze dni.", { shelf: "Pomysły" }),
  );
  const { files } = libraryFiles(source.library(), { exportedAt: "2026-12-30T12:00:00.000Z" });
  const copy = () => new File([zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content])))], "kopia.zip", { lastModified: Date.UTC(2026, 11, 30, 12) });

  // Biblioteka, która ma już teczkę „Pomysły” z własną zakładką o nazwie z pliku, i nie ma „Życzeń”.
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Pomysły", kind: "collection", tabs: [{ id: "moja", name: "urodzinowe" }] }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  const edited = files.map((entry) => (entry.path.endsWith("Wypożyczalnia dni.md") ? { ...entry, content: entry.content.replace('shelf: "Pomysły"\n', 'shelf: "Pomysły"\ntab: "Urodzinowe"\n') } : entry));
  expect(edited.some((entry) => entry.content.includes('shelf: "Pomysły"\ntab: "Urodzinowe"'))).toBe(true);
  const batch = await readFiles([new File([zip(Object.fromEntries(edited.map((entry) => [entry.path, entry.content])))], "kopia.zip")]);
  const plan = { target: { mode: "files" as const }, manifest: batch.manifest, fileDates: true, seen: batch.seen, matched: batch.matched };
  const run = new ImportRun(batch.rows.filter((row) => row.state === "new"), plan);
  expect(await act(() => run.go({ progress: () => {}, stopped: () => false }))).toBe("done");
  await settled();
  const lib = server.library();
  expect(lib.shelves.Życzenia?.tabs).toEqual([BIRTHDAY, HOLIDAYS, NEW_YEAR]);
  const tabName = (title: string) => {
    const work = Object.values(lib.works).find((item) => item.title === title);
    return work ? (tabOfWork(lib, work)?.name ?? null) : "brak tekstu";
  };
  expect([tabName("Dla babci"), tabName("Dla sąsiadów"), tabName("Na każdą okazję")]).toEqual(["Urodzinowe", "Święta", null]);
  // Teczka autora zostaje przy swoich zakładkach; plik trafia w tę o nazwie z nagłówka, mimo innej wielkości liter.
  expect(lib.shelves.Pomysły?.tabs).toEqual([{ id: "moja", name: "urodzinowe" }]);
  expect(tabName("Wypożyczalnia dni")).toBe("urodzinowe");
  // Ta sama kopia wybrana drugi raz niczego nie dubluje.
  expect((await readFiles([copy()])).rows.filter((row) => row.state === "new")).toEqual([]);
});

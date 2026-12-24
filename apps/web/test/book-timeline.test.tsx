import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_WHEN, entryOf, manuscript } from "@skryba/core";
import { departures } from "../src/views/BookTimeline.tsx";
import { button, click, created, draft, fakeServer, hasButton, host, launch, menu, page, settled, shutdown, sync, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const BOOK = "Powieść";
const address = (name: string) => `#/z/${encodeURIComponent(name)}`;
let minute = 0;
/** Rozdziały powstają w kolejnych minutach, więc bez konspektu stoją w kolejności dopisywania. */
const chapter = (id: string, title: string, text = `Treść rozdziału „${title}”.`, extra: object = {}) =>
  created(id, title, text, { shelf: BOOK, ...extra }, new Date(Date.UTC(2026, 2, 1, 10, minute++)).toISOString());
const axis = (...entries: (string | [string, string])[]) => entries.map((entry) => (typeof entry === "string" ? { work: entry } : { work: entry[0], when: entry[1] }));

type Server = ReturnType<typeof fakeServer>;

/** Książka o pięciu rozdziałach w tej kolejności opowiadania; reszta stanu z testu. */
function seed(server: Server, ...more: Parameters<Server["seed"]>): void {
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    chapter("r1", "Mgła"),
    chapter("r2", "Sztorm"),
    chapter("r3", "Cisza"),
    chapter("r4", "Powrót"),
    chapter("r5", "Latarnia"),
    draft("shelf.set", { shelf: BOOK, outline: [{ work: "r1" }, { work: "r2" }, { part: "Część druga", id: "p2" }, { work: "r3" }, { work: "r4" }, { work: "r5" }] }),
    ...more,
  );
}

const section = (name: string) => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
const placedRows = () => [...(section("Oś czasu")?.querySelectorAll<HTMLElement>("ol > li") ?? [])];
const outsideRows = () => [...(section("Poza osią czasu")?.querySelectorAll<HTMLElement>("ul > li") ?? [])];
const titleOf = (row: Element) => row.querySelector("a")?.textContent?.trim() ?? "";
const placed = () => placedRows().map(titleOf);
const outside = () => outsideRows().map(titleOf);
const rowOf = (title: string) => placedRows().find((row) => titleOf(row) === title) as HTMLElement;
const whenOf = (title: string) => rowOf(title).querySelector<HTMLElement>(`[aria-label="Kiedy dzieje się „${title}”"]`);
const actions = (title: string) => host.querySelector(`button[aria-label="Działania na osi czasu: ${title}"]`);
const stored = (server: Server, name = BOOK) => entryOf(server.library().shelves, name)?.timeline;
const outline = (server: Server, name = BOOK) => manuscript(server.library(), name).items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title));
const enter = (field: Element | null | undefined) => act(async () => void field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
const openMenu = (trigger: Element | null | undefined) => act(async () => void trigger?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
const closeMenu = () => act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
const menuItem = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === name);
const viewSwitch = (name: string) => host.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`);
/** Zmiany zbioru wysłane z tego urządzenia, bez tych ze stanu początkowego. */
const sent = (server: Server) => server.posted.filter((event) => event.type === "shelf.set").map((event) => event.payload as { timeline?: unknown; outline?: unknown });

async function timeline(server: Server, name = BOOK): Promise<void> {
  await launch(server.backend, address(name));
  await until(() => viewSwitch("Oś czasu") !== null, "przełącznik widoku rękopisu");
  await click(viewSwitch("Oś czasu") as Element);
  await until(() => section("Oś czasu") !== null || page().includes("Najpierw dodaj rozdziały"), "oś czasu");
}

test("oś czasu: pusta mówi, do czego służy, a rozdział staje na niej jednym działaniem, obok sąsiadów z książki", async () => {
  const server = fakeServer();
  seed(server);
  await timeline(server);
  expect(section("Oś czasu")?.textContent).toContain("Konspekt mówi, w jakiej kolejności opowiadasz.");
  expect(placed()).toEqual([]);
  expect(section("Poza osią czasu")?.querySelector("h2")?.textContent).toBe("Poza osią czasu 5");
  expect(outside()).toEqual(["Mgła", "Sztorm", "Cisza", "Powrót", "Latarnia"]);
  expect(outsideRows().map((row) => row.querySelector("span")?.textContent)).toEqual(["1", "2", "3", "4", "5"]);
  // Dopóki oś jest pusta, „wszystkie” proponuje samo wyjaśnienie, nie drugi przycisk przy liście.
  expect(hasButton("Postaw wszystkie")).toBe(false);

  await click(button("Postaw na osi czasu: Cisza"));
  await click(button("Postaw na osi czasu: Mgła"));
  await click(button("Postaw na osi czasu: Latarnia"));
  await settled();
  expect(placed()).toEqual(["Mgła", "Cisza", "Latarnia"]);
  expect(outside()).toEqual(["Sztorm", "Powrót"]);
  expect(stored(server)).toEqual(axis("r1", "r3", "r5"));
  expect(page()).toContain("Książka opowiada te rozdziały w kolejności, w jakiej się dzieją.");
  // Stawianie na osi nie dotyka konspektu: każda z trzech zmian niesie samą oś.
  expect(sent(server)).toHaveLength(3);
  expect(sent(server).every((payload) => payload.timeline !== undefined && payload.outline === undefined)).toBe(true);

  await click(button("Postaw wszystkie"));
  await settled();
  expect(placed()).toEqual(["Mgła", "Sztorm", "Cisza", "Powrót", "Latarnia"]);
  expect(section("Poza osią czasu")).toBeNull();
  expect(outline(server)).toEqual(["Mgła", "Sztorm", "[Część druga]", "Cisza", "Powrót", "Latarnia"]);
});

test("oś czasu: pusta oś ustawia się jednym przyciskiem w kolejności z książki, a książka bez rozdziałów mówi, od czego zacząć", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: "Pusta", kind: "book" }));
  await timeline(server);
  await click(button("Postaw wszystkie rozdziały"));
  await settled();
  expect(stored(server)).toEqual(axis("r1", "r2", "r3", "r4", "r5"));
  expect(placedRows().map((row) => row.textContent?.includes("Dodaj, kiedy to się dzieje"))).toEqual([true, true, true, true, true]);

  await visit(address("Pusta"));
  await until(() => page().includes("Oś czasu pokaże rozdziały w kolejności, w jakiej się dzieją."), "pusta książka");
  expect(page()).toContain("Najpierw dodaj rozdziały w konspekcie.");
  expect(section("Poza osią czasu")).toBeNull();
});

test("oś czasu: wiersz pokazuje „kiedy”, streszczenie, postaci i miejsca oraz słowami to, że książka opowiada rozdział kiedy indziej", async () => {
  const server = fakeServer();
  seed(
    server,
    draft("work.updated", { workId: "r4", synopsis: "Wraca po latach i nie poznaje portu." }),
    created("k1", "Witold", "", { shelf: BOOK, role: "note", card: "character" }),
    created("k2", "Port", "", { shelf: BOOK, role: "note", card: "place", aliases: ["port"] }),
    draft("work.revised", { workId: "r4", revisionId: "r4-2", baseRevisionId: "r-r4", text: "Witold wrócił do portu. Witold nie poznał nikogo.", origin: "editor" }),
    // „Powrót” dzieje się najwcześniej, a książka opowiada go jako rozdział czwarty; „Mgła” dzieje się na końcu, a otwiera książkę.
    draft("shelf.set", { shelf: BOOK, timeline: axis(["r4", "jesień 1979"], "r2", ["r3", "tydzień później"], "r5", "r1") }),
  );
  await timeline(server);
  expect(placed()).toEqual(["Powrót", "Sztorm", "Cisza", "Latarnia", "Mgła"]);
  expect(page()).toContain("2 rozdziały stoją w książce w innym miejscu, niż się dzieją.");

  const back = rowOf("Powrót");
  expect(whenOf("Powrót")?.textContent).toBe("jesień 1979");
  expect(back.querySelector("a")?.getAttribute("href")).toBe("#/w/r4");
  expect(back.textContent).toContain("Wraca po latach i nie poznaje portu.");
  expect(back.textContent).toContain("w książce później: rozdział 4");
  expect(rowOf("Mgła").textContent).toContain("w książce wcześniej: rozdział 1");
  // Rozdział opowiadany po kolei mówi tylko, który jest w książce.
  expect(rowOf("Sztorm").textContent).toContain("rozdział 2");
  expect(rowOf("Sztorm").textContent).not.toContain("w książce");
  expect(whenOf("Sztorm")?.textContent).toBe("Dodaj, kiedy to się dzieje");
  expect(whenOf("Cisza")?.textContent).toBe("tydzień później");

  // Postaci i miejsca rozdziału: licznik, który otwiera listę, taki sam jak w konspekcie.
  const chip = button("W rozdziale „Powrót”: 1 postać, 1 miejsce", back);
  await openMenu(chip);
  expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Witold2 razy", "Port1 raz"]);
  // Miejsce bez zapytania schodzi z adresu, gdy edytor je pokaże, więc o tym, dokąd prowadzi pozycja, mówi kursor.
  // Nazwa miejsca stoi w środku zdania: kursor na początku tekstu niczego by nie dowodził.
  await click(menuItem("Port1 raz") as Element);
  await until(() => view()?.state.selection.main.head === "Witold wrócił do ".length, "rozdział otwarty na nazwie miejsca");
  expect(location.hash).toBe("#/w/r4");
});

test("oś czasu: zdanie nad osią odmienia się z liczbą rozdziałów", () => {
  expect(departures(0)).toBe("Książka opowiada te rozdziały w kolejności, w jakiej się dzieją.");
  expect(departures(1)).toBe("1 rozdział stoi w książce w innym miejscu, niż się dzieje.");
  expect(departures(2)).toBe("2 rozdziały stoją w książce w innym miejscu, niż się dzieją.");
  expect(departures(4)).toBe("4 rozdziały stoją w książce w innym miejscu, niż się dzieją.");
  expect(departures(5)).toBe("5 rozdziałów stoi w książce w innym miejscu, niż się dzieje.");
  expect(departures(12)).toBe("12 rozdziałów stoi w książce w innym miejscu, niż się dzieje.");
  expect(departures(22)).toBe("22 rozdziały stoją w książce w innym miejscu, niż się dzieją.");
});

test("oś czasu: przestawienie z menu zmienia oś, a konspektu nie rusza; skrajne wiersze nie mają dokąd iść", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis(["r1", "wiosna"], "r2", ["r3", "lato"]) }));
  await timeline(server);
  const before = outline(server);

  await openMenu(actions("Mgła"));
  expect(menuItem("Przesuń wcześniej")?.hasAttribute("data-disabled")).toBe(true);
  expect(menuItem("Przesuń później")?.hasAttribute("data-disabled")).toBe(false);
  await closeMenu();
  await openMenu(actions("Cisza"));
  expect(menuItem("Przesuń wcześniej")?.hasAttribute("data-disabled")).toBe(false);
  expect(menuItem("Przesuń później")?.hasAttribute("data-disabled")).toBe(true);
  await closeMenu();

  await menu(actions("Mgła"), "Przesuń później");
  await settled();
  expect(placed()).toEqual(["Sztorm", "Mgła", "Cisza"]);
  expect(stored(server)).toEqual(axis("r2", ["r1", "wiosna"], ["r3", "lato"]));
  await menu(actions("Cisza"), "Przesuń wcześniej");
  await menu(actions("Cisza"), "Przesuń wcześniej");
  await settled();
  expect(stored(server)).toEqual(axis(["r3", "lato"], "r2", ["r1", "wiosna"]));
  expect(page()).toContain("2 rozdziały stoją w książce w innym miejscu, niż się dzieją.");
  expect(rowOf("Cisza").textContent).toContain("w książce później: rozdział 3");
  expect(rowOf("Sztorm").textContent).toContain("w książce później: rozdział 2");

  // Kolejność opowiadania została taka, jaka była, a żadna zmiana nie niosła konspektu.
  expect(outline(server)).toEqual(before);
  expect(sent(server).some((payload) => payload.outline !== undefined)).toBe(false);
  // Uchwyt do przeciągania ma nazwę i mówi czytnikowi ekranu, czym jest.
  const handle = button("Przestaw na osi czasu rozdział 3", rowOf("Cisza"));
  expect(handle.getAttribute("aria-roledescription")).toBe("pozycja do przestawiania");
});

test("oś czasu: „kiedy” zmienia się w miejscu, znika po wyczyszczeniu, a bardzo długie mieści się w granicy dziennika", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r2", "lato"], "r3") }));
  await timeline(server);

  await click(whenOf("Mgła") as Element);
  const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Kiedy dzieje się „Mgła”"]');
  expect(field()?.value).toBe("");
  expect(field()?.maxLength).toBe(MAX_WHEN);
  await type(field(), "  wiosna   1984,  tydzień po pogrzebie ");
  await enter(field());
  await settled();
  expect(whenOf("Mgła")?.textContent).toBe("wiosna 1984, tydzień po pogrzebie");
  expect(stored(server)).toEqual(axis(["r1", "wiosna 1984, tydzień po pogrzebie"], ["r2", "lato"], "r3"));

  // Wyczyszczone „kiedy” znika, a rozdział zostaje na swoim miejscu.
  await click(whenOf("Sztorm") as Element);
  await type(host.querySelector('input[aria-label="Kiedy dzieje się „Sztorm”"]'), "   ");
  await enter(host.querySelector('input[aria-label="Kiedy dzieje się „Sztorm”"]'));
  await settled();
  expect(stored(server)).toEqual(axis(["r1", "wiosna 1984, tydzień po pogrzebie"], "r2", "r3"));
  expect(whenOf("Sztorm")?.textContent).toBe("Dodaj, kiedy to się dzieje");

  // Pole nie przyjmie więcej, niż mieści dziennik; treść wklejona mimo to jest przycinana, a serwer jej nie odrzuca.
  await click(whenOf("Cisza") as Element);
  const long = `${"bardzo dawno temu, ".repeat(30)}koniec`;
  expect(long.length).toBeGreaterThan(MAX_WHEN);
  await type(host.querySelector('input[aria-label="Kiedy dzieje się „Cisza”"]'), long);
  await enter(host.querySelector('input[aria-label="Kiedy dzieje się „Cisza”"]'));
  await settled();
  const kept = stored(server)?.[2]?.when ?? "";
  expect(kept.length).toBeLessThanOrEqual(MAX_WHEN);
  expect(long.startsWith(kept)).toBe(true);
  expect(sync.getState().notice).toBeNull();
  expect(whenOf("Cisza")?.textContent).toBe(kept);

  // Escape porzuca zmianę.
  await click(whenOf("Mgła") as Element);
  await type(field(), "nigdy");
  await act(async () => void field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(whenOf("Mgła")?.textContent).toBe("wiosna 1984, tydzień po pogrzebie");
});

test("oś czasu: zdjęty rozdział wraca poza oś, a „Cofnij” stawia go z powrotem razem z „kiedy”", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r2", "lato"], "r3") }));
  await timeline(server);
  await menu(actions("Sztorm"), "Zdejmij z osi czasu");
  await settled();
  expect(placed()).toEqual(["Mgła", "Cisza"]);
  expect(outside()).toEqual(["Sztorm", "Powrót", "Latarnia"]);
  expect(stored(server)).toEqual(axis("r1", "r3"));
  expect(sync.getState().notice?.text).toBe("Rozdział „Sztorm” zszedł z osi czasu.");

  await click(button("Cofnij"));
  await settled();
  expect(placed()).toEqual(["Mgła", "Sztorm", "Cisza"]);
  expect(stored(server)).toEqual(axis("r1", ["r2", "lato"], "r3"));

  // Ostatni rozdział zdjęty z osi: przy zbiorze nie zostaje pusta lista, a widok wraca do wyjaśnienia.
  for (const title of ["Mgła", "Sztorm", "Cisza"]) await menu(actions(title), "Zdejmij z osi czasu");
  await settled();
  expect(stored(server)).toBeUndefined();
  expect(hasButton("Postaw wszystkie rozdziały")).toBe(true);
});

test("oś czasu: rozdział, który wyszedł z rękopisu, znika z widoku i wraca na swoje miejsce; nowy rozdział zaczyna poza osią", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r2", "lato"], "r3", "r4") }));
  await timeline(server);

  await server.remote(draft("work.trashed", { workId: "r2" }, "telefon"));
  await until(() => placed().length === 3, "rozdział w koszu schodzi z widoku");
  expect(placed()).toEqual(["Mgła", "Cisza", "Powrót"]);
  expect(outside()).toEqual(["Latarnia"]);
  // Autor przestawia oś, nie widząc rozdziału z kosza: jego miejsce i „kiedy” zostają w zapisanej osi.
  await menu(actions("Powrót"), "Przesuń wcześniej");
  await settled();
  expect(stored(server)).toEqual(axis("r1", ["r2", "lato"], "r4", "r3"));
  await server.remote(draft("work.untrashed", { workId: "r2" }, "telefon"));
  await until(() => placed().length === 4, "rozdział wraca z kosza");
  expect(placed()).toEqual(["Mgła", "Sztorm", "Powrót", "Cisza"]);
  expect(whenOf("Sztorm")?.textContent).toBe("lato");

  // To samo, gdy rozdział idzie do notatek, na bok albo do innego zbioru.
  for (const [leave, back] of [
    [{ role: "note" }, { role: "manuscript" }],
    [{ role: "cut" }, { role: "manuscript" }],
    [{ shelf: "Opowiadania" }, { shelf: BOOK }],
  ]) {
    await server.remote(draft("work.updated", { workId: "r4", ...leave }, "telefon"));
    await until(() => placed().length === 3, "rozdział wychodzi z rękopisu");
    expect(placed()).toEqual(["Mgła", "Sztorm", "Cisza"]);
    expect(outside()).toEqual(["Latarnia"]);
    await server.remote(draft("work.updated", { workId: "r4", ...back }, "telefon"));
    await until(() => placed().length === 4, "rozdział wraca do rękopisu");
    expect(placed()).toEqual(["Mgła", "Sztorm", "Powrót", "Cisza"]);
  }

  await server.remote(chapter("r6", "Epilog"));
  await until(() => outside().includes("Epilog"), "nowy rozdział");
  expect(outside()).toEqual(["Latarnia", "Epilog"]);
  expect(placed()).toEqual(["Mgła", "Sztorm", "Powrót", "Cisza"]);
});

test("oś czasu: pozycja wskazująca rozdział, którego już nie ma, niczego nie psuje i nie ginie przy zapisie", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis(["nie-ma", "dawno"], "r2", "r1") }));
  await timeline(server);
  expect(placed()).toEqual(["Sztorm", "Mgła"]);
  expect(page()).toContain("1 rozdział stoi w książce w innym miejscu, niż się dzieje.");
  await menu(actions("Sztorm"), "Przesuń później");
  await settled();
  expect(placed()).toEqual(["Mgła", "Sztorm"]);
  expect(stored(server)).toEqual(axis(["nie-ma", "dawno"], "r1", "r2"));
});

test("oś czasu: książka po zmianie nazwy ma tę samą oś", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis(["r3", "zima"], "r1") }));
  await timeline(server);
  await server.remote(draft("shelf.renamed", { from: BOOK, to: "Latarnik" }, "telefon"));
  await visit(address("Latarnik"));
  await until(() => placed().length === 2, "oś pod nową nazwą");
  expect(placed()).toEqual(["Cisza", "Mgła"]);
  expect(whenOf("Cisza")?.textContent).toBe("zima");
  // Zmiana po zmianie nazwy trafia do zbioru o nowej nazwie.
  await menu(actions("Cisza"), "Przesuń później");
  await settled();
  expect(stored(server, "Latarnik")).toEqual(axis("r1", ["r3", "zima"]));
  expect(stored(server, BOOK)).toBeUndefined();
});

test("oś czasu i konspekt zmienione w tej samej chwili na dwóch urządzeniach: żadna zmiana nie ginie", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", "r2", "r3") }));
  await timeline(server);

  // Autor przestawia oś, gdy serwer milczy; w tym czasie telefon przestawia konspekt.
  server.hold();
  await menu(actions("Mgła"), "Przesuń później");
  expect(placed()).toEqual(["Sztorm", "Mgła", "Cisza"]);
  await server.remote(draft("shelf.set", { shelf: BOOK, outline: [{ work: "r5" }, { work: "r4" }, { work: "r3" }, { work: "r2" }, { work: "r1" }] }, "telefon"));
  server.release();
  await settled();
  expect(outline(server)).toEqual(["Latarnia", "Powrót", "Cisza", "Sztorm", "Mgła"]);
  expect(stored(server)).toEqual(axis("r2", "r1", "r3"));
  expect(placed()).toEqual(["Sztorm", "Mgła", "Cisza"]);
  // Numery w wierszach idą już z nowego konspektu.
  expect(rowOf("Mgła").textContent).toContain("rozdział 5");

  // W drugą stronę: autor przestawia konspekt, a telefon w tej samej chwili oś.
  await click(viewSwitch("Konspekt") as Element);
  await until(() => host.querySelector('button[aria-label="Działania: Latarnia"]') !== null, "konspekt");
  server.hold();
  await menu(host.querySelector('button[aria-label="Działania: Latarnia"]'), "Przesuń niżej");
  await server.remote(draft("shelf.set", { shelf: BOOK, timeline: axis(["r3", "najpierw"], "r2", "r1") }, "telefon"));
  server.release();
  await settled();
  expect(outline(server)).toEqual(["Powrót", "Latarnia", "Cisza", "Sztorm", "Mgła"]);
  expect(stored(server)).toEqual(axis(["r3", "najpierw"], "r2", "r1"));
  expect(sent(server).some((payload) => payload.outline !== undefined && payload.timeline !== undefined)).toBe(false);
  await click(viewSwitch("Oś czasu") as Element);
  await until(() => placed().length === 3, "oś po zmianie z telefonu");
  expect(placed()).toEqual(["Cisza", "Sztorm", "Mgła"]);
});

test("oś czasu: rozdział dostawiony tymczasem na innym urządzeniu zostaje na osi po zmianie zrobionej tutaj", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", "r2") }));
  await timeline(server);
  // Zmiana z telefonu dochodzi do serwera, a to urządzenie jeszcze o niej nie wie i zapisuje swoją.
  server.hold();
  await menu(actions("Mgła"), "Przesuń później");
  await server.remote(draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r4", "po latach"], "r2") }, "telefon"));
  server.release();
  await settled();
  // Oś zapisuje się w całości, więc wygrywa późniejsza zmiana; widok pokazuje to, co naprawdę leży przy zbiorze.
  expect(placed()).toEqual(stored(server)?.map((entry) => manuscript(server.library(), BOOK).chapters.find((work) => work.id === entry.work)?.title));
  // Następna zmiana tutaj liczy się już z osią, którą telefon zostawił: jego rozdział nie znika.
  await server.remote(draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r4", "po latach"], "r2") }, "telefon"));
  await until(() => placed().length === 3, "rozdział z telefonu");
  await menu(actions("Mgła"), "Przesuń później");
  await settled();
  expect(stored(server)).toEqual(axis(["r4", "po latach"], "r1", "r2"));
});

test("oś czasu: zmiana z innego urządzenia, która doszła między narysowaniem a naciśnięciem, zostaje w zapisie", async () => {
  const server = fakeServer();
  seed(server, draft("shelf.set", { shelf: BOOK, timeline: axis("r1", "r2") }));
  await timeline(server);
  await openMenu(actions("Mgła"));
  const later = menuItem("Przesuń później") as HTMLElement;
  // Jedna chwila: telefon stawia rozdział na osi, a tutaj pada naciśnięcie, zanim widok zdążył się przerysować.
  await act(async () => {
    const arriving = server.remote(draft("shelf.set", { shelf: BOOK, timeline: axis("r1", ["r4", "po latach"], "r2") }, "telefon"));
    expect(entryOf(sync.getState().library.shelves, BOOK)?.timeline).toHaveLength(3);
    expect(placed()).toEqual(["Mgła", "Sztorm"]);
    later.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await arriving;
  });
  await settled();
  // Lista, którą autor miał przed sobą, nie znała rozdziału z telefonu: zapis bierze oś, jaka jest w tej chwili.
  expect(stored(server)).toEqual(axis("r2", "r1", ["r4", "po latach"]));
  expect(placed()).toEqual(["Sztorm", "Mgła", "Powrót"]);
});

test("oś czasu: wybrany widok zostaje na urządzeniu, a pusty rozdział postawiony na osi nie znika po wyjściu z niego", async () => {
  const server = fakeServer();
  seed(server);
  await timeline(server);
  expect(localStorage.getItem("skryba.book.view")).toBe("timeline");

  // Rozdział bez tytułu założony w konspekcie i od razu postawiony na osi, z „kiedy”.
  await click(viewSwitch("Konspekt") as Element);
  await until(() => hasButton("Dodaj rozdział"), "konspekt");
  await click(button("Dodaj rozdział"));
  await settled();
  const fresh = manuscript(server.library(), BOOK).chapters.at(-1);
  expect(fresh?.title).toBe("");
  await click(viewSwitch("Oś czasu") as Element);
  await until(() => outside().includes("Bez tytułu"), "nowy rozdział poza osią");
  await click(button("Postaw na osi czasu: Bez tytułu"));
  await until(() => placed().includes("Bez tytułu"), "rozdział na osi");
  await click(whenOf("Bez tytułu") as Element);
  await type(host.querySelector('input[aria-label="Kiedy dzieje się „Bez tytułu”"]'), "na samym końcu");
  await enter(host.querySelector('input[aria-label="Kiedy dzieje się „Bez tytułu”"]'));
  await settled();

  // Autor otwiera pusty rozdział i wychodzi, nic nie napisawszy: taki tekst zwykle trafia do kosza, ten zostaje.
  await visit(`#/w/${fresh?.id}`);
  await until(() => view() !== null, "edytor pustego rozdziału");
  await visit(address(BOOK));
  await until(() => section("Oś czasu") !== null, "powrót do osi czasu");
  await settled();
  expect(entryOf(server.library().works, fresh?.id)?.trashed).toBe(false);
  expect(server.posted.some((event) => event.type === "work.trashed")).toBe(false);
  expect(placed()).toEqual(["Bez tytułu"]);
  expect(whenOf("Bez tytułu")?.textContent).toBe("na samym końcu");

  // Po przeładowaniu aplikacja wraca do tego samego widoku rękopisu.
  await shutdown();
  await launch(server.backend, address(BOOK));
  await until(() => section("Oś czasu") !== null, "oś czasu po ponownym otwarciu");
  expect(viewSwitch("Oś czasu")?.getAttribute("aria-checked")).toBe("true");
});

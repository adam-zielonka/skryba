import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, MAX_TEXT, emptyLibrary, validate } from "@skryba/core";
import { groupSessions } from "../src/lib/history.ts";
import { type Change, SYNOPSIS_LIMIT, TITLE_LIMIT, changesLine, forgetReplaces, lastReplace, runReplace, undoLine, undoReplace } from "../src/lib/replace.ts";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, key, launch, menu, openWork, page, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

// Testy prowadzą całą aplikację przez kilka kroków okna; na zajętej maszynie pierwszy z nich nie mieści się w zwykłym limicie.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  forgetReplaces();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const BOOK = "Latarnia";
const ADDRESS = `#/z/${encodeURIComponent(BOOK)}`;

const MGLA = "Marta wstała przed świtem. Latarnik widział Martę z daleka.\n\n— Marto! — zawołał. MARTA NIE ODPOWIEDZIAŁA.";
const SYRENA = "Syrena wyła trzy razy, a Marta liczyła. Nikt nie znał Marty lepiej niż on.\n\nMartanów było w porcie kilku; `Marta` to nazwa łodzi, a [list do Marty](listy/marta.md) leżał w szufladzie.";
const SZTORM = "Sztorm przyszedł w nocy. Latarnik myślał o Marcie, a w marcie padało bez przerwy.";

/** Książka z trzema rozdziałami, notatką i tekstem odłożonym; imię pada w każdym z nich. */
function book(...extra: AnyDraftEvent[]): FakeServer {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    created("r1", "Marta wraca", MGLA, { shelf: BOOK }),
    created("r2", "Syrena", SYRENA, { shelf: BOOK }),
    created("r3", "Sztorm", SZTORM, { shelf: BOOK }),
    created("n1", "Postacie", "Marta: córka latarnika.", { shelf: BOOK, role: "note" }),
    created("c1", "Scena w porcie", "Marta czekała w porcie.", { shelf: BOOK, role: "cut" }),
    draft("shelf.set", { shelf: BOOK, outline: [{ part: "Część pierwsza: Marta", id: "p1" }, { work: "r1" }, { work: "r2" }, { work: "r3" }] }),
    draft("work.updated", { workId: "r2", synopsis: "Marta liczy sygnały syreny." }),
    ...extra,
  );
  return server;
}

const more = () => document.querySelector('main button[aria-label="Więcej działań"]');
const findField = () => document.querySelector<HTMLInputElement>("#replace-find");
const withField = () => document.querySelector<HTMLInputElement>("#replace-with");
const formItems = () => [...document.querySelectorAll<HTMLElement>('ul[aria-label="Formy do zamiany"] > li')];
const formItem = (key: string) => formItems().find((item) => item.dataset.form === key) ?? expect.fail(`brak formy ${key}`);
const toggleOf = (item: Element) => item.querySelector<HTMLButtonElement>('button[role="switch"]') ?? expect.fail("brak przełącznika formy");
const fieldOf = (item: Element) => item.querySelector<HTMLInputElement>("input") ?? expect.fail("brak pola zamiennika");
/** Formy tak, jak widzi je autor: forma, czy włączona, zamiennik i czy to propozycja. */
const forms = () => formItems().map((item) => [item.dataset.form, toggleOf(item).getAttribute("aria-checked") === "true", fieldOf(item).value, item.textContent?.includes("propozycja") === true]);
const section = (id: string) => document.querySelector<HTMLElement>(`[data-source="${id}"]`);
const boxes = (scope: Element | null) => [...(scope?.querySelectorAll<HTMLButtonElement>('ul button[role="checkbox"]') ?? [])];
const places = (id: string) => [...(section(id)?.querySelectorAll("ul > li") ?? [])].map((row) => row.textContent ?? "");
const summary = () => document.querySelector('[data-testid="replace-apply-summary"]')?.textContent ?? "";
const result = () => document.querySelector('[data-testid="replace-result"]')?.textContent ?? "";
const noticeText = () => document.querySelector("[data-notice]")?.textContent ?? "";
const noticeAction = () => button("Cofnij", document.querySelector("[data-notice]") ?? document);
const textOf = (server: FakeServer, workId: string) => server.library().works[workId]?.text ?? "";
/** Przycisk formularza okna; „Szukaj” jest też w pasku aplikacji. */
const searchButton = () => button("Szukaj", findField()?.closest("form") ?? expect.fail("brak formularza zamiany"));

async function openWindow(): Promise<void> {
  await until(() => more() !== null, "widok książki");
  await menu(more(), "Znajdź i zamień w książce");
  await until(() => findField() !== null, "okno zamiany");
}

async function search(find: string, replacement = ""): Promise<void> {
  await type(findField(), find);
  await type(withField(), replacement);
  await click(searchButton());
}

async function showPlaces(): Promise<void> {
  await click(button("Pokaż miejsca"));
  await until(() => summary() !== "" || document.querySelector('[data-testid="replace-nothing"]') !== null, "podgląd miejsc");
}

async function applyAll(): Promise<void> {
  await click(button(/^Zamień \d/));
  await until(() => result() !== "", "wynik zamiany");
}

test("zamiana imienia w całej książce: formy z propozycjami, każde miejsce w zdaniu, nowa wersja z opisem w każdym rozdziale", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  expect(searchButton().disabled).toBe(true);
  // Notatki i teksty odłożone są do włączenia, z liczbą tekstów.
  expect(page()).toContain("Szukaj też w notatkach · 1");
  expect(page()).toContain("Szukaj też w odłożonych · 1");
  expect(page()).toContain("Rękopis: 3 rozdziały.");

  await search("Marta", "Anna");
  expect(page()).toContain("5 form słowa „Marta” · 11 miejsc");
  // Wiersz samego słowa bierze zamiennik z pola; formy pewne dostają propozycję i są włączone, a „Marcie”
  // (Marta, ale i „w marcie”) nie ma propozycji i czeka wyłączona.
  expect(forms()).toEqual([
    ["marta", true, "Anna", false],
    ["marty", true, "Anny", true],
    ["martę", true, "Annę", true],
    ["marto", true, "Anno", true],
    ["marcie", false, "", false],
  ]);
  expect(formItem("marta").textContent).toContain("5 miejsc");
  expect(formItem("marta").textContent).toContain("także: MARTA ×1");
  expect(formItem("marta").textContent).toContain("w tym 2 w tytułach i streszczeniach");
  expect(formItem("marcie").textContent).toContain("może inne słowo");
  expect(formItem("marcie").textContent).toContain("Bez zamiennika ta forma zostaje bez zmian.");
  expect(toggleOf(formItem("marcie")).disabled).toBe(true);
  expect(page()).toContain("Słowo pada też w nagłówku części: „Część pierwsza: Marta”.");
  expect(page()).toContain("Do zamiany: 4 formy · 9 miejsc, w tym 2 w tytułach i streszczeniach, które zaznacza się osobno w następnym kroku.");

  // Zmiana zamiennika przelicza propozycje, dopóki autor ich nie ruszył; wpisany zamiennik zostaje.
  await type(fieldOf(formItem("marty")), "Hanki");
  await type(withField(), "Ewa");
  expect(forms().slice(0, 4)).toEqual([
    ["marta", true, "Ewa", false],
    ["marty", true, "Hanki", false],
    ["martę", true, "Ewę", true],
    ["marto", true, "Ewo", true],
  ]);
  await type(withField(), "Anna");
  await type(fieldOf(formItem("marty")), "Anny");
  // Formę można wyłączyć: „Marto” zostaje w tekście.
  await click(toggleOf(formItem("marto")));
  // Forma niepewna włącza się, gdy autor sam wpisze zamiennik.
  await type(fieldOf(formItem("marcie")), "Annie");
  expect(forms()[4]).toEqual(["marcie", true, "Annie", false]);
  expect(page()).toContain("Do zamiany: 4 formy · 10 miejsc, w tym 2 w tytułach i streszczeniach, które zaznacza się osobno w następnym kroku.");

  await showPlaces();
  expect(page()).toContain("„Marta” → „Anna”");
  expect(page()).toContain("8 miejsc w 3 tekstach.");
  // Każde miejsce stoi w swoim zdaniu, z tym, co jest, i tym, co będzie; wielkość liter jest z miejsca.
  expect(places("text:r1")).toEqual(["Marta Anna wstała przed świtem.", "Latarnik widział Martę Annę z daleka.", "MARTA ANNA NIE ODPOWIEDZIAŁA."]);
  // Kod i adres odnośnika są pominięte, a słowo, które tylko zaczyna się tak samo („Martanów”), nie jest na liście.
  expect(places("text:r2")).toEqual(["Syrena wyła trzy razy, a Marta Anna liczyła.", "Nikt nie znał Marty Anny lepiej niż on.", "Martanów było w porcie kilku; `Marta` to nazwa łodzi, a [list do Marty Anny](listy/marta.md) leżał w szufladzie."]);
  expect(places("text:r3")).toEqual(["Latarnik myślał o Marcie Annie, a w marcie padało bez przerwy.", "Latarnik myślał o Marcie, a w marcie annie padało bez przerwy."]);
  expect(section("text:n1")).toBeNull();
  expect(section("text:c1")).toBeNull();
  // Tytuły i streszczenia są osobno i czekają niezaznaczone.
  expect(section("meta")?.textContent).toContain("Tytuły i streszczenia0 z 2");
  expect(places("meta")).toEqual(["Tytuł · rozdział 1Marta wraca", "Streszczenie · rozdział 2 „Syrena”Marta liczy sygnały syreny."]);
  expect(summary()).toBe("Do zamiany: 8 miejsc w 3 tekstach.");

  // Miesiąc to nie imię: to jedno miejsce autor odznacza.
  await click(boxes(section("text:r3"))[1] ?? expect.fail("brak miejsca"));
  expect(section("text:r3")?.textContent).toContain("1 z 2");
  expect(summary()).toBe("Do zamiany: 7 miejsc w 3 tekstach.");
  expect(server.posted).toEqual([]);

  await click(button("Zamień 7 miejsc"));
  await until(() => result() !== "", "wynik zamiany");
  expect(result()).toContain("Zamieniono 7 miejsc w 3 tekstach.");
  await settled();
  expect(textOf(server, "r1")).toBe("Anna wstała przed świtem. Latarnik widział Annę z daleka.\n\n— Marto! — zawołał. ANNA NIE ODPOWIEDZIAŁA.");
  expect(textOf(server, "r2")).toBe("Syrena wyła trzy razy, a Anna liczyła. Nikt nie znał Anny lepiej niż on.\n\nMartanów było w porcie kilku; `Marta` to nazwa łodzi, a [list do Anny](listy/marta.md) leżał w szufladzie.");
  expect(textOf(server, "r3")).toBe("Sztorm przyszedł w nocy. Latarnik myślał o Annie, a w marcie padało bez przerwy.");
  // Jedna nowa wersja na tekst, na wierzchu poprzedniej, z opisem zamiany i liczbą miejsc.
  expect(server.history("r1")).toEqual([
    { origin: "editor", note: undefined, base: null, text: MGLA },
    { origin: "editor", note: "Zamiana w książce: „Marta” → „Anna” · 3 miejsca", base: "r-r1", text: textOf(server, "r1") },
  ]);
  expect(server.history("r2").at(-1)?.note).toBe("Zamiana w książce: „Marta” → „Anna” · 3 miejsca");
  expect(server.history("r3").at(-1)?.note).toBe("Zamiana w książce: „Marta” → „Anna” · 1 miejsce");
  // Notatki, teksty odłożone, tytuły i streszczenia zostały, jak były.
  expect(server.history("n1")).toHaveLength(1);
  expect(server.history("c1")).toHaveLength(1);
  expect(server.library().works.r1?.title).toBe("Marta wraca");
  expect(server.library().works.r2?.synopsis).toBe("Marta liczy sygnały syreny.");
  expect(server.library().works.r1?.conflict).toBeUndefined();
  expect(noticeText()).toContain("Zamieniono 7 miejsc w 3 tekstach.");
  expect(hasButton("Cofnij", document.querySelector("[data-notice]") ?? document)).toBe(true);
});

test("„Cofnij” przywraca poprzednią treść jako nową wersję, a naciśnięte drugi raz niczego nie robi", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  // Tym razem razem z tytułem i streszczeniem.
  await click(section("meta")?.querySelector('header button[role="checkbox"]') ?? expect.fail("brak pola grupy"));
  expect(summary()).toBe("Do zamiany: 7 miejsc w 2 tekstach oraz 2 miejsca w tytułach i streszczeniach.");
  await click(button("Zamień 9 miejsc"));
  await until(() => result() !== "", "wynik zamiany");
  expect(result()).toContain("Zamieniono 7 miejsc w 2 tekstach oraz 1 tytuł i 1 streszczenie.");
  await settled();
  expect(server.library().works.r1?.title).toBe("Anna wraca");
  expect(server.library().works.r2?.synopsis).toBe("Anna liczy sygnały syreny.");
  const replaced = textOf(server, "r1");
  expect(replaced).toContain("Anna wstała");

  await click(noticeAction());
  await until(() => result().includes("Cofnięto zamianę"), "cofnięcie w oknie");
  expect(result()).toContain("Cofnięto zamianę w 2 tekstach, 1 tytule i 1 streszczeniu.");
  await settled();
  expect(textOf(server, "r1")).toBe(MGLA);
  expect(textOf(server, "r2")).toBe(SYRENA);
  expect(server.library().works.r1?.title).toBe("Marta wraca");
  expect(server.library().works.r2?.synopsis).toBe("Marta liczy sygnały syreny.");
  // Z historii nic nie znikło: jest wersja sprzed zamiany, wersja po niej i przywrócona.
  expect(server.history("r1")).toEqual([
    { origin: "editor", note: undefined, base: null, text: MGLA },
    { origin: "editor", note: "Zamiana w książce: „Marta” → „Anna” · 4 miejsca", base: "r-r1", text: replaced },
    { origin: "editor", note: "Cofnięto zamianę w książce: „Marta” → „Anna”", base: expect.any(String), text: MGLA },
  ]);
  expect(hasButton("Cofnij zamianę")).toBe(false);

  // Drugie „Cofnij” (komunikat już zniknął, więc z samej funkcji) niczego nie zapisuje.
  const before = server.log.length;
  const record = lastReplace(BOOK) ?? expect.fail("brak zapisu zamiany");
  await undoReplace(record);
  await undoReplace(record);
  await settled();
  expect(server.log.length).toBe(before);
  expect(noticeText()).toContain("Ta zamiana jest już cofnięta.");
  expect(textOf(server, "r1")).toBe(MGLA);
});

test("„Cofnij” nie rusza tekstu, który od zamiany zmienił się jeszcze raz, i mówi, który to", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  await applyAll();
  await settled();
  // Na innym urządzeniu autor dopisał zdanie w jednym z zamienionych rozdziałów.
  const later = `${textOf(server, "r2")} Dopisane potem.`;
  await server.remote(draft("work.revised", { workId: "r2", revisionId: "r2-later", baseRevisionId: server.library().works.r2?.headRevisionId, text: later, origin: "editor" }, "telefon"));
  await until(() => sync.getState().library.works.r2?.text === later, "zmiana z telefonu");

  await click(button("Cofnij zamianę"));
  await until(() => result().includes("Cofnięto zamianę"), "cofnięcie w oknie");
  expect(result()).toContain("Cofnięto zamianę w 1 tekście.");
  expect(result()).toContain("Bez zmian zostaje „Syrena”: od zamiany treść zmieniła się tam jeszcze raz, a cofnięcie zabrałoby nowsze słowa. Treść sprzed zamiany jest w historii zmian tekstu.");
  await settled();
  expect(textOf(server, "r1")).toBe(MGLA);
  expect(textOf(server, "r2")).toBe(later);
  expect(server.history("r2")).toHaveLength(3);
  // Komunikat o tym zostaje na ekranie, dopóki autor go nie zamknie, a po zamknięciu nie wraca spod niego
  // komunikat zamiany z „Cofnij”, które już nic by nie zrobiło.
  expect(noticeText()).toContain("Bez zmian zostaje „Syrena”");
  await click(button("Zamknij komunikat"));
  expect(noticeText()).toBe("");
});

test("otwarty edytor oddaje przed cofnięciem to, co autor dopisał po zamianie, więc ten tekst zostaje", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  await applyAll();
  await settled();
  await click(button("Gotowe"));
  // Autor wchodzi do zamienionego rozdziału, dopisuje słowo i od razu, zanim edytor zapisze, cofa zamianę z komunikatu.
  await visit("#/w/r1");
  await until(() => view() !== null, "edytor");
  await key("Nowe zdanie. ");
  await click(noticeAction());
  await until(() => noticeText().includes("Cofnięto zamianę"), "komunikat o cofnięciu");
  expect(noticeText()).toContain("Cofnięto zamianę w 1 tekście.");
  expect(noticeText()).toContain("Bez zmian zostaje „Marta wraca”");
  await settled();
  expect(textOf(server, "r1")).toBe(`Nowe zdanie. ${MGLA.replace("Marta wstała", "Anna wstała").replace("Martę", "Annę").replace("Marto", "Anno").replace("MARTA", "ANNA")}`);
  expect(textOf(server, "r2")).toBe(SYRENA);
  expect(server.library().works.r1?.conflict).toBeUndefined();
});

test("cofnięcie przy otwartym rozdziale: edytor pokazuje przywróconą treść, a dalsze pisanie jej nie odwraca", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  await applyAll();
  await settled();
  await click(button("Gotowe"));
  await visit("#/w/r1");
  await until(() => view() !== null, "edytor");
  const replaced = shown();
  expect(replaced).toContain("Anna wstała");
  // Autor niczego nie dopisał: cofnięcie z komunikatu podmienia treść także w otwartym edytorze.
  await click(noticeAction());
  await until(() => shown() === MGLA, "przywrócona treść w edytorze");
  await key("Dalej. ");
  await visit(ADDRESS);
  await settled();
  expect(textOf(server, "r1").replace("Dalej. ", "")).toBe(MGLA);
  // Dopisek po cofnięciu jest osobną wersją: nie zastąpił w kolejce wersji z cofnięciem.
  expect(server.history("r1").map((version) => [version.note, version.text.replace("Dalej. ", "")])).toEqual([
    [undefined, MGLA],
    ["Zamiana w książce: „Marta” → „Anna” · 4 miejsca", replaced],
    ["Cofnięto zamianę w książce: „Marta” → „Anna”", MGLA],
    [undefined, MGLA],
  ]);
  expect(server.library().works.r1?.conflict).toBeUndefined();
});

test("tekst zmieniony na innym urządzeniu między podglądem a zamianą zostaje nietknięty, a okno mówi, który to", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  expect(summary()).toBe("Do zamiany: 7 miejsc w 2 tekstach.");

  const other = "Syrena zamilkła. Marta przestała liczyć.";
  await server.remote(draft("work.revised", { workId: "r2", revisionId: "r2-2", baseRevisionId: "r-r2", text: other, origin: "editor" }, "telefon"));
  // Podgląd mówi o tym od razu i nie liczy tego tekstu.
  await until(() => section("text:r2")?.textContent?.includes("zmienił się od chwili szukania") === true, "oznaczenie zmienionego tekstu");
  expect(page()).toContain("1 tekst jest oznaczony poniżej i zostanie bez zmian.");
  expect(summary()).toBe("Do zamiany: 4 miejsca w 1 tekście.");

  await click(button("Zamień 4 miejsca"));
  await until(() => result() !== "", "wynik zamiany");
  expect(result()).toContain("Zamieniono 4 miejsca w 1 tekście.");
  const skipped = document.querySelector('[data-skipped="changed"]')?.textContent ?? "";
  expect(skipped).toContain("Zmieniły się od chwili szukania · 1");
  expect(skipped).toContain("„Syrena”");
  await settled();
  expect(textOf(server, "r2")).toBe(other);
  expect(server.history("r2")).toHaveLength(2);
  expect(textOf(server, "r1")).toContain("Anna wstała");
  expect(noticeText()).toContain("Nie wszystko dało się zamienić: okno zamiany mówi, co zostało.");
});

test("ponowne szukanie po zmianie tekstu obejmuje go zamianą i zostawia zamienniki wpisane w wierszach form", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await type(fieldOf(formItem("marty")), "Hanki");
  await type(fieldOf(formItem("marcie")), "Annie");
  await showPlaces();
  const other = "Syrena zamilkła. Marta przestała liczyć, a Marty nie było.";
  await server.remote(draft("work.revised", { workId: "r2", revisionId: "r2-2", baseRevisionId: "r-r2", text: other, origin: "editor" }, "telefon"));
  await until(() => section("text:r2")?.textContent?.includes("zmienił się od chwili szukania") === true, "oznaczenie zmienionego tekstu");
  expect(page()).toContain("Żeby objąć zamianą tekst, który się zmienił, wróć do form i wyszukaj jeszcze raz.");

  await click(button("Formy"));
  const rows = [
    ["marta", true, "Anna", false],
    ["marty", true, "Hanki", false],
    ["martę", true, "Annę", true],
    ["marto", true, "Anno", true],
    ["marcie", true, "Annie", false],
  ];
  // Powrót do form niczego nie gubi, a „Szukaj” czyta teksty od nowa: „Marty” pada teraz raz, więc wiersz
  // stoi niżej, ale zamiennik wpisany przez autora został przy nim.
  expect(forms()).toEqual(rows);
  await click(searchButton());
  expect(forms()).toEqual([rows[0], rows[2], rows[3], rows[1], rows[4]]);
  expect(formItem("marty").textContent).toContain("1 miejsce");
  await showPlaces();
  expect(section("text:r2")?.textContent).not.toContain("zmienił się od chwili szukania");
  expect(places("text:r2")).toEqual(["Marta Anna przestała liczyć, a Marty nie było.", "Marta przestała liczyć, a Marty Hanki nie było."]);
  await applyAll();
  await settled();
  expect(textOf(server, "r2")).toBe("Syrena zamilkła. Anna przestała liczyć, a Hanki nie było.");
  expect(server.library().works.r2?.conflict).toBeUndefined();

  // Inne słowo to inne wiersze: zamienniki wpisane przy poprzednim nie przechodzą na nowe.
  await click(button("Nowa zamiana"));
  await search("Latarnik", "Bosman");
  expect(forms()).toEqual([["latarnik", true, "Bosman", false]]);
});

test("odznaczone miejsce zostaje odznaczone po powrocie do form, a okno zamknięte w połowie wraca tam, gdzie autor skończył", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await type(fieldOf(formItem("marty")), "Hanki");
  await click(toggleOf(formItem("marto")));
  await showPlaces();
  const marks = (id: string) => boxes(section(id)).map((box) => box.getAttribute("aria-checked") === "true");
  expect(marks("text:r1")).toEqual([true, true, true]);
  expect(marks("meta")).toEqual([false, false]);
  // Autor odznacza jedno miejsce w rozdziale i zaznacza tytuł.
  await click(boxes(section("text:r1"))[1] ?? expect.fail("brak miejsca"));
  await click(boxes(section("meta"))[0] ?? expect.fail("brak tytułu"));
  expect(summary()).toBe("Do zamiany: 5 miejsc w 2 tekstach oraz 1 miejsce w tytułach i streszczeniach.");

  // Wraca do form po poprawkę zamiennika i włącza jeszcze jedną formę: to, co już ustawił w miejscach, zostaje,
  // a miejsca nowej formy przychodzą zaznaczone.
  await click(button("Formy"));
  await type(fieldOf(formItem("marty")), "Anny");
  await click(toggleOf(formItem("marto")));
  await showPlaces();
  expect(places("text:r1")).toEqual(["Marta Anna wstała przed świtem.", "Latarnik widział Martę z daleka.", "— Marto Anno! — zawołał.", "MARTA ANNA NIE ODPOWIEDZIAŁA."]);
  expect(marks("text:r1")).toEqual([true, false, true, true]);
  expect(marks("meta")).toEqual([true, false]);
  expect(places("text:r2")[1]).toBe("Nikt nie znał Marty Anny lepiej niż on.");
  const chosen = "Do zamiany: 6 miejsc w 2 tekstach oraz 1 miejsce w tytułach i streszczeniach.";
  expect(summary()).toBe(chosen);

  // Okno zamyka też Esc i kliknięcie obok: otwarte ponownie stoi na tej samej liście miejsc, z tym samym zaznaczeniem.
  const close = () => click(button("Zamknij", document.querySelector('[role="dialog"]') ?? expect.fail("brak okna")));
  const reopen = () => menu(more(), "Znajdź i zamień w książce");
  await close();
  expect(summary()).toBe("");
  expect(server.posted).toEqual([]);
  await reopen();
  await until(() => summary() !== "", "podgląd miejsc po powrocie");
  expect(summary()).toBe(chosen);
  expect(marks("text:r1")).toEqual([true, false, true, true]);
  expect(marks("meta")).toEqual([true, false]);
  // Formy też są, jak były: pola, zamiennik wpisany ręcznie i propozycje.
  await click(button("Formy"));
  expect(findField()?.value).toBe("Marta");
  expect(withField()?.value).toBe("Anna");
  expect(forms()).toEqual([
    ["marta", true, "Anna", false],
    ["marty", true, "Anny", false],
    ["martę", true, "Annę", true],
    // Wyłączona i włączona z powrotem: zamiennik dalej jest propozycją narzędzia.
    ["marto", true, "Anno", true],
    ["marcie", false, "", false],
  ]);
  await close();
  await reopen();
  await until(() => findField() !== null, "formy po powrocie");
  expect(forms()[1]).toEqual(["marty", true, "Anny", false]);

  await showPlaces();
  expect(summary()).toBe(chosen);
  await click(button("Zamień 7 miejsc"));
  await until(() => result() !== "", "wynik zamiany");
  expect(result()).toContain("Zamieniono 6 miejsc w 2 tekstach oraz 1 tytuł.");
  await settled();
  expect(textOf(server, "r1")).toBe("Anna wstała przed świtem. Latarnik widział Martę z daleka.\n\n— Anno! — zawołał. ANNA NIE ODPOWIEDZIAŁA.");
  expect(server.library().works.r1?.title).toBe("Anna wraca");
  expect(server.library().works.r2?.synopsis).toBe("Marta liczy sygnały syreny.");

  // Po zamianie nie ma do czego wracać: okno otwiera się z pustym formularzem i ostatnią zamianą nad nim.
  await close();
  await reopen();
  await until(() => findField() !== null, "pusty formularz");
  expect(findField()?.value).toBe("");
  expect(withField()?.value).toBe("");
  expect(formItems()).toEqual([]);
  expect(page()).toContain("Ostatnia zamiana");
  // „Szczegóły” ostatniej zamiany obejrzane w połowie następnej niczego z niej nie gubią.
  await search("Latarnik", "Bosman");
  await click(button("Szczegóły"));
  expect(result()).toContain("Zamieniono 6 miejsc w 2 tekstach oraz 1 tytuł.");
  await close();
  await reopen();
  await until(() => findField() !== null, "formularz po szczegółach");
  expect(findField()?.value).toBe("Latarnik");
  expect(forms()).toEqual([["latarnik", true, "Bosman", false]]);
});

test("bez połączenia zamiana to zwykłe zmiany w kolejce: wersja sprzed zamiany i wersja po niej docierają osobno", async () => {
  const server = book();
  await openWork(server.backend, "r3");
  await server.link("offline");
  // Autor dopisuje zdanie w rozdziale i wychodzi do książki: ten zapis czeka w kolejce, gdy przychodzi zamiana.
  await key("Marta nie spała. ");
  await visit(ADDRESS);
  await until(() => sync.getState().pendingCount === 1, "dopisek w kolejce");
  const typed = sync.getState().library.works.r3?.headRevisionId ?? "";

  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  expect(summary()).toBe("Do zamiany: 8 miejsc w 3 tekstach. Nie ma połączenia: zmiany dotrą na serwer, gdy wróci.");
  await applyAll();
  expect(result()).toContain("Zamieniono 8 miejsc w 3 tekstach.");
  expect(sync.getState().pendingCount).toBe(4);
  expect(server.posted).toEqual([]);
  expect(sync.getState().library.works.r3?.text).toBe("Anna nie spała. Sztorm przyszedł w nocy. Latarnik myślał o Marcie, a w marcie padało bez przerwy.");

  // Zaraz potem autor pisze dalej w ostatnim zamienionym rozdziale: ten zapis nie może zastąpić w kolejce wersji z zamianą.
  await click(button("Gotowe"));
  await visit("#/w/r3");
  await until(() => view() !== null, "edytor");
  await key("Jeszcze jedno. ");
  await visit(ADDRESS);
  await until(() => sync.getState().pendingCount === 5, "drugi dopisek w kolejce");

  await server.link("online");
  await settled();
  const versions = server.history("r3");
  expect(versions.map((version) => version.note)).toEqual([undefined, undefined, "Zamiana w książce: „Marta” → „Anna” · 1 miejsce", undefined]);
  expect(versions[1]?.text).toBe(`Marta nie spała. ${SZTORM}`);
  expect(versions[2]?.text).toBe(`Anna nie spała. ${SZTORM}`);
  expect(versions[3]?.text.replace("Jeszcze jedno. ", "")).toBe(`Anna nie spała. ${SZTORM}`);
  // Wersja z zamianą stoi na wersji, którą autor miał przed nią, a nie zamiast niej.
  expect(server.history("r3")[2]?.base).toBe(typed);
  for (const id of ["r1", "r2", "r3"]) expect(server.library().works[id]?.conflict).toBeUndefined();
  expect(textOf(server, "r1")).toContain("Anna wstała");
});

test("zamiana, po której tekst nie zmieściłby się w bibliotece, zostawia go nietkniętym i mówi dlaczego", async () => {
  const filler = ". ".repeat((MAX_TEXT - 60) / 2);
  const long = `Marta czeka.${filler}Marta wraca.`;
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: BOOK, kind: "book" }), created("d1", "Długi rozdział", long, { shelf: BOOK }), created("d2", "Krótki", "Marta śpi.", { shelf: BOOK }));
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Marta Anna Wiktoria z Latarni");
  await showPlaces();
  await until(() => section("text:d1")?.textContent?.includes("byłby za długi") === true, "oznaczenie za długiego tekstu");
  expect(section("text:d1")?.textContent).toMatch(/jeden tekst mieści najwyżej 2\s000\s000 znaków/);
  expect(summary()).toBe("Do zamiany: 1 miejsce w 1 tekście.");
  // Jedno miejsce mniej i rozdział się mieści: oznaczenie znika.
  await click(boxes(section("text:d1"))[1] ?? expect.fail("brak miejsca"));
  expect(section("text:d1")?.textContent).not.toContain("byłby za długi");
  expect(summary()).toBe("Do zamiany: 2 miejsca w 2 tekstach.");
  await click(boxes(section("text:d1"))[1] ?? expect.fail("brak miejsca"));

  await click(button("Zamień 1 miejsce"));
  await until(() => result() !== "", "wynik zamiany");
  expect(result()).toContain("Zamieniono 1 miejsce w 1 tekście.");
  const skipped = document.querySelector('[data-skipped="too-long"]')?.textContent ?? "";
  expect(skipped).toContain("Byłyby za długie · 1");
  expect(skipped).toContain("„Długi rozdział”");
  expect(skipped).toMatch(/Jeden tekst mieści najwyżej 2\s000\s000 znaków/);
  await settled();
  expect(textOf(server, "d1")).toBe(long);
  expect(server.history("d1")).toHaveLength(1);
  expect(textOf(server, "d2")).toBe("Marta Anna Wiktoria z Latarni śpi.");
}, 60_000);

test("forma, która pada trzysta razy w jednym rozdziale: lista się rozwija, a zamiana trafia w każde miejsce", async () => {
  const text = Array.from({ length: 300 }, (_, index) => `Zdanie ${index + 1}, w którym Marta liczy fale.`).join(" ");
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: BOOK, kind: "book" }), created("j1", "Jedyny rozdział", text, { shelf: BOOK }));
  await launch(server.backend, ADDRESS);
  await openWindow();
  expect(page()).toContain("Rękopis: 1 rozdział.");
  await search("Marta", "Anna");
  expect(forms()).toEqual([["marta", true, "Anna", false]]);
  expect(formItem("marta").textContent).toContain("300 miejsc");
  await showPlaces();
  expect(page()).toContain("300 miejsc w 1 tekście.");
  expect(places("text:j1")).toHaveLength(30);
  await click(button("Pokaż wszystkie miejsca (300)"));
  expect(places("text:j1")).toHaveLength(300);
  expect(places("text:j1")[299]).toBe("Zdanie 300, w którym Marta Anna liczy fale.");
  // Odznaczenie całego rozdziału i zaznaczenie z powrotem jednym polem.
  const all = section("text:j1")?.querySelector('header button[role="checkbox"]') ?? expect.fail("brak pola rozdziału");
  await click(all);
  expect(summary()).toBe("Nie zaznaczono żadnego miejsca.");
  expect(button("Zamień").disabled).toBe(true);
  await click(all);
  await click(button("Zamień 300 miejsc"));
  await until(() => result() !== "", "wynik zamiany");
  await settled();
  expect(textOf(server, "j1").match(/Anna/g)).toHaveLength(300);
  expect(textOf(server, "j1")).not.toContain("Marta");
  expect(server.history("j1").at(-1)?.note).toBe("Zamiana w książce: „Marta” → „Anna” · 300 miejsc");
});

test("słowo, którego w książce nie ma, i zamiennik taki sam jak oryginał niczego nie zmieniają", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Kornelia", "Anna");
  expect(document.querySelector('[data-testid="replace-empty"]')?.textContent).toContain("W książce nie ma słowa „Kornelia” ani żadnej jego formy. Szukanie objęło rozdziały rękopisu, razem z tytułami i streszczeniami. Notatki i teksty odłożone włącza się wyżej.");
  expect(hasButton("Pokaż miejsca")).toBe(false);
  // Zmiana zapytania chowa stary wynik, dopóki autor nie wyszuka od nowa.
  await type(findField(), "pani Kornelia");
  expect(document.querySelector('[data-testid="replace-empty"]')).toBeNull();
  await click(searchButton());
  expect(document.querySelector('[data-testid="replace-empty"]')?.textContent).toContain("W książce nie ma frazy „pani Kornelia”. Fraza jest szukana dosłownie, całymi słowami.");
  // Z notatkami: zdanie mówi, gdzie szukano i co jeszcze zostało do włączenia.
  await click(document.querySelectorAll('form button[role="switch"]')[1] ?? expect.fail("brak przełącznika notatek"));
  await click(searchButton());
  expect(document.querySelector('[data-testid="replace-empty"]')?.textContent).toContain("Szukanie objęło rozdziały rękopisu i notatki, razem z tytułami i streszczeniami. Teksty odłożone włącza się wyżej.");
  await click(document.querySelectorAll('form button[role="switch"]')[1] ?? expect.fail("brak przełącznika notatek"));

  await search("Marta", "Marta");
  // Propozycje policzone z takiego zamiennika to te same formy.
  expect(forms().slice(0, 2)).toEqual([
    ["marta", true, "Marta", false],
    ["marty", true, "Marty", true],
  ]);
  await showPlaces();
  expect(document.querySelector('[data-testid="replace-nothing"]')?.textContent).toBe("Nic by się nie zmieniło: w każdym znalezionym miejscu (9) stoi już to, na co chcesz zamienić.");
  expect(hasButton(/^Zamień/)).toBe(false);
  expect(server.posted).toEqual([]);
});

test("zamiennik ze znakami Markdownu wchodzi znak w znak, a notatki i teksty odłożone tylko po włączeniu", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  const switches = () => [...document.querySelectorAll<HTMLButtonElement>('form button[role="switch"]')];
  await type(findField(), "Marta");
  await type(withField(), "*An$&na*_[x](y)");
  // Drugi i trzeci przełącznik formularza: notatki i odłożone.
  await click(switches()[1] ?? expect.fail("brak przełącznika notatek"));
  await click(switches()[2] ?? expect.fail("brak przełącznika odłożonych"));
  await click(searchButton());
  // Z takiego zamiennika nie da się policzyć końcówek: pozostałe formy czekają na autora.
  expect(forms()).toEqual([
    ["marta", true, "*An$&na*_[x](y)", false],
    ["marty", false, "", false],
    ["martę", false, "", false],
    ["marto", false, "", false],
    ["marcie", false, "", false],
  ]);
  expect(formItem("marta").textContent).toContain("7 miejsc");
  await showPlaces();
  expect(section("text:n1")?.textContent).toContain("Postacienotatka1 z 1");
  expect(section("text:c1")?.textContent).toContain("Scena w porcieodłożony1 z 1");
  expect(summary()).toBe("Do zamiany: 5 miejsc w 4 tekstach.");
  await applyAll();
  await settled();
  expect(textOf(server, "n1")).toBe("*An$&na*_[x](y): córka latarnika.");
  expect(textOf(server, "c1")).toBe("*An$&na*_[x](y) czekała w porcie.");
  expect(textOf(server, "r1")).toBe("*An$&na*_[x](y) wstała przed świtem. Latarnik widział Martę z daleka.\n\n— Marto! — zawołał. *AN$&NA*_[X](Y) NIE ODPOWIEDZIAŁA.");
});

test("fraza jest szukana dosłownie, a z rozróżnianiem wielkości liter zamieniany jest tylko wskazany zapis", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    created("f1", "Ogród", "Pan Kowalski hodował róże. Róża, jego córka, mówiła, że pan Kowalski kocha każdą różę bardziej niż ją. RÓŻA KWITNIE. Róży to nie bawiło.", { shelf: BOOK }),
  );
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("pan Kowalski", "pan Nowak");
  expect(page()).toContain("Fraza „pan Kowalski” · 2 miejsca");
  expect(forms()).toEqual([["pan kowalski", true, "pan Nowak", false]]);
  await showPlaces();
  expect(places("text:f1")).toEqual(["Pan Kowalski Pan Nowak hodował róże.", "Róża, jego córka, mówiła, że pan Kowalski pan Nowak kocha każdą różę bardziej niż ją."]);
  await applyAll();
  await settled();
  expect(textOf(server, "f1")).toContain("Pan Nowak hodował róże. Róża, jego córka, mówiła, że pan Nowak kocha");
  expect(server.history("f1").at(-1)?.note).toBe("Zamiana w książce: „pan Kowalski” → „pan Nowak” · 2 miejsca");

  // Nowa zamiana: poprzednia stoi nad formularzem z własnym cofnięciem, więc jej komunikat u dołu ekranu
  // ustępuje (na telefonie zasłaniałby przycisk „Szukaj”).
  expect(noticeText()).toContain("Zamieniono 2 miejsca w 1 tekście.");
  await click(button("Nowa zamiana"));
  expect(page()).toContain("„pan Kowalski” → „pan Nowak”. Zamieniono 2 miejsca w 1 tekście.");
  expect(hasButton("Cofnij zamianę")).toBe(true);
  expect(noticeText()).toBe("");
  // Imię, które jest też zwykłym słowem: z rozróżnianiem wielkości liter każdy zapis ma własny wiersz.
  await type(findField(), "Róża");
  await type(withField(), "Lilia");
  await click(document.querySelector('form button[role="switch"]') ?? expect.fail("brak przełącznika wielkości liter"));
  await click(searchButton());
  expect(forms()).toEqual([
    ["Róża", true, "Lilia", false],
    ["RÓŻA", false, "LILIA", true],
    ["róże", false, "", false],
    ["różę", false, "lilię", true],
    // „Lilii” nie da się policzyć z „Lilia” bez zgadywania: tę formę wpisuje autor.
    ["Róży", false, "", false],
  ]);
  await type(fieldOf(formItem("Róży")), "Lilii");
  await showPlaces();
  expect(summary()).toBe("Do zamiany: 2 miejsca w 1 tekście.");
  await applyAll();
  await settled();
  expect(textOf(server, "f1")).toBe("Pan Nowak hodował róże. Lilia, jego córka, mówiła, że pan Nowak kocha każdą różę bardziej niż ją. RÓŻA KWITNIE. Lilii to nie bawiło.");
});

test("okno otwarte ponownie pamięta ostatnią zamianę tej książki i pozwala ją cofnąć", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await search("Marta", "Anna");
  await showPlaces();
  await applyAll();
  await settled();
  await click(button("Gotowe"));
  // Po zamknięciu okna komunikat z „Cofnij” zostaje na ekranie.
  expect(hasButton("Cofnij", document.querySelector("[data-notice]") ?? document)).toBe(true);
  // Zamiana, która niczego nie zmieniła (tekst jest już inny, niż był przy szukaniu), nie zastępuje ostatniej.
  const first = lastReplace(BOOK);
  const stale = await runReplace({
    shelf: BOOK,
    label: { from: "Sztorm", to: "Szkwał" },
    items: [{ source: { id: "text:r3", kind: "text", workId: "r3", role: "manuscript", number: 3, title: "Sztorm", text: "Sztorm przeszedł bokiem.", conflicted: false }, edits: [{ from: 0, to: 6, text: "Szkwał" }] }],
  });
  expect(stale?.changes).toEqual([]);
  expect(stale?.skipped.map((entry) => entry.why)).toEqual(["changed"]);
  expect(lastReplace(BOOK)).toBe(first);
  expect(textOf(server, "r3")).toBe(SZTORM);

  await openWindow();
  // Okno pokazuje ostatnią zamianę nad formularzem, więc komunikat ustępuje.
  expect(page()).toContain("„Marta” → „Anna”. Zamieniono 7 miejsc w 2 tekstach.");
  await until(() => noticeText() === "", "komunikat ustąpił");
  await click(button("Szczegóły"));
  expect(result()).toContain("Zamieniono 7 miejsc w 2 tekstach.");
  await click(button("Cofnij zamianę"));
  await until(() => result().includes("Cofnięto zamianę w 2 tekstach."), "cofnięcie");
  expect(noticeText()).toContain("Cofnięto zamianę w 2 tekstach.");
  expect(hasButton("Cofnij", document.querySelector("[data-notice]") ?? document)).toBe(false);
  await settled();
  expect(textOf(server, "r1")).toBe(MGLA);
  expect(textOf(server, "r2")).toBe(SYRENA);
  // Po cofnięciu okno nie proponuje już tej zamiany nad formularzem.
  await click(button("Nowa zamiana"));
  expect(page()).not.toContain("Ostatnia zamiana");
});

test("liczebniki w zdaniach o zamianie i granice długości zgodne z biblioteką", () => {
  const change = (kind: Change["source"]["kind"], places: number): Change => ({ source: { id: `${kind}:x`, kind, workId: "x", role: "manuscript", number: 1, title: "Mgła", text: "", conflicted: false }, before: "", after: "", places });
  const texts = (count: number, places: number) => Array.from({ length: count }, (_, index) => change("text", index === 0 ? places - (count - 1) : 1));
  expect(changesLine(texts(1, 1))).toBe("Zamieniono 1 miejsce w 1 tekście.");
  expect(changesLine(texts(2, 2))).toBe("Zamieniono 2 miejsca w 2 tekstach.");
  expect(changesLine(texts(4, 4))).toBe("Zamieniono 4 miejsca w 4 tekstach.");
  expect(changesLine(texts(5, 5))).toBe("Zamieniono 5 miejsc w 5 tekstach.");
  expect(changesLine(texts(12, 12))).toBe("Zamieniono 12 miejsc w 12 tekstach.");
  expect(changesLine(texts(22, 22))).toBe("Zamieniono 22 miejsca w 22 tekstach.");
  expect(changesLine(texts(3, 12_400))).toMatch(/^Zamieniono 12\s400 miejsc w 3 tekstach\.$/);
  expect(changesLine([...texts(1, 3), change("title", 1), change("title", 1), change("synopsis", 1)])).toBe("Zamieniono 3 miejsca w 1 tekście oraz 2 tytuły i 1 streszczenie.");
  expect(changesLine(Array.from({ length: 5 }, () => change("title", 1)))).toBe("Zamieniono 5 tytułów.");
  expect(changesLine(Array.from({ length: 22 }, () => change("synopsis", 1)))).toBe("Zamieniono 22 streszczenia.");
  expect(changesLine([])).toBe("Zamiana niczego nie zmieniła.");
  expect(undoLine({ restored: texts(1, 1), left: [] })).toBe("Cofnięto zamianę w 1 tekście.");
  expect(undoLine({ restored: [...texts(22, 22), change("title", 1), ...Array.from({ length: 5 }, () => change("synopsis", 1))], left: [] })).toBe("Cofnięto zamianę w 22 tekstach, 1 tytule i 5 streszczeniach.");
  expect(undoLine({ restored: [], left: [] })).toBe("Nie było czego cofać: żaden tekst nie ma już treści z tej zamiany.");
  expect(undoLine({ restored: [], left: [change("title", 1), change("text", 1)] })).toEqual({
    text: "Bez zmian zostają tytuł tekstu „Mgła”, „Mgła”: od zamiany treść zmieniła się tam jeszcze raz, a cofnięcie zabrałoby nowsze słowa. Treść sprzed zamiany jest w historii zmian tekstu.",
    sticky: true,
  });

  // Granice, przy których okno samo odmawia, są tymi, przy których odmawia biblioteka.
  const library = { ...emptyLibrary(), works: { x: { id: "x", title: "", shelf: BOOK, date: null, tags: [], text: "", headRevisionId: "r", revisionCount: 1, createdAt: "", updatedAt: "", trashed: false } } };
  const refusal = (payload: object) => validate(library, draft("work.updated", { workId: "x", ...payload }), true);
  expect(refusal({ title: "a".repeat(TITLE_LIMIT) })).toBeNull();
  expect(refusal({ title: "a".repeat(TITLE_LIMIT + 1) })).not.toBeNull();
  expect(refusal({ synopsis: "a".repeat(SYNOPSIS_LIMIT) })).toBeNull();
  expect(refusal({ synopsis: "a".repeat(SYNOPSIS_LIMIT + 1) })).not.toBeNull();
});

test("w historii zmian wersja z zamiany stoi osobno, z opisem, a nie w środku sesji pisania", () => {
  const rev = (id: string, at: string, extra: object = {}) => ({ id, seq: 0, at, device: "Mac", origin: "editor" as const, words: 1, chars: 1, ...extra });
  const sessions = groupSessions([
    rev("f", "2026-12-20T10:31:00"),
    rev("e", "2026-12-20T10:30:00", { note: "Cofnięto zamianę w książce: „Marta” → „Anna”" }),
    rev("d", "2026-12-20T10:29:00", { note: "Zamiana w książce: „Marta” → „Anna” · 3 miejsca" }),
    rev("c", "2026-12-20T10:20:00"),
    rev("b", "2026-12-20T10:10:00"),
  ]);
  expect(sessions.map((session) => session.revisions.map((revision) => revision.id))).toEqual([["f"], ["e"], ["d"], ["c", "b"]]);
});

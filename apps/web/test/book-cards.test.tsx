import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_ALIASES, castOf, manuscript } from "@skryba/core";
import { aliasesFrom, cardChanges, cardDraft } from "../src/components/CardFields.tsx";
import { castSummary } from "../src/views/BookNotes.tsx";
import { button, choose, click, created, draft, fakeServer, hasButton, host, launch, menu, page, settled, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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
const book = `#/z/${encodeURIComponent(BOOK)}`;
const chapter = (id: string, title: string, text: string, extra: object = {}) => created(id, title, text, { shelf: BOOK, ...extra });
const note = (id: string, title: string, text: string, extra: object = {}) => created(id, title, text, { shelf: BOOK, role: "note", ...extra });

const MGLA = "Witold wyszedł przed świtem. Nikt nie widział Witolda na dworcu, choć pani Lena dała Witoldowi klucz.";
const SZTORM = "Lena czekała. Na dworcu było pusto, a w kantorze paliło się światło.";
const CISZA = "Rano nie przyszedł nikt.";

function seed(server: ReturnType<typeof fakeServer>, ...more: Parameters<typeof server.seed>): void {
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    chapter("r1", "Mgła", MGLA),
    chapter("r2", "Sztorm", SZTORM),
    chapter("r3", "Cisza", CISZA),
    draft("shelf.set", { shelf: BOOK, outline: [{ work: "r1" }, { work: "r2" }, { work: "r3" }] }),
    ...more,
  );
}

const library = () => sync.getState().library;
const tab = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent?.trim().startsWith(name));
/** Zakładki Radix przełączają się na naciśnięcie, nie na kliknięcie. */
const openTab = (name: string) => act(async () => void tab(name)?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
const section = (name: string) => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
const rows = (name: string) => [...(section(name)?.querySelectorAll<HTMLElement>("ul > li") ?? [])];
/** Tytuł wiersza: na karcie cały odnośnik, w zwykłej notatce jego pierwszy wiersz. */
const titleOf = (item: Element) => (item.querySelector("a span") ?? item.querySelector("a"))?.textContent?.trim();
const names = (name: string) => rows(name).map(titleOf);
const row = (name: string, title: string) => rows(name).find((item) => titleOf(item) === title) as HTMLElement;
const links = (scope: Element) => [...scope.querySelectorAll<HTMLAnchorElement>('a[href*="?m="]')].map((link) => [link.textContent?.replace(/\s+/g, " ").trim(), link.getAttribute("href")]);
const opened = () => decodeURIComponent(/^#\/w\/([^?]+)/.exec(location.hash)?.[1] ?? "");
const more = () => host.querySelector('button[aria-label="Więcej działań"]');
const submit = (form: HTMLFormElement | null | undefined) =>
  act(async () => {
    if (!form) throw new Error("Brak formularza");
    form.requestSubmit();
  });
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.replace(/\s+/g, " ").trim());
const openMenu = (trigger: Element | null | undefined) => act(async () => void trigger?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));

async function notes(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, book);
  await until(() => tab("Notatki") !== undefined, "widok książki");
  await openTab("Notatki");
  await until(() => section("Postaci") !== null, "zakładka notatek");
}

test("notatki książki: postaci, miejsca i pozostałe notatki stoją osobno, a karta mówi, gdzie jej nazwa pada", async () => {
  const server = fakeServer();
  seed(
    server,
    note("n1", "Zasady świata", "Kurs ustala się rano."),
    note("k1", "Witold", "Mówi powoli.", { card: "character" }),
    note("k2", "Lena", "", { card: "character", aliases: ["pani Lena"] }),
    note("k3", "Dworzec", "", { card: "place", aliases: ["dworzec"] }),
    note("k4", "Sąsiadka", "Jeszcze jej nie ma.", { card: "character" }),
    note("k5", "Rynek", "", { card: "place" }),
    draft("work.updated", { workId: "k1", synopsis: "Klient kantoru." }),
  );
  await notes(server);
  expect(tab("Notatki")?.textContent).toContain("6");
  expect(names("Postaci")).toEqual(["Lena", "Sąsiadka", "Witold"]);
  expect(names("Miejsca")).toEqual(["Dworzec", "Rynek"]);
  expect(names("Pozostałe notatki")).toEqual(["Zasady świata"]);

  // Odmiana liczy się jak mianownik; rozdział otwiera się w pierwszym takim miejscu.
  const witold = row("Postaci", "Witold");
  expect(witold.textContent).toContain("Klient kantoru.");
  expect(witold.textContent).toContain("W rękopisie: 3 razy w 1 rozdziale");
  expect(links(witold)).toEqual([["1. Mgła", `#/w/r1?m=${MGLA.indexOf("Witold")}`]]);

  // „pani Lena” to jedno miejsce razem z samą „Leną”, a nie dwa.
  const lena = row("Postaci", "Lena");
  expect(lena.textContent).toContain("pani Lena");
  expect(lena.textContent).toContain("W rękopisie: 2 razy w 2 rozdziałach");
  expect(links(lena)).toEqual([
    ["1. Mgła", `#/w/r1?m=${MGLA.indexOf("pani Lena")}`],
    ["2. Sztorm", `#/w/r2?m=0`],
  ]);
  expect(lena.textContent).toContain("Pierwszy raz: 1. Mgła");
  expect(lena.textContent).toContain("Ostatni raz: 2. Sztorm");

  // Nazwa dopisana małą literą liczy także „na dworcu”.
  expect(row("Miejsca", "Dworzec").textContent).toContain("W rękopisie: 2 razy w 2 rozdziałach");
  // Postać i miejsce, których w rękopisie nie ma.
  expect(row("Postaci", "Sąsiadka").textContent).toContain("Nie pada jeszcze w rękopisie.");
  expect(links(row("Postaci", "Sąsiadka"))).toEqual([]);
  expect(row("Miejsca", "Rynek").textContent).toContain("Nie pada jeszcze w rękopisie.");

  // Odnośnik stawia kursor tam, gdzie nazwa pada.
  await visit(`#/w/r1?m=${MGLA.indexOf("pani Lena")}`);
  await until(() => view() !== null, "edytor");
  await until(() => view()?.state.selection.main.head === MGLA.indexOf("pani Lena"), "kursor na nazwie");
});

test("„Nowa postać” i „Nowe miejsce”: karta z nazwą zostaje na liście, a pusta, opuszczona od razu, znika jak pusta notatka", async () => {
  const server = fakeServer();
  seed(server);
  await notes(server);
  // Książka bez kart: każda część mówi, do czego służy, i niczego nie liczy.
  expect(section("Postaci")?.textContent).toContain("Karta postaci to notatka z imieniem w tytule.");
  expect(section("Miejsca")?.textContent).toContain("Karta miejsca to notatka z nazwą w tytule.");

  const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  await type(field("Nazwa nowej postaci"), "  Witold ");
  await submit(field("Nazwa nowej postaci")?.form);
  expect(names("Postaci")).toEqual(["Witold"]);
  // Autor zostaje na liście z pustym polem: następna postać to tylko imię i Enter.
  expect(location.hash).toBe(book);
  expect(field("Nazwa nowej postaci")?.value).toBe("");
  expect(row("Postaci", "Witold").textContent).toContain("W rękopisie: 3 razy w 1 rozdziale");

  await type(field("Nazwa nowego miejsca"), "Dworzec");
  await click(button("Nowe miejsce"));
  expect(names("Miejsca")).toEqual(["Dworzec"]);
  await settled();
  const made = Object.values(server.library().works).filter((work) => work.card);
  expect(made.map((work) => [work.title, work.card, work.role, work.text])).toEqual([
    ["Witold", "character", "note", ""],
    ["Dworzec", "place", "note", ""],
  ]);

  // Bez nazwy karta otwiera się od razu, pusta: bez szablonu.
  await click(button("Nowa postać"));
  await until(() => view() !== null && opened() !== "", "pusta karta w edytorze");
  const blank = opened();
  expect(library().works[blank]).toMatchObject({ card: "character", role: "note", title: "", text: "" });
  // Wyjście bez słowa: pusta karta trafia do kosza tak samo jak pusta notatka, a kosz jej nie pokazuje.
  await visit(book);
  await until(() => library().works[blank]?.trashed === true, "pusta karta w koszu");
  await settled();
  expect(server.log.at(-1)).toMatchObject({ type: "work.trashed", payload: { workId: blank, ifBlank: true } });
  await openTab("Notatki");
  expect(names("Postaci")).toEqual(["Witold"]);
  await visit("#/ustawienia/kosz");
  await until(() => page().includes("Kosz jest pusty"), "pusty kosz");
});

test("pusta karta, której autor nadał tytuł, zostaje", async () => {
  const server = fakeServer();
  seed(server);
  await notes(server);
  await click(button("Nowe miejsce"));
  await until(() => view() !== null && opened() !== "", "pusta karta w edytorze");
  const id = opened();
  const title = host.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]');
  await type(title, "Dworzec");
  await act(async () => void title?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  await visit(book);
  await until(() => tab("Notatki") !== undefined, "widok książki");
  await openTab("Notatki");
  expect(library().works[id]?.trashed).toBe(false);
  expect(names("Miejsca")).toEqual(["Dworzec"]);
});

test("szczegóły tekstu: notatka staje się kartą i wraca do zwykłej notatki, a inne nazwy mają granicę", async () => {
  const server = fakeServer();
  seed(server, note("n1", "Witold", "Mówi powoli."), chapter("r4", "Port", "Na Witka nikt nie czekał."));
  await launch(server.backend, "#/w/n1");
  await until(() => view() !== null, "edytor");
  await menu(more(), "Szczegóły tekstu");
  const kind = () => document.querySelector<HTMLElement>("#work-card");
  const aliases = () => document.querySelector<HTMLInputElement>("#work-aliases");
  await until(() => kind() !== null, "blok karty w szczegółach");
  // Zwykła notatka nie pyta o inne nazwy.
  expect(aliases()).toBeNull();

  await choose(kind(), "Karta postaci");
  await until(() => aliases() !== null, "pole innych nazw");
  // Za dużo nazw: okno zostaje otwarte z uwagą przy polu i nic nie wychodzi.
  const sent = server.posted.length;
  await type(aliases(), Array.from({ length: MAX_ALIASES + 1 }, (_, index) => `Imię ${index + 1}`).join(", "));
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Karta mieści najwyżej 20 innych nazw, każdą do 100 znaków.");
  await submit(aliases()?.form);
  expect(aliases()).not.toBeNull();
  expect(server.posted).toHaveLength(sent);

  // Równo tyle, ile wolno, wchodzi.
  await type(aliases(), "Witek,  pan   Kowalski , Witek,");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await submit(aliases()?.form);
  await until(() => kind() === null, "zamknięcie okna");
  await settled();
  expect(server.library().works.n1).toMatchObject({ card: "character", aliases: ["Witek", "pan Kowalski"], role: "note" });
  expect(server.log.at(-1)?.payload).toEqual({ workId: "n1", card: "character", aliases: ["Witek", "pan Kowalski"] });

  // Karta w notatkach książki liczy także inną nazwę.
  await visit(book);
  await until(() => tab("Notatki") !== undefined, "widok książki");
  await openTab("Notatki");
  expect(row("Postaci", "Witold").textContent).toContain("W rękopisie: 4 razy w 2 rozdziałach");

  // Z powrotem zwykła notatka: inne nazwy zostają przy tekście, ale nic już nie liczą.
  await visit("#/w/n1");
  await until(() => view() !== null, "edytor po raz drugi");
  await menu(more(), "Szczegóły tekstu");
  await until(() => kind() !== null, "blok karty po raz drugi");
  expect(aliases()?.value).toBe("Witek, pan Kowalski");
  await choose(kind(), "Zwykła notatka");
  await submit(kind()?.closest("form"));
  await until(() => kind() === null, "zamknięcie okna po raz drugi");
  await settled();
  expect(server.log.at(-1)?.payload).toEqual({ workId: "n1", card: null });
  expect(server.library().works.n1?.card).toBeUndefined();
  expect(server.library().works.n1?.aliases).toEqual(["Witek", "pan Kowalski"]);
  await visit(book);
  await until(() => tab("Notatki") !== undefined, "widok książki po raz drugi");
  await openTab("Notatki");
  expect(names("Postaci")).toEqual([]);
  expect(names("Pozostałe notatki")).toEqual(["Witold"]);

  // Rozdział rękopisu nie jest notatką, więc nie pyta o kartę.
  await visit("#/w/r1");
  await until(() => view() !== null, "rozdział w edytorze");
  await menu(more(), "Szczegóły tekstu");
  await until(() => document.querySelector("#work-role") !== null, "szczegóły rozdziału");
  expect(kind()).toBeNull();
});

test("karta na liście: opis i inne nazwy poprawia się w miejscu, nazwa małą literą dochodzi jednym naciśnięciem", async () => {
  const server = fakeServer();
  seed(server, note("k1", "Kantor", "", { card: "place" }), note("k2", "Róża", "", { card: "character" }), chapter("r4", "Port", "Kantor stał przy porcie. Róża kupiła różę."));
  await notes(server);
  const kantor = () => row("Miejsca", "Kantor");
  // „Kantor” na początku zdania to nazwa; „w kantorze” małą literą karta zostawia autorowi do decyzji.
  expect(row("Miejsca", "Kantor")).toBeDefined();
  expect(kantor().textContent).toContain("W rękopisie: 1 raz w 1 rozdziale");
  expect(kantor().textContent).toContain("Małą literą („kantor”) pada jeszcze 1 raz.");
  // Imię, które jest też zwykłym słowem: róża kwiat nie jest Różą.
  expect(row("Postaci", "Róża").textContent).toContain("W rękopisie: 1 raz w 1 rozdziale");
  expect(row("Postaci", "Róża").textContent).toContain("Małą literą („róża”) pada jeszcze 1 raz.");

  await click(button("Licz także „kantor” pisane małą literą", kantor()));
  expect(library().works.k1?.aliases).toEqual(["kantor"]);
  expect(kantor().textContent).toContain("W rękopisie: 2 razy w 2 rozdziałach");
  expect(kantor().textContent).not.toContain("Małą literą");

  // Opis karty to streszczenie tekstu.
  await click(button("Opis miejsca", kantor()));
  const description = kantor().querySelector<HTMLTextAreaElement>('textarea[aria-label="Opis miejsca"]');
  await type(description, "Skup wspomnień.");
  await act(async () => void description?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(library().works.k1?.synopsis).toBe("Skup wspomnień.");

  // Inne nazwy w jednym polu; za długa lista zapisuje się do granicy i autor o tym wie.
  await click(button("Inne nazwy", kantor()));
  const field = () => kantor().querySelector<HTMLInputElement>('input[aria-label="Inne nazwy"]');
  expect(field()?.value).toBe("kantor");
  await type(field(), Array.from({ length: MAX_ALIASES + 3 }, (_, index) => `nazwa ${index + 1}`).join(", "));
  await act(async () => void field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(library().works.k1?.aliases).toHaveLength(MAX_ALIASES);
  expect(library().works.k1?.aliases?.at(-1)).toBe("nazwa 20");
  expect(sync.getState().notice?.text).toBe("Karta mieści najwyżej 20 innych nazw, każdą do 100 znaków. Zapisane zostało tyle, ile się zmieściło.");
  await settled();
  expect(server.library().works.k1?.aliases).toHaveLength(MAX_ALIASES);

  // Wyczyszczone pole zdejmuje wszystkie inne nazwy.
  await click(button("Inne nazwy", kantor()));
  await type(field(), " ");
  await act(async () => void field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(library().works.k1?.aliases).toBeUndefined();

  // Karta zmienia rodzaj i wraca do zwykłych notatek z menu.
  await menu(button("Działania: Kantor", kantor()), "Zmień w kartę postaci");
  expect(names("Postaci")).toEqual(["Kantor", "Róża"]);
  await menu(button("Działania: Kantor", row("Postaci", "Kantor")), "Zmień w zwykłą notatkę");
  expect(names("Postaci")).toEqual(["Róża"]);
  expect(names("Pozostałe notatki")).toEqual(["Kantor"]);
});

test("konspekt i fiszki: przy rozdziale licznik postaci i miejsc otwiera listę, a pozycja prowadzi w to miejsce rozdziału", async () => {
  const server = fakeServer();
  seed(server, note("k1", "Witold", "", { card: "character" }), note("k2", "Lena", "", { card: "character" }), note("k3", "Dworzec", "", { card: "place", aliases: ["dworzec"] }));
  await launch(server.backend, book);
  const chip = (title: string) => host.querySelector<HTMLButtonElement>(`button[aria-label^="W rozdziale „${title}”"]`);
  await until(() => chip("Mgła") !== null, "licznik w konspekcie");
  expect(chip("Mgła")?.getAttribute("aria-label")).toBe("W rozdziale „Mgła”: 2 postacie, 1 miejsce");
  expect(chip("Sztorm")?.getAttribute("aria-label")).toBe("W rozdziale „Sztorm”: 1 postać, 1 miejsce");
  // Rozdział, w którym nie pada żadna nazwa, nie dostaje licznika.
  expect(chip("Cisza")).toBeNull();

  await openMenu(chip("Mgła"));
  // Postaci przed miejscami, od najczęściej wymienianych.
  expect(menuItems()).toEqual(["Witold3 razy", "Lena1 raz", "Dworzec1 raz"]);
  expect([...document.querySelectorAll('[role="menu"] [role="group"]')].map((group) => group.getAttribute("aria-label"))).toEqual(["Postaci", "Miejsca"]);
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.startsWith("Dworzec")) as Element);
  // Miejsce bez zapytania schodzi z adresu, gdy edytor je pokaże, więc o tym, dokąd prowadzi pozycja, mówi kursor.
  await until(() => view()?.state.selection.main.head === MGLA.indexOf("dworcu"), "rozdział otwarty na nazwie miejsca");
  expect(location.hash).toBe("#/w/r1");

  // Fiszki mają ten sam licznik.
  await visit(book);
  await until(() => host.querySelector('[role="radio"][aria-label="Fiszki"]') !== null, "przełącznik widoku");
  await click(host.querySelector('[role="radio"][aria-label="Fiszki"]') as Element);
  await until(() => host.querySelector("main ol.grid") !== null, "fiszki");
  expect(chip("Sztorm")?.getAttribute("aria-label")).toBe("W rozdziale „Sztorm”: 1 postać, 1 miejsce");
  expect(chip("Cisza")).toBeNull();
  expect(hasButton(/^W rozdziale „Mgła”/)).toBe(true);
});

test("liczby w odmianie: 1, 2–4, 5 i 22", async () => {
  const server = fakeServer();
  const cards = Array.from({ length: 22 }, (_, index) => note(`k${index}`, `Postać${index}`, "", { card: "character" }));
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    ...Array.from({ length: 22 }, (_, index) => chapter(`r${index}`, `Rozdział ${index + 1}`, `Jan wszedł. ${index < 5 ? "Ewa." : ""} ${index < 2 ? "Adam." : ""}`)),
    draft("shelf.set", { shelf: BOOK, outline: Array.from({ length: 22 }, (_, index) => ({ work: `r${index}` })) }),
    note("j", "Jan", "", { card: "character" }),
    note("e", "Ewa", "", { card: "character" }),
    note("a", "Adam", "", { card: "character" }),
    ...cards,
  );
  await notes(server);
  expect(row("Postaci", "Jan").textContent).toContain("W rękopisie: 22 razy w 22 rozdziałach");
  expect(row("Postaci", "Ewa").textContent).toContain("W rękopisie: 5 razy w 5 rozdziałach");
  expect(row("Postaci", "Adam").textContent).toContain("W rękopisie: 2 razy w 2 rozdziałach");
  // Postać w więcej niż dwóch rozdziałach ma listę wszystkich.
  await openMenu(button("Rozdziały, w których pada „Ewa”", row("Postaci", "Ewa")));
  expect(menuItems()).toEqual(["1. Rozdział 11 raz", "2. Rozdział 21 raz", "3. Rozdział 31 raz", "4. Rozdział 41 raz", "5. Rozdział 51 raz"]);
  expect(hasButton("Rozdziały, w których pada „Adam”")).toBe(false);

  const one = (kind: "character" | "place") => ({ card: library().works.j as never, kind, count: 1, at: 0 });
  const many = (characters: number, places: number) => castSummary([...Array.from({ length: characters }, () => one("character")), ...Array.from({ length: places }, () => one("place"))]);
  expect(many(1, 1)).toBe("1 postać, 1 miejsce");
  expect(many(2, 4)).toBe("2 postacie, 4 miejsca");
  expect(many(5, 5)).toBe("5 postaci, 5 miejsc");
  expect(many(22, 22)).toBe("22 postacie, 22 miejsca");
  expect(many(0, 12)).toBe("12 miejsc");
  expect(many(3, 0)).toBe("3 postacie");
});

test("dwie karty o tej samej nazwie i karta bez nazwy", async () => {
  const server = fakeServer();
  seed(server, note("k1", "Lena", "Starsza.", { card: "character" }), note("k2", "Lena", "Młodsza.", { card: "character" }), note("k3", "", "Ktoś, kto jeszcze nie ma imienia.", { card: "character" }));
  await notes(server);
  expect(names("Postaci")).toEqual(["Bez nazwy", "Lena", "Lena"]);
  // Skryba nie zgaduje, o którą Lenę chodzi: obie karty pokazują te same miejsca.
  const lenas = rows("Postaci").filter((item) => titleOf(item) === "Lena");
  expect(lenas).toHaveLength(2);
  for (const card of lenas) expect(card.textContent).toContain("W rękopisie: 2 razy w 2 rozdziałach");
  expect(row("Postaci", "Bez nazwy").textContent).toContain("Karta nie ma jeszcze nazwy.");
  expect(castOf(manuscript(library(), BOOK)).byChapter.get("r2")?.map((item) => item.card.id)).toEqual(["k1", "k2"]);
});

test("pola karty w szczegółach: zmiana tylko tego, co autor ruszył", () => {
  expect(aliasesFrom(" Witek ,, pan  Kowalski,Witek ")).toEqual({ aliases: ["Witek", "pan Kowalski"], cut: false });
  expect(aliasesFrom("x".repeat(101)).cut).toBe(true);
  const draftOf = (work: { card?: "character" | "place"; aliases?: string[] }) => cardDraft(work);
  expect(cardChanges(draftOf({}))).toEqual({});
  expect(cardChanges({ ...draftOf({}), kind: "place" })).toEqual({ card: "place" });
  expect(cardChanges({ ...draftOf({ card: "place", aliases: ["dworzec"] }), kind: "none" })).toEqual({ card: null });
  expect(cardChanges({ ...draftOf({ card: "place" }), aliases: "dworzec, Dworzec Główny" })).toEqual({ aliases: ["dworzec", "Dworzec Główny"] });
  expect(cardChanges({ ...draftOf({ card: "place", aliases: ["dworzec"] }), aliases: "" })).toEqual({ aliases: [] });
  expect(cardChanges({ ...draftOf({ card: "place" }), aliases: Array.from({ length: 21 }, (_, index) => `n${index}`).join(",") })).toBeNull();
});

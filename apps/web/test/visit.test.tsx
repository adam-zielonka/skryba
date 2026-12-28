import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forgetVisits } from "../src/lib/visit.ts";
import { button, choose, click, created, draft, fakeServer, host, launch, page, shutdown, sync, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  forgetVisits();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const TRAVELS = "Podróże";
const DREAMS = "Sennik";
const BOOK = "Powieść";
const shelfHash = (name: string) => `#/z/${encodeURIComponent(name)}`;
const journal = (name: string) => draft("shelf.set", { shelf: name, kind: "journal" });
const entry = (id: string, date: string, text: string, shelf = TRAVELS) => created(id, "", text, { shelf, date }, `${date}T09:00:00.000Z`);

/** Dziennik z wpisami z kilku miesięcy: lista, którą autor przewija. */
function travels(server: ReturnType<typeof fakeServer>): void {
  server.seed(journal(TRAVELS), entry("hel", "2025-07-14", "Hel. Wiało od zatoki, a prom nie przypłynął."), entry("jastarnia", "2025-08-02", "Jastarnia. Latarnia świeciła całą noc."), entry("gdynia", "2025-09-20", "Gdynia. Mgła na bulwarze."));
}

/** Strona widoku pod spodem: ten element się przewija. */
const list = () => host.querySelector<HTMLElement>("[data-page]") as HTMLElement;
const entryLink = (id: string) => host.querySelector<HTMLAnchorElement>(`[data-page] a[href="#/w/${id}"]`);
const arrow = () => host.querySelector<HTMLAnchorElement>('header a[aria-label^="Wróć"]');
const crumb = () => host.querySelector<HTMLAnchorElement>('nav[aria-label="Położenie tekstu"] a');
const filter = () => host.querySelector<HTMLInputElement>('input[aria-label="Filtruj wpisy"]');
const tab = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent?.trim().startsWith(name));

/** Autor przewija listę: przeglądarka zmienia położenie i mówi o tym zdarzeniem. */
const scrollTo = (top: number) =>
  act(async () => {
    list().scrollTop = top;
    list().dispatchEvent(new Event("scroll"));
  });

/**
 * Autor naciska odnośnik. Gdy aplikacja nie weźmie naciśnięcia dla siebie, adres zmienia przeglądarka;
 * gdy weźmie (strzałka „wróć” cofa historię), test czeka na to, co zrobi aplikacja.
 */
async function follow(link: Element | null | undefined): Promise<void> {
  if (!(link instanceof HTMLAnchorElement)) throw new Error(`Brak odnośnika\n${page().slice(0, 600)}`);
  const target = link.getAttribute("href") ?? "";
  let taken = false;
  await act(async () => {
    taken = !link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  if (!taken && location.hash !== target) await visit(target);
}

async function openEntry(id: string): Promise<void> {
  await follow(entryLink(id));
  await until(() => location.hash === `#/w/${id}` && view() !== null, `wpis ${id} w edytorze`);
}

test("strzałka „wróć” z wpisu cofa historię, a lista stoi tam, gdzie autor ją zostawił", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("hel") !== null, "lista wpisów");
  await scrollTo(640);
  const before = history.length;

  await openEntry("hel");
  expect(history.length).toBe(before + 1);
  await follow(arrow());
  await until(() => location.hash === "#/dziennik" && entryLink("hel") !== null, "powrót do listy");

  // strona listy jest narysowana od nowa, a mimo to stoi w dawnym miejscu
  expect(list().scrollTop).toBe(640);
  // powrót nie dołożył kroku: „wstecz” nie prowadzi z listy z powrotem do wpisu
  expect(history.length).toBe(before + 1);
  await act(async () => history.forward());
  await until(() => location.hash === "#/w/hel", "„dalej” prowadzi do wpisu");
});

test("„wstecz” przeglądarki wraca do listy w tym samym miejscu, a nowe wejście zaczyna od początku", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("hel") !== null, "lista wpisów");
  await scrollTo(420);

  await openEntry("jastarnia");
  await act(async () => history.back());
  await until(() => location.hash === "#/dziennik" && entryLink("hel") !== null, "powrót do listy");
  expect(list().scrollTop).toBe(420);

  // zakładka u dołu ekranu to nowe wejście do dziennika, nie powrót
  await visit("#/");
  await until(() => filter() === null, "strona Dziś");
  await visit("#/dziennik");
  await until(() => filter() !== null, "lista wpisów od nowa");
  expect(list().scrollTop).toBe(0);
});

test("filtr listy wraca razem z nią, a w nowym wejściu jest pusty", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("hel") !== null, "lista wpisów");
  await type(filter(), "latarnia");
  await until(() => entryLink("hel") === null && entryLink("jastarnia") !== null, "lista zawężona");

  await openEntry("jastarnia");
  await follow(arrow());
  await until(() => location.hash === "#/dziennik" && entryLink("jastarnia") !== null, "powrót do listy");
  expect(filter()?.value).toBe("latarnia");
  expect(entryLink("hel")).toBeNull();

  await visit("#/");
  await until(() => filter() === null, "strona Dziś");
  await visit("#/dziennik");
  await until(() => filter() !== null && entryLink("hel") !== null, "cała lista");
  expect(filter()?.value).toBe("");
});

test("wpis otwarty ze wspólnej listy dzienników: strzałka wraca do niej, a nazwa zbioru prowadzi do zbioru", async () => {
  const server = fakeServer();
  travels(server);
  server.seed(journal(DREAMS), entry("sen", "2025-08-10", "Śniło mi się morze bez brzegu.", DREAMS));
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("sen") !== null, "wspólna lista");
  await scrollTo(300);

  await openEntry("sen");
  await follow(arrow());
  await until(() => location.hash === "#/dziennik" && entryLink("sen") !== null, "powrót do wspólnej listy");
  expect(list().scrollTop).toBe(300);

  // odnośnik „Sennik” nad tekstem mówi, dokąd prowadzi, więc nie cofa do „Wszystkich wpisów”
  await openEntry("sen");
  await follow(crumb());
  await until(() => location.hash === shelfHash(DREAMS) && entryLink("sen") !== null, "dziennik z nazwy nad tekstem");
  expect(entryLink("hel")).toBeNull();
  expect(list().scrollTop).toBe(0);
});

test("tekst otwarty spoza listy: strzałka prowadzi do zbioru zwykłym przejściem", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/w/hel");
  await until(() => view() !== null, "edytor");
  const before = history.length;
  await follow(arrow());
  await until(() => location.hash === shelfHash(TRAVELS) && entryLink("hel") !== null, "dziennik");
  expect(history.length).toBe(before + 1);
});

test("wyrzucenie wpisu do kosza wraca do listy, z której autor go otworzył", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("hel") !== null, "lista wpisów");
  await scrollTo(510);
  const before = history.length;

  await openEntry("gdynia");
  await act(async () => void host.querySelector('button[aria-label="Więcej działań"]')?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  await until(() => [...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent?.includes("kosza")), "menu tekstu");
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("kosza")) as Element);
  if (document.querySelector('[role="alertdialog"]')) await click(button(/kosz/i, document.querySelector('[role="alertdialog"]') as Element));
  await until(() => location.hash === "#/dziennik" && entryLink("hel") !== null, "powrót do listy");

  expect(sync.getState().library.works.gdynia?.trashed).toBe(true);
  expect(entryLink("gdynia")).toBeNull();
  expect(list().scrollTop).toBe(510);
  expect(history.length).toBe(before + 1);
});

test("książka wraca na zakładkę, z której autor otworzył notatkę", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    created("r1", "Mgła", "Witold wyszedł przed świtem.", { shelf: BOOK }),
    created("n1", "Plan", "Zakończenie na dworcu.", { shelf: BOOK, role: "note" }),
    draft("shelf.set", { shelf: BOOK, outline: [{ work: "r1" }] }),
  );
  await launch(server.backend, shelfHash(BOOK));
  await until(() => tab("Notatki") !== undefined, "widok książki");
  // zakładki Radix przełączają się na naciśnięcie, nie na kliknięcie
  await act(async () => void tab("Notatki")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  await until(() => entryLink("n1") !== null, "zakładka notatek");

  await openEntry("n1");
  await follow(arrow());
  await until(() => location.hash === shelfHash(BOOK) && tab("Notatki") !== undefined, "powrót do książki");
  expect(tab("Notatki")?.getAttribute("aria-selected")).toBe("true");
  expect(entryLink("n1")).not.toBeNull();
});

test("pamięć wizyt ma granicę: najdawniejsze ustępują", async () => {
  const server = fakeServer();
  travels(server);
  await launch(server.backend, "#/dziennik");
  await until(() => entryLink("hel") !== null, "lista wpisów");
  await scrollTo(200);
  // sto nowych wejść do dwóch widoków na zmianę: pierwsza wizyta dawno wypadła z pamięci
  for (let i = 0; i < 50; i += 1) {
    await visit("#/pisanie");
    await visit("#/dziennik");
  }
  await act(async () => history.go(-100));
  await until(() => location.hash === "#/dziennik" && entryLink("hel") !== null, "pierwsza wizyta");
  expect(list().scrollTop).toBe(0);
});

test("teczka: etap wybrany jako filtr wraca z listą i daje się wyłączyć, gdy nie ma w nim już tekstu", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Szkice", kind: "collection" }), created("s1", "Mgła", "Zaczęło się od mgły.", { shelf: "Szkice", status: "draft" }), created("s2", "Sztorm", "Wiało trzy dni.", { shelf: "Szkice", status: "done" }));
  const chip = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Filtr etapu pracy"] button')].find((item) => item.textContent?.includes(label));
  await launch(server.backend, shelfHash("Szkice"));
  await until(() => chip("Szkic") !== undefined, "etapy teczki");
  await click(chip("Szkic") as Element);
  await until(() => entryLink("s2") === null && entryLink("s1") !== null, "lista zawężona do szkiców");

  await openEntry("s1");
  // autor kończy tekst: w etapie „Szkic” nie zostaje nic
  await server.remote(draft("work.updated", { workId: "s1", status: "done" }));
  await follow(arrow());
  await until(() => location.hash === shelfHash("Szkice") && chip("Gotowe") !== undefined, "powrót do teczki");

  expect(chip("Szkic")?.getAttribute("aria-pressed")).toBe("true");
  expect(entryLink("s1")).toBeNull();
  await click(chip("Szkic") as Element);
  await until(() => entryLink("s1") !== null && entryLink("s2") !== null, "cała lista");
  expect(chip("Szkic")).toBeUndefined();
});

/** Wyniki wyszukiwania: okno stoi nad widokiem, poza jego drzewem. */
const results = () => document.querySelector<HTMLElement>('[data-testid="search-results"]') as HTMLElement;
const hits = () => [...document.querySelectorAll<HTMLElement>('[data-testid="search-hit"]')];
const searchbox = () => document.querySelector<HTMLInputElement>('input[role="searchbox"]');
const order = () => document.querySelector<HTMLElement>('[aria-label="Kolejność wyników"]');
const found = "#/szukaj/latarnia";

/** Czterdzieści wpisów z tym samym słowem: więcej, niż lista wyników pokazuje od razu. */
function lighthouses(server: ReturnType<typeof fakeServer>): void {
  server.seed(journal(TRAVELS), ...Array.from({ length: 40 }, (_, i) => entry(`l${i}`, `2025-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, `Dzień ${i}. Latarnia świeciła nad zatoką.`)));
}

/** Autor szuka słowa, zmienia kolejność, rozwija listę i przewija ją. */
async function searched(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, "#/dziennik");
  await until(() => filter() !== null, "dziennik");
  await visit("#/szukaj");
  await until(() => searchbox() !== null, "okno wyszukiwania");
  await type(searchbox(), "latarnia");
  await until(() => location.hash === found && hits().length === 30, "pierwsze wyniki");
  await choose(order(), "Najstarsze");
  await until(() => order()?.textContent?.includes("Najstarsze") === true, "kolejność wyników");
  await click(button(/^Pokaż więcej/));
  await until(() => hits().length === 40, "cała lista wyników");
  await act(async () => {
    results().scrollTop = 700;
    results().dispatchEvent(new Event("scroll"));
  });
}

/** Telefon: wynik otwiera się naciśnięciem. Na szerokim ekranie naciśnięcie go wybiera, a otwiera przycisk w wierszu. */
const phone = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(max-width: 639px)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);

const openHit = async (index: number, wide = false) => {
  const hit = hits()[index] as HTMLElement;
  await click(hit);
  if (wide) await click(button(/^Otwórz: /, hit));
  await until(() => location.hash.startsWith("#/w/") && view() !== null, "tekst otwarty z wyników");
};

const backInResults = async () => {
  await until(() => location.hash === found && hits().length > 0, "powrót do wyników");
  expect(hits().length).toBe(40);
  expect(order()?.textContent).toContain("Najstarsze");
  expect(results().scrollTop).toBe(700);
  expect(searchbox()?.value).toBe("latarnia");
};

test("wyniki wyszukiwania: odnośnik z szukanym słowem nad tekstem wraca do listy tam, gdzie była", async () => {
  phone();
  const server = fakeServer();
  lighthouses(server);
  await searched(server);
  const before = history.length;

  await openHit(35);
  expect(history.length).toBe(before + 1);
  await follow(document.querySelector('[data-testid="find-bar"] a'));
  await backInResults();
  // powrót cofnął historię, zamiast otwierać wyszukiwanie od nowa
  expect(history.length).toBe(before + 1);
});

test("wyniki wyszukiwania: „wstecz” przeglądarki wraca do listy tam, gdzie była, a nowe szukanie zaczyna od początku", async () => {
  const server = fakeServer();
  lighthouses(server);
  await searched(server);

  // szeroki ekran: wybrany wynik stoi w podglądzie obok listy i też wraca
  await openHit(12, true);
  await act(async () => history.back());
  await backInResults();
  expect(hits()[12]?.getAttribute("aria-current")).toBe("true");

  // zmiana zapytania zaczyna listę od początku, jak dotąd
  await type(searchbox(), "latarnia zatoką");
  await until(() => location.hash === `#/szukaj/${encodeURIComponent("latarnia zatoką")}`, "nowe zapytanie w adresie");
  expect(hits().length).toBe(30);

  // okno otwarte od nowa niczego nie pamięta
  await click(button("Zamknij wyszukiwanie"));
  await until(() => searchbox() === null, "okno zamknięte");
  await visit(found);
  await until(() => hits().length > 0, "wyniki od nowa");
  expect(hits().length).toBe(30);
  expect(order()?.textContent).toContain("Najtrafniejsze");
  expect(results().scrollTop).toBe(0);
});

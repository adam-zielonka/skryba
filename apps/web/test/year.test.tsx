import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { choose, click, created, draft, fakeServer, launch, page, shutdown, until, visit } from "./harness.tsx";

// Rok liczy się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł aplikacji
// zbuduje swoje formaty dat, stąd ustawienie jeszcze przed importami.
const { disk } = vi.hoisted(() => {
  process.env.TZ = "Europe/Warsaw";
  return { disk: new Map<string, unknown>() };
});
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
  // Środa 4 marca 2026, 10:00 w Warszawie.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 4, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
let n = 0;
const revised = (workId: string, count: number, at: string, seconds?: number) =>
  draft("work.revised", { workId, revisionId: `y-${++n}`, baseRevisionId: null, text: words(count), origin: "editor", ...(seconds === undefined ? {} : { seconds }) }, "komputer", at);
const caught = (captureId: string, at: string) => draft("capture.added", { captureId, kind: "text", text: "Zdanie złapane w biegu.", blobs: [] }, "telefon", at);

/** Dwa lata pisania: 2025 w całości i początek 2026. */
function twoYears() {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }, "komputer", "2025-01-02T08:00:00.000Z"),
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }, "komputer", "2025-01-02T08:00:00.000Z"),
    created("a", "Rozdział pierwszy", words(300), { shelf: "Powieść" }, "2025-01-07T06:10:00.000Z"),
    revised("a", 500, "2025-01-08T06:20:00.000Z"),
    revised("a", 650, "2025-01-09T06:30:00.000Z"),
    created("b", "Sen o moście", words(900), { shelf: "Sennik", date: "2025-03-11" }, "2025-03-11T19:15:00.000Z"),
    created("c", "Rozdział drugi", words(400), { shelf: "Powieść" }, "2025-10-07T06:05:00.000Z"),
    revised("c", 800, "2025-10-14T06:05:00.000Z"),
    revised("c", 1200, "2025-10-21T06:05:00.000Z"),
    revised("c", 1500, "2025-10-28T07:05:00.000Z"),
    created("d", "Notatka", words(40), {}, "2025-12-31T21:00:00.000Z"),
    caught("z1", "2025-02-03T10:00:00.000Z"),
    caught("z2", "2025-06-03T10:00:00.000Z"),
    // Rok 2026: dwa dni pisania, drugi z pomiarem czasu.
    revised("a", 750, "2026-01-12T09:00:00.000Z"),
    revised("a", 1050, "2026-03-03T09:00:00.000Z", 1800),
    caught("z3", "2026-01-02T10:00:00.000Z"),
  );
  return server;
}

const tile = (label: string) => {
  const found = [...document.querySelectorAll('[data-testid="year-summary"] p')].find((p) => p.textContent === label);
  return plain(found?.parentElement?.textContent);
};
const summary = () => plain(document.querySelector('[data-testid="year-summary"]')?.textContent);
const yearLinks = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Podsumowania lat"] a')].map((link) => `${link.textContent}→${link.getAttribute("href")}`);

test("podsumowanie roku: statystyki pokazują lata z pisaniem, a rok otwiera się z liczbami całego roku", async () => {
  const server = twoYears();
  await launch(server.backend, "#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-years"]') !== null, "lista lat");
  expect(yearLinks()).toEqual(["2026→#/statystyki/2026", "2025→#/statystyki/2025"]);

  await visit("#/statystyki/2025");
  await until(() => summary().includes("Rok 2025"), "podsumowanie 2025");
  expect(summary()).not.toContain("Rok jeszcze trwa");
  expect(tile("Napisane słowa")).toBe("Napisane słowa3090średnio 343 w dniu pisania");
  expect(tile("Dni pisania")).toBe("Dni pisania9z 365 dni roku");
  expect(tile("Najdłuższa seria")).toBe("Najdłuższa seria3 dnido 9 stycznia");
  expect(tile("Najlepszy dzień")).toBe("Najlepszy dzień90011 marca");
  expect(tile("Najlepszy miesiąc")).toBe("Najlepszy miesiącpaździernik1500 słów");
  expect(tile("Dzień tygodnia")).toBe("Dzień tygodniawtoreknajwięcej słów: 2700");
  expect(tile("Godzina")).toBe("Godzina8:00–8:59najwięcej słów: 1500");
  expect(tile("Nowe teksty")).toBe("Nowe teksty4");
  expect(tile("Złapane zapiski")).toBe("Złapane zapiski2");
  // W 2025 nikt nie mierzył czasu: kafla nie ma, zamiast zera.
  expect(tile("Czas pisania")).toBe("");

  // Wykres ma dwanaście miesięcy, także puste, a opis mówi, co pokazuje.
  const chart = document.querySelector('[role="img"][aria-label^="Napisane słowa miesiąc po miesiącu"]');
  expect(chart?.getAttribute("aria-label")).toBe("Napisane słowa miesiąc po miesiącu w roku 2025: razem 3090.");
  expect(chart?.querySelectorAll(":scope > div.flex > div").length).toBe(12);
  // Zbiory od największego: książka, dziennik, teczka bez ustawień.
  const shelves = [...document.querySelectorAll("section")].find((section) => section.querySelector("h3")?.textContent === "Zbiory z największą liczbą słów");
  expect([...(shelves?.querySelectorAll("li") ?? [])].map((row) => plain(row.textContent))).toEqual(["PowieśćKsiążka · 70% słów · 2 teksty2150", "SennikDziennik · 29% słów · 1 tekst900", "OpowiadaniaTeczka · 1% słów · 1 tekst40"]);
});

test("podsumowanie roku, który trwa: liczby do dziś, czas pisania z dniem, od którego jest mierzony, i przejście między latami", async () => {
  const server = twoYears();
  await launch(server.backend, "#/statystyki/2026");
  await until(() => summary().includes("Rok 2026"), "podsumowanie 2026");
  expect(summary()).toContain("Rok jeszcze trwa: liczby sięgają dzisiaj, 4 marca.");
  expect(tile("Napisane słowa")).toBe("Napisane słowa400średnio 200 w dniu pisania");
  expect(tile("Dni pisania")).toBe("Dni pisania2z 63 dni do dziś");
  expect(tile("Najdłuższa seria")).toBe("Najdłuższa seria1 dzieńdo 12 stycznia");
  expect(tile("Najlepszy miesiąc")).toBe("Najlepszy miesiącmarzec300 słów");
  expect(tile("Złapane zapiski")).toBe("Złapane zapiski1");
  expect(tile("Czas pisania")).toBe("Czas pisania30 minmierzony od 3 marca, 600 słów na godzinę");

  // Lista w nagłówku prowadzi do drugiego roku i nie dokłada kroku do historii przeglądarki.
  const steps = history.length;
  await choose(document.querySelector('button[aria-label="Rok"]'), "Rok 2025");
  await until(() => summary().includes("Rok 2025"), "podsumowanie 2025");
  expect(location.hash).toBe("#/statystyki/2025");
  expect(history.length).toBe(steps);

  // „Statystyki” w nagłówku wraca do zwykłego widoku.
  const back = [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] header a')].find((link) => link.textContent?.includes("Statystyki"));
  expect(back?.getAttribute("href")).toBe("#/statystyki");
  await visit("#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-total"]') !== null, "zwykłe statystyki");
  expect(document.querySelector('[data-testid="year-summary"]')).toBeNull();
});

test("rok bez pisania, rok, który nie nadszedł, i pusta biblioteka mówią to wprost zamiast pokazywać zera", async () => {
  const server = twoYears();
  await launch(server.backend, "#/statystyki/2019");
  const empty = () => document.querySelector('[data-testid="year-empty"]');
  await until(() => empty() !== null, "pusty rok");
  expect(plain(empty()?.textContent)).toContain("Rok 2019W tym roku nic nie powstało.");
  expect(yearLinks(empty() ?? document)).toEqual(["2026→#/statystyki/2026", "2025→#/statystyki/2025"]);
  expect(document.querySelector('[data-testid="year-summary"]')).toBeNull();
  // Rok z adresu jest na liście w nagłówku, choć nie ma w nim pisania.
  expect(document.querySelector('button[aria-label="Rok"]')?.textContent).toBe("Rok 2019");

  await visit("#/statystyki/2031");
  await until(() => plain(empty()?.textContent).includes("Rok 2031"), "rok z przyszłości");
  expect(plain(empty()?.textContent)).toContain("Ten rok jeszcze się nie zaczął.");

  // Adres, który nie jest rokiem, to zwykłe statystyki.
  await visit("#/statystyki/kiedys");
  await until(() => document.querySelector('[data-testid="stats-total"]') !== null, "zwykłe statystyki");
  await shutdown();

  // Inne urządzenie, pusta biblioteka: kopia poprzedniej nie może zostać na dysku.
  disk.clear();
  localStorage.clear();
  const blank = fakeServer();
  await launch(blank.backend, "#/statystyki");
  await until(() => page().includes("Kalendarz pisania"), "statystyki pustej biblioteki");
  expect(document.querySelector('[data-testid="stats-years"]')).toBeNull();
  expect(page()).not.toContain("Podsumowanie roku");
  await visit("#/statystyki/2026");
  await until(() => empty() !== null, "pusty rok w pustej bibliotece");
  expect(plain(empty()?.textContent)).toBe("Rok 2026W tym roku nic jeszcze nie powstało.W bibliotece nie ma jeszcze żadnego pisania.");
});

test("podsumowanie roku zmienia się, gdy drugie urządzenie dopisze słowa", async () => {
  const server = twoYears();
  await launch(server.backend, "#/statystyki/2026");
  await until(() => tile("Napisane słowa").startsWith("Napisane słowa400"), "podsumowanie 2026");
  await server.remote(revised("a", 2250, "2026-03-04T08:00:00.000Z"));
  await until(() => tile("Napisane słowa").startsWith("Napisane słowa1600"), "podsumowanie po zmianie");
  expect(tile("Dni pisania")).toBe("Dni pisania3z 63 dni do dziś");
  expect(tile("Najlepszy dzień")).toBe("Najlepszy dzień12004 marca");
  expect(tile("Najdłuższa seria")).toBe("Najdłuższa seria2 dnido 4 marca");
});

test("okno podsumowania zamyka się do widoku, z którego autor otworzył statystyki", async () => {
  const server = twoYears();
  await launch(server.backend, "#/");
  await until(() => page().includes("Dziś"), "strona Dziś");
  await visit("#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-years"]') !== null, "lista lat");
  await visit("#/statystyki/2025");
  await until(() => summary().includes("Rok 2025"), "podsumowanie 2025");
  const close = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] header button')].find((button) => button.textContent?.includes("Zamknij"));
  expect(close).toBeDefined();
  await click(close as HTMLButtonElement);
  await until(() => document.querySelector('[role="dialog"]') === null, "zamknięte okno");
  expect(location.hash === "#/" || location.hash === "").toBe(true);
});

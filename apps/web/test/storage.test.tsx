import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { StorageReport } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { BackendError } from "../src/backend/types.ts";
import { formatBytes } from "../src/lib/bytes.ts";
import { deviceStorage, summarizeStorage } from "../src/lib/storage.ts";
import { type FakeServer, button, click, fakeServer, launch, page, shutdown, sync, until } from "./harness.tsx";

/**
 * Zajętość dysku w Ustawieniach → Biblioteka: liczby z serwera, to, co o urządzeniu mówi przeglądarka,
 * i zapis wielkości po polsku. Serwer jest na niby; jego sprawozdanie podaje test.
 */

const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

const MB = 1024 * 1024;
const NBSP = "\u00a0";

/** Przeglądarka, która podaje zajętość (jsdom tego nie robi); `null` zabiera jej tę umiejętność. */
function browserReports(estimate: (() => Promise<{ usage?: number; quota?: number }>) | null): void {
  Object.defineProperty(navigator, "storage", { configurable: true, value: estimate ? { estimate } : undefined });
}

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  browserReports(null);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const empty: StorageReport = { log: { bytes: 4096, events: 0, revisions: 0 }, attachments: [], files: { missing: 0, stray: { files: 0, bytes: 0 } }, disk: null };

/** Serwer, który na pytanie o zajętość odpowiada tym, co poda test; liczy też pytania. */
function serving(answer: () => Promise<StorageReport>): { server: FakeServer; asked: () => number } {
  const server = fakeServer();
  let asked = 0;
  Object.assign(server.backend, {
    storage: () => {
      asked++;
      return answer();
    },
  });
  return { server, asked: () => asked };
}

/** Tekst grupy „Miejsce na dysku”, z twardymi spacjami zamienionymi na zwykłe, żeby dało się go czytać w oczekiwaniach. */
function group(): string {
  const heading = [...document.querySelectorAll("h3")].find((h) => h.textContent === "Miejsce na dysku");
  return (heading?.closest("section")?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ");
}
/** Wiersze zestawienia załączników: „nazwa | pliki | rozmiar”. */
function lines(): string[] {
  const heading = [...document.querySelectorAll("h3")].find((h) => h.textContent === "Miejsce na dysku");
  return [...(heading?.closest("section")?.querySelectorAll("tbody tr") ?? [])].map((row) =>
    [...row.children].map((cell) => (cell.textContent ?? "").replace(/[\u00a0\u202f]/g, " ")).join(" | "),
  );
}

test("wielkość po polsku: przecinek, jednostki co 1024 i twarda spacja przed jednostką", () => {
  const cases: [number, string][] = [
    [0, "0 B"],
    [1, "1 B"],
    [1023, "1023 B"],
    [1024, "1,0 kB"],
    [1536, "1,5 kB"],
    [10 * 1024, "10 kB"],
    [999 * 1024, "999 kB"],
    [1024 * 1024 - 1, "1,0 MB"],
    [123_456_789, "118 MB"],
    [2.5 * 1024 * MB, "2,5 GB"],
    [12.34 * 1024 * MB, "12,3 GB"],
    [40 * 1024 * MB, "40,0 GB"],
    [99.97 * 1024 * MB, "100 GB"],
    [512 * 1024 * MB, "512 GB"],
    [3.2 * 1024 * 1024 * MB, "3,2 TB"],
    [5000 * 1024 * 1024 * MB, "5000 TB"],
  ];
  for (const [bytes, text] of cases) expect(formatBytes(bytes), String(bytes)).toBe(text.replace(" ", NBSP));
  // Liczba, której nie ma jak pokazać, nie robi z wiersza „NaN GB”.
  for (const odd of [-5, Number.NaN, Number.POSITIVE_INFINITY, 0.4]) expect(formatBytes(odd)).toBe(`0${NBSP}B`);
  // Liczba i jednostka nie mogą się rozejść do dwóch wierszy na wąskim ekranie.
  expect(formatBytes(123_456_789)).not.toMatch(/ /);
});

test("zestawienie: te same pliki raz według rodzaju, raz według zapisku, a czego aplikacja nie zna, nie znika z sumy", () => {
  const none = summarizeStorage(empty);
  expect(none.total).toEqual({ files: 0, bytes: 0 });
  expect(none.kinds.map((line) => line.label)).toEqual(["Zdjęcia", "Nagrania"]);
  expect(none.states.map((line) => line.label)).toEqual(["Czeka w Zebranych", "Odłożony do tekstu", "Odrzucony", "Bez zapisku"]);

  const mixed = summarizeStorage({
    ...empty,
    attachments: [
      { kind: "photo", state: "waiting", files: 2, bytes: 200 },
      { kind: "photo", state: "text", files: 3, bytes: 300 },
      { kind: "recording", state: "filed", files: 1, bytes: 1000 },
      { kind: "other", state: "loose", files: 1, bytes: 10 },
      // Nowszy serwer: rodzaj i stan, których ta wersja aplikacji nie zna.
      { kind: "wideo", state: "archiwum", files: 4, bytes: 4000 } as never,
      // Zepsute liczby nie psują sumy.
      { kind: "photo", state: "filed", files: -3, bytes: Number.NaN },
    ],
  });
  expect(mixed.total).toEqual({ files: 11, bytes: 5510 });
  expect(mixed.kinds.map((line) => [line.label, line.files, line.bytes])).toEqual([
    ["Zdjęcia", 5, 500],
    ["Nagrania", 1, 1000],
    ["Inne pliki", 5, 4010],
  ]);
  expect(mixed.states.map((line) => [line.label, line.files, line.bytes])).toEqual([
    ["Czeka w Zebranych", 2, 200],
    ["Odłożony do tekstu", 1, 1000],
    ["Odrzucony", 0, 0],
    ["W treści tekstu", 3, 300],
    ["Bez zapisku", 5, 4010],
  ]);
  // Okładka książki trzyma swój plik: stoi w zestawieniu pod własną nazwą, a nie między plikami bez zapisku.
  const covered = summarizeStorage({ ...empty, attachments: [{ kind: "photo", state: "cover", files: 2, bytes: 700 }, { kind: "photo", state: "loose", files: 1, bytes: 50 }] });
  expect(covered.states.map((line) => [line.label, line.files, line.bytes])).toEqual([
    ["Czeka w Zebranych", 0, 0],
    ["Odłożony do tekstu", 0, 0],
    ["Odrzucony", 0, 0],
    ["Okładka książki", 2, 700],
    ["Bez zapisku", 1, 50],
  ]);
  // Odpowiedź bez listy załączników (zepsuta albo z bardzo starego serwera) to puste zestawienie, nie wyjątek.
  expect(summarizeStorage({ ...empty, attachments: undefined as never }).total.files).toBe(0);
});

test("Ustawienia → Biblioteka: rozmiar dziennika, załączniki według rodzaju i zapisku, wolne miejsce; odmiana dla 1, 2, 5 i 22", async () => {
  const { server } = serving(async () => ({
    log: { bytes: Math.round(86.4 * MB), events: 18_404, revisions: 15_202 },
    attachments: [
      { kind: "photo", state: "waiting", files: 1, bytes: Math.round(2.5 * MB) },
      { kind: "photo", state: "filed", files: 22, bytes: 498 * MB },
      { kind: "photo", state: "discarded", files: 5, bytes: 36 * MB },
      { kind: "recording", state: "waiting", files: 1, bytes: 900 * 1024 },
      { kind: "recording", state: "filed", files: 2, bytes: 284 * MB },
    ],
    files: { missing: 0, stray: { files: 0, bytes: 0 } },
    disk: { free: Math.round(21.4 * 1024 * MB), total: 40 * 1024 * MB },
  }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Dziennik zdarzeń"), "liczby z serwera");

  expect(group()).toContain("Wszystkie teksty razem z całą historią wersji: 18 404 zdarzenia, w tym 15 202 wersje tekstów.");
  expect(group()).toContain("86 MB");
  expect(group()).toContain("31 plików na serwerze. Zostają tam także po odrzuceniu zapisku: nic nie jest usuwane.");
  expect(lines()).toEqual([
    "Według rodzaju",
    "Zdjęcia | 28 plików | 537 MB",
    "Nagrania | 3 pliki | 285 MB",
    "Według tego, co się stało z zapiskiem",
    "Czeka w Zebranych | 2 pliki | 3,4 MB",
    "Odłożony do tekstu | 24 pliki | 782 MB",
    "Odrzucony | 5 plików | 36 MB",
    "Bez zapisku | brak | ",
  ]);
  expect(group()).toContain("Wolne miejsce na serwerze");
  expect(group()).toContain("21,4 GB z 40,0 GB");
  // Nic tu nie ostrzega i nic nie tłumaczy stanów, których w tej bibliotece nie ma.
  expect(group()).not.toMatch(/brakuje|dziennik nie wie|„Bez zapisku” znaczy|„W treści tekstu” to/);
  expect(group()).not.toContain("liczby z serwera są przykładowe");
  // Zestawienie jest tabelą z nagłówkami wierszy, więc czytnik ekranu mówi, czego dotyczy liczba.
  const table = document.querySelector("table");
  expect(table?.getAttribute("aria-label")).toBe("Zdjęcia i nagrania na serwerze: liczba plików i rozmiar");
  expect([...(table?.querySelectorAll('th[scope="row"]') ?? [])].map((th) => th.textContent)).toContain("Odłożony do tekstu");
});

test("jeden plik, jedno zdarzenie, jedna wersja: liczba pojedyncza", async () => {
  const { server } = serving(async () => ({ ...empty, log: { bytes: 20_480, events: 1, revisions: 1 }, attachments: [{ kind: "recording", state: "filed", files: 1, bytes: 1536 }] }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Dziennik zdarzeń"), "liczby z serwera");
  expect(group()).toContain("1 zdarzenie, w tym 1 wersja tekstu.");
  expect(group()).toContain("20 kB");
  expect(group()).toContain("1 plik na serwerze.");
  expect(lines()).toContain("Nagrania | 1 plik | 1,5 kB");
  expect(lines()).toContain("Zdjęcia | brak | ");
  // Serwer nie podał wolnego miejsca: wiersza o nim nie ma.
  expect(group()).not.toContain("Wolne miejsce na serwerze");
});

test("biblioteka bez zdjęć i nagrań: jedno zdanie zamiast pustej tabeli", async () => {
  const { server } = serving(async () => ({ ...empty, log: { bytes: 4096, events: 5, revisions: 5 } }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Dziennik zdarzeń"), "liczby z serwera");
  expect(group()).toContain("5 zdarzeń, w tym 5 wersji tekstów.");
  expect(group()).toContain("Na serwerze nie ma żadnych zdjęć ani nagrań.");
  expect(group()).toContain("0 B");
  expect(document.querySelector("table")).toBeNull();
});

test("tysiące plików i terabajty mieszczą się w tych samych wierszach, a pliki spoza zapisków są nazwane i wyjaśnione", async () => {
  const { server } = serving(async () => ({
    log: { bytes: 3.2 * 1024 * 1024 * MB, events: 1_250_000, revisions: 1_000_022 },
    attachments: [
      { kind: "photo", state: "filed", files: 12_345, bytes: 512 * 1024 * MB },
      { kind: "photo", state: "text", files: 3004, bytes: 99.97 * 1024 * MB },
      { kind: "recording", state: "loose", files: 12, bytes: 5.1 * MB },
      { kind: "other", state: "loose", files: 2, bytes: 40 },
    ],
    files: { missing: 2, stray: { files: 3, bytes: 531 } },
    disk: { free: 0, total: 4 * 1024 * 1024 * MB },
  }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Dziennik zdarzeń"), "liczby z serwera");
  expect(group()).toContain("1 250 000 zdarzeń, w tym 1 000 022 wersje tekstów.");
  expect(group()).toContain("3,2 TB");
  expect(group()).toContain("15 363 pliki na serwerze.");
  expect(lines()).toEqual([
    "Według rodzaju",
    "Zdjęcia | 15 349 plików | 612 GB",
    "Nagrania | 12 plików | 5,1 MB",
    "Inne pliki | 2 pliki | 40 B",
    "Według tego, co się stało z zapiskiem",
    "Czeka w Zebranych | brak | ",
    "Odłożony do tekstu | 12 345 plików | 512 GB",
    "Odrzucony | brak | ",
    "W treści tekstu | 3004 pliki | 100 GB",
    "Bez zapisku | 14 plików | 5,1 MB",
  ]);
  expect(group()).toContain("„W treści tekstu” to obrazy wstawione w edytorze albo na stronach książki i zdjęcia z importu dziennika: nie mają zapisku, ale tekst je pokazuje.");
  expect(group()).toContain("„Bez zapisku” znaczy, że na plik nie wskazuje dziś żaden zapisek, bieżąca treść tekstu ani okładka książki. Starszych wersji tekstów to zestawienie nie sprawdza.");
  expect(group()).toContain("Na dysku serwera brakuje 2 pliki, o których wie dziennik");
  expect(group()).toContain("w katalogu załączników leżą 3 pliki (531 B), o których dziennik nie wie.");
  expect(group()).toContain("0 B z 4,0 TB");
  // Wiersz zestawienia nie łamie liczby ani wielkości: obie komórki są jednym wierszem.
  for (const cell of document.querySelectorAll("tbody td")) expect(cell.className).toContain("whitespace-nowrap");
});

test("bez połączenia grupa mówi, czego brakuje, i sama pokazuje liczby, gdy serwer wraca; „Odśwież” pyta jeszcze raz", async () => {
  let events = 7;
  const { server, asked } = serving(async () => ({ ...empty, log: { bytes: 8192, events, revisions: 2 } }));
  await launch(server.backend, "#/ustawienia/urzadzenie");
  await server.link("offline");
  await click(document.querySelector('a[href="#/ustawienia/biblioteka"]') as Element);
  await until(() => group().includes("Miejsce na dysku"), "grupa");
  expect(group()).toContain("Brak połączenia z serwerem. Liczby z serwera pojawią się, gdy wróci.");
  expect(asked()).toBe(0);
  expect(button(/Odśwież/).disabled).toBe(true);
  // To, co wie samo urządzenie, nie czeka na serwer.
  expect(group()).toContain("To urządzenie");

  await server.link("online");
  await until(() => group().includes("7 zdarzeń"), "liczby po powrocie połączenia");
  expect(asked()).toBe(1);

  events = 12;
  await click(button(/Odśwież/));
  await until(() => group().includes("12 zdarzeń"), "nowe liczby");
  expect(asked()).toBe(2);
  // Bez połączenia zostają liczby, które autor już widział.
  await server.link("offline");
  expect(group()).toContain("12 zdarzeń");
});

test("starszy serwer nie zna pytania o zajętość, a błąd serwera jest nazwany; reszta ustawień działa dalej", async () => {
  let failure: Error = new BackendError("Nie ma takiego adresu.", 404);
  const { server } = serving(() => Promise.reject(failure));
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Serwer w tej wersji"), "odpowiedź starszego serwera");
  expect(group()).toContain("Serwer w tej wersji nie podaje jeszcze, ile miejsca zajmuje biblioteka.");
  expect(page()).toContain("Pobierz bibliotekę");

  failure = new BackendError("Błąd serwera.", 500);
  await click(button(/Odśwież/));
  await until(() => group().includes("Błąd serwera."), "błąd serwera");

  failure = new TypeError("coś zupełnie innego");
  await click(button(/Odśwież/));
  await until(() => group().includes("Serwer nie podał, ile miejsca zajmuje biblioteka."), "nieznany błąd");
  expect(group()).not.toContain("coś zupełnie innego");
});

test("to urządzenie: zajętość i limit z przeglądarki, zmiany czekające na wysłanie w dobrej odmianie", async () => {
  browserReports(async () => ({ usage: Math.round(12.3 * MB), quota: Math.round(2.1 * 1024 * MB) }));
  const { server } = serving(async () => empty);
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("12 MB"), "zajętość urządzenia");
  expect(group()).toContain("Kopia biblioteki do pracy bez sieci, zmiany, które czekają na wysłanie, i zachowana historia wersji. Przeglądarka pozwala na 2,1 GB. Wszystkie zmiany są na serwerze.");
  expect((document.querySelector('section a[href="#/ustawienia/urzadzenie"]') as HTMLElement | null)?.textContent).toContain("Szczegóły");

  await server.link("offline");
  const add = (n: number) => sync.dispatch("capture.added", { captureId: `z${n}`, kind: "text", text: `Zapisek ${n}.`, blobs: [] });
  const { act } = await import("react");
  await act(async () => void add(1));
  await until(() => group().includes("1 zmiana czeka na wysłanie."), "jedna zmiana");
  await act(async () => void add(2));
  await until(() => group().includes("2 zmiany czekają na wysłanie."), "dwie zmiany");
  await act(async () => {
    for (let n = 3; n <= 5; n++) add(n);
  });
  await until(() => group().includes("5 zmian czeka na wysłanie."), "pięć zmian");
  await act(async () => {
    for (let n = 6; n <= 22; n++) add(n);
  });
  await until(() => group().includes("22 zmiany czekają na wysłanie."), "dwadzieścia dwie zmiany");
});

test("przeglądarka, która nie podaje zajętości albo odmawia odpowiedzi, dostaje kreskę i jedno zdanie", async () => {
  const { server } = serving(async () => empty);
  await launch(server.backend, "#/ustawienia/biblioteka");
  await until(() => group().includes("Ta przeglądarka nie podaje"), "brak zajętości");
  expect(group()).toContain("Ta przeglądarka nie podaje, ile miejsca zajmuje u niej Skryba. Wszystkie zmiany są na serwerze.");
  expect(group()).toContain("—");

  browserReports(() => Promise.reject(new DOMException("Odmowa.", "SecurityError")));
  expect(await deviceStorage()).toBeNull();
  browserReports(async () => ({ usage: 5000 }));
  expect(await deviceStorage()).toEqual({ usage: 5000, quota: null });
  browserReports(async () => ({ quota: 5000 }));
  expect(await deviceStorage()).toBeNull();
});

test("wersja pokazowa pokazuje przykładowe liczby i mówi, że są przykładowe; bez sieci też ich nie ma", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await launch(createDemoBackend(), "#/ustawienia/biblioteka");
  await until(() => group().includes("Dziennik zdarzeń"), "przykładowe liczby");
  expect(group()).toContain("W wersji pokazowej liczby z serwera są przykładowe.");
  expect(group()).toMatch(/18 \d{3} zdarze/);
  expect(group()).toContain("1,2 GB");
  expect(lines()).toContain("Zdjęcia | 286 plików | 884 MB");
  expect(lines()).toContain("Nagrania | 37 plików | 316 MB");
  expect(lines()).toContain("W treści tekstu | 48 plików | 131 MB");
  expect(lines()).toContain("Bez zapisku | 3 pliki | 5,1 MB");
  expect(group()).toContain("21,4 GB z 40,0 GB");

  online.mockReturnValue(false);
  await expect(createDemoBackend().storage()).rejects.toThrow("Brak połączenia z serwerem.");
});

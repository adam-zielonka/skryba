import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { saveFile } from "../src/lib/download.ts";
import { button, choose, click, created, draft, fakeServer, launch, shutdown, sync, until, visit } from "./harness.tsx";

// Dni w pliku liczą się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł aplikacji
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
// Plik nie trafia na dysk komputera z testami: test czyta to, co aplikacja chciała zapisać.
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  vi.mocked(saveFile).mockClear();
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
const notice = () => plain(sync.getState().notice?.text) || null;
const panel = (id: "csv-writing" | "csv-claude") => document.querySelector(`[data-testid="${id}"]`);
const scope = (id: "csv-writing" | "csv-claude") => plain(panel(id)?.querySelector("p")?.textContent);
const save = (id: "csv-writing" | "csv-claude") => button("Pobierz plik CSV", panel(id) ?? document);

interface Saved {
  name: string;
  type: string;
  /** Pierwsze trzy bajty pliku: znacznik BOM, po którym arkusz poznaje UTF-8. */
  head: number[];
  /** Wiersze pliku bez znacznika i bez pustego końca. */
  lines: string[];
  raw: string;
}

/** Pliki, które aplikacja zapisała od początku testu, przeczytane tak, jak leżałyby na dysku. */
async function saved(): Promise<Saved[]> {
  return Promise.all(
    vi.mocked(saveFile).mock.calls.map(async ([name, blob]) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const raw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      return { name, type: blob.type, head: [...bytes.slice(0, 3)], lines: raw.slice(1).split("\r\n").slice(0, -1), raw };
    }),
  );
}
const last = async () => {
  const files = await saved();
  const file = files.at(-1);
  if (!file) throw new Error("Aplikacja nie zapisała żadnego pliku");
  return file;
};

let n = 0;
const revised = (workId: string, text: string, at: string, extra: { seconds?: number; origin?: string; device?: string } = {}) =>
  draft("work.revised", { workId, revisionId: `c-${++n}`, baseRevisionId: null, text, origin: extra.origin ?? "editor", ...(extra.seconds ? { seconds: extra.seconds } : {}) }, extra.device ?? "komputer", at);
const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const used = (at: string, kind: string, model: string, costUsd: number, inputTokens = 1000, outputTokens = 200) =>
  draft("ai.used", { kind, model, inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd }, "serwer", at);

const HEAD = "Data;Słowa;Pisane w edytorze;Z zapisków i dyktowania;Z importu;Poprawki AI;Zapisy;Czas pisania (min)";

function library() {
  const server = fakeServer();
  server.seed(
    created("a", "Latarnia", "", { shelf: "Opowiadania" }, "2026-02-10T08:00:00.000Z"),
    created("b", "Sen", "", { shelf: "Sennik" }, "2026-02-10T08:30:00.000Z"),
    // Luty: pisanie bez pomiaru czasu, na dwóch urządzeniach.
    revised("a", words(400), "2026-02-12T09:00:00.000Z"),
    revised("b", words(90), "2026-02-16T09:00:00.000Z", { device: "telefon" }),
    // 2 marca: pół godziny w edytorze i poprawka Claude, która dołożyła pięć słów.
    revised("a", words(700), "2026-03-02T09:00:00.000Z", { seconds: 1800 }),
    revised("a", words(705), "2026-03-02T09:30:00.000Z", { origin: "ai" }),
    revised("b", words(120), "2026-03-03T19:00:00.000Z", { device: "telefon" }),
  );
  return server;
}

async function openStats(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, "#/statystyki");
  await until(() => panel("csv-writing") !== null, "panel pliku dla arkusza");
}

test("statystyki: plik CSV z pisaniem ma wiersz na każdy dzień zakresu i te same liczby co widok", async () => {
  const server = library();
  await openStats(server);

  expect(scope("csv-writing")).toBe("Zakres pliku: 30 dni, od 3 lutego 2026 do 4 marca 2026. Wszystkie zbiory i urządzenia.");
  expect(save("csv-writing").disabled).toBe(false);
  expect(plain(panel("csv-writing")?.closest("section")?.textContent)).toContain("Plik CSV pod polskie ustawienia arkusza: średniki między komórkami, przecinek w ułamkach.");
  // Samo otwarcie statystyk niczego nie zapisuje.
  expect(saveFile).not.toHaveBeenCalled();

  await click(save("csv-writing"));
  expect(saveFile).toHaveBeenCalledTimes(1);
  const file = await last();
  expect(file.name).toBe("skryba-pisanie-2026-02-03_2026-03-04.csv");
  expect(file.type).toBe("text/csv;charset=utf-8");
  expect(file.head).toEqual([0xef, 0xbb, 0xbf]);
  expect(file.lines.length).toBe(31);
  expect(file.lines[0]).toBe(HEAD);
  expect(file.lines[1]).toBe("2026-02-03;0;0;0;0;0;0;");
  // Dzień założenia obu tekstów: dwa zapisy, zero słów.
  expect(file.lines.find((line) => line.startsWith("2026-02-10"))).toBe("2026-02-10;0;0;0;0;0;2;");
  // Przed pierwszym pomiarem komórka czasu jest pusta, od niego ma liczbę, także zero.
  expect(file.lines.find((line) => line.startsWith("2026-02-12"))).toBe("2026-02-12;400;400;0;0;0;1;");
  expect(file.lines.find((line) => line.startsWith("2026-03-01"))).toBe("2026-03-01;0;0;0;0;0;0;");
  expect(file.lines.find((line) => line.startsWith("2026-03-02"))).toBe("2026-03-02;305;300;0;0;5;2;30");
  expect(file.lines.find((line) => line.startsWith("2026-03-03"))).toBe("2026-03-03;30;30;0;0;0;1;0");
  expect(file.lines.at(-1)).toBe("2026-03-04;0;0;0;0;0;0;0");
  // Suma słów w pliku to liczba, którą widok pokazuje na górze.
  const total = file.lines.slice(1).reduce((sum, line) => sum + Number(line.split(";")[1]), 0);
  expect(String(total)).toBe(document.querySelector('[data-testid="stats-total"]')?.textContent);
  expect(notice()).toBe("Pisanie dzień po dniu (30 dni) w pliku skryba-pisanie-2026-02-03_2026-03-04.csv.");
  // Pobranie pliku niczego nie zmienia w bibliotece.
  expect(server.posted).toEqual([]);
});

test("statystyki: plik CSV idzie za zakresem, zbiorem i urządzeniem wybranymi w widoku", async () => {
  const server = library();
  await openStats(server);

  await click(button("7 dni"));
  await until(() => scope("csv-writing").includes("7 dni"), "zakres siedmiu dni");
  expect(scope("csv-writing")).toBe("Zakres pliku: 7 dni, od 26 lutego 2026 do 4 marca 2026. Wszystkie zbiory i urządzenia.");

  await choose(document.querySelector('button[aria-label="Zbiór"]'), "Sennik");
  await until(() => scope("csv-writing").includes("Sennik"), "filtr zbioru");
  expect(scope("csv-writing")).toBe("Zakres pliku: 7 dni, od 26 lutego 2026 do 4 marca 2026. Tylko zbiór „Sennik”.");
  await click(save("csv-writing"));
  let file = await last();
  expect(file.name).toBe("skryba-pisanie-sennik-2026-02-26_2026-03-04.csv");
  expect(file.lines).toEqual([
    HEAD,
    "2026-02-26;0;0;0;0;0;0;",
    "2026-02-27;0;0;0;0;0;0;",
    "2026-02-28;0;0;0;0;0;0;",
    "2026-03-01;0;0;0;0;0;0;",
    "2026-03-02;0;0;0;0;0;0;0",
    "2026-03-03;30;30;0;0;0;1;0",
    "2026-03-04;0;0;0;0;0;0;0",
  ]);
  expect(notice()).toBe("Pisanie dzień po dniu (7 dni) w pliku skryba-pisanie-sennik-2026-02-26_2026-03-04.csv.");

  // Oba filtry naraz: nazwa pliku mówi o obu.
  await choose(document.querySelector('button[aria-label="Urządzenie"]'), "komputer");
  await until(() => scope("csv-writing").includes("komputer") || save("csv-writing").disabled, "filtr urządzenia");
  // Na komputerze w tym zbiorze przez ostatnie 7 dni nic nie powstało: nie ma czego zapisywać.
  expect(scope("csv-writing")).toBe("W tym okresie nic nie powstało, więc plik miałby same zera.");
  expect(save("csv-writing").disabled).toBe(true);
  await click(save("csv-writing"));
  expect(saveFile).toHaveBeenCalledTimes(1);

  await choose(document.querySelector('button[aria-label="Urządzenie"]'), "telefon");
  await until(() => !save("csv-writing").disabled, "filtr urządzenia z pisaniem");
  expect(scope("csv-writing")).toBe("Zakres pliku: 7 dni, od 26 lutego 2026 do 4 marca 2026. Tylko zbiór „Sennik” i urządzenie „telefon”.");
  await click(save("csv-writing"));
  file = await last();
  expect(file.name).toBe("skryba-pisanie-sennik-telefon-2026-02-26_2026-03-04.csv");
  expect(file.lines[6]).toBe("2026-03-03;30;30;0;0;0;1;0");

  // Samo urządzenie, cała historia: plik zaczyna się w pierwszym dniu, w którym w bibliotece przybyło słów
  // (12 lutego na komputerze), tak jak wykres nad nim.
  await choose(document.querySelector('button[aria-label="Zbiór"]'), "Wszystkie zbiory");
  await click(button("Całość"));
  await until(() => !scope("csv-writing").includes("7 dni") && !scope("csv-writing").includes("Sennik"), "cała historia");
  expect(scope("csv-writing")).toBe("Zakres pliku: 21 dni, od 12 lutego 2026 do 4 marca 2026. Tylko urządzenie „telefon”.");
  await click(save("csv-writing"));
  file = await last();
  expect(file.name).toBe("skryba-pisanie-telefon-2026-02-12_2026-03-04.csv");
  expect(file.lines.length).toBe(22);
  expect(file.lines[1]).toBe("2026-02-12;0;0;0;0;0;0;");
  expect(file.lines.find((line) => line.startsWith("2026-02-16"))).toBe("2026-02-16;90;90;0;0;0;1;");
  expect(saveFile).toHaveBeenCalledTimes(3);
});

test("statystyki: plik niesie to, co biblioteka ma w chwili pobrania, także zmianę z drugiego urządzenia", async () => {
  const server = library();
  await openStats(server);
  await click(button("7 dni"));
  await until(() => scope("csv-writing").includes("7 dni"), "zakres siedmiu dni");
  await click(save("csv-writing"));
  expect((await last()).lines.at(-1)).toBe("2026-03-04;0;0;0;0;0;0;0");

  // Telefon dopisuje dziś 45 słów w cztery minuty, a zapisek odłożony na telefonie staje się tekstem.
  await server.remote(revised("b", words(165), "2026-03-04T08:00:00.000Z", { device: "telefon", seconds: 240 }));
  await server.remote(draft("work.created", { workId: "c", revisionId: "r-c", title: "Z kartki", shelf: "Sennik", date: null, text: words(12), origin: "capture" }, "telefon", "2026-03-04T08:30:00.000Z"));
  await until(() => document.querySelector('[data-testid="stats-total"]')?.textContent === "392", "słowa z telefonu");
  await click(save("csv-writing"));
  expect((await last()).lines.at(-1)).toBe("2026-03-04;57;45;12;0;0;2;4");
});

test("statystyki: nazwa zbioru z polskimi znakami i znakami specjalnymi daje zwykłą nazwę pliku", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Pierwszy", words(10), { shelf: "Żółć & „spółka”" }, "2026-03-02T08:00:00.000Z"),
    created("b", "Drugi", words(20), { shelf: "=SUMA(A1:A9)" }, "2026-03-03T08:00:00.000Z"),
    created("c", "Trzeci", words(30), { shelf: "!!!" }, "2026-03-03T09:00:00.000Z"),
  );
  await openStats(server);
  await click(button("7 dni"));
  for (const [shelf, name] of [
    ["Żółć & „spółka”", "skryba-pisanie-zolc-spolka-2026-02-26_2026-03-04.csv"],
    ["=SUMA(A1:A9)", "skryba-pisanie-suma-a1-a9-2026-02-26_2026-03-04.csv"],
    // Nazwa bez ani jednej litery: w pliku zostaje samo słowo „zbior”.
    ["!!!", "skryba-pisanie-zbior-2026-02-26_2026-03-04.csv"],
  ] as const) {
    await choose(document.querySelector('button[aria-label="Zbiór"]'), shelf);
    await until(() => scope("csv-writing").includes(`Tylko zbiór „${shelf}”.`), `filtr zbioru ${shelf}`);
    await click(save("csv-writing"));
    const file = await last();
    expect(file.name).toBe(name);
    // Nazwa zbioru zostaje w nazwie pliku; do komórek arkusza nie trafia.
    expect(file.raw).not.toContain("SUMA");
  }
});

test("statystyki: pusta biblioteka nie daje pliku z samymi zerami", async () => {
  const server = fakeServer();
  await launch(server.backend, "#/statystyki");
  await until(() => panel("csv-writing") !== null, "panel pliku dla arkusza");
  expect(scope("csv-writing")).toBe("W tym okresie nic nie powstało, więc plik miałby same zera.");
  expect(save("csv-writing").disabled).toBe(true);

  await click(button("AI"));
  await until(() => panel("csv-claude") !== null, "panel pliku ze zużyciem");
  expect(scope("csv-claude")).toBe("W tym okresie pomoc AI nie była używana, więc plik byłby pusty.");
  expect(save("csv-claude").disabled).toBe(true);
  expect(saveFile).not.toHaveBeenCalled();

  // Pierwszy tekst z innego urządzenia: przycisk ożywa bez przeładowania widoku.
  // Pasek boczny też ma „Pisanie”, więc przełącznik widoku szukany jest w swojej grupie.
  await click(button("Pisanie", document.querySelector('[aria-label="Co pokazać"]') ?? document));
  await until(() => panel("csv-writing") !== null, "powrót do pisania");
  await server.remote(created("a", "Pierwszy", words(10), {}, "2026-03-04T08:00:00.000Z"));
  await until(() => !save("csv-writing").disabled, "przycisk po pierwszym tekście");
  expect(scope("csv-writing")).toBe("Zakres pliku: 30 dni, od 3 lutego 2026 do 4 marca 2026. Wszystkie zbiory i urządzenia.");
});

test("statystyki Claude: plik CSV ze zużyciem ma wiersz na dzień, rodzaj pomocy i model", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Latarnia", words(10), {}, "2026-01-05T08:00:00.000Z"),
    used("2026-01-10T09:00:00.000Z", "pytanie", "claude-opus-5-6", 0.4, 9000, 1200),
    used("2026-03-02T09:00:00.000Z", "korekta", "claude-opus-5-6", 0.0123, 1500, 200),
    used("2026-03-02T09:30:00.000Z", "korekta", "claude-opus-5-6", 0.0077, 800, 100),
    used("2026-03-02T15:00:00.000Z", "słownik", "claude-haiku-5-5", 0.0004, 120, 30),
    // 23:30 czasu uniwersalnego to w Warszawie już 4 marca.
    used("2026-03-03T23:30:00.000Z", "zdjęcie", "claude-opus-5-6", 1.25, 40_000, 2500),
  );
  await openStats(server);
  await click(button("AI"));
  await until(() => panel("csv-claude") !== null, "panel pliku ze zużyciem");
  expect(panel("csv-writing")).toBeNull();
  expect(scope("csv-claude")).toBe("Zakres pliku: 30 dni, od 3 lutego 2026 do 4 marca 2026. Dni bez zapytań nie mają wierszy.");

  await click(save("csv-claude"));
  let file = await last();
  expect(file.name).toBe("skryba-ai-2026-02-03_2026-03-04.csv");
  expect(file.type).toBe("text/csv;charset=utf-8");
  expect(file.head).toEqual([0xef, 0xbb, 0xbf]);
  expect(file.lines).toEqual([
    "Data;Rodzaj pomocy;Model;Zapytania;Tokeny wejściowe;Tokeny wyjściowe;Koszt (USD);Subskrypcja według cennika API (USD)",
    "2026-03-02;korekta;claude-opus-5-6;2;2300;300;0,02;0",
    "2026-03-02;słownik;claude-haiku-5-5;1;120;30;0,0004;0",
    "2026-03-04;zdjęcie;claude-opus-5-6;1;40000;2500;1,25;0",
  ]);
  expect(notice()).toBe("Zużycie AI (3 wiersze) w pliku skryba-ai-2026-02-03_2026-03-04.csv.");

  // Cała historia zaczyna się w pierwszym miesiącu z zapytaniem.
  await click(button("Całość"));
  await until(() => scope("csv-claude").includes("1 stycznia"), "cała historia");
  expect(scope("csv-claude")).toBe("Zakres pliku: 63 dni, od 1 stycznia 2026 do 4 marca 2026. Dni bez zapytań nie mają wierszy.");
  await click(save("csv-claude"));
  file = await last();
  expect(file.name).toBe("skryba-ai-2026-01-01_2026-03-04.csv");
  expect(file.lines[1]).toBe("2026-01-10;pytanie;claude-opus-5-6;1;9000;1200;0,4;0");
  expect(file.lines.length).toBe(5);
  expect(notice()).toBe("Zużycie AI (4 wiersze) w pliku skryba-ai-2026-01-01_2026-03-04.csv.");

  // Zapytanie, które przyszło, gdy widok był otwarty, jest w następnym pliku.
  await server.remote(used("2026-03-04T08:00:00.000Z", "zdjęcie", "claude-opus-5-6", 0.75, 20_000, 1000));
  await click(button("7 dni"));
  await until(() => scope("csv-claude").includes("7 dni"), "zakres siedmiu dni");
  await click(save("csv-claude"));
  file = await last();
  expect(file.lines.at(-1)).toBe("2026-03-04;zdjęcie;claude-opus-5-6;2;60000;3500;2;0");
  await visit("#/");
});

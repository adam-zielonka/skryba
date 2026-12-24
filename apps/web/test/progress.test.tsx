import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Outlook, bookOutlook, bookProgress, countWords, manuscript, shiftDay, wordChanges, wordsOn } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { PROGRESS_DEFINITION, paceSentence, stateSentence } from "../src/lib/progress.ts";
import { button, click, created, draft, fakeServer, hasButton, launch, page, shutdown, sync, until } from "./harness.tsx";

// Dni wykresu liczą się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł aplikacji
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

const TODAY = "2026-12-24";

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  // Czwartek 24 grudnia 2026, 10:00 w Warszawie.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const BOOK = "Latarnia";
const ADDRESS = `#/z/${encodeURIComponent(BOOK)}`;
const plain = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const words = (count: number) => Array.from({ length: count }, () => "fala").join(" ");
const noon = (day: string) => `${day}T11:00:00.000Z`;
const book = (goal?: { words: number; deadline: string | null }, at = "2015-01-01T08:00:00.000Z") => draft("shelf.set", { shelf: BOOK, kind: "book", ...(goal ? { goal } : {}) }, "komputer", at);
const chapter = (id: string, count: number, day: string, extra: object = {}) => created(id, `Rozdział ${id}`, words(count), { shelf: BOOK, ...extra }, noon(day));
let version = 0;
const revised = (id: string, count: number, day: string, device = "komputer") => draft("work.revised", { workId: id, revisionId: `v${++version}`, baseRevisionId: null, text: words(count), origin: "editor" }, device, noon(day));

/** Rozdział, który rósł o podaną liczbę słów w kolejnych dniach kończących się dziś. */
function grown(daily: number[], id = "a") {
  const first = shiftDay(TODAY, 1 - daily.length);
  let total = 0;
  return daily.flatMap((change, index) => {
    total += change;
    const day = shiftDay(first, index);
    return index === 0 ? [chapter(id, total, day)] : change === 0 ? [] : [revised(id, total, day)];
  });
}
/** Piętnaście dni: 600 słów pierwszego dnia i po sto w każdym z czternastu następnych; dziś razem 2000. */
const STEADY = [600, ...Array.from({ length: 14 }, () => 100)];

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const chart = () => dialog()?.querySelector<HTMLElement>('[data-testid="trend-chart"]') ?? null;
const said = () => [...(dialog()?.querySelectorAll('[data-testid="progress-words"] p') ?? [])].map((node) => plain(node.textContent));
const legend = () => [...(dialog()?.querySelectorAll("ul li") ?? [])].map((node) => plain(node.textContent));
const marks = () => [...(dialog()?.querySelectorAll('[data-testid="trend-mark"]') ?? [])].map((node) => plain(node.textContent));
const lines = () => [...(chart()?.querySelectorAll("polyline") ?? [])].map((line) => ({ dashed: line.hasAttribute("stroke-dasharray"), color: line.getAttribute("stroke"), points: line.getAttribute("points") ?? "" }));
const tooltip = () => plain(chart()?.querySelector('[role="status"]')?.textContent);
const rows = () => [...(dialog()?.querySelectorAll('[data-testid="progress-table"] tbody tr') ?? [])].map((row) => [...row.querySelectorAll("td")].map((cell) => plain(cell.textContent)));
const keyOn = (key: string) => act(async () => void chart()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

async function openChart(): Promise<void> {
  await click(button("Wykres postępu"));
  await until(() => chart() !== null, "okno z wykresem");
}

async function show(goal: { words: number; deadline: string | null }, daily: number[] = STEADY) {
  const server = fakeServer();
  server.seed(book(goal), ...grown(daily));
  await launch(server.backend, ADDRESS);
  await openChart();
  return server;
}

function outlook(patch: Partial<Outlook>): Outlook {
  return { total: 2000, goal: 5000, remaining: 3000, over: 0, deadline: null, history: 30, pace: { days: 14, change: 1400, perDay: 100 }, forecast: null, ...patch };
}

test("zdania o stanie: liczba mnoga słów i dni dla 1, 2, 5, 21 i 22, termin przed nami, dziś, wczoraj i dawno", () => {
  const state = (patch: Partial<Outlook>) => plain(stateSentence(outlook(patch)));
  expect(state({})).toBe("Do celu brakuje 3000 słów; cel nie ma terminu.");
  expect(state({ remaining: 1 })).toBe("Do celu brakuje 1 słowa; cel nie ma terminu.");
  expect(state({ remaining: 2 })).toBe("Do celu brakuje 2 słów; cel nie ma terminu.");
  expect(state({ remaining: 22 })).toBe("Do celu brakuje 22 słów; cel nie ma terminu.");
  expect(state({ remaining: 61_240 })).toBe("Do celu brakuje 61 240 słów; cel nie ma terminu.");

  const due = (daysLeft: number, perDay: number | null, remaining = 3000) => state({ remaining, deadline: { day: shiftDay(TODAY, daysLeft - 1), daysLeft, perDay } });
  expect(due(21, 143)).toBe("Do celu brakuje 3000 słów, a do terminu (13 stycznia 2027) zostało 21 dni razem z dzisiejszym: to 143 słowa dziennie.");
  expect(due(2, 1500)).toBe("Do celu brakuje 3000 słów, a do terminu (25 grudnia 2026) zostały 2 dni razem z dzisiejszym: to 1500 słów dziennie.");
  expect(due(5, 1, 5)).toBe("Do celu brakuje 5 słów, a do terminu (28 grudnia 2026) zostało 5 dni razem z dzisiejszym: to 1 słowo dziennie.");
  expect(due(22, 2, 44)).toBe("Do celu brakuje 44 słów, a do terminu (14 stycznia 2027) zostały 22 dni razem z dzisiejszym: to 2 słowa dziennie.");
  expect(due(12, 22, 264)).toBe("Do celu brakuje 264 słów, a do terminu (4 stycznia 2027) zostało 12 dni razem z dzisiejszym: to 22 słowa dziennie.");

  expect(due(1, 3000)).toBe("Termin jest dziś, a do celu brakuje 3000 słów.");
  expect(due(0, null)).toBe("Termin minął wczoraj (23 grudnia 2026); do celu brakuje 3000 słów.");
  expect(due(-1, null)).toBe("Termin minął 2 dni temu (22 grudnia 2026); do celu brakuje 3000 słów.");
  expect(due(-4, null)).toBe("Termin minął 5 dni temu (19 grudnia 2026); do celu brakuje 3000 słów.");
  expect(due(-21, null, 1)).toBe("Termin minął 22 dni temu (2 grudnia 2026); do celu brakuje 1 słowa.");
  expect(due(-1000, null)).toBe("Termin minął 1001 dni temu (28 marca 2024); do celu brakuje 3000 słów.");
});

test("zdania o stanie po osiągnięciu celu: ile ponad cel, „przed terminem” tylko wtedy, gdy termin nie minął", () => {
  const done = (patch: Partial<Outlook>) => plain(stateSentence(outlook({ remaining: 0, ...patch })));
  expect(done({ total: 5000 })).toBe("Cel osiągnięty: rękopis ma 5000 słów, dokładnie tyle, ile zakłada cel.");
  expect(done({ total: 5001, over: 1 })).toBe("Cel osiągnięty: rękopis ma 5001 słów, o 1 słowo więcej niż cel.");
  expect(done({ total: 5002, over: 2 })).toBe("Cel osiągnięty: rękopis ma 5002 słowa, o 2 słowa więcej niż cel.");
  expect(done({ total: 82_300, goal: 80_000, over: 2300 })).toBe("Cel osiągnięty: rękopis ma 82 300 słów, o 2300 słów więcej niż cel.");
  expect(done({ total: 5022, over: 22, deadline: { day: "2027-01-13", daysLeft: 21, perDay: null } })).toBe("Cel osiągnięty przed terminem (13 stycznia 2027): rękopis ma 5022 słowa, o 22 słowa więcej niż cel.");
  expect(done({ total: 5000, deadline: { day: TODAY, daysLeft: 1, perDay: null } })).toBe("Cel osiągnięty przed terminem (24 grudnia 2026): rękopis ma 5000 słów, dokładnie tyle, ile zakłada cel.");
  // Termin minął: wykres nie wie, czy cel padł przed nim, więc o terminie milczy.
  expect(done({ total: 5000, deadline: { day: "2026-12-23", daysLeft: 0, perDay: null } })).toBe("Cel osiągnięty: rękopis ma 5000 słów, dokładnie tyle, ile zakłada cel.");
});

test("zdania o tempie: za krótka historia, rękopis stoi albo się skraca, prognoza przed terminem, w jego dniu i po nim", () => {
  const pace = (patch: Partial<Outlook>) => plain(paceSentence(outlook(patch)));
  expect(pace({ history: 0, pace: null })).toBe("");
  expect(pace({ history: 1, pace: null })).toBe("Rękopis ma dopiero 1 dzień historii, więc na prognozę z tempa jest za wcześnie.");
  expect(pace({ history: 2, pace: null })).toBe("Rękopis ma dopiero 2 dni historii, więc na prognozę z tempa jest za wcześnie.");

  const forecast = (afterDeadline: number | null, day: string | null = "2027-01-23") => ({ days: 30, day, afterDeadline });
  expect(pace({ forecast: forecast(null) })).toBe("W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie cel osiągniesz 23 stycznia 2027.");
  expect(pace({ forecast: forecast(10) })).toBe("W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie cel osiągniesz 23 stycznia 2027, 10 dni po terminie.");
  expect(pace({ forecast: forecast(1) })).toContain("23 stycznia 2027, 1 dzień po terminie.");
  expect(pace({ forecast: forecast(22) })).toContain("23 stycznia 2027, 22 dni po terminie.");
  expect(pace({ forecast: forecast(0) })).toContain("23 stycznia 2027, w dniu terminu.");
  expect(pace({ forecast: forecast(-1) })).toContain("23 stycznia 2027, 1 dzień przed terminem.");
  expect(pace({ forecast: forecast(-37) })).toContain("23 stycznia 2027, 37 dni przed terminem.");
  expect(pace({ forecast: forecast(null, null) })).toBe("W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie do celu jest ponad 10 lat.");

  // krótsze okno, małe tempo i liczba mnoga przyrostu
  expect(pace({ pace: { days: 3, change: 1, perDay: 1 / 3 } })).toBe("W ostatnich 3 dniach rękopis urósł o 1 słowo, średnio mniej niż jedno słowo dziennie.");
  expect(pace({ pace: { days: 5, change: 22, perDay: 4.4 } })).toBe("W ostatnich 5 dniach rękopis urósł o 22 słowa, średnio 4 słowa dziennie.");
  expect(pace({ pace: { days: 14, change: 14, perDay: 1 } })).toBe("W ostatnich 14 dniach rękopis urósł o 14 słów, średnio 1 słowo dziennie.");

  // rękopis stoi albo się skraca: przed celem nie ma z czego przewidywać, po celu to tylko wiadomość
  expect(pace({ pace: { days: 14, change: 0, perDay: 0 } })).toBe("W ostatnich 14 dniach rękopis nie urósł, więc prognozy z tempa nie ma.");
  expect(pace({ pace: { days: 14, change: -400, perDay: -400 / 14 } })).toBe("W ostatnich 14 dniach rękopis skrócił się o 400 słów, więc prognozy z tempa nie ma.");
  expect(pace({ remaining: 0, pace: { days: 14, change: 0, perDay: 0 } })).toBe("W ostatnich 14 dniach rękopis się nie zmienił.");
  expect(pace({ remaining: 0, pace: { days: 14, change: -2, perDay: -2 / 14 } })).toBe("W ostatnich 14 dniach rękopis skrócił się o 2 słowa.");
  expect(pace({ remaining: 0 })).toBe("W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie.");
});

test("książka z celem i terminem: wykres otwiera się z nagłówka, ma legendę, znaczniki i te same liczby słowami", async () => {
  await show({ words: 5000, deadline: "2027-01-13" });
  expect(plain(dialog()?.querySelector("h2")?.textContent)).toBe("Postęp rękopisu");
  expect(chart()?.getAttribute("aria-label")).toBe("Postęp rękopisu książki „Latarnia”: 2000 z 5000 słów celu. Strzałki wybierają dzień.");
  expect(legend()).toEqual(["Rękopis", "Prognoza w ostatnim tempie", "Potrzebne tempo do terminu"]);
  expect(marks()).toEqual(["dziś", "termin 13 sty"]);
  expect(plain(chart()?.textContent)).toContain("cel 5000");
  expect(said()).toEqual([
    "Do celu brakuje 3000 słów, a do terminu (13 stycznia 2027) zostało 21 dni razem z dzisiejszym: to 143 słowa dziennie.",
    "W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie cel osiągniesz 23 stycznia 2027, 10 dni po terminie.",
    PROGRESS_DEFINITION,
  ]);
  // Nagłówek książki mówi to samo o dniach i słowach na dzień.
  expect(plain(page())).toContain("40% z 5000 słów · zostało 3000 · 143 słów dziennie do 13 stycznia 2027");

  // Trzy linie: potrzebne tempo i prognoza wychodzą z dzisiejszej sumy, prognoza jest przerywana i w barwie rękopisu.
  const drawn = lines();
  expect(drawn.map((line) => [line.color, line.dashed])).toEqual([
    ["var(--chart-journal)", false],
    ["var(--chart-book)", true],
    ["var(--chart-book)", false],
  ]);
  const start = drawn[2]?.points.split(" ").at(-1);
  expect(drawn[0]?.points.split(" ")[0]).toBe(start);
  expect(drawn[1]?.points.split(" ")[0]).toBe(start);
  // Oś kończy się na terminie: potrzebne tempo dochodzi tam do celu, prognoza zostaje poniżej.
  expect(drawn[0]?.points.split(" ").at(-1)?.startsWith("100,")).toBe(true);
  expect(drawn[1]?.points.split(" ").at(-1)?.startsWith("100,")).toBe(true);

  // Klawiatura: pierwsza strzałka staje na dzisiejszym dniu, następne chodzą dzień po dniu, także w przyszłość.
  await keyOn("ArrowLeft");
  expect(tooltip()).toBe("czwartek, 24 grudnia 2026 (dziś)2000rękopis+100 tego dnia");
  await keyOn("ArrowLeft");
  expect(tooltip()).toBe("środa, 23 grudnia 20261900rękopis+100 tego dnia");
  await keyOn("ArrowRight");
  await keyOn("ArrowRight");
  expect(tooltip()).toBe("piątek, 25 grudnia 20262100prognoza2150potrzebne tempo");
  await keyOn("End");
  expect(tooltip()).toBe("środa, 13 stycznia 20274000prognoza5000potrzebne tempo");
  await keyOn("Home");
  expect(tooltip()).toBe("środa, 9 grudnia 20260rękopis");
  await keyOn("PageUp");
  expect(tooltip()).toBe("niedziela, 13 grudnia 2026900rękopis+100 tego dnia");
  // Wyjście z wykresu chowa dymek.
  await act(async () => void chart()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(tooltip()).toBe("");

  // Te same liczby w tabeli, tydzień po tygodniu, z dzisiejszą sumą na końcu.
  await click(button("Liczby tydzień po tygodniu"));
  expect(rows()).toEqual([
    ["10 gru – 13 gru", "+900", "900"],
    ["14 gru – 20 gru", "+700", "1600"],
    ["21 gru – 24 gru", "+400", "2000"],
  ]);
});

test("dotknięcie zostawia dymek, dopóki autor nie dotknie ekranu gdzie indziej; wskaźnik myszy chowa go, wychodząc", async () => {
  await show({ words: 5000, deadline: "2027-01-13" });
  const frame = chart();
  if (!frame) throw new Error("brak wykresu");
  // Oś ma 35 dni (od 9 grudnia do terminu), więc przy szerokości 350 pikseli dzień to 10 pikseli.
  frame.getBoundingClientRect = () => ({ left: 0, top: 0, right: 350, bottom: 200, width: 350, height: 200, x: 0, y: 0, toJSON: () => ({}) });
  const pointer = (type: string, x: number, pointerType: string, target: Element | null = frame) => act(async () => void target?.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, pointerType })));

  // Palec: przeglądarka zgłasza wyjście wskaźnika, gdy tylko palec się podniesie, a dymek ma zostać do przeczytania.
  await pointer("pointerdown", 150, "touch");
  expect(tooltip()).toBe("czwartek, 24 grudnia 2026 (dziś)2000rękopis+100 tego dnia");
  await pointer("pointerup", 150, "touch");
  await pointer("pointerout", 150, "touch");
  expect(tooltip()).toBe("czwartek, 24 grudnia 2026 (dziś)2000rękopis+100 tego dnia");
  // Przesunięcie palca w poziomie wybiera inny dzień; w pionie okno dalej się przewija.
  expect(frame.className).toContain("touch-pan-y");
  await pointer("pointerdown", 150, "touch");
  await pointer("pointermove", 200, "touch");
  expect(tooltip()).toBe("wtorek, 29 grudnia 20262500prognoza2750potrzebne tempo");
  await pointer("pointerout", 200, "touch");
  // Dotknięcie poza wykresem chowa dymek.
  await pointer("pointerdown", 10, "touch", dialog()?.querySelector("h2") ?? null);
  expect(tooltip()).toBe("");
  // Gest, który przeglądarka zabrała na przewijanie, nie zostawia dymka.
  await pointer("pointerdown", 150, "touch");
  expect(tooltip()).not.toBe("");
  await pointer("pointercancel", 150, "touch");
  expect(tooltip()).toBe("");

  // Mysz: dymek idzie za wskaźnikiem i znika, gdy wskaźnik wyjdzie z wykresu.
  await pointer("pointermove", 0, "mouse");
  expect(tooltip()).toBe("środa, 9 grudnia 20260rękopis");
  await pointer("pointerout", 0, "mouse");
  expect(tooltip()).toBe("");
});

test("książka bez celu nie ma wykresu; cel bez terminu daje samą prognozę", async () => {
  const server = fakeServer();
  server.seed(book(), ...grown(STEADY));
  await launch(server.backend, ADDRESS);
  expect(hasButton("Wykres postępu")).toBe(false);

  // Autor ustawia cel na innym urządzeniu: przycisk pojawia się przy celu.
  await server.remote(draft("shelf.set", { shelf: BOOK, goal: { words: 5000, deadline: null } }));
  await until(() => hasButton("Wykres postępu"), "przycisk wykresu");
  await openChart();
  expect(legend()).toEqual(["Rękopis", "Prognoza w ostatnim tempie"]);
  expect(marks()).toEqual(["dziś"]);
  expect(said().slice(0, 2)).toEqual(["Do celu brakuje 3000 słów; cel nie ma terminu.", "W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie cel osiągniesz 23 stycznia 2027."]);
  // Bez terminu oś sięga do dnia z prognozy, a prognoza dochodzi tam do celu.
  await keyOn("End");
  expect(tooltip()).toBe("sobota, 23 stycznia 20275000prognoza");

  // Pisanie na innym urządzeniu zmienia zdania pod otwartym wykresem.
  await server.remote(revised("a", 2500, TODAY, "telefon"));
  await until(() => said()[0]?.includes("2500") ?? false, "nowa suma w zdaniu");
  expect(said()[0]).toBe("Do celu brakuje 2500 słów; cel nie ma terminu.");
  // Cel zdjęty na innym urządzeniu: okno znika razem z nim.
  await server.remote(draft("shelf.set", { shelf: BOOK, goal: null }));
  await until(() => chart() === null, "okno zamknięte");
  expect(hasButton("Wykres postępu")).toBe(false);
});

test("termin dziś i termin wczoraj: zdanie mówi, jak jest, a znacznik terminu stoi na osi", async () => {
  await show({ words: 5000, deadline: TODAY });
  expect(said()[0]).toBe("Termin jest dziś, a do celu brakuje 3000 słów.");
  expect(said()[1]).toBe("W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie; w tym tempie cel osiągniesz 23 stycznia 2027, 30 dni po terminie.");
  expect(marks()).toEqual(["dziś, termin"]);
  expect(legend()).toEqual(["Rękopis", "Prognoza w ostatnim tempie"]);
  await shutdown();

  disk.clear();
  localStorage.clear();
  await show({ words: 5000, deadline: "2026-12-23" });
  expect(said()[0]).toBe("Termin minął wczoraj (23 grudnia 2026); do celu brakuje 3000 słów.");
  expect(said()[1]).toContain("w tym tempie cel osiągniesz 23 stycznia 2027, 31 dni po terminie.");
  expect(marks()).toEqual(["dziś", "termin 23 gru"]);
  expect(plain(page())).toContain("termin minął 23 grudnia 2026");
});

test("książka ponad celem i książka, która się skróciła: jedna linia, bez legendy, i zdanie, które jest prawdą", async () => {
  await show({ words: 1500, deadline: "2027-01-13" });
  expect(said().slice(0, 2)).toEqual(["Cel osiągnięty przed terminem (13 stycznia 2027): rękopis ma 2000 słów, o 500 słów więcej niż cel.", "W ostatnich 14 dniach rękopis urósł o 1400 słów, średnio 100 słów dziennie."]);
  expect(legend()).toEqual([]);
  expect(lines()).toHaveLength(1);
  expect(marks()).toEqual(["dziś"]);
  // Oś kończy się dziś: ostatni punkt krzywej stoi na prawej krawędzi.
  expect(lines()[0]?.points.split(" ").at(-1)?.startsWith("100,")).toBe(true);
  await shutdown();

  disk.clear();
  localStorage.clear();
  await show({ words: 5000, deadline: null }, [3000, ...Array.from({ length: 18 }, () => 0), -400]);
  expect(said().slice(0, 2)).toEqual(["Do celu brakuje 2400 słów; cel nie ma terminu.", "W ostatnich 14 dniach rękopis skrócił się o 400 słów, więc prognozy z tempa nie ma."]);
  expect(legend()).toEqual([]);
  expect(lines()).toHaveLength(1);
  await keyOn("ArrowLeft");
  expect(tooltip()).toBe("czwartek, 24 grudnia 2026 (dziś)2600rękopis−400 tego dnia");
});

test("rozdziały wgrane pod datami sprzed lat: wykres zaczyna od ostatnich miesięcy, a całą historię pokazuje na życzenie", async () => {
  const server = fakeServer();
  server.seed(
    book({ words: 20_000, deadline: null }),
    chapter("r1", 5000, "2026-10-01", { origin: "import", date: "2016-03-01" }),
    chapter("r2", 7000, "2026-10-01", { origin: "import", date: "2019-11-20" }),
    revised("r2", 7400, "2026-10-05"),
  );
  await launch(server.backend, ADDRESS);
  await openChart();
  const range = () => [...(dialog()?.querySelectorAll('[aria-label="Zakres wykresu"] button') ?? [])].map((item) => [plain(item.textContent), item.getAttribute("data-state")]);
  expect(range()).toEqual([
    ["Od 5 paź 2026", "on"],
    ["Cała historia", "off"],
  ]);
  expect(said().slice(0, 2)).toEqual(["Do celu brakuje 7600 słów; cel nie ma terminu.", "W ostatnich 14 dniach rękopis nie urósł, więc prognozy z tempa nie ma."]);
  // Zakres zaczyna się z poziomu, który rękopis miał przed nim, nie od zera.
  await keyOn("Home");
  expect(tooltip()).toBe("niedziela, 4 października 202612 000rękopis");
  await click(button("Liczby tydzień po tygodniu"));
  expect(rows()[0]).toEqual(["5 paź – 11 paź", "+400", "12 400"]);

  await click(button("Cała historia"));
  expect(range().map((item) => item[1])).toEqual(["off", "on"]);
  expect(plain(dialog()?.textContent)).toContain("Liczby rok po roku");
  expect(rows().map((row) => row.join(" "))).toEqual(["2016 +5000 5000", "2017 — 5000", "2018 — 5000", "2019 +7000 12 000", "2020 — 12 000", "2021 — 12 000", "2022 — 12 000", "2023 — 12 000", "2024 — 12 000", "2025 — 12 000", "2026 +400 12 400"]);
  await keyOn("Home");
  expect(tooltip()).toBe("poniedziałek, 29 lutego 20160rękopis");
  // Zdania nie zależą od zakresu.
  expect(said()[0]).toBe("Do celu brakuje 7600 słów; cel nie ma terminu.");
});

test("jeden dzień historii: wykres ma linię od zera, a o tempie mówi, że jest za wcześnie", async () => {
  await show({ words: 5000, deadline: "2027-01-13" }, [400]);
  expect(said().slice(0, 2)).toEqual([
    "Do celu brakuje 4600 słów, a do terminu (13 stycznia 2027) zostało 21 dni razem z dzisiejszym: to 220 słów dziennie.",
    "Rękopis ma dopiero 1 dzień historii, więc na prognozę z tempa jest za wcześnie.",
  ]);
  expect(legend()).toEqual(["Rękopis", "Potrzebne tempo do terminu"]);
  const manuscriptLine = lines().at(-1)?.points.split(" ") ?? [];
  expect(manuscriptLine).toHaveLength(2);
  expect(manuscriptLine[0]).toBe("0,100");
  await keyOn("Home");
  expect(tooltip()).toBe("środa, 23 grudnia 20260rękopis");
  await click(button("Liczby dzień po dniu"));
  expect(rows()).toEqual([["24 gru", "+400", "400"]]);
});

test("pusta książka z celem: wykres jest, zdanie mówi, ile brakuje, a o tempie milczy", async () => {
  const server = fakeServer();
  server.seed(book({ words: 5000, deadline: null }));
  await launch(server.backend, ADDRESS);
  await openChart();
  expect(said()).toEqual(["Do celu brakuje 5000 słów; cel nie ma terminu.", PROGRESS_DEFINITION]);
  expect(lines()).toHaveLength(1);
  expect(legend()).toEqual([]);
});

test("biblioteka pokazowa: ślad każdego tekstu daje jego liczbę słów, a krzywa książki kończy się na dzisiejszej sumie", async () => {
  await launch(createDemoBackend(), `#/z/${encodeURIComponent("Kantor pamięci")}`);
  const library = sync.getState().library;
  const works = Object.values(library.works);
  expect(works.length).toBeGreaterThan(30);
  const { byWork } = wordChanges(library, new Set(works.map((work) => work.id)));
  // Niezmiennik, na którym stoi wykres: suma wpisów śladu tekstu to jego dzisiejsza liczba słów.
  for (const work of works) expect([work.id, byWork.get(work.id) ?? 0]).toEqual([work.id, countWords(work.text)]);

  const chapters = manuscript(library, "Kantor pamięci").chapters;
  expect(chapters).toHaveLength(7);
  const progress = bookProgress(library, "Kantor pamięci", TODAY);
  const total = chapters.reduce((sum, work) => sum + countWords(work.text), 0);
  expect(progress.total).toBe(total);
  expect(progress.points.at(-1)?.words).toBe(total);
  expect(progress.points.reduce((sum, point) => sum + point.change, 0)).toBe(total);
  // Wersja pokazowa ma dołek po skreśleniach sprzed szesnastu dni i tempo z ostatnich dwóch tygodni.
  expect(wordsOn(progress, shiftDay(TODAY, -17))).toBe(total);
  expect(wordsOn(progress, shiftDay(TODAY, -15))).toBeLessThan(total - 50);
  const view = bookOutlook(progress, library.shelves["Kantor pamięci"]?.goal ?? { words: 1, deadline: null }, TODAY);
  expect(view.pace?.days).toBe(14);
  expect(view.pace?.change).toBeGreaterThan(50);
  expect(view.forecast?.afterDeadline).toBeGreaterThan(0);

  await openChart();
  expect(legend()).toEqual(["Rękopis", "Prognoza w ostatnim tempie", "Potrzebne tempo do terminu"]);
  expect(said()[0]).toMatch(/^Do celu brakuje \d+ słów, a do terminu \(14 stycznia 2027\) zostały 22 dni razem z dzisiejszym: to \d+ sł\S+ dziennie\.$/);
  expect(said()[1]).toMatch(/^W ostatnich 14 dniach rękopis urósł o \d+ sł\S+, średnio \d+ sł\S+ dziennie; w tym tempie cel osiągniesz \d+ \S+ \d{4}, \d+ dni po terminie\.$/);
});

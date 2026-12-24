import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { saveOpenWork } from "../src/lib/actions.ts";
import { duration, durationLong, strokeAt, writtenSeconds } from "../src/lib/writingtime.ts";
import { button, choose, click, created, draft, fakeServer, key, launch, openWork, page, press, settled, shutdown, sync, until, view, visit } from "./harness.tsx";

// Dni czasu pisania liczą się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł aplikacji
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
  // Środa 4 marca 2026, 10:00 w Warszawie. Zegar stoi, dopóki test go nie przesunie.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 4, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TEXT = "Latarnik liczyl fale.";

/** Tekst bez twardych spacji, którymi czas trzyma liczbę przy jednostce. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
/** Autor dopisuje słowo po przerwie tylu sekund. */
async function typeAfter(seconds: number, text = " i"): Promise<void> {
  later(seconds);
  await key(text);
}
/**
 * Autozapis bez czekania ośmiu sekund: edytor zapisuje to, co trzyma, tą samą drogą co po chwili bez pisania.
 * (Zejście strony z ekranu też zapisuje, ale w przeglądarce bez blokad kart kończy przy tym sklejanie wersji.)
 */
const autosave = () => act(async () => saveOpenWork());
const saveNow = () => press("s", { ctrlKey: true });
type Version = { origin: string; seconds?: number; text: string };
const versions = (server: ReturnType<typeof fakeServer>): Version[] =>
  server.log.flatMap((event) => (event.type === "work.revised" ? [{ origin: event.payload.origin, text: event.payload.text, ...(event.payload.seconds === undefined ? {} : { seconds: event.payload.seconds }) }] : []));
const times = (server: ReturnType<typeof fakeServer>) => versions(server).map((version) => `${version.origin}:${version.seconds ?? "-"}`);
const panelOf = (testId: string) => document.querySelector(`[data-testid="${testId}"]`);
const tile = (label: string, scope: ParentNode = document) => {
  const found = [...scope.querySelectorAll("p")].find((p) => p.textContent === label);
  return plain(found?.parentElement?.textContent);
};

async function atEnd(): Promise<void> {
  await act(async () => view()?.dispatch({ selection: { anchor: view()?.state.doc.length ?? 0 } }));
}

test("czas pisania: liczą się odstępy między naciśnięciami, a przerwa dłuższa niż minuta nie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await atEnd();

  // Pierwsze naciśnięcie nie ma jeszcze od czego liczyć; potem 10 s, 20 s i dokładnie minuta namysłu.
  await key(" Potem");
  await typeAfter(10);
  await typeAfter(20);
  await typeAfter(60);
  // Herbata: pięć minut. Po powrocie liczy się dopiero następny odstęp.
  await typeAfter(300);
  await typeAfter(30.4);
  await saveNow();
  await settled();
  expect(times(server)).toEqual(["editor:120"]);

  // Reszta poniżej sekundy (0,4 s) zostaje w liczniku i dochodzi do następnej wersji.
  await typeAfter(15);
  await typeAfter(0.7);
  await saveNow();
  await settled();
  expect(times(server)).toEqual(["editor:120", "editor:16"]);

  // Jedno naciśnięcie po długiej przerwie to wersja bez czasu: nie ma pola, a nie „zero sekund”.
  await typeAfter(600);
  await saveNow();
  await settled();
  expect(times(server)).toEqual(["editor:120", "editor:16", "editor:-"]);
  expect(Object.hasOwn(versions(server)[2] ?? {}, "seconds")).toBe(false);
});

test("czas pisania: cofnięty zegar i przyjęta poprawka Claude nie są pisaniem", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  Object.assign(server.backend, {
    proofread: vi.fn(async () => ({ summary: "Jedna literówka.", suggestions: [{ original: "liczyl", replacement: "liczył", category: "ortografia", explanation: "Brak ogonka." }] })),
  });
  await openWork(server.backend, "a");
  await atEnd();

  await key(" Raz");
  await typeAfter(40);
  // Zegar urządzenia cofnął się o godzinę (zmiana czasu): odstęp ujemny niczego nie dolicza i niczego nie psuje.
  later(-3600);
  await key(" dwa");
  await typeAfter(5);

  // Poprawka przyjęta od Claude zmienia tekst, ale nie jest naciśnięciem: wersja z poprawką czasu nie niesie.
  await click(button("Korekta"));
  await until(() => document.querySelector('aside[aria-label="Korekta"]') !== null, "panel korekty");
  await click(button("Sprawdź tekst"));
  await until(() => page().includes("Jedna literówka."), "wynik korekty");
  later(20);
  await click(button("Popraw"));
  await autosave();
  await settled();
  expect(versions(server).at(-1)).toMatchObject({ origin: "ai", text: expect.stringContaining("liczył") });
  expect(times(server)).toEqual(["ai:-"]);

  // To, co autor napisał przed poprawką (45 s), czeka na następną wersję z edytora. Odstęp liczy się od
  // ostatniego naciśnięcia, nie od poprawki: 20 s i 10 s to razem pół minuty, więc dalej jedno pisanie.
  await atEnd();
  await typeAfter(10);
  await typeAfter(5);
  await autosave();
  await settled();
  expect(times(server)).toEqual(["ai:-", "editor:80"]);
});

test("czas pisania bez sieci: autozapisy sklejone w kolejce niosą razem cały czas", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await atEnd();
  server.hold();
  // Pierwszy zapis wychodzi i utyka w drodze; kolejne czekają za nim i sklejają się ze sobą.
  await key(" Raz");
  await typeAfter(30);
  await autosave();
  await typeAfter(20);
  await typeAfter(25);
  await autosave();
  await typeAfter(15);
  await autosave();
  expect(sync.getState().pendingCount).toBe(2);
  server.release();
  await settled();
  expect(times(server)).toEqual(["editor:30", "editor:60"]);

  // Statystyki na urządzeniu pokazują ten sam czas, który ma serwer: półtorej minuty.
  await visit("#/statystyki");
  await until(() => panelOf("stats-time") !== null, "panel czasu pisania");
  expect(tile("Czas pisania", panelOf("stats-time") ?? document)).toBe("Czas pisania2 minw 1 dniu");
});

/** Wersja tekstu zapisana kiedyś z edytora, z czasem albo bez. */
let n = 0;
const revised = (workId: string, text: string, at: string, seconds?: number, device = "komputer") =>
  draft("work.revised", { workId, revisionId: `t-${++n}`, baseRevisionId: null, text, origin: "editor", ...(seconds === undefined ? {} : { seconds }) }, device, at);
const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");

test("statystyki: historia sprzed pomiaru nie udaje zera, tylko mówi, od kiedy czas się liczy", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Latarnia", "", { shelf: "Opowiadania" }, "2026-02-10T08:00:00.000Z"),
    // Zbiór bez ustawień z tekstem bez daty jest teczką, więc jego słowa stoją w kolumnie teczek.
    created("b", "Sen", "", { shelf: "Sennik" }, "2026-02-10T08:00:00.000Z"),
    // Luty: pisanie bez pomiaru. Od 20 lutego urządzenie mierzy czas.
    revised("a", words(400), "2026-02-12T09:00:00.000Z"),
    revised("b", words(90), "2026-02-16T09:00:00.000Z"),
    revised("a", words(700), "2026-02-20T09:00:00.000Z", 1800),
    revised("a", words(1000), "2026-03-02T09:00:00.000Z", 2700),
    revised("a", words(1000).replace("słowo0", "początek"), "2026-03-03T09:00:00.000Z", 900),
    revised("b", words(120), "2026-03-03T19:00:00.000Z"),
  );
  await launch(server.backend, "#/statystyki");
  await until(() => panelOf("stats-time") !== null, "panel czasu pisania");
  const panel = () => panelOf("stats-time")?.closest("section") ?? document.body;

  // 30 dni: 30 + 45 + 15 minut w trzech dniach; tempo z 600 słów napisanych w mierzonych godzinach.
  expect(plain(panel().textContent)).toContain("Mierzony od 20 lutego 2026: wcześniejsze dni nie mają pomiaru.");
  expect(tile("Czas pisania", panel())).toBe("Czas pisania1 godz. 30 minw 3 dniach");
  expect(tile("Średnio dziennie", panel())).toBe("Średnio dziennie30 minw dniach z pomiarem");
  expect(plain(panel().textContent)).toContain("Minuty pisania dzień po dniu");
  expect(tile("Tempo", panel())).toBe("Tempo400słów na godzinę pisania");
  // Wykres zaczyna się w dniu, od którego jest pomiar: trzynaście kolumn (20 lutego – 4 marca), nie trzydzieści.
  expect(panel().querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Czas pisania dzień po dniu, w ostatnich 30 dniach: razem 1 godzina 30 minut.");
  expect(panel().querySelectorAll('[role="img"] > div.flex > div').length).toBe(13);

  // Zestawienie dzień po dniu: kreska tam, gdzie nikt nie mierzył, i dzień bez przyrostu słów, ale z czasem.
  await click(button("Dzień"));
  const rows = () => [...document.querySelectorAll("table tbody tr")].map((row) => plain([...row.querySelectorAll("td")].map((cell) => cell.textContent).join("|")));
  expect(document.querySelector("table thead")?.textContent).toContain("Czas pisania");
  expect(rows()).toEqual([
    "1|wtorek, 3 marca 2026|0|0|30|15 min|30",
    "2|poniedziałek, 2 marca 2026|0|0|300|45 min|300",
    "3|piątek, 20 lutego 2026|0|0|300|30 min|300",
    "4|poniedziałek, 16 lutego 2026|0|0|90|—|90",
    "5|czwartek, 12 lutego 2026|0|0|400|—|400",
  ]);

  // Zbiór, w którym nikt nie mierzył czasu: jedno zdanie zamiast zer, a zestawienie nie ma pustej kolumny.
  await choose(document.querySelector('button[aria-label="Zbiór"]'), "Sennik");
  await until(() => panelOf("time-empty") !== null, "zdanie o braku pomiaru");
  expect(panelOf("time-empty")?.textContent).toBe("W tym okresie nie ma zmierzonego czasu pisania.");
  expect(plain(panelOf("time-empty")?.closest("section")?.textContent)).toContain("Mierzony od 20 lutego 2026: wcześniejsze dni nie mają pomiaru.");
  expect(panelOf("stats-time")).toBeNull();
  expect(document.querySelector("table thead")?.textContent).not.toContain("Czas pisania");

  // Ostatnie 7 dni zaczynają się po pierwszym dniu pomiaru: nie ma czego zastrzegać.
  await choose(document.querySelector('button[aria-label="Zbiór"]'), "Wszystkie zbiory");
  await click(button("7 dni"));
  await until(() => !plain(panel().textContent).includes("wcześniejsze dni"), "czas z siedmiu dni");
  expect(tile("Czas pisania", panel())).toBe("Czas pisania1 godz.w 2 dniach");
  expect(plain(panel().textContent)).toContain("Mierzony od 20 lutego 2026.");
  expect(tile("Tempo", panel())).toBe("Tempo300słów na godzinę pisania");
  expect(plain(panel().textContent)).not.toContain("wcześniejsze dni");
});

test("statystyki: biblioteka bez zmierzonego czasu mówi, kiedy się pojawi, a tempo z kilku sekund nie udaje pomiaru", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "", {}, "2026-02-10T08:00:00.000Z"), revised("a", words(400), "2026-03-02T09:00:00.000Z"));
  await launch(server.backend, "#/statystyki");
  await until(() => panelOf("time-none") !== null, "zdanie o czasie pisania");
  expect(panelOf("time-none")?.textContent).toBe("Czas pisania pojawi się tutaj, gdy coś napiszesz w edytorze. Dawniejsze pisanie zostaje bez czasu: nie był wtedy mierzony.");
  expect(panelOf("stats-time")).toBeNull();
  expect(page()).not.toContain("Tempo");

  // Drugie urządzenie zapisuje pierwszą wersję z czasem: czterdzieści sekund to za mało na tempo.
  await server.remote(revised("a", words(420), "2026-03-04T08:30:00.000Z", 40, "telefon"));
  await until(() => panelOf("stats-time") !== null, "panel czasu pisania");
  const panel = panelOf("stats-time")?.closest("section") ?? document.body;
  expect(tile("Czas pisania", panel)).toBe("Czas pisaniamniej niż minutaw 1 dniu");
  expect(tile("Tempo", panel)).toBe("Tempo—za mało pomiaru");
  expect(plain(panel.textContent)).toContain("Mierzony od 4 marca 2026: wcześniejsze dni nie mają pomiaru.");
});

test("czas słowami: minuty, godziny i polskie liczebniki", () => {
  expect([0, 1, 59, 60, 89, 90, 3540, 3570, 3600, 3660, 7500, 86_400 * 5].map((seconds) => plain(duration(seconds)))).toEqual([
    "0 min",
    "mniej niż minuta",
    "mniej niż minuta",
    "1 min",
    "1 min",
    "2 min",
    "59 min",
    "1 godz.",
    "1 godz.",
    "1 godz. 1 min",
    "2 godz. 5 min",
    "120 godz.",
  ]);
  // Liczba nie odrywa się od jednostki przy łamaniu wiersza.
  expect(duration(7500)).toBe("2\u00a0godz. 5\u00a0min");
  expect([60, 120, 300, 1320, 3600, 7200, 18_000, 3660, 79_320 + 3600 * 0].map(durationLong)).toEqual([
    "1 minuta",
    "2 minuty",
    "5 minut",
    "22 minuty",
    "1 godzina",
    "2 godziny",
    "5 godzin",
    "1 godzina 1 minuta",
    "22 godziny 2 minuty",
  ]);
});

test("licznik pisania: odstęp do minuty się liczy, dłuższy i ujemny nie, a wersja zabiera pełne sekundy", () => {
  let typing = { last: null as number | null, ms: 0 };
  typing = strokeAt(typing, 1_000_000);
  expect(typing).toEqual({ last: 1_000_000, ms: 0 });
  typing = strokeAt(typing, 1_060_000);
  expect(typing.ms).toBe(60_000);
  typing = strokeAt(typing, 1_120_001);
  expect(typing).toEqual({ last: 1_120_001, ms: 60_000 });
  typing = strokeAt(typing, 1_100_000);
  expect(typing).toEqual({ last: 1_100_000, ms: 60_000 });
  typing = strokeAt(typing, 1_100_999);
  expect(typing.ms).toBe(60_999);
  expect(writtenSeconds(typing.ms)).toBe(60);
  expect(writtenSeconds(999)).toBe(0);
  expect(writtenSeconds(-5)).toBe(0);
  // Karta otwarta tygodniami nie wyśle więcej niż doba, którą przyjmuje serwer.
  expect(writtenSeconds(86_400_000 * 3)).toBe(86_400);
});

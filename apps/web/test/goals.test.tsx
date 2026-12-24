import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { click, created, draft, fakeServer, launch, page, settled, shutdown, sync, type, until, visit } from "./harness.tsx";

// Dni, tygodnie i miesiące liczą się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł
// aplikacji zbuduje swoje formaty dat, stąd ustawienie jeszcze przed importami.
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
  // Środa 4 marca 2026, 10:00 w Warszawie: tydzień zaczął się w poniedziałek 2 marca.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 4, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const meter = (id: string) => document.querySelector(`[data-testid="goal-${id}"]`);
/** Napis miernika; odstęp między tysiącami jest w nim twardą spacją, tu zwykłą. */
const shown = (id: string, scope: ParentNode = document) => scope.querySelector(`[data-testid="goal-${id}"]`)?.textContent?.replace(/\u00a0/g, " ");
const panel = () => document.querySelector('[data-testid="stats-goals"]');
const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const leave = (input: Element | null) => act(async () => void input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
const prefsPosted = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "prefs.set").map((event) => event.payload);

/** Biblioteka z pisaniem w lutym, w niedzielę 1 marca, w poniedziałek 2 marca i dziś. */
function written() {
  const server = fakeServer();
  server.seed(
    created("luty", "Luty", words(500), {}, "2026-02-27T10:00:00.000Z"),
    created("niedziela", "Niedziela", words(400), {}, "2026-03-01T10:00:00.000Z"),
    created("tydzien", "Poniedziałek", words(250), {}, "2026-03-02T10:00:00.000Z"),
    draft("work.revised", { workId: "tydzien", revisionId: "r-tydzien-2", baseRevisionId: "r-tydzien", text: words(370), origin: "editor" }, "komputer", "2026-03-04T07:00:00.000Z"),
  );
  return server;
}

test("Dziś: cel, którego autor nie ustawił, nie zajmuje miejsca; ustawiony na innym urządzeniu pojawia się od razu", async () => {
  const server = written();
  await launch(server.backend, "#/");
  await until(() => page().includes("Dziś napisane"), "pasek dnia");
  expect(page()).toContain("120 słów");
  expect(meter("day")).toBeNull();
  expect(meter("week")).toBeNull();
  expect(meter("month")).toBeNull();

  // Telefon ustawia cel tygodniowy: liczy się od poniedziałku, więc niedzielne 400 słów do niego nie wchodzi.
  await server.remote(draft("prefs.set", { weeklyGoal: 1000 }, "telefon"));
  await until(() => meter("week") !== null, "cel tygodniowy");
  expect(shown("week")).toBe("Ten tydzień370 z 1000 słów · 37%");
  expect(meter("week")?.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("Cel tygodniowy: 37%");
  expect(meter("month")).toBeNull();
  expect(meter("day")).toBeNull();

  // Cel miesięczny równy temu, co już powstało w marcu: mówią o tym słowa, nie sam pełny pasek.
  await server.remote(draft("prefs.set", { monthlyGoal: 770, dailyGoal: 300 }, "telefon"));
  await until(() => meter("month") !== null, "cel miesięczny");
  expect(shown("month")).toBe("Ten miesiąc770 z 770 słów · cel osiągnięty");
  expect(shown("day")).toBe("40% dziennego celu · 300 słów");

  // Wyłączony cel znika, pozostałe zostają.
  await server.remote(draft("prefs.set", { weeklyGoal: null }, "telefon"));
  await until(() => meter("week") === null, "cel tygodniowy wyłączony");
  expect(meter("month")).not.toBeNull();
});

test("cel dzienny bez jednego słowa to jeszcze nie cel osiągnięty", async () => {
  const server = written();
  server.seed(draft("prefs.set", { dailyGoal: 121, weeklyGoal: 1, monthlyGoal: 1_000_000 }));
  await launch(server.backend, "#/");
  await until(() => meter("day") !== null, "pasek dnia");
  expect(shown("day")).toBe("99% dziennego celu · 121 słów");
  // Odmiana przy jednym słowie i długa liczba, która na telefonie schodzi pod nazwę okresu.
  expect(shown("week")).toBe("Ten tydzień370 z 1 słowa · cel osiągnięty");
  expect(shown("month")).toBe("Ten miesiąc770 z 1 000 000 słów · 0%");

  await act(async () => void sync.dispatch("prefs.set", { dailyGoal: 120 }));
  expect(shown("day")).toBe("Cel na dziś osiągnięty · 120 słów");
});

test("ustawienia: cel tygodniowy i miesięczny zapisują się przy wyjściu z pola, a odmowa zostawia zapisaną liczbę", async () => {
  const server = written();
  await launch(server.backend, "#/ustawienia/pisanie");
  await until(() => field("Tygodniowy cel słów") !== null, "pola celów");
  expect(field("Tygodniowy cel słów")?.value).toBe("");
  expect(field("Miesięczny cel słów")?.value).toBe("");

  await type(field("Tygodniowy cel słów"), "2 000");
  await leave(field("Tygodniowy cel słów"));
  await type(field("Miesięczny cel słów"), "8000");
  await leave(field("Miesięczny cel słów"));
  await settled();
  expect(server.library().prefs).toEqual({ weeklyGoal: 2000, monthlyGoal: 8000 });
  expect(field("Tygodniowy cel słów")?.value).toBe("2000");

  for (const [label, name, refused] of [
    ["Tygodniowy cel słów", "Tygodniowy", "0"],
    ["Miesięczny cel słów", "Miesięczny", "1000001"],
  ] as const) {
    const before = field(label)?.value;
    await type(field(label), refused);
    await leave(field(label));
    expect(sync.getState().notice?.text).toBe(`${name} cel to liczba słów od 1 do 1 000 000.`);
    expect(field(label)?.value).toBe(before);
    await act(async () => sync.clearNotice());
  }
  expect(server.library().prefs).toEqual({ weeklyGoal: 2000, monthlyGoal: 8000 });

  // Puste pole wyłącza tylko ten jeden cel.
  await type(field("Miesięczny cel słów"), "");
  await leave(field("Miesięczny cel słów"));
  await settled();
  expect(server.library().prefs).toEqual({ weeklyGoal: 2000 });
});

test("ustawienia: cel zmieniony na innym urządzeniu widać w otwartym polu, a wyjście z nietkniętego pola niczego nie wysyła", async () => {
  const server = written();
  server.seed(draft("prefs.set", { dailyGoal: 300, weeklyGoal: 2000 }));
  await launch(server.backend, "#/ustawienia/pisanie");
  await until(() => field("Tygodniowy cel słów")?.value === "2000", "pola celów");

  await server.remote(draft("prefs.set", { dailyGoal: 500, weeklyGoal: 3500 }, "telefon"));
  await until(() => field("Tygodniowy cel słów")?.value === "3500", "cel z telefonu");
  expect(field("Dzienny cel słów")?.value).toBe("500");

  // Autor przechodzi przez pola, niczego nie zmieniając: stara liczba z ekranu nie może nadpisać nowej.
  for (const label of ["Dzienny cel słów", "Tygodniowy cel słów", "Miesięczny cel słów"]) {
    await act(async () => field(label)?.focus());
    await leave(field(label));
  }
  expect(prefsPosted(server)).toEqual([]);
  expect(server.library().prefs).toEqual({ dailyGoal: 500, weeklyGoal: 3500 });

  // Zmiana jednego celu wysyła tylko ten cel: drugiego, zmienionego tymczasem gdzie indziej, nie rusza.
  await type(field("Tygodniowy cel słów"), "4000");
  await server.remote(draft("prefs.set", { dailyGoal: 600 }, "telefon"));
  await leave(field("Tygodniowy cel słów"));
  await settled();
  expect(prefsPosted(server)).toEqual([{ weeklyGoal: 4000 }]);
  expect(server.library().prefs).toEqual({ dailyGoal: 600, weeklyGoal: 4000 });
});

test("statystyki: panel celów pokazuje dzień, tydzień i miesiąc z tym, ile brakuje i ile dni zostało", async () => {
  const server = written();
  await launch(server.backend, "#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-total"]') !== null, "statystyki");
  // Bez celów panelu nie ma wcale.
  expect(panel()).toBeNull();

  await server.remote(draft("prefs.set", { dailyGoal: 300, weeklyGoal: 1000, monthlyGoal: 20000 }, "telefon"));
  await until(() => panel() !== null, "panel celów");
  expect(shown("day", panel() as Element)).toBe("Dziś120 z 300 słów · 40%Do celu 180 słów");
  expect(shown("week", panel() as Element)).toBe("Ten tydzień370 z 1000 słów · 37%2–8 marca · do celu 630 słów, jeszcze 5 dni");
  expect(shown("month", panel() as Element)).toBe("Ten miesiąc770 z 20 000 słów · 3%marzec · do celu 19 230 słów, jeszcze 28 dni");

  // Niedziela kończy tydzień: zostaje jeden dzień, a osiągnięty cel nie mówi już, ile brakuje.
  await visit("#/");
  vi.setSystemTime(new Date(2026, 2, 8, 21, 0));
  await act(async () => void sync.dispatch("prefs.set", { weeklyGoal: 371, monthlyGoal: 770 }));
  await visit("#/statystyki");
  await until(() => panel() !== null, "panel celów w niedzielę");
  expect(shown("week", panel() as Element)).toBe("Ten tydzień370 z 371 słów · 99%2–8 marca · do celu 1 słowo, dziś ostatni dzień");
  expect(shown("month", panel() as Element)).toBe("Ten miesiąc770 z 770 słów · cel osiągniętymarzec");
});

test("statystyki: filtr zbioru nie dzieli celu, a panel mówi o tym wprost", async () => {
  const server = written();
  server.seed(draft("prefs.set", { weeklyGoal: 1000 }), created("inny", "Inny zbiór", words(30), { shelf: "Notatki" }, "2026-03-03T10:00:00.000Z"));
  await launch(server.backend, "#/statystyki");
  await until(() => panel() !== null, "panel celów");
  expect(shown("week", panel() as Element)).toContain("400 z 1000 słów");
  expect(page()).not.toContain("bez względu na wybrany filtr");

  const shelf = document.querySelector('[aria-label="Zbiór"]');
  await click(shelf as Element);
  const option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === "Notatki");
  await click(option as Element);
  await until(() => document.querySelector('[data-testid="stats-total"]')?.textContent === "30", "filtr zbioru");
  expect(shown("week", panel() as Element)).toContain("400 z 1000 słów");
  expect(page()).toContain("Cele liczą wszystkie zbiory i urządzenia, bez względu na wybrany filtr.");
});

// --- Dni wolne ---

const weekdays = () => [...document.querySelectorAll('[aria-label="Dni wolne od pisania"] button')] as HTMLButtonElement[];
const pressed = () => weekdays().filter((item) => item.getAttribute("aria-pressed") === "true" || item.dataset.state === "on").map((item) => item.getAttribute("aria-label"));
const weekday = (name: string) => weekdays().find((item) => item.getAttribute("aria-label") === name) as HTMLButtonElement;
const strip = () => document.querySelector('a[aria-label="Dzisiejsze pisanie i statystyki"]')?.textContent?.replace(/\u00a0/g, " ") ?? "";

/** Pisanie od poniedziałku 23 lutego do piątku 27 lutego i od poniedziałku 2 marca do środy 4 marca (dziś) albo dłużej. */
function workdays(...more: string[]) {
  const server = fakeServer();
  const days = ["2026-02-23", "2026-02-24", "2026-02-25", "2026-02-26", "2026-02-27", "2026-03-02", "2026-03-03", "2026-03-04", ...more];
  server.seed(...days.map((day) => created(`d-${day}`, day, words(100), {}, `${day}T08:00:00.000Z`)));
  return server;
}

test("ustawienia: dni wolne zaznacza się dzień po dniu, a siódmego dnia aplikacja nie przyjmuje", async () => {
  const server = workdays();
  await launch(server.backend, "#/ustawienia/pisanie");
  await until(() => weekdays().length === 7, "przełącznik dni wolnych");
  expect(weekdays().map((item) => item.textContent)).toEqual(["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"]);
  expect(pressed()).toEqual([]);

  await click(weekday("niedziela"));
  await click(weekday("sobota"));
  await settled();
  expect(server.library().prefs.freeDays).toEqual([5, 6]);
  expect(pressed()).toEqual(["sobota", "niedziela"]);

  // Inne urządzenie dokłada środę: przełącznik pokazuje to od razu.
  await server.remote(draft("prefs.set", { freeDays: [2, 5, 6] }, "telefon"));
  await until(() => pressed().length === 3, "środa z telefonu");
  expect(pressed()).toEqual(["środa", "sobota", "niedziela"]);

  // Odznaczenie wszystkich znosi dni wolne.
  for (const name of ["środa", "sobota", "niedziela"]) await click(weekday(name));
  await settled();
  expect(server.library().prefs.freeDays).toBeUndefined();
  expect(pressed()).toEqual([]);

  // Sześć dni wolnych to jeszcze plan, siódmy już nie: zostaje powód, a przełącznik nie udaje, że się udało.
  for (const name of ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"]) await click(weekday(name));
  await settled();
  expect(server.library().prefs.freeDays).toEqual([0, 1, 2, 3, 4, 5]);
  await click(weekday("niedziela"));
  expect(sync.getState().notice?.text).toBe("Przynajmniej jeden dzień tygodnia musi zostać dniem pisania.");
  expect(pressed()).toEqual(["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"]);
  expect(server.library().prefs.freeDays).toEqual([0, 1, 2, 3, 4, 5]);
});

test("Dziś: dzień wolny bez pisania nie przerywa serii, a zamiast niespełnionego celu stoi zdanie o dniu wolnym", async () => {
  // Piątek 6 marca: dwa pełne tygodnie pisania od poniedziałku do piątku, z weekendem bez pisania w środku.
  vi.setSystemTime(new Date(2026, 2, 6, 10, 0));
  const server = workdays("2026-03-05", "2026-03-06");
  server.seed(draft("prefs.set", { dailyGoal: 300 }));
  await launch(server.backend, "#/");
  await until(() => strip().includes("Dziś napisane"), "pasek dnia");
  // Bez dni wolnych weekend przerwał serię: liczy się tylko ten tydzień.
  expect(strip()).toContain("Seria: 5 dni");
  expect(strip()).toContain("33% dziennego celu · 300 słów");
  expect(document.querySelector('[data-testid="free-day"]')).toBeNull();

  // Sobota i niedziela wolne: seria sięga poprzedniego tygodnia, ale wolnych dni do niej nie dolicza.
  await server.remote(draft("prefs.set", { freeDays: [5, 6] }, "telefon"));
  await until(() => strip().includes("Seria: 10 dni"), "seria przez weekend");
  expect(strip()).toContain("33% dziennego celu");

  // Sobota 7 marca: nic dziś nie powstało, a mimo to nie ma niespełnionego celu ani przerwanej serii.
  await visit("#/pisanie");
  vi.setSystemTime(new Date(2026, 2, 7, 9, 0));
  await visit("#/");
  await until(() => document.querySelector('[data-testid="free-day"]') !== null, "dzień wolny");
  expect(document.querySelector('[data-testid="free-day"]')?.textContent).toBe("Dziś dzień wolnyCel dzienny dziś nie obowiązuje, a seria się nie przerwie.");
  expect(document.querySelector('[data-testid="goal-day"]')).toBeNull();
  expect(strip()).not.toContain("dziennego celu");
  expect(strip()).toContain("Dziś napisane0 słów");
  expect(strip()).toContain("Seria: 10 dni");

  // Pisanie w dzień wolny liczy się normalnie: seria rośnie, a zdanie o dniu wolnym zostaje.
  await act(async () => void sync.dispatch("work.created", { workId: "sobota", revisionId: "r-sobota", title: "Sobota", shelf: "Opowiadania", date: null, text: words(40), origin: "editor" }));
  await until(() => strip().includes("Seria: 11 dni"), "seria z sobotą");
  expect(strip()).toContain("Dziś napisane40 słów");
  expect(document.querySelector('[data-testid="free-day"]')).not.toBeNull();

  // Bez dziennego celu zdanie mówi tylko o serii.
  await act(async () => void sync.dispatch("prefs.set", { dailyGoal: null }));
  expect(document.querySelector('[data-testid="free-day"]')?.textContent).toBe("Dziś dzień wolnySeria się nie przerwie, nawet jeśli nic nie napiszesz.");

  // Wtorek 10 marca po poniedziałku bez pisania: poniedziałek nie był dniem wolnym, więc seria się skończyła.
  await visit("#/pisanie");
  vi.setSystemTime(new Date(2026, 2, 10, 9, 0));
  await visit("#/");
  await until(() => strip().includes("Zacznij serię dziś"), "seria przerwana w poniedziałek");
  expect(document.querySelector('[data-testid="free-day"]')).toBeNull();
});

test("statystyki: dni wolne bez pisania nie wchodzą do „z ilu dni”, a cele liczą dni pisania do końca okresu", async () => {
  const server = workdays();
  server.seed(draft("prefs.set", { dailyGoal: 100, weeklyGoal: 1000, monthlyGoal: 5000, freeDays: [5, 6] }));
  await launch(server.backend, "#/statystyki");
  await until(() => panel() !== null, "panel celów");
  const tile = (label: string) => [...document.querySelectorAll('[role="dialog"] p')].find((p) => p.textContent === label)?.parentElement?.textContent?.replace(/\u00a0/g, " ");
  // 30 dni do 4 marca: osiem dni pisania, osiem sobót i niedziel bez pisania.
  expect(tile("Dni pisania")).toBe("Dni pisania8 z 22cel osiągnięty: 8 razy, bez 8 dni wolnych");
  expect(tile("Seria")).toContain("8 dni");
  // Środa: do niedzieli zostało pięć dni, z czego trzy są dniami pisania.
  expect(shown("week", panel() as Element)).toBe("Ten tydzień300 z 1000 słów · 30%2–8 marca · do celu 700 słów, jeszcze 3 dni pisania");
  expect(shown("month", panel() as Element)).toBe("Ten miesiąc300 z 5000 słów · 6%marzec · do celu 4700 słów, jeszcze 20 dni pisania");

  // Sobota: cel dzienny nie obowiązuje, a do końca tygodnia zostały same dni wolne.
  await visit("#/");
  vi.setSystemTime(new Date(2026, 2, 7, 9, 0));
  await visit("#/statystyki");
  await until(() => panel() !== null, "panel celów w sobotę");
  expect(panel()?.querySelector('[data-testid="free-day"]')?.textContent).toBe("Dziś dzień wolnyCel dzienny (100 słów) dziś nie obowiązuje. To, co dziś napiszesz, liczy się do serii, tygodnia i miesiąca.");
  expect(panel()?.querySelector('[data-testid="goal-day"]')).toBeNull();
  expect(shown("week", panel() as Element)).toBe("Ten tydzień300 z 1000 słów · 30%2–8 marca · do celu 700 słów, do końca tygodnia tylko dni wolne");
});

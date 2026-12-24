// Cele liczą dni w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, apply, dailyWords, emptyLibrary, isFreeDay, monthRange, shiftDay, streaks, validate, weekStart, writingGoals, writingStats } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `gl${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const created = (id: string, count: number, at: string, extra: { origin?: "editor" | "import"; date?: string } = {}) =>
  ev("work.created", { workId: id, revisionId: `${id}-1`, title: id, shelf: "Szkice", date: extra.date ?? null, text: words(count), origin: extra.origin ?? "editor" }, at);
let rev = 0;
const revised = (id: string, count: number, at: string) => ev("work.revised", { workId: id, revisionId: `${id}-r${++rev}`, baseRevisionId: null, text: words(count), origin: "editor" }, at);
const prefs = (payload: Extract<AnyDraftEvent, { type: "prefs.set" }>["payload"], at = "2026-03-01T08:00:00.000Z", device?: string) => ev("prefs.set", payload, at, device);

test("tydzień zaczyna się w poniedziałek, a miesiąc pierwszego dnia", () => {
  // 2026-03-04 to środa, 2026-03-01 niedziela, 2026-03-02 poniedziałek.
  assert.equal(weekStart("2026-03-04"), "2026-03-02");
  assert.equal(weekStart("2026-03-02"), "2026-03-02");
  assert.equal(weekStart("2026-03-01"), "2026-02-23");
  assert.deepEqual(monthRange("2026-03-04"), { from: "2026-03-01", to: "2026-03-31" });
  assert.deepEqual(monthRange("2026-02-28"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(monthRange("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(monthRange("2026-12-31"), { from: "2026-12-01", to: "2026-12-31" });
  // Tydzień na przełomie roku należy do obu lat: poniedziałek 28 grudnia 2026 – niedziela 3 stycznia 2027.
  assert.equal(weekStart("2027-01-02"), "2026-12-28");
});

test("cele tygodniowy i miesięczny: ustawienie, zmiana, wyłączenie i zakres", () => {
  let lib = fold([prefs({ weeklyGoal: 2000, monthlyGoal: 8000 })]);
  assert.deepEqual(lib.prefs, { weeklyGoal: 2000, monthlyGoal: 8000 });
  // Pole pominięte zostaje: drugie urządzenie zmienia sam cel dzienny.
  lib = fold([prefs({ dailyGoal: 300 }, "2026-03-01T09:00:00.000Z", "Telefon")], lib);
  assert.deepEqual(lib.prefs, { dailyGoal: 300, weeklyGoal: 2000, monthlyGoal: 8000 });
  lib = fold([prefs({ weeklyGoal: null })], lib);
  assert.deepEqual(lib.prefs, { dailyGoal: 300, monthlyGoal: 8000 });
  lib = fold([prefs({ monthlyGoal: 1_000_000 })], lib);
  assert.equal(lib.prefs.monthlyGoal, 1_000_000);

  for (const bad of [0, -5, 1.5, 1_000_001, Number.NaN, "2000"]) {
    assert.equal(validate(lib, prefs({ weeklyGoal: bad as number }), false), "Tygodniowy cel to liczba słów od 1 do 1 000 000.", `tygodniowy ${String(bad)}`);
    assert.equal(validate(lib, prefs({ monthlyGoal: bad as number }), false), "Miesięczny cel to liczba słów od 1 do 1 000 000.", `miesięczny ${String(bad)}`);
  }
  // Starsze urządzenie wysyła ustawienia bez nowych pól: nic się w nich nie zmienia.
  assert.equal(validate(lib, prefs({}), false), null);
  assert.deepEqual(fold([prefs({})], lib).prefs, lib.prefs);
});

test("postęp celu: tydzień od poniedziałku, miesiąc od pierwszego, oba do dziś", () => {
  const lib = fold([
    prefs({ dailyGoal: 300, weeklyGoal: 1000, monthlyGoal: 2000 }),
    // luty: poza miesiącem, ale poniedziałek 23 lutego to jeszcze nie ten tydzień
    created("a", 500, "2026-02-27T10:00:00.000Z"),
    // niedziela 1 marca: ten miesiąc, poprzedni tydzień
    created("b", 400, "2026-03-01T10:00:00.000Z"),
    // poniedziałek 2 marca i środa 4 marca: ten tydzień
    created("c", 250, "2026-03-02T10:00:00.000Z"),
    revised("c", 370, "2026-03-04T07:00:00.000Z"),
  ]);
  const goals = writingGoals(lib, "2026-03-04");
  assert.deepEqual(goals.day, { goal: 300, words: 120, remaining: 180, percent: 40, from: "2026-03-04", to: "2026-03-04", daysLeft: 1, writingDaysLeft: 1 });
  assert.deepEqual(goals.week, { goal: 1000, words: 370, remaining: 630, percent: 37, from: "2026-03-02", to: "2026-03-08", daysLeft: 5, writingDaysLeft: 5 });
  assert.deepEqual(goals.month, { goal: 2000, words: 770, remaining: 1230, percent: 38, from: "2026-03-01", to: "2026-03-31", daysLeft: 28, writingDaysLeft: 28 });
  assert.equal(goals.freeToday, false);
});

test("cel, którego autor nie ustawił, nie ma postępu; osiągnięty zatrzymuje się na stu procentach", () => {
  const written = [created("a", 999, "2026-03-02T10:00:00.000Z"), created("b", 1500, "2026-03-03T10:00:00.000Z")];
  assert.deepEqual(writingGoals(fold(written), "2026-03-03"), { day: null, week: null, month: null, freeToday: false });

  const lib = fold([prefs({ weeklyGoal: 2500 }), ...written.map((event) => ({ ...event, id: `${event.id}-x` }))]);
  const goals = writingGoals(lib, "2026-03-03");
  assert.equal(goals.day, null);
  assert.equal(goals.month, null);
  // 2499 z 2500: brakuje jednego słowa, więc to jeszcze nie sto procent.
  assert.deepEqual({ words: goals.week?.words, remaining: goals.week?.remaining, percent: goals.week?.percent }, { words: 2499, remaining: 1, percent: 99 });

  const more = fold([revised("b", 1800, "2026-03-03T18:00:00.000Z")], lib);
  const done = writingGoals(more, "2026-03-03").week;
  assert.deepEqual({ words: done?.words, remaining: done?.remaining, percent: done?.percent }, { words: 2799, remaining: 0, percent: 100 });
});

test("cel liczy dni lokalne i nie bierze tekstu wgranego pod przyszłą datą", () => {
  const lib = fold([
    prefs({ weeklyGoal: 1000, monthlyGoal: 1000 }),
    // 23:30 czasu uniwersalnego w niedzielę 1 marca to w Warszawie już poniedziałek 2 marca.
    created("noc", 200, "2026-03-01T23:30:00.000Z"),
    // 22:30 w sobotę 28 lutego to w Warszawie jeszcze luty.
    created("luty", 50, "2026-02-28T22:30:00.000Z"),
    // Plik wgrany w poniedziałek, ale z datą piątkową: jeszcze go w tym tygodniu „nie napisano”.
    created("plik", 700, "2026-03-02T12:00:00.000Z", { origin: "import", date: "2026-03-06" }),
  ]);
  const monday = writingGoals(lib, "2026-03-02");
  assert.equal(monday.week?.words, 200);
  assert.equal(monday.month?.words, 200);
  const friday = writingGoals(lib, "2026-03-06");
  assert.equal(friday.week?.words, 900);
  assert.equal(friday.month?.words, 900);
});

// --- Dni wolne ---

/** Biblioteka, w której w podane dni powstało po sto słów (każdy dzień to osobny tekst, o 12:00 w Warszawie). */
const writtenOn = (days: string[], before: AnyDraftEvent[] = []) => fold([...before, ...days.map((day) => created(`d${day}`, 100, `${day}T11:00:00.000Z`))]);
const WEEKEND = [5, 6];
// Marzec 2026: 2 to poniedziałek, 7 i 8 to sobota i niedziela.
const WORKWEEK = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"];

test("dni wolne: ustawienie, kolejność, zastąpienie i zniesienie", () => {
  let lib = fold([prefs({ freeDays: [6, 5] })]);
  assert.deepEqual(lib.prefs, { freeDays: [5, 6] });
  // Całość zastępuje poprzedni wybór, a pole pominięte zostaje.
  lib = fold([prefs({ freeDays: [2] }), prefs({ dailyGoal: 300 })], lib);
  assert.deepEqual(lib.prefs, { dailyGoal: 300, freeDays: [2] });
  assert.deepEqual(fold([prefs({ freeDays: [] })], lib).prefs, { dailyGoal: 300 });
  assert.deepEqual(fold([prefs({ freeDays: null })], lib).prefs, { dailyGoal: 300 });
  // Sześć dni wolnych to jeszcze plan: zostaje jeden dzień pisania.
  assert.deepEqual(fold([prefs({ freeDays: [0, 1, 2, 3, 4, 5] })], lib).prefs.freeDays, [0, 1, 2, 3, 4, 5]);

  assert.equal(validate(lib, prefs({ freeDays: [0, 1, 2, 3, 4, 5, 6] }), false), "Przynajmniej jeden dzień tygodnia musi zostać dniem pisania.");
  for (const bad of [[7], [-1], [1.5], [5, 5], ["sobota"], "5,6", { 0: 5 }]) {
    assert.equal(validate(lib, prefs({ freeDays: bad as number[] }), false), "Dni wolne to dni tygodnia, każdy najwyżej raz.", JSON.stringify(bad));
  }
});

test("dzień wolny bez pisania nie przerywa serii i jej nie wydłuża", () => {
  const days = [...WORKWEEK, "2026-03-09", "2026-03-10", "2026-03-11"];
  const plain = writtenOn(days);
  // Bez dni wolnych weekend przerywa serię: liczby są takie jak zawsze.
  assert.deepEqual(streaks(plain, "2026-03-12"), { current: 3, longest: 5, longestEnd: "2026-03-06", today: 0, firstDay: "2026-03-02" });

  const rested = writtenOn(days, [prefs({ freeDays: WEEKEND })]);
  // Osiem dni pisania z rzędu: sobota i niedziela leżą w środku serii, ale się do niej nie doliczają.
  assert.deepEqual(streaks(rested, "2026-03-12"), { current: 8, longest: 8, longestEnd: "2026-03-11", today: 0, firstDay: "2026-03-02" });
  assert.equal(isFreeDay(rested, "2026-03-07"), true);
  assert.equal(isFreeDay(rested, "2026-03-09"), false);
  assert.equal(isFreeDay(plain, "2026-03-07"), false);
});

test("seria w dzień wolny i po nim: dziś wolne, jutro jeszcze nic, pojutrze już przerwa", () => {
  const lib = writtenOn(WORKWEEK, [prefs({ freeDays: WEEKEND })]);
  // Sobota i niedziela bez pisania: seria stoi.
  assert.equal(streaks(lib, "2026-03-07").current, 5);
  assert.equal(streaks(lib, "2026-03-08").current, 5);
  // Poniedziałek jeszcze trwa, więc seria nadal jest; we wtorek widać już, że poniedziałek ją przerwał.
  assert.equal(streaks(lib, "2026-03-09").current, 5);
  assert.equal(streaks(lib, "2026-03-10").current, 0);
  assert.equal(streaks(lib, "2026-03-10").longest, 5);
});

test("pisanie w dzień wolny liczy się normalnie, a zwykły dzień bez pisania przerywa serię mimo dni wolnych", () => {
  const withSaturday = writtenOn([...WORKWEEK, "2026-03-07", "2026-03-09"], [prefs({ freeDays: WEEKEND })]);
  assert.deepEqual(streaks(withSaturday, "2026-03-09"), { current: 7, longest: 7, longestEnd: "2026-03-09", today: 100, firstDay: "2026-03-02" });

  // Środa bez pisania nie jest dniem wolnym: seria zaczyna się od nowa w czwartek.
  const gap = writtenOn(["2026-03-02", "2026-03-03", "2026-03-05", "2026-03-06", "2026-03-09"], [prefs({ freeDays: WEEKEND })]);
  assert.deepEqual(streaks(gap, "2026-03-09"), { current: 3, longest: 3, longestEnd: "2026-03-09", today: 100, firstDay: "2026-03-02" });

  // Dni wolne w środku tygodnia: wtorek i czwartek.
  const midweek = writtenOn(["2026-03-02", "2026-03-04", "2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"], [prefs({ freeDays: [1, 3] })]);
  assert.equal(streaks(midweek, "2026-03-10").current, 6);
});

test("bez dni wolnych serie wychodzą co do dnia tak samo jak przed ich wprowadzeniem", () => {
  // Dawny sposób liczenia, przepisany tu dosłownie: dni pisania z rzędu, bez żadnych wyjątków.
  const before = (lib: Library, today: string) => {
    const days = dailyWords(lib);
    const sorted = [...days.keys()].sort();
    let longest = 0;
    let longestEnd: string | null = null;
    let run = 0;
    let previous: string | null = null;
    for (const day of sorted) {
      run = previous && shiftDay(previous, 1) === day ? run + 1 : 1;
      if (run > longest) {
        longest = run;
        longestEnd = day;
      }
      previous = day;
    }
    let current = 0;
    for (let day = days.has(today) ? today : shiftDay(today, -1); days.has(day); day = shiftDay(day, -1)) current += 1;
    return { current, longest, longestEnd, today: days.get(today) ?? 0, firstDay: sorted[0] ?? null };
  };
  // Powtarzalne „losowe” dni z trzech miesięcy, w tym zmiana czasu pod koniec marca.
  let state = 20261224;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  for (let round = 0; round < 40; round++) {
    const density = 0.3 + random() * 0.65;
    const days: string[] = [];
    for (let i = 0; i < 90; i++) if (random() < density) days.push(shiftDay("2026-02-01", i));
    const lib = writtenOn(days);
    for (const today of ["2026-02-01", "2026-03-15", "2026-03-29", "2026-04-30", "2026-05-02", "2026-06-01"]) {
      assert.deepEqual(streaks(lib, today), before(lib, today), `runda ${round}, dziś ${today}`);
    }
    // Pusta lista i zniesione dni wolne to to samo co ich brak.
    const cleared = fold([prefs({ freeDays: [2, 5] }), prefs({ freeDays: [] })], lib);
    assert.deepEqual(streaks(cleared, "2026-04-30"), before(lib, "2026-04-30"));
  }
});

test("lista ze wszystkimi dniami tygodnia w starej kopii biblioteki nie robi z każdej przerwy serii", () => {
  // `validate` takiej listy nie przyjmuje, ale kopia na urządzeniu mogła ją dostać od nowszej wersji.
  const lib: Library = { ...writtenOn(["2026-03-02", "2026-03-20"]), prefs: { freeDays: [0, 1, 2, 3, 4, 5, 6] } };
  assert.deepEqual(streaks(lib, "2026-03-21"), { current: 1, longest: 1, longestEnd: "2026-03-02", today: 0, firstDay: "2026-03-02" });
  assert.equal(isFreeDay(lib, "2026-03-07"), false);
});

test("cele w dzień wolny: dzień jest oznaczony jako wolny, a do końca okresu liczą się też same dni pisania", () => {
  const lib = writtenOn(WORKWEEK, [prefs({ dailyGoal: 300, weeklyGoal: 1000, monthlyGoal: 3000, freeDays: WEEKEND })]);
  const saturday = writingGoals(lib, "2026-03-07");
  assert.equal(saturday.freeToday, true);
  // Cel dzienny dalej się liczy (pisanie w dzień wolny nie przepada), ale widok mówi o dniu wolnym.
  assert.deepEqual({ words: saturday.day?.words, goal: saturday.day?.goal }, { words: 0, goal: 300 });
  // Do niedzieli zostały dwa dni, oba wolne.
  assert.deepEqual({ daysLeft: saturday.week?.daysLeft, writingDaysLeft: saturday.week?.writingDaysLeft }, { daysLeft: 2, writingDaysLeft: 0 });
  // Do końca marca 25 dni, z tego 17 nie jest sobotą ani niedzielą.
  assert.deepEqual({ daysLeft: saturday.month?.daysLeft, writingDaysLeft: saturday.month?.writingDaysLeft }, { daysLeft: 25, writingDaysLeft: 17 });

  const friday = writingGoals(lib, "2026-03-06");
  assert.equal(friday.freeToday, false);
  assert.deepEqual({ daysLeft: friday.week?.daysLeft, writingDaysLeft: friday.week?.writingDaysLeft }, { daysLeft: 3, writingDaysLeft: 1 });
  // Dzień wolny widać także bez żadnego celu.
  assert.deepEqual(writingGoals(writtenOn(WORKWEEK, [prefs({ freeDays: WEEKEND })]), "2026-03-08"), { day: null, week: null, month: null, freeToday: true });
});

test("statystyki zakresu liczą dni wolne bez pisania osobno, a dzień wolny z pisaniem jak każdy inny", () => {
  const lib = writtenOn([...WORKWEEK, "2026-03-07", "2026-03-09"], [prefs({ freeDays: WEEKEND })]);
  // 2–15 marca: dwa weekendy, czyli cztery dni wolne; w jedną sobotę coś powstało.
  const stats = writingStats(lib, { from: "2026-03-02", to: "2026-03-15" });
  assert.equal(stats.days.length, 14);
  assert.equal(stats.activeDays, 7);
  assert.equal(stats.freeDays, 3);
  assert.equal(writingStats(writtenOn(WORKWEEK), { from: "2026-03-02", to: "2026-03-15" }).freeDays, 0);
});

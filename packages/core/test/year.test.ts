// Rok liczy się w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, type Origin, apply, emptyLibrary, validate, writingYears, yearSummary } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `yr${++n}`, at, device, type, payload } as AnyDraftEvent;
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
/** Nowy tekst z daną liczbą słów, napisany o tej porze (czas uniwersalny). */
const wrote = (workId: string, count: number, at: string, extra: { shelf?: string; origin?: Origin; date?: string | null; time?: string; source?: string } = {}) =>
  ev(
    "work.created",
    {
      workId,
      revisionId: `${workId}-r0`,
      title: workId,
      shelf: extra.shelf ?? "Szkice",
      date: extra.date ?? null,
      text: words(count),
      origin: extra.origin ?? "editor",
      ...(extra.time ? { time: extra.time } : {}),
      ...(extra.source ? { source: extra.source } : {}),
    },
    at,
  );
let revision = 0;
const grew = (workId: string, count: number, at: string, seconds?: number) =>
  ev("work.revised", { workId, revisionId: `${workId}-y${++revision}`, baseRevisionId: null, text: words(count), origin: "editor", ...(seconds === undefined ? {} : { seconds }) }, at);
const caught = (captureId: string, at: string, recorded?: { date: string; time: string | null }) =>
  ev("capture.added", { captureId, kind: "text", text: "Zdanie złapane w biegu.", blobs: [], ...(recorded ? { recorded } : {}) }, at, "Telefon");

test("podsumowanie roku: słowa, dni, najlepszy dzień i miesiąc, dzień tygodnia, godzina, teksty, zbiory i zapiski", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Powieść", kind: "book" }, "2025-01-02T08:00:00.000Z"),
    ev("shelf.set", { shelf: "Dziennik", kind: "journal" }, "2025-01-02T08:00:00.000Z"),
    // Styczeń: trzy dni z rzędu (wtorek–czwartek), rano.
    wrote("a", 300, "2025-01-07T06:10:00.000Z", { shelf: "Powieść" }),
    grew("a", 500, "2025-01-08T06:20:00.000Z"),
    grew("a", 650, "2025-01-09T06:30:00.000Z"),
    // Marzec: najlepszy dzień roku, we wtorek wieczorem.
    wrote("b", 900, "2025-03-11T19:15:00.000Z", { shelf: "Dziennik" }),
    // Październik: najlepszy miesiąc, cztery wtorki.
    wrote("c", 400, "2025-10-07T06:05:00.000Z", { shelf: "Powieść" }),
    grew("c", 800, "2025-10-14T06:05:00.000Z"),
    grew("c", 1200, "2025-10-21T06:05:00.000Z"),
    grew("c", 1500, "2025-10-28T07:05:00.000Z"),
    wrote("d", 40, "2025-12-31T21:00:00.000Z"),
    // Sąsiednie lata nie wchodzą do tego roku.
    wrote("e", 777, "2024-12-31T12:00:00.000Z"),
    wrote("f", 55, "2026-01-01T12:00:00.000Z"),
    caught("z1", "2025-02-03T10:00:00.000Z"),
    caught("z2", "2025-06-03T10:00:00.000Z"),
    caught("z3", "2026-01-02T10:00:00.000Z"),
  ]);

  assert.deepEqual(writingYears(lib), [2026, 2025, 2024]);
  const year = yearSummary(lib, 2025, "2026-01-10");
  assert.equal(year.from, "2025-01-01");
  assert.equal(year.to, "2025-12-31");
  assert.equal(year.days, 365);
  assert.equal(year.ongoing, false);
  assert.equal(year.words, 650 + 900 + 1500 + 40);
  assert.equal(year.activeDays, 9);
  assert.deepEqual(year.streak, { days: 3, end: "2025-01-09" });
  assert.deepEqual(year.bestDay, { day: "2025-03-11", words: 900 });
  assert.deepEqual(year.bestMonth, { month: 9, words: 1500 });
  // Wtorki: 300 + 900 + 400 + 400 + 400 + 300.
  assert.deepEqual(year.topWeekday, { weekday: 1, words: 2700 });
  // Godzina ósma rano w Warszawie: cztery październikowe wtorki, przed zmianą czasu i po niej (6:05 i 7:05 czasu uniwersalnego).
  assert.deepEqual(year.topHour, { hour: 8, words: 1500 });
  assert.equal(year.created, 4);
  assert.equal(year.captures, 2);
  assert.deepEqual(
    year.shelves.map((shelf) => [shelf.shelf, shelf.words]),
    [
      ["Powieść", 2150],
      ["Dziennik", 900],
      ["Szkice", 40],
    ],
  );
  assert.equal(year.months.length, 12);
  assert.deepEqual(
    year.months.map((month) => month.words),
    [650, 0, 900, 0, 0, 0, 0, 0, 0, 1500, 0, 40],
  );
  assert.deepEqual(year.months[9], { month: 9, words: 1500, byKind: { book: 1500, journal: 0, collection: 0 }, activeDays: 4 });
  assert.equal(year.months[2]?.byKind.journal, 900);
  assert.equal(year.seconds, 0);
});

test("podsumowanie roku bez pisania: same zera i żadnych „najlepszych”", () => {
  const lib = fold([wrote("a", 300, "2025-05-05T08:00:00.000Z")]);
  const empty = yearSummary(lib, 2023, "2026-01-10");
  assert.equal(empty.words, 0);
  assert.equal(empty.activeDays, 0);
  assert.deepEqual(empty.streak, { days: 0, end: null });
  assert.equal(empty.bestDay, null);
  assert.equal(empty.bestMonth, null);
  assert.equal(empty.topWeekday, null);
  assert.equal(empty.topHour, null);
  assert.equal(empty.created, 0);
  assert.equal(empty.captures, 0);
  assert.deepEqual(empty.shelves, []);
  assert.deepEqual(
    empty.months.map((month) => month.words),
    Array.from({ length: 12 }, () => 0),
  );
  assert.equal(empty.days, 365);
  // Pusta biblioteka nie ma żadnego roku do otwarcia.
  assert.deepEqual(writingYears(emptyLibrary()), []);
  assert.equal(yearSummary(emptyLibrary(), 2026, "2026-03-01").words, 0);
});

test("rok, który trwa, liczy się do dziś, a rok, który jeszcze nie nadszedł, jest pusty", () => {
  const lib = fold([wrote("a", 300, "2026-02-10T08:00:00.000Z"), grew("a", 450, "2026-03-01T08:00:00.000Z")]);
  const now = yearSummary(lib, 2026, "2026-03-01");
  assert.equal(now.ongoing, true);
  assert.equal(now.to, "2026-03-01");
  assert.equal(now.days, 31 + 28 + 1);
  assert.equal(now.words, 450);
  assert.equal(now.months.length, 12);
  const later = yearSummary(lib, 2027, "2026-03-01");
  assert.equal(later.days, 0);
  assert.equal(later.words, 0);
  assert.equal(later.ongoing, false);
  // Rok przestępny ma 366 dni.
  assert.equal(yearSummary(lib, 2024, "2026-03-01").days, 366);
});

test("seria na przełomie lat liczy się w każdym roku tylko jego dniami, a dni wolne jej nie przerywają", () => {
  let lib = fold([
    wrote("a", 100, "2025-12-29T10:00:00.000Z"),
    grew("a", 200, "2025-12-30T10:00:00.000Z"),
    grew("a", 300, "2025-12-31T10:00:00.000Z"),
    grew("a", 400, "2026-01-01T10:00:00.000Z"),
    grew("a", 500, "2026-01-02T10:00:00.000Z"),
    // Sobota i niedziela bez pisania, potem poniedziałek.
    grew("a", 600, "2026-01-05T10:00:00.000Z"),
  ]);
  assert.deepEqual(yearSummary(lib, 2025, "2026-06-01").streak, { days: 3, end: "2025-12-31" });
  assert.deepEqual(yearSummary(lib, 2026, "2026-06-01").streak, { days: 2, end: "2026-01-02" });
  lib = fold([ev("prefs.set", { freeDays: [5, 6] }, "2026-01-06T10:00:00.000Z")], lib);
  assert.deepEqual(yearSummary(lib, 2026, "2026-06-01").streak, { days: 3, end: "2026-01-05" });
});

test("rok tekstu z importu i zapisku to rok jego własnej daty, nie rok wgrania", () => {
  const lib = fold([
    // Stary dziennik wgrany w 2026 roku: wpis nosi datę z 2019.
    wrote("stary", 250, "2026-02-01T09:00:00.000Z", { origin: "import", date: "2019-07-14", time: "22:30", shelf: "Dziennik", source: "kopia: dziennik/2019-07-14.md" }),
    // Nagranie z 2019 roku wgrane z pliku w 2026: liczy się chwila nagrania.
    caught("n1", "2026-02-01T09:05:00.000Z", { date: "2019-07-15", time: "08:00" }),
    caught("n2", "2026-02-01T09:06:00.000Z"),
    wrote("nowy", 80, "2026-02-01T10:00:00.000Z"),
  ]);
  assert.deepEqual(writingYears(lib), [2026, 2019]);
  const old = yearSummary(lib, 2019, "2026-03-01");
  assert.equal(old.words, 250);
  assert.deepEqual(old.bestDay, { day: "2019-07-14", words: 250 });
  assert.deepEqual(old.topHour, { hour: 22, words: 250 });
  assert.equal(old.created, 1);
  assert.equal(old.captures, 1);
  const now = yearSummary(lib, 2026, "2026-03-01");
  assert.equal(now.words, 80);
  assert.equal(now.created, 1);
  assert.equal(now.captures, 1);
});

test("podsumowanie roku niesie czas pisania tylko wtedy, gdy ktoś go w tym roku mierzył", () => {
  const lib = fold([
    wrote("a", 100, "2025-11-10T10:00:00.000Z"),
    grew("a", 300, "2025-11-11T10:00:00.000Z"),
    grew("a", 500, "2026-01-11T10:00:00.000Z", 1800),
    grew("a", 600, "2026-01-12T10:00:00.000Z", 600),
  ]);
  assert.equal(yearSummary(lib, 2025, "2026-06-01").seconds, 0);
  const year = yearSummary(lib, 2026, "2026-06-01");
  assert.equal(year.seconds, 2400);
  assert.equal(year.timedWords, 300);
});

test("lata z pisaniem: zepsuta data tekstu nie robi z listy lat śmietnika", () => {
  const lib = fold([
    wrote("a", 100, "2026-02-01T09:00:00.000Z"),
    // Literówka w roku wpisu: rok 202 istnieje w kalendarzu, ale nikt go nie otworzy z listy.
    wrote("b", 30, "2026-02-01T09:00:00.000Z", { origin: "import", date: "0202-05-01" }),
    wrote("c", 30, "2026-02-01T09:00:00.000Z", { origin: "import", date: "1998-05-01" }),
  ]);
  assert.deepEqual(writingYears(lib), [2026, 1998]);
});

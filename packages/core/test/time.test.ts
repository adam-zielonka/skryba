// Dni czasu pisania liczą się w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, type Origin, apply, emptyLibrary, validate, wordsPerHour, writingStats, writingTimeSince } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `tm${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const created = (workId: string, at: string, text = "", shelf = "Szkice", origin: Origin = "editor") =>
  ev("work.created", { workId, revisionId: `${workId}-r0`, title: workId, shelf, date: null, text, origin }, at);
let revision = 0;
const revised = (workId: string, text: string, at: string, extra: { seconds?: unknown; origin?: Origin; device?: string } = {}) =>
  ev(
    "work.revised",
    { workId, revisionId: `${workId}-r${++revision}`, baseRevisionId: null, text, origin: extra.origin ?? "editor", ...("seconds" in extra ? { seconds: extra.seconds as number } : {}) },
    at,
    extra.device,
  );

const REFUSAL = "Czas pisania to pełne sekundy, od 0 do 86 400.";
const range = { from: "2026-03-01", to: "2026-03-31" };

test("czas pisania: wersja z edytora dokłada go do śladu, wersja bez pola nie zmienia niczego", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z")]);
  // Starsze urządzenie: zapis bez pola przechodzi, a ślad nie dostaje czasu.
  lib = fold([revised("a", words(50), "2026-03-10T08:05:00.000Z")], lib);
  assert.deepEqual(
    Object.values(lib.activity["2026-03"] ?? {}).map((entry) => "seconds" in entry),
    [false],
  );
  assert.equal(writingTimeSince(lib), null);
  assert.equal(writingStats(lib, range).seconds, 0);

  lib = fold([revised("a", words(150), "2026-03-10T08:20:00.000Z", { seconds: 540 }), revised("a", words(200), "2026-03-10T08:40:00.000Z", { seconds: 300 })], lib);
  const entry = Object.values(lib.activity["2026-03"] ?? {})[0];
  assert.deepEqual(entry && { saves: entry.saves, added: entry.added, seconds: entry.seconds }, { saves: 4, added: 200, seconds: 840 });

  const stats = writingStats(lib, range);
  assert.equal(stats.seconds, 840);
  assert.equal(stats.timedDays, 1);
  assert.equal(stats.days.find((day) => day.day === "2026-03-10")?.seconds, 840);
  assert.equal(stats.days.find((day) => day.day === "2026-03-11")?.seconds, 0);
  assert.equal(writingTimeSince(lib), "2026-03-10");
});

test("czas pisania: zero i brak pola to to samo, a zła wartość jest odrzucana, bo sama jest zła", () => {
  const lib = fold([created("a", "2026-03-10T08:00:00.000Z")]);
  for (const good of [0, 1, 59, 86_400]) assert.equal(validate(lib, revised("a", "x", "2026-03-10T09:00:00.000Z", { seconds: good }), true), null, `czas ${good}`);
  for (const bad of [-1, 0.5, 86_401, Number.NaN, Number.POSITIVE_INFINITY, "60", null, [60], {}]) {
    assert.equal(validate(lib, revised("a", "x", "2026-03-10T09:00:00.000Z", { seconds: bad }), true), REFUSAL, `czas ${JSON.stringify(bad)}`);
  }
  // Czas zero nie zakłada pomiaru: dzień dalej nie ma zmierzonego czasu.
  const zero = fold([revised("a", words(10), "2026-03-10T09:00:00.000Z", { seconds: 0 })], lib);
  assert.equal(writingTimeSince(zero), null);
  assert.equal(Object.values(zero.activity["2026-03"] ?? {}).some((entry) => "seconds" in entry), false);
});

test("czas pisania niosą tylko wersje pisane w edytorze", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z")]);
  // Pole przy innym pochodzeniu nie jest powodem odmowy (zmiana mogłaby czekać w kolejce urządzenia), ale się nie liczy.
  for (const origin of ["ai", "import", "capture", "restore"] as const) {
    lib = fold([revised("a", words(20 + lib.works.a!.revisionCount), "2026-03-10T08:10:00.000Z", { seconds: 600, origin })], lib);
  }
  assert.equal(writingTimeSince(lib), null);
  assert.equal(writingStats(lib, range).seconds, 0);
  lib = fold([revised("a", words(40), "2026-03-10T08:30:00.000Z", { seconds: 120 })], lib);
  assert.equal(writingStats(lib, range).seconds, 120);
});

test("czas pisania: dziennik sprzed tej wersji mógł przyjąć dowolną wartość i nie psuje śladu", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z")]);
  // Starszy serwer nie sprawdzał pola, więc `apply` dostaje je bez `validate`.
  for (const odd of [-5, Number.NaN, "90", null, 0.4, Number.POSITIVE_INFINITY]) lib = apply(lib, revised("a", words(lib.works.a!.revisionCount), "2026-03-10T08:10:00.000Z", { seconds: odd }));
  assert.equal(writingStats(lib, range).seconds, 0);
  lib = apply(lib, revised("a", words(30), "2026-03-10T08:20:00.000Z", { seconds: 90.9 }));
  lib = apply(lib, revised("a", words(31), "2026-03-10T08:21:00.000Z", { seconds: 999_999 }));
  assert.equal(writingStats(lib, range).seconds, 90 + 86_400);
});

test("czas pisania: dzień i miesiąc są lokalne, a filtr zbioru i urządzenia zawęża także czas", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z", "", "Powieść"), created("b", "2026-03-10T08:00:00.000Z", "", "Dziennik")]);
  lib = fold(
    [
      // 23:30 czasu uniwersalnego 31 marca to już 1 kwietnia w Warszawie (czas letni, +2).
      revised("a", words(100), "2026-03-31T23:30:00.000Z", { seconds: 600 }),
      revised("a", words(160), "2026-03-12T19:00:00.000Z", { seconds: 900, device: "Telefon" }),
      revised("b", words(40), "2026-03-12T20:00:00.000Z", { seconds: 300 }),
    ],
    lib,
  );
  const march = writingStats(lib, range);
  assert.equal(march.seconds, 1200);
  assert.equal(march.days.find((day) => day.day === "2026-03-12")?.seconds, 1200);
  assert.equal(writingStats(lib, { from: "2026-04-01", to: "2026-04-30" }).seconds, 600);
  assert.equal(writingStats(lib, { ...range, shelf: "Dziennik" }).seconds, 300);
  assert.equal(writingStats(lib, { ...range, device: "Telefon" }).seconds, 900);
  // Początek pomiaru jest jeden dla całej biblioteki, bez względu na filtr.
  assert.equal(writingTimeSince(lib), "2026-03-12");
});

test("tempo: słowa na godzinę liczą się tylko z godzin ze zmierzonym czasem", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z"), created("b", "2026-03-10T08:00:00.000Z", "", "Szkice", "import")]);
  lib = fold(
    [
      // Dawne pisanie bez pomiaru: 500 słów, których tempo nie może liczyć.
      revised("a", words(500), "2026-03-10T09:00:00.000Z"),
      // Pół godziny pisania: 300 słów.
      revised("a", words(800), "2026-03-11T09:10:00.000Z", { seconds: 1800 }),
      // Poprawka Claude i import w tej samej godzinie nie są pisaniem.
      revised("a", words(820), "2026-03-11T09:20:00.000Z", { origin: "ai" }),
      revised("b", words(2000), "2026-03-11T09:30:00.000Z", { origin: "import" }),
    ],
    lib,
  );
  const stats = writingStats(lib, range);
  assert.equal(stats.bySource.editor, 800);
  assert.equal(stats.timedWords, 300);
  assert.equal(wordsPerHour(stats.timedWords, stats.seconds), 600);

  // Przepisywanie bez przyrostu: czas się liczy, słów nie przybywa, tempo spada.
  lib = fold([revised("a", `${words(819)} koniec`, "2026-03-12T09:00:00.000Z", { seconds: 1800 })], lib);
  const later = writingStats(lib, range);
  assert.equal(later.seconds, 3600);
  assert.equal(later.timedWords, 300);
  assert.equal(wordsPerHour(later.timedWords, later.seconds), 300);
  assert.equal(later.timedDays, 2);
});

test("tempo nie udaje pomiaru, gdy czasu jest mniej niż minuta", () => {
  assert.equal(wordsPerHour(100, 0), null);
  assert.equal(wordsPerHour(100, 59), null);
  assert.equal(wordsPerHour(100, 60), 6000);
  assert.equal(wordsPerHour(0, 3600), 0);
  assert.equal(wordsPerHour(1234, 5400), 823);
});

test("czas pisania: skreślenia tego samego dnia zmniejszają słowa do tempa tak samo jak słowa dnia", () => {
  let lib = fold([created("a", "2026-03-10T08:00:00.000Z")]);
  lib = fold([revised("a", words(400), "2026-03-10T09:10:00.000Z", { seconds: 1200 }), revised("a", words(300), "2026-03-10T10:10:00.000Z", { seconds: 600 })], lib);
  const stats = writingStats(lib, range);
  assert.equal(stats.total, 300);
  assert.equal(stats.timedWords, 300);
  assert.equal(stats.seconds, 1800);
});

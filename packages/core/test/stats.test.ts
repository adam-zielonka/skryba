// Statystyki liczą dni w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, type Work, aiStats, apply, dailyWords, dayKey, daysBetween, emptyLibrary, shiftDay, streaks, validate, wordsOf, writingDevices, writingStats } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `st${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[]): Library {
  let lib = emptyLibrary();
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const created = (id: string, shelf: string, count: number, at: string, extra: { device?: string; origin?: "editor" | "import" | "capture" | "ai" | "move"; date?: string } = {}) =>
  ev("work.created", { workId: id, revisionId: `${id}-1`, title: id, shelf, date: extra.date ?? null, text: words(count), origin: extra.origin ?? "editor" }, at, extra.device);
let rev = 0;
const revised = (id: string, count: number, at: string, extra: { device?: string; origin?: "editor" | "restore" | "capture" | "ai" | "move" } = {}) =>
  ev("work.revised", { workId: id, revisionId: `${id}-r${++rev}`, baseRevisionId: null, text: words(count), origin: extra.origin ?? "editor" }, at, extra.device);

test("ślad pisania: przyrosty i skreślenia trafiają do godziny, tekstu i urządzenia", () => {
  const lib = fold([
    created("a", "Powieść", 100, "2026-03-02T09:10:00.000Z"),
    revised("a", 130, "2026-03-02T09:40:00.000Z"),
    revised("a", 120, "2026-03-02T09:50:00.000Z"),
    revised("a", 150, "2026-03-02T10:05:00.000Z", { device: "Telefon" }),
  ]);
  const entries = Object.values(lib.activity["2026-03"] ?? {});
  assert.equal(entries.length, 2);
  const first = entries.find((e) => e.hour === "2026-03-02T09");
  assert.deepEqual({ added: first?.added, removed: first?.removed, saves: first?.saves, device: first?.device }, { added: 130, removed: 10, saves: 3, device: "Komputer" });
  const second = entries.find((e) => e.hour === "2026-03-02T10");
  assert.deepEqual({ added: second?.added, device: second?.device }, { added: 30, device: "Telefon" });
});

test("znacznik czasu ze strefą (historia Gita) trafia do właściwej godziny uniwersalnej", () => {
  const lib = fold([created("g", "Opowiadania", 10, "2019-05-01T23:30:00+02:00", { origin: "import" })]);
  assert.deepEqual(Object.keys(lib.activity), ["2019-05"]);
  assert.equal(Object.values(lib.activity["2019-05"] ?? {})[0]?.hour, "2019-05-01T21");
});

test("napisane słowa to przyrost netto na dzień i tekst; przywrócenie wersji się nie liczy", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Powieść", kind: "book" }, "2026-03-01T08:00:00.000Z"),
    ev("shelf.set", { shelf: "Sennik", kind: "journal" }, "2026-03-01T08:00:00.000Z"),
    created("a", "Powieść", 200, "2026-03-02T09:00:00.000Z"),
    // wycięcie i wklejenie akapitu: licznik nie rośnie
    revised("a", 120, "2026-03-03T09:00:00.000Z"),
    revised("a", 200, "2026-03-03T09:20:00.000Z"),
    revised("a", 260, "2026-03-03T19:00:00.000Z", { device: "Telefon" }),
    // dzień, w którym tekst tylko skracano
    revised("a", 240, "2026-03-04T09:00:00.000Z"),
    // przywrócenie starej wersji
    revised("a", 400, "2026-03-05T09:00:00.000Z", { origin: "restore" }),
    created("s", "Sennik", 50, "2026-03-05T06:30:00.000Z", { device: "Telefon", origin: "capture", date: "2026-03-05" }),
  ]);
  const stats = writingStats(lib, { from: "2026-03-01", to: "2026-03-07" });
  assert.deepEqual(stats.days.map((d) => d.words), [0, 200, 60, 0, 50, 0, 0]);
  assert.equal(stats.total, 310);
  assert.equal(stats.activeDays, 3);
  assert.equal(stats.best?.day, "2026-03-02");
  assert.deepEqual(stats.byKind, { book: 260, journal: 50, collection: 0 });
  assert.deepEqual(stats.shelves.map((s) => [s.shelf, s.kind, s.words, s.works]), [["Powieść", "book", 260, 1], ["Sennik", "journal", 50, 1]]);
  assert.deepEqual(stats.bySource, { editor: 260, capture: 50, import: 0, ai: 0 });
  // 3 marca: 80 + 60 dopisanych przy 80 skreślonych daje 60 netto, podzielone proporcjonalnie między urządzenia
  const phone = stats.devices.find((d) => d.device === "Telefon")?.words ?? 0;
  const desk = stats.devices.find((d) => d.device === "Komputer")?.words ?? 0;
  assert.equal(phone + desk, 310);
  assert.equal(phone, 50 + 26);
  // godziny lokalne (Warszawa zimą to UTC+1)
  assert.equal(stats.hours[10], 200 + 34);
  assert.equal(stats.hours[7], 50);
  assert.equal(stats.weekdays[0], 200);
  assert.equal(stats.created, 2);

  const onlyBook = writingStats(lib, { from: "2026-03-01", to: "2026-03-07", shelf: "Powieść" });
  assert.equal(onlyBook.total, 260);
  const onlyPhone = writingStats(lib, { from: "2026-03-01", to: "2026-03-07", device: "Telefon" });
  assert.equal(onlyPhone.total, 110);
  assert.deepEqual(writingDevices(lib), ["Komputer", "Telefon"]);
});

test("treść przeniesiona między tekstami nie liczy się jako napisana", () => {
  const lib = fold([
    created("a", "Teczka", 300, "2026-03-02T09:00:00.000Z"),
    // Następnego dnia autor dopisuje sto słów, po czym dzieli tekst: 150 słów odchodzi do nowego.
    revised("a", 400, "2026-03-03T09:00:00.000Z"),
    created("b", "Teczka", 150, "2026-03-03T09:30:00.000Z", { origin: "move" }),
    revised("a", 250, "2026-03-03T09:30:00.000Z", { origin: "move" }),
    // Pisanie po podziale liczy się jak zawsze: w nowym tekście przybywa, w starym ubywa.
    revised("b", 170, "2026-03-03T10:00:00.000Z"),
    revised("a", 240, "2026-03-03T10:10:00.000Z"),
    // Trzeciego dnia tylko dołączenie: drugi tekst wraca do pierwszego.
    revised("a", 410, "2026-03-04T09:00:00.000Z", { origin: "move", device: "Telefon" }),
  ]);
  const stats = writingStats(lib, { from: "2026-03-02", to: "2026-03-04" });
  assert.deepEqual(stats.days.map((day) => day.words), [300, 110, 0]);
  assert.equal(stats.total, 410);
  assert.deepEqual(stats.bySource, { editor: 410, capture: 0, import: 0, ai: 0 });
  assert.deepEqual(stats.works.map((work) => [work.workId, work.words]), [["a", 390], ["b", 20]]);
  // Dzień samego przenoszenia nie jest dniem pisania, a urządzenie, które tylko przenosiło, nic nie napisało.
  assert.equal(stats.activeDays, 2);
  assert.deepEqual(stats.devices, [{ device: "Komputer", words: 410 }]);
  assert.deepEqual([...dailyWords(lib)], [["2026-03-02", 300], ["2026-03-03", 110]]);
  assert.equal(streaks(lib, "2026-03-04").current, 2);
  // Ślad pamięta przeniesienie pod własnym pochodzeniem: nie miesza się z pisaniem tej samej godziny.
  const moved = Object.values(lib.activity["2026-03"] ?? {}).filter((entry) => entry.origin === "move");
  assert.deepEqual(moved.map((entry) => [entry.workId, entry.added, entry.removed]).sort(), [["a", 0, 150], ["a", 170, 0], ["b", 150, 0]]);
});

test("serie: dni pisania z rzędu, także gdy dziś jeszcze nic nie powstało", () => {
  const lib = fold([
    created("a", "Teczka", 10, "2026-03-01T10:00:00.000Z"),
    revised("a", 20, "2026-03-02T10:00:00.000Z"),
    revised("a", 30, "2026-03-03T10:00:00.000Z"),
    revised("a", 40, "2026-03-06T10:00:00.000Z"),
    revised("a", 50, "2026-03-07T10:00:00.000Z"),
  ]);
  assert.deepEqual(streaks(lib, "2026-03-07"), { current: 2, longest: 3, longestEnd: "2026-03-03", today: 10, firstDay: "2026-03-01" });
  assert.equal(streaks(lib, "2026-03-08").current, 2);
  assert.equal(streaks(lib, "2026-03-09").current, 0);
});

test("dzienny cel jest wspólny dla urządzeń i daje się wyłączyć", () => {
  let lib = fold([ev("prefs.set", { dailyGoal: 500 }, "2026-03-01T10:00:00.000Z")]);
  assert.equal(lib.prefs.dailyGoal, 500);
  assert.match(validate(lib, ev("prefs.set", { dailyGoal: 0 }, "2026-03-01T10:00:00.000Z"), true) ?? "", /Dzienny cel/);
  lib = apply(lib, ev("prefs.set", { dailyGoal: null }, "2026-03-02T10:00:00.000Z"));
  assert.equal(lib.prefs.dailyGoal, undefined);
});

test("zużycie Claude: dzień po dniu, według rodzaju pomocy i modelu", () => {
  const used = (kind: string, costUsd: number, at: string) =>
    ev("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd }, at, "serwer");
  const lib = fold([used("korekta", 0.02, "2026-03-02T09:00:00.000Z"), used("korekta", 0.03, "2026-03-02T09:30:00.000Z"), used("słownik", 0.01, "2026-03-04T23:30:00.000Z")]);
  const stats = aiStats(lib, "2026-03-01", "2026-03-05");
  assert.equal(stats.calls, 3);
  assert.ok(Math.abs(stats.costUsd - 0.06) < 1e-9);
  // 23:30 czasu uniwersalnego to już 5 marca w Warszawie
  assert.deepEqual(stats.days.map((d) => d.calls), [0, 2, 0, 0, 1]);
  assert.deepEqual(stats.kinds.map((k) => [k.name, k.calls]), [["korekta", 2], ["słownik", 1]]);
  assert.equal(stats.inputTokens, 3000);
  // miesięczne podsumowanie nadal działa
  assert.equal(lib.usage["2026-03"]?.calls, 3);
});

test("całość biblioteki starszej niż jedenaście lat liczy także najnowsze teksty", () => {
  const lib = fold([
    created("dawny", "Sennik", 100, "2013-05-04T10:00:00.000Z", { origin: "import" }),
    created("nowy", "Sennik", 40, "2026-11-30T10:00:00.000Z"),
  ]);
  const all = writingStats(lib, { from: streaks(lib, "2026-12-21").firstDay ?? "", to: "2026-12-21" });
  assert.equal(all.total, 140);
  assert.equal(all.activeDays, 2);
  assert.equal(all.days.at(-1)?.day, "2026-12-21");
});

test("import liczy się pod własną datą tekstu, a bez daty w dniu wgrania", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal" }, "2020-07-10T08:00:00.000Z"),
    // stary dziennik wgrany hurtem jednego dnia, potem poprawiony w źródle
    created("sen1", "Sennik", 100, "2020-07-10T09:00:00.000Z", { origin: "import", date: "2015-03-02" }),
    created("sen2", "Sennik", 60, "2020-07-10T09:00:00.000Z", { origin: "import", date: "2016-11-20" }),
    ev("work.revised", { workId: "sen1", revisionId: "sen1-2", baseRevisionId: null, text: words(110), origin: "import" }, "2020-09-01T09:00:00.000Z"),
    created("szkic", "Powieść", 50, "2020-07-10T09:00:00.000Z", { origin: "import" }),
    // dopisek w aplikacji zostaje w dniu, w którym powstał
    revised("sen2", 80, "2026-03-05T09:00:00.000Z"),
  ]);
  const all = writingStats(lib, { from: streaks(lib, "2026-03-05").firstDay ?? "", to: "2026-03-05" });
  const day = (key: string) => all.days.find((entry) => entry.day === key)?.words ?? 0;
  assert.equal(all.days[0]?.day, "2015-03-02");
  assert.equal(day("2015-03-02"), 110);
  assert.equal(day("2016-11-20"), 60);
  assert.equal(day("2020-07-10"), 50);
  assert.equal(day("2020-09-01"), 0);
  assert.equal(day("2026-03-05"), 20);
  assert.equal(all.total, 240);
  // godzina: tylko własna godzina wpisu, nigdy chwila wgrania
  assert.equal(all.hours.reduce((sum, value) => sum + value, 0), 20);
  const timed = writingStats(apply(lib, ev("work.updated", { workId: "sen2", time: "06:15" }, "2026-03-06T09:00:00.000Z")), { from: "2015-01-01", to: "2026-03-05" });
  assert.equal(timed.hours[6], 60);

  // zmiana daty wpisu przenosi jego słowa
  const moved = apply(lib, ev("work.updated", { workId: "sen1", date: "2015-03-03" }, "2026-03-06T09:00:00.000Z"));
  const after = writingStats(moved, { from: "2015-03-01", to: "2015-03-31" });
  assert.equal(after.days.find((entry) => entry.day === "2015-03-03")?.words, 110);
  assert.equal(after.days.find((entry) => entry.day === "2015-03-02")?.words, 0);
});

test("zapisek z kartki albo nagrania liczy się pod datą wpisu, a poprawki w dniu, w którym je zrobiono", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Dziennik", kind: "journal" }, "2026-12-21T08:00:00.000Z"),
    // kartka sprzed miesiąca przepisana dziś
    created("kartka", "Dziennik", 300, "2026-12-21T18:00:00.000Z", { origin: "capture", date: "2026-11-14" }),
    // dopisana druga strona tej samej kartki
    revised("kartka", 420, "2026-12-21T18:05:00.000Z", { origin: "capture" }),
    // poprawki w edytorze po przepisaniu
    revised("kartka", 425, "2026-12-21T18:30:00.000Z"),
    // myśl podyktowana i odłożona tego samego dnia
    created("dzis", "Dziennik", 50, "2026-12-21T19:00:00.000Z", { origin: "capture", date: "2026-12-21" }),
    // zapisek do teczki, bez daty
    created("luzny", "Pomysły", 30, "2026-12-21T19:10:00.000Z", { origin: "capture" }),
  ]);
  const all = writingStats(lib, { from: "2026-11-01", to: "2026-12-21" });
  const day = (key: string) => all.days.find((entry) => entry.day === key)?.words ?? 0;
  assert.equal(day("2026-11-14"), 420);
  assert.equal(day("2026-12-21"), 5 + 50 + 30);
  assert.equal(all.total, 505);
  assert.equal(all.bySource.capture, 500);
  assert.equal(all.bySource.editor, 5);
  // godzina: kartka spod innej daty nie ma godziny, dopóki wpis jej nie dostanie
  assert.equal(all.hours.reduce((sum, value) => sum + value, 0), 85);
  assert.equal(all.hours[20], 80);
  const timed = writingStats(apply(lib, ev("work.updated", { workId: "kartka", time: "06:05" }, "2026-12-21T20:00:00.000Z")), { from: "2026-11-01", to: "2026-12-21" });
  assert.equal(timed.hours[6], 420);
  // nowy tekst z zapisku liczy się w okresie swojej daty
  assert.equal(writingStats(lib, { from: "2026-12-01", to: "2026-12-21" }).created, 2);
  assert.equal(writingStats(lib, { from: "2026-11-01", to: "2026-11-30" }).created, 1);
  assert.equal(streaks(lib, "2026-12-21").today, 85);
});

test("dzień ma zawsze czterocyfrowy rok i daje się odczytać z powrotem", () => {
  // rok wpisany z literówką („202” zamiast „2026”) i skraje tego, co przyjmuje `validate`
  for (const day of ["0001-01-01", "0099-12-31", "0202-05-01", "0999-12-31", "1000-01-01", "2026-12-22", "9999-12-31"]) {
    const date = new Date(`${day}T12:00:00`);
    assert.equal(dayKey(date), day);
    assert.equal(shiftDay(shiftDay(day, -1), 1), day);
    assert.ok(!Number.isNaN(new Date(`${shiftDay(day, -1)}T12:00:00`).getTime()), `dzień przed ${day} jest datą`);
  }
  assert.equal(shiftDay("0100-03-01", -1), "0100-02-28");
  assert.equal(shiftDay("0999-12-31", 1), "1000-01-01");
});

test("tekst z datą sprzed roku 1000 nie psuje statystyk", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal" }, "2026-12-01T08:00:00.000Z"),
    // rok wpisany jako „202”
    created("pomyłka", "Sennik", 30, "2026-12-20T10:00:00.000Z", { origin: "import", date: "0202-05-01" }),
    created("pierwszy", "Sennik", 10, "2026-12-20T11:00:00.000Z", { origin: "import", date: "0001-01-01" }),
    created("nowy", "Sennik", 40, "2026-12-21T10:00:00.000Z"),
  ]);
  const run = streaks(lib, "2026-12-22");
  assert.equal(run.firstDay, "0001-01-01");
  assert.equal(run.longestEnd, "0001-01-01");
  assert.deepEqual([...dailyWords(lib).keys()].sort(), ["0001-01-01", "0202-05-01", "2026-12-21"]);
  for (const day of dailyWords(lib).keys()) assert.ok(!Number.isNaN(new Date(`${day}T12:00:00`).getTime()), `${day} jest datą`);
  const early = writingStats(lib, { from: "0202-04-30", to: "0202-05-02" });
  assert.deepEqual(early.days.map((day) => [day.day, day.words]), [["0202-04-30", 0], ["0202-05-01", 30], ["0202-05-02", 0]]);
});

test("całość sięga najwyżej sto lat wstecz i zostawia najnowsze dni, nie najstarsze", () => {
  const lib = fold([
    created("dawny", "Sennik", 120, "2026-11-01T10:00:00.000Z", { origin: "import", date: "1925-03-01" }),
    created("nowy", "Sennik", 50, "2026-11-30T10:00:00.000Z"),
  ]);
  const all = writingStats(lib, { from: streaks(lib, "2026-12-21").firstDay ?? "", to: "2026-12-21" });
  assert.equal(all.days.at(-1)?.day, "2026-12-21");
  assert.equal(all.days.length, 36_600);
  assert.equal(all.days[0]?.day, shiftDay("2026-12-21", -36_599));
  assert.equal(all.total, 50);
  // krótszy zakres zostaje nietknięty, a odwrócony jest pusty
  assert.deepEqual(daysBetween("2026-12-19", "2026-12-21"), ["2026-12-19", "2026-12-20", "2026-12-21"]);
  assert.deepEqual(daysBetween("2026-12-22", "2026-12-21"), []);
});

test("serie liczą się także dla jednego zbioru i jednego urządzenia", () => {
  const lib = fold([
    created("a", "Powieść", 10, "2026-03-01T10:00:00.000Z"),
    revised("a", 20, "2026-03-02T10:00:00.000Z"),
    revised("a", 30, "2026-03-03T10:00:00.000Z", { device: "Telefon" }),
    created("s", "Sennik", 5, "2026-03-03T11:00:00.000Z", { device: "Telefon" }),
    revised("s", 12, "2026-03-04T11:00:00.000Z", { device: "Telefon" }),
  ]);
  assert.deepEqual(streaks(lib, "2026-03-04"), { current: 4, longest: 4, longestEnd: "2026-03-04", today: 7, firstDay: "2026-03-01" });
  assert.deepEqual(streaks(lib, "2026-03-04", { shelf: "Powieść" }), { current: 3, longest: 3, longestEnd: "2026-03-03", today: 0, firstDay: "2026-03-01" });
  assert.deepEqual(streaks(lib, "2026-03-04", { shelf: "Sennik" }), { current: 2, longest: 2, longestEnd: "2026-03-04", today: 7, firstDay: "2026-03-03" });
  assert.deepEqual(streaks(lib, "2026-03-04", { device: "Komputer" }), { current: 0, longest: 2, longestEnd: "2026-03-02", today: 0, firstDay: "2026-03-01" });
  assert.deepEqual(streaks(lib, "2026-03-04", { shelf: "Powieść", device: "Telefon" }), { current: 1, longest: 1, longestEnd: "2026-03-03", today: 0, firstDay: "2026-03-03" });
  assert.deepEqual([...dailyWords(lib, { shelf: "Sennik" })], [["2026-03-03", 5], ["2026-03-04", 7]]);
});

test("odpowiedź Claude zachowana jako notatka nie jest pisaniem autora; to, co autor w niej dopisze, już tak", () => {
  const lib = fold([
    created("rozdzial", "Powieść", 100, "2026-03-02T09:00:00.000Z"),
    // odpowiedź zachowana jako nowy tekst: 300 słów Claude
    created("notatka", "Powieść", 300, "2026-03-03T09:00:00.000Z", { origin: "ai" }),
  ]);
  assert.equal(wordsOf(lib.works.notatka as Work), 300);
  assert.deepEqual(Object.values(lib.activity["2026-03"] ?? {}).map((entry) => entry.workId), ["rozdzial"]);
  const before = writingStats(lib, { from: "2026-03-01", to: "2026-03-07" });
  assert.equal(before.total, 100);
  assert.deepEqual(before.bySource, { editor: 100, capture: 0, import: 0, ai: 0 });
  assert.deepEqual(before.days.map((day) => day.words), [0, 100, 0, 0, 0, 0, 0]);
  assert.deepEqual(before.works.map((work) => work.workId), ["rozdzial"]);
  // dzień, w którym autor tylko zachował odpowiedź, nie przedłuża serii i nie zbliża do dziennego celu
  assert.deepEqual(streaks(lib, "2026-03-03"), { current: 1, longest: 1, longestEnd: "2026-03-02", today: 0, firstDay: "2026-03-02" });
  // nowy tekst w bibliotece jednak przybył
  assert.equal(before.created, 2);

  // autor dopisuje w notatce własne zdania, a w rozdziale przyjmuje poprawki Claude: jedno i drugie liczy się jak dotąd
  const after = fold([
    created("rozdzial", "Powieść", 100, "2026-03-02T09:00:00.000Z"),
    created("notatka", "Powieść", 300, "2026-03-03T09:00:00.000Z", { origin: "ai" }),
    revised("notatka", 340, "2026-03-04T09:00:00.000Z"),
    revised("rozdzial", 104, "2026-03-04T10:00:00.000Z", { origin: "ai" }),
    // skrócenie cudzej odpowiedzi nie odejmuje niczego od tego, co autor napisał gdzie indziej
    revised("notatka", 200, "2026-03-05T09:00:00.000Z"),
    revised("rozdzial", 150, "2026-03-05T10:00:00.000Z"),
  ]);
  const stats = writingStats(after, { from: "2026-03-01", to: "2026-03-07" });
  assert.deepEqual(stats.days.map((day) => day.words), [0, 100, 0, 44, 46, 0, 0]);
  assert.deepEqual(stats.bySource, { editor: 186, capture: 0, import: 0, ai: 4 });
  assert.equal(stats.works.find((work) => work.workId === "notatka")?.words, 40);
});

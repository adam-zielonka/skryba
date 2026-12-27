// Miesiąc progu liczy się w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, aiBudget, aiMonthCost, aiStats, aiUsageCsv, apply, emptyLibrary, validate } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `bd${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const prefs = (payload: Extract<AnyDraftEvent, { type: "prefs.set" }>["payload"], at = "2026-03-01T08:00:00.000Z", device?: string) => ev("prefs.set", payload, at, device);
const used = (costUsd: number, at: string, kind = "korekta") =>
  ev("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd }, at, "serwer");

const REFUSAL = "Miesięczny próg wydatków na AI to kwota od 0,01 do 100 000 dolarów.";

test("próg wydatków: ustawienie, zmiana z drugiego urządzenia, wyłączenie i odmowy", () => {
  let lib = fold([prefs({ dailyGoal: 300, aiBudget: 5 })]);
  assert.deepEqual(lib.prefs, { dailyGoal: 300, aiBudget: 5 });
  // Pole pominięte zostaje: drugie urządzenie zmienia sam cel, a potem sam próg.
  lib = fold([prefs({ dailyGoal: 400 }, "2026-03-01T09:00:00.000Z", "Telefon")], lib);
  assert.equal(lib.prefs.aiBudget, 5);
  lib = fold([prefs({ aiBudget: 12.5 }, "2026-03-01T10:00:00.000Z", "Telefon")], lib);
  assert.deepEqual(lib.prefs, { dailyGoal: 400, aiBudget: 12.5 });
  // Próg trzyma się w centach, bo tyle pokazuje interfejs.
  assert.equal(fold([prefs({ aiBudget: 7.129 })], lib).prefs.aiBudget, 7.13);
  assert.equal(fold([prefs({ aiBudget: 0.01 })], lib).prefs.aiBudget, 0.01);
  assert.equal(fold([prefs({ aiBudget: 100_000 })], lib).prefs.aiBudget, 100_000);
  lib = fold([prefs({ aiBudget: null })], lib);
  assert.deepEqual(lib.prefs, { dailyGoal: 400 });

  for (const bad of [0, -1, 0.004, 100_000.01, Number.NaN, Number.POSITIVE_INFINITY, "5", [5], {}]) {
    assert.equal(validate(lib, prefs({ aiBudget: bad as number }), false), REFUSAL, `próg ${JSON.stringify(bad)}`);
  }
  // Starsze urządzenie wysyła ustawienia bez progu: nic się w nim nie zmienia.
  lib = fold([prefs({ aiBudget: 20 })], lib);
  assert.deepEqual(fold([prefs({ dailyGoal: null })], lib).prefs, { aiBudget: 20 });
});

test("bez progu nie ma czego pokazać, a z progiem liczy się koszt tego miesiąca", () => {
  let lib = fold([used(1.2, "2026-03-10T10:00:00.000Z"), used(0.3, "2026-03-12T10:00:00.000Z", "słownik"), used(9, "2026-02-20T10:00:00.000Z")]);
  assert.equal(aiBudget(lib, "2026-03-15"), null);
  assert.equal(Math.round(aiMonthCost(lib, "2026-03-15") * 100), 150);

  lib = fold([prefs({ aiBudget: 5 })], lib);
  const march = aiBudget(lib, "2026-03-15");
  assert.deepEqual(march && { ...march, spent: Math.round(march.spent * 100) / 100 }, { month: "2026-03", budget: 5, spent: 1.5, percent: 30, level: "under" });
  // Luty ma własny rachunek, a miesiąc bez zapytań zaczyna od zera.
  assert.equal(aiBudget(lib, "2026-02-28")?.percent, 180);
  assert.equal(aiBudget(lib, "2026-02-28")?.level, "over");
  assert.deepEqual(aiBudget(lib, "2026-04-01"), { month: "2026-04", budget: 5, spent: 0, percent: 0, level: "under" });
  // Suma zgadza się z zestawieniem kosztów za ten sam miesiąc.
  assert.equal(aiMonthCost(lib, "2026-03-31"), aiStats(lib, "2026-03-01", "2026-03-31").costUsd);
});

test("prośby przez subskrypcję: równowartość według cennika stoi obok kosztu i nie liczy się do progu", () => {
  const viaPlan = (worthUsd: number, at: string, kind = "korekta") =>
    ev("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, worthUsd }, at, "serwer");
  const lib = fold([prefs({ aiBudget: 5 }), used(1, "2026-03-10T10:00:00.000Z"), viaPlan(2.5, "2026-03-10T10:20:00.000Z"), viaPlan(0.25, "2026-03-11T09:00:00.000Z", "pytanie"), used(0.5, "2026-03-12T09:00:00.000Z", "pytanie")]);
  // Próg pilnuje pieniędzy: prośby, za które nikt nie wystawi rachunku, go nie ruszają.
  assert.equal(aiMonthCost(lib, "2026-03-31"), 1.5);
  assert.equal(aiBudget(lib, "2026-03-31")?.percent, 30);
  const stats = aiStats(lib, "2026-03-01", "2026-03-31");
  assert.deepEqual({ costUsd: stats.costUsd, worthUsd: stats.worthUsd, calls: stats.calls }, { costUsd: 1.5, worthUsd: 2.75, calls: 4 });
  assert.deepEqual(
    stats.kinds.map((kind) => [kind.name, kind.costUsd, kind.worthUsd, kind.calls]),
    [
      ["korekta", 1, 2.5, 2],
      ["pytanie", 0.5, 0.25, 2],
    ],
  );
  assert.deepEqual(stats.models.map((model) => [model.name, model.worthUsd]), [["claude-opus-5-6", 2.75]]);
  // Godzina z samymi prośbami kluczem nie dostaje pola: wpisy sprzed tej miary i po niej wyglądają tak samo.
  const entries = Object.values(lib.aiLog["2026-03"] ?? {});
  assert.deepEqual(entries.map((entry) => entry.worthUsd).sort(), [0.25, 2.5, undefined]);
  // W pliku dla arkusza równowartość ma własną kolumnę.
  assert.deepEqual(aiUsageCsv(lib, "2026-03-10", "2026-03-11").split("\r\n").slice(0, 3), [
    "\uFEFFData;Rodzaj pomocy;Model;Zapytania;Tokeny wejściowe;Tokeny wyjściowe;Koszt (USD);Subskrypcja według cennika API (USD)",
    "2026-03-10;korekta;claude-opus-5-6;2;2000;400;1;2,5",
    "2026-03-11;pytanie;claude-opus-5-6;1;1000;200;0;0,25",
  ]);
  // Zła równowartość to złe zdarzenie, jak zły koszt.
  for (const worthUsd of [-1, Number.NaN, "dużo"]) {
    const bad = ev("ai.used", { kind: "korekta", model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, worthUsd: worthUsd as number }, "2026-03-10T10:00:00.000Z", "serwer");
    assert.equal(validate(lib, bad, false), "Zły opis zużycia.");
  }
});

test("ostrzeżenie zaczyna się od 80% progu, a próg jest pełny dopiero przy 100%", () => {
  const at = (cost: number) => aiBudget(fold([prefs({ aiBudget: 5 }), used(cost, "2026-03-10T10:00:00.000Z")]), "2026-03-15");
  assert.deepEqual([at(3.99)?.level, at(3.99)?.percent], ["under", 79]);
  assert.deepEqual([at(4)?.level, at(4)?.percent], ["near", 80]);
  assert.deepEqual([at(4.99)?.level, at(4.99)?.percent], ["near", 99]);
  assert.deepEqual([at(5)?.level, at(5)?.percent], ["over", 100]);
  assert.deepEqual([at(7.5)?.level, at(7.5)?.percent], ["over", 150]);
});

test("reszta z dodawania ułamków nie rozstrzyga o progu", () => {
  // Dziesięć zapytań po 0,1 dolara daje w liczbach zmiennoprzecinkowych 0,9999999999999999.
  const events = Array.from({ length: 10 }, (_, i) => used(0.1, `2026-03-${String(i + 1).padStart(2, "0")}T10:00:00.000Z`));
  const lib = fold([prefs({ aiBudget: 1 }), ...events]);
  assert.ok(aiMonthCost(lib, "2026-03-15") < 1, "suma jest tuż pod progiem");
  assert.deepEqual([aiBudget(lib, "2026-03-15")?.level, aiBudget(lib, "2026-03-15")?.percent], ["over", 100]);
  // Osiem takich zapytań to dokładnie 80%.
  const eight = fold([prefs({ aiBudget: 1 }), ...events.slice(0, 8)]);
  assert.deepEqual([aiBudget(eight, "2026-03-15")?.level, aiBudget(eight, "2026-03-15")?.percent], ["near", 80]);
});

test("miesiąc progu to miesiąc autora, nie czasu uniwersalnego", () => {
  // 31 marca 23:30 czasu uniwersalnego to w Warszawie już 1 kwietnia, 01:30.
  const lib = fold([prefs({ aiBudget: 2 }), used(1.7, "2026-03-31T23:30:00.000Z"), used(0.2, "2026-03-31T21:30:00.000Z")]);
  assert.equal(Math.round(aiMonthCost(lib, "2026-03-31") * 100), 20);
  assert.equal(Math.round(aiMonthCost(lib, "2026-04-01") * 100), 170);
  assert.equal(aiBudget(lib, "2026-04-02")?.level, "near");
  assert.equal(aiBudget(lib, "2026-03-31")?.level, "under");
  // Grudzień i styczeń: sąsiednie miesiące dziennika leżą w różnych latach.
  const turn = fold([prefs({ aiBudget: 2 }), used(1, "2026-12-31T23:30:00.000Z"), used(0.5, "2026-12-31T20:00:00.000Z")]);
  assert.equal(Math.round(aiMonthCost(turn, "2027-01-01") * 100), 100);
  assert.equal(Math.round(aiMonthCost(turn, "2026-12-31") * 100), 50);
});

test("próg nie zmienia tego, co serwer przyjmuje: zużycie ponad próg dalej się zapisuje", () => {
  let lib = fold([prefs({ aiBudget: 1 }), used(3, "2026-03-10T10:00:00.000Z")]);
  assert.equal(aiBudget(lib, "2026-03-15")?.level, "over");
  const next = used(2, "2026-03-11T10:00:00.000Z");
  assert.equal(validate(lib, next, false), null);
  lib = apply(lib, next);
  assert.equal(aiBudget(lib, "2026-03-15")?.percent, 500);
});

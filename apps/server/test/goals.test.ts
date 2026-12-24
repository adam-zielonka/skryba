import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, aiBudget } from "@skryba/core";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at?: string): AnyDraftEvent {
  n += 1;
  return { id: `g${n}`, at: at ?? `2026-12-20T10:00:${String(n % 60).padStart(2, "0")}.000Z`, device: "test", type, payload } as AnyDraftEvent;
}

const created = () => ev("work.created", { workId: "w1", revisionId: "r1", title: "Próba", shelf: "Szkice", date: null, text: "Jedno zdanie.", origin: "editor" });

test("cele, dni wolne, próg wydatków i limit tekstu: serwer przyjmuje je z przeglądarki i ma je po restarcie", () => {
  const dir = tempDir("goals");
  let store = new Store(dir);
  let engine = new Engine(store);
  const result = engine.dispatch(
    [
      created(),
      ev("prefs.set", { dailyGoal: 300, weeklyGoal: 1800, monthlyGoal: 6500, freeDays: [6, 5], aiBudget: 7.5 }),
      ev("work.updated", { workId: "w1", limit: { count: 2.5, unit: "pages" } }),
    ],
    true,
  );
  assert.deepEqual(result.rejected, []);
  assert.deepEqual(engine.state.prefs, { dailyGoal: 300, weeklyGoal: 1800, monthlyGoal: 6500, freeDays: [5, 6], aiBudget: 7.5 });
  assert.deepEqual(engine.state.works.w1?.limit, { count: 2.5, unit: "pages" });
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.deepEqual(engine.state.prefs, { dailyGoal: 300, weeklyGoal: 1800, monthlyGoal: 6500, freeDays: [5, 6], aiBudget: 7.5 });
  assert.deepEqual(engine.state.works.w1?.limit, { count: 2.5, unit: "pages" });
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("złe wartości nowych pól dostają odmowę z powodem, a poprawne zmiany z tej samej paczki przechodzą", () => {
  const dir = tempDir("goals");
  const store = new Store(dir);
  const engine = new Engine(store);
  engine.dispatch([created()], true);
  const result = engine.dispatch(
    [
      ev("prefs.set", { weeklyGoal: 0 }),
      ev("prefs.set", { freeDays: [0, 1, 2, 3, 4, 5, 6] }),
      ev("prefs.set", { aiBudget: -5 }),
      ev("work.updated", { workId: "w1", limit: { count: 0, unit: "words" } }),
      ev("prefs.set", { monthlyGoal: 9000 }),
    ],
    true,
  );
  assert.deepEqual(
    result.rejected.map((refusal) => refusal.reason),
    [
      "Tygodniowy cel to liczba słów od 1 do 1 000 000.",
      "Przynajmniej jeden dzień tygodnia musi zostać dniem pisania.",
      "Miesięczny próg wydatków na Claude to kwota od 0,01 do 100 000 dolarów.",
      "Limit tekstu to liczba większa od zera.",
    ],
  );
  assert.deepEqual(engine.state.prefs, { monthlyGoal: 9000 });
  assert.equal(engine.state.works.w1?.limit, undefined);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("cel rozdziału: serwer przyjmuje go z przeglądarki obok limitu, ma go po restarcie i odmawia tylko liczbie, która celem nie jest", () => {
  const dir = tempDir("goals");
  let store = new Store(dir);
  let engine = new Engine(store);
  const result = engine.dispatch(
    [
      ev("shelf.set", { shelf: "Szkice", kind: "book" }),
      created(),
      ev("work.updated", { workId: "w1", goal: 3000, limit: { count: 20, unit: "pages" } }),
      ev("work.updated", { workId: "w1", goal: 0 }),
      ev("work.updated", { workId: "w1", goal: 1_000_001 }),
      ev("work.updated", { workId: "w1", goal: 2.5 }),
      // Starsze urządzenie zmienia tytuł, nie wiedząc o celu: cel zostaje.
      ev("work.updated", { workId: "w1", title: "Mgła" }),
    ],
    true,
  );
  assert.deepEqual(
    result.rejected.map((refusal) => refusal.reason),
    Array.from({ length: 3 }, () => "Cel rozdziału to liczba słów od 1 do 1\u00a0000\u00a0000."),
  );
  assert.equal(engine.state.works.w1?.goal, 3000);
  assert.deepEqual(engine.state.works.w1?.limit, { count: 20, unit: "pages" });
  assert.equal(engine.state.works.w1?.title, "Mgła");
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.state.works.w1?.goal, 3000);
  assert.deepEqual(engine.dispatch([ev("work.updated", { workId: "w1", goal: null })], true).rejected, []);
  assert.equal(engine.state.works.w1?.goal, undefined);
  assert.deepEqual(engine.state.works.w1?.limit, { count: 20, unit: "pages" });
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("próg wydatków niczego nie zatrzymuje: zużycie ponad próg serwer dalej zapisuje", () => {
  const dir = tempDir("goals");
  const store = new Store(dir);
  const engine = new Engine(store);
  engine.dispatch([ev("prefs.set", { aiBudget: 1 })], true);
  const usage = { kind: "korekta", model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 };
  engine.emit("ai.used", { ...usage, costUsd: 0.9 });
  engine.emit("ai.used", { ...usage, costUsd: 0.6 });
  engine.emit("ai.used", { ...usage, costUsd: 0.5 });
  const month = Object.keys(engine.state.usage)[0] ?? "";
  assert.equal(engine.state.usage[month]?.calls, 3);
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  assert.deepEqual([aiBudget(engine.state, day)?.level, aiBudget(engine.state, day)?.percent], ["over", 200]);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

/** Zmierzony czas pisania w całym śladzie biblioteki, w sekundach. */
const measured = (library: Library) =>
  Object.values(library.activity)
    .flatMap((bucket) => Object.values(bucket))
    .reduce((sum, entry) => sum + (entry.seconds ?? 0), 0);

test("czas pisania: serwer przyjmuje go z wersją pisaną w edytorze, ma go po restarcie i odrzuca tylko wartość, która nie jest czasem", () => {
  const dir = tempDir("goals");
  let store = new Store(dir);
  let engine = new Engine(store);
  const revised = (revisionId: string, text: string, extra: object = {}) => ev("work.revised", { workId: "w1", revisionId, baseRevisionId: null, text, origin: "editor", ...extra });
  const result = engine.dispatch(
    [
      created(),
      // Starsze urządzenie: wersja bez pola przechodzi jak dotąd.
      revised("r2", "Jedno zdanie. Drugie."),
      revised("r3", "Jedno zdanie. Drugie. Trzecie.", { seconds: 95 }),
      revised("r4", "Jedno zdanie. Drugie. Trzecie. Czwarte.", { seconds: -1 }),
      revised("r5", "Jedno zdanie. Drugie. Trzecie. Piąte.", { seconds: 12.5 }),
      revised("r6", "Jedno zdanie. Drugie. Trzecie. Szóste.", { seconds: 86_401 }),
      revised("r7", "Jedno zdanie. Drugie. Trzecie. Siódme.", { seconds: 40 }),
      // Poprawka Claude z polem czasu nie jest powodem odmowy, ale czasu nie dokłada.
      revised("r8", "Jedno zdanie. Drugie. Trzecie. Siódme!", { seconds: 600, origin: "ai" }),
    ],
    true,
  );
  assert.deepEqual(
    result.rejected.map((refusal) => refusal.reason),
    ["Czas pisania to pełne sekundy, od 0 do 86 400.", "Czas pisania to pełne sekundy, od 0 do 86 400.", "Czas pisania to pełne sekundy, od 0 do 86 400."],
  );
  assert.equal(engine.state.works.w1?.text, "Jedno zdanie. Drugie. Trzecie. Siódme!");
  assert.equal(measured(engine.state), 135);
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(measured(engine.state), 135);
  assert.equal(engine.state.works.w1?.revisionCount, 5);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

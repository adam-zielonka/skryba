import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { type AnyDraftEvent, type EntryTemplate, type JournalQuestion, MAX_QUESTIONS, MAX_TEMPLATES, questionEntry } from "@skryba/core";
import { filingContext } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(device: string, type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  return { id: `j${n}`, at: `2026-12-20T10:00:${String(n % 60).padStart(2, "0")}.000Z`, device, type, payload } as AnyDraftEvent;
}

const MORNING: EntryTemplate = { id: "t1", name: "Poranne strony", text: "## Co mam w głowie\n\n## Jedna rzecz na dziś\n" };
const EVENING: EntryTemplate = { id: "t2", name: "Wieczór", text: "Najlepsza chwila dnia: " };

test("szablony wpisu: dwa urządzenia zmieniają ustawienia tego samego dziennika, a wynik przeżywa restart i zmianę nazwy", () => {
  const dir = tempDir("journal");
  let store = new Store(dir);
  let engine = new Engine(store);

  engine.dispatch([ev("laptop", "shelf.set", { shelf: "Sennik", kind: "journal" })], true);
  // Laptop ustawia szablony, telefon w tym czasie opis i kolor: każde zdarzenie niesie tylko swoje pola.
  const laptop = engine.dispatch([ev("laptop", "shelf.set", { shelf: "Sennik", templates: [MORNING, EVENING] })], true);
  const phone = engine.dispatch([ev("telefon", "shelf.set", { shelf: "Sennik", description: "Sny zaraz po przebudzeniu.", color: "plum" })], true);
  assert.deepEqual([...laptop.rejected, ...phone.rejected], []);
  assert.deepEqual(engine.state.shelves.Sennik?.templates, [MORNING, EVENING]);
  assert.equal(engine.state.shelves.Sennik?.description, "Sny zaraz po przebudzeniu.");

  // Lista ponad miarę dostaje odmowę z powodem, a reszta paczki wchodzi.
  const many = Array.from({ length: MAX_TEMPLATES + 1 }, (_, index) => ({ id: `x${index}`, name: `Szablon ${index}`, text: "x" }));
  const mixed = engine.dispatch([ev("telefon", "shelf.set", { shelf: "Sennik", templates: many }), ev("telefon", "shelf.renamed", { from: "Sennik", to: "Sny" })], true);
  assert.equal(mixed.rejected.length, 1);
  assert.equal(mixed.rejected[0]?.reason, `Za dużo szablonów wpisu: dziennik mieści ich ${MAX_TEMPLATES}.`);
  assert.deepEqual(engine.state.shelves.Sny?.templates, [MORNING, EVENING]);
  const seq = engine.snapshot().seq;
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.snapshot().seq, seq);
  assert.equal(engine.state.shelves.Sennik, undefined);
  assert.deepEqual(engine.state.shelves.Sny?.templates, [MORNING, EVENING]);
  assert.equal(engine.state.shelves.Sny?.color, "plum");
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("wpis z szablonu trafia do dziennika zdarzeń ze znacznikiem treści początkowej, a szablony nie idą do Claude", () => {
  const dir = tempDir("journal");
  const store = new Store(dir);
  const engine = new Engine(store);
  const result = engine.dispatch(
    [
      ev("laptop", "shelf.set", { shelf: "Sennik", kind: "journal", description: "Sny.", templates: [MORNING] }),
      ev("laptop", "work.created", { workId: "w1", revisionId: "r1", title: "", shelf: "Sennik", date: "2026-12-20", text: MORNING.text, origin: "editor", prefilled: true }),
    ],
    true,
  );
  assert.deepEqual(result.rejected, []);
  assert.equal(engine.state.works.w1?.text, MORNING.text);
  assert.equal(store.revisionText("w1", "r1"), MORNING.text);
  const written = Object.values(engine.state.activity)
    .flatMap((month) => Object.values(month))
    .reduce((sum, item) => sum + item.added, 0);
  assert.equal(written, 0, "treści szablonu nikt teraz nie napisał");

  // Podpowiedź zbioru dla zapisku dostaje nazwy, opisy i tytuły; treści szablonów w niej nie ma.
  const context = JSON.stringify(filingContext(engine.state));
  assert.ok(context.includes("Sny."));
  assert.ok(!context.includes("Co mam w głowie") && !context.includes("Poranne strony"));
  store.close();
  fs.rmSync(dir, { recursive: true });
});

const SURPRISE: JournalQuestion = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
const LESSON: JournalQuestion = { id: "q2", text: "Czego nauczył mnie ten dzień?" };

test("pytania dziennika: dwa urządzenia zmieniają pytania i szablony niezależnie, wynik przeżywa restart i zmianę nazwy, a do Claude nic z nich nie idzie", () => {
  const dir = tempDir("journal");
  let store = new Store(dir);
  let engine = new Engine(store);

  engine.dispatch([ev("laptop", "shelf.set", { shelf: "Sennik", kind: "journal", description: "Sny.", templates: [MORNING] })], true);
  // Laptop układa pytania, telefon w tym czasie szablony: żadne nie zdejmuje drugiego.
  const laptop = engine.dispatch([ev("laptop", "shelf.set", { shelf: "Sennik", questions: [{ id: "q1", text: "  Co mnie dziś\n zaskoczyło? " }, LESSON] })], true);
  const phone = engine.dispatch([ev("telefon", "shelf.set", { shelf: "Sennik", templates: [MORNING, EVENING] })], true);
  assert.deepEqual([...laptop.rejected, ...phone.rejected], []);
  // Pytanie jest jednym wierszem także wtedy, gdy przyszło z łamaniem wiersza.
  assert.deepEqual(engine.state.shelves.Sennik?.questions, [SURPRISE, LESSON]);
  assert.deepEqual(engine.state.shelves.Sennik?.templates, [MORNING, EVENING]);

  // Lista ponad miarę dostaje odmowę z powodem, a reszta paczki wchodzi.
  const many = Array.from({ length: MAX_QUESTIONS + 1 }, (_, index) => ({ id: `x${index}`, text: `Pytanie ${index}?` }));
  const mixed = engine.dispatch([ev("telefon", "shelf.set", { shelf: "Sennik", questions: many }), ev("telefon", "shelf.renamed", { from: "Sennik", to: "Sny" })], true);
  assert.equal(mixed.rejected.length, 1);
  assert.equal(mixed.rejected[0]?.reason, `Za dużo pytań: dziennik mieści ich ${MAX_QUESTIONS}.`);
  assert.deepEqual(engine.state.shelves.Sny?.questions, [SURPRISE, LESSON]);

  // Wpis z odpowiedzią zaczyna się od pytania, którego autor dziś nie pisał: ślad pisania liczy samą odpowiedź.
  const start = questionEntry(SURPRISE.text);
  const answered = engine.dispatch(
    [
      ev("laptop", "work.created", { workId: "w1", revisionId: "r1", title: "", shelf: "Sny", date: "2026-12-20", text: start, origin: "editor", prefilled: true }),
      ev("laptop", "work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: `${start}Deszcz o świcie.`, origin: "editor" }),
    ],
    true,
  );
  assert.deepEqual(answered.rejected, []);
  const written = Object.values(engine.state.activity)
    .flatMap((month) => Object.values(month))
    .reduce((sum, item) => sum + item.added, 0);
  assert.equal(written, 3);

  // Podpowiedź zbioru dla zapisku zna nazwy i opisy zbiorów; listy pytań w niej nie ma.
  const context = JSON.stringify(filingContext(engine.state));
  assert.ok(context.includes("Sny."));
  assert.ok(!context.includes(LESSON.text), "pytania dziennika nie idą do Claude");
  const seq = engine.snapshot().seq;
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.snapshot().seq, seq);
  assert.deepEqual(engine.state.shelves.Sny?.questions, [SURPRISE, LESSON]);
  assert.deepEqual(engine.state.shelves.Sny?.templates, [MORNING, EVENING]);
  assert.equal(engine.state.works.w1?.text, `${start}Deszcz o świcie.`);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

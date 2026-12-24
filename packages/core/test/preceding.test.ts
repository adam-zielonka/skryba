import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  BULK_KIND,
  type Library,
  MAX_TEXT,
  type OutlineItem,
  SHELF_CONTEXT_CHARS,
  apply,
  bulkCost,
  bulkPlan,
  emptyLibrary,
  estimateCost,
  precedingChapters,
  summarizeContext,
  unfitForClaude,
  validate,
} from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  // Kolejne zdarzenia mają kolejne chwile: rozdział spoza konspektu staje na końcu według chwili założenia.
  return { id: `pc${n}`, at: new Date(Date.UTC(2026, 2, 2, 9, 0, n)).toISOString(), device: "Komputer", type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const BOOK = "Latarnia";
const book = (outline?: OutlineItem[]) => ev("shelf.set", { shelf: BOOK, kind: "book", ...(outline ? { outline } : {}) });
const chapter = (id: string, text: string, shelf = BOOK) => ev("work.created", { workId: id, revisionId: `${id}-1`, title: `Rozdział ${id}`, shelf, date: null, text, origin: "editor" });
const synopsis = (workId: string, text: string) => ev("work.updated", { workId, synopsis: text });
/** Tekst o podanej liczbie znaków, ze słowami: sama długość ma znaczenie. */
const chars = (count: number) => "mgła ".repeat(Math.ceil(count / 5)).slice(0, count - 1) + ".";
const forms = (lib: Library, id: string, budget?: number) => precedingChapters(lib, id, budget)?.pieces.map((piece) => `${piece.workId}:${piece.form}`);
const left = (lib: Library, id: string, budget?: number) => precedingChapters(lib, id, budget)?.omitted.map((gone) => gone.workId);

test("tłem rozdziału są rozdziały rękopisu stojące przed nim, w kolejności konspektu", () => {
  const lib = fold([
    book(),
    chapter("c", "Trzeci."),
    chapter("a", "Pierwszy."),
    chapter("b", "Drugi."),
    chapter("n", "Notatka o latarni."),
    chapter("x", "Odłożona scena."),
    chapter("t", "Wyrzucony."),
    ev("work.updated", { workId: "n", role: "note" }),
    ev("work.updated", { workId: "x", role: "cut" }),
    ev("work.trashed", { workId: "t" }),
    book([{ work: "a" }, { part: "Część druga", id: "p1" }, { work: "t" }, { work: "n" }, { work: "b" }, { work: "c" }]),
    // Rozdział, którego konspekt jeszcze nie zna, stoi na końcu.
    chapter("d", "Czwarty."),
  ]);
  const third = precedingChapters(lib, "c");
  assert.equal(third?.number, 3);
  assert.deepEqual(
    third?.pieces.map((piece) => [piece.workId, piece.number, piece.title, piece.form, piece.text]),
    [
      ["a", 1, "Rozdział a", "whole", "Pierwszy."],
      ["b", 2, "Rozdział b", "whole", "Drugi."],
    ],
  );
  assert.deepEqual(third?.omitted, []);
  assert.deepEqual(precedingChapters(lib, "a"), { number: 1, pieces: [], omitted: [] });
  assert.deepEqual(forms(lib, "d"), ["a:whole", "b:whole", "c:whole"]);
  assert.equal(precedingChapters(lib, "d")?.number, 4);
  assert.deepEqual(summarizeContext(precedingChapters(lib, "d") as NonNullable<ReturnType<typeof precedingChapters>>), { whole: 3, synopses: 0, omitted: 0 });
});

test("tekst, który nie jest dziś rozdziałem rękopisu książki, tła nie ma", () => {
  const lib = fold([
    book(),
    chapter("a", "Pierwszy."),
    chapter("n", "Notatka."),
    chapter("x", "Odłożony."),
    chapter("t", "Wyrzucony."),
    ev("work.updated", { workId: "n", role: "note" }),
    ev("work.updated", { workId: "x", role: "cut" }),
    ev("work.trashed", { workId: "t" }),
    ev("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    chapter("j", "Wpis.", "Dziennik"),
    chapter("f", "Luźny tekst.", "Teczka"),
  ]);
  for (const id of ["n", "x", "t", "j", "f", "nie-ma", "constructor", "__proto__"]) assert.equal(precedingChapters(lib, id), null, id);
  assert.notEqual(precedingChapters(lib, "a"), null);
});

test("pusty rozdział przed ocenianym nie idzie do Claude i nie jest pominięty; mając streszczenie, idzie streszczeniem", () => {
  const lib = fold([book(), chapter("a", "Pierwszy."), chapter("b", "  \n "), chapter("c", ""), chapter("d", "Czwarty."), synopsis("c", "  Latarnik wraca na wyspę.  ")]);
  const context = precedingChapters(lib, "d");
  assert.deepEqual(
    context?.pieces.map((piece) => [piece.workId, piece.number, piece.form, piece.text]),
    [
      ["a", 1, "whole", "Pierwszy."],
      ["c", 3, "synopsis", "Latarnik wraca na wyspę."],
    ],
  );
  assert.deepEqual(context?.omitted, []);
  assert.equal(context?.number, 4);
});

test("gdy wcześniejsze rozdziały się nie mieszczą, najbliższe idą w całości, dalsze streszczeniem, a bez streszczenia wypadają jawnie", () => {
  const lib = fold([book(), chapter("a", chars(100)), chapter("b", chars(100)), chapter("c", chars(100)), chapter("d", "Oceniany."), synopsis("a", "Latarnik przypływa na wyspę.")]);
  // Wszystko się mieści: streszczenie nie zastępuje całego tekstu.
  assert.deepEqual(forms(lib, "d", 300), ["a:whole", "b:whole", "c:whole"]);
  assert.deepEqual(forms(lib, "d"), ["a:whole", "b:whole", "c:whole"]);
  // Mieszczą się dwa: pierwszy idzie streszczeniem, które autor napisał.
  assert.deepEqual(forms(lib, "d", 250), ["a:synopsis", "b:whole", "c:whole"]);
  assert.equal(precedingChapters(lib, "d", 250)?.pieces[0]?.text, "Latarnik przypływa na wyspę.");
  assert.deepEqual(left(lib, "d", 250), []);
  // Mieści się jeden: drugi nie ma streszczenia, więc Claude go nie zobaczy i urządzenie o tym wie.
  assert.deepEqual(forms(lib, "d", 150), ["a:synopsis", "c:whole"]);
  assert.deepEqual(precedingChapters(lib, "d", 150)?.omitted, [{ workId: "b", number: 2, title: "Rozdział b" }]);
  assert.deepEqual(summarizeContext(precedingChapters(lib, "d", 150) as NonNullable<ReturnType<typeof precedingChapters>>), { whole: 1, synopses: 1, omitted: 1 });
  // Nie mieści się nawet najbliższy: zostają same streszczenia.
  assert.deepEqual(forms(lib, "d", 60), ["a:synopsis"]);
  assert.deepEqual(left(lib, "d", 60), ["b", "c"]);
  // Nic się nie mieści.
  assert.deepEqual(forms(lib, "d", 10), []);
  assert.deepEqual(left(lib, "d", 10), ["a", "b", "c"]);
});

test("pierwszy rozdział, który się nie mieści, kończy ciąg całych: krótszy sprzed niego nie wskakuje na jego miejsce", () => {
  const lib = fold([book(), chapter("a", chars(40)), chapter("b", chars(300)), chapter("c", chars(100)), chapter("d", "Oceniany.")]);
  // Zmieściłyby się „a” i „c”, ale tło to ostatnie rozdziały, nie wybór krótszych.
  assert.deepEqual(forms(lib, "d", 200), ["c:whole"]);
  assert.deepEqual(left(lib, "d", 200), ["a", "b"]);
});

test("same streszczenia ponad limit: ustępują najdawniejsze", () => {
  const lib = fold([
    book(),
    chapter("a", chars(500)),
    chapter("b", chars(500)),
    chapter("c", chars(500)),
    chapter("d", "Oceniany."),
    synopsis("a", chars(200)),
    synopsis("b", chars(100)),
    synopsis("c", chars(100)),
  ]);
  assert.deepEqual(forms(lib, "d", 250), ["b:synopsis", "c:synopsis"]);
  assert.deepEqual(left(lib, "d", 250), ["a"]);
  assert.deepEqual(forms(lib, "d", 400), ["a:synopsis", "b:synopsis", "c:synopsis"]);
});

test("granica między streszczeniami a całymi rozdziałami stoi w miejscu przez kilka kolejnych rozdziałów", () => {
  // Dwadzieścia rozdziałów po 30 znaków, limit 400: w całości mieści się trzynaście, krok granicy to 100 znaków.
  const ids = Array.from({ length: 20 }, (_, index) => `r${String(index).padStart(2, "0")}`);
  const lib = fold([book(), ...ids.map((id) => chapter(id, chars(30)))]);
  const wholeOf = (at: number) => precedingChapters(lib, ids[at] as string, 400)?.pieces.map((piece) => piece.number - 1);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
  // Dopóki wszystko się mieści, idzie wszystko.
  assert.deepEqual(wholeOf(13), range(0, 12));
  // Potem ciąg zaczyna się na granicy (rozdział 4: tekst przed nim przekroczył 100 znaków) i tylko rośnie.
  assert.deepEqual(wholeOf(14), range(4, 13));
  assert.deepEqual(wholeOf(15), range(4, 14));
  assert.deepEqual(wholeOf(16), range(4, 15));
  assert.deepEqual(wholeOf(17), range(4, 16));
  // Gdy i to przestaje się mieścić, granica przeskakuje do następnej (rozdział 7).
  assert.deepEqual(wholeOf(18), range(7, 17));
  assert.deepEqual(wholeOf(19), range(7, 18));
  assert.deepEqual(left(lib, ids[14] as string, 400), ids.slice(0, 4));
  // Każde tło mieści się w limicie, a między przeskokami następne zaczyna się od całego poprzedniego.
  for (let at = 1; at < ids.length; at += 1) {
    const now = precedingChapters(lib, ids[at] as string, 400);
    assert.ok((now?.pieces.reduce((sum, piece) => sum + piece.text.length, 0) ?? 0) <= 400, `rozdział ${at}`);
    assert.ok((now?.pieces.length ?? 0) > 0, `rozdział ${at} ma tło`);
  }
  for (const at of [2, 9, 13, 15, 16, 17, 19]) {
    const before = wholeOf(at - 1) ?? [];
    assert.deepEqual(wholeOf(at)?.slice(0, before.length), before, `rozdział ${at}`);
  }
});

test("ze streszczeniami granica zostawia początek książki w streszczeniach, a nie poza tłem", () => {
  const ids = Array.from({ length: 16 }, (_, index) => `s${String(index).padStart(2, "0")}`);
  const lib = fold([book(), ...ids.map((id) => chapter(id, chars(30))), ...ids.map((id) => synopsis(id, "Skrót."))]);
  const context = precedingChapters(lib, ids[15] as string, 400);
  // Streszczenia zajmują 6 znaków każde: w całości mieści się dwanaście ostatnich (od granicy na rozdziale 4 — jedenaście).
  assert.deepEqual(
    context?.pieces.map((piece) => piece.form),
    [...Array.from({ length: 4 }, () => "synopsis"), ...Array.from({ length: 11 }, () => "whole")],
  );
  assert.deepEqual(context?.omitted, []);
});

test("rozdział-olbrzym: granica nie zabiera z tła więcej niż połowy limitu", () => {
  const lib = fold([book(), chapter("a", chars(30)), chapter("b", chars(350)), chapter("c", chars(30)), chapter("d", "Oceniany.")]);
  // Granica wypada za olbrzymem, ale jej uszanowanie zostawiłoby Claude 30 znaków z 400 możliwych.
  assert.deepEqual(forms(lib, "d", 400), ["b:whole", "c:whole"]);
  assert.deepEqual(left(lib, "d", 400), ["a"]);
});

test("rozdział, którego nie warto wysyłać: pusty albo dłuższy, niż przyjmuje biblioteka", () => {
  assert.equal(unfitForClaude({ text: "" }), "empty");
  assert.equal(unfitForClaude({ text: " \n\t " }), "empty");
  assert.equal(unfitForClaude({ text: "Jest." }), null);
  assert.equal(unfitForClaude({ text: "a".repeat(MAX_TEXT) }), null);
  assert.equal(unfitForClaude({ text: "a".repeat(MAX_TEXT + 1) }), "long");
  // Długi ciąg samych odstępów nie może zawiesić sprawdzenia.
  const started = cpuNow();
  assert.equal(unfitForClaude({ text: " ".repeat(MAX_TEXT) }), "empty");
  assert.ok(cpuNow() - started < 1000);
});

test("plan korekty: wybrane rozdziały w kolejności książki, każdy osobnym wywołaniem bez tła", () => {
  const lib = fold([
    book(),
    chapter("a", chars(1000)),
    chapter("b", chars(2000)),
    chapter("c", chars(3000)),
    chapter("e", ""),
    chapter("n", chars(500)),
    chapter("t", chars(500)),
    ev("work.updated", { workId: "n", role: "note" }),
    ev("work.trashed", { workId: "t" }),
    chapter("f", chars(500), "Teczka"),
  ]);
  const plan = bulkPlan(lib, BOOK, "proofread", ["c", "a", "e", "n", "t", "f", "nie-ma"]);
  assert.deepEqual(
    plan.chapters.map((entry) => [entry.work.id, entry.number, entry.context]),
    [
      ["a", 1, null],
      ["c", 3, null],
    ],
  );
  assert.equal(plan.chars, 4000);
  assert.equal(plan.context, null);
  // Polecenia (3000 znaków z zapasem), tytuł i treść; nic ze znacznikiem pamięci podręcznej.
  assert.deepEqual(plan.calls, [
    { plain: 3000 + "Rozdział a".length + 1000, marked: 0, repeated: 0 },
    { plain: 3000 + "Rozdział c".length + 3000, marked: 0, repeated: 0 },
  ]);
  assert.deepEqual(bulkCost(plan, "claude-opus-5-6", "high"), estimateCost("claude-opus-5-6", "high", plan.calls));
  assert.deepEqual(bulkPlan(lib, BOOK, "proofread", []).chapters, []);
  assert.deepEqual(bulkPlan(lib, "Teczka", "proofread", ["f"]).chapters, []);
  assert.deepEqual(bulkPlan(lib, "Nie ma takiej", "coherence", ["a"]).calls, []);
  assert.deepEqual(BULK_KIND, { proofread: "korekta", coherence: "spójność" });
});

test("plan spójności: tło wspólne z poprzednim wywołaniem liczy się jako już zapisane, nowe jako zapis", () => {
  const lib = fold([book(), chapter("a", chars(1000)), chapter("b", chars(2000)), chapter("c", chars(3000)), chapter("d", chars(4000))]);
  const piece = (id: string, length: number) => length + `Rozdział ${id}`.length + 60;
  const own = (id: string, length: number) => 3000 + `Rozdział ${id}`.length + length;
  const all = bulkPlan(lib, BOOK, "coherence", ["d", "c", "b", "a"]);
  assert.deepEqual(
    all.chapters.map((entry) => [entry.work.id, entry.number, entry.context?.pieces.map((part) => part.workId)]),
    [
      ["a", 1, []],
      ["b", 2, ["a"]],
      ["c", 3, ["a", "b"]],
      ["d", 4, ["a", "b", "c"]],
    ],
  );
  assert.deepEqual(all.calls, [
    { plain: own("a", 1000), marked: 0, repeated: 0 },
    { plain: own("b", 2000), marked: piece("a", 1000), repeated: 0 },
    { plain: own("c", 3000), marked: piece("b", 2000), repeated: piece("a", 1000) },
    { plain: own("d", 4000), marked: piece("c", 3000), repeated: piece("a", 1000) + piece("b", 2000) },
  ]);
  assert.deepEqual(all.context, { synopses: [], omitted: [] });
  assert.equal(all.chars, 10_000);
  // Jeden rozdział z końca książki: całe tło jest nowe.
  const one = bulkPlan(lib, BOOK, "coherence", ["d"]);
  assert.deepEqual(one.calls, [{ plain: own("d", 4000), marked: piece("a", 1000) + piece("b", 2000) + piece("c", 3000), repeated: 0 }]);
  // Wybór z przerwą: drugie wywołanie czyta to, co zapisało pierwsze, i dopisuje resztę.
  const two = bulkPlan(lib, BOOK, "coherence", ["b", "d"]);
  assert.deepEqual(two.calls, [
    { plain: own("b", 2000), marked: piece("a", 1000), repeated: 0 },
    { plain: own("d", 4000), marked: piece("b", 2000) + piece("c", 3000), repeated: piece("a", 1000) },
  ]);
  // Tło droższe od samego rozdziału: szacunek spójności jest wyższy od korekty tych samych rozdziałów.
  const proof = bulkPlan(lib, BOOK, "proofread", ["a", "b", "c", "d"]);
  assert.ok(bulkCost(all, "claude-opus-5-6", "high").low > bulkCost(proof, "claude-opus-5-6", "high").low);
  assert.ok(bulkCost(all, "claude-opus-5-6", "high").high > bulkCost(proof, "claude-opus-5-6", "high").high);
});

test("plan spójności długiej książki mówi, które rozdziały pójdą tylko streszczeniem, a których Claude nie zobaczy", () => {
  // Pięć rozdziałów po 150 000 znaków przy limicie tła 400 000: przed czwartym i piątym nie mieszczą się wszystkie.
  assert.equal(SHELF_CONTEXT_CHARS, 400_000);
  const lib = fold([
    book(),
    chapter("a", chars(150_000)),
    chapter("b", chars(150_000)),
    chapter("c", chars(150_000)),
    chapter("d", chars(150_000)),
    chapter("e", chars(150_000)),
    chapter("p", ""),
    synopsis("a", "Latarnik przypływa na wyspę."),
    synopsis("p", "Zaplanowany, jeszcze nienapisany."),
    book([{ work: "p" }, { work: "a" }, { work: "b" }, { work: "c" }, { work: "d" }, { work: "e" }]),
  ]);
  const plan = bulkPlan(lib, BOOK, "coherence", ["a", "b", "c", "d", "e"]);
  assert.deepEqual(
    plan.chapters.map((entry) => entry.context?.pieces.map((part) => `${part.workId}:${part.form}`)),
    [
      ["p:synopsis"],
      ["p:synopsis", "a:whole"],
      ["p:synopsis", "a:whole", "b:whole"],
      ["p:synopsis", "a:synopsis", "b:whole", "c:whole"],
      ["p:synopsis", "a:synopsis", "c:whole", "d:whole"],
    ],
  );
  // Zaplanowany rozdział ma samo streszczenie, więc niczego nie traci i na liście skróconych go nie ma.
  assert.deepEqual(plan.context, {
    synopses: [{ workId: "a", number: 2, title: "Rozdział a" }],
    omitted: [{ workId: "b", number: 3, title: "Rozdział b" }],
  });
  // Wspólny początek tła kończy się tam, gdzie rozdział zmienił postać.
  const frame = (title: string) => title.length + 60;
  const planned = "Zaplanowany, jeszcze nienapisany.".length + frame("Rozdział p");
  const short = "Latarnik przypływa na wyspę.".length + frame("Rozdział a");
  const whole = 150_000 + frame("Rozdział a");
  assert.deepEqual(
    plan.calls.map((call) => [call.marked, call.repeated]),
    [
      [planned, 0],
      [whole, planned],
      [whole, planned + whole],
      [short + 2 * whole, planned],
      // Drugi rozdział wypadł z tła, więc trzeci stoi już po czym innym: od tego miejsca tło jest nowe.
      [2 * whole, planned + short],
    ],
  );
});

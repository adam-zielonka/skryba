import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, MAX_CHAPTER_GOAL, apply, chapterGoalError, chapterGoalOf, chapterGoalState, chapterGoals, emptyLibrary, isBlankWork, manuscript, shelfView, validate } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], device = "Komputer"): AnyDraftEvent {
  return { id: `cg${++n}`, at: `2026-03-02T09:00:${String(n % 60).padStart(2, "0")}.000Z`, device, type, payload } as AnyDraftEvent;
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
const book = () => ev("shelf.set", { shelf: BOOK, kind: "book" });
const chapter = (id: string, text = "", shelf = BOOK) => ev("work.created", { workId: id, revisionId: `${id}-1`, title: `Rozdział ${id}`, shelf, date: null, text, origin: "editor" });
const aim = (workId: string, goal: number | null, extra: object = {}) => ev("work.updated", { workId, goal, ...extra });
const words = (count: number) => Array.from({ length: count }, () => "fala").join(" ");
const work = (lib: Library, id: string) => lib.works[id] as NonNullable<Library["works"][string]>;

test("cel rozdziału zapisuje się przez szczegóły tekstu, zostaje przy innych zmianach i daje się znieść", () => {
  let lib = fold([book(), chapter("a", words(5)), aim("a", 3000)]);
  assert.equal(lib.works.a?.goal, 3000);
  // Inne urządzenie zmienia tytuł, nie wiedząc o celu: cel zostaje.
  lib = fold([ev("work.updated", { workId: "a", title: "Mgła" }, "Telefon")], lib);
  assert.equal(lib.works.a?.goal, 3000);
  assert.equal(lib.works.a?.title, "Mgła");
  // Cel nie zmienia treści ani historii.
  assert.equal(lib.works.a?.text, words(5));
  assert.equal(lib.works.a?.revisionCount, 1);
  lib = fold([aim("a", 4500)], lib);
  assert.equal(lib.works.a?.goal, 4500);
  lib = fold([aim("a", null)], lib);
  assert.equal(lib.works.a?.goal, undefined);
  assert.equal("goal" in work(lib, "a") && work(lib, "a").goal !== undefined, false);
});

test("cel i limit to dwa osobne pola: tekst może mieć oba i zmiana jednego nie rusza drugiego", () => {
  let lib = fold([book(), chapter("a"), ev("work.updated", { workId: "a", goal: 3000, limit: { count: 20, unit: "pages" } })]);
  assert.equal(lib.works.a?.goal, 3000);
  assert.deepEqual(lib.works.a?.limit, { count: 20, unit: "pages" });
  lib = fold([ev("work.updated", { workId: "a", limit: null })], lib);
  assert.equal(lib.works.a?.goal, 3000);
  assert.equal(lib.works.a?.limit, undefined);
  lib = fold([ev("work.updated", { workId: "a", limit: { count: 4000, unit: "words" } }), aim("a", null)], lib);
  assert.equal(lib.works.a?.goal, undefined);
  assert.deepEqual(lib.works.a?.limit, { count: 4000, unit: "words" });
});

test("zły cel jest odrzucany z powodem: zero, ułamek, napis i liczba ponad miarę", () => {
  const lib = fold([book(), chapter("a")]);
  const refused = (goal: unknown) => validate(lib, aim("a", goal as number), true);
  const reason = "Cel rozdziału to liczba słów od 1 do 1\u00a0000\u00a0000.";
  for (const bad of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_CHAPTER_GOAL + 1, 999_999_999_999, "3000", { words: 3000 }, [], true]) {
    assert.equal(refused(bad), reason, JSON.stringify(bad) ?? String(bad));
  }
  assert.equal(refused(1), null);
  assert.equal(refused(MAX_CHAPTER_GOAL), null);
  assert.equal(MAX_CHAPTER_GOAL, 1_000_000);
  // Zniesienie celu, którego nie ma, jest w porządku; zdarzenie bez celu przechodzi jak dotąd.
  assert.equal(refused(null), null);
  assert.equal(validate(lib, ev("work.updated", { workId: "a", synopsis: "O latarni." }), true), null);
  // Zły limit dalej zatrzymuje zdarzenie, także gdy obok stoi dobry cel, i odwrotnie.
  assert.equal(validate(lib, ev("work.updated", { workId: "a", goal: 3000, limit: { count: 0, unit: "words" } }), true), "Limit tekstu to liczba większa od zera.");
  assert.equal(validate(lib, ev("work.updated", { workId: "a", goal: 0, limit: { count: 10, unit: "words" } }), true), reason);
  assert.equal(chapterGoalError(undefined), reason);
});

test("stan wobec celu: ile brakuje, kiedy cel jest osiągnięty, a sto procent dopiero na mecie", () => {
  assert.deepEqual(chapterGoalState(3000, 1240), { words: 1240, goal: 3000, left: 1760, reached: false, percent: 41 });
  assert.deepEqual(chapterGoalState(3000, 0), { words: 0, goal: 3000, left: 3000, reached: false, percent: 0 });
  // Jedno słowo przed metą to jeszcze nie sto procent.
  assert.deepEqual(chapterGoalState(3000, 2999), { words: 2999, goal: 3000, left: 1, reached: false, percent: 99 });
  assert.deepEqual(chapterGoalState(3000, 3000), { words: 3000, goal: 3000, left: 0, reached: true, percent: 100 });
  // Cel jest metą, nie sufitem: tekst dłuższy niczego nie przekracza.
  assert.deepEqual(chapterGoalState(3000, 4120), { words: 4120, goal: 3000, left: 0, reached: true, percent: 100 });
  assert.deepEqual(chapterGoalState(MAX_CHAPTER_GOAL, 1), { words: 1, goal: 1_000_000, left: 999_999, reached: false, percent: 0 });
});

test("pusty rozdział z celem nie jest pustą kartką do sprzątnięcia", () => {
  let lib = fold([book(), ev("work.created", { workId: "a", revisionId: "a-1", title: "", shelf: BOOK, date: null, text: "", origin: "editor" })]);
  assert.equal(isBlankWork(work(lib, "a")), true);
  lib = fold([aim("a", 2500)], lib);
  assert.equal(isBlankWork(work(lib, "a")), false);
  lib = fold([ev("work.trashed", { workId: "a", ifBlank: true }, "Telefon")], lib);
  assert.equal(lib.works.a?.trashed, false);
  lib = fold([aim("a", null), ev("work.trashed", { workId: "a", ifBlank: true }, "Telefon")], lib);
  assert.equal(lib.works.a?.trashed, true);
});

test("cel liczy się tylko w rękopisie książki, a poza nim czeka zapisany i wraca razem z tekstem", () => {
  let lib = fold([book(), ev("shelf.set", { shelf: "Szkice", kind: "collection" }), ev("shelf.set", { shelf: "Codziennik", kind: "journal" }), chapter("a", words(40)), aim("a", 3000)]);
  const shown = (current: Library) => chapterGoalOf(work(current, "a"), shelfView(current, work(current, "a").shelf)?.kind);
  assert.equal(shown(lib), 3000);

  for (const role of ["note", "cut"] as const) {
    lib = fold([ev("work.updated", { workId: "a", role })], lib);
    assert.equal(shown(lib), undefined, role);
    assert.equal(lib.works.a?.goal, 3000, `${role}: wartość zostaje`);
    lib = fold([ev("work.updated", { workId: "a", role: "manuscript" })], lib);
    assert.equal(shown(lib), 3000, `${role}: powrót do rękopisu`);
  }
  for (const shelf of ["Szkice", "Codziennik"]) {
    lib = fold([ev("work.updated", { workId: "a", shelf, role: "manuscript" })], lib);
    assert.equal(shown(lib), undefined, shelf);
    assert.equal(lib.works.a?.goal, 3000, `${shelf}: wartość zostaje`);
    lib = fold([ev("work.updated", { workId: "a", shelf: BOOK, role: "manuscript" })], lib);
    assert.equal(shown(lib), 3000, `${shelf}: powrót do książki`);
  }
  lib = fold([ev("work.trashed", { workId: "a" })], lib);
  assert.equal(shown(lib), undefined);
  assert.equal(lib.works.a?.goal, 3000);
  lib = fold([ev("work.untrashed", { workId: "a" })], lib);
  assert.equal(shown(lib), 3000);
  // Tekst bez zbioru i zbiór, którego rodzaju nie znamy, celu nie pokazują.
  assert.equal(chapterGoalOf(work(lib, "a"), undefined), undefined);
});

test("cele rozdziałów razem: suma, rozdziały bez celu i te, które swój osiągnęły", () => {
  let lib = fold([book(), chapter("a", words(120)), chapter("b", words(30)), chapter("c"), chapter("d", words(10)), aim("a", 100), aim("b", 400), aim("c", 250)]);
  assert.deepEqual(chapterGoals(manuscript(lib, BOOK).chapters), { chapters: 4, set: 3, unset: 1, words: 750, reached: 1 });
  // Notatka i tekst odłożony nie są rozdziałami: ich zapisany cel nie wchodzi do sumy.
  lib = fold([ev("work.updated", { workId: "b", role: "note" }), ev("work.updated", { workId: "c", role: "cut" })], lib);
  assert.deepEqual(chapterGoals(manuscript(lib, BOOK).chapters), { chapters: 2, set: 1, unset: 1, words: 100, reached: 1 });
  lib = fold([ev("work.trashed", { workId: "a" })], lib);
  assert.deepEqual(chapterGoals(manuscript(lib, BOOK).chapters), { chapters: 1, set: 0, unset: 1, words: 0, reached: 0 });
  assert.deepEqual(chapterGoals([]), { chapters: 0, set: 0, unset: 0, words: 0, reached: 0 });
});

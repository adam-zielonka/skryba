import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, apply, emptyLibrary, replay } from "../src/index.ts";

let counter = 0;
const at = (minute: number) => new Date(Date.UTC(2026, 2, 1, 8) + minute * 60_000).toISOString();
const event = (type: string, payload: object, device = "komputer"): AnyDraftEvent => {
  counter += 1;
  return { id: `z-${counter}`, at: at(counter * 7), device, type, payload } as AnyDraftEvent;
};
const sha = "a".repeat(64);
const cover = { sha, mime: "image/jpeg", name: "okladka.jpg", size: 10, width: 600, height: 900 };

/** Dziennik, w którym pada każdy rodzaj zdarzenia, a te same teksty, zbiory i godziny śladu wracają po kilka razy. */
function journal(): AnyDraftEvent[] {
  return [
    event("shelf.set", { shelf: "Powieść", kind: "book", author: "Jan Wymyślony", dedication: "Dla nikogo.", cover }),
    event("shelf.set", { shelf: "Dziennik", kind: "journal", templates: [{ id: "s1", name: " Poranek ", text: "Spałem: " }], questions: [{ id: "p1", text: "Co  dziś\nwidziałem?" }] }),
    event("work.created", { workId: "r1", revisionId: "r1-1", title: "Pierwszy", shelf: "Powieść", date: null, text: "Lena weszła do kantoru.", origin: "editor", status: "draft" }),
    event("work.created", { workId: "r2", revisionId: "r2-1", title: "Drugi", shelf: "Powieść", date: null, text: "Witold liczył wtorki.", origin: "import", place: " Kantor " }),
    event("work.created", { workId: "k1", revisionId: "k1-1", title: "Lena", shelf: "Powieść", date: null, text: "", origin: "editor", role: "note", card: "character", aliases: ["Lenka", " Lenka ", "Helena"] }),
    event("work.created", { workId: "d1", revisionId: "d1-1", title: "", shelf: "Dziennik", date: "2026-03-01", text: "Spałem: ", origin: "editor", prefilled: true, time: "07:10" }, "telefon"),
    event("work.created", { workId: "ai1", revisionId: "ai1-1", title: "Odpowiedź", shelf: "Powieść", date: null, text: "Słowa modelu, nie autora.", origin: "ai", role: "note", source: "odpowiedź Claude" }),
    event("work.revised", { workId: "r1", revisionId: "r1-2", baseRevisionId: "r1-1", text: "Lena weszła do kantoru i policzyła ciszę.", origin: "editor", seconds: 90 }),
    event("work.revised", { workId: "r1", revisionId: "r1-3", baseRevisionId: "r1-2", text: "Lena weszła.", origin: "editor", seconds: 30 }),
    event("work.revised", { workId: "d1", revisionId: "d1-2", baseRevisionId: "d1-1", text: "Spałem: dobrze, do siódmej.", origin: "editor" }, "telefon"),
    event("work.revised", { workId: "nie-ma", revisionId: "x-1", baseRevisionId: null, text: "Tekstu o tym identyfikatorze nie ma.", origin: "editor" }),
    event("work.updated", { workId: "r1", title: "Pierwszy rozdział", tags: ["morze", "kantor"], synopsis: "Lena wchodzi.", limit: { count: 1800, unit: "chars" }, goal: 3000 }),
    event("work.updated", { workId: "r2", status: null, place: null, role: "cut", time: "21:15" }),
    event("work.updated", { workId: "k1", card: "place", aliases: [] }),
    event("work.diverged", { workId: "r2", revisionId: "r2-1", otherRevisionId: "r2-0" }),
    event("work.conflict-resolved", { workId: "r2" }),
    event("revision.labeled", { workId: "r1", revisionId: "r1-2", label: "pierwsza pełna" }),
    event("shelf.set", { shelf: "Powieść", outline: [{ work: "r1" }, { part: "Część druga", id: "c2" }, { work: "r2" }], timeline: [{ work: "r2", when: "zima" }, { work: "r1" }], goal: { words: 60_000, deadline: "2027-01-01" }, dedication: "   ", color: "teal" }),
    event("snapshot.taken", { snapshotId: "m1", shelf: "Powieść", name: " Przed redakcją ", items: [{ work: "r1", revision: "r1-3", title: "Pierwszy rozdział", words: 2, digest: "x1" }, { part: "Część druga", id: "c2" }], author: "Jan Wymyślony", motto: "Motto.", cover }),
    event("snapshot.updated", { snapshotId: "m1", name: "Przed redakcją, wersja pierwsza" }),
    event("snapshot.updated", { snapshotId: "m1", removed: true }),
    event("snapshot.updated", { snapshotId: "m1", removed: false }),
    event("work.trashed", { workId: "k1", ifBlank: true }),
    event("work.trashed", { workId: "r2" }),
    event("work.untrashed", { workId: "r2" }),
    event("capture.added", { captureId: "z1", kind: "text", text: "Zapisek z drogi.", blobs: [] }, "telefon"),
    event("capture.added", { captureId: "z2", kind: "photo", text: "", blobs: [{ sha, mime: "image/jpeg", name: "kartka.jpg", size: 2048 }], split: true, recorded: { date: "2026-02-27", time: null } }, "telefon"),
    event("capture.processing", { captureId: "z2" }, "serwer"),
    event("capture.text-set", { captureId: "z2", text: "Dopisek autora.", seen: "" }, "telefon"),
    event("capture.transcribed", { captureId: "z2", text: "Przepisana kartka.", engine: "claude" }, "serwer"),
    event("capture.added", { captureId: "z3", kind: "text", text: "Drugi wpis z serii.", blobs: [], from: "z2" }, "serwer"),
    event("capture.suggested", { captureId: "z2", shelf: "Dziennik", title: "Kartka", date: "2026-02-27", time: null, reason: "Data na kartce." }, "serwer"),
    event("capture.failed", { captureId: "z1", error: "Nie tym razem." }, "serwer"),
    event("capture.filed", { captureId: "z2", workId: "d1" }, "telefon"),
    event("capture.discarded", { captureId: "z3" }),
    event("capture.restored", { captureId: "z3" }),
    event("prefs.set", { dailyGoal: 500, weeklyGoal: 3000, freeDays: [6, 5], aiBudget: 12.345, authorNote: "  Piszę   prozą. " }),
    event("prefs.set", { dailyGoal: null, monthlyGoal: 12_000, freeDays: [], ai: null }),
    event("ai.used", { kind: "proofread", model: "claude-opus-5-5", inputTokens: 900, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 300, costUsd: 0.04 }, "serwer"),
    event("ai.used", { kind: "proofread", model: "claude-opus-5-5", inputTokens: 500, outputTokens: 80, cacheReadTokens: 300, cacheWriteTokens: 0, costUsd: 0, worthUsd: 0.02 }, "serwer"),
    event("shelf.renamed", { from: "Powieść", to: "Kantor" }),
    event("work.revised", { workId: "r2", revisionId: "r2-2", baseRevisionId: "r2-1", text: "Witold liczył wtorki i środy.", origin: "move", note: "Dołączono tekst" }),
    event("work.created", { workId: "t1", revisionId: "t1-1", title: "Szkic", shelf: "Teczka", date: null, text: "Luźna kartka.", origin: "capture" }),
    event("shelf.set", { shelf: "Teczka", kind: "collection" }),
    event("shelf.set", { shelf: "Teczka", tabs: [{ id: "zu", name: " Urodzinowe  życzenia " }, { id: "zs", name: "Święta" }] }),
    event("work.created", { workId: "t2", revisionId: "t2-1", title: "Sto lat", shelf: "Teczka", date: null, text: "Sto lat i jeden dzień.", origin: "editor", tab: "zu" }),
    event("work.updated", { workId: "t1", tab: "zs" }),
    event("work.updated", { workId: "t2", tab: null }),
    event("work.updated", { workId: "t1", shelf: "Dziennik", date: "2026-03-02" }),
    event("shelf.removed", { shelf: "Teczka" }),
    // Dawny dziennik, sprzed sprawdzania identyfikatorów, mógł przyjąć nazwę, którą dziedziczy każdy obiekt.
    event("work.created", { workId: "__proto__", revisionId: "p-1", title: "Dziwny", shelf: "Dziennik", date: null, text: "Jeden.", origin: "editor" }),
    event("work.created", { workId: "constructor", revisionId: "c-1", title: "Dziwny", shelf: "__proto__", date: null, text: "Dwa.", origin: "editor" }),
    event("work.revised", { workId: "__proto__", revisionId: "p-2", baseRevisionId: "p-1", text: "Jeden, dwa.", origin: "editor" }),
    event("shelf.set", { shelf: "__proto__", kind: "collection" }),
    event("zdarzenie.z-przyszlosci", { cokolwiek: true }),
  ];
}

/** To, co `replay` ma zastąpić: każde zdarzenie osobno, a to, którego nie da się złożyć, niczego nie zmienia. */
function oneByOne(lib: Library, events: readonly AnyDraftEvent[]): { library: Library; failed: string[] } {
  const failed: string[] = [];
  let library = lib;
  for (const item of events) {
    try {
      library = apply(library, item);
    } catch {
      failed.push(item.id);
    }
  }
  return { library, failed };
}

function atOnce(lib: Library, events: readonly AnyDraftEvent[]): { library: Library; failed: string[] } {
  const failed: string[] = [];
  const library = replay(lib, events, (item) => failed.push(item.id));
  return { library, failed };
}

/** Kolejność kluczy też się liczy (listy w aplikacji idą po rekordach), więc porównanie jest po zapisie, nie po kształcie. */
const written = (lib: Library) => JSON.stringify(lib);
/** Rekord z wpisem `__proto__` ma go jako zwykły wpis: `JSON.stringify` by go pominął. */
const keys = (lib: Library) => [Object.keys(lib.works), Object.keys(lib.shelves), Object.getOwnPropertyNames(lib.works), Object.getPrototypeOf(lib.works) === Object.prototype];

/** Wartości złego rodzaju, które pole zdarzenia mogło nieść w dzienniku sprzed dzisiejszego `validate`. */
const WRONG: unknown[] = [null, 7, "", "x", true, [], {}, [null], [7], { length: 3 }];

/** To samo zdarzenie z jednym polem zepsutym, po kolei każdym: większość takich `apply` składa byle jak, część rzuca błąd. */
function* spoiled(item: AnyDraftEvent): Generator<AnyDraftEvent> {
  for (const value of WRONG) {
    yield { ...item, id: `${item.id}-chwila`, at: value } as AnyDraftEvent;
    yield { ...item, id: `${item.id}-urzadzenie`, device: value } as AnyDraftEvent;
    yield { ...item, id: `${item.id}-tresc`, payload: value } as AnyDraftEvent;
    for (const field of Object.keys(item.payload)) {
      yield { ...item, id: `${item.id}-${field}`, payload: { ...item.payload, [field]: value } } as AnyDraftEvent;
    }
  }
  for (const field of Object.keys(item.payload)) {
    const { [field]: _gone, ...rest } = item.payload as Record<string, unknown>;
    yield { ...item, id: `${item.id}-bez-${field}`, payload: rest } as AnyDraftEvent;
  }
}

test("odtworzenie dziennika naraz daje to samo co zdarzenie po zdarzeniu, z tą samą kolejnością wpisów", () => {
  const events = journal();
  const expected = oneByOne(emptyLibrary(), events);
  const got = atOnce(emptyLibrary(), events);
  assert.deepEqual(got.failed, expected.failed);
  assert.equal(written(got.library), written(expected.library));
  assert.deepEqual(keys(got.library), keys(expected.library));
  // Dziwny identyfikator jest zwykłym wpisem rekordu, a rekord dalej zwykłym obiektem.
  assert.equal(Object.hasOwn(got.library.works, "__proto__"), true);
  assert.equal(got.library.works.r1?.text, "Lena weszła.");
});

test("odtworzenie od stanu, który już jest: przekazany stan zostaje nietknięty, a teksty bez zmian tymi samymi obiektami", () => {
  const events = journal();
  const half = Math.floor(events.length / 2);
  const before = oneByOne(emptyLibrary(), events.slice(0, half)).library;
  const copy = written(before);
  const expected = oneByOne(before, events.slice(half)).library;
  const got = replay(before, events.slice(half));
  assert.equal(written(before), copy);
  assert.equal(written(got), written(expected));
  // Tekst, którego druga połowa nie ruszyła, jest tym samym obiektem co przed nią; zmieniony jest nowym.
  assert.equal(got.works.d1, before.works.d1);
  assert.notEqual(got.works.r2, before.works.r2);
  // Po odtworzeniu stan jest zwykłym stanem: następne zdarzenie daje nowy rekord, a tego nie zmienia.
  const later = apply(got, event("work.updated", { workId: "r1", title: "Inny tytuł" }));
  assert.notEqual(later.works, got.works);
  assert.equal(written(got), written(expected));
});

test("zdarzenie, którego nie da się złożyć, nie zostawia po sobie niczego, także w środku odtwarzanej partii", () => {
  const events = journal();
  let thrown = 0;
  let tried = 0;
  events.forEach((item, index) => {
    for (const bad of spoiled(item)) {
      // Zepsute zdarzenie staje tuż za dobrym i tuż przed nim: w obu miejscach rekordy są już „świeże”.
      for (const stream of [[...events.slice(0, index + 1), bad, ...events.slice(index + 1)], [...events.slice(0, index), bad, ...events.slice(index)]]) {
        const expected = oneByOne(emptyLibrary(), stream);
        const got = atOnce(emptyLibrary(), stream);
        tried += 1;
        thrown += expected.failed.length;
        assert.deepEqual(got.failed, expected.failed, bad.id);
        assert.equal(written(got.library), written(expected.library), bad.id);
        assert.deepEqual(keys(got.library), keys(expected.library), bad.id);
      }
    }
  });
  // Miara ma sens tylko wtedy, gdy część zepsutych zdarzeń naprawdę rzuca błąd.
  assert.ok(tried > 3000, `prób: ${tried}`);
  assert.ok(thrown > 200, `błędów: ${thrown}`);
});

test("bez odbiorcy błędów odtwarzanie kończy się błędem i daje się zacząć od nowa", () => {
  const events = journal();
  const bad = { ...events[2], id: "zle", at: 7 } as unknown as AnyDraftEvent;
  assert.throws(() => replay(emptyLibrary(), [events[0] as AnyDraftEvent, bad]));
  // Poprzednia, przerwana partia nie zostawiła niczego włączonego.
  const again = replay(emptyLibrary(), events);
  assert.equal(written(again), written(oneByOne(emptyLibrary(), events).library));
  const single = apply(again, event("work.updated", { workId: "r1", title: "Po wszystkim" }));
  assert.notEqual(single.works, again.works);
});

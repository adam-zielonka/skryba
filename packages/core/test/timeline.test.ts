import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  MAX_TIMELINE,
  MAX_WHEN,
  type ManuscriptItem,
  type TimelineItem,
  type Work,
  apply,
  cleanTimeline,
  cleanWhen,
  emptyLibrary,
  entryOf,
  manuscript,
  onTimeline,
  outlineOf,
  timelineOf,
  timelineView,
  validate,
  withPlaced,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-21T10:00:00.000Z"): AnyDraftEvent {
  return { id: `t${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Zdarzenie o dowolnym kształcie: tak, jak mogłoby przyjść z zepsutej albo cudzej przeglądarki. */
function raw(type: string, payload: unknown): AnyDraftEvent {
  return { id: `t${++n}`, at: "2026-12-21T10:00:00.000Z", device: "test", type, payload } as unknown as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const BOOK = "Kantor";
let minute = 0;
/** Rozdziały powstają w kolejnych minutach, więc bez konspektu stoją w kolejności dopisywania. */
const stamp = () => {
  const at = new Date(Date.UTC(2026, 11, 21, 10, 0, 0) + minute++ * 60_000);
  return at.toISOString();
};
const chapter = (id: string, extra: object = {}, shelf = BOOK) => ev("work.created", { workId: id, revisionId: `${id}-r1`, title: `Rozdział ${id}`, shelf, date: null, text: `Treść ${id}.`, origin: "editor", ...extra }, stamp());
/** Książka z rozdziałami r1…rN w tej kolejności opowiadania. */
function bookOf(count: number, extra: AnyDraftEvent[] = []): Library {
  return fold([ev("shelf.set", { shelf: BOOK, kind: "book" }), ...Array.from({ length: count }, (_, index) => chapter(`r${index + 1}`)), ...extra]);
}
const axis = (...ids: string[]): TimelineItem[] => ids.map((work) => ({ work }));
const setAxis = (timeline: TimelineItem[]) => ev("shelf.set", { shelf: BOOK, timeline });
const view = (lib: Library) => timelineView(manuscript(lib, BOOK), entryOf(lib.shelves, BOOK)?.timeline);
const placed = (lib: Library) => view(lib).placed.map((row) => row.work.id);
const unplaced = (lib: Library) => view(lib).unplaced.map((row) => row.work.id);
const told = (lib: Library) => Object.fromEntries(view(lib).placed.filter((row) => row.told !== "inline").map((row) => [row.work.id, row.told]));
const stored = (lib: Library) => entryOf(lib.shelves, BOOK)?.timeline;

test("oś czasu: dziennik przyjmuje listę rozdziałów z „kiedy” i odrzuca tylko to, co samo jest złe", () => {
  const lib = bookOf(2);
  assert.equal(validate(lib, setAxis([{ work: "r2", when: "wiosna 1984" }, { work: "r1" }]), true), null);
  // Rozdział, którego biblioteka nie zna, nie jest błędem zdarzenia: mógł trafić do kosza na innym urządzeniu.
  assert.equal(validate(lib, setAxis(axis("nie-ma-takiego")), true), null);
  assert.equal(validate(lib, setAxis([]), true), null);
  assert.equal(validate(lib, setAxis([{ work: "r1", when: "x".repeat(MAX_WHEN) }]), true), null);
  for (const bad of [
    "r1",
    { work: "r1" },
    [null],
    ["r1"],
    [{}],
    [{ work: "" }],
    [{ work: 7 }],
    [{ work: "constructor" }],
    [{ work: "__proto__" }],
    [{ work: "x".repeat(201) }],
    [{ work: "r1", when: 1984 }],
    [{ work: "r1", when: null }],
    [{ work: "r1", when: "x".repeat(MAX_WHEN + 1) }],
    Array.from({ length: MAX_TIMELINE + 1 }, (_, index) => ({ work: `w${index}` })),
  ]) {
    assert.equal(validate(lib, raw("shelf.set", { shelf: BOOK, timeline: bad }), true), "Zła oś czasu.", JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(validate(lib, setAxis(Array.from({ length: MAX_TIMELINE }, (_, index) => ({ work: `w${index}` }))), true), null);
});

test("oś czasu: przy zbiorze zostaje bez powtórzeń i pustych „kiedy”, a pusta lista ją zdejmuje", () => {
  let lib = bookOf(3, [setAxis([{ work: "r3", when: "  zima   1981 \n rano " }, { work: "r1", when: "   " }, { work: "r3", when: "drugi raz" }, { work: "r2" }])]);
  assert.deepEqual(stored(lib), [{ work: "r3", when: "zima 1981 rano" }, { work: "r1" }, { work: "r2" }]);
  // Ustawienie zbioru, które o osi nie mówi, zostawia ją w spokoju.
  lib = fold([ev("shelf.set", { shelf: BOOK, description: "Opowieść o kantorze." })], lib);
  assert.equal(stored(lib)?.length, 3);
  lib = fold([setAxis([])], lib);
  assert.equal(stored(lib), undefined);
  assert.equal(Object.hasOwn(entryOf(lib.shelves, BOOK) ?? {}, "timeline"), false);
  assert.deepEqual(placed(lib), []);
  assert.deepEqual(unplaced(lib), ["r1", "r2", "r3"]);
});

test("oś czasu: „kiedy” to jeden wiersz, przycięty do granicy dziennika", () => {
  assert.equal(cleanWhen("  wiosna\t1984 \r\n po pogrzebie  "), "wiosna 1984 po pogrzebie");
  assert.equal(cleanWhen(""), "");
  assert.equal(cleanWhen(" \n "), "");
  const long = `${"a".repeat(MAX_WHEN - 1)} bcd`;
  assert.equal(cleanWhen(long), "a".repeat(MAX_WHEN - 1));
  assert.equal(cleanWhen("ą".repeat(MAX_WHEN + 50)).length, MAX_WHEN);
  // Granica wypada w połowie emoji: zostaje cały znak albo żaden, nigdy jego połowa.
  const split = cleanWhen(`${"a".repeat(MAX_WHEN - 1)}🕰️ potem`);
  assert.equal(split, "a".repeat(MAX_WHEN - 1));
  assert.equal(cleanWhen(`${"a".repeat(MAX_WHEN - 2)}🕰`), `${"a".repeat(MAX_WHEN - 2)}🕰`);
  assert.equal(cleanWhen(`${"a ".repeat(149)}a🕰`), `${"a ".repeat(149)}a`);
  assert.deepEqual(cleanTimeline([{ work: "a", when: "x".repeat(MAX_WHEN + 9) }]), [{ work: "a", when: "x".repeat(MAX_WHEN) }]);
});

test("oś czasu: książka bez osi ma wszystkie rozdziały poza nią, w kolejności opowiadania", () => {
  const lib = bookOf(3, [ev("shelf.set", { shelf: BOOK, outline: [{ work: "r2" }, { part: "Część druga", id: "p" }, { work: "r3" }, { work: "r1" }] })]);
  assert.deepEqual(placed(lib), []);
  assert.deepEqual(unplaced(lib), ["r2", "r3", "r1"]);
  assert.deepEqual(view(lib).unplaced.map((row) => row.number), [1, 2, 3]);
  assert.equal(view(lib).displaced, 0);
  // Pusta książka i zbiór, którego nie ma.
  assert.deepEqual(timelineView(manuscript(emptyLibrary(), "Nie ma"), undefined), { placed: [], unplaced: [], displaced: 0 });
});

test("oś czasu: rozdziały stoją w kolejności osi, z numerem z kolejności opowiadania i z „kiedy”", () => {
  const lib = bookOf(4, [setAxis([{ work: "r3", when: "1981" }, { work: "r1", when: "1984, wiosna" }, { work: "r2" }])]);
  assert.deepEqual(
    view(lib).placed.map((row) => [row.work.id, row.number, row.when]),
    [
      ["r3", 3, "1981"],
      ["r1", 1, "1984, wiosna"],
      ["r2", 2, ""],
    ],
  );
  assert.deepEqual(unplaced(lib), ["r4"]);
  // Nowy rozdział zaczyna poza osią.
  assert.deepEqual(unplaced(fold([chapter("r5")], lib)), ["r4", "r5"]);
});

test("oś czasu: mówi, które rozdziały stoją w książce w innym miejscu, niż się dzieją, i w którą stronę", () => {
  // Książka opowiadana po kolei: nic nie odstaje, także gdy na osi stoi tylko część rozdziałów.
  assert.deepEqual(told(bookOf(5, [setAxis(axis("r1", "r2", "r3", "r4", "r5"))])), {});
  assert.deepEqual(told(bookOf(7, [setAxis(axis("r5", "r6", "r7"))])), {});
  assert.deepEqual(told(bookOf(3, [setAxis(axis("r2"))])), {});
  // Retrospekcja: dzieje się najwcześniej, a książka opowiada ją jako rozdział 3. Odstaje jeden rozdział, nie trzy.
  assert.deepEqual(told(bookOf(5, [setAxis(axis("r3", "r1", "r2", "r4", "r5"))])), { r3: "later" });
  // Zapowiedź: dzieje się na końcu, a książka zaczyna od niej.
  assert.deepEqual(told(bookOf(5, [setAxis(axis("r2", "r3", "r4", "r5", "r1"))])), { r1: "earlier" });
  // Jedno i drugie w tej samej książce.
  const both = bookOf(7, [setAxis(axis("r6", "r2", "r3", "r4", "r5", "r7", "r1"))]);
  assert.deepEqual(told(both), { r6: "later", r1: "earlier" });
  assert.equal(view(both).displaced, 2);
  // Dwa rozdziały zamienione miejscami: odstaje jeden z nich, zawsze ten sam.
  assert.deepEqual(told(bookOf(2, [setAxis(axis("r2", "r1"))])), { r2: "later" });
  // Książka opowiadana od końca: główną linią jest jeden rozdział, pozostałe odstają.
  const backwards = bookOf(4, [setAxis(axis("r4", "r3", "r2", "r1"))]);
  assert.equal(view(backwards).displaced, 3);
  assert.deepEqual(told(backwards), { r4: "later", r3: "later", r2: "later" });
});

test("oś czasu: przestawienie konspektu zmienia numery i odstępstwa, a zapisanej osi nie rusza", () => {
  let lib = bookOf(3, [setAxis(axis("r1", "r2", "r3"))]);
  assert.deepEqual(told(lib), {});
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: [{ work: "r3" }, { work: "r1" }, { work: "r2" }] })], lib);
  assert.deepEqual(stored(lib), axis("r1", "r2", "r3"));
  assert.deepEqual(placed(lib), ["r1", "r2", "r3"]);
  assert.deepEqual(view(lib).placed.map((row) => row.number), [2, 3, 1]);
  assert.deepEqual(told(lib), { r3: "earlier" });
  // W drugą stronę: nowa oś nie zmienia konspektu.
  const outline = entryOf(lib.shelves, BOOK)?.outline;
  lib = fold([setAxis(axis("r2", "r1"))], lib);
  assert.deepEqual(entryOf(lib.shelves, BOOK)?.outline, outline);
  assert.deepEqual(manuscript(lib, BOOK).chapters.map((work) => work.id), ["r3", "r1", "r2"]);
});

test("oś czasu i konspekt zmienione w tej samej chwili na dwóch urządzeniach: zostają oba, w każdej kolejności zdarzeń", () => {
  const before = bookOf(3, [setAxis([{ work: "r1", when: "1984" }, { work: "r2" }, { work: "r3" }])]);
  const outline = ev("shelf.set", { shelf: BOOK, outline: [{ work: "r3" }, { work: "r2" }, { work: "r1" }] });
  const timeline = setAxis([{ work: "r2" }, { work: "r1", when: "1984" }, { work: "r3" }]);
  const one = fold([outline, timeline], before);
  const other = fold([timeline, outline], before);
  for (const lib of [one, other]) {
    assert.deepEqual(entryOf(lib.shelves, BOOK)?.outline, [{ work: "r3" }, { work: "r2" }, { work: "r1" }]);
    assert.deepEqual(stored(lib), [{ work: "r2" }, { work: "r1", when: "1984" }, { work: "r3" }]);
  }
  assert.deepEqual(one.shelves, other.shelves);
});

test("oś czasu: zmiana nazwy książki zabiera oś ze sobą", () => {
  let lib = bookOf(3, [setAxis([{ work: "r3", when: "przed wojną" }, { work: "r1" }])]);
  lib = fold([ev("shelf.renamed", { from: BOOK, to: "Kantor pamięci" })], lib);
  assert.equal(entryOf(lib.shelves, BOOK), undefined);
  assert.deepEqual(entryOf(lib.shelves, "Kantor pamięci")?.timeline, [{ work: "r3", when: "przed wojną" }, { work: "r1" }]);
  const renamed = timelineView(manuscript(lib, "Kantor pamięci"), entryOf(lib.shelves, "Kantor pamięci")?.timeline);
  assert.deepEqual(renamed.placed.map((row) => [row.work.id, row.when]), [
    ["r3", "przed wojną"],
    ["r1", ""],
  ]);
  assert.deepEqual(renamed.unplaced.map((row) => row.work.id), ["r2"]);
});

test("oś czasu: rozdział, który wyszedł z rękopisu, znika z widoku, a po powrocie staje tam, gdzie stał", () => {
  const start = bookOf(4, [setAxis([{ work: "r3" }, { work: "r1", when: "1984" }, { work: "r4" }, { work: "r2" }])]);
  const leaves: [string, AnyDraftEvent, AnyDraftEvent][] = [
    ["kosz", ev("work.trashed", { workId: "r1" }), ev("work.untrashed", { workId: "r1" })],
    ["notatki", ev("work.updated", { workId: "r1", role: "note" }), ev("work.updated", { workId: "r1", role: "manuscript" })],
    ["odłożone", ev("work.updated", { workId: "r1", role: "cut" }), ev("work.updated", { workId: "r1", role: "manuscript" })],
    ["inny zbiór", ev("work.updated", { workId: "r1", shelf: "Opowiadania" }), ev("work.updated", { workId: "r1", shelf: BOOK })],
  ];
  for (const [name, out, back] of leaves) {
    let lib = fold([out], start);
    assert.deepEqual(placed(lib), ["r3", "r4", "r2"], name);
    assert.ok(!unplaced(lib).includes("r1"), name);
    assert.deepEqual(stored(lib)?.[1], { work: "r1", when: "1984" }, `${name}: zapisana oś zostaje`);
    // Autor przestawia oś, gdy rozdziału nie widzi: schowana pozycja idzie za tą, za którą stała.
    const shown = view(lib).placed.map((row) => row.work.id);
    lib = fold([setAxis(timelineOf(axis("r4", "r3", "r2"), { shown, timeline: stored(lib) ?? [] }))], lib);
    assert.deepEqual(stored(lib), [{ work: "r4" }, { work: "r3" }, { work: "r1", when: "1984" }, { work: "r2" }], name);
    lib = fold([back], lib);
    assert.deepEqual(placed(lib), ["r4", "r3", "r1", "r2"], name);
    assert.equal(view(lib).placed[2]?.when, "1984", name);
  }
});

test("oś czasu: pozycja wskazująca rozdział, którego już nie ma, niczego nie psuje", () => {
  const lib = bookOf(2, [setAxis([{ work: "zniknął", when: "dawno" }, { work: "r2" }, { work: "obcy" }, { work: "r1" }])]);
  assert.deepEqual(placed(lib), ["r2", "r1"]);
  assert.deepEqual(unplaced(lib), []);
  assert.deepEqual(told(lib), { r2: "later" });
  // Rozdział tej samej biblioteki, ale z innej książki, też nie staje na cudzej osi.
  const two = fold([ev("shelf.set", { shelf: "Druga", kind: "book" }), chapter("d1", {}, "Druga"), setAxis(axis("d1", "r1"))], lib);
  assert.deepEqual(placed(two), ["r1"]);
  assert.deepEqual(unplaced(two), ["r2"]);
});

test("oś czasu: postawiony rozdział staje obok sąsiadów z książki", () => {
  const put = (lib: Library, ...ids: string[]) => withPlaced(view(lib), ids.length > 0 ? new Set(ids) : undefined).map((entry) => entry.work);
  // Pusta oś: wszystkie rozdziały w kolejności opowiadania, jeden — sam.
  assert.deepEqual(put(bookOf(4)), ["r1", "r2", "r3", "r4"]);
  assert.deepEqual(put(bookOf(4), "r3"), ["r3"]);
  // Za ostatnim, który książka opowiada przed nim.
  assert.deepEqual(put(bookOf(5, [setAxis(axis("r1", "r2", "r4", "r5"))]), "r3"), ["r1", "r2", "r3", "r4", "r5"]);
  assert.deepEqual(put(bookOf(5, [setAxis(axis("r1", "r2", "r3", "r4"))]), "r5"), ["r1", "r2", "r3", "r4", "r5"]);
  // Nie ma takiego: przed pierwszym, który książka opowiada po nim.
  assert.deepEqual(put(bookOf(4, [setAxis(axis("r3", "r4"))]), "r1"), ["r1", "r3", "r4"]);
  assert.deepEqual(put(bookOf(4, [setAxis(axis("r3", "r4"))]), "r1", "r2"), ["r1", "r2", "r3", "r4"]);
  // Retrospekcja zostaje tam, gdzie autor ją postawił; nowy rozdział trzyma się głównej linii.
  assert.deepEqual(put(bookOf(6, [setAxis(axis("r5", "r1", "r2", "r4"))]), "r3"), ["r5", "r1", "r2", "r3", "r4"]);
  assert.deepEqual(put(bookOf(6, [setAxis(axis("r5", "r1", "r2", "r4"))]), "r6"), ["r5", "r1", "r2", "r4", "r6"]);
  assert.deepEqual(put(bookOf(6, [setAxis(axis("r5", "r2", "r4"))]), "r1"), ["r5", "r1", "r2", "r4"]);
  // „Kiedy” postawionych wcześniej zostaje przy nich.
  const kept = withPlaced(view(bookOf(3, [setAxis([{ work: "r3", when: "1990" }, { work: "r1", when: "1984" }])])), new Set(["r2"]));
  assert.deepEqual(kept, [{ work: "r3", when: "1990" }, { work: "r1", when: "1984" }, { work: "r2" }]);
  // Rozdział, który już stoi, i taki, którego nie ma, niczego nie zmieniają.
  assert.deepEqual(put(bookOf(3, [setAxis(axis("r2", "r1"))]), "r1", "nie-ma"), ["r2", "r1"]);
});

test("oś czasu: postawienie wielu rozdziałów naraz daje to samo, co stawianie ich po kolei", () => {
  // Generator o stałym ziarnie: te same przypadki przy każdym uruchomieniu.
  let seed = 20261221;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed % below;
  };
  for (let round = 0; round < 60; round++) {
    const size = 2 + random(9);
    const ids = Array.from({ length: size }, (_, index) => `r${index + 1}`);
    const shuffled = [...ids].sort(() => random(3) - 1);
    const lib = bookOf(size, [setAxis(axis(...shuffled.slice(0, random(size + 1))))]);
    const bulk = withPlaced(view(lib)).map((entry) => entry.work);
    let step = lib;
    for (const id of unplaced(lib)) step = fold([setAxis(withPlaced(view(step), new Set([id])))], step);
    assert.deepEqual(bulk, placed(step), `runda ${round}: ${shuffled.join(",")}`);
    assert.deepEqual([...bulk].sort(), [...ids].sort());
  }
});

test("oś czasu do zapisania: zostaje to, czego autor nie widział, a znika tylko to, co zdjął sam", () => {
  const before = axis("r1", "kosz", "r2", "r3");
  // Zdjęcie rozdziału z osi: schowana pozycja zostaje za tą, za którą stała.
  assert.deepEqual(timelineOf(axis("r1", "r3"), { shown: ["r1", "r2", "r3"], timeline: before }), axis("r1", "kosz", "r3"));
  // Inne urządzenie dostawiło tymczasem rozdział, którego ta lista nie pokazywała: zostaje.
  assert.deepEqual(timelineOf(axis("r3", "r1", "r2"), { shown: ["r1", "r2", "r3"], timeline: axis("r1", "kosz", "r2", "nowy", "r3") }), axis("r3", "r1", "kosz", "r2", "nowy"));
  // Schowana pozycja z początku osi zostaje na początku.
  assert.deepEqual(timelineOf(axis("r2", "r1"), { shown: ["r1", "r2"], timeline: axis("kosz", "r1", "r2") }), axis("kosz", "r2", "r1"));
  // „Kiedy” idzie z listy autora, oczyszczone; schowane pozycje niosą swoje.
  assert.deepEqual(timelineOf([{ work: "r1", when: "  rok   później " }, { work: "r2", when: "" }], { shown: ["r1", "r2"], timeline: [{ work: "r1", when: "stare" }, { work: "kosz", when: "przedtem" }, { work: "r2", when: "zdjęte" }] }), [
    { work: "r1", when: "rok później" },
    { work: "kosz", when: "przedtem" },
    { work: "r2" },
  ]);
  // Pierwsze postawienie rozdziału: zapisanej osi jeszcze nie ma.
  assert.deepEqual(timelineOf(axis("r1"), { shown: [], timeline: [] }), axis("r1"));
  // Wszystko zdjęte: zostają tylko pozycje, których autor nie widział.
  assert.deepEqual(timelineOf([], { shown: ["r1", "r2"], timeline: axis("r1", "kosz", "r2") }), axis("kosz"));
});

test("oś czasu do zapisania mieści się w granicy dziennika: ustępują pozycje, których autor nie widzi", () => {
  const hidden = Array.from({ length: MAX_TIMELINE }, (_, index) => ({ work: `h${index}` }));
  const shown = ["r1", "r2", "r3"];
  const next = timelineOf(axis("r3", "r1", "r2"), { shown, timeline: [{ work: "r1" }, ...hidden.slice(0, 2500), { work: "r2" }, ...hidden.slice(2500), { work: "r3" }] });
  assert.equal(next.length, MAX_TIMELINE);
  for (const id of shown) assert.ok(next.some((entry) => entry.work === id), id);
  assert.equal(next[0]?.work, "r3");
  assert.equal(validate(bookOf(3), setAxis(next), true), null);
  // Rozdział, który autor widzi, zostaje także wtedy, gdy stoi na samym końcu: ustępują ukryte przed nim.
  const stored = [{ work: "r1" }, ...hidden.slice(0, 2500), { work: "r2" }, ...hidden.slice(2500), { work: "r3", when: "na końcu" }];
  const kept = timelineOf([...axis("r1", "r2"), { work: "r3", when: "na końcu" }], { shown, timeline: stored });
  assert.equal(kept.length, MAX_TIMELINE);
  assert.deepEqual(kept.at(-1), { work: "r3", when: "na końcu" });
  assert.deepEqual(kept.at(-2), { work: `h${MAX_TIMELINE - 4}` });
  assert.deepEqual(kept.filter((entry) => shown.includes(entry.work)).map((entry) => entry.work), shown);
});

test("oś czasu: pusty rozdział, który autor postawił na osi, nie znika przy sprzątaniu pustych tekstów", () => {
  const blank = (id: string) => ev("work.created", { workId: id, revisionId: `${id}-r1`, title: "", shelf: BOOK, date: null, text: "", origin: "editor" }, stamp());
  let lib = fold([ev("shelf.set", { shelf: BOOK, kind: "book" }), blank("a"), blank("b"), setAxis([{ work: "a", when: "wiosna 1984" }])]);
  const a = entryOf(lib.works, "a");
  const b = entryOf(lib.works, "b");
  assert.ok(a && b);
  assert.equal(onTimeline(lib, a), true);
  assert.equal(onTimeline(lib, b), false);
  assert.equal(onTimeline(lib, { id: "a", shelf: "constructor" }), false);
  lib = fold([ev("work.trashed", { workId: "a", ifBlank: true }), ev("work.trashed", { workId: "b", ifBlank: true })], lib);
  assert.equal(entryOf(lib.works, "a")?.trashed, false);
  assert.equal(entryOf(lib.works, "b")?.trashed, true);
  // Zwykłe „Do kosza” działa jak dotąd, a zapisana oś pamięta miejsce i „kiedy”.
  lib = fold([ev("work.trashed", { workId: "a" })], lib);
  assert.equal(entryOf(lib.works, "a")?.trashed, true);
  assert.deepEqual(stored(lib), [{ work: "a", when: "wiosna 1984" }]);
  // Rozdział zdjęty z osi znów jest zwykłym pustym tekstem.
  lib = fold([ev("work.untrashed", { workId: "a" }), setAxis([]), ev("work.trashed", { workId: "a", ifBlank: true })], lib);
  assert.equal(entryOf(lib.works, "a")?.trashed, true);
});

/** Czas procesora, nie zegara: na maszynie, na której pracuje kilka zadań naraz, zegar mierzy sąsiadów. */
function cpuMs(run: () => void): number {
  const before = process.cpuUsage();
  run();
  const used = process.cpuUsage(before);
  return (used.user + used.system) / 1000;
}

test("oś czasu: długa książka i wrogie „kiedy” nie kosztują więcej niż liniowo", () => {
  // Rozdziały złożone wprost, bez dziennika, i dużo więcej, niż dziennik przyjmie: liczy się to, jak rośnie koszt.
  // Przy koszcie rosnącym z kwadratem liczby rozdziałów to byłyby miliardy kroków.
  const count = 60_000;
  const items: ManuscriptItem[] = Array.from({ length: count }, (_, index) => ({ type: "chapter", work: { id: `r${index + 1}` } as Work, number: index + 1 }));
  const book = { items };
  // Oś od końca książki: najgorszy przypadek dla szukania głównej linii.
  const reversed = items.map((item) => ({ work: item.type === "chapter" ? item.work.id : "" })).reverse();
  let took = cpuMs(() => {
    const backwards = timelineView(book, reversed);
    assert.equal(backwards.placed.length, count);
    assert.equal(backwards.displaced, count - 1);
    const all = withPlaced(timelineView(book, undefined));
    assert.equal(all.length, count);
    assert.deepEqual(all.slice(0, 3), axis("r1", "r2", "r3"));
    const half = withPlaced(timelineView(book, reversed.filter((_, index) => index % 2 === 0)));
    assert.equal(half.length, count);
    // Lista dłuższa, niż przyjmie dziennik, wychodzi przycięta do jego granicy.
    assert.equal(timelineOf(all, { shown: [], timeline: reversed }).length, MAX_TIMELINE);
    assert.equal(timelineOf(axis("r1"), { shown: ["r1"], timeline: reversed }).length, MAX_TIMELINE);
  });
  assert.ok(took < 3000, `sześćdziesiąt tysięcy rozdziałów liczyło się ${took} ms`);
  took = cpuMs(() => {
    assert.equal(cleanWhen(`${" \t".repeat(200_000)}x${"\n ".repeat(200_000)}`), "x");
    assert.equal(cleanWhen(`a${" ".repeat(400_000)}`), "a");
    assert.equal(cleanWhen("a ".repeat(400_000)).length, MAX_WHEN - 1);
  });
  assert.ok(took < 1000, `długi ciąg odstępów czyścił się ${took} ms`);
});

test("oś czasu nie ma nic wspólnego z listą konspektu do zapisania", () => {
  const lib = bookOf(3, [setAxis(axis("r3", "r2", "r1"))]);
  const items = manuscript(lib, BOOK).items;
  assert.deepEqual(outlineOf(items, { items, outline: entryOf(lib.shelves, BOOK)?.outline ?? [] }), [{ work: "r1" }, { work: "r2" }, { work: "r3" }]);
});

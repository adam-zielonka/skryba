import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  CLIENT_EVENT_TYPES,
  type Library,
  type SnapshotItem,
  apply,
  emptyLibrary,
  entryOf,
  manuscript,
  snapshotChanges,
  snapshotChapters,
  snapshotItems,
  snapshotSource,
  snapshotTextHere,
  snapshotsOf,
  textDigest,
  validate,
} from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `s${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Zdarzenie o dowolnym kształcie: tak, jak mogłoby przyjść z zepsutej albo cudzej przeglądarki. */
function raw(type: string, payload: unknown): AnyDraftEvent {
  return { id: `s${++n}`, at: "2026-12-20T10:00:00.000Z", device: "test", type, payload } as unknown as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], lib: Library = emptyLibrary()): Library {
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const BOOK = "Latarnia na Helu";
const chapter = (id: string, title: string, text: string) => ev("work.created", { workId: id, revisionId: `${id}-1`, title, shelf: BOOK, date: null, text, origin: "editor" });
const revise = (id: string, revision: string, text: string) => ev("work.revised", { workId: id, revisionId: revision, baseRevisionId: null, text, origin: "editor" });

/** Książka z dwiema częściami, trzema rozdziałami, notatką i odłożonym fragmentem. */
function book(): Library {
  return fold([
    ev("shelf.set", { shelf: BOOK, kind: "book", subtitle: "Powieść", author: "Anna Przykładowa" }),
    chapter("r1", "Mgła", "Mgła zeszła nad ranem."),
    chapter("r2", "Syrena", "Syrena wyła trzy razy, zanim ktoś wyszedł."),
    chapter("r3", "Sztorm", "Sztorm przyszedł w nocy i nie pytał o zgodę."),
    ev("work.created", { workId: "n1", revisionId: "n1-1", title: "Postacie", shelf: BOOK, date: null, text: "Latarnik, jego córka.", origin: "editor", role: "note" }),
    ev("work.created", { workId: "c1", revisionId: "c1-1", title: "Stary początek", shelf: BOOK, date: null, text: "Dawno temu.", origin: "editor", role: "cut" }),
    ev("shelf.set", { shelf: BOOK, outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { work: "r2" }, { part: "Część druga", id: "p2" }, { work: "r3" }] }),
  ]);
}

const take = (lib: Library, id = "m1", name = "wysłane do redakcji", at = "2026-12-21T09:00:00.000Z") => ev("snapshot.taken", { snapshotId: id, shelf: BOOK, name, items: snapshotItems(lib, BOOK), subtitle: "Powieść", author: "Anna Przykładowa" }, at);
const snap = (lib: Library, id = "m1") => entryOf(lib.snapshots, id) ?? assert.fail("brak migawki");

test("odcisk treści: ta sama treść daje ten sam napis, inna inny, a sposób liczenia się nie zmienia", () => {
  // Odcisk trafia do dziennika na zawsze: te wartości nie mogą się zmienić przy żadnej przeróbce.
  assert.equal(textDigest(""), "0-488bdcb81aee8d83");
  assert.equal(textDigest("Mgła zeszła nad ranem."), "m-cb1c4854c0a3b48a");
  assert.equal(textDigest("Mgła zeszła nad ranem."), textDigest("Mgła zeszła nad ranem."));
  assert.notEqual(textDigest("Mgła zeszła nad ranem."), textDigest("Mgła zeszła nad ranem!"));
  // Ta sama długość i te same znaki w innej kolejności to inna treść.
  assert.notEqual(textDigest("ab"), textDigest("ba"));
  // Długi tekst liczy się raz, znak po znaku.
  assert.equal(textDigest("ż".repeat(2_000_000)).startsWith(`${(2_000_000).toString(36)}-`), true);
});

test("migawka zapisuje rękopis: wersje, kolejność, nagłówki części, tytuły i słowa", () => {
  let lib = book();
  assert.deepEqual(snapshotItems(lib, BOOK), [
    { part: "Część pierwsza", id: "p1" },
    { work: "r1", revision: "r1-1", title: "Mgła", words: 4, digest: textDigest("Mgła zeszła nad ranem.") },
    { work: "r2", revision: "r2-1", title: "Syrena", words: 7, digest: textDigest("Syrena wyła trzy razy, zanim ktoś wyszedł.") },
    { part: "Część druga", id: "p2" },
    { work: "r3", revision: "r3-1", title: "Sztorm", words: 9, digest: textDigest("Sztorm przyszedł w nocy i nie pytał o zgodę.") },
  ]);
  lib = fold([take(lib)], lib);
  const snapshot = snap(lib);
  assert.equal(snapshot.name, "wysłane do redakcji");
  assert.equal(snapshot.at, "2026-12-21T09:00:00.000Z");
  assert.equal(snapshot.shelf, BOOK);
  assert.equal(snapshot.title, BOOK);
  assert.equal(snapshot.chapters, 3);
  assert.equal(snapshot.words, 20);
  assert.equal(snapshot.subtitle, "Powieść");
  assert.equal(snapshot.author, "Anna Przykładowa");
  assert.deepEqual(snapshotsOf(lib, BOOK).map((s) => s.id), ["m1"]);
  assert.deepEqual(snapshotsOf(lib, "Inna książka"), []);
  assert.deepEqual(
    snapshotChapters(snapshot).map((place) => [place.number, place.item.title, place.part?.title ?? null]),
    [
      [1, "Mgła", "Część pierwsza"],
      [2, "Syrena", "Część pierwsza"],
      [3, "Sztorm", "Część druga"],
    ],
  );
  // Notatki i odłożone fragmenty do migawki nie wchodzą.
  assert.equal(snapshot.items.some((item) => "work" in item && (item.work === "n1" || item.work === "c1")), false);
});

test("migawkę wysyła przeglądarka: oba zdarzenia są na liście zdarzeń urządzenia", () => {
  assert.equal(CLIENT_EVENT_TYPES.has("snapshot.taken"), true);
  assert.equal(CLIENT_EVENT_TYPES.has("snapshot.updated"), true);
  const lib = book();
  assert.equal(validate(lib, take(lib), true), null);
  assert.equal(validate(lib, take(lib), false), null);
});

test("migawka pustego rękopisu i książki z jednym rozdziałem", () => {
  let lib = fold([ev("shelf.set", { shelf: "Pusta", kind: "book" })]);
  lib = fold([ev("snapshot.taken", { snapshotId: "e1", shelf: "Pusta", name: "zanim cokolwiek powstało", items: snapshotItems(lib, "Pusta") })], lib);
  assert.deepEqual(snap(lib, "e1").items, []);
  assert.equal(snap(lib, "e1").chapters, 0);
  assert.equal(snap(lib, "e1").words, 0);
  assert.equal(snapshotChanges(lib, snap(lib, "e1")).same, true);
  assert.deepEqual(snapshotSource(snap(lib, "e1"), new Map()).chapters, []);

  lib = fold([ev("work.created", { workId: "j1", revisionId: "j1-1", title: "Jedyny", shelf: "Pusta", date: null, text: "Jedno zdanie.", origin: "editor" })], lib);
  lib = fold([ev("snapshot.taken", { snapshotId: "e2", shelf: "Pusta", name: "pierwszy rozdział", items: snapshotItems(lib, "Pusta") })], lib);
  assert.equal(snap(lib, "e2").chapters, 1);
  assert.equal(snap(lib, "e2").words, 2);
  // Od pustej migawki przybył jeden rozdział.
  const since = snapshotChanges(lib, snap(lib, "e1"));
  assert.deepEqual(since.added.map((entry) => [entry.work.id, entry.number, entry.words]), [["j1", 1, 2]]);
  assert.equal(since.words, 2);
  assert.equal(since.same, false);
});

test("dwie migawki o tej samej nazwie to dwie migawki, od najnowszej", () => {
  let lib = book();
  lib = fold([take(lib, "m1", "redakcja", "2026-12-21T09:00:00.000Z"), take(lib, "m2", "redakcja", "2026-12-22T09:00:00.000Z")], lib);
  assert.deepEqual(snapshotsOf(lib, BOOK).map((s) => [s.id, s.name]), [
    ["m2", "redakcja"],
    ["m1", "redakcja"],
  ]);
});

test("odmowy: migawka zła sama w sobie", () => {
  const lib = fold([take(book())], book());
  const good = { snapshotId: "m2", shelf: BOOK, name: "druga", items: snapshotItems(lib, BOOK) };
  const refused = (payload: unknown) => validate(lib, raw("snapshot.taken", payload), true) ?? "";
  assert.equal(refused(good), "");
  assert.match(refused({ ...good, snapshotId: "" }), /identyfikatora migawki/);
  assert.match(refused({ ...good, snapshotId: "constructor" }), /identyfikatora migawki/);
  assert.match(refused({ ...good, snapshotId: "x".repeat(201) }), /identyfikatora migawki/);
  assert.match(refused({ ...good, snapshotId: "m1" }), /już istnieje/);
  assert.match(refused({ ...good, shelf: "" }), /nazwa zbioru/);
  assert.match(refused({ ...good, shelf: "   " }), /nazwa zbioru/);
  assert.match(refused({ ...good, shelf: "__proto__" }), /nazwa zbioru/);
  assert.match(refused({ ...good, shelf: 7 }), /nazwa zbioru/);
  assert.match(refused({ ...good, name: "" }), /musi mieć nazwę/);
  assert.match(refused({ ...good, name: "  \n " }), /musi mieć nazwę/);
  assert.match(refused({ ...good, name: "n".repeat(301) }), /musi mieć nazwę/);
  assert.match(refused({ ...good, name: null }), /musi mieć nazwę/);
  assert.match(refused({ ...good, subtitle: 5 }), /podtytuł albo autor/);
  assert.match(refused({ ...good, author: "a".repeat(4001) }), /podtytuł albo autor/);
  assert.match(refused({ ...good, items: "wszystko" }), /lista rozdziałów/);
  assert.match(refused({ ...good, items: undefined }), /lista rozdziałów/);
  assert.match(refused({ ...good, items: Array.from({ length: 5001 }, (_, i) => ({ part: `Część ${i}`, id: `p${i}` })) }), /lista rozdziałów/);
  const item = { work: "r1", revision: "r1-1", title: "Mgła", words: 4 };
  for (const bad of [
    null,
    "r1",
    { ...item, work: "" },
    { ...item, work: "toString" },
    { ...item, revision: "" },
    { ...item, revision: 3 },
    { ...item, title: null },
    { ...item, title: "t".repeat(301) },
    { ...item, words: -1 },
    { ...item, words: 1.5 },
    { ...item, words: "4" },
    { ...item, words: Number.POSITIVE_INFINITY },
    { ...item, digest: 9 },
    { part: 4, id: "p" },
    { part: "Część", id: null },
    { part: "c".repeat(301), id: "p" },
    {},
  ]) {
    assert.match(refused({ ...good, items: [bad] }), /lista rozdziałów/, JSON.stringify(bad));
  }
  assert.match(refused({ ...good, items: [item, { ...item, revision: "r1-2" }] }), /tylko raz/);
  // Dobra migawka bez odcisku i z pustym tytułem rozdziału przechodzi.
  assert.equal(refused({ ...good, items: [{ part: "", id: "" }, { ...item, title: "" }] }), "");
});

test("spóźniona migawka nie dostaje odmowy: zbioru ani wersji nie musi być w bibliotece", () => {
  // Odmowa jest ostateczna, a migawka zrobiona bez sieci dociera po zmianach z innych urządzeń.
  const lib = book();
  const late = ev("snapshot.taken", { snapshotId: "m9", shelf: "Książka, której nie ma", name: "kiedyś", items: [{ work: "nieznany", revision: "nieznana", title: "Rozdział", words: 12 }] });
  assert.equal(validate(lib, late, true), null);
  const after = apply(lib, late);
  assert.equal(snap(after, "m9").shelf, "Książka, której nie ma");
  assert.equal(snap(after, "m9").words, 12);
});

test("migawka zrobiona przed zmianą nazwy książki trafia do niej pod nową nazwą", () => {
  let lib = book();
  const offline = take(lib, "m1");
  // Inne urządzenie zmieniło nazwę, zanim migawka dotarła.
  lib = fold([ev("shelf.renamed", { from: BOOK, to: "Latarnia" })], lib);
  lib = fold([offline], lib);
  assert.equal(snap(lib).shelf, "Latarnia");
  assert.equal(snap(lib).title, BOOK, "tytuł z chwili migawki zostaje");
  assert.deepEqual(snapshotsOf(lib, "Latarnia").map((s) => s.id), ["m1"]);
});

test("zmiana nazwy książki zabiera migawki ze sobą, a tytuł z tamtej chwili zostaje", () => {
  let lib = book();
  lib = fold([take(lib), ev("shelf.renamed", { from: BOOK, to: "Światło" })], lib);
  assert.equal(snap(lib).shelf, "Światło");
  assert.equal(snap(lib).title, BOOK);
  assert.deepEqual(snapshotsOf(lib, BOOK), []);
  assert.equal(snapshotsOf(lib, "Światło").length, 1);
  assert.equal(snapshotChanges(lib, snap(lib)).same, true);
  assert.equal(snapshotSource(snap(lib), new Map([["r1", "Mgła."]])).title, BOOK);
});

test("nazwę migawki można zmienić, a migawkę zdjąć z listy i przywrócić", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  lib = fold([ev("snapshot.updated", { snapshotId: "m1", name: "  po redakcji  " })], lib);
  assert.equal(snap(lib).name, "po redakcji");
  assert.equal(snap(lib).removed, undefined);

  lib = fold([ev("snapshot.updated", { snapshotId: "m1", removed: true })], lib);
  assert.equal(snap(lib).removed, true);
  assert.deepEqual(snapshotsOf(lib, BOOK), [], "zdjęta migawka znika z listy");
  assert.equal(snap(lib).items.length, 5, "ale zostaje w bibliotece");
  // Zmiana nazwy zdjętej migawki nie przywraca jej.
  lib = fold([ev("snapshot.updated", { snapshotId: "m1", name: "po korekcie" })], lib);
  assert.equal(snap(lib).removed, true);

  lib = fold([ev("snapshot.updated", { snapshotId: "m1", removed: false })], lib);
  assert.equal("removed" in snap(lib), false);
  assert.deepEqual(snapshotsOf(lib, BOOK).map((s) => s.name), ["po korekcie"]);

  assert.match(validate(lib, ev("snapshot.updated", { snapshotId: "nie-ma", name: "x" }), true) ?? "", /Nie ma takiej migawki/);
  assert.match(validate(lib, ev("snapshot.updated", { snapshotId: "constructor", name: "x" }), true) ?? "", /Nie ma takiej migawki/);
  assert.match(validate(lib, ev("snapshot.updated", { snapshotId: "m1", name: "" }), true) ?? "", /musi mieć nazwę/);
  assert.match(validate(lib, ev("snapshot.updated", { snapshotId: "m1", name: "n".repeat(301) }), true) ?? "", /musi mieć nazwę/);
  assert.match(validate(lib, raw("snapshot.updated", { snapshotId: "m1", removed: "tak" }), true) ?? "", /znacznik usunięcia/);
  // Puste zdarzenie niczego nie zmienia i nie jest błędem.
  assert.equal(validate(lib, ev("snapshot.updated", { snapshotId: "m1" }), true), null);
  assert.deepEqual(apply(lib, ev("snapshot.updated", { snapshotId: "m1" })).snapshots.m1, lib.snapshots.m1);
  // Zdarzenie dla nieznanej migawki, które mimo to trafiło do dziennika, niczego nie psuje.
  assert.equal(apply(lib, ev("snapshot.updated", { snapshotId: "nie-ma", removed: true })), lib);
});

test("apply nie zmienia poprzedniej biblioteki ani nietkniętych migawek", () => {
  let lib = book();
  lib = fold([take(lib, "m1"), take(lib, "m2", "druga", "2026-12-23T09:00:00.000Z")], lib);
  const before = lib;
  const first = lib.snapshots.m1;
  lib = apply(lib, ev("snapshot.updated", { snapshotId: "m2", name: "trzecia" }));
  assert.equal(before.snapshots.m2?.name, "druga");
  assert.equal(lib.snapshots.m1, first);
  assert.equal(lib.works, before.works);
});

test("od migawki: nic się nie zmieniło", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  const since = snapshotChanges(lib, snap(lib));
  assert.equal(since.same, true);
  assert.equal(since.words, 0);
  assert.deepEqual([since.added, since.removed, since.edited, since.moved, since.renamed], [[], [], [], [], []]);
});

test("od migawki: rozdział zmieniony, dodany, przemianowany i przywrócony do dawnej treści", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  lib = fold(
    [
      revise("r1", "r1-2", "Mgła zeszła nad ranem. Latarnik jej nie lubił."),
      chapter("r4", "Cisza", "Po sztormie przyszła cisza."),
      ev("work.updated", { workId: "r2", title: "Syrena mgłowa" }),
      // Rozdział trzeci: zmieniony i przywrócony. Wersja jest inna, treść ta sama.
      revise("r3", "r3-2", "Sztorm."),
      ev("work.revised", { workId: "r3", revisionId: "r3-3", baseRevisionId: "r3-2", text: "Sztorm przyszedł w nocy i nie pytał o zgodę.", origin: "restore" }),
    ],
    lib,
  );
  const since = snapshotChanges(lib, snap(lib));
  assert.deepEqual(since.edited.map((entry) => [entry.work.id, entry.number, entry.words, entry.item.revision]), [["r1", 1, 4, "r1-1"]]);
  assert.deepEqual(since.added.map((entry) => [entry.work.id, entry.number, entry.words]), [["r4", 4, 4]]);
  assert.deepEqual(since.renamed.map((entry) => [entry.work.id, entry.from, entry.work.title]), [["r2", "Syrena", "Syrena mgłowa"]]);
  assert.deepEqual(since.moved, []);
  assert.deepEqual(since.removed, []);
  assert.equal(since.words, 8);
  assert.equal(since.same, false);
  // Treść przywróconego rozdziału jest na urządzeniu, choć pod inną wersją; zmienionego trzeba pobrać.
  const places = snapshotChapters(snap(lib));
  assert.equal(snapshotTextHere(lib, (places[2] ?? assert.fail()).item), "Sztorm przyszedł w nocy i nie pytał o zgodę.");
  assert.equal(snapshotTextHere(lib, (places[0] ?? assert.fail()).item), null);
  assert.equal(snapshotTextHere(lib, (places[1] ?? assert.fail()).item), "Syrena wyła trzy razy, zanim ktoś wyszedł.");
});

test("migawka bez odcisków uznaje za zmieniony każdy rozdział o innej wersji", () => {
  let lib = book();
  const items = snapshotItems(lib, BOOK).map((item): SnapshotItem => ("work" in item ? { work: item.work, revision: item.revision, title: item.title, words: item.words } : item));
  lib = fold([ev("snapshot.taken", { snapshotId: "m1", shelf: BOOK, name: "bez odcisków", items })], lib);
  lib = fold([revise("r3", "r3-2", "Sztorm."), ev("work.revised", { workId: "r3", revisionId: "r3-3", baseRevisionId: "r3-2", text: "Sztorm przyszedł w nocy i nie pytał o zgodę.", origin: "restore" })], lib);
  const since = snapshotChanges(lib, snap(lib));
  assert.deepEqual(since.edited.map((entry) => [entry.work.id, entry.words]), [["r3", 0]]);
  assert.equal(snapshotTextHere(lib, (snapshotChapters(snap(lib))[2] ?? assert.fail()).item), null);
});

test("od migawki: rozdział w koszu, w notatkach, odłożony i w innym zbiorze czyta się w migawce jak dawniej", () => {
  let lib = book();
  lib = fold([chapter("r4", "Cisza", "Po sztormie przyszła cisza."), chapter("r5", "Port", "W porcie nikogo.")], lib);
  lib = fold([take(lib)], lib);
  lib = fold(
    [
      ev("work.trashed", { workId: "r1" }),
      ev("work.updated", { workId: "r2", role: "note", title: "Syrena (notatka)" }),
      ev("work.updated", { workId: "r3", role: "cut" }),
      ev("work.updated", { workId: "r4", shelf: "Opowiadania" }),
      revise("r1", "r1-2", "Zupełnie inna treść w koszu."),
    ],
    lib,
  );
  const snapshot = snap(lib);
  // Migawka dalej mówi to samo: te same wersje, tytuły i liczby słów.
  assert.deepEqual(
    snapshotChapters(snapshot).map((place) => [place.item.work, place.item.revision, place.item.title, place.item.words]),
    [
      ["r1", "r1-1", "Mgła", 4],
      ["r2", "r2-1", "Syrena", 7],
      ["r3", "r3-1", "Sztorm", 9],
      ["r4", "r4-1", "Cisza", 4],
      ["r5", "r5-1", "Port", 3],
    ],
  );
  assert.equal(snapshot.words, 27);
  const since = snapshotChanges(lib, snapshot);
  assert.deepEqual(since.removed.map((entry) => [entry.item.work, entry.number, entry.where, entry.item.title]), [
    ["r1", 1, "trash", "Mgła"],
    ["r2", 2, "note", "Syrena"],
    ["r3", 3, "cut", "Sztorm"],
    ["r4", 4, "elsewhere", "Cisza"],
  ]);
  assert.equal(since.removed[3]?.work?.shelf, "Opowiadania");
  assert.deepEqual(since.edited, [], "rozdział poza rękopisem nie jest „zmieniony”, tylko usunięty");
  assert.deepEqual(since.renamed, []);
  assert.deepEqual(since.moved, [], "jedyny rozdział, który został, nie zmienił miejsca względem żadnego innego");
  assert.equal(since.words, 3 - 27);
  // Tekst, którego biblioteka nie zna wcale (np. po wymianie bazy), też nie psuje porównania.
  const stranger = apply(lib, ev("snapshot.taken", { snapshotId: "m7", shelf: BOOK, name: "obca", items: [{ work: "obcy", revision: "o-1", title: "Obcy", words: 9 }] }));
  assert.deepEqual(snapshotChanges(stranger, snap(stranger, "m7")).removed.map((entry) => [entry.where, entry.work]), [["gone", undefined]]);
  // Złożenie migawki bierze dawne tytuły i podane treści dawnych wersji.
  const source = snapshotSource(snapshot, new Map([["r1", "Mgła zeszła nad ranem."], ["r2", "Syrena."], ["r3", "Sztorm."], ["r4", "Cisza."], ["r5", "Port."]]));
  assert.deepEqual(source.chapters.map((entry) => entry.part ?? entry.title), ["Część pierwsza", "Mgła", "Syrena", "Część druga", "Sztorm", "Cisza", "Port"]);
  assert.equal(source.subtitle, "Powieść");
  assert.equal(source.author, "Anna Przykładowa");
});

test("od migawki: przestawiony jest tylko ten rozdział, który autor ruszył", () => {
  let lib = fold([ev("shelf.set", { shelf: BOOK, kind: "book" })]);
  const ids = ["a", "b", "c", "d", "e", "f"];
  lib = fold(ids.map((id) => chapter(id, `Rozdział ${id}`, `Treść ${id}.`)), lib);
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: ids.map((id) => ({ work: id })) })], lib);
  lib = fold([take(lib)], lib);
  // „e” idzie na początek: reszta zmienia numery, ale miejsca względem siebie nie.
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: ["e", "a", "b", "c", "d", "f"].map((id) => ({ work: id })) })], lib);
  let since = snapshotChanges(lib, snap(lib));
  assert.deepEqual(since.moved.map((entry) => [entry.work.id, entry.from, entry.to, entry.order, entry.part]), [["e", 5, 1, true, undefined]]);
  assert.deepEqual(since.edited, []);
  assert.equal(since.words, 0);
  // Zamiana dwóch sąsiadów to jeden przestawiony rozdział, nie dwa.
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: ["a", "c", "b", "d", "e", "f"].map((id) => ({ work: id })) })], lib);
  since = snapshotChanges(lib, snap(lib));
  assert.equal(since.moved.length, 1);
  // Odwrócona kolejność: na miejscu zostaje jeden, przestawionych jest pięć.
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: [...ids].reverse().map((id) => ({ work: id })) })], lib);
  since = snapshotChanges(lib, snap(lib));
  assert.equal(since.moved.length, 5);
  assert.deepEqual(since.moved.map((entry) => entry.to), [...since.moved.map((entry) => entry.to)].sort((x, y) => x - y), "w kolejności dzisiejszego rękopisu");
});

test("od migawki: rozdział pod innym nagłówkiem części i zmiany samych nagłówków", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  // Nagłówek drugiej części idzie o rozdział wyżej i zmienia nazwę; przybywa trzecia część.
  lib = fold(
    [
      ev("shelf.set", {
        shelf: BOOK,
        outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { part: "Część druga: Sztorm", id: "p2" }, { work: "r2" }, { part: "Epilog", id: "p3" }, { work: "r3" }],
      }),
    ],
    lib,
  );
  let since = snapshotChanges(lib, snap(lib));
  // Rozdział pod nowym nagłówkiem („Epilog”) nie jest „przeniesiony”: nagłówek jest wymieniony osobno.
  assert.deepEqual(since.moved.map((entry) => [entry.work.id, entry.from, entry.to, entry.order, entry.part]), [["r2", 2, 2, false, { from: "Część pierwsza", to: "Część druga: Sztorm" }]]);
  assert.deepEqual(since.parts, { added: ["Epilog"], removed: [], renamed: [{ from: "Część druga", to: "Część druga: Sztorm" }] });
  assert.equal(since.same, false);
  // Bez nagłówków: obie części są usunięte, a rozdziały nie są przez to „przeniesione”.
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: [{ work: "r1" }, { work: "r2" }, { work: "r3" }] })], lib);
  since = snapshotChanges(lib, snap(lib));
  assert.deepEqual(since.parts, { added: [], removed: ["Część pierwsza", "Część druga"], renamed: [] });
  assert.deepEqual(since.moved, []);
});

test("złożenie migawki pomija puste rozdziały i części, w których nic nie zostało", () => {
  let lib = book();
  lib = fold([chapter("r4", "Pusty", "")], lib);
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { part: "Część druga", id: "p2" }, { work: "r4" }, { part: "Część trzecia", id: "p3" }, { work: "r2" }, { work: "r3" }] })], lib);
  lib = fold([take(lib)], lib);
  const texts = new Map(manuscript(lib, BOOK).chapters.map((work) => [work.id, work.text]));
  const source = snapshotSource(snap(lib), texts);
  assert.deepEqual(source.chapters.map((entry) => entry.part ?? entry.title), ["Część pierwsza", "Mgła", "Część trzecia", "Syrena", "Sztorm"]);
  // Rozdział, którego treści nie podano, też nie trafia do pliku.
  assert.deepEqual(snapshotSource(snap(lib), new Map([["r1", "Mgła."]])).chapters.map((entry) => entry.part ?? entry.title), ["Część pierwsza", "Mgła"]);
  // Migawka bez podtytułu i autora nie dostaje ich na stronę tytułową.
  const bare = apply(lib, ev("snapshot.taken", { snapshotId: "m3", shelf: BOOK, name: "goła", items: [], subtitle: "  ", author: "" }));
  assert.deepEqual(snapshotSource(snap(bare, "m3"), new Map()), { title: BOOK, chapters: [] });
});

test("długa książka: migawka i porównanie liczą się od razu", () => {
  let lib = fold([ev("shelf.set", { shelf: BOOK, kind: "book" })]);
  const many = Array.from({ length: 600 }, (_, i) => `d${i}`);
  // Każdy rozdział w innej godzinie: ślad pisania jednej godziny nie rośnie wtedy z każdym tekstem.
  many.forEach((id, i) => {
    lib = apply(lib, { ...chapter(id, `Rozdział ${id}`, "Zdanie pierwsze. Zdanie drugie."), at: new Date(Date.UTC(2020, 0, 1, i)).toISOString() });
  });
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: many.map((id) => ({ work: id })) })], lib);
  const started = cpuNow();
  lib = fold([take(lib)], lib);
  assert.equal(snap(lib).chapters, 600);
  assert.equal(snap(lib).words, 2400);
  lib = fold([ev("shelf.set", { shelf: BOOK, outline: [...many].reverse().map((id) => ({ work: id })) })], lib);
  const since = snapshotChanges(lib, snap(lib));
  assert.equal(since.moved.length, 599);
  assert.ok(cpuNow() - started < 2000, "sześćset rozdziałów w mniej niż dwie sekundy");
});

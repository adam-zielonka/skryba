import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  BOOK_PAGE_LIMIT,
  type BookCover,
  DEFAULT_COMPILE,
  type Library,
  apply,
  bookPages,
  compileMarkdown,
  emptyLibrary,
  entryOf,
  snapshotFront,
  snapshotItems,
  snapshotSource,
  validate,
} from "../src/index.ts";

// Migawka książki ma być „książką taką, jaka była”: razem ze stronami dodatkowymi i okładką z tamtej chwili.

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `p${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Zdarzenie o dowolnym kształcie: tak, jak mogłoby przyjść z zepsutej albo cudzej przeglądarki. */
function raw(type: string, payload: unknown): AnyDraftEvent {
  return { id: `p${++n}`, at: "2026-12-20T10:00:00.000Z", device: "test", type, payload } as unknown as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], lib: Library = emptyLibrary()): Library {
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const BOOK = "Latarnia na Helu";
const COVER: BookCover = { sha: "c0".repeat(32), mime: "image/jpeg", size: 48_211, name: "okladka.jpg", width: 1600, height: 2400 };
const LATER: BookCover = { sha: "d1".repeat(32), mime: "image/png", size: 12_000, name: "nowa.png", width: 800, height: 1200 };

/** Książka z jednym rozdziałem, dedykacją, mottem ze źródłem i okładką. */
function book(): Library {
  return fold([
    ev("shelf.set", { shelf: BOOK, kind: "book", author: "Anna Przykładowa", dedication: "Dla Zofii.", motto: "Morze nie pyta.", mottoSource: "stare przysłowie", cover: COVER }),
    ev("work.created", { workId: "r1", revisionId: "r1-1", title: "Mgła", shelf: BOOK, date: null, text: "Mgła zeszła nad ranem.", origin: "editor" }),
  ]);
}

/** Migawka taka, jaką robi aplikacja: strony z treścią i okładka z ustawień książki w tej chwili. */
function take(lib: Library, id = "m1"): AnyDraftEvent {
  const meta = entryOf(lib.shelves, BOOK);
  return ev("snapshot.taken", { snapshotId: id, shelf: BOOK, name: "wysłane do redakcji", items: snapshotItems(lib, BOOK), ...(meta?.author ? { author: meta.author } : {}), ...bookPages(meta), ...(meta?.cover ? { cover: meta.cover } : {}) });
}

const snap = (lib: Library, id = "m1") => entryOf(lib.snapshots, id) ?? assert.fail("brak migawki");

test("migawka pamięta strony dodatkowe i okładkę książki, a późniejsze zmiany w książce jej nie ruszają", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  const before = snap(lib);
  assert.deepEqual(
    [before.dedication, before.motto, before.mottoSource, before.afterword, before.aboutAuthor],
    ["Dla Zofii.", "Morze nie pyta.", "stare przysłowie", undefined, undefined],
  );
  assert.deepEqual(before.cover, COVER);
  // Stron, których książka wtedy nie miała, migawka nie niesie wcale.
  assert.equal("afterword" in before, false);
  assert.equal("aboutAuthor" in before, false);

  // Autor zmienia dedykację, zdejmuje motto, dopisuje posłowie i wymienia okładkę.
  lib = fold([ev("shelf.set", { shelf: BOOK, dedication: "Dla Marii.", motto: "", mottoSource: "", afterword: "Posłowie dopisane później.", cover: LATER })], lib);
  assert.equal(entryOf(lib.shelves, BOOK)?.dedication, "Dla Marii.");
  assert.equal(snap(lib), before, "migawka jest tym samym obiektem: nic jej nie dotknęło");

  // Okładkę da się też zdjąć: migawka dalej wskazuje tamtą.
  lib = fold([ev("shelf.set", { shelf: BOOK, cover: null })], lib);
  assert.equal(entryOf(lib.shelves, BOOK)?.cover, undefined);
  assert.deepEqual(snap(lib).cover, COVER);
});

test("plik złożony z migawki ma tamtą dedykację i motto, a nie dzisiejsze strony", () => {
  let lib = book();
  lib = fold([take(lib)], lib);
  lib = fold([ev("shelf.set", { shelf: BOOK, dedication: "Dla Marii.", motto: "", mottoSource: "", afterword: "Posłowie dopisane później." })], lib);
  const texts = new Map([["r1", "Mgła zeszła nad ranem."]]);
  const source = snapshotSource(snap(lib), texts);
  assert.deepEqual(
    [source.title, source.author, source.dedication, source.motto, source.mottoSource, source.afterword],
    [BOOK, "Anna Przykładowa", "Dla Zofii.", "Morze nie pyta.", "stare przysłowie", undefined],
  );
  assert.deepEqual(source.chapters.map((chapter) => chapter.title), ["Mgła"]);
  // To, co stoi poza rozdziałami, okno składania bierze osobno, bo rozdziały wybiera autor.
  const front = snapshotFront(snap(lib));
  assert.equal("chapters" in front, false);
  assert.equal(front.dedication, "Dla Zofii.");

  const file = compileMarkdown(source, { ...DEFAULT_COMPILE, typography: false });
  assert.match(file, /Dla Zofii\./);
  assert.match(file, /Morze nie pyta\./);
  assert.match(file, /stare przysłowie/);
  assert.doesNotMatch(file, /Dla Marii|Posłowie dopisane później/);
  assert.ok(file.indexOf("Dla Zofii.") < file.indexOf("Mgła zeszła nad ranem."), "dedykacja stoi przed tekstem");
});

test("migawka książki bez stron dodatkowych i bez okładki nie niesie ich pól; sama biel to brak strony", () => {
  let lib = fold([
    ev("shelf.set", { shelf: BOOK, kind: "book" }),
    ev("work.created", { workId: "r1", revisionId: "r1-1", title: "Mgła", shelf: BOOK, date: null, text: "Mgła zeszła nad ranem.", origin: "editor" }),
  ]);
  lib = fold([take(lib)], lib);
  for (const field of ["dedication", "motto", "mottoSource", "afterword", "aboutAuthor", "cover"]) assert.equal(field in snap(lib), false, field);

  // Zdarzenie z samą bielą w polu strony przechodzi (nie jest złe samo w sobie), ale strony z niego nie ma.
  lib = fold([ev("snapshot.taken", { snapshotId: "m2", shelf: BOOK, name: "z bielą", items: snapshotItems(lib, BOOK), dedication: "  \n ", afterword: "Prawdziwe posłowie." })], lib);
  assert.equal("dedication" in snap(lib, "m2"), false);
  assert.equal(snap(lib, "m2").afterword, "Prawdziwe posłowie.");
  // Migawka sprzed tej zmiany, bez tych pól w dzienniku, składa się jak dotąd.
  assert.deepEqual(snapshotFront(snap(lib)), { title: BOOK });
});

test("odmowy: strona za długa albo nie napisem i okładka, która nie jest obrazem JPEG ani PNG", () => {
  const lib = book();
  const items = snapshotItems(lib, BOOK);
  const base = { snapshotId: "m9", shelf: BOOK, name: "nazwa", items };
  // Granice są te same co w ustawieniach książki: równo z granicą przechodzi, znak dalej już nie.
  assert.equal(validate(lib, ev("snapshot.taken", { ...base, dedication: "a".repeat(BOOK_PAGE_LIMIT.dedication) }), true), null);
  assert.match(validate(lib, ev("snapshot.taken", { ...base, dedication: "a".repeat(BOOK_PAGE_LIMIT.dedication + 1) }), true) ?? "", /Strona książki „Dedykacja”/);
  assert.match(validate(lib, ev("snapshot.taken", { ...base, mottoSource: "a".repeat(BOOK_PAGE_LIMIT.mottoSource + 1) }), true) ?? "", /Strona książki „Źródło motta”/);
  assert.match(validate(lib, raw("snapshot.taken", { ...base, afterword: 5 }), true) ?? "", /Strona książki „Posłowie”/);
  assert.match(validate(lib, raw("snapshot.taken", { ...base, aboutAuthor: null }), true) ?? "", /Strona książki „O autorze”/);

  assert.equal(validate(lib, ev("snapshot.taken", { ...base, cover: LATER }), true), null);
  for (const cover of [{ ...COVER, mime: "image/gif" }, { ...COVER, width: 0 }, { ...COVER, sha: "x" }, "okladka.jpg", null]) {
    assert.match(validate(lib, raw("snapshot.taken", { ...base, cover }), true) ?? "", /Okładka książki/, JSON.stringify(cover));
  }
});

// Wpis bez godziny liczy się z godziną utworzenia w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  type OutlineItem,
  type Work,
  DEFAULT_COMPILE,
  apply,
  byEntryTime,
  compileHtml,
  compileMarkdown,
  docxFiles,
  emptyLibrary,
  epubFiles,
  goalProgress,
  manuscript,
  onThisDay,
  outlineOf,
  parseBlocks,
  roman,
  shelfViews,
  validate,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `s${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

function chapter(id: string, title: string, shelf = "Latarnia", extra: { date?: string | null; at?: string; text?: string } = {}) {
  return ev(
    "work.created",
    { workId: id, revisionId: `${id}-r1`, title, shelf, date: extra.date ?? null, text: extra.text ?? `Treść rozdziału ${title}.`, origin: "editor" },
    extra.at,
  );
}

test("pusta książka istnieje dzięki ustawieniom, a rodzaj zbioru bez ustawień wynika z dat", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Latarnia", kind: "book", description: "Powieść o latarniku" }),
    chapter("d1", "Sen", "Sennik", { date: "2026-12-01" }),
    chapter("d2", "Drugi sen", "Sennik", { date: "2026-12-02" }),
    chapter("p1", "Pomysł", "Pomysły"),
  ]);
  assert.deepEqual(
    shelfViews(lib).map((s) => [s.name, s.kind, s.works.length]),
    [
      ["Latarnia", "book", 0],
      ["Pomysły", "collection", 1],
      ["Sennik", "journal", 2],
    ],
  );
});

test("konspekt ustala kolejność; nowe rozdziały idą na koniec, notatki i odłożone osobno", () => {
  let lib = fold([
    ev("shelf.set", { shelf: "Latarnia", kind: "book" }),
    chapter("a", "Mgła", "Latarnia", { at: "2026-01-01T10:00:00.000Z" }),
    chapter("b", "Światło", "Latarnia", { at: "2026-01-02T10:00:00.000Z" }),
    chapter("c", "Sztorm", "Latarnia", { at: "2026-01-03T10:00:00.000Z" }),
    ev("work.created", { workId: "n", revisionId: "n1", title: "Latarnik", shelf: "Latarnia", date: null, text: "Stary, uparty.", origin: "editor", role: "note" }),
    ev("shelf.set", { shelf: "Latarnia", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "c" }, { work: "a" }, { work: "zniknął" }] }),
    ev("work.updated", { workId: "b", status: "revision", synopsis: "Latarnik zapala lampę." }),
  ]);
  let book = manuscript(lib, "Latarnia");
  assert.deepEqual(
    book.items.map((i) => (i.type === "part" ? `[${i.title}]` : `${i.number}. ${i.work.title}`)),
    ["[Część pierwsza]", "1. Sztorm", "2. Mgła", "3. Światło"],
  );
  assert.deepEqual(book.notes.map((w) => w.title), ["Latarnik"]);
  assert.equal(lib.works.b?.status, "revision");
  assert.equal(lib.works.b?.synopsis, "Latarnik zapala lampę.");
  assert.deepEqual(outlineOf(book.items), [{ part: "Część pierwsza", id: "p1" }, { work: "c" }, { work: "a" }, { work: "b" }]);

  lib = fold([ev("work.updated", { workId: "a", role: "cut" }), ev("work.updated", { workId: "b", status: null })], lib);
  book = manuscript(lib, "Latarnia");
  assert.deepEqual(book.chapters.map((w) => w.title), ["Sztorm", "Światło"]);
  assert.deepEqual(book.cut.map((w) => w.title), ["Mgła"]);
  assert.equal(lib.works.b?.status, undefined);
});

test("zmiana nazwy przenosi teksty i ustawienia; usunąć można tylko pusty zbiór", () => {
  let lib = fold([
    ev("shelf.set", { shelf: "Latarnia", kind: "book", goal: { words: 50000, deadline: "2027-06-30" } }),
    chapter("a", "Mgła"),
    ev("shelf.renamed", { from: "Latarnia", to: "Latarnik z Rozewia" }),
  ]);
  assert.equal(lib.works.a?.shelf, "Latarnik z Rozewia");
  assert.equal(lib.shelves["Latarnik z Rozewia"]?.goal?.words, 50000);
  assert.equal(lib.shelves.Latarnia, undefined);
  assert.match(validate(lib, ev("shelf.removed", { shelf: "Latarnik z Rozewia" }), true) ?? "", /nie jest pusty/);
  assert.match(validate(lib, ev("shelf.renamed", { from: "Nie ma", to: "X" }), true) ?? "", /Nie ma takiego/);
  lib = fold([ev("work.trashed", { workId: "a" }), ev("shelf.removed", { shelf: "Latarnik z Rozewia" })], lib);
  assert.deepEqual(shelfViews(lib), []);
});

test("błędne ustawienia zbioru są odrzucane, a nieznane zdarzenie nie psuje stanu", () => {
  const lib = emptyLibrary();
  assert.ok(validate(lib, ev("shelf.set", { shelf: " " }), true));
  assert.ok(validate(lib, ev("shelf.set", { shelf: "X", kind: "inne" as never }), true));
  assert.ok(validate(lib, ev("shelf.set", { shelf: "X", goal: { words: 0, deadline: null } }), true));
  assert.ok(validate(lib, ev("shelf.set", { shelf: "X", outline: [{ nic: 1 } as never] }), true));
  const unknown = { id: "u", at: "2026-12-20T10:00:00.000Z", device: "test", type: "przyszłe.zdarzenie", payload: {} } as unknown as AnyDraftEvent;
  assert.equal(apply(lib, unknown), lib);
  assert.ok(validate(lib, unknown, false));
});

test("cel: postęp i dzienna porcja do terminu", () => {
  assert.deepEqual(goalProgress({ words: 10000, deadline: "2026-12-29" }, 4000, "2026-12-20"), { percent: 40, remaining: 6000, daysLeft: 10, perDay: 600 });
  assert.deepEqual(goalProgress({ words: 1000, deadline: null }, 1500, "2026-12-20"), { percent: 100, remaining: 0, daysLeft: null, perDay: null });
  assert.equal(goalProgress({ words: 1000, deadline: "2026-12-01" }, 10, "2026-12-20").perDay, null);
});

test("tego dnia: wpisy z poprzednich lat", () => {
  const lib = fold([
    chapter("x", "Rok temu", "Dziennik", { date: "2025-12-20" }),
    chapter("y", "Dawno", "Dziennik", { date: "2015-12-20" }),
    chapter("z", "Dziś", "Dziennik", { date: "2026-12-20" }),
    chapter("q", "Inny dzień", "Dziennik", { date: "2025-12-21" }),
  ]);
  assert.deepEqual(onThisDay(Object.values(lib.works), "2026-12-20").map((w) => w.title), ["Rok temu", "Dawno"]);
});

test("wpisy jednego dnia mają jedną kolejność, choć godzinę ma tylko część z nich", () => {
  const entry = (id: string, at: string, time?: string) =>
    ev("work.created", { workId: id, revisionId: `${id}-r1`, title: id, shelf: "Dziennik", date: "2026-12-01", text: "Wpis.", origin: "editor", ...(time ? { time } : {}) }, at);
  const lib = fold([
    entry("ósma", "2026-12-01T12:00:00.000Z", "08:00"),
    // Bez godziny: liczy się chwila utworzenia, w Warszawie 12:00 i 5:30.
    entry("południe", "2026-12-01T11:00:00.000Z"),
    entry("dziewiąta", "2026-12-01T10:00:00.000Z", "09:00"),
    entry("świt", "2026-12-01T04:30:00.000Z"),
    // Ta sama godzina: rozstrzyga chwila utworzenia, a przy tej samej chwili identyfikator.
    entry("ósma-później", "2026-12-01T13:00:00.000Z", "08:00"),
    entry("ósma-równo", "2026-12-01T13:00:00.000Z", "08:00"),
    entry("nazajutrz", "2026-12-01T09:00:00.000Z"),
    ev("work.updated", { workId: "nazajutrz", date: "2026-12-02" }),
    entry("bez-daty", "2026-12-01T08:00:00.000Z"),
    ev("work.updated", { workId: "bez-daty", date: null }),
  ]);
  const works = Object.values(lib.works);
  const orders = new Set<string>();
  const shuffle = (rest: Work[], taken: Work[]): void => {
    if (rest.length === 0) {
      orders.add([...taken].sort(byEntryTime).map((w) => w.id).join(" "));
      return;
    }
    rest.forEach((work, i) => shuffle([...rest.slice(0, i), ...rest.slice(i + 1)], [...taken, work]));
  };
  // Pięć wpisów wystarcza, żeby dawny porządek (A przed C, C przed B, B przed A) dał różne wyniki.
  shuffle(works.slice(0, 5), works.slice(5));
  assert.deepEqual([...orders], ["świt ósma ósma-później ósma-równo dziewiąta południe nazajutrz bez-daty"]);
  for (const a of works) for (const b of works) assert.equal(Math.sign(byEntryTime(a, b)) + Math.sign(byEntryTime(b, a)), 0, `${a.id} i ${b.id}`);
});

test("wpis dopisany nazajutrz pod wczorajszą datą zamyka tamten dzień, w każdej strefie czasowej", () => {
  const entry = (id: string, at: string, time?: string) =>
    ev("work.created", { workId: id, revisionId: `${id}-r1`, title: id, shelf: "Dziennik", date: "2026-07-20", text: "Wpis.", origin: "editor", ...(time ? { time } : {}) }, at);
  const lib = fold([
    // W Warszawie: 21 lipca 8:05, 21 lipca 0:20 i 20 lipca 21:15; wszystkie trzy pod datą 20 lipca, bez godziny.
    entry("nazajutrz-rano", "2026-07-21T06:05:00.000Z"),
    entry("po-północy", "2026-07-20T22:20:00.000Z"),
    entry("wieczorem", "2026-07-20T19:15:00.000Z"),
    // Godzina podana przez autora stawia wpis w dniu bez względu na to, kiedy go dopisano.
    entry("w-południe", "2026-07-21T07:00:00.000Z", "12:00"),
    // Wpis założony zawczasu, dwa dni wcześniej.
    entry("zawczasu", "2026-07-18T10:00:00.000Z"),
  ]);
  const zone = process.env.TZ;
  try {
    for (const tz of ["Europe/Warsaw", "America/New_York", "Asia/Tokyo", "UTC"]) {
      process.env.TZ = tz;
      assert.deepEqual(
        Object.values(lib.works)
          .sort(byEntryTime)
          .map((w) => w.id),
        ["zawczasu", "w-południe", "wieczorem", "po-północy", "nazajutrz-rano"],
        tz,
      );
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("wpis bez godziny staje między wpisami z godziną według zegara urządzenia, nie czasu uniwersalnego", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["Europe/Warsaw", "America/New_York", "Asia/Tokyo", "UTC"]) {
      process.env.TZ = tz;
      // Chwile z zegara tej strefy: 20 lipca o podanej godzinie.
      const local = (hour: number, minute: number) => new Date(2026, 6, 20, hour, minute).toISOString();
      const entry = (id: string, at: string, time?: string) =>
        ev("work.created", { workId: id, revisionId: `${id}-r1`, title: id, shelf: "Dziennik", date: "2026-07-20", text: "Wpis.", origin: "editor", ...(time ? { time } : {}) }, at);
      const lib = fold([
        entry("pisany-o-23-30", local(23, 30)),
        entry("z-godziną-23-00", local(8, 0), "23:00"),
        entry("pisany-o-0-30", local(0, 30)),
        entry("z-godziną-0-10", local(9, 0), "00:10"),
      ]);
      assert.deepEqual(
        Object.values(lib.works)
          .sort(byEntryTime)
          .map((w) => w.id),
        ["z-godziną-0-10", "pisany-o-0-30", "z-godziną-23-00", "pisany-o-23-30"],
        tz,
      );
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("zapis konspektu nie gubi pozycji, których lista autora nie pokazuje", () => {
  const p1: OutlineItem = { part: "Część pierwsza", id: "p1" };
  const p2: OutlineItem = { part: "Część druga", id: "p2" };
  const before = fold([
    ev("shelf.set", { shelf: "Latarnia", kind: "book" }),
    chapter("a", "Mgła", "Latarnia", { at: "2026-01-01T10:00:00.000Z" }),
    chapter("b", "Światło", "Latarnia", { at: "2026-01-02T10:00:00.000Z" }),
    chapter("c", "Sztorm", "Latarnia", { at: "2026-01-03T10:00:00.000Z" }),
    chapter("d", "Cisza", "Latarnia", { at: "2026-01-04T10:00:00.000Z" }),
  ]);
  let lib = fold([ev("shelf.set", { shelf: "Latarnia", outline: [p1, { work: "a" }, { work: "b" }, p2, { work: "c" }, { work: "d" }] }), ev("work.updated", { workId: "b", role: "cut" })], before);
  const outline = () => lib.shelves.Latarnia?.outline ?? [];
  const titles = () => manuscript(lib, "Latarnia").items.map((i) => (i.type === "part" ? `[${i.title}]` : i.work.title));

  // Odłożony rozdział „Światło” nie stoi na liście, a po przestawieniu innych zostaje za „Mgłą”.
  const items = manuscript(lib, "Latarnia").items;
  assert.deepEqual(titles(), ["[Część pierwsza]", "Mgła", "[Część druga]", "Sztorm", "Cisza"]);
  const [first, mist, second, storm, calm] = items as [(typeof items)[number], (typeof items)[number], (typeof items)[number], (typeof items)[number], (typeof items)[number]];
  const moved = outlineOf([first, storm, mist, second, calm], { items, outline: outline() });
  assert.deepEqual(moved, [p1, { work: "c" }, { work: "a" }, { work: "b" }, p2, { work: "d" }]);
  // Bez bieżącego konspektu jego miejsce by przepadło i wróciłby na koniec.
  assert.deepEqual(outlineOf([first, storm, mist, second, calm]), [p1, { work: "c" }, { work: "a" }, p2, { work: "d" }]);

  // Nagłówek części zdjęty przez autora znika naprawdę; zmieniona nazwa zastępuje dawną.
  assert.deepEqual(outlineOf([first, mist, storm, calm], { items, outline: outline() }), [p1, { work: "a" }, { work: "b" }, { work: "c" }, { work: "d" }]);
  assert.deepEqual(outlineOf([{ type: "part", id: "p1", title: "Prolog" }, mist, second, storm, calm], { items, outline: outline() })[0], { part: "Prolog", id: "p1" });

  lib = fold([ev("shelf.set", { shelf: "Latarnia", outline: moved }), ev("work.updated", { workId: "b", role: "manuscript" })], lib);
  assert.deepEqual(titles(), ["[Część pierwsza]", "Sztorm", "Mgła", "Światło", "[Część druga]", "Cisza"]);

  // Lista sprzed zmian z innego urządzenia: części, których nie znała, zostają tam, gdzie stały.
  const stale = manuscript(before, "Latarnia").items;
  const [a, b, c, d] = stale as [(typeof stale)[number], (typeof stale)[number], (typeof stale)[number], (typeof stale)[number]];
  assert.deepEqual(outlineOf([d, a, b, c], { items: stale, outline: [p1, { work: "a" }, { work: "b" }, p2, { work: "c" }, { work: "d" }] }), [
    p1,
    { work: "d" },
    { work: "a" },
    { work: "b" },
    p2,
    { work: "c" },
  ]);
  // Pozycja powtórzona w konspekcie nie mnoży się przy zapisie.
  assert.deepEqual(outlineOf([a], { items: [a], outline: [{ work: "x" }, { work: "a" }, { work: "x" }, { work: "a" }, p2, p2] }), [{ work: "x" }, { work: "a" }, p2]);
});

/** Skład bez polskiej typografii: te testy sprawdzają układ pliku, nie znaki. */
const PLAIN = { ...DEFAULT_COMPILE, typography: false };

const book = {
  title: "Latarnik & morze",
  subtitle: "Opowieść",
  author: "Jan Przykład",
  chapters: [
    { part: "Część pierwsza", title: "", text: "" },
    { title: "Mgła", text: "Pierwszy akapit z *kursywą* i **mocnym** słowem.\nDrugi wers.\n\n***\n\n> Cytat <z nawiasem>.\n\n- raz\n- dwa\n\n## Podtytuł\n\nPo scenie." },
    { title: "", text: "Bez tytułu." },
  ],
};

test("Markdown rozdziału rozkłada się na bloki", () => {
  const blocks = parseBlocks(book.chapters[1]?.text ?? "");
  assert.deepEqual(blocks.map((b) => b.type), ["paragraph", "break", "quote", "list", "heading", "paragraph"]);
  const first = blocks[0];
  assert.ok(first?.type === "paragraph");
  assert.equal(first.lines.length, 2);
  assert.deepEqual(first.lines[0], [{ text: "Pierwszy akapit z " }, { text: "kursywą", italic: true }, { text: " i " }, { text: "mocnym", bold: true }, { text: " słowem." }]);
});

test("składanie: numeracja pomija części, puste tytuły dostają numer", () => {
  const md = compileMarkdown(book, PLAIN);
  assert.match(md, /^# Latarnik & morze\n\n\*Opowieść\*\n\nJan Przykład\n\n# Część pierwsza\n\n## Rozdział 1\. Mgła\n/);
  assert.match(md, /\n\n\* \* \*\n\n> Cytat <z nawiasem>\.\n\n- raz\n- dwa\n\n#### Podtytuł\n/);
  assert.match(md, /## Rozdział 2\n\nBez tytułu\.\n$/);
  assert.match(compileMarkdown(book, { ...PLAIN, numbering: "roman", titlePage: false }), /^# Część pierwsza\n\n## I\. Mgła/);
  assert.equal(roman(1994), "MCMXCIV");
});

test("HTML, EPUB i DOCX powstają z tej samej treści i mają poprawne znaki specjalne", () => {
  const html = compileHtml(book, PLAIN);
  assert.match(html, /<h1>Latarnik &amp; morze<\/h1>/);
  assert.match(html, /<em>kursywą<\/em> i <strong>mocnym<\/strong>/);
  assert.match(html, /Cytat &lt;z nawiasem&gt;/);
  assert.match(html, /<li class="toc-chapter"><a href="#s1">Rozdział 1\. Mgła<\/a>/);

  const epub = epubFiles(book, PLAIN, { id: "0000", modified: "2026-12-20T10:00:00Z" });
  assert.equal(Object.keys(epub)[0], "mimetype");
  assert.equal(epub.mimetype, "application/epub+zip");
  assert.match(epub["OEBPS/content.opf"] ?? "", /<itemref idref="title"\/>\n<itemref idref="nav"\/>\n<itemref idref="s001"\/>\n<itemref idref="s002"\/>\n<itemref idref="s003"\/>/);
  assert.match(epub["OEBPS/s002.xhtml"] ?? "", /<h2>Rozdział 1\. Mgła<\/h2>/);
  assert.match(epub["OEBPS/content.opf"] ?? "", /<dc:creator>Jan Przykład<\/dc:creator>/);

  const docx = docxFiles(book, PLAIN);
  const doc = docx["word/document.xml"] ?? "";
  assert.match(doc, /<w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Rozdział 1\. Mgła<\/w:t>/);
  assert.match(doc, /<w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve">kursywą<\/w:t>/);
  assert.match(doc, /Latarnik &amp; morze/);
  assert.ok(docx["[Content_Types].xml"] && docx["word/styles.xml"] && docx["_rels/.rels"]);
});

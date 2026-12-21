import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  DEFAULT_COMPILE,
  apply,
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
  const md = compileMarkdown(book, DEFAULT_COMPILE);
  assert.match(md, /^# Latarnik & morze\n\n\*Opowieść\*\n\nJan Przykład\n\n# Część pierwsza\n\n## Rozdział 1\. Mgła\n/);
  assert.match(md, /\n\n\* \* \*\n\n> Cytat <z nawiasem>\.\n\n- raz\n- dwa\n\n#### Podtytuł\n/);
  assert.match(md, /## Rozdział 2\n\nBez tytułu\.\n$/);
  assert.match(compileMarkdown(book, { ...DEFAULT_COMPILE, numbering: "roman", titlePage: false }), /^# Część pierwsza\n\n## I\. Mgła/);
  assert.equal(roman(1994), "MCMXCIV");
});

test("HTML, EPUB i DOCX powstają z tej samej treści i mają poprawne znaki specjalne", () => {
  const html = compileHtml(book, DEFAULT_COMPILE);
  assert.match(html, /<h1>Latarnik &amp; morze<\/h1>/);
  assert.match(html, /<em>kursywą<\/em> i <strong>mocnym<\/strong>/);
  assert.match(html, /Cytat &lt;z nawiasem&gt;/);
  assert.match(html, /<li class="toc-chapter"><a href="#s1">Rozdział 1\. Mgła<\/a>/);

  const epub = epubFiles(book, DEFAULT_COMPILE, { id: "0000", modified: "2026-12-20T10:00:00Z" });
  assert.equal(Object.keys(epub)[0], "mimetype");
  assert.equal(epub.mimetype, "application/epub+zip");
  assert.match(epub["OEBPS/content.opf"] ?? "", /<itemref idref="title"\/>\n<itemref idref="nav"\/>\n<itemref idref="s001"\/>\n<itemref idref="s002"\/>\n<itemref idref="s003"\/>/);
  assert.match(epub["OEBPS/s002.xhtml"] ?? "", /<h2>Rozdział 1\. Mgła<\/h2>/);
  assert.match(epub["OEBPS/content.opf"] ?? "", /<dc:creator>Jan Przykład<\/dc:creator>/);

  const docx = docxFiles(book, DEFAULT_COMPILE);
  const doc = docx["word/document.xml"] ?? "";
  assert.match(doc, /<w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Rozdział 1\. Mgła<\/w:t>/);
  assert.match(doc, /<w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve">kursywą<\/w:t>/);
  assert.match(doc, /Latarnik &amp; morze/);
  assert.ok(docx["[Content_Types].xml"] && docx["word/styles.xml"] && docx["_rels/.rels"]);
});

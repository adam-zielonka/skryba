import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, MANIFEST_NAME, apply, docxOmissions, docxToMarkdown, emptyLibrary, libraryFiles, parseManifest, parseTextFile, readDocx, safeName, sourcesOf, validate, workFile } from "../src/index.ts";
import { cpuMs, cpuNow } from "./cpu.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `p${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Biblioteka złożona ze zdarzeń; każde musi przejść sprawdzenie, jak na serwerze. */
function library(events: AnyDraftEvent[]) {
  return events.reduce((lib, event) => {
    assert.equal(validate(lib, event, false), null, event.type);
    return apply(lib, event);
  }, emptyLibrary());
}

const sample = () =>
  library([
    ev("shelf.set", { shelf: "Latarnia", kind: "book", author: "Autor Pokazowy", subtitle: "Powieść", description: "Rzecz o świetle." }),
    ev("work.created", { workId: "w1", revisionId: "w1r1", title: "Mgła", shelf: "Latarnia", date: null, text: "Rano była mgła.\n", origin: "editor", status: "draft" }, "2026-12-01T08:00:00.000Z"),
    ev("work.updated", { workId: "w1", tags: ["morze", "z: dwukropkiem"], synopsis: 'Bohater mówi: "nie".' }, "2026-12-01T08:05:00.000Z"),
    ev("work.created", { workId: "w2", revisionId: "w2r1", title: "Notatki", shelf: "Latarnia", date: null, text: "Postacie.", origin: "editor", role: "note" }, "2026-12-01T09:00:00.000Z"),
    ev("shelf.set", { shelf: "Latarnia", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "w1" }] }),
    ev("work.created", { workId: "d1", revisionId: "d1r1", title: "Wieczór", shelf: "Dziennik", date: "2024-05-12", text: "Padało.", origin: "editor", time: "21:30", place: "Gdynia, molo" }, "2026-12-02T08:00:00.000Z"),
    ev("work.created", { workId: "d2", revisionId: "d2r1", title: "Wieczór", shelf: "Dziennik", date: "2024-05-12", text: "Drugi wpis tego dnia.", origin: "editor" }, "2026-12-02T09:00:00.000Z"),
    ev("work.created", { workId: "x1", revisionId: "x1r1", title: "", shelf: "", date: null, text: "Bez zbioru i bez tytułu.", origin: "editor" }, "2026-12-03T08:00:00.000Z"),
    ev("work.created", { workId: "t1", revisionId: "t1r1", title: "Wyrzucony", shelf: "Dziennik", date: "2024-05-13", text: "Do kosza.", origin: "editor" }, "2026-12-03T09:00:00.000Z"),
    ev("work.trashed", { workId: "t1" }),
    ev("work.created", { workId: "b1", revisionId: "b1r1", title: "", shelf: "Dziennik", date: "2024-05-14", text: "", origin: "editor" }, "2026-12-03T10:00:00.000Z"),
    ev("capture.added", { captureId: "c1", kind: "text", text: "Pomysł: latarnik, który boi się ciemności.", blobs: [] }, "2026-12-04T07:00:00.000Z"),
    ev("capture.added", { captureId: "c2", kind: "text", text: "Odłożony.", blobs: [] }, "2026-12-04T08:00:00.000Z"),
    ev("capture.filed", { captureId: "c2", workId: "w2" }),
  ]);

test("nazwa pliku z tytułu nie ma znaków, których nie przyjmie system plików", () => {
  assert.equal(safeName('Co: jeśli? <tak> "nie" / albo\\ * |'), "Co jeśli tak nie albo");
  assert.equal(safeName("  ...Kropki na początku. "), "Kropki na początku");
  assert.equal(safeName("\u0001\u001f"), "Bez tytułu");
  assert.equal(safeName(""), "Bez tytułu");
  assert.equal(safeName("ą".repeat(300)).length, 120);
});

test("tekst jako plik: nagłówek, tytuł i treść", () => {
  const lib = sample();
  assert.equal(
    workFile(lib.works.w1!),
    [
      "---",
      'id: "w1"',
      'title: "Mgła"',
      'shelf: "Latarnia"',
      'tags: ["morze", "z: dwukropkiem"]',
      'status: "draft"',
      'synopsis: "Bohater mówi: \\"nie\\"."',
      "revisions: 1",
      "created: 2026-12-01T08:00:00.000Z",
      // Etykiety i streszczenie nie są nową wersją tekstu: chwila ostatniej zmiany zostaje.
      "updated: 2026-12-01T08:00:00.000Z",
      "---",
      "# Mgła",
      "",
      "Rano była mgła.",
      "",
    ].join("\n"),
  );
  // Tekst bez tytułu nie dostaje nagłówka w treści.
  assert.match(workFile(lib.works.x1!), /\n---\nBez zbioru i bez tytułu\.\n$/);
  assert.match(workFile(lib.works.d1!), /\ndate: 2024-05-12\ntime: "21:30"\nplace: "Gdynia, molo"\n/);
});

test("biblioteka jako pliki: katalog na zbiór, zapiski osobno, kosz i puste teksty pominięte", () => {
  const { files, manifest } = libraryFiles(sample(), { exportedAt: "2026-12-23T12:00:00.000Z", version: "0.16.0" });
  assert.deepEqual(
    files.map((file) => file.path),
    [
      "Latarnia/Mgła.md",
      "Latarnia/Notatki.md",
      "Dziennik/2024-05-12 Wieczór.md",
      "Dziennik/2024-05-12 Wieczór (2).md",
      "Bez zbioru/x1.md",
      "Zebrane/2026-12-04 Pomysł latarnik, który boi się ciemności.md",
      MANIFEST_NAME,
    ],
  );
  assert.equal(manifest.works, 5);
  assert.equal(manifest.captures, 1);
  assert.deepEqual(manifest.shelves, [
    { name: "Dziennik", folder: "Dziennik", kind: "journal", works: 2 },
    {
      name: "Latarnia",
      folder: "Latarnia",
      kind: "book",
      works: 2,
      description: "Rzecz o świetle.",
      author: "Autor Pokazowy",
      subtitle: "Powieść",
      outline: [{ part: "Część pierwsza", id: "p1" }, { work: "w1" }],
    },
  ]);
  assert.deepEqual(JSON.parse(files.at(-1)?.content ?? ""), manifest);
  assert.equal(files[5]?.content, '---\nkind: "capture"\ncaptured: 2026-12-04T07:00:00.000Z\n---\nPomysł: latarnik, który boi się ciemności.\n');
});

test("zbiór o nazwie „Zebrane” nie miesza się z zapiskami, a nazwy różniące się wielkością liter nie nadpisują się", () => {
  const lib = library([
    ev("work.created", { workId: "a", revisionId: "a1", title: "Notatka", shelf: "zebrane", date: null, text: "Pierwsza.", origin: "editor" }, "2026-12-01T08:00:00.000Z"),
    ev("work.created", { workId: "b", revisionId: "b1", title: "NOTATKA", shelf: "zebrane", date: null, text: "Druga.", origin: "editor" }, "2026-12-01T09:00:00.000Z"),
    ev("capture.added", { captureId: "c", kind: "text", text: "Zapisek.", blobs: [] }, "2026-12-04T07:00:00.000Z"),
  ]);
  assert.deepEqual(libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" }).files.map((file) => file.path), [
    "zebrane/Notatka.md",
    "zebrane/NOTATKA (2).md",
    "Zebrane (zapiski)/2026-12-04 Zapisek.md",
    MANIFEST_NAME,
  ]);
});

test("plik zapisany przez Skrybę wraca tym samym tekstem", () => {
  const lib = sample();
  for (const id of ["w1", "w2", "d1", "x1"]) {
    const work = lib.works[id]!;
    const read = parseTextFile(`${id}.md`, workFile(work));
    assert.equal(read.title, work.title, id);
    assert.equal(read.text, work.text.trim(), id);
    assert.equal(read.date, work.date, id);
    assert.deepEqual(read.tags, work.tags, id);
    assert.equal(read.shelf ?? "", work.shelf, id);
    assert.equal(read.id, work.id, id);
    assert.equal(read.status, work.status, id);
    assert.equal(read.role, work.role, id);
    assert.equal(read.synopsis, work.synopsis, id);
    assert.equal(read.time, work.time, id);
    assert.equal(read.place, work.place, id);
  }
  const capture = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" }).files[5]!;
  assert.deepEqual(parseTextFile(capture.path, capture.content), {
    title: "Pomysł latarnik, który boi się ciemności",
    text: "Pomysł: latarnik, który boi się ciemności.",
    date: null,
    tags: [],
    capture: true,
    captured: "2026-12-04T07:00:00.000Z",
  });
  assert.equal(parseTextFile("w1.md", workFile(lib.works.w1!)).created, "2026-12-01T08:00:00.000Z");
});

test("cel rozdziału i limit tekstu jadą w nagłówku pliku i wracają takie same", () => {
  const made = (id: string, role?: "note") => ev("work.created", { workId: id, revisionId: `${id}r`, title: `Tekst ${id}`, shelf: "Latarnia", date: null, text: "Treść.", origin: "editor", ...(role ? { role } : {}) });
  const lib = library([
    ev("shelf.set", { shelf: "Latarnia", kind: "book" }),
    made("g"),
    ev("work.updated", { workId: "g", goal: 3000 }),
    made("b"),
    ev("work.updated", { workId: "b", goal: 1_000_000, limit: { count: 2.5, unit: "pages" } }),
    made("w"),
    ev("work.updated", { workId: "w", limit: { count: 4000, unit: "words" } }),
    made("c"),
    ev("work.updated", { workId: "c", limit: { count: 2_000_000, unit: "chars" } }),
    // Notatka nie jest rozdziałem, ale cel zapisany przy tekście jedzie z nim: wróci, gdy tekst wróci do rękopisu.
    made("n", "note"),
    ev("work.updated", { workId: "n", goal: 800 }),
    made("z"),
  ]);
  assert.equal(
    workFile(lib.works.b!),
    ["---", 'id: "b"', 'title: "Tekst b"', 'shelf: "Latarnia"', "goal: 1000000 words", "limit: 2.5 pages", "revisions: 1", "created: 2026-12-20T10:00:00.000Z", "updated: 2026-12-20T10:00:00.000Z", "---", "# Tekst b", "", "Treść.", ""].join("\n"),
  );
  for (const id of ["g", "b", "w", "c", "n", "z"]) {
    const work = lib.works[id]!;
    const read = parseTextFile(`${id}.md`, workFile(work));
    assert.equal(read.goal, work.goal, `cel: ${id}`);
    assert.deepEqual(read.limit, work.limit, `limit: ${id}`);
    assert.equal(read.text, "Treść.", id);
    assert.equal(read.title, work.title, id);
    // Co wróciło z pliku, biblioteka przyjmuje bez zastrzeżeń.
    assert.equal(validate(lib, ev("work.updated", { workId: id, ...(read.goal ? { goal: read.goal } : {}), ...(read.limit ? { limit: read.limit } : {}) }), true), null, id);
  }
  // Tekst bez celu i bez limitu nie dostaje pustych wierszy nagłówka.
  assert.equal(/^(?:goal|limit):/m.test(workFile(lib.works.z!)), false);
  // Spis biblioteki niesie te same pliki.
  const files = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" }).files;
  assert.equal(parseTextFile("b.md", files.find((file) => file.path === "Latarnia/Tekst b.md")!.content).goal, 1_000_000);
});

test("cel i limit wpisane w nagłówek ręką: polskie jednostki, przecinek, odstęp w tysiącach; czego nie da się zrozumieć, jest pomijane", () => {
  const read = (lines: string) => parseTextFile("plik.md", `---\ntitle: "Ręcznie"\n${lines}\n---\nTreść.`);
  assert.equal(read("goal: 3000").goal, 3000);
  assert.equal(read("goal: 3 000 słów").goal, 3000);
  assert.equal(read('goal: "3000 words"').goal, 3000);
  assert.equal(read("goal: 3.000 słów").goal, 3000);
  assert.equal(read("goal: 3,000 words").goal, 3000);
  assert.equal(read("goal: 12\u00a0500 słów").goal, 12_500);
  assert.deepEqual(read("limit: 2,5 strony").limit, { count: 2.5, unit: "pages" });
  assert.deepEqual(read("limit: 2.5 pages").limit, { count: 2.5, unit: "pages" });
  assert.deepEqual(read("limit: 1 strona").limit, { count: 1, unit: "pages" });
  assert.deepEqual(read("limit: 18 000 znaków").limit, { count: 18_000, unit: "chars" });
  assert.deepEqual(read("limit: 500 Słów").limit, { count: 500, unit: "words" });
  assert.deepEqual(read("goal: 900\nlimit: 1200 words"), { title: "Ręcznie", text: "Treść.", date: null, tags: [], goal: 900, limit: { count: 1200, unit: "words" } });

  // Cel liczy się w słowach; limit bez jednostki nie mówi, czego jest limitem.
  for (const bad of ["goal: 10 stron", "goal: 2000 znaków", "goal: 0", "goal: -5", "goal: 2,5 słowa", "goal: 1000001", "goal: dużo", "goal: 3000 słów mniej więcej", "goal: [3000]", "goal:", `goal: ${"9".repeat(80)}`]) {
    assert.equal(read(bad).goal, undefined, bad);
    assert.equal(read(bad).text, "Treść.", bad);
  }
  for (const bad of ["limit: 500", "limit: 0 słów", "limit: 2000001 znaków", "limit: 0,25 strony", "limit: 10001 stron", "limit: 1.2.3 słów", "limit: pięć stron", "limit: 5 wierszy", "limit: constructor", "limit: 5 constructor", "limit: 5 __proto__"]) {
    assert.equal(read(bad).limit, undefined, bad);
    assert.equal(read(bad).text, "Treść.", bad);
  }
  // Zła wartość jednego pola nie zabiera drugiego ani reszty nagłówka.
  const mixed = parseTextFile("plik.md", '---\ntitle: "Ręcznie"\ntags: [morze]\ngoal: bez miary\nlimit: 3 strony\nsynopsis: "O morzu."\n---\nTreść.');
  assert.deepEqual(mixed, { title: "Ręcznie", text: "Treść.", date: null, tags: ["morze"], synopsis: "O morzu.", limit: { count: 3, unit: "pages" } });
});

test("wiersz „Limit: …” albo „Goal: …” między przerwami scen jest treścią, nie nagłówkiem pliku", () => {
  // Te dwa klucze nie wystarczają, żeby początek tekstu uznać za nagłówek: słowo „limit” jest też polskie.
  for (const opening of ["---\nLimit: 3 strony\n---\n\nDalej tekst.", "---\ngoal: 3000\nlimit: 5 pages\n---\nDalej tekst.", "---\nLimit: do piątku\n---"]) {
    const read = parseTextFile("plik.md", opening);
    assert.equal(read.text, opening, opening);
    assert.equal(read.goal, undefined);
    assert.equal(read.limit, undefined);
  }
});

test("kopia nie zmienia tego, co autor napisał: wcięcie, krzyżyk w tytule, nagłówek w zapisku, rzadkie znaki", () => {
  const lib = library([
    ev("work.created", { workId: "a", revisionId: "a1", title: "Sonata F#", shelf: "Nuty", date: null, text: "    Wcięty pierwszy wiersz.\nDrugi.\n\n", origin: "editor" }),
    ev("work.created", { workId: "b", revisionId: "b1", title: "Temat #", shelf: "Nuty", date: null, text: "# Temat #\n\nNagłówek w treści powtarza tytuł.", origin: "editor" }),
    ev("work.created", { workId: "c", revisionId: "c1", title: "Dwie\u2028linie i\u2029akapit", shelf: "Nuty", date: null, text: "Treść.", origin: "editor" }),
    ev("work.created", { workId: "d", revisionId: "d1", title: "", shelf: "Nuty", date: null, text: "# Rozdział bez tytułu tekstu\n\nTreść.", origin: "editor" }),
    ev("capture.added", { captureId: "k", kind: "text", text: "# Lista zakupów\n\nchleb, masło", blobs: [] }),
  ]);
  for (const id of ["a", "b", "c", "d"]) {
    const work = lib.works[id]!;
    const read = parseTextFile(`${id}.md`, workFile(work));
    assert.equal(read.title, work.title.replace(/\s+/g, " "), id);
    assert.equal(read.text, work.text.trimEnd(), id);
    assert.equal(read.shelf, "Nuty", id);
  }
  const capture = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" }).files.find((file) => file.path.startsWith("Zebrane/"))!;
  const back = parseTextFile(capture.path, capture.content);
  assert.equal(back.text, "# Lista zakupów\n\nchleb, masło");
  assert.equal(back.capture, true);
});

test("zapisek z datą z kartki niesie ją do pliku, a nagłówek dłuższy niż tytuł zostaje w treści", () => {
  const lib = library([
    ev("capture.added", { captureId: "k", kind: "audio", text: "", blobs: [{ sha: "a".repeat(64), mime: "audio/mp4", size: 10, name: "n.m4a" }], recorded: { date: "2024-05-12", time: "21:40" } }),
    ev("capture.transcribed", { captureId: "k", text: "Nagrane na molo.", engine: "test" }),
  ]);
  const file = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" }).files[0]!;
  assert.match(file.content, /\ncaptured: 2026-12-20T10:00:00\.000Z\ndate: 2024-05-12\ntime: "21:40"\n---\n/);
  const read = parseTextFile(file.path, file.content);
  assert.equal(read.date, "2024-05-12");
  assert.equal(read.time, "21:40");

  const long = `# ${"Bardzo długi pierwszy wiersz. ".repeat(20).trim()}`;
  const kept = parseTextFile("plik.md", `${long}\n\nDalej.`);
  assert.equal(kept.title, "plik");
  assert.equal(kept.text, `${long}\n\nDalej.`);
});

test("spis niesie kolejność rozdziałów, którą autor widzi, także tych dodanych po ostatnim przestawianiu", () => {
  const lib = library([
    ev("shelf.set", { shelf: "Latarnia", kind: "book" }),
    ev("work.created", { workId: "w1", revisionId: "r1", title: "Pierwszy", shelf: "Latarnia", date: null, text: "Raz.", origin: "editor" }, "2026-12-01T08:00:00.000Z"),
    ev("work.created", { workId: "w2", revisionId: "r2", title: "Drugi", shelf: "Latarnia", date: null, text: "Dwa.", origin: "editor" }, "2026-12-01T09:00:00.000Z"),
    ev("shelf.set", { shelf: "Latarnia", outline: [{ work: "w2" }, { part: "Część druga", id: "p2" }, { work: "w1" }] }),
    ev("work.created", { workId: "w4", revisionId: "r4", title: "Czwarty", shelf: "Latarnia", date: null, text: "Cztery.", origin: "editor" }, "2026-12-03T09:00:00.000Z"),
    ev("work.created", { workId: "w3", revisionId: "r3", title: "Trzeci", shelf: "Latarnia", date: null, text: "Trzy.", origin: "editor" }, "2026-12-02T09:00:00.000Z"),
    ev("work.created", { workId: "n1", revisionId: "rn", title: "Notatka", shelf: "Latarnia", date: null, text: "Na boku.", origin: "editor", role: "note" }, "2026-12-02T10:00:00.000Z"),
    ev("shelf.set", { shelf: "Pusty plan", kind: "book", description: "Jeszcze nic." }),
  ]);
  const { manifest } = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" });
  assert.deepEqual(manifest.shelves.find((shelf) => shelf.name === "Latarnia")?.outline, [{ work: "w2" }, { part: "Część druga", id: "p2" }, { work: "w1" }, { work: "w3" }, { work: "w4" }]);
  // Zbiór założony, w którym nic jeszcze nie powstało, też jest w spisie i mówi o sobie, że jest pusty.
  assert.deepEqual(manifest.shelves.find((shelf) => shelf.name === "Pusty plan"), { name: "Pusty plan", folder: "Pusty plan", kind: "book", works: 0, description: "Jeszcze nic." });
  // Identyfikator dłuższy, niż przyjmie biblioteka, nie jest ucinany, tylko pomijany.
  assert.deepEqual(parseManifest(JSON.stringify({ format: 1, shelves: [{ name: "K", kind: "book", outline: [{ work: "w".repeat(201) }, { part: "Część", id: "p".repeat(201) }, { work: "ok" }] }] }))?.shelves[0]?.outline, [{ work: "ok" }]);
});

test("spis niesie oś czasu książki taką, jaka leży przy zbiorze, i czyta ją z powrotem", () => {
  const lib = library([
    ev("shelf.set", { shelf: "Latarnia", kind: "book" }),
    ev("work.created", { workId: "w1", revisionId: "r1", title: "Pierwszy", shelf: "Latarnia", date: null, text: "Raz.", origin: "editor" }, "2026-12-01T08:00:00.000Z"),
    ev("work.created", { workId: "w2", revisionId: "r2", title: "Drugi", shelf: "Latarnia", date: null, text: "Dwa.", origin: "editor" }, "2026-12-01T09:00:00.000Z"),
    ev("work.created", { workId: "w3", revisionId: "r3", title: "Trzeci", shelf: "Latarnia", date: null, text: "Trzy.", origin: "editor" }, "2026-12-01T10:00:00.000Z"),
    ev("shelf.set", { shelf: "Latarnia", timeline: [{ work: "w3", when: "zima 1981" }, { work: "w2" }, { work: "w1", when: "rok później" }] }),
    // Rozdział w koszu nie ma pliku, ale jego miejsce na osi zostaje w spisie, tak jak zostaje przy zbiorze.
    ev("work.trashed", { workId: "w2" }),
    ev("shelf.set", { shelf: "Bez osi", kind: "book" }),
  ]);
  const { files, manifest } = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" });
  const listed = manifest.shelves.find((shelf) => shelf.name === "Latarnia");
  assert.deepEqual(listed?.timeline, [{ work: "w3", when: "zima 1981" }, { work: "w2" }, { work: "w1", when: "rok później" }]);
  // Konspekt i oś to dwa osobne pola spisu.
  assert.deepEqual(listed?.outline, [{ work: "w1" }, { work: "w3" }]);
  assert.equal(Object.hasOwn(manifest.shelves.find((shelf) => shelf.name === "Bez osi") ?? {}, "timeline"), false);
  assert.deepEqual(parseManifest(files.at(-1)?.content ?? ""), manifest);

  // Spis poprawiony ręcznie albo zepsuty: zła pozycja znika, powtórzony rozdział liczy się raz, „kiedy” wraca oczyszczone.
  const odd = (timeline: unknown) => parseManifest(JSON.stringify({ format: 1, shelves: [{ name: "K", kind: "book", timeline }] }))?.shelves[0];
  assert.deepEqual(
    odd([null, "w1", {}, { work: 7 }, { work: "" }, { work: "w".repeat(201) }, { work: "a", when: "  wiosna \n 1984 " }, { work: "b", when: 1984 }, { work: "a", when: "drugi raz" }, { work: "c", when: "x".repeat(1000) }, { work: "d", when: " " }])?.timeline,
    [{ work: "a", when: "wiosna 1984" }, { work: "b" }, { work: "c", when: "x".repeat(300) }, { work: "d" }],
  );
  for (const bad of [undefined, null, "w1", 7, {}, [], [null, 5, "x"]]) assert.equal(Object.hasOwn(odd(bad) ?? {}, "timeline"), false, JSON.stringify(bad));
  // Lista dłuższa, niż przyjmie dziennik, jest przycinana, a długi ciąg odstępów w „kiedy” nie zawiesza czytania.
  assert.equal(odd(Array.from({ length: 6000 }, (_, index) => ({ work: `w${index}` })))?.timeline?.length, 5000);
  const started = cpuNow();
  assert.deepEqual(odd([{ work: "a", when: `przed${" ".repeat(600_000)}wojną${"\t ".repeat(300_000)}` }])?.timeline, [{ work: "a", when: "przed wojną" }]);
  assert.ok(cpuNow() - started < 2000, `czytanie trwało ${cpuNow() - started} ms`);
});

test("spis archiwum wraca taki, jaki został zapisany, a zepsuty jest brakiem spisu", () => {
  const { files, manifest } = libraryFiles(sample(), { exportedAt: "2026-12-23T12:00:00.000Z", version: "0.16.0" });
  assert.deepEqual(parseManifest(files.at(-1)?.content ?? ""), manifest);
  assert.equal(parseManifest("to nie jest JSON"), null);
  assert.equal(parseManifest("[]"), null);
  assert.equal(parseManifest('{"format":2,"shelves":[]}'), null);
  // Spis poprawiony ręcznie: każde pole z osobna jest sprawdzane, a złe po prostu znika.
  const odd = parseManifest(
    JSON.stringify({
      format: 1,
      shelves: [{ name: " Sny ", kind: "sennik", goal: { words: -5 }, color: 7, outline: [{ work: 7 }, { part: "A" }, { part: "Część", id: "p" }, { work: "w" }] }, { kind: "book" }, { name: "Sny" }, "śmieć"],
      works: "dużo",
    }),
  );
  assert.deepEqual(odd, { format: 1, app: "Skryba", exportedAt: "", shelves: [{ name: "Sny", folder: "Sny", kind: "collection", outline: [{ part: "Część", id: "p" }, { work: "w" }] }], works: 0, captures: 0 });
  assert.deepEqual(parseManifest('{"format":1,"shelves":[{"name":"Plan","kind":"book","goal":{"words":60000,"deadline":"2027-02-30"}}]}')?.shelves, [
    { name: "Plan", folder: "Plan", kind: "book", goal: { words: 60000, deadline: null } },
  ]);
});

test("plik mówi wprost, że tekst nie należy do żadnego zbioru", () => {
  assert.equal(parseTextFile("a.md", '---\ntitle: "A"\nshelf: ""\n---\nTreść.').shelf, "");
  assert.equal(parseTextFile("a.md", '---\ntitle: "A"\n---\nTreść.').shelf, undefined);
});

test("zwykły plik: tytuł z nagłówka treści albo z nazwy, data z nazwy pliku", () => {
  assert.deepEqual(parseTextFile("notatki/stary plik.md", "# Latarnia\n\nBył wieczór.\n"), { title: "Latarnia", text: "Był wieczór.", date: null, tags: [] });
  assert.deepEqual(parseTextFile("2024-05-12 Wieczór na molo.txt", "\uFEFFPadało.\r\nBardzo.\r\n"), { title: "Wieczór na molo", text: "Padało.\nBardzo.", date: "2024-05-12", tags: [] });
  assert.deepEqual(parseTextFile("C:\\Teksty\\2024-05-12.md", "Bez tytułu."), { title: "", text: "Bez tytułu.", date: "2024-05-12", tags: [] });
  assert.deepEqual(parseTextFile("2024-02-31 zła data.md", "Treść."), { title: "2024-02-31 zła data", text: "Treść.", date: null, tags: [] });
  // Kilka nagłówków pierwszego stopnia to rozdziały: zostają w treści, a tytuł daje nazwa pliku.
  assert.deepEqual(parseTextFile("powieść.md", "# Rozdział 1\n\nRaz.\n\n# Rozdział 2\n\nDwa."), { title: "powieść", text: "# Rozdział 1\n\nRaz.\n\n# Rozdział 2\n\nDwa.", date: null, tags: [] });
  // Nagłówek drugiego stopnia nie jest tytułem.
  assert.equal(parseTextFile("szkic.md", "## Scena\n\nTreść.").text, "## Scena\n\nTreść.");
  assert.equal(parseTextFile("# z krzyżykiem #.md", "# Tytuł z # w środku ##\nTreść.").title, "Tytuł z # w środku");
});

test("nagłówek pliku z innych edytorów: listy, daty z godziną, polskie nazwy etapów", () => {
  const read = parseTextFile(
    "wpis.md",
    [
      "---",
      "# komentarz",
      "title: 'Wieczór u ''Pod Lipą'''",
      "date: 2024-05-12 21:30",
      "tags:",
      "  - morze",
      "  - '#sen'",
      "  - morze",
      "status: Redakcja",
      "role: notatka",
      "summary: >-",
      "  Dwa zdania",
      "  w dwóch wierszach.",
      "place: Gdynia, molo",
      "image:",
      "  src: okładka.png",
      "draft: false",
      "---",
      "# Inny nagłówek",
      "",
      "Treść.",
    ].join("\n"),
  );
  assert.deepEqual(read, {
    title: "Wieczór u 'Pod Lipą'",
    text: "# Inny nagłówek\n\nTreść.",
    date: "2024-05-12",
    time: "21:30",
    place: "Gdynia, molo",
    tags: ["morze", "sen"],
    status: "revision",
    role: "note",
    synopsis: "Dwa zdania w dwóch wierszach.",
  });
  // Godzina ze strefą czasową nie jest godziną z zegara autora; etykiety mogą stać w jednym wierszu.
  const zoned = parseTextFile("wpis.md", '---\ndate: "2024-05-12T21:30:00+02:00"\ntags: sen, "morze, zimne", #noc\ntime: 25:00\n---\nTreść.');
  assert.equal(zoned.date, "2024-05-12");
  assert.equal(zoned.time, undefined);
  assert.deepEqual(zoned.tags, ["sen", '"morze', 'zimne"', "noc"]);
  assert.deepEqual(parseTextFile("wpis.md", '---\ntags: [sen, "morze, zimne", \'noc\']\n---\nTreść.').tags, ["sen", "morze, zimne", "noc"]);
  // Tytuł wpisany jako pusty zostaje pusty: nazwa pliku go nie zastępuje.
  assert.equal(parseTextFile("2024-05-12 Wieczór.md", '---\ntitle: ""\n---\nTreść.').title, "");
  // Data w nazwie pliku liczy się także wtedy, gdy plik ma nagłówek bez daty…
  assert.deepEqual(parseTextFile("2024-05-12 Wieczór.md", "---\ntags: [sen]\n---\nTreść."), { title: "Wieczór", text: "Treść.", date: "2024-05-12", tags: ["sen"] });
  // …ale nie w pliku zapisanym przez Skrybę: tam wszystko mówi nagłówek, a tytuł mógł po prostu zaczynać się od daty.
  assert.equal(parseTextFile("2024-05-12 Wieczór.md", '---\nid: "a"\ntitle: "2024-05-12 Wieczór"\nshelf: "S"\nrevisions: 1\nupdated: 2026-12-01T08:00:00.000Z\n---\nTreść.').date, null);
});

test("daty i godziny zapisane po polsku", () => {
  const read = (header: string, name = "wpis.md") => parseTextFile(name, `---\n${header}\n---\nTreść.`);
  assert.equal(read("date: 12.05.2024").date, "2024-05-12");
  assert.equal(read("date: 2.5.2024").date, "2024-05-02");
  assert.equal(read("date: 12-05-2024").date, "2024-05-12");
  assert.equal(read("date: 12/05/2024").date, "2024-05-12");
  assert.equal(read("date: 2024/05/12").date, "2024-05-12");
  assert.equal(read("date: 12 maja 2024").date, "2024-05-12");
  assert.equal(read("date: 31.02.2024").date, null);
  assert.deepEqual([read("date: 12.05.2024 7:05").date, read("date: 12.05.2024 7:05").time], ["2024-05-12", "07:05"]);
  assert.equal(read("date: 2024-05-12\ntime: 7:30").time, "07:30");
  assert.equal(read("date: 2024-05-12\ntime: 7.30").time, "07:30");
  assert.equal(read("date: 2024-05-12\ntime: 21:30:15").time, "21:30");
  assert.equal(read("date: 2024-05-12\ntime: 24:10").time, undefined);
  assert.deepEqual(parseTextFile("12.05.2024 Wieczór.md", "Padało."), { title: "Wieczór", text: "Padało.", date: "2024-05-12", tags: [] });
  assert.deepEqual(parseTextFile("3 kwietnia 2024 – spacer.txt", "Słońce."), { title: "spacer", text: "Słońce.", date: "2024-04-03", tags: [] });
  // Liczba, która tylko zaczyna się jak data, zostaje tytułem.
  assert.equal(parseTextFile("1984.md", "Treść.").title, "1984");
  assert.deepEqual(parseTextFile("2024-05-12a.md", "Treść."), { title: "2024-05-12a", text: "Treść.", date: null, tags: [] });
});

test("dziwny plik nie zatrzymuje czytania: długie ciągi odstępów i krzyżyków", () => {
  const spaces = " ".repeat(200_000);
  const spent = cpuMs(() => {
    assert.equal(parseTextFile("a.md", `# Tytuł${spaces}\n\nTreść.${spaces}\n${spaces}`).text, "Treść.");
    assert.equal(parseTextFile("b.md", `#${spaces}Tytuł ${"#".repeat(200_000)}${spaces}\n\nTreść.`).title, "Tytuł");
    assert.equal(parseTextFile("d.md", `---\ntitle: T\n---\n${"\n".repeat(200_000)}#${spaces}\n${spaces}`).text, "#");
    assert.equal(parseTextFile("c.md", `Treść${spaces}.${spaces}`).text, `Treść${spaces}.`);
  });
  assert.ok(spent < 2000, `czytanie zajęło ${Math.round(spent)} ms procesora`);
});

test("karta postaci albo miejsca wraca z pliku z rodzajem i innymi nazwami", () => {
  const names = ["kasjerka", 'Lena "Mroźna"', "pani Lena, ta z kantoru", "Lena: druga", "ostatnia\u2028nazwa"];
  const lib = library([
    ev("shelf.set", { shelf: "Kantor", kind: "book" }),
    ev("work.created", { workId: "lena", revisionId: "lena-r1", title: "Lena", shelf: "Kantor", date: null, text: "Kasjerka w kantorze.", origin: "editor", role: "note", card: "character", aliases: names }),
    ev("work.created", { workId: "tory", revisionId: "tory-r1", title: "Za torami", shelf: "Kantor", date: null, text: "Dzielnica.", origin: "editor", role: "note", card: "place" }),
    ev("work.created", { workId: "zasady", revisionId: "zasady-r1", title: "Zasady", shelf: "Kantor", date: null, text: "Notatka.", origin: "editor", role: "note" }),
  ]);
  const file = workFile(lib.works.lena!);
  // Rzadki znak końca wiersza w nazwie biblioteka zamieniła na odstęp, zanim nazwa trafiła do pliku.
  const kept = [...names.slice(0, 4), "ostatnia nazwa"];
  assert.match(file, /\nrole: "note"\ncard: "character"\naliases: \["kasjerka", "Lena \\"Mroźna\\"", "pani Lena, ta z kantoru", "Lena: druga", "ostatnia nazwa"\]\n/);
  const lena = parseTextFile("lena.md", file);
  assert.deepEqual([lena.role, lena.card, lena.aliases], ["note", "character", kept]);
  assert.equal(lena.text, "Kasjerka w kantorze.");
  const tory = parseTextFile("tory.md", workFile(lib.works.tory!));
  assert.deepEqual([tory.card, tory.aliases], ["place", undefined]);
  const plain = workFile(lib.works.zasady!);
  assert.doesNotMatch(plain, /\n(card|aliases):/, "zwykła notatka nie ma w pliku nowych pól");
  assert.deepEqual([parseTextFile("zasady.md", plain).card, parseTextFile("zasady.md", plain).aliases], [undefined, undefined]);
  // To, co wróciło z pliku, dziennik przyjmuje bez poprawek.
  assert.equal(validate(lib, ev("work.created", { workId: "nowa", revisionId: "nowa-r1", title: lena.title, shelf: "Kantor", date: null, text: lena.text, origin: "import", role: "note", card: lena.card, aliases: lena.aliases }), true), null);

  // Plik pisany ręcznie: polskie nazwy rodzaju, lista w wierszach albo po przecinku, granice dziennika.
  const read = (header: string) => parseTextFile("plik.md", `---\ntitle: Karta\n${header}\n---\nTreść.`);
  assert.equal(read("card: Postać").card, "character");
  assert.equal(read("card: postac").card, "character");
  assert.equal(read("card: miejsce").card, "place");
  assert.equal(read("card: Place").card, "place");
  for (const unknown of ["zwierzę", "constructor", "__proto__", "toString", ""]) assert.equal(read(`card: ${unknown}`).card, undefined, unknown);
  assert.deepEqual(read("aliases:\n  - Lenka\n  - pani Lena\n  - Lenka").aliases, ["Lenka", "pani Lena"]);
  assert.deepEqual(read("aliases: Lenka,  pani   Lena , ").aliases, ["Lenka", "pani Lena"]);
  assert.equal(read("aliases: []").aliases, undefined);
  const many = read(`aliases: [${Array.from({ length: 40 }, (_, index) => `n${index}`).join(", ")}, ${"x".repeat(300)}]`).aliases ?? [];
  assert.equal(many.length, 20);
  assert.equal(read(`aliases: [${"x".repeat(300)}]`).aliases?.[0]?.length, 100);
  assert.equal(validate(lib, ev("work.updated", { workId: "lena", aliases: many }), true), null);

  // Sam wiersz „card:” nie robi z początku tekstu nagłówka: to może być treść autora.
  const scene = "---\ncard: joker\n---\nReszta sceny.";
  assert.equal(parseTextFile("scena.md", scene).text, scene);
  assert.equal(parseTextFile("scena.md", scene).card, undefined);
});

test("początek tekstu, który tylko wygląda jak nagłówek pliku, zostaje treścią", () => {
  const scenes = "---\nPierwsza scena. Uwaga: z dwukropkiem.\n---\nDruga scena.";
  assert.equal(parseTextFile("sceny.md", scenes).text, scenes);
  const dialogue = "---\nAnna: Dzień dobry.\nJan: Cześć.\n---\nKoniec sceny.";
  assert.equal(parseTextFile("dialog.md", dialogue).text, dialogue);
  const open = "---\ntitle: Bez zamknięcia\n\nTreść dalej.";
  assert.equal(parseTextFile("otwarty.md", open).text, open);
  const link = "---\ntitle: Tak\nhttps://example.com/strona\n---\nTreść.";
  assert.equal(parseTextFile("link.md", link).text, link);
  const rule = "---\n\nSam znak przerwy na początku.";
  assert.equal(parseTextFile("przerwa.md", rule).text, rule);
  // Zamknięciem jest cały wiersz: `---` w środku wiersza nagłówka nie kończy.
  assert.equal(parseTextFile("plik.md", "---\ntitle: Raz --- dwa\n---\nTreść.").title, "Raz --- dwa");
  // Pusty nagłówek nie ma żadnego znanego klucza, więc nie jest nagłówkiem.
  assert.equal(parseTextFile("plik.md", "---\n---\nTreść.").text, "---\n---\nTreść.");
});

test("pola z pliku mieszczą się w limitach biblioteki", () => {
  const read = parseTextFile(`${"n".repeat(400)}.md`, `---\nsynopsis: "${"s".repeat(5000)}"\nplace: "${"p".repeat(400)}"\ntags: [${Array.from({ length: 150 }, (_, i) => `t${i}`).join(", ")}, ${"x".repeat(400)}]\nshelf: "${"z".repeat(400)}"\n---\nTreść.`);
  assert.equal(read.title.length, 300);
  assert.equal(read.synopsis?.length, 4000);
  assert.equal(read.place?.length, 300);
  assert.equal(read.shelf?.length, 300);
  assert.equal(read.tags.length, 100);
  const lib = library([ev("work.created", { workId: "w", revisionId: "r", title: read.title, shelf: read.shelf ?? "", date: read.date, text: read.text, origin: "import", ...(read.place ? { place: read.place } : {}) })]);
  assert.equal(validate(lib, ev("work.updated", { workId: "w", tags: read.tags, synopsis: read.synopsis ?? "" }), true), null);
});

const p = (inner: string, props = "") => `<w:p w:rsidR="00A1">${props ? `<w:pPr>${props}</w:pPr>` : ""}${inner}</w:p>`;
const r = (text: string, props = "") => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;

test("dokument Worda staje się Markdownem: nagłówki, wyróżnienia, listy i cytaty", () => {
  const xml = `<?xml version="1.0"?><w:document><w:body>${[
    p(r("Latarnia"), '<w:pStyle w:val="Title"/>'),
    p(r("Rozdział "), '<w:pStyle w:val="Nagwek1"/><w:rPr><w:b/></w:rPr>') ,
    p(`${r("Rano była ")}${r("gęsta ", "<w:b/><w:bCs/>")}${r("mgła", "<w:b/>")}${r(" i ")}${r("cisza", "<w:i/>")}${r(".")}`),
    "<w:p/>",
    '<w:p w:rsidR="00B2"/>',
    p(`${r("Wers pierwszy")}<w:r><w:br/></w:r>${r("wers drugi")}<w:r><w:br w:type="page"/></w:r>`),
    p(r("raz"), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    p(r("dwa"), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    p(r("Mądre słowa."), '<w:pStyle w:val="Cytat"/>'),
    p(`${r("A &amp; B &lt;3 &#261; 2 * 3")}${r("nie pogrubione", '<w:b w:val="0"/><w:i w:val="false"/>')}`),
    p(`<w:r><w:rPr><w:rStyle w:val="Uwydatnienie"/></w:rPr><w:t>styl</w:t></w:r><w:del><w:r><w:delText>skreślone</w:delText></w:r></w:del>${r("oba", "<w:b/><w:i/>")}`),
    p(r("Podrozdział"), '<w:outlineLvl w:val="1"/>'),
    "<w:sectPr/>",
  ].join("")}</w:body></w:document>`;
  assert.equal(
    docxToMarkdown(xml),
    [
      "# Latarnia",
      "## Rozdział",
      // Dwa puste akapity z rzędu to jeden odstęp: dodatkowy pusty wiersz.
      "Rano była **gęsta mgła** i *cisza*.\n",
      "Wers pierwszy\nwers drugi",
      "- raz\n- dwa",
      "> Mądre słowa.",
      "A & B <3 ą 2 \\* 3nie pogrubione",
      "*styl****oba***",
      "### Podrozdział",
    ].join("\n\n"),
  );
  // Bez tytułu dokumentu nagłówki zostają na swoich stopniach: jedyny pierwszego stopnia jest wtedy tytułem tekstu.
  assert.equal(docxToMarkdown(`<w:body>${p(r("Rozdział"), '<w:pStyle w:val="Heading1"/>')}${p(r("Scena"), '<w:pStyle w:val="Heading2"/>')}${p(r("Głęboko"), '<w:pStyle w:val="Heading6"/>')}</w:body>`), "# Rozdział\n\n## Scena\n\n###### Głęboko");
  assert.equal(docxToMarkdown(`<w:body>${p(r("Tytuł"), '<w:pStyle w:val="Tytu"/>')}${p(r("Głęboko"), '<w:pStyle w:val="Heading6"/>')}</w:body>`), "# Tytuł\n\n###### Głęboko");
  // Tytuł dokumentu staje się tytułem tekstu, a rozdziały zostają w treści.
  const read = parseTextFile("plik.docx", docxToMarkdown(xml));
  assert.equal(read.title, "Latarnia");
  assert.ok(read.text.startsWith("## Rozdział\n\nRano była"));
  assert.equal(docxToMarkdown("<w:document><w:body></w:body></w:document>"), "");
  // Pole tekstowe zapisane w dwóch formatach nie powtarza treści.
  assert.equal(docxToMarkdown(`<w:body>${p(`<mc:AlternateContent><mc:Choice>${r("raz")}</mc:Choice><mc:Fallback>${r("raz")}</mc:Fallback></mc:AlternateContent>`)}</w:body>`), "raz");
});

test("dokument Worda: tekst za polem tekstowym nie ginie, a gwiazdki między scenami zostają przerwą", () => {
  // Pole tekstowe jest zakotwiczone w zdaniu: jego akapity leżą wewnątrz akapitu, który ma jeszcze dalszy ciąg.
  const box = `<w:r><mc:AlternateContent><mc:Choice><w:drawing><wps:txbx><w:txbxContent>${p(r("Na marginesie."))}${p(r("Drugi dopisek."))}</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(r("Na marginesie."))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
  const xml = `<w:document><w:body>${[
    p(`${r("Początek zdania ")}${box}${r("i jego koniec.")}`),
    p(r("***"), '<w:jc w:val="center"/>'),
    p(`${r("* ")}${r("* *", "<w:b/>")}`),
    p(r("Po przerwie 2 * 3 * 4.")),
    "<w:tbl><w:tr><w:tc>" + p(r("komórka")) + "</w:tc></w:tr></w:tbl>",
  ].join("")}</w:body></w:document>`;
  assert.equal(docxToMarkdown(xml), ["Na marginesie.", "Drugi dopisek.", "Początek zdania i jego koniec.", "***", "***", "Po przerwie 2 \\* 3 \\* 4.", "komórka"].join("\n\n"));
  // Lista zrobiona stylem nie ma numeracji w akapicie; zero w numeracji znaczy, że akapit listą nie jest.
  const styled = (text: string, style: string) => p(r(text), `<w:pStyle w:val="${style}"/>`);
  assert.equal(
    docxToMarkdown(`<w:body>${[styled("lupa", "ListBullet"), styled("sprężyny", "Listapunktowana2"), styled("otworzyć", "ListNumber"), styled("słuchać", "Listanumerowana"), p(r("zwykły"), '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>'), styled("od nowa", "ListNumber")].join("")}</w:body>`),
    "- lupa\n- sprężyny\n\n1. otworzyć\n2. słuchać\n\nzwykły\n\n1. od nowa",
  );
  // Akapit bez zamknięcia (uszkodzony plik) też oddaje to, co w nim było.
  assert.equal(docxToMarkdown(`<w:body>${p(r("Cały."))}<w:p>${r("Urwany")}</w:body>`), "Cały.\n\nUrwany");
});

test("dokument Worda: przypisy, obrazy i tabele są policzone, bo w tekście ich nie będzie", () => {
  const note = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="2"/></w:r>';
  const picture = '<w:r><mc:AlternateContent><mc:Choice><w:drawing><pic:pic xmlns:pic="x"><pic:blipFill/></pic:pic></w:drawing></mc:Choice><mc:Fallback><w:pict><v:imagedata r:id="rId5"/></w:pict></mc:Fallback></mc:AlternateContent></w:r>';
  const xml = `<w:document><w:body>${p(`${r("Zdanie")}${note}${r(" i drugie")}<w:r><w:endnoteReference w:id="1"/></w:r>${picture}`)}<w:tbl><w:tr><w:tc>${p(r("komórka"))}</w:tc></w:tr></w:tbl></w:body></w:document>`;
  assert.deepEqual(docxOmissions(xml), { notes: 2, images: 1, tables: 1, gaps: 0 });
  assert.equal(docxToMarkdown(xml), "Zdanie i drugie\n\nkomórka");
  assert.deepEqual(docxOmissions(`<w:document><w:body>${p(r("Sam tekst."))}</w:body></w:document>`), { notes: 0, images: 0, tables: 0, gaps: 0 });
  // Starszy zapis obrazu, bez drugiego formatu obok.
  assert.deepEqual(docxOmissions(`<w:body>${p('<w:r><w:pict><v:shape><v:imagedata r:id="rId1"/></v:shape></w:pict></w:r>')}</w:body>`), { notes: 0, images: 1, tables: 0, gaps: 0 });
});

test("dokument Worda: puste akapity zostają odstępem, a u autora, który stawia je wszędzie — zwykłym akapitem", () => {
  const empty = p("");
  const scenes = `<w:body>${[p(r("Scena pierwsza.")), p(r("Jej dalszy ciąg.")), empty, p(r("Scena druga.")), "<w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc>" + p(r("komórka")) + "</w:tc></w:tr></w:tbl>", empty].join("")}</w:body>`;
  assert.deepEqual(readDocx(scenes), { text: "Scena pierwsza.\n\nJej dalszy ciąg.\n\n\nScena druga.\n\nkomórka", lost: { notes: 0, images: 0, tables: 1, gaps: 1 } });
  // Enter dwa razy po każdym akapicie: odstępem jest dopiero drugi pusty akapit z rzędu.
  const spaced = `<w:body>${["Raz.", "Dwa.", "Trzy.", "Cztery.", "Pięć."].map((text) => p(r(text)) + empty).join("")}${empty}${p(r("Po przerwie."))}</w:body>`;
  assert.deepEqual(readDocx(spaced), { text: "Raz.\n\nDwa.\n\nTrzy.\n\nCztery.\n\nPięć.\n\n\nPo przerwie.", lost: { notes: 0, images: 0, tables: 0, gaps: 1 } });
});

test("dokument Worda: listy numerowane z przycisku, śledzenie zmian, inicjał i pusty znacznik tekstu", () => {
  const numbering = [
    '<w:numbering>',
    '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>',
    '<w:abstractNum w:abstractNumId="1" w15:restartNumberingAfterBreak="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>',
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
    '<w:num w:numId="2" w16cid:durableId="7"><w:abstractNumId w:val="1"/></w:num>',
    "</w:numbering>",
  ].join("");
  const item = (text: string, list: number, level = 0) => p(r(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`);
  const lists = `<w:body>${[item("lupa", 1), item("sprężyny", 1), item("otworzyć", 2), item("słuchać", 2), item("uważnie", 2, 1), item("nieznana", 9)].join("")}</w:body>`;
  assert.equal(docxToMarkdown(lists, numbering), "- lupa\n- sprężyny\n\n1. otworzyć\n2. słuchać\n\n- uważnie\n- nieznana");
  // Bez pliku numeracji nie wiadomo, która lista ma liczby: wszystkie wchodzą z myślnikami.
  assert.equal(docxToMarkdown(lists), "- lupa\n- sprężyny\n- otworzyć\n- słuchać\n- uważnie\n- nieznana");

  const tracked = `<w:body>${[
    // Dawny krój (kursywa) zapisany w śledzeniu zmian nie wraca; „off” wyłącza pogrubienie.
    p(`<w:r><w:rPr><w:b/><w:rPrChange w:id="1" w:author="A"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>pogrubione</w:t></w:r>${r(" i zwykłe", '<w:b w:val="off"/>')}`),
    // Akapit przeniesiony gdzie indziej jest w dokumencie dwa razy: zostaje w nowym miejscu.
    p(`<w:moveFromRangeStart w:id="3" w:name="move1"/><w:moveFrom w:id="4" w:author="A">${r("Przeniesione zdanie.")}</w:moveFrom><w:moveFromRangeEnd w:id="3"/>`, '<w:rPr><w:moveFrom w:id="2" w:author="A"/></w:rPr>'),
    p(`<w:moveTo w:id="5" w:author="A">${r("Przeniesione zdanie.")}</w:moveTo>`),
    p(r("W"), '<w:framePr w:dropCap="drop" w:lines="3" w:wrap="around"/>'),
    p(r("ieczorem zapalił lampę.")),
    p(`<w:r><w:t xml:space="preserve"/></w:r>${r("Po pustym znaczniku.")}`),
  ].join("")}</w:body>`;
  assert.equal(docxToMarkdown(tracked), ["**pogrubione** i zwykłe", "Przeniesione zdanie.", "Wieczorem zapalił lampę.", "Po pustym znaczniku."].join("\n\n"));

  // Zapis zastępczy w zapisie zastępczym (pole tekstowe w polu tekstowym) nie zostawia połowy siebie.
  const inner = `<mc:AlternateContent><mc:Choice>${r("środek")}</mc:Choice><mc:Fallback>${r("środek")}</mc:Fallback></mc:AlternateContent>`;
  const nested = `<w:body>${p(`<mc:AlternateContent><mc:Choice>${r("ramka ")}${inner}</mc:Choice><mc:Fallback>${r("ramka ")}${inner}${r(" ogon")}</mc:Fallback></mc:AlternateContent>${r(" i reszta")}`)}</w:body>`;
  assert.equal(docxToMarkdown(nested), "ramka środek i reszta");
});

const blob = (sha: string) => ({ sha: sha.repeat(64), mime: "image/jpeg", size: 10, name: `${sha}.jpg` });

test("oryginał tekstu: zapiski ze zdjęciem albo nagraniem odłożone do tego tekstu", () => {
  const lib = library([
    ev("work.created", { workId: "w1", revisionId: "w1r1", title: "Wpis", shelf: "Dziennik", date: "2024-05-12", text: "Treść.", origin: "capture" }),
    ev("work.created", { workId: "w2", revisionId: "w2r1", title: "Drugi", shelf: "Dziennik", date: "2024-05-13", text: "Treść.", origin: "capture" }),
    // Seria trzech kartek: pierwszy zapisek trzyma wszystkie, wydzielony swoje, a trzeci, bez stron, całą serię.
    ev("capture.added", { captureId: "s", kind: "photo", text: "", blobs: [blob("a"), blob("b"), blob("c")], split: true }, "2026-12-10T08:00:00.000Z"),
    ev("capture.added", { captureId: "s2", kind: "photo", text: "", blobs: [blob("b")], from: "s" }, "2026-12-10T08:01:00.000Z"),
    ev("capture.added", { captureId: "s3", kind: "photo", text: "", blobs: [blob("a"), blob("b"), blob("c")], from: "s" }, "2026-12-10T08:02:00.000Z"),
    ev("capture.added", { captureId: "v", kind: "audio", text: "", blobs: [{ ...blob("d"), mime: "audio/mp4" }] }, "2026-12-09T08:00:00.000Z"),
    ev("capture.added", { captureId: "t", kind: "text", text: "Z klawiatury.", blobs: [] }, "2026-12-08T08:00:00.000Z"),
    ev("capture.added", { captureId: "waiting", kind: "photo", text: "", blobs: [blob("e")] }, "2026-12-11T08:00:00.000Z"),
    ev("capture.filed", { captureId: "s", workId: "w1" }),
    ev("capture.filed", { captureId: "s3", workId: "w1" }),
    ev("capture.filed", { captureId: "v", workId: "w1" }),
    ev("capture.filed", { captureId: "t", workId: "w1" }),
    ev("capture.filed", { captureId: "s2", workId: "w2" }),
  ]);
  assert.deepEqual(sourcesOf(lib, "w1").map((source) => [source.capture.id, source.shared]), [["v", false], ["s", true], ["s3", true]]);
  assert.deepEqual(sourcesOf(lib, "w2").map((source) => [source.capture.id, source.shared]), [["s2", false]]);
  assert.deepEqual(sourcesOf(lib, "nie ma"), []);
  // Seria, z której nic nie wydzielono, należy w całości do jednego tekstu.
  const whole = library([
    ev("work.created", { workId: "w1", revisionId: "w1r1", title: "Wpis", shelf: "Dziennik", date: null, text: "Treść.", origin: "capture" }),
    ev("capture.added", { captureId: "s", kind: "photo", text: "", blobs: [blob("a"), blob("b")], split: true }),
    ev("capture.filed", { captureId: "s", workId: "w1" }),
  ]);
  assert.deepEqual(sourcesOf(whole, "w1").map((source) => source.shared), [false]);

  // Drugie urządzenie odrzuciło zapisek tuż po odłożeniu: tekst już z niego powstał, więc kartka zostaje
  // jego oryginałem, także gdy zapisek wróci do „Zebranych”. Odchodzi dopiero z zapiskiem odłożonym gdzie indziej.
  const discarded = apply(whole, ev("capture.discarded", { captureId: "s" }));
  assert.equal(discarded.captures.s?.status, "discarded");
  assert.deepEqual(sourcesOf(discarded, "w1").map((source) => source.capture.id), ["s"]);
  const restored = apply(discarded, ev("capture.restored", { captureId: "s" }));
  assert.notEqual(restored.captures.s?.status, "filed");
  assert.deepEqual(sourcesOf(restored, "w1").map((source) => source.capture.id), ["s"]);
  const other = apply(restored, ev("work.created", { workId: "w9", revisionId: "w9r1", title: "Inny", shelf: "Dziennik", date: null, text: "Treść.", origin: "capture" }));
  const moved = apply(other, ev("capture.filed", { captureId: "s", workId: "w9" }));
  assert.deepEqual(sourcesOf(moved, "w1"), []);
  assert.deepEqual(sourcesOf(moved, "w9").map((source) => source.capture.id), ["s"]);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Engine } from "../src/engine.ts";
import { htmlToMarkdown, parseEntry, planJournalImport } from "../src/import/apple-journal.ts";
import { type Change, planGitImport } from "../src/import/git-history.ts";
import { plainForm, sectionUnits, similarity } from "../src/import/markdown.ts";
import { type NotePage, parseNoteDate, parsePage, planNoteImport } from "../src/import/onenote.ts";
import { Store } from "../src/store.ts";

function library(dir = fs.mkdtempSync(path.join(os.tmpdir(), "skryba-import-"))): { engine: Engine; store: Store } {
  const store = new Store(dir);
  return { engine: new Engine(store), store };
}

const options = { sourceId: "probne", split: ["Sny/", "Poradnik.md"], rootShelf: "Opowiadania", headAt: "2024-05-01T10:00:00.000Z" };

test("nagłówki z datą dają osobne utwory z datą i tytułem", () => {
  const { preamble, sections } = sectionUnits("# Sny 2015\n\nWstęp.\n\n## 17.10.2015: Latarnia\n\nPierwszy.\n\n## 3.1.2016 Bez dwukropka\n\nDrugi.\n");
  assert.equal(preamble, "Wstęp.");
  assert.deepEqual(
    sections.map((s) => [s.date, s.title, s.text]),
    [
      ["2015-10-17", "Latarnia", "Pierwszy."],
      ["2016-01-03", "Bez dwukropka", "Drugi."],
    ],
  );
});

test("historia utworu idzie za tytułem, nie za ścieżką pliku", () => {
  const changes: Change[] = [
    { at: "2020-01-01T10:00:00.000Z", subject: "Początek", path: "stare/01.rozdzial.md", content: "# Latarnik\n\nStał na brzegu." },
    { at: "2021-06-01T10:00:00.000Z", subject: "Przeniesienie", path: "src/Latarnik.md", content: "# Latarnik\n\nStał na brzegu." },
    { at: "2022-03-01T10:00:00.000Z", subject: "Dalszy ciąg", path: "src/Latarnik.md", content: "# Latarnik\n\nStał na brzegu i czekał." },
  ];
  const plan = planGitImport([{ path: "Latarnik.md", content: "# Latarnik\n\nStał na brzegu i czekał.\n" }], changes, options);
  assert.equal(plan.works, 1);
  assert.equal(plan.revisions, 2, "przeniesienie bez zmiany treści nie jest wersją");
  const { engine, store } = library();
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  const work = Object.values(engine.state.works)[0];
  assert.equal(work?.title, "Latarnik");
  assert.equal(work?.shelf, "Opowiadania");
  assert.equal(work?.date, "2020-01-01");
  assert.equal(work?.text, "Stał na brzegu i czekał.");
  assert.deepEqual(
    store.revisions(work?.id ?? "").map((r) => [r.at, r.note]),
    [
      ["2022-03-01T10:00:00.000Z", "Dalszy ciąg"],
      ["2020-01-01T10:00:00.000Z", "Początek"],
    ],
  );
  store.close();
});

test("zmiana tytułu w pliku nie zrywa historii, jeśli nazwa pliku została", () => {
  const changes: Change[] = [{ at: "2019-01-01T10:00:00.000Z", subject: "Szkic", path: "Pomysły/Wyspa.md", content: "# Wyspa\n\nPusta." }];
  const plan = planGitImport([{ path: "Pomysły/Wyspa.md", content: "# Wyspa, której nie ma\n\nPusta i cicha.\n" }], changes, options);
  assert.equal(plan.works, 1);
  assert.equal(plan.revisions, 2);
  const created = plan.events.find((e) => e.type === "work.created");
  assert.equal(created?.type === "work.created" ? created.payload.title : "", "Wyspa, której nie ma");
  assert.equal(created?.at, "2019-01-01T10:00:00.000Z");
});

test("plik dzielony na sekcje: każda sekcja ma własną historię, także z czasów osobnego pliku", () => {
  const head = "# Sny\n\n## 17.10.2015: Latarnia\n\nŚwieciła na zielono.\n\n## 20.10.2015: Most\n\nMost bez końca.\n";
  const changes: Change[] = [
    { at: "2015-10-18T08:00:00.000Z", subject: "Sen", path: "Latarnia.md", content: "# Latarnia\n\nŚwieciła." },
    { at: "2015-10-21T08:00:00.000Z", subject: "Dwa sny", path: "Sny/2015.md", content: "# Sny\n\n## 17.10.2015: Latarnia\n\nŚwieciła na zielono.\n\n## 20.10.2015: Most\n\nMost." },
    { at: "2015-11-01T08:00:00.000Z", subject: "Poprawka", path: "Sny/2015.md", content: head },
  ];
  const plan = planGitImport([{ path: "Sny/2015.md", content: head }], changes, options);
  assert.equal(plan.works, 2);
  const { engine, store } = library();
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  const works = Object.values(engine.state.works);
  const lantern = works.find((w) => w.title === "Latarnia");
  const bridge = works.find((w) => w.title === "Most");
  assert.equal(lantern?.shelf, "Sny");
  assert.equal(lantern?.date, "2015-10-17");
  assert.equal(store.revisions(lantern?.id ?? "").length, 2);
  assert.equal(bridge?.text, "Most bez końca.");
  assert.equal(store.revisions(bridge?.id ?? "").length, 2);
  store.close();
});

test("ponowny import niczego nie dubluje", () => {
  const files = [{ path: "Latarnik.md", content: "# Latarnik\n\nStał na brzegu.\n" }];
  const changes: Change[] = [{ at: "2020-01-01T10:00:00.000Z", subject: "Początek", path: "Latarnik.md", content: files[0]?.content ?? "" }];
  const { engine, store } = library();
  engine.dispatch(planGitImport(files, changes, options).events, false);
  const seq = engine.snapshot().seq;
  const again = engine.dispatch(planGitImport(files, changes, options).events, false);
  assert.deepEqual(again.rejected, []);
  assert.equal(engine.snapshot().seq, seq);
  assert.equal(Object.keys(engine.state.works).length, 1);
  store.close();
});

const CSS = "<style>span.s1 {font-weight: bold} span.s2 {font-style: italic} span.s3 {font-size: 17px}</style>";
function entryHtml(title: string, body: string): string {
  return `<html><head>${CSS}</head><body><div class='pageHeader'>Sobota</div><div class='title'>${title}</div><div class='bodyText'>${body}</div></body></html>`;
}

test("treść wpisu z dziennika staje się Markdownem", () => {
  const html =
    '<p class="p1"><span class="s3">Zwykły </span><span class="s1">mocny</span><span class="s3"> i </span><span class="s2">pochyły </span>tekst &amp; znak.</p>' +
    '<p class="p1">Wers pierwszy<br>wers drugi</p>' +
    '<blockquote><p class="p1">Cytat.</p></blockquote>' +
    "<ul><li><p>jeden</p></li><li><p>dwa</p></li></ul><ol><li>raz</li><li>dwa</li></ol>";
  assert.equal(
    htmlToMarkdown(html, CSS),
    "Zwykły **mocny** i *pochyły* tekst & znak.\n\nWers pierwszy\nwers drugi\n\n> Cytat.\n\n- jeden\n- dwa\n\n1. raz\n2. dwa",
  );
});

test("wpis: data z nazwy pliku, tytuł i zdjęcia z treści", () => {
  const entry = parseEntry("2025-03-04_Latarnia.html", entryHtml("Latarnia", '<p>Świeci.</p><img src="../Resources/ABC%20DEF.jpeg">'));
  assert.deepEqual(entry, { file: "2025-03-04_Latarnia.html", date: "2025-03-04", title: "Latarnia", text: "Świeci.", images: ["ABC DEF.jpeg"] });
  assert.equal(parseEntry("notatki.html", "<body></body>"), null);
});

test("wpisy dziennika łączą się z utworami już obecnymi w bibliotece", () => {
  const { engine, store } = library();
  const head = "# Sny\n\n## 17.10.2015: Latarnia\n\nŚwieciła na zielono nad wodą.\n\n## 20.10.2015: Most\n\nMost bez końca prowadził w mgłę.\n";
  engine.dispatch(planGitImport([{ path: "Sny/2015.md", content: head }], [], options).events, false);

  const entries = [
    parseEntry("2015-10-17_Latarnia.html", entryHtml("Latarnia", "<p>Świeciła na <span class='s2'>zielono</span> nad wodą.</p>")),
    parseEntry("2015-10-20_Most.html", entryHtml("Most", "<p>Most bez końca prowadził w mgłę. A za mgłą był dom.</p>")),
    parseEntry("2025-01-02_List.html", entryHtml("List", "<p>Nowy wpis.</p>")),
    parseEntry("2025-01-03.html", entryHtml("", "")),
  ].filter((e) => e !== null);
  const journal = { shelf: "Dziennik", now: "2026-12-20T12:00:00.000Z", attach: () => null };

  const plan = planJournalImport(entries, engine.state, journal);
  assert.deepEqual(
    { created: plan.created, revised: plan.revised, unchanged: plan.unchanged, empty: plan.empty },
    { created: 1, revised: 1, unchanged: 1, empty: 1 },
  );
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  const works = Object.values(engine.state.works);
  assert.equal(works.length, 3);
  const bridge = works.find((w) => w.title === "Most");
  assert.match(bridge?.text ?? "", /za mgłą był dom/);
  assert.equal(bridge?.conflict ?? null, null, "nowa wersja z dziennika nie jest rozjazdem");
  assert.equal(store.revisions(bridge?.id ?? "").length, 2);
  assert.equal(works.find((w) => w.title === "List")?.shelf, "Dziennik");

  const again = planJournalImport(entries, engine.state, journal);
  assert.deepEqual({ created: again.created, revised: again.revised, unchanged: again.unchanged }, { created: 0, revised: 0, unchanged: 3 });
  store.close();
});

test("zbiory dostają rodzaj: sekcje z datami to dziennik, --book to książka w kolejności plików", () => {
  const { engine, store } = library();
  const files = [
    { path: "Sny/2015.md", content: "# Sny\n\n## 17.10.2015: Latarnia\n\nŚwieciła.\n\n## 20.10.2015: Most\n\nProwadził w mgłę.\n" },
    { path: "Powieść/01 Początek.md", content: "# Początek\n\nZaczęło się w poniedziałek.\n" },
    { path: "Powieść/02 Środek.md", content: "# Środek\n\nPotem było gorzej.\n" },
    { path: "Luźne.md", content: "# Luźne\n\nJedno zdanie.\n" },
  ];
  const plan = planGitImport(files, [], { ...options, split: ["Sny/"], books: ["Powieść"] });
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  const shelves = engine.state.shelves;
  assert.equal(shelves.Sny?.kind, "journal");
  assert.equal(shelves.Powieść?.kind, "book");
  assert.equal(shelves.Opowiadania?.kind, "collection");
  const titles = (shelves.Powieść?.outline ?? []).map((item) => ("work" in item ? engine.state.works[item.work]?.title : null));
  assert.deepEqual(titles, ["Początek", "Środek"]);

  // rodzaj ustawiony przez autora nie jest nadpisywany przy ponownym imporcie
  engine.dispatch([{ id: "ręcznie", at: "2026-12-20T12:00:00.000Z", device: "test", type: "shelf.set", payload: { shelf: "Sny", kind: "collection" } }], false);
  const known = new Set(Object.values(engine.state.shelves).filter((s) => s.kind).map((s) => s.name));
  engine.dispatch(planGitImport(files, [], { ...options, split: ["Sny/"], books: ["Powieść"], knownShelves: known }).events, false);
  assert.equal(engine.state.shelves.Sny?.kind, "collection");
  store.close();
});

test("osobny eksport jednego dziennika przenosi do niego wpisy już obecne w bibliotece", () => {
  const { engine, store } = library();
  const all = [
    parseEntry("2025-01-02_List.html", entryHtml("List", "<p>Nowy wpis.</p>")),
    parseEntry("2025-01-05_Góry.html", entryHtml("Góry", "<p>Szlak był pusty.</p>")),
  ].filter((e) => e !== null);
  const now = "2026-12-20T12:00:00.000Z";
  engine.dispatch(planJournalImport(all, engine.state, { shelf: "Dziennik", now, attach: () => null }).events, false);
  assert.equal(engine.state.shelves.Dziennik?.kind, "journal");
  assert.equal(Object.values(engine.state.works).filter((w) => w.shelf === "Dziennik").length, 2);

  const travel = all.filter((e) => e.title === "Góry");
  const plan = planJournalImport(travel, engine.state, { shelf: "Podróże", assign: true, now, attach: () => null });
  assert.deepEqual({ created: plan.created, moved: plan.moved, unchanged: plan.unchanged }, { created: 0, moved: 1, unchanged: 1 });
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  const works = Object.values(engine.state.works);
  assert.equal(works.find((w) => w.title === "Góry")?.shelf, "Podróże");
  assert.equal(works.find((w) => w.title === "List")?.shelf, "Dziennik");
  assert.equal(engine.state.shelves.Podróże?.kind, "journal");
  // bez opcji przypisania ponowny import niczego nie przenosi
  assert.equal(planJournalImport(all, engine.state, { shelf: "Dziennik", now, attach: () => null }).moved, 0);
  store.close();
});

test("podobieństwo nie zależy od znaczników i wielkości liter", () => {
  assert.equal(plainForm("> **Cisza** – i *nic*."), plainForm("cisza - i nic."));
  assert.equal(similarity("Latarnia świeciła nad wodą", "latarnia ŚWIECIŁA nad wodą"), 1);
  assert.ok(similarity("Latarnia świeciła nad wodą", "Zupełnie inna opowieść o górach") < 0.2);
});

const NOTE_PAGE = `<!DOCTYPE html><html><head><title>Latarnia</title><style>.title { color: red; }</style></head><body>
<div class="title" style="left: 48px;"><div class="container-outline"><div class="outline-element"><span style="font-size: 20pt;">Latarnia &amp; mgła</span></div>
</div><div class="container-outline"><div class="outline-element"><span>30 września 2015</span></div>
<div class="outline-element"><span>18:28</span></div></div></div>
<div class="container-outline"><div class="outline-element"><p>Pierwszy akapit z <strong style="font-weight: bold;">mocnym</strong> i <em style="font-style: italic;">cichym</em> słowem.</p></div>
<div class="outline-element"><p></p></div>
<ul class="tagged-list"><li class="outline-element"><span><span aria-checked="true" class="note-tag-icon -checkbox" role="checkbox"><svg><title>Checked</title><path d="M0 0"/></svg></span>Zapalić lampę</span>
<ol class="list-0"><li class="outline-element"><span>Nalać nafty</span></li><li class="outline-element"><span>Przyciąć knot<br>równo</span></li></ol></li>
<li class="outline-element"><span><span aria-checked="false" class="note-tag-icon -checkbox" role="checkbox"><svg><title>Unchecked</title></svg></span>Zgasić o świcie</span></li></ul>
<div class="outline-element"><table><tr><td><div class="outline-element"><p>Pora</p></div></td><td><p>Co widać</p></td></tr><tr><td><p>Noc</p></td><td><p>Statek<br>i mgłę</p></td></tr></table></div>
<div class="outline-element"><p>Zobacz <a href="https://example.org/latarnie">spis latarni</a>.</p></div>
<div class="outline-element"><p><em style="font-style: italic;">„Świeci gr</em><em style="font-style: italic;">ó</em><em style="font-style: italic;">b latarnika”</em> i <strong>mocne </strong><strong>sł</strong><strong>owo</strong><em>.</em></p></div></div>
<script>window.parent.postMessage(window.location.href, '*');</script></body></html>`;

test("strona OneNote z one2html: tytuł, data, akapity, listy z polami wyboru, tabela i odnośnik", () => {
  const page = parsePage(NOTE_PAGE);
  assert.ok(page);
  assert.equal(page.title, "Latarnia & mgła");
  assert.equal(page.date, "2015-09-30");
  assert.equal(
    page.text,
    [
      "Pierwszy akapit z **mocnym** i *cichym* słowem.",
      "",
      "- [x] Zapalić lampę",
      "  1. Nalać nafty",
      "  2. Przyciąć knot",
      "     równo",
      "- [ ] Zgasić o świcie",
      "",
      "| Pora | Co widać |",
      "| --- | --- |",
      "| Noc | Statek / i mgłę |",
      "",
      "Zobacz [spis latarni](https://example.org/latarnie).",
      "",
      "*„Świeci grób latarnika”* i **mocne słowo***.*",
    ].join("\n"),
  );
  // Spis stron sekcji nie ma nagłówka strony, więc nie jest utworem.
  assert.equal(parsePage('<html><body><nav><ul><li><a href="a.html">Latarnia</a></li></ul></nav><iframe></iframe></body></html>'), null);
  assert.deepEqual(
    ["30 września 2015", "środa, 7 październik 2015 22:59", "Wednesday, September 30, 2015", "3.1.2016", "2016-09-11", "bez daty"].map(parseNoteDate),
    ["2015-09-30", "2015-10-07", "2015-09-30", "2016-01-03", "2016-09-11", null],
  );
});

test("import OneNote: sekcje stają się zbiorami, powtórka i strony już obecne niczego nie dublują", () => {
  const { engine } = library();
  engine.dispatch(
    [
      { id: "e1", at: "2020-01-01T10:00:00.000Z", device: "test", type: "shelf.set", payload: { shelf: "Dziennik", kind: "journal" } },
      {
        id: "e2",
        at: "2020-01-01T10:00:00.000Z",
        device: "test",
        type: "work.created",
        payload: { workId: "w1", revisionId: "r1", title: "Mgła", shelf: "Dziennik", date: "2016-02-10", text: "Rano mgła stała nad rzeką i nie było widać mostu.", origin: "editor" },
      },
    ],
    false,
  );
  const page = (path: string, title: string, date: string | null, text: string): NotePage => ({ path, section: path.slice(0, path.lastIndexOf("/")), title, date, text });
  const pages = [
    page("Archiwum/Pamiętnik/Mgła.html", "Mgła", "2016-02-10", "Rano mgła stała nad rzeką i nie było widać mostu. Wróciłem."),
    page("Archiwum/Pamiętnik/Most.html", "Most", "2016-02-11", "Most było już widać."),
    page("Archiwum/Pamiętnik/Pusta.html", "Pusta", "2016-02-12", ""),
    page("Archiwum/Plany/Lista.html", "Lista", "2016-03-01", "- [ ] Kupić naftę"),
    page("Cele/Pierwsze.html", "Pierwsze", null, "Zapalać lampę przed zmierzchem."),
    page("Kosz/Stara.html", "Stara", "2016-01-01", "Do wyrzucenia."),
  ];
  const options = {
    sourceId: "Notes",
    shelfOf: (section: string) => (section === "Kosz" ? null : section === "Archiwum/Pamiętnik" ? "Dziennik" : (section.split("/").pop() ?? section)),
    kindOf: (shelf: string) => (shelf === "Cele" ? ("collection" as const) : ("journal" as const)),
    now: "2026-01-01T10:00:00.000Z",
  };
  const plan = planNoteImport(pages, engine.state, options);
  assert.deepEqual([plan.created, plan.present, plan.empty, plan.skipped], [3, 1, 1, 1]);
  assert.deepEqual(
    [...plan.shelves].map(([name, s]) => [name, s.kind, s.fresh, s.works, s.from, s.to]),
    [
      ["Dziennik", "journal", false, 1, "2016-02-11", "2016-02-11"],
      ["Plany", "journal", true, 1, "2016-03-01", "2016-03-01"],
      ["Cele", "collection", true, 1, null, null],
    ],
  );
  const result = engine.dispatch(plan.events, false);
  assert.equal(result.rejected.length, 0);
  const works = Object.values(engine.state.works);
  assert.equal(works.length, 4);
  assert.equal(engine.state.shelves.Cele?.kind, "collection");
  const most = works.find((w) => w.title === "Most");
  assert.deepEqual([most?.shelf, most?.date, most?.source], ["Dziennik", "2016-02-11", "OneNote: Notes/Archiwum/Pamiętnik/Most.html"]);

  const again = planNoteImport(pages, engine.state, options);
  assert.deepEqual([again.created, again.present, again.events.length], [0, 4, 0]);
});

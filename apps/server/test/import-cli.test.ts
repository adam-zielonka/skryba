import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { type AnyDraftEvent, parseTextFile } from "@skryba/core";
import { Engine } from "../src/engine.ts";
import { parseEntry, planJournalImport } from "../src/import/apple-journal.ts";
import { planGitImport } from "../src/import/git-history.ts";
import { sectionUnits } from "../src/import/markdown.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

const SCRIPTS = path.resolve(import.meta.dirname, "../scripts");
const temp = tempDir;

/** Uruchamia skrypt tak, jak robi to autor w terminalu. */
function run(script: string, args: string[], env: Record<string, string> = {}): { status: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

function entryHtml(title: string, body: string): string {
  return `<html><head></head><body><div class='pageHeader'>Sobota</div><div class='title'>${title}</div><div class='bodyText'>${body}</div></body></html>`;
}

/** Eksport Dziennika Apple na niby: katalog Entries z plikami wpisów. */
function journalExport(entries: Record<string, string | Buffer>): string {
  const dir = temp("eksport");
  fs.mkdirSync(path.join(dir, "Entries"));
  for (const [file, content] of Object.entries(entries)) fs.writeFileSync(path.join(dir, "Entries", file), content);
  return dir;
}

function eventsIn(dataDir: string): number {
  const store = new Store(dataDir);
  try {
    return [...store.after(0)].length;
  } finally {
    store.close();
  }
}

test("ponowny import Dziennika Apple nie kładzie treści z eksportu na to, co autor zmienił w Skrybie", () => {
  const store = new Store(temp("import"));
  const engine = new Engine(store);
  const entries = [parseEntry("2025-03-04_Latarnia.html", entryHtml("Latarnia", "<p>Latarnia świeciła na zielono nad wodą.</p>"))].filter((e) => e !== null);
  const options = { shelf: "Dziennik", now: "2026-12-20T12:00:00.000Z", attach: () => null, known: (revisionId: string) => store.hasRevision(revisionId) };

  const first = planJournalImport(entries, engine.state, options);
  assert.equal(first.created, 1);
  assert.deepEqual(engine.dispatch(first.events, false).rejected, []);
  const work = Object.values(engine.state.works)[0];
  assert.ok(work);

  // Autor poprawia wpis w Skrybie.
  const edit: AnyDraftEvent = {
    id: "e-poprawka",
    at: "2026-12-21T09:00:00.000Z",
    device: "telefon",
    type: "work.revised",
    payload: { workId: work.id, revisionId: "r-poprawka", baseRevisionId: work.headRevisionId, text: "Latarnia świeciła na zielono nad wodą, a potem zgasła.", origin: "editor" },
  };
  assert.deepEqual(engine.dispatch([edit], true).rejected, []);

  // Ten sam eksport jeszcze raz: nie ma w nim nic nowego, więc nie powstaje wersja „z eksportu” nad poprawką autora.
  const again = planJournalImport(entries, engine.state, options);
  assert.deepEqual({ created: again.created, revised: again.revised, unchanged: again.unchanged }, { created: 0, revised: 0, unchanged: 1 });
  assert.deepEqual(again.events.filter((event) => event.type === "work.revised"), []);
  // Bez wiedzy o wcześniejszych wersjach import uznałby eksport za nowszą wersję.
  const blind = planJournalImport(entries, engine.state, { ...options, known: undefined });
  assert.equal(blind.revised, 1, "to rozpoznanie wcześniejszych wersji chroni poprawkę");

  // Wpis naprawdę zmieniony w Dzienniku Apple nadal daje nową wersję, a poprawka autora zostaje w historii.
  const changed = [parseEntry("2025-03-04_Latarnia.html", entryHtml("Latarnia", "<p>Latarnia świeciła na zielono nad wodą i nad molem.</p>"))].filter((e) => e !== null);
  const third = planJournalImport(changed, engine.state, options);
  assert.equal(third.revised, 1);
  assert.deepEqual(engine.dispatch(third.events, false).rejected, []);
  assert.equal(store.revisions(work.id).length, 3);
  assert.ok(store.hasRevision("r-poprawka"));
  store.close();
});

test("dwie sekcje pod tym samym nagłówkiem i nagłówek z dniem, którego nie ma, dają osobne teksty", () => {
  const { sections } = sectionUnits("# Sny\n\n## 31.02.2015: Latarnia\n\nPierwszy.\n\n## 17.10.2015: Most\n\nDrugi.\n\n## 40.13.2015 Wieża\n\nTrzeci.\n");
  assert.deepEqual(
    sections.map((s) => [s.title, s.date, s.text]),
    [
      // Dnia 31 lutego nie ma: cały nagłówek zostaje tytułem, żeby zapis autora nie zniknął.
      ["31.02.2015: Latarnia", null, "Pierwszy."],
      ["Most", "2015-10-17", "Drugi."],
      ["40.13.2015 Wieża", null, "Trzeci."],
    ],
  );

  const head = "# Sny\n\n## Bez tytułu\n\nPierwszy sen o latarni.\n\n## Bez tytułu\n\nDrugi sen, zupełnie inny.\n\n## Bez tytułu\n\nTrzeci sen.\n";
  const options = { sourceId: "probne", split: ["Sny/"], rootShelf: "Opowiadania", headAt: "2024-05-01T10:00:00.000Z" };
  const plan = planGitImport([{ path: "Sny/2015.md", content: head }], [], options);
  assert.equal(plan.works, 3);
  const store = new Store(temp("import"));
  const engine = new Engine(store);
  assert.deepEqual(engine.dispatch(plan.events, false).rejected, []);
  assert.deepEqual(
    Object.values(engine.state.works)
      .map((w) => w.text)
      .sort(),
    ["Drugi sen, zupełnie inny.", "Pierwszy sen o latarni.", "Trzeci sen."],
  );
  // Powtórka importu niczego nie dokłada.
  const seq = engine.snapshot().seq;
  assert.deepEqual(engine.dispatch(planGitImport([{ path: "Sny/2015.md", content: head }], [], options).events, false).rejected, []);
  assert.equal(engine.snapshot().seq, seq);
  store.close();
});

test("import z wiersza poleceń: literówka w opcji zatrzymuje go, zanim cokolwiek powstanie", () => {
  const source = journalExport({ "2025-03-04_Latarnia.html": entryHtml("Latarnia", "<p>Świeci.</p>") });
  const data = temp("dane");

  const typo = run("import.ts", ["apple-journal", source, "--data", data, "--dryrun"]);
  assert.equal(typo.status, 1);
  assert.match(typo.err, /Nieznana opcja --dryrun/);
  assert.deepEqual(fs.readdirSync(data), [], "próba z literówką nie zakłada bazy");

  const foreign = run("import.ts", ["apple-journal", source, "--data", data, "--book", "Powieść"]);
  assert.equal(foreign.status, 1);
  assert.match(foreign.err, /--book nie dotyczy polecenia apple-journal/);

  const twice = run("import.ts", ["apple-journal", source, "--data", data, "--shelf", "A", "--shelf", "B"]);
  assert.equal(twice.status, 1);
  assert.match(twice.err, /--shelf może wystąpić tylko raz/);

  const surplus = run("import.ts", ["apple-journal", source, "drugi katalog", "--data", data]);
  assert.equal(surplus.status, 1);
  assert.match(surplus.err, /Za dużo argumentów/);

  const missing = run("import.ts", ["apple-journal", source, "--data"]);
  assert.equal(missing.status, 1);
  assert.match(missing.err, /--data wymaga wartości/);
  assert.deepEqual(fs.readdirSync(data), []);
});

test("import z wiersza poleceń: próba niczego nie zapisuje, powtórka niczego nie dubluje", () => {
  const source = journalExport({
    "2025-03-04_Latarnia.html": entryHtml("Latarnia", "<p>Latarnia świeciła na zielono.</p>"),
    "2025-03-05_Most.html": entryHtml("Most", "<p>Most bez końca.</p>"),
  });
  const data = temp("dane");

  const dry = run("import.ts", ["apple-journal", source, `--data=${data}`, "--dry-run"]);
  assert.equal(dry.status, 0, dry.err);
  assert.match(dry.out, /Nowe teksty: 2\./);
  assert.match(dry.out, /Tryb próbny/);
  assert.match(dry.out, /nie ma biblioteki Skryby; prawdziwy import założyłby tam nową/);
  assert.deepEqual(fs.readdirSync(data), [], "próba nie zakłada bazy ani nie zajmuje katalogu danych");
  // także pod ścieżką, której jeszcze nie ma (literówka w --data); po próbie nie zostaje nic również
  // w katalogu plików tymczasowych
  const typo = path.join(data, "literowka");
  const scratch = temp("tymczasowe");
  assert.equal(run("import.ts", ["apple-journal", source, `--data=${typo}`, "--dry-run"], { TMPDIR: scratch }).status, 0);
  assert.equal(fs.existsSync(typo), false);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const real = run("import.ts", ["apple-journal", source, "--data", data]);
  assert.equal(real.status, 0, real.err);
  assert.match(real.out, /Nowe teksty: 2\./);
  assert.match(real.out, /nie było jeszcze biblioteki Skryby; powstaje nowa/);
  const written = eventsIn(data);
  assert.equal(written, 3, "zbiór i dwa wpisy");
  assert.equal(fs.existsSync(path.join(data, "server.pid")), false, "po imporcie katalog jest znów wolny");

  const again = run("import.ts", ["apple-journal", source, "--data", data]);
  assert.equal(again.status, 0, again.err);
  assert.match(again.out, /Nowe teksty: 0\./);
  assert.doesNotMatch(again.out, /biblioteki Skryby/);
  assert.equal(eventsIn(data), written);

  // próba na istniejącej bibliotece liczy względem niej i dalej niczego nie dopisuje
  const dryAgain = run("import.ts", ["apple-journal", source, `--data=${data}`, "--dry-run"]);
  assert.equal(dryAgain.status, 0, dryAgain.err);
  assert.match(dryAgain.out, /Nowe teksty: 0\./);
  assert.equal(eventsIn(data), written);
});

test("polecenie po wymianie bazy nie zakłada pustej biblioteki pod pomyloną ścieżką", () => {
  const empty = temp("pomylka");
  const wrong = run("library-replaced.ts", ["--data", empty]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.err, /nie ma bazy Skryby/);
  assert.deepEqual(fs.readdirSync(empty), []);

  const source = journalExport({ "2025-03-04_Latarnia.html": entryHtml("Latarnia", "<p>Latarnia świeciła na zielono.</p>") });
  const data = temp("dane");
  assert.equal(run("import.ts", ["apple-journal", source, "--data", data]).status, 0);
  const right = run("library-replaced.ts", ["--data", data]);
  assert.equal(right.status, 0, right.err);
  assert.match(right.out, /Dziennik liczy się teraz od numeru \d+/);
});

test("plik w innym kodowaniu niż UTF-8 zatrzymuje import i jest wskazany po nazwie", () => {
  // „Żółć” zapisane w ISO-8859-2: po cichu przeczytane jako UTF-8 dałoby znaki zastępcze na stałe.
  const latin2 = Buffer.concat([Buffer.from("<html><body><div class='title'>"), Buffer.from([0xaf, 0xf3, 0xb3, 0xe6]), Buffer.from("</div><div class='bodyText'><p>Tekst.</p></div></body></html>")]);
  const source = journalExport({ "2025-03-04_Dobry.html": entryHtml("Dobry", "<p>Zażółć gęślą jaźń.</p>"), "2025-03-05_Zly.html": latin2 });
  const data = temp("dane");

  const result = run("import.ts", ["apple-journal", source, "--data", data]);
  assert.equal(result.status, 1);
  assert.match(result.err, /2025-03-05_Zly\.html nie jest zapisany w UTF-8/);
  assert.equal(eventsIn(data), 0, "także poprawny wpis nie został zapisany: import nie zostawia połowy");
});

test("repozytorium Gita: plik w złym kodowaniu zatrzymuje import, dawne wersje są tylko wyliczone", { skip: spawnSync("git", ["--version"]).status !== 0 }, () => {
  const repo = temp("repo");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Próba", "-c", "user.email=proba@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  // Pierwsza wersja w ISO-8859-2, druga poprawiona na UTF-8.
  fs.writeFileSync(path.join(repo, "Latarnik.md"), Buffer.concat([Buffer.from("# Latarnik\n\nSta"), Buffer.from([0xb3]), Buffer.from(" na brzegu.\n")]));
  git("add", ".");
  git("commit", "-q", "-m", "Początek");
  fs.writeFileSync(path.join(repo, "Latarnik.md"), "# Latarnik\n\nStał na brzegu i czekał.\n");
  git("commit", "-q", "-am", "Kodowanie");
  const data = temp("dane");

  const dry = run("import.ts", ["git", repo, "--data", data, "--dry-run"]);
  assert.equal(dry.status, 0, dry.err);
  assert.match(dry.out, /1 dawnych wersji nie jest zapisanych w UTF-8/);
  assert.match(dry.out, /:Latarnik\.md/);

  // Bieżący plik w złym kodowaniu: import staje.
  fs.writeFileSync(path.join(repo, "Wyspa.md"), Buffer.concat([Buffer.from("# Wyspa\n\nBy"), Buffer.from([0xb3, 0x61]), Buffer.from(" pusta.\n")]));
  git("add", ".");
  git("commit", "-q", "-m", "Wyspa");
  const stopped = run("import.ts", ["git", repo, "--data", data]);
  assert.equal(stopped.status, 1);
  assert.match(stopped.err, /Plik Wyspa\.md w repozytorium nie jest zapisany w UTF-8/);
  assert.equal(eventsIn(data), 0);
});

test("repozytorium Gita: raport mówi, ile tekstów jest nowych, i ostrzega przed powtórką pod inną nazwą źródła", { skip: spawnSync("git", ["--version"]).status !== 0 }, () => {
  const repo = path.join(temp("zrodlo"), "teksty");
  fs.mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Próba", "-c", "user.email=proba@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "Latarnik.md"), "# Latarnik\n\nStał na brzegu.\n");
  fs.writeFileSync(path.join(repo, "Wyspa.md"), "# Wyspa\n\nByła pusta.\n");
  git("add", ".");
  git("commit", "-q", "-m", "Początek");
  const data = temp("dane");

  const dry = run("import.ts", ["git", repo, "--data", data, "--dry-run"]);
  assert.equal(dry.status, 0, dry.err);
  assert.match(dry.out, /Tekstów: 2 \(nowych: 2, już w bibliotece: 0\)/);
  assert.doesNotMatch(dry.out, /z nowych tekstów ma zbiór i tytuł/);
  const first = run("import.ts", ["git", repo, "--data", data]);
  assert.equal(first.status, 0, first.err);
  const written = eventsIn(data);

  const again = run("import.ts", ["git", repo, "--data", data, "--dry-run"]);
  assert.match(again.out, /Tekstów: 2 \(nowych: 0, już w bibliotece: 2\)/);
  assert.match(again.out, /Tryb próbny: 0 nowych zdarzeń/);

  // To samo repozytorium w katalogu o innej nazwie: bez --source-id teksty powstałyby drugi raz.
  const copy = path.join(temp("kopia"), "teksty-kopia");
  fs.cpSync(repo, copy, { recursive: true });
  const renamed = run("import.ts", ["git", copy, "--data", data, "--dry-run"]);
  assert.match(renamed.out, /Tekstów: 2 \(nowych: 2, już w bibliotece: 0\)/);
  assert.match(renamed.out, /Uwaga: 2 z nowych tekstów ma zbiór i tytuł tekstu, który już jest w bibliotece/);
  assert.match(renamed.out, /--source-id/);

  const named = run("import.ts", ["git", copy, "--data", data, "--source-id", "teksty"]);
  assert.equal(named.status, 0, named.err);
  assert.match(named.out, /Tekstów: 2 \(nowych: 0, już w bibliotece: 2\)/);
  assert.doesNotMatch(named.out, /z nowych tekstów ma zbiór i tytuł/);
  assert.equal(eventsIn(data), written, "powtórka z tą samą nazwą źródła niczego nie dopisała");
});

test("eksport nie nadpisuje cudzego pliku i zapisuje pola tekstu w nagłówku", () => {
  const data = temp("dane");
  const store = new Store(data);
  const engine = new Engine(store);
  const at = "2026-12-20T10:00:00.000Z";
  const events: AnyDraftEvent[] = [
    { id: "x1", at, device: "test", type: "shelf.set", payload: { shelf: "Powieść", kind: "book" } },
    { id: "x2", at, device: "test", type: "work.created", payload: { workId: "w1", revisionId: "r1", title: "Latarnia", shelf: "Powieść", date: "2026-03-01", text: "Mgła zeszła nad ranem.", origin: "editor", time: "21:40", place: "Hel" } },
    { id: "x3", at, device: "test", type: "work.updated", payload: { workId: "w1", status: "draft", synopsis: "Latarnik liczy stopnie.", role: "note" } },
  ];
  assert.deepEqual(engine.dispatch(events, false).rejected, []);
  store.close();

  const out = temp("eksport");
  // Plik, który autor położył w katalogu sam, pod nazwą, którą eksport wybrałby dla tekstu.
  const first = run("export.ts", ["--data", data, "--out", out]);
  assert.equal(first.status, 0, first.err);
  const exported = fs.readdirSync(out, { recursive: true }).map(String).filter((file) => file.endsWith(".md"));
  assert.equal(exported.length, 1);
  const file = path.join(out, exported[0] ?? "");
  const text = fs.readFileSync(file, "utf8");
  for (const line of ["shelf:", "time:", "place:", "role:", "status:", "synopsis:"]) assert.ok(text.includes(line), `nagłówek ma pole ${line}`);
  assert.match(text, /Mgła zeszła nad ranem\./);

  // Drugi eksport do katalogu, w którym pod tą nazwą leży cudzy plik: zostaje nietknięty.
  const other = temp("eksport");
  const foreign = path.join(other, path.relative(out, file));
  fs.mkdirSync(path.dirname(foreign), { recursive: true });
  fs.writeFileSync(foreign, "Notatki autora, nie z eksportu.\n");
  const second = run("export.ts", ["--data", data, "--out", other]);
  assert.equal(second.status, 0, second.err);
  assert.equal(fs.readFileSync(foreign, "utf8"), "Notatki autora, nie z eksportu.\n");
  const all = fs.readdirSync(other, { recursive: true }).map(String).filter((name) => name.endsWith(".md"));
  assert.equal(all.length, 2, "tekst trafił do pliku o następnej wolnej nazwie");
});

test("eksport zapisuje cel rozdziału i limit tekstu w nagłówku pliku, a plik oddaje je takie same", () => {
  const data = temp("dane");
  const store = new Store(data);
  const engine = new Engine(store);
  const at = "2026-12-20T10:00:00.000Z";
  const made = (id: string, title: string): AnyDraftEvent => ({ id: `m-${id}`, at, device: "test", type: "work.created", payload: { workId: id, revisionId: `${id}-1`, title, shelf: "Powieść", date: null, text: `Treść: ${title}.`, origin: "editor" } });
  const events: AnyDraftEvent[] = [
    { id: "g1", at, device: "test", type: "shelf.set", payload: { shelf: "Powieść", kind: "book" } },
    made("a", "Z celem"),
    { id: "g2", at, device: "test", type: "work.updated", payload: { workId: "a", goal: 3000 } },
    made("b", "Z celem i limitem"),
    { id: "g3", at, device: "test", type: "work.updated", payload: { workId: "b", goal: 1_000_000, limit: { count: 2.5, unit: "pages" } } },
    made("c", "Z limitem"),
    { id: "g4", at, device: "test", type: "work.updated", payload: { workId: "c", limit: { count: 18_000, unit: "chars" } } },
    made("d", "Bez niczego"),
  ];
  assert.deepEqual(engine.dispatch(events, false).rejected, []);
  store.close();

  const out = temp("eksport");
  const exported = run("export.ts", ["--data", data, "--out", out]);
  assert.equal(exported.status, 0, exported.err);
  const read = (title: string) => {
    const file = path.join(out, "Powieść", `${title}.md`);
    return { raw: fs.readFileSync(file, "utf8"), parsed: parseTextFile(file, fs.readFileSync(file, "utf8")) };
  };
  assert.match(read("Z celem").raw, /^goal: 3000 words$/m);
  assert.match(read("Z celem i limitem").raw, /^goal: 1000000 words\nlimit: 2\.5 pages$/m);
  assert.match(read("Z limitem").raw, /^limit: 18000 chars$/m);
  assert.doesNotMatch(read("Bez niczego").raw, /^(?:goal|limit):/m);
  assert.deepEqual([read("Z celem").parsed.goal, read("Z celem").parsed.limit], [3000, undefined]);
  assert.deepEqual([read("Z celem i limitem").parsed.goal, read("Z celem i limitem").parsed.limit], [1_000_000, { count: 2.5, unit: "pages" }]);
  assert.deepEqual([read("Z limitem").parsed.goal, read("Z limitem").parsed.limit], [undefined, { count: 18_000, unit: "chars" }]);
  assert.deepEqual([read("Bez niczego").parsed.goal, read("Bez niczego").parsed.limit], [undefined, undefined]);
  assert.equal(read("Z celem i limitem").parsed.text, "Treść: Z celem i limitem.");
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent } from "@skryba/core";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/export-git.ts");

/**
 * Otoczenie, w którym Git nie widzi niczego poza katalogami testu: żadnych ustawień użytkownika ani systemu,
 * żadnego repozytorium wskazanego zmiennymi (test bywa uruchamiany z haka Gita) i żadnego repozytorium
 * powyżej katalogu tymczasowego. Bez tego pomyłka w teście albo w skrypcie mogłaby zapisać coś w prawdziwym.
 */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.startsWith("GIT_") || name === "EMAIL" || name === "SSH_ASKPASS") delete env[name];
  }
  const home = tempDir("dom");
  return {
    ...env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, "config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, "brak-ustawien"),
    GIT_CEILING_DIRECTORIES: fs.realpathSync(os.tmpdir()),
    GIT_TERMINAL_PROMPT: "0",
    ...extra,
  };
}

const SIGNED = { GIT_AUTHOR_NAME: "Próba", GIT_AUTHOR_EMAIL: "proba@example.invalid", GIT_COMMITTER_NAME: "Próba", GIT_COMMITTER_EMAIL: "proba@example.invalid" };

function git(dir: string, args: string[], env: NodeJS.ProcessEnv = cleanEnv(SIGNED)): string {
  // Katalog testu, zawsze: polecenie nie może trafić do repozytorium, w którym leży ten plik.
  assert.ok(fs.realpathSync(dir).startsWith(fs.realpathSync(os.tmpdir()) + path.sep), `polecenie git poza katalogiem tymczasowym: ${dir}`);
  const result = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

/** Uruchamia skrypt tak, jak zrobi to autor albo zegar systemd. */
function copy(args: string[], env: NodeJS.ProcessEnv = cleanEnv(SIGNED), script = SCRIPT): { status: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  return { id: `g${n}`, at: new Date(Date.UTC(2026, 10, 3, 8, 0, 0) + n * 1000).toISOString(), device: "test", type, payload } as AnyDraftEvent;
}
/** Zdarzenie o podanej chwili i z podanego urządzenia: sesje pisania liczą się z obu. */
function at<T extends AnyDraftEvent["type"]>(when: string, type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], device = "biurko"): AnyDraftEvent {
  n += 1;
  return { id: `g${n}`, at: when, device, type, payload } as AnyDraftEvent;
}
const created = (workId: string, title: string, shelf: string, text: string, date: string | null = null) =>
  ev("work.created", { workId, revisionId: `${workId}-1`, title, shelf, date, text, origin: "editor" });

/** Biblioteka w katalogu tymczasowym. Każda zmiana otwiera bazę i ją zamyka, jak osobne uruchomienie serwera. */
function library(events: AnyDraftEvent[] = []) {
  const data = tempDir("kopia-dane");
  const change = (next: AnyDraftEvent[], fromClient = true) => {
    const store = new Store(data);
    try {
      assert.deepEqual(new Engine(store).dispatch(next, fromClient).rejected, []);
    } finally {
      store.close();
    }
  };
  change(events);
  return { data, change };
}

function repository(): string {
  const repo = tempDir("kopia-repo");
  git(repo, ["init", "--quiet", "--initial-branch=kopia"]);
  return repo;
}

/** Opisy wpisów od najnowszego. */
const log = (repo: string) => git(repo, ["log", "--format=%s"]).trim().split("\n").filter(Boolean);
const lastBody = (repo: string) => git(repo, ["log", "-1", "--format=%b"]).trim();
/** Daty autora wpisów od najnowszego, w czasie uniwersalnym. */
const dates = (repo: string) => git(repo, ["log", "--format=%ad", "--date=format-local:%Y-%m-%dT%H:%M:%S"], cleanEnv({ ...SIGNED, TZ: "UTC" })).trim().split("\n").filter(Boolean);
const head = (repo: string) => git(repo, ["rev-parse", "HEAD"]).trim();
const tree = (repo: string) => git(repo, ["ls-tree", "-r", "--name-only", "-z", "HEAD"]).split("\0").filter(Boolean).sort();
const status = (repo: string) => git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).split("\0").filter(Boolean).sort();
/** Pliki ostatniego wpisu z literą zmiany: tak, jak pokazuje je `git show --name-status`. */
const lastChange = (repo: string) => git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD"]).split("\0").filter(Boolean);

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const SEQ = (seq: number, journal = 0) => `Skryba-Zdarzenie: ${seq}\nSkryba-Dziennik: ${journal}`;

test("kopia do repozytorium: historia od pierwszego zdarzenia, brak zmian bez wpisu, każda zmiana osobnym wpisem", () => {
  const texts = Array.from({ length: 21 }, (_, index) => created(`t${index}`, `Latarnia ${index + 1}`, index % 2 ? "Dziennik z wyspy" : "Opowiadania", `Latarnik policzył ${index + 1} fal.`, index % 2 ? `2026-11-${String(index + 1).padStart(2, "0")}` : null));
  const first21 = texts[0]?.at ?? "";
  const { data, change } = library([...texts, created("kosz", "Do kosza", "Opowiadania", "Tego tekstu w kopii nie ma."), ev("work.trashed", { workId: "kosz" })]);
  const repo = repository();

  const first = copy(["--data", data, "--repo", repo]);
  assert.equal(first.status, 0, first.err);
  // Dwadzieścia jeden tekstów, tekst założony i wyrzucony: dwadzieścia trzy wpisy, w kolejności dziennika.
  const subjects = log(repo).reverse();
  assert.equal(subjects.length, 23);
  assert.deepEqual(subjects.slice(0, 2), ["Opowiadania / Latarnia 1: nowy tekst", "Dziennik z wyspy / 2026-11-02 Latarnia 2: nowy tekst"]);
  assert.deepEqual(subjects.slice(-2), ["Opowiadania / Do kosza: nowy tekst", "Opowiadania / Do kosza: do kosza"]);
  assert.equal(dates(repo).at(-1), first21.slice(0, 19), "wpis ma datę zmiany w bibliotece, nie chwili kopii");
  assert.equal(lastBody(repo), SEQ(23));
  assert.match(first.out, /W kopii jest 21 tekstów\./);
  assert.match(first.out, /Zapisano w historii repozytorium 23 wpisy \([0-9a-f]{7,}\); ostatni: Opowiadania \/ Do kosza: do kosza\./);
  assert.equal(tree(repo).length, 22);
  assert.ok(tree(repo).includes("Opowiadania/Latarnia 1.md") && tree(repo).includes("Dziennik z wyspy/2026-11-02 Latarnia 2.md") && tree(repo).includes(".skryba-export.json"));
  assert.ok(!tree(repo).some((file) => file.includes("Do kosza")), "tekst z kosza nie ma pliku");
  assert.match(git(repo, ["show", "HEAD~1:Opowiadania/Do kosza.md"]), /Tego tekstu w kopii nie ma\./, "ale historia pamięta, co w nim było");
  assert.deepEqual(status(repo), [], "po kopii w repozytorium nic nie czeka");
  assert.match(git(repo, ["show", "HEAD:Opowiadania/Latarnia 1.md"]), /^---\nid: "t0"\n[\s\S]*\n# Latarnia 1\n\nLatarnik policzył 1 fal\.\n$/);

  // Drugi raz bez zmian w bibliotece: żadnego pustego wpisu.
  const before = head(repo);
  const again = copy(["--data", data, "--repo", repo]);
  assert.equal(again.status, 0, again.err);
  assert.equal(head(repo), before);
  assert.match(again.out, /Bez zmian od poprzedniej kopii/);
  assert.deepEqual(status(repo), []);

  // Jedna poprawka w jednym tekście: jeden plik, spis się nie zmienia.
  change([ev("work.revised", { workId: "t0", revisionId: "t0-2", baseRevisionId: "t0-1", text: "Latarnik policzył fale jeszcze raz.", origin: "editor" })]);
  const one = copy(["--data", data, "--repo", repo]);
  assert.equal(one.status, 0, one.err);
  assert.match(one.out, /Zapisano w historii repozytorium 1 wpis /);
  assert.equal(log(repo)[0], "Opowiadania / Latarnia 1: pisanie");
  assert.deepEqual(lastChange(repo), ["M", "Opowiadania/Latarnia 1.md"]);
  assert.equal(lastBody(repo), SEQ(24));

  // Poprawka, nowy tekst i tekst wyrzucony do kosza: trzy wpisy, każdy ze swoimi plikami.
  change([
    ev("work.revised", { workId: "t2", revisionId: "t2-2", baseRevisionId: "t2-1", text: "Fale przyszły później.", origin: "editor" }),
    created("nowy", "Mewy nad molem", "Opowiadania", "Mewy krążyły nad molem."),
    ev("work.trashed", { workId: "t4" }),
  ]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(log(repo).slice(0, 3), ["Opowiadania / Latarnia 5: do kosza", "Opowiadania / Mewy nad molem: nowy tekst", "Opowiadania / Latarnia 3: pisanie"]);
  assert.deepEqual(lastChange(repo), ["M", ".skryba-export.json", "D", "Opowiadania/Latarnia 5.md"]);
  assert.deepEqual(git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD~1"]).split("\0").filter(Boolean), ["M", ".skryba-export.json", "A", "Opowiadania/Mewy nad molem.md"]);
  assert.ok(!tree(repo).includes("Opowiadania/Latarnia 5.md") && !fs.existsSync(path.join(repo, "Opowiadania/Latarnia 5.md")));
  assert.equal(log(repo).length, 27, "kopia bez zmian nie zostawiła żadnego wpisu");
  assert.deepEqual(status(repo), []);
});

test("zmiany opisu wielu tekstów z jednej chwili to jeden wpis, a zmiana daty albo godziny jest nazwana", () => {
  const { data, change } = library();
  const entry = (id: string, title: string, date: string) => at(`${date}T12:00:00.000Z`, "work.created", { workId: id, revisionId: `${id}-1`, title, shelf: "Sennik", date, text: `Sen: ${title}.`, origin: "import" }, "import");
  change(
    [
      entry("s1", "Lot", "2015-10-17"),
      entry("s2", "Most", "2015-10-18"),
      entry("s3", "Las", "2015-10-19"),
      // Powtórzony import dopisuje godziny: tyle zdarzeń, ile tekstów, wszystkie z jednej chwili.
      at("2026-12-30T10:00:00.000Z", "work.updated", { workId: "s1", time: "05:40" }, "import"),
      at("2026-12-30T10:00:00.000Z", "work.updated", { workId: "s2", time: "08:01" }, "import"),
      at("2026-12-30T10:00:00.000Z", "work.updated", { workId: "s3", time: "07:30" }, "import"),
      // Ta sama chwila, inne urządzenie: osobne działanie.
      at("2026-12-30T10:00:00.000Z", "work.updated", { workId: "s1", time: "05:45" }),
      at("2026-12-30T10:05:00.000Z", "work.updated", { workId: "s2", date: "2015-10-20" }),
      at("2026-12-30T10:06:00.000Z", "work.updated", { workId: "s3", time: null }),
    ],
    false,
  );
  const repo = repository();
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(log(repo).slice(0, 4).reverse(), ["Zmiana opisu 3 tekstów", "Sennik / 2015-10-17 Lot: godzina wpisu 05:45", "Sennik / 2015-10-20 Most: zmiana daty, dawniej 2015-10-18", "Sennik / 2015-10-19 Las: zdjęta godzina wpisu"]);
  assert.deepEqual(git(repo, ["show", "--format=", "--name-only", "HEAD~3"]).split("\n").filter(Boolean).sort(), ["Sennik/2015-10-17 Lot.md", "Sennik/2015-10-18 Most.md", "Sennik/2015-10-19 Las.md"]);
  assert.match(git(repo, ["show", "HEAD~3:Sennik/2015-10-18 Most.md"]), /^time: "?08:01"?$/m);
  assert.ok(git(repo, ["log", "-1", "--format=%B", "HEAD~3"]).includes(SEQ(6)), "wspólny wpis niesie numer ostatniego ze swoich zdarzeń");
  assert.ok(git(repo, ["log", "-1", "--format=%B"]).includes(SEQ(9)), "historia doszła do końca dziennika");
  assert.deepEqual(status(repo), []);
});

test("zakładka teczki stoi w nagłówku pliku: jej zmiana i nowa nazwa to wpisy, a teksty bez zakładki zostają nietknięte", () => {
  const tabs = [{ id: "t-urodziny", name: "Urodzinowe" }, { id: "t-swieta", name: "Święta" }];
  const wish = (id: string, title: string, tab?: string) => ev("work.created", { workId: id, revisionId: `${id}-1`, title, shelf: "Życzenia", date: null, text: `${title}: wszystkiego dobrego.`, origin: "editor", ...(tab ? { tab } : {}) });
  const { data, change } = library([ev("shelf.set", { shelf: "Życzenia", kind: "collection", tabs }), wish("w1", "Dla babci", "t-urodziny"), wish("w2", "Dla brata", "t-urodziny"), wish("w3", "Na każdą okazję")]);
  const repo = repository();
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.match(git(repo, ["show", "HEAD:Życzenia/Dla babci.md"]), /\nshelf: "Życzenia"\ntab: "Urodzinowe"\n/);
  assert.doesNotMatch(git(repo, ["show", "HEAD:Życzenia/Na każdą okazję.md"]), /^tab:/m);

  // Przeniesienie do innej zakładki zmienia jeden plik i ma własną nazwę w historii.
  change([at("2026-12-30T10:00:00.000Z", "work.updated", { workId: "w2", tab: "t-swieta" })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], "Życzenia / Dla brata: zmiana zakładki");
  assert.deepEqual(lastChange(repo), ["M", "Życzenia/Dla brata.md"]);
  assert.match(git(repo, ["show", "HEAD:Życzenia/Dla brata.md"]), /^tab: "Święta"$/m);

  // Nowa nazwa zakładki leży przy zbiorze: obiekty tekstów się nie zmieniają, a ich pliki tak.
  change([at("2026-12-30T10:05:00.000Z", "shelf.set", { shelf: "Życzenia", tabs: [{ id: "t-urodziny", name: "Na urodziny" }, tabs[1] as { id: string; name: string }] })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], "Zbiór „Życzenia”: zmiana ustawień");
  assert.deepEqual(lastChange(repo), ["M", "Życzenia/Dla babci.md"]);
  assert.match(git(repo, ["show", "HEAD:Życzenia/Dla babci.md"]), /^tab: "Na urodziny"$/m);

  // Usunięta zakładka i zdjęcie z zakładki zdejmują wiersz z pliku.
  change([at("2026-12-30T10:10:00.000Z", "shelf.set", { shelf: "Życzenia", tabs: [tabs[1] as { id: string; name: string }] }), at("2026-12-30T10:15:00.000Z", "work.updated", { workId: "w2", tab: null })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(log(repo).slice(0, 2), ["Życzenia / Dla brata: zdjęty z zakładki", "Zbiór „Życzenia”: zmiana ustawień"]);
  for (const name of ["Dla babci", "Dla brata", "Na każdą okazję"]) assert.doesNotMatch(git(repo, ["show", `HEAD:Życzenia/${name}.md`]), /^tab:/m, name);
  // Druga kopia z tego samego stanu niczego nie dopisuje: pliki zgadzają się z biblioteką.
  const before = head(repo);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(head(repo), before);
  assert.deepEqual(status(repo), []);
});

test("tekst odłożony z zapisku stoi w historii pod własną, dawną datą, a późniejsza praca pod swoją", () => {
  const { data, change } = library();
  const now = "2026-12-30T10:00:00.000Z";
  const filed = (id: string, title: string, date: string | null, more: { time?: string; when?: string; origin?: "capture" | "editor" } = {}) =>
    at(more.when ?? now, "work.created", { workId: id, revisionId: `${id}-1`, title, shelf: "Pamiętnik", date, text: `Kartka: ${title}.`, origin: more.origin ?? "capture", ...(more.time ? { time: more.time } : {}), note: "Z zapisku (zdjęcie)" });
  change(
    [
      // Kartki z dawnych lat sfotografowane dziś: z godziną zapisaną na kartce i bez niej.
      filed("k1", "Mgła", "1998-03-04", { time: "18:28" }),
      filed("k2", "Most", "1998-03-05"),
      // Wpis z dzisiejszą datą, wpis bez daty i tekst założony w edytorze z dawną datą: chwila zdarzenia.
      filed("k3", "Dziś", "2026-12-30", { time: "07:00" }),
      filed("k4", "Bez daty", null),
      filed("k5", "Z edytora", "1998-03-06", { origin: "editor" }),
      // Git nie zna dat sprzed 1970 roku, a data z przyszłości nie jest dawna.
      filed("k6", "List dziadka", "1938-05-01"),
      filed("k7", "Jutro", "2026-12-31"),
      // Poprawka przepisanej kartki to dzisiejsza praca.
      at("2026-12-30T10:20:00.000Z", "work.revised", { workId: "k1", revisionId: "k1-2", baseRevisionId: "k1-1", text: "Kartka: Mgła, poprawiona.", origin: "editor" }),
    ],
    false,
  );
  const repo = repository();
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(log(repo).reverse().slice(0, 2), ["Pamiętnik / 1998-03-04 Mgła: nowy tekst z zapisku", "Pamiętnik / 1998-03-05 Most: nowy tekst z zapisku"]);
  assert.deepEqual(dates(repo).reverse(), [
    "1998-03-04T18:28:00",
    "1998-03-05T12:00:00",
    "2026-12-30T10:00:00",
    "2026-12-30T10:00:00",
    "2026-12-30T10:00:00",
    "2026-12-30T10:00:00",
    "2026-12-30T10:00:00",
    "2026-12-30T10:20:00",
  ]);
  // Opis wpisu z dawną datą mówi, kiedy tekst trafił do biblioteki, i dalej niesie miejsce w dzienniku.
  const first = git(repo, ["log", "-1", "--format=%b", "HEAD~7"]).trim();
  assert.equal(first, `Tekst ma własną datę; do biblioteki trafił 2026-12-30.\n\n${SEQ(1)}`);
  assert.equal(git(repo, ["log", "-1", "--format=%b", "HEAD~5"]).trim(), SEQ(3), "wpis pod chwilą zdarzenia nie ma dopisku");
  assert.equal(git(repo, ["log", "-1", "--format=%(trailers:key=Skryba-Zdarzenie,valueonly,separator=)", "HEAD~7"]).trim(), "1", "stopka zostaje stopką także pod dopiskiem");
  // Następna kopia czyta miejsce z ostatniego wpisu i niczego nie dopisuje.
  const again = copy(["--data", data, "--repo", repo]);
  assert.match(again.out, /Bez zmian od poprzedniej kopii/);
  assert.equal(log(repo).length, 8);
  assert.deepEqual(status(repo), []);
});

test("historia wersji: sesja pisania to jeden wpis, a wersja z opisem, przywrócona, zmiana tytułu i zbioru stoją osobno", () => {
  const day = (time: string) => `2026-11-03T${time}.000Z`;
  const revised = (when: string, id: number, text: string, more: { origin?: "editor" | "restore" | "ai"; note?: string; device?: string } = {}) =>
    at(when, "work.revised", { workId: "a", revisionId: `a-${id}`, baseRevisionId: `a-${id - 1}`, text, origin: more.origin ?? "editor", ...(more.note ? { note: more.note } : {}) }, more.device);
  const { data, change } = library();
  change(
    [
      at("2015-10-17T05:40:00.000Z", "work.created", { workId: "s", revisionId: "s-1", title: "Lot nad miastem", shelf: "Sennik", date: "2015-10-17", text: "Leciałem nad dachami.", origin: "import", note: "Sny z jesieni", source: "git: Sennik/2015.md" }, "import"),
      at(day("08:00:00"), "work.created", { workId: "a", revisionId: "a-1", title: "Latarnia", shelf: "Teczka", date: null, text: "", origin: "editor" }),
      // Trzy autozapisy co kilka minut, z ustawieniem zmienionym w środku: jedna sesja.
      revised(day("08:01:00"), 2, "Latarnia."),
      at(day("08:02:00"), "prefs.set", { dailyGoal: 500 }),
      revised(day("08:06:00"), 3, "Latarnia świeciła."),
      revised(day("08:11:00"), 4, "Latarnia świeciła nad wodą."),
      // Po przerwie dłuższej niż dwadzieścia minut zaczyna się następna.
      revised(day("09:00:00"), 5, "Latarnia świeciła nad wodą całą noc."),
      // Drugie urządzenie to osobna sesja, choć minęła minuta.
      revised(day("09:01:00"), 6, "Latarnia świeciła nad wodą całą noc. Rano zgasła.", { device: "telefon" }),
      revised(day("09:02:00"), 7, "Latarnia świeciła nad morzem całą noc. Rano zgasła.", { note: "Zamiana „wodą” na „morzem” w całej książce" }),
      revised(day("09:03:00"), 8, "Latarnia świeciła nad morzem całą noc. O świcie zgasła.", { origin: "ai" }),
      revised(day("09:04:00"), 9, "Latarnia świeciła nad wodą całą noc.", { origin: "restore", note: "Przywrócono wersję z 3 listopada 2026, 10:00" }),
      at(day("09:05:00"), "work.updated", { workId: "a", title: "Latarnia morska" }),
      at(day("09:06:00"), "work.updated", { workId: "a", shelf: "Opowiadania" }),
      at(day("09:07:00"), "work.updated", { workId: "a", tags: ["morze"] }),
      at(day("09:08:00"), "shelf.renamed", { from: "Opowiadania", to: "Opowieści" }),
    ],
    false,
  );
  const repo = repository();
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(log(repo).reverse(), [
    "Sennik / 2015-10-17 Lot nad miastem: import: Sny z jesieni",
    "Teczka / Latarnia: nowy tekst",
    "Teczka / Latarnia: pisanie",
    "Teczka / Latarnia: pisanie",
    "Teczka / Latarnia: pisanie",
    "Teczka / Latarnia: Zamiana „wodą” na „morzem” w całej książce",
    "Teczka / Latarnia: poprawki AI przyjęte przez autora",
    "Teczka / Latarnia: Przywrócono wersję z 3 listopada 2026, 10:00",
    "Teczka / Latarnia morska: zmiana tytułu, dawniej „Latarnia”",
    "Opowiadania / Latarnia morska: przeniesiony ze zbioru „Teczka”",
    "Opowiadania / Latarnia morska: zmiana opisu",
    "Zbiór „Opowiadania” nazywa się teraz „Opowieści”",
  ]);
  // Data wpisu to chwila ostatniego zapisu sesji, a wpis importu ma datę z dziennika zdarzeń.
  assert.deepEqual(dates(repo).reverse().slice(0, 5), ["2015-10-17T05:40:00", "2026-11-03T08:00:00", "2026-11-03T08:11:00", "2026-11-03T09:00:00", "2026-11-03T09:01:00"]);
  // Każda wersja czyta się z historii repozytorium; sesja ma treść swojego ostatniego zapisu.
  assert.match(git(repo, ["show", "HEAD~9:Teczka/Latarnia.md"]), /\nLatarnia świeciła nad wodą\.\n$/);
  assert.match(git(repo, ["show", "HEAD~6:Teczka/Latarnia.md"]), /nad morzem całą noc\. Rano zgasła\./);
  // Zmiana tytułu i zbioru to przeniesienie pliku w jednym wpisie; Git pokazuje je jako ten sam plik.
  assert.deepEqual(git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD~3"]).split("\0").filter(Boolean), ["M", ".skryba-export.json", "A", "Teczka/Latarnia morska.md", "D", "Teczka/Latarnia.md"]);
  assert.match(git(repo, ["log", "--follow", "--format=%s", "--", "Opowieści/Latarnia morska.md"]), /Teczka \/ Latarnia: nowy tekst\n$/, "historia pliku sięga przez zmiany nazwy do pierwszej wersji");
  assert.deepEqual(tree(repo), [".skryba-export.json", "Opowieści/Latarnia morska.md", "Sennik/2015-10-17 Lot nad miastem.md"]);
  assert.ok(!fs.existsSync(path.join(repo, "Teczka")) && !fs.existsSync(path.join(repo, "Opowiadania")), "katalog zbioru bez plików znika");
  assert.equal(lastBody(repo), SEQ(15));
  assert.deepEqual(status(repo), []);

  // Sesja, którą kopia zastała w połowie, idzie dalej następnym wpisem; nic nie jest zapisane dwa razy.
  change([revised(day("09:20:00"), 10, "Latarnia świeciła nad wodą całą noc. I następną."), revised(day("09:21:00"), 11, "Latarnia świeciła nad wodą całą noc. I następną też.")], false);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(log(repo).slice(0, 2), ["Opowieści / Latarnia morska: pisanie", "Zbiór „Opowiadania” nazywa się teraz „Opowieści”"]);
  assert.equal(lastBody(repo), SEQ(17));
});

/** Kopia taka, jaką zostawiała Skryba sprzed historii wersji: jeden wpis na uruchomienie, bez numeru zdarzenia. */
function legacyCopy(data: string, repo: string): void {
  const exported = spawnSync(process.execPath, [path.resolve(import.meta.dirname, "../scripts/export.ts"), "--data", data, "--out", repo], { encoding: "utf8", env: cleanEnv(SIGNED) });
  assert.equal(exported.status, 0, exported.stderr);
  git(repo, ["add", "--all"]);
  git(repo, ["commit", "--quiet", "-m", "Kopia biblioteki Skryby z 2026-11-03: 3 zmienione pliki", "-m", "nowe: 3, zmienione: 0, usunięte: 0"]);
}

test("repozytorium z kopią sprzed historii wersji: dawne wpisy zostają, a od tej pory każda wersja ma własny", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą."), created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  const repo = repository();
  legacyCopy(data, repo);
  fs.writeFileSync(path.join(repo, "plan.md"), "Plan na zimę.\n");
  git(repo, ["add", "plan.md"]);
  const filesBefore = tree(repo);

  // Biblioteka się nie zmieniła: wpis bez plików zapisuje tylko, od którego zdarzenia historia idzie dalej.
  const first = copy(["--data", data, "--repo", repo]);
  assert.equal(first.status, 0, first.err);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${today()}: odtąd osobny wpis dla każdej wersji tekstu`);
  assert.equal(lastBody(repo), SEQ(2));
  assert.deepEqual(lastChange(repo), [], "wpis nie ma plików");
  assert.deepEqual(tree(repo), filesBefore);
  assert.deepEqual(status(repo), ["A  plan.md"], "plik autora czeka dalej, przygotowany do zapisania");
  const marked = head(repo);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(head(repo), marked, "taki wpis powstaje raz");

  change([ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(log(repo), ["Teczka / Latarnia: pisanie", `Kopia biblioteki Skryby z ${today()}: odtąd osobny wpis dla każdej wersji tekstu`, "Kopia biblioteki Skryby z 2026-11-03: 3 zmienione pliki"]);
  assert.deepEqual(status(repo), ["A  plan.md"]);

  // Gdy od dawnej kopii coś się zmieniło, pierwsza kopia zapisuje różnicę jednym wpisem, jak dawniej.
  const { data: other, change: changeOther } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const second = repository();
  legacyCopy(other, second);
  changeOther([created("b", "Molo", "Teczka", "Molo skrzypiało."), ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  assert.equal(copy(["--data", other, "--repo", second]).status, 0);
  assert.equal(log(second)[0], `Kopia biblioteki Skryby z ${today()}: 3 zmienione pliki`);
  assert.equal(lastBody(second), `nowe: 1, zmienione: 2, usunięte: 0\n\n${SEQ(3)}`);
  changeOther([ev("work.trashed", { workId: "b" })]);
  assert.equal(copy(["--data", other, "--repo", second]).status, 0);
  assert.equal(log(second)[0], "Teczka / Molo: do kosza");
});

test("odbudowa historii: dawne wpisy zastępuje historia od początku biblioteki, a wysyłka jest wymuszona, aż się uda", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą."), created("b", "Molo", "Teczka", "Molo skrzypiało."), ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  const repo = repository();
  const remote = tempDir("kopia-zdalne");
  git(remote, ["init", "--quiet", "--bare", "--initial-branch=kopia"]);
  git(repo, ["remote", "add", "origin", remote]);
  const env = cleanEnv(SIGNED);
  const remoteHead = () => git(remote, ["for-each-ref", "--format=%(objectname)", "refs/heads/kopia"]).trim();
  legacyCopy(data, repo);
  git(repo, ["push", "--quiet", "--set-upstream", "origin", "kopia"], env);
  const old = head(repo);
  const config = fs.readFileSync(path.join(repo, ".git/config"), "utf8");

  // Serwer repozytorium jest nieosiągalny: historia jest już nowa, a wysyłka czeka.
  fs.renameSync(remote, `${remote}-nieobecne`);
  const rebuilt = copy(["--data", data, "--repo", repo, "--rebuild", "--push"], env);
  assert.equal(rebuilt.status, 1);
  assert.match(rebuilt.out, /Historia repozytorium odbudowana od początku biblioteki: 3 wpisy\./);
  assert.match(rebuilt.err, /Nie udało się wysłać kopii \(git push\)/);
  assert.deepEqual(log(repo), ["Teczka / Latarnia: pisanie", "Teczka / Molo: nowy tekst", "Teczka / Latarnia: nowy tekst"]);
  assert.equal(spawnSync("git", ["merge-base", "--is-ancestor", old, "HEAD"], { cwd: repo, env }).status, 1, "dawny wpis nie należy już do historii gałęzi");
  assert.deepEqual(status(repo), [], "pliki i to, co przygotowane, zgadzają się z nową historią");
  assert.equal(fs.readFileSync(path.join(repo, "Teczka/Latarnia.md"), "utf8"), git(repo, ["show", "HEAD:Teczka/Latarnia.md"]));
  assert.ok(!fs.readdirSync(path.join(repo, ".git")).some((entry) => entry.startsWith("skryba-odbudowa-")), "po odbudowie nie zostaje katalog tymczasowy");

  // Zwykła kopia po powrocie serwera dosyła nową historię, choć nie jest dalszym ciągiem tamtej.
  fs.renameSync(`${remote}-nieobecne`, remote);
  assert.equal(remoteHead(), old);
  change([created("c", "Mewy", "Teczka", "Mewy krążyły nad molem.")]);
  const sent = copy(["--data", data, "--repo", repo, "--push"], env);
  assert.equal(sent.status, 0, sent.err);
  assert.match(sent.out, /Wysłano repozytorium na serwer z odbudowaną historią \(git push --force\)\./);
  assert.equal(remoteHead(), head(repo));
  assert.equal(log(repo).length, 4);
  // Potem wysyłka jest znowu zwykła.
  change([ev("work.trashed", { workId: "c" })]);
  const plain = copy(["--data", data, "--repo", repo, "--push"], env);
  assert.equal(plain.status, 0, plain.err);
  assert.match(plain.out, /Wysłano repozytorium na serwer \(git push\)\./);
  assert.equal(remoteHead(), head(repo));
  assert.equal(fs.readFileSync(path.join(repo, ".git/config"), "utf8"), config, "skrypt nie zmienia ustawień repozytorium");

  // Odbudowa historii, która już jest pełna, daje te same wpisy od nowa i niczego nie gubi.
  const again = copy(["--data", data, "--repo", repo, "--rebuild"], env);
  assert.equal(again.status, 0, again.err);
  assert.equal(log(repo).length, 5);
  assert.deepEqual(status(repo), []);
});

test("odbudowa historii odmawia tam, gdzie zmieniłaby cudzą: pliki spoza kopii, podkatalog, reguły .gitignore", () => {
  const { data } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą."), created("b", "Wtorek", "Dziennik", "Wpis.", "2026-11-03")]);
  const env = cleanEnv(SIGNED);

  const mixed = repository();
  fs.writeFileSync(path.join(mixed, "README.md"), "Moje teksty.\n");
  git(mixed, ["add", "README.md"]);
  git(mixed, ["commit", "--quiet", "-m", "Początek"]);
  assert.equal(copy(["--data", data, "--repo", mixed], env).status, 0);
  const before = head(mixed);
  const refused = copy(["--data", data, "--repo", mixed, "--rebuild"], env);
  assert.equal(refused.status, 1);
  assert.match(refused.err, /Historia repozytorium zostaje, jaka była: są w nim pliki spoza kopii \(README\.md\)/);
  assert.equal(head(mixed), before);

  // Plik autora dopiero przygotowany do zapisania też by przepadł.
  const staged = repository();
  assert.equal(copy(["--data", data, "--repo", staged], env).status, 0);
  fs.writeFileSync(path.join(staged, "plan.md"), "Plan.\n");
  git(staged, ["add", "plan.md"]);
  assert.match(copy(["--data", data, "--repo", staged, "--rebuild"], env).err, /są w nim pliki spoza kopii \(plan\.md\)/);
  assert.deepEqual(status(staged), ["A  plan.md"]);

  const outer = repository();
  fs.mkdirSync(path.join(outer, "teksty"));
  assert.equal(copy(["--data", data, "--repo", path.join(outer, "teksty")], env).status, 0);
  assert.match(copy(["--data", data, "--repo", path.join(outer, "teksty"), "--rebuild"], env).err, /kopia leży w podkatalogu większego repozytorium/);

  const hidden = repository();
  fs.writeFileSync(path.join(hidden, ".git/info/exclude"), "Dziennik/\n");
  assert.equal(copy(["--data", data, "--repo", hidden], env).status, 0);
  assert.match(copy(["--data", data, "--repo", hidden, "--rebuild"], env).err, /1 plik kopii wyklucza \.gitignore/);

  // Repozytorium bez historii nie ma czego odbudowywać: pierwsza kopia i tak zaczyna od początku.
  const fresh = repository();
  const first = copy(["--data", data, "--repo", fresh, "--rebuild"], env);
  assert.equal(first.status, 0, first.err);
  assert.match(first.out, /Repozytorium nie ma jeszcze historii/);
  assert.equal(log(fresh).length, 2);
});

test("biblioteka wymieniona na inną: historia nie zgaduje, idzie dalej od obecnego stanu", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const repo = repository();
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  const store = new Store(data);
  const journal = store.markReplaced();
  store.close();
  change([created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.match(run.out, /Biblioteka ma inny dziennik zdarzeń niż poprzednia kopia/);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${today()}: 2 zmienione pliki`);
  assert.match(lastBody(repo), new RegExp(`Skryba-Dziennik: ${journal}$`));
  change([ev("work.trashed", { workId: "a" })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], "Teczka / Latarnia: do kosza");
  assert.equal(log(repo).length, 3);
});

test("kopia nie rusza cudzych plików w repozytorium, także przygotowanych już do zapisania", () => {
  const { data } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą."), created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  const repo = repository();
  fs.writeFileSync(path.join(repo, "README.md"), "Moje teksty.\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "--quiet", "-m", "Początek"]);
  // Autor trzyma tu własne rzeczy: zmieniony plik, plik przygotowany do zapisania, plik luzem i plik pod nazwą tekstu.
  fs.writeFileSync(path.join(repo, "README.md"), "Moje teksty i notatki.\n");
  fs.writeFileSync(path.join(repo, "plan.md"), "Plan na zimę.\n");
  git(repo, ["add", "plan.md"]);
  fs.writeFileSync(path.join(repo, "luzem.txt"), "Luźna notatka.\n");
  fs.mkdirSync(path.join(repo, "Teczka"));
  fs.writeFileSync(path.join(repo, "Teczka/Latarnia.md"), "Mój własny plik o latarni.\n");

  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(log(repo), ["Teczka / Molo: nowy tekst", "Teczka / Latarnia: nowy tekst", "Początek"]);
  assert.deepEqual(lastChange(repo), ["M", ".skryba-export.json", "A", "Teczka/Molo.md"]);
  assert.deepEqual(git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD~1"]).split("\0").filter(Boolean), ["A", ".skryba-export.json", "A", "Teczka/Latarnia (2).md"]);
  assert.deepEqual(status(repo), [" M README.md", "?? Teczka/Latarnia.md", "?? luzem.txt", "A  plan.md"].sort(), "cudze pliki zostały dokładnie tak, jak były");
  assert.equal(fs.readFileSync(path.join(repo, "Teczka/Latarnia.md"), "utf8"), "Mój własny plik o latarni.\n");
  assert.equal(git(repo, ["show", "HEAD:README.md"]), "Moje teksty.\n", "zmiana autora w jego pliku nie weszła do wpisu kopii");

  // I tak samo przy następnej kopii, gdy w bibliotece nic się nie zmieniło.
  const before = head(repo);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(head(repo), before);
  assert.deepEqual(status(repo), [" M README.md", "?? Teczka/Latarnia.md", "?? luzem.txt", "A  plan.md"].sort());
});

test("nazwy plików, które Git czytałby jako wzorce albo opcje, trafiają do kopii dosłownie", () => {
  const titles = ["Rozdział [szkic]", "-n", "!ważne", "#hasz", "~tylda", "Gwiazdka * i pytajnik?", "Zażółć gęślą jaźń", "a".repeat(200), "  odstępy  na  brzegach  ", "{klamry} i (nawiasy)", "50% ciszy", ":(exclude)magia"];
  const { data, change } = library(titles.map((title, index) => created(`n${index}`, title, index % 2 ? "Zbiór [roboczy]" : "Teczka", `Treść tekstu ${index}.`)));
  const repo = repository();
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  const files = tree(repo);
  assert.equal(files.length, titles.length + 1);
  for (const file of ["Zbiór [roboczy]/-n.md", "Teczka/Rozdział [szkic].md", "Teczka/!ważne.md", "Zbiór [roboczy]/#hasz.md", "Teczka/~tylda.md", "Zbiór [roboczy]/Gwiazdka i pytajnik.md", "Teczka/Zażółć gęślą jaźń.md", "Zbiór [roboczy]/{klamry} i (nawiasy).md", "Teczka/50% ciszy.md", "Zbiór [roboczy]/(exclude)magia.md"]) {
    assert.ok(files.includes(file), `brak ${file} w ${JSON.stringify(files)}`);
  }
  assert.equal(log(repo).length, titles.length, "każdy tekst ma swój wpis");
  assert.deepEqual(status(repo), []);

  // Zmiana w pliku o takiej nazwie i jego usunięcie też trafiają dokładnie w niego.
  change([ev("work.revised", { workId: "n0", revisionId: "n0-2", baseRevisionId: "n0-1", text: "Szkic po poprawce.", origin: "editor" }), ev("work.trashed", { workId: "n1" })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(lastChange(repo), ["M", ".skryba-export.json", "D", "Zbiór [roboczy]/-n.md"]);
  assert.deepEqual(git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD~1"]).split("\0").filter(Boolean), ["M", "Teczka/Rozdział [szkic].md"]);
  assert.deepEqual(status(repo), []);
});

test("plików, które wyklucza .gitignore repozytorium, kopia nie dodaje i mówi, ile ich jest", () => {
  const { data, change } = library([
    created("a", "Poniedziałek", "Dziennik", "Pierwszy wpis.", "2026-11-02"),
    created("b", "Wtorek", "Dziennik", "Drugi wpis.", "2026-11-03"),
    created("c", "Latarnia", "Opowiadania", "Latarnia świeciła nad wodą."),
  ]);
  const repo = repository();
  fs.writeFileSync(path.join(repo, ".gitignore"), "Dziennik/\n");
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(tree(repo), [".skryba-export.json", "Opowiadania/Latarnia.md"]);
  assert.match(run.out, /Poza kopią: 2 pliki, które wyklucza \.gitignore repozytorium\./);
  assert.ok(fs.existsSync(path.join(repo, "Dziennik/2026-11-02 Poniedziałek.md")), "plik jest na dysku, tylko nie w historii");

  const before = head(repo);
  const again = copy(["--data", data, "--repo", repo]);
  assert.equal(again.status, 0, again.err);
  assert.equal(head(repo), before);
  assert.match(again.out, /Poza kopią: 2 pliki/);
  assert.match(again.out, /Bez zmian od poprzedniej kopii/);

  // Zmiana w wykluczonym pliku trafia na dysk i nie robi wpisu.
  change([ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Pierwszy wpis, poprawiony.", origin: "editor" })]);
  const third = copy(["--data", data, "--repo", repo]);
  assert.equal(third.status, 0, third.err);
  assert.equal(head(repo), before);
  assert.match(fs.readFileSync(path.join(repo, "Dziennik/2026-11-02 Poniedziałek.md"), "utf8"), /Pierwszy wpis, poprawiony\./);
});

test("wysyłka tylko z --push; nieudana nie gubi kopii, a następna ją dosyła; ustawień i haseł skrypt nie zapisuje", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const repo = repository();
  const remote = tempDir("kopia-zdalne");
  git(remote, ["init", "--quiet", "--bare", "--initial-branch=kopia"]);
  git(repo, ["remote", "add", "origin", remote]);
  const env = cleanEnv(SIGNED);
  const remoteHead = () => git(remote, ["for-each-ref", "--format=%(objectname)", "refs/heads/kopia"]).trim();

  // Bez flagi nic nie wychodzi, choć repozytorium ma dokąd wysłać.
  assert.equal(copy(["--data", data, "--repo", repo], env).status, 0);
  assert.equal(remoteHead(), "");
  // Pierwszą wysyłkę, która wiąże gałąź z serwerem, robi człowiek.
  git(repo, ["push", "--quiet", "--set-upstream", "origin", "kopia"], env);
  assert.equal(remoteHead(), head(repo));
  const config = fs.readFileSync(path.join(repo, ".git/config"), "utf8");

  change([created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  const sent = copy(["--data", data, "--repo", repo, "--push"], env);
  assert.equal(sent.status, 0, sent.err);
  assert.match(sent.out, /Wysłano repozytorium na serwer/);
  assert.equal(remoteHead(), head(repo));

  // Serwer z repozytorium znika: kopia zostaje zapisana na miejscu, skrypt kończy się błędem.
  fs.renameSync(remote, `${remote}-nieobecne`);
  change([created("c", "Mewy", "Teczka", "Mewy krążyły nad molem.")]);
  const sentBefore = head(repo);
  const failed = copy(["--data", data, "--repo", repo, "--push"], env);
  assert.equal(failed.status, 1);
  assert.match(failed.err, /Nie udało się wysłać kopii \(git push\)\. Kopia jest zapisana w repozytorium na tym komputerze/);
  assert.notEqual(head(repo), sentBefore, "wpis powstał mimo nieudanej wysyłki");
  assert.ok(tree(repo).includes("Teczka/Mewy.md"));

  // Serwer wraca: następne uruchomienie nie ma czego zapisać, ale dosyła wczorajszą kopię.
  fs.renameSync(`${remote}-nieobecne`, remote);
  assert.notEqual(remoteHead(), head(repo));
  const late = copy(["--data", data, "--repo", repo, "--push"], env);
  assert.equal(late.status, 0, late.err);
  assert.match(late.out, /Bez zmian od poprzedniej kopii/);
  assert.equal(remoteHead(), head(repo));

  assert.equal(fs.readFileSync(path.join(repo, ".git/config"), "utf8"), config, "skrypt nie zmienia ustawień repozytorium");
  const home = env.HOME ?? "";
  assert.deepEqual(fs.readdirSync(home), [], "w katalogu domowym nie powstał żaden plik z ustawieniami ani hasłami");
});

test("bez podpisu w ustawieniach wpis dostaje neutralny, a podpis z repozytorium ma pierwszeństwo", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const repo = repository();
  const bare = cleanEnv();
  const config = fs.readFileSync(path.join(repo, ".git/config"), "utf8");
  const run = copy(["--data", data, "--repo", repo], bare);
  assert.equal(run.status, 0, run.err);
  assert.equal(git(repo, ["log", "-1", "--format=%an <%ae> / %cn <%ce>"]).trim(), "Skryba <skryba@localhost> / Skryba <skryba@localhost>");
  assert.equal(fs.readFileSync(path.join(repo, ".git/config"), "utf8"), config, "podpis nie trafia do ustawień");

  git(repo, ["config", "user.name", "Autorka z próby"]);
  git(repo, ["config", "user.email", "autorka@example.invalid"]);
  change([created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  assert.equal(copy(["--data", data, "--repo", repo], bare).status, 0);
  assert.equal(git(repo, ["log", "-1", "--format=%an <%ae> / %cn <%ce>"]).trim(), "Autorka z próby <autorka@example.invalid> / Autorka z próby <autorka@example.invalid>");
});

test("kopia w podkatalogu większego repozytorium zapisuje tylko swój katalog", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const repo = repository();
  fs.writeFileSync(path.join(repo, "README.md"), "Moje rzeczy.\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "--quiet", "-m", "Początek"]);
  fs.mkdirSync(path.join(repo, "teksty"));
  fs.writeFileSync(path.join(repo, "obok.txt"), "Plik obok kopii.\n");

  const run = copy(["--data", data, "--repo", path.join(repo, "teksty")]);
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(lastChange(repo), ["A", "teksty/.skryba-export.json", "A", "teksty/Teczka/Latarnia.md"]);
  assert.deepEqual(status(repo), ["?? obok.txt"]);

  change([ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  assert.equal(copy(["--data", data, "--repo", path.join(repo, "teksty")]).status, 0);
  assert.deepEqual(lastChange(repo), ["M", "teksty/Teczka/Latarnia.md"]);
  assert.deepEqual(status(repo), ["?? obok.txt"]);
});

test("skrypt odmawia, zanim cokolwiek zapisze: zły katalog, zła opcja, repozytorium w połowie scalania albo bez gałęzi", () => {
  const { data, change } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const env = cleanEnv(SIGNED);

  // Katalog, który nie jest repozytorium: skrypt go nie zakłada i niczego do niego nie pisze.
  const plain = tempDir("kopia-zwykly");
  const notRepo = copy(["--data", data, "--repo", plain], env);
  assert.equal(notRepo.status, 1);
  assert.match(notRepo.err, /nie jest repozytorium Git\. Skrypt go nie zakłada/);
  assert.deepEqual(fs.readdirSync(plain), []);

  // Literówka w ścieżce nie zakłada katalogu ani pustej biblioteki.
  const missing = path.join(plain, "nie-ma");
  assert.match(copy(["--data", data, "--repo", missing], env).err, /Nie ma katalogu /);
  assert.ok(!fs.existsSync(missing));
  const repo = repository();
  const noLibrary = tempDir("kopia-pusto");
  const wrongData = copy(["--data", noLibrary, "--repo", repo], env);
  assert.equal(wrongData.status, 1);
  assert.match(wrongData.err, /nie ma bazy Skryby/);
  assert.deepEqual(fs.readdirSync(noLibrary), []);

  // Literówka w opcji nie znaczy „nie wysyłaj”, a skrypt nie przyjmuje haseł ani adresów.
  for (const args of [["--pusz"], ["--push=origin"], ["--token", "tajne"], ["--remote", "https://example.invalid/kopia.git"]]) {
    const wrong = copy(["--data", data, "--repo", repo, ...args], env);
    assert.equal(wrong.status, 1, args.join(" "));
    assert.match(wrong.err, /Nieznana opcja: /);
  }
  assert.match(copy(["--data", data, "--repo"], env).err, /Użycie: /);
  assert.match(copy(["--repo", repo], env).err, /Użycie: /);
  assert.deepEqual(fs.readdirSync(repo), [".git"], "żadna z odmów niczego nie wyeksportowała");

  // Repozytorium w połowie scalania: wpis dopisany teraz wszedłby w cudze scalanie.
  assert.equal(copy(["--data", data, "--repo", repo], env).status, 0);
  git(repo, ["checkout", "--quiet", "-b", "inna"]);
  fs.writeFileSync(path.join(repo, "Teczka/Latarnia.md"), "Wersja z drugiej gałęzi.\n");
  git(repo, ["commit", "--quiet", "-am", "Zmiana na drugiej gałęzi"]);
  git(repo, ["checkout", "--quiet", "kopia"]);
  fs.writeFileSync(path.join(repo, "Teczka/Latarnia.md"), "Wersja z głównej gałęzi.\n");
  git(repo, ["commit", "--quiet", "-am", "Zmiana na głównej gałęzi"]);
  const merge = spawnSync("git", ["merge", "--quiet", "inna"], { cwd: repo, env, encoding: "utf8" });
  assert.notEqual(merge.status, 0, "scalanie ma stanąć na konflikcie");
  change([created("b", "Molo", "Teczka", "Molo skrzypiało.")]);
  const merging = head(repo);
  const during = copy(["--data", data, "--repo", repo], env);
  assert.equal(during.status, 1);
  assert.match(during.err, /W repozytorium trwa scalanie/);
  assert.equal(head(repo), merging);
  assert.ok(!fs.existsSync(path.join(repo, "Teczka/Molo.md")), "eksport nie ruszył");
  git(repo, ["merge", "--abort"]);

  // HEAD wprost na wpisie: nowy wpis nie należałby do żadnej gałęzi.
  git(repo, ["checkout", "--quiet", "--detach"]);
  const detached = copy(["--data", data, "--repo", repo], env);
  assert.equal(detached.status, 1);
  assert.match(detached.err, /nie stoi na żadnej gałęzi/);
  assert.equal(head(repo), merging);
  assert.ok(!fs.existsSync(path.join(repo, "Teczka/Molo.md")));

  // Po powrocie na gałąź kopia idzie dalej i nadrabia to, co czekało.
  git(repo, ["checkout", "--quiet", "kopia"]);
  const back = copy(["--data", data, "--repo", repo], env);
  assert.equal(back.status, 0, back.err);
  assert.ok(tree(repo).includes("Teczka/Molo.md"));
});

test("repozytorium z kodem Skryby nie przyjmuje kopii, także jego druga kopia robocza", () => {
  const { data } = library([created("a", "Latarnia", "Teczka", "Latarnia świeciła nad wodą.")]);
  const env = cleanEnv(SIGNED);
  // Kod „Skryby” na niby: repozytorium tymczasowe z kopią samego skryptu w tym samym miejscu drzewa.
  // Prawdziwego repozytorium z kodem test nie wskazuje nigdy, także po to, żeby sprawdzić odmowę.
  const code = repository();
  const script = path.join(code, "apps/server/scripts/export-git.ts");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.copyFileSync(SCRIPT, script);
  // Skrypt sięga do modułów serwera i do jego zależności: na niby stoją tam dowiązania do prawdziwych.
  const server = path.resolve(import.meta.dirname, "..");
  fs.symlinkSync(path.join(server, "src"), path.join(code, "apps/server/src"));
  fs.symlinkSync(path.join(server, "node_modules"), path.join(code, "apps/server/node_modules"));
  git(code, ["add", "."], env);
  git(code, ["commit", "--quiet", "-m", "Kod"], env);
  const second = `${code}-druga`;
  git(code, ["worktree", "add", "--quiet", second, "-b", "druga"], env);
  try {
    for (const target of [code, path.join(code, "apps"), second]) {
      const refused = copy(["--data", data, "--repo", target], env, script);
      assert.equal(refused.status, 1, target);
      assert.match(refused.err, /To repozytorium z kodem Skryby\. Kopia biblioteki musi iść do osobnego, prywatnego repozytorium\./);
    }
    assert.deepEqual(status(code), []);
    assert.deepEqual(status(second), []);
    assert.equal(log(code).length, 1);
    // Ten sam skrypt z innym repozytorium robi kopię.
    const elsewhere = repository();
    const other = copy(["--data", data, "--repo", elsewhere], env, script);
    assert.equal(other.status, 0, other.err);
    assert.deepEqual(log(elsewhere), ["Teczka / Latarnia: nowy tekst"]);
  } finally {
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test("trzysta tekstów: pierwsza kopia z całą historią i kopia po jednej poprawce", () => {
  const { data, change } = library(Array.from({ length: 300 }, (_, index) => created(`w${index}`, `Wpis ${index + 1}`, `Zbiór ${(index % 7) + 1}`, `Treść wpisu numer ${index + 1}.`, `2026-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`)));
  const repo = repository();
  const first = copy(["--data", data, "--repo", repo]);
  assert.equal(first.status, 0, first.err);
  assert.equal(log(repo).length, 300);
  assert.equal(tree(repo).length, 301);

  change([ev("work.revised", { workId: "w150", revisionId: "w150-2", baseRevisionId: "w150-1", text: "Treść po poprawce.", origin: "editor" })]);
  const second = copy(["--data", data, "--repo", repo]);
  assert.equal(second.status, 0, second.err);
  assert.equal(log(repo)[0], "Zbiór 4 / 2026-07-11 Wpis 151: pisanie");
  assert.deepEqual(lastChange(repo), ["M", "Zbiór 4/2026-07-11 Wpis 151.md"]);
  assert.deepEqual(status(repo), []);
});

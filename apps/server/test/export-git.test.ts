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
const created = (workId: string, title: string, shelf: string, text: string, date: string | null = null) =>
  ev("work.created", { workId, revisionId: `${workId}-1`, title, shelf, date, text, origin: "editor" });

/** Biblioteka w katalogu tymczasowym. Każda zmiana otwiera bazę i ją zamyka, jak osobne uruchomienie serwera. */
function library(events: AnyDraftEvent[] = []) {
  const data = tempDir("kopia-dane");
  const change = (next: AnyDraftEvent[]) => {
    const store = new Store(data);
    try {
      assert.deepEqual(new Engine(store).dispatch(next, true).rejected, []);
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

const log = (repo: string) => git(repo, ["log", "--format=%s"]).trim().split("\n").filter(Boolean);
const lastBody = (repo: string) => git(repo, ["log", "-1", "--format=%b"]).trim();
const head = (repo: string) => git(repo, ["rev-parse", "HEAD"]).trim();
const tree = (repo: string) => git(repo, ["ls-tree", "-r", "--name-only", "-z", "HEAD"]).split("\0").filter(Boolean).sort();
const status = (repo: string) => git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).split("\0").filter(Boolean).sort();
/** Pliki ostatniego wpisu z literą zmiany: tak, jak pokazuje je `git show --name-status`. */
const lastChange = (repo: string) => git(repo, ["show", "--format=", "--name-status", "--no-renames", "-z", "HEAD"]).split("\0").filter(Boolean);

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

test("kopia do repozytorium: pierwszy wpis, brak zmian, zmiany policzone i nazwane po polsku", () => {
  // Dwadzieścia jeden tekstów i spis plików to dwadzieścia dwa pliki: „22 zmienione pliki”, nie „zmienionych”.
  const texts = Array.from({ length: 21 }, (_, index) => created(`t${index}`, `Latarnia ${index + 1}`, index % 2 ? "Dziennik z wyspy" : "Opowiadania", `Latarnik policzył ${index + 1} fal.`, index % 2 ? `2026-11-${String(index + 1).padStart(2, "0")}` : null));
  const { data, change } = library([...texts, created("kosz", "Do kosza", "Opowiadania", "Tego tekstu w kopii nie ma."), ev("work.trashed", { workId: "kosz" })]);
  const repo = repository();
  const day = today();

  const first = copy(["--data", data, "--repo", repo]);
  assert.equal(first.status, 0, first.err);
  assert.deepEqual(log(repo), [`Kopia biblioteki Skryby z ${day}: 22 zmienione pliki`]);
  assert.equal(lastBody(repo), "nowe: 22, zmienione: 0, usunięte: 0");
  assert.match(first.out, /Zapisano 21 tekstów do /, "eksport mówi, co zapisał");
  assert.match(first.out, /Zapisano w historii repozytorium \([0-9a-f]{7,}\): Kopia biblioteki Skryby z /);
  assert.equal(tree(repo).length, 22);
  assert.ok(tree(repo).includes("Opowiadania/Latarnia 1.md") && tree(repo).includes("Dziennik z wyspy/2026-11-02 Latarnia 2.md") && tree(repo).includes(".skryba-export.json"));
  assert.ok(!tree(repo).some((file) => file.includes("Do kosza")), "tekst z kosza nie trafia do kopii");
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
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${day}: 1 zmieniony plik`);
  assert.equal(lastBody(repo), "nowe: 0, zmienione: 1, usunięte: 0");
  assert.deepEqual(lastChange(repo), ["M", "Opowiadania/Latarnia 1.md"]);

  // Poprawka, nowy tekst i tekst wyrzucony do kosza: trzy rodzaje zmian w jednym wpisie, razem ze spisem cztery pliki.
  change([
    ev("work.revised", { workId: "t2", revisionId: "t2-2", baseRevisionId: "t2-1", text: "Fale przyszły później.", origin: "editor" }),
    created("nowy", "Mewy nad molem", "Opowiadania", "Mewy krążyły nad molem."),
    ev("work.trashed", { workId: "t4" }),
  ]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${day}: 4 zmienione pliki`);
  assert.equal(lastBody(repo), "nowe: 1, zmienione: 2, usunięte: 1");
  assert.deepEqual(lastChange(repo), ["M", ".skryba-export.json", "M", "Opowiadania/Latarnia 3.md", "D", "Opowiadania/Latarnia 5.md", "A", "Opowiadania/Mewy nad molem.md"]);
  assert.ok(!tree(repo).includes("Opowiadania/Latarnia 5.md") && !fs.existsSync(path.join(repo, "Opowiadania/Latarnia 5.md")));
  assert.match(git(repo, ["show", "--stat", "--no-renames", "--format=", "HEAD"]), /4 files changed/, "liczba w opisie to liczba plików wpisu");

  // Jedenaście nowych tekstów i spis: „12 zmienionych plików”; potem pięć i spis: „6 zmienionych plików”.
  change(Array.from({ length: 11 }, (_, index) => created(`d${index}`, `Dopisek ${index + 1}`, "Teczka", `Zdanie numer ${index + 1}.`)));
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${day}: 12 zmienionych plików`);
  change(Array.from({ length: 5 }, (_, index) => created(`p${index}`, `Piątka ${index + 1}`, "Teczka", `Zdanie ${index + 1}.`)));
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${day}: 6 zmienionych plików`);
  assert.equal(log(repo).length, 5, "pięć kopii ze zmianami to pięć wpisów, a kopia bez zmian nie zostawiła żadnego");
  assert.deepEqual(status(repo), []);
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
  assert.deepEqual(lastChange(repo), ["A", ".skryba-export.json", "A", "Teczka/Latarnia (2).md", "A", "Teczka/Molo.md"]);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${today()}: 3 zmienione pliki`);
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
  const titles = ["Rozdział [szkic]", "-n", "!ważne", "#hasz", "~tylda", "Gwiazdka * i pytajnik?", "Zażółć gęślą jaźń", "a".repeat(200), "  odstępy  na  brzegach  ", "{klamry} i (nawiasy)", "50% ciszy"];
  const { data, change } = library(titles.map((title, index) => created(`n${index}`, title, index % 2 ? "Zbiór [roboczy]" : "Teczka", `Treść tekstu ${index}.`)));
  const repo = repository();
  const run = copy(["--data", data, "--repo", repo]);
  assert.equal(run.status, 0, run.err);
  const files = tree(repo);
  assert.equal(files.length, titles.length + 1);
  for (const file of ["Zbiór [roboczy]/-n.md", "Teczka/Rozdział [szkic].md", "Teczka/!ważne.md", "Zbiór [roboczy]/#hasz.md", "Teczka/~tylda.md", "Zbiór [roboczy]/Gwiazdka i pytajnik.md", "Teczka/Zażółć gęślą jaźń.md", "Zbiór [roboczy]/{klamry} i (nawiasy).md", "Teczka/50% ciszy.md"]) {
    assert.ok(files.includes(file), `brak ${file} w ${JSON.stringify(files)}`);
  }
  assert.deepEqual(status(repo), []);

  // Zmiana w pliku o takiej nazwie i jego usunięcie też trafiają dokładnie w niego.
  change([ev("work.revised", { workId: "n0", revisionId: "n0-2", baseRevisionId: "n0-1", text: "Szkic po poprawce.", origin: "editor" }), ev("work.trashed", { workId: "n1" })]);
  assert.equal(copy(["--data", data, "--repo", repo]).status, 0);
  assert.deepEqual(lastChange(repo), ["M", ".skryba-export.json", "M", "Teczka/Rozdział [szkic].md", "D", "Zbiór [roboczy]/-n.md"]);
  assert.deepEqual(status(repo), []);
});

test("plików, które wyklucza .gitignore repozytorium, kopia nie dodaje i mówi, ile ich jest", () => {
  const { data } = library([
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
    // Ten sam skrypt z innym repozytorium przechodzi dalej (i staje dopiero na braku eksportu obok siebie).
    const other = copy(["--data", data, "--repo", repository()], env, script);
    assert.equal(other.status, 1);
    assert.match(other.err, /Eksport się nie powiódł/);
  } finally {
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test("trzysta tekstów: pierwsza kopia i kopia po jednej poprawce", () => {
  const { data, change } = library(Array.from({ length: 300 }, (_, index) => created(`w${index}`, `Wpis ${index + 1}`, `Zbiór ${(index % 7) + 1}`, `Treść wpisu numer ${index + 1}.`, `2026-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`)));
  const repo = repository();
  const first = copy(["--data", data, "--repo", repo]);
  assert.equal(first.status, 0, first.err);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${today()}: 301 zmienionych plików`);
  assert.equal(tree(repo).length, 301);

  change([ev("work.revised", { workId: "w150", revisionId: "w150-2", baseRevisionId: "w150-1", text: "Treść po poprawce.", origin: "editor" })]);
  const second = copy(["--data", data, "--repo", repo]);
  assert.equal(second.status, 0, second.err);
  assert.equal(log(repo)[0], `Kopia biblioteki Skryby z ${today()}: 1 zmieniony plik`);
  assert.deepEqual(lastChange(repo), ["M", "Zbiór 4/2026-07-11 Wpis 151.md"]);
  assert.deepEqual(status(repo), []);
});

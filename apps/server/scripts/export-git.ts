/**
 * Kopia biblioteki w repozytorium Git: teksty jako pliki Markdown, a historia ich zmian jako historia repozytorium.
 *
 *   node apps/server/scripts/export-git.ts --data <katalog danych> --repo <katalog w repozytorium> [--push] [--rebuild]
 *
 * Skrypt odtwarza dziennik zdarzeń od miejsca, w którym skończyła poprzednia kopia, i każdą zapisaną wersję tekstu
 * (nową treść, zmianę tytułu albo zbioru, kosz) zapisuje osobnym wpisem z datą tej zmiany i jej opisem z historii
 * w aplikacji. Kolejne autozapisy jednego tekstu z jednej sesji pisania to jeden wpis. Dokąd historia doszła, mówi
 * ostatni wpis (`Skryba-Zdarzenie` w jego opisie), więc nic poza repozytorium tego nie pamięta. Nowe repozytorium
 * dostaje historię od pierwszego zdarzenia biblioteki. Repozytorium z kopią sprzed tej funkcji ma swoje dawne wpisy
 * („Kopia biblioteki Skryby z …”) i od tej pory dokładną historię; `--rebuild` zastępuje je historią od początku
 * biblioteki, ale tylko w repozytorium, w którym nie ma niczego poza kopią, bo zmienia całą jego historię.
 *
 * Repozytorium musi już istnieć (skrypt go nie zakłada) i stać na gałęzi; może to być także podkatalog
 * większego repozytorium. Do historii trafiają wyłącznie pliki, które zapisał albo usunął eksport, i jego
 * spis: cudze pliki w tym samym katalogu, także przygotowane już do zapisania, zostają nietknięte. Plików,
 * które wyklucza `.gitignore`, skrypt nie dodaje i mówi, ile ich jest. Gdy nic się nie zmieniło, historia
 * nie dostaje pustego wpisu.
 *
 * Wysyłka (`git push`) rusza tylko z `--push` i wtedy przy każdym uruchomieniu, także bez zmian: kopia,
 * której wczoraj nie udało się wysłać, wychodzi dziś. Po `--rebuild` wysyłka jest wymuszona (`--force`), dopóki
 * raz się nie uda: nowa historia nie jest dalszym ciągiem tej, którą ma serwer repozytorium. Skrypt nie zna żadnych
 * haseł ani kluczy, nie zapisuje ich i nie zmienia ustawień repozytorium: wysyłka działa tylko z dostępem, który
 * użytkownik uruchamiający skrypt już ma (na przykład klucz SSH tylko do tego repozytorium), a pierwszą wysyłkę,
 * która wiąże gałąź z serwerem, robi człowiek. Może działać przy włączonym serwerze Skryby (tylko czyta bibliotekę).
 *
 * Ten sam skrypt, zbudowany obok serwera (`dist/export-git.mjs`), uruchamia też sam serwer, gdy autor włączy kopię
 * w Ustawieniach (`src/copies.ts`): repozytorium, adres i klucz ustawia wtedy serwer, a skrypt robi to, co tutaj.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type Library, type StoredEvent, type Work, emptyLibrary, replay } from "@skryba/core";
import { MANIFEST, historySteps, libraryTree, manifestOf } from "../src/copy-history.ts";
import { Store } from "../src/store.ts";

const USAGE = "Użycie: export-git.ts --data <katalog danych> --repo <katalog w repozytorium Git> [--push] [--rebuild]";
/** Wiersze opisu wpisu, z których następna kopia czyta, dokąd doszła historia i którego dziennika dotyczy. */
const SEQ_LINE = "Skryba-Zdarzenie";
const JOURNAL_LINE = "Skryba-Dziennik";
/** Plik w katalogu Gita: historia została odbudowana i czeka na wymuszoną wysyłkę. */
const FORCE_MARK = "skryba-wymus-wysylke";
const REBUILD_PREFIX = "skryba-odbudowa-";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Nieznana opcja to błąd, a nie coś do pominięcia: literówka w „--push” nie może po cichu znaczyć „nie wysyłaj”.
const args = process.argv.slice(2);
let dataDir = "";
let repoDir = "";
let push = false;
let rebuild = false;
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--push") {
    push = true;
  } else if (arg === "--rebuild") {
    rebuild = true;
  } else if (arg === "--data" || arg === "--repo") {
    const value = args[++index];
    if (!value || value.startsWith("--")) fail(USAGE);
    if (arg === "--data") dataDir = value;
    else repoDir = value;
  } else {
    fail(`Nieznana opcja: ${arg}\n${USAGE}`);
  }
}
if (!dataDir || !repoDir) fail(USAGE);
// Literówka w ścieżce nie może założyć pustej biblioteki ani nowego katalogu: oba muszą już być.
if (!fs.existsSync(path.join(dataDir, "skryba.sqlite"))) fail(`W ${dataDir} nie ma bazy Skryby.`);
if (!fs.statSync(repoDir, { throwIfNoEntry: false })?.isDirectory()) fail(`Nie ma katalogu ${repoDir}.`);
repoDir = path.resolve(repoDir);

// Zmienne, którymi Git pozwala wskazać inne repozytorium niż to z bieżącego katalogu. Odziedziczone
// (skrypt uruchomiony z haka Gita, z `git rebase --exec`) skierowałyby zapis do cudzego repozytorium.
const env: NodeJS.ProcessEnv = { ...process.env };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX"]) delete env[name];
// Bez terminala nie ma kogo pytać o hasło: Git ma odmówić od razu, zamiast czekać.
if (!process.stdin.isTTY) env.GIT_TERMINAL_PROMPT = "0";

/** Katalog w repozytorium i otoczenie Gita: prawdziwe repozytorium kopii albo tymczasowe, w którym powstaje nowa historia. */
interface Place {
  dir: string;
  env: NodeJS.ProcessEnv;
}
const real: Place = { dir: repoDir, env };

interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

function git(place: Place, parameters: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): GitResult {
  const result = spawnSync("git", parameters, { cwd: place.dir, env: options.env ?? place.env, input: options.input, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (result.error) fail(`Nie udało się uruchomić programu git: ${result.error.message}`);
  return { ok: result.status === 0, out: result.stdout, err: result.stderr.trim() };
}

/** Wynik polecenia, które musi się udać. */
function mustGit(place: Place, what: string, parameters: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const result = git(place, parameters, options);
  if (!result.ok) fail(`${what}\n${result.err}`);
  return result.out;
}

/** Lista rozdzielona znakami zerowymi: tak Git podaje nazwy plików bez cytowania. */
const fields = (text: string) => text.split("\0").filter((field) => field !== "");
const withNul = (paths: string[]) => paths.map((item) => `${item}\0`).join("");

const inside = git(real, ["rev-parse", "--is-inside-work-tree"]);
if (!inside.ok || inside.out.trim() !== "true") {
  fail(`${repoDir} nie jest repozytorium Git. Skrypt go nie zakłada: załóż je sam (git init) i wskaż ponownie.${inside.err ? `\n${inside.err}` : ""}`);
}

/** Wspólny katalog Gita repozytorium, do którego należy `dir` (ten sam dla wszystkich jego kopii roboczych). */
function commonDir(dir: string): string | null {
  const result = git({ dir, env }, ["rev-parse", "--git-common-dir"]);
  if (!result.ok) return null;
  try {
    return fs.realpathSync(path.resolve(dir, result.out.trim()));
  } catch {
    return null;
  }
}
// Teksty autora w repozytorium z kodem Skryby poszłyby w świat razem z kodem.
const codeDir = path.resolve(import.meta.dirname, "../../..");
const codeGit = commonDir(codeDir);
if (codeGit !== null && codeGit === commonDir(repoDir)) {
  fail("To repozytorium z kodem Skryby. Kopia biblioteki musi iść do osobnego, prywatnego repozytorium.");
}

// Pliki, którymi Git zaznacza działanie przerwane w połowie; wpis dopisany w jego trakcie trafiłby nie tam, gdzie trzeba.
const UNDERWAY = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"];
const marks = mustGit(real, "Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", ...UNDERWAY.flatMap((name) => ["--git-path", name])]).split("\n");
if (marks.some((file) => file !== "" && fs.existsSync(path.resolve(repoDir, file)))) {
  fail("W repozytorium trwa scalanie, przenoszenie zmian albo szukanie błędu (merge, rebase, cherry-pick, revert, bisect). Dokończ je albo przerwij; kopia poczeka do następnego uruchomienia.");
}
const onBranch = git(real, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
if (!onBranch.ok) {
  fail("Repozytorium nie stoi na żadnej gałęzi (HEAD wskazuje wprost na commit). Przełącz je na gałąź, na której ma rosnąć kopia.");
}
const branch = onBranch.out.trim();
const gitDir = mustGit(real, "Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", "--absolute-git-dir"]).trim();
const forceMark = path.join(gitDir, FORCE_MARK);

function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const units = n % 10;
  const tens = n % 100;
  return units >= 2 && units <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
}

/** Ścieżki ze spisu eksportu w zapisie Gita; tylko takie, które nie wychodzą poza katalog kopii. */
function manifestPaths(text: string | null): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text ?? "");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is string => typeof item === "string" && item !== "")
    .map((item) => item.split(path.sep).join("/"))
    .filter((item) => !path.posix.isAbsolute(item) && !item.split("/").includes(".."));
}

function readOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * Podpis wpisów: z otoczenia, z ustawień repozytorium albo użytkownika. Gdy nie ma żadnego (usługa systemowa bez
 * katalogu domowego), wpis dostaje neutralny podpis tylko na czas polecenia: nic nie trafia do ustawień. Liczony
 * raz, w prawdziwym repozytorium, bo historia odbudowywana obok niego ma mieć ten sam.
 */
function signature(): NodeJS.ProcessEnv {
  const configured = (key: string) => git(real, ["config", "--get", key]).out.trim();
  const signed: NodeJS.ProcessEnv = {};
  for (const role of ["author", "committer"]) {
    const variable = `GIT_${role.toUpperCase()}`;
    signed[`${variable}_NAME`] = env[`${variable}_NAME`] || configured(`${role}.name`) || configured("user.name") || "Skryba";
    signed[`${variable}_EMAIL`] = env[`${variable}_EMAIL`] || configured(`${role}.email`) || configured("user.email") || env.EMAIL || "skryba@localhost";
  }
  return signed;
}
const signed = signature();

const store = new Store(dataDir);
process.on("exit", () => {
  try {
    store.close();
  } catch {
    /* już zamknięta */
  }
});
/** Który to dziennik: po wymianie albo odtworzeniu bazy numery zdarzeń znaczą co innego niż w dawnej kopii. */
const journal = store.replacedAt();
/** Kopia kończy na zdarzeniu, które było ostatnie, gdy ruszyła; co serwer dopisze w jej trakcie, weźmie następna. */
const lastSeq = store.lastSeq();

function* eventsBetween(after: number, upTo: number): Generator<StoredEvent> {
  for (const event of store.after(after)) {
    if (event.seq > upTo) return;
    yield event;
  }
}

const libraryAt = (seq: number): Library => replay(emptyLibrary(), eventsBetween(0, seq), () => {});

const today = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const trailers = (seq: number) => `${SEQ_LINE}: ${seq}\n${JOURNAL_LINE}: ${journal}`;

/**
 * Które z podanych ścieżek wykluczają reguły `.gitignore`. Git dostaje je jako nazwy plików, nie wzorce: nazwa
 * pliku kopii nie zaczyna się dwukropkiem ani nie ma gwiazdki (`safeName`), a nawiasy kwadratowe czyta tu dosłownie.
 */
function ignoredAmong(place: Place, paths: string[]): Set<string> {
  if (paths.length === 0) return new Set();
  const result = spawnSync("git", ["check-ignore", "-z", "--stdin"], { cwd: place.dir, env: place.env, input: withNul(paths), encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  // 0: coś jest wykluczone, 1: nic; każdy inny wynik to błąd, a nie „nic nie jest wykluczone”.
  if (result.error || (result.status !== 0 && result.status !== 1)) fail(`Nie udało się sprawdzić reguł .gitignore repozytorium.\n${(result.stderr ?? "").trim()}`);
  return new Set(fields(result.stdout));
}

interface Copied {
  /** Ile wpisów przybyło w historii. */
  commits: number;
  texts: number;
  ignored: number;
  /** Repozytorium miało kopię sprzed historii wersji albo kopię innego dziennika: historia idzie dalej od dzisiejszego stanu. */
  fresh: "legacy" | "replaced" | null;
}

/**
 * Doprowadza historię repozytorium do ostatniego zdarzenia dziennika: najpierw wyrównuje pliki ze stanem, na którym
 * skończyła poprzednia kopia (zwykle nie ma czego), potem zapisuje krok po kroku to, co stało się od niej.
 */
function copyInto(place: Place): Copied {
  const root = place.dir;
  // Git podaje stan względem korzenia repozytorium, a przyjmuje ścieżki względem bieżącego katalogu.
  const prefix = mustGit(place, "Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", "--show-prefix"]).trim();
  const born = git(place, ["rev-parse", "--verify", "--quiet", "HEAD"]).ok;
  const kept = born ? git(place, ["show", `HEAD:${prefix}${MANIFEST}`]) : null;
  const onDisk = readOrNull(path.join(root, MANIFEST));
  const before = new Set([...manifestPaths(onDisk), ...manifestPaths(kept?.ok ? kept.out : null)]);
  let listed = onDisk !== null || kept?.ok === true;

  // Dokąd doszła historia: mówi to ostatni wpis kopii. Bez niego nowe repozytorium zaczyna od pierwszego zdarzenia,
  // a repozytorium z kopią sprzed historii wersji od dzisiejszego stanu: jego dawnych wpisów nie da się rozłożyć.
  let from = 0;
  let fresh: Copied["fresh"] = null;
  if (born) {
    const told = git(place, ["log", "-1", "--extended-regexp", `--grep=^${SEQ_LINE}: [0-9]+$`, "--format=%B", "HEAD"]).out;
    const seq = new RegExp(`^${SEQ_LINE}: (\\d+)$`, "m").exec(told);
    const of = new RegExp(`^${JOURNAL_LINE}: (\\d+)$`, "m").exec(told);
    if (seq) {
      if (Number(of?.[1] ?? 0) === journal && Number(seq[1]) <= lastSeq) from = Number(seq[1]);
      else fresh = "replaced";
    } else if (kept?.ok) {
      fresh = "legacy";
    }
    if (fresh) from = lastSeq;
  }

  const rendered = new WeakMap<Work, string>();
  /** Wszystko, co eksport kiedykolwiek zapisał: nazwa spoza tego zbioru, pod którą leży plik, należy do kogoś innego. */
  const mine = new Set([...before].map((item) => item.toLowerCase()));
  const foreign = new Map<string, boolean>();
  const taken = (relative: string): boolean => {
    const key = relative.toLowerCase();
    if (mine.has(key)) return false;
    let there = foreign.get(key);
    if (there === undefined) {
      there = fs.existsSync(path.join(root, relative));
      foreign.set(key, there);
    }
    return there;
  };
  const treeOf = (library: Library): Map<string, string> => {
    const tree = libraryTree(library, taken, rendered);
    // Spis znika dopiero razem z repozytorium: pusty mówi, że eksport nie ma już tu żadnego pliku.
    if (tree.size > 0 || listed) {
      tree.set(MANIFEST, manifestOf(tree.keys()));
      listed = true;
    }
    for (const relative of tree.keys()) mine.add(relative.toLowerCase());
    return tree;
  };
  const write = (relative: string, content: string) => {
    const target = path.join(root, relative);
    if (readOrNull(target) === content) return;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  const remove = (relative: string) => {
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep) || !(target.endsWith(".md") || relative === MANIFEST)) return;
    fs.rmSync(target, { force: true });
    // Katalog zbioru, w którym nic nie zostało (zbiór dostał inną nazwę), znika razem z ostatnim plikiem.
    const parent = path.dirname(target);
    if (parent !== root) {
      try {
        fs.rmdirSync(parent);
      } catch {
        /* nie jest pusty */
      }
    }
  };
  const add = (paths: string[]) => mustGit(place, "Nie udało się przygotować plików kopii do zapisania.", ["--literal-pathspecs", "add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: withNul(paths) });
  const commit = (paths: string[], subject: string, body: string, at?: string): GitResult =>
    git(place, ["--literal-pathspecs", "commit", "--quiet", "-m", subject, "-m", body, "--pathspec-from-file=-", "--pathspec-file-nul"], {
      input: withNul(paths),
      // Data autora to chwila zmiany w bibliotece; data zatwierdzenia zostaje chwilą kopii.
      env: { ...place.env, ...signed, ...(at ? { GIT_AUTHOR_DATE: `@${Math.floor(Date.parse(at) / 1000)} +0000` } : {}) },
    });

  // 1. Pliki i historia mają się zgadzać ze stanem biblioteki po zdarzeniu `from`.
  const base = libraryAt(from);
  let tree = treeOf(base);
  for (const [relative, content] of tree) write(relative, content);
  for (const relative of before) if (!tree.has(relative)) remove(relative);
  /** Wszystko, co eksport mógł zapisać albo usunąć: jego pliki z tego i z poprzedniego razu oraz sam spis. */
  const own = new Set([MANIFEST, ...before, ...tree.keys()]);
  const ignoredPaths = new Map<string, boolean>();
  const toAdd: string[] = [];
  for (const entry of fields(mustGit(place, "Nie udało się sprawdzić, co się zmieniło w repozytorium.", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored", "--no-renames", "--", "."]))) {
    const index = entry[0] ?? " ";
    const worktree = entry[1] ?? " ";
    const full = entry.slice(3);
    if (!full.startsWith(prefix)) continue;
    const file = full.slice(prefix.length);
    if (!own.has(file)) continue;
    if (index === "!") {
      ignoredPaths.set(file, true);
      continue;
    }
    if (index === "U" || worktree === "U" || (index === worktree && (index === "A" || index === "D"))) {
      fail(`Plik ${file} jest w repozytorium w konflikcie po nieudanym scalaniu. Rozwiąż go, kopia poczeka do następnego uruchomienia.`);
    }
    if (worktree !== " ") toAdd.push(file);
  }
  if (toAdd.length > 0) add(toAdd);
  // Liczy się różnica między ostatnim wpisem historii a tym, co przygotowane: także po uruchomieniu, które
  // przygotowało pliki, ale wpisu nie zdążyło zrobić.
  const staged = fields(mustGit(place, "Nie udało się sprawdzić, co jest przygotowane do zapisania.", ["diff", "--cached", "--name-status", "--no-renames", "-z", "--relative"]));
  const changed: string[] = [];
  const counts = { added: 0, modified: 0, deleted: 0 };
  for (let index = 0; index + 1 < staged.length; index += 2) {
    const file = staged[index + 1] ?? "";
    if (!own.has(file)) continue;
    changed.push(file);
    const kind = staged[index]?.[0];
    if (kind === "A") counts.added++;
    else if (kind === "D") counts.deleted++;
    else counts.modified++;
  }
  let commits = 0;
  if (changed.length > 0) {
    const subject = `Kopia biblioteki Skryby z ${today()}: ${changed.length} ${plural(changed.length, "zmieniony plik", "zmienione pliki", "zmienionych plików")}`;
    const body = `nowe: ${counts.added}, zmienione: ${counts.modified}, usunięte: ${counts.deleted}\n\n${trailers(from)}`;
    // Ścieżki podane wprost: do wpisu wchodzą tylko one, a to, co autor sam przygotował obok, czeka dalej.
    const made = commit(changed, subject, body);
    if (!made.ok) fail(`Nie udało się zapisać kopii w historii repozytorium.\n${made.err}`);
    commits++;
  } else if (fresh) {
    // Nic się nie zmieniło, a historia musi gdzieś zapisać, od którego zdarzenia idzie dalej: wpis bez plików,
    // zrobiony obok tego, co autor ma przygotowane do zapisania.
    const subject = `Kopia biblioteki Skryby z ${today()}: ${fresh === "legacy" ? "odtąd osobny wpis dla każdej wersji tekstu" : "biblioteka wymieniona, historia idzie dalej od jej obecnego stanu"}`;
    const made = mustGit(place, "Nie udało się zapisać kopii w historii repozytorium.", ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", subject, "-m", trailers(from)], { env: { ...place.env, ...signed } }).trim();
    mustGit(place, "Nie udało się zapisać kopii w historii repozytorium.", ["update-ref", "-m", "Skryba: kopia biblioteki", "HEAD", made]);
    commits++;
  }

  // 2. Co stało się w bibliotece od tamtej pory, krok po kroku.
  for (const step of historySteps(base, eventsBetween(from, lastSeq))) {
    const next = treeOf(step.library);
    const touched: string[] = [];
    for (const [relative, content] of next) {
      if (tree.get(relative) === content) continue;
      write(relative, content);
      touched.push(relative);
    }
    for (const relative of tree.keys()) {
      if (next.has(relative)) continue;
      remove(relative);
      touched.push(relative);
    }
    tree = next;
    if (touched.length === 0) continue;
    const unknown = touched.filter((relative) => !ignoredPaths.has(relative));
    if (unknown.length > 0) {
      const hidden = ignoredAmong(place, unknown);
      for (const relative of unknown) ignoredPaths.set(relative, hidden.has(relative));
    }
    const paths = touched.filter((relative) => ignoredPaths.get(relative) !== true);
    if (paths.length === 0) continue;
    add(paths);
    const made = commit(paths, step.subject, step.note ? `${step.note}\n\n${trailers(step.seq)}` : trailers(step.seq), step.at);
    if (!made.ok) {
      // Wpis bez zmian (plik miał już tę treść) nie jest błędem; każda inna odmowa Gita jest.
      if (git(place, ["--literal-pathspecs", "diff", "--cached", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: withNul(paths) }).ok) continue;
      fail(`Nie udało się zapisać kopii w historii repozytorium.\n${made.err}`);
    }
    commits++;
  }
  let ignored = 0;
  for (const [relative, hidden] of ignoredPaths) if (hidden && tree.has(relative)) ignored++;
  return { commits, texts: tree.size - (tree.has(MANIFEST) ? 1 : 0), ignored, fresh };
}

/**
 * Zastępuje historię repozytorium historią od pierwszego zdarzenia biblioteki. Nowa powstaje w tymczasowym
 * repozytorium obok i dopiero cała, gotowa, staje się gałęzią kopii: przerwana odbudowa niczego nie zmienia.
 */
function rebuildHistory(): void {
  const refuse = (why: string): never => fail(`Historia repozytorium zostaje, jaka była: ${why}`);
  const prefix = mustGit(real, "Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", "--show-prefix"]).trim();
  if (prefix !== "") refuse("kopia leży w podkatalogu większego repozytorium, a odbudowa zmienia historię całego.");
  const kept = git(real, ["show", `HEAD:${MANIFEST}`]);
  const own = new Set([MANIFEST, ...manifestPaths(kept.ok ? kept.out : null), ...manifestPaths(readOrNull(path.join(repoDir, MANIFEST)))]);
  const tracked = fields(mustGit(real, "Nie udało się sprawdzić, co jest w repozytorium.", ["ls-tree", "-r", "--name-only", "-z", "HEAD"]));
  const prepared = fields(mustGit(real, "Nie udało się sprawdzić, co jest przygotowane do zapisania.", ["diff", "--cached", "--name-only", "--no-renames", "-z"]));
  const others = [...new Set([...tracked, ...prepared])].filter((file) => !own.has(file));
  if (others.length > 0) {
    refuse(`są w nim pliki spoza kopii (${others.slice(0, 3).join(", ")}${others.length > 3 ? " i inne" : ""}), a odbudowa zmieniłaby także ich historię.`);
  }
  const final = libraryTree(libraryAt(lastSeq), () => false);
  if (final.size === 0) refuse("biblioteka nie ma żadnego tekstu.");
  const hidden = [...ignoredAmong(real, [...final.keys()])];
  if (hidden.length > 0) refuse(`${hidden.length} ${plural(hidden.length, "plik kopii wyklucza", "pliki kopii wyklucza", "plików kopii wyklucza")} .gitignore, a nowa historia powstaje bez tych reguł.`);

  // Po odbudowie przerwanej w połowie (zabity proces) zostaje tylko katalog tymczasowy.
  for (const entry of fs.readdirSync(gitDir)) if (entry.startsWith(REBUILD_PREFIX)) fs.rmSync(path.join(gitDir, entry), { recursive: true, force: true });
  const scratch = fs.mkdtempSync(path.join(gitDir, REBUILD_PREFIX));
  process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
  // Porządki Gita w tle ścigałyby się z usunięciem katalogu.
  const place: Place = { dir: scratch, env: { ...env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "gc.auto", GIT_CONFIG_VALUE_0: "0" } };
  mustGit(place, "Nie udało się przygotować miejsca na nową historię.", ["init", "--quiet", `--initial-branch=${branch}`]);
  const built = copyInto(place);
  if (built.commits === 0) refuse("z dziennika zdarzeń nie powstał żaden wpis.");
  // Jedyne miejsce, w którym Git czyta z dysku inne repozytorium: to, które przed chwilą powstało obok.
  const scratchRef = "refs/skryba/odbudowa";
  mustGit(real, "Nie udało się przenieść nowej historii do repozytorium.", ["fetch", "--quiet", "--no-tags", scratch, `+refs/heads/${branch}:${scratchRef}`], { env: { ...env, GIT_ALLOW_PROTOCOL: "file" } });
  // Od tej chwili serwer repozytorium ma inną historię niż to: znak zostaje, aż wysyłka się uda.
  fs.writeFileSync(forceMark, `${new Date().toISOString()}\n`);
  mustGit(real, "Nie udało się zastąpić historii repozytorium.", ["update-ref", "-m", "Skryba: historia odbudowana od początku biblioteki", `refs/heads/${branch}`, scratchRef]);
  git(real, ["update-ref", "-d", scratchRef]);
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`Historia repozytorium odbudowana od początku biblioteki: ${built.commits} ${plural(built.commits, "wpis", "wpisy", "wpisów")}.`);
}

if (rebuild) {
  if (git(real, ["rev-parse", "--verify", "--quiet", "HEAD"]).ok) rebuildHistory();
  else console.log("Repozytorium nie ma jeszcze historii: pierwsza kopia zapisze ją od początku biblioteki.");
}

const copied = copyInto(real);
console.log(`W kopii ${plural(copied.texts, "jest", "są", "jest")} ${copied.texts} ${plural(copied.texts, "tekst", "teksty", "tekstów")}.`);
if (copied.ignored > 0) {
  console.log(`Poza kopią: ${copied.ignored} ${plural(copied.ignored, "plik, który", "pliki, które", "plików, które")} wyklucza .gitignore repozytorium.`);
}
if (copied.commits === 0) {
  console.log("Bez zmian od poprzedniej kopii: historia repozytorium nie dostała nowego wpisu.");
} else {
  const head = git(real, ["rev-parse", "--short", "HEAD"]).out.trim();
  const newest = git(real, ["log", "-1", "--format=%s"]).out.trim();
  console.log(`Zapisano w historii repozytorium ${copied.commits} ${plural(copied.commits, "wpis", "wpisy", "wpisów")} (${head}); ostatni: ${newest}.`);
}
if (copied.fresh === "replaced") console.log("Biblioteka ma inny dziennik zdarzeń niż poprzednia kopia: historia idzie dalej od jej obecnego stanu.");

if (push) {
  const forced = fs.existsSync(forceMark);
  const sent = git(real, forced ? ["push", "--force"] : ["push"]);
  if (!sent.ok) {
    fail(`Nie udało się wysłać kopii (git push). Kopia jest zapisana w repozytorium na tym komputerze i wyjdzie przy następnym uruchomieniu z --push.\n${sent.err}`);
  }
  if (forced) fs.rmSync(forceMark, { force: true });
  console.log(forced ? "Wysłano repozytorium na serwer z odbudowaną historią (git push --force)." : "Wysłano repozytorium na serwer (git push).");
}

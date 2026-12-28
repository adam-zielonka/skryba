/**
 * Kopia biblioteki w repozytorium Git: eksport do plików Markdown (`export.ts`) i zapis w historii
 * repozytorium, o ile od poprzedniej kopii coś się zmieniło.
 *
 *   node apps/server/scripts/export-git.ts --data <katalog danych> --repo <katalog w repozytorium> [--push]
 *
 * Repozytorium musi już istnieć (skrypt go nie zakłada) i stać na gałęzi; może to być także podkatalog
 * większego repozytorium. Do historii trafiają wyłącznie pliki, które zapisał albo usunął eksport, i jego
 * spis: cudze pliki w tym samym katalogu, także przygotowane już do zapisania, zostają nietknięte. Plików,
 * które wyklucza `.gitignore`, skrypt nie dodaje i mówi, ile ich jest. Gdy nic się nie zmieniło, historia
 * nie dostaje pustego wpisu.
 *
 * Wysyłka (`git push`) rusza tylko z `--push` i wtedy przy każdym uruchomieniu, także bez zmian: kopia,
 * której wczoraj nie udało się wysłać, wychodzi dziś. Skrypt nie zna żadnych haseł ani kluczy, nie zapisuje
 * ich i nie zmienia ustawień repozytorium: wysyłka działa tylko z dostępem, który użytkownik uruchamiający
 * skrypt już ma (na przykład klucz SSH tylko do tego repozytorium), a pierwszą wysyłkę, która wiąże gałąź
 * z serwerem, robi człowiek. Może działać przy włączonym serwerze Skryby (tylko czyta bibliotekę).
 *
 * Ten sam skrypt, zbudowany obok serwera (`dist/export-git.mjs`), uruchamia też sam serwer, gdy autor włączy kopię
 * w Ustawieniach (`src/copies.ts`): repozytorium, adres i klucz ustawia wtedy serwer, a skrypt robi to, co tutaj.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const USAGE = "Użycie: export-git.ts --data <katalog danych> --repo <katalog w repozytorium Git> [--push]";
/** Spis plików, który zostawia po sobie `export.ts`. */
const MANIFEST = ".skryba-export.json";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Nieznana opcja to błąd, a nie coś do pominięcia: literówka w „--push” nie może po cichu znaczyć „nie wysyłaj”.
const args = process.argv.slice(2);
let dataDir = "";
let repoDir = "";
let push = false;
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--push") {
    push = true;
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

interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

function git(parameters: string[], options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv } = {}): GitResult {
  const result = spawnSync("git", parameters, { cwd: options.cwd ?? repoDir, env: options.env ?? env, input: options.input, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (result.error) fail(`Nie udało się uruchomić programu git: ${result.error.message}`);
  return { ok: result.status === 0, out: result.stdout, err: result.stderr.trim() };
}

/** Wynik polecenia, które musi się udać. */
function mustGit(what: string, parameters: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const result = git(parameters, options);
  if (!result.ok) fail(`${what}\n${result.err}`);
  return result.out;
}

/** Lista rozdzielona znakami zerowymi: tak Git podaje nazwy plików bez cytowania. */
const fields = (text: string) => text.split("\0").filter((field) => field !== "");
const withNul = (paths: string[]) => paths.map((item) => `${item}\0`).join("");

const inside = git(["rev-parse", "--is-inside-work-tree"]);
if (!inside.ok || inside.out.trim() !== "true") {
  fail(`${repoDir} nie jest repozytorium Git. Skrypt go nie zakłada: załóż je sam (git init) i wskaż ponownie.${inside.err ? `\n${inside.err}` : ""}`);
}

/** Wspólny katalog Gita repozytorium, do którego należy `dir` (ten sam dla wszystkich jego kopii roboczych). */
function commonDir(dir: string): string | null {
  const result = git(["rev-parse", "--git-common-dir"], { cwd: dir });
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
const marks = mustGit("Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", ...UNDERWAY.flatMap((name) => ["--git-path", name])]).split("\n");
if (marks.some((file) => file !== "" && fs.existsSync(path.resolve(repoDir, file)))) {
  fail("W repozytorium trwa scalanie, przenoszenie zmian albo szukanie błędu (merge, rebase, cherry-pick, revert, bisect). Dokończ je albo przerwij; kopia poczeka do następnego uruchomienia.");
}
if (!git(["symbolic-ref", "--quiet", "HEAD"]).ok) {
  fail("Repozytorium nie stoi na żadnej gałęzi (HEAD wskazuje wprost na commit). Przełącz je na gałąź, na której ma rosnąć kopia.");
}

/** Ścieżki ze spisu eksportu w zapisie Gita; tylko takie, które nie wychodzą poza katalog kopii. */
function manifest(): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(repoDir, MANIFEST), "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is string => typeof item === "string" && item !== "")
    .map((item) => item.split(path.sep).join("/"))
    .filter((item) => !path.posix.isAbsolute(item) && !item.split("/").includes(".."));
}

const before = manifest();
// Eksport leży obok tego skryptu w tej samej postaci: w źródłach `export.ts`, w wydaniu zbudowany `export.mjs`.
const exporter = path.join(import.meta.dirname, `export${path.extname(import.meta.filename)}`);
const exported = spawnSync(process.execPath, [...process.execArgv, exporter, "--data", dataDir, "--out", repoDir], { stdio: ["ignore", "inherit", "inherit"] });
if (exported.error || exported.status !== 0) fail("Eksport się nie powiódł; w historii repozytorium niczego nie zapisano.");
/** Wszystko, co eksport mógł zapisać albo usunąć: jego pliki z tego i z poprzedniego razu oraz sam spis. */
const own = new Set([MANIFEST, ...before, ...manifest()]);

// Git podaje stan względem korzenia repozytorium, a przyjmuje ścieżki względem bieżącego katalogu.
const prefix = mustGit("Nie udało się sprawdzić stanu repozytorium.", ["rev-parse", "--show-prefix"]).trim();
const toAdd: string[] = [];
let ignored = 0;
for (const entry of fields(mustGit("Nie udało się sprawdzić, co się zmieniło w repozytorium.", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored", "--no-renames", "--", "."]))) {
  const index = entry[0] ?? " ";
  const tree = entry[1] ?? " ";
  const full = entry.slice(3);
  if (!full.startsWith(prefix)) continue;
  const file = full.slice(prefix.length);
  if (!own.has(file)) continue;
  if (index === "!") {
    ignored++;
    continue;
  }
  if (index === "U" || tree === "U" || (index === tree && (index === "A" || index === "D"))) {
    fail(`Plik ${file} jest w repozytorium w konflikcie po nieudanym scalaniu. Rozwiąż go, kopia poczeka do następnego uruchomienia.`);
  }
  if (tree !== " ") toAdd.push(file);
}
if (toAdd.length > 0) {
  mustGit("Nie udało się przygotować plików kopii do zapisania.", ["--literal-pathspecs", "add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: withNul(toAdd) });
}

// Liczy się różnica między ostatnim wpisem historii a tym, co przygotowane: także po uruchomieniu, które
// przygotowało pliki, ale wpisu nie zdążyło zrobić.
const staged = fields(mustGit("Nie udało się sprawdzić, co jest przygotowane do zapisania.", ["diff", "--cached", "--name-status", "--no-renames", "-z", "--relative"]));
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

function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const units = n % 10;
  const tens = n % 100;
  return units >= 2 && units <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
}

if (ignored > 0) {
  console.log(`Poza kopią: ${ignored} ${plural(ignored, "plik, który", "pliki, które", "plików, które")} wyklucza .gitignore repozytorium.`);
}

if (changed.length === 0) {
  console.log("Bez zmian od poprzedniej kopii: historia repozytorium nie dostała nowego wpisu.");
} else {
  // Autor wpisu z ustawień repozytorium albo użytkownika. Gdy nie ma żadnych (usługa systemowa bez katalogu
  // domowego), wpis dostaje neutralny podpis tylko na czas tego polecenia: nic nie trafia do ustawień.
  const configured = (key: string) => git(["config", "--get", key]).out.trim() !== "";
  const signed: NodeJS.ProcessEnv = { ...env };
  for (const role of ["author", "committer"]) {
    const variable = `GIT_${role.toUpperCase()}`;
    if (!signed[`${variable}_NAME`] && !configured(`${role}.name`) && !configured("user.name")) signed[`${variable}_NAME`] = "Skryba";
    if (!signed[`${variable}_EMAIL`] && !signed.EMAIL && !configured(`${role}.email`) && !configured("user.email")) signed[`${variable}_EMAIL`] = "skryba@localhost";
  }
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const subject = `Kopia biblioteki Skryby z ${date}: ${changed.length} ${plural(changed.length, "zmieniony plik", "zmienione pliki", "zmienionych plików")}`;
  const body = `nowe: ${counts.added}, zmienione: ${counts.modified}, usunięte: ${counts.deleted}`;
  // Ścieżki podane wprost: do wpisu wchodzą tylko one, a to, co autor sam przygotował obok, czeka dalej.
  mustGit("Nie udało się zapisać kopii w historii repozytorium.", ["--literal-pathspecs", "commit", "--quiet", "-m", subject, "-m", body, "--pathspec-from-file=-", "--pathspec-file-nul"], { input: withNul(changed), env: signed });
  const head = git(["rev-parse", "--short", "HEAD"]).out.trim();
  console.log(`Zapisano w historii repozytorium (${head}): ${subject}.`);
}

if (push) {
  const sent = git(["push"]);
  if (!sent.ok) {
    fail(`Nie udało się wysłać kopii (git push). Kopia jest zapisana w repozytorium na tym komputerze i wyjdzie przy następnym uruchomieniu z --push.\n${sent.err}`);
  }
  console.log("Wysłano repozytorium na serwer (git push).");
}

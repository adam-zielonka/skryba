/**
 * Import istniejących tekstów do biblioteki Skryby.
 *
 *   node apps/server/scripts/import.ts git <repozytorium> --data <katalog> [--subdir src]
 *        [--split Sennik/ --split "Powieść.md"] [--root-shelf Opowiadania] [--book "Tytuł książki"]
 *        [--source-id nazwa] [--zone Europe/Warsaw] [--dry-run]
 *   node apps/server/scripts/import.ts apple-journal <katalog-eksportu> --data <katalog>
 *        [--shelf Dziennik] [--assign] [--dry-run]
 *   node apps/server/scripts/import.ts onenote <katalog-z-one2html> --data <katalog>
 *        [--shelf "Sekcja=Zbiór"] [--collection Zbiór] [--skip Sekcja] [--page "Tytuł strony"]
 *        [--source-id nazwa] [--dry-run]
 *
 * Katalog z plikami staje się zbiorem: dziennikiem (gdy każdy jego tekst ma datę w nagłówku
 * sekcji), teczką albo — z opcją --book — książką z rozdziałami w kolejności nazw plików.
 * Nazwy porównuje się znak po znaku, więc „10.” stoi przed „2.”: numeruj 02, 03 … 10.
 *
 * Tekst bez daty w nagłówku dostaje dzień i godzinę swojej pierwszej zmiany w repozytorium, na zegarze jej
 * autora (z przesunięciem czasu zapisanym w zmianie). Zmiana zapisana w czasie uniwersalnym (edytor na stronie
 * serwisu z repozytoriami) nie mówi, która była u autora godzina: `--zone` podaje strefę, w której ją czytać.
 * Wpis z datą w nagłówku bierze godzinę z pierwszego wiersza treści, gdy jest nim sama godzina („05:40”).
 * Powtórzony import uzupełnia godzinę tekstom, które biblioteka ma z importu sprzed czytania godzin.
 *
 * Tekst z repozytorium import rozpoznaje przy powtórce po nazwie źródła, ścieżce i tytule.
 * Nazwą źródła jest nazwa katalogu repozytorium, chyba że podasz --source-id. Powtórka z kopii
 * pod inną nazwą albo po zmianie tytułu założyłaby te same teksty drugi raz: raport przed zapisem
 * mówi, ile tekstów jest nowych, a ile biblioteka już ma, więc zacznij od --dry-run.
 *
 * Eksport całego
 * Dziennika Apple nie zawiera podziału na dzienniki; żeby go odtworzyć, wyeksportuj
 * każdy dziennik osobno i zaimportuj z `--shelf <nazwa> --assign`: wpisy już obecne
 * w bibliotece zostaną przeniesione do wskazanego dziennika.
 *
 * Notes OneNote trzeba najpierw przerobić na HTML programem one2html. Każda sekcja
 * (katalog ze stronami) staje się dziennikiem o swojej nazwie; `--shelf` kieruje ją
 * do innego zbioru (także kilka sekcji do jednego), `--collection` robi ze zbioru
 * teczkę, a `--skip` pomija sekcję. Sekcję wskazuje pełna ścieżka albo sama nazwa.
 * `--page` (można powtarzać) ogranicza import do stron o podanych tytułach.
 *
 * Serwer musi być na czas importu zatrzymany. Ponowne uruchomienie tego samego
 * importu niczego nie dubluje. `--dry-run` tylko liczy, co zostałoby zapisane.
 * Nieznana opcja zatrzymuje import: literówka w `--dry-run` nie może zrobić z próby zapisu.
 * Zdarzenie odrzucone przez bibliotekę kończy import kodem błędu, choć reszta jest już zapisana.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AnyDraftEvent, entryOf } from "@skryba/core";
import { Engine } from "../src/engine.ts";
import { type JournalEntry, parseEntry, planJournalImport } from "../src/import/apple-journal.ts";
import { type Change, type HeadFile, planGitImport } from "../src/import/git-history.ts";
import { type NotePage, parsePage, planNoteImport } from "../src/import/onenote.ts";
import { claim, serverIsRunning } from "../src/lock.ts";
import { Store } from "../src/store.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

type OptionKind = "flag" | "one" | "many";

/** Opcje wspólne i własne każdego polecenia: bez wartości, najwyżej raz albo wielokrotnie. */
const COMMON: Record<string, OptionKind> = { data: "one", "dry-run": "flag" };
const COMMANDS: Record<string, Record<string, OptionKind>> = {
  git: { subdir: "one", split: "many", "root-shelf": "one", book: "many", "source-id": "one", zone: "one" },
  "apple-journal": { shelf: "one", assign: "flag" },
  onenote: { shelf: "many", collection: "many", skip: "many", page: "many", "source-id": "one" },
};
const USAGE = "Użycie: import.ts <git|apple-journal|onenote> <źródło> --data <katalog danych> [opcje] [--dry-run]";

function parseArgs(argv: string[]): { command: string; source: string; flags: Map<string, string[]> } {
  const known = new Map<string, OptionKind>(Object.entries(COMMON));
  for (const options of Object.values(COMMANDS)) for (const [name, kind] of Object.entries(options)) if (!known.has(name)) known.set(name, kind);
  const nameOf = (arg: string) => (arg.startsWith("--") ? arg.slice(2).split("=")[0] ?? "" : null);

  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const name = nameOf(arg);
    if (name === null) {
      positional.push(arg);
      continue;
    }
    const kind = known.get(name);
    if (kind === undefined) fail(`Nieznana opcja --${name}. ${USAGE}`);
    const inline = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : undefined;
    if (kind === "flag") {
      if (inline !== undefined) fail(`Opcja --${name} nie przyjmuje wartości.`);
      flags.set(name, ["1"]);
      continue;
    }
    const next = argv[i + 1];
    const value = inline ?? (next !== undefined && !known.has(nameOf(next) ?? "") ? argv[++i] : undefined);
    if (value === undefined || value === "") fail(`Opcja --${name} wymaga wartości.`);
    flags.set(name, [...(flags.get(name) ?? []), value]);
  }

  const [command, source, ...surplus] = positional;
  if (!command || !source || !flags.has("data")) fail(USAGE);
  const own = COMMANDS[command];
  if (!Object.hasOwn(COMMANDS, command) || !own) fail(`Nieznane polecenie: ${command}`);
  if (surplus.length > 0) fail(`Za dużo argumentów: ${surplus.join(" ")}. Nazwę ze spacjami ujmij w cudzysłów.`);
  for (const [name, values] of flags) {
    const kind = COMMON[name] ?? own[name];
    if (kind === undefined) fail(`Opcja --${name} nie dotyczy polecenia ${command}.`);
    if (kind !== "many" && values.length > 1) fail(`Opcja --${name} może wystąpić tylko raz.`);
  }
  return { command, source, flags };
}

const { command, source, flags } = parseArgs(process.argv.slice(2));
const dataDir = flags.get("data")?.[0] ?? "";
const dryRun = flags.has("dry-run");
if (!fs.existsSync(source)) fail(`Nie ma takiego źródła: ${source}`);
if (serverIsRunning(dataDir)) fail("Serwer Skryby korzysta teraz z tego katalogu danych. Zatrzymaj go na czas importu.");
// Na czas zapisu katalog jest zajęty także dla serwera: dziennik zdarzeń ma jednego pisarza.
if (!dryRun) process.on("exit", claim(dataDir));

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Tekst w UTF-8 albo null, gdy bajty nie są poprawnym UTF-8. */
function decodeText(bytes: Uint8Array): string | null {
  try {
    return strict.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Czyta plik źródłowy. Inne kodowanie niż UTF-8 zatrzymuje import, zanim cokolwiek zostanie
 * zapisane: po cichu zamienione litery („�”) zostałyby w bibliotece na stałe.
 */
function readText(file: string): string {
  return decodeText(fs.readFileSync(file)) ?? fail(`Plik ${file} nie jest zapisany w UTF-8. Zapisz go w UTF-8 i uruchom import ponownie.`);
}

// Literówka w --data założyłaby nową, pustą bibliotekę obok prawdziwej, a import wyglądałby na udany.
const libraryExists = fs.existsSync(path.join(dataDir, "skryba.sqlite"));
if (!libraryExists) {
  console.log(
    dryRun
      ? `Uwaga: w katalogu ${dataDir} nie ma biblioteki Skryby; prawdziwy import założyłby tam nową. Jeśli serwer czyta inny katalog, popraw --data.`
      : `Uwaga: w katalogu ${dataDir} nie było jeszcze biblioteki Skryby; powstaje nowa. Jeśli serwer czyta inny katalog, popraw --data.`,
  );
}
// Próba niczego nie zakłada, także pustej bazy pod pomyloną ścieżką: bez biblioteki liczy na pustej, tymczasowej.
const scratch = dryRun && !libraryExists ? fs.mkdtempSync(path.join(os.tmpdir(), "skryba-proba-")) : null;
if (scratch) process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
const store = new Store(scratch ?? dataDir);
const engine = new Engine(store);

function write(events: AnyDraftEvent[]): void {
  // Zdarzenie o znanym identyfikatorze biblioteka ma z wcześniejszego importu: nie jest niczym nowym.
  const known = events.filter((event) => store.has(event.id)).length;
  if (dryRun) {
    console.log(`Tryb próbny: ${events.length - known} nowych zdarzeń nie zostało zapisanych; ${known} biblioteka już ma.`);
    return;
  }
  let accepted = 0;
  const reasons = new Map<string, number>();
  for (let i = 0; i < events.length; i += 200) {
    const result = engine.dispatch(events.slice(i, i + 200), false);
    accepted += result.accepted.length;
    for (const r of result.rejected) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
  }
  console.log(`Zapisano ${accepted - known} nowych zdarzeń; ${known} biblioteka miała już wcześniej.`);
  for (const [reason, count] of reasons) console.log(`  odrzucono ${count}: ${reason}`);
  // Odmowa nie cofa tego, co już zapisane, ale nie może wyglądać jak udany import.
  if (reasons.size > 0) process.exitCode = 1;
}

function gitBytes(repo: string, args: string[]): Buffer {
  return execFileSync("git", ["-C", repo, "-c", "core.quotepath=off", ...args], { maxBuffer: 256 * 1024 * 1024 });
}

function git(repo: string, args: string[]): string {
  return gitBytes(repo, args).toString("utf8");
}

if (command === "git") {
  const repo = path.resolve(source);
  const subdir = (flags.get("subdir")?.[0] ?? "").replace(/^\/+|\/+$/g, "");
  const prefix = subdir ? `${subdir}/` : "";
  const isText = (file: string) => /\.md$/i.test(file) && !/(^|\/)README\.md$/i.test(file);

  const zone = flags.get("zone")?.[0];
  let inZone: Intl.DateTimeFormat | null = null;
  if (zone !== undefined) {
    try {
      inZone = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    } catch {
      fail(`Nieznana strefa czasowa: ${zone}. Podaj nazwę taką jak Europe/Warsaw.`);
    }
  }
  /** Chwila zmiany na zegarze autora: jej własny zapis, a dla zapisanej w czasie uniwersalnym zegar strefy z `--zone`. */
  const localOf = (date: string): string => (inZone && /(?:Z|[+-]00:00)$/.test(date) ? inZone.format(new Date(date)).replace(" ", "T") : date);

  const files: HeadFile[] = git(repo, ["ls-tree", "-r", "--name-only", "-z", "HEAD"])
    .split("\0")
    .filter((file) => file.startsWith(prefix) && isText(file))
    .map((file) => ({
      path: file.slice(prefix.length),
      content: decodeText(gitBytes(repo, ["show", `HEAD:${file}`])) ?? fail(`Plik ${file} w repozytorium nie jest zapisany w UTF-8. Zapisz go w UTF-8, zatwierdź i uruchom import ponownie.`),
    }));

  const changes: Change[] = [];
  // Dawne wersje w innym kodowaniu zostają czytane jak dotąd (nieczytelne znaki jako „�”), bo od ich
  // treści zależą identyfikatory wersji już zaimportowanych. Import mówi o nich wprost.
  const lossy: string[] = [];
  const commits = git(repo, ["log", "--no-merges", "--format=%H%x09%aI%x09%s"]).split("\n").filter(Boolean);
  for (const line of commits) {
    const [sha = "", date = "", ...subject] = line.split("\t");
    const changed = git(repo, ["diff-tree", "--no-commit-id", "--root", "-r", "--no-renames", "--name-status", "-z", sha]).split("\0");
    for (let i = 0; i + 1 < changed.length; i += 2) {
      const status = changed[i];
      const file = changed[i + 1] ?? "";
      if (status === "D" || !isText(file)) continue;
      const bytes = gitBytes(repo, ["show", `${sha}:${file}`]);
      const content = decodeText(bytes);
      if (content === null) lossy.push(`${sha.slice(0, 10)}:${file}`);
      changes.push({ at: new Date(date).toISOString(), local: localOf(date), subject: subject.join("\t"), path: file, content: content ?? bytes.toString("utf8") });
    }
  }

  const headLocal = git(repo, ["log", "-1", "--format=%aI"]).trim();
  const plan = planGitImport(files, changes, {
    sourceId: flags.get("source-id")?.[0] ?? path.basename(repo),
    split: flags.get("split") ?? [],
    rootShelf: flags.get("root-shelf")?.[0] ?? "Opowiadania",
    headAt: new Date(headLocal).toISOString(),
    headLocal: localOf(headLocal),
    library: engine.state,
    now: new Date().toISOString(),
    books: flags.get("book") ?? [],
    knownShelves: new Set(Object.values(engine.state.shelves).filter((s) => s.kind !== undefined).map((s) => s.name)),
  });
  const planned = plan.events.filter((event) => event.type === "work.created");
  const fresh = planned.filter((event) => !entryOf(engine.state.works, event.payload.workId));
  const titled = new Set(Object.values(engine.state.works).filter((work) => !work.trashed && work.title.trim()).map((work) => `${work.shelf}\n${work.title}`));
  const twins = fresh.filter((event) => titled.has(`${event.payload.shelf}\n${event.payload.title}`));
  console.log(`Repozytorium: ${commits.length} zatwierdzeń, ${files.length} plików z tekstami.`);
  console.log(`Tekstów: ${plan.works} (nowych: ${fresh.length}, już w bibliotece: ${planned.length - fresh.length}), wersji łącznie: ${plan.revisions}.`);
  if (twins.length > 0) {
    console.log(
      `Uwaga: ${twins.length} z nowych tekstów ma zbiór i tytuł tekstu, który już jest w bibliotece (np. „${twins[0]?.payload.title}”). ` +
        "Jeśli to powtórka importu tego samego repozytorium, przerwij i podaj --source-id z nazwą, pod którą szło poprzednio (domyślnie: nazwa katalogu repozytorium).",
    );
  }
  if (plan.timed > 0) console.log(`Teksty już obecne, które dostają godzinę z repozytorium: ${plan.timed}.`);
  console.log(`Dawnych tytułów sekcji bez odpowiednika w dzisiejszych plikach: ${plan.orphanKeys}.`);
  if (lossy.length > 0) {
    console.log(`Uwaga: ${lossy.length} dawnych wersji nie jest zapisanych w UTF-8; nieczytelne znaki zastąpił w nich „�”:`);
    for (const item of lossy.slice(0, 20)) console.log(`  ${item}`);
    if (lossy.length > 20) console.log(`  … i ${lossy.length - 20} kolejnych`);
  }
  write(plan.events);
} else if (command === "apple-journal") {
  const entriesDir = path.join(source, "Entries");
  const resources = path.join(source, "Resources");
  if (!fs.existsSync(entriesDir)) fail(`W ${source} nie ma katalogu Entries.`);
  const entries: JournalEntry[] = [];
  for (const file of fs.readdirSync(entriesDir).sort()) {
    if (!file.endsWith(".html")) continue;
    const entry = parseEntry(file, readText(path.join(entriesDir, file)));
    if (entry) entries.push(entry);
  }
  const mime: Record<string, string> = { ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".png": "image/png", ".heic": "image/heic" };
  let images = 0;
  const plan = planJournalImport(entries, engine.state, {
    shelf: flags.get("shelf")?.[0] ?? "Dziennik",
    assign: flags.has("assign"),
    now: new Date().toISOString(),
    attach(image) {
      const file = path.join(resources, path.basename(image));
      const type = mime[path.extname(file).toLowerCase()];
      if (!type || !fs.existsSync(file)) return null;
      images++;
      const data = fs.readFileSync(file);
      // Próba liczy ten sam odnośnik co właściwy import, tylko nie odkłada pliku; inaczej
      // treść wpisu ze zdjęciem różniłaby się w próbie od tej, która trafi do biblioteki.
      const sha = dryRun ? createHash("sha256").update(data).digest("hex") : store.putBlob(data, type, path.basename(file)).sha;
      return `![Zdjęcie](/api/blobs/${sha})`;
    },
    known: (revisionId) => store.hasRevision(revisionId),
  });
  console.log(`Wpisów w eksporcie: ${entries.length}.`);
  console.log(`Nowe teksty: ${plan.created}. Nowe wersje istniejących tekstów: ${plan.revised}.`);
  console.log(`Już obecne z tą samą treścią: ${plan.unchanged}. Puste wpisy pominięte: ${plan.empty}.`);
  console.log(`Ta sama data i tytuł, ale inna treść (dodane osobno): ${plan.lookalikes}. Zdjęcia: ${images}.`);
  if (plan.moved > 0) console.log(`Przeniesione do „${flags.get("shelf")?.[0] ?? "Dziennik"}”: ${plan.moved}.`);
  write(plan.events);
} else if (command === "onenote") {
  const root = path.resolve(source);
  const pages: NotePage[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) {
        const page = parsePage(readText(full));
        const file = path.relative(root, full).split(path.sep).join("/");
        if (page) pages.push({ ...page, path: file, section: path.posix.dirname(file) });
      }
    }
  };
  walk(root);
  const titles = new Set(flags.get("page") ?? []);
  const chosen = titles.size > 0 ? pages.filter((page) => titles.has(page.title)) : pages;
  for (const title of titles) if (!pages.some((page) => page.title === title)) fail(`W notesie nie ma strony o tytule: ${title}`);

  const named = (values: string[]) => (section: string) => values.find((value) => value === section || value === path.posix.basename(section));
  const routes = (flags.get("shelf") ?? []).map((value) => {
    const cut = value.lastIndexOf("=");
    if (cut <= 0 || cut === value.length - 1) fail(`Opcja --shelf ma postać "Sekcja=Zbiór", a dostała: ${value}`);
    return { section: value.slice(0, cut), shelf: value.slice(cut + 1) };
  });
  const routed = named(routes.map((route) => route.section));
  const skipped = named(flags.get("skip") ?? []);
  const collections = new Set(flags.get("collection") ?? []);
  const plan = planNoteImport(chosen, engine.state, {
    sourceId: flags.get("source-id")?.[0] ?? path.basename(root),
    shelfOf(section) {
      if (skipped(section) !== undefined) return null;
      const key = routed(section);
      return key === undefined ? path.posix.basename(section === "." ? root : section) : (routes.find((route) => route.section === key)?.shelf ?? null);
    },
    kindOf: (shelf) => (collections.has(shelf) ? "collection" : "journal"),
    now: new Date().toISOString(),
  });
  const kinds = { book: "książka", journal: "dziennik", collection: "teczka" };
  console.log(`Stron w notesie: ${pages.length}${titles.size > 0 ? `, wybranych: ${chosen.length}` : ""}. Nowe teksty: ${plan.created}.`);
  console.log(`Już obecne: ${plan.present}. Puste strony pominięte: ${plan.empty}. Z pominiętych sekcji: ${plan.skipped}.`);
  if (plan.timed > 0) console.log(`Teksty już obecne, które dostają godzinę ze strony: ${plan.timed}.`);
  for (const [shelf, summary] of plan.shelves) {
    const span = summary.from ? `, ${summary.from} – ${summary.to}` : "";
    console.log(`  ${shelf} (${kinds[summary.kind]}, ${summary.fresh ? "nowy" : "istniejący"}): tekstów ${summary.works}, słów ${summary.words}${span}`);
  }
  write(plan.events);
}

const state = engine.state;
console.log(`Biblioteka: ${Object.values(state.works).filter((w) => !w.trashed).length} tekstów, zdarzenie nr ${engine.snapshot().seq}.`);
store.close();

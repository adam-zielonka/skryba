/**
 * Import istniejących tekstów do biblioteki Skryby.
 *
 *   node apps/server/scripts/import.ts git <repozytorium> --data <katalog> [--subdir src]
 *        [--split Sennik/ --split "Powieść.md"] [--root-shelf Opowiadania] [--book "Tytuł książki"] [--dry-run]
 *   node apps/server/scripts/import.ts apple-journal <katalog-eksportu> --data <katalog>
 *        [--shelf Dziennik] [--assign] [--dry-run]
 *   node apps/server/scripts/import.ts onenote <katalog-z-one2html> --data <katalog>
 *        [--shelf "Sekcja=Zbiór"] [--collection Zbiór] [--skip Sekcja] [--page "Tytuł strony"]
 *        [--source-id nazwa] [--dry-run]
 *
 * Katalog z plikami staje się zbiorem: dziennikiem (gdy sekcje mają daty), teczką
 * albo — z opcją --book — książką z rozdziałami w kolejności plików. Eksport całego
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
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { AnyDraftEvent } from "@skryba/core";
import { Engine } from "../src/engine.ts";
import { type JournalEntry, parseEntry, planJournalImport } from "../src/import/apple-journal.ts";
import { type Change, type HeadFile, planGitImport } from "../src/import/git-history.ts";
import { type NotePage, parsePage, planNoteImport } from "../src/import/onenote.ts";
import { serverIsRunning } from "../src/lock.ts";
import { Store } from "../src/store.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string[]> } {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (name === "dry-run" || name === "assign") {
      flags.set(name, ["1"]);
      continue;
    }
    const value = argv[++i];
    if (value === undefined) fail(`Opcja --${name} wymaga wartości.`);
    flags.set(name, [...(flags.get(name) ?? []), value]);
  }
  return { positional, flags };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const [command, source] = positional;
const dataDir = flags.get("data")?.[0];
const dryRun = flags.has("dry-run");
if (!command || !source || !dataDir) {
  fail("Użycie: import.ts <git|apple-journal|onenote> <źródło> --data <katalog danych> [opcje] [--dry-run]");
}
if (!fs.existsSync(source)) fail(`Nie ma takiego źródła: ${source}`);
if (serverIsRunning(dataDir)) fail("Serwer Skryby korzysta teraz z tego katalogu danych. Zatrzymaj go na czas importu.");

const store = new Store(dataDir);
const engine = new Engine(store);

function write(events: AnyDraftEvent[]): void {
  if (dryRun) {
    console.log(`Tryb próbny: ${events.length} zdarzeń nie zostało zapisanych.`);
    return;
  }
  let accepted = 0;
  const reasons = new Map<string, number>();
  for (let i = 0; i < events.length; i += 200) {
    const result = engine.dispatch(events.slice(i, i + 200), false);
    accepted += result.accepted.length;
    for (const r of result.rejected) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
  }
  console.log(`Zapisano lub potwierdzono ${accepted} z ${events.length} zdarzeń.`);
  for (const [reason, count] of reasons) console.log(`  odrzucono ${count}: ${reason}`);
}

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, "-c", "core.quotepath=off", ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

if (command === "git") {
  const repo = path.resolve(source);
  const subdir = (flags.get("subdir")?.[0] ?? "").replace(/^\/+|\/+$/g, "");
  const prefix = subdir ? `${subdir}/` : "";
  const isText = (file: string) => /\.md$/i.test(file) && !/(^|\/)README\.md$/i.test(file);

  const files: HeadFile[] = git(repo, ["ls-tree", "-r", "--name-only", "-z", "HEAD"])
    .split("\0")
    .filter((file) => file.startsWith(prefix) && isText(file))
    .map((file) => ({ path: file.slice(prefix.length), content: git(repo, ["show", `HEAD:${file}`]) }));

  const changes: Change[] = [];
  const commits = git(repo, ["log", "--no-merges", "--format=%H%x09%aI%x09%s"]).split("\n").filter(Boolean);
  for (const line of commits) {
    const [sha = "", date = "", ...subject] = line.split("\t");
    const changed = git(repo, ["diff-tree", "--no-commit-id", "--root", "-r", "--no-renames", "--name-status", "-z", sha]).split("\0");
    for (let i = 0; i + 1 < changed.length; i += 2) {
      const status = changed[i];
      const file = changed[i + 1] ?? "";
      if (status === "D" || !isText(file)) continue;
      changes.push({ at: new Date(date).toISOString(), subject: subject.join("\t"), path: file, content: git(repo, ["show", `${sha}:${file}`]) });
    }
  }

  const plan = planGitImport(files, changes, {
    sourceId: flags.get("source-id")?.[0] ?? path.basename(repo),
    split: flags.get("split") ?? [],
    rootShelf: flags.get("root-shelf")?.[0] ?? "Opowiadania",
    headAt: new Date(git(repo, ["log", "-1", "--format=%aI"]).trim()).toISOString(),
    books: flags.get("book") ?? [],
    knownShelves: new Set(Object.values(engine.state.shelves).filter((s) => s.kind !== undefined).map((s) => s.name)),
  });
  console.log(`Repozytorium: ${commits.length} zatwierdzeń, ${files.length} plików z tekstami.`);
  console.log(`Utworów: ${plan.works}, wersji łącznie: ${plan.revisions}.`);
  console.log(`Dawnych tytułów sekcji bez odpowiednika w dzisiejszych plikach: ${plan.orphanKeys}.`);
  write(plan.events);
} else if (command === "apple-journal") {
  const entriesDir = path.join(source, "Entries");
  const resources = path.join(source, "Resources");
  if (!fs.existsSync(entriesDir)) fail(`W ${source} nie ma katalogu Entries.`);
  const entries: JournalEntry[] = [];
  for (const file of fs.readdirSync(entriesDir).sort()) {
    if (!file.endsWith(".html")) continue;
    const entry = parseEntry(file, fs.readFileSync(path.join(entriesDir, file), "utf8"));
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
      if (dryRun) return "![Zdjęcie](załącznik)";
      return `![Zdjęcie](/api/blobs/${store.putBlob(fs.readFileSync(file), type, path.basename(file)).sha})`;
    },
  });
  console.log(`Wpisów w eksporcie: ${entries.length}.`);
  console.log(`Nowe utwory: ${plan.created}. Nowe wersje istniejących utworów: ${plan.revised}.`);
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
        const page = parsePage(fs.readFileSync(full, "utf8"));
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
  console.log(`Stron w notesie: ${pages.length}${titles.size > 0 ? `, wybranych: ${chosen.length}` : ""}. Nowe utwory: ${plan.created}.`);
  console.log(`Już obecne: ${plan.present}. Puste strony pominięte: ${plan.empty}. Z pominiętych sekcji: ${plan.skipped}.`);
  for (const [shelf, summary] of plan.shelves) {
    const span = summary.from ? `, ${summary.from} – ${summary.to}` : "";
    console.log(`  ${shelf} (${kinds[summary.kind]}, ${summary.fresh ? "nowy" : "istniejący"}): utworów ${summary.works}, słów ${summary.words}${span}`);
  }
  write(plan.events);
} else {
  fail(`Nieznane polecenie: ${command}`);
}

const state = engine.state;
console.log(`Biblioteka: ${Object.values(state.works).filter((w) => !w.trashed).length} utworów, zdarzenie nr ${engine.snapshot().seq}.`);
store.close();

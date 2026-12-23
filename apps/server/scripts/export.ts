/**
 * Eksport biblioteki do plików Markdown: jeden plik na utwór, w katalogach półek.
 *
 *   node apps/server/scripts/export.ts --data <katalog danych> --out <katalog docelowy>
 *
 * Katalog docelowy może być repozytorium Git — eksport nadpisuje swoje pliki
 * i usuwa te, które sam wcześniej utworzył, a których już nie ma w bibliotece.
 * Cudzych plików nie rusza: gdy pod nazwą tekstu leży plik, którego nie zapisał
 * wcześniejszy eksport, tekst dostaje nazwę z numerem. Może działać przy włączonym
 * serwerze (tylko czyta).
 */
import fs from "node:fs";
import path from "node:path";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const dataDir = option("data");
const outDir = option("out");
if (!dataDir || !outDir) {
  console.error("Użycie: export.ts --data <katalog danych> --out <katalog docelowy>");
  process.exit(1);
}
if (!fs.existsSync(path.join(dataDir, "skryba.sqlite"))) {
  console.error(`W ${dataDir} nie ma bazy Skryby.`);
  process.exit(1);
}

const MANIFEST = ".skryba-export.json";

function safeName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  return cleaned.slice(0, 120) || "Bez tytułu";
}

function yaml(value: string): string {
  return JSON.stringify(value);
}

// Spis plików z poprzedniego eksportu: tylko je wolno nadpisać albo usunąć.
const manifestPath = path.join(outDir, MANIFEST);
let previous: string[] = [];
try {
  const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (Array.isArray(parsed)) previous = parsed.filter((item): item is string => typeof item === "string");
} catch {
  /* pierwszy eksport */
}
const own = new Set(previous.map((item) => item.toLowerCase()));

const store = new Store(dataDir);
const engine = new Engine(store);
const works = Object.values(engine.state.works)
  .filter((work) => !work.trashed)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

const written = new Set<string>();
const paths: string[] = [];
for (const work of works) {
  const shelf = safeName(work.shelf || "Bez półki");
  const base = safeName([work.date, work.title].filter(Boolean).join(" ") || work.id);
  const taken = (name: string) => written.has(name.toLowerCase()) || (!own.has(name.toLowerCase()) && fs.existsSync(path.join(outDir, name)));
  let relative = path.join(shelf, `${base}.md`);
  for (let n = 2; taken(relative); n++) relative = path.join(shelf, `${base} (${n}).md`);
  written.add(relative.toLowerCase());
  paths.push(relative);

  const header = [
    "---",
    `id: ${yaml(work.id)}`,
    `title: ${yaml(work.title)}`,
    `shelf: ${yaml(work.shelf)}`,
    ...(work.date ? [`date: ${work.date}`] : []),
    ...(work.time ? [`time: ${yaml(work.time)}`] : []),
    ...(work.place ? [`place: ${yaml(work.place)}`] : []),
    ...(work.tags.length > 0 ? [`tags: [${work.tags.map(yaml).join(", ")}]`] : []),
    ...(work.role ? [`role: ${yaml(work.role)}`] : []),
    ...(work.status ? [`status: ${yaml(work.status)}`] : []),
    ...(work.synopsis ? [`synopsis: ${yaml(work.synopsis)}`] : []),
    `revisions: ${work.revisionCount}`,
    `updated: ${work.updatedAt}`,
    "---",
    "",
  ].join("\n");
  const target = path.join(outDir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${header}${work.title ? `# ${work.title}\n\n` : ""}${work.text.trim()}\n`);
}

// Sprzątanie: tylko pliki z poprzedniego eksportu, których teraz już nie ma.
const root = path.resolve(outDir);
let removed = 0;
for (const relative of previous) {
  const target = path.resolve(root, relative);
  if (written.has(relative.toLowerCase()) || !target.startsWith(root + path.sep) || !target.endsWith(".md")) continue;
  try {
    fs.unlinkSync(target);
    removed++;
  } catch {
    /* już usunięty */
  }
}
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(manifestPath, `${JSON.stringify(paths.sort(), null, 2)}\n`);

console.log(`Zapisano ${works.length} tekstów do ${outDir}; usunięto ${removed} nieaktualnych plików.`);
store.close();

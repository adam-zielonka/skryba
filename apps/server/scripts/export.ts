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
import { MANIFEST, libraryTree, manifestOf } from "../src/copy-history.ts";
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

// Spis plików z poprzedniego eksportu: tylko je wolno nadpisać albo usunąć.
const manifestPath = path.join(outDir, MANIFEST);
let previous: string[] = [];
try {
  const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (Array.isArray(parsed)) previous = parsed.filter((item): item is string => typeof item === "string");
} catch {
  /* pierwszy eksport */
}
const own = new Set(previous.map((item) => item.split(path.sep).join("/").toLowerCase()));

const store = new Store(dataDir);
const engine = new Engine(store);
// Nazwa, pod którą leży plik spoza poprzedniego eksportu, jest zajęta: tekst dostaje wtedy numer.
const tree = libraryTree(engine.state, (relative) => !own.has(relative.toLowerCase()) && fs.existsSync(path.join(outDir, relative)));
for (const [relative, content] of tree) {
  const target = path.join(outDir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

// Sprzątanie: tylko pliki z poprzedniego eksportu, których teraz już nie ma.
const written = new Set([...tree.keys()].map((relative) => relative.toLowerCase()));
const root = path.resolve(outDir);
let removed = 0;
for (const relative of previous) {
  const target = path.resolve(root, relative);
  if (written.has(relative.split(path.sep).join("/").toLowerCase()) || !target.startsWith(root + path.sep) || !target.endsWith(".md")) continue;
  try {
    fs.unlinkSync(target);
    removed++;
  } catch {
    /* już usunięty */
  }
}
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(manifestPath, manifestOf(tree.keys()));

console.log(`Zapisano ${tree.size} tekstów do ${outDir}; usunięto ${removed} nieaktualnych plików.`);
store.close();

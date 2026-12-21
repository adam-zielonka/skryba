#!/usr/bin/env node
// Numer wersji Skryby: jeden dla całego repozytorium.
//   node scripts/version.mjs          sprawdza, czy pakiety i CHANGELOG.md mówią to samo
//   node scripts/version.mjs 0.8.0    wpisuje numer do wszystkich package.json
// Zasady nadawania numerów: CHANGELOG.md i .agents/skills/skryba-release.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = ["package.json", "apps/server/package.json", "apps/web/package.json", "packages/core/package.json"];
const VERSION = /^\d+\.\d+\.\d+$/;

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

/** Najnowszy numer z historii zmian: pierwszy nagłówek „## x.y.z”. */
function changelogVersion() {
  return /^## (\d+\.\d+\.\d+)\b/m.exec(read("CHANGELOG.md"))?.[1] ?? null;
}

function parts(version) {
  return version.split(".").map(Number);
}

function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const next = process.argv[2];

if (next === undefined) {
  const versions = PACKAGES.map((file) => [file, JSON.parse(read(file)).version]);
  const current = versions[0][1];
  const problems = versions.filter(([, version]) => version !== current).map(([file, version]) => `${file} ma ${version}, a główny package.json ${current}`);
  const logged = changelogVersion();
  if (logged !== current) problems.push(`CHANGELOG.md zaczyna się od ${logged ?? "niczego"}, a package.json ma ${current}`);
  if (problems.length > 0) {
    console.error(`Numer wersji się rozjechał:\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`Skryba ${current}`);
} else {
  if (!VERSION.test(next)) {
    console.error("Podaj numer w postaci x.y.z, na przykład 0.8.0.");
    process.exit(1);
  }
  const current = JSON.parse(read("package.json")).version;
  if (!newer(next, current)) {
    console.error(`Nowy numer musi być wyższy niż obecny ${current}.`);
    process.exit(1);
  }
  for (const file of PACKAGES) {
    // Podmiana samego wiersza zostawia resztę pliku bajt w bajt.
    const text = read(file);
    const updated = text.replace(/^(\s*"version":\s*")[^"]+(")/m, `$1${next}$2`);
    if (updated === text) {
      console.error(`${file}: nie ma pola "version".`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(root, file), updated);
  }
  console.log(`Skryba ${current} → ${next}`);
  if (changelogVersion() !== next) console.log(`Dopisz teraz na górze CHANGELOG.md sekcję „## ${next} — RRRR-MM-DD”.`);
}

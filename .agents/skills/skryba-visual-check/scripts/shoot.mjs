#!/usr/bin/env node
/**
 * Zrzuty ekranu wersji pokazowej Skryby w przeglądarce bez interfejsu.
 *
 *   PLAYWRIGHT_CORE=/ścieżka/do/node_modules/playwright-core \
 *     node .agents/skills/skryba-visual-check/scripts/shoot.mjs <katalog-wyjściowy> '<zadania JSON>'
 *
 * Najpierw `pnpm build:demo`. Zadanie: { name, hash?, w?, h?, dark?, prefs?, dataSaver?, steps? }.
 * Krok: { click, role? } | { tap, nth? } | { fill, text } | { press } | { files, path } | { hover, at? } |
 * { scroll, y? } | { into } | { go } | { offline } | { wait }. `tap` naciska element wskazany selektorem CSS,
 * `go` zmienia adres bez przeładowania strony (wersja pokazowa trzyma stan w pamięci), `offline` odcina albo
 * przywraca sieć, a `dataSaver` udaje przeglądarkę z włączonym oszczędzaniem danych.
 * Dla każdego zadania wypisuje, czy strona wystaje w poziomie i czy konsola zgłosiła błędy.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [out, jobsJson] = process.argv.slice(2);
if (!out || !jobsJson) {
  console.error("Użycie: shoot.mjs <katalog-wyjściowy> '<zadania JSON>'");
  process.exit(1);
}
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const root = process.env.SKRYBA_DEMO_DIR ?? path.join(repo, "apps/web/dist-demo");
const prefix = (process.env.SKRYBA_BASE ?? "/skryba/").replace(/\/$/, "");

let chromium;
try {
  const require = createRequire(process.env.PLAYWRIGHT_CORE ? path.join(process.env.PLAYWRIGHT_CORE, "package.json") : import.meta.url);
  ({ chromium } = require(process.env.PLAYWRIGHT_CORE ? "./index.js" : "playwright-core"));
} catch {
  console.error("Nie znalazłem playwright-core. Wskaż jego katalog zmienną PLAYWRIGHT_CORE.");
  process.exit(1);
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const server = createServer(async (request, response) => {
  let file = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
  if (file.startsWith(prefix)) file = file.slice(prefix.length);
  if (file === "/" || file === "") file = "/index.html";
  try {
    // Adres z zakodowanym „..” nie może wskazać pliku spoza katalogu wersji pokazowej.
    const target = path.resolve(root, `.${file}`);
    if (!target.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("poza katalogiem");
    const data = await readFile(target);
    response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    response.end(data);
  } catch {
    response.writeHead(404);
    response.end();
  }
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.on("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}${prefix}/`;

const browser = await chromium.launch();
let failed = false;
for (const job of JSON.parse(jobsJson)) {
  const context = await browser.newContext({
    viewport: { width: job.w ?? 1440, height: job.h ?? 900 },
    deviceScaleFactor: 1,
    colorScheme: job.dark ? "dark" : "light",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  // Ustawienia urządzenia (paleta, skład tekstu) trzyma localStorage pod kluczem skryba.prefs.
  if (job.prefs) await page.addInitScript((prefs) => localStorage.setItem("skryba.prefs", prefs), JSON.stringify(job.prefs));
  if (job.dataSaver) await page.addInitScript(() => Object.defineProperty(navigator, "connection", { get: () => ({ saveData: true }) }));
  await page.goto(base + (job.hash ?? ""));
  await page.waitForTimeout(900);
  let filled = null;
  for (const step of job.steps ?? []) {
    if (step.click) await page.getByRole(step.role ?? "button", { name: step.click, exact: true }).first().click();
    if (step.tap) await page.locator(step.tap).nth(step.nth ?? 0).click();
    // Wpisuje tekst do pola i wychodzi z niego: pola ustawień zapisują się przy wyjściu.
    if (step.fill) {
      filled = page.locator(step.fill).first();
      await filled.fill(step.text ?? "");
      await filled.blur();
    }
    // Klawisz trafia do pola wypełnionego ostatnio (Control+Enter wysyła pytanie), a bez takiego pola do strony.
    if (step.press) {
      if (filled) await filled.focus();
      await page.keyboard.press(step.press);
    }
    if (step.offline !== undefined) await context.setOffline(Boolean(step.offline));
    if (step.files) await page.locator(step.files).first().setInputFiles(step.path);
    if (step.hover) await page.locator(step.hover).first().hover({ position: step.at });
    if (step.scroll) await page.locator(step.scroll).first().evaluate((element, y) => element.scrollTo(0, y), step.y ?? 99999);
    // Przewija do elementu, gdziekolwiek jest: nie trzeba znać przewijanego pojemnika ani zgadywać odległości.
    if (step.into) await page.locator(step.into).first().evaluate((element) => element.scrollIntoView({ block: "center" }));
    // Przejście pod inny adres bez przeładowania strony: to, co kroki zmieniły w wersji pokazowej, zostaje.
    if (step.go) await page.evaluate((hash) => { location.hash = hash; }, step.go);
    await page.waitForTimeout(step.wait ?? 350);
  }
  await page.screenshot({ path: path.join(out, `${job.name}.png`), fullPage: false });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (overflow || errors.length > 0) failed = true;
  console.log(`${job.name}: ${overflow ? "WYSTAJE w poziomie" : "mieści się"}, ${errors.length > 0 ? `BŁĘDY: ${errors.slice(0, 3).join(" | ")}` : "bez błędów konsoli"}`);
  await context.close();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);

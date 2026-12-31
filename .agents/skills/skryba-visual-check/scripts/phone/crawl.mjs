#!/usr/bin/env node
/**
 * Przejście wersji pokazowej Skryby na ekranie telefonu i pomiar każdego stanu, do którego da się dojść palcem.
 *
 *   PLAYWRIGHT_CORE=<katalog playwright-core> node crawl.mjs <katalog wyjściowy>
 *       [--profile=pwa|safari|landscape|keyboard|small] [--depth=3] [--workers=3] [--budget=90]
 *       [--routes=#/,#/zebrane] [--light]
 *
 * Najpierw `pnpm build:demo`. Stan to adres i kolejne dotknięcia od świeżego otwarcia strony. Każdy stan
 * powstaje w nowym kontekście przeglądarki, więc nic nie przecieka między nimi. Z każdego stanu robot idzie
 * dalej tylko w elementy, których przedtem nie było (otwarte menu, okno, rozwinięta lista), a z powtarzających
 * się wierszy listy bierze dwa pierwsze. `--budget` to najwięcej przejść z jednego adresu startowego.
 *
 * Wynik: `states.jsonl` (stan, jego warstwy i to, co pomiar uznał za usterkę), `shots/NNNN.png` i, gdy widok
 * się przewija, `NNNN-koniec.png` po przewinięciu wszystkiego do końca. Czyta go report.mjs.
 */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEMO_DIR, PROFILES, chromium, phone, serve, settle } from "./lib.mjs";

const args = process.argv.slice(2);
const [outDir] = args.filter((a) => !a.startsWith("--"));
const flag = (name, fallback) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  return hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : true;
};
const profileName = String(flag("profile", "pwa"));
const profile = PROFILES[profileName];
if (!outDir || !profile) {
  console.error("Użycie: crawl.mjs <katalog wyjściowy> [--profile=pwa|safari|landscape|keyboard|small] [--depth=3] [--workers=3] [--budget=90] [--routes=…] [--light]");
  process.exit(1);
}
const MAX_DEPTH = Number(flag("depth", 3));
const WORKERS = Number(flag("workers", 3));
const BUDGET = Number(flag("budget", 90));
const dark = !flag("light", false);
await mkdir(path.join(outDir, "shots"), { recursive: true });

// Adresy przykładowej biblioteki; trasy są w apps/web/src/lib/router.ts.
const DEFAULT_ROUTES = [
  "#/",
  "#/pisanie",
  "#/dziennik",
  "#/zebrane",
  `#/z/${encodeURIComponent("Kantor pamięci")}`,
  `#/z/${encodeURIComponent("Sennik")}`,
  `#/z/${encodeURIComponent("Opowiadania")}`,
  "#/w/latarnik",
  "#/w/kp1",
  "#/w/sen1",
  "#/statystyki",
  "#/szukaj",
  `#/szukaj/${encodeURIComponent("latarnik")}`,
  "#/ustawienia",
  "#/ustawienia/wyglad",
  "#/ustawienia/pisanie",
  "#/ustawienia/skroty",
  "#/ustawienia/urzadzenie",
  "#/ustawienia/biblioteka",
  "#/ustawienia/kopie",
  "#/ustawienia/claude",
  "#/ustawienia/kosz",
  "#/ustawienia/serwer",
  "#/ustawienia/o-projekcie",
];
const routes = flag("routes", null) ? String(flag("routes")).split(",") : DEFAULT_ROUTES;

const site = await serve(DEMO_DIR);
const browser = await chromium.launch();
const statesFile = path.join(outDir, "states.jsonl");
await writeFile(statesFile, "");
const seenSignatures = new Set();
const discovered = new Set();
const perRoute = new Map();
let stateCount = 0;

async function openState(route, steps) {
  const opened = await phone(browser, { profile, dark, local: site.base });
  const { context, page } = opened;
  await page.goto(site.base + route);
  await page.waitForSelector("#root *", { timeout: 10000 });
  await settle(page, 700);
  for (const step of steps) {
    const handle = await page.evaluateHandle(([key, n]) => window.__phone.pick(key, n), [step.key, step.n]);
    const element = handle.asElement();
    if (!element) {
      await context.close();
      return { gone: step };
    }
    try {
      await element.tap({ timeout: 2500 });
    } catch (error) {
      const text = String(error);
      const problems = [{ kind: "nie-da-sie-dotknac", el: step.key, powod: (text.match(/<[^>]+> (?:from <[^>]+> subtree )?intercepts pointer events/)?.[0] ?? text.split("\n")[0]).slice(0, 220) }];
      await context.close();
      return { blocked: step, problems };
    }
    await settle(page, 450);
  }
  return opened;
}

const label = (state) => `${decodeURIComponent(state.route)}${state.steps.map((s) => ` → ${s.key.replace(/^[^|]*\|/, (m) => `${m.slice(0, -1)}:`)}${s.n ? `#${s.n}` : ""}`).join("")}`;

async function visit(state) {
  const opened = await openState(state.route, state.steps);
  if (opened.gone) return [];
  if (opened.blocked) {
    await appendFile(statesFile, `${JSON.stringify({ id: null, label: label(state), route: state.route, steps: state.steps, found: opened.problems, blocked: true })}\n`);
    return [];
  }
  const { context, page, errors } = opened;
  try {
    const signature = await page.evaluate(() => window.__phone.signature());
    for (const href of await page.evaluate(() => window.__phone.links())) discovered.add(href);
    const now = await page.evaluate(() => window.__phone.candidates());
    if (seenSignatures.has(signature)) return [];
    seenSignatures.add(signature);
    const id = String(++stateCount).padStart(4, "0");
    const result = await page.evaluate((safe) => window.__phone.audit({ safe }), profile.safe);
    const shot = `shots/${id}.png`;
    await page.screenshot({ path: path.join(outDir, shot), scale: "css" });
    const record = { id, label: label(state), route: state.route, steps: state.steps, depth: state.steps.length, signature, layers: result.layers, found: result.found, errors, shot };
    // Koniec przewijania: ostatnie pozycje list wobec pasków u dołu ekranu.
    const moved = await page.evaluate(() => window.__phone.scrollEnd());
    if (moved > 0) {
      await settle(page, 250);
      const end = await page.evaluate((safe) => window.__phone.audit({ safe }), profile.safe);
      const known = new Set(result.found.map((f) => `${f.kind}|${f.el}`));
      record.foundAtEnd = end.found.filter((f) => !known.has(`${f.kind}|${f.el}`));
      record.shotEnd = `shots/${id}-koniec.png`;
      await page.screenshot({ path: path.join(outDir, record.shotEnd), scale: "css" });
    }
    await appendFile(statesFile, `${JSON.stringify(record)}\n`);
    if (state.steps.length >= MAX_DEPTH) return [];
    // Dalej tylko w to, czego w stanie wyjściowym nie było.
    const before = new Set(state.parentKeys ?? []);
    const perKind = new Map();
    const next = [];
    for (const candidate of now.filter((c) => !before.has(`${c.key}#${c.n}`))) {
      if (candidate.n > 1) continue; // z powtarzających się wierszy listy wystarczą dwa pierwsze
      const choice = /^(option|checkbox|radio|menuitemradio|menuitemcheckbox|switch)$/.test(candidate.kind);
      const count = perKind.get(candidate.kind) ?? 0;
      if ((choice && count >= 4) || count >= 16) continue;
      perKind.set(candidate.kind, count + 1);
      next.push({ route: state.route, steps: [...state.steps, { key: candidate.key, n: candidate.n }], parentKeys: now.map((k) => `${k.key}#${k.n}`) });
    }
    return next;
  } catch (error) {
    await appendFile(statesFile, `${JSON.stringify({ id: null, label: label(state), route: state.route, steps: state.steps, crash: String(error).split("\n")[0] })}\n`);
    return [];
  } finally {
    await context.close();
  }
}

const queue = routes.map((route) => ({ route, steps: [] }));
let active = 0;
let done = 0;
const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);
await new Promise((resolve) => {
  const pump = () => {
    while (active < WORKERS && queue.length > 0) {
      const state = queue.shift();
      const used = perRoute.get(state.route) ?? 0;
      if (used >= BUDGET) continue;
      perRoute.set(state.route, used + 1);
      active++;
      visit(state)
        .then((next) => queue.push(...next))
        .catch((error) => console.error("błąd stanu", label(state), String(error).split("\n")[0]))
        .finally(() => {
          active--;
          done++;
          if (done % 25 === 0) console.error(`… ${done} przejść, ${stateCount} różnych stanów, w kolejce ${queue.length}, ${seconds()} s`);
          pump();
        });
    }
    if (queue.length === 0 && active === 0) resolve();
  };
  pump();
});

await writeFile(path.join(outDir, "links.json"), JSON.stringify([...discovered].sort(), null, 1));
console.log(`Profil ${profileName} (${profile.width}×${profile.height}), motyw ${dark ? "ciemny" : "jasny"}: ${stateCount} stanów z ${done} przejść, ${seconds()} s`);
console.log(`Budżet wyczerpany dla: ${[...perRoute].filter(([, n]) => n >= BUDGET).map(([r]) => decodeURIComponent(r)).join(", ") || "żadnego adresu"}`);
await browser.close();
site.close();

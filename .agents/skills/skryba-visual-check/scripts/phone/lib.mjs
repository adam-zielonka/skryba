// Wspólne dla przejścia (crawl.mjs) i scen (scenes.mjs): serwer wersji pokazowej, przeglądarka ustawiona
// jak telefon, pomiar i zrzut. Chromium nie jest Safari: mierzy układ i wymiary, nie pokazuje natywnych
// kontrolek iOS, przybliżania strony w polu ani klawiatury na ekranie.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Katalog repozytorium. */
export const REPO = path.resolve(here, "../../../../..");
/** Zbudowana wersja pokazowa (`pnpm build:demo`). */
export const DEMO_DIR = process.env.SKRYBA_DEMO_DIR ?? path.join(REPO, "apps/web/dist-demo");

/** Repozytorium nie zależy od playwright-core: jego katalog podaje zmienna PLAYWRIGHT_CORE. */
export function loadChromium() {
  try {
    const require = createRequire(process.env.PLAYWRIGHT_CORE ? path.join(process.env.PLAYWRIGHT_CORE, "package.json") : import.meta.url);
    return require(process.env.PLAYWRIGHT_CORE ? "./index.js" : "playwright-core").chromium;
  } catch {
    console.error("Nie znalazłem playwright-core. Wskaż jego katalog zmienną PLAYWRIGHT_CORE.");
    process.exit(1);
  }
}
export const chromium = loadChromium();

/** Rozmiar strony i miejsce zajęte przy krawędziach (`env(safe-area-inset-*)`) w pikselach CSS. */
export const PROFILES = {
  // iPhone mini (ekran 375×812) z aplikacją z ekranu początkowego: pasek stanu (50 px) zabiera system,
  // strona ma resztę, a u dołu leży pasek wskaźnika.
  pwa: { width: 375, height: 762, safe: { top: 0, bottom: 34, left: 0, right: 0 } },
  // Ta sama strona w karcie Safari z widocznymi paskami przeglądarki.
  safari: { width: 375, height: 629, safe: { top: 0, bottom: 0, left: 0, right: 0 } },
  // Telefon trzymany poziomo: wycięcie ekranu z boku. Przy tej szerokości aplikacja pokazuje pasek boczny.
  landscape: { width: 812, height: 375, safe: { top: 0, bottom: 21, left: 50, right: 50 } },
  // Klawiatura na ekranie: iPhone nie zmienia wysokości strony, tylko widoczny wycinek. Tu sama wysokość wycinka,
  // żeby zobaczyć, co mieści się nad klawiaturą, gdyby strona się do niej dopasowała.
  keyboard: { width: 375, height: 426, safe: { top: 0, bottom: 0, left: 0, right: 0 } },
  small: { width: 320, height: 568, safe: { top: 0, bottom: 0, left: 0, right: 0 } },
};

export async function serve(root, prefix = "/skryba") {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
  const server = createServer(async (request, response) => {
    let file = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    if (file.startsWith(prefix)) file = file.slice(prefix.length);
    if (file === "/" || file === "") file = "/index.html";
    try {
      const target = path.resolve(root, `.${file}`);
      if (!target.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("poza katalogiem");
      response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
      response.end(await readFile(target));
    } catch {
      response.writeHead(404);
      response.end();
    }
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  return { base: `http://127.0.0.1:${server.address().port}${prefix}/`, close: () => server.close() };
}

export async function settle(page, ms = 450) {
  await page.waitForTimeout(ms);
  for (let i = 0; i < 8; i++) {
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity).length).catch(() => 0);
    if (running === 0) break;
    await page.waitForTimeout(120);
  }
}

/** Nowy kontekst i strona ustawione jak telefon. `local` to adres, poza który nic nie wychodzi. */
export async function phone(browser, { profile, dark = true, local, storage = null, permissions = [] }) {
  const context = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    colorScheme: dark ? "dark" : "light",
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    serviceWorkers: "block",
    permissions,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await context.addInitScript({ path: path.join(here, "inpage.js") });
  await context.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "iPhone" }));
  if (storage) await context.addInitScript((items) => { for (const [k, v] of Object.entries(items)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, storage);
  await context.route((url) => !url.href.startsWith(local) && !url.href.startsWith("data:") && !url.href.startsWith("blob:"), (r) => r.abort());
  const page = await context.newPage();
  context.on("page", (other) => other !== page && other.close().catch(() => {}));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: profile.safe });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error).split("\n")[0]));
  page.on("console", (message) => message.type() === "error" && !/ERR_FAILED|net::ERR|Failed to load resource/.test(message.text()) && errors.push(message.text().slice(0, 200)));
  page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
  return { context, page, errors, cdp };
}

/** Zapis stanów w tym samym kształcie co crawl.mjs, żeby report.mjs i sheet.mjs działały na obu. */
export async function recorder(outDir, profile) {
  await mkdir(path.join(outDir, "shots"), { recursive: true });
  const file = path.join(outDir, "states.jsonl");
  await writeFile(file, "");
  let n = 0;
  return async function record(page, label, { end = false, errors = [], mark = false, full = false } = {}) {
    const id = String(++n).padStart(4, "0");
    const result = await page.evaluate((safe) => window.__phone.audit({ safe }), profile.safe);
    const shot = `shots/${id}.png`;
    if (mark) await page.evaluate((marks) => window.__phone.mark(marks), result.marks.filter((m) => !/^cel-|skrocony|pasek-przew|pole-z-pismem/.test(m.kind)));
    await page.screenshot({ path: path.join(outDir, shot), scale: full ? "device" : "css" });
    if (mark) await page.evaluate(() => window.__phone.unmark());
    const rec = { id, label, route: "", steps: [], depth: 0, layers: result.layers, found: result.found, errors: [...errors], shot };
    if (end) {
      const moved = await page.evaluate(() => window.__phone.scrollEnd());
      if (moved > 0) {
        await settle(page, 250);
        const last = await page.evaluate((safe) => window.__phone.audit({ safe }), profile.safe);
        const known = new Set(result.found.map((f) => `${f.kind}|${f.el}`));
        rec.foundAtEnd = last.found.filter((f) => !known.has(`${f.kind}|${f.el}`));
        rec.shotEnd = `shots/${id}-koniec.png`;
        await page.screenshot({ path: path.join(outDir, rec.shotEnd), scale: full ? "device" : "css" });
      }
    }
    await appendFile(file, `${JSON.stringify(rec)}\n`);
    return rec;
  };
}

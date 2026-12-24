#!/usr/bin/env node
/**
 * Próba przejścia urządzenia z poprzedniego wydania na nowe, z niewysłanymi zmianami na urządzeniu.
 *
 *   PLAYWRIGHT_CORE=/ścieżka/do/node_modules/playwright-core \
 *     node .agents/skills/skryba-live-check/scripts/upgrade.mjs <katalog poprzedniego wydania> <zamknieta|otwarta|dwie> [katalog-na-zrzuty]
 *
 * Katalog poprzedniego wydania to jego zbudowana kopia (`apps/server/dist`, `apps/web/dist`), np. z
 * `git archive <znacznik>` rozpakowanego w katalogu tymczasowym; nowe wydanie to zbudowane repozytorium,
 * z którego startuje skrypt. „zamknieta”: aplikacja była zamknięta w chwili wdrożenia i nowa wersja
 * sama przejmuje niewysłane zmiany. „otwarta”: karta starej wersji została otwarta i wysyła je do
 * nowego serwera, a nowa wersja przychodzi po odświeżeniu. „dwie”: jak „zamknieta”, ale aplikacja
 * otwiera się potem w dwóch kartach naraz, a stara wersja zapisuje swoją kolejkę jeszcze raz już po
 * przejęciu, więc te same zmiany wysyłają obie karty.
 * Wydania do 0.14 przeładowywały stronę same, gdy tylko nowa wersja przejęła kartę. Od 0.15.0 strona, na którą
 * autor patrzy, pokazuje komunikat „Jest nowa wersja Skryby.” i czeka na „Przeładuj”; próba naciska ten
 * przycisk tak jak autor (`arrive`) i mówi w wyniku, czy było to potrzebne.
 * Serwery ruszają kolejno na tym samym wolnym porcie 127.0.0.1 i tym samym tymczasowym katalogu
 * danych; skrypt sam je zatrzymuje i sprząta po sobie. Niczego produkcyjnego nie dotyka.
 * SKRYBA_BROWSER=firefox albo webkit wybiera inną przeglądarkę niż Chromium.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [oldRoot, variant, shots] = process.argv.slice(2);
const newRoot = process.env.SKRYBA_NEW ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
if (!oldRoot || !["zamknieta", "otwarta", "dwie"].includes(variant)) {
  console.error("Użycie: upgrade.mjs <katalog poprzedniego wydania> <zamknieta|otwarta|dwie> [katalog-na-zrzuty]");
  process.exit(1);
}

const engine = process.env.SKRYBA_BROWSER ?? "chromium";
if (!["chromium", "firefox", "webkit"].includes(engine)) {
  console.error("SKRYBA_BROWSER: chromium (domyślnie), firefox albo webkit.");
  process.exit(1);
}
let browserType;
try {
  const require = createRequire(process.env.PLAYWRIGHT_CORE ? path.join(process.env.PLAYWRIGHT_CORE, "package.json") : import.meta.url);
  browserType = require(process.env.PLAYWRIGHT_CORE ? "./index.js" : "playwright-core")[engine];
} catch {
  console.error("Nie znalazłem playwright-core. Wskaż jego katalog zmienną PLAYWRIGHT_CORE.");
  process.exit(1);
}

const results = [];
const note = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "OK  " : "ŹLE "} ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = String(error).split("\n")[0];
    }
    await sleep(250);
  }
  throw new Error(`nie doczekałem się: ${what} (ostatnio: ${JSON.stringify(last)?.slice(0, 200)})`);
}
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const dataDir = await mkdtemp(path.join(os.tmpdir(), "skryba-przejscie-"));
const profile = await mkdtemp(path.join(os.tmpdir(), "skryba-profil-"));
const port = await freePort();
const app = `http://127.0.0.1:${port}/`;
let child = null;
let log = "";

async function startServer(root) {
  const started = spawn(process.execPath, [path.join(root, "apps/server/dist/server.mjs")], {
    // Tylko to, czego serwer potrzebuje: ustawienia produkcji z otoczenia skryptu nie mogą tu trafić.
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", HOST: "127.0.0.1", PORT: String(port), SKRYBA_DATA_DIR: dataDir, SKRYBA_WEB_DIR: path.join(root, "apps/web/dist"), SKRYBA_DEV_NO_AUTH: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child = started;
  started.stdout.on("data", (chunk) => (log += chunk));
  started.stderr.on("data", (chunk) => (log += chunk));
  await until("start serwera", async () => {
    if (started.exitCode !== null) throw new Error(`serwer zakończył się kodem ${started.exitCode}: ${log.slice(-300)}`);
    return (await fetch(`${app}healthz`)).ok;
  });
}
async function stopServer() {
  const running = child;
  child = null;
  if (!running || running.exitCode !== null) return;
  const gone = new Promise((resolve) => running.once("exit", resolve));
  running.kill("SIGTERM");
  await Promise.race([gone, sleep(5000).then(() => running.kill("SIGKILL"))]);
}
const snapshot = async () => (await fetch(`${app}api/snapshot`)).json();
const mainScript = async (root) => (await readFile(path.join(root, "apps/web/dist/index.html"), "utf8")).match(/src="(\/assets\/index-[^"]+)"/)?.[1] ?? "?";

const launch = () => browserType.launchPersistentContext(profile, { viewport: { width: 1280, height: 800 }, locale: "pl-PL", timezoneId: "Europe/Warsaw" });
const ready = (page) => page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().waitFor({ timeout: 20000 });
const running = (page) => page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute("src") ?? "?");
/**
 * Czeka, aż karta zacznie działać na nowej wersji. Strona poprzedniego wydania robi to sama (do 0.14 zawsze,
 * od 0.15.0 tylko wtedy, gdy jej nie widać); inaczej pokazuje komunikat z „Przeładuj”, który próba naciska.
 * Oddaje prawdę, gdy naciśnięcie było potrzebne.
 */
async function arrive(page, target, what) {
  let pressed = false;
  await until(
    what,
    async () => {
      if ((await running(page).catch(() => "?")) === target) return true;
      const reload = page.locator("[data-notice] button", { hasText: "Przeładuj" }).first();
      if (await reload.isVisible().catch(() => false)) {
        pressed = true;
        await reload.click({ timeout: 2000 }).catch(() => {});
      }
      return false;
    },
    60000,
  );
  return pressed;
}
const how = (pressed) => (pressed ? "po „Przeładuj” z komunikatu o nowej wersji" : "sama, bez pytania");
async function goto(page, hash) {
  await page.evaluate((target) => {
    location.hash = target;
  }, hash);
  await sleep(400);
}
async function deviceState(page) {
  await goto(page, "#/ustawienia/urzadzenie");
  await sleep(300);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  await sleep(300);
  return { link: text.match(/Połączono z serwerem|Brak połączenia z serwerem|Logowanie wygasło/)?.[0] ?? "?", waiting: text.match(/Niewysłane zmiany.{0,90}/)?.[0] ?? "?" };
}
const waitingCount = (state) => Number(state.waiting.replace("Niewysłane zmiany", "").match(/\d+/)?.[0] ?? "0");
/** Klucze magazynu aplikacji (idb-keyval); `legacy`: długość wspólnej kolejki sprzed wydania 0.15.0, -1 gdy jej nie ma. */
const storage = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open("keyval-store");
        open.onerror = () => resolve({ keys: ["(błąd)"], legacy: -1 });
        open.onsuccess = () => {
          const store = open.result.transaction("keyval", "readonly").objectStore("keyval");
          const keys = store.getAllKeys();
          keys.onsuccess = () => {
            const legacy = store.get("skryba.pending");
            legacy.onsuccess = () => resolve({ keys: keys.result.map(String).map((key) => key.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, "<karta>")), legacy: Array.isArray(legacy.result) ? legacy.result.length : -1 });
          };
        };
      }),
  );

const FIRST = "Zdanie pierwsze, wysłane jeszcze na starej wersji.";
const SECOND = " Zdanie drugie, wpisane bez sieci na starej wersji.";
const CAPTURE = "Zapisek złapany bez sieci na starej wersji.";

let context = null;
try {
  const oldScript = await mainScript(oldRoot);
  const newScript = await mainScript(newRoot);

  // ——— Stara wersja: tekst wysłany, potem zmiany bez sieci ———
  await startServer(oldRoot);
  context = await launch();
  let page = context.pages()[0] ?? (await context.newPage());
  await page.goto(app);
  await ready(page);
  note("urządzenie pracuje na poprzedniej wersji", (await running(page)) === oldScript && oldScript !== newScript, await running(page));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole("button", { name: "Nowy dziennik", exact: true }).first().click();
  await page.getByRole("dialog").locator("input").first().fill("Dziennik próbny");
  await page.getByRole("dialog").getByRole("button", { name: /Utwórz|Załóż|Dodaj/ }).first().click();
  await page.getByRole("button", { name: "Nowy wpis", exact: true }).first().click();
  await page.locator(".cm-content").waitFor();
  const workId = decodeURIComponent(page.url().split("#/w/")[1] ?? "");
  await page.locator(".cm-content").click();
  await page.keyboard.type(FIRST);
  await until("pierwsze zdanie na serwerze", async () => Object.values((await snapshot()).library.works).some((work) => work.text.includes(FIRST)));
  note("tekst napisany na starej wersji jest na serwerze", true);

  await context.setOffline(true);
  await page.keyboard.type(SECOND);
  await sleep(2500);
  await goto(page, "#/");
  await page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().click();
  await page.getByRole("dialog").locator("textarea").fill(CAPTURE);
  await page.getByRole("button", { name: "Zapisz w Zebranych", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 8000 });
  await sleep(2500);
  const before = await deviceState(page);
  const stored = await storage(page);
  note("stara wersja trzyma niewysłane zmiany na urządzeniu", waitingCount(before) >= 2, `${before.waiting}; klucze magazynu: ${stored.keys.join(", ")}`);
  const serverBefore = await snapshot();
  note("serwer nie ma jeszcze tych zmian", !Object.values(serverBefore.library.works).some((work) => work.text.includes(SECOND.trim())) && !Object.values(serverBefore.library.captures).some((capture) => capture.text.includes(CAPTURE)));

  if (variant === "dwie") {
    // ——— Aplikacja zamknięta w chwili wdrożenia, potem otwarta naraz w dwóch kartach ———
    await context.close();
    context = null;
    await stopServer();
    await startServer(newRoot);
    context = await launch();
    let blocked = 0;
    await context.route("**/api/events", (route) => {
      blocked += 1;
      return route.abort();
    });
    page = context.pages()[0] ?? (await context.newPage());
    const second = await context.newPage();
    await Promise.all([page.goto(app), second.goto(app)]);
    const pressedBoth = [await arrive(page, newScript, "nowa wersja aplikacji w pierwszej karcie"), await arrive(second, newScript, "nowa wersja aplikacji w drugiej karcie")];
    await Promise.all([ready(page), ready(second)]);
    note("obie karty przechodzą na nową wersję", true, `karta 1: ${how(pressedBoth[0])}; karta 2: ${how(pressedBoth[1])}; wstrzymane próby wysyłki: ${blocked}`);
    // Przejęcie kolejki kończy się zapisem u siebie i usunięciem starego klucza: chwila, zanim obie karty pokażą stan.
    await sleep(1500);
    const one = await deviceState(page);
    const two = await deviceState(second);
    note("zmiany z kolejki starej wersji czekają w nowej wersji", Math.max(waitingCount(one), waitingCount(two)) >= 2, `karta 1: ${one.waiting}; karta 2: ${two.waiting}`);
    // Zwykle przejmuje je jedna karta. Poprzednie wydanie zapisuje jednak wspólną kolejkę jeszcze raz, gdy jego
    // karta znika z ekranu; kiedy dzieje się to już po przejęciu, druga karta bierze po przeładowaniu te same
    // zmiany. Próba odtwarza ten stan urządzenia: serwer ma wtedy dostać każdą zmianę raz.
    const [holder, other] = waitingCount(one) >= 2 ? [page, second] : [second, page];
    const copied = await holder.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open("keyval-store");
          open.onerror = () => resolve(-1);
          open.onsuccess = () => {
            const transaction = open.result.transaction("keyval", "readwrite");
            const store = transaction.objectStore("keyval");
            const keys = store.getAllKeys();
            keys.onsuccess = () => {
              const own = keys.result.map(String).find((key) => key.startsWith("skryba.pending."));
              if (!own) return resolve(0);
              const queue = store.get(own);
              queue.onsuccess = () => {
                store.put(queue.result, "skryba.pending");
                transaction.oncomplete = () => resolve(Array.isArray(queue.result) ? queue.result.length : -1);
              };
            };
          };
        }),
    );
    await other.reload();
    await ready(other);
    await sleep(1500);
    const twice = [await deviceState(holder), await deviceState(other)];
    note("kolejkę zapisaną jeszcze raz przez starą wersję bierze także druga karta", copied >= 2 && twice.every((state) => waitingCount(state) >= 2), `w kolejce: ${copied}; karty: ${twice.map((state) => waitingCount(state)).join(" i ")}`);
    await context.unroute("**/api/events");
    for (const tab of [page, second]) await tab.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(
      "pusta kolejka w drugiej karcie",
      async () => {
        const state = await deviceState(second);
        return state.link === "Połączono z serwerem" && waitingCount(state) === 0 ? state : null;
      },
      60000,
    );
    note("druga karta nie ma nic do wysłania i jest połączona", true);
  } else if (variant === "zamknieta") {
    // ——— Aplikacja zamknięta w chwili wdrożenia ———
    await context.close();
    context = null;
    await stopServer();
    await startServer(newRoot);
    context = await launch();
    // Stara wersja wczytana z pamięci przeglądarki nie zdąży niczego wysłać: zmiany ma przejąć nowa.
    let blocked = 0;
    await context.route("**/api/events", (route) => {
      blocked += 1;
      return route.abort();
    });
    page = context.pages()[0] ?? (await context.newPage());
    await page.goto(app);
    const pressed = await arrive(page, newScript, "nowa wersja aplikacji");
    await ready(page);
    note("po otwarciu aplikacja przechodzi na nową wersję", true, `${how(pressed)}; wstrzymane próby wysyłki starej wersji: ${blocked}`);
    const adopted = await deviceState(page);
    const after = await storage(page);
    note("nowa wersja widzi zmiany z kolejki starej wersji", waitingCount(adopted) >= 2, `${adopted.waiting}; klucze magazynu: ${after.keys.join(", ")}`);
    await context.unroute("**/api/events");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  } else {
    // ——— Aplikacja otwarta w chwili wdrożenia ———
    await stopServer();
    await startServer(newRoot);
    await context.setOffline(false);
    await until("wysyłka zmian przez starą wersję do nowego serwera", async () => Object.values((await snapshot()).library.captures).some((capture) => capture.text.includes(CAPTURE)), 60000);
    note("otwarta karta starej wersji wysyła zmiany do nowego serwera", true, `karta działa na: ${await running(page).catch(() => "?")}`);
    await page.reload();
    const pressed = await arrive(page, newScript, "nowa wersja aplikacji");
    await ready(page);
    note("po odświeżeniu aplikacja przechodzi na nową wersję", true, how(pressed));
  }

  const done = await until(
    "pusta kolejka",
    async () => {
      const state = await deviceState(page);
      return state.link === "Połączono z serwerem" && waitingCount(state) === 0 ? state : null;
    },
    60000,
  );
  note("wszystkie zmiany są na serwerze", true, done.waiting);

  const end = await snapshot();
  const work = end.library.works[workId];
  const caught = Object.values(end.library.captures).filter((capture) => capture.text.includes(CAPTURE));
  note("tekst ma oba zdania, także to wpisane bez sieci", work?.text.trim() === (FIRST + SECOND).trim(), JSON.stringify(work?.text));
  note("zapisek jest na serwerze dokładnie raz", caught.length === 1 && Object.keys(end.library.captures).length === 1, `zapisków: ${Object.keys(end.library.captures).length}`);
  note("tekstów nie przybyło ani nie ubyło", Object.keys(end.library.works).length === 1, `tekstów: ${Object.keys(end.library.works).length}`);
  const revisions = await (await fetch(`${app}api/works/${encodeURIComponent(workId)}/revisions`)).json();
  note("historia tekstu jest ciągła", Array.isArray(revisions) ? revisions.length >= 2 : (revisions.revisions?.length ?? 0) >= 2, `wersji: ${Array.isArray(revisions) ? revisions.length : revisions.revisions?.length}`);

  // Urządzenie po przejściu pokazuje to samo co serwer i pisze dalej.
  await goto(page, `#/w/${encodeURIComponent(workId)}`);
  await page.locator(".cm-content").waitFor();
  const shown = await page.locator(".cm-content").innerText();
  note("urządzenie pokazuje tekst z oboma zdaniami", shown.includes(FIRST) && shown.includes(SECOND.trim()));
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Zdanie trzecie, już na nowej wersji.");
  await until("trzecie zdanie na serwerze", async () => (await snapshot()).library.works[workId]?.text.includes("Zdanie trzecie, już na nowej wersji."), 30000);
  note("pisanie na nowej wersji dociera na serwer", true);
  const keys = await storage(page);
  note("wspólna kolejka sprzed 0.15.0 nie została na urządzeniu z niewysłaną zmianą", keys.legacy <= 0, `klucze magazynu: ${keys.keys.join(", ")}`);
  note("dziennik serwera bez odmów", !/Odmowa: /.test(log));
} catch (error) {
  note("próba przerwana", false, String(error).split("\n")[0]);
  if (context && shots) for (const page of context.pages()) await page.screenshot({ path: path.join(shots, `przejscie-${variant}.png`) }).catch(() => {});
}

if (context) await context.close().catch(() => {});
await stopServer();
await rm(dataDir, { recursive: true, force: true });
await rm(profile, { recursive: true, force: true });
const bad = results.filter((result) => !result.ok);
console.log(`\n${results.length - bad.length} z ${results.length} w porządku`);
if (bad.length > 0) console.log(`Koniec dziennika serwera:\n${log.split("\n").slice(-6).join("\n")}`);
process.exit(bad.length === 0 ? 0 : 1);

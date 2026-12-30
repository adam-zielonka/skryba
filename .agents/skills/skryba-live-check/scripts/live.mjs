#!/usr/bin/env node
/**
 * Próba na żywo: zbudowany serwer Skryby na pustej, tymczasowej bibliotece i prawdziwa przeglądarka.
 *
 *   pnpm build
 *   PLAYWRIGHT_CORE=/ścieżka/do/node_modules/playwright-core \
 *     node .agents/skills/skryba-live-check/scripts/live.mjs [katalog-na-zrzuty]
 *
 * Skrypt sam uruchamia serwer na wolnym porcie 127.0.0.1, z własnym katalogiem danych w katalogu
 * tymczasowym, bez logowania, bez klucza Claude i bez dyktowania. Nie czyta pliku środowiska
 * i nie dotyka działającej usługi. Po sobie zatrzymuje serwer i usuwa katalog danych.
 * Kod wyjścia jest niezerowy, gdy choć jeden punkt się nie powiódł.
 * SKRYBA_BROWSER=firefox albo webkit wybiera inną przeglądarkę niż Chromium, o ile wskazany
 * playwright-core ma ją zainstalowaną; nagłówki otwarcia kanału zmian widać tylko w Chromium.
 */
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const shots = process.argv[2] ?? null;
const serverFile = process.env.SKRYBA_SERVER ?? path.join(repo, "apps/server/dist/server.mjs");
const webDir = process.env.SKRYBA_WEB_DIR ?? path.join(repo, "apps/web/dist");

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
  throw new Error(`nie doczekałem się: ${what} (ostatnio: ${JSON.stringify(last)})`);
}

/** Wolny port: system wybiera go sam, a gniazdo od razu się zamyka. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

// ——— Serwer próbny ———

const dataDir = await mkdtemp(path.join(os.tmpdir(), "skryba-na-zywo-"));
const port = await freePort();
const app = `http://127.0.0.1:${port}/`;
let child = null;
let log = "";

async function startServer(extra = {}) {
  // Tylko to, czego serwer potrzebuje: ustawienia produkcji z otoczenia skryptu nie mogą tu trafić.
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    HOST: "127.0.0.1",
    PORT: String(port),
    SKRYBA_DATA_DIR: dataDir,
    SKRYBA_WEB_DIR: webDir,
    SKRYBA_DEV_NO_AUTH: "1",
    ...extra,
  };
  const started = spawn(process.execPath, [serverFile], { env, stdio: ["ignore", "pipe", "pipe"] });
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

const seq = async () => (await (await fetch(`${app}api/snapshot`)).json()).seq;

// ——— Przeglądarka ———

const browser = await browserType.launch();
const consoles = new Map();
const pages = [];

async function device(viewport = { width: 1280, height: 800 }) {
  return browser.newContext({ viewport, locale: "pl-PL", timezoneId: "Europe/Warsaw" });
}

async function open(context, label, address = app) {
  const page = await context.newPage();
  pages.push({ page, label });
  const errors = [];
  consoles.set(label, errors);
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  const handshakes = [];
  const opened = [];
  if (engine === "chromium") {
    // Nagłówki, z którymi przeglądarka otwiera kanał zmian, i odpowiedź serwera.
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    cdp.on("Network.webSocketWillSendHandshakeRequest", (event) => handshakes.push(Object.fromEntries(Object.entries(event.request.headers).map(([key, value]) => [key.toLowerCase(), value]))));
    cdp.on("Network.webSocketHandshakeResponseReceived", (event) => opened.push(event.response.status));
  } else {
    // Poza Chromium nagłówków otwarcia nie widać: zostaje to, że kanał się otworzył i nie zamknął od razu.
    page.on("websocket", (socket) => {
      let closed = false;
      socket.on("close", () => (closed = true));
      setTimeout(() => closed || opened.push(101), 700);
    });
  }
  await page.goto(address);
  await page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().waitFor({ timeout: 15000 });
  return { page, handshakes, opened };
}

async function goto(page, hash) {
  await page.evaluate((target) => {
    location.hash = target;
  }, hash);
  await sleep(400);
}

async function addCapture(page, text) {
  await goto(page, "#/");
  await page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("dialog").locator("textarea").fill(text);
  await page.getByRole("button", { name: "Zapisz w Zebranych", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 8000 });
}

const captures = (page) => page.evaluate(() => Array.from(document.querySelectorAll("textarea")).map((area) => area.value));

async function seesCapture(page, text, ms = 15000) {
  await goto(page, "#/zebrane");
  return until(`zapisek „${text}”`, async () => (await captures(page)).some((value) => value.includes(text)), ms);
}

/** Stan połączenia i licznik niewysłanych zmian z Ustawienia → To urządzenie. */
async function deviceState(page) {
  await goto(page, "#/ustawienia/urzadzenie");
  await sleep(300);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  await sleep(300);
  return {
    link: text.match(/Połączono z serwerem|Brak połączenia z serwerem|Logowanie wygasło/)?.[0] ?? "?",
    waiting: text.match(/Niewysłane zmiany.{0,90}/)?.[0] ?? "?",
  };
}
const hasWaiting = (state) => /[1-9]/.test(state.waiting.replace("Niewysłane zmiany", ""));

/**
 * Klucze historii wersji zachowanej na urządzeniu, prosto z IndexedDB przeglądarki. Pytanie nie może samo
 * założyć bazy: pusta baza w tej wersji nie dostałaby już od aplikacji swojego magazynu.
 */
const keptKeys = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open("skryba-historia");
        request.onupgradeneeded = () => request.transaction.abort();
        request.onerror = () => resolve([]);
        request.onsuccess = () => {
          const db = request.result;
          const all = db.transaction("wersje").objectStore("wersje").getAllKeys();
          const done = (keys) => {
            db.close();
            resolve(keys.map(String));
          };
          all.onsuccess = () => done(all.result);
          all.onerror = () => done([]);
        };
      }),
  );
const keptTexts = async (page) => (await keptKeys(page)).filter((key) => key.startsWith('["t"')).length;
const historyRows = (page) => page.locator('aside[aria-label="Historia zmian"] ol > li > button');
const editorText = (page) => page.evaluate(() => document.querySelector(".cm-content")?.innerText.trim() ?? "");
const noticeText = (page) => page.evaluate(() => document.querySelector("[data-notice]")?.textContent ?? "");

// ——— Pośrednik, który podmienia Host i nie podaje X-Forwarded-Host ———

function startProxy(listen) {
  const host = `wewnetrzny.example:${port}`;
  const proxy = http.createServer((request, response) => {
    const upstream = http.request({ host: "127.0.0.1", port, method: request.method, path: request.url, headers: { ...request.headers, host } }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    upstream.on("error", () => {
      response.writeHead(502);
      response.end();
    });
    request.pipe(upstream);
  });
  proxy.on("upgrade", (request, socket, head) => {
    const upstream = net.connect(port, "127.0.0.1", () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`, ...Object.entries({ ...request.headers, host }).map(([key, value]) => `${key}: ${value}`), "", ""];
      upstream.write(lines.join("\r\n"));
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  return new Promise((resolve) => proxy.listen(listen, "127.0.0.1", () => resolve(proxy)));
}

const closing = [];

try {
  await startServer();

  // ——— 1. Dwa urządzenia: kanał zmian i zmiana na żywo ———
  const A = await device();
  const B = await device({ width: 390, height: 844 });
  const a1 = await open(A, "urządzenie A");
  const b1 = await open(B, "urządzenie B");

  await until("kanał zmian na urządzeniu A", async () => a1.opened.includes(101));
  const first = a1.handshakes[0] ?? {};
  note("przeglądarka otwiera kanał zmian z własnej strony", true, `Origin: ${first.origin ?? "brak"}; Sec-Fetch-Site: ${first["sec-fetch-site"] ?? "brak"}`);
  note("ustawienia pokazują połączenie", (await deviceState(a1.page)).link === "Połączono z serwerem");

  await addCapture(a1.page, "Pierwsze zdanie z urządzenia A.");
  await seesCapture(b1.page, "Pierwsze zdanie z urządzenia A.");
  note("zapisek z urządzenia A dociera na urządzenie B bez odświeżania", true);
  await addCapture(b1.page, "Odpowiedź z urządzenia B.");
  await seesCapture(a1.page, "Odpowiedź z urządzenia B.");
  note("zapisek z urządzenia B dociera na urządzenie A", true);

  // ——— 2. Bez sieci: zmiana przetrwa przeładowanie strony i wychodzi po powrocie sieci ———
  const worker = await a1.page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return "przeglądarka go nie obsługuje";
    const registration = await Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
    return registration?.active ? "aktywny" : "nieaktywny";
  });
  note("service worker aplikacji jest aktywny", worker === "aktywny", worker);

  await A.setOffline(true);
  await addCapture(a1.page, "Zdanie zapisane bez sieci.");
  await sleep(1500);
  await a1.page.reload();
  await a1.page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().waitFor({ timeout: 10000 });
  note("aplikacja otwiera się bez sieci po przeładowaniu strony", true);
  await seesCapture(a1.page, "Zdanie zapisane bez sieci.", 8000);
  note("zmiana zrobiona bez sieci jest na miejscu po przeładowaniu", true);
  const offline = await deviceState(a1.page);
  note("ustawienia pokazują zmianę, która czeka na wysłanie", hasWaiting(offline), offline.waiting);
  await A.setOffline(false);
  await seesCapture(b1.page, "Zdanie zapisane bez sieci.", 40000);
  note("po powrocie sieci zmiana dociera na drugie urządzenie", true);

  // ——— 3. Dwie karty jednej przeglądarki; jedna znika z niewysłaną zmianą ———
  const a2 = await open(A, "urządzenie A, druga karta");
  await until("kanał zmian w drugiej karcie", async () => a2.opened.includes(101));
  await addCapture(a2.page, "Zdanie z drugiej karty.");
  await seesCapture(a1.page, "Zdanie z drugiej karty.");
  await seesCapture(b1.page, "Zdanie z drugiej karty.");
  note("zmiana z drugiej karty dociera do pierwszej i na drugie urządzenie", true);

  await A.setOffline(true);
  await addCapture(a1.page, "Bez sieci, karta pierwsza.");
  await addCapture(a2.page, "Bez sieci, karta druga.");
  await sleep(1500);
  await a2.page.close();
  await sleep(500);
  await A.setOffline(false);
  await seesCapture(b1.page, "Bez sieci, karta pierwsza.", 40000);
  await seesCapture(b1.page, "Bez sieci, karta druga.", 60000);
  note("niewysłaną zmianę zamkniętej karty wysyła karta, która została", true);

  await goto(a1.page, "#/zebrane");
  await sleep(1500);
  const listA = (await captures(a1.page)).filter(Boolean).sort();
  await goto(b1.page, "#/zebrane");
  await sleep(500);
  const listB = (await captures(b1.page)).filter(Boolean).sort();
  note("oba urządzenia mają te same zapiski, bez powtórzeń", JSON.stringify(listA) === JSON.stringify(listB) && new Set(listA).size === listA.length && listA.length === 6, `A: ${listA.length}, B: ${listB.length}`);

  // ——— 4. Obca strona: ani zmiana, ani odczyt, ani kanał zmian ———
  const foreignPort = await freePort();
  const foreign = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>obca strona</title><p>obca strona</p>");
  });
  await new Promise((resolve) => foreign.listen(foreignPort, "127.0.0.1", resolve));
  closing.push(() => foreign.close());
  const C = await device();
  const stranger = await C.newPage();
  const strangerHandshakes = [];
  if (engine === "chromium") {
    const strangerCdp = await C.newCDPSession(stranger);
    await strangerCdp.send("Network.enable");
    strangerCdp.on("Network.webSocketWillSendHandshakeRequest", (event) => strangerHandshakes.push(Object.fromEntries(Object.entries(event.request.headers).map(([key, value]) => [key.toLowerCase(), value]))));
  }
  // „localhost” i „127.0.0.1” to dla przeglądarki dwie różne strony.
  await stranger.goto(`http://localhost:${foreignPort}/`);
  const before = await seq();
  // Zdarzenie poprawne co do joty: odmówić ma mu pochodzenie żądania, a nie sprawdzanie treści.
  const planted = { id: `obcy-${Date.now()}`, at: new Date().toISOString(), device: "obca strona", type: "capture.added", payload: { captureId: `obcy-${Date.now()}`, kind: "text", text: "Wpis podrzucony z obcej strony.", blobs: [] } };
  const tried = await stranger.evaluate(async ({ target, event }) => {
    const outcome = {};
    try {
      // Żądanie „proste”: przeglądarka wysyła je bez pytania serwera o zgodę.
      await fetch(`${target}api/events`, { method: "POST", mode: "no-cors", headers: { "content-type": "text/plain" }, body: JSON.stringify({ events: [event] }) });
      outcome.post = "wysłane";
    } catch (error) {
      outcome.post = `przeglądarka nie wysłała: ${String(error)}`;
    }
    try {
      outcome.read = `odczyt się udał (${(await fetch(`${target}api/snapshot`)).status})`;
    } catch {
      outcome.read = "zablokowany";
    }
    try {
      outcome.storage = `odczyt się udał (${(await fetch(`${target}api/storage`)).status})`;
    } catch {
      outcome.storage = "zablokowany";
    }
    outcome.socket = await new Promise((resolve) => {
      const socket = new WebSocket(`${target.replace("http", "ws")}api/ws?after=0`);
      const timer = setTimeout(() => resolve("bez odpowiedzi"), 5000);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve("OTWARTY");
      };
      socket.onclose = () => {
        clearTimeout(timer);
        resolve("odmowa");
      };
    });
    return outcome;
  }, { target: app, event: planted });
  await sleep(800);
  const after = await seq();
  const strangerFirst = strangerHandshakes[0] ?? {};
  note("obca strona nie dopisuje zdarzenia", after === before, `żądanie ${tried.post}; numer zdarzenia ${before} → ${after}`);
  note("obca strona nie czyta biblioteki", tried.read === "zablokowany", tried.read);
  note("obca strona nie czyta zestawienia zajętości dysku", tried.storage === "zablokowany", tried.storage);
  note("obca strona nie otwiera kanału zmian", tried.socket === "odmowa", `${tried.socket}; Origin: ${strangerFirst.origin ?? "brak"}; Sec-Fetch-Site: ${strangerFirst["sec-fetch-site"] ?? "brak"}`);
  note("odmowa zostawia wiersz w dzienniku serwera", /Odmowa: /.test(log), log.match(/Odmowa: [^(]*/)?.[0]?.trim() ?? "");
  // To samo zdarzenie wysłane bez przeglądarki (bez Origin) serwer przyjmuje: powyżej odmówił stronie, nie treści.
  const direct = await fetch(`${app}api/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: [planted] }) });
  const answer = direct.ok ? await direct.json() : {};
  note("to samo zdarzenie spoza przeglądarki serwer przyjmuje, więc odmowa dotyczyła strony", (answer.accepted ?? []).includes(planted.id) && (await seq()) === after + 1, `odpowiedź ${direct.status}`);
  await C.close();

  // ——— 5. Pośrednik podmienia Host: aplikacja mówi o tym wprost, SKRYBA_PUBLIC_HOST to naprawia ———
  const proxyPort = await freePort();
  const proxy = await startProxy(proxyPort);
  closing.push(() => proxy.close());
  const D = await device();
  const d1 = await open(D, "urządzenie za pośrednikiem", `http://127.0.0.1:${proxyPort}/`);
  await until("komunikat o zamkniętym kanale", async () => (await noticeText(d1.page)).includes("nie otwiera połączenia"), 30000);
  note("aplikacja mówi, że serwer odpowiada, ale nie otwiera połączenia", true);
  const bar = await d1.page.evaluate(() => document.querySelector('[data-sidebar="footer"] [role="status"]')?.textContent?.trim() ?? "");
  note("pasek boczny nie nazywa tego brakiem sieci", bar.startsWith("Brak połączenia"), bar);
  await d1.page.getByRole("button", { name: "Zamknij komunikat" }).click();
  await addCapture(d1.page, "Zdanie wpisane, gdy pośrednik odcinał zmiany.");
  await sleep(1500);
  const cut = await deviceState(d1.page);
  note("zmiana czeka na urządzeniu", hasWaiting(cut), cut.waiting);

  await stopServer();
  await startServer({ SKRYBA_PUBLIC_HOST: `127.0.0.1:${proxyPort}` });
  // Aplikacja ponawia sama, coraz rzadziej; powrót sieci każe jej spróbować od razu.
  await d1.page.evaluate(() => window.dispatchEvent(new Event("online")));
  const healed = await until(
    "połączenie przez pośrednika",
    async () => {
      const state = await deviceState(d1.page);
      if (state.link !== "Połączono z serwerem") await d1.page.evaluate(() => window.dispatchEvent(new Event("online")));
      return state.link === "Połączono z serwerem" && !hasWaiting(state) ? state : null;
    },
    45000,
  );
  note("z SKRYBA_PUBLIC_HOST aplikacja łączy się przez pośrednika i wysyła zmianę, która czekała", true, healed.waiting);
  note("komunikat o zamkniętym kanale znika", !(await noticeText(d1.page)).includes("nie otwiera połączenia"));
  await seesCapture(b1.page, "Zdanie wpisane, gdy pośrednik odcinał zmiany.", 40000);
  note("zmiana zza pośrednika dociera na inne urządzenie po ponownym starcie serwera", true);

  // ——— 6. Historia wersji bez sieci: zostaje na urządzeniu, daje się porównać i przywrócić ———
  const workId = `historia-${Date.now()}`;
  const versions = ["Latarnik liczył fale.", "Latarnik liczył fale i mewy.", "Latarnik liczył fale, mewy i statki."];
  const hour = 3600_000;
  const written = versions.map((text, index) => ({
    id: `${workId}-e${index}`,
    at: new Date(Date.now() - (versions.length - index) * 26 * hour).toISOString(),
    device: "próba",
    type: index === 0 ? "work.created" : "work.revised",
    payload:
      index === 0
        ? { workId, revisionId: `${workId}-r0`, title: "Latarnia z próby", shelf: "Próby", date: null, text, origin: "editor" }
        : { workId, revisionId: `${workId}-r${index}`, baseRevisionId: `${workId}-r${index - 1}`, text, origin: "editor" },
  }));
  const seeded = await (await fetch(`${app}api/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: written }) })).json();
  note("serwer przyjmuje tekst z trzema wersjami", (seeded.accepted ?? []).length === 3, JSON.stringify(seeded.rejected ?? []));

  const E = await device({ width: 1440, height: 900 });
  const e1 = await open(E, "urządzenie E");
  await until("kanał zmian na urządzeniu E", async () => e1.opened.includes(101));
  await until("tekst z próby w bibliotece urządzenia E", async () => {
    await goto(e1.page, `#/w/${workId}`);
    return (await editorText(e1.page)).includes("statki");
  });
  // Historia idzie na urządzenie po cichu, chwilę po otwarciu tekstu.
  await until("historia tekstu w IndexedDB", async () => (await keptTexts(e1.page)) >= 3, 20000);
  note("po otwarciu tekstu przy połączeniu jego historia jest w IndexedDB urządzenia", true, `klucze: ${(await keptKeys(e1.page)).length}`);

  await E.setOffline(true);
  await e1.page.reload();
  await e1.page.getByRole("button", { name: "Nowy zapisek", exact: true }).first().waitFor({ timeout: 10000 });
  await until("edytor po przeładowaniu bez sieci", async () => (await editorText(e1.page)).includes("statki"));
  await e1.page.getByRole("button", { name: "Historia", exact: true }).click();
  await until("lista wersji bez sieci", async () => (await historyRows(e1.page).count()) === 3);
  const offlineHint = await e1.page.locator('aside[aria-label="Historia zmian"]').innerText();
  note("bez sieci, po przeładowaniu strony, panel pokazuje wersje zachowane na urządzeniu", offlineHint.includes("Bez połączenia z serwerem: to wersje zachowane na tym urządzeniu."), offlineHint.split("\n")[1]?.slice(0, 90) ?? "");
  note("żadna z zachowanych wersji nie jest oznaczona jako brakująca", !offlineHint.includes("treści nie ma na tym urządzeniu") && !offlineHint.includes("Na liście brakuje"));

  await historyRows(e1.page).filter({ hasText: "5 słów" }).click();
  await until("porównanie wersji bez sieci", async () => (await e1.page.locator(".diff ins").count()) > 0);
  const added = (await e1.page.locator(".diff ins").allInnerTexts()).join("");
  note("porównanie pokazuje, co dopisała wybrana wersja", added.includes("i mewy"), added.trim());

  // Druga karta tej samej przeglądarki widzi tę samą historię: baza jest wspólna.
  const e2 = await open(E, "urządzenie E, druga karta");
  await until("tekst w drugiej karcie", async () => {
    await goto(e2.page, `#/w/${workId}`);
    return (await editorText(e2.page)).includes("statki");
  });
  await e2.page.getByRole("button", { name: "Historia", exact: true }).click();
  await until("lista wersji w drugiej karcie", async () => (await historyRows(e2.page).count()) === 3);
  note("druga karta bez sieci pokazuje tę samą zachowaną historię", true);
  await e2.page.close();

  await historyRows(e1.page).filter({ hasText: "3 słowa" }).click();
  await until("treść pierwszej wersji", async () => (await e1.page.locator(".diff").innerText()).includes("Latarnik liczył fale."));
  await e1.page.getByRole("button", { name: "Przywróć", exact: true }).click();
  await until("przywrócona treść w edytorze", async () => (await editorText(e1.page)) === versions[0]);
  await until("przywrócona wersja na liście", async () => (await historyRows(e1.page).count()) === 4);
  const queued = await historyRows(e1.page).first().innerText();
  note("przywrócona bez sieci wersja czeka w kolejce i jest w historii od razu", queued.includes("czeka na wysłanie") && queued.includes("przywrócenie"), queued.replace(/\s+/g, " "));

  await E.setOffline(false);
  const onServer = await until(
    "przywrócona wersja na serwerze",
    async () => {
      const list = (await (await fetch(`${app}api/works/${encodeURIComponent(workId)}/revisions`)).json()).revisions ?? [];
      return list.length === 4 && list[0].origin === "restore" ? list : null;
    },
    40000,
  );
  const restored = await (await fetch(`${app}api/works/${encodeURIComponent(workId)}/revisions/${encodeURIComponent(onServer[0].id)}`)).json();
  note("po powrocie sieci przywrócona wersja dociera na serwer zwykłą kolejką", restored.text === versions[0], `wersji na serwerze: ${onServer.length}`);
  await until("wersja potwierdzona na liście", async () => !(await historyRows(e1.page).first().innerText()).includes("czeka na wysłanie"), 20000);
  // Wersja, którą urządzenie samo wysłało, wraca kanałem na żywo i zostaje na nim razem z treścią.
  const keptAfter = await until("przywrócona wersja zachowana na urządzeniu", async () => ((await keptTexts(e1.page)) >= 4 ? keptTexts(e1.page) : null), 20000);
  note("wersja wysłana z tego urządzenia zostaje na nim bez pytania serwera", keptAfter === 4, `treści w IndexedDB: ${keptAfter}`);

  await goto(e1.page, "#/ustawienia/urzadzenie");
  const row = e1.page.getByText("Historia wersji bez sieci", { exact: true }).locator("xpath=ancestor::div[2]");
  await until("wiersz o historii w ustawieniach", async () => (await row.innerText()).includes("Teraz: 1 tekst, 4 wersje"));
  const before6 = (await row.innerText()).replace(/\s+/g, " ");
  await row.getByRole("button", { name: "Wyczyść", exact: true }).click();
  await until("potwierdzenie wyczyszczenia", async () => (await row.innerText()).includes("Wyczyszczono."));
  const left = await keptKeys(e1.page);
  note("Ustawienia → To urządzenie podają rozmiar historii i czyszczą ją z IndexedDB", left.length === 0 && /Teraz: 1 tekst, \d+ wersj/.test(before6), `${before6.match(/Teraz:[^.]*\./)?.[0] ?? ""} po wyczyszczeniu kluczy: ${left.length}`);
  await e1.page.keyboard.press("Escape");
  await E.close();

  // ——— 7. Miejsce na dysku: serwer liczy dziennik i załączniki, przeglądarka to urządzenie ———
  const upload = async (mime, bytes, name) => (await fetch(`${app}api/blobs`, { method: "POST", headers: { "content-type": mime, "x-filename": name }, body: bytes })).json();
  // Najmniejszy prawdziwy obrazek (jeden punkt) i wymyślone bajty zamiast nagrania.
  const photo = await upload("image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"), "kartka.png");
  const sound = await upload("audio/webm", Buffer.alloc(3000, 7), "nagranie.webm");
  const stamp = Date.now();
  const event = (n, type, payload) => ({ id: `miejsce-${stamp}-${n}`, at: new Date().toISOString(), device: "próba", type, payload });
  const attached = await (
    await fetch(`${app}api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        events: [
          event(1, "capture.added", { captureId: `kartka-${stamp}`, kind: "photo", text: "", blobs: [photo] }),
          event(2, "capture.added", { captureId: `nagranie-${stamp}`, kind: "audio", text: "", blobs: [sound] }),
          event(3, "capture.discarded", { captureId: `nagranie-${stamp}` }),
        ],
      }),
    })
  ).json();
  note("serwer przyjmuje zdjęcie i nagranie z zapiskami", (attached.accepted ?? []).length === 3 && photo.size > 0 && sound.size === 3000, JSON.stringify(attached.rejected ?? []));
  // Serwer bez Claude sam dopisuje do zapisków, że nie ma ich czym przepisać: liczby czytamy, gdy dziennik ucichnie.
  let settled = await seq();
  await until("cisza w dzienniku serwera", async () => {
    await sleep(700);
    const now = await seq();
    const quiet = now === settled;
    settled = now;
    return quiet;
  });
  const report = await (await fetch(`${app}api/storage`)).json();
  const share = (kind, state) => report.attachments.find((line) => line.kind === kind && line.state === state) ?? { files: 0, bytes: 0 };
  note(
    "serwer liczy zdarzenia, rozmiar dziennika i załączniki według rodzaju i losu zapisku",
    report.log.events === settled && report.log.bytes > 0 && report.log.revisions >= 4 && share("photo", "waiting").files === 1 && share("photo", "waiting").bytes === photo.size && share("recording", "discarded").bytes === 3000 && report.attachments.length === 2 && report.files.missing === 0 && report.files.stray.files === 0,
    `zdarzeń ${report.log.events}, dziennik ${report.log.bytes} B, wersji ${report.log.revisions}, załączniki ${JSON.stringify(report.attachments)}`,
  );
  note("serwer podaje wolne miejsce na dysku z danymi", report.disk !== null && report.disk.total >= report.disk.free && report.disk.free > 0, JSON.stringify(report.disk));

  await goto(a1.page, "#/ustawienia/biblioteka");
  const disk = a1.page.locator("section", { has: a1.page.getByRole("heading", { name: "Miejsce na dysku" }) });
  const diskText = async () => (await disk.innerText()).replace(/\s+/g, " ");
  await until("zestawienie zajętości w ustawieniach", async () => (await diskText()).includes("Zdjęcia i nagrania"));
  const shown = await diskText();
  note("Ustawienia → Biblioteka pokazują liczby prawdziwego serwera", new RegExp(`: ${settled} zdarze`).test(shown) && shown.includes("2 pliki na serwerze") && /Czeka w Zebranych 1 plik /.test(shown) && /Odrzucony 1 plik /.test(shown) && /Zdjęcia 1 plik /.test(shown) && /Nagrania 1 plik 2,9 kB/.test(shown) && shown.includes("Wolne miejsce na serwerze"), shown.match(/Wszystkie teksty[^.]*\./)?.[0] ?? shown.slice(0, 120));
  const own = shown.match(/To urządzenie.*?(\d[\d,]* (?:B|kB|MB|GB)) Szczegóły/)?.[1] ?? "";
  note("przeglądarka podaje, ile miejsca Skryba zajmuje na tym urządzeniu", own !== "" && own !== "0 B" && shown.includes("Przeglądarka pozwala na") && shown.includes("Wszystkie zmiany są na serwerze."), own);

  // „Odśwież” pyta serwer jeszcze raz: zdarzenie dopisane obok jest w liczbach dopiero po naciśnięciu.
  const one = await (await fetch(`${app}api/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: [event(4, "capture.added", { captureId: `dopisek-${stamp}`, kind: "text", text: "Zdanie dopisane po zestawieniu.", blobs: [] })] }) })).json();
  await sleep(1200);
  const stale = (await diskText()).includes(`: ${settled} zdarze`);
  await disk.getByRole("button", { name: "Odśwież", exact: true }).click();
  const fresh = await seq();
  await until("odświeżone liczby", async () => new RegExp(`: ${fresh} zdarze`).test(await diskText()));
  note("„Odśwież” pyta serwer jeszcze raz, a zestawienie samo niczego nie zmienia", (one.accepted ?? []).length === 1 && stale && fresh === settled + 1 && (await seq()) === fresh, `zdarzeń ${settled} → ${fresh}`);
  await a1.page.keyboard.press("Escape");
  // Zamknięcie okna cofa historię przeglądarki, a to trwa chwilę: adres zmieniony przed końcem cofania przepada.
  await until("zamknięte ustawienia", async () => !(await a1.page.evaluate(() => location.hash)).startsWith("#/ustawienia"));
  await sleep(300);

  // ——— 8. Kopie: zbudowany serwer sam robi kopię w repozytorium Git i mówi o swoim stanie ———
  const json = async (address, init) => {
    const answer = await fetch(`${app}${address}`, init);
    return { status: answer.status, body: await answer.json().catch(() => null) };
  };
  const put = (body, headers = {}) => json("api/copies/git", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const copyDir = path.join(dataDir, "git-copy");
  // Git pytany o repozytorium kopii nie czyta ustawień użytkownika ani otoczenia tej próby.
  const git = (...args) =>
    new Promise((resolve) => execFile("git", ["-C", path.join(copyDir, "repo"), ...args], { env: { PATH: process.env.PATH ?? "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: copyDir } }, (error, stdout) => resolve(error ? `błąd: ${error.message}` : stdout.trim())));
  const pkg = JSON.parse(await readFile(path.join(repo, "package.json"), "utf8"));
  const told = (await json("api/server")).body;
  note("serwer podaje swoją wersję, numer ostatniego zdarzenia i tryb logowania", told?.version === pkg.version && told?.seq === (await seq()) && told?.auth === "off" && told?.dataDir === dataDir, `wersja ${told?.version}, zdarzenie ${told?.seq}, logowanie ${told?.auth}`);
  const start8 = (await json("api/copies")).body;
  note("przed pierwszą kopią serwer nie ma repozytorium, klucza ani kopii zapasowej do pokazania", start8?.git?.commits === 0 && start8?.git?.publicKey === null && start8?.git?.remote === null && start8?.git?.schedule === "off" && start8?.git?.unavailable === undefined && start8?.backups?.length === 0, JSON.stringify(start8?.git ?? null).slice(0, 160));

  await goto(a1.page, "#/ustawienia/kopie");
  const gitGroup = a1.page.locator("section", { has: a1.page.getByRole("heading", { name: "Kopia w repozytorium Git" }) });
  const gitText = async () => (await gitGroup.innerText()).replace(/\s+/g, " ");
  await gitGroup.getByRole("button", { name: "Zrób kopię teraz", exact: true }).click();
  await until("pierwsza kopia w repozytorium", async () => /Ostatni wpis: dziś o \d?\d:\d\d/.test(await gitText()), 40000);
  const subjects = (await git("log", "--format=%s")).split("\n");
  const files = await git("ls-files");
  const copyOfText = (await readdir(path.join(copyDir, "repo", "Próby")).catch(() => [])).find((name) => name.includes("Latarnia"));
  const copied = copyOfText ? await readFile(path.join(copyDir, "repo", "Próby", copyOfText), "utf8") : "";
  // Od 0.34.0 kopia niesie historię: każda zapisana wersja tekstu to wpis z datą zmiany, a ostatni mówi w stopce,
  // do którego zdarzenia dziennika kopia doszła.
  const marks = (await git("log", "--format=%(trailers:key=Skryba-Zdarzenie,valueonly,separator=)")).split("\n").map(Number);
  const firstCopy = (await json("api/copies")).body.git;
  note(
    "„Zrób kopię teraz” zapisuje teksty biblioteki plikami, a ich wersje osobnymi wpisami w historii repozytorium",
    subjects.length > 1 &&
      subjects.some((subject) => /Latarnia.*: nowy tekst$/.test(subject)) &&
      marks.length === subjects.length &&
      marks.every((mark, index) => Number.isInteger(mark) && mark > 0 && (index === 0 || mark < marks[index - 1])) &&
      marks[0] <= (await seq()) &&
      files.includes(".skryba-export.json") &&
      copied.includes("Latarnik liczył fale") &&
      (await git("status", "--porcelain")) === "",
    `${subjects.length} wpisów, ostatni: ${subjects[0]}; plików ${files.split("\n").length}`,
  );
  note(
    "okno mówi, ile wpisów ma historia i że sięga początku biblioteki, i nie pokazuje błędu",
    firstCopy.commits === subjects.length && firstCopy.history === "full" && new RegExp(`W historii repozytorium (jest|są) ${subjects.length} wpis[^.]*, od początku biblioteki\\.`).test(await gitText()) && (await gitGroup.getByRole("button", { name: "Odbuduj historię" }).count()) === 0 && (await a1.page.locator('[data-testid="copy-failure"]').count()) === 0,
    (await gitText()).match(/W historii repozytorium[^.]*\./)?.[0] ?? "",
  );

  // Druga kopia bez zmian w tekstach nie dopisuje niczego do historii.
  const again = await json("api/copies/git/run", { method: "POST" });
  await until("koniec drugiej kopii", async () => (await json("api/copies")).body?.git?.running === false, 40000);
  const second = (await json("api/copies")).body.git;
  note("kopia bez zmian nie zostawia wpisu", again.status === 200 && second.commits === subjects.length && second.last?.ok === true && second.last.message.includes("Bez zmian od poprzedniej kopii") && (await git("log", "--format=%s")).split("\n").length === subjects.length, second.last?.message.split("\n").pop() ?? "");
  note("katalog z danymi nie wycieka do komunikatu kopii", !JSON.stringify(second).includes(dataDir), "");

  // Zmieniony tekst to nowy wpis; harmonogram zapisuje się na serwerze i przeżywa jego restart (sprawdza to niżej plik ustawień).
  const tip = (await json("api/snapshot")).body.library.works[workId]?.headRevisionId;
  const revised = await json("api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: [event(5, "work.revised", { workId, revisionId: `${workId}-kopia`, baseRevisionId: tip, text: "Latarnik liczył fale, mewy, statki i kopie.", origin: "editor" })] }) });
  await json("api/copies/git/run", { method: "POST" });
  await until("koniec trzeciej kopii", async () => (await json("api/copies")).body?.git?.running === false, 40000);
  const third = (await json("api/copies")).body.git;
  const touched = (await git("show", "--format=", "--name-only", "HEAD")).split("\n");
  note(
    "zmieniony tekst daje jeden nowy wpis: z jego nazwą, jednym plikiem i numerem tego zdarzenia",
    (revised.body?.accepted ?? []).length === 1 && third.commits === subjects.length + 1 && /Latarnia.*: pisanie$/.test(third.commit?.subject ?? "") && touched.length === 1 && Number(await git("log", "-1", "--format=%(trailers:key=Skryba-Zdarzenie,valueonly,separator=)")) === (await seq()),
    third.commit?.subject ?? JSON.stringify(revised.body?.rejected ?? []),
  );

  const hourly = await put({ schedule: "hourly" });
  const settings = JSON.parse(await readFile(path.join(copyDir, "settings.json"), "utf8"));
  const due = Date.parse(hourly.body?.git?.next ?? "") - Date.now();
  note("harmonogram zapisuje się w katalogu danych, a serwer mówi, kiedy zrobi następną kopię", hourly.status === 200 && settings.schedule === "hourly" && due > 50 * 60_000 && due <= 60 * 60_000, `następna za ${Math.round(due / 60_000)} min`);
  await put({ schedule: "off" });

  // Klucz: aplikacja dostaje tylko publiczną połowę, prywatna leży w pliku czytelnym dla samej usługi.
  const badRemote = await put({ remote: "https://example.org/kopia.git" });
  const noKey = await put({ remote: "git@git.example.org:proba/kopia.git", push: true });
  const key = await json("api/copies/git/key", { method: "POST" });
  const keyFile = await stat(path.join(copyDir, "key")).catch(() => null);
  note(
    "adres inny niż SSH i wysyłka bez klucza są odrzucane, a klucz prywatny nie wychodzi z serwera",
    badRemote.status === 400 && noKey.status === 409 && key.status === 200 && /^ssh-ed25519 \S+ skryba-kopia$/.test(key.body?.git?.publicKey ?? "") && !JSON.stringify(key.body).includes("PRIVATE") && keyFile !== null && (keyFile.mode & 0o777) === 0o600,
    `odmowy ${badRemote.status} i ${noKey.status}, plik klucza ${keyFile ? (keyFile.mode & 0o777).toString(8) : "brak"}`,
  );
  const outsider = await put({ schedule: "hourly" }, { origin: "https://obca.example" });
  note("obca strona nie zmieni ustawień kopii", outsider.status === 403 && (await json("api/copies")).body.git.schedule === "off", `odpowiedź ${outsider.status}`);
  await put({ remote: null });

  // Stan kopii zapasowej: serwer czyta plik, który zostawia program kopii, i sam liczy, ile zdarzeń przybyło.
  const behindSeq = (await seq()) - 3;
  await writeFile(path.join(dataDir, "backup-status.json"), JSON.stringify({ name: "Dysk z próby", at: new Date(Date.now() - 80 * 3600_000).toISOString(), seq: behindSeq, bytes: 3 * 1024 * 1024, attachments: 2, kept: 14, everyHours: 24 }));
  const backups = a1.page.locator("section", { has: a1.page.getByRole("heading", { name: "Kopia zapasowa serwera" }) });
  await backups.getByRole("button", { name: "Odśwież", exact: true }).click();
  await until("stan kopii zapasowej w ustawieniach", async () => (await backups.innerText()).includes("Dysk z próby"));
  const backupText = (await backups.innerText()).replace(/\s+/g, " ");
  note("Ustawienia → Kopie pokazują kopię zapasową z pliku stanu i mówią, że się spóźnia", backupText.includes("Spóźniona") && backupText.includes("przybyły 3 zdarzenia") && backupText.includes("Kopia się spóźnia: miała powstawać co dobę."), backupText.match(/Ostatnia udana:[^.]*\./)?.[0] ?? backupText.slice(0, 120));

  await goto(a1.page, "#/ustawienia/serwer");
  const serverText = async () => (await a1.page.getByRole("dialog").innerText()).replace(/\s+/g, " ");
  await until("stan serwera w ustawieniach", async () => (await serverText()).includes("Wersja serwera"));
  const shownServer = await serverText();
  note("Ustawienia → Serwer pokazują wersję, tryb lokalny i katalog danych", shownServer.includes(pkg.version) && shownServer.includes("Ta sama co aplikacja na tym urządzeniu.") && shownServer.includes("Tryb lokalny") && shownServer.includes(dataDir), shownServer.match(/Wersja serwera[^.]*\./)?.[0] ?? "");
  await a1.page.keyboard.press("Escape");

  for (const [label, errors] of consoles) {
    // Zerwane połączenia są częścią próby; liczą się błędy samej aplikacji.
    const real = errors.filter((text) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|Failed to load resource|WebSocket connection to/.test(text));
    note(`konsola bez błędów aplikacji: ${label}`, real.length === 0, real.slice(0, 3).join(" | "));
  }
} catch (error) {
  note("próba przerwana", false, String(error).split("\n")[0]);
  if (shots) {
    for (const { page, label } of pages) {
      if (!page.isClosed()) await page.screenshot({ path: path.join(shots, `na-zywo-${label.replace(/[^a-z0-9]+/gi, "-")}.png`) }).catch(() => {});
    }
  }
}

for (const close of closing) close();
await browser.close().catch(() => {});
await stopServer();
await rm(dataDir, { recursive: true, force: true });

const bad = results.filter((result) => !result.ok);
console.log(`\n${results.length - bad.length} z ${results.length} w porządku`);
if (bad.length > 0) console.log(`Koniec dziennika serwera próbnego:\n${log.split("\n").slice(-8).join("\n")}`);
process.exit(bad.length === 0 ? 0 : 1);

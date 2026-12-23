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
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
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

#!/usr/bin/env node
/**
 * Pusta biblioteka na prawdziwym serwerze, ekran telefonu: stany, których wersja pokazowa nie ma
 * (puste widoki, brak Claude i dyktowania, praca bez sieci, serwer, który zamilkł).
 *
 *   PLAYWRIGHT_CORE=<katalog playwright-core> node empty.mjs <katalog wyjściowy> [--profile=pwa]
 *
 * Najpierw `pnpm build`. Skrypt sam uruchamia zbudowany serwer na wolnym porcie 127.0.0.1, z pustym katalogiem
 * danych założonym obok wyników, bez logowania i bez kluczy (Claude i dyktowanie są więc wyłączone), a na końcu
 * zatrzymuje go i usuwa ten katalog. Nie dotyka żadnej istniejącej biblioteki.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { PROFILES, REPO as repo, chromium, phone, recorder, settle } from "./lib.mjs";

const args = process.argv.slice(2);
const [outDir] = args.filter((a) => !a.startsWith("--"));
const profileName = args.find((a) => a.startsWith("--profile="))?.split("=")[1] ?? "pwa";
const profile = PROFILES[profileName];
if (!outDir || !profile) {
  console.error("Użycie: empty.mjs <katalog wyjściowy> [--profile=pwa|safari|landscape|keyboard|small]");
  process.exit(1);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

await mkdir(path.resolve(outDir, ".."), { recursive: true });
const dataDir = await mkdtemp(path.join(path.resolve(outDir, ".."), "pusta-biblioteka-"));
const port = await freePort();
const app = `http://127.0.0.1:${port}/`;
let log = "";
const server = spawn(process.execPath, [path.join(repo, "apps/server/dist/server.mjs")], {
  env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", HOST: "127.0.0.1", PORT: String(port), SKRYBA_DATA_DIR: dataDir, SKRYBA_WEB_DIR: path.join(repo, "apps/web/dist"), SKRYBA_DEV_NO_AUTH: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (chunk) => (log += chunk));
server.stderr.on("data", (chunk) => (log += chunk));
console.log("serwer próbny: pid", server.pid, "port", port, "dane", dataDir);
async function stopServer() {
  if (server.exitCode !== null) return;
  const gone = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([gone, sleep(5000).then(() => server.kill("SIGKILL"))]);
}

let failed = 0;
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error(`serwer zakończył się: ${log.slice(-400)}`);
    if (await fetch(`${app}healthz`).then((r) => r.ok, () => false)) break;
    await sleep(250);
  }
  const record = await recorder(outDir, profile);
  const { context, page, errors } = await phone(browser, { profile, dark: true, local: app, permissions: ["microphone"] });
  const check = async (label, options = {}) => {
    await settle(page, options.wait ?? 400);
    const rec = await record(page, label, { errors, end: options.end ?? true });
    errors.length = 0;
    return rec;
  };
  const go = async (hash) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await settle(page, 700);
  };
  const step = async (label, run) => {
    try {
      await run();
    } catch (error) {
      failed++;
      console.log(`NIE UDAŁO SIĘ ${label}: ${String(error).split("\n").slice(0, 2).join(" ")}`);
      await record(page, `${label} · BŁĄD KROKU`, { errors }).catch(() => {});
    }
  };
  const tap = async (role, name, index = 0) => {
    await page.getByRole(role, typeof name === "string" ? { name, exact: true } : { name }).nth(index).tap({ timeout: 4000 });
    await settle(page, 400);
  };

  await page.goto(app);
  await page.waitForSelector("#root *", { timeout: 10000 });
  await settle(page, 1200);

  /** Adres tekstu założonego w kroku 3: krok bez sieci wraca do jego historii. */
  let firstText = null;

  // 1. Puste widoki.
  for (const [hash, label] of [
    ["#/", "pusta: Dziś"],
    ["#/pisanie", "pusta: Pisanie"],
    ["#/dziennik", "pusta: Dziennik"],
    ["#/zebrane", "pusta: Zebrane"],
    ["#/statystyki", "pusta: Statystyki"],
    ["#/szukaj", "pusta: Szukaj"],
    ["#/szukaj/latarnik", "pusta: Szukaj bez wyników"],
    ["#/ustawienia", "pusta: Ustawienia"],
    ["#/ustawienia/skroty", "pusta: Skróty klawiszowe"],
    ["#/ustawienia/urzadzenie", "pusta: To urządzenie"],
    ["#/ustawienia/biblioteka", "pusta: Biblioteka"],
    ["#/ustawienia/kopie", "pusta: Kopie"],
    ["#/ustawienia/claude", "pusta: Claude i dyktowanie"],
    ["#/ustawienia/kosz", "pusta: Kosz"],
    ["#/ustawienia/serwer", "pusta: Serwer"],
    ["#/ustawienia/o-projekcie", "pusta: O projekcie"],
    ["#/w/nie-ma-takiego", "adres tekstu, którego nie ma"],
    ["#/z/Nie%20ma", "adres zbioru, którego nie ma"],
  ]) {
    await step(label, async () => {
      await go(hash);
      await check(label);
    });
  }

  // 2. Zapisek bez Claude i bez dyktowania.
  await step("zapisek bez Claude", async () => {
    await go("#/zebrane");
    await tap("button", "Nowy zapisek");
    await check("nowy zapisek: tekst");
    await tap("tab", /Zdjęcie/);
    await check("nowy zapisek: zdjęcie bez Claude");
    await tap("tab", /Głos/);
    await check("nowy zapisek: głos bez dyktowania");
    await tap("tab", /Tekst/);
    await page.getByRole("textbox").first().fill("Zdanie na początek rozdziału, zapisane na próbę.");
    await tap("button", /^Zapisz/);
    await check("po zapisaniu zapisku");
    await go("#/zebrane");
    await check("Zebrane z jednym zapiskiem");
  });

  // 3. Pierwsza teczka i pierwszy tekst; narzędzia bez Claude.
  await step("pierwsza teczka", async () => {
    await go("#/pisanie");
    await tap("button", "Nowa teczka", 0);
    await check("nowy zbiór: teczka");
    await page.locator("#new-shelf-name").fill("Opowiadania próbne");
    await tap("button", /^(Utwórz|Załóż|Dodaj)/);
    await check("pusta teczka");
    await page.getByRole("textbox", { name: "Tytuł nowego tekstu" }).fill("Pierwszy tekst");
    await page.keyboard.press("Enter");
    await settle(page, 900);
    await check("nowy pusty tekst w edytorze");
    firstText = await page.evaluate(() => location.hash);
    await page.locator(".cm-content").tap();
    await page.keyboard.type("Latarnik liczył stopnie. Dziś zgubił rachubę przy setnym.", { delay: 2 });
    await check("tekst po wpisaniu");
    for (const tool of ["Korekta", "Słownik", "Spójność", "Zapytaj", "Historia"]) {
      await step(`narzędzie ${tool}`, async () => {
        await tap("button", new RegExp(tool));
        await check(`narzędzie bez Claude: ${tool}`);
        await tap("button", "Zamknij panel");
      });
    }
    await step("szczegóły bez Claude", async () => {
      await tap("button", "Więcej działań");
      await tap("menuitem", "Szczegóły tekstu");
      await check("szczegóły tekstu bez Claude: propozycja wyłączona", { end: false });
      await tap("button", "Anuluj");
    });
  });

  // 4. Bez sieci.
  await step("bez sieci", async () => {
    await context.setOffline(true);
    await go("#/");
    await settle(page, 2500);
    await check("bez sieci: Dziś");
    await go("#/zebrane");
    await tap("button", "Nowy zapisek");
    await page.getByRole("textbox").first().fill("Zapisek zrobiony bez sieci.");
    await tap("button", /^Zapisz/);
    await check("bez sieci: po zapisaniu zapisku");
    await go("#/ustawienia/urzadzenie");
    await check("bez sieci: To urządzenie z czekającą zmianą");
    await go("#/ustawienia/claude");
    await check("bez sieci: Claude i dyktowanie");
    // Miejsce na dysku bez sieci: liczby serwera ustępują komunikatowi, wiersz o urządzeniu zostaje.
    await go("#/ustawienia/biblioteka");
    await check("bez sieci: Biblioteka, miejsce na dysku");
    // Historia tekstu napisanego przed chwilą: wersje z serwera i ta, która jeszcze nie wyszła. Przeglądarka w tej
    // próbie zrywa nowe żądania, ale otwartego kanału na żywo nie zamyka, więc aplikacja ma się za połączoną:
    // panel pokazuje błąd pytania o listę, a pod nim to, co ma urządzenie. Panel przy zamkniętym kanale
    // („Bez połączenia z serwerem: to wersje zachowane…”) pokazują sceny wersji pokazowej i próba na żywo.
    if (firstText) {
      await go(firstText);
      await page.locator(".cm-content").tap();
      await page.keyboard.type(" Policzył jeszcze raz, już bez sieci.", { delay: 2 });
      // Autozapis przychodzi po ośmiu sekundach bez pisania; skrót klawiszowy zależy od tego, za co przeglądarka się podaje.
      await settle(page, 9000);
      await tap("button", /Historia/);
      await check("bez sieci: historia tekstu z wersją, która czeka na wysłanie");
      await tap("button", "Zamknij panel");
    }
    await context.setOffline(false);
    await settle(page, 3000);
    await go("#/ustawienia/urzadzenie");
    await check("sieć wróciła: To urządzenie");
  });

  // 5. Serwer zamilkł.
  await step("serwer zatrzymany", async () => {
    await stopServer();
    await settle(page, 4000);
    await go("#/");
    await check("serwer zatrzymany: Dziś");
    await go("#/ustawienia/urzadzenie");
    await check("serwer zatrzymany: To urządzenie");
    await go("#/ustawienia/biblioteka");
    await check("serwer zatrzymany: Biblioteka, miejsce na dysku");
    await go("#/zebrane");
    await tap("button", "Nowy zapisek");
    await page.getByRole("textbox").first().fill("Zapisek przy zatrzymanym serwerze.");
    await tap("button", /^Zapisz/);
    await settle(page, 2500);
    await check("serwer zatrzymany: po zapisaniu zapisku");
  });
  await context.close();
} finally {
  await browser.close();
  await stopServer();
  await rm(dataDir, { recursive: true, force: true });
  console.log(`serwer zatrzymany (kod ${server.exitCode}), katalog danych usunięty; nieudanych kroków: ${failed}`);
}
process.exit(failed ? 1 : 0);

#!/usr/bin/env node
/**
 * Stany, do których robot z crawl.mjs sam nie dojdzie: trzeba coś wpisać, wybrać plik albo poczekać na odpowiedź.
 *
 *   PLAYWRIGHT_CORE=<katalog playwright-core> node scenes.mjs <katalog wyjściowy> [--profile=pwa] [--light] [--only=wzorzec] [--mark]
 *
 * Najpierw `pnpm build:demo`. Sceny opierają się na przykładowej bibliotece wersji pokazowej: po zmianie
 * jej tekstów albo napisów interfejsu trzeba je poprawić razem z nimi. `--mark` rysuje na zrzutach to, co
 * pomiar uznał za usterkę.
 */
import { DEMO_DIR, PROFILES, chromium, phone, recorder, serve, settle } from "./lib.mjs";

const args = process.argv.slice(2);
const [outDir] = args.filter((a) => !a.startsWith("--"));
if (!outDir) {
  console.error("Użycie: scenes.mjs <katalog wyjściowy> [--profile=pwa|safari|landscape|keyboard|small] [--light] [--only=wzorzec] [--mark]");
  process.exit(1);
}
const opt = (name, fallback) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit ? (hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : true) : fallback;
};
const profile = PROFILES[String(opt("profile", "pwa"))];
const dark = !opt("light", false);
const only = opt("only", null) ? new RegExp(String(opt("only"))) : null;
const mark = Boolean(opt("mark", false));
const site = await serve(DEMO_DIR);
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const record = await recorder(outDir, profile);
let failed = 0;

const LONG_WORD = "PamiętnikznalezionywszufladziestaregobiurkanastrychuudziadkówwBieszczadach";
const LONG_TITLE = "Opowieść o tym, jak latarnik z Rozewia przez czterdzieści lat liczył stopnie i ani razu się nie pomylił";
const LONG_PLACE = "Schronisko pod przełęczą, ostatnia ława przy piecu, tam gdzie zawsze suszą się cudze rękawice";
/** Nazwa szablonu wpisu na całą długość pola (80 znaków). */
const LONG_TEMPLATE = "Powrót z długiej podróży, kiedy wszystko trzeba spisać, zanim zniknie z pamięci";
/** Nazwa zakładki teczki na całą długość pola (60 znaków). */
const LONG_TAB = "Imieninowe dla dalszej rodziny i sąsiadów z drugiej klatki";
/** Pytanie dziennika na trzy wiersze karty i listy. */
const LONG_QUESTION = "Co z tego, co dziś widziałem, słyszałem albo przeczytałem po drodze do pracy i z powrotem, chciałbym umieć opisać tak, żeby ktoś, kto tam nie był, zobaczył to samo?";
const LONG_NOTICE =
  "Serwer odpowiada, ale nie otwiera połączenia, którym idą zmiany. To nie brak sieci: zmiany z tego urządzenia czekają tutaj, a zmiany z innych urządzeń tu nie docierają. Jeśli to Twój serwer, przyczyny szukaj w jego dzienniku (wiersz „Odmowa”) albo w ustawieniach pośrednika, który stoi przed nim.";

/** Jedna scena: świeża strona pod adresem, potem kroki. `s.check(nazwa)` mierzy i robi zrzut. */
async function scene(name, hash, run, { storage = null, permissions = [] } = {}) {
  if (only && !only.test(name)) return;
  const { context, page, errors } = await phone(browser, { profile, dark, local: site.base, storage, permissions });
  const s = {
    page,
    check: async (label = "", options = {}) => {
      await settle(page, options.wait ?? 350);
      const rec = await record(page, `${name}${label ? ` · ${label}` : ""}`, { errors, mark, end: options.end ?? false });
      errors.length = 0;
      return rec;
    },
    tap: async (role, nameOrRegex, index = 0) => {
      const target = page.getByRole(role, typeof nameOrRegex === "string" ? { name: nameOrRegex, exact: true } : { name: nameOrRegex }).nth(index);
      await target.tap({ timeout: 4000 });
      await settle(page, 350);
    },
    tapText: async (text, index = 0) => {
      await page.getByText(text, { exact: false }).nth(index).tap({ timeout: 4000 });
      await settle(page, 350);
    },
    type: async (text) => {
      await page.keyboard.type(text, { delay: 2 });
      await settle(page, 200);
    },
    fill: async (role, nameOrRegex, text, index = 0) => {
      const target = page.getByRole(role, typeof nameOrRegex === "string" ? { name: nameOrRegex, exact: true } : { name: nameOrRegex }).nth(index);
      await target.fill(text, { timeout: 4000 });
      await settle(page, 250);
    },
    go: async (next) => {
      await page.evaluate((h) => { location.hash = h; }, next);
      await settle(page, 700);
    },
    wait: (ms) => page.waitForTimeout(ms),
    notice: async (text) => {
      await page.evaluate((t) => {
        const span = document.querySelector("[data-notice] span");
        if (span) span.textContent = t;
      }, text);
    },
  };
  try {
    await page.goto(site.base + hash);
    await page.waitForSelector("#root *", { timeout: 10000 });
    await settle(page, 800);
    await run(s);
  } catch (error) {
    failed++;
    console.log(`NIE UDAŁO SIĘ ${name}: ${String(error).split("\n").slice(0, 2).join(" ")}`);
    await record(page, `${name} · BŁĄD SCENY`, { errors }).catch(() => {});
  } finally {
    await context.close();
  }
}

/**
 * Palec bierze uchwyt i jedzie z nim do dolnej krawędzi przewijanego widoku, gdzie zostaje, aż lista przestanie
 * się przewijać. Playwright sam palcem nie ciągnie, więc dotyk idzie przez CDP. Zwraca wysokość przewijanej
 * treści przed i w trakcie oraz funkcję, która palec puszcza: między jednym a drugim scena mierzy stronę.
 */
async function fingerToBottom(page, handle, hold = 2500) {
  const scroller = "main .overflow-y-auto";
  const height = () => page.evaluate((selector) => document.querySelector(selector).scrollHeight, scroller);
  await handle.scrollIntoViewIfNeeded();
  await settle(page, 250);
  const before = await height();
  const box = await handle.boundingBox();
  const edge = await page.evaluate((selector) => document.querySelector(selector).getBoundingClientRect().bottom, scroller);
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }] });
  for (let step = 1; step <= 20; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y + ((edge - 12 - from.y) * step) / 20, id: 1 }] });
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(hold);
  return {
    before,
    held: await height(),
    release: async () => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      await settle(page, 400);
    },
  };
}

/** Zdjęcie „kartki”: strona z odręcznie wyglądającym tekstem, zrzucona do PNG. */
async function sheetPhoto(text, width = 900, height = 1200) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<body style="margin:0;background:#f3ead6;font:italic 38px/1.9 Georgia,serif;color:#27303f;padding:70px">${text}</body>`);
  const buffer = await page.screenshot({ type: "png" });
  await page.close();
  return buffer;
}
/** Sekunda ciszy w pliku WAV. */
function silentWav(seconds = 1, rate = 8000) {
  const data = Buffer.alloc(seconds * rate, 128);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const book = `#/z/${encodeURIComponent("Kantor pamięci")}`;
const journal = `#/z/${encodeURIComponent("Sennik")}`;
const folder = `#/z/${encodeURIComponent("Opowiadania")}`;
const wishes = `#/z/${encodeURIComponent("Życzenia")}`;

// --- Nowy zapisek -------------------------------------------------------------------------------------------------
await scene("zapisek-tekst", "#/", async (s) => {
  await s.tap("button", "Nowy zapisek");
  await s.check("puste okno");
  await s.type("Zdanie złapane w tramwaju, zanim uciekło. ".repeat(3));
  await s.check("wpisany tekst");
  await s.type(`\n\n${"Drugi akapit, żeby pole urosło ponad wysokość okna. ".repeat(14)}`);
  await s.check("długi tekst", { end: true });
  await s.tap("button", "Zamknij");
  await s.check("pytanie o porzucenie");
  await s.tap("button", "Wróć do zapisku");
  await s.tap("button", "Zapisz w Zebranych");
  await s.check("po zapisaniu");
});

await scene("zapisek-zdjecia", "#/zebrane", async (s) => {
  await s.tap("button", "Nowy zapisek");
  await s.tap("tab", "Zdjęcie");
  await s.check("zakładka Zdjęcie pusta");
  const photos = [];
  for (let i = 1; i <= 5; i++) photos.push({ name: `kartka-${i}.png`, mimeType: "image/png", buffer: await sheetPhoto(`Kartka ${i}<br>12 marca. Wiatr od morza, latarnia świeci krócej niż wczoraj.`) });
  await s.page.locator('input[type="file"][multiple]').setInputFiles(photos);
  await s.wait(2500);
  await s.check("pięć kartek", { end: true });
  await s.tap("button", /^Kartka 3/);
  await s.check("wybrana kartka: pasek działań", { end: true });
  await s.tap("button", "Nowy zapisek od tej kartki");
  await s.check("dwie grupy", { end: true });
  await s.tap("button", /^Wyślij do przepisania/);
  await s.check("po wysłaniu: przepisuję");
  await s.wait(3500);
  await s.check("przepisane z propozycją", { end: true });
  await s.tap("button", "Nowy tekst", 0);
  await s.check("formularz nowego tekstu z propozycją", { end: true });
});

await scene("zapisek-glos", "#/", async (s) => {
  await s.tap("button", "Nowy zapisek");
  await s.tap("tab", "Głos");
  await s.check("zakładka Głos");
  await s.tap("button", "Nagraj");
  await s.wait(1600);
  await s.check("trwa nagrywanie");
  await s.tap("button", /Zakończ nagranie/);
  await s.wait(800);
  await s.check("nagranie gotowe", { end: true });
  await s.tap("button", "Zamknij");
  await s.check("pytanie o porzucenie nagrania");
}, { permissions: ["microphone"] });

await scene("zapisek-glos-z-pliku", "#/zebrane", async (s) => {
  await s.tap("button", "Nowy zapisek");
  await s.tap("tab", "Głos");
  await s.page.locator('[role="tabpanel"][aria-label="Głos"] input[type="file"]').setInputFiles({ name: "Nowe nagranie 12.wav", mimeType: "audio/wav", buffer: silentWav() });
  await s.wait(900);
  await s.check("plik wybrany", { end: true });
  await s.tap("button", "Zapisz w Zebranych");
  await s.check("nagranie w Zebranych");
  await s.wait(3200);
  await s.check("nagranie przepisane", { end: true });
});

// --- Zebrane ------------------------------------------------------------------------------------------------------
await scene("zebrane-nowy-tekst", "#/zebrane", async (s) => {
  await s.check("lista", { end: true });
  await s.tap("button", "Nowy tekst");
  await s.check("formularz", { end: true });
  await s.tap("combobox", /Zbiór|zbi/i).catch(async () => { await s.page.getByRole("combobox").first().tap(); await settle(s.page); });
  await s.check("lista zbiorów");
  await s.tap("option", /Sennik/);
  await s.check("dziennik: pole daty", { end: true });
  await s.page.getByPlaceholder("Można nadać później").fill(LONG_TITLE);
  await s.check("długi tytuł w formularzu");
});
await scene("zebrane-dopisz", "#/zebrane", async (s) => {
  await s.tap("button", "Dopisz do tekstu");
  await s.check("formularz dopisywania");
  await s.page.getByRole("textbox", { name: /Szukaj tekstu/ }).fill("la");
  await s.check("wyniki szukania tekstu", { end: true });
});
await scene("zebrane-dopisz-miejsce", "#/zebrane", async (s) => {
  await s.tap("button", "Dopisz do tekstu");
  await s.tap("combobox", "Gdzie dopisać");
  await s.check("lista miejsc dopisku");
  await s.tap("option", "pod wybranym nagłówkiem");
  await s.page.getByRole("textbox", { name: /Szukaj tekstu/ }).fill("Postacie");
  await s.tap("button", /^Postacie/);
  await s.check("nagłówki tekstu do wyboru", { end: true });
  await s.tap("button", "Witold");
  await s.wait(600);
  await s.check("tekst otwarty na dopisku", { end: true });
});
await scene("zebrane-zaznaczone", "#/zebrane", async (s) => {
  const bar = () => s.page.getByRole("toolbar", { name: "Zaznaczone zapiski" });
  const inBar = async (name) => {
    await bar().getByRole("button", { name, exact: true }).tap({ timeout: 4000 });
    await settle(s.page, 350);
  };
  await s.tap("button", "Zaznacz");
  await s.check("zaznaczanie: nic nie wybrane", { end: true });
  await s.tap("checkbox", /^Zaznacz zapisek/, 0);
  await s.tap("checkbox", /^Zaznacz zapisek/, 1);
  await s.check("dwa zapiski zaznaczone", { end: true });
  await inBar("Nowy tekst");
  await s.check("nowy tekst z dwóch zapisków", { end: true });
  await s.page.getByPlaceholder("Można nadać później").fill(LONG_TITLE);
  await s.check("długi tytuł w oknie");
  await s.tap("button", "Anuluj");
  await inBar("Dopisz do tekstu");
  await s.check("dopisz dwa zapiski do tekstu", { end: true });
  await s.tap("button", "Anuluj");
  await inBar("Odrzuć");
  await s.check("odrzucone razem, komunikat z Cofnij");
});
await scene("zebrane-odrzuc", "#/zebrane", async (s) => {
  await s.tap("button", "Odrzuć");
  await s.check("pusto i komunikat z Cofnij");
  await s.notice(LONG_NOTICE);
  await s.check("najdłuższy komunikat nad zakładkami");
});

await scene("zebrane-przepisz-ponownie", "#/zebrane", async (s) => {
  await s.tap("button", "Nowy zapisek");
  await s.tap("tab", "Zdjęcie");
  await s.page.locator('input[type="file"][multiple]').setInputFiles([{ name: "kartka.png", mimeType: "image/png", buffer: await sheetPhoto("12 marca. Wiatr od morza, latarnia świeci krócej niż wczoraj.") }]);
  await s.wait(1500);
  await s.tap("button", /^Wyślij do przepisania/);
  await s.wait(3500);
  await s.check("gotowy zapisek ze zdjęciem", { end: true });
  await s.tap("button", "Przepisz ponownie");
  await s.check("pytanie przed ponownym przepisaniem");
  // Otwarte okno chowa resztę strony przed czytnikiem ekranu, więc przycisk o tej nazwie jest wtedy jeden: ten w oknie.
  await s.page.getByRole("dialog").getByRole("button", { name: "Przepisz ponownie", exact: true }).tap({ timeout: 4000 });
  await settle(s.page, 350);
  await s.check("przepisuję jeszcze raz");
  await s.wait(3000);
  await s.check("po ponownym przepisaniu", { end: true });
});

// Zapisek ze zdjęciem kartki z wersji pokazowej ma trzy miejsca do sprawdzenia: niepewne słowo, miejsce
// nieodczytane i jeszcze jedno niepewne słowo.
await scene("zebrane-do-sprawdzenia", "#/zebrane", async (s) => {
  const bar = () => s.page.getByRole("group", { name: "Miejsca do sprawdzenia" }).first();
  const inBar = async (name) => {
    await bar().getByRole("button", { name, exact: true }).tap({ timeout: 4000 });
    await settle(s.page, 350);
  };
  const text = () => s.page.locator("[data-capture-text]").first().inputValue();
  await s.check("karta z miejscami do sprawdzenia", { end: true });
  await inBar("Zgadza się");
  if ((await text()).includes("Szyper [?]")) throw new Error("„Zgadza się” nie zdjęło znacznika");
  await s.check("po „Zgadza się”: następne miejsce i Cofnij");
  await inBar("Wpisz");
  await s.type("świece");
  await s.check("pole brakujących słów nad treścią");
  await inBar("Zapisz");
  if (!(await text()).includes("Kupić świece i znaczki")) throw new Error("wpisane słowa nie stanęły w miejscu znacznika");
  await inBar("Popraw");
  await s.check("poprawka niepewnego słowa");
  await inBar("Anuluj");
  await s.page.getByTestId("doubt-snippet").first().tap();
  await settle(s.page, 400);
  await s.check("miejsce zaznaczone w treści");
  await inBar("Zgadza się");
  await s.check("nic do sprawdzenia, zostaje Cofnij");
});

// Okno porównania: kartka nad treścią. Dwa palce powiększają kartkę, a nie stronę; pole poprawki stoi pod kartką.
await scene("zebrane-porownaj", "#/zebrane", async (s) => {
  // Powiększenie i obrót niesie ramka kartki, nie sam obraz.
  const frame = () => s.page.evaluate(() => {
    const box = document.querySelector("[data-sheet-stage] [data-turn]");
    return { zoom: box?.style.width ?? "", turn: box?.dataset.turn ?? "", wide: box ? box.offsetWidth > box.offsetHeight : null };
  });
  const zoom = async () => (await frame()).zoom;
  await s.tap("button", "Porównaj z kartką");
  await s.page.waitForSelector("[data-sheet-stage] img", { timeout: 6000 });
  // Miejsce, o którym mówi pasek, jest oznaczone w treści mocniej niż pozostałe, a warstwa oznaczeń łamie wiersze jak pole.
  const marks = await s.page.evaluate(() => {
    const layer = document.querySelector("[data-capture-compare] [data-capture-marks]");
    return { all: layer?.querySelectorAll("mark").length ?? 0, current: layer?.querySelector("mark[data-current]")?.textContent ?? "", shown: layer ? getComputedStyle(layer).visibility : "" };
  });
  if (marks.all < 2 || !marks.current || marks.shown !== "visible") throw new Error(`oznaczenia w treści: ${JSON.stringify(marks)}`);
  await s.check("kartka nad treścią");
  // Kartka stoi pionowo; po obrocie w prawo leży, a ramka zamienia boki, zamiast ucinać obraz.
  await s.tap("button", "Obróć kartkę w prawo");
  await settle(s.page, 300);
  const turned = await frame();
  if (turned.turn !== "1" || turned.wide !== true) throw new Error(`kartka nie obróciła się: ${JSON.stringify(turned)}`);
  await s.check("kartka obrócona");
  for (let i = 0; i < 3; i++) await s.tap("button", "Obróć kartkę w prawo");
  await settle(s.page, 300);
  if ((await frame()).turn !== "0") throw new Error("cztery obroty nie wróciły do początku");
  const box = await s.page.locator("[data-sheet-stage]").boundingBox();
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await s.page.context().newCDPSession(s.page);
  const touch = (type, spread) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: spread === null ? [] : [{ x: middle.x - spread, y: middle.y, id: 1 }, { x: middle.x + spread, y: middle.y, id: 2 }],
    });
  await touch("touchStart", 30);
  for (let spread = 36; spread <= 90; spread += 6) {
    await touch("touchMove", spread);
    await s.page.waitForTimeout(20);
  }
  await touch("touchEnd", null);
  await cdp.detach();
  await settle(s.page, 400);
  if ((await zoom()) === "100%") throw new Error("dwa palce nie powiększyły kartki");
  if ((await s.page.evaluate(() => window.visualViewport?.scale ?? 1)) !== 1) throw new Error("dwa palce powiększyły całą stronę");
  await s.check("kartka powiększona dwoma palcami");
  await s.tap("button", /dopasuj do szerokości/);
  await s.tap("button", "Popraw");
  await s.check("poprawka słowa pod kartką");
  await s.tap("button", "Anuluj");
  await s.page.locator("[data-capture-compare] textarea").tap();
  await s.type(" Dopisek.");
  await s.check("pisanie w oknie porównania");
  await s.tap("button", "Wróć do Zebranych");
  await s.check("po powrocie: treść z okna na karcie", { end: true });
});

// --- Tekst --------------------------------------------------------------------------------------------------------
await scene("tekst-pisanie", "#/w/latarnik", async (s) => {
  await s.check("otwarty tekst", { end: true });
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.type("\n\nNowy akapit pisany z telefonu, żeby zobaczyć stopkę i licznik słów.");
  await s.check("po dopisaniu");
  await s.page.keyboard.down("Shift");
  for (let i = 0; i < 12; i++) await s.page.keyboard.press("ArrowLeft");
  await s.page.keyboard.up("Shift");
  await s.check("zaznaczenie");
});
await scene("tekst-narzedzia", "#/w/latarnik", async (s) => {
  await s.tap("button", "Korekta");
  await s.tap("button", "Sprawdź tekst");
  await s.wait(3000);
  await s.check("korekta: wynik", { end: true });
  await s.tap("button", "Zamknij panel");
  await s.tap("button", "Słownik");
  await s.page.getByRole("textbox", { name: "Słowo do sprawdzenia" }).fill("mgła");
  await s.page.keyboard.press("Enter");
  await s.wait(3000);
  await s.check("słownik: wynik", { end: true });
  await s.tap("button", "Zamknij panel");
  await s.tap("button", "Spójność");
  await s.check("spójność: przed");
  await s.page.getByRole("button", { name: /Sprawdź|Przeczytaj|Uruchom/ }).first().tap();
  await s.wait(3200);
  await s.check("spójność: wynik", { end: true });
  await s.tap("button", "Zamknij panel");
  await s.tap("button", "Zapytaj");
  await s.page.getByRole("textbox", { name: "Pytanie o tekst" }).fill("Kim jest dziewczynka w żółtym płaszczu i czego chce od latarnika?");
  await s.check("pytanie wpisane");
  await s.page.getByRole("button", { name: /Zapytaj|Wyślij/ }).last().tap();
  await s.wait(3200);
  await s.check("zapytaj: odpowiedź", { end: true });
});
await scene("zapytaj-rozmowa", "#/w/latarnik", async (s) => {
  const question = s.page.getByRole("textbox", { name: "Pytanie o tekst" });
  await s.tap("button", "Zapytaj");
  await s.check("pusty panel");
  await question.fill("Kim jest dziewczynka w żółtym płaszczu i czego chce od latarnika?");
  await s.tap("button", "Zapytaj Claude");
  await s.check("pytanie w drodze");
  await s.wait(1500);
  await s.check("pierwsza odpowiedź", { end: true });
  await question.fill("A skąd wiadomo, że to nie pierwsze spotkanie?");
  await s.tap("button", "Dopytaj");
  await s.wait(1500);
  await s.check("dopytanie: odpowiedź z listą", { end: true });
  // Autor wraca do tekstu, zmienia go i otwiera panel jeszcze raz: rozmowa czeka, a panel mówi o zmianie.
  await s.tap("button", "Zamknij panel");
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.type(" Tym razem.");
  await s.tap("button", "Zapytaj");
  await s.check("po zmianie tekstu");
  for (const next of ["A w drugim akapicie?", `${LONG_WORD}?`, "Czy zakończenie wynika z tego, co wiemy o latarniku, i czy liczba stopni ma tu jakieś znaczenie dla czytelnika, który czyta uważnie?"]) {
    await question.fill(next);
    await s.tap("button", "Dopytaj");
    await s.wait(1500);
  }
  await s.check("długa rozmowa: najnowsza odpowiedź", { end: true });
  await question.fill(`${"Długie pytanie, które rozpycha pole. ".repeat(12)}`);
  await s.check("długie pytanie w polu");
  await s.tap("button", "Nowa rozmowa");
  await s.check("nowa rozmowa: poprzednią da się przywrócić");
  await s.tap("button", "Przywróć rozmowę");
  await s.check("rozmowa przywrócona");
});
await scene("zapytaj-notatka", "#/w/kp1", async (s) => {
  const question = s.page.getByRole("textbox", { name: "Pytanie o tekst" });
  // Rozdział książki: odpowiedź staje się notatką tej książki od razu, a komunikat stoi nad polem pytania.
  await s.tap("button", "Zapytaj");
  await question.fill("Co czytelnik wie o Helenie po tym rozdziale?");
  await s.tap("button", "Zapytaj Claude");
  await s.wait(1500);
  await s.check("odpowiedź z przyciskiem", { end: true });
  await s.tap("button", "Zachowaj jako notatkę");
  await s.check("zachowana w książce: komunikat nad polem");
  await s.tap("button", "Zamknij komunikat");
  await s.check("zachowana: odnośnik do notatki", { end: true });
  // Wpis dziennika: autor wybiera miejsce, może założyć teczkę.
  await s.go("#/w/sen1");
  await s.tap("button", "Zapytaj");
  await question.fill("Czy ten sen wraca w innych wpisach?");
  await s.tap("button", "Zapytaj Claude");
  await s.wait(1500);
  await s.tap("button", "Zachowaj jako notatkę");
  await s.check("wpis dziennika: wybór miejsca", { end: true });
  await s.page.locator("#keep-new-name").fill("Opowiadania");
  await s.check("nazwa zajęta");
  await s.page.locator("#keep-new-name").fill(LONG_TITLE);
  await s.check("długa nazwa nowej teczki");
  await s.tap("button", "Załóż i zachowaj");
  await s.check("zachowana w nowej teczce: komunikat z długą nazwą");
  await s.tap("button", "Otwórz");
  await s.check("otwarta notatka", { end: true });
  await s.tap("button", "Historia");
  await s.check("historia notatki: odpowiedź Claude");
});
await scene("tekst-historia", "#/w/latarnik", async (s) => {
  await s.tap("button", "Historia");
  await s.check("lista wersji", { end: true });
  const versions = s.page.locator("aside button").filter({ hasText: /słow|sł\./ });
  if ((await versions.count()) > 1) {
    await versions.nth(1).tap();
    await settle(s.page, 500);
    await s.check("porównanie ze starszą wersją", { end: true });
  }
});
// Historia bez sieci. Wersja pokazowa słucha przeglądarki, więc `setOffline` robi z niej aplikację bez połączenia;
// historia tekstu trafia na urządzenie po cichu, półtorej sekundy po jego otwarciu, i scena na to czeka.
const versionRows = (page) => page.locator('aside[aria-label="Historia zmian"] ol > li > button');
await scene("tekst-historia-bez-sieci", "#/w/latarnik", async (s) => {
  await s.wait(3000);
  await s.page.context().setOffline(true);
  await s.tap("button", "Historia");
  await s.check("wersje zachowane na urządzeniu", { end: true });
  await versionRows(s.page).nth(1).tap();
  await settle(s.page, 500);
  await s.check("porównanie bez sieci", { end: true });
  await s.tap("button", "Przywróć");
  await s.check("po przywróceniu bez sieci");
  await s.tap("button", "Historia");
  await s.check("przywrócona wersja czeka na wysłanie", { end: true });
  await s.page.context().setOffline(false);
  await s.wait(1200);
  await s.check("po powrocie sieci", { end: true });
});
await scene("tekst-historia-bez-tresci", "#/w/latarnik", async (s) => {
  // Tryb oszczędzania danych: urządzenie bierze listę wersji, ale nie treść na zapas.
  await s.page.context().addInitScript(() => Object.defineProperty(navigator, "connection", { get: () => ({ saveData: true }) }));
  await s.page.reload();
  await s.page.waitForSelector("#root *", { timeout: 10000 });
  await s.wait(3000);
  await s.page.context().setOffline(true);
  await s.tap("button", "Historia");
  await s.check("część wersji bez treści na urządzeniu", { end: true });
  await versionRows(s.page).nth(1).tap();
  await settle(s.page, 500);
  await s.check("wersja, której treści nie ma na urządzeniu");
  await s.tap("button", "Wróć do pisania");
  await s.tap("button", "Historia");
  await versionRows(s.page).first().tap();
  await settle(s.page, 500);
  await s.check("bieżąca wersja bez poprzedniej na urządzeniu", { end: true });
});
await scene("tekst-historia-niepobrana", "#/w/latarnik", async (s) => {
  // Bez sieci, zanim historia zdążyła przyjść: panel mówi wprost, że jej tu nie ma, a wersję napisaną teraz pokazuje.
  await s.page.context().setOffline(true);
  await s.tap("button", "Historia");
  await s.check("historii nie ma na urządzeniu");
  await s.tap("button", "Zamknij panel");
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.type(" Zdanie dopisane bez sieci.");
  // Edytor zapisuje wersję po ośmiu sekundach ciszy; dopiero wtedy jest co pokazać.
  await s.wait(9000);
  await s.tap("button", "Historia");
  await s.check("tylko wersja napisana bez sieci", { end: true });
});
await scene("ustawienia-historia-na-urzadzeniu", "#/w/latarnik", async (s) => {
  await s.wait(3000);
  await s.go("#/ustawienia/urzadzenie");
  await s.check("z zachowaną historią", { end: true });
  await s.page.context().setOffline(true);
  await s.tap("button", "Wyczyść");
  await s.check("bez sieci przycisk pyta drugi raz", { end: true });
  await s.tap("button", "Wyczyść mimo to");
  await s.check("po wyczyszczeniu", { end: true });
});
await scene("tekst-szczegoly-ksiazka", "#/w/kp1", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.check("rozdział książki", { end: true });
  await s.page.locator("#work-synopsis").fill("");
  await s.check("puste streszczenie: podpowiedź");
});
await scene("tekst-szczegoly-propozycja", "#/w/kp1", async (s) => {
  // Rozdział z tytułem i streszczeniem: propozycja staje przy polach i może je tylko jawnie zastąpić.
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.check("przed prośbą");
  await s.tap("button", "Zaproponuj");
  await s.check("Claude czyta tekst");
  await s.wait(1500);
  await s.check("propozycje przy polach");
  await s.page.locator('[data-testid="proposed-tags"]').scrollIntoViewIfNeeded();
  await s.check("propozycja etykiet: znane i nowe");
  await s.tap("button", "Zastąp obecne");
  await s.check("streszczenie zastąpione, można cofnąć");
  await s.tap("button", "Użyj wszystkich");
  await s.check("etykiety dopisane", { end: true });
  await s.tap("button", "Zapisz");
  await s.check("po zapisie");
  // Opowiadanie bez streszczenia: „Użyj” przy pustym polu, „Zastąp obecny” przy tytule.
  await s.go("#/w/latarnik");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.tap("button", "Zaproponuj");
  await s.wait(1500);
  await s.check("puste streszczenie: „Użyj”");
  await s.tap("button", "Użyj");
  await s.tap("button", "Zastąp obecny");
  await s.check("tytuł i streszczenie wstawione");
  // Autor wpisuje własny, długi tytuł: propozycja zostaje obok, a pole nie rozpycha okna.
  await s.page.locator("#work-title").fill(LONG_TITLE);
  await s.check("własny długi tytuł obok propozycji");
  await s.page.locator("#work-tags").fill(`morze, ${LONG_WORD}`);
  await s.check("długa etykieta w polu", { end: true });
});
await scene("tekst-trafienia", `#/w/latarnik?szukaj=${encodeURIComponent("latarnik schody")}`, async (s) => {
  await s.check("wyróżnione trafienia");
});
await scene("tekst-dlugi-tytul", "#/w/zegarmistrz", async (s) => {
  await s.page.getByRole("textbox", { name: "Tytuł tekstu" }).fill(LONG_TITLE);
  await s.check("długi tytuł w nagłówku");
  await s.page.getByRole("textbox", { name: "Tytuł tekstu" }).fill(LONG_WORD);
  await s.check("tytuł z jednego długiego słowa");
  await s.go(folder);
  await s.check("teczka z długim tytułem", { end: true });
  await s.go("#/");
  await s.check("Dziś z długim tytułem", { end: true });
  await s.go("#/pisanie");
  await s.check("Pisanie z długim tytułem", { end: true });
  await s.go(`#/szukaj/${encodeURIComponent("zegarmistrz")}`);
  await s.check("wyniki z długim tytułem", { end: true });
});
await scene("tekst-do-kosza", "#/w/zegarmistrz", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Do kosza");
  await s.check("komunikat po koszu");
  await s.go("#/ustawienia/kosz");
  await s.check("kosz z tekstem", { end: true });
  const more = s.page.getByRole("button", { name: /Usuń na zawsze|Usuń/ }).first();
  if (await more.isVisible().catch(() => false)) {
    await more.tap();
    await s.check("pytanie o usunięcie na zawsze");
  }
});

// --- Podział tekstu ------------------------------------------------------------------------------------------------
/** Stawia kursor na początku wiersza z podanym napisem, tak jak dotknięcie go palcem i klawisz Home. */
async function caretAt(s, text) {
  await s.page.locator(".cm-line", { hasText: text }).first().tap({ position: { x: 6, y: 8 } });
  await s.page.keyboard.press("Home");
  await settle(s.page, 200);
}
await scene("tekst-podziel", "#/w/zimy", async (s) => {
  await caretAt(s, "## Zima druga");
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu z podziałem", { end: true });
  await s.tap("menuitem", "Podziel tekst w tym miejscu");
  await s.check("okno podziału: nagłówek jako tytuł", { end: true });
  await s.page.locator("#split-title").fill(LONG_TITLE);
  await s.check("długi tytuł nowego tekstu", { end: true });
  await s.page.locator("#split-title").fill(LONG_WORD);
  await s.check("tytuł z jednego długiego słowa", { end: true });
  await s.page.locator("#split-title").fill("Zima druga");
  await s.tap("button", "Podziel");
  await s.check("komunikat po podziale");
  await s.tap("button", "Otwórz");
  await s.check("nowy tekst z dalszym ciągiem");
  await s.tap("button", "Historia");
  await s.wait(600);
  await s.check("historia nowego tekstu: skąd przyszedł", { end: true });
});
await scene("tekst-podziel-odmowa", "#/w/zimy", async (s) => {
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Podziel tekst w tym miejscu");
  await s.check("kursor na końcu: nie ma czego dzielić");
});
await scene("tekst-podziel-rozdzial", "#/w/kp2", async (s) => {
  await s.page.locator(".cm-line").nth(2).tap({ position: { x: 6, y: 8 } });
  await s.page.keyboard.press("Home");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Podziel tekst w tym miejscu");
  await s.check("okno podziału rozdziału", { end: true });
  await s.tap("button", "Podziel");
  await s.check("rozdział po podziale: licznik rozdziałów");
  await s.go(book);
  await s.check("konspekt z nowym rozdziałem", { end: true });
});

// --- Wycięcie zaznaczenia ----------------------------------------------------------------------------------------
/**
 * Zaznacza całe wiersze edytora, od wiersza z napisem `first` do wiersza z napisem `last`. Na telefonie autor
 * robi to przytrzymaniem palca; tutaj zaznaczenie staje wprost w dokumencie, a edytor je stamtąd odczytuje.
 */
async function selectLines(s, first, last = first) {
  await s.page.locator(".cm-line", { hasText: first }).first().tap({ position: { x: 6, y: 8 } });
  await s.page.evaluate(
    ([a, b]) => {
      const lines = [...document.querySelectorAll(".cm-content .cm-line")];
      const from = lines.find((line) => line.textContent.includes(a));
      const to = lines.find((line) => line.textContent.includes(b));
      const range = document.createRange();
      range.setStart(from, 0);
      range.setEnd(to, to.childNodes.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    },
    [first, last],
  );
  await settle(s.page, 250);
}
await scene("tekst-wytnij", "#/w/zimy", async (s) => {
  await selectLines(s, "Do młynarzowej", "Do szkoły");
  await s.check("zaznaczone trzy pozycje listy");
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu z wycięciem", { end: true });
  await s.tap("menuitem", "Wytnij do nowego tekstu");
  await s.check("okno wycinania: tytuł z pierwszych słów", { end: true });
  await s.page.locator("#cut-title").fill(LONG_TITLE);
  await s.check("długi tytuł fragmentu", { end: true });
  await s.page.locator("#cut-title").fill("Rozwożenie chleba");
  await s.tap("button", "Wytnij");
  await s.check("komunikat po wycięciu");
  await s.tap("button", "Historia");
  await s.wait(600);
  await s.check("historia: dokąd poszedł fragment", { end: true });
});
await scene("tekst-wytnij-calosc", "#/w/zimy", async (s) => {
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+a");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Wytnij do nowego tekstu");
  await s.check("zaznaczony cały tekst: nie ma czego zostawić");
});
await scene("tekst-wytnij-ksiazka", "#/w/kp2", async (s) => {
  const line = await s.page.locator(".cm-line").nth(2).textContent();
  await selectLines(s, line.slice(0, 30));
  await s.tap("button", "Więcej działań");
  await s.check("menu rozdziału: Wytnij do Odłożonych", { end: true });
  await s.tap("menuitem", "Wytnij do Odłożonych");
  await s.check("okno: fragment idzie do Odłożonych", { end: true });
  await s.tap("button", "Wytnij");
  await s.check("komunikat: fragment w Odłożonych");
  await s.go(book);
  await s.tap("tab", /Odłożone/);
  await s.check("zakładka Odłożone z fragmentem", { end: true });
});

// --- Dołączenie innego tekstu ------------------------------------------------------------------------------------
await scene("tekst-dolacz", "#/w/zegarmistrz", async (s) => {
  // Tekst o długim tytule, żeby było widać, jak mieści się na liście i przy polu wyboru.
  await s.page.getByRole("textbox", { name: "Tytuł tekstu" }).fill(LONG_TITLE);
  await s.go("#/w/zimy");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Dołącz tekst…");
  await s.check("okno dołączania: nic nie wybrano", { end: true });
  await s.tap("radio", /Opowieść o tym/);
  await s.check("wybrany tekst o długim tytule", { end: true });
  await s.page.getByRole("checkbox").tap();
  await s.check("tytuł zostaje nagłówkiem", { end: true });
  await s.tap("button", "Dołącz");
  await s.check("komunikat po dołączeniu");
  await s.tap("button", "Historia");
  await s.wait(600);
  await s.check("historia: co dołączono", { end: true });
});
await scene("tekst-dolacz-ksiazka", "#/w/kp2", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Dołącz tekst…");
  await s.check("okno dołączania w książce: rękopis, notatki, odłożone", { end: true });
  await s.tap("radio", /Tramwaj numer sześć/);
  await s.check("wybrany odłożony fragment", { end: true });
  await s.tap("button", "Dołącz");
  await s.check("odłożony fragment wrócił do rozdziału");
});
await scene("tekst-dolacz-dziennik", "#/w/ps-2", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Dołącz tekst…");
  await s.check("okno dołączania w dzienniku: długa lista", { end: true });
  await s.page.locator("#join-filter").fill("listopada");
  await s.check("lista zawężona po dacie wpisu", { end: true });
  await s.page.locator("#join-filter").fill(LONG_WORD);
  await s.check("nic nie pasuje do długiego słowa", { end: true });
});
await scene("tekst-dolacz-odmowa", "#/w/tesknota", async (s) => {
  // Drugi tekst teczki idzie do kosza: nie ma już czego dołączyć.
  await s.go("#/w/dni");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Do kosza");
  await s.go("#/w/tesknota");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Dołącz tekst…");
  await s.check("nie ma czego dołączyć");
});

// --- Drugi tekst obok --------------------------------------------------------------------------------------------
await scene("tekst-obok", "#/w/zegarmistrz", async (s) => {
  // Tekst o długim tytule, żeby było widać, jak mieści się na liście trafień i nad czytaną treścią.
  await s.page.getByRole("textbox", { name: "Tytuł tekstu" }).fill(LONG_TITLE);
  await s.go("#/w/kp2");
  await s.tap("button", "Obok");
  await s.check("wybór: streszczenie, sąsiednie rozdziały, notatki", { end: true });
  await s.tap("button", /^Poprzedni rozdział/);
  await s.check("poprzedni rozdział do czytania", { end: true });
  await s.tap("button", "Zmień");
  await s.check("powrót do wyboru: zaznaczone to, co stoi obok", { end: true });
  await s.page.locator("#beside-find").fill(LONG_WORD);
  await s.check("żaden tytuł nie pasuje do długiego słowa", { end: true });
  await s.page.locator("#beside-find").fill("opowiesc");
  await s.check("trafienie o długim tytule", { end: true });
  await s.tap("button", /^Opowieść o tym/);
  await s.check("tekst o długim tytule do czytania", { end: true });
});
await scene("tekst-obok-streszczenie", "#/w/kp2", async (s) => {
  await s.tap("button", "Obok");
  await s.tap("button", /^Streszczenie tego tekstu/);
  await s.check("streszczenie tego tekstu");
  await s.tap("button", "Zamknij panel");
  await s.tap("button", "Obok");
  await s.check("panel pamięta, co stało obok");
});
await scene("tekst-obok-teczka", "#/w/zimy", async (s) => {
  await s.tap("button", "Obok");
  await s.check("tekst z teczki: tylko szukanie po tytule");
  await s.page.locator("#beside-find").fill("a");
  await s.check("więcej trafień, niż mieści lista", { end: true });
});
await scene("tekst-obok-znikl", "#/w/tesknota", async (s) => {
  await s.tap("button", "Obok");
  await s.page.locator("#beside-find").fill("wypozyczalnia");
  await s.tap("button", /^Wypożyczalnia dni/);
  await s.check("tekst z tej samej teczki obok");
  // Tekst, który stał obok, idzie do kosza: panel mówi, że go nie ma, i wraca do wyboru.
  await s.go("#/w/dni");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Do kosza");
  await s.go("#/w/tesknota");
  await s.tap("button", "Obok");
  await s.check("tego, co stało obok, już nie ma");
});

// --- Widok do czytania i czytanie na głos ------------------------------------------------------------------------
/**
 * Synteza mowy na niby: przeglądarka bez ekranu nie ma żadnego głosu. `window.__glos.dalej()` kończy
 * bieżącą wypowiedź, tak jakby głos ją doczytał.
 */
const fakeVoices = (voices) => {
  let current = null;
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => voices.map((voice) => ({ name: voice.name, lang: "pl-PL", localService: voice.local, default: false, voiceURI: `voice:${voice.name}` })),
    speak(utterance) {
      current = utterance;
      synth.speaking = true;
    },
    cancel() {
      current = null;
      synth.speaking = false;
    },
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class { constructor(text) { this.text = text; } }, configurable: true });
  window.__glos = {
    dalej() {
      const utterance = current;
      synth.speaking = false;
      utterance?.onend?.({});
    },
  };
};
const ZOSIA = { name: "Zosia", local: true };
const SIECIOWY = { name: "Microsoft Zofia Online (Natural) - Polish (Poland)", local: false };
const openReading = async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Widok do czytania");
};
/** Głos doczytuje tyle wypowiedzi. */
const heard = async (s, count = 1) => {
  for (let i = 0; i < count; i++) await s.page.evaluate(() => window.__glos.dalej());
  await s.wait(700);
};

await scene("tekst-czytanie", "#/w/pod1", async (s) => {
  await openReading(s);
  // Lista głosów przychodzi po chwili; ta przeglądarka nie ma żadnego.
  await s.wait(1800);
  await s.check("wpis z datą, godziną i miejscem; urządzenie bez polskiego głosu", { end: true });
  await s.tap("button", "Wróć do pisania");
  await s.check("powrót do edytora");
});
await scene("tekst-czytanie-na-glos", "#/w/zegarmistrz", async (s) => {
  await s.page.getByRole("textbox", { name: "Tytuł tekstu" }).fill(LONG_TITLE);
  await s.page.evaluate(fakeVoices, [ZOSIA]);
  await openReading(s);
  await s.check("pasek czytania: głos urządzenia i notka o prywatności", { end: true });
  await s.tap("button", "Czytaj na głos");
  await s.check("czytany długi tytuł");
  await heard(s);
  await s.check("czytany pierwszy akapit");
  await s.tap("button", "Wstrzymaj");
  await s.check("czytanie wstrzymane");
  await s.tap("button", "Wznów");
  await s.tap("radio", "tempo 1,5×");
  await s.check("tempo 1,5×");
  await s.tap("button", "Zatrzymaj");
  await s.check("czytanie zatrzymane");
});
await scene("tekst-czytanie-glosy", "#/w/kp2", async (s) => {
  await s.page.evaluate(fakeVoices, [SIECIOWY, ZOSIA]);
  await openReading(s);
  await s.check("dwa polskie głosy: wybór w pasku", { end: true });
  await s.page.getByRole("combobox").tap();
  await s.check("lista głosów");
  await s.tap("option", /Microsoft Zofia/);
  await s.check("głos o długiej nazwie, który może działać przez internet", { end: true });
  // Tekst został przewinięty: czytanie zaczyna się od akapitu u góry ekranu, nie od tytułu.
  await s.tap("button", "Czytaj na głos");
  await heard(s, 1);
  await s.check("czytany akapit w głębi tekstu: wyróżniony i przewinięty");
});
await scene("tekst-czytanie-pusty", "#/w/kp6", async (s) => {
  await s.page.evaluate(fakeVoices, [ZOSIA]);
  await openReading(s);
  await s.check("pusty rozdział: nie ma czego czytać");
});
await scene("tekst-czytanie-sklad-maly", "#/w/kp1", async (s) => {
  await s.page.evaluate(fakeVoices, [ZOSIA]);
  await openReading(s);
  await s.check("najmniejsze pismo z ustawień składu", { end: true });
}, { storage: { "skryba.prefs": JSON.stringify({ size: 15, width: 32 }) } });
await scene("tekst-czytanie-sklad-duzy", "#/w/kp1", async (s) => {
  await s.page.evaluate(fakeVoices, [ZOSIA]);
  await openReading(s);
  await s.check("największe pismo maszynowe z ustawień składu");
  await s.tap("button", "Czytaj na głos");
  await heard(s, 2);
  await s.check("czytany akapit przy największym piśmie");
}, { storage: { "skryba.prefs": JSON.stringify({ size: 24, width: 60, leading: 2.1, font: "mono" }) } });

// --- Ściąga Markdownu i skrótów ---------------------------------------------------------------------------------
await scene("tekst-sciaga", "#/w/latarnik", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu z pozycją ściągi", { end: true });
  await s.tap("menuitem", "Ściąga Markdownu i skróty");
  await s.check("ściąga: Markdown z przykładami", { end: true });
  // Telefon nie ma klawiatury: zamiast listy skrótów stoi jedno zdanie i przycisk.
  await s.tap("tab", "Skróty klawiszowe");
  await s.check("skróty na telefonie: wyjaśnienie zamiast listy");
  await s.tap("button", "Pokaż skróty");
  await s.check("skróty pokazane na życzenie", { end: true });
  await s.tap("button", "Zamknij");
  await s.check("powrót do edytora po zamknięciu ściągi");
});
await scene("ustawienia-sciaga", "#/ustawienia/pisanie", async (s) => {
  await s.check("Ustawienia → Pisanie: grupa „Pomoc”", { end: true });
  await s.tap("button", "Otwórz ściągę");
  await s.check("ściąga otwarta z Ustawień", { end: true });
  await s.tap("button", "Zamknij");
  await s.check("ustawienia po zamknięciu ściągi", { end: true });
});

// --- Skróty klawiszowe w Ustawieniach ---------------------------------------------------------------------------
// Profil telefonu podaje się za iPhone'a, więc skróty mają znaki klawiatury Apple (⌃⌥1), a klawisz Ctrl jest
// osobnym klawiszem obok ⌘.
await scene("ustawienia-skroty", "#/ustawienia/skroty", async (s) => {
  // Telefon nie ma klawiatury: lista czeka na autora, który ją podłączył.
  await s.check("skróty na telefonie: wyjaśnienie zamiast listy", { end: true });
  await s.tap("button", "Pokaż skróty");
  await s.check("lista skrótów", { end: true });
  await s.tap("button", /^Dziś: .* Zmień skrót$/);
  await s.check("nagrywanie skrótu");
  await s.page.keyboard.press("Control+Alt+2");
  await s.check("skrót zajęty: pytanie o przeniesienie");
  await s.tap("button", "Przenieś tutaj");
  await s.check("skrót przeniesiony, drugie polecenie bez skrótu");
  await s.tap("button", /^Dziś: .* Zmień skrót$/);
  await s.page.keyboard.press("Enter");
  await s.check("skrót odrzucony: najdłuższe wyjaśnienie");
  await s.tap("button", "Anuluj");
  await s.fill("textbox", "Szukaj skrótu", "nie ma takiego polecenia nigdzie na liście");
  await s.check("szukanie bez wyników");
  await s.fill("textbox", "Szukaj skrótu", "");
  await s.tap("radio", /^Zmienione/);
  await s.check("tylko zmienione");
  await s.tap("button", "Przywróć domyślne");
  await s.check("komunikat po przywróceniu z „Cofnij”");
});

// --- Formatowanie, pliki, składanie, oryginał -------------------------------------------------------------------
/** Plik tekstowy do okna wgrywania. */
const textFile = (name, body) => ({ name, mimeType: name.endsWith(".txt") ? "text/plain" : "text/markdown", buffer: Buffer.from(body, "utf8") });

await scene("tekst-formatowanie", "#/w/latarnik", async (s) => {
  await s.tap("button", "Formatowanie");
  await s.check("pasek formatowania pod narzędziami");
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+a");
  await s.check("zaznaczony cały tekst: stopka liczy zaznaczenie");
  await s.tap("button", "Kursywa");
  await s.check("zaznaczenie w kursywie");
  // Telefon nie ma klawisza ⌘, więc wersję zapisuje się z menu tekstu.
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Zapisz wersję/);
  await s.check("komunikat o zapisanej wersji");
  await s.tap("button", "Nazwij wersję");
  await s.check("okno nazwy wersji");
  await s.page.locator("#version-name").fill(LONG_TITLE);
  await s.check("długa nazwa wersji");
});
await scene("tekst-znajdz-i-zamien", "#/w/latarnik", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu", { end: true });
  await s.tap("menuitem", /Znajdź i zamień/);
  await s.check("pasek znajdź i zamień");
  await s.type("latarni");
  await s.check("szukane słowo z trafieniami");
  // Panel narzędzia zakrywa na telefonie cały ekran, razem z paskiem szukania.
  await s.tap("button", "Słownik");
  await s.check("narzędzie otwarte przy pasku szukania");
});
await scene("tekst-styl", "#/w/latarnik", async (s) => {
  await s.tap("button", "Styl");
  await s.check("panel stylu: zdania", { end: true });
  await s.tap("radio", "do 60 słów");
  await s.check("powtórzenia w odstępie do 60 słów", { end: true });
  await s.page.locator('aside[aria-label="Styl"] section[aria-label="Powtórzenia w pobliżu"] li button').first().tap();
  await settle(s.page, 400);
  await s.check("powtórzenie wyróżnione w tekście");
  await s.tap("button", "Styl");
  await s.check("po powrocie: lista pamięta miejsce");
  await s.page.locator('aside[aria-label="Styl"] section[aria-label="Najczęstsze słowa"] li button').first().tap();
  await settle(s.page, 400);
  await s.check("najczęstsze słowo wyróżnione w tekście");
});
await scene("tekst-dyktuj", "#/w/latarnik", async (s) => {
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu z dyktowaniem", { end: true });
  await s.tap("menuitem", /Dyktuj do tekstu/);
  await s.check("okno dyktowania");
  await s.tap("button", "Nagraj");
  await s.wait(1600);
  await s.check("trwa nagrywanie");
  await s.tap("button", /Zakończ nagranie/);
  await s.wait(800);
  await s.check("nagranie gotowe", { end: true });
  await s.tap("button", "Przepisz i wstaw w tekst");
  await s.check("tekst czeka na przepisanie");
  await s.wait(3600);
  await s.check("przepisana treść w tekście", { end: true });
}, { permissions: ["microphone"] });
// Autor wyszedł z tekstu, zanim przyszła przepisana treść: nagranie zostaje w Zebranych i pamięta swój tekst.
await scene("zebrane-podyktowane", "#/w/latarnik", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Dyktuj do tekstu/);
  await s.tap("button", "Nagraj");
  await s.wait(1200);
  await s.tap("button", /Zakończ nagranie/);
  await s.wait(800);
  await s.tap("button", "Przepisz i wstaw w tekst");
  await s.go("#/zebrane");
  await s.check("nagranie czeka w Zebranych");
  await s.wait(3600);
  await s.check("karta mówi, do którego tekstu dyktowano", { end: true });
  await s.tap("button", "Dopisz do tekstu");
  await s.check("tekst, do którego dyktowano, stoi pierwszy", { end: true });
}, { permissions: ["microphone"] });
await scene("tekst-pobierz", "#/w/pod1", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Pobierz jako plik/);
  await s.check("wpis dziennika jako plik", { end: true });
});
await scene("tekst-zrodlo", "#/w/pod1", async (s) => {
  await s.tap("button", "Źródło");
  await s.wait(900);
  await s.check("kartka obok tekstu", { end: true });
  // Wersja pokazowa trzyma kartkę u siebie, więc błąd wczytania jest tu wywołany sztucznie.
  await s.page.evaluate(() => document.querySelector('aside[aria-label="Źródło"] img')?.dispatchEvent(new Event("error")));
  await s.check("kartka, której nie udało się wczytać");
  await s.tap("button", "Następne miejsce do sprawdzenia");
  await s.check("po skoku do miejsca do sprawdzenia");
});
await scene("zloz-ksiazke", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu książki", { end: true });
  await s.tap("menuitem", /Złóż książkę/);
  await s.check("okno składania książki", { end: true });
  await s.tap("button", /^Rozdziały w pliku/);
  await s.check("lista rozdziałów", { end: true });
  await s.tap("checkbox", "Szuflada");
  await s.tap("checkbox", "Część druga: Za torami");
  await s.check("rozdział i cała część poza plikiem", { end: true });
  await s.tap("button", "Żadne");
  await s.check("nic nie zaznaczone: komunikat zamiast pobierania", { end: true });
  await s.tap("checkbox", /^Gotowe/);
  await s.check("tylko rozdziały gotowe", { end: true });
  await s.tap("switch", "Numery stron");
  await s.check("bez numerów stron", { end: true });
});

// --- Uwagi, przypisy, odnośniki, obrazy ---------------------------------------------------------------------------
await scene("tekst-uwagi", "#/w/kartograf", async (s) => {
  await s.check("uwaga w zdaniu i uwaga osobnym akapitem", { end: true });
  await s.tap("button", "Uwagi");
  await s.check("lista uwag", { end: true });
  await s.tap("button", /^Tu brakuje sceny/);
  await s.check("po skoku do uwagi: panel ustąpił tekstowi");
  // Na początek tekstu: na jego końcu stoją treści przypisów, a uwaga ma stanąć w zwykłym zdaniu.
  await s.page.keyboard.press("Control+Home");
  await s.tap("button", "Formatowanie");
  await s.tap("button", "Uwaga na marginesie");
  await s.type(`${LONG_WORD} ${"sprawdzić, czy kapitan wraca tym samym statkiem ".repeat(3)}`);
  await s.check("długa uwaga wpisana z paska", { end: true });
  await s.tap("button", "Uwagi");
  await s.check("lista z długą uwagą", { end: true });
  await s.tap("button", "Zamknij panel");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Pobierz jako plik/);
  await s.check("okno pobierania mówi, ile uwag zostaje w edytorze", { end: true });
});
await scene("tekst-przypisy", "#/w/kartograf", async (s) => {
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.check("odsyłacze i treści przypisów na końcu tekstu", { end: true });
  // Pomyłki z napisami: odsyłacz bez treści, treść bez odsyłacza (z długim słowem) i druga treść tej samej etykiety.
  await s.page.keyboard.press("Control+Home");
  await s.type("Zobacz też[^brak]. ");
  await s.check("odsyłacz bez treści przypisu");
  await s.page.keyboard.press("Control+End");
  await s.type(`\n\n[^sierota]: ${LONG_WORD} i jeszcze kilka słów, żeby treść zawinęła się do następnego wiersza.\n\n[^mapy]: Druga treść tej samej etykiety.`);
  await s.check("treść bez odsyłacza i powtórzona etykieta", { end: true });
  // Z paska: odsyłacz w zdaniu, kursor w nowej treści na końcu; drugie naciśnięcie wraca za odsyłacz.
  await s.page.keyboard.press("Control+Home");
  await s.tap("button", "Formatowanie");
  await s.tap("button", "Przypis");
  await s.type("Nowy przypis wstawiony z paska.");
  await s.check("przypis wstawiony z paska", { end: true });
  await s.tap("button", "Przypis");
  await s.check("drugie naciśnięcie wraca za odsyłacz");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Pobierz jako plik/);
  await s.check("okno pobierania mówi o przypisach do sprawdzenia", { end: true });
});
await scene("ksiazka-calosc-przypisy", "#/w/kp1", async (s) => {
  // Przypisy dopisane w tej scenie: tekstów książki pokazowej pilnują testy, więc same ich nie mają.
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+Home");
  await s.tap("button", "Formatowanie");
  await s.tap("button", "Przypis");
  await s.type(`Pierwszy przypis rozdziału, z ${LONG_WORD} i dłuższym zdaniem, żeby zawinął się na wąskim ekranie.`);
  await s.page.keyboard.press("Control+Home");
  await s.page.keyboard.press("ArrowDown");
  await s.tap("button", "Przypis");
  await s.type("Drugi przypis.");
  await s.page.keyboard.press("Control+s");
  await s.wait(400);
  await s.go(book);
  await s.tap("radio", "Całość");
  await s.page.locator(".reading .footnotes").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await s.check("przypisy na końcu rozdziału w „Całości”");
  await s.page.locator(".reading button.fn-ref").first().tap();
  await s.check("po przejściu z odsyłacza do przypisu", { wait: 900 });
  await s.page.locator(".reading button.fn-back").first().tap();
  await s.check("po powrocie do odsyłacza", { wait: 900 });
});
await scene("tekst-odnosniki", "#/w/kartograf", async (s) => {
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.check("odnośnik do tekstu w treści przypisu, z przyciskiem przejścia", { end: true });
  // Odnośnik donikąd, z długim słowem w tekście odnośnika: napis mówi, że nie ma takiego tekstu.
  await s.page.keyboard.press("Control+Home");
  await s.type(`Por. [${LONG_WORD}](skryba:tekst/nie-ma) i dalej. `);
  await s.check("odnośnik do tekstu, którego nie ma");
  await s.page.keyboard.press("Alt+Enter");
  await s.check("Alt+Enter poza odnośnikiem niczego nie otwiera");
  await s.tap("button", "Formatowanie");
  await s.tap("button", "Odnośnik do tekstu");
  await s.check("okno wyboru tekstu: ostatnio zmieniane", { end: true });
  await s.type("zasady");
  await s.check("okno wyboru tekstu: szukanie po tytule");
  await s.type(" qqq");
  await s.check("okno wyboru tekstu: żaden tytuł nie pasuje");
  for (let index = 0; index < 4; index++) await s.page.keyboard.press("Backspace");
  await s.tap("option", /Zasady świata/);
  await s.check("odnośnik wstawiony z okna wyboru");
  // Przycisk za odnośnikiem otwiera tekst jednym dotknięciem; tam „Szczegóły tekstu” mówią, kto tu prowadzi.
  await s.page.locator(".cm-link-open").first().tap();
  await s.check("po przejściu odnośnikiem", { wait: 700 });
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Szczegóły tekstu/);
  await s.check("szczegóły tekstu z odnośnikami do niego", { end: true });
});
/** Znacznik obrazu, którego pliku nie ma: wersja pokazowa nie umie go podać, więc edytor mówi, że się nie wczytał. */
const LOST_IMAGE = (description) => `![${description}](skryba:obraz/${"0".repeat(64)})`;
/**
 * Obraz wstawiony przed chwilą, jeszcze bez opisu. Szuka go po napisie pod nim, a nie po liczbie obrazów:
 * edytor trzyma w dokumencie tylko to, co widać, więc obraz ze środka długiego tekstu znika z niego po przewinięciu.
 */
const newImage = (s) => s.page.locator(".cm-image", { hasText: "Bez opisu" }).locator("img").first().waitFor({ timeout: 20000 });
/**
 * Klika myszą wiersz tuż pod pierwszym obrazem, przy jego dolnej krawędzi, i mówi, czy kursor stanął w tym
 * wierszu. Przy dotknięciu kursor stawia sama przeglądarka, ale przy myszy (komputer, iPad z gładzikiem) edytor
 * liczy miejsce z własnej mapy wysokości, nie z ekranu: gdy blok obrazu jest dla niego niższy, niż go widać
 * (margines bloku), kursor ląduje w wierszu poniżej. Obraz jest przy tym na ekranie, bo tego, czego edytor
 * nie rysuje, nie mierzy, i różnicy wtedy nie ma.
 */
async function clickBelowImage(s) {
  // Edytor trzyma w dokumencie tylko okolice ekranu, a po zrzucie końca strony ekran jest na końcu tekstu:
  // obraz wraca do dokumentu chwilę po przewinięciu na początek, a wiersz pod nim czasem dopiero wtedy, gdy
  // to obraz stanie u góry ekranu (do tej chwili jest tam pusta przerwa edytora).
  const drawn = () => s.page.waitForFunction(() => document.querySelector(".cm-content > .cm-image")?.nextElementSibling?.classList.contains("cm-line") === true, null, { timeout: 10000 });
  await s.page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0;
  });
  await s.page.locator(".cm-content > .cm-image").first().waitFor({ state: "attached", timeout: 10000 });
  await s.page.evaluate(() => document.querySelector(".cm-content > .cm-image")?.scrollIntoView({ block: "start" }));
  await settle(s.page, 400);
  await drawn();
  const at = await s.page.evaluate(() => {
    const line = document.querySelector(".cm-content > .cm-image")?.nextElementSibling;
    if (!line) return null;
    const rect = line.getBoundingClientRect();
    const point = { x: rect.left + 20, y: rect.bottom - 3 };
    const top = document.elementFromPoint(point.x, point.y);
    return { ...point, free: top === line || line.contains(top) };
  });
  if (!at?.free) throw new Error("wiersz pod obrazem jest zasłonięty albo poza ekranem: nie ma jak w niego kliknąć");
  await s.page.mouse.click(at.x, at.y);
  await settle(s.page, 300);
  return s.page.evaluate(() => {
    const line = document.querySelector(".cm-content > .cm-image")?.nextElementSibling;
    let node = getSelection()?.anchorNode ?? null;
    while (node && !(node instanceof HTMLElement && node.classList.contains("cm-line"))) node = node.parentNode;
    return { same: node !== null && node === line, got: node ? node.textContent || "(pusty wiersz)" : "(poza tekstem)" };
  });
}
await scene("tekst-obrazy", "#/w/kartograf", async (s) => {
  await s.page.locator(".cm-image img").first().waitFor({ timeout: 10000 });
  await s.check("obraz pod swoim wierszem", { end: true });
  // Wiersz pod obrazem: kliknięty przy dolnej krawędzi dostaje kursor, a nie wiersz pod nim.
  const clicked = await clickBelowImage(s);
  if (!clicked.same) throw new Error(`klik w wiersz pod obrazem postawił kursor gdzie indziej: „${clicked.got.slice(0, 60)}”`);
  // Kursor w adresie odsłania skrót pliku: sześćdziesiąt cztery znaki bez odstępu łamią się w polu tekstu.
  await s.page.locator(".cm-link-id").first().tap();
  await s.page.keyboard.press("ArrowLeft");
  await s.check("skrót pliku odsłonięty pod kursorem");
  await s.tap("button", "Więcej działań");
  await s.check("menu tekstu: obraz z pliku i zdjęcie z aparatu", { end: true });
  await s.page.keyboard.press("Escape");
  await s.tap("button", "Formatowanie");
  await s.check("pasek formatowania z przyciskiem obrazu");
  // Wybór pliku jest poza stroną, więc plik trafia prosto do pola, które przycisk otwiera.
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  await s.page.locator('input[data-testid="image-file"]').setInputFiles([{ name: "szkic.png", mimeType: "image/png", buffer: await sheetPhoto("Szkic wyspy z notatnika kartografa") }]);
  await newImage(s);
  await s.check("obraz wstawiony z pliku, jeszcze bez opisu", { end: true });
  await s.type(`${LONG_WORD} i dłuższy opis szkicu, żeby zawinął się w wąskim polu tekstu`);
  await s.check("długi opis obrazu", { end: true });
  await s.page.keyboard.press("Control+End");
  await s.type(`${LOST_IMAGE("Zdjęcie, którego plik zaginął")}`);
  await s.page.locator('.cm-image[data-state="failed"]').waitFor({ timeout: 10000 });
  await s.check("obraz, którego nie udało się wczytać", { end: true });
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Pobierz jako plik/);
  await s.page.locator('[data-testid="compile-images"]').waitFor({ timeout: 20000 });
  await s.check("okno pobierania mówi przed pobraniem o obrazie, którego nie wczytało", { end: true });
});
await scene("tekst-obraz-przygotowanie", "#/w/latarnik", async (s) => {
  // Duże zdjęcie na wolnym telefonie: zanim stanie w tekście, autor widzi, że coś się dzieje.
  const big = await sheetPhoto("Duża kartka", 3000, 4000);
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+End");
  const cdp = await s.page.context().newCDPSession(s.page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
  await s.page.locator('input[data-testid="image-file"]').setInputFiles([{ name: "kartka.png", mimeType: "image/png", buffer: big }]);
  await s.page.locator('[data-testid="image-busy"]').waitFor({ timeout: 30000 });
  await s.check("napis o przygotowywaniu obrazu", { wait: 0 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await newImage(s);
  await s.page.locator('[data-testid="image-busy"]').waitFor({ state: "detached", timeout: 20000 });
  await s.check("duże zdjęcie zmniejszone i wstawione", { end: true });
});
await scene("dziennik-ilustracje", `#/z/${encodeURIComponent("Podróże")}`, async (s) => {
  await s.page.locator("main [data-thumb] img").first().waitFor({ timeout: 10000 });
  await s.check("ilustracja przy wpisie z obrazem", { end: true });
  await s.tap("radio", "Kalendarz");
  // Wpis z obrazem jest sprzed dwóch dni; na początku miesiąca to jeszcze poprzedni miesiąc.
  const then = await s.page.evaluate(() => {
    const date = new Date();
    const month = date.getMonth();
    date.setDate(date.getDate() - 2);
    return { day: date.getDate(), year: date.getFullYear(), earlier: date.getMonth() !== month };
  });
  if (then.earlier) await s.tap("button", "Poprzedni miesiąc");
  // Nazwa przycisku dnia to „22 grudnia 2026, 1 wpis”: sama data, bez dnia tygodnia.
  await s.tap("button", new RegExp(`^${then.day} \\S+ ${then.year}`));
  await s.page.locator("main [data-thumb] img").first().waitFor({ timeout: 10000 });
  await s.check("kalendarz: wpis dnia z ilustracją", { end: true });
  // Wpis, którego pierwszy obraz się nie wczytuje: lista mówi o tym znakiem zamiast pustego miejsca.
  await s.go("#/w/pod2");
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+Home");
  await s.type(`${LOST_IMAGE(`${LONG_WORD} na zdjęciu z przedziału`)}\n\n`);
  await s.page.locator('.cm-image[data-state="failed"]').waitFor({ timeout: 10000 });
  await s.check("wpis z obrazem, którego nie udało się wczytać");
  await s.page.keyboard.press("Control+s");
  await s.wait(400);
  await s.go(`#/z/${encodeURIComponent("Podróże")}`);
  // Dziennik pamięta kalendarz z dniem wybranym wyżej, a ten wpis ma inną datę: widać go na osi czasu.
  await s.tap("radio", "Oś czasu");
  await s.page.locator('main [data-thumb="failed"]').waitFor({ timeout: 10000 });
  await s.check("lista z ilustracją, której nie udało się wczytać", { end: true });
});
await scene("ksiazka-calosc-obrazy", "#/w/kp1", async (s) => {
  // Obrazy dopisane w tej scenie: tekstów książki pokazowej pilnują testy, więc same ich nie mają.
  await s.page.locator(".cm-content").tap();
  await s.page.keyboard.press("Control+Home");
  await s.page.locator('input[data-testid="image-file"]').setInputFiles([{ name: "kantor.png", mimeType: "image/png", buffer: await sheetPhoto("Kantor o świcie, zanim otworzą okienko") }]);
  await newImage(s);
  await s.type(`${LONG_WORD}: kantor o świcie, zanim otworzą okienko`);
  await s.page.keyboard.press("Control+End");
  await s.type(`\n\n${LOST_IMAGE(`Tablica kursów, ${LONG_WORD}`)}`);
  await s.page.keyboard.press("Control+s");
  await s.wait(400);
  await s.go(book);
  await s.tap("radio", "Całość");
  await s.page.locator(".reading figure.text-image img").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await s.check("obraz w „Całości”");
  await s.page.locator('.reading figure.text-image[data-state="failed"]').first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await s.check("obraz, którego nie udało się wczytać, w „Całości”");
  await s.page.evaluate(() => scrollTo(0, 0));
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Złóż książkę/);
  await s.page.locator('[data-testid="compile-images"]').waitFor({ timeout: 20000 });
  await s.check("okno składania mówi przed pobraniem o obrazie, którego nie wczytało", { end: true });
});
await scene("ustawienia-obrazy", "#/ustawienia/o-projekcie", async (s) => {
  await s.page.getByText("Obrazy w tekście", { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await s.check("prywatność: obrazy w tekście");
  await s.go("#/ustawienia/biblioteka");
  await s.page.getByText("Pobierz bibliotekę", { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await s.check("kopia biblioteki mówi, że obrazy zostają na serwerze");
  await s.tap("button", "Pobierz");
  await s.page.locator("[data-notice]").waitFor({ timeout: 10000 });
  await s.check("komunikat po pobraniu kopii liczy obrazy");
});
await scene("zloz-dziennik", `#/z/${encodeURIComponent("Podróże")}`, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu dziennika", { end: true });
  await s.tap("menuitem", /Złóż dziennik/);
  await s.check("okno składania dziennika", { end: true });
  await s.tap("combobox", "Podział");
  await s.check("lista podziału");
  await s.tap("option", "Miesiące jako części");
  await s.check("miesiące jako części", { end: true });
  await s.tap("button", /^Wpisy w pliku/);
  await s.check("lista wpisów z miesiącami", { end: true });
  await s.tap("checkbox", /./, 1);
  await s.check("wpis poza plikiem", { end: true });
});
await scene("zloz-teczke", folder, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu teczki", { end: true });
  await s.tap("menuitem", /Złóż teczkę/);
  await s.check("okno składania teczki", { end: true });
  await s.tap("combobox", "Kolejność tekstów");
  await s.check("lista kolejności");
  await s.page.keyboard.press("Escape");
  await s.tap("combobox", "Nagłówki tekstów");
  await s.check("lista nagłówków");
  await s.page.keyboard.press("Escape");
  await s.tap("button", /^Teksty w pliku/);
  await s.check("lista tekstów", { end: true });
});
await scene("wgraj-pliki", "#/ustawienia/biblioteka", async (s) => {
  await s.check("kopia i wgrywanie w ustawieniach", { end: true });
  await s.tap("button", "Wgraj pliki");
  await s.check("puste okno wgrywania");
  const files = [
    textFile("2024-03-05 Wiosna.md", "Pierwszy dzień wiosny.\n"),
    textFile(`${LONG_WORD}.md`, `# ${LONG_TITLE}\n\nTreść pod długim tytułem.\n`),
    textFile("Notatka.txt", "Zwykła notatka z dysku.\n"),
    textFile("pusty.md", ""),
    { name: "okładka.png", mimeType: "image/png", buffer: Buffer.from("nie tekst") },
  ];
  await s.page.locator('[data-testid="import-files"]').setInputFiles(files);
  await s.page.waitForSelector('[data-testid="import-summary"]', { timeout: 15000 });
  await s.check("lista plików", { end: true });
  await s.tap("combobox", "Dokąd wgrać pliki");
  await s.check("lista: dokąd wgrać");
  await s.tap("option", /Nowy zbiór/);
  await s.fill("textbox", "Nazwa nowego zbioru", LONG_TITLE);
  await s.check("nowy zbiór z długą nazwą", { end: true });
  await s.tap("button", /^Wgraj \d+ plik/);
  await s.page.waitForSelector('[data-testid="import-result"]', { timeout: 20000 });
  await s.check("wynik wgrywania", { end: true });
  await s.tap("button", "Zamknij", 0);
  // Te same pliki drugi raz: lista pominiętych, z których każdy można wgrać mimo to.
  await s.tap("button", "Wgraj pliki");
  await s.page.locator('[data-testid="import-files"]').setInputFiles(files);
  await s.page.waitForSelector('[data-testid="import-summary"]', { timeout: 15000 });
  await s.check("te same pliki: pominięte", { end: true });
  await s.page.getByRole("dialog").last().getByRole("checkbox").first().tap();
  await s.check("pominięty plik zaznaczony do wgrania", { end: true });
  await s.tap("combobox", "Dokąd wgrać pliki");
  await s.tap("option", /^Pomysły/);
  await s.check("pominięty plik ma dokąd wejść", { end: true });
});
await scene("wgraj-pliki-z-menu-zbioru", folder, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Wgraj pliki/);
  await s.page.locator('[data-testid="import-files"]').setInputFiles([textFile("Szkic.md", "Jedno zdanie szkicu.\n")]);
  await s.page.waitForSelector('[data-testid="import-summary"]', { timeout: 15000 });
  await s.check("plik do tej teczki", { end: true });
});

// --- Książka, dziennik, teczka ----------------------------------------------------------------------------------
await scene("ksiazka", book, async (s) => {
  await s.check("konspekt", { end: true });
  await s.tap("radio", "Fiszki");
  await s.check("fiszki", { end: true });
  await s.page.getByRole("button", { name: /^Przestaw rozdział/ }).first().focus();
  await s.page.keyboard.press("Space");
  // Podniesiona fiszka zaczyna słuchać strzałek dopiero po chwili.
  await settle(s.page, 250);
  await s.page.keyboard.press("ArrowDown");
  await settle(s.page, 300);
  await s.check("fiszka podniesiona klawiaturą");
  await s.page.keyboard.press("Space");
  await settle(s.page, 300);
  await s.check("fiszki po przestawieniu");
  await s.tap("radio", "Całość");
  await s.check("całość", { end: true });
  await s.tap("radio", /Konspekt|Lista/).catch(() => {});
  await s.tap("button", "Zmień nazwę części");
  await s.type(" i wszystko, co było przedtem, zanim ktokolwiek zdążył to zapisać");
  await s.check("zmiana nazwy części");
  await s.page.keyboard.press("Enter");
  await s.check("długa nazwa części");
  await s.tap("button", "Streszczenie rozdziału");
  await s.check("streszczenie w wierszu");
});
await scene("ksiazka-nowy-rozdzial", book, async (s) => {
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_TITLE);
  await s.check("długi tytuł nowego rozdziału", { end: true });
  await s.page.keyboard.press("Enter");
  await s.check("po dodaniu rozdziału", { end: true });
  await s.tap("radio", "Fiszki");
  await s.check("fiszki z długim tytułem rozdziału", { end: true });
});
// Karty postaci i miejsc: zakładka „Notatki”, licznik przy rozdziale, blok karty w szczegółach tekstu.
await scene("ksiazka-karty", book, async (s) => {
  await s.tap("button", /^W rozdziale „Kurs dnia”/);
  await s.check("konspekt: postaci i miejsca rozdziału");
  await s.page.keyboard.press("Escape");
  await s.tap("radio", "Fiszki");
  await s.tap("button", /^W rozdziale „Biedni budzą się od nowa”/);
  await s.check("fiszki: postaci i miejsca rozdziału");
  await s.page.keyboard.press("Escape");
  await s.tap("tab", /^Notatki/);
  await s.check("postaci, miejsca i pozostałe notatki", { end: true });
  await s.tap("button", "Rozdziały, w których pada „Lena”");
  await s.check("rozdziały, w których pada nazwa");
  await s.page.keyboard.press("Escape");
  await s.tap("button", "Działania: Lena");
  await s.check("działania karty");
  await s.page.keyboard.press("Escape");
  await s.tap("button", "Opis postaci");
  await s.page.keyboard.press("Control+End");
  await s.type(" Uważa, że każdy ma w pamięci taką samą dziurę jak ona, i dlatego nikogo o nic nie pyta.");
  await s.check("opis karty w polu");
  await s.page.keyboard.press("Enter");
  await s.tap("button", "Inne nazwy");
  await s.type(`Lenka, pani Lena, ${LONG_WORD}`);
  await s.check("inne nazwy w polu");
  await s.page.keyboard.press("Enter");
  await s.check("długie inne nazwy na karcie");
  await s.fill("textbox", "Nazwa nowej postaci", LONG_TITLE);
  await s.check("długa nazwa nowej postaci");
  await s.page.keyboard.press("Enter");
  await s.check("karta z długą nazwą", { end: true });
  // Słowo, które w rozdziałach stoi i na początku zdania, i małą literą w jego środku.
  await s.fill("textbox", "Nazwa nowego miejsca", "Wspomnienie");
  await s.page.keyboard.press("Enter");
  await s.page.getByRole("button", { name: "Licz także „wspomnienie” pisane małą literą" }).scrollIntoViewIfNeeded();
  await s.check("nazwa, która w rękopisie stoi też małą literą");
  await s.tap("button", "Licz także „wspomnienie” pisane małą literą");
  await s.page.getByRole("button", { name: "Rozdziały, w których pada „Wspomnienie”" }).scrollIntoViewIfNeeded();
  await s.check("po doliczeniu nazwy małą literą");
  await s.tap("button", "Rozdziały, w których pada „Wspomnienie”");
  await s.check("lista rozdziałów z liczbami");
  await s.page.keyboard.press("Escape");
  await s.tap("button", "Nowa postać");
  await s.check("pusta karta otwarta w edytorze");
});
await scene("ksiazka-bez-kart", "#/pisanie", async (s) => {
  await s.tap("button", "Nowa książka");
  await s.page.locator("#new-shelf-name").fill("Bez kart");
  await s.page.getByRole("button", { name: /Utwórz|Załóż|Dodaj/ }).last().tap();
  await settle(s.page, 800);
  await s.tap("tab", /^Notatki/);
  await s.check("książka bez kart i bez notatek", { end: true });
});
await scene("tekst-szczegoly-karta", "#/w/kp-witold", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.check("karta postaci", { end: true });
  await s.page.locator("#work-aliases").fill(Array.from({ length: 21 }, (_, index) => `Imię ${index + 1}`).join(", "));
  await s.check("za dużo innych nazw", { end: true });
  await s.page.locator("#work-aliases").fill("");
  await s.check("puste inne nazwy: podpowiedź", { end: true });
  await s.page.locator("#work-card").tap();
  await settle(s.page, 300);
  await s.check("rodzaj notatki: lista");
});
// Oś czasu fabuły: czwarty widok rękopisu. Przykładowa książka ma na osi sześć rozdziałów, jeden poza nią.
await scene("ksiazka-os-czasu", book, async (s) => {
  await s.tap("radio", "Oś czasu");
  await s.check("oś czasu", { end: true });
  await s.tap("button", "Działania na osi czasu: Człowiek bez wtorków");
  await s.check("działania rozdziału na osi");
  await s.page.keyboard.press("Escape");
  await s.tap("button", /^W rozdziale „Kurs dnia”/);
  await s.check("postaci i miejsca rozdziału na osi");
  await s.page.keyboard.press("Escape");
  await s.tap("button", "Kiedy dzieje się „Księga główna”");
  await s.type(`${"we wtorek, zaraz po zamknięciu kantoru, kiedy na ulicy nie było już nikogo, "}${"a potem jeszcze raz, ".repeat(12)}${LONG_WORD}`);
  await s.check("„kiedy” w polu");
  await s.page.keyboard.press("Enter");
  await s.page.getByRole("button", { name: "Kiedy dzieje się „Księga główna”" }).scrollIntoViewIfNeeded();
  await s.check("bardzo długie „kiedy” na osi");
  // Przestawianie klawiaturą: rozdział zaczyna słuchać strzałek chwilę po Spacji.
  await s.page.getByRole("button", { name: "Przestaw na osi czasu rozdział 2" }).focus();
  await s.page.keyboard.press("Space");
  await settle(s.page, 250);
  await s.page.keyboard.press("ArrowDown");
  await settle(s.page, 300);
  await s.page.keyboard.press("ArrowDown");
  await settle(s.page, 300);
  await s.check("rozdział podniesiony klawiaturą");
  await s.page.keyboard.press("Space");
  await settle(s.page, 300);
  await s.check("oś po przestawieniu: rozdział drugi dzieje się po trzecim");
  await s.tap("button", "Postaw na osi czasu: Kurs zamknięcia");
  await s.check("wszystkie rozdziały na osi", { end: true });
  await s.tap("button", "Działania na osi czasu: Szuflada");
  await s.tap("menuitem", "Zdejmij z osi czasu");
  await s.check("rozdział zdjęty z osi: komunikat z cofnięciem", { end: true });
});
// Przeciąganie palcem. Wiersz w ręku nie może sam wydłużać strony: przewijanie przy krawędzi nie miałoby wtedy
// końca i lista uciekałaby spod palca (konspekt tak robił, zanim dostał te same ustawienia co fiszki).
await scene("ksiazka-os-czasu-palcem", book, async (s) => {
  await s.tap("radio", "Oś czasu");
  const drag = await fingerToBottom(s.page, s.page.getByRole("button", { name: "Przestaw na osi czasu rozdział 2" }));
  await s.check("rozdział w palcach przy dolnej krawędzi");
  await drag.release();
  if (drag.held > drag.before + 2) throw new Error(`rozdział w palcach wydłużył stronę o ${drag.held - drag.before} px`);
  const order = await s.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Oś czasu"] ol > li a')].map((a) => a.textContent.trim()));
  if (order.at(-1) !== "Człowiek bez wtorków") throw new Error(`rozdział przeciągnięty do końca stoi na miejscu ${order.indexOf("Człowiek bez wtorków") + 1} z ${order.length}`);
  await s.check("oś po przeciągnięciu palcem: rozdział drugi dzieje się na końcu");
});
await scene("ksiazka-konspekt-palcem", book, async (s) => {
  const drag = await fingerToBottom(s.page, s.page.getByRole("button", { name: "Przestaw rozdział 1" }));
  await s.check("rozdział konspektu w palcach przy dolnej krawędzi");
  await drag.release();
  if (drag.held > drag.before + 2) throw new Error(`rozdział w palcach wydłużył stronę o ${drag.held - drag.before} px`);
  const order = await s.page.evaluate(() => [...document.querySelectorAll("main ol > li a")].map((a) => a.textContent.trim()));
  if (order.at(-1) !== "Kurs dnia") throw new Error(`rozdział przeciągnięty do końca stoi na miejscu ${order.indexOf("Kurs dnia") + 1} z ${order.length}`);
  await s.check("konspekt po przeciągnięciu palcem: rozdział pierwszy na końcu");
});
await scene("ksiazka-os-czasu-dlugi-tytul", book, async (s) => {
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_TITLE);
  await s.page.keyboard.press("Enter");
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_WORD);
  await s.page.keyboard.press("Enter");
  await s.tap("radio", "Oś czasu");
  await s.check("długie tytuły poza osią", { end: true });
  await s.tap("button", "Postaw wszystkie");
  await s.check("długie tytuły na osi", { end: true });
});
await scene("ksiazka-os-czasu-pusta", "#/pisanie", async (s) => {
  await s.tap("button", "Nowa książka");
  await s.page.locator("#new-shelf-name").fill("Bez osi");
  await s.page.getByRole("button", { name: /Utwórz|Załóż|Dodaj/ }).last().tap();
  await settle(s.page, 800);
  await s.tap("radio", "Oś czasu");
  await s.check("książka bez rozdziałów");
  await s.tap("radio", "Konspekt");
  for (const title of ["Pierwszy", "Drugi", "Trzeci"]) {
    await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(title);
    await s.page.keyboard.press("Enter");
  }
  await s.tap("radio", "Oś czasu");
  await s.check("pusta oś: wyjaśnienie i rozdziały poza osią", { end: true });
  await s.tap("button", "Postaw wszystkie rozdziały");
  await s.check("oś ustawiona jak książka", { end: true });
});
await scene("ksiazka-migawki", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.check("menu książki");
  await s.tap("menuitem", "Migawki książki");
  await s.check("lista migawek", { end: true });
  await s.fill("textbox", "Nowa migawka", LONG_TITLE);
  await s.check("długa nazwa w polu");
  await s.tap("button", "Zrób migawkę");
  await s.check("lista z długą nazwą", { end: true });
  await s.tap("button", /^Działania: migawka wysłane/);
  await s.check("działania migawki");
  await s.tap("menuitem", "Zmień nazwę");
  await s.check("zmiana nazwy");
  await s.tap("button", "Anuluj");
  await s.tap("button", /^Działania: migawka Opowieść/);
  await s.tap("menuitem", "Usuń z listy");
  await s.check("komunikat po zdjęciu z listy");
});
await scene("ksiazka-migawka-otwarta", book, async (s) => {
  // Rozdział o długim tytule powstaje po migawce z wersji pokazowej, więc stoi w niej wśród nowych.
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_TITLE);
  await s.page.keyboard.press("Enter");
  await settle(s.page, 400);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Migawki książki");
  await s.tap("button", /^wysłane pierwszym czytelnikom/);
  await s.wait(600);
  await s.check("czytanie", { end: true });
  await s.tap("radio", "Co się zmieniło");
  await s.check("zmiany z długim tytułem rozdziału", { end: true });
  await s.tap("button", /^Porównaj/);
  await s.wait(700);
  await s.check("porównanie rozdziału", { end: true });
  await s.tap("button", "Wróć do migawki");
  await s.tap("button", "Złóż");
  await s.wait(700);
  await s.check("składanie migawki", { end: true });
  // Okno składania leży na wierzchu i tylko jego przycisk jest wtedy dostępny.
  await s.tap("button", "Zamknij");
  await s.tap("button", "Migawki");
  await s.fill("textbox", "Nowa migawka", "z długim rozdziałem");
  await s.tap("button", "Zrób migawkę");
  await s.tap("button", /^z długim rozdziałem/);
  await s.wait(600);
  await s.check("czytanie: długi tytuł rozdziału na końcu", { end: true });
});
/** Przycisk formularza w oknie „Znajdź i zamień”; „Szukaj” jest też w pasku aplikacji. */
const findInBook = async (s) => {
  await s.page.locator("form:has(#replace-find)").getByRole("button", { name: "Szukaj", exact: true }).tap({ timeout: 4000 });
  await settle(s.page, 400);
};
await scene("ksiazka-zamiana", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Znajdź i zamień w książce");
  await s.check("puste okno", { end: true });
  await s.fill("textbox", "Znajdź", "wspomnienie");
  await s.fill("textbox", "Zamień na", "zeznanie");
  await findInBook(s);
  await s.check("formy z propozycjami", { end: true });
  await s.tap("button", "Pokaż miejsca");
  await s.check("miejsca w zdaniach", { end: true });
  await s.page.getByRole("checkbox").nth(2).tap();
  await s.check("miejsce odznaczone");
  // Okno zamknięte w połowie wraca na tę samą listę miejsc, z tym samym zaznaczeniem.
  await s.tap("button", "Zamknij");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Znajdź i zamień w książce");
  await s.check("okno otwarte ponownie: miejsca, jak były");
  await s.tap("button", /^Zamień \d/);
  await s.wait(600);
  await s.check("wynik i komunikat z cofnięciem");
  await s.tap("button", "Cofnij");
  await s.wait(600);
  await s.check("po cofnięciu");
});
await scene("ksiazka-zamiana-dlugi-tytul", book, async (s) => {
  // Rozdział o długim tytule z treścią, w której pada szukane słowo: stoi w podglądzie jako nagłówek grupy miejsc.
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_TITLE);
  await s.page.keyboard.press("Enter");
  await settle(s.page, 400);
  await s.page.getByRole("link", { name: new RegExp(LONG_TITLE.slice(0, 30)) }).first().tap();
  await s.page.waitForSelector(".cm-content");
  await s.page.locator(".cm-content").tap();
  await s.type("Latarnik liczył stopnie co wieczór. Lena widziała latarnika z okna kantoru i nie mówiła o tym nikomu, bo latarnikowi nie wolno było przeszkadzać.");
  await s.wait(1500);
  await s.go(book);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Znajdź i zamień w książce");
  await s.fill("textbox", "Znajdź", "Kornelia");
  await findInBook(s);
  await s.check("słowa nie ma w książce", { end: true });
  await s.fill("textbox", "Znajdź", "latarnik");
  await s.fill("textbox", "Zamień na", "bosman");
  await s.page.getByRole("switch").nth(1).tap();
  await s.page.getByRole("switch").nth(2).tap();
  await findInBook(s);
  await s.check("formy bez propozycji", { end: true });
  await s.tap("button", "Pokaż miejsca");
  await s.check("miejsca: długi tytuł rozdziału");
  await s.page.locator("#replace-meta").tap();
  await s.check("tytuły i streszczenia zaznaczone", { end: true });
  await s.tap("button", /^Zamień \d/);
  await s.wait(600);
  await s.check("wynik");
  await s.tap("button", "Nowa zamiana");
  await s.check("ostatnia zamiana nad formularzem");
  await s.fill("textbox", "Znajdź", "Lena");
  await s.fill("textbox", "Zamień na", "Lena");
  await findInBook(s);
  await s.tap("button", "Pokaż miejsca");
  await s.check("nic do zmiany");
});
await scene("dziennik", "#/dziennik", async (s) => {
  await s.check("oś czasu", { end: true });
  await s.tap("radio", "Kalendarz");
  await s.page.evaluate(() => document.querySelector("h2[aria-live]")?.scrollIntoView({ block: "center" }));
  await s.check("kalendarz: nagłówek miesiąca");
  await s.tap("combobox", "Rok");
  await s.check("kalendarz: lista lat");
  await s.page.keyboard.press("Escape");
  await s.tap("radio", /Oś czasu|Lista/).catch(() => {});
  await s.tap("button", "Zaznacz");
  const boxes = s.page.getByRole("checkbox");
  await boxes.nth(1).tap();
  await boxes.nth(2).tap();
  await s.check("zaznaczone dwa wpisy", { end: true });
  await s.page.getByRole("searchbox").first().fill("rzeka");
  await s.check("filtr z wynikiem");
  await s.page.getByRole("searchbox").first().fill("qqqqqq");
  await s.check("filtr bez wyniku");
});
// Miejsca wpisów: podpowiedzi w szczegółach tekstu, lista miejsc dziennika i lista zawężona do jednego z nich.
await scene("dziennik-miejsca", "#/w/pod4", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.check("szczegóły: pole miejsca z menu", { end: true });
  await s.tap("button", "Miejsca używane w bibliotece");
  await s.check("szczegóły: menu używanych miejsc");
  await s.page.keyboard.press("Escape");
  await s.page.locator("#work-place").fill(LONG_PLACE);
  await s.check("szczegóły: długa nazwa miejsca", { end: true });
  await s.tap("button", "Zapisz");
  // Długa nazwa w menu innego wpisu: pozycja skraca się, zamiast rozpychać menu poza ekran.
  await s.go("#/w/pod3");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.page.locator("#work-place").fill("schronisko");
  await s.tap("button", "Miejsca używane w bibliotece");
  await s.check("szczegóły: długa nazwa w menu miejsc");
  await s.page.keyboard.press("Escape");
  await s.page.keyboard.press("Escape");
  await s.go(`#/z/${encodeURIComponent("Podróże")}`);
  await s.tap("button", "Miejsca");
  await s.check("lista miejsc z długą nazwą", { end: true });
  await s.tap("link", /^Hel, stary port/);
  await s.check("wpisy z jednego miejsca", { end: true });
  await s.go(`#/dziennik?miejsce=${encodeURIComponent(LONG_PLACE)}`);
  await s.check("miejsce o długiej nazwie");
  await s.page.getByRole("searchbox").first().fill("qqqqqq");
  await s.check("miejsce i filtr bez wyniku");
  await s.go(`#/dziennik?miejsce=${encodeURIComponent("Reda")}`);
  await s.check("miejsce bez wpisów");
});
// Losowy wpis: przycisk w wierszu narzędzi otwiera wpis z treścią (za każdym razem inny, więc i zrzut bywa inny).
await scene("dziennik-losowy", journal, async (s) => {
  await s.tap("button", "Losowy wpis");
  await s.check("wylosowany wpis");
});
// Przegląd miesiąca i roku: liczby, wykresy, wpisy dzień po dniu, przejście do składania i okres bez wpisów.
await scene("dziennik-przeglad", "#/dziennik", async (s) => {
  await s.tap("link", /^Przegląd miesiąca: /);
  await s.check("miesiąc", { end: true });
  await s.tap("radio", "Rok");
  await s.check("rok", { end: true });
  await s.page.getByRole("table").scrollIntoViewIfNeeded();
  await s.check("rok: tabela miesięcy");
  await s.tap("button", "Złóż ten okres do pliku");
  await s.check("składanie okresu z przeglądu", { end: true });
  await s.page.keyboard.press("Escape");
  await s.go(`#/z/${encodeURIComponent("Podróże")}/przeglad/1999-02`);
  await s.check("okres bez wpisów");
  await s.go(`#/z/${encodeURIComponent("Podróże")}`);
  await s.tap("radio", "Kalendarz");
  await s.check("kalendarz: wejścia do przeglądu", { end: true });
});
// Szablony wpisu: strzałka przy „Nowy wpis”, okno szablonów, formularz z długą nazwą, pytanie przed porzuceniem
// zmian, wpis zaczęty z szablonu i komunikat o wpisie zostawionym bez zmian.
await scene("dziennik-szablony", `#/z/${encodeURIComponent("Poranne strony")}`, async (s) => {
  await s.check("nagłówek ze strzałką szablonów");
  await s.tap("button", "Wpis z szablonu: Poranne strony");
  await s.check("menu szablonów");
  await s.tap("menuitem", "Szablony wpisu");
  await s.check("okno szablonów", { end: true });
  await s.tap("button", "Nowy szablon");
  await s.page.locator("#template-name").fill(LONG_TEMPLATE);
  await s.page.locator("#template-text").fill("## Skąd wracam\n\n\n## Co widziałem po drodze\n\n");
  await s.check("nowy szablon: długa nazwa", { end: true });
  await s.tap("button", "Zapisz szablon");
  await s.check("lista z długą nazwą", { end: true });
  await s.tap("button", "Zmień szablon: Trzy strony");
  await s.page.locator("#template-text").fill("## Zmienione\n\n");
  await s.tap("button", "Anuluj");
  await s.check("pytanie przed porzuceniem zmian", { end: true });
  await s.tap("button", "Porzuć zmiany");
  await s.tap("button", "Gotowe");
  await s.tap("button", "Wpis z szablonu: Poranne strony");
  await s.check("menu z długą nazwą szablonu");
  await s.tap("menuitem", "Trzy strony");
  await s.check("wpis zaczęty z szablonu");
  await s.go("#/dziennik");
  await s.check("komunikat o wpisie bez zmian");
  await s.tap("button", "Nowy wpis");
  await s.check("wszystkie dzienniki: szablony w menu");
  await s.page.keyboard.press("Escape");
  await s.go("#/");
  await s.page.getByRole("button", { name: "Wpis z szablonu: Poranne strony" }).scrollIntoViewIfNeeded();
  await s.check("Dziś: strzałki szablonów");
});
await scene("dziennik-pytanie", "#/z/Codziennik", async (s) => {
  await s.check("karta pytania na dziś");
  await s.tap("button", "Inne pytanie");
  await s.check("inne pytanie");
  await s.tap("button", "Pytania dziennika: Codziennik");
  await s.check("okno pytań", { end: true });
  await s.page.locator("#question-new").fill(LONG_QUESTION);
  await s.check("długie pytanie w polu");
  await s.tap("button", "Dodaj pytanie");
  await s.check("długie pytanie na liście", { end: true });
  await s.tap("button", /^Zmień pytanie: Która scena/);
  await s.page.getByLabel("Treść pytania").fill("Która scena nie daje mi dziś spokoju?");
  await s.check("poprawka pytania", { end: true });
  await s.page.keyboard.press("Escape");
  await s.check("pytanie przed porzuceniem poprawki", { end: true });
  await s.tap("button", "Porzuć zmiany");
  // Długie pytanie na karcie: wybrane po kolei przyciskiem, aż stanie to z końca listy.
  for (let step = 0; step < 6 && !(await s.page.getByText(LONG_QUESTION, { exact: true }).count()); step++) await s.tap("button", "Inne pytanie");
  await s.check("długie pytanie na karcie");
  await s.tap("button", "Odpowiedz");
  await s.type("Zdanie z tramwaju.");
  await s.check("wpis zaczęty od pytania");
  await s.go("#/z/Codziennik");
  await s.check("dzień z odpowiedzią");
  await s.go("#/dziennik");
  await s.check("wszystkie dzienniki: karta z nazwą dziennika");
  await s.go("#/");
  await s.check("Dziś: pytanie z odpowiedzią");
});
await scene("dziennik-pytania-puste", journal, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.tap("button", /^Pytania na dziś/);
  await s.check("dziennik bez pytań: przykładowe do dodania", { end: true });
  await s.tap("button", "Dodaj przykładowe pytania");
  await s.check("przykładowe pytania dodane", { end: true });
  await s.tap("button", "Gotowe");
  await s.check("ustawienia zbioru z liczbą pytań", { end: true });
});
await scene("dziennik-usuwanie", "#/dziennik", async (s) => {
  // Dziennik bez wpisów, ale z pytaniami: usunięcie zabrałoby je bez drogi powrotnej, więc program pyta.
  await s.tap("button", "Nowy dziennik");
  await s.page.locator("#new-shelf-name").fill(LONG_TITLE);
  await s.tap("button", "Utwórz");
  await settle(s.page, 800);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.tap("button", /^Pytania na dziś/);
  await s.tap("button", "Dodaj przykładowe pytania");
  await s.tap("button", "Gotowe");
  await s.tap("button", "Usuń zbiór");
  await s.check("pytanie przed usunięciem dziennika z pytaniami", { end: true });
  await s.tap("button", "Zostaw zbiór");
  await s.check("ustawienia po „Zostaw zbiór”");
  await s.tap("button", "Usuń zbiór");
  await s.tap("button", "Usuń zbiór");
  await s.check("po usunięciu dziennika", { end: true });
});
await scene("teczka", folder, async (s) => {
  await s.check("lista", { end: true });
  await s.page.getByRole("textbox", { name: "Tytuł nowego tekstu" }).fill(LONG_TITLE);
  await s.check("długi tytuł nowego tekstu");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Zaznacz teksty");
  await s.check("tryb zaznaczania", { end: true });
});
await scene("teczka-filtr", folder, async (s) => {
  await s.page.getByRole("searchbox").first().fill("latarnk #morze");
  await s.wait(600);
  await s.check("filtr: poprawiona literówka i etykieta");
  await s.page.getByRole("searchbox").first().fill("etap:redakcja");
  await s.wait(600);
  await s.check("filtr: etap pracy");
});
// Teczka z zakładkami: pasek nad listą łamie się na wiersze, okno zakładek z nazwą na całą długość pola,
// pytanie przed wyjściem, pusta zakładka, przenoszenie zaznaczonych do zakładki i pola w dwóch formularzach.
await scene("teczka-zakladki", wishes, async (s) => {
  await s.check("pasek zakładek", { end: true });
  await s.tap("tab", /^Urodzinowe/);
  await s.check("otwarta zakładka", { end: true });
  await s.tap("button", "Ustaw zakładki");
  await s.check("okno zakładek");
  await s.page.locator("#tab-new").fill(LONG_TAB);
  await s.check("długa nazwa w polu");
  await s.tap("button", "Dodaj zakładkę");
  await s.check("długa nazwa na liście", { end: true });
  await s.tap("button", "Zmień nazwę zakładki: Święta");
  await s.page.getByRole("textbox", { name: "Nazwa zakładki" }).fill("Święta i imieniny");
  await s.check("zmiana nazwy");
  await s.tap("button", "Gotowe");
  await s.check("pytanie przed wyjściem", { end: true });
  await s.tap("button", "Pisz dalej");
  await s.tap("button", "Zapisz nazwę");
  await s.tap("button", "Usuń zakładkę: Noworoczne");
  await s.check("po usunięciu zakładki z tekstem", { end: true });
  // Komunikat z „Cofnij” leży na telefonie na stopce okna, jak przy szablonach dziennika: scena go zamyka.
  await s.page.locator('[data-notice] button[aria-label="Zamknij komunikat"]').tap({ timeout: 4000 });
  await s.tap("button", "Gotowe");
  await s.check("pasek z długą nazwą", { end: true });
  await s.tap("tab", new RegExp(`^${LONG_TAB.slice(0, 12)}`));
  await s.check("pusta zakładka", { end: true });
  await s.tap("tab", /^Wszystkie/);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Zaznacz teksty");
  await s.page.locator("main [role=checkbox]").first().tap();
  await s.tap("button", "Przenieś do…");
  await s.check("przenoszenie: zakładki i zbiory", { end: true });
  await s.tap("button", new RegExp(`^${LONG_TAB.slice(0, 12)}`));
  await s.check("po przeniesieniu do zakładki");
});
await scene("teczka-zakladki-szczegoly", "#/w/zyczenia-wigilia", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.page.locator("#work-tab").scrollIntoViewIfNeeded();
  await s.check("pole zakładki w szczegółach tekstu");
  await s.page.locator("#work-tab").tap();
  await s.check("lista zakładek");
});
await scene("teczka-zakladki-ustawienia", wishes, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.check("wiersz zakładek w ustawieniach teczki", { end: true });
});
await scene("zbior-ustawienia-dziennik", journal, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.check("dziennik", { end: true });
  await s.page.locator("#shelf-description").fill("");
  await s.check("pusty opis: podpowiedź");
});
await scene("zbior-ustawienia-ksiazka", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.check("książka", { end: true });
  await s.tap("button", /^Strony dodatkowe/);
  await s.check("strony dodatkowe", { end: true });
  await s.fill("textbox", "Dedykacja", "Wszystkim, którzy przechowali cudze wspomnienia dłużej niż własne.\n\n".repeat(60).slice(0, 4000));
  await s.fill("textbox", "Źródło motta", LONG_TITLE.repeat(3).slice(0, 290));
  await s.check("pełna dedykacja i licznik znaków", { end: true });
  await s.tap("button", "Anuluj");
  await s.check("pytanie o porzucenie stron");
  await s.tap("button", "Wróć do ustawień");
  await s.check("po powrocie do ustawień");
});
await scene("ksiazka-dlugi-tytul", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.page.locator("#shelf-name").fill(LONG_TITLE);
  await s.check("długa nazwa w ustawieniach");
  await s.tap("button", "Zapisz");
  await settle(s.page, 800);
  await s.check("książka z długą nazwą", { end: true });
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Złóż książkę/);
  await s.check("okno składania przy długiej nazwie", { end: true });
});
await scene("ksiazka-okladka", book, async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  const file = s.page.locator('[data-testid="cover-file"]');
  await s.check("okładka w ustawieniach książki", { end: true });
  // Plik, który nie jest obrazem, o długiej nazwie: wyjaśnienie staje pod przyciskami, okładka zostaje.
  await file.setInputFiles({ name: `${LONG_WORD}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 to nie obraz") });
  await s.page.getByRole("dialog").getByRole("alert").waitFor({ timeout: 5000 });
  await s.check("plik, który nie jest obrazem", { end: true });
  // Nowy obraz: zmniejszony i wysłany, czeka na zapis ustawień.
  await file.setInputFiles({ name: `${LONG_WORD}.png`, mimeType: "image/png", buffer: await sheetPhoto("Okładka na próbę", 900, 1350) });
  await s.page.getByText("Nowa okładka zostanie przy książce").waitFor({ timeout: 8000 });
  await s.check("nowa okładka przed zapisem", { end: true });
  // Obrazu, który leży na serwerze, nie udało się wczytać: tu błąd jest wywołany sztucznie.
  await s.page.evaluate(() => document.querySelector('[data-testid="cover-frame"] img')?.dispatchEvent(new Event("error")));
  await s.check("okładka, której nie udało się wczytać", { end: true });
  await s.tap("button", "Usuń okładkę");
  await s.check("okładka usunięta przed zapisem", { end: true });
  await s.tap("button", "Anuluj");
  await s.check("pytanie o porzucenie okładki");
  await s.tap("button", "Porzuć");
  await settle(s.page, 500);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Złóż książkę/);
  await s.page.getByText("dostaje tylko plik EPUB").waitFor({ timeout: 8000 });
  await s.check("okno składania książki z okładką", { end: true });
});
await scene("nowy-zbior", "#/pisanie", async (s) => {
  await s.tap("button", "Nowa książka");
  await s.check("okno nowego zbioru", { end: true });
  await s.page.locator("#new-shelf-name").fill(LONG_TITLE);
  await s.check("długa nazwa");
  await s.page.getByRole("button", { name: /Utwórz|Załóż|Dodaj/ }).last().tap();
  await settle(s.page, 800);
  await s.check("nowa książka z długą nazwą", { end: true });
  await s.go("#/pisanie");
  await s.check("Pisanie z długą nazwą zbioru", { end: true });
  await s.go("#/");
  await s.check("Dziś z długą nazwą zbioru", { end: true });
});

// --- Wyszukiwanie, statystyki, ustawienia -----------------------------------------------------------------------
await scene("szukaj", "#/szukaj", async (s) => {
  await s.check("puste okno", { end: true });
  await s.tap("button", /^Etykieta do rozwinięcia/);
  await s.wait(700);
  await s.check("teksty z etykietą ze spacją", { end: true });
  await s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" }).fill("etap:pomysł rola:rękopis");
  await s.wait(700);
  await s.check("filtry etapu i roli");
  await s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" }).fill("latarnk");
  await s.wait(700);
  await s.check("literówka: poprawione zapytanie", { end: true });
  await s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" }).fill("xyzqwv");
  await s.wait(700);
  await s.check("brak wyników");
  await s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" }).fill('"we mgle" w:Sennik latarnia -statek tytuł:burza od:2026-01 do:2026-03 #sen miejsce:Hel');
  await s.wait(700);
  await s.check("bardzo długie zapytanie");
  await s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" }).fill("co robi latarnik, kiedy przychodzi mgła");
  await s.wait(700);
  await s.tap("button", "Zapytaj Claude");
  await s.wait(3500);
  await s.check("odpowiedź Claude ze źródłami", { end: true });
});
await scene("szukaj-rozmowa", "#/szukaj", async (s) => {
  const search = s.page.getByRole("searchbox", { name: "Szukaj w bibliotece" });
  const more = s.page.getByRole("textbox", { name: "Dopytanie do biblioteki" });
  await search.fill("co robi latarnik, kiedy przychodzi mgła");
  await s.wait(700);
  await s.tap("button", "Zapytaj Claude");
  await s.check("pytanie w drodze");
  await s.wait(2500);
  await more.scrollIntoViewIfNeeded();
  await s.check("pierwsza odpowiedź: zachowanie i pole dopytania");
  await more.fill("A co wtedy z samą latarnią? Czy światło zostaje zapalone do rana, czy latarnik gasi je, kiedy mgła odchodzi?");
  await s.check("wpisane długie dopytanie");
  await s.tap("button", "Dopytaj");
  await s.check("dopytanie w drodze");
  await s.wait(2500);
  await s.check("druga odpowiedź", { end: true });
  // Pytanie do biblioteki nie ma własnego zbioru: autor wybiera, gdzie stanie notatka.
  await s.tap("button", "Zachowaj jako notatkę", 1);
  await s.check("wybór miejsca na notatkę", { end: true });
  await s.tap("button", /^Opowiadania/);
  await s.check("zachowana: komunikat i odnośnik");
  // Komunikat leży poza oknem wyszukiwania, więc okno chowa go przed czytnikiem ekranu: scena szuka go po znaczniku.
  const notice = (label) => s.page.locator("[data-notice] button", { hasText: label });
  await s.page.locator('[data-notice] button[aria-label="Zamknij komunikat"]').tap({ timeout: 4000 });
  // Pytanie z pola szukania zaczyna nową rozmowę; poprzednia czeka na przywrócenie.
  await search.fill("skąd przyszła mgła");
  await s.wait(700);
  await s.tap("button", "Zapytaj Claude");
  await s.check("nowe pytanie: powrót do poprzedniej rozmowy");
  await s.tap("button", "Przywróć poprzednią rozmowę");
  await more.scrollIntoViewIfNeeded();
  await s.check("przywrócona: pytanie w polu dopytania");
  await s.tap("button", "Zamknij rozmowę");
  await s.check("zamknięta: komunikat z przywróceniem");
  await notice("Przywróć").tap({ timeout: 4000 });
  await s.check("przywrócona z komunikatu");
});
await scene("statystyki", "#/statystyki", async (s) => {
  await s.check("30 dni", { end: true });
  await s.tap("radio", "Rok");
  await s.check("rok", { end: true });
  await s.tap("radio", "7 dni");
  await s.check("7 dni", { end: true });
  const bar = s.page.locator("svg rect, svg circle, svg path").nth(12);
  await bar.tap({ force: true, timeout: 2000 }).catch(() => {});
  await s.check("po dotknięciu wykresu");
});
for (const section of ["", "wyglad", "pisanie", "urzadzenie", "biblioteka", "kopie", "claude", "kosz", "serwer", "o-projekcie"]) {
  await scene(`ustawienia-${section || "spis"}`, `#/ustawienia${section ? `/${section}` : ""}`, async (s) => {
    await s.check("", { end: true });
    if (section === "claude") {
      await s.tap("radio", "Osobno dla zadań");
      await s.check("osobno dla zadań", { end: true });
    }
    if (section === "o-projekcie") {
      await s.tap("button", "Pokaż licencję");
      await s.check("licencja rozwinięta", { end: true });
    }
  });
}
// Dostawcy: rozwinięte połączenia obu firm, logowanie do ChatGPT kodem i adresem strony, limit planu, najdłuższa nazwa modelu.
await scene("ustawienia-dostawcy", "#/ustawienia/claude", async (s) => {
  const card = (provider) => s.page.locator(`[data-testid=provider-${provider}]`);
  const show = async (locator) => {
    await locator.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await settle(s.page, 250);
  };
  await card("anthropic").getByRole("button", { name: "Ustaw" }).tap();
  await show(card("anthropic"));
  await s.check("Anthropic: klucz i polecenie logowania", { end: true });
  await card("openai").getByRole("button", { name: "Ustaw" }).tap();
  await show(card("openai"));
  await s.check("OpenAI: klucz i subskrypcja", { end: true });
  await s.tap("button", "Zaloguj");
  await show(s.page.locator("[data-testid=provider-login]"));
  await s.check("logowanie kodem", { end: true });
  await s.tap("button", "Inny sposób: przez adres strony");
  await show(s.page.locator("[data-testid=provider-login]"));
  await s.check("logowanie adresem strony", { end: true });
  await s.tap("button", "Przerwij logowanie");
  // Wersja pokazowa po chwili udaje dokończone logowanie: zalogowana subskrypcja pokazuje limit planu.
  await s.tap("button", "Zaloguj");
  await s.page.locator("[data-testid=provider-limits]").waitFor({ timeout: 15000 });
  await show(card("openai"));
  await s.check("ChatGPT zalogowany: limit planu i wybór drogi", { end: true });
  await s.fill("textbox", "Nazwa modelu do dopisania", `gpt-${"x".repeat(76)}`);
  await s.tap("button", "Dodaj");
  await show(s.page.getByRole("textbox", { name: "Nazwa modelu do dopisania" }));
  await s.check("najdłuższa nazwa własnego modelu", { end: true });
  await s.tap("combobox", "Model: Wszystkie zadania");
  await s.check("lista modeli z najdłuższą nazwą");
});
// Kopie: kopia w toku i jej wynik, najdłuższy adres repozytorium, pytanie przed wymianą klucza, odbudowa historii, odmowa adresu i stan bez sieci.
await scene("ustawienia-kopie", "#/ustawienia/kopie", async (s) => {
  const group = s.page.locator("section", { has: s.page.getByRole("heading", { name: "Kopia w repozytorium Git" }) });
  const show = async (locator) => {
    await locator.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await settle(s.page, 250);
  };
  await group.waitFor({ timeout: 8000 });
  await s.tap("button", "Zrób kopię teraz");
  await show(group.getByRole("button", { name: "Kopia trwa" }));
  await s.check("kopia w toku");
  await group.getByRole("button", { name: "Zrób kopię teraz" }).waitFor({ timeout: 8000 });
  await s.check("po kopii bez zmian", { end: true });
  await s.tap("combobox", "Jak często serwer robi kopię w repozytorium Git");
  await s.check("lista harmonogramu");
  await s.tap("option", "Co godzinę");
  await s.fill("textbox", "Adres SSH repozytorium kopii", `ssh://git@${"bardzo-dlugi-adres.".repeat(6)}example.org:2222/${"katalog/".repeat(8)}kopia.git`);
  await s.tap("button", "Zapisz adres");
  await show(s.page.getByRole("textbox", { name: "Adres SSH repozytorium kopii" }));
  await s.check("najdłuższy adres repozytorium", { end: true });
  await s.fill("textbox", "Adres SSH repozytorium kopii", "https://example.org/kopia.git");
  await s.tap("button", "Zapisz adres");
  await show(s.page.locator("[data-testid=copy-note]"));
  await s.check("odmowa adresu, który nie jest adresem SSH");
  await s.tap("button", "Wymień klucz");
  await show(group.getByRole("button", { name: "Wymień mimo to" }));
  await s.check("pytanie przed wymianą klucza");
  await s.tap("button", "Wymień mimo to");
  await show(s.page.locator("[data-testid=copy-public-key]"));
  await s.check("nowy klucz", { end: true });
  // Odbudowa historii: pytanie mówi o wymuszonej wysyłce, dopóki wysyłka jest włączona, a po odbudowie wiersz znika.
  await s.tap("button", "Odbuduj historię");
  await show(group.getByRole("button", { name: "Odbuduj mimo to" }));
  await s.check("pytanie przed odbudową historii");
  await s.tap("button", "Odbuduj mimo to");
  await group.getByText("od początku biblioteki").waitFor({ timeout: 8000 });
  await show(group.getByRole("button", { name: "Zrób kopię teraz" }));
  await s.check("historia odbudowana od początku biblioteki");
  await s.tap("switch", "Wysyłaj kopię do repozytorium poza serwerem");
  await s.check("wysyłka wyłączona", { end: true });
  await s.page.context().setOffline(true);
  await group.getByText("Bez połączenia z serwerem").waitFor({ timeout: 8000 });
  await show(group.getByRole("heading", { name: "Kopia w repozytorium Git" }));
  await s.check("bez sieci: stan zostaje, przyciski czekają", { end: true });
  await s.page.context().setOffline(false);
});
// Zdania o autorze: najdłuższa treść, jaką przyjmuje biblioteka, przed zapisem i po nim.
await scene("ustawienia-o-autorze", "#/ustawienia/claude", async (s) => {
  const field = s.page.getByRole("textbox", { name: "Zdania o autorze dołączane do próśb do modelu" });
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("pole bez własnych zdań");
  await s.fill("textbox", "Zdania o autorze dołączane do próśb do modelu", "Autorka pisze reportaże z wybrzeża i powieść o latarniku. ".repeat(12).slice(0, 600));
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("najdłuższe zdania przed zapisem");
  await s.page.locator("section", { has: s.page.getByRole("heading", { name: "O autorze" }) }).getByRole("button", { name: "Zapisz", exact: true }).tap();
  await settle(s.page, 400);
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("najdłuższe zdania po zapisie");
});
// Miejsce na dysku: przykładowe liczby serwera, najdłuższe wartości, jakie mogą stanąć w wierszach, i stan bez sieci.
const diskGroup = (page) => page.locator("section", { has: page.getByRole("heading", { name: "Miejsce na dysku" }) });
await scene("ustawienia-miejsce-na-dysku", "#/ustawienia/biblioteka", async (s) => {
  await diskGroup(s.page).evaluate((element) => element.scrollIntoView({ block: "start" }));
  await s.check("zestawienie z serwera", { end: true });
  // Wersja pokazowa ma liczby jednej biblioteki; wiersze muszą pomieścić także największe.
  await diskGroup(s.page).evaluate((element) => {
    for (const row of element.querySelectorAll("tbody tr")) {
      const [, files, size] = row.children;
      if (files && size) {
        files.textContent = "123\u00a0456 plików";
        size.textContent = "1023\u00a0GB";
      }
    }
    for (const value of element.querySelectorAll("span.tabular-nums")) value.textContent = value.textContent.includes(" z ") ? "999,9\u00a0GB z 1023\u00a0GB" : "1023\u00a0GB";
  });
  await diskGroup(s.page).evaluate((element) => element.scrollIntoView({ block: "start" }));
  await s.check("najdłuższe liczby", { end: true });
});
await scene("ustawienia-miejsce-bez-sieci", "#/ustawienia/urzadzenie", async (s) => {
  await s.page.context().setOffline(true);
  await s.go("#/ustawienia/biblioteka");
  await diskGroup(s.page).evaluate((element) => element.scrollIntoView({ block: "start" }));
  await s.check("bez połączenia z serwerem", { end: true });
  await s.page.context().setOffline(false);
  await s.wait(900);
  await s.check("liczby wracają razem z połączeniem", { end: true });
});

// --- Cele i statystyki --------------------------------------------------------------------------------------------
await scene("cele-dlugie-liczby", "#/ustawienia/pisanie", async (s) => {
  // Największe cele, jakie przyjmuje aplikacja: liczby w paskach postępu mają się zmieścić albo zejść pod nazwę.
  await s.fill("textbox", "Dzienny cel słów", "100000");
  await s.fill("textbox", "Tygodniowy cel słów", "1000000");
  await s.fill("textbox", "Miesięczny cel słów", "987654");
  await s.page.keyboard.press("Enter");
  await settle(s.page, 300);
  await s.check("największe cele w ustawieniach", { end: true });
  await s.go("#/");
  await s.check("Dziś: długie liczby celów");
  await s.go("#/statystyki");
  await s.page.locator('[data-testid="stats-goals"]').evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("statystyki: długie liczby celów");
});

await scene("dni-wolne", "#/ustawienia/pisanie", async (s) => {
  // Dzisiejszy dzień tygodnia staje się dniem wolnym, żeby strona Dziś i statystyki pokazały ten stan.
  const names = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];
  const today = names[await s.page.evaluate(() => new Date().getDay())];
  if (today !== "niedziela") await s.tap("button", today);
  await s.page.locator('[aria-label="Dni wolne od pisania"]').evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("dzisiejszy dzień wolny w ustawieniach");
  await s.go("#/");
  await s.check("Dziś: dzień wolny");
  await s.go("#/statystyki");
  await s.page.locator('[data-testid="stats-goals"]').evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("statystyki: dzień wolny w celach");
  // Siódmy dzień wolny: odmowa z powodem w komunikacie u dołu ekranu.
  await s.go("#/ustawienia/pisanie");
  for (const name of names) {
    const item = s.page.getByRole("button", { name, exact: true });
    if ((await item.getAttribute("aria-pressed")) !== "true") await item.tap();
  }
  await settle(s.page, 300);
  await s.page.locator('[aria-label="Dni wolne od pisania"]').evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("siódmy dzień wolny: odmowa");
});

await scene("limit-tekstu", "#/w/latarnik", async (s) => {
  await s.check("stopka z limitem jednej strony");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.check("szczegóły z limitem", { end: true });
  // Limit mniejszy niż tekst: stopka mówi o przekroczeniu słowami.
  await s.page.locator("#work-limit").fill("90");
  await s.page.locator("#work-limit-unit").tap();
  await settle(s.page, 300);
  await s.check("lista jednostek limitu");
  await s.tap("option", "słowa");
  await s.tap("button", "Zapisz");
  await s.check("stopka: limit przekroczony");
  // Największy limit i najdłuższe liczby, jakie stopka może pokazać.
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.page.locator("#work-limit").fill("1999999");
  await s.page.locator("#work-limit-unit").tap();
  await settle(s.page, 300);
  await s.tap("option", "znaki ze spacjami");
  await s.tap("button", "Zapisz");
  await s.check("stopka: największy limit");
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Szczegóły tekstu");
  await s.page.locator("#work-limit").fill("0");
  await s.tap("button", "Zapisz");
  await s.check("szczegóły: zły limit i powód");
});

// --- Cel rozdziału ------------------------------------------------------------------------------------------------
await scene("cel-rozdzialu", book, async (s) => {
  // Wersja pokazowa ma trzy rozdziały z celem: osiągnięty, w drodze i pusty.
  await s.check("konspekt z celami rozdziałów", { end: true });
  await s.tap("button", "Działania: Człowiek bez wtorków");
  await s.check("menu rozdziału: ustaw cel");
  await s.tap("menuitem", "Ustaw cel rozdziału…");
  await s.check("okno celu");
  await s.page.locator("#chapter-goal").fill("0");
  await s.tap("button", "Zapisz");
  await s.check("okno celu: zero i powód");
  // Największy cel i najdłuższe liczby, jakie wiersz konspektu może pokazać.
  await s.page.locator("#chapter-goal").fill("1000000");
  await s.tap("button", "Zapisz");
  await s.check("konspekt: największy cel", { end: true });
  await s.tap("button", "Działania: Kurs dnia");
  await s.tap("menuitem", "Zmień cel rozdziału…");
  await s.check("okno celu: zmiana i usunięcie");
  await s.tap("button", "Anuluj");
  await s.tap("radio", "Fiszki");
  await s.check("fiszki z celami", { end: true });
});
await scene("cel-rozdzialu-dlugi-tytul", book, async (s) => {
  await s.page.getByRole("textbox", { name: /Tytuł nowego rozdziału/ }).fill(LONG_TITLE);
  await s.page.keyboard.press("Enter");
  await settle(s.page, 400);
  await s.tap("button", `Działania: ${LONG_TITLE}`);
  await s.tap("menuitem", "Ustaw cel rozdziału…");
  await s.check("okno celu przy długim tytule");
  await s.page.locator("#chapter-goal").fill("123456");
  await s.page.keyboard.press("Enter");
  await s.check("konspekt: długi tytuł z celem", { end: true });
  await s.tap("radio", "Fiszki");
  await s.check("fiszki: długi tytuł z celem", { end: true });
});
await scene("cel-rozdzialu-stopka", "#/w/kp4", async (s) => {
  const details = async () => {
    await s.tap("button", "Więcej działań");
    await s.tap("menuitem", "Szczegóły tekstu");
  };
  const unit = async (name) => {
    await s.page.locator("#work-limit-unit").tap();
    await settle(s.page, 300);
    await s.tap("option", name);
  };
  await s.check("stopka: do celu");
  await details();
  await s.page.locator("#work-goal").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("szczegóły rozdziału: pole celu");
  // Cel i limit razem: stopka mierzy do celu, a limit jest dopiskiem.
  await s.page.locator("#work-limit").fill("1");
  await unit("strony znormalizowane");
  await s.tap("button", "Zapisz");
  await s.check("stopka: cel i limit");
  // Cel osiągnięty: stopka mierzy do limitu.
  await details();
  await s.page.locator("#work-goal").fill("40");
  await s.tap("button", "Zapisz");
  await s.check("stopka: cel osiągnięty, do limitu");
  await details();
  await s.page.locator("#work-limit").fill("30");
  await unit("słowa");
  await s.tap("button", "Zapisz");
  await s.check("stopka: limit przekroczony przy osiągniętym celu");
  await details();
  await s.page.locator("#work-goal").fill("1000000");
  await s.page.locator("#work-limit").fill("1999999");
  await unit("znaki ze spacjami");
  await s.tap("button", "Zapisz");
  await s.check("stopka: największy cel i największy limit");
  await details();
  await s.page.locator("#work-goal").fill("2000000");
  await s.tap("button", "Zapisz");
  await s.check("szczegóły: zły cel i powód");
  await s.tap("button", "Anuluj");
  await s.go("#/w/kp1");
  await s.check("stopka: cel osiągnięty");
});

// --- Postęp książki względem terminu -----------------------------------------------------------------------------
const dayFromNow = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Cel i termin książki z okna „Ustawienia zbioru”; pusty napis czyści pole. */
async function bookGoal(s, words, deadline) {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Ustawienia zbioru");
  await s.page.locator("#shelf-goal").fill(words);
  await s.page.locator("#shelf-deadline").fill(deadline);
  await s.tap("button", "Zapisz");
}
/** Otwiera wykres, mierzy go i zamyka. */
async function progressChart(s, label) {
  await s.tap("button", "Wykres postępu");
  await s.check(label, { end: true });
  await s.page.keyboard.press("Escape");
  await settle(s.page, 300);
}
await scene("postep-ksiazki", book, async (s) => {
  await s.check("nagłówek książki z przyciskiem wykresu");
  await s.tap("button", "Wykres postępu");
  await s.check("okno: rękopis, prognoza i potrzebne tempo", { end: true });
  const chart = s.page.locator('[data-testid="trend-chart"]');
  const box = await chart.boundingBox();
  await chart.tap({ position: { x: Math.round(box.width * 0.3), y: Math.round(box.height * 0.6) } });
  await s.check("dymek dnia z przeszłości");
  await chart.tap({ position: { x: Math.round(box.width * 0.9), y: Math.round(box.height * 0.6) } });
  await s.check("dymek dnia z przyszłości");
  await chart.tap({ position: { x: 2, y: Math.round(box.height * 0.6) } });
  await s.check("dymek pierwszego dnia osi");
  await s.tap("button", /^Liczby/);
  await s.check("liczby pod wykresem", { end: true });
});
await scene("postep-ksiazki-terminy", book, async (s) => {
  await bookGoal(s, "1500", "");
  await progressChart(s, "cel bez terminu");
  await bookGoal(s, "1500", dayFromNow(0));
  await progressChart(s, "termin dziś");
  await bookGoal(s, "1500", dayFromNow(-1));
  await progressChart(s, "termin wczoraj");
  await bookGoal(s, "1500", dayFromNow(-25));
  await progressChart(s, "termin sprzed trzech tygodni");
  await bookGoal(s, "200", dayFromNow(30));
  await progressChart(s, "cel osiągnięty przed terminem");
  await bookGoal(s, "287", "");
  await progressChart(s, "cel równy rękopisowi");
  // Wielki cel i daleki termin: liczby na osi w skróconym zapisie, zdanie z dużymi liczbami.
  await bookGoal(s, "1250000", dayFromNow(700));
  await s.check("nagłówek książki z wielkim celem");
  await progressChart(s, "wielki cel, daleki termin");
  await bookGoal(s, "1250000", dayFromNow(36500));
  await progressChart(s, "termin za sto lat");
});
await scene("postep-ksiazki-dawne-daty", book, async (s) => {
  // Rozdziały wgrane z plików pod datami sprzed lat: historia rękopisu zaczyna się wtedy dziesięć lat temu.
  // Treść plików jest różna: plik o treści, która już jest w bibliotece, wgrywanie pomija jako powtórzenie.
  const old = (title, date, sentence, times) => textFile(`${title}.md`, `---\ntitle: ${title}\ndate: ${date}\n---\n\n${sentence.repeat(times)}\n`);
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", /Wgraj pliki/);
  await s.page
    .locator('[data-testid="import-files"]')
    .setInputFiles([old("Dawny rozdział", "2016-03-01", "Stare zdanie o kantorze i jego szyldzie. ", 30), old("Drugi dawny rozdział", "2019-11-20", "Szyld wisiał krzywo już wtedy. ", 24)]);
  await s.page.waitForSelector('[data-testid="import-summary"]', { timeout: 15000 });
  await s.tap("button", /^Wgraj \d+ plik/);
  await s.page.waitForSelector('[data-testid="import-result"]', { timeout: 20000 });
  await s.tap("button", "Zamknij", 0);
  await s.tap("button", "Wykres postępu");
  await s.check("zakres: ostatnie tygodnie, starsza historia pod przełącznikiem", { end: true });
  await s.tap("radio", "Cała historia");
  await s.check("cała historia od 2016 roku", { end: true });
  await s.tap("button", /^Liczby/);
  await s.check("liczby rok po roku", { end: true });
});
await scene("postep-ksiazki-pierwszy-dzien", "#/pisanie", async (s) => {
  // Nowa książka z celem, terminem i rozdziałem napisanym dziś: jeden dzień historii.
  await s.tap("button", "Nowa książka");
  await s.page.locator("#new-shelf-name").fill("Pierwszy dzień");
  await s.tap("button", "Utwórz");
  await settle(s.page, 700);
  await bookGoal(s, "3000", dayFromNow(45));
  await s.fill("textbox", "Tytuł nowego rozdziału albo części", "Początek");
  await s.page.keyboard.press("Enter");
  await settle(s.page, 500);
  await s.page.getByRole("link", { name: "Początek", exact: true }).first().tap();
  await settle(s.page, 700);
  await s.page.locator(".cm-content").tap();
  await s.type("Kantor otwierano o siódmej. ".repeat(12));
  await settle(s.page, 400);
  await s.go(`#/z/${encodeURIComponent("Pierwszy dzień")}`);
  await progressChart(s, "jeden dzień historii");
});
await scene("postep-ksiazki-skrocona", "#/w/kp1", async (s) => {
  // Autor skreśla dwa rozdziały prawie do zera: rękopis jest krótszy niż dwa tygodnie temu.
  for (const id of ["kp1", "kp2"]) {
    await s.go(`#/w/${id}`);
    await s.page.locator(".cm-content").tap();
    await s.page.keyboard.press("Control+a");
    await s.type("Zostało jedno zdanie.");
    await settle(s.page, 400);
  }
  await s.go(book);
  await progressChart(s, "rękopis krótszy niż dwa tygodnie temu");
});

/** Otwiera okno sprawdzania wielu rozdziałów z menu książki. */
async function openBookCheck(s) {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Korekta i spójność");
  await s.page.waitForSelector('[data-testid="check-plan"]', { timeout: 5000 });
}
/** Czeka, aż seria stanie: skończona albo wstrzymana. */
const checkEnded = (s) => s.page.waitForSelector('[data-testid="check-run"][data-status="ended"]', { timeout: 40000 });
await scene("ksiazka-sprawdzanie", book, async (s) => {
  await openBookCheck(s);
  await s.check("korekta: wybór i zapowiedź", { end: true });
  await s.tap("button", /^Rozdziały do sprawdzenia/);
  await s.check("rozwinięta lista rozdziałów", { end: true });
  await s.tap("button", "Żadne");
  await s.check("nic nie wybrano", { end: true });
  await s.tap("button", "Wszystkie");
  await s.tap("button", /^Sprawdź \d+ rozdział/);
  await s.page.waitForSelector('[data-testid="check-run"]', { timeout: 5000 });
  await s.check("seria w toku", { wait: 100 });
  // Okno można zamknąć: seria idzie dalej, a widok książki mówi, na czym stoi.
  await s.tap("button", "Zamknij", 0);
  await s.check("okno zamknięte w trakcie: wiersz w widoku książki", { wait: 100 });
  await s.page.locator('[data-testid="check-status"]').getByRole("button", { name: "Pokaż" }).tap();
  await settle(s.page, 300);
  await checkEnded(s);
  await s.check("seria skończona, jeden rozdział nieudany", { end: true });
  await s.tap("button", /^Powtórz nieudane/);
  await checkEnded(s);
  await s.check("po powtórzeniu wszystkie sprawdzone", { end: true });
  await s.page.locator('[data-testid="check-results"] button', { hasText: "do przejrzenia" }).first().tap();
  await s.page.waitForSelector('[data-testid="kept-note"]', { timeout: 5000 });
  await s.check("wynik w edytorze", { end: true });
  await s.tap("button", "Popraw", 0);
  await s.check("wynik po przyjęciu jednej poprawki", { end: true });
  await s.go(book);
  await openResults(s);
  await s.check("lista po powrocie: liczba poprawek zmalała", { end: true });
  await s.tap("tab", "Nowe sprawdzanie");
  await s.check("nowe sprawdzanie: rozdziały bez zmian są odznaczone", { end: true });
});
/** Okno otwarte ponownie, gdy wyniki już są: zaczyna od nich. */
async function openResults(s) {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Korekta i spójność");
  await s.page.waitForSelector('[data-testid="check-results"]', { timeout: 5000 });
}
await scene("ksiazka-sprawdzanie-spojnosc", book, async (s) => {
  await openBookCheck(s);
  await s.tap("radio", "Spójność");
  await s.check("spójność: co idzie jako tło i ile to może kosztować", { end: true });
  await s.tap("button", /^Sprawdź \d+ rozdział/);
  await s.page.waitForSelector('[data-testid="check-run"]', { timeout: 5000 });
  await s.tap("button", "Zatrzymaj");
  await s.check("zatrzymywanie po bieżącym rozdziale", { wait: 50 });
  await checkEnded(s);
  await s.check("seria zatrzymana", { end: true });
  await s.tap("button", /^Sprawdź pozostałe/);
  await checkEnded(s);
  await s.check("reszta sprawdzona", { end: true });
  await s.page.locator('[data-testid="check-results"] button', { hasText: "uwag" }).first().tap();
  await s.page.waitForSelector('[data-testid="kept-note"]', { timeout: 5000 });
  await s.check("uwagi w edytorze z wierszem o tle", { end: true });
});
await scene("ksiazka-sprawdzanie-bez-sieci", book, async (s) => {
  await openBookCheck(s);
  await s.tap("button", /^Sprawdź \d+ rozdział/);
  await s.page.waitForSelector('[data-testid="check-run"]', { timeout: 5000 });
  await s.page.context().setOffline(true);
  await s.page.waitForSelector('[data-testid="check-run"][data-status="paused"]', { timeout: 10000 });
  await s.check("połączenie urwane w trakcie: seria czeka", { end: true });
  await s.tap("button", "Zamknij", 0);
  await s.check("wiersz w widoku książki: seria czeka");
  await s.page.context().setOffline(false);
  await s.page.waitForSelector("[data-notice]", { timeout: 40000 });
  await s.check("seria ruszyła sama i skończyła się komunikatem");
});
await scene("ksiazka-sprawdzanie-komunikat", book, async (s) => {
  // Seria dwóch rozdziałów kończy się, gdy autor jest już gdzie indziej.
  await openBookCheck(s);
  await s.tap("button", /^Rozdziały do sprawdzenia/);
  await s.tap("button", "Żadne");
  await s.page.locator('[role="dialog"] [role="checkbox"][aria-label^="2. "]').tap();
  await s.tap("button", "Sprawdź 1 rozdział");
  await s.tap("button", "Zamknij", 0);
  await s.go("#/dzis");
  await s.page.waitForSelector("[data-notice]", { timeout: 15000 });
  await s.check("komunikat o końcu serii z „Pokaż”");
  await s.go("#/ustawienia/urzadzenie");
  await s.page.getByText("Wyniki korekty i spójności").first().scrollIntoViewIfNeeded();
  await s.check("wyniki zachowane na urządzeniu");
  await s.page.getByRole("button", { name: "Usuń", exact: true }).first().tap();
  await s.check("pytanie przed usunięciem wyników");
});
await scene("ksiazka-sprawdzanie-prog", "#/ustawienia/claude", async (s) => {
  // Próg niższy niż górna granica szacunku i długi tytuł rozdziału na liście wyników.
  await s.fill("textbox", "Miesięczny próg wydatków na AI w dolarach", "1");
  await s.page.keyboard.press("Enter");
  await settle(s.page, 300);
  await s.go("#/w/kp1");
  await s.fill("textbox", "Tytuł tekstu", LONG_TITLE);
  await settle(s.page, 300);
  await s.go(book);
  await openBookCheck(s);
  await s.check("szacunek przy progu wydatków", { end: true });
  await s.tap("button", /^Sprawdź \d+ rozdział/);
  await checkEnded(s);
  await s.check("wyniki z długim tytułem", { end: true });
});

await scene("prog-wydatkow", "#/ustawienia/claude", async (s) => {
  const field = "Miesięczny próg wydatków na AI w dolarach";
  const amount = (value) => value.toFixed(2).replace(".", ",");
  // Koszt miesiąca w wersji pokazowej zależy od dnia, więc próg liczy się z kwoty na ekranie: dwa centy ponad
  // nią dają stan „blisko progu”, a jedno zapytanie (korekta kosztuje tu ponad trzy centy) go przekracza.
  // W pierwszych dniach miesiąca, zanim przykładowe zużycie urośnie, przed zapytaniem ostrzeżenia nie będzie.
  const spent = await s.page.evaluate(() => Number((document.body.textContent.match(/(\d+,\d\d)\sUSD\s·/)?.[1] ?? "0").replace(",", ".")));
  await s.fill("textbox", field, amount(spent + 0.02));
  await s.page.keyboard.press("Enter");
  await settle(s.page, 300);
  await s.check("próg tuż nad kosztem miesiąca", { end: true });
  await s.go("#/statystyki");
  await s.tap("radio", "AI");
  await s.check("statystyki Claude: blisko progu");
  await s.go("#/szukaj");
  await s.check("wyszukiwanie: notka o progu nad wynikami");
  await s.go("#/w/latarnik");
  await s.tap("button", "Korekta");
  await s.check("korekta: ostrzeżenie przed wysłaniem");
  await s.tap("button", "Sprawdź tekst");
  await settle(s.page, 2500);
  await s.check("korekta: próg przekroczony i komunikat u dołu");
  // Największy próg, jaki przyjmuje aplikacja, i odmowa z powodem.
  await s.go("#/ustawienia/claude");
  await s.fill("textbox", field, "100000");
  await s.page.keyboard.press("Enter");
  await settle(s.page, 300);
  await s.check("największy próg", { end: true });
  await s.fill("textbox", field, "0");
  await s.page.keyboard.press("Enter");
  await settle(s.page, 300);
  await s.check("zły próg: powód w komunikacie", { end: true });
});

await scene("czas-pisania", "#/statystyki", async (s) => {
  const panel = (id) => s.page.locator(`[data-testid="${id}"]`).evaluate((element) => element.closest("section").scrollIntoView({ block: "start" }));
  // 30 dni: pomiar zaczyna się w trakcie okresu, więc panel mówi, od którego dnia czas się liczy.
  await panel("stats-time");
  await s.check("30 dni: czas, tempo i wykres od pierwszego dnia pomiaru");
  // Zestawienie dzień po dniu: kolumna czasu z kreską tam, gdzie nikt nie mierzył.
  await s.tap("radio", "Dzień");
  await s.page.getByRole("radio", { name: "Dzień", exact: true }).evaluate((element) => element.closest("section").scrollIntoView({ block: "start" }));
  await s.check("zestawienie z kolumną czasu");
  // Cała historia: te same liczby, wykres dalej tylko od dnia pomiaru.
  await s.tap("radio", "Całość");
  await panel("stats-time");
  await s.check("całość: wykres od dnia pomiaru");
  // Zbiór, w którym nikt nie mierzył czasu: jedno zdanie zamiast zer.
  await s.tap("combobox", "Zbiór");
  await s.tap("option", "Sennik");
  await panel("time-empty");
  await s.check("zbiór bez pomiaru");
});

await scene("podsumowanie-roku", "#/statystyki", async (s) => {
  const year = await s.page.evaluate(() => new Date().getFullYear());
  // Lista lat w statystykach, potem rok bieżący: kafle, wykres miesięcy i zbiory.
  await s.page.locator('[data-testid="stats-years"]').evaluate((element) => element.closest("section").scrollIntoView({ block: "center" }));
  await s.check("statystyki: lata do otwarcia");
  await s.tap("link", `Podsumowanie roku ${year}`);
  await s.check("rok bieżący: kafle");
  await s.check("rok bieżący: wykres i zbiory", { end: true });
  // Lista lat w nagłówku i rok, w którym nic nie powstało.
  await s.tap("combobox", "Rok");
  await s.check("lista lat");
  await s.page.keyboard.press("Escape");
  await s.go("#/statystyki/1999");
  await s.check("rok bez pisania");
  await s.go(`#/statystyki/${year + 3}`);
  await s.check("rok, który nie nadszedł");
});

await scene("eksport-csv", "#/statystyki", async (s) => {
  const panel = (id) => s.page.locator(`[data-testid="${id}"]`).evaluate((element) => element.closest("section").scrollIntoView({ block: "center" }));
  // Plik dla arkusza stoi na końcu statystyk pisania; po zapisaniu komunikat mówi, jak plik się nazywa.
  await panel("csv-writing");
  await s.check("plik z pisaniem");
  await s.tap("button", "Pobierz plik CSV");
  await s.check("komunikat z nazwą pliku");
  // Zbiór i urządzenie naraz: najdłuższe zdanie o tym, co trafi do pliku.
  await s.tap("combobox", "Zbiór");
  await s.tap("option", "Poranne strony");
  await s.tap("combobox", "Urządzenie");
  await s.tap("option", "iPhone");
  await panel("csv-writing");
  await s.check("plik z jednego zbioru i urządzenia");
  // Teczka, w której od dwóch tygodni nic nie powstało: przycisk nieczynny i powód obok.
  await s.tap("combobox", "Zbiór");
  await s.tap("option", "Pomysły");
  await s.tap("radio", "7 dni");
  await panel("csv-writing");
  await s.check("nie ma czego zapisać");
  // Drugi plik: zużycie Claude.
  await s.tap("radio", "AI");
  await s.tap("radio", "30 dni");
  await panel("csv-claude");
  await s.check("plik ze zużyciem Claude");
});

await scene("przypomnienie", "#/ustawienia/pisanie", async (s) => {
  const field = s.page.getByLabel("Godzina przypomnienia");
  const show = () => field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  // Bez godziny: puste pole, nieczynny przycisk i zdanie o tym, co zrobić.
  await show();
  await s.check("bez godziny: przycisk nieczynny");
  await field.fill("07:30");
  await settle(s.page, 300);
  await show();
  await s.check("godzina wybrana");
  await s.tap("button", "Pobierz plik kalendarza");
  await s.check("komunikat z nazwą pliku");
  // Komunikat zasłania to, co pod nim, dopóki nie zniknie: dalszy stan mierzy się już bez niego. Przycisk
  // szukany jest po atrybucie, bo otwarte okno ustawień chowa resztę strony przed wyszukiwaniem po roli.
  await s.page.locator('[data-notice] button[aria-label="Zamknij komunikat"]').tap({ timeout: 4000 });
  await settle(s.page, 300);
  // Sześć dni wolnych: najdłuższe zdanie o tym, kiedy plik przypomni. Niedziela, wolna w przykładowej
  // bibliotece, schodzi pierwsza: z nią szósty dzień byłby siódmym, a tego aplikacja nie przyjmuje.
  for (const name of ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"]) {
    const item = s.page.getByRole("button", { name, exact: true });
    const pressed = (await item.getAttribute("aria-pressed")) === "true";
    if (pressed !== (name !== "niedziela")) await item.tap();
  }
  await settle(s.page, 300);
  await show();
  await s.check("sześć dni wolnych: najdłuższe zdanie", { end: true });
});
await scene("przypomnienie-zapamietane", "#/ustawienia/pisanie", async (s) => {
  // Godzina wybrana wcześniej na tym urządzeniu wraca po otwarciu aplikacji.
  await s.page.getByLabel("Godzina przypomnienia").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await s.check("godzina z pamięci urządzenia");
}, { storage: { "skryba.prefs": JSON.stringify({ reminder: "21:05" }) } });

// --- Komunikaty i stany szczególne ------------------------------------------------------------------------------
await scene("komunikat-w-tekscie", "#/w/sen1", async (s) => {
  await s.tap("button", "Więcej działań");
  await s.tap("menuitem", "Do kosza");
  await s.notice(LONG_NOTICE);
  await s.check("najdłuższy komunikat w dzienniku");
});
await scene("paleta", "#/", async (s) => {
  await s.page.keyboard.press("Control+k");
  await settle(s.page, 500);
  await s.check("szybkie przejście");
  await s.type("lat");
  await s.check("szybkie przejście: wyniki");
});
await scene("rozmiar-pisma", "#/w/latarnik", async (s) => {
  await s.check("najmniejsze pismo edytora");
}, { storage: { "skryba.prefs": JSON.stringify({ size: 15 }) } });
await scene("rozmiar-pisma-max", "#/w/latarnik", async (s) => {
  await s.check("największe pismo edytora", { end: true });
  await s.go("#/ustawienia/pisanie");
  await s.check("ustawienia pisania przy największym piśmie", { end: true });
}, { storage: { "skryba.prefs": JSON.stringify({ size: 24, width: 60, leading: 2.1, font: "mono" }) } });

await browser.close();
site.close();
console.log(`Sceny gotowe, nieudanych: ${failed}`);
process.exit(failed ? 1 : 0);

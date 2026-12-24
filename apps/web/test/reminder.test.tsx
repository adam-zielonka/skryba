import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { saveFile } from "../src/lib/download.ts";
import { DEFAULT_PREFS, getPrefs, setPrefs } from "../src/lib/prefs.ts";
import { button, click, created, draft, fakeServer, launch, settled, shutdown, sync, type, until } from "./harness.tsx";

// Pierwszy dzień przypomnienia liczy się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł
// aplikacji zbuduje swoje formaty dat, stąd ustawienie jeszcze przed importami.
const { disk } = vi.hoisted(() => {
  process.env.TZ = "Europe/Warsaw";
  return { disk: new Map<string, unknown>() };
});
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Plik nie trafia na dysk komputera z testami: test czyta to, co aplikacja chciała zapisać.
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  setPrefs(DEFAULT_PREFS);
  history.replaceState(null, "", location.pathname);
  vi.mocked(saveFile).mockClear();
  // Środa 4 marca 2026, 10:00 w Warszawie.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 4, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const HINT =
  "Skryba nie wysyła powiadomień, ale da plik dla kalendarza: otwórz go w telefonie albo na komputerze, a kalendarz będzie przypominał o pisaniu o wybranej godzinie w każdy dzień, który nie jest wolny. Po zmianie godziny albo dni wolnych pobierz plik jeszcze raz.";
const row = () => [...document.querySelectorAll("p")].find((p) => p.textContent === "Przypomnienie o pisaniu")?.parentElement?.parentElement ?? null;
const status = () => row()?.querySelector('[role="status"]')?.textContent ?? null;
const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Godzina przypomnienia"]');
const save = () => button("Pobierz plik kalendarza", row() ?? document);
const notice = () => sync.getState().notice?.text ?? null;
const weekday = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Dni wolne od pisania"] button')].find((item) => item.getAttribute("aria-label") === name) as HTMLButtonElement;

interface Saved {
  name: string;
  type: string;
  raw: string;
}

/** Ostatni plik, który aplikacja zapisała, przeczytany tak, jak leżałby na dysku. */
async function last(): Promise<Saved> {
  const call = vi.mocked(saveFile).mock.calls.at(-1);
  if (!call) throw new Error("Aplikacja nie zapisała żadnego pliku");
  const [name, blob] = call;
  return { name, type: blob.type, raw: new TextDecoder("utf-8", { ignoreBOM: true }).decode(await blob.arrayBuffer()) };
}
/** Wartości pola po złożeniu wierszy, które plik połamał: tak czyta je kalendarz. */
const value = (file: Saved, name: string) =>
  file.raw
    .replace(/\r\n /g, "")
    .split("\r\n")
    .filter((line) => line.startsWith(`${name}:`))
    .map((line) => line.slice(name.length + 1));

async function openSettings(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, "#/ustawienia/pisanie");
  await until(() => field() !== null, "pole godziny przypomnienia");
}

test("ustawienia: przypomnienie daje plik dopiero z godziną, a plik niesie ją i zaczyna się, gdy jeszcze nie minęła", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."));
  await openSettings(server);

  // Nic nie wybrano: pole jest puste, przycisk nieczynny, a obok stoi, co zrobić.
  expect(row()?.textContent).toContain(HINT);
  expect(field()?.value).toBe("");
  expect(status()).toBe("Wybierz godzinę przypomnienia.");
  expect(save().disabled).toBe(true);
  await click(save());
  expect(saveFile).not.toHaveBeenCalled();

  await type(field(), "07:30");
  expect(status()).toBe("W pliku: o 7:30, codziennie.");
  expect(save().disabled).toBe(false);
  await click(save());
  expect(saveFile).toHaveBeenCalledTimes(1);
  let file = await last();
  expect(file.name).toBe("skryba-przypomnienie.ics");
  expect(file.type).toBe("text/calendar;charset=utf-8");
  expect(file.raw.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
  expect(file.raw.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n")).toBe(true);
  expect(file.raw.replaceAll("\r\n", "")).not.toContain("\n");
  // Plik kalendarza nie ma znacznika BOM: kalendarze czytają pierwszy wiersz dosłownie.
  expect(file.raw.charCodeAt(0)).toBe("B".charCodeAt(0));
  // Jest środa 10:00, więc 7:30 już minęła: pierwsze przypomnienie jutro, o 7:30 bez strefy.
  expect(value(file, "DTSTART")).toEqual(["20260305T073000"]);
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"]);
  expect(value(file, "DTSTAMP")).toEqual(["20260304T090000Z"]);
  expect(value(file, "UID")).toEqual(["przypomnienie-o-pisaniu@skryba"]);
  expect(value(file, "SUMMARY")).toEqual(["Pora pisania"]);
  expect(value(file, "DESCRIPTION")).toEqual(["Przypomnienie ze Skryby: codziennie.", "Pora pisania"]);
  expect(file.raw).toContain("BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Pora pisania\r\nTRIGGER:PT0S\r\nEND:VALARM\r\n");
  expect(notice()).toBe("Przypomnienie o pisaniu jest w pliku skryba-przypomnienie.ics. Otwórz go, żeby dodać je do kalendarza.");

  // Godzina, która dziś jeszcze przed autorem: przypomnienie zaczyna się dziś.
  await type(field(), "19:05");
  expect(status()).toBe("W pliku: o 19:05, codziennie.");
  await click(save());
  file = await last();
  expect(value(file, "DTSTART")).toEqual(["20260304T190500"]);
  // Ten sam identyfikator: kalendarz podmieni wcześniejsze przypomnienie zamiast dodać drugie.
  expect(value(file, "UID")).toEqual(["przypomnienie-o-pisaniu@skryba"]);

  // Północ i godzina tuż przed nią.
  await type(field(), "00:00");
  expect(status()).toBe("W pliku: o 0:00, codziennie.");
  await click(save());
  expect(value(await last(), "DTSTART")).toEqual(["20260305T000000"]);

  // Wyczyszczone pole: znów nie ma z czego zrobić pliku.
  await type(field(), "");
  expect(status()).toBe("Wybierz godzinę przypomnienia.");
  expect(save().disabled).toBe(true);
  await click(save());
  expect(saveFile).toHaveBeenCalledTimes(3);

  // Godzina i plik zostają na urządzeniu: do biblioteki i na serwer nic nie poszło.
  await settled();
  expect(server.posted).toEqual([]);
});

test("ustawienia: przypomnienie omija dni wolne, także zmienione przed chwilą tu albo na innym urządzeniu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."), draft("prefs.set", { freeDays: [5, 6] }, "telefon", "2026-03-01T08:00:00.000Z"));
  await openSettings(server);
  await type(field(), "07:30");
  expect(status()).toBe("W pliku: o 7:30, w każdy dzień poza sobotą i niedzielą.");
  await click(save());
  let file = await last();
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"]);
  expect(value(file, "DTSTART")).toEqual(["20260305T073000"]);
  expect(value(file, "DESCRIPTION")[0]).toBe("Przypomnienie ze Skryby: w każdy dzień poza sobotą i niedzielą.");

  // Autor dokłada czwartek tuż nad przypomnieniem: zdanie o pliku zmienia się od razu, a jutro (czwartek) odpada.
  await click(weekday("czwartek"));
  await until(() => status()?.includes("czwartkiem") === true, "czwartek w zdaniu o pliku");
  expect(status()).toBe("W pliku: o 7:30, w każdy dzień poza czwartkiem, sobotą i niedzielą.");
  await click(save());
  file = await last();
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=MO,TU,WE,FR"]);
  expect(value(file, "DTSTART")).toEqual(["20260306T073000"]);
  // Przecinek w opisie ma w pliku ukośnik, bo sam rozdziela wartości.
  expect(value(file, "DESCRIPTION")[0]).toBe("Przypomnienie ze Skryby: w każdy dzień poza czwartkiem\\, sobotą i niedzielą.");

  // Inne urządzenie zostawia wolną samą środę: dzisiaj odpada, choćby godzina była jeszcze przed autorem.
  await server.remote(draft("prefs.set", { freeDays: [2] }, "telefon"));
  await until(() => status()?.includes("środą") === true, "środa z telefonu");
  await type(field(), "21:00");
  expect(status()).toBe("W pliku: o 21:00, w każdy dzień poza środą.");
  await click(save());
  file = await last();
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=MO,TU,TH,FR,SA,SU"]);
  expect(value(file, "DTSTART")).toEqual(["20260305T210000"]);

  // Dni wolne zniesione na innym urządzeniu: przypomnienie codziennie, od dziś.
  await server.remote(draft("prefs.set", { freeDays: null }, "telefon"));
  await until(() => status()?.includes("codziennie") === true, "zniesione dni wolne");
  expect(status()).toBe("W pliku: o 21:00, codziennie.");
  await click(save());
  file = await last();
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"]);
  expect(value(file, "DTSTART")).toEqual(["20260304T210000"]);
});

test("ustawienia: sześć dni wolnych daje przypomnienie w jeden dzień tygodnia, z każdym wierszem pliku w 75 bajtach", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."), draft("prefs.set", { freeDays: [0, 1, 2, 3, 4, 5] }, "telefon", "2026-03-01T08:00:00.000Z"));
  await openSettings(server);
  await type(field(), "18:00");
  expect(status()).toBe("W pliku: o 18:00, w każdy dzień poza poniedziałkiem, wtorkiem, środą, czwartkiem, piątkiem i sobotą.");
  await click(save());
  const file = await last();
  expect(value(file, "RRULE")).toEqual(["FREQ=WEEKLY;BYDAY=SU"]);
  // Najbliższa niedziela.
  expect(value(file, "DTSTART")).toEqual(["20260308T180000"]);
  const lines = file.raw.split("\r\n").slice(0, -1);
  expect(Math.max(...lines.map((line) => new TextEncoder().encode(line).length))).toBeLessThanOrEqual(75);
  expect(lines.filter((line) => line.startsWith(" ")).length).toBeGreaterThan(0);
});

test("godzina przypomnienia zostaje na urządzeniu, a śmieć z pamięci przeglądarki nie staje się godziną", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."));
  await openSettings(server);
  await type(field(), "06:45");
  expect(getPrefs().reminder).toBe("06:45");
  expect(JSON.parse(localStorage.getItem("skryba.prefs") ?? "{}").reminder).toBe("06:45");
  // Po ponownym otwarciu aplikacji pole pamięta godzinę.
  await shutdown();
  await openSettings(server);
  expect(field()?.value).toBe("06:45");
  expect(status()).toBe("W pliku: o 6:45, codziennie.");
  expect(save().disabled).toBe(false);
  await shutdown();

  // Świeżo wczytana aplikacja czyta pamięć urządzenia od nowa: godzina z sekundami traci sekundy…
  const reread = async (stored: unknown) => {
    localStorage.setItem("skryba.prefs", JSON.stringify(stored));
    vi.resetModules();
    return (await import("../src/lib/prefs.ts")).getPrefs();
  };
  expect((await reread({ reminder: "07:30:15" })).reminder).toBe("07:30");
  // …a to, co godziną nie jest, zostaje bez godziny i nie psuje reszty ustawień.
  for (const junk of ["25:00", "7:30", "rano", 730, null, { hour: 7 }, ["07:30"]]) {
    const prefs = await reread({ reminder: junk, size: 20 });
    expect(prefs.reminder).toBe("");
    expect(prefs.size).toBe(20);
  }
  expect((await reread({ size: 20 })).reminder).toBe("");
});

test("ustawienia urządzenia wracają po ponownym otwarciu aplikacji, a wartości spoza zakresu wracają do granic", async () => {
  const reread = async (stored: unknown) => {
    if (stored === undefined) localStorage.removeItem("skryba.prefs");
    else localStorage.setItem("skryba.prefs", typeof stored === "string" ? stored : JSON.stringify(stored));
    vi.resetModules();
    return (await import("../src/lib/prefs.ts")).getPrefs();
  };
  // To, co autor wybrał, zanim zamknął aplikację: paleta, krój, rozmiar, szerokość, interlinia i przełączniki.
  expect(await reread({ palette: "morze", font: "mono", size: 22, width: 50, leading: 1.9, spellcheck: false, typography: false, reminder: "06:45" })).toEqual({
    palette: "morze",
    font: "mono",
    size: 22,
    width: 50,
    leading: 1.9,
    spellcheck: false,
    typography: false,
    reminder: "06:45",
  });
  // Starszy zapis bez nowszych pól: reszta zostaje domyślna.
  expect(await reread({ palette: "wrzos" })).toEqual({ ...DEFAULT_PREFS, palette: "wrzos" });
  // Wartości, których aplikacja nie zna albo które wychodzą poza suwak.
  expect(await reread({ palette: "tęcza", font: "gotyk", size: 99, width: 1, leading: "duża" })).toEqual({ ...DEFAULT_PREFS, size: 24, width: 32 });
  // Pusta pamięć i zepsuty zapis: ustawienia domyślne, bez błędu.
  expect(await reread(undefined)).toEqual(DEFAULT_PREFS);
  expect(await reread("{nie json")).toEqual(DEFAULT_PREFS);
});

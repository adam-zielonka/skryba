import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { formatFullDate } from "../src/lib/meta.ts";
import { resetTypography, setPrefs } from "../src/lib/prefs.ts";
import { RESTART_MS, VOICE_WAIT_MS, speechPrefs } from "../src/lib/speech.ts";
import { SAMANTHA, SIECIOWY, ZOSIA, fakeSpeech, removeSpeech } from "./fake-speech.ts";
import { button, choose, click, created, draft, fakeServer, hasButton, key, menu, openWork, select, shown, shutdown, until, wait } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

let scrolled: Element[] = [];

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  scrolled = [];
  // Przeglądarka w testach nie przewija: zapisujemy, który akapit widok chciał pokazać.
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this);
  };
});

afterEach(async () => {
  await shutdown();
  removeSpeech();
  resetTypography();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.restoreAllMocks();
});

const layer = () => document.querySelector<HTMLElement>('[role="dialog"]');
const article = () => layer()?.querySelector<HTMLElement>("article");
const bar = () => layer()?.querySelector<HTMLElement>("footer");
/** Akapity wyróżnione jako właśnie czytane. */
const lit = () => [...(layer()?.querySelectorAll<HTMLElement>("[data-now]") ?? [])].map((element) => element.textContent?.replaceAll("\u00a0", " "));
const openReading = async () => {
  await menu(button("Więcej działań"), "Widok do czytania");
  await until(() => layer() !== null, "widok do czytania");
};
/** Głos coś zgłasza: zmiana stanu przechodzi przez Reacta. */
const voiceDoes = (what: () => void) => act(async () => what());

const SCENA = '## Dworzec\n\nLena **liczy** wtorki. Potem zamyka `kantor` - "na dobre"...\n\n***\n\n- chleb\n- _mleko_\n\n> Cytat z listu.\n';

function folder(text = SCENA) {
  const server = fakeServer();
  server.seed(created("s", "Scena", text, { shelf: "Opowiadania" }));
  return server;
}

test("widok do czytania: proza złożona jak w pliku, z datą wpisu, bez narzędzi edytora i pismem z ustawień urządzenia", async () => {
  fakeSpeech().install();
  setPrefs({ font: "sans", size: 21, width: 38, leading: 1.9 });
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Dziennik", kind: "journal" }), created("d", "Kantor", SCENA, { shelf: "Dziennik", date: "2026-02-09", time: "07:40", place: "Kraków, Planty" }));
  await openWork(server.backend, "d");
  await openReading();

  // Nagłówek jak w pobranym pliku: data przed tytułem, pod nią godzina i miejsce.
  expect(article()?.querySelector("h1")?.textContent).toBe(`${formatFullDate("2026-02-09")} – Kantor`);
  expect(article()?.querySelector("h1 + p")?.textContent).toBe("07:40 · Kraków, Planty");
  // Proza zamiast znaczników, z polską typografią.
  expect(article()?.querySelector("h3")?.textContent).toBe("Dworzec");
  expect(article()?.querySelector("strong")?.textContent).toBe("liczy");
  expect([...(article()?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual(["chleb", "mleko"]);
  expect(article()?.querySelector("blockquote")?.textContent).toBe("Cytat z\u00a0listu.");
  expect(article()?.querySelector(".scene")?.textContent).toBe("* * *");
  expect(article()?.textContent).toContain("Potem zamyka `kantor` – „na dobre”…");
  for (const mark of ["#", "**", "_mleko_", "> "]) expect(article()?.textContent).not.toContain(mark);

  // Ustawienia składu z tego urządzenia: pismo, rozmiar, szerokość kolumny, interlinia.
  expect(article()?.style.fontFamily).toBe("var(--editor-font)");
  expect(article()?.style.fontSize).toBe("var(--editor-size)");
  expect(article()?.style.maxWidth).toBe("var(--editor-width)");
  expect(article()?.style.lineHeight).toBe("var(--editor-leading)");
  const root = document.documentElement.style;
  expect([root.getPropertyValue("--editor-font"), root.getPropertyValue("--editor-size"), root.getPropertyValue("--editor-width"), root.getPropertyValue("--editor-leading")]).toEqual(["var(--font-sans)", "21px", "38rem", "1.9"]);

  // Bez narzędzi edytora: w widoku jest powrót i czytanie na głos, nic więcej.
  expect(layer()?.querySelector(".cm-editor, input, textarea, [contenteditable]")).toBeNull();
  expect([...(layer()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim())).toEqual(["Wróć do pisania", "Czytaj na głos", "tempo 0,75×", "tempo 1×", "tempo 1,25×", "tempo 1,5×", "tempo 2×"]);

  await click(button("Wróć do pisania"));
  await until(() => layer() === null, "powrót do edytora");
  expect(shown()).toBe(SCENA);
  // Czytanie niczego nie zmienia i niczego nie wysyła.
  expect(server.posted).toEqual([]);
});

test("czytaj na głos: start, wstrzymanie, wznowienie, tempo, zatrzymanie; czytany akapit jest wyróżniony i przewinięty", async () => {
  const speech = fakeSpeech();
  speech.install();
  const server = folder();
  await openWork(server.backend, "s");
  // Słowa wpisane przed chwilą, jeszcze niezapisane, też są w widoku.
  await select(shown().length);
  await key("\nDopisane teraz.\n");
  await openReading();
  expect(article()?.textContent).toContain("Dopisane teraz.");
  expect(bar()?.textContent).toContain("Czyta głos tego urządzenia (Zosia), od akapitu u góry ekranu. Tekst nie trafia do Claude ani na serwer.");
  expect(lit()).toEqual([]);

  await click(button("Czytaj na głos"));
  expect(speech.calls).toEqual(["speak:Scena"]);
  expect(speech.last()).toMatchObject({ lang: "pl-PL", rate: 1, voice: { name: "Zosia" } });
  expect(lit()).toEqual(["Scena"]);
  expect(scrolled.at(-1)).toBe(article()?.querySelector("h1"));
  expect(hasButton("Czytaj na głos")).toBe(false);
  expect(hasButton("Wstrzymaj") && hasButton("Zatrzymaj")).toBe(true);
  // Notka o prywatności stoi przy przycisku, zanim czytanie ruszy; w trakcie ustępuje miejsca tekstowi.
  expect(bar()?.textContent).not.toContain("Czyta głos tego urządzenia");

  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("Dworzec");
  expect(lit()).toEqual(["Dworzec"]);
  await voiceDoes(() => speech.end());
  // Znaczniki nie są czytane, a typografia zostaje: cudzysłowy, półpauza, wielokropek.
  expect(speech.last().text).toBe("Lena liczy wtorki. Potem zamyka kantor – „na dobre”…");
  expect(lit()).toEqual(["Lena liczy wtorki. Potem zamyka `kantor` – „na dobre”…"]);
  expect(scrolled.at(-1)).toBe(article()?.querySelector("p:not(.scene)")?.parentElement);

  // Wstrzymanie w połowie zdania i wznowienie od słowa, na którym głos stanął.
  await voiceDoes(() => speech.boundary(5));
  await click(button("Wstrzymaj"));
  expect(speech.calls.at(-1)).toBe("cancel");
  expect(hasButton("Wznów") && hasButton("Zatrzymaj")).toBe(true);
  expect(lit()).toEqual(["Lena liczy wtorki. Potem zamyka `kantor` – „na dobre”…"]);
  await click(button("Wznów"));
  expect(speech.last().text).toBe("liczy wtorki. Potem zamyka kantor – „na dobre”…");

  // Tempo zmienia się w trakcie czytania i zostaje na urządzeniu.
  await voiceDoes(() => speech.boundary(6));
  await click(button("tempo 1,5×"));
  await wait(RESTART_MS + 60);
  expect(speech.last()).toMatchObject({ text: "wtorki. Potem zamyka kantor – „na dobre”…", rate: 1.5 });
  expect(speechPrefs().rate).toBe(1.5);
  expect(button("tempo 1,5×").getAttribute("aria-checked") ?? button("tempo 1,5×").getAttribute("aria-pressed")).toBe("true");

  // Przerwa między scenami jest ciszą; pozycje listy idą osobno, wyróżniona jest cała lista.
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("chleb");
  expect(lit()).toEqual(["chlebmleko"]);
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("mleko");
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("Cytat z listu.");
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("Dopisane teraz.");
  // Koniec tekstu: przycisk wraca, wyróżnienie znika.
  await voiceDoes(() => speech.end());
  expect(hasButton("Czytaj na głos")).toBe(true);
  expect(hasButton("Zatrzymaj")).toBe(false);
  expect(lit()).toEqual([]);
  for (const text of speech.texts()) expect(text).not.toMatch(/[#*_`>]/);

  // Zatrzymanie w trakcie.
  await click(button("Czytaj na głos"));
  expect(speech.last()).toMatchObject({ text: "Scena", rate: 1.5 });
  await click(button("Zatrzymaj"));
  expect(speech.calls.at(-1)).toBe("cancel");
  expect(lit()).toEqual([]);
  expect(hasButton("Czytaj na głos")).toBe(true);

  // Zamknięcie widoku w trakcie czytania ucisza głos.
  await click(button("Czytaj na głos"));
  const spokenBefore = speech.spoken.length;
  await click(button("Wróć do pisania"));
  await until(() => layer() === null, "powrót do edytora");
  expect(speech.calls.at(-1)).toBe("cancel");
  await voiceDoes(() => speech.end());
  expect(speech.spoken).toHaveLength(spokenBefore);
  // Na serwer poszło najwyżej to, co autor sam wpisał; nic o czytaniu.
  expect(server.posted.every((event) => event.type === "work.revised")).toBe(true);
});

test("czytanie zaczyna się od akapitu, który widać u góry ekranu", async () => {
  const speech = fakeSpeech();
  speech.install();
  const server = folder("Pierwszy akapit.\n\nDrugi akapit.\n\n***\n\nTrzeci akapit.\n\nCzwarty akapit.\n");
  await openWork(server.backend, "s");
  await openReading();
  const scroller = layer()?.querySelector<HTMLElement>('[role="region"]') as HTMLElement;
  // Autor przewinął tekst: nagłówek i dwa pierwsze akapity są nad górną krawędzią, przerwa między scenami na niej.
  Object.defineProperty(scroller, "scrollTop", { value: 640, configurable: true });
  const bottoms: Record<string, number> = { "-2": -400, "0": -200, "1": 40, "2": 110, "3": 260, "4": 420 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(this: Element) {
    const bottom = this === scroller ? 900 : (bottoms[(this as HTMLElement).dataset?.read ?? ""] ?? 0);
    return { top: this === scroller ? 100 : bottom - 60, bottom, left: 0, right: 300, width: 300, height: 60, x: 0, y: 0, toJSON: () => ({}) };
  });
  await click(button("Czytaj na głos"));
  // Blok 2 to przerwa między scenami, która nic nie mówi: głos zaczyna od następnego akapitu.
  expect(speech.texts()).toEqual(["Trzeci akapit."]);
  expect(lit()).toEqual(["Trzeci akapit."]);
});

test("urządzenie bez syntezy mowy albo bez polskiego głosu: zamiast przycisku jedno zdanie wyjaśnienia", async () => {
  removeSpeech();
  const server = folder();
  await openWork(server.backend, "s");
  await openReading();
  expect(bar()?.textContent).toBe("Ta przeglądarka nie ma syntezy mowy, więc nie przeczyta tu tekstu na głos.");
  expect(hasButton("Czytaj na głos")).toBe(false);
  await click(button("Wróć do pisania"));
  await until(() => layer() === null, "powrót do edytora");

  // Synteza jest, ale lista głosów przychodzi po chwili i nie ma w niej polskiego.
  const speech = fakeSpeech([]);
  speech.install();
  await openReading();
  expect(bar()).toBeNull();
  await voiceDoes(() => speech.setVoices([SAMANTHA]));
  expect(bar()).toBeNull();
  await wait(VOICE_WAIT_MS + 150);
  expect(bar()?.textContent).toBe("To urządzenie nie ma polskiego głosu, więc nie przeczyta tu tekstu na głos; głos dodaje się w ustawieniach systemu.");
  expect(hasButton("Czytaj na głos")).toBe(false);

  // Głos doinstalowany przy otwartym widoku: przycisk się pojawia.
  await voiceDoes(() => speech.setVoices([SAMANTHA, ZOSIA]));
  expect(hasButton("Czytaj na głos")).toBe(true);
  await click(button("Czytaj na głos"));
  expect(speech.last()).toMatchObject({ text: "Scena", voice: { name: "Zosia" } });
});

test("kilka polskich głosów: wybór głosu zostaje na urządzeniu, a głos przez internet jest nazwany po imieniu", async () => {
  const speech = fakeSpeech([SIECIOWY, SAMANTHA, ZOSIA]);
  speech.install();
  const server = folder();
  await openWork(server.backend, "s");
  await openReading();
  const voice = () => layer()?.querySelector<HTMLElement>('[role="combobox"]');
  // Domyślnie głos, który działa na urządzeniu.
  expect(voice()?.textContent).toBe("Zosia");
  // Nazwa głosu stoi na liście wyboru, więc zdanie obok jej nie powtarza.
  expect(bar()?.textContent).toContain("Czyta głos tego urządzenia, od akapitu u góry ekranu. Tekst nie trafia do Claude ani na serwer.");

  await click(button("Czytaj na głos"));
  expect(speech.last().voice?.name).toBe("Zosia");
  await voiceDoes(() => speech.boundary(0));
  await choose(voice(), "Polski sieciowy (przez internet)");
  await wait(RESTART_MS + 60);
  expect(speech.last()).toMatchObject({ text: "Scena", voice: { name: "Polski sieciowy" } });
  expect(speechPrefs().voice).toBe("voice:Polski sieciowy");
  await click(button("Zatrzymaj"));
  expect(bar()?.textContent).toContain(
    "Czytanie zaczyna się od akapitu u góry ekranu. Ten głos może działać przez internet: wtedy przeglądarka wysyła czytany tekst jego dostawcy. Do Claude ani na serwer Skryby tekst nie trafia.",
  );

  // Lista głosów przychodzi jeszcze raz z tymi samymi głosami: czytanie się nie zacina.
  await click(button("Czytaj na głos"));
  const count = speech.spoken.length;
  await voiceDoes(() => speech.setVoices([SIECIOWY, SAMANTHA, ZOSIA]));
  await wait(RESTART_MS + 60);
  expect(speech.spoken).toHaveLength(count);

  // Wybór wraca przy następnym otwarciu widoku.
  await click(button("Wróć do pisania"));
  await until(() => layer() === null, "powrót do edytora");
  await openReading();
  expect(voice()?.textContent).toBe("Polski sieciowy (przez internet)");
});

test("jedyny polski głos działa przez internet: zdanie przy przycisku mówi o tym z nazwy", async () => {
  fakeSpeech([SIECIOWY]).install();
  const server = folder();
  await openWork(server.backend, "s");
  await openReading();
  expect(layer()?.querySelector('[role="combobox"]')).toBeNull();
  expect(bar()?.textContent).toContain(
    "Czyta głos Polski sieciowy, od akapitu u góry ekranu. Ten głos może działać przez internet: wtedy przeglądarka wysyła czytany tekst jego dostawcy. Do Claude ani na serwer Skryby tekst nie trafia.",
  );
});

test("głos zawodzi w trakcie: autor widzi dlaczego i może zacząć jeszcze raz", async () => {
  const speech = fakeSpeech();
  speech.install();
  const server = folder();
  await openWork(server.backend, "s");
  await openReading();
  await click(button("Czytaj na głos"));
  await voiceDoes(() => speech.fail("synthesis-failed"));
  expect(layer()?.querySelector('[role="alert"]')?.textContent).toBe("Głos urządzenia przerwał czytanie. Spróbuj jeszcze raz albo wybierz inny głos.");
  expect(lit()).toEqual([]);
  await click(button("Czytaj na głos"));
  expect(layer()?.querySelector('[role="alert"]')).toBeNull();
  expect(speech.spoken).toHaveLength(2);
});

test("pusty tekst i tekst z samych znaczników: nie ma czego czytać, więc nie ma przycisku", async () => {
  fakeSpeech().install();
  const server = fakeServer();
  server.seed(created("pusty", "", "", { shelf: "Opowiadania" }), created("przerwa", "Tylko przerwa", "***\n", { shelf: "Opowiadania" }));
  await openWork(server.backend, "pusty");
  await openReading();
  expect(article()?.textContent).toBe("Ten tekst jest jeszcze pusty.");
  expect(article()?.querySelector("h1")).toBeNull();
  expect(bar()).toBeNull();
  await click(button("Wróć do pisania"));
  await until(() => layer() === null, "powrót do edytora");
  await shutdown();

  await openWork(server.backend, "przerwa");
  await openReading();
  expect(article()?.querySelector("h1")?.textContent).toBe("Tylko przerwa");
  expect(article()?.querySelector(".scene")?.textContent).toBe("* * *");
  expect(bar()).toBeNull();
});

test("przypisy, uwagi i obrazy w widoku do czytania: numer prowadzi do przypisu i z powrotem, a głos czyta same zdania", async () => {
  const speech = fakeSpeech();
  speech.install();
  const mapa = "a1".repeat(32);
  const server = folder(`Kantor zamknięto[^zima] rano. %% sprawdzić datę %%\n\n![Mapa portu](skryba:obraz/${mapa})\n\nPotem padał śnieg[^zima].\n\n[^zima]: Według dziennika portu.\n`);
  await openWork(server.backend, "s");
  await openReading();
  expect(article()?.textContent).not.toContain("sprawdzić datę");
  expect(article()?.querySelector("figure img, img")?.getAttribute("alt")).toBe("Mapa portu");

  // Odsyłacz i przypis stoją w osobnych ramkach akapitów, a prowadzą do siebie.
  const refs = [...(article()?.querySelectorAll<HTMLElement>(".fn-ref") ?? [])];
  expect(refs.map((item) => item.textContent)).toEqual(["1", "1"]);
  const note = article()?.querySelector<HTMLElement>(".footnotes li");
  expect(note?.textContent).toContain("Według dziennika portu.");
  expect(note?.closest("[data-read]")).not.toBe(refs[0]?.closest("[data-read]"));
  await click(refs[1] as HTMLElement);
  expect(scrolled.at(-1)).toBe(note);
  expect(document.activeElement).toBe(note);
  await click(note?.querySelector(".fn-back") as HTMLElement);
  // Powrót prowadzi do pierwszego odsyłacza.
  expect(scrolled.at(-1)).toBe(refs[0]);

  await click(button("Czytaj na głos"));
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("Kantor zamknięto rano.");
  await voiceDoes(() => speech.end());
  expect(speech.last().text).toBe("Potem padał śnieg.");
  expect(lit()).toEqual(["Potem padał śnieg1."]);
  await voiceDoes(() => speech.end());
  // Po ostatnim zdaniu cisza: przypisy czeka się czytać oczami.
  expect(speech.last().text).toBe("Potem padał śnieg.");
  expect(hasButton("Czytaj na głos")).toBe(true);
});

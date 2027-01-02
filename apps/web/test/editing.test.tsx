import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, DEFAULT_COMPILE, type Library, apply, compileHtml, compileMarkdown, emptyLibrary, shelfViews, validate } from "@skryba/core";
import { saveOpenWork } from "../src/lib/actions.ts";
import { getPrefs, setPrefs } from "../src/lib/prefs.ts";
import { nextDoubt } from "../src/components/SourcePanel.tsx";
import { collectionSource, incipitOf, journalSource, workSource } from "../src/views/Compile.tsx";
import { button, click, created, draft, fakeServer, hasButton, host, key, launch, menu, openWork, page, press, select, settled, shown, shutdown, sync, type, until, view, visit, wait } from "./harness.tsx";

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Przeglądarka zapisałaby plik na dysku autora; test sprawdza, co do niej trafiło.
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const TEXT = "Latarnik liczył fale.";
const counts = () => host.querySelector('[data-testid="counts"]')?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));
const revisions = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "work.revised");
const ctrlS = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
/** Autozapis bez czekania na chwilę ciszy: tak samo zapisuje edytor, gdy o bieżącą treść prosi kopia biblioteki. */
const autosave = () => act(async () => saveOpenWork());

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function libraryOf(events: AnyDraftEvent[]): Library {
  return events.reduce((lib, event) => {
    expect(validate(lib, event, false)).toBeNull();
    return apply(lib, event);
  }, emptyLibrary());
}

test("stopka podaje słowa, znaki i strony znormalizowane, a przy zaznaczeniu — samo zaznaczenie", async () => {
  const server = fakeServer();
  // 600 słów po pięć liter: 3599 znaków ze spacjami, czyli dwie strony po 1800 znaków.
  server.seed(created("a", "Długi", Array.from({ length: 600 }, () => "abcde").join(" ")), created("b", "Krótki", `${TEXT}\n\nZapisywał je.`));
  await openWork(server.backend, "a");
  expect(counts()).toMatch(/^600 słów · 3\s?599 znaków · 2 strony$/);

  await select(0, 11);
  await until(() => counts().startsWith("Zaznaczono"), "liczba słów zaznaczenia");
  expect(counts()).toBe("Zaznaczono: 2 słowa · 11 znaków");
  await select(0);
  await until(() => !counts().startsWith("Zaznaczono"), "powrót do liczb całego tekstu");

  // Koniec wiersza nie jest znakiem, a tekst krótszy niż dziesiąta część strony stron nie pokazuje.
  await visit("#/w/b");
  await until(() => shown().startsWith(TEXT), "drugi tekst w edytorze");
  expect(counts()).toBe("5 słów · 34 znaki");
});

test("Ctrl+S zapisuje wersję od razu, a autor może ją nazwać", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await typeAt(TEXT.length, " Zapisywał je w zeszycie.");
  expect(revisions(server)).toHaveLength(0);

  const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => void window.dispatchEvent(event));
  // Przeglądarka nie zapisuje strony do pliku, a wersja wychodzi bez czekania na autozapis.
  expect(event.defaultPrevented).toBe(true);
  await until(() => revisions(server).length === 1, "wysyłka wersji");
  expect(page()).toContain("Zapisano wersję.");
  await settled();
  expect(server.library().works.a?.text).toBe(`${TEXT} Zapisywał je w zeszycie.`);

  await click(button("Nazwij wersję"));
  await type(document.querySelector("#version-name"), "pierwsza pełna wersja");
  await click(button("Zapisz nazwę"));
  await settled();
  const labeled = server.log.filter((stored) => stored.type === "revision.labeled").map((stored) => stored.payload);
  expect(labeled).toEqual([{ workId: "a", revisionId: server.library().works.a?.headRevisionId, label: "pierwsza pełna wersja" }]);

  // Drugi raz bez zmian: nic nie wychodzi, a autor dostaje odpowiedź, że wszystko jest zapisane.
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await until(() => page().includes("Wszystko jest już zapisane."), "odpowiedź na zapis bez zmian");
  expect(revisions(server)).toHaveLength(1);
});

test("wersja zapisana na życzenie zostaje osobną wersją, choć nie zdążyła wyjść, zanim przyszedł autozapis", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await server.link("offline");
  const saved = `${TEXT} Akapit, który autor zaraz skreśli.`;
  await typeAt(TEXT.length, saved.slice(TEXT.length));
  await ctrlS();
  expect(page()).toContain("Zapisano wersję.");

  // Autor skreśla akapit, ufając zapisanej wersji, i pisze dalej; potem przychodzi autozapis.
  await act(async () => view()?.dispatch({ changes: { from: TEXT.length, to: saved.length, insert: " Nowe zakończenie." }, userEvent: "input.type" }));
  await autosave();
  await click(button("Nazwij wersję"));
  await type(document.querySelector("#version-name"), "przed skreśleniem");
  await click(button("Zapisz nazwę"));

  await server.link("online");
  await settled();
  expect(server.history("a").map((version) => version.text)).toEqual([TEXT, saved, `${TEXT} Nowe zakończenie.`]);
  // Nazwa trafia w wersję, którą autor zapisał, a nie w próżnię.
  const kept = server.log.find((stored) => stored.type === "work.revised" && stored.payload.text === saved);
  const labeled = server.log.filter((stored) => stored.type === "revision.labeled").map((stored) => stored.payload);
  expect(labeled).toEqual([{ workId: "a", revisionId: kept?.type === "work.revised" ? kept.payload.revisionId : "", label: "przed skreśleniem" }]);
});

test("zapis na życzenie bez zmian chroni autozapis, który jeszcze nie wyszedł", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await server.link("offline");
  await typeAt(TEXT.length, " Raz.");
  await autosave();
  // Nic nowego od autozapisu, więc Ctrl+S niczego nie dopisuje, ale to, co autor uznał za zapisane, ma zostać wersją.
  await ctrlS();
  expect(page()).toContain("Wszystko jest już zapisane.");
  await typeAt(shown().length, " Dwa.");
  await autosave();
  await server.link("online");
  await settled();
  expect(server.history("a").map((version) => version.text)).toEqual([TEXT, `${TEXT} Raz.`, `${TEXT} Raz. Dwa.`]);
});

test("Ctrl+S przy otwartym oknie niczego nie udaje, a komunikat o zapisie znika razem z tekstem", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT), created("b", "Drugi", "Inny tekst."));
  await openWork(server.backend, "a");
  await menu(more(), "Szczegóły");
  expect(dialog()).toBeTruthy();
  const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => void window.dispatchEvent(event));
  // Przeglądarka dalej nie zapisuje strony do pliku, ale skrót nie mówi, że zapisał pola okna.
  expect(event.defaultPrevented).toBe(true);
  expect(page()).not.toContain("Wszystko jest już zapisane.");
  await click(button(/^(Close|Zamknij)$/, dialog()));

  // Układ klawiatury bez liter łacińskich: liczy się miejsce klawisza.
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "ы", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true })));
  await until(() => page().includes("Wszystko jest już zapisane."), "odpowiedź na zapis z innego układu klawiatury");
  // „Nazwij wersję” otwiera okno tego tekstu; po przejściu do innego nie miałoby czego otworzyć.
  await visit("#/w/b");
  await until(() => shown() === "Inny tekst.", "drugi tekst w edytorze");
  expect(hasButton("Nazwij wersję")).toBe(false);
});

test("pasek formatowania znika, gdy edytor jest schowany za porównaniem wersji", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await typeAt(TEXT.length, " Nowy akapit.");
  const bar = () => host.querySelector('[role="toolbar"][aria-label="Formatowanie"]');
  expect(bar()).not.toBeNull();
  await click(button("Historia"));
  const panel = () => host.querySelector('aside[aria-label="Historia zmian"]') as HTMLElement;
  await until(() => (panel()?.querySelectorAll("ol button").length ?? 0) > 0, "lista wersji");
  await click(panel().querySelector("ol button") as HTMLElement);
  await until(() => page().includes("Wróć do pisania"), "porównanie wersji");
  // „Cofnij” albo przerwa między scenami zmieniałyby tekst, którego autor w tej chwili nie widzi.
  expect(bar()).toBeNull();
  await click(button("Wróć do pisania"));
  await until(() => bar() !== null, "pasek formatowania po powrocie do pisania");
});

test("Ctrl+B w edytorze pogrubia i nie chowa paska bocznego", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  const sidebar = () => document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-state");
  const before = sidebar();
  expect(before).toBeTruthy();
  await select(9, 15);
  await press("b", { ctrlKey: true });
  expect(shown()).toBe("Latarnik **liczył** fale.");
  expect(sidebar()).toBe(before);
  // Poza edytorem ten sam skrót dalej zwija pasek boczny.
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true })));
  expect(sidebar()).not.toBe(before);
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true })));
  expect(sidebar()).toBe(before);
});

test("pogrubienie i kursywa ze skrótu, nagłówek i cofnięcie z paska formatowania", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await select(9, 15);
  await press("b", { ctrlKey: true });
  expect(shown()).toBe("Latarnik **liczył** fale.");
  // Zaznaczenie zostaje na słowie, więc drugie naciśnięcie zdejmuje pogrubienie.
  await press("b", { ctrlKey: true });
  expect(shown()).toBe(TEXT);
  await press("i", { ctrlKey: true });
  expect(shown()).toBe("Latarnik *liczył* fale.");

  const bar = host.querySelector('[role="toolbar"][aria-label="Formatowanie"]') as HTMLElement;
  await click(button("Nagłówek", bar));
  expect(shown()).toBe("# Latarnik *liczył* fale.");
  await click(button("Cofnij", bar));
  expect(shown()).toBe("Latarnik *liczył* fale.");
  await click(button("Ponów", bar));
  expect(shown()).toBe("# Latarnik *liczył* fale.");
  // Przerwa między scenami nie zastępuje zaznaczonego słowa: staje za nim, a autor niczego nie traci.
  // Kursywa zamyka się przed przerwą, zamiast zostać rozcięta na dwie niedomknięte gwiazdki.
  await click(button("Przerwa między scenami", bar));
  expect(shown()).toBe("# Latarnik *liczył*\n\n***\n\nfale.");
  await click(button("Cofnij", bar));
  await select(shown().length);
  await click(button("Przerwa między scenami", bar));
  expect(shown()).toBe("# Latarnik *liczył* fale.\n\n***\n\n");
});

test("polska typografia przy pisaniu: cudzysłowy, myślniki i wielokropek, a Backspace oddaje to, co wpisano", async () => {
  const server = fakeServer();
  server.seed(created("a", "Rozmowa", "Powiedział: "));
  await openWork(server.backend, "a");
  await select(12);
  for (const char of '"tak"') await key(char);
  expect(shown()).toBe("Powiedział: „tak”");
  // Zaraz po zamianie Backspace przywraca wpisany znak; następny kasuje go jak zwykle.
  await press("Backspace");
  expect(shown()).toBe('Powiedział: „tak"');
  await press("Backspace");
  expect(shown()).toBe("Powiedział: „tak");

  for (const char of " - no...") await key(char);
  expect(shown()).toBe("Powiedział: „tak – no…");
  for (const char of " a--b---c") await key(char);
  expect(shown()).toBe("Powiedział: „tak – no… a–b—c");

  // Kwestia dialogowa zaczyna się od dwóch łączników i spacji; sama lista i przerwa między scenami zostają Markdownem.
  await key("\n");
  for (const char of "-- Tak.") await key(char);
  await key("\n");
  for (const char of "- punkt") await key(char);
  await key("\n");
  for (const char of "---") await key(char);
  expect(shown().split("\n").slice(1)).toEqual(["– Tak.", "- punkt", "---"]);

  // Wyłączona w ustawieniach urządzenia nie zmienia niczego.
  await act(async () => setPrefs({ typography: false }));
  await key("\n");
  for (const char of '"a" --') await key(char);
  expect(shown().split("\n").at(-1)).toBe('"a" --');
  await act(async () => setPrefs({ typography: true }));
});

test("typografia przy pisaniu: para cudzysłowów, znak w miejsce zaznaczenia i blok kodu bez zmian", async () => {
  const server = fakeServer();
  server.seed(created("a", "Rozmowa", "Powiedział: nie.\n\n```\n\n```\n"));
  await openWork(server.backend, "a");
  // Cudzysłów wpisany w miejsce zaznaczenia jest polski tak samo jak wpisany przy kursorze.
  await select(12, 15);
  await key('"');
  expect(shown().split("\n")[0]).toBe("Powiedział: „.");
  // Zaraz po otwierającym drugi cudzysłów zamyka parę, zamiast otwierać następną.
  await key('"');
  expect(shown().split("\n")[0]).toBe("Powiedział: „”.");
  // W bloku kodu autor dostaje dokładnie to, co wpisał.
  const inside = shown().indexOf("```\n") + 4;
  await select(inside);
  for (const char of 'x = "a" -- b...') await key(char);
  expect(shown().split("\n")[3]).toBe('x = "a" -- b...');
});

test("pusta para gwiazdek po Ctrl+B znika, gdy autor odejdzie, nic w niej nie wpisawszy", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", `${TEXT}\n\n`));
  await openWork(server.backend, "a");
  const end = TEXT.length + 2;
  await select(end);
  await press("b", { ctrlKey: true });
  expect(shown()).toBe(`${TEXT}\n\n****`);
  await select(0);
  expect(shown()).toBe(`${TEXT}\n\n`);
  // Para, w której autor coś napisał, zostaje.
  await select(end);
  await press("b", { ctrlKey: true });
  await key("m");
  await select(0);
  expect(shown()).toBe(`${TEXT}\n\n**m**`);
});

test("przełącznik typografii jest w ustawieniach pisania i wraca do domyślnego razem ze składem tekstu", async () => {
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/pisanie");
  const toggle = () => document.querySelector('[role="switch"][aria-label="Polska typografia przy pisaniu"]') as HTMLElement;
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect(hasButton("Przywróć domyślne")).toBe(false);
  await click(toggle());
  expect(getPrefs().typography).toBe(false);
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  await click(button("Przywróć domyślne"));
  expect(getPrefs().typography).toBe(true);
});

test("„znajdź i zamień” otwiera się z menu tekstu i mówi po polsku", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", `${TEXT} Fale liczyły jego.`));
  await openWork(server.backend, "a");
  expect(host.querySelector(".cm-search")).toBeNull();
  await menu(more(), "Znajdź i zamień");
  await until(() => host.querySelector(".cm-search") !== null, "pasek wyszukiwania w edytorze");
  const panel = host.querySelector(".cm-search") as HTMLElement;
  expect(panel.querySelector<HTMLInputElement>('input[name="search"]')?.placeholder).toBe("Znajdź");
  expect(panel.querySelector<HTMLInputElement>('input[name="replace"]')?.placeholder).toBe("Zamień na");
  expect([...panel.querySelectorAll("button")].map((item) => item.textContent)).toEqual(expect.arrayContaining(["Następne", "Poprzednie", "Zamień", "Zamień wszystkie"]));

  // Zamiana wszystkich wystąpień jest zwykłą zmianą tekstu: trafia do historii jak każda inna.
  // Pasek CodeMirrora czyta pola po zdarzeniu „change”, jak po wyjściu z pola albo naciśnięciu klawisza.
  const fill = async (name: string, value: string) => {
    const field = panel.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
    await type(field, value);
    await act(async () => void field.dispatchEvent(new Event("change", { bubbles: true })));
  };
  await fill("search", "fale");
  await fill("replace", "bałwany");
  await click(button("Zamień wszystkie", panel));
  expect(shown()).toBe("Latarnik liczył bałwany. bałwany liczyły jego.");
});

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

test("panel „Źródło” pokazuje kartki, z których powstał tekst, i prowadzi po miejscach do sprawdzenia", async () => {
  const server = fakeServer();
  const text = "Rano była [?] mgła.\n\nPotem [nieczytelne] i słońce.";
  server.seed(
    draft("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA_A, mime: "image/jpeg", size: 10, name: "kartka-1.jpg" }, { sha: SHA_B, mime: "image/jpeg", size: 10, name: "kartka-2.jpg" }] }),
    draft("capture.transcribed", { captureId: "c1", text, engine: "claude" }, "serwer"),
    created("a", "Z kartki", text, { origin: "capture" }),
    draft("capture.filed", { captureId: "c1", workId: "a" }),
    created("b", "Zwykły", TEXT),
  );
  await openWork(server.backend, "a");
  const tools = () => [...(host.querySelector('nav[aria-label="Narzędzia"]')?.querySelectorAll("button") ?? [])].map((item) => item.textContent?.trim());
  expect(tools()).toContain("Źródło");
  await click(button("Źródło"));
  const panel = () => host.querySelector('aside[aria-label="Źródło"]') as HTMLElement;
  await until(() => panel()?.querySelectorAll("img").length === 2, "kartki w panelu");
  expect([...panel().querySelectorAll("img")].map((image) => [image.getAttribute("src"), image.alt])).toEqual([
    [`/api/blobs/${SHA_A}`, "Kartka 1 z 2"],
    [`/api/blobs/${SHA_B}`, "Kartka 2 z 2"],
  ]);
  expect(panel().textContent).toContain("2 kartki");
  expect(panel().querySelector('[data-testid="doubts"]')?.textContent).toContain("2 miejsca do sprawdzenia");
  // Kartka sfotografowana bokiem daje się obrócić także tutaj; obrót pamięta urządzenie pod skrótem pliku.
  const turns = () => [...panel().querySelectorAll<HTMLElement>("[data-turn]")].map((frame) => frame.dataset.turn);
  expect(turns()).toEqual(["0", "0"]);
  await click(button("Obróć kartkę 2 w prawo", panel()));
  expect(turns()).toEqual(["0", "1"]);
  expect(Object.keys(JSON.parse(localStorage.getItem("skryba.sheet.turns") ?? "{}"))).toEqual([SHA_B]);

  const picked = () => {
    const range = view()?.state.selection.main;
    return range ? shown().slice(range.from, range.to) : "";
  };
  // Szeroki ekran: panel stoi obok tekstu, więc kolejne skoki nie muszą go zamykać.
  const wide = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  await select(0);
  await click(button("Następne miejsce do sprawdzenia", panel()));
  expect(picked()).toBe("[?]");
  await click(button("Następne miejsce do sprawdzenia", panel()));
  expect(picked()).toBe("[nieczytelne]");
  await click(button("Następne miejsce do sprawdzenia", panel()));
  expect(picked()).toBe("[?]");
  await click(button("Poprzednie miejsce do sprawdzenia", panel()));
  expect(picked()).toBe("[nieczytelne]");
  // Wąski ekran: panel zasłania tekst, więc po skoku ustępuje miejsca temu, co autor ma sprawdzić.
  wide.mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  await click(button("Poprzednie miejsce do sprawdzenia", panel()));
  expect(picked()).toBe("[?]");
  expect(panel()).toBeNull();
  wide.mockRestore();

  // Tekst napisany od zera nie ma oryginału, więc nie ma też narzędzia.
  await visit("#/w/b");
  await until(() => shown() === TEXT, "drugi tekst w edytorze");
  expect(tools()).not.toContain("Źródło");
});

test("strzałki w panelu „Źródło” nie pomijają miejsca, przy którym stoi kursor", () => {
  // „Rano [?] mgła, potem [nieczytelne] i [?].”
  const found: [number, number][] = [[5, 8], [21, 34], [37, 40]];
  const caret = (at: number) => ({ from: at, to: at });
  // Kursor tuż za znacznikiem: „poprzednie” to właśnie on, „następne” to kolejny.
  expect(nextDoubt(found, caret(8), -1)).toEqual([5, 8]);
  expect(nextDoubt(found, caret(8), 1)).toEqual([21, 34]);
  // Kursor tuż przed znacznikiem albo w nim: „następne” to on.
  expect(nextDoubt(found, caret(21), 1)).toEqual([21, 34]);
  expect(nextDoubt(found, caret(25), 1)).toEqual([21, 34]);
  expect(nextDoubt(found, caret(25), -1)).toEqual([21, 34]);
  expect(nextDoubt(found, caret(21), -1)).toEqual([5, 8]);
  // Zaznaczony znacznik (po skoku) ustępuje sąsiadowi, w obie strony.
  expect(nextDoubt(found, { from: 21, to: 34 }, 1)).toEqual([37, 40]);
  expect(nextDoubt(found, { from: 21, to: 34 }, -1)).toEqual([5, 8]);
  // Za ostatnim i przed pierwszym lista zawija się.
  expect(nextDoubt(found, { from: 37, to: 40 }, 1)).toEqual([5, 8]);
  expect(nextDoubt(found, { from: 5, to: 8 }, -1)).toEqual([37, 40]);
  expect(nextDoubt(found, caret(0), -1)).toEqual([37, 40]);
  expect(nextDoubt(found, caret(50), 1)).toEqual([5, 8]);
  expect(nextDoubt([], caret(3), 1)).toBeUndefined();
});

test("oryginał zostaje przy tekście po odrzuceniu zapisku na drugim urządzeniu, a panel zamyka się, gdy oryginał odchodzi", async () => {
  const server = fakeServer();
  server.seed(
    draft("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA_A, mime: "image/jpeg", size: 10, name: "kartka-1.jpg" }] }),
    draft("capture.transcribed", { captureId: "c1", text: "Rano była mgła.", engine: "claude" }, "serwer"),
    draft("capture.added", { captureId: "c2", kind: "audio", text: "", blobs: [{ sha: SHA_B, mime: "audio/mp4", size: 10, name: "nagranie.m4a" }] }),
    draft("capture.transcribed", { captureId: "c2", text: "Potem słońce.", engine: "Whisper" }, "serwer"),
    created("a", "Z kartki", "Rano była mgła.\n\nPotem słońce.", { origin: "capture" }),
    draft("capture.filed", { captureId: "c1", workId: "a" }),
    draft("capture.filed", { captureId: "c2", workId: "a" }),
    created("b", "Inny", TEXT),
  );
  await openWork(server.backend, "a");
  const tools = () => [...(host.querySelector('nav[aria-label="Narzędzia"]')?.querySelectorAll("button") ?? [])].map((item) => item.textContent?.trim());
  const panel = () => host.querySelector('aside[aria-label="Źródło"]') as HTMLElement | null;
  await click(button("Źródło"));
  await until(() => panel()?.querySelector("img") != null && panel()?.querySelector("audio") != null, "kartka i nagranie w panelu");

  // Bez sieci przeglądarka nie wczyta pliku z serwera: zamiast pustej ramki jest komunikat z ponowieniem.
  await act(async () => void panel()?.querySelector("img")?.dispatchEvent(new Event("error")));
  expect(panel()?.querySelector("img")).toBeNull();
  expect(panel()?.textContent).toContain("Nie udało się wczytać kartki.");
  await act(async () => void panel()?.querySelector("audio")?.dispatchEvent(new Event("error")));
  expect(panel()?.querySelector("audio")).toBeNull();
  expect(panel()?.textContent).toContain("Nie udało się wczytać nagrania.");
  const retries = () => [...(panel()?.querySelectorAll("button") ?? [])].filter((item) => item.textContent?.includes("Spróbuj ponownie"));
  expect(retries()).toHaveLength(2);
  await click(retries()[0] as HTMLElement);
  await click(retries()[0] as HTMLElement);
  expect(panel()?.querySelector("img")?.getAttribute("src")).toBe(`/api/blobs/${SHA_A}`);
  expect(panel()?.querySelector("audio")?.getAttribute("src")).toBe(`/api/blobs/${SHA_B}`);

  // Drugie urządzenie odrzuciło zapisek chwilę po odłożeniu: tekst już z niego powstał, kartka zostaje.
  await server.remote(draft("capture.discarded", { captureId: "c1" }, "telefon"));
  expect(panel()?.querySelector("img")).not.toBeNull();
  await server.remote(draft("capture.restored", { captureId: "c1" }, "telefon"));
  expect(panel()?.querySelector("img")).not.toBeNull();

  // Oba zapiski trafiają do innego tekstu: narzędzie znika, a panel nie zostaje otwarty i pusty.
  await server.remote(draft("capture.filed", { captureId: "c1", workId: "b" }, "telefon"));
  expect(panel()?.querySelector("img")).toBeNull();
  expect(panel()?.querySelector("audio")).not.toBeNull();
  await server.remote(draft("capture.filed", { captureId: "c2", workId: "b" }, "telefon"));
  await until(() => panel() === null, "panel zamknięty");
  expect(tools()).not.toContain("Źródło");
});

test("miniatura kartki w Zebranych, której nie da się wczytać, mówi o tym i daje się ponowić", async () => {
  const server = fakeServer();
  server.seed(
    draft("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA_A, mime: "image/jpeg", size: 10, name: "kartka-1.jpg" }] }),
    draft("capture.transcribed", { captureId: "c1", text: "Rano była mgła.", engine: "claude" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  const thumb = () => host.querySelector<HTMLImageElement>('main img[alt="Kartka 1"]');
  await until(() => thumb() !== null, "miniatura kartki");
  await act(async () => void thumb()?.dispatchEvent(new Event("error")));
  expect(thumb()).toBeNull();
  const retry = button(/Kartka 1 się nie wczytała/);
  expect(retry.title).toContain("Nie udało się wczytać kartki.");
  await click(retry);
  expect(thumb()?.getAttribute("src")).toBe(`/api/blobs/${SHA_A}`);
});

test("jeden tekst pobiera się jako plik: Markdown znak w znak, Word z polską typografią", async () => {
  const server = fakeServer();
  const text = 'Powiedział "nie" - i wyszedł.\n\nW domu było cicho...';
  server.seed(created("a", "Latarnia w porcie", text));
  await openWork(server.backend, "a");
  // Dopisek, którego autozapis jeszcze nie zabrał, też ma trafić do pliku.
  await typeAt(text.length, " Bardzo.");
  await menu(more(), "Pobierz jako plik");
  expect(dialog().textContent).toContain("Pobierz tekst");

  await click(button("Markdown", dialog()));
  expect(saved[0]?.name).toBe("latarnia-w-porcie.md");
  expect(strFromU8(await bytesOf(saved[0]?.data as Blob))).toBe(`# Latarnia w porcie\n\n${text} Bardzo.\n`);

  await click(button("Word (DOCX)", dialog()));
  expect(saved[1]?.name).toBe("latarnia-w-porcie.docx");
  const body = strFromU8(unzipSync(await bytesOf(saved[1]?.data as Blob))["word/document.xml"] as Uint8Array);
  expect(body).toContain("Powiedział „nie” – i\u00A0wyszedł.");
  expect(body).toContain("W\u00A0domu było cicho… Bardzo.");
  await settled();
  expect(server.library().works.a?.text).toBe(`${text} Bardzo.`);
});

test("wpis dziennika pobrany jako plik ma nad sobą datę, godzinę i miejsce, a wcięcie pierwszego wiersza zostaje", async () => {
  const server = fakeServer();
  const text = "    Wcięty pierwszy wiersz.\n\nDrugi akapit.";
  server.seed(draft("shelf.set", { shelf: "Sennik", kind: "journal" }), created("d1", "Morze", text, { shelf: "Sennik", date: "2024-05-12", time: "06:40", place: "Gdynia_Orłowo" }));
  await openWork(server.backend, "d1");
  await menu(more(), "Pobierz jako plik");
  // Licznik słów podglądu liczy treść wpisu, bez dopisanego wiersza godziny i miejsca.
  expect(dialog().textContent).toContain("Podgląd · 5 słów");

  await click(button("Markdown", dialog()));
  expect(saved[0]?.name).toBe("12-maja-2024-morze.md");
  expect(strFromU8(await bytesOf(saved[0]?.data as Blob))).toBe(`# 12 maja 2024 – Morze\n\n*06:40 · Gdynia\\_Orłowo*\n\n${text}\n`);

  await click(button("HTML", dialog()));
  const html = strFromU8(await bytesOf(saved[1]?.data as Blob));
  expect(html).toContain('<h2 class="noted">12 maja 2024 – Morze</h2>');
  expect(html).toContain('<p class="note">06:40 · Gdynia_Orłowo</p>');
  await wait(0);
});

test("dziennik i teczka składają się do pliku z menu zbioru", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12", time: "06:40", place: "Gdynia" }),
    created("d2", "", "Wpis bez tytułu.", { shelf: "Sennik", date: "2024-06-01" }),
    created("d3", "Bez daty", "Tego wpisu nie ma w pliku.", { shelf: "Sennik" }),
    draft("shelf.set", { shelf: "Szkice", kind: "collection" }),
    created("s1", "Żuraw", "Stał na jednej nodze.", { shelf: "Szkice", status: "done" }),
    created("s2", "Bocian", "Klekotał.", { shelf: "Szkice" }),
  );
  await launch(server.backend, "#/z/Sennik");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  // Siedem słów treści: wiersz godziny i miejsca do nich nie należy.
  expect(dialog().textContent).toContain("Podgląd · 2 wpisy · 7 słów");
  expect(dialog().querySelector<HTMLInputElement>("#compile-from")?.value).toBe("2024-05-12");
  expect(dialog().querySelector<HTMLInputElement>("#compile-to")?.value).toBe("2024-06-01");
  await click(button("Markdown", dialog()));
  expect(saved[0]?.name).toBe("sennik.md");
  const journal = strFromU8(await bytesOf(saved[0]?.data as Blob));
  expect(journal).toContain("12 maja 2024 – Morze");
  expect(journal).toContain("06:40 · Gdynia");
  expect(journal).not.toContain("Tego wpisu nie ma w pliku.");
  await click(button(/^(Close|Zamknij)$/, dialog()));

  await visit("#/z/Szkice");
  await until(() => page().includes("Żuraw"), "teczka na ekranie");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż teczkę");
  expect(dialog().textContent).toContain("Podgląd · 2 teksty");
  await click(button("Markdown", dialog()));
  const folder = strFromU8(await bytesOf(saved[1]?.data as Blob));
  expect(saved[1]?.name).toBe("szkice.md");
  // Domyślnie według tytułu, po polsku: Bocian przed Żurawiem.
  expect(folder.indexOf("Bocian")).toBeLessThan(folder.indexOf("Żuraw"));
  await wait(0);
});

test("materiał do złożenia: dziennik z okresu i z podziałem, teczka w wybranej kolejności, tekst bez tytułu bez nagłówka", () => {
  const lib = libraryOf([
    draft("shelf.set", { shelf: "Sennik", kind: "journal", author: "Autor Pokazowy" }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12", time: "06:40", place: "Gdynia *molo*" }, "2026-03-01T10:00:00.000Z"),
    created("d2", "", "Wpis bez tytułu.", { shelf: "Sennik", date: "2024-06-01" }, "2026-03-01T11:00:00.000Z"),
    created("d3", "Rok później", "Znowu morze.", { shelf: "Sennik", date: "2025-06-02" }, "2026-03-01T12:00:00.000Z"),
    created("d4", "Pusty", "", { shelf: "Sennik", date: "2025-06-03" }, "2026-03-01T13:00:00.000Z"),
    created("s1", "Żuraw", "Stał na jednej nodze.", { shelf: "Szkice", status: "done" }, "2026-03-02T10:00:00.000Z"),
    created("s2", "Bocian", "Klekotał.", { shelf: "Szkice" }, "2026-03-02T11:00:00.000Z"),
    created("s3", "", "Bez tytułu i bez daty.", { shelf: "Szkice" }, "2026-03-02T12:00:00.000Z"),
  ]);
  const shelves = shelfViews(lib);
  const journal = shelves.find((shelf) => shelf.name === "Sennik");
  const folder = shelves.find((shelf) => shelf.name === "Szkice");
  if (!journal || !folder) throw new Error("Brak zbiorów");
  const outline = (source: { chapters: { part?: string; title: string }[] }) => source.chapters.map((chapter) => (chapter.part !== undefined ? `[${chapter.part}]` : chapter.title));

  expect(outline(journalSource(journal, { from: "", to: "", group: "none", details: false }))).toEqual(["12 maja 2024 – Morze", "1 czerwca 2024", "2 czerwca 2025 – Rok później"]);
  expect(outline(journalSource(journal, { from: "2024-06-01", to: "2025-12-31", group: "year", details: false }))).toEqual(["[2024]", "1 czerwca 2024", "[2025]", "2 czerwca 2025 – Rok później"]);
  expect(outline(journalSource(journal, { from: "", to: "2024-12-31", group: "month", details: false }))).toEqual(["[Maj 2024]", "12 maja 2024 – Morze", "[Czerwiec 2024]", "1 czerwca 2024"]);
  const plain = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false };
  const detailed = journalSource(journal, { from: "", to: "", group: "none", details: true });
  // Godzina i miejsce idą osobnym polem: treść wpisu zostaje sobą, a gwiazdki w nazwie miejsca niczego nie kończą.
  expect(detailed.chapters[0]).toEqual({ title: "12 maja 2024 – Morze", text: "Śniło mi się morze.", note: "06:40 · Gdynia *molo*" });
  expect(detailed.chapters[1]).toEqual({ title: "1 czerwca 2024", text: "Wpis bez tytułu." });
  expect(detailed.author).toBe("Autor Pokazowy");
  expect(compileMarkdown(detailed, plain)).toContain("## 12 maja 2024 – Morze\n\n*06:40 · Gdynia \\*molo\\**\n\nŚniło mi się morze.\n\n## 1 czerwca 2024\n\nWpis bez tytułu.");
  expect(compileHtml(detailed, plain)).toContain('<p class="note">06:40 · Gdynia *molo*</p>');

  // Tekst bez tytułu nie udaje, że nazywa się „Bez tytułu”: stoi na końcu i przedstawia się swoim początkiem.
  expect(outline(collectionSource(folder, "title"))).toEqual(["Bocian", "Żuraw", ""]);
  expect(outline(collectionSource(folder, "created"))).toEqual(["Żuraw", "Bocian", ""]);
  expect(outline(collectionSource(folder, "title", new Set(["s2", "s3"])))).toEqual(["Żuraw"]);
  expect(collectionSource(folder, "title").chapters[2]).toEqual({ title: "", text: "Bez tytułu i bez daty.", incipit: "Bez tytułu i bez daty…" });
  const folded = compileMarkdown(collectionSource(folder, "title"), plain);
  expect(folded).toContain("## Żuraw\n\nStał na jednej nodze.\n\n## * * *\n\nBez tytułu i bez daty.\n");
  expect(folded).not.toContain("## Bez tytułu");
  expect(compileHtml(collectionSource(folder, "title"), { ...plain, toc: true })).toContain(">[Bez tytułu i bez daty…]</a>");

  const untitled = lib.works.s3;
  const titled = lib.works.s1;
  const entry = lib.works.d1;
  const bare = lib.works.d2;
  if (!untitled || !titled || !entry || !bare) throw new Error("Brak tekstów");
  // Tekst bez tytułu idzie do pliku samą treścią: nagłówek „Bez tytułu” byłby dopisany przez program.
  expect(compileMarkdown(workSource(untitled, untitled.text), plain).trim()).toBe("Bez tytułu i bez daty.");
  expect(compileMarkdown(workSource(titled, "Nowsza treść z edytora."), plain)).toContain("# Żuraw\n\nNowsza treść z edytora.");
  // Wpis dziennika pobrany sam ma tę samą datę nad sobą co w złożonym dzienniku, z tytułem albo bez.
  expect(workSource(entry, entry.text).chapters).toEqual([{ title: "12 maja 2024 – Morze", text: "Śniło mi się morze.", headless: true, note: "06:40 · Gdynia *molo*" }]);
  expect(workSource(bare, bare.text).chapters).toEqual([{ title: "1 czerwca 2024", text: "Wpis bez tytułu.", headless: true }]);
});

test("teczka według tytułu liczy liczby po kolei, a początek tekstu do spisu treści kończy się na granicy słowa", () => {
  const lib = libraryOf([
    created("r10", "Rozdział 10", "Dziesiąty.", { shelf: "Szkice" }, "2026-03-02T10:00:00.000Z"),
    created("r2", "Rozdział 2", "Drugi.", { shelf: "Szkice" }, "2026-03-02T11:00:00.000Z"),
    created("r1", "Rozdział 1", "Pierwszy.", { shelf: "Szkice" }, "2026-03-02T12:00:00.000Z"),
    created("u2", "", "Drugi bez tytułu.", { shelf: "Szkice" }, "2026-03-02T14:00:00.000Z"),
    created("u1", "", "Pierwszy bez tytułu.", { shelf: "Szkice" }, "2026-03-02T13:00:00.000Z"),
  ]);
  const folder = shelfViews(lib).find((shelf) => shelf.name === "Szkice");
  if (!folder) throw new Error("Brak teczki");
  expect(collectionSource(folder, "title").chapters.map((chapter) => chapter.title || chapter.incipit)).toEqual(["Rozdział 1", "Rozdział 2", "Rozdział 10", "Pierwszy bez tytułu…", "Drugi bez tytułu…"]);

  expect(incipitOf("Rano była mgła.")).toBe("Rano była mgła…");
  expect(incipitOf("\n\n***\n\n## *Szedł* brzegiem **morza**\n\nDalej.")).toBe("Szedł brzegiem morza…");
  expect(incipitOf("> Cytat na początek, bardzo długi, który ciągnie się przez cały wiersz i jeszcze trochę dalej.")).toBe("Cytat na początek, bardzo długi, który ciągnie się przez…");
  expect(incipitOf("- punkt pierwszy\n- punkt drugi")).toBe("punkt pierwszy…");
  const unbroken = "Nieprzerwanyciągznakówbezżadnejspacjiktóryjestdłuższyniżmiejscewspisietreściitrzebagouciąć";
  expect(incipitOf(unbroken)).toBe(`${unbroken.slice(0, 60)}…`);
  expect(incipitOf(`Oto ${unbroken}`)).toBe(`Oto ${unbroken.slice(0, 56)}…`);
  expect(incipitOf("   \n")).toBe("");
});

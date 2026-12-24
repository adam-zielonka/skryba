import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AnyDraftEvent, BookCover } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { rememberSkipped, skippedIn } from "../src/lib/choice.ts";
import { type FakeServer, button, click, created, draft, fakeServer, launch, menu, openWork, page, settled, shutdown, sync, type, until, visit } from "./harness.tsx";

// Migawka książki spotyka tu inne części aplikacji: strony dodatkowe i okładkę, wybór tekstów do pliku
// i historię wersji zachowaną na urządzeniu. Testy prowadzą całą aplikację i rozpakowują złożone pliki.
vi.setConfig({ testTimeout: 60_000 });

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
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
  vi.unstubAllGlobals();
});

const BOOK = "Latarnia";
const ADDRESS = `#/z/${encodeURIComponent(BOOK)}`;
const COVER: BookCover = { sha: "c0".repeat(32), mime: "image/jpeg", size: 48_211, name: "okladka.jpg", width: 1600, height: 2400 };
const LATER: BookCover = { sha: "d1".repeat(32), mime: "image/jpeg", size: 51_000, name: "nowa.jpg", width: 1200, height: 1800 };
/** Początek prawdziwego pliku JPEG i trochę treści: tyle wystarczy, żeby poznać go w archiwum. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xff, 0xd9]);

/** Książka z trzema rozdziałami; `settings` to jej strony dodatkowe i okładka. */
function book(settings: object = {}, ...extra: AnyDraftEvent[]): FakeServer {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book", author: "Anna Przykładowa", ...settings }),
    created("r1", "Mgła", "Mgła zeszła nad ranem.", { shelf: BOOK }),
    created("r2", "Syrena", "Syrena wyła trzy razy.", { shelf: BOOK }),
    created("r3", "Sztorm", "Sztorm przyszedł tej nocy.", { shelf: BOOK }),
    ...extra,
  );
  return server;
}

const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const more = () => document.querySelector('main button[aria-label="Więcej działań"]');
const nameField = () => document.querySelector<HTMLInputElement>("#snapshot-name");
const rows = () => [...document.querySelectorAll('ul[aria-label="Migawki"] > li')].map((row) => row.textContent ?? "");
const reading = () => document.querySelector("article.reading")?.textContent ?? "";
const taken = (server: FakeServer) => server.log.filter((event) => event.type === "snapshot.taken");
const preview = () => dialog().querySelector<HTMLIFrameElement>("iframe")?.getAttribute("srcdoc") ?? "";
const summary = () => [...dialog().querySelectorAll("p")].find((p) => p.textContent?.startsWith("Podgląd"))?.textContent ?? "";
const nameOf = (box: HTMLElement) => box.getAttribute("aria-label") ?? dialog().querySelector(`label[for="${box.id}"]`)?.textContent?.trim() ?? "";
const markOf = (box: HTMLElement) => ({ true: "✓", false: "·", mixed: "~" })[box.getAttribute("aria-checked") ?? ""] ?? "?";
/** Lista wyboru w oknie składania tak, jak widzi ją autor. */
const choices = () => [...dialog().querySelectorAll<HTMLElement>('ul [role="checkbox"]')].map((box) => `${markOf(box)} ${nameOf(box)}`);

function box(name: string): HTMLElement {
  const found = [...dialog().querySelectorAll<HTMLElement>('ul [role="checkbox"]')].find((el) => nameOf(el) === name);
  if (!found) throw new Error(`Brak pola wyboru „${name}”: ${choices().join(" | ")}`);
  return found;
}

async function openWindow(): Promise<void> {
  await until(() => more() !== null, "widok książki");
  await menu(more(), "Migawki książki");
  await until(() => nameField() !== null, "okno migawek");
}

async function take(name: string): Promise<void> {
  const before = rows().length;
  await type(nameField(), name);
  await click(button("Zrób migawkę"));
  await until(() => rows().length === before + 1, `migawka „${name}” na liście`);
}

async function show(name: RegExp): Promise<void> {
  await click(button(name));
  await until(() => page().includes("Migawka książki „"), "otwarta migawka");
  await until(() => !page().includes("Wczytuję rozdział z historii"), "treść rozdziałów");
}

async function compile(): Promise<void> {
  await click(button("Złóż do pliku"));
  await until(() => document.querySelector("iframe") !== null, "okno składania");
}

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Naciska przycisk pobierania i oddaje rozpakowane archiwum: ścieżka → bajty. */
async function archive(label: string): Promise<Record<string, Uint8Array>> {
  const before = saved.length;
  await click(button(label, dialog()));
  await until(() => saved.length > before, `plik po „${label}”`);
  return unzipSync(await bytesOf((saved[before] as { data: Blob }).data));
}

/** Serwer, którego historia wersji nie odpowiada, gdy test wyłączy połączenie; liczy pytania o treść wersji. */
function withHistory(server: FakeServer) {
  const state = { offline: false, text: server.backend.revisionText, list: server.backend.revisions, asked: [] as string[] };
  const lost = () => new BackendError("Brak połączenia z serwerem.", 0);
  server.backend.revisionText = async (workId, revisionId) => {
    state.asked.push(revisionId);
    return state.offline ? Promise.reject(lost()) : state.text(workId, revisionId);
  };
  server.backend.revisions = async (workId) => (state.offline ? Promise.reject(lost()) : state.list(workId));
  return {
    asked: state.asked,
    cut: async () => {
      state.offline = true;
      await server.link("offline");
    },
  };
}

test("migawka pamięta strony dodatkowe i okładkę książki: plik z migawki ma tamte, nie dzisiejsze", async () => {
  const server = book({ dedication: "Dla Zofii.", motto: "Morze nie pyta.", mottoSource: "stare przysłowie", cover: COVER });
  await launch(server.backend, ADDRESS);
  await openWindow();
  await take("wysłane do redakcji");
  await settled();
  const payload = taken(server)[0]?.payload ?? expect.fail("brak migawki na serwerze");
  expect(payload).toMatchObject({ author: "Anna Przykładowa", dedication: "Dla Zofii.", motto: "Morze nie pyta.", mottoSource: "stare przysłowie", cover: COVER });
  // Stron, których książka nie ma, zdarzenie nie niesie wcale.
  expect("afterword" in payload || "aboutAuthor" in payload).toBe(false);

  // Po migawce książka dostaje inną dedykację, traci motto, zyskuje posłowie i nową okładkę.
  await server.remote(draft("shelf.set", { shelf: BOOK, dedication: "Dla Marii.", motto: "", mottoSource: "", afterword: "Posłowie dopisane później.", cover: LATER }, "telefon"));
  await until(() => sync.getState().library.shelves[BOOK]?.dedication === "Dla Marii.", "zmiana z telefonu");
  expect(sync.getState().library.snapshots[payload.snapshotId]).toMatchObject({ dedication: "Dla Zofii.", motto: "Morze nie pyta.", cover: COVER });

  // Okno składania pobiera okładkę zwykłym żądaniem: ma zapytać o tamtą.
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url));
    return new Response(JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });
  });
  await show(/^wysłane do redakcji/);
  await compile();
  expect(page()).toContain("z ówczesną stroną tytułową, stronami dodatkowymi i okładką");
  expect(preview()).toContain("Dla Zofii.");
  expect(preview()).toContain("Morze nie pyta.");
  expect(preview()).toContain("stare przysłowie");
  expect(preview()).not.toContain("Dla Marii.");
  expect(preview()).not.toContain("Posłowie dopisane później.");

  const epub = await archive("EPUB");
  expect([...(epub["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
  expect(asked.some((url) => url.includes(COVER.sha))).toBe(true);
  expect(asked.some((url) => url.includes(LATER.sha))).toBe(false);
  const pages = Object.keys(epub).filter((path) => path.endsWith(".xhtml")).map((path) => strFromU8(epub[path] ?? new Uint8Array())).join("\n");
  expect(pages).toContain("Dla Zofii.");
  expect(pages).toContain("Morze nie pyta.");
  expect(pages).not.toContain("Dla Marii.");
  expect(pages).not.toContain("Posłowie dopisane później.");
});

test("migawka książki bez stron dodatkowych i bez okładki składa się bez nich, choć książka dostała je potem", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await take("pierwsza wersja");
  await settled();
  const payload = taken(server)[0]?.payload ?? expect.fail("brak migawki na serwerze");
  for (const field of ["dedication", "motto", "mottoSource", "afterword", "aboutAuthor", "cover"]) expect(field in payload, field).toBe(false);

  await server.remote(draft("shelf.set", { shelf: BOOK, dedication: "Dla Marii.", cover: LATER }, "telefon"));
  await until(() => sync.getState().library.shelves[BOOK]?.dedication === "Dla Marii.", "zmiana z telefonu");
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url));
    return new Response(JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });
  });
  await show(/^pierwsza wersja/);
  await compile();
  expect(preview()).not.toContain("Dla Marii.");
  const epub = await archive("EPUB");
  expect(Object.keys(epub).filter((path) => /cover/.test(path))).toEqual([]);
  expect(asked).toEqual([]);
});

test("wybór rozdziałów w migawce jest chwilowy: nie zaczyna od wyboru zapamiętanego dla książki i go nie zmienia", async () => {
  const server = book();
  // Urządzenie pamięta, że przy składaniu książki autor odznaczył „Syrenę”.
  expect(rememberSkipped(BOOK, ["r2"])).toBeNull();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await take("wysłane do redakcji");
  await show(/^wysłane do redakcji/);
  await compile();
  // Migawka zaczyna od całości: jest książką z tamtej chwili, a nie tym, co autor ostatnio składał.
  expect(summary()).toBe("Podgląd · 3 rozdziały · 12 słów");
  expect(button(/^Rozdziały w pliku/, dialog()).textContent).toContain("wszystkie (3)");
  expect(preview()).toContain("Syrena wyła trzy razy.");

  await click(button(/^Rozdziały w pliku/, dialog()));
  expect(choices()).toEqual(["✓ Mgła", "✓ Syrena", "✓ Sztorm"]);
  await click(box("Mgła"));
  expect(summary()).toBe("Podgląd · 2 z 3 rozdziałów · 8 słów");
  expect(preview()).not.toContain("Mgła zeszła nad ranem.");
  expect(preview()).toContain("Rozdział 1. Syrena");
  // Wybór dla książki został, jaki był.
  expect(skippedIn(BOOK)).toEqual(["r2"]);

  await click(button("Markdown", dialog()));
  const text = await (saved[0]?.data ?? expect.fail("brak pliku")).text();
  expect(text).not.toContain("Mgła zeszła nad ranem.");
  expect(text).toContain("Syrena wyła trzy razy.");

  // Otwarte jeszcze raz okno składania migawki znowu ma wszystko.
  await click(button(/^(Close|Zamknij)$/, dialog()));
  await until(() => document.querySelector("iframe") === null, "okno składania zamknięte");
  await compile();
  expect(summary()).toBe("Podgląd · 3 rozdziały · 12 słów");
  expect(skippedIn(BOOK)).toEqual(["r2"]);
});

test("dawna wersja rozdziału zachowana na urządzeniu: migawka czyta się, porównuje, przywraca i składa bez połączenia", async () => {
  // Migawka sprzed zmiany rozdziału: dawnej wersji nie ma w kopii biblioteki, jest w historii.
  const server = book(
    {},
    draft("snapshot.taken", { snapshotId: "m1", shelf: BOOK, name: "wysłane do redakcji", items: [{ work: "r1", revision: "r-r1", title: "Mgła", words: 4 }, { work: "r2", revision: "r-r2", title: "Syrena", words: 4 }, { work: "r3", revision: "r-r3", title: "Sztorm", words: 4 }] }),
    draft("work.revised", { workId: "r1", revisionId: "r1-2", baseRevisionId: "r-r1", text: "Mgła zeszła nad ranem. Latarnik jej nie lubił.", origin: "editor" }),
  );
  const history = withHistory(server);
  // Autor pracuje nad tym rozdziałem na tym urządzeniu: jego historia idzie po cichu na urządzenie.
  await openWork(server.backend, "r1");
  await until(() => sync.history.view("r1").held.has("r-r1"), "dawna wersja rozdziału na urządzeniu", 20_000);
  await history.cut();
  const before = history.asked.length;

  await visit(ADDRESS);
  await openWindow();
  await show(/^wysłane do redakcji/);
  expect(reading()).toContain("Mgła zeszła nad ranem.");
  expect(reading()).not.toContain("Latarnik jej nie lubił.");
  expect(reading()).toContain("Syrena wyła trzy razy.");
  expect(page()).not.toContain("Tej wersji rozdziału nie ma na urządzeniu");
  expect(page()).not.toContain("Wczytane:");

  // Porównanie z bieżącą treścią i przywrócenie tamtej też biorą wersję z urządzenia.
  await click(button("Co się zmieniło"));
  await click(button("Porównaj: Mgła"));
  await until(() => document.querySelector(".diff ins") !== null, "różnice w rozdziale bez połączenia");
  expect(document.querySelector(".diff ins")?.textContent).toContain("Latarnik jej nie lubił.");
  expect(button("Przywróć").disabled).toBe(false);
  await click(button("Przywróć"));
  await until(() => sync.getState().library.works.r1?.text === "Mgła zeszła nad ranem.", "rozdział z treścią z migawki");
  expect(sync.getState().pendingCount).toBe(1);
  expect(page()).toContain("„Mgła” ma znowu treść z migawki.");

  await click(button("Czytaj"));
  await compile();
  expect(preview()).toContain("Mgła zeszła nad ranem.");
  expect(preview()).not.toContain("Latarnik jej nie lubił.");
  // Serwera nikt przez ten czas o treść wersji nie pytał.
  expect(history.asked.length).toBe(before);
});

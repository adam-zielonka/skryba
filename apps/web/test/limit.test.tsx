import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { saveOpenWork } from "../src/lib/actions.ts";
import { choose, created, draft, fakeServer, host, menu, openWork, select, settled, shown, shutdown, sync, type, until, view } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

// Pięć słów, 33 znaki.
const TEXT = "Latarnik liczył fale przed burzą.";
/** Napis stopki; odstęp między tysiącami jest w nim twardą spacją, tu zwykłą. */
const counts = () => host.querySelector('[data-testid="counts"]')?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const meter = () => host.querySelector('[data-testid="limit"]');
const announced = () => host.querySelector('footer [role="status"]')?.textContent ?? "";
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));
const cut = (from: number, to: number) => act(async () => view()?.dispatch({ changes: { from, to }, userEvent: "delete.backward" }));
const autosave = () => act(async () => saveOpenWork());
const submit = (form: HTMLFormElement | null | undefined) => act(async () => form?.requestSubmit());
const limitField = () => document.querySelector<HTMLInputElement>("#work-limit");
const unitField = () => document.querySelector<HTMLElement>("#work-limit-unit");
const updates = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "work.updated").map((event) => event.payload);

async function details(): Promise<void> {
  await menu(more(), "Szczegóły tekstu");
  await until(() => limitField() !== null, "okno szczegółów");
}

test("stopka z limitem słów: ile jest, ile zostało, a po przekroczeniu słowa „Limit przekroczony” i dalej działający zapis", async () => {
  const server = fakeServer();
  server.seed(created("a", "Na konkurs", TEXT), draft("work.updated", { workId: "a", limit: { count: 7, unit: "words" } }));
  await openWork(server.backend, "a");
  expect(counts()).toBe("5 z 7 słów · do limitu 2 · 33 znaki");
  expect(meter()?.hasAttribute("data-over")).toBe(false);
  expect(announced()).toBe("");

  // Dokładnie tyle, ile wolno: limit pełny, ale nie przekroczony.
  await typeAt(shown().length, " Dwa słowa");
  expect(counts()).toBe("7 z 7 słów · limit pełny · 43 znaki");
  expect(meter()?.hasAttribute("data-over")).toBe(false);
  expect(announced()).toBe("");

  await typeAt(shown().length, " więcej");
  expect(counts()).toBe("Limit przekroczony o 1 słowo · 8 z 7 · 50 znaków");
  expect(meter()?.hasAttribute("data-over")).toBe(true);
  expect(announced()).toBe("Tekst przekroczył ustawiony limit długości.");
  await typeAt(shown().length, " i jeszcze trzy słowa");
  expect(counts()).toContain("Limit przekroczony o 5 słów · 12 z 7");

  // Limit niczego nie blokuje: tekst ponad limit zapisuje się jak każdy inny.
  await autosave();
  await settled();
  expect(server.library().works.a?.text).toBe(`${TEXT} Dwa słowa więcej i jeszcze trzy słowa`);
  expect(sync.getState().notice).toBeNull();

  // Po skróceniu tekstu ostrzeżenie znika.
  await cut(TEXT.length, shown().length);
  expect(counts()).toBe("5 z 7 słów · do limitu 2 · 33 znaki");
  expect(announced()).toBe("");
});

test("limit w znakach i w stronach liczy znaki ze spacjami, a zaznaczenie pokazuje dalej samo zaznaczenie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Na konkurs", TEXT), draft("work.updated", { workId: "a", limit: { count: 34, unit: "chars" } }));
  await openWork(server.backend, "a");
  expect(counts()).toBe("33 z 34 znaków · do limitu 1 · 5 słów");
  // Koniec wiersza nie jest znakiem: nowy akapit nie zjada limitu.
  await typeAt(shown().length, "\n\n");
  expect(counts()).toBe("33 z 34 znaków · do limitu 1 · 5 słów");
  await typeAt(shown().length, "ab");
  expect(counts()).toBe("Limit przekroczony o 1 znak · 35 z 34 · 6 słów");
  await typeAt(shown().length, "c");
  expect(counts()).toBe("Limit przekroczony o 2 znaki · 36 z 34 · 6 słów");

  await select(0, 8);
  await until(() => counts().startsWith("Zaznaczono"), "liczby zaznaczenia");
  expect(counts()).toBe("Zaznaczono: 1 słowo · 8 znaków");
  await select(0);
  await until(() => !counts().startsWith("Zaznaczono"), "powrót do limitu");

  // Telefon zmienia limit na pół strony: stopka pokazuje go od razu, w znakach i w stronach.
  await server.remote(draft("work.updated", { workId: "a", limit: { count: 0.5, unit: "pages" } }, "telefon"));
  await until(() => counts().includes("strony"), "limit z telefonu");
  expect(counts()).toBe("36 z 900 znaków (0,5 strony) · do limitu 864 · 6 słów");
  await server.remote(draft("work.updated", { workId: "a", limit: { count: 1, unit: "pages" } }, "telefon"));
  await until(() => counts().includes("(1 strona)"), "limit jednej strony");
  expect(counts()).toBe("36 z 1800 znaków (1 strona) · do limitu 1764 · 6 słów");

  // Zniesienie limitu oddaje zwykłą stopkę.
  await server.remote(draft("work.updated", { workId: "a", limit: null }, "telefon"));
  await until(() => meter() === null, "stopka bez limitu");
  expect(counts()).toBe("6 słów · 36 znaków");
});

test("szczegóły tekstu: limit ustawia się liczbą i jednostką, a puste pole go znosi", async () => {
  const server = fakeServer();
  server.seed(created("a", "Na konkurs", TEXT));
  await openWork(server.backend, "a");
  expect(meter()).toBeNull();

  await details();
  expect(limitField()?.value).toBe("");
  expect(unitField()?.textContent).toBe("znaki ze spacjami");
  // Odstęp między tysiącami to dalej liczba; litery do pola nie wchodzą.
  await type(limitField(), "18 000 znaków");
  expect(limitField()?.value).toBe("18 000 ");
  await submit(limitField()?.form);
  await settled();
  expect(server.library().works.a?.limit).toEqual({ count: 18000, unit: "chars" });
  expect(updates(server)).toEqual([{ workId: "a", limit: { count: 18000, unit: "chars" } }]);
  expect(limitField()).toBeNull();
  expect(counts()).toBe("33 z 18 000 znaków · do limitu 17 967 · 5 słów");

  // Strony z przecinkiem, tak jak pisze się po polsku.
  await details();
  expect(limitField()?.value).toBe("18000");
  await type(limitField(), "2,5");
  await choose(unitField(), "strony znormalizowane");
  await submit(limitField()?.form);
  await settled();
  expect(server.library().works.a?.limit).toEqual({ count: 2.5, unit: "pages" });
  expect(counts()).toBe("33 z 4500 znaków (2,5 strony) · do limitu 4467 · 5 słów");

  // Sama zmiana jednostki też jest zmianą limitu.
  await details();
  expect(limitField()?.value).toBe("2,5");
  expect(unitField()?.textContent).toBe("strony znormalizowane");
  await type(limitField(), "3");
  await choose(unitField(), "słowa");
  await submit(limitField()?.form);
  await settled();
  expect(server.library().works.a?.limit).toEqual({ count: 3, unit: "words" });
  expect(counts()).toBe("Limit przekroczony o 2 słowa · 5 z 3 · 33 znaki");

  await details();
  await type(limitField(), "");
  await submit(limitField()?.form);
  await settled();
  expect(server.library().works.a?.limit).toBeUndefined();
  expect(updates(server).at(-1)).toEqual({ workId: "a", limit: null });
  expect(meter()).toBeNull();
  expect(counts()).toBe("5 słów · 33 znaki");
});

test("szczegóły tekstu: zły limit zostawia okno otwarte i mówi dlaczego, a nietknięty limit nie idzie do zapisu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Na konkurs", TEXT), draft("work.updated", { workId: "a", limit: { count: 500, unit: "words" } }));
  await openWork(server.backend, "a");
  await details();
  expect(limitField()?.value).toBe("500");
  expect(unitField()?.textContent).toBe("słowa");

  for (const [typed, reason] of [
    ["0", "Limit tekstu to liczba większa od zera."],
    ["1,5", "Limit w słowach albo znakach to liczba całkowita od 1 do 2 000 000."],
    ["1.2.3", "Limit tekstu to liczba większa od zera."],
    ["2000001", "Limit w słowach albo znakach to liczba całkowita od 1 do 2 000 000."],
  ] as const) {
    await type(limitField(), typed);
    await submit(limitField()?.form);
    expect(sync.getState().notice?.text).toBe(reason);
    expect(limitField()).not.toBeNull();
    await act(async () => sync.clearNotice());
  }
  expect(server.library().works.a?.limit).toEqual({ count: 500, unit: "words" });
  expect(updates(server)).toEqual([]);

  // Telefon zmienia tymczasem limit. Autor poprawia tu tylko streszczenie: jego okno nie odsyła starego limitu.
  await type(limitField(), "500");
  await server.remote(draft("work.updated", { workId: "a", limit: { count: 800, unit: "words" } }, "telefon"));
  await type(document.querySelector("#work-synopsis"), "O latarni przed burzą.");
  await submit(limitField()?.form);
  await settled();
  expect(updates(server)).toEqual([{ workId: "a", synopsis: "O latarni przed burzą." }]);
  expect(server.library().works.a?.limit).toEqual({ count: 800, unit: "words" });
  expect(counts()).toBe("5 z 800 słów · do limitu 795 · 33 znaki");
});

test("największy limit i długi tekst: stopka podaje pełne liczby i niczego nie ucina wielokropkiem", async () => {
  const server = fakeServer();
  const long = Array.from({ length: 2400 }, () => "abcde").join(" ");
  server.seed(created("a", "Powieść", long), draft("work.updated", { workId: "a", limit: { count: 2_000_000, unit: "chars" } }));
  await openWork(server.backend, "a");
  expect(counts()).toBe("14 399 z 2 000 000 znaków · do limitu 1 985 601 · 2400 słów · 8 stron");
  // Zwykła stopka obcina za długi napis; z limitem ma się zawinąć, więc klasy obcinania nie ma.
  expect(host.querySelector('[data-testid="counts"]')?.className).not.toContain("truncate");
});

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Work, apply, emptyLibrary } from "@skryba/core";
import { BESIDE_MATCHES, besideMatches, besideOf, rememberBeside } from "../src/lib/beside.ts";
import { button, click, created, draft, fakeServer, hasButton, openWork, shown, shutdown, sync, type, until } from "./harness.tsx";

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

const panel = () => document.querySelector<HTMLElement>('aside[aria-label="Tekst obok"]');
const rows = () => [...(panel()?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]") ?? [])];
const rowTitles = () => rows().map((row) => row.querySelector("span.font-medium")?.textContent ?? "");
const reading = () => panel()?.querySelector<HTMLElement>("article");
/** Złożona treść bez twardych spacji, które typografia stawia po jednoliterowych słowach. */
const prose = () => reading()?.textContent?.replaceAll("\u00a0", " ") ?? "";
const pick = (title: string) => click(rows().find((row) => row.textContent?.startsWith(title)) ?? button(title));
const openTool = async () => {
  await click(button("Obok"));
  await until(() => panel() !== null, "panel z drugim tekstem");
};

/** Książka z trzema rozdziałami, notatką i odłożonym fragmentem; środkowy rozdział ma streszczenie. */
function book() {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("r1", "Przyjazd", '## Dworzec\n\nPowiedział: "Wracam - jutro"... i **wyszedł**.\n\n- raz\n- dwa\n\n> Cytat z listu.\n\n***\n\nPo przerwie.\n', { shelf: "Powieść" }),
    created("r2", "Kantor", "Lena liczy wtorki.\n", { shelf: "Powieść" }),
    draft("work.updated", { workId: "r2", synopsis: "Lena otwiera kantor i *liczy* cudze wtorki." }),
    created("r3", "Wyjazd", "", { shelf: "Powieść" }),
    created("n1", "Postacie", "Lena: kasjerka.\n\nWitold: klient.\n", { shelf: "Powieść", role: "note" }),
    created("c1", "Scena w tramwaju", "Odłożona scena.\n", { shelf: "Powieść", role: "cut" }),
    draft("shelf.set", { shelf: "Powieść", outline: [{ work: "r1" }, { work: "r2" }, { work: "r3" }] }),
    created("z", "Żuraw nad łąką", "Stał na jednej nodze.\n", { shelf: "Pomysły" }, "2026-03-02T10:00:00.000Z"),
    created("bez", "", "Żuraw bez tytułu.\n", { shelf: "Pomysły" }),
  );
  return server;
}

test("obok rozdziału: streszczenie, sąsiednie rozdziały i notatki książki, a treść jest złożona do czytania", async () => {
  const server = book();
  await openWork(server.backend, "r2");
  await openTool();
  expect(panel()?.textContent).toContain("Wybierz, co chcesz mieć przed oczami przy pisaniu. Tekst obok jest tylko do czytania.");
  // Odłożony fragment nie jest notatką: znajdzie go wyszukiwanie po tytule.
  expect(rowTitles()).toEqual(["Streszczenie tego tekstu", "Poprzedni rozdział: Przyjazd", "Następny rozdział: Wyjazd", "Postacie"]);

  await pick("Poprzedni rozdział: Przyjazd");
  expect(panel()?.textContent).toContain("Poprzedni rozdział");
  expect(panel()?.querySelector("h3")?.textContent).toBe("Przyjazd");
  // Proza zamiast znaczników: nagłówek bez krzyżyków, pogrubienie, lista, cytat, przerwa między scenami.
  const article = reading();
  expect(article?.querySelector("h3")?.textContent).toBe("Dworzec");
  expect(article?.querySelector("strong")?.textContent).toBe("wyszedł");
  expect([...(article?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual(["raz", "dwa"]);
  expect(article?.querySelector("blockquote")?.textContent).toBe("Cytat z\u00a0listu.");
  expect(article?.querySelector(".scene")?.textContent).toBe("* * *");
  expect(article?.textContent).not.toContain("#");
  expect(article?.textContent).not.toContain("**");
  // Polska typografia jak w złożonym pliku: cudzysłowy, półpauza, wielokropek, twarda spacja po „i”.
  expect(article?.textContent).toContain("Powiedział: „Wracam – jutro”… i\u00a0wyszedł.");
  // Tekst obok jest tylko do czytania: nic nie idzie na serwer i edytor trzyma swój tekst.
  expect(article?.querySelector("[contenteditable], textarea, input")).toBeNull();
  expect(shown()).toBe("Lena liczy wtorki.\n");
  expect(server.posted).toEqual([]);
  expect(panel()?.querySelector("a")?.getAttribute("href")).toBe("#/w/r1");

  // „Zmień” wraca do wyboru; to, co stoi obok, jest na liście zaznaczone, i można do niego wrócić.
  await click(button("Zmień"));
  expect(rows().find((row) => row.getAttribute("aria-pressed") === "true")?.textContent).toContain("Poprzedni rozdział: Przyjazd");
  await click(button("Wróć do czytania"));
  expect(panel()?.querySelector("h3")?.textContent).toBe("Przyjazd");

  // Streszczenie tego tekstu, też złożone.
  await click(button("Zmień"));
  await pick("Streszczenie tego tekstu");
  expect(panel()?.querySelector("h3")?.textContent).toBe("Kantor");
  expect(prose()).toBe("Lena otwiera kantor i liczy cudze wtorki.");
  expect(reading()?.querySelector("em")?.textContent).toBe("liczy");
  expect(panel()?.textContent).toContain("Streszczenie zmienisz w szczegółach tekstu.");

  // Pusty rozdział mówi, że jest pusty, zamiast pokazywać puste miejsce.
  await click(button("Zmień"));
  await pick("Następny rozdział: Wyjazd");
  expect(panel()?.textContent).toContain("Ten tekst jest jeszcze pusty.");

  // Notatka do książki.
  await click(button("Zmień"));
  await pick("Postacie");
  expect(panel()?.textContent).toContain("Notatka do tej książki");
  expect(prose()).toContain("Lena: kasjerka.");
});

test("panel pamięta na urządzeniu, co stało obok którego tekstu", async () => {
  const server = book();
  await openWork(server.backend, "r2");
  await openTool();
  await pick("Postacie");
  expect(besideOf("r2")).toEqual({ kind: "work", workId: "n1" });

  // Zamknięty i otwarty panel pokazuje to samo, bez pytania.
  await click(button("Zamknij panel"));
  expect(panel()).toBeNull();
  await openTool();
  expect(panel()?.querySelector("h3")?.textContent).toBe("Postacie");

  // Inny tekst ma własną parę; ten pierwszy zostaje przy swojej także po ponownym uruchomieniu aplikacji.
  await shutdown();
  await openWork(server.backend, "r1");
  await openTool();
  expect(rowTitles()).toEqual(["Następny rozdział: Kantor", "Postacie"]);
  await pick("Następny rozdział: Kantor");
  await shutdown();
  await openWork(server.backend, "r2");
  await openTool();
  expect(panel()?.querySelector("h3")?.textContent).toBe("Postacie");
  expect(besideOf("r1")).toEqual({ kind: "work", workId: "r2" });
  // Pamięć jest tego urządzenia: nic z niej nie poszło na serwer.
  expect(server.posted).toEqual([]);
});

test("dowolny tekst znaleziony po tytule, także bez polskich znaków i z innego zbioru", async () => {
  const server = book();
  await openWork(server.backend, "r2");
  await openTool();
  const field = () => panel()?.querySelector<HTMLInputElement>("#beside-find");
  await type(field(), "zuraw");
  // Tekst bez tytułu znajduje się po pierwszych słowach; tekst z tytułem tylko po tytule.
  expect(rowTitles().slice(-2)).toEqual(["Żuraw nad łąką", "Bez tytułu"]);
  await type(field(), "nodze");
  expect(panel()?.textContent).toContain("Żaden tytuł nie pasuje do „nodze”.");
  await type(field(), "tramwaj");
  expect(rowTitles().at(-1)).toBe("Scena w tramwaju");

  await type(field(), "żuraw nad");
  await pick("Żuraw nad łąką");
  expect(panel()?.textContent).toContain("Ze zbioru „Pomysły”");
  expect(prose()).toBe("Stał na jednej nodze.");
  expect(besideOf("r2")).toEqual({ kind: "work", workId: "z" });
});

test("tekst obok zmienia się na innym urządzeniu albo znika: panel pokazuje to, co jest naprawdę", async () => {
  const server = book();
  await openWork(server.backend, "r2");
  await openTool();
  await pick("Postacie");
  await server.remote(draft("work.revised", { workId: "n1", revisionId: "n1-2", baseRevisionId: "r-n1", text: "Lena: kasjerka i wspólniczka.\n", origin: "editor" }, "telefon"));
  await until(() => prose() === "Lena: kasjerka i wspólniczka.", "nowa treść notatki");

  // Notatka trafia do kosza: panel wraca do wyboru, mówi dlaczego i zapomina parę.
  await server.remote(draft("work.trashed", { workId: "n1" }, "telefon"));
  await until(() => panel()?.textContent?.includes("Tekst „Postacie”, który stał tu ostatnio, jest w koszu.") === true, "uwaga o tekście w koszu");
  expect(rowTitles()).toEqual(["Streszczenie tego tekstu", "Poprzedni rozdział: Przyjazd", "Następny rozdział: Wyjazd"]);
  expect(besideOf("r2")).toBeNull();
  expect(hasButton("Wróć do czytania")).toBe(false);

  // Streszczenie skasowane na innym urządzeniu: to samo.
  await pick("Streszczenie tego tekstu");
  expect(prose()).toContain("Lena otwiera kantor");
  await server.remote(draft("work.updated", { workId: "r2", synopsis: "" }, "telefon"));
  await until(() => rowTitles().length > 0 && !rowTitles().includes("Streszczenie tego tekstu"), "wybór bez streszczenia");
  expect(panel()?.textContent).toContain("Ten tekst nie ma już streszczenia.");
  expect(sync.getState().library.works.r2?.synopsis ?? "").toBe("");
  expect(besideOf("r2")).toBeNull();

  // Para z tekstem, którego biblioteka nie zna wcale (inny serwer, wyczyszczona kopia): też pytanie od nowa.
  await shutdown();
  rememberBeside("r1", { kind: "work", workId: "nie-ma-takiego" });
  await openWork(server.backend, "r1");
  await openTool();
  expect(panel()?.textContent).toContain("Tekstu, który stał tu ostatnio, nie ma już w bibliotece.");
  expect(rowTitles()).toEqual(["Następny rozdział: Kantor"]);
  expect(besideOf("r1")).toBeNull();
});

test("wpis dziennika ma obok wcześniejszy i późniejszy wpis", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    created("d1", "", "Pierwszy dzień.\n", { shelf: "Dziennik", date: "2026-02-09" }),
    created("d2", "Środek", "Drugi dzień.\n", { shelf: "Dziennik", date: "2026-02-10" }),
    created("d3", "Koniec", "Trzeci dzień.\n", { shelf: "Dziennik", date: "2026-02-11" }),
  );
  await openWork(server.backend, "d2");
  await openTool();
  expect(rowTitles()).toEqual([expect.stringMatching(/^Wcześniejszy wpis: Poniedziałek, 9 lutego/), "Późniejszy wpis: Koniec"]);
  await pick("Późniejszy wpis: Koniec");
  expect(panel()?.textContent).toContain("Późniejszy wpis");
  expect(prose()).toBe("Trzeci dzień.");
});

// ——— Pamięć i wyszukiwanie bez interfejsu ———

function libraryOf(...works: [id: string, title: string, shelf: string, text: string, at: string][]) {
  let library = emptyLibrary();
  for (const [id, title, shelf, text, at] of works) library = apply(library, created(id, title, text, { shelf }, at));
  return library;
}

test("pamięć par: zapamiętuje, zapomina, trzyma tylko ostatnie i nie wykłada się na zepsutym zapisie", () => {
  expect(besideOf("a")).toBeNull();
  rememberBeside("a", { kind: "work", workId: "b" }, 1);
  rememberBeside("c", { kind: "synopsis" }, 2);
  expect(besideOf("a")).toEqual({ kind: "work", workId: "b" });
  expect(besideOf("c")).toEqual({ kind: "synopsis" });
  rememberBeside("a", null, 3);
  expect(besideOf("a")).toBeNull();

  // Osiemdziesiąt ostatnich par: najdawniej ruszana ustępuje nowej.
  for (let index = 0; index < 85; index++) rememberBeside(`t${index}`, { kind: "work", workId: "x" }, 10 + index);
  expect(besideOf("c")).toBeNull();
  expect(besideOf("t4")).toBeNull();
  expect(besideOf("t5")).toEqual({ kind: "work", workId: "x" });
  expect(besideOf("t84")).toEqual({ kind: "work", workId: "x" });

  localStorage.setItem("skryba.beside", "{to nie jest zapis");
  expect(besideOf("t84")).toBeNull();
  localStorage.setItem("skryba.beside", JSON.stringify({ a: ["w", "", 1], b: "śmieć", c: ["w", "d", 5] }));
  expect(besideOf("a")).toBeNull();
  expect(besideOf("b")).toBeNull();
  expect(besideOf("c")).toEqual({ kind: "work", workId: "d" });
  // Zapis po zepsutym wpisie zostawia tylko to, co da się odczytać.
  rememberBeside("e", { kind: "synopsis" }, 9);
  expect(Object.keys(JSON.parse(localStorage.getItem("skryba.beside") ?? "{}")).sort()).toEqual(["c", "e"]);
});

test("szukanie po tytule: najpierw ten sam zbiór, potem ostatnio zmieniane; lista ma granicę", () => {
  const many = Array.from({ length: 20 }, (_, index): [string, string, string, string, string] => [`m${index}`, `Morze ${index + 1}`, "Inne", "Fala.", `2026-03-02T10:${String(index).padStart(2, "0")}:00.000Z`]);
  const library = libraryOf(["a", "Morze w teczce", "Teczka", "Tekst.", "2026-01-01T10:00:00.000Z"], ["b", "Brzeg", "Teczka", "Morze szumi.", "2026-01-02T10:00:00.000Z"], ["c", "", "Teczka", "Morze bez tytułu.", "2026-01-03T10:00:00.000Z"], ...many);
  const current = library.works.b as Work;
  const found = besideMatches(library, current, "  MORZE ");
  expect(found.total).toBe(22);
  expect(found.matches).toHaveLength(BESIDE_MATCHES);
  // Ten sam zbiór na początku (nowszy pierwszy), potem inne zbiory od ostatnio zmienianych. Sam tekst nie jest trafieniem.
  expect(found.matches.slice(0, 4).map((match) => match.work.id)).toEqual(["c", "a", "m19", "m18"]);
  expect(found.matches[0]).toMatchObject({ title: "Bez tytułu", lead: "Morze bez tytułu." });
  expect(besideMatches(library, current, "")).toEqual({ matches: [], total: 0 });
  expect(besideMatches(library, current, "szumi").total).toBe(0);
});

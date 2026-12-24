import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tagQuery } from "../src/views/Search.tsx";
import { button, click, created, draft, fakeServer, launch, menu, openWork, settled, shutdown, type, until } from "./harness.tsx";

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

const searchInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj w bibliotece"]');
const hits = () => [...document.querySelectorAll('[data-testid="search-hit"]')].map((hit) => hit.querySelector("h3, [data-title]")?.textContent ?? hit.textContent ?? "");
const labels = () => [...document.querySelectorAll('[data-testid="labels"] button')].map((item) => item.getAttribute("aria-label") ?? item.textContent ?? "");
const more = () => document.querySelector('main button[aria-label="Więcej działań"]');

/** Biblioteka z etykietami: „sen” na dwóch tekstach i na jednym z kosza, „sennik” zaczyna się tak samo. */
function tagged() {
  const server = fakeServer();
  server.seed(
    created("a", "Sen o latarni", "Latarnia świeciła we śnie."),
    created("b", "Sen o morzu", "Morze szumiało we śnie."),
    created("c", "Spis snów", "Wszystkie sny po kolei."),
    created("d", "Wyrzucony", "Sen, którego nie chcę pamiętać."),
    draft("work.updated", { workId: "a", tags: ["sen", "Biała noc"] }),
    draft("work.updated", { workId: "b", tags: ["sen"] }),
    draft("work.updated", { workId: "c", tags: ["sennik"] }),
    draft("work.updated", { workId: "d", tags: ["sen"] }),
    draft("work.trashed", { workId: "d" }),
  );
  return server;
}

test("przegląd etykiet w wyszukiwaniu: nazwy z liczbą tekstów, a naciśnięcie pokazuje dokładnie te teksty", async () => {
  const server = tagged();
  await launch(server.backend, "#/szukaj");
  await until(() => labels().length > 0, "przegląd etykiet");
  // Od najczęstszej; tekst z kosza się nie liczy, a „sennik” jest osobną etykietą.
  expect(labels()).toEqual(["Etykieta sen: 2 teksty", "Etykieta Biała noc: 1 tekst", "Etykieta sennik: 1 tekst"]);

  await click(button("Etykieta sen: 2 teksty"));
  expect(searchInput()?.value).toBe('#"sen"');
  await until(() => hits().length > 0, "teksty z etykietą");
  expect(document.querySelector('[data-testid="search-summary"]')?.textContent).toContain("2 teksty");
  expect(hits().join(" | ")).toContain("Sen o latarni");
  expect(hits().join(" | ")).toContain("Sen o morzu");
  expect(hits().join(" | ")).not.toContain("Spis snów");
  // Lista wyników zastępuje przegląd; wraca, gdy pole jest znowu puste.
  expect(labels()).toEqual([]);
});

test("etykieta jako zapytanie: cała nazwa w cudzysłowie, także wielowyrazowa", () => {
  expect(tagQuery("sen")).toBe('#"sen"');
  expect(tagQuery("Biała noc")).toBe('#"Biała noc"');
  // Cudzysłowu w środku nazwy nie da się zapisać w zapytaniu: zostaje jej początek.
  expect(tagQuery('wiersz "biały"')).toBe("#wiersz");
  // Także gdy nazwa zaczyna się od cudzysłowu: samo „#” niczego by nie znalazło.
  expect(tagQuery('"biały" wiersz')).toBe("#biały");
});

test("etykiety różniące się tylko wielkością liter albo polskimi znakami liczą się w przeglądzie razem, jak w wynikach", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Sen o latarni", "Latarnia świeciła we śnie."),
    created("b", "Sen o morzu", "Morze szumiało we śnie."),
    created("c", "Sen o porcie", "Port spał."),
    draft("work.updated", { workId: "a", tags: ["sen"] }),
    draft("work.updated", { workId: "b", tags: ["Sen", "sen"] }),
    draft("work.updated", { workId: "c", tags: ["sen", "wiatr"] }),
  );
  await launch(server.backend, "#/szukaj");
  await until(() => labels().length > 0, "przegląd etykiet");
  // Jedna pozycja z trzema tekstami, pod najczęstszą pisownią; tekst z obiema pisowniami liczy się raz.
  expect(labels()).toEqual(["Etykieta sen: 3 teksty", "Etykieta wiatr: 1 tekst"]);
  await click(button("Etykieta sen: 3 teksty"));
  await until(() => hits().length > 0, "teksty z etykietą");
  expect(document.querySelector('[data-testid="search-summary"]')?.textContent).toContain("3 teksty");
});

test("szczegóły tekstu podpowiadają etykiety używane w bibliotece i dopisują wybraną do pola", async () => {
  const server = tagged();
  await openWork(server.backend, "b");
  await menu(more(), "Szczegóły tekstu");
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
  const field = () => dialog().querySelector<HTMLInputElement>("#work-tags") as HTMLInputElement;
  const offered = () => [...dialog().querySelectorAll('[aria-label="Etykiety używane w bibliotece"] button')].map((item) => item.textContent?.trim());
  expect(field().value).toBe("sen");
  // Etykiety, którą tekst już ma, nie ma wśród podpowiedzi.
  expect(offered()).toEqual(["Biała noc", "sennik"]);
  await click(button("Dodaj etykietę Biała noc", dialog()));
  expect(field().value).toBe("sen, Biała noc");
  expect(offered()).toEqual(["sennik"]);
  await click(button("Zapisz", dialog()));
  await settled();
  expect(server.library().works.b?.tags).toEqual(["sen", "Biała noc"]);
});

const entry = (id: string, date: string, title: string, text: string) => created(id, title, text, { shelf: "Dziennik", date });
/** Tytuły wpisów albo tekstów na liście, w kolejności z ekranu. */
const listed = () => [...document.querySelectorAll('main a[href^="#/w/"]')].map((link) => link.querySelector(".font-serif.truncate")?.textContent?.trim() ?? "").filter(Boolean);
const filterField = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);

test("filtr w dzienniku szuka jak wyszukiwarka: odmiana, początek pisanego słowa, etykieta i data, w kolejności dziennika", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    entry("a", "2026-07-20", "Pod latarnią", "Stałem długo pod latarnią i liczyłem fale."),
    entry("b", "2026-07-22", "Mgła", "We mgle nie było widać latarni ani portu."),
    entry("c", "2026-08-02", "Latarnik", "Latarnik spał do południa."),
    entry("d", "2026-08-05", "Targ", "Na targu kupiłem ryby."),
    draft("work.updated", { workId: "d", tags: ["morze"] }),
    created("x", "Inny zbiór", "Latarnia w opowiadaniu."),
  );
  await launch(server.backend, "#/dziennik");
  await until(() => listed().length === 4, "wpisy dziennika");
  const filter = async (text: string, expected: string[]) => {
    await type(filterField("Filtruj wpisy"), text);
    await until(() => listed().join("|") === expected.join("|"), `filtr „${text}”: ${listed().join("|")}`);
  };
  // „latarnia” znajduje „latarnią” i „latarni”, ale nie „latarnika”; tekst z innego zbioru nie należy do dziennika.
  await filter("latarnia", ["Mgła", "Pod latarnią"]);
  // Słowo w trakcie pisania jest początkiem słowa, więc lista zawęża się od pierwszych liter.
  await filter("latar", ["Latarnik", "Mgła", "Pod latarnią"]);
  // Ta sama składnia co w oknie wyszukiwania.
  await filter("#morze", ["Targ"]);
  await filter("data:2026-08", ["Targ", "Latarnik"]);
  await filter('"pod latarnią"', ["Pod latarnią"]);
  await filter("latarnia -mgła", ["Pod latarnią"]);
  // Samo wykluczenie zawęża listę, która już jest: zostają wpisy bez tego słowa.
  await filter("-latarnia", ["Targ", "Latarnik"]);
  // Teksty, w których jest tylko część słów, nie pasują: filtr nie zgaduje.
  await type(filterField("Filtruj wpisy"), "latarnia wieloryb");
  await until(() => document.body.textContent?.includes("Żaden wpis nie pasuje do „latarnia wieloryb”.") === true, "pusta lista");
  await filter("", ["Targ", "Latarnik", "Mgła", "Pod latarnią"]);
  // Pierwsza litera pisanego słowa jeszcze nic nie znaczy: lista zostaje cała, zamiast znikać do drugiej litery.
  await type(filterField("Filtruj wpisy"), "m");
  await settled();
  expect(listed()).toEqual(["Targ", "Latarnik", "Mgła", "Pod latarnią"]);
  expect(document.body.textContent).not.toContain("Żaden wpis nie pasuje");
  await filter("mg", ["Mgła"]);
});

test("filtr listy mówi o literówce, a w teczce łączy się z etapem pracy", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Burza", "Burza przyszła od morza.", { status: "draft" }),
    created("b", "Cisza", "Po burzy była cisza.", { status: "done" }),
    created("c", "Targ", "Na targu kupiłem ryby.", { status: "draft" }),
  );
  await launch(server.backend, "#/z/Opowiadania");
  await until(() => listed().length === 3, "teksty teczki");
  await type(filterField("Filtruj teksty"), "burza");
  await until(() => listed().length === 2, "teksty o burzy");
  expect(listed().sort()).toEqual(["Burza", "Cisza"]);
  await click(button(/^Szkic/));
  await until(() => listed().join("|") === "Burza", "szkice o burzy");
  await click(button(/^Szkic/));

  // Słowa „bruza” w bibliotece nie ma: lista pokazuje podobne i mówi o tym wprost.
  await type(filterField("Filtruj teksty"), "bruza");
  await until(() => document.querySelector('[data-testid="filter-note"]') !== null, "uwaga o literówce");
  expect(document.querySelector('[data-testid="filter-note"]')?.textContent).toContain("Nie ma słowa „bruza”. Pokazuję podobne: burza.");
  expect(listed().sort()).toEqual(["Burza", "Cisza"]);
  await click(button("burza", document.querySelector('[data-testid="filter-note"]') as Element));
  expect(filterField("Filtruj teksty")?.value).toBe("burza");
  await until(() => document.querySelector('[data-testid="filter-note"]') === null, "uwaga znika");

  await type(filterField("Filtruj teksty"), "wieloryb");
  await until(() => document.body.textContent?.includes("Nic nie pasuje do filtra.") === true, "pusta lista");
});

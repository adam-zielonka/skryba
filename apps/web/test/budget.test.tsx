import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { button, click, created, draft, fakeServer, launch, menu, openWork, page, settled, shutdown, sync, type, until, visit } from "./harness.tsx";

// Miesiąc progu liczy się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł aplikacji
// zbuduje swoje formaty dat, stąd ustawienie jeszcze przed importami.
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

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  // Środa 4 marca 2026, 10:00 w Warszawie.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 4, 10, 0));
});

afterEach(async () => {
  await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TEXT = "Latarnik liczył fale przed burzą.";
const WARNING = "To ostrzeżenie, nie blokada";
const FIELD = "Miesięczny próg wydatków na AI w dolarach";

let stamp = 0;
/** Zużycie zapisane przez serwer, domyślnie w marcu. */
const used = (costUsd: number, at = `2026-03-03T09:${String(++stamp).padStart(2, "0")}:00.000Z`, kind = "korekta") =>
  draft("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd }, "serwer", at);
const budgetSet = (aiBudget: number | null) => draft("prefs.set", { aiBudget }, "telefon", "2026-03-01T08:00:00.000Z");

/** Serwer z jednym tekstem, który przedstawia się aplikacji tak jak prawdziwy (bez tego ustawienia Claude są puste). */
function serverWith(...events: Parameters<ReturnType<typeof fakeServer>["seed"]>) {
  const server = fakeServer();
  server.backend.info = async () => ({ user: "autor", ai: { available: true, model: "claude-opus-5-6" }, transcription: { available: false, engine: "" } });
  server.seed(created("a", "Latarnia", TEXT), ...events);
  return server;
}

/** Tekst bez twardych spacji, którymi format kwoty oddziela liczbę od waluty. */
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const notice = () => plain(sync.getState().notice?.text) || null;
const note = (scope: ParentNode = document) => scope.querySelector('[data-testid="budget-note"]');
const field = () => document.querySelector<HTMLInputElement>(`input[aria-label="${FIELD}"]`);
const status = () => document.querySelector('[data-testid="budget-status"]');
const leave = (input: Element | null) => act(async () => void input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
const budgetsPosted = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "prefs.set").map((event) => event.payload);

async function enter(value: string): Promise<void> {
  await type(field(), value);
  await leave(field());
}

test("ustawienia: próg wpisany w dolarach pokazuje od razu, ile z niego poszło, i nie zasypuje autora komunikatem", async () => {
  const server = serverWith(used(4.1), used(9, "2026-02-20T09:00:00.000Z"));
  await launch(server.backend, "#/ustawienia/claude");
  await until(() => page().includes("Miesięczny próg wydatków"), "wiersz progu");
  // Bez progu nie ma czego pokazać; koszt miesiąca stoi obok jak dotąd, bez lutego.
  expect(status()).toBeNull();
  expect(field()?.value).toBe("");
  expect(plain(page())).toContain("4,10 USD · 1 zapytanie");
  expect(page()).toContain("Próg tylko ostrzega: niczego nie blokuje.");

  await enter("5");
  await settled();
  expect(budgetsPosted(server)).toEqual([{ aiBudget: 5 }]);
  expect(status()?.getAttribute("data-level")).toBe("near");
  expect(plain(status()?.textContent)).toBe(`82% progu. Blisko progu: zostało 0,90 USD. ${WARNING}: narzędzia AI działają dalej.`);
  // Skutek widać w wierszu, w którym autor wpisał próg: osobny komunikat byłby powtórzeniem.
  expect(notice()).toBeNull();

  // Grosze po przecinku, tak jak pisze się kwoty po polsku.
  await enter("7,5");
  await settled();
  expect(server.library().prefs.aiBudget).toBe(7.5);
  expect(field()?.value).toBe("7,50");
  expect(status()?.getAttribute("data-level")).toBe("under");
  expect(plain(status()?.textContent)).toBe("54% progu. Do progu zostało 3,40 USD.");

  // Wyjście z nietkniętego pola niczego nie wysyła.
  await leave(field());
  expect(budgetsPosted(server)).toHaveLength(2);

  // Odmowa mówi dlaczego, a w polu zostaje próg, który obowiązuje.
  await enter("0");
  expect(notice()).toBe("Miesięczny próg wydatków na AI to kwota od 0,01 do 100 000 dolarów.");
  expect(field()?.value).toBe("7,50");
  await act(async () => sync.clearNotice());
  await enter("1,5,5");
  expect(notice()).toBe("Miesięczny próg wydatków na AI to kwota od 0,01 do 100 000 dolarów.");
  expect(server.library().prefs.aiBudget).toBe(7.5);
  await act(async () => sync.clearNotice());

  // Próg niższy niż to, co już poszło: przekroczenie widać w wierszu, słowami.
  await enter("3");
  await settled();
  expect(status()?.getAttribute("data-level")).toBe("over");
  expect(plain(status()?.textContent)).toBe(`136% progu. Próg przekroczony o 1,10 USD. ${WARNING}: narzędzia AI działają dalej.`);
  expect(notice()).toBeNull();

  // Puste pole wyłącza próg.
  await enter("");
  await settled();
  expect(server.library().prefs.aiBudget).toBeUndefined();
  expect(status()).toBeNull();
});

test("ustawienia: próg zmieniony na innym urządzeniu widać w polu od razu", async () => {
  const server = serverWith(used(1.2), budgetSet(20));
  await launch(server.backend, "#/ustawienia/claude");
  await until(() => field() !== null, "pole progu");
  expect(field()?.value).toBe("20");
  expect(plain(status()?.textContent)).toBe("6% progu. Do progu zostało 18,80 USD.");
  await server.remote(draft("prefs.set", { aiBudget: 12.5 }, "telefon"));
  expect(field()?.value).toBe("12,50");
  expect(plain(status()?.textContent)).toBe("9% progu. Do progu zostało 11,30 USD.");
  await server.remote(draft("prefs.set", { aiBudget: null }, "telefon"));
  expect(field()?.value).toBe("");
  expect(status()).toBeNull();
  expect(budgetsPosted(server)).toEqual([]);
});

test("komunikat o progu pada raz przy 80% i raz przy 100%, a nie przy każdym zapytaniu", async () => {
  const server = serverWith(budgetSet(5), used(3));
  await launch(server.backend, "#/");
  await until(() => page().includes("Dziś"), "strona główna");
  expect(notice()).toBeNull();

  await server.remote(used(1));
  expect(notice()).toBe(`Blisko progu wydatków na AI: 4,00 USD z 5,00 USD (80%). ${WARNING}: AI działa dalej.`);
  // Pada raz, więc czeka, aż autor go zamknie, i prowadzi tam, gdzie próg się ustawia.
  expect(sync.getState().notice?.sticky).toBe(true);
  expect(sync.getState().notice?.action?.label).toBe("Ustawienia");
  await click(button("Zamknij komunikat"));
  expect(notice()).toBeNull();

  // Następne zapytania pod progiem niczego nie powtarzają.
  await server.remote(used(0.5));
  await server.remote(used(0.25));
  expect(notice()).toBeNull();

  await server.remote(used(0.25));
  expect(notice()).toBe(`Próg wydatków na AI osiągnięty: 5,00 USD przy progu 5,00 USD. ${WARNING}: AI działa dalej.`);
  await click(button("Ustawienia"));
  expect(location.hash).toBe("#/ustawienia/claude");
  expect(notice()).toBeNull();
  await server.remote(used(1));
  await server.remote(used(1));
  expect(notice()).toBeNull();

  // Ponowne otwarcie aplikacji na tym urządzeniu też niczego nie powtarza.
  await shutdown();
  await launch(server.backend, "#/");
  await until(() => page().includes("Dziś"), "strona główna po powrocie");
  expect(notice()).toBeNull();
});

test("nowy miesiąc i nowy próg zaczynają liczenie od nowa", async () => {
  const server = serverWith(budgetSet(5), used(4.5));
  await launch(server.backend, "#/");
  await until(() => notice() !== null, "ostrzeżenie w marcu");
  expect(notice()).toContain("4,50 USD z 5,00 USD (90%)");
  await act(async () => sync.clearNotice());

  // Czwartek 2 kwietnia: marzec się nie liczy, kwiecień zaczyna od zera.
  vi.setSystemTime(new Date(2026, 3, 2, 10, 0));
  await server.remote(used(1, "2026-04-02T07:00:00.000Z"));
  expect(notice()).toBeNull();
  await server.remote(used(3.2, "2026-04-02T07:10:00.000Z"));
  expect(notice()).toBe(`Blisko progu wydatków na AI: 4,20 USD z 5,00 USD (84%). ${WARNING}: AI działa dalej.`);
  await act(async () => sync.clearNotice());

  // Autor podniósł próg na telefonie: 4,20 z 10 dolarów to znowu daleko, a 80% nowego progu pada osobno.
  await server.remote(draft("prefs.set", { aiBudget: 10 }, "telefon"));
  expect(notice()).toBeNull();
  await server.remote(used(3.9, "2026-04-02T07:20:00.000Z"));
  expect(notice()).toBe(`Blisko progu wydatków na AI: 8,10 USD z 10,00 USD (81%). ${WARNING}: AI działa dalej.`);
});

test("urządzenie otwarte po przekroczeniu progu mówi o tym raz, od razu o pełnym progu", async () => {
  const server = serverWith(budgetSet(5), used(5.2));
  await launch(server.backend, "#/");
  await until(() => notice() !== null, "ostrzeżenie przy starcie");
  expect(notice()).toBe(`Próg wydatków na AI przekroczony: 5,20 USD przy progu 5,00 USD. ${WARNING}: AI działa dalej.`);
  await act(async () => sync.clearNotice());
  await server.remote(used(0.4));
  expect(notice()).toBeNull();
});

test("przeglądarka, która nie daje pamięci urządzenia: ostrzeżenie pada raz na kartę, nie przy każdej zmianie", async () => {
  const read = Storage.prototype.getItem;
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
    if (key === "skryba.budget") throw new Error("brak dostępu do pamięci");
    return read.call(this, key);
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === "skryba.budget") throw new Error("brak dostępu do pamięci");
    write.call(this, key, value);
  });
  const server = serverWith(budgetSet(8), used(7));
  await launch(server.backend, "#/");
  await until(() => notice() !== null, "ostrzeżenie przy starcie");
  expect(notice()).toContain("7,00 USD z 8,00 USD (87%)");
  await act(async () => sync.clearNotice());
  await server.remote(used(0.5));
  expect(notice()).toBeNull();
  await server.remote(used(0.6));
  expect(notice()).toContain("Próg wydatków na AI przekroczony:");
  await act(async () => sync.clearNotice());
  await server.remote(used(0.6));
  expect(notice()).toBeNull();
});

test("koszt tuż pod progiem nie stoi na ekranie jako równy progowi", async () => {
  const server = serverWith(budgetSet(5), used(4.996));
  await launch(server.backend, "#/ustawienia/claude");
  await until(() => status() !== null, "stan progu");
  expect(plain(status()?.textContent)).toBe(`99% progu. Blisko progu: zostało 0,01 USD. ${WARNING}: narzędzia AI działają dalej.`);
  expect(notice()).toContain("4,99 USD z 5,00 USD (99%)");
});

test("narzędzia Claude ostrzegają przed wysłaniem, ale niczego nie zatrzymują", async () => {
  const server = serverWith(budgetSet(5), used(4.1));
  const proofread = vi.fn(async () => ({ summary: "Czysto.", suggestions: [] }));
  const ask = vi.fn(async () => ({ answer: "Tak.", earlier: 0 }));
  Object.assign(server.backend, { proofread, ask, define: vi.fn(async () => new Promise(() => {})), coherence: vi.fn(async () => ({ summary: "Spójne.", findings: [] })) });
  await openWork(server.backend, "a");
  await act(async () => sync.clearNotice());

  await click(button("Korekta"));
  const panel = (title: string) => document.querySelector(`aside[aria-label="${title}"]`);
  await until(() => panel("Korekta") !== null, "panel korekty");
  expect(note(panel("Korekta") ?? document)?.getAttribute("data-level")).toBe("near");
  expect(plain(note()?.textContent)).toBe(`Blisko progu wydatków na AI. W tym miesiącu pomoc AI kosztowała 4,10 USD, czyli 82% progu 5,00 USD. ${WARNING}: zapytanie zostanie wysłane.`);
  expect(button("Sprawdź tekst").disabled).toBe(false);
  await click(button("Sprawdź tekst"));
  await until(() => page().includes("Czysto."), "wynik korekty");
  expect(proofread).toHaveBeenCalledTimes(1);

  // Serwer dopisał koszt tego zapytania: próg jest przekroczony, a narzędzie działa dalej.
  await server.remote(used(1.2));
  expect(note()?.getAttribute("data-level")).toBe("over");
  expect(plain(note()?.textContent)).toBe(`Próg wydatków na AI przekroczony. W tym miesiącu pomoc AI kosztowała 5,30 USD przy progu 5,00 USD. ${WARNING}: zapytanie zostanie wysłane.`);
  await act(async () => sync.clearNotice());
  expect(button("Sprawdź ponownie").disabled).toBe(false);
  await click(button("Sprawdź ponownie"));
  await until(() => proofread.mock.calls.length === 2, "druga korekta");

  // To samo ostrzeżenie stoi w pozostałych narzędziach.
  for (const [tool, title] of [["Słownik", "Słownik"], ["Spójność", "Sens i spójność"], ["Zapytaj", "Zapytaj o tekst"]] as const) {
    await click(button(tool));
    await until(() => panel(title) !== null, `panel „${title}”`);
    expect(plain(note(panel(title) ?? document)?.textContent), title).toContain("Próg wydatków na AI przekroczony.");
  }
  await type(document.querySelector('textarea[aria-label="Pytanie o tekst"]'), "Czy latarnik zdążył?");
  await click(button("Zapytaj Claude", panel("Zapytaj o tekst") ?? document));
  await until(() => page().includes("Tak."), "odpowiedź");
  expect(ask).toHaveBeenCalledTimes(1);
  // Dopytanie też kosztuje: ostrzeżenie zostaje nad polem przez całą rozmowę.
  expect(plain(note(panel("Zapytaj o tekst") ?? document)?.textContent)).toContain("Próg wydatków na AI przekroczony.");
});

test("komunikat o progu schodzi, gdy to samo ostrzeżenie stoi w narzędziu Claude, i nie wraca po jego zamknięciu", async () => {
  const server = serverWith(budgetSet(5), used(4.1));
  await openWork(server.backend, "a");
  expect(notice()).toContain("Blisko progu wydatków na AI");
  // Nowszy komunikat o czymś innym leży na wierzchu i ma zostać: schodzi tylko ten o progu, spod niego.
  await act(async () => sync.notify({ text: "Coś innego.", sticky: true }));

  await click(button("Zapytaj"));
  await until(() => note() !== null, "ostrzeżenie w panelu");
  expect(notice()).toBe("Coś innego.");
  await click(button("Zamknij komunikat"));
  expect(notice()).toBeNull();

  // Koszt dochodzi do pełnego progu przy otwartym narzędziu: mówi o tym ostrzeżenie, a komunikat nie pada wcale.
  const heard: (string | null)[] = [];
  const stop = sync.subscribe(() => heard.push(notice()));
  await server.remote(used(1));
  stop();
  expect(note()?.getAttribute("data-level")).toBe("over");
  expect(heard.length).toBeGreaterThan(0);
  expect(heard.filter(Boolean)).toEqual([]);

  // Autor już to przeczytał, więc zamknięcie narzędzia i następne zapytania niczego nie powtarzają.
  await click(button("Zamknij panel"));
  expect(note()).toBeNull();
  await server.remote(used(0.5));
  expect(notice()).toBeNull();
});

test("próg przekroczony przy zamkniętych narzędziach ogłasza komunikat, choć o 80% powiedziało ostrzeżenie w panelu", async () => {
  const server = serverWith(budgetSet(5), used(4.1));
  await openWork(server.backend, "a");
  await click(button("Zapytaj"));
  await until(() => note() !== null, "ostrzeżenie w panelu");
  await click(button("Zamknij panel"));
  expect(notice()).toBeNull();
  await server.remote(used(1));
  expect(notice()).toContain("Próg wydatków na AI przekroczony");
});

test("propozycja opisu w szczegółach tekstu: ostrzeżenie stoi przy „Zaproponuj”, a prośba wychodzi", async () => {
  const server = serverWith(budgetSet(5), used(4.1));
  const describe = vi.fn(async () => ({ title: "Fale przed burzą", synopsis: "", tags: [] }));
  Object.assign(server.backend, { describe });
  await openWork(server.backend, "a");
  await act(async () => sync.clearNotice());
  await menu(button("Więcej działań"), "Szczegóły tekstu");
  const bar = () => document.querySelector<HTMLElement>('[role="dialog"] [data-testid="propose"]');
  await until(() => bar() !== null, "szczegóły tekstu");
  expect(note(bar() ?? document)?.getAttribute("data-level")).toBe("near");
  expect(plain(note(bar() ?? document)?.textContent)).toBe(`Blisko progu wydatków na AI. W tym miesiącu pomoc AI kosztowała 4,10 USD, czyli 82% progu 5,00 USD. ${WARNING}: zapytanie zostanie wysłane.`);
  expect(button("Zaproponuj", bar() ?? document).disabled).toBe(false);
  await click(button("Zaproponuj", bar() ?? document));
  await until(() => describe.mock.calls.length === 1, "prośba o propozycję");
});

test("propozycja opisu nie mówi o progu, gdy do 80% daleko", async () => {
  const far = serverWith(budgetSet(5), used(3.99));
  await openWork(far.backend, "a");
  await menu(button("Więcej działań"), "Szczegóły tekstu");
  await until(() => document.querySelector('[role="dialog"] [data-testid="propose"]') !== null, "szczegóły tekstu");
  expect(button("Zaproponuj", document.querySelector('[role="dialog"]') ?? document).disabled).toBe(false);
  expect(note()).toBeNull();
});

test("propozycja opisu nie mówi o progu przy pustym tekście: nie ma zapytania, przed którym trzeba by ostrzegać", async () => {
  const empty = serverWith(budgetSet(5), used(4.1), created("pusty", "Pusty", ""));
  await openWork(empty.backend, "pusty");
  await menu(button("Więcej działań"), "Szczegóły tekstu");
  await until(() => document.querySelector('[role="dialog"] [data-testid="propose"]') !== null, "szczegóły pustego tekstu");
  expect(button("Zaproponuj", document.querySelector('[role="dialog"]') ?? document).disabled).toBe(true);
  expect(note()).toBeNull();
  // Ten sam próg przy tekście z treścią ostrzega (test wyżej), więc brak ostrzeżenia bierze się tu z pustego tekstu.
  expect(sync.getState().library.prefs.aiBudget).toBe(5);
});

test("narzędzia nie mówią o progu, gdy go nie ma albo gdy daleko do 80%", async () => {
  const without = serverWith(used(40));
  await openWork(without.backend, "a");
  await click(button("Korekta"));
  await until(() => document.querySelector('aside[aria-label="Korekta"]') !== null, "panel korekty");
  expect(note()).toBeNull();
  expect(notice()).toBeNull();
  await shutdown();
  // Drugie urządzenie, nie to samo po raz drugi: serwer na niby nie oddaje zaległych zdarzeń, więc na kopii
  // zostawionej przez pierwszą połowę progu by nie było i druga połowa niczego by nie sprawdzała.
  disk.clear();
  localStorage.clear();

  const far = serverWith(budgetSet(5), used(3.99));
  await openWork(far.backend, "a");
  expect(sync.getState().library.prefs.aiBudget).toBe(5);
  await click(button("Korekta"));
  await until(() => document.querySelector('aside[aria-label="Korekta"]') !== null, "panel korekty");
  expect(note()).toBeNull();
  expect(notice()).toBeNull();
});

test("pytanie do biblioteki: ostrzeżenie stoi przy przycisku, a pytanie wychodzi", async () => {
  const server = serverWith(budgetSet(2), used(1.7));
  const askLibrary = vi.fn(async () => ({ answer: "W „Latarni”.", sources: [], queries: [] }));
  Object.assign(server.backend, { askLibrary });
  await launch(server.backend, "#/szukaj");
  await until(() => document.querySelector('input[aria-label="Szukaj w bibliotece"]') !== null, "pole wyszukiwania");
  // Krótsza postać niż w narzędziach tekstu: stoi nad wynikami, a kwoty chowa dopiero wąski ekran.
  expect(plain(note()?.textContent)).toBe(`Blisko progu wydatków na AI: 1,70 USD z 2,00 USD (85%). ${WARNING}: zapytanie zostanie wysłane.`);
  await type(document.querySelector('input[aria-label="Szukaj w bibliotece"]'), "kto liczył fale");
  const askButton = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Zapytaj Claude");
  expect(askButton?.disabled).toBe(false);
  await click(askButton as Element);
  await until(() => page().includes("W „Latarni”."), "odpowiedź");
  expect(askLibrary).toHaveBeenCalledTimes(1);
});

test("statystyki AI: prośby przez subskrypcję mają równowartość w cenach API, osobno od kosztu i poza progiem", async () => {
  const viaPlan = (worthUsd: number, kind = "korekta") =>
    draft("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, worthUsd }, "serwer", `2026-03-03T10:${String(++stamp).padStart(2, "0")}:00.000Z`);
  const server = serverWith(budgetSet(5), used(1.5));
  await launch(server.backend, "#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-total"]') !== null, "statystyki");
  await click(button("AI"));
  await until(() => page().includes("Zestawienie"), "zużycie AI");
  const worth = () => document.querySelector('[data-testid="stats-plan-worth"]');
  const heads = () => [...document.querySelectorAll("table thead th")].slice(1).map((cell) => cell.textContent);
  // Dopóki nic nie poszło przez subskrypcję, widok jest taki jak dotąd.
  expect(worth()).toBeNull();
  expect(heads()).toEqual(["Rodzaj pomocy", "Zapytania", "Tokeny", "Udział", "Koszt"]);

  await server.remote(viaPlan(2.25));
  await server.remote(viaPlan(0.5, "pytanie"));
  expect(plain(worth()?.textContent)).toBe("Przez subskrypcję poszło tyle, ile kluczem API kosztowałoby 2,75 USD. Rachunku za to nie ma: to miara zużycia planu.");
  expect(heads()).toEqual(["Rodzaj pomocy", "Zapytania", "Tokeny", "Subskrypcja", "Udział", "Koszt"]);
  const rows = [...document.querySelectorAll("table tbody tr")].map((row) => [...row.children].slice(1).map((cell) => plain(cell.textContent)));
  expect(rows).toEqual([
    ["Korekta", "2", "2400", "2,25 USD", "100%", "1,50 USD"],
    ["Pytanie", "1", "1200", "0,50 USD", "0%", "0,00 USD"],
  ]);
  // Próg pilnuje pieniędzy: 1,50 USD z 5,00, bez względu na to, ile poszło przez subskrypcję.
  expect(plain(document.querySelector('[data-testid="stats-budget"]')?.textContent)).toContain("1,50 USD z 5,00 USD · 30%");
});

test("statystyki Claude: próg na ten miesiąc z kwotami, procentem i zdaniem o stanie", async () => {
  const server = serverWith(used(4.1), used(9, "2026-02-20T09:00:00.000Z"));
  await launch(server.backend, "#/statystyki");
  await until(() => document.querySelector('[data-testid="stats-total"]') !== null, "statystyki");
  await click(button("AI"));
  await until(() => page().includes("Zestawienie"), "zużycie Claude");
  const section = () => document.querySelector('[data-testid="stats-budget"]');
  // Bez progu nie ma o czym mówić.
  expect(section()).toBeNull();

  await server.remote(budgetSet(5));
  expect(section()?.querySelector('[data-testid="budget-meter"]')?.getAttribute("data-level")).toBe("near");
  const text = () => plain(section()?.textContent);
  expect(text()).toContain("Próg wydatków · marzec");
  expect(text()).toContain("4,10 USD z 5,00 USD · 82%");
  expect(text()).toContain(`Blisko progu: zostało 0,90 USD. ${WARNING}: narzędzia AI działają dalej.`);
  expect(section()?.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("Próg wydatków · marzec: 82% progu");
  expect(section()?.querySelector("a")?.getAttribute("href")).toBe("#/ustawienia/claude");

  await server.remote(used(1.2));
  expect(text()).toContain("5,30 USD z 5,00 USD · 106%");
  expect(text()).toContain(`Próg przekroczony o 0,30 USD. ${WARNING}: narzędzia AI działają dalej.`);

  // Zakres zestawienia nie zmienia progu: to zawsze miesiąc kalendarzowy.
  await click(button("7 dni"));
  expect(text()).toContain("5,30 USD z 5,00 USD · 106%");
  await server.remote(draft("prefs.set", { aiBudget: 100 }, "telefon"));
  expect(text()).toContain("5,30 USD z 100,00 USD · 5%");
  expect(text()).toContain("Do progu zostało 94,70 USD.");
  await visit("#/");
});

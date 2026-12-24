import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CONVERSATION_LIMITS } from "@skryba/core";
import { isBusy } from "../src/lib/busy.ts";
import { type AskCall, type FakeServer, button, click, created, draft, fakeClaude, fakeServer, hasButton, host, openWork, page, shutdown, sync, type, until as untilSoon, view, visit } from "./harness.tsx";

// Te testy prowadzą całą aplikację przez kilka okien i odpowiedzi Claude: na zajętej maszynie trwają kilka razy
// dłużej niż zwykle, więc dostają więcej czasu na cały test i na każde czekanie.
vi.setConfig({ testTimeout: 60_000 });
const until = (check: () => boolean, what: string) => untilSoon(check, what, 20_000);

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

const TEXT = "Latarnik wspinał się po schodach wolno, licząc stopnie. Na górze ktoś już był.";

const panel = () => host.querySelector('aside[aria-label="Zapytaj o tekst"]') as HTMLElement | null;
const field = () => panel()?.querySelector('textarea[aria-label="Pytanie o tekst"]') as HTMLTextAreaElement;
const turns = () => [...(panel()?.querySelectorAll('[data-testid="ask-turn"]') ?? [])] as HTMLElement[];
const alert = () => panel()?.querySelector('[role="alert"]')?.textContent ?? null;
const notice = () => document.querySelector("[data-notice]") as HTMLElement | null;

async function open(): Promise<{ server: FakeServer; calls: AskCall[] }> {
  const server = fakeServer();
  server.seed(created("a", "Latarnik", TEXT));
  const calls = fakeClaude(server);
  await openWork(server.backend, "a");
  await click(button("Zapytaj"));
  await until(() => panel() !== null, "panel pytań");
  return { server, calls };
}

/** Autor wpisuje pytanie i wysyła je przyciskiem, który akurat jest w panelu. */
async function ask(question: string): Promise<void> {
  await type(field(), question);
  await click(button(/^(Zapytaj Claude|Dopytaj)$/, panel() as HTMLElement));
}

test("rozmowa o tekście: dopytanie niesie wcześniejszą wymianę i tekst w obecnej postaci", async () => {
  const { calls } = await open();
  expect(panel()?.textContent).toContain("Po odpowiedzi możesz dopytywać");
  expect(hasButton("Nowa rozmowa", panel() as HTMLElement)).toBe(false);
  expect(button("Zapytaj Claude", panel() as HTMLElement).disabled).toBe(true);

  await ask("  Kto czeka na górze?  ");
  // Pytanie stoi w rozmowie od razu, pole jest wolne na następne, a drugiego pytania nie da się wysłać w trakcie.
  expect(panel()?.textContent).toContain("Kto czeka na górze?");
  expect(panel()?.textContent).toContain("Claude odpowiada…");
  expect(field().value).toBe("");
  expect(calls).toHaveLength(1);
  expect([calls[0]?.text, calls[0]?.question, calls[0]?.history]).toEqual([TEXT, "Kto czeka na górze?", []]);

  await calls[0]?.reply("**Nie wiadomo.** Tekst mówi tylko:\n\n- ktoś już był,\n- latarnik liczył stopnie.");
  await until(() => turns().length === 1, "pierwsza odpowiedź");
  // Odpowiedź jest złożona do czytania: bez gwiazdek i myślników Markdownu.
  expect(turns()[0]?.querySelector("strong")?.textContent).toBe("Nie wiadomo.");
  expect([...(turns()[0]?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual(["ktoś już był,", "latarnik liczył stopnie."]);
  expect(turns()[0]?.textContent).not.toContain("**");
  expect(panel()?.textContent).not.toContain("Tekst zmienił się");

  // Autor dopisuje zdanie: panel mówi o tym, zanim padnie następne pytanie.
  await act(async () => view()?.dispatch({ changes: { from: TEXT.length, insert: " Dziewczynka w żółtym płaszczu." }, userEvent: "input.type" }));
  expect(panel()?.textContent).toContain("Tekst zmienił się od ostatniej odpowiedzi. Z następnym pytaniem Claude dostanie go w obecnej postaci.");

  await ask("A czego chce?");
  expect(calls[1]?.text).toBe(`${TEXT} Dziewczynka w żółtym płaszczu.`);
  expect(calls[1]?.question).toBe("A czego chce?");
  expect(calls[1]?.history).toEqual([{ question: "Kto czeka na górze?", answer: "**Nie wiadomo.** Tekst mówi tylko:\n\n- ktoś już był,\n- latarnik liczył stopnie." }]);
  await calls[1]?.reply("Tego tekst nie mówi.");
  await until(() => turns().length === 2, "druga odpowiedź");
  expect(turns()[1]?.textContent).toContain("Przed tym pytaniem tekst się zmienił.");
  expect(turns()[0]?.textContent).not.toContain("Przed tym pytaniem");
  expect(panel()?.textContent).not.toContain("Tekst zmienił się od ostatniej odpowiedzi");
  expect(panel()?.textContent).not.toContain("nie uwzględnia wcześniejszej rozmowy");
});

test("zamknięty panel nie kończy rozmowy: odpowiedź czeka, a komunikat prowadzi do niej", async () => {
  const { calls } = await open();
  expect(isBusy()).toBe(false);
  await ask("Kto czeka na górze?");
  await type(field(), "Następne pytanie w trakcie pisania");
  await click(button("Zamknij panel"));
  expect(panel()).toBeNull();
  // Rozmowa istnieje tylko w tym oknie, więc aplikacja nie przeładuje się pod nią sama.
  expect(isBusy()).toBe(true);

  await calls[0]?.reply("Dziewczynka.");
  await until(() => notice() !== null, "komunikat o odpowiedzi");
  expect(notice()?.textContent).toContain("Claude odpowiedział na pytanie o ten tekst.");
  await click(button("Pokaż", notice() as HTMLElement));
  await until(() => turns().length === 1, "rozmowa po powrocie do panelu");
  expect(turns()[0]?.textContent).toContain("Dziewczynka.");
  expect(field().value).toBe("Następne pytanie w trakcie pisania");

  // Otwarty panel sam pokazuje odpowiedź: komunikat byłby wtedy tylko hałasem.
  await ask("A dalej?");
  await calls[1]?.reply("Nic.");
  await until(() => turns().length === 2, "druga odpowiedź");
  expect(notice()).toBeNull();
});

test("nowa rozmowa zaczyna od zera, a „Przywróć” oddaje poprzednią", async () => {
  const { calls } = await open();
  await ask("Kto czeka na górze?");
  await calls[0]?.reply("Dziewczynka.");
  await until(() => turns().length === 1, "odpowiedź");

  await click(button("Nowa rozmowa", panel() as HTMLElement));
  expect(turns()).toHaveLength(0);
  expect(panel()?.textContent).toContain("Zaczynasz od nowa: poprzedniej rozmowy Claude już nie dostanie.");
  // Poprzednia rozmowa czeka na przywrócenie, więc aplikacja dalej nie przeładuje się sama.
  expect(isBusy()).toBe(true);
  await click(button("Przywróć rozmowę", panel() as HTMLElement));
  expect(turns()).toHaveLength(1);
  expect(turns()[0]?.textContent).toContain("Dziewczynka.");
  expect(hasButton("Przywróć rozmowę", panel() as HTMLElement)).toBe(false);

  await click(button("Nowa rozmowa", panel() as HTMLElement));
  await ask("O czym jest zakończenie?");
  // Nowe pytanie idzie bez poprzedniej rozmowy, a po nim poprzedniej nie da się już przywrócić.
  expect(calls[1]?.history).toEqual([]);
  expect(hasButton("Przywróć rozmowę", panel() as HTMLElement)).toBe(false);
  await calls[1]?.reply("O milczeniu.");
  await until(() => turns().length === 1, "odpowiedź w nowej rozmowie");
  expect(turns()[0]?.textContent).toContain("O milczeniu.");
  expect(panel()?.textContent).not.toContain("Dziewczynka.");
});

test("pytanie bez odpowiedzi: błąd, odmowa i pusta odpowiedź nie gubią pytania", async () => {
  const { calls } = await open();
  await ask("Kto czeka na górze?");
  await calls[0]?.reply(new Error("Claude odmówił przetworzenia tego fragmentu."));
  await until(() => alert() !== null, "komunikat o odmowie");
  expect(alert()).toBe("Claude odmówił przetworzenia tego fragmentu.");
  expect(turns()).toHaveLength(0);
  expect(panel()?.textContent).not.toContain("Claude odpowiada…");
  expect(field().value).toBe("Kto czeka na górze?");

  // Ponowienie tym samym przyciskiem; pusta odpowiedź to też brak odpowiedzi.
  await click(button("Zapytaj Claude", panel() as HTMLElement));
  expect(alert()).toBeNull();
  await calls[1]?.reply("   ");
  await until(() => alert() !== null, "komunikat o pustej odpowiedzi");
  expect(alert()).toBe("Claude nie dał odpowiedzi na to pytanie. Spróbuj zadać je inaczej.");
  expect(turns()).toHaveLength(0);

  // Autor zaczął już pisać co innego: pole zostaje jego, a pytanie bez odpowiedzi stoi w komunikacie.
  await click(button("Zapytaj Claude", panel() as HTMLElement));
  await type(field(), "Inna myśl");
  await calls[2]?.reply(new Error("Brak połączenia z serwerem."));
  await until(() => alert() !== null, "komunikat o braku połączenia");
  expect(alert()).toBe("Pytanie „Kto czeka na górze?” zostało bez odpowiedzi. Brak połączenia z serwerem.");
  expect(field().value).toBe("Inna myśl");

  await ask("Kto czeka na górze?");
  await calls[3]?.reply("Dziewczynka.");
  await until(() => turns().length === 1, "odpowiedź po ponowieniu");
  expect(alert()).toBeNull();
  // Nieudane próby nie weszły do rozmowy.
  await ask("A potem?");
  expect(calls[4]?.history).toEqual([{ question: "Kto czeka na górze?", answer: "Dziewczynka." }]);
});

test("autor wychodzi z tekstu w trakcie czekania: odpowiedź przepada po cichu", async () => {
  const { calls } = await open();
  await ask("Kto czeka na górze?");
  // Panel zamknięty: gdyby rozmowa żyła dalej, odpowiedź przyszłaby komunikatem na innym widoku.
  await click(button("Zamknij panel"));
  expect(isBusy()).toBe(true);
  await visit("#/");
  await until(() => view() === null, "wyjście z tekstu");
  expect(isBusy()).toBe(false);
  const errors = vi.spyOn(console, "error");
  await calls[0]?.reply("Dziewczynka.");
  await act(async () => {});
  expect(notice()).toBeNull();
  expect(page()).not.toContain("Dziewczynka.");
  expect(errors).not.toHaveBeenCalled();

  // Rozmowa kończy się razem z widokiem tekstu: po powrocie panel jest pusty.
  await visit("#/w/a");
  await until(() => view() !== null, "edytor po powrocie");
  await click(button("Zapytaj"));
  expect(turns()).toHaveLength(0);
  expect(field().value).toBe("");
});

test("bardzo długa rozmowa: do Claude idzie tylko jej koniec, a panel mówi, od którego miejsca", async () => {
  const { calls } = await open();
  const limit = CONVERSATION_LIMITS.turns;
  for (let n = 1; n <= limit; n++) {
    await ask(`Pytanie ${n}?`);
    await calls[n - 1]?.reply(`Odpowiedź ${n}.`);
    await until(() => turns().length === n, `odpowiedź ${n}`);
  }
  // Dziesięć wymian mieści się jeszcze w całości.
  expect(panel()?.querySelector('[data-testid="ask-cut"]')).toBeNull();
  await ask(`Pytanie ${limit + 1}?`);
  expect(calls[limit]?.history).toHaveLength(limit);
  await calls[limit]?.reply(`Odpowiedź ${limit + 1}.`);
  await until(() => turns().length === limit + 1, "odpowiedź ponad limit");

  // Jedenasta wymiana wypycha pierwszą: uwaga stoi nad drugą, czyli nad pierwszą, która jeszcze idzie.
  const cut = panel()?.querySelector('[data-testid="ask-cut"]');
  expect(cut?.textContent).toBe("Rozmowa jest długa: tego, co powyżej, Claude nie dostanie już z następnym pytaniem. Jeśli zmieniasz wątek, zacznij nową rozmowę.");
  expect(turns().findIndex((turn) => turn.contains(cut as Node))).toBe(1);
  await ask("I ostatnie?");
  expect(calls[limit + 1]?.history).toHaveLength(limit);
  expect(calls[limit + 1]?.history[0]).toEqual({ question: "Pytanie 2?", answer: "Odpowiedź 2." });
  // Na ekranie zostaje cała rozmowa, także to, czego Claude już nie dostaje.
  expect(turns()[0]?.textContent).toContain("Odpowiedź 1.");
});

test("bez połączenia nie da się zapytać, ale rozmowa i pole zostają", async () => {
  const { server, calls } = await open();
  await ask("Kto czeka na górze?");
  await calls[0]?.reply("Dziewczynka.");
  await until(() => turns().length === 1, "odpowiedź");

  await server.link("offline");
  expect(panel()?.textContent).toContain("Do tej funkcji potrzebne jest połączenie z serwerem. Pisać możesz bez niego.");
  expect(hasButton("Dopytaj", panel() as HTMLElement)).toBe(false);
  expect(turns()[0]?.textContent).toContain("Dziewczynka.");
  await type(field(), "A czego chce?");
  // Skrót z klawiatury też niczego nie wysyła.
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
  expect(calls).toHaveLength(1);

  await server.link("online");
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
  expect(calls).toHaveLength(2);
  expect(calls[1]?.question).toBe("A czego chce?");
});

test("tekst zmieniony na innym urządzeniu: następne pytanie idzie z nową treścią i panel o tym mówi", async () => {
  const { server, calls } = await open();
  await ask("Kto czeka na górze?");
  await calls[0]?.reply("Dziewczynka.");
  await until(() => turns().length === 1, "odpowiedź");

  const changed = "Latarnik nie wszedł tego dnia na górę.";
  await server.remote(draft("work.revised", { workId: "a", revisionId: "r-2", baseRevisionId: "r-a", text: changed, origin: "editor" }, "telefon"));
  await until(() => view()?.state.doc.toString() === changed, "wersja z innego urządzenia w edytorze");
  expect(panel()?.textContent).toContain("Tekst zmienił się od ostatniej odpowiedzi.");
  await ask("A teraz?");
  expect(calls[1]?.text).toBe(changed);
  await calls[1]?.reply("Teraz nikt nie czeka.");
  await until(() => turns().length === 2, "druga odpowiedź");
  expect(turns()[1]?.textContent).toContain("Przed tym pytaniem tekst się zmienił.");
});

test("serwer sprzed dopytań: odpowiedź, która nie uwzględnia rozmowy, mówi o tym", async () => {
  const { calls } = await open();
  await ask("Kto czeka na górze?");
  // Pierwsze pytanie nie ma czego uwzględniać, więc brak pola niczego nie znaczy.
  await calls[0]?.reply("Dziewczynka.", null);
  await until(() => turns().length === 1, "odpowiedź");
  expect(panel()?.textContent).not.toContain("nie uwzględnia wcześniejszej rozmowy");
  await ask("A czego chce?");
  await calls[1]?.reply("O kim mowa?", null);
  await until(() => turns().length === 2, "odpowiedź bez rozmowy");
  expect(turns()[1]?.textContent).toContain("Ta odpowiedź nie uwzględnia wcześniejszej rozmowy: serwer działa w starszej wersji, która nie zna dopytań.");
  expect(sync.getState().notice).toBeNull();
});

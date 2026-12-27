import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CoherenceResult, ProofreadResult, Suggestion } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { isBusy } from "../src/lib/busy.ts";
import { numbersOf } from "../src/views/BookCheck.tsx";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, launch, menu, openWork, page, settled, shown, shutdown, sync, until, visit, wait } from "./harness.tsx";

/**
 * Korekta i spójność wielu rozdziałów, tak jak widzi je autor: wybór z zapowiedzią, przebieg serii, wyniki
 * i powrót do nich w edytorze. Claude jest na niby i odpowiada wtedy, gdy każe mu test.
 */

const { disk, bases } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), bases: { data: new Map<string, unknown>() } }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Dysk na wyniki przeżywa „przeładowanie strony” w obrębie jednego testu.
vi.mock("../src/lib/kept-disk.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/kept-disk.ts")>()),
  openDatabase: (name: string) => {
    if (name !== "skryba-wyniki") return null;
    const data = bases.data;
    return {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
      del: async (keys: string[]) => {
        for (const key of keys) data.delete(key);
      },
      keys: async () => [...data.keys()],
      clear: async () => data.clear(),
    };
  },
}));

vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  disk.clear();
  bases.data = new Map();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  // Zapytanie bez odpowiedzi trzymałoby zajętość aplikacji także w następnym teście.
  for (const call of asked.splice(0)) await call.fail(new BackendError("Koniec testu.", 0));
  vi.restoreAllMocks();
});

const BOOK = "Wyspa";
const HOME = `#/z/${encodeURIComponent(BOOK)}`;
const TEXTS = {
  r1: "Statek przybił o świcie, a kapitan poszedł puźno spać.",
  r2: "Na brzegu czekał latarnik, który znał morze na pamięć.",
  r3: "Wieczorem wrócili do portu i wtedy zgasła latarnia.",
};

/** Zapytanie, które doszło do Claude i czeka, aż test na nie odpowie. */
interface Call {
  tool: "proofread" | "coherence";
  workId: string;
  text: string;
  preceding?: boolean;
  answer(result: ProofreadResult | CoherenceResult): Promise<void>;
  fail(error: Error): Promise<void>;
}

/** Wszystkie zapytania testu, także te, na które test nie odpowiedział. */
const asked: Call[] = [];

function claude(server: FakeServer): Call[] {
  const calls: Call[] = [];
  const ask = (call: Omit<Call, "answer" | "fail">) =>
    new Promise((resolve, reject) => {
      const made: Call = { ...call, answer: (result) => act(async () => resolve(result)), fail: (error) => act(async () => reject(error)) };
      calls.push(made);
      asked.push(made);
    });
  server.backend.proofread = ((workId: string, text: string) => ask({ tool: "proofread", workId, text })) as typeof server.backend.proofread;
  server.backend.coherence = ((workId: string, text: string, _focus: string | null, _shelf: boolean, preceding?: boolean) => ask({ tool: "coherence", workId, text, preceding })) as typeof server.backend.coherence;
  return calls;
}

const fix = (original: string, replacement: string): Suggestion => ({ original, replacement, category: "ortografia", explanation: "Tak piszemy to słowo." });
const proof = (...suggestions: Suggestion[]): ProofreadResult => ({ suggestions, summary: "Gotowe." });
const used = (costUsd: number, kind = "korekta") => draft("ai.used", { kind, model: "claude-opus-5-6", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd }, "serwer");

/** Książka z trzema rozdziałami w dwóch częściach i z serwerem, który przedstawia się jak prawdziwy. */
function seeded(...extra: Parameters<FakeServer["seed"]>): { server: FakeServer; calls: Call[] } {
  const server = fakeServer();
  server.backend.info = async () => ({ user: "autor", ai: { available: true, model: "claude-opus-5-6" }, transcription: { available: false, engine: "" } });
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book" }),
    created("r1", "Przypłynięcie", TEXTS.r1, { shelf: BOOK }),
    created("r2", "Brzeg", TEXTS.r2, { shelf: BOOK }, "2026-03-01T10:01:00.000Z"),
    created("r3", "Ciemność", TEXTS.r3, { shelf: BOOK }, "2026-03-01T10:02:00.000Z"),
    draft("shelf.set", { shelf: BOOK, outline: [{ part: "Dzień", id: "cz1" }, { work: "r1" }, { work: "r2" }, { part: "Noc", id: "cz2" }, { work: "r3" }] }),
    ...extra,
  );
  return { server, calls: claude(server) };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** Tekst elementu bez twardych spacji, którymi format liczb i kwot oddziela tysiące i walutę. */
const plain = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const plan = () => plain(document.querySelector('[data-testid="check-plan"]'));
const runBox = () => document.querySelector<HTMLElement>('[data-testid="check-run"]');
const rows = () => [...document.querySelectorAll('[data-testid="check-results"] > li')].map((row) => plain(row));
const row = (title: string) => [...document.querySelectorAll<HTMLElement>('[data-testid="check-results"] > li')].find((item) => item.textContent?.includes(title));
const status = () => runBox()?.dataset.status ?? null;

async function openCheck(): Promise<void> {
  await menu(document.querySelector('header button[aria-label="Więcej działań"]') ?? button("Więcej działań"), "Korekta i spójność");
  await until(() => dialog() !== null, "okno sprawdzania");
}

/** Otwiera książkę i zaczyna serię dla wszystkich rozdziałów. */
async function started(server: FakeServer, calls: Call[], tool: "Korekta" | "Spójność" = "Korekta"): Promise<void> {
  await launch(server.backend, HOME);
  await openCheck();
  if (tool === "Spójność") await click(button("Spójność", dialog() as HTMLElement));
  await until(() => plan().includes("Model:"), "zapowiedź z modelem");
  await click(button(/^Sprawdź 3 rozdziały$/));
  await until(() => calls.length === 1, "pierwsze zapytanie");
}

test("zapowiedź mówi, które rozdziały pójdą, ile słów, jakim modelem i za ile, a wybór ją zmienia", async () => {
  const { server, calls } = seeded(created("r4", "Pusty", "", { shelf: BOOK }, "2026-03-01T10:03:00.000Z"), used(0.05), used(0.07));
  await launch(server.backend, HOME);
  await openCheck();
  await until(() => plan().includes("Model:"), "zapowiedź z modelem");
  expect(plan()).toContain("Do Claude pójdą 3 rozdziały (26 słów), każdy osobnym zapytaniem, razem z uwagami na marginesie i przypisami.");
  expect(plan()).toContain("Model: Claude Opus 5.6, rozumowanie: zwykłe. Zmienisz to w Ustawieniach → Claude i dyktowanie.");
  expect(plan()).toMatch(/Szacowany koszt: od 0,0\d USD do 0,9\d USD\./);
  expect(plan()).toContain("Dotąd jedna korekta tym modelem kosztowała średnio 0,06 USD (2 zapytania).");
  // Bez progu nie ma z czym porównywać.
  expect(document.querySelector('[data-testid="check-budget"]')).toBeNull();
  expect(plain(dialog())).toContain("Na liście nie ma 1 rozdziału bez treści.");

  await click(button("Rozdziały do sprawdzeniawszystkie (3)"));
  const boxes = () => [...(dialog()?.querySelectorAll<HTMLElement>('[role="checkbox"]') ?? [])];
  await click(boxes().find((box) => box.getAttribute("aria-label") === "2. Brzeg") as HTMLElement);
  expect(plan()).toContain("Do Claude pójdą 2 rozdziały");
  await click(button("Żadne", dialog() as HTMLElement));
  expect(document.querySelector('[data-testid="check-plan"]')).toBeNull();
  expect(button("Wybierz rozdziały").disabled).toBe(true);
  await click(boxes().find((box) => box.getAttribute("aria-label") === "3. Ciemność") as HTMLElement);
  expect(plan()).toContain("Do Claude pójdzie 1 rozdział (8 słów), jednym zapytaniem");
  await click(button("Sprawdź 1 rozdział"));
  await until(() => calls.length === 1, "zapytanie");
  expect(calls[0]?.workId).toBe("r3");
  await calls[0]?.answer(proof());
  await until(() => status() === "ended", "koniec serii");
  expect(calls).toHaveLength(1);
  expect(rows()).toEqual(["3. Ciemnośćbez błędów · przed chwilą"]);
});

test("próg wydatków: szacunek mówi, jak seria ma się do tego, co zostało w tym miesiącu", async () => {
  const { server } = seeded(used(4.5), draft("prefs.set", { aiBudget: 5 }));
  await launch(server.backend, HOME);
  await openCheck();
  await until(() => plan().includes("Szacowany koszt"), "szacunek");
  expect(plain(document.querySelector('[data-testid="check-budget"]'))).toBe("Do progu wydatków w tym miesiącu zostało 0,50 USD, a górna granica to więcej. Próg ostrzega, niczego nie zatrzyma.");
  expect(dialog()?.querySelector('[data-testid="budget-note"]')).not.toBeNull();
  // Próg ostrzega, ale przycisk działa.
  expect(button("Sprawdź 3 rozdziały").disabled).toBe(false);
  await server.remote(draft("prefs.set", { aiBudget: 50 }, "telefon"));
  await until(() => plain(document.querySelector('[data-testid="check-budget"]')).startsWith("Nawet górna granica"), "wyższy próg");
  expect(plain(document.querySelector('[data-testid="check-budget"]'))).toBe("Nawet górna granica mieści się w tym, co zostało do progu wydatków w tym miesiącu (45,50 USD).");
});

test("próg przekroczony w trakcie serii: mówi o tym przebieg, a komunikat nie staje na liście wyników", async () => {
  const { server, calls } = seeded(used(3), draft("prefs.set", { aiBudget: 5 }));
  await started(server, calls);
  const note = () => runBox()?.querySelector('[data-testid="budget-note"]') ?? null;
  expect(note()).toBeNull();

  await server.remote(used(2.5));
  await until(() => note() !== null, "ostrzeżenie w przebiegu");
  expect(plain(note())).toContain("To ostrzeżenie, nie blokada: narzędzia Claude działają dalej.");
  expect(document.querySelector("[data-notice]")).toBeNull();

  // Koniec serii i zamknięcie okna też nie przywołują komunikatu: autor już to przeczytał.
  for (const [index] of ["r1", "r2", "r3"].entries()) {
    await until(() => calls.length === index + 1, "następny rozdział");
    await calls[index]?.answer(proof());
  }
  await until(() => status() === "ended", "koniec serii");
  expect(note()).not.toBeNull();
  expect(document.querySelector("[data-notice]")).toBeNull();
});

test("seria idzie rozdział po rozdziale; nieudany nie zatrzymuje reszty i da się go powtórzyć osobno", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  expect(isBusy()).toBe(true);
  expect(status()).toBe("running");
  expect(plain(runBox())).toContain("1 z 3");
  expect(plain(runBox())).toContain("Claude czyta rozdział 1: „Przypłynięcie”");
  // Jedno zapytanie naraz.
  await wait(30);
  expect(calls.map((call) => call.workId)).toEqual(["r1"]);
  expect(calls[0]?.text).toBe(TEXTS.r1);

  await calls[0]?.answer(proof(fix("puźno", "późno"), fix("przybił o świcie", "przybił o świtaniu")));
  await until(() => calls.length === 2, "drugi rozdział");
  await server.remote(used(0.04));
  await calls[1]?.fail(new BackendError("Odpowiedź nie zmieściła się w limicie.", 422));
  await until(() => calls.length === 3, "trzeci rozdział mimo błędu drugiego");
  await calls[2]?.answer(proof());
  await until(() => status() === "ended", "koniec serii");
  expect(calls.map((call) => call.workId)).toEqual(["r1", "r2", "r3"]);
  expect(plain(runBox())).toContain("Sprawdzone 2 z 3, 1 nieudany.");
  expect(plain(runBox())).toContain("Od początku tego sprawdzania Claude kosztował 0,04 USD.");
  expect(rows()).toEqual(["1. Przypłynięcie2 poprawki do przejrzenia · przed chwilą", "2. BrzegNie udało się: Odpowiedź nie zmieściła się w limicie.", "3. Ciemnośćbez błędów · przed chwilą"]);

  await click(button("Powtórz nieudane (1)"));
  await until(() => calls.length === 4, "powtórzony rozdział");
  expect(calls[3]?.workId).toBe("r2");
  await calls[3]?.answer(proof(fix("na pamięć", "z pamięci")));
  await until(() => status() === "ended", "koniec powtórki");
  expect(calls).toHaveLength(4);
  expect(plain(runBox())).toContain("Sprawdzone 3 z 3.");
  expect(rows()[1]).toBe("2. Brzeg1 poprawka do przejrzenia · przed chwilą");
  // Żaden rozdział się nie zmienił i nic o serii nie poszło do dziennika.
  await settled();
  expect(server.posted.filter((event) => event.type.startsWith("work."))).toEqual([]);
  expect(server.library().works.r1?.text).toBe(TEXTS.r1);
});

test("rozdział z listy otwiera się w edytorze z gotowym wynikiem, bez drugiego zapytania, a przyjęta poprawka zostaje przyjęta", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof(fix("puźno", "późno"), fix("przybił o świcie", "przybił o świtaniu")));
  await until(() => calls.length === 2, "drugi rozdział");
  await calls[1]?.answer(proof());
  await until(() => calls.length === 3, "trzeci rozdział");
  await calls[2]?.answer(proof());
  await until(() => status() === "ended", "koniec serii");

  await click(row("Przypłynięcie")?.querySelector("button") as HTMLElement);
  await until(() => shown() === TEXTS.r1 && page().includes("Zostało: 2 poprawki"), "rozdział z panelem korekty");
  expect(location.hash).toBe("#/w/r1");
  expect(plain(document.querySelector('[data-testid="kept-note"]'))).toBe("Sprawdzone przed chwilą.");
  await click(button("Popraw"));
  expect(shown()).toContain("przybił o świtaniu");
  expect(page()).toContain("Zostało: 1 poprawka");

  // Po powrocie do książki lista liczy to, co zostało, i nie nazywa rozdziału zmienionym: zmieniła go sama poprawka.
  await visit(HOME);
  await openCheck();
  await until(() => rows().length === 3, "wyniki");
  expect(rows()[0]).toBe("1. Przypłynięcie1 poprawka do przejrzenia · przed chwilą");
  await click(row("Przypłynięcie")?.querySelector("button") as HTMLElement);
  await until(() => page().includes("Zostało: 1 poprawka"), "ten sam wynik po raz drugi");
  await click(button("Pomiń"));
  expect(page()).toContain("Wszystkie poprawki rozpatrzone.");
  expect(calls).toHaveLength(3);
});

test("zatrzymanie: Claude kończy rozdział, który czyta, a resztę da się sprawdzić później", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await click(button("Zatrzymaj"));
  expect(status()).toBe("stopping");
  expect(plain(runBox())).toContain("Claude kończy rozdział, który właśnie czyta; następne już nie pójdą.");
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  await until(() => status() === "ended", "seria zatrzymana");
  await wait(30);
  expect(calls).toHaveLength(1);
  expect(plain(runBox())).toContain("Sprawdzanie zatrzymane");
  expect(plain(runBox())).toContain("Sprawdzone 1 z 3, 2 czekają.");
  expect(rows()).toEqual(["1. Przypłynięcie1 poprawka do przejrzenia · przed chwilą", "2. Brzegczeka na swoją kolej", "3. Ciemnośćczeka na swoją kolej"]);

  await click(button("Sprawdź pozostałe (2)"));
  await until(() => calls.length === 2, "seria idzie dalej");
  expect(calls[1]?.workId).toBe("r2");
});

test("połączenie urywa się w trakcie: seria czeka, żaden rozdział nie jest nieudany, a po powrocie sieci rusza sama", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof());
  await until(() => calls.length === 2, "drugi rozdział");
  await server.link("offline");
  await calls[1]?.fail(new BackendError("Brak połączenia z serwerem.", 0));
  await until(() => status() === "paused", "przerwa");
  expect(plain(runBox())).toContain("Nie ma połączenia z serwerem. Sprawdzanie czeka i ruszy dalej samo, gdy połączenie wróci.");
  expect(plain(runBox())).toContain("policzy go ponownie");
  expect(button("Wznów").disabled).toBe(true);
  expect(rows()[1]).toBe("2. Brzegczeka na swoją kolej");

  await server.link("online");
  await until(() => calls.length === 3, "ten sam rozdział jeszcze raz");
  expect(calls[2]?.workId).toBe("r2");
  // Drugi raz przy tym samym rozdziale: autor decyduje sam, bo każda próba może kosztować.
  await calls[2]?.fail(new BackendError("Brak połączenia z serwerem.", 0));
  await until(() => status() === "paused", "druga przerwa");
  await server.link("offline");
  await server.link("online");
  await wait(50);
  expect(calls).toHaveLength(3);
  expect(plain(runBox())).toContain("Połączenie z serwerem urwało się drugi raz przy tym samym rozdziale.");
  await click(button("Wznów"));
  await until(() => calls.length === 4, "wznowione przez autora");
  await calls[3]?.answer(proof());
  await until(() => calls.length === 5, "trzeci rozdział");
  await calls[4]?.answer(proof());
  await until(() => status() === "ended", "koniec");
  expect(plain(runBox())).toContain("Sprawdzone 3 z 3.");
  expect(isBusy()).toBe(true); // samo okno
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await until(() => dialog() === null, "okno zamknięte");
  expect(isBusy()).toBe(false);
});

const CUT = new BackendError("Połączenie urwało się, zanim Claude skończył. Spróbuj ponownie.", 0);

test("zapytanie urwane, choć połączenie stoi: seria nie czeka na powrót, którego nie będzie, i po chwili wysyła rozdział jeszcze raz", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof());
  await until(() => calls.length === 2, "drugi rozdział");
  // Pośrednik zerwał samo zapytanie; kanał na żywo stoi, więc aplikacja dalej jest „połączona”.
  await calls[1]?.fail(CUT);
  await until(() => status() === "paused", "przerwa");
  expect(plain(runBox())).toContain("Połączenie urwało się, zanim Claude skończył. Sprawdzanie ruszy dalej samo za chwilę.");
  expect(plain(runBox())).toContain("Rozdział „Brzeg” pójdzie do Claude jeszcze raz; jeśli Claude zdążył go przeczytać, policzy go ponownie.");
  expect(plain(runBox())).not.toContain("Nie ma połączenia z serwerem");
  expect(button("Wznów").disabled).toBe(false);
  expect(rows()[1]).toBe("2. Brzegczeka na swoją kolej");

  await until(() => calls.length === 3, "ten sam rozdział jeszcze raz, bez udziału autora");
  expect(calls[2]?.workId).toBe("r2");
  expect(status()).toBe("running");
  // Drugi raz przy tym samym rozdziale decyduje autor, bo każda próba może kosztować.
  await calls[2]?.fail(CUT);
  await until(() => status() === "paused", "druga przerwa");
  expect(plain(runBox())).toContain("Połączenie z serwerem urwało się drugi raz przy tym samym rozdziale.");
  await wait(2600);
  expect(calls).toHaveLength(3);
  await click(button("Wznów"));
  await until(() => calls.length === 4, "wznowione przez autora");
  await calls[3]?.answer(proof());
  await until(() => calls.length === 5, "trzeci rozdział");
  await calls[4]?.answer(proof());
  await until(() => status() === "ended", "koniec");
  expect(plain(runBox())).toContain("Sprawdzone 3 z 3.");
});

test("połączenie wróciło, zanim zapytanie się urwało: seria też rusza sama", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await server.link("offline");
  await server.link("online");
  await calls[0]?.fail(new BackendError("Brak połączenia z serwerem.", 0));
  await until(() => status() === "paused", "przerwa");
  expect(plain(runBox())).toContain("Sprawdzanie ruszy dalej samo za chwilę.");
  await until(() => calls.length === 2, "ten sam rozdział jeszcze raz");
  expect(calls[1]?.workId).toBe("r1");
});

test("autor wznowił sam, zanim seria ponowiła: zegar ponowienia nie wysyła rozdziału trzeci raz", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.fail(CUT);
  await until(() => status() === "paused", "przerwa");
  await click(button("Wznów"));
  await until(() => calls.length === 2, "wznowione przez autora");
  await calls[1]?.fail(CUT);
  await until(() => status() === "paused", "druga przerwa");
  expect(plain(runBox())).toContain("urwało się drugi raz przy tym samym rozdziale");
  await wait(2600);
  expect(calls).toHaveLength(2);
  expect(status()).toBe("paused");
});

test("połączenie znika, zanim seria ponowi urwane zapytanie: czeka na jego powrót i mówi o tym", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.fail(CUT);
  await until(() => status() === "paused", "przerwa");
  await server.link("offline");
  await until(() => plain(runBox()).includes("Nie ma połączenia z serwerem. Sprawdzanie czeka i ruszy dalej samo, gdy połączenie wróci."), "przerwa mówi o braku połączenia");
  expect(calls).toHaveLength(1);
  expect(button("Wznów").disabled).toBe(true);
  await server.link("online");
  await until(() => calls.length === 2, "po powrocie połączenia");
  expect(calls[1]?.workId).toBe("r1");
});

test("zatrzymanie w chwili przerwy kończy serię: zegar ponowienia jej nie budzi", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.fail(CUT);
  await until(() => status() === "paused", "przerwa");
  await click(button("Zakończ"));
  expect(status()).toBe("ended");
  await wait(2600);
  expect(calls).toHaveLength(1);
  expect(status()).toBe("ended");
  expect(plain(runBox())).toContain("Sprawdzone 0 z 3, 3 czekają.");
});

test("błąd, który nie dotyczy rozdziału, zatrzymuje serię, zamiast psuć każdy następny", async () => {
  const { server, calls } = seeded(created("r4", "Powrót", "Rankiem popłynęli z powrotem do domu.", { shelf: BOOK }, "2026-03-01T10:03:00.000Z"));
  await launch(server.backend, HOME);
  await openCheck();
  await until(() => plan().includes("Model:"), "zapowiedź");
  await click(button("Sprawdź 4 rozdziały"));
  await until(() => calls.length === 1, "pierwszy rozdział");
  // Limit zapytań: rozdział wraca na swoje miejsce, nic nie jest nieudane.
  await calls[0]?.fail(new BackendError("Zbyt wiele zapytań.", 429));
  await until(() => status() === "paused", "przerwa z powodu limitu");
  expect(plain(runBox())).toContain("Claude chwilowo nie przyjmuje kolejnych zapytań (limit). Wznów sprawdzanie za chwilę.");
  expect(rows()[0]).toBe("1. Przypłynięcieczeka na swoją kolej");
  await click(button("Wznów"));
  await until(() => calls.length === 2, "wznowione");
  // Dwa błędy serwera z rzędu: trzeci rozdział już nie idzie sam.
  await calls[1]?.fail(new BackendError("Claude nie odpowiedział.", 502));
  await until(() => calls.length === 3, "drugi rozdział");
  await calls[2]?.fail(new BackendError("Claude nie odpowiedział.", 502));
  await until(() => status() === "paused", "przerwa po dwóch błędach");
  await wait(30);
  expect(calls).toHaveLength(3);
  expect(plain(runBox())).toContain("Dwa rozdziały z rzędu skończyły się błędem: „Claude nie odpowiedział.” Sprawdzanie czeka.");
  // Autor kończy: to, co już się nie udało, da się powtórzyć, a resztę sprawdzić później.
  await click(button("Zakończ"));
  expect(status()).toBe("ended");
  expect(plain(runBox())).toContain("Sprawdzone 0 z 4, 2 nieudane, 2 czekają.");
  expect(hasButton("Powtórz nieudane (2)")).toBe(true);
  expect(hasButton("Sprawdź pozostałe (2)")).toBe(true);
});

test("okno zamknięte w trakcie: seria idzie dalej, książka mówi, na czym stoi, a koniec ogłasza komunikat", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await click(button("Zamknij", dialog() as HTMLElement));
  await until(() => dialog() === null, "okno zamknięte");
  expect(plain(document.querySelector('[data-testid="check-status"]'))).toBe("Korekta: trwa, 1 z 3Pokaż");
  // Zamknięte okno nie zwalnia aplikacji do przeładowania: seria dalej trwa.
  expect(isBusy()).toBe(true);
  await visit("#/dzis");
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  await until(() => calls.length === 2, "drugi rozdział");
  await calls[1]?.answer(proof());
  await until(() => calls.length === 3, "trzeci rozdział");
  await calls[2]?.answer(proof());
  await until(() => sync.getState().notice !== null, "komunikat o końcu");
  expect(sync.getState().notice?.text).toBe("Korekta rozdziałów „Wyspa”: sprawdzone 3 z 3.");
  expect(isBusy()).toBe(false);
  await click(button("Pokaż"));
  await until(() => rows().length === 3, "okno z wynikami");
  expect(location.hash).toBe(HOME);
  expect(document.querySelector('[data-testid="check-status"]')).toBeNull();
});

test("zapytanie urwane przy zamkniętym oknie: komunikat mówi o możliwym drugim koszcie, a nie o czekaniu, i ustępuje wiadomości o końcu", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await click(button("Zamknij", dialog() as HTMLElement));
  await until(() => dialog() === null, "okno zamknięte");
  await visit("#/dzis");
  await calls[0]?.fail(CUT);
  await until(() => sync.getState().notice !== null, "komunikat o urwanym zapytaniu");
  // Komunikat zostaje na ekranie dłużej niż chwila przed ponowieniem, więc nie mówi „czeka”.
  expect(sync.getState().notice?.text).toBe("Korekta rozdziałów „Wyspa”: połączenie urwało się, zanim Claude skończył. Rozdział „Przypłynięcie” pójdzie do Claude jeszcze raz; jeśli Claude zdążył go przeczytać, policzy go ponownie.");
  await until(() => calls.length === 2, "ten sam rozdział jeszcze raz");
  expect(calls[1]?.workId).toBe("r1");
  await calls[1]?.answer(proof());
  await until(() => calls.length === 3, "drugi rozdział");
  await calls[2]?.answer(proof());
  await until(() => calls.length === 4, "trzeci rozdział");
  await calls[3]?.answer(proof());
  await until(() => sync.getState().notice?.text === "Korekta rozdziałów „Wyspa”: sprawdzone 3 z 3.", "komunikat o końcu zamiast tamtego");
  expect(isBusy()).toBe(false);
});

test("wyniki czekają po przeładowaniu strony, a rozdziałów bez zmian seria nie wysyła drugi raz sama z siebie", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  await until(() => calls.length === 2, "drugi rozdział");
  await calls[1]?.answer(proof());
  await until(() => calls.length === 3, "trzeci rozdział w toku");
  // Strona znika w połowie serii.
  await shutdown();
  await launch(server.backend, HOME);
  await openCheck();
  await until(() => rows().length === 2, "dwa wyniki z dysku");
  expect(rows()).toEqual(["1. Przypłynięcie1 poprawka do przejrzenia · przed chwilą", "2. Brzegbez błędów · przed chwilą"]);
  expect(runBox()).toBeNull();

  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent === "Nowe sprawdzanie") as HTMLElement;
  await act(async () => void tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  await until(() => plan().includes("Model:"), "nowe sprawdzanie");
  expect(plain(dialog())).toContain("2 rozdziały nie zmieniły się od ostatniego sprawdzenia i są odznaczone: ich wyniki czekają na tym urządzeniu.");
  expect(plan()).toContain("Do Claude pójdzie 1 rozdział");
  expect(calls).toHaveLength(3);
});

test("rozdział zmieniony na innym urządzeniu, gdy jego wynik czeka: lista i panel mówią, że tekst jest już inny", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof(fix("puźno", "późno"), fix("przybił o świcie", "przybił o świtaniu")));
  await until(() => calls.length === 2, "drugi rozdział");
  await server.remote(draft("work.revised", { workId: "r1", revisionId: "r1-2", baseRevisionId: server.library().works.r1?.headRevisionId, text: "Statek przybił w południe, a kapitan poszedł puźno spać.", origin: "editor" }, "telefon"));
  expect(rows()[0]).toBe("1. Przypłynięcie1 poprawka do przejrzenia · rozdział zmieniony od sprawdzenia · przed chwilą");
  await click(row("Przypłynięcie")?.querySelector("button") as HTMLElement);
  await until(() => page().includes("Zostało: 1 poprawka"), "panel z tym, co jeszcze pasuje");
  expect(plain(document.querySelector('[data-testid="kept-note"]'))).toBe("Sprawdzone przed chwilą. Tekst zmienił się od tego czasu; nowy wynik da „Sprawdź ponownie”.");
  expect(page()).toContain("1 poprawka dotyczy fragmentów");
});

test("rozdział wyrzucony do kosza, zanim przyszła jego kolej, jest pominięty z powodem, a zmieniona nazwa książki nie przerywa serii", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await server.remote(draft("work.trashed", { workId: "r2" }, "telefon"));
  await server.remote(draft("shelf.renamed", { from: BOOK, to: "Wyspa mgieł" }, "telefon"));
  await calls[0]?.answer(proof());
  await until(() => calls.length === 2, "następny rozdział");
  expect(calls[1]?.workId).toBe("r3");
  await calls[1]?.answer(proof());
  await visit(`#/z/${encodeURIComponent("Wyspa mgieł")}`);
  if (!dialog()) await openCheck();
  await until(() => status() === "ended", "koniec serii w książce pod nową nazwą");
  expect(plain(runBox())).toContain("Sprawdzone 2 z 3, 1 pominięty.");
  expect(rows().at(-1)).toBe("2. BrzegPominięty: Rozdział jest w koszu.");
});

test("spójność: rozdział idzie razem z tym, co stoi przed nim, a wynik mówi w edytorze, z czym go porównano", async () => {
  const { server, calls } = seeded();
  await launch(server.backend, HOME);
  await openCheck();
  await click(button("Spójność", dialog() as HTMLElement));
  await until(() => plan().includes("Model:"), "zapowiedź");
  expect(plan()).toContain("Razem z każdym rozdziałem idą wszystkie wcześniejsze rozdziały książki, w całości, jako tło.");
  expect(plan()).toContain("rozumowanie: wnikliwe");
  await click(button("Sprawdź 3 rozdziały"));
  await until(() => calls.length === 1, "pierwszy rozdział");
  expect(calls[0]).toMatchObject({ tool: "coherence", workId: "r1", preceding: true });
  const none: CoherenceResult = { findings: [], summary: "Trzyma się.", context: { whole: 0, synopses: 0, omitted: 0 } };
  await calls[0]?.answer(none);
  await until(() => calls.length === 2, "drugi rozdział");
  await calls[1]?.answer({
    findings: [{ quote: "znał morze na pamięć", severity: "niejasność", issue: "Nie wiadomo, skąd je znał.", suggestion: "Jedno słowo o jego pracy." }],
    summary: "Jedna rzecz.",
    context: { whole: 1, synopses: 0, omitted: 0 },
  });
  await until(() => calls.length === 3, "trzeci rozdział");
  // Serwer sprzed tej wersji: odpowiada, ale o tle nic nie mówi.
  await calls[2]?.answer({ findings: [], summary: "Trzyma się." });
  await until(() => status() === "ended", "koniec serii");
  expect(rows()).toEqual(["1. Przypłynięciebez uwag · przed chwilą", "2. Brzeg1 uwaga · przed chwilą", "3. Ciemnośćbez uwag · przed chwilą"]);

  await click(row("Brzeg")?.querySelector("button") as HTMLElement);
  await until(() => page().includes("Nie wiadomo, skąd je znał."), "panel spójności z wynikiem");
  expect(page()).toContain("Ocena razem z tym, co stoi przed rozdziałem: 1 rozdział w całości.");
  // Ponowne sprawdzenie zaczyna od tego samego pytania co seria.
  await click(button("Sprawdź ponownie"));
  await until(() => calls.length === 4, "ponowne sprawdzenie");
  expect(calls[3]).toMatchObject({ tool: "coherence", workId: "r2", preceding: true });
  await calls[3]?.answer(none);

  await visit("#/w/r3");
  await visit(HOME);
  await openCheck();
  await until(() => rows().length === 3, "wyniki");
  await click(row("Ciemność")?.querySelector("button") as HTMLElement);
  await until(() => page().includes("Serwer jest starszy niż ta aplikacja"), "ocena bez tła nazwana po imieniu");
});

test("bez połączenia okno mówi dlaczego i niczego nie wysyła; wyniki sprzed przerwy dalej się otwierają", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  await until(() => calls.length === 2, "drugi rozdział");
  await click(button("Zatrzymaj"));
  await calls[1]?.answer(proof());
  await until(() => status() === "ended", "seria zatrzymana");
  await server.link("offline");
  expect(button("Sprawdź pozostałe (1)").disabled).toBe(true);
  await click(button("Nowe sprawdzanie", runBox() as HTMLElement));
  await until(() => hasButton("Sprawdź 1 rozdział"), "formularz");
  expect(button("Sprawdź 1 rozdział").disabled).toBe(true);
  expect(plain(dialog())).toContain("Do tej funkcji potrzebne jest połączenie z serwerem.");
});

test("panel korekty przy tekście: zapłacony wynik nie znika z zamknięciem panelu", async () => {
  const server = fakeServer({ claude: true });
  server.seed(created("a", "Latarnia", TEXTS.r1));
  const calls = claude(server);
  await openWork(server.backend, "a");
  await click(button("Korekta"));
  await click(button("Sprawdź tekst"));
  await until(() => calls.length === 1, "zapytanie");
  // Panel zamknięty, zanim przyszła odpowiedź.
  await click(button("Zamknij panel"));
  // Otwarty z powrotem dalej na nią czeka i nie da wysłać drugiego zapytania o to samo.
  await click(button("Korekta"));
  expect(page()).toContain("Claude czyta tekst…");
  expect(button("Sprawdź tekst").disabled).toBe(true);
  expect(isBusy()).toBe(true);
  await click(button("Zamknij panel"));
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  expect(isBusy()).toBe(false);
  await click(button("Korekta"));
  await until(() => page().includes("Zostało: 1 poprawka"), "wynik po ponownym otwarciu");
  expect(calls).toHaveLength(1);
  await click(button("Popraw"));
  expect(shown()).toContain("poszedł późno spać");
});

test("ustawienia urządzenia mówią, ile wyników leży na urządzeniu, i dają je usunąć", async () => {
  const { server, calls } = seeded();
  await started(server, calls);
  await calls[0]?.answer(proof(fix("puźno", "późno")));
  await until(() => calls.length === 2, "drugi rozdział");
  await click(button("Zatrzymaj"));
  await calls[1]?.answer(proof());
  await until(() => status() === "ended", "seria zatrzymana");
  await visit("#/ustawienia/urzadzenie");
  await until(() => page().includes("Wyniki korekty i spójności"), "wiersz w ustawieniach");
  const line = [...document.querySelectorAll("p")].find((item) => item.textContent === "Wyniki korekty i spójności")?.closest("div.flex");
  expect(plain(line)).toContain("2 wyniki");
  await click(button("Usuń", line as HTMLElement));
  expect(plain(line)).toContain("Wyników nie ma nigdzie indziej: nowy to nowe zapytanie do Claude.");
  await click(button("Usuń mimo to", line as HTMLElement));
  expect(bases.data.size).toBe(0);
});

test("numery rozdziałów w zdaniu", () => {
  const refs = (...numbers: number[]) => numbers.map((number) => ({ workId: `r${number}`, number, title: "" }));
  expect(numbersOf(refs())).toBe("");
  expect(numbersOf(refs(3))).toBe("3");
  expect(numbersOf(refs(1, 2))).toBe("1 i 2");
  expect(numbersOf(refs(1, 2, 3, 4, 7))).toBe("1–4 i 7");
  expect(numbersOf(refs(1, 3, 4, 5, 8, 9))).toBe("1, 3–5, 8 i 9");
});

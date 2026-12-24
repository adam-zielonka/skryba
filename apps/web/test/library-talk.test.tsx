import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type LibraryAnswer, type LibraryExchange, type LibrarySource, type Work, writingStats } from "@skryba/core";
import { today } from "../src/lib/actions.ts";
import { type FakeServer, button, choose, click, created, draft, fakeServer, hasButton, launch, settled, shutdown, sync, type, until as untilSoon, view, visit } from "./harness.tsx";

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

/** Pytanie do biblioteki, które doszło do Claude na niby. */
interface LibraryCall {
  question: string;
  shelves: string[] | null;
  history: LibraryExchange[];
  /** Odpowiedź Claude; `earlier: null` udaje serwer sprzed dopytań, który tego pola nie zwraca. */
  reply(answer: string | Error, sources?: LibrarySource[], earlier?: number | null): Promise<void>;
}

/** Claude na niby dla pytań do biblioteki: każde pytanie czeka, aż test na nie odpowie. */
function fakeLibraryClaude(server: FakeServer): LibraryCall[] {
  const calls: LibraryCall[] = [];
  server.backend.askLibrary = (question, shelves, history = []) =>
    new Promise<LibraryAnswer>((resolve, reject) => {
      calls.push({
        question,
        shelves,
        history,
        reply: (answer, sources = [], earlier) =>
          act(async () => {
            if (answer instanceof Error) reject(answer);
            else resolve({ answer, sources, queries: ["latarnik"], ...(earlier === null ? {} : { earlier: earlier ?? history.length }) });
          }),
      });
    });
  return calls;
}

const STAIRS = "Latarnik wspinał się po schodach wolno, licząc stopnie. Na górze ktoś już był.";
const FOG = "Mgła przyszła od morza przed świtem i została do południa. Latarnik nie zgasił światła.";
const A: LibrarySource = { workId: "a", title: "Schody", shelf: "Powieść", date: null, quote: "licząc stopnie", at: 42 };
const B: LibrarySource = { workId: "b", title: "Mgła", shelf: "Powieść", date: null, quote: "", at: 0 };

function library(): FakeServer {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    draft("shelf.set", { shelf: "Wypisy", kind: "collection" }),
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    created("a", "Schody", STAIRS, { shelf: "Powieść" }),
    created("b", "Mgła", FOG, { shelf: "Powieść" }),
    created("c", "", "Dziś znowu mgła, cały dzień.", { shelf: "Dziennik", date: "2026-03-01" }),
  );
  return server;
}

const searchInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj w bibliotece"]');
const card = () => document.querySelector<HTMLElement>('[data-testid="search-answer"]');
const turns = () => [...(card()?.querySelectorAll<HTMLElement>('[data-testid="library-turn"]') ?? [])];
const followUp = () => card()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Dopytanie do biblioteki"]') ?? null;
const notice = () => document.querySelector<HTMLElement>("[data-notice]");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-slot="dialog-content"]');
const works = () => Object.values(sync.getState().library.works);
/** Przycisk „Zapytaj Claude” przy polu szukania: na szerokim ekranie z napisem, na wąskim sama ikona. */
const askButtons = () => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === "Zapytaj Claude");

/** Otwiera wyszukiwanie i zadaje pierwsze pytanie z pola szukania. */
async function asked(server: FakeServer, question = "Kto czeka na górze?"): Promise<LibraryCall[]> {
  const calls = fakeLibraryClaude(server);
  await launch(server.backend, "#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  await ask(question);
  return calls;
}

async function ask(question: string): Promise<void> {
  await type(searchInput(), question);
  await click(askButtons()[0] as HTMLButtonElement);
}

async function dopytaj(question: string): Promise<void> {
  await type(followUp(), question);
  await click(button("Dopytaj", card() as HTMLElement));
}

test("dopytanie niesie rozmowę, miejsca źródeł poprzedniej odpowiedzi i zawężenie; okno pokazuje całą rozmowę", async () => {
  const server = library();
  const calls = await asked(server);
  expect(calls[0]).toMatchObject({ question: "Kto czeka na górze?", shelves: null, history: [] });
  // Póki Claude odpowiada, nie da się zadać drugiego pytania ani z pola szukania, ani pod odpowiedzią.
  expect(card()?.textContent).toContain("Claude szuka w bibliotece i czyta fragmenty…");
  expect(askButtons().every((b) => b.disabled)).toBe(true);
  expect(followUp()).toBeNull();

  await calls[0]?.reply("**Nie wiadomo.** Tekst mówi tylko, że ktoś już był.", [A, B]);
  await until(() => turns().length === 1, "pierwsza odpowiedź");
  expect(turns()[0]?.querySelector("strong")?.textContent).toBe("Nie wiadomo.");
  expect([...(turns()[0]?.querySelectorAll("ol button") ?? [])].map((b) => b.textContent)).toEqual(["Schody · Powieść„licząc stopnie”", "Mgła · Powieść"]);
  expect(turns()[0]?.textContent).toContain("Claude szukał słów: latarnik.");
  expect(button("Zamknij odpowiedź", card() as HTMLElement)).toBeTruthy();

  // Dopytanie: idzie pytanie, to, co padło wcześniej, i same miejsca źródeł, bez treści tekstów.
  expect(button("Dopytaj", card() as HTMLElement).disabled).toBe(true);
  await dopytaj("  A w drugim rozdziale?  ");
  expect(calls[1]).toEqual(
    expect.objectContaining({
      question: "A w drugim rozdziale?",
      shelves: null,
      history: [{ question: "Kto czeka na górze?", answer: "**Nie wiadomo.** Tekst mówi tylko, że ktoś już był.", sources: [{ workId: "a", at: 42 }, { workId: "b", at: 0 }] }],
    }),
  );
  expect(followUp()?.value).toBe("");
  expect(button("Dopytaj", card() as HTMLElement).disabled).toBe(true);
  expect(button("Zamknij rozmowę", card() as HTMLElement)).toBeTruthy();
  await calls[1]?.reply("W drugim rozdziale jest tylko mgła.", [B]);
  await until(() => turns().length === 2, "druga odpowiedź");
  expect(turns().map((turn) => turn.querySelector("p")?.textContent)).toEqual(["Kto czeka na górze?", "A w drugim rozdziale?"]);
  expect(card()?.textContent).not.toContain("nie uwzględnia wcześniejszej rozmowy");

  // Zawężenie wybrane w oknie obowiązuje też dopytanie; Ctrl+Enter w polu dopytania pyta o to, co w nim jest.
  await choose(document.querySelector('[aria-label="Zbiór"]'), /^Powieść/);
  await type(followUp(), "A latarnia?");
  await act(async () => {
    followUp()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  expect(calls).toHaveLength(3);
  expect(calls[2]).toMatchObject({ question: "A latarnia?", shelves: ["Powieść"] });
  expect(calls[2]?.history.map((turn) => turn.question)).toEqual(["Kto czeka na górze?", "A w drugim rozdziale?"]);
  expect(calls[2]?.history[1]?.sources).toEqual([{ workId: "b", at: 0 }]);
});

test("rozmowa zostaje po otwarciu źródła i powrocie; o odpowiedzi, która przyszła przy zamkniętym oknie, mówi komunikat", async () => {
  const server = library();
  const calls = await asked(server);
  await calls[0]?.reply("Ktoś już był na górze.", [A]);
  await until(() => turns().length === 1, "odpowiedź");

  // Źródło otwiera tekst i zamyka okno wyszukiwania.
  await click(turns()[0]?.querySelector("ol button") as HTMLElement);
  await until(() => view() !== null && card() === null, "otwarty tekst");
  expect(location.hash).toContain("/w/a");

  // Po powrocie rozmowa jest tam, gdzie była, i da się ją ciągnąć.
  await visit("#/szukaj");
  await until(() => turns().length === 1, "rozmowa po powrocie");
  await dopytaj("A kto to był?");
  expect(calls[1]?.history).toHaveLength(1);

  // Autor zamyka okno, zanim przyjdzie odpowiedź: dowiaduje się o niej z komunikatu i z niego do niej wraca.
  await click(button("Zamknij wyszukiwanie"));
  await until(() => card() === null, "zamknięte okno");
  await calls[1]?.reply("Tego tekst nie mówi.", []);
  await until(() => notice()?.textContent?.includes("Claude odpowiedział na pytanie do biblioteki.") ?? false, "komunikat o odpowiedzi");
  await click(button("Pokaż", notice() as HTMLElement));
  await until(() => turns().length === 2, "rozmowa z komunikatu");
  expect(turns()[1]?.textContent).toContain("Tego tekst nie mówi.");
});

test("pytanie z pola szukania zaczyna nową rozmowę, a poprzednią da się przywrócić; zabłąkane pytanie trafia do pola dopytania", async () => {
  const server = library();
  const calls = await asked(server);
  await calls[0]?.reply("Ktoś już był na górze.", [A]);
  await until(() => turns().length === 1, "odpowiedź");
  await dopytaj("A kto to był?");
  await calls[1]?.reply("Tego tekst nie mówi.");
  await until(() => turns().length === 2, "druga odpowiedź");

  // Autor chciał dopytać, ale wpisał pytanie w pole szukania: to nowa rozmowa, bez wcześniejszej.
  await ask("A co ze światłem?");
  expect(calls[2]).toMatchObject({ question: "A co ze światłem?", history: [] });
  expect(turns()).toHaveLength(0);
  expect(card()?.textContent).toContain("A co ze światłem?");

  // Poprzednia rozmowa wraca cała, pytanie staje w polu dopytania, a odpowiedź na nie, która jest w drodze, przepada.
  await click(button("Przywróć poprzednią rozmowę", card() as HTMLElement));
  expect(turns().map((turn) => turn.querySelector("p")?.textContent)).toEqual(["Kto czeka na górze?", "A kto to był?"]);
  expect(followUp()?.value).toBe("A co ze światłem?");
  expect(hasButton("Przywróć poprzednią rozmowę", card() as HTMLElement)).toBe(false);
  await calls[2]?.reply("Światło paliło się całą noc.");
  expect(turns()).toHaveLength(2);
  expect(card()?.textContent).not.toContain("Światło paliło się");

  // Teraz to samo pytanie idzie jako dopytanie, z rozmową.
  await click(button("Dopytaj", card() as HTMLElement));
  expect(calls[3]?.history.map((turn) => turn.question)).toEqual(["Kto czeka na górze?", "A kto to był?"]);
  await calls[3]?.reply("Latarnik go nie zgasił.", [B]);
  await until(() => turns().length === 3, "trzecia odpowiedź");

  // Nowe pytanie, na które przyszła odpowiedź, też nie ginie przy powrocie: rozmowy zamieniają się miejscami.
  await ask("Skąd przyszła mgła?");
  await calls[4]?.reply("Od morza.", [B]);
  await until(() => turns().length === 1, "odpowiedź w nowej rozmowie");
  await click(button("Przywróć poprzednią rozmowę", card() as HTMLElement));
  expect(turns()).toHaveLength(3);
  await click(button("Przywróć poprzednią rozmowę", card() as HTMLElement));
  expect(turns().map((turn) => turn.querySelector("p")?.textContent)).toEqual(["Skąd przyszła mgła?"]);
  // Dopytanie przesądza, że autor zostaje przy tej rozmowie.
  await dopytaj("O której?");
  expect(calls[5]?.history.map((turn) => turn.question)).toEqual(["Skąd przyszła mgła?"]);
  expect(hasButton("Przywróć poprzednią rozmowę", card() as HTMLElement)).toBe(false);
});

test("zamknięta rozmowa znika z okna i wraca z komunikatu; odpowiedź, która przyszła po zamknięciu, nie otwiera jej z powrotem", async () => {
  const server = library();
  const calls = await asked(server);
  await calls[0]?.reply("Ktoś już był na górze.", [A]);
  await until(() => turns().length === 1, "odpowiedź");

  await click(button("Zamknij odpowiedź", card() as HTMLElement));
  expect(card()).toBeNull();
  expect(notice()?.textContent).toContain("Rozmowa z Claude zamknięta.");
  await click(button("Przywróć", notice() as HTMLElement));
  await until(() => turns().length === 1, "przywrócona rozmowa");

  // Zamknięcie w trakcie dopytania: rozmowa znika, spóźniona odpowiedź nie ma dokąd trafić.
  await dopytaj("A kto to był?");
  await click(button("Zamknij rozmowę", card() as HTMLElement));
  expect(card()).toBeNull();
  await calls[1]?.reply("Tego tekst nie mówi.");
  expect(card()).toBeNull();
  expect(notice()?.textContent ?? "").not.toContain("Claude odpowiedział");
  // Pole szukania znów pyta.
  expect(askButtons()[0]?.disabled).toBe(false);

  // Pytanie zamknięte, zanim przyszła pierwsza odpowiedź, nie zostawia niczego do przywracania.
  await click(button("Przywróć", notice() as HTMLElement));
  await until(() => turns().length === 1, "przywrócona rozmowa");
  await click(button("Zamknij odpowiedź", card() as HTMLElement));
  await ask("Skąd przyszła mgła?");
  await click(button("Zamknij odpowiedź", card() as HTMLElement));
  await calls[2]?.reply("Od morza.");
  expect(card()).toBeNull();
});

test("pytanie bez odpowiedzi: błąd, odmowa i pusta odpowiedź zostawiają pytanie autorowi", async () => {
  const server = library();
  const calls = await asked(server);

  // Pierwsze pytanie zostaje w polu szukania; okno mówi, co się stało, i pozwala zapytać jeszcze raz.
  await calls[0]?.reply(new Error("Serwer nie odpowiada."));
  await until(() => card()?.textContent?.includes("Serwer nie odpowiada.") ?? false, "błąd pierwszego pytania");
  expect(turns()).toHaveLength(0);
  expect(followUp()).toBeNull();
  expect(searchInput()?.value).toBe("Kto czeka na górze?");
  expect(askButtons()[0]?.disabled).toBe(false);
  await click(askButtons()[0] as HTMLButtonElement);
  await calls[1]?.reply("Ktoś już był na górze.", [A]);
  await until(() => turns().length === 1, "odpowiedź po ponowieniu");
  expect(card()?.textContent).not.toContain("Serwer nie odpowiada.");

  // Dopytanie, którego Claude odmówił, wraca do pola.
  await dopytaj("A kto to był?");
  await calls[2]?.reply(new Error("Claude odmówił odpowiedzi na to pytanie."));
  await until(() => card()?.textContent?.includes("Claude odmówił odpowiedzi na to pytanie.") ?? false, "odmowa");
  expect(turns()).toHaveLength(1);
  expect(followUp()?.value).toBe("A kto to był?");

  // Pusta odpowiedź to też brak odpowiedzi, nie pusta wymiana w rozmowie.
  await click(button("Dopytaj", card() as HTMLElement));
  expect(card()?.textContent).not.toContain("Claude odmówił");
  await calls[3]?.reply("   ");
  await until(() => card()?.textContent?.includes("Claude nie dał odpowiedzi na to pytanie.") ?? false, "pusta odpowiedź");
  expect(turns()).toHaveLength(1);
  expect(followUp()?.value).toBe("A kto to był?");

  // Autor zaczął już pisać następne pytanie, zanim przyszedł błąd: jego pole zostaje nietknięte, a błąd mówi, które pytanie przepadło.
  await click(button("Dopytaj", card() as HTMLElement));
  await type(followUp(), "Inne pytanie");
  await calls[4]?.reply(new Error("Serwer nie odpowiada."));
  await until(() => card()?.textContent?.includes("Pytanie „A kto to był?” zostało bez odpowiedzi. Serwer nie odpowiada.") ?? false, "błąd przy zajętym polu");
  expect(followUp()?.value).toBe("Inne pytanie");
});

test("bez sieci nie da się dopytać, starszy serwer odpowiada bez rozmowy, a z długiej rozmowy idzie tylko jej koniec", async () => {
  const server = library();
  const calls = await asked(server);
  await calls[0]?.reply("Odpowiedź 1.", [A]);
  await until(() => turns().length === 1, "odpowiedź");

  // Serwer sprzed dopytań nie zwraca liczby wymian, które dostał Claude: okno mówi, że odpowiedź jest bez rozmowy.
  await dopytaj("Pytanie 2?");
  await calls[1]?.reply("Odpowiedź 2.", [], null);
  await until(() => turns().length === 2, "odpowiedź starszego serwera");
  expect(turns()[1]?.textContent).toContain("Ta odpowiedź nie uwzględnia wcześniejszej rozmowy");
  expect(turns()[0]?.textContent).not.toContain("nie uwzględnia wcześniejszej rozmowy");

  for (let n = 3; n <= 7; n++) {
    await dopytaj(`Pytanie ${n}?`);
    await calls[n - 1]?.reply(`Odpowiedź ${n}.`);
    await until(() => turns().length === n, `odpowiedź ${n}`);
  }
  // Sześć wymian mieści się w tym, co idzie z pytaniem; przy siódmej najstarsza odpada i okno to pokazuje.
  expect(calls[6]?.history).toHaveLength(6);
  const cut = card()?.querySelector('[data-testid="library-cut"]');
  expect(cut?.textContent).toContain("tego, co powyżej, Claude nie dostanie już z następnym pytaniem");
  expect(cut?.closest('[data-testid="library-turn"]')).toBe(turns()[1]);
  await dopytaj("Pytanie 8?");
  expect(calls[7]?.history.map((turn) => turn.question)).toEqual(["Pytanie 2?", "Pytanie 3?", "Pytanie 4?", "Pytanie 5?", "Pytanie 6?", "Pytanie 7?"]);
  await calls[7]?.reply("Odpowiedź 8.");
  await until(() => turns().length === 8, "odpowiedź 8");

  // Bez połączenia zostaje rozmowa i pole, a w miejscu przycisku stoi powód.
  await server.link("offline");
  await until(() => card()?.textContent?.includes("Do tej funkcji potrzebne jest połączenie z serwerem.") ?? false, "powód bez sieci");
  expect(hasButton("Dopytaj", card() as HTMLElement)).toBe(false);
  await type(followUp(), "Pytanie 9?");
  await act(async () => {
    followUp()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  expect(calls).toHaveLength(8);
  expect(followUp()?.value).toBe("Pytanie 9?");
});

test("odpowiedź z biblioteki staje się notatką ze źródłami w wybranym zbiorze, raz", async () => {
  const server = library();
  const calls = await asked(server);
  const answer = "**Nie wiadomo.** Tekst mówi tylko, że ktoś już był.";
  const C: LibrarySource = { workId: "c", title: "", shelf: "Dziennik", date: "2026-03-01", quote: "Dziś znowu\nmgła", at: 0 };
  await calls[0]?.reply(answer, [A, B, C]);
  await until(() => turns().length === 1, "odpowiedź");

  // Pytanie do biblioteki nie ma własnego zbioru: autor wybiera teczkę albo książkę, dziennika nie ma na liście.
  await click(button("Zachowaj jako notatkę", turns()[0]));
  await until(() => dialog() !== null, "wybór zbioru");
  expect(hasButton(/^Wypisy/, dialog() as HTMLElement)).toBe(true);
  expect(hasButton(/^Powieść/, dialog() as HTMLElement)).toBe(true);
  expect(hasButton(/^Dziennik/, dialog() as HTMLElement)).toBe(false);

  // Klawisze naciśnięte w tym oknie nie trafiają do wyszukiwania: Ctrl+Enter nie zadaje pytania z pola szukania.
  const name = dialog()?.querySelector<HTMLInputElement>("#keep-new-name");
  await type(name, "Odpowiedzi");
  await act(async () => {
    name?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  expect(calls).toHaveLength(1);
  expect(turns()).toHaveLength(1);

  await click(button(/^Wypisy/, dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno wyboru");
  const notes = works().filter((work) => work.shelf === "Wypisy");
  expect(notes).toHaveLength(1);
  const note = notes[0] as Work;
  expect(note).toMatchObject({ title: "Kto czeka na górze?", source: "odpowiedź Claude", date: null });
  expect(note.role).toBeUndefined();
  // Pod odpowiedzią stoją źródła: tytuł, zbiór i cytat sprawdzony w tekście; bez cytatu samo wskazanie tekstu.
  expect(note.text).toMatch(/^Odpowiedź Claude z \d{1,2} \p{L}+ \d{4} na pytanie do całej biblioteki\.\n\n/u);
  expect(note.text.endsWith(`\n\n${answer}\n\nŹródła:\n\n- „Schody” (Powieść): „licząc stopnie”\n- „Mgła” (Powieść)\n- wpis z 1 marca 2026 (Dziennik): „Dziś znowu mgła”`)).toBe(true);
  expect(notice()?.textContent).toContain("Odpowiedź zachowana jako notatka w teczce „Wypisy”.");

  // Na miejscu przycisku stoi odnośnik do notatki: drugi raz zachować się nie da, także po zamknięciu i otwarciu okna.
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(false);
  expect(turns()[0]?.querySelector('[data-testid="kept-note"] a')?.getAttribute("href")).toBe(`#/w/${note.id}`);
  await click(button("Zamknij wyszukiwanie"));
  await visit("#/szukaj");
  await until(() => turns().length === 1, "rozmowa po powrocie");
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(false);

  // Notatka bywa potem źródłem następnej odpowiedzi: lista mówi wtedy, że to zachowana odpowiedź, nie tekst autora.
  await dopytaj("A co już o tym wiadomo?");
  await calls[1]?.reply("Jest o tym zachowana odpowiedź.", [{ workId: note.id, title: note.title, shelf: "Wypisy", date: null, quote: "", at: 0 }, A]);
  await until(() => turns().length === 2, "druga odpowiedź");
  expect([...(turns()[1]?.querySelectorAll("ol button") ?? [])].map((b) => b.textContent)).toEqual(["Kto czeka na górze? · Wypisy · zachowana odpowiedź Claude", "Schody · Powieść„licząc stopnie”"]);

  // Serwer dostaje nowy tekst oznaczony jako słowa Claude; statystyki pisania go nie liczą.
  await settled();
  expect(server.history(note.id)).toEqual([expect.objectContaining({ origin: "ai", note: "Odpowiedź Claude na pytanie do całej biblioteki" })]);
  expect(writingStats(sync.getState().library, { from: today(), to: today() })).toMatchObject({ total: 0, bySource: { editor: 0, capture: 0, import: 0, ai: 0 } });
});

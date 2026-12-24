import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, type Work, countWords, streaks, writingStats } from "@skryba/core";
import { today } from "../src/lib/actions.ts";
import { type AskCall, type FakeServer, button, click, created, draft, fakeClaude, fakeServer, hasButton, host, key, openWork, select, settled, shown, shutdown, sync, type, until as untilSoon } from "./harness.tsx";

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
const ANSWER = "**Nie wiadomo.** Tekst mówi tylko, że „ktoś już był”.\n\n- Czytelnik może myśleć o córce.\n- Albo o kimś obcym.";
/** Pierwszy wiersz notatki: czyje to słowa, z którego dnia i o co pytano. */
const lead = (asked: string) => new RegExp(`^Odpowiedź Claude z \\d{1,2} \\p{L}+ \\d{4} na ${asked}\\.\\n\\n`, "u");

const panel = () => host.querySelector('aside[aria-label="Zapytaj o tekst"]') as HTMLElement;
const field = () => panel().querySelector('textarea[aria-label="Pytanie o tekst"]') as HTMLTextAreaElement;
const turns = () => [...panel().querySelectorAll('[data-testid="ask-turn"]')] as HTMLElement[];
const notice = () => document.querySelector("[data-notice]") as HTMLElement | null;
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const works = () => Object.values(sync.getState().library.works);
/** Teksty poza tym, o który pytano. */
const notes = (asked = "a") => works().filter((work) => work.id !== asked && !work.trashed);
const keep = (turn = 0) => click(button("Zachowaj jako notatkę", turns()[turn]));

/** Otwiera tekst, zadaje pytanie i dostaje odpowiedź. */
async function answered(server: FakeServer, workId = "a", question = "Kto czeka na górze?", answer = ANSWER): Promise<AskCall[]> {
  const calls = fakeClaude(server);
  await openWork(server.backend, workId);
  await click(button("Zapytaj"));
  await until(() => panel() !== null, "panel pytań");
  await type(field(), question);
  await click(button("Zapytaj Claude", panel()));
  await calls[0]?.reply(answer);
  await until(() => turns().length === 1, "odpowiedź");
  return calls;
}

test("odpowiedź o rozdziale staje się notatką tej samej książki, a jej słowa nie liczą się jako pisanie autora", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Powieść", kind: "book" }), created("a", "Latarnik", TEXT, { shelf: "Powieść" }));
  const calls = await answered(server);

  await keep();
  expect(notes()).toHaveLength(1);
  const note = notes()[0] as Work;
  expect(note).toMatchObject({ shelf: "Powieść", role: "note", title: "Kto czeka na górze?", source: "odpowiedź Claude", date: null });
  // Notatka zaczyna się od tego, czyje to słowa i o który tekst pytano; odpowiedź stoi pod spodem bez zmian.
  expect(note.text).toMatch(lead("pytanie o tekst „Latarnik”"));
  expect(note.text.endsWith(`\n\n${ANSWER}`)).toBe(true);

  // Komunikat mówi, gdzie notatka jest, a w miejscu przycisku stoi odnośnik do niej: drugi raz zachować się nie da.
  expect(notice()?.textContent).toContain("Odpowiedź zachowana jako notatka w książce „Powieść”.");
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(false);
  expect(turns()[0]?.querySelector('[data-testid="kept-note"]')?.textContent).toContain("Zachowana jako notatka");
  expect(turns()[0]?.querySelector('[data-testid="kept-note"] a')?.getAttribute("href")).toBe(`#/w/${note.id}`);
  // Klawiatura zostaje przy odpowiedzi: fokus przechodzi z przycisku, który zniknął, na odnośnik.
  expect(document.activeElement).toBe(turns()[0]?.querySelector('[data-testid="kept-note"] a'));

  // Serwer dostaje zwykły nowy tekst, oznaczony jako słowa Claude.
  await settled();
  expect(server.history(note.id)).toEqual([{ origin: "ai", note: "Odpowiedź Claude na pytanie o tekst „Latarnik”", base: null, text: note.text }]);
  expect(server.library().works[note.id]).toMatchObject({ shelf: "Powieść", role: "note" });
  // Statystyki: dziś autor nie napisał nic, choć w bibliotece przybyło słów.
  const day = today();
  expect(countWords(note.text)).toBeGreaterThan(20);
  expect(streaks(sync.getState().library, day).today).toBe(0);
  expect(writingStats(sync.getState().library, { from: day, to: day })).toMatchObject({ total: 0, activeDays: 0, bySource: { editor: 0, capture: 0, import: 0, ai: 0 } });

  // Następna odpowiedź ma własny przycisk, a zachowana zostaje zachowana.
  await type(field(), "A czego chce?");
  await click(button("Dopytaj", panel()));
  await calls[1]?.reply("Tego tekst nie mówi.");
  await until(() => turns().length === 2, "druga odpowiedź");
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(false);
  expect(hasButton("Zachowaj jako notatkę", turns()[1])).toBe(true);

  // „Otwórz” z komunikatu prowadzi do notatki; to, co autor w niej dopisze, jest już jego pisaniem.
  await click(button("Otwórz", notice() as HTMLElement));
  await until(() => location.hash === `#/w/${note.id}` && shown() === note.text, "otwarta notatka");
  await select(note.text.length);
  await key(" Sprawdzić w rozdziale drugim.");
  await click(button("Historia"));
  const history = () => host.querySelector('aside[aria-label="Historia zmian"]') as HTMLElement | null;
  await until(() => (history()?.textContent ?? "").includes("odpowiedź Claude"), "historia notatki");
  // Pierwsza wersja to odpowiedź Claude, nie „poprawki”.
  expect(history()?.textContent).not.toContain("poprawki Claude");
  await until(() => streaks(sync.getState().library, day).today === 4, "cztery słowa autora");
  expect(writingStats(sync.getState().library, { from: day, to: day }).bySource).toEqual({ editor: 4, capture: 0, import: 0, ai: 0 });
});

test("odpowiedź o tekście z teczki zostaje w tej teczce; po wyrzuceniu notatki do kosza da się ją zachować ponownie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnik", TEXT));
  await answered(server);

  // Dwa kliknięcia pod rząd w to samo miejsce: po pierwszym przycisku już nie ma.
  const pressed = button("Zachowaj jako notatkę", turns()[0]);
  await click(pressed);
  await click(pressed);
  expect(notes()).toHaveLength(1);
  const note = notes()[0] as Work;
  expect(note).toMatchObject({ shelf: "Opowiadania", title: "Kto czeka na górze?" });
  expect(note.role).toBeUndefined();
  expect(notice()?.textContent).toContain("Odpowiedź zachowana jako notatka w teczce „Opowiadania”.");
  await settled();
  expect(server.posted.filter((event) => event.type === "work.created")).toHaveLength(1);

  // Autor wyrzucił notatkę na innym urządzeniu: przy odpowiedzi wraca przycisk i druga notatka jest już świadomą decyzją.
  await server.remote(draft("work.trashed", { workId: note.id }, "telefon"));
  await until(() => hasButton("Zachowaj jako notatkę", turns()[0]), "przycisk po wyrzuceniu notatki");
  await keep();
  expect(notes()).toHaveLength(1);
  expect(notes()[0]?.id).not.toBe(note.id);
  expect(works().filter((work) => work.id !== "a")).toHaveLength(2);
});

test("przy wpisie dziennika autor wybiera teczkę albo książkę, może też założyć nową teczkę", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("a", "", TEXT, { shelf: "Dziennik", date: "2026-03-03" }),
    created("b", "Szkic", "Krótki szkic.", { shelf: "Pomysły" }),
  );
  const calls = await answered(server);

  await keep();
  // Nic nie powstaje, dopóki autor nie wskaże miejsca; dzienniki nie są miejscem na notatkę.
  expect(notes()).toHaveLength(1);
  expect(dialog()?.textContent).toContain("Zachowaj jako notatkę");
  expect(hasButton("Pomysły", dialog() as HTMLElement)).toBe(true);
  expect(hasButton("Powieść", dialog() as HTMLElement)).toBe(true);
  expect(hasButton("Dziennik", dialog() as HTMLElement)).toBe(false);
  expect(hasButton("Sennik", dialog() as HTMLElement)).toBe(false);

  // Nazwa zajęta przez dziennik albo przez zbiór z listy nie zakłada drugiego zbioru.
  const name = () => dialog()?.querySelector("#keep-new-name") as HTMLInputElement;
  expect(button("Załóż i zachowaj", dialog() as HTMLElement).disabled).toBe(true);
  await type(name(), "Sennik");
  expect(dialog()?.textContent).toContain("Tak nazywa się już dziennik. Wybierz inną nazwę.");
  expect(button("Załóż i zachowaj", dialog() as HTMLElement).disabled).toBe(true);
  await type(name(), " Pomysły ");
  expect(dialog()?.textContent).toContain("Zbiór o tej nazwie już istnieje — wybierz go z listy powyżej.");
  expect(button("Załóż i zachowaj", dialog() as HTMLElement).disabled).toBe(true);

  await type(name(), "Notatki o dzienniku");
  await click(button("Załóż i zachowaj", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  const note = notes().find((work) => work.id !== "b") as Work;
  expect(note).toMatchObject({ shelf: "Notatki o dzienniku", title: "Kto czeka na górze?" });
  expect(note.role).toBeUndefined();
  // Wpis bez tytułu nazywa jego data.
  expect(note.text).toMatch(lead("pytanie o wpis z 3 marca 2026"));
  expect(sync.getState().library.shelves["Notatki o dzienniku"]?.kind).toBe("collection");
  expect(notice()?.textContent).toContain("Odpowiedź zachowana jako notatka w teczce „Notatki o dzienniku”.");
  expect(document.activeElement).toBe(turns()[0]?.querySelector('[data-testid="kept-note"] a'));

  // Druga odpowiedź idzie do książki: tam jest notatką, nie rozdziałem.
  await type(field(), "A czego chce?");
  await click(button("Dopytaj", panel()));
  await calls[1]?.reply("Tego tekst nie mówi.");
  await until(() => turns().length === 2, "druga odpowiedź");
  await keep(1);
  await click(button("Powieść", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  const second = notes().find((work) => work.shelf === "Powieść") as Work;
  expect(second).toMatchObject({ role: "note", title: "A czego chce?" });
  expect(notice()?.textContent).toContain("Odpowiedź zachowana jako notatka w książce „Powieść”.");
  await settled();
  expect(server.library().works[second.id]?.role).toBe("note");
  expect(server.library().works.a?.shelf).toBe("Dziennik");
});

test("okno wyboru zamknięte bez decyzji niczego nie zakłada; w pustej bibliotece zostaje sama nowa teczka", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Dziennik", kind: "journal" }), created("a", "Poniedziałek", TEXT, { shelf: "Dziennik", date: "2026-03-02" }));
  await answered(server);

  await keep();
  expect(dialog()?.textContent).toContain("Załóż teczkę na notatki");
  expect(dialog()?.querySelectorAll("section")).toHaveLength(0);
  await click(button("Zamknij", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  expect(notes()).toHaveLength(0);
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(true);
  expect(Object.keys(sync.getState().library.shelves)).toEqual(["Dziennik"]);
});

test("długie pytanie: tytuł notatki jest jego początkiem, a całość stoi w treści", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnik", TEXT));
  const question = `Czy latarnik ${"naprawdę ".repeat(40)}wie, kto czeka na górze?\nI czy czytelnik ma to zgadnąć sam?`;
  await answered(server, "a", question);

  await keep();
  const note = notes()[0] as Work;
  expect(note.title.length).toBeLessThanOrEqual(300);
  expect(note.title.endsWith("…")).toBe(true);
  expect(note.title.startsWith("Czy latarnik naprawdę naprawdę")).toBe(true);
  // Tytuł nie urywa słowa w połowie.
  expect(note.title.slice(0, -1).split(" ").every((word) => ["Czy", "latarnik", "naprawdę"].includes(word))).toBe(true);
  const lines = note.text.split("\n\n");
  expect(lines[1]).toBe(`> Czy latarnik ${"naprawdę ".repeat(40)}wie, kto czeka na górze?\n> I czy czytelnik ma to zgadnąć sam?`);
  expect(note.text.endsWith(`\n\n${ANSWER}`)).toBe(true);
  await settled();
  expect(server.library().works[note.id]?.title).toBe(note.title);
});

test("bez sieci notatka powstaje na urządzeniu i wychodzi po powrocie połączenia", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnik", TEXT));
  await answered(server);

  await server.link("offline");
  await keep();
  const note = notes()[0] as Work;
  expect(note.shelf).toBe("Opowiadania");
  expect(server.library().works[note.id]).toBeUndefined();
  expect(sync.getState().pendingCount).toBeGreaterThan(0);

  await server.link("online");
  await settled();
  expect(server.library().works[note.id]?.text).toBe(note.text);
});

test("serwer odmawia notatki: odpowiedź daje się zachować jeszcze raz, a treść nie ginie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnik", TEXT));
  await answered(server);
  // Serwer, który z jakiegoś powodu nie przyjmuje nowego tekstu.
  const post = server.backend.postEvents;
  let refusing = true;
  server.backend.postEvents = async (events) => {
    const refused: AnyDraftEvent[] = refusing ? events.filter((event) => event.type === "work.created") : [];
    const result = await post(events.filter((event) => !refused.includes(event)));
    return { ...result, rejected: [...result.rejected, ...refused.map((event) => ({ id: event.id, reason: "Serwer nie przyjmuje nowych tekstów." }))] };
  };

  await keep();
  const note = notes()[0] as Work;
  await until(() => sync.getState().library.works[note.id] === undefined, "odrzucona notatka");
  // Odmowa jest ostateczna: tekstu nie ma, ale jego treść wróciła jako zapisek, a przy odpowiedzi znów jest przycisk.
  expect(hasButton("Zachowaj jako notatkę", turns()[0])).toBe(true);
  expect(Object.values(sync.getState().library.captures).some((capture) => capture.text.includes("Tekst mówi tylko"))).toBe(true);

  refusing = false;
  await keep();
  await settled();
  expect(notes()).toHaveLength(1);
  expect(server.library().works[notes()[0]?.id ?? ""]?.title).toBe("Kto czeka na górze?");
});

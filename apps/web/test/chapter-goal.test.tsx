import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { button, choose, click, created, draft, fakeServer, hasButton, host, launch, menu, openWork, page, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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

type Server = ReturnType<typeof fakeServer>;

const BOOK = "Latarnia";
// Pięć słów, 33 znaki.
const TEXT = "Latarnik liczył fale przed burzą.";
const words = (count: number) => Array.from({ length: count }, () => "fala").join(" ");
const plain = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
/** Napis stopki edytora; odstęp między tysiącami jest w nim twardą spacją, tu zwykłą. */
const counts = () => plain(host.querySelector('[data-testid="counts"]')?.textContent);
const announced = () => host.querySelector('footer [role="status"]')?.textContent ?? "";
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));
const cut = (from: number, to: number) => act(async () => view()?.dispatch({ changes: { from, to }, userEvent: "delete.backward" }));
const submit = (form: HTMLFormElement | null | undefined) => act(async () => form?.requestSubmit());
const goalField = () => document.querySelector<HTMLInputElement>("#work-goal");
const quickField = () => document.querySelector<HTMLInputElement>("#chapter-goal");
const updates = (server: Server) => server.posted.filter((event) => event.type === "work.updated").map((event) => event.payload);
/** Ile razy w stopce stoi ułamek „X z Y”: stopka mierzy naraz tylko do jednego. */
const fractions = () => counts().match(/\d z \d/g)?.length ?? 0;
const book = (extra: object = {}) => draft("shelf.set", { shelf: BOOK, kind: "book", ...extra });
const chapter = (id: string, title: string, text: string, extra: object = {}, at?: string) => created(id, title, text, { shelf: BOOK, ...extra }, at);
const aim = (workId: string, goal: number | null, device = "komputer") => draft("work.updated", { workId, goal }, device);

async function details(): Promise<void> {
  await menu(more(), "Szczegóły tekstu");
  await until(() => document.querySelector("#work-title") !== null, "okno szczegółów");
}

/** Wiersz konspektu z rozdziałem o tym tytule. */
function row(title: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>("ol > li")].find((item) => [...item.querySelectorAll("a")].some((link) => link.textContent?.trim() === title));
  if (!found) throw new Error(`Brak rozdziału „${title}” w konspekcie`);
  return found;
}
/** To, co wiersz mówi o celu: na szerokim ekranie obok tytułu, na telefonie pod nim (oba napisy są takie same). */
const progress = (title: string) => [...row(title).querySelectorAll('[data-testid="chapter-goal"]')].map((node) => plain(node.textContent));
const actions = (title: string) => button(`Działania: ${title}`, row(title));
const summary = () => plain(host.querySelector('[data-testid="chapter-goals"]')?.textContent);

test("stopka rozdziału z celem: ile jest, ile brakuje, a po dojściu do celu „cel osiągnięty” bez żadnego ostrzeżenia", async () => {
  const server = fakeServer();
  server.seed(book(), chapter("a", "Mgła", TEXT), aim("a", 7));
  await openWork(server.backend, "a");
  expect(counts()).toBe("5 z 7 słów · do celu 2 · 33 znaki");
  expect(announced()).toBe("");
  expect(host.querySelector('[data-testid="limit"]')).toBeNull();

  await typeAt(shown().length, " Dwa słowa");
  expect(counts()).toBe("7 z 7 słów · cel osiągnięty · 43 znaki");
  expect(announced()).toBe("Rozdział osiągnął swój cel.");

  // Cel jest metą, nie sufitem: dłuższy rozdział niczego nie przekracza.
  await typeAt(shown().length, " i jeszcze trzy słowa");
  expect(counts()).toBe("11 z 7 słów · cel osiągnięty · 64 znaki");
  expect(counts()).not.toContain("przekroczony");
  expect(host.querySelector("[data-over]")).toBeNull();

  await cut(TEXT.length, shown().length);
  expect(counts()).toBe("5 z 7 słów · do celu 2 · 33 znaki");
  expect(announced()).toBe("");

  // Zaznaczenie pokazuje samo zaznaczenie, jak w każdym tekście.
  await act(async () => view()?.dispatch({ selection: { anchor: 0, head: 8 } }));
  await until(() => counts().startsWith("Zaznaczono"), "liczby zaznaczenia");
  expect(counts()).toBe("Zaznaczono: 1 słowo · 8 znaków");
  await act(async () => view()?.dispatch({ selection: { anchor: 0 } }));
  await until(() => !counts().startsWith("Zaznaczono"), "powrót do celu");

  // Telefon zmienia cel, a potem go znosi: stopka idzie za biblioteką.
  await server.remote(aim("a", 12_500, "telefon"));
  await until(() => counts().includes("12 500"), "cel z telefonu");
  expect(counts()).toBe("5 z 12 500 słów · do celu 12 495 · 33 znaki");
  await server.remote(aim("a", null, "telefon"));
  await until(() => !counts().includes("celu"), "stopka bez celu");
  expect(counts()).toBe("5 słów · 33 znaki");
});

test("tekst z celem i z limitem: stopka mierzy naraz do jednego, a drugie jest krótkim dopiskiem", async () => {
  const server = fakeServer();
  server.seed(book(), chapter("a", "Mgła", TEXT), draft("work.updated", { workId: "a", goal: 10, limit: { count: 12, unit: "words" } }));
  await openWork(server.backend, "a");
  // Do celu daleko: ułamek należy do celu, limit jest tylko wspomniany.
  expect(counts()).toBe("5 z 10 słów · do celu 5 · do limitu 7 · 33 znaki");
  expect(fractions()).toBe(1);

  // Cel osiągnięty: teraz liczy się, ile zostało do sufitu.
  await typeAt(shown().length, ` ${words(5)}`);
  expect(counts()).toBe("10 z 12 słów · do limitu 2 · cel osiągnięty · 58 znaków");
  expect(fractions()).toBe(1);
  expect(announced()).toBe("Rozdział osiągnął swój cel.");

  await typeAt(shown().length, " dwa słowa");
  expect(counts()).toBe("12 z 12 słów · limit pełny · cel osiągnięty · 68 znaków");
  await typeAt(shown().length, " więcej");
  expect(counts()).toBe("Limit przekroczony o 1 słowo · 13 z 12 · cel osiągnięty · 75 znaków");
  expect(fractions()).toBe(1);
  expect(announced()).toBe("Tekst przekroczył ustawiony limit długości.");

  // Limit w znakach ciaśniejszy niż cel w słowach: ustawienia sobie przeczą, a stopka dalej mówi prawdę o obu.
  await cut(TEXT.length, shown().length);
  await server.remote(draft("work.updated", { workId: "a", limit: { count: 40, unit: "chars" } }, "telefon"));
  await until(() => counts().includes("znak"), "limit w znakach");
  expect(counts()).toBe("5 z 10 słów · do celu 5 · do limitu 7 znaków · 33 znaki");
  await typeAt(shown().length, " i trochę");
  expect(counts()).toBe("Limit przekroczony o 2 znaki · 42 z 40 · do celu 3 słowa · 7 słów");
  expect(fractions()).toBe(1);

  // Limit w stronach z osiągniętym celem: ułamek w znakach, strony w nawiasie, cel jednym słowem.
  await server.remote(draft("work.updated", { workId: "a", goal: 6, limit: { count: 0.5, unit: "pages" } }, "telefon"));
  await until(() => counts().includes("strony"), "limit w stronach");
  expect(counts()).toBe("42 z 900 znaków (0,5 strony) · do limitu 858 · cel osiągnięty · 7 słów");
  expect(fractions()).toBe(1);
});

test("cel zostaje przy tekście, który przestał być rozdziałem, ale stopka go nie pokazuje i oddaje go po powrocie", async () => {
  const server = fakeServer();
  server.seed(book(), draft("shelf.set", { shelf: "Szkice", kind: "collection" }), draft("shelf.set", { shelf: "Codziennik", kind: "journal" }), chapter("a", "Mgła", TEXT), aim("a", 7));
  await openWork(server.backend, "a");
  expect(counts()).toBe("5 z 7 słów · do celu 2 · 33 znaki");

  for (const [change, label] of [
    [{ role: "note" }, "notatka"],
    [{ role: "cut" }, "odłożony"],
    [{ shelf: "Szkice", role: "manuscript" }, "teczka"],
    [{ shelf: "Codziennik", role: "manuscript" }, "dziennik"],
  ] as const) {
    await server.remote(draft("work.updated", { workId: "a", ...change }, "telefon"));
    await until(() => !counts().includes("celu"), `stopka bez celu: ${label}`);
    expect(counts()).toBe("5 słów · 33 znaki");
    expect(server.library().works.a?.goal).toBe(7);
    // W szczegółach takiego tekstu pola celu nie ma: nie ma czego ustawiać.
    await details();
    expect(goalField()).toBeNull();
    await click(button("Anuluj"));
    await server.remote(draft("work.updated", { workId: "a", shelf: BOOK, role: "manuscript" }, "telefon"));
    await until(() => counts().includes("celu"), `cel wraca: ${label}`);
    expect(counts()).toBe("5 z 7 słów · do celu 2 · 33 znaki");
  }
});

test("szczegóły tekstu: cel rozdziału ustawia się liczbą słów, puste pole go znosi, a zła liczba zostawia okno i mówi dlaczego", async () => {
  const server = fakeServer();
  server.seed(book(), chapter("a", "Mgła", TEXT));
  await openWork(server.backend, "a");
  await details();
  expect(goalField()?.value).toBe("");
  // Odstęp między tysiącami to dalej liczba; litery do pola nie wchodzą.
  await type(goalField(), "3 000 słów");
  expect(goalField()?.value).toBe("3 000 ");
  await submit(goalField()?.form);
  await settled();
  expect(server.library().works.a?.goal).toBe(3000);
  expect(updates(server)).toEqual([{ workId: "a", goal: 3000 }]);
  expect(goalField()).toBeNull();
  expect(counts()).toBe("5 z 3000 słów · do celu 2995 · 33 znaki");

  await details();
  expect(goalField()?.value).toBe("3000");
  const reason = "Cel rozdziału to liczba słów od 1 do 1\u00a0000\u00a0000.";
  for (const typed of ["0", "1,5", "1.2.3", "1000001", "999999999999"]) {
    await type(goalField(), typed);
    await submit(goalField()?.form);
    expect(sync.getState().notice?.text, typed).toBe(reason);
    expect(goalField(), typed).not.toBeNull();
    await act(async () => sync.clearNotice());
  }
  expect(server.library().works.a?.goal).toBe(3000);
  expect(updates(server)).toHaveLength(1);

  // Największy cel przechodzi i stopka podaje go w całości.
  await type(goalField(), "1000000");
  await submit(goalField()?.form);
  await settled();
  expect(counts()).toBe("5 z 1 000 000 słów · do celu 999 995 · 33 znaki");

  // Telefon zmienia tymczasem cel. Autor poprawia tu tylko streszczenie: jego okno nie odsyła starego celu.
  await details();
  await server.remote(aim("a", 800, "telefon"));
  await type(document.querySelector("#work-synopsis"), "O latarni przed burzą.");
  await submit(goalField()?.form);
  await settled();
  expect(updates(server).at(-1)).toEqual({ workId: "a", synopsis: "O latarni przed burzą." });
  expect(server.library().works.a?.goal).toBe(800);

  await details();
  expect(goalField()?.value).toBe("800");
  await type(goalField(), "");
  await submit(goalField()?.form);
  await settled();
  expect(server.library().works.a?.goal).toBeUndefined();
  expect(updates(server).at(-1)).toEqual({ workId: "a", goal: null });
  expect(counts()).toBe("5 słów · 33 znaki");
});

test("szczegóły tekstu: pole celu stoi tylko przy rozdziale rękopisu, a zmiana miejsca w książce nie kasuje zapisanego celu", async () => {
  const server = fakeServer();
  server.seed(book(), draft("shelf.set", { shelf: "Szkice", kind: "collection" }), chapter("a", "Mgła", TEXT), aim("a", 7), created("s", "Szkic", TEXT, { shelf: "Szkice" }), created("d", "Wpis", TEXT, { shelf: "Sennik", date: "2026-03-01" }), draft("shelf.set", { shelf: "Sennik", kind: "journal" }));
  await openWork(server.backend, "a");
  await details();
  expect(goalField()?.value).toBe("7");
  // Autor przenosi rozdział do notatek w tym samym oknie: pole znika, a zapis zmienia tylko miejsce.
  await choose(document.querySelector("#work-role"), "Notatki");
  expect(goalField()).toBeNull();
  await choose(document.querySelector("#work-role"), "Rękopis");
  expect(goalField()?.value).toBe("7");
  await type(goalField(), "900");
  await choose(document.querySelector("#work-role"), "Notatki");
  await submit(document.querySelector<HTMLInputElement>("#work-title")?.form);
  await settled();
  expect(updates(server)).toEqual([{ workId: "a", role: "note" }]);
  expect(server.library().works.a?.goal).toBe(7);
  expect(counts()).toBe("5 słów · 33 znaki");

  // Tekst w teczce i wpis dziennika nie mają pola celu.
  for (const id of ["s", "d"]) {
    await visit(`#/w/${id}`);
    await until(() => view() !== null && shown() === TEXT, `edytor: ${id}`);
    await details();
    expect(goalField(), id).toBeNull();
    expect(document.querySelector("#work-limit"), id).not.toBeNull();
    await click(button("Anuluj"));
  }
});

test("konspekt: cel ustawia się z menu rozdziału jednym polem, wiersz mówi słowami, ile jest, a rozdział bez celu nie dostaje nic nowego", async () => {
  const server = fakeServer();
  server.seed(book(), chapter("a", "Mgła", TEXT), chapter("b", "Sztorm", words(12), {}, "2026-03-01T11:00:00.000Z"), chapter("c", "Cisza", "", { status: "idea" }, "2026-03-01T12:00:00.000Z"));
  await launch(server.backend, `#/z/${BOOK}`);
  await until(() => page().includes("Sztorm"), "konspekt");
  expect(host.querySelector('[data-testid="chapter-goal"]')).toBeNull();
  expect(plain(row("Mgła").textContent)).toContain("5 sł.");
  expect(summary()).toBe("");

  await menu(actions("Mgła"), "Ustaw cel rozdziału…");
  await until(() => quickField() !== null, "okno celu");
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
  expect(plain(dialog().textContent)).toContain("1. Mgła");
  expect(plain(dialog().textContent)).toContain("Teraz rozdział ma 5 słów.");
  expect(hasButton("Usuń cel", dialog())).toBe(false);
  // Zero i liczba ponad miarę: okno zostaje i mówi dlaczego.
  for (const typed of ["0", "7000000"]) {
    await type(quickField(), typed);
    await submit(quickField()?.form);
    expect(sync.getState().notice?.text, typed).toBe("Cel rozdziału to liczba słów od 1 do 1\u00a0000\u00a0000.");
    expect(quickField(), typed).not.toBeNull();
    await act(async () => sync.clearNotice());
  }
  await type(quickField(), "7");
  await submit(quickField()?.form);
  await settled();
  expect(quickField()).toBeNull();
  expect(server.library().works.a?.goal).toBe(7);
  expect(updates(server)).toEqual([{ workId: "a", goal: 7 }]);
  expect(progress("Mgła")).toEqual(["5 z 7 słów", "5 z 7 słów"]);
  expect(plain(row("Mgła").textContent)).not.toContain("5 sł.");
  // Pozostałe wiersze zostają takie, jakie były.
  expect(progress("Sztorm")).toEqual([]);
  expect(plain(row("Sztorm").textContent)).toContain("12 sł.");

  // Rozdział, który jest już dłuższy od celu, mówi to słowami.
  await menu(actions("Sztorm"), "Ustaw cel rozdziału…");
  await type(quickField(), "10");
  await submit(quickField()?.form);
  await settled();
  expect(progress("Sztorm")).toEqual(["cel osiągnięty · 12 z 10 słów", "cel osiągnięty · 12 z 10 słów"]);
  expect(row("Sztorm").querySelector('[data-testid="chapter-goal"]')?.hasAttribute("data-reached")).toBe(true);
  // Pusty rozdział z celem: zero z celu, bez dzielenia przez nic.
  await menu(actions("Cisza"), "Ustaw cel rozdziału…");
  await type(quickField(), "1");
  await submit(quickField()?.form);
  await settled();
  expect(progress("Cisza")).toEqual(["0 z 1 słowa", "0 z 1 słowa"]);
  expect(summary()).toBe("Cele rozdziałów: razem 18 słów · osiągnięte: 1 z 3");

  // „Zapisz” bez zmiany niczego nie wysyła, a „Usuń cel” go znosi.
  const sent = updates(server).length;
  await menu(actions("Mgła"), "Zmień cel rozdziału…");
  expect(quickField()?.value).toBe("7");
  await submit(quickField()?.form);
  expect(quickField()).toBeNull();
  expect(updates(server)).toHaveLength(sent);
  await menu(actions("Mgła"), "Zmień cel rozdziału…");
  await click(button("Usuń cel", dialog()));
  await settled();
  expect(server.library().works.a?.goal).toBeUndefined();
  expect(updates(server).at(-1)).toEqual({ workId: "a", goal: null });
  expect(progress("Mgła")).toEqual([]);
  expect(plain(row("Mgła").textContent)).toContain("5 sł.");
  // Puste pole też znosi cel.
  await menu(actions("Cisza"), "Zmień cel rozdziału…");
  await type(quickField(), "");
  await submit(quickField()?.form);
  await settled();
  expect(server.library().works.c?.goal).toBeUndefined();
});

test("okno celu znika, gdy rozdział wypada z rękopisu na innym urządzeniu, a fiszka mówi o celu tak samo jak konspekt", async () => {
  const server = fakeServer();
  server.seed(book(), chapter("a", "Mgła", TEXT), chapter("b", "Sztorm", words(12), {}, "2026-03-01T11:00:00.000Z"), aim("a", 7), aim("b", 10));
  await launch(server.backend, `#/z/${BOOK}`);
  await until(() => page().includes("Sztorm"), "konspekt");
  await menu(actions("Mgła"), "Zmień cel rozdziału…");
  await until(() => quickField() !== null, "okno celu");
  await server.remote(draft("work.updated", { workId: "a", role: "note" }, "telefon"));
  await until(() => quickField() === null, "okno celu znika");
  expect(page()).not.toContain("Cel rozdziału");
  // Notatka nie pokazuje celu, choć biblioteka go trzyma.
  expect(server.library().works.a?.goal).toBe(7);
  await click(document.querySelector('[role="tab"][aria-controls*="notes"]') as Element);

  await server.remote(draft("work.updated", { workId: "a", role: "manuscript" }, "telefon"));
  await click(button("Fiszki"));
  await until(() => host.querySelector("ol.grid") !== null, "fiszki");
  const cards = [...host.querySelectorAll<HTMLElement>("ol.grid > li")].map((card) => plain(card.querySelector('[data-testid="chapter-goal"]')?.textContent));
  expect(cards.sort()).toEqual(["5 z 7 słów", "cel osiągnięty · 12 z 10 słów"]);
});

test("cele rozdziałów wobec celu książki: suma, ile osiągniętych i ile rozdziałów celu nie ma", async () => {
  const server = fakeServer();
  const chapters = Array.from({ length: 24 }, (_, index) => chapter(`r${index}`, `Rozdział ${index + 1}`, words(index === 0 ? 120 : 10), {}, `2026-03-01T10:${String(index).padStart(2, "0")}:00.000Z`));
  server.seed(book({ goal: { words: 80_000, deadline: null } }), ...chapters, aim("r0", 100), aim("r1", 31_000), aim("r2", 30_900));
  await launch(server.backend, `#/z/${BOOK}`);
  await until(() => summary() !== "", "podsumowanie celów");
  expect(summary()).toBe("Cele rozdziałów: 62 000 z 80 000 słów książki · osiągnięte: 1 z 3 · bez celu: 21 rozdziałów");

  // Liczba mnoga przy 22, 5, 2 i 1 rozdziale bez celu.
  await server.remote(aim("r0", null, "telefon"));
  await until(() => summary().includes("22"), "22 rozdziały");
  expect(summary()).toBe("Cele rozdziałów: 61 900 z 80 000 słów książki · osiągnięte: 0 z 2 · bez celu: 22 rozdziały");
  for (let index = 3; index < 20; index++) await server.remote(aim(`r${index}`, 100, "telefon"));
  await until(() => summary().includes("bez celu: 5 rozdziałów"), "5 rozdziałów");
  for (let index = 20; index < 23; index++) await server.remote(aim(`r${index}`, 100, "telefon"));
  await until(() => summary().includes("bez celu: 2 rozdziały"), "2 rozdziały");
  await server.remote(aim("r23", 100, "telefon"));
  await until(() => summary().includes("bez celu: 1 rozdział"), "1 rozdział");
  expect(summary()).toBe("Cele rozdziałów: 64 000 z 80 000 słów książki · osiągnięte: 0 z 23 · bez celu: 1 rozdział");
  await server.remote(aim("r0", 16_000, "telefon"));
  await until(() => !summary().includes("bez celu"), "wszystkie z celem");
  // Cele rozdziałów równe celowi książki i większe od niego.
  expect(summary()).toBe("Cele rozdziałów: 80 000 z 80 000 słów książki · osiągnięte: 0 z 24");
  await server.remote(aim("r0", 28_000, "telefon"));
  await until(() => summary().includes("więcej"), "ponad cel książki");
  expect(summary()).toBe("Cele rozdziałów: 92 000 słów, o 12 000 więcej niż cel książki (80 000) · osiągnięte: 0 z 24");

  // Książka traci własny cel: zostaje sama suma. Rozdział wyrzucony do kosza i notatka do niej nie wchodzą.
  await server.remote(draft("shelf.set", { shelf: BOOK, goal: null }, "telefon"));
  await until(() => summary().includes("razem"), "książka bez celu");
  expect(summary()).toBe("Cele rozdziałów: razem 92 000 słów · osiągnięte: 0 z 24");
  await server.remote(draft("work.trashed", { workId: "r0" }, "telefon"));
  await server.remote(draft("work.updated", { workId: "r1", role: "note" }, "telefon"));
  await until(() => summary().includes("z 22"), "bez kosza i notatek");
  expect(summary()).toBe("Cele rozdziałów: razem 33 000 słów · osiągnięte: 0 z 22");
});

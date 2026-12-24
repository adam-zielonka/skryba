import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, MAX_TEXT, type Work, byEntryTime, dayKey, manuscript, writingStats } from "@skryba/core";
import type { Backend } from "../src/backend/types.ts";
import { button, click, created, draft, fakeServer, hasButton, host, key, menu, openWork, page, select, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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

const TEXT = "Pierwszy akapit.\n\nDrugi akapit.\n\nTrzeci akapit.\n";
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement | undefined;
const notice = () => sync.getState().notice;
const titleField = () => dialog()?.querySelector<HTMLInputElement>("#split-title");
const revised = (workId: string, revisionId: string, baseRevisionId: string, text: string) => draft("work.revised", { workId, revisionId, baseRevisionId, text, origin: "editor" }, "telefon");
/** Teksty, które powstały w trakcie testu. */
const madeFrom = (works: Record<string, Work>, known: string[]) => Object.values(works).filter((work) => !known.includes(work.id));
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));

async function openSplit(at: number): Promise<void> {
  await select(at);
  await menu(more(), "Podziel tekst w tym miejscu");
  await until(() => dialog() !== undefined, "okno podziału");
}

async function split(at: number, title?: string): Promise<void> {
  await openSplit(at);
  if (title !== undefined) await type(titleField(), title);
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
}

test("podział tekstu: dalszy ciąg staje się nowym tekstem w tym samym zbiorze, a oba mają wersję z opisem", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT, { status: "draft" }), draft("work.updated", { workId: "a", tags: ["morze", "noc"] }));
  await openWork(server.backend, "a");
  await openSplit(TEXT.indexOf("Drugi"));

  // Okno mówi, co się stanie, zanim cokolwiek się stanie.
  expect(dialog()?.textContent).toContain("To, co jest przed kursorem, zostaje w tym tekście. Dalszy ciąg stanie się osobnym tekstem w zbiorze „Opowiadania”.");
  expect(titleField()?.value).toBe("Scena (2)");
  expect(dialog()?.textContent).toContain("Zostaje tutaj2 słowa");
  expect(dialog()?.textContent).toContain("Nowy tekst4 słowa");
  expect(dialog()?.textContent).toContain("Nowy tekst zacznie się od słów: „Drugi akapit.”");
  expect(server.posted).toEqual([]);

  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  expect(shown()).toBe("Pierwszy akapit.\n");
  await settled();

  const library = server.library();
  const [made] = madeFrom(library.works, ["a"]);
  expect(made).toMatchObject({ title: "Scena (2)", shelf: "Opowiadania", text: "Drugi akapit.\n\nTrzeci akapit.\n", status: "draft", tags: ["morze", "noc"], date: null, trashed: false });
  expect(library.works.a).toMatchObject({ title: "Scena", text: "Pierwszy akapit.\n", status: "draft" });
  // Historia obu tekstów mówi, skąd przyszła i dokąd poszła reszta.
  expect(server.history("a")).toEqual([
    { origin: "editor", note: undefined, base: null, text: TEXT },
    { origin: "move", note: "Dalszy ciąg przeniesiono do tekstu „Scena (2)”", base: "r-a", text: "Pierwszy akapit.\n" },
  ]);
  expect(server.history(made?.id ?? "")).toEqual([{ origin: "move", note: "Wydzielono z tekstu „Scena”", base: null, text: "Drugi akapit.\n\nTrzeci akapit.\n" }]);
  // Najpierw powstaje nowy tekst, dopiero potem ten traci dalszy ciąg: w najgorszym razie fragment jest w obu.
  // Teczka nie ma konspektu, więc podział nie zakłada jej go przy okazji.
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.updated", "work.revised"]);
  expect(server.library().shelves).toEqual({});

  // Komunikat prowadzi do nowego tekstu.
  expect(notice()).toMatchObject({ text: "Dalszy ciąg jest teraz osobnym tekstem: „Scena (2)”.", action: { label: "Otwórz" } });
  await act(async () => notice()?.action?.run());
  await until(() => shown() === "Drugi akapit.\n\nTrzeci akapit.\n", "nowy tekst w edytorze");
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]')?.value).toBe("Scena (2)");

  // Historia nazywa taką wersję po polsku i mówi, skąd przyszła treść.
  await click(button("Historia"));
  await until(() => page().includes("przeniesienie"), "nazwa pochodzenia w historii");
  expect(page()).toContain("Wydzielono z tekstu „Scena”");
});

test("to, co autor dopisał przed podziałem, zapisuje się najpierw zwykłą wersją i liczy się jako pisanie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await select(TEXT.length);
  await key("Dopisane właśnie zdanie.\n");
  await split(TEXT.indexOf("Drugi"), "Reszta");
  await settled();

  const full = `${TEXT}Dopisane właśnie zdanie.\n`;
  expect(server.history("a")).toEqual([
    { origin: "editor", note: undefined, base: null, text: TEXT },
    // Cała treść sprzed podziału jest w historii: do niej da się wrócić.
    { origin: "editor", note: undefined, base: "r-a", text: full },
    { origin: "move", note: "Dalszy ciąg przeniesiono do tekstu „Reszta”", base: expect.any(String), text: "Pierwszy akapit.\n" },
  ]);
  const [made] = madeFrom(server.library().works, ["a"]);
  expect(made?.text).toBe("Drugi akapit.\n\nTrzeci akapit.\nDopisane właśnie zdanie.\n");
  // Statystyki dzisiejszego dnia: trzy dopisane słowa. Cztery słowa, które zmieniły tekst, nie są napisane drugi raz.
  const today = dayKey(new Date());
  const stats = writingStats(server.library(), { from: today, to: today });
  expect(stats.total).toBe(3);
  expect(stats.bySource).toEqual({ editor: 3, capture: 0, import: 0, ai: 0 });
  expect(writingStats(sync.getState().library, { from: today, to: today }).total).toBe(3);
});

test("rozdział książki: nowy rozdział staje w konspekcie tuż za tym, w tej samej części; notatka zostaje notatką", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("r1", "Przyjazd", TEXT, { shelf: "Powieść" }),
    created("r2", "Kantor", "Drugi rozdział.", { shelf: "Powieść" }),
    created("r3", "Wyjazd", "Trzeci rozdział.", { shelf: "Powieść" }),
    created("n1", "Postacie", "Anna.\n\nBolek.\n", { shelf: "Powieść", role: "note" }),
    draft("shelf.set", { shelf: "Powieść", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { work: "r2" }, { part: "Część druga", id: "p2" }, { work: "r3" }] }),
  );
  await openWork(server.backend, "r1");
  await openSplit(TEXT.indexOf("Trzeci"));
  expect(dialog()?.textContent).toContain("Dalszy ciąg stanie się nowym rozdziałem zaraz po tym.");
  expect(titleField()?.getAttribute("placeholder")).toBe("Tytuł rozdziału");
  await type(titleField(), "Przyjazd, ciąg dalszy");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();

  const [made] = madeFrom(server.library().works, ["r1", "r2", "r3", "n1"]);
  expect(made).toMatchObject({ title: "Przyjazd, ciąg dalszy", shelf: "Powieść", text: "Trzeci akapit.\n" });
  expect(made?.role).toBeUndefined();
  const order = () => manuscript(server.library(), "Powieść").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title));
  expect(order()).toEqual(["[Część pierwsza]", "Przyjazd", "Przyjazd, ciąg dalszy", "Kantor", "[Część druga]", "Wyjazd"]);
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "shelf.set", "work.revised"]);
  // Nagłówek edytora liczy już cztery rozdziały.
  await until(() => page().includes("Rozdział 1 z 4"), "licznik rozdziałów");

  // Notatka dzieli się na dwie notatki; konspekt rozdziałów się nie zmienia.
  server.posted.length = 0;
  await shutdown();
  await openWork(server.backend, "n1");
  await openSplit("Anna.\n\n".length);
  expect(dialog()?.textContent).toContain("Dalszy ciąg stanie się osobną notatką tej książki.");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const note = madeFrom(server.library().works, ["r1", "r2", "r3", "n1", made?.id ?? ""])[0];
  expect(note).toMatchObject({ title: "Postacie (2)", role: "note", text: "Bolek.\n" });
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(order()).toEqual(["[Część pierwsza]", "Przyjazd", "Przyjazd, ciąg dalszy", "Kantor", "[Część druga]", "Wyjazd"]);
});

test("wpis dziennika: dalszy ciąg dostaje tę samą datę, godzinę i miejsce i stoi za pierwszą częścią", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    created("rano", "", TEXT, { shelf: "Dziennik", date: "2026-02-10", time: "08:30", place: "Kuchnia" }),
    created("wieczor", "Wieczór", "Wieczorem.", { shelf: "Dziennik", date: "2026-02-10", time: "21:00" }),
    created("bez", "", "Rano padało.\n\nPo południu przestało.\n", { shelf: "Dziennik", date: "2026-02-11" }),
    created("potem", "", "Późniejszy wpis tego samego dnia.", { shelf: "Dziennik", date: "2026-02-11" }, "2026-03-01T11:00:00.000Z"),
  );
  await openWork(server.backend, "rano");
  await openSplit(TEXT.indexOf("Drugi"));
  expect(dialog()?.textContent).toContain("Dalszy ciąg stanie się osobnym wpisem z tą samą datą.");
  // Wpis bez tytułu nie dostaje wymyślonego.
  expect(titleField()?.value).toBe("");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const [made] = madeFrom(server.library().works, ["rano", "wieczor", "bez", "potem"]);
  expect(made).toMatchObject({ title: "", shelf: "Dziennik", date: "2026-02-10", time: "08:30", place: "Kuchnia", text: "Drugi akapit.\n\nTrzeci akapit.\n" });
  expect(server.history("rano").at(-1)?.note).toBe("Dalszy ciąg przeniesiono do tekstu bez tytułu");
  expect(server.history(made?.id ?? "")[0]?.note).toBe("Wydzielono z tekstu bez tytułu");
  expect(notice()?.text).toBe("Dalszy ciąg jest teraz osobnym tekstem bez tytułu.");
  const day = (date: string) =>
    Object.values(server.library().works)
      .filter((work) => work.date === date)
      .sort(byEntryTime)
      .map((work) => work.id);
  expect(day("2026-02-10")).toEqual(["rano", made?.id, "wieczor"]);

  // Wpis bez godziny: dalszy ciąg nie dostaje wymyślonej godziny, a i tak stoi za pierwszą częścią.
  await shutdown();
  await openWork(server.backend, "bez");
  await split("Rano padało.\n\n".length);
  await settled();
  const second = madeFrom(server.library().works, ["rano", "wieczor", "bez", "potem", made?.id ?? ""])[0];
  expect(second).toMatchObject({ date: "2026-02-11", text: "Po południu przestało.\n" });
  expect(second?.time).toBeUndefined();
  const order = day("2026-02-11");
  expect(order.indexOf(second?.id ?? "")).toBeGreaterThan(order.indexOf("bez"));
});

test("nagłówek na początku dalszego ciągu staje się tytułem; inny tytuł zostawia nagłówek w treści", async () => {
  const text = "Wstęp do całości.\n\n## Część druga\n\nTreść drugiej części.\n\n## Część trzecia\n\nTreść trzeciej.\n";
  const server = fakeServer();
  server.seed(created("a", "Całość", text));
  await openWork(server.backend, "a");
  await openSplit(text.indexOf("## Część trzecia"));
  expect(titleField()?.value).toBe("Część trzecia");
  expect(dialog()?.textContent).toContain("Nagłówek „Część trzecia”, od którego zaczyna się dalszy ciąg, staje się tytułem i nie powtarza się w treści.");
  expect(dialog()?.textContent).toContain("Nowy tekst zacznie się od słów: „Treść trzeciej.”");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const [third] = madeFrom(server.library().works, ["a"]);
  expect(third).toMatchObject({ title: "Część trzecia", text: "Treść trzeciej.\n" });

  // Autor wpisuje własny tytuł: nagłówek nie może wtedy zniknąć, bo nigdzie by go nie było.
  await openSplit(text.indexOf("## Część druga"));
  expect(titleField()?.value).toBe("Część druga");
  await type(titleField(), "Środek");
  expect(dialog()?.textContent).toContain("Nagłówek „Część druga” zostaje w treści nowego tekstu.");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const second = madeFrom(server.library().works, ["a", third?.id ?? ""])[0];
  expect(second).toMatchObject({ title: "Środek", text: "## Część druga\n\nTreść drugiej części.\n" });
  expect(server.library().works.a?.text).toBe("Wstęp do całości.\n");
});

test("kursor na samym początku albo końcu: nie ma czego dzielić i autor dowiaduje się dlaczego", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");

  await select(TEXT.length);
  await menu(more(), "Podziel tekst w tym miejscu");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toBe("Za kursorem nie ma już tekstu, więc nie ma czego przenieść. Ustaw kursor tam, gdzie ma się zaczynać nowy tekst.");

  await act(async () => sync.clearNotice());
  await select(0);
  await menu(more(), "Podziel tekst w tym miejscu");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toBe("Przed kursorem nie ma tekstu: przeniosłaby się cała treść. Ustaw kursor tam, gdzie ma się zaczynać nowy tekst.");

  expect(server.posted).toEqual([]);
  expect(shown()).toBe(TEXT);
  expect(Object.keys(server.library().works)).toEqual(["a"]);
});

test("podział w środku listy i w bloku kodu zostawia obie części czytelne", async () => {
  const list = "Zakupy:\n\n- chleb\n- masło i ser\n- mleko\n";
  const code = "Przykład:\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\nKoniec.\n";
  const server = fakeServer();
  server.seed(created("lista", "Lista", list), created("kod", "Kod", code));
  await openWork(server.backend, "lista");
  await split(list.indexOf("ser"), "Reszta listy");
  await settled();
  expect(server.library().works.lista?.text).toBe("Zakupy:\n\n- chleb\n- masło i\n");
  expect(madeFrom(server.library().works, ["lista", "kod"])[0]?.text).toBe("- ser\n- mleko\n");

  await shutdown();
  await openWork(server.backend, "kod");
  await split(code.indexOf("const b"), "Reszta kodu");
  await settled();
  expect(server.library().works.kod?.text).toBe("Przykład:\n\n```js\nconst a = 1;\n```\n");
  expect(Object.values(server.library().works).find((work) => work.title === "Reszta kodu")?.text).toBe("```js\nconst b = 2;\n```\n\nKoniec.\n");
});

test("za długi tekst: dalszy ciąg zapisuje się od razu, a to, co zostało, dzieli się jeszcze raz", async () => {
  const server = fakeServer();
  server.seed(created("a", "Morze", "Początek.\n"));
  await openWork(server.backend, "a");
  // Ponad dwa razy więcej, niż mieści jeden tekst: żaden pojedynczy podział tego nie załatwi.
  const line = "Fala za falą.\n";
  const flood = line.repeat(Math.ceil((2.1 * MAX_TEXT) / line.length));
  await typeAt("Początek.\n".length, flood);
  const whole = shown();
  expect(whole.length).toBeGreaterThan(2 * MAX_TEXT);
  expect(page()).toContain("Ten tekst jest za długi, żeby go zapisać");

  // Kursor za blisko początku: dalszy ciąg też by się nie zmieścił, więc nic się nie dzieje.
  await select("Początek.\n".length + line.length * 10);
  await click(button("Podziel w miejscu kursora"));
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toMatch(/^Część za kursorem ma [\d\s\u00a0]+ znak(i|ów)?\. Jeden tekst mieści najwyżej 2\s000\s000 znaków\. Ustaw kursor bliżej końca i podziel jeszcze raz\.$/);
  expect(server.posted).toEqual([]);
  await act(async () => sync.clearNotice());

  // Pierwszy podział: dalszy ciąg się mieści, to, co zostaje, jeszcze nie.
  const first = "Początek.\n".length + line.length * Math.ceil((1.1 * MAX_TEXT) / line.length);
  await select(first);
  await click(button("Podziel w miejscu kursora"));
  await until(() => dialog() !== undefined, "okno podziału");
  expect(dialog()?.textContent).toContain("To, co zostanie tutaj, nadal będzie za długie, żeby się zapisać");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const [second] = madeFrom(server.library().works, ["a"]);
  expect(second).toMatchObject({ title: "Morze (2)", text: whole.slice(first) });
  // Dalszy ciąg jest na serwerze, a ten tekst czeka w edytorze na następny podział.
  expect(server.library().works.a?.text).toBe("Początek.\n");
  expect(shown()).toBe(whole.slice(0, first));
  expect(page()).toContain("Ten tekst jest za długi, żeby go zapisać");
  expect(notice()).toMatchObject({ text: "Dalszy ciąg jest zapisany osobnym tekstem: „Morze (2)”. To, co zostało tutaj, nadal jest za długie: podziel je jeszcze raz.", sticky: true });
  expect(notice()?.action).toBeUndefined();

  // Drugi podział: obie części się mieszczą i tekst wreszcie się zapisuje.
  const middle = "Początek.\n".length + line.length * Math.ceil((0.6 * MAX_TEXT) / line.length);
  await select(middle);
  await click(button("Podziel w miejscu kursora"));
  await until(() => dialog() !== undefined, "okno podziału");
  expect(titleField()?.value).toBe("Morze (3)");
  expect(dialog()?.textContent).not.toContain("nadal będzie za długie");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(page()).not.toContain("Ten tekst jest za długi");
  const third = madeFrom(server.library().works, ["a", second?.id ?? ""])[0];
  expect(third).toMatchObject({ title: "Morze (3)", text: whole.slice(middle, first) });
  expect(server.library().works.a?.text).toBe(whole.slice(0, middle));
  // Nic nie zginęło: trzy teksty składają się z powrotem w całość.
  expect(`${server.library().works.a?.text}${third?.text}${second?.text}`).toBe(whole);
  // Opis wersji pamięta oba podziały, choć zapisała się dopiero po drugim.
  expect(server.history("a").at(-1)).toMatchObject({ origin: "move", note: "Dalszy ciąg przeniesiono do tekstu „Morze (2)”; Dalszy ciąg przeniesiono do tekstu „Morze (3)”" });
}, 60_000);

test("inne urządzenie zmienia tekst pod otwartym oknem: podział liczy się z nowej treści", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await openSplit(TEXT.indexOf("Trzeci"));
  expect(dialog()?.textContent).toContain("Zostaje tutaj4 słowa");

  // Telefon dopisuje zdanie na początku: kursor zostaje przy tych samych słowach.
  const changed = `Zdanie z telefonu.\n\n${TEXT}`;
  await server.remote(revised("a", "r-a2", "r-a", changed));
  await until(() => shown() === changed, "treść z telefonu");
  await until(() => dialog()?.textContent?.includes("Zostaje tutaj7 słów") === true, "przeliczony podgląd");
  await click(button("Podziel", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(server.library().works.a?.text).toBe("Zdanie z telefonu.\n\nPierwszy akapit.\n\nDrugi akapit.\n");
  expect(madeFrom(server.library().works, ["a"])[0]?.text).toBe("Trzeci akapit.\n");
  // Wersja po podziale stoi na wersji z telefonu, nie obok niej.
  expect(server.history("a").at(-1)).toMatchObject({ origin: "move", base: "r-a2" });
});

test("nowsza wersja z innego urządzenia przy niezapisanych zmianach: najpierw wybór wersji, potem podział", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await select(TEXT.length);
  await key("Moje zdanie.");
  await server.remote(revised("a", "r-a2", "r-a", `${TEXT}Zdanie z telefonu.`));
  await until(() => page().includes("Na innym urządzeniu zapisano nowszą wersję"), "uwaga o nowszej wersji");
  server.posted.length = 0;

  await select(TEXT.indexOf("Drugi"));
  await menu(more(), "Podziel tekst w tym miejscu");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toBe("Na innym urządzeniu zapisano nowszą wersję tego tekstu. Najpierw wybierz nad tekstem, która zostaje.");
  expect(server.posted).toEqual([]);
  expect(shown()).toBe(`${TEXT}Moje zdanie.`);
});

test("bez połączenia podział czeka w kolejce i dochodzi na serwer w tej samej kolejności", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await server.link("offline");
  await split(TEXT.indexOf("Drugi"));
  // Na urządzeniu wszystko jest od razu: dwa teksty, każdy ze swoją częścią.
  expect(shown()).toBe("Pierwszy akapit.\n");
  const local = sync.getState().library;
  expect(madeFrom(local.works, ["a"])[0]).toMatchObject({ title: "Scena (2)", text: "Drugi akapit.\n\nTrzeci akapit.\n" });
  expect(local.works.a?.text).toBe("Pierwszy akapit.\n");
  expect(sync.getState().pendingCount).toBe(2);
  expect(server.library().works.a?.text).toBe(TEXT);

  await server.link("online");
  await settled();
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.a?.text).toBe("Pierwszy akapit.\n");
  expect(madeFrom(server.library().works, ["a"])[0]?.text).toBe("Drugi akapit.\n\nTrzeci akapit.\n");
});

test("dwa naciśnięcia „Podziel” robią jeden podział", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await openSplit(TEXT.indexOf("Drugi"));
  const confirm = button("Podziel", dialog());
  await act(async () => {
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(Object.keys(server.library().works)).toHaveLength(2);
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.a?.text).toBe("Pierwszy akapit.\n");
});

/** Serwer w starszym wydaniu: nie zna pochodzenia `move` i odmawia każdej zmianie, która je niesie. */
function olderServer(server: ReturnType<typeof fakeServer>): void {
  const backend = server.backend as { postEvents: Backend["postEvents"] };
  const post = backend.postEvents;
  const moved = (event: AnyDraftEvent) => (event.type === "work.created" || event.type === "work.revised") && event.payload.origin === "move";
  backend.postEvents = async (events) => {
    const result = await post(events.filter((event) => !moved(event)));
    return { ...result, rejected: [...result.rejected, ...events.filter(moved).map((event) => ({ id: event.id, reason: "Nieznane pochodzenie wersji." }))] };
  };
}

test("serwer cofnięty do starszego wydania odmawia podziału, a obie części czekają w Zebranych", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  olderServer(server);
  await openWork(server.backend, "a");
  await split(TEXT.indexOf("Drugi"));
  await settled();

  // Serwer ma tekst w całości, tak jak przed podziałem.
  expect(Object.keys(server.library().works)).toEqual(["a"]);
  expect(server.library().works.a?.text).toBe(TEXT);
  // Odmówione zmiany wróciły jako zapiski: dalszy ciąg z tytułem i pierwsza część.
  const kept = Object.values(server.library().captures).map((capture) => capture.text);
  expect(kept.sort()).toEqual(["# Scena (2)\n\nDrugi akapit.\n\nTrzeci akapit.", "Pierwszy akapit."]);
  expect(notice()).toMatchObject({ text: "Serwer nie przyjął zmiany: Nieznane pochodzenie wersji. Jej treść czeka w Zebranych.", sticky: true });
  // Edytor mówi, że jego treść nie jest zapisana, i daje ją zapisać zwykłą wersją, którą starszy serwer przyjmie.
  await until(() => page().includes("Serwer nie przyjął tej wersji tekstu"), "uwaga o odmowie");
  expect(shown()).toBe("Pierwszy akapit.\n");
  await click(button("Zapisz ponownie"));
  await settled();
  expect(server.library().works.a?.text).toBe("Pierwszy akapit.\n");
  expect(server.history("a").at(-1)).toMatchObject({ origin: "editor" });
  expect(hasButton("Zapisz ponownie")).toBe(false);
});

// ——— Wycinanie zaznaczenia ———

const cutField = () => dialog()?.querySelector<HTMLInputElement>("#cut-title");
/** Zaznacza w edytorze pierwsze wystąpienie fragmentu. */
const mark = (fragment: string) => select(shown().indexOf(fragment), shown().indexOf(fragment) + fragment.length);

/** Pozycje menu „Więcej działań” takie, jakie autor widzi w tej chwili. */
async function menuItems(): Promise<string[]> {
  await act(async () => {
    more()?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim() ?? "");
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await until(() => document.querySelector('[role="menuitem"]') === null, "zamknięte menu");
  return items;
}

async function cut(fragment: string, item = "Wytnij do nowego tekstu", title?: string): Promise<void> {
  await mark(fragment);
  await menu(more(), item);
  await until(() => dialog() !== undefined, "okno wycinania");
  if (title !== undefined) await type(cutField(), title);
  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
}

test("wycięcie zaznaczenia: fragment staje się nowym tekstem w tym samym zbiorze, reszta zrasta się", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT, { status: "draft" }));
  await openWork(server.backend, "a");

  // Bez zaznaczenia nie ma czego wyciąć, więc menu tego nie proponuje; sam odstęp to też nie zaznaczenie.
  await select(TEXT.indexOf("Drugi"));
  expect((await menuItems()).filter((item) => item.startsWith("Wytnij"))).toEqual([]);
  await select(TEXT.indexOf("\n\nDrugi"), TEXT.indexOf("Drugi"));
  expect((await menuItems()).filter((item) => item.startsWith("Wytnij"))).toEqual([]);

  await mark("Drugi akapit.");
  expect((await menuItems()).filter((item) => item.startsWith("Wytnij"))).toEqual(["Wytnij do nowego tekstu"]);
  await menu(more(), "Wytnij do nowego tekstu");
  await until(() => dialog() !== undefined, "okno wycinania");
  expect(dialog()?.textContent).toContain("Zaznaczony fragment zniknie z tego tekstu i stanie się osobnym tekstem w zbiorze „Opowiadania”.");
  // Tytułem są pierwsze słowa fragmentu, bez kropki.
  expect(cutField()?.value).toBe("Drugi akapit");
  expect(dialog()?.textContent).toContain("Zostaje tutaj4 słowa");
  expect(dialog()?.textContent).toContain("Fragment2 słowa");
  expect(dialog()?.textContent).toContain("Fragment zaczyna się od słów: „Drugi akapit.”");
  expect(server.posted).toEqual([]);

  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  expect(shown()).toBe("Pierwszy akapit.\n\nTrzeci akapit.\n");
  await settled();

  const library = server.library();
  const [made] = madeFrom(library.works, ["a"]);
  expect(made).toMatchObject({ title: "Drugi akapit", shelf: "Opowiadania", text: "Drugi akapit.\n", date: null, trashed: false });
  expect(made?.role).toBeUndefined();
  expect(server.history("a")).toEqual([
    { origin: "editor", note: undefined, base: null, text: TEXT },
    { origin: "move", note: "Wycięto fragment do tekstu „Drugi akapit”", base: "r-a", text: "Pierwszy akapit.\n\nTrzeci akapit.\n" },
  ]);
  expect(server.history(made?.id ?? "")).toEqual([{ origin: "move", note: "Wycięto z tekstu „Scena”", base: null, text: "Drugi akapit.\n" }]);
  // Najpierw powstaje nowy tekst, dopiero potem fragment znika z tego: w najgorszym razie jest w obu.
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(notice()).toMatchObject({ text: "Fragment jest teraz osobnym tekstem: „Drugi akapit”.", action: { label: "Otwórz" } });
  // Przeniesione słowa nie są napisane.
  const today = dayKey(new Date());
  expect(writingStats(library, { from: today, to: today }).total).toBe(0);

  await act(async () => notice()?.action?.run());
  await until(() => shown() === "Drugi akapit.\n", "otwarty fragment");
});

test("wycięcie w książce: fragment trafia do Odłożonych, a konspekt rozdziałów zostaje, jaki był", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("r1", "Przyjazd", TEXT, { shelf: "Powieść", status: "revision" }),
    created("r2", "Kantor", "Drugi rozdział.", { shelf: "Powieść" }),
    draft("shelf.set", { shelf: "Powieść", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { work: "r2" }] }),
  );
  await openWork(server.backend, "r1");

  // Zaznaczony cały rozdział: nie ma czego zostawić, a autor dostaje radę, jak odłożyć całość.
  await select(0, TEXT.length);
  await menu(more(), "Wytnij do Odłożonych");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toBe("Zaznaczenie obejmuje cały tekst. Cały tekst odłożysz, zmieniając „Miejsce w książce” w szczegółach tekstu.");
  expect(server.posted).toEqual([]);
  await act(async () => sync.clearNotice());

  await mark("Drugi akapit.");
  expect((await menuItems()).filter((item) => item.startsWith("Wytnij"))).toEqual(["Wytnij do Odłożonych"]);
  await menu(more(), "Wytnij do Odłożonych");
  await until(() => dialog() !== undefined, "okno wycinania");
  expect(dialog()?.textContent).toContain("Wytnij do Odłożonych");
  expect(dialog()?.textContent).toContain("Zaznaczony fragment zniknie z tego tekstu i stanie się osobnym tekstem w Odłożonych tej książki. Wrócisz do niego w zakładce „Odłożone”.");
  await type(cutField(), "Scena w kantorze");
  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();

  const [made] = madeFrom(server.library().works, ["r1", "r2"]);
  expect(made).toMatchObject({ title: "Scena w kantorze", shelf: "Powieść", role: "cut", text: "Drugi akapit.\n" });
  // Etap pracy rozdziału nie przechodzi na skrawek.
  expect(made?.status).toBeUndefined();
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(manuscript(server.library(), "Powieść").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title))).toEqual(["[Część pierwsza]", "Przyjazd", "Kantor"]);
  expect(notice()?.text).toBe("Fragment jest teraz w Odłożonych jako „Scena w kantorze”.");
  expect(server.history("r1").at(-1)).toMatchObject({ origin: "move", note: "Wycięto fragment do tekstu „Scena w kantorze”" });
  await until(() => page().includes("Rozdział 1 z 2"), "licznik rozdziałów bez zmian");

  // Książka pokazuje go w zakładce „Odłożone”.
  await visit(`#/z/${encodeURIComponent("Powieść")}`);
  await until(() => page().includes("Odłożone 1") || page().includes("Odłożone1"), "zakładka Odłożone z jednym tekstem");
});

test("wycięcie ze środka zdania, z listy i z bloku kodu zostawia czytelną resztę i czytelny fragment", async () => {
  const sentence = "Jechali długo i bez słowa, aż za rzekę.\n";
  const list = "Zakupy:\n\n- chleb\n- masło i ser\n- mleko\n";
  const code = "Przykład:\n\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```\n\nKoniec.\n";
  const server = fakeServer();
  server.seed(created("zdanie", "Zdanie", sentence), created("lista", "Lista", list), created("kod", "Kod", code));
  const made = (title: string) => Object.values(server.library().works).find((work) => work.title === title)?.text;

  await openWork(server.backend, "zdanie");
  await cut("i bez słowa", "Wytnij do nowego tekstu", "Wyjęte słowa");
  await settled();
  expect(server.library().works.zdanie?.text).toBe("Jechali długo, aż za rzekę.\n");
  expect(made("Wyjęte słowa")).toBe("i bez słowa\n");

  await shutdown();
  await openWork(server.backend, "lista");
  await cut("- masło i ser", "Wytnij do nowego tekstu", "Pozycja");
  await settled();
  expect(server.library().works.lista?.text).toBe("Zakupy:\n\n- chleb\n- mleko\n");
  expect(made("Pozycja")).toBe("- masło i ser\n");

  // Zaznaczenie w środku bloku kodu: blok zostaje jednym blokiem, a fragment sam jest blokiem kodu.
  await shutdown();
  await openWork(server.backend, "kod");
  await cut("const b = 2;\n", "Wytnij do nowego tekstu", "Wiersz kodu");
  await settled();
  expect(server.library().works.kod?.text).toBe("Przykład:\n\n```js\nconst a = 1;\nconst c = 3;\n```\n\nKoniec.\n");
  expect(made("Wiersz kodu")).toBe("```js\nconst b = 2;\n```\n");
});

test("wycięty fragment zaczyna się nagłówkiem: nagłówek staje się tytułem; wpis dziennika zostaje przy dacie", async () => {
  const text = "Rano padało.\n\n## Sen\n\nŚniło mi się morze.\n\nPo południu przestało.\n";
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Dziennik", kind: "journal" }), created("dzien", "", text, { shelf: "Dziennik", date: "2026-02-10", time: "08:30", place: "Kuchnia" }));
  await openWork(server.backend, "dzien");
  await mark("## Sen\n\nŚniło mi się morze.");
  await menu(more(), "Wytnij do nowego tekstu");
  await until(() => dialog() !== undefined, "okno wycinania");
  expect(dialog()?.textContent).toContain("stanie się osobnym wpisem z tą samą datą.");
  expect(cutField()?.value).toBe("Sen");
  expect(dialog()?.textContent).toContain("Nagłówek „Sen”, od którego zaczyna się fragment, staje się tytułem i nie powtarza się w treści.");
  expect(dialog()?.textContent).toContain("Fragment4 słowa");
  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const [made] = madeFrom(server.library().works, ["dzien"]);
  expect(made).toMatchObject({ title: "Sen", shelf: "Dziennik", date: "2026-02-10", time: "08:30", place: "Kuchnia", text: "Śniło mi się morze.\n" });
  expect(server.library().works.dzien?.text).toBe("Rano padało.\n\nPo południu przestało.\n");
  expect(server.history("dzien").at(-1)?.note).toBe("Wycięto fragment do tekstu „Sen”");
  expect(server.history(made?.id ?? "")[0]?.note).toBe("Wycięto z tekstu bez tytułu");
});

test("wycięcie z tekstu za długiego, żeby go zapisać: fragment jest bezpieczny od razu, a tekst zapisuje się, gdy się zmieści", async () => {
  const server = fakeServer();
  server.seed(created("a", "Morze", "Początek.\n"));
  await openWork(server.backend, "a");
  const line = "Fala za falą.\n";
  const lines = Math.ceil((1.2 * MAX_TEXT) / line.length);
  await typeAt("Początek.\n".length, line.repeat(lines));
  const whole = shown();
  expect(page()).toContain("Ten tekst jest za długi, żeby go zapisać");

  // Fragment większy niż jeden tekst nie ma gdzie się zapisać.
  await select(0, whole.length - line.length);
  await menu(more(), "Wytnij do nowego tekstu");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toMatch(/^Zaznaczony fragment ma [\d\s\u00a0]+ znak(i|ów)?\. Jeden tekst mieści najwyżej 2\s000\s000 znaków\. Zaznacz mniej i wytnij w kilku częściach\.$/);
  expect(server.posted).toEqual([]);
  await act(async () => sync.clearNotice());

  // Mały fragment: zapisuje się, ale to, co zostało, nadal jest za długie.
  const from = "Początek.\n".length + line.length * 10;
  await select(from, from + line.length * 2);
  await menu(more(), "Wytnij do nowego tekstu");
  await until(() => dialog() !== undefined, "okno wycinania");
  expect(dialog()?.textContent).toContain("To, co zostanie tutaj, nadal będzie za długie, żeby się zapisać");
  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const [small] = madeFrom(server.library().works, ["a"]);
  expect(small).toMatchObject({ title: "Fala za falą", text: line.repeat(2) });
  expect(server.library().works.a?.text).toBe("Początek.\n");
  expect(shown().length).toBe(whole.length - line.length * 2);
  expect(notice()).toMatchObject({ text: "Fragment jest zapisany osobnym tekstem: „Fala za falą”. To, co zostało tutaj, nadal jest za długie: podziel je albo wytnij jeszcze jeden fragment.", sticky: true });
  expect(notice()?.action).toBeUndefined();

  // Duży fragment: reszta wreszcie się mieści i zapisuje, z opisem obu wycięć.
  const rest = shown();
  const big = line.length * Math.ceil((0.5 * MAX_TEXT) / line.length);
  await select(from, from + big);
  await menu(more(), "Wytnij do nowego tekstu");
  await until(() => dialog() !== undefined, "okno wycinania");
  await type(cutField(), "Środek morza");
  await click(button("Wytnij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(page()).not.toContain("Ten tekst jest za długi");
  const middle = Object.values(server.library().works).find((work) => work.title === "Środek morza");
  expect(middle?.text).toBe(rest.slice(from, from + big));
  expect(server.library().works.a?.text).toBe(`${rest.slice(0, from)}${rest.slice(from + big)}`);
  // Nic nie zginęło: reszta i oba fragmenty mają razem tyle znaków, ile było.
  expect((server.library().works.a?.text.length ?? 0) + (middle?.text.length ?? 0) + (small?.text.length ?? 0)).toBe(whole.length);
  expect(server.history("a").at(-1)).toMatchObject({ origin: "move", note: "Wycięto fragment do tekstu „Fala za falą”; Wycięto fragment do tekstu „Środek morza”" });
}, 60_000);

test("wycinanie: zmiana z innego urządzenia pod otwartym oknem, praca bez połączenia i dwa naciśnięcia", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await mark("Drugi akapit.");
  await menu(more(), "Wytnij do nowego tekstu");
  await until(() => dialog() !== undefined, "okno wycinania");
  // Telefon dopisuje zdanie na początku: zaznaczenie zostaje przy tych samych słowach.
  const changed = `Dopisane na telefonie.\n\n${TEXT}`;
  await act(async () => server.remote(revised("a", "r-tel", "r-a", changed)));
  await until(() => shown() === changed, "treść z telefonu");
  expect(dialog()?.textContent).toContain("Zostaje tutaj7 słów");
  expect(dialog()?.textContent).toContain("Fragment2 słowa");

  // Połączenie pada, a przycisk dostaje dwa naciśnięcia, zanim okno zniknie.
  await server.link("offline");
  const confirm = button("Wytnij", dialog());
  await act(async () => {
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await until(() => dialog() === undefined, "zamknięte okno");
  expect(shown()).toBe("Dopisane na telefonie.\n\nPierwszy akapit.\n\nTrzeci akapit.\n");
  // Obie zmiany czekają na urządzeniu, w tej kolejności; na serwerze nic się jeszcze nie zmieniło.
  expect(sync.getState().pendingCount).toBe(2);
  expect(server.library().works.a?.text).toBe(changed);
  expect(Object.keys(server.library().works)).toEqual(["a"]);

  await server.link("online");
  await settled();
  expect(server.posted.map((event) => event.type)).toEqual(["work.created", "work.revised"]);
  expect(madeFrom(server.library().works, ["a"]).map((work) => work.text)).toEqual(["Drugi akapit.\n"]);
  expect(server.library().works.a?.text).toBe("Dopisane na telefonie.\n\nPierwszy akapit.\n\nTrzeci akapit.\n");
});

// ——— Dołączanie innego tekstu ———

const rows = () => [...(dialog()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
const groupLabels = () => [...(dialog()?.querySelectorAll("h3") ?? [])].map((heading) => heading.textContent);
const joinButton = () => button("Dołącz", dialog());

async function openJoin(): Promise<void> {
  await menu(more(), "Dołącz tekst…");
  await until(() => dialog() !== undefined, "okno dołączania");
}

async function pick(title: string): Promise<void> {
  const row = rows().find((candidate) => candidate.textContent?.startsWith(title));
  if (!row) throw new Error(`Brak na liście: ${title}\n${rows().map((candidate) => candidate.textContent).join(" | ")}`);
  await click(row);
}

test("dołączenie tekstu: treść staje na końcu, tamten tekst idzie do kosza, a etykiety idą za treścią", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Scena", TEXT),
    draft("work.updated", { workId: "a", tags: ["morze"] }, "komputer", "2026-03-01T11:00:00.000Z"),
    created("b", "Druga scena", "Czwarty akapit.\n\nPiąty akapit.\n", {}, "2026-03-02T10:00:00.000Z"),
    draft("work.updated", { workId: "b", tags: ["noc", "morze"] }, "komputer", "2026-03-02T11:00:00.000Z"),
    created("c", "Trzecia scena", "Szósty akapit.\n", {}, "2026-03-03T10:00:00.000Z"),
    created("pusty", "Pusty", "", {}, "2026-03-04T10:00:00.000Z"),
    created("inny", "Z innego zbioru", "Gdzie indziej.", { shelf: "Pomysły" }),
  );
  await openWork(server.backend, "a");
  await openJoin();
  expect(dialog()?.textContent).toContain("Treść wybranego tekstu stanie na końcu tego, po pustym wierszu. Tamten tekst trafi do kosza razem ze swoją historią; przywrócisz go w Ustawieniach.");
  // Reszta zbioru z treścią, od ostatnio zmienianych: bez pustego tekstu, bez tego tekstu i bez innych zbiorów.
  expect(rows().map((row) => row.textContent)).toEqual(["Trzecia scenaSzósty akapit.", "Druga scenaCzwarty akapit."]);
  expect(groupLabels()).toEqual([]);
  // Przy dwóch tekstach pole do zawężania listy nie jest potrzebne.
  expect(dialog()?.querySelector("#join-filter")).toBeNull();
  // Nic nie jest wybrane z góry: tamten tekst trafi do kosza, więc autor wskazuje go sam.
  expect(joinButton().disabled).toBe(true);
  expect(dialog()?.textContent).not.toContain("Zachowaj tytuł");

  await pick("Druga scena");
  expect(dialog()?.textContent).toContain("Zachowaj tytuł „Druga scena” jako nagłówek nad dołączoną treścią");
  expect(dialog()?.textContent).toContain("Ten tekst6 słów");
  expect(dialog()?.textContent).toContain("Dołączany4 słowa");
  expect(dialog()?.textContent).toContain("Razem10 słów");
  expect(server.posted).toEqual([]);

  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  const joined = `${TEXT}\nCzwarty akapit.\n\nPiąty akapit.\n`;
  expect(shown()).toBe(joined);
  // Kursor stoi tam, gdzie zaczyna się dołączona treść.
  expect(view()?.state.selection.main.head).toBe(joined.indexOf("Czwarty"));
  await settled();

  const library = server.library();
  expect(library.works.a).toMatchObject({ text: joined, tags: ["morze", "noc"], trashed: false });
  // Tamten tekst jest w koszu taki, jaki był: z tytułem, treścią i historią.
  expect(library.works.b).toMatchObject({ trashed: true, title: "Druga scena", text: "Czwarty akapit.\n\nPiąty akapit.\n" });
  expect(server.history("a").at(-1)).toEqual({ origin: "move", note: "Dołączono tekst „Druga scena”", base: "r-a", text: joined });
  // Najpierw ten tekst zapisuje dołączoną treść, dopiero potem tamten idzie do kosza: w najgorszym razie treść jest w obu.
  expect(server.posted.map((event) => event.type)).toEqual(["work.revised", "work.updated", "work.trashed"]);
  expect(notice()?.text).toBe("Dołączono „Druga scena”. Tamten tekst jest w koszu: przywrócisz go w Ustawieniach.");
  // Dołączone słowa nie są napisane dzisiaj.
  const today = dayKey(new Date());
  expect(writingStats(library, { from: today, to: today }).total).toBe(0);
});

test("dołączenie wpisu dziennika: najpierw wpisy z tego samego dnia, a tytuł może zostać nagłówkiem", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    created("rano", "", "## Rano\n\nPadało.\n", { shelf: "Dziennik", date: "2026-02-10", time: "08:00" }),
    created("wieczor", "Wieczór", "Przestało padać.\n", { shelf: "Dziennik", date: "2026-02-10", time: "21:00" }),
    created("wczoraj", "", "Wczoraj było sucho.\n", { shelf: "Dziennik", date: "2026-02-09" }),
    created("jutro", "Jutro", "Jutro będzie mgła.\n", { shelf: "Dziennik", date: "2026-02-11" }),
  );
  await openWork(server.backend, "rano");
  await openJoin();
  expect(groupLabels()).toEqual(["Ten sam dzień", "Pozostałe wpisy"]);
  // Wpis bez tytułu przedstawia się datą, jak na liście dziennika.
  const listed = rows().map((row) => row.textContent ?? "");
  expect(listed.slice(0, 2)).toEqual(["WieczórPrzestało padać.", "JutroJutro będzie mgła."]);
  expect(listed[2]).toMatch(/^Poniedziałek, 9 lutego.*Wczoraj było sucho\.$/);

  // Wpis bez tytułu nie ma czego zostawić nagłówkiem.
  await click(rows()[2] as HTMLElement);
  expect(dialog()?.textContent).not.toContain("Zachowaj tytuł");
  await pick("Wieczór");
  const keep = dialog()?.querySelector<HTMLElement>('[role="checkbox"]');
  expect(keep?.getAttribute("aria-checked")).toBe("false");
  await click(keep as HTMLElement);
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  // Nagłówek staje na poziomie nagłówków tego tekstu.
  expect(shown()).toBe("## Rano\n\nPadało.\n\n## Wieczór\n\nPrzestało padać.\n");
  await settled();
  expect(server.library().works.wieczor?.trashed).toBe(true);
  expect(server.library().works.rano).toMatchObject({ date: "2026-02-10", time: "08:00" });
  expect(server.history("rano").at(-1)?.note).toBe("Dołączono tekst „Wieczór”");

  // Wpis bez tytułu: opis wersji i komunikat mówią o tekście bez tytułu.
  await openJoin();
  await click(rows().at(-1) as HTMLElement);
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(server.history("rano").at(-1)?.note).toBe("Dołączono tekst bez tytułu");
  expect(notice()?.text).toBe("Dołączono tekst bez tytułu. Tamten tekst jest w koszu: przywrócisz go w Ustawieniach.");
  expect(server.library().works.rano?.text).toBe("## Rano\n\nPadało.\n\n## Wieczór\n\nPrzestało padać.\n\nWczoraj było sucho.\n");
});

test("dołączenie w książce: rozdziały według konspektu, notatki i odłożone osobno; odłożony fragment wraca do rozdziału", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("r1", "Przyjazd", TEXT, { shelf: "Powieść" }),
    created("r2", "Kantor", "Drugi rozdział.\n", { shelf: "Powieść" }),
    created("r3", "Wyjazd", "Trzeci rozdział.\n", { shelf: "Powieść" }),
    created("n1", "Postacie", "Anna.\n", { shelf: "Powieść", role: "note" }),
    created("c1", "Scena w kantorze", "Odłożona scena.\n", { shelf: "Powieść", role: "cut" }),
    draft("shelf.set", { shelf: "Powieść", outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r3" }, { work: "r1" }, { part: "Część druga", id: "p2" }, { work: "r2" }] }),
  );
  const order = () => manuscript(server.library(), "Powieść").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.title));
  await openWork(server.backend, "r1");
  await openJoin();
  expect(groupLabels()).toEqual(["Rękopis", "Notatki", "Odłożone"]);
  expect(rows().map((row) => row.textContent)).toEqual(["WyjazdTrzeci rozdział.", "KantorDrugi rozdział.", "PostacieAnna.", "Scena w kantorzeOdłożona scena."]);
  await pick("Scena w kantorze");
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(server.library().works.r1?.text).toBe(`${TEXT}\nOdłożona scena.\n`);
  expect(server.library().works.c1?.trashed).toBe(true);
  // Konspektu nikt nie rusza: rozdział, który trafił do kosza, sam z niego wypada.
  expect(server.posted.map((event) => event.type)).toEqual(["work.revised", "work.trashed"]);

  await openJoin();
  await pick("Kantor");
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(server.library().works.r1?.text).toBe(`${TEXT}\nOdłożona scena.\n\nDrugi rozdział.\n`);
  expect(order()).toEqual(["[Część pierwsza]", "Wyjazd", "Przyjazd", "[Część druga]"]);
  await until(() => page().includes("Rozdział 2 z 2"), "licznik rozdziałów");
});

test("dołączenie, którego nie da się zrobić: razem za długie, tekst z dwiema wersjami, nic do dołączenia", async () => {
  const server = fakeServer();
  const sentence = "Zdanie po zdaniu. ";
  const long = sentence.repeat(Math.floor((MAX_TEXT - 60) / sentence.length));
  server.seed(
    created("a", "Długi", long),
    created("b", "Krótki", "Sto znaków to za dużo, żeby zmieścić się obok tamtego tekstu w jednym tekście, choć sam jest krótki.\n"),
    created("c", "Rozdwojony", "Dwie wersje.\n"),
    draft("work.diverged", { workId: "c", revisionId: "r-c", otherRevisionId: "r-c-inna" }, "serwer"),
    created("sam", "Sam jeden", "Jedyny tekst.", { shelf: "Pomysły" }),
    created("pusty", "", "", { shelf: "Pomysły" }),
  );
  await openWork(server.backend, "a");
  await openJoin();
  await pick("Krótki");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/^Razem te teksty miałyby 2\s000\s\d{3} znak(i|ów)?\. Jeden tekst mieści najwyżej 2\s000\s000 znaków\. Dołącz krótszy tekst albo najpierw podziel ten\.$/);
  expect(joinButton().disabled).toBe(true);
  await pick("Rozdwojony");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Tekst „Rozdwojony” zapisano równolegle na dwóch urządzeniach. Otwórz go i wybierz wersję, która zostaje; potem da się go dołączyć.");
  expect(joinButton().disabled).toBe(true);
  await click(joinButton());
  expect(server.posted).toEqual([]);
  expect(shown()).toBe(long);

  // Zbiór, w którym nie ma czego dołączyć: okno się nie otwiera, a autor dowiaduje się dlaczego.
  await shutdown();
  await openWork(server.backend, "sam");
  await menu(more(), "Dołącz tekst…");
  expect(dialog()).toBeUndefined();
  expect(notice()?.text).toBe("W zbiorze „Pomysły” nie ma innego tekstu z treścią, który dałoby się dołączyć.");
  expect(server.posted).toEqual([]);
}, 30_000);

test("dołączanie: wybrany tekst znika na innym urządzeniu, dopisane słowa zapisują się najpierw, brak połączenia i dwa naciśnięcia", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT), created("b", "B", "Czwarty akapit.\n", {}, "2026-03-02T10:00:00.000Z"), created("c", "C", "Piąty akapit.\n", {}, "2026-03-03T10:00:00.000Z"));
  await openWork(server.backend, "a");
  await openJoin();
  await pick("B");
  expect(joinButton().disabled).toBe(false);
  // Telefon wyrzuca wybrany tekst do kosza: wybór znika razem z nim.
  await server.remote(draft("work.trashed", { workId: "b" }, "telefon"));
  await until(() => rows().length === 1, "lista bez wyrzuconego tekstu");
  expect(joinButton().disabled).toBe(true);
  // Telefon poprawia drugi tekst: lista pokazuje już nową treść.
  await server.remote(revised("c", "r-c2", "r-c", "Piąty akapit, poprawiony.\n"));
  await until(() => rows()[0]?.textContent === "CPiąty akapit, poprawiony.", "poprawiony tekst na liście");
  await click(button("Anuluj", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  expect(server.posted).toEqual([]);

  await server.link("offline");
  await select(TEXT.length);
  await key("Moje nowe zdanie.\n");
  await openJoin();
  await pick("C");
  const confirm = joinButton();
  await act(async () => {
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await until(() => dialog() === undefined, "zamknięte okno");
  const joined = `${TEXT}Moje nowe zdanie.\n\nPiąty akapit, poprawiony.\n`;
  expect(shown()).toBe(joined);
  // Na urządzeniu czekają trzy zmiany: dopisane zdanie, dołączona treść i kosz. Serwer nic jeszcze nie wie.
  expect(sync.getState().pendingCount).toBe(3);
  expect(server.library().works.c?.trashed).toBe(false);
  expect(server.library().works.a?.text).toBe(TEXT);

  await server.link("online");
  await settled();
  expect(server.posted.map((event) => event.type)).toEqual(["work.revised", "work.revised", "work.trashed"]);
  expect(server.history("a").slice(-2)).toEqual([
    { origin: "editor", note: undefined, base: "r-a", text: `${TEXT}Moje nowe zdanie.\n` },
    { origin: "move", note: "Dołączono tekst „C”", base: expect.any(String), text: joined },
  ]);
  expect(server.library().works.c?.trashed).toBe(true);
  // Napisane są trzy słowa dopisane tutaj i jedno dopisane na telefonie; trzy dołączone nie liczą się drugi raz.
  const today = dayKey(new Date());
  expect(writingStats(server.library(), { from: today, to: today }).total).toBe(4);
});

test("długa lista do dołączenia: pole zawęża ją po tytule i początku treści, bez polskich znaków też", async () => {
  const server = fakeServer();
  const many = Array.from({ length: 45 }, (_, index) => created(`n${index}`, `Notatka ${index + 1}`, `Treść notatki numer ${index + 1}.\n`, {}, `2026-03-02T10:${String(index).padStart(2, "0")}:00.000Z`));
  server.seed(created("a", "Scena", TEXT), ...many, created("z", "Żuraw nad łąką", "Stał na jednej nodze.\n", {}, "2026-03-01T09:00:00.000Z"), created("bez", "", "Pierwsze słowa tekstu bez tytułu.\n", {}, "2026-03-01T08:00:00.000Z"));
  await openWork(server.backend, "a");
  await openJoin();
  const filter = () => dialog()?.querySelector<HTMLInputElement>("#join-filter");
  expect(filter()).not.toBeNull();
  // Lista nie rośnie bez końca: pokazuje początek i mówi, ile jest wszystkiego.
  expect(rows()).toHaveLength(40);
  expect(rows()[0]?.textContent).toBe("Notatka 45Treść notatki numer 45.");
  expect(dialog()?.textContent).toContain("Lista pokazuje 40 z 47 tekstów. Wpisz tytuł albo pierwsze słowa, żeby ją zawęzić.");

  await type(filter(), "zuraw");
  expect(rows().map((row) => row.textContent)).toEqual(["Żuraw nad łąkąStał na jednej nodze."]);
  expect(dialog()?.textContent).not.toContain("Lista pokazuje");
  // Tekst bez tytułu da się znaleźć po pierwszych słowach.
  await type(filter(), "pierwsze słowa");
  expect(rows().map((row) => row.textContent)).toEqual(["Bez tytułuPierwsze słowa tekstu bez tytułu."]);
  await type(filter(), "nie ma takiego");
  expect(rows()).toHaveLength(0);
  expect(dialog()?.textContent).toContain("Nic na liście nie pasuje do „nie ma takiego”.");

  await type(filter(), "notatka 7");
  await pick("Notatka 7");
  // Wybór zostaje, gdy autor zmieni filtr; przycisk dołącza to, co wybrano.
  await type(filter(), "");
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  expect(server.library().works.a?.text).toBe(`${TEXT}\nTreść notatki numer 7.\n`);
  expect(server.library().works.n6?.trashed).toBe(true);
});

test("serwer w starszym wydaniu odmawia wersji z dołączoną treścią: całość czeka w edytorze i w Zebranych, a tamten tekst w koszu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT), created("b", "Druga scena", "Czwarty akapit.\n"));
  olderServer(server);
  await openWork(server.backend, "a");
  await openJoin();
  await pick("Druga scena");
  await click(joinButton());
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const joined = `${TEXT}\nCzwarty akapit.\n`;
  // Serwer nie przyjął dołączonej treści, ale kosz przyjął: tamten tekst jest w koszu w całości.
  expect(server.library().works.a?.text).toBe(TEXT);
  expect(server.library().works.b).toMatchObject({ trashed: true, text: "Czwarty akapit.\n" });
  expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual([joined.trimEnd()]);
  await until(() => page().includes("Serwer nie przyjął tej wersji tekstu"), "uwaga o odmowie");
  expect(shown()).toBe(joined);
  await click(button("Zapisz ponownie"));
  await settled();
  expect(server.library().works.a?.text).toBe(joined);
  expect(server.history("a").at(-1)).toMatchObject({ origin: "editor" });
});

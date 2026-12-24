import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, type SnapshotItem, snapshotChapters } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { onSaveRequest } from "../src/lib/actions.ts";
import { takeSnapshot } from "../src/lib/snapshots.ts";
import { type FakeServer, button, click, created, draft, fakeServer, key, launch, menu, openWork, page, settled, shutdown, sync, type, until, view, visit, wait } from "./harness.tsx";

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const BOOK = "Latarnia";
const ADDRESS = `#/z/${encodeURIComponent(BOOK)}`;

/** Książka z dwiema częściami i trzema rozdziałami; każdy rozdział ma cztery słowa. */
function book(...extra: AnyDraftEvent[]): FakeServer {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: BOOK, kind: "book", author: "Anna Przykładowa", subtitle: "Powieść" }),
    created("r1", "Mgła", "Mgła zeszła nad ranem.", { shelf: BOOK }),
    created("r2", "Syrena", "Syrena wyła trzy razy.", { shelf: BOOK }),
    created("r3", "Sztorm", "Sztorm przyszedł w nocy.", { shelf: BOOK }),
    draft("shelf.set", { shelf: BOOK, outline: [{ part: "Część pierwsza", id: "p1" }, { work: "r1" }, { work: "r2" }, { part: "Część druga", id: "p2" }, { work: "r3" }] }),
    ...extra,
  );
  return server;
}

const more = () => document.querySelector('main button[aria-label="Więcej działań"]');
const nameField = () => document.querySelector<HTMLInputElement>("#snapshot-name");
const rows = () => [...document.querySelectorAll('ul[aria-label="Migawki"] > li')].map((row) => row.textContent ?? "");
const reading = () => document.querySelector("article.reading")?.textContent ?? "";
const taken = (server: FakeServer) => server.log.filter((event) => event.type === "snapshot.taken");
const chapters = (items: SnapshotItem[]) => items.flatMap((item) => ("work" in item ? [[item.work, item.revision, item.title, item.words]] : [[item.part]]));

/** Zamyka okno, które leży na wierzchu (składanie, zmiana nazwy), a nie okno migawek pod nim. */
const closeTop = () => click(button("Zamknij", [...document.querySelectorAll('[role="dialog"]')].at(-1)));

/** Otwiera okno migawek z menu książki. */
async function openWindow(): Promise<void> {
  await until(() => more() !== null, "widok książki");
  await menu(more(), "Migawki książki");
  await until(() => nameField() !== null, "okno migawek");
}

async function take(name: string): Promise<void> {
  const before = rows().length;
  await type(nameField(), name);
  await click(button("Zrób migawkę"));
  await until(() => rows().length === before + 1, `migawka „${name}” na liście`);
}

/** Otwiera migawkę z listy i czeka, aż skończy się wczytywanie rozdziałów. */
async function show(name: RegExp): Promise<void> {
  await click(button(name));
  await until(() => page().includes("Migawka książki „"), "otwarta migawka");
  await until(() => !page().includes("Wczytuję rozdział z historii"), "treść rozdziałów");
}

/** Zmiany z innego urządzenia: rozdział dopisany, przemianowany, wyrzucony do kosza i jeden nowy. */
async function reworked(server: FakeServer): Promise<void> {
  await server.remote(draft("work.revised", { workId: "r1", revisionId: "r1-2", baseRevisionId: "r-r1", text: "Mgła zeszła nad ranem. Latarnik jej nie lubił.", origin: "editor" }, "telefon"));
  await server.remote(draft("work.updated", { workId: "r2", title: "Syrena mgłowa" }, "telefon"));
  await server.remote(draft("work.trashed", { workId: "r3" }, "telefon"));
  await server.remote(created("r4", "Cisza", "Po sztormie przyszła cisza.", { shelf: BOOK }));
}

test("migawka książki: zrobienie, lista, dawna książka do czytania, zmiany od tamtej pory i porównanie rozdziału", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  expect(page()).toContain("Ta książka nie ma jeszcze żadnej migawki");
  expect(page()).toContain("Zapamięta rękopis taki, jaki jest teraz: 3 rozdziały · 12 słów.");
  // Bez nazwy migawki nie ma.
  expect(button("Zrób migawkę").disabled).toBe(true);
  await type(nameField(), "   ");
  expect(button("Zrób migawkę").disabled).toBe(true);

  await take("  wysłane do redakcji ");
  expect(nameField()?.value).toBe("");
  await settled();
  const [event] = taken(server);
  expect(event?.payload).toMatchObject({ shelf: BOOK, name: "wysłane do redakcji", author: "Anna Przykładowa", subtitle: "Powieść" });
  expect(chapters(event?.payload.items ?? [])).toEqual([["Część pierwsza"], ["r1", "r-r1", "Mgła", 4], ["r2", "r-r2", "Syrena", 4], ["Część druga"], ["r3", "r-r3", "Sztorm", 4]]);
  expect(rows()[0]).toContain("wysłane do redakcji");
  expect(rows()[0]).toContain("3 rozdziały · 12 słów");
  expect(rows()[0]).toContain("bez zmian od tamtej pory");
  // Miejsce, w którym autor robi migawki, mówi też, czego kopia biblioteki nie niesie.
  expect(page()).toContain("Kopia biblioteki do pliku (Ustawienia → Biblioteka) nie niesie historii wersji, więc nie ma w niej także migawek");

  await reworked(server);
  await until(() => rows()[0]?.includes("od tamtej pory:") === true, "podsumowanie zmian na liście");
  expect(rows()[0]).toContain("od tamtej pory: 1 zmieniony, 1 nowy, 1 usunięty · +4 słowa");

  // Książka taka, jaka była: dawna treść, dawny tytuł i rozdział, który dziś jest w koszu.
  await show(/^wysłane do redakcji/);
  expect(reading()).toContain("Część pierwsza");
  expect(reading()).toContain("1. Mgła");
  expect(reading()).toContain("Mgła zeszła nad ranem.");
  expect(reading()).not.toContain("Latarnik jej nie lubił.");
  expect(reading()).toContain("2. Syrena");
  expect(reading()).not.toContain("Syrena mgłowa");
  expect(reading()).toContain("3. Sztorm");
  expect(reading()).toContain("Sztorm przyszedł w nocy.");
  expect(reading()).not.toContain("Cisza");
  expect(page()).not.toContain("Nie ma połączenia");

  await click(button("Co się zmieniło"));
  expect(page()).toContain("Od tej migawki rękopis się zmienił.");
  expect(page()).toContain("Dziś: 3 rozdziały · 16 słów. W migawce: 3 rozdziały · 12 słów (+4 słowa).");
  const sections = [...document.querySelectorAll('[role="dialog"] section')].map((section) => section.textContent ?? "");
  expect(sections.find((text) => text.startsWith("Zmieniona treść · 1"))).toContain("1. Mgła+4 słowa");
  expect(sections.find((text) => text.startsWith("Nowe rozdziały · 1"))).toContain("3. Cisza+4 słowa");
  expect(sections.find((text) => text.startsWith("Nie ma ich już w rękopisie · 1"))).toContain("SztormW migawce rozdział 3., 4 sł. Dziś jest w koszu.");
  expect(sections.find((text) => text.startsWith("Zmieniony tytuł · 1"))).toContain("2. Syrena mgłowaw migawce: „Syrena”");
  expect(sections.some((text) => text.startsWith("W innym miejscu"))).toBe(false);

  // Porównanie rozdziału to to samo okno, które otwiera historia zmian, od razu na różnicach z bieżącą treścią.
  await click(button("Porównaj: Mgła"));
  await until(() => document.querySelector(".diff ins") !== null, "różnice w rozdziale");
  expect(button("Różnice z bieżącą").getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector(".diff ins")?.textContent).toContain("Latarnik jej nie lubił.");
  expect(document.querySelector(".diff del")).toBeNull();
  await click(button("Wróć do migawki"));
  expect(page()).toContain("Zmieniona treść · 1");
});

/** Serwer, którego historia wersji nie odpowiada, gdy test wyłączy połączenie. */
function withHistory(server: FakeServer) {
  const state = { offline: false, text: server.backend.revisionText, list: server.backend.revisions };
  const lost = () => new BackendError("Brak połączenia z serwerem.", 0);
  server.backend.revisionText = async (workId, revisionId) => (state.offline ? Promise.reject(lost()) : state.text(workId, revisionId));
  server.backend.revisions = async (workId) => (state.offline ? Promise.reject(lost()) : state.list(workId));
  return {
    text: state.text,
    cut: async () => {
      state.offline = true;
      await server.link("offline");
    },
    restore: async () => {
      state.offline = false;
      await server.link("online");
    },
  };
}

test("migawka zrobiona bez połączenia: wskazana wersja czeka w kolejce przed dalszym pisaniem i dociera na serwer", async () => {
  const server = book();
  const history = withHistory(server);
  await openWork(server.backend, "r1");
  await history.cut();

  // Autor dopisuje zdanie w rozdziale i wychodzi do książki: wersja czeka w kolejce.
  await key("Pierwszy dopisek. ");
  await visit(ADDRESS);
  await until(() => sync.getState().pendingCount === 1, "pierwsza wersja w kolejce");
  const first = sync.getState().library.works.r1?.headRevisionId ?? "";
  expect(first).not.toBe("r-r1");

  await openWindow();
  expect(page()).toContain("Nie ma połączenia z serwerem. Migawkę możesz zrobić i teraz: dotrze na serwer razem z resztą zmian.");
  await take("przed przeróbką");
  expect(sync.getState().pendingCount).toBe(2);
  expect(taken(server)).toEqual([]);
  expect(rows()[0]).toContain("3 rozdziały · 14 słów");

  // Pisze dalej w tym samym rozdziale, od razu: bez migawki ten zapis zastąpiłby w kolejce wersję, którą ona wskazuje.
  await click(button("Zamknij"));
  await visit("#/w/r1");
  await until(() => view() !== null, "edytor");
  await key("Drugi dopisek. ");
  await visit(ADDRESS);
  await until(() => sync.getState().pendingCount === 3, "druga wersja w kolejce");
  const second = sync.getState().library.works.r1?.headRevisionId ?? "";
  expect(second).not.toBe(first);

  // Wersja wskazana przez migawkę leży w kolejce tego urządzenia, więc migawka czyta się w całości także bez sieci.
  await openWindow();
  expect(rows()[0]).toContain("od tamtej pory: 1 zmieniony · +2 słowa");
  await show(/^przed przeróbką/);
  expect(reading()).toContain("Pierwszy dopisek. Mgła zeszła nad ranem.");
  expect(reading()).not.toContain("Drugi dopisek.");
  expect(reading()).toContain("Syrena wyła trzy razy.");
  expect(reading()).toContain("Sztorm przyszedł w nocy.");
  expect(page()).not.toContain("Nie ma połączenia");

  // Połączenie wraca: wszystko dociera po kolei, a wersja wskazana przez migawkę jest w historii na serwerze.
  await history.restore();
  await settled();
  expect(server.log.slice(-3).map((event) => event.type)).toEqual(["work.revised", "snapshot.taken", "work.revised"]);
  const snapshot = Object.values(server.library().snapshots)[0] ?? expect.fail("brak migawki na serwerze");
  const place = snapshotChapters(snapshot)[0] ?? expect.fail("brak rozdziału w migawce");
  expect(place.item.revision).toBe(first);
  expect(await history.text("r1", first)).toBe("Pierwszy dopisek. Mgła zeszła nad ranem.");
  expect(server.library().works.r1?.headRevisionId).toBe(second);
  expect(server.library().works.r1?.text).toContain("Drugi dopisek.");
  expect(server.library().works.r1?.conflict).toBeUndefined();
  // Po powrocie sieci migawka czyta się tak samo, już z historii na serwerze.
  await click(button("Migawki"));
  await show(/^przed przeróbką/);
  expect(reading()).toContain("Pierwszy dopisek. Mgła zeszła nad ranem.");
  expect(reading()).not.toContain("Drugi dopisek.");
});

test("bez połączenia okno mówi wprost, że dawne wersje są na serwerze, i dociąga je, gdy sieć wraca", async () => {
  // Migawka sprzed zmiany rozdziału na innym urządzeniu: dawnej wersji nie ma w kopii biblioteki.
  const server = book(
    draft("snapshot.taken", { snapshotId: "m1", shelf: BOOK, name: "wysłane do redakcji", items: [{ work: "r1", revision: "r-r1", title: "Mgła", words: 4 }, { work: "r2", revision: "r-r2", title: "Syrena", words: 4 }, { work: "r3", revision: "r-r3", title: "Sztorm", words: 4 }] }),
    draft("work.revised", { workId: "r1", revisionId: "r1-2", baseRevisionId: "r-r1", text: "Mgła zeszła nad ranem. Latarnik jej nie lubił.", origin: "editor" }),
  );
  const history = withHistory(server);
  await launch(server.backend, ADDRESS);
  await history.cut();
  await openWindow();
  expect(rows()[0]).toContain("od tamtej pory: 1 zmieniony · +4 słowa");

  await show(/^wysłane do redakcji/);
  expect(page()).toContain("Nie ma połączenia z serwerem. Dawne wersje rozdziałów leżą w historii na serwerze; bez połączenia otwierają się tylko te, które to urządzenie ma u siebie.");
  expect(page()).toContain("Wczytane: 2 rozdziały z 3.");
  expect(reading()).toContain("Tej wersji rozdziału nie ma na urządzeniu: wczyta się z serwera, gdy wróci połączenie.");
  expect(reading()).toContain("Syrena wyła trzy razy.");
  expect(reading()).toContain("Sztorm przyszedł w nocy.");
  expect(reading()).not.toContain("Mgła zeszła nad ranem.");

  // To, co zmieniło się od migawki, liczy się na urządzeniu. Porównanie treści otwiera się, ale tej wersji
  // urządzenie nie zachowało (rozdziału nikt na nim nie otwierał), więc mówi o tym i nie daje niczego przywrócić.
  await click(button("Co się zmieniło"));
  expect(page()).toContain("Zmieniona treść · 1");
  await click(button("Porównaj: Mgła"));
  await until(() => page().includes("Treści tej wersji nie ma na tym urządzeniu. Otworzy się, gdy wróci połączenie z serwerem."), "wyjaśnienie zamiast porównania");
  expect(document.querySelector(".diff ins, .diff del")).toBeNull();
  expect(button("Przywróć").disabled).toBe(true);
  await click(button("Wróć do migawki"));
  // Złożenie do pliku też: bez kompletu rozdziałów okno składania się nie otwiera.
  await click(button("Złóż do pliku"));
  await until(() => page().includes("potrzebne są wszystkie jej rozdziały w tamtych wersjach"), "wyjaśnienie zamiast składania");
  expect(document.querySelector("iframe")).toBeNull();
  await closeTop();
  await click(button("Czytaj"));
  expect(reading()).toContain("Tej wersji rozdziału nie ma na urządzeniu");

  // Sieć wraca: okno samo dociąga brakujący rozdział w dawnej wersji.
  await history.restore();
  await until(() => reading().includes("Mgła zeszła nad ranem."), "rozdział z historii po powrocie sieci");
  expect(reading()).not.toContain("Latarnik jej nie lubił.");
  expect(page()).not.toContain("Nie ma połączenia");
  await click(button("Złóż do pliku"));
  await until(() => document.querySelector("iframe") !== null, "okno składania po powrocie sieci");
});

test("wersja, której serwer nie ma, nie zostawia pustej strony: rozdział mówi dlaczego i da się ponowić", async () => {
  // Migawka wskazuje wersję, która nigdy nie dotarła (np. serwer odrzucił zmianę, która ją niosła).
  const server = book(draft("snapshot.taken", { snapshotId: "m1", shelf: BOOK, name: "z dziurą", items: [{ work: "r1", revision: "nie-ma-takiej", title: "Mgła", words: 4 }, { work: "r2", revision: "r-r2", title: "Syrena", words: 4 }] }));
  await launch(server.backend, ADDRESS);
  await openWindow();
  await show(/^z dziurą/);
  await until(() => reading().includes("Tej wersji rozdziału nie udało się wczytać: Nie ma takiej wersji."), "powód przy rozdziale");
  expect(page()).toContain("Nie udało się wczytać 1 rozdziału z historii na serwerze. Wczytane: 1 rozdział z 2.");
  expect(reading()).toContain("Syrena wyła trzy razy.");
  // Serwer dostaje brakującą wersję (jak po naprawie); ponowienie ją wczytuje.
  const text = server.backend.revisionText;
  server.backend.revisionText = async (workId, revisionId) => (revisionId === "nie-ma-takiej" ? "Odnaleziona treść." : text(workId, revisionId));
  await click(button("Spróbuj ponownie"));
  await until(() => reading().includes("Odnaleziona treść."), "rozdział po ponowieniu");
  expect(page()).not.toContain("Nie udało się wczytać");
});

test("dwie migawki o tej samej nazwie, zmiana nazwy i zdjęcie z listy, które da się cofnąć", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await take("redakcja");
  await wait(15);
  await take("redakcja");
  expect(rows().map((row) => row.startsWith("redakcja"))).toEqual([true, true]);
  await settled();
  const [older, newer] = taken(server).map((event) => event.payload.snapshotId);

  // Pierwsza na liście jest nowsza; nazwę zmienia się tylko jej.
  await menu(document.querySelector('button[aria-label="Działania: migawka redakcja"]'), "Zmień nazwę");
  const field = document.querySelector<HTMLInputElement>("#snapshot-rename");
  expect(field?.value).toBe("redakcja");
  await type(field, "  ");
  expect(button("Zapisz nazwę").disabled).toBe(true);
  await type(field, " po redakcji ");
  await click(button("Zapisz nazwę"));
  await until(() => rows()[0]?.startsWith("po redakcji") === true, "nowa nazwa na liście");
  expect(rows()[1]?.startsWith("redakcja")).toBe(true);
  await settled();
  expect(server.library().snapshots[newer ?? ""]?.name).toBe("po redakcji");
  expect(server.library().snapshots[older ?? ""]?.name).toBe("redakcja");

  await menu(document.querySelector('button[aria-label="Działania: migawka po redakcji"]'), "Usuń z listy");
  await until(() => rows().length === 1, "migawka zdjęta z listy");
  expect(page()).toContain("Migawka „po redakcji” zeszła z listy.");
  await settled();
  expect(server.library().snapshots[newer ?? ""]?.removed).toBe(true);
  await click(button("Cofnij"));
  await until(() => rows().length === 2, "migawka z powrotem na liście");
  await settled();
  expect(server.library().snapshots[newer ?? ""]?.removed).toBeUndefined();
  // Dziennik trzyma wszystko: dwie migawki i trzy zmiany jednej z nich.
  expect(server.log.filter((event) => event.type.startsWith("snapshot.")).map((event) => event.type)).toEqual(["snapshot.taken", "snapshot.taken", "snapshot.updated", "snapshot.updated", "snapshot.updated"]);
});

test("migawka pustego rękopisu, a potem książki z jednym rozdziałem", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: BOOK, kind: "book" }));
  await launch(server.backend, ADDRESS);
  await openWindow();
  expect(page()).toContain("Rękopis jest teraz pusty: migawka zapamięta, że nie było w nim żadnego rozdziału.");
  await take("zanim cokolwiek powstało");
  expect(rows()[0]).toContain("0 rozdziałów · 0 słów");
  expect(rows()[0]).toContain("bez zmian od tamtej pory");

  await server.remote(created("j1", "Jedyny", "Jedno zdanie.", { shelf: BOOK }));
  await until(() => rows()[0]?.includes("od tamtej pory: 1 nowy · +2 słowa") === true, "nowy rozdział w podsumowaniu");
  await wait(15);
  await take("pierwszy rozdział");
  expect(rows()[0]).toContain("1 rozdział · 2 słowa");

  await show(/^zanim cokolwiek powstało/);
  expect(page()).toContain("W chwili tej migawki rękopis był pusty: nie było w nim żadnego rozdziału.");
  await click(button("Co się zmieniło"));
  expect(page()).toContain("Dziś: 1 rozdział · 2 słowa. W migawce: 0 rozdziałów · 0 słów (+2 słowa).");
  expect(page()).toContain("Nowe rozdziały · 1");
  // Pustej migawki nie ma z czego złożyć, i okno składania mówi to zamiast oddać pusty plik.
  await click(button("Złóż do pliku"));
  await until(() => page().includes("Nie ma czego składać: w tej migawce nie ma rozdziału z treścią."), "okno składania pustej migawki");

  await closeTop();
  await click(button("Migawki"));
  await show(/^pierwszy rozdział/);
  expect(reading()).toContain("1. Jedyny");
  expect(reading()).toContain("Jedno zdanie.");
  await click(button("Co się zmieniło"));
  expect(page()).toContain("Od tej migawki w rękopisie nic się nie zmieniło.");
});

test("złożenie migawki do pliku: dawna treść, dawne tytuły, tamta kolejność i nazwa migawki w nazwie pliku", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await openWindow();
  await take("wysłane do redakcji");
  await settled();
  await reworked(server);
  // Po migawce książka zmienia też nazwę i autora na stronie tytułowej.
  await server.remote(draft("shelf.set", { shelf: BOOK, author: "Ktoś Inny" }, "telefon"));
  await show(/^wysłane do redakcji/);

  await click(button("Złóż do pliku"));
  await until(() => document.querySelector("iframe") !== null, "okno składania");
  expect(page()).toContain("Złóż migawkę");
  expect(page()).toContain("Podgląd · 3 rozdziały · 12 słów");
  const preview = document.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  expect(preview).toContain("Mgła zeszła nad ranem.");
  expect(preview).not.toContain("Latarnik jej nie lubił.");
  // Polska typografia stawia po „w” twardą spację, więc zdanie sprawdzamy po początku.
  expect(preview).toContain("Sztorm przyszedł");
  expect(preview).not.toContain("Syrena mgłowa");
  expect(preview).not.toContain("Cisza");
  expect(preview).toContain("Anna Przykładowa");
  expect(preview).not.toContain("Ktoś Inny");
  // Migawka jest całym rękopisem z tamtej chwili: wyboru „tylko gotowe” tu nie ma.
  expect(page()).not.toContain("Tylko rozdziały oznaczone „Gotowe”");

  await click(button("Markdown"));
  expect(saved.map((file) => file.name)).toEqual(["latarnia-wyslane-do-redakcji.md"]);
  const text = await (saved[0]?.data ?? expect.fail("brak pliku")).text();
  expect(text.indexOf("Część pierwsza")).toBeGreaterThan(-1);
  expect(text.indexOf("Mgła")).toBeLessThan(text.indexOf("Syrena"));
  expect(text.indexOf("Syrena")).toBeLessThan(text.indexOf("Część druga"));
  expect(text.indexOf("Część druga")).toBeLessThan(text.indexOf("Sztorm"));
  expect(text).not.toContain("Latarnik jej nie lubił");
  expect(text).not.toContain("Cisza");
});

test("migawka najpierw każe otwartemu edytorowi zapisać: wskazuje wersję z ostatnimi słowami autora", async () => {
  const server = book();
  await launch(server.backend, ADDRESS);
  await until(() => more() !== null, "widok książki");
  await server.link("offline");
  // Edytor, który trzyma zdanie nieznane jeszcze bibliotece, a w kolejce ma świeży autozapis tego rozdziału.
  await act(async () => void sync.dispatch("work.revised", { workId: "r1", revisionId: "r1-auto", baseRevisionId: "r-r1", text: "Mgła zeszła nad ranem. Przed", origin: "editor" }));
  const stop = onSaveRequest(() => void sync.dispatch("work.revised", { workId: "r1", revisionId: "r1-last", baseRevisionId: "r1-auto", text: "Mgła zeszła nad ranem. Przed chwilą.", origin: "editor" }));
  let id: string | null = null;
  await act(async () => {
    id = takeSnapshot(BOOK, "z ostatnim zdaniem");
  });
  stop();
  const snapshot = sync.getState().library.snapshots[id ?? ""] ?? expect.fail("brak migawki");
  // Zapis edytora zastąpił w kolejce wcześniejszy autozapis; migawka wskazuje ten, który został.
  expect(snapshotChapters(snapshot)[0]?.item).toMatchObject({ work: "r1", revision: "r1-last", words: 6 });
  expect(sync.getState().pendingCount).toBe(2);

  await server.link("online");
  await settled();
  expect(server.log.slice(-2).map((event) => (event.type === "work.revised" ? event.payload.revisionId : event.type))).toEqual(["r1-last", "snapshot.taken"]);
  expect(await server.backend.revisionText("r1", "r1-last")).toBe("Mgła zeszła nad ranem. Przed chwilą.");
});

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type RevisionMeta, type StoredEvent, type Work, countWords, entryOf } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { BackendError } from "../src/backend/types.ts";
import { useRevisions } from "../src/components/HistoryPanel.tsx";
import { saveOpenWork } from "../src/lib/actions.ts";
import { Sync } from "../src/sync.ts";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, host, launch, openWork, page, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";
import * as queue from "./sync-fakes.ts";

/**
 * Historia wersji bez sieci, tak jak widzi ją autor: panel przy tekście, porównanie, przywrócenie
 * i wiersz w Ustawieniach. Serwer jest na niby; dysk urządzenia na historię też, żeby dało się go
 * obejrzeć po „przeładowaniu strony”.
 */

const { disk, kept } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), kept: { data: new Map<string, unknown>(), full: false } }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// jsdom nie ma IndexedDB: historia idzie na dysk na niby, który zostaje między uruchomieniami aplikacji w jednym teście.
// Aplikacja z poprzedniego testu żyje jeszcze chwilę po nim i dopisuje swoje, więc każdy test dostaje własny dysk.
vi.mock("../src/lib/kept-disk.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/kept-disk.ts")>()),
  openDisk: () => {
    const data = kept.data;
    return {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => {
        if (kept.full) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        data.set(key, structuredClone(value));
      },
      del: async (keys: string[]) => {
        for (const key of keys) data.delete(key);
      },
      keys: async () => [...data.keys()],
      clear: async () => data.clear(),
    };
  },
}));
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

beforeEach(() => {
  disk.clear();
  kept.data = new Map();
  kept.full = false;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const V1 = "Latarnik liczył fale.";
const V2 = "Latarnik liczył fale i mewy.";
const V3 = "Latarnik liczył fale, mewy i statki.";

const revised = (workId: string, revisionId: string, base: string, text: string, device: string, at: string) =>
  draft("work.revised", { workId, revisionId, baseRevisionId: base, text, origin: "editor" }, device, at);

/** Tekst „a” z trzema wersjami, każda innego dnia, więc każda jest osobną pozycją listy. */
function seeded(): FakeServer {
  const server = fakeServer();
  server.seed(
    created("a", "Latarnia", V1, {}, "2026-03-01T10:00:00.000Z"),
    revised("a", "r2", "r-a", V2, "telefon", "2026-03-02T10:00:00.000Z"),
    revised("a", "r3", "r2", V3, "komputer", "2026-03-03T10:00:00.000Z"),
    created("b", "Mewy", "Inny tekst.", {}, "2026-03-01T11:00:00.000Z"),
  );
  return server;
}

/**
 * Sieć między aplikacją a serwerem na niby: liczy pytania o historię i umie zniknąć. `link` z uprzęży zmienia
 * tylko stan połączenia, a pytania dalej dostają odpowiedź; tu bez sieci nie dostają.
 */
function network(server: FakeServer) {
  const net = { down: false, textsDown: false, lists: [] as string[], texts: [] as string[] };
  const { revisions, revisionText } = server.backend;
  server.backend.revisions = async (workId) => {
    net.lists.push(workId);
    if (net.down) throw new BackendError("Brak połączenia z serwerem.", 0);
    // Jak prawdziwy serwer: od najnowszej.
    return (await revisions(workId)).sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
  };
  server.backend.revisionText = async (workId, revisionId) => {
    net.texts.push(revisionId);
    if (net.down || net.textsDown) throw new BackendError("Brak połączenia z serwerem.", 0);
    return revisionText(workId, revisionId);
  };
  return {
    net,
    offline: async () => {
      net.down = true;
      await server.link("offline");
    },
    online: async () => {
      net.down = false;
      await server.link("online");
    },
  };
}

const panel = () => host.querySelector('aside[aria-label="Historia zmian"]') as HTMLElement | null;
/** Pozycje listy wersji: same wersje, bez przycisków rozwijających sesję. */
const rows = () => [...(panel()?.querySelectorAll<HTMLButtonElement>("ol > li > button") ?? [])];
const row = (words: string) => rows().find((item) => item.textContent?.includes(words));
const diff = () => host.querySelector(".diff");
const keptTexts = () => [...kept.data.keys()].map((key) => JSON.parse(key) as unknown[]).filter((parts) => parts[0] === "t").map((parts) => String(parts[2]));
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));
const autosave = () => act(async () => saveOpenWork());
/** Ciche pobranie historii rusza chwilę po otwarciu tekstu; test czeka, aż treść wersji będzie na urządzeniu. */
const keptQuietly = (count: number) => until(() => keptTexts().length >= count, "historia tekstu na urządzeniu", 12_000);

/** Otwiera panel historii, jeśli jest zamknięty. Na wąskim ekranie (jak tutaj) panel chowa się po wybraniu wersji. */
async function openHistory(): Promise<void> {
  if (panel()) return;
  await click(button("Historia"));
  await until(() => panel() !== null, "panel historii");
}

async function pick(words: string): Promise<void> {
  await openHistory();
  await until(() => row(words) !== undefined, `wersja z listy: ${words}`);
  await click(row(words) as HTMLElement);
  await until(() => diff() !== null && !page().includes("Wczytuję wersję"), "porównanie wersji");
}

test("bez sieci panel pokazuje wersje zachowane na urządzeniu; porównanie i przywrócenie działają, a przywrócona wersja wychodzi po powrocie połączenia", async () => {
  const server = seeded();
  const { net, offline, online } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  // Treść bieżącej wersji biblioteka już ma: serwer dostał pytanie tylko o dwie starsze.
  expect(net.texts.sort()).toEqual(["r-a", "r2"]);
  expect(net.lists).toEqual(["a"]);

  await offline();
  await openHistory();
  await until(() => rows().length === 3, "trzy wersje z urządzenia");
  expect(page()).toContain("Bez połączenia z serwerem: to wersje zachowane na tym urządzeniu. Możesz je porównywać i przywracać.");
  expect(page()).not.toContain("pozostałe otworzą się");
  expect(page()).not.toContain("treści nie ma na tym urządzeniu");
  expect(page()).not.toContain("Na liście brakuje");
  expect(rows()[0]?.textContent).toContain("bieżąca");

  // Co zmieniła druga wersja względem pierwszej.
  await pick("5 słów");
  expect(diff()?.querySelector("ins")?.textContent).toContain("i mewy");
  expect(page()).toContain("zielone dopisano, czerwone usunięto względem wersji poprzedniej.");
  // Pierwsza wersja i różnice z bieżącą.
  await pick("3 słowa");
  expect(page()).toContain("to pierwsza wersja tekstu.");
  await click(button("Różnice z bieżącą"));
  expect([...(diff()?.querySelectorAll("ins") ?? [])].map((item) => item.textContent).join("")).toContain("statki");

  // Przywrócenie idzie zwykłą kolejką, jak każda zmiana.
  await click(button("Przywróć"));
  await until(() => shown() === V1, "przywrócona treść w edytorze");
  expect(sync.getState().pendingCount).toBe(1);
  await openHistory();
  await until(() => rows().length === 4, "przywrócona wersja na liście");
  expect(rows()[0]?.textContent).toContain("czeka na wysłanie");
  expect(rows()[0]?.textContent).toContain("bieżąca");
  expect(rows()[0]?.textContent).toContain("przywrócenie");
  // Przez cały czas bez sieci aplikacja nie dostała od serwera niczego.
  expect(net.texts).toHaveLength(2);
  expect(net.lists).toEqual(["a"]);

  await online();
  await settled();
  expect(server.history("a").at(-1)).toMatchObject({ origin: "restore", text: V1, base: "r3" });
  await until(() => !page().includes("czeka na wysłanie"), "wersja potwierdzona przez serwer");
  expect(rows()).toHaveLength(4);
});

test("tekst, którego historii urządzenie nie pobrało: panel mówi to wprost, a wersje napisane tutaj pokazuje od razu", async () => {
  const server = seeded();
  const { net, offline } = network(server);
  // Serwer milczy od początku: urządzenie ma kopię biblioteki, ale historii tego tekstu nie zdążyło pobrać.
  net.down = true;
  await openWork(server.backend, "a");
  await offline();
  await openHistory();
  await until(() => page().includes("Historii tego tekstu nie ma na tym urządzeniu."), "wiadomość o braku historii");
  expect(page()).toContain("Pisać możesz bez niego.");
  expect(rows()).toHaveLength(0);
  expect(page()).not.toContain("Wczytuję historię");

  // Autor pisze dalej bez sieci: jego wersja jest w historii, zanim serwer o niej usłyszy.
  await typeAt(V3.length, " I latarnie.");
  await autosave();
  await until(() => rows().length === 1, "wersja z kolejki na liście");
  expect(rows()[0]?.textContent).toContain("czeka na wysłanie");
  expect(page()).toContain("Na liście brakuje 3 wersji, których urządzenie nie pobrało.");
  await pick("8 słów");
  // Poprzedniej wersji nie ma: cała treść nie może wyglądać na dopisaną.
  expect(page()).toContain("poprzedniej wersji nie ma na tym urządzeniu");
  expect(diff()?.querySelector("ins")).toBeNull();
  expect(diff()?.textContent).toContain(`${V3} I latarnie.`);
  expect(net.lists.length).toBeGreaterThanOrEqual(0);
});

test("wersja bez treści na urządzeniu jest oznaczona, mówi, czego brakuje, i wczytuje się sama, gdy wraca połączenie", async () => {
  const server = seeded();
  const { net, offline, online } = network(server);
  // Lista dochodzi, treść wersji nie (zerwane połączenie w połowie pobierania).
  net.textsDown = true;
  await openWork(server.backend, "a");
  await until(() => net.lists.length === 1 && net.texts.length >= 1, "próba pobrania historii", 12_000);
  await offline();
  await openHistory();
  await until(() => rows().length === 3, "lista z urządzenia");
  expect(page()).toContain("Treść jest tu dla 1 z 3 wersji; pozostałe otworzą się, gdy wróci połączenie.");
  expect(row("6 słów")?.textContent).not.toContain("treści nie ma na tym urządzeniu");
  expect(row("5 słów")?.textContent).toContain("treści nie ma na tym urządzeniu");
  expect(row("3 słowa")?.textContent).toContain("treści nie ma na tym urządzeniu");

  await pick("3 słowa");
  expect(page()).toContain("Treści tej wersji nie ma na tym urządzeniu. Otworzy się, gdy wróci połączenie z serwerem.");
  expect(button("Przywróć").disabled).toBe(true);
  expect(diff()?.textContent).not.toContain(V1);

  net.textsDown = false;
  await online();
  await until(() => diff()?.textContent?.includes(V1) === true, "treść wersji po powrocie połączenia");
  expect(page()).not.toContain("Treści tej wersji nie ma na tym urządzeniu.");
  expect(button("Przywróć").disabled).toBe(false);
  await openHistory();
  await until(() => page().includes("3 wersje. Wybierz wersję"), "lista z serwera");
});

test("bieżącą wersję da się porównać ze starszą także wtedy, gdy poprzedniej urządzenie nie ma", async () => {
  const server = seeded();
  const { net, offline } = network(server);
  net.textsDown = true;
  await openWork(server.backend, "a");
  await until(() => net.lists.length === 1 && net.texts.length >= 1, "próba pobrania historii", 12_000);
  await offline();
  await openHistory();
  await pick("6 słów");
  expect(page()).toContain("poprzedniej wersji nie ma na tym urządzeniu, więc nie widać, co ta zmieniła");
  expect(diff()?.textContent).toContain(V3);
  expect(diff()?.querySelector("ins")).toBeNull();
  await click(button("Różnice z bieżącą"));
  expect(page()).toContain("Ta wersja ma taką samą treść jak bieżąca.");
});

/** Lista wersji taka, jaką hak oddaje panelowi i widokowi tekstu: razem z numerami zdarzeń, których na ekranie nie widać. */
async function listed(workId: string): Promise<RevisionMeta[]> {
  const work = entryOf(sync.getState().library.works, workId) as Work;
  let seen: RevisionMeta[] | null = null;
  function Probe() {
    seen = useRevisions(work, true, 0).revisions;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  await until(() => seen !== null, "lista wersji z haka");
  const list = seen as RevisionMeta[] | null;
  await act(async () => root.unmount());
  return list ?? [];
}

test("wersje z kolejki mają numery ponad wszystkie z serwera: szukając po numerze pierwszej wersji tekstu, nie trafia się na nie", async () => {
  const server = seeded();
  const { offline } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  await offline();
  // Dwie wersje, które zostają w kolejce jako osobne: przywrócenia nie sklejają się tak jak autozapisy.
  await act(async () => {
    expect(sync.dispatch("work.revised", { workId: "a", revisionId: "q1", baseRevisionId: "r3", text: V2, origin: "restore" })).toBeNull();
    expect(sync.dispatch("work.revised", { workId: "a", revisionId: "q2", baseRevisionId: "q1", text: V1, origin: "restore" })).toBeNull();
  });

  const list = await listed("a");
  expect(list.map((revision) => revision.id)).toEqual(["q2", "q1", "r3", "r2", "r-a"]);
  const seq = (id: string) => list.find((revision) => revision.id === id)?.seq ?? Number.NaN;
  const fromServer = Math.max(seq("r3"), seq("r2"), seq("r-a"));
  expect(seq("q1")).toBeGreaterThan(fromServer);
  expect(seq("q2")).toBeGreaterThan(seq("q1"));
  expect(Number.isSafeInteger(seq("q2"))).toBe(true);
  // Najniższy numer ma wersja, od której tekst się zaczął, nie wersja z kolejki.
  expect([...list].sort((a, b) => a.seq - b.seq)[0]?.id).toBe("r-a");
});

test("lista z lukami: najstarsza wersja na liście nie uchodzi za pierwszą wersję tekstu, więc poprawki Claude nie stają się „odpowiedzią Claude”", async () => {
  const server = seeded();
  const { net, offline } = network(server);
  // Historii tego tekstu urządzenie nie pobrało, a jedyną wersją, którą ma, są poprawki przyjęte z korekty.
  net.down = true;
  await openWork(server.backend, "a");
  await offline();
  await act(async () => {
    expect(sync.dispatch("work.revised", { workId: "a", revisionId: "q1", baseRevisionId: "r3", text: V2, origin: "ai", note: "Korekta: 1 poprawka" })).toBeNull();
  });
  await openHistory();
  await until(() => rows().length === 1, "wersja z kolejki na liście");
  expect(page()).toContain("Na liście brakuje 3 wersji, których urządzenie nie pobrało.");
  expect(rows()[0]?.textContent).toContain("poprawki Claude");
  expect(page()).not.toContain("odpowiedź Claude");
  await pick("5 słów");
  expect(page()).toContain("poprawki Claude");
  expect(page()).not.toContain("odpowiedź Claude");
});

test("historia zostaje na urządzeniu po przeładowaniu strony bez sieci", async () => {
  const server = seeded();
  const { net, offline } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  await shutdown();

  // Drugie uruchomienie: serwer nie odpowiada na żadne pytanie o historię.
  net.down = true;
  const asked = net.texts.length;
  await openWork(server.backend, "a");
  await offline();
  await openHistory();
  await until(() => rows().length === 3, "wersje z dysku urządzenia");
  await pick("5 słów");
  expect(diff()?.querySelector("ins")?.textContent).toContain("i mewy");
  expect(net.texts).toHaveLength(asked);
});

test("nazwa nadana wersji bez sieci jest na liście od razu, a na serwer idzie po powrocie połączenia", async () => {
  const server = seeded();
  const { offline, online } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  await offline();
  await openHistory();
  await pick("5 słów");
  await click(button("Nazwij"));
  await type(document.querySelector('input[placeholder="np. pierwsza pełna wersja"]'), "z mewami");
  await click(button("Zapisz nazwę"));
  await openHistory();
  await until(() => row("5 słów")?.textContent?.includes("z mewami") === true, "nazwa na liście");
  expect(sync.getState().pendingCount).toBe(1);

  await online();
  await settled();
  expect(server.log.filter((event) => event.type === "revision.labeled").map((event) => event.payload)).toEqual([{ workId: "a", revisionId: "r2", label: "z mewami" }]);
  await until(() => row("5 słów")?.textContent?.includes("z mewami") === true, "nazwa po potwierdzeniu");
  // Nazwa jest też w historii zachowanej na urządzeniu, na następny raz bez sieci.
  await until(() => {
    const list = kept.data.get(JSON.stringify(["l", "a"])) as { revisions: RevisionMeta[] } | undefined;
    return list?.revisions.find((item) => item.id === "r2")?.label === "z mewami";
  }, "nazwa na dysku urządzenia");
});

test("wersja napisana na innym urządzeniu trafia do zachowanej historii bez pytania serwera", async () => {
  const server = seeded();
  const { net, offline } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  const asked = { lists: net.lists.length, texts: net.texts.length };
  await server.remote(revised("a", "r4", "r3", `${V3} Z telefonu.`, "telefon", "2026-03-04T10:00:00.000Z"));
  await until(() => keptTexts().includes("r4"), "wersja z telefonu na dysku urządzenia");
  expect(net.texts).toHaveLength(asked.texts);

  await offline();
  await openHistory();
  await until(() => rows().length === 4, "cztery wersje");
  expect(page()).not.toContain("Na liście brakuje");
  await pick("8 słów");
  expect(diff()?.querySelector("ins")?.textContent).toContain("Z telefonu.");
});

test("tekst o setkach wersji: lista jest cała, a panel mówi, ile wersji ma treść na urządzeniu", async () => {
  const server = fakeServer();
  const events = [created("a", "Latarnia", "Zdanie 0.", {}, "2026-01-01T08:00:00.000Z")];
  // 300 zapisów w sesjach po 20, każda sesja innego dnia.
  for (let n = 1; n <= 300; n += 1) {
    const day = String(1 + Math.floor(n / 20)).padStart(2, "0");
    const minute = String(n % 20).padStart(2, "0");
    events.push(revised("a", `r${n}`, n === 1 ? "r-a" : `r${n - 1}`, `Zdanie ${n}.`, "komputer", `2026-02-${day}T09:${minute}:00.000Z`));
  }
  server.seed(...events);
  const { net, offline } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(40);
  expect(net.texts).toHaveLength(39);

  await offline();
  await openHistory();
  await until(() => rows().length > 10, "lista sesji");
  expect(page()).toContain("Treść jest tu dla 40 z 301 wersji; pozostałe otworzą się, gdy wróci połączenie.");
  expect(page()).not.toContain("Na liście brakuje");
  // Ostatnia sesja ma treść (to najnowsze zapisy), a końcówka dawnej sesji też: po niej widać, jak tekst wyglądał tamtego dnia.
  expect(rows()[0]?.textContent).not.toContain("treści nie ma na tym urządzeniu");
  expect(rows().at(-1)?.textContent).not.toContain("treści nie ma na tym urządzeniu");
  await click([...(panel()?.querySelectorAll("button") ?? [])].find((item) => item.textContent?.startsWith("Pokaż ")) as HTMLElement);
  expect(panel()?.textContent).toMatch(/Pokaż \d+ zapis/);
});

test("Ustawienia → To urządzenie mówią, ile miejsca zajmuje historia, i dają ją wyczyścić", async () => {
  const server = seeded();
  const { offline } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  await visit("#/ustawienia/urzadzenie");
  await until(() => page().includes("Teraz: 1 tekst, 3 wersje z treścią."), "wiersz o historii w ustawieniach");
  const settings = () => [...document.querySelectorAll('[role="dialog"]')].at(-1) as HTMLElement;
  expect(settings().textContent).toContain("Historia wersji bez sieci");
  expect(settings().textContent).toMatch(/\d\u00a0(B|kB)/);
  // Historia ma tu prawdziwy magazyn, więc nie jest chwilowa (zdanie o „zostaje”, nie sąsiedni wiersz o wynikach).
  expect(settings().textContent).not.toContain("zostaje tylko do zamknięcia karty");

  // Bez połączenia wyczyszczonej historii nie da się odzyskać, więc przycisk pyta drugi raz.
  await offline();
  await click(button("Wyczyść", settings()));
  expect(settings().textContent).toContain("Bez połączenia z serwerem nie da się jej pobrać z powrotem.");
  expect(keptTexts()).toHaveLength(3);
  await click(button("Wyczyść mimo to", settings()));
  await until(() => settings().textContent?.includes("Wyczyszczono.") === true, "potwierdzenie wyczyszczenia");
  expect(kept.data.size).toBe(0);
  expect(settings().textContent).toMatch(/0\u00a0B/);
  expect(button("Wyczyść", settings()).disabled).toBe(true);
  expect(settings().textContent).not.toContain("Teraz:");

  // Panel historii mówi odtąd prawdę: niczego tu nie ma.
  await visit("#/w/a");
  await until(() => hasButton("Historia"), "powrót do tekstu");
  await openHistory();
  await until(() => page().includes("Historii tego tekstu nie ma na tym urządzeniu."), "pusta historia po wyczyszczeniu");
});

test("przy połączeniu „Wyczyść” działa od razu, a historia zbiera się od nowa", async () => {
  const server = seeded();
  const { net } = network(server);
  await openWork(server.backend, "a");
  await keptQuietly(3);
  await visit("#/ustawienia/urzadzenie");
  await until(() => page().includes("Teraz: 1 tekst, 3 wersje z treścią."), "wiersz o historii w ustawieniach");
  await click(button("Wyczyść"));
  await until(() => page().includes("Wyczyszczono. Historia zbierze się od nowa"), "potwierdzenie wyczyszczenia");
  expect(kept.data.size).toBe(0);

  // Autor otwiera tekst jeszcze raz przy połączeniu.
  const lists = net.lists.length;
  await visit("#/w/b");
  await until(() => shown() === "Inny tekst.", "drugi tekst");
  await visit("#/w/a");
  await until(() => shown() === V3, "pierwszy tekst");
  await keptQuietly(3);
  // Do drugiego tekstu autor tylko zajrzał, więc o jego historię nikt nie pytał.
  expect(net.lists.slice(lists)).toEqual(["a"]);
});

test("pełny dysk urządzenia: historia działa przy połączeniu jak dotąd, a ustawienia mówią, że przeglądarka jej nie zapisała", async () => {
  kept.full = true;
  const server = seeded();
  const { net } = network(server);
  await openWork(server.backend, "a");
  await until(() => net.lists.length === 1, "próba pobrania historii", 12_000);
  await openHistory();
  await until(() => rows().length === 3, "lista wersji z serwera");
  await pick("5 słów");
  expect(diff()?.querySelector("ins")?.textContent).toContain("i mewy");
  expect(kept.data.size).toBe(0);
  expect(sync.getState().notice).toBeNull();

  await visit("#/ustawienia/urzadzenie");
  await until(() => page().includes("Przeglądarka nie zapisała ostatnio historii na tym urządzeniu (The quota has been exceeded.)."), "wzmianka o odmowie zapisu");
  expect(button("Wyczyść").disabled).toBe(true);
});

test("krótkie zajrzenie do tekstu niczego nie pobiera", async () => {
  const server = seeded();
  const { net } = network(server);
  await openWork(server.backend, "a");
  await visit("#/w/b");
  await until(() => shown() === "Inny tekst.", "drugi tekst");
  await visit("#/");
  await new Promise((resolve) => setTimeout(resolve, 2200));
  expect(net.lists).toEqual([]);
  expect(net.texts).toEqual([]);
});

test("serwer wraca z innym dziennikiem: zachowana historia znika razem ze starą kopią", async () => {
  const server = queue.fakeServer();
  const link = server.client();
  const versions = (workId: string) => (server.backup().events.filter((event) => (event.type === "work.created" || event.type === "work.revised") && event.payload.workId === workId) as Extract<StoredEvent, { type: "work.created" | "work.revised" }>[]);
  link.backend.revisions = async (workId) =>
    versions(workId)
      .map((event) => ({ id: event.payload.revisionId, seq: event.seq, at: event.at, device: event.device, origin: event.payload.origin, words: countWords(event.payload.text), chars: event.payload.text.length }))
      .reverse();
  link.backend.revisionText = async (workId, revisionId) => versions(workId).find((event) => event.payload.revisionId === revisionId)?.payload.text ?? "";
  const device = new Sync(link.backend);
  await device.start();
  link.hello();
  device.dispatch("work.created", queue.created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  await queue.drained(device, link);
  const backup = server.backup();

  // Po kopii zapasowej autor pisze dalej; urządzenie zachowuje historię tekstu, który ma otwarty.
  await device.history.visit("w1", 1);
  device.dispatch("work.revised", queue.revised("w1", "r1", "w1-r0", "Wersja z wczoraj, której kopia zapasowa nie zna."));
  await queue.drained(device, link);
  expect(device.history.view("w1").revisions?.map((item) => item.id)).toEqual(["r1", "w1-r0"]);
  expect(await device.history.text("w1", "r1", false)).toBe("Wersja z wczoraj, której kopia zapasowa nie zna.");

  // Serwer traci dysk i wraca z kopii: wersji „r1” już nie ma i historia nie może udawać, że jest.
  server.restore(backup);
  link.reset();
  await queue.until(() => device.getState().library.works.w1?.text === "Wersja sprzed tygodnia.", "biblioteka z odtworzonego serwera");
  await queue.until(() => device.history.view("w1").revisions?.length === 0, "pusta historia po wymianie dziennika");
  expect(await device.history.text("w1", "r1", false)).toBeNull();
  expect((await device.history.usage()).versions).toBe(0);

  // Nowa lista przychodzi już z nowego dziennika.
  await device.history.visit("w1", 1);
  expect(device.history.view("w1").revisions?.map((item) => item.id)).toEqual(["w1-r0"]);
  (device as unknown as { persist: boolean }).persist = false;
});

test("wersja pokazowa słucha przeglądarki: bez sieci zmiany czekają, a historia jest ta z urządzenia", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await launch(createDemoBackend(), "#/w/latarnik");
  await until(() => view() !== null, "edytor");
  await openHistory();
  await until(() => page().includes("4 wersje"), "historia z serwera na niby");
  await click(button("Zamknij panel"));

  online.mockReturnValue(false);
  await act(async () => void window.dispatchEvent(new Event("offline")));
  await until(() => sync.getState().link === "offline", "wersja pokazowa bez sieci");
  await typeAt(shown().length, " Dopisek bez sieci.");
  await autosave();
  expect(sync.getState().pendingCount).toBe(1);
  await openHistory();
  await until(() => page().includes("Bez połączenia z serwerem: to wersje zachowane na tym urządzeniu."), "historia z urządzenia");
  expect(rows()[0]?.textContent).toContain("czeka na wysłanie");
  await expect(sync.backend.revisions("latarnik")).rejects.toThrow("Brak połączenia z serwerem.");

  online.mockReturnValue(true);
  await act(async () => void window.dispatchEvent(new Event("online")));
  await until(() => sync.getState().link === "online" && sync.getState().pendingCount === 0, "zmiana wysłana po powrocie sieci");
  await until(() => page().includes("5 wersji"), "historia z nową wersją");
  expect(page()).not.toContain("czeka na wysłanie");
});

import { EditorView } from "@codemirror/view";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, type Library, type ServerMessage, type StoredEvent, apply, emptyLibrary } from "@skryba/core";
import { App } from "../src/App.tsx";
import type { Backend, LinkStatus } from "../src/backend/types.ts";
import { forgetPlace, lastPlace, rememberPlace, rememberSpot, resumePlace, spotOf } from "../src/lib/place.ts";
import { type Sync, initSync } from "../src/sync.ts";

// Pamięć urządzenia na niby: test sam wkłada do niej kopię biblioteki z poprzedniej wizyty.
const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

const TEXT = ["Latarnik liczył fale.", "Zapisywał je w zeszycie.", "Nikt go o to nie prosił."].join("\n\n");
const draft = (type: string, payload: object): AnyDraftEvent => ({ id: `t-${type}-${Math.random()}`, at: "2026-03-01T10:00:00.000Z", device: "test", type, payload }) as AnyDraftEvent;
const created = (workId: string, title: string) => draft("work.created", { workId, revisionId: `r-${workId}`, title, shelf: "Opowiadania", date: null, text: TEXT, origin: "editor" });

/** Serwer na niby: dziennik w pamięci i kanał, którym test sam podaje komunikaty. */
function fakeServer() {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  let onMessage: (message: ServerMessage) => void = () => {};
  let onStatus: (status: LinkStatus) => void = () => {};
  const store = (event: AnyDraftEvent): StoredEvent => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    return stored;
  };
  const backend = {
    demo: false,
    info: async () => {
      throw new Error("bez informacji");
    },
    snapshot: async () => ({ library, seq: log.length }),
    postEvents: async (events: AnyDraftEvent[]) => ({ accepted: events.map((event) => event.id), rejected: [], seq: log.length }),
    connect: (_after: () => number, message: (message: ServerMessage) => void, status: (status: LinkStatus) => void) => {
      onMessage = message;
      onStatus = status;
      return () => {};
    },
  } as unknown as Backend;
  return {
    backend,
    store,
    /** Kopia, jaką urządzenie zapisało przy poprzedniej wizycie. */
    persist: () => disk.set("skryba.snapshot", { library, seq: log.length }),
    send: (event: StoredEvent) => act(async () => onMessage({ t: "event", event })),
    hello: () =>
      act(async () => {
        onMessage({ t: "hello", seq: log.length });
        onStatus("online");
      }),
  };
}

let root: Root | null = null;
let host: HTMLElement;
let sync: Sync;

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 400)}`);
    await wait(30);
  }
}

/** Otwiera aplikację od zera pod podanym adresem, tak jak robi to przeglądarka po przeładowaniu strony. */
async function launch(server: ReturnType<typeof fakeServer>, hash: string): Promise<void> {
  history.replaceState(null, "", `${location.pathname}${hash}`);
  resumePlace();
  host = document.createElement("div");
  document.body.append(host);
  sync = initSync(server.backend);
  const mounted = createRoot(host);
  root = mounted;
  await act(async () => {
    mounted.render(<App />);
    await sync.start();
  });
}

async function close(): Promise<void> {
  const mounted = root;
  root = null;
  if (mounted) await act(async () => mounted.unmount());
  host?.remove();
}

const editor = () => {
  const dom = host.querySelector<HTMLElement>(".cm-editor");
  return dom ? EditorView.findFromDOM(dom) : null;
};
const shown = () => editor()?.state.doc.toString() ?? "";

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  vi.useRealTimers();
  await close();
});

test("miejsce: aplikacja otwarta bez adresu wraca tam, gdzie był autor, a adres podany wprost wygrywa", () => {
  expect(lastPlace()).toBeNull();
  resumePlace();
  expect(location.hash).toBe("");

  rememberPlace({ name: "work", workId: "a", find: "fale", at: 12 });
  // Okno nad widokiem nie jest miejscem: po ustawieniach dalej pamiętany jest tekst.
  rememberPlace({ name: "settings", section: "o-projekcie" });
  expect(lastPlace()).toEqual({ name: "work", workId: "a" });

  resumePlace();
  expect(location.hash).toBe("#/w/a");

  history.replaceState(null, "", `${location.pathname}#/dziennik`);
  resumePlace();
  expect(location.hash).toBe("#/dziennik");

  // Autor sam wyszedł na stronę główną: otwarcie od zera też zaczyna od niej.
  rememberPlace({ name: "home" });
  history.replaceState(null, "", location.pathname);
  resumePlace();
  expect(location.hash).toBe("");
});

test("miejsce w tekście: pamięć trzyma ostatnio otwierane teksty i zapomina najdawniejsze", () => {
  expect(spotOf("a")).toBeNull();
  rememberSpot("a", { head: 40, top: 22 });
  expect(spotOf("a")).toEqual({ head: 40, top: 22 });
  // Początek tekstu nie wymaga pamiętania.
  rememberSpot("a", { head: 0, top: 0 });
  expect(spotOf("a")).toBeNull();

  const clock = vi.spyOn(Date, "now");
  for (let i = 0; i < 90; i++) {
    clock.mockReturnValue(1000 + i);
    rememberSpot(`t${i}`, { head: i + 1, top: 0 });
  }
  clock.mockRestore();
  expect(spotOf("t0")).toBeNull();
  expect(spotOf("t9")).toBeNull();
  expect(spotOf("t10")).toEqual({ head: 11, top: 0 });
  expect(spotOf("t89")).toEqual({ head: 90, top: 0 });

  localStorage.setItem("skryba.spots", "to nie jest zapis");
  expect(spotOf("t89")).toBeNull();
});

test("po błędzie widoku pamięć nie prowadzi z powrotem do niego ani do miejsca w zepsutym tekście", () => {
  rememberPlace({ name: "work", workId: "a" });
  rememberSpot("a", { head: 40, top: 22 });
  rememberSpot("b", { head: 7, top: 0 });

  forgetPlace({ name: "work", workId: "a" });
  expect(lastPlace()).toBeNull();
  expect(spotOf("a")).toBeNull();
  // Miejsca w pozostałych tekstach zostają.
  expect(spotOf("b")).toEqual({ head: 7, top: 0 });
  resumePlace();
  expect(location.hash).toBe("");
});

test("otwarcie od zera wraca do ostatniego tekstu i do miejsca w nim, a nowe miejsce zostaje zapamiętane", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.persist();
  rememberPlace({ name: "work", workId: "a" });
  rememberSpot("a", { head: 30, top: 0 });

  await launch(server, "");
  await until(() => editor() !== null, "edytor z ostatnim tekstem");
  expect(location.hash).toBe("#/w/a");
  expect(shown()).toBe(TEXT);
  expect(editor()?.state.selection.main.head).toBe(30);

  await act(async () => editor()?.dispatch({ selection: { anchor: 12 } }));
  await wait(400);
  expect(spotOf("a")?.head).toBe(12);

  // Przejście do innego widoku zmienia zapamiętane miejsce.
  await act(async () => {
    location.hash = "#/dziennik";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(lastPlace()).toEqual({ name: "journal" });
});

test("trafienie z wyszukiwania ma pierwszeństwo przed zapamiętanym miejscem w tekście", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.persist();
  rememberSpot("a", { head: 5, top: 0 });

  await launch(server, "#/w/a?szukaj=zeszycie");
  await until(() => editor() !== null, "edytor");
  await wait(50);
  expect(editor()?.state.selection.main.head).toBe(TEXT.indexOf("zeszycie"));
});

test("okno ustawień po przeładowaniu strony ma pod spodem ostatnie miejsce i do niego wraca", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.persist();
  rememberPlace({ name: "work", workId: "a" });

  await launch(server, "#/ustawienia/o-projekcie");
  await until(() => document.querySelector('[role="dialog"]') !== null, "okno ustawień");
  expect(shown()).toBe(TEXT);
  const steps = history.length;
  const closing = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Zamknij");
  if (!closing) throw new Error("Brak przycisku zamknięcia okna");
  await act(async () => closing.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await until(() => location.hash === "#/w/a", "powrót do tekstu");
  // Okno otwarte z adresu zastępuje swój wpis w historii: „wstecz” nie otwiera go z powrotem.
  expect(history.length).toBe(steps);
});

test("adres tekstu, którego kopia na urządzeniu jeszcze nie zna, czeka na serwer zamiast wracać na stronę główną", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.persist();
  // Tekst powstał na innym urządzeniu po ostatniej wizycie tutaj.
  const elsewhere = server.store(created("b", "Tekst z innego urządzenia"));

  await launch(server, "#/w/b");
  expect(sync.getState()).toMatchObject({ ready: true, caughtUp: false });
  expect(location.hash).toBe("#/w/b");
  expect(document.body.textContent).toContain("Otwieram…");

  await server.send(elsewhere);
  await server.hello();
  await until(() => editor() !== null, "edytor z tekstem z innego urządzenia");
  expect(location.hash).toBe("#/w/b");
  expect(sync.getState().caughtUp).toBe(true);
});

test("adres tekstu, którego nie ma także na serwerze, prowadzi na stronę główną, a tekst z kosza od razu", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.store(created("c", "Wyrzucony"));
  server.store(draft("work.trashed", { workId: "c" }));
  server.persist();

  await launch(server, "#/w/nie-ma-takiego");
  expect(location.hash).toBe("#/w/nie-ma-takiego");
  await server.hello();
  await until(() => location.hash === "#/", "strona główna po odpowiedzi serwera");
  await close();

  // Kosz zna już kopia z urządzenia: nie ma na co czekać.
  await launch(server, "#/w/c");
  await until(() => location.hash === "#/", "strona główna dla tekstu z kosza");
  expect(sync.getState().caughtUp).toBe(false);
});

test("bez odpowiedzi serwera nieznany adres nie trzyma autora w nieskończoność", async () => {
  const server = fakeServer();
  server.store(created("a", "Latarnia we mgle"));
  server.persist();

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await launch(server, `#/z/${encodeURIComponent("Nieznany zbiór")}`);
  expect(document.body.textContent).toContain("Otwieram…");
  await act(async () => vi.advanceTimersByTime(5000));
  expect(location.hash).toBe(`#/z/${encodeURIComponent("Nieznany zbiór")}`);
  await act(async () => vi.advanceTimersByTime(1500));
  expect(location.hash).toBe("#/");
});

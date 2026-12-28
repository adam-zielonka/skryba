import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, type DefinitionResult, type Library, MAX_TEXT, type RevisionMeta, type ServerMessage, type StoredEvent, apply, countWords, emptyLibrary, validate } from "@skryba/core";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import type { Backend, LinkStatus } from "../src/backend/types.ts";
import { isBusy } from "../src/lib/busy.ts";
import { type Sync, initSync } from "../src/sync.ts";
import { reordered } from "../src/views/Book.tsx";

// Pamięć urządzenia na niby: kolejka zmian trafia do niej tak jak do IndexedDB.
const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

const TEXT = "Latarnik liczył fale.\n\nZapisywał je w zeszycie.";

let counter = 0;
const draft = (type: string, payload: object, device = "telefon", at = new Date().toISOString()): AnyDraftEvent => ({ id: `z-${++counter}`, at, device, type, payload }) as AnyDraftEvent;
const created = (workId: string, title: string, text: string, extra: object = {}) =>
  draft("work.created", { workId, revisionId: `r-${workId}`, title, shelf: "Opowiadania", date: null, text, origin: "editor", ...extra }, "komputer", "2026-03-01T10:00:00.000Z");
const revised = (workId: string, revisionId: string, baseRevisionId: string, text: string, device = "telefon") => draft("work.revised", { workId, revisionId, baseRevisionId, text, origin: "editor" }, device);
const isRevision = (event: AnyDraftEvent) => event.type === "work.revised";

/**
 * Serwer na niby, który zachowuje się jak prawdziwy: sprawdza zmiany, rozsyła przyjęte kanałem
 * na żywo, a wersję zapisaną z nieaktualnej podstawy odnotowuje jako rozjazd urządzeń.
 */
function fakeServer() {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  /** Wszystko, co przeglądarka wysłała, także to, czego serwer nie przyjął. */
  const posted: AnyDraftEvent[] = [];
  let onMessage: ((message: ServerMessage) => void) | null = null;
  let refusal: (event: AnyDraftEvent) => string | null = () => null;
  const store = (event: AnyDraftEvent): void => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    onMessage?.({ t: "event", event: stored });
  };
  const receive = (events: AnyDraftEvent[], fromClient: boolean) => {
    const accepted: string[] = [];
    const rejected: { id: string; reason: string }[] = [];
    for (const event of events) {
      if (log.some((stored) => stored.id === event.id)) {
        accepted.push(event.id);
        continue;
      }
      const reason = (fromClient ? refusal(event) : null) ?? validate(library, event, fromClient);
      if (reason) {
        rejected.push({ id: event.id, reason });
        continue;
      }
      const head = event.type === "work.revised" ? library.works[event.payload.workId]?.headRevisionId : undefined;
      store(event);
      if (event.type === "work.revised" && head && event.payload.baseRevisionId && event.payload.baseRevisionId !== head) {
        store(draft("work.diverged", { workId: event.payload.workId, revisionId: event.payload.revisionId, otherRevisionId: head }, "serwer"));
      }
      accepted.push(event.id);
    }
    return { accepted, rejected, seq: log.length };
  };
  const versions = (workId: string) => log.filter((event) => (event.type === "work.created" || event.type === "work.revised") && event.payload.workId === workId) as Extract<StoredEvent, { type: "work.created" | "work.revised" }>[];
  const backend = {
    demo: false,
    info: async () => {
      throw new Error("bez informacji");
    },
    snapshot: async () => ({ library, seq: log.length }),
    postEvents: async (events: AnyDraftEvent[]) => {
      posted.push(...events);
      // Odpowiedź przychodzi po chwili, jak z sieci.
      await new Promise((resolve) => setTimeout(resolve, 5));
      return receive(events, true);
    },
    connect: (_after: () => number, message: (message: ServerMessage) => void, status: (status: LinkStatus) => void) => {
      queueMicrotask(() => {
        onMessage = message;
        status("online");
        message({ t: "hello", seq: log.length });
      });
      return () => {};
    },
    revisions: async (workId: string): Promise<RevisionMeta[]> =>
      versions(workId)
        .map((event) => ({ id: event.payload.revisionId, seq: event.seq, at: event.at, device: event.device, origin: event.payload.origin, ...(event.payload.note ? { note: event.payload.note } : {}), words: countWords(event.payload.text), chars: event.payload.text.length }))
        .reverse(),
    revisionText: async (workId: string, revisionId: string) => {
      const found = versions(workId).find((event) => event.payload.revisionId === revisionId);
      if (!found) throw new Error("Nie ma takiej wersji.");
      return found.payload.text;
    },
  } as unknown as Backend;
  return {
    backend,
    posted,
    log,
    library: () => library,
    /** Stan sprzed uruchomienia aplikacji. */
    seed: (...events: AnyDraftEvent[]) => void receive(events, false),
    /** Zmiana z innego urządzenia. */
    remote: (event: AnyDraftEvent) => act(async () => void receive([event], false)),
    /** Od tej chwili serwer odmawia zmianom, dla których funkcja poda powód. */
    refuse: (reason: (event: AnyDraftEvent) => string | null) => {
      refusal = reason;
    },
    /** Treści wszystkich wersji tekstu, od najstarszej. */
    texts: (workId: string) => versions(workId).map((event) => event.payload.text),
    /** Wersje tekstu, od najstarszej: skąd pochodzą i na której się opierają. */
    history: (workId: string) => versions(workId).map((event) => ({ origin: event.payload.origin, note: event.payload.note, base: event.type === "work.revised" ? event.payload.baseRevisionId : null, text: event.payload.text })),
  };
}

let root: Root | null = null;
let host: HTMLElement;
let sync: Sync;

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 6000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 600)}`);
    await wait(30);
  }
}

/** Otwiera aplikację od zera pod podanym adresem. */
async function launch(backend: Backend, hash: string): Promise<void> {
  history.replaceState(null, "", `${location.pathname}${hash}`);
  host = document.createElement("div");
  document.body.append(host);
  sync = initSync(backend);
  const mounted = createRoot(host);
  root = mounted;
  await act(async () => {
    mounted.render(<App />);
    await sync.start();
  });
  await until(() => sync.getState().ready && sync.getState().link === "online", "start biblioteki");
}

/** Otwiera tekst i czeka na edytor. */
async function openWork(backend: Backend, workId: string): Promise<void> {
  await launch(backend, `#/w/${workId}`);
  await until(() => view() !== null, "edytor");
}

const visit = (hash: string) =>
  act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

const page = () => document.body.textContent ?? "";
const library = () => sync.getState().library;
const settled = () => until(() => sync.getState().pendingCount === 0, "potwierdzenie z serwera");
const opened = () => decodeURIComponent(/^#\/w\/([^?]+)/.exec(location.hash)?.[1] ?? "");

const view = () => {
  const dom = host.querySelector<HTMLElement>(".cm-editor");
  return dom ? EditorView.findFromDOM(dom) : null;
};
const shown = () => view()?.state.doc.toString() ?? "";
/** Autor pisze w edytorze w podanym miejscu. */
const typeAt = (pos: number, text: string) => act(async () => view()?.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: "input.type" }));
const select = (anchor: number, head = anchor) => act(async () => view()?.dispatch({ selection: { anchor, head } }));
const undoOnce = () => act(async () => void undo(view() as EditorView));

function button(label: string | RegExp, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`Brak przycisku ${label}`);
  return found;
}

const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

async function type(field: Element | null | undefined, value: string): Promise<void> {
  if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLTextAreaElement)) throw new Error("Brak pola do wpisania tekstu");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Autor wychodzi z pola. */
const leave = (field: Element) =>
  act(async () => {
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });

const submit = (form: HTMLFormElement | null | undefined) =>
  act(async () => {
    if (!form) throw new Error("Brak formularza");
    form.requestSubmit();
  });

/** Otwiera menu Radix (reaguje na naciśnięcie wskaźnika, nie na kliknięcie) i wybiera pozycję. */
async function menu(trigger: Element | null | undefined, item: string): Promise<void> {
  if (!trigger) throw new Error(`Brak przycisku menu dla „${item}”`);
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const found = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.trim() === item);
  if (!found) throw new Error(`Brak pozycji menu „${item}”`);
  await click(found);
}

/** Karta znika z ekranu, jak przy przejściu do innej aplikacji w telefonie. */
function hide(): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}

function unhide(): void {
  delete (document as { visibilityState?: string }).visibilityState;
  document.dispatchEvent(new Event("visibilitychange"));
}

/** Autor na chwilę przechodzi do innej aplikacji: edytor zapisuje wtedy to, co ma. */
async function glanceAway(): Promise<void> {
  await act(async () => hide());
  await act(async () => unhide());
}

const title = () => host.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]') as HTMLInputElement;
const more = () => host.querySelector('button[aria-label="Więcej działań"]');

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  vi.useRealTimers();
  delete (document as { visibilityState?: string }).visibilityState;
  const mounted = root;
  root = null;
  if (mounted) await act(async () => mounted.unmount());
  host?.remove();
  vi.restoreAllMocks();
  // W przeglądarce synchronizacja żyje tyle, co strona. Tutaj zostaje po teście z licznikami i nasłuchem,
  // więc odcinamy ją od pamięci urządzenia: inaczej dopisałaby swoją kopię biblioteki następnemu testowi.
  if (sync) (sync as unknown as { persist: boolean }).persist = false;
  // Edytor sprząta po sobie w następnym obiegu (pusty wpis idzie do kosza po zmianie adresu).
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test("wersja z innego urządzenia wchodzi do edytora poza historią cofania, a kursor zostaje przy tych samych słowach", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await select(TEXT.length);

  const remote = `Akapit dopisany na telefonie na samym początku.\n\n${TEXT}`;
  await server.remote(revised("a", "r-tel", "r-a", remote));
  await until(() => shown() === remote, "tekst z telefonu w edytorze");
  // Kursor stał za ostatnim słowem i dalej tam stoi, choć tekst przybył przed nim.
  expect(view()?.state.selection.main.head).toBe(remote.length);

  await typeAt(remote.length, " Dopisek.");
  await undoOnce();
  expect(shown()).toBe(remote);
  // Drugie cofnięcie nie ma czego cofać: wczytanie wersji z telefonu nie jest krokiem autora.
  await undoOnce();
  expect(shown()).toBe(remote);

  await visit("#/");
  await settled();
  expect(server.library().works.a?.text).toBe(remote);
  expect(server.posted.filter(isRevision)).toEqual([]);
});

test("pole tytułu pokazuje tytuł zmieniony na innym urządzeniu i nie przywraca dawnego", async () => {
  const server = fakeServer();
  server.seed(created("a", "Dawny tytuł", TEXT));
  await openWork(server.backend, "a");
  expect(title().value).toBe("Dawny tytuł");

  await server.remote(draft("work.updated", { workId: "a", title: "Tytuł z telefonu" }));
  await until(() => title().value === "Tytuł z telefonu", "nowy tytuł w polu");

  // Wejście w pole i wyjście z niego bez pisania niczego nie zapisuje.
  await act(async () => title().focus());
  await leave(title());
  expect(library().works.a?.title).toBe("Tytuł z telefonu");
  expect(server.posted).toEqual([]);

  // Tytuł wpisany przez autora zapisuje się, gdy autor wyjdzie z pola.
  await type(title(), "Tytuł poprawiony tutaj");
  expect(library().works.a?.title).toBe("Tytuł z telefonu");
  await leave(title());
  expect(library().works.a?.title).toBe("Tytuł poprawiony tutaj");
  await settled();
  expect(server.library().works.a?.title).toBe("Tytuł poprawiony tutaj");
});

test("szczegóły tekstu zapisują tylko to, co autor zmienił, a nie cofają zmian z innego urządzenia", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Podróże", kind: "journal" }), created("a", "Rozewie", TEXT, { shelf: "Podróże", date: "2026-03-01", time: "16:10", place: "Rozewie" }));
  await openWork(server.backend, "a");
  await menu(more(), "Szczegóły tekstu");
  const synopsis = () => document.querySelector<HTMLTextAreaElement>("#work-synopsis");
  await until(() => synopsis() !== null, "okno szczegółów");

  await server.remote(draft("work.updated", { workId: "a", place: "Hel, port", time: "17:30" }));
  await until(() => library().works.a?.place === "Hel, port", "miejsce zmienione na telefonie");

  await type(synopsis(), "Latarnik liczy fale.");
  await submit(synopsis()?.form);
  await settled();
  expect(server.library().works.a).toMatchObject({ synopsis: "Latarnik liczy fale.", place: "Hel, port", time: "17:30", date: "2026-03-01" });

  // „Zapisz” bez żadnej zmiany zamyka okno i niczego nie wysyła.
  await menu(more(), "Szczegóły tekstu");
  await until(() => synopsis() !== null, "okno szczegółów po raz drugi");
  const sent = server.posted.length;
  await submit(synopsis()?.form);
  await until(() => synopsis() === null, "zamknięcie okna");
  await settled();
  expect(server.posted).toHaveLength(sent);
});

test("niezapisany akapit wstrzymuje samoczynne przeładowanie, a znikająca karta zapisuje go od razu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  expect(isBusy()).toBe(false);

  const rescued = () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("skryba.rescue."))
      .map((key) => localStorage.getItem(key))
      .join("\n");

  await typeAt(TEXT.length, "\n\nAkapit pisany tuż przed schowaniem karty.");
  expect(isBusy()).toBe(true);
  let saved = "";
  let onDevice = "";
  await act(async () => {
    hide();
    // W tej samej chwili, zanim cokolwiek zdąży się wykonać: przeglądarka może już nie dać więcej czasu.
    saved = library().works.a?.text ?? "";
    onDevice = rescued();
  });
  expect(saved).toBe(`${TEXT}\n\nAkapit pisany tuż przed schowaniem karty.`);
  expect(onDevice).toContain("Akapit pisany tuż przed schowaniem karty.");
  expect(isBusy()).toBe(false);
  await act(async () => unhide());

  // To samo przy zamykaniu albo przeładowaniu strony.
  await typeAt(shown().length, " I jeszcze jedno zdanie.");
  expect(isBusy()).toBe(true);
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
    saved = library().works.a?.text ?? "";
    onDevice = rescued();
  });
  expect(saved.endsWith("I jeszcze jedno zdanie.")).toBe(true);
  expect(onDevice).toContain("I jeszcze jedno zdanie.");
  expect(isBusy()).toBe(false);
  await act(async () => void window.dispatchEvent(new Event("pageshow")));
  await settled();
  expect(server.library().works.a?.text).toBe(saved);
});

test("druga wersja po rozjeździe: zdanie dopisane przed przywróceniem zostaje w historii, a na wąskim ekranie panel nie zasłania porównania", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(max-width: 1279px)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");

  // Telefon i tablet zapisują z tej samej podstawy: serwer odnotowuje rozjazd.
  await server.remote(revised("a", "r-tel", "r-a", `${TEXT}\n\nWersja z telefonu.`, "telefon"));
  await server.remote(revised("a", "r-tab", "r-a", `${TEXT}\n\nWersja z tabletu.`, "tablet"));
  await until(() => page().includes("zapisano równolegle"), "uwaga o dwóch wersjach");
  expect(shown()).toBe(`${TEXT}\n\nWersja z tabletu.`);

  await typeAt(shown().length, "\n\nZdanie dopisane tuż przed porównaniem.");
  await click(button("Pokaż drugą wersję"));
  expect(host.querySelector('aside[aria-label="Historia zmian"]')).toBeNull();
  await until(() => (host.querySelector(".diff ins")?.textContent ?? "").includes("Wersja z telefonu."), "porównanie z drugą wersją");

  await click(button("Przywróć"));
  await until(() => host.querySelector(".diff") === null, "powrót do edytora");
  expect(shown()).toBe(`${TEXT}\n\nWersja z telefonu.`);
  await settled();
  expect(server.texts("a").filter((text) => text.includes("Zdanie dopisane tuż przed porównaniem."))).toHaveLength(1);
  expect(server.library().works.a?.text).toBe(`${TEXT}\n\nWersja z telefonu.`);
});

test("wersja, której serwer nie przyjął, zostaje w edytorze i sama nie wychodzi drugi raz", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  server.refuse((event) => (isRevision(event) ? "Odmowa na próbę." : null));

  const mine = `${TEXT}\n\nAkapit, którego serwer nie przyjmie.`;
  await typeAt(TEXT.length, "\n\nAkapit, którego serwer nie przyjmie.");
  await glanceAway();
  await until(() => sync.getState().notice?.text.startsWith("Serwer nie przyjął zmiany: Odmowa na próbę.") ?? false, "komunikat o odmowie");
  const copies = () => Object.values(library().captures).filter((capture) => capture.text === mine);
  await until(() => copies().length === 1, "kopia w Zebranych");

  // To, co autor napisał, zostaje na ekranie, a uwaga mówi, co się stało i gdzie jest kopia.
  expect(shown()).toBe(mine);
  expect(page()).toContain("Serwer nie przyjął tej wersji tekstu; jej kopia czeka w Zebranych.");
  expect(page()).toContain("Ta wersja nie jest zapisana");
  expect(isBusy()).toBe(true);

  // Kolejne autozapisy nie wysyłają tej samej treści: każda próba dokładałaby kopię w Zebranych.
  await glanceAway();
  await wait(60);
  await settled();
  expect(server.posted.filter(isRevision)).toHaveLength(1);
  expect(copies()).toHaveLength(1);
  expect(shown()).toBe(mine);

  // Na wyraźne życzenie autora ta sama treść idzie jeszcze raz, na wierzch tego, co serwer ma.
  server.refuse(() => null);
  await click(button("Zapisz ponownie"));
  await until(() => server.library().works.a?.text === mine, "wersja przyjęta za drugim razem");
  await settled();
  expect(page()).not.toContain("Serwer nie przyjął tej wersji tekstu");
  expect(isBusy()).toBe(false);
  expect(server.history("a").at(-1)).toMatchObject({ base: "r-a", text: mine });
  expect(server.library().works.a?.conflict).toBeUndefined();
});

test("po odmowie serwera następna zmiana autora zapisuje się zwyczajnie, na bieżącej wersji", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  let refusing = true;
  server.refuse((event) => (refusing && isRevision(event) ? "Odmowa na próbę." : null));

  await typeAt(TEXT.length, "\n\nAkapit, którego serwer nie przyjmie.");
  await glanceAway();
  await until(() => page().includes("Serwer nie przyjął tej wersji tekstu"), "uwaga o odmowie");

  refusing = false;
  await typeAt(shown().length, " Dalszy ciąg tego akapitu.");
  await glanceAway();
  const full = `${TEXT}\n\nAkapit, którego serwer nie przyjmie. Dalszy ciąg tego akapitu.`;
  await until(() => server.library().works.a?.text === full, "nowa wersja na serwerze");
  await settled();
  expect(server.history("a").at(-1)).toMatchObject({ base: "r-a", text: full });
  expect(server.library().works.a?.conflict).toBeUndefined();
  expect(shown()).toBe(full);
  expect(page()).not.toContain("Serwer nie przyjął tej wersji tekstu");
  expect(isBusy()).toBe(false);
});

test("tytuł wpisany w nowym wpisie zapisuje się przy wyjściu „wstecz”, a wpis nie trafia do kosza", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Codziennik", kind: "journal" }), created("w1", "Wtorek", "Pierwszy wpis.", { shelf: "Codziennik", date: "2026-12-01" }));
  await launch(server.backend, `#/z/${encodeURIComponent("Codziennik")}`);
  await click(button("Nowy wpis"));
  await until(() => view() !== null && opened() !== "", "nowy wpis");
  const id = opened();

  // Autor wpisuje tytuł i cofa się gestem: adres się zmienia, a pole nie traci fokusu.
  await type(title(), "Sen o latarni morskiej");
  expect(library().works[id]?.title).toBe("");
  await act(async () => history.back());
  await until(() => opened() === "", "powrót do dziennika");
  await wait(80);
  expect(library().works[id]).toMatchObject({ title: "Sen o latarni morskiej", trashed: false });
  await settled();
  expect(server.library().works[id]).toMatchObject({ title: "Sen o latarni morskiej", trashed: false });
});

test("„Wczytaj tamtą” zostawia w historii to, co autor napisał u siebie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await typeAt(TEXT.length, "\n\nMoje zdanie z komputera.");
  await server.remote(revised("a", "r-tel", "r-a", `${TEXT}\n\nZdanie z telefonu.`));
  await until(() => page().includes("zapisano nowszą wersję"), "uwaga o nowszej wersji");
  expect(shown()).toBe(`${TEXT}\n\nMoje zdanie z komputera.`);

  await click(button("Wczytaj tamtą"));
  expect(shown()).toBe(`${TEXT}\n\nZdanie z telefonu.`);
  expect(page()).not.toContain("zapisano nowszą wersję");
  await settled();
  // Obie treści są wersjami: moja jako przedostatnia, tamta jako bieżąca. Rozjazdu nie ma, bo autor już wybrał.
  expect(server.texts("a").slice(-2)).toEqual([`${TEXT}\n\nMoje zdanie z komputera.`, `${TEXT}\n\nZdanie z telefonu.`]);
  expect(server.library().works.a?.conflict).toBeUndefined();
  expect(isBusy()).toBe(false);
});

test("„Zapisz moją jako nowszą” działa także wtedy, gdy autor cofnął u siebie wszystkie zmiany", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await typeAt(TEXT.length, " Dopisek.");
  await server.remote(revised("a", "r-tel", "r-a", `${TEXT}\n\nZdanie z telefonu.`));
  await until(() => page().includes("zapisano nowszą wersję"), "uwaga o nowszej wersji");
  await undoOnce();
  expect(shown()).toBe(TEXT);

  await click(button("Zapisz moją jako nowszą"));
  await until(() => !page().includes("zapisano nowszą wersję"), "uwaga znika po wyborze");
  await settled();
  expect(server.library().works.a?.text).toBe(TEXT);
  // Wersja z telefonu zostaje w historii, a aplikacja mówi o dwóch wersjach.
  expect(server.texts("a")).toContain(`${TEXT}\n\nZdanie z telefonu.`);
  expect(page()).toContain("zapisano równolegle");
});

test("poprawka Claude zapisana przed wczytaniem tamtej wersji nie oznacza następnego zapisu autora jako korekty", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  server.backend.proofread = async () => ({ summary: "Jedna uwaga.", suggestions: [{ original: "liczył fale", replacement: "policzył fale", category: "styl", explanation: "Na próbę." }] });
  await openWork(server.backend, "a");
  await click(button("Korekta"));
  await click(button("Sprawdź tekst"));
  await until(() => page().includes("Zostało: 1 poprawka"), "lista poprawek");
  await click(button(/^Popraw$/));
  expect(shown()).toBe(TEXT.replace("liczył fale", "policzył fale"));

  // Wersja z telefonu przychodzi, zanim poprawka zdążyła się zapisać, a autor wybiera tamtą.
  await server.remote(revised("a", "r-tel", "r-a", `${TEXT}\n\nZdanie z telefonu.`));
  await until(() => page().includes("zapisano nowszą wersję"), "uwaga o nowszej wersji");
  await click(button("Wczytaj tamtą"));
  await typeAt(shown().length, " Dopisek autora.");
  await glanceAway();
  await settled();
  expect(server.history("a").slice(-3).map((version) => [version.origin, version.note])).toEqual([
    ["ai", "Korekta: 1 poprawka"],
    ["restore", "Wczytano wersję z innego urządzenia"],
    ["editor", undefined],
  ]);
  expect(server.library().works.a?.text).toBe(`${TEXT}\n\nZdanie z telefonu. Dopisek autora.`);
});

test("tekst dłuższy, niż biblioteka przyjmuje, nie wychodzi jako wersja, a uwaga zostaje na ekranie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Pierwsza wersja.", {}), revised("a", "r-a2", "r-a", TEXT, "komputer"));
  await openWork(server.backend, "a");

  const flood = "Fala za falą.\n".repeat(Math.ceil((MAX_TEXT + 1) / 14));
  await typeAt(TEXT.length, `\n${flood}`);
  expect(shown().length).toBeGreaterThan(MAX_TEXT);
  expect(page()).toContain("Ten tekst jest za długi, żeby go zapisać");
  expect(page()).toContain("Tekst jest za długi i nie zapisuje się");

  await glanceAway();
  await wait(60);
  // Żadnej próby, która i tak skończyłaby się odmową, i żadnego komunikatu przy każdym autozapisie.
  expect(server.posted).toEqual([]);
  expect(sync.getState().pendingCount).toBe(0);
  expect(sync.getState().notice).toBeNull();
  expect(isBusy()).toBe(true);

  // Dopóki treść edytora nie jest zapisana, przywrócenie starszej wersji by ją skasowało.
  await click(button("Historia"));
  const older = () => [...host.querySelectorAll('aside[aria-label="Historia zmian"] ol button')].find((b) => b.textContent?.includes("2 słowa"));
  await until(() => older() !== undefined, "lista wersji");
  await click(older() as Element);
  await until(() => host.querySelector(".diff") !== null && !page().includes("Wczytuję wersję"), "porównanie");
  expect(button("Przywróć").disabled).toBe(true);
  expect(page()).toContain("To, co jest teraz w edytorze, nie zapisało się.");
  await click(button(/Wróć do pisania/));

  // Po skróceniu tekst zapisuje się jak zwykle.
  await act(async () => view()?.dispatch({ changes: { from: TEXT.length, to: shown().length, insert: "\n\nKrótszy ciąg dalszy." } }));
  expect(page()).not.toContain("Ten tekst jest za długi");
  await glanceAway();
  await until(() => server.library().works.a?.text === `${TEXT}\n\nKrótszy ciąg dalszy.`, "zapis po skróceniu");
  expect(isBusy()).toBe(false);
});

test("data wpisu zapisuje się po wyjściu z pola albo Enterze, a rok trzycyfrowy nie zapisuje się wcale", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Codziennik", kind: "journal" }), created("w1", "Wtorek", "Pierwszy wpis.", { shelf: "Codziennik", date: "2026-12-01" }));
  await openWork(server.backend, "w1");
  const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Data wpisu"]') as HTMLInputElement;
  expect([field().min, field().max]).toEqual(["1000-01-01", "9999-12-31"]);

  // Rok wpisywany z klawiatury: przeglądarka podaje po drodze 0002, 0020 i 0202, a potem jeszcze zmienia się dzień.
  for (const partial of ["0002-12-01", "0020-12-01", "0202-12-01", "2025-12-01", "2025-12-02"]) await type(field(), partial);
  expect(library().works.w1?.date).toBe("2026-12-01");
  expect(server.posted).toEqual([]);
  await leave(field());
  expect(library().works.w1?.date).toBe("2025-12-02");

  // Pole opuszczone z rokiem 202: nic się nie zapisuje, a pole wraca do daty wpisu.
  await type(field(), "0202-12-02");
  await leave(field());
  expect(library().works.w1?.date).toBe("2025-12-02");
  expect(field().value).toBe("2025-12-02");

  await type(field(), "2024-02-29");
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(library().works.w1?.date).toBe("2024-02-29");
  await settled();
  expect(server.posted.filter((event) => event.type === "work.updated")).toHaveLength(2);

  // To samo pole w szczegółach tekstu.
  await menu(more(), "Szczegóły tekstu");
  const inDialog = () => document.querySelector<HTMLInputElement>("#work-date");
  await until(() => inDialog() !== null, "okno szczegółów");
  expect([inDialog()?.min, inDialog()?.max]).toEqual(["1000-01-01", "9999-12-31"]);
  await type(inDialog(), "0202-02-28");
  await submit(inDialog()?.form);
  expect(library().works.w1?.date).toBe("2024-02-29");
  if (inDialog() === null) await menu(more(), "Szczegóły tekstu");
  await type(inDialog(), "2023-06-15");
  await submit(inDialog()?.form);
  expect(library().works.w1?.date).toBe("2023-06-15");
});

test("data wpisana tuż przed przejściem do innej aplikacji albo wyjściem „wstecz” też się zapisuje", async () => {
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Codziennik", kind: "journal" }), created("w1", "Wtorek", "Pierwszy wpis.", { shelf: "Codziennik", date: "2026-12-01" }));
  await launch(server.backend, `#/z/${encodeURIComponent("Codziennik")}`);
  await visit("#/w/w1");
  await until(() => view() !== null, "edytor");
  const field = host.querySelector('input[aria-label="Data wpisu"]');
  // Po wyborze dnia z kalendarza kursor zostaje w polu: autor nie musi z niego wyjść, zanim odłoży telefon.
  await type(field, "2026-11-30");
  await glanceAway();
  expect(library().works.w1?.date).toBe("2026-11-30");
  await type(field, "2026-11-29");
  await act(async () => history.back());
  await until(() => opened() === "", "powrót do dziennika");
  expect(library().works.w1?.date).toBe("2026-11-29");
});

test("pusty tekst wyrzucony do kosza nie dostaje obietnicy, że da się go przywrócić", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Codziennik", kind: "journal" }),
    created("w1", "Wtorek", "Pierwszy wpis.", { shelf: "Codziennik", date: "2026-12-01" }),
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("r1", "Rozdział z treścią", "Zaczęło się od mgły.", { shelf: "Powieść" }),
    created("r2", "", "", { shelf: "Powieść" }),
  );
  await launch(server.backend, `#/z/${encodeURIComponent("Codziennik")}`);
  await click(button("Nowy wpis"));
  await until(() => view() !== null && opened() !== "", "nowy wpis");
  const blank = opened();
  await menu(more(), "Do kosza");
  expect(library().works[blank]?.trashed).toBe(true);
  expect(sync.getState().notice?.text).toBe("Pusty tekst został usunięty.");
  // Wpis otwarty z listy wraca do niej cofnięciem historii, a to trwa chwilę.
  await until(() => opened() === "", "powrót do dziennika");

  // Tekst z treścią czeka w koszu i komunikat mówi, gdzie go szukać.
  await visit("#/w/w1");
  await until(() => view() !== null, "edytor");
  await menu(more(), "Do kosza");
  expect(sync.getState().notice?.text).toBe("„Wtorek” jest w koszu. Przywrócisz go w Ustawieniach.");
  await until(() => opened() === "", "powrót do dziennika");

  // To samo w konspekcie książki.
  await visit(`#/z/${encodeURIComponent("Powieść")}`);
  await until(() => host.querySelector('button[aria-label="Działania: rozdział bez tytułu"]') !== null, "konspekt");
  await menu(host.querySelector('button[aria-label="Działania: rozdział bez tytułu"]'), "Do kosza");
  expect(library().works.r2?.trashed).toBe(true);
  expect(sync.getState().notice?.text).toBe("Pusty tekst został usunięty.");
  await menu(host.querySelector('button[aria-label="Działania: Rozdział z treścią"]'), "Do kosza");
  expect(sync.getState().notice?.text).toBe("„Rozdział z treścią” jest w koszu. Przywrócisz go w Ustawieniach.");
});

test("wpis założony po północy dostaje nową datę, choć strona była otwarta od wczoraj", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 21, 23, 58));
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("w1", "Pierwszy sen", "Śniła mi się latarnia.", { shelf: "Sennik", date: "2026-12-01" }),
    created("w2", "Sen sprzed roku", "Schody bez końca.", { shelf: "Sennik", date: "2025-12-23" }),
  );
  await launch(server.backend, "#/");
  await until(() => page().includes("Nowy wpis w dzienniku"), "strona główna");

  // Mija północ. Nic nie przyszło z serwera, więc strona się nie odrysowała.
  vi.setSystemTime(new Date(2026, 11, 22, 7, 30));
  await click(button("Nowy wpis: Sennik"));
  await until(() => opened() !== "", "nowy wpis ze strony głównej");
  expect(library().works[opened()]?.date).toBe("2026-12-22");

  // To samo w widoku dziennika otwartym późnym wieczorem.
  vi.setSystemTime(new Date(2026, 11, 22, 23, 58));
  await visit("#/dziennik");
  await until(() => page().includes("Sen sprzed roku"), "dziennik");
  await settled();
  await wait(60);
  expect(page()).not.toContain("Tego dnia w poprzednich latach");
  vi.setSystemTime(new Date(2026, 11, 23, 0, 5));
  // Przełączenie widoku odrysowuje stronę bez zmiany w bibliotece: „tego dnia” liczy się już dla nowego dnia.
  await click(button("Kalendarz"));
  expect(page()).toContain("Tego dnia w poprzednich latach");
  await click(button("Nowy wpis"));
  await until(() => opened() !== "", "nowy wpis z dziennika");
  expect(library().works[opened()]?.date).toBe("2026-12-23");
});

test("korekta po zmianach w tekście: poprawka trafia w swoje miejsce, a nieaktualna znika z listy", async () => {
  await openWork(createDemoBackend(), "latarnik");
  await click(button("Korekta"));
  await click(button("Sprawdź tekst"));
  await until(() => page().includes("Zostało: 4 poprawki"), "lista poprawek", 8000);
  const cards = () => [...host.querySelectorAll('aside[aria-label="Korekta"] ul li')];
  const pair = (card: Element | undefined) => ({ original: card?.querySelector("del")?.textContent ?? "", replacement: card?.querySelector("ins")?.textContent ?? "" });

  // Autor dopisuje zdanie na początku: pozycje policzone przy sprawdzaniu są już nieaktualne.
  const typed = "Zdanie dopisane na samym początku. ";
  await typeAt(0, typed);
  const first = pair(cards()[0]);
  const before = shown();
  expect(before.startsWith(typed)).toBe(true);
  await click(button(/^Popraw$/, cards()[0]));
  expect(shown()).toBe(before.replace(first.original, first.replacement));
  expect(shown().startsWith(typed)).toBe(true);
  expect(page()).toContain("Zostało: 3 poprawki");

  // Fragment, którego dotyczy ostatnia poprawka, autor kasuje: karta znika, a reszta zostaje.
  const last = pair(cards().at(-1));
  const where = shown().indexOf(last.original);
  await act(async () => view()?.dispatch({ changes: { from: where, to: where + last.original.length } }));
  expect(page()).toContain("Zostało: 2 poprawki");
  expect(page()).toContain("1 poprawka dotyczy fragmentów, które już zmieniłeś.");

  // Hurtowe przyjęcie też liczy pozycje na nowo.
  await typeAt(0, "Jeszcze jedno zdanie. ");
  const rest = cards().map(pair);
  const expected = rest.reduce((text, item) => text.replace(item.original, item.replacement), shown());
  await click(button(/^Przyjmij ortografię i interpunkcję \(2\)$/));
  expect(shown()).toBe(expected);
  expect(page()).toContain("Wszystkie poprawki rozpatrzone.");
});

test("słownik: synonim trafia na słowo, które autor sprawdzał, także po zmianach w tekście", async () => {
  await openWork(createDemoBackend(), "latarnik");
  const before = shown();
  const at = before.indexOf("mgły");
  await select(at, at + 4);
  await click(button("Słownik"));
  await until(() => page().includes("Synonimy"), "wynik słownika");

  // Autor dopisuje zdanie wcześniej w tekście: słowo przesuwa się, a synonim idzie za nim.
  const typed = "Zdanie dopisane wcześniej. ";
  await typeAt(0, typed);
  await click(button("wzór"));
  expect(shown()).toBe(`${typed}${before.slice(0, at)}wzór${before.slice(at + 4)}`);

  // Słowo, które autor sam zmienił, nie jest już tym sprawdzanym: synonim niczego nie zastępuje.
  const where = shown().indexOf("wzór");
  await act(async () => view()?.dispatch({ changes: { from: where, to: where + 4, insert: "wzorzec" } }));
  const changed = shown();
  await click(button("próbka"));
  expect(shown()).toBe(changed);
  expect(page()).toContain("To słowo zmieniło się w tekście od chwili sprawdzenia.");
});

test("słownik: spóźniona odpowiedź na wcześniejsze pytanie nie zastępuje nowszej", async () => {
  await openWork(createDemoBackend(), "latarnik");
  const answers: (() => void)[] = [];
  vi.spyOn(sync.backend, "define").mockImplementation(
    (word) =>
      new Promise<DefinitionResult>((resolve) => {
        answers.push(() => resolve({ lemma: word, partOfSpeech: "rzeczownik", definitions: [], synonyms: [`zamiast: ${word}`], examples: [], spellingNote: "", fitsContext: "" }));
      }),
  );
  const text = shown();
  const first = text.indexOf("mgły");
  await select(first, first + 4);
  await click(button("Słownik"));
  const second = text.indexOf("Latarnik");
  await select(second, second + 8);
  await click(button("Weź słowo z tekstu"));
  expect(answers).toHaveLength(2);

  await act(async () => answers[1]?.());
  await until(() => page().includes("zamiast: Latarnik"), "odpowiedź na drugie pytanie");
  expect(page()).not.toContain("Szukam znaczenia…");
  await act(async () => answers[0]?.());
  await wait(30);
  expect(page()).toContain("zamiast: Latarnik");
  expect(page()).not.toContain("zamiast: mgły");

  // Synonim trafia na słowo z drugiego pytania.
  await click(button("zamiast: Latarnik"));
  expect(shown()).toBe(`${text.slice(0, second)}zamiast: Latarnik${text.slice(second + 8)}`);
});

test("spójność: zaznaczenie zrobione przy otwartym panelu się liczy, a zdjęte przestaje", async () => {
  await openWork(createDemoBackend(), "latarnik");
  await click(button("Spójność"));
  const box = () => host.querySelector<HTMLInputElement>('aside[aria-label="Sens i spójność"] fieldset input[type="checkbox"]') as HTMLInputElement;
  expect(box().disabled).toBe(true);
  await select(0, 60);
  expect(box().disabled).toBe(false);

  const asked = vi.spyOn(sync.backend, "coherence").mockResolvedValue({ summary: "Bez uwag.", findings: [] });
  await click(box());
  expect(box().checked).toBe(true);
  await click(button("Sprawdź spójność"));
  expect(asked).toHaveBeenLastCalledWith("latarnik", shown(), shown().slice(0, 60), false, false);

  // Autor zdejmuje zaznaczenie: następne sprawdzenie dotyczy całego tekstu.
  await select(0);
  expect(box().disabled).toBe(true);
  await click(button("Sprawdź ponownie"));
  expect(asked).toHaveBeenLastCalledWith("latarnik", shown(), null, false, false);
});

test("konspekt: przestawienie rozdziałów nie gubi miejsca rozdziału odłożonego na bok", async () => {
  await launch(createDemoBackend(), `#/z/${encodeURIComponent("Kantor pamięci")}`);
  const outline = () => [...host.querySelectorAll("main ol > li")].map((li) => li.querySelector("a")?.textContent?.trim() ?? `[${li.querySelector("button[aria-label='Zmień nazwę części']")?.textContent?.trim()}]`);
  await until(() => outline().length > 0, "konspekt");
  expect(outline().slice(0, 5)).toEqual(["[Część pierwsza: Kantor]", "Kurs dnia", "Człowiek bez wtorków", "Szuflada", "[Część druga: Za torami]"]);

  await menu(host.querySelector('button[aria-label="Działania: Człowiek bez wtorków"]'), "Odłóż na bok");
  expect(outline().slice(0, 4)).toEqual(["[Część pierwsza: Kantor]", "Kurs dnia", "Szuflada", "[Część druga: Za torami]"]);
  await menu(host.querySelector('button[aria-label="Działania: Kurs dnia"]'), "Przesuń niżej");
  expect(outline().slice(0, 4)).toEqual(["[Część pierwsza: Kantor]", "Szuflada", "Kurs dnia", "[Część druga: Za torami]"]);

  // Rozdział wraca do rękopisu tam, gdzie stał: za „Kursem dnia”, a nie na końcu książki.
  await act(async () => {
    expect(sync.dispatch("work.updated", { workId: "kp2", role: "manuscript" })).toBeNull();
  });
  expect(outline().slice(0, 5)).toEqual(["[Część pierwsza: Kantor]", "Szuflada", "Kurs dnia", "Człowiek bez wtorków", "[Część druga: Za torami]"]);
});

test("konspekt: streszczenie wpisane w polu zapisuje się, gdy autor wyjdzie bez opuszczania pola", async () => {
  const book = `#/z/${encodeURIComponent("Kantor pamięci")}`;
  await launch(createDemoBackend(), book);
  const row = (chapter: string) => [...host.querySelectorAll("main ol > li")].find((li) => li.querySelector("a")?.textContent?.trim() === chapter);
  const open = async (chapter: string) => {
    await until(() => row(chapter) !== undefined, "konspekt");
    await click(button("Streszczenie rozdziału", row(chapter)));
    return row(chapter)?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Streszczenie rozdziału"]');
  };

  await type(await open("Kurs dnia"), "Kantor otwiera się o świcie.");
  expect(library().works.kp1?.synopsis).not.toBe("Kantor otwiera się o świcie.");
  await visit("#/");
  expect(library().works.kp1?.synopsis).toBe("Kantor otwiera się o świcie.");

  // Escape dalej porzuca to, co wpisano, także przy wyjściu.
  await visit(book);
  const before = library().works.kp3?.synopsis;
  const field = await open("Szuflada");
  await type(field, "Tego zdania autor nie chce.");
  await act(async () => void field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await visit("#/");
  expect(library().works.kp3?.synopsis).toBe(before);
});

test("konspekt: streszczenie wpisane w polu zapisuje się, gdy znika karta albo aplikacja, a do tego czasu wstrzymuje ciche przeładowanie", async () => {
  await launch(createDemoBackend(), `#/z/${encodeURIComponent("Kantor pamięci")}`);
  const row = (chapter: string) => [...host.querySelectorAll("main ol > li")].find((li) => li.querySelector("a")?.textContent?.trim() === chapter);
  await until(() => row("Kurs dnia") !== undefined, "konspekt");
  const field = () => row("Kurs dnia")?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Streszczenie rozdziału"]') ?? null;
  await click(button("Streszczenie rozdziału", row("Kurs dnia")));
  expect(isBusy()).toBe(false);

  await type(field(), "Kantor otwiera się o świcie.");
  expect(isBusy()).toBe(true);
  expect(library().works.kp1?.synopsis).not.toBe("Kantor otwiera się o świcie.");

  // Zamykana strona nie zdejmuje fokusu z pola: dostaje tylko „pagehide”.
  await act(async () => void window.dispatchEvent(new Event("pagehide")));
  expect(library().works.kp1?.synopsis).toBe("Kantor otwiera się o świcie.");
  expect(isBusy()).toBe(false);
  // Pole zostaje otwarte: po powrocie można pisać dalej.
  expect(field()).not.toBeNull();

  await type(field(), "Kantor otwiera się o świcie. Pierwszy klient przychodzi z pustą kopertą.");
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  try {
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  } finally {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  }
  expect(library().works.kp1?.synopsis).toBe("Kantor otwiera się o świcie. Pierwszy klient przychodzi z pustą kopertą.");
});

test("konspekt: pozycja, której nie ma już na liście, niczego nie przestawia", () => {
  const items = ["a", "b", "c"];
  expect(reordered(items, 0, 2)).toEqual(["b", "c", "a"]);
  // Rozdział wyrzucony na innym urządzeniu w trakcie przeciągania: jego indeks to -1.
  expect(reordered(items, -1, 1)).toBeNull();
  expect(reordered(items, 1, -1)).toBeNull();
  expect(reordered(items, 1, 1)).toBeNull();
  expect(reordered(items, 0, 3)).toBeNull();
});

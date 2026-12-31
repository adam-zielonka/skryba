import { EditorView } from "@codemirror/view";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { type AnyDraftEvent, type Exchange, type Library, type RevisionMeta, type ServerMessage, type StoredEvent, apply, countWords, emptyLibrary, joinTranscript, validate } from "@skryba/core";
import { App } from "../src/App.tsx";
import type { Backend, LinkStatus } from "../src/backend/types.ts";
import { startHere } from "../src/lib/router.ts";
import { type Sync, initSync } from "../src/sync.ts";

/**
 * Wspólne narzędzia testów, które prowadzą całą aplikację: serwer na niby, uruchomienie pod adresem
 * i działania autora. Plik testu sam podmienia `idb-keyval` (`vi.mock` działa tylko w pliku testu).
 */

let counter = 0;
export const draft = (type: string, payload: object, device = "komputer", at = new Date().toISOString()): AnyDraftEvent => ({ id: `h-${++counter}`, at, device, type, payload }) as AnyDraftEvent;

export const created = (workId: string, title: string, text: string, extra: object = {}, at = "2026-03-01T10:00:00.000Z") =>
  draft("work.created", { workId, revisionId: `r-${workId}`, title, shelf: "Opowiadania", date: null, text, origin: "editor", ...extra }, "komputer", at);

/**
 * Serwer na niby, który zachowuje się jak prawdziwy: sprawdza zmiany i rozsyła przyjęte kanałem na żywo.
 * `hold` wstrzymuje odpowiedzi na wysyłkę, a `link` zmienia stan połączenia, jak przy utracie sieci.
 */
export function fakeServer(options: { /** Serwer ma Claude: czyta kartki. */ claude?: boolean; /** Serwer umie przepisywać nagrania: aplikacja pokazuje wtedy dyktowanie do tekstu. */ transcription?: boolean } = {}) {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  const posted: AnyDraftEvent[] = [];
  /** Zapiski, których przepisanie zlecono, w kolejności zleceń. */
  const processed: string[] = [];
  let onMessage: ((message: ServerMessage) => void) | null = null;
  let onStatus: ((status: LinkStatus) => void) | null = null;
  let gate: Promise<void> | null = null;
  let open: (() => void) | null = null;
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
      const reason = validate(library, event, fromClient);
      if (reason) {
        rejected.push({ id: event.id, reason });
        continue;
      }
      store(event);
      accepted.push(event.id);
    }
    return { accepted, rejected, seq: log.length };
  };
  const versions = (workId: string) => log.filter((event) => (event.type === "work.created" || event.type === "work.revised") && event.payload.workId === workId) as Extract<StoredEvent, { type: "work.created" | "work.revised" }>[];
  const backend = {
    demo: false,
    info: async () => {
      // Serwer, o którego możliwościach test nic nie mówi, nie odpowiada na pytanie o nie (jak przy starcie bez sieci).
      if (options.claude === undefined && options.transcription === undefined) throw new Error("bez informacji");
      return {
        user: "próba",
        ai: { available: options.claude === true, model: options.claude ? "próbny" : "" },
        transcription: { available: options.transcription === true, engine: options.transcription ? "próba" : "" },
      };
    },
    // Załącznik zapisku: serwer przyjmuje go i oddaje jego opis, zanim przyjdzie samo zdarzenie.
    uploadBlob: async (blob: Blob, name: string) => {
      const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      return { sha: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""), mime: blob.type, size: blob.size, name };
    },
    snapshot: async () => ({ library, seq: log.length }),
    postEvents: async (events: AnyDraftEvent[]) => {
      posted.push(...events);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (gate) await gate;
      return receive(events, true);
    },
    connect: (_after: () => number, message: (message: ServerMessage) => void, status: (status: LinkStatus) => void) => {
      queueMicrotask(() => {
        onMessage = message;
        onStatus = status;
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
    blobUrl: (sha: string) => `/api/blobs/${sha}`,
    // Jak serwer: zlecenie od razu oznacza zapisek jako przepisywany; wynik podaje test (`transcribe`).
    processCapture: async (captureId: string) => {
      processed.push(captureId);
      receive([draft("capture.processing", { captureId }, "serwer")], false);
    },
  } as unknown as Backend;
  return {
    backend,
    posted,
    processed,
    log,
    library: () => library,
    /** Stan sprzed uruchomienia aplikacji. */
    seed: (...events: AnyDraftEvent[]) => {
      const result = receive(events, false);
      if (result.rejected.length > 0) throw new Error(`Zły stan początkowy: ${result.rejected[0]?.reason}`);
    },
    /** Zmiana z innego urządzenia. */
    remote: (event: AnyDraftEvent) => act(async () => void receive([event], false)),
    /** Serwer skończył przepisywać: wynik staje pod tym, co zapisek ma w tej chwili, jak w `CaptureProcessor`. */
    transcribe: (captureId: string, text: string, engine = "Claude (próba)") =>
      act(async () => void receive([draft("capture.transcribed", { captureId, text: joinTranscript(library.captures[captureId]?.text ?? "", text), engine }, "serwer")], false)),
    /** Wersje tekstu, od najstarszej. */
    history: (workId: string) => versions(workId).map((event) => ({ origin: event.payload.origin, note: event.payload.note, base: event.type === "work.revised" ? event.payload.baseRevisionId : null, text: event.payload.text })),
    /** Od tej chwili serwer nie odpowiada na wysyłkę, dopóki test go nie puści. */
    hold: () => {
      gate = new Promise((resolve) => {
        open = resolve;
      });
    },
    release: () => {
      open?.();
      gate = null;
      open = null;
    },
    /** Połączenie znika albo wraca. */
    link: (status: LinkStatus) => act(async () => onStatus?.(status)),
  };
}

export type FakeServer = ReturnType<typeof fakeServer>;

/** Pytanie o tekst, które doszło do Claude na niby. */
export interface AskCall {
  text: string;
  question: string;
  history: Exchange[];
  /** Odpowiedź Claude; `earlier: null` udaje serwer sprzed dopytań, który tego pola nie zwraca. */
  reply(answer: string | Error, earlier?: number | null): Promise<void>;
}

/** Claude na niby dla pytań o tekst: każde pytanie czeka, aż test na nie odpowie. */
export function fakeClaude(server: FakeServer): AskCall[] {
  const calls: AskCall[] = [];
  server.backend.ask = (_workId, text, question, history = []) =>
    new Promise((resolve, reject) => {
      calls.push({
        text,
        question,
        history,
        reply: (answer, earlier) =>
          act(async () => {
            if (answer instanceof Error) reject(answer);
            else resolve({ answer, ...(earlier === null ? {} : { earlier: earlier ?? history.length }) });
          }),
      });
    });
  return calls;
}

let root: Root | null = null;
export let host: HTMLElement;
export let sync: Sync;

export const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

export async function until(check: () => boolean, what: string, timeout = 8000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 800)}`);
    await wait(30);
  }
}

/** Otwiera aplikację od zera pod podanym adresem. */
export async function launch(backend: Backend, hash: string): Promise<void> {
  history.replaceState(null, "", `${location.pathname}${hash}`);
  // Jak przy prawdziwym starcie (`main.tsx`): wpis, od którego aplikacja zaczyna, nie ma pod sobą jej widoku.
  startHere();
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

/** Sprzątanie po teście: aplikacja znika, a synchronizacja przestaje pisać do pamięci urządzenia. */
export async function shutdown(): Promise<void> {
  const mounted = root;
  root = null;
  if (mounted) await act(async () => mounted.unmount());
  host?.remove();
  if (sync) (sync as unknown as { persist: boolean }).persist = false;
  await new Promise((resolve) => setTimeout(resolve, 0));
}

export const visit = (hash: string) =>
  act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

export const page = () => document.body.textContent ?? "";
export const settled = () => until(() => sync.getState().pendingCount === 0, "potwierdzenie z serwera");

export const view = () => {
  const dom = host.querySelector<HTMLElement>(".cm-editor");
  return dom ? EditorView.findFromDOM(dom) : null;
};
export const shown = () => view()?.state.doc.toString() ?? "";

/** Otwiera tekst i czeka na edytor. */
export async function openWork(backend: Backend, workId: string): Promise<void> {
  await launch(backend, `#/w/${workId}`);
  await until(() => view() !== null, "edytor");
}

export function button(label: string | RegExp, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`Brak przycisku ${label}\n${document.body.textContent?.slice(0, 600)}`);
  return found;
}

/** Nazwa pozycji menu albo polecenia bez skrótu klawiszowego, który stoi przy niej. */
export function nameOf(item: Element): string {
  const copy = item.cloneNode(true) as Element;
  for (const keys of copy.querySelectorAll('[data-slot$="-shortcut"]')) keys.remove();
  return copy.textContent?.trim() ?? "";
}

export const hasButton = (label: string | RegExp, scope: ParentNode = document): boolean =>
  [...scope.querySelectorAll("button")].some((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });

export const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

export async function type(field: Element | null | undefined, value: string): Promise<void> {
  if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLTextAreaElement)) throw new Error("Brak pola do wpisania tekstu");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Otwiera menu Radix (reaguje na naciśnięcie wskaźnika, nie na kliknięcie) i wybiera pozycję. */
export async function menu(trigger: Element | null | undefined, item: string): Promise<void> {
  if (!trigger) throw new Error(`Brak przycisku menu dla „${item}”`);
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const found = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.trim().startsWith(item));
  if (!found) throw new Error(`Brak pozycji menu „${item}”`);
  await click(found);
}

/** Wybiera pozycję z listy Radix: lista otwiera się na dotknięcie, tak jak na telefonie. */
export async function choose(trigger: Element | null | undefined, option: string | RegExp): Promise<void> {
  if (!trigger) throw new Error(`Brak listy wyboru dla „${option}”`);
  await click(trigger);
  const found = [...document.querySelectorAll('[role="option"]')].find((el) => {
    const text = el.textContent?.trim() ?? "";
    return typeof option === "string" ? text === option : option.test(text);
  });
  if (!found) throw new Error(`Brak pozycji „${option}” na liście: ${[...document.querySelectorAll('[role="option"]')].map((el) => el.textContent).join(" | ")}`);
  await click(found);
}

/** Naciśnięcie klawisza w edytorze, tak jak widzi je CodeMirror. */
export const press = (key: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) =>
  act(async () => {
    view()?.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
  });

/**
 * Autor wpisuje znak z klawiatury: tekst przechodzi przez te same uchwyty wejścia co w przeglądarce
 * (tam woła je CodeMirror po zdarzeniu `beforeinput`), a gdy żaden go nie weźmie — trafia do tekstu wprost.
 */
export const key = (text: string) =>
  act(async () => {
    const editor = view();
    if (!editor) throw new Error("Brak edytora");
    const { from, to } = editor.state.selection.main;
    const insert = () => editor.state.update({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type" });
    if (!editor.state.facet(EditorView.inputHandler).some((handler) => handler(editor, from, to, text, insert))) editor.dispatch(insert());
  });

export const select = (anchor: number, head = anchor) => act(async () => view()?.dispatch({ selection: { anchor, head } }));

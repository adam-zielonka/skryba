import { afterEach, beforeEach } from "vitest";
import { type AnyDraftEvent, type Library, type PostEventsResponse, type ServerMessage, type StoredEvent, apply, emptyLibrary, validate } from "@skryba/core";
import type { Backend, LinkStatus } from "../src/backend/types.ts";
import type { Sync } from "../src/sync.ts";

/**
 * Dysk urządzenia na niby: to, co aplikacja trzyma w IndexedDB. `stuck` to klucze, których zapis nigdy
 * się nie kończy (jak w zamykanej stronie); wpis zakończony kropką obejmuje wszystkie klucze o tym początku.
 * `unreadable` to klucze, których odczyt kończy się błędem, a `broken` — błąd, którym kończy się każdy zapis.
 * `unlistable` to liczba kolejnych pytań o listę kluczy, które skończą się błędem; `dead` — dysk, który nie
 * odpowiada na nic, jak w przeglądarce bez IndexedDB. `hold` wstrzymuje zapis klucza, dopóki test go nie puści.
 * `asked` liczy wszystkie pytania do dysku, także te, na które nie odpowiedział.
 */
export interface FakeDisk {
  data: Map<string, unknown>;
  stuck: Set<string>;
  unreadable: Set<string>;
  broken: string;
  unlistable?: number;
  /** Lista kluczy czeka na tę obietnicę, zanim dysk ją poda: jak dysk, który odpowiada po chwili. */
  listing?: (() => Promise<void> | undefined) | null;
  /** To samo dla odczytu jednego klucza. */
  reading?: ((key: string) => Promise<void> | undefined) | null;
  dead?: boolean;
  hold?: ((key: string) => Promise<void> | undefined) | null;
  asked?: number;
}

/** Zamiennik modułu `idb-keyval` nad dyskiem na niby. Wartości są kopiowane, tak jak robi to IndexedDB. */
export function diskModule(disk: FakeDisk) {
  const copy = <T>(value: T): T => (value === undefined || value instanceof Blob ? value : structuredClone(value));
  const dead = () => Promise.reject(new Error("InvalidStateError"));
  const count = () => {
    disk.asked = (disk.asked ?? 0) + 1;
  };
  return {
    get: async (key: string) => {
      count();
      if (disk.dead || disk.unreadable.has(key)) throw new Error("UnknownError");
      const slow = disk.reading?.(key);
      if (slow) await slow;
      return copy(disk.data.get(key));
    },
    set: (key: string, value: unknown) => {
      count();
      if (disk.dead) return dead();
      if (disk.broken) return Promise.reject(new Error(disk.broken));
      if ([...disk.stuck].some((entry) => entry === key || (entry.endsWith(".") && key.startsWith(entry)))) return new Promise<void>(() => {});
      const stored = copy(value);
      return Promise.resolve(disk.hold?.(key)).then(() => void disk.data.set(key, stored));
    },
    del: async (key: string) => {
      count();
      if (disk.dead) throw new Error("InvalidStateError");
      disk.data.delete(key);
    },
    keys: async () => {
      count();
      if (disk.dead) throw new Error("InvalidStateError");
      if ((disk.unlistable ?? 0) > 0) {
        disk.unlistable = (disk.unlistable ?? 0) - 1;
        throw new Error("UnknownError");
      }
      const slow = disk.listing?.();
      if (slow) await slow;
      return [...disk.data.keys()];
    },
  };
}

/**
 * Karta (`Sync`) założona w teście żyje dalej po jego końcu, razem ze swoimi zegarami: migawką po
 * przerwie, ponowieniem wysyłki, dogonieniem brakującego numeru. Zegar, który wybije w którymś
 * z następnych testów, zapisałby na wspólnym dysku na niby dane z poprzedniego. W przeglądarce karta
 * znika razem z zegarami; tutaj kończą się one razem z testem, który je nastawił.
 */
export function endTimersWithTest(): void {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  const timeouts = new Set<ReturnType<typeof setTimeout>>();
  const intervals = new Set<ReturnType<typeof setInterval>>();
  beforeEach(() => {
    globalThis.setTimeout = ((handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const id = real.setTimeout(() => {
        timeouts.delete(id);
        handler(...args);
      }, ms);
      timeouts.add(id);
      return id;
    }) as typeof setTimeout;
    globalThis.setInterval = ((handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const id = real.setInterval(handler, ms, ...args);
      intervals.add(id);
      return id;
    }) as typeof setInterval;
  });
  afterEach(() => {
    globalThis.setTimeout = real.setTimeout;
    globalThis.setInterval = real.setInterval;
    for (const id of timeouts) real.clearTimeout(id);
    for (const id of intervals) real.clearInterval(id);
    timeouts.clear();
    intervals.clear();
  });
}

export function clearDisk(disk: FakeDisk): void {
  disk.data.clear();
  disk.stuck.clear();
  disk.unreadable.clear();
  disk.broken = "";
  disk.unlistable = 0;
  disk.listing = null;
  disk.reading = null;
  disk.dead = false;
  disk.hold = null;
  disk.asked = 0;
}

/**
 * Serwer na niby: dziennik w pamięci z regułami prawdziwego (powtórka po identyfikatorze,
 * odmowa złej zmiany, „rozjazd” przy wersji z nieaktualnej podstawy). Każda karta dostaje
 * własne połączenie, a test sam decyduje, kiedy kanał na żywo coś doręczy.
 */
export function fakeServer() {
  let library: Library = emptyLibrary();
  let log: StoredEvent[] = [];
  const posts: AnyDraftEvent[][] = [];
  const refusals: { id: string; reason: string }[] = [];
  /** `posting` wstrzymuje wysyłkę, zanim serwer ją zobaczy: jak żądanie, które idzie przez wolną sieć. */
  const state = { refuse: (_event: AnyDraftEvent): string | null => null, snapshots: 0, posting: null as (() => Promise<void> | undefined) | null };
  const store = (event: AnyDraftEvent): StoredEvent => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    return stored;
  };
  const accept = (events: AnyDraftEvent[]): PostEventsResponse => {
    posts.push(events);
    const accepted: string[] = [];
    const rejected: { id: string; reason: string }[] = [];
    for (const event of events) {
      if (log.some((stored) => stored.id === event.id)) {
        accepted.push(event.id);
        continue;
      }
      const reason = validate(library, event, true) ?? state.refuse(event);
      if (reason !== null) {
        rejected.push({ id: event.id, reason });
        refusals.push({ id: event.id, reason });
        continue;
      }
      const head = event.type === "work.revised" ? library.works[event.payload.workId]?.headRevisionId : undefined;
      store(event);
      if (event.type === "work.revised" && head && event.payload.baseRevisionId && event.payload.baseRevisionId !== head) {
        store(serverEvent("work.diverged", { workId: event.payload.workId, revisionId: event.payload.revisionId, otherRevisionId: head }));
      }
      accepted.push(event.id);
    }
    return { accepted, rejected, seq: log.length };
  };
  const client = (demo = true) => {
    let onMessage: (message: ServerMessage) => void = () => {};
    let onStatus: (status: LinkStatus, blocked?: boolean) => void = () => {};
    let delivered = 0;
    const backend = {
      demo,
      info: async () => {
        throw new Error("bez informacji");
      },
      snapshot: async () => {
        state.snapshots += 1;
        return { library, seq: log.length };
      },
      postEvents: async (events: AnyDraftEvent[]) => {
        const slow = state.posting?.();
        if (slow) await slow;
        return accept(events);
      },
      connect: (_after: () => number, message: (message: ServerMessage) => void, status: (status: LinkStatus, blocked?: boolean) => void) => {
        onMessage = message;
        onStatus = status;
        return () => {};
      },
    } as unknown as Backend;
    return {
      backend,
      hello: () => {
        onMessage({ t: "hello", seq: log.length });
        onStatus("online");
      },
      /** Kanał się zamknął; `blocked`: serwer odpowiada, a kanału nie otwiera kolejny raz z rzędu. */
      offline: (blocked = false) => onStatus("offline", blocked),
      /** Kanał na żywo oddaje wszystko, czego jeszcze nie oddał, po kolei. */
      deliver: () => {
        for (; delivered < log.length; delivered += 1) onMessage({ t: "event", event: log[delivered] as StoredEvent });
      },
      /** Serwer wrócił z innym dziennikiem: zdarzenia sprzed wymiany nie przyjdą już nigdy. */
      reset: () => {
        delivered = log.length;
        onMessage({ t: "reset" });
      },
    };
  };
  return {
    state,
    posts,
    refusals,
    accept,
    client,
    store,
    types: () => log.map((event) => event.type),
    library: () => library,
    backup: () => ({ library, events: [...log] }),
    /** Odtworzenie z kopii zapasowej: dziennik i stan wracają do chwili jej zrobienia. */
    restore: (backup: { library: Library; events: StoredEvent[] }) => {
      library = backup.library;
      log = [...backup.events];
    },
  };
}

export function serverEvent(type: string, payload: object): AnyDraftEvent {
  return { id: `s-${type}-${Math.random()}`, at: new Date().toISOString(), device: "serwer", type, payload } as AnyDraftEvent;
}

/** Zmiana z innego urządzenia, tak jak przyszłaby od niego na serwer. */
export function foreignEvent(id: string, type: string, payload: object): AnyDraftEvent {
  return { id, at: new Date().toISOString(), device: "Laptop", type, payload } as AnyDraftEvent;
}

export const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
/** Czeka, aż warunek będzie prawdą. Stała przerwa bywa za krótka, gdy maszyna jest zajęta innymi testami. */
export async function until(check: () => boolean, what: string, timeout = 5000): Promise<void> {
  const started = performance.now();
  while (!check()) {
    if (performance.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}`);
    await settle(10);
  }
}
/**
 * Kanał na żywo oddaje, co ma, aż kolejka karty będzie pusta (albo zostanie w niej `left` zmian, które wyjść nie mogą).
 * Wysyłka i doręczenie mijają się w dowolnej kolejności, więc jedno doręczenie po stałej przerwie bywa za wczesne:
 * na zajętej maszynie zmiana wychodzi chwilę później i zostałaby w kolejce.
 */
export async function drained(sync: Sync, link: { deliver(): void }, left = 0): Promise<void> {
  await until(
    () => {
      link.deliver();
      return sync.getState().pendingCount === left;
    },
    left === 0 ? "pusta kolejka" : `kolejka, w której zostają zmiany: ${left}`,
  );
}
export const tabOf = (sync: Sync) => (sync as unknown as { tab: string }).tab;
export const adopt = (sync: Sync) => (sync as unknown as { adoptLeftovers(): Promise<void> }).adoptLeftovers();
export const pendingOf = (sync: Sync) => (sync as unknown as { pending: AnyDraftEvent[] }).pending;
export const created = (workId: string, title: string, text: string) => ({ workId, revisionId: `${workId}-r0`, title, shelf: "Opowiadania", date: null, text, origin: "editor" as const });
export const revised = (workId: string, revisionId: string, base: string, text: string, origin: "editor" | "ai" = "editor") => ({ workId, revisionId, baseRevisionId: base, text, origin });
export const note = (captureId: string, text: string) => ({ captureId, kind: "text" as const, text, blobs: [] });
export const headOf = (sync: Sync, workId: string) => sync.getState().library.works[workId]?.headRevisionId ?? "";

/** Kolejka w skrócie: rodzaj zdarzenia, a przy wersji tekstu jej numer i podstawa. */
export const brief = (events: unknown): string[] =>
  (Array.isArray(events) ? (events as AnyDraftEvent[]) : []).map((event) =>
    event.type === "work.revised" ? `${event.payload.revisionId}<${event.payload.baseRevisionId}` : event.type === "work.created" ? `nowy ${event.payload.workId}` : event.type,
  );

/** Blokady kart na niby: `close` zwalnia blokadę tak, jak robi to przeglądarka po zamknięciu karty. */
export function fakeLocks() {
  const held = new Map<string, () => void>();
  const api = {
    request(name: string, second: unknown, third?: unknown): Promise<unknown> {
      const options = (typeof second === "function" ? {} : second) as { ifAvailable?: boolean };
      const callback = (typeof second === "function" ? second : third) as (lock: { name: string } | null) => unknown;
      if (held.has(name)) return options.ifAvailable ? Promise.resolve().then(() => callback(null)) : new Promise(() => {});
      let close = () => {};
      const closed = new Promise<void>((resolve) => {
        close = resolve;
      });
      held.set(name, close);
      return Promise.race([Promise.resolve().then(() => callback({ name })), closed]).finally(() => held.delete(name));
    },
  };
  Object.defineProperty(navigator, "locks", { value: api, configurable: true });
  return { held: () => [...held.keys()], close: (name: string) => held.get(name)?.() };
}

/** Zmiana zapisana na dysku urządzenia przez wcześniejsze otwarcie aplikacji. */
export function storedEvent(id: string, type: string, payload: object): AnyDraftEvent {
  return { id, at: "2026-03-01T08:01:00.000Z", device: "Telefon", type, payload } as AnyDraftEvent;
}

/**
 * Karta znika z ekranu albo na niego wraca. Samo zdarzenie przeglądarki usłyszałyby też karty z wcześniejszych
 * testów, więc test zmienia tylko stan strony, a to, co aplikacja robi przy takiej zmianie, woła na swojej karcie.
 */
export function pageVisibility(state: "hidden" | "visible"): void {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
}

import { del, get, set } from "idb-keyval";
import { useSyncExternalStore } from "react";
import {
  type AnyDraftEvent,
  type EventPayloads,
  type EventType,
  type Library,
  type ServerInfo,
  type ServerMessage,
  apply,
  emptyLibrary,
  newId,
  validate,
} from "@skryba/core";
import type { Backend, LinkStatus } from "./backend/types.ts";
import { deviceName } from "./device.ts";

/**
 * Lokalna kopia biblioteki.
 *
 * `base` to stan potwierdzony przez serwer (do zdarzenia nr `seq`). `pending`
 * to zmiany zrobione na tym urządzeniu, których serwer jeszcze nie potwierdził.
 * Widok dla interfejsu powstaje przez nałożenie `pending` na `base`, więc pisanie
 * działa od razu i bez sieci, a po połączeniu kolejka sama się opróżnia.
 */
export interface SyncState {
  ready: boolean;
  /** Pierwsze uruchomienie bez sieci: nie ma jeszcze żadnej kopii do pokazania. */
  needsNetwork: boolean;
  library: Library;
  link: LinkStatus;
  pendingCount: number;
  info: ServerInfo | null;
  notice: string | null;
}

interface Persisted {
  library: Library;
  seq: number;
}

const SNAPSHOT_KEY = "skryba.snapshot";
const PENDING_KEY = "skryba.pending";
const blobKey = (sha: string) => `skryba.blob.${sha}`;

/** Jak długo kolejne autozapisy tego samego utworu sklejają się w kolejce w jedną wersję. */
const COALESCE_MS = 5 * 60 * 1000;

export class Sync {
  private base: Library = emptyLibrary();
  private seq = 0;
  private pending: AnyDraftEvent[] = [];
  private inFlight = new Set<string>();
  private state: SyncState = {
    ready: false,
    needsNetwork: false,
    library: this.base,
    link: "offline",
    pendingCount: 0,
    info: null,
    notice: null,
  };
  private listeners = new Set<() => void>();
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private flushing = false;
  /** Lokalna kopia pochodzi ze starszej wersji aplikacji i czeka na świeżą migawkę. */
  private stale = false;
  readonly backend: Backend;
  private readonly persist: boolean;

  constructor(backend: Backend) {
    this.backend = backend;
    this.persist = !backend.demo;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): SyncState => this.state;

  private publish(patch: Partial<SyncState> = {}): void {
    const library = this.pending.length === 0 ? this.base : this.pending.reduce(applySafely, this.base);
    this.state = { ...this.state, ...patch, library, pendingCount: this.pending.length };
    for (const listener of this.listeners) listener();
  }

  async start(): Promise<void> {
    if (this.persist) {
      const [snapshot, pending] = await Promise.all([
        get<Persisted>(SNAPSHOT_KEY).catch(() => undefined),
        get<AnyDraftEvent[]>(PENDING_KEY).catch(() => undefined),
      ]);
      if (snapshot) {
        // Kopia zapisana przez starszą wersję aplikacji może nie mieć nowszych pól biblioteki.
        // Brakujące pola wyliczane z całej historii (ślad pisania) uzupełni świeża migawka z serwera.
        this.stale = !("activity" in snapshot.library);
        this.base = { ...emptyLibrary(), ...snapshot.library };
        this.seq = snapshot.seq;
        this.pending = pending ?? [];
        this.publish({ ready: true });
      }
      void navigator.storage?.persist?.();
    }
    if (!this.state.ready) await this.loadSnapshot();
    this.backend.connect(
      () => this.seq,
      (message) => this.onMessage(message),
      (link) => {
        this.publish({ link });
        if (link === "online") {
          if (!this.state.ready || this.stale) void this.loadSnapshot();
          void this.refreshInfo();
          void this.flush();
        }
      },
    );
  }

  private async loadSnapshot(): Promise<void> {
    try {
      const snapshot = await this.backend.snapshot();
      // Zdarzenie, które przyszło kanałem na żywo w trakcie pobierania, jest nowsze niż migawka: zostajemy przy nim.
      if (this.stale && this.state.ready && snapshot.seq < this.seq) return;
      this.stale = false;
      this.base = { ...emptyLibrary(), ...snapshot.library };
      this.seq = snapshot.seq;
      this.publish({ ready: true, needsNetwork: false });
      this.schedulePersist();
    } catch {
      if (!this.state.ready) this.publish({ needsNetwork: true });
    }
  }

  private async refreshInfo(): Promise<void> {
    try {
      this.publish({ info: await this.backend.info() });
    } catch {
      /* informacje o serwerze nie są niezbędne do pisania */
    }
  }

  private onMessage(message: ServerMessage): void {
    if (message.t === "reset") {
      // Serwer ma starszy dziennik niż ta kopia (np. po odtworzeniu z backupu):
      // zaczynamy od jego migawki, a niewysłane zmiany zostają w kolejce.
      this.seq = 0;
      void this.loadSnapshot();
      return;
    }
    if (message.t === "hello") {
      void this.flush();
      return;
    }
    const event = message.event;
    if (event.seq <= this.seq) return;
    this.base = apply(this.base, event);
    this.seq = event.seq;
    if (this.pending.some((p) => p.id === event.id)) {
      this.pending = this.pending.filter((p) => p.id !== event.id);
      this.inFlight.delete(event.id);
    }
    this.publish();
    this.schedulePersist();
  }

  /**
   * Zapisuje zmianę: od razu widać ją w interfejsie, trafia do kolejki
   * i przy najbliższej okazji na serwer. Zwraca błąd po polsku, gdy zmiana nie ma sensu.
   */
  dispatch<T extends EventType>(type: T, payload: EventPayloads[T]): string | null {
    const event = { id: newId(), at: new Date().toISOString(), device: deviceName(), type, payload } as AnyDraftEvent;
    const reason = validate(this.state.library, event, true);
    if (reason) return reason;
    const last = this.pending[this.pending.length - 1];
    if (
      event.type === "work.revised" &&
      event.payload.origin === "editor" &&
      last?.type === "work.revised" &&
      last.payload.origin === "editor" &&
      last.payload.workId === event.payload.workId &&
      !this.inFlight.has(last.id) &&
      Date.parse(event.at) - Date.parse(last.at) < COALESCE_MS
    ) {
      // Niewysłany autozapis tego samego utworu: zastąp go nowszym, zachowując podstawę.
      event.payload.baseRevisionId = last.payload.baseRevisionId;
      this.pending = [...this.pending.slice(0, -1), event];
    } else {
      this.pending = [...this.pending, event];
    }
    this.publish();
    this.schedulePersist();
    void this.flush();
    return null;
  }

  /** Zachowuje plik lokalnie, żeby zapisek ze zdjęciem lub nagraniem przetrwał brak sieci. */
  async stashBlob(sha: string, blob: Blob): Promise<void> {
    if (this.persist) await set(blobKey(sha), blob);
    else demoBlobs.set(sha, blob);
  }

  async localBlob(sha: string): Promise<Blob | undefined> {
    if (!this.persist) return demoBlobs.get(sha);
    return get<Blob>(blobKey(sha)).catch(() => undefined);
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.state.link !== "online" || this.pending.length === 0) return;
    this.flushing = true;
    try {
      const batch = this.pending.filter((e) => !this.inFlight.has(e.id)).slice(0, 50);
      if (batch.length === 0) return;
      for (const event of batch) {
        if (event.type !== "capture.added") continue;
        for (const ref of event.payload.blobs) {
          const blob = await this.localBlob(ref.sha);
          if (!blob) continue;
          await this.backend.uploadBlob(blob, ref.name);
          if (this.persist) await del(blobKey(ref.sha));
        }
      }
      for (const event of batch) this.inFlight.add(event.id);
      const result = await this.backend.postEvents(batch);
      if (result.rejected.length > 0) {
        const ids = new Set(result.rejected.map((r) => r.id));
        this.pending = this.pending.filter((e) => !ids.has(e.id));
        this.publish({ notice: `Serwer odrzucił zmianę: ${result.rejected[0]?.reason}` });
        this.schedulePersist();
      }
    } catch {
      for (const event of this.pending) this.inFlight.delete(event.id);
    } finally {
      this.flushing = false;
    }
    // Potwierdzone zdarzenia wracają kanałem na żywo i wtedy znikają z kolejki.
    if (this.pending.some((e) => !this.inFlight.has(e.id))) setTimeout(() => void this.flush(), 2000);
  }

  clearNotice(): void {
    this.publish({ notice: null });
  }

  notify(notice: string): void {
    this.publish({ notice });
  }

  private schedulePersist(): void {
    if (!this.persist) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      void set(SNAPSHOT_KEY, { library: this.base, seq: this.seq } satisfies Persisted);
      void set(PENDING_KEY, this.pending);
    }, 300);
  }

  /** Natychmiastowy zapis kolejki, wołany gdy karta znika z ekranu. */
  persistNow(): void {
    if (!this.persist) return;
    clearTimeout(this.persistTimer);
    void set(PENDING_KEY, this.pending);
    void set(SNAPSHOT_KEY, { library: this.base, seq: this.seq } satisfies Persisted);
  }
}

const demoBlobs = new Map<string, Blob>();

function applySafely(library: Library, event: AnyDraftEvent): Library {
  // Zmiana z kolejki mogła stracić sens po zmianach z innego urządzenia; wtedy ją pomijamy.
  return validate(library, event, false) === null ? apply(library, event) : library;
}

let instance: Sync | null = null;

export function initSync(backend: Backend): Sync {
  instance = new Sync(backend);
  return instance;
}

export function sync(): Sync {
  if (!instance) throw new Error("Synchronizacja nie została uruchomiona.");
  return instance;
}

export function useSync(): SyncState {
  const s = sync();
  return useSyncExternalStore(s.subscribe, s.getState);
}

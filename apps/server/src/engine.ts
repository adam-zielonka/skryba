import {
  type AnyDraftEvent,
  type Library,
  type PostEventsResponse,
  type StoredEvent,
  apply,
  emptyLibrary,
  newId,
  validate,
} from "@skryba/core";
import type { Store } from "./store.ts";

export const SERVER_DEVICE = "serwer";

type Listener = (event: StoredEvent) => void;

/**
 * Serce serwera: trzyma bieżący stan biblioteki w pamięci, przyjmuje zdarzenia,
 * dopisuje je do dziennika i rozsyła podłączonym urządzeniom.
 */
export class Engine {
  private library: Library = emptyLibrary();
  private seq = 0;
  private readonly listeners = new Set<Listener>();
  private readonly outbox: StoredEvent[] = [];
  private delivering = false;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    for (const event of store.after(0)) {
      this.library = apply(this.library, event);
      this.seq = event.seq;
    }
  }

  /**
   * Czy urządzenie, które zna dziennik do numeru `after`, trzyma kopię innej biblioteki:
   * zna numer, którego tu nie ma (baza odtworzona z kopii), albo pamięta tylko część
   * dziennika, który potem wymieniono w całości. Takie urządzenie musi zacząć od migawki.
   */
  isForeign(after: number): boolean {
    return after > this.seq || (after > 0 && after < this.store.replacedAt());
  }

  snapshot(): { library: Library; seq: number } {
    return { library: this.library, seq: this.seq };
  }

  get state(): Library {
    return this.library;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Przyjmuje zdarzenia po kolei. Zdarzenie już zapisane (to samo id) liczy się
   * jako przyjęte, więc urządzenie może bezpiecznie ponowić wysyłkę.
   */
  dispatch(events: AnyDraftEvent[], fromClient: boolean): PostEventsResponse {
    const accepted: string[] = [];
    const rejected: { id: string; reason: string }[] = [];
    for (const event of events) {
      if (this.store.has(event.id)) {
        accepted.push(event.id);
        continue;
      }
      const reason = validate(this.library, event, fromClient);
      if (reason) {
        rejected.push({ id: event.id, reason });
        continue;
      }
      const batch: AnyDraftEvent[] = [event];
      if (event.type === "work.revised") {
        const head = this.library.works[event.payload.workId]?.headRevisionId;
        const base = event.payload.baseRevisionId;
        if (head && base && base !== head) {
          batch.push({
            id: newId(),
            at: new Date().toISOString(),
            device: SERVER_DEVICE,
            type: "work.diverged",
            payload: { workId: event.payload.workId, revisionId: event.payload.revisionId, otherRevisionId: head },
          });
        }
      }
      for (const stored of this.store.append(batch)) {
        this.library = apply(this.library, stored);
        this.seq = stored.seq;
        this.deliver(stored);
      }
      accepted.push(event.id);
    }
    return { accepted, rejected, seq: this.seq };
  }

  /**
   * Rozsyła zdarzenia słuchaczom w kolejności numerów. Słuchacz może w odpowiedzi sam coś
   * dopisać (zapisek ze zdjęciem od razu dostaje „przepisuję”): takie zdarzenie czeka, aż
   * wszyscy dostaną poprzednie. Urządzenie, które zobaczy numery nie po kolei, gubi zmianę.
   */
  private deliver(event: StoredEvent): void {
    this.outbox.push(event);
    if (this.delivering) return;
    this.delivering = true;
    try {
      for (let next = this.outbox.shift(); next !== undefined; next = this.outbox.shift()) {
        for (const listener of this.listeners) {
          try {
            listener(next);
          } catch (error) {
            console.error(`Słuchacz nie przyjął zdarzenia nr ${next.seq}:`, error);
          }
        }
      }
    } finally {
      this.delivering = false;
    }
  }

  /** Zdarzenie tworzone przez sam serwer (przepisanie zdjęcia, zużycie API). */
  emit<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): void {
    const event = { id: newId(), at: new Date().toISOString(), device: SERVER_DEVICE, type, payload } as AnyDraftEvent;
    const result = this.dispatch([event], false);
    if (result.rejected.length > 0) {
      console.error(`Odrzucono zdarzenie serwera ${type}: ${result.rejected[0]?.reason}`);
    }
  }
}

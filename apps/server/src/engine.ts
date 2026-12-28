import {
  type AnyDraftEvent,
  type Library,
  type PostEventsResponse,
  type StoredEvent,
  apply,
  emptyLibrary,
  newId,
  replay,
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
    // Jedno zdarzenie, którego nie da się złożyć, nie może odciąć autora od całej biblioteki:
    // serwer startuje bez niego i mówi o tym w dzienniku usługi.
    this.library = replay(this.library, this.numbered(store.after(0)), (event, error) => {
      console.error(`Pominięto zdarzenie nr ${event.seq} (${event.type}), którego nie da się złożyć:`, error);
    });
    // Po wymianie bazy dziennik liczy się od numeru zapisanego przy wymianie, także zanim przybędzie
    // pierwsze nowe zdarzenie: migawka dostaje ten numer i urządzenia od razu rozpoznają nową kopię.
    this.seq = Math.max(this.seq, store.replacedAt());
  }

  /** Zdarzenia dziennika po kolei; numer każdego przeczytanego zostaje numerem serwera, także gdy się nie złożyło. */
  private *numbered(events: Iterable<StoredEvent>): Generator<StoredEvent> {
    for (const event of events) {
      this.seq = event.seq;
      yield event;
    }
  }

  /**
   * Czy urządzenie, które zna dziennik do numeru `after`, trzyma kopię innej biblioteki:
   * zna numer, którego tu nie ma, albo numer sprzed wymiany bazy (`Store.markReplaced`).
   * Takie urządzenie musi zacząć od migawki.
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
   *
   * Odmowa jest ostateczna (urządzenie zdejmuje taką zmianę z kolejki), więc dostaje ją tylko
   * zdarzenie, które samo jest złe. Kłopot z zapisem na dysk zostaje wyjątkiem: urządzenie
   * zatrzyma zmianę u siebie i spróbuje ponownie.
   */
  dispatch(events: AnyDraftEvent[], fromClient: boolean): PostEventsResponse {
    const accepted: string[] = [];
    const rejected: { id: string; reason: string }[] = [];
    for (const event of events) {
      if (this.store.has(event.id)) {
        accepted.push(event.id);
        continue;
      }
      const batch: AnyDraftEvent[] = [event];
      let next = this.library;
      let reason: string | null;
      try {
        reason = validate(this.library, event, fromClient) ?? this.revisionTaken(event);
        if (reason === null) {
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
          // Złożenie na próbę, zanim cokolwiek trafi do dziennika: zdarzenie zapisane, a nie do złożenia,
          // zatrzymałoby serwer przy następnym starcie i każdą przeglądarkę przy odbiorze.
          for (const item of batch) next = apply(next, item);
        }
      } catch (error) {
        console.error(`Zdarzenia ${event.type} (${event.id}) nie da się złożyć:`, error);
        reason = "Zdarzenie ma zły kształt.";
      }
      if (reason !== null) {
        rejected.push({ id: event.id, reason });
        continue;
      }
      const stored = this.store.append(batch);
      this.library = next;
      // Numer i kolejka rozsyłania dostają całą partię naraz: zdarzenie, które słuchacz dopisze
      // w odpowiedzi na pierwsze z nich, ma trafić za ostatnie i nie cofnąć numeru.
      this.seq = stored[stored.length - 1]?.seq ?? this.seq;
      this.deliver(stored);
      accepted.push(event.id);
    }
    return { accepted, rejected, seq: this.seq };
  }

  /**
   * Nowa wersja o identyfikatorze, który w historii już jest, zajęłaby miejsce tamtej w indeksie wersji:
   * starsza treść zostałaby w dzienniku, ale zniknęła z historii tekstu. Ponowna wysyłka tego samego
   * zdarzenia tu nie dochodzi, bo rozpoznaje ją wcześniej identyfikator zdarzenia.
   */
  private revisionTaken(event: AnyDraftEvent): string | null {
    if (event.type !== "work.created" && event.type !== "work.revised") return null;
    return this.store.hasRevision(event.payload.revisionId) ? "Wersja o tym identyfikatorze już istnieje." : null;
  }

  /**
   * Rozsyła zdarzenia słuchaczom w kolejności numerów. Słuchacz może w odpowiedzi sam coś
   * dopisać (zapisek ze zdjęciem od razu dostaje „przepisuję”): takie zdarzenie czeka, aż
   * wszyscy dostaną poprzednie. Urządzenie, które zobaczy numery nie po kolei, gubi zmianę.
   */
  private deliver(events: StoredEvent[]): void {
    this.outbox.push(...events);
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

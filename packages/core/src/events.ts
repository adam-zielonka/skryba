/**
 * Dziennik zdarzeń Skryby.
 *
 * Każda zmiana w bibliotece jest jednym zdarzeniem dopisanym do dziennika.
 * Stan (utwory, zapiski) powstaje przez złożenie zdarzeń funkcją `apply`,
 * tak samo na serwerze i w przeglądarce. Historia zmian utworu to po prostu
 * jego zdarzenia `work.created` i `work.revised`.
 */

/** Skąd wzięła się dana wersja tekstu. */
export type Origin = "editor" | "import" | "capture" | "ai" | "restore";

export type CaptureKind = "text" | "photo" | "audio";

export interface BlobRef {
  sha: string;
  mime: string;
  size: number;
  name: string;
}

export interface EventPayloads {
  "work.created": {
    workId: string;
    revisionId: string;
    title: string;
    shelf: string;
    /** Data utworu (np. data snu), RRRR-MM-DD. */
    date: string | null;
    text: string;
    origin: Origin;
    note?: string;
    /** Opis źródła przy imporcie, np. "stories: src/Sennik/2019.md". */
    source?: string;
  };
  "work.revised": {
    workId: string;
    revisionId: string;
    /** Wersja, na której autor pracował, zapisując tę. */
    baseRevisionId: string | null;
    text: string;
    origin: Origin;
    note?: string;
  };
  "work.updated": {
    workId: string;
    title?: string;
    shelf?: string;
    date?: string | null;
    tags?: string[];
  };
  "work.trashed": { workId: string };
  "work.untrashed": { workId: string };
  /** Serwer: dwie wersje powstały równolegle z tej samej podstawy. */
  "work.diverged": { workId: string; revisionId: string; otherRevisionId: string };
  "work.conflict-resolved": { workId: string };
  "revision.labeled": { workId: string; revisionId: string; label: string | null };
  "capture.added": {
    captureId: string;
    kind: CaptureKind;
    text: string;
    blobs: BlobRef[];
  };
  "capture.text-set": { captureId: string; text: string };
  /** Serwer: rozpoczęto przepisywanie zdjęcia lub nagrania. */
  "capture.processing": { captureId: string };
  /** Serwer: wynik przepisania zdjęcia lub nagrania. */
  "capture.transcribed": { captureId: string; text: string; engine: string };
  "capture.failed": { captureId: string; error: string };
  "capture.filed": { captureId: string; workId: string };
  "capture.discarded": { captureId: string };
  /** Serwer: zużycie kredytów API przez jedną operację. */
  "ai.used": {
    kind: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
    workId?: string;
  };
}

export type EventType = keyof EventPayloads;

export interface DraftEvent<T extends EventType = EventType> {
  /** Identyfikator nadany przez autora zdarzenia; ponowne wysłanie jest bezpieczne. */
  id: string;
  /** Chwila powstania zmiany na urządzeniu autora (ISO 8601). */
  at: string;
  device: string;
  type: T;
  payload: EventPayloads[T];
}

export type AnyDraftEvent = { [T in EventType]: DraftEvent<T> }[EventType];

/** Zdarzenie zapisane w dzienniku: ma numer kolejny nadany przez serwer. */
export type StoredEvent = AnyDraftEvent & { seq: number };

/** Zdarzenia, które wolno przysłać z przeglądarki. Pozostałe tworzy tylko serwer. */
export const CLIENT_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  "work.created",
  "work.revised",
  "work.updated",
  "work.trashed",
  "work.untrashed",
  "work.conflict-resolved",
  "revision.labeled",
  "capture.added",
  "capture.text-set",
  "capture.filed",
  "capture.discarded",
]);

/** Strumień, do którego należy zdarzenie: jeden utwór albo jeden zapisek. */
export function streamOf(event: AnyDraftEvent): string {
  const p = event.payload as { workId?: string; captureId?: string };
  if (event.type.startsWith("capture.") && p.captureId) return `capture:${p.captureId}`;
  if (p.workId) return `work:${p.workId}`;
  return "library";
}

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

import type {
  AnyDraftEvent,
  AskResult,
  BlobRef,
  CoherenceResult,
  DefinitionResult,
  LibraryAnswer,
  PostEventsResponse,
  ProofreadResult,
  RevisionMeta,
  ServerInfo,
  ServerMessage,
  Snapshot,
} from "@skryba/core";

export type LinkStatus = "online" | "offline" | "auth";

/**
 * Wszystko, czego aplikacja potrzebuje od serwera. Ma dwie realizacje:
 * prawdziwą (HTTP + WebSocket) i pokazową, działającą w samej przeglądarce.
 */
export interface Backend {
  readonly demo: boolean;
  info(): Promise<ServerInfo>;
  snapshot(): Promise<Snapshot>;
  postEvents(events: AnyDraftEvent[]): Promise<PostEventsResponse>;
  /** Otwiera kanał zdarzeń na żywo i sam wznawia go po zerwaniu. Zwraca funkcję zamykającą. */
  connect(after: () => number, onMessage: (message: ServerMessage) => void, onStatus: (status: LinkStatus) => void): () => void;
  revisions(workId: string): Promise<RevisionMeta[]>;
  revisionText(workId: string, revisionId: string): Promise<string>;
  uploadBlob(blob: Blob, name: string): Promise<BlobRef>;
  blobUrl(sha: string): string;
  processCapture(captureId: string): Promise<void>;
  proofread(workId: string, text: string): Promise<ProofreadResult>;
  define(word: string, context: string): Promise<DefinitionResult>;
  coherence(workId: string, text: string, focus: string | null, withShelf: boolean): Promise<CoherenceResult>;
  ask(workId: string, text: string, question: string): Promise<AskResult>;
  /** Pytanie do całej biblioteki; `shelves` zawęża je do wskazanych zbiorów. */
  askLibrary(question: string, shelves: string[] | null): Promise<LibraryAnswer>;
}

export class BackendError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

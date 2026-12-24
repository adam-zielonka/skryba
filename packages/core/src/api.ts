import type { AnyDraftEvent, Origin, StoredEvent } from "./events.ts";
import type { Library } from "./state.ts";

/** Kształty odpowiedzi serwera, wspólne dla serwera i przeglądarki. */

export interface Snapshot {
  library: Library;
  /** Numer ostatniego zdarzenia zawartego w migawce. */
  seq: number;
}

export interface ServerInfo {
  /** Adres e-mail z Cloudflare Access albo "lokalnie" w trybie deweloperskim. */
  user: string;
  ai: { available: boolean; model: string };
  transcription: { available: boolean; engine: string };
}

export interface PostEventsRequest {
  events: AnyDraftEvent[];
}

export interface PostEventsResponse {
  accepted: string[];
  rejected: { id: string; reason: string }[];
  seq: number;
}

export interface RevisionMeta {
  id: string;
  seq: number;
  at: string;
  device: string;
  origin: Origin;
  note?: string;
  label?: string;
  words: number;
  chars: number;
}

export interface RevisionList {
  revisions: RevisionMeta[];
}

export interface RevisionText {
  id: string;
  text: string;
}

export type ServerMessage =
  | { t: "hello"; seq: number }
  | { t: "event"; event: StoredEvent }
  | { t: "reset" };

export type SuggestionCategory = "ortografia" | "interpunkcja" | "gramatyka" | "styl";

export interface Suggestion {
  /** Dokładny fragment tekstu autora, który warto zmienić. */
  original: string;
  replacement: string;
  category: SuggestionCategory;
  explanation: string;
}

export interface ProofreadResult {
  suggestions: Suggestion[];
  summary: string;
}

export interface DefinitionResult {
  lemma: string;
  partOfSpeech: string;
  definitions: string[];
  synonyms: string[];
  examples: string[];
  /** Uwaga o pisowni lub odmianie; pusta, gdy nie ma czego dodać. */
  spellingNote: string;
  /** Czy słowo pasuje do zdania, w którym je zaznaczono. */
  fitsContext: string;
}

export type FindingSeverity = "sprzeczność" | "niejasność" | "drobiazg";

export interface CoherenceFinding {
  quote: string;
  severity: FindingSeverity;
  issue: string;
  suggestion: string;
}

export interface CoherenceResult {
  summary: string;
  findings: CoherenceFinding[];
}

export interface AskResult {
  answer: string;
  /**
   * Ile wcześniejszych wymian tej rozmowy Claude dostał razem z pytaniem. Serwer sprzed dopytań tego pola
   * nie zwraca i wcześniejszej rozmowy nie przekazuje, więc aplikacja wie, że odpowiedź jej nie uwzględnia.
   */
  earlier?: number;
}

/** Tekst, na który Claude powołał się w odpowiedzi na pytanie o bibliotekę. */
export interface LibrarySource {
  workId: string;
  title: string;
  shelf: string;
  date: string | null;
  /** Dosłowny cytat z tekstu, na którym opiera się odpowiedź; pusty, gdy nie dało się go odnaleźć znak w znak. */
  quote: string;
  /** Położenie cytatu w treści, a bez cytatu początek fragmentu, który czytał Claude. */
  at: number;
}

export interface LibraryAnswer {
  answer: string;
  sources: LibrarySource[];
  /** Słowa, którymi Claude przeszukał bibliotekę, zanim odpowiedział. */
  queries: string[];
  /** Ile wcześniejszych wymian rozmowy Claude dostał z tym pytaniem; starszy serwer tego pola nie zwraca. */
  earlier?: number;
}

export interface AiRequestBase {
  workId: string;
  /** Aktualna treść z edytora (może być nowsza niż zapisana wersja). */
  text: string;
}

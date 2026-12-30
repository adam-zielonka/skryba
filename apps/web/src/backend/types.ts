import type {
  AiProvider,
  AiProviderChange,
  AiProvidersReport,
  AnyDraftEvent,
  AskResult,
  CopiesReport,
  BlobRef,
  CoherenceResult,
  DefinitionResult,
  DetailsProposal,
  Exchange,
  GitCopyChange,
  LibraryAnswer,
  LibraryExchange,
  PostEventsResponse,
  ProofreadResult,
  RevisionMeta,
  ServerInfo,
  ServerMessage,
  ServerStatus,
  Snapshot,
  StorageReport,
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
  /**
   * Otwiera kanał zdarzeń na żywo i sam wznawia go po zerwaniu. Zwraca funkcję zamykającą.
   * `blocked` przy „offline” znaczy, że to nie brak sieci: serwer odpowiada na zwykłe pytania,
   * a kanału nie otworzył kilka razy z rzędu.
   */
  connect(after: () => number, onMessage: (message: ServerMessage) => void, onStatus: (status: LinkStatus, blocked?: boolean) => void): () => void;
  revisions(workId: string): Promise<RevisionMeta[]>;
  revisionText(workId: string, revisionId: string): Promise<string>;
  /** Ile miejsca zajmuje biblioteka na serwerze: same liczby, do pokazania w ustawieniach. */
  storage(): Promise<StorageReport>;
  /** Stan samego serwera: wersja, czas pracy i to, co ustawia się w jego pliku środowiska. Do czytania. */
  serverStatus(): Promise<ServerStatus>;
  /**
   * Kopie biblioteki, o których wie serwer: kopia w repozytorium Git, którą sam prowadzi, i kopia zapasowa katalogu
   * danych. Każda zmiana oddaje stan po niej; klucza prywatnego nie oddaje nic. `runGitCopy` tylko zaczyna kopię:
   * o jej koniec pyta się przez `copies`, dopóki `git.running`. Z `rebuild` kopia zastępuje historię repozytorium
   * historią od początku biblioteki, a następna wysyłka jest wymuszona.
   */
  copies(): Promise<CopiesReport>;
  changeGitCopy(change: GitCopyChange): Promise<CopiesReport>;
  runGitCopy(options?: { rebuild?: boolean }): Promise<CopiesReport>;
  newGitCopyKey(): Promise<CopiesReport>;
  /**
   * Połączenia serwera z dostawcami modeli: skąd jest klucz, czy działa subskrypcja i którędy idą zadania.
   * `fresh` każe serwerowi zapytać narzędzia od nowa. Każda zmiana oddaje stan po niej; klucza nie oddaje nic.
   */
  aiProviders(fresh?: boolean): Promise<AiProvidersReport>;
  changeAiProvider(provider: AiProvider, change: AiProviderChange): Promise<AiProvidersReport>;
  /** Zaczyna logowanie subskrypcji (`method`) albo je dokańcza adresem, na którym zatrzymała się przeglądarka (`callback`). */
  aiLogin(provider: AiProvider, step: { method: "code" | "browser" } | { callback: string }): Promise<AiProvidersReport>;
  cancelAiLogin(provider: AiProvider): Promise<AiProvidersReport>;
  aiLogout(provider: AiProvider): Promise<AiProvidersReport>;
  uploadBlob(blob: Blob, name: string): Promise<BlobRef>;
  blobUrl(sha: string): string;
  processCapture(captureId: string): Promise<void>;
  proofread(workId: string, text: string): Promise<ProofreadResult>;
  define(word: string, context: string): Promise<DefinitionResult>;
  /**
   * Ocena spójności. `withShelf` dokłada inne teksty zbioru; `preceding` (rozdział książki sprawdzany w serii)
   * prosi serwer o tło z rozdziałów stojących przed nim w książce, a odpowiedź mówi wtedy w `context`, co poszło.
   */
  coherence(workId: string, text: string, focus: string | null, withShelf: boolean, preceding?: boolean): Promise<CoherenceResult>;
  /** Pytanie o tekst; `history` to wcześniejsze pytania i odpowiedzi tej samej rozmowy, które mają pójść razem z nim. */
  ask(workId: string, text: string, question: string, history?: Exchange[]): Promise<AskResult>;
  /**
   * Pytanie do całej biblioteki; `shelves` zawęża je do wskazanych zbiorów. `history` to wcześniejsza część
   * rozmowy przy dopytaniu: pytania, odpowiedzi i miejsca źródeł, bez treści tekstów.
   */
  askLibrary(question: string, shelves: string[] | null, history?: LibraryExchange[]): Promise<LibraryAnswer>;
  /** Propozycja tytułu, streszczenia i etykiet dla tekstu; niczego nie zapisuje. */
  describe(workId: string, text: string): Promise<DetailsProposal>;
}

export class BackendError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

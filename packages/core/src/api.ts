import type { AiChannel, AiProvider } from "./assistant.ts";
import type { AnyDraftEvent, Origin, StoredEvent } from "./events.ts";
import type { ContextSummary } from "./preceding.ts";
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
  /**
   * `model` to model domyślny, `providers` — firmy, do których serwer ma klucz. Serwer sprzed modeli OpenAI
   * nie podaje `providers`: ma wtedy najwyżej klucz Anthropic.
   */
  ai: {
    available: boolean;
    model: string;
    providers?: readonly AiProvider[];
    /** Którędy idą zadania do każdej z połączonych firm: kluczem API czy przez subskrypcję. Starszy serwer zna tylko klucze. */
    channels?: Partial<Record<AiProvider, AiChannel>>;
  };
  transcription: { available: boolean; engine: string };
}

/** Logowanie subskrypcji w toku albo powód, dla którego ostatnie się nie udało. */
export interface AiLogin {
  phase: "waiting" | "failed";
  /** `code`: autor wpisuje kod na stronie dostawcy; `browser`: wkleja adres, na którym przeglądarka się zatrzymała. */
  method?: "code" | "browser";
  url?: string;
  code?: string;
  message?: string;
}

/** Jedno okno limitu planu: jaka jego część jest zużyta i kiedy liczy się od nowa. */
export interface AiLimitWindow {
  /** Długość okna w minutach (300 to pięć godzin, 10080 to tydzień), o ile narzędzie ją podaje. */
  minutes?: number;
  /** Zużyta część okna w procentach, od 0 do 100. */
  used: number;
  /** Chwila, w której okno zaczyna się od nowa. */
  resetsAt?: string;
}

/**
 * Limit planu subskrypcji, tak jak podało go narzędzie firmy. Codex odpowiada na pytanie o limit, Claude Code
 * mówi o nim tylko przy okazji prośby, więc `at` (kiedy serwer poznał ten stan) bywa dawne.
 */
export interface AiLimits {
  at: string;
  windows: AiLimitWindow[];
  /** Limit jest wyczerpany: prośby nie przejdą, dopóki okno się nie odnowi. */
  reached?: boolean;
}

/** Subskrypcja autora w narzędziu firmy zainstalowanym na serwerze (Claude Code, Codex). */
export interface AiSubscriptionStatus {
  /** Czy serwer znalazł narzędzie i w jakiej wersji. */
  installed: boolean;
  version?: string;
  signedIn: boolean;
  /** Konto i plan, o ile narzędzie je podaje. */
  account?: string;
  plan?: string;
  /** Czy logowanie da się poprowadzić z aplikacji. */
  canSignIn: boolean;
  /**
   * Polecenia dla terminala serwera, gdy logowania z aplikacji prowadzić nie wolno. `as` to konto, na którym działa
   * serwer, gdy polecenie samo się na nie przełącza: logowanie zrobione z innego konta zostawia pliki, których
   * serwer nie przeczyta.
   */
  commands?: { signIn: string; signOut: string; as?: string };
  login?: AiLogin;
  /** Limit planu, o ile serwer go zna. */
  limits?: AiLimits;
}

/** Stan połączenia z modelami jednej firmy, dla Ustawień. Klucza ani żetonów logowania tu nie ma. */
export interface AiProviderStatus {
  provider: AiProvider;
  /** Skąd serwer ma klucz API (`app`: wpisany w aplikacji, `env`: ze zmiennych serwera) i końcówka wpisanego, do rozpoznania. */
  /**
   * `noFunds`: chwila, w której firma ostatnio odmówiła prośbie wysłanej tym kluczem z powodu braku środków albo
   * limitu wydatków konta; znika po pierwszej prośbie, która przeszła. Samego salda żadna z firm kluczowi nie podaje.
   */
  key: { source: "app" | "env" | null; hint?: string; noFunds?: string };
  subscription: AiSubscriptionStatus;
  /** Którędy zadania idą teraz; `null`, gdy firma nie jest połączona. */
  channel: AiChannel | null;
  /** Wybór autora, gdy działa i klucz, i subskrypcja; bez wyboru zadania idą kluczem. */
  prefer?: AiChannel;
}

export interface AiProvidersReport {
  providers: AiProviderStatus[];
}

/** Zmiana połączenia z jedną firmą: pole pominięte zostaje, jakie było, `null` zdejmuje klucz albo wybór. */
export interface AiProviderChange {
  apiKey?: string | null;
  prefer?: AiChannel | null;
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

/** Rodzaj pliku załącznika: zdjęcie, nagranie albo plik innego rodzaju (zdarza się po imporcie). */
export type AttachmentKind = "photo" | "recording" | "other";

/**
 * Co dziś wskazuje na plik załącznika: zapisek czekający w Zebranych, zapisek odłożony do tekstu (plik jest
 * wtedy oryginałem tekstu), zapisek odrzucony, sama treść tekstu albo zapisku (obraz wstawiony przez import),
 * okładka książki (`Shelf.cover` albo okładka, którą pamięta migawka: `BookSnapshot.cover`) albo nic. Plik, na który wskazuje kilka rzeczy naraz (kartki serii zdjęć
 * należą do kilku zapisków), liczy się raz, pod pierwszym z tych stanów w podanej tu kolejności.
 */
export type AttachmentState = "waiting" | "filed" | "discarded" | "text" | "cover" | "loose";

export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["photo", "recording", "other"];
export const ATTACHMENT_STATES: readonly AttachmentState[] = ["waiting", "filed", "discarded", "text", "cover", "loose"];

/** Liczba plików i ich łączny rozmiar w bajtach. */
export interface StorageShare {
  files: number;
  bytes: number;
}

/**
 * Ile miejsca zajmuje biblioteka na serwerze. Same liczby: serwer niczego na ich podstawie nie usuwa.
 */
export interface StorageReport {
  /** Baza z dziennikiem zdarzeń: rozmiar jej plików na dysku, liczba zdarzeń i ile z nich to wersje tekstów. */
  log: { bytes: number; events: number; revisions: number };
  /** Załączniki, o których wie baza, każdy plik raz; grupy bez plików są pominięte. */
  attachments: (StorageShare & { kind: AttachmentKind; state: AttachmentState })[];
  /**
   * Katalog załączników na dysku w porównaniu z bazą: ilu plików z bazy w nim brakuje (`missing`) i co leży w nim
   * ponad to, o czym baza wie (`stray`: przerwany zapis albo plik po odtworzeniu starszej bazy).
   */
  files: { missing: number; stray: StorageShare };
  /** Dysk, na którym leżą dane serwera; `null`, gdy system tego nie podaje. */
  disk: { free: number; total: number } | null;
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
  /**
   * Co poszło do Claude jako tło, gdy rozdział książki oceniano razem z tym, co stoi przed nim: ile
   * rozdziałów w całości, ile jako streszczenie autora i ilu zabrakło. Serwer sprzed tej zmiany pola nie
   * zwraca i tła rozdziałów nie dokłada, więc aplikacja wie, że ocena ich nie uwzględnia.
   */
  context?: ContextSummary;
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

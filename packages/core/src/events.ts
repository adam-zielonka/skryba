/**
 * Dziennik zdarzeń Skryby.
 *
 * Każda zmiana w bibliotece jest jednym zdarzeniem dopisanym do dziennika.
 * Stan (utwory, zapiski) powstaje przez złożenie zdarzeń funkcją `apply`,
 * tak samo na serwerze i w przeglądarce. Historia zmian utworu to po prostu
 * jego zdarzenia `work.created` i `work.revised`.
 */

import type { AiPrefs } from "./assistant.ts";

/**
 * Skąd wzięła się dana wersja tekstu. `move` to treść przeniesiona między tekstami (podział tekstu,
 * wycięty fragment, dołączony tekst): słowa zmieniły miejsce, nikt ich nie napisał, więc statystyki
 * ich nie liczą, tak jak przywrócenia starej wersji.
 */
export type Origin = "editor" | "import" | "capture" | "ai" | "restore" | "move";

export type CaptureKind = "text" | "photo" | "audio";

/** Rodzaj zbioru: książka (uporządkowany rękopis), dziennik (wpisy z datą) albo luźna teczka. */
export type ShelfKind = "book" | "journal" | "collection";

/** Etap pracy nad tekstem. */
export type WorkStatus = "idea" | "draft" | "revision" | "done";

/** Miejsce tekstu w książce: rękopis, notatki (postacie, miejsca, research) albo odłożone fragmenty. */
export type WorkRole = "manuscript" | "note" | "cut";

/** W czym liczy się limit długości tekstu: słowa, znaki ze spacjami albo strony znormalizowane (po 1800 znaków). */
export type LimitUnit = "words" | "chars" | "pages";

/** Limit długości jednego tekstu, na przykład z regulaminu konkursu. */
export interface WorkLimit {
  /** Słowa i znaki to liczba całkowita; strony mogą mieć jedno miejsce po przecinku. */
  count: number;
  unit: LimitUnit;
}

/** Karta w notatkach książki: o kim albo o czym jest notatka. Brak oznacza zwykłą notatkę. */
export type CardKind = "character" | "place";

/** Pozycja konspektu książki: rozdział (utwór) albo nagłówek części. */
export type OutlineItem = { work: string } | { part: string; id: string };

/** Pozycja osi czasu książki: rozdział i to, kiedy się dzieje, słowami autora. */
export interface TimelineItem {
  work: string;
  when?: string;
}
/**
 * Pozycja migawki książki: nagłówek części albo rozdział w wersji z tamtej chwili. Rozdział niesie
 * swój ówczesny tytuł i liczbę słów, bo tytuły nie mają historii, a tekst może potem trafić do kosza
 * albo do innego zbioru; treść zostaje w historii wersji i migawka tylko ją wskazuje.
 */
export type SnapshotItem =
  | { part: string; id: string }
  | {
      work: string;
      revision: string;
      title: string;
      words: number;
      /** Odcisk treści (`textDigest`): mówi bez sieci, czy rozdział ma dziś tę samą treść, także pod inną wersją. */
      digest?: string;
    };

export interface ShelfGoal {
  words: number;
  /** Termin RRRR-MM-DD albo null, gdy cel nie ma terminu. */
  deadline: string | null;
}

/**
 * Szablon wpisu dziennika: nazwa, pod którą autor go wybiera, i treść (Markdown), od której wpis się zaczyna.
 * Identyfikator pozwala zmienić nazwę albo kolejność bez mylenia szablonów między urządzeniami.
 */
export interface EntryTemplate {
  id: string;
  name: string;
  text: string;
}

/** Granice szablonów jednego dziennika: te same w oknie szablonów i w `validate`. */
export const MAX_TEMPLATES = 24;
export const MAX_TEMPLATE_NAME = 80;
export const MAX_TEMPLATE_TEXT = 20_000;

/**
 * Pytanie dziennika: jedno zdanie autora, które dziennik pokazuje jako „pytanie na dziś”. Identyfikator pozwala
 * poprawić brzmienie bez mylenia pytań między urządzeniami.
 */
export interface JournalQuestion {
  id: string;
  text: string;
}

/** Granice pytań jednego dziennika: po jednym na każdy dzień roku, każde krótkie. */
export const MAX_QUESTIONS = 366;
export const MAX_QUESTION_TEXT = 300;

/**
 * Zakładka teczki: nazwa, pod którą autor trzyma część tekstów zbioru („Urodzinowe” w teczce „Życzenia”).
 * Tekst wskazuje zakładkę identyfikatorem, więc zmiana nazwy niczego nie przenosi.
 */
export interface ShelfTab {
  id: string;
  name: string;
}

/** Granice zakładek jednego zbioru: te same w oknie zakładek i w `validate`. */
export const MAX_TABS = 24;
export const MAX_TAB_NAME = 60;

/** Największy załącznik zapisku (zdjęcie albo nagranie), jaki przyjmuje serwer. */
export const MAX_BLOB_BYTES = 40 * 1024 * 1024;

export interface BlobRef {
  sha: string;
  mime: string;
  size: number;
  name: string;
}

/** Okładka książki: obraz w magazynie załączników serwera i jego wymiary w pikselach. */
export interface BookCover extends BlobRef {
  width: number;
  height: number;
}

/** Rodzaje obrazu okładki: te, które pokaże każdy czytnik EPUB. Urządzenie zapisuje okładkę jako JPEG. */
export const COVER_MIMES: readonly string[] = ["image/jpeg", "image/png"];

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
    status?: WorkStatus;
    role?: WorkRole;
    /** Godzina pisania, GG:MM — z kartki, z importu albo wpisana przez autora. */
    time?: string;
    /** Miejsce pisania, własnymi słowami autora (np. „Kraków, Planty”). */
    place?: string;
    /** Karta postaci albo miejsca (notatka książki). */
    card?: CardKind;
    /** Inne nazwy tego, o kim albo o czym jest karta: przezwisko, nazwisko, „pan Kowalski”. */
    aliases?: string[];
    /**
     * Treść początkowa nie jest pisaniem autora w tej chwili: to szablon wpisu albo pytanie na dziś, które
     * sam wybrał. Tekst ma ją od pierwszej wersji, ale ślad pisania jej nie liczy; liczy dopiero to, co autor
     * dopisze.
     */
    prefilled?: boolean;
    /** Zakładka teczki, w której tekst powstaje: identyfikator z listy `tabs` zbioru. */
    tab?: string;
  };
  "work.revised": {
    workId: string;
    revisionId: string;
    /** Wersja, na której autor pracował, zapisując tę. */
    baseRevisionId: string | null;
    text: string;
    origin: Origin;
    note?: string;
    /**
     * Czas pisania od poprzedniego zapisu z tego widoku edytora, w pełnych sekundach: tylko chwile, w których
     * autor naprawdę pisał (dłuższa przerwa się nie liczy). Niosą go wyłącznie wersje pisane w edytorze;
     * brak pola znaczy „nie mierzono”, nie „zero”.
     */
    seconds?: number;
  };
  "work.updated": {
    workId: string;
    title?: string;
    shelf?: string;
    date?: string | null;
    tags?: string[];
    status?: WorkStatus | null;
    /** Streszczenie w jednym–dwóch zdaniach: fiszka rozdziału. */
    synopsis?: string;
    role?: WorkRole;
    /** Godzina pisania, GG:MM; null ją usuwa. */
    time?: string | null;
    /** Miejsce pisania; null albo pusty tekst je usuwa. */
    place?: string | null;
    /** Limit długości tekstu; null go znosi. Niczego nie blokuje: edytor tylko pokazuje, ile zostało. */
    limit?: WorkLimit | null;
    /** Karta postaci albo miejsca; null robi z karty z powrotem zwykłą notatkę. */
    card?: CardKind | null;
    /** Inne nazwy z karty. Lista zastępuje poprzednią w całości; pusta je usuwa. */
    aliases?: string[];
    /**
     * Cel rozdziału w słowach; null go znosi. Osobne pole, nie odmiana limitu: limit jest sufitem, cel — metą,
     * i tekst może mieć oba. Liczy się tylko, gdy tekst jest rozdziałem rękopisu książki; poza nim czeka zapisany.
     */
    goal?: number | null;
    /**
     * Zakładka teczki (identyfikator z listy `tabs` zbioru); null zdejmuje tekst z zakładki. Liczy się tylko
     * w zbiorze, który taką zakładkę ma; w innym pole czeka przy tekście.
     */
    tab?: string | null;
  };
  "work.trashed": {
    workId: string;
    /**
     * Kosz tylko dla tekstu, w którym nadal niczego nie ma (`isBlankWork`). Tak sprząta po sobie
     * urządzenie, na którym autor założył pusty tekst i wyszedł; jeśli w tym czasie tekst dostał
     * treść na innym urządzeniu, zdarzenie niczego nie zmienia.
     */
    ifBlank?: boolean;
  };
  "work.untrashed": { workId: string };
  /** Serwer: dwie wersje powstały równolegle z tej samej podstawy. */
  "work.diverged": { workId: string; revisionId: string; otherRevisionId: string };
  "work.conflict-resolved": { workId: string };
  "revision.labeled": { workId: string; revisionId: string; label: string | null };
  /** Ustawienia zbioru; tworzy też pusty zbiór. Pola pominięte zostają bez zmian. */
  "shelf.set": {
    shelf: string;
    kind?: ShelfKind;
    description?: string;
    /** Nazwa koloru z palety interfejsu. */
    color?: string | null;
    /** Kolejność rozdziałów i nagłówki części (książka). */
    outline?: OutlineItem[];
    /**
     * Oś czasu fabuły (książka): rozdziały w kolejności, w jakiej się dzieją. Zapisuje się w całości,
     * jak konspekt, i od niego nie zależy; pusta lista zdejmuje oś.
     */
    timeline?: TimelineItem[];
    goal?: ShelfGoal | null;
    /** Autor i podtytuł na stronie tytułowej składanej książki. */
    author?: string;
    subtitle?: string;
    /**
     * Strony dodatkowe książki, w Markdownie: dedykacja i motto (ze źródłem) przed tekstem, posłowie i nota
     * o autorze po nim. Pusty napis usuwa stronę; granice długości są w `BOOK_PAGE_LIMIT`.
     */
    dedication?: string;
    motto?: string;
    mottoSource?: string;
    afterword?: string;
    aboutAuthor?: string;
    /** Okładka książki do pliku EPUB; `null` ją zdejmuje. Sam obraz leży w magazynie załączników. */
    cover?: BookCover | null;
    /** Szablony wpisu (dziennik), w kolejności, w jakiej autor je wybiera. Cała lista naraz; pusta zdejmuje szablony. */
    templates?: EntryTemplate[];
    /** Pytania dziennika, z których jedno jest każdego dnia „pytaniem na dziś”. Cała lista naraz; pusta zdejmuje pytania. */
    questions?: JournalQuestion[];
    /** Zakładki teczki, w kolejności, w jakiej stoją nad listą tekstów. Cała lista naraz; pusta zdejmuje zakładki. */
    tabs?: ShelfTab[];
  };
  "shelf.renamed": { from: string; to: string };
  /** Usuwa pusty zbiór. */
  "shelf.removed": { shelf: string };
  /**
   * Migawka książki: z których wersji rozdziałów, w jakiej kolejności i pod jakimi nagłówkami części
   * składał się rękopis w tej chwili. Notatki i teksty odłożone do niej nie wchodzą.
   */
  "snapshot.taken": {
    snapshotId: string;
    /** Nazwa książki w chwili migawki; pod nią migawka stoi też na stronie tytułowej. */
    shelf: string;
    name: string;
    items: SnapshotItem[];
    /** Podtytuł i autor ze strony tytułowej w tamtej chwili. */
    subtitle?: string;
    author?: string;
    /**
     * Strony dodatkowe książki z tamtej chwili (te, które miały treść) i jej okładka: plik złożony z migawki
     * ma je takie, jakie były, a nie dzisiejsze. Granice długości jak w `shelf.set` (`BOOK_PAGE_LIMIT`).
     */
    dedication?: string;
    motto?: string;
    mottoSource?: string;
    afterword?: string;
    aboutAuthor?: string;
    cover?: BookCover;
  };
  /**
   * Zmienia nazwę migawki albo zdejmuje ją z listy (`removed: true`); `removed: false` przywraca.
   * Pola pominięte zostają bez zmian. Dziennik trzyma oba zdarzenia, więc nic nie ginie.
   */
  "snapshot.updated": { snapshotId: string; name?: string; removed?: boolean };
  "capture.added": {
    captureId: string;
    kind: CaptureKind;
    text: string;
    blobs: BlobRef[];
    /** Seria zdjęć: wpisy z własną datą mają trafić do osobnych zapisków. */
    split?: boolean;
    /** Serwer: zapisek wydzielony z serii zdjęć innego zapisku; przychodzi już przepisany. */
    from?: string;
    /** Kiedy powstało nagranie wybrane z pliku: z jego metadanych, w czasie urządzenia autora. */
    recorded?: { date: string; time: string | null };
    /**
     * Nagranie podyktowane wprost do tego tekstu („Dyktuj do tekstu”). Miejsce wybrał już autor, więc serwer
     * nie pyta Claude o zbiór, a odłożenie takiego zapisku do tego tekstu nie jest przykładem decyzji autora.
     */
    into?: string;
  };
  "capture.text-set": {
    captureId: string;
    text: string;
    /**
     * Treść, którą autor miał przed sobą, zaczynając poprawkę. Gdy zapisek ma już inną (w międzyczasie
     * doszła np. przepisana kartka), poprawka jej nie zastępuje: to, co doszło, zostaje pod tekstem autora.
     */
    seen?: string;
  };
  /** Serwer: rozpoczęto przepisywanie zdjęcia lub nagrania. */
  "capture.processing": { captureId: string };
  /** Serwer: wynik przepisania zdjęcia lub nagrania. */
  "capture.transcribed": { captureId: string; text: string; engine: string };
  "capture.failed": { captureId: string; error: string };
  /**
   * Serwer: propozycja, co zrobić z zapiskiem — odczytana z kartki data i godzina
   * pisania oraz zbiór i tytuł dobrane do treści. Autor może ją przyjąć albo zmienić.
   */
  "capture.suggested": {
    captureId: string;
    /** Nazwa istniejącego zbioru albo null, gdy żaden nie pasuje. */
    shelf: string | null;
    title: string;
    /** Data zapisana przez autora na kartce, RRRR-MM-DD. */
    date: string | null;
    /** Godzina zapisana na kartce, GG:MM. */
    time: string | null;
    /** Jedno zdanie uzasadnienia wyboru zbioru. */
    reason: string;
  };
  "capture.filed": { captureId: string; workId: string };
  "capture.discarded": { captureId: string };
  /** Odrzucony zapisek wraca do Zebranych. */
  "capture.restored": { captureId: string };
  /** Ustawienia wspólne dla wszystkich urządzeń autora. Pola pominięte zostają bez zmian. */
  "prefs.set": {
    /** Ile słów dziennie autor chce pisać; null wyłącza cel. */
    dailyGoal?: number | null;
    /** Ile słów autor chce napisać w tygodniu, od poniedziałku do niedzieli; null wyłącza cel. */
    weeklyGoal?: number | null;
    /** Ile słów autor chce napisać w miesiącu kalendarzowym; null wyłącza cel. */
    monthlyGoal?: number | null;
    /**
     * Dni tygodnia, w które autor nie planuje pisać: 0 to poniedziałek, 6 niedziela. Całość zastępuje
     * poprzedni wybór; null albo pusta lista znosi dni wolne. Przynajmniej jeden dzień zostaje na pisanie.
     */
    freeDays?: number[] | null;
    /**
     * Miesięczny próg wydatków na Claude w dolarach, tak jak koszt w `ai.used`; null go wyłącza.
     * To ostrzeżenie, nie blokada: serwer niczego z jego powodu nie odmawia.
     */
    aiBudget?: number | null;
    /**
     * Model i głębokość rozumowania Claude. Całość zastępuje poprzedni wybór;
     * null wraca do modelu z konfiguracji serwera i namysłu dobranego do zadania.
     */
    ai?: AiPrefs | null;
    /**
     * Kilka zdań o autorze i jego pisaniu, które serwer dołącza do próśb do modelu zamiast zdań ze swojej
     * konfiguracji (`SKRYBA_AUTHOR_NOTE`). null albo pusty napis wraca do zdań serwera.
     */
    authorNote?: string | null;
  };
  /** Serwer: zużycie kredytów API przez jedną operację. */
  "ai.used": {
    kind: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
    /**
     * Prośba poszła przez subskrypcję autora, więc `costUsd` jest zerem: tyle kosztowałaby według cennika API.
     * To miara zużycia, nie wydatek: do kosztu i progu wydatków się nie liczy.
     */
    worthUsd?: number;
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
  "shelf.set",
  "shelf.renamed",
  "shelf.removed",
  "snapshot.taken",
  "snapshot.updated",
  "prefs.set",
  "capture.added",
  "capture.text-set",
  "capture.filed",
  "capture.discarded",
  "capture.restored",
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

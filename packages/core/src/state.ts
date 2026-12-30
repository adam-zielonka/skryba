import type { AnyDraftEvent, BlobRef, BookCover, CaptureKind, EntryTemplate, EventPayloads, EventType, JournalQuestion, Origin, OutlineItem, ShelfGoal, ShelfKind, SnapshotItem, WorkLimit, WorkRole, WorkStatus } from "./events.ts";
import type { CardKind, ShelfTab, TimelineItem } from "./events.ts";
import { type AiPrefs, aiPrefsError, cleanAiPrefs } from "./assistant.ts";
import { CARD_KINDS, MAX_ALIAS, MAX_ALIASES, cleanAliases, isAliasList } from "./cards.ts";
import { CLIENT_EVENT_TYPES, COVER_MIMES, MAX_QUESTIONS, MAX_QUESTION_TEXT, MAX_TABS, MAX_TAB_NAME, MAX_TEMPLATES, MAX_TEMPLATE_NAME, MAX_TEMPLATE_TEXT } from "./events.ts";
import { BOOK_PAGES, BOOK_PAGE_LIMIT, BOOK_PAGE_NAME, type BookPages, bookPages } from "./pages.ts";
import { chapterGoalError, countWords, isBlankWork, isClockTime, isIsoDate, isIsoInstant, limitError, questionLine, rememberWords, wordsOf } from "./text.ts";
import { tabLine } from "./tabs.ts";
import { MAX_TIMELINE, MAX_WHEN, cleanTimeline, onTimeline } from "./timeline.ts";

export interface Work {
  id: string;
  title: string;
  shelf: string;
  date: string | null;
  tags: string[];
  /** Bieżąca treść (Markdown). */
  text: string;
  headRevisionId: string;
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  trashed: boolean;
  source?: string;
  status?: WorkStatus;
  synopsis?: string;
  /** Miejsce w książce; brak oznacza rękopis. */
  role?: WorkRole;
  /** Godzina pisania, GG:MM. */
  time?: string;
  /** Miejsce pisania. */
  place?: string;
  /** Limit długości, do którego autor chce się zmieścić. */
  limit?: WorkLimit;
  /** Karta postaci albo miejsca. Kartą jest tylko notatka książki (`cardKindOf`); w innym miejscu pole czeka. */
  card?: CardKind;
  /** Inne nazwy z karty; zostają przy tekście także wtedy, gdy przestaje być kartą. */
  aliases?: string[];
  /** Cel rozdziału w słowach. Zostaje przy tekście także wtedy, gdy ten przestaje być rozdziałem (`chapterGoalOf`). */
  goal?: number;
  /** Zakładka teczki. Liczy się tylko w zbiorze, który zakładkę o tym identyfikatorze ma (`tabOf`); w innym pole czeka. */
  tab?: string;
  /** Ustawione, gdy dwa urządzenia zapisały różne wersje z tej samej podstawy. */
  conflict?: { revisionId: string; otherRevisionId: string };
}

export type CaptureStatus = "new" | "processing" | "ready" | "failed" | "filed" | "discarded";

/** Propozycja odłożenia zapisku: co wyczytano z kartki i dokąd pasuje treść. */
export interface CaptureSuggestion {
  shelf: string | null;
  title: string;
  date: string | null;
  time: string | null;
  reason: string;
}

export interface Capture {
  id: string;
  kind: CaptureKind;
  text: string;
  blobs: BlobRef[];
  status: CaptureStatus;
  error?: string;
  engine?: string;
  workId?: string;
  suggestion?: CaptureSuggestion;
  /** Autor prosił o rozdzielenie wpisów z różnych dni na osobne zapiski. */
  split?: boolean;
  /** Zapisek, z którego serii zdjęć ten został wydzielony. */
  from?: string;
  /** Kiedy powstało nagranie (RRRR-MM-DD i GG:MM), jeśli plik to mówi; propozycja daty wpisu. */
  recorded?: { date: string; time: string | null };
  /** Tekst, do którego autor dyktował to nagranie. Zapisek zostaje zwykłym zapiskiem, gdy treść tam nie trafi. */
  into?: string;
  at: string;
  device: string;
}

export interface UsageMonth {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

/**
 * Ustawienia zbioru. Zbiór bez ustawień też istnieje, dopóki ma choć jeden tekst.
 * Strony dodatkowe książki (`BookPages`) są tu tylko wtedy, gdy mają treść.
 */
export interface Shelf extends BookPages {
  name: string;
  kind?: ShelfKind;
  description?: string;
  color?: string;
  outline?: OutlineItem[];
  /** Oś czasu fabuły: rozdziały w kolejności, w jakiej się dzieją; nie ma jej, dopóki autor niczego na niej nie postawił. */
  timeline?: TimelineItem[];
  goal?: ShelfGoal;
  author?: string;
  subtitle?: string;
  /** Okładka książki do pliku EPUB. */
  cover?: BookCover;
  /** Szablony wpisu dziennika; pola nie ma, gdy lista jest pusta. */
  templates?: EntryTemplate[];
  /** Pytania dziennika, każde jednym wierszem; pola nie ma, gdy lista jest pusta. */
  questions?: JournalQuestion[];
  /** Zakładki teczki; pola nie ma, gdy lista jest pusta. Zostają przy zbiorze, który przestał być teczką. */
  tabs?: ShelfTab[];
  createdAt: string;
}

/**
 * Migawka książki: zapis tego, z których wersji rozdziałów składał się rękopis w jednej chwili.
 * To nie jest migawka biblioteki, którą serwer podaje urządzeniom (`Snapshot` w `api.ts`).
 */
export interface BookSnapshot {
  id: string;
  /** Książka, do której migawka należy; idzie za zmianą nazwy zbioru. */
  shelf: string;
  /** Tytuł książki z chwili migawki: zostaje, gdy książka zmieni nazwę. */
  title: string;
  name: string;
  /** Chwila migawki na urządzeniu autora. */
  at: string;
  items: SnapshotItem[];
  /** Liczba rozdziałów i słów, policzona z pozycji. */
  chapters: number;
  words: number;
  subtitle?: string;
  author?: string;
  /** Strony dodatkowe książki z chwili migawki: tylko te, które miały treść. */
  dedication?: string;
  motto?: string;
  mottoSource?: string;
  afterword?: string;
  aboutAuthor?: string;
  /** Okładka książki z chwili migawki. Magazyn załączników niczego nie usuwa, więc wskazanie zostaje ważne. */
  cover?: BookCover;
  /** Zdjęta z listy. Zdarzenia zostają w dzienniku, a `snapshot.updated` może ją przywrócić. */
  removed?: boolean;
}

/** Ślad pisania: zmiana liczby słów jednego tekstu, na jednym urządzeniu, w jednej godzinie. */
export interface ActivityEntry {
  /** Godzina w czasie uniwersalnym, RRRR-MM-DDTGG; na czas lokalny przelicza ją widok. */
  hour: string;
  workId: string;
  device: string;
  origin: Origin;
  /** Suma przyrostów i ubytków słów między kolejnymi zapisami. */
  added: number;
  removed: number;
  saves: number;
  /** Czas pisania w edytorze, w sekundach. Brak pola znaczy, że w tej godzinie nikt go nie mierzył. */
  seconds?: number;
}

/** Zużycie API w jednej godzinie, w podziale na rodzaj pomocy i model. */
export interface AiEntry {
  hour: string;
  kind: string;
  model: string;
  calls: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  /** Równowartość próśb wysłanych przez subskrypcję według cennika API; brak pola to zero. */
  worthUsd?: number;
}

/** Ustawienia autora wspólne dla wszystkich urządzeń. */
export interface Prefs {
  dailyGoal?: number;
  /** Cel na tydzień (od poniedziałku) i na miesiąc kalendarzowy, w słowach. */
  weeklyGoal?: number;
  monthlyGoal?: number;
  /** Dni tygodnia bez planowanego pisania, rosnąco: 0 to poniedziałek, 6 niedziela. Brak pola: nie ma dni wolnych. */
  freeDays?: number[];
  /** Miesięczny próg wydatków na Claude w dolarach, z dokładnością do centa. Brak pola: progu nie ma. */
  aiBudget?: number;
  /** Wybór modelu i namysłu Claude; brak oznacza ustawienia domyślne. */
  ai?: AiPrefs;
  /** Zdania o autorze dołączane do próśb do modelu; brak pola: obowiązują zdania z konfiguracji serwera. */
  authorNote?: string;
}

export interface Library {
  works: Record<string, Work>;
  shelves: Record<string, Shelf>;
  captures: Record<string, Capture>;
  /** Zużycie API w podziale na miesiące, klucz RRRR-MM. */
  usage: Record<string, UsageMonth>;
  /** Ślad pisania: miesiąc (RRRR-MM, czas uniwersalny) → wpisy. Z niego powstają statystyki. */
  activity: Record<string, Record<string, ActivityEntry>>;
  /** Zużycie API godzina po godzinie, ułożone jak `activity`. */
  aiLog: Record<string, Record<string, AiEntry>>;
  prefs: Prefs;
  /** Migawki książek, także te zdjęte z listy (`removed`). */
  snapshots: Record<string, BookSnapshot>;
}

export function emptyLibrary(): Library {
  return { works: {}, shelves: {}, captures: {}, usage: {}, activity: {}, aiLog: {}, prefs: {}, snapshots: {} };
}

/**
 * Wpis rekordu pod kluczem, który przyszedł z zewnątrz (zdarzenie, adres strony). Zwykłe `rekord[klucz]`
 * znajduje też to, co każdy obiekt dziedziczy (`constructor`, `__proto__`, `toString`): taki „wpis”
 * przeszedłby sprawdzenie „czy istnieje”, a potem zepsuł bibliotekę na każdym urządzeniu.
 */
export function entryOf<T>(record: Record<string, T>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Nazwa, którą dziedziczy każdy obiekt: nie może być identyfikatorem ani nazwą zbioru. */
function isInherited(key: string): boolean {
  return key in Object.prototype;
}

/** Godzina zdarzenia w czasie uniwersalnym; znaczniki ze strefą (np. z historii Gita) są przeliczane. */
function hourOf(at: string): string {
  if (at.endsWith("Z") && /^\d{4}-\d{2}-\d{2}T\d{2}/.test(at)) return at.slice(0, 13);
  const time = Date.parse(at);
  return Number.isNaN(time) ? at.slice(0, 13) : new Date(time).toISOString().slice(0, 13);
}

/** Najdłuższy czas pisania, jaki niesie jedna wersja: doba. */
export const MAX_WRITING_SECONDS = 86_400;

/**
 * Czas pisania z wersji, tak jak wchodzi do śladu. Liczy się tylko przy wersji pisanej w edytorze: import,
 * zapisek, poprawka Claude i przywrócona wersja nie są chwilą pisania, choćby zdarzenie niosło to pole.
 * Dziennik sprzed tej wersji serwera mógł przyjąć dowolną wartość, więc zła liczy się jak brak.
 */
function writingSeconds(origin: Origin, seconds: unknown): number {
  if (origin !== "editor" || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 1) return 0;
  return Math.min(MAX_WRITING_SECONDS, Math.floor(seconds));
}

/**
 * Rekordy założone w trwającym `replay`. Nikt poza nim ich jeszcze nie widział, więc następne zdarzenie
 * tej samej partii wolno wpisać do nich w miejscu, zamiast kopiować cały rekord. Poza `replay` zbioru nie ma
 * i każda zmiana daje nowy rekord, jak zawsze.
 */
let fresh: WeakSet<object> | null = null;

/**
 * Rekord z wpisem pod kluczem. Zwykle kopia: przekazany rekord zostaje, jaki był. W trakcie `replay` rekord,
 * który sam powstał w tej partii, dostaje wpis w miejscu. Kolejność kluczy wychodzi w obu drogach ta sama
 * (znany klucz zostaje na miejscu, nowy staje na końcu). `__proto__` zawsze idzie kopią: przypisanie w miejscu
 * zmieniłoby prototyp rekordu, zamiast dopisać wpis, a dawny dziennik może taki identyfikator nieść.
 */
function put<T>(record: Record<string, T>, key: string, value: T): Record<string, T> {
  if (fresh?.has(record) && key !== "__proto__") {
    record[key] = value;
    return record;
  }
  const next = { ...record, [key]: value };
  fresh?.add(next);
  return next;
}

function withActivity(lib: Library, event: AnyDraftEvent, workId: string, origin: Origin, delta: number, seconds = 0): Library["activity"] {
  const hour = hourOf(event.at);
  const month = hour.slice(0, 7);
  const key = `${hour}|${workId}|${event.device}|${origin}`;
  const bucket = entryOf(lib.activity, month) ?? {};
  const prev = bucket[key] ?? { hour, workId, device: event.device, origin, added: 0, removed: 0, saves: 0 };
  const next: ActivityEntry = {
    ...prev,
    added: prev.added + Math.max(0, delta),
    removed: prev.removed + Math.max(0, -delta),
    saves: prev.saves + 1,
    ...(seconds > 0 ? { seconds: (prev.seconds ?? 0) + seconds } : {}),
  };
  return put(lib.activity, month, put(bucket, key, next));
}

export const MAX_TEXT = 2_000_000;
/** Najdłuższy tytuł tekstu, nazwa zbioru, etykieta i nazwa miejsca. */
export const MAX_TITLE = 300;
const MAX_NOTE = 4000;
const MAX_ID = 200;
const MAX_BLOBS = 500;
const MAX_TAGS = 500;
/** Największy cel dzienny oraz tygodniowy i miesięczny, w słowach. */
export const MAX_DAILY_GOAL = 100_000;
export const MAX_GOAL = 1_000_000;
/** Granice miesięcznego progu wydatków na Claude, w dolarach. */
export const MIN_AI_BUDGET = 0.01;
export const MAX_AI_BUDGET = 100_000;
/** Najdłuższe „o autorze”: kilka zdań, które idą z prośbami do modelu. */
export const MAX_AUTHOR_NOTE = 600;
/** Zdania o autorze w postaci, w jakiej trzyma je biblioteka i dostaje model: jeden akapit. */
export const cleanAuthorNote = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_AUTHOR_NOTE) : "");
/** Najdłuższy konspekt i najdłuższa lista pozycji migawki. */
const MAX_OUTLINE = 5000;
const KINDS: readonly string[] = ["book", "journal", "collection"];
const STATUSES: readonly string[] = ["idea", "draft", "revision", "done"];
const ROLES: readonly string[] = ["manuscript", "note", "cut"];
const ORIGINS: readonly string[] = ["editor", "import", "capture", "ai", "restore", "move"];
const BAD_ALIASES = `Inne nazwy: najwyżej ${MAX_ALIASES}, każda do ${MAX_ALIAS} znaków.`;

function shelfExists(lib: Library, name: string): boolean {
  return Boolean(entryOf(lib.shelves, name)) || Object.values(lib.works).some((w) => w.shelf === name);
}

/** Identyfikator tekstu, wersji albo zapisku: niepusty, niedługi i nie nazwa odziedziczona po Object. */
function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID && !isInherited(value);
}

function isString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

/** Pole nieobowiązkowe: nieobecne albo napis nie dłuższy niż `max`. */
function isOptionalString(value: unknown, max: number): boolean {
  return value === undefined || isString(value, max);
}

/**
 * Lista ustawień zbioru (szablony, pytania, zakładki) taka, jaką da się bezpiecznie odtworzyć. `validate` pilnuje
 * jej u wejścia, ale serwer sprzed tych pól przyjmował je bez sprawdzania, a `apply` odtwarza także jego
 * dziennik zdarzeń: lista o złej postaci nie zmienia wtedy niczego, zamiast zatrzymać odtwarzanie.
 */
function settingsList<T extends { id: string }>(value: unknown, fields: readonly (keyof T & string)[]): T[] | null {
  if (!Array.isArray(value)) return null;
  for (const item of value) {
    if (item === null || typeof item !== "object") return null;
    if (fields.some((field) => typeof (item as Record<string, unknown>)[field] !== "string")) return null;
  }
  return value as T[];
}

/** Nazwa zbioru w tekście: może być pusta (tekst bez zbioru), ale nie może psuć rekordu zbiorów. */
function isShelfName(value: unknown): value is string {
  return isString(value, MAX_TITLE) && !isInherited(value);
}

function isBlobRef(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.sha === "string" &&
    /^[0-9a-f]{64}$/.test(b.sha) &&
    isString(b.mime, MAX_TITLE) &&
    isString(b.name, 1000) &&
    typeof b.size === "number" &&
    Number.isFinite(b.size) &&
    b.size >= 0
  );
}

/** Bok obrazu w pikselach: liczba całkowita w granicach, w których obraz da się jeszcze pokazać. */
const isSide = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 30_000;

/** Okładka książki: obraz z magazynu załączników w rodzaju, który pokaże każdy czytnik, z wymiarami. */
function isBookCover(value: unknown): boolean {
  if (!isBlobRef(value)) return false;
  const c = value as Record<string, unknown>;
  return COVER_MIMES.includes(c.mime as string) && isSide(c.width) && isSide(c.height);
}

/** Pozycja migawki książki: nagłówek części albo rozdział ze wskazaną wersją, tytułem i liczbą słów. */
function isSnapshotItem(value: unknown): value is SnapshotItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if ("work" in item) {
    return isId(item.work) && isId(item.revision) && isString(item.title, MAX_TITLE) && Number.isSafeInteger(item.words) && (item.words as number) >= 0 && isOptionalString(item.digest, MAX_ID);
  }
  return isString(item.part, MAX_TITLE) && isString(item.id, MAX_ID);
}

/** Nazwa migawki: niepusta i nie dłuższa niż tytuł. */
function isSnapshotName(value: unknown): value is string {
  return isString(value, MAX_TITLE) && value.trim().length > 0;
}

/**
 * Książka, do której trafia migawka. Zwykle ta ze zdarzenia. Gdy takiego zbioru już nie ma (inne
 * urządzenie zmieniło nazwę książki, zanim migawka zrobiona bez sieci dotarła na serwer), migawka
 * idzie tam, gdzie są dziś jej rozdziały: inaczej nie byłoby jej na żadnej liście.
 */
function snapshotShelf(lib: Library, p: EventPayloads["snapshot.taken"]): string {
  if (shelfExists(lib, p.shelf)) return p.shelf;
  for (const item of p.items) {
    const work = "work" in item ? entryOf(lib.works, item.work) : undefined;
    if (work?.shelf) return work.shelf;
  }
  return p.shelf;
}

/**
 * Sprawdza, czy zdarzenie ma sens w danym stanie biblioteki.
 * Zwraca opis błędu po polsku albo null, gdy zdarzenie można dopisać.
 *
 * Dziennik jest tylko do dopisywania, więc to jedyna zapora: co tu przejdzie, zostaje na zawsze
 * i musi dać się złożyć przez `apply` na serwerze i w każdej przeglądarce. Dlatego sprawdzany jest
 * kształt każdego pola, które `apply` albo widoki biorą bez pytania.
 */
export function validate(lib: Library, event: AnyDraftEvent, fromClient: boolean): string | null {
  if (fromClient && !CLIENT_EVENT_TYPES.has(event.type as EventType)) {
    return `Zdarzenia „${event.type}” nie można wysłać z przeglądarki.`;
  }
  if (!isString(event.id, MAX_ID) || !event.id || !isString(event.device, MAX_ID) || !event.device || !isIsoInstant(event.at)) {
    return "Zdarzenie nie ma identyfikatora, urządzenia albo poprawnej daty.";
  }
  if (typeof event.payload !== "object" || event.payload === null) return "Zdarzenie nie ma treści.";
  const text = (event.payload as { text?: unknown }).text;
  if (text !== undefined && (typeof text !== "string" || text.length > MAX_TEXT)) {
    return "Tekst jest za długi albo ma zły format.";
  }
  switch (event.type) {
    case "work.created": {
      const p = event.payload;
      if (!isId(p.workId) || !isId(p.revisionId)) return "Brak identyfikatora tekstu lub wersji.";
      if (entryOf(lib.works, p.workId)) return "Tekst o tym identyfikatorze już istnieje.";
      if (typeof p.text !== "string") return "Tekst jest za długi albo ma zły format.";
      if (typeof p.title !== "string" || p.title.length > MAX_TITLE) return "Zły tytuł.";
      if (!isShelfName(p.shelf)) return "Zła nazwa zbioru.";
      if (p.date !== null && !isIsoDate(p.date)) return "Zła data tekstu: ma mieć postać RRRR-MM-DD i istnieć w kalendarzu.";
      if (!ORIGINS.includes(p.origin)) return "Nieznane pochodzenie wersji.";
      if (!isOptionalString(p.note, MAX_NOTE) || !isOptionalString(p.source, MAX_NOTE)) return "Za długi opis wersji albo źródła.";
      if (p.status !== undefined && !STATUSES.includes(p.status)) return "Nieznany etap pracy.";
      if (p.role !== undefined && !ROLES.includes(p.role)) return "Nieznane miejsce w książce.";
      if (p.time !== undefined && !isClockTime(p.time)) return "Godzina ma postać GG:MM.";
      if (p.place !== undefined && (typeof p.place !== "string" || p.place.length > MAX_TITLE)) return "Za długa nazwa miejsca.";
      if (p.card !== undefined && !CARD_KINDS.includes(p.card)) return "Nieznany rodzaj karty.";
      if (p.aliases !== undefined && !isAliasList(p.aliases)) return BAD_ALIASES;
      if (p.prefilled !== undefined && typeof p.prefilled !== "boolean") return "Zły znacznik treści początkowej.";
      // Sam identyfikator: zakładka mogła tymczasem zniknąć albo dopiero czeka w kolejce innego urządzenia.
      if (p.tab !== undefined && !isId(p.tab)) return "Zły identyfikator zakładki.";
      return null;
    }
    case "work.revised": {
      const p = event.payload;
      const work = entryOf(lib.works, p.workId);
      if (!work) return "Nie ma takiego tekstu.";
      if (!isId(p.revisionId)) return "Brak identyfikatora wersji.";
      // Wersja o identyfikatorze już zajętym zastąpiłaby tamtą w historii; serwer sprawdza to dla całej historii.
      if (p.revisionId === work.headRevisionId) return "Wersja o tym identyfikatorze już istnieje.";
      if (typeof p.text !== "string") return "Tekst jest za długi albo ma zły format.";
      if (p.baseRevisionId !== null && p.baseRevisionId !== undefined && !isString(p.baseRevisionId, MAX_ID)) return "Zła wersja wyjściowa.";
      if (!ORIGINS.includes(p.origin)) return "Nieznane pochodzenie wersji.";
      if (!isOptionalString(p.note, MAX_NOTE)) return "Za długi opis wersji albo źródła.";
      // Pole wolno pominąć (starsze urządzenia, import, zapiski); odrzucana jest tylko wartość, która nie jest czasem.
      if (p.seconds !== undefined && !(Number.isInteger(p.seconds) && p.seconds >= 0 && p.seconds <= MAX_WRITING_SECONDS)) {
        return "Czas pisania to pełne sekundy, od 0 do 86 400.";
      }
      return null;
    }
    case "work.updated": {
      const p = event.payload;
      if (!entryOf(lib.works, p.workId)) return "Nie ma takiego tekstu.";
      if (p.title !== undefined && (typeof p.title !== "string" || p.title.length > MAX_TITLE)) return "Zły tytuł.";
      if (p.shelf !== undefined && !isShelfName(p.shelf)) return "Zła nazwa zbioru.";
      if (p.date !== undefined && p.date !== null && !isIsoDate(p.date)) return "Zła data tekstu: ma mieć postać RRRR-MM-DD i istnieć w kalendarzu.";
      if (p.tags !== undefined && !(Array.isArray(p.tags) && p.tags.length <= MAX_TAGS && p.tags.every((t) => isString(t, MAX_TITLE)))) {
        return "Złe etykiety.";
      }
      if (p.status !== undefined && p.status !== null && !STATUSES.includes(p.status)) return "Nieznany etap pracy.";
      if (p.synopsis !== undefined && (typeof p.synopsis !== "string" || p.synopsis.length > MAX_NOTE)) return "Za długie streszczenie.";
      if (p.role !== undefined && !ROLES.includes(p.role)) return "Nieznane miejsce w książce.";
      if (p.time !== undefined && p.time !== null && !isClockTime(p.time)) return "Godzina ma postać GG:MM.";
      if (p.place !== undefined && p.place !== null && (typeof p.place !== "string" || p.place.length > MAX_TITLE)) return "Za długa nazwa miejsca.";
      if (p.limit !== undefined && p.limit !== null) {
        const reason = limitError(p.limit);
        if (reason) return reason;
      }
      if (p.card !== undefined && p.card !== null && !CARD_KINDS.includes(p.card)) return "Nieznany rodzaj karty.";
      if (p.aliases !== undefined && !isAliasList(p.aliases)) return BAD_ALIASES;
      if (p.tab !== undefined && p.tab !== null && !isId(p.tab)) return "Zły identyfikator zakładki.";
      if (p.goal !== undefined && p.goal !== null) return chapterGoalError(p.goal);
      return null;
    }
    case "shelf.set": {
      const p = event.payload;
      if (typeof p.shelf !== "string" || !p.shelf.trim() || p.shelf.length > MAX_TITLE || isInherited(p.shelf)) return "Zła nazwa zbioru.";
      if (p.kind !== undefined && !KINDS.includes(p.kind)) return "Nieznany rodzaj zbioru.";
      for (const field of [p.description, p.author, p.subtitle]) {
        if (field !== undefined && (typeof field !== "string" || field.length > MAX_NOTE)) return "Za długi opis zbioru.";
      }
      for (const page of BOOK_PAGES) {
        const text = p[page];
        if (text !== undefined && (typeof text !== "string" || text.length > BOOK_PAGE_LIMIT[page])) return `Strona książki „${BOOK_PAGE_NAME[page]}” jest za długa albo ma zły format.`;
      }
      if (p.color !== undefined && p.color !== null && !isString(p.color, MAX_TITLE)) return "Zły kolor zbioru.";
      if (p.cover !== undefined && p.cover !== null && !isBookCover(p.cover)) return "Okładka książki musi być obrazem JPEG albo PNG.";
      if (p.outline !== undefined) {
        if (!Array.isArray(p.outline) || p.outline.length > MAX_OUTLINE) return "Zły konspekt.";
        for (const item of p.outline) {
          const ok =
            item !== null &&
            typeof item === "object" &&
            ("work" in item
              ? isString(item.work, MAX_ID)
              : typeof item.part === "string" && item.part.length <= MAX_TITLE && isString(item.id, MAX_ID));
          if (!ok) return "Zły konspekt.";
        }
      }
      if (p.timeline !== undefined) {
        if (!Array.isArray(p.timeline) || p.timeline.length > MAX_TIMELINE) return "Zła oś czasu.";
        for (const item of p.timeline) {
          const ok = item !== null && typeof item === "object" && isId(item.work) && isOptionalString(item.when, MAX_WHEN);
          if (!ok) return "Zła oś czasu.";
        }
      }
      if (p.goal !== undefined && p.goal !== null) {
        if (typeof p.goal !== "object" || !Number.isFinite(p.goal.words) || p.goal.words <= 0) return "Zły cel.";
        if (p.goal.deadline !== null && !isIsoDate(p.goal.deadline)) return "Zły termin.";
      }
      if (p.templates !== undefined) {
        if (!Array.isArray(p.templates)) return "Złe szablony wpisu.";
        if (p.templates.length > MAX_TEMPLATES) return `Za dużo szablonów wpisu: dziennik mieści ich ${MAX_TEMPLATES}.`;
        const ids = new Set<string>();
        for (const item of p.templates) {
          if (item === null || typeof item !== "object" || !isId(item.id) || ids.has(item.id)) return "Złe szablony wpisu.";
          ids.add(item.id);
          if (typeof item.name !== "string" || !item.name.trim() || item.name.length > MAX_TEMPLATE_NAME) return "Szablon wpisu nie ma nazwy albo ma za długą.";
          if (typeof item.text !== "string" || item.text.length > MAX_TEMPLATE_TEXT) return "Szablon wpisu jest za długi.";
        }
      }
      if (p.questions !== undefined) {
        if (!Array.isArray(p.questions)) return "Złe pytania dziennika.";
        if (p.questions.length > MAX_QUESTIONS) return `Za dużo pytań: dziennik mieści ich ${MAX_QUESTIONS}.`;
        const ids = new Set<string>();
        for (const item of p.questions) {
          if (item === null || typeof item !== "object" || !isId(item.id) || ids.has(item.id)) return "Złe pytania dziennika.";
          ids.add(item.id);
          if (typeof item.text !== "string" || !item.text.trim() || item.text.length > MAX_QUESTION_TEXT) return "Pytanie dziennika jest puste albo za długie.";
        }
      }
      if (p.tabs !== undefined) {
        if (!Array.isArray(p.tabs)) return "Złe zakładki zbioru.";
        if (p.tabs.length > MAX_TABS) return `Za dużo zakładek: zbiór mieści ich ${MAX_TABS}.`;
        const ids = new Set<string>();
        for (const item of p.tabs) {
          if (item === null || typeof item !== "object" || !isId(item.id) || ids.has(item.id)) return "Złe zakładki zbioru.";
          ids.add(item.id);
          // Dwie zakładki o tej samej nazwie przechodzą: dwa urządzenia mogły dodać ją bez sieci, każde swoją.
          if (typeof item.name !== "string" || !item.name.trim() || item.name.length > MAX_TAB_NAME) return "Zakładka nie ma nazwy albo ma za długą.";
        }
      }
      return null;
    }
    case "shelf.renamed": {
      const p = event.payload;
      if (typeof p.to !== "string" || !p.to.trim() || p.to.length > MAX_TITLE || isInherited(p.to)) return "Zła nazwa zbioru.";
      if (typeof p.from !== "string" || !shelfExists(lib, p.from)) return "Nie ma takiego zbioru.";
      if (p.from !== p.to && shelfExists(lib, p.to)) return "Zbiór o tej nazwie już istnieje.";
      return null;
    }
    case "shelf.removed":
      if (typeof event.payload.shelf !== "string") return "Zła nazwa zbioru.";
      if (Object.values(lib.works).some((w) => w.shelf === event.payload.shelf && !w.trashed)) {
        return "Zbiór nie jest pusty. Najpierw przenieś albo wyrzuć jego teksty.";
      }
      return null;
    case "snapshot.taken": {
      // Zbiór i wersje nie muszą tu istnieć: migawka zrobiona bez sieci bywa spóźniona (książka zmieniła
      // tymczasem nazwę, rozdział trafił do kosza), a odmowa byłaby ostateczna.
      const p = event.payload;
      if (!isId(p.snapshotId)) return "Brak identyfikatora migawki.";
      if (entryOf(lib.snapshots, p.snapshotId)) return "Migawka o tym identyfikatorze już istnieje.";
      if (typeof p.shelf !== "string" || !p.shelf.trim() || p.shelf.length > MAX_TITLE || isInherited(p.shelf)) return "Zła nazwa zbioru.";
      if (!isSnapshotName(p.name)) return "Migawka musi mieć nazwę, nie dłuższą niż 300 znaków.";
      if (!isOptionalString(p.subtitle, MAX_NOTE) || !isOptionalString(p.author, MAX_NOTE)) return "Za długi podtytuł albo autor migawki.";
      for (const page of BOOK_PAGES) {
        const text = p[page];
        if (text !== undefined && (typeof text !== "string" || text.length > BOOK_PAGE_LIMIT[page])) return `Strona książki „${BOOK_PAGE_NAME[page]}” jest za długa albo ma zły format.`;
      }
      if (p.cover !== undefined && !isBookCover(p.cover)) return "Okładka książki musi być obrazem JPEG albo PNG.";
      if (!Array.isArray(p.items) || p.items.length > MAX_OUTLINE || !p.items.every(isSnapshotItem)) return "Zła lista rozdziałów migawki.";
      const chapters = p.items.flatMap((item) => ("work" in item ? [item.work] : []));
      if (new Set(chapters).size !== chapters.length) return "Rozdział może stać w migawce tylko raz.";
      return null;
    }
    case "snapshot.updated": {
      const p = event.payload;
      if (!entryOf(lib.snapshots, p.snapshotId)) return "Nie ma takiej migawki.";
      if (p.name !== undefined && !isSnapshotName(p.name)) return "Migawka musi mieć nazwę, nie dłuższą niż 300 znaków.";
      if (p.removed !== undefined && typeof p.removed !== "boolean") return "Zły znacznik usunięcia migawki.";
      return null;
    }
    case "work.trashed":
      if (event.payload.ifBlank !== undefined && typeof event.payload.ifBlank !== "boolean") return "Zły warunek wyrzucenia do kosza.";
      return entryOf(lib.works, event.payload.workId) ? null : "Nie ma takiego tekstu.";
    case "work.untrashed":
    case "work.conflict-resolved":
      return entryOf(lib.works, event.payload.workId) ? null : "Nie ma takiego tekstu.";
    case "work.diverged": {
      const p = event.payload;
      if (!entryOf(lib.works, p.workId)) return "Nie ma takiego tekstu.";
      return isString(p.revisionId, MAX_ID) && isString(p.otherRevisionId, MAX_ID) ? null : "Brak identyfikatora wersji.";
    }
    case "revision.labeled": {
      const p = event.payload;
      if (!entryOf(lib.works, p.workId)) return "Nie ma takiego tekstu.";
      if (!isString(p.revisionId, MAX_ID) || !p.revisionId) return "Brak identyfikatora wersji.";
      return p.label === null || isString(p.label, MAX_TITLE) ? null : "Za długa nazwa wersji.";
    }
    case "capture.added": {
      const p = event.payload;
      if (!isId(p.captureId)) return "Brak identyfikatora zapisku.";
      if (entryOf(lib.captures, p.captureId)) return "Zapisek o tym identyfikatorze już istnieje.";
      if (!["text", "photo", "audio"].includes(p.kind)) return "Nieznany rodzaj zapisku.";
      if (typeof p.text !== "string") return "Tekst jest za długi albo ma zły format.";
      if (!Array.isArray(p.blobs) || p.blobs.length > MAX_BLOBS || !p.blobs.every(isBlobRef)) return "Złe załączniki.";
      if (p.split !== undefined && typeof p.split !== "boolean") return "Zły znacznik podziału serii.";
      if (p.from !== undefined && (fromClient || !entryOf(lib.captures, p.from))) return "Zapisek można wydzielić tylko z istniejącej serii, po stronie serwera.";
      if (p.recorded !== undefined) {
        const r = p.recorded as { date?: unknown; time?: unknown } | null;
        if (!r || typeof r.date !== "string" || !isIsoDate(r.date) || (r.time !== null && (typeof r.time !== "string" || !isClockTime(r.time)))) return "Zła data nagrania.";
      }
      // Sam identyfikator: tekst mógł tymczasem trafić do kosza albo dopiero czeka w kolejce innego urządzenia.
      if (p.into !== undefined && !isId(p.into)) return "Zły identyfikator tekstu, do którego dyktowano nagranie.";
      return null;
    }
    case "capture.filed":
      if (!entryOf(lib.works, event.payload.workId)) return "Nie ma takiego tekstu.";
      return entryOf(lib.captures, event.payload.captureId) ? null : "Nie ma takiego zapisku.";
    case "capture.text-set":
    case "capture.transcribed":
      if (!entryOf(lib.captures, event.payload.captureId)) return "Nie ma takiego zapisku.";
      if (typeof event.payload.text !== "string") return "Tekst jest za długi albo ma zły format.";
      if (event.type === "capture.transcribed" && !isString(event.payload.engine, MAX_TITLE)) return "Zła nazwa narzędzia, które przepisało zapisek.";
      if (event.type === "capture.text-set" && !isOptionalString(event.payload.seen, MAX_TEXT)) return "Tekst jest za długi albo ma zły format.";
      return null;
    case "capture.failed":
      if (!entryOf(lib.captures, event.payload.captureId)) return "Nie ma takiego zapisku.";
      return isString(event.payload.error, MAX_NOTE) ? null : "Zły opis błędu.";
    case "capture.processing":
    case "capture.discarded":
    case "capture.restored":
      return entryOf(lib.captures, event.payload.captureId) ? null : "Nie ma takiego zapisku.";
    case "capture.suggested": {
      const p = event.payload;
      if (!entryOf(lib.captures, p.captureId)) return "Nie ma takiego zapisku.";
      if (p.shelf !== null && !isShelfName(p.shelf)) return "Zła nazwa zbioru.";
      if (!isString(p.title, MAX_TITLE) || !isString(p.reason, MAX_NOTE)) return "Za długi tytuł albo uzasadnienie propozycji.";
      if (p.date !== null && !isIsoDate(p.date)) return "Data z zapisku ma postać RRRR-MM-DD.";
      if (p.time !== null && !isClockTime(p.time)) return "Godzina z zapisku ma postać GG:MM.";
      return null;
    }
    case "prefs.set": {
      const goal = event.payload.dailyGoal;
      if (goal !== undefined && goal !== null && (!Number.isInteger(goal) || goal < 1 || goal > MAX_DAILY_GOAL)) return "Dzienny cel to liczba słów od 1 do 100 000.";
      for (const [name, value] of [["Tygodniowy", event.payload.weeklyGoal], ["Miesięczny", event.payload.monthlyGoal]] as const) {
        if (value !== undefined && value !== null && (!Number.isInteger(value) || value < 1 || value > MAX_GOAL)) return `${name} cel to liczba słów od 1 do 1 000 000.`;
      }
      const free = event.payload.freeDays;
      if (free !== undefined && free !== null) {
        if (!Array.isArray(free) || free.some((day) => !Number.isInteger(day) || day < 0 || day > 6) || new Set(free).size !== free.length) return "Dni wolne to dni tygodnia, każdy najwyżej raz.";
        if (free.length > 6) return "Przynajmniej jeden dzień tygodnia musi zostać dniem pisania.";
      }
      const budget = event.payload.aiBudget;
      if (budget !== undefined && budget !== null && (typeof budget !== "number" || !Number.isFinite(budget) || budget < MIN_AI_BUDGET || budget > MAX_AI_BUDGET)) {
        return "Miesięczny próg wydatków na AI to kwota od 0,01 do 100 000 dolarów.";
      }
      const note = event.payload.authorNote;
      if (note !== undefined && note !== null && !isString(note, MAX_AUTHOR_NOTE)) return `Zdania o autorze mogą mieć najwyżej ${MAX_AUTHOR_NOTE} znaków.`;
      const ai = event.payload.ai;
      if (ai !== undefined && ai !== null) return aiPrefsError(ai);
      return null;
    }
    case "ai.used": {
      const p = event.payload;
      if (!isString(p.kind, MAX_TITLE) || !isString(p.model, MAX_TITLE)) return "Zły opis zużycia.";
      for (const count of [p.inputTokens, p.outputTokens, p.cacheReadTokens, p.cacheWriteTokens, p.costUsd]) {
        if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return "Zły opis zużycia.";
      }
      if (p.worthUsd !== undefined && (typeof p.worthUsd !== "number" || !Number.isFinite(p.worthUsd) || p.worthUsd < 0)) return "Zły opis zużycia.";
      return null;
    }
    default:
      return "Nieznany rodzaj zdarzenia.";
  }
}

/**
 * Składa zdarzenie ze stanem. Nie zmienia przekazanego obiektu; nietknięte
 * utwory i zapiski pozostają tymi samymi obiektami, więc widoki Reacta
 * odświeżają tylko to, co się zmieniło.
 */
export function apply(lib: Library, event: AnyDraftEvent): Library {
  switch (event.type) {
    case "work.created": {
      const p = event.payload;
      const work: Work = {
        id: p.workId,
        title: p.title,
        shelf: p.shelf,
        date: p.date,
        tags: [],
        text: p.text,
        headRevisionId: p.revisionId,
        revisionCount: 1,
        createdAt: event.at,
        updatedAt: event.at,
        trashed: false,
        ...(p.source ? { source: p.source } : {}),
        ...(p.status ? { status: p.status } : {}),
        ...(p.role && p.role !== "manuscript" ? { role: p.role } : {}),
        ...(p.time ? { time: p.time } : {}),
        ...(p.place?.trim() ? { place: p.place.trim() } : {}),
        ...(p.card ? { card: p.card } : {}),
        ...(p.aliases && cleanAliases(p.aliases).length > 0 ? { aliases: cleanAliases(p.aliases) } : {}),
        ...(typeof p.tab === "string" && p.tab ? { tab: p.tab } : {}),
      };
      const count = countWords(p.text);
      rememberWords(work, count);
      // Tekst założony z odpowiedzi Claude to nie pisanie autora: jego słowa nie wchodzą do śladu.
      // Poprawki przyjęte w edytorze (`work.revised` z tym samym pochodzeniem) liczą się jak dotąd.
      // Treść początkowa (szablon, pytanie na dziś) jest w tekście od początku, ale nikt jej teraz nie napisał:
      // ślad dostaje zero słów, a następny zapis liczy się od niej, więc w statystykach zostaje tylko to,
      // co autor dopisał.
      const activity = p.origin === "ai" ? lib.activity : withActivity(lib, event, work.id, p.origin, p.prefilled === true ? 0 : count);
      return { ...lib, works: put(lib.works, work.id, work), activity };
    }
    case "work.revised": {
      const p = event.payload;
      const previous = entryOf(lib.works, p.workId);
      if (!previous) return lib;
      const work: Work = {
        ...previous,
        text: p.text,
        headRevisionId: p.revisionId,
        revisionCount: previous.revisionCount + 1,
        updatedAt: event.at > previous.updatedAt ? event.at : previous.updatedAt,
      };
      const count = countWords(p.text);
      rememberWords(work, count);
      // Ślad przed tekstem: wszystko, co może się nie udać, dzieje się przed pierwszym wpisem do rekordu (`replay`).
      const activity = withActivity(lib, event, work.id, p.origin, count - wordsOf(previous), writingSeconds(p.origin, p.seconds));
      return { ...lib, works: put(lib.works, work.id, work), activity };
    }
    case "work.updated": {
      const p = event.payload;
      return patchWork(lib, p.workId, (w) => ({
        ...w,
        ...(p.title !== undefined ? { title: p.title } : {}),
        ...(p.shelf !== undefined ? { shelf: p.shelf } : {}),
        ...(p.date !== undefined ? { date: p.date } : {}),
        ...(p.tags !== undefined ? { tags: p.tags } : {}),
        ...(p.synopsis !== undefined ? { synopsis: p.synopsis } : {}),
        ...(p.status !== undefined ? { status: p.status ?? undefined } : {}),
        ...(p.role !== undefined ? { role: p.role === "manuscript" ? undefined : p.role } : {}),
        ...(p.time !== undefined ? { time: p.time ?? undefined } : {}),
        ...(p.place !== undefined ? { place: p.place?.trim() || undefined } : {}),
        ...(p.limit !== undefined ? { limit: p.limit ? { count: p.limit.count, unit: p.limit.unit } : undefined } : {}),
        ...(p.card !== undefined ? { card: p.card ?? undefined } : {}),
        ...(p.aliases !== undefined ? { aliases: cleanAliases(p.aliases).length > 0 ? cleanAliases(p.aliases) : undefined } : {}),
        ...(p.goal !== undefined ? { goal: p.goal ?? undefined } : {}),
        ...(p.tab !== undefined ? { tab: typeof p.tab === "string" && p.tab ? p.tab : undefined } : {}),
      }));
    }
    case "shelf.set": {
      const { shelf: name, ...patch } = event.payload;
      const previous: Shelf = entryOf(lib.shelves, name) ?? { name, createdAt: event.at };
      const next: Shelf = { ...previous };
      if (patch.kind !== undefined) next.kind = patch.kind;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.author !== undefined) next.author = patch.author;
      if (patch.subtitle !== undefined) next.subtitle = patch.subtitle;
      for (const page of BOOK_PAGES) {
        const text = patch[page];
        if (text === undefined) continue;
        // Sama biel to brak strony: książka nie dostaje pustej kartki z dedykacją.
        if (text.trim()) next[page] = text;
        else delete next[page];
      }
      if (patch.outline !== undefined) next.outline = patch.outline;
      if (patch.timeline !== undefined) {
        const timeline = cleanTimeline(patch.timeline);
        if (timeline.length > 0) next.timeline = timeline;
        else delete next.timeline;
      }
      if (patch.color !== undefined) {
        if (patch.color === null) delete next.color;
        else next.color = patch.color;
      }
      if (patch.goal !== undefined) {
        if (patch.goal === null) delete next.goal;
        else next.goal = patch.goal;
      }
      if (patch.cover !== undefined) {
        if (patch.cover === null) delete next.cover;
        else next.cover = patch.cover;
      }
      const templates = patch.templates === undefined ? null : settingsList<EntryTemplate>(patch.templates, ["id", "name", "text"]);
      if (templates) {
        if (templates.length === 0) delete next.templates;
        else next.templates = templates.map((item) => ({ id: item.id, name: item.name.trim(), text: item.text }));
      }
      const questions = patch.questions === undefined ? null : settingsList<JournalQuestion>(patch.questions, ["id", "text"]);
      if (questions) {
        if (questions.length === 0) delete next.questions;
        else next.questions = questions.map((item) => ({ id: item.id, text: questionLine(item.text) }));
      }
      const tabs = patch.tabs === undefined ? null : settingsList<ShelfTab>(patch.tabs, ["id", "name"]);
      if (tabs) {
        if (tabs.length === 0) delete next.tabs;
        else next.tabs = tabs.map((item) => ({ id: item.id, name: tabLine(item.name) }));
      }
      return { ...lib, shelves: put(lib.shelves, name, next) };
    }
    case "shelf.renamed": {
      const { from, to } = event.payload;
      if (from === to) return lib;
      const works: Record<string, Work> = {};
      for (const [id, work] of Object.entries(lib.works)) works[id] = work.shelf === from ? { ...work, shelf: to } : work;
      const { [from]: moved, ...rest } = lib.shelves;
      // Migawki idą za książką; tytuł z chwili migawki (`title`) zostaje.
      const snapshots: Record<string, BookSnapshot> = {};
      for (const [id, snapshot] of Object.entries(lib.snapshots)) snapshots[id] = snapshot.shelf === from ? { ...snapshot, shelf: to } : snapshot;
      return { ...lib, works, shelves: moved ? { ...rest, [to]: { ...moved, name: to } } : rest, snapshots };
    }
    case "shelf.removed": {
      const { [event.payload.shelf]: _removed, ...rest } = lib.shelves;
      return { ...lib, shelves: rest };
    }
    case "snapshot.taken": {
      const p = event.payload;
      let chapters = 0;
      let words = 0;
      for (const item of p.items) {
        if (!("work" in item)) continue;
        chapters += 1;
        words += item.words;
      }
      const snapshot: BookSnapshot = {
        id: p.snapshotId,
        shelf: snapshotShelf(lib, p),
        title: p.shelf,
        name: p.name.trim(),
        at: event.at,
        items: p.items,
        chapters,
        words,
        ...(p.subtitle?.trim() ? { subtitle: p.subtitle } : {}),
        ...(p.author?.trim() ? { author: p.author } : {}),
        // Sama biel to brak strony, tak jak w ustawieniach książki.
        ...bookPages(p),
        ...(p.cover ? { cover: p.cover } : {}),
      };
      return { ...lib, snapshots: put(lib.snapshots, snapshot.id, snapshot) };
    }
    case "snapshot.updated": {
      const p = event.payload;
      const previous = entryOf(lib.snapshots, p.snapshotId);
      if (!previous) return lib;
      const { removed: _removed, ...kept } = previous;
      const removed = p.removed ?? previous.removed === true;
      const snapshot: BookSnapshot = { ...kept, ...(p.name !== undefined ? { name: p.name.trim() } : {}), ...(removed ? { removed: true } : {}) };
      return { ...lib, snapshots: put(lib.snapshots, snapshot.id, snapshot) };
    }
    case "work.trashed":
      // Sprzątanie pustego tekstu nie rusza tego, w którym tymczasem coś powstało, ani rozdziału, który autor
      // postawił tymczasem na osi czasu: jego „kiedy” leży przy zbiorze, więc sam tekst dalej wygląda na pusty.
      return patchWork(lib, event.payload.workId, (w) => (event.payload.ifBlank === true && (!isBlankWork(w) || onTimeline(lib, w)) ? w : { ...w, trashed: true }));
    case "work.untrashed":
      return patchWork(lib, event.payload.workId, (w) => ({ ...w, trashed: false }));
    case "work.diverged": {
      const { revisionId, otherRevisionId } = event.payload;
      return patchWork(lib, event.payload.workId, (w) => ({ ...w, conflict: { revisionId, otherRevisionId } }));
    }
    case "work.conflict-resolved":
      return patchWork(lib, event.payload.workId, (w) => {
        const { conflict: _conflict, ...rest } = w;
        return rest;
      });
    case "revision.labeled":
      return lib;
    case "capture.added": {
      const p = event.payload;
      const capture: Capture = {
        id: p.captureId,
        kind: p.kind,
        text: p.text,
        blobs: p.blobs,
        status: p.kind === "text" ? "ready" : "new",
        ...(p.split ? { split: true } : {}),
        ...(p.from ? { from: p.from } : {}),
        ...(p.recorded ? { recorded: { date: p.recorded.date, time: p.recorded.time } } : {}),
        ...(p.into ? { into: p.into } : {}),
        at: event.at,
        // Wydzielony zapisek pochodzi z tego samego urządzenia co seria, nie „z serwera”.
        device: (p.from && entryOf(lib.captures, p.from)?.device) || event.device,
      };
      return { ...lib, captures: put(lib.captures, capture.id, capture) };
    }
    case "capture.text-set":
      return patchCapture(lib, event.payload.captureId, (c) => {
        // Poprawka z aplikacji, która podaje `seen`, nie kończy czekania na przepisanie: zdjęcie albo
        // nagranie jest nadal w kolejce, karta dalej mówi „Przepisuję”, a serwer po restarcie do niego
        // wraca. Starsze zdarzenia, bez `seen`, składają się jak dotąd.
        const waiting = event.payload.seen !== undefined && (c.status === "new" || c.status === "processing");
        return {
          ...c,
          text: editedCaptureText(c.text, event.payload.text, event.payload.seen),
          status: c.status === "filed" || c.status === "discarded" || waiting ? c.status : "ready",
        };
      });
    case "capture.processing":
      return patchCapture(lib, event.payload.captureId, (c) =>
        c.status === "filed" || c.status === "discarded" ? c : { ...withoutError(c), status: "processing" },
      );
    case "capture.transcribed":
      return patchCapture(lib, event.payload.captureId, (c) => ({
        ...withoutError(c),
        text: event.payload.text,
        engine: event.payload.engine,
        status: c.status === "filed" || c.status === "discarded" ? c.status : "ready",
      }));
    case "capture.failed":
      return patchCapture(lib, event.payload.captureId, (c) =>
        c.status === "filed" || c.status === "discarded" ? c : { ...c, status: "failed", error: event.payload.error },
      );
    case "capture.suggested": {
      const { shelf, title, date, time, reason } = event.payload;
      return patchCapture(lib, event.payload.captureId, (c) => ({ ...c, suggestion: { shelf, title, date, time, reason } }));
    }
    case "capture.filed":
      return patchCapture(lib, event.payload.captureId, (c) => ({
        ...c,
        status: "filed",
        workId: event.payload.workId,
      }));
    case "capture.discarded":
      return patchCapture(lib, event.payload.captureId, (c) => ({ ...c, status: "discarded" }));
    case "capture.restored":
      // Zapisek z treścią (albo sam tekst) jest gotowy do odłożenia. Zdjęcie lub nagranie, którego
      // nikt jeszcze nie przepisał, wraca z przyciskiem ponowienia: samo się już nie przepisze.
      return patchCapture(lib, event.payload.captureId, (c) => {
        if (c.status !== "discarded") return c;
        if (c.text.trim() || c.blobs.length === 0) return { ...withoutError(c), status: "ready" };
        return { ...c, status: "failed", error: c.error ?? "Ten zapisek wrócił do Zebranych bez przepisanej treści." };
      });
    case "prefs.set": {
      const prefs: Prefs = { ...lib.prefs };
      for (const name of ["dailyGoal", "weeklyGoal", "monthlyGoal"] as const) {
        const goal = event.payload[name];
        if (goal === null) delete prefs[name];
        else if (goal !== undefined) prefs[name] = goal;
      }
      const free = event.payload.freeDays;
      if (free === null || (Array.isArray(free) && free.length === 0)) delete prefs.freeDays;
      else if (Array.isArray(free)) prefs.freeDays = [...free].sort((a, b) => a - b);
      const budget = event.payload.aiBudget;
      if (budget === null) delete prefs.aiBudget;
      // Próg trzymany w centach: tyle pokazuje interfejs, więc tyle też porównuje się z kosztem.
      else if (budget !== undefined) prefs.aiBudget = Math.round(budget * 100) / 100;
      const ai = event.payload.ai;
      if (ai !== undefined) {
        const next = ai === null ? {} : cleanAiPrefs(ai);
        if (Object.keys(next).length > 0) prefs.ai = next;
        else delete prefs.ai;
      }
      const note = event.payload.authorNote;
      if (note !== undefined) {
        const text = cleanAuthorNote(note);
        if (text) prefs.authorNote = text;
        else delete prefs.authorNote;
      }
      return { ...lib, prefs };
    }
    case "ai.used": {
      const p = event.payload;
      const month = event.at.slice(0, 7);
      const prev = entryOf(lib.usage, month) ?? { costUsd: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
      const hour = hourOf(event.at);
      const key = `${hour}|${p.kind}|${p.model}`;
      const bucket = entryOf(lib.aiLog, hour.slice(0, 7)) ?? {};
      const entry = bucket[key] ?? { hour, kind: p.kind, model: p.model, calls: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
      const logged: AiEntry = {
        ...entry,
        calls: entry.calls + 1,
        costUsd: entry.costUsd + p.costUsd,
        inputTokens: entry.inputTokens + p.inputTokens + p.cacheReadTokens + p.cacheWriteTokens,
        outputTokens: entry.outputTokens + p.outputTokens,
        // Pole jest tylko tam, gdzie coś poszło przez subskrypcję: wpisy sprzed tej miary zostają, jakie były.
        ...(p.worthUsd || entry.worthUsd ? { worthUsd: (entry.worthUsd ?? 0) + (p.worthUsd ?? 0) } : {}),
      };
      const used: UsageMonth = {
        costUsd: prev.costUsd + p.costUsd,
        inputTokens: prev.inputTokens + p.inputTokens + p.cacheReadTokens + p.cacheWriteTokens,
        outputTokens: prev.outputTokens + p.outputTokens,
        calls: prev.calls + 1,
      };
      return { ...lib, aiLog: put(lib.aiLog, hour.slice(0, 7), put(bucket, key, logged)), usage: put(lib.usage, month, used) };
    }
    default:
      // Zdarzenie z nowszej wersji programu: starsza przeglądarka je pomija, zamiast się wysypać.
      return lib;
  }
}

/**
 * Składa ze stanem wiele zdarzeń po kolei i oddaje stan po ostatnim: to samo co `apply` wołane dla każdego
 * z osobna, tylko bez kopiowania całego rekordu tekstów przy każdym zdarzeniu. Dziennik z dziesiątkami tysięcy
 * zdarzeń i tysiącami tekstów odtwarza się dzięki temu w sekundy, nie w minuty.
 *
 * Przekazany stan zostaje nietknięty, a stanów pośrednich nikt nie widzi. Zdarzenie, którego nie da się złożyć,
 * trafia do `onError` i niczego nie zmienia, jak przy `apply` w `try`: na tym stoi zasada, że w `apply` wpis
 * do rekordu (`put`) jest ostatnim krokiem, po wszystkim, co może rzucić błąd. Pilnuje tego test w `replay.test.ts`.
 */
export function replay<E extends AnyDraftEvent>(lib: Library, events: Iterable<E>, onError?: (event: E, error: unknown) => void): Library {
  if (fresh) throw new Error("Odtwarzanie dziennika już trwa.");
  fresh = new WeakSet();
  try {
    let next = lib;
    for (const event of events) {
      try {
        next = apply(next, event);
      } catch (error) {
        if (!onError) throw error;
        onError(event, error);
      }
    }
    return next;
  } finally {
    fresh = null;
  }
}

/**
 * Treść zapisku po poprawce autora. Poprawka zrobiona na treści, której zapisek już nie ma, niczego
 * nie kasuje: to, co doszło w międzyczasie (zwykle przepisana kartka albo nagranie), zostaje pod tekstem
 * autora. Bez `seen` poprawka zastępuje treść, jak w zdarzeniach sprzed wprowadzenia tego pola.
 */
function editedCaptureText(current: string, text: string, seen: string | undefined): string {
  if (seen === undefined || current === seen) return text;
  const now = current.trim();
  const base = seen.trim();
  // Najczęściej do treści, którą autor widział, coś dopisano na końcu: nowe jest tylko to, co za nią.
  const arrived = base && now.startsWith(base) ? now.slice(base.length).trim() : now;
  if (!arrived || text.includes(arrived)) return text;
  return text.trim() ? `${text.trimEnd()}\n\n${arrived}` : arrived;
}

function withoutError(c: Capture): Capture {
  const { error: _error, ...rest } = c;
  return rest;
}

function patchWork(lib: Library, id: string, fn: (w: Work) => Work): Library {
  const work = entryOf(lib.works, id);
  if (!work) return lib;
  const next = fn(work);
  return { ...lib, works: put(lib.works, id, next) };
}

function patchCapture(lib: Library, id: string, fn: (c: Capture) => Capture): Library {
  const capture = entryOf(lib.captures, id);
  if (!capture) return lib;
  const next = fn(capture);
  return { ...lib, captures: put(lib.captures, id, next) };
}

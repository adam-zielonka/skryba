import { type AnyDraftEvent, type Origin, type RevisionMeta, type StoredEvent, countWords } from "@skryba/core";
import type { Backend } from "../backend/types.ts";
import { groupSessions } from "./history.ts";
import { type KeptDisk, memoryDisk } from "./kept-disk.ts";

/**
 * Historia wersji zachowana na urządzeniu, żeby panel historii działał bez sieci.
 *
 * To pamięć podręczna, nie źródło prawdy: wszystko, co tu leży, jest też w dzienniku serwera, więc wolno to
 * w każdej chwili skasować. Dlatego żadna odmowa dysku nie jest tu błędem dla autora: historia jest wtedy
 * po prostu uboższa. Nic stąd nie trafia do kolejki zmian; przywrócenie wersji to zwykła zmiana z edytora.
 *
 * Skąd się bierze: z odpowiedzi serwera (lista wersji i treść tych, które autor otworzył albo które aplikacja
 * dociągnęła po cichu po otwarciu tekstu) i z kanału na żywo (`saw`): wersja, która przeszła przez to
 * urządzenie, niesie całą treść, więc nie trzeba o nią pytać drugi raz.
 *
 * Czy lista jest cała, mówi biblioteka, nie ten plik: tekst ma tyle wersji, ile mówi `Work.revisionCount`.
 * Zapis listy może nie zdążyć przed zamknięciem karty, a migawka z serwera przeskakuje zdarzenia; po obu
 * lista jest krótsza, niż mówi biblioteka, i przy najbliższym otwarciu tekstu z połączeniem przychodzi od nowa.
 */

export interface KeptLimits {
  /** Tyle najnowszych wersji tekstu jest najważniejszych: do nich autor wraca najczęściej. */
  recent: number;
  /** Najwięcej wersji jednego tekstu, których treść zostaje na urządzeniu. */
  versions: number;
  /** Najwięcej znaków treści wersji jednego tekstu (dwie najważniejsze zostają zawsze). */
  workChars: number;
  /** Najwięcej znaków treści wszystkich wersji; po przekroczeniu ustępują teksty najdawniej otwierane. */
  totalChars: number;
  /** Najwięcej tekstów z zachowaną listą wersji. */
  works: number;
}

export const KEPT_LIMITS: KeptLimits = { recent: 12, versions: 40, workChars: 2_000_000, totalChars: 20_000_000, works: 300 };

/** Co urządzenie ma z historii jednego tekstu. */
export interface KeptView {
  /** Wersje od najnowszej; `null`, dopóki urządzenie nie sprawdziło, co ma. */
  revisions: RevisionMeta[] | null;
  /** Wersje, których treść leży na urządzeniu. */
  held: ReadonlySet<string>;
}

export interface KeptUsage {
  /** Teksty, których lista wersji jest na urządzeniu. */
  works: number;
  /** Wersje z treścią na urządzeniu. */
  versions: number;
  /** Przybliżone miejsce na dysku: przeglądarka trzyma znak w dwóch bajtach. */
  bytes: number;
  /** Ostatnia odmowa dysku, jeśli była i nie minęła. */
  refused: string | null;
  /** Historia żyje tylko w pamięci karty (wersja pokazowa, przeglądarka bez dysku). */
  volatile: boolean;
}

/** Wersja, która powstała na tym urządzeniu i czeka w kolejce na wysłanie. */
export interface UnsentRevision {
  id: string;
  at: string;
  device: string;
  origin: Origin;
  note?: string;
  text: string;
}

export interface Unsent {
  /** W kolejności powstania. */
  revisions: UnsentRevision[];
  /** Nazwy wersji nadane (albo zdjęte: `null`) na tym urządzeniu, których serwer jeszcze nie ma. */
  labels: Map<string, string | null>;
}

/** To z kolejki niewysłanych zmian, co należy do historii jednego tekstu. Kolejkę tylko czyta. */
export function unsentOf(pending: readonly AnyDraftEvent[], workId: string): Unsent {
  const revisions: UnsentRevision[] = [];
  const labels = new Map<string, string | null>();
  for (const event of pending) {
    if (event.type === "revision.labeled") {
      if (event.payload.workId === workId) labels.set(event.payload.revisionId, event.payload.label);
    } else if ((event.type === "work.created" || event.type === "work.revised") && event.payload.workId === workId) {
      const { revisionId, text, origin, note: about } = event.payload;
      revisions.push({ id: revisionId, at: event.at, device: event.device, origin, text, ...(about ? { note: about } : {}) });
    }
  }
  return { revisions, labels };
}

/** Lista wersji jednego tekstu w postaci, w jakiej leży na dysku. */
interface Stored {
  revisions: RevisionMeta[];
  /** Chwila ostatniego pobrania całej listy z serwera; 0, gdy lista powstała tylko z kanału na żywo. */
  fetched: number;
  /** Kiedy autor ostatnio otworzył ten tekst na tym urządzeniu. */
  used: number;
  /** Wersje, które autor sam otwierał, od ostatniej: ich treść ustępuje później niż innych. */
  opened: string[];
}

interface Entry extends Stored {
  /** Wartość `used`, która leży na dysku. */
  savedUsed: number;
}

/** Po tylu milisekundach to, co przyszło kanałem na żywo, idzie na dysk jedną paczką. */
const FLUSH_MS = 400;
/** Nie częściej niż co tyle spis kluczy czytany jest ponownie, gdy czegoś w nim brakuje (mogła to dopisać inna karta). */
const RESCAN_MS = 3000;
/** Chwila otwarcia tekstu idzie na dysk nie częściej niż co tyle: sama nie jest warta zapisu przy każdym wejściu. */
const USED_EVERY_MS = 10 * 60 * 1000;
/** Tyle ostatnio otwieranych wersji tekstu urządzenie pamięta. */
const OPENED = 8;

const UNREAD: KeptView = { revisions: null, held: new Set() };
// Identyfikatory przychodzą z zewnątrz i mogą zawierać dowolne znaki: klucz jest zapisem JSON, więc daje się rozłożyć bez pomyłki.
const listKey = (workId: string) => JSON.stringify(["l", workId]);
// Długość treści stoi w kluczu: spis kluczy wystarcza, żeby policzyć zajęte miejsce bez czytania treści.
const textKey = (workId: string, revisionId: string, chars: number) => JSON.stringify(["t", workId, revisionId, chars]);

function parseKey(key: string): { list: string } | { work: string; revision: string; chars: number } | null {
  try {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts)) return null;
    const [kind, work, revision, chars] = parts as unknown[];
    if (kind === "l" && typeof work === "string") return { list: work };
    if (kind === "t" && typeof work === "string" && typeof revision === "string" && typeof chars === "number") return { work, revision, chars };
  } catch {
    /* obcy klucz: nie nasz */
  }
  return null;
}

function isStored(value: unknown): value is Stored {
  if (typeof value !== "object" || value === null) return false;
  const stored = value as Partial<Stored>;
  return Array.isArray(stored.revisions) && typeof stored.fetched === "number" && typeof stored.used === "number" && Array.isArray(stored.opened);
}

const blank = (used = 0): Entry => ({ revisions: [], fetched: 0, used, opened: [], savedUsed: 0 });

/** Kolejność listy wersji taka jak na serwerze: od najnowszej, a przy tej samej chwili od późniejszego zdarzenia. */
function newestFirst(a: RevisionMeta, b: RevisionMeta): number {
  return a.at < b.at ? 1 : a.at > b.at ? -1 : b.seq - a.seq;
}

type Seen = Extract<StoredEvent, { type: "work.created" | "work.revised" | "revision.labeled" }>;

const isSeen = (event: StoredEvent): event is Seen => event.type === "work.created" || event.type === "work.revised" || event.type === "revision.labeled";

/** Dopisuje do listy to, co niesie zdarzenie; prawda, gdy lista się zmieniła. Drugi raz to samo zdarzenie nie zmienia nic. */
function note(entry: Entry, event: Seen): boolean {
  if (event.type === "revision.labeled") {
    const label = event.payload.label || undefined;
    const found = entry.revisions.find((revision) => revision.id === event.payload.revisionId);
    if (!found || found.label === label) return false;
    entry.revisions = entry.revisions.map((revision) => {
      if (revision !== found) return revision;
      const { label: _replaced, ...rest } = revision;
      return label ? { ...rest, label } : rest;
    });
    return true;
  }
  const { revisionId, text, origin, note: about } = event.payload;
  if (entry.revisions.some((revision) => revision.id === revisionId)) return false;
  const meta: RevisionMeta = { id: revisionId, seq: event.seq, at: event.at, device: event.device, origin, ...(about ? { note: about } : {}), words: countWords(text), chars: text.length };
  entry.revisions = [...entry.revisions, meta].sort(newestFirst);
  return true;
}

/**
 * Wersje w kolejności, w jakiej warto mieć ich treść bez sieci: najnowsze, te, które autor sam otwierał,
 * nazwane, ostatnia z każdej sesji pisania, a na końcu reszta od najnowszej. Od końca tej kolejności treść ustępuje.
 */
export function ranked(revisions: RevisionMeta[], recent: number, opened: readonly string[] = []): RevisionMeta[] {
  const byId = new Map(revisions.map((revision) => [revision.id, revision]));
  const taken = new Set<string>();
  const order: RevisionMeta[] = [];
  const take = (revision: RevisionMeta | undefined) => {
    if (!revision || taken.has(revision.id)) return;
    taken.add(revision.id);
    order.push(revision);
  };
  for (const revision of revisions.slice(0, recent)) take(revision);
  for (const id of opened) take(byId.get(id));
  for (const revision of revisions) if (revision.label) take(revision);
  for (const session of groupSessions(revisions)) take(session.revisions[0]);
  for (const revision of revisions) take(revision);
  return order;
}

/** Wersje, których treść aplikacja dociąga po cichu: od najważniejszych, dopóki mieszczą się w granicach jednego tekstu. */
export function wanted(revisions: RevisionMeta[], limits: KeptLimits, opened: readonly string[] = []): RevisionMeta[] {
  const out: RevisionMeta[] = [];
  let chars = 0;
  for (const revision of ranked(revisions, limits.recent, opened)) {
    if (out.length >= limits.versions) break;
    if (out.length >= 2 && chars + revision.chars > limits.workChars) break;
    out.push(revision);
    chars += revision.chars;
  }
  return out;
}

/** Powód odmowy słowami przeglądarki. `DOMException` nie wszędzie jest zwykłym błędem, więc liczy się samo pole. */
function reasonOf(error: unknown): string {
  const message = typeof error === "object" && error !== null ? (error as { message?: unknown }).message : undefined;
  return typeof message === "string" && message ? message : "przeglądarka odmówiła zapisu";
}

/** Tryb oszczędzania danych w przeglądarce: lista wersji tak, treść na zapas nie. */
function dataSaver(): boolean {
  return typeof navigator !== "undefined" && (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

export class KeptHistory {
  private readonly backend: Pick<Backend, "revisions" | "revisionText">;
  private readonly limits: KeptLimits;
  private disk: KeptDisk;
  private volatile: boolean;
  private refused: string | null = null;
  /** Listy tekstów, o które ta karta już pytała albo do których coś przyszło. */
  private entries = new Map<string, Entry>();
  /** Teksty, których lista leży na dysku. */
  private listed = new Set<string>();
  /** Spis treści na dysku: tekst → wersja → liczba znaków. */
  private texts = new Map<string, Map<string, number>>();
  /** Suma znaków wszystkich treści ze spisu. */
  private total = 0;
  /** Rośnie przy `forget`: odpowiedź serwera, która wraca po wyczyszczeniu, należy do historii, której już nie ma. */
  private epoch = 0;
  /** Zdarzenia z kanału na żywo, które czekają na zapis. */
  private seen: Seen[] = [];
  /** Teksty, których lista zmieniła się w pamięci i czeka na zapis. */
  private dirty = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** Działania na dysku idą jedno po drugim: odczyt listy i jej zapis nie przeplatają się z innym. */
  private chain: Promise<unknown> = Promise.resolve();
  private indexed: Promise<void> | null = null;
  private scanned = 0;
  /** Lista w drodze z serwera: drugie pytanie o ten sam tekst czeka na tę samą odpowiedź. */
  private refreshing = new Map<string, Promise<void>>();
  /** Zdarzenia, które przyszły, gdy lista była w drodze: odpowiedź serwera mogła powstać przed nimi. */
  private during = new Map<string, Seen[]>();
  /** Ciche dociąganie treści: nowe wejście do tekstu zastępuje poprzednie. */
  private visits = new Map<string, object>();
  private views = new Map<string, KeptView>();
  private listeners = new Set<() => void>();

  constructor(backend: Pick<Backend, "revisions" | "revisionText">, disk: KeptDisk | null, limits: KeptLimits = KEPT_LIMITS) {
    this.backend = backend;
    this.disk = disk ?? memoryDisk();
    this.volatile = disk === null;
    this.limits = limits;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** To, co urządzenie ma o tekście; ten sam obiekt, dopóki nic się nie zmieni. */
  view = (workId: string): KeptView => this.views.get(workId) ?? UNREAD;

  /** Odświeża to, co widzi panel historii. Widok mają tylko teksty, o które ktoś pytał. */
  private publish(...workIds: string[]): void {
    let changed = false;
    for (const workId of workIds) {
      const entry = this.entries.get(workId);
      if (!entry || !this.views.has(workId)) continue;
      this.views.set(workId, { revisions: entry.revisions, held: new Set(this.texts.get(workId)?.keys()) });
      changed = true;
    }
    if (changed) for (const listener of this.listeners) listener();
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  private refuse(error: unknown): void {
    this.refused = reasonOf(error);
  }

  private tracked(workId: string): boolean {
    return this.entries.has(workId) || this.listed.has(workId);
  }

  private index(): Promise<void> {
    this.indexed ??= this.scan();
    return this.indexed;
  }

  /** Czyta spis kluczy: które teksty mają listę i których wersji treść leży na dysku. */
  private async scan(): Promise<void> {
    let keys: string[];
    try {
      keys = await this.disk.keys();
    } catch (error) {
      // Dysk nie odpowiada wcale (tryb prywatny, pamięć stron wyłączona): historia zostaje w pamięci karty.
      this.refuse(error);
      this.disk = memoryDisk();
      this.volatile = true;
      keys = [];
    }
    const listed = new Set<string>();
    const texts = new Map<string, Map<string, number>>();
    let total = 0;
    for (const key of keys) {
      const parsed = parseKey(key);
      if (!parsed) continue;
      if ("list" in parsed) {
        listed.add(parsed.list);
        continue;
      }
      let held = texts.get(parsed.work);
      if (!held) texts.set(parsed.work, (held = new Map()));
      held.set(parsed.revision, parsed.chars);
      total += parsed.chars;
    }
    this.listed = listed;
    this.texts = texts;
    this.total = total;
    this.scanned = Date.now();
  }

  /** Lista z dysku. Pyta dysk, a nie spis: inna karta mogła ją zapisać później, niż ta karta czytała spis. */
  private async read(workId: string): Promise<Stored | null> {
    try {
      const stored = await this.disk.get(listKey(workId));
      if (!isStored(stored)) return null;
      this.listed.add(workId);
      return stored;
    } catch {
      // Nieczytelna lista jest jak brak listy: przyjdzie z serwera od nowa.
      return null;
    }
  }

  /**
   * Dopisuje do listy w pamięci wersje, które ma lista na dysku. Inna karta tej samej przeglądarki mogła dostać
   * wersję, której ta karta nie dostała; dziennik jest tylko do dopisywania, więc obie listy łączą się w jedną
   * i nic z żadnej nie znika.
   */
  private async join(workId: string, entry: Entry): Promise<void> {
    const stored = await this.read(workId);
    if (!stored) return;
    const mine = new Set(entry.revisions.map((revision) => revision.id));
    const theirs = stored.revisions.filter((revision) => !mine.has(revision.id));
    if (theirs.length > 0) entry.revisions = [...entry.revisions, ...theirs].sort(newestFirst);
  }

  /** Lista tekstu w pamięci tej karty: z dysku, a gdy jej tam nie ma — pusta. Woła się tylko wewnątrz `serial`. */
  private async load(workId: string): Promise<Entry> {
    const known = this.entries.get(workId);
    if (known) return known;
    const stored = await this.read(workId);
    const entry: Entry = stored ? { revisions: stored.revisions, fetched: stored.fetched, used: stored.used, opened: stored.opened, savedUsed: stored.used } : blank();
    this.entries.set(workId, entry);
    // Zdarzenia, które przyszły przed chwilą i czekają jeszcze na zapis, są już częścią listy.
    for (const event of this.seen) if (event.payload.workId === workId && note(entry, event)) this.dirty.add(workId);
    return entry;
  }

  private async writeList(workId: string, entry: Entry): Promise<void> {
    await this.join(workId, entry);
    try {
      await this.disk.set(listKey(workId), { revisions: entry.revisions, fetched: entry.fetched, used: entry.used, opened: entry.opened } satisfies Stored);
      this.listed.add(workId);
      this.dirty.delete(workId);
      entry.savedUsed = entry.used;
      this.refused = null;
    } catch (error) {
      this.refuse(error);
    }
  }

  private async putText(workId: string, revisionId: string, text: string): Promise<boolean> {
    if (this.texts.get(workId)?.has(revisionId)) return true;
    try {
      await this.disk.set(textKey(workId, revisionId, text.length), text);
    } catch (error) {
      this.refuse(error);
      return false;
    }
    let held = this.texts.get(workId);
    if (!held) this.texts.set(workId, (held = new Map()));
    if (!held.has(revisionId)) this.total += text.length;
    held.set(revisionId, text.length);
    this.refused = null;
    return true;
  }

  private async dropTexts(workId: string, revisionIds: string[]): Promise<void> {
    const held = this.texts.get(workId);
    if (!held || revisionIds.length === 0) return;
    const keys = revisionIds.flatMap((id) => {
      const chars = held.get(id);
      return chars === undefined ? [] : [textKey(workId, id, chars)];
    });
    try {
      await this.disk.del(keys);
    } catch {
      // Nie dało się skasować: treść zostaje w spisie i ustąpi przy następnej okazji.
      return;
    }
    for (const id of revisionIds) {
      this.total -= held.get(id) ?? 0;
      held.delete(id);
    }
    if (held.size === 0) this.texts.delete(workId);
  }

  private async dropWork(workId: string): Promise<void> {
    await this.dropTexts(workId, [...(this.texts.get(workId)?.keys() ?? [])]);
    try {
      await this.disk.del([listKey(workId)]);
    } catch {
      return;
    }
    this.listed.delete(workId);
    this.dirty.delete(workId);
    // Tekst, który autor ma otwarty, zostaje otwarty: jego historia jest odtąd pusta, a nie „w trakcie wczytywania”.
    if (this.views.has(workId)) this.entries.set(workId, blank(Date.now()));
    else this.entries.delete(workId);
    this.publish(workId);
  }

  /** Jeden tekst mieści się w swoich granicach: ustępują treści, których lista nie zna, a potem najmniej ważne. */
  private async trim(workId: string, entry: Entry): Promise<void> {
    const held = this.texts.get(workId);
    if (!held) return;
    let count = held.size;
    let chars = 0;
    for (const size of held.values()) chars += size;
    const over = () => count > this.limits.versions || chars > this.limits.workChars;
    if (!over()) return;
    const known = new Set(entry.revisions.map((revision) => revision.id));
    const kept = ranked(entry.revisions, this.limits.recent, entry.opened).filter((revision) => held.has(revision.id));
    const drop: string[] = [];
    const leave = (id: string) => {
      drop.push(id);
      count -= 1;
      chars -= held.get(id) ?? 0;
    };
    for (const id of held.keys()) if (over() && !known.has(id)) leave(id);
    // Dwie najważniejsze (zwykle bieżąca i poprzednia) zostają, choćby same przekraczały granicę znaków.
    for (let at = kept.length - 1; at >= 2 && over(); at -= 1) leave((kept[at] as RevisionMeta).id);
    await this.dropTexts(workId, drop);
  }

  /** Całość mieści się w granicach urządzenia: teksty najdawniej otwierane ustępują pierwsze, razem z listą wersji. */
  private async evict(): Promise<void> {
    const { totalChars, works } = this.limits;
    if (this.total <= totalChars && this.listed.size <= works) return;
    const used: [string, number][] = [];
    for (const workId of new Set([...this.listed, ...this.texts.keys()])) {
      used.push([workId, this.entries.get(workId)?.used ?? (await this.read(workId))?.used ?? 0]);
    }
    used.sort((a, b) => a[1] - b[1]);
    // Z zapasem, żeby następna wersja nie zaczynała sprzątania od nowa.
    for (const [workId] of used) {
      if (this.total <= totalChars * 0.8 && this.listed.size <= Math.floor(works * 0.9)) break;
      await this.dropWork(workId);
    }
  }

  /** Autor otworzył tekst: jego historia, o ile jest na urządzeniu, staje się widoczna dla panelu. */
  open(workId: string): Promise<void> {
    return this.serial(async () => {
      await this.index();
      const known = this.entries.get(workId);
      // Lista, którą ta karta już trzyma, mogła tymczasem urosnąć na dysku za sprawą innej karty.
      if (known) await this.join(workId, known);
      const entry = known ?? (await this.load(workId));
      entry.used = Date.now();
      if (this.listed.has(workId) && entry.used - entry.savedUsed > USED_EVERY_MS) await this.writeList(workId, entry);
      if (!this.views.has(workId)) this.views.set(workId, UNREAD);
      this.publish(workId);
    });
  }

  /** Lista wersji z serwera. Błąd sieci wraca do pytającego, a to, co jest na urządzeniu, zostaje nietknięte. */
  refresh(workId: string): Promise<void> {
    const running = this.refreshing.get(workId);
    if (running) return running;
    const run = this.fetchList(workId).finally(() => {
      this.refreshing.delete(workId);
      this.during.delete(workId);
    });
    this.refreshing.set(workId, run);
    return run;
  }

  private async fetchList(workId: string): Promise<void> {
    await this.index();
    const epoch = this.epoch;
    const arrived: Seen[] = [];
    this.during.set(workId, arrived);
    const list = await this.backend.revisions(workId);
    await this.serial(async () => {
      if (epoch !== this.epoch) return;
      const entry = await this.load(workId);
      entry.revisions = [...list].sort(newestFirst);
      // Wszystko, co przyszło kanałem przed pytaniem, serwer miał już w odpowiedzi. To, co przyszło w trakcie,
      // mogło do niej nie trafić: dopisane po kolei drugi raz niczego nie psuje.
      for (const event of arrived) note(entry, event);
      entry.fetched = Date.now();
      entry.used ||= entry.fetched;
      await this.writeList(workId, entry);
      await this.trim(workId, entry);
      await this.evict();
      if (!this.views.has(workId) && this.entries.has(workId)) this.views.set(workId, UNREAD);
      this.publish(workId);
    });
  }

  /** Treść wersji z dysku albo z paczki, która dopiero na niego idzie; `null`, gdy urządzenie jej nie ma. */
  private async stored(workId: string, revisionId: string): Promise<string | null> {
    await this.index();
    for (const event of this.seen) {
      if (event.type !== "revision.labeled" && event.payload.workId === workId && event.payload.revisionId === revisionId) return event.payload.text;
    }
    let chars = this.texts.get(workId)?.get(revisionId);
    if (chars === undefined && !this.volatile && Date.now() - this.scanned > RESCAN_MS) {
      // Inna karta tej samej przeglądarki mogła zachować tę wersję później, niż ta karta czytała spis.
      await this.serial(async () => {
        await this.scan();
        this.publish(...this.views.keys());
      });
      chars = this.texts.get(workId)?.get(revisionId);
    }
    if (chars === undefined) return null;
    try {
      const value = await this.disk.get(textKey(workId, revisionId, chars));
      if (typeof value === "string") return value;
    } catch {
      return null;
    }
    // Spis mówił, że treść jest, a dysk jej nie ma: skasowała ją inna karta.
    const held = this.texts.get(workId);
    if (held?.get(revisionId) === chars) {
      held.delete(revisionId);
      this.total -= chars;
      this.publish(workId);
    }
    return null;
  }

  private keep(workId: string, revisionId: string, text: string, epoch: number): Promise<boolean> {
    return this.serial(async () => {
      if (epoch !== this.epoch) return false;
      await this.index();
      // Historia zostaje tylko dla tekstów, które autor otwierał na tym urządzeniu.
      if (!this.tracked(workId)) return false;
      if (!(await this.putText(workId, revisionId, text))) return false;
      await this.trim(workId, await this.load(workId));
      await this.evict();
      this.publish(workId);
      return true;
    });
  }

  /** Autor sam otworzył tę wersję: jej treść zostanie na urządzeniu dłużej niż innych. */
  private touch(workId: string, revisionId: string): void {
    const entry = this.entries.get(workId);
    if (!entry || entry.opened[0] === revisionId) return;
    entry.opened = [revisionId, ...entry.opened.filter((id) => id !== revisionId)].slice(0, OPENED);
    this.dirty.add(workId);
    this.flushSoon();
  }

  /**
   * Treść wersji, o którą prosi autor: z urządzenia, a gdy jej tu nie ma i jest połączenie — z serwera (i od razu
   * zostaje na urządzeniu). `null` znaczy: nie ma jej tutaj, a serwera nie ma jak zapytać. Błąd serwera wraca
   * do pytającego.
   */
  async text(workId: string, revisionId: string, online: boolean): Promise<string | null> {
    const epoch = this.epoch;
    const kept = await this.stored(workId, revisionId);
    if (kept === null && !online) return null;
    const text = kept ?? (await this.backend.revisionText(workId, revisionId));
    if (epoch !== this.epoch) return text;
    this.touch(workId, revisionId);
    if (kept === null) void this.keep(workId, revisionId, text, epoch).catch(() => {});
    return text;
  }

  /**
   * Autor otworzył tekst przy połączeniu. Po cichu, bez komunikatów i bez czekania na panel: lista wersji,
   * jeśli urządzenie ma ich mniej, niż tekst ma według biblioteki (`expected`), i treść tych wersji, do których
   * autor najpewniej wróci bez sieci. Każda treść to osobne małe pytanie, jedno po drugim; `stop` przerywa,
   * gdy autor wyszedł z tekstu. `head` to wersja, której treść biblioteka już ma: o nią serwer nie jest pytany.
   */
  async visit(workId: string, expected: number, stop: () => boolean = () => false, head?: { id: string; text: string }): Promise<void> {
    const epoch = this.epoch;
    const token = {};
    this.visits.set(workId, token);
    const over = () => stop() || epoch !== this.epoch || this.visits.get(workId) !== token;
    try {
      await this.open(workId);
      if (over()) return;
      if ((this.entries.get(workId)?.revisions.length ?? 0) < expected) await this.refresh(workId);
      if (dataSaver()) return;
      const entry = this.entries.get(workId);
      for (const revision of entry ? wanted(entry.revisions, this.limits, entry.opened) : []) {
        if (over()) return;
        if (this.texts.get(workId)?.has(revision.id)) continue;
        const text = head?.id === revision.id ? head.text : await this.backend.revisionText(workId, revision.id);
        // Dysk odmówił: kolejne próby skończyłyby się tak samo.
        if (!(await this.keep(workId, revision.id, text, epoch))) return;
      }
    } catch {
      // Bez sieci albo tekstu nie ma jeszcze na serwerze: następna okazja przyjdzie sama.
    } finally {
      if (this.visits.get(workId) === token) this.visits.delete(workId);
    }
  }

  /**
   * Zdarzenie, które właśnie przyszło z serwera kanałem na żywo. Wersja tekstu otwieranego na tym urządzeniu
   * zostaje razem z treścią, a nazwa wersji trafia na listę: tak historia nadąża za pisaniem bez jednego
   * dodatkowego pytania do serwera.
   */
  saw(event: StoredEvent): void {
    if (!isSeen(event)) return;
    try {
      const workId = event.payload.workId;
      this.during.get(workId)?.push(event);
      // Dopóki spis nie jest wczytany, nie wiadomo, czy tekst był tu otwierany: zdarzenie czeka na rozstrzygnięcie.
      if (this.scanned > 0 && !this.tracked(workId)) return;
      const entry = this.entries.get(workId);
      if (entry && note(entry, event)) {
        this.dirty.add(workId);
        this.publish(workId);
      }
      this.seen.push(event);
      this.flushSoon();
    } catch {
      // Zdarzenie o kształcie, którego ta wersja aplikacji nie zna, nie może zatrzymać kanału: historia jest tylko podręczna.
    }
  }

  private flushSoon(): void {
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined;
      void this.serial(() => this.flush()).catch(() => {});
    }, FLUSH_MS);
  }

  /** Zapisuje to, co przyszło kanałem na żywo i co zmieniło się na listach. */
  private async flush(): Promise<void> {
    await this.index();
    const epoch = this.epoch;
    const taken = new Set(this.seen);
    const batches = new Map<string, Seen[]>();
    for (const event of taken) {
      const workId = event.payload.workId;
      if (this.tracked(workId)) batches.set(workId, [...(batches.get(workId) ?? []), event]);
    }
    for (const workId of new Set([...batches.keys(), ...this.dirty])) {
      if (epoch !== this.epoch) return;
      if (!this.tracked(workId)) {
        this.dirty.delete(workId);
        continue;
      }
      const entry = await this.load(workId);
      for (const event of batches.get(workId) ?? []) {
        if (note(entry, event)) this.dirty.add(workId);
        if (event.type !== "revision.labeled") await this.putText(workId, event.payload.revisionId, event.payload.text);
      }
      if (this.dirty.has(workId)) await this.writeList(workId, entry);
      await this.trim(workId, entry);
      this.publish(workId);
    }
    // Treść jest już na dysku (albo dysk jej nie przyjął): dopiero teraz paczka może zniknąć z pamięci.
    this.seen = this.seen.filter((event) => !taken.has(event));
    await this.evict();
  }

  /**
   * Kasuje całą zachowaną historię: na życzenie autora albo gdy serwer wrócił z innym dziennikiem, bo wtedy
   * opisuje ona wersje, których serwer już nie ma.
   */
  forget(): Promise<void> {
    this.epoch += 1;
    this.seen = [];
    return this.serial(async () => {
      const open = [...this.views.keys()];
      this.entries.clear();
      this.listed.clear();
      this.texts.clear();
      this.dirty.clear();
      this.total = 0;
      try {
        await this.disk.clear();
        this.refused = null;
        this.indexed = Promise.resolve();
        this.scanned = Date.now();
      } catch (error) {
        // Dysk nie dał się wyczyścić: spis zostanie przeczytany od nowa i pokaże to, co naprawdę zostało.
        this.refuse(error);
        this.indexed = null;
      }
      // Teksty, które autor ma otwarte, zostają otwarte z pustą historią.
      for (const workId of open) this.entries.set(workId, blank(Date.now()));
      this.publish(...open);
    });
  }

  /** Ile historii leży na urządzeniu. Czyta spis od nowa, więc widzi też to, co zachowała inna karta. */
  usage(): Promise<KeptUsage> {
    return this.serial(async () => {
      await this.index();
      await this.scan();
      this.publish(...this.views.keys());
      let versions = 0;
      let chars = 0;
      for (const held of this.texts.values()) {
        versions += held.size;
        for (const size of held.values()) chars += size;
      }
      for (const workId of this.listed) {
        const stored = this.entries.get(workId) ?? (await this.read(workId));
        if (stored) chars += JSON.stringify(stored.revisions).length;
      }
      return { works: this.listed.size, versions, bytes: chars * 2, refused: this.refused, volatile: this.volatile };
    });
  }
}

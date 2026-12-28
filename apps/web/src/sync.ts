import { del, get, keys, set } from "idb-keyval";
import { useSyncExternalStore } from "react";
import {
  type AnyDraftEvent,
  type Capture,
  type EventPayloads,
  type EventType,
  type JournalWriting,
  type Library,
  type ServerInfo,
  type ServerMessage,
  type ShelfWriting,
  type StoredEvent,
  type Work,
  MAX_WRITING_SECONDS,
  apply,
  emptyLibrary,
  entryOf,
  isBlankWork,
  journalWritings,
  newId,
  shelfWritings,
  validate,
} from "@skryba/core";
import { type Backend, BackendError, type LinkStatus } from "./backend/types.ts";
import { deviceName } from "./device.ts";
import { saveFile } from "./lib/download.ts";
import { plural } from "./lib/history.ts";
import { openDisk } from "./lib/kept-disk.ts";
import { KeptHistory, type Unsent, unsentOf } from "./lib/kept.ts";

/** Komunikat na dole ekranu. */
export interface Notice {
  text: string;
  /** Jedno działanie przy komunikacie, np. „Cofnij”. Po kliknięciu komunikat znika. */
  action?: { label: string; run(): void };
  /** Mówi o czymś, czego nie da się powtórzyć (np. o odrzuconej zmianie): zostaje, dopóki autor go nie zamknie. */
  sticky?: boolean;
  /** Odróżnia komunikaty o tej samej treści, z których każdy niesie co innego (własny plik do zapisania). */
  key?: string;
}

/**
 * Lokalna kopia biblioteki.
 *
 * `base` to stan potwierdzony przez serwer (do zdarzenia nr `seq`). `pending`
 * to zmiany zrobione na tym urządzeniu, których serwer jeszcze nie potwierdził.
 * Widok dla interfejsu powstaje przez nałożenie `pending` na `base`, więc pisanie
 * działa od razu i bez sieci, a po połączeniu kolejka sama się opróżnia.
 */
export interface SyncState {
  ready: boolean;
  /** Pierwsze uruchomienie bez sieci: nie ma jeszcze żadnej kopii do pokazania. */
  needsNetwork: boolean;
  /**
   * Kopia choć raz w tej sesji dogoniła serwer: czego w niej nie ma, tego nie ma też na serwerze.
   * Dopóki to nieprawda, kopia z urządzenia może nie znać tekstu, który powstał gdzie indziej.
   */
  caughtUp: boolean;
  library: Library;
  link: LinkStatus;
  /** Serwer odpowiada, ale nie otwiera kanału zmian: to nie brak sieci, więc napisy nie mogą tak mówić. */
  blocked: boolean;
  pendingCount: number;
  info: ServerInfo | null;
  notice: Notice | null;
  /** Pamięć urządzenia nie odpowiedziała przy starcie na czas i dalej milczy: biblioteka jest (albo będzie) z serwera. */
  diskSilent: boolean;
}

interface Persisted {
  library: Library;
  seq: number;
  /** Wersja układu kopii; brak oznacza kopię sprzed wprowadzenia tego pola. */
  schema?: number;
}

/**
 * Teksty z kopii na urządzeniu, których serwer po wymianie biblioteki nie ma: czekają, aż autor zapisze je w pliku.
 * Liczby mówią, co jest w paczce: teksty, zapiski, opisy zbiorów, strony dodatkowe książek oraz szablony wpisu
 * i pytania dzienników.
 */
interface Orphans {
  at: string;
  works: number;
  captures: number;
  shelves: number;
  /** Paczka zapisana przez starszą aplikację tego pola nie ma. */
  pages?: number;
  /** Szablony wpisu i pytania na dziś; paczka zapisana przez starszą aplikację tych pól nie ma. */
  templates?: number;
  questions?: number;
  markdown: string;
}

/**
 * Końcówka kolejki w localStorage: to, czego zapis w IndexedDB mógł nie zdążyć przed zamknięciem strony.
 * Sama lista zmian nie wystarcza, żeby po ponownym otwarciu złożyć kolejkę tak, jak wyglądała w pamięci.
 */
interface Rescue {
  /** Cała kolejka karty, po kolei: zmiana z końcówki trafia za te, od których zależy. */
  order: string[];
  /** Zmiany, których IndexedDB jeszcze nie ma. */
  tail: AnyDraftEvent[];
  /** Zmiany zdjęte z kolejki (zastąpione nowszym autozapisem, przyjęte, odrzucone), które w IndexedDB wciąż mogą leżeć. */
  dropped: string[];
}

const SNAPSHOT_KEY = "skryba.snapshot";
const PENDING_KEY = "skryba.pending";
const ORPHANS_KEY = "skryba.orphans";
/** Klucz w localStorage na zmiany, których zapis w IndexedDB mógł nie zdążyć przed zamknięciem strony. */
const RESCUE_KEY = "skryba.rescue";
const BLOB_PREFIX = "skryba.blob.";
const blobKey = (sha: string) => `${BLOB_PREFIX}${sha}`;
const tabLock = (tab: string) => `skryba.tab.${tab || "dawna"}`;

/**
 * Wersja układu kopii na urządzeniu. Rośnie, gdy przybywa rodzaj zdarzenia, pole zdarzenia zapisywane
 * w bibliotece albo pole liczone z historii: starsza aplikacja je pomijała, więc jej kopia czeka na świeżą migawkę.
 */
const SNAPSHOT_SCHEMA = 14;

/** Jak długo kolejne autozapisy tego samego tekstu sklejają się w kolejce w jedną wersję, licząc od pierwszego. */
const COALESCE_MS = 5 * 60 * 1000;

/** Ile czekać na brakujące zdarzenie, zanim kopia zostanie odświeżona z migawki serwera. */
const GAP_MS = 3000;

/** Odstęp przed ponowieniem nieudanej wysyłki; po każdej porażce rośnie dwukrotnie, do minuty. */
const RETRY_MS = 2000;
const RETRY_MAX_MS = 60_000;

/** Największa partia zdarzeń w jednym żądaniu: liczba zdarzeń i łączna długość ich tekstów. */
const BATCH_EVENTS = 50;
const BATCH_CHARS = 4_000_000;

/** Co ile karta sprawdza, czy inna karta nie zniknęła, zostawiając niewysłane zmiany. */
const ADOPT_MS = 30_000;
/** Po tylu milisekundach dysk, który jeszcze nie odpowiedział, dostaje drugie pytanie o listę kluczy. */
const DISK_RETRY_MS = 250;

/** Po ilu z rzędu odmowach serwera (innych niż „zaloguj się”) autor dowiaduje się, że zmiany nie wychodzą. */
const REFUSED_SENDS = 3;

/** Jak długo przeładowanie czeka na zapis kolejki na dysku, zanim uzna, że dysk go nie skończy. */
const SAVED_WAIT_MS = 10_000;

/**
 * Jak długo start czeka na odczyty z dysku, zanim weźmie bibliotekę z serwera. WebKit potrafi trzymać całą bazę
 * IndexedDB pod transakcją strony, którą uśpił (na przykład tej, z której autor wyszedł do logowania): odczyty
 * nowej strony czekają wtedy, aż uśpiona zniknie, czasem wiele minut.
 */
const DISK_WAIT_MS = 3000;

/** Prawda, gdy `work` nie skończyło się w czasie `ms`. */
function lateAfter(work: Promise<void>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), ms);
    void work.then(() => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export class Sync {
  private base: Library = emptyLibrary();
  private seq = 0;
  private pending: AnyDraftEvent[] = [];
  /** Ostatnio policzona biblioteka z kolejką i to, z czego powstała (`optimistic`). */
  private shown: { base: Library; pending: AnyDraftEvent[]; library: Library } | null = null;
  /** Zmiany wysłane w tym połączeniu, które czekają na powrót kanałem na żywo. */
  private inFlight = new Set<string>();
  /**
   * Zmiany, które mogły już dotrzeć na serwer: wybrane do wysyłki (odpowiedź mogła przepaść)
   * albo wczytane z dysku. Takiej zmiany nie wolno podmienić nowszym autozapisem, bo serwer
   * zobaczyłby dwie wersje z tej samej podstawy i uznał je za rozjazd urządzeń.
   */
  private sent = new Set<string>();
  /** Zapiski utworzone z treści zmian, których serwer nie przyjął. */
  private rescues = new Set<string>();
  /** Zmiany, których serwer nie przyjmuje, a których treści nie da się już odłożyć inaczej: czekają na urządzeniu. */
  private parked = new Set<string>();
  /** Ostatni autozapis edytora, który wolno zastąpić następnym, i chwila pierwszego zapisu w tej serii. */
  private chain: { id: string; since: number } | null = null;
  private state: SyncState = {
    ready: false,
    needsNetwork: false,
    caughtUp: false,
    library: this.base,
    link: "offline",
    blocked: false,
    pendingCount: 0,
    info: null,
    notice: null,
    diskSilent: false,
  };
  /** Komunikaty: na ekranie jest ostatni, a pod nim czekają te, które mają zostać do zamknięcia. */
  private notices: Notice[] = [];
  /** Licznik komunikatów oddających plik: każdy dostaje własny klucz. */
  private offers = 0;
  private listeners = new Set<() => void>();
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = RETRY_MS;
  private flushing = false;
  private recovering = false;
  /** Lokalna kopia pochodzi ze starszej wersji aplikacji i czeka na świeżą migawkę. */
  private stale = false;
  /** Serwer ma inny dziennik niż ta kopia; do przyjęcia jego migawki zdarzenia z kanału nie pasują do niczego. */
  private foreign = false;
  private loading: Promise<void> | null = null;
  /** Zdarzenia, które przyszły przed swoją kolejnością i czekają na brakujące numery. */
  private ahead = new Map<number, StoredEvent>();
  private gapTimer: ReturnType<typeof setTimeout> | undefined;
  /** Zapisy na dysk idą jeden po drugim, żeby starszy stan nie nadpisał nowszego. */
  private writes: Promise<void> = Promise.resolve();
  private queueDirty = false;
  /** Zmiany, które na pewno leżą już w IndexedDB. */
  private durable = new Set<string>();
  /** Zmiany zdjęte z kolejki, dopóki zapis kolejki bez nich nie dotrze do IndexedDB. */
  private gone = new Set<string>();
  /** W localStorage leży końcówka tej karty: każda zmiana kolejki musi ją odświeżyć, żeby nie została nieaktualna. */
  private rescued = false;
  /** Wspólnej kolejki nie udało się przeczytać: zanim cokolwiek ją nadpisze, trzeba spróbować jeszcze raz. */
  private unread = false;
  /** Odpowiedź dysku na ostatni nieudany odczyt wspólnej kolejki: z nią zapis, który przez to nie ruszył, mówi dlaczego. */
  private unreadWhy: unknown = null;
  /**
   * Zmiany wczytane w tej karcie z dysku. Cudzy klucz, którego nie udało się posprzątać, nie przynosi ich
   * drugi raz: serwer mógł je już przyjąć, a wtedy wróciłyby na ekran jako nowsze od tego, co po nich powstało.
   */
  private adopted = new Set<string>();
  /** Dysk urządzenia choć raz odpowiedział tej karcie: gdy potem milczy, to chwilowa odmowa, a nie przeglądarka bez dysku. */
  private diskAnswered = false;
  private storageWarned = false;
  /** Teksty z urządzenia, które czekają na zapisanie w pliku: klucz w IndexedDB i paczka. */
  private orphans = new Map<string, Orphans>();
  private orphansOffer: Notice | null = null;
  /** Kolejne wysyłki, na które serwer odpowiedział błędem, i komunikat, który o tym mówi. */
  private refusedSends = 0;
  private refusedNotice: Notice | null = null;
  /** Komunikat o kanale na żywo, którego serwer nie otwiera, choć odpowiada. */
  private blockedNotice: Notice | null = null;
  /** Strona właśnie znika (zamknięcie, przeładowanie): zapis musi być natychmiastowy. */
  private leaving = false;
  /** Każda karta ma własną kolejkę na dysku; wspólną dwie karty nadpisywałyby sobie nawzajem. */
  private readonly tab = newId();
  private queueKey = PENDING_KEY;
  private locks: LockManager | null = null;
  readonly backend: Backend;
  private readonly persist: boolean;
  /** Historia wersji zachowana na urządzeniu, w osobnej bazie obok kolejki: panel historii czyta ją bez sieci. */
  readonly history: KeptHistory;

  private readonly diskWait: number;

  constructor(backend: Backend, diskWait = DISK_WAIT_MS) {
    this.backend = backend;
    this.diskWait = diskWait;
    this.persist = !backend.demo;
    this.history = new KeptHistory(backend, this.persist ? openDisk() : null);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): SyncState => this.state;

  private publish(patch: Partial<Omit<SyncState, "notice">> = {}): void {
    this.state = { ...this.state, ...patch, library: this.optimistic(), pendingCount: this.pending.length, notice: this.notices[this.notices.length - 1] ?? null };
    for (const listener of this.listeners) listener();
  }

  /**
   * Biblioteka, którą widzi autor: stan potwierdzony przez serwer i na nim zmiany z kolejki. Dopóki ani jedno,
   * ani drugie się nie zmieniło, to ten sam obiekt: komunikat albo zmiana stanu połączenia nie każą widokom
   * liczyć wszystkiego od nowa, a kolejka nie jest składana drugi raz. Zmiana dopisana na koniec kolejki dolicza
   * się do poprzedniego wyniku, więc długa kolejka (wgrywanie plików, praca bez sieci) nie jest odtwarzana cała
   * przy każdej następnej zmianie. Kolejka i stan zmieniają się tylko przez podstawienie nowego obiektu.
   */
  private optimistic(): Library {
    const { base, pending } = this;
    if (pending.length === 0) {
      this.shown = null;
      return base;
    }
    const shown = this.shown;
    if (shown?.base === base && shown.pending === pending) return shown.library;
    const kept = shown?.base === base && shown.pending.length <= pending.length && shown.pending.every((event, index) => event === pending[index]) ? shown : null;
    const library = kept ? pending.slice(kept.pending.length).reduce(applySafely, kept.library) : pending.reduce(applySafely, base);
    this.shown = { base, pending, library };
    return library;
  }

  async start(): Promise<void> {
    if (this.persist) {
      await this.claimTab();
      // Start czeka na odczyty z dysku, ale z blokadami kart nie bez końca: kolejka tej karty jest nowa i pusta,
      // a to, co zostało po zamkniętych kartach, i tak bywa przejmowane później, przy działającej aplikacji.
      // Bez blokad kolejka jest jedna, wspólna: wysyłka przed jej wczytaniem rozdzieliłaby ją z końcówkami.
      const disk = this.readDisk();
      if (this.locks && (await lateAfter(disk, this.diskWait))) this.diskIsSilent(disk);
      else await disk;
      window.addEventListener("pagehide", () => {
        this.leaving = true;
        this.persistNow();
      });
      window.addEventListener("pageshow", () => {
        this.leaving = false;
      });
      document.addEventListener("visibilitychange", () => {
        if (hidden()) this.persistNow();
        else void this.adoptLeftovers();
      });
      if (this.locks) setInterval(() => void this.adoptLeftovers(), ADOPT_MS);
      void this.announceOrphans();
      void navigator.storage?.persist?.();
    }
    if (!this.state.ready) await this.loadSnapshot();
    this.backend.connect(
      () => this.seq,
      (message) => this.onMessage(message),
      (link, blocked) => {
        this.publish({ link, blocked: link === "offline" && blocked === true });
        this.channelBlocked(link, blocked === true);
        if (link === "online") {
          if (!this.state.ready || this.stale || this.foreign) void this.loadSnapshot();
          void this.refreshInfo();
          this.retryDelay = RETRY_MS;
          void this.flush();
        }
      },
    );
  }

  /**
   * Odczyty startu: kopia biblioteki, wspólna kolejka i to, co zostało po zamkniętych kartach. Gdy start przestał
   * na nie czekać, kończą się w tle: kopia z dysku otwiera wtedy aplikację tylko, jeśli serwer jeszcze tego nie zrobił.
   */
  private async readDisk(): Promise<void> {
    const snapshot = await get<Persisted>(SNAPSHOT_KEY).then(
      (value) => {
        this.diskAnswered = true;
        return value;
      },
      () => undefined,
    );
    const found = snapshot !== undefined && !this.state.ready;
    if (snapshot && found) {
      // Kopia zapisana przez starszą wersję aplikacji może nie mieć nowszych pól biblioteki albo skutków
      // zdarzeń, których tamta wersja nie znała. Uzupełni je świeża migawka z serwera.
      this.stale = !("activity" in snapshot.library) || (snapshot.schema ?? 1) < SNAPSHOT_SCHEMA;
      this.base = { ...emptyLibrary(), ...snapshot.library };
      this.seq = snapshot.seq;
    }
    // Bez blokad kart kolejka jest jedna, wspólna, jak dawniej.
    if (!this.locks) await this.readShared();
    await this.adoptLeftovers();
    // Migawka z serwera, która doszła w trakcie tych odczytów, jest nowsza i już otworzyła aplikację.
    if (found && !this.state.ready) this.publish({ ready: true, needsNetwork: false });
  }

  /**
   * Dysk nie odpowiedział na czas. Aplikacja otwiera się z migawki serwera, a zmiany autora, których dysk nie
   * przyjmie, dopóki milczy, idą od razu także do localStorage (`rescued`). Gdy dysk odpowie, zmiany po zamkniętych
   * kartach wchodzą do kolejki tak samo jak przy każdym późniejszym przeglądzie.
   */
  private diskIsSilent(disk: Promise<void>): void {
    const notice: Notice = {
      text: "Pamięć tego urządzenia nie odpowiada, więc biblioteka przyszła z serwera. Zmiany, które czekały tu na wysłanie, wrócą, gdy pamięć odpowie.",
      sticky: true,
    };
    this.rescued = true;
    this.pushNotice(notice);
    this.publish({ diskSilent: true });
    void disk.then(() => {
      this.removeNotice(notice);
      this.publish({ diskSilent: false });
    });
  }

  /**
   * Bierze blokadę tej karty na cały czas jej życia. Po niej inne karty poznają, czy kolejka
   * zapisana na dysku ma jeszcze właściciela, czy można ją przejąć.
   */
  private async claimTab(): Promise<void> {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) return;
    try {
      await new Promise<void>((held, failed) => {
        locks
          .request(tabLock(this.tab), () => {
            held();
            return new Promise<never>(() => {});
          })
          .catch(failed);
      });
      this.locks = locks;
      this.queueKey = `${PENDING_KEY}.${this.tab}`;
    } catch {
      /* przeglądarka odmawia blokad: zostaje jedna wspólna kolejka */
    }
  }

  /**
   * Wspólna kolejka przeglądarki bez blokad kart. Nieudany odczyt to nie pusta kolejka: dopóki się nie
   * powiedzie, nic jej nie nadpisze, bo mogą w niej czekać zmiany z poprzedniego otwarcia aplikacji.
   */
  private async readShared(): Promise<boolean> {
    try {
      const adopted = this.absorb(await get<unknown>(PENDING_KEY));
      this.unread = false;
      this.diskAnswered = true;
      return adopted;
    } catch (error) {
      this.unread = true;
      this.unreadWhy = error;
      return false;
    }
  }

  /**
   * Dokłada do kolejki zmiany znalezione na dysku: kolejkę z IndexedDB i końcówkę z localStorage. Mogły już
   * raz wyjść na serwer, więc idą przed nowe i nie sklejają się z nimi. Końcówka mówi, które zmiany z IndexedDB
   * straciły ważność i w jakiej kolejności powstały pozostałe: bez tego wersja tekstu trafiłaby przed zdarzenie,
   * które ten tekst zakłada, a autozapis zastąpiony nowszym wyglądałby na serwerze jak rozjazd urządzeń.
   */
  private absorb(disk: unknown, rescue?: Rescue): boolean {
    const dropped = new Set(rescue?.dropped);
    const queue = this.pending.filter((event) => !dropped.has(event.id));
    const fresh: AnyDraftEvent[] = [];
    // Zmiana z dysku staje na początku, przed zmianami tej karty. Wyjątek: gdy na tym samym dysku stała za zmianą,
    // którą ta karta już ma (dwie zamknięte karty mogły zostawić te same zmiany), staje dopiero za nią.
    let at = 0;
    for (const event of [...(Array.isArray(disk) ? (disk as AnyDraftEvent[]) : []), ...(rescue?.tail ?? [])]) {
      if (!event || typeof event.id !== "string" || typeof event.type !== "string" || dropped.has(event.id)) continue;
      const held = queue.findIndex((item) => item.id === event.id);
      if (held >= 0) at = Math.max(at, held + 1);
      if (held >= 0 || this.adopted.has(event.id)) continue;
      queue.splice(at, 0, event);
      at += 1;
      fresh.push(event);
    }
    // Zmiany, które końcówka zna, zajmują między sobą jej kolejność; pozostałe zostają tam, gdzie stały.
    const rank = new Map((rescue?.order ?? []).map((id, index) => [id, index]));
    const slots = queue.flatMap((event, index) => (rank.has(event.id) ? [index] : []));
    const ordered = slots.map((slot) => queue[slot] as AnyDraftEvent).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    slots.forEach((slot, index) => {
      queue[slot] = ordered[index] as AnyDraftEvent;
    });
    if (queue.length === this.pending.length && queue.every((event, index) => event === this.pending[index])) return false;
    for (const event of this.pending) if (dropped.has(event.id)) this.gone.add(event.id);
    for (const event of fresh) {
      this.sent.add(event.id);
      this.adopted.add(event.id);
    }
    this.pending = queue;
    return true;
  }

  /**
   * Przejmuje to, co zostało po kartach, których już nie ma: ich kolejki z IndexedDB (także wspólną
   * kolejkę starszej wersji aplikacji) i zmiany odłożone w localStorage w chwili zamykania strony.
   * Kończy się, gdy wszystko, co dało się przeczytać, jest w kolejce tej karty; zapis u siebie
   * i sprzątanie cudzych kluczy idą dalej w tle.
   */
  private async adoptLeftovers(): Promise<void> {
    if (!this.persist) return;
    // Kolejka i końcówka tej samej karty idą razem: dopiero obie mówią, co czeka i w jakiej kolejności.
    const left = new Map<string, { queue?: string; rescue?: string }>();
    let listed = true;
    try {
      for (const key of await this.listKeys()) {
        if (typeof key !== "string" || key === this.queueKey || (key !== PENDING_KEY && !key.startsWith(`${PENDING_KEY}.`))) continue;
        left.set(key.slice(PENDING_KEY.length + 1), { queue: key });
      }
      this.diskAnswered = true;
    } catch {
      listed = false;
    }
    // Wspólna kolejka dopiero po liście kluczy: od jej wczytania do końcówek, które mówią, co w niej straciło
    // ważność, nie ma już czekania na dysk. W takiej przerwie wysyłka zabrałaby z kolejki autozapis zastąpiony
    // nowszym, a serwer zobaczyłby w tych dwóch wersjach rozjazd urządzeń.
    let adopted = this.unread ? await this.readShared() : false;
    // Dysk nie podał kluczy albo nie dał przeczytać wspólnej kolejki: końcówka bez swojej kolejki trafiłaby w złe
    // miejsce, więc wszystko czeka na następną okazję. Inaczej tylko w przeglądarce, w której dysk nie odpowiedział
    // tej karcie ani razu: tam końcówki są jedynym, co zostaje po zamkniętych kartach.
    const blind = !listed || (!this.locks && this.unread);
    if (!blind || !this.diskAnswered) {
      for (const key of rescueKeys()) {
        const owner = key.slice(RESCUE_KEY.length + 1);
        if (owner !== this.tab) left.set(owner, { ...left.get(owner), rescue: key });
      }
      // Bez blokad kart końcówka bez własnej kolejki należy do wspólnej, już wczytanej: staje przy niej od razu,
      // przed kolejkami kart, na których odczyt trzeba czekać. Z blokadami wspólna kolejka jest jednym z kluczy
      // na liście i musi zostać przed swoimi końcówkami, więc kolejność listy się nie zmienia.
      const owners = this.locks ? [...left] : [...left].sort(([, a], [, b]) => Number(a.queue !== undefined) - Number(b.queue !== undefined));
      for (const [owner, found] of owners) if (await this.adoptFrom(owner, found)) adopted = true;
    }
    if (adopted) {
      this.publish();
      void this.flush();
    }
  }

  /**
   * Lista kluczy z dysku. Dysk, który tej karcie jeszcze ani razu nie odpowiedział, a w localStorage leży czyjaś
   * końcówka, dostaje po chwili drugie pytanie: po jednorazowej awarii przy starcie końcówka poszłaby na serwer
   * sama, a jej kolejka wróciłaby później jako starsza wersja tego samego tekstu.
   */
  private async listKeys(): Promise<IDBValidKey[]> {
    try {
      return await keys();
    } catch (error) {
      if (this.diskAnswered || rescueKeys().length === 0) throw error;
      await new Promise((resolve) => setTimeout(resolve, DISK_RETRY_MS));
      return keys();
    }
  }

  /**
   * Przejmuje kolejkę i końcówkę jednej karty, o ile tej karty już nie ma. Wynik (czy coś przybyło) jest
   * znany, gdy zmiany są w pamięci. Na zapis nikt nie czeka: gdyby się zawiesił, aplikacja i tak ma zmiany
   * u siebie i może je wysłać, a cudze klucze po prostu zostaną do następnej okazji.
   */
  private adoptFrom(owner: string, found: { queue?: string; rescue?: string }): Promise<boolean> {
    return new Promise<boolean>((taken) => {
      const run = async (): Promise<void> => {
        try {
          const disk = found.queue ? await get<unknown>(found.queue) : undefined;
          taken(this.absorb(disk, found.rescue ? readRescue(found.rescue) : undefined));
        } catch {
          // Dysk odmówił odczytu: sama końcówka bez kolejki trafiłaby w złe miejsce, więc czekają obie.
          taken(false);
          return;
        }
        // Wspólnej kolejki nie dało się przeczytać, więc zapisu i tak nie będzie, a cudze klucze zostają do następnej
        // okazji. Zapis zlecony stąd zaczynałby od kolejnego przeglądu po zamkniętych kartach, a ten zlecałby
        // następny zapis: bez końca, dopóki dysk nie odpowie.
        if (this.unread) return;
        // Najpierw zapis u siebie, dopiero potem znikają cudze klucze: w żadnej chwili zmiany nie ma nigdzie.
        await this.queueWrite();
        if (found.queue) await del(found.queue);
        if (found.rescue) localStorage.removeItem(found.rescue);
      };
      // Dysk odmówił zapisu: klucze zostają i spróbujemy przy następnej okazji.
      const guarded = () => run().catch(() => {});
      if (!this.locks) void guarded();
      else this.locks.request(tabLock(owner), { ifAvailable: true }, (lock) => (lock ? guarded() : taken(false))).catch(() => taken(false));
    });
  }

  /** Jedno pobranie migawki naraz, także gdy prosi o nią kilka miejsc. */
  private loadSnapshot(): Promise<void> {
    this.loading ??= this.fetchSnapshot().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async fetchSnapshot(): Promise<void> {
    let snapshot: { library: Library; seq: number };
    try {
      snapshot = await this.backend.snapshot();
    } catch {
      if (!this.state.ready) this.publish({ needsNetwork: true });
      return;
    }
    if (this.foreign) {
      // Inny dziennik: numery nic nie znaczą, bierzemy migawkę bez porównywania. Zanim stara kopia
      // zniknie, teksty, których serwer nie ma, zostają odłożone do pliku dla autora.
      this.keepOrphans(snapshot.library);
      this.foreign = false;
      this.inFlight.clear();
      // Zachowana historia opisuje wersje dziennika, którego serwer już nie ma.
      void this.history.forget();
    } else if (this.stale && this.state.ready && snapshot.seq < this.seq) {
      // Zdarzenie, które przyszło kanałem na żywo w trakcie pobierania, jest nowsze niż migawka: zostajemy przy nim.
      return;
    }
    this.stale = false;
    this.adopt(snapshot);
    this.publish({ ready: true, needsNetwork: false, caughtUp: true });
    this.scheduleSnapshot();
    void this.flush();
  }

  private adopt(snapshot: { library: Library; seq: number }): void {
    this.base = { ...emptyLibrary(), ...snapshot.library };
    this.seq = snapshot.seq;
    this.ahead.clear();
    clearTimeout(this.gapTimer);
  }

  /**
   * Naprawia kopię, która rozjechała się z serwerem: bierze jego migawkę i zdejmuje z kolejki
   * zmiany, które serwer już ma. Bez tego zmiana przyjęta, ale nieobecna w kopii, wisiałaby
   * w kolejce bez końca, a jej skutki (np. zapisek) nigdy nie dostałyby dalszego ciągu.
   */
  private async resync(accepted: string[] = []): Promise<void> {
    try {
      const snapshot = await this.backend.snapshot();
      if (this.foreign || snapshot.seq < this.seq) return;
      this.adopt(snapshot);
      const settled = new Set(accepted);
      this.pending = this.pending.filter((event) => !settled.has(event.id));
      for (const id of accepted) {
        this.inFlight.delete(id);
        this.gone.add(id);
      }
      this.publish();
      this.saveQueue();
      this.scheduleSnapshot();
    } catch {
      /* bez sieci kopia zostaje, jaka jest; naprawi ją następne połączenie */
    }
  }

  /** Pyta serwer od nowa, co umie: po zmianie połączenia z dostawcą modeli lista firm i model domyślny są już inne. */
  reloadInfo(): Promise<void> {
    return this.refreshInfo();
  }

  private async refreshInfo(): Promise<void> {
    try {
      this.publish({ info: await this.backend.info() });
    } catch {
      /* informacje o serwerze nie są niezbędne do pisania */
    }
  }

  private onMessage(message: ServerMessage): void {
    if (message.t === "reset") {
      // Serwer ma inny dziennik niż ta kopia (np. po odtworzeniu z kopii zapasowej). Numer zostaje
      // nietknięty: dopóki migawka nie dotrze, każde połączenie skończy się tym samym komunikatem,
      // zamiast dołożyć zdarzenia nowego dziennika do starej kopii. Niewysłane zmiany zostają w kolejce.
      this.foreign = true;
      void this.loadSnapshot();
      return;
    }
    if (this.foreign) return;
    if (message.t === "hello") {
      // Kanał dogonił serwer: wszystko, co serwer przyjął wcześniej, już tu dotarło.
      // Reszta kolejki idzie jeszcze raz; serwer rozpoznaje powtórki po identyfikatorze.
      this.inFlight.clear();
      this.retryDelay = RETRY_MS;
      if (!this.state.caughtUp) this.publish({ caughtUp: true });
      void this.flush();
      void this.recoverBlobs();
      return;
    }
    const event = message.event;
    if (event.seq > this.seq + 1) {
      // Numer nie po kolei: zdarzenie czeka na poprzednie, żeby żadna zmiana nie przepadła.
      this.ahead.set(event.seq, event);
      clearTimeout(this.gapTimer);
      this.gapTimer = setTimeout(() => void this.resync(), GAP_MS);
      return;
    }
    if (event.seq <= this.seq) {
      this.settle(event.id);
    } else {
      for (let next: StoredEvent | undefined = event; next; next = this.ahead.get(this.seq + 1)) {
        this.ahead.delete(next.seq);
        try {
          this.base = apply(this.base, next);
        } catch (error) {
          // Zdarzenie, którego ta wersja aplikacji nie umie złożyć, nie może zatrzymać wszystkich następnych.
          console.error(`Pominięto zdarzenie nr ${next.seq} (${next.type}).`, error);
        }
        this.seq = next.seq;
        this.settle(next.id);
        this.history.saw(next);
      }
      if (this.ahead.size === 0) clearTimeout(this.gapTimer);
    }
    this.publish();
    this.saveQueue();
    this.scheduleSnapshot();
  }

  /** Zmiana wróciła z serwera: jest już w potwierdzonym stanie, więc schodzi z kolejki. */
  private settle(id: string): void {
    this.inFlight.delete(id);
    this.sent.delete(id);
    if (!this.pending.some((p) => p.id === id)) return;
    this.pending = this.pending.filter((p) => p.id !== id);
    this.gone.add(id);
  }

  /**
   * Zapisuje zmianę: od razu widać ją w interfejsie, trafia do kolejki
   * i przy najbliższej okazji na serwer. Zwraca błąd po polsku, gdy zmiana nie ma sensu.
   */
  dispatch<T extends EventType>(type: T, payload: EventPayloads[T]): string | null {
    const event = { id: newId(), at: new Date().toISOString(), device: deviceName(), type, payload } as AnyDraftEvent;
    const reason = validate(this.state.library, event, true);
    if (reason) return reason;
    const now = Date.parse(event.at);
    const autosave = event.type === "work.revised" && event.payload.origin === "editor";
    const last = this.pending[this.pending.length - 1];
    if (
      event.type === "work.revised" &&
      autosave &&
      last?.type === "work.revised" &&
      last.payload.origin === "editor" &&
      last.payload.workId === event.payload.workId &&
      this.chain?.id === last.id &&
      !this.sent.has(last.id) &&
      now - this.chain.since < COALESCE_MS
    ) {
      // Niewysłany autozapis tego samego tekstu: zastąp go nowszym, zachowując podstawę.
      event.payload.baseRevisionId = last.payload.baseRevisionId;
      // Czas pisania zastąpionej wersji przechodzi na nową: inaczej znikałby razem z nią.
      const seconds = Math.min(MAX_WRITING_SECONDS, (last.payload.seconds ?? 0) + (event.payload.seconds ?? 0));
      if (seconds > 0) event.payload.seconds = seconds;
      this.pending = [...this.pending.slice(0, -1), event];
      this.gone.add(last.id);
      this.chain = { id: event.id, since: this.chain.since };
    } else {
      // Każda inna zmiana kończy sklejanie, a zastąpić można tylko ostatnią zmianę w kolejce. Na tym stoi
      // migawka książki (`snapshot.taken`): wersje, które wskazuje, czekają przed nią i żaden późniejszy
      // autozapis ich nie zastąpi. Kto to zmienia, musi osobno chronić wersje wskazane przez migawki z kolejki.
      this.pending = [...this.pending, event];
      this.chain = autosave ? { id: event.id, since: now } : null;
    }
    this.publish();
    this.saveQueue();
    void this.flush();
    return null;
  }

  /** Wersje i nazwy wersji tekstu, które czekają w kolejce: historia pokazuje je bez sieci. Kolejki nie zmienia. */
  queuedRevisions(workId: string): Unsent {
    return unsentOf(this.pending, workId);
  }

  /**
   * Autor sam kazał zapisać wersję: ostatnia zmiana w kolejce zostaje osobną wersją, także gdy jeszcze nie
   * wyszła. Następny autozapis tego tekstu stanie za nią, zamiast ją zastąpić.
   */
  keepLast(): void {
    this.chain = null;
  }

  /** Zachowuje plik lokalnie, żeby zapisek ze zdjęciem lub nagraniem przetrwał brak sieci. */
  async stashBlob(sha: string, blob: Blob): Promise<void> {
    if (this.persist) await set(blobKey(sha), blob);
    else demoBlobs.set(sha, blob);
  }

  /** Plik odłożony na urządzeniu, do pokazania. Błąd odczytu wygląda tu jak brak pliku. */
  async localBlob(sha: string): Promise<Blob | undefined> {
    return this.storedBlob(sha).catch(() => undefined);
  }

  /** Jak `localBlob`, ale błąd dysku jest błędem: przy wysyłce „nie udało się przeczytać” to nie „już wysłane”. */
  private async storedBlob(sha: string): Promise<Blob | undefined> {
    if (!this.persist) return demoBlobs.get(sha);
    return get<Blob>(blobKey(sha));
  }

  /**
   * Usuwa plik odłożony na urządzeniu, gdy nie należy już do żadnego zapisku: strona usunięta
   * z serii, nagranie zastąpione nowym, porzucone okno. Plik zapisku z biblioteki zostaje.
   */
  async forgetBlob(sha: string): Promise<void> {
    const used = Object.values(this.state.library.captures).some((capture) => capture.blobs.some((ref) => ref.sha === sha));
    if (used) return;
    if (this.persist) await del(blobKey(sha)).catch(() => {});
    else demoBlobs.delete(sha);
  }

  private unsent(): AnyDraftEvent[] {
    return this.pending.filter((event) => !this.inFlight.has(event.id) && !this.parked.has(event.id));
  }

  /** Następna partia do wysyłki: po kolei, nie więcej zdarzeń i tekstu, niż serwer przyjmie w jednym żądaniu. */
  private nextBatch(): AnyDraftEvent[] {
    const batch: AnyDraftEvent[] = [];
    let size = 0;
    for (const event of this.unsent()) {
      const weight = weightOf(event);
      if (batch.length >= BATCH_EVENTS || (batch.length > 0 && size + weight > BATCH_CHARS)) break;
      batch.push(event);
      size += weight;
    }
    return batch;
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.foreign || this.state.link === "offline") return;
    const batch = this.nextBatch();
    if (batch.length === 0) return;
    this.flushing = true;
    clearTimeout(this.retryTimer);
    let failed = false;
    /** Odpowiedź, którą serwer zatrzymał tę wysyłkę; brak sieci i wygasłe logowanie mają własne ścieżki. */
    let refusal: BackendError | null = null;
    try {
      // Od tej chwili zdarzenia mogą dotrzeć na serwer, nawet jeśli odpowiedź przepadnie albo wysyłka
      // załączników potrwa: żaden nowszy autozapis nie może już zająć ich miejsca.
      for (const event of batch) {
        this.inFlight.add(event.id);
        this.sent.add(event.id);
      }
      const { held, refused } = await this.uploadBlobs(batch);
      refusal = refused;
      const ready = batch.filter((event) => !held.has(captureOf(event) ?? "") && this.pending.includes(event));
      for (const event of batch) if (!ready.includes(event)) this.inFlight.delete(event.id);
      failed = held.size > 0;
      if (ready.length > 0) {
        const result = await this.backend.postEvents(ready);
        if (this.state.link === "auth") this.publish({ link: "online", blocked: false });
        this.drop(result.rejected);
        // Serwer ma zmianę i nie jest dalej niż ta kopia, a zmiana wciąż czeka w kolejce:
        // kopia ją zgubiła. Zdarzenia przychodzą po kolei, więc w zdrowej kopii to niemożliwe.
        const lost = result.accepted.filter((id) => this.pending.some((event) => event.id === id));
        if (lost.length > 0 && result.seq <= this.seq) await this.resync(lost);
      }
    } catch (error) {
      failed = true;
      for (const event of batch) this.inFlight.delete(event.id);
      // Sesja wygasła przy otwartym kanale: bez tego autor nie dowiedziałby się, że zmiany nie wychodzą.
      if (error instanceof BackendError && error.status === 401) this.publish({ link: "auth", blocked: false });
      else if (error instanceof BackendError && error.status >= 400) refusal = error;
    } finally {
      this.flushing = false;
      this.countRefusal(failed, refusal);
      // Potwierdzone zdarzenia wracają kanałem na żywo i wtedy znikają z kolejki; to, co doszło
      // w trakcie wysyłki, idzie od razu, a po porażce — po przerwie, która rośnie z każdą kolejną.
      const delay = failed ? this.retryDelay : 0;
      this.retryDelay = failed ? Math.min(RETRY_MAX_MS, this.retryDelay * 2) : RETRY_MS;
      if (this.unsent().length > 0) this.retryTimer = setTimeout(() => void this.flush(), delay);
    }
  }

  /**
   * Wysyła załączniki zapisków z partii. Zwraca zapiski, których plik nie doszedł: one i ich dalsze
   * zmiany czekają na następne podejście, a reszta partii idzie dalej. Zapisek, którego pliku serwer
   * nie przyjmie nigdy (za duży, zły rodzaj), schodzi z kolejki z wyjaśnieniem.
   */
  private async uploadBlobs(batch: AnyDraftEvent[]): Promise<{ held: Set<string>; refused: BackendError | null }> {
    const held = new Set<string>();
    let refused: BackendError | null = null;
    for (const event of batch) {
      if (event.type !== "capture.added" || event.payload.blobs.length === 0) continue;
      try {
        for (const ref of event.payload.blobs) {
          const blob = await this.storedBlob(ref.sha);
          // Brak pliku na urządzeniu: wyszedł przy wcześniejszym podejściu, po którym nie doszły same zdarzenia.
          if (!blob) continue;
          await this.backend.uploadBlob(blob, ref.name);
          if (this.persist) await del(blobKey(ref.sha)).catch(() => {});
        }
      } catch (error) {
        if (error instanceof BackendError && error.status === 401) throw error;
        if (error instanceof BackendError && (error.status === 413 || error.status === 415)) await this.refuse(event.payload.captureId, error.message);
        else {
          held.add(event.payload.captureId);
          if (error instanceof BackendError && error.status >= 400) refused = error;
        }
      }
    }
    return { held, refused };
  }

  /**
   * Serwer albo pośrednik przed nim odpowiada błędem na każdą wysyłkę (za duża paczka, zablokowany adres,
   * awaria), a kolejka ponawia bez końca. Po kilku takich odpowiedziach z rzędu autor dostaje komunikat;
   * znika on sam, gdy wysyłka znowu przejdzie.
   */
  private countRefusal(failed: boolean, refusal: BackendError | null): void {
    if (refusal) {
      this.refusedSends += 1;
      if (this.refusedSends !== REFUSED_SENDS) return;
      this.refusedNotice = {
        text: `Serwer odpowiada błędem na wysyłkę zmian z tego urządzenia: ${refusal.message} Zmiany czekają tutaj i aplikacja próbuje dalej; dopóki to trwa, nie ma ich na serwerze ani na innych urządzeniach.`,
        sticky: true,
      };
      this.notify(this.refusedNotice);
    } else if (!failed) {
      this.refusedSends = 0;
      if (!this.refusedNotice) return;
      this.removeNotice(this.refusedNotice);
      this.refusedNotice = null;
      this.publish();
    }
  }

  /**
   * Serwer odpowiada, a kanału na żywo nie otwiera: autor widzi „bez połączenia” przy działającej sieci
   * i nie ma skąd wiedzieć dlaczego. Komunikat zostaje, dopóki kanał się nie otworzy.
   */
  private channelBlocked(link: LinkStatus, blocked: boolean): void {
    if (link === "online") {
      if (!this.blockedNotice) return;
      this.removeNotice(this.blockedNotice);
      this.blockedNotice = null;
      this.publish();
    } else if (blocked && !this.blockedNotice) {
      this.blockedNotice = {
        text:
          "Serwer odpowiada, ale nie otwiera połączenia, którym idą zmiany. To nie brak sieci: zmiany z tego urządzenia czekają tutaj, " +
          "a zmiany z innych urządzeń tu nie docierają. Jeśli to Twój serwer, przyczyny szukaj w jego dzienniku (wiersz „Odmowa”) " +
          "albo w ustawieniach pośrednika, który stoi przed nim.",
        sticky: true,
      };
      this.notify(this.blockedNotice);
    }
  }

  /** Zapisek z plikiem, którego serwer nie przyjmie: schodzi z kolejki, a autor może zapisać pliki u siebie. */
  private async refuse(captureId: string, reason: string): Promise<void> {
    const mine = this.pending.filter((event) => captureOf(event) === captureId);
    const added = mine.find((event) => event.type === "capture.added");
    const refs = added?.type === "capture.added" ? added.payload.blobs : [];
    const files: { name: string; blob: Blob }[] = [];
    for (const ref of refs) {
      const blob = await this.localBlob(ref.sha);
      if (blob) files.push({ name: ref.name, blob });
    }
    // Tekst dopisany do takiego zapisku nie przepada razem z plikiem: wraca jako zwykły zapisek.
    const text = ([...mine].reverse().map(textOf).find((value) => value.trim()) ?? "").trim();
    this.pending = this.pending.filter((event) => !mine.includes(event));
    for (const event of mine) {
      this.inFlight.delete(event.id);
      this.gone.add(event.id);
    }
    if (text) this.pending = [...this.pending, this.rescueCapture(text)];
    const forget = () => {
      for (const ref of refs) void this.forgetBlob(ref.sha);
    };
    // Nazwy plików odróżniają komunikaty: dwa o tej samej treści zlałyby się w jeden i drugi plik nie miałby jak wrócić.
    const named = refs.length > 0 ? ` (${refs.map((ref) => ref.name).join(", ")})` : "";
    const notice = `Zapisek nie został zachowany, bo serwer nie przyjął załącznika${named}: ${reason}`;
    if (files.length === 0) {
      // Bez plików na urządzeniu nie ma czego trzymać.
      forget();
      this.pushNotice({ text: notice, sticky: true });
    } else {
      this.offerDownload(
        notice,
        files.length === 1 ? "Zapisz plik na urządzeniu" : "Zapisz pliki na urządzeniu",
        files.map((file) => file.name).join(", "),
        () => {
          for (const file of files) saveFile(file.name, file.blob);
        },
        forget,
      );
    }
    this.publish();
    this.saveQueue();
  }

  /**
   * Komunikat, który oddaje autorowi plik. Samo kliknięcie niczego z aplikacji nie usuwa: przeglądarka nie mówi,
   * czy plik naprawdę zapisała (anulowane okno zapisu, aplikacja dodana do ekranu telefonu). Kopia znika dopiero
   * po potwierdzeniu w drugim komunikacie, a do tego czasu pierwszy wraca i plik można zapisać jeszcze raz.
   */
  private offerDownload(text: string, label: string, names: string, save: () => void, forget: () => void): Notice {
    // Dwa nagrania zrobione w aplikacji mają tę samą nazwę, więc i tę samą treść komunikatu: bez własnego klucza
    // drugi zastąpiłby pierwszy, a pierwszy plik zostałby na urządzeniu bez drogi wyjścia.
    this.offers += 1;
    const offer: Notice = {
      text,
      sticky: true,
      key: `plik:${this.offers}`,
      action: {
        label,
        run: () => {
          save();
          this.pushNotice(offer);
          this.pushNotice({
            text: `Przeglądarka dostała do zapisania: ${names}. Sprawdź wśród pobranych plików, czy zapis się udał; kopia zostaje w aplikacji, dopóki tego nie potwierdzisz.`,
            sticky: true,
            action: {
              label: "Zapisane, usuń kopię",
              run: () => {
                this.removeNotice(offer);
                forget();
                this.publish();
              },
            },
          });
          this.publish();
        },
      },
    };
    this.pushNotice(offer);
    return offer;
  }

  /** Zmiany, których serwer nie przyjął, schodzą z kolejki; ich treść wraca jako zapisek w Zebranych. */
  private drop(rejected: { id: string; reason: string }[]): void {
    if (rejected.length === 0) return;
    const refused = new Set(rejected.map((item) => item.id));
    const rescued: AnyDraftEvent[] = [];
    this.pending = this.pending.filter((event) => {
      if (!refused.has(event.id)) return true;
      this.inFlight.delete(event.id);
      this.sent.delete(event.id);
      // Zapisek ratunkowy, którego serwer też nie chce, zostaje na urządzeniu: dalej nie ma go dokąd odłożyć.
      if (this.rescues.has(event.id)) {
        this.parked.add(event.id);
        return true;
      }
      const text = this.lostText(event);
      if (text) rescued.push(this.rescueCapture(text));
      this.gone.add(event.id);
      return false;
    });
    this.pending = [...this.pending, ...rescued];
    const reason = rejected[0]?.reason ?? "";
    this.pushNotice({ text: rescued.length > 0 ? `Serwer nie przyjął zmiany: ${reason} Jej treść czeka w Zebranych.` : `Serwer nie przyjął zmiany: ${reason}`, sticky: true });
    this.publish();
    this.saveQueue();
  }

  /** Treść autora z odrzuconej zmiany, o ile serwer nie ma jej już w tej postaci. */
  private lostText(event: AnyDraftEvent): string {
    if (event.type === "work.created") {
      if (entryOf(this.base.works, event.payload.workId)?.text === event.payload.text) return "";
      return [event.payload.title.trim() && `# ${event.payload.title.trim()}`, event.payload.text.trim()].filter(Boolean).join("\n\n");
    }
    if (event.type === "work.revised") return entryOf(this.base.works, event.payload.workId)?.text === event.payload.text ? "" : event.payload.text.trim();
    if (event.type === "capture.text-set") return entryOf(this.base.captures, event.payload.captureId)?.text === event.payload.text ? "" : event.payload.text.trim();
    if (event.type === "capture.added") return entryOf(this.base.captures, event.payload.captureId) ? "" : event.payload.text.trim();
    // Streszczenie rozdziału i opis zbioru też pisze autor; pozostałe pola tych zmian da się ustawić od nowa.
    if (event.type === "work.updated") {
      const work = entryOf(this.base.works, event.payload.workId);
      const synopsis = event.payload.synopsis?.trim() ?? "";
      return synopsis && work?.synopsis !== event.payload.synopsis ? `Streszczenie tekstu „${work?.title.trim() || "Bez tytułu"}”:\n\n${synopsis}` : "";
    }
    // Tak samo strony dodatkowe książki: dedykacja, motto, posłowie, nota o autorze.
    if (event.type === "shelf.set") {
      const known = entryOf(this.base.shelves, event.payload.shelf);
      // Szablony wpisu i pytania na dziś to też treść autora: wraca każda pozycja, której serwer nie ma w tej postaci.
      return [...shelfWritings(event.payload.shelf, event.payload, known), ...journalWritings(event.payload.shelf, event.payload, known)]
        .map((writing) => `${writing.title}:\n\n${writing.text}`)
        .join("\n\n");
    }
    return "";
  }

  private rescueCapture(text: string): AnyDraftEvent {
    const event: AnyDraftEvent = { id: newId(), at: new Date().toISOString(), device: deviceName(), type: "capture.added", payload: { captureId: newId(), kind: "text", text, blobs: [] } };
    this.rescues.add(event.id);
    return event;
  }

  /**
   * Załączniki zapisków, które serwer już zna, a które zostały na urządzeniu (zapisek wyszedł kiedyś
   * bez pliku): dosyła je i prosi o ponowne przepisanie.
   */
  private async recoverBlobs(): Promise<void> {
    if (!this.persist || this.recovering) return;
    this.recovering = true;
    try {
      const stashed = new Set<string>();
      for (const key of await keys()) if (typeof key === "string" && key.startsWith(BLOB_PREFIX)) stashed.add(key.slice(BLOB_PREFIX.length));
      if (stashed.size === 0) return;
      for (const event of this.pending) if (event.type === "capture.added") for (const ref of event.payload.blobs) stashed.delete(ref.sha);
      for (const capture of Object.values(this.base.captures)) {
        let delivered = false;
        for (const ref of capture.blobs) {
          if (!stashed.has(ref.sha)) continue;
          const blob = await get<Blob>(blobKey(ref.sha));
          if (!blob) continue;
          await this.backend.uploadBlob(blob, ref.name);
          await del(blobKey(ref.sha));
          stashed.delete(ref.sha);
          delivered = true;
        }
        if (delivered && capture.status === "failed") await this.backend.processCapture(capture.id).catch(() => {});
      }
    } catch {
      /* następne połączenie spróbuje jeszcze raz */
    } finally {
      this.recovering = false;
    }
  }

  /**
   * Zanim kopia z urządzenia ustąpi migawce innego dziennika, wszystko, czego tamten nie ma w tej postaci,
   * trafia do pliku: teksty i zapiski o innej treści niż na serwerze albo wcale mu nieznane, a z nimi teksty
   * o innym tytule lub streszczeniu, opisy zbiorów, strony dodatkowe książek oraz szablony wpisu i pytania
   * dzienników. Po odtworzeniu
   * serwera ze starszej kopii zapasowej to urządzenie bywa jedynym miejscem, w którym jest ostatnia wersja
   * tekstu, także gdy ktoś zdążył już poprawić ten tekst na odtworzonym serwerze. Daty zmian niczego tu nie
   * rozstrzygają: lepiej oddać autorowi wersję, którą serwer ma w historii, niż pominąć jedyną kopię.
   */
  private keepOrphans(theirs: Library): void {
    const works = Object.values(this.base.works).filter((work) => {
      if (isBlankWork(work)) return false;
      const other = entryOf(theirs.works, work.id);
      const renamed = Boolean(work.title.trim()) && other?.title !== work.title;
      return !other || other.text !== work.text || renamed || Boolean(work.synopsis?.trim() && other.synopsis !== work.synopsis);
    });
    const captures = Object.values(this.base.captures).filter((capture) => {
      if (capture.status === "filed" || capture.status === "discarded" || !capture.text.trim()) return false;
      return entryOf(theirs.captures, capture.id)?.text !== capture.text;
    });
    // Opis zbioru i strony dodatkowe książki też pisze autor: po odtworzeniu serwera wróciłyby do dawnych bez śladu.
    const writings = Object.values(this.base.shelves).flatMap((shelf) => shelfWritings(shelf.name, shelf, entryOf(theirs.shelves, shelf.name)));
    // Tak samo szablony wpisu i pytania na dziś: odtworzony serwer zna najwyżej te sprzed kopii.
    const lists = Object.values(this.base.shelves).flatMap((shelf) => journalWritings(shelf.name, shelf, entryOf(theirs.shelves, shelf.name)));
    if (works.length + captures.length + writings.length + lists.length === 0) return;
    const described = writings.filter((writing) => writing.field === "description").length;
    const listed = (kind: JournalWriting["kind"]) => lists.reduce((total, writing) => total + (writing.kind === kind ? writing.count : 0), 0);
    const batch: Orphans = {
      at: new Date().toISOString(),
      works: works.length,
      captures: captures.length,
      shelves: described,
      pages: writings.length - described,
      templates: listed("template"),
      questions: listed("questions"),
      markdown: orphansFile(works, captures, writings, lists),
    };
    // Każda paczka ma własny klucz: nie trzeba najpierw czytać poprzedniej, więc nic jej nie nadpisze.
    const key = `${ORPHANS_KEY}.${newId()}`;
    this.orphans.set(key, batch);
    // Komunikat nie czeka na dysk: zapis, który by się zawiesił, zostawiłby urządzenie bez migawki i bez wyjaśnienia.
    this.offerOrphans();
    if (this.persist) void set(key, batch).catch((error: unknown) => this.storageFailed(error));
  }

  /** Po przeładowaniu strony teksty niezapisane jeszcze w pliku wracają z tym samym komunikatem. */
  private async announceOrphans(): Promise<void> {
    const before = this.orphans.size;
    try {
      for (const key of await keys()) {
        if (typeof key !== "string" || this.orphans.has(key) || (key !== ORPHANS_KEY && !key.startsWith(`${ORPHANS_KEY}.`))) continue;
        const batch = await get<Orphans>(key);
        if (batch?.markdown) this.orphans.set(key, batch);
      }
    } catch {
      /* dysk nie odpowiada: paczki zostają na nim do następnego otwarcia */
    }
    if (this.orphans.size === before) return;
    this.offerOrphans();
    this.publish();
  }

  /** Jeden komunikat na wszystkie paczki, które jeszcze czekają; gdy dochodzi nowa, zastępuje go szerszy. */
  private offerOrphans(): void {
    const batches = [...this.orphans];
    const sum = (pick: (batch: Orphans) => number) => batches.reduce((total, [, batch]) => total + (pick(batch) || 0), 0);
    // Autor czyta, co dokładnie czeka w pliku: zapisek ani opis zbioru to nie „tekst”.
    const part = (count: number, one: string, few: string, many: string) => (count > 0 ? [plural(count, one, few, many)] : []);
    const listed = [
      ...part(sum((batch) => batch.works), "tekst", "teksty", "tekstów"),
      ...part(sum((batch) => batch.captures), "zapisek", "zapiski", "zapisków"),
      ...part(sum((batch) => batch.shelves), "opis zbioru", "opisy zbiorów", "opisów zbiorów"),
      ...part(sum((batch) => batch.pages ?? 0), "strona dodatkowa książki", "strony dodatkowe książek", "stron dodatkowych książek"),
      ...part(sum((batch) => batch.templates ?? 0), "szablon wpisu", "szablony wpisu", "szablonów wpisu"),
      ...part(sum((batch) => batch.questions ?? 0), "pytanie na dziś", "pytania na dziś", "pytań na dziś"),
    ];
    const what = listed.length > 1 ? `${listed.slice(0, -1).join(", ")} i ${listed[listed.length - 1]}` : (listed[0] ?? "część tekstów");
    const name = `skryba-z-urzadzenia-${(batches[batches.length - 1]?.[1].at ?? new Date().toISOString()).slice(0, 10)}.md`;
    if (this.orphansOffer) this.removeNotice(this.orphansOffer);
    const offer = this.offerDownload(
      "Serwer ma inną bibliotekę niż kopia na tym urządzeniu (tak jest po odtworzeniu z kopii zapasowej). " +
        `Na serwerze brakuje w tej postaci: ${what} z tego urządzenia. Zapisz to w pliku, żeby nie przepadło.`,
      "Zapisz w pliku",
      name,
      () => saveFile(name, new Blob([batches.map(([, batch]) => batch.markdown).join("\n\n---\n\n")], { type: "text/markdown;charset=utf-8" })),
      () => {
        for (const [key] of batches) {
          this.orphans.delete(key);
          if (this.persist) void del(key).catch(() => {});
        }
        if (this.orphansOffer === offer) this.orphansOffer = null;
      },
    );
    this.orphansOffer = offer;
  }

  private pushNotice(notice: Notice): void {
    // Zwykły komunikat ustępuje następnemu; taki, który ma zostać, wraca, gdy nowszy zniknie. Ten sam komunikat
    // nie staje w kolejce dwa razy: o tym, czy to ten sam, mówi treść, a przy komunikacie z własnym plikiem — klucz.
    const name = (item: Notice) => item.key ?? item.text;
    this.notices = [...this.notices.filter((item) => item.sticky && name(item) !== name(notice)), notice];
  }

  private removeNotice(notice: Notice): void {
    this.notices = this.notices.filter((item) => item !== notice);
  }

  /** Zamyka komunikat widoczny na ekranie. */
  clearNotice(): void {
    this.notices = this.notices.slice(0, -1);
    this.publish();
  }

  /** Zdejmuje komunikat o tym kluczu, także spod nowszego; innych nie rusza. */
  dismissNotice(key: string): void {
    const left = this.notices.filter((item) => item.key !== key);
    if (left.length === this.notices.length) return;
    this.notices = left;
    this.publish();
  }

  notify(notice: string | Notice): void {
    this.pushNotice(typeof notice === "string" ? { text: notice } : notice);
    this.publish();
  }

  /** Kolejka trafia na dysk od razu: zapisek albo akapit nie może czekać w samej pamięci. */
  private saveQueue(): void {
    if (this.persist) void this.queueWrite().catch(() => {});
  }

  private queueWrite(): Promise<void> {
    this.queueDirty = true;
    // Strona, która znika z ekranu albo ma już końcówkę w localStorage, dostaje ją od razu w bieżącej postaci:
    // nieaktualna po ponownym otwarciu przywróciłaby zmiany, których w kolejce już nie ma.
    if (this.rescued || this.leaving || hidden()) this.rescueTail();
    const write = this.writes.then(() => this.storeQueue());
    this.writes = write.catch((error: unknown) => this.storageFailed(error));
    return write;
  }

  private async storeQueue(): Promise<void> {
    if (!this.queueDirty) return;
    this.queueDirty = false;
    let events: AnyDraftEvent[];
    try {
      if (this.unread) {
        // Wspólnej kolejki nie udało się dotąd przeczytać. Zapis bez odczytu skasowałby zmiany, które w niej
        // czekają, więc najpierw jeszcze jedna próba; gdy i ona zawiedzie, zapisu nie będzie. Kolejkę czyta
        // `adoptLeftovers`, od razu z końcówkami zamkniętych kart, które na ten odczyt czekały: wysyłka dostaje
        // jedne i drugie naraz, w kolejności, w jakiej powstały.
        await this.adoptLeftovers();
        if (this.unread) throw this.unreadWhy;
      }
      events = this.pending;
      // Pusta kolejka karty znika z dysku, żeby po każdej zamkniętej karcie nie zostawał klucz.
      if (events.length === 0 && this.queueKey !== PENDING_KEY) await del(this.queueKey);
      else await set(this.queueKey, events);
    } catch (error) {
      this.queueDirty = true;
      throw error;
    }
    this.diskAnswered = true;
    this.durable = new Set(events.map((event) => event.id));
    // Na dysku jest teraz dokładnie ta kolejka: zdjętych z niej wcześniej zmian nie trzeba już pamiętać.
    for (const id of this.gone) if (!this.durable.has(id)) this.gone.delete(id);
    if (!this.queueDirty) this.rescueTail();
  }

  /** Stan potwierdzony przez serwer zmienia się z każdym zdarzeniem; na dysk idzie po krótkiej przerwie. */
  private scheduleSnapshot(): void {
    if (!this.persist) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.saveSnapshot(), 300);
  }

  private saveSnapshot(): void {
    if (!this.persist || this.persistTimer === undefined) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    this.writes = this.writes.then(() => set(SNAPSHOT_KEY, { library: this.base, seq: this.seq, schema: SNAPSHOT_SCHEMA } satisfies Persisted)).catch((error: unknown) => this.storageFailed(error));
  }

  /**
   * Zmiany, których zapis w IndexedDB jeszcze się nie skończył, idą dodatkowo do localStorage:
   * ten zapisuje od razu, więc przetrwa zamknięcie albo przeładowanie strony w pół zdania.
   * Razem z nimi idzie kolejność całej kolejki i to, co z niej zdjęto, a w IndexedDB może jeszcze leżeć.
   */
  private rescueTail(): void {
    if (!this.persist) return;
    const tail = this.pending.filter((event) => !this.durable.has(event.id));
    const key = `${RESCUE_KEY}.${this.tab}`;
    try {
      if (tail.length === 0 && this.gone.size === 0) {
        localStorage.removeItem(key);
        this.rescued = false;
        return;
      }
      localStorage.setItem(key, JSON.stringify({ order: this.pending.map((event) => event.id), tail, dropped: [...this.gone] } satisfies Rescue));
      this.rescued = true;
      // Bez blokad kart inna karta może te zmiany przejąć i wysłać: nie wolno ich już podmieniać.
      if (!this.locks) for (const event of tail) this.sent.add(event.id);
    } catch {
      // Nie mieszczą się w localStorage: zostaje zapis w IndexedDB. Poprzednia końcówka nie może przy tym
      // zostać, bo opisuje kolejkę, której już nie ma.
      this.rescued = false;
      try {
        localStorage.removeItem(key);
      } catch {
        /* localStorage niedostępny w ogóle: nie ma w nim czego sprzątać */
      }
    }
  }

  /** Natychmiastowy zapis, wołany gdy karta znika z ekranu. */
  persistNow(): void {
    if (!this.persist) return;
    // Wymusza końcówkę w localStorage przy tym zapisie, także gdy strona jest jeszcze widoczna.
    this.rescued = true;
    // Kolejka, która leży już na dysku albo właśnie tam idzie, nie dostaje drugiego zapisu: każda jej zmiana sama
    // go zleca. Transakcja zaczęta przez stronę, którą przeglądarka zaraz uśpi (wyjście do logowania), potrafi
    // w WebKicie zablokować bazę następnej stronie, więc bez potrzeby żadna tu nie rusza.
    if (this.queueDirty) this.saveQueue();
    else this.rescueTail();
    this.saveSnapshot();
  }

  /**
   * Czeka na zapis tego, co dotąd zmieniono. Prawda, gdy wszystko, co czeka na wysłanie, leży na dysku
   * urządzenia; fałsz, gdy dysk odmówił zapisu albo nie skończył go w rozsądnym czasie: wtedy zmiany
   * żyją tylko w tej karcie.
   */
  async saved(limitMs = SAVED_WAIT_MS): Promise<boolean> {
    if (!this.persist) return true;
    this.saveQueue();
    this.saveSnapshot();
    const settled = async (): Promise<void> => {
      // Zapis, który doszedł w trakcie czekania (zmiana z innego urządzenia też zapisuje kolejkę), ma się skończyć tak samo.
      for (let seen: Promise<void> | null = null; seen !== this.writes; ) {
        seen = this.writes;
        await seen;
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), limitMs);
    });
    const outcome = await Promise.race([settled(), late]);
    clearTimeout(timer);
    // Zapis, który się zawiesił, przy pustej kolejce niczego nie trzyma: nie ma zmian, które przeładowanie mogłoby zgubić.
    if (outcome === "late") return this.pending.length === 0;
    return !this.queueDirty && this.pending.every((event) => this.durable.has(event.id));
  }

  private storageFailed(error: unknown): void {
    if (this.storageWarned) return;
    this.storageWarned = true;
    const why = error instanceof Error && error.message ? ` (${error.message})` : "";
    this.notify({ text: `Przeglądarka nie zapisała kopii na tym urządzeniu${why}. Dopóki to się nie zmieni, niewysłane zmiany przetrwają tylko do zamknięcia karty.`, sticky: true });
  }
}

const demoBlobs = new Map<string, Blob>();

function applySafely(library: Library, event: AnyDraftEvent): Library {
  // Zmiana z kolejki mogła stracić sens po zmianach z innego urządzenia; wtedy ją pomijamy.
  try {
    return validate(library, event, false) === null ? apply(library, event) : library;
  } catch {
    return library;
  }
}

/** Zapisek, którego dotyczy zdarzenie, jeśli to zdarzenie zapisku. */
function captureOf(event: AnyDraftEvent): string | null {
  return event.type.startsWith("capture.") ? ((event.payload as { captureId?: string }).captureId ?? null) : null;
}

/** Treść autora niesiona przez zdarzenie; pusta dla zmian, które jej nie mają. */
function textOf(event: AnyDraftEvent): string {
  const text = (event.payload as { text?: unknown }).text;
  return typeof text === "string" ? text : "";
}

/**
 * Ile znaków niesie zdarzenie: wszystkie napisy jego treści, nie samo pole `text`. Serwer mierzy całe żądanie,
 * a poprawka zapisku niesie obok nowej treści także tę, którą autor miał przed sobą.
 */
function weightOf(event: AnyDraftEvent): number {
  let size = 0;
  for (const value of Object.values(event.payload as Record<string, unknown>)) if (typeof value === "string") size += value.length;
  return size;
}

function rescueKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(`${RESCUE_KEY}.`));
  } catch {
    return [];
  }
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Końcówka kolejki zapisana pod kluczem w localStorage; sama lista zmian to jej dawna, uboższa postać. */
function readRescue(key: string): Rescue | undefined {
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(value)) return { order: [], tail: value as AnyDraftEvent[], dropped: [] };
    if (typeof value !== "object" || value === null) return undefined;
    const { order, tail, dropped } = value as Partial<Record<keyof Rescue, unknown>>;
    return { order: strings(order), tail: Array.isArray(tail) ? (tail as AnyDraftEvent[]) : [], dropped: strings(dropped) };
  } catch {
    return undefined;
  }
}

/** Plik Markdown z tekstami, których serwer nie ma w tej postaci: tytuł, skąd tekst pochodzi i sama treść. */
function orphansFile(works: Work[], captures: Capture[], writings: ShelfWriting[], lists: JournalWriting[]): string {
  const stamp = (at: string) => at.slice(0, 16).replace("T", " ");
  const parts = [
    `# Teksty z urządzenia „${deviceName()}”, których serwer nie miał w tej postaci`,
    ...works.map((work) =>
      [
        `## ${work.title.trim() || "Bez tytułu"}`,
        `Zbiór: ${work.shelf}${work.date ? ` · data: ${work.date}` : ""} · ostatnia zmiana: ${stamp(work.updatedAt)} (czas uniwersalny)${work.trashed ? " · w koszu" : ""}`,
        work.synopsis?.trim() ? `Streszczenie: ${work.synopsis.trim()}` : "",
        work.text.trim(),
      ]
        .filter(Boolean)
        .join("\n\n"),
    ),
    ...writings.map((writing) => [`## ${writing.title}`, writing.text].join("\n\n")),
    ...lists.map((writing) => [`## ${writing.title}`, writing.text].join("\n\n")),
    ...captures.map((capture) => [`## Zapisek z ${stamp(capture.at)} (czas uniwersalny)`, capture.text.trim()].join("\n\n")),
  ];
  return parts.join("\n\n---\n\n");
}

let instance: Sync | null = null;

export function initSync(backend: Backend): Sync {
  instance = new Sync(backend);
  return instance;
}

export function sync(): Sync {
  if (!instance) throw new Error("Synchronizacja nie została uruchomiona.");
  return instance;
}

export function useSync(): SyncState {
  const s = sync();
  return useSyncExternalStore(s.subscribe, s.getState);
}

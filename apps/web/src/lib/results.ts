import { useSyncExternalStore } from "react";
import type { BulkTool, CoherenceResult, ProofreadResult, Suggestion } from "@skryba/core";
import { BULK_TOOLS } from "@skryba/core";
import { type Sync, sync } from "../sync.ts";
import { hold } from "./busy.ts";
import { type KeptDisk, memoryDisk, openDatabase } from "./kept-disk.ts";

/**
 * Wyniki korekty i oceny spójności zachowane na urządzeniu: to, co Claude odpowiedział o tekście, żeby
 * autor mógł do tego wrócić bez drugiego płatnego zapytania, także po przeładowaniu strony. Trafia tu wynik
 * z panelu przy tekście i wynik serii po rozdziałach książki (`lib/bulk.ts`). Leżą w osobnej
 * bazie IndexedDB (`skryba-wyniki`), nigdy w kolejce zmian ani w dzienniku zdarzeń: to pamięć podręczna tego
 * urządzenia, którą wolno skasować. Każdy wynik pamięta wersję tekstu, dla której powstał.
 */
export interface KeptResult {
  tool: BulkTool;
  workId: string;
  /** Chwila, w której wynik przyszedł. */
  at: string;
  /** Wersja tekstu, którą dostał Claude. */
  revisionId: string;
  /**
   * Odcisk treści, która poszła do Claude (`printOf`): po nim widać, czy tekst jest dalej ten sam. Przyjęte
   * poprawki przesuwają go razem z tekstem (`markDone`), więc zmianę znaczy dopiero to, co autor dopisał sam.
   */
  print: string;
  proofread?: ProofreadResult;
  coherence?: CoherenceResult;
  /** Korekta: numery poprawek (miejsca na liście), które autor już przyjął albo pominął. */
  done?: number[];
  /**
   * Spójność: wynik z serii, czyli pytanie poszło z prośbą o tło wcześniejszych rozdziałów. Gdy wynik nie ma
   * przy tym `coherence.context`, serwer tła nie dołożył (jest sprzed tej funkcji).
   */
  series?: boolean;
}

const DATABASE = "skryba-wyniki";
const STORE = "wyniki";

/** Tyle wyników urządzenie trzyma naraz; ustępują najstarsze. */
export const RESULTS_LIMIT = 400;

const keyOf = (tool: BulkTool, workId: string) => `${tool}:${workId}`;

/**
 * Odcisk treści: długość i skrót FNV-1a. Niczego nie chroni; służy tylko temu, żeby poznać, że tekst jest
 * znak w znak ten sam co wtedy, gdy czytał go Claude. Jedno przejście po tekście.
 */
export function printOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

/** Poprawki, których autor jeszcze nie przyjął ani nie pominął; `key` to miejsce na liście z odpowiedzi. */
export function openSuggestions(result: KeptResult | null): (Suggestion & { key: number })[] {
  const done = new Set(result?.done);
  return (result?.proofread?.suggestions ?? []).map((suggestion, key) => ({ ...suggestion, key })).filter((suggestion) => !done.has(suggestion.key));
}

/** Czy wynik dotyczy dokładnie tej treści. */
export const isCurrent = (result: KeptResult, text: string): boolean => result.print === printOf(text);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Zapis z dysku w znanym kształcie; cokolwiek innego (stara wersja, uszkodzony wpis) jest pomijane. */
function fromDisk(value: unknown): KeptResult | null {
  if (!isRecord(value)) return null;
  const { tool, workId, at, revisionId, print } = value;
  if (!(BULK_TOOLS as readonly unknown[]).includes(tool)) return null;
  if (typeof workId !== "string" || typeof at !== "string" || typeof revisionId !== "string" || typeof print !== "string") return null;
  const result = value as unknown as KeptResult;
  if (result.tool === "proofread" && !(isRecord(result.proofread) && Array.isArray(result.proofread.suggestions))) return null;
  if (result.tool === "coherence" && !(isRecord(result.coherence) && Array.isArray(result.coherence.findings))) return null;
  if (result.done !== undefined && !(Array.isArray(result.done) && result.done.every((key) => Number.isInteger(key)))) return null;
  return result;
}

export class Results {
  private disk: KeptDisk;
  private readonly data = new Map<string, KeptResult>();
  private readonly listeners = new Set<() => void>();
  /** Teksty, które Claude właśnie czyta tym narzędziem, z liczbą zapytań w drodze. */
  private readonly asked = new Map<string, number>();
  private stamp = 0;
  /** Wyniki są tylko w pamięci karty: wersja pokazowa, przeglądarka bez IndexedDB albo dysk, który odmówił. */
  volatile: boolean;
  /** Koniec czytania z dysku; do tego czasu wyników sprzed przeładowania jeszcze nie widać. */
  readonly ready: Promise<void>;

  constructor(disk: KeptDisk | null) {
    this.disk = disk ?? memoryDisk();
    this.volatile = disk === null;
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const stale: string[] = [];
      for (const key of await this.disk.keys()) {
        // To, co przyszło w tej karcie, zanim dysk odpowiedział, jest nowsze od zapisu.
        if (this.data.has(key)) continue;
        const found = fromDisk(await this.disk.get(key));
        if (found && keyOf(found.tool, found.workId) === key) this.data.set(key, found);
        else stale.push(key);
      }
      if (stale.length > 0) await this.disk.del(stale);
    } catch {
      this.fallBack();
    }
    this.changed();
  }

  /** Dysk odmówił: wyniki zostają w pamięci karty, a okno mówi, że znikną przy przeładowaniu. */
  private fallBack(): void {
    if (this.volatile) return;
    this.volatile = true;
    this.disk = memoryDisk();
  }

  private changed(): void {
    this.stamp += 1;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Numer stanu: rośnie przy każdej zmianie, więc widok wie, kiedy przeliczyć. */
  version = (): number => this.stamp;

  get(tool: BulkTool, workId: string): KeptResult | null {
    return this.data.get(keyOf(tool, workId)) ?? null;
  }

  /** Czy Claude właśnie czyta ten tekst tym narzędziem. */
  waiting(tool: BulkTool, workId: string): boolean {
    return this.asked.has(keyOf(tool, workId));
  }

  /**
   * Zapytanie w drodze, zapamiętane poza panelem: panel zamknięty i otwarty, zanim przyszła odpowiedź, dalej
   * na nią czeka, zamiast dać autorowi zapłacić drugi raz. Tak samo wie o rozdziale, który czyta właśnie seria.
   */
  async during<T>(tool: BulkTool, workId: string, answer: Promise<T>): Promise<T> {
    const key = keyOf(tool, workId);
    // Zapytanie w drodze to coś w toku: aplikacja nie przeładowuje się sama, dopóki nie przyjdzie odpowiedź.
    const release = hold();
    this.asked.set(key, (this.asked.get(key) ?? 0) + 1);
    this.changed();
    try {
      return await answer;
    } finally {
      const left = (this.asked.get(key) ?? 1) - 1;
      if (left > 0) this.asked.set(key, left);
      else this.asked.delete(key);
      release();
      this.changed();
    }
  }

  /** Ile wyników leży na urządzeniu. */
  count(): number {
    return this.data.size;
  }

  private write(result: KeptResult): void {
    const key = keyOf(result.tool, result.workId);
    this.data.set(key, result);
    void this.disk.set(key, result).catch(() => this.fallBack());
  }

  /** Nowy wynik zastępuje poprzedni wynik tego narzędzia dla tego tekstu. */
  put(result: KeptResult): void {
    this.write(result);
    if (this.data.size > RESULTS_LIMIT) {
      const oldest = [...this.data.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(0, this.data.size - RESULTS_LIMIT);
      this.forget(oldest.map((gone) => keyOf(gone.tool, gone.workId)));
    }
    this.changed();
  }

  /**
   * Autor przyjął albo pominął poprawki: po powrocie do wyniku już ich nie zobaczy. `change` to treść sprzed
   * przyjęcia i po nim: wynik, który był aktualny dla pierwszej, zostaje aktualny dla drugiej.
   */
  markDone(workId: string, keys: readonly number[], change?: { from: string; to: string }): void {
    const result = this.get("proofread", workId);
    if (!result || keys.length === 0) return;
    const print = change && isCurrent(result, change.from) ? printOf(change.to) : result.print;
    this.write({ ...result, print, done: [...new Set([...(result.done ?? []), ...keys])].sort((a, b) => a - b) });
    this.changed();
  }

  private forget(keys: string[]): void {
    for (const key of keys) this.data.delete(key);
    void this.disk.del(keys).catch(() => this.fallBack());
  }

  /** Autor czyści wyniki w ustawieniach urządzenia; na serwerze ich nie ma, więc nie wrócą. */
  clear(): void {
    this.forget([...this.data.keys()]);
    this.changed();
  }
}

/** Biblioteka, do której wyniki należą: inne połączenie (następny test, inny serwer) czyta dysk od nowa. */
let owner: Sync | null = null;
let store: Results | null = null;

export function results(): Results {
  const now = sync();
  if (owner !== now || !store) {
    owner = now;
    // Wersja pokazowa nie zostawia niczego na urządzeniu, jak przy historii wersji.
    store = new Results(now.backend.demo ? null : openDatabase(DATABASE, STORE));
  }
  return store;
}

/** Zachowany wynik narzędzia dla tekstu (`null`, gdy go nie ma albo dysk jeszcze nie odpowiedział) i to, czy Claude właśnie ten tekst czyta. */
export function useKeptResult(tool: BulkTool, workId: string): { kept: KeptResult | null; busy: boolean } {
  const store = results();
  useSyncExternalStore(store.subscribe, store.version);
  return { kept: store.get(tool, workId), busy: store.waiting(tool, workId) };
}

/** Cały magazyn dla widoku, który pokazuje wiele wyników naraz; `stamp` rośnie z każdą zmianą. */
export function useResults(): { kept: Results; stamp: number } {
  const kept = results();
  return { kept, stamp: useSyncExternalStore(kept.subscribe, kept.version) };
}

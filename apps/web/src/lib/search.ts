import { type Highlighter, SearchIndex, type SearchOptions, type SearchOutput, parseQuery } from "@skryba/core";
import { sync } from "../sync.ts";

/**
 * Wyszukiwarka tej kopii biblioteki. Indeks żyje w pamięci karty: buduje się w tle zaraz po
 * otwarciu aplikacji, małymi porcjami, żeby nie zacinać pisania, a potem dogania każdą zmianę
 * dopiero wtedy, gdy ktoś szuka. Działa bez sieci, bo szuka w lokalnej kopii.
 */
const index = new SearchIndex();
let warming = false;

const idle: (work: () => void) => void =
  typeof requestIdleCallback === "function" ? (work) => requestIdleCallback(work, { timeout: 500 }) : (work) => setTimeout(work, 30);

/** Zaczyna budować indeks w tle; kolejne wołania nic nie robią. */
export function warmSearch(): void {
  if (warming) return;
  warming = true;
  const step = () => {
    if (!index.sync(sync().getState().library, 8)) idle(step);
  };
  idle(step);
}

/** Indeks dogoniony do bieżącej biblioteki. */
function fresh(): SearchIndex {
  index.sync(sync().getState().library);
  return index;
}

export function searchLibrary(query: string, options: SearchOptions = {}): SearchOutput {
  return fresh().search(query, options);
}

/** Co filtr listy zostawia: teksty, które pasują, i słowa, które wyszukiwarka zamieniła na podobne. */
export interface ListFilter {
  ids: ReadonlySet<string>;
  corrections: { from: string; to: string }[];
}

/**
 * Filtr listy tekstów (dziennik, teczka) na tej samej wyszukiwarce co okno szukania: odmiana, polskie znaki,
 * początek pisanego słowa, wyrażenia w cudzysłowie, `#etykieta`, `-bez`, `data:`. Lista zostaje przy własnej
 * kolejności, więc liczy się tylko to, czy tekst pasuje; teksty z samą częścią słów nie pasują.
 * `null`, gdy nie ma po czym filtrować.
 */
export function filterWorks(query: string, shelves: readonly string[]): ListFilter | null {
  const typed = query.trim();
  if (!typed) return null;
  const parsed = parseQuery(query, true);
  // Samo „-słowo” w oknie szukania nie jest pytaniem, bo nie ma tam z czego wybierać. Lista ma już swoje
  // teksty: zostają te bez tego słowa, a „Zaznacz widoczne” nie bierze wtedy wszystkich.
  const asked = parsed.empty && parsed.excluded.length > 0 ? { ...parsed, empty: false } : parsed;
  const out = fresh().search(asked, { shelves, captures: false, typing: true, limit: Number.MAX_SAFE_INTEGER, snippets: 0, sort: "newest" });
  if (out.empty) return null;
  const ids = new Set(out.hits.filter((hit) => hit.tier < 2).map((hit) => hit.id));
  // Pierwsza litera pisanego słowa jeszcze nic nie znaczy: lista zostaje cała, zamiast znikać do drugiej litery.
  if (ids.size === 0 && [...typed].length === 1) return null;
  return { ids, corrections: out.corrections };
}

/**
 * Opis trafień do wyróżnienia w otwartym tekście, w tym czytaniu zapytania, w jakim tekst trafił
 * na listę wyników. `at` to miejsce trafienia wybranego na liście, jeśli adres je podaje.
 */
export function highlighterFor(query: string, workId: string, at?: number): Highlighter {
  return fresh().highlighterIn(query, workId, at);
}

const RECENT_KEY = "skryba.szukane";
const RECENT_MAX = 8;

/** Ostatnie zapytania na tym urządzeniu, od najnowszego. */
export function recentSearches(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(query: string): void {
  const clean = query.trim();
  if (clean.length < 2) return;
  const next = [clean, ...recentSearches().filter((item) => item !== clean)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* pełna pamięć przeglądarki: historia szukania nie jest warta komunikatu */
  }
}

export function forgetSearches(): void {
  localStorage.removeItem(RECENT_KEY);
}

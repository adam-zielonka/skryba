import { type Highlighter, SearchIndex, type SearchOptions, type SearchOutput } from "@skryba/core";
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

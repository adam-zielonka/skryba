import { type Library, type Work, firstWords, fold } from "@skryba/core";
import { titleOf } from "./meta.ts";

/**
 * Drugi tekst obok edytora: co autor czytał obok którego tekstu i jak znaleźć tekst po tytule.
 * Pamięć jest tego urządzenia, jak miejsce w tekście (`place.ts`): obok rozdziału na komputerze stoi
 * co innego niż na telefonie, więc nic z tego nie idzie do biblioteki.
 */

const KEY = "skryba.beside";
/** Tyle ostatnio otwieranych tekstów pamięta, co stało obok. */
const LIMIT = 80;

/** Co stoi obok tekstu: jego własne streszczenie albo inny tekst. */
export type Beside = { kind: "synopsis" } | { kind: "work"; workId: string };

/** Zapis w pamięci przeglądarki: rodzaj, identyfikator tekstu (pusty przy streszczeniu) i chwila wyboru. */
type Entry = [kind: "s" | "w", workId: string, at: number];

function valid(entry: unknown): entry is Entry {
  return Array.isArray(entry) && (entry[0] === "s" || entry[0] === "w") && typeof entry[1] === "string" && typeof entry[2] === "number" && (entry[0] === "s" || entry[1] !== "");
}

function read(): Record<string, Entry> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((pair): pair is [string, Entry] => valid(pair[1])));
  } catch {
    return {};
  }
}

/** Co autor miał ostatnio obok tego tekstu na tym urządzeniu. */
export function besideOf(workId: string): Beside | null {
  const entry = read()[workId];
  if (!entry) return null;
  return entry[0] === "s" ? { kind: "synopsis" } : { kind: "work", workId: entry[1] };
}

/** Zapamiętuje, co stoi obok tekstu; `null` zapomina. Najdawniej ruszane pary ustępują nowym. */
export function rememberBeside(workId: string, beside: Beside | null, now = Date.now()): void {
  try {
    const stored = read();
    if (beside) stored[workId] = beside.kind === "synopsis" ? ["s", "", now] : ["w", beside.workId, now];
    else delete stored[workId];
    const kept = Object.entries(stored)
      .sort((a, b) => b[1][2] - a[1][2])
      .slice(0, LIMIT);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: panel działa dalej, tylko nie pamięta wyboru.
  }
}

export interface BesideMatch {
  work: Work;
  /** Tytuł taki jak na listach: wpis bez tytułu przedstawia się datą. */
  title: string;
  /** Początek treści, po którym autor poznaje tekst bez tytułu. */
  lead: string;
}

/** Tyle trafień pokazuje wyszukiwanie po tytule. */
export const BESIDE_MATCHES = 12;

/**
 * Teksty, których tytuł (albo pierwsze słowa, gdy tytułu nie ma) zawiera wpisany napis. Wielkość liter
 * i polskie znaki nie mają znaczenia. Najpierw teksty z tego samego zbioru, potem ostatnio zmieniane.
 * `total` mówi, ile ich jest naprawdę, gdy lista jest ucięta.
 */
export function besideMatches(library: Library, current: Work, query: string): { matches: BesideMatch[]; total: number } {
  const needle = fold(query.trim());
  if (!needle) return { matches: [], total: 0 };
  const found: BesideMatch[] = [];
  for (const work of Object.values(library.works)) {
    if (work.trashed || work.id === current.id) continue;
    const title = titleOf(work);
    // Pierwsze słowa liczą się tylko tam, gdzie nie ma tytułu: inaczej „dom” znajdowałby pół biblioteki.
    const lead = firstWords(work.text, 80);
    if (!fold(work.title.trim() ? title : `${title} ${lead}`).includes(needle)) continue;
    found.push({ work, title, lead });
  }
  found.sort((a, b) => Number(b.work.shelf === current.shelf) - Number(a.work.shelf === current.shelf) || b.work.updatedAt.localeCompare(a.work.updatedAt) || a.work.id.localeCompare(b.work.id));
  return { matches: found.slice(0, BESIDE_MATCHES), total: found.length };
}

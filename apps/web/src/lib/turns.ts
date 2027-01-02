import { useSyncExternalStore } from "react";

/**
 * Obrót kartki: zdjęcie zeszytu leżącego bokiem czyta się dopiero po obróceniu. Ile ćwierci obrotu w prawo
 * autor ustawił, pamięta to urządzenie pod skrótem pliku, więc ta sama kartka jest obrócona wszędzie, gdzie
 * aplikacja ją pokazuje (okno porównania, miniatura na karcie, panel „Źródło”). Plik na serwerze zostaje taki,
 * jaki przyszedł, i nic z tego nie idzie do biblioteki.
 */

const KEY = "skryba.sheet.turns";
/** Tyle ostatnio obracanych kartek pamięta urządzenie; ten sam magazyn trzyma końcówkę kolejki zmian. */
export const TURNS_LIMIT = 200;

/** Ćwierci obrotu w prawo. */
export type Turn = 0 | 1 | 2 | 3;

/** Zapis w pamięci przeglądarki: obrót i chwila, w której autor go ustawił. */
type Entry = [turn: 1 | 2 | 3, at: number];

const valid = (entry: unknown): entry is Entry => Array.isArray(entry) && (entry[0] === 1 || entry[0] === 2 || entry[0] === 3) && typeof entry[1] === "number";

/** Ostatni odczyt: magazyn czyta się przy każdym rysowaniu miniatury, a rozbiera tylko wtedy, gdy się zmienił. */
let seen: { raw: string | null; turns: Record<string, Entry> } | null = null;
const listeners = new Set<() => void>();

function read(): Record<string, Entry> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Wyłączona pamięć przeglądarki: obrót żyje do zamknięcia karty.
    if (seen) return seen.turns;
  }
  if (seen && seen.raw === raw) return seen.turns;
  let turns: Record<string, Entry> = {};
  try {
    const stored: unknown = JSON.parse(raw ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) turns = Object.fromEntries(Object.entries(stored).filter((pair): pair is [string, Entry] => valid(pair[1])));
  } catch {
    // Zepsuty zapis znaczy tyle, co żaden.
  }
  seen = { raw, turns };
  return turns;
}

/** O ile ćwierci obrotu w prawo autor obrócił kartkę na tym urządzeniu. */
export function turnOf(sha: string): Turn {
  return read()[sha]?.[0] ?? 0;
}

/** Zapamiętuje obrót kartki; zero go zapomina. Najdawniej obracane kartki ustępują nowym. */
export function setTurn(sha: string, turn: Turn, now = Date.now()): void {
  const turns = { ...read() };
  if (turn === 0) delete turns[sha];
  else turns[sha] = [turn, now];
  const kept = Object.fromEntries(
    Object.entries(turns)
      .sort((a, b) => b[1][1] - a[1][1])
      .slice(0, TURNS_LIMIT),
  );
  let raw: string | null = JSON.stringify(kept);
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: kartka jest obrócona dalej, tylko do zamknięcia karty.
    // Odczyt ma dalej zgadzać się z tym, co naprawdę leży w magazynie, inaczej następny wziąłby je za zmianę.
    try {
      raw = localStorage.getItem(KEY);
    } catch {
      // Magazynu nie ma wcale.
    }
  }
  seen = { raw, turns: kept };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Druga karta przeglądarki obróciła kartkę: ta pokazuje ją tak samo.
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Obrót kartki i jego zmiana o ćwierć obrotu: w prawo (`1`) albo w lewo (`-1`). */
export function useTurn(sha: string): [Turn, (delta: 1 | -1) => void] {
  const turn = useSyncExternalStore(
    subscribe,
    () => turnOf(sha),
    () => 0 as Turn,
  );
  return [turn, (delta) => setTurn(sha, ((turnOf(sha) + delta + 4) % 4) as Turn)];
}

/** Jak kartka stoi, słowami: dla czytnika ekranu i podpowiedzi. */
export function turnLabel(turn: Turn): string {
  return turn === 1 ? "obrócona w prawo" : turn === 2 ? "obrócona do góry nogami" : turn === 3 ? "obrócona w lewo" : "";
}

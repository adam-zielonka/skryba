/**
 * Wybór tekstów do złożenia na tym urządzeniu, osobno dla każdego zbioru. Pamiętane jest to, co autor
 * odznaczył, a nie to, co zostawił: tekst, który przybędzie później, trafia do pliku bez pytania,
 * bo książka złożona bez nowego rozdziału jest gorszą pomyłką niż próbka z rozdziałem ponad miarę.
 */

const KEY = "skryba.compile";
/** Tyle zbiorów pamięta swój wybór; najdawniej składane ustępują nowszym. */
const SHELVES_LIMIT = 40;
/**
 * Dłuższej listy pominiętych urządzenie nie pamięta: ta sama pamięć przeglądarki trzyma końcówkę kolejki
 * zmian (`Rescue` w `sync.ts`), więc lista z kilku tysięcy wpisów dziennika nie może jej zapchać.
 */
export const SKIPPED_LIMIT = 1500;

type Stored = Record<string, [at: number, ...skipped: string[]]>;

function read(): Stored {
  // Bez prototypu: nazwa zbioru jest kluczem, a żadna nie może trafić na coś, co obiekt ma wbudowane.
  const all: Stored = Object.create(null);
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) Object.assign(all, stored);
  } catch {
    // Zepsuty wpis to brak wyboru, nie błąd okna.
  }
  return all;
}

/** Teksty zbioru, które autor ostatnio zostawił poza plikiem. */
export function skippedIn(shelf: string): string[] {
  const all = read();
  const entry = Object.hasOwn(all, shelf) ? all[shelf] : undefined;
  return Array.isArray(entry) ? entry.slice(1).filter((id): id is string => typeof id === "string") : [];
}

/** Dlaczego urządzenie nie zapamiętało wyboru: lista jest za długa albo pamięć przeglądarki jej nie przyjęła. */
export type Forgotten = "long" | "storage";

/**
 * Zapamiętuje pominięte teksty zbioru; pusta lista usuwa wpis. Gdy listy nie dało się zapamiętać,
 * zwraca powód: wybór działa wtedy do zamknięcia okna i okno o tym mówi.
 */
export function rememberSkipped(shelf: string, skipped: readonly string[]): Forgotten | null {
  const all = read();
  delete all[shelf];
  const fits = skipped.length <= SKIPPED_LIMIT;
  if (skipped.length > 0 && fits) all[shelf] = [Date.now(), ...skipped];
  const names = Object.keys(all);
  if (names.length > SHELVES_LIMIT) {
    names.sort((a, b) => (Number(all[a]?.[0]) || 0) - (Number(all[b]?.[0]) || 0));
    for (const name of names.slice(0, names.length - SHELVES_LIMIT)) delete all[name];
  }
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    return "storage";
  }
  return fits ? null : "long";
}

/**
 * „Inne pytanie” w dzienniku: które pytanie autor wybrał dziś zamiast tego, które wypada z daty. Zostaje na
 * urządzeniu i tylko do końca dnia: pytanie na dziś jest wspólne dla urządzeń, a to jest chwilowy wybór
 * jednego ekranu, więc nie trafia do dziennika zdarzeń.
 */
const KEY = "skryba.journal.question";

/** Wybory jednego dnia jako pary [dziennik, pytanie]: nazwa dziennika jest dowolnym tekstem, nie kluczem obiektu. */
function read(date: string): [string, string][] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof stored !== "object" || stored === null) return [];
    const { date: day, picks } = stored as { date?: unknown; picks?: unknown };
    if (day !== date || !Array.isArray(picks)) return [];
    return picks.filter((pair): pair is [string, string] => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string");
  } catch {
    return [];
  }
}

/** Pytanie, które autor wybrał dziś w tym dzienniku zamiast pytania dnia; `null`, gdy nie wybierał. */
export function pickedQuestion(journal: string, date: string): string | null {
  return read(date).find(([name]) => name === journal)?.[1] ?? null;
}

/** Zapamiętuje wybór na dziś; `null` wraca do pytania dnia. Wybory z poprzednich dni znikają przy okazji. */
export function pickQuestion(journal: string, date: string, id: string | null): void {
  const picks = read(date).filter(([name]) => name !== journal);
  if (id !== null) picks.push([journal, id]);
  try {
    if (picks.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ date, picks }));
  } catch {
    // Bez pamięci przeglądarki „inne pytanie” działa do odświeżenia strony.
  }
}

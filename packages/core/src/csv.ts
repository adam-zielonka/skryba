/**
 * Statystyki jako pliki CSV dla arkusza kalkulacyjnego. Zapis pod polskie ustawienia arkuszy: średnik
 * między komórkami, przecinek dziesiętny, UTF-8 ze znacznikiem BOM (bez niego Excel psuje polskie litery)
 * i końce wierszy CRLF. Bez zależności, więc działa w przeglądarce i w wersji pokazowej.
 */
import type { Library } from "./state.ts";
import { type StatsFilter, WORD_SOURCES, type WordSource, dayKey, writingStats, writingTimeSince } from "./stats.ts";

export type CsvCell = string | number | null | undefined;

const BOM = "\uFEFF";

/** Liczba z przecinkiem dziesiętnym, najwyżej sześć miejsc, bez zer na końcu i bez zapisu wykładniczego. */
function numberCell(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Number.isInteger(value)) return String(value);
  return value
    .toFixed(6)
    .replace(/0+$/, "")
    .replace(/\.$/, "")
    .replace(".", ",");
}

/**
 * Komórka z tekstem. Arkusz czyta jako formułę wszystko, co zaczyna się od `=`, `+`, `-` albo `@`, a odstęp,
 * tabulator i znak powrotu przed takim znakiem potrafi zgubić: taki tekst dostaje na początku apostrof
 * i zostaje tekstem. Cudzysłów obejmuje komórkę ze średnikiem, cudzysłowem, tabulatorem, końcem wiersza
 * albo odstępem na brzegu.
 */
function textCell(value: string): string {
  const safe = /^[\t\r]|^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return /[;"\t\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Tabela jako tekst pliku CSV. Pierwszy wiersz to nagłówki. */
export function csv(rows: CsvCell[][]): string {
  const line = (row: CsvCell[]) => row.map((cell) => (cell === null || cell === undefined ? "" : typeof cell === "number" ? numberCell(cell) : textCell(cell))).join(";");
  return `${BOM}${rows.map(line).join("\r\n")}\r\n`;
}

/** Nagłówki źródeł takie same jak nazwy w panelu „Skąd przyszły słowa”. */
const SOURCE_HEAD: Record<WordSource, string> = { editor: "Pisane w edytorze", capture: "Z zapisków i dyktowania", import: "Z importu", ai: "Poprawki AI" };

/**
 * Pisanie dzień po dniu w wybranym zakresie i z wybranymi filtrami: każdy dzień zakresu ma wiersz, także
 * taki, w którym nic nie powstało. Czas pisania stoi tylko od dnia, od którego biblioteka go mierzy:
 * wcześniej komórka jest pusta, bo brak pomiaru to nie zero minut.
 */
export function writingCsv(lib: Library, filter: StatsFilter): string {
  const stats = writingStats(lib, filter);
  const since = writingTimeSince(lib);
  const rows: CsvCell[][] = [["Data", "Słowa", ...WORD_SOURCES.map((source) => SOURCE_HEAD[source]), "Zapisy", "Czas pisania (min)"]];
  for (const day of stats.days) {
    rows.push([day.day, day.words, ...WORD_SOURCES.map((source) => day.bySource[source]), day.saves, since !== null && day.day >= since ? Math.round(day.seconds / 6) / 10 : null]);
  }
  return csv(rows);
}

export interface AiUsageRow {
  day: string;
  kind: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Równowartość próśb przez subskrypcję według cennika API. */
  worthUsd: number;
}

/** Zużycie Claude w zakresie dni (czas urządzenia), po jednym wierszu na dzień, rodzaj pomocy i model. */
export function aiUsageRows(lib: Library, from: string, to: string): AiUsageRow[] {
  const rows = new Map<string, AiUsageRow>();
  for (const bucket of Object.values(lib.aiLog)) {
    for (const entry of Object.values(bucket)) {
      const date = new Date(`${entry.hour}:00:00.000Z`);
      if (Number.isNaN(date.getTime())) continue;
      const day = dayKey(date);
      if (day < from || day > to) continue;
      const key = `${day}|${entry.kind}|${entry.model}`;
      const row = rows.get(key) ?? { day, kind: entry.kind, model: entry.model, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, worthUsd: 0 };
      row.calls += entry.calls;
      row.inputTokens += entry.inputTokens;
      row.outputTokens += entry.outputTokens;
      row.costUsd += entry.costUsd;
      row.worthUsd += entry.worthUsd ?? 0;
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind, "pl") || a.model.localeCompare(b.model));
}

/** Zużycie Claude jako plik: dzień, rodzaj pomocy, model, tokeny i koszt. Dni bez zapytań nie mają wierszy. */
export function aiUsageCsv(lib: Library, from: string, to: string): string {
  const rows: CsvCell[][] = [["Data", "Rodzaj pomocy", "Model", "Zapytania", "Tokeny wejściowe", "Tokeny wyjściowe", "Koszt (USD)", "Subskrypcja według cennika API (USD)"]];
  // Koszt w milionowych częściach dolara: suma wielu drobnych kwot nie zostawia w pliku ogona po przecinku.
  for (const row of aiUsageRows(lib, from, to)) rows.push([row.day, row.kind, row.model, row.calls, row.inputTokens, row.outputTokens, Math.round(row.costUsd * 1e6) / 1e6, Math.round(row.worthUsd * 1e6) / 1e6]);
  return csv(rows);
}

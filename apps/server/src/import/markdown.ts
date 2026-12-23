import { fold, isIsoDate } from "@skryba/core";

/**
 * Rozbiór plików Markdown na „jednostki”, czyli przyszłe utwory.
 *
 * Plik to zwykle jeden utwór. Pliki wskazane do podziału (np. dziennik snów
 * z wpisami pod nagłówkami `## 17.10.2015: Tytuł`) dają osobny utwór z każdego
 * nagłówka drugiego stopnia.
 */
export interface Unit {
  kind: "file" | "section";
  /** Klucz do rozpoznawania tego samego utworu w różnych wersjach i plikach. */
  key: string;
  title: string;
  /** Data z nagłówka (RRRR-MM-DD), jeśli nagłówek ją zawiera. */
  date: string | null;
  /**
   * Data tak, jak stała w nagłówku, gdy takiego dnia nie ma w kalendarzu (31.02). Wchodzi tylko
   * do identyfikatorów, żeby tekst zaimportowany dawniej z taką datą nie pojawił się drugi raz.
   */
  written?: string;
  text: string;
}

const HEADING_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*[:.–-]?\s*(.*)$/;

export function normalizeText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Tekst bez znaczników Markdown i odstępów: do sprawdzania, czy dwie wersje mówią to samo. */
export function plainForm(text: string): string {
  return fold(text.normalize("NFC"))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~\\]/g, "")
    .replace(/[„”"«»'’]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function keyOf(title: string, date: string | null): string {
  const folded = fold(title).replace(/[^a-z0-9]+/g, " ").trim();
  return folded || date || "";
}

function splitHeading(heading: string): Pick<Unit, "title" | "date" | "key" | "written"> {
  const whole = heading.trim();
  const match = HEADING_DATE.exec(whole);
  if (!match) return { title: whole, date: null, key: keyOf(whole, null) };
  const [, day = "", month = "", year = "", rest = ""] = match;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const title = rest.trim();
  if (isIsoDate(date)) return { title, date, key: keyOf(title, date) };
  // Takiego dnia nie ma (31.02, miesiąc 13), więc biblioteka nie przyjmie go jako daty. Cały
  // nagłówek zostaje tytułem, żeby zapis autora nie zniknął. Klucz liczy się jak dawniej, kiedy
  // dzień spoza miesiąca uchodził za datę, a miesiąc spoza roku już nie.
  const lenient = !Number.isNaN(Date.parse(date));
  return { title: whole, date: null, key: keyOf(title, lenient ? date : null), ...(lenient ? { written: date } : {}) };
}

function baseName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

/** Plik jako jeden utwór: tytuł z pierwszego nagłówka `#` albo z nazwy pliku. */
export function fileUnit(path: string, content: string): Unit {
  const text = normalizeText(content);
  const heading = /^#\s+(.+)\n?/.exec(text);
  const title = (heading?.[1] ?? baseName(path)).trim();
  return {
    kind: "file",
    key: keyOf(title, null),
    title,
    date: null,
    text: normalizeText(heading ? text.slice(heading[0].length) : text),
  };
}

/** Utwory spod nagłówków `##`; tekst przed pierwszym z nich wraca osobno jako wstęp. */
export function sectionUnits(content: string): { preamble: string; sections: Unit[] } {
  const text = normalizeText(content).replace(/^#\s+.+\n?/, "");
  const parts = text.split(/^##\s+(.+)$/m);
  const sections: Unit[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    sections.push({ kind: "section", ...splitHeading(parts[i] ?? ""), text: normalizeText(parts[i + 1] ?? "") });
  }
  return { preamble: normalizeText(parts[0] ?? ""), sections };
}

/** Podobieństwo dwóch tekstów w skali 0–1: wspólna część zbiorów słów. */
export function similarity(a: string, b: string): number {
  const words = (text: string) => new Set(plainForm(text).split(" ").filter((w) => w.length > 2));
  const first = words(a);
  const second = words(b);
  if (first.size === 0 || second.size === 0) return first.size === second.size ? 1 : 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared++;
  return shared / (first.size + second.size - shared);
}

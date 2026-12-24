import { PAGE_CHARS, type ShelfKind, type ShelfView, type Work, type WorkRole, type WorkStatus } from "@skryba/core";

export const STATUS_META: Record<WorkStatus, { label: string; tint: string }> = {
  idea: { label: "Pomysł", tint: "var(--tint-slate)" },
  draft: { label: "Szkic", tint: "var(--tint-amber)" },
  revision: { label: "Redakcja", tint: "var(--tint-blue)" },
  done: { label: "Gotowe", tint: "var(--tint-olive)" },
};

export const KIND_META: Record<ShelfKind, { label: string; plural: string; hint: string; newText: string; newTextHint: string }> = {
  book: {
    label: "Książka",
    plural: "Książki",
    hint: "Rozdziały w ustalonej kolejności, konspekt, notatki i składanie w jeden plik.",
    newText: "Nowy rozdział",
    newTextHint: "Tytuł rozdziału",
  },
  journal: {
    label: "Dziennik",
    plural: "Dzienniki",
    hint: "Wpisy z datą: oś czasu, kalendarz i „tego dnia”.",
    newText: "Nowy wpis",
    newTextHint: "Tytuł wpisu (opcjonalnie)",
  },
  collection: {
    label: "Teczka",
    plural: "Teczki",
    hint: "Luźne teksty: opowiadania, pomysły, szkice.",
    newText: "Nowy tekst",
    newTextHint: "Tytuł",
  },
};

export const ROLE_LABEL: Record<WorkRole, string> = { manuscript: "Rękopis", note: "Notatki", cut: "Odłożone" };

export const TINTS: { name: string; label: string }[] = [
  { name: "brick", label: "Ceglasty" },
  { name: "amber", label: "Bursztynowy" },
  { name: "olive", label: "Oliwkowy" },
  { name: "teal", label: "Morski" },
  { name: "blue", label: "Niebieski" },
  { name: "plum", label: "Śliwkowy" },
  { name: "slate", label: "Grafitowy" },
];

/** Kolor zbioru: wybrany przez autora albo stały, wyliczony z nazwy. */
export function tintOf(shelf: Pick<ShelfView, "name" | "meta">): string {
  const chosen = shelf.meta?.color;
  if (chosen && TINTS.some((t) => t.name === chosen)) return `var(--tint-${chosen})`;
  let sum = 0;
  for (const ch of shelf.name) sum = (sum * 31 + ch.codePointAt(0)!) >>> 0;
  return `var(--tint-${TINTS[sum % TINTS.length]?.name ?? "slate"})`;
}

const monthYear = new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric" });
const monthOnly = new Intl.DateTimeFormat("pl-PL", { month: "long" });
const weekday = new Intl.DateTimeFormat("pl-PL", { weekday: "short" });
const longDate = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long" });
const fullDate = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric" });

const noon = (date: string) => new Date(`${date}T12:00:00`);

/** „grudzień 2026” z RRRR-MM lub RRRR-MM-DD. */
export function formatMonth(date: string): string {
  return monthYear.format(noon(`${date.slice(0, 7)}-01`));
}

/** Nazwa miesiąca w mianowniku („grudzień”). */
export function monthName(month: number): string {
  return monthOnly.format(new Date(2024, month, 15));
}

export function formatWeekday(date: string): string {
  return weekday.format(noon(date)).replace(".", "");
}

export function formatLongDate(date: string): string {
  return longDate.format(noon(date));
}

export function formatFullDate(date: string): string {
  return fullDate.format(noon(date));
}

const number = new Intl.NumberFormat("pl-PL");

export function formatNumber(n: number): string {
  return number.format(n);
}

/**
 * Objętość w stronach znormalizowanych (po 1800 znaków ze spacjami): do dziesięciu stron z dokładnością do
 * dziesiątej części, dalej w całych stronach; `null`, gdy tekst nie ma jeszcze dziesiątej części strony.
 * Ta sama miara co w stopce edytora (`pagesOf` w `components/WorkView.tsx`).
 */
export function standardPages(chars: number): number | null {
  const pages = chars / PAGE_CHARS;
  const shown = pages < 10 ? Math.round(pages * 10) / 10 : Math.round(pages);
  return shown === 0 ? null : shown;
}

/** Tytuł do pokazania na liście: wpis dziennika bez tytułu przedstawia się datą. */
export function titleOf(work: Pick<Work, "title" | "date">): string {
  if (work.title) return work.title;
  if (work.date) {
    const text = formatLongDate(work.date);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return "Bez tytułu";
}

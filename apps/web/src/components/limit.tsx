import { TriangleAlert } from "lucide-react";
import { type LimitUnit, type WorkLimit, limitState } from "@skryba/core";
import { pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";

/** Jednostki limitu w kolejności, w jakiej stoją na liście wyboru. */
export const LIMIT_UNIT_LABEL: Record<LimitUnit, string> = { chars: "znaki ze spacjami", words: "słowa", pages: "strony znormalizowane" };

/** Liczba limitu tak, jak wpisuje ją autor: dziesiąte części strony po przecinku. */
export const limitText = (limit: WorkLimit | undefined): string => (limit ? String(limit.count).replace(".", ",") : "");

/**
 * Limit z pola formularza; puste pole to brak limitu. Liczby tu nikt nie ocenia: robi to `validate`,
 * które odmawia z powodem, więc autor dowiaduje się, co jest nie tak, zamiast patrzeć na pole bez reakcji.
 */
export function parseLimit(text: string, unit: LimitUnit): WorkLimit | null {
  const digits = text.replace(/\s/g, "").replace(",", ".");
  return digits === "" ? null : { count: Number(digits), unit };
}

export const sameLimit = (a: WorkLimit | null | undefined, b: WorkLimit | null | undefined): boolean => (a && b ? a.count === b.count && a.unit === b.unit : !a && !b);

/** Limit w stronach własnymi słowami: „1 strona”, „2,5 strony”, „10 stron”. */
function pagesLabel(count: number): string {
  return `${count.toLocaleString("pl-PL")} ${Number.isInteger(count) ? pluralForm(count, "strona", "strony", "stron") : "strony"}`;
}

/**
 * Postęp tekstu wobec limitu w stopce edytora. Najpierw stoi to, co autor chce wiedzieć: ile ma i ile może,
 * potem ile zostało. Przekroczenie mówią słowa („Limit przekroczony o…”), a kolor i znak tylko je podkreślają.
 * Limit w stronach liczy się w znakach, bo dopiero w nich widać, ile brakuje.
 */
export function LimitMeter({ limit, words, chars }: { limit: WorkLimit; words: number; chars: number }) {
  const state = limitState(limit, { words, chars });
  // „z 500 słów”, „z 1 słowa” — dopełniacz po „z”.
  const of = (count: number) => (state.unit === "words" ? (count === 1 ? "słowa" : "słów") : count === 1 ? "znaku" : "znaków");
  // „o 1 słowo”, „o 2 znaki”, „o 5 słów” — biernik po „o”.
  const by = (count: number) => (state.unit === "words" ? pluralForm(count, "słowo", "słowa", "słów") : pluralForm(count, "znak", "znaki", "znaków"));
  const pages = limit.unit === "pages" ? ` (${pagesLabel(limit.count)})` : "";
  // Napis dzieli się tylko na „·”: na wąskim telefonie druga część schodzi do następnego wiersza w całości,
  // zamiast łamać się w środku liczby.
  if (state.over > 0) {
    return (
      <span className="text-destructive" data-testid="limit" data-over="">
        <span className="font-medium whitespace-nowrap">
          <TriangleAlert className="mr-1 inline size-3.5 align-[-0.15em]" aria-hidden />
          Limit przekroczony o {formatNumber(state.over)} {by(state.over)}
        </span>{" "}
        <span className="whitespace-nowrap">
          · {formatNumber(state.used)} z {formatNumber(state.max)}
          {pages}
        </span>
      </span>
    );
  }
  return (
    <span data-testid="limit">
      <span className="whitespace-nowrap">
        <span className="mr-2 inline-block h-1 w-12 overflow-hidden rounded-full bg-muted align-middle max-sm:hidden" aria-hidden>
          <span className="block h-full rounded-full bg-primary" style={{ width: `${state.percent}%` }} />
        </span>
        {formatNumber(state.used)} z {formatNumber(state.max)} {of(state.max)}
      </span>
      {/* Na telefonie limit w stronach stoi tylko w znakach: to w nich widać, ile zostało. */}
      {pages && <span className="whitespace-nowrap max-sm:hidden">{pages}</span>} <span className="whitespace-nowrap">· {state.left === 0 ? "limit pełny" : `do limitu ${formatNumber(state.left)}`}</span>
    </span>
  );
}

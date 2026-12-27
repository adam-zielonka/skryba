import type { AiBudget } from "@skryba/core";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { budgetAmounts, budgetDetail, budgetHeadline, budgetOnScreen, budgetSums, useBudget, usd } from "../lib/budget.ts";

/** To samo zdanie wszędzie, gdzie mowa o progu: próg ostrzega, niczego nie zatrzymuje. */
export const BUDGET_IS_A_WARNING = "To ostrzeżenie, nie blokada";

/**
 * Ostrzeżenie o progu wydatków przy narzędziu Claude, zanim autor wyśle zapytanie. Nie pokazuje niczego,
 * dopóki koszt miesiąca nie dojdzie do 80% progu, i niczego nie wyłącza: przycisk obok działa jak zwykle.
 * O stanie mówią słowa, nie sam kolor. `compact` to wersja nad wynikami wyszukiwania: krótsza, a na wąskim
 * telefonie bez kwot (zostaje procent), żeby nie zabierać wynikom ekranu. Dopóki ostrzeżenie tu stoi,
 * komunikat u dołu ekranu o tym samym nie pada. `then` kończy zdanie tam, gdzie ostrzeżenie nie stoi przy
 * samym przycisku wysyłki.
 */
export function BudgetNote({ compact, then = "zapytanie zostanie wysłane", className }: { compact?: boolean; then?: string; className?: string }) {
  const status = useBudget();
  const headline = status && budgetHeadline(status);
  // Efekt dziecka biegnie przed efektem `App`, który ogłasza próg: komunikat nie mignie nawet wtedy, gdy koszt
  // dochodzi do progu przy otwartym narzędziu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `status` jest liczony od nowa przy każdym rysowaniu, a liczy się tylko jego poziom, miesiąc i próg
  useEffect(() => budgetOnScreen(status), [status?.level, status?.month, status?.budget]);
  if (!status || !headline) return null;
  return (
    <p className={cn("flex items-start gap-2 rounded-lg bg-warn-soft text-warn", compact ? "px-2.5 py-1.5 text-xs leading-snug" : "px-3 py-2 text-sm leading-relaxed", className)} data-testid="budget-note" data-level={status.level}>
      <TriangleAlert className={cn("shrink-0", compact ? "mt-px size-3.5" : "mt-0.5 size-4")} aria-hidden />
      {compact ? (
        <span>
          <strong className="font-semibold">{headline}</strong>
          <span className="max-sm:hidden">: {budgetSums(status)}</span> ({status.percent}%). {BUDGET_IS_A_WARNING}: {then}.
        </span>
      ) : (
        <span>
          <strong className="font-semibold">{headline}.</strong> {budgetDetail(status)} {BUDGET_IS_A_WARNING}: {then}.
        </span>
      )}
    </p>
  );
}

/** Co zostało do progu albo o ile koszt go przekroczył, pełnym zdaniem. */
export function budgetStanding(status: AiBudget): string {
  const { left, over } = budgetAmounts(status);
  if (status.level === "under") return `Do progu zostało ${usd(left)}.`;
  if (status.level === "near") return `Blisko progu: zostało ${usd(left)}. ${BUDGET_IS_A_WARNING}: narzędzia Claude działają dalej.`;
  return `${over > 0 ? `Próg przekroczony o ${usd(over)}` : "Próg osiągnięty"}. ${BUDGET_IS_A_WARNING}: narzędzia Claude działają dalej.`;
}

/**
 * Próg wydatków i to, ile z niego poszło w tym miesiącu: kwoty, pasek i zdanie o stanie. Pasek zatrzymuje
 * się na pełnym, a o przekroczeniu mówi zdanie pod nim.
 */
export function BudgetMeter({ status, label }: { status: AiBudget; label: string }) {
  const { spent } = budgetAmounts(status);
  const warned = status.level !== "under";
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid="budget-meter" data-level={status.level}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {usd(spent)} z {usd(status.budget)} · {status.percent}%
        </span>
      </p>
      <Progress value={Math.min(100, status.percent)} aria-label={`${label}: ${status.percent}% progu`} />
      <p className={cn("flex items-start gap-1.5 text-[0.8125rem] leading-relaxed", warned ? "font-medium text-warn" : "text-muted-foreground")}>
        {warned && <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
        <span>{budgetStanding(status)}</span>
      </p>
    </div>
  );
}

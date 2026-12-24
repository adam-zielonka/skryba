import type { PeriodGoal } from "@skryba/core";
import type { ReactNode } from "react";
import { Progress } from "@/components/ui/progress";
import { pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";

/** Dopełniacz po „z”: „z 1 słowa”, „z 2 000 słów”. */
export const ofWords = (count: number) => `${formatNumber(count)} ${count === 1 ? "słowa" : "słów"}`;

/** „1 słowo”, „2 słowa”, „1 250 słów” — z odstępem między tysiącami, którego `plural` nie robi. */
export const wordsCount = (count: number) => `${formatNumber(count)} ${pluralForm(count, "słowo", "słowa", "słów")}`;

/**
 * Jeden cel autora: nazwa okresu, ile powstało i pasek postępu. Liczby stoją po prawej i przy długich
 * (cel w setkach tysięcy na wąskim telefonie) schodzą pod nazwę, zamiast ją ściskać. O osiągnięciu celu
 * mówią słowa, nie sam pełny pasek.
 */
export function GoalMeter({ label, name, goal, detail, id }: { label: string; name: string; goal: PeriodGoal; detail?: ReactNode; id: string }) {
  const done = goal.remaining === 0;
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid={`goal-${id}`}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{label}</span>
        <span className="tabular-nums">
          {formatNumber(goal.words)} z {ofWords(goal.goal)} · {done ? "cel osiągnięty" : `${goal.percent}%`}
        </span>
      </p>
      <Progress value={goal.percent} aria-label={`${name}: ${goal.percent}%`} />
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </div>
  );
}

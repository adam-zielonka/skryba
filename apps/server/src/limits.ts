import type { AiLimitWindow, AiLimits } from "@skryba/core";

/**
 * Limit planu subskrypcji tak, jak podają go narzędzia firm. Każde mówi po swojemu, więc tu jest jedno miejsce,
 * które robi z tego wspólny kształt dla Ustawień. Serwer niczego nie zgaduje: okno, którego długości nie zna,
 * zostaje bez niej, a odpowiedź, w której nic nie rozpoznał, nie daje limitu wcale.
 */

const percent = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(100, Math.round(value)) : null);

/** Chwila podana w sekundach od 1970 (tak mówią oba narzędzia); liczba za duża na sekundy to milisekundy. */
function moment(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  const date = new Date(value > 1e11 ? value : value * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Okna, które Claude Code nazywa po imieniu; innych nazw nie umiemy opisać autorowi, więc ich nie pokazujemy. */
const CLAUDE_WINDOWS: [name: string, minutes: number][] = [
  ["five_hour", 5 * 60],
  ["seven_day", 7 * 24 * 60],
];

/**
 * Claude Code podaje zużycie jako część okna od 0 do 1 (tak samo nazywa je nagłówek API, z którego je bierze).
 * Dokumentacja jednostki nie podaje, więc liczba większa od jedynki jest brana za procenty, a nie mnożona.
 */
const share = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? percent(value <= 1 ? value * 100 : value) : null);

/** Stan limitu z wiersza `rate_limit_event`, który Claude Code dopisuje do odpowiedzi na prośbę. */
export function claudeLimits(info: unknown, now: Date = new Date()): AiLimits | undefined {
  if (typeof info !== "object" || info === null) return undefined;
  const told = info as Record<string, unknown>;
  const windows: AiLimitWindow[] = [];
  const named = (typeof told.unifiedWindows === "object" && told.unifiedWindows !== null ? told.unifiedWindows : {}) as Record<string, Record<string, unknown> | undefined>;
  for (const [name, minutes] of CLAUDE_WINDOWS) {
    const window = named[name];
    // Starsze wydania narzędzia mówią tylko o jednym oknie, tym najbliższym wyczerpania.
    const used = window ? share(window.utilization) : told.rateLimitType === name ? (share(told.utilization) ?? (told.status === "rejected" ? 100 : null)) : null;
    if (used === null) continue;
    const resetsAt = moment(window ? window.resetsAt : told.resetsAt);
    windows.push({ minutes, used, ...(resetsAt ? { resetsAt } : {}) });
  }
  const reached = told.status === "rejected";
  if (windows.length === 0 && !reached) return undefined;
  return { at: now.toISOString(), windows, ...(reached ? { reached } : {}) };
}

/** Stan limitu z odpowiedzi `account/rateLimits/read` narzędzia Codex. */
export function codexLimits(answer: unknown, now: Date = new Date()): AiLimits | undefined {
  const limits = (answer as { rateLimits?: Record<string, unknown> } | null)?.rateLimits;
  if (typeof limits !== "object" || limits === null) return undefined;
  const windows: AiLimitWindow[] = [];
  for (const window of [limits.primary, limits.secondary] as (Record<string, unknown> | null | undefined)[]) {
    const used = window ? percent(window.usedPercent) : null;
    if (!window || used === null) continue;
    const minutes = typeof window.windowDurationMins === "number" && window.windowDurationMins > 0 ? window.windowDurationMins : undefined;
    const resetsAt = moment(window.resetsAt);
    windows.push({ ...(minutes ? { minutes } : {}), used, ...(resetsAt ? { resetsAt } : {}) });
  }
  const reached = typeof limits.rateLimitReachedType === "string" || limits.spendControlReached === true || (answer as { ordinaryUsageAllowed?: unknown }).ordinaryUsageAllowed === false;
  if (windows.length === 0 && !reached) return undefined;
  return { at: now.toISOString(), windows, ...(reached ? { reached } : {}) };
}

import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Wykresy statystyk. Rysowane zwykłym HTML-em: cienkie znaki, zaokrąglony koniec
 * słupka, odstęp w kolorze tła między stykającymi się polami. Każda wartość z dymka
 * jest też w tabeli zestawienia pod wykresami.
 */

const full = new Intl.NumberFormat("pl-PL");
const compact = new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 });

export const formatCount = (value: number) => full.format(Math.round(value));

export interface Segment {
  name: string;
  value: number;
  color: string;
}

export interface Column {
  key: string;
  /** Pełny opis w dymku, np. „wtorek, 3 marca”. */
  label: string;
  /** Krótki opis na osi, np. „3 mar”. */
  tick: string;
  segments: Segment[];
}

/**
 * Okrągła górna granica osi i odstęp między liniami siatki. Wykres, który liczy sztuki (`whole`),
 * ma linie tylko na całych liczbach: inaczej oś dla jednego słowa brzmiałaby „0, 0, 1, 1, 1”.
 */
function scale(max: number, whole: boolean): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 };
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fits = (step: number) => step >= raw && (!whole || Number.isInteger(step));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find(fits) ?? (whole ? 1 : 10 * power);
  return { top: Math.ceil(max / step) * step, step };
}

/** Tyle miejsc po przecinku ma odstęp między liniami siatki; mniej dałoby dwóm liniom ten sam podpis. */
function decimalsOf(step: number): number {
  let digits = 0;
  while (digits < 8 && Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-9) digits += 1;
  return digits;
}

export function Legend({ items, className }: { items: { name: string; color: string }[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: item.color }} aria-hidden />
          {item.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Kolumny w czasie, opcjonalnie dzielone na serie. Wskaźnik wybiera kolumnę,
 * nad którą jest — nie trzeba trafiać w sam słupek; strzałki robią to samo z klawiatury.
 */
export function ColumnChart({
  columns,
  format = formatCount,
  axisFormat,
  goal,
  height = 208,
  label,
  unit,
}: {
  columns: Column[];
  format?(value: number): string;
  /** Krótszy zapis liczb na osi, gdy pełny (np. z walutą) się nie mieści; `digits` to miejsca po przecinku, bez których podpisy by się powtarzały. */
  axisFormat?(value: number, digits: number): string;
  /** Linia odniesienia z nazwą, np. dzienny cel. */
  goal?: { value: number; name: string };
  height?: number;
  /** Opis dla czytników ekranu. */
  label: string;
  /** Podpis sumy w dymku, gdy kolumna ma kilka serii. */
  unit?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const totals = columns.map((column) => column.segments.reduce((sum, s) => sum + s.value, 0));
  const peak = Math.max(0, ...totals, goal?.value ?? 0);
  // Domyślny zapis zaokrągla do całości, więc i linie siatki stoją wtedy na całych liczbach.
  const { top, step } = scale(peak, format === formatCount);
  const ticks: number[] = [];
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(value);
  const digits = decimalsOf(step);
  const axis = (value: number) => (axisFormat ? axisFormat(value, digits) : top >= 10_000 ? compact.format(value) : Number.isInteger(value) ? full.format(value) : format(value));
  const count = columns.length;

  // Kilka kolumn podpisujemy wszystkie; przy większej liczbie najwyżej sześć podpisów, rozłożonych równo.
  const labelEvery = count <= 8 ? 1 : Math.ceil(count / 6);
  const edge = (index: number) => (labelEvery === 1 ? "middle" : index === 0 ? "start" : index === count - 1 ? "end" : "middle");
  const labelled = columns.map((_, index) => index % labelEvery === 0 && !(count - 1 - index < labelEvery / 2 && index !== count - 1 && count > 6));

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || count === 0) return;
    setActive(Math.min(count - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * count))));
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (count === 0) return;
    if (event.key === "ArrowRight") setActive((i) => Math.min(count - 1, (i ?? -1) + 1));
    else if (event.key === "ArrowLeft") setActive((i) => Math.max(0, (i ?? count) - 1));
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(count - 1);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  };

  const current = active !== null ? columns[active] : undefined;
  const position = active !== null && count > 0 ? ((active + 0.5) / count) * 100 : 0;

  return (
    <div className="flex gap-2">
      <div className="relative w-9 shrink-0 text-right text-[0.6875rem] text-muted-foreground tabular-nums" style={{ height }} aria-hidden data-testid="chart-axis">
        {ticks.map((value) => (
          <span key={value} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(value / top) * 100}%` }}>
            {axis(value)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="relative rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          style={{ height }}
          role="img"
          aria-label={label}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: wykres czyta się strzałkami, kolumna po kolumnie
          tabIndex={0}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={onKey}
        >
          {ticks.map((value) => (
            <span key={value} className="pointer-events-none absolute inset-x-0 border-t border-border/70" style={{ bottom: `${(value / top) * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex items-end">
            {columns.map((column, index) => {
              const visible = column.segments.filter((s) => s.value > 0);
              return (
                <div key={column.key} className={cn("flex h-full min-w-0 flex-1 items-end justify-center px-px", active === index && "bg-foreground/[0.06]")}>
                  <div className="flex h-full w-full max-w-6 flex-col-reverse gap-0.5">
                    {visible.map((segment, i) => (
                      <span
                        key={segment.name}
                        className={cn("block w-full shrink-0", i === visible.length - 1 && "rounded-t-[4px]")}
                        style={{ height: `max(2px, ${(segment.value / top) * 100}%)`, background: segment.color }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {goal && goal.value > 0 && (
            <span className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-muted-foreground" style={{ bottom: `${(goal.value / top) * 100}%` }}>
              <span className="absolute right-0 bottom-0.5 rounded-sm bg-card/90 px-1 text-[0.6875rem] leading-tight text-muted-foreground">
                {goal.name} {format(goal.value)}
              </span>
            </span>
          )}
          {current && active !== null && (
            <div
              role="status"
              className={cn(
                "pointer-events-none absolute bottom-full z-10 mb-1.5 min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-md",
                position < 22 ? "left-0" : position > 78 ? "right-0" : "-translate-x-1/2",
              )}
              style={position < 22 || position > 78 ? undefined : { left: `${position}%` }}
            >
              <p className="mb-1 text-muted-foreground">{current.label}</p>
              {current.segments.length > 1 ? (
                <>
                  {current.segments.map((segment) => (
                    <p key={segment.name} className="flex items-center gap-2">
                      <span className="h-0.5 w-3 rounded-full" style={{ background: segment.color }} aria-hidden />
                      <span className="font-semibold tabular-nums">{format(segment.value)}</span>
                      <span className="text-muted-foreground">{segment.name}</span>
                    </p>
                  ))}
                  <p className="mt-1 border-t pt-1">
                    <span className="font-semibold tabular-nums">{format(totals[active] ?? 0)}</span> <span className="text-muted-foreground">{unit ?? "razem"}</span>
                  </p>
                </>
              ) : (
                <p>
                  <span className="text-sm font-semibold tabular-nums">{format(totals[active] ?? 0)}</span>{" "}
                  <span className="text-muted-foreground">{unit ?? current.segments[0]?.name}</span>
                </p>
              )}
            </div>
          )}
        </div>
        <div className="relative mt-1.5 h-4 text-[0.6875rem] text-muted-foreground" aria-hidden>
          {columns.map((column, index) =>
            labelled[index] ? (
              <span
                key={column.key}
                className={cn("absolute top-0 leading-none whitespace-nowrap", edge(index) === "end" ? "-translate-x-full" : edge(index) === "middle" && "-translate-x-1/2")}
                style={{ left: edge(index) === "start" ? 0 : edge(index) === "end" ? "100%" : `${((index + 0.5) / count) * 100}%` }}
              >
                {column.tick}
              </span>
            ) : null,
          )}
        </div>
      </div>
    </div>
  );
}

/** Lista z paskami: nazwa, pasek i liczba w każdym wierszu, paski na wspólnej osi. */
export function BarList({
  rows,
  color,
  format = formatCount,
  empty,
}: {
  rows: { name: string; value: number; hint?: string }[];
  color: string;
  format?(value: number): string;
  empty: string;
}) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const peak = Math.max(1, ...rows.map((row) => row.value));
  if (total === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    // Na telefonie pasek może być krótszy, żeby najdłuższa nazwa („Z zapisków i dyktowania”) nie traciła liter.
    <ul className="grid grid-cols-[minmax(0,max-content)_minmax(2rem,1fr)_auto] gap-x-3 gap-y-2.5 sm:grid-cols-[minmax(0,max-content)_minmax(3rem,1fr)_auto]">
      {rows.map((row) => (
        <li key={row.name} className="col-span-full grid grid-cols-subgrid items-center text-sm">
          <span className="truncate" title={row.hint ?? row.name}>
            {row.name}
          </span>
          <span className="h-2 rounded-full bg-muted" aria-hidden>
            <span className="block h-full rounded-full" style={{ width: `${(row.value / peak) * 100}%`, minWidth: row.value > 0 ? 4 : 0, background: color }} />
          </span>
          <span className="text-right tabular-nums">
            {format(row.value)} <span className="text-xs text-muted-foreground">{Math.round((row.value / total) * 100)}%</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const WEEKDAYS = ["pon", "wt", "śr", "czw", "pt", "sob", "nd"];
const monthShort = new Intl.DateTimeFormat("pl-PL", { month: "short" });
const dayLong = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/**
 * Kalendarz pisania: tydzień to kolumna, dzień to kratka, im więcej słów, tym
 * mocniejszy odcień jednej barwy. Wartość wybranego dnia stoi w wierszu pod spodem.
 */
export function Heatmap({ values, end, weeks = 53, describe }: { values: Map<string, number>; end: string; weeks?: number; describe(value: number): string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);

  const { columns, thresholds } = useMemo(() => {
    const last = new Date(`${end}T12:00:00`);
    const monday = new Date(last);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - (weeks - 1) * 7);
    const cols: { month: string | null; days: (string | null)[] }[] = [];
    const seen: number[] = [];
    let previousMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const days: (string | null)[] = [];
      let month: string | null = null;
      for (let d = 0; d < 7; d++) {
        const date = new Date(monday);
        date.setDate(monday.getDate() + w * 7 + d);
        const key = keyOf(date);
        if (key > end) {
          days.push(null);
          continue;
        }
        if (d === 0 && date.getMonth() !== previousMonth) {
          month = monthShort.format(date).replace(".", "");
          previousMonth = date.getMonth();
        }
        days.push(key);
        const value = values.get(key) ?? 0;
        if (value > 0) seen.push(value);
      }
      cols.push({ month, days });
    }
    seen.sort((a, b) => a - b);
    const quantile = (q: number) => seen[Math.min(seen.length - 1, Math.floor(q * seen.length))] ?? 0;
    return { columns: cols, thresholds: [quantile(0.25), quantile(0.5), quantile(0.75)] };
  }, [values, end, weeks]);

  // Najnowsze tygodnie są po prawej; na wąskim ekranie zaczynamy od nich.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);

  const level = (value: number) => (value <= 0 ? 0 : value <= (thresholds[0] ?? 0) ? 1 : value <= (thresholds[1] ?? 0) ? 2 : value <= (thresholds[2] ?? 0) ? 3 : 4);
  const fill = (lvl: number) => (lvl === 0 ? "var(--muted)" : `var(--heat-${lvl})`);
  const days = columns.flatMap((column) => column.days).filter((day): day is string => day !== null);

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = active ? days.indexOf(active) : days.length;
    const move = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    setActive(days[Math.min(days.length - 1, Math.max(0, index + move))] ?? null);
  };

  const activeValue = active ? (values.get(active) ?? 0) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div ref={scroller} className="overflow-x-auto pb-1">
        <div
          className="inline-flex gap-[3px] rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          role="img"
          aria-label="Kalendarz pisania: liczba słów każdego dnia. Strzałki wybierają dzień."
          // biome-ignore lint/a11y/noNoninteractiveTabindex: kalendarz czyta się strzałkami, dzień po dniu
          tabIndex={0}
          onKeyDown={onKey}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
        >
          <div className="flex flex-col gap-[3px] pt-[18px] pr-1 text-[0.625rem] leading-[12px] text-muted-foreground" aria-hidden>
            {WEEKDAYS.map((name, index) => (
              <span key={name} className="h-3">
                {index % 2 === 0 ? name : ""}
              </span>
            ))}
          </div>
          {columns.map((column, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: kolumny tygodni mają stałą kolejność
            <div key={index} className="flex flex-col gap-[3px]">
              <span className="h-[15px] w-3 overflow-visible text-[0.625rem] leading-[15px] whitespace-nowrap text-muted-foreground" aria-hidden>
                {column.month}
              </span>
              {column.days.map((day, row) =>
                day ? (
                  <span
                    key={day}
                    className={cn("size-3 rounded-[3px]", active === day && "ring-2 ring-foreground/70 ring-offset-1 ring-offset-card")}
                    style={{ background: fill(level(values.get(day) ?? 0)) }}
                    onPointerEnter={() => setActive(day)}
                    onPointerDown={() => setActive(day)}
                  />
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: puste kratki po dzisiejszym dniu
                  <span key={row} className="size-3" />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <p role="status" className="min-h-4">
          {active ? (
            <>
              <span className="font-medium text-foreground">{describe(activeValue)}</span> · {dayLong.format(new Date(`${active}T12:00:00`))}
            </>
          ) : (
            "Wskaż dzień, żeby zobaczyć, ile wtedy powstało."
          )}
        </p>
        <p className="flex items-center gap-1" aria-hidden>
          mniej
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span key={lvl} className="size-3 rounded-[3px]" style={{ background: fill(lvl) }} />
          ))}
          więcej
        </p>
      </div>
    </div>
  );
}

/** Karta wykresu albo zestawienia: tytuł, opcjonalne narzędzia i treść. */
export function Panel({ title, hint, tools, children, className }: { title: string; hint?: string; tools?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 md:p-5", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {tools}
      </header>
      {children}
    </section>
  );
}

/** Kafel z jedną liczbą. */
export function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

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

/** Znak serii w legendzie i w dymku: kwadrat dla słupków, a dla linii jej kreska, ciągła albo przerywana jak ona sama. */
function Key({ color, line }: { color: string; line?: "solid" | "dashed" }) {
  if (!line) return <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />;
  return <span className={cn("w-4 shrink-0 border-t-2", line === "dashed" && "border-dashed")} style={{ borderColor: color }} aria-hidden />;
}

export function Legend({ items, className }: { items: { name: string; color: string; /** Seria rysowana linią. */ line?: "solid" | "dashed" }[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <Key color={item.color} line={item.line} />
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

export interface TrendLine {
  name: string;
  color: string;
  /** Linia przerywana: prognoza, a nie zmierzona wartość. */
  dashed?: boolean;
  /** Punkty: miejsce na osi poziomej (od zera do `span`, także ułamek) i wartość. */
  points: { x: number; value: number }[];
  /** Delikatne wypełnienie pod linią. */
  area?: boolean;
  /** Kropka na końcu linii. */
  dot?: boolean;
}

export interface TrendReading {
  /** Nagłówek dymka, np. pełna data. */
  title: string;
  /** Wartości serii w tym miejscu; seria, której tu nie ma, nie dostaje wiersza. */
  rows: { name: string; value: number; color: string; dashed?: boolean }[];
  /** Dopisek pod wartościami, np. zmiana tego dnia. */
  note?: string;
}

/**
 * Linie w czasie na wspólnej osi: zmierzona wartość, jej prognoza, plan. Pozioma linia odniesienia (`level`) ma
 * podpis na sobie, pionowe znaczniki (`marks`) mają podpisy w pasie nad wykresem, każdy w swoim wierszu, więc
 * dwa znaczniki obok siebie („dziś” i „termin”) nie nachodzą na siebie ani na dane. Wskaźnik wybiera miejsce
 * na osi, nad którym jest, a strzałki robią to samo z klawiatury; dymek podaje wtedy wszystkie serie naraz.
 */
export function TrendChart({
  lines,
  span,
  level,
  marks = [],
  ticks,
  read,
  start,
  surface = "var(--card)",
  format = formatCount,
  height = 208,
  label,
}: {
  lines: TrendLine[];
  /** Długość osi poziomej w jej jednostkach, np. w dniach. */
  span: number;
  level?: { value: number; name: string };
  marks?: { x: number; name: string; dashed?: boolean }[];
  /** Podpisy osi poziomej. */
  ticks: { x: number; label: string }[];
  /** Co stoi w podanym miejscu osi (liczba całkowita od zera do `span`). */
  read(x: number): TrendReading;
  /** Miejsce, od którego zaczynają strzałki. */
  start?: number;
  /** Tło, na którym stoi wykres: w tym kolorze są obwódki kropek i podkłady podpisów. */
  surface?: string;
  format?(value: number): string;
  height?: number;
  /** Opis dla czytników ekranu. */
  label: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const shown = active !== null;
  // Palec nie ma nad czym „wisieć”: dymek po dotknięciu zostaje, dopóki autor nie dotknie ekranu gdzie indziej.
  // Samo wyjście fokusu nie wystarcza, bo dotknięcie zwykłej treści nie wszędzie go zabiera.
  useEffect(() => {
    if (!shown) return;
    const away = (event: Event) => {
      if (event.target instanceof Node && !frame.current?.contains(event.target)) setActive(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [shown]);
  const width = Math.max(1, span);
  const peak = Math.max(0, level?.value ?? 0, ...lines.flatMap((line) => line.points.map((point) => point.value)));
  // Zapas nad najwyższą wartością: podpis linii odniesienia mieści się nad nią w polu wykresu.
  const { top, step } = scale(peak * 1.08, true);
  const values: number[] = [];
  for (let value = 0; value <= top + step / 2; value += step) values.push(value);
  const axis = (value: number) => (top >= 10_000 ? compact.format(value) : full.format(value));
  const left = (x: number) => `${(Math.min(width, Math.max(0, x)) / width) * 100}%`;
  const bottom = (value: number) => `${(Math.min(top, Math.max(0, value)) / top) * 100}%`;
  const path = (points: TrendLine["points"]) => points.map((point) => `${(point.x / width) * 100},${100 - (point.value / top) * 100}`).join(" ");
  const ROW = 18;
  const band = marks.length * ROW;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    setActive(Math.min(width, Math.max(0, Math.round(((event.clientX - box.left) / box.width) * width))));
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = active ?? Math.min(width, Math.max(0, start ?? width));
    const far = Math.max(1, Math.round(width / 10));
    const move = { ArrowRight: 1, ArrowLeft: -1, PageUp: far, PageDown: -far }[event.key];
    if (move !== undefined) setActive(active === null ? from : Math.min(width, Math.max(0, from + move)));
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(width);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  };

  const reading = active !== null ? read(active) : null;
  const position = active !== null ? (active / width) * 100 : 0;

  return (
    <div className="flex gap-2">
      <div className="relative w-9 shrink-0 text-right text-[0.6875rem] text-muted-foreground tabular-nums" style={{ height, marginTop: band }} aria-hidden data-testid="chart-axis">
        {values.map((value) => (
          <span key={value} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(value / top) * 100}%` }}>
            {axis(value)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          ref={frame}
          // Przesunięcie palca w poziomie wybiera dzień, w pionie dalej przewija okno.
          className="relative touch-pan-y rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          style={{ paddingTop: band }}
          role="img"
          aria-label={label}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: wykres czyta się strzałkami, dzień po dniu
          tabIndex={0}
          onPointerMove={pick}
          onPointerDown={pick}
          // Palec „wychodzi” z wykresu, gdy tylko się podniesie, więc jego wyjście dymka nie chowa.
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") setActive(null);
          }}
          // Przeglądarka zabrała gest, bo autor przewija okno: to nie był wybór dnia.
          onPointerCancel={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={onKey}
          data-testid="trend-chart"
        >
          <div className="relative" style={{ height }}>
            {values.map((value) => (
              <span key={value} className="pointer-events-none absolute inset-x-0 border-t border-border/70" style={{ bottom: `${(value / top) * 100}%` }} />
            ))}
            {level && level.value > 0 && (
              <span className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-muted-foreground" style={{ bottom: bottom(level.value) }}>
                {/* Podpis stoi nad pionowymi znacznikami: linia „dziś” tuż przy lewej krawędzi nie przecina liczby. */}
                <span className="absolute bottom-0.5 left-0 z-[1] rounded-sm px-1 text-[0.6875rem] leading-tight whitespace-nowrap text-muted-foreground" style={{ background: `color-mix(in oklab, ${surface} 90%, transparent)` }}>
                  {level.name} {format(level.value)}
                </span>
              </span>
            )}
            <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              {lines.map((line) => {
                const first = line.points[0];
                const last = line.points[line.points.length - 1];
                return (
                  <g key={line.name}>
                    {line.area && first && last && <polygon points={`${(first.x / width) * 100},100 ${path(line.points)} ${(last.x / width) * 100},100`} fill={line.color} fillOpacity={0.1} />}
                    <polyline
                      points={path(line.points)}
                      fill="none"
                      stroke={line.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      strokeDasharray={line.dashed ? "5 5" : undefined}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
            </svg>
            {lines.map((line) => {
              const last = line.points[line.points.length - 1];
              return line.dot && last ? (
                <span
                  key={line.name}
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full"
                  style={{ left: left(last.x), bottom: bottom(last.value), background: line.color, boxShadow: `0 0 0 2px ${surface}` }}
                />
              ) : null;
            })}
            {reading?.rows.map((row) => (
              <span
                key={row.name}
                className="pointer-events-none absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full"
                style={{ left: `${position}%`, bottom: bottom(row.value), background: row.color, boxShadow: `0 0 0 2px ${surface}` }}
              />
            ))}
          </div>
          {marks.map((mark, row) => {
            const side = mark.x / width < 0.5;
            return (
              <span
                key={mark.name}
                className={cn("pointer-events-none absolute bottom-0 border-l-[1.5px]", mark.dashed ? "border-dashed border-muted-foreground" : "border-foreground/45")}
                style={{ left: left(mark.x), top: row * ROW }}
                data-testid="trend-mark"
              >
                {/* Podkład w kolorze tła: linia sąsiedniego znacznika (termin dzień przed „dziś”) nie przecina podpisu. */}
                <span
                  className={cn("absolute top-0 rounded-sm px-0.5 text-[0.6875rem] leading-none whitespace-nowrap text-muted-foreground", side ? "left-0.5" : "right-0.5")}
                  style={{ lineHeight: `${ROW - 4}px`, background: surface }}
                >
                  {mark.name}
                </span>
              </span>
            );
          })}
          {active !== null && <span className="pointer-events-none absolute bottom-0 border-l border-foreground/60" style={{ left: `${position}%`, top: band }} />}
          {reading && (
            <div
              role="status"
              className={cn(
                "pointer-events-none absolute bottom-full z-10 mb-1.5 min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-md",
                position < 30 ? "left-0" : position > 70 ? "right-0" : "-translate-x-1/2",
              )}
              style={position < 30 || position > 70 ? undefined : { left: `${position}%` }}
            >
              <p className="mb-1 text-muted-foreground">{reading.title}</p>
              {reading.rows.map((row) => (
                <p key={row.name} className="flex items-center gap-2">
                  <Key color={row.color} line={row.dashed ? "dashed" : "solid"} />
                  <span className="font-semibold tabular-nums">{format(row.value)}</span>
                  <span className="text-muted-foreground">{row.name}</span>
                </p>
              ))}
              {reading.note && <p className="mt-1 text-muted-foreground">{reading.note}</p>}
            </div>
          )}
        </div>
        <div className="relative mt-1.5 h-4 text-[0.6875rem] text-muted-foreground" aria-hidden>
          {ticks.map((tick) => {
            const at = tick.x / width;
            return (
              <span key={tick.x} className={cn("absolute top-0 leading-none whitespace-nowrap", at > 0.9 ? "-translate-x-full" : at >= 0.1 && "-translate-x-1/2")} style={{ left: at > 0.9 ? "100%" : at < 0.1 ? 0 : left(tick.x) }}>
                {tick.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

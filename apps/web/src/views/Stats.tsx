import { type ReactNode, useMemo, useState } from "react";
import {
  type AiGroup,
  type DayStat,
  type Library,
  type ShelfKind,
  type ShelfView,
  aiStats,
  dailyWords,
  shiftDay,
  streaks,
  weekdayOf,
  writingDevices,
  writingStats,
} from "@skryba/core";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Crumb, Overlay, OverlayHeader } from "../components/Overlay.tsx";
import { BarList, type Column, ColumnChart, Heatmap, Legend, Panel, Tile, formatCount } from "../components/charts.tsx";
import { KINDS } from "../components/shelf.tsx";
import { today } from "../lib/actions.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { KIND_META, titleOf } from "../lib/meta.ts";
import { href } from "../lib/router.ts";

type Range = "7" | "30" | "90" | "365" | "all";
type Mode = "writing" | "claude";
type Breakdown = "shelf" | "work" | "day";

const RANGES: { id: Range; label: string; short?: string; long: string }[] = [
  { id: "7", label: "7 dni", short: "7 d", long: "w ostatnich 7 dniach" },
  { id: "30", label: "30 dni", short: "30 d", long: "w ostatnich 30 dniach" },
  { id: "90", label: "90 dni", short: "90 d", long: "w ostatnich 90 dniach" },
  { id: "365", label: "Rok", long: "w ostatnim roku" },
  { id: "all", label: "Całość", long: "od początku" },
];

const KIND_COLOR: Record<ShelfKind, string> = { book: "var(--chart-book)", journal: "var(--chart-journal)", collection: "var(--chart-collection)" };
/** Jedna barwa dla wykresów, które nie dzielą słów na rodzaje zbiorów. */
const SINGLE = "var(--chart-extra)";
const SOURCE_LABEL = { editor: "Pisane w edytorze", capture: "Z zapisków i dyktowania", import: "Z importu", ai: "Poprawki Claude" } as const;
const WEEKDAY_LONG = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"];
const WEEKDAY_SHORT = ["pon", "wt", "śr", "czw", "pt", "sob", "nd"];
const ALL = "__wszystko__";

const dayShort = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short" });
const dayFull = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const monthFull = new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric" });
const monthTick = new Intl.DateTimeFormat("pl-PL", { month: "short", year: "2-digit" });
const usd = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdFine = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const at = (day: string) => new Date(`${day}T12:00:00`);
const wordForm = (count: number) => pluralForm(count, "słowo", "słowa", "słów");
const wordsLabel = (count: number) => `${formatCount(count)} ${wordForm(count)}`;
const share = (part: number, whole: number) => {
  if (whole <= 0) return "—";
  const percent = Math.round((part / whole) * 100);
  return percent === 0 && part > 0 ? "<1%" : `${percent}%`;
};

interface Bucket<T> {
  key: string;
  label: string;
  tick: string;
  days: T[];
}

type Unit = "day" | "week" | "month" | "year";

const UNITS: Record<Unit, { name: string; each: string }> = {
  day: { name: "Dzień", each: "dzień po dniu" },
  week: { name: "Tydzień", each: "tydzień po tygodniu" },
  month: { name: "Miesiąc", each: "miesiąc po miesiącu" },
  year: { name: "Rok", each: "rok po roku" },
};

/** Dni zebrane w kolumny wykresu: dzień, tydzień (od poniedziałku), miesiąc albo — powyżej piętnastu lat — rok. */
export function buckets<T extends { day: string }>(days: T[]): { unit: Unit; list: Bucket<T>[] } {
  const unit: Unit = days.length <= 92 ? "day" : days.length <= 400 ? "week" : days.length <= 5490 ? "month" : "year";
  const map = new Map<string, Bucket<T>>();
  for (const day of days) {
    let key = day.day;
    if (unit === "week") key = shiftDay(day.day, -weekdayOf(day.day));
    if (unit === "month") key = `${day.day.slice(0, 7)}-01`;
    if (unit === "year") key = `${day.day.slice(0, 4)}-01-01`;
    let bucket = map.get(key);
    if (!bucket) {
      const date = at(key);
      const year = key.slice(0, 4);
      bucket = {
        key,
        label: unit === "day" ? dayFull.format(date) : unit === "week" ? `tydzień od ${dayShort.format(date)}` : unit === "month" ? monthFull.format(date) : year,
        tick: unit === "year" ? year : unit === "month" ? monthTick.format(date) : dayShort.format(date),
        days: [],
      };
      map.set(key, bucket);
    }
    bucket.days.push(day);
  }
  return { unit, list: [...map.values()] };
}

function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: NoInfer<T>) => void; options: { id: NoInfer<T>; label: string; short?: string }[]; label: string }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={value} onValueChange={(next) => next && onChange(next as T)} aria-label={label} className="shrink-0">
      {options.map((option) => (
        // Na wąskim telefonie zakres ma krótszy zapis, żeby oba przełączniki zmieściły się w jednym wierszu.
        <ToggleGroupItem key={option.id} value={option.id} aria-label={option.short ? option.label : undefined} className="px-2.5 whitespace-nowrap max-md:px-2">
          {option.short ? (
            <>
              <span className="max-[30rem]:hidden">{option.label}</span>
              <span className="min-[30rem]:hidden">{option.short}</span>
            </>
          ) : (
            option.label
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const crumbSelect = "h-8 max-w-56 gap-1 border-0 bg-transparent px-1.5 font-medium shadow-none hover:bg-accent dark:bg-transparent dark:hover:bg-accent";

export function StatsView({ library, shelves, onClose }: { library: Library; shelves: ShelfView[]; onClose(): void }) {
  const [range, setRange] = useState<Range>("30");
  const [mode, setMode] = useState<Mode>("writing");
  const [shelf, setShelf] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);

  const now = today();
  // „Całość” zaczyna się od pierwszego dnia pisania w całej bibliotece, bez względu na wybrany zbiór i urządzenie.
  const firstDay = useMemo(() => streaks(library, now).firstDay, [library, now]);
  const from = range === "all" ? (firstDay ?? now) : shiftDay(now, 1 - Number(range));
  // Zużycie Claude zaczyna się zwykle dużo później niż pisanie: „Całość” liczy je od pierwszego miesiąca z zapytaniem.
  const firstAiMonth = useMemo(() => Object.keys(library.aiLog).sort()[0], [library.aiLog]);
  const aiFrom = range === "all" ? (firstAiMonth ? `${firstAiMonth}-01` : now) : from;
  const devices = useMemo(() => writingDevices(library), [library]);
  const rangeLong = RANGES.find((r) => r.id === range)?.long ?? "";

  return (
    <Overlay title="Statystyki" onClose={onClose}>
      <OverlayHeader
        tools={
          <>
            <Segmented value={range} onChange={setRange} options={RANGES} label="Zakres" />
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { id: "writing", label: "Pisanie" },
                { id: "claude", label: "Claude" },
              ]}
              label="Co pokazać"
            />
          </>
        }
      >
        <span className="text-muted-foreground">Statystyki</span>
        {mode === "writing" && (
          <>
            <Crumb />
            <Select value={shelf ?? ALL} onValueChange={(value) => setShelf(value === ALL ? null : value)}>
              <SelectTrigger size="sm" className={crumbSelect} aria-label="Zbiór">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Wszystkie zbiory</SelectItem>
                {KINDS.map((kind) => {
                  const list = shelves.filter((s) => s.kind === kind);
                  return list.length === 0 ? null : (
                    <SelectGroup key={kind}>
                      <SelectSeparator />
                      <SelectLabel>{KIND_META[kind].plural}</SelectLabel>
                      {list.map((s) => (
                        <SelectItem key={s.name} value={s.name}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  );
                })}
              </SelectContent>
            </Select>
            {devices.length > 1 && (
              <>
                <Crumb />
                <Select value={device ?? ALL} onValueChange={(value) => setDevice(value === ALL ? null : value)}>
                  <SelectTrigger size="sm" className={crumbSelect} aria-label="Urządzenie">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Wszystkie urządzenia</SelectItem>
                    <SelectSeparator />
                    {devices.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )}
          </>
        )}
        {mode === "claude" && (
          <>
            <Crumb />
            <span className="px-1.5 font-medium">Pomoc Claude</span>
          </>
        )}
      </OverlayHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
          {mode === "writing" ? (
            <Writing library={library} from={from} to={now} shelf={shelf} device={device} rangeLong={rangeLong} />
          ) : (
            <Claude library={library} from={aiFrom} to={now} rangeLong={rangeLong} />
          )}
        </div>
      </div>
    </Overlay>
  );
}

function Writing({
  library,
  from,
  to,
  shelf,
  device,
  rangeLong,
}: {
  library: Library;
  from: string;
  to: string;
  shelf: string | null;
  device: string | null;
  rangeLong: string;
}) {
  const [breakdown, setBreakdown] = useState<Breakdown>("shelf");
  const stats = useMemo(() => writingStats(library, { from, to, shelf, device }), [library, from, to, shelf, device]);
  // Serie liczą się dla tego samego zbioru i urządzenia co reszta kafli.
  const run = useMemo(() => streaks(library, to, { shelf, device }), [library, to, shelf, device]);
  // Zakres dłuższy niż sto lat jest przycinany do ostatnich stu (np. gdy jeden tekst ma rok wpisany z błędem).
  const clipped = stats.days[0] !== undefined && stats.days[0].day > from;
  // Kalendarz ma własny, stały okres (rok do dziś), ale te same filtry zbioru i urządzenia.
  const year = useMemo(() => {
    if (!shelf && !device) return dailyWords(library);
    const map = new Map<string, number>();
    for (const day of writingStats(library, { from: shiftDay(to, -371), to, shelf, device }).days) if (day.words > 0) map.set(day.day, day.words);
    return map;
  }, [library, to, shelf, device]);

  const goal = library.prefs.dailyGoal;
  const { unit, list } = useMemo(() => buckets(stats.days), [stats.days]);
  const kinds = (["book", "journal", "collection"] as const).filter((kind) => stats.byKind[kind] > 0);
  const columns: Column[] = list.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    tick: bucket.tick,
    segments: (kinds.length > 0 ? kinds : (["book"] as const)).map((kind) => ({
      name: KIND_META[kind].plural,
      color: KIND_COLOR[kind],
      value: bucket.days.reduce((sum, day) => sum + day.byKind[kind], 0),
    })),
  }));
  const goalDays = goal ? stats.days.filter((day) => day.words >= goal).length : 0;
  const average = stats.activeDays > 0 ? Math.round(stats.total / stats.activeDays) : 0;
  const top = stats.shelves.slice(0, 5);
  const rest = stats.shelves.slice(5);
  const perUnit = UNITS[unit].each;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-5 rounded-xl border bg-card p-4 md:p-5">
          <div>
            <p className="text-5xl leading-none font-semibold tracking-tight" data-testid="stats-total">
              {formatCount(stats.total)}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {wordForm(stats.total)} {rangeLong} · {plural(stats.activeDays, "dzień pisania", "dni pisania", "dni pisania")}
            </p>
            {clipped && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="stats-clipped">
                Najstarszy tekst nosi datę {dayFull.format(at(from))}. Statystyki sięgają sto lat wstecz, więc starszych słów tu nie ma.
              </p>
            )}
          </div>
          {top.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {top.map((row) => (
                <li key={row.shelf} className="flex items-start gap-2.5 text-sm">
                  <span className="mt-1.5 size-2.5 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[row.kind] }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{row.shelf || "Bez zbioru"}</span>
                    <span className="text-xs text-muted-foreground">
                      {KIND_META[row.kind].label} · {share(row.words, stats.total)} słów · {plural(row.works, "tekst", "teksty", "tekstów")}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatCount(row.words)}</span>
                </li>
              ))}
              {rest.length > 0 && (
                <li className="flex items-center gap-2.5 text-sm text-muted-foreground">
                  <span className="size-2.5 shrink-0" aria-hidden />
                  <span className="flex-1">Pozostałe zbiory ({rest.length})</span>
                  <span className="tabular-nums">{formatCount(rest.reduce((sum, row) => sum + row.words, 0))}</span>
                </li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">W tym okresie nic nie powstało. Zmień zakres albo po prostu coś napisz.</p>
          )}
        </section>

        <Panel
          title={`Napisane słowa ${perUnit}`}
          hint="Przyrost netto: skreślenia z tego samego dnia pomniejszają wynik."
          tools={kinds.length > 1 ? <Legend items={kinds.map((kind) => ({ name: KIND_META[kind].plural, color: KIND_COLOR[kind] }))} /> : undefined}
        >
          <ColumnChart
            height={264}
            columns={columns}
            goal={goal && unit === "day" ? { value: goal, name: "cel" } : undefined}
            label={`Napisane słowa ${perUnit}, ${rangeLong}: razem ${formatCount(stats.total)}.`}
            unit={kinds.length > 1 ? "razem" : "słów"}
          />
        </Panel>
      </div>

      <section className="grid grid-cols-2 gap-x-4 gap-y-5 rounded-xl border bg-card p-4 sm:grid-cols-3 md:p-5 lg:grid-cols-6">
        <Tile label="Napisane słowa" value={formatCount(stats.total)} hint={`${plural(stats.created, "nowy tekst", "nowe teksty", "nowych tekstów")}`} />
        <Tile label="Dni pisania" value={`${stats.activeDays} z ${stats.days.length}`} hint={goal ? `cel osiągnięty: ${plural(goalDays, "raz", "razy", "razy")}` : undefined} />
        <Tile label="Średnio w dniu pisania" value={formatCount(average)} hint={goal ? `cel: ${formatCount(goal)} dziennie` : "bez dziennego celu"} />
        <Tile label="Najlepszy dzień" value={stats.best ? formatCount(stats.best.words) : "—"} hint={stats.best ? dayShort.format(at(stats.best.day)) : undefined} />
        <Tile label="Seria" value={plural(run.current, "dzień", "dni", "dni")} hint={run.today > 0 ? `dziś: ${wordsLabel(run.today)}` : "dziś jeszcze nic"} />
        <Tile label="Najdłuższa seria" value={plural(run.longest, "dzień", "dni", "dni")} hint={run.longestEnd ? `do ${dayShort.format(at(run.longestEnd))}` : undefined} />
      </section>

      <Panel title="Kalendarz pisania" hint="Ostatnie 12 miesięcy. Im mocniejszy odcień, tym więcej słów tego dnia.">
        <Heatmap values={year} end={to} describe={(value) => (value > 0 ? wordsLabel(value) : "Bez pisania")} />
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel title="Pora dnia" hint="Słowa pisane i dyktowane według godziny. Tekst z importu albo z kartki spod innej daty liczy się tu, gdy ma zapisaną godzinę pisania.">
          <ColumnChart
            height={140}
            columns={stats.hours.map((value, hour) => ({
              key: String(hour),
              label: `${hour}:00–${hour}:59`,
              tick: `${hour}:00`,
              segments: [{ name: "słów", value, color: SINGLE }],
            }))}
            label="Napisane słowa według godziny dnia."
            unit="słów"
          />
        </Panel>
        <Panel title="Dzień tygodnia" hint={`Napisane słowa ${rangeLong}.`}>
          <ColumnChart
            height={140}
            columns={stats.weekdays.map((value, index) => ({
              key: String(index),
              label: WEEKDAY_LONG[index] ?? "",
              tick: WEEKDAY_SHORT[index] ?? "",
              segments: [{ name: "słów", value, color: SINGLE }],
            }))}
            label="Napisane słowa według dnia tygodnia."
            unit="słów"
          />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel title="Skąd przyszły słowa">
          <BarList
            color={SINGLE}
            empty="Brak słów w tym okresie."
            rows={(Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[])
              .map((source) => ({ name: SOURCE_LABEL[source], value: stats.bySource[source] }))
              .filter((row) => row.value > 0)
              .sort((a, b) => b.value - a.value)}
          />
        </Panel>
        <Panel title="Na czym piszesz">
          <BarList
            color={SINGLE}
            empty="Brak słów w tym okresie."
            rows={stats.devices.map((row) => ({ name: row.device === "import" ? "Import" : row.device, value: row.words }))}
          />
        </Panel>
      </div>

      <Panel
        title="Zestawienie"
        tools={
          <Segmented
            value={breakdown}
            onChange={setBreakdown}
            options={[
              { id: "shelf", label: "Zbiór" },
              { id: "work", label: "Tekst" },
              { id: "day", label: UNITS[unit].name },
            ]}
            label="Podział zestawienia"
          />
        }
      >
        <div className="-mx-1 overflow-x-auto">
          {breakdown === "shelf" && (
            <Table
              head={["Zbiór", "Rodzaj", "Teksty", "Udział", "Słowa"]}
              rows={stats.shelves.map((row) => [row.shelf || "Bez zbioru", KIND_META[row.kind].label, String(row.works), share(row.words, stats.total), formatCount(row.words)])}
            />
          )}
          {breakdown === "work" && (
            <Table
              head={["Tekst", "Zbiór", "Dni", "Udział", "Słowa"]}
              rows={stats.works.slice(0, 25).map((row) => {
                const work = library.works[row.workId];
                return [
                  work && !work.trashed ? (
                    <a key="t" className="font-medium underline-offset-2 hover:underline" href={href({ name: "work", workId: row.workId })}>
                      {titleOf(work)}
                    </a>
                  ) : (
                    row.title || "Usunięty tekst"
                  ),
                  row.shelf,
                  String(row.days),
                  share(row.words, stats.total),
                  formatCount(row.words),
                ];
              })}
              note={stats.works.length > 25 ? `Pokazano 25 z ${stats.works.length} tekstów, od największego przyrostu.` : undefined}
            />
          )}
          {breakdown === "day" && (
            <Table
              numeric={1}
              head={[UNITS[unit].name, "Książki", "Dzienniki", "Teczki", "Słowa"]}
              rows={[...list]
                .reverse()
                .map((bucket) => ({ bucket, sum: (pick: (day: DayStat) => number) => bucket.days.reduce((total, day) => total + pick(day), 0) }))
                .filter(({ sum }) => sum((day) => day.words) > 0)
                .map(({ bucket, sum }) => [
                  bucket.label,
                  formatCount(sum((day) => day.byKind.book)),
                  formatCount(sum((day) => day.byKind.journal)),
                  formatCount(sum((day) => day.byKind.collection)),
                  formatCount(sum((day) => day.words)),
                ])}
            />
          )}
        </div>
      </Panel>
    </>
  );
}

/** Tabela zestawienia; kolumny od `numeric` w prawo to liczby wyrównane do prawej. */
function Table({ head, rows, note, numeric = 2 }: { head: string[]; rows: ReactNode[][]; note?: string; numeric?: number }) {
  if (rows.length === 0) return <p className="px-1 text-sm text-muted-foreground">Brak danych w tym okresie.</p>;
  return (
    <>
      <table className="w-full min-w-[28rem] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-8 px-1 py-2 font-medium">#</th>
            {head.map((name, index) => (
              <th key={name} className={`px-1 py-2 font-medium ${index >= numeric ? "text-right" : ""}`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: wiersze zestawienia nie zmieniają kolejności między rysowaniami
            <tr key={index} className="border-b border-border/60 last:border-0">
              <td className="px-1 py-2.5 text-muted-foreground tabular-nums">{index + 1}</td>
              {row.map((cell, column) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: stała liczba kolumn
                <td key={column} className={`px-1 py-2.5 ${column >= numeric ? "text-right tabular-nums" : ""} ${column === 0 ? "max-w-64 truncate font-medium" : ""} ${column === row.length - 1 ? "font-semibold" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {note && <p className="mt-2 px-1 text-xs text-muted-foreground">{note}</p>}
    </>
  );
}

function Claude({ library, from, to, rangeLong }: { library: Library; from: string; to: string; rangeLong: string }) {
  const [breakdown, setBreakdown] = useState<"kind" | "model" | "day">("kind");
  const stats = useMemo(() => aiStats(library, from, to), [library, from, to]);
  const { unit, list } = useMemo(() => buckets(stats.days), [stats.days]);
  const perUnit = UNITS[unit].each;
  const money = (value: number) => (value > 0 && value < 0.01 ? usdFine.format(value) : usd.format(value));
  const capital = (name: string) => name.charAt(0).toLocaleUpperCase("pl") + name.slice(1);
  const groupRows = (groups: AiGroup[], rename = (name: string) => name) =>
    groups.map((group) => [rename(group.name), String(group.calls), formatCount(group.inputTokens + group.outputTokens), share(group.costUsd, stats.costUsd), money(group.costUsd)]);

  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-5 rounded-xl border bg-card p-4 md:p-5">
          <div>
            <p className="text-5xl leading-none font-semibold tracking-tight">{money(stats.costUsd)}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {rangeLong} · {plural(stats.calls, "zapytanie", "zapytania", "zapytań")}
            </p>
          </div>
          {stats.kinds.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {stats.kinds.map((kind) => (
                <li key={kind.name} className="flex items-start gap-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium first-letter:uppercase">{kind.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {plural(kind.calls, "zapytanie", "zapytania", "zapytań")} · {share(kind.costUsd, stats.costUsd)} kosztu
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{money(kind.costUsd)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">W tym okresie Claude nie był używany.</p>
          )}
        </section>
        <Panel title={`Koszt w dolarach ${perUnit}`} hint="Szacunek z liczby tokenów według cennika; dokładny rachunek pokazuje konsola Anthropic.">
          <ColumnChart
            height={264}
            columns={list.map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              tick: bucket.tick,
              segments: [{ name: "koszt", color: SINGLE, value: bucket.days.reduce((sum, day) => sum + day.costUsd, 0) }],
            }))}
            format={money}
            axisFormat={(value, digits) => value.toLocaleString("pl-PL", { minimumFractionDigits: Math.max(2, digits), maximumFractionDigits: Math.max(2, digits) })}
            label={`Koszt pomocy Claude ${perUnit}, ${rangeLong}: razem ${money(stats.costUsd)}.`}
            unit="koszt"
          />
        </Panel>
      </div>

      <section className="grid grid-cols-2 gap-x-4 gap-y-5 rounded-xl border bg-card p-4 sm:grid-cols-4 md:p-5">
        <Tile label="Koszt" value={money(stats.costUsd)} />
        <Tile label="Zapytania" value={formatCount(stats.calls)} hint={stats.calls > 0 ? `średnio ${money(stats.costUsd / stats.calls)}` : undefined} />
        <Tile label="Tokeny wejściowe" value={formatCount(stats.inputTokens)} hint="Twój tekst i polecenia" />
        <Tile label="Tokeny wyjściowe" value={formatCount(stats.outputTokens)} hint="odpowiedzi Claude" />
      </section>

      <Panel
        title="Zestawienie"
        tools={
          <Segmented
            value={breakdown}
            onChange={setBreakdown}
            options={[
              { id: "kind", label: "Rodzaj pomocy" },
              { id: "model", label: "Model" },
              { id: "day", label: UNITS[unit].name },
            ]}
            label="Podział zestawienia"
          />
        }
      >
        <div className="-mx-1 overflow-x-auto">
          {breakdown === "kind" && <Table numeric={1} head={["Rodzaj pomocy", "Zapytania", "Tokeny", "Udział", "Koszt"]} rows={groupRows(stats.kinds, capital)} />}
          {breakdown === "model" && <Table numeric={1} head={["Model", "Zapytania", "Tokeny", "Udział", "Koszt"]} rows={groupRows(stats.models)} />}
          {breakdown === "day" && (
            <Table
              numeric={1}
              head={[UNITS[unit].name, "Zapytania", "Koszt"]}
              rows={[...list]
                .reverse()
                .map((bucket) => ({ bucket, calls: bucket.days.reduce((sum, day) => sum + day.calls, 0), cost: bucket.days.reduce((sum, day) => sum + day.costUsd, 0) }))
                .filter((row) => row.calls > 0)
                .map((row) => [row.bucket.label, String(row.calls), money(row.cost)])}
            />
          )}
        </div>
      </Panel>
    </>
  );
}

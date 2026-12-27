import { ArrowLeft, Download } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  type AiGroup,
  type DayStat,
  type Library,
  type PeriodGoal,
  type ShelfKind,
  type ShelfStat,
  type ShelfView,
  type WritingStats,
  aiBudget,
  aiStats,
  aiUsageCsv,
  aiUsageRows,
  dailyWords,
  shiftDay,
  streaks,
  weekdayOf,
  wordsPerHour,
  writingCsv,
  writingDevices,
  writingGoals,
  writingStats,
  writingTimeSince,
  writingYears,
  yearSummary,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { Crumb, Overlay, OverlayHeader } from "../components/Overlay.tsx";
import { BudgetMeter } from "../components/budget.tsx";
import { BarList, type Column, ColumnChart, Heatmap, Legend, Panel, Tile, formatCount } from "../components/charts.tsx";
import { GoalMeter, wordsCount } from "../components/goals.tsx";
import { KINDS } from "../components/shelf.tsx";
import { today } from "../lib/actions.ts";
import { saveFile } from "../lib/download.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { KIND_META, titleOf } from "../lib/meta.ts";
import { href, replaceRoute } from "../lib/router.ts";
import { duration, durationLong } from "../lib/writingtime.ts";
import { sync } from "../sync.ts";
import { fileName } from "./Compile.tsx";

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
/** Druga seria na wykresie kosztu: prośby przez subskrypcję w cenach API. Kolor z tej samej, sprawdzonej palety. */
const PLAN = "var(--chart-collection)";
const SOURCE_LABEL = { editor: "Pisane w edytorze", capture: "Z zapisków i dyktowania", import: "Z importu", ai: "Poprawki AI" } as const;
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

export function StatsView({ library, shelves, year = null, onClose }: { library: Library; shelves: ShelfView[]; /** Rok z adresu: podsumowanie roku zamiast zwykłego widoku. */ year?: number | null; onClose(): void }) {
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
  const years = useMemo(() => writingYears(library), [library]);

  if (year !== null) {
    // Rok z adresu może nie mieć pisania (zakładka sprzed lat, wpisany ręcznie): lista i tak go pokazuje.
    const options = years.includes(year) ? years : [...years, year].sort((a, b) => b - a);
    return (
      <Overlay title={`Podsumowanie roku ${year}`} onClose={onClose}>
        <OverlayHeader>
          <Button asChild variant="ghost" size="sm" className="-ml-1.5">
            <a href={href({ name: "stats" })}>
              <ArrowLeft /> Statystyki
            </a>
          </Button>
          <Crumb />
          {/* Zmiana roku zastępuje adres: „wstecz” wraca do statystyk, a nie przez wszystkie oglądane lata. */}
          <Select value={String(year)} onValueChange={(value) => replaceRoute({ name: "stats", year: Number(value) })}>
            <SelectTrigger size="sm" className={crumbSelect} aria-label="Rok">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  Rok {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </OverlayHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
            <Year library={library} year={year} years={years} today={now} />
          </div>
        </div>
      </Overlay>
    );
  }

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
                { id: "claude", label: "AI" },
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
            <span className="px-1.5 font-medium">Pomoc AI</span>
          </>
        )}
      </OverlayHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
          {mode === "writing" ? (
            <Writing library={library} from={from} to={now} shelf={shelf} device={device} rangeLong={rangeLong} years={years} />
          ) : (
            <Claude library={library} from={aiFrom} to={now} rangeLong={rangeLong} />
          )}
        </div>
      </div>
    </Overlay>
  );
}

const dayMonth = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long" });
const dayYear = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric" });
const monthLong = new Intl.DateTimeFormat("pl-PL", { month: "long" });

/** „30 dni, od 25 listopada 2026 do 24 grudnia 2026”: dni, które trafią do pliku. */
function spanOf(from: string, to: string, count: number): string {
  const days = plural(count, "dzień", "dni", "dni");
  return from === to ? `${days}, ${dayYear.format(at(from))}` : `${days}, od ${dayYear.format(at(from))} do ${dayYear.format(at(to))}`;
}

const CSV_FORMAT = "Plik CSV pod polskie ustawienia arkusza: średniki między komórkami, przecinek w ułamkach.";

/** Zapisuje tabelę na urządzeniu autora jako plik CSV i mówi, jak się nazywa. */
function saveCsv(name: string, text: string, what: string): void {
  saveFile(name, new Blob([text], { type: "text/csv;charset=utf-8" }));
  sync().notify(`${what} w pliku ${name}.`);
}

/** Plik dla arkusza kalkulacyjnego: jedno zdanie o tym, co w nim będzie, i przycisk, który go zapisuje. */
function CsvExport({ hint, scope, empty, onSave, id }: { hint: string; /** Zakres i filtry, które trafią do pliku. */ scope: string; /** Powód, dla którego nie ma czego zapisać. */ empty: string | null; onSave(): void; id: string }) {
  return (
    <Panel title="Plik dla arkusza" hint={`${hint} ${CSV_FORMAT}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid={id}>
        <Button variant="outline" size="sm" disabled={empty !== null} onClick={onSave}>
          <Download /> Pobierz plik CSV
        </Button>
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">{empty ?? scope}</p>
      </div>
    </Panel>
  );
}

/** „23–29 marca” albo, na przełomie miesięcy, „30 marca – 5 kwietnia”. */
function weekSpan(from: string, to: string): string {
  return from.slice(0, 7) === to.slice(0, 7) ? `${at(from).getDate()}–${dayMonth.format(at(to))}` : `${dayMonth.format(at(from))} – ${dayMonth.format(at(to))}`;
}

/**
 * Cele autora na dziś, ten tydzień i ten miesiąc. Liczą całą bibliotekę i wszystkie urządzenia: cel jest
 * jeden, więc filtr widoku go nie dzieli, a panel mówi o tym, gdy filtr jest włączony.
 */
function Goals({ library, day, filtered }: { library: Library; day: string; filtered: boolean }) {
  const goals = useMemo(() => writingGoals(library, day), [library, day]);
  const count = [goals.day, goals.week, goals.month].filter(Boolean).length;
  if (count === 0) return null;
  // Autor z dniami wolnymi planuje według dni pisania, więc tyle ich podaje „jeszcze…”, a nie dni kalendarza.
  const rests = (library.prefs.freeDays?.length ?? 0) > 0;
  const left = (goal: PeriodGoal, period: string) => {
    if (goal.remaining === 0) return "";
    const days = !rests
      ? goal.daysLeft === 1
        ? "dziś ostatni dzień"
        : `jeszcze ${plural(goal.daysLeft, "dzień", "dni", "dni")}`
      : goal.writingDaysLeft === 0
        ? `do końca ${period} tylko ${pluralForm(goal.daysLeft, "dzień wolny", "dni wolne", "dni wolne")}`
        : goal.daysLeft === 1
          ? "dziś ostatni dzień"
          : `jeszcze ${plural(goal.writingDaysLeft, "dzień pisania", "dni pisania", "dni pisania")}`;
    return ` · do celu ${wordsCount(goal.remaining)}, ${days}`;
  };
  return (
    <Panel title="Cele" hint={filtered ? "Cele liczą wszystkie zbiory i urządzenia, bez względu na wybrany filtr." : undefined}>
      <div className={cn("grid grid-cols-1 gap-x-8 gap-y-4", count === 2 && "md:grid-cols-2", count === 3 && "md:grid-cols-3")} data-testid="stats-goals">
        {goals.day &&
          (goals.freeToday ? (
            <div className="flex min-w-0 flex-col gap-0.5" data-testid="free-day">
              <p className="text-xs font-medium">Dziś dzień wolny</p>
              <p className="text-xs text-muted-foreground">Cel dzienny ({wordsCount(goals.day.goal)}) dziś nie obowiązuje. To, co dziś napiszesz, liczy się do serii, tygodnia i miesiąca.</p>
            </div>
          ) : (
            <GoalMeter id="day" label="Dziś" name="Cel dzienny" goal={goals.day} detail={goals.day.remaining === 0 ? undefined : `Do celu ${wordsCount(goals.day.remaining)}`} />
          ))}
        {goals.week && <GoalMeter id="week" label="Ten tydzień" name="Cel tygodniowy" goal={goals.week} detail={`${weekSpan(goals.week.from, goals.week.to)}${left(goals.week, "tygodnia")}`} />}
        {goals.month && <GoalMeter id="month" label="Ten miesiąc" name="Cel miesięczny" goal={goals.month} detail={`${monthLong.format(at(goals.month.from))}${left(goals.month, "miesiąca")}`} />}
      </div>
    </Panel>
  );
}

function Writing({
  library,
  from,
  to,
  shelf,
  device,
  rangeLong,
  years,
}: {
  library: Library;
  from: string;
  to: string;
  shelf: string | null;
  device: string | null;
  rangeLong: string;
  /** Lata z pisaniem, od najnowszego: każdy ma własne podsumowanie. */
  years: number[];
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
  const perUnit = UNITS[unit].each;
  // Plik niesie te same dni co widok, także po przycięciu zakresu do stu lat.
  const firstDay = stats.days[0]?.day ?? from;
  const lastDay = stats.days.at(-1)?.day ?? to;
  const scopeNote = shelf && device ? `Tylko zbiór „${shelf}” i urządzenie „${device}”.` : shelf ? `Tylko zbiór „${shelf}”.` : device ? `Tylko urządzenie „${device}”.` : "Wszystkie zbiory i urządzenia.";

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
          {stats.shelves.length > 0 ? (
            <TopShelves shelves={stats.shelves} total={stats.total} />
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
        <Tile
          label="Dni pisania"
          // Dzień wolny bez pisania nie jest dniem, w którym autor miał pisać, więc nie wchodzi do „z ilu”.
          value={`${stats.activeDays} z ${stats.days.length - stats.freeDays}`}
          hint={[goal ? `cel osiągnięty: ${plural(goalDays, "raz", "razy", "razy")}` : "", stats.freeDays > 0 ? `bez ${plural(stats.freeDays, "dnia wolnego", "dni wolnych", "dni wolnych")}` : ""].filter(Boolean).join(", ") || undefined}
        />
        <Tile label="Średnio w dniu pisania" value={formatCount(average)} hint={goal ? `cel: ${formatCount(goal)} dziennie` : "bez dziennego celu"} />
        <Tile label="Najlepszy dzień" value={stats.best ? formatCount(stats.best.words) : "—"} hint={stats.best ? dayShort.format(at(stats.best.day)) : undefined} />
        <Tile label="Seria" value={plural(run.current, "dzień", "dni", "dni")} hint={run.today > 0 ? `dziś: ${wordsLabel(run.today)}` : "dziś jeszcze nic"} />
        <Tile label="Najdłuższa seria" value={plural(run.longest, "dzień", "dni", "dni")} hint={run.longestEnd ? `do ${dayShort.format(at(run.longestEnd))}` : undefined} />
      </section>

      <Goals library={library} day={to} filtered={Boolean(shelf || device)} />

      <WritingTime library={library} stats={stats} from={stats.days[0]?.day ?? from} rangeLong={rangeLong} />

      <Panel title="Kalendarz pisania" hint="Ostatnie 12 miesięcy. Im mocniejszy odcień, tym więcej słów tego dnia.">
        <Heatmap values={year} end={to} describe={(value) => (value > 0 ? wordsLabel(value) : "Bez pisania")} />
      </Panel>

      {years.length > 0 && (
        <Panel title="Podsumowanie roku" hint="Cały rok na jednej stronie: słowa, dni pisania, najlepszy dzień i miesiąc, zbiory. Liczy wszystkie zbiory i urządzenia.">
          <nav className="flex flex-wrap gap-2" aria-label="Podsumowania lat" data-testid="stats-years">
            {years.map((option) => (
              <Button key={option} asChild variant="outline" size="sm" className="tabular-nums">
                <a href={href({ name: "stats", year: option })} aria-label={`Podsumowanie roku ${option}`}>
                  {option}
                </a>
              </Button>
            ))}
          </nav>
        </Panel>
      )}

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
              // Kolumna czasu jest tylko wtedy, gdy w tym okresie coś zmierzono; kreska znaczy „bez pomiaru”, nie „zero”.
              head={[UNITS[unit].name, "Książki", "Dzienniki", "Teczki", ...(stats.seconds > 0 ? ["Czas pisania"] : []), "Słowa"]}
              rows={[...list]
                .reverse()
                .map((bucket) => ({ bucket, sum: (pick: (day: DayStat) => number) => bucket.days.reduce((total, day) => total + pick(day), 0) }))
                // Dzień, w którym tekst nie urósł, ale autor nad nim siedział, też należy do zestawienia.
                .filter(({ sum }) => sum((day) => day.words) > 0 || sum((day) => day.seconds) > 0)
                .map(({ bucket, sum }) => [
                  bucket.label,
                  formatCount(sum((day) => day.byKind.book)),
                  formatCount(sum((day) => day.byKind.journal)),
                  formatCount(sum((day) => day.byKind.collection)),
                  ...(stats.seconds > 0 ? [sum((day) => day.seconds) > 0 ? duration(sum((day) => day.seconds)) : "—"] : []),
                  formatCount(sum((day) => day.words)),
                ])}
            />
          )}
        </div>
      </Panel>

      <CsvExport
        id="csv-writing"
        hint="Dzień po dniu: słowa razem i według źródła, liczba zapisów i czas pisania w minutach tam, gdzie był mierzony."
        scope={`Zakres pliku: ${spanOf(firstDay, lastDay, stats.days.length)}. ${scopeNote}`}
        empty={stats.days.some((day) => day.saves > 0 || day.seconds > 0) ? null : "W tym okresie nic nie powstało, więc plik miałby same zera."}
        onSave={() =>
          saveCsv(
            `skryba-pisanie${shelf ? `-${fileName(shelf, "zbior")}` : ""}${device ? `-${fileName(device, "urzadzenie")}` : ""}-${firstDay}_${lastDay}.csv`,
            writingCsv(library, { from, to, shelf, device }),
            `Pisanie dzień po dniu (${plural(stats.days.length, "dzień", "dni", "dni")})`,
          )
        }
      />
    </>
  );
}

/** Zbiory od największej liczby słów: pięć pierwszych z nazwy, reszta jednym wierszem. */
function TopShelves({ shelves, total }: { shelves: ShelfStat[]; total: number }) {
  const top = shelves.slice(0, 5);
  const rest = shelves.slice(5);
  return (
    <ul className="flex flex-col gap-3">
      {top.map((row) => (
        <li key={row.shelf} className="flex items-start gap-2.5 text-sm">
          <span className="mt-1.5 size-2.5 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[row.kind] }} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{row.shelf || "Bez zbioru"}</span>
            <span className="text-xs text-muted-foreground">
              {KIND_META[row.kind].label} · {share(row.words, total)} słów · {plural(row.works, "tekst", "teksty", "tekstów")}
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
  );
}

const monthTickOnly = new Intl.DateTimeFormat("pl-PL", { month: "short" });

/** Podsumowanie jednego roku: liczby całej biblioteki, bez filtrów zbioru i urządzenia. */
function Year({ library, year, years, today: now }: { library: Library; year: number; years: number[]; today: string }) {
  const summary = useMemo(() => yearSummary(library, year, now), [library, year, now]);
  const since = useMemo(() => writingTimeSince(library), [library]);
  const others = years.filter((other) => other !== year);

  if (summary.words === 0) {
    return (
      <section className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-5" data-testid="year-empty">
        <div>
          <h2 className="font-serif text-3xl leading-tight font-semibold">Rok {year}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{summary.days === 0 ? "Ten rok jeszcze się nie zaczął." : summary.ongoing ? "W tym roku nic jeszcze nie powstało." : "W tym roku nic nie powstało."}</p>
        </div>
        {others.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">Lata, w których coś powstało:</p>
            <nav className="flex flex-wrap gap-2" aria-label="Podsumowania lat">
              {others.map((option) => (
                <Button key={option} asChild variant="outline" size="sm" className="tabular-nums">
                  <a href={href({ name: "stats", year: option })} aria-label={`Podsumowanie roku ${option}`}>
                    {option}
                  </a>
                </Button>
              ))}
            </nav>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">W bibliotece nie ma jeszcze żadnego pisania.</p>
        )}
      </section>
    );
  }

  const kinds = (["book", "journal", "collection"] as const).filter((kind) => summary.months.some((month) => month.byKind[kind] > 0));
  const average = Math.round(summary.words / summary.activeDays);
  const tempo = wordsPerHour(summary.timedWords, summary.seconds);
  const monthName = (month: number) => monthLong.format(new Date(year, month, 15));

  return (
    <>
      <section className="rounded-xl border bg-card p-4 md:p-5" data-testid="year-summary">
        <h2 className="font-serif text-3xl leading-tight font-semibold">Rok {year}</h2>
        {summary.ongoing && <p className="mt-2 text-sm text-muted-foreground">Rok jeszcze trwa: liczby sięgają dzisiaj, {dayMonth.format(at(summary.to))}.</p>}
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          <Tile label="Napisane słowa" value={formatCount(summary.words)} hint={`średnio ${formatCount(average)} w dniu pisania`} />
          <Tile label="Dni pisania" value={String(summary.activeDays)} hint={`z ${plural(summary.days, "dnia", "dni", "dni")}${summary.ongoing ? " do dziś" : " roku"}`} />
          <Tile label="Najdłuższa seria" value={plural(summary.streak.days, "dzień", "dni", "dni")} hint={summary.streak.end ? `do ${dayMonth.format(at(summary.streak.end))}` : undefined} />
          <Tile label="Najlepszy dzień" value={summary.bestDay ? formatCount(summary.bestDay.words) : "—"} hint={summary.bestDay ? dayMonth.format(at(summary.bestDay.day)) : undefined} />
          <Tile label="Najlepszy miesiąc" value={summary.bestMonth ? monthName(summary.bestMonth.month) : "—"} hint={summary.bestMonth ? wordsLabel(summary.bestMonth.words) : undefined} />
          <Tile
            label="Dzień tygodnia"
            value={summary.topWeekday ? (WEEKDAY_LONG[summary.topWeekday.weekday] ?? "—") : "—"}
            hint={summary.topWeekday ? `najwięcej słów: ${formatCount(summary.topWeekday.words)}` : undefined}
          />
          <Tile
            label="Godzina"
            value={summary.topHour ? `${summary.topHour.hour}:00–${summary.topHour.hour}:59` : "—"}
            hint={summary.topHour ? `najwięcej słów: ${formatCount(summary.topHour.words)}` : "teksty bez zapisanej godziny"}
          />
          <Tile label="Nowe teksty" value={formatCount(summary.created)} />
          <Tile label="Złapane zapiski" value={formatCount(summary.captures)} />
          {summary.seconds > 0 && (
            <Tile
              label="Czas pisania"
              value={duration(summary.seconds)}
              hint={[since && since > summary.from ? `mierzony od ${dayMonth.format(at(since))}` : "", tempo === null ? "" : `${formatCount(tempo)} ${wordForm(tempo)} na godzinę`].filter(Boolean).join(", ") || undefined}
            />
          )}
        </div>
      </section>

      <Panel
        title="Miesiąc po miesiącu"
        hint="Napisane słowa w każdym miesiącu roku."
        tools={kinds.length > 1 ? <Legend items={kinds.map((kind) => ({ name: KIND_META[kind].plural, color: KIND_COLOR[kind] }))} /> : undefined}
      >
        <ColumnChart
          height={220}
          columns={summary.months.map((month) => ({
            key: String(month.month),
            label: `${monthName(month.month)} ${year}`,
            tick: monthTickOnly.format(new Date(year, month.month, 15)).replace(".", ""),
            segments: (kinds.length > 0 ? kinds : (["book"] as const)).map((kind) => ({ name: KIND_META[kind].plural, color: KIND_COLOR[kind], value: month.byKind[kind] })),
          }))}
          label={`Napisane słowa miesiąc po miesiącu w roku ${year}: razem ${formatCount(summary.words)}.`}
          unit={kinds.length > 1 ? "razem" : "słów"}
        />
      </Panel>

      <Panel title="Zbiory z największą liczbą słów">
        <TopShelves shelves={summary.shelves} total={summary.words} />
      </Panel>
    </>
  );
}

const sinceDay = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric" });
const minutesAxis = (value: number, digits: number) => value.toLocaleString("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * Czas pisania i tempo. Pokazuje tylko to, co naprawdę zmierzono: historia sprzed pomiaru nie ma czasu,
 * więc zamiast zer panel mówi, od którego dnia czas się liczy, a wykres zaczyna się od tego dnia.
 */
function WritingTime({ library, stats, from, rangeLong }: { library: Library; stats: WritingStats; from: string; rangeLong: string }) {
  const since = useMemo(() => writingTimeSince(library), [library]);
  const measured = useMemo(() => (since ? stats.days.filter((day) => day.day >= since) : []), [stats.days, since]);
  const { unit, list } = useMemo(() => buckets(measured), [measured]);

  if (!since) {
    return (
      <Panel title="Czas pisania">
        <p className="text-sm text-muted-foreground" data-testid="time-none">
          Czas pisania pojawi się tutaj, gdy coś napiszesz w edytorze. Dawniejsze pisanie zostaje bez czasu: nie był wtedy mierzony.
        </p>
      </Panel>
    );
  }

  const sums = list.map((bucket) => bucket.days.reduce((total, day) => total + day.seconds, 0));
  // Długie okresy zbierają godziny; krótkie czyta się w minutach.
  const inHours = Math.max(0, ...sums) > 3 * 3600;
  const tempo = wordsPerHour(stats.timedWords, stats.seconds);
  const each = UNITS[unit].each;

  return (
    <Panel
      title="Czas pisania"
      hint={`Liczy się czas, w którym piszesz w edytorze; przerwa dłuższa niż minuta do niego nie wchodzi. Mierzony od ${sinceDay.format(at(since))}${from < since ? ": wcześniejsze dni nie mają pomiaru" : ""}.`}
    >
      {stats.seconds > 0 ? (
        <div className="flex flex-col gap-5" data-testid="stats-time">
          <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
            <Tile label="Czas pisania" value={duration(stats.seconds)} hint={`w ${plural(stats.timedDays, "dniu", "dniach", "dniach")}`} />
            <Tile label="Średnio dziennie" value={duration(stats.seconds / stats.timedDays)} hint="w dniach z pomiarem" />
            <Tile
              label="Tempo"
              value={tempo === null ? "—" : formatCount(tempo)}
              hint={tempo === null ? "za mało pomiaru" : `${wordForm(tempo)} na godzinę pisania`}
            />
          </div>
          <div className="flex flex-col gap-2">
            {/* Podpis mówi, w czym jest oś: krótkie okresy czyta się w minutach, długie w godzinach. */}
            <p className="text-xs text-muted-foreground">
              {inHours ? "Godziny" : "Minuty"} pisania {each}
            </p>
            <ColumnChart
              height={140}
              columns={list.map((bucket, index) => ({
                key: bucket.key,
                label: bucket.label,
                tick: bucket.tick,
                segments: [{ name: "pisania", value: (sums[index] ?? 0) / (inHours ? 3600 : 60), color: SINGLE }],
              }))}
              format={(value) => duration(Math.round(value * (inHours ? 3600 : 60)))}
              axisFormat={minutesAxis}
              label={`Czas pisania ${each}, ${rangeLong}: razem ${durationLong(stats.seconds)}.`}
            />
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="time-empty">
          W tym okresie nie ma zmierzonego czasu pisania.
        </p>
      )}
    </Panel>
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
  // Próg dotyczy miesiąca kalendarzowego, bez względu na zakres wybrany dla zestawienia poniżej.
  const budget = useMemo(() => aiBudget(library, to), [library, to]);
  const usageRows = useMemo(() => aiUsageRows(library, from, to).length, [library, from, to]);
  const { unit, list } = useMemo(() => buckets(stats.days), [stats.days]);
  const perUnit = UNITS[unit].each;
  const money = (value: number) => (value > 0 && value < 0.01 ? usdFine.format(value) : usd.format(value));
  const capital = (name: string) => name.charAt(0).toLocaleUpperCase("pl") + name.slice(1);
  // Prośby przez subskrypcję nie kosztują od tokenu: ich równowartość według cennika API stoi obok kosztu,
  // nigdy w nim, i tylko wtedy, gdy w zakresie coś tą drogą poszło.
  const plan = stats.worthUsd > 0;
  const groupRows = (groups: AiGroup[], rename = (name: string) => name) =>
    groups.map((group) => [rename(group.name), String(group.calls), formatCount(group.inputTokens + group.outputTokens), ...(plan ? [money(group.worthUsd)] : []), share(group.costUsd, stats.costUsd), money(group.costUsd)]);
  // Koszt zostaje ostatnią, wyróżnioną kolumną: to on jest rachunkiem.
  const groupHead = (first: string) => [first, "Zapytania", "Tokeny", ...(plan ? ["Subskrypcja"] : []), "Udział", "Koszt"];

  return (
    <>
      {budget && (
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-4 md:p-5" data-testid="stats-budget">
          <BudgetMeter status={budget} label={`Próg wydatków · ${monthLong.format(at(to))}`} />
          <p className="text-xs text-muted-foreground">
            Próg liczy cały miesiąc kalendarzowy, bez względu na zakres wybrany powyżej.{" "}
            <a className="font-medium text-foreground underline underline-offset-2" href={href({ name: "settings", section: "claude" })}>
              Zmień próg
            </a>
          </p>
        </section>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-5 rounded-xl border bg-card p-4 md:p-5">
          <div>
            <p className="text-5xl leading-none font-semibold tracking-tight">{money(stats.costUsd)}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {rangeLong} · {plural(stats.calls, "zapytanie", "zapytania", "zapytań")}
            </p>
            {plan && (
              <p className="mt-2 text-sm text-muted-foreground" data-testid="stats-plan-worth">
                Przez subskrypcję poszło tyle, ile kluczem API kosztowałoby <span className="font-semibold text-foreground tabular-nums">{money(stats.worthUsd)}</span>. Rachunku za to nie ma: to miara zużycia planu.
              </p>
            )}
          </div>
          {stats.kinds.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {stats.kinds.map((kind) => (
                <li key={kind.name} className="flex items-start gap-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium first-letter:uppercase">{kind.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {plural(kind.calls, "zapytanie", "zapytania", "zapytań")} · {share(kind.costUsd, stats.costUsd)} kosztu
                      {kind.worthUsd > 0 && ` · subskrypcja ${money(kind.worthUsd)}`}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{money(kind.costUsd)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">W tym okresie pomoc AI nie była używana.</p>
          )}
        </section>
        <Panel
          title={`Koszt w dolarach ${perUnit}`}
          hint={`Szacunek z liczby tokenów według cennika; dokładny rachunek pokazuje konsola dostawcy (Anthropic albo OpenAI).${plan ? " Druga seria to prośby przez subskrypcję w cenach API: tyle by kosztowały, ale nikt nie wystawi za nie rachunku." : ""}`}
          tools={
            plan ? (
              <Legend
                items={[
                  { name: "koszt", color: SINGLE },
                  { name: "subskrypcja według cennika API", color: PLAN },
                ]}
              />
            ) : undefined
          }
        >
          <ColumnChart
            height={264}
            columns={list.map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              tick: bucket.tick,
              segments: [
                { name: "koszt", color: SINGLE, value: bucket.days.reduce((sum, day) => sum + day.costUsd, 0) },
                ...(plan ? [{ name: "subskrypcja według cennika API", color: PLAN, value: bucket.days.reduce((sum, day) => sum + day.worthUsd, 0) }] : []),
              ],
            }))}
            format={money}
            axisFormat={(value, digits) => value.toLocaleString("pl-PL", { minimumFractionDigits: Math.max(2, digits), maximumFractionDigits: Math.max(2, digits) })}
            label={`Koszt pomocy AI ${perUnit}, ${rangeLong}: razem ${money(stats.costUsd)}.${plan ? ` Prośby przez subskrypcję w cenach API: ${money(stats.worthUsd)}.` : ""}`}
            unit={plan ? "według cennika API" : "koszt"}
          />
        </Panel>
      </div>

      <section className="grid grid-cols-2 gap-x-4 gap-y-5 rounded-xl border bg-card p-4 sm:grid-cols-4 md:p-5">
        <Tile label="Koszt" value={money(stats.costUsd)} hint={plan ? `subskrypcja w cenach API: ${money(stats.worthUsd)}` : undefined} />
        <Tile label="Zapytania" value={formatCount(stats.calls)} hint={stats.calls > 0 ? `średnio ${money(stats.costUsd / stats.calls)}` : undefined} />
        <Tile label="Tokeny wejściowe" value={formatCount(stats.inputTokens)} hint="Twój tekst i polecenia" />
        <Tile label="Tokeny wyjściowe" value={formatCount(stats.outputTokens)} hint="odpowiedzi modeli" />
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
          {breakdown === "kind" && <Table numeric={1} head={groupHead("Rodzaj pomocy")} rows={groupRows(stats.kinds, capital)} />}
          {breakdown === "model" && <Table numeric={1} head={groupHead("Model")} rows={groupRows(stats.models)} />}
          {breakdown === "day" && (
            <Table
              numeric={1}
              head={[UNITS[unit].name, "Zapytania", ...(plan ? ["Subskrypcja"] : []), "Koszt"]}
              rows={[...list]
                .reverse()
                .map((bucket) => ({
                  bucket,
                  calls: bucket.days.reduce((sum, day) => sum + day.calls, 0),
                  cost: bucket.days.reduce((sum, day) => sum + day.costUsd, 0),
                  worth: bucket.days.reduce((sum, day) => sum + day.worthUsd, 0),
                }))
                .filter((row) => row.calls > 0)
                .map((row) => [row.bucket.label, String(row.calls), ...(plan ? [money(row.worth)] : []), money(row.cost)])}
            />
          )}
        </div>
      </Panel>

      <CsvExport
        id="csv-claude"
        hint="Dzień po dniu, osobno dla każdego rodzaju pomocy i modelu: zapytania, tokeny, koszt w dolarach i osobno prośby przez subskrypcję w cenach API."
        scope={`Zakres pliku: ${spanOf(from, to, stats.days.length)}. Dni bez zapytań nie mają wierszy.`}
        empty={usageRows > 0 ? null : "W tym okresie pomoc AI nie była używana, więc plik byłby pusty."}
        onSave={() => saveCsv(`skryba-ai-${from}_${to}.csv`, aiUsageCsv(library, from, to), `Zużycie AI (${plural(usageRows, "wiersz", "wiersze", "wierszy")})`)}
      />
    </>
  );
}

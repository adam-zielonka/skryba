import { CalendarDays, ChevronLeft, ChevronRight, FileDown, List } from "lucide-react";
import { useMemo, useState } from "react";
import { type JournalReview, type ShelfView, type Work, excerpt, journalPeriods, journalReview, stepPeriod, wordsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Page, PageHeader, SectionTitle } from "../components/bits.tsx";
import { type Column, ColumnChart, Panel, Tile, formatCount } from "../components/charts.tsx";
import { today } from "../lib/actions.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { formatMonth, formatWeekday, monthName, tintOf } from "../lib/meta.ts";
import { type JournalScope, type Route, go, href, replaceRoute } from "../lib/router.ts";
import { CompileDialog } from "./Compile.tsx";
import { tagQuery } from "./Search.tsx";

/** Wykresy przeglądu mają po jednej serii: kolor dzienników z palety wykresów, sprawdzonej w obu motywach. */
const SERIES = "var(--chart-journal)";
/** Tyle miejsc i etykiet pokazuje przegląd; o reszcie mówi dopisek pod listą. */
const TOP = 8;

const monthShort = new Intl.DateTimeFormat("pl-PL", { month: "short" });
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const entriesLabel = (count: number) => plural(Math.round(count), "wpis", "wpisy", "wpisów");
/** Oś wykresu, który liczy wpisy: same całe liczby. */
const wholeAxis = (value: number) => (Number.isInteger(value) ? formatCount(value) : "");

/** Nazwa okresu do nagłówka i odnośników: „grudzień 2026” albo „rok 2026”. */
export function periodName(period: string): string {
  return period.length === 4 ? `rok ${period}` : formatMonth(period);
}

/** Lista z paskami jak w statystykach, ale z samą liczbą: procent sumy myliłby przy liście uciętej do kilku pozycji. */
function RankList({ rows, empty, rest }: { rows: { key: string; name: string; value: number; href?: string; title?: string; tint?: string }[]; empty: string; rest?: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const peak = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="flex flex-col gap-2.5">
      <ul className="grid grid-cols-[minmax(0,max-content)_minmax(2rem,1fr)_auto] gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,max-content)_minmax(3rem,1fr)_auto]">
        {rows.map((row) => (
          <li key={row.key} className="col-span-full grid min-h-8 grid-cols-subgrid items-center text-sm pointer-coarse:min-h-10">
            {row.href ? (
              <a href={row.href} title={row.title ?? row.name} className="flex min-h-8 min-w-0 items-center rounded-sm underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-10">
                <span className="truncate">{row.name}</span>
              </a>
            ) : (
              <span className="truncate" title={row.name}>
                {row.name}
              </span>
            )}
            <span className="h-2 rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full" style={{ width: `${(row.value / peak) * 100}%`, minWidth: 4, background: row.tint ?? SERIES }} />
            </span>
            <span className="text-right tabular-nums">{formatCount(row.value)}</span>
          </li>
        ))}
      </ul>
      {rest && <p className="text-xs text-muted-foreground">{rest}</p>}
    </div>
  );
}

/** Wpisy jednego dnia: data z lewej, przy każdym wpisie tytuł (gdy jest) i początek treści. */
function DayRow({ date, works, journalOf, tintFor }: { date: string; works: Work[]; journalOf: ((work: Work) => string) | null; tintFor(work: Work): string }) {
  return (
    <li className="flex items-stretch gap-3 px-3 py-2">
      <span className="flex w-10 shrink-0 flex-col items-center pt-1.5">
        <span className="font-serif text-xl leading-none font-semibold tabular-nums">{Number(date.slice(8))}</span>
        <span className="mt-1 text-[0.6875rem] text-muted-foreground uppercase">{formatWeekday(date)}</span>
      </span>
      <ul className="flex min-w-0 flex-1 flex-col">
        {works.map((work) => {
          const first = excerpt(work.text, 140);
          const facts = [journalOf?.(work), work.time, work.place].filter(Boolean).join(" · ");
          return (
            <li key={work.id}>
              <a href={href({ name: "work", workId: work.id })} className="flex items-stretch gap-2.5 rounded-md py-1.5 pr-2 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="w-0.5 shrink-0 rounded-full" style={{ background: tintFor(work) }} aria-hidden />
                <span className="min-w-0 flex-1">
                  {work.title && <span className="block font-serif leading-snug font-semibold [overflow-wrap:anywhere]">{work.title}</span>}
                  <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{first || "Pusty wpis."}</span>
                  {facts && <span className="block text-xs text-ink-3 [overflow-wrap:anywhere]">{facts}</span>}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

function Days({ review, journalOf, tintFor, to }: { review: JournalReview; journalOf: ((work: Work) => string) | null; tintFor(work: Work): string; to(scope: JournalScope): Route }) {
  const list = (days: JournalReview["byDay"]) => (
    <ol className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
      {days.map((day) => (
        <DayRow key={day.date} date={day.date} works={day.works} journalOf={journalOf} tintFor={tintFor} />
      ))}
    </ol>
  );
  if (!review.months) return list(review.byDay);
  // Rok: dni pod nagłówkami miesięcy, każdy z wejściem do własnego przeglądu.
  return (
    <div className="flex flex-col gap-4">
      {review.months
        .filter((month) => month.entries > 0)
        .map((month) => (
          <section key={month.month} className="flex flex-col gap-1.5">
            <header className="flex items-center gap-2">
              <h3 className="text-sm font-semibold first-letter:uppercase">{monthName(Number(month.month.slice(5)) - 1)}</h3>
              <span className="text-xs text-muted-foreground">{entriesLabel(month.entries)}</span>
              <Button asChild variant="ghost" size="sm" className="ml-auto text-primary">
                <a href={href(to({ review: month.month }))} aria-label={`Przegląd miesiąca: ${formatMonth(month.month)}`}>
                  Przegląd
                </a>
              </Button>
            </header>
            {list(review.byDay.filter((day) => day.date.startsWith(month.month)))}
          </section>
        ))}
    </div>
  );
}

/** Dwanaście miesięcy roku obok siebie: wpisy i słowa, a pod wykresami te same liczby z wejściem do miesiąca. */
function Months({ review, to }: { review: JournalReview; to(scope: JournalScope): Route }) {
  const months = review.months ?? [];
  const columns = (pick: (month: (typeof months)[number]) => number, name: string): Column[] =>
    months.map((month) => {
      const date = new Date(Number(month.month.slice(0, 4)), Number(month.month.slice(5)) - 1, 15);
      return { key: month.month, label: capitalized(formatMonth(month.month)), tick: monthShort.format(date).replace(".", ""), segments: [{ name, value: pick(month), color: SERIES }] };
    });
  return (
    <Panel title="Miesiące" hint="Wpisy i słowa wpisów w każdym miesiącu roku. Nazwa miesiąca prowadzi do jego przeglądu.">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">Wpisy</h4>
          <ColumnChart height={140} columns={columns((month) => month.entries, "wpisy")} label={`Wpisy w kolejnych miesiącach roku ${review.period}: razem ${entriesLabel(review.entries.length)}.`} format={entriesLabel} axisFormat={wholeAxis} unit="" />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">Słowa</h4>
          <ColumnChart height={140} columns={columns((month) => month.words, "słów")} label={`Słowa wpisów w kolejnych miesiącach roku ${review.period}: razem ${formatCount(review.words)}.`} unit="słów" />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 text-left font-medium">
                Miesiąc
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Wpisy
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Dni
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                Słowa
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((month) => {
              const name = capitalized(monthName(Number(month.month.slice(5)) - 1));
              return (
                <tr key={month.month} className="border-b last:border-0">
                  <th scope="row" className="pr-3 text-left font-normal">
                    {month.entries > 0 ? (
                      <a href={href(to({ review: month.month }))} className="flex min-h-8 items-center font-medium text-primary underline-offset-2 hover:underline pointer-coarse:min-h-10" aria-label={`Przegląd miesiąca: ${formatMonth(month.month)}`}>
                        {name}
                      </a>
                    ) : (
                      <span className="flex min-h-8 items-center text-muted-foreground pointer-coarse:min-h-10">{name}</span>
                    )}
                  </th>
                  <td className="px-2 text-right tabular-nums">{month.entries > 0 ? formatCount(month.entries) : "—"}</td>
                  <td className="px-2 text-right tabular-nums">{month.days > 0 ? formatCount(month.days) : "—"}</td>
                  <td className="pl-2 text-right tabular-nums">{month.entries > 0 ? formatCount(month.words) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/**
 * Przegląd miesiąca albo roku dziennika: liczby o wpisach z tego okresu i same wpisy dzień po dniu. Stoi pod
 * własnym adresem, więc „wstecz” z otwartego wpisu wraca do przeglądu. „Poprzedni” i „następny” przechodzą
 * tylko po okresach, w których są wpisy, i zastępują adres zamiast dokładać kroki: „wstecz” prowadzi wtedy
 * prosto do listy wpisów, a nie przez wszystkie obejrzane miesiące.
 */
export function JournalReviewView({ journals, current, works, period, to }: { journals: ShelfView[]; current: ShelfView | null; works: Work[]; period: string; to(scope?: JournalScope): Route }) {
  const [compiling, setCompiling] = useState(false);
  const now = today();
  const review = useMemo(() => journalReview(works, period, now), [works, period, now]);
  const periods = useMemo(() => journalPeriods(works), [works]);
  const yearly = period.length === 4;
  const steps = yearly ? periods.years : periods.months;
  const previous = stepPeriod(steps, period, -1);
  const next = stepPeriod(steps, period, 1);
  const mixed = current === null && journals.length > 1;
  const tints = useMemo(() => new Map(journals.map((journal) => [journal.name, tintOf(journal)])), [journals]);
  // Z roku do miesiąca: ostatni miesiąc tego roku, w którym są wpisy; z miesiąca do jego roku.
  const month = yearly ? ([...periods.months].reverse().find((other) => other.startsWith(period)) ?? null) : period;
  const year = period.slice(0, 4);
  const unit = yearly ? "rok" : "miesiąc";
  const title = yearly ? `Rok ${period}` : capitalized(formatMonth(period));
  const running = review.elapsedDays > 0 && review.elapsedDays < review.totalDays;
  const timed = review.entries.length - review.untimed;
  const longest = review.longest;
  // Wpisy kilku dzienników składają się do jednego pliku pod wspólnym tytułem, każdy z nazwą swojego dziennika.
  const shelf = useMemo<ShelfView>(() => current ?? { name: "Dzienniki", kind: "journal", meta: undefined, works, words: works.reduce((sum, work) => sum + wordsOf(work), 0), updatedAt: "" }, [current, works]);

  const switcher = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={!previous} onClick={() => previous && replaceRoute(to({ review: previous }))} aria-label={previous ? `Poprzedni ${unit} z wpisami: ${periodName(previous)}` : `Nie ma wcześniejszego okresu z wpisami`} className="max-sm:size-10 max-sm:px-0">
        <ChevronLeft data-icon="inline-start" className="max-sm:m-0" />
        <span className="max-sm:hidden first-letter:uppercase">{previous ? periodName(previous) : "Wcześniej"}</span>
      </Button>
      <ToggleGroup
        type="single"
        variant="outline"
        value={yearly ? "year" : "month"}
        aria-label="Okres przeglądu"
        onValueChange={(value) => {
          if (value === "year" && !yearly) go(to({ review: year }));
          if (value === "month" && yearly && month) go(to({ review: month }));
        }}
      >
        <ToggleGroupItem value="month" disabled={yearly && !month}>
          Miesiąc
        </ToggleGroupItem>
        <ToggleGroupItem value="year">Rok</ToggleGroupItem>
      </ToggleGroup>
      <Button variant="outline" disabled={!next} onClick={() => next && replaceRoute(to({ review: next }))} aria-label={next ? `Następny ${unit} z wpisami: ${periodName(next)}` : `Nie ma późniejszego okresu z wpisami`} className="max-sm:size-10 max-sm:px-0">
        <span className="max-sm:hidden first-letter:uppercase">{next ? periodName(next) : "Później"}</span>
        <ChevronRight data-icon="inline-end" className="max-sm:m-0" />
      </Button>
      {/* Na telefonie do listy wraca strzałka w nagłówku; tu przycisk tylko łamałby wiersz. */}
      <Button asChild variant="ghost" className="ml-auto max-md:hidden">
        <a href={href(to())}>
          <List data-icon="inline-start" /> Lista wpisów
        </a>
      </Button>
    </div>
  );

  const header = (
    <PageHeader
      back={to()}
      kicker={
        current ? (
          <>
            <span className="size-2.5 rounded-full" style={{ background: tintOf(current) }} aria-hidden /> Przegląd · {current.name}
          </>
        ) : (
          <>
            <CalendarDays className="size-3.5" aria-hidden /> Przegląd · {plural(journals.length, "dziennik", "dzienniki", "dzienników")}
          </>
        )
      }
      title={title}
      actions={
        review.entries.length > 0 && (
          <Button variant="outline" onClick={() => setCompiling(true)} aria-label="Złóż ten okres do pliku" className="max-sm:size-10 max-sm:px-0">
            <FileDown data-icon="inline-start" className="max-sm:m-0" /> <span className="max-sm:hidden">Złóż do pliku</span>
          </Button>
        )
      }
    >
      {switcher}
    </PageHeader>
  );

  if (review.entries.length === 0) {
    return (
      <Page>
        {header}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDays />
            </EmptyMedia>
            <EmptyTitle>W tym okresie nie ma wpisów</EmptyTitle>
            <EmptyDescription>Przegląd liczy wpisy według ich daty. {steps.length > 0 ? "Strzałki powyżej prowadzą do najbliższego okresu, w którym coś jest." : "Ten dziennik nie ma jeszcze żadnego wpisu z datą."}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline">
              <a href={href(to())}>Lista wpisów</a>
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    );
  }

  return (
    <Page>
      {header}

      <section className="grid grid-cols-2 gap-x-4 gap-y-5 rounded-xl border bg-card p-4 md:p-5 lg:grid-cols-4" aria-label="Okres w liczbach">
        <Tile label="Wpisy" value={formatCount(review.entries.length)} hint={mixed ? `z ${plural(review.journals.length, "dziennika", "dzienników", "dzienników")}` : undefined} />
        <Tile label="Dni z wpisem" value={`${review.days} z ${review.totalDays}`} hint={running ? `${unit} trwa · do dziś ${review.daysSoFar} z ${review.elapsedDays}` : undefined} />
        <Tile label="Słowa" value={formatCount(review.words)} hint={`średnio ${formatCount(review.words / review.entries.length)} na wpis`} />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs text-muted-foreground">Najdłuższy wpis</p>
          {longest ? (
            <>
              <p className="text-xl font-semibold">
                {formatCount(wordsOf(longest))} <span className="text-sm font-normal text-muted-foreground">{pluralForm(wordsOf(longest), "słowo", "słowa", "słów")}</span>
              </p>
              <a href={href({ name: "work", workId: longest.id })} className="text-xs font-medium text-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline">
                {longest.title || capitalized(formatLong(longest.date))}
              </a>
            </>
          ) : (
            <p className="text-xl font-semibold">—</p>
          )}
        </div>
      </section>

      {yearly && <Months review={review} to={to} />}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel title="Godziny pisania" hint={review.untimed > 0 ? `Według godziny zapisanej przy wpisie. Bez godziny: ${entriesLabel(review.untimed)}.` : "Według godziny zapisanej przy wpisie."}>
          {timed > 0 ? (
            <ColumnChart
              height={140}
              columns={review.hours.map((value, hour) => ({ key: String(hour), label: `${hour}:00–${hour}:59`, tick: `${hour}:00`, segments: [{ name: "wpisy", value, color: SERIES }] }))}
              label={`Wpisy według godziny pisania: ${entriesLabel(timed)} z godziną.`}
              format={entriesLabel}
              axisFormat={wholeAxis}
              unit=""
            />
          ) : (
            <p className="text-sm text-muted-foreground">Żaden wpis z tego okresu nie ma godziny. Wpisujesz ją w „Szczegółach tekstu”.</p>
          )}
        </Panel>
        <Panel title="Miejsca">
          <RankList
            empty="Żaden wpis z tego okresu nie ma miejsca."
            rows={review.places.slice(0, TOP).map((item) => ({ key: item.key, name: item.place, value: item.count, href: href(to({ place: item.place })), title: `Wszystkie wpisy z miejsca: ${item.place}` }))}
            rest={review.places.length > TOP ? `i ${plural(review.places.length - TOP, "inne miejsce", "inne miejsca", "innych miejsc")}` : undefined}
          />
        </Panel>
        <Panel title="Etykiety">
          <RankList
            empty="Żaden wpis z tego okresu nie ma etykiety."
            rows={review.tags.slice(0, TOP).map((item) => ({ key: item.tag, name: item.tag, value: item.count, href: href({ name: "search", query: tagQuery(item.tag) }), title: `Szukaj tekstów z etykietą: ${item.tag}` }))}
            rest={review.tags.length > TOP ? `i ${plural(review.tags.length - TOP, "inna etykieta", "inne etykiety", "innych etykiet")}` : undefined}
          />
        </Panel>
        {mixed && (
          <Panel title="Dzienniki">
            <RankList empty="" rows={review.journals.map((item) => ({ key: item.shelf, name: item.shelf, value: item.entries, tint: tints.get(item.shelf) }))} />
          </Panel>
        )}
      </div>

      <section className="flex flex-col gap-3">
        <SectionTitle>Wpisy dzień po dniu</SectionTitle>
        <Days review={review} journalOf={mixed ? (work) => work.shelf : null} tintFor={(work) => tints.get(work.shelf) ?? "var(--border)"} to={to} />
      </section>

      {compiling && <CompileDialog target={{ kind: "journal", shelf, period: { from: review.from, to: review.to, group: yearly ? "month" : "none" }, mixed }} onClose={() => setCompiling(false)} />}
    </Page>
  );
}

const longDate = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long" });
/** „3 grudnia” dla wpisu bez tytułu. */
function formatLong(date: string | null): string {
  return date ? longDate.format(new Date(`${date}T12:00:00`)) : "bez tytułu";
}

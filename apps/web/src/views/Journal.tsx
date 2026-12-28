import { CalendarDays, CalendarRange, Check, ChevronLeft, ChevronRight, Dices, ListChecks, MapPin, Plus, Rows3, Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { type ShelfView, type Work, byEntryTime, excerpt, onThisDay, placeCounts, placeKey, randomEntry, wordsOf, worksAt } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useNarrow } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import { WorkThumb } from "../components/TextImage.tsx";
import { Page, PageHeader, SectionTitle } from "../components/bits.tsx";
import { FilterNote, type Selection, SelectionBar, useSelection } from "../components/shelf.tsx";
import { today } from "../lib/actions.ts";
import { plural } from "../lib/history.ts";
import { formatFullDate, formatMonth, formatNumber, formatWeekday, monthName, tintOf, titleOf } from "../lib/meta.ts";
import { type JournalScope, type Route, go, href } from "../lib/router.ts";
import { filterWorks } from "../lib/search.ts";
import { useVisitState } from "../lib/visit.ts";
import { useShell } from "../shell/context.ts";
import { PlaceChip, PlacesDialog } from "./JournalPlaces.tsx";
import { JournalReviewView } from "./JournalReview.tsx";
import { QuestionCards } from "./JournalQuestion.tsx";
import { NewEntry } from "./NewEntry.tsx";
import { ShelfActions } from "./ShelfActions.tsx";

type View = "timeline" | "calendar";

const VIEW_KEY = "skryba.journal.view";
/** Ostatnio wylosowany wpis: zostaje na urządzeniu, żeby następne losowanie go pominęło. */
const RANDOM_KEY = "skryba.journal.random";

function lastDrawn(): string | null {
  try {
    return localStorage.getItem(RANDOM_KEY);
  } catch {
    return null;
  }
}
const WEEKDAYS = ["pon", "wt", "śr", "czw", "pt", "sob", "nd"];

/** Od najnowszego wpisu; wpisy bez daty na końcu. */
function byDate(a: Work, b: Work): number {
  if (a.date === null || b.date === null) return a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : a.date === null ? 1 : -1;
  return byEntryTime(b, a);
}

function EntryRow({ work, tint, journal, selection }: { work: Work; tint: string; journal: string | null; selection: Selection }) {
  const body = (
    <>
      <span className="flex w-10 shrink-0 flex-col items-center pt-0.5">
        {work.date ? (
          <>
            <span className="font-serif text-xl leading-none font-semibold tabular-nums">{Number(work.date.slice(8))}</span>
            <span className="mt-1 text-[0.6875rem] text-muted-foreground uppercase">{formatWeekday(work.date)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </span>
      <span className="w-0.5 shrink-0 self-stretch rounded-full" style={{ background: tint }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-serif text-[1.0625rem] leading-snug font-semibold">{titleOf(work)}</span>
        <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{excerpt(work.text, 190) || "Pusty wpis."}</span>
        <span className="mt-0.5 block text-xs text-ink-3">
          {[journal, work.time, work.place, `${formatNumber(wordsOf(work))} sł.`].filter(Boolean).join(" · ")}
        </span>
      </span>
      <WorkThumb work={work} className="mt-0.5 self-start" />
    </>
  );
  const shared = "flex w-full items-stretch gap-3 px-3 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset";
  if (selection.active) {
    const checked = selection.has(work.id);
    return (
      // biome-ignore lint/a11y/useSemanticElements: cały wiersz jest polem wyboru
      <button type="button" role="checkbox" aria-checked={checked} onClick={() => selection.toggle(work.id)} className={cn(shared, checked && "bg-primary-soft/50 hover:bg-primary-soft/70")}>
        <span className="flex items-center">
          <span className={cn("grid size-4 place-items-center rounded-[4px] border border-input", checked && "border-primary bg-primary text-primary-foreground")} aria-hidden>
            {checked && <Check className="size-3" />}
          </span>
        </span>
        {body}
      </button>
    );
  }
  return (
    <a href={href({ name: "work", workId: work.id })} className={shared}>
      {body}
    </a>
  );
}

/** `review` daje adres przeglądu miesiąca; `null`, gdy lista jest zawężona i miesiąc na niej nie jest cały. */
function Timeline({ entries, tintFor, showJournal, selection, review }: { entries: Work[]; tintFor(work: Work): string; showJournal: boolean; selection: Selection; review: ((period: string) => string) | null }) {
  const months = useMemo(() => {
    const groups: { key: string; works: Work[] }[] = [];
    for (const work of entries) {
      const key = work.date?.slice(0, 7) ?? "";
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.works.push(work);
      else groups.push({ key, works: [work] });
    }
    return groups;
  }, [entries]);
  const years = useMemo(() => [...new Set(months.map((m) => m.key.slice(0, 4)).filter(Boolean))], [months]);

  return (
    <div className="flex flex-col gap-5">
      {years.length > 1 && (
        // Na telefonie lata idą jednym wierszem do krawędzi ekranu i przewijają się w bok, więc lista wpisów nie schodzi
        // niżej z każdym rokiem dziennika. Wygaszenie przy prawej krawędzi mówi, że są następne; odstęp tej samej
        // szerokości (`pr-10`) sprawia, że ostatni rok po przewinięciu do końca stoi już poza nim.
        <nav
          className="flex items-center gap-1 max-sm:-mx-4 max-sm:-my-3 max-sm:overflow-x-auto max-sm:py-1 max-sm:pr-10 max-sm:pl-4 max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)] max-sm:[scrollbar-width:none] sm:flex-wrap"
          aria-label="Skocz do roku"
        >
          <span className="mr-1 shrink-0 text-xs text-muted-foreground">Skocz do roku</span>
          {years.map((year) => (
            <Button key={year} variant="ghost" size="sm" className="tabular-nums max-sm:px-2" onClick={() => document.getElementById(`rok-${year}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              {year}
            </Button>
          ))}
        </nav>
      )}
      {months.map((month, index) => {
        const year = month.key.slice(0, 4);
        const firstOfYear = year !== "" && months[index - 1]?.key.slice(0, 4) !== year;
        const ids = month.works.map((w) => w.id);
        return (
          <section key={month.key || "bez-daty"} id={firstOfYear ? `rok-${year}` : undefined} className="scroll-mt-4">
            <header className="sticky top-0 z-[5] -mx-1 flex items-center gap-2 bg-background/95 px-1 py-1.5 backdrop-blur">
              {selection.active && <Checkbox checked={ids.every((id) => selection.has(id))} onCheckedChange={() => selection.toggleMany(ids)} aria-label={`Zaznacz cały miesiąc: ${month.key ? formatMonth(month.key) : "bez daty"}`} />}
              <h2 className="text-sm font-semibold first-letter:uppercase">{month.key ? formatMonth(month.key) : "Bez daty"}</h2>
              <span className="text-xs text-muted-foreground">{plural(month.works.length, "wpis", "wpisy", "wpisów")}</span>
              {month.key && review && !selection.active && (
                <Button asChild variant="ghost" size="sm" className="ml-auto text-primary">
                  <a href={review(month.key)} aria-label={`Przegląd miesiąca: ${formatMonth(month.key)}`}>
                    Przegląd
                  </a>
                </Button>
              )}
            </header>
            <div className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
              {month.works.map((work) => (
                <EntryRow key={work.id} work={work} tint={tintFor(work)} journal={showJournal ? work.shelf : null} selection={selection} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

function shiftMonth(month: string, delta: number): string {
  const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function Calendar({ entries, tintFor, showJournal, journals, current, review }: { entries: Work[]; tintFor(work: Work): string; showJournal: boolean; journals: ShelfView[]; current: ShelfView | null; review: ((period: string) => string) | null }) {
  const now = today();
  const dated = useMemo(() => entries.filter((w) => w.date !== null), [entries]);
  // Miesiąc i dzień wracają razem z widokiem: wpis otwarty z kalendarza prowadzi „wstecz” do tego samego dnia.
  const [month, setMonth] = useVisitState("kalendarz.miesiac", () => dated[0]?.date?.slice(0, 7) ?? now.slice(0, 7));
  const [day, setDay] = useVisitState<string | null>("kalendarz.dzien", () => dated[0]?.date ?? null);
  const byDay = useMemo(() => {
    const map = new Map<string, Work[]>();
    for (const work of dated) {
      const list = map.get(work.date as string);
      if (list) list.push(work);
      else map.set(work.date as string, [work]);
    }
    return map;
  }, [dated]);
  const years = useMemo(() => {
    const set = new Set(dated.map((w) => (w.date as string).slice(0, 4)));
    set.add(now.slice(0, 4));
    set.add(month.slice(0, 4));
    return [...set].sort().reverse();
  }, [dated, now, month]);

  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  const lead = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];
  const chosen = day ? (byDay.get(day) ?? []) : [];
  // Przegląd jest tylko dla okresów, w których są wpisy.
  const reviewMonth = review && dated.some((w) => (w.date as string).startsWith(month)) ? review(month) : null;
  const reviewYear = review && dated.some((w) => (w.date as string).startsWith(month.slice(0, 4))) ? review(month.slice(0, 4)) : null;
  const show = (next: string) => {
    setMonth(next);
    setDay(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border bg-card p-3 sm:p-4">
        {/* Wiersz bywa wąski (telefon: niewiele ponad 300 px), więc nazwa miesiąca nie ma stałej szerokości: bierze
            to, co zostaje, na szerszym ekranie najwyżej tyle, żeby strzałki nie skakały przy zmianie miesiąca.
            Gdy i tego za mało, „Dziś” schodzi do drugiego wiersza, zamiast wystawać z karty. */}
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => show(shiftMonth(month, -1))} aria-label="Poprzedni miesiąc">
            <ChevronLeft />
          </Button>
          <h2 className="min-w-22 flex-1 text-center text-sm font-semibold first-letter:uppercase sm:max-w-32" aria-live="polite">
            {monthName(monthIndex)}
          </h2>
          <Button variant="ghost" size="icon-sm" onClick={() => show(shiftMonth(month, 1))} aria-label="Następny miesiąc">
            <ChevronRight />
          </Button>
          <Select value={String(year)} onValueChange={(value) => show(`${value}-${month.slice(5, 7)}`)}>
            <SelectTrigger size="sm" className="tabular-nums sm:ml-1 sm:w-24" aria-label="Rok">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((y) => (
                <SelectItem key={y} value={y}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setMonth(now.slice(0, 7));
              setDay(now);
            }}
          >
            Dziś
          </Button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((name) => (
            <span key={name} className="pb-1 text-[0.6875rem] font-medium text-muted-foreground uppercase">
              {name}
            </span>
          ))}
          {cells.map((date, index) => {
            // biome-ignore lint/suspicious/noArrayIndexKey: puste pola przed pierwszym dniem miesiąca
            if (!date) return <span key={`pad-${index}`} />;
            const works = byDay.get(date) ?? [];
            const tints = [...new Set(works.map(tintFor))].slice(0, 3);
            return (
              <button
                key={date}
                type="button"
                aria-pressed={day === date}
                aria-label={`${formatFullDate(date)}${works.length > 0 ? `, ${plural(works.length, "wpis", "wpisy", "wpisów")}` : ""}`}
                onClick={() => setDay(date)}
                className={cn(
                  "flex aspect-square max-h-14 w-full flex-col items-center justify-center gap-1 rounded-lg text-sm tabular-nums transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-primary-soft aria-pressed:font-semibold aria-pressed:text-primary",
                  works.length > 0 ? "font-medium" : "text-muted-foreground",
                  date === now && "ring-1 ring-primary/60",
                )}
              >
                {Number(date.slice(8))}
                <span className="flex h-1.5 gap-0.5" aria-hidden>
                  {tints.map((tint) => (
                    <span key={tint} className="size-1.5 rounded-full" style={{ background: tint }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        {(reviewMonth || reviewYear) && (
          <p className="mt-3 flex flex-wrap items-center gap-1 border-t pt-2 text-xs text-muted-foreground">
            <span className="mr-1">Przegląd:</span>
            {reviewMonth && (
              <Button asChild variant="ghost" size="sm" className="text-primary">
                <a href={reviewMonth} aria-label={`Przegląd miesiąca: ${formatMonth(month)}`}>
                  {formatMonth(month)}
                </a>
              </Button>
            )}
            {reviewYear && (
              <Button asChild variant="ghost" size="sm" className="text-primary">
                <a href={reviewYear} aria-label={`Przegląd roku ${year}`}>
                  rok {year}
                </a>
              </Button>
            )}
          </p>
        )}
      </div>

      {day && (
        <section className="flex flex-col gap-2">
          <SectionTitle action={journals.length > 0 && <NewEntry journals={journals} current={current} date={day} variant="outline" label="Wpis z tą datą" />}>
            <span className="first-letter:uppercase">{formatFullDate(day)}</span>
          </SectionTitle>
          {chosen.length > 0 ? (
            <div className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
              {chosen.map((work) => (
                <a key={work.id} href={href({ name: "work", workId: work.id })} className="flex items-stretch gap-3 px-3 py-3 transition-colors hover:bg-accent/50">
                  <span className="w-0.5 shrink-0 rounded-full" style={{ background: tintFor(work) }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-serif text-[1.0625rem] font-semibold">{titleOf(work)}</span>
                    <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{excerpt(work.text, 190) || "Pusty wpis."}</span>
                    {showJournal && <span className="mt-0.5 block text-xs text-ink-3">{work.shelf}</span>}
                  </span>
                  <WorkThumb work={work} className="mt-0.5 self-start" />
                </a>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">Tego dnia nie ma wpisu.</p>
          )}
        </section>
      )}
    </div>
  );
}

/** Adres widoku dziennika: wspólny dla wszystkich dzienników albo jednego z nich. */
export type JournalRoute = Extract<Route, { name: "journal" | "shelf" }>;

/**
 * Jeden dziennik albo — gdy `current` jest puste — wpisy ze wszystkich dzienników. `route` to adres, pod którym
 * widok stoi: niesie miejsce, do którego lista jest zawężona, i z niego powstają odnośniki do tego samego widoku.
 */
export function JournalView({ shelves, current, route }: { shelves: ShelfView[]; current: ShelfView | null; route: JournalRoute }) {
  const shell = useShell();
  const narrow = useNarrow();
  const selection = useSelection();
  const journals = useMemo(() => shelves.filter((s) => s.kind === "journal"), [shelves]);
  // Filtr należy do wizyty: po powrocie z wpisu lista jest zawężona tak samo i stoi w tym samym miejscu.
  const [query, setQuery] = useVisitState("filtr", "");
  const [placesOpen, setPlacesOpen] = useState(false);
  const here = (scope: JournalScope = {}): Route => (route.name === "shelf" ? { name: "shelf", shelf: route.shelf, ...scope } : { name: "journal", ...scope });
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "calendar" ? "calendar" : "timeline"));
  const setView = (next: View) => {
    setViewState(next);
    localStorage.setItem(VIEW_KEY, next);
  };

  const tints = useMemo(() => new Map(journals.map((j) => [j.name, tintOf(j)])), [journals]);
  const tintFor = (work: Work) => tints.get(work.shelf) ?? "var(--border)";
  const all = useMemo(() => (current ? current.works : journals.flatMap((j) => j.works)), [current, journals]);
  // Filtr to ta sama wyszukiwarka co w oknie szukania (odmiana, początek pisanego słowa, #etykieta, data:),
  // zawężona do widocznych dzienników. Kolejność zostaje dziennikowa: liczy się tylko to, czy wpis pasuje.
  const names = useMemo(() => (current ? [current.name] : journals.map((j) => j.name)), [current, journals]);
  const deferred = useDeferredValue(query);
  // biome-ignore lint/correctness/useExhaustiveDependencies: wpisy są zależnością, bo filtr ma nadążać za zmianami tekstów
  const filter = useMemo(() => filterWorks(deferred, names), [deferred, names, all]);
  const q = filter !== null;
  // Miejsce z adresu zawęża listę przed filtrem: filtr szuka wtedy już tylko wśród wpisów z tego miejsca.
  const places = useMemo(() => placeCounts(all), [all]);
  const place = route.place ?? null;
  const placed = useMemo(() => (place ? worksAt(all, place) : all), [all, place]);
  // Nazwa tak, jak autor pisze ją najczęściej; adres może nieść inną pisownię albo miejsce, którego już nie ma.
  const placeName = place ? (places.find((item) => item.key === placeKey(place))?.place ?? place) : null;
  const entries = useMemo(() => (filter ? placed.filter((w) => filter.ids.has(w.id)) : [...placed]).sort(byDate), [placed, filter]);
  const now = today();
  const memories = useMemo(() => (q || place ? [] : onThisDay(all, now)), [all, q, place, now]);
  // Losuje się spośród wpisów, które widać: miejsce i filtr zawężają także losowanie.
  const canDraw = useMemo(() => entries.some((w) => w.text.trim() !== ""), [entries]);
  const draw = () => {
    const drawn = randomEntry(entries, lastDrawn());
    if (!drawn) return;
    try {
      localStorage.setItem(RANDOM_KEY, drawn.id);
    } catch {
      // Bez pamięci przeglądarki losowanie działa dalej, tylko może trafić dwa razy w ten sam wpis.
    }
    go({ name: "work", workId: drawn.id });
  };
  const showJournal = !current && journals.length > 1;

  if (journals.length === 0) {
    return (
      <Page>
        <PageHeader title="Dziennik" />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDays />
            </EmptyMedia>
            <EmptyTitle>Nie masz jeszcze dziennika</EmptyTitle>
            <EmptyDescription>Dziennik porządkuje wpisy w czasie: oś miesięcy, kalendarz i „tego dnia”. Możesz prowadzić kilka osobnych — na sny, podróże, codzienność — każdy w swoim kolorze.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => shell.newShelf("journal")}>
              <Plus data-icon="inline-start" /> Nowy dziennik
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    );
  }

  if (route.review) return <JournalReviewView journals={journals} current={current} works={all} period={route.review} to={here} />;

  // Przy zawężonej liście miesiąc nie jest na niej cały, więc nie prowadzi do przeglądu.
  const review = q || place ? null : (period: string) => href(here({ review: period }));
  const dated = all.filter((w) => w.date !== null).map((w) => (w.date as string).slice(0, 4));
  const span = dated.length > 0 ? [dated.reduce((a, b) => (a < b ? a : b)), dated.reduce((a, b) => (a > b ? a : b))] : null;
  const stats = [plural(all.length, "wpis", "wpisy", "wpisów"), span ? (span[0] === span[1] ? span[0] : `${span[0]}–${span[1]}`) : null, `${formatNumber(all.reduce((sum, w) => sum + wordsOf(w), 0))} słów`].filter(Boolean).join(" · ");
  const selecting = selection.active;

  return (
    <Page>
      <PageHeader
        back={current && journals.length > 1 ? { name: "journal" } : undefined}
        kicker={
          current ? (
            <>
              <span className="size-2.5 rounded-full" style={{ background: tintOf(current) }} aria-hidden /> Dziennik
            </>
          ) : (
            <>
              <CalendarDays className="size-3.5" aria-hidden /> {plural(journals.length, "dziennik", "dzienniki", "dzienników")}
            </>
          )
        }
        title={current ? current.name : "Wszystkie wpisy"}
        description={current?.meta?.description}
        meta={stats}
        actions={
          <>
            <NewEntry journals={journals} current={current} />
            {current && (
              <ShelfActions shelf={current}>
                <DropdownMenuItem onSelect={() => selection.start()}>
                  <ListChecks /> Zaznacz wpisy
                </DropdownMenuItem>
              </ShelfActions>
            )}
          </>
        }
      >
        {!current && (
          <div className="flex flex-wrap gap-2">
            {journals.map((journal) => (
              <a key={journal.name} href={href({ name: "shelf", shelf: journal.name })} className="inline-flex h-9 items-center gap-2 rounded-full border bg-card px-3.5 text-sm font-medium transition-colors hover:bg-accent pointer-coarse:h-10">
                <span className="size-2.5 rounded-full" style={{ background: tintOf(journal) }} aria-hidden />
                {journal.name}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{journal.works.length}</span>
              </a>
            ))}
            <Button variant="ghost" className="rounded-full text-muted-foreground" onClick={() => shell.newShelf("journal")}>
              <Plus data-icon="inline-start" /> Nowy dziennik
            </Button>
          </div>
        )}
      </PageHeader>

      {/* Pytanie dotyczy dzisiejszego pisania, nie przeglądania: znika, gdy lista jest zawężona albo zaznaczana. */}
      {!q && !place && !selecting && <QuestionCards journals={current ? [current] : journals} showJournal={showJournal} />}

      {memories.length > 0 && !selecting && (
        <section className="flex flex-col gap-2 rounded-xl border border-primary/25 bg-primary-soft/40 p-3">
          <h2 className="px-1 text-sm font-semibold">Tego dnia w poprzednich latach</h2>
          <div className="flex flex-col">
            {memories.slice(0, 5).map((work) => (
              <a key={work.id} href={href({ name: "work", workId: work.id })} className="flex items-baseline gap-3 rounded-lg px-1 py-1.5 transition-colors hover:bg-primary-soft">
                <span className="w-10 shrink-0 text-sm font-semibold text-primary tabular-nums">{work.date?.slice(0, 4)}</span>
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-serif font-semibold">{titleOf(work)}</span> <span className="text-sm text-muted-foreground">— {excerpt(work.text, 90)}</span>
                </span>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-48 flex-1 sm:min-w-[min(100%,18rem)]">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={narrow ? "Filtruj wpisy" : "Filtruj wpisy: słowo, tytuł, #etykieta"} aria-label="Filtruj wpisy" />
          {/* Miejsca są drugim sposobem zawężenia listy, więc stoją w tym samym polu co filtr; na telefonie to jedyne
              miejsce w wierszu, w którym mieści się jeszcze jeden przycisk o wysokości palca. */}
          <InputGroupAddon align="inline-end" className="self-stretch border-l py-0 pr-0">
            <InputGroupButton size="sm" className="mr-0 h-full rounded-l-none rounded-r-[calc(var(--radius-lg)-1px)] px-2.5 text-muted-foreground max-sm:w-10 max-sm:px-0 aria-pressed:text-primary" aria-label="Miejsca" aria-pressed={place !== null} onClick={() => setPlacesOpen(true)}>
              <MapPin /> <span className="max-sm:hidden">Miejsca</span>
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <ToggleGroup type="single" variant="outline" value={selecting ? "timeline" : view} onValueChange={(value) => value && setView(value as View)} aria-label="Widok dziennika" disabled={selecting}>
          <ToggleGroupItem value="timeline" aria-label="Oś czasu">
            <Rows3 /> <span className="max-sm:hidden">Oś czasu</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="calendar" aria-label="Kalendarz">
            <CalendarRange /> <span className="max-sm:hidden">Kalendarz</span>
          </ToggleGroupItem>
        </ToggleGroup>
        {/* Sama ikona, także na szerokim ekranie: wiersz mieści wtedy filtr, widoki i „Zaznacz” bez łamania. */}
        {!selecting && (
          <Button variant="outline" size="icon" onClick={draw} disabled={!canDraw} aria-label="Losowy wpis" title={canDraw ? "Losowy wpis" : "Nie ma wpisu z treścią"}>
            <Dices />
          </Button>
        )}
        {!current && !selecting && (
          <Button variant="outline" onClick={() => selection.start()}>
            <ListChecks data-icon="inline-start" /> Zaznacz
          </Button>
        )}
      </div>

      {placeName !== null && <PlaceChip place={placeName} count={placed.length} clear={here()} />}

      <FilterNote query={query} filter={filter} onChange={setQuery} />

      {selecting && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Zaznacz wpisy pojedynczo albo całymi miesiącami, potem wybierz „Przenieś do…”. Filtr powyżej zawęża listę — na przykład do wpisów z jednym słowem — a „Zaznacz widoczne” bierze wszystkie naraz.
        </p>
      )}

      {entries.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {placeName !== null && placed.length === 0
            ? `Żaden wpis nie ma miejsca „${placeName}”.`
            : q
              ? placeName !== null
                ? `Żaden wpis z miejsca „${placeName}” nie pasuje do „${query.trim()}”.`
                : `Żaden wpis nie pasuje do „${query.trim()}”.`
              : "Ten dziennik jest jeszcze pusty. Zacznij od dzisiejszego wpisu."}
        </p>
      ) : view === "calendar" && !selecting ? (
        <Calendar key={current?.name ?? ""} entries={entries} tintFor={tintFor} showJournal={showJournal} journals={journals} current={current} review={review} />
      ) : (
        <Timeline entries={entries} tintFor={tintFor} showJournal={showJournal} selection={selection} review={review} />
      )}

      <SelectionBar selection={selection} visible={entries.map((w) => w.id)} from={current?.name} kind="journal" />

      {placesOpen && <PlacesDialog places={places} chosen={place ? placeKey(place) : null} to={here} onClose={() => setPlacesOpen(false)} />}
    </Page>
  );
}

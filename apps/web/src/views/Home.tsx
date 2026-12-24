import { BookOpenText, CalendarDays, ChartColumn, Flame, FolderOpen, Inbox, PenLine, Plus, Search, Settings } from "lucide-react";
import { useMemo } from "react";
import { type Library, type ShelfView, type Work, excerpt, goalProgress, manuscript, onThisDay, streaks, writingGoals } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { Page, PageHeader, SectionTitle, StatusBadge } from "../components/bits.tsx";
import { GoalMeter, wordsCount } from "../components/goals.tsx";
import { today } from "../lib/actions.ts";
import { formatRelative, plural, pluralForm } from "../lib/history.ts";
import { formatLongDate, formatNumber, tintOf, titleOf } from "../lib/meta.ts";
import { href } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";
import { QuestionCards } from "./JournalQuestion.tsx";
import { TemplateMenu, startEntry } from "./NewEntry.tsx";

export function BookCard({ shelf, library }: { shelf: ShelfView; library: Library }) {
  const book = manuscript(library, shelf.name);
  const goal = shelf.meta?.goal;
  const progress = goal ? goalProgress(goal, book.words, today()) : null;
  return (
    <a href={href({ name: "shelf", shelf: shelf.name })} className="card flex flex-col gap-3 p-4 transition-colors hover:border-ring/60 hover:bg-accent/40">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <BookOpenText className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-serif text-lg leading-snug font-semibold">{shelf.name}</p>
          <p className="text-sm text-muted-foreground">
            {plural(book.chapters.length, "rozdział", "rozdziały", "rozdziałów")} · {formatNumber(book.words)} słów
          </p>
        </div>
      </div>
      {progress && goal && (
        <div className="flex flex-col gap-1.5">
          <Progress value={progress.percent} aria-label={`Postęp: ${progress.percent}%`} />
          <p className="text-xs text-muted-foreground">
            {progress.percent}% z {formatNumber(goal.words)} słów
            {progress.perDay !== null && ` · ${formatNumber(progress.perDay)} słów dziennie do terminu`}
          </p>
        </div>
      )}
    </a>
  );
}

/**
 * Dzisiejszy dorobek, cele i seria; prowadzi do statystyk. Cel dzienny stoi w pierwszym wierszu, przy
 * dzisiejszych słowach; tygodniowy i miesięczny pod spodem, obok siebie, a na telefonie jeden pod drugim.
 * Cel, którego autor nie ustawił, nie zajmuje miejsca. W dzień wolny miejsce celu dziennego zajmuje zdanie
 * o dniu wolnym, także gdy coś już dziś powstało: te słowa liczą się do serii, tygodnia i miesiąca.
 */
function TodayStrip({ library }: { library: Library }) {
  const date = today();
  const run = useMemo(() => streaks(library, date), [library, date]);
  const goals = useMemo(() => writingGoals(library, date), [library, date]);
  if (!run.firstDay) return null;
  const day = goals.day;
  return (
    <a href={href({ name: "stats" })} aria-label="Dzisiejsze pisanie i statystyki" className="card flex flex-col gap-3 px-4 py-3 transition-colors hover:border-ring/60 hover:bg-accent/40">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div>
          <p className="text-xs text-muted-foreground">Dziś napisane</p>
          <p className="text-lg leading-tight font-semibold">
            {formatNumber(run.today)} <span className="text-sm font-normal text-muted-foreground">{pluralForm(run.today, "słowo", "słowa", "słów")}</span>
          </p>
        </div>
        {goals.freeToday ? (
          // Dzień wolny: zamiast niespełnionego celu stoi wprost, że dziś nic nie trzeba.
          <div className="flex min-w-40 flex-1 flex-col gap-0.5" data-testid="free-day">
            <p className="text-sm font-medium">Dziś dzień wolny</p>
            <p className="text-xs text-muted-foreground">{day ? "Cel dzienny dziś nie obowiązuje, a seria się nie przerwie." : "Seria się nie przerwie, nawet jeśli nic nie napiszesz."}</p>
          </div>
        ) : day ? (
          <div className="flex min-w-40 flex-1 flex-col gap-1.5" data-testid="goal-day">
            <Progress value={day.percent} aria-label={`Dzienny cel: ${day.percent}%`} />
            <p className="text-xs text-muted-foreground">
              {day.remaining === 0 ? "Cel na dziś osiągnięty" : `${day.percent}% dziennego celu`} · {wordsCount(day.goal)}
            </p>
          </div>
        ) : (
          <span className="flex-1" />
        )}
        <p className="flex items-center gap-1.5 text-sm">
          <Flame className={`size-4 ${run.current > 0 ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
          {run.current > 0 ? `Seria: ${plural(run.current, "dzień", "dni", "dni")}` : "Zacznij serię dziś"}
        </p>
        <span className="flex items-center gap-1.5 text-sm font-medium text-primary max-sm:hidden">
          <ChartColumn className="size-4" aria-hidden /> Statystyki
        </span>
      </div>
      {(goals.week || goals.month) && (
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 border-t pt-3 sm:grid-cols-2">
          {goals.week && <GoalMeter id="week" label="Ten tydzień" name="Cel tygodniowy" goal={goals.week} />}
          {goals.month && <GoalMeter id="month" label="Ten miesiąc" name="Cel miesięczny" goal={goals.month} />}
        </div>
      )}
    </a>
  );
}

function RecentCard({ work }: { work: Work }) {
  return (
    <a href={href({ name: "work", workId: work.id })} className="card flex min-w-0 flex-col gap-1.5 p-4 transition-colors hover:border-ring/60 hover:bg-accent/40">
      <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{work.shelf}</span>
        <span className="shrink-0">{formatRelative(work.updatedAt)}</span>
      </p>
      <p className="truncate font-serif text-lg leading-snug font-semibold">{titleOf(work)}</p>
      <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{excerpt(work.text, 150) || "Pusta kartka."}</p>
      <StatusBadge status={work.status} className="mt-1" />
    </a>
  );
}

export function Home({ library, shelves, inboxCount }: { library: Library; shelves: ShelfView[]; inboxCount: number }) {
  const shell = useShell();
  const date = today();
  const works = Object.values(library.works).filter((w) => !w.trashed);
  const recent = [...works].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  const books = shelves.filter((s) => s.kind === "book");
  const journals = shelves.filter((s) => s.kind === "journal");
  const memories = onThisDay(
    works.filter((w) => journals.some((j) => j.name === w.shelf)),
    date,
  ).slice(0, 4);

  const settings = (
    <div className="flex md:hidden">
      <Button asChild variant="ghost" size="icon">
        <a href={href({ name: "search" })} aria-label="Szukaj w bibliotece">
          <Search />
        </a>
      </Button>
      <Button asChild variant="ghost" size="icon">
        <a href={href({ name: "stats" })} aria-label="Statystyki">
          <ChartColumn />
        </a>
      </Button>
      <Button asChild variant="ghost" size="icon">
        <a href={href({ name: "settings" })} aria-label="Ustawienia">
          <Settings />
        </a>
      </Button>
    </div>
  );

  if (works.length === 0 && shelves.length === 0) {
    return (
      <Page>
        <PageHeader kicker={formatLongDate(date)} title="Witaj w Skrybie" actions={settings} />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PenLine />
            </EmptyMedia>
            <EmptyTitle>Od czego zaczniesz?</EmptyTitle>
            <EmptyDescription>
              Książka trzyma rozdziały w kolejności, dziennik porządkuje wpisy w czasie, a teczka zbiera luźne teksty. Możesz też po prostu
              złapać myśl — trafi do Zebranych.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button onClick={() => shell.newShelf("book")}>
              <BookOpenText data-icon="inline-start" /> Nowa książka
            </Button>
            <Button variant="outline" onClick={() => shell.newShelf("journal")}>
              <CalendarDays data-icon="inline-start" /> Nowy dziennik
            </Button>
            <Button variant="outline" onClick={() => shell.newShelf("collection")}>
              <FolderOpen data-icon="inline-start" /> Nowa teczka
            </Button>
            <Button variant="outline" onClick={shell.capture}>
              <PenLine data-icon="inline-start" /> Zapisek
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader kicker={formatLongDate(date)} title="Co dziś napiszesz?" actions={settings} />

      <TodayStrip library={library} />

      {inboxCount > 0 && (
        <a href={href({ name: "inbox" })} className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary-soft/60 px-4 py-3 text-sm transition-colors hover:bg-primary-soft">
          <Inbox className="size-4.5 shrink-0 text-primary" aria-hidden />
          <span className="flex-1">
            <span className="font-medium">{plural(inboxCount, "zapisek czeka", "zapiski czekają", "zapisków czeka")}</span> w Zebranych na dołączenie do tekstu.
          </span>
          <span className="shrink-0 font-medium text-primary">Przejrzyj</span>
        </a>
      )}

      <QuestionCards journals={journals} showJournal={journals.length > 1} />

      {recent.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Wróć do pisania</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {recent.map((work) => (
              <RecentCard key={work.id} work={work} />
            ))}
          </div>
        </section>
      )}

      {journals.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Nowy wpis w dzienniku</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {journals.map((journal) => (
              <span key={journal.name} className="inline-flex max-w-full">
                <Button variant="outline" className={cn("min-w-0 shrink", (journal.meta?.templates?.length ?? 0) > 0 && "rounded-r-none")} onClick={() => startEntry(journal.name)} aria-label={`Nowy wpis: ${journal.name}`}>
                  <Plus data-icon="inline-start" />
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: tintOf(journal) }} aria-hidden /> <span className="truncate">{journal.name}</span>
                </Button>
                <TemplateMenu journal={journal} variant="outline" />
              </span>
            ))}
          </div>
        </section>
      )}

      {books.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle
            action={
              <Button variant="ghost" size="sm" onClick={() => shell.newShelf("book")}>
                <Plus data-icon="inline-start" /> Nowa książka
              </Button>
            }
          >
            Książki
          </SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {books.map((shelf) => (
              <BookCard key={shelf.name} shelf={shelf} library={library} />
            ))}
          </div>
        </section>
      )}

      {memories.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Tego dnia w poprzednich latach</SectionTitle>
          <div className="flex flex-col divide-y rounded-xl border bg-card">
            {memories.map((work) => (
              <a key={work.id} href={href({ name: "work", workId: work.id })} className="flex items-baseline gap-3 px-4 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50">
                <span className="w-10 shrink-0 text-sm font-semibold text-muted-foreground tabular-nums">{work.date?.slice(0, 4)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif font-semibold">{titleOf(work)}</span>
                  <span className="line-clamp-1 text-sm text-muted-foreground">{excerpt(work.text, 120)}</span>
                </span>
              </a>
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}

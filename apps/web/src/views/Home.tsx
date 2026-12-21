import { BookOpenText, CalendarDays, FolderOpen, Inbox, PenLine, Plus, Settings } from "lucide-react";
import { type Library, type ShelfView, type Work, excerpt, goalProgress, manuscript, onThisDay } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Page, PageHeader, SectionTitle, StatusBadge } from "../components/bits.tsx";
import { createWork, today } from "../lib/actions.ts";
import { formatRelative, plural } from "../lib/history.ts";
import { formatLongDate, formatNumber, tintOf, titleOf } from "../lib/meta.ts";
import { go, href } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";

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

  const newEntry = (journal: string) => {
    const id = createWork(journal, { date });
    if (id) go({ name: "work", workId: id });
  };

  const settings = (
    <Button asChild variant="ghost" size="icon" className="md:hidden">
      <a href={href({ name: "settings" })} aria-label="Ustawienia">
        <Settings />
      </a>
    </Button>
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

      {inboxCount > 0 && (
        <a href={href({ name: "inbox" })} className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary-soft/60 px-4 py-3 text-sm transition-colors hover:bg-primary-soft">
          <Inbox className="size-4.5 shrink-0 text-primary" aria-hidden />
          <span className="flex-1">
            <span className="font-medium">{plural(inboxCount, "zapisek czeka", "zapiski czekają", "zapisków czeka")}</span> w Zebranych na dołączenie do tekstu.
          </span>
          <span className="shrink-0 font-medium text-primary">Przejrzyj</span>
        </a>
      )}

      {recent.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Wróć do pisania</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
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
              <Button key={journal.name} variant="outline" onClick={() => newEntry(journal.name)}>
                <span className="size-2.5 rounded-full" style={{ background: tintOf(journal) }} aria-hidden /> {journal.name}
              </Button>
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
          <div className="grid gap-3 sm:grid-cols-2">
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

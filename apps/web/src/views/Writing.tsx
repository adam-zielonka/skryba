import { BookOpenText, FolderOpen, Plus } from "lucide-react";
import type { Library, ShelfView } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Page, PageHeader, SectionTitle } from "../components/bits.tsx";
import { formatRelative, plural } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";
import { href } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";
import { BookCard } from "./Home.tsx";

/** Spis książek i teczek — na telefonie zastępuje pasek boczny. */
export function Writing({ library, shelves }: { library: Library; shelves: ShelfView[] }) {
  const shell = useShell();
  const books = shelves.filter((s) => s.kind === "book");
  const collections = shelves.filter((s) => s.kind === "collection");
  return (
    <Page>
      <PageHeader title="Pisanie" description="Książki trzymają rozdziały w kolejności. Teczki zbierają luźne teksty: opowiadania, pomysły, szkice." />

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
        {books.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {books.map((shelf) => (
              <BookCard key={shelf.name} shelf={shelf} library={library} />
            ))}
          </div>
        ) : (
          <Empty className="border py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpenText />
              </EmptyMedia>
              <EmptyTitle>Nie masz jeszcze książki</EmptyTitle>
              <EmptyDescription>Książka układa rozdziały w kolejności, pokazuje konspekt i składa całość w jeden plik.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => shell.newShelf("book")}>
                <Plus data-icon="inline-start" /> Nowa książka
              </Button>
            </EmptyContent>
          </Empty>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle
          action={
            <Button variant="ghost" size="sm" onClick={() => shell.newShelf("collection")}>
              <Plus data-icon="inline-start" /> Nowa teczka
            </Button>
          }
        >
          Teczki
        </SectionTitle>
        {collections.length > 0 ? (
          <div className="flex flex-col divide-y rounded-xl border bg-card">
            {collections.map((shelf) => (
              <a key={shelf.name} href={href({ name: "shelf", shelf: shelf.name })} className="flex items-center gap-3 px-4 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50">
                <FolderOpen className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{shelf.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {plural(shelf.works.length, "tekst", "teksty", "tekstów")} · {formatNumber(shelf.words)} słów
                    {shelf.updatedAt && ` · zmiana ${formatRelative(shelf.updatedAt)}`}
                  </span>
                </span>
              </a>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">Teczka to miejsce na teksty, które nie są rozdziałami ani wpisami dziennika.</p>
        )}
      </section>
    </Page>
  );
}

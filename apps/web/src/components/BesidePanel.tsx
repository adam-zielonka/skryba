import { ArrowUpRight, ChevronLeft, ChevronRight, NotebookText, Replace } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type Library, type ShelfView, type Work, entryOf, firstWords, manuscript, parseBlocks, typesetBlocks } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BESIDE_MATCHES, type Beside, besideMatches, besideOf, rememberBeside } from "../lib/beside.ts";
import { formatLongDate, titleOf } from "../lib/meta.ts";
import { href } from "../lib/router.ts";
import { useSync } from "../sync.ts";
import { Blocks } from "./Blocks.tsx";
import { Hint, Panel } from "./ui.tsx";

/** Sąsiedzi tekstu w zbiorze: poprzedni i następny rozdział książki albo wpis dziennika. */
export interface Neighbours {
  previous: Work | undefined;
  next: Work | undefined;
  previousLabel: string;
  nextLabel: string;
}

/** Czym tekst obok jest dla tego, w którym autor pisze: napis nad jego tytułem. */
function relationOf(library: Library, work: Work, other: Work, shelf: ShelfView | undefined, neighbours: Neighbours): string {
  if (other.id === neighbours.previous?.id) return neighbours.previousLabel;
  if (other.id === neighbours.next?.id) return neighbours.nextLabel;
  if (other.shelf !== work.shelf) return other.shelf ? `Ze zbioru „${other.shelf}”` : "Inny tekst";
  if (shelf?.kind === "book") {
    if (other.role === "note") return "Notatka do tej książki";
    if (other.role === "cut") return "Odłożony fragment tej książki";
    const number = manuscript(library, work.shelf).chapters.findIndex((chapter) => chapter.id === other.id) + 1;
    return number > 0 ? `Rozdział ${number} tej książki` : "Z tej książki";
  }
  if (other.date && other.title) return `Wpis z ${formatLongDate(other.date)}`;
  return shelf?.kind === "journal" ? "Wpis z tego dziennika" : "Z tego zbioru";
}

/** Wiersz listy wyboru: tytuł i jedna linijka o tym, co to za tekst. */
function Row({ title, lead, icon, current, onPick }: { title: string; lead: string; icon?: ReactNode; current: boolean; onPick(): void }) {
  return (
    <button
      type="button"
      aria-pressed={current}
      onClick={onPick}
      className={`flex min-h-11 w-full min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${current ? "bg-accent" : "hover:bg-accent/60"}`}
    >
      {icon && (
        <span aria-hidden className="mt-0.5 shrink-0 text-muted-foreground [&>svg]:size-4">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {lead && <span className="block truncate text-xs text-muted-foreground">{lead}</span>}
      </span>
    </button>
  );
}

/**
 * Drugi tekst obok edytora, tylko do czytania: streszczenie tego tekstu, sąsiedni rozdział, notatka do
 * książki albo dowolny tekst znaleziony po tytule. Treść składa ten sam kod co podgląd książki i pliki
 * (`parseBlocks`, `typesetBlocks`, `Blocks`), więc autor widzi prozę, a nie znaczniki. Panel pamięta na
 * urządzeniu, co stało obok którego tekstu (`lib/beside.ts`).
 */
export function BesidePanel({ work, shelf, neighbours, onClose }: { work: Work; shelf: ShelfView | undefined; neighbours: Neighbours; onClose(): void }) {
  const { library } = useSync();
  const [choice, setChoice] = useState<Beside | null>(() => besideOf(work.id));
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");

  const other = choice?.kind === "work" ? entryOf(library.works, choice.workId) : undefined;
  const synopsis = work.synopsis?.trim() ?? "";
  // To, co stało obok, mogło tymczasem zniknąć: tekst trafił do kosza, streszczenie zostało wykasowane.
  const gone = choice !== null && (choice.kind === "synopsis" ? !synopsis : !other || other.trashed || other.id === work.id);
  useEffect(() => {
    if (gone) rememberBeside(work.id, null);
  }, [gone, work.id]);
  const shown = gone ? null : choice;
  // Autor dowiaduje się, dlaczego panel pyta od nowa: tekst w koszu da się jeszcze przywrócić.
  const goneNote = !gone
    ? null
    : choice?.kind === "synopsis"
      ? "Ten tekst nie ma już streszczenia."
      : other?.trashed
        ? `Tekst „${titleOf(other)}”, który stał tu ostatnio, jest w koszu.`
        : "Tekstu, który stał tu ostatnio, nie ma już w bibliotece.";

  const pick = (next: Beside) => {
    setChoice(next);
    setChoosing(false);
    setQuery("");
    rememberBeside(work.id, next);
  };

  const notes = useMemo(() => (shelf?.kind === "book" ? manuscript(library, work.shelf).notes.filter((note) => note.id !== work.id) : []), [library, shelf?.kind, work.shelf, work.id]);
  const found = useMemo(() => besideMatches(library, work, query), [library, work, query]);
  const text = shown?.kind === "synopsis" ? synopsis : shown?.kind === "work" ? (other?.text ?? "") : "";
  const blocks = useMemo(() => typesetBlocks(parseBlocks(text)), [text]);
  const isCurrent = (workId: string) => shown?.kind === "work" && shown.workId === workId;

  if (shown && !choosing) {
    const heading = shown.kind === "synopsis" ? titleOf(work) : other ? titleOf(other) : "";
    return (
      <Panel title="Tekst obok" dock="lg" onClose={onClose}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="label">{shown.kind === "synopsis" ? "Streszczenie tego tekstu" : other ? relationOf(library, work, other, shelf, neighbours) : ""}</p>
            <h3 className="font-serif text-lg leading-snug font-semibold break-words">{heading}</h3>
          </div>
          <Button variant="outline" className="shrink-0" onClick={() => setChoosing(true)}>
            <Replace data-icon="inline-start" /> Zmień
          </Button>
        </div>
        {text.trim() ? (
          <article className="reading text-[1rem] leading-[1.7] break-words [font-family:var(--editor-font)]" aria-label={`Treść: ${heading}`}>
            <Blocks blocks={blocks} />
          </article>
        ) : (
          <Hint>Ten tekst jest jeszcze pusty.</Hint>
        )}
        {shown.kind === "work" && other ? (
          <a href={href({ name: "work", workId: other.id })} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
            <ArrowUpRight className="size-4" aria-hidden /> Otwórz ten tekst w edytorze
          </a>
        ) : (
          <Hint>Streszczenie zmienisz w szczegółach tekstu.</Hint>
        )}
      </Panel>
    );
  }

  const neighbour = (target: Work | undefined, label: string, icon: ReactNode) =>
    target && target.id !== work.id ? <Row title={`${label}: ${titleOf(target)}`} lead={firstWords(target.text, 80)} icon={icon} current={isCurrent(target.id)} onPick={() => pick({ kind: "work", workId: target.id })} /> : null;
  const quick = synopsis !== "" || neighbours.previous !== undefined || neighbours.next !== undefined;

  return (
    <Panel title="Tekst obok" dock="lg" onClose={onClose}>
      <Hint>Wybierz, co chcesz mieć przed oczami przy pisaniu. Tekst obok jest tylko do czytania.</Hint>
      {goneNote && <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed break-words">{goneNote}</p>}
      {quick && (
        <div className="flex flex-col gap-0.5">
          {synopsis !== "" && <Row title="Streszczenie tego tekstu" lead={firstWords(synopsis, 80)} icon={<NotebookText />} current={shown?.kind === "synopsis"} onPick={() => pick({ kind: "synopsis" })} />}
          {neighbour(neighbours.previous, neighbours.previousLabel, <ChevronLeft />)}
          {neighbour(neighbours.next, neighbours.nextLabel, <ChevronRight />)}
        </div>
      )}
      {notes.length > 0 && (
        <section className="flex flex-col gap-0.5">
          <h3 className="label px-2">Notatki do tej książki</h3>
          {notes.map((note) => (
            <Row key={note.id} title={titleOf(note)} lead={firstWords(note.text, 80)} current={isCurrent(note.id)} onPick={() => pick({ kind: "work", workId: note.id })} />
          ))}
        </section>
      )}
      <section className="flex flex-col gap-1.5">
        <Label htmlFor="beside-find">Inny tekst</Label>
        <Input id="beside-find" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Szukaj po tytule" autoComplete="off" />
        {query.trim() !== "" && found.matches.length === 0 && <p className="px-2 py-1 text-sm break-words text-muted-foreground">Żaden tytuł nie pasuje do „{query.trim()}”.</p>}
        {found.matches.length > 0 && (
          <div className="flex flex-col gap-0.5">
            {found.matches.map((match) => (
              <Row
                key={match.work.id}
                title={match.title}
                lead={[match.work.shelf, match.lead].filter(Boolean).join(" · ")}
                current={isCurrent(match.work.id)}
                onPick={() => pick({ kind: "work", workId: match.work.id })}
              />
            ))}
          </div>
        )}
        {found.total > BESIDE_MATCHES && (
          <p className="px-2 text-xs leading-relaxed text-muted-foreground">
            Lista pokazuje {BESIDE_MATCHES} z {found.total} tekstów. Wpisz więcej, żeby ją zawęzić.
          </p>
        )}
      </section>
      {shown && (
        <Button variant="ghost" className="self-start" onClick={() => setChoosing(false)}>
          Wróć do czytania
        </Button>
      )}
    </Panel>
  );
}

import { DndContext, closestCenter } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { ArrowDown, ArrowDownUp, ArrowUp, CircleMinus, MoreHorizontal, Plus } from "lucide-react";
import { useMemo } from "react";
import { type Cast, MAX_WHEN, type Manuscript, type ShelfView, type TimelineItem, type TimelineRow, entryOf, manuscript, timelineOf, timelineView, withPlaced } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { act } from "../lib/actions.ts";
import { pluralForm } from "../lib/history.ts";
import { href } from "../lib/router.ts";
import { sync } from "../sync.ts";
import { CALM_SCROLL, Handle, InlineEdit, useListOrder, withinList } from "./Book.tsx";
import { ChapterCast } from "./BookNotes.tsx";

const entry = (row: TimelineRow): TimelineItem => (row.when ? { work: row.work.id, when: row.when } : { work: row.work.id });
const nameOf = (work: { title: string }) => work.title || "Bez tytułu";
const storedTimeline = (shelf: string) => entryOf(sync().getState().library.shelves, shelf)?.timeline ?? [];

/** Ile rozdziałów książka opowiada w innym miejscu, niż się dzieją: zdanie nad osią. */
export function departures(count: number): string {
  if (count === 0) return "Książka opowiada te rozdziały w kolejności, w jakiej się dzieją.";
  return `${count} ${pluralForm(count, "rozdział", "rozdziały", "rozdziałów")} ${pluralForm(count, "stoi", "stoją", "stoi")} w książce w innym miejscu, niż się ${pluralForm(count, "dzieje", "dzieją", "dzieje")}.`;
}

/**
 * Miejsce rozdziału w książce, słowami: sam numer, gdy książka opowiada go po kolei, a gdy nie — także
 * to, w którą stronę odstaje. Kolor i ikona tylko to podkreślają.
 */
function Told({ row }: { row: TimelineRow }) {
  if (row.told === "inline") return <span className="tabular-nums">rozdział {row.number}</span>;
  const later = row.told === "later";
  return (
    <span className="inline-flex items-center gap-1 font-medium text-foreground tabular-nums" title={later ? "Dzieje się wcześniej, niż książka o tym opowiada." : "Książka opowiada o tym wcześniej, niż się dzieje."}>
      <ArrowDownUp className="size-3.5 shrink-0" aria-hidden />
      {later ? "w książce później" : "w książce wcześniej"}: rozdział {row.number}
    </span>
  );
}

/**
 * Oś czasu fabuły: rozdziały rękopisu w kolejności, w jakiej się dzieją. To drugi porządek książki, obok
 * konspektu; żadne działanie tutaj nie zmienia kolejności rozdziałów w książce. Przestawianie idzie tym
 * samym kodem co w konspekcie (`useListOrder`, `Handle`).
 */
export function BookTimeline({ shelf, book, cast }: { shelf: ShelfView; book: Manuscript; cast: Cast }) {
  const stored = shelf.meta?.timeline;
  const view = useMemo(() => timelineView(book, stored), [book, stored]);
  const rows = view.placed;
  // Oś zapisuje się w całości. Do zapisu idzie lista, którą autor ma przed sobą, i oś, która leży przy zbiorze
  // w tej chwili: pozycje, których lista nie pokazuje (rozdział w koszu, dostawiony przed chwilą gdzie indziej), zostają.
  const save = (next: TimelineItem[]) => act("shelf.set", { shelf: shelf.name, timeline: timelineOf(next, { shown: rows.map((row) => row.work.id), timeline: storedTimeline(shelf.name) }) });
  const { sensors, ids, move, onDragEnd, accessibility } = useListOrder(rows, (row) => row.work.id, (next) => save(next.map(entry)));

  const remove = (row: TimelineRow, index: number) => {
    if (!save(rows.filter((other) => other !== row).map(entry))) return;
    // Zdjęty rozdział traci „kiedy”, więc autor może się rozmyślić. Cofnięcie liczy się z osi, jaka wtedy będzie.
    const back = () => {
      const library = sync().getState().library;
      const now = timelineView(manuscript(library, shelf.name), entryOf(library.shelves, shelf.name)?.timeline).placed;
      if (now.some((other) => other.work.id === row.work.id)) return;
      const list = now.map(entry);
      list.splice(Math.min(index, list.length), 0, entry(row));
      act("shelf.set", { shelf: shelf.name, timeline: timelineOf(list, { shown: now.map((other) => other.work.id), timeline: storedTimeline(shelf.name) }) });
    };
    sync().notify({ text: `Rozdział „${nameOf(row.work)}” zszedł z osi czasu.`, action: { label: "Cofnij", run: back } });
  };

  if (book.chapters.length === 0) {
    return <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">Oś czasu pokaże rozdziały w kolejności, w jakiej się dzieją. Najpierw dodaj rozdziały w konspekcie.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Oś czasu" className="flex flex-col gap-3">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-center">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Konspekt mówi, w jakiej kolejności opowiadasz. Oś czasu — w jakiej to się dzieje. Postaw na niej rozdziały, przestaw te, które dzieją się kiedy indziej, i dopisz każdemu „kiedy”. Kolejność w książce się od tego nie zmienia.
            </p>
            <Button onClick={() => save(withPlaced(view))}>
              <Plus data-icon="inline-start" /> Postaw wszystkie rozdziały
            </Button>
          </div>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-muted-foreground">{departures(view.displaced)}</p>
            {/* Wiersz osi jest wysoki: w ręku nie wychodzi poza listę i przewija ją spokojnie, jak fiszka. */}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={accessibility} modifiers={[withinList]} autoScroll={CALM_SCROLL}>
              <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <ol className="flex flex-col divide-y rounded-xl border bg-card">
                  {rows.map((row, index) => (
                    <Handle key={row.work.id} id={row.work.id} label={`Przestaw na osi czasu rozdział ${row.number}`} className="first:rounded-t-xl last:rounded-b-xl">
                      {(handle) => (
                        <div className="py-2 pr-2 pl-1.5">
                          {/* Długie „kiedy” zajmuje kilka wierszy: uchwyt i menu zostają przy pierwszym. */}
                          <div className="flex items-start gap-1.5">
                            {handle}
                            <div className="min-w-0 flex-1 py-1 pl-1.5 text-sm font-medium [overflow-wrap:anywhere] pointer-coarse:py-0">
                              <InlineEdit
                                value={row.when}
                                placeholder="Dodaj, kiedy to się dzieje"
                                label={`Kiedy dzieje się „${nameOf(row.work)}”`}
                                maxLength={MAX_WHEN}
                                onSave={(when) => save(rows.map((other) => (other === row ? { work: row.work.id, when } : entry(other))))}
                              />
                            </div>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon-sm" aria-label={`Działania na osi czasu: ${row.work.title || "rozdział bez tytułu"}`}>
                                  <MoreHorizontal />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="min-w-52">
                                <DropdownMenuItem disabled={index === 0} onSelect={() => move(index, index - 1)}>
                                  <ArrowUp /> Przesuń wcześniej
                                </DropdownMenuItem>
                                <DropdownMenuItem disabled={index === rows.length - 1} onSelect={() => move(index, index + 1)}>
                                  <ArrowDown /> Przesuń później
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => remove(row, index)}>
                                  <CircleMinus /> Zdejmij z osi czasu
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          <div className="pr-2 pl-[2.25rem]">
                            <a href={href({ name: "work", workId: row.work.id })} className="line-clamp-2 py-0.5 font-serif text-[1.0625rem] leading-snug font-semibold [overflow-wrap:anywhere] hover:text-primary hover:underline">
                              {nameOf(row.work)}
                            </a>
                            {row.work.synopsis && <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{row.work.synopsis}</p>}
                            <div className="flex min-h-8 flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                              <Told row={row} />
                              <ChapterCast chapter={row.work} cards={cast.byChapter.get(row.work.id)} className="-mr-2 ml-auto" />
                            </div>
                          </div>
                        </div>
                      )}
                    </Handle>
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
            <p className="text-xs leading-relaxed text-muted-foreground">Przeciągnij rozdział tam, gdzie się dzieje, albo przesuń go z menu. Kolejność rozdziałów w książce zostaje taka, jak w konspekcie.</p>
          </>
        )}
      </section>

      {view.unplaced.length > 0 && (
        <section aria-label="Poza osią czasu" className="flex flex-col gap-3">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Poza osią czasu <span className="tabular-nums">{view.unplaced.length}</span>
            </h2>
            {rows.length > 0 && view.unplaced.length > 1 && (
              <Button variant="outline" size="sm" onClick={() => save(withPlaced(view))}>
                <Plus data-icon="inline-start" /> Postaw wszystkie
              </Button>
            )}
          </div>
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {view.unplaced.map(({ work, number }) => (
              <li key={work.id} className="flex items-center gap-2 py-1.5 pr-2 pl-3">
                <span className="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{number}</span>
                <a href={href({ name: "work", workId: work.id })} className="line-clamp-2 min-w-0 flex-1 py-1 pl-1.5 font-serif leading-snug font-semibold [overflow-wrap:anywhere] hover:text-primary hover:underline">
                  {nameOf(work)}
                </a>
                <Button variant="outline" size="sm" className="shrink-0" onClick={() => save(withPlaced(view, new Set([work.id])))} aria-label={`Postaw na osi czasu: ${nameOf(work)}`}>
                  <Plus data-icon="inline-start" /> Na oś
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">Rozdział staje na osi obok sąsiadów z książki; potem przestaw go tam, gdzie się dzieje.</p>
        </section>
      )}
    </div>
  );
}

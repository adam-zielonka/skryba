import { DndContext, type DragEndEvent, KeyboardSensor, type Modifier, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, type SortingStrategy, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Aperture, ArrowDown, ArrowUp, BookOpenText, FileDown, FolderInput, GripVertical, Hourglass, LayoutGrid, List, MoreHorizontal, NotebookPen, Plus, ReplaceAll, Scissors, ScrollText, SpellCheck, Target, Trash2, Undo2 } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type Cast,
  type Library,
  type Manuscript,
  type ManuscriptItem,
  PAGE_CHARS,
  STATUSES,
  type ShelfView,
  type Work,
  type WorkRole,
  castOf,
  countChars,
  entryOf,
  excerpt,
  goalProgress,
  isBlankWork,
  manuscript,
  newId,
  outlineOf,
  parseBlocks,
  wordsOf,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useNarrow } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import { Blocks } from "../components/Blocks.tsx";
import { Page, PageHeader, StatusBadge, StatusMenu } from "../components/bits.tsx";
import { BookProgressButton } from "../components/BookProgress.tsx";
import { ChapterGoalDialog, ChapterGoalsNote, ChapterProgress } from "../components/chapter-goal.tsx";
import { MoveDialog } from "../components/shelf.tsx";
import { act, createWork, moveWorks, today } from "../lib/actions.ts";
import { closeBulk, openBulk, useBulk } from "../lib/bulk.ts";
import { useHold } from "../lib/busy.ts";
import { formatRelative, plural } from "../lib/history.ts";
import { STATUS_META, formatFullDate, formatNumber } from "../lib/meta.ts";
import { go, href } from "../lib/router.ts";
import { useVisitState } from "../lib/visit.ts";
import { sync } from "../sync.ts";
import { CheckStatus, CheckWindow } from "./BookCheck.tsx";
import { BookNotes, ChapterCast } from "./BookNotes.tsx";
import { BookTimeline } from "./BookTimeline.tsx";
import { CompileDialog } from "./Compile.tsx";
import { ShelfActions } from "./ShelfActions.tsx";
import { ReplaceWindow } from "./BookReplace.tsx";
import { SnapshotsWindow } from "./Snapshots.tsx";

type View = "outline" | "cards" | "read" | "timeline";
type Tab = "manuscript" | "notes" | "cut";

const VIEW_KEY = "skryba.book.view";

const itemId = (item: ManuscriptItem) => (item.type === "part" ? `part:${item.id}` : item.work.id);

/**
 * Lista po przestawieniu pozycji z miejsca `from` na `to`; `null`, gdy nie ma czego przestawiać.
 * Pozycja, która znikła w trakcie przeciągania (inne urządzenie wyrzuciło rozdział), ma indeks -1:
 * bez tego warunku przestawiłaby się ostatnia pozycja listy.
 */
export function reordered<T>(items: T[], from: number, to: number): T[] | null {
  return from >= 0 && from < items.length && to >= 0 && to < items.length && from !== to ? arrayMove(items, from, to) : null;
}

export function trash(work: Work): void {
  if (!act("work.trashed", { workId: work.id })) return;
  // Kosz nie pokazuje tekstu, w którym nic nie powstało, więc komunikat nie obiecuje jego przywrócenia.
  sync().notify(isBlankWork(work) ? "Pusty tekst został usunięty." : `„${work.title || "Bez tytułu"}” jest w koszu. Przywrócisz go w Ustawieniach.`);
}

/** Tekst, który po kliknięciu zamienia się w pole edycji. */
export function InlineEdit({ value, placeholder, label, multiline, className, maxLength, onSave }: { value: string; placeholder: string; label: string; multiline?: boolean; className?: string; maxLength?: number; onSave(value: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  // Wyjście „wstecz” nie zdejmuje fokusu z pola: to, co autor wpisał, zapisuje się, gdy pole znika.
  // Zamykana karta i aplikacja schowana w telefonie też go nie zdejmują, więc zapis idzie i wtedy;
  // pole zostaje otwarte, żeby po powrocie pisać dalej.
  const pending = useRef<((close?: boolean) => void) | undefined>(undefined);
  useEffect(() => {
    const keep = () => pending.current?.(false);
    const onHide = () => {
      if (document.visibilityState === "hidden") keep();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", keep);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", keep);
      pending.current?.();
    };
  }, []);
  // Dopóki w polu jest coś niezapisanego, aplikacja nie przeładowuje się sama.
  useHold(draft !== null && draft.trim() !== value);
  if (draft === null) {
    pending.current = undefined;
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setDraft(value)}
        className={cn(
          "-mx-1.5 block w-[calc(100%+0.75rem)] rounded-md px-1.5 py-0.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          !multiline && "pointer-coarse:py-2",
          !value && "text-ink-3 italic",
          className,
        )}
      >
        {value || placeholder}
      </button>
    );
  }
  const commit = (close = true) => {
    const next = draft.trim();
    if (close) {
      pending.current = undefined;
      setDraft(null);
    }
    if (next !== value) onSave(next);
  };
  pending.current = commit;
  const shared = {
    value: draft,
    "aria-label": label,
    placeholder,
    maxLength,
    autoFocus: true,
    onBlur: () => commit(),
    className: cn("-mx-1.5 block w-[calc(100%+0.75rem)] resize-none rounded-md border border-ring bg-background px-1.5 py-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/40", className, "pointer-coarse:text-base"),
  };
  return multiline ? (
    <textarea
      {...shared}
      rows={2}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") setDraft(null);
      }}
    />
  ) : (
    <input
      {...shared}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

export function Handle({ id, label, children, className }: { id: string; label: string; children(handle: ReactNode): ReactNode; className?: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, attributes: { roleDescription: "pozycja do przestawiania" } });
  const handle = (
    <button
      type="button"
      {...attributes}
      {...listeners}
      aria-label={label}
      title="Przeciągnij, aby zmienić kolejność"
      className="grid h-8 w-6 shrink-0 cursor-grab touch-none place-items-center rounded text-ink-3 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  );
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn(className, isDragging && "relative z-10 rounded-lg bg-popover shadow-lg ring-1 ring-border")}>
      {children(handle)}
    </li>
  );
}

/**
 * Kolejność pozycji listy i jej zmiana przeciąganiem (mysz, palec, klawiatura) albo z menu: to samo dla
 * konspektu, fiszek i osi czasu. `save` dostaje listę po przestawieniu i sam wie, gdzie ją zapisać.
 */
export function useListOrder<T>(items: T[], idOf: (item: T) => string, save: (next: T[]) => unknown) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const ids = items.map(idOf);
  const move = (from: number, to: number) => {
    const next = reordered(items, from, to);
    if (next) save(next);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  };
  const accessibility = {
    screenReaderInstructions: { draggable: "Aby przestawić pozycję, naciśnij spację, przesuń strzałkami i zatwierdź spacją. Escape anuluje." },
    announcements: {
      onDragStart: () => "Podniesiono pozycję.",
      onDragOver: ({ over }: { over: { id: string | number } | null }) => (over ? `Pozycja nad miejscem ${ids.indexOf(String(over.id)) + 1} z ${ids.length}.` : undefined),
      onDragEnd: ({ over }: { over: { id: string | number } | null }) => (over ? `Upuszczono na miejscu ${ids.indexOf(String(over.id)) + 1}.` : "Upuszczono."),
      onDragCancel: () => "Anulowano przestawianie.",
    },
  };
  return { sensors, ids, move, onDragEnd, accessibility };
}

/** Kolejność pozycji konspektu: to samo dla listy i dla fiszek. */
function useOutlineOrder(shelf: ShelfView, book: Manuscript) {
  const items = book.items;
  // Konspekt zapisuje się w całości, więc pozycje, których ta lista nie pokazuje (rozdział odłożony albo
  // w koszu, część dopisana tymczasem gdzie indziej), przechodzą do zapisu z bieżącego konspektu.
  const save = (next: ManuscriptItem[]) =>
    act("shelf.set", { shelf: shelf.name, outline: outlineOf(next, { items, outline: entryOf(sync().getState().library.shelves, shelf.name)?.outline ?? [] }) });
  return { items, save, ...useListOrder(items, itemId, save) };
}

function Outline({ shelf, book, cast }: { shelf: ShelfView; book: Manuscript; cast: Cast }) {
  const [moving, setMoving] = useState<Work | null>(null);
  // Okno celu pamięta tylko, którego rozdziału dotyczy: sam rozdział bierze z rękopisu przy każdym rysowaniu.
  const [aiming, setAiming] = useState<string | null>(null);
  const aimed = aiming === null ? undefined : book.items.find((item) => item.type === "chapter" && item.work.id === aiming);
  const [title, setTitle] = useState("");
  const { sensors, items, ids, save, move, onDragEnd, accessibility } = useOutlineOrder(shelf, book);

  /** Słowa części: suma rozdziałów aż do następnego nagłówka części. */
  const partWords = (index: number) => {
    let sum = 0;
    for (const item of items.slice(index + 1)) {
      if (item.type === "part") break;
      sum += wordsOf(item.work);
    }
    return sum;
  };

  const addChapter = (event: FormEvent) => {
    event.preventDefault();
    if (createWork(shelf.name, { title: title.trim() })) setTitle("");
  };
  const addPart = () => {
    if (save([...items, { type: "part", id: newId(), title: title.trim() || "Nowa część" }])) setTitle("");
  };

  return (
    <div className="flex flex-col gap-3">
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">
          Konspekt jest pusty. Wpisz poniżej tytuły rozdziałów — choćby robocze. Kolejność zmienisz przeciąganiem, a każdy rozdział dostanie własną historię zmian.
        </p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={accessibility} modifiers={[withinList]} autoScroll={CALM_SCROLL}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col divide-y rounded-xl border bg-card">
              {items.map((item, index) =>
                item.type === "part" ? (
                  <Handle key={itemId(item)} id={itemId(item)} label={`Przestaw część „${item.title}”`} className="bg-muted/60 first:rounded-t-xl last:rounded-b-xl">
                    {(handle) => (
                      <div className="flex items-center gap-1.5 py-1.5 pr-2 pl-1.5">
                        {handle}
                        <div className="min-w-0 flex-1 text-xs font-semibold tracking-wide uppercase">
                          <InlineEdit
                            value={item.title}
                            placeholder="Nazwa części"
                            label="Zmień nazwę części"
                            className="tracking-wide uppercase"
                            onSave={(next) => next && save(items.map((it) => (it === item ? { ...item, title: next } : it)))}
                          />
                        </div>
                        <span className="ml-1 shrink-0 text-xs text-muted-foreground tabular-nums">{formatNumber(partWords(index))} sł.</span>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Działania: część „${item.title}”`}>
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-52">
                            <DropdownMenuItem disabled={index === 0} onSelect={() => move(index, index - 1)}>
                              <ArrowUp /> Przesuń wyżej
                            </DropdownMenuItem>
                            <DropdownMenuItem disabled={index === items.length - 1} onSelect={() => move(index, index + 1)}>
                              <ArrowDown /> Przesuń niżej
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => save(items.filter((it) => it !== item))}>
                              <Trash2 /> Usuń nagłówek części
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                  </Handle>
                ) : (
                  <Handle key={itemId(item)} id={itemId(item)} label={`Przestaw rozdział ${item.number}`} className="first:rounded-t-xl last:rounded-b-xl">
                    {(handle) => (
                      <div className="py-2 pr-2 pl-1.5">
                        <div className="flex items-center gap-1.5">
                          {handle}
                          <span className="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{item.number}</span>
                          <a href={href({ name: "work", workId: item.work.id })} className="line-clamp-2 min-w-0 flex-1 py-1 pl-1.5 font-serif text-[1.0625rem] leading-snug font-semibold hover:text-primary hover:underline sm:line-clamp-1">
                            {item.work.title || "Bez tytułu"}
                          </a>
                          {item.work.goal ? (
                            <ChapterProgress work={item.work} goal={item.work.goal} bar className="shrink-0 px-1 text-xs text-muted-foreground max-sm:hidden" />
                          ) : (
                            <span className="px-1 text-xs text-muted-foreground tabular-nums max-sm:hidden">{formatNumber(wordsOf(item.work))} sł.</span>
                          )}
                          <StatusMenu work={item.work} compact dense />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon-sm" aria-label={`Działania: ${item.work.title || "rozdział bez tytułu"}`}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-52">
                              <DropdownMenuItem disabled={index === 0} onSelect={() => move(index, index - 1)}>
                                <ArrowUp /> Przesuń wyżej
                              </DropdownMenuItem>
                              <DropdownMenuItem disabled={index === items.length - 1} onSelect={() => move(index, index + 1)}>
                                <ArrowDown /> Przesuń niżej
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => setAiming(item.work.id)}>
                                <Target /> {item.work.goal ? "Zmień cel rozdziału…" : "Ustaw cel rozdziału…"}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => act("work.updated", { workId: item.work.id, role: "note" })}>
                                <NotebookPen /> Przenieś do notatek
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => act("work.updated", { workId: item.work.id, role: "cut" })}>
                                <Scissors /> Odłóż na bok
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setMoving(item.work)}>
                                <FolderInput /> Przenieś do innego zbioru…
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => trash(item.work)}>
                                <Trash2 /> Do kosza
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                        {/* Na telefonie w wierszu z tytułem nie ma miejsca na liczby: cel stoi pod nim. */}
                        {item.work.goal && <ChapterProgress work={item.work} goal={item.work.goal} className="block pr-2 pb-0.5 pl-[4.125rem] text-xs text-muted-foreground sm:hidden" />}
                        <div className="flex items-start gap-2 pr-2 pl-[4.125rem]">
                          <div className="min-w-0 flex-1">
                            <InlineEdit
                              multiline
                              value={item.work.synopsis ?? ""}
                              placeholder="Dodaj streszczenie: co się dzieje w tym rozdziale?"
                              label="Streszczenie rozdziału"
                              className="text-sm leading-relaxed text-muted-foreground"
                              onSave={(synopsis) => act("work.updated", { workId: item.work.id, synopsis })}
                            />
                          </div>
                          <ChapterCast chapter={item.work} cards={cast.byChapter.get(item.work.id)} className="-mr-2" />
                        </div>
                      </div>
                    )}
                  </Handle>
                ),
              )}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      <form onSubmit={addChapter} className="flex flex-wrap gap-2">
        <Input className="min-w-[min(100%,19rem)] flex-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Tytuł nowego rozdziału albo części" aria-label="Tytuł nowego rozdziału albo części" maxLength={300} />
        <Button type="submit">
          <Plus data-icon="inline-start" /> Dodaj rozdział
        </Button>
        <Button type="button" variant="outline" onClick={addPart}>
          Dodaj część
        </Button>
      </form>
      <p className="text-xs leading-relaxed text-muted-foreground">Enter dodaje rozdział i zostawia kursor w polu — tak najszybciej rozpiszesz cały konspekt. Części to nagłówki, które grupują rozdziały.</p>

      {aimed?.type === "chapter" && <ChapterGoalDialog key={aimed.work.id} work={aimed.work} number={aimed.number} onClose={() => setAiming(null)} />}
      {moving && (
        <MoveDialog
          count={1}
          from={shelf.name}
          onClose={() => setMoving(null)}
          onMove={(target) => {
            if (moveWorks([moving.id], target)) sync().notify(`Przeniesiono „${moving.title || "Bez tytułu"}” do „${target}”.`);
            setMoving(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Fiszki stoją w siatce przedzielonej nagłówkami części na całą szerokość, więc w trakcie przeciągania żadna
 * nie ustępuje miejsca: przesunięcie liczone z kolejności wysłałoby fiszkę w miejsce nagłówka. Pozycję, na którą
 * trafi upuszczona fiszka, pokazuje obramowanie.
 */
const stayPut: SortingStrategy = () => null;

/**
 * Fiszka w locie nie wychodzi poza listę. Bez tego, przeciągana palcem przy dolnej krawędzi ekranu, sama
 * wydłużała stronę, a przewijanie, które ma pomóc dojść do dalszych fiszek, nie miało końca. To samo dotyczy
 * wiersza konspektu i wiersza osi czasu, więc wszystkie trzy listy mają ten modyfikator.
 */
export const withinList: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) => {
  if (!draggingNodeRect || !containerNodeRect) return transform;
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, Math.min(low, high)), Math.max(low, high));
  return {
    ...transform,
    x: clamp(transform.x, containerNodeRect.left - draggingNodeRect.left, containerNodeRect.right - draggingNodeRect.right),
    y: clamp(transform.y, containerNodeRect.top - draggingNodeRect.top, containerNodeRect.bottom - draggingNodeRect.bottom),
  };
};

/** Lista przewija się dopiero przy samej krawędzi i spokojnie: pozycja w ręku jest wysoka, więc łatwo nią o krawędź zahaczyć. */
export const CALM_SCROLL = { threshold: { x: 0, y: 0.1 }, acceleration: 6 };

/** Nagłówek części wśród fiszek: sam się nie przesuwa, ale fiszkę można na niego upuścić (początek albo koniec części). */
function CardPart({ id, title }: { id: string; title: string }) {
  const { setNodeRef, isOver } = useSortable({ id, disabled: { draggable: true } });
  return (
    <li ref={setNodeRef} className={cn("col-span-full mt-2 rounded-md first:mt-0", isOver && "ring-2 ring-primary ring-offset-4 ring-offset-background")}>
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
    </li>
  );
}

function Card({ item, cast }: { item: Extract<ManuscriptItem, { type: "chapter" }>; cast: Cast }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging, isOver } = useSortable({ id: item.work.id, attributes: { roleDescription: "fiszka do przestawiania" } });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      // Fiszka w ręku nie bierze wyglądu spod kursora: jego półprzezroczyste tło pokazywałoby pod nią tekst sąsiadów.
      className={cn("card relative flex min-h-36 flex-col gap-2 p-3.5 transition-colors", isDragging ? "z-10 bg-popover shadow-lg ring-1 ring-border" : "hover:border-ring/60 hover:bg-accent/40", isOver && !isDragging && "ring-2 ring-primary")}
    >
      <p className="flex items-baseline gap-2">
        <span className="text-xs font-semibold text-muted-foreground tabular-nums">{item.number}</span>
        {/* Cała fiszka otwiera rozdział: odnośnik z tytułu jest rozciągnięty na nią, a uchwyt leży nad nim. */}
        <a href={href({ name: "work", workId: item.work.id })} className="min-w-0 flex-1 truncate font-serif font-semibold after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
          {item.work.title || "Bez tytułu"}
        </a>
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Przestaw rozdział ${item.number}`}
          title="Przeciągnij, aby zmienić kolejność"
          className="relative z-10 -my-1.5 -mr-1.5 grid h-8 w-6 shrink-0 cursor-grab touch-none place-items-center self-center rounded text-ink-3 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      </p>
      <p className={cn("line-clamp-4 flex-1 text-sm leading-relaxed", item.work.synopsis ? "text-foreground/85" : "text-ink-3 italic")}>{item.work.synopsis || excerpt(item.work.text, 160) || "Jeszcze nic tu nie ma."}</p>
      <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <StatusBadge status={item.work.status} />
        {/* Licznik leży nad odnośnikiem rozciągniętym na całą fiszkę, tak jak uchwyt. */}
        <ChapterCast chapter={item.work} cards={cast.byChapter.get(item.work.id)} className="relative z-10 -my-1.5 ml-auto" />
        {item.work.goal ? (
          <ChapterProgress work={item.work} goal={item.work.goal} className={cn("text-right", !cast.byChapter.has(item.work.id) && "ml-auto")} />
        ) : (
          <span className={cn("tabular-nums", !cast.byChapter.has(item.work.id) && "ml-auto")}>{formatNumber(wordsOf(item.work))} sł.</span>
        )}
      </p>
    </li>
  );
}

function Cards({ shelf, book, cast }: { shelf: ShelfView; book: Manuscript; cast: Cast }) {
  const { sensors, ids, onDragEnd, accessibility } = useOutlineOrder(shelf, book);
  if (book.items.length === 0) return <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Fiszki pojawią się, gdy dodasz rozdziały w konspekcie.</p>;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={accessibility} modifiers={[withinList]} autoScroll={CALM_SCROLL}>
      <SortableContext items={ids} strategy={stayPut}>
        {/* Fiszki stoją w miejscu, gdy jedna jest w ręku, więc po upuszczeniu przestawia je dopiero nowa kolejność.
            Przeglądarka, która trzyma wtedy w miejscu pierwszą widoczną fiszkę (kotwica przewijania), przesuwa
            widok o wysokość jednej, a upuszczona ląduje poza ekranem zamiast tam, gdzie była ramka. */}
        <ol className="grid grid-cols-1 gap-3 [overflow-anchor:none] sm:grid-cols-2 lg:grid-cols-3">
          {book.items.map((item) => (item.type === "part" ? <CardPart key={itemId(item)} id={itemId(item)} title={item.title} /> : <Card key={itemId(item)} item={item} cast={cast} />))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function Reading({ book }: { book: Manuscript }) {
  const parsed = useMemo(() => new Map(book.chapters.map((work) => [work.id, parseBlocks(work.text)])), [book]);
  if (book.chapters.length === 0) return <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Tu przeczytasz całą książkę jednym ciągiem, gdy pojawią się rozdziały.</p>;
  return (
    <article className="reading mx-auto w-full max-w-[42rem] rounded-xl border bg-card px-5 py-8 sm:px-10">
      {book.items.map((item) =>
        item.type === "part" ? (
          <h2 key={item.id} className="mt-14 mb-8 text-center text-sm font-semibold tracking-[0.2em] text-muted-foreground uppercase first:mt-0">
            {item.title}
          </h2>
        ) : (
          <section key={item.work.id} className="mb-12 last:mb-0">
            <h2 className="mb-4 font-serif text-xl leading-snug font-semibold">
              <a href={href({ name: "work", workId: item.work.id })} className="hover:text-primary hover:underline" title="Otwórz rozdział w edytorze">
                <span className="text-muted-foreground">{item.number}.</span> {item.work.title || "Bez tytułu"}
              </a>
            </h2>
            {(parsed.get(item.work.id)?.length ?? 0) > 0 ? (
              <Blocks blocks={parsed.get(item.work.id) ?? []} />
            ) : (
              // Rozdział z samymi uwagami na marginesie nie jest pusty dla autora, ale czytelnik nie zobaczy w nim nic.
              <p className="text-ink-3 italic">{item.work.text.trim() ? "W tym rozdziale są na razie same uwagi na marginesie." : "Ten rozdział jest jeszcze pusty."}</p>
            )}
          </section>
        ),
      )}
    </article>
  );
}

const SIDE: Record<Exclude<WorkRole, "manuscript">, { empty: string; add: string | null }> = {
  note: { empty: "Pozostałe notatki to wszystko, co nie jest tekstem książki ani kartą: zasady świata, research, luźne pomysły. Nie trafiają do złożonego pliku.", add: "Tytuł notatki, np. Zasady świata" },
  cut: { empty: "Tu lądują rozdziały i sceny, które wypadły z rękopisu, a szkoda je wyrzucić. W każdej chwili możesz je przywrócić.", add: null },
};

export function SideList({ shelf, works, role }: { shelf: ShelfView; works: Work[]; role: "note" | "cut" }) {
  const narrow = useNarrow();
  const [title, setTitle] = useState("");
  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = createWork(shelf.name, { title: title.trim(), role });
    if (id) go({ name: "work", workId: id });
  };
  return (
    <div className="flex flex-col gap-3">
      {works.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">{SIDE[role].empty}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {works.map((work) => (
            <li key={work.id} className="flex items-start gap-2 py-2 pr-2 pl-4">
              <a href={href({ name: "work", workId: work.id })} className="group min-w-0 flex-1 py-0.5">
                <span className="block truncate font-serif text-[1.0625rem] font-semibold group-hover:text-primary group-hover:underline">{work.title || "Bez tytułu"}</span>
                <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{excerpt(work.text, 180) || "Pusta kartka."}</span>
                <span className="mt-0.5 block text-xs text-ink-3">
                  {formatNumber(wordsOf(work))} sł. · zmiana {formatRelative(work.updatedAt)}
                </span>
              </a>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Działania: ${work.title || "tekst bez tytułu"}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, role: "manuscript" })}>
                    <Undo2 /> {role === "cut" ? "Przywróć do rękopisu" : "Przenieś do rękopisu"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, role: role === "cut" ? "note" : "cut" })}>
                    {role === "cut" ? <NotebookPen /> : <Scissors />} {role === "cut" ? "Przenieś do notatek" : "Odłóż na bok"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => trash(work)}>
                    <Trash2 /> Do kosza
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}
      {SIDE[role].add && (
        <form onSubmit={add} className="flex flex-wrap gap-2">
          <Input className="min-w-48 flex-1 sm:min-w-56" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={narrow ? "Tytuł notatki" : (SIDE[role].add ?? "")} aria-label="Tytuł nowej notatki" maxLength={300} />
          <Button type="submit">
            <Plus data-icon="inline-start" /> Nowa notatka
          </Button>
        </form>
      )}
    </div>
  );
}

function Stats({ shelf, book }: { shelf: ShelfView; book: Manuscript }) {
  const chars = book.chapters.reduce((sum, w) => sum + countChars(w.text), 0);
  const pages = Math.ceil(chars / PAGE_CHARS);
  const goal = shelf.meta?.goal;
  const progress = goal ? goalProgress(goal, book.words, today()) : null;
  const counts = STATUSES.map((status) => ({ status, count: book.chapters.filter((w) => w.status === status).length }));
  const unset = book.chapters.length - counts.reduce((sum, c) => sum + c.count, 0);
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <dl className="grid grid-cols-3 gap-3">
        {[
          { label: "Rozdziały", short: "Rozdziały", value: formatNumber(book.chapters.length) },
          { label: "Słowa", short: "Słowa", value: formatNumber(book.words) },
          { label: "Strony maszynopisu", short: "Strony", value: pages > 0 ? `ok. ${formatNumber(pages)}` : "—" },
        ].map((stat) => (
          <div key={stat.label} className="min-w-0">
            <dt className="truncate text-xs text-muted-foreground" title={stat.short === stat.label ? undefined : "Strona znormalizowana to 1800 znaków ze spacjami"}>
              <span className="sm:hidden">{stat.short}</span>
              <span className="max-sm:hidden">{stat.label}</span>
            </dt>
            <dd className="font-serif text-xl font-semibold tabular-nums sm:text-2xl">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {book.chapters.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label="Rozdziały według etapu pracy">
            {counts.map(({ status, count }) => count > 0 && <span key={status} style={{ width: `${(count / book.chapters.length) * 100}%`, background: STATUS_META[status].tint }} />)}
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {counts.map(({ status, count }) => (
              <span key={status} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: STATUS_META[status].tint }} aria-hidden /> {STATUS_META[status].label} <span className="tabular-nums">{count}</span>
              </span>
            ))}
            {unset > 0 && <span>bez etapu {unset}</span>}
          </p>
        </div>
      )}
      {progress && goal && (
        <div className="flex flex-col gap-1.5 border-t pt-3">
          <Progress value={progress.percent} aria-label={`Postęp do celu: ${progress.percent}%`} />
          <p className="text-xs leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">{progress.percent}%</span> z {formatNumber(goal.words)} słów
            {progress.remaining > 0 ? ` · zostało ${formatNumber(progress.remaining)}` : " · cel osiągnięty"}
            {goal.deadline && progress.daysLeft !== null && progress.remaining > 0 && (progress.perDay !== null ? ` · ${formatNumber(progress.perDay)} słów dziennie do ${formatFullDate(goal.deadline)}` : ` · termin minął ${formatFullDate(goal.deadline)}`)}
          </p>
          <ChapterGoalsNote book={book} bookGoal={goal.words} />
          <BookProgressButton shelf={shelf.name} goal={goal} />
        </div>
      )}
      {/* Książka bez własnego celu: cele rozdziałów nie mają się do czego odnosić, więc stoi sama ich suma. */}
      {!goal && <ChapterGoalsNote book={book} bookGoal={undefined} className="border-t pt-3" />}
    </div>
  );
}

export function BookView({ shelf, library }: { shelf: ShelfView; library: Library }) {
  const book = useMemo(() => manuscript(library, shelf.name), [library, shelf.name]);
  // Karty postaci i miejsc oraz to, gdzie ich nazwy padają w rękopisie: liczone raz dla wszystkich widoków książki.
  const cast = useMemo(() => castOf(book), [book]);
  // Zakładka należy do wizyty: notatka otwarta z „Notatek” prowadzi „wstecz” do notatek, nie do rękopisu.
  const [tab, setTab] = useVisitState<Tab>("zakladka", "manuscript");
  const [view, setViewState] = useState<View>(() => {
    const stored = localStorage.getItem(VIEW_KEY);
    return stored === "cards" || stored === "read" || stored === "timeline" ? stored : "outline";
  });
  const [compiling, setCompiling] = useState(false);
  const [snapshots, setSnapshots] = useState(false);
  const [replacing, setReplacing] = useState(false);
  // Okno korekty i spójności otwiera też komunikat spoza książki, więc jego stan jest poza widokiem.
  const checking = useBulk().dialog === shelf.name;
  const setView = (next: View) => {
    setViewState(next);
    localStorage.setItem(VIEW_KEY, next);
  };
  const meta = shelf.meta;

  return (
    <Page wide={tab === "manuscript" && view === "cards"}>
      <PageHeader
        back={{ name: "writing" }}
        kicker={
          <>
            <BookOpenText className="size-3.5" aria-hidden /> Książka{meta?.author ? ` · ${meta.author}` : ""}
          </>
        }
        title={shelf.name}
        description={[meta?.subtitle, meta?.description].filter(Boolean).join(" — ") || undefined}
        actions={
          <>
            <Button variant="outline" className="max-sm:hidden" onClick={() => setCompiling(true)}>
              <FileDown data-icon="inline-start" /> Złóż książkę
            </Button>
            <ShelfActions shelf={shelf}>
              <DropdownMenuItem className="sm:hidden" onSelect={() => setCompiling(true)}>
                <FileDown /> Złóż książkę
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSnapshots(true)}>
                <Aperture /> Migawki książki
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setReplacing(true)}>
                <ReplaceAll /> Znajdź i zamień w książce
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openBulk(shelf.name)}>
                <SpellCheck /> Korekta i spójność
              </DropdownMenuItem>
            </ShelfActions>
          </>
        }
      >
        <Stats shelf={shelf} book={book} />
      </PageHeader>

      <CheckStatus shelf={shelf.name} />
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="gap-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <TabsList>
            <TabsTrigger value="manuscript">
              Rękopis <span className="text-xs text-muted-foreground tabular-nums">{book.chapters.length}</span>
            </TabsTrigger>
            <TabsTrigger value="notes">
              Notatki <span className="text-xs text-muted-foreground tabular-nums">{book.notes.length}</span>
            </TabsTrigger>
            <TabsTrigger value="cut">
              Odłożone <span className="text-xs text-muted-foreground tabular-nums">{book.cut.length}</span>
            </TabsTrigger>
          </TabsList>
          {tab === "manuscript" && (
            <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(value) => value && setView(value as View)} aria-label="Widok rękopisu">
              <ToggleGroupItem value="outline" aria-label="Konspekt">
                <List /> <span className="max-sm:hidden">Konspekt</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="cards" aria-label="Fiszki">
                <LayoutGrid /> <span className="max-sm:hidden">Fiszki</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="read" aria-label="Całość">
                <ScrollText /> <span className="max-sm:hidden">Całość</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="timeline" aria-label="Oś czasu">
                <Hourglass /> <span className="max-sm:hidden">Oś czasu</span>
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        <TabsContent value="manuscript">
          {view === "outline" && <Outline shelf={shelf} book={book} cast={cast} />}
          {view === "cards" && <Cards shelf={shelf} book={book} cast={cast} />}
          {view === "read" && <Reading book={book} />}
          {view === "timeline" && <BookTimeline shelf={shelf} book={book} cast={cast} />}
        </TabsContent>
        <TabsContent value="notes">
          <BookNotes shelf={shelf} cast={cast} />
        </TabsContent>
        <TabsContent value="cut">
          <SideList shelf={shelf} works={book.cut} role="cut" />
        </TabsContent>
      </Tabs>

      {compiling && <CompileDialog target={{ kind: "book", shelf, book }} onClose={() => setCompiling(false)} />}
      {snapshots && <SnapshotsWindow shelf={shelf} library={library} onClose={() => setSnapshots(false)} />}
      {replacing && <ReplaceWindow shelf={shelf} library={library} onClose={() => setReplacing(false)} />}
      {checking && <CheckWindow shelf={shelf} library={library} onClose={closeBulk} />}
    </Page>
  );
}

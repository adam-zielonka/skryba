import { ChevronDown, MapPin, MoreHorizontal, NotebookPen, Plus, Scissors, Trash2, UserRound } from "lucide-react";
import { type FormEvent, useState } from "react";
import { type CardChapter, type CardKind, type CardView, type Cast, type ChapterCard, type ShelfView, type Work } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useNarrow } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import { ALIAS_BOUNDS, aliasesFrom } from "../components/CardFields.tsx";
import { act, createWork } from "../lib/actions.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { go, href } from "../lib/router.ts";
import { sync } from "../sync.ts";
import { InlineEdit, SideList, trash } from "./Book.tsx";

/** Słowa, którymi widok mówi o karcie danego rodzaju. */
export const CARD_TEXT: Record<CardKind, { section: string; add: string; field: string; hint: string; short: string; describe: string; describeLabel: string; aliases: string; aliasesShort: string; empty: string; other: CardKind; turn: string }> = {
  character: {
    section: "Postaci",
    add: "Nowa postać",
    field: "Nazwa nowej postaci",
    hint: "Imię postaci, np. Witold",
    short: "Imię postaci",
    describe: "Dodaj opis: kim jest ta postać?",
    describeLabel: "Opis postaci",
    aliases: "dodaj przezwisko, nazwisko",
    aliasesShort: "dodaj przezwisko",
    empty: "Karta postaci to notatka z imieniem w tytule. Przy każdej widać, w których rozdziałach rękopisu to imię pada — także w odmianie.",
    other: "place",
    turn: "Zmień w kartę miejsca",
  },
  place: {
    section: "Miejsca",
    add: "Nowe miejsce",
    field: "Nazwa nowego miejsca",
    hint: "Nazwa miejsca, np. Dworzec",
    short: "Nazwa miejsca",
    describe: "Dodaj opis: co to za miejsce?",
    describeLabel: "Opis miejsca",
    aliases: "dodaj inną nazwę, skrót",
    aliasesShort: "dodaj inną nazwę",
    empty: "Karta miejsca to notatka z nazwą w tytule. Przy każdej widać, w których rozdziałach rękopisu ta nazwa pada — także w odmianie.",
    other: "character",
    turn: "Zmień w kartę postaci",
  },
};

const times = (count: number) => plural(count, "raz", "razy", "razy");
const chapterName = (work: Work) => work.title || "Bez tytułu";

function saveAliases(work: Work, field: string): void {
  const { aliases, cut } = aliasesFrom(field);
  if (act("work.updated", { workId: work.id, aliases }) && cut) sync().notify(`${ALIAS_BOUNDS} Zapisane zostało tyle, ile się zmieściło.`);
}

/** Otwiera rozdział tam, gdzie nazwa z karty pada w nim pierwszy raz. */
const placeIn = (chapter: Work, at: number) => ({ name: "work", workId: chapter.id, at }) as const;

function ChapterLink({ chapter }: { chapter: CardChapter }) {
  return (
    <a href={href(placeIn(chapter.work, chapter.at))} title="Otwórz rozdział w pierwszym takim miejscu" className="font-medium text-foreground underline-offset-2 hover:text-primary hover:underline">
      {chapter.number}. {chapterName(chapter.work)}
    </a>
  );
}

/** Gdzie w rękopisie pada nazwa z karty. */
function Appearances({ view }: { view: CardView }) {
  const name = view.work.title || view.names[0] || "";
  if (view.names.length === 0) return <p className="text-sm leading-relaxed text-ink-3">Karta nie ma jeszcze nazwy. Nadaj jej tytuł, a pokaże, gdzie ta nazwa pada w rękopisie.</p>;
  const first = view.chapters[0];
  const last = view.chapters.at(-1);
  return (
    <div className="flex flex-col gap-1 text-sm leading-relaxed text-muted-foreground">
      {!first || !last ? (
        // Nazwa pisana na karcie wielką literą, a w rękopisie tylko małą: „nie pada” byłoby nieprawdą.
        <p>{view.lower.length > 0 ? "Pisane wielką literą nie pada w rękopisie." : "Nie pada jeszcze w rękopisie."}</p>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              W rękopisie: <span className="font-medium text-foreground">{times(view.total)}</span> w {view.chapters.length} {pluralForm(view.chapters.length, "rozdziale", "rozdziałach", "rozdziałach")}
            </span>
            {view.chapters.length > 2 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" aria-label={`Rozdziały, w których pada „${name}”`}>
                    Rozdziały <ChevronDown data-icon="inline-end" className="opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-auto max-w-[min(22rem,calc(100vw-1rem))] min-w-56">
                  <DropdownMenuLabel className="text-xs">Pokaż w rozdziale</DropdownMenuLabel>
                  {view.chapters.map((chapter) => (
                    <DropdownMenuItem key={chapter.work.id} onSelect={() => go(placeIn(chapter.work, chapter.at))}>
                      <span className="min-w-0 flex-1 truncate">
                        {chapter.number}. {chapterName(chapter.work)}
                      </span>
                      <span className="shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{times(chapter.count)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </p>
          {first === last ? (
            <p>
              Rozdział: <ChapterLink chapter={first} />
            </p>
          ) : (
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Pierwszy raz: <ChapterLink chapter={first} />
              </span>
              <span>
                Ostatni raz: <ChapterLink chapter={last} />
              </span>
            </p>
          )}
        </>
      )}
      {view.lower.map(({ name: lower, count }) => (
        // Nazwa z karty pisana wielką literą, a w rękopisie stoi też małą: karta sama tego nie rozstrzyga,
        // bo „Róża” to imię, a „róża” kwiat. Autor dopisuje nazwę małą literą jednym naciśnięciem.
        <p key={lower} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            Małą literą („{lower}”) pada {first ? "jeszcze " : ""}
            {times(count)}.
          </span>
          <Button variant="outline" size="sm" onClick={() => saveAliases(view.work, [...(view.work.aliases ?? []), lower].join(", "))} aria-label={`Licz także „${lower}” pisane małą literą`}>
            <Plus data-icon="inline-start" /> Licz także te
          </Button>
        </p>
      ))}
    </div>
  );
}

function CardRow({ view }: { view: CardView }) {
  const text = CARD_TEXT[view.kind];
  const narrow = useNarrow();
  const work = view.work;
  return (
    <li className="flex items-start gap-2 py-2.5 pr-2 pl-4">
      {/* Słowo bez odstępów (inna nazwa, opis, tytuł rozdziału) łamie się w karcie, zamiast rozpychać stronę na telefonie. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
        <a href={href({ name: "work", workId: work.id })} className={cn("block truncate py-0.5 font-serif text-[1.0625rem] font-semibold hover:text-primary hover:underline", !work.title && "text-ink-3 italic")}>
          {work.title || "Bez nazwy"}
        </a>
        <InlineEdit multiline value={work.synopsis ?? ""} placeholder={text.describe} label={text.describeLabel} className="text-sm leading-relaxed text-foreground/85" onSave={(synopsis) => act("work.updated", { workId: work.id, synopsis })} />
        <div className="flex items-baseline gap-1.5 text-sm leading-relaxed text-muted-foreground">
          <span className="shrink-0">Inne nazwy:</span>
          <div className="min-w-0 flex-1">
            <InlineEdit value={(work.aliases ?? []).join(", ")} placeholder={narrow ? text.aliasesShort : text.aliases} label="Inne nazwy" className="text-sm leading-relaxed" onSave={(field) => saveAliases(work, field)} />
          </div>
        </div>
        <Appearances view={view} />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Działania: ${work.title || "karta bez nazwy"}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, card: text.other })}>
            {text.other === "place" ? <MapPin /> : <UserRound />} {text.turn}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, card: null })}>
            <NotebookPen /> Zmień w zwykłą notatkę
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, role: "cut" })}>
            <Scissors /> Odłóż na bok
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => trash(work)}>
            <Trash2 /> Do kosza
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function CardSection({ shelf, kind, cards }: { shelf: ShelfView; kind: CardKind; cards: CardView[] }) {
  const text = CARD_TEXT[kind];
  const narrow = useNarrow();
  const [name, setName] = useState("");
  const add = (event: FormEvent) => {
    event.preventDefault();
    const title = name.trim();
    const id = createWork(shelf.name, { title, role: "note", card: kind });
    if (!id) return;
    // Karta z nazwą staje na liście, a kursor zostaje w polu: tak najszybciej wpisuje się całą obsadę.
    // Bez nazwy otwiera się od razu, żeby było gdzie ją wpisać; opuszczona pusta znika jak pusta notatka.
    if (title) setName("");
    else go({ name: "work", workId: id });
  };
  return (
    <section aria-label={text.section} className="flex flex-col gap-3">
      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {text.section} <span className="tabular-nums">{cards.length}</span>
      </h2>
      {cards.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">{text.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {cards.map((view) => (
            <CardRow key={view.work.id} view={view} />
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <Input className="min-w-48 flex-1 sm:min-w-56" value={name} onChange={(e) => setName(e.target.value)} placeholder={narrow ? text.short : text.hint} aria-label={text.field} maxLength={300} />
        <Button type="submit">
          <Plus data-icon="inline-start" /> {text.add}
        </Button>
      </form>
    </section>
  );
}

/** Zakładka „Notatki” książki: karty postaci, karty miejsc, a po nich pozostałe notatki. */
export function BookNotes({ shelf, cast }: { shelf: ShelfView; cast: Cast }) {
  return (
    <div className="flex flex-col gap-8">
      <CardSection shelf={shelf} kind="character" cards={cast.characters} />
      <CardSection shelf={shelf} kind="place" cards={cast.places} />
      <section aria-label="Pozostałe notatki" className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Pozostałe notatki <span className="tabular-nums">{cast.notes.length}</span>
        </h2>
        <SideList shelf={shelf} works={cast.notes} role="note" />
      </section>
    </div>
  );
}

const byKind = (cards: readonly ChapterCard[], kind: CardKind) => cards.filter((card) => card.kind === kind);

/** Ile postaci i miejsc pada w rozdziale, słowami: „2 postacie, 1 miejsce”. */
export function castSummary(cards: readonly ChapterCard[]): string {
  const characters = byKind(cards, "character").length;
  const places = byKind(cards, "place").length;
  return [characters > 0 ? plural(characters, "postać", "postacie", "postaci") : "", places > 0 ? plural(places, "miejsce", "miejsca", "miejsc") : ""].filter(Boolean).join(", ");
}

/**
 * Postaci i miejsca jednego rozdziału: licznik, który otwiera listę. Na fiszce i w wierszu konspektu
 * nie ma miejsca na nazwy, zwłaszcza na telefonie; rozdział bez żadnej karty nie dostaje nic.
 */
export function ChapterCast({ chapter, cards, className }: { chapter: Work; cards: readonly ChapterCard[] | undefined; className?: string }) {
  if (!cards || cards.length === 0) return null;
  const groups = (["character", "place"] as const).map((kind) => ({ kind, cards: byKind(cards, kind) })).filter((group) => group.cards.length > 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("gap-2 px-2 text-xs font-medium text-muted-foreground tabular-nums", className)} aria-label={`W rozdziale „${chapterName(chapter)}”: ${castSummary(cards)}`} title="Postaci i miejsca w tym rozdziale">
          {groups.map(({ kind, cards: group }) => (
            <span key={kind} className="inline-flex items-center gap-1">
              {kind === "character" ? <UserRound aria-hidden /> : <MapPin aria-hidden />}
              {group.length}
            </span>
          ))}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-[min(20rem,calc(100vw-1rem))] min-w-52">
        {groups.map(({ kind, cards: group }, index) => (
          <div key={kind} role="group" aria-label={CARD_TEXT[kind].section}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs tracking-wide uppercase">{CARD_TEXT[kind].section}</DropdownMenuLabel>
            {group.map(({ card, count, at }) => (
              <DropdownMenuItem key={card.id} onSelect={() => go(placeIn(chapter, at))} title="Otwórz rozdział w pierwszym takim miejscu">
                <span className="min-w-0 flex-1 truncate">{card.title || "Bez nazwy"}</span>
                <span className="shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{times(count)}</span>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

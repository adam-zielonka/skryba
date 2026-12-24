import { Check } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { type Manuscript, type Work, type WorkLimit, chapterGoalState, chapterGoals, limitState, wordsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { act } from "../lib/actions.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";
import { ofWords, wordsCount } from "./goals.tsx";
import { LimitMeter } from "./limit.tsx";
import { Modal } from "./ui.tsx";

/** Cel tak, jak wpisuje go autor: sama liczba słów. */
export const goalText = (goal: number | undefined): string => (goal ? String(goal) : "");

/**
 * Cel z pola formularza; puste pole to brak celu. Liczby tu nikt nie ocenia: robi to `validate`, które odmawia
 * z powodem, więc autor dowiaduje się, co jest nie tak (zero, ułamek, liczba ponad miarę).
 */
export function parseGoal(text: string): number | null {
  const digits = text.replace(/\s/g, "").replace(",", ".");
  return digits === "" ? null : Number(digits);
}

/** Do pola celu wchodzą cyfry, odstęp między tysiącami i przecinek, o którym `validate` powie, że tu nie pasuje. */
export const goalTyped = (text: string): string => text.replace(/[^\d\s,.]/g, "");

/** Krótki pasek przy liczbach: tylko podkreśla to, co mówią słowa, więc czytnik ekranu go pomija. */
function Bar({ percent, className }: { percent: number; className?: string }) {
  return (
    <span className={cn("mr-2 inline-block h-1 w-12 overflow-hidden rounded-full bg-muted align-middle", className)} aria-hidden>
      <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </span>
  );
}

/** „cel osiągnięty” ze znakiem: słowa niosą wiadomość, znak i kolor tylko ją podkreślają. */
function Reached() {
  return (
    <span className="font-medium whitespace-nowrap text-foreground">
      <Check className="mr-0.5 inline size-3.5 align-[-0.2em] text-add" aria-hidden />
      cel osiągnięty
    </span>
  );
}

/**
 * Postęp rozdziału wobec jego celu, do wiersza konspektu i na fiszkę: „1240 z 3000 słów”, a gdy rozdział
 * doszedł do celu — „cel osiągnięty · 3120 z 3000 słów”. Rozdział bez celu tego elementu nie dostaje.
 */
export function ChapterProgress({ work, goal, bar, className }: { work: Work; goal: number; /** Pasek obok liczb, tam gdzie jest na niego miejsce. */ bar?: boolean; className?: string }) {
  const state = chapterGoalState(goal, wordsOf(work));
  return (
    <span className={cn("tabular-nums", className)} data-testid="chapter-goal" {...(state.reached ? { "data-reached": "" } : {})}>
      {state.reached ? (
        <>
          <Reached /> ·{" "}
        </>
      ) : (
        bar && <Bar percent={state.percent} />
      )}
      <span className="whitespace-nowrap">
        {formatNumber(state.words)} z {ofWords(state.goal)}
      </span>
    </span>
  );
}

/**
 * Stopka edytora dla rozdziału z celem. Tekst może mieć i cel, i limit, ale stopka mierzy naraz tylko do jednego:
 * ułamek „X z Y” należy do celu, dopóki rozdział do niego idzie, a do limitu, gdy cel jest już osiągnięty albo limit
 * przekroczony. Druga miara jest wtedy krótkim dopiskiem („do limitu 880”, „cel osiągnięty”), nie drugim postępem.
 * Pozostałe liczniki stoją dalej, tam gdzie jest na nie miejsce, tak jak przy samym limicie.
 */
export function ChapterMeter({ goal, limit, words, chars, pages }: { goal: number; limit: WorkLimit | undefined; words: number; chars: number; /** Objętość w stronach, już słowami, albo pusty napis. */ pages: string }) {
  const aim = chapterGoalState(goal, words);
  const cap = limit ? limitState(limit, { words, chars }) : null;
  // Limit prowadzi, gdy jest przekroczony (to pilniejsze niż cel) albo gdy cel jest już za autorem.
  const capFirst = limit !== undefined && cap !== null && (cap.over > 0 || aim.reached);
  const others = (unit: "words" | "chars"): ReactNode => (
    <span className="max-sm:hidden">
      {" "}
      · {unit === "words" ? `${formatNumber(chars)} ${pluralForm(chars, "znak", "znaki", "znaków")}` : wordsCount(words)}
      {pages && <> · {pages}</>}
    </span>
  );
  if (capFirst) {
    return (
      <span data-testid="chapter-meter">
        <LimitMeter limit={limit} words={words} chars={chars} /> <span className="whitespace-nowrap">· {aim.reached ? <Reached /> : `do celu ${wordsCount(aim.left)}`}</span>
        {others(cap.unit)}
      </span>
    );
  }
  return (
    <span data-testid="chapter-meter">
      <span className="whitespace-nowrap">
        <Bar percent={aim.percent} className="max-sm:hidden" />
        {formatNumber(aim.words)} z {ofWords(aim.goal)}
      </span>{" "}
      <span className="whitespace-nowrap">· {aim.reached ? <Reached /> : `do celu ${formatNumber(aim.left)}`}</span>
      {cap && (
        <>
          {" "}
          <span className="whitespace-nowrap">
            · {cap.left === 0 ? "limit pełny" : `do limitu ${formatNumber(cap.left)}${cap.unit === "chars" ? ` ${pluralForm(cap.left, "znak", "znaki", "znaków")}` : ""}`}
          </span>
        </>
      )}
      {others("words")}
    </span>
  );
}

/** Pole celu w „Szczegółach tekstu”: stoi tylko przy rozdziale rękopisu, obok jego miejsca w książce. */
export function ChapterGoalField({ value, onChange }: { value: string; onChange(value: string): void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="work-goal">Cel rozdziału (słowa)</Label>
      {/* Pole tekstowe, jak przy limicie: puste znosi cel, a liczbę ocenia biblioteka i mówi, co jest nie tak. */}
      <Input id="work-goal" inputMode="numeric" value={value} onChange={(event) => onChange(goalTyped(event.target.value))} placeholder="np. 3000" className="tabular-nums" />
    </div>
  );
}

/**
 * Cel jednego rozdziału prosto z konspektu: jedno pole, Enter zapisuje. Okno dostaje rozdział z biblioteki przy
 * każdym rysowaniu, więc gdy zniknie on z rękopisu na innym urządzeniu, widok książki po prostu przestaje je rysować.
 */
export function ChapterGoalDialog({ work, number, onClose }: { work: Work; number: number; onClose(): void }) {
  const [initial] = useState(() => work.goal);
  const [typed, setTyped] = useState(() => goalText(initial));
  const words = wordsOf(work);
  const set = (goal: number | null) => {
    // Bez zmiany okno tylko się zamyka: puste zdarzenie nie trafia do dziennika.
    if ((goal ?? undefined) === initial || act("work.updated", { workId: work.id, goal })) onClose();
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    set(parseGoal(typed));
  };
  return (
    <Modal title="Cel rozdziału" description={`${number}. ${work.title || "Bez tytułu"}`} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chapter-goal">Ile słów ma mieć ten rozdział</Label>
          <Input id="chapter-goal" inputMode="numeric" value={typed} onChange={(event) => setTyped(goalTyped(event.target.value))} placeholder="np. 3000" className="tabular-nums" autoFocus />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Teraz rozdział ma {wordsCount(words)}. Cel niczego nie blokuje: konspekt, fiszka i stopka edytora mówią tylko, ile już jest. Puste pole znosi cel.
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {initial !== undefined && (
            <Button type="button" variant="outline" className="mr-auto" onClick={() => set(null)}>
              Usuń cel
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit">Zapisz</Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Cele rozdziałów razem, pod postępem książki: ile słów zapowiadają wobec celu książki, ile z nich jest już
 * osiągniętych i ile rozdziałów celu nie ma. Tylko informacja. Książka, w której żaden rozdział nie ma celu,
 * nie dostaje tu nic.
 */
export function ChapterGoalsNote({ book, bookGoal, className }: { book: Manuscript; bookGoal: number | undefined; className?: string }) {
  const sum = chapterGoals(book.chapters);
  if (sum.set === 0) return null;
  const against =
    bookGoal === undefined
      ? `razem ${wordsCount(sum.words)}`
      : sum.words <= bookGoal
        ? `${formatNumber(sum.words)} z ${ofWords(bookGoal)} książki`
        : `${wordsCount(sum.words)}, o ${formatNumber(sum.words - bookGoal)} więcej niż cel książki (${formatNumber(bookGoal)})`;
  return (
    <p className={cn("text-xs leading-relaxed text-muted-foreground", className)} data-testid="chapter-goals">
      Cele rozdziałów: {against} · osiągnięte: {sum.reached} z {sum.set}
      {sum.unset > 0 && ` · bez celu: ${plural(sum.unset, "rozdział", "rozdziały", "rozdziałów")}`}
    </p>
  );
}

import { useEffect, useSyncExternalStore } from "react";
import { LIBRARY_CONVERSATION_LIMITS, type LibraryAnswer, type LibraryExchange, MAX_CARRIED_SOURCES, MAX_LIBRARY_QUESTION, conversationWindow } from "@skryba/core";
import { type Sync, sync } from "../sync.ts";
import { assistantName } from "./assistant.ts";
import { hold } from "./busy.ts";
import { go } from "./router.ts";

/**
 * Rozmowa z Claude o całej bibliotece. Żyje poza oknem wyszukiwania: źródło odpowiedzi otwiera tekst
 * i zamyka okno, a po powrocie autor ma zastać rozmowę, żeby móc dopytać o to, co właśnie sprawdził.
 * Istnieje tylko w pamięci tej karty: kończy ją autor (zamknięcie odpowiedzi, nowe pytanie z pola
 * szukania) albo przeładowanie strony. Nic z niej nie trafia do dziennika zdarzeń ani na dysk.
 *
 * Pytanie z pola szukania zaczyna rozmowę od nowa, a to pole jest pierwszym, w które autor pisze, także
 * wtedy, gdy chciał dopytać. Rozmowa, która ustąpiła nowemu pytaniu albo została zamknięta, czeka więc
 * w `previous` i da się ją przywrócić, dopóki autor nie pociągnie nowej dalej.
 */

/** Jedna wymiana rozmowy, tak jak pokazuje ją okno wyszukiwania. */
export interface LibraryTurn {
  id: number;
  question: string;
  reply: LibraryAnswer;
  /** Odpowiedź nie uwzględnia wcześniejszej rozmowy: serwer jest sprzed dopytań i jej nie przekazał. */
  alone: boolean;
  /** Czyj model odpowiedział: „Claude” albo „GPT”. */
  by: string;
  /** Tekst, który autor założył z tej odpowiedzi. */
  noteId?: string;
}

export interface LibraryTalk {
  turns: LibraryTurn[];
  /** Pytanie, na które Claude właśnie odpowiada. */
  pending: string | null;
  /** Ostatnie pytanie, które zostało bez odpowiedzi. */
  failed: { question: string; error: string } | null;
  /** Dopytanie w trakcie wpisywania. */
  draft: string;
  /** Rozmowa sprzed nowego pytania albo sprzed zamknięcia, którą da się jeszcze przywrócić. */
  previous: LibraryTurn[] | null;
}

const EMPTY: LibraryTalk = { turns: [], pending: null, failed: null, draft: "", previous: null };
const emptyAnswer = (by: string) => `${by} nie dał odpowiedzi na to pytanie. Spróbuj zadać je inaczej.`;

/** Biblioteka, do której rozmowa należy: inne połączenie (inny serwer, następny test) zaczyna od pustej. */
let owner: Sync | null = null;
let state: LibraryTalk = EMPTY;
/** Numer rozmowy: odpowiedź na pytanie z rozmowy, którą autor tymczasem zamknął albo zastąpił, jest pomijana. */
let generation = 0;
let nextId = 1;
/** Ile otwartych okien wyszukiwania pokazuje rozmowę; bez żadnego o odpowiedzi mówi komunikat. */
let watchers = 0;
const listeners = new Set<() => void>();

function current(): LibraryTalk {
  const now = sync();
  if (owner !== now) {
    owner = now;
    state = EMPTY;
    generation++;
  }
  return state;
}

function set(next: LibraryTalk): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Rozmowa dla okna wyszukiwania; okno zgłasza przy tym, że ją pokazuje. */
export function useLibraryTalk(): LibraryTalk {
  useEffect(() => {
    watchers++;
    return () => {
      watchers--;
    };
  }, []);
  return useSyncExternalStore(subscribe, current);
}

/** Wymiana w postaci, w jakiej idzie z dopytaniem: pytanie, odpowiedź i miejsca źródeł, bez treści tekstów. */
const exchangeOf = (turn: LibraryTurn): LibraryExchange => ({
  question: turn.question,
  answer: turn.reply.answer,
  sources: turn.reply.sources.slice(0, MAX_CARRIED_SOURCES).map(({ workId, at }) => ({ workId, at })),
});

/** Ile z rozmowy pójdzie do Claude z następnym pytaniem; okno mówi autorowi, czego już nie będzie. */
export function librarySent(turns: readonly LibraryTurn[]) {
  return conversationWindow(turns.map(exchangeOf), LIBRARY_CONVERSATION_LIMITS);
}

type Outcome = { reply: LibraryAnswer } | { error: string };

/**
 * Zadaje pytanie. `fresh` zaczyna nową rozmowę (pytanie z pola szukania); bez niego to dopytanie,
 * z którym idzie wcześniejsza część rozmowy. `shelves` zawęża szukanie do zbiorów.
 */
export function askLibraryTalk(question: string, shelves: string[] | null, fresh: boolean): void {
  const talk = current();
  const asked = question.trim().slice(0, MAX_LIBRARY_QUESTION);
  if (!asked || talk.pending !== null) return;
  const turns = fresh ? [] : talk.turns;
  const earlier = librarySent(turns).kept;
  if (fresh) generation++;
  const mine = generation;
  const session = owner;
  const by = assistantName("library");
  // Nowe pytanie odkłada rozmowę, którą zastępuje; dopytanie przesądza, że autor zostaje przy obecnej.
  const previous = !fresh ? null : talk.turns.length > 0 ? talk.turns : talk.previous;
  // Pytanie w drodze istnieje tylko w tej karcie: aplikacja nie przeładowuje się pod nim sama.
  const release = hold();
  set({ turns, pending: asked, failed: null, draft: fresh ? "" : talk.draft.trim() === asked ? "" : talk.draft, previous });
  void sync()
    .backend.askLibrary(asked, shelves, earlier)
    .then<Outcome, Outcome>(
      (reply) => (reply.answer.trim() ? { reply: { ...reply, answer: reply.answer.trim() } } : { error: emptyAnswer(by) }),
      (error: unknown) => ({ error: error instanceof Error ? error.message : "Coś poszło nie tak." }),
    )
    .then((outcome) => {
      release();
      // Autor zamknął tę rozmowę albo zaczął następną: odpowiedź nie ma już dokąd trafić.
      if (generation !== mine || owner !== session) return;
      if ("error" in outcome) {
        // Dopytanie wraca do pola, chyba że autor zaczął już pisać następne.
        set({ ...state, pending: null, failed: { question: asked, error: outcome.error }, draft: fresh || state.draft.trim() ? state.draft : asked });
      } else {
        const turn: LibraryTurn = { id: nextId++, question: asked, reply: outcome.reply, alone: earlier.length > 0 && (outcome.reply.earlier ?? 0) === 0, by };
        set({ ...state, pending: null, turns: [...state.turns, turn] });
      }
      if (watchers > 0) return;
      sync().notify({
        text: "error" in outcome ? "Pytanie do biblioteki zostało bez odpowiedzi." : `${by} odpowiedział na pytanie do biblioteki.`,
        action: { label: "Pokaż", run: () => go({ name: "search" }) },
      });
    });
}

export function setLibraryDraft(draft: string): void {
  const talk = current();
  if (talk.draft !== draft) set({ ...talk, draft });
}

/**
 * Autor zamyka rozmowę: znika z okna, a odpowiedź, która jest jeszcze w drodze, zostanie pominięta.
 * Rozmowę z odpowiedziami da się przywrócić z komunikatu, bo zamknięcie to jedno naciśnięcie.
 */
export function closeLibraryTalk(): void {
  const talk = current();
  generation++;
  const previous = talk.turns.length > 0 ? talk.turns : talk.previous;
  set({ ...EMPTY, previous });
  if (talk.turns.length > 0) sync().notify({ text: "Rozmowa z biblioteką zamknięta.", action: { label: "Przywróć", run: restoreLibraryTalk } });
}

/**
 * Wraca do rozmowy sprzed nowego pytania albo sprzed zamknięcia. Obecna, jeśli ma odpowiedzi, zajmuje
 * jej miejsce i też da się do niej wrócić; pytanie, które zostało bez odpowiedzi albo jest jeszcze
 * w drodze, trafia do pola dopytania, bo najpewniej miało być dopytaniem.
 */
export function restoreLibraryTalk(): void {
  const talk = current();
  if (!talk.previous) return;
  generation++;
  const stray = talk.pending ?? talk.failed?.question ?? "";
  set({ turns: talk.previous, previous: talk.turns.length > 0 ? talk.turns : null, pending: null, failed: null, draft: talk.draft.trim() ? talk.draft : stray });
}

/** Odpowiedź została zachowana jako notatka. */
export function keptLibraryAnswer(turnId: number, noteId: string): void {
  const talk = current();
  set({ ...talk, turns: talk.turns.map((turn) => (turn.id === turnId ? { ...turn, noteId } : turn)) });
}

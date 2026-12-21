import type { OutlineItem, ShelfGoal, ShelfKind, WorkStatus } from "./events.ts";
import type { Library, Shelf, Work } from "./state.ts";
import { wordsOf } from "./text.ts";

/**
 * Zbiory, czyli sposób porządkowania biblioteki:
 *  - książka: rękopis w ustalonej kolejności rozdziałów, z częściami, notatkami i odłożonymi fragmentami,
 *  - dziennik: wpisy z datą, przeglądane w czasie,
 *  - teczka: luźne teksty (opowiadania, pomysły).
 */

export const STATUSES: readonly WorkStatus[] = ["idea", "draft", "revision", "done"];

export interface ShelfView {
  name: string;
  kind: ShelfKind;
  meta: Shelf | undefined;
  /** Utwory poza koszem. */
  works: Work[];
  words: number;
  /** Chwila ostatniej zmiany któregokolwiek utworu. */
  updatedAt: string;
}

/** Rodzaj zbioru: ustawiony przez autora albo odgadnięty — same datowane teksty to dziennik. */
export function resolveKind(meta: Shelf | undefined, works: Work[]): ShelfKind {
  if (meta?.kind) return meta.kind;
  return works.length >= 2 && works.every((w) => w.date !== null) ? "journal" : "collection";
}

export function shelfViews(lib: Library): ShelfView[] {
  const byName = new Map<string, Work[]>();
  for (const name of Object.keys(lib.shelves)) byName.set(name, []);
  for (const work of Object.values(lib.works)) {
    if (work.trashed) continue;
    const list = byName.get(work.shelf);
    if (list) list.push(work);
    else byName.set(work.shelf, [work]);
  }
  return [...byName.entries()]
    .map(([name, works]) => {
      const meta = lib.shelves[name];
      return {
        name,
        kind: resolveKind(meta, works),
        meta,
        works,
        words: works.reduce((sum, w) => sum + wordsOf(w), 0),
        updatedAt: works.reduce((latest, w) => (w.updatedAt > latest ? w.updatedAt : latest), meta?.createdAt ?? ""),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pl"));
}

export function shelfView(lib: Library, name: string): ShelfView | undefined {
  return shelfViews(lib).find((shelf) => shelf.name === name);
}

export type ManuscriptItem =
  | { type: "part"; id: string; title: string }
  | { type: "chapter"; work: Work; /** Numer rozdziału, liczony przez całą książkę. */ number: number };

export interface Manuscript {
  items: ManuscriptItem[];
  chapters: Work[];
  notes: Work[];
  cut: Work[];
  /** Słowa samego rękopisu, bez notatek i odłożonych fragmentów. */
  words: number;
}

function byCreation(a: Work, b: Work): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/**
 * Układa książkę według konspektu. Rozdziały, których konspekt jeszcze nie zna
 * (nowe, przeniesione z innego zbioru), trafiają na koniec; pozycje konspektu
 * wskazujące na nieistniejące teksty są pomijane.
 */
export function manuscript(lib: Library, name: string): Manuscript {
  const all = Object.values(lib.works).filter((w) => w.shelf === name && !w.trashed);
  const pending = new Map(all.filter((w) => (w.role ?? "manuscript") === "manuscript").map((w) => [w.id, w]));
  const items: ManuscriptItem[] = [];
  const chapters: Work[] = [];
  const push = (work: Work) => {
    chapters.push(work);
    items.push({ type: "chapter", work, number: chapters.length });
  };
  for (const entry of lib.shelves[name]?.outline ?? []) {
    if ("part" in entry) {
      items.push({ type: "part", id: entry.id, title: entry.part });
      continue;
    }
    const work = pending.get(entry.work);
    if (!work) continue;
    pending.delete(entry.work);
    push(work);
  }
  for (const work of [...pending.values()].sort(byCreation)) push(work);
  return {
    items,
    chapters,
    notes: all.filter((w) => w.role === "note").sort((a, b) => a.title.localeCompare(b.title, "pl")),
    cut: all.filter((w) => w.role === "cut").sort(byCreation),
    words: chapters.reduce((sum, w) => sum + wordsOf(w), 0),
  };
}

export function outlineOf(items: ManuscriptItem[]): OutlineItem[] {
  return items.map((item) => (item.type === "part" ? { part: item.title, id: item.id } : { work: item.work.id }));
}

export interface GoalProgress {
  percent: number;
  remaining: number;
  daysLeft: number | null;
  /** Ile słów dziennie trzeba pisać, żeby zdążyć; null bez terminu albo po terminie. */
  perDay: number | null;
}

export function goalProgress(goal: ShelfGoal, written: number, today: string): GoalProgress {
  const remaining = Math.max(0, goal.words - written);
  const percent = Math.min(100, Math.round((written / goal.words) * 100));
  if (!goal.deadline) return { percent, remaining, daysLeft: null, perDay: null };
  const daysLeft = Math.round((Date.parse(goal.deadline) - Date.parse(today)) / 86_400_000) + 1;
  return { percent, remaining, daysLeft, perDay: daysLeft > 0 && remaining > 0 ? Math.ceil(remaining / daysLeft) : null };
}

/**
 * Kolejność wpisów dziennika: według daty, w obrębie dnia według godziny pisania,
 * a gdy któryś wpis jej nie ma — według chwili utworzenia. Wpisy bez daty idą na koniec.
 */
export function byEntryTime(a: Work, b: Work): number {
  if (a.date === null || b.date === null) return a.date === b.date ? byCreation(a, b) : a.date === null ? 1 : -1;
  return a.date.localeCompare(b.date) || (a.time && b.time ? a.time.localeCompare(b.time) : 0) || byCreation(a, b);
}

/** Wpisy z tego samego dnia i miesiąca w poprzednich latach, od najnowszego. */
export function onThisDay(works: Iterable<Work>, today: string): Work[] {
  const day = today.slice(5);
  const year = today.slice(0, 4);
  return [...works]
    .filter((w) => !w.trashed && w.date !== null && w.date.slice(5) === day && w.date.slice(0, 4) < year)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/** Wszystkie etykiety użyte w bibliotece, od najczęstszej. */
export function tagCounts(works: Iterable<Work>): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const work of works) {
    if (work.trashed) continue;
    for (const tag of work.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "pl"));
}

import type { OutlineItem, ShelfGoal, ShelfKind, WorkStatus } from "./events.ts";
import type { Library, Shelf, Work } from "./state.ts";
import { fold, wordsOf } from "./text.ts";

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

const outlineKey = (entry: OutlineItem) => ("part" in entry ? `part:${entry.id}` : `work:${entry.work}`);

/**
 * Konspekt do zapisania z listy ułożonej przez autora. Konspekt zapisuje się w całości, więc sama lista
 * zgubiłaby wszystko, czego nie pokazuje: miejsce rozdziału odłożonego albo leżącego w koszu i to, co
 * tymczasem dopisało inne urządzenie. `from.items` to lista, z której autor wyszedł, `from.outline` —
 * bieżący konspekt zbioru: jego pozycje spoza tamtej listy zostają za tą, za którą stały, a znika
 * tylko to, co autor sam zdjął.
 */
export function outlineOf(items: ManuscriptItem[], from?: { items: ManuscriptItem[]; outline: readonly OutlineItem[] }): OutlineItem[] {
  const next: OutlineItem[] = items.map((item) => (item.type === "part" ? { part: item.title, id: item.id } : { work: item.work.id }));
  if (!from) return next;
  const kept = new Set(next.map(outlineKey));
  const seen = new Set(outlineOf(from.items).map(outlineKey));
  // Pozycja spoza listy czeka za ostatnią, która na liście została; "" oznacza początek konspektu.
  const carried = new Map<string, OutlineItem[]>();
  let anchor = "";
  for (const entry of from.outline) {
    const key = outlineKey(entry);
    if (kept.has(key)) anchor = key;
    else if (!seen.has(key)) {
      seen.add(key);
      carried.set(anchor, [...(carried.get(anchor) ?? []), entry]);
    }
  }
  const out = carried.get("") ?? [];
  for (const entry of next) {
    const key = outlineKey(entry);
    out.push(entry, ...(carried.get(key) ?? []));
    carried.delete(key);
  }
  return out;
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
 * Cel rozdziału, o ile tekst jest dziś rozdziałem rękopisu książki. Notatka, tekst odłożony, wpis dziennika,
 * tekst w teczce i tekst w koszu celu nie pokazują: zapisana wartość czeka i wraca z tekstem do rękopisu.
 */
export function chapterGoalOf(work: Pick<Work, "goal" | "role" | "trashed">, kind: ShelfKind | undefined): number | undefined {
  return kind === "book" && !work.trashed && (work.role ?? "manuscript") === "manuscript" ? work.goal : undefined;
}

/** Cele rozdziałów rękopisu razem: ile słów zapowiadają i ile rozdziałów celu nie ma. */
export interface ChapterGoals {
  /** Rozdziały rękopisu. */
  chapters: number;
  /** Rozdziały z własnym celem. */
  set: number;
  /** Rozdziały bez celu. */
  unset: number;
  /** Suma celów rozdziałów, w słowach. */
  words: number;
  /** Rozdziały, które swój cel już osiągnęły. */
  reached: number;
}

/** Dostaje rozdziały rękopisu (`manuscript(...).chapters`), więc o miejsce tekstu w książce już nie pyta. */
export function chapterGoals(chapters: readonly Work[]): ChapterGoals {
  const summary: ChapterGoals = { chapters: chapters.length, set: 0, unset: 0, words: 0, reached: 0 };
  for (const work of chapters) {
    if (!work.goal) {
      summary.unset++;
      continue;
    }
    summary.set++;
    summary.words += work.goal;
    if (wordsOf(work) >= work.goal) summary.reached++;
  }
  return summary;
}

/**
 * Miejsce wpisu w jego dniu: dzień i godzina podane przez autora, a bez godziny — chwila, w której wpis
 * powstał (dzień i godzina w czasie urządzenia). Sama godzina powstania by nie wystarczyła: wpis dopisany
 * po północy pod wczorajszą datą otwierałby tamten dzień, zamiast go zamykać.
 */
function momentOf(work: Work, date: string): string {
  if (work.time) return `${date} ${work.time}`;
  const made = new Date(work.createdAt);
  if (Number.isNaN(made.getTime())) return date;
  const two = (value: number) => String(value).padStart(2, "0");
  return `${String(made.getFullYear()).padStart(4, "0")}-${two(made.getMonth() + 1)}-${two(made.getDate())} ${two(made.getHours())}:${two(made.getMinutes())}`;
}

/**
 * Kolejność wpisów dziennika: według daty, w obrębie dnia według godziny pisania, a potem chwili
 * utworzenia. Wpis bez godziny stoi tam, gdzie wskazuje chwila jego powstania: każdy wpis ma wtedy jeden
 * klucz i wynik nie zależy od tego, które wpisy ze sobą porównano, a wpisy bez godziny zachowują między
 * sobą kolejność powstania niezależnie od strefy czasowej urządzenia. Wpisy bez daty idą na koniec.
 */
export function byEntryTime(a: Work, b: Work): number {
  if (a.date === null || b.date === null) return a.date === b.date ? byCreation(a, b) : a.date === null ? 1 : -1;
  return a.date.localeCompare(b.date) || compareText(momentOf(a, a.date), momentOf(b, b.date)) || byCreation(a, b);
}

/** Porównanie napisów znak po znaku: klucze z cyfr i znaków przestankowych nie zależą wtedy od ustawień języka. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Wpisy z tego samego dnia i miesiąca w poprzednich latach, od najnowszego. */
export function onThisDay(works: Iterable<Work>, today: string): Work[] {
  const day = today.slice(5);
  const year = today.slice(0, 4);
  return [...works]
    .filter((w) => !w.trashed && w.date !== null && w.date.slice(5) === day && w.date.slice(0, 4) < year)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/**
 * Wszystkie etykiety użyte w bibliotece, od najczęstszej. Wyszukiwarka nie rozróżnia w etykiecie wielkości
 * liter ani polskich znaków, więc „sen” i „Sen” liczą się tu razem (inaczej przegląd pokazywałby inną liczbę
 * tekstów niż wyniki); nazwę daje najczęstsza pisownia.
 */
export function tagCounts(works: Iterable<Work>): { tag: string; count: number }[] {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const work of works) {
    if (work.trashed) continue;
    const counted = new Set<string>();
    for (const tag of work.tags) {
      const key = fold(tag);
      const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() };
      groups.set(key, group);
      group.spellings.set(tag, (group.spellings.get(tag) ?? 0) + 1);
      // Tekst z obiema pisowniami to dalej jeden tekst.
      if (!counted.has(key)) group.count += 1;
      counted.add(key);
    }
  }
  return [...groups.values()]
    .map((group) => {
      const [tag = ""] = [...group.spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"))[0] ?? [];
      return { tag, count: group.count };
    })
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "pl"));
}

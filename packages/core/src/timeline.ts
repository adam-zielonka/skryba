import type { TimelineItem } from "./events.ts";
import type { Manuscript } from "./shelves.ts";
import type { Shelf, Work } from "./state.ts";

/**
 * Oś czasu fabuły.
 *
 * Książka ma dwa porządki: konspekt mówi, w jakiej kolejności autor opowiada, a oś czasu — w jakiej
 * rzeczy się dzieją. Oś to lista rozdziałów rękopisu przy zbiorze (`Shelf.timeline`), każdy z opcjonalnym
 * „kiedy” słowami autora; dat nikt tu nie rozumie ani nie sortuje. Oba porządki są od siebie niezależne:
 * przestawienie jednego nie zmienia drugiego.
 */

/** Najwięcej pozycji osi czasu i najdłuższe „kiedy”, jakie przyjmuje dziennik. */
export const MAX_TIMELINE = 5000;
export const MAX_WHEN = 300;

/** „Kiedy” tak, jak zostaje na osi: jeden wiersz bez zbędnych odstępów, nie dłuższy, niż przyjmuje dziennik. */
export function cleanWhen(value: string): string {
  const cut = value.replace(/\s+/g, " ").trim().slice(0, MAX_WHEN);
  // Cięcie w połowie znaku zapisanego dwiema jednostkami (emoji) zostawiłoby samą jego pierwszą połowę.
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trimEnd();
}

/** Oś tak, jak zostaje przy zbiorze: każdy rozdział raz (liczy się pierwsze miejsce), bez pustych „kiedy”. */
export function cleanTimeline(list: readonly TimelineItem[]): TimelineItem[] {
  const seen = new Set<string>();
  const out: TimelineItem[] = [];
  for (const entry of list) {
    if (seen.has(entry.work)) continue;
    seen.add(entry.work);
    const when = typeof entry.when === "string" ? cleanWhen(entry.when) : "";
    out.push(when ? { work: entry.work, when } : { work: entry.work });
  }
  return out;
}

/**
 * Czy autor postawił ten tekst na osi czasu swojego zbioru. Pozycja zostaje na osi także wtedy, gdy
 * tekst akurat nie jest rozdziałem (kosz, notatki), więc pytanie dotyczy zapisanej osi, nie widoku.
 */
export function onTimeline(lib: { shelves: Record<string, Shelf> }, work: { id: string; shelf: string }): boolean {
  const shelf = Object.hasOwn(lib.shelves, work.shelf) ? lib.shelves[work.shelf] : undefined;
  return shelf?.timeline?.some((entry) => entry.work === work.id) ?? false;
}

/**
 * Jak miejsce rozdziału w książce ma się do jego miejsca na osi: `inline` — książka opowiada go po kolei;
 * `later` — w książce stoi później, niż się dzieje (retrospekcja); `earlier` — wcześniej, niż się dzieje.
 */
export type Telling = "inline" | "earlier" | "later";

export interface TimelineRow {
  work: Work;
  /** Numer rozdziału w kolejności opowiadania (konspekt). */
  number: number;
  /** „Kiedy” słowami autora; pusty napis, gdy autor go nie podał. */
  when: string;
  told: Telling;
}

export interface TimelineView {
  /** Rozdziały rękopisu postawione na osi, w kolejności, w jakiej się dzieją. */
  placed: TimelineRow[];
  /** Rozdziały rękopisu, których autor jeszcze nie postawił, w kolejności opowiadania. */
  unplaced: { work: Work; number: number }[];
  /** Ile rozdziałów stoi w książce w innym miejscu niż na osi. */
  displaced: number;
}

/**
 * Najdłuższy rosnący podciąg numerów: rozdziały, które książka opowiada w tej samej kolejności, w jakiej
 * się dzieją. Pozostałe to odstępstwa. Liczone sortowaniem pasjansowym, więc długa książka nie kosztuje
 * kwadratu liczby rozdziałów. Zwraca miejsca na liście należące do podciągu.
 */
function mainLine(numbers: readonly number[]): Set<number> {
  const tails: number[] = [];
  const before = new Array<number>(numbers.length).fill(-1);
  for (let index = 0; index < numbers.length; index++) {
    const value = numbers[index] as number;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((numbers[tails[middle] as number] as number) < value) low = middle + 1;
      else high = middle;
    }
    before[index] = low > 0 ? (tails[low - 1] as number) : -1;
    tails[low] = index;
  }
  const kept = new Set<number>();
  for (let index = tails.length > 0 ? (tails[tails.length - 1] as number) : -1; index >= 0; index = before[index] as number) kept.add(index);
  return kept;
}

/**
 * Oś czasu książki do pokazania. Na osi stoją tylko rozdziały rękopisu: pozycja wskazująca tekst, który
 * z rękopisu wyszedł (kosz, notatki, odłożone, inny zbiór) albo którego nie ma wcale, jest pomijana, ale
 * w zapisanej osi zostaje, więc rozdział po powrocie staje tam, gdzie stał.
 */
export function timelineView(book: Pick<Manuscript, "items">, timeline: readonly TimelineItem[] | undefined): TimelineView {
  const chapters = new Map<string, { work: Work; number: number }>();
  for (const item of book.items) if (item.type === "chapter") chapters.set(item.work.id, { work: item.work, number: item.number });
  const placed: TimelineRow[] = [];
  const seen = new Set<string>();
  for (const entry of timeline ?? []) {
    const chapter = chapters.get(entry.work);
    if (!chapter || seen.has(entry.work)) continue;
    seen.add(entry.work);
    placed.push({ work: chapter.work, number: chapter.number, when: entry.when ?? "", told: "inline" });
  }
  // Rozdział spoza głównej linii stoi w książce albo za rozdziałem, który dzieje się po nim (później,
  // niż się dzieje), albo przed takim, który dzieje się przed nim (wcześniej): gdyby nie zachodziło
  // żadne z dwojga, dałoby się go do głównej linii dołożyć, a ona jest najdłuższa z możliwych.
  const main = mainLine(placed.map((row) => row.number));
  let displaced = 0;
  let next = Number.POSITIVE_INFINITY;
  for (let index = placed.length - 1; index >= 0; index--) {
    const row = placed[index] as TimelineRow;
    if (main.has(index)) next = row.number;
    else {
      row.told = row.number > next ? "later" : "earlier";
      displaced++;
    }
  }
  const unplaced = [...chapters.values()].filter((chapter) => !seen.has(chapter.work.id));
  return { placed, unplaced, displaced };
}

const entryFor = (row: { work: Work; when?: string }): TimelineItem => (row.when ? { work: row.work.id, when: row.when } : { work: row.work.id });

/**
 * Lista osi po postawieniu na niej rozdziałów, które dotąd stały poza nią (`ids`; bez nich — wszystkich).
 * Rozdział staje obok sąsiadów z książki: za ostatnim rozdziałem głównej linii, który książka opowiada
 * przed nim, a gdy takiego nie ma — przed pierwszym, który opowiada po nim. Książka pisana po kolei
 * dostaje więc oś w kolejności opowiadania, a autor przestawia tylko to, co dzieje się kiedy indziej.
 */
export function withPlaced(view: TimelineView, ids?: ReadonlySet<string>): TimelineItem[] {
  const coming = view.unplaced.filter((chapter) => !ids || ids.has(chapter.work.id));
  const out: TimelineItem[] = [];
  let at = 0;
  const upTo = (limit: number) => {
    for (; at < coming.length && (coming[at] as { number: number }).number < limit; at++) out.push(entryFor(coming[at] as { work: Work }));
  };
  const inline = view.placed.filter((row) => row.told === "inline");
  let met = 0;
  for (const row of view.placed) {
    if (row.told !== "inline") {
      out.push(entryFor(row));
      continue;
    }
    // Przed pierwszym rozdziałem głównej linii stają te, które książka opowiada przed nim.
    if (met === 0) upTo(row.number);
    out.push(entryFor(row));
    met++;
    upTo(met < inline.length ? (inline[met] as TimelineRow).number : Number.POSITIVE_INFINITY);
  }
  upTo(Number.POSITIVE_INFINITY);
  return out;
}

/**
 * Oś do zapisania z listy ułożonej przez autora. Oś zapisuje się w całości, jak konspekt, więc sama lista
 * zgubiłaby wszystko, czego nie pokazuje: miejsce i „kiedy” rozdziału, który leży w koszu, w notatkach
 * albo w innym zbiorze, i to, co tymczasem dopisało inne urządzenie. `from.shown` to rozdziały, które autor
 * miał na osi przed sobą, `from.timeline` — oś zapisana przy zbiorze: jej pozycje spoza tamtej listy zostają
 * za tą, za którą stały, a znika tylko to, co autor zdjął sam. Gdy pozycji jest więcej, niż przyjmuje
 * dziennik, ustępują te, których autor nie widzi, od końca.
 */
export function timelineOf(rows: readonly TimelineItem[], from: { shown: Iterable<string>; timeline: readonly TimelineItem[] }): TimelineItem[] {
  const next = cleanTimeline(rows);
  const kept = new Set(next.map((entry) => entry.work));
  const seen = new Set(from.shown);
  // Pozycja spoza listy czeka za ostatnią, która na liście została; "" oznacza początek osi.
  const carried = new Map<string, TimelineItem[]>();
  let anchor = "";
  for (const entry of cleanTimeline(from.timeline)) {
    if (kept.has(entry.work)) anchor = entry.work;
    else if (!seen.has(entry.work)) {
      const waiting = carried.get(anchor);
      if (waiting) waiting.push(entry);
      else carried.set(anchor, [entry]);
    }
  }
  const out: TimelineItem[] = [];
  const take = (key: string) => {
    for (const entry of carried.get(key) ?? []) out.push(entry);
  };
  take("");
  for (const entry of next) {
    out.push(entry);
    take(entry.work);
  }
  if (out.length <= MAX_TIMELINE) return out;
  let extra = out.length - MAX_TIMELINE;
  const bounded: TimelineItem[] = [];
  for (let index = out.length - 1; index >= 0; index--) {
    const entry = out[index] as TimelineItem;
    if (extra > 0 && !kept.has(entry.work)) extra--;
    else bounded.push(entry);
  }
  return bounded.reverse().slice(0, MAX_TIMELINE);
}

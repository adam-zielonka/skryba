import type { ShelfKind } from "./events.ts";
import { resolveKind } from "./shelves.ts";
import type { ActivityEntry, AiEntry, Library, Work } from "./state.ts";
import { isClockTime, isIsoDate } from "./text.ts";

/**
 * Statystyki pisania liczone ze śladu w bibliotece (`Library.activity`).
 *
 * „Napisane słowa” to przyrost netto: dla każdego tekstu i każdego dnia liczy się,
 * o ile słów tekst urósł — skreślenia z tego samego dnia pomniejszają wynik, a dzień,
 * w którym tekst się skurczył, daje zero. Dzięki temu wycinanie i wklejanie akapitów
 * nie pompuje licznika. Przywrócenie starej wersji nie jest pisaniem i się nie liczy.
 *
 * Dni i godziny są lokalne: ślad trzyma godziny w czasie uniwersalnym, a tutaj
 * przelicza je strefa urządzenia, na którym oglądasz statystyki.
 */

export type WordSource = "editor" | "capture" | "import" | "ai";

export const WORD_SOURCES: readonly WordSource[] = ["editor", "capture", "import", "ai"];

export interface StatsFilter {
  /** Pierwszy i ostatni dzień zakresu (lokalne, RRRR-MM-DD), oba włącznie. */
  from: string;
  to: string;
  /** Tylko ten zbiór. */
  shelf?: string | null;
  /** Tylko to urządzenie. */
  device?: string | null;
}

export interface DayStat {
  day: string;
  words: number;
  byKind: Record<ShelfKind, number>;
  /** Teksty, nad którymi tego dnia pracowano. */
  works: number;
}

export interface ShelfStat {
  shelf: string;
  kind: ShelfKind;
  words: number;
  works: number;
}

export interface WorkStat {
  workId: string;
  title: string;
  shelf: string;
  kind: ShelfKind;
  words: number;
  days: number;
}

export interface WritingStats {
  /** Każdy dzień zakresu, także te bez pisania. */
  days: DayStat[];
  total: number;
  activeDays: number;
  best: DayStat | null;
  byKind: Record<ShelfKind, number>;
  bySource: Record<WordSource, number>;
  shelves: ShelfStat[];
  works: WorkStat[];
  devices: { device: string; words: number }[];
  /** Słowa według godziny dnia (0–23). Import i zapisek spod innej daty liczą się tylko z własną godziną tekstu. */
  hours: number[];
  /** Słowa według dnia tygodnia, od poniedziałku. */
  weekdays: number[];
  /** Nowe teksty założone w zakresie. */
  created: number;
}

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Dzień lokalny jako RRRR-MM-DD. Rok ma zawsze cztery cyfry: „202-05-01” nie jest datą, którą
 * przeglądarka umie odczytać z powrotem, a tekst może nosić datę sprzed roku 1000 (choćby przez
 * literówkę). Rok spoza zakresu 0–9999 dostaje zapis rozszerzony ze znakiem, też odczytywalny.
 */
export function dayKey(date: Date): string {
  const year = date.getFullYear();
  const yyyy = year >= 0 && year <= 9999 ? String(year).padStart(4, "0") : `${year < 0 ? "-" : "+"}${String(Math.abs(year)).padStart(6, "0")}`;
  return `${yyyy}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Dzień przesunięty o podaną liczbę dni; liczy w południe, żeby zmiana czasu nie zgubiła doby. */
export function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + delta);
  return dayKey(date);
}

/**
 * Najdłuższy zakres statystyk: sto lat. Chroni przed pętlą bez końca i tysiącami pustych lat, gdy
 * jeden tekst ma zepsutą albo bardzo dawną datę.
 */
export const MAX_DAYS = 36_600;

/**
 * Dni od `from` do `to` włącznie. Zakres dłuższy niż sto lat zostaje przycięty od początku:
 * zostaje ostatnie sto lat, bo to tam jest bieżące pisanie.
 */
export function daysBetween(from: string, to: string): string[] {
  const oldest = shiftDay(to, 1 - MAX_DAYS);
  const days: string[] = [];
  for (let day = from < oldest ? oldest : from; day <= to && days.length < MAX_DAYS; day = shiftDay(day, 1)) days.push(day);
  return days;
}

/** Dzień tygodnia liczony od poniedziałku (0) do niedzieli (6). */
export function weekdayOf(day: string): number {
  return (new Date(`${day}T12:00:00`).getDay() + 6) % 7;
}

interface LocalEntry extends ActivityEntry {
  day: string;
  /** Godzina pisania; `null`, gdy tekst z importu nie ma własnej. */
  localHour: number | null;
}

const localCache = new WeakMap<object, { works: Library["works"]; list: LocalEntry[] }>();

/** Własny dzień tekstu z datą (wpis dziennika, datowany szkic). */
function ownDay(work: Work | undefined): string | null {
  return work && isIsoDate(work.date) ? dayKey(new Date(`${work.date}T12:00:00`)) : null;
}

/**
 * Ślad pisania z dniem i godziną w czasie lokalnym. Import i zapiski (zdjęcia kartek, nagrania,
 * szybkie notatki) liczą się pod własną datą tekstu: wgranie starego dziennika albo przepisanie
 * kartki sprzed miesiąca nie jest chwilą pisania. Bez własnej daty zostaje dzień zdarzenia.
 * Godzina to własna godzina tekstu; zapisek odłożony tego samego dnia, w którym powstał wpis,
 * zachowuje chwilę odłożenia, a poza tym godziny nie ma.
 */
function localEntries(lib: Library): LocalEntry[] {
  const cached = localCache.get(lib.activity);
  if (cached && cached.works === lib.works) return cached.list;
  const list: LocalEntry[] = [];
  for (const bucket of Object.values(lib.activity)) {
    for (const entry of Object.values(bucket)) {
      const date = new Date(`${entry.hour}:00:00.000Z`);
      if (Number.isNaN(date.getTime())) continue;
      const eventDay = dayKey(date);
      if (entry.origin !== "import" && entry.origin !== "capture") {
        list.push({ ...entry, day: eventDay, localHour: date.getHours() });
        continue;
      }
      const work = lib.works[entry.workId];
      const day = ownDay(work) ?? eventDay;
      const ownHour = isClockTime(work?.time) ? Number(work.time.slice(0, 2)) : null;
      const localHour = ownHour ?? (entry.origin === "capture" && day === eventDay ? date.getHours() : null);
      list.push({ ...entry, day, localHour });
    }
  }
  localCache.set(lib.activity, { works: lib.works, list });
  return list;
}

const sourceOf = (entry: ActivityEntry): WordSource | null => (entry.origin === "restore" ? null : entry.origin);

/** Zawężenie do jednego zbioru i jednego urządzenia. */
export type StatsScope = Pick<StatsFilter, "shelf" | "device">;

/** Ślad zawężony do zbioru i urządzenia: jedno miejsce, żeby kafelki i wykresy liczyły to samo. */
function scopedEntries(lib: Library, only: StatsScope): LocalEntry[] {
  const all = localEntries(lib);
  if (!only.device && !only.shelf) return all;
  return all.filter((entry) => {
    if (only.device && entry.device !== only.device) return false;
    if (only.shelf && lib.works[entry.workId]?.shelf !== only.shelf) return false;
    return true;
  });
}

const zeroKinds = (): Record<ShelfKind, number> => ({ book: 0, journal: 0, collection: 0 });

/** Rodzaj każdego zbioru, liczony tak samo jak w paskach i listach. */
function kindsOf(lib: Library): (shelf: string) => ShelfKind {
  const byShelf = new Map<string, Work[]>();
  for (const work of Object.values(lib.works)) {
    if (work.trashed) continue;
    const list = byShelf.get(work.shelf);
    if (list) list.push(work);
    else byShelf.set(work.shelf, [work]);
  }
  const cache = new Map<string, ShelfKind>();
  return (shelf) => {
    let kind = cache.get(shelf);
    if (!kind) {
      kind = resolveKind(lib.shelves[shelf], byShelf.get(shelf) ?? []);
      cache.set(shelf, kind);
    }
    return kind;
  };
}

/**
 * Przyrost netto na parę (dzień, tekst) i współczynnik, którym skaluje się
 * pojedyncze wpisy, żeby podziały (urządzenie, źródło, godzina) sumowały się do całości.
 */
function netByDayAndWork(entries: LocalEntry[]): Map<string, { day: string; workId: string; written: number; factor: number }> {
  const sums = new Map<string, { day: string; workId: string; added: number; removed: number }>();
  for (const entry of entries) {
    if (!sourceOf(entry)) continue;
    const key = `${entry.day}|${entry.workId}`;
    const sum = sums.get(key) ?? { day: entry.day, workId: entry.workId, added: 0, removed: 0 };
    sum.added += entry.added;
    sum.removed += entry.removed;
    sums.set(key, sum);
  }
  const result = new Map<string, { day: string; workId: string; written: number; factor: number }>();
  for (const [key, sum] of sums) {
    const written = Math.max(0, sum.added - sum.removed);
    result.set(key, { day: sum.day, workId: sum.workId, written, factor: sum.added > 0 ? written / sum.added : 0 });
  }
  return result;
}

export function writingStats(lib: Library, filter: StatsFilter): WritingStats {
  const kindOf = kindsOf(lib);
  const all = scopedEntries(lib, filter);
  const net = netByDayAndWork(all);

  const dayMap = new Map<string, DayStat>();
  for (const day of daysBetween(filter.from, filter.to)) dayMap.set(day, { day, words: 0, byKind: zeroKinds(), works: 0 });

  const byKind = zeroKinds();
  const bySource: Record<WordSource, number> = { editor: 0, capture: 0, import: 0, ai: 0 };
  const shelves = new Map<string, ShelfStat & { ids: Set<string> }>();
  const works = new Map<string, WorkStat>();
  const devices = new Map<string, number>();
  const hours = Array.from({ length: 24 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  let total = 0;

  for (const cell of net.values()) {
    const day = dayMap.get(cell.day);
    if (!day) continue;
    const work = lib.works[cell.workId];
    const shelf = work?.shelf ?? "";
    const kind = kindOf(shelf);
    day.works += 1;
    if (cell.written === 0) continue;
    day.words += cell.written;
    day.byKind[kind] += cell.written;
    byKind[kind] += cell.written;
    total += cell.written;
    weekdays[weekdayOf(cell.day)] = (weekdays[weekdayOf(cell.day)] ?? 0) + cell.written;
    const shelfStat = shelves.get(shelf) ?? { shelf, kind, words: 0, works: 0, ids: new Set<string>() };
    shelfStat.words += cell.written;
    shelfStat.ids.add(cell.workId);
    shelves.set(shelf, shelfStat);
    const workStat = works.get(cell.workId) ?? { workId: cell.workId, title: work?.title ?? "", shelf, kind, words: 0, days: 0 };
    workStat.words += cell.written;
    workStat.days += 1;
    works.set(cell.workId, workStat);
  }

  for (const entry of all) {
    const source = sourceOf(entry);
    const cell = net.get(`${entry.day}|${entry.workId}`);
    if (!source || !cell || cell.factor === 0 || !dayMap.has(entry.day)) continue;
    const share = entry.added * cell.factor;
    bySource[source] += share;
    devices.set(entry.device, (devices.get(entry.device) ?? 0) + share);
    if (entry.localHour !== null) hours[entry.localHour] = (hours[entry.localHour] ?? 0) + share;
  }

  const round = (value: number) => Math.round(value);
  const days = [...dayMap.values()];
  const active = days.filter((day) => day.words > 0);
  // Tekst założony z zapisku ma w śladzie wpis „capture” z godziny swojego powstania.
  const fromCapture = new Set<string>();
  for (const entry of all) {
    if (entry.origin !== "capture") continue;
    const at = Date.parse(lib.works[entry.workId]?.createdAt ?? "");
    if (!Number.isNaN(at) && new Date(at).toISOString().slice(0, 13) === entry.hour) fromCapture.add(entry.workId);
  }
  const created = Object.values(lib.works).filter((work) => {
    if (filter.shelf && work.shelf !== filter.shelf) return false;
    const day = (work.source || fromCapture.has(work.id) ? ownDay(work) : null) ?? dayKey(new Date(work.createdAt));
    return day >= filter.from && day <= filter.to;
  }).length;

  return {
    days,
    total,
    activeDays: active.length,
    best: active.reduce<DayStat | null>((best, day) => (!best || day.words > best.words ? day : best), null),
    byKind,
    bySource: { editor: round(bySource.editor), capture: round(bySource.capture), import: round(bySource.import), ai: round(bySource.ai) },
    shelves: [...shelves.values()].map(({ ids, ...stat }) => ({ ...stat, works: ids.size })).sort((a, b) => b.words - a.words),
    works: [...works.values()].sort((a, b) => b.words - a.words),
    devices: [...devices.entries()].map(([device, words]) => ({ device, words: round(words) })).sort((a, b) => b.words - a.words),
    hours: hours.map(round),
    weekdays,
    created,
  };
}

/** Słowa napisane każdego dnia w całej historii biblioteki, także tylko w jednym zbiorze albo na jednym urządzeniu. */
export function dailyWords(lib: Library, only: StatsScope = {}): Map<string, number> {
  const days = new Map<string, number>();
  for (const cell of netByDayAndWork(scopedEntries(lib, only)).values()) {
    if (cell.written > 0) days.set(cell.day, (days.get(cell.day) ?? 0) + cell.written);
  }
  return days;
}

export interface Streaks {
  /** Dni pisania z rzędu kończące się dziś albo wczoraj (dzisiejszy dzień jeszcze trwa). */
  current: number;
  longest: number;
  /** Ostatni dzień najdłuższej serii. */
  longestEnd: string | null;
  today: number;
  firstDay: string | null;
}

export function streaks(lib: Library, today: string, only: StatsScope = {}): Streaks {
  const days = dailyWords(lib, only);
  const sorted = [...days.keys()].sort();
  let longest = 0;
  let longestEnd: string | null = null;
  let run = 0;
  let previous: string | null = null;
  for (const day of sorted) {
    run = previous && shiftDay(previous, 1) === day ? run + 1 : 1;
    if (run > longest) {
      longest = run;
      longestEnd = day;
    }
    previous = day;
  }
  let current = 0;
  for (let day = days.has(today) ? today : shiftDay(today, -1); days.has(day); day = shiftDay(day, -1)) current += 1;
  return { current, longest, longestEnd, today: days.get(today) ?? 0, firstDay: sorted[0] ?? null };
}

/** Urządzenia, z których pochodzi jakikolwiek ślad pisania (bez importu). */
export function writingDevices(lib: Library): string[] {
  const names = new Set<string>();
  for (const entry of localEntries(lib)) if (entry.origin !== "import") names.add(entry.device);
  return [...names].sort((a, b) => a.localeCompare(b, "pl"));
}

export interface AiDay {
  day: string;
  costUsd: number;
  calls: number;
}

export interface AiGroup {
  name: string;
  calls: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiStats {
  days: AiDay[];
  costUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  kinds: AiGroup[];
  models: AiGroup[];
}

export function aiStats(lib: Library, from: string, to: string): AiStats {
  const dayMap = new Map<string, AiDay>();
  for (const day of daysBetween(from, to)) dayMap.set(day, { day, costUsd: 0, calls: 0 });
  const kinds = new Map<string, AiGroup>();
  const models = new Map<string, AiGroup>();
  const totals = { costUsd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };
  const add = (map: Map<string, AiGroup>, name: string, entry: AiEntry) => {
    const group = map.get(name) ?? { name, calls: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
    group.calls += entry.calls;
    group.costUsd += entry.costUsd;
    group.inputTokens += entry.inputTokens;
    group.outputTokens += entry.outputTokens;
    map.set(name, group);
  };
  for (const bucket of Object.values(lib.aiLog)) {
    for (const entry of Object.values(bucket)) {
      const date = new Date(`${entry.hour}:00:00.000Z`);
      const day = dayMap.get(dayKey(date));
      if (!day) continue;
      day.costUsd += entry.costUsd;
      day.calls += entry.calls;
      totals.costUsd += entry.costUsd;
      totals.calls += entry.calls;
      totals.inputTokens += entry.inputTokens;
      totals.outputTokens += entry.outputTokens;
      add(kinds, entry.kind, entry);
      add(models, entry.model, entry);
    }
  }
  const byCost = (a: AiGroup, b: AiGroup) => b.costUsd - a.costUsd || b.calls - a.calls;
  return { days: [...dayMap.values()], ...totals, kinds: [...kinds.values()].sort(byCost), models: [...models.values()].sort(byCost) };
}

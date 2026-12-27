import type { ShelfKind } from "./events.ts";
import { resolveKind } from "./shelves.ts";
import type { ActivityEntry, AiEntry, Capture, Library, Work } from "./state.ts";
import { isClockTime, isIsoDate } from "./text.ts";

/**
 * Statystyki pisania liczone ze śladu w bibliotece (`Library.activity`).
 *
 * „Napisane słowa” to przyrost netto: dla każdego tekstu i każdego dnia liczy się,
 * o ile słów tekst urósł — skreślenia z tego samego dnia pomniejszają wynik, a dzień,
 * w którym tekst się skurczył, daje zero. Dzięki temu wycinanie i wklejanie akapitów
 * nie pompuje licznika. Przywrócenie starej wersji nie jest pisaniem i się nie liczy; tak samo
 * treść przeniesiona między tekstami (podział, wycięty fragment, dołączony tekst).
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
  /** Zmierzony czas pisania w edytorze, w sekundach; zero także wtedy, gdy tego dnia nikt go nie mierzył. */
  seconds: number;
  /** Słowa dnia według źródła; części sumują się do `words`. */
  bySource: Record<WordSource, number>;
  /** Zapisane tego dnia wersje (bez przywróconych): nowe teksty i kolejne zapisy. */
  saves: number;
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
  /** Dni wolne autora, w które nic nie powstało: nie liczą się na niekorzyść serii ani dziennego celu. */
  freeDays: number;
  /** Zmierzony czas pisania w zakresie, w sekundach. O tym, od kiedy jest mierzony, mówi `writingTimeSince`. */
  seconds: number;
  /** Dni zakresu ze zmierzonym czasem. */
  timedDays: number;
  /** Słowa napisane w godzinach ze zmierzonym czasem: tylko z nich da się policzyć tempo. */
  timedWords: number;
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

const localCache = new WeakMap<object, { works: Library["works"]; list: LocalEntry[]; timedFrom: string | null }>();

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
function localTrail(lib: Library): { list: LocalEntry[]; timedFrom: string | null } {
  const cached = localCache.get(lib.activity);
  if (cached && cached.works === lib.works) return cached;
  const list: LocalEntry[] = [];
  let timedFrom: string | null = null;
  for (const bucket of Object.values(lib.activity)) {
    for (const entry of Object.values(bucket)) {
      const date = new Date(`${entry.hour}:00:00.000Z`);
      if (Number.isNaN(date.getTime())) continue;
      const eventDay = dayKey(date);
      if (entry.origin !== "import" && entry.origin !== "capture") {
        list.push({ ...entry, day: eventDay, localHour: date.getHours() });
        if (entry.seconds && (timedFrom === null || eventDay < timedFrom)) timedFrom = eventDay;
        continue;
      }
      const work = lib.works[entry.workId];
      const day = ownDay(work) ?? eventDay;
      const ownHour = isClockTime(work?.time) ? Number(work.time.slice(0, 2)) : null;
      const localHour = ownHour ?? (entry.origin === "capture" && day === eventDay ? date.getHours() : null);
      list.push({ ...entry, day, localHour });
    }
  }
  const trail = { works: lib.works, list, timedFrom };
  localCache.set(lib.activity, trail);
  return trail;
}

const localEntries = (lib: Library): LocalEntry[] => localTrail(lib).list;

/**
 * Zmiana liczby słów wskazanych tekstów w kolejnych dniach, z każdego wpisu śladu bez względu na pochodzenie:
 * także z przywróconej wersji i z treści przeniesionej między tekstami, których „napisane słowa” nie liczą,
 * bo nie są pisaniem. Dzień jest ten sam co w statystykach (import i zapisek stoją pod własną datą tekstu).
 * Suma wpisów tekstu to jego dzisiejsza liczba słów; `byWork` pozwala sprawdzić, czy tak jest.
 */
export function wordChanges(lib: Library, workIds: ReadonlySet<string>): { byDay: Map<string, number>; byWork: Map<string, number> } {
  const byDay = new Map<string, number>();
  const byWork = new Map<string, number>();
  for (const entry of localEntries(lib)) {
    if (!workIds.has(entry.workId)) continue;
    const change = entry.added - entry.removed;
    byDay.set(entry.day, (byDay.get(entry.day) ?? 0) + change);
    byWork.set(entry.workId, (byWork.get(entry.workId) ?? 0) + change);
  }
  return { byDay, byWork };
}

/**
 * Pierwszy dzień, z którego biblioteka ma zmierzony czas pisania, na dowolnym urządzeniu i w dowolnym zbiorze;
 * `null`, gdy nie ma go wcale. Wcześniejsze pisanie nie ma czasu: to brak pomiaru, nie zero minut.
 */
export function writingTimeSince(lib: Library): string | null {
  return localTrail(lib).timedFrom;
}

/** Od tylu sekund zmierzonego pisania tempo jest liczbą, którą warto pokazać. */
export const MIN_TEMPO_SECONDS = 60;

/** Słowa na godzinę pisania; `null`, gdy zmierzonego czasu jest za mało, żeby coś z niego wynikało. */
export function wordsPerHour(words: number, seconds: number): number | null {
  return seconds >= MIN_TEMPO_SECONDS ? Math.round((words / seconds) * 3600) : null;
}

/** Przywrócona wersja i treść przeniesiona między tekstami nie są pisaniem: nie mają źródła i nigdzie się nie liczą. */
const sourceOf = (entry: ActivityEntry): WordSource | null => (entry.origin === "restore" || entry.origin === "move" ? null : entry.origin);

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
const zeroSources = (): Record<WordSource, number> => ({ editor: 0, capture: 0, import: 0, ai: 0 });

/** Części zaokrąglone do całości tak, żeby ich suma była równa `total`: brakujące jedynki dostają największe reszty. */
function roundToTotal(parts: number[], total: number): number[] {
  const whole = parts.map((value) => Math.floor(value + 1e-9));
  let missing = total - whole.reduce((sum, value) => sum + value, 0);
  const order = parts.map((value, index) => ({ index, rest: value - (whole[index] ?? 0) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (missing <= 0) break;
    whole[index] = (whole[index] ?? 0) + 1;
    missing -= 1;
  }
  return whole;
}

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
  for (const day of daysBetween(filter.from, filter.to)) dayMap.set(day, { day, words: 0, byKind: zeroKinds(), works: 0, seconds: 0, bySource: zeroSources(), saves: 0 });

  const byKind = zeroKinds();
  const bySource = zeroSources();
  const shelves = new Map<string, ShelfStat & { ids: Set<string> }>();
  const works = new Map<string, WorkStat>();
  const devices = new Map<string, number>();
  const hours = Array.from({ length: 24 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  let total = 0;
  let seconds = 0;
  let timedWords = 0;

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
    const day = dayMap.get(entry.day);
    if (!day) continue;
    // Czas liczy się także wtedy, gdy tekst tego dnia nie urósł: przepisywanie zdania też jest pisaniem.
    if (entry.seconds) {
      day.seconds += entry.seconds;
      seconds += entry.seconds;
    }
    const source = sourceOf(entry);
    if (source) day.saves += entry.saves;
    const cell = net.get(`${entry.day}|${entry.workId}`);
    if (!source || !cell || cell.factor === 0) continue;
    const share = entry.added * cell.factor;
    bySource[source] += share;
    day.bySource[source] += share;
    devices.set(entry.device, (devices.get(entry.device) ?? 0) + share);
    if (entry.localHour !== null) hours[entry.localHour] = (hours[entry.localHour] ?? 0) + share;
    if (entry.seconds) timedWords += share;
  }

  const round = (value: number) => Math.round(value);
  const days = [...dayMap.values()];
  // Udziały źródeł są ułamkami; w każdym dniu zaokrąglają się tak, żeby dalej dawały razem słowa tego dnia.
  for (const day of days) {
    if (day.words === 0) continue;
    const parts = roundToTotal(
      WORD_SOURCES.map((source) => day.bySource[source]),
      day.words,
    );
    WORD_SOURCES.forEach((source, index) => {
      day.bySource[source] = parts[index] ?? 0;
    });
  }
  const active = days.filter((day) => day.words > 0);
  const free = freeWeekdays(lib);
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
    freeDays: free.size === 0 ? 0 : days.filter((day) => day.words === 0 && free.has(weekdayOf(day.day))).length,
    seconds,
    timedDays: days.filter((day) => day.seconds > 0).length,
    timedWords: round(timedWords),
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

/**
 * Dni tygodnia, w które autor nie planuje pisać (0 to poniedziałek). Lista ze wszystkimi siedmioma dniami
 * nic nie znaczy, więc liczy się jak pusta: serii nie mogłoby wtedy przerwać nic.
 */
export function freeWeekdays(lib: Library): ReadonlySet<number> {
  const free = new Set((lib.prefs.freeDays ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));
  return free.size >= 7 ? new Set() : free;
}

/** Czy ten dzień jest dla autora dniem wolnym od pisania. */
export function isFreeDay(lib: Library, day: string): boolean {
  return freeWeekdays(lib).has(weekdayOf(day));
}

export interface Streaks {
  /**
   * Dni pisania z rzędu kończące się dziś albo wczoraj (dzisiejszy dzień jeszcze trwa). Dzień wolny bez
   * pisania serii nie przerywa i jej nie wydłuża; dzień wolny, w którym coś powstało, liczy się jak każdy.
   */
  current: number;
  longest: number;
  /** Ostatni dzień najdłuższej serii. */
  longestEnd: string | null;
  today: number;
  firstDay: string | null;
}

/** Serie w podanych dniach pisania. `today` to dzień, do którego liczy się seria bieżąca; `null` ją pomija. */
function runs(written: ReadonlySet<string>, free: ReadonlySet<number>, today: string | null): { current: number; longest: number; longestEnd: string | null } {
  const sorted = [...written].sort();
  // Między dwoma dniami pisania mogą leżeć same dni wolne, czyli najwyżej sześć dni z rzędu.
  const joined = (previous: string, day: string) => {
    let next = shiftDay(previous, 1);
    for (let skipped = 0; next < day && skipped < 6 && free.has(weekdayOf(next)); skipped++) next = shiftDay(next, 1);
    return next === day;
  };
  let longest = 0;
  let longestEnd: string | null = null;
  let run = 0;
  let previous: string | null = null;
  for (const day of sorted) {
    run = previous && joined(previous, day) ? run + 1 : 1;
    if (run > longest) {
      longest = run;
      longestEnd = day;
    }
    previous = day;
  }
  let current = 0;
  const first = sorted[0];
  if (today && first) {
    // Dzisiejszy dzień jeszcze trwa: to, że nic dziś nie powstało, serii nie przerywa.
    for (let day = written.has(today) ? today : shiftDay(today, -1); day >= first; day = shiftDay(day, -1)) {
      if (written.has(day)) current += 1;
      else if (!free.has(weekdayOf(day))) break;
    }
  }
  return { current, longest, longestEnd };
}

export function streaks(lib: Library, today: string, only: StatsScope = {}): Streaks {
  const days = dailyWords(lib, only);
  const sorted = [...days.keys()].sort();
  return { ...runs(new Set(sorted), freeWeekdays(lib), today), today: days.get(today) ?? 0, firstDay: sorted[0] ?? null };
}

/** Poniedziałek tygodnia, do którego należy dzień. */
export function weekStart(day: string): string {
  return shiftDay(day, -weekdayOf(day));
}

/** Pierwszy i ostatni dzień miesiąca kalendarzowego, do którego należy dzień. */
export function monthRange(day: string): { from: string; to: string } {
  const first = new Date(`${day}T12:00:00`);
  first.setDate(1);
  const last = new Date(first);
  last.setMonth(last.getMonth() + 1, 0);
  return { from: dayKey(first), to: dayKey(last) };
}

/** Cel na okres (dzień, tydzień, miesiąc) i to, ile z niego już powstało. */
export interface PeriodGoal {
  goal: number;
  /** Słowa napisane od początku okresu do dziś. */
  words: number;
  /** Ile brakuje do celu; zero, gdy cel jest osiągnięty. */
  remaining: number;
  /** Część celu w procentach, najwyżej 100. */
  percent: number;
  /** Pierwszy i ostatni dzień okresu. */
  from: string;
  to: string;
  /** Dni do końca okresu, licząc dzisiejszy. */
  daysLeft: number;
  /** Z nich te, które nie są dniami wolnymi autora. */
  writingDaysLeft: number;
}

export interface WritingGoals {
  /** Cel dzienny; w dzień wolny nie obowiązuje, o czym mówi `freeToday`. */
  day: PeriodGoal | null;
  /** Tydzień od poniedziałku do niedzieli. */
  week: PeriodGoal | null;
  /** Miesiąc kalendarzowy. */
  month: PeriodGoal | null;
  /** Dziś jest dzień, w który autor nie planuje pisać. */
  freeToday: boolean;
}

/**
 * Postęp celów autora na dziś, ten tydzień i ten miesiąc. Słowa liczą się tak samo jak w statystykach
 * (przyrost netto każdego dnia), więc tydzień jest sumą swoich dni. Cel, którego autor nie ustawił, to `null`.
 */
export function writingGoals(lib: Library, today: string): WritingGoals {
  const { dailyGoal, weeklyGoal, monthlyGoal } = lib.prefs;
  const free = freeWeekdays(lib);
  const freeToday = free.has(weekdayOf(today));
  if (!dailyGoal && !weeklyGoal && !monthlyGoal) return { day: null, week: null, month: null, freeToday };
  const days = dailyWords(lib);
  const period = (goal: number | undefined, from: string, to: string): PeriodGoal | null => {
    if (!goal) return null;
    let words = 0;
    for (const day of daysBetween(from, today)) words += days.get(day) ?? 0;
    const left = daysBetween(today, to);
    return {
      goal,
      words,
      remaining: Math.max(0, goal - words),
      percent: Math.min(100, Math.floor((words / goal) * 100)),
      from,
      to,
      daysLeft: left.length,
      writingDaysLeft: left.filter((day) => !free.has(weekdayOf(day))).length,
    };
  };
  const month = monthRange(today);
  const monday = weekStart(today);
  return { day: period(dailyGoal, today, today), week: period(weeklyGoal, monday, shiftDay(monday, 6)), month: period(monthlyGoal, month.from, month.to), freeToday };
}

/** Lata, które da się otworzyć jako podsumowanie: z czterocyfrowym numerem, od roku 1000. */
const YEAR = /^[1-9]\d{3}-/;

/**
 * Lata, w których cokolwiek powstało, od najnowszego. Tekst z importu albo z zapisku liczy się w roku własnej
 * daty, tak jak w statystykach. Rok sprzed tysiąca lat (literówka w dacie wpisu) na listę nie trafia.
 */
export function writingYears(lib: Library): number[] {
  const years = new Set<number>();
  for (const day of dailyWords(lib).keys()) if (YEAR.test(day)) years.add(Number(day.slice(0, 4)));
  return [...years].sort((a, b) => b - a);
}

export interface YearMonth {
  /** Miesiąc od zera (styczeń) do jedenastu (grudzień). */
  month: number;
  words: number;
  byKind: Record<ShelfKind, number>;
  /** Dni miesiąca, w które coś powstało. */
  activeDays: number;
}

/** Jeden rok pisania na jednej stronie. */
export interface YearSummary {
  year: number;
  /** Pierwszy i ostatni dzień, który podsumowanie liczy: rok, który trwa, kończy się dziś. */
  from: string;
  to: string;
  /** Rok jeszcze trwa, więc liczby urosną. */
  ongoing: boolean;
  /** Liczba dni od `from` do `to`; zero dla roku, który jeszcze nie nadszedł. */
  days: number;
  words: number;
  activeDays: number;
  /** Najdłuższa seria dni pisania w samym tym roku; dni wolne autora jej nie przerywają. */
  streak: { days: number; end: string | null };
  bestDay: { day: string; words: number } | null;
  bestMonth: { month: number; words: number } | null;
  /** Dzień tygodnia (0 to poniedziałek) i godzina, na które przypadło najwięcej słów. */
  topWeekday: { weekday: number; words: number } | null;
  topHour: { hour: number; words: number } | null;
  /** Teksty założone w tym roku. */
  created: number;
  /** Zapiski złapane w tym roku, także odłożone i odrzucone. */
  captures: number;
  /** Zbiory od największej liczby słów. */
  shelves: ShelfStat[];
  /** Dwanaście miesięcy, także puste. */
  months: YearMonth[];
  /** Zmierzony czas pisania i słowa z godzin, w których był mierzony; zero, gdy w tym roku nikt go nie mierzył. */
  seconds: number;
  timedWords: number;
}

/** Miejsce największej wartości; `null`, gdy wszystkie są zerami. Przy remisie wygrywa wcześniejsze. */
function peak(values: number[]): { index: number; value: number } | null {
  let best: { index: number; value: number } | null = null;
  values.forEach((value, index) => {
    if (value > 0 && (!best || value > best.value)) best = { index, value };
  });
  return best;
}

/**
 * Podsumowanie roku kalendarzowego, w czasie urządzenia. Liczby pochodzą z tych samych statystyk co reszta
 * widoku (`writingStats`), więc rok jest sumą swoich dni. `today` ucina rok, który jeszcze trwa.
 */
export function yearSummary(lib: Library, year: number, today: string): YearSummary {
  const yyyy = String(year).padStart(4, "0");
  const from = `${yyyy}-01-01`;
  const end = `${yyyy}-12-31`;
  const ongoing = today >= from && today < end;
  const to = ongoing ? today : end;
  const months: YearMonth[] = Array.from({ length: 12 }, (_, month) => ({ month, words: 0, byKind: zeroKinds(), activeDays: 0 }));
  const none: YearSummary = {
    year,
    from,
    to,
    ongoing: false,
    days: 0,
    words: 0,
    activeDays: 0,
    streak: { days: 0, end: null },
    bestDay: null,
    bestMonth: null,
    topWeekday: null,
    topHour: null,
    created: 0,
    captures: 0,
    shelves: [],
    months,
    seconds: 0,
    timedWords: 0,
  };
  // Rok, który jeszcze nie nadszedł, nie ma ani jednego dnia do policzenia.
  if (today < from) return none;

  const stats = writingStats(lib, { from, to });
  const written = new Set<string>();
  for (const day of stats.days) {
    const month = months[Number(day.day.slice(5, 7)) - 1];
    if (!month || day.words === 0) continue;
    written.add(day.day);
    month.words += day.words;
    month.activeDays += 1;
    for (const kind of ["book", "journal", "collection"] as const) month.byKind[kind] += day.byKind[kind];
  }
  const run = runs(written, freeWeekdays(lib), null);
  const bestMonth = peak(months.map((month) => month.words));
  const weekday = peak(stats.weekdays);
  const hour = peak(stats.hours);
  let captures = 0;
  for (const capture of Object.values(lib.captures)) {
    const day = captureDay(capture);
    if (day >= from && day <= to) captures += 1;
  }
  return {
    ...none,
    ongoing,
    days: stats.days.length,
    words: stats.total,
    activeDays: stats.activeDays,
    streak: { days: run.longest, end: run.longestEnd },
    bestDay: stats.best ? { day: stats.best.day, words: stats.best.words } : null,
    bestMonth: bestMonth ? { month: bestMonth.index, words: bestMonth.value } : null,
    topWeekday: weekday ? { weekday: weekday.index, words: weekday.value } : null,
    topHour: hour ? { hour: hour.index, words: hour.value } : null,
    created: stats.created,
    captures,
    shelves: stats.shelves,
    seconds: stats.seconds,
    timedWords: stats.timedWords,
  };
}

/**
 * Dzień, w którym zapisek został złapany: chwila nagrania, gdy plik ją niesie (nagranie wybrane z pliku,
 * zapisek wgrany z kopii), a poza tym dzień, w którym trafił do Zebranych.
 */
export function captureDay(capture: Capture): string {
  if (capture.recorded && isIsoDate(capture.recorded.date)) return capture.recorded.date;
  const at = new Date(capture.at);
  return Number.isNaN(at.getTime()) ? capture.at.slice(0, 10) : dayKey(at);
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
  /** Równowartość próśb przez subskrypcję według cennika API. */
  worthUsd: number;
  calls: number;
}

export interface AiGroup {
  name: string;
  calls: number;
  costUsd: number;
  /** Równowartość próśb przez subskrypcję według cennika API: zużycie, nie wydatek. */
  worthUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiStats {
  days: AiDay[];
  costUsd: number;
  /** Ile kosztowałyby według cennika API prośby, które poszły przez subskrypcję. W `costUsd` ich nie ma. */
  worthUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  kinds: AiGroup[];
  models: AiGroup[];
}

/** Od tej części progu wydatków autor dostaje pierwsze ostrzeżenie; drugie, gdy próg jest pełny. */
export const AI_BUDGET_NEAR = 0.8;

/** Koszt Claude w miesiącu autora wobec progu, który sam ustawił. */
export interface AiBudget {
  /** Miesiąc w czasie urządzenia, RRRR-MM. */
  month: string;
  budget: number;
  /** Koszt zapisany w tym miesiącu (`ai.used`). */
  spent: number;
  /** Ile progu już poszło, w procentach zaokrąglonych w dół; po przekroczeniu więcej niż 100. */
  percent: number;
  /** `near` od 80% progu, `over`, gdy koszt doszedł do progu albo go przekroczył. */
  level: "under" | "near" | "over";
}

/**
 * Koszt zapisany w miesiącu, do którego należy podany dzień. Miesiąc liczy się w czasie urządzenia,
 * tak jak dni w statystykach, więc suma zgadza się z tym, co pokazuje zestawienie.
 */
export function aiMonthCost(lib: Library, today: string): number {
  const month = today.slice(0, 7);
  let cost = 0;
  // Dziennik zużycia dzieli się na miesiące czasu uniwersalnego: lokalny miesiąc sięga najwyżej do sąsiednich.
  for (const [key, bucket] of Object.entries(lib.aiLog)) {
    if (Math.abs(monthsApart(key, month)) > 1) continue;
    for (const entry of Object.values(bucket)) {
      if (dayKey(new Date(`${entry.hour}:00:00.000Z`)).startsWith(month)) cost += entry.costUsd;
    }
  }
  return cost;
}

/** Ile miesięcy dzieli dwa klucze RRRR-MM. */
function monthsApart(a: string, b: string): number {
  return (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(b.slice(5, 7));
}

/**
 * Próg wydatków na Claude i to, ile z niego poszło w tym miesiącu; `null`, gdy autor progu nie ustawił.
 * Koszt jest sumą szacunków z wielu zapytań, więc z progiem porównuje się go po zaokrągleniu do
 * milionowych części dolara: inaczej reszta z dodawania ułamków rozstrzygałaby, czy próg jest pełny.
 */
export function aiBudget(lib: Library, today: string): AiBudget | null {
  const budget = lib.prefs.aiBudget;
  if (!budget || budget <= 0) return null;
  const spent = aiMonthCost(lib, today);
  const micro = (value: number) => Math.round(value * 1_000_000);
  const level = micro(spent) >= micro(budget) ? "over" : micro(spent) >= micro(budget * AI_BUDGET_NEAR) ? "near" : "under";
  // Procent nie może wyprzedzić poziomu: 79,99% to wciąż „poniżej”, a 100% pada dopiero przy pełnym progu.
  const percent = Math.floor((micro(spent) * 100) / micro(budget));
  return { month: today.slice(0, 7), budget, spent, percent, level };
}

export function aiStats(lib: Library, from: string, to: string): AiStats {
  const dayMap = new Map<string, AiDay>();
  for (const day of daysBetween(from, to)) dayMap.set(day, { day, costUsd: 0, worthUsd: 0, calls: 0 });
  const kinds = new Map<string, AiGroup>();
  const models = new Map<string, AiGroup>();
  const totals = { costUsd: 0, worthUsd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };
  const add = (map: Map<string, AiGroup>, name: string, entry: AiEntry) => {
    const group = map.get(name) ?? { name, calls: 0, costUsd: 0, worthUsd: 0, inputTokens: 0, outputTokens: 0 };
    group.calls += entry.calls;
    group.costUsd += entry.costUsd;
    group.worthUsd += entry.worthUsd ?? 0;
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
      day.worthUsd += entry.worthUsd ?? 0;
      day.calls += entry.calls;
      totals.costUsd += entry.costUsd;
      totals.worthUsd += entry.worthUsd ?? 0;
      totals.calls += entry.calls;
      totals.inputTokens += entry.inputTokens;
      totals.outputTokens += entry.outputTokens;
      add(kinds, entry.kind, entry);
      add(models, entry.model, entry);
    }
  }
  const byCost = (a: AiGroup, b: AiGroup) => b.costUsd - a.costUsd || b.worthUsd - a.worthUsd || b.calls - a.calls;
  return { days: [...dayMap.values()], ...totals, kinds: [...kinds.values()].sort(byCost), models: [...models.values()].sort(byCost) };
}

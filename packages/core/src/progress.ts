import type { ShelfGoal } from "./events.ts";
import { goalProgress, manuscript } from "./shelves.ts";
import type { Library, Work } from "./state.ts";
import { MAX_DAYS, dayKey, shiftDay, weekdayOf, wordChanges } from "./stats.ts";
import { wordsOf } from "./text.ts";

/**
 * Postęp rękopisu książki względem jej celu i terminu.
 *
 * Krzywa to „jak rosły rozdziały, które dziś tworzą rękopis”: dla każdego z nich sumuje się cały ślad pisania,
 * bez względu na pochodzenie wpisu. Przywrócona wersja i treść przeniesiona między tekstami nie są pisaniem
 * (statystyki je pomijają), ale to one trzymają tę krzywą przy prawdzie: rozdział podzielony na dwa zostawia
 * sumę rękopisu tam, gdzie była. Suma wpisów tekstu jest jego dzisiejszą liczbą słów, więc krzywa kończy się
 * dokładnie na dzisiejszej sumie rękopisu. Gdzie ślad i tekst się rozchodzą (tekst założony z odpowiedzi Claude
 * nie zostawia śladu po pierwszych słowach), różnica staje w dniu, w którym tekst powstał.
 *
 * Rozdział, który trafił do rękopisu wczoraj, wnosi całą swoją przeszłość; ten, który z niego wyszedł, zabiera ją.
 * Dni są lokalne i te same co w statystykach: import i zapisek stoją pod własną datą tekstu.
 */

export interface ProgressPoint {
  /** Dzień lokalny, RRRR-MM-DD. */
  day: string;
  /** Słowa rękopisu na koniec tego dnia. */
  words: number;
  /** Zmiana tego dnia; nigdy zero. */
  change: number;
}

export interface BookProgress {
  /** Słowa rękopisu dziś: ostatni punkt krzywej jest im równy. */
  total: number;
  /** Dni, w których rękopis się zmienił, od najdawniejszego. */
  points: ProgressPoint[];
}

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Dzień wpisu na osi wykresu. Nic nie stoi po dzisiejszym dniu (tekst z datą z przyszłości, zegar urządzenia
 * przestawiony do przodu): krzywa musi dojść do dzisiejszej sumy dziś. Rok spoza zakresu 0–9999 ma inny zapis
 * i zepsułby kolejność dni, więc staje na jednym z końców.
 */
function onAxis(day: string, today: string): string {
  if (!PLAIN_DAY.test(day)) return day.startsWith("-") ? "0000-01-01" : today;
  return day > today ? today : day;
}

function createdDay(work: Work, today: string): string {
  const at = new Date(work.createdAt);
  return Number.isNaN(at.getTime()) ? today : onAxis(dayKey(at), today);
}

/** Jak rosły rozdziały, które dziś tworzą rękopis tej książki. */
export function bookProgress(lib: Library, name: string, today: string): BookProgress {
  const chapters = manuscript(lib, name).chapters;
  const { byDay, byWork } = wordChanges(lib, new Set(chapters.map((work) => work.id)));
  const changes = new Map<string, number>();
  const add = (day: string, change: number) => {
    if (change !== 0) changes.set(day, (changes.get(day) ?? 0) + change);
  };
  for (const [day, change] of byDay) add(onAxis(day, today), change);
  let total = 0;
  for (const work of chapters) {
    const words = wordsOf(work);
    total += words;
    // Ślad nie zna pierwszych słów tekstu założonego z odpowiedzi Claude: stają w dniu, w którym tekst powstał.
    add(createdDay(work, today), words - (byWork.get(work.id) ?? 0));
  }
  const points: ProgressPoint[] = [];
  let words = 0;
  for (const day of [...changes.keys()].sort()) {
    const change = changes.get(day) ?? 0;
    if (change === 0) continue;
    words += change;
    points.push({ day, words, change });
  }
  return { total, points };
}

/** Słowa rękopisu na koniec podanego dnia. */
export function wordsOn(progress: BookProgress, day: string): number {
  const points = progress.points;
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((points[middle] as ProgressPoint).day <= day) low = middle + 1;
    else high = middle;
  }
  return low === 0 ? 0 : (points[low - 1] as ProgressPoint).words;
}

const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();

/** Ile dni dzieli dwa dni lokalne; ujemne, gdy drugi jest wcześniej. Liczone w południe, żeby zmiana czasu nie zgubiła doby. */
export function daysApart(from: string, to: string): number {
  const days = Math.round((noon(to) - noon(from)) / 86_400_000);
  return Number.isFinite(days) ? days : 0;
}

/** Dni historii rękopisu, od pierwszej zmiany do dziś włącznie; zero, gdy rękopis nie ma ani słowa historii. */
export function historyDays(progress: BookProgress, today: string): number {
  const first = progress.points[0]?.day;
  return first === undefined ? 0 : Math.max(1, daysApart(first, today) + 1);
}

/** Domyślny zakres wykresu sięga najwyżej tyle dni wstecz. */
export const PROGRESS_RECENT_DAYS = 365;
/** Tyle ostatnich dni wykres pokazuje zawsze, o ile rękopis ma tak długą historię. */
export const PROGRESS_MIN_DAYS = 30;

export interface ProgressRange {
  /** Pierwszy dzień osi: dzień przed pierwszą pokazaną zmianą, żeby było widać, z jakiego poziomu rękopis ruszył. */
  from: string;
  /** Rękopis ma historię starszą niż ten zakres. */
  earlier: boolean;
}

/**
 * Zakres osi. Domyślnie od pierwszego dnia, w którym rękopis zmienił się w ostatnim roku, ale nie mniej niż
 * ostatnie trzydzieści dni: książka z rozdziałami wgranymi pod datami sprzed lat nie staje się dziesięcioma
 * latami płaskiej linii. `whole` daje całą historię, najwyżej sto lat, jak w statystykach.
 */
export function progressRange(progress: BookProgress, today: string, whole = false): ProgressRange {
  const first = progress.points[0]?.day ?? today;
  const oldest = shiftDay(today, 1 - MAX_DAYS);
  const before = shiftDay(first, -1);
  // Dzień sprzed roku zerowego ma inny zapis; i tak leży przed granicą stu lat.
  const start = PLAIN_DAY.test(before) && before > oldest ? before : oldest;
  if (whole) return { from: start, earlier: false };
  const yearAgo = shiftDay(today, -PROGRESS_RECENT_DAYS);
  const recent = progress.points.find((point) => point.day >= yearAgo)?.day ?? today;
  const shown = [shiftDay(recent, -1), shiftDay(today, -PROGRESS_MIN_DAYS)].sort()[0] as string;
  return shown > start ? { from: shown, earlier: true } : { from: start, earlier: false };
}

/** Okno, z którego liczy się ostatnie tempo: tyle dni kalendarzowych do dziś włącznie, z dniami bez pisania. */
export const PACE_DAYS = 14;
/** Od tylu dni historii tempo jest liczbą, z której wolno coś przewidywać. */
export const MIN_PACE_DAYS = 3;

export interface Pace {
  /** Dni okna: ostatnie czternaście albo cała historia rękopisu, gdy jest krótsza. */
  days: number;
  /** O ile słów rękopis zmienił się w oknie; ujemne, gdy się skrócił. */
  change: number;
  /** Średnio na dzień kalendarzowy. */
  perDay: number;
}

/**
 * Ostatnie tempo rękopisu: zmiana krzywej w oknie podzielona przez dni kalendarzowe. Dni bez pisania liczą się
 * jak zero, bo prognoza stoi na osi kalendarza, a dni wolne autora są częścią jego prawdziwego tempa.
 * `null`, gdy historia jest za krótka, żeby z niej cokolwiek przewidywać.
 */
export function recentPace(progress: BookProgress, today: string): Pace | null {
  const history = historyDays(progress, today);
  if (history < MIN_PACE_DAYS) return null;
  const days = Math.min(PACE_DAYS, history);
  const change = progress.total - wordsOn(progress, shiftDay(today, -days));
  return { days, change, perDay: change / days };
}

/** Dalej niż tyle dni prognoza nie podaje już dnia: „za ponad dziesięć lat” mówi wszystko. */
export const FORECAST_HORIZON = 3653;

export interface Outlook {
  /** Słowa rękopisu dziś. */
  total: number;
  /** Cel książki w słowach. */
  goal: number;
  /** Ile słów brakuje do celu; zero, gdy jest osiągnięty. */
  remaining: number;
  /** O ile słów rękopis przekracza cel. */
  over: number;
  /**
   * Termin. `daysLeft` liczy dni razem z dzisiejszym (jeden: termin jest dziś, zero i mniej: minął), a `perDay` to
   * słowa na dzień, żeby zdążyć. Obie liczby daje `goalProgress`, to samo co nagłówek książki.
   */
  deadline: { day: string; daysLeft: number; perDay: number | null } | null;
  /** Dni historii rękopisu. */
  history: number;
  pace: Pace | null;
  /**
   * Kiedy rękopis doszedłby do celu w ostatnim tempie: za ile dni, którego dnia (`null` poza `FORECAST_HORIZON`)
   * i ile dni po terminie (ujemne: przed nim). Brak, gdy cel jest osiągnięty albo rękopis nie rośnie.
   */
  forecast: { days: number; day: string | null; afterDeadline: number | null } | null;
}

export function bookOutlook(progress: BookProgress, goal: ShelfGoal, today: string): Outlook {
  const state = goalProgress(goal, progress.total, today);
  const deadline = goal.deadline && state.daysLeft !== null && Number.isFinite(state.daysLeft) ? { day: goal.deadline, daysLeft: state.daysLeft, perDay: state.perDay } : null;
  const pace = recentPace(progress, today);
  let forecast: Outlook["forecast"] = null;
  if (pace && pace.perDay > 0 && state.remaining > 0) {
    const days = Math.max(1, Math.ceil(state.remaining / pace.perDay));
    forecast = {
      days,
      day: days <= FORECAST_HORIZON ? shiftDay(today, days) : null,
      afterDeadline: deadline ? days - (deadline.daysLeft - 1) : null,
    };
  }
  return {
    total: progress.total,
    goal: goal.words,
    remaining: state.remaining,
    over: Math.max(0, progress.total - goal.words),
    deadline,
    history: historyDays(progress, today),
    pace,
    forecast,
  };
}

/** Oś nie sięga dalej w przyszłość, choćby termin był za sto lat. */
export const MAX_AHEAD_DAYS = 1830;

export interface ProgressFrame {
  /** Pierwszy i ostatni dzień osi. */
  from: string;
  to: string;
  /** Dni osi przed dzisiejszym dniem i po nim. */
  past: number;
  ahead: number;
  /** Krzywa rękopisu: dzień liczony od początku osi i słowa, z płaskimi odcinkami między dniami zmian. */
  line: { x: number; words: number }[];
  /** Potrzebne tempo: od dzisiejszej sumy do celu w dniu terminu. `ahead` i `words` to koniec linii na osi. */
  needed: { ahead: number; words: number } | null;
  /** Prognoza w ostatnim tempie; `reaches` mówi, że linia dochodzi do celu, zanim skończy się oś. */
  projected: { ahead: number; words: number; reaches: boolean } | null;
  /** Termin na osi, w dniach od dziś (ujemne: minął, zero: dziś); `null`, gdy go nie ma albo leży poza osią. */
  deadline: number | null;
  /** Najwyższa wartość na wykresie. */
  peak: number;
}

/**
 * Co stoi na wykresie. Z terminem przed nami oś kończy się na terminie: obie linie pokazują wtedy, gdzie rękopis
 * ma być tego dnia i gdzie będzie. Bez niego sięga do dnia z prognozy, ale nie dalej niż dwa razy tyle, ile
 * widać przeszłości (najmniej sześćdziesiąt dni); linia, która nie doszła do celu, kończy się na krawędzi.
 */
export function progressFrame(progress: BookProgress, outlook: Outlook, from: string, today: string): ProgressFrame {
  const past = Math.max(1, daysApart(from, today));
  const line: ProgressFrame["line"] = [{ x: 0, words: wordsOn(progress, from) }];
  let peak = Math.max(outlook.goal, line[0]?.words ?? 0);
  for (const point of progress.points) {
    if (point.day <= from) continue;
    const x = daysApart(from, point.day);
    const last = line[line.length - 1] as { x: number; words: number };
    if (x - 1 > last.x) line.push({ x: x - 1, words: last.words });
    line.push({ x, words: point.words });
    peak = Math.max(peak, point.words);
  }
  const end = line[line.length - 1] as { x: number; words: number };
  if (end.x < past) line.push({ x: past, words: end.words });

  const open = outlook.remaining > 0;
  const untilDeadline = open && outlook.deadline && outlook.deadline.daysLeft > 1 ? outlook.deadline.daysLeft - 1 : 0;
  const rising = open && outlook.pace && outlook.pace.perDay > 0 ? outlook.pace.perDay : 0;
  const ahead = untilDeadline > 0 ? Math.min(untilDeadline, MAX_AHEAD_DAYS) : outlook.forecast ? Math.min(outlook.forecast.days, Math.max(60, past * 2)) : 0;

  const needed = untilDeadline > 0 ? { ahead, words: ahead === untilDeadline ? outlook.goal : outlook.total + (outlook.remaining * ahead) / untilDeadline } : null;
  let projected: ProgressFrame["projected"] = null;
  if (rising > 0 && ahead > 0) {
    const reach = outlook.remaining / rising;
    projected = reach <= ahead ? { ahead: reach, words: outlook.goal, reaches: true } : { ahead, words: outlook.total + rising * ahead, reaches: false };
  }
  const left = outlook.deadline ? outlook.deadline.daysLeft - 1 : null;
  return {
    from,
    to: shiftDay(today, ahead),
    past,
    ahead,
    line,
    needed,
    projected,
    deadline: left !== null && left >= -past && left <= ahead ? left : null,
    peak,
  };
}

export type ProgressUnit = "day" | "week" | "month" | "year";

export interface ProgressPeriod {
  /** Pierwszy i ostatni dzień okresu; skrajne okresy bywają niepełne. */
  from: string;
  to: string;
  /** Zmiana w okresie i słowa rękopisu na jego koniec. */
  change: number;
  words: number;
}

/**
 * Te same liczby co krzywa, okres po okresie, do tabeli pod wykresem: dni przy krótkim zakresie, potem tygodnie
 * (od poniedziałku), miesiące i lata, tak żeby wierszy było najwyżej kilkadziesiąt.
 */
export function progressPeriods(progress: BookProgress, from: string, today: string): { unit: ProgressUnit; periods: ProgressPeriod[] } {
  const span = Math.max(1, daysApart(from, today));
  const unit: ProgressUnit = span <= 14 ? "day" : span <= 98 ? "week" : span <= 760 ? "month" : "year";
  const periods: ProgressPeriod[] = [];
  let before = wordsOn(progress, from);
  let start = shiftDay(from, 1);
  while (start <= today && periods.length < 400) {
    let end = start;
    if (unit === "week") end = shiftDay(start, 6 - weekdayOf(start));
    if (unit === "month") end = shiftDay(`${shiftDay(`${start.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
    if (unit === "year") end = `${start.slice(0, 4)}-12-31`;
    if (end > today) end = today;
    const words = wordsOn(progress, end);
    periods.push({ from: start, to: end, change: words - before, words });
    before = words;
    start = shiftDay(end, 1);
  }
  return { unit, periods };
}

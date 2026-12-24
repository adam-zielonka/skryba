import { MAX_WRITING_SECONDS } from "@skryba/core";
import { pluralForm } from "./history.ts";

/**
 * Czas pisania: suma odstępów między kolejnymi zmianami, które autor zrobił własną ręką, o ile odstęp
 * nie był przerwą. Jedno naciśnięcie po przerwie nie dokłada więc nic, a namysł nad zdaniem krótszy
 * niż `WRITING_GAP_MS` liczy się cały.
 */

/** Przerwa w pisaniu dłuższa niż ta nie wchodzi do czasu pisania. */
export const WRITING_GAP_MS = 60_000;

export interface Typing {
  /** Chwila ostatniej zmiany zrobionej ręką autora; `null`, zanim w tym widoku padła pierwsza. */
  last: number | null;
  /** Milisekundy pisania, których nie zabrała jeszcze żadna wersja. */
  ms: number;
}

/** Kolejna zmiana ręką autora w chwili `now`. */
export function strokeAt(typing: Typing, now: number): Typing {
  const gap = typing.last === null ? -1 : now - typing.last;
  // Zegar cofnięty (zmiana czasu w systemie) daje odstęp ujemny, a uśpiony komputer — bardzo długi: nic się nie dolicza.
  return { last: now, ms: gap >= 0 && gap <= WRITING_GAP_MS ? typing.ms + gap : typing.ms };
}

/** Pełne sekundy, które zabierze następna wersja; reszta poniżej sekundy zostaje w liczniku. */
export function writtenSeconds(ms: number): number {
  return Math.max(0, Math.min(MAX_WRITING_SECONDS, Math.floor(ms / 1000)));
}

/**
 * Czas słowami: „45 min”, „2 godz. 5 min”, „2 godz.”. Poniżej minuty „mniej niż minuta”, bo sekundy
 * udawałyby dokładność, której pomiar nie ma.
 */
export function duration(seconds: number): string {
  if (!(seconds > 0)) return "0\u00a0min";
  if (seconds < 60) return "mniej niż minuta";
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  // Twarda spacja trzyma liczbę przy jednostce: w wąskim kaflu wiersz łamie się między godzinami a minutami.
  if (hours === 0) return `${rest}\u00a0min`;
  return rest === 0 ? `${hours}\u00a0godz.` : `${hours}\u00a0godz. ${rest}\u00a0min`;
}

/** Czas pełnymi słowami, dla czytnika ekranu i dymków: „2 godziny 5 minut”. */
export function durationLong(seconds: number): string {
  if (!(seconds > 0)) return "0 minut";
  if (seconds < 60) return "mniej niż minuta";
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = `${hours} ${pluralForm(hours, "godzina", "godziny", "godzin")}`;
  const m = `${rest} ${pluralForm(rest, "minuta", "minuty", "minut")}`;
  if (hours === 0) return m;
  return rest === 0 ? h : `${h} ${m}`;
}

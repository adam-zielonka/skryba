import type { AiLimitWindow, AiLimits } from "@skryba/core";
import { plural } from "./history.ts";

/**
 * Limit planu subskrypcji słowami dla autora. Serwer podaje okna tak, jak dostał je od narzędzia firmy
 * (`AiLimits`); tu powstają z nich nazwy okien i zdania o tym, kiedy okno liczy się od nowa.
 */

const DAY = 24 * 60;

/** Nazwa okna po jego długości: „5 godzin”, „tydzień”. Okno bez długości nie udaje, że ją ma. */
export function windowName(minutes: number | undefined): string {
  if (!minutes) return "okno limitu";
  if (minutes === 7 * DAY) return "tydzień";
  if (minutes === DAY) return "doba";
  if (minutes % DAY === 0) return plural(minutes / DAY, "dzień", "dni", "dni");
  if (minutes % 60 === 0) return plural(minutes / 60, "godzina", "godziny", "godzin");
  return plural(minutes, "minuta", "minuty", "minut");
}

const clock = new Intl.DateTimeFormat("pl-PL", { hour: "numeric", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long" });
const WEEKDAY = ["w niedzielę", "w poniedziałek", "we wtorek", "w środę", "w czwartek", "w piątek", "w sobotę"];

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Chwila względem dziś, w czasie urządzenia: „dziś o 21:40”, „jutro o 9:00”, „w czwartek o 9:00”, „3 stycznia o 9:00”. */
export function momentLabel(iso: string, now: Date): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.round((startOfDay(date) - startOfDay(now)) / (DAY * 60_000));
  const day = days === 0 ? "dziś" : days === 1 ? "jutro" : days === -1 ? "wczoraj" : days > 1 && days < 7 ? (WEEKDAY[date.getDay()] ?? "") : dayMonth.format(date);
  return `${day} o ${clock.format(date)}`;
}

export interface WindowLine {
  name: string;
  used: number;
  /** Okno odnowiło się, odkąd serwer poznał ten stan: procent jest sprzed odnowienia. */
  stale: boolean;
  /** Co powiedzieć o odnowieniu; puste, gdy narzędzie go nie podało. */
  reset: string;
}

/** Jedno okno do pokazania. Stan Claude bywa dawny (z ostatniej prośby), więc okno mogło się tymczasem odnowić. */
export function windowLine(window: AiLimitWindow, now: Date): WindowLine {
  const when = window.resetsAt ? momentLabel(window.resetsAt, now) : "";
  const stale = !!window.resetsAt && new Date(window.resetsAt).getTime() <= now.getTime();
  return { name: windowName(window.minutes), used: window.used, stale, reset: !when ? "" : stale ? `odnowiło się ${when}` : `odnowi się ${when}` };
}

/** Limit w jednym wierszu, do nagłówka karty: „5 godzin 37%, tydzień 81%”. Okna, które się już odnowiły, pomija. */
export function limitsSummary(limits: AiLimits, now: Date): string {
  const lines = limits.windows.map((window) => windowLine(window, now));
  if (limits.reached && (lines.length === 0 || lines.some((line) => line.used >= 100 && !line.stale))) return "limit planu wyczerpany";
  return lines
    .filter((line) => !line.stale)
    .map((line) => `${line.name} ${line.used}%`)
    .join(", ");
}

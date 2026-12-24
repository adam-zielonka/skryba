import type { Outlook } from "@skryba/core";
import { pluralForm } from "./history.ts";
import { formatFullDate, formatNumber } from "./meta.ts";

/**
 * Postęp rękopisu słowami: to samo, co pokazuje wykres, w dwóch zdaniach, żeby nic nie zależało od najechania
 * wskaźnikiem. Każdy stan ma własne zdanie, które jest prawdą: termin minął, termin jest dziś, cel osiągnięty,
 * rękopis się skrócił, cel bez terminu, historia za krótka na tempo.
 */

/** Mianownik i biernik: „1 słowo”, „2 słowa”, „1 250 słów”. */
const words = (count: number) => `${formatNumber(count)} ${pluralForm(count, "słowo", "słowa", "słów")}`;
/** Dopełniacz, po „brakuje”: „1 słowa”, „2 słów”. */
const ofWords = (count: number) => `${formatNumber(count)} ${count === 1 ? "słowa" : "słów"}`;
const days = (count: number) => `${formatNumber(count)} ${pluralForm(count, "dzień", "dni", "dni")}`;
const left = (count: number) => pluralForm(count, "został", "zostały", "zostało");

/** Jedno zdanie o tym, czym jest krzywa: rozdział, który wszedł do rękopisu niedawno, wnosi całą swoją przeszłość. */
export const PROGRESS_DEFINITION = "Krzywa pokazuje, jak rosły rozdziały, które dziś tworzą rękopis, także zanim do niego trafiły.";

/** Gdzie rękopis stoi wobec celu i terminu. */
export function stateSentence(outlook: Outlook): string {
  const { deadline } = outlook;
  if (outlook.remaining <= 0) {
    // „Przed terminem” jest prawdą tylko wtedy, gdy termin jeszcze nie minął: kiedy cel padł, wykres nie przesądza.
    const when = deadline && deadline.daysLeft >= 1 ? ` przed terminem (${formatFullDate(deadline.day)})` : "";
    const more = outlook.over > 0 ? `o ${words(outlook.over)} więcej niż cel` : "dokładnie tyle, ile zakłada cel";
    return `Cel osiągnięty${when}: rękopis ma ${words(outlook.total)}, ${more}.`;
  }
  const missing = `brakuje ${ofWords(outlook.remaining)}`;
  if (!deadline) return `Do celu ${missing}; cel nie ma terminu.`;
  const date = formatFullDate(deadline.day);
  if (deadline.daysLeft <= 0) {
    const ago = deadline.daysLeft === 0 ? "wczoraj" : `${days(1 - deadline.daysLeft)} temu`;
    return `Termin minął ${ago} (${date}); do celu ${missing}.`;
  }
  if (deadline.daysLeft === 1) return `Termin jest dziś, a do celu ${missing}.`;
  const perDay = deadline.perDay === null ? "" : `: to ${words(deadline.perDay)} dziennie`;
  return `Do celu ${missing}, a do terminu (${date}) ${left(deadline.daysLeft)} ${days(deadline.daysLeft)} razem z dzisiejszym${perDay}.`;
}

/** Ostatnie tempo i to, co z niego wynika; pusty napis, gdy rękopis nie ma jeszcze historii. */
export function paceSentence(outlook: Outlook): string {
  if (outlook.history === 0) return "";
  const { pace, forecast } = outlook;
  if (!pace) return `Rękopis ma dopiero ${days(outlook.history)} historii, więc na prognozę z tempa jest za wcześnie.`;
  const window = `W ostatnich ${pace.days} dniach rękopis`;
  const open = outlook.remaining > 0;
  if (pace.change === 0) return open ? `${window} nie urósł, więc prognozy z tempa nie ma.` : `${window} się nie zmienił.`;
  if (pace.change < 0) return `${window} skrócił się o ${words(-pace.change)}${open ? ", więc prognozy z tempa nie ma" : ""}.`;
  const average = pace.perDay < 1 ? "mniej niż jedno słowo" : words(Math.round(pace.perDay));
  const grew = `${window} urósł o ${words(pace.change)}, średnio ${average} dziennie`;
  if (!forecast) return `${grew}.`;
  if (!forecast.day) return `${grew}; w tym tempie do celu jest ponad 10 lat.`;
  const against =
    forecast.afterDeadline === null ? "" : forecast.afterDeadline > 0 ? `, ${days(forecast.afterDeadline)} po terminie` : forecast.afterDeadline === 0 ? ", w dniu terminu" : `, ${days(-forecast.afterDeadline)} przed terminem`;
  return `${grew}; w tym tempie cel osiągniesz ${formatFullDate(forecast.day)}${against}.`;
}

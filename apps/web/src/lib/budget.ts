import { type AiBudget, aiBudget } from "@skryba/core";
import { sync, useSync } from "../sync.ts";
import { today } from "./actions.ts";
import { go } from "./router.ts";

const KEY = "skryba.budget";
/** Jeden klucz dla obu poziomów: komunikat o pełnym progu zastępuje ten o 80%, jeśli tamten jeszcze wisi. */
const NOTICE = "ai-budget";

const USD = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kwota w dolarach tak, jak pokazują ją statystyki: „4,10 USD”. */
export const usd = (value: number): string => USD.format(value);

/** Stan progu wydatków na Claude w tym miesiącu; `null`, gdy autor progu nie ustawił. */
export function useBudget(): AiBudget | null {
  return aiBudget(useSync().library, today());
}

/**
 * Kwoty do pokazania obok siebie. Koszt pod progiem zaokrągla się w dół do centa: inaczej 4,996 dolara
 * przy progu 5 dolarów stałoby na ekranie jako „5,00 USD z 5,00 USD”, choć próg nie jest jeszcze pełny.
 */
export function budgetAmounts(status: AiBudget): { spent: number; left: number; over: number } {
  const cents = Math.round(status.spent * 1_000_000) / 10_000;
  const spent = (status.level === "over" ? Math.round(cents) : Math.floor(cents)) / 100;
  return { spent, left: Math.max(0, Math.round((status.budget - spent) * 100) / 100), over: Math.max(0, Math.round((spent - status.budget) * 100) / 100) };
}

/** Jednym zdaniem, co się stało z progiem; `null`, dopóki koszt nie dojdzie do 80%. */
export function budgetHeadline(status: AiBudget): string | null {
  if (status.level === "under") return null;
  if (status.level === "near") return "Blisko progu wydatków na Claude";
  return budgetAmounts(status).over > 0 ? "Próg wydatków na Claude przekroczony" : "Próg wydatków na Claude osiągnięty";
}

/** Liczby do tego zdania: ile kosztował miesiąc i jaki jest próg. */
export function budgetDetail(status: AiBudget): string {
  const { spent } = budgetAmounts(status);
  return status.level === "near"
    ? `W tym miesiącu Claude kosztował ${usd(spent)}, czyli ${status.percent}% progu ${usd(status.budget)}.`
    : `W tym miesiącu Claude kosztował ${usd(spent)} przy progu ${usd(status.budget)}.`;
}

/** Te same liczby krótko, tam gdzie miejsca jest mało: „4,10 USD z 5,00 USD”, a po progu „5,20 USD przy progu 5,00 USD”. */
export function budgetSums(status: AiBudget): string {
  const { spent } = budgetAmounts(status);
  return status.level === "over" ? `${usd(spent)} przy progu ${usd(status.budget)}` : `${usd(spent)} z ${usd(status.budget)}`;
}

/** Ostatnie ostrzeżenie, które to urządzenie już pokazało: którego miesiąca, którego progu i na którym poziomie. */
interface Told {
  month: string;
  budget: number;
  level: "near" | "over";
}

/** Przeglądarka, która nie daje pamięci urządzenia (bywa tak w trybie prywatnym), pamięta przynajmniej do zamknięcia karty. */
let remembered: Told | null = null;

function told(): Told | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return remembered;
  }
  try {
    const stored = JSON.parse(raw ?? "null") as Partial<Told> | null;
    if (stored && typeof stored.month === "string" && typeof stored.budget === "number" && (stored.level === "near" || stored.level === "over")) {
      return { month: stored.month, budget: stored.budget, level: stored.level };
    }
  } catch {
    /* zapis nieczytelny: tak, jakby go nie było */
  }
  return null;
}

/**
 * Zapamiętuje, że autor widział już ten poziom progu na tym urządzeniu. Woła to także miejsce, w którym
 * autor sam ustawia próg poniżej kosztu: skutek widzi od razu przy polu, więc komunikat byłby powtórzeniem.
 */
export function markBudgetTold(status: AiBudget | null): void {
  if (!status || status.level === "under") return;
  remembered = { month: status.month, budget: status.budget, level: status.level };
  try {
    localStorage.setItem(KEY, JSON.stringify(remembered));
  } catch {
    /* pamięć niedostępna: zostaje to, co w karcie */
  }
}

/**
 * Ostrzeżenie o progu stoi na ekranie przy narzędziu Claude (`BudgetNote`), więc komunikat o tym samym jest
 * powtórzeniem: schodzi, jeśli wisiał, i nie pada już dla tego poziomu. Na telefonie narzędzie zakrywa ekran,
 * a komunikat czekający na zamknięcie leżał na jego treści, na przykład na „Przywróć rozmowę”.
 */
export function budgetOnScreen(status: AiBudget | null): void {
  if (!status || status.level === "under") return;
  markBudgetTold(status);
  sync().dismissNotice(NOTICE);
}

/**
 * Mówi autorowi raz o dojściu do 80% progu i raz o pełnym progu: jedno ostrzeżenie na poziom, miesiąc
 * i urządzenie, a nie przy każdym zapytaniu. Nowy miesiąc albo inny próg zaczynają liczenie od nowa.
 * Komunikat zostaje do zamknięcia, bo pada raz; stan progu stoi poza tym na stałe w statystykach,
 * w ustawieniach i przy narzędziach Claude.
 */
export function announceBudget(status: AiBudget | null): void {
  if (!status || status.level === "under") return;
  const last = told();
  if (last && last.month === status.month && last.budget === status.budget && (last.level === "over" || last.level === status.level)) return;
  markBudgetTold(status);
  sync().notify({
    // Krótko, bo na telefonie komunikat zasłania dół ekranu, dopóki autor go nie zamknie.
    text: `${budgetHeadline(status)}: ${budgetSums(status)}${status.level === "near" ? ` (${status.percent}%)` : ""}. To ostrzeżenie, nie blokada: Claude działa dalej.`,
    sticky: true,
    key: NOTICE,
    action: { label: "Ustawienia", run: () => go({ name: "settings", section: "claude" }) },
  });
}

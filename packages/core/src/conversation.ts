/**
 * Rozmowa z Claude: pytanie, odpowiedź, dopytanie. API niczego nie pamięta, więc z każdym dopytaniem
 * wcześniejsze pytania i odpowiedzi idą jeszcze raz. Tu jest granica, ile ich idzie: ta sama dla urządzenia
 * (które mówi autorowi, czego Claude już nie dostaje) i dla serwera (który nie ufa temu, co przyszło).
 */

/** Jedna wymiana: pytanie autora i odpowiedź Claude. */
export interface Exchange {
  question: string;
  answer: string;
}

/** Najdłuższe pytanie o tekst. */
export const MAX_QUESTION = 4000;

/** Najdłuższe pytanie do całej biblioteki. */
export const MAX_LIBRARY_QUESTION = 2000;

export interface ConversationLimits {
  /** Najwięcej wcześniejszych wymian wysyłanych z dopytaniem. */
  turns: number;
  /** Najwięcej znaków we wszystkich wysyłanych pytaniach i odpowiedziach razem. */
  chars: number;
}

/**
 * Dziesięć wymian i czterdzieści tysięcy znaków: przy zwykłych odpowiedziach (jeden–trzy tysiące znaków)
 * rozmowa mieści się cała, a dopytanie w bardzo długiej nie kosztuje więcej niż kilkanaście tysięcy tokenów.
 */
export const CONVERSATION_LIMITS: ConversationLimits = { turns: 10, chars: 40_000 };

/** Tyle wymian serwer przyjmie w jednym żądaniu, zanim sam wybierze z nich ostatnie. */
export const MAX_EXCHANGES_SENT = 200;

/** Znak urwanej odpowiedzi. */
const CUT = " […]";

export interface ConversationWindow<T extends Exchange> {
  /** Wymiany, które idą do Claude z następnym pytaniem, od najstarszej. */
  kept: T[];
  /** Ile starszych wymian już nie idzie. */
  dropped: number;
  /** Ostatnia odpowiedź sama przekracza limit, więc idzie tylko jej początek. */
  clipped: boolean;
}

/**
 * Wcześniejsza część rozmowy, która idzie z następnym pytaniem: najnowsze wymiany, które mieszczą się
 * w limicie, bez dziur w środku. Ostatnia wymiana idzie zawsze, bo to o nią autor dopytuje; gdy sama jest
 * dłuższa niż cały limit, jej odpowiedź jest ucinana. Wynik podany tej funkcji drugi raz wraca bez zmian.
 */
export function conversationWindow<T extends Exchange>(history: readonly T[], limits: ConversationLimits = CONVERSATION_LIMITS): ConversationWindow<T> {
  const kept: T[] = [];
  let room = limits.chars;
  let clipped = false;
  for (let index = history.length - 1; index >= 0 && kept.length < limits.turns; index--) {
    const exchange = history[index] as T;
    const size = exchange.question.length + exchange.answer.length;
    if (size > room) {
      if (kept.length === 0) {
        const space = Math.max(0, room - exchange.question.length - CUT.length);
        kept.unshift({ ...exchange, answer: exchange.answer.slice(0, space) + CUT });
        clipped = true;
      }
      break;
    }
    kept.unshift(exchange);
    room -= size;
  }
  return { kept, dropped: history.length - kept.length, clipped };
}

/**
 * Pole `source` tekstu, który autor założył z odpowiedzi Claude („Zachowaj jako notatkę”). Po nim serwer
 * poznaje, że fragment podawany z pytaniem do biblioteki to wcześniejsza odpowiedź, a nie tekst autora;
 * pole przechodzi też przez kopię do pliku i wgranie jej z powrotem. To znacznik, nie podpis: leży już
 * w dziennikach, więc jest ten sam także dla odpowiedzi innego modelu, a czyja to odpowiedź, mówi treść notatki.
 */
export const KEPT_ANSWER_SOURCE = "odpowiedź Claude";

/** Miejsce w tekście, na które wskazała odpowiedź na pytanie do całej biblioteki. */
export interface SourcePlace {
  workId: string;
  at: number;
}

/**
 * Wymiana rozmowy z całą biblioteką. Z dopytaniem idą miejsca, na które wskazała poprzednia odpowiedź:
 * serwer sam bierze spod nich fragmenty, więc treść tekstów nie wraca z urządzenia.
 */
export interface LibraryExchange extends Exchange {
  sources: SourcePlace[];
}

/**
 * Rozmowa z całą biblioteką ma ciaśniejszy limit: z każdym pytaniem idą jeszcze fragmenty tekstów,
 * a odpowiedzi są tu krótkie.
 */
export const LIBRARY_CONVERSATION_LIMITS: ConversationLimits = { turns: 6, chars: 12_000 };

/** Najwięcej miejsc z poprzedniej odpowiedzi, spod których fragmenty idą jeszcze raz z dopytaniem. */
export const MAX_CARRIED_SOURCES = 6;

const MAX_ID = 200;

/** Jedna pozycja przysłanej rozmowy; `null`, gdy ma zły kształt, `undefined`, gdy niczego nie niesie. */
function exchangeFrom(item: unknown, maxQuestion: number): Exchange | null | undefined {
  if (typeof item !== "object" || item === null) return null;
  const { question, answer } = item as { question?: unknown; answer?: unknown };
  if (typeof question !== "string" || typeof answer !== "string") return null;
  const asked = question.trim().slice(0, maxQuestion);
  return asked && answer.trim() ? { question: asked, answer } : undefined;
}

/**
 * Rozmowa przysłana z urządzenia. `null` znaczy, że to nie jest lista pytań z odpowiedziami; wymiana
 * bez pytania albo bez odpowiedzi niczego nie niesie i jest pomijana.
 */
export function exchangesFrom(value: unknown, maxQuestion = MAX_QUESTION): Exchange[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_EXCHANGES_SENT) return null;
  const list: Exchange[] = [];
  for (const item of value) {
    const exchange = exchangeFrom(item, maxQuestion);
    if (exchange === null) return null;
    if (exchange) list.push(exchange);
  }
  return list;
}

/**
 * Rozmowa z całą biblioteką przysłana z urządzenia. Miejsca źródeł są nieobowiązkowe; miejsce o złym
 * kształcie unieważnia całość, tak jak zła wymiana, a ponad limit zostają pierwsze, czyli najważniejsze.
 */
export function libraryExchangesFrom(value: unknown): LibraryExchange[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_EXCHANGES_SENT) return null;
  const list: LibraryExchange[] = [];
  for (const item of value) {
    const exchange = exchangeFrom(item, MAX_LIBRARY_QUESTION);
    if (exchange === null) return null;
    const given = (item as { sources?: unknown }).sources;
    if (given !== undefined && !Array.isArray(given)) return null;
    const sources: SourcePlace[] = [];
    for (const place of (given ?? []) as unknown[]) {
      if (typeof place !== "object" || place === null) return null;
      const { workId, at } = place as { workId?: unknown; at?: unknown };
      if (typeof workId !== "string" || workId === "" || workId.length > MAX_ID || typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) return null;
      if (sources.length < MAX_CARRIED_SOURCES) sources.push({ workId, at });
    }
    if (exchange) list.push({ ...exchange, sources });
  }
  return list;
}

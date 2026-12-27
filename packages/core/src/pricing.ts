import { type AiEffort, aiProviderOf } from "./assistant.ts";
import { type Library, entryOf } from "./state.ts";

/**
 * Ceny modeli i szacunek kosztu, zanim cokolwiek do nich pójdzie. Z tej samej tabeli serwer liczy koszt
 * każdego wywołania (`ai.used`), a urządzenie mówi autorowi, ile może kosztować sprawdzenie wielu
 * rozdziałów naraz: gdyby tabele były dwie, szacunek i rachunek rozeszłyby się przy pierwszej zmianie cen.
 */

/** USD za milion tokenów: wejście, wyjście, odczyt z pamięci podręcznej, zapis do niej. */
export type AiPrice = readonly [input: number, output: number, cacheRead: number, cacheWrite: number];

/**
 * Poza modelami z listy wyboru są tu te, na które API samo przechodzi po odmowie (`fallbacks`), bo koszt
 * liczy się według modelu, który faktycznie odpowiedział.
 */
export const AI_PRICES: Readonly<Record<string, AiPrice>> = {
  "claude-opus-5-6": [4, 20, 0.2, 5],
  "claude-sonnet-5-6": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
  "claude-fable-5-2": [8, 40, 0.2, 10],
  "claude-fable-5-1": [10, 50, 0.25, 12.5],
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-opus-5": [5, 25, 0.5, 6.25],
  "claude-opus-4-8": [5, 25, 0.5, 6.25],
  "claude-sonnet-5": [2, 10, 0.2, 2.5],
  "gpt-6.3-astra": [8, 40, 0.4, 10],
  "gpt-6.2-sol": [2, 10, 0.1, 2.5],
  "gpt-6.1-terra": [1, 5, 0.05, 1.25],
  "gpt-6-luna": [0.1, 0.5, 0.01, 0.125],
};

/**
 * Modele, które liczą drożej całą prośbę, gdy jej wejście (razem z odczytem i zapisem pamięci podręcznej)
 * przekracza `over` tokenów: Claude Haiku 5.5 i modele OpenAI. Pozostałe mają jedną cenę niezależnie od długości.
 */
export const AI_LONG_PROMPT: Readonly<Record<string, { over: number; price: AiPrice }>> = {
  "claude-haiku-5-5": { over: 100_000, price: [0.5, 2.5, 0.05, 0.625] },
  "gpt-6.3-astra": { over: 272_000, price: [16, 60, 0.8, 20] },
  "gpt-6.2-sol": { over: 272_000, price: [4, 15, 0.2, 5] },
  "gpt-6.1-terra": { over: 272_000, price: [2, 7.5, 0.1, 2.5] },
  "gpt-6-luna": { over: 272_000, price: [0.2, 0.75, 0.02, 0.25] },
};

/** Cena dla modelu, którego tabela nie zna i którego nie zastępuje model serwera: lepiej policzyć coś niż nic. */
const UNKNOWN_MODEL_PRICE: AiPrice = [4, 20, 0.2, 5];

/**
 * Limit odpowiedzi razem z rozumowaniem. Głębszy namysł zużywa z niego więcej, więc dostaje większy zapas,
 * żeby wynik nie urwał się w połowie. To także najwięcej, ile jedna odpowiedź może kosztować.
 */
export const AI_MAX_TOKENS: Readonly<Record<AiEffort, number>> = { low: 16000, medium: 16000, high: 32000, xhigh: 64000, max: 64000 };

/** OpenAI zaleca zostawić na rozumowanie i odpowiedź co najmniej tyle: poniżej odpowiedź bywa pusta, choć płatna. */
const OPENAI_LEAST_TOKENS = 25_000;

/** Limit odpowiedzi tego modelu przy tej głębokości rozumowania. */
export const aiMaxTokens = (model: string, effort: AiEffort): number =>
  aiProviderOf(model) === "openai" ? Math.max(OPENAI_LEAST_TOKENS, AI_MAX_TOKENS[effort]) : AI_MAX_TOKENS[effort];

/** Tokeny jednej próby odpowiedzi, tak jak rozlicza je API. */
export interface AiTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Cena, po której API policzy zapytanie tego modelu o takim wejściu; `known` to model, którego ceny wziąć dla nieznanego. */
export function aiPriceOf(model: string, promptTokens: number, known?: string): AiPrice {
  const long = entryOf(AI_LONG_PROMPT, model);
  if (long && promptTokens > long.over) return long.price;
  return entryOf(AI_PRICES, model) ?? entryOf(AI_PRICES, known) ?? UNKNOWN_MODEL_PRICE;
}

/** Koszt jednej próby w dolarach. */
export function aiCost(model: string, tokens: AiTokens, known?: string): number {
  const price = aiPriceOf(model, tokens.input + tokens.cacheRead + tokens.cacheWrite, known);
  return (tokens.input * price[0] + tokens.output * price[1] + tokens.cacheRead * price[2] + tokens.cacheWrite * price[3]) / 1_000_000;
}

/**
 * Jedno wywołanie do oszacowania, w znakach. Liczby tokenów zna dopiero model (jego licznik wymaga wysłania
 * tekstu), więc urządzenie liczy z liczby znaków, w dwóch granicach.
 */
export interface CallChars {
  /** Zwykłe wejście: polecenia i tekst bez znacznika pamięci podręcznej. */
  plain: number;
  /**
   * Wejście ze znacznikiem pamięci podręcznej, którego żadne wcześniejsze wywołanie tej serii nie zapisało.
   * Dolna granica liczy je jak zwykłe wejście (za krótki początek prośby w pamięci podręcznej nie staje),
   * górna jak zapis do pamięci, który jest droższy.
   */
  marked: number;
  /**
   * Wejście, które poprzednie wywołanie serii zapisało w pamięci podręcznej. Dolna granica liczy odczyt,
   * górna ponowny zapis: wpis żyje pięć minut od początku wywołania, więc długi namysł go przeczeka.
   */
  repeated: number;
}

/** Polski tekst literacki: od jednego tokena na trzy znaki do jednego na 1,6 znaku. To granice, nie licznik. */
export const CHARS_PER_TOKEN = { most: 3, least: 1.6 } as const;

/** Odpowiedź bez uwag i prawie bez namysłu: tyle tokenów kosztuje sam jej kształt. */
const SHORTEST_ANSWER_TOKENS = 100;

export interface CostRange {
  /** Dolna granica w dolarach: krótkie odpowiedzi, oszczędny przelicznik znaków, pamięć podręczna trafiona. */
  low: number;
  /** Górna granica: każda odpowiedź dochodzi do limitu długości, przelicznik najgorszy, pamięć podręczna chybiona. */
  high: number;
  calls: number;
  /** Limit jednej odpowiedzi w tokenach przy tej głębokości rozumowania. */
  answerLimit: number;
}

/**
 * Koszt serii wywołań jako przedział. Górna granica zakłada jedną próbę na wywołanie: gdy model odmówi
 * i odpowie za niego inny, API policzy obie (`billedAttempts` na serwerze).
 */
export function estimateCost(model: string, effort: AiEffort, calls: readonly CallChars[]): CostRange {
  const answerLimit = aiMaxTokens(model, effort);
  let low = 0;
  let high = 0;
  for (const call of calls) {
    const few = (chars: number) => Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN.most);
    const many = (chars: number) => Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN.least);
    low += aiCost(model, { input: few(call.plain) + few(call.marked), output: SHORTEST_ANSWER_TOKENS, cacheRead: few(call.repeated), cacheWrite: 0 });
    high += aiCost(model, { input: many(call.plain), output: answerLimit, cacheRead: 0, cacheWrite: many(call.marked) + many(call.repeated) });
  }
  return { low, high, calls: calls.length, answerLimit };
}

/** Ile dotąd kosztowało w tej bibliotece jedno wywołanie danego rodzaju tym modelem; `null`, gdy takich nie było. */
export function pastCallCost(lib: Library, kind: string, model: string): { calls: number; average: number } | null {
  let calls = 0;
  let cost = 0;
  for (const bucket of Object.values(lib.aiLog)) {
    for (const entry of Object.values(bucket)) {
      if (entry.kind !== kind || entry.model !== model) continue;
      calls += entry.calls;
      cost += entry.costUsd;
    }
  }
  return calls > 0 ? { calls, average: cost / calls } : null;
}

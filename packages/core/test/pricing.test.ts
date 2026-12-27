import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AI_MAX_TOKENS,
  aiMaxTokens,
  aiProviderOf,
  AI_MODELS,
  AI_PRICES,
  type AnyDraftEvent,
  CHARS_PER_TOKEN,
  type Library,
  aiCost,
  aiPriceOf,
  apply,
  currentAiModel,
  emptyLibrary,
  estimateCost,
  pastCallCost,
  validate,
} from "../src/index.ts";

let n = 0;
function used(kind: string, model: string, costUsd: number, at = "2026-03-02T09:00:00.000Z"): AnyDraftEvent {
  return { id: `pr${++n}`, at, device: "serwer", type: "ai.used", payload: { kind, model, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd } } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[]): Library {
  let lib = emptyLibrary();
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

/** Zaokrąglenie do części centa: liczby zmiennoprzecinkowe nie muszą się zgadzać co do ostatniego bitu. */
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} zamiast ${expected}`);

const HAIKU_LONG = 100_000;

test("każdy model z listy wyboru ma swoją cenę, także ten, na który zamienia się starszy identyfikator", () => {
  for (const model of AI_MODELS) {
    assert.ok(AI_PRICES[model.id], `brak ceny dla ${model.id}`);
    assert.ok(AI_PRICES[currentAiModel(model.id)], `brak ceny następcy ${model.id}`);
  }
  // Identyfikatory z dzienników sprzed zmiany wydania: `apply` zamienia je na następcę, który cenę ma.
  for (const old of ["claude-opus-5-5", "claude-sonnet-5-5"]) assert.ok(AI_PRICES[currentAiModel(old)], old);
  for (const [model, price] of Object.entries(AI_PRICES)) {
    assert.equal(price.length, 4, model);
    for (const part of price) assert.ok(Number.isFinite(part) && part > 0, model);
    // Odczyt z pamięci podręcznej jest tańszy od zwykłego wejścia, zapis droższy: na tym stoi szacunek.
    assert.ok(price[2] < price[0] && price[3] > price[0], model);
  }
});

test("koszt próby liczy cztery rodzaje tokenów po cenie modelu", () => {
  // 1000 wejścia po 4 $, 500 wyjścia po 20 $, 2000 odczytu po 0,2 $, 300 zapisu po 5 $ za milion.
  near(aiCost("claude-opus-5-6", { input: 1000, output: 500, cacheRead: 2000, cacheWrite: 300 }), (1000 * 4 + 500 * 20 + 2000 * 0.2 + 300 * 5) / 1e6);
  near(aiCost("claude-sonnet-5-6", { input: 10_000, output: 0, cacheRead: 0, cacheWrite: 0 }), 0.02);
  assert.equal(aiCost("claude-opus-5-6", { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), 0);
});

test("Haiku liczy drożej prośbę ponad sto tysięcy tokenów wejścia, razem z pamięcią podręczną; inne modele nie", () => {
  assert.deepEqual(aiPriceOf("claude-haiku-5-5", HAIKU_LONG), [0.1, 0.5, 0.01, 0.125]);
  assert.deepEqual(aiPriceOf("claude-haiku-5-5", HAIKU_LONG + 1), [0.5, 2.5, 0.05, 0.625]);
  assert.deepEqual(aiPriceOf("claude-opus-5-6", 900_000), AI_PRICES["claude-opus-5-6"]);
  // Granicę przekraczają razem wejście, odczyt i zapis, nie samo wejście.
  near(aiCost("claude-haiku-5-5", { input: 40_000, output: 1000, cacheRead: 40_000, cacheWrite: 20_000 }), (40_000 * 0.1 + 1000 * 0.5 + 40_000 * 0.01 + 20_000 * 0.125) / 1e6);
  near(aiCost("claude-haiku-5-5", { input: 40_000, output: 1000, cacheRead: 40_000, cacheWrite: 20_001 }), (40_000 * 0.5 + 1000 * 2.5 + 40_000 * 0.05 + 20_001 * 0.625) / 1e6);
});

test("model, którego tabela nie zna, liczy się po cenie modelu serwera, a bez niego po cenie domyślnej", () => {
  assert.deepEqual(aiPriceOf("claude-nieznany-9", 10, "claude-sonnet-5-6"), AI_PRICES["claude-sonnet-5-6"]);
  assert.deepEqual(aiPriceOf("claude-nieznany-9", 10), [4, 20, 0.2, 5]);
  assert.deepEqual(aiPriceOf("claude-nieznany-9", 10, "też-nieznany"), [4, 20, 0.2, 5]);
  // Nazwa, która jest polem każdego obiektu, nie może trafić na coś, co ceną nie jest.
  for (const odd of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.deepEqual(aiPriceOf(odd, 10), [4, 20, 0.2, 5], odd);
    assert.deepEqual(aiPriceOf(odd, HAIKU_LONG + 5, odd), [4, 20, 0.2, 5], odd);
    assert.ok(Number.isFinite(aiCost(odd, { input: 5, output: 5, cacheRead: 5, cacheWrite: 5 })), odd);
  }
});

test("szacunek to przedział: dół z krótkiej odpowiedzi i oszczędnego przelicznika, góra z limitu odpowiedzi", () => {
  // Jedno wywołanie bez pamięci podręcznej: 30 000 znaków.
  const one = estimateCost("claude-opus-5-6", "high", [{ plain: 30_000, marked: 0, repeated: 0 }]);
  assert.equal(one.calls, 1);
  assert.equal(one.answerLimit, AI_MAX_TOKENS.high);
  // Dół: 30 000 / 3 = 10 000 tokenów wejścia i 100 tokenów odpowiedzi.
  near(one.low, (10_000 * 4 + 100 * 20) / 1e6);
  // Góra: 30 000 / 1,6 = 18 750 tokenów wejścia i cała odpowiedź do limitu 32 000 tokenów.
  near(one.high, (18_750 * 4 + 32_000 * 20) / 1e6);
  assert.ok(one.low < one.high);
  assert.equal(CHARS_PER_TOKEN.most, 3);
  assert.equal(CHARS_PER_TOKEN.least, 1.6);
});

test("głębsze rozumowanie podnosi tylko górną granicę, a tańszy model obie", () => {
  const calls = [{ plain: 12_000, marked: 0, repeated: 0 }];
  const low = estimateCost("claude-opus-5-6", "low", calls);
  const max = estimateCost("claude-opus-5-6", "max", calls);
  assert.equal(low.low, max.low);
  assert.ok(max.high > low.high);
  near(max.high - low.high, ((AI_MAX_TOKENS.max - AI_MAX_TOKENS.low) * 20) / 1e6);
  const cheap = estimateCost("claude-haiku-5-5", "low", calls);
  assert.ok(cheap.low < low.low && cheap.high < low.high);
});

test("tło ze znacznikiem pamięci podręcznej: dół liczy trafienie, góra ponowny zapis", () => {
  // Wywołanie z 60 000 znaków nowego tła, 90 000 znaków tła zapisanego przez poprzednie i 6000 znaków zwykłych.
  const range = estimateCost("claude-opus-5-6", "medium", [{ plain: 6000, marked: 60_000, repeated: 90_000 }]);
  // Dół: nowe tło jak zwykłe wejście (2000 + 20 000 tokenów), stare jako odczyt (30 000 tokenów).
  near(range.low, (22_000 * 4 + 100 * 20 + 30_000 * 0.2) / 1e6);
  // Góra: zwykłe 3750 tokenów, a całe tło (37 500 + 56 250 tokenów) zapisane od nowa.
  near(range.high, (3750 * 4 + 16_000 * 20 + 93_750 * 5) / 1e6);
});

test("seria sumuje wywołania, pusta seria nic nie kosztuje, a ujemna długość nie odejmuje", () => {
  const a = { plain: 3000, marked: 0, repeated: 0 };
  const b = { plain: 9000, marked: 3000, repeated: 1500 };
  const both = estimateCost("claude-sonnet-5-6", "high", [a, b]);
  const first = estimateCost("claude-sonnet-5-6", "high", [a]);
  const second = estimateCost("claude-sonnet-5-6", "high", [b]);
  near(both.low, first.low + second.low);
  near(both.high, first.high + second.high);
  assert.equal(both.calls, 2);
  assert.deepEqual(estimateCost("claude-sonnet-5-6", "high", []), { low: 0, high: 0, calls: 0, answerLimit: AI_MAX_TOKENS.high });
  const odd = estimateCost("claude-sonnet-5-6", "low", [{ plain: -500, marked: -1, repeated: -1 }]);
  near(odd.low, (100 * 10) / 1e6);
  near(odd.high, (AI_MAX_TOKENS.low * 10) / 1e6);
});

test("długa prośba do Haiku jest w szacunku liczona drożej, tak jak policzy ją API", () => {
  // 400 000 znaków: dół to 133 334 tokeny, czyli już ponad granicę stu tysięcy.
  const long = estimateCost("claude-haiku-5-5", "low", [{ plain: 400_000, marked: 0, repeated: 0 }]);
  near(long.low, (133_334 * 0.5 + 100 * 2.5) / 1e6);
  near(long.high, (250_000 * 0.5 + AI_MAX_TOKENS.low * 2.5) / 1e6);
  // 200 000 znaków: dół mieści się w zwykłej cenie (66 667 tokenów), góra już nie (125 000).
  const edge = estimateCost("claude-haiku-5-5", "low", [{ plain: 200_000, marked: 0, repeated: 0 }]);
  near(edge.low, (66_667 * 0.1 + 100 * 0.5) / 1e6);
  near(edge.high, (125_000 * 0.5 + AI_MAX_TOKENS.low * 2.5) / 1e6);
});

test("dotychczasowy koszt wywołania liczy się z dziennika: tylko ten rodzaj i ten model, przez wszystkie miesiące", () => {
  const lib = fold([
    used("korekta", "claude-opus-5-6", 0.1, "2026-01-12T09:00:00.000Z"),
    used("korekta", "claude-opus-5-6", 0.3, "2026-03-02T09:00:00.000Z"),
    used("korekta", "claude-opus-5-6", 0.2, "2026-03-02T09:20:00.000Z"),
    used("korekta", "claude-sonnet-5-6", 5, "2026-03-02T10:00:00.000Z"),
    used("spójność", "claude-opus-5-6", 7, "2026-03-02T11:00:00.000Z"),
  ]);
  const past = pastCallCost(lib, "korekta", "claude-opus-5-6");
  assert.equal(past?.calls, 3);
  near(past?.average ?? 0, 0.2);
  assert.equal(pastCallCost(lib, "korekta", "claude-haiku-5-5"), null);
  assert.equal(pastCallCost(lib, "słownik", "claude-opus-5-6"), null);
  assert.equal(pastCallCost(emptyLibrary(), "korekta", "claude-opus-5-6"), null);
});

test("modele OpenAI liczą drożej całą prośbę ponad 272 000 tokenów i mają większy najmniejszy limit odpowiedzi", () => {
  for (const model of AI_MODELS.filter((item) => aiProviderOf(item.id) === "openai")) {
    const [input, output, read, write] = AI_PRICES[model.id] ?? assert.fail(model.id);
    assert.deepEqual(aiPriceOf(model.id, 272_000), [input, output, read, write], model.id);
    const long = aiPriceOf(model.id, 272_001);
    for (const [index, times] of [2, 1.5, 2, 2].entries()) near(long[index] ?? 0, ([input, output, read, write][index] ?? 0) * times);
  }
  assert.equal(aiMaxTokens("gpt-6.2-sol", "low"), 25_000);
  assert.equal(aiMaxTokens("gpt-6.2-sol", "high"), AI_MAX_TOKENS.high);
  assert.equal(aiMaxTokens("claude-opus-5-6", "low"), AI_MAX_TOKENS.low);
  assert.equal(estimateCost("gpt-6.2-sol", "low", []).answerLimit, 25_000);
});

test("firmę modelu rozstrzyga nazwa, także spoza listy", () => {
  for (const model of ["gpt-6-luna", "gpt-9", "o3", "ft:gpt-6:x"]) assert.equal(aiProviderOf(model), "openai", model);
  for (const model of ["claude-opus-5-6", "claude-nieznany", "opus", ""]) assert.equal(aiProviderOf(model), "anthropic", model);
});

import type Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ModelReply, ModelRequest } from "./ai.ts";
import { AiError, AiTruncated } from "./ai-error.ts";

/**
 * Prośby do modeli OpenAI (Responses API). `Ai` układa każdą prośbę raz, w kształcie Messages API,
 * a ten plik ją przekłada: polecenia zadań są dzięki temu jedne dla obu firm.
 */

type Input = OpenAI.Responses.ResponseInput;
type Content = OpenAI.Responses.ResponseInputContent;
type Block = Anthropic.Beta.BetaContentBlockParam;

function contentOf(block: Block, marked: boolean): Content {
  if (block.type === "text") {
    return { type: "input_text", text: block.text, ...(marked ? { prompt_cache_breakpoint: { mode: "explicit" as const } } : {}) };
  }
  if (block.type === "image" && block.source.type === "base64") {
    return { type: "input_image", detail: "high", image_url: `data:${block.source.media_type};base64,${block.source.data}` };
  }
  throw new Error(`Prośby do OpenAI nie przenoszą bloku „${block.type}”.`);
}

/**
 * Znacznik pamięci podręcznej dostaje każdy blok aż do ostatniego, który ma go u Claude, a nie tylko tamte miejsca.
 * Claude sam szuka zapisu kilkanaście bloków wstecz; OpenAI sprawdza wyłącznie miejsca ze znacznikiem w tej prośbie
 * i porównuje początek razem ze znacznikami. Znacznik, który wędruje z każdym rozdziałem albo dopytaniem, nie trafiłby
 * więc nigdy (sprawdzone na API 27.12.2026). Płaci się za tokeny zapisu, nie za liczbę znaczników.
 */
function inputOf(request: ModelRequest): Input {
  const groups = [
    // Polecenia idą wiadomością, nie polem `instructions`: tego pola nowsze modele nie czytają z pamięci podręcznej.
    { role: "developer" as const, blocks: request.system as Block[] },
    ...request.messages.map((message) => ({
      role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
      blocks: typeof message.content === "string" ? [{ type: "text", text: message.content } satisfies Block] : (message.content ?? []),
    })),
  ];
  const lastMark = groups.flatMap((group) => group.blocks).findLastIndex((block) => block.type === "text" && !!block.cache_control);
  let at = 0;
  return groups.map(({ role, blocks }) => {
    const content = blocks.map((block) => contentOf(block, at++ <= lastMark));
    if (role !== "assistant") return { role, content };
    return { role, phase: "final_answer" as const, content: blocks.map((block) => (block.type === "text" ? block.text : "")).join("") };
  });
}

const REFUSED = "GPT odmówił przetworzenia tego fragmentu.";
const LIMITED = "Limit zapytań do OpenAI został chwilowo wyczerpany. Spróbuj za chwilę.";
const UNFUNDED = "Na koncie OpenAI skończyły się środki albo osiągnięto jego limit wydatków. Sprawdź rozliczenia w konsoli OpenAI.";
/** Kody, którymi OpenAI mówi o koncie bez środków: dawny, obecny dla kont przedpłaconych i limit wydatków. */
const NO_FUNDS = new Set(["insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached"]);

/** Błąd zapytania słowami dla autora. Status 503 mówi serii rozdziałów, że następne też się nie udadzą. */
function requestError(error: unknown, model: string): unknown {
  if (error instanceof OpenAI.AuthenticationError) return new AiError("Klucz API OpenAI został odrzucony. Sprawdź go w Ustawieniach → AI i dyktowanie albo w konfiguracji serwera.", 503);
  // O pustym koncie API mówi kodem błędu, także pod statusem „za dużo zapytań”, a wtedy czekanie nic nie da.
  if (error instanceof OpenAI.APIError && NO_FUNDS.has(error.code ?? "")) return new AiError(UNFUNDED, 503, "funds");
  if (error instanceof OpenAI.RateLimitError) return new AiError(LIMITED, 429);
  if (error instanceof OpenAI.NotFoundError) return new AiError(`Konto OpenAI nie ma dostępu do modelu ${model}. Wybierz inny model w ustawieniach.`, 503);
  if (error instanceof OpenAI.APIError) return new AiError(`OpenAI zwróciło błąd ${error.status ?? ""}: ${error.message}`);
  return error;
}

/** Dlaczego z odpowiedzi nie da się skorzystać; `null`, gdy jest cała. */
function failureOf(response: OpenAI.Responses.Response, refused: boolean): AiError | null {
  if (refused || response.incomplete_details?.reason === "content_filter") return new AiError(REFUSED, 422);
  if (response.incomplete_details?.reason === "max_output_tokens") return new AiTruncated();
  if (response.status === "completed") return null;
  if (NO_FUNDS.has(response.error?.code ?? "")) return new AiError(UNFUNDED, 503, "funds");
  if (response.error?.code === "rate_limit_exceeded") return new AiError(LIMITED, 429);
  return new AiError(`OpenAI nie dokończyło odpowiedzi${response.error ? `: ${response.error.message}` : "."}`);
}

export async function askOpenAi(client: OpenAI, request: ModelRequest): Promise<ModelReply> {
  const { type, name, strict, schema } = zodTextFormat(request.schema, "odpowiedz");
  let ended: OpenAI.Responses.Response | null = null;
  try {
    // Strumień z tego samego powodu co przy Claude: cicha minuta namysłu nie może zerwać połączenia. Bez pomocnika
    // `responses.stream`: ten sam czyta JSON i na odpowiedzi urwanej w połowie rzuca błąd, z którym ginie jej koszt.
    const stream = await client.responses.create({
      model: request.model,
      input: inputOf(request),
      max_output_tokens: request.maxTokens,
      reasoning: { effort: request.effort },
      text: { format: { type, name, strict, schema } },
      // Bez tego OpenAI trzyma treść prośby i odpowiedzi na koncie przez co najmniej 30 dni.
      store: false,
      // Tylko nasze znaczniki: domyślny dopisywałby do pamięci podręcznej, za dopłatą, także to, czego nikt drugi raz nie przeczyta.
      prompt_cache_options: { mode: "explicit" },
      stream: true,
    });
    for await (const event of stream) {
      if (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed") ended = event.response;
    }
  } catch (error) {
    throw requestError(error, request.model);
  }
  if (!ended) throw new AiError("Połączenie z OpenAI urwało się w połowie odpowiedzi. Spróbuj ponownie.");
  const response: OpenAI.Responses.Response = ended;
  let text = "";
  let refused = false;
  for (const item of response.output) {
    if (item.type !== "message" || item.phase === "commentary") continue;
    for (const part of item.content) {
      if (part.type === "refusal") refused = true;
      else text += part.text;
    }
  }
  const usage = response.usage;
  const cacheRead = usage?.input_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage?.input_tokens_details?.cache_write_tokens ?? 0;
  return {
    // `input_tokens` to całe wejście, razem z pamięcią podręczną; cennik liczy te części osobno.
    billed: usage ? [{ model: request.model, input: Math.max(0, usage.input_tokens - cacheRead - cacheWrite), output: usage.output_tokens, cacheRead, cacheWrite }] : [],
    text,
    failure: failureOf(response, refused),
  };
}

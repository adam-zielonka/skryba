import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import {
  AI_PROVIDERS,
  AI_PROVIDER_META,
  type AiChannel,
  type AiEffort,
  type AiLimits,
  type AiProvider,
  type AiTask,
  type DetailsProposal,
  type PrecedingContext,
  type ShelfKind,
  aiChoice,
  aiCost,
  aiMaxTokens,
  aiProviderOf,
  bareQuote,
  cleanProposal,
  conversationWindow,
  isIsoDate,
} from "@skryba/core";
import type {
  AskResult,
  CoherenceResult,
  DefinitionResult,
  Exchange,
  Passage,
  ProofreadResult,
  Work,
} from "@skryba/core";
import OpenAI from "openai";
import { AiError, AiTruncated } from "./ai-error.ts";
import type { Engine } from "./engine.ts";
import { askOpenAi } from "./openai.ts";
import type { Channel, ChannelSource } from "./providers.ts";
import { askClaudeCode, askCodex } from "./subscription.ts";

export { AiError, AiTruncated } from "./ai-error.ts";

/**
 * Odmowy, za które API nie liczy tokenów, jeśli model nie zdążył nic napisać (`null` to odmowa
 * bez nazwanej kategorii). Każda inna odmowa i każda przerwana w połowie odpowiedzi jest płatna.
 */
const FREE_REFUSALS = new Set<string | null>(["cyber", "cryptanalysis", "general_harms", null]);

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const VOICE = "Głos, rytm i dobór słów są jego — nie wygładzaj ich i nie przepisuj zdań po swojemu.";

/**
 * Tekst idzie do Claude znak w znak, razem ze znacznikami Skryby (`packages/core/src/markup.ts`). Bez tego
 * zdania korekta poprawiałaby uwagi, które autor zostawił sobie, a streszczenie brałoby je za treść.
 */
const MARKS = "Zapis tekstu: „%% … %%” to uwaga autora dla siebie, na marginesie, której czytelnik nie zobaczy; „[^1]” to odsyłacz do przypisu, a wiersz zaczynający się od „[^1]:” jego treść; adresy zaczynające się od „skryba:” wskazują inny tekst albo obraz.";

/**
 * Wcześniejsza część rozmowy z całą biblioteką jako jeden blok. Idzie w treści wiadomości, nie jako osobne
 * tury: każde pytanie ma własne, na nowo ponumerowane fragmenty, a dawna odpowiedź nie jest dla nowej źródłem.
 */
function talkBlock(history: readonly Exchange[]): string {
  const turns = history.map((exchange) => `<pytanie>\n${exchange.question}\n</pytanie>\n<odpowiedź>\n${exchange.answer}\n</odpowiedź>`);
  return `<rozmowa>\n${turns.join("\n")}\n</rozmowa>`;
}

const Suggestions = z.object({
  suggestions: z.array(
    z.object({
      original: z.string(),
      replacement: z.string(),
      explanation: z.string(),
      // Krótkie pole zamyka element listy: gdy ostatni jest długi tekst, nowsze modele potrafią urwać listę po pierwszym elemencie.
      category: z.enum(["ortografia", "interpunkcja", "gramatyka", "styl"]),
    }),
  ),
  summary: z.string(),
});

const Definition = z.object({
  lemma: z.string(),
  partOfSpeech: z.string(),
  definitions: z.array(z.string()),
  synonyms: z.array(z.string()),
  examples: z.array(z.string()),
  spellingNote: z.string(),
  fitsContext: z.string(),
});

const Coherence = z.object({
  summary: z.string(),
  findings: z.array(
    z.object({
      quote: z.string(),
      issue: z.string(),
      suggestion: z.string(),
      severity: z.enum(["sprzeczność", "niejasność", "drobiazg"]),
    }),
  ),
});

const Transcript = z.object({ text: z.string() });

const LibraryQueries = z.object({ queries: z.array(z.string()) });

const LibraryReply = z.object({
  answer: z.string(),
  sources: z.array(z.object({ quote: z.string(), fragment: z.number() })),
});

const PhotoTranscript = z.object({
  entries: z.array(
    z.object({
      text: z.string(),
      writtenDate: z.string().nullable(),
      writtenTime: z.string().nullable(),
      pages: z.array(z.number()),
      continues: z.boolean(),
    }),
  ),
});

const Filing = z.object({
  shelf: z.string().nullable(),
  title: z.string(),
  reason: z.string(),
});

const Details = z.object({
  title: z.string(),
  synopsis: z.string(),
  tags: z.array(z.string()),
});

/** Czym jest tekst w swoim zbiorze: od tego zależy, jaki tytuł do niego pasuje. */
const DESCRIBED_AS: Record<ShelfKind, string> = { book: "rozdział książki", journal: "wpis w dzienniku", collection: "tekst w teczce" };

/** Zbiór w skrócie: tyle, ile trzeba, żeby dobrać miejsce dla zapisku. */
export interface ShelfBrief {
  name: string;
  /** „książka”, „dziennik” albo „teczka”. */
  kind: string;
  description: string;
  works: number;
  /** Kilka ostatnich tytułów: pokazują, co autor tam odkłada i jak tytułuje. */
  recentTitles: string[];
}

/** Wcześniejsza decyzja autora: z niej Claude uczy się jego podziału tekstów. */
export interface FilingExample {
  excerpt: string;
  shelf: string;
  title: string;
  /** Zbiór, który Claude wtedy zaproponował; inny niż `shelf`, gdy autor poprawił propozycję. */
  suggested?: string | null;
}

/** Jeden wpis odczytany z serii zdjęć. */
export interface PhotoEntry {
  text: string;
  /** Data zapisana przez autora na kartce, RRRR-MM-DD. */
  date: string | null;
  /** Godzina zapisana na kartce, GG:MM. */
  time: string | null;
  /** Numery zdjęć z serii (od 1), na których jest ten wpis. */
  pages: number[];
}

/** Wynik przepisania serii zdjęć: jeden wpis albo kilka, gdy autor prosił o podział. */
export interface PhotoReading {
  entries: PhotoEntry[];
}

/** Najwięcej zdjęć i bajtów w jednej prośbie: całość musi zmieścić się w limicie wielkości zapytania. */
const BATCH_IMAGES = 8;
const BATCH_BYTES = 18 * 1024 * 1024;

/** Dzieli serię zdjęć na części wysyłane osobno; `first` to liczba zdjęć przed daną częścią. */
export function photoBatches<T extends { data: { length: number } }>(images: T[]): { first: number; images: T[] }[] {
  const batches: { first: number; images: T[] }[] = [];
  let bytes = 0;
  for (const [index, image] of images.entries()) {
    const current = batches.at(-1);
    if (!current || current.images.length >= BATCH_IMAGES || bytes + image.data.length > BATCH_BYTES) {
      batches.push({ first: index, images: [image] });
      bytes = image.data.length;
    } else {
      current.images.push(image);
      bytes += image.data.length;
    }
  }
  return batches;
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Prośba do modelu w kształcie Messages API; `openai.ts` przekłada ją na Responses API. */
export interface ModelRequest {
  model: string;
  effort: AiEffort;
  maxTokens: number;
  schema: z.ZodType;
  system: Anthropic.Beta.BetaTextBlockParam[];
  messages: Anthropic.Beta.BetaMessageParam[];
}

/** Odpowiedź modelu: próby do zapłacenia (także gdy z odpowiedzi nic nie ma), tekst i powód, dla którego jest nieprzydatna. */
export interface ModelReply {
  billed: Attempt[];
  text: string;
  failure: AiError | null;
  /** Stan limitu planu, gdy prośba szła przez subskrypcję, a narzędzie go przy niej podało. */
  limits?: AiLimits;
}

interface CallOptions<S extends z.ZodType> {
  kind: string;
  schema: S;
  system: Anthropic.Beta.BetaTextBlockParam[];
  content: Anthropic.Beta.BetaContentBlockParam[];
  /**
   * Dalszy ciąg rozmowy po pierwszej wiadomości (`content`): na przemian odpowiedź i następne pytanie,
   * na końcu pytanie, na które model ma teraz odpowiedzieć.
   */
  thread?: Anthropic.Beta.BetaMessageParam[];
  /** Grupa zadań z ustawień autora: z niej wynika model i głębokość rozumowania. */
  task: AiTask;
  workId?: string;
  /** Większy limit odpowiedzi dla zadań, których wynik jest długi niezależnie od namysłu. */
  maxTokens?: number;
  /** Namysł narzucony przez zadanie, gdy krok jest prosty niezależnie od ustawień autora. */
  effort?: AiEffort;
}

/** Przepisanie gęsto zapisanych kartek to długi tekst i sporo namysłu nad pismem: dostaje największy limit. */
const PHOTO_MAX_TOKENS = 64000;

/** Jedna próba odpowiedzi rozliczana przez API: model, który ją wykonał, i jego tokeny. */
export interface Attempt {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Próba wykonana przez subskrypcję autora: tokeny są zapisywane, ale nikt nie wystawi za nie rachunku. */
  free?: boolean;
}

/**
 * Próby, za które API policzy tokeny. Po odmowie API samo ponawia prośbę na innym modelu (`fallbacks`)
 * i rozlicza każdą próbę osobno, według cen modelu, który ją wykonał: listę prób niesie `usage.iterations`,
 * a powód każdego przekazania blok `fallback` w treści. Suma na górze `usage` opisuje tylko próbę,
 * z której pochodzi zwrócona odpowiedź, więc sama zaniżałaby koszt.
 */
export function billedAttempts(response: Anthropic.Beta.BetaMessage, requested: string): Attempt[] {
  const refusal = response.stop_reason === "refusal" ? (response.stop_details?.category ?? null) : undefined;
  const steps = (response.usage.iterations ?? []).filter((step) => step.type === "message" || step.type === "fallback_message");
  if (steps.length === 0) {
    const whole = {
      model: response.model,
      input: response.usage.input_tokens ?? 0,
      output: response.usage.output_tokens ?? 0,
      cacheRead: response.usage.cache_read_input_tokens ?? 0,
      cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
    };
    return isFree(whole, refusal) ? [] : [whole];
  }
  // Kolejne bloki `fallback` mówią, dlaczego kolejne próby oddały odpowiedź następnemu modelowi.
  const handovers = response.content.filter((block) => block.type === "fallback").map((block) => block.trigger.category);
  const billed: Attempt[] = [];
  for (const [index, step] of steps.entries()) {
    const last = index === steps.length - 1;
    const attempt = {
      model: step.model ?? (last ? response.model : requested),
      input: step.input_tokens ?? 0,
      output: step.output_tokens ?? 0,
      cacheRead: step.cache_read_input_tokens ?? 0,
      cacheWrite: step.cache_creation_input_tokens ?? 0,
    };
    // Wcześniejsza próba zawsze skończyła się odmową; ostatnia tylko wtedy, gdy odmówił także ostatni model.
    // Próba bez znanego powodu (`"?"`) liczy się jak płatna: lepiej zawyżyć koszt, niż go zgubić.
    const declined = last ? refusal : index < handovers.length ? (handovers[index] ?? null) : "?";
    if (!isFree(attempt, declined)) billed.push(attempt);
  }
  return billed;
}

/** Odmowa przed pierwszym słowem odpowiedzi w kategorii, za którą API nie liczy tokenów. `undefined`: próba nie była odmową. */
function isFree(attempt: Attempt, refusal: string | null | undefined): boolean {
  return refusal !== undefined && attempt.output === 0 && FREE_REFUSALS.has(refusal);
}

/** Znacznik pamięci podręcznej znajduje wcześniejszy zapis najwyżej tyle bloków przed sobą. */
const CACHE_LOOKBACK = 20;

/** Jedna prośba przyjmuje cztery znaczniki; tło rozdziału bierze trzy. */
const CONTEXT_MARKS = 3;

/**
 * Wcześniejsze rozdziały książki jako tło oceny spójności: każdy osobnym blokiem. Kolejne wywołania serii
 * (rozdział po rozdziale) zaczynają się wtedy od tych samych bloków i czytają je z pamięci podręcznej, a nowy
 * jest tylko ostatni. Znacznik stoi na ostatnim bloku i co kilkanaście bloków wstecz: przy rozdziałach
 * wybranych z przerwami zapis z poprzedniego wywołania leży dalej, niż sięga jeden znacznik.
 */
function precedingBlocks(book: PrecedingContext): Anthropic.Beta.BetaTextBlockParam[] {
  if (book.pieces.length === 0) return [];
  const blocks = book.pieces.map(
    (piece): Anthropic.Beta.BetaTextBlockParam => ({
      type: "text",
      text: `<rozdział numer="${piece.number}" tytuł="${piece.title}" postać="${piece.form === "whole" ? "całość" : "streszczenie"}">\n${piece.text}\n</rozdział>`,
    }),
  );
  for (let mark = 0, at = blocks.length - 1; mark < CONTEXT_MARKS && at >= 0; mark += 1, at -= CACHE_LOOKBACK - 2) {
    const block = blocks[at];
    if (block) block.cache_control = { type: "ephemeral" };
  }
  return [
    {
      type: "text",
      text: `Oceniany tekst jest rozdziałem książki. Poniżej wcześniejsze rozdziały w kolejności książki — tło, z którym \
oceniany rozdział powinien się zgadzać. Rozdział oznaczony postać="streszczenie" to tylko streszczenie napisane \
przez autora: mówi, co się w rozdziale dzieje, ale nie wszystko, więc brak szczegółu w streszczeniu nie jest \
sprzecznością.`,
    },
    ...blocks,
  ];
}

/** Zdanie o rozdziałach, których w tle nie ma, żeby Claude nie brał ich nieobecności za lukę w tekście. */
function missingNote(book: PrecedingContext): string {
  if (book.omitted.length === 0) return "";
  const numbers = book.omitted.map((gone) => gone.number).join(", ");
  return `\nW tle brakuje wcześniejszych rozdziałów o numerach: ${numbers} (nie zmieściły się, a autor nie napisał ich \
streszczeń). To, czego czytelnik dowiedział się w nich, nie jest luką ocenianego rozdziału.`;
}

/** Zdania, którymi API Anthropic odmawia kontu bez środków albo po limicie wydatków. */
const NO_FUNDS = /credit balance is too low|reached your (specified )?API usage limits/i;

/** Wysyła prośbę do Claude i zbiera odpowiedź ze strumienia. */
async function askClaude(client: Anthropic, request: ModelRequest): Promise<ModelReply> {
  const format = betaZodOutputFormat(request.schema);
  let response: Anthropic.Beta.BetaMessage;
  try {
    // Strumień zamiast jednej odpowiedzi: przy głębokim namyśle zapytanie trwa minuty,
    // a połączenie bez ruchu potrafi w tym czasie zostać zerwane. Format idzie bez funkcji
    // `parse`, bo strumień sam próbowałby czytać także odpowiedź urwaną w połowie.
    response = await client.beta.messages
      .stream({
        model: request.model,
        max_tokens: request.maxTokens,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: { effort: request.effort, format: { type: format.type, schema: format.schema } },
        system: request.system,
        messages: request.messages,
      })
      .finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new AiError("Klucz API Anthropic został odrzucony. Sprawdź go w Ustawieniach → AI i dyktowanie albo w konfiguracji serwera.", 503);
    }
    // Konto bez środków: API mówi o nim zdaniem, pod różnymi statusami (402, 400, a przy limicie wydatków 429),
    // więc sprawdzenie stoi przed „za dużo zapytań”. Czekanie tu nic nie da, stąd status jak przy braku klucza.
    if (error instanceof Anthropic.APIError && (error.status === 402 || NO_FUNDS.test(error.message))) {
      throw new AiError("Na koncie Anthropic skończyły się środki albo osiągnięto jego limit wydatków. Sprawdź rozliczenia w konsoli Anthropic.", 503, "funds");
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new AiError("Limit zapytań do Claude został chwilowo wyczerpany. Spróbuj za chwilę.", 429);
    }
    if (error instanceof Anthropic.APIError) {
      throw new AiError(`Claude zwrócił błąd ${error.status ?? ""}: ${error.message}`);
    }
    throw error;
  }
  let failure: AiError | null = null;
  if (response.stop_reason === "refusal") failure = new AiError("Claude odmówił przetworzenia tego fragmentu.", 422);
  else if (response.stop_reason === "max_tokens") failure = new AiTruncated();
  // Modele od 5.6 potrafią przerwać odpowiedź, gdy nie mieści się w zadanym kształcie.
  // Nazwy tej nie ma jeszcze w typach używanej wersji biblioteki, stąd porównanie napisów.
  else if ((response.stop_reason as string | null) === "schema_enforcement_failed") {
    failure = new AiError("Claude nie zdołał ułożyć odpowiedzi w oczekiwanej postaci. Spróbuj ponownie.");
  }
  // Gdy odpowiedź w połowie przejął inny model, tekst jest w dwóch blokach: drugi to dalszy ciąg pierwszego.
  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
  return { billed: billedAttempts(response, request.model), text, failure };
}

/** Klucze ze zmiennych serwera dla wskazanych firm: tak `Ai` działało, zanim połączenia dało się ustawiać w aplikacji. */
const envKeys = (providers: readonly AiProvider[]): ChannelSource => ({ channel: (provider) => (providers.includes(provider) ? { via: "key" } : null) });

export class Ai {
  private readonly source: ChannelSource;
  private readonly engine: Engine;
  private readonly defaultModel: string | (() => string);
  /** Klienci API według klucza: klucz wpisany w aplikacji może się zmienić w trakcie pracy serwera. */
  private readonly anthropics = new Map<string, Anthropic>();
  private readonly openais = new Map<string, OpenAI>();

  /** Zdania o autorze z konfiguracji serwera; obowiązują, dopóki autor nie wpisze własnych w aplikacji. */
  readonly authorNote: string;

  /**
   * `providers`: lista firm, których klucz jest w zmiennych serwera, albo źródło, które zna też klucze wpisane
   * w aplikacji i subskrypcje (`Providers`). `model` bywa funkcją, gdy domyślny zależy od tego, kto jest połączony.
   */
  constructor(engine: Engine, model: string | (() => string), providers: readonly AiProvider[] | ChannelSource, authorNote: string) {
    this.engine = engine;
    this.defaultModel = model;
    this.source = "channel" in providers ? providers : envKeys(providers);
    this.authorNote = authorNote;
  }

  /** Kto pisze: zdania autora z Ustawień albo te z konfiguracji serwera, i zawsze zastrzeżenie o jego głosie. */
  private get author(): string {
    return `${this.engine.state.prefs.authorNote || this.authorNote} ${VOICE}`;
  }

  get model(): string {
    return typeof this.defaultModel === "function" ? this.defaultModel() : this.defaultModel;
  }

  /** Firmy, do których serwer ma teraz drogę: klucz API albo zalogowaną subskrypcję. */
  get providers(): readonly AiProvider[] {
    return AI_PROVIDERS.filter((provider) => this.source.channel(provider) !== null);
  }

  /** Którędy idą zadania do każdej z połączonych firm. */
  get channels(): Partial<Record<AiProvider, AiChannel>> {
    const channels: Partial<Record<AiProvider, AiChannel>> = {};
    for (const provider of AI_PROVIDERS) {
      const channel = this.source.channel(provider);
      if (channel) channels[provider] = channel.via;
    }
    return channels;
  }

  get available(): boolean {
    return this.providers.length > 0;
  }

  /** Czy zadanie da się teraz wykonać: serwer ma drogę do firmy, której model je wykonuje. */
  ready(task: AiTask): boolean {
    return this.providers.includes(aiProviderOf(this.choice(task).model));
  }

  /** Model i namysł dla zadania: wybór autora z ustawień, a bez niego model serwera i namysł zadania. */
  choice(task: AiTask): { model: string; effort: AiEffort } {
    return aiChoice(this.engine.state.prefs.ai, task, this.model);
  }

  private anthropic(apiKey: string | undefined): Anthropic {
    const known = this.anthropics.get(apiKey ?? "");
    if (known) return known;
    // Klucz wpisany w aplikacji zastępuje wszystko, co o logowaniu mówią zmienne serwera.
    const client = apiKey === undefined ? new Anthropic() : new Anthropic({ apiKey, authToken: null });
    this.anthropics.set(apiKey ?? "", client);
    return client;
  }

  private openai(apiKey: string | undefined): OpenAI {
    const known = this.openais.get(apiKey ?? "");
    if (known) return known;
    const client = apiKey === undefined ? new OpenAI() : new OpenAI({ apiKey });
    this.openais.set(apiKey ?? "", client);
    return client;
  }

  private send(provider: AiProvider, channel: Channel, request: ModelRequest): Promise<ModelReply> {
    if (channel.via === "subscription") {
      const tool = this.source.tool?.(provider);
      if (!tool) throw new AiError("Serwer nie ma narzędzia, przez które działa subskrypcja.", 503);
      return provider === "openai" ? askCodex(tool, request) : askClaudeCode(tool, request);
    }
    return provider === "openai" ? askOpenAi(this.openai(channel.apiKey), request) : askClaude(this.anthropic(channel.apiKey), request);
  }

  /**
   * Czy firma przyjmuje ten klucz: pytanie o listę modeli, które nic nie kosztuje. `unknown`, gdy nie dało się
   * sprawdzić (brak sieci, inny błąd): klucz da się wtedy zapisać, a prawdę pokaże pierwsze zadanie.
   */
  async checkKey(provider: AiProvider, apiKey: string): Promise<"ok" | "rejected" | "unknown"> {
    try {
      if (provider === "openai") await new OpenAI({ apiKey, maxRetries: 0, timeout: 15_000 }).models.list();
      else await new Anthropic({ apiKey, authToken: null, maxRetries: 0, timeout: 15_000 }).models.list({ limit: 1 });
      return "ok";
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof OpenAI.AuthenticationError) return "rejected";
      if (error instanceof Anthropic.PermissionDeniedError || error instanceof OpenAI.PermissionDeniedError) return "rejected";
      return "unknown";
    }
  }

  private async call<S extends z.ZodType>(options: CallOptions<S>): Promise<z.infer<S>> {
    if (!this.available) throw new AiError("Serwer nie jest połączony z żadnym dostawcą modeli, więc funkcje AI są wyłączone. Połączenie ustawisz w Ustawieniach → AI i dyktowanie.", 503);
    const chosen = this.choice(options.task);
    const provider = aiProviderOf(chosen.model);
    const { company, assistant } = AI_PROVIDER_META[provider];
    const effort = options.effort ?? chosen.effort;
    const request: ModelRequest = {
      model: chosen.model,
      effort,
      maxTokens: Math.max(aiMaxTokens(chosen.model, effort), options.maxTokens ?? 0),
      schema: options.schema,
      system: options.system,
      messages: [{ role: "user", content: options.content }, ...(options.thread ?? [])],
    };
    const channel = this.source.channel(provider);
    if (!channel) {
      // Zadanie nie przechodzi na model drugiej firmy: o tym, komu trafiają teksty, decyduje autor.
      throw new AiError(`To zadanie ma wykonać ${chosen.model}, a serwer nie jest połączony z ${company}. Wybierz inny model albo połącz ${company} w Ustawieniach → AI i dyktowanie.`, 503);
    }
    let reply: ModelReply;
    try {
      reply = await this.send(provider, channel, request);
    } catch (error) {
      if (channel.via === "key" && error instanceof AiError && error.reason === "funds") this.source.funds?.(provider, false);
      throw error;
    }
    if (channel.via === "subscription") {
      if (reply.failure?.status === 503) this.source.recheck?.(provider);
      if (reply.limits) this.source.limits?.(provider, reply.limits);
    } else this.source.funds?.(provider, reply.failure?.reason !== "funds");
    // Zużycie liczy się także wtedy, gdy odpowiedź okazała się nieprzydatna: tokeny zostały wydane.
    for (const attempt of reply.billed) this.recordUsage(options.kind, attempt, options.workId);
    if (reply.failure) throw reply.failure;
    try {
      if (!reply.text) throw new Error("brak tekstu");
      return options.schema.parse(JSON.parse(reply.text)) as z.infer<S>;
    } catch {
      throw new AiError(`${assistant} zwrócił odpowiedź w nieoczekiwanym formacie.`);
    }
  }

  private recordUsage(kind: string, attempt: Attempt, workId?: string): void {
    const { model, input, output, cacheRead, cacheWrite } = attempt;
    // Ceny i limity odpowiedzi są w `packages/core/src/pricing.ts`: z tej samej tabeli urządzenie szacuje
    // koszt, zanim cokolwiek pójdzie do modelu.
    // Przez subskrypcję nikt nie liczy od tokenu: koszt nie rośnie, a to, ile ta prośba kosztowałaby według
    // cennika API, idzie osobnym polem. Autor widzi po nim, ile planu zużywa, i nie myli tego z wydatkiem.
    const price = aiCost(model, attempt, this.model);
    const costUsd = attempt.free ? 0 : price;
    this.engine.emit("ai.used", {
      kind,
      model,
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      costUsd,
      ...(attempt.free ? { worthUsd: price } : {}),
      ...(workId ? { workId } : {}),
    });
  }

  /** Korekta: lista konkretnych poprawek, które autor przyjmuje lub odrzuca pojedynczo. */
  proofread(work: Work, text: string): Promise<ProofreadResult> {
    return this.call({
      kind: "korekta",
      schema: Suggestions,
      task: "proofread",
      workId: work.id,
      system: [
        {
          type: "text",
          text: `Jesteś korektorem polskich tekstów literackich. ${this.author}

Wskaż błędy ortograficzne, interpunkcyjne i gramatyczne (literówki, „ó/u”, „rz/ż”, „ch/h”, pisownia łączna \
i rozdzielna, przecinki, końcówki fleksyjne, powtórzone lub zgubione słowa). Kategorii „styl” używaj rzadko: \
tylko gdy zdanie jest niezrozumiałe albo zawiera oczywisty lapsus. Celowe zabiegi — potoczność, urwane zdania, \
neologizmy, zapis snu „jak leci” — zostaw.

${MARKS} Uwag z marginesu ani adresów nie poprawiaj, a treść przypisów tak.

Każda poprawka ma pole „original”: dosłowny fragment tekstu autora, znak w znak, na tyle długi (zwykle \
3–8 słów), żeby występował w tekście tylko raz. „replacement” to ten sam fragment po poprawce. \
„explanation” to jedno krótkie zdanie z regułą, żeby autor mógł się jej nauczyć. Nie zgłaszaj fragmentów, \
w których nic się nie zmienia. W „summary” napisz w jednym–dwóch zdaniach, jakie błędy się powtarzają.`,
        },
      ],
      content: [{ type: "text", text: `Tytuł: ${work.title}\n\n<tekst>\n${text}\n</tekst>` }],
    });
  }

  /** Słownik: znaczenie zaznaczonego słowa lub zwrotu w kontekście zdania. */
  define(word: string, context: string): Promise<DefinitionResult> {
    return this.call({
      kind: "słownik",
      schema: Definition,
      task: "define",
      system: [
        {
          type: "text",
          text: `Jesteś słownikiem języka polskiego dla pisarza. Dla podanego słowa lub zwrotu podaj: \
formę podstawową („lemma”), część mowy, znaczenia (najpierw to, które pasuje do zdania), kilka synonimów \
o zbliżonym odcieniu, jeden–dwa krótkie przykłady użycia. W „spellingNote” napisz, jeśli słowo jest zapisane \
błędnie albo ma kłopotliwą odmianę lub pisownię; w przeciwnym razie zostaw puste. W „fitsContext” oceń \
w jednym zdaniu, czy słowo pasuje do zdania autora, a jeśli nie — jakie pasowałoby lepiej. \
Jeśli takiego słowa nie ma w polszczyźnie, powiedz to wprost w pierwszym znaczeniu i zaproponuj, o jakie \
słowo mogło chodzić.`,
        },
      ],
      content: [{ type: "text", text: `Słowo lub zwrot: „${word}”\n\nZdanie autora: ${context || "(brak kontekstu)"}` }],
    });
  }

  /**
   * Spójność: czy tekst ma sens i zgadza się z tłem. Tło jest jedno z dwóch: inne teksty z tego samego
   * zbioru (`context`) albo, dla rozdziału książki, to, co stoi przed nim (`book` z `precedingChapters`).
   */
  async coherence(work: Work, text: string, focus: string | null, context: Work[], book: PrecedingContext | null = null): Promise<CoherenceResult> {
    const related = context
      .map((w) => `<utwór tytuł="${w.title}"${w.date ? ` data="${w.date}"` : ""}>\n${w.text}\n</utwór>`)
      .join("\n\n");
    const system: Anthropic.Beta.BetaTextBlockParam[] = [
      {
        type: "text",
        text: `Jesteś redaktorem czytającym tekst literacki pod kątem sensu i spójności. ${this.author}

Szukaj rzeczy, o które potknie się czytelnik: sprzeczności faktów (imiona, wiek, miejsca, pory dnia, \
kolejność zdarzeń, kto co wie), zmian narratora lub czasu bez powodu, zaimków bez jasnego odniesienia, \
zdań, których sensu nie da się odtworzyć, urwanych wątków. Logika snu i świadoma niesamowitość nie są błędem — \
zgłaszaj tylko to, co wygląda na przeoczenie. Nie zgłaszaj ortografii ani interpunkcji; od tego jest korekta.

${MARKS} Uwagi z marginesu są dla Ciebie wskazówką, co autor już wie, nie częścią utworu.

Każde spostrzeżenie zawiera „quote” (dosłowny, krótki cytat z ocenianego tekstu), „severity”, opis problemu \
i propozycję, jak go rozwiązać, bez pisania tekstu za autora. W „summary” oceń w dwóch–trzech zdaniach, \
czy całość się trzyma. Jeśli nie ma zastrzeżeń, zwróć pustą listę i powiedz to wprost.`,
      },
    ];
    if (book) system.push(...precedingBlocks(book));
    else if (related) {
      system.push({
        type: "text",
        text: `Inne teksty autora z tej samej półki — tło, z którym oceniany tekst powinien się zgadzać:\n\n${related}`,
        cache_control: { type: "ephemeral" },
      });
    }
    const whole = book ? "Oceń cały rozdział: czy trzyma się sam w sobie i czy zgadza się z wcześniejszymi rozdziałami." : "Oceń cały utwór.";
    const task = focus ? `Oceń zaznaczony fragment na tle całego utworu.\n\n<fragment>\n${focus}\n</fragment>` : whole;
    // To, czego Claude nie dostał, stoi przy samym rozdziale, za tłem: tło kolejnych rozdziałów serii zaczyna się
    // wtedy tak samo i czyta się z pamięci podręcznej. Sam rozdział książki znacznika nie dostaje, bo następne
    // wywołanie serii ma już inne tło i jego zapis byłby tylko dopłatą.
    const place = book ? `\nTo rozdział ${book.number} książki.${missingNote(book)}` : "";
    const result = await this.call({
      kind: "spójność",
      schema: Coherence,
      task: "coherence",
      workId: work.id,
      system,
      content: [
        { type: "text", text: `Tytuł: ${work.title}${place}\n\n<utwór-oceniany>\n${text}\n</utwór-oceniany>`, ...(book ? {} : { cache_control: { type: "ephemeral" as const } }) },
        { type: "text", text: task },
      ],
    });
    return { ...result, findings: result.findings.map((finding) => ({ ...finding, quote: bareQuote(text, finding.quote) })) };
  }

  /**
   * Pytanie autora o własny tekst. `history` to wcześniejsze pytania i odpowiedzi tej samej rozmowy:
   * idą jako kolejne wiadomości, a tekst zawsze w obecnej postaci, na samym początku.
   */
  async ask(work: Work, text: string, question: string, history: Exchange[] = []): Promise<AskResult> {
    const earlier = conversationWindow(history).kept;
    // Odpowiedź wraca do Claude w tej postaci, w jakiej ją napisał: jako obiekt z polem „answer”.
    const thread: Anthropic.Beta.BetaMessageParam[] = earlier.flatMap((exchange, index) => {
      const last = index === earlier.length - 1;
      return [
        { role: "assistant" as const, content: [{ type: "text" as const, text: JSON.stringify({ answer: exchange.answer }) }] },
        {
          role: "user" as const,
          // Znacznik przy ostatnim pytaniu: następne dopytanie przeczyta z pamięci podręcznej całą rozmowę do tego miejsca.
          content: [{ type: "text" as const, text: earlier[index + 1]?.question ?? question, ...(last ? { cache_control: { type: "ephemeral" as const } } : {}) }],
        },
      ];
    });
    const result = await this.call({
      kind: "pytanie",
      schema: z.object({ answer: z.string() }),
      task: "ask",
      workId: work.id,
      system: [
        {
          type: "text",
          text: `Pomagasz autorowi w pracy nad jego własnym tekstem. ${this.author} Odpowiadaj po polsku, \
konkretnie, odwołując się do cytatów z tekstu. Gdy autor prosi o pomysły, podaj kilka różnych kierunków \
zamiast gotowego akapitu, chyba że wprost poprosi o propozycję zdań.

${MARKS}

Rozmowa może mieć dalszy ciąg: autor dopytuje wtedy o to, co padło we wcześniejszych pytaniach i odpowiedziach. \
Tekst w znaczniku <utwór> jest zawsze jego obecną postacią. Autor mógł go zmienić po wcześniejszych pytaniach, \
więc gdy wcześniejsza odpowiedź nie zgadza się już z tekstem, trzymaj się tekstu i wspomnij o tym jednym zdaniem.`,
        },
      ],
      content: [
        { type: "text", text: `Tytuł: ${work.title}\n\n<utwór>\n${text}\n</utwór>`, cache_control: { type: "ephemeral" } },
        { type: "text", text: earlier[0]?.question ?? question },
      ],
      thread,
    });
    return { answer: result.answer, earlier: earlier.length };
  }

  /**
   * Propozycja opisu tekstu: tytuł, streszczenie i etykiety, które autor przyjmie albo pominie w „Szczegółach
   * tekstu”. Oprócz tekstu idą nazwy etykiet, których biblioteka już używa (`labels`), żeby propozycja trzymała
   * się słownika autora zamiast mnożyć nazwy tej samej rzeczy.
   */
  async describe(work: Work, text: string, kind: ShelfKind | null, labels: readonly string[]): Promise<DetailsProposal> {
    const result = await this.call({
      kind: "opis",
      schema: Details,
      task: "describe",
      workId: work.id,
      system: [
        {
          type: "text",
          text: `Autor porządkuje własny tekst i prosi o propozycję opisu: tytułu, streszczenia i etykiet. To propozycje, \
które sam przyjmie, poprawi albo pominie; treści tekstu nikt nie zmienia. Pisz po polsku.

${MARKS} Opisujesz to, co przeczyta czytelnik: uwag z marginesu nie streszczaj.

„title”: krótki tytuł, najwyżej kilka słów, taki, jaki autor mógłby nadać sam. Ma nazywać to, o czym jest tekst, \
słowami z tekstu albo im bliskimi, bez efektu ponad treść, bez cudzysłowu i bez kropki na końcu. Jeśli tekst ma już \
tytuł, a lepszego nie widzisz, powtórz obecny.

„synopsis”: dwa albo trzy zdania o tym, co jest w tekście: kto, gdzie, co się dzieje, o czym mowa. Rzeczowo, w czasie \
teraźniejszym, bez ocen, bez zwrotów do autora i bez wstępów w rodzaju „tekst opowiada o”. Streszczenie służy autorowi \
do rozpoznania tekstu na liście, więc ma mówić, co w nim jest, także jak się kończy, a nie zachęcać do czytania. \
Niczego nie dopowiadaj ponad to, co napisane. Gdy tekst jest pisany w pierwszej osobie, nie zgaduj płci piszącego: \
pisz o tym, co się dzieje („Sen o…”, „Rozmowa z…”, „Dzień w…”).

„tags”: od zera do pięciu etykiet, po których autor odnajdzie ten tekst wśród innych: tematy, osoby, miejsca, motywy. \
Najpierw wybieraj z listy etykiet, których autor już używa, i przepisuj je znak w znak. Nową etykietę proponuj tylko \
wtedy, gdy żadna z listy nie pasuje, a rzecz jest w tekście wyraźna: jedno albo dwa słowa w mianowniku, małymi \
literami (nazwy własne wielką), bez znaku # i bez przecinków. Etykiet, które tekst już ma, nie powtarzaj. Lepiej dwie \
trafne niż pięć na siłę; lista może być pusta.`,
        },
      ],
      content: [
        { type: "text", text: labels.length > 0 ? `Etykiety, których autor już używa, od najczęstszej:\n${labels.join(", ")}` : "Autor nie używa jeszcze żadnych etykiet." },
        {
          type: "text",
          text: `To ${kind ? DESCRIBED_AS[kind] : "tekst"}.\nObecny tytuł: ${work.title.trim() || "(brak)"}\nEtykiety, które tekst już ma: ${work.tags.length > 0 ? work.tags.join(", ") : "(brak)"}\n\n<utwór>\n${text}\n</utwór>`,
        },
      ],
    });
    return cleanProposal(result, labels, work.tags);
  }

  /**
   * Pytanie do całej biblioteki, krok pierwszy: słowa, którymi warto ją przeszukać. Wyszukiwarka
   * zna odmianę, ale nie zna synonimów, więc Claude dopowiada, jak autor mógł to nazwać.
   */
  async libraryQueries(question: string, history: readonly Exchange[] = []): Promise<string[]> {
    const result = await this.call({
      kind: "biblioteka",
      schema: LibraryQueries,
      task: "library",
      effort: "low",
      system: [
        {
          type: "text",
          text: `Autor pyta o własne teksty: dzienniki, opowiadania, notatki. Zanim ktokolwiek odpowie, biblioteka \
zostanie przeszukana zwykłą wyszukiwarką słów. Zna ona polską odmianę („latarnia” znajdzie „latarni”), ale nie zna \
synonimów ani znaczeń.

Podaj od 3 do 6 krótkich zapytań, po 1–4 słowa w formie podstawowej, które razem obejmą to, o co pyta autor: \
najważniejsze słowa z pytania, ich synonimy i słowa bliskoznaczne oraz konkretne rzeczowniki i czasowniki, \
które mogły paść w takim tekście. Pomiń słowa pytające i ogólniki („gdzie”, „kiedy”, „pisałem”, „tekst”, „wpis”). \
Nie używaj cudzysłowów ani znaków specjalnych.

Pytanie bywa dalszym ciągiem rozmowy: wtedy przed nim, w znaczniku <rozmowa>, są wcześniejsze pytania autora \
i odpowiedzi, które dostał. Zapytania układaj do nowego pytania. To, czego ono nie mówi wprost („a w drugim \
rozdziale?”, „a ona?”, „kiedy to było?”), dopowiedz z rozmowy konkretnymi słowami: imionami, tytułami, rzeczami, \
o które chodziło. Nie szukaj ponownie wszystkiego, o czym była rozmowa, tylko tego, o co autor pyta teraz.`,
        },
      ],
      content: history.length > 0 ? [{ type: "text", text: talkBlock(history) }, { type: "text", text: `Nowe pytanie autora: ${question}` }] : [{ type: "text", text: question }],
    });
    return result.queries.map((query) => query.trim()).filter(Boolean).slice(0, 8);
  }

  /**
   * Pytanie do całej biblioteki, krok drugi: odpowiedź oparta wyłącznie na znalezionych fragmentach.
   * Wcześniejsza rozmowa mówi tylko, do czego pytanie nawiązuje; źródłem są zawsze fragmenty podane teraz.
   */
  libraryAnswer(question: string, passages: Passage[], history: readonly Exchange[] = []): Promise<z.infer<typeof LibraryReply>> {
    const material = passages
      .map(
        (passage, index) =>
          `<fragment nr="${index + 1}" tytuł="${passage.title || "bez tytułu"}" zbiór="${passage.shelf}"${passage.date ? ` data="${passage.date}"` : ""}${passage.kept ? ' rodzaj="zachowana odpowiedź AI"' : ""}>\n${passage.text}\n</fragment>`,
      )
      .join("\n\n");
    return this.call({
      kind: "biblioteka",
      schema: LibraryReply,
      task: "library",
      system: [
        {
          type: "text",
          text: `Autor pyta o własne teksty: dzienniki, opowiadania, notatki. Dostajesz fragmenty, które zwykła \
wyszukiwarka słów wybrała z jego biblioteki; część trafiła tu przypadkiem i nie ma związku z pytaniem. Odpowiadaj \
wyłącznie na podstawie fragmentów.

Autor zobaczy „answer”, a pod nim listę źródeł z „sources”: tytuł, zbiór, datę i cytat, w który może kliknąć, żeby \
przejść w to miejsce tekstu. Numerów fragmentów nie zobaczy, więc w „answer” wskazuj teksty tytułem albo datą \
zapisaną słownie („we wpisie z 20 lipca 2026”), bez numerów i bez nawiasów kwadratowych.

„answer”: po polsku, konkretnie, zwykle 2–5 zdań: co jest napisane, gdzie i kiedy. Nie znasz płci autora, więc pisz \
o tekstach („w Senniku jest zapis…”, „we wpisie z … pada…”), a nie w drugiej osobie czasu przeszłego. Jeśli fragmenty \
nie odpowiadają na pytanie, powiedz to w jednym lub dwóch zdaniach i nie streszczaj tego, co jest nie na temat; \
najbliższy fragment wspomnij tylko wtedy, gdy naprawdę wiąże się z pytaniem. Nie zgaduj, nie oceniaj tekstów \
i niczego w nich nie poprawiaj.

„sources”: najwyżej 6 fragmentów, na których opiera się odpowiedź, od najważniejszego; fragmentów bez związku \
z pytaniem nie wymieniaj, lista może być pusta. Każdy ma numer fragmentu i „quote”: jedno zdanie albo jego część \
przepisane z fragmentu znak w znak, do 200 znaków. Po cytacie aplikacja szuka tego miejsca w tekście, więc cytat \
zmieniony choćby jednym znakiem nie zadziała.

Fragment z dopiskiem rodzaj="zachowana odpowiedź AI" nie jest tekstem autora: to wcześniejsza odpowiedź modelu, \
którą autor zachował w bibliotece jako notatkę. Nie traktuj jej jak słów autora ani jak potwierdzenia. Jeśli się na \
niej opierasz, powiedz wprost, że to zachowana odpowiedź, i wskaż ją w „sources” jak każdy inny fragment.

Pytanie bywa dalszym ciągiem rozmowy: wtedy po fragmentach, w znaczniku <rozmowa>, są wcześniejsze pytania autora \
i odpowiedzi, które dostał. Odpowiedz na nowe pytanie tak, żeby dało się je zrozumieć bez zaglądania wyżej, i nie \
powtarzaj tego, co już padło, jeśli autor o to nie prosi. Wcześniejsze odpowiedzi nie są źródłem: wszystko, co \
mówisz, ma wynikać z fragmentów podanych teraz i tylko je wskazujesz w „sources”. Jeśli obecne fragmenty nie \
potwierdzają czegoś z wcześniejszej odpowiedzi albo nie wystarczają na nowe pytanie, powiedz to wprost.`,
        },
      ],
      content: [
        { type: "text", text: material },
        ...(history.length > 0 ? [{ type: "text" as const, text: talkBlock(history) }] : []),
        { type: "text", text: `${history.length > 0 ? "Nowe pytanie autora" : "Pytanie autora"}: ${question}` },
      ],
    });
  }

  /**
   * Przepisuje zdjęcia rękopisu na tekst i odczytuje datę oraz godzinę, które autor
   * zapisał na kartce. `today` (RRRR-MM-DD) pozwala dopowiedzieć rok, gdy na kartce go nie ma.
   */
  async transcribePhotos(images: { mime: string; data: Buffer }[], today: string, split = false): Promise<PhotoReading> {
    const entries: PhotoEntry[] = [];
    const queue = photoBatches(images);
    for (let batch = queue.shift(); batch !== undefined; batch = queue.shift()) {
      const offset = batch.first;
      const content: Anthropic.Beta.BetaContentBlockParam[] = batch.images.map((image) => ({
        type: "image",
        source: {
          type: "base64",
          media_type: image.mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif",
          data: image.data.toString("base64"),
        },
      }));
      const previous = entries.at(-1);
      content.push({
        type: "text",
        text:
          "Przepisz tekst z tych zdjęć w kolejności, w jakiej je podałem." +
          (previous
            ? ` To dalsza część serii. Poprzednia część skończyła się wpisem${previous.date ? ` z datą ${previous.date}` : ""}, ` +
              `którego ostatnie słowa to: „${previous.text.slice(-160)}”. Jeśli pierwsze zdjęcie zaczyna się od dalszego ciągu ` +
              "tego wpisu, pierwszy element „entries” oznacz „continues”: true i nie powtarzaj tego, co już przepisane."
            : ""),
      });
      let result: z.infer<typeof PhotoTranscript>;
      try {
        result = await this.photoCall(content, today, split);
      } catch (error) {
        // Gęsto zapisane kartki nie zmieściły się w jednej odpowiedzi: przepisz je w dwóch mniejszych częściach.
        if (!(error instanceof AiTruncated) || batch.images.length < 2) throw error;
        const half = Math.ceil(batch.images.length / 2);
        queue.unshift({ first: offset, images: batch.images.slice(0, half) }, { first: offset + half, images: batch.images.slice(half) });
        continue;
      }
      for (const [index, raw] of result.entries.entries()) {
        const text = raw.text.trim();
        const pages = [...new Set(raw.pages.filter((page) => Number.isInteger(page) && page >= 1 && page <= batch.images.length).map((page) => page + offset))];
        const last = entries.at(-1);
        // Jedna prośba = jeden wpis, chyba że autor chciał podziału; dalszy ciąg dokleja się do poprzedniego.
        if (last && (!split || (index === 0 && raw.continues))) {
          if (text) last.text = last.text ? `${last.text}${/[.!?…:"”»)]$/.test(last.text) ? "\n\n" : " "}${text}` : text;
          last.pages = [...new Set([...last.pages, ...pages])];
          continue;
        }
        if (!text && entries.length > 0) continue;
        entries.push({
          text,
          date: raw.writtenDate && isIsoDate(raw.writtenDate) ? raw.writtenDate : null,
          time: raw.writtenTime && CLOCK.test(raw.writtenTime) ? raw.writtenTime : null,
          pages,
        });
      }
    }
    const kept = entries.filter((entry, index) => entry.text || index === 0);
    return { entries: kept.length > 0 ? kept : [{ text: "", date: null, time: null, pages: [] }] };
  }

  private photoCall(content: Anthropic.Beta.BetaContentBlockParam[], today: string, split: boolean): Promise<z.infer<typeof PhotoTranscript>> {
    return this.call({
      kind: "zdjęcie",
      schema: PhotoTranscript,
      task: "photo",
      system: [
        {
          type: "text",
          text: `Przepisujesz na tekst zdjęcia kartek zapisanych przez autora, zwykle odręcznie i po polsku. \
Oddaj wiernie to, co napisał: te same słowa, ta sama kolejność, bez streszczania i bez poprawiania stylu. \
Oczywiste pomyłki pióra i błędy ortograficzne zostaw tak, jak są — autor poprawi je osobno. \
Łącz wiersze w akapity tak, jak wynika z układu kartki; nagłówki zapisz jako nagłówki Markdown. \
Skreślenia pomiń, dopiski na marginesie wstaw w miejscu, do którego prowadzi strzałka lub znak. \
Słowo, którego nie jesteś pewien, oznacz znakiem [?] zaraz po nim, a nieczytelne miejsce jako [nieczytelne]. \
Zdjęcie może być obrócone — czytaj je tak, jak biegnie pismo. Jeśli na zdjęciach nie ma tekstu, zwróć jeden wpis z pustym tekstem.

Wynik to lista „entries”. ${
            split
              ? `Autor prosi o rozdzielenie wpisów: gdy na kartkach jest kilka osobnych wpisów — każdy zaczyna od własnej daty, \
często z godziną i dniem tygodnia, zwykle po poziomej kresce albo od nowej strony — zwróć każdy jako osobny element, w kolejności \
z kartek. Wpis może zaczynać się w połowie strony i ciągnąć przez kilka następnych. Dziel tylko tam, gdzie autor wyraźnie zaczyna \
nowy wpis; strona tytułowa, motto albo cytat bez własnej daty należą do wpisu, przy którym stoją. W razie wątpliwości nie dziel.`
              : "Zwróć dokładnie jeden element z całym tekstem."
          } \
W „pages” podaj numery zdjęć (pierwsze z podanych ma numer 1), na których jest dany wpis. „continues” ustaw na true tylko wtedy, \
gdy zostaniesz o to poproszony przy dalszej części serii.

Autor często zapisuje na kartce dzień i godzinę pisania — zwykle u góry strony albo na marginesie. \
Jeśli je widzisz, podaj datę w „writtenDate” jako RRRR-MM-DD, a godzinę w „writtenTime” jako GG:MM \
(zegar 24-godzinny); samej linijki z datą i godziną nie powtarzaj wtedy w tekście. Gdy na kartce nie ma roku, \
przyjmij najbliższą taką datę nie późniejszą niż dzisiejsza (dziś jest ${today}). Gdy godzina jest poprawiona, \
weź tę nieskreśloną. Daty, o których autor tylko opowiada w treści, to nie data pisania: zostaw je w tekście. \
Czego na kartce nie ma albo nie da się pewnie odczytać, zwróć jako null — nie zgaduj.`,
        },
      ],
      content,
      maxTokens: PHOTO_MAX_TOKENS,
    });
  }

  /**
   * Proponuje zbiór i tytuł dla świeżego zapisku. Uczy się autora z jego biblioteki
   * i z wcześniejszych decyzji: dokąd odkładał podobne zapiski i gdzie poprawiał propozycje.
   */
  async suggestFiling(text: string, shelves: ShelfBrief[], examples: FilingExample[], written: { date: string | null; source?: "kartka" | "nagranie" }): Promise<{ shelf: string | null; title: string; reason: string }> {
    const library = shelves
      .map((shelf) => {
        const titles = shelf.recentTitles.map((title) => `„${title || "(bez tytułu)"}”`).join(", ");
        return `- ${shelf.name} (${shelf.kind}, tekstów: ${shelf.works})${shelf.description ? ` — ${shelf.description}` : ""}${titles ? `. Ostatnie tytuły: ${titles}` : ""}`;
      })
      .join("\n");
    const history = examples
      .map((example) => {
        const corrected = example.suggested !== undefined && example.suggested !== example.shelf;
        const note = corrected ? ` (proponowałeś ${example.suggested ? `„${example.suggested}”` : "brak zbioru"}, autor wybrał inaczej)` : "";
        return `<decyzja zbiór="${example.shelf}" tytuł="${example.title}">${note}\n${example.excerpt}\n</decyzja>`;
      })
      .join("\n");
    const result = await this.call({
      kind: "podpowiedź",
      schema: Filing,
      task: "filing",
      system: [
        {
          type: "text",
          text: `Pomagasz autorowi odłożyć świeży zapisek na właściwe miejsce w jego bibliotece. ${this.author}

W „shelf” podaj dokładną nazwę jednego ze zbiorów z listy albo null, gdy żaden nie pasuje — nie wymyślaj nowych. \
Najważniejsze są wcześniejsze decyzje autora: pokazują, jak on sam dzieli swoje teksty, także wtedy, gdy \
nazwa zbioru sugerowałaby co innego. Tam, gdzie poprawił twoją propozycję, ucz się na tej poprawce. \
Rodzaj zbioru też jest wskazówką: zapis dnia, snu czy podróży trafia zwykle do dziennika, scena lub rozdział \
powieści do książki, luźny pomysł albo skończony krótki tekst do teczki.

W „title” zaproponuj krótki tytuł w stylu tytułów z wybranego zbioru. Jeśli autor w tym zbiorze tekstów \
nie tytułuje albo tytułuje samą datą, zwróć pusty tytuł. Nie wymyślaj tytułu efektownego ponad treść. \
W „reason” napisz jedno krótkie zdanie po polsku, zwracając się do autora: dlaczego ten zbiór.`,
        },
      ],
      content: [
        {
          type: "text",
          text: `Zbiory autora:\n${library || "(biblioteka jest jeszcze pusta)"}\n\nWcześniejsze decyzje autora, od najnowszej:\n${history || "(jeszcze żadnych)"}`,
        },
        { type: "text", text: `${written.date ? `${written.source === "nagranie" ? "Data nagrania" : "Data zapisana na kartce"}: ${written.date}\n\n` : ""}<zapisek>\n${text}\n</zapisek>` },
      ],
    });
    const shelf = shelves.find((candidate) => candidate.name === result.shelf)?.name ?? null;
    return { shelf, title: result.title.trim(), reason: result.reason.trim() };
  }

  /** Porządkuje surowy zapis mowy: interpunkcja i akapity, bez zmiany słów. */
  async tidyDictation(raw: string): Promise<string> {
    const result = await this.call({
      kind: "dyktowanie",
      schema: Transcript,
      task: "filing",
      system: [
        {
          type: "text",
          text: `Dostajesz surowy zapis nagrania głosowego autora, zrobiony automatycznie. Dodaj interpunkcję, \
wielkie litery i podział na akapity. Popraw słowa wyraźnie przekręcone przez rozpoznawanie mowy, jeśli z kontekstu \
jasno wynika, co zostało powiedziane. Nie dopisuj, nie skracaj i nie zmieniaj doboru słów; usuń jedynie \
wypełniacze w rodzaju „yyy” i powtórzenia wynikające z zająknięcia.`,
        },
      ],
      content: [{ type: "text", text: raw }],
    });
    return result.text.trim();
  }
}

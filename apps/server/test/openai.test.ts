import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { AiProvider, AnyDraftEvent, Work } from "@skryba/core";
import { Ai, AiError, AiTruncated } from "../src/ai.ts";
import { loadConfig } from "../src/config.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { fakeClaude } from "./claude.ts";
import { tempDir } from "./tmp.ts";

interface Part {
  type: string;
  text?: string;
  image_url?: string;
  prompt_cache_breakpoint?: { mode: string };
}

interface Asked {
  model: string;
  input: { role: string; content: string | Part[] }[];
  max_output_tokens: number;
  reasoning: { effort: string };
  store: boolean;
  prompt_cache_options: { mode: string };
  text: { format: { type: string; strict: boolean; schema: Record<string, unknown> } };
}

interface Ending {
  status?: "completed" | "incomplete" | "failed";
  content?: object[];
  reason?: string;
  error?: { code: string; message: string };
  usage?: object | null;
}

const USAGE = { input_tokens: 1000, input_tokens_details: { cached_tokens: 300, cache_write_tokens: 200 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 1050 };
const DEFINITION = { lemma: "latarnia", partOfSpeech: "rzeczownik", definitions: ["wieża"], synonyms: [], examples: [], spellingNote: "", fitsContext: "" };
const work = { id: "w1", title: "Latarnia", text: "Mgła zeszła nad ranem.", tags: [] } as unknown as Work;
const says = (reply: unknown): Ending => ({ content: [{ type: "output_text", text: JSON.stringify(reply), annotations: [] }] });

/** Udaje API OpenAI: strumień Responses API z gotowym zakończeniem albo błąd HTTP. */
async function withOpenAi(
  ending: (asked: Asked) => Ending | { http: number; code: string },
  run: (context: { ai: Ai; engine: Engine; requests: Asked[]; paths: string[] }) => Promise<void>,
  options: { model?: string; providers?: AiProvider[] } = {},
): Promise<void> {
  const requests: Asked[] = [];
  const paths: string[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const asked = JSON.parse(body) as Asked;
      requests.push(asked);
      paths.push(request.url ?? "");
      const end = ending(asked);
      if ("http" in end) {
        response.writeHead(end.http, { "content-type": "application/json", "x-should-retry": "false" });
        response.end(JSON.stringify({ error: { message: "nie teraz", type: "error", code: end.code, param: null } }));
        return;
      }
      const status = end.status ?? "completed";
      const base = { id: "resp_proba", object: "response", created_at: 1, model: asked.model, error: null, incomplete_details: null, usage: null, output: [] };
      const item = { id: "msg_proba", type: "message", role: "assistant", status: "completed", phase: "final_answer", content: end.content ?? [] };
      const send = (type: string, sequence_number: number, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number, ...data })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("response.created", 0, { response: { ...base, status: "in_progress" } });
      send("response.output_item.added", 1, { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
      send("response.output_item.done", 2, { output_index: 0, item });
      send(`response.${status}`, 3, {
        response: { ...base, status, output: [item], error: end.error ?? null, incomplete_details: end.reason ? { reason: end.reason } : null, usage: end.usage === undefined ? USAGE : end.usage },
      });
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.OPENAI_API_KEY = "proba";
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const store = new Store(tempDir("openai"));
  const engine = new Engine(store);
  try {
    await run({ ai: new Ai(engine, options.model ?? "gpt-6.2-sol", options.providers ?? ["openai"], "Autor pisze prozę."), engine, requests, paths });
  } finally {
    server.close();
    store.close();
    delete process.env.OPENAI_BASE_URL;
    delete process.env.OPENAI_API_KEY;
  }
}

const spent = (engine: Engine) => Object.values(engine.state.usage)[0];
const failsWith = (status: number, message: RegExp) => (error: unknown) => error instanceof AiError && error.status === status && message.test(error.message);

/** Każdy obiekt schematu wymaga wszystkich pól i nie przyjmuje innych: bez tego API odrzuca ścisły format. */
function assertStrict(node: unknown): void {
  if (Array.isArray(node)) return node.forEach(assertStrict);
  if (typeof node !== "object" || node === null) return;
  const schema = node as Record<string, unknown>;
  if (schema.type === "object") {
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual([...(schema.required as string[])].sort(), Object.keys(schema.properties as object).sort());
  }
  Object.values(schema).forEach(assertStrict);
}

test("prośba do GPT: Responses API, bez zapisywania na koncie, polecenia jako wiadomość, ścisły kształt odpowiedzi", async () => {
  await withOpenAi(
    () => says(DEFINITION),
    async ({ ai, engine, requests, paths }) => {
      assert.deepEqual(await ai.define("latarnia", "Latarnia zgasła."), DEFINITION);
      const asked = requests[0];
      assert.ok(asked);
      assert.equal(paths[0], "/v1/responses");
      assert.equal(asked.model, "gpt-6.2-sol");
      assert.equal(asked.store, false);
      assert.deepEqual(asked.reasoning, { effort: "low" });
      assert.equal(asked.max_output_tokens, 25_000);
      assert.deepEqual(asked.prompt_cache_options, { mode: "explicit" });
      assert.deepEqual(asked.input.map((message) => message.role), ["developer", "user"]);
      assert.equal(asked.text.format.type, "json_schema");
      assert.equal(asked.text.format.strict, true);
      // Wejście z API obejmuje pamięć podręczną: 500 zwykłych, 300 odczytanych, 200 zapisanych.
      const cost = (500 * 2 + 50 * 10 + 300 * 0.1 + 200 * 2.5) / 1e6;
      assert.ok(Math.abs((spent(engine)?.costUsd ?? 0) - cost) < 1e-9);
    },
  );
});

test("rozmowa o tekście: wcześniejsze odpowiedzi idą jako asystent, a znacznik pamięci podręcznej ma każdy blok do ostatniego oznaczonego", async () => {
  await withOpenAi(
    () => says({ answer: "Tak." }),
    async ({ ai, requests }) => {
      const result = await ai.ask(work, work.text, "A zimą?", [{ question: "Kto gasi światło?", answer: "Latarnik." }]);
      assert.deepEqual(result, { answer: "Tak.", earlier: 1 });
      const input = requests[0]?.input ?? [];
      assert.deepEqual(input.map((message) => message.role), ["developer", "user", "assistant", "user"]);
      assert.equal(input[2]?.content, JSON.stringify({ answer: "Latarnik." }));
      const marks = input.map((message) => (typeof message.content === "string" ? 0 : message.content.filter((part) => part.prompt_cache_breakpoint?.mode === "explicit").length));
      assert.deepEqual(marks, [1, 2, 0, 1]);
    },
  );
});

/** Miejsca, w których OpenAI zapisuje i szuka pamięci podręcznej: początek prośby, razem ze znacznikami, do każdego znacznika. */
function cachePrefixes(asked: Asked): string[] {
  const parts = asked.input.flatMap((message) => (typeof message.content === "string" ? [{ type: message.role, text: message.content } as Part] : message.content));
  return parts.flatMap((part, at) => (part.prompt_cache_breakpoint ? [JSON.stringify(parts.slice(0, at + 1))] : []));
}

test("następny rozdział i następne dopytanie zaczynają się od tego, co poprzednia prośba zapisała w pamięci podręcznej", async () => {
  await withOpenAi(
    (asked) => says(asked.input.some((message) => JSON.stringify(message.content).includes("utwór-oceniany")) ? { findings: [], summary: "Trzyma się." } : { answer: "Tak." }),
    async ({ ai, requests }) => {
      const pieces = [1, 2, 3, 4].map((number) => ({ workId: `r${number}`, number, title: `Rozdział ${number}`, form: "whole" as const, text: `Treść rozdziału ${number}.` }));
      // Ostatnia prośba przeskakuje jeden rozdział: autor nie musi zaznaczyć wszystkich po kolei.
      for (const before of [1, 2, 4]) await ai.coherence(work, work.text, null, [], { number: before + 1, pieces: pieces.slice(0, before), omitted: [] });
      const talk = [{ question: "Kto gasi światło?", answer: "Latarnik." }, { question: "A zimą?", answer: "Nikt." }, { question: "Dlaczego?", answer: "Bo mróz." }];
      for (const earlier of [0, 1, 2, 3]) await ai.ask(work, work.text, talk[earlier]?.question ?? "I co dalej?", talk.slice(0, earlier));
      const prefixes = requests.map(cachePrefixes);
      for (const [previous, next] of [[0, 1], [1, 2], [3, 4], [4, 5], [5, 6]] as const) {
        const written = prefixes[previous]?.at(-1);
        assert.ok(written && prefixes[next]?.includes(written), `prośba ${next + 1} nie sięga do zapisu prośby ${previous + 1}`);
      }
    },
  );
});

test("kartka idzie jako obraz, a każde zadanie ma schemat, który ścisły format przyjmie", async () => {
  await withOpenAi(
    (asked) => {
      const fields = Object.keys(asked.text.format.schema.properties as object);
      const samples: Record<string, unknown> = {
        entries: [{ text: "Wpis.", writtenDate: null, writtenTime: "21:40", pages: [1], continues: false }],
        suggestions: [], findings: [], queries: [], sources: [], tags: [], summary: "", answer: "a", title: "", synopsis: "", shelf: null, reason: "", text: "a",
      };
      return says(Object.fromEntries(fields.map((field) => [field, samples[field]])));
    },
    async ({ ai, requests }) => {
      const reading = await ai.transcribePhotos([{ mime: "image/jpeg", data: Buffer.from("kartka") }], "2026-12-27");
      assert.equal(reading.entries[0]?.time, "21:40");
      const parts = requests[0]?.input[1]?.content as Part[];
      assert.equal(parts[0]?.type, "input_image");
      assert.equal(parts[0]?.image_url, `data:image/jpeg;base64,${Buffer.from("kartka").toString("base64")}`);
      assert.equal(requests[0]?.max_output_tokens, 64_000);
      await ai.proofread(work, work.text);
      await ai.coherence(work, work.text, null, []);
      await ai.describe(work, work.text, null, []);
      await ai.libraryQueries("Gdzie?");
      await ai.libraryAnswer("Gdzie?", []);
      await ai.suggestFiling("Zapisek", [], [], { date: null });
      await ai.tidyDictation("zapis");
      assert.equal(requests.length, 8);
      for (const asked of requests) assertStrict(asked.text.format.schema);
    },
  );
});

test("odpowiedź, z której nic nie ma, jest błędem dla autora, ale jej tokeny liczą się do kosztu", async () => {
  let end: Ending = {};
  await withOpenAi(
    () => end,
    async ({ ai, engine }) => {
      end = { content: [{ type: "refusal", refusal: "Nie." }] };
      await assert.rejects(ai.define("x", ""), failsWith(422, /GPT odmówił/));
      end = { status: "incomplete", reason: "content_filter" };
      await assert.rejects(ai.define("x", ""), failsWith(422, /GPT odmówił/));
      end = { status: "incomplete", reason: "max_output_tokens", content: [{ type: "output_text", text: '{"lemma": "lat', annotations: [] }] };
      await assert.rejects(ai.define("x", ""), (error: unknown) => error instanceof AiTruncated);
      end = { status: "failed", error: { code: "server_error", message: "awaria" } };
      await assert.rejects(ai.define("x", ""), failsWith(502, /awaria/));
      end = { content: [{ type: "output_text", text: "nie JSON", annotations: [] }] };
      await assert.rejects(ai.define("x", ""), failsWith(502, /GPT zwrócił odpowiedź w nieoczekiwanym/));
      assert.equal(spent(engine)?.calls, 5);
    },
  );
});

test("błędy zapytania: zły klucz, puste konto, limit, niedostępny model", async () => {
  let end = { http: 401, code: "invalid_api_key" };
  await withOpenAi(
    () => end,
    async ({ ai, engine }) => {
      await assert.rejects(ai.define("x", ""), failsWith(503, /Klucz API OpenAI/));
      end = { http: 429, code: "insufficient_quota" };
      await assert.rejects(ai.define("x", ""), failsWith(503, /skończyły się środki/));
      // Konto przedpłacone bez środków ma własny kod; status bywa inny niż „za dużo zapytań”.
      end = { http: 402, code: "credit_balance_exhausted" };
      await assert.rejects(ai.define("x", ""), failsWith(503, /skończyły się środki/));
      end = { http: 429, code: "rate_limit_exceeded" };
      await assert.rejects(ai.define("x", ""), failsWith(429, /Limit zapytań do OpenAI/));
      end = { http: 404, code: "model_not_found" };
      await assert.rejects(ai.define("x", ""), failsWith(503, /nie ma dostępu do modelu gpt-6\.2-sol/));
      end = { http: 400, code: "invalid_request_error" };
      await assert.rejects(ai.define("x", ""), failsWith(502, /OpenAI zwróciło błąd 400/));
      assert.equal(spent(engine), undefined);
    },
  );
});

test("każde zadanie idzie do firmy wybranego modelu, a bez jej klucza nie idzie nigdzie", async () => {
  const claude = await fakeClaude(DEFINITION);
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = claude.url;
  let n = 0;
  const prefs = (ai: unknown) => ({ id: `p${++n}`, at: "2026-12-27T10:00:00.000Z", device: "test", type: "prefs.set", payload: { ai } }) as AnyDraftEvent;
  try {
    await withOpenAi(
      () => says({ suggestions: [], summary: "" }),
      async ({ ai, engine, requests }) => {
        assert.equal(engine.dispatch([prefs({ perTask: true, tasks: { proofread: { model: "gpt-6-luna", effort: "max" } } })], true).rejected.length, 0);
        await ai.define("latarnia", "");
        await ai.proofread(work, work.text);
        assert.deepEqual(claude.requests.map((asked) => asked.model), ["claude-opus-5-6"]);
        assert.deepEqual(requests.map((asked) => [asked.model, asked.reasoning.effort]), [["gpt-6-luna", "max"]]);

        const onlyClaude = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
        assert.equal(onlyClaude.ready("define"), true);
        assert.equal(onlyClaude.ready("proofread"), false);
        await assert.rejects(onlyClaude.proofread(work, work.text), failsWith(503, /nie jest połączony z OpenAI/));
        assert.equal(claude.requests.length, 1, "tekst nie poszedł do drugiej firmy");
      },
      { model: "claude-opus-5-6", providers: ["anthropic", "openai"] },
    );
  } finally {
    claude.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("konfiguracja: klucz OpenAI włącza GPT, a model domyślny zmienia tylko wtedy, gdy klucza Anthropic nie ma", () => {
  const ai = (env: Record<string, string>) => {
    const { providers, model } = loadConfig({ SKRYBA_DEV_NO_AUTH: "1", ...env }).ai;
    return { providers, model };
  };
  assert.deepEqual(ai({}), { providers: [], model: "claude-opus-5-6" });
  assert.deepEqual(ai({ ANTHROPIC_API_KEY: "a" }), { providers: ["anthropic"], model: "claude-opus-5-6" });
  assert.deepEqual(ai({ OPENAI_API_KEY: "o" }), { providers: ["openai"], model: "gpt-6.2-sol" });
  assert.deepEqual(ai({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }), { providers: ["anthropic", "openai"], model: "claude-opus-5-6" });
  assert.deepEqual(ai({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", SKRYBA_MODEL: "gpt-6-luna" }).model, "gpt-6-luna");
});

test("cytat, który model zamknął w cudzysłowie, wskazuje miejsce w tekście", async () => {
  await withOpenAi(
    () => says({ findings: [{ quote: "„zeszła nad ranem”", severity: "drobiazg", issue: "Kiedy?", suggestion: "" }], summary: "" }),
    async ({ ai }) => assert.equal((await ai.coherence(work, work.text, null, [])).findings[0]?.quote, "zeszła nad ranem"),
  );
});

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Work } from "@skryba/core";
import { Ai, AiError } from "../src/ai.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

interface Asked {
  model: string;
  output_config: { effort: string; format: { schema: { properties: Record<string, { items?: { properties: Record<string, unknown> } }> } } };
}

type Step = [type: string, data: object];

const DEFINITION = { lemma: "latarnia", partOfSpeech: "rzeczownik", definitions: ["wieża ze światłem"], synonyms: [], examples: [], spellingNote: "", fitsContext: "" };

/** Zdarzenia strumienia dla zwykłej odpowiedzi: jeden blok tekstu i podane zużycie. */
function plain(model: string, reply: unknown, usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): Step[] {
  return [
    [
      "message_start",
      {
        message: {
          id: "msg_proba",
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: usage.input, output_tokens: 1, cache_read_input_tokens: usage.cacheRead ?? 0, cache_creation_input_tokens: usage.cacheWrite ?? 0 },
        },
      },
    ],
    ["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { index: 0, delta: { type: "text_delta", text: JSON.stringify(reply) } }],
    ["content_block_stop", { index: 0 }],
    ["message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: usage.output } }],
    ["message_stop", {}],
  ];
}

const step = (model: string, type: "message" | "fallback_message", input: number, output: number) => ({ type, model, input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });

/**
 * Odpowiedź po przejęciu prośby przez inny model: blok `fallback` z powodem odmowy, potem tekst
 * (w jednym albo w dwóch blokach), a w zużyciu osobny wpis dla każdej próby.
 */
function handedOver(options: { from: string; to: string; category: string | null; declined: { input: number; output: number }; served: { input: number; output: number }; before?: string; text: string }): Step[] {
  const blocks: Step[] = [];
  let index = 0;
  if (options.before !== undefined) {
    blocks.push(["content_block_start", { index, content_block: { type: "text", text: "" } }], ["content_block_delta", { index, delta: { type: "text_delta", text: options.before } }], ["content_block_stop", { index }]);
    index += 1;
  }
  blocks.push(
    ["content_block_start", { index, content_block: { type: "fallback", from: { model: options.from }, to: { model: options.to }, trigger: { type: "refusal", category: options.category } } }],
    ["content_block_stop", { index }],
  );
  index += 1;
  blocks.push(["content_block_start", { index, content_block: { type: "text", text: "" } }], ["content_block_delta", { index, delta: { type: "text_delta", text: options.text } }], ["content_block_stop", { index }]);
  return [
    [
      "message_start",
      { message: { id: "msg_proba", type: "message", role: "assistant", model: options.before === undefined ? options.to : options.from, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: options.served.input, output_tokens: 1 } } },
    ],
    ...blocks,
    [
      "message_delta",
      {
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: {
          input_tokens: options.served.input,
          output_tokens: options.served.output,
          iterations: [step(options.from, "message", options.declined.input, options.declined.output), step(options.to, "fallback_message", options.served.input, options.served.output)],
        },
      },
    ],
    ["message_stop", {}],
  ];
}

/** Odmowa bez przejęcia przez inny model. */
function refused(model: string, category: string | null, usage: { input: number; output: number }): Step[] {
  return [
    ["message_start", { message: { id: "msg_proba", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input, output_tokens: 0 } } }],
    ["message_delta", { delta: { stop_reason: "refusal", stop_sequence: null, stop_details: { type: "refusal", category, explanation: null } }, usage: { output_tokens: usage.output } }],
    ["message_stop", {}],
  ];
}

/** Udaje API Anthropic: na każde zapytanie odpowiada strumieniem zdarzeń, które wybierze test. */
function scriptedApi(script: (asked: Asked) => Step[]) {
  const requests: Asked[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const asked = JSON.parse(body) as Asked;
      requests.push(asked);
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const [type, data] of script(asked)) response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      response.end();
    });
  });
  return new Promise<{ requests: Asked[]; url: string; close: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }));
  });
}

interface Used {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

async function withAi(model: string, script: (asked: Asked) => Step[], run: (ai: Ai, used: Used[], requests: Asked[], engine: Engine) => Promise<void>): Promise<void> {
  const api = await scriptedApi(script);
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const used: Used[] = [];
  engine.subscribe((event) => {
    if (event.type === "ai.used") used.push(event.payload);
  });
  try {
    await run(new Ai(engine, model, ["anthropic"], ""), used, api.requests, engine);
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
}

const cost = (value: number) => Math.round(value * 1e8) / 1e8;

test("po odmowie i przejęciu przez inny model koszt liczy się dla każdej płatnej próby, według cen jej modelu", async () => {
  let category: string | null = "bio";
  await withAi(
    "claude-fable-5-2",
    () => handedOver({ from: "claude-fable-5-2", to: "claude-fable-5-1", category, declined: { input: 535, output: 0 }, served: { input: 412, output: 264 }, text: JSON.stringify(DEFINITION) }),
    async (ai, used) => {
      // Odmowa w kategorii, za którą API liczy tokeny także przed pierwszym słowem odpowiedzi.
      assert.equal((await ai.define("latarnia", "")).lemma, "latarnia");
      assert.deepEqual(
        used.map((u) => [u.model, u.inputTokens, u.outputTokens, cost(u.costUsd)]),
        [
          ["claude-fable-5-2", 535, 0, cost((535 * 8) / 1e6)],
          ["claude-fable-5-1", 412, 264, cost((412 * 10 + 264 * 50) / 1e6)],
        ],
      );

      // Odmowa bezpłatna: liczy się tylko model, który odpowiedział, i to po własnej cenie, nie po cenie zamówionego.
      used.length = 0;
      category = "cyber";
      await ai.define("latarnia", "");
      assert.deepEqual(
        used.map((u) => [u.model, u.inputTokens, u.outputTokens, cost(u.costUsd)]),
        [["claude-fable-5-1", 412, 264, cost((412 * 10 + 264 * 50) / 1e6)]],
      );

      // Odmowa bez nazwanej kategorii też jest bezpłatna, dopóki model nic nie napisał.
      used.length = 0;
      category = null;
      await ai.define("latarnia", "");
      assert.deepEqual(used.map((u) => u.model), ["claude-fable-5-1"]);
    },
  );
});

test("odpowiedź przejęta w połowie: tekst z obu części składa się w całość, a przerwana próba jest płatna", async () => {
  const whole = JSON.stringify(DEFINITION);
  await withAi(
    "claude-fable-5-2",
    () => handedOver({ from: "claude-fable-5-2", to: "claude-opus-5", category: "cyber", declined: { input: 500, output: 40 }, served: { input: 520, output: 90 }, before: whole.slice(0, 30), text: whole.slice(30) }),
    async (ai, used) => {
      assert.deepEqual(await ai.define("latarnia", ""), DEFINITION);
      assert.deepEqual(
        used.map((u) => [u.model, u.inputTokens, u.outputTokens, cost(u.costUsd)]),
        [
          ["claude-fable-5-2", 500, 40, cost((500 * 8 + 40 * 40) / 1e6)],
          ["claude-opus-5", 520, 90, cost((520 * 5 + 90 * 25) / 1e6)],
        ],
      );
    },
  );
});

test("sama odmowa: bezpłatna nie trafia do zużycia, płatna trafia", async () => {
  let category: string | null = "cyber";
  let output = 0;
  await withAi(
    "claude-haiku-5-5",
    (asked) => refused(asked.model, category, { input: 300, output }),
    async (ai, used) => {
      const declined = (error: unknown) => error instanceof AiError && /odmówił/.test(error.message);
      await assert.rejects(ai.define("latarnia", ""), declined);
      assert.equal(used.length, 0, "odmowa przed pierwszym słowem, w kategorii bez opłaty");

      category = "reasoning_extraction";
      await assert.rejects(ai.define("latarnia", ""), declined);
      assert.deepEqual(used.map((u) => [u.model, u.inputTokens]), [["claude-haiku-5-5", 300]]);

      // Odmowa w połowie odpowiedzi jest płatna w każdej kategorii.
      used.length = 0;
      category = "cyber";
      output = 25;
      await assert.rejects(ai.define("latarnia", ""), declined);
      assert.deepEqual(used.map((u) => [u.model, u.inputTokens, u.outputTokens]), [["claude-haiku-5-5", 300, 25]]);
    },
  );
});

test("Claude Haiku 5.5 liczy drożej prośbę dłuższą niż 100 000 tokenów razem z odczytem i zapisem cache", async () => {
  let usage = { input: 90_000, output: 1000, cacheRead: 5000, cacheWrite: 5000 };
  await withAi(
    "claude-haiku-5-5",
    (asked) => plain(asked.model, DEFINITION, usage),
    async (ai, used) => {
      await ai.define("latarnia", "");
      assert.equal(cost(used[0]?.costUsd ?? 0), cost((90_000 * 0.1 + 1000 * 0.5 + 5000 * 0.01 + 5000 * 0.125) / 1e6), "równo 100 000: zwykła cena");

      used.length = 0;
      usage = { input: 90_000, output: 1000, cacheRead: 5001, cacheWrite: 5000 };
      await ai.define("latarnia", "");
      assert.equal(cost(used[0]?.costUsd ?? 0), cost((90_000 * 0.5 + 1000 * 2.5 + 5001 * 0.05 + 5000 * 0.625) / 1e6), "powyżej progu: wyższa cena całej prośby");
    },
  );
  // Inne modele mają jedną cenę niezależnie od długości prośby.
  await withAi(
    "claude-opus-5-6",
    (asked) => plain(asked.model, DEFINITION, { input: 300_000, output: 1000 }),
    async (ai, used) => {
      await ai.define("latarnia", "");
      assert.equal(cost(used[0]?.costUsd ?? 0), cost((300_000 * 4 + 1000 * 20) / 1e6));
    },
  );
});

test("element listy w odpowiedzi kończy się krótkim polem, nie długim tekstem", async () => {
  const work = { id: "w1", title: "Latarnia", text: "Mgła zeszła nad ranem." } as Work;
  await withAi(
    "claude-opus-5-6",
    (asked) => {
      const properties = asked.output_config.format.schema.properties;
      const reply = "suggestions" in properties ? { suggestions: [], summary: "" } : "findings" in properties ? { summary: "", findings: [] } : { answer: "", sources: [] };
      return plain(asked.model, reply, { input: 100, output: 10 });
    },
    async (ai, _used, requests) => {
      await ai.proofread(work, work.text);
      await ai.coherence(work, work.text, null, []);
      await ai.libraryAnswer("Gdzie jest latarnia?", []);
      const last = (index: number, list: string) => Object.keys(requests[index]?.output_config.format.schema.properties[list]?.items?.properties ?? {}).at(-1);
      // Nowsze modele potrafią urwać listę po pierwszym elemencie, gdy jego ostatnie pole to długi tekst.
      assert.equal(last(0, "suggestions"), "category");
      assert.equal(last(1, "findings"), "severity");
      assert.equal(last(2, "sources"), "fragment");
    },
  );
});

test("data z kartki, której nie ma w kalendarzu, nie staje się propozycją", async () => {
  const entries = [
    { text: "Pierwszy wpis.", writtenDate: "2026-02-31", writtenTime: "21:40", pages: [1], continues: false },
    { text: "Drugi wpis.", writtenDate: "2026-02-28", writtenTime: "25:00", pages: [1], continues: false },
  ];
  await withAi(
    "claude-opus-5-6",
    (asked) => plain(asked.model, { entries }, { input: 100, output: 10 }),
    async (ai) => {
      const reading = await ai.transcribePhotos([{ mime: "image/jpeg", data: Buffer.from("kartka") }], "2026-12-22", true);
      assert.deepEqual(
        reading.entries.map((entry) => [entry.date, entry.time]),
        [
          [null, "21:40"],
          ["2026-02-28", null],
        ],
      );
    },
  );
});

test("obie próby po przejęciu odpowiedzi trafiają do sumy miesiąca", async () => {
  await withAi(
    "claude-fable-5-2",
    () => handedOver({ from: "claude-fable-5-2", to: "claude-fable-5-1", category: "frontier_llm", declined: { input: 1000, output: 0 }, served: { input: 1000, output: 500 }, text: JSON.stringify(DEFINITION) }),
    async (ai, used, _requests, engine) => {
      await ai.define("latarnia", "");
      assert.equal(used.length, 2);
      const months = Object.values(engine.state.usage);
      assert.equal(months.length, 1);
      assert.equal(months[0]?.calls, 2);
      assert.equal(cost(months[0]?.costUsd ?? 0), cost((1000 * 8 + 1000 * 10 + 500 * 50) / 1e6));
    },
  );
});

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent } from "@skryba/core";
import { Ai, AiError } from "../src/ai.ts";
import { Engine } from "../src/engine.ts";
import { slowJson } from "../src/http.ts";
import { Store } from "../src/store.ts";

let n = 0;
const prefs = (ai: unknown): AnyDraftEvent => ({ id: `p${++n}`, at: "2026-12-21T10:00:00.000Z", device: "test", type: "prefs.set", payload: { ai } }) as AnyDraftEvent;

/** Udaje API Anthropic: zapamiętuje zapytania i odpowiada strumieniem z gotowym JSON-em. */
function fakeApi(answer: unknown) {
  const requests: { model: string; max_tokens: number; stream?: boolean; output_config: { effort: string }; fallbacks?: unknown }[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const asked = JSON.parse(body);
      requests.push(asked);
      const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", {
        message: { id: "msg_proba", type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
      });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: JSON.stringify(answer) } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      send("message_stop", {});
      response.end();
    });
  });
  return new Promise<{ requests: typeof requests; url: string; close: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }));
  });
}

test("Claude dostaje model i namysł wybrane przez autora, a zużycie zapisuje się pod tym modelem", async () => {
  const api = await fakeApi({ lemma: "latarnia", partOfSpeech: "rzeczownik", definitions: ["wieża ze światłem"], synonyms: [], examples: [], spellingNote: "", fitsContext: "" });
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "skryba-ai-")));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-5", true, "");
  try {
    // bez ustawień: model serwera, słownik szybko
    assert.deepEqual(ai.choice("define"), { model: "claude-opus-5-5", effort: "low" });
    const result = await ai.define("latarnia", "");
    assert.equal(result.lemma, "latarnia");
    assert.deepEqual([api.requests[0]?.model, api.requests[0]?.output_config.effort, api.requests[0]?.max_tokens, api.requests[0]?.stream], ["claude-opus-5-5", "low", 16000, true]);

    // jeden wybór dla wszystkich zadań
    assert.deepEqual(engine.dispatch([prefs({ all: { model: "claude-fable-5-2", effort: "max" } })], true).rejected, []);
    assert.deepEqual(ai.choice("photo"), { model: "claude-fable-5-2", effort: "max" });
    await ai.define("latarnia", "");
    assert.deepEqual([api.requests[1]?.model, api.requests[1]?.output_config.effort, api.requests[1]?.max_tokens], ["claude-fable-5-2", "max", 64000]);
    assert.equal(api.requests[1]?.fallbacks, "default");

    // osobno dla zadań: słownik tanio, reszta po staremu
    engine.dispatch([prefs({ perTask: true, all: { model: "claude-fable-5-2", effort: "max" }, tasks: { define: { model: "claude-haiku-5-5" }, coherence: { effort: "xhigh" } } })], true);
    await ai.define("latarnia", "");
    assert.deepEqual([api.requests[2]?.model, api.requests[2]?.output_config.effort], ["claude-haiku-5-5", "low"]);
    assert.deepEqual(ai.choice("coherence"), { model: "claude-opus-5-5", effort: "xhigh" });
    assert.deepEqual(ai.choice("proofread"), { model: "claude-opus-5-5", effort: "medium" });

    const used = Object.values(engine.state.aiLog).flat();
    assert.equal(JSON.stringify(engine.state.aiLog).includes("claude-haiku-5-5"), true, "zużycie pod wybranym modelem");
    assert.ok(used.length > 0);

    // przeglądarka nie wybierze modelu spoza listy
    assert.match(engine.dispatch([prefs({ all: { model: "obcy-model" } })], true).rejected[0]?.reason ?? "", /nie zna takiego modelu/);
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("długie zapytanie: puste wiersze podtrzymują połączenie, wynik albo błąd przychodzi w ostatnim", async () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const ok = slowJson(async () => {
    await wait(120);
    return { answer: "gotowe" };
  }, 25);
  assert.match(ok.headers.get("content-type") ?? "", /ndjson/);
  const text = await ok.text();
  const lines = text.split("\n");
  assert.ok(lines.filter((line) => line === "").length >= 4, "kilka pustych wierszy przed wynikiem");
  // starsza wersja aplikacji czyta całość jako JSON i dostaje ten sam wynik
  assert.deepEqual(JSON.parse(text), { answer: "gotowe" });

  const failed = await slowJson(async () => {
    throw new AiError("Claude odmówił przetworzenia tego fragmentu.", 422);
  }, 25).text();
  assert.deepEqual(JSON.parse(failed.trim().split("\n").at(-1) ?? ""), { error: "Claude odmówił przetworzenia tego fragmentu.", status: 422 });
});

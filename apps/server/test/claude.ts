import http from "node:http";
import type { AddressInfo } from "node:net";
import { Ai } from "../src/ai.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

/** Zapytanie, które doszło do API na niby: tyle, ile testy z niego czytają. */
export interface Asked {
  model: string;
  max_tokens: number;
  system: { type: string; text: string; cache_control?: unknown }[];
  output_config: { effort: string };
  messages: { role: string; content: { type: string; text?: string; cache_control?: unknown }[] }[];
}

/** Claude odmawia odpowiedzi. */
export const REFUSED = Symbol("odmowa");
/** API odpowiada błędem, którego biblioteka nie ponawia. */
export const BROKEN = Symbol("błąd API");
/** API odmawia, bo na koncie nie ma środków: tym zdaniem i tym statusem mówi o tym prawdziwe. */
export const UNFUNDED = Symbol("konto bez środków");

/** Gotowa odpowiedź (obiekt albo jeden ze znaków wyżej) lub funkcja, która dobiera ją do zapytania i jego numeru. */
type Reply = Record<string, unknown> | symbol | ((asked: Asked, index: number) => unknown);

/** Cała treść jednej wiadomości jako tekst. */
export const said = (message: Asked["messages"][number] | undefined): string => message?.content.map((block) => block.text ?? "").join("\n") ?? "";

/**
 * Udaje API Anthropic: zapamiętuje zapytania i odpowiada strumieniem z gotowym JSON-em.
 * Funkcja zamiast gotowej odpowiedzi dobiera ją do zapytania i jego numeru.
 */
export function fakeClaude(answer: Reply): Promise<{ requests: Asked[]; keys: string[]; checked: string[]; url: string; close(): void }> {
  const requests: Asked[] = [];
  /** Klucze, z którymi przyszły kolejne zapytania. */
  const keys: string[] = [];
  /** Klucze, o które serwer zapytał przed zapisem (lista modeli). */
  const checked: string[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const key = String(request.headers["x-api-key"] ?? request.headers.authorization ?? "").replace(/^Bearer /, "");
      // Pytanie o listę modeli: tak serwer sprawdza klucz, zanim go zapisze. Klucz „zły…” jest odrzucany.
      if (request.method === "GET") {
        checked.push(key);
        response.writeHead(key.startsWith("zly") ? 401 : 200, { "content-type": "application/json" });
        response.end(JSON.stringify(key.startsWith("zly") ? { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } : { data: [], has_more: false, first_id: null, last_id: null }));
        return;
      }
      keys.push(key);
      const asked = JSON.parse(body) as Asked;
      requests.push(asked);
      const reply = typeof answer === "function" ? (answer as (asked: Asked, index: number) => unknown)(asked, requests.length - 1) : answer;
      if (reply === UNFUNDED) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } }));
        return;
      }
      if (reply === BROKEN) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "prośba nie do przyjęcia" } }));
        return;
      }
      const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", {
        message: { id: "msg_proba", type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
      });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: reply === REFUSED ? "Nie mogę" : JSON.stringify(reply) } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: reply === REFUSED ? "refusal" : "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      send("message_stop", {});
      response.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, keys, checked, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }));
  });
}

/** Pusta biblioteka i `Ai` rozmawiające z API na niby; po próbie sprząta po sobie. */
export async function withClaude(answer: Reply, run: (context: { ai: Ai; engine: Engine; store: Store; requests: Asked[] }) => Promise<void>): Promise<void> {
  const api = await fakeClaude(answer);
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("claude"));
  const engine = new Engine(store);
  try {
    await run({ ai: new Ai(engine, "claude-opus-5-6", ["anthropic"], "Autor pisze prozę."), engine, store, requests: api.requests });
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
}

/** Ile wywołań Claude zapisało się w bibliotece, w podziale na rodzaj pomocy. */
export function callsByKind(engine: Engine): Record<string, number> {
  const calls: Record<string, number> = {};
  for (const month of Object.values(engine.state.aiLog)) {
    for (const entry of Object.values(month)) calls[entry.kind] = (calls[entry.kind] ?? 0) + entry.calls;
  }
  return calls;
}

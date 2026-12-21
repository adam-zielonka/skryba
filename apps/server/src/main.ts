import type { IncomingMessage } from "node:http";
import { serve } from "@hono/node-server";
import { type WebSocket, WebSocketServer } from "ws";
import type { ServerMessage, StoredEvent } from "@skryba/core";
import { Ai } from "./ai.ts";
import { createVerifier } from "./auth.ts";
import { CaptureProcessor } from "./captures.ts";
import { loadConfig } from "./config.ts";
import { Engine } from "./engine.ts";
import { createApp } from "./http.ts";
import { claim } from "./lock.ts";
import { Store } from "./store.ts";

const config = loadConfig();
const release = claim(config.dataDir);
const store = new Store(config.dataDir);
const engine = new Engine(store);
const ai = new Ai(engine, config.ai.model, config.ai.apiKeyPresent, config.ai.authorNote);
const captures = new CaptureProcessor(engine, store, ai, config.whisperCommand);
const verify = createVerifier(config.auth);
const app = createApp({ engine, store, ai, captures, verify, webDir: config.webDir });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  const snapshot = engine.snapshot();
  console.log(
    `Skryba słucha na http://${info.address}:${info.port} — ` +
      `${Object.keys(snapshot.library.works).length} utworów, zdarzenie nr ${snapshot.seq}, ` +
      `logowanie: ${config.auth.mode}, Claude: ${ai.available ? ai.model : "wyłączony"}`,
  );
});

// Kanał na żywo: każde podłączone urządzenie dostaje zdarzenia zaraz po zapisaniu.
const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

server.on("upgrade", (request: IncomingMessage, socket, head) => {
  void (async () => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(key, value);
    }
    if (url.pathname !== "/api/ws" || !(await verify(headers))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const after = Number(url.searchParams.get("after") ?? "0");
    sockets.handleUpgrade(request, socket, head, (ws) => attach(ws, Number.isFinite(after) ? after : 0));
  })();
});

function attach(ws: WebSocket, after: number): void {
  const send = (message: ServerMessage) => ws.send(JSON.stringify(message));
  const current = engine.snapshot().seq;
  if (engine.isForeign(after)) {
    // Urządzenie trzyma kopię innej biblioteki (baza odtworzona z kopii albo wymieniona).
    send({ t: "reset" });
    ws.close();
    return;
  }
  // Zaległe zdarzenia i subskrypcja w jednym kroku synchronicznym: nic nie umknie.
  for (const event of store.after(after)) send({ t: "event", event });
  send({ t: "hello", seq: current });
  const unsubscribe = engine.subscribe((event: StoredEvent) => send({ t: "event", event }));
  let alive = true;
  ws.on("pong", () => {
    alive = true;
  });
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 30_000);
  ws.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  ws.on("error", () => ws.terminate());
}

function shutdown(): void {
  for (const ws of sockets.clients) ws.close(1001);
  release();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

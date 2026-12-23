import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { ServerType } from "@hono/node-server";
import { type WebSocket, WebSocketServer } from "ws";
import type { ServerMessage, StoredEvent } from "@skryba/core";
import type { Verifier } from "./auth.ts";
import type { Engine } from "./engine.ts";
import { logForeignRequest, sameOrigin } from "./http.ts";
import type { Store } from "./store.ts";

export interface LiveDeps {
  engine: Engine;
  store: Store;
  verify: Verifier;
  /** Adresy, pod którymi przeglądarka widzi aplikację, gdy nie mówi tego nagłówek Host. */
  publicHosts: readonly string[];
}

/**
 * Kanał na żywo: każde podłączone urządzenie dostaje zdarzenia zaraz po zapisaniu.
 * Niesie całą bibliotekę, a połączeń WebSocket przeglądarka nie chroni przed obcą stroną,
 * więc otwiera się tylko zalogowanemu autorowi i tylko z adresu samej aplikacji.
 */
export function attachLive(server: ServerType, deps: LiveDeps): WebSocketServer {
  const { engine, store, verify, publicHosts } = deps;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Zerwane połączenie zgłasza błąd na gnieździe. Dopóki trwa sprawdzanie logowania, nikt inny go nie słucha,
    // a błąd bez słuchacza zatrzymałby cały serwer; od `handleUpgrade` gniazdem zajmuje się biblioteka.
    const dropped = () => socket.destroy();
    socket.on("error", dropped);
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
      socket.destroy();
    };
    void (async () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === "string") headers.set(key, value);
      }
      if (url.pathname !== "/api/ws" || !(await verify(headers))) return refuse("401 Unauthorized");
      if (!sameOrigin(headers, publicHosts)) {
        logForeignRequest("połączenie z kanałem na żywo", headers);
        return refuse("403 Forbidden");
      }
      const after = Number(url.searchParams.get("after") ?? "0");
      if (socket.destroyed) return;
      socket.off("error", dropped);
      sockets.handleUpgrade(request, socket, head, (ws) => attach(ws, Number.isFinite(after) ? Math.max(0, Math.floor(after)) : 0));
    })().catch((error: unknown) => {
      console.error("Nie udało się otworzyć kanału na żywo:", error);
      socket.destroy();
    });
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

  return sockets;
}

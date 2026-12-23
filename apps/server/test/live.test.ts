import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { type ServerType, serve } from "@hono/node-server";
import type { AnyDraftEvent, ServerMessage } from "@skryba/core";
import { WebSocket } from "ws";
import type { Ai } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { attachLive } from "../src/live.ts";
import { Store } from "../src/store.ts";

const SESSION = "sesja=autor";

/**
 * Prawdziwy serwer na wolnym porcie, złożony tak jak w main.ts; zalogowanego autora poznaje po ciasteczku.
 * Sprząta po teście także wtedy, gdy ten się nie powiódł: otwarte gniazdo trzymałoby cały przebieg testów.
 */
async function setup(t: TestContext, publicHosts: string[] = [], loginCheck: Promise<void> = Promise.resolve()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skryba-live-"));
  const store = new Store(dir);
  const engine = new Engine(store);
  // `loginCheck` wstrzymuje sprawdzanie logowania, tak jak wstrzymuje je pytanie o klucze dostawcy logowania.
  const verify = async (headers: Headers) => {
    await loginCheck;
    return headers.get("cookie") === SESSION ? "autor" : null;
  };
  const app = createApp({
    engine,
    store,
    ai: { available: false, model: "brak" } as unknown as Ai,
    captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor,
    verify,
    webDir: null,
    publicHosts,
  });
  let server: ServerType | undefined;
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (info) => resolve(info.port));
  });
  if (!server) throw new Error("serwer nie wystartował");
  const listening = server;
  const sockets = attachLive(listening, { engine, store, verify, publicHosts });
  t.after(async () => {
    for (const ws of sockets.clients) ws.terminate();
    if ("closeAllConnections" in listening) listening.closeAllConnections();
    await new Promise((resolve) => listening.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true });
  });
  return { engine, store, port };
}

let n = 0;
const renamed = (title: string): AnyDraftEvent => {
  n += 1;
  return { id: `l${n}`, at: `2026-12-21T09:00:${String(n % 60).padStart(2, "0")}.000Z`, device: "test", type: "work.updated", payload: { workId: "w1", title } };
};
const created: AnyDraftEvent = {
  id: "l0",
  at: "2026-12-21T09:00:00.000Z",
  device: "test",
  type: "work.created",
  payload: { workId: "w1", revisionId: "r1", title: "Próba", shelf: "Szkice", date: null, text: "Jedno zdanie.", origin: "editor" },
};

/** Połączenie z kanałem na żywo, tak jak otwiera je przeglądarka. */
function open(port: number, headers: Record<string, string> = {}, address = "/api/ws?after=0") {
  const messages: ServerMessage[] = [];
  const waiting: (() => void)[] = [];
  const wake = () => {
    for (const resume of waiting.splice(0)) resume();
  };
  const ws = new WebSocket(`ws://127.0.0.1:${port}${address}`, { headers: { Cookie: SESSION, ...headers } });
  let closed = false;
  /** Kod odpowiedzi na prośbę o połączenie: 101, gdy kanał się otworzył. */
  const status = new Promise<number>((resolve, reject) => {
    const patience = setTimeout(() => reject(new Error("serwer nie odpowiedział na prośbę o połączenie")), 5000);
    patience.unref();
    ws.on("open", () => resolve(101));
    ws.on("unexpected-response", (request, response) => {
      resolve(response.statusCode ?? 0);
      request.destroy();
    });
    ws.on("error", reject);
  });
  ws.on("message", (data) => {
    messages.push(JSON.parse(String(data)) as ServerMessage);
    wake();
  });
  ws.on("close", () => {
    closed = true;
    wake();
  });
  /** Czeka, aż przyjdzie tyle wiadomości albo serwer zamknie połączenie. */
  const until = async (count: number) => {
    const deadline = Date.now() + 5000;
    while (messages.length < count && !closed) {
      if (Date.now() > deadline) throw new Error(`kanał milczy: ${messages.length} z ${count} wiadomości`);
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
        setTimeout(resolve, 100);
      });
    }
    return messages;
  };
  const untilClosed = async () => {
    for (let i = 0; i < 100 && !closed; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    return closed;
  };
  return { ws, status, messages, until, untilClosed };
}

/** Kod odpowiedzi na prośbę o połączenie z podanymi nagłówkami. */
async function answer(port: number, headers: Record<string, string> = {}, address?: string): Promise<number> {
  const channel = open(port, headers, address);
  const status = await channel.status;
  channel.ws.terminate();
  return status;
}

const brief = (messages: ServerMessage[]) => messages.map((message) => (message.t === "event" ? `${message.event.seq} ${message.event.type}` : message.t === "hello" ? `hello ${message.seq}` : message.t));

test("kanał na żywo otwiera się tylko zalogowanemu autorowi i tylko z adresu aplikacji", async (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  const { port } = await setup(t);
  const here = `127.0.0.1:${port}`;
  // Skrypt bez nagłówków przeglądarki nie niesie cudzej sesji.
  assert.equal(await answer(port), 101);
  // Przeglądarka, która przy połączeniu WebSocket podaje tylko Origin.
  assert.equal(await answer(port, { Origin: `http://${here}` }), 101);
  assert.equal(await answer(port, { Origin: "https://podglad.example" }), 403, "obca strona nie czyta biblioteki cudzą sesją");
  assert.equal(await answer(port, { Origin: "null" }), 403);
  // Przeglądarka, która mówi wprost, skąd łączy.
  assert.equal(await answer(port, { "Sec-Fetch-Site": "same-origin", Origin: `http://${here}` }), 101);
  assert.equal(await answer(port, { "Sec-Fetch-Site": "same-site", Origin: "https://podglad.example" }), 403);
  // I taka, która połączenie WebSocket ocenia inaczej niż zwykłe żądanie: rozstrzyga Origin.
  assert.equal(await answer(port, { "Sec-Fetch-Site": "cross-site", Origin: `http://${here}` }), 101);
  // Za pośrednikiem, który zachowuje Host albo podaje X-Forwarded-Host.
  assert.equal(await answer(port, { Origin: "https://skryba.example", Host: "skryba.example", "X-Forwarded-Proto": "https" }), 101);
  assert.equal(await answer(port, { Origin: "https://skryba.example", "X-Forwarded-Host": "skryba.example" }), 101);
  assert.equal(await answer(port, { Origin: "http://skryba.example", Host: "skryba.example", "X-Forwarded-Proto": "https" }), 403, "strona bez szyfrowania pod adresem aplikacji");
  // Pośrednik podmienił Host i nie mówi, pod jakim adresem przeglądarka widzi aplikację.
  assert.equal(await answer(port, { Origin: "https://skryba.example" }), 403);
  // Bez ważnej sesji i pod innym adresem nie ma czego otwierać.
  assert.equal(await answer(port, { Cookie: "sesja=obca", Origin: `http://${here}` }), 401);
  assert.equal(await answer(port, {}, "/api/inne"), 401);

  // Odmowa zostawia ślad w dzienniku usługi, żeby „brak połączenia” w aplikacji miał wyjaśnienie.
  assert.equal(warned.mock.callCount(), 1);
  const line = String(warned.mock.calls[0]?.arguments[0]);
  assert.match(line, /Odmowa: połączenie z kanałem na żywo nie przyszło z adresu aplikacji/);
  assert.match(line, /Origin "https:\/\/podglad\.example"/);
  assert.match(line, /SKRYBA_PUBLIC_HOST/);
});

test("połączenie zerwane w trakcie otwierania kanału na żywo nie zatrzymuje serwera", async (t) => {
  let finish = () => {};
  const loginCheck = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { port } = await setup(t, [], loginCheck);
  // Błąd na gnieździe, którego nikt nie słucha, kończy proces; tu ma nie być żadnego.
  const crashes: unknown[] = [];
  const crashed = (error: unknown) => crashes.push(error);
  process.on("uncaughtException", crashed);
  t.after(() => process.off("uncaughtException", crashed));

  // Przeglądarka prosi o kanał i znika (reset połączenia), zanim serwer skończy sprawdzać logowanie.
  await new Promise<void>((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(
        `GET /api/ws?after=0 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${SESSION}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
          "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
      );
      setTimeout(() => {
        socket.resetAndDestroy();
        resolve();
      }, 50);
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  finish();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(crashes, []);
  // Następne urządzenie łączy się jak zwykle.
  assert.equal(await answer(port), 101);
});

test("kanał na żywo za pośrednikiem, który podmienia Host: adres aplikacji podaje SKRYBA_PUBLIC_HOST", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { port } = await setup(t, ["skryba.example"]);
  assert.equal(await answer(port, { Origin: "https://skryba.example" }), 101);
  assert.equal(await answer(port, { Origin: "https://skryba.example", "X-Forwarded-Proto": "https" }), 101);
  assert.equal(await answer(port, { Origin: "https://podglad.example" }), 403, "ustawienie nie otwiera kanału innym stronom");
  assert.equal(await answer(port, { Origin: "http://skryba.example", "X-Forwarded-Proto": "https" }), 403);
});

test("kanał na żywo: zaległe zdarzenia, potem nowe po kolei; kopia innej biblioteki zaczyna od nowa", async (t) => {
  const { engine, port } = await setup(t);
  engine.dispatch([created, renamed("Druga"), renamed("Trzecia")], true);

  // Urządzenie, które zna pierwsze zdarzenie, dostaje resztę i numer, do którego serwer doszedł.
  const phone = open(port, {}, "/api/ws?after=1");
  assert.equal(await phone.status, 101);
  assert.deepEqual(brief(await phone.until(3)), ["2 work.updated", "3 work.updated", "hello 3"]);
  // Potem każda zmiana przychodzi zaraz po zapisaniu, w kolejności numerów.
  engine.dispatch([renamed("Czwarta"), renamed("Piąta")], true);
  assert.deepEqual(brief(await phone.until(5)).slice(3), ["4 work.updated", "5 work.updated"]);

  // Nowe urządzenie i takie, które podało bzdurę zamiast numeru, biorą cały dziennik.
  for (const address of ["/api/ws", "/api/ws?after=nic", "/api/ws?after=-7"]) {
    const fresh = open(port, {}, address);
    assert.deepEqual(brief(await fresh.until(6)), ["1 work.created", "2 work.updated", "3 work.updated", "4 work.updated", "5 work.updated", "hello 5"], address);
    fresh.ws.terminate();
  }

  // Urządzenie pamięta numer, którego ten dziennik nie ma: to kopia innej biblioteki.
  const stranger = open(port, {}, "/api/ws?after=40");
  assert.equal(await stranger.status, 101);
  assert.equal(await stranger.untilClosed(), true, "serwer sam zamyka takie połączenie");
  assert.deepEqual(brief(stranger.messages), ["reset"]);

  // Rozłączone urządzenie przestaje być słuchaczem: serwer działający tygodniami nie zbiera umarłych połączeń.
  const listeners = (engine as unknown as { listeners: Set<unknown> }).listeners;
  assert.equal(listeners.size, 1, "słucha tylko telefon");
  phone.ws.close();
  assert.equal(await phone.untilClosed(), true);
  for (let i = 0; i < 100 && listeners.size > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(listeners.size, 0);
  assert.equal(engine.dispatch([renamed("Szósta")], true).seq, 6);
  assert.equal(phone.messages.length, 5);
});

test("żądanie zapowiadające treść ponad limit dostaje odmowę od razu, bez czekania na treść", async (t) => {
  const { engine, port } = await setup(t);
  const refused = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const patience = setTimeout(() => {
      request.destroy();
      reject(new Error("serwer czeka na resztę treści, zamiast odmówić"));
    }, 3000);
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: "/api/events",
      method: "POST",
      headers: { Cookie: SESSION, "Content-Type": "application/json", "Content-Length": String(32 * 1024 * 1024 + 1) },
    });
    request.on("response", (response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString()));
      response.on("end", () => {
        clearTimeout(patience);
        resolve({ status: response.statusCode ?? 0, body });
        request.destroy();
      });
    });
    request.on("error", reject);
    // Idą same nagłówki i początek treści; reszta nigdy nie zostaje wysłana.
    request.write('{"events":[');
  });
  assert.equal(refused.status, 413);
  assert.deepEqual(JSON.parse(refused.body), { error: "Żądanie jest za duże." });

  // Zwykła paczka przez to samo gniazdo sieciowe przechodzi.
  const sent = await fetch(`http://127.0.0.1:${port}/api/events`, {
    method: "POST",
    headers: { Cookie: SESSION, "Content-Type": "application/json" },
    body: JSON.stringify({ events: [created] }),
  });
  assert.equal(sent.status, 200);
  assert.equal(engine.snapshot().seq, 1);
});

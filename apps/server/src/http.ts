import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import {
  MAX_BLOB_BYTES,
  SearchIndex,
  type AnyDraftEvent,
  type PostEventsRequest,
  type RevisionList,
  type RevisionText,
  type ServerInfo,
  type Snapshot,
  type Work,
} from "@skryba/core";
import type { Ai } from "./ai.ts";
import { AiError } from "./ai.ts";
import type { Verifier } from "./auth.ts";
import type { CaptureProcessor } from "./captures.ts";
import type { Engine } from "./engine.ts";
import { askLibrary } from "./library.ts";
import type { Store } from "./store.ts";

const BLOB_MIME = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(webm|mp4))$/;
const SHELF_CONTEXT_CHARS = 400_000;

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const HEARTBEAT_MS = 15_000;

/**
 * Odpowiedź na zapytanie, które może trwać minuty (głębokie rozumowanie Claude). Pośrednik przed
 * serwerem zrywa połączenie, na którym długo nic się nie dzieje, więc co kilkanaście sekund idzie
 * pusty wiersz, a ostatni wiersz niesie wynik. Kod HTTP jest wtedy dawno wysłany, dlatego błąd
 * wraca w treści jako `{ error, status }`.
 */
export function slowJson<T>(work: () => Promise<T>, heartbeatMs = HEARTBEAT_MS): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // Przeglądarka już się rozłączyła; wynik i tak jest zapisany w zużyciu.
        }
      };
      const finish = (line: unknown) => {
        clearInterval(timer);
        write(`${JSON.stringify(line)}\n`);
        try {
          controller.close();
        } catch {
          /* strumień zamknięty przez odbiorcę */
        }
      };
      write("\n");
      timer = setInterval(() => write("\n"), heartbeatMs);
      work().then(finish, (error: unknown) => {
        if (error instanceof AiError) return finish({ error: error.message, status: error.status });
        console.error(error);
        finish({ error: "Błąd serwera.", status: 500 });
      });
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

export interface AppDeps {
  engine: Engine;
  store: Store;
  ai: Ai;
  captures: CaptureProcessor;
  verify: Verifier;
  webDir: string | null;
}

type Env = { Variables: { user: string } };

export function createApp(deps: AppDeps): Hono<Env> {
  const { engine, store, ai, captures, verify, webDir } = deps;
  const app = new Hono<Env>();
  /** Indeks do pytań o całą bibliotekę; powstaje przy pierwszym pytaniu i dogania zmiany przy kolejnych. */
  const searchIndex = new SearchIndex();

  app.get("/healthz", (c) => c.text("ok"));
  app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

  app.use("*", async (c, next) => {
    const user = await verify(c.req.raw.headers);
    if (!user) return c.json({ error: "Brak ważnego logowania Cloudflare Access." }, 401);
    c.set("user", user);
    c.header("X-Robots-Tag", "noindex, nofollow");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof AiError) return c.json({ error: error.message }, error.status as 400);
    console.error(error);
    return c.json({ error: "Błąd serwera." }, 500);
  });

  app.get("/api/info", (c) => {
    const info: ServerInfo = {
      user: c.get("user"),
      ai: { available: ai.available, model: ai.model },
      transcription: {
        available: captures.transcriptionAvailable,
        engine: captures.transcriptionAvailable ? "Whisper na serwerze" : "brak",
      },
    };
    return c.json(info);
  });

  app.get("/api/snapshot", (c) => c.json(engine.snapshot() satisfies Snapshot));

  app.post("/api/events", async (c) => {
    const body = (await c.req.json()) as PostEventsRequest;
    if (!body || !Array.isArray(body.events) || body.events.length > 500) {
      return c.json({ error: "Zła paczka zdarzeń." }, 400);
    }
    const events = body.events.filter(isEventShaped);
    if (events.length !== body.events.length) return c.json({ error: "Zdarzenie o złym kształcie." }, 400);
    return c.json(engine.dispatch(events, true));
  });

  app.get("/api/works/:id/revisions", (c) => {
    const work = engine.state.works[c.req.param("id")];
    if (!work) return c.json({ error: "Nie ma takiego utworu." }, 404);
    return c.json({ revisions: store.revisions(work.id) } satisfies RevisionList);
  });

  app.get("/api/works/:id/revisions/:revision", (c) => {
    const text = store.revisionText(c.req.param("id"), c.req.param("revision"));
    if (text === null) return c.json({ error: "Nie ma takiej wersji." }, 404);
    return c.json({ id: c.req.param("revision"), text } satisfies RevisionText);
  });

  app.post("/api/blobs", async (c) => {
    const mime = (c.req.header("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (!BLOB_MIME.test(mime)) return c.json({ error: "Ten rodzaj pliku nie jest obsługiwany." }, 415);
    const data = Buffer.from(await c.req.arrayBuffer());
    if (data.length === 0 || data.length > MAX_BLOB_BYTES) return c.json({ error: "Plik jest pusty albo za duży." }, 413);
    const name = decodeURIComponent(c.req.header("x-filename") ?? "plik").slice(0, 200);
    return c.json(store.putBlob(data, mime, name));
  });

  app.get("/api/blobs/:sha", (c) => {
    const blob = store.getBlob(c.req.param("sha"));
    if (!blob || !fs.existsSync(blob.path)) return c.json({ error: "Nie ma takiego pliku." }, 404);
    const size = blob.ref.size;
    const headers: Record<string, string> = {
      "Content-Type": blob.ref.mime,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=31536000, immutable",
    };
    // Safari odtwarza dźwięk tylko wtedy, gdy serwer obsługuje żądania zakresu.
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      return new Response(Readable.toWeb(fs.createReadStream(blob.path, { start, end })) as ReadableStream, {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(blob.path)) as ReadableStream, {
      headers: { ...headers, "Content-Length": String(size) },
    });
  });

  app.post("/api/captures/:id/process", (c) => {
    const capture = engine.state.captures[c.req.param("id")];
    if (!capture) return c.json({ error: "Nie ma takiego zapisku." }, 404);
    captures.enqueue(capture.id);
    return c.json({ ok: true });
  });

  const workFrom = (body: { workId?: unknown; text?: unknown }): { work: Work; text: string } => {
    const work = typeof body.workId === "string" ? engine.state.works[body.workId] : undefined;
    if (!work) throw new AiError("Nie ma takiego utworu.", 404);
    const text = typeof body.text === "string" ? body.text : work.text;
    if (!text.trim()) throw new AiError("Utwór jest pusty, nie ma czego sprawdzać.", 400);
    return { work, text };
  };

  app.post("/api/ai/proofread", async (c) => {
    const { work, text } = workFrom(await c.req.json());
    return slowJson(() => ai.proofread(work, text));
  });

  app.post("/api/ai/define", async (c) => {
    const body = (await c.req.json()) as { word?: unknown; context?: unknown };
    const word = typeof body.word === "string" ? body.word.trim().slice(0, 200) : "";
    if (!word) return c.json({ error: "Zaznacz słowo, którego znaczenie chcesz sprawdzić." }, 400);
    const context = typeof body.context === "string" ? body.context.slice(0, 1000) : "";
    return slowJson(() => ai.define(word, context));
  });

  app.post("/api/ai/coherence", async (c) => {
    const body = (await c.req.json()) as { workId?: unknown; text?: unknown; focus?: unknown; withShelf?: unknown };
    const { work, text } = workFrom(body);
    const focus = typeof body.focus === "string" && body.focus.trim() ? body.focus : null;
    const context: Work[] = [];
    if (body.withShelf === true) {
      let budget = SHELF_CONTEXT_CHARS;
      const sameShelf = Object.values(engine.state.works)
        .filter((w) => w.shelf === work.shelf && w.id !== work.id && !w.trashed && w.text.trim())
        .sort((a, b) => (a.date ?? a.createdAt).localeCompare(b.date ?? b.createdAt) || a.id.localeCompare(b.id));
      for (const other of sameShelf) {
        if (other.text.length > budget) continue;
        budget -= other.text.length;
        context.push(other);
      }
    }
    return slowJson(() => ai.coherence(work, text, focus, context));
  });

  app.post("/api/ai/ask", async (c) => {
    const body = (await c.req.json()) as { workId?: unknown; text?: unknown; question?: unknown };
    const { work, text } = workFrom(body);
    const question = typeof body.question === "string" ? body.question.trim().slice(0, 4000) : "";
    if (!question) return c.json({ error: "Wpisz pytanie." }, 400);
    return slowJson(() => ai.ask(work, text, question));
  });

  app.post("/api/ai/library", async (c) => {
    const body = (await c.req.json()) as { question?: unknown; shelves?: unknown };
    const question = typeof body.question === "string" ? body.question.trim().slice(0, 2000) : "";
    if (!question) return c.json({ error: "Wpisz pytanie." }, 400);
    const shelves = Array.isArray(body.shelves) ? body.shelves.filter((name): name is string => typeof name === "string").slice(0, 500) : null;
    return slowJson(() => askLibrary(ai, searchIndex, () => engine.state, question, shelves));
  });

  // Adres do ponownego logowania: nawigacja tutaj omija pamięć podręczną aplikacji,
  // więc Cloudflare Access może pokazać ekran logowania i wrócić do aplikacji.
  app.get("/api/login", (c) => c.redirect("/"));

  app.all("/api/*", (c) => c.json({ error: "Nie ma takiego adresu." }, 404));

  if (webDir) {
    const root = path.resolve(webDir);
    const index = path.join(root, "index.html");
    app.get("*", (c) => {
      let file = index;
      try {
        const candidate = path.resolve(root, `.${path.posix.normalize(decodeURIComponent(new URL(c.req.url).pathname))}`);
        // Plik musi leżeć wewnątrz katalogu aplikacji; wszystko inne dostaje stronę główną.
        if (candidate.startsWith(root + path.sep) && fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
          file = candidate;
        }
      } catch {
        /* zniekształcony adres: strona główna */
      }
      const ext = path.extname(file);
      const immutable = file.includes(`${path.sep}assets${path.sep}`);
      return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, {
        headers: {
          "Content-Type": STATIC_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": immutable ? "private, max-age=31536000, immutable" : "no-cache",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    });
  }

  return app;
}

function isEventShaped(value: unknown): value is AnyDraftEvent {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    e.id.length > 0 &&
    e.id.length <= 100 &&
    typeof e.at === "string" &&
    typeof e.device === "string" &&
    e.device.length <= 100 &&
    typeof e.type === "string" &&
    typeof e.payload === "object" &&
    e.payload !== null
  );
}

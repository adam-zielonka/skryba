import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  AI_PROVIDERS,
  AI_PROVIDER_META,
  MAX_BLOB_BYTES,
  MAX_LIBRARY_QUESTION,
  MAX_QUESTION,
  MAX_TEXT,
  SHELF_CONTEXT_CHARS,
  SearchIndex,
  type AiProvider,
  type AiProviderChange,
  type AiProvidersReport,
  type AnyDraftEvent,
  type CopiesReport,
  type GitCopyChange,
  type RevisionList,
  type RevisionText,
  type ServerInfo,
  type ServerStatus,
  type Snapshot,
  type StorageReport,
  type Work,
  entryOf,
  exchangesFrom,
  knownTags,
  libraryExchangesFrom,
  precedingChapters,
  shelfViews,
  summarizeContext,
} from "@skryba/core";
import type { Ai } from "./ai.ts";
import { AiError } from "./ai.ts";
import type { Verifier } from "./auth.ts";
import type { CaptureProcessor } from "./captures.ts";
import { type Copies, CopyError } from "./copies.ts";
import type { Engine } from "./engine.ts";
import { askLibrary } from "./library.ts";
import { type Providers, keyShaped } from "./providers.ts";
import { storageReporter } from "./storage.ts";
import type { Store } from "./store.ts";

const BLOB_MIME = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(webm|mp4))$/;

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

/** Najdłuższy tekst, jaki przyjmuje dziennik zdarzeń; dłuższego nie ma po co wysyłać do Claude. */
const MAX_TEXT_CHARS = MAX_TEXT;

/**
 * Największa treść żądania z danymi JSON. Aplikacja wysyła w jednej paczce najwyżej cztery miliony znaków
 * tekstu; w JSON-ie znak zajmuje do sześciu bajtów, więc każda jej paczka mieści się tu z zapasem.
 */
const MAX_JSON_BYTES = 32 * 1024 * 1024;

/** Nagłówki każdej odpowiedzi: także plików aplikacji, załączników i strumieni, które nie idą przez `c.json`. */
const RESPONSE_HEADERS: Record<string, string> = {
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  // Aplikacji nie wolno osadzić w cudzej stronie: zalogowany autor klikałby w nią, nie wiedząc o tym.
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
};

/** Błąd po stronie pytającego: wraca jako JSON z kodem 4xx, bez wpisu w dzienniku usługi. */
export class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Czy żądanie przyszło z samej aplikacji. Ciasteczko logowania przeglądarka dołącza także wtedy,
 * gdy pyta inna strona z tej samej domeny nadrzędnej, a połączeń WebSocket nie obejmuje CORS:
 * bez tego sprawdzenia taka strona mogłaby czytać bibliotekę albo dopisywać do niej zdarzenia.
 * Program bez nagłówków przeglądarki (skrypt, curl) nie niesie cudzej sesji, więc przechodzi.
 *
 * Przeglądarka mówi to wprost w Sec-Fetch-Site, ale nie każda dokłada ten nagłówek do połączenia
 * WebSocket. Gdy go brak albo mówi co innego, rozstrzyga Origin: ma wskazywać adres, pod którym
 * przeglądarka widzi aplikację. Serwer zna go z nagłówka Host albo X-Forwarded-Host, a gdy pośrednik
 * przed serwerem podaje tam własny adres — z ustawienia SKRYBA_PUBLIC_HOST (`publicHosts`).
 * Adresy porównuje się w jednej pisowni (`plainHost`), bo ten sam adres bywa zapisany różnie.
 */
export function sameOrigin(headers: Headers, publicHosts: readonly string[] = []): boolean {
  const site = headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return true;
  const origin = headers.get("origin");
  if (origin === null) return site === null;
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return false;
  }
  // Aplikację przeglądarka otwiera przez HTTP albo HTTPS; strona z innym protokołem (np. rozszerzenie) nią nie jest.
  if (from.protocol !== "http:" && from.protocol !== "https:") return false;
  // Strona bez szyfrowania pod adresem aplikacji, którą przeglądarka otwiera przez HTTPS, nie jest aplikacją:
  // mógł ją podstawić ktoś, kto siedzi na tej samej sieci.
  const forwardedProto = (headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim().toLowerCase();
  if (from.protocol === "http:" && forwardedProto === "https") return false;
  const host = plainHost(from.host, from.protocol);
  const known = [headers.get("host") ?? "", ...(headers.get("x-forwarded-host") ?? "").split(","), ...publicHosts];
  return host !== "" && known.some((name) => plainHost(name, from.protocol) === host);
}

/**
 * Adres (nazwa, ewentualnie z portem) w jednej pisowni: małymi literami, bez portu domyślnego dla protokołu
 * strony, która pyta, bez kropki na końcu nazwy, a adres IPv6 w zapisie skróconym. Pośrednik potrafi podać
 * „skryba.example:443” tam, gdzie przeglądarka mówi „skryba.example”; to wciąż ten sam adres.
 * Napis, który nie jest samą nazwą z portem, daje pusty wynik i nie pasuje do niczego.
 */
function plainHost(name: string, protocol: string): string {
  const host = name.trim();
  if (!/^[a-z0-9._[\]:-]+$/i.test(host)) return "";
  try {
    const url = new URL(`${protocol}//${host}`);
    return url.hostname.replace(/\.$/, "") + (url.port ? `:${url.port}` : "");
  } catch {
    return "";
  }
}

let lastRefusalLogged = 0;

/**
 * Wiersz w dzienniku usługi o żądaniu odrzuconym jako obce. Bez niego aplikacja, której pośrednik
 * przed serwerem podaje inny adres niż przeglądarka, po prostu „nie ma połączenia” i nie wiadomo dlaczego.
 */
export function logForeignRequest(what: string, headers: Headers, now = Date.now()): void {
  if (now - lastRefusalLogged < 5000) return;
  lastRefusalLogged = now;
  const show = (name: string) => JSON.stringify((headers.get(name) ?? "brak").slice(0, 200));
  console.warn(
    `Odmowa: ${what} nie przyszło z adresu aplikacji (Origin ${show("origin")}, Sec-Fetch-Site ${show("sec-fetch-site")}, ` +
      `Host ${show("host")}, X-Forwarded-Host ${show("x-forwarded-host")}). Jeśli Origin to adres, pod którym otwierasz Skrybę, wpisz go w SKRYBA_PUBLIC_HOST.`,
  );
}

/** Treść żądania jako obiekt JSON. Zła treść to błąd pytającego (400), nie serwera. */
async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new RequestError("Treść żądania nie jest poprawnym JSON-em.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new RequestError("Treść żądania ma zły kształt.");
  return body as Record<string, unknown>;
}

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
  /** Połączenia z dostawcami modeli ustawiane w aplikacji; bez nich serwer zna tylko klucze ze zmiennych. */
  providers?: Providers;
  captures: CaptureProcessor;
  /** Kopie biblioteki, które serwer prowadzi albo o których wie; bez nich Ustawienia mówią, że serwer ich nie podaje. */
  copies?: Copies;
  /** Stan samego serwera dla Ustawień: wersja, czas pracy i to, co ustawia plik środowiska. */
  status?: () => ServerStatus;
  verify: Verifier;
  webDir: string | null;
  /** Adresy, pod którymi przeglądarka widzi aplikację, gdy nie mówi tego nagłówek Host (SKRYBA_PUBLIC_HOST). */
  publicHosts?: readonly string[];
}

type Env = { Variables: { user: string } };

export function createApp(deps: AppDeps): Hono<Env> {
  const { engine, store, ai, providers, captures, copies, status, verify, webDir, publicHosts = [] } = deps;
  const app = new Hono<Env>();
  /** Indeks do pytań o całą bibliotekę; powstaje przy pierwszym pytaniu i dogania zmiany przy kolejnych. */
  const searchIndex = new SearchIndex();

  // Nagłówki dokładane po obsłudze, wprost do gotowej odpowiedzi: `c.header()` nie sięga odpowiedzi
  // budowanych przez `new Response` (pliki aplikacji, załączniki, strumień z wynikiem Claude).
  app.use("*", async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(RESPONSE_HEADERS)) c.res.headers.set(name, value);
  });

  app.get("/healthz", (c) => c.text("ok"));
  app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

  app.use("*", async (c, next) => {
    const user = await verify(c.req.raw.headers);
    if (!user) return c.json({ error: "Brak ważnego logowania Cloudflare Access." }, 401);
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !sameOrigin(c.req.raw.headers, publicHosts)) {
      logForeignRequest(`żądanie ${c.req.method} ${c.req.path.slice(0, 100)}`, c.req.raw.headers);
      return c.json({ error: "To żądanie przyszło z innej strony niż aplikacja." }, 403);
    }
    c.set("user", user);
    await next();
  });

  // Treść ponad limit dostaje odmowę, zanim serwer wczyta ją do pamięci, także gdy żądanie nie zapowiada rozmiaru.
  const blobLimit = bodyLimit({ maxSize: MAX_BLOB_BYTES, onError: (c) => c.json({ error: "Plik jest pusty albo za duży." }, 413) });
  const jsonLimit = bodyLimit({ maxSize: MAX_JSON_BYTES, onError: (c) => c.json({ error: "Żądanie jest za duże." }, 413) });
  app.use("/api/*", (c, next) => (c.req.path === "/api/blobs" ? blobLimit(c, next) : jsonLimit(c, next)));

  app.onError((error, c) => {
    if (error instanceof AiError || error instanceof RequestError || error instanceof CopyError) return c.json({ error: error.message }, error.status as 400);
    console.error(error);
    return c.json({ error: "Błąd serwera." }, 500);
  });

  app.get("/api/info", (c) => {
    providers?.refresh();
    const info: ServerInfo = {
      user: c.get("user"),
      ai: { available: ai.available, model: ai.model, providers: ai.providers, channels: ai.channels, note: ai.authorNote },
      transcription: {
        available: captures.transcriptionAvailable,
        engine: captures.transcriptionAvailable ? "Whisper na serwerze" : "brak",
      },
    };
    return c.json(info);
  });

  app.get("/api/snapshot", (c) => c.json(engine.snapshot() satisfies Snapshot));

  // Zajętość dysku: same liczby, do czytania. Niczego nie usuwa i nie czyta treści dziennika (`storage.ts`).
  const storage = storageReporter(engine, store);
  app.get("/api/storage", (c) => c.json(storage() satisfies StorageReport));

  // Stan serwera: do czytania. Niczego stąd nie da się zmienić; logowanie i adresy zostają w pliku środowiska.
  app.get("/api/server", (c) => {
    if (!status) throw new RequestError("Ten serwer nie podaje swojego stanu.", 404);
    return c.json(status() satisfies ServerStatus);
  });

  // Kopie biblioteki. Zmiany przechodzą tę samą kontrolę adresu co reszta (`sameOrigin` wyżej): adres repozytorium
  // podsunięty przez cudzą stronę wysłałby tam wszystkie teksty autora. Klucza prywatnego nie oddaje żadna odpowiedź.
  const kept = (): Copies => {
    if (!copies) throw new RequestError("Ten serwer nie prowadzi kopii biblioteki.", 404);
    return copies;
  };
  app.get("/api/copies", async (c) => c.json((await kept().report()) satisfies CopiesReport));

  app.put("/api/copies/git", async (c) => {
    const body = await jsonBody(c);
    const change: GitCopyChange = {};
    if (body.schedule !== undefined) change.schedule = body.schedule as GitCopyChange["schedule"];
    if (body.remote !== undefined) change.remote = body.remote as GitCopyChange["remote"];
    if (body.push !== undefined) change.push = body.push as GitCopyChange["push"];
    await kept().change(change);
    return c.json((await kept().report()) satisfies CopiesReport);
  });

  // Kopia trwa dłużej niż jedno pytanie (wysyłka potrafi czekać na sieć), więc odpowiedź mówi tylko, że ruszyła;
  // aplikacja pyta o stan, dopóki `running`.
  app.post("/api/copies/git/run", async (c) => {
    // Starsza aplikacja wysyła puste żądanie: znaczy zwykłą kopię.
    const body = (await c.req.json().catch(() => null)) as { rebuild?: unknown } | null;
    void kept().run({ rebuild: body?.rebuild === true });
    return c.json((await kept().report()) satisfies CopiesReport);
  });

  app.post("/api/copies/git/key", async (c) => {
    await kept().newKey();
    return c.json((await kept().report()) satisfies CopiesReport);
  });

  app.post("/api/events", async (c) => {
    const list = (await jsonBody(c)).events;
    if (!Array.isArray(list) || list.length > 500) {
      return c.json({ error: "Zła paczka zdarzeń." }, 400);
    }
    const events = list.filter(isEventShaped);
    if (events.length !== list.length) return c.json({ error: "Zdarzenie o złym kształcie." }, 400);
    return c.json(engine.dispatch(events, true));
  });

  app.get("/api/works/:id/revisions", (c) => {
    const work = entryOf(engine.state.works, c.req.param("id"));
    if (!work) return c.json({ error: "Nie ma takiego tekstu." }, 404);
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
    let name = "plik";
    try {
      name = decodeURIComponent(c.req.header("x-filename") ?? name);
    } catch {
      // Zniekształcona nazwa to nie powód, żeby nie przyjąć samego pliku.
    }
    return c.json(store.putBlob(data, mime, name.slice(0, 200)));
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
    const capture = entryOf(engine.state.captures, c.req.param("id"));
    if (!capture) return c.json({ error: "Nie ma takiego zapisku." }, 404);
    captures.request(capture.id);
    return c.json({ ok: true });
  });

  const workFrom = (body: { workId?: unknown; text?: unknown }): { work: Work; text: string } => {
    const work = entryOf(engine.state.works, body.workId);
    if (!work) throw new AiError("Nie ma takiego tekstu.", 404);
    const text = typeof body.text === "string" ? body.text : work.text;
    if (!text.trim()) throw new AiError("Tekst jest pusty, nie ma czego sprawdzać.", 400);
    if (text.length > MAX_TEXT_CHARS) throw new RequestError("Tekst jest za długi.", 413);
    return { work, text };
  };

  // Połączenia z dostawcami modeli. Odpowiedzi nie niosą klucza ani żetonów; zmiany przechodzą tę samą kontrolę
  // adresu co reszta (`sameOrigin` wyżej), bo klucz podsunięty przez cudzą stronę przekierowałby teksty autora.
  const connections = (): Providers => {
    if (!providers) throw new RequestError("Ten serwer nie pozwala ustawiać połączeń z modelami w aplikacji.", 404);
    return providers;
  };
  const providerOf = (name: string): AiProvider => {
    if (!(AI_PROVIDERS as readonly string[]).includes(name)) throw new RequestError("Nie ma takiego dostawcy.", 404);
    return name as AiProvider;
  };
  const report = async (fresh: boolean) => ({ providers: await connections().status(fresh) }) satisfies AiProvidersReport;

  app.get("/api/ai/providers", async (c) => c.json(await report(c.req.query("fresh") === "1")));

  app.put("/api/ai/providers/:provider", async (c) => {
    const provider = providerOf(c.req.param("provider"));
    const body = await jsonBody(c);
    const change: AiProviderChange = {};
    if (body.apiKey !== undefined) {
      if (body.apiKey !== null && typeof body.apiKey !== "string") throw new RequestError("Zły zapis klucza.");
      change.apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : null;
    }
    if (body.prefer !== undefined) change.prefer = body.prefer as AiProviderChange["prefer"];
    // Odrzucony klucz nie zastępuje działającego: autor dowiaduje się od razu, a nie przy pierwszej korekcie.
    if (typeof change.apiKey === "string" && keyShaped(change.apiKey) && (await ai.checkKey(provider, change.apiKey)) === "rejected") {
      throw new RequestError(`${AI_PROVIDER_META[provider].company} odrzuca ten klucz. Sprawdź, czy jest wklejony w całości i czy nie został wycofany.`, 422);
    }
    connections().change(provider, change);
    return c.json(await report(false));
  });

  app.post("/api/ai/providers/:provider/login", async (c) => {
    if (providerOf(c.req.param("provider")) !== "openai") throw new RequestError("Tego logowania nie prowadzi się z aplikacji.", 400);
    const body = await jsonBody(c);
    if (typeof body.callback === "string") await connections().finishLogin(body.callback);
    else await connections().startLogin(body.method === "browser" ? "browser" : "code");
    return c.json(await report(false));
  });

  app.delete("/api/ai/providers/:provider/login", async (c) => {
    providerOf(c.req.param("provider"));
    await connections().cancelLogin();
    return c.json(await report(false));
  });

  app.post("/api/ai/providers/:provider/logout", async (c) => {
    if (providerOf(c.req.param("provider")) !== "openai") throw new RequestError("Tego wylogowania nie prowadzi się z aplikacji.", 400);
    await connections().logout();
    return c.json(await report(true));
  });

  app.post("/api/ai/proofread", async (c) => {
    const { work, text } = workFrom(await jsonBody(c));
    return slowJson(() => ai.proofread(work, text));
  });

  app.post("/api/ai/define", async (c) => {
    const body: { word?: unknown; context?: unknown } = await jsonBody(c);
    const word = typeof body.word === "string" ? body.word.trim().slice(0, 200) : "";
    if (!word) return c.json({ error: "Zaznacz słowo, którego znaczenie chcesz sprawdzić." }, 400);
    const context = typeof body.context === "string" ? body.context.slice(0, 1000) : "";
    return slowJson(() => ai.define(word, context));
  });

  app.post("/api/ai/coherence", async (c) => {
    const body: { workId?: unknown; text?: unknown; focus?: unknown; withShelf?: unknown; preceding?: unknown } = await jsonBody(c);
    const { work, text } = workFrom(body);
    const focus = typeof body.focus === "string" && body.focus.trim() ? body.focus : null;
    // Rozdział książki sprawdzany w serii: tłem jest to, co stoi przed nim w konspekcie. Serwer liczy je sam,
    // ze swojej biblioteki; urządzenie przysyła tylko rozdział. `null`, gdy tekst nie jest dziś rozdziałem rękopisu.
    const book = body.preceding === true ? precedingChapters(engine.state, work.id) : null;
    const context: Work[] = [];
    if (!book && body.withShelf === true) {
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
    return slowJson(async () => {
      const result = await ai.coherence(work, text, focus, context, book);
      // Co poszło jako tło, urządzenie mówi autorowi przy wyniku. Serwer sprzed tej zmiany pola nie zwraca
      // i o tle rozdziałów nie wie: po jego braku aplikacja poznaje, że rozdział oceniono bez nich.
      return book ? { ...result, context: summarizeContext(book) } : result;
    });
  });

  app.post("/api/ai/ask", async (c) => {
    const body: { workId?: unknown; text?: unknown; question?: unknown; history?: unknown } = await jsonBody(c);
    const { work, text } = workFrom(body);
    const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_QUESTION) : "";
    if (!question) return c.json({ error: "Wpisz pytanie." }, 400);
    // Wcześniejsza część rozmowy: ile z niej pójdzie do Claude, rozstrzyga `Ai.ask`, nie pytający.
    const history = exchangesFrom(body.history);
    if (!history) return c.json({ error: "Wcześniejsza część rozmowy ma zły kształt." }, 400);
    return slowJson(() => ai.ask(work, text, question, history));
  });

  // Propozycja tytułu, streszczenia i etykiet. Do Claude idzie tekst i nazwy etykiet używanych w bibliotece;
  // niczego nie zapisuje: co z propozycji trafi do tekstu, autor wybiera w „Szczegółach tekstu”.
  app.post("/api/ai/describe", async (c) => {
    const { work, text } = workFrom(await jsonBody(c));
    const library = engine.state;
    const kind = shelfViews(library).find((shelf) => shelf.name === work.shelf)?.kind ?? null;
    return slowJson(() => ai.describe(work, text, kind, knownTags(Object.values(library.works))));
  });

  app.post("/api/ai/library", async (c) => {
    const body: { question?: unknown; shelves?: unknown; history?: unknown } = await jsonBody(c);
    const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_LIBRARY_QUESTION) : "";
    if (!question) return c.json({ error: "Wpisz pytanie." }, 400);
    const shelves = Array.isArray(body.shelves) ? body.shelves.filter((name): name is string => typeof name === "string").slice(0, 500) : null;
    const history = libraryExchangesFrom(body.history);
    if (!history) return c.json({ error: "Wcześniejsza część rozmowy ma zły kształt." }, 400);
    return slowJson(() => askLibrary(ai, searchIndex, () => engine.state, question, shelves, history));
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
      const pathname = new URL(c.req.url).pathname;
      try {
        const candidate = path.resolve(root, `.${path.posix.normalize(decodeURIComponent(pathname))}`);
        // Plik musi leżeć wewnątrz katalogu aplikacji; wszystko inne dostaje stronę główną.
        if (candidate.startsWith(root + path.sep) && fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
          file = candidate;
        }
      } catch {
        /* zniekształcony adres: strona główna */
      }
      // Brakujący plik (np. skrypt poprzedniego wydania) to 404, a nie strona główna udająca skrypt:
      // przeglądarka i pamięć podręczna aplikacji zapisałyby HTML pod adresem pliku JS.
      if (file === index && (pathname.startsWith("/assets/") || /\.[a-z0-9]{1,12}$/i.test(pathname)) && pathname !== "/index.html") {
        return c.text("Nie ma takiego pliku.", 404);
      }
      const ext = path.extname(file);
      const immutable = file.includes(`${path.sep}assets${path.sep}`);
      return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, {
        headers: {
          "Content-Type": STATIC_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": immutable ? "private, max-age=31536000, immutable" : "no-cache",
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

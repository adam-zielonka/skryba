import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Ai } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { MAX_BLOB_BYTES } from "@skryba/core";
import { createApp, logForeignRequest, sameOrigin } from "../src/http.ts";
import { claim, serverIsRunning } from "../src/lock.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

/** Aplikacja na pustej bibliotece, z katalogiem plików WWW, bez Claude i bez logowania. */
function setup(extra: { publicHosts?: string[] } = {}) {
  const dir = tempDir("http");
  const web = path.join(dir, "web");
  fs.mkdirSync(path.join(web, "assets"), { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<!doctype html><title>Skryba</title>");
  fs.writeFileSync(path.join(web, "assets", "app-abc123.js"), "console.log('skryba')");
  const store = new Store(path.join(dir, "data"));
  const engine = new Engine(store);
  const queued: string[] = [];
  const app = createApp({
    engine,
    store,
    ai: { available: false, model: "brak" } as unknown as Ai,
    captures: { transcriptionAvailable: false, enqueue: (id: string) => queued.push(id) } as unknown as CaptureProcessor,
    verify: async () => "autor",
    webDir: web,
    ...extra,
  });
  const close = () => {
    store.close();
    fs.rmSync(dir, { recursive: true });
  };
  return { app, engine, store, queued, close };
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const event = (id: string, type: string, payload: unknown) => ({ id, at: "2026-12-20T10:00:00.000Z", device: "test", type, payload });

test("każda odpowiedź niesie nagłówki ochronne, także pliki aplikacji i załączniki", async () => {
  const { app, close } = setup();
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const uploaded = await app.request("/api/blobs", { method: "POST", headers: { "Content-Type": "image/png", "X-Filename": "kartka.png" }, body: png });
  assert.equal(uploaded.status, 200);
  const { sha } = (await uploaded.json()) as { sha: string };
  for (const address of ["/", "/assets/app-abc123.js", "/api/info", `/api/blobs/${sha}`, "/assets/brak.js", "/api/nieznany"]) {
    const response = await app.request(address);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", address);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer", address);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow", address);
    assert.equal(response.headers.get("x-frame-options"), "DENY", address);
    assert.equal(response.headers.get("content-security-policy"), "frame-ancestors 'none'", address);
    await response.arrayBuffer();
  }
  // Częściowy odczyt załącznika (odtwarzacz dźwięku w Safari) to też surowa odpowiedź.
  const part = await app.request(`/api/blobs/${sha}`, { headers: { Range: "bytes=0-3" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("x-content-type-options"), "nosniff");
  assert.equal(part.headers.get("content-type"), "image/png");
  assert.equal((await part.arrayBuffer()).byteLength, 4);
  close();
});

test("brakujący plik aplikacji to 404, a nieznany adres bez rozszerzenia dostaje stronę główną", async () => {
  const { app, close } = setup();
  const asset = await app.request("/assets/app-abc123.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /javascript/);
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
  await asset.arrayBuffer();
  for (const missing of ["/assets/app-stare.js", "/assets/styl-stary.css", "/sw-stary.js", "/ikona.png", "/assets/"]) {
    const response = await app.request(missing);
    assert.equal(response.status, 404, missing);
    assert.doesNotMatch(await response.text(), /<title>/, missing);
  }
  for (const page of ["/", "/index.html", "/cokolwiek", "/cdn-cgi/access/logout"]) {
    const response = await app.request(page);
    assert.equal(response.status, 200, page);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/, page);
    assert.match(await response.text(), /<title>Skryba<\/title>/, page);
  }
  // Wyjście poza katalog aplikacji nie podaje plików z dysku.
  for (const escape of ["/../data/skryba.sqlite", "/%2e%2e/data/skryba.sqlite", "/assets/..%2f..%2fdata%2fskryba.sqlite"]) {
    const response = await app.request(escape);
    assert.notEqual(response.headers.get("content-type"), "application/octet-stream", escape);
    assert.doesNotMatch(await response.text(), /SQLite format/, escape);
  }
  close();
});

test("zła treść żądania to błąd pytającego, nie serwera", async () => {
  const { app, close } = setup();
  for (const body of ["{to nie json", "null", "[]", '"napis"', "5"]) {
    const events = await app.request("/api/events", json(body));
    assert.equal(events.status, 400, `events: ${body}`);
    const proofread = await app.request("/api/ai/proofread", json(body));
    assert.equal(proofread.status, 400, `proofread: ${body}`);
    const define = await app.request("/api/ai/define", json(body));
    assert.equal(define.status, 400, `define: ${body}`);
  }
  assert.equal((await app.request("/api/events", json({ events: "nie lista" }))).status, 400);
  assert.equal((await app.request("/api/events", json({ events: [{ id: "x" }] }))).status, 400);
  assert.equal((await app.request("/api/ai/proofread", json({ workId: "constructor", text: "x" }))).status, 404);
  assert.equal((await app.request("/api/works/constructor/revisions")).status, 404);
  assert.equal((await app.request("/api/captures/constructor/process", json({}))).status, 404);
  // Nazwa pliku, której nie da się odkodować, nie przeszkadza w przyjęciu pliku.
  const upload = await app.request("/api/blobs", { method: "POST", headers: { "Content-Type": "image/png", "X-Filename": "%E0%A4%A" }, body: Buffer.from("abc") });
  assert.equal(upload.status, 200);
  assert.equal(((await upload.json()) as { name: string }).name, "plik");
  // Plik zapowiedziany jako za duży dostaje odmowę, zanim serwer go wczyta.
  const huge = await app.request("/api/blobs", { method: "POST", headers: { "Content-Type": "image/png", "Content-Length": String(41 * 1024 * 1024) }, body: Buffer.from("abc") });
  assert.equal(huge.status, 413);
  close();
});

test("zdarzenie z nazwą odziedziczoną po Object dostaje odmowę przez HTTP, a serwer działa dalej", async () => {
  const { app, engine, close } = setup();
  const created = await app.request("/api/events", json({ events: [event("e1", "work.created", { workId: "w1", revisionId: "r1", title: "Próba", shelf: "Szkice", date: null, text: "Zdanie.", origin: "editor" })] }));
  assert.deepEqual(((await created.json()) as { accepted: string[] }).accepted, ["e1"]);
  const response = await app.request(
    "/api/events",
    json({
      events: [
        event("e2", "work.revised", { workId: "__proto__", revisionId: "r2", baseRevisionId: null, text: "x", origin: "editor" }),
        event("e3", "capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [null] }),
        event("e4", "work.created", { workId: "w2", revisionId: "r3", title: "Bez tekstu", shelf: "Szkice", date: null, origin: "editor" }),
        event("e5", "work.updated", { workId: "w1", title: "Dalej działa" }),
      ],
    }),
  );
  assert.equal(response.status, 200);
  const result = (await response.json()) as { accepted: string[]; rejected: { id: string }[]; seq: number };
  assert.deepEqual(result.accepted, ["e5"]);
  assert.deepEqual(result.rejected.map((r) => r.id), ["e2", "e3", "e4"]);
  assert.equal(result.seq, 2);
  assert.equal(engine.state.works.w1?.title, "Dalej działa");
  close();
});

test("okładka książki: obraz trafia do magazynu, zdarzenie z jego wskazaniem jest przyjmowane i przeżywa ponowne uruchomienie", async () => {
  const { app, engine, store, close } = setup();
  type Answer = { accepted: string[]; rejected: { id: string; reason: string }[] };
  const send = async (...events: unknown[]) => (await (await app.request("/api/events", json({ events }))).json()) as Answer;
  const jpeg = Buffer.from("ffd8ffe000104a46494600010203040506070809ffd9", "hex");
  const uploaded = await app.request("/api/blobs", { method: "POST", headers: { "Content-Type": "image/jpeg", "X-Filename": encodeURIComponent("okładka książki.jpg") }, body: jpeg });
  assert.equal(uploaded.status, 200);
  const ref = (await uploaded.json()) as { sha: string; mime: string; size: number; name: string };
  assert.deepEqual({ mime: ref.mime, size: ref.size, name: ref.name }, { mime: "image/jpeg", size: jpeg.length, name: "okładka książki.jpg" });

  const cover = { ...ref, width: 1707, height: 2560 };
  assert.deepEqual(await send(event("o1", "shelf.set", { shelf: "Latarnia", kind: "book", cover })), { accepted: ["o1"], rejected: [], seq: 1 });
  assert.deepEqual(engine.state.shelves.Latarnia?.cover, cover);
  // Tym samym adresem aplikacja pobiera obraz, gdy wkłada okładkę do pliku EPUB.
  const fetched = await app.request(`/api/blobs/${ref.sha}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), jpeg);

  // Nagranie z magazynu i wskazanie bez wymiarów nie są okładką: odmowa mówi dlaczego, a okładka zostaje.
  const audio = (await (await app.request("/api/blobs", { method: "POST", headers: { "Content-Type": "audio/mp4" }, body: Buffer.from("nagranie") })).json()) as object;
  const refused = await send(event("o2", "shelf.set", { shelf: "Latarnia", cover: { ...audio, width: 10, height: 10 } }), event("o3", "shelf.set", { shelf: "Latarnia", cover: ref }));
  assert.deepEqual(refused.accepted, []);
  assert.deepEqual(refused.rejected.map((r) => [r.id, r.reason]), [["o2", "Okładka książki musi być obrazem JPEG albo PNG."], ["o3", "Okładka książki musi być obrazem JPEG albo PNG."]]);
  assert.deepEqual(engine.state.shelves.Latarnia?.cover, cover);

  // Zmiana nazwy książki i ponowne odtworzenie dziennika (restart serwera) okładki nie gubią; dostaje ją też nowe urządzenie.
  assert.deepEqual((await send(event("o4", "shelf.renamed", { from: "Latarnia", to: "Latarnia morska" }))).rejected, []);
  assert.deepEqual(new Engine(store).state.shelves["Latarnia morska"]?.cover, cover);
  const snapshot = (await (await app.request("/api/snapshot")).json()) as { library: { shelves: Record<string, { cover?: unknown }> } };
  assert.deepEqual(snapshot.library.shelves["Latarnia morska"]?.cover, cover);

  // Zdjęcie okładki zostawia plik w magazynie: serwer niczego z niego nie usuwa.
  assert.deepEqual((await send(event("o5", "shelf.set", { shelf: "Latarnia morska", cover: null }))).rejected, []);
  assert.equal("cover" in (engine.state.shelves["Latarnia morska"] ?? {}), false);
  assert.equal((await app.request(`/api/blobs/${ref.sha}`)).status, 200);
  close();
});

test("żądanie zmieniające dane musi pochodzić z samej aplikacji", async (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  const { app, engine, close } = setup();
  const send = (headers: Record<string, string>, id: string) =>
    app.request("http://skryba.example/api/events", json({ events: [event(id, "shelf.set", { shelf: `Zbiór ${id}`, kind: "collection" })] }, headers));
  // Przeglądarka mówi wprost, skąd przyszło żądanie.
  assert.equal((await send({ "Sec-Fetch-Site": "same-origin" }, "a")).status, 200);
  assert.equal((await send({ "Sec-Fetch-Site": "cross-site" }, "b")).status, 403);
  assert.equal((await send({ "Sec-Fetch-Site": "same-site" }, "c")).status, 403, "sąsiednia poddomena to też obca strona");
  // Starsza przeglądarka: zostaje porównanie Origin z adresem serwera.
  assert.equal((await send({ Origin: "http://skryba.example", Host: "skryba.example" }, "d")).status, 200);
  assert.equal((await send({ Origin: "https://podglad.example", Host: "skryba.example" }, "e")).status, 403);
  assert.equal((await send({ Origin: "null", Host: "skryba.example" }, "f")).status, 403);
  // Skrypt bez nagłówków przeglądarki nie niesie cudzej sesji.
  assert.equal((await send({}, "g")).status, 200);
  assert.deepEqual(Object.keys(engine.state.shelves).sort(), ["Zbiór a", "Zbiór d", "Zbiór g"]);
  // Odczyt i zwykłe wejście na stronę (także z linku na innej stronie) zostają otwarte.
  assert.equal((await app.request("/api/info", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 200);
  assert.equal((await app.request("/", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 200);

  const headers = (values: Record<string, string>) => new Headers(values);
  assert.equal(sameOrigin(headers({})), true);
  assert.equal(sameOrigin(headers({ "sec-fetch-site": "none" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "skryba.example" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example:8443", host: "skryba.example" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "127.0.0.1:3004", "x-forwarded-host": "skryba.example" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example.zly.example", host: "skryba.example" })), false);
  assert.equal(sameOrigin(headers({ origin: "to nie adres", host: "skryba.example" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://Skryba.Example", host: "skryba.example" })), true, "wielkość liter w adresie nie ma znaczenia");
  // Nie każda przeglądarka ocenia połączenie WebSocket tak jak zwykłe żądanie; gdy Sec-Fetch-Site
  // nie mówi „to samo pochodzenie”, rozstrzyga Origin. Bez niego zostaje odmowa.
  assert.equal(sameOrigin(headers({ "sec-fetch-site": "cross-site", origin: "https://skryba.example", host: "skryba.example" })), true);
  assert.equal(sameOrigin(headers({ "sec-fetch-site": "same-site", origin: "https://podglad.example", host: "skryba.example" })), false);
  assert.equal(sameOrigin(headers({ "sec-fetch-site": "cross-site" })), false);
  // Strona bez szyfrowania pod adresem aplikacji otwieranej przez HTTPS to nie aplikacja.
  assert.equal(sameOrigin(headers({ origin: "http://skryba.example", host: "skryba.example", "x-forwarded-proto": "https" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "skryba.example", "x-forwarded-proto": "https" })), true);
  assert.equal(sameOrigin(headers({ origin: "http://127.0.0.1:3004", host: "127.0.0.1:3004" })), true, "praca lokalna bez szyfrowania");
  // Ten sam adres w innej pisowni: port domyślny podany wprost, kropka na końcu nazwy, pełny zapis IPv6.
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "skryba.example:443" })), true);
  assert.equal(sameOrigin(headers({ origin: "http://skryba.example", host: "skryba.example:80" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "127.0.0.1:3004", "x-forwarded-host": "inny.example, skryba.example:443" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "127.0.0.1:3004" }), ["skryba.example:443"]), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example.", host: "skryba.example" })), true);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "Skryba.Example." })), true);
  assert.equal(sameOrigin(headers({ origin: "http://[::1]:3004", host: "[0:0:0:0:0:0:0:1]:3004" })), true);
  // Port domyślny innego protokołu to inny adres, a napis, który nie jest samą nazwą z portem, nie pasuje do niczego.
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "skryba.example:80" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "skryba.example:8443" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://zly.example", host: "skryba.example", "x-forwarded-host": "skryba.example@zly.example" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://zly.example", host: "zly.example/sciezka" })), false);
  assert.equal(sameOrigin(headers({ origin: "https://skryba.example", host: "" })), false);
  assert.equal(sameOrigin(headers({ origin: "chrome-extension://skryba.example", host: "skryba.example" })), false, "strona z innym protokołem nie jest aplikacją");

  // Odmowa zostawia ślad w dzienniku usługi: z nagłówkami, które o niej zdecydowały, i ze wskazówką.
  assert.equal(warned.mock.callCount(), 1, "seria odmów to jeden wiersz, nie zalew");
  const line = String(warned.mock.calls[0]?.arguments[0]);
  assert.match(line, /Odmowa: żądanie POST \/api\/events nie przyszło z adresu aplikacji/);
  assert.match(line, /Sec-Fetch-Site "cross-site"/);
  assert.match(line, /SKRYBA_PUBLIC_HOST/);
  const later = Date.now() + 60_000;
  logForeignRequest("połączenie próbne", headers({ origin: "https://inna.example", host: "skryba.example" }), later);
  logForeignRequest("połączenie próbne", headers({ origin: "https://inna.example", host: "skryba.example" }), later + 1000);
  assert.equal(warned.mock.callCount(), 2, "następny wiersz dopiero po kilku sekundach");
  assert.match(String(warned.mock.calls[1]?.arguments[0]), /Origin "https:\/\/inna\.example".*Host "skryba\.example"/);
  close();
});

test("pośrednik, który podmienia Host: adres aplikacji podaje SKRYBA_PUBLIC_HOST", async (t) => {
  t.mock.method(console, "warn", () => {});
  const plain = setup();
  const told = setup({ publicHosts: ["skryba.example"] });
  const send = (app: ReturnType<typeof setup>["app"], origin: string, id: string) =>
    app.request(
      "http://127.0.0.1:3004/api/events",
      json({ events: [event(id, "shelf.set", { shelf: `Zbiór ${id}`, kind: "collection" })] }, { Origin: origin, Host: "127.0.0.1:3004" }),
    );
  assert.equal((await send(plain.app, "https://skryba.example", "a")).status, 403, "serwer nie zna adresu, pod którym widzi go przeglądarka");
  assert.equal((await send(told.app, "https://skryba.example", "b")).status, 200);
  assert.equal((await send(told.app, "https://podglad.example", "c")).status, 403, "ustawienie nie otwiera drzwi innym stronom");
  assert.deepEqual(Object.keys(told.engine.state.shelves), ["Zbiór b"]);
  assert.deepEqual(Object.keys(plain.engine.state.shelves), []);
  plain.close();
  told.close();
});

test("żądanie ponad limit dostaje odmowę, zanim serwer wczyta je do pamięci", async () => {
  const { app, engine, close } = setup();
  const megabyte = new Uint8Array(1024 * 1024);
  /** Treść wysyłana kawałkami, bez zapowiedzianego rozmiaru; liczy, ile serwer zdążył z niej wziąć. */
  const streamed = (megabytes: number) => {
    const taken = { megabytes: 0 };
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (taken.megabytes >= megabytes) return controller.close();
        taken.megabytes += 1;
        controller.enqueue(megabyte);
      },
    });
    return { body, taken };
  };
  const post = (address: string, type: string, body: string | ReadableStream<Uint8Array>, more: Record<string, string> = {}) =>
    app.request(address, { method: "POST", headers: { "Content-Type": type, ...more }, body, duplex: "half" } as RequestInit);

  // Załącznik: zapowiedziany rozmiar ponad limit odpada od razu, niezapowiedziany — gdy tylko go przekroczy.
  const declared = await post("/api/blobs", "image/png", "x", { "Content-Length": String(MAX_BLOB_BYTES + 1) });
  assert.equal(declared.status, 413);
  assert.deepEqual(await declared.json(), { error: "Plik jest pusty albo za duży." });
  const huge = streamed(200);
  const tooBig = await post("/api/blobs", "audio/mp4", huge.body);
  assert.equal(tooBig.status, 413);
  assert.deepEqual(await tooBig.json(), { error: "Plik jest pusty albo za duży." });
  assert.ok(huge.taken.megabytes <= MAX_BLOB_BYTES / megabyte.length + 2, `serwer przestał czytać po ${huge.taken.megabytes} MB z 200`);
  // W granicach limitu ta sama droga działa.
  const fits = await post("/api/blobs", "audio/mp4", streamed(2).body);
  assert.equal(fits.status, 200);
  assert.equal(((await fits.json()) as { size: number }).size, 2 * megabyte.length);

  // Zdarzenia i narzędzia: 32 MB na żądanie.
  const eventsDeclared = await post("/api/events", "application/json", "{}", { "Content-Length": String(32 * 1024 * 1024 + 1) });
  assert.equal(eventsDeclared.status, 413);
  assert.deepEqual(await eventsDeclared.json(), { error: "Żądanie jest za duże." });
  const flood = streamed(200);
  const eventsStreamed = await post("/api/events", "application/json", flood.body);
  assert.equal(eventsStreamed.status, 413);
  assert.ok(flood.taken.megabytes <= 34, `serwer przestał czytać po ${flood.taken.megabytes} MB z 200`);
  // Zwykła paczka zdarzeń, także wysłana kawałkami, przechodzi.
  const packet = JSON.stringify({ events: [event("ok", "shelf.set", { shelf: "Szkice", kind: "collection" })] });
  const ordinary = await post("/api/events", "application/json", new Blob([packet]).stream());
  assert.equal(ordinary.status, 200);
  assert.deepEqual(Object.keys(engine.state.shelves), ["Szkice"]);
  close();
});

/** Proces potomny, który na pewno już działa: test czeka na jego pierwszy wiersz. */
function started(command: string, args: string[]): Promise<{ child: ChildProcess; line: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
    child.on("error", reject);
    child.stdout?.once("data", (chunk: Buffer) => resolve({ child, line: chunk.toString().trim() }));
  });
}

const gone = (child: ChildProcess) => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", () => resolve())));

test("blokada katalogu danych: obcy proces z tym samym numerem nie udaje serwera", { skip: !fs.existsSync("/proc/self/stat") }, async (t) => {
  const dir = tempDir("http");
  const file = path.join(dir, "server.pid");
  assert.equal(serverIsRunning(dir), false, "bez pliku nikt nie zajmuje katalogu");
  const node = await started(process.execPath, ["-e", "console.log('działa'); setTimeout(() => {}, 60000)"]);
  const other = await started("sh", ["-c", "echo działa; exec sleep 60"]);
  try {
    // Plik starszej wersji (sam numer): żywy proces Node pod tym numerem to pewnie serwer, katalog jest zajęty.
    fs.writeFileSync(file, String(node.child.pid));
    assert.equal(serverIsRunning(dir), true);
    assert.throws(() => claim(dir), /Inny proces Skryby/);
    assert.equal(fs.readFileSync(file, "utf8"), String(node.child.pid), "odmowa nie rusza cudzego pliku");
    // Wyścig: gdy ten proces sprawdzał, pliku jeszcze nie było, a zanim zapisał własny, katalog zajął tamten.
    const read = fs.readFileSync;
    let unseen = true;
    const racing = t.mock.method(fs, "readFileSync", ((target: fs.PathOrFileDescriptor, ...rest: [BufferEncoding]) => {
      if (unseen && target === file) {
        unseen = false;
        throw Object.assign(new Error("ENOENT: nie ma takiego pliku"), { code: "ENOENT" });
      }
      return read(target, ...rest);
    }) as typeof fs.readFileSync);
    assert.throws(() => claim(dir), /Inny proces Skryby/);
    racing.mock.restore();
    assert.equal(unseen, false);
    assert.equal(fs.readFileSync(file, "utf8"), String(node.child.pid), "własny znacznik nie ląduje na cudzym");
    // Ten sam plik, ale numer nosi dziś inny program (po restarcie maszyny): katalog jest wolny.
    for (let i = 0; i < 100 && !fs.readFileSync(`/proc/${other.child.pid}/cmdline`, "utf8").startsWith("sleep"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    fs.writeFileSync(file, String(other.child.pid));
    assert.equal(serverIsRunning(dir), false);
    // Numer żyje, ale proces wystartował w innej chwili niż ten, który zostawił plik: to nie serwer.
    fs.writeFileSync(file, `${node.child.pid} 1`);
    assert.equal(serverIsRunning(dir), false);
    const release = claim(dir);
    const [pid, since] = fs.readFileSync(file, "utf8").split(" ");
    assert.equal(pid, String(process.pid));
    assert.match(since ?? "", /^\d+$/);
    release();
    assert.equal(fs.existsSync(file), false);
    // Martwy numer, własny numer po restarcie w kontenerze i śmieci w pliku nie zajmują katalogu.
    for (const left of ["999999999 5", "999999999", String(process.pid), "to nie numer", ""]) {
      fs.writeFileSync(file, left);
      assert.equal(serverIsRunning(dir), false, JSON.stringify(left));
      claim(dir)();
      assert.equal(fs.existsSync(file), false, JSON.stringify(left));
    }
  } finally {
    node.child.kill();
    other.child.kill();
    await Promise.all([gone(node.child), gone(other.child)]);
    fs.rmSync(dir, { recursive: true });
  }
});

test("blokada katalogu danych: z dwóch procesów, które ruszają naraz, katalog dostaje jeden", { skip: !fs.existsSync("/proc/self/stat") }, async () => {
  const dir = tempDir("http");
  const lock = path.join(import.meta.dirname, "..", "src", "lock.ts");
  // Zwycięzca trzyma katalog, dopóki test nie zamknie mu wejścia: drugi na pewno trafia na zajęty.
  const script = `
    const { claim } = await import(${JSON.stringify(lock)});
    try {
      const release = claim(${JSON.stringify(dir)});
      process.on("exit", release);
      console.log("mam");
      process.stdin.resume();
      process.stdin.on("end", () => process.exit(0));
    } catch (error) {
      console.log(/Inny proces Skryby/.test(String(error)) ? "zajęty" : String(error));
    }`;
  const racers = await Promise.all(Array.from({ length: 4 }, () => started(process.execPath, ["--input-type=module", "-e", script])));
  try {
    assert.deepEqual(racers.map((racer) => racer.line).sort(), ["mam", "zajęty", "zajęty", "zajęty"]);
    const winner = racers.find((racer) => racer.line === "mam");
    assert.equal(fs.readFileSync(path.join(dir, "server.pid"), "utf8").split(" ")[0], String(winner?.child.pid));
    assert.equal(serverIsRunning(dir), true);
  } finally {
    for (const racer of racers) racer.child.stdin?.end();
    await Promise.all(racers.map((racer) => gone(racer.child)));
  }
  assert.equal(fs.existsSync(path.join(dir, "server.pid")), false, "zwycięzca sprząta po sobie");
  fs.rmSync(dir, { recursive: true });
});

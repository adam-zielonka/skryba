import { serve } from "@hono/node-server";
import { AI_PROVIDER_META, aiProviderOf } from "@skryba/core";
import { Ai } from "./ai.ts";
import { createVerifier } from "./auth.ts";
import { CaptureProcessor } from "./captures.ts";
import { loadConfig } from "./config.ts";
import { Engine } from "./engine.ts";
import { createApp } from "./http.ts";
import { attachLive } from "./live.ts";
import { claim } from "./lock.ts";
import { Store } from "./store.ts";

const config = loadConfig();
const release = claim(config.dataDir);
const store = new Store(config.dataDir);
const engine = new Engine(store);
const ai = new Ai(engine, config.ai.model, config.ai.providers, config.ai.authorNote);
const captures = new CaptureProcessor(engine, store, ai, config.whisperCommand);
const verify = createVerifier(config.auth);
const app = createApp({ engine, store, ai, captures, verify, webDir: config.webDir, publicHosts: config.publicHosts });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  const snapshot = engine.snapshot();
  console.log(
    `Skryba słucha na http://${info.address}:${info.port} — ` +
      `${Object.keys(snapshot.library.works).length} utworów, zdarzenie nr ${snapshot.seq}, ` +
      `logowanie: ${config.auth.mode}, AI: ${ai.available ? `${ai.providers.map((provider) => AI_PROVIDER_META[provider].company).join(", ")}, domyślnie ${ai.model}` : "wyłączone"}`,
  );
  const needed = aiProviderOf(ai.model);
  if (ai.available && !ai.providers.includes(needed)) {
    console.warn(`Model domyślny ${ai.model} wymaga klucza ${AI_PROVIDER_META[needed].company}, którego nie ma. Zadania bez wybranego modelu będą kończyć się błędem.`);
  }
});

const sockets = attachLive(server, { engine, store, verify, publicHosts: config.publicHosts });

function shutdown(): void {
  for (const ws of sockets.clients) ws.close(1001);
  // Katalog danych zostaje zajęty do samego końca: dopóki proces żyje, może jeszcze dopisać zdarzenie,
  // a skrypt importu sprawdza właśnie tę blokadę, zanim sam zacznie pisać do bazy.
  server.close(() => {
    store.close();
    release();
    process.exit(0);
  });
  setTimeout(() => {
    release();
    process.exit(0);
  }, 3000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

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
import { Providers } from "./providers.ts";
import { Store } from "./store.ts";

const config = loadConfig();
const release = claim(config.dataDir);
const store = new Store(config.dataDir);
const engine = new Engine(store);
const providers = new Providers({ dataDir: config.dataDir, envKeys: config.ai.providers, commands: config.ai.commands });
// Bez modelu podanego wprost domyślny idzie za połączeniem: kto połączył w aplikacji tylko OpenAI, nie dostaje domyślnie Claude.
const defaultModel = config.ai.modelSet ? config.ai.model : () => AI_PROVIDER_META[providers.connected()[0] ?? "anthropic"].defaultModel;
const ai = new Ai(engine, defaultModel, providers, config.ai.authorNote);
const captures = new CaptureProcessor(engine, store, ai, config.whisperCommand);
const verify = createVerifier(config.auth);
const app = createApp({ engine, store, ai, providers, captures, verify, webDir: config.webDir, publicHosts: config.publicHosts });

// Stan subskrypcji zna dopiero narzędzie, więc serwer pyta je, zanim zacznie słuchać: pierwsze zadanie po starcie
// nie może odbić się od „niepołączone” tylko dlatego, że nikt jeszcze nie zajrzał w Ustawienia.
await providers.warm();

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
  providers.close();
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

import path from "node:path";

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  /** Katalog ze zbudowaną aplikacją WWW; pusty w trybie deweloperskim. */
  webDir: string | null;
  auth:
    | { mode: "cloudflare-access"; issuer: string; audience: string; ownerEmail: string | null }
    | { mode: "off" };
  ai: { apiKeyPresent: boolean; model: string; authorNote: string };
  /** Polecenie przepisujące nagranie; `{file}` zastępuje ścieżka pliku, wynik na stdout. */
  whisperCommand: string | null;
}

/** Kilka zdań o autorze i jego pisaniu, dołączanych do każdej prośby do Claude. */
const DEFAULT_AUTHOR_NOTE =
  "Autor pisze po polsku: prozę, krótkie formy, szkice pomysłów i dziennik. Zdarzają mu się błędy " +
  "ortograficzne i interpunkcyjne i chce je poprawiać.";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const host = env.HOST ?? "127.0.0.1";
  const port = Number(env.PORT ?? 3004);
  const audience = env.CF_ACCESS_AUD;
  let auth: Config["auth"];
  if (audience) {
    const issuer = env.CF_ACCESS_ISSUER;
    if (!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) {
      throw new Error("Ustaw CF_ACCESS_ISSUER, np. https://twoj-zespol.cloudflareaccess.com.");
    }
    auth = {
      mode: "cloudflare-access",
      issuer,
      audience,
      ownerEmail: env.SKRYBA_OWNER_EMAIL ?? null,
    };
  } else if (env.SKRYBA_DEV_NO_AUTH === "1") {
    if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost") {
      throw new Error("SKRYBA_DEV_NO_AUTH=1 działa tylko przy nasłuchu na localhost.");
    }
    auth = { mode: "off" };
  } else {
    throw new Error("Ustaw CF_ACCESS_AUD (produkcja) albo SKRYBA_DEV_NO_AUTH=1 (lokalnie).");
  }
  return {
    host,
    port,
    dataDir: path.resolve(env.SKRYBA_DATA_DIR ?? "data"),
    webDir: env.SKRYBA_WEB_DIR ? path.resolve(env.SKRYBA_WEB_DIR) : null,
    auth,
    ai: {
      apiKeyPresent: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
      model: env.SKRYBA_MODEL ?? "claude-opus-5-6",
      authorNote: env.SKRYBA_AUTHOR_NOTE?.trim() || DEFAULT_AUTHOR_NOTE,
    },
    whisperCommand: env.SKRYBA_WHISPER_CMD?.trim() || null,
  };
}

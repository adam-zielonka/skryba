import path from "node:path";
import { AI_PROVIDER_META, type AiProvider } from "@skryba/core";

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  /** Katalog ze zbudowaną aplikacją WWW; pusty w trybie deweloperskim. */
  webDir: string | null;
  auth:
    | { mode: "cloudflare-access"; issuer: string; audience: string; ownerEmail: string | null }
    | { mode: "off" };
  /**
   * `providers`: firmy, których klucz API jest w zmiennych serwera. `modelSet`: czy model domyślny podano wprost
   * (`SKRYBA_MODEL`); bez tego idzie za tym, z kim serwer jest połączony. `commands`: polecenia narzędzi,
   * przez które działa subskrypcja autora.
   */
  ai: { providers: AiProvider[]; model: string; modelSet: boolean; authorNote: string; commands: Record<AiProvider, string> };
  /** Polecenie przepisujące nagranie; `{file}` zastępuje ścieżka pliku, wynik na stdout. */
  whisperCommand: string | null;
  /**
   * Adresy (host, ewentualnie z portem), pod którymi przeglądarka widzi aplikację. Potrzebne tylko wtedy,
   * gdy pośrednik przed serwerem podmienia nagłówek Host i nie podaje X-Forwarded-Host.
   */
  publicHosts: string[];
}

/** Host z ustawienia SKRYBA_PUBLIC_HOST; przyjmuje też cały adres strony, bo tak najłatwiej go skopiować. */
function publicHost(value: string): string {
  let host = value;
  if (value.includes("://")) {
    try {
      host = new URL(value).host;
    } catch {
      host = "";
    }
  }
  if (!/^(\[[0-9a-f:]+\]|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)(:\d{1,5})?$/i.test(host)) {
    throw new Error(`SKRYBA_PUBLIC_HOST ma być adresem, pod którym otwierasz aplikację, np. skryba.example.org (podano: ${value}).`);
  }
  return host.toLowerCase();
}

/** Kilka zdań o autorze i jego pisaniu, dołączanych do próśb do modelu. */
const DEFAULT_AUTHOR_NOTE =
  "Autor pisze po polsku: prozę, krótkie formy, szkice pomysłów i dziennik. Zdarzają mu się błędy " +
  "ortograficzne i interpunkcyjne i chce je poprawiać.";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const host = env.HOST ?? "127.0.0.1";
  const port = Number(env.PORT ?? 3004);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT ma być liczbą od 1 do 65535.");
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
    // Reszta ustawień Cloudflare Access bez znacznika AUD to prawie na pewno literówka w jego nazwie
    // albo plik środowiska skopiowany ze wzoru. Serwer nie rusza wtedy po cichu bez logowania.
    if (env.CF_ACCESS_ISSUER || env.SKRYBA_OWNER_EMAIL) {
      throw new Error(
        "Ustawiono CF_ACCESS_ISSUER albo SKRYBA_OWNER_EMAIL, ale nie CF_ACCESS_AUD, a SKRYBA_DEV_NO_AUTH=1 wyłącza logowanie. " +
          "Podaj CF_ACCESS_AUD i usuń SKRYBA_DEV_NO_AUTH albo usuń ustawienia Cloudflare Access.",
      );
    }
    auth = { mode: "off" };
  } else {
    throw new Error("Ustaw CF_ACCESS_AUD (produkcja) albo SKRYBA_DEV_NO_AUTH=1 (lokalnie).");
  }
  const providers: AiProvider[] = [];
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) providers.push("anthropic");
  if (env.OPENAI_API_KEY) providers.push("openai");
  return {
    host,
    port,
    dataDir: path.resolve(env.SKRYBA_DATA_DIR ?? "data"),
    webDir: env.SKRYBA_WEB_DIR ? path.resolve(env.SKRYBA_WEB_DIR) : null,
    auth,
    ai: {
      providers,
      // Z oboma kluczami domyślny zostaje Claude: dopisanie klucza OpenAI samo niczego nie przekierowuje.
      model: env.SKRYBA_MODEL?.trim() || AI_PROVIDER_META[providers[0] ?? "anthropic"].defaultModel,
      modelSet: !!env.SKRYBA_MODEL?.trim(),
      authorNote: env.SKRYBA_AUTHOR_NOTE?.trim() || DEFAULT_AUTHOR_NOTE,
      commands: { anthropic: env.SKRYBA_CLAUDE_CMD?.trim() || "claude", openai: env.SKRYBA_CODEX_CMD?.trim() || "codex" },
    },
    whisperCommand: env.SKRYBA_WHISPER_CMD?.trim() || null,
    publicHosts: (env.SKRYBA_PUBLIC_HOST ?? "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(publicHost),
  };
}

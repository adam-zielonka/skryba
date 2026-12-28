import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AI_PROVIDERS, type AiChannel, type AiLimits, type AiLogin, type AiProvider, type AiProviderChange, type AiProviderStatus, type AiSubscriptionStatus } from "@skryba/core";
import { AiError } from "./ai-error.ts";
import { type CodexRpc, codexRpc } from "./codex-rpc.ts";
import { codexLimits } from "./limits.ts";

/**
 * Którędy serwer dociera do modeli: kluczem API albo przez subskrypcję autora, którą niesie oficjalne narzędzie
 * firmy zainstalowane na serwerze (Claude Code, Codex). Klucze wpisane w aplikacji i wybór drogi leżą w pliku
 * `providers.json` w katalogu danych, nigdy w dzienniku zdarzeń: dziennik idzie na każde urządzenie i do kopii
 * biblioteki. Serwer nie oddaje klucza nikomu, pokazuje tylko jego końcówkę.
 *
 * Logowania subskrypcji serwer sam nie przechowuje: narzędzia trzymają je w swoich katalogach (`ai/claude`,
 * `ai/codex` w katalogu danych), osobno od logowań, które ten sam komputer może mieć dla innych programów.
 */

/** Jedna droga do modeli firmy. Klucz bez wartości bierze go ze zmiennych otoczenia, jak dotąd. */
export type Channel = { via: "key"; apiKey?: string } | { via: "subscription" };

/** Skąd `Ai` wie, którędy wysłać prośbę. */
export interface ChannelSource {
  channel(provider: AiProvider): Channel | null;
  /** Narzędzie subskrypcji tej firmy: polecenie i otoczenie, w którym ma działać. */
  tool?(provider: AiProvider): Tool;
  /** Prośba wróciła z „niezalogowany”: stan narzędzia trzeba odczytać od nowa. */
  recheck?(provider: AiProvider): void;
  /** Narzędzie subskrypcji podało przy prośbie stan limitu planu. */
  limits?(provider: AiProvider, limits: AiLimits): void;
  /** Prośba kluczem: firma odpowiedziała (`true`) albo odmówiła, bo konto nie ma środków (`false`). */
  funds?(provider: AiProvider, ok: boolean): void;
}

/** Polecenie narzędzia i zmienne, z którymi serwer je uruchamia. */
export interface Tool {
  command: string;
  env: NodeJS.ProcessEnv;
}

interface Saved {
  apiKey?: string;
  prefer?: AiChannel;
}

export interface ProvidersOptions {
  dataDir: string;
  /** Firmy, których klucz jest w zmiennych serwera. */
  envKeys: readonly AiProvider[];
  /** Polecenia narzędzi subskrypcji (`SKRYBA_CLAUDE_CMD`, `SKRYBA_CODEX_CMD`). */
  commands: Record<AiProvider, string>;
  env?: NodeJS.ProcessEnv;
  /** Konto, na którym działa serwer; bez podania serwer pyta system (`serviceAccount`). */
  account?: ServiceAccount | null;
}

/** Konto serwera: nazwa i to, czy da się na nie zalogować w terminalu. */
export interface ServiceAccount {
  name: string;
  login: boolean;
}

/**
 * Konto usługi nie ma powłoki, więc nikt nie pracuje w terminalu jako ono: polecenie dla autora musi się na nie
 * przełączyć samo. Logowanie narzędzia zrobione z konta administratora zostawiłoby w katalogu danych jego pliki,
 * których serwer nie przeczyta.
 */
export function serviceAccount(): ServiceAccount | null {
  try {
    const info = os.userInfo();
    return { name: info.username, login: !/\/(nologin|false)$/.test(info.shell ?? "") };
  } catch {
    return null;
  }
}

/** Zmienne, które przekierowałyby narzędzie subskrypcji na klucz API albo inny adres: dziecko ich nie dostaje. */
export const KEY_VARIABLES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_API_KEY"];
/** Zmienne serwera Skryby i pośrednika logowania: zostają w serwerze. */
export const OWN_VARIABLES = /^(SKRYBA_|CF_ACCESS_)/;

const MAX_KEY = 400;
/** Klucz API to jeden wiersz znaków drukowalnych; reszta to pomyłka przy wklejaniu. */
const KEY_SHAPE = /^[\x21-\x7e]+$/;

/** Czy napis może być kluczem. Coś, co nim nie jest, nie idzie do dostawcy nawet na próbę. */
export const keyShaped = (key: string): boolean => key.length >= 8 && key.length <= MAX_KEY && KEY_SHAPE.test(key);

/** Stan narzędzia jest pytaniem do osobnego procesu, więc odpowiedź służy przez chwilę kilku pytającym. */
const PROBE_FRESH_MS = 5_000;
/** Autor loguje Claude Code w terminalu, poza aplikacją: serwer zagląda więc do narzędzi także sam, co jakiś czas. */
const PROBE_STALE_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;
/** Limit planu Codex czyta u OpenAI: odpowiedź służy przez minutę, a pytanie nie wstrzymuje Ustawień dłużej niż tyle. */
const LIMITS_FRESH_MS = 60_000;
const LIMITS_TIMEOUT_MS = 8_000;
/** Tyle czeka rozpoczęte logowanie, zanim serwer je porzuci. */
const LOGIN_TIMEOUT_MS = 15 * 60_000;
/** Pod tym adresem Codex czeka na powrót przeglądarki z logowania; innego serwer nie odpyta. */
const CODEX_CALLBACK = "http://127.0.0.1:1455/auth/callback";

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; missing: boolean }> {
  return new Promise((resolve) => {
    execFile(command, args, { env, timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      const failure = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
      if (failure && (failure.code === "ENOENT" || failure.code === "EACCES")) return resolve({ code: null, stdout: "", missing: true });
      resolve({ code: failure ? (typeof failure.code === "number" ? failure.code : 1) : 0, stdout: String(stdout), missing: false });
    });
  });
}

const firstNumber = (text: string): string | undefined => /\d+\.\d+(\.\d+)?/.exec(text)?.[0];

/** Argument polecenia zapisany tak, żeby powłoka wzięła go dosłownie. */
export const quoted = (value: string): string => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);

interface Probe {
  at: number;
  status: Pick<AiSubscriptionStatus, "installed" | "version" | "signedIn" | "account" | "plan">;
}

interface LoginRun {
  state: AiLogin;
  rpc: CodexRpc;
  loginId: string;
  timer: ReturnType<typeof setTimeout>;
}

export class Providers implements ChannelSource {
  private readonly file: string;
  private readonly dirs: Record<AiProvider, string>;
  private readonly options: ProvidersOptions;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private saved: Partial<Record<AiProvider, Saved>> = {};
  private readonly probes = new Map<AiProvider, Probe>();
  private readonly probing = new Map<AiProvider, Promise<Probe>>();
  private login: LoginRun | null = null;
  /** Ostatnie nieudane logowanie: zostaje do następnej próby, żeby autor zobaczył powód. */
  private loginFailure: AiLogin | null = null;
  /**
   * Limit planu, tak jak ostatnio podało go narzędzie. Tylko w pamięci serwera: to stan z chwili, nie ustawienie,
   * a po restarcie Codex poda go na pytanie, Claude Code przy pierwszej prośbie.
   */
  private readonly planLimits = new Map<AiProvider, AiLimits>();
  private limitsAsked = 0;
  private askingLimits: Promise<void> | null = null;
  /** Kiedy firma ostatnio odmówiła kluczowi z braku środków; znika po prośbie, która przeszła, i ze zmianą klucza. */
  private readonly unfunded = new Map<AiProvider, string>();

  constructor(options: ProvidersOptions) {
    this.options = options;
    this.file = path.join(options.dataDir, "providers.json");
    this.dirs = { anthropic: path.join(options.dataDir, "ai", "claude"), openai: path.join(options.dataDir, "ai", "codex") };
    this.baseEnv = { ...(options.env ?? process.env) };
    for (const name of KEY_VARIABLES) delete this.baseEnv[name];
    // Ustawienia samej Skryby (adres właściciela, dane logowania pośrednika) nie są narzędziu do niczego potrzebne.
    for (const name of Object.keys(this.baseEnv)) if (OWN_VARIABLES.test(name)) delete this.baseEnv[name];
    this.saved = this.read();
  }

  private read(): Partial<Record<AiProvider, Saved>> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      // Uszkodzony plik nie może zatrzymać serwera ani po cichu zniknąć: zostaje na dysku do obejrzenia.
      console.error(`Nie udało się wczytać ${this.file}: ${error instanceof Error ? error.message : String(error)}. Połączenia z modelami ustawione w aplikacji są wyłączone do następnego zapisu.`);
      return {};
    }
    const saved: Partial<Record<AiProvider, Saved>> = {};
    if (typeof parsed !== "object" || parsed === null) return saved;
    for (const provider of AI_PROVIDERS) {
      const entry = (parsed as Record<string, unknown>)[provider];
      if (typeof entry !== "object" || entry === null) continue;
      const { apiKey, prefer } = entry as Record<string, unknown>;
      saved[provider] = {
        ...(typeof apiKey === "string" && apiKey.length <= MAX_KEY && KEY_SHAPE.test(apiKey) ? { apiKey } : {}),
        ...(prefer === "key" || prefer === "subscription" ? { prefer } : {}),
      };
    }
    return saved;
  }

  /** Zapis w całości, przez plik obok i zamianę: przerwany zapis nie zostawia połowy klucza. */
  private write(): void {
    const next = `${this.file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(next, `${JSON.stringify(this.saved, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(next, this.file);
  }

  tool(provider: AiProvider): Tool {
    const dir = this.dirs[provider];
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const own: NodeJS.ProcessEnv =
      provider === "anthropic"
        ? // Bez aktualizacji w tle i bez ruchu pobocznego: narzędzie ma tylko wykonać prośbę.
          { CLAUDE_CONFIG_DIR: dir, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }
        : { CODEX_HOME: dir };
    return { command: this.options.commands[provider], env: { ...this.baseEnv, ...own } };
  }

  private keySource(provider: AiProvider): "app" | "env" | null {
    if (this.saved[provider]?.apiKey) return "app";
    return this.options.envKeys.includes(provider) ? "env" : null;
  }

  channel(provider: AiProvider): Channel | null {
    const source = this.keySource(provider);
    const signedIn = this.probes.get(provider)?.status.signedIn === true;
    const key: Channel | null = source === "app" ? { via: "key", apiKey: this.saved[provider]?.apiKey } : source === "env" ? { via: "key" } : null;
    if (key && signedIn) return this.saved[provider]?.prefer === "subscription" ? { via: "subscription" } : key;
    return key ?? (signedIn ? { via: "subscription" } : null);
  }

  /** Firmy, do których serwer ma teraz drogę, w stałej kolejności. */
  connected(): AiProvider[] {
    return AI_PROVIDERS.filter((provider) => this.channel(provider) !== null);
  }

  /** Pyta narzędzie o wersję i logowanie. Wynik służy przez chwilę; `fresh` pyta od nowa. */
  probe(provider: AiProvider, fresh = false): Promise<Probe> {
    const known = this.probes.get(provider);
    if (!fresh && known && Date.now() - known.at < PROBE_FRESH_MS) return Promise.resolve(known);
    const running = this.probing.get(provider);
    if (running) return running;
    const asked = (provider === "anthropic" ? this.probeClaude() : this.probeCodex())
      .catch((): Probe["status"] => ({ installed: false, signedIn: false }))
      .then((status) => {
        const probe = { at: Date.now(), status };
        this.probes.set(provider, probe);
        this.probing.delete(provider);
        return probe;
      });
    this.probing.set(provider, asked);
    return asked;
  }

  recheck(provider: AiProvider): void {
    void this.probe(provider, true);
  }

  limits(provider: AiProvider, limits: AiLimits): void {
    this.planLimits.set(provider, limits);
  }

  funds(provider: AiProvider, ok: boolean): void {
    if (ok) this.unfunded.delete(provider);
    else this.unfunded.set(provider, new Date().toISOString());
  }

  /**
   * Pyta Codex o limit planu ChatGPT. Narzędzie czyta go u OpenAI, więc pytanie pada tylko, gdy autor patrzy na
   * Ustawienia, najwyżej raz na minutę; gdy się nie uda, zostaje to, co serwer wiedział wcześniej.
   */
  private readCodexLimits(): Promise<void> {
    if (Date.now() - this.limitsAsked < LIMITS_FRESH_MS) return Promise.resolve();
    if (this.askingLimits) return this.askingLimits;
    // Nieudane pytanie też liczy się do odstępu: inaczej każde wejście w Ustawienia czekałoby na nie od nowa.
    this.limitsAsked = Date.now();
    const open: { rpc?: CodexRpc; timer?: ReturnType<typeof setTimeout>; over?: boolean } = {};
    const asked = (async () => {
      open.rpc = await codexRpc(this.tool("openai"));
      // Narzędzie wystartowało po czasie: nikt już nie czeka, więc nie zostaje w tle.
      if (open.over) return open.rpc.close();
      const limits = codexLimits(await open.rpc.call("account/rateLimits/read", undefined, LIMITS_TIMEOUT_MS));
      if (limits) this.planLimits.set("openai", limits);
    })();
    const late = new Promise<void>((resolve) => {
      open.timer = setTimeout(resolve, LIMITS_TIMEOUT_MS);
    });
    this.askingLimits = Promise.race([asked, late])
      .catch(() => {})
      .finally(() => {
        clearTimeout(open.timer);
        open.over = true;
        open.rpc?.close();
        this.askingLimits = null;
      });
    return this.askingLimits;
  }

  /** Odświeża w tle stan narzędzi, o który dawno nikt nie pytał; niczego nie wstrzymuje. */
  refresh(): void {
    for (const provider of AI_PROVIDERS) {
      const known = this.probes.get(provider);
      if (!known || Date.now() - known.at > PROBE_STALE_MS) void this.probe(provider, true);
    }
  }

  /** Pierwsze pytanie o narzędzia, przy starcie serwera: bez niego subskrypcja działałaby dopiero po wejściu w Ustawienia. */
  async warm(): Promise<void> {
    await Promise.all(AI_PROVIDERS.map((provider) => this.probe(provider)));
  }

  private async probeClaude(): Promise<Probe["status"]> {
    const tool = this.tool("anthropic");
    const version = await run(tool.command, ["--version"], tool.env);
    if (version.missing || version.code !== 0) return { installed: false, signedIn: false };
    const installed = { installed: true, version: firstNumber(version.stdout) };
    const status = await run(tool.command, ["auth", "status", "--json"], tool.env);
    let told: Record<string, unknown> = {};
    try {
      told = JSON.parse(status.stdout) as Record<string, unknown>;
    } catch {
      return { ...installed, signedIn: false };
    }
    if (told.loggedIn !== true) return { ...installed, signedIn: false };
    return {
      ...installed,
      signedIn: true,
      ...(typeof told.email === "string" ? { account: told.email } : {}),
      ...(typeof told.subscriptionType === "string" ? { plan: told.subscriptionType } : {}),
    };
  }

  private async probeCodex(): Promise<Probe["status"]> {
    const tool = this.tool("openai");
    const version = await run(tool.command, ["--version"], tool.env);
    if (version.missing || version.code !== 0) return { installed: false, signedIn: false };
    const installed = { installed: true, version: firstNumber(version.stdout) };
    let rpc: CodexRpc | null = null;
    try {
      rpc = await codexRpc(tool);
      const told = (await rpc.call("account/read", { refreshToken: false })) as { account?: { type?: string; email?: string | null; planType?: string } | null };
      // Zalogowany kluczem API to nie subskrypcja: tą drogą Skryba chodzi sama, bez narzędzia.
      if (told.account?.type !== "chatgpt") return { ...installed, signedIn: false };
      return {
        ...installed,
        signedIn: true,
        ...(told.account.email ? { account: told.account.email } : {}),
        ...(told.account.planType && told.account.planType !== "unknown" ? { plan: told.account.planType } : {}),
      };
    } catch {
      return { ...installed, signedIn: false };
    } finally {
      rpc?.close();
    }
  }

  private subscription(provider: AiProvider, probe: Probe): AiSubscriptionStatus {
    const tool = this.tool(provider);
    const status: AiSubscriptionStatus = { ...probe.status, canSignIn: provider === "openai" && probe.status.installed };
    if (provider === "anthropic") {
      // Anthropic nie pozwala cudzej aplikacji prowadzić logowania claude.ai: autor loguje się sam, w terminalu
      // serwera, a aplikacja podaje mu gotowe polecenie z katalogiem, w którym serwer będzie tego logowania szukał.
      const account = this.options.account === undefined ? serviceAccount() : this.options.account;
      const setting = `CLAUDE_CONFIG_DIR=${quoted(tool.env.CLAUDE_CONFIG_DIR ?? "")}`;
      // `-H` daje narzędziu katalog domowy konta usługi zamiast katalogu administratora, do którego ono nie ma wstępu.
      const command = account && !account.login ? `sudo -H -u ${quoted(account.name)} env ${setting} ${quoted(tool.command)}` : `${setting} ${quoted(tool.command)}`;
      status.commands = { signIn: `${command} auth login`, signOut: `${command} auth logout`, ...(account && !account.login ? { as: account.name } : {}) };
    } else {
      const login = this.login?.state ?? this.loginFailure;
      if (login) status.login = login;
    }
    // Limit należy do zalogowanego konta: po wylogowaniu nie ma czyjego stanu pokazywać.
    const limits = probe.status.signedIn ? this.planLimits.get(provider) : undefined;
    if (limits) status.limits = limits;
    else if (!probe.status.signedIn) {
      this.planLimits.delete(provider);
      // Następne zalogowanie to może być inne konto: o jego limit serwer zapyta od razu, nie po minucie.
      if (provider === "openai") this.limitsAsked = 0;
    }
    return status;
  }

  async status(fresh = false): Promise<AiProviderStatus[]> {
    const probes = await Promise.all(AI_PROVIDERS.map((provider) => this.probe(provider, fresh)));
    if (probes[AI_PROVIDERS.indexOf("openai")]?.status.signedIn) await this.readCodexLimits();
    return AI_PROVIDERS.map((provider, index) => {
      const source = this.keySource(provider);
      const prefer = this.saved[provider]?.prefer;
      const noFunds = source ? this.unfunded.get(provider) : undefined;
      return {
        provider,
        key: { source, ...(source === "app" ? { hint: (this.saved[provider]?.apiKey ?? "").slice(-4) } : {}), ...(noFunds ? { noFunds } : {}) },
        subscription: this.subscription(provider, probes[index] as Probe),
        channel: this.channel(provider)?.via ?? null,
        ...(prefer ? { prefer } : {}),
      };
    });
  }

  /** Zmienia klucz albo wybór drogi. Klucz `null` usuwa wpisany w aplikacji; klucz ze zmiennych serwera zostaje. */
  change(provider: AiProvider, change: AiProviderChange): void {
    const next: Saved = { ...this.saved[provider] };
    if (change.apiKey !== undefined) {
      if (change.apiKey === null) delete next.apiKey;
      else {
        const key = typeof change.apiKey === "string" ? change.apiKey.trim() : "";
        if (!keyShaped(key)) throw new AiError("To nie wygląda na klucz API: ma być jednym wierszem bez odstępów.", 400);
        next.apiKey = key;
      }
    }
    if (change.prefer !== undefined) {
      if (change.prefer === null) delete next.prefer;
      else if (change.prefer === "key" || change.prefer === "subscription") next.prefer = change.prefer;
      else throw new AiError("Nieznana droga do modeli.", 400);
    }
    // Inny klucz to może być inne konto: odmowa z braku środków dotyczyła poprzedniego.
    if (change.apiKey !== undefined) this.unfunded.delete(provider);
    this.saved = { ...this.saved, [provider]: next };
    this.write();
  }

  private endLogin(failure: string | null): void {
    const run = this.login;
    if (!run) return;
    clearTimeout(run.timer);
    run.rpc.close();
    this.login = null;
    this.loginFailure = failure ? { phase: "failed", message: failure } : null;
  }

  /**
   * Zaczyna logowanie do ChatGPT w narzędziu Codex. `code`: autor wpisuje krótki kod na stronie OpenAI (działa
   * z każdego urządzenia); `browser`: strona logowania wraca pod adres na serwerze, więc autor wkleja adres,
   * na którym jego przeglądarka się zatrzymała (`finishLogin`).
   */
  async startLogin(method: "code" | "browser"): Promise<AiLogin> {
    this.endLogin(null);
    this.loginFailure = null;
    const probe = await this.probe("openai", true);
    if (!probe.status.installed) throw new AiError("Na serwerze nie ma narzędzia Codex, które niesie subskrypcję ChatGPT.", 503);
    let rpc: CodexRpc;
    try {
      rpc = await codexRpc(this.tool("openai"));
    } catch (error) {
      throw new AiError(`Codex nie wystartował: ${error instanceof Error ? error.message : String(error)}`, 503);
    }
    try {
      const started = (await rpc.call("account/login/start", { type: method === "code" ? "chatgptDeviceCode" : "chatgpt" })) as {
        loginId?: string;
        verificationUrl?: string;
        userCode?: string;
        authUrl?: string;
      };
      const url = started.verificationUrl ?? started.authUrl;
      if (!started.loginId || !url || !/^https:\/\//.test(url)) throw new Error("Codex nie podał adresu logowania.");
      const state: AiLogin = { phase: "waiting", method, url, ...(started.userCode ? { code: started.userCode } : {}) };
      const run: LoginRun = { state, rpc, loginId: started.loginId, timer: setTimeout(() => this.endLogin("Logowanie nie zostało dokończone na czas. Zacznij jeszcze raz."), LOGIN_TIMEOUT_MS) };
      run.timer.unref();
      this.login = run;
      rpc.on("account/login/completed", (params) => {
        if (this.login !== run) return;
        const done = params as { success?: boolean; error?: string | null };
        this.endLogin(done.success ? null : (done.error ?? "Logowanie się nie powiodło."));
        void this.probe("openai", true);
      });
      rpc.onExit(() => {
        if (this.login === run) this.endLogin("Codex przerwał logowanie. Zacznij jeszcze raz.");
      });
      return state;
    } catch (error) {
      rpc.close();
      throw new AiError(`Nie udało się zacząć logowania: ${error instanceof Error ? error.message : String(error)}`, 502);
    }
  }

  /** Dokańcza logowanie przez przeglądarkę: oddaje narzędziu adres, na który OpenAI odesłało przeglądarkę autora. */
  async finishLogin(callback: string): Promise<void> {
    if (!this.login || this.login.state.method !== "browser") throw new AiError("Nie ma rozpoczętego logowania. Zacznij jeszcze raz.", 409);
    let url: URL;
    try {
      url = new URL(callback.trim());
    } catch {
      throw new AiError("To nie jest adres strony. Wklej cały adres z paska przeglądarki.", 400);
    }
    // Serwer odpytuje tylko własny, stały adres narzędzia; z wklejonego adresu bierze samo zapytanie.
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "1455" || url.pathname !== "/auth/callback" || !url.searchParams.has("code")) {
      throw new AiError("To nie jest adres, na którym kończy się logowanie: powinien zaczynać się od http://localhost:1455/auth/callback.", 400);
    }
    try {
      await fetch(`${CODEX_CALLBACK}${url.search}`, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new AiError("Codex na serwerze nie przyjął tego adresu. Zacznij logowanie jeszcze raz.", 502);
    }
  }

  async cancelLogin(): Promise<void> {
    const run = this.login;
    this.loginFailure = null;
    if (!run) return;
    try {
      await run.rpc.call("account/login/cancel", { loginId: run.loginId });
    } catch {
      /* proces i tak zaraz zniknie */
    }
    if (this.login === run) this.endLogin(null);
    this.loginFailure = null;
  }

  /** Wylogowuje narzędzie Codex z ChatGPT. Claude Code wylogowuje autor, tak jak go logował. */
  async logout(): Promise<void> {
    await this.cancelLogin();
    let rpc: CodexRpc | null = null;
    try {
      rpc = await codexRpc(this.tool("openai"));
      await rpc.call("account/logout", undefined);
    } catch (error) {
      throw new AiError(`Nie udało się wylogować: ${error instanceof Error ? error.message : String(error)}`, 502);
    } finally {
      rpc?.close();
    }
    await this.probe("openai", true);
  }

  /** Kończy procesy, które serwer zostawił w tle. */
  close(): void {
    this.endLogin(null);
  }
}

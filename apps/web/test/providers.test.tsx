import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AI_PROVIDERS, AI_PROVIDER_META, type AiChannel, type AiLimits, type AiLogin, type AiProvider, type AiProviderChange, type AiProvidersReport, type ServerInfo } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { BackendError } from "../src/backend/types.ts";
import { channelLabel, serverChannel, viaSubscription } from "../src/lib/assistant.ts";
import { type FakeServer, button, choose, click, fakeServer, hasButton, launch, page, shutdown, sync, type, until } from "./harness.tsx";

/**
 * Grupa „Dostawcy” w Ustawieniach → AI i dyktowanie: klucz API wpisany w aplikacji, subskrypcja przez narzędzie
 * na serwerze, logowanie do ChatGPT i modele dopisane przez autora. Serwer jest na niby i pamięta tyle co prawdziwy:
 * skąd ma klucz i czy narzędzie jest zalogowane; samego klucza nie oddaje.
 */

const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

interface Linked {
  key: "app" | "env" | null;
  hint?: string;
  installed: boolean;
  signedIn: boolean;
  prefer?: AiChannel;
  login?: AiLogin;
  limits?: AiLimits;
  noFunds?: string;
}

/** Serwer z połączeniami, które ustawia test; zapamiętuje, o co aplikacja prosiła. */
function serving(start: Partial<Record<AiProvider, Partial<Linked>>> = {}) {
  const server: FakeServer = fakeServer({ claude: true });
  const state: Record<AiProvider, Linked> = {
    anthropic: { key: null, installed: true, signedIn: false, ...start.anthropic },
    openai: { key: null, installed: true, signedIn: false, ...start.openai },
  };
  const asked: { what: string; provider?: AiProvider; body?: unknown }[] = [];
  const channel = (provider: AiProvider): AiChannel | null => {
    const linked = state[provider];
    if (linked.key && linked.signedIn) return linked.prefer === "subscription" ? "subscription" : "key";
    return linked.key ? "key" : linked.signedIn ? "subscription" : null;
  };
  const report = (): AiProvidersReport => ({
    providers: AI_PROVIDERS.map((provider) => {
      const linked = state[provider];
      return {
        provider,
        key: { source: linked.key, ...(linked.hint ? { hint: linked.hint } : {}), ...(linked.noFunds ? { noFunds: linked.noFunds } : {}) },
        subscription: {
          installed: linked.installed,
          ...(linked.installed ? { version: "1.2.3" } : {}),
          signedIn: linked.signedIn,
          ...(linked.signedIn ? { account: "autorka@example.org", plan: "plus" } : {}),
          canSignIn: provider === "openai" && linked.installed,
          ...(provider === "anthropic" ? { commands: { signIn: "sudo -H -u skryba env CLAUDE_CONFIG_DIR=/dane/ai/claude claude auth login", signOut: "sudo -H -u skryba env CLAUDE_CONFIG_DIR=/dane/ai/claude claude auth logout", as: "skryba" } } : {}),
          ...(linked.login ? { login: linked.login } : {}),
          ...(linked.limits ? { limits: linked.limits } : {}),
        },
        channel: channel(provider),
        ...(linked.prefer ? { prefer: linked.prefer } : {}),
      };
    }),
  });
  const connected = () => AI_PROVIDERS.filter((provider) => channel(provider) !== null);
  Object.assign(server.backend, {
    info: async (): Promise<ServerInfo> => ({
      user: "próba",
      ai: {
        available: connected().length > 0,
        model: AI_PROVIDER_META[connected()[0] ?? "anthropic"].defaultModel,
        providers: connected(),
        channels: Object.fromEntries(connected().map((provider) => [provider, channel(provider)])),
      },
      transcription: { available: false, engine: "" },
    }),
    aiProviders: async (fresh?: boolean) => {
      asked.push({ what: fresh ? "fresh" : "read" });
      return report();
    },
    changeAiProvider: async (provider: AiProvider, change: AiProviderChange) => {
      asked.push({ what: "change", provider, body: change });
      if (typeof change.apiKey === "string") {
        if (change.apiKey.startsWith("zly")) throw new BackendError("Anthropic odrzuca ten klucz. Sprawdź, czy jest wklejony w całości i czy nie został wycofany.", 422);
        state[provider].key = "app";
        state[provider].hint = change.apiKey.slice(-4);
      } else if (change.apiKey === null) {
        state[provider].key = null;
        delete state[provider].hint;
      }
      if (change.prefer) state[provider].prefer = change.prefer;
      return report();
    },
    aiLogin: async (provider: AiProvider, step: { method?: "code" | "browser"; callback?: string }) => {
      asked.push({ what: "login", provider, body: step });
      if (step.callback) {
        delete state[provider].login;
        state[provider].signedIn = true;
      } else {
        state[provider].login = step.method === "browser" ? { phase: "waiting", method: "browser", url: "https://auth.openai.com/oauth/authorize?proba=1" } : { phase: "waiting", method: "code", url: "https://auth.openai.com/codex/device", code: "ABCD-1234" };
      }
      return report();
    },
    cancelAiLogin: async (provider: AiProvider) => {
      asked.push({ what: "cancel", provider });
      delete state[provider].login;
      return report();
    },
    aiLogout: async (provider: AiProvider) => {
      asked.push({ what: "logout", provider });
      state[provider].signedIn = false;
      return report();
    },
  });
  return { server, state, asked };
}

const card = (provider: AiProvider) => document.querySelector(`[data-testid="provider-${provider}"]`) as HTMLElement;
const headline = (provider: AiProvider) => card(provider)?.querySelector('[data-testid="provider-headline"]')?.textContent ?? "";
const note = (provider: AiProvider) => card(provider)?.querySelector('[data-testid="provider-note"]')?.textContent ?? "";
const open = async (server: FakeServer) => {
  await launch(server.backend, "#/ustawienia/claude");
  await until(() => card("openai") !== null, "grupa „Dostawcy”");
};

test("serwer bez połączeń: klucz wpisany w aplikacji łączy firmę, a po zapisaniu widać tylko jego końcówkę", async () => {
  const { server, asked } = serving();
  await open(server);
  expect(page()).toContain("Wyłączone: serwer nie jest połączony z żadnym dostawcą modeli.");
  expect(headline("anthropic")).toBe("Niepołączono");
  expect(card("anthropic").dataset.channel).toBe("none");
  // Niepołączona firma czeka rozwinięta: pole klucza jest od razu pod ręką.
  const field = card("anthropic").querySelector('input[aria-label="Klucz API Anthropic"]') as HTMLInputElement;
  expect(field.type).toBe("password");
  expect(button("Zapisz", card("anthropic")).disabled).toBe(true);

  await type(field, "  sk-ant-proba-klucz-1234 ");
  await click(button("Zapisz", card("anthropic")));
  await until(() => headline("anthropic").startsWith("Połączono"), "połączenie");
  expect(headline("anthropic")).toBe("Połączono: klucz API wpisany tutaj (…1234)");
  expect(asked.find((entry) => entry.what === "change")).toEqual({ what: "change", provider: "anthropic", body: { apiKey: "sk-ant-proba-klucz-1234" } });
  expect(note("anthropic")).toBe("Klucz zapisany.");
  expect(field.value).toBe("");
  expect(document.body.innerHTML).not.toContain("sk-ant-proba");
  // Reszta aplikacji dowiaduje się od razu: narzędzia przestają mówić, że serwer nie jest połączony.
  await until(() => sync.getState().info?.ai.available === true, "nowe informacje o serwerze");
  expect(sync.getState().info?.ai.providers).toEqual(["anthropic"]);
  expect(page()).toContain("Model Claude Opus 5.6.");
  expect(page()).toContain("Modele GPT pojawią się, gdy połączysz OpenAI w grupie „Dostawcy”.");

  await click(button("Usuń", card("anthropic")));
  await until(() => headline("anthropic") === "Niepołączono", "rozłączenie");
  expect(asked.at(-1)).toEqual({ what: "change", provider: "anthropic", body: { apiKey: null } });
});

test("klucz odrzucony przez dostawcę zostaje w polu, a wiersz mówi dlaczego", async () => {
  const { server } = serving({ anthropic: { key: "env" } });
  await open(server);
  expect(headline("anthropic")).toBe("Połączono: klucz API ze zmiennych serwera");
  // Połączona firma jest zwinięta; „Ustaw” pokazuje jej szczegóły.
  expect(card("anthropic").querySelector("input")).toBeNull();
  await click(button("Ustaw", card("anthropic")));
  expect(card("anthropic").textContent).toContain("Serwer ma klucz w swojej zmiennej ANTHROPIC_API_KEY.");
  const field = card("anthropic").querySelector('input[aria-label="Klucz API Anthropic"]') as HTMLInputElement;
  await type(field, "zly-klucz-0000");
  await click(button("Zapisz", card("anthropic")));
  await until(() => note("anthropic").includes("odrzuca ten klucz"), "odmowa");
  expect(field.value).toBe("zly-klucz-0000");
  expect(headline("anthropic")).toBe("Połączono: klucz API ze zmiennych serwera");
});

test("logowanie do ChatGPT: kod do wpisania, a po zalogowaniu wybór między kluczem i subskrypcją", async () => {
  const { server, state, asked } = serving({ openai: { key: "app", hint: "k3Yd" } });
  await open(server);
  await click(button("Ustaw", card("openai")));
  await click(button("Zaloguj", card("openai")));
  await until(() => card("openai").querySelector('[data-testid="provider-login"]') !== null, "kroki logowania");
  expect(asked.at(-1)).toEqual({ what: "login", provider: "openai", body: { method: "code" } });
  expect(card("openai").querySelector('[data-testid="provider-code"]')?.textContent).toBe("ABCD-1234");
  const link = card("openai").querySelector('[data-testid="provider-login"] a[target=_blank]') as HTMLAnchorElement;
  expect(link.href).toBe("https://auth.openai.com/codex/device");
  expect(link.rel).toBe("noreferrer");
  // Kod stoi przed odnośnikiem: strona logowania w aplikacji na telefonie zasłania Skrybę, więc kod trzeba mieć wcześniej.
  const code = card("openai").querySelector('[data-testid="provider-code"]') as HTMLElement;
  expect(code.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(link.textContent).toContain("Skopiuj kod i otwórz stronę");
  // Naciśnięcie odnośnika samo wkłada kod do schowka i zostaje zwykłym przejściem na stronę.
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
  let went = false;
  link.addEventListener("click", (event) => {
    went = !event.defaultPrevented;
    event.preventDefault();
  });
  await click(link);
  expect(copied).toEqual(["ABCD-1234"]);
  expect(went).toBe(true);

  // Drugi sposób: adres, na którym zatrzymała się przeglądarka.
  await click(button("Inny sposób: przez adres strony", card("openai")));
  await until(() => (card("openai").querySelector('[data-testid="provider-login"]') as HTMLElement | null)?.dataset.method === "browser", "drugi sposób");
  expect(card("openai").textContent).toContain("http://localhost:1455/");
  expect(card("openai").querySelector('[data-testid="provider-login"] a[target=_blank]')?.textContent).toContain("Otwórz stronę logowania");
  await click(button("Inny sposób: kodem", card("openai")));
  await until(() => card("openai").querySelector('[data-testid="provider-code"]') !== null, "kod");

  // Autor kończy logowanie na stronie OpenAI: aplikacja sama o to dopytuje.
  const before = asked.length;
  delete state.openai.login;
  state.openai.signedIn = true;
  await until(() => card("openai").querySelector('[data-testid="provider-login"]') === null, "koniec logowania", 9000);
  expect(asked.slice(before).every((entry) => entry.what === "read")).toBe(true);
  expect(card("openai").textContent).toContain("Zalogowano: autorka@example.org, plan plus.");
  // Klucz ma pierwszeństwo, dopóki autor nie wybierze subskrypcji.
  expect(headline("openai")).toBe("Połączono: klucz API wpisany tutaj (…k3Yd)");
  expect(card("openai").textContent).toContain("Zadania idą przez");

  await click(card("openai").querySelector('[aria-label="Droga zadań do OpenAI"] button[aria-checked="false"], [aria-label="Droga zadań do OpenAI"] button[data-state="off"]') as HTMLElement);
  await until(() => headline("openai").includes("subskrypcja ChatGPT"), "subskrypcja");
  expect(headline("openai")).toBe("Połączono: subskrypcja ChatGPT (Codex) · autorka@example.org · plan plus");
  expect(asked.at(-1)).toEqual({ what: "change", provider: "openai", body: { prefer: "subscription" } });
  await until(() => sync.getState().info?.ai.channels?.openai === "subscription", "informacje o serwerze");
  const info = sync.getState().info as ServerInfo;
  expect(serverChannel(info, "openai")).toBe("subscription");
  expect(serverChannel(info, "anthropic")).toBeNull();
  expect(viaSubscription("proofread")).toBe(true);

  await click(button("Wyloguj", card("openai")));
  await until(() => hasButton("Zaloguj", card("openai")), "wylogowanie");
  expect(headline("openai")).toBe("Połączono: klucz API wpisany tutaj (…k3Yd)");
});

test("subskrypcja Claude: aplikacja nie prowadzi logowania, podaje polecenie dla terminala serwera", async () => {
  const { server, state, asked } = serving();
  await open(server);
  expect(hasButton("Zaloguj", card("anthropic"))).toBe(false);
  expect(card("anthropic").textContent).toContain("Anthropic nie pozwala innym aplikacjom prowadzić logowania do claude.ai");
  expect(card("anthropic").querySelector('[data-testid="provider-command"]')?.textContent).toBe("sudo -H -u skryba env CLAUDE_CONFIG_DIR=/dane/ai/claude claude auth login");
  // Polecenie samo przełącza się na konto usługi, a aplikacja mówi dlaczego.
  expect(card("anthropic").textContent).toContain("Uruchamia ono narzędzie jako „skryba”, czyli konto, na którym działa Skryba");

  state.anthropic.signedIn = true;
  await click(button("Sprawdź ponownie"));
  await until(() => headline("anthropic").startsWith("Połączono"), "zalogowane narzędzie");
  expect(asked.some((entry) => entry.what === "fresh")).toBe(true);
  expect(headline("anthropic")).toBe("Połączono: subskrypcja Claude (Claude Code) · autorka@example.org · plan plus");
  expect(card("anthropic").querySelector('[data-testid="provider-command"]')?.textContent).toBe("sudo -H -u skryba env CLAUDE_CONFIG_DIR=/dane/ai/claude claude auth logout");
  expect(hasButton("Wyloguj", card("anthropic"))).toBe(false);
});

test("limit planu przy subskrypcji i konto API bez środków: widać je w nagłówku karty i po rozwinięciu", async () => {
  const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const { server, state } = serving({
    openai: { signedIn: true, limits: { at: soon(-2), windows: [{ minutes: 300, used: 37, resetsAt: soon(140) }, { minutes: 10080, used: 81, resetsAt: soon(4 * 24 * 60) }] } },
    anthropic: { key: "env", signedIn: true, noFunds: soon(-30) },
  });
  await open(server);
  const caution = (provider: AiProvider) => card(provider).querySelector('[data-testid="provider-caution"]')?.textContent ?? "";
  // Bez rozwijania karty: to, co dotyczy drogi, którą idą teraz zadania.
  expect(caution("openai")).toBe("Limit planu: 5 godzin 37%, tydzień 81%");
  expect(caution("anthropic")).toBe("Konto API bez środków albo po limicie wydatków");

  await click(button("Ustaw", card("openai")));
  const rows = () => [...card("openai").querySelectorAll('[data-testid="provider-limits"] li')].map((row) => row.textContent ?? "");
  expect(rows()).toHaveLength(2);
  expect(rows()[0]).toMatch(/^5 godzinzużyte 37% · odnowi się (dziś|jutro) o \d{1,2}:\d{2}$/);
  expect(rows()[1]).toMatch(/^tydzieńzużyte 81% · odnowi się .+ o \d{1,2}:\d{2}$/);
  expect([...card("openai").querySelectorAll('[role="progressbar"]')].map((bar) => bar.getAttribute("aria-label"))).toEqual(["5 godzin: zużyte 37%", "tydzień: zużyte 81%"]);
  expect(card("openai").textContent).toContain("prosto od OpenAI.");
  // Bez klucza nie ma konta API, więc nie ma też zdania o jego saldzie.
  expect(card("openai").querySelector('[data-testid="provider-funds"]')).toBeNull();

  await click(button("Ustaw", card("anthropic")));
  const funds = card("anthropic").querySelector('[data-testid="provider-funds"]') as HTMLElement;
  expect(funds.textContent).toMatch(/^Ostatnia prośba wysłana tym kluczem wróciła z odmową \(.+ o \d{1,2}:\d{2}\): na koncie skończyły się środki albo osiągnęło ono limit wydatków\. Salda konta Anthropic nie podaje kluczowi API/);
  const billing = funds.querySelector("a") as HTMLAnchorElement;
  expect([billing.href, billing.target, billing.rel]).toEqual(["https://platform.claude.com/spending/billing", "_blank", "noreferrer"]);
  // Claude Code nie odpowiada na pytanie o limit: przed pierwszą prośbą aplikacja mówi, skąd się weźmie.
  expect(card("anthropic").querySelector('[data-testid="provider-limits"]')).toBeNull();
  expect(card("anthropic").textContent).toContain("Claude Code podaje limit tylko razem z odpowiedzią na prośbę");

  // Wyczerpany limit i okno, które tymczasem się odnowiło: stan z ostatniej prośby nie udaje bieżącego.
  state.anthropic.prefer = "subscription";
  state.anthropic.limits = { at: soon(-400), reached: true, windows: [{ minutes: 300, used: 100, resetsAt: soon(-90) }, { minutes: 10080, used: 64, resetsAt: soon(2 * 24 * 60) }] };
  delete state.anthropic.noFunds;
  await click(button("Sprawdź ponownie"));
  await until(() => caution("anthropic") === "Limit planu: tydzień 64%", "limit po odnowieniu okna");
  const claude = [...card("anthropic").querySelectorAll('[data-testid="provider-limits"] li')].map((row) => row.textContent ?? "");
  expect(claude[0]).toMatch(/^5 godzinbyło 100% · odnowiło się .+ o \d{1,2}:\d{2}$/);
  expect(card("anthropic").textContent).not.toContain("Limit jest wyczerpany");
  expect(card("anthropic").textContent).toContain("z ostatniej prośby wysłanej tą drogą");

  state.anthropic.limits = { at: soon(-1), reached: true, windows: [{ minutes: 300, used: 100, resetsAt: soon(45) }] };
  await click(button("Sprawdź ponownie"));
  await until(() => caution("anthropic") === "Limit planu: limit planu wyczerpany", "wyczerpany limit");
  expect(card("anthropic").textContent).toContain("Limit jest wyczerpany: zadania tą drogą nie przejdą, dopóki okno się nie odnowi.");
});

test("serwer bez narzędzia subskrypcji mówi, czego brakuje, a starszy serwer, że połączeń w aplikacji nie zna", async () => {
  const { server } = serving({ openai: { installed: false } });
  await open(server);
  expect(card("openai").textContent).toContain("Na serwerze nie ma narzędzia Codex (polecenie „codex”)");
  expect(card("openai").textContent).toContain("SKRYBA_CODEX_CMD");
  expect(hasButton("Zaloguj", card("openai"))).toBe(false);
  await shutdown();

  const old = fakeServer({ claude: true });
  Object.assign(old.backend, { aiProviders: async () => Promise.reject(new BackendError("Nie ma takiego adresu.", 404)) });
  await launch(old.backend, "#/ustawienia/claude");
  await until(() => page().includes("Serwer w tej wersji nie pozwala ustawiać połączeń w aplikacji"), "wiadomość o starszym serwerze");
  expect(document.querySelector('[data-testid^="provider-"]')).toBeNull();
});

test("własny model: dopisany trafia na listę wyboru, a usunięty zwalnia zadanie do modelu domyślnego", async () => {
  const { server } = serving({ anthropic: { key: "env" }, openai: { key: "env" } });
  await open(server);
  const field = () => document.querySelector('input[aria-label="Nazwa modelu do dopisania"]') as HTMLInputElement;
  await type(field(), "dwa wyrazy");
  await click(button("Dodaj"));
  expect(page()).toContain("bez odstępów, tak jak podaje ją dostawca");
  expect(sync.getState().library.prefs.ai).toBeUndefined();
  await type(field(), "claude-opus-5-6");
  await click(button("Dodaj"));
  expect(page()).toContain("Ten model jest już na liście Skryby.");

  await type(field(), " gpt-7-nova ");
  await click(button("Dodaj"));
  await until(() => sync.getState().library.prefs.ai?.custom?.length === 1, "zapis listy");
  expect(sync.getState().library.prefs.ai).toEqual({ custom: [{ id: "gpt-7-nova" }] });
  expect(field().value).toBe("");

  await choose(document.querySelector('[aria-label="Model: Wszystkie zadania"]'), "gpt-7-nova");
  await until(() => sync.getState().library.prefs.ai?.all?.model === "gpt-7-nova", "wybór modelu");
  expect(page()).toContain("Model gpt-7-nova.");

  await click(button("Usuń model gpt-7-nova"));
  await until(() => sync.getState().library.prefs.ai === undefined, "zdjęcie modelu");
  expect(page()).toContain("Model Claude Opus 5.6.");
});

test("wersja pokazowa: stan połączeń jest zmyślony, a logowanie do ChatGPT udaje się samo", async () => {
  vi.useFakeTimers();
  try {
    const demo = createDemoBackend();
    const read = async () => {
      const asked = demo.aiProviders();
      await vi.advanceTimersByTimeAsync(1000);
      return asked;
    };
    const first = await read();
    expect(first.providers.map((status) => [status.provider, status.key.source, status.channel, status.subscription.canSignIn])).toEqual([
      ["anthropic", "env", "key", false],
      ["openai", "app", "key", true],
    ]);
    const started = demo.aiLogin("openai", { method: "code" });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await started).providers[1]?.subscription.login?.phase).toBe("waiting");
    await vi.advanceTimersByTimeAsync(7000);
    const after = await read();
    expect(after.providers[1]?.subscription).toMatchObject({ signedIn: true, account: "autorka@example.org" });
    expect(after.providers[1]?.subscription.login).toBeUndefined();
    // Zalogowana subskrypcja ma na niby limit planu, z oknami, które jeszcze się nie odnowiły.
    expect(after.providers[1]?.subscription.limits?.windows.map((window) => [window.minutes, window.used])).toEqual([
      [300, 37],
      [10080, 81],
    ]);
    expect(after.providers[0]?.subscription.limits).toBeUndefined();
    const saved = demo.changeAiProvider("openai", { apiKey: "sk-nowy-klucz-pokazowy-9z9z" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.stringify(await saved)).not.toContain("sk-nowy-klucz");
    expect((await saved).providers[1]?.key).toEqual({ source: "app", hint: "9z9z" });
  } finally {
    vi.useRealTimers();
  }
});

test("nazwa drogi: klucz albo subskrypcja z narzędziem, które ją niesie", () => {
  expect(channelLabel("anthropic", "key")).toBe("klucz API");
  expect(channelLabel("anthropic", "subscription")).toBe("subskrypcja Claude (Claude Code)");
  expect(channelLabel("openai", "subscription")).toBe("subskrypcja ChatGPT (Codex)");
});

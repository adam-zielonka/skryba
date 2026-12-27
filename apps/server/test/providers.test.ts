import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { type AiProviderStatus, type AiProvidersReport, type AnyDraftEvent, type ServerInfo, type Work, aiCost } from "@skryba/core";
import { Ai, AiError } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { Providers } from "../src/providers.ts";
import { Store } from "../src/store.ts";
import { UNFUNDED, fakeClaude } from "./claude.ts";
import { tempDir } from "./tmp.ts";
import { type FakeTools, fakeTools } from "./tools.ts";

const work = { id: "w1", title: "Latarnia", text: "Mgła zeszła nad ranem.", tags: [] } as unknown as Work;
const PROOF = { suggestions: [], summary: "Bez uwag." };
const failsWith = (status: number, message: RegExp) => (error: unknown) => error instanceof AiError && error.status === status && message.test(error.message);

interface Trial {
  ai: Ai;
  engine: Engine;
  providers: Providers;
  tools: FakeTools;
  dataDir: string;
  app: ReturnType<typeof createApp>;
}

/** Pusta biblioteka, narzędzia subskrypcji na niby i serwer, który zna połączenia ustawiane w aplikacji. */
async function trial(run: (trial: Trial) => Promise<void>, options: { envKeys?: ("anthropic" | "openai")[]; model?: string } = {}): Promise<void> {
  const dir = tempDir("polaczenia");
  const dataDir = path.join(dir, "dane");
  const store = new Store(dataDir);
  const engine = new Engine(store);
  const tools = fakeTools(dir, dataDir);
  // Konto, na którym działa serwer, jest tu stałe: bez tego polecenia logowania zależałyby od tego, kto puszcza testy.
  const providers = new Providers({ dataDir, envKeys: options.envKeys ?? [], commands: tools.commands, account: { name: "autorka", login: true } });
  const ai = new Ai(engine, options.model ?? "claude-opus-5-6", providers, "Autor pisze prozę.");
  const app = createApp({
    engine,
    store,
    ai,
    providers,
    captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor,
    verify: async () => "autor",
    webDir: null,
  });
  try {
    await run({ ai, engine, providers, tools, dataDir, app });
  } finally {
    providers.close();
    store.close();
  }
}

const put = (body: unknown) => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const post = (body: unknown = {}) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const of = (report: AiProvidersReport, provider: string): AiProviderStatus => report.providers.find((status) => status.provider === provider) as AiProviderStatus;
const used = (engine: Engine) => Object.values(engine.state.usage)[0];

async function until(done: () => Promise<boolean>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`nie doczekano: ${what}`);
}

test("klucz wpisany w aplikacji: plik tylko dla serwera, w odpowiedziach sama końcówka, a zadania idą tym kluczem", async () => {
  const api = await fakeClaude(PROOF);
  process.env.ANTHROPIC_BASE_URL = api.url;
  try {
    await trial(async ({ ai, app, dataDir, engine }) => {
      assert.equal(ai.available, false);
      await assert.rejects(ai.proofread(work, work.text), failsWith(503, /nie jest połączony z żadnym dostawcą/));

      const saved = await app.request("/api/ai/providers/anthropic", put({ apiKey: "  sk-ant-proba-klucz-1234  " }));
      assert.equal(saved.status, 200);
      const body = await saved.text();
      assert.ok(!body.includes("sk-ant-proba"), "odpowiedź nie niesie klucza");
      const status = of(JSON.parse(body) as AiProvidersReport, "anthropic");
      assert.deepEqual(status.key, { source: "app", hint: "1234" });
      assert.equal(status.channel, "key");

      const file = path.join(dataDir, "providers.json");
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.equal((JSON.parse(fs.readFileSync(file, "utf8")) as { anthropic: { apiKey: string } }).anthropic.apiKey, "sk-ant-proba-klucz-1234");
      assert.ok(!JSON.stringify(engine.snapshot()).includes("sk-ant-proba"), "klucz nie trafia do biblioteki");

      const info = (await (await app.request("/api/info")).json()) as ServerInfo;
      assert.deepEqual(info.ai.providers, ["anthropic"]);
      assert.deepEqual(info.ai.channels, { anthropic: "key" });
      assert.ok(!(await (await app.request("/api/ai/providers")).text()).includes("sk-ant-proba"));

      assert.deepEqual(await ai.proofread(work, work.text), PROOF);
      assert.deepEqual(api.keys, ["sk-ant-proba-klucz-1234"]);
      assert.ok((used(engine)?.costUsd ?? 0) > 0, "zadanie kluczem ma koszt");

      // Nowy serwer na tym samym katalogu czyta klucz z pliku.
      const again = new Providers({ dataDir, envKeys: [], commands: { anthropic: "brak-claude", openai: "brak-codex" } });
      assert.deepEqual(again.channel("anthropic"), { via: "key", apiKey: "sk-ant-proba-klucz-1234" });

      const removed = of((await (await app.request("/api/ai/providers/anthropic", put({ apiKey: null }))).json()) as AiProvidersReport, "anthropic");
      assert.deepEqual(removed.key, { source: null });
      assert.equal(removed.channel, null);
    });
  } finally {
    api.close();
    delete process.env.ANTHROPIC_BASE_URL;
  }
});

test("klucz odrzucony przez dostawcę nie jest zapisywany, a klucz o złym kształcie nie wychodzi z serwera", async () => {
  const api = await fakeClaude(PROOF);
  process.env.ANTHROPIC_BASE_URL = api.url;
  try {
    await trial(async ({ app, dataDir }) => {
      const refused = await app.request("/api/ai/providers/anthropic", put({ apiKey: "zly-klucz-0000" }));
      assert.equal(refused.status, 422);
      assert.match(((await refused.json()) as { error: string }).error, /Anthropic odrzuca ten klucz/);
      for (const apiKey of ["krótki", "dwa wyrazy w kluczu", "wiersz\ndrugi-wiersz", 7]) {
        assert.equal((await app.request("/api/ai/providers/anthropic", put({ apiKey }))).status, 400, String(apiKey));
      }
      // Dostawca widział tylko ten jeden klucz, który wyglądał na klucz.
      assert.deepEqual(api.checked, ["zly-klucz-0000"]);
      assert.equal(fs.existsSync(path.join(dataDir, "providers.json")), false);
      assert.equal((await app.request("/api/ai/providers/mistral", put({ apiKey: "sk-cokolwiek-1234" }))).status, 404);
    });
  } finally {
    api.close();
    delete process.env.ANTHROPIC_BASE_URL;
  }
});

test("klucz z aplikacji wygrywa z kluczem ze zmiennych serwera, a po jego usunięciu wraca tamten", async () => {
  const api = await fakeClaude(PROOF);
  process.env.ANTHROPIC_BASE_URL = api.url;
  process.env.ANTHROPIC_API_KEY = "klucz-ze-zmiennej";
  try {
    await trial(
      async ({ ai, app }) => {
        assert.deepEqual(of((await (await app.request("/api/ai/providers")).json()) as AiProvidersReport, "anthropic").key, { source: "env" });
        await ai.proofread(work, work.text);
        await app.request("/api/ai/providers/anthropic", put({ apiKey: "sk-ant-z-aplikacji-9999" }));
        await ai.proofread(work, work.text);
        await app.request("/api/ai/providers/anthropic", put({ apiKey: null }));
        await ai.proofread(work, work.text);
        assert.deepEqual(api.keys, ["klucz-ze-zmiennej", "sk-ant-z-aplikacji-9999", "klucz-ze-zmiennej"]);
      },
      { envKeys: ["anthropic"] },
    );
  } finally {
    api.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("subskrypcja Claude: prośba idzie przez narzędzie bez narzędzi i bez klucza, zużycie jest zapisane bez kosztu", async () => {
  process.env.ANTHROPIC_API_KEY = "klucz-ktorego-narzedzie-nie-moze-zobaczyc";
  try {
    await trial(async ({ ai, app, engine, providers, tools }) => {
      const before = of((await (await app.request("/api/ai/providers")).json()) as AiProvidersReport, "anthropic");
      assert.deepEqual({ installed: before.subscription.installed, version: before.subscription.version, signedIn: before.subscription.signedIn }, { installed: true, version: "2.1.352", signedIn: false });
      // Logowania claude.ai aplikacja nie prowadzi: podaje polecenie dla terminala serwera, z katalogiem, w którym serwer go szuka.
      assert.equal(before.subscription.canSignIn, false);
      assert.ok(before.subscription.commands?.signIn.startsWith(`CLAUDE_CONFIG_DIR=${tools.home("anthropic")} `));
      assert.ok(before.subscription.commands?.signIn.endsWith(" auth login"));
      assert.equal((await app.request("/api/ai/providers/anthropic/login", post())).status, 400);
      assert.equal(ai.available, false);

      tools.set("anthropic", { loggedIn: true, answer: PROOF });
      const after = of((await (await app.request("/api/ai/providers?fresh=1")).json()) as AiProvidersReport, "anthropic");
      assert.deepEqual({ signedIn: after.subscription.signedIn, account: after.subscription.account, plan: after.subscription.plan, channel: after.channel }, { signedIn: true, account: "autorka@example.org", plan: "max", channel: "subscription" });
      assert.deepEqual(providers.connected(), ["anthropic"]);

      assert.deepEqual(await ai.proofread(work, work.text), PROOF);
      const call = tools.calls("anthropic")[0];
      assert.ok(call);
      const flag = (name: string) => call.args[call.args.indexOf(name) + 1];
      assert.equal(flag("--tools"), "");
      for (const name of ["-p", "--safe-mode", "--no-session-persistence"]) assert.ok(call.args.includes(name), name);
      assert.equal(flag("--model"), "claude-opus-5-6");
      assert.equal(flag("--effort"), "medium");
      assert.equal(call.maxTokens, "16000");
      assert.equal(call.key, null, "klucz API ze zmiennych serwera nie idzie do narzędzia");
      assert.match(call.system, /Jesteś korektorem/);
      assert.match(call.system, /%% … %%/);
      assert.match(JSON.stringify(call.message), /Mgła zeszła nad ranem\./);
      assert.equal(JSON.parse(flag("--json-schema")).type, "object");
      assert.ok(!fs.existsSync(call.cwd), "katalog prośby znika po odpowiedzi");

      const spent = used(engine);
      assert.deepEqual({ calls: spent?.calls, costUsd: spent?.costUsd, inputTokens: spent?.inputTokens, outputTokens: spent?.outputTokens }, { calls: 1, costUsd: 0, inputTokens: 1540, outputTokens: 500 });
      // Obok zerowego kosztu stoi to, ile ta prośba kosztowałaby kluczem: według tego samego cennika co prośby kluczem.
      const logged = Object.values(Object.values(engine.state.aiLog)[0] ?? {})[0];
      const worth = aiCost("claude-opus-5-6", { input: 1200, output: 500, cacheRead: 300, cacheWrite: 40 });
      assert.ok(worth > 0);
      assert.deepEqual({ costUsd: logged?.costUsd, worthUsd: logged?.worthUsd }, { costUsd: 0, worthUsd: worth });
    });
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("subskrypcja Claude: odmowa, wyczerpany limit i wygasłe logowanie mają własne zdania i statusy", async () => {
  await trial(async ({ ai, providers, tools }) => {
    tools.set("anthropic", { loggedIn: true });
    await providers.warm();
    tools.set("anthropic", { result: { stop_reason: "refusal", structured_output: null, result: "" } });
    await assert.rejects(ai.proofread(work, work.text), failsWith(422, /odmówił/));
    tools.set("anthropic", { result: { is_error: true, api_error_status: 429, structured_output: null, result: "You've hit your usage limit · resets 3pm" } });
    await assert.rejects(ai.proofread(work, work.text), failsWith(429, /Limit subskrypcji Claude.*resets 3pm/));
    tools.set("anthropic", { result: { is_error: true, structured_output: null, result: "Not logged in · Please run /login" } });
    await assert.rejects(ai.proofread(work, work.text), failsWith(503, /nie jest zalogowany/));
    tools.set("anthropic", { result: {}, silent: "Not logged in" });
    await assert.rejects(ai.proofread(work, work.text), failsWith(503, /nie jest zalogowany/));
  });
});

test("subskrypcja ChatGPT: polecenia w treści prośby, zdjęcia jako pliki, rozmowa w jednej wiadomości", async () => {
  process.env.OPENAI_API_KEY = "klucz-ktorego-narzedzie-nie-moze-zobaczyc";
  try {
    await trial(
      async ({ ai, engine, providers, tools }) => {
        tools.set("openai", { loggedIn: true, answer: { answer: "Latarnik." } });
        await providers.warm();
        assert.deepEqual(providers.connected(), ["openai"]);
        const result = await ai.ask(work, work.text, "A zimą?", [{ question: "Kto gasi światło?", answer: "Latarnik gasi." }]);
        assert.equal(result.answer, "Latarnik.");
        const call = tools.calls("openai")[0];
        assert.ok(call);
        const flag = (name: string) => call.args[call.args.indexOf(name) + 1];
        assert.equal(call.args[0], "exec");
        for (const name of ["--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--no-subagents"]) assert.ok(call.args.includes(name), name);
        assert.equal(flag("--sandbox"), "read-only");
        assert.equal(flag("--web-search"), "disabled");
        assert.equal(flag("--model"), "gpt-6.2-sol");
        assert.equal(call.key, null);
        assert.match(call.prompt, /<polecenia>[\s\S]*Nie uruchamiaj poleceń[\s\S]*<\/polecenia>/);
        assert.match(call.prompt, /Mgła zeszła nad ranem\./);
        // Kolejność rozmowy: pierwsze pytanie, dawna odpowiedź, pytanie na teraz.
        const order = ["Kto gasi światło?", "[Twoja wcześniejsza odpowiedź w tej rozmowie]", "Latarnik gasi.", "[Pytanie, na które masz teraz odpowiedzieć]", "A zimą?"].map((piece) => call.prompt.indexOf(piece));
        assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > (order[index - 1] ?? 0))), JSON.stringify(order));
        assert.equal(call.schema.additionalProperties, false);
        // 9000 tokenów wejścia, z czego 2000 z pamięci podręcznej narzędzia; bez kosztu.
        const spent = used(engine);
        assert.deepEqual({ calls: spent?.calls, costUsd: spent?.costUsd, inputTokens: spent?.inputTokens, outputTokens: spent?.outputTokens }, { calls: 1, costUsd: 0, inputTokens: 9000, outputTokens: 70 });

        tools.set("openai", { answer: { entries: [{ text: "Kartka.", writtenDate: null, writtenTime: null, pages: [1, 2], continues: false }] } });
        const reading = await ai.transcribePhotos([{ mime: "image/png", data: Buffer.from("pierwsza") }, { mime: "image/jpeg", data: Buffer.from("druga") }], "2026-12-27");
        assert.equal(reading.entries[0]?.text, "Kartka.");
        const photo = tools.calls("openai")[1];
        assert.deepEqual(photo?.images, ["pierwsza", "druga"]);
        assert.deepEqual(photo?.args.filter((arg: string) => /zdjecie-\d\.(png|jpg)$/.test(arg)).map((arg: string) => path.basename(arg)), ["zdjecie-1.png", "zdjecie-2.jpg"]);

        tools.set("openai", { failure: JSON.stringify({ type: "error", error: { message: "You've hit your usage limit. Try again at 18:00." }, status: 429 }) });
        await assert.rejects(ai.ask(work, work.text, "I co?"), failsWith(429, /Limit subskrypcji ChatGPT.*18:00/));
      },
      { model: "gpt-6.2-sol" },
    );
  } finally {
    delete process.env.OPENAI_API_KEY;
  }
});

test("limit planu: Claude Code podaje go przy prośbie, Codex na pytanie, a wylogowane konto nie ma żadnego", async () => {
  await trial(async ({ ai, app, tools }) => {
    const report = async (fresh = false) => (await (await app.request(`/api/ai/providers${fresh ? "?fresh=1" : ""}`)).json()) as AiProvidersReport;
    tools.set("anthropic", { loggedIn: true, answer: PROOF });
    tools.set("openai", { loggedIn: true, rateLimits: { primary: { usedPercent: 37.4, windowDurationMins: 300, resetsAt: 1798400000 }, secondary: { usedPercent: 81, windowDurationMins: 10080, resetsAt: 1798900000 }, rateLimitReachedType: null } });
    const first = await report(true);
    // Claude Code nie ma pytania o limit: przed pierwszą prośbą serwer go nie zna i niczego nie zmyśla.
    assert.equal(of(first, "anthropic").subscription.limits, undefined);
    const codex = of(first, "openai").subscription.limits;
    assert.deepEqual(codex?.windows, [
      { minutes: 300, used: 37, resetsAt: "2026-12-27T19:33:20.000Z" },
      { minutes: 10080, used: 81, resetsAt: "2027-01-02T14:26:40.000Z" },
    ]);
    assert.equal(codex?.reached, undefined);
    assert.ok(codex && !Number.isNaN(Date.parse(codex.at)));

    // Kształt wiersza taki, jaki pisze prawdziwe narzędzie: zużycie jako część okna, chwile w sekundach.
    tools.set("anthropic", {
      rateLimit: { status: "allowed", resetsAt: 1798393200, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: 1798393200, status: "allowed" }, seven_day: { utilization: 0.5, resetsAt: 1798966800, status: "allowed" } } },
    });
    await ai.proofread(work, work.text);
    const claude = of(await report(), "anthropic").subscription.limits;
    assert.deepEqual(claude?.windows, [
      { minutes: 300, used: 12, resetsAt: "2026-12-27T17:40:00.000Z" },
      { minutes: 10080, used: 50, resetsAt: "2027-01-03T09:00:00.000Z" },
    ]);

    // Wyczerpany limit: prośba kończy się błędem, a stan i tak dociera do Ustawień.
    tools.set("anthropic", {
      rateLimit: { status: "rejected", resetsAt: 1798393200, rateLimitType: "five_hour" },
      result: { is_error: true, api_error_status: 429, structured_output: null, result: "You've hit your usage limit" },
    });
    await assert.rejects(ai.proofread(work, work.text), failsWith(429, /Limit subskrypcji Claude/));
    const out = of(await report(), "anthropic").subscription.limits;
    assert.deepEqual({ reached: out?.reached, windows: out?.windows }, { reached: true, windows: [{ minutes: 300, used: 100, resetsAt: "2026-12-27T17:40:00.000Z" }] });

    // Pytanie do OpenAI nie pada przy każdym wejściu w Ustawienia: odpowiedź służy przez chwilę.
    tools.set("openai", { rateLimits: { primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: 1798400000 } } });
    assert.equal(of(await report(true), "openai").subscription.limits?.windows[0]?.used, 37);

    // Wylogowane konto: limit należał do niego, więc znika razem z nim.
    tools.set("anthropic", { loggedIn: false });
    tools.set("openai", { loggedIn: false });
    const gone = await report(true);
    assert.equal(of(gone, "anthropic").subscription.limits, undefined);
    assert.equal(of(gone, "openai").subscription.limits, undefined);
    // Zalogowane od nowa konto dostaje swój limit od razu, bez czekania, aż minie odstęp między pytaniami.
    tools.set("openai", { loggedIn: true });
    assert.equal(of(await report(true), "openai").subscription.limits?.windows[0]?.used, 99);
  });
});

test("limit planu, którego Codex nie podał, nie zatrzymuje Ustawień", async () => {
  await trial(async ({ app, tools }) => {
    tools.set("openai", { loggedIn: true });
    const told = of((await (await app.request("/api/ai/providers?fresh=1")).json()) as AiProvidersReport, "openai");
    assert.equal(told.subscription.signedIn, true);
    assert.equal(told.subscription.limits, undefined);
  });
});

test("konto API bez środków: prośba kończy się zdaniem o rozliczeniach, Ustawienia to pamiętają do pierwszej udanej", async () => {
  let funded = false;
  const api = await fakeClaude(() => (funded ? PROOF : UNFUNDED));
  process.env.ANTHROPIC_BASE_URL = api.url;
  process.env.ANTHROPIC_API_KEY = "klucz-serwera";
  try {
    await trial(
      async ({ ai, app, engine }) => {
        const key = async () => of((await (await app.request("/api/ai/providers")).json()) as AiProvidersReport, "anthropic").key;
        assert.equal((await key()).noFunds, undefined);
        // Status jak przy braku połączenia: seria rozdziałów staje, zamiast odbijać się od pustego konta rozdział po rozdziale.
        await assert.rejects(ai.proofread(work, work.text), failsWith(503, /Na koncie Anthropic skończyły się środki/));
        const since = (await key()).noFunds;
        assert.ok(since && !Number.isNaN(Date.parse(since)));
        assert.equal(used(engine), undefined, "odmowa nic nie kosztowała");
        funded = true;
        assert.deepEqual(await ai.proofread(work, work.text), PROOF);
        assert.equal((await key()).noFunds, undefined);
        // Inny klucz to może być inne konto: stara odmowa go nie dotyczy.
        funded = false;
        await assert.rejects(ai.proofread(work, work.text), failsWith(503, /skończyły się środki/));
        assert.equal((await app.request("/api/ai/providers/anthropic", put({ apiKey: "sk-ant-nowy-klucz-0000" }))).status, 200);
        assert.equal((await key()).noFunds, undefined);
      },
      { envKeys: ["anthropic"] },
    );
  } finally {
    api.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("klucz i subskrypcja naraz: zadania idą kluczem, dopóki autor nie wybierze subskrypcji", async () => {
  const api = await fakeClaude(PROOF);
  process.env.ANTHROPIC_BASE_URL = api.url;
  try {
    await trial(async ({ ai, app, tools }) => {
      tools.set("anthropic", { loggedIn: true, answer: PROOF });
      await app.request("/api/ai/providers/anthropic", put({ apiKey: "sk-ant-proba-klucz-1234" }));
      const both = of((await (await app.request("/api/ai/providers?fresh=1")).json()) as AiProvidersReport, "anthropic");
      assert.equal(both.channel, "key");
      await ai.proofread(work, work.text);
      assert.equal(api.keys.length, 1);
      assert.equal(tools.calls("anthropic").length, 0);

      const chosen = of((await (await app.request("/api/ai/providers/anthropic", put({ prefer: "subscription" }))).json()) as AiProvidersReport, "anthropic");
      assert.deepEqual({ channel: chosen.channel, prefer: chosen.prefer }, { channel: "subscription", prefer: "subscription" });
      await ai.proofread(work, work.text);
      assert.equal(api.keys.length, 1);
      assert.equal(tools.calls("anthropic").length, 1);
      assert.equal((await app.request("/api/ai/providers/anthropic", put({ prefer: "poczta" }))).status, 400);

      // Wylogowane narzędzie nie zostawia zadań bez drogi: wracają do klucza.
      tools.set("anthropic", { loggedIn: false });
      assert.equal(of((await (await app.request("/api/ai/providers?fresh=1")).json()) as AiProvidersReport, "anthropic").channel, "key");
    });
  } finally {
    api.close();
    delete process.env.ANTHROPIC_BASE_URL;
  }
});

test("zadanie nie przechodzi na drugą firmę, gdy ta, której model wybrał autor, nie jest połączona", async () => {
  await trial(async ({ ai, engine, providers, tools }) => {
    tools.set("anthropic", { loggedIn: true, answer: PROOF });
    await providers.warm();
    const prefs = { id: "p1", at: "2026-12-27T10:00:00.000Z", device: "test", type: "prefs.set", payload: { ai: { all: { model: "gpt-6-luna" } } } } as AnyDraftEvent;
    assert.equal(engine.dispatch([prefs], true).rejected.length, 0);
    assert.equal(ai.ready("proofread"), false);
    await assert.rejects(ai.proofread(work, work.text), failsWith(503, /nie jest połączony z OpenAI/));
    assert.equal(tools.calls("anthropic").length, 0);
  });
});

test("logowanie do ChatGPT z aplikacji: kod do wpisania, potem zalogowane konto; wylogowanie rozłącza", async () => {
  await trial(async ({ app, tools }) => {
    const start = await app.request("/api/ai/providers/openai/login", post({ method: "code" }));
    assert.equal(start.status, 200);
    const waiting = of((await start.json()) as AiProvidersReport, "openai");
    assert.deepEqual(waiting.subscription.login, { phase: "waiting", method: "code", url: "https://auth.openai.com/codex/device", code: "ABCD-1234" });
    assert.equal(waiting.subscription.canSignIn, true);
    assert.equal(waiting.channel, null);

    tools.answerLogin("approve");
    let status = waiting;
    await until(async () => {
      status = of((await (await app.request("/api/ai/providers")).json()) as AiProvidersReport, "openai");
      return status.subscription.signedIn;
    }, "zalogowanie");
    assert.deepEqual({ account: status.subscription.account, plan: status.subscription.plan, login: status.subscription.login, channel: status.channel }, { account: "autorka@example.org", plan: "plus", login: undefined, channel: "subscription" });
    const info = (await (await app.request("/api/info")).json()) as ServerInfo;
    assert.deepEqual(info.ai.channels, { openai: "subscription" });

    const out = of((await (await app.request("/api/ai/providers/openai/logout", post())).json()) as AiProvidersReport, "openai");
    assert.deepEqual({ signedIn: out.subscription.signedIn, channel: out.channel }, { signedIn: false, channel: null });
  });
});

test("logowanie do ChatGPT: nieudane mówi dlaczego, przerwane znika, a obca strona go nie zacznie", async () => {
  await trial(async ({ app, tools }) => {
    await app.request("/api/ai/providers/openai/login", post({ method: "code" }));
    tools.answerLogin("deny");
    let status: AiProviderStatus | undefined;
    await until(async () => {
      status = of((await (await app.request("/api/ai/providers")).json()) as AiProvidersReport, "openai");
      return status.subscription.login?.phase === "failed";
    }, "odmowa");
    assert.deepEqual(status?.subscription.login, { phase: "failed", message: "Kod wygasł." });

    const browser = of((await (await app.request("/api/ai/providers/openai/login", post({ method: "browser" }))).json()) as AiProvidersReport, "openai");
    assert.deepEqual(browser.subscription.login, { phase: "waiting", method: "browser", url: "https://auth.openai.com/oauth/authorize?proba=1" });
    // Serwer odpytuje tylko adres narzędzia: wklejony adres innego miejsca odpada, zanim cokolwiek wyjdzie.
    for (const callback of ["to nie adres", "http://localhost:1455/inna?code=1", "http://przyklad.example:1455/auth/callback?code=1", "http://localhost:8080/auth/callback?code=1", "http://localhost:1455/auth/callback"]) {
      assert.equal((await app.request("/api/ai/providers/openai/login", post({ callback }))).status, 400, callback);
    }
    const cancelled = of((await (await app.request("/api/ai/providers/openai/login", { method: "DELETE" })).json()) as AiProvidersReport, "openai");
    assert.equal(cancelled.subscription.login, undefined);
    assert.equal((await app.request("/api/ai/providers/openai/login", post({ callback: "http://localhost:1455/auth/callback?code=1" }))).status, 409);

    tools.set("openai", { refuseLogin: "Device code login is disabled." });
    const refused = await app.request("/api/ai/providers/openai/login", post({ method: "code" }));
    assert.equal(refused.status, 502);
    assert.match(((await refused.json()) as { error: string }).error, /Device code login is disabled/);

    const foreign = { Origin: "https://obca.example", Host: "skryba.example" };
    assert.equal((await app.request("/api/ai/providers/openai/login", { ...post({ method: "code" }), headers: { "Content-Type": "application/json", ...foreign } })).status, 403);
    assert.equal((await app.request("/api/ai/providers/anthropic", { ...put({ apiKey: "sk-ant-podsuniety-0000" }), headers: { "Content-Type": "application/json", ...foreign } })).status, 403);
  });
});

test("serwer bez narzędzi subskrypcji mówi, że ich nie ma, i dalej działa na kluczach", async () => {
  const dir = tempDir("bez-narzedzi");
  const providers = new Providers({ dataDir: dir, envKeys: ["openai"], commands: { anthropic: path.join(dir, "nie-ma-claude"), openai: path.join(dir, "nie-ma-codex") } });
  const status = await providers.status();
  assert.deepEqual(status.map((entry) => [entry.provider, entry.subscription.installed, entry.subscription.canSignIn, entry.channel]), [
    ["anthropic", false, false, null],
    ["openai", false, false, "key"],
  ]);
  await assert.rejects(providers.startLogin("code"), failsWith(503, /nie ma narzędzia Codex/));
});

test("polecenie logowania Claude przełącza się na konto usługi, gdy serwer działa na koncie bez powłoki", async () => {
  const dir = tempDir("konto-uslugi");
  const tools = fakeTools(dir, path.join(dir, "dane"));
  const commandsOf = async (account: { name: string; login: boolean } | null) => {
    const providers = new Providers({ dataDir: path.join(dir, "dane"), envKeys: [], commands: tools.commands, account });
    const status = (await providers.status()).find((entry) => entry.provider === "anthropic");
    providers.close();
    return status?.subscription.commands;
  };
  const home = tools.home("anthropic");
  // Konto usługi: logowanie z konta administratora zostawiłoby pliki, których serwer nie przeczyta.
  assert.deepEqual(await commandsOf({ name: "skryba", login: false }), {
    signIn: `sudo -H -u skryba env CLAUDE_CONFIG_DIR=${home} ${tools.commands.anthropic} auth login`,
    signOut: `sudo -H -u skryba env CLAUDE_CONFIG_DIR=${home} ${tools.commands.anthropic} auth logout`,
    as: "skryba",
  });
  // Serwer puszczony z własnego konta autora: polecenie bez przełączania.
  assert.deepEqual(await commandsOf({ name: "autorka", login: true }), {
    signIn: `CLAUDE_CONFIG_DIR=${home} ${tools.commands.anthropic} auth login`,
    signOut: `CLAUDE_CONFIG_DIR=${home} ${tools.commands.anthropic} auth logout`,
  });
  assert.equal((await commandsOf(null))?.as, undefined);
});

test("uszkodzony plik połączeń nie zatrzymuje serwera", () => {
  const dir = tempDir("zly-plik");
  fs.writeFileSync(path.join(dir, "providers.json"), "{ to nie jest JSON");
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    const providers = new Providers({ dataDir: dir, envKeys: ["anthropic"], commands: { anthropic: "x", openai: "y" } });
    assert.deepEqual(providers.channel("anthropic"), { via: "key" });
    assert.equal(providers.channel("openai"), null);
    assert.equal(errors.length, 1);
  } finally {
    console.error = original;
  }
});

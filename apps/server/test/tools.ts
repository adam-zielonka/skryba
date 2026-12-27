import fs from "node:fs";
import path from "node:path";

/**
 * Narzędzia subskrypcji na niby: dwa małe programy, które udają `claude` i `codex` na tyle, na ile serwer z nimi
 * rozmawia. Żaden test nie uruchamia prawdziwych narzędzi ani nie dotyka niczyjego logowania. Stan (zalogowany,
 * co odpowiedzieć) leży w pliku `fake.json` w katalogu, który serwer podaje narzędziu; każde wywołanie zostawia
 * wiersz w `calls.jsonl` obok.
 */

const CLAUDE = String.raw`#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const dir = process.env.CLAUDE_CONFIG_DIR;
const args = process.argv.slice(2);
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "fake.json"), "utf8")); } catch { return {}; } };
if (args[0] === "--version") { console.log("2.1.352 (Claude Code)"); process.exit(0); }
if (args[0] === "auth" && args[1] === "status") {
  const told = state();
  console.log(JSON.stringify(told.loggedIn ? { loggedIn: true, authMethod: "claude.ai", email: "autorka@example.org", subscriptionType: "max" } : { loggedIn: false, authMethod: "none" }));
  process.exit(told.loggedIn ? 0 : 1);
}
if (args[0] !== "-p") process.exit(2);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const value = (name) => args[args.indexOf(name) + 1];
  const told = state();
  fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({
    args,
    cwd: process.cwd(),
    system: fs.readFileSync(value("--system-prompt-file"), "utf8"),
    message: JSON.parse(input),
    key: process.env.ANTHROPIC_API_KEY ?? null,
    maxTokens: process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS ?? null,
  }) + "\n");
  if (told.silent) { console.error(told.silent); process.exit(1); }
  console.log(JSON.stringify({ type: "system", subtype: "init", tools: ["StructuredOutput"] }));
  if (told.rateLimit) console.log(JSON.stringify({ type: "rate_limit_event", rate_limit_info: told.rateLimit, uuid: "proba", session_id: "proba" }));
  const model = value("--model");
  console.log(JSON.stringify({
    type: "result", subtype: "success", is_error: false, stop_reason: "tool_use", result: JSON.stringify(told.answer ?? {}), structured_output: told.answer ?? {},
    usage: { input_tokens: 2, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: { [model]: { inputTokens: 1200, outputTokens: 500, cacheReadInputTokens: 300, cacheCreationInputTokens: 40, costUSD: 0.5 } },
    total_cost_usd: 0.5,
    ...(told.result ?? {}),
  }));
});
`;

const CODEX = String.raw`#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const dir = process.env.CODEX_HOME;
const args = process.argv.slice(2);
const file = path.join(dir, "fake.json");
const state = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };
const save = (next) => fs.writeFileSync(file, JSON.stringify({ ...state(), ...next }));
if (args[0] === "--version") { console.log("codex-cli 0.180.0"); process.exit(0); }
if (args[0] === "app-server") {
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
  let watch = null;
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === "initialize") return send({ id, result: { userAgent: "proba" } });
    if (method === "account/read") {
      const told = state();
      return send({ id, result: { requiresOpenaiAuth: true, account: told.loggedIn ? { type: "chatgpt", email: "autorka@example.org", planType: "plus" } : told.apiKey ? { type: "apiKey" } : null } });
    }
    if (method === "account/rateLimits/read") {
      const told = state();
      if (!told.rateLimits) return send({ id, error: { message: "limit nieznany" } });
      return send({ id, result: { ordinaryUsageAllowed: true, rateLimits: told.rateLimits, rateLimitsByLimitId: null, rateLimitResetCredits: null, accountId: "konto-proba", rateLimitUpsell: null } });
    }
    if (method === "account/login/start") {
      if (state().refuseLogin) return send({ id, error: { message: state().refuseLogin } });
      const loginId = "logowanie-1";
      send({ id, result: params.type === "chatgptDeviceCode"
        ? { type: params.type, loginId, verificationUrl: "https://auth.openai.com/codex/device", userCode: "ABCD-1234" }
        : { type: params.type, loginId, authUrl: "https://auth.openai.com/oauth/authorize?proba=1" } });
      watch = setInterval(() => {
        const verdict = ["approve", "deny"].find((name) => fs.existsSync(path.join(dir, name)));
        if (!verdict) return;
        clearInterval(watch);
        fs.rmSync(path.join(dir, verdict));
        if (verdict === "approve") save({ loggedIn: true });
        send({ method: "account/login/completed", params: { loginId, success: verdict === "approve", error: verdict === "approve" ? null : "Kod wygasł." } });
      }, 20);
      return;
    }
    if (method === "account/login/cancel") { clearInterval(watch); return send({ id, result: { status: "canceled" } }); }
    if (method === "account/logout") { save({ loggedIn: false }); return send({ id, result: {} }); }
    if (id !== undefined) send({ id, error: { message: "nieznana metoda " + method } });
  });
  return;
}
if (args[0] !== "exec") process.exit(2);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const value = (name) => args[args.indexOf(name) + 1];
  const told = state();
  const images = args.flatMap((arg, index) => (arg === "--image" ? [fs.readFileSync(args[index + 1]).toString("utf8")] : []));
  fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({
    args,
    cwd: process.cwd(),
    prompt: input,
    schema: JSON.parse(fs.readFileSync(value("--output-schema"), "utf8")),
    images,
    key: process.env.OPENAI_API_KEY ?? null,
  }) + "\n");
  const out = (event) => console.log(JSON.stringify(event));
  out({ type: "thread.started", thread_id: "watek" });
  out({ type: "turn.started" });
  if (told.failure) {
    out({ type: "error", message: told.failure });
    out({ type: "turn.failed", error: { message: told.failure } });
    process.exit(1);
  }
  out({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: JSON.stringify(told.answer ?? {}), phase: "final_answer" } });
  out({ type: "turn.completed", usage: { input_tokens: 9000, cached_input_tokens: 2000, cache_write_input_tokens: 0, output_tokens: 70, reasoning_output_tokens: 10 } });
});
`;

export interface FakeTools {
  commands: { anthropic: string; openai: string };
  /** Zmienia stan narzędzia tej firmy (`loggedIn`, `answer`, `result`, `failure`, `rateLimit` u Claude, `rateLimits` u Codeksa…). */
  set(provider: "anthropic" | "openai", state: Record<string, unknown>): void;
  /** Wywołania, które narzędzie dotąd dostało. */
  calls(provider: "anthropic" | "openai"): Record<string, any>[];
  /** Autor kończy (albo psuje) logowanie na stronie dostawcy. */
  answerLogin(verdict: "approve" | "deny"): void;
  home(provider: "anthropic" | "openai"): string;
}

/** Stawia oba narzędzia na niby w katalogu próby; `dataDir` to katalog danych serwera, w którym szukają swojego stanu. */
export function fakeTools(dir: string, dataDir: string): FakeTools {
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const commands = { anthropic: path.join(bin, "claude"), openai: path.join(bin, "codex") };
  fs.writeFileSync(commands.anthropic, CLAUDE, { mode: 0o755 });
  fs.writeFileSync(commands.openai, CODEX, { mode: 0o755 });
  const home = (provider: "anthropic" | "openai") => path.join(dataDir, "ai", provider === "anthropic" ? "claude" : "codex");
  const stateOf = (provider: "anthropic" | "openai"): Record<string, unknown> => {
    try {
      return JSON.parse(fs.readFileSync(path.join(home(provider), "fake.json"), "utf8")) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  return {
    commands,
    home,
    set(provider, state) {
      fs.mkdirSync(home(provider), { recursive: true });
      fs.writeFileSync(path.join(home(provider), "fake.json"), JSON.stringify({ ...stateOf(provider), ...state }));
    },
    calls(provider) {
      try {
        return fs
          .readFileSync(path.join(home(provider), "calls.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, any>);
      } catch {
        return [];
      }
    },
    answerLogin(verdict) {
      fs.writeFileSync(path.join(home("openai"), verdict), "");
    },
  };
}

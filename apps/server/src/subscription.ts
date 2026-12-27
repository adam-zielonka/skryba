import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodTextFormat } from "openai/helpers/zod";
import type { Attempt, ModelReply, ModelRequest } from "./ai.ts";
import { AiError, AiTruncated } from "./ai-error.ts";
import { claudeLimits } from "./limits.ts";
import type { Tool } from "./providers.ts";

/**
 * Prośby do modeli przez subskrypcję autora. Nie ma tu protokołu żadnej z firm: serwer uruchamia ich oficjalne
 * narzędzie (Claude Code albo Codex), zalogowane przez autora, i prosi je o jedną odpowiedź w zadanym kształcie,
 * bez narzędzi i bez dostępu do plików. `Ai` układa prośbę tak samo jak dla klucza API (`ModelRequest`).
 *
 * Czego ta droga nie ma: znaczników pamięci podręcznej (narzędzie zarządza nią samo), przejścia na inny model
 * po odmowie i rachunku od tokenu. Zużycie jest zapisywane z tokenami, ale bez kosztu (`free`).
 */

type Block = Anthropic.Beta.BetaContentBlockParam;

/** Najdłużej tyle trwa jedna prośba: głęboki namysł nad długim rozdziałem zajmuje minuty, nie kwadranse. */
const CALL_TIMEOUT_MS = 20 * 60_000;
const MAX_OUTPUT = 32 * 1024 * 1024;

const NOT_SIGNED_IN = /not logged in|please run \/login|log ?in again|invalid api key|authentication|unauthorized|oauth|\b401\b/i;
const LIMITED = /usage limit|rate.?limit|limit reached|too many requests|\b429\b/i;

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Uruchamia narzędzie, podaje mu wejście i czeka na koniec. Brak polecenia to błąd dla autora, nie wyjątek serwera. */
function run(tool: Tool, args: string[], input: string, cwd: string, env: NodeJS.ProcessEnv = {}): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool.command, args, { cwd, env: { ...tool.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), CALL_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        error.code === "ENOENT" || error.code === "EACCES"
          ? new AiError(`Na serwerze nie ma polecenia „${tool.command}”, przez które działa subskrypcja. Sprawdź Ustawienia → AI i dyktowanie.`, 503)
          : error,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function inTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "skryba-ai-"));
  try {
    return await work(dir);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

const jsonLines = (text: string): Record<string, unknown>[] =>
  text.split("\n").flatMap((line) => {
    if (!line.startsWith("{")) return [];
    try {
      return [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });

const systemText = (request: ModelRequest): string => request.system.map((block) => block.text).join("\n\n");

/**
 * Rozmowa jako jedna wiadomość. Narzędzia przyjmują jedną prośbę, więc dopytanie niesie wcześniejsze pytania
 * i odpowiedzi jako podpisane bloki, w kolejności rozmowy.
 */
function oneMessage(request: ModelRequest): Block[] {
  const blocks: Block[] = [];
  for (const [index, message] of request.messages.entries()) {
    const content: Block[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content as Block[]);
    if (index > 0) {
      const last = index === request.messages.length - 1;
      blocks.push({ type: "text", text: message.role === "assistant" ? "[Twoja wcześniejsza odpowiedź w tej rozmowie]" : last ? "[Pytanie, na które masz teraz odpowiedzieć]" : "[Kolejne pytanie autora]" });
    }
    for (const block of content) {
      if (block.type === "text") blocks.push({ type: "text", text: block.text });
      else if (block.type === "image" && block.source.type === "base64") blocks.push({ type: "image", source: block.source });
      else throw new Error(`Prośby przez subskrypcję nie przenoszą bloku „${block.type}”.`);
    }
  }
  return blocks;
}

const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** Zużycie z podsumowania Claude Code: osobno dla każdego modelu, który pracował. */
function claudeUsage(result: Record<string, unknown>, requested: string): Attempt[] {
  const models = result.modelUsage;
  if (models && typeof models === "object") {
    const billed = Object.entries(models as Record<string, Record<string, unknown>>).map(([model, used]) => ({
      model,
      input: number(used.inputTokens),
      output: number(used.outputTokens),
      cacheRead: number(used.cacheReadInputTokens),
      cacheWrite: number(used.cacheCreationInputTokens),
      free: true,
    }));
    if (billed.length > 0) return billed;
  }
  const usage = (result.usage ?? {}) as Record<string, unknown>;
  const whole = { model: requested, input: number(usage.input_tokens), output: number(usage.output_tokens), cacheRead: number(usage.cache_read_input_tokens), cacheWrite: number(usage.cache_creation_input_tokens), free: true };
  return whole.input + whole.output + whole.cacheRead + whole.cacheWrite > 0 ? [whole] : [];
}

const tail = (text: string): string => text.trim().split("\n").slice(-3).join(" ").slice(0, 300);

/** Jedna prośba przez Claude Code (`claude -p`), zalogowany subskrypcją autora. */
export function askClaudeCode(tool: Tool, request: ModelRequest): Promise<ModelReply> {
  return inTempDir(async (dir) => {
    const systemFile = path.join(dir, "polecenia.txt");
    await fs.promises.writeFile(systemFile, systemText(request));
    const input = `${JSON.stringify({ type: "user", message: { role: "user", content: oneMessage(request) }, parent_tool_use_id: null })}\n`;
    const ran = await run(
      tool,
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--json-schema",
        JSON.stringify(betaZodOutputFormat(request.schema).schema),
        "--system-prompt-file",
        systemFile,
        // Żadnych narzędzi, ustawień, wtyczek ani pamięci rozmów: model ma tylko odpowiedzieć na tę jedną prośbę.
        "--tools",
        "",
        "--safe-mode",
        "--no-session-persistence",
        "--model",
        request.model,
        "--effort",
        request.effort,
      ],
      input,
      dir,
      { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.maxTokens) },
    );
    const lines = jsonLines(ran.stdout);
    const result = lines.findLast((line) => line.type === "result");
    // Stan limitu planu narzędzie dopisuje do każdej odpowiedzi; innej drogi, żeby go poznać bez prośby, nie ma.
    const limits = claudeLimits(lines.findLast((line) => line.type === "rate_limit_event")?.rate_limit_info);
    if (!result) {
      const said = tail(ran.stderr) || tail(ran.stdout);
      if (NOT_SIGNED_IN.test(said)) throw new AiError("Claude Code na serwerze nie jest zalogowany. Zaloguj go w terminalu serwera: polecenie podają Ustawienia → AI i dyktowanie.", 503);
      throw new AiError(`Claude Code zakończył pracę bez odpowiedzi${said ? `: ${said}` : "."}`);
    }
    const billed = claudeUsage(result, request.model);
    const said = typeof result.result === "string" ? result.result : "";
    let failure: AiError | null = null;
    if (result.is_error === true) {
      if (result.subtype === "error_max_structured_output_retries") failure = new AiError("Claude nie zdołał ułożyć odpowiedzi w oczekiwanej postaci. Spróbuj ponownie.");
      else if (result.api_error_status === 429 || LIMITED.test(said)) failure = new AiError(`Limit subskrypcji Claude jest wyczerpany. ${said.slice(0, 200)}`.trim(), 429);
      else if (result.api_error_status === 401 || NOT_SIGNED_IN.test(said)) failure = new AiError("Claude Code na serwerze nie jest zalogowany albo jego logowanie wygasło. Zaloguj go w terminalu serwera: polecenie podają Ustawienia → AI i dyktowanie.", 503);
      else if (result.api_error_status === 404) failure = new AiError(`Subskrypcja Claude nie daje dostępu do modelu ${request.model}. Wybierz inny model w ustawieniach.`, 503);
      else failure = new AiError(`Claude Code zwrócił błąd: ${said.slice(0, 300) || String(result.subtype ?? "nieznany")}`);
    } else if (result.stop_reason === "refusal") failure = new AiError("Claude odmówił przetworzenia tego fragmentu.", 422);
    else if (result.stop_reason === "max_tokens") failure = new AiTruncated();
    const text = result.structured_output !== undefined && result.structured_output !== null ? JSON.stringify(result.structured_output) : said;
    return { billed, text, failure, ...(limits ? { limits } : {}) };
  });
}

const IMAGE_EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** Codex podaje błąd API jako JSON w napisie; autorowi wystarczy samo zdanie. */
function codexMessage(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  try {
    const inner = JSON.parse(text) as { error?: { message?: string } };
    if (inner.error?.message) return inner.error.message;
  } catch {
    /* zwykłe zdanie */
  }
  return text;
}

/** Jedna prośba przez Codex (`codex exec`), zalogowany subskrypcją ChatGPT autora. */
export function askCodex(tool: Tool, request: ModelRequest): Promise<ModelReply> {
  return inTempDir(async (dir) => {
    const schemaFile = path.join(dir, "ksztalt.json");
    await fs.promises.writeFile(schemaFile, JSON.stringify(zodTextFormat(request.schema, "odpowiedz").schema));
    // Pusty katalog roboczy: narzędzie jest agentem od kodu i rozgląda się po katalogu, w którym stoi.
    const empty = path.join(dir, "puste");
    await fs.promises.mkdir(empty);
    const images: string[] = [];
    const texts: string[] = [];
    for (const block of oneMessage(request)) {
      if (block.type === "text") texts.push(block.text);
      else if (block.type === "image" && block.source.type === "base64") {
        const file = path.join(dir, `zdjecie-${images.length + 1}.${IMAGE_EXTENSION[block.source.media_type] ?? "jpg"}`);
        await fs.promises.writeFile(file, Buffer.from(block.source.data, "base64"));
        images.push(file);
      }
    }
    // Polecenia zadania idą w treści prośby: własnych poleceń narzędzia (agenta od kodu) nie da się zastąpić w sposób,
    // który OpenAI opisuje jako trwały, więc zadanie mówi wprost, że to nie praca nad kodem.
    const prompt = `<polecenia>
${systemText(request)}

To zadanie nie dotyczy kodu ani plików. Nie uruchamiaj poleceń i nie używaj narzędzi: odpowiedz od razu, wyłącznie w zadanym kształcie.${images.length > 0 ? " Zdjęcia są dołączone w kolejności, w jakiej mówi o nich treść." : ""}
</polecenia>

${texts.join("\n\n")}
`;
    const ran = await run(
      tool,
      [
        "exec",
        "--json",
        "--ephemeral",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--web-search",
        "disabled",
        "--no-subagents",
        "--no-read-memories",
        "-c",
        'approval_policy="never"',
        "--model",
        request.model,
        "--effort",
        request.effort,
        ...images.flatMap((file) => ["--image", file]),
        "--output-schema",
        schemaFile,
        "--cd",
        empty,
        "-",
      ],
      prompt,
      empty,
    );
    const events = jsonLines(ran.stdout);
    const done = events.findLast((event) => event.type === "turn.completed");
    const failed = events.findLast((event) => event.type === "turn.failed" || event.type === "error");
    const usage = (done?.usage ?? {}) as Record<string, unknown>;
    const cacheRead = number(usage.cached_input_tokens);
    const cacheWrite = number(usage.cache_write_input_tokens);
    const billed: Attempt[] = done ? [{ model: request.model, input: Math.max(0, number(usage.input_tokens) - cacheRead - cacheWrite), output: number(usage.output_tokens), cacheRead, cacheWrite, free: true }] : [];
    const answers = events.flatMap((event) => {
      const item = event.item as { type?: string; text?: string; phase?: string } | undefined;
      return event.type === "item.completed" && item?.type === "agent_message" && typeof item.text === "string" && item.phase !== "commentary" ? [item.text] : [];
    });
    if (!done) {
      const said = codexMessage(failed ? ((failed.error as { message?: unknown } | undefined)?.message ?? failed.message) : "") || tail(ran.stderr);
      if (LIMITED.test(said)) return { billed, text: "", failure: new AiError(`Limit subskrypcji ChatGPT jest wyczerpany. ${said.slice(0, 200)}`.trim(), 429) };
      if (NOT_SIGNED_IN.test(said)) return { billed, text: "", failure: new AiError("Codex na serwerze nie jest zalogowany albo jego logowanie wygasło. Zaloguj się w Ustawieniach → AI i dyktowanie.", 503) };
      if (/model/i.test(said) && /not (supported|found|available)|does not exist/i.test(said)) {
        return { billed, text: "", failure: new AiError(`Subskrypcja ChatGPT nie daje dostępu do modelu ${request.model}. Wybierz inny model w ustawieniach.`, 503) };
      }
      return { billed, text: "", failure: new AiError(`Codex nie dokończył odpowiedzi${said ? `: ${said.slice(0, 300)}` : "."}`) };
    }
    return { billed, text: answers.at(-1) ?? "", failure: null };
  });
}

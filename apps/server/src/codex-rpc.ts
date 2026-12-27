import { spawn } from "node:child_process";
import readline from "node:readline";
import type { Tool } from "./providers.ts";

/**
 * Rozmowa z `codex app-server`: wiersze JSON na wejściu i wyjściu procesu. Skryba używa jej tylko do konta
 * (stan logowania, logowanie, wylogowanie, limit planu); prośby do modeli idą przez `codex exec` (`subscription.ts`).
 * Kształty wiadomości opisuje `codex app-server generate-json-schema`.
 */
export interface CodexRpc {
  call(method: string, params: unknown, timeout?: number): Promise<unknown>;
  /** Słucha powiadomień o tej nazwie. */
  on(method: string, listener: (params: unknown) => void): void;
  onExit(listener: () => void): void;
  close(): void;
}

const START_TIMEOUT_MS = 15_000;
const CALL_TIMEOUT_MS = 30_000;

export function codexRpc(tool: Tool): Promise<CodexRpc> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool.command, ["app-server"], { env: tool.env, stdio: ["pipe", "pipe", "ignore"] });
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    const listeners = new Map<string, ((params: unknown) => void)[]>();
    const exits: (() => void)[] = [];
    let last = 0;
    let closed = false;

    const fail = (error: Error) => {
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      waiting.clear();
    };
    child.on("error", (error) => {
      fail(error);
      reject(error);
    });
    child.on("exit", () => {
      fail(new Error("Codex zakończył pracę."));
      if (!closed) for (const listener of exits) listener();
    });
    // Zamknięte wejście procesu, który właśnie zniknął, nie może wywrócić serwera.
    child.stdin.on("error", () => {});

    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let message: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(line) as typeof message;
      } catch {
        return;
      }
      if (typeof message.id === "number" && message.method === undefined) {
        const entry = waiting.get(message.id);
        if (!entry) return;
        waiting.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(message.error.message ?? "Codex odmówił."));
        else entry.resolve(message.result);
        return;
      }
      if (message.method) for (const listener of listeners.get(message.method) ?? []) listener(message.params);
    });

    const call = (method: string, params: unknown, timeout = CALL_TIMEOUT_MS): Promise<unknown> =>
      new Promise((done, failed) => {
        const id = ++last;
        const timer = setTimeout(() => {
          waiting.delete(id);
          failed(new Error("Codex nie odpowiedział na czas."));
        }, timeout);
        waiting.set(id, { resolve: done, reject: failed, timer });
        child.stdin.write(`${JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) })}\n`);
      });

    const rpc: CodexRpc = {
      call,
      on(method, listener) {
        listeners.set(method, [...(listeners.get(method) ?? []), listener]);
      },
      onExit(listener) {
        exits.push(listener);
      },
      close() {
        closed = true;
        child.kill();
      },
    };

    call("initialize", { clientInfo: { name: "skryba", title: "Skryba", version: "1" } }, START_TIMEOUT_MS).then(
      () => {
        child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
        resolve(rpc);
      },
      (error: Error) => {
        rpc.close();
        reject(error);
      },
    );
  });
}

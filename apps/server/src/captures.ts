import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import type { Ai } from "./ai.ts";
import { AiError } from "./ai.ts";
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

const run = promisify(execFile);

/**
 * Zamienia zapiski ze zdjęć i nagrań na tekst. Zdjęcia czyta Claude; nagrania
 * przepisuje lokalne polecenie (Whisper), a Claude porządkuje interpunkcję.
 */
export class CaptureProcessor {
  private readonly queue: string[] = [];
  private busy = false;
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly ai: Ai;
  private readonly whisperCommand: string | null;
  private current: string | null = null;

  constructor(engine: Engine, store: Store, ai: Ai, whisperCommand: string | null) {
    this.engine = engine;
    this.store = store;
    this.ai = ai;
    this.whisperCommand = whisperCommand;
    engine.subscribe((event) => {
      if (event.type === "capture.added" && event.payload.kind !== "text") this.enqueue(event.payload.captureId);
    });
    // Po restarcie dokończ to, co zostało przerwane w połowie.
    for (const capture of Object.values(engine.state.captures)) {
      if (capture.status === "new" || capture.status === "processing") this.enqueue(capture.id);
    }
  }

  get transcriptionAvailable(): boolean {
    return this.whisperCommand !== null;
  }

  enqueue(captureId: string): void {
    // Zapisek, który właśnie jest przepisywany albo już czeka, nie trafia do kolejki drugi raz.
    if (this.current !== captureId && !this.queue.includes(captureId)) this.queue.push(captureId);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
        this.current = id;
        await this.process(id);
      }
    } finally {
      this.current = null;
      this.busy = false;
    }
  }

  private async process(captureId: string): Promise<void> {
    const capture = this.engine.state.captures[captureId];
    if (!capture || capture.status === "filed" || capture.status === "discarded" || capture.kind === "text") return;
    this.engine.emit("capture.processing", { captureId });
    try {
      const files = capture.blobs.map((blob) => {
        const found = this.store.getBlob(blob.sha);
        if (!found) throw new AiError("Załącznik nie dotarł jeszcze na serwer.", 409);
        return found;
      });
      if (capture.kind === "photo") {
        const images = files.map((f) => ({ mime: f.ref.mime, data: fs.readFileSync(f.path) }));
        const text = await this.ai.transcribePhotos(images);
        this.engine.emit("capture.transcribed", { captureId, text, engine: `Claude (${this.ai.model})` });
        return;
      }
      if (!this.whisperCommand) {
        throw new AiError("Na serwerze nie skonfigurowano jeszcze przepisywania nagrań. Nagranie jest zachowane.", 503);
      }
      const parts: string[] = [];
      for (const file of files) parts.push(await this.whisper(file.path));
      let text = parts.join("\n\n").trim();
      let engineName = "Whisper";
      if (text && this.ai.available) {
        try {
          text = await this.ai.tidyDictation(text);
          engineName = "Whisper + Claude";
        } catch (error) {
          console.error("Porządkowanie dyktowania nie powiodło się, zostaje surowy zapis:", error);
        }
      }
      this.engine.emit("capture.transcribed", { captureId, text, engine: engineName });
    } catch (error) {
      const message = error instanceof AiError ? error.message : "Przepisywanie nie powiodło się. Spróbuj ponownie.";
      if (!(error instanceof AiError)) console.error("Błąd przepisywania zapisku:", error);
      this.engine.emit("capture.failed", { captureId, error: message });
    }
  }

  private async whisper(file: string): Promise<string> {
    const [command, ...args] = (this.whisperCommand ?? "").split(/\s+/);
    if (!command) throw new Error("Puste polecenie Whisper.");
    const { stdout } = await run(
      command,
      args.map((a) => (a === "{file}" ? file : a)),
      { maxBuffer: 16 * 1024 * 1024, timeout: 30 * 60 * 1000 },
    );
    return stdout.trim();
  }
}

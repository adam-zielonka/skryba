import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { type Library, excerpt, newId, shelfViews } from "@skryba/core";
import type { Ai, FilingExample, ShelfBrief } from "./ai.ts";
import { AiError } from "./ai.ts";
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

const run = promisify(execFile);

const KIND_NAMES = { book: "książka", journal: "dziennik", collection: "teczka" };
const EXAMPLES = 20;

/** Zbiory i wcześniejsze decyzje autora: z tego Claude uczy się, dokąd odkładać zapiski. */
export function filingContext(library: Library): { shelves: ShelfBrief[]; examples: FilingExample[] } {
  const shelves = shelfViews(library).map((shelf) => ({
    name: shelf.name,
    kind: KIND_NAMES[shelf.kind],
    description: shelf.meta?.description ?? "",
    works: shelf.works.length,
    recentTitles: [...shelf.works]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((work) => work.title),
  }));
  const examples: FilingExample[] = [];
  for (const capture of Object.values(library.captures).sort((a, b) => b.at.localeCompare(a.at))) {
    const work = capture.status === "filed" && capture.workId ? library.works[capture.workId] : undefined;
    if (!work || work.trashed || !capture.text.trim()) continue;
    examples.push({ excerpt: excerpt(capture.text, 240), shelf: work.shelf, title: work.title, ...(capture.suggestion ? { suggested: capture.suggestion.shelf } : {}) });
    if (examples.length === EXAMPLES) break;
  }
  return { shelves, examples };
}

/** Dzisiejsza data w czasie serwera, RRRR-MM-DD. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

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
      // Zapisek wydzielony z serii przychodzi już przepisany: nie czyta się go drugi raz.
      if (event.type === "capture.added" && event.payload.kind !== "text" && !event.payload.from) this.enqueue(event.payload.captureId);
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
        const reading = await this.ai.transcribePhotos(images, localToday(), capture.split === true);
        const engineName = `Claude (${this.ai.choice("photo").model})`;
        const [first, ...rest] = reading.entries;
        if (!first) throw new AiError("Claude nie zwrócił żadnego tekstu.");
        this.engine.emit("capture.transcribed", { captureId, text: first.text, engine: engineName });
        // Kolejne wpisy z tej samej serii stają się osobnymi zapiskami, każdy ze swoimi kartkami.
        const parts = [{ id: captureId, entry: first }];
        for (const entry of rest) {
          const id = newId();
          const blobs = entry.pages.map((page) => capture.blobs[page - 1]).filter((blob) => blob !== undefined);
          this.engine.emit("capture.added", { captureId: id, kind: "photo", text: "", blobs: blobs.length > 0 ? blobs : capture.blobs, from: captureId });
          this.engine.emit("capture.transcribed", { captureId: id, text: entry.text, engine: engineName });
          parts.push({ id, entry });
        }
        for (const part of parts) await this.suggest(part.id, part.entry.text, part.entry.date, part.entry.time, "kartka");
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
      // Data i godzina z metadanych pliku stają się propozycją, tak jak data zapisana na kartce.
      await this.suggest(captureId, text, capture.recorded?.date ?? null, capture.recorded?.time ?? null, "nagranie");
    } catch (error) {
      const message = error instanceof AiError ? error.message : "Przepisywanie nie powiodło się. Spróbuj ponownie.";
      if (!(error instanceof AiError)) console.error("Błąd przepisywania zapisku:", error);
      this.engine.emit("capture.failed", { captureId, error: message });
    }
  }

  /**
   * Dokłada do zapisku propozycję: datę i godzinę z kartki albo z pliku nagrania oraz zbiór i tytuł dobrane
   * do treści. Nieudana podpowiedź niczego nie psuje — zapisek jest już przepisany.
   */
  private async suggest(captureId: string, text: string, date: string | null, time: string | null, source: "kartka" | "nagranie"): Promise<void> {
    let filing = { shelf: null as string | null, title: "", reason: "" };
    if (text.trim() && this.ai.available) {
      try {
        const { shelves, examples } = filingContext(this.engine.state);
        filing = await this.ai.suggestFiling(text, shelves, examples, { date, source });
      } catch (error) {
        console.error("Podpowiedź miejsca dla zapisku nie powiodła się:", error);
      }
    }
    if (filing.shelf === null && !filing.title && date === null && time === null) return;
    this.engine.emit("capture.suggested", { captureId, ...filing, date, time });
  }

  private async whisper(file: string): Promise<string> {
    const [command, ...args] = (this.whisperCommand ?? "").split(/\s+/);
    if (!command) throw new Error("Puste polecenie Whisper.");
    const { stdout } = await run(
      command,
      args.map((a) => (a === "{file}" ? file : a)),
      // Ciche nagranie przepisuje się w całości, bez filtra ciszy, więc godzina mowy to nawet godzina pracy.
      { maxBuffer: 16 * 1024 * 1024, timeout: 2 * 60 * 60 * 1000 },
    );
    return stdout.trim();
  }
}

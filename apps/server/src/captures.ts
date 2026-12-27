import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { AI_PROVIDER_META, type Library, aiProviderOf, entryOf, excerpt, joinTranscript, newId, shelfViews } from "@skryba/core";
import type { Ai, FilingExample, ShelfBrief } from "./ai.ts";
import { AiError } from "./ai.ts";
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

const run = promisify(execFile);

const KIND_NAMES = { book: "książka", journal: "dziennik", collection: "teczka" };
const EXAMPLES = 20;

/** Limity pól, które `validate` stawia zdarzeniom: dłuższy opis błędu albo tytuł od Claude odrzuciłby całe zdarzenie. */
const MAX_ERROR = 1000;
const MAX_SUGGESTED_TITLE = 300;
const MAX_REASON = 1000;

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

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
    // Nagranie podyktowane do otwartego tekstu trafiło tam samo: autor niczego nie wybierał, więc to nie przykład.
    if (capture.into === work.id) continue;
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
 * Zamienia zapiski ze zdjęć i nagrań na tekst. Zdjęcia czyta model wybrany przez autora; nagrania
 * przepisuje lokalne polecenie (Whisper), a model porządkuje interpunkcję.
 */
export class CaptureProcessor {
  private readonly queue: string[] = [];
  private busy = false;
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly ai: Ai;
  private readonly whisperCommand: string | null;
  private current: string | null = null;
  /** Zapiski, o które autor poprosił jeszcze raz, zanim skończył się ich bieżący przebieg. */
  private readonly again = new Set<string>();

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

  /** Wejście samego serwera: nowy zapisek i to, co restart przerwał w połowie. */
  enqueue(captureId: string): void {
    // Zapisek, który właśnie jest przepisywany albo już czeka, nie trafia do kolejki drugi raz.
    if (this.current !== captureId && !this.queue.includes(captureId)) this.queue.push(captureId);
    // Błąd zapisu zdarzenia (np. pełny dysk) nie może zabić serwera jako nieobsłużone odrzucenie.
    void this.drain().catch((error) => console.error("Kolejka przepisywania zapisków stanęła:", error));
  }

  /**
   * Prośba autora: „Spróbuj ponownie” po błędzie albo „Przepisz ponownie” na gotowym zapisku. Zapisek od razu
   * dostaje stan „przepisuję”, także gdy czeka w kolejce za innym: karta pokazuje, że prośba dotarła, a serwer
   * po restarcie wraca do zapisków w tym stanie, więc prośba nie ginie razem z kolejką w pamięci.
   */
  request(captureId: string): void {
    const capture = entryOf(this.engine.state.captures, captureId);
    if (!capture || capture.status === "filed" || capture.status === "discarded" || capture.kind === "text") return;
    if (this.current === captureId) {
      // Przebieg jeszcze trwa. Przed wynikiem prośba niczego nie dodaje. Po wyniku autor widzi już gotową
      // kartę, choć serwer czeka jeszcze na propozycję zbioru: zapisek idzie wtedy do kolejki jeszcze raz.
      if (capture.status === "processing") return;
      this.again.add(captureId);
      this.engine.emit("capture.processing", { captureId });
      return;
    }
    if (capture.status !== "processing") this.engine.emit("capture.processing", { captureId });
    this.enqueue(captureId);
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
        this.current = id;
        await this.process(id);
        if (this.again.delete(id)) this.queue.push(id);
      }
    } finally {
      this.current = null;
      this.busy = false;
    }
  }

  private async process(captureId: string): Promise<void> {
    const capture = entryOf(this.engine.state.captures, captureId);
    if (!capture || capture.status === "filed" || capture.status === "discarded" || capture.kind === "text") return;
    // Prośba autora nadała już ten stan; drugi raz nie ma czego ogłaszać.
    if (capture.status !== "processing") this.engine.emit("capture.processing", { captureId });
    try {
      const files = capture.blobs.map((blob) => {
        const found = this.store.getBlob(blob.sha);
        if (!found) throw new AiError("Załącznik nie dotarł jeszcze na serwer.", 409);
        return found;
      });
      if (capture.kind === "photo") {
        const images = files.map((f) => ({ mime: f.ref.mime, data: fs.readFileSync(f.path) }));
        const { model } = this.ai.choice("photo");
        const engineName = `${AI_PROVIDER_META[aiProviderOf(model)].assistant} (${model})`;
        const reading = await this.ai.transcribePhotos(images, localToday(), capture.split === true);
        const [first, ...rest] = reading.entries;
        if (!first) throw new AiError("Model nie zwrócił żadnego tekstu.");
        // Seria raz już podzielona ma swoje dalsze wpisy jako osobne zapiski (także odłożone i odrzucone).
        // Przepisana ponownie nie dokłada ich drugi raz: z nowego odczytu zostaje tylko jej własny wpis.
        const alreadySplit = Object.values(this.engine.state.captures).some((other) => other.from === captureId);
        const whole = this.withOwnText(captureId, first.text);
        this.engine.emit("capture.transcribed", { captureId, text: whole, engine: engineName });
        // Kolejne wpisy z tej samej serii stają się osobnymi zapiskami, każdy ze swoimi kartkami.
        const parts = [{ id: captureId, entry: { ...first, text: whole } }];
        for (const entry of alreadySplit ? [] : rest) {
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
      if (text && this.ai.ready("filing")) {
        const { model } = this.ai.choice("filing");
        try {
          text = await this.ai.tidyDictation(text);
          engineName = `Whisper + ${AI_PROVIDER_META[aiProviderOf(model)].assistant}`;
        } catch (error) {
          console.error("Porządkowanie dyktowania nie powiodło się, zostaje surowy zapis:", error);
        }
      }
      text = this.withOwnText(captureId, text);
      this.engine.emit("capture.transcribed", { captureId, text, engine: engineName });
      // Data i godzina z metadanych pliku stają się propozycją, tak jak data zapisana na kartce. Nagranie
      // podyktowane do tekstu ma już swoje miejsce: Claude nie dobiera mu zbioru ani tytułu.
      await this.suggest(captureId, text, capture.recorded?.date ?? null, capture.recorded?.time ?? null, "nagranie", capture.into === undefined);
    } catch (error) {
      const message = error instanceof AiError ? error.message : "Przepisywanie nie powiodło się. Spróbuj ponownie.";
      if (!(error instanceof AiError)) console.error("Błąd przepisywania zapisku:", error);
      this.engine.emit("capture.failed", { captureId, error: clip(message, MAX_ERROR) });
    }
  }

  /** Przepisana treść razem z tym, co autor sam wpisał w zapisek, zanim przyszedł wynik. */
  private withOwnText(captureId: string, transcript: string): string {
    return joinTranscript(entryOf(this.engine.state.captures, captureId)?.text ?? "", transcript);
  }

  /**
   * Dokłada do zapisku propozycję: datę i godzinę z kartki albo z pliku nagrania oraz zbiór i tytuł dobrane
   * do treści. Nieudana podpowiedź niczego nie psuje — zapisek jest już przepisany.
   */
  private async suggest(captureId: string, text: string, date: string | null, time: string | null, source: "kartka" | "nagranie", place = true): Promise<void> {
    let filing = { shelf: null as string | null, title: "", reason: "" };
    if (place && text.trim() && this.ai.ready("filing")) {
      try {
        const { shelves, examples } = filingContext(this.engine.state);
        filing = await this.ai.suggestFiling(text, shelves, examples, { date, source });
      } catch (error) {
        console.error("Podpowiedź miejsca dla zapisku nie powiodła się:", error);
      }
    }
    if (filing.shelf === null && !filing.title && date === null && time === null) return;
    // Za długi tytuł to nie tytuł: propozycja zostaje bez niego, zamiast przepaść w całości razem z datą z kartki.
    const title = filing.title.length > MAX_SUGGESTED_TITLE ? "" : filing.title;
    this.engine.emit("capture.suggested", { captureId, shelf: filing.shelf, title, reason: clip(filing.reason, MAX_REASON), date, time });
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

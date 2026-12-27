import { KEPT_ANSWER_SOURCE, type LibrarySource, MAX_TITLE, type ShelfKind, type Work, type WorkRole, newId } from "@skryba/core";
import { sync } from "../sync.ts";
import { formatDay } from "./history.ts";
import { go } from "./router.ts";

/**
 * Odpowiedź Claude zachowana jako tekst w bibliotece. To jedyne miejsce, w którym słowa Claude stają się
 * tekstem, i tylko na wyraźne życzenie autora: notatka mówi w pierwszym wierszu, czyje to słowa,
 * a pochodzenie `ai` trzyma je poza statystykami pisania (`apply` w `packages/core/src/state.ts`).
 */
export interface KeptAnswer {
  /** Pytanie autora: tytuł notatki. */
  question: string;
  /** Odpowiedź w Markdownie, tak jak przyszła. */
  answer: string;
  /** Czyj model odpowiedział: „Claude” albo „GPT”. */
  by: string;
  /** Jakie to było pytanie, w bierniku: „pytanie o tekst „Latarnik”” albo „pytanie do całej biblioteki”. */
  asked: string;
  /** Źródła odpowiedzi na pytanie do całej biblioteki: tekst, jego zbiór i cytat, który serwer odnalazł w treści. */
  sources?: Pick<LibrarySource, "title" | "shelf" | "date" | "quote">[];
}

/** Zbiór, do którego trafia notatka; w książce staje wśród notatek, nie wśród rozdziałów. */
export interface KeepTarget {
  shelf: string;
  kind: ShelfKind;
}

const ELLIPSIS = "…";

/** Jedna linia bez nadmiarowych odstępów. */
const oneLine = (value: string) => value.trim().split(/\s+/).join(" ");

/** Pytanie jako tytuł: jedna linia, a gdy jest dłuższe niż tytuł może być — ucięte na granicy słowa. */
export function noteTitle(question: string): string {
  const line = oneLine(question);
  if (line.length <= MAX_TITLE) return line;
  const head = line.slice(0, MAX_TITLE - ELLIPSIS.length);
  const space = head.lastIndexOf(" ");
  return `${(space > MAX_TITLE / 2 ? head.slice(0, space) : head).trimEnd()}${ELLIPSIS}`;
}

/** Dzień wpisu słowami. */
const dayOf = (date: string) => formatDay(`${date}T12:00:00`);

/** Pytanie o jeden tekst: tekst nazywa tytuł, a wpis bez tytułu jego data. */
export function askedAbout(work: Pick<Work, "title" | "date">): string {
  const title = oneLine(work.title);
  if (title) return `pytanie o tekst „${title}”`;
  return work.date ? `pytanie o wpis z ${dayOf(work.date)}` : "pytanie o tekst bez tytułu";
}

/** Pytanie do całej biblioteki. */
export const ASKED_LIBRARY = "pytanie do całej biblioteki";

/** Cytat w jednym wierszu listy: bez łamań, które rozbiłyby listę. */
const quoted = (value: string) => `„${oneLine(value)}”`;

/** Wiersz źródła: tekst (wpis bez tytułu nazywa jego data), zbiór i cytat, jeśli jest. */
function sourceLine(source: Pick<LibrarySource, "title" | "shelf" | "date" | "quote">): string {
  const title = oneLine(source.title);
  const name = title ? quoted(title) : source.date ? `wpis z ${dayOf(source.date)}` : "tekst bez tytułu";
  const where = [oneLine(source.shelf), title && source.date ? dayOf(source.date) : ""].filter(Boolean).join(", ");
  return `- ${name}${where ? ` (${where})` : ""}${source.quote.trim() ? `: ${quoted(source.quote)}` : ""}`;
}

/**
 * Treść notatki: wiersz o tym, czyje to słowa i czego dotyczyły, pytanie w całości (gdy nie zmieściło się
 * w tytule), odpowiedź, a pod nią źródła.
 */
export function noteText(kept: KeptAnswer, day: string): string {
  const parts = [`Odpowiedź ${kept.by} z ${day} na ${kept.asked}.`];
  const question = kept.question.trim();
  if (noteTitle(question) !== oneLine(question)) {
    parts.push(
      question
        .split("\n")
        .map((line) => (line.trim() ? `> ${line.trim()}` : ">"))
        .join("\n"),
    );
  }
  parts.push(kept.answer.trim());
  if (kept.sources && kept.sources.length > 0) {
    parts.push("Źródła:");
    parts.push(kept.sources.map(sourceLine).join("\n"));
  }
  return parts.join("\n\n");
}

/** Co powiedzieć po zachowaniu: w książce to notatka książki, w teczce zwykły tekst. */
function keptNotice(target: KeepTarget): string {
  return `Odpowiedź zachowana jako notatka w ${target.kind === "book" ? "książce" : "teczce"} „${target.shelf}”.`;
}

/**
 * Zakłada tekst z odpowiedzi i mówi o tym komunikatem, z którego da się go otworzyć. Zwraca identyfikator
 * notatki albo `null`, gdy biblioteka jej nie przyjęła (powód idzie do komunikatu).
 */
export function keepAnswer(kept: KeptAnswer, target: KeepTarget): string | null {
  const workId = newId();
  const role: WorkRole | undefined = target.kind === "book" ? "note" : undefined;
  const reason = sync().dispatch("work.created", {
    workId,
    revisionId: newId(),
    title: noteTitle(kept.question),
    shelf: target.shelf,
    date: null,
    text: noteText(kept, formatDay(new Date().toISOString())),
    origin: "ai",
    note: `Odpowiedź ${kept.by} na ${kept.asked}`.slice(0, 1000),
    source: KEPT_ANSWER_SOURCE,
    ...(role ? { role } : {}),
  });
  if (reason) {
    sync().notify(reason);
    return null;
  }
  sync().notify({ text: keptNotice(target), action: { label: "Otwórz", run: () => go({ name: "work", workId }) }, key: workId });
  return workId;
}

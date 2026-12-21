import type { AnyDraftEvent, BlobRef, CaptureKind, EventType, OutlineItem, ShelfGoal, ShelfKind, WorkRole, WorkStatus } from "./events.ts";
import { CLIENT_EVENT_TYPES } from "./events.ts";
import { isIsoDate } from "./text.ts";

export interface Work {
  id: string;
  title: string;
  shelf: string;
  date: string | null;
  tags: string[];
  /** Bieżąca treść (Markdown). */
  text: string;
  headRevisionId: string;
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  trashed: boolean;
  source?: string;
  status?: WorkStatus;
  synopsis?: string;
  /** Miejsce w książce; brak oznacza rękopis. */
  role?: WorkRole;
  /** Ustawione, gdy dwa urządzenia zapisały różne wersje z tej samej podstawy. */
  conflict?: { revisionId: string; otherRevisionId: string };
}

export type CaptureStatus = "new" | "processing" | "ready" | "failed" | "filed" | "discarded";

export interface Capture {
  id: string;
  kind: CaptureKind;
  text: string;
  blobs: BlobRef[];
  status: CaptureStatus;
  error?: string;
  engine?: string;
  workId?: string;
  at: string;
  device: string;
}

export interface UsageMonth {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

/** Ustawienia zbioru. Zbiór bez ustawień też istnieje, dopóki ma choć jeden utwór. */
export interface Shelf {
  name: string;
  kind?: ShelfKind;
  description?: string;
  color?: string;
  outline?: OutlineItem[];
  goal?: ShelfGoal;
  author?: string;
  subtitle?: string;
  createdAt: string;
}

export interface Library {
  works: Record<string, Work>;
  shelves: Record<string, Shelf>;
  captures: Record<string, Capture>;
  /** Zużycie API w podziale na miesiące, klucz RRRR-MM. */
  usage: Record<string, UsageMonth>;
}

export function emptyLibrary(): Library {
  return { works: {}, shelves: {}, captures: {}, usage: {} };
}

const MAX_TEXT = 2_000_000;
const MAX_TITLE = 300;
const MAX_NOTE = 4000;
const KINDS: readonly string[] = ["book", "journal", "collection"];
const STATUSES: readonly string[] = ["idea", "draft", "revision", "done"];
const ROLES: readonly string[] = ["manuscript", "note", "cut"];

function shelfExists(lib: Library, name: string): boolean {
  return Boolean(lib.shelves[name]) || Object.values(lib.works).some((w) => w.shelf === name);
}

/**
 * Sprawdza, czy zdarzenie ma sens w danym stanie biblioteki.
 * Zwraca opis błędu po polsku albo null, gdy zdarzenie można dopisać.
 */
export function validate(lib: Library, event: AnyDraftEvent, fromClient: boolean): string | null {
  if (fromClient && !CLIENT_EVENT_TYPES.has(event.type as EventType)) {
    return `Zdarzenia „${event.type}” nie można wysłać z przeglądarki.`;
  }
  if (!event.id || !event.device || Number.isNaN(Date.parse(event.at))) {
    return "Zdarzenie nie ma identyfikatora, urządzenia albo poprawnej daty.";
  }
  const text = (event.payload as { text?: unknown }).text;
  if (text !== undefined && (typeof text !== "string" || text.length > MAX_TEXT)) {
    return "Tekst jest za długi albo ma zły format.";
  }
  switch (event.type) {
    case "work.created": {
      const p = event.payload;
      if (!p.workId || !p.revisionId) return "Brak identyfikatora utworu lub wersji.";
      if (lib.works[p.workId]) return "Utwór o tym identyfikatorze już istnieje.";
      if (typeof p.title !== "string" || p.title.length > MAX_TITLE) return "Zły tytuł.";
      if (typeof p.shelf !== "string" || p.shelf.length > MAX_TITLE) return "Zła półka.";
      if (p.date !== null && !isIsoDate(p.date)) return "Zła data utworu.";
      if (p.status !== undefined && !STATUSES.includes(p.status)) return "Nieznany etap pracy.";
      if (p.role !== undefined && !ROLES.includes(p.role)) return "Nieznane miejsce w książce.";
      return null;
    }
    case "work.revised": {
      const p = event.payload;
      if (!lib.works[p.workId]) return "Nie ma takiego utworu.";
      if (!p.revisionId) return "Brak identyfikatora wersji.";
      return null;
    }
    case "work.updated": {
      const p = event.payload;
      if (!lib.works[p.workId]) return "Nie ma takiego utworu.";
      if (p.title !== undefined && (typeof p.title !== "string" || p.title.length > MAX_TITLE)) return "Zły tytuł.";
      if (p.shelf !== undefined && (typeof p.shelf !== "string" || p.shelf.length > MAX_TITLE)) return "Zła półka.";
      if (p.date !== undefined && p.date !== null && !isIsoDate(p.date)) return "Zła data utworu.";
      if (p.tags !== undefined && !(Array.isArray(p.tags) && p.tags.every((t) => typeof t === "string"))) {
        return "Złe etykiety.";
      }
      if (p.status !== undefined && p.status !== null && !STATUSES.includes(p.status)) return "Nieznany etap pracy.";
      if (p.synopsis !== undefined && (typeof p.synopsis !== "string" || p.synopsis.length > MAX_NOTE)) return "Za długie streszczenie.";
      if (p.role !== undefined && !ROLES.includes(p.role)) return "Nieznane miejsce w książce.";
      return null;
    }
    case "shelf.set": {
      const p = event.payload;
      if (typeof p.shelf !== "string" || !p.shelf.trim() || p.shelf.length > MAX_TITLE) return "Zła nazwa zbioru.";
      if (p.kind !== undefined && !KINDS.includes(p.kind)) return "Nieznany rodzaj zbioru.";
      for (const field of [p.description, p.author, p.subtitle]) {
        if (field !== undefined && (typeof field !== "string" || field.length > MAX_NOTE)) return "Za długi opis zbioru.";
      }
      if (p.outline !== undefined) {
        if (!Array.isArray(p.outline) || p.outline.length > 5000) return "Zły konspekt.";
        for (const item of p.outline) {
          const ok =
            item !== null &&
            typeof item === "object" &&
            ("work" in item
              ? typeof item.work === "string"
              : typeof item.part === "string" && item.part.length <= MAX_TITLE && typeof item.id === "string");
          if (!ok) return "Zły konspekt.";
        }
      }
      if (p.goal !== undefined && p.goal !== null) {
        if (!Number.isFinite(p.goal.words) || p.goal.words <= 0) return "Zły cel.";
        if (p.goal.deadline !== null && !isIsoDate(p.goal.deadline)) return "Zły termin.";
      }
      return null;
    }
    case "shelf.renamed": {
      const p = event.payload;
      if (typeof p.to !== "string" || !p.to.trim() || p.to.length > MAX_TITLE) return "Zła nazwa zbioru.";
      if (!shelfExists(lib, p.from)) return "Nie ma takiego zbioru.";
      if (p.from !== p.to && shelfExists(lib, p.to)) return "Zbiór o tej nazwie już istnieje.";
      return null;
    }
    case "shelf.removed":
      if (Object.values(lib.works).some((w) => w.shelf === event.payload.shelf && !w.trashed)) {
        return "Zbiór nie jest pusty. Najpierw przenieś albo wyrzuć jego teksty.";
      }
      return null;
    case "work.trashed":
    case "work.untrashed":
    case "work.diverged":
    case "work.conflict-resolved":
    case "revision.labeled":
      return lib.works[event.payload.workId] ? null : "Nie ma takiego utworu.";
    case "capture.added": {
      const p = event.payload;
      if (!p.captureId) return "Brak identyfikatora zapisku.";
      if (lib.captures[p.captureId]) return "Zapisek o tym identyfikatorze już istnieje.";
      if (!["text", "photo", "audio"].includes(p.kind)) return "Nieznany rodzaj zapisku.";
      if (!Array.isArray(p.blobs) || p.blobs.some((b) => !/^[0-9a-f]{64}$/.test(b.sha))) return "Złe załączniki.";
      return null;
    }
    case "capture.filed":
      if (!lib.works[event.payload.workId]) return "Nie ma takiego utworu.";
      return lib.captures[event.payload.captureId] ? null : "Nie ma takiego zapisku.";
    case "capture.text-set":
    case "capture.processing":
    case "capture.transcribed":
    case "capture.failed":
    case "capture.discarded":
      return lib.captures[event.payload.captureId] ? null : "Nie ma takiego zapisku.";
    case "ai.used":
      return null;
    default:
      return "Nieznany rodzaj zdarzenia.";
  }
}

/**
 * Składa zdarzenie ze stanem. Nie zmienia przekazanego obiektu; nietknięte
 * utwory i zapiski pozostają tymi samymi obiektami, więc widoki Reacta
 * odświeżają tylko to, co się zmieniło.
 */
export function apply(lib: Library, event: AnyDraftEvent): Library {
  switch (event.type) {
    case "work.created": {
      const p = event.payload;
      const work: Work = {
        id: p.workId,
        title: p.title,
        shelf: p.shelf,
        date: p.date,
        tags: [],
        text: p.text,
        headRevisionId: p.revisionId,
        revisionCount: 1,
        createdAt: event.at,
        updatedAt: event.at,
        trashed: false,
        ...(p.source ? { source: p.source } : {}),
        ...(p.status ? { status: p.status } : {}),
        ...(p.role && p.role !== "manuscript" ? { role: p.role } : {}),
      };
      return { ...lib, works: { ...lib.works, [work.id]: work } };
    }
    case "work.revised": {
      const p = event.payload;
      return patchWork(lib, p.workId, (w) => ({
        ...w,
        text: p.text,
        headRevisionId: p.revisionId,
        revisionCount: w.revisionCount + 1,
        updatedAt: event.at > w.updatedAt ? event.at : w.updatedAt,
      }));
    }
    case "work.updated": {
      const p = event.payload;
      return patchWork(lib, p.workId, (w) => ({
        ...w,
        ...(p.title !== undefined ? { title: p.title } : {}),
        ...(p.shelf !== undefined ? { shelf: p.shelf } : {}),
        ...(p.date !== undefined ? { date: p.date } : {}),
        ...(p.tags !== undefined ? { tags: p.tags } : {}),
        ...(p.synopsis !== undefined ? { synopsis: p.synopsis } : {}),
        ...(p.status !== undefined ? { status: p.status ?? undefined } : {}),
        ...(p.role !== undefined ? { role: p.role === "manuscript" ? undefined : p.role } : {}),
      }));
    }
    case "shelf.set": {
      const { shelf: name, ...patch } = event.payload;
      const previous: Shelf = lib.shelves[name] ?? { name, createdAt: event.at };
      const next: Shelf = { ...previous };
      if (patch.kind !== undefined) next.kind = patch.kind;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.author !== undefined) next.author = patch.author;
      if (patch.subtitle !== undefined) next.subtitle = patch.subtitle;
      if (patch.outline !== undefined) next.outline = patch.outline;
      if (patch.color !== undefined) {
        if (patch.color === null) delete next.color;
        else next.color = patch.color;
      }
      if (patch.goal !== undefined) {
        if (patch.goal === null) delete next.goal;
        else next.goal = patch.goal;
      }
      return { ...lib, shelves: { ...lib.shelves, [name]: next } };
    }
    case "shelf.renamed": {
      const { from, to } = event.payload;
      if (from === to) return lib;
      const works: Record<string, Work> = {};
      for (const [id, work] of Object.entries(lib.works)) works[id] = work.shelf === from ? { ...work, shelf: to } : work;
      const { [from]: moved, ...rest } = lib.shelves;
      return { ...lib, works, shelves: moved ? { ...rest, [to]: { ...moved, name: to } } : rest };
    }
    case "shelf.removed": {
      const { [event.payload.shelf]: _removed, ...rest } = lib.shelves;
      return { ...lib, shelves: rest };
    }
    case "work.trashed":
      return patchWork(lib, event.payload.workId, (w) => ({ ...w, trashed: true }));
    case "work.untrashed":
      return patchWork(lib, event.payload.workId, (w) => ({ ...w, trashed: false }));
    case "work.diverged": {
      const { revisionId, otherRevisionId } = event.payload;
      return patchWork(lib, event.payload.workId, (w) => ({ ...w, conflict: { revisionId, otherRevisionId } }));
    }
    case "work.conflict-resolved":
      return patchWork(lib, event.payload.workId, (w) => {
        const { conflict: _conflict, ...rest } = w;
        return rest;
      });
    case "revision.labeled":
      return lib;
    case "capture.added": {
      const p = event.payload;
      const capture: Capture = {
        id: p.captureId,
        kind: p.kind,
        text: p.text,
        blobs: p.blobs,
        status: p.kind === "text" ? "ready" : "new",
        at: event.at,
        device: event.device,
      };
      return { ...lib, captures: { ...lib.captures, [capture.id]: capture } };
    }
    case "capture.text-set":
      return patchCapture(lib, event.payload.captureId, (c) => ({
        ...c,
        text: event.payload.text,
        status: c.status === "filed" || c.status === "discarded" ? c.status : "ready",
      }));
    case "capture.processing":
      return patchCapture(lib, event.payload.captureId, (c) =>
        c.status === "filed" || c.status === "discarded" ? c : { ...withoutError(c), status: "processing" },
      );
    case "capture.transcribed":
      return patchCapture(lib, event.payload.captureId, (c) => ({
        ...withoutError(c),
        text: event.payload.text,
        engine: event.payload.engine,
        status: c.status === "filed" || c.status === "discarded" ? c.status : "ready",
      }));
    case "capture.failed":
      return patchCapture(lib, event.payload.captureId, (c) =>
        c.status === "filed" || c.status === "discarded" ? c : { ...c, status: "failed", error: event.payload.error },
      );
    case "capture.filed":
      return patchCapture(lib, event.payload.captureId, (c) => ({
        ...c,
        status: "filed",
        workId: event.payload.workId,
      }));
    case "capture.discarded":
      return patchCapture(lib, event.payload.captureId, (c) => ({ ...c, status: "discarded" }));
    case "ai.used": {
      const p = event.payload;
      const month = event.at.slice(0, 7);
      const prev = lib.usage[month] ?? { costUsd: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
      return {
        ...lib,
        usage: {
          ...lib.usage,
          [month]: {
            costUsd: prev.costUsd + p.costUsd,
            inputTokens: prev.inputTokens + p.inputTokens + p.cacheReadTokens + p.cacheWriteTokens,
            outputTokens: prev.outputTokens + p.outputTokens,
            calls: prev.calls + 1,
          },
        },
      };
    }
    default:
      // Zdarzenie z nowszej wersji programu: starsza przeglądarka je pomija, zamiast się wysypać.
      return lib;
  }
}

function withoutError(c: Capture): Capture {
  const { error: _error, ...rest } = c;
  return rest;
}

function patchWork(lib: Library, id: string, fn: (w: Work) => Work): Library {
  const work = lib.works[id];
  if (!work) return lib;
  return { ...lib, works: { ...lib.works, [id]: fn(work) } };
}

function patchCapture(lib: Library, id: string, fn: (c: Capture) => Capture): Library {
  const capture = lib.captures[id];
  if (!capture) return lib;
  return { ...lib, captures: { ...lib.captures, [id]: fn(capture) } };
}

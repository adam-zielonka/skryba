import type { AnyDraftEvent, BlobRef, CaptureKind, EventType } from "./events.ts";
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

export interface Library {
  works: Record<string, Work>;
  captures: Record<string, Capture>;
  /** Zużycie API w podziale na miesiące, klucz RRRR-MM. */
  usage: Record<string, UsageMonth>;
}

export function emptyLibrary(): Library {
  return { works: {}, captures: {}, usage: {} };
}

const MAX_TEXT = 2_000_000;
const MAX_TITLE = 300;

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
      return null;
    }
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
      }));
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

/** Półki w kolejności alfabetycznej, z liczbą utworów poza koszem. */
export function shelves(lib: Library): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const w of Object.values(lib.works)) {
    if (w.trashed) continue;
    counts.set(w.shelf, (counts.get(w.shelf) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, "pl"));
}

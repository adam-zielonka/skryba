import { type EventPayloads, type EventType, type ShelfKind, type WorkRole, newId } from "@skryba/core";
import { sync } from "../sync.ts";

/** Dzisiejsza data w strefie urządzenia, RRRR-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Wysyła zdarzenie; przy odmowie pokazuje powód i zwraca false. */
export function act<T extends EventType>(type: T, payload: EventPayloads[T]): boolean {
  const reason = sync().dispatch(type, payload);
  if (reason) sync().notify(reason);
  return !reason;
}

export interface NewWork {
  title?: string;
  text?: string;
  /** Wpis dziennika dostaje datę; rozdział książki i luźny tekst jej nie potrzebują. */
  date?: string | null;
  role?: WorkRole;
}

export function createWork(shelf: string, options: NewWork = {}): string | null {
  const workId = newId();
  const ok = act("work.created", {
    workId,
    revisionId: newId(),
    title: options.title ?? "",
    shelf,
    date: options.date ?? null,
    text: options.text ?? "",
    origin: "editor",
    ...(options.role && options.role !== "manuscript" ? { role: options.role } : {}),
  });
  return ok ? workId : null;
}

export function createShelf(name: string, kind: ShelfKind, extra: { description?: string; color?: string } = {}): boolean {
  return act("shelf.set", { shelf: name.trim(), kind, ...extra });
}

/** Przenosi teksty do innego zbioru; zwraca liczbę przeniesionych. */
export function moveWorks(workIds: string[], shelf: string): number {
  let moved = 0;
  for (const workId of workIds) if (act("work.updated", { workId, shelf, role: "manuscript" })) moved++;
  return moved;
}

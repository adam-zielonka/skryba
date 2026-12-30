import { type CardKind, type EventPayloads, type EventType, type ShelfKind, type WorkRole, entryOf, isBlankWork, newId, onTimeline } from "@skryba/core";
import { sync } from "../sync.ts";
import { currentRoute, isOverlay } from "./router.ts";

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

/**
 * Otwarty edytor trzyma ostatnie zdania u siebie, dopóki autor nie przestanie pisać. To, co potrzebuje
 * całej biblioteki naraz (kopia do pliku, wgranie plików), prosi go najpierw o zapis.
 */
const savers = new Set<() => void>();

/** Zgłasza zapis, o który można poprosić z zewnątrz; zwraca funkcję, która zgłoszenie wycofuje. */
export function onSaveRequest(save: () => void): () => void {
  savers.add(save);
  return () => {
    savers.delete(save);
  };
}

/** Zapisuje to, co czeka w otwartych edytorach, zanim biblioteka zostanie odczytana w całości. */
export function saveOpenWork(): void {
  for (const save of savers) save();
}

export interface NewWork {
  title?: string;
  text?: string;
  /** Wpis dziennika dostaje datę; rozdział książki i luźny tekst jej nie potrzebują. */
  date?: string | null;
  role?: WorkRole;
  /** Karta postaci albo miejsca: notatka książki, która mówi, o kim albo o czym jest. */
  card?: CardKind;
  /** Zakładka teczki, w której tekst ma stanąć: ta, którą autor miał otwartą. */
  tab?: string;
  /**
   * Treść początkowa, którą autor sam wybrał (szablon wpisu, pytanie na dziś), a nie napisał: statystyki
   * jej nie liczą, kursor staje w `cursor`, a o wpisie zostawionym bez zmian mówi komunikat `unchanged`.
   */
  seed?: { cursor: number; unchanged: string };
}

/**
 * Teksty założone w tej karcie jako puste. Kliknięcie „nowy wpis” od razu tworzy utwór, żeby było
 * gdzie pisać; jeśli autor wyjdzie, nie napisawszy ani słowa, taki utwór nie powinien zostać.
 */
const untouched = new Set<string>();

/**
 * Wpisy założone w tej karcie z treścią początkową (szablon, pytanie na dziś). Taki wpis ma treść, więc sam nie znika
 * nigdy: reguła o pustym tekście go nie dotyczy. Zostawiony bez jednej zmiany dostaje tylko komunikat
 * z działaniem „Wyrzuć do kosza”, a w koszu jest widoczny i da się go przywrócić.
 */
const seeded = new Map<string, { text: string; unchanged: string }>();

/** Miejsca, w których ma stanąć kursor w tekstach założonych przed chwilą; każde służy raz. */
const starts = new Map<string, number>();

/** Gdzie zacząć pisanie w świeżo założonym tekście; `null`, gdy tekst otwiera się zwyczajnie. */
export function takeStart(workId: string): number | null {
  const start = starts.get(workId);
  starts.delete(workId);
  return start ?? null;
}

/** Tekst jest dokładnie tym, co autor dostał na początek: nic nie dopisał, nie nazwał, nie ma historii. */
function unchangedSeed(workId: string, text: string): boolean {
  const work = entryOf(sync().getState().library.works, workId);
  return work !== undefined && !work.trashed && work.text === text && !work.title && work.revisionCount === 1;
}

/**
 * Po wyjściu z edytora: świeżo założony tekst, w którym nic nie powstało, trafia do kosza
 * (a kosz pustych utworów nie pokazuje). Ustawienia i statystyki otwarte nad tekstem to nie wyjście.
 * Wpis z treścią początkową zostaje; gdy autor nic w nim nie zmienił, komunikat pozwala go wyrzucić jednym ruchem.
 */
export function dropIfUntouched(workId: string): void {
  if (!untouched.has(workId) && !seeded.has(workId)) return;
  const route = currentRoute();
  if (isOverlay(route) || (route.name === "work" && route.workId === workId)) return;
  const seed = seeded.get(workId);
  seeded.delete(workId);
  if (seed) {
    if (!unchangedSeed(workId, seed.text)) return;
    sync().notify({
      text: seed.unchanged,
      action: {
        label: "Wyrzuć do kosza",
        // Komunikat wisi kilka sekund: wpis, w którym tymczasem coś powstało, zostaje.
        run: () => void (unchangedSeed(workId, seed.text) ? act("work.trashed", { workId }) : sync().notify("W tym wpisie coś już powstało, więc zostaje.")),
      },
    });
    return;
  }
  untouched.delete(workId);
  const library = sync().getState().library;
  const work = entryOf(library.works, workId);
  // Warunek idzie ze zdarzeniem: jeśli tekst dostał tymczasem treść na innym urządzeniu, zostaje.
  // Rozdział postawiony na osi czasu też zostaje: autor coś już o nim powiedział, choć sam tekst jest pusty.
  if (work && !work.trashed && isBlankWork(work) && !onTimeline(library, work)) sync().dispatch("work.trashed", { workId, ifBlank: true });
}

export function createWork(shelf: string, options: NewWork = {}): string | null {
  const workId = newId();
  // Szablon z samych odstępów niczego do wpisu nie wnosi: taki wpis jest pusty i podlega regule o pustym.
  const seed = options.seed && options.text?.trim() ? options.seed : null;
  const ok = act("work.created", {
    workId,
    revisionId: newId(),
    title: options.title ?? "",
    shelf,
    date: options.date ?? null,
    text: options.text ?? "",
    origin: "editor",
    ...(options.role && options.role !== "manuscript" ? { role: options.role } : {}),
    ...(options.card ? { card: options.card } : {}),
    ...(options.tab ? { tab: options.tab } : {}),
    ...(seed ? { prefilled: true } : {}),
  });
  if (ok && !options.title?.trim() && !options.text?.trim()) untouched.add(workId);
  if (ok && seed) {
    seeded.set(workId, { text: options.text ?? "", unchanged: seed.unchanged });
    starts.set(workId, seed.cursor);
  }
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

/** Stawia teksty w zakładce teczki albo zdejmuje je z zakładki (`null`); zwraca liczbę zmienionych. */
export function setWorksTab(workIds: readonly string[], tab: string | null): number {
  let moved = 0;
  for (const workId of workIds) if (act("work.updated", { workId, tab })) moved++;
  return moved;
}

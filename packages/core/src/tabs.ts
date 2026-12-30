import { MAX_TABS, MAX_TAB_NAME, type ShelfTab } from "./events.ts";
import { type Library, type Shelf, type Work, entryOf } from "./state.ts";
import { fold } from "./text.ts";

/**
 * Zakładki teczki: autor dzieli teksty jednego zbioru na kilka nazwanych grup („Urodzinowe”, „Święta”
 * i „Noworoczne” w teczce „Życzenia”). Lista zakładek leży przy zbiorze (`tabs` w `shelf.set`), a tekst
 * wskazuje swoją identyfikatorem (`tab`), więc zmiana nazwy albo kolejności zakładek nie rusza tekstów.
 * Tekst ma najwyżej jedną zakładkę; bez niej stoi w zbiorze jak dotąd.
 */

/** Nazwa zakładki w postaci, w jakiej trzyma ją biblioteka: jeden wiersz, bez odstępów na brzegach. */
export const tabLine = (name: string): string => name.replace(/\s+/g, " ").trim();

const NO_TABS: readonly ShelfTab[] = [];

/** Zakładki zbioru w kolejności autora; zbiór bez ustawień nie ma żadnej. */
export function tabsOf(meta: Pick<Shelf, "tabs"> | undefined): readonly ShelfTab[] {
  return meta?.tabs ?? NO_TABS;
}

/**
 * Zakładka tekstu, o ile zbiór ją ma. Tekst przeniesiony do innego zbioru i tekst, którego zakładkę autor
 * usunął, stoją bez zakładki, ale wskazanie zostaje przy nich: wraca razem z tekstem albo z zakładką.
 */
export function tabOf(work: Pick<Work, "tab">, tabs: readonly ShelfTab[]): ShelfTab | undefined {
  return work.tab === undefined ? undefined : tabs.find((tab) => tab.id === work.tab);
}

/** Zakładka tekstu w jego zbiorze, prosto z biblioteki: dla plików i miejsc, które nie mają widoku zbioru. */
export function tabOfWork(lib: Library, work: Pick<Work, "tab" | "shelf">): ShelfTab | undefined {
  return work.tab === undefined ? undefined : tabOf(work, tabsOf(entryOf(lib.shelves, work.shelf)));
}

/** Zakładka o tej nazwie; wielkość liter, polskie znaki i odstępy nie robią z niej innej. */
export function tabNamed(tabs: readonly ShelfTab[], name: string): ShelfTab | undefined {
  const key = fold(tabLine(name));
  return key ? tabs.find((tab) => fold(tab.name) === key) : undefined;
}

/** Ile tekstów stoi w każdej zakładce (klucz to identyfikator) i ile poza wszystkimi (`loose`). */
export function tabCounts(works: Iterable<Pick<Work, "tab">>, tabs: readonly ShelfTab[]): { counts: Map<string, number>; loose: number } {
  const counts = new Map<string, number>(tabs.map((tab) => [tab.id, 0]));
  let loose = 0;
  for (const work of works) {
    const count = work.tab === undefined ? undefined : counts.get(work.tab);
    if (count === undefined) loose++;
    else counts.set(work.tab as string, count + 1);
  }
  return { counts, loose };
}

/**
 * Zakładki ze spisu kopii biblioteki albo z innego pliku, który mógł poprawić człowiek: pozycja bez nazwy,
 * z nazwą dłuższą, niż przyjmuje biblioteka, albo z identyfikatorem, którego ta nie przyjmie, jest pomijana,
 * bo odmowa zabrałaby razem z nią wszystkie ustawienia zbioru.
 */
export function tabsFrom(value: unknown): ShelfTab[] {
  if (!Array.isArray(value)) return [];
  const items: ShelfTab[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (items.length >= MAX_TABS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { id?: unknown; name?: unknown };
    if (typeof item.id !== "string" || !item.id || item.id.length > 200 || item.id in Object.prototype || ids.has(item.id)) continue;
    if (typeof item.name !== "string" || item.name.length > MAX_TAB_NAME) continue;
    const name = tabLine(item.name);
    if (!name) continue;
    ids.add(item.id);
    items.push({ id: item.id, name });
  }
  return items;
}

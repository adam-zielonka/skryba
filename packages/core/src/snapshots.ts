/**
 * Migawka książki: zapis tego, z których wersji rozdziałów składał się rękopis w jednej chwili
 * (`snapshot.taken`). Tu jest wszystko, co da się o niej powiedzieć bez serwera: pozycje nowej migawki,
 * lista migawek książki, co zmieniło się od tamtej chwili i materiał do złożenia w plik. Treść dawnych
 * wersji leży w historii na serwerze; kto ją pobrał, podaje ją tym funkcjom.
 */
import type { SnapshotItem } from "./events.ts";
import type { BookChapter, BookSource } from "./manuscript.ts";
import { bookPages } from "./pages.ts";
import { manuscript } from "./shelves.ts";
import { type BookSnapshot, type Library, type Work, entryOf } from "./state.ts";
import { wordsOf } from "./text.ts";

/** Rozdział w migawce: wskazana wersja, ówczesny tytuł i liczba słów. */
export type SnapshotChapter = Extract<SnapshotItem, { work: string }>;

/**
 * Odcisk treści: krótki napis, który dla tej samej treści jest zawsze ten sam. Nie jest zabezpieczeniem;
 * mówi tylko, bez pobierania dawnej wersji, czy rozdział ma dziś tę samą treść co w migawce.
 * Zapisany w dzienniku zostaje tam na zawsze, więc sposobu liczenia nie wolno zmienić.
 */
export function textDigest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (value: number) => (value >>> 0).toString(16).padStart(8, "0");
  return `${text.length.toString(36)}-${hex(h2)}${hex(h1)}`;
}

const digests = new WeakMap<object, string>();

/** Odcisk bieżącej treści tekstu, liczony raz dla danej wersji (jak `wordsOf`). */
function digestOf(work: { text: string }): string {
  let digest = digests.get(work);
  if (digest === undefined) {
    digest = textDigest(work.text);
    digests.set(work, digest);
  }
  return digest;
}

/** Pozycje migawki dla książki takiej, jaka jest teraz: rękopis w kolejności konspektu, z nagłówkami części. */
export function snapshotItems(lib: Library, shelf: string): SnapshotItem[] {
  return manuscript(lib, shelf).items.map((item) =>
    item.type === "part"
      ? { part: item.title, id: item.id }
      : { work: item.work.id, revision: item.work.headRevisionId, title: item.work.title, words: wordsOf(item.work), digest: digestOf(item.work) },
  );
}

/** Migawki książki, od najnowszej; zdjętych z listy tu nie ma. */
export function snapshotsOf(lib: Library, shelf: string): BookSnapshot[] {
  return Object.values(lib.snapshots)
    .filter((snapshot) => snapshot.shelf === shelf && !snapshot.removed)
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export interface SnapshotPlace {
  item: SnapshotChapter;
  /** Numer rozdziału w migawce, liczony przez całą książkę. */
  number: number;
  /** Nagłówek części, pod którym rozdział stał; `null` przed pierwszym nagłówkiem. */
  part: { id: string; title: string } | null;
}

/** Rozdziały migawki po kolei, każdy ze swoim numerem i częścią. */
export function snapshotChapters(snapshot: BookSnapshot): SnapshotPlace[] {
  const places: SnapshotPlace[] = [];
  let part: SnapshotPlace["part"] = null;
  for (const item of snapshot.items) {
    if ("work" in item) places.push({ item, number: places.length + 1, part });
    else part = { id: item.id, title: item.part };
  }
  return places;
}

/**
 * Treść rozdziału z migawki, jeśli ma ją kopia biblioteki na urządzeniu: rozdział stoi dziś na tej samej
 * wersji albo ma tę samą treść pod inną (np. po przywróceniu). W przeciwnym razie trzeba ją pobrać z historii.
 */
export function snapshotTextHere(lib: Library, item: SnapshotChapter): string | null {
  const work = entryOf(lib.works, item.work);
  if (!work) return null;
  if (work.headRevisionId === item.revision) return work.text;
  return item.digest !== undefined && digestOf(work) === item.digest ? work.text : null;
}

/** Gdzie jest dziś rozdział, którego nie ma już w rękopisie. */
export type RemovedWhere = "trash" | "note" | "cut" | "elsewhere" | "gone";

export interface SnapshotChanges {
  /** Rozdziały, których w migawce nie było, w kolejności rękopisu. */
  added: { work: Work; number: number; words: number }[];
  /** Rozdziały z migawki, których w rękopisie już nie ma. */
  removed: { item: SnapshotChapter; number: number; where: RemovedWhere; work?: Work }[];
  /** Rozdziały ze zmienioną treścią; `words` to zmiana liczby słów. */
  edited: { work: Work; item: SnapshotChapter; number: number; words: number }[];
  /**
   * Rozdziały, które stoją dziś gdzie indziej: w innej kolejności względem pozostałych (`order`) albo pod
   * innym nagłówkiem części (`part`). Numery są z migawki (`from`) i z dzisiejszego rękopisu (`to`).
   */
  moved: { work: Work; from: number; to: number; order: boolean; part?: { from: string | null; to: string | null } }[];
  /** Rozdziały ze zmienionym tytułem. */
  renamed: { work: Work; number: number; from: string }[];
  /** Nagłówki części: dodane, usunięte i przemianowane. */
  parts: { added: string[]; removed: string[]; renamed: { from: string; to: string }[] };
  /** Słowa rękopisu dziś minus słowa migawki. */
  words: number;
  /** Rękopis jest dziś taki sam jak w migawce. */
  same: boolean;
}

/**
 * Indeksy najdłuższego rosnącego podciągu: rozdziały, które zachowały kolejność względem siebie.
 * Pozostałe to najmniejsza liczba rozdziałów, jaką trzeba było przestawić.
 */
function steady(sequence: number[]): Set<number> {
  /** `tails[k]`: indeks ostatniego wyrazu najlepszego dotąd podciągu długości `k + 1`. */
  const tails: number[] = [];
  const previous: number[] = [];
  for (let index = 0; index < sequence.length; index++) {
    const value = sequence[index] as number;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((sequence[tails[middle] as number] as number) < value) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? (tails[low - 1] as number) : -1;
    tails[low] = index;
  }
  const kept = new Set<number>();
  for (let index = tails.length > 0 ? (tails[tails.length - 1] as number) : -1; index >= 0; index = previous[index] as number) kept.add(index);
  return kept;
}

/**
 * Co zmieniło się w rękopisie od migawki: rozdziały dodane, usunięte, przestawione i ze zmienioną treścią.
 * Liczy się z kopii biblioteki na urządzeniu, bez pobierania dawnych wersji. Zmieniona treść to inna wersja
 * o innym odcisku; rozdział przywrócony do wersji z migawki nie jest „zmieniony”.
 */
export function snapshotChanges(lib: Library, snapshot: BookSnapshot): SnapshotChanges {
  const book = manuscript(lib, snapshot.shelf);
  const then = snapshotChapters(snapshot);
  const thenById = new Map(then.map((place) => [place.item.work, place]));
  const nowParts = new Map<string, string>();
  for (const item of book.items) if (item.type === "part") nowParts.set(item.id, item.title);
  const thenParts = new Map<string, string>();
  for (const item of snapshot.items) if (!("work" in item)) thenParts.set(item.id, item.part);

  const changes: SnapshotChanges = { added: [], removed: [], edited: [], moved: [], renamed: [], parts: { added: [], removed: [], renamed: [] }, words: book.words - snapshot.words, same: false };

  /** Część rozdziału dziś, liczona tylko z nagłówków, które były też w migawce. */
  const partNow = new Map<string, string | null>();
  const numberNow = new Map<string, number>();
  let part: string | null = null;
  for (const item of book.items) {
    if (item.type === "part") {
      if (thenParts.has(item.id)) part = item.id;
      continue;
    }
    partNow.set(item.work.id, part);
    numberNow.set(item.work.id, item.number);
    if (!thenById.has(item.work.id)) changes.added.push({ work: item.work, number: item.number, words: wordsOf(item.work) });
  }

  /** Kolejność rozdziałów wspólnych: dla każdego z migawki jego dzisiejszy numer. */
  const common = then.filter((place) => numberNow.has(place.item.work));
  const inOrder = steady(common.map((place) => numberNow.get(place.item.work) as number));
  let partThen: string | null = null;
  let seen = 0;
  for (const item of snapshot.items) {
    if (!("work" in item)) {
      if (nowParts.has(item.id)) partThen = item.id;
      continue;
    }
    const place = thenById.get(item.work) as SnapshotPlace;
    const to = numberNow.get(item.work);
    const work = entryOf(lib.works, item.work);
    if (to === undefined || !work) {
      const where: RemovedWhere = !work ? "gone" : work.trashed ? "trash" : work.shelf !== snapshot.shelf ? "elsewhere" : work.role === "note" ? "note" : work.role === "cut" ? "cut" : "gone";
      changes.removed.push({ item, number: place.number, where, ...(work ? { work } : {}) });
      continue;
    }
    const order = !inOrder.has(seen++);
    const toPart = partNow.get(item.work) ?? null;
    const moved = partThen !== toPart;
    if (order || moved) {
      changes.moved.push({
        work,
        from: place.number,
        to,
        order,
        ...(moved ? { part: { from: partThen === null ? null : (thenParts.get(partThen) ?? ""), to: toPart === null ? null : (nowParts.get(toPart) ?? "") } } : {}),
      });
    }
    if (work.headRevisionId !== item.revision && (item.digest === undefined || item.digest !== digestOf(work))) {
      changes.edited.push({ work, item, number: to, words: wordsOf(work) - item.words });
    }
    if (work.title !== item.title) changes.renamed.push({ work, number: to, from: item.title });
  }
  changes.moved.sort((a, b) => a.to - b.to);
  changes.edited.sort((a, b) => a.number - b.number);
  changes.renamed.sort((a, b) => a.number - b.number);

  for (const [id, title] of nowParts) {
    const before = thenParts.get(id);
    if (before === undefined) changes.parts.added.push(title);
    else if (before !== title) changes.parts.renamed.push({ from: before, to: title });
  }
  for (const [id, title] of thenParts) if (!nowParts.has(id)) changes.parts.removed.push(title);

  changes.same =
    changes.added.length + changes.removed.length + changes.edited.length + changes.moved.length + changes.renamed.length + changes.parts.added.length + changes.parts.removed.length + changes.parts.renamed.length === 0;
  return changes;
}

/**
 * Migawka jako materiał do złożenia w plik: tamte wersje rozdziałów, w tamtej kolejności, pod tamtymi
 * tytułami i nagłówkami części. `texts` to treść wersji wskazanych przez migawkę, według identyfikatora
 * tekstu. Puste rozdziały i części bez rozdziału są pomijane, tak jak przy składaniu książki.
 */
export function snapshotSource(snapshot: BookSnapshot, texts: ReadonlyMap<string, string>): BookSource {
  return { ...snapshotFront(snapshot), chapters: snapshotBody(snapshot, texts) };
}

/**
 * To, co w pliku z migawki stoi poza rozdziałami: tytuł książki z tamtej chwili, podtytuł, autor i strony
 * dodatkowe (dedykacja, motto, posłowie, nota o autorze), które książka wtedy miała.
 */
export function snapshotFront(snapshot: BookSnapshot): Omit<BookSource, "chapters"> {
  return {
    title: snapshot.title,
    ...(snapshot.subtitle ? { subtitle: snapshot.subtitle } : {}),
    ...(snapshot.author ? { author: snapshot.author } : {}),
    ...bookPages(snapshot),
  };
}

function snapshotBody(snapshot: BookSnapshot, texts: ReadonlyMap<string, string>): BookChapter[] {
  const chapters: BookChapter[] = [];
  for (const item of snapshot.items) {
    if (!("work" in item)) {
      chapters.push({ part: item.part, title: "", text: "" });
      continue;
    }
    const text = texts.get(item.work) ?? "";
    if (text.trim()) chapters.push({ title: item.title, text });
  }
  return chapters.filter((chapter, index) => chapter.part === undefined || (chapters[index + 1] !== undefined && chapters[index + 1]?.part === undefined));
}

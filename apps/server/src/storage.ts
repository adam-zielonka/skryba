import type { AttachmentKind, AttachmentState, BookSnapshot, Capture, Shelf, StorageReport, Work } from "@skryba/core";
import { ATTACHMENT_KINDS, ATTACHMENT_STATES, BLOB_LINK, IMAGE_LINK, bookPages } from "@skryba/core";
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

/**
 * Dwa zapisy pliku w treści: adres załącznika, pod którym import dziennika wstawia zdjęcia do wpisów
 * (`scripts/import.ts`), i obraz wstawiony w edytorze (`packages/core/src/markup.ts`).
 */
const LINKS = [BLOB_LINK, IMAGE_LINK];
const SHA = /^[0-9a-f]{64}/;
const NONE: readonly string[] = [];

/** Załączniki, do których prowadzi odnośnik w tej treści. Liniowo: treść bywa długa, a liczy się przy pytaniu. */
export function linkedBlobs(text: string): readonly string[] {
  let found: string[] | null = null;
  for (const link of LINKS) {
    for (let at = text.indexOf(link); at >= 0; at = text.indexOf(link, at + link.length)) {
      const sha = SHA.exec(text.slice(at + link.length, at + link.length + 64))?.[0];
      if (sha) (found ??= []).push(sha);
    }
  }
  return found ?? NONE;
}

export function kindOfBlob(mime: string): AttachmentKind {
  if (mime.startsWith("image/")) return "photo";
  // Przeglądarka nagrywa dźwięk także do pliku, który sama nazywa filmem (`video/webm`, `video/mp4`).
  if (mime.startsWith("audio/") || mime.startsWith("video/")) return "recording";
  return "other";
}

/**
 * Co się stało z zapiskiem z punktu widzenia jego plików. Zapisek, który czeka w Zebranych, czeka także wtedy,
 * gdy był już raz odłożony (odrzucony na drugim urządzeniu i przywrócony). Zapisek z `workId` jest oryginałem
 * tekstu bez względu na stan: odrzucony tuż po odłożeniu dalej nim jest (`sourcesOf` w `packages/core`).
 */
export function stateOfCapture(capture: Pick<Capture, "status" | "workId">): AttachmentState {
  if (capture.status !== "filed" && capture.status !== "discarded") return "waiting";
  return capture.workId ? "filed" : "discarded";
}

const RANK = new Map(ATTACHMENT_STATES.map((state, index) => [state, index] as const));
const firstOf = (a: AttachmentState | undefined, b: AttachmentState): AttachmentState =>
  a !== undefined && (RANK.get(a) ?? 0) <= (RANK.get(b) ?? 0) ? a : b;

/**
 * Sprawozdanie o zajętości (`GET /api/storage`). Ma odpowiadać od razu także przy dużej bibliotece, więc nie
 * czyta dziennika: zapiski i teksty bierze ze stanu, który serwer i tak trzyma w pamięci, załączniki z tabeli
 * w bazie, a rozmiar bazy z dysku. Odnośników w treści szuka raz dla każdej wersji tekstu: `apply` zostawia
 * nietknięte teksty i zapiski tymi samymi obiektami, więc następne pytanie czyta tylko to, co się zmieniło.
 *
 * Stan „bez wskazania” (`loose`) znaczy tyle, że do pliku nie prowadzi dziś żaden zapisek, bieżąca treść ani
 * okładka książki. Starszych wersji tekstów to sprawozdanie nie sprawdza: do tego trzeba przeczytać cały
 * dziennik. Okładka zdjęta albo zastąpiona inną zostaje więc na dysku jako plik bez wskazania, chyba że
 * pamięta ją migawka książki (`BookSnapshot.cover`): wtedy dalej liczy się jako okładka.
 */
export function storageReporter(engine: Engine, store: Store): () => StorageReport {
  const seen = new WeakMap<object, readonly string[]>();
  const once = <T extends object>(entry: T, read: (entry: T) => string): readonly string[] => {
    let links = seen.get(entry);
    if (links === undefined) {
      links = linkedBlobs(read(entry));
      seen.set(entry, links);
    }
    return links;
  };
  const linksOf = (entry: Work | Capture) => once(entry, ({ text }) => text);
  /** Obrazy ze stron dodatkowych książki (dedykacja, posłowie), dzisiejszych albo zapamiętanych w migawce. */
  const pagesOf = (book: Shelf | BookSnapshot) => once(book, (entry) => Object.values(bookPages(entry)).join("\n"));

  return () => {
    const { works, captures, shelves, snapshots } = engine.state;
    const states = new Map<string, AttachmentState>();
    const mark = (sha: string, state: AttachmentState) => states.set(sha, firstOf(states.get(sha), state));
    for (const capture of Object.values(captures)) {
      const state = stateOfCapture(capture);
      for (const blob of capture.blobs) mark(blob.sha, state);
      for (const sha of linksOf(capture)) mark(sha, "text");
    }
    for (const work of Object.values(works)) for (const sha of linksOf(work)) mark(sha, "text");
    for (const shelf of Object.values(shelves)) {
      for (const sha of pagesOf(shelf)) mark(sha, "text");
      if (shelf.cover) mark(shelf.cover.sha, "cover");
    }
    // Migawka książki pamięta okładkę z tamtej chwili, także zdjęta z listy (da się ją przywrócić):
    // plik okładki, którą książka potem wymieniła, dalej jest potrzebny do pliku złożonego z migawki.
    for (const snapshot of Object.values(snapshots)) {
      for (const sha of pagesOf(snapshot)) mark(sha, "text");
      if (snapshot.cover) mark(snapshot.cover.sha, "cover");
    }

    const shares = new Map<string, { kind: AttachmentKind; state: AttachmentState; files: number; bytes: number }>();
    const known = new Set<string>();
    for (const blob of store.blobSizes()) {
      known.add(blob.sha);
      const kind = kindOfBlob(blob.mime);
      const state = states.get(blob.sha) ?? "loose";
      const key = `${kind} ${state}`;
      const share = shares.get(key) ?? { kind, state, files: 0, bytes: 0 };
      share.files++;
      share.bytes += blob.size;
      shares.set(key, share);
    }
    const order = (share: { kind: AttachmentKind; state: AttachmentState }) => ATTACHMENT_KINDS.indexOf(share.kind) * ATTACHMENT_STATES.length + ATTACHMENT_STATES.indexOf(share.state);
    return {
      log: store.logUsage(),
      attachments: [...shares.values()].sort((a, b) => order(a) - order(b)),
      files: store.blobFiles(known),
      disk: store.diskSpace(),
    };
  };
}

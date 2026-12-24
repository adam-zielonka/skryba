import { WORK_LINK, markupOf } from "./markup.ts";
import { type Library, type Work, entryOf } from "./state.ts";

/** Dokąd prowadzi odnośnik do tekstu: do tekstu, do tekstu w koszu albo donikąd. */
export type LinkTarget = { state: "ok"; work: Work } | { state: "trashed"; work: Work } | { state: "missing" };

/**
 * Tekst, do którego prowadzi odnośnik. Tekst w koszu nie jest celem, do którego da się przejść,
 * ale wciąż istnieje: autor ma się dowiedzieć, że wystarczy go przywrócić.
 */
export function linkTarget(works: Library["works"], workId: string): LinkTarget {
  const work = entryOf(works, workId);
  if (!work) return { state: "missing" };
  return work.trashed ? { state: "trashed", work } : { state: "ok", work };
}

/**
 * Teksty, które prowadzą odnośnikiem do `workId`, w kolejności tytułów. Liczy się też odnośnik w uwadze
 * na marginesie i w treści przypisu; odnośnik w kodzie jest zwykłym tekstem. Teksty w koszu i sam tekst
 * się nie liczą.
 */
export function linkingWorks(works: Library["works"], workId: string): Work[] {
  const found: Work[] = [];
  for (const work of Object.values(works)) {
    // Tani test przed czytaniem treści: większość tekstów nie ma żadnego odnośnika.
    if (work.trashed || work.id === workId || !work.text.includes(WORK_LINK)) continue;
    if (markupOf(work.text).links.some((link) => link.workId === workId)) found.push(work);
  }
  return found.sort((a, b) => a.title.localeCompare(b.title, "pl") || (a.id < b.id ? -1 : 1));
}

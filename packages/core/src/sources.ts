import type { Capture, Library } from "./state.ts";

/** Zapisek ze zdjęciem albo nagraniem, z którego powstał tekst albo jego część. */
export interface WorkSource {
  capture: Capture;
  /**
   * Zdjęcia obejmują też kartki innych wpisów. Pierwszy zapisek rozdzielonej serii zachowuje wszystkie
   * jej kartki, a wydzielony z niej dostaje całą serię, gdy nie wiadomo, które kartki są jego.
   */
  shared: boolean;
}

function samePages(a: Capture, b: Capture): boolean {
  return a.blobs.length === b.blobs.length && a.blobs.every((blob, index) => blob.sha === b.blobs[index]?.sha);
}

/**
 * Oryginały tekstu: zapiski ze zdjęciem albo nagraniem odłożone do tego tekstu (jako nowy tekst albo
 * dopisek), od najstarszego. Zapisek wpisany z klawiatury nie ma oryginału poza samym tekstem.
 *
 * Liczy się tekst, do którego zapisek trafił, nie jego obecny stan. Gdy jedno urządzenie odłożyło
 * zapisek, a drugie w tej samej chwili go odrzuciło, tekst już z niego powstał i kartka dalej jest jego
 * oryginałem, także po powrocie zapisku do „Zebranych”. Przestaje nim być dopiero, gdy autor odłoży
 * ten zapisek do innego tekstu.
 */
export function sourcesOf(lib: Library, workId: string): WorkSource[] {
  const all = Object.values(lib.captures);
  return all
    .filter((capture) => capture.workId === workId && capture.blobs.length > 0)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
    .map((capture) => {
      let shared = false;
      if (capture.kind === "photo" && capture.blobs.length > 1) {
        if (capture.from) {
          const series = Object.hasOwn(lib.captures, capture.from) ? lib.captures[capture.from] : undefined;
          shared = series !== undefined && samePages(capture, series);
        } else shared = all.some((other) => other.from === capture.id);
      }
      return { capture, shared };
    });
}

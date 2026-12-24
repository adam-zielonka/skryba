import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type BookImage, type BookSource, type PictureSource, bookImages } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { plural, pluralForm } from "../lib/history.ts";
import { loadBookImage } from "../lib/images.ts";

/**
 * Do tylu obrazów okno składania wczytuje je samo. Powyżej pyta: dziennik z kilku lat to setki zdjęć,
 * a autor mógł otworzyć okno po sam tekst, na telefonie i poza domem.
 */
export const AUTO_IMAGES = 24;

/** Tyle plików wczytuje się naraz. */
const PARALLEL = 3;

const NO_FILES: ReadonlyMap<string, BookImage> = new Map();

export interface BookPictures {
  /** Ile różnych obrazów pokaże złożony plik. */
  count: number;
  /** Ile z nich jest już wczytanych albo uznanych za niewczytane. */
  done: number;
  /** Trwa wczytywanie: pliki, które niosą obrazy, muszą na nie poczekać. */
  loading: boolean;
  /** Obrazów jest dużo i autor jeszcze nie kazał ich wczytać. */
  asking: boolean;
  /** Ilu obrazów nie udało się wczytać: w pliku zostanie po nich opis. */
  missing: number;
  /** Materiał do złożenia razem z plikami obrazów: z niego powstają pliki do pobrania. */
  source: BookSource;
  /** Materiał i adresy obrazów dla podglądu w oknie. */
  preview: { source: BookSource; addresses?: PictureSource };
  /** Autor każe wczytać obrazy, o które okno zapytało. */
  load(): void;
  /** Jeszcze raz te, których nie udało się wczytać. */
  retry(): void;
}

/**
 * Pliki obrazów dla składanej książki. Tekst niesie tylko skrót pliku, a złożony plik ma nieść sam obraz,
 * więc okno składania wczytuje je (z urządzenia, gdy jeszcze czekają na wysłanie, inaczej z serwera), zanim
 * cokolwiek da się pobrać. Podgląd dostaje je dopiero w komplecie: inaczej rysowałby się od nowa po każdym.
 */
export function useBookPictures(source: BookSource): BookPictures {
  const shas = useMemo(() => bookImages(source), [source]);
  const key = shas.join(" ");
  // Wynik dla każdego skrótu: plik albo `null`, gdy się nie udało. Żyje tyle, co okno.
  const results = useRef(new Map<string, BookImage | null>());
  const [, setArrived] = useState(0);
  const [allowed, setAllowed] = useState(false);
  const [round, setRound] = useState(0);
  const wanted = shas.length > 0 && (shas.length <= AUTO_IMAGES || allowed);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stoi za listą skrótów, a `round` każe spróbować ponownie
  useEffect(() => {
    if (!wanted) return;
    const todo = shas.filter((sha) => !results.current.has(sha));
    if (todo.length === 0) return;
    const control = new AbortController();
    let next = 0;
    const worker = async () => {
      while (!control.signal.aborted && next < todo.length) {
        const sha = todo[next++] as string;
        const image = await loadBookImage(sha, control.signal);
        // Okno zamknięte albo lista zmieniona w trakcie: przerwane wczytanie to nie jest brak pliku.
        if (control.signal.aborted) return;
        results.current.set(sha, image);
        setArrived((count) => count + 1);
      }
    };
    for (let index = 0; index < Math.min(PARALLEL, todo.length); index++) void worker();
    return () => control.abort();
  }, [key, wanted, round]);

  const done = wanted ? shas.filter((sha) => results.current.has(sha)).length : 0;
  const loading = wanted && done < shas.length;
  const ready = wanted && !loading;
  // biome-ignore lint/correctness/useExhaustiveDependencies: jak wyżej; wyniki zmieniają się tylko razem z `ready`
  const files = useMemo(() => {
    if (!ready) return NO_FILES;
    const loaded = new Map<string, BookImage>();
    for (const sha of shas) {
      const image = results.current.get(sha);
      if (image) loaded.set(sha, image);
    }
    return loaded.size > 0 ? loaded : NO_FILES;
  }, [ready, key]);
  const missing = ready ? shas.length - files.size : 0;

  // Podgląd pokazuje obrazy z pamięci, pod adresami na czas otwartego okna. Strona do pobrania niesie je w sobie,
  // ale to napis o jedną trzecią większy od plików, składany od nowa przy każdej zmianie ustawień.
  const [shown, setShown] = useState<{ files: ReadonlyMap<string, BookImage>; urls: ReadonlyMap<string, string> } | null>(null);
  useEffect(() => {
    if (files.size === 0 || typeof URL.createObjectURL !== "function") return setShown(null);
    const urls = new Map<string, string>();
    for (const [sha, image] of files) urls.set(sha, URL.createObjectURL(new Blob([image.data as Uint8Array<ArrayBuffer>], { type: image.mime })));
    setShown({ files, urls });
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [files]);

  const full = useMemo<BookSource>(() => (files.size > 0 ? { ...source, images: files } : source), [source, files]);
  const preview = useMemo<BookPictures["preview"]>(() => {
    if (files.size === 0) return { source };
    if (shown?.files === files) return { source: full, addresses: (sha) => shown.urls.get(sha) ?? null };
    // Przeglądarka bez adresów dla plików z pamięci: podgląd niesie obrazy w sobie, jak strona do pobrania.
    if (typeof URL.createObjectURL !== "function") return { source: full };
    // Adresy powstają tuż po plikach; przez ten jeden obrót podgląd zostaje bez obrazów.
    return { source };
  }, [source, full, files, shown]);

  return {
    count: shas.length,
    done,
    loading,
    asking: shas.length > 0 && !wanted,
    missing,
    source: full,
    preview,
    load: () => setAllowed(true),
    retry: () => {
      for (const [sha, image] of [...results.current]) if (image === null) results.current.delete(sha);
      setRound((count) => count + 1);
    },
  };
}

/** Co okno składania mówi o obrazach, zanim autor pobierze plik: że je wczytuje, że o nie pyta albo że któregoś brakuje. */
export function BookPicturesNote({ pictures }: { pictures: BookPictures }) {
  const { count, missing } = pictures;
  if (count === 0) return null;
  if (pictures.asking) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs leading-relaxed text-muted-foreground" data-testid="compile-images">
        <p className="min-w-48 flex-1">
          W tym pliku {pluralForm(count, "jest", "są", "jest")} {plural(count, "obraz", "obrazy", "obrazów")}. Żeby do niego {pluralForm(count, "trafił, trzeba go", "trafiły, trzeba je", "trafiły, trzeba je")} najpierw pobrać z serwera;
          bez tego {pluralForm(count, "zostanie po nim sam opis", "zostaną po nich same opisy", "zostaną po nich same opisy")}.
        </p>
        <Button variant="outline" size="sm" onClick={pictures.load}>
          Wczytaj obrazy
        </Button>
      </div>
    );
  }
  if (pictures.loading) {
    return (
      <p className="text-xs leading-relaxed text-muted-foreground" role="status" data-testid="compile-images">
        Wczytuję obrazy: {pictures.done} z {count}… EPUB, Word, druk i HTML poczekają, aż będą wszystkie.
      </p>
    );
  }
  if (missing === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs leading-relaxed text-warn" role="status" data-testid="compile-images">
      <p className="min-w-48 flex-1">
        Nie udało się wczytać {missing} {missing === 1 ? "obrazu" : "obrazów"}
        {count > missing ? ` z ${count}` : ""}: w pliku {missing === 1 ? "zostanie po nim sam opis" : "zostaną po nich same opisy"}, a po obrazie bez opisu nic. Pliki obrazów leżą na serwerze, więc sprawdź połączenie.
      </p>
      <Button variant="outline" size="sm" onClick={pictures.retry}>
        <RefreshCw data-icon="inline-start" /> Spróbuj ponownie
      </Button>
    </div>
  );
}

import { ImageOff, RefreshCw } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type Work, imagesOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type ImageState, type OpenImage, imageState, openImage, watchImages } from "../lib/images.ts";
import { IMAGE_NOTES } from "./editorImages.ts";

/** Stan pliku obrazu na tym urządzeniu, na bieżąco. */
export function useImageState(sha: string): ImageState {
  return useSyncExternalStore(watchImages, () => imageState(sha));
}

/**
 * Adres obrazu do pokazania: kopia z urządzenia, gdy plik jeszcze czeka na wysłanie, inaczej serwer.
 * `null`, dopóki adresu nie ma; `false`, gdy nie da się go podać (takiego pliku nie ma). `attempt` każe
 * zapytać jeszcze raz.
 */
function useImageUrl(sha: string, attempt = 0): string | null | false {
  const [url, setUrl] = useState<string | null | false>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` ponawia pytanie o ten sam plik
  useEffect(() => {
    let cancelled = false;
    let opened: OpenImage | null = null;
    setUrl(null);
    openImage(sha).then(
      (image) => {
        if (cancelled) return image.release();
        opened = image;
        setUrl(image.url);
      },
      () => {
        if (!cancelled) setUrl(false);
      },
    );
    return () => {
      cancelled = true;
      opened?.release();
    };
  }, [sha, attempt]);
  return url;
}

/**
 * Obraz z tekstu w podglądzie (`Blocks`): sam obraz, a gdy pliku nie da się wczytać, zdanie o tym
 * z ponowieniem i opis, żeby było wiadomo, czego brakuje. Opis jest tekstem zastępczym, nie podpisem.
 */
export function TextImage({ sha, alt }: { sha: string; alt: string }) {
  const [attempt, setAttempt] = useState(0);
  const url = useImageUrl(sha, attempt);
  const state = useImageState(sha);
  // Adres, którego nie udało się wczytać; ponowienie rysuje obraz od nowa i przeglądarka pyta o plik jeszcze raz.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = url === false || (url !== null && failedUrl === url);
  const retry = () => {
    setFailedUrl(null);
    setAttempt((count) => count + 1);
  };
  return (
    <figure className="text-image" data-state={failed ? "failed" : state}>
      {failed ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-left font-sans text-sm text-muted-foreground" role="status">
          <span className="min-w-48 flex-1">
            {IMAGE_NOTES.failed}
            {alt && <span className="mt-1 block text-foreground italic [overflow-wrap:anywhere]">Opis: {alt}</span>}
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            <RefreshCw data-icon="inline-start" /> {IMAGE_NOTES.retry}
          </Button>
        </div>
      ) : (
        url && <img src={url} alt={alt} decoding="async" onError={() => setFailedUrl(url)} />
      )}
      {!failed && state !== "sent" && <figcaption>{state === "waiting" ? IMAGE_NOTES.waiting : IMAGE_NOTES.refused}</figcaption>}
    </figure>
  );
}

/** Pierwszy obraz tekstu. Liczony raz na wersję tekstu: obiekt tekstu zmienia się razem z treścią, a lista rysuje się często. */
const firstImages = new WeakMap<object, { sha: string; alt: string } | null>();

export function firstImageOf(work: Pick<Work, "text">): { sha: string; alt: string } | null {
  let found = firstImages.get(work);
  if (found === undefined) {
    const [first] = imagesOf(work.text);
    found = first ? { sha: first.sha, alt: first.alt } : null;
    firstImages.set(work, found);
  }
  return found;
}

/**
 * Mała ilustracja na liście: pierwszy obraz tekstu, przycięty do kwadratu. Tekst bez obrazu nie dostaje
 * nic. Gdy pliku nie da się wczytać, w jego miejscu zostaje znak z opisem dla czytnika ekranu: wiersz
 * listy nie zmienia wtedy układu.
 */
export function WorkThumb({ work, className }: { work: Pick<Work, "text">; className?: string }) {
  const image = firstImageOf(work);
  if (!image) return null;
  return <Thumb key={image.sha} sha={image.sha} alt={image.alt} className={className} />;
}

function Thumb({ sha, alt, className }: { sha: string; alt: string; className?: string | undefined }) {
  const url = useImageUrl(sha);
  const [failed, setFailed] = useState(false);
  const box = cn("size-12 shrink-0 overflow-hidden rounded-md border bg-muted sm:size-14", className);
  if (failed || url === false) {
    return (
      <span className={cn(box, "flex items-center justify-center text-muted-foreground")} role="img" aria-label="Nie udało się wczytać ilustracji" title="Nie udało się wczytać ilustracji" data-thumb="failed">
        <ImageOff className="size-4" aria-hidden />
      </span>
    );
  }
  return (
    <span className={box} data-thumb={sha}>
      {url && <img src={url} alt={alt} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />}
    </span>
  );
}

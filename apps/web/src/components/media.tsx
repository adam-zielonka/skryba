import { RefreshCw } from "lucide-react";
import { type CSSProperties, type ImgHTMLAttributes, useEffect, useState } from "react";
import type { BlobRef } from "@skryba/core";
import { Button } from "@/components/ui/button";
import type { Turn } from "../lib/turns.ts";
import { sync } from "../sync.ts";

/** Adres pliku zapisku: najpierw kopia czekająca na tym urządzeniu, potem serwer. */
export function useBlobUrl(ref: BlobRef): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    let cancelled = false;
    void sync()
      .localBlob(ref.sha)
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          revoke = URL.createObjectURL(blob);
          setUrl(revoke);
        } else {
          setUrl(sync().backend.blobUrl(ref.sha));
        }
      });
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [ref.sha]);
  return url;
}

/**
 * Czy pliku spod tego adresu nie udało się wczytać. Zdjęcia i nagrania leżą na serwerze, więc bez
 * połączenia przeglądarka pokazałaby pustą ramkę albo martwy odtwarzacz, bez słowa wyjaśnienia.
 * `retry` każe spróbować jeszcze raz: element rysuje się od nowa i przeglądarka pyta o plik ponownie.
 */
export function useLoadFailure(url: string | null): { failed: boolean; fail(): void; retry(): void } {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return { failed: url !== null && failedUrl === url, fail: () => setFailedUrl(url), retry: () => setFailedUrl(null) };
}

/** Komunikat w miejscu pliku, którego nie udało się wczytać, z ponowieniem. */
export function LoadFailure({ what, onRetry, className = "" }: { what: "kartki" | "nagrania"; onRetry(): void; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground ${className}`} role="status">
      {/* W wąskim panelu przycisk schodzi pod tekst, zamiast ściskać go do kilku słów w wierszu. */}
      <span className="min-w-48 flex-1">Nie udało się wczytać {what}. Oryginał leży na serwerze: sprawdź połączenie.</span>
      {/* Karta zapisku zapisuje treść przy wyjściu z pola, więc przycisk nie zabiera mu fokusu przy naciśnięciu myszą. */}
      <Button variant="outline" size="sm" onMouseDown={(event) => event.preventDefault()} onClick={onRetry}>
        <RefreshCw data-icon="inline-start" /> Spróbuj ponownie
      </Button>
    </div>
  );
}

/**
 * Obraz kartki obrócony tak, jak autor go ustawił (`lib/turns.ts`). Obraca go sam styl, plik zostaje ten sam.
 * Pół obrotu niczego nie przestawia. Przy ćwierci obrotu obraz zajmuje miejsce o odwróconych proporcjach,
 * więc stoi w ramce, która je ma: z `box` w stałej ramce o podanych proporcjach (miniatura, obraz ją wypełnia),
 * a bez niego w ramce o proporcjach samego obrazu, znanych dopiero po wczytaniu. Do tej chwili obraz obrócony
 * o ćwierć jest niewidoczny, żeby nie mignął bokiem.
 */
export function TurnedImage({
  turn,
  box,
  className = "",
  style,
  src,
  alt,
  loading,
  draggable,
  onError,
}: {
  turn: Turn;
  /** Proporcje stałej ramki, szerokość do wysokości. */
  box?: number;
  className?: string;
  style?: CSSProperties;
  src: string;
  alt: string;
} & Pick<ImgHTMLAttributes<HTMLImageElement>, "loading" | "draggable" | "onError">) {
  const [size, setSize] = useState<{ src: string; width: number; height: number } | null>(null);
  const known = size && size.src === src && size.width > 0 && size.height > 0 ? size : null;
  const sideways = turn % 2 === 1;
  const spin = turn === 0 ? "" : `rotate(${turn * 90}deg)`;
  let frame: CSSProperties = {};
  let picture: CSSProperties;
  if (box !== undefined) {
    // Obraz obrócony o ćwierć ma w ramce zamienione boki: dopiero wtedy po obrocie wypełnia ją całą.
    picture = { position: "absolute", left: "50%", top: "50%", width: sideways ? `${100 / box}%` : "100%", height: sideways ? `${100 * box}%` : "100%", maxWidth: "none", objectFit: "cover", transform: `translate(-50%, -50%) ${spin}`.trim() };
  } else if (sideways && known) {
    frame = { aspectRatio: `${known.height} / ${known.width}` };
    picture = { position: "absolute", left: "50%", top: "50%", width: `${(known.width / known.height) * 100}%`, height: "auto", maxWidth: "none", transform: `translate(-50%, -50%) ${spin}` };
  } else {
    picture = { display: "block", width: "100%", height: "auto", maxWidth: "none", ...(sideways ? { opacity: 0 } : spin ? { transform: spin } : {}) };
  }
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ ...style, ...frame }} data-turn={turn}>
      <img src={src} alt={alt} loading={loading} draggable={draggable} style={picture} onError={onError} onLoad={(event) => setSize({ src, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
    </span>
  );
}

export function Sound({ blob }: { blob: BlobRef }) {
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
  if (!url) return null;
  if (load.failed) return <LoadFailure what="nagrania" onRetry={load.retry} />;
  // biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst jest poniżej
  return <audio controls preload="metadata" src={url} className="w-full" onError={load.fail} />;
}

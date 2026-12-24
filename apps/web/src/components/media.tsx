import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { BlobRef } from "@skryba/core";
import { Button } from "@/components/ui/button";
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

export function Sound({ blob }: { blob: BlobRef }) {
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
  if (!url) return null;
  if (load.failed) return <LoadFailure what="nagrania" onRetry={load.retry} />;
  // biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst jest poniżej
  return <audio controls preload="metadata" src={url} className="w-full" onError={load.fail} />;
}

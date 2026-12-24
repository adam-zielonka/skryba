import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BookCover } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { coverBytes } from "../lib/cover.ts";

/** Co wiadomo o obrazie okładki w oknie składania: książka jej nie ma, wczytuje się, jest, nie udało się. */
export type CoverLoad = "none" | "loading" | "ready" | "failed";

export interface CoverFile {
  state: CoverLoad;
  /** Obraz do włożenia w plik EPUB; czeka na trwające wczytywanie, a po nieudanym oddaje null. */
  image(): Promise<Uint8Array<ArrayBuffer> | null>;
  retry(): void;
}

/**
 * Obraz okładki książki do pliku EPUB. Wczytuje się z serwera, gdy okno składania się otwiera, żeby autor
 * jeszcze przed pobraniem wiedział, czy okładka trafi do pliku.
 */
export function useCoverFile(cover: BookCover | null): CoverFile {
  const sha = cover?.sha ?? null;
  const [state, setState] = useState<CoverLoad>(sha ? "loading" : "none");
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<Promise<Uint8Array<ArrayBuffer> | null>>(Promise.resolve(null));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` każe spróbować jeszcze raz
  useEffect(() => {
    if (!sha) {
      setState("none");
      pending.current = Promise.resolve(null);
      return;
    }
    let current = true;
    setState("loading");
    pending.current = coverBytes({ sha }).then(
      (bytes) => {
        if (current) setState("ready");
        return bytes;
      },
      () => {
        if (current) setState("failed");
        return null;
      },
    );
    return () => {
      current = false;
    };
  }, [sha, attempt]);
  return { state, image: () => pending.current, retry: () => setAttempt((count) => count + 1) };
}

/**
 * Zdanie o okładce pod przyciskami pobierania książki: okładkę ma tylko EPUB, a gdy obrazu nie udało się
 * wczytać z serwera, plik powstanie bez niej i autor wie o tym przed pobraniem.
 */
export function CoverNote({ file }: { file: CoverFile }) {
  if (file.state === "none") return <p>Okładkę do pliku EPUB wybierzesz w ustawieniach książki.</p>;
  if (file.state === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" role="status">
        {/* Notki pod przyciskami są przygaszone; przycisk ma zwykły kolor pisma, żeby było widać, że da się go nacisnąć. */}
        <span className="min-w-48 flex-1 text-warn">Nie udało się wczytać okładki z serwera, więc plik EPUB powstanie bez niej. Sprawdź połączenie.</span>
        <Button variant="outline" size="sm" className="text-foreground" onClick={file.retry}>
          <RefreshCw data-icon="inline-start" /> Spróbuj ponownie
        </Button>
      </div>
    );
  }
  return <p>Okładkę z ustawień książki dostaje tylko plik EPUB; podgląd i pozostałe pliki jej nie mają.</p>;
}

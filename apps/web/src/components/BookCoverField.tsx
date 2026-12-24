import { ImageIcon, ImageOff, RefreshCw, Trash2, Upload } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { BookCover } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { COVER_SMALL_SIDE, uploadCover } from "../lib/cover.ts";
import { formatNumber } from "../lib/meta.ts";
import { sync } from "../sync.ts";
import { useLoadFailure } from "./media.tsx";

/** Czy okładka w oknie jest inna niż zapisana przy książce: liczy się plik, nie jego opis. */
export function coverChanged(now: BookCover | null, saved: BookCover | undefined): boolean {
  return (now?.sha ?? null) !== (saved?.sha ?? null);
}

/**
 * Okładka książki w jej ustawieniach. Wybrany obraz jest od razu zmniejszany i wysyłany do magazynu
 * załączników serwera, ale przy książce zostaje dopiero po zapisaniu ustawień, jak pozostałe pola okna.
 * Nieudany wybór (plik nie jest obrazem, brak połączenia) zostawia okładkę taką, jaka była.
 */
export function BookCoverField({ value, saved, title, onChange }: { value: BookCover | null; saved: BookCover | undefined; title: string; onChange(cover: BookCover | null): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Obraz leży na serwerze: gdy nie da się go wczytać, ramka mówi o tym, zamiast zostać pusta.
  const url = value ? sync().backend.blobUrl(value.sha) || null : null;
  const load = useLoadFailure(url);
  const unloaded = value !== null && (load.failed || url === null);
  const changed = coverChanged(value, saved);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      onChange(await uploadCover(file));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Nie udało się wysłać okładki.");
    } finally {
      setBusy(false);
      // Ten sam plik wybrany drugi raz (gdy połączenie wróci) też ma zadziałać.
      if (input.current) input.current.value = "";
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: grupa pól z własną etykietą, jak wybór koloru dziennika
    <div className="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="text-sm font-medium">
        Okładka
      </span>
      <div className="flex gap-3">
        <div className="flex h-32 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted" data-testid="cover-frame">
          {value && url && !unloaded ? (
            <img key={url} src={url} alt={`Okładka książki „${title}”`} className="size-full object-contain" onError={load.fail} />
          ) : value ? (
            <ImageOff className="size-6 text-muted-foreground" aria-hidden />
          ) : (
            <ImageIcon className="size-6 text-muted-foreground" aria-hidden />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-xs leading-relaxed text-muted-foreground">Trafia do pliku EPUB jako okładka i pierwsza strona. Duży obraz zostanie zmniejszony przed wysłaniem na serwer.</p>
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/*" className="hidden" aria-label="Plik okładki" data-testid="cover-file" onChange={(event) => void pick(event.target.files?.[0])} />
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
              <Upload data-icon="inline-start" /> {value ? "Zmień obraz" : "Wybierz obraz"}
            </Button>
            {value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  onChange(null);
                }}
              >
                <Trash2 data-icon="inline-start" /> Usuń okładkę
              </Button>
            )}
          </div>
          {busy && (
            <p className="text-xs text-muted-foreground" role="status">
              Wysyłam okładkę…
            </p>
          )}
          {error && (
            <p className="text-xs leading-relaxed text-destructive" role="alert">
              {error} Okładka zostaje bez zmian.
            </p>
          )}
          {unloaded && !busy && (
            <div className="flex flex-wrap items-center gap-2" role="status">
              {/* Kolor ma sam napis: przycisk obok nie dziedziczy przygaszonego pisma. */}
              <span className="min-w-40 flex-1 text-xs leading-relaxed text-muted-foreground">Nie udało się wczytać okładki. Obraz leży na serwerze: sprawdź połączenie.</span>
              {url && (
                <Button type="button" variant="outline" size="sm" onClick={load.retry}>
                  <RefreshCw data-icon="inline-start" /> Spróbuj ponownie
                </Button>
              )}
            </div>
          )}
          {value && !busy && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {formatNumber(value.width)} × {formatNumber(value.height)} pikseli
              {Math.max(value.width, value.height) < COVER_SMALL_SIDE && ": na dużym ekranie taki obraz będzie nieostry"}.
            </p>
          )}
          {changed && !busy && (
            <p className="text-xs leading-relaxed text-muted-foreground" role="status">
              {value ? "Nowa okładka zostanie przy książce po zapisaniu ustawień." : "Okładka zniknie z książki po zapisaniu ustawień."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

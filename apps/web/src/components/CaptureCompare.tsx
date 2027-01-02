import { ArrowLeft } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useState } from "react";
import type { Capture } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { useHold } from "../lib/busy.ts";
import { returnFocus } from "../lib/focus.ts";
import { pluralForm } from "../lib/history.ts";
import { CaptureText } from "./CaptureText.tsx";
import { SheetViewer } from "./SheetViewer.tsx";
import { keepOpenForNotice } from "./ui.tsx";

/**
 * Zapisek obok swojej kartki: po to, żeby przepisaną treść dało się sprawdzić z odręcznym pismem bez wychodzenia
 * z Zebranych. Na szerokim ekranie kartka stoi po lewej, treść po prawej; na telefonie kartka u góry, a pod nią
 * pasek miejsc do sprawdzenia i treść. Kartka ma na telefonie stałą część wysokości ekranu: razem z nagłówkiem
 * i paskiem, w którym autor poprawia słowo, mieści się nad klawiaturą, więc przy pisaniu poprawki iPhone nie
 * przesuwa okna i kartka zostaje przed oczami.
 *
 * Okno nie ma własnej treści: pole jest tym samym tekstem co pole na karcie (`text`, `onText`), więc zapis,
 * przepisanie, które przychodzi w trakcie, i wszystko, czego karta pilnuje, działa tu bez drugiej kopii.
 */
export function CaptureCompare({
  capture,
  text,
  onText,
  onLeave,
  start,
  placeholder,
  onClose,
}: {
  capture: Capture;
  text: string;
  onText(text: string): void;
  onLeave(): void;
  /** Kartka, od której zacząć. */
  start: number;
  placeholder: string;
  onClose(): void;
}) {
  // Otwarte okno to coś w toku: aplikacja nie przeładowuje się pod nim.
  useHold(true);
  const [sheet, setSheet] = useState(start);
  const sheets = capture.blobs.length;
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onInteractOutside={keepOpenForNotice}
          // Escape w polu poprawki porzuca poprawkę, a nie zamyka okna.
          onEscapeKeyDown={(event) => {
            if (document.activeElement?.closest("[data-doubt-fix]")) event.preventDefault();
          }}
          // Fokus staje na samym oknie: przycisk powrotu nie dostaje obwódki, a klawiatura telefonu nie wyskakuje.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={returnFocus}
          className="fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none safe-x"
          data-capture-compare
        >
          {/* `safe-top` ustawia cały odstęp od krawędzi ekranu, więc własny odstęp belki stoi poziom niżej. */}
          <header className="shrink-0 border-b safe-top">
            <div className="flex min-h-11 items-center gap-2 px-2 py-0.5">
              <DialogPrimitive.Close asChild>
                <Button variant="ghost">
                  <ArrowLeft data-icon="inline-start" /> Wróć do Zebranych
                </Button>
              </DialogPrimitive.Close>
              <DialogPrimitive.Title className="sr-only">Zapisek obok kartki</DialogPrimitive.Title>
              <span className="flex-1" />
              <span className="truncate pr-2 text-sm text-muted-foreground max-sm:hidden">
                {sheets} {pluralForm(sheets, "kartka", "kartki", "kartek")}
                {capture.engine ? ` · przepisał ${capture.engine}` : ""}
              </span>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <section className="h-[clamp(10rem,36dvh,22rem)] shrink-0 border-b md:h-auto md:w-[55%] md:border-r md:border-b-0" aria-label="Kartki">
              <SheetViewer blobs={capture.blobs} index={sheet} onIndex={setSheet} />
            </section>
            <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Przepisana treść">
              <CaptureText captureId={capture.id} text={text} onText={onText} onLeave={onLeave} placeholder={placeholder} pane />
            </section>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

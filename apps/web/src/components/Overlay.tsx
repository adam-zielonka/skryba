import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { returnFocus } from "../lib/focus.ts";
import { keepOpenForNotice } from "./ui.tsx";

/**
 * Duże okno nad aplikacją (ustawienia, statystyki): na komputerze panel pośrodku
 * przyciemnionego ekranu, na telefonie pełny ekran. Zamknięcie wraca do widoku pod spodem.
 */
export function Overlay({ title, onClose, children, className }: { title: string; onClose(): void; children: ReactNode; className?: string }) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 duration-150 supports-backdrop-filter:backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Po tym znaczniku nasłuch skrótów (`lib/keys.ts`) poznaje okno, z którego da się wyjść skrótem.
          data-overlay
          onInteractOutside={keepOpenForNotice}
          // Okno samo przyjmuje fokus: pierwsza kontrolka nie świeci obwódką, zanim ktokolwiek jej dotknie.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          // Okno otwiera adres albo skrót, nie przycisk: po zamknięciu klawiatura wraca tam, gdzie autor był.
          onCloseAutoFocus={returnFocus}
          tabIndex={-1}
          className={cn(
            "fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground outline-none duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 max-md:safe-x",
            // Telefon trzymany poziomo: okno stoi pośrodku, więc mieści się między wycięciem ekranu a drugą krawędzią.
            "md:max-w-[calc(100vw-2*max(env(safe-area-inset-left,0px),env(safe-area-inset-right,0px))-1rem)]",
            "md:inset-auto md:top-1/2 md:left-1/2 md:h-[min(92dvh,62rem)] md:w-[min(94vw,84rem)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:shadow-2xl md:ring-1 md:ring-foreground/10 md:data-[state=open]:zoom-in-[0.98]",
            className,
          )}
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Górna belka okna: ścieżka po lewej, narzędzia i zamknięcie po prawej. */
export function OverlayHeader({ children, tools }: { children: ReactNode; tools?: ReactNode }) {
  return (
    <header className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2 safe-top md:px-5">
      {/* Przewijany pasek obcina to, co z niego wystaje, a przycisk powrotu w ustawieniach stoi na ujemnym
          marginesie: pasek sięga więc o ten margines w lewo i oddaje go odstępem, żeby tło przycisku nie było ucięte. */}
      <div className="-ml-1.5 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pl-1.5 text-sm whitespace-nowrap [scrollbar-width:none]">{children}</div>
      {tools && <div className="flex items-center gap-2 max-md:order-last max-md:gap-1.5 max-md:w-full max-md:justify-between max-md:overflow-x-auto max-md:pb-0.5 max-md:[scrollbar-width:none]">{tools}</div>}
      <DialogPrimitive.Close asChild>
        <Button variant="ghost" size="icon-sm" className="-mr-1 shrink-0 md:-mr-2">
          <X /> <span className="sr-only">Zamknij</span>
        </Button>
      </DialogPrimitive.Close>
    </header>
  );
}

/** Separator ścieżki w belce okna. */
export function Crumb() {
  return (
    <span className="text-ink-3" aria-hidden>
      /
    </span>
  );
}

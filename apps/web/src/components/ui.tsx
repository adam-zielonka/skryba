import { LoaderCircle, X } from "lucide-react";
import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useHold } from "../lib/busy.ts";
import { returnFocus } from "../lib/focus.ts";

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      {label}
    </span>
  );
}

export function Chip({ tone = "plain", children }: { tone?: "plain" | "accent" | "warn" | "del" | "add"; children: ReactNode }) {
  const tones = {
    plain: "bg-secondary text-muted-foreground",
    accent: "bg-primary-soft text-primary",
    warn: "bg-warn-soft text-warn",
    del: "bg-del-soft text-del",
    add: "bg-add-soft text-add",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg bg-del-soft px-3 py-2 text-sm text-del" role="alert">
      {children}
    </p>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>;
}

/** Od tej szerokości okna panel stoi obok tekstu; poniżej zakrywa ekran. */
const PANEL_DOCKED = {
  xl: "xl:static xl:z-auto xl:w-[23rem] xl:shrink-0 xl:border-l xl:pt-0",
  // Węższa kolumna zostawia tekstowi miejsce także na tablecie trzymanym poziomo.
  lg: "lg:static lg:z-auto lg:w-80 lg:shrink-0 lg:border-l lg:pt-0 xl:w-[23rem]",
};

/**
 * Boczny panel narzędzia: na szerokim ekranie kolumna obok tekstu, na węższym zakrywa ekran.
 * `dock="lg"` jest dla panelu, którego sensem jest patrzenie na niego i na tekst jednocześnie.
 */
export function Panel({ title, dock = "xl", onClose, children }: { title: string; dock?: keyof typeof PANEL_DOCKED; onClose(): void; children: ReactNode }) {
  return (
    <aside className={cn("fixed inset-0 z-30 flex flex-col bg-card safe-top safe-x", PANEL_DOCKED[dock])} aria-label={title}>
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button type="button" className="btn-ghost" onClick={onClose} aria-label="Zamknij panel">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 safe-bottom">{children}</div>
    </aside>
  );
}

/**
 * Komunikat u dołu ekranu leży poza oknem, więc naciśnięcie go wygląda dla okna jak naciśnięcie obok
 * i zamykałoby je razem z tym, co autor w nim wpisał. Komunikat to nie „obok”: okno zostaje otwarte.
 */
export function keepOpenForNotice(event: Event): void {
  if (event.target instanceof Element && event.target.closest("[data-notice]")) event.preventDefault();
}

export function Modal({ title, description, wide, onClose, children }: { title: string; description?: string; wide?: boolean; onClose(): void; children: ReactNode }) {
  // Otwarte okno to coś w toku: aplikacja nie przeładowuje się pod nim po pobraniu nowej wersji.
  useHold(true);
  // Okno otwiera stan widoku, a nie przycisk znany Radiksowi, więc po zamknięciu samo nie wie, dokąd
  // oddać fokus. `returnFocus` oddaje go tam, skąd autor okno otworzył; inaczej klawiatura zaczynałaby
  // od początku strony.
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={`max-h-[92dvh] gap-4 overflow-y-auto ${wide ? "sm:max-w-3xl" : "sm:max-w-xl"}`}
        onInteractOutside={keepOpenForNotice}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={description ? "" : "sr-only"}>{description ?? title}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Coś poszło nie tak.";
}

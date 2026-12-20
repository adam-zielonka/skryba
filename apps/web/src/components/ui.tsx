import { LoaderCircle, X } from "lucide-react";
import type { ReactNode } from "react";

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-2" role="status">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      {label}
    </span>
  );
}

export function Chip({ tone = "plain", children }: { tone?: "plain" | "accent" | "warn" | "del" | "add"; children: ReactNode }) {
  const tones = {
    plain: "bg-paper-3 text-ink-2",
    accent: "bg-accent-soft text-accent",
    warn: "bg-warn-soft text-warn",
    del: "bg-del-soft text-del",
    add: "bg-add-soft text-add",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg bg-del-soft px-3 py-2 text-sm text-del" role="alert">
      {children}
    </p>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-relaxed text-ink-2">{children}</p>;
}

/** Boczny panel narzędzia: na szerokim ekranie kolumna, na telefonie pełny ekran. */
export function Panel({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <aside
      className="fixed inset-0 z-30 flex flex-col bg-paper-2 safe-top min-[1100px]:static min-[1100px]:z-auto min-[1100px]:w-[24rem] min-[1100px]:shrink-0 min-[1100px]:border-l min-[1100px]:border-line min-[1100px]:pt-0"
      aria-label={title}
    >
      <header className="flex items-center justify-between border-b border-line px-4 py-2">
        <h2 className="font-serif text-lg font-semibold">{title}</h2>
        <button type="button" className="btn-ghost" onClick={onClose} aria-label="Zamknij panel">
          <X className="size-5" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 safe-bottom">{children}</div>
    </aside>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 min-[700px]:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-2xl bg-paper shadow-xl safe-bottom min-[700px]:rounded-2xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-2">
          <h2 className="font-serif text-lg font-semibold">{title}</h2>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Zamknij">
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Coś poszło nie tak.";
}

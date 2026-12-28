import { Check, Copy } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Części wspólne sekcji ustawień: grupa z tytułem, wiersz ustawienia i znacznik „włączone”. */

export function Group({ title, action, children, plain }: { title: string; action?: ReactNode; children: ReactNode; plain?: boolean }) {
  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold">{title}</h3>
        {action}
      </header>
      {plain ? children : <div className="divide-y rounded-xl border bg-card">{children}</div>}
    </section>
  );
}

/**
 * Wiersz ustawienia: nazwa i wyjaśnienie po lewej, kontrolka po prawej. `status` to odpowiedź na
 * działanie w tym wierszu: jego akapit stoi w wierszu także pusty, bo czytnik ekranu ogłasza tylko
 * zmianę w miejscu, które już zna.
 */
export function Row({ title, hint, status, children, stack }: { title: ReactNode; hint?: ReactNode; status?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return (
    <div className={cn("flex gap-x-6 gap-y-2.5 px-4 py-3.5", stack ? "flex-col" : "flex-wrap items-center justify-between")}>
      <div className={cn("min-w-0", !stack && "flex-1 basis-56")}>
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">{hint}</p>}
        {status !== undefined && (
          <p role="status" className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground empty:mt-0">
            {status}
          </p>
        )}
      </div>
      {children && <div className={cn("flex shrink-0 items-center gap-3", stack && "w-full")}>{children}</div>}
    </div>
  );
}

export function Status({ on }: { on: boolean }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <span className={cn("size-2 rounded-full", on ? "bg-add" : "bg-ink-3")} aria-hidden />
      {on ? "Włączone" : "Wyłączone"}
    </span>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        // Schowek bywa niedostępny (strona bez HTTPS, odmowa przeglądarki): tekst stoi obok i da się go zaznaczyć.
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      {copied ? <Check /> : <Copy />} {copied ? "Skopiowano" : label}
    </Button>
  );
}

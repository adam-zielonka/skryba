import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { STATUSES, type Work, type WorkStatus } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { act } from "../lib/actions.ts";
import { STATUS_META } from "../lib/meta.ts";
import { type Route, href } from "../lib/router.ts";

/** Przewijana strona widoku z wyśrodkowaną kolumną treści. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cn("mx-auto flex w-full flex-col gap-6 px-4 pt-5 pb-16 md:px-8 md:pt-8", wide ? "max-w-6xl" : "max-w-4xl")}>{children}</div>
    </div>
  );
}

/**
 * Nagłówek strony. Gdy jest wąsko, strzałka, rodzaj strony i przyciski mają własny wiersz, a tytuł i opis całą
 * szerokość pod nim: obok przycisków zostawało im niewiele ponad sto pikseli i opis łamał się co dwa słowa.
 * Gdy jest szerzej, wszystko, co jest tekstem, stoi w jednej kolumnie, a przyciski obok niej. Rozstrzyga szerokość
 * nagłówka, nie okna: telefon trzymany poziomo ma obok pasek boczny i zostaje mu tyle miejsca, co pionowo.
 * Bez `kicker` i strzałki pierwszy wiersz bierze sam tytuł.
 */
export function PageHeader({
  kicker,
  title,
  description,
  meta,
  actions,
  back,
  children,
}: {
  kicker?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Liczby o zbiorze (ile tekstów, z jakich lat, ile słów): osobny wiersz pod opisem autora. */
  meta?: ReactNode;
  actions?: ReactNode;
  /** Dokąd prowadzi strzałka „wstecz” na telefonie. */
  back?: Route;
  children?: ReactNode;
}) {
  const bar = Boolean(kicker || back);
  return (
    <header className="flex flex-col gap-3">
      <div className="@container">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center @lg:items-start">
          {back && (
            <Button asChild variant="ghost" size="icon" className="col-start-1 row-start-1 mr-1 -ml-2 @lg:row-span-4 @lg:row-start-1 md:hidden">
              <a href={href(back)} aria-label="Wróć">
                <ArrowLeft />
              </a>
            </Button>
          )}
          {kicker && <p className="col-start-2 row-start-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground @lg:mb-1">{kicker}</p>}
          <h1 className={cn("font-serif text-2xl leading-tight font-semibold [overflow-wrap:anywhere] md:text-3xl", bar ? "col-span-full row-start-2 @lg:col-span-1 @lg:col-start-2" : "col-start-2 row-start-1")}>{title}</h1>
          {description && <p className="col-span-full row-start-3 mt-1.5 max-w-prose text-sm leading-relaxed text-muted-foreground @lg:col-span-1 @lg:col-start-2">{description}</p>}
          {meta && <p className={cn("col-span-full row-start-4 text-sm leading-relaxed text-muted-foreground tabular-nums @lg:col-span-1 @lg:col-start-2", description ? "mt-0.5" : "mt-1.5")}>{meta}</p>}
          {actions && <div className="col-start-3 row-start-1 ml-2 flex items-center gap-1.5 @lg:row-span-4 @lg:row-start-1">{actions}</div>}
        </div>
      </div>
      {children}
    </header>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-muted-foreground">{children}</h2>
      {action}
    </div>
  );
}

/** Etap pracy jako kolorowa kropka z nazwą. */
export function StatusBadge({ status, className }: { status: WorkStatus | undefined; className?: string }) {
  if (!status) return null;
  const meta = STATUS_META[status];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground", className)}>
      <span className="size-2 rounded-full" style={{ background: meta.tint }} aria-hidden /> {meta.label}
    </span>
  );
}

/** Etap pracy z możliwością zmiany jednym kliknięciem. */
export function StatusMenu({ work, compact, dense }: { work: Work; compact?: boolean; /** Na wąskim ekranie sama kropka. */ dense?: boolean }) {
  const meta = work.status ? STATUS_META[work.status] : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground pointer-coarse:h-9" aria-label={`Etap pracy: ${meta?.label ?? "nie ustawiono"}`}>
          <span className="size-2 rounded-full" style={{ background: meta?.tint ?? "var(--border)" }} aria-hidden />
          {(!compact || meta) && <span className={dense ? "max-sm:hidden" : undefined}>{meta?.label ?? "Etap"}</span>}
          <ChevronDown className="size-3 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {STATUSES.map((status) => (
          <DropdownMenuItem key={status} onSelect={() => act("work.updated", { workId: work.id, status })}>
            <span className="size-2 rounded-full" style={{ background: STATUS_META[status].tint }} aria-hidden />
            {STATUS_META[status].label}
            {work.status === status && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
        {work.status && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => act("work.updated", { workId: work.id, status: null })}>Bez etapu</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

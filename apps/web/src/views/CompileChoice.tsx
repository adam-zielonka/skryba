import { ChevronRight } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { STATUSES, type WorkStatus } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import type { Forgotten } from "../lib/choice.ts";
import { STATUS_META, formatNumber } from "../lib/meta.ts";

/** Tyle wierszy lista pokazuje od razu; dłuższa (dziennik z kilku lat) rozwija się na życzenie. */
const SHOWN = 60;

/** Pozycja listy: nagłówek części albo tekst do zaznaczenia. */
export type ChoicePiece = { type: "part"; title: string } | { type: "text"; id: string; label: string; words: number; status?: WorkStatus };

type Text = Extract<ChoicePiece, { type: "text" }>;

/** Stan pola wyboru nad grupą tekstów: wszystkie, żaden albo część. */
function stateOf(ids: readonly string[], skipped: ReadonlySet<string>): boolean | "indeterminate" {
  const out = ids.filter((id) => skipped.has(id)).length;
  return out === 0 ? true : out === ids.length ? false : "indeterminate";
}

/**
 * Lista tekstów, które trafią do pliku, w jego kolejności; tą samą listą wybiera się rozdziały do sprawdzenia
 * przez Claude (`views/BookCheck.tsx`). Autor odznacza to, co ma zostać poza plikiem:
 * pojedynczo, całą częścią albo wszystkie teksty na danym etapie pracy. Lista jest zwinięta, dopóki plik
 * ma wszystko; z wyborem zapamiętanym poprzednim razem otwiera się sama, żeby było widać, czego w pliku nie będzie.
 */
export function Chooser({
  title,
  pieces,
  skipped,
  forgotten,
  onChange,
}: {
  title: string;
  pieces: readonly ChoicePiece[];
  /** Teksty zostawione poza plikiem. */
  skipped: ReadonlySet<string>;
  /** Powód, dla którego urządzenie nie zapamiętało wyboru. */
  forgotten: Forgotten | null;
  onChange(skipped: ReadonlySet<string>): void;
}) {
  const id = useId();
  const texts = useMemo(() => pieces.filter((piece): piece is Text => piece.type === "text"), [pieces]);
  const picked = texts.filter((piece) => !skipped.has(piece.id)).length;
  const [open, setOpen] = useState(picked < texts.length);
  const [all, setAll] = useState(false);

  /** Zaznacza albo odznacza podane teksty, resztę zostawia. */
  const setMany = (ids: readonly string[], include: boolean) => {
    const next = new Set(skipped);
    for (const one of ids) {
      if (include) next.delete(one);
      else next.add(one);
    }
    onChange(next);
  };
  const everyId = texts.map((piece) => piece.id);

  /** Etapy pracy, które mają na liście choć jeden tekst; „bez etapu” tylko obok tekstów z etapem. */
  const stages = useMemo(() => {
    if (!texts.some((piece) => piece.status)) return [];
    const groups: { key: WorkStatus | "none"; label: string; ids: string[] }[] = [
      ...STATUSES.map((status) => ({ key: status, label: STATUS_META[status].label, ids: texts.filter((piece) => piece.status === status).map((piece) => piece.id) })),
      { key: "none" as const, label: "Bez etapu", ids: texts.filter((piece) => !piece.status).map((piece) => piece.id) },
    ];
    return groups.filter((group) => group.ids.length > 0);
  }, [texts]);

  /** Teksty pod nagłówkiem części: do następnego nagłówka. */
  const under = (index: number): string[] => {
    const ids: string[] = [];
    for (const piece of pieces.slice(index + 1)) {
      if (piece.type === "part") break;
      ids.push(piece.id);
    }
    return ids;
  };

  const rows = all ? pieces : pieces.slice(0, SHOWN);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="overflow-hidden rounded-lg border">
      <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 bg-muted/50 px-3 py-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden />
        <span className="flex-1">{title}</span>
        <span className="text-xs font-normal text-muted-foreground tabular-nums">{picked === texts.length ? `wszystkie (${texts.length})` : `${picked} z ${texts.length}`}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-3 py-2">
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" disabled={picked === texts.length} onClick={() => setMany(everyId, true)}>
              Wszystkie
            </Button>
            <Button variant="outline" size="sm" disabled={picked === 0} onClick={() => setMany(everyId, false)}>
              Żadne
            </Button>
          </div>
          {stages.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: grupa pól wyboru w jednym wierszu z przyciskami, bez ramki zestawu pól
            <div role="group" aria-label="Etap pracy" className="flex flex-wrap items-center gap-x-4 gap-y-2 pointer-coarse:gap-y-0">
              {stages.map((stage) => (
                <span key={stage.key} className="flex items-center gap-2">
                  <Checkbox id={`${id}-etap-${stage.key}`} data-stage={stage.key} checked={stateOf(stage.ids, skipped)} onCheckedChange={(next) => setMany(stage.ids, next === true)} />
                  <Label htmlFor={`${id}-etap-${stage.key}`} className="cursor-pointer gap-1.5 font-normal pointer-coarse:py-2.5">
                    {stage.key !== "none" && <span className="size-2 rounded-full" style={{ background: STATUS_META[stage.key].tint }} aria-hidden />}
                    {stage.label}
                    <span className="text-xs text-muted-foreground tabular-nums">{stage.ids.length}</span>
                  </Label>
                </span>
              ))}
            </div>
          )}
        </div>
        <ul className="divide-y">
          {rows.map((piece, index) => {
            if (piece.type === "part") {
              const ids = under(index);
              // Część, której rozdziały są jeszcze puste, nie ma czego zaznaczyć: do pliku i tak nie trafi.
              if (ids.length === 0) return null;
              const partId = `${id}-czesc-${index}`;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: nagłówek części nie ma własnego identyfikatora, a lista nie zmienia kolejności bez zmiany treści
                <li key={`part-${index}`} className="flex items-center gap-3 bg-muted/40 px-3 py-2 pointer-coarse:py-3">
                  <Checkbox id={partId} checked={stateOf(ids, skipped)} onCheckedChange={(next) => setMany(ids, next === true)} />
                  <Label htmlFor={partId} className="min-w-0 flex-1 cursor-pointer text-xs leading-snug font-semibold tracking-wide uppercase [overflow-wrap:anywhere]">
                    {piece.title}
                  </Label>
                </li>
              );
            }
            return (
              <li key={piece.id}>
                {/* biome-ignore lint/a11y/noLabelWithoutControl: pole wyboru Radiksa jest przyciskiem wewnątrz etykiety */}
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50 pointer-coarse:py-2.5">
                  <Checkbox checked={!skipped.has(piece.id)} onCheckedChange={(next) => setMany([piece.id], next === true)} aria-label={piece.label} />
                  <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere] sm:line-clamp-1">{piece.label}</span>
                  {piece.status && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="size-2 rounded-full" style={{ background: STATUS_META[piece.status].tint }} aria-hidden />
                      <span className="max-sm:sr-only">{STATUS_META[piece.status].label}</span>
                    </span>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatNumber(piece.words)} sł.</span>
                </label>
              </li>
            );
          })}
        </ul>
        {!all && pieces.length > SHOWN && (
          <div className="border-t px-3 py-2">
            <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
              Pokaż wszystkie ({texts.length})
            </Button>
          </div>
        )}
        {forgotten && (
          <p className="border-t px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {forgotten === "long" ? "Tak długiej listy odznaczonych urządzenie nie zapamięta" : "Pamięć przeglądarki nie przyjęła tego wyboru"}: przy następnym składaniu zaznaczone będą wszystkie.
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

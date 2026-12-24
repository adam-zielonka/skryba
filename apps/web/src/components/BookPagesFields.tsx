import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { BOOK_PAGES, BOOK_PAGE_LIMIT, type BookPage, type BookPages } from "@skryba/core";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";

/** Strony w nagłówku sekcji, małą literą; źródło motta nie jest osobną stroną. */
const LISTED: [BookPage, string][] = [
  ["dedication", "dedykacja"],
  ["motto", "motto"],
  ["afterword", "posłowie"],
  ["aboutAuthor", "o autorze"],
];

const counted = (count: number) => `${formatNumber(count)} ${pluralForm(count, "znak", "znaki", "znaków")}`;

/** Strony, których treść w oknie jest inna niż zapisana w książce; biel na końcach się nie liczy. */
export function changedPages(now: BookPages, saved: BookPages | undefined): BookPages {
  const changed: BookPages = {};
  for (const page of BOOK_PAGES) {
    const text = (now[page] ?? "").trim();
    if (text !== (saved?.[page] ?? "").trim()) changed[page] = text;
  }
  return changed;
}

/** Nazwy zmienionych stron do pytania o porzucenie: „dedykacja, posłowie”. */
export function pageNames(pages: BookPages): string {
  const names = LISTED.filter(([page]) => page in pages).map(([, name]) => name);
  if ("mottoSource" in pages && !("motto" in pages)) names.push("źródło motta");
  return names.join(", ");
}

/**
 * Strony dodatkowe książki w jej ustawieniach: dedykacja, motto ze źródłem, posłowie i nota o autorze.
 * Sekcja jest zwinięta, a jej nagłówek mówi, które strony książka już ma.
 */
export function BookPagesFields({ value, onChange }: { value: BookPages; onChange(value: BookPages): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const present = LISTED.filter(([page]) => value[page]?.trim()).map(([, name]) => name);
  const set = (page: BookPage, text: string) => onChange({ ...value, [page]: text });

  /** Pole jednej strony; licznik pokazuje się dopiero blisko granicy, żeby nie liczyć znaków dedykacji. */
  const field = (page: BookPage, label: string, rows: number, placeholder: string, hint?: string) => {
    const text = value[page] ?? "";
    const limit = BOOK_PAGE_LIMIT[page];
    const left = limit - text.length;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-${page}`}>{label}</Label>
        {rows === 1 ? (
          <Input id={`${id}-${page}`} value={text} onChange={(e) => set(page, e.target.value)} maxLength={limit} placeholder={placeholder} />
        ) : (
          <Textarea id={`${id}-${page}`} className="max-h-72 overflow-y-auto" value={text} onChange={(e) => set(page, e.target.value)} rows={rows} maxLength={limit} placeholder={placeholder} />
        )}
        {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
        {left <= limit / 10 && (
          <p className="text-xs leading-relaxed text-muted-foreground" role="status">
            {left > 0 ? `To pole zmieści jeszcze ${counted(left)}.` : `To pole jest pełne: mieści ${counted(limit)}.`}
          </p>
        )}
      </div>
    );
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="overflow-hidden rounded-lg border">
      <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 bg-muted/50 px-3 py-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden />
        {/* Na wąskim ekranie lista stron schodzi pod nazwę sekcji, zamiast łamać obie na pół. */}
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span>Strony dodatkowe</span>
          <span className="text-xs font-normal text-muted-foreground">{present.length > 0 ? present.join(", ") : "brak"}</span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t">
        <div className="flex flex-col gap-4 px-3 py-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Trafiają do każdego pliku złożonej książki. Dedykacja i motto stają przed tekstem, każde na własnej stronie i poza spisem treści; posłowie i nota o autorze — po tekście, w spisie treści. Pisze się je jak tekst (Markdown), a puste pole to
            brak strony.
          </p>
          {field("dedication", "Dedykacja", 2, "np. Rodzicom")}
          {field("motto", "Motto", 2, "Cytat albo myśl na początek książki")}
          {field("mottoSource", "Źródło motta", 1, "np. autor i tytuł", "Jeden wiersz pod mottem, do prawej.")}
          {field("afterword", "Posłowie", 3, "Kilka słów po tekście", "Nagłówek „Posłowie” zmienisz, zaczynając od własnego, np. „# Od autorki”.")}
          {field("aboutAuthor", "O autorze", 3, "Krótka nota o Tobie", "Nagłówek zmienisz tak samo, np. „# O autorce”.")}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

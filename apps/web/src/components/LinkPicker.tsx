import { FileText } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { type Library, type Work, excerpt, fold } from "@skryba/core";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useHold } from "../lib/busy.ts";
import { returnFocus } from "../lib/focus.ts";
import { formatNumber, titleOf } from "../lib/meta.ts";

/** Tyle tekstów okno pokazuje naraz; reszta zawęża się wpisywaniem tytułu. */
const SHOWN = 30;

/**
 * „Wstaw odnośnik do tekstu”: autor wybiera tekst po tytule, a edytor dostaje odnośnik z jego
 * identyfikatorem, więc późniejsza zmiana tytułu niczego nie psuje. Bez wpisanych liter okno pokazuje
 * teksty ostatnio zmieniane, bo odnośnik najczęściej prowadzi do czegoś, nad czym autor właśnie pracuje.
 */
export function LinkPicker({
  library,
  exclude,
  onPick,
  onPicked,
  onClose,
}: {
  library: Library;
  /** Tekst, w którym autor pisze: odnośnik do samego siebie nie ma sensu. */
  exclude: string;
  onPick(work: Work): void;
  /** Okno już zniknęło po wyborze: fokus może wrócić do tekstu. */
  onPicked(): void;
  onClose(): void;
}) {
  // Otwarte okno to coś w toku: aplikacja nie przeładowuje się pod nim po pobraniu nowej wersji.
  useHold(true);
  const [query, setQuery] = useState("");
  const picked = useRef(false);
  const q = fold(query.trim());

  const found = useMemo(() => {
    const all = Object.values(library.works).filter((work) => !work.trashed && work.id !== exclude);
    const titled = all.map((work) => ({ work, title: fold(titleOf(work)) }));
    const matching = q ? titled.filter((item) => item.title.includes(q)) : titled;
    // Tytuł zaczynający się od wpisanych liter jest bliżej tego, czego autor szuka; dalej decyduje świeżość.
    matching.sort((a, b) => (q ? Number(b.title.startsWith(q)) - Number(a.title.startsWith(q)) : 0) || b.work.updatedAt.localeCompare(a.work.updatedAt) || (a.work.id < b.work.id ? -1 : 1));
    return { rows: matching.slice(0, SHOWN).map((item) => item.work), total: matching.length, any: all.length > 0 };
  }, [library.works, exclude, q]);

  return (
    <CommandDialog
      open
      onOpenChange={(open) => !open && onClose()}
      onCloseAutoFocus={(event) => {
        if (!picked.current) return returnFocus(event);
        // Po wyborze autor pisze dalej za odnośnikiem: fokus idzie do tekstu, nie na przycisk, który otworzył okno.
        event.preventDefault();
        onPicked();
      }}
      title="Wstaw odnośnik do tekstu"
      description="Wybierz tekst, do którego ma prowadzić odnośnik."
    >
      <Command shouldFilter={false}>
        <p className="px-3 pt-2.5 pb-1 text-sm font-medium" aria-hidden>
          Wstaw odnośnik do tekstu
        </p>
        <CommandInput value={query} onValueChange={setQuery} placeholder="Tytuł tekstu…" aria-label="Tytuł tekstu, do którego ma prowadzić odnośnik" />
        <CommandList>
          <CommandEmpty>{found.any ? `Żaden tytuł nie pasuje do „${query.trim()}”.` : "W bibliotece nie ma jeszcze innego tekstu."}</CommandEmpty>
          {found.rows.length > 0 && (
            <CommandGroup heading={q ? "Teksty" : "Ostatnio zmieniane"}>
              {found.rows.map((work) => (
                <CommandItem
                  key={work.id}
                  value={`w-${work.id}`}
                  onSelect={() => {
                    picked.current = true;
                    onPick(work);
                  }}
                >
                  <FileText />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {titleOf(work)}
                      {work.shelf && <span className="font-normal text-muted-foreground"> · {work.shelf}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{excerpt(work.text, 90) || "Pusty tekst."}</p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {found.total > found.rows.length && (
            <p className="px-3 py-2 text-xs text-muted-foreground" role="status">
              Pokazano {found.rows.length} z {formatNumber(found.total)} tekstów. Wpisz kawałek tytułu, żeby zawęzić listę.
            </p>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

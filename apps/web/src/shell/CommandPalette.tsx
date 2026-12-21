import { BookOpenText, CalendarDays, ChartColumn, FileText, FolderOpen, Inbox, Moon, PenLine, Plus, Settings, Sun } from "lucide-react";
import { useMemo, useState } from "react";
import { type Library, type ShelfKind, type ShelfView, excerpt, fold, search } from "@skryba/core";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { KIND_META, titleOf } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { getTheme, setTheme } from "../lib/theme.ts";
import { useShell } from "./context.ts";

const KIND_ICON: Record<ShelfKind, typeof BookOpenText> = { book: BookOpenText, collection: FolderOpen, journal: CalendarDays };

/** Wyszukiwarka i lista poleceń pod jednym skrótem. */
export function CommandPalette({ open, onOpenChange, library, shelves }: { open: boolean; onOpenChange(open: boolean): void; library: Library; shelves: ShelfView[] }) {
  const shell = useShell();
  const [query, setQuery] = useState("");
  const q = fold(query.trim());

  const works = useMemo(() => {
    if (!open) return [];
    const all = Object.values(library.works).filter((w) => !w.trashed);
    if (!q) return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6).map((work) => ({ work, snippet: "" }));
    return search(all, query, 20).flatMap((hit) => {
      const work = library.works[hit.workId];
      return work ? [{ work, snippet: hit.snippet }] : [];
    });
  }, [open, library, q, query]);

  const run = (action: () => void) => {
    onOpenChange(false);
    setQuery("");
    action();
  };
  const matches = (label: string) => !q || fold(label).includes(q);
  const actions: { label: string; icon: typeof Plus; run(): void }[] = [
    { label: "Nowy zapisek", icon: PenLine, run: shell.capture },
    { label: "Nowa książka", icon: Plus, run: () => shell.newShelf("book") },
    { label: "Nowy dziennik", icon: Plus, run: () => shell.newShelf("journal") },
    { label: "Nowa teczka", icon: Plus, run: () => shell.newShelf("collection") },
    { label: "Zebrane", icon: Inbox, run: () => go({ name: "inbox" }) },
    { label: "Statystyki", icon: ChartColumn, run: () => go({ name: "stats" }) },
    { label: "Ustawienia", icon: Settings, run: () => go({ name: "settings" }) },
    document.documentElement.classList.contains("dark")
      ? { label: "Motyw: papier (jasny)", icon: Sun, run: () => setTheme("light") }
      : { label: "Motyw: przy świecy (ciemny)", icon: Moon, run: () => setTheme(getTheme() === "dark" ? "light" : "dark") },
  ].filter((a) => matches(a.label));
  const places = shelves.filter((s) => matches(s.name));

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Szukaj" description="Szukaj w tytułach i treści albo wybierz polecenie.">
      <Command shouldFilter={false}>
      <CommandInput value={query} onValueChange={setQuery} placeholder="Szukaj w tytułach i treści…" />
      <CommandList>
        <CommandEmpty>Nic nie pasuje do „{query}”.</CommandEmpty>
        {works.length > 0 && (
          <CommandGroup heading={q ? "Teksty" : "Ostatnio zmieniane"}>
            {works.map(({ work, snippet }) => (
              <CommandItem key={work.id} value={`w-${work.id}`} onSelect={() => run(() => go({ name: "work", workId: work.id }))}>
                <FileText />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {titleOf(work)} <span className="font-normal text-muted-foreground">· {work.shelf}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{snippet || excerpt(work.text, 90)}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {places.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Zbiory">
              {places.map((shelf) => {
                const Icon = KIND_ICON[shelf.kind];
                return (
                  <CommandItem key={shelf.name} value={`s-${shelf.name}`} onSelect={() => run(() => go({ name: "shelf", shelf: shelf.name }))}>
                    <Icon /> {shelf.name} <span className="text-xs text-muted-foreground">{KIND_META[shelf.kind].label.toLowerCase()}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </>
        )}
        {actions.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Polecenia">
              {actions.map((action) => (
                <CommandItem key={action.label} value={`a-${action.label}`} onSelect={() => run(action.run)}>
                  <action.icon /> {action.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}

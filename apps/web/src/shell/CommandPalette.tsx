import { BookOpenText, CalendarDays, ChartColumn, FileText, FolderOpen, Inbox, Keyboard, Maximize, Minimize, Moon, PenLine, Plus, Search, Settings, Sun } from "lucide-react";
import { useMemo, useState } from "react";
import { type Library, type ShelfKind, type ShelfView, type Snippet, excerptOf, fold } from "@skryba/core";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { returnFocus } from "../lib/focus.ts";
import { useFullscreen } from "../lib/fullscreen.ts";
import { type CommandId, ariaKeys, keyHint, useKeys } from "../lib/keys.ts";
import { KIND_META, titleOf } from "../lib/meta.ts";
import { plural } from "../lib/history.ts";
import { go } from "../lib/router.ts";
import { rememberSearch, searchLibrary } from "../lib/search.ts";
import { getTheme, setTheme } from "../lib/theme.ts";
import { useShell } from "./context.ts";

const KIND_ICON: Record<ShelfKind, typeof BookOpenText> = { book: BookOpenText, collection: FolderOpen, journal: CalendarDays };

/** Ile tekstów pokazuje szybkie okno; reszta czeka w pełnym wyszukiwaniu. */
const QUICK = 6;

function Fragment({ snippet }: { snippet: Snippet }) {
  const parts: (string | { key: number; text: string })[] = [];
  let cursor = 0;
  for (const [from, to] of snippet.marks) {
    if (from > cursor) parts.push(snippet.text.slice(cursor, from));
    parts.push({ key: from, text: snippet.text.slice(from, to) });
    cursor = to;
  }
  if (cursor < snippet.text.length) parts.push(snippet.text.slice(cursor));
  return (
    <>
      {snippet.clippedStart && "…"}
      {parts.map((part) =>
        typeof part === "string" ? (
          part
        ) : (
          <mark key={part.key} className="hit">
            {part.text}
          </mark>
        ),
      )}
    </>
  );
}

/** Szybkie przejście do tekstu, zbioru albo polecenia pod jednym skrótem; pełne wyniki ma widok wyszukiwania. */
export function CommandPalette({ open, onOpenChange, library, shelves }: { open: boolean; onOpenChange(open: boolean): void; library: Library; shelves: ShelfView[] }) {
  const shell = useShell();
  const screen = useFullscreen();
  const keys = useKeys();
  const [query, setQuery] = useState("");
  const q = fold(query.trim());

  const found = useMemo(() => {
    if (!open) return { rows: [], total: 0 };
    if (!q) {
      const recent = Object.values(library.works)
        .filter((w) => !w.trashed)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, QUICK);
      return { rows: recent.map((work) => ({ work, snippet: undefined as Snippet | undefined })), total: 0 };
    }
    const out = searchLibrary(query, { limit: QUICK, typing: true, snippets: 1, captures: false });
    const rows = out.hits.flatMap((hit) => {
      const work = library.works[hit.id];
      return work ? [{ work, snippet: hit.snippets[0] }] : [];
    });
    return { rows, total: out.total };
  }, [open, library, q, query]);
  const works = found.rows;
  const phrase = query.trim();

  const run = (action: () => void) => {
    onOpenChange(false);
    setQuery("");
    action();
  };
  const matches = (label: string) => !q || fold(label).includes(q);
  // `also` to słowa, po których polecenie też ma się znaleźć: „pełny ekran” szuka także wyjścia z niego.
  // `command` to polecenie ze skrótem (`lib/keys.ts`): pozycja pokazuje skrót, który autor ma teraz ustawiony.
  const every: { label: string; icon: typeof Plus; run(): void; also?: string; command?: CommandId }[] = [
    { label: "Szukaj w bibliotece", icon: Search, run: () => go({ name: "search" }), command: "search" },
    { label: "Nowy zapisek", icon: PenLine, run: shell.capture, command: "capture" },
    { label: "Nowa książka", icon: Plus, run: () => shell.newShelf("book"), command: "new-book" },
    { label: "Nowy dziennik", icon: Plus, run: () => shell.newShelf("journal"), command: "new-journal" },
    { label: "Nowa teczka", icon: Plus, run: () => shell.newShelf("collection"), command: "new-folder" },
    { label: "Dziś", icon: Sun, run: () => go({ name: "home" }), command: "home" },
    { label: "Zebrane", icon: Inbox, run: () => go({ name: "inbox" }), command: "inbox" },
    { label: "Statystyki", icon: ChartColumn, run: () => go({ name: "stats" }), command: "stats" },
    { label: "Ustawienia", icon: Settings, run: () => go({ name: "settings" }), command: "settings" },
    { label: "Skróty klawiszowe", icon: Keyboard, run: () => go({ name: "settings", section: "skroty" }), also: "klawiatura klawisze", command: "keys" },
    document.documentElement.classList.contains("dark")
      ? { label: "Motyw: papier (jasny)", icon: Sun, run: () => setTheme("light"), command: "theme" }
      : { label: "Motyw: przy świecy (ciemny)", icon: Moon, run: () => setTheme(getTheme() === "dark" ? "light" : "dark"), command: "theme" },
    ...(screen.offered ? [{ label: screen.label, icon: screen.on ? Minimize : Maximize, run: screen.toggle, also: "Pełny ekran", command: "fullscreen" as const }] : []),
  ];
  const actions = every.filter((a) => matches(a.label) || (a.also !== undefined && matches(a.also)));
  const places = shelves.filter((s) => matches(s.name));

  return (
    // Bez animacji zamykania: fokus wraca do tekstu dopiero, gdy okno zniknie, a litery wpisane przez ten czas
    // nie trafiają nigdzie. Autor, który po Esc pisze dalej, gubiłby początek słowa.
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={returnFocus}
      className="data-closed:animate-none!"
      title="Szybkie przejście"
      description="Znajdź tekst, zbiór albo polecenie."
    >
      <Command shouldFilter={false}>
      <CommandInput value={query} onValueChange={setQuery} placeholder="Tekst, zbiór albo polecenie…" />
      <CommandList>
        <CommandEmpty>Nic nie pasuje do „{query}”.</CommandEmpty>
        {works.length > 0 && (
          <CommandGroup heading={q ? "Teksty" : "Ostatnio zmieniane"}>
            {works.map(({ work, snippet }) => (
              <CommandItem
                key={work.id}
                value={`w-${work.id}`}
                onSelect={() =>
                  run(() => {
                    if (q) rememberSearch(phrase);
                    go({ name: "work", workId: work.id, ...(q && snippet ? { find: phrase, at: snippet.at } : {}) });
                  })
                }
              >
                <FileText />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {titleOf(work)} <span className="font-normal text-muted-foreground">· {work.shelf}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{snippet ? <Fragment snippet={snippet} /> : excerptOf(work, 90)}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {q && (
          <CommandGroup>
            <CommandItem value="szukaj-wszedzie" onSelect={() => run(() => go({ name: "search", query: phrase }))}>
              <Search />
              <span className="min-w-0 flex-1 truncate">
                {found.total > works.length ? `Wszystkie wyniki: ${plural(found.total, "tekst", "teksty", "tekstów")}` : `Szukaj „${phrase}” w całej bibliotece`}
              </span>
              <span className="hidden text-xs text-muted-foreground sm:inline">filtry, podgląd, pytania do AI</span>
            </CommandItem>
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
                <CommandItem key={action.label} value={`a-${action.label}`} aria-keyshortcuts={action.command && ariaKeys(action.command, keys)} onSelect={() => run(action.run)}>
                  <action.icon /> {action.label}
                  {action.command && keyHint(action.command, keys) && <CommandShortcut className="pointer-coarse:hidden">{keyHint(action.command, keys)}</CommandShortcut>}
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

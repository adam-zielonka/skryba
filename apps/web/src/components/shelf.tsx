import { Bookmark, BookOpenText, CalendarDays, Check, FolderInput, FolderOpen, MoreHorizontal, Settings2, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type BookCover, type BookPages, type ShelfKind, type ShelfTab, type ShelfView, bookPages, entryOf, isBlankWork, replaceWord, shelfViews, snapshotsOf, tabCounts, tabsOf } from "@skryba/core";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { act, createShelf, moveWorks, setWorksTab } from "../lib/actions.ts";
import { returnFocus } from "../lib/focus.ts";
import { plural } from "../lib/history.ts";
import { KIND_META, TINTS, tintOf } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import type { ListFilter } from "../lib/search.ts";
import { sync, useSync } from "../sync.ts";
import { FolderTabsRow } from "../views/FolderTabs.tsx";
import { JournalSetupRows } from "../views/JournalSetup.tsx";
import { BookCoverField, coverChanged } from "./BookCoverField.tsx";
import { BookPagesFields, changedPages, pageNames } from "./BookPagesFields.tsx";
import { Modal } from "./ui.tsx";

/**
 * Słowo z filtra listy, którego w bibliotece nie ma: lista pokazuje wtedy teksty z podobnym słowem
 * i mówi o tym wprost, tak jak okno wyszukiwania.
 */
export function FilterNote({ query, filter, onChange }: { query: string; filter: ListFilter | null; onChange(query: string): void }) {
  if (!filter || filter.corrections.length === 0 || filter.ids.size === 0) return null;
  return (
    <p className="text-sm" role="status" data-testid="filter-note">
      {filter.corrections.map((fix) => (
        <span key={fix.from} className="mr-2">
          Nie ma słowa „{fix.from}”. Pokazuję podobne:{" "}
          {/* Kropka trzyma się słowa: po przycisku przeglądarka może złamać wiersz. */}
          <span className="whitespace-nowrap">
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => onChange(replaceWord(query, fix.from, fix.to))}>
              {fix.to}
            </button>
            .
          </span>
        </span>
      ))}
    </p>
  );
}

export const KIND_ICON: Record<ShelfKind, typeof BookOpenText> = { book: BookOpenText, journal: CalendarDays, collection: FolderOpen };
export const KINDS: readonly ShelfKind[] = ["book", "journal", "collection"];

/** Znak zbioru: kolorowa kropka dziennika albo ikona książki i teczki. */
export function ShelfMark({ shelf, className }: { shelf: ShelfView; className?: string }) {
  if (shelf.kind === "journal") {
    return (
      <span className={cn("grid size-4 shrink-0 place-items-center", className)} aria-hidden>
        <span className="size-2.5 rounded-full" style={{ background: tintOf(shelf) }} />
      </span>
    );
  }
  const Icon = KIND_ICON[shelf.kind];
  return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-hidden />;
}

export function ColorPicker({ value, onChange }: { value: string | null; onChange(value: string): void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kolor">
      {TINTS.map((tint) => (
        // biome-ignore lint/a11y/useSemanticElements: kolorowe pola wyboru zamiast systemowych radio
        <button
          key={tint.name}
          type="button"
          role="radio"
          aria-checked={value === tint.name}
          aria-label={tint.label}
          title={tint.label}
          onClick={() => onChange(tint.name)}
          className="grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-background transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-checked:ring-2 aria-checked:ring-foreground/70"
          style={{ background: `var(--tint-${tint.name})` }}
        >
          {value === tint.name && <Check className="size-4 text-white" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

/** Zaznaczanie wielu tekstów naraz; `null` oznacza, że tryb zaznaczania jest wyłączony. */
export function useSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  return {
    selected,
    active: selected !== null,
    count: selected?.size ?? 0,
    has: (id: string) => selected?.has(id) ?? false,
    start: (ids: string[] = []) => setSelected(new Set(ids)),
    stop: () => setSelected(null),
    toggle: (id: string) =>
      setSelected((current) => {
        const next = new Set(current ?? []);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    /** Zaznacza wszystkie podane; gdy wszystkie już są zaznaczone — odznacza je. */
    toggleMany: (ids: string[]) =>
      setSelected((current) => {
        const next = new Set(current ?? []);
        const all = ids.every((id) => next.has(id));
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        return next;
      }),
  };
}

export type Selection = ReturnType<typeof useSelection>;

/** Pasek działań na zaznaczonych tekstach, przyklejony do dołu listy. */
export function SelectionBar({
  selection,
  visible,
  from,
  kind,
  tabs = [],
}: {
  selection: Selection;
  visible: string[];
  from?: string;
  /** Rodzaj proponowany dla nowego zbioru. */
  kind?: ShelfKind;
  /** Zakładki teczki, z której pochodzą teksty: okno „Przenieś do…” pozwala wtedy przenieść zaznaczone także między nimi. */
  tabs?: readonly ShelfTab[];
}) {
  const [moving, setMoving] = useState(false);
  if (!selection.active) return null;
  const ids = [...(selection.selected ?? [])];
  const toTab = (tab: ShelfTab | null) => {
    const moved = setWorksTab(ids, tab?.id ?? null);
    if (moved > 0) sync().notify(tab ? `${plural(moved, "tekst stoi", "teksty stoją", "tekstów stoi")} teraz w zakładce „${tab.name}”.` : `${plural(moved, "tekst stoi", "teksty stoją", "tekstów stoi")} teraz bez zakładki.`);
    setMoving(false);
    selection.stop();
  };
  const allVisible = visible.length > 0 && visible.every((id) => selection.has(id));
  return (
    <>
      <div className="sticky bottom-3 z-10 mx-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-xl border bg-popover px-3 py-2 shadow-lg" role="toolbar" aria-label="Zaznaczone teksty">
        <span className="px-1 text-sm font-medium tabular-nums">Zaznaczono: {ids.length}</span>
        <Button variant="ghost" size="sm" onClick={() => selection.toggleMany(visible)}>
          {allVisible ? "Odznacz widoczne" : `Zaznacz widoczne (${visible.length})`}
        </Button>
        <span className="flex-1" />
        <Button size="sm" disabled={ids.length === 0} onClick={() => setMoving(true)}>
          <FolderInput data-icon="inline-start" /> Przenieś do…
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={ids.length === 0}
          onClick={() => {
            // Pustych tekstów kosz nie pokazuje, więc obietnica przywrócenia dotyczy tylko pozostałych.
            let kept = 0;
            let blank = 0;
            for (const workId of ids) {
              const work = entryOf(sync().getState().library.works, workId);
              if (!act("work.trashed", { workId })) continue;
              if (work && isBlankWork(work)) blank++;
              else kept++;
            }
            const said: string[] = [];
            if (kept > 0) said.push(`${plural(kept, "tekst trafił", "teksty trafiły", "tekstów trafiło")} do kosza. Przywrócisz ${kept === 1 ? "go" : "je"} w Ustawieniach.`);
            if (blank > 0) said.push(`${plural(blank, "pusty tekst został usunięty", "puste teksty zostały usunięte", "pustych tekstów zostało usuniętych")}.`);
            if (said.length > 0) sync().notify(said.join(" "));
            selection.stop();
          }}
        >
          <Trash2 data-icon="inline-start" /> Do kosza
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={selection.stop} aria-label="Zakończ zaznaczanie">
          <X />
        </Button>
      </div>
      {moving && (
        <MoveDialog
          count={ids.length}
          from={from}
          kind={kind}
          tabs={tabs}
          onTab={toTab}
          onClose={() => setMoving(false)}
          onMove={(shelf) => {
            const moved = moveWorks(ids, shelf);
            sync().notify(`Przeniesiono ${plural(moved, "tekst", "teksty", "tekstów")} do „${shelf}”.`);
            setMoving(false);
            selection.stop();
          }}
        />
      )}
    </>
  );
}

/**
 * Wybór zbioru docelowego; pozwala też od razu założyć nowy. Z teczki, która ma zakładki, okno prowadzi najpierw do
 * nich: przeniesienie do zakładki zostawia tekst w teczce, więc stoi osobno od zbiorów.
 */
export function MoveDialog({
  count,
  from,
  kind: defaultKind,
  tabs = [],
  onTab,
  onMove,
  onClose,
}: {
  count: number;
  from?: string;
  kind?: ShelfKind;
  tabs?: readonly ShelfTab[];
  onTab?(tab: ShelfTab | null): void;
  onMove(shelf: string): void;
  onClose(): void;
}) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ShelfKind>(defaultKind ?? shelves.find((s) => s.name === from)?.kind ?? "collection");
  const taken = shelves.some((s) => s.name === name.trim());
  const held = useMemo(() => tabCounts(shelves.find((s) => s.name === from)?.works ?? [], tabs), [shelves, from, tabs]);
  const row = "flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

  const create = (event: FormEvent) => {
    event.preventDefault();
    const target = name.trim();
    if (!target || taken) return;
    if (createShelf(target, kind)) onMove(target);
  };

  return (
    <Modal
      title="Przenieś do…"
      description={`Wybierz ${onTab && tabs.length > 0 ? "zakładkę tej teczki albo inny zbiór" : "zbiór"} dla ${count === 1 ? "tego tekstu" : plural(count, "tekstu", "tekstów", "tekstów")}. Historia zmian przenosi się razem z ${count === 1 ? "nim" : "nimi"}.`}
      onClose={onClose}
    >
      {/* `min-w-0`: okno jest siatką, a jej pozycja bez tego rośnie do najdłuższej nazwy zamiast ją skracać. */}
      <div className="flex min-w-0 flex-col gap-4">
        {onTab && tabs.length > 0 && (
          <section className="flex flex-col gap-1" aria-label="Zakładki tej teczki">
            <h3 className="label px-1">Zakładki tej teczki</h3>
            {tabs.map((tab) => (
              <button key={tab.id} type="button" onClick={() => onTab(tab)} className={row}>
                <Bookmark className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{tab.name}</span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{held.counts.get(tab.id) ?? 0}</span>
              </button>
            ))}
            <button type="button" onClick={() => onTab(null)} className={cn(row, "font-normal")}>
              <span className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Bez zakładki</span>
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{held.loose}</span>
            </button>
          </section>
        )}
        {KINDS.map((group) => {
          const list = shelves.filter((s) => s.kind === group && s.name !== from);
          if (list.length === 0) return null;
          return (
            <section key={group} className="flex flex-col gap-1">
              <h3 className="label px-1">{KIND_META[group].plural}</h3>
              {list.map((shelf) => (
                <button
                  key={shelf.name}
                  type="button"
                  onClick={() => onMove(shelf.name)}
                  className="flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ShelfMark shelf={shelf} />
                  <span className="min-w-0 flex-1 truncate">{shelf.name}</span>
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{shelf.works.length}</span>
                </button>
              ))}
            </section>
          );
        })}
        <form onSubmit={create} className="flex flex-col gap-2 rounded-lg bg-muted p-3">
          <Label htmlFor="move-new-name">Albo załóż nowy zbiór</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="move-new-name" className="min-w-40 flex-1 bg-background" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nazwa, np. Podróże" maxLength={120} />
            <KindSelect value={kind} onChange={setKind} className="w-36 bg-background" />
          </div>
          {taken && <p className="text-xs text-destructive">Zbiór o tej nazwie już istnieje — wybierz go z listy powyżej.</p>}
          <Button type="submit" variant="outline" className="bg-background" disabled={!name.trim() || taken}>
            Załóż i przenieś
          </Button>
        </form>
      </div>
    </Modal>
  );
}

export function KindSelect({ value, onChange, className, id }: { value: ShelfKind; onChange(kind: ShelfKind): void; className?: string; id?: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as ShelfKind)}>
      <SelectTrigger id={id} className={className} aria-label="Rodzaj zbioru">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {KINDS.map((kind) => (
          <SelectItem key={kind} value={kind}>
            {KIND_META[kind].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Nowy zbiór: najpierw rodzaj (bo od niego zależy, jak zbiór się zachowuje), potem nazwa. */
export function NewShelfDialog({ initialKind, onClose }: { initialKind: ShelfKind; onClose(): void }) {
  const { library } = useSync();
  const [kind, setKind] = useState<ShelfKind>(initialKind);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const taken = shelfViews(library).some((s) => s.name === name.trim());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const shelf = name.trim();
    if (!shelf || taken) return;
    if (createShelf(shelf, kind, kind === "journal" && color ? { color } : {})) {
      onClose();
      go({ name: "shelf", shelf });
    }
  };

  return (
    <Modal title="Nowy zbiór" description="Rodzaj decyduje o tym, jak zbiór porządkuje teksty. Można go później zmienić." onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Rodzaj zbioru">
          {KINDS.map((option) => {
            const Icon = KIND_ICON[option];
            return (
              // biome-ignore lint/a11y/useSemanticElements: karty wyboru z opisem
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={kind === option}
                onClick={() => setKind(option)}
                className="flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-checked:border-primary aria-checked:bg-primary-soft/60"
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Icon className="size-4 text-primary" aria-hidden /> {KIND_META[option].label}
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground">{KIND_META[option].hint}</span>
              </button>
            );
          })}
        </div>
        <Field label="Nazwa" htmlFor="new-shelf-name">
          {/* biome-ignore lint/a11y/noAutofocus: okno otwiera się na wyraźne życzenie */}
          <Input id="new-shelf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus placeholder={kind === "book" ? "Tytuł książki" : kind === "journal" ? "np. Sennik, Podróże" : "np. Opowiadania, Pomysły"} />
          {taken && <p className="text-xs text-destructive">Zbiór o tej nazwie już istnieje.</p>}
        </Field>
        {kind === "journal" && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Kolor na osi czasu</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={!name.trim() || taken}>
            Utwórz
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Ustawienia zbioru: nazwa, opis, rodzaj oraz to, co dotyczy tylko książki albo dziennika. */
export function ShelfSettingsDialog({ shelf, onClose }: { shelf: ShelfView; onClose(): void }) {
  const { library } = useSync();
  const meta = shelf.meta;
  const [name, setName] = useState(shelf.name);
  const [description, setDescription] = useState(meta?.description ?? "");
  const [kind, setKind] = useState<ShelfKind>(shelf.kind);
  const [color, setColor] = useState<string | null>(meta?.color ?? null);
  const [author, setAuthor] = useState(meta?.author ?? "");
  const [subtitle, setSubtitle] = useState(meta?.subtitle ?? "");
  const [goalWords, setGoalWords] = useState(meta?.goal ? String(meta.goal.words) : "");
  const [deadline, setDeadline] = useState(meta?.goal?.deadline ?? "");
  const deadlineField = useRef<HTMLInputElement>(null);
  const [pages, setPages] = useState<BookPages>(() => bookPages(meta));
  const [cover, setCover] = useState<BookCover | null>(meta?.cover ?? null);
  const [asking, setAsking] = useState(false);
  const lastFocus = useRef<HTMLElement | null>(null);
  // Strony dodatkowe to tekst autora: do zapisania idą tylko te, które zmienił, a okno nie zamyka się z nimi bez pytania.
  const unsaved = kind === "book" ? changedPages(pages, meta) : {};
  // Wybrany obraz jest już na serwerze, ale przy książce zostaje dopiero po zapisaniu: okno pyta też o niego.
  const newCover = kind === "book" && coverChanged(cover, meta?.cover);
  const unsavedNames = [pageNames(unsaved), newCover ? "okładka" : ""].filter(Boolean).join(", ");
  const dirty = unsavedNames !== "";

  const target = name.trim();
  const taken = target !== shelf.name && shelfViews(library).some((s) => s.name === target);
  const words = Number.parseInt(goalWords.replace(/\s/g, ""), 10);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!target || taken) return;
    // Data niepełna albo spoza kalendarza wraca z pola jako pusty tekst, a rok z literówką jako data
    // sprzed tysiąca lat. Żadnej z nich nie bierzemy za termin (ani za jego brak): autor ma ją poprawić.
    if (deadlineField.current && !deadlineField.current.validity.valid) {
      deadlineField.current.reportValidity();
      return;
    }
    const ok = act("shelf.set", {
      shelf: shelf.name,
      kind,
      description: description.trim(),
      ...(kind === "journal" ? { color } : {}),
      ...(kind === "book" ? { author: author.trim(), subtitle: subtitle.trim(), goal: Number.isFinite(words) && words > 0 ? { words, deadline: deadline || null } : null, ...unsaved, ...(newCover ? { cover } : {}) } : {}),
    });
    if (!ok) return;
    if (target !== shelf.name) {
      if (!act("shelf.renamed", { from: shelf.name, to: target })) return;
      go({ name: "shelf", shelf: target });
    }
    onClose();
  };

  const remove = () => {
    if (act("shelf.removed", { shelf: shelf.name })) {
      onClose();
      go({ name: shelf.kind === "journal" ? "journal" : "writing" });
    }
  };

  // Escape, dotknięcie obok okna, „Anuluj” i przycisk zamknięcia przechodzą tędy: przy niezapisanej stronie najpierw pytanie.
  const requestClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };

  // Zbiór bez tekstów bywa niepusty: szablony wpisu, pytania na dziś, zakładki, strony dodatkowe i migawki książki to praca autora,
  // a usunięcie zbioru zabiera je bez drogi powrotnej. O taki zbiór program najpierw pyta; pusty znika jak dotąd,
  // od razu. Liczy się to, co leży w bibliotece, nie to, co autor właśnie wpisał w tym oknie.
  const [removing, setRemoving] = useState(false);
  const templates = meta?.templates?.length ?? 0;
  const questions = meta?.questions?.length ?? 0;
  const snapshots = snapshotsOf(library, shelf.name).length;
  const tabs = tabsOf(meta).length;
  const savedPages = bookPages(meta);
  // Źródło motta jest częścią strony z mottem; samo, bez motta, liczy się jako strona.
  const extraPages = Object.keys(savedPages).filter((page) => page !== "mottoSource" || !("motto" in savedPages)).length;
  const keptParts = [
    templates > 0 ? plural(templates, "szablon wpisu", "szablony wpisu", "szablonów wpisu") : "",
    questions > 0 ? plural(questions, "pytanie na dziś", "pytania na dziś", "pytań na dziś") : "",
    extraPages > 0 ? plural(extraPages, "stronę dodatkową książki", "strony dodatkowe książki", "stron dodatkowych książki") : "",
    // Migawki zostają w dzienniku, ale bez książki nie ma widoku, z którego dałoby się je otworzyć.
    snapshots > 0 ? plural(snapshots, "migawkę książki", "migawki książki", "migawek książki") : "",
    tabs > 0 ? plural(tabs, "zakładkę", "zakładki", "zakładek") : "",
  ].filter(Boolean);
  const kept = keptParts.length > 1 ? `${keptParts.slice(0, -1).join(", ")} i ${keptParts[keptParts.length - 1]}` : (keptParts[0] ?? "");
  // Pytanie znika samo, gdy przestaje być o co pytać (listy opróżniło inne urządzenie albo przybył tekst),
  // i samo nie wraca: usunięcie zbioru zaczyna się zawsze od naciśnięcia przycisku.
  const askable = kept !== "" && shelf.works.length === 0;
  useEffect(() => {
    if (!askable) setRemoving(false);
  }, [askable]);

  return (
    <Modal title="Ustawienia zbioru" onClose={requestClose}>
      <form
        onSubmit={save}
        className="flex flex-col gap-4"
        onFocus={(event) => {
          lastFocus.current = event.target;
        }}
      >
        <Field label="Nazwa" htmlFor="shelf-name">
          <Input id="shelf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          {taken && <p className="text-xs text-destructive">Zbiór o tej nazwie już istnieje.</p>}
        </Field>
        <Field label="Opis" htmlFor="shelf-description">
          <Textarea id="shelf-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="O czym jest ten zbiór — w jednym, dwóch zdaniach" />
        </Field>
        <Field label="Rodzaj" htmlFor="shelf-kind" hint={KIND_META[kind].hint}>
          <KindSelect id="shelf-kind" value={kind} onChange={setKind} className="w-full sm:w-56" />
        </Field>
        {kind === "journal" && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Kolor na osi czasu</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
        )}
        {/* Tylko dla zbioru, który już jest dziennikiem: okna wpisów zapisują od razu, a nie z tym formularzem. */}
        {kind === "journal" && shelf.kind === "journal" && <JournalSetupRows shelf={shelf} />}
        {kind === "collection" && shelf.kind === "collection" && <FolderTabsRow shelf={shelf} />}
        {kind === "book" && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Autor na stronie tytułowej" htmlFor="shelf-author">
                <Input id="shelf-author" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={120} />
              </Field>
              <Field label="Podtytuł" htmlFor="shelf-subtitle">
                <Input id="shelf-subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={200} />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Cel: liczba słów" htmlFor="shelf-goal" hint="Powieść ma zwykle 60–100 tysięcy słów. Zostaw puste, jeśli nie chcesz celu.">
                <Input id="shelf-goal" inputMode="numeric" value={goalWords} onChange={(e) => setGoalWords(e.target.value.replace(/[^\d\s]/g, ""))} placeholder="np. 60000" />
              </Field>
              <Field label="Termin" htmlFor="shelf-deadline" hint="Z terminem Skryba policzy, ile słów dziennie trzeba pisać.">
                <Input id="shelf-deadline" ref={deadlineField} type="date" min="1000-01-01" max="9999-12-31" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
              </Field>
            </div>
            <BookCoverField value={cover} saved={meta?.cover} title={target || shelf.name} onChange={setCover} />
            <BookPagesFields value={pages} onChange={setPages} />
          </>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" disabled={shelf.works.length > 0} onClick={() => (kept ? setRemoving(true) : remove())}>
            <Trash2 data-icon="inline-start" /> Usuń zbiór
          </Button>
          {shelf.works.length > 0 && <span className="text-xs text-muted-foreground">Usunąć można tylko pusty zbiór.</span>}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={requestClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={!target || taken}>
            Zapisz
          </Button>
        </div>
      </form>
      <AlertDialog open={asking && dirty} onOpenChange={setAsking}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // Pytania nie otworzył żaden przycisk, więc samo nie wie, dokąd oddać fokus: wraca tam, gdzie autor pisał.
            event.preventDefault();
            lastFocus.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Porzucić niezapisane zmiany?</AlertDialogTitle>
            <AlertDialogDescription>
              Niezapisane w tym oknie: {unsavedNames}. {Object.keys(unsaved).length > 0 ? "Po porzuceniu nie da się tego odzyskać." : "Po porzuceniu okładka zostanie taka, jaka była."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Wróć do ustawień</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onClose}>
              Porzuć
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={removing && askable} onOpenChange={setRemoving}>
        <AlertDialogContent onCloseAutoFocus={returnFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle className="[overflow-wrap:anywhere]">Usunąć zbiór „{shelf.name}”?</AlertDialogTitle>
            <AlertDialogDescription>Razem ze zbiorem usuniesz {kept}. Tego nie da się cofnąć.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Zostaw zbiór</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>
              Usuń zbiór
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Modal>
  );
}

/** Menu „więcej” w nagłówku zbioru: działania widoku i ustawienia zbioru. */
export function ShelfMenuButton({ shelf, children }: { shelf: ShelfView; children?: ReactNode }) {
  const [settings, setSettings] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Więcej działań">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {children}
          <DropdownMenuItem onSelect={() => setSettings(true)}>
            <Settings2 /> Ustawienia zbioru
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {settings && <ShelfSettingsDialog shelf={shelf} onClose={() => setSettings(false)} />}
    </>
  );
}

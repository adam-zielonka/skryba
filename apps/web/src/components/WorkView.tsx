import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  FolderInput,
  History,
  Info,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  MoreHorizontal,
  ScanSearch,
  Search,
  SpellCheck,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Origin, type Range, type ShelfView, type Work, type WorkRole, byEntryTime, countWords, manuscript, matchRanges, newId, shelfViews } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { act, dropIfUntouched, moveWorks } from "../lib/actions.ts";
import { formatDay, formatRelative, plural } from "../lib/history.ts";
import { ROLE_LABEL } from "../lib/meta.ts";
import { type Spot, rememberSpot, spotOf } from "../lib/place.ts";
import { type Route, go, href, replaceRoute } from "../lib/router.ts";
import { highlighterFor } from "../lib/search.ts";
import { useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";
import { AskPanel, CoherencePanel, DictionaryPanel, ProofreadPanel } from "./AiPanels.tsx";
import { Editor, type EditorHandle } from "./Editor.tsx";
import { HistoryPanel, RevisionDiff, useRevisions } from "./HistoryPanel.tsx";
import { StatusMenu } from "./bits.tsx";
import { MoveDialog, ShelfMark } from "./shelf.tsx";
import { Modal } from "./ui.tsx";

type PanelName = "history" | "proofread" | "dictionary" | "coherence" | "ask";

/** Po tylu milisekundach bez pisania powstaje nowa wersja. */
const IDLE_SAVE_MS = 8_000;
/** Przy pisaniu bez przerwy wersja powstaje najpóźniej po tylu milisekundach. */
const MAX_UNSAVED_MS = 60_000;

const TOOLS: { name: PanelName; label: string; icon: typeof History }[] = [
  { name: "history", label: "Historia", icon: History },
  { name: "proofread", label: "Korekta", icon: SpellCheck },
  { name: "dictionary", label: "Słownik", icon: BookOpen },
  { name: "coherence", label: "Spójność", icon: ScanSearch },
  { name: "ask", label: "Zapytaj", icon: MessageCircleQuestion },
];

/** Po tylu milisekundach bez pisania wyróżnienia szukanych słów doganiają zmieniony tekst. */
const HITS_REFRESH_MS = 400;

export function WorkView({ work, find, at }: { work: Work; /** Zapytanie, z którego autor przyszedł: jego trafienia są wyróżnione. */ find?: string; /** Położenie trafienia, od którego zacząć. */ at?: number }) {
  const { library, link, pendingCount } = useSync();
  const shell = useShell();
  const [dialog, setDialog] = useState<"details" | "move" | null>(null);
  const editor = useRef<EditorHandle>(null);
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [selectedRevision, setSelectedRevision] = useState<string | null>(null);
  const [words, setWords] = useState(() => countWords(work.text));
  const [dirty, setDirty] = useState(false);
  const [incoming, setIncoming] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [, tick] = useState(0);
  // Tekst otwiera się tam, gdzie autor go zostawił; trafienie z wyszukiwania ma pierwszeństwo.
  const [initialSpot] = useState(() => (find ? null : spotOf(work.id)));
  const onSpot = useCallback((spot: Spot) => rememberSpot(work.id, spot), [work.id]);

  /** Treść ostatniej wersji zapisanej z tego edytora (albo wczytanej z biblioteki). */
  const committed = useRef(work.text);
  /**
   * To, co jest teraz w edytorze. Trzymane osobno, bo przy wychodzeniu z utworu
   * edytor znika wcześniej, niż zdążymy zapisać ostatnią wersję.
   */
  const latest = useRef(work.text);
  /** Wersja, na której opiera się to, co jest teraz w edytorze. */
  const base = useRef(work.headRevisionId);
  const aiFixes = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const maxTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const workId = work.id;

  const commit = useCallback(() => {
    clearTimeout(idleTimer.current);
    clearTimeout(maxTimer.current);
    maxTimer.current = undefined;
    const text = latest.current;
    if (text === committed.current) return;
    const revisionId = newId();
    const origin: Origin = aiFixes.current > 0 ? "ai" : "editor";
    const reason = sync().dispatch("work.revised", {
      workId,
      revisionId,
      baseRevisionId: base.current,
      text,
      origin,
      ...(aiFixes.current > 0 ? { note: `Korekta: ${plural(aiFixes.current, "poprawka", "poprawki", "poprawek")}` } : {}),
    });
    if (reason) {
      sync().notify(reason);
      return;
    }
    committed.current = text;
    base.current = revisionId;
    aiFixes.current = 0;
    setDirty(false);
    setIncoming(false);
  }, [workId]);

  // Trafienia wyszukiwania w tym tekście. Bieżące to zawsze to, przy którym stoi kursor.
  const highlighter = useMemo(() => (find ? highlighterFor(find) : null), [find]);
  const [hitCount, setHitCount] = useState(0);
  const [activeHit, setActiveHit] = useState(-1);
  const hitsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const paintHits = useCallback(
    (pick: (ranges: Range[], cursor: number) => number, reveal: boolean) => {
      const ranges = highlighter ? matchRanges(latest.current, highlighter) : [];
      const active = ranges.length > 0 ? pick(ranges, editor.current?.cursor() ?? 0) : -1;
      editor.current?.setHits(ranges, active, reveal);
      setHitCount(ranges.length);
      setActiveHit(active);
    },
    [highlighter],
  );
  const underCursor = useCallback((ranges: Range[], cursor: number) => ranges.findIndex(([from, to]) => from <= cursor && cursor <= to), []);

  useEffect(() => {
    paintHits((ranges) => {
      if (at === undefined) return 0;
      const index = ranges.findIndex(([, to]) => to > at);
      return index < 0 ? ranges.length - 1 : index;
    }, true);
    return () => clearTimeout(hitsTimer.current);
  }, [paintHits, at]);

  const stepHit = (delta: 1 | -1) =>
    paintHits((ranges, cursor) => {
      if (delta > 0) {
        const next = ranges.findIndex(([from]) => from > cursor);
        return next < 0 ? 0 : next;
      }
      const previous = ranges.findLastIndex(([from]) => from < cursor);
      return previous < 0 ? ranges.length - 1 : previous;
    }, true);

  const onChange = useCallback(
    (text: string) => {
      latest.current = text;
      setWords(countWords(text));
      setDirty(text !== committed.current);
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(commit, IDLE_SAVE_MS);
      maxTimer.current ??= setTimeout(commit, MAX_UNSAVED_MS);
      if (highlighter) {
        clearTimeout(hitsTimer.current);
        hitsTimer.current = setTimeout(() => paintHits(underCursor, false), HITS_REFRESH_MS);
      }
    },
    [commit, highlighter, paintHits, underCursor],
  );

  // Zapis przy wyjściu z utworu i gdy karta lub aplikacja znika z ekranu.
  useEffect(() => {
    const flush = () => {
      commit();
      sync().persistNow();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
      // Po zapisie i po zmianie trasy: nowy wpis, w którym nic nie powstało, nie zostaje w bibliotece.
      setTimeout(() => dropIfUntouched(workId), 0);
    };
  }, [commit]);

  // Nowa wersja z innego urządzenia: wczytaj ją, chyba że tutaj są niezapisane zmiany.
  useEffect(() => {
    if (work.headRevisionId === base.current) return;
    if (latest.current === committed.current) {
      editor.current?.setText(work.text);
      latest.current = work.text;
      committed.current = work.text;
      base.current = work.headRevisionId;
      setWords(countWords(work.text));
      setIncoming(false);
      paintHits(underCursor, false);
    } else {
      setIncoming(true);
    }
  }, [work.headRevisionId, work.text, paintHits, underCursor]);

  // Odświeżanie napisu „zapisano … temu”.
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const history = useRevisions(work, panel === "history", refresh);
  const shelf = useMemo(() => shelfViews(library).find((s) => s.name === work.shelf), [library, work.shelf]);
  const place = useMemo(() => placeOf(library, shelf, work), [library, shelf, work]);
  const focus = shell.focus;
  const shelfRoute: Route = shelf ? { name: "shelf", shelf: shelf.name } : { name: "home" };

  const update = (patch: { title?: string; date?: string | null }) => act("work.updated", { workId, ...patch });

  const takeIncoming = () => {
    editor.current?.setText(work.text);
    latest.current = work.text;
    committed.current = work.text;
    base.current = work.headRevisionId;
    clearTimeout(idleTimer.current);
    clearTimeout(maxTimer.current);
    maxTimer.current = undefined;
    setWords(countWords(work.text));
    setDirty(false);
    setIncoming(false);
    paintHits(underCursor, false);
  };

  const toggle = (name: PanelName) => {
    setPanel((current) => (current === name ? null : name));
    setSelectedRevision(null);
  };

  const setFocus = shell.setFocus;
  const enterFocus = () => {
    setPanel(null);
    setSelectedRevision(null);
    setFocus(true);
    editor.current?.focus();
  };

  // Escape wychodzi z trybu skupienia.
  useEffect(() => {
    if (!focus) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocus(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, setFocus]);

  const trash = () => {
    commit();
    if (!act("work.trashed", { workId })) return;
    sync().notify(`„${work.title || "Bez tytułu"}” jest w koszu. Przywrócisz go w Ustawieniach.`);
    go(shelfRoute);
  };

  const status = dirty
    ? "Piszesz… zapis za chwilę"
    : link === "online"
      ? pendingCount > 0
        ? "Wysyłam na serwer…"
        : `Zapisano ${formatRelative(work.updatedAt)}`
      : "Zapisano na tym urządzeniu";

  const step = (target: Work | undefined, label: string, Icon: typeof ChevronLeft) => (
    <Tooltip>
      <TooltipTrigger asChild>
        {target ? (
          <Button asChild variant="ghost" size="icon-sm">
            <a href={href({ name: "work", workId: target.id })} aria-label={`${label}: ${target.title || "Bez tytułu"}`}>
              <Icon />
            </a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" disabled aria-label={label}>
            <Icon />
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{target ? `${label}: ${target.title || "Bez tytułu"}` : label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className={cn("flex h-full min-h-0", focus && "focus-mode")}>
      <section className="relative flex min-w-0 flex-1 flex-col">
        {focus ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-end p-2 safe-top">
            <Button variant="ghost" size="sm" className="pointer-events-auto text-muted-foreground opacity-60 hover:opacity-100 focus-visible:opacity-100" onClick={() => setFocus(false)}>
              <Minimize2 data-icon="inline-start" /> Wyjdź ze skupienia
            </Button>
          </div>
        ) : (
          <header className="border-b bg-background safe-top">
            <div className="flex h-12 items-center gap-1 pr-2 pl-1 md:pl-4">
              <Button asChild variant="ghost" size="icon" className="shrink-0 md:hidden">
                <a href={href(shelfRoute)} aria-label={`Wróć: ${work.shelf}`}>
                  <ArrowLeft />
                </a>
              </Button>
              <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm" aria-label="Położenie tekstu">
                <a href={href(shelfRoute)} className={cn("flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground", place.chapters && "max-md:hidden")}>
                  {shelf && <ShelfMark shelf={shelf} />}
                  <span className="truncate">{work.shelf}</span>
                </a>
                {place.chapters ? (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-ink-3 max-md:hidden" aria-hidden />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="shrink-0 gap-1 px-1.5 text-sm font-medium">
                          Rozdział {place.number} z {place.chapters.length} <ChevronDown className="size-3 opacity-60" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="max-h-[60dvh] w-72">
                        {place.items.map((item) =>
                          item.type === "part" ? (
                            <DropdownMenuLabel key={item.id} className="text-xs tracking-wide uppercase">
                              {item.title}
                            </DropdownMenuLabel>
                          ) : (
                            <DropdownMenuItem key={item.work.id} onSelect={() => go({ name: "work", workId: item.work.id })}>
                              <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{item.number}</span>
                              <span className="min-w-0 flex-1 truncate">{item.work.title || "Bez tytułu"}</span>
                              {item.work.id === work.id && <Check className="ml-auto" />}
                            </DropdownMenuItem>
                          ),
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                ) : place.label ? (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-ink-3" aria-hidden />
                    <span className="shrink-0 px-1 text-muted-foreground">{place.label}</span>
                  </>
                ) : null}
              </nav>
              {place.siblings && (
                <div className="flex shrink-0 items-center">
                  {step(place.previous, place.previousLabel, ChevronLeft)}
                  {step(place.next, place.nextLabel, ChevronRight)}
                </div>
              )}
              <StatusMenu work={work} compact dense />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Więcej działań">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuItem onSelect={() => setDialog("details")}>
                    <Info /> Szczegóły tekstu
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog("move")}>
                    <FolderInput /> Przenieś do…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={enterFocus}>
                    <Maximize2 /> Tryb skupienia
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={trash}>
                    <Trash2 /> Do kosza
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 px-2 md:px-4">
              <input
                key={`title-${work.id}`}
                className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 font-serif text-xl font-semibold placeholder:text-ink-3 hover:bg-muted focus:bg-muted focus:outline-none md:text-2xl"
                defaultValue={work.title}
                placeholder="Tytuł"
                aria-label="Tytuł utworu"
                onBlur={(event) => {
                  const title = event.target.value.trim();
                  if (title !== work.title) update({ title });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                    editor.current?.focus();
                  }
                }}
              />
              {(shelf?.kind === "journal" || work.date) && (
                <EntryDate value={work.date} onCommit={(date) => update({ date })} />
              )}
              {(work.time || work.place) && (
                <button type="button" className="hidden max-w-56 shrink-0 truncate rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted sm:block" onClick={() => setDialog("details")} title="Godzina i miejsce pisania — kliknij, żeby zmienić">
                  {[work.time, work.place].filter(Boolean).join(" · ")}
                </button>
              )}
            </div>
            <nav className="flex gap-0.5 overflow-x-auto px-2 pt-1 pb-2 md:px-4" aria-label="Narzędzia">
              {TOOLS.map((tool) => (
                <Button key={tool.name} variant={panel === tool.name ? "secondary" : "ghost"} size="sm" aria-pressed={panel === tool.name} onClick={() => toggle(tool.name)} className={cn("shrink-0", panel !== tool.name && "text-muted-foreground")}>
                  <tool.icon data-icon="inline-start" /> {tool.label}
                </Button>
              ))}
            </nav>
          </header>
        )}

        {find && !focus && (
          <div className="flex shrink-0 items-center gap-1 border-b bg-muted/60 py-1 pr-1.5 pl-3 text-sm md:pl-5" role="search" aria-label="Szukane w tym tekście" data-testid="find-bar">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <a href={href({ name: "search", query: find })} className="min-w-0 truncate rounded px-1 font-medium hover:bg-accent" title="Wróć do wyników wyszukiwania">
              {find}
            </a>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-live="polite" data-testid="find-count">
              {hitCount === 0 ? "brak w treści" : activeHit >= 0 ? `${activeHit + 1} z ${hitCount}` : plural(hitCount, "trafienie", "trafienia", "trafień")}
            </span>
            <span className="flex-1" />
            <Button variant="ghost" size="icon-sm" disabled={hitCount === 0} onClick={() => stepHit(-1)} aria-label="Poprzednie trafienie">
              <ChevronLeft className="rotate-90" />
            </Button>
            <Button variant="ghost" size="icon-sm" disabled={hitCount === 0} onClick={() => stepHit(1)} aria-label="Następne trafienie">
              <ChevronRight className="rotate-90" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => replaceRoute({ name: "work", workId })} aria-label="Zdejmij wyróżnienia szukanych słów">
              <X />
            </Button>
          </div>
        )}

        {work.conflict && (
          <Banner>
            <span>Ten tekst zapisano równolegle na dwóch urządzeniach. Obie wersje są w historii — nic nie przepadło.</span>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setFocus(false);
                setPanel("history");
                setSelectedRevision(work.conflict?.otherRevisionId ?? null);
              }}
            >
              Pokaż drugą wersję
            </button>
            <button type="button" className="btn" onClick={() => act("work.conflict-resolved", { workId })}>
              Zostaw bieżącą
            </button>
          </Banner>
        )}
        {incoming && (
          <Banner>
            <span>Na innym urządzeniu zapisano nowszą wersję, a tutaj masz niezapisane zmiany.</span>
            <button type="button" className="btn" onClick={takeIncoming}>
              Wczytaj tamtą
            </button>
            <button type="button" className="btn" onClick={commit}>
              Zapisz moją jako nowszą
            </button>
          </Banner>
        )}

        <div className="relative min-h-0 flex-1">
          <div className={`h-full ${selectedRevision ? "hidden" : ""}`}>
            <Editor ref={editor} docKey={work.id} initialText={work.text} onChange={onChange} initialSpot={initialSpot} onSpot={onSpot} />
          </div>
          {selectedRevision && (
            <div className="absolute inset-0 bg-background">
              <RevisionDiff
                work={work}
                revisions={history.revisions}
                revisionId={selectedRevision}
                currentText={latest.current}
                onBack={() => setSelectedRevision(null)}
                onLabeled={() => setTimeout(() => setRefresh((n) => n + 1), 800)}
                onRestored={(text, revisionId) => {
                  editor.current?.setText(text);
                  latest.current = text;
                  committed.current = text;
                  base.current = revisionId;
                  setWords(countWords(text));
                  setDirty(false);
                  setSelectedRevision(null);
                  paintHits(underCursor, false);
                }}
              />
            </div>
          )}
        </div>

        <footer className={cn("flex items-center justify-between gap-3 px-4 py-1.5 text-xs text-ink-3 safe-bottom", focus ? "opacity-70" : "border-t bg-background")}>
          <span className="tabular-nums">{plural(words, "słowo", "słowa", "słów")}</span>
          <span className="inline-flex items-center gap-1.5" aria-live="polite">
            {link !== "online" && <CloudOff className="size-3.5" aria-hidden />}
            {status}
          </span>
        </footer>
      </section>

      {panel === "history" && (
        <HistoryPanel
          work={work}
          revisions={history.revisions}
          error={history.error}
          selected={selectedRevision}
          onSelect={(id) => {
            commit();
            setSelectedRevision(id);
            // Na węższym ekranie panel zasłania porównanie, więc po wyborze go chowamy.
            if (id && window.matchMedia("(max-width: 1279px)").matches) setPanel(null);
          }}
          onClose={() => {
            setPanel(null);
            setSelectedRevision(null);
          }}
        />
      )}
      {panel === "proofread" && (
        <ProofreadPanel
          work={work}
          editor={editor}
          onClose={() => setPanel(null)}
          onApplied={(count) => {
            aiFixes.current += count;
          }}
        />
      )}
      {panel === "dictionary" && <DictionaryPanel work={work} editor={editor} onClose={() => setPanel(null)} />}
      {panel === "coherence" && <CoherencePanel work={work} editor={editor} onClose={() => setPanel(null)} />}
      {panel === "ask" && <AskPanel work={work} editor={editor} onClose={() => setPanel(null)} />}

      {dialog === "details" && <DetailsDialog work={work} shelf={shelf} onClose={() => setDialog(null)} />}
      {dialog === "move" && (
        <MoveDialog
          count={1}
          from={work.shelf}
          onClose={() => setDialog(null)}
          onMove={(target) => {
            if (moveWorks([workId], target)) sync().notify(`Przeniesiono do „${target}”.`);
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

interface Place {
  /** Rozdziały książki, gdy tekst jest rozdziałem rękopisu. */
  chapters: Work[] | null;
  items: ReturnType<typeof manuscript>["items"];
  number: number;
  /** Opis miejsca, gdy tekst nie jest rozdziałem (notatka, odłożony fragment). */
  label: string | null;
  siblings: boolean;
  previous: Work | undefined;
  next: Work | undefined;
  previousLabel: string;
  nextLabel: string;
}

/** Gdzie tekst leży w swoim zbiorze i co jest przed nim i po nim. */
function placeOf(library: Parameters<typeof manuscript>[0], shelf: ShelfView | undefined, work: Work): Place {
  const none: Place = { chapters: null, items: [], number: 0, label: null, siblings: false, previous: undefined, next: undefined, previousLabel: "", nextLabel: "" };
  if (!shelf) return none;
  if (shelf.kind === "book") {
    const book = manuscript(library, shelf.name);
    const index = book.chapters.findIndex((w) => w.id === work.id);
    if (index < 0) return { ...none, label: ROLE_LABEL[work.role ?? "note"] };
    return { ...none, chapters: book.chapters, items: book.items, number: index + 1, siblings: true, previous: book.chapters[index - 1], next: book.chapters[index + 1], previousLabel: "Poprzedni rozdział", nextLabel: "Następny rozdział" };
  }
  if (shelf.kind === "journal" && work.date) {
    const dated = shelf.works.filter((w) => w.date !== null).sort(byEntryTime);
    const index = dated.findIndex((w) => w.id === work.id);
    return { ...none, siblings: dated.length > 1, previous: dated[index - 1], next: dated[index + 1], previousLabel: "Wcześniejszy wpis", nextLabel: "Późniejszy wpis" };
  }
  return none;
}

const ROLES: WorkRole[] = ["manuscript", "note", "cut"];

/**
 * Data wpisu w nagłówku. Przy wpisywaniu roku z klawiatury przeglądarka podaje po drodze
 * daty z roku 2, 20 i 201; zapisuje się dopiero pełny rok, żeby historia nie zbierała pomyłek.
 */
function EntryDate({ value, onCommit }: { value: string | null; onCommit(date: string | null): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="date"
      aria-label="Data wpisu"
      className="h-8 shrink-0 rounded-md bg-transparent px-2 text-sm text-muted-foreground hover:bg-muted focus:bg-muted focus:outline-none"
      value={draft ?? value ?? ""}
      onChange={(event) => {
        const next = event.target.value;
        if (next !== "" && next < "1000") return setDraft(next);
        setDraft(null);
        if (next !== (value ?? "")) onCommit(next || null);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function DetailsDialog({ work, shelf, onClose }: { work: Work; shelf: ShelfView | undefined; onClose(): void }) {
  const [synopsis, setSynopsis] = useState(work.synopsis ?? "");
  const [tags, setTags] = useState(work.tags.join(", "));
  const [date, setDate] = useState(work.date ?? "");
  const [time, setTime] = useState(work.time ?? "");
  const [place, setPlace] = useState(work.place ?? "");
  const [role, setRole] = useState<WorkRole>(work.role ?? "manuscript");

  const save = (event: FormEvent) => {
    event.preventDefault();
    const nextTags = [...new Set(tags.split(",").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))];
    const ok = act("work.updated", {
      workId: work.id,
      ...(synopsis.trim() !== (work.synopsis ?? "") ? { synopsis: synopsis.trim() } : {}),
      ...(nextTags.join("\n") !== work.tags.join("\n") ? { tags: nextTags } : {}),
      ...((date || null) !== work.date ? { date: date || null } : {}),
      ...(time !== (work.time ?? "") ? { time: time || null } : {}),
      ...(place.trim() !== (work.place ?? "") ? { place: place.trim() || null } : {}),
      ...(role !== (work.role ?? "manuscript") ? { role } : {}),
    });
    if (ok) onClose();
  };

  return (
    <Modal title="Szczegóły tekstu" onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-synopsis">Streszczenie</Label>
          <Textarea id="work-synopsis" rows={3} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} placeholder="Jedno–dwa zdania: o czym jest ten tekst. Widać je w konspekcie i na fiszkach." maxLength={2000} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-tags">Etykiety</Label>
          <Input id="work-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="np. morze, dzieciństwo" />
          <p className="text-xs text-muted-foreground">Oddziel przecinkami. Po etykietach można filtrować listy tekstów.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-date">Data</Label>
            <Input id="work-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-time">Godzina</Label>
            <Input id="work-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="work-place">Miejsce</Label>
            <Input id="work-place" value={place} onChange={(e) => setPlace(e.target.value)} placeholder="np. Kraków, Planty" maxLength={300} />
          </div>
          {shelf?.kind === "book" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="work-role">Miejsce w książce</Label>
              <Select value={role} onValueChange={(value) => setRole(value as WorkRole)}>
                <SelectTrigger id="work-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {ROLE_LABEL[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Utworzono {formatDay(work.createdAt)} · {plural(work.revisionCount, "wersja", "wersje", "wersji")} w historii
          {work.source ? ` · źródło: ${work.source}` : ""}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit">Zapisz</Button>
        </div>
      </form>
    </Modal>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-warn-soft px-4 py-2 text-sm text-warn" role="status">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      {children}
    </div>
  );
}

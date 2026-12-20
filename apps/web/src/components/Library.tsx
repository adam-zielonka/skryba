import { ChevronRight, Inbox, Plus, Search, Settings, X } from "lucide-react";
import { useMemo, useState } from "react";
import { type Work, excerpt, newId, search } from "@skryba/core";
import { formatShortDate } from "../lib/history.ts";
import { type Route, go, href } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";

const OPEN_KEY = "skryba.shelves";
/** Półka z większą liczbą datowanych utworów dzieli się na lata. */
const YEAR_GROUPS_FROM = 24;

function loadOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

function byDateThenTitle(a: Work, b: Work): number {
  if (a.date && b.date) return b.date.localeCompare(a.date) || a.title.localeCompare(b.title, "pl");
  if (a.date) return -1;
  if (b.date) return 1;
  return a.title.localeCompare(b.title, "pl", { numeric: true });
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function createWork(shelf: string, text = "", title = ""): string | null {
  const workId = newId();
  const reason = sync().dispatch("work.created", {
    workId,
    revisionId: newId(),
    title,
    shelf,
    date: today(),
    text,
    origin: "editor",
  });
  if (reason) {
    sync().notify(reason);
    return null;
  }
  return workId;
}

export function Library({ route }: { route: Route }) {
  const { library } = useSync();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(loadOpen);
  const activeId = route.name === "work" ? route.workId : null;
  const active = activeId ? library.works[activeId] : undefined;

  const works = useMemo(() => Object.values(library.works).filter((w) => !w.trashed), [library.works]);
  const groups = useMemo(() => {
    const map = new Map<string, Work[]>();
    for (const work of works) {
      const list = map.get(work.shelf);
      if (list) list.push(work);
      else map.set(work.shelf, [work]);
    }
    return [...map.entries()]
      .map(([name, list]) => ({ name, works: list.sort(byDateThenTitle) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pl"));
  }, [works]);
  const hits = useMemo(() => (query.trim() ? search(works, query) : null), [works, query]);
  const waiting = Object.values(library.captures).filter((c) => c.status !== "filed" && c.status !== "discarded").length;

  const isOpen = (key: string, fallback: boolean) => open[key] ?? fallback;
  const toggle = (key: string, fallback: boolean) => {
    const next = { ...open, [key]: !isOpen(key, fallback) };
    setOpen(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };

  const addWork = () => {
    const id = createWork(active?.shelf ?? groups[0]?.name ?? "Szkice");
    if (id) go({ name: "work", workId: id });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-paper-2">
      <header className="flex items-center gap-1 px-4 pt-3 pb-2 safe-top">
        <a href={href({ name: "library" })} className="mr-auto font-serif text-2xl font-semibold tracking-tight">
          Skryba
        </a>
        <a href={href({ name: "settings" })} className="btn-ghost" aria-label="Ustawienia" title="Ustawienia">
          <Settings className="size-5" aria-hidden />
        </a>
        <button type="button" className="btn-primary" onClick={addWork}>
          <Plus className="size-4" aria-hidden /> Nowy utwór
        </button>
      </header>

      <div className="space-y-2 px-3 pb-2">
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            className="field pl-9"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Szukaj w tytułach i treści"
            aria-label="Szukaj w bibliotece"
          />
          {query && (
            <button type="button" className="absolute top-1/2 right-1 -translate-y-1/2 p-2 text-ink-3" onClick={() => setQuery("")} aria-label="Wyczyść wyszukiwanie">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </label>
        <a
          href={href({ name: "inbox" })}
          className={`flex min-h-11 items-center gap-2.5 rounded-lg px-3 font-medium ${route.name === "inbox" ? "bg-ink text-paper" : "hover:bg-paper-3"}`}
        >
          <Inbox className="size-4.5" aria-hidden />
          Skrzynka zapisków
          {waiting > 0 && (
            <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${route.name === "inbox" ? "bg-paper text-ink" : "bg-accent text-accent-ink"}`}>
              {waiting}
            </span>
          )}
        </a>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-24 min-[900px]:pb-4" aria-label="Utwory">
        {hits ? (
          <>
            <p className="label px-1 py-2">{hits.length === 0 ? "Nic nie znaleziono" : `Znalezione: ${hits.length}`}</p>
            <ul className="space-y-0.5">
              {hits.map((hit) => {
                const work = library.works[hit.workId];
                return work ? <WorkLink key={work.id} work={work} active={work.id === activeId} detail={hit.snippet || undefined} showShelf /> : null;
              })}
            </ul>
          </>
        ) : works.length === 0 ? (
          <p className="px-2 py-6 text-sm leading-relaxed text-ink-2">
            Biblioteka jest pusta. Zacznij od przycisku „Nowy utwór” albo dodaj zapisek: tekst, zdjęcie kartki lub nagranie.
          </p>
        ) : (
          groups.map((group) => {
            const containsActive = group.works.some((w) => w.id === activeId);
            const fallback = containsActive || group.works.length <= 12 || groups.length === 1;
            const expanded = isOpen(group.name, fallback) || containsActive;
            const years = [...new Set(group.works.map((w) => w.date?.slice(0, 4) ?? ""))];
            const byYear = group.works.length > YEAR_GROUPS_FROM && years.filter(Boolean).length > 1;
            return (
              <section key={group.name} className="mt-1">
                <ShelfToggle label={group.name || "Bez półki"} count={group.works.length} expanded={expanded} onClick={() => toggle(group.name, fallback)} />
                {expanded &&
                  (byYear ? (
                    years.map((year, index) => {
                      const key = `${group.name}/${year}`;
                      const inYear = group.works.filter((w) => (w.date?.slice(0, 4) ?? "") === year);
                      const yearOpen = isOpen(key, index === 0) || inYear.some((w) => w.id === activeId);
                      return (
                        <div key={key} className="ml-3 border-l border-line pl-1">
                          <ShelfToggle label={year || "Bez daty"} count={inYear.length} expanded={yearOpen} onClick={() => toggle(key, index === 0)} small />
                          {yearOpen && (
                            <ul className="space-y-0.5">
                              {inYear.map((work) => (
                                <WorkLink key={work.id} work={work} active={work.id === activeId} />
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <ul className="space-y-0.5">
                      {group.works.map((work) => (
                        <WorkLink key={work.id} work={work} active={work.id === activeId} />
                      ))}
                    </ul>
                  ))}
              </section>
            );
          })
        )}
      </nav>
    </div>
  );
}

function ShelfToggle({ label, count, expanded, onClick, small }: { label: string; count: number; expanded: boolean; onClick(): void; small?: boolean }) {
  return (
    <button
      type="button"
      className={`flex w-full items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-paper-3 ${small ? "min-h-9 text-sm text-ink-2" : "min-h-10 font-semibold"}`}
      onClick={onClick}
      aria-expanded={expanded}
    >
      <ChevronRight className={`size-4 shrink-0 text-ink-3 transition-transform ${expanded ? "rotate-90" : ""}`} aria-hidden />
      <span className="truncate">{label}</span>
      <span className="ml-auto text-xs font-normal text-ink-3 tabular-nums">{count}</span>
    </button>
  );
}

function WorkLink({ work, active, detail, showShelf }: { work: Work; active: boolean; detail?: string; showShelf?: boolean }) {
  const meta = [showShelf ? work.shelf : null, work.date ? formatShortDate(work.date) : null].filter(Boolean).join(" · ");
  return (
    <li>
      <a
        href={href({ name: "work", workId: work.id })}
        aria-current={active ? "page" : undefined}
        className={`block rounded-lg px-3 py-2 ${active ? "bg-paper shadow-[inset_3px_0_0_var(--accent)]" : "hover:bg-paper-3"}`}
      >
        <span className="flex items-baseline gap-2">
          <span className={`truncate font-serif text-[16px] ${work.title ? "" : "text-ink-3 italic"}`}>{work.title || "Bez tytułu"}</span>
          {work.conflict && <span className="shrink-0 text-xs font-semibold text-warn">dwie wersje</span>}
          {meta && <span className="ml-auto shrink-0 text-xs text-ink-3 tabular-nums">{meta}</span>}
        </span>
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-ink-2">{detail ?? (excerpt(work.text, 90) || "pusty")}</span>
      </a>
    </li>
  );
}

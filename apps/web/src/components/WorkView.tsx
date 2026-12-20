import {
  ArrowLeft,
  BookOpen,
  CloudOff,
  History,
  MessageCircleQuestion,
  ScanSearch,
  SpellCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Origin, type Work, countWords, newId, shelves } from "@skryba/core";
import { formatRelative, plural } from "../lib/history.ts";
import { go } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
import { AskPanel, CoherencePanel, DictionaryPanel, ProofreadPanel } from "./AiPanels.tsx";
import { Editor, type EditorHandle } from "./Editor.tsx";
import { HistoryPanel, RevisionDiff, useRevisions } from "./HistoryPanel.tsx";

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

export function WorkView({ work }: { work: Work }) {
  const { library, link, pendingCount } = useSync();
  const editor = useRef<EditorHandle>(null);
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [selectedRevision, setSelectedRevision] = useState<string | null>(null);
  const [words, setWords] = useState(() => countWords(work.text));
  const [dirty, setDirty] = useState(false);
  const [incoming, setIncoming] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [, tick] = useState(0);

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

  const onChange = useCallback(
    (text: string) => {
      latest.current = text;
      setWords(countWords(text));
      setDirty(text !== committed.current);
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(commit, IDLE_SAVE_MS);
      maxTimer.current ??= setTimeout(commit, MAX_UNSAVED_MS);
    },
    [commit],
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
    } else {
      setIncoming(true);
    }
  }, [work.headRevisionId, work.text]);

  // Odświeżanie napisu „zapisano … temu”.
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const history = useRevisions(work, panel === "history", refresh);
  const shelfNames = useMemo(() => shelves(library).map((s) => s.name), [library]);

  const update = (patch: { title?: string; shelf?: string; date?: string | null }) => {
    const reason = sync().dispatch("work.updated", { workId, ...patch });
    if (reason) sync().notify(reason);
  };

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
  };

  const toggle = (name: PanelName) => {
    setPanel((current) => (current === name ? null : name));
    setSelectedRevision(null);
  };

  const status = dirty
    ? "Piszesz… zapis za chwilę"
    : link === "online"
      ? pendingCount > 0
        ? "Wysyłam na serwer…"
        : `Zapisano ${formatRelative(work.updatedAt)}`
      : "Zapisano na tym urządzeniu";

  return (
    <div className="flex h-full min-h-0">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-line bg-paper safe-top">
          <div className="flex items-center gap-1 px-2 pt-2 min-[900px]:px-4">
            <button type="button" className="btn-ghost min-[900px]:hidden" onClick={() => go({ name: "library" })} aria-label="Wróć do biblioteki">
              <ArrowLeft className="size-5" aria-hidden />
            </button>
            <input
              key={`title-${work.id}`}
              className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 font-serif text-xl font-semibold placeholder:text-ink-3 hover:bg-paper-2 focus:bg-paper-2 min-[900px]:text-2xl"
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
            <button
              type="button"
              className="btn-ghost"
              aria-label="Przenieś do kosza"
              title="Przenieś do kosza"
              onClick={() => {
                commit();
                const reason = sync().dispatch("work.trashed", { workId });
                if (reason) sync().notify(reason);
                else {
                  sync().notify(`„${work.title || "Bez tytułu"}” jest w koszu. Przywrócisz go w Ustawieniach.`);
                  go({ name: "library" });
                }
              }}
            >
              <Trash2 className="size-4.5" aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-1 text-sm text-ink-2 min-[900px]:px-6">
            <label className="flex items-center gap-1.5">
              <span className="text-ink-3">Półka</span>
              <input
                key={`shelf-${work.id}-${work.shelf}`}
                className="w-32 rounded-md bg-transparent px-1.5 py-1 hover:bg-paper-2 focus:bg-paper-2"
                defaultValue={work.shelf}
                list="shelf-names"
                onBlur={(event) => {
                  const shelf = event.target.value.trim() || "Szkice";
                  if (shelf !== work.shelf) update({ shelf });
                }}
              />
              <datalist id="shelf-names">
                {shelfNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-ink-3">Data</span>
              <input
                type="date"
                className="rounded-md bg-transparent px-1.5 py-1 hover:bg-paper-2 focus:bg-paper-2"
                value={work.date ?? ""}
                onChange={(event) => update({ date: event.target.value || null })}
              />
            </label>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-2 min-[900px]:px-4" aria-label="Narzędzia">
            {TOOLS.map((tool) => (
              <button
                key={tool.name}
                type="button"
                aria-pressed={panel === tool.name}
                onClick={() => toggle(tool.name)}
                className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                  panel === tool.name ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-3 hover:text-ink"
                }`}
              >
                <tool.icon className="size-4" aria-hidden /> {tool.label}
              </button>
            ))}
          </nav>
        </header>

        {work.conflict && (
          <Banner tone="warn">
            <span>Ten utwór zapisano równolegle na dwóch urządzeniach. Obie wersje są w historii — nic nie przepadło.</span>
            <button type="button" className="btn" onClick={() => { setPanel("history"); setSelectedRevision(work.conflict?.otherRevisionId ?? null); }}>
              Pokaż drugą wersję
            </button>
            <button type="button" className="btn" onClick={() => sync().dispatch("work.conflict-resolved", { workId })}>
              Zostaw bieżącą
            </button>
          </Banner>
        )}
        {incoming && (
          <Banner tone="warn">
            <span>Na innym urządzeniu zapisano nowszą wersję, a tutaj masz niezapisane zmiany.</span>
            <button type="button" className="btn" onClick={takeIncoming}>Wczytaj tamtą</button>
            <button type="button" className="btn" onClick={commit}>Zapisz moją jako nowszą</button>
          </Banner>
        )}

        <div className="relative min-h-0 flex-1">
          <div className={`h-full ${selectedRevision ? "hidden" : ""}`}>
            <Editor ref={editor} docKey={work.id} initialText={work.text} onChange={onChange} />
          </div>
          {selectedRevision && (
            <div className="absolute inset-0 bg-paper">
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
                }}
              />
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line bg-paper px-4 py-1.5 text-xs text-ink-3 safe-bottom">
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
            // Na wąskim ekranie panel zasłania porównanie, więc po wyborze go chowamy.
            if (id && window.matchMedia("(max-width: 1099px)").matches) setPanel(null);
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
    </div>
  );
}

function Banner({ tone, children }: { tone: "warn"; children: React.ReactNode }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-sm ${tone === "warn" ? "bg-warn-soft text-warn" : ""}`} role="status">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      {children}
    </div>
  );
}

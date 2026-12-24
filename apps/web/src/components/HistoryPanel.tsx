import { diffWordsWithSpace } from "diff";
import { ArrowLeft, RotateCcw, Tag } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type RevisionMeta, type Work, newId } from "@skryba/core";
import { firstRevision, formatDay, formatTime, groupSessions, originLabel, plural } from "../lib/history.ts";
import { sync, useSync } from "../sync.ts";
import { Chip, ErrorNote, Hint, Panel, Spinner, errorMessage } from "./ui.tsx";

interface Props {
  work: Work;
  revisions: RevisionMeta[] | null;
  error: string | null;
  /** Wybrana wersja; widok porównania zajmuje wtedy miejsce edytora. */
  selected: string | null;
  onSelect(revisionId: string | null): void;
  onClose(): void;
}

/** Lista wersji utworu z serwera; `refresh` wymusza ponowne wczytanie (np. po nazwaniu wersji). */
export function useRevisions(work: Work, enabled: boolean, refresh: number): { revisions: RevisionMeta[] | null; error: string | null } {
  const [revisions, setRevisions] = useState<RevisionMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { link } = useSync();
  // biome-ignore lint/correctness/useExhaustiveDependencies: lista odświeża się, gdy przybywa wersji
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    sync()
      .backend.revisions(work.id)
      .then(
        (list) => {
          if (!cancelled) {
            setRevisions(list);
            setError(null);
          }
        },
        (e) => {
          if (!cancelled) setError(errorMessage(e));
        },
      );
    return () => {
      cancelled = true;
    };
  }, [work.id, work.revisionCount, link, enabled, refresh]);
  return { revisions, error };
}

export function HistoryPanel({ work, revisions, error, selected, onSelect, onClose }: Props) {
  const { link } = useSync();
  const sessions = useMemo(() => (revisions ? groupSessions(revisions) : []), [revisions]);
  const first = useMemo(() => (revisions ? firstRevision(revisions) : null), [revisions]);
  const [open, setOpen] = useState<string | null>(null);

  let lastDay = "";
  return (
    <Panel title="Historia zmian" onClose={onClose}>
      {link !== "online" && !revisions && (
        <Hint>Historia jest przechowywana na serwerze. Pojawi się, gdy wróci połączenie; pisać możesz bez niego.</Hint>
      )}
      {error && link === "online" && <ErrorNote>{error}</ErrorNote>}
      {!revisions && !error && link === "online" && <Spinner label="Wczytuję historię…" />}
      {revisions && (
        <Hint>
          {plural(revisions.length, "wersja", "wersje", "wersji")}. Wybierz wersję, żeby zobaczyć, co się w niej zmieniło.
        </Hint>
      )}
      <ol className="space-y-1">
        {sessions.map((session) => {
          const newest = session.revisions[0];
          if (!newest) return null;
          const oldest = session.revisions[session.revisions.length - 1] ?? newest;
          const showDay = session.day !== lastDay;
          lastDay = session.day;
          const expanded = open === newest.id;
          const isCurrent = newest.id === work.headRevisionId;
          return (
            <li key={newest.id}>
              {showDay && <p className="label mt-4 mb-1.5">{formatDay(newest.at)}</p>}
              <button
                type="button"
                onClick={() => onSelect(newest.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                  selected === newest.id ? "border-primary bg-primary-soft" : "border-transparent hover:bg-paper-3"
                }`}
              >
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium tabular-nums">
                    {session.revisions.length > 1 ? `${formatTime(oldest.at)}–${formatTime(newest.at)}` : formatTime(newest.at)}
                  </span>
                  {isCurrent && <Chip tone="accent">bieżąca</Chip>}
                  {newest.label && <Chip tone="add">{newest.label}</Chip>}
                  {newest.origin !== "editor" && <Chip>{originLabel(newest.origin, newest.id === first)}</Chip>}
                </span>
                <span className="mt-0.5 block text-sm text-ink-2">
                  {newest.device} · {plural(newest.words, "słowo", "słowa", "słów")}
                  {newest.note ? ` · ${newest.note}` : ""}
                </span>
              </button>
              {session.revisions.length > 1 && (
                <div className="pl-3">
                  <button type="button" className="py-1 text-xs font-medium text-ink-3 hover:text-ink" onClick={() => setOpen(expanded ? null : newest.id)}>
                    {expanded ? "Zwiń" : `Pokaż ${plural(session.revisions.length, "zapis", "zapisy", "zapisów")} z tej sesji`}
                  </button>
                  {expanded && (
                    <ol className="mb-2 border-l border-line pl-2">
                      {session.revisions.map((revision) => (
                        <li key={revision.id}>
                          <button
                            type="button"
                            onClick={() => onSelect(revision.id)}
                            className={`w-full rounded px-2 py-1 text-left text-sm tabular-nums ${
                              selected === revision.id ? "bg-primary-soft text-primary" : "text-ink-2 hover:bg-paper-3"
                            }`}
                          >
                            {formatTime(revision.at)} · {plural(revision.words, "słowo", "słowa", "słów")}
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

type Against = "previous" | "current";

/** Porównanie wybranej wersji z poprzednią albo z bieżącą; pokazywane w miejscu edytora. */
export function RevisionDiff({ work, revisions, revisionId, currentText, blocked, onBack, onRestored, onLabeled }: {
  work: Work;
  revisions: RevisionMeta[] | null;
  revisionId: string;
  currentText: string;
  /** Powód, dla którego wersji nie da się teraz przywrócić: w edytorze jest treść, której nie udało się zapisać. */
  blocked?: string | null;
  onBack(): void;
  onRestored(text: string, revisionId: string): void;
  onLabeled(): void;
}) {
  const [against, setAgainst] = useState<Against>("previous");
  const [texts, setTexts] = useState<{ selected: string; previous: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [labelling, setLabelling] = useState(false);

  const index = revisions?.findIndex((r) => r.id === revisionId) ?? -1;
  const revision = index >= 0 ? revisions?.[index] : undefined;
  const previous = index >= 0 ? revisions?.[index + 1] : undefined;
  const previousId = previous?.id ?? null;
  const known = revisions !== null;

  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    setTexts(null);
    setError(null);
    const backend = sync().backend;
    Promise.all([
      backend.revisionText(work.id, revisionId),
      previousId ? backend.revisionText(work.id, previousId) : Promise.resolve(null),
    ]).then(
      ([selectedText, previousText]) => {
        if (!cancelled) setTexts({ selected: selectedText, previous: previousText });
      },
      (e) => {
        if (!cancelled) setError(errorMessage(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [work.id, revisionId, previousId, known]);

  const parts = useMemo(() => {
    if (!texts) return null;
    if (against === "current") return diffWordsWithSpace(texts.selected, currentText);
    return diffWordsWithSpace(texts.previous ?? "", texts.selected);
  }, [texts, against, currentText]);

  const changed = parts?.some((p) => p.added || p.removed) ?? false;
  const isCurrent = revisionId === work.headRevisionId;

  const restore = () => {
    if (!texts || !revision) return;
    const newRevision = newId();
    const reason = sync().dispatch("work.revised", {
      workId: work.id,
      revisionId: newRevision,
      baseRevisionId: work.headRevisionId,
      text: texts.selected,
      origin: "restore",
      note: `Przywrócono wersję z ${formatDay(revision.at)}, ${formatTime(revision.at)}`,
    });
    if (reason) sync().notify(reason);
    else onRestored(texts.selected, newRevision);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper-2 px-3 py-2">
        <button type="button" className="btn-ghost" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden /> Wróć do pisania
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-line p-0.5 text-sm" role="group" aria-label="Z czym porównać">
            {(["previous", "current"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={against === option}
                onClick={() => setAgainst(option)}
                className={`rounded-md px-2.5 py-1.5 font-medium ${against === option ? "bg-ink text-paper" : "text-ink-2"}`}
              >
                {option === "previous" ? "Co zmieniła" : "Różnice z bieżącą"}
              </button>
            ))}
          </div>
          <button type="button" className="btn" onClick={() => setLabelling(true)} disabled={!revision}>
            <Tag className="size-4" aria-hidden /> Nazwij
          </button>
          <button type="button" className="btn-primary" onClick={restore} disabled={!texts || isCurrent || Boolean(blocked)}>
            <RotateCcw className="size-4" aria-hidden /> Przywróć
          </button>
        </div>
      </div>
      {blocked && <p className="border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn">{blocked}</p>}
      {revision && (
        <p className="border-b border-line px-4 py-2 text-sm text-ink-2">
          Wersja z {formatDay(revision.at)}, {formatTime(revision.at)} · {revision.device} · {originLabel(revision.origin, revisions !== null && revision.id === firstRevision(revisions))}
          {revision.label ? ` · „${revision.label}”` : ""}
          {against === "previous"
            ? previous
              ? " — zielone dopisano, czerwone usunięto względem wersji poprzedniej."
              : " — to pierwsza wersja tekstu."
            : " — czerwone jest tylko w tej wersji, zielone tylko w bieżącej."}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="diff prose-text mx-auto max-w-[44rem] px-5 py-5 whitespace-pre-wrap">
          {error && <ErrorNote>{error}</ErrorNote>}
          {!parts && !error && <Spinner label="Wczytuję wersję…" />}
          {parts && !changed && against === "current" && <Hint>Ta wersja ma taką samą treść jak bieżąca.</Hint>}
          {parts?.map((part, i) =>
            part.added ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: fragmenty różnic nie mają własnych identyfikatorów
              <ins key={i}>{part.value}</ins>
            ) : part.removed ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: jak wyżej
              <del key={i}>{part.value}</del>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: jak wyżej
              <span key={i}>{part.value}</span>
            ),
          )}
        </div>
      </div>
      {labelling && revision && (
        <LabelForm
          initial={revision.label ?? ""}
          onCancel={() => setLabelling(false)}
          onSave={(label) => {
            const reason = sync().dispatch("revision.labeled", { workId: work.id, revisionId, label: label || null });
            if (reason) sync().notify(reason);
            else onLabeled();
            setLabelling(false);
          }}
        />
      )}
    </div>
  );
}

function LabelForm({ initial, onSave, onCancel }: { initial: string; onSave(label: string): void; onCancel(): void }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-line bg-paper-2 px-4 py-3 safe-bottom"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(value.trim());
      }}
    >
      <label className="flex min-w-48 flex-1 items-center gap-2 text-sm">
        <span className="shrink-0 text-ink-2">Nazwa wersji</span>
        {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
        <input className="field" value={value} onChange={(e) => setValue(e.target.value)} placeholder="np. pierwsza pełna wersja" maxLength={80} autoFocus />
      </label>
      <button type="submit" className="btn-primary">Zapisz nazwę</button>
      <button type="button" className="btn" onClick={onCancel}>Anuluj</button>
    </form>
  );
}

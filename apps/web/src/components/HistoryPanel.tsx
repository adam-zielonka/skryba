import { diffWordsWithSpace } from "diff";
import { ArrowLeft, RotateCcw, Tag } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type RevisionMeta, type Work, countWords, entryOf, newId } from "@skryba/core";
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

/**
 * Po tylu milisekundach od otwarcia tekstu jego historia idzie po cichu na urządzenie, żeby była potem bez sieci.
 * Krótkie zajrzenie do tekstu niczego nie pobiera.
 */
const VISIT_AFTER_MS = 1500;

/** Co urządzenie samo wie o historii tekstu: wersje zachowane, wersje z kolejki i to, czego mu brakuje. */
interface DeviceHistory {
  /** Wersje od najnowszej, na górze te, które czekają na wysłanie; `null`, dopóki urządzenie nie sprawdziło, co ma. */
  revisions: RevisionMeta[] | null;
  /** Wersje, które powstały tutaj i jeszcze nie wyszły na serwer. */
  unsent: ReadonlySet<string>;
  /** Wersje, których treść jest na urządzeniu: zachowana, w kolejce albo bieżąca. */
  held: ReadonlySet<string>;
  /** Tylu wersji tekstu nie ma na liście: urządzenie ich nie pobrało. */
  missing: number;
}

const NOTHING: DeviceHistory = { revisions: null, unsent: new Set(), held: new Set(), missing: 0 };
const unsubscribed = () => () => {};

/**
 * `watching` mówi, czy ktoś na tę historię patrzy. Widok tekstu woła hak zawsze, a patrzy tylko przy otwartym
 * panelu: ciche dociąganie historii w tle nie może przerysowywać edytora przy każdej zachowanej wersji.
 */
function useDeviceHistory(work: Work, watching = true): DeviceHistory {
  const state = useSync();
  const history = sync().history;
  const kept = useSyncExternalStore(watching ? history.subscribe : unsubscribed, () => (watching ? history.view(work.id) : null));
  // biome-ignore lint/correctness/useExhaustiveDependencies: kolejka zmienia się razem ze stanem aplikacji
  const queue = useMemo(() => (watching ? sync().queuedRevisions(work.id) : null), [work.id, state, watching]);
  return useMemo(() => {
    if (!kept || !queue) return NOTHING;
    const known = new Set(kept.revisions?.map((revision) => revision.id));
    // Wersja z kolejki, którą serwer już przyjął, jest też na liście z serwera: tam zostaje, tu znika.
    const waiting = queue.revisions.filter((revision) => !known.has(revision.id));
    const unsent = new Set(waiting.map((revision) => revision.id));
    const held = new Set([...kept.held, ...queue.revisions.map((revision) => revision.id), work.headRevisionId]);
    if (!kept.revisions) return { revisions: null, unsent, held, missing: 0 };
    // Wersja z kolejki nie ma jeszcze numeru zdarzenia. Dostaje numer ponad wszystkie z serwera, w kolejności
    // powstania: jest od nich nowsza, a kto szuka po numerze najstarszej wersji tekstu, nie może trafić na nią.
    const queued: RevisionMeta[] = waiting.map((revision, index) => ({
      id: revision.id,
      seq: Number.MAX_SAFE_INTEGER - waiting.length + 1 + index,
      at: revision.at,
      device: revision.device,
      origin: revision.origin,
      ...(revision.note ? { note: revision.note } : {}),
      words: countWords(revision.text),
      chars: revision.text.length,
    }));
    const revisions = [...queued.reverse(), ...kept.revisions].map((revision) => {
      // Nazwa nadana bez sieci jest widoczna od razu, choć serwer jeszcze o niej nie wie.
      if (!queue.labels.has(revision.id)) return revision;
      const { label: _sent, ...rest } = revision;
      const label = queue.labels.get(revision.id);
      return label ? { ...rest, label } : rest;
    });
    return { revisions, unsent, held, missing: Math.max(0, work.revisionCount - revisions.length) };
  }, [kept, queue, work.headRevisionId, work.revisionCount]);
}

/** Autor został w tekście: jego historia idzie po cichu na urządzenie. Stan biblioteki z tej chwili, nie z chwili otwarcia. */
function keepQuietly(workId: string, left: () => boolean): void {
  const work = entryOf(sync().getState().library.works, workId);
  if (!work) return;
  const queued = sync().queuedRevisions(workId).revisions.length;
  // Tyle wersji ma serwer według kopii biblioteki: bez tych, które czekają w kolejce. Bieżącą treść biblioteka
  // już ma, więc o nią nie trzeba pytać; chyba że bieżąca jest wersja z kolejki, której serwer jeszcze nie zna.
  void sync().history.visit(workId, work.revisionCount - queued, left, queued === 0 ? { id: work.headRevisionId, text: work.text } : undefined);
}

/**
 * Treść wersji: z kolejki, z biblioteki (bieżąca), z historii zachowanej na urządzeniu, a przy połączeniu
 * z serwera. `null` znaczy, że urządzenie jej nie ma, a serwera nie ma jak zapytać.
 */
function revisionText(workId: string, revisionId: string, online: boolean): Promise<string | null> {
  const queued = sync().queuedRevisions(workId).revisions.find((revision) => revision.id === revisionId);
  if (queued) return Promise.resolve(queued.text);
  const work = entryOf(sync().getState().library.works, workId);
  if (work?.headRevisionId === revisionId) return Promise.resolve(work.text);
  return sync().history.text(workId, revisionId, online);
}

/**
 * Lista wersji tekstu: to, co ma urządzenie, a przy połączeniu świeża z serwera; `refresh` wymusza ponowne
 * wczytanie (np. po nazwaniu wersji). Ten sam hak po cichu zachowuje historię otwartego tekstu na urządzeniu,
 * więc woła go widok tekstu, także gdy panel jest zamknięty.
 */
export function useRevisions(work: Work, enabled: boolean, refresh: number): { revisions: RevisionMeta[] | null; error: string | null } {
  const device = useDeviceHistory(work, enabled);
  /** Odpowiedź serwera na pytanie o listę: tekst, którego dotyczy, i błąd, jeśli to był błąd. */
  const [answer, setAnswer] = useState<{ workId: string; error: string | null } | null>(null);
  const online = useSync().link === "online";

  useEffect(() => {
    const history = sync().history;
    void history.open(work.id);
    if (!online) return;
    let left = false;
    const timer = setTimeout(() => keepQuietly(work.id, () => left), VISIT_AFTER_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [work.id, online]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: lista odświeża się, gdy przybywa wersji
  useEffect(() => {
    if (!enabled) return;
    const history = sync().history;
    if (!online) {
      // Bez połączenia lista jest ta z urządzenia; inna karta mogła ją tymczasem uzupełnić.
      void history.open(work.id);
      return;
    }
    let cancelled = false;
    history.refresh(work.id).then(
      () => {
        if (!cancelled) setAnswer({ workId: work.id, error: null });
      },
      (e) => {
        if (!cancelled) setAnswer({ workId: work.id, error: errorMessage(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [work.id, work.revisionCount, online, enabled, refresh]);

  const answered = answer?.workId === work.id;
  // Przy połączeniu pusta lista z urządzenia to jeszcze nie odpowiedź: serwer zaraz powie, jaka jest naprawdę.
  const waiting = online && !answered && device.revisions?.length === 0;
  return { revisions: waiting ? null : device.revisions, error: online && answered ? (answer?.error ?? null) : null };
}

export function HistoryPanel({ work, revisions, error, selected, onSelect, onClose }: Props) {
  const online = useSync().link === "online";
  const device = useDeviceHistory(work);
  const sessions = useMemo(() => (revisions ? groupSessions(revisions) : []), [revisions]);
  // Lista z lukami: najstarsza wersja na liście nie musi być tą, od której tekst się zaczął, więc nie wskazuje jej nic.
  const first = useMemo(() => (revisions && device.missing === 0 ? firstRevision(revisions) : null), [revisions, device.missing]);
  const [open, setOpen] = useState<string | null>(null);
  const withText = revisions?.filter((revision) => device.held.has(revision.id)).length ?? 0;
  /** Bez połączenia wersji bez treści nie da się otworzyć; lista mówi o tym przy każdej. */
  const absent = (revision: RevisionMeta) => !online && !device.held.has(revision.id);

  let lastDay = "";
  return (
    <Panel title="Historia zmian" onClose={onClose}>
      {!online && revisions?.length === 0 && (
        <Hint>
          Historii tego tekstu nie ma na tym urządzeniu. Zostaje tu po otwarciu tekstu przy połączeniu z serwerem; pojawi się, gdy ono wróci. Pisać możesz bez niego.
        </Hint>
      )}
      {!online && revisions && revisions.length > 0 && (
        <Hint>
          Bez połączenia z serwerem: to wersje zachowane na tym urządzeniu. Możesz je porównywać i przywracać.
          {withText < revisions.length && ` Treść jest tu dla ${withText} z ${revisions.length} wersji; pozostałe otworzą się, gdy wróci połączenie.`}
          {device.missing > 0 && ` Na liście brakuje ${device.missing} wersji, których urządzenie nie pobrało.`}
        </Hint>
      )}
      {error && online && <ErrorNote>{error}</ErrorNote>}
      {!revisions && !error && online && <Spinner label="Wczytuję historię…" />}
      {online && revisions && revisions.length > 0 && (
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
                  {device.unsent.has(newest.id) && <Chip tone="warn">czeka na wysłanie</Chip>}
                  {newest.label && <Chip tone="add">{newest.label}</Chip>}
                  {newest.origin !== "editor" && <Chip>{originLabel(newest.origin, newest.id === first)}</Chip>}
                </span>
                <span className="mt-0.5 block text-sm text-ink-2">
                  {newest.device} · {plural(newest.words, "słowo", "słowa", "słów")}
                  {newest.note ? ` · ${newest.note}` : ""}
                </span>
                {absent(newest) && <span className="mt-0.5 block text-xs text-ink-3">treści nie ma na tym urządzeniu</span>}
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
                            {device.unsent.has(revision.id) && " · czeka na wysłanie"}
                            {absent(revision) && <span className="text-ink-3"> · bez treści na urządzeniu</span>}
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
export function RevisionDiff({ work, revisions, revisionId, currentText, blocked, compare = "previous", backLabel = "Wróć do pisania", onBack, onRestored, onLabeled }: {
  work: Work;
  revisions: RevisionMeta[] | null;
  revisionId: string;
  currentText: string;
  /** Powód, dla którego wersji nie da się teraz przywrócić: w edytorze jest treść, której nie udało się zapisać. */
  blocked?: string | null;
  /** Od czego zaczyna porównanie: migawka książki pyta o różnice z bieżącą treścią, historia o to, co wersja zmieniła. */
  compare?: Against;
  /** Napis na przycisku powrotu, gdy porównanie nie jest otwarte z edytora. */
  backLabel?: string;
  onBack(): void;
  onRestored(text: string, revisionId: string): void;
  onLabeled(): void;
}) {
  const [against, setAgainst] = useState<Against>(compare);
  /** Treść wybranej wersji i poprzedniej; `null` przy którejś znaczy, że urządzenie jej nie ma, a serwera nie ma jak zapytać. */
  const [texts, setTexts] = useState<{ selected: string | null; previous: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [labelling, setLabelling] = useState(false);
  const online = useSync().link === "online";
  const device = useDeviceHistory(work);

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
    Promise.all([
      revisionText(work.id, revisionId, online),
      previousId ? revisionText(work.id, previousId, online) : Promise.resolve(null),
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
    // Gdy połączenie wróci, wersja, której urządzenie nie miało, wczyta się sama.
  }, [work.id, revisionId, previousId, known, online]);

  const selectedText = texts?.selected ?? null;
  /**
   * Wersja ma poprzednią, ale urządzenie nie ma jej treści albo nie ma jej wcale na liście (lista ma luki):
   * nie widać, co ta zmieniła, widać ją całą. Bez tego cała treść wyglądałaby na dopisaną.
   */
  const previousAbsent = texts !== null && (previousId !== null ? texts.previous === null : device.missing > 0);
  const parts = useMemo(() => {
    if (!texts || texts.selected === null) return null;
    if (against === "current") return diffWordsWithSpace(texts.selected, currentText);
    if (previousAbsent) return [{ value: texts.selected, added: false, removed: false }];
    return diffWordsWithSpace(texts.previous ?? "", texts.selected);
  }, [texts, against, currentText, previousAbsent]);

  const changed = parts?.some((p) => p.added || p.removed) ?? false;
  const isCurrent = revisionId === work.headRevisionId;

  const restore = () => {
    if (selectedText === null || !revision) return;
    const newRevision = newId();
    const reason = sync().dispatch("work.revised", {
      workId: work.id,
      revisionId: newRevision,
      baseRevisionId: work.headRevisionId,
      text: selectedText,
      origin: "restore",
      note: `Przywrócono wersję z ${formatDay(revision.at)}, ${formatTime(revision.at)}`,
    });
    if (reason) sync().notify(reason);
    else onRestored(selectedText, newRevision);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper-2 px-3 py-2">
        <button type="button" className="btn-ghost" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden /> {backLabel}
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
          <button type="button" className="btn-primary" onClick={restore} disabled={selectedText === null || !revision || isCurrent || Boolean(blocked)}>
            <RotateCcw className="size-4" aria-hidden /> Przywróć
          </button>
        </div>
      </div>
      {blocked && <p className="border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn">{blocked}</p>}
      {revision && (
        <p className="border-b border-line px-4 py-2 text-sm text-ink-2">
          Wersja z {formatDay(revision.at)}, {formatTime(revision.at)} · {revision.device} · {originLabel(revision.origin, revisions !== null && device.missing === 0 && revision.id === firstRevision(revisions))}
          {revision.label ? ` · „${revision.label}”` : ""}
          {device.unsent.has(revision.id) ? " · czeka na wysłanie" : ""}
          {selectedText === null
            ? "."
            : against === "previous"
              ? previousAbsent
                ? " — poprzedniej wersji nie ma na tym urządzeniu, więc nie widać, co ta zmieniła: niżej jest cała jej treść. „Różnice z bieżącą” działają także bez połączenia."
                : previous
                  ? device.missing > 0 && !online
                    ? " — zielone dopisano, czerwone usunięto względem poprzedniej wersji, którą ma to urządzenie."
                    : " — zielone dopisano, czerwone usunięto względem wersji poprzedniej."
                  : " — to pierwsza wersja tekstu."
              : " — czerwone jest tylko w tej wersji, zielone tylko w bieżącej."}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="diff prose-text mx-auto max-w-[44rem] px-5 py-5 whitespace-pre-wrap">
          {error && <ErrorNote>{error}</ErrorNote>}
          {!texts && !error && <Spinner label="Wczytuję wersję…" />}
          {texts && selectedText === null && (
            <Hint>Treści tej wersji nie ma na tym urządzeniu. Otworzy się, gdy wróci połączenie z serwerem.</Hint>
          )}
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

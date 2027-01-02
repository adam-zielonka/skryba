import { ChevronDown, ChevronUp, RotateCw } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { type BlobRef, type WorkSource, doubtsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { formatDay, plural, pluralForm } from "../lib/history.ts";
import { useTurn } from "../lib/turns.ts";
import type { EditorHandle } from "./Editor.tsx";
import { LoadFailure, Sound, TurnedImage, useBlobUrl, useLoadFailure } from "./media.tsx";
import { Hint, Panel } from "./ui.tsx";

/** Po tylu milisekundach bez pisania panel przelicza miejsca do sprawdzenia. */
const RECOUNT_MS = 300;
/** Okno węższe niż próg, od którego panel stoi obok tekstu (`dock="lg"`): panel zakrywa wtedy tekst. */
const COVERS_TEXT = "(max-width: 1023px)";

/** Znaczniki, którymi przepisujący oznacza słowo niepewne i miejsce, którego nie odczytał (`doubts.ts`). */
function doubtsIn(text: string): [number, number][] {
  return doubtsOf(text).map((doubt) => [doubt.from, doubt.to]);
}

/**
 * Miejsce do sprawdzenia, do którego prowadzi strzałka. Gdy zaznaczone jest dokładnie jedno z nich
 * (po poprzednim skoku), idzie do sąsiedniego. W innym wypadku „następne” to pierwsze, które kończy się
 * za kursorem, a „poprzednie” to ostatnie, które zaczyna się przed nim: znacznik, przy którym albo
 * w którym stoi kursor, jeszcze nie był pokazany, więc strzałka go nie pomija. Za końcem tekstu
 * i przed początkiem lista zawija się.
 */
export function nextDoubt(found: [number, number][], at: { from: number; to: number }, delta: 1 | -1): [number, number] | undefined {
  const exact = found.some(([from, to]) => from === at.from && to === at.to);
  if (delta > 0) return found.find(([from, to]) => (exact ? from >= at.to : to > at.to)) ?? found[0];
  return found.findLast(([from, to]) => (exact ? to <= at.from : from < at.from)) ?? found[found.length - 1];
}

/**
 * Kartka w szerokości panelu; dotknięcie otwiera ją w pełnej wielkości. Stoi tak, jak autor obrócił ją na tym
 * urządzeniu (`lib/turns.ts`), i tu też daje się obrócić: zdjęcie zeszytu leżącego bokiem czyta się dopiero wtedy.
 */
function Sheet({ blob, index, total }: { blob: BlobRef; index: number; total: number }) {
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
  const [turn, turnBy] = useTurn(blob.sha);
  const label = total > 1 ? `Kartka ${index + 1} z ${total}` : "Kartka";
  if (!url) return <div className="mx-auto aspect-[3/4] w-full max-w-xl rounded-lg bg-muted" role="img" aria-label={`${label}: wczytuję`} />;
  if (load.failed)
    return (
      <figure className="mx-auto flex w-full max-w-xl flex-col gap-1">
        <LoadFailure what="kartki" onRetry={load.retry} />
        {total > 1 && <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>}
      </figure>
    );
  return (
    <figure className="mx-auto flex w-full max-w-xl flex-col gap-1">
      <a href={url} target="_blank" rel="noreferrer" title="Otwórz w pełnej wielkości">
        <TurnedImage src={url} alt={label} turn={turn} loading="lazy" className="w-full rounded-lg border bg-muted" onError={load.fail} />
      </a>
      <figcaption className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
        {total > 1 && <span>{label}</span>}
        <Button variant="ghost" size="icon-sm" onClick={() => turnBy(1)} aria-label={total > 1 ? `Obróć kartkę ${index + 1} w prawo` : "Obróć kartkę w prawo"} title="Obróć w prawo">
          <RotateCw />
        </Button>
      </figcaption>
    </figure>
  );
}

/**
 * Oryginał obok tekstu: kartki albo nagranie zapisku, z którego tekst powstał. Przepisana treść bywa
 * niepewna, więc panel prowadzi też po miejscach, które przepisujący sam oznaczył do sprawdzenia.
 */
export function SourcePanel({ sources, editor, onClose }: { sources: WorkSource[]; editor: RefObject<EditorHandle | null>; onClose(): void }) {
  const [doubts, setDoubts] = useState(() => doubtsIn(editor.current?.getText() ?? "").length);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = editor.current?.watch((docChanged) => {
      if (!docChanged) return;
      clearTimeout(timer);
      timer = setTimeout(() => setDoubts(doubtsIn(editor.current?.getText() ?? "").length), RECOUNT_MS);
    });
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [editor]);

  const jump = (delta: 1 | -1) => {
    const handle = editor.current;
    if (!handle) return;
    const found = doubtsIn(handle.getText());
    setDoubts(found.length);
    if (found.length === 0) return;
    const next = nextDoubt(found, handle.selected() ? handle.selection() : { from: handle.cursor(), to: handle.cursor() }, delta);
    if (!next) return;
    handle.reveal(next[0], next[1]);
    // Na węższym ekranie panel zasłania tekst, więc po skoku ustępuje mu miejsca.
    if (window.matchMedia(COVERS_TEXT).matches) onClose();
    handle.focus();
  };

  return (
    <Panel title="Źródło" dock="lg" onClose={onClose}>
      {doubts > 0 ? (
        <div className="flex items-center gap-1 rounded-lg bg-warn-soft py-1.5 pr-1.5 pl-3 text-sm text-warn" data-testid="doubts">
          <span className="min-w-0 flex-1">
            {plural(doubts, "miejsce", "miejsca", "miejsc")} do sprawdzenia: <span className="font-medium">[?]</span> i <span className="font-medium">[nieczytelne]</span>
          </span>
          <Button variant="ghost" size="icon-sm" onClick={() => jump(-1)} aria-label="Poprzednie miejsce do sprawdzenia">
            <ChevronUp />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => jump(1)} aria-label="Następne miejsce do sprawdzenia">
            <ChevronDown />
          </Button>
        </div>
      ) : (
        <Hint>Porównaj tekst z oryginałem. Przepisujący nie zostawił w nim żadnych miejsc oznaczonych do sprawdzenia.</Hint>
      )}
      {sources.map(({ capture, shared }) => (
        <section key={capture.id} className="flex flex-col gap-2" aria-label={capture.kind === "audio" ? "Nagranie" : "Kartki"}>
          <p className="label">
            {capture.kind === "audio" ? "Nagranie" : `${capture.blobs.length} ${pluralForm(capture.blobs.length, "kartka", "kartki", "kartek")}`} · {formatDay(capture.at)}
            {capture.engine ? ` · przepisał ${capture.engine}` : ""}
          </p>
          {shared && <Hint>To zdjęcia całej serii, z której powstało kilka tekstów. Ten zajmuje tylko część kartek.</Hint>}
          {capture.kind === "audio" ? capture.blobs.map((blob) => <Sound key={blob.sha} blob={blob} />) : capture.blobs.map((blob, index) => <Sheet key={blob.sha} blob={blob} index={index} total={capture.blobs.length} />)}
        </section>
      ))}
    </Panel>
  );
}

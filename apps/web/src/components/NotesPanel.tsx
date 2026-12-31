import { ChevronDown, ChevronUp, StickyNote } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { type MarginNote, excerpt } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { plural } from "../lib/history.ts";
import { useKeyHint } from "../lib/keys.ts";
import type { EditorHandle } from "./Editor.tsx";
import { nextDoubt } from "./SourcePanel.tsx";
import { Hint, Panel } from "./ui.tsx";

/** Po tylu milisekundach bez pisania lista dogania tekst. */
const REFRESH_MS = 200;
/** Okno węższe niż próg, od którego panel stoi obok tekstu: panel zakrywa wtedy tekst. */
const COVERS_TEXT = "(max-width: 1279px)";

interface Listed extends MarginNote {
  /** Początek akapitu, w którym uwaga stoi: po nim autor poznaje miejsce. Pusty, gdy uwaga zajmuje cały wiersz. */
  where: string;
}

function listed(handle: EditorHandle | null): Listed[] {
  if (!handle) return [];
  const notes = handle.markup().notes;
  if (notes.length === 0) return [];
  const text = handle.getText();
  return notes.map((note) => {
    if (note.alone) return { ...note, where: "" };
    const from = text.lastIndexOf("\n", note.from - 1) + 1;
    const stop = text.indexOf("\n", note.to);
    return { ...note, where: excerpt(text.slice(from, stop < 0 ? text.length : stop), 60) };
  });
}

/**
 * Uwagi na marginesie tego tekstu, w kolejności: lista do przejścia przed oddaniem tekstu dalej.
 * Naciśnięcie uwagi pokazuje ją w tekście; strzałki prowadzą od jednej do następnej.
 */
export function NotesPanel({ editor, onClose }: { editor: RefObject<EditorHandle | null>; onClose(): void }) {
  const hint = useKeyHint("note");
  const [notes, setNotes] = useState(() => listed(editor.current));
  /** Położenie kursora: uwaga, w której stoi, jest na liście wyróżniona. */
  const [cursor, setCursor] = useState(() => editor.current?.cursor() ?? 0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      setNotes(listed(editor.current));
      setCursor(editor.current?.cursor() ?? 0);
    };
    const stop = editor.current?.watch(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, REFRESH_MS);
    });
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [editor]);

  const show = (note: { from: number; to: number }) => {
    const handle = editor.current;
    if (!handle) return;
    handle.reveal(note.from, note.to);
    setCursor(note.to);
    // Na węższym ekranie panel zasłania tekst, więc po skoku ustępuje mu miejsca.
    if (window.matchMedia(COVERS_TEXT).matches) onClose();
    handle.focus();
  };

  const jump = (delta: 1 | -1) => {
    const handle = editor.current;
    if (!handle) return;
    // Lista bywa o chwilę starsza niż tekst: skok liczy się z tego, co jest w edytorze teraz.
    const found = handle.markup().notes.map((note): [number, number] => [note.from, note.to]);
    const next = nextDoubt(found, handle.selected() ? handle.selection() : { from: handle.cursor(), to: handle.cursor() }, delta);
    if (next) show({ from: next[0], to: next[1] });
  };

  const add = () => {
    editor.current?.format("note");
    if (window.matchMedia(COVERS_TEXT).matches) onClose();
  };

  return (
    <Panel title="Uwagi w tekście" onClose={onClose}>
      {notes.length > 0 ? (
        <>
          <div className="flex items-center gap-1 rounded-lg bg-muted py-1.5 pr-1.5 pl-3 text-sm" data-testid="notes-count">
            <span className="min-w-0 flex-1">{plural(notes.length, "uwaga", "uwagi", "uwag")} na marginesie</span>
            <Button variant="ghost" size="icon-sm" onClick={() => jump(-1)} aria-label="Poprzednia uwaga">
              <ChevronUp />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => jump(1)} aria-label="Następna uwaga">
              <ChevronDown />
            </Button>
          </div>
          <ol className="flex flex-col gap-1.5" aria-label="Uwagi na marginesie">
            {notes.map((note, index) => {
              const current = cursor >= note.from && cursor <= note.to;
              return (
                // Położenie w kluczu: dwie uwagi o tej samej treści to dwa różne miejsca.
                <li key={`${note.from}-${index}`}>
                  <button
                    type="button"
                    onClick={() => show(note)}
                    aria-current={current ? "true" : undefined}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-lg border border-dashed px-3 py-2 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      current && "border-solid border-primary bg-primary-soft/50",
                    )}
                  >
                    <span className={cn("text-sm leading-snug [overflow-wrap:anywhere]", !note.text && "text-muted-foreground italic")}>{note.text || "pusta uwaga"}</span>
                    <span className="truncate text-xs text-muted-foreground">{note.where ? `przy: ${note.where}` : "osobny akapit"}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <Hint>Uwag nie ma w złożonym pliku ani w podglądzie książki. Zostają w edytorze, w historii wersji i w kopii biblioteki.</Hint>
        </>
      ) : (
        <Hint>
          W tym tekście nie ma uwag. Uwaga na marginesie to notatka dla siebie między znakami <span className="font-medium whitespace-nowrap">%% … %%</span>: widać ją w edytorze, a do złożonego pliku nie trafia.
        </Hint>
      )}
      <Button variant="outline" size="sm" className="w-full" onMouseDown={(event) => event.preventDefault()} onClick={add}>
        <StickyNote data-icon="inline-start" /> Dodaj uwagę w miejscu kursora
        {hint && <span className="ml-auto text-xs text-muted-foreground max-sm:hidden">{hint}</span>}
      </Button>
    </Panel>
  );
}

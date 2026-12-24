import { Check, NotebookPen } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type ShelfView, entryOf, shelfViews } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createShelf } from "../lib/actions.ts";
import { type KeepTarget, type KeptAnswer, keepAnswer } from "../lib/keep.ts";
import { KIND_META } from "../lib/meta.ts";
import { href } from "../lib/router.ts";
import { useSync } from "../sync.ts";
import { ShelfMark } from "./shelf.tsx";
import { Modal } from "./ui.tsx";

interface Props {
  /** Notatka, która z tej odpowiedzi już powstała. */
  noteId: string | undefined;
  /** Zbiór, do którego notatka idzie bez pytania; bez niego autor wybiera sam. */
  target: KeepTarget | null;
  /** Odpowiedź w chwili naciśnięcia. */
  answer(): KeptAnswer;
  onKept(noteId: string): void;
}

/**
 * „Zachowaj jako notatkę” pod odpowiedzią Claude. Ta sama odpowiedź nie staje się notatką dwa razy:
 * dopóki notatka jest w bibliotece, w miejscu przycisku stoi odnośnik do niej. Po wyrzuceniu notatki
 * do kosza odpowiedź da się zachować ponownie.
 */
export function KeepAnswer({ noteId, target, answer, onKept }: Props) {
  const { library } = useSync();
  const [choosing, setChoosing] = useState(false);
  const note = noteId ? entryOf(library.works, noteId) : undefined;
  const kept = note !== undefined && !note.trashed;
  const open = useRef<HTMLAnchorElement>(null);
  /** Przycisk znika razem z fokusem; po zachowaniu klawiatura ma zostać przy tej odpowiedzi. */
  const moveFocus = useRef(false);

  useEffect(() => {
    if (!kept || !moveFocus.current) return;
    moveFocus.current = false;
    open.current?.focus({ preventScroll: true });
  }, [kept]);

  const keep = (to: KeepTarget) => {
    setChoosing(false);
    const id = keepAnswer(answer(), to);
    if (!id) return;
    moveFocus.current = true;
    onKept(id);
  };

  if (kept) {
    // Odnośnik stoi przy prawym brzegu, nie w miejscu przycisku: drugie kliknięcie pospiesznej pary nie otwiera notatki.
    return (
      <p className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground" data-testid="kept-note">
        <span className="flex items-center gap-1.5">
          <Check className="size-3.5" aria-hidden /> Zachowana jako notatka
        </span>
        <Button asChild variant="link" className="px-1">
          <a ref={open} href={href({ name: "work", workId: note.id })}>
            Otwórz notatkę
          </a>
        </Button>
      </p>
    );
  }
  return (
    <>
      <Button type="button" variant="ghost" className="-ml-2.5 self-start text-muted-foreground" onClick={() => (target ? keep(target) : setChoosing(true))}>
        <NotebookPen data-icon="inline-start" /> Zachowaj jako notatkę
      </Button>
      {choosing && <KeepDialog onKeep={keep} onClose={() => setChoosing(false)} />}
    </>
  );
}

/** Zbiory, w których notatka ma swoje miejsce: teczki i książki. Wpis dziennika ma datę i jest pisaniem autora. */
const PLACES = ["collection", "book"] as const;

/** Wybór miejsca dla notatki, gdy nie wynika ono z tekstu, o który pytano (wpis dziennika, pytanie do całej biblioteki). */
function KeepDialog({ onKeep, onClose }: { onKeep(target: KeepTarget): void; onClose(): void }) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library).filter((shelf) => shelf.name.trim() !== ""), [library]);
  const [name, setName] = useState("");
  const taken = shelves.find((shelf) => shelf.name === name.trim());
  const offered = (shelf: ShelfView) => shelf.kind === "collection" || shelf.kind === "book";
  const any = shelves.some(offered);

  const create = (event: FormEvent) => {
    event.preventDefault();
    const shelf = name.trim();
    if (!shelf || taken) return;
    if (createShelf(shelf, "collection")) onKeep({ shelf, kind: "collection" });
  };

  return (
    <Modal title="Zachowaj jako notatkę" description="Wybierz, gdzie ma leżeć notatka z tą odpowiedzią. W książce stanie wśród jej notatek, nie wśród rozdziałów." onClose={onClose}>
      <div className="flex flex-col gap-4">
        {PLACES.map((group) => {
          const list = shelves.filter((shelf) => shelf.kind === group);
          if (list.length === 0) return null;
          return (
            <section key={group} className="flex flex-col gap-1">
              <h3 className="label px-1">{KIND_META[group].plural}</h3>
              {list.map((shelf) => (
                <button
                  key={shelf.name}
                  type="button"
                  onClick={() => onKeep({ shelf: shelf.name, kind: group })}
                  className="flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ShelfMark shelf={shelf} />
                  <span className="min-w-0 flex-1 truncate">{shelf.name}</span>
                </button>
              ))}
            </section>
          );
        })}
        <form onSubmit={create} className="flex flex-col gap-2 rounded-lg bg-muted p-3">
          <Label htmlFor="keep-new-name">{any ? "Albo załóż nową teczkę" : "Załóż teczkę na notatki"}</Label>
          <Input id="keep-new-name" className="bg-background" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nazwa, np. Notatki" maxLength={120} />
          {taken && (
            <p className="text-xs text-destructive">{offered(taken) ? "Zbiór o tej nazwie już istnieje — wybierz go z listy powyżej." : "Tak nazywa się już dziennik. Wybierz inną nazwę."}</p>
          )}
          <Button type="submit" variant="outline" className="bg-background" disabled={!name.trim() || Boolean(taken)}>
            Załóż i zachowaj
          </Button>
        </form>
      </div>
    </Modal>
  );
}

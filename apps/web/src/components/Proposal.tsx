import { Plus, Sparkles, Undo2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { DetailsProposal } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { BackendError } from "../backend/types.ts";
import { sync } from "../sync.ts";
import { assistantName } from "../lib/assistant.ts";
import { useAiBlocked } from "./AiPanels.tsx";
import { BudgetNote } from "./budget.tsx";
import { ErrorNote, Hint, Spinner } from "./ui.tsx";

/**
 * Propozycja opisu tekstu w „Szczegółach tekstu”: tytuł, streszczenie i etykiety od Claude. Propozycja stoi
 * przy polach i sama niczego nie zmienia: do pola trafia to, co autor wybierze, a do biblioteki to, co zapisze.
 */
export type ProposalState = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "done"; proposal: DetailsProposal };

/** Serwer sprzed tej funkcji nie zna jej adresu: mówimy to wprost, zamiast pokazywać jego „nie ma takiego adresu”. */
function reason(error: unknown): string {
  if (error instanceof BackendError && error.status === 404 && error.message === "Nie ma takiego adresu.") return "Serwer działa w starszej wersji, która nie umie jeszcze proponować opisu tekstu.";
  return error instanceof Error ? error.message : "Coś poszło nie tak.";
}

/** Prośba o propozycję dla jednego tekstu. Odpowiedź, na którą nikt już nie czeka (okno zamknięte, nowa prośba), przepada. */
export function useProposal(workId: string, currentText: () => string): { state: ProposalState; ask(): void } {
  const [state, setState] = useState<ProposalState>({ status: "idle" });
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current = -1;
    },
    [],
  );
  const ask = useCallback(() => {
    const mine = run.current + 1;
    run.current = mine;
    setState({ status: "loading" });
    void sync()
      .backend.describe(workId, currentText())
      .then(
        (proposal) => run.current === mine && setState({ status: "done", proposal }),
        (error: unknown) => run.current === mine && setState({ status: "error", message: reason(error) }),
      );
  }, [workId, currentText]);
  return { state, ask };
}

const isEmpty = (proposal: DetailsProposal) => !proposal.title && !proposal.synopsis && proposal.tags.length === 0;

/** Przycisk „Zaproponuj” z tym, co autor ma wiedzieć, zanim go naciśnie, i z tym, co stało się po naciśnięciu. */
export function ProposeBar({ state, empty, onAsk }: { state: ProposalState; /** Tekst jest pusty: nie ma z czego proponować. */ empty: boolean; onAsk(): void }) {
  const blocked = useAiBlocked("describe");
  const done = state.status === "done";
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3" data-testid="propose">
      {state.status === "error" && <ErrorNote>{state.message}</ErrorNote>}
      {!blocked && !empty && <BudgetNote />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-live="polite">
        {!blocked && (
          <Button type="button" variant="outline" className="shrink-0" onClick={onAsk} disabled={empty || state.status === "loading"}>
            <Sparkles data-icon="inline-start" /> {done ? "Zaproponuj jeszcze raz" : state.status === "error" ? "Spróbuj ponownie" : "Zaproponuj"}
          </Button>
        )}
        {state.status === "loading" && <Spinner label={`${assistantName("describe")} czyta tekst…`} />}
        {done && <p className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">{isEmpty(state.proposal) ? `${assistantName("describe")} nie miał dla tego tekstu żadnej propozycji.` : "Propozycje stoją przy polach. Do tekstu trafi tylko to, co wybierzesz i zapiszesz."}</p>}
      </div>
      {blocked ? (
        <Hint>{blocked}</Hint>
      ) : empty ? (
        <Hint>Tekst jest pusty: nie ma z czego proponować.</Hint>
      ) : (
        !done &&
        state.status !== "loading" && <Hint>{assistantName("describe")} przeczyta ten tekst i zaproponuje tytuł, streszczenie i etykiety. Nic się nie zmieni, dopóki nie wybierzesz propozycji i nie zapiszesz.</Hint>
      )}
    </div>
  );
}

/** Ramka jednej propozycji pod polem, którego dotyczy. */
function Proposed({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-primary-soft/60 px-3 py-2.5" role="group" aria-label={`Propozycja AI: ${name}`} data-testid={`proposed-${id}`}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles className="size-3.5 text-primary" aria-hidden /> Propozycja AI
      </p>
      {children}
    </div>
  );
}

interface TextProps {
  id: "title" | "synopsis";
  /** Nazwa pola dla czytnika ekranu: „tytuł”, „streszczenie”. */
  name: string;
  proposed: string;
  /** To, co jest teraz w polu. */
  value: string;
  /** Jak nazwać to, co przycisk zastąpi: „obecny”, „obecne”. */
  current: string;
  serif?: boolean;
  onUse(next: string): void;
}

/**
 * Propozycja tytułu albo streszczenia. Pole, w którym coś już jest, zmienia się tylko po „Zastąp…”,
 * a to, co w nim było, wraca jednym naciśnięciem, dopóki autor nie zacznie w nim pisać. Sama propozycja
 * stoi pod polem tylko wtedy, gdy różni się od niego: po przyjęciu nie powtarza tego, co widać w polu.
 */
export function ProposedText({ id, name, proposed, value, current, serif, onUse }: TextProps) {
  /** Zawartość pola sprzed przyjęcia propozycji. */
  const [before, setBefore] = useState<string | null>(null);
  if (!proposed) return null;
  const same = value.trim() === proposed;
  if (same) {
    return (
      <Proposed id={id} name={name}>
        {before === null ? (
          <p className="text-xs text-muted-foreground">Bez zmian: w polu jest już to samo.</p>
        ) : (
          // Autor zmienił pole po przyjęciu propozycji? Wtedy nie ma tu „Cofnij”: przywracałoby stan, którego nie ma już przed oczami.
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p className="text-xs text-muted-foreground">Wstawione w pole. Zapisze się razem z resztą.</p>
            <Button
              type="button"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                onUse(before);
                setBefore(null);
              }}
            >
              <Undo2 data-icon="inline-start" /> Cofnij
            </Button>
          </div>
        )}
      </Proposed>
    );
  }
  return (
    <Proposed id={id} name={name}>
      <p className={serif ? "font-serif text-base leading-snug wrap-anywhere" : "text-sm leading-relaxed wrap-anywhere"}>{proposed}</p>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setBefore(value);
            onUse(proposed);
          }}
        >
          {value.trim() ? `Zastąp ${current}` : "Użyj"}
        </Button>
      </div>
    </Proposed>
  );
}

/**
 * Proponowane etykiety. Przyjęcie tylko dopisuje je do pola, nigdy nie usuwa tych, które tam są.
 * `taken` mówi, czy etykieta jest już w polu, a `known` — czy biblioteka już jej używa.
 */
export function ProposedTags({ proposed, taken, known, onAdd }: { proposed: string[]; taken(tag: string): boolean; known(tag: string): boolean; onAdd(tags: string[]): void }) {
  if (proposed.length === 0) return null;
  const left = proposed.filter((tag) => !taken(tag));
  return (
    <Proposed id="tags" name="etykiety">
      {left.length === 0 ? (
        <span className="py-1 text-xs text-muted-foreground">Wszystkie proponowane etykiety są już w polu.</span>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {left.map((tag) => (
              <Button key={tag} type="button" variant="outline" size="sm" className="max-w-full bg-background pointer-coarse:h-10" onClick={() => onAdd([tag])} aria-label={`Dodaj proponowaną etykietę ${tag}${known(tag) ? "" : " (nowa)"}`}>
                <Plus data-icon="inline-start" />
                <span className="truncate">{tag}</span>
                {!known(tag) && <span className="text-xs text-muted-foreground">nowa</span>}
              </Button>
            ))}
          </div>
          {left.length > 1 && (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={() => onAdd(left)}>
                Użyj wszystkich
              </Button>
            </div>
          )}
        </>
      )}
    </Proposed>
  );
}

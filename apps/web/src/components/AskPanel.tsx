import { MessageCircleQuestion, RotateCcw, Undo2 } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Exchange, MAX_QUESTION, conversationWindow } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { useHold } from "../lib/busy.ts";
import { assistantName } from "../lib/assistant.ts";
import { type KeepTarget, askedAbout } from "../lib/keep.ts";
import { shortcut } from "../lib/platform.ts";
import { type Notice, sync } from "../sync.ts";
import { type PanelProps, useAiBlocked, useEditorTick } from "./AiPanels.tsx";
import { Answer } from "./Answer.tsx";
import { BudgetNote } from "./budget.tsx";
import { KeepAnswer } from "./KeepAnswer.tsx";
import { ErrorNote, Hint, Panel, Spinner, errorMessage } from "./ui.tsx";

/** Jedna wymiana rozmowy o tekście, tak jak pokazuje ją panel. */
export interface AskTurn extends Exchange {
  id: number;
  /** Między poprzednią odpowiedzią a tym pytaniem autor zmienił tekst. */
  changed: boolean;
  /** Odpowiedź nie uwzględnia wcześniejszej rozmowy: serwer jest sprzed dopytań i jej nie przekazał. */
  alone: boolean;
  /** Czyj model odpowiedział: „Claude” albo „GPT”. */
  by: string;
  /** Tekst, który autor założył z tej odpowiedzi. */
  noteId?: string;
}

/** Rozmowa z Claude o otwartym tekście: żyje w widoku tekstu, więc zamknięcie panelu jej nie kończy. */
export interface AskTalk {
  turns: AskTurn[];
  /** Pytanie w trakcie wpisywania. */
  draft: string;
  setDraft(value: string): void;
  /** Pytanie, na które Claude właśnie odpowiada. */
  pending: string | null;
  /** Ostatnie pytanie, które zostało bez odpowiedzi. */
  failed: { question: string; error: string } | null;
  /** Treść, z którą poszło ostatnie pytanie z odpowiedzią; `null` przed pierwszą. */
  answeredText: string | null;
  /** Autor zaczął nową rozmowę i nie zadał w niej jeszcze pytania: poprzednią da się przywrócić. */
  canRestore: boolean;
  ask(): void;
  restart(): void;
  restore(): void;
  /** Odpowiedź została zachowana jako notatka. */
  kept(turnId: number, noteId: string): void;
}

const emptyAnswer = (by: string) => `${by} nie dał odpowiedzi na to pytanie. Spróbuj zadać je inaczej.`;

/** Jak skończyło się pytanie: odpowiedzią (i tym, ile wcześniejszej rozmowy Claude dostał) albo błędem. */
type Outcome = { answer: string; heard: number } | { error: string };

/**
 * Rozmowa o tekście. Stan trzyma widok tekstu, nie panel: na telefonie panel zakrywa ekran i autor zamyka go,
 * żeby zajrzeć do tekstu, a pytanie w drodze i wcześniejsze odpowiedzi mają na niego poczekać. Kończy się
 * razem z widokiem tekstu; odpowiedź, która przyjdzie później, jest pomijana.
 *
 * `currentText` podaje treść z edytora w chwili pytania, `shown` mówi, czy panel jest otwarty, a `show` go otwiera.
 */
export function useAskTalk(workId: string, currentText: () => string, shown: boolean, show: () => void): AskTalk {
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<AskTalk["failed"]>(null);
  const [answeredText, setAnsweredText] = useState<string | null>(null);
  /** Rozmowa sprzed „Nowej rozmowy”, dopóki autor nie zada w nowej pierwszego pytania. */
  const [previous, setPrevious] = useState<{ turns: AskTurn[]; answeredText: string | null } | null>(null);
  const alive = useRef(true);
  const nextId = useRef(1);
  const view = useRef({ shown, show });
  view.current = { shown, show };
  /** Komunikat tej rozmowy, który trzyma działanie widoku tekstu: po wyjściu z tekstu nie miałby czego otworzyć. */
  const notice = useRef<Notice | null>(null);
  const dropNotice = useCallback(() => {
    if (notice.current && sync().getState().notice === notice.current) sync().clearNotice();
    notice.current = null;
  }, []);
  const tell = useCallback((next: Notice) => {
    notice.current = next;
    sync().notify(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      dropNotice();
    };
  }, [dropNotice]);

  // Rozmowa i pytanie w trakcie wpisywania istnieją tylko w tym oknie: aplikacja nie przeładowuje się pod nimi sama.
  useHold(pending !== null || turns.length > 0 || previous !== null || draft.trim() !== "");

  const ask = useCallback(() => {
    const question = draft.trim().slice(0, MAX_QUESTION);
    if (!question || pending !== null) return;
    dropNotice();
    // Po nowym pytaniu poprzedniej rozmowy nie da się już przywrócić: odpowiedź należałaby do innej niż ta na ekranie.
    setPrevious(null);
    const text = currentText();
    // Do Claude idzie tyle wcześniejszej rozmowy, ile mieści się w limicie; serwer liczy to samo po swojemu.
    const earlier = conversationWindow(turns).kept.map(({ question, answer }) => ({ question, answer }));
    const changed = answeredText !== null && answeredText !== text;
    const by = assistantName("ask");
    setPending(question);
    setFailed(null);
    setDraft("");
    void sync()
      .backend.ask(workId, text, question, earlier)
      .then<Outcome, Outcome>(
        (result) => (result.answer.trim() ? { answer: result.answer.trim(), heard: result.earlier ?? 0 } : { error: emptyAnswer(by) }),
        (error: unknown) => ({ error: errorMessage(error) }),
      )
      .then((outcome) => {
        // Autor wyszedł z tekstu: rozmowa skończyła się razem z widokiem.
        if (!alive.current) return;
        setPending(null);
        if ("error" in outcome) {
          setFailed({ question, error: outcome.error });
          // Pytanie wraca do pola, chyba że autor zaczął już pisać następne.
          setDraft((typed) => (typed.trim() ? typed : question));
        } else {
          setTurns((list) => [...list, { id: nextId.current++, question, answer: outcome.answer, changed, alone: earlier.length > 0 && outcome.heard === 0, by }]);
          setAnsweredText(text);
        }
        if (view.current.shown) return;
        tell({ text: "error" in outcome ? "Pytanie o ten tekst zostało bez odpowiedzi." : `${by} odpowiedział na pytanie o ten tekst.`, action: { label: "Pokaż", run: () => view.current.show() } });
      });
  }, [draft, pending, turns, answeredText, workId, currentText, dropNotice, tell]);

  const restart = useCallback(() => {
    if (pending !== null || turns.length === 0) return;
    setPrevious({ turns, answeredText });
    setTurns([]);
    setFailed(null);
    setAnsweredText(null);
  }, [pending, turns, answeredText]);

  const restore = useCallback(() => {
    if (!previous || pending !== null || turns.length > 0) return;
    setTurns(previous.turns);
    setAnsweredText(previous.answeredText);
    setPrevious(null);
  }, [previous, pending, turns.length]);

  const kept = useCallback((turnId: number, noteId: string) => {
    setTurns((list) => list.map((turn) => (turn.id === turnId ? { ...turn, noteId } : turn)));
  }, []);

  return { turns, draft, setDraft, pending, failed, answeredText, canRestore: previous !== null, ask, restart, restore, kept };
}

/** `keepTarget` to zbiór, w którym staje notatka z odpowiedzi: książka albo teczka tekstu; przy wpisie dziennika autor wybiera sam. */
export function AskPanel({ work, editor, talk, keepTarget, onClose }: PanelProps & { talk: AskTalk; keepTarget: KeepTarget | null }) {
  const blocked = useAiBlocked("ask");
  // Uwaga o zmienionym tekście ma się pojawić, gdy tylko autor coś w nim zmieni.
  useEditorTick(editor);
  const { turns, pending, failed } = talk;
  const sent = useMemo(() => conversationWindow(turns), [turns]);
  const newest = useRef<HTMLLIElement>(null);
  const stale = talk.answeredText !== null && pending === null && (editor.current?.getText() ?? talk.answeredText) !== talk.answeredText;

  // Najnowsze pytanie staje u góry panelu: odpowiedź czyta się od początku, nie od końca.
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewijanie przy nowym pytaniu i nowej odpowiedzi, także po otwarciu panelu z rozmową
  useEffect(() => {
    newest.current?.scrollIntoView?.({ block: "start" });
  }, [turns.length, pending]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (!blocked) talk.ask();
  };

  const footer = (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!blocked) talk.ask();
      }}
    >
      {stale && <p className="text-xs leading-relaxed text-muted-foreground">Tekst zmienił się od ostatniej odpowiedzi. Z następnym pytaniem {assistantName("ask")} dostanie go w obecnej postaci.</p>}
      <Textarea
        rows={2}
        className="max-h-40 resize-none overflow-y-auto"
        value={talk.draft}
        onChange={(event) => talk.setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        maxLength={MAX_QUESTION}
        placeholder={turns.length > 0 ? "Dopytaj o to, co padło wyżej" : "np. Czy zakończenie wynika z tego, co wiemy o bohaterze?"}
        aria-label="Pytanie o tekst"
      />
      {!blocked && <BudgetNote />}
      {blocked ? (
        <Hint>{blocked}</Hint>
      ) : (
        <div className="flex items-center gap-2">
          {turns.length > 0 && (
            <Button type="button" variant="ghost" className="text-muted-foreground" disabled={pending !== null} onClick={talk.restart}>
              <RotateCcw data-icon="inline-start" /> Nowa rozmowa
            </Button>
          )}
          <span className="flex-1" />
          <Kbd className="pointer-coarse:hidden">{shortcut("Enter")}</Kbd>
          <Button type="submit" disabled={pending !== null || !talk.draft.trim()}>
            <MessageCircleQuestion data-icon="inline-start" /> {turns.length > 0 ? "Dopytaj" : `Zapytaj ${assistantName("ask")}`}
          </Button>
        </div>
      )}
    </form>
  );

  return (
    <Panel title="Zapytaj o tekst" onClose={onClose} footer={footer}>
      {turns.length === 0 && pending === null && (
        <Hint>
          Zadaj {assistantName("ask")} pytanie o ten tekst: o postać, tempo, zakończenie, o to, co czytelnik zrozumie z danej sceny. Po odpowiedzi możesz dopytywać: {assistantName("ask")} dostaje wtedy także wcześniejsze pytania i
          odpowiedzi z tej rozmowy. Rozmowa trwa, dopóki tekst jest otwarty; odpowiedź, do której chcesz wrócić, zachowaj jako notatkę.
        </Hint>
      )}
      {talk.canRestore && turns.length === 0 && pending === null && (
        <div className="flex flex-col items-start gap-2">
          <Hint>Zaczynasz od nowa: poprzedniej rozmowy {assistantName("ask")} już nie dostanie.</Hint>
          <Button type="button" variant="outline" onClick={talk.restore}>
            <Undo2 data-icon="inline-start" /> Przywróć rozmowę
          </Button>
        </div>
      )}
      {(turns.length > 0 || pending !== null) && (
        <div role="log" aria-label="Rozmowa o tekście">
          <ol className="space-y-5">
            {turns.map((turn, index) => (
              <li key={turn.id} ref={index === turns.length - 1 && pending === null ? newest : undefined} className="scroll-mt-1 space-y-2" data-testid="ask-turn">
                {index === sent.dropped && index > 0 && (
                  <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground" data-testid="ask-cut">
                    Rozmowa jest długa: tego, co powyżej, {assistantName("ask")} nie dostanie już z następnym pytaniem. Jeśli zmieniasz wątek, zacznij nową rozmowę.
                  </p>
                )}
                {turn.changed && <p className="text-xs text-muted-foreground">Przed tym pytaniem tekst się zmienił.</p>}
                <p className="rounded-lg bg-secondary px-3 py-2 text-sm font-medium wrap-anywhere whitespace-pre-wrap">{turn.question}</p>
                <Answer text={turn.answer} />
                {index === turns.length - 1 && sent.clipped && <p className="text-xs leading-relaxed text-muted-foreground">Ta odpowiedź jest bardzo długa: z następnym pytaniem {assistantName("ask")} dostanie tylko jej początek.</p>}
                {turn.alone && <p className="text-xs leading-relaxed text-muted-foreground">Ta odpowiedź nie uwzględnia wcześniejszej rozmowy: serwer działa w starszej wersji, która nie zna dopytań.</p>}
                <KeepAnswer
                  noteId={turn.noteId}
                  target={keepTarget}
                  answer={() => ({ question: turn.question, answer: turn.answer, by: turn.by, asked: askedAbout(work) })}
                  onKept={(noteId) => talk.kept(turn.id, noteId)}
                />
              </li>
            ))}
            {pending !== null && (
              <li ref={newest} className="scroll-mt-1 space-y-2">
                <p className="rounded-lg bg-secondary px-3 py-2 text-sm font-medium wrap-anywhere whitespace-pre-wrap">{pending}</p>
                <Spinner label={`${assistantName("ask")} odpowiada…`} />
              </li>
            )}
          </ol>
        </div>
      )}
      {failed && pending === null && (
        <ErrorNote>
          {talk.draft.trim() === failed.question ? failed.error : `Pytanie „${failed.question}” zostało bez odpowiedzi. ${failed.error}`}
        </ErrorNote>
      )}
    </Panel>
  );
}

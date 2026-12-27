import { Sparkles, Undo2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef } from "react";
import { KEPT_ANSWER_SOURCE, type LibrarySource, MAX_LIBRARY_QUESTION } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { assistantName } from "../lib/assistant.ts";
import { ASKED_LIBRARY } from "../lib/keep.ts";
import { type LibraryTalk, type LibraryTurn, askLibraryTalk, closeLibraryTalk, keptLibraryAnswer, librarySent, restoreLibraryTalk, setLibraryDraft } from "../lib/libraryTalk.ts";
import { formatFullDate, titleOf } from "../lib/meta.ts";
import { shortcut } from "../lib/platform.ts";
import { go } from "../lib/router.ts";
import { useSync } from "../sync.ts";
import { Answer } from "./Answer.tsx";
import { KeepAnswer } from "./KeepAnswer.tsx";
import { ErrorNote, Hint, Spinner } from "./ui.tsx";

function Sources({ sources }: { sources: LibrarySource[] }) {
  const { library } = useSync();
  if (sources.length === 0) return null;
  return (
    <ol className="flex flex-col gap-1">
      {sources.map((source, index) => {
        const quote = source.quote.replace(/["„”“]/g, " ").trim();
        // Źródłem bywa notatka z wcześniejszą odpowiedzią Claude: lista mówi, że to nie tekst autora.
        const kept = library.works[source.workId]?.source === KEPT_ANSWER_SOURCE;
        const where = [source.shelf, source.date ? formatFullDate(source.date) : null, kept ? "zachowana odpowiedź AI" : null].filter(Boolean).join(" · ");
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: źródła odpowiedzi mają stałą kolejność
          <li key={index}>
            <button
              type="button"
              className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onClick={() => go({ name: "work", workId: source.workId, ...(quote ? { find: `"${quote}"` } : {}), at: source.at })}
            >
              <span className="font-medium">
                {titleOf(source)} <span className="font-normal text-muted-foreground">· {where}</span>
              </span>
              {source.quote && <span className="line-clamp-2 font-serif text-muted-foreground italic">„{source.quote}”</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Pytanie w rozmowie: pierwsze stoi obok zamknięcia, następne pod kreską. */
function Question({ text, onClose, closeLabel }: { text: string; onClose?: () => void; closeLabel?: string }) {
  return (
    <div className="flex items-start gap-2">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 text-sm font-medium wrap-anywhere whitespace-pre-wrap">{text}</p>
      {onClose && (
        <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1.5 shrink-0" onClick={onClose} aria-label={closeLabel}>
          <X />
        </Button>
      )}
    </div>
  );
}

function Turn({ turn, closeLabel }: { turn: LibraryTurn; closeLabel: string | null }) {
  return (
    <>
      <Question text={turn.question} {...(closeLabel ? { onClose: closeLibraryTalk, closeLabel } : {})} />
      <Answer text={turn.reply.answer} />
      <Sources sources={turn.reply.sources} />
      {turn.reply.queries.length > 0 && <p className="text-xs text-muted-foreground">{turn.by} szukał słów: {turn.reply.queries.join(", ")}.</p>}
      {turn.alone && <p className="text-xs leading-relaxed text-muted-foreground">Ta odpowiedź nie uwzględnia wcześniejszej rozmowy: serwer działa w starszej wersji, która nie zna dopytań.</p>}
      <KeepAnswer
        noteId={turn.noteId}
        target={null}
        answer={() => ({
          question: turn.question,
          answer: turn.reply.answer,
          by: turn.by,
          asked: ASKED_LIBRARY,
          sources: turn.reply.sources,
        })}
        onKept={(noteId) => keptLibraryAnswer(turn.id, noteId)}
      />
    </>
  );
}

/**
 * Rozmowa z Claude o całej bibliotece, u góry wyników wyszukiwania. Pytanie z pola szukania zaczyna ją
 * od nowa, a pole pod ostatnią odpowiedzią ją ciągnie. `shelves` to zawężenie, które obowiązuje dopytanie,
 * a `blocked` — powód, dla którego Claude jest teraz niedostępny.
 */
export function LibraryTalkCard({ talk, shelves, blocked }: { talk: LibraryTalk; shelves: string[] | null; blocked: string | null }) {
  const { turns, pending, failed } = talk;
  const sent = useMemo(() => librarySent(turns), [turns]);
  const newest = useRef<HTMLDivElement>(null);

  // Najnowsze pytanie staje u góry listy: odpowiedź czyta się od początku, nie od końca. Dotyczy to też pierwszego
  // pytania: lista wyników bywa przewinięta, a rozmowa stoi na jej początku.
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewijanie przy nowym pytaniu i nowej odpowiedzi
  useEffect(() => {
    newest.current?.scrollIntoView?.({ block: "start" });
  }, [turns.length, pending]);

  const followUp = () => {
    if (!blocked) askLibraryTalk(talk.draft, shelves, false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    followUp();
  };
  // Klawisze naciśnięte w rozmowie (i w oknie, które się z niej otwiera) należą do niej: okno wyszukiwania
  // nie przestawia pod nimi wyników i nie zadaje po Ctrl+Enter pytania z pola szukania, które zastąpiłoby rozmowę.
  const keepKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") event.stopPropagation();
  };

  if (turns.length === 0 && pending === null && !failed) return null;
  const lone = turns.length === 0;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nasłuch tylko zatrzymuje klawisze w rozmowie
    <section className="m-3 flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 md:mx-5" aria-live="polite" data-testid="search-answer" onKeyDown={keepKeys}>
      {turns.map((turn, index) => (
        <div key={turn.id} ref={index === turns.length - 1 && pending === null ? newest : undefined} className={index > 0 ? "flex scroll-mt-2 flex-col gap-2.5 border-t pt-3" : "flex scroll-mt-10 flex-col gap-2.5"} data-testid="library-turn">
          {index === sent.dropped && index > 0 && (
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="library-cut">
              Rozmowa jest długa: tego, co powyżej, {assistantName("library")} nie dostanie już z następnym pytaniem.
            </p>
          )}
          <Turn turn={turn} closeLabel={index === 0 ? (turns.length + (pending === null ? 0 : 1) > 1 ? "Zamknij rozmowę" : "Zamknij odpowiedź") : null} />
          {index === turns.length - 1 && sent.clipped && <p className="text-xs leading-relaxed text-muted-foreground">Ta odpowiedź jest bardzo długa: z następnym pytaniem {assistantName("library")} dostanie tylko jej początek.</p>}
        </div>
      ))}
      {pending !== null && (
        <div ref={newest} className={lone ? "flex scroll-mt-10 flex-col gap-2.5" : "flex scroll-mt-2 flex-col gap-2.5 border-t pt-3"}>
          <Question text={pending} {...(lone ? { onClose: closeLibraryTalk, closeLabel: "Zamknij odpowiedź" } : {})} />
          <Spinner label={`${assistantName("library")} szuka w bibliotece i czyta fragmenty…`} />
        </div>
      )}
      {failed && pending === null && lone && (
        <>
          <Question text={failed.question} onClose={closeLibraryTalk} closeLabel="Zamknij odpowiedź" />
          <ErrorNote>{failed.error}</ErrorNote>
        </>
      )}
      {talk.previous && (
        <Button variant="ghost" className="self-start" onClick={restoreLibraryTalk}>
          <Undo2 data-icon="inline-start" /> Przywróć poprzednią rozmowę
        </Button>
      )}
      {!lone && (
        <form
          className="flex flex-col gap-2 border-t pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            followUp();
          }}
        >
          {failed && pending === null && <ErrorNote>{talk.draft.trim() === failed.question ? failed.error : `Pytanie „${failed.question}” zostało bez odpowiedzi. ${failed.error}`}</ErrorNote>}
          <Textarea
            rows={1}
            className="max-h-32 min-h-10 resize-none overflow-y-auto"
            value={talk.draft}
            onChange={(event) => setLibraryDraft(event.target.value)}
            onKeyDown={onKeyDown}
            maxLength={MAX_LIBRARY_QUESTION}
            placeholder="Dopytaj o to, co padło wyżej"
            aria-label="Dopytanie do biblioteki"
          />
          {blocked ? (
            <Hint>{blocked}</Hint>
          ) : (
            <div className="flex items-center gap-2">
              <span className="flex-1" />
              <Kbd className="pointer-coarse:hidden">{shortcut("Enter")}</Kbd>
              <Button type="submit" variant="outline" disabled={pending !== null || !talk.draft.trim()}>
                <Sparkles data-icon="inline-start" /> Dopytaj
              </Button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}

import { ChevronRight, MessageCircleQuestion, PenLine, Settings2 } from "lucide-react";
import { useState } from "react";
import { type ShelfView, answerTo, excerpt, leadingQuote, nextQuestion, questionOfDay } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { today } from "../lib/actions.ts";
import { tintOf } from "../lib/meta.ts";
import { pickQuestion, pickedQuestion } from "../lib/question.ts";
import { href } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";
import { startEntry } from "./NewEntry.tsx";

/**
 * Pytanie na dziś jednego dziennika. Które pytanie wypada dziś, liczy się z daty i z listy (`questionOfDay`),
 * więc każde urządzenie pokazuje to samo; „Inne pytanie” przesuwa po liście tylko na tym urządzeniu i tylko
 * do końca dnia. Dzień, który ma już wpis z odpowiedzią na pokazane pytanie, pokazuje ten wpis zamiast
 * przycisku: drugi wpis z tym samym pytaniem byłby duplikatem.
 */
function QuestionCard({ journal, showJournal }: { journal: ShelfView; showJournal: boolean }) {
  const shell = useShell();
  // Wybór z „Inne pytanie” leży w pamięci urządzenia i tam jest czytany przy każdym rysowaniu: po północy
  // przestaje obowiązywać sam. Licznik służy tylko temu, żeby karta narysowała się po naciśnięciu.
  const [, redraw] = useState(0);
  const date = today();
  const questions = journal.meta?.questions ?? [];
  const ofDay = questionOfDay(questions, date);
  if (!ofDay) return null;
  const picked = pickedQuestion(journal.name, date);
  const question = questions.find((item) => item.id === picked) ?? ofDay;
  const answer = answerTo(journal.works, date, question.text);
  const said = answer ? excerpt(leadingQuote(answer.text)?.rest ?? "", 160) : "";

  const another = () => {
    const next = nextQuestion(questions, question.id);
    if (!next) return;
    // Po przejściu całej listy wraca pytanie dnia, a z nim brak własnego wyboru.
    pickQuestion(journal.name, date, next.id === ofDay.id ? null : next.id);
    redraw((count) => count + 1);
  };

  return (
    <section aria-label={showJournal ? `Pytanie na dziś: ${journal.name}` : "Pytanie na dziś"} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <header className="flex items-center gap-2">
        <MessageCircleQuestion className="size-4 shrink-0 text-primary" aria-hidden />
        <h2 className="shrink-0 text-sm font-semibold">Pytanie na dziś</h2>
        {showJournal && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full" style={{ background: tintOf(journal) }} aria-hidden />
            <span className="truncate">{journal.name}</span>
          </span>
        )}
        <Button variant="ghost" size="icon-sm" className="ml-auto shrink-0 text-muted-foreground" onClick={() => shell.journalSetup(journal.name, "questions")} aria-label={`Pytania dziennika: ${journal.name}`}>
          <Settings2 />
        </Button>
      </header>
      <p className="font-serif text-lg leading-snug [overflow-wrap:anywhere]" aria-live="polite">
        {question.text}
      </p>
      {answer && (
        <a
          href={href({ name: "work", workId: answer.id })}
          className="flex items-center gap-3 rounded-lg border bg-background px-3 py-2 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-label="Twoja odpowiedź: otwórz wpis"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-muted-foreground">{["Twoja odpowiedź", answer.time].filter(Boolean).join(" · ")}</span>
            <span className="line-clamp-2 text-sm leading-relaxed [overflow-wrap:anywhere]">{said || "Wpis czeka na odpowiedź."}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </a>
      )}
      {(!answer || questions.length > 1) && (
        <div className="flex flex-wrap items-center gap-2">
          {!answer && (
            <Button variant="outline" onClick={() => startEntry(journal.name, { question: question.text })}>
              <PenLine data-icon="inline-start" /> Odpowiedz
            </Button>
          )}
          {questions.length > 1 && (
            <Button variant="ghost" onClick={another}>
              Inne pytanie
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** Karty z pytaniem na dziś: po jednej dla każdego dziennika, który ma własne pytania. Bez pytań nie ma nic. */
export function QuestionCards({ journals, showJournal }: { journals: ShelfView[]; showJournal: boolean }) {
  const asking = journals.filter((journal) => (journal.meta?.questions?.length ?? 0) > 0);
  if (asking.length === 0) return null;
  return (
    <div className={cn("grid grid-cols-1 gap-3", asking.length > 1 && "lg:grid-cols-2")}>
      {asking.map((journal) => (
        <QuestionCard key={journal.name} journal={journal} showJournal={showJournal} />
      ))}
    </div>
  );
}

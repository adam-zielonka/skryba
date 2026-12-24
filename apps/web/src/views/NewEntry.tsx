import { ChevronDown, FileText, Plus, Settings2 } from "lucide-react";
import { type EntryTemplate, type ShelfView, questionEntry, templateCursor } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useNarrow } from "../hooks/use-media.ts";
import { createWork, today } from "../lib/actions.ts";
import { tintOf } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";

/**
 * Zakłada wpis w dzienniku i otwiera go. Bez szablonu wpis jest pusty, tak jak zawsze. Z szablonem zaczyna
 * się od jego treści, a z pytaniem na dziś — od tego pytania jako cytatu, ale tylko dlatego, że autor sam
 * to wybrał: taki wpis ma treść, więc nie znika sam, gdy autor wyjdzie, nic nie dopisawszy
 * (`dropIfUntouched` powie o nim komunikatem).
 */
export function startEntry(journal: string, options: { date?: string | undefined; template?: EntryTemplate; question?: string } = {}): void {
  const { template, question } = options;
  // Kursor pod pytaniem stoi na końcu, za pustym wierszem: wiersz tuż pod cytatem byłby jeszcze cytatem.
  const start =
    question !== undefined
      ? { text: questionEntry(question), seed: { cursor: questionEntry(question).length, unchanged: "Wpis z pytaniem na dziś został bez odpowiedzi." } }
      : template
        ? { text: template.text, seed: { cursor: templateCursor(template.text), unchanged: `Wpis z szablonu „${template.name}” został bez zmian.` } }
        : {};
  // Data z chwili kliknięcia: strona otwarta przed północą nie może datować wpisu na wczoraj.
  const id = createWork(journal, { date: options.date ?? today(), ...start });
  if (id) go({ name: "work", workId: id });
}

const templatesOf = (journal: ShelfView): EntryTemplate[] => journal.meta?.templates ?? [];

/** Szerokość menu: nazwa szablonu bywa długa, a menu nie może wyjść poza ekran telefonu. */
const MENU = "max-w-[min(20rem,calc(100vw-1.5rem))] min-w-52";

/**
 * Strzałka przy „Nowy wpis”: szablony dziennika i przejście do ich ustawiania. Stoi tuż przy przycisku,
 * z którym tworzy jedną całość, więc sam przycisk dalej zakłada pusty wpis jednym naciśnięciem.
 */
export function TemplateMenu({ journal, date, variant = "default" }: { journal: ShelfView; date?: string | undefined; variant?: "default" | "outline" }) {
  const shell = useShell();
  const templates = templatesOf(journal);
  if (templates.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={variant} size="icon" className={cn("rounded-l-none", variant === "outline" ? "-ml-px" : "border-l-primary-foreground/30")} aria-label={`Wpis z szablonu: ${journal.name}`}>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU}>
        <DropdownMenuLabel>Wpis z szablonu</DropdownMenuLabel>
        {templates.map((template) => (
          <DropdownMenuItem key={template.id} onSelect={() => startEntry(journal.name, { date, template })}>
            <FileText /> <span className="truncate">{template.name}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => shell.journalSetup(journal.name, "templates")}>
          <Settings2 /> Szablony wpisu
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * „Nowy wpis”: w jednym dzienniku od razu zakłada pusty wpis, a gdy dziennik ma szablony, dostaje obok strzałkę
 * z nimi. Na wąskim ekranie napis skraca się wtedy do „Wpis”, żeby strzałka nie zabrała miejsca tytułowi strony.
 * W widoku kilku dzienników przycisk pyta o dziennik, a szablony stoją w tym samym menu pod dziennikami.
 */
export function NewEntry({ journals, current, date, variant = "default", label = "Nowy wpis" }: { journals: ShelfView[]; current: ShelfView | null; date?: string; variant?: "default" | "outline"; label?: string }) {
  const narrow = useNarrow();
  const only = current ?? (journals.length === 1 ? journals[0] : undefined);
  if (only) {
    const split = templatesOf(only).length > 0;
    return (
      <span className="inline-flex">
        <Button variant={variant} className={cn(split && "rounded-r-none")} onClick={() => startEntry(only.name, { date })} aria-label={label}>
          <Plus data-icon="inline-start" /> {split && narrow ? "Wpis" : label}
        </Button>
        <TemplateMenu journal={only} date={date} variant={variant} />
      </span>
    );
  }
  const templated = journals.filter((journal) => templatesOf(journal).length > 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={variant}>
          <Plus data-icon="inline-start" /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU}>
        <DropdownMenuLabel>W którym dzienniku?</DropdownMenuLabel>
        {journals.map((journal) => (
          <DropdownMenuItem key={journal.name} onSelect={() => startEntry(journal.name, { date })}>
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: tintOf(journal) }} aria-hidden /> <span className="truncate">{journal.name}</span>
          </DropdownMenuItem>
        ))}
        {templated.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Z szablonu</DropdownMenuLabel>
            {templated.flatMap((journal) =>
              templatesOf(journal).map((template) => (
                <DropdownMenuItem key={`${journal.name}/${template.id}`} onSelect={() => startEntry(journal.name, { date, template })} aria-label={`${template.name} — ${journal.name}`}>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: tintOf(journal) }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{template.name}</span>
                  <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">{journal.name}</span>
                </DropdownMenuItem>
              )),
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

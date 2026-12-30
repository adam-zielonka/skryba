import { ArrowDown, ArrowUp, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { type ClipboardEvent, type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  type EntryTemplate,
  type JournalQuestion,
  type Library,
  MAX_QUESTIONS,
  MAX_QUESTION_TEXT,
  MAX_TEMPLATES,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_TEXT,
  STARTER_QUESTIONS,
  type Shelf,
  type ShelfView,
  entryOf,
  fold,
  movedItem,
  newId,
  questionLine,
  questionOfDay,
  shelfMovedTo,
  withItem,
  withoutItem,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../components/ui.tsx";
import { useNarrow } from "../hooks/use-media.ts";
import { act, today } from "../lib/actions.ts";
import { plural } from "../lib/history.ts";
import { type JournalSetupKind, useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";

/**
 * Zbiór (dziennik, a przy zakładkach teczka), dla którego otwarto okno — także wtedy, gdy na innym urządzeniu zmieniono mu nazwę. Okno
 * trzyma to, co autor właśnie pisze; zapisane pod starą nazwą założyłoby zbiór, którego już nie ma.
 * `latest` liczy nazwę z biblioteki w chwili wołania, bo zapis może wyprzedzić odświeżenie widoku.
 */
export function useFollowedShelf(initial: string): { name: string; gone: boolean; meta: Shelf | undefined; latest(): { name: string; gone: boolean } } {
  const { library } = useSync();
  const track = useRef<{ library: Library; name: string; gone: boolean }>({ library, name: initial, gone: false });
  const follow = (now: Library) => {
    const last = track.current;
    if (last.library !== now) {
      const name = shelfMovedTo(last.library, now, last.name);
      track.current = { library: now, name: name ?? last.name, gone: name === null };
    }
    return track.current;
  };
  const { name, gone } = follow(library);
  return { name, gone, meta: entryOf(library.shelves, name), latest: () => follow(sync().getState().library) };
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Pierwszy wiersz szablonu, po którym autor go rozpozna; nagłówek zostaje nagłówkiem, bez krzyżyków. */
function firstLine(text: string): string {
  const line = text.split("\n").find((row) => row.trim() !== "") ?? "";
  return line.replace(/^\s*#{1,6}\s+/, "").trim();
}

interface Draft {
  /** `null` to szablon, którego jeszcze nie ma. */
  id: string | null;
  name: string;
  text: string;
}

/**
 * Szablony wpisu jednego dziennika. Każda skończona czynność (zapis szablonu, usunięcie, przestawienie)
 * od razu trafia do biblioteki jako cała lista, nałożona na tę, która jest tam w tej chwili: szablon
 * dodany tymczasem na innym urządzeniu zostaje. W oknie czeka tylko szablon, który autor właśnie pisze.
 */
function TemplatesDialog({ journal, onClose }: { journal: string; onClose(): void }) {
  const shelf = useFollowedShelf(journal);
  const templates = shelf.meta?.templates ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  /** Autor chciał wyjść z niezapisanym szablonem: okno pyta, zamiast zgubić to, co napisał. */
  const [leaving, setLeaving] = useState<"list" | "close" | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // Po powrocie do listy fokus staje na „Nowy szablon”: przycisk, na którym stał, zniknął razem z formularzem.
  useEffect(() => {
    if (draft === null && wasEditing.current) addButton.current?.focus();
    wasEditing.current = draft !== null;
  }, [draft]);

  const original = draft?.id ? templates.find((item) => item.id === draft.id) : undefined;
  const dirty = draft !== null && (draft.name !== (original?.name ?? "") || draft.text !== (original?.text ?? ""));
  const taken = draft !== null && templates.some((item) => item.id !== draft.id && fold(item.name.trim()) === fold(draft.name.trim()));
  const full = templates.length >= MAX_TEMPLATES;

  /** Nakłada zmianę na listę, która jest w bibliotece teraz, i zapisuje ją pod bieżącą nazwą dziennika. */
  const store = (change: (list: EntryTemplate[]) => EntryTemplate[]): boolean => {
    const { name, gone } = shelf.latest();
    const current = entryOf(sync().getState().library.shelves, name)?.templates ?? [];
    // Dziennik usunięty na innym urządzeniu wraca przy zapisie jako dziennik, nie jako zbiór bez rodzaju.
    return act("shelf.set", { shelf: name, templates: change(current), ...(gone ? { kind: "journal" as const } : {}) });
  };

  const leave = (to: "list" | "close") => {
    if (dirty) {
      setLeaving(to);
      return;
    }
    if (to === "close") onClose();
    else setDraft(null);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !draft.name.trim() || !draft.text.trim() || taken) return;
    const item: EntryTemplate = { id: draft.id ?? newId(), name: draft.name.trim(), text: draft.text.replace(/\r\n?/g, "\n") };
    if (!store((list) => withItem(list, item))) return;
    setLeaving(null);
    setDraft(null);
  };

  const remove = (template: EntryTemplate) => {
    const index = templates.findIndex((item) => item.id === template.id);
    if (!store((list) => withoutItem(list, template.id))) return;
    setLeaving(null);
    setDraft(null);
    sync().notify({
      text: `Usunięto szablon „${template.name}”.`,
      action: {
        label: "Cofnij",
        run: () => void store((list) => (list.some((item) => item.id === template.id) ? list : [...list.slice(0, Math.max(0, index)), template, ...list.slice(Math.max(0, index))])),
      },
    });
  };

  const goneNote = shelf.gone && (
    <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm leading-relaxed">
      Dziennika „{shelf.name}” już nie ma: usunięto go na innym urządzeniu. To, co tu zapiszesz, założy go ponownie.
    </p>
  );

  if (draft) {
    return (
      <Modal title={draft.id ? "Szablon wpisu" : "Nowy szablon"} description={`Dziennik „${shelf.name}”.`} onClose={() => leave("close")}>
        <form onSubmit={save} className="flex min-w-0 flex-col gap-4">
          {goneNote}
          <Field label="Nazwa" htmlFor="template-name">
            {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
            <Input id="template-name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={MAX_TEMPLATE_NAME} autoFocus placeholder="np. Poranne strony" aria-invalid={taken || undefined} />
            {taken && <p className="text-xs text-destructive">Ten dziennik ma już szablon o tej nazwie.</p>}
          </Field>
          <Field
            label="Treść"
            htmlFor="template-text"
            hint="Od tej treści zacznie się wpis. Markdown działa tak jak w edytorze: # robi nagłówek. Kursor stanie w pierwszym pustym wierszu pod treścią, a gdy takiego nie ma — na końcu."
          >
            <Textarea id="template-text" value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} rows={7} maxLength={MAX_TEMPLATE_TEXT} className="max-h-[45dvh] overflow-y-auto leading-relaxed" />
          </Field>
          {leaving ? (
            <div role="alert" className="flex flex-wrap items-center justify-end gap-2 rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2">
              {/* Na wąskim ekranie zdanie stoi nad przyciskami: obok nich łamałoby się po jednym słowie. */}
              <span className="w-full text-sm sm:w-auto sm:flex-1">Szablon ma niezapisane zmiany.</span>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  const to = leaving;
                  setLeaving(null);
                  if (to === "close") onClose();
                  else setDraft(null);
                }}
              >
                Porzuć zmiany
              </Button>
              <Button type="button" variant="outline" onClick={() => setLeaving(null)}>
                Pisz dalej
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
              {/* Krótki napis: trzy przyciski mieszczą się wtedy w jednym wierszu także na telefonie. */}
              {original && (
                <Button type="button" variant="ghost" className="mr-auto text-destructive hover:text-destructive" onClick={() => remove(original)} aria-label="Usuń szablon">
                  <Trash2 data-icon="inline-start" /> Usuń
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => leave("list")}>
                Anuluj
              </Button>
              <Button type="submit" disabled={!draft.name.trim() || !draft.text.trim() || taken}>
                Zapisz szablon
              </Button>
            </div>
          )}
        </form>
      </Modal>
    );
  }

  return (
    <Modal title="Szablony wpisu" description={`Dziennik „${shelf.name}”. Szablon to gotowy początek wpisu: nagłówki, stałe pytania, układ dnia. Wybierasz go strzałką obok przycisku „Nowy wpis”.`} onClose={onClose}>
      {/* Okno jest siatką, a jej pozycja sama z siebie nie zwęża się poniżej treści: bez `min-w-0` długa nazwa
          szablonu rozpycha listę poza okno, zamiast urwać się wielokropkiem. */}
      <div className="flex min-w-0 flex-col gap-4">
        {goneNote}
        {templates.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">Ten dziennik nie ma jeszcze szablonu. „Nowy wpis” zakłada pusty wpis, tak jak dotąd.</p>
        ) : (
          <ol aria-label="Szablony wpisu" className="flex flex-col divide-y rounded-xl border bg-card">
            {templates.map((template, index) => (
              <li key={template.id} className="flex items-center gap-0.5 py-1 pr-1.5 pl-1">
                <button
                  type="button"
                  className="flex min-h-10 min-w-0 flex-1 flex-col justify-center rounded-lg px-2 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={() => setDraft({ id: template.id, name: template.name, text: template.text })}
                  aria-label={`Zmień szablon: ${template.name}`}
                >
                  <span className="truncate text-sm font-medium" title={template.name}>
                    {template.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{firstLine(template.text)}</span>
                </button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => store((list) => movedItem(list, template.id, -1))} aria-label={`Przesuń wyżej: ${template.name}`}>
                  <ArrowUp />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={index === templates.length - 1} onClick={() => store((list) => movedItem(list, template.id, 1))} aria-label={`Przesuń niżej: ${template.name}`}>
                  <ArrowDown />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(template)} aria-label={`Usuń szablon: ${template.name}`}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button ref={addButton} type="button" variant="outline" disabled={full} onClick={() => setDraft({ id: null, name: "", text: "" })}>
            <Plus data-icon="inline-start" /> Nowy szablon
          </Button>
          {full && <span className="text-xs text-muted-foreground">Dziennik mieści {plural(MAX_TEMPLATES, "szablon", "szablony", "szablonów")}.</span>}
          <span className="flex-1" />
          <Button type="button" onClick={onClose}>
            Gotowe
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Znak wyliczenia na początku wklejonego wiersza („- ”, „• ”, „3. ”): lista z notatek ma je zwykle przy każdym pytaniu. */
const LIST_MARK = /^\s*(?:[-*•–—]|\d{1,3}[.)])\s+/;

const sameQuestion = (a: string, b: string) => fold(questionLine(a)) === fold(questionLine(b));

/**
 * Pytania jednego dziennika. Tak jak szablony: każda skończona czynność od razu trafia do biblioteki jako cała
 * lista, nałożona na tę, która jest tam w tej chwili, więc pytanie dodane tymczasem na innym urządzeniu zostaje.
 * W oknie czeka tylko to, co autor właśnie pisze: nowe pytanie w polu albo poprawka jednego z listy.
 */
function QuestionsDialog({ journal, onClose }: { journal: string; onClose(): void }) {
  const shelf = useFollowedShelf(journal);
  const narrow = useNarrow();
  const questions = shelf.meta?.questions ?? [];
  const [fresh, setFresh] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  /** Autor chciał zamknąć okno z niezapisanym pytaniem: okno pyta, zamiast zgubić to, co napisał. */
  const [leaving, setLeaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  const ofDay = questionOfDay(questions, today());
  const original = editing ? questions.find((item) => item.id === editing.id) : undefined;
  // Pytanie, które autor poprawia, mogło tymczasem zniknąć z listy na innym urządzeniu. Poprawka zostaje
  // na ekranie, w wierszu na końcu listy: zapis doda pytanie z powrotem, właśnie tam.
  const rows = editing && !original ? [...questions, { id: editing.id, text: "" }] : questions;
  const freshTaken = questionLine(fresh) !== "" && questions.some((item) => sameQuestion(item.text, fresh));
  const editTaken = editing !== null && questions.some((item) => item.id !== editing.id && sameQuestion(item.text, editing.text));
  const full = questions.length >= MAX_QUESTIONS;
  const dirty = questionLine(fresh) !== "" || (editing !== null && questionLine(editing.text) !== (original?.text ?? ""));

  /** Lista, która jest w bibliotece teraz, pod bieżącą nazwą dziennika. */
  const current = (): { name: string; gone: boolean; list: JournalQuestion[] } => {
    const { name, gone } = shelf.latest();
    return { name, gone, list: entryOf(sync().getState().library.shelves, name)?.questions ?? [] };
  };
  const store = (change: (list: JournalQuestion[]) => JournalQuestion[]): boolean => {
    const { name, gone, list } = current();
    // Dziennik usunięty na innym urządzeniu wraca przy zapisie jako dziennik, nie jako zbiór bez rodzaju.
    return act("shelf.set", { shelf: name, questions: change(list), ...(gone ? { kind: "journal" as const } : {}) });
  };

  /**
   * Dodaje pytania, których lista jeszcze nie ma, jedną zmianą. Pomija puste wiersze; za długie, powtórzone
   * i te ponad limit liczy jako pominięte. Zbiór znanych brzmień trzyma porównanie tanim także wtedy, gdy
   * ktoś wklei tysiące wierszy.
   */
  const addAll = (texts: readonly string[]): { added: JournalQuestion[]; skipped: number } => {
    const { list } = current();
    const known = new Set(list.map((item) => fold(item.text)));
    const added: JournalQuestion[] = [];
    let skipped = 0;
    for (const raw of texts) {
      const text = questionLine(raw);
      if (!text) continue;
      if (text.length > MAX_QUESTION_TEXT || list.length + added.length >= MAX_QUESTIONS || known.has(fold(text))) {
        skipped++;
        continue;
      }
      known.add(fold(text));
      added.push({ id: newId(), text });
    }
    if (added.length === 0 || !store((now) => [...now, ...added])) return { added: [], skipped };
    return { added, skipped };
  };

  /**
   * „Cofnij” po dodaniu zdejmuje to, co dodało naciśnięcie. Komunikat żyje dłużej niż okno, więc dziennika
   * mogło tymczasem ubyć: wtedy pytań już nie ma, a zapis założyłby pusty dziennik tylko po to, żeby je zdjąć.
   * Przywracanie usuniętego pytania albo szablonu jest inne: ono oddaje tekst autora, więc dziennik zakłada.
   */
  const undoAdded = (added: JournalQuestion[]) => () => {
    if (shelf.latest().gone) return;
    store((list) => list.filter((item) => !added.some((made) => made.id === item.id)));
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!questionLine(fresh) || freshTaken || full) return;
    if (addAll([fresh]).added.length > 0) setFresh("");
    setLeaving(false);
    // Następne pytanie pisze się od razu: przycisk „Dodaj” nie zatrzymuje fokusu na sobie.
    field.current?.focus();
  };

  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    // Jeden wiersz wkleja się zwyczajnie, w miejsce kursora; lista wierszy to lista pytań.
    if (!/[\r\n]/.test(pasted.trim())) return;
    event.preventDefault();
    const { added, skipped } = addAll(pasted.split(/\r\n?|\n/).map((line) => line.replace(LIST_MARK, "")));
    const left = skipped > 0 ? ` Pominięto ${skipped}: za długie, powtórzone albo ponad miarę dziennika.` : "";
    if (added.length === 0) sync().notify(`Nie dodano żadnego pytania.${left}`);
    else sync().notify({ text: `Dodano ${plural(added.length, "pytanie", "pytania", "pytań")}.${left}`, action: { label: "Cofnij", run: undoAdded(added) } });
  };

  const addStarter = () => {
    const { added } = addAll(STARTER_QUESTIONS);
    if (added.length > 0) sync().notify({ text: `Dodano ${plural(added.length, "przykładowe pytanie", "przykładowe pytania", "przykładowych pytań")}.`, action: { label: "Cofnij", run: undoAdded(added) } });
  };

  const saveEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!editing || !questionLine(editing.text) || editTaken) return;
    const item: JournalQuestion = { id: editing.id, text: questionLine(editing.text) };
    if (item.text !== original?.text && !store((list) => withItem(list, item))) return;
    setLeaving(false);
    setEditing(null);
  };

  const remove = (question: JournalQuestion) => {
    const index = questions.findIndex((item) => item.id === question.id);
    if (!store((list) => withoutItem(list, question.id))) return;
    if (editing?.id === question.id) setEditing(null);
    sync().notify({
      text: "Usunięto pytanie.",
      action: {
        label: "Cofnij",
        run: () => void store((list) => (list.some((item) => item.id === question.id) ? list : [...list.slice(0, Math.max(0, index)), question, ...list.slice(Math.max(0, index))])),
      },
    });
  };

  const leave = () => {
    if (dirty) setLeaving(true);
    else onClose();
  };

  return (
    <Modal
      title="Pytania na dziś"
      description={`Dziennik „${shelf.name}”. Jedno z Twoich pytań każdego dnia: po kolei, na każdym urządzeniu to samo. Żadne nie pochodzi od AI, a lista zostaje w Twojej bibliotece.`}
      onClose={leave}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {shelf.gone && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm leading-relaxed">
            Dziennika „{shelf.name}” już nie ma: usunięto go na innym urządzeniu. To, co tu zapiszesz, założy go ponownie.
          </p>
        )}
        <form onSubmit={add} className="flex flex-col gap-1.5">
          <Label htmlFor="question-new">Nowe pytanie</Label>
          <div className="flex gap-2">
            <Input
              id="question-new"
              ref={field}
              value={fresh}
              onChange={(event) => setFresh(event.target.value)}
              onPaste={paste}
              maxLength={MAX_QUESTION_TEXT}
              disabled={full}
              placeholder={narrow ? "Twoje pytanie" : "np. Co mnie dziś zaskoczyło?"}
              aria-invalid={freshTaken || undefined}
              className="min-w-0 flex-1"
            />
            <Button type="submit" variant="outline" disabled={!questionLine(fresh) || freshTaken || full} aria-label="Dodaj pytanie">
              <Plus data-icon="inline-start" /> Dodaj
            </Button>
          </div>
          {freshTaken && <p className="text-xs text-destructive">To pytanie już jest na liście.</p>}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {full ? `Dziennik mieści ${plural(MAX_QUESTIONS, "pytanie", "pytania", "pytań")}: po jednym na każdy dzień roku.` : "Wklejona lista: każdy wiersz to osobne pytanie."}
          </p>
        </form>

        {rows.length === 0 ? (
          <div className="flex flex-col gap-3 rounded-xl border border-dashed px-4 py-4">
            <p className="text-sm leading-relaxed text-muted-foreground">Ten dziennik nie ma jeszcze pytań. Możesz zacząć od przykładowych — potem je zmienisz albo usuniesz.</p>
            <ul aria-label="Przykładowe pytania" className="flex list-disc flex-col gap-1 pl-5 text-sm leading-snug">
              {STARTER_QUESTIONS.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <Button type="button" variant="outline" className="self-start" onClick={addStarter}>
              <Plus data-icon="inline-start" /> Dodaj przykładowe pytania
            </Button>
          </div>
        ) : (
          <ol aria-label="Pytania na dziś" className="flex max-h-[42dvh] flex-col divide-y overflow-y-auto rounded-xl border bg-card">
            {rows.map((item) =>
              editing?.id === item.id ? (
                <li key={item.id}>
                  <form onSubmit={saveEdit} className="flex flex-col gap-2 p-2">
                    {/* biome-ignore lint/a11y/noAutofocus: pole otwiera się na wyraźne życzenie */}
                    <Input value={editing.text} onChange={(event) => setEditing({ id: item.id, text: event.target.value })} maxLength={MAX_QUESTION_TEXT} aria-label="Treść pytania" aria-invalid={editTaken || undefined} autoFocus />
                    {editTaken && <p className="text-xs text-destructive">To pytanie już jest na liście.</p>}
                    {!original && <p className="text-xs leading-relaxed text-muted-foreground">Tego pytania nie ma już na liście: usunięto je na innym urządzeniu. Zapis doda je z powrotem.</p>}
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                        Anuluj
                      </Button>
                      <Button type="submit" size="sm" disabled={!questionLine(editing.text) || editTaken}>
                        Zapisz pytanie
                      </Button>
                    </div>
                  </form>
                </li>
              ) : (
                <li key={item.id} className="flex items-start gap-0.5 py-1 pr-1.5 pl-3">
                  <span className="min-w-0 flex-1 py-1.5 text-sm leading-snug [overflow-wrap:anywhere]">
                    {item.text}
                    {ofDay?.id === item.id && <span className="ml-2 inline-block rounded-full bg-primary-soft px-1.5 text-[0.6875rem] leading-5 font-medium text-primary">dziś</span>}
                  </span>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => setEditing({ id: item.id, text: item.text })} aria-label={`Zmień pytanie: ${item.text}`}>
                    <Pencil />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(item)} aria-label={`Usuń pytanie: ${item.text}`}>
                    <Trash2 />
                  </Button>
                </li>
              ),
            )}
          </ol>
        )}

        {leaving ? (
          <div role="alert" className="flex flex-wrap items-center justify-end gap-2 rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2">
            <span className="w-full text-sm sm:w-auto sm:flex-1">{editing && questionLine(editing.text) !== (original?.text ?? "") ? "Poprawka pytania nie jest zapisana." : "Pytanie w polu nie zostało dodane."}</span>
            <Button type="button" variant="ghost" onClick={onClose}>
              Porzuć zmiany
            </Button>
            <Button type="button" variant="outline" onClick={() => setLeaving(false)}>
              Pisz dalej
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {questions.length > 0 && <span className="text-xs text-muted-foreground">{plural(questions.length, "pytanie", "pytania", "pytań")}</span>}
            <span className="flex-1" />
            <Button type="button" onClick={leave}>
              Gotowe
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Okno ustawień dziennika otwierane z dowolnego miejsca aplikacji (`Shell.journalSetup`). */
export function JournalSetupDialog({ journal, what, onClose }: { journal: string; what: JournalSetupKind; onClose(): void }) {
  if (what === "templates") return <TemplatesDialog journal={journal} onClose={onClose} />;
  return <QuestionsDialog journal={journal} onClose={onClose} />;
}

/** Wiersze w „Ustawieniach zbioru” dziennika: prowadzą do okien, w których autor ustawia wpisy. */
export function JournalSetupRows({ shelf }: { shelf: ShelfView }) {
  const shell = useShell();
  const templates = shelf.meta?.templates?.length ?? 0;
  const questions = shelf.meta?.questions?.length ?? 0;
  const rows: { what: JournalSetupKind; title: string; detail: string }[] = [
    { what: "templates", title: "Szablony wpisu", detail: templates > 0 ? plural(templates, "szablon", "szablony", "szablonów") : "Gotowy początek wpisu, np. układ dnia." },
    { what: "questions", title: "Pytania na dziś", detail: questions > 0 ? plural(questions, "pytanie", "pytania", "pytań") : "Twoje pytania: jedno każdego dnia." },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Wpisy</span>
      {rows.map((row) => (
        // Wysokość z treści także na ekranie dotykowym: przycisk ma tam własną. Opis jest krótki, bo każdy jego wiersz
        // na telefonie wydłuża okno ustawień, które z dwoma wierszami opisu przestaje się mieścić bez przewijania.
        <Button key={row.what} type="button" variant="outline" className="h-auto min-h-10 justify-between gap-3 py-2 text-left font-normal whitespace-normal pointer-coarse:h-auto" onClick={() => shell.journalSetup(shelf.name, row.what)}>
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">{row.title}</span>
            <span className="text-xs leading-relaxed text-muted-foreground">{row.detail}</span>
          </span>
          <ChevronRight className="text-muted-foreground" />
        </Button>
      ))}
    </div>
  );
}

import { Lock, Plus, RotateCcw, Search, X } from "lucide-react";
import { fold } from "@skryba/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMedia } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import {
  type Chord,
  type Command,
  KEY_GROUPS,
  type KeyRow,
  type KeyTable,
  MAX_CHORDS,
  ROWS,
  chordKeys,
  chordLabel,
  chordNotes,
  chordRefusal,
  fixedOf,
  holderOf,
  isCommand,
  keyOverrides,
  readKey,
  resetAllChords,
  resetChords,
  restoreOverrides,
  setChords,
  setRecording,
  useKeys,
} from "../lib/keys.ts";
import { TOUCH_ONLY, applePlatform } from "../lib/platform.ts";
import { sync } from "../sync.ts";

/**
 * Ustawienia → Skróty klawiszowe: wszystkie polecenia ze skrótami, w grupach jak na ściądze. Skrót zmienia się
 * naciśnięciem: kliknięty zaczyna słuchać klawiatury, a następne naciśnięcie staje się nowym skrótem.
 * Skróty stałe (edytora, okien i list) stoją w tych samych grupach, żeby lista była całością, ale bez przycisku.
 */

type Show = "all" | "custom" | "empty";

const NOTE = "text-[0.8125rem] leading-relaxed text-muted-foreground";

/** Klawisze skrótu, każdy osobno: tak czyta się je szybciej niż jeden napis. */
function Keys({ chord }: { chord: Chord }) {
  return (
    <span className="inline-flex items-center gap-1">
      {chordKeys(chord).map((key, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: klawisze jednego skrótu nie zmieniają kolejności
        <Kbd key={index} className="h-6 min-w-6 px-1.5 text-[0.8125rem] text-foreground">
          {key}
        </Kbd>
      ))}
    </span>
  );
}

/** Co okno mówi po naciśnięciu, którego nie przyjęło, albo o skrócie, który należy już do innego polecenia. */
interface Answer {
  text: string;
  /** Skrót, który można przenieść z innego polecenia. */
  take?: Chord;
}

function CommandItem({
  command,
  table,
  editing,
  onEdit,
  onLeave,
}: {
  command: Command;
  table: KeyTable;
  /** Który skrót tego polecenia czeka na naciśnięcie; numer równy liczbie skrótów to nowy. */
  editing: number | null;
  onEdit(slot: number | null): void;
  /** Fokus wyszedł z wiersza: nagrywanie kończy się, o ile dalej jest w tym wierszu. */
  onLeave(): void;
}) {
  const chords = table.of[command.id];
  const custom = table.custom.has(command.id);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const takeButton = useRef<HTMLButtonElement>(null);
  const recorder = useRef<HTMLButtonElement>(null);
  const leaving = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  /** Po zakończeniu nagrywania fokus wraca na przycisk skrótu, od którego autor zaczął. */
  const back = useRef<number | null>(null);

  // Nagrywanie czyta to, co jest teraz, a nasłuch zakłada się raz na jedno nagranie.
  const live = useRef({ chords, answer, onEdit });
  live.current = { chords, answer, onEdit };

  const finish = () => {
    back.current = editing;
    setAnswer(null);
    onEdit(null);
  };
  const assign = (chord: Chord, slot: number) => {
    const now = live.current.chords;
    const next = slot < now.length ? now.map((item, index) => (index === slot ? chord : item)) : [...now, chord];
    setChords(command.id, [...new Set(next)]);
    finish();
  };
  const assignRef = useRef(assign);
  assignRef.current = assign;
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (editing === null) return;
    const slot = editing;
    setRecording(true);
    const onKey = (event: KeyboardEvent) => {
      const bare = !event.ctrlKey && !event.metaKey && !event.altKey;
      if (event.key === "Escape" && bare && !event.shiftKey) {
        // Esc kończy nagrywanie, a nie zamyka Ustawień pod nim.
        event.preventDefault();
        event.stopPropagation();
        finishRef.current();
        return;
      }
      // Nagrywa tylko pole nagrywania. Tab wychodzi z niego do „Zdejmij” i „Anuluj”, a pytanie o przeniesienie
      // skrótu ma własne przyciski: klawisze naciśnięte na nich należą do nich.
      if (event.target !== recorder.current || live.current.answer?.take || (event.key === "Tab" && bare)) return;
      event.preventDefault();
      event.stopPropagation();
      const pressed = readKey(event);
      if (!pressed) return;
      if ("typed" in pressed) return setAnswer({ text: `Ta kombinacja wpisuje znak „${pressed.typed}”, więc nie może być skrótem.` });
      const { chord } = pressed;
      const refusal = chordRefusal(chord, command.id);
      if (refusal) return setAnswer({ text: refusal });
      const now = live.current.chords;
      if (now[slot] === chord) return finishRef.current();
      if (now.includes(chord)) return setAnswer({ text: `To polecenie ma już skrót ${chordLabel(chord)}.` });
      const holder = holderOf(chord, command.id);
      if (holder) return setAnswer({ text: `${chordLabel(chord)} należy już do polecenia „${holder.label}”.`, take: chord });
      assignRef.current(chord, slot);
    };
    // Faza przechwytywania na oknie: przed nasłuchem, którym Ustawienia zamykają się na Esc.
    window.addEventListener("keydown", onKey, true);
    return () => {
      setRecording(false);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [editing, command.id]);

  // Pytanie o przeniesienie: fokus staje na odpowiedzi „tak”, Enter ją potwierdza.
  useEffect(() => {
    if (answer?.take) takeButton.current?.focus();
  }, [answer?.take]);

  useEffect(() => {
    if (editing !== null || back.current === null) return;
    const slots = row.current?.querySelectorAll<HTMLElement>("[data-key-slot]");
    (slots?.[Math.min(back.current, (slots?.length ?? 1) - 1)] ?? null)?.focus();
    back.current = null;
  }, [editing]);

  const notes = [...new Set(chords.flatMap((chord) => chordNotes(chord, command.id, table)))];
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  const pill = "inline-flex h-8 items-center rounded-lg border border-transparent px-1.5 transition-colors outline-none hover:border-border hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10";

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: wiersz pilnuje tylko, czy fokus z niego wyszedł
    <li
      ref={row}
      className="flex flex-col gap-2 px-4 py-3"
      data-key-row={command.id}
      data-custom={custom || undefined}
      onBlur={(event) => {
        // Kliknięcie obok kończy nagrywanie bez zmiany. Pytanie o przeniesienie skrótu stoi w tym samym wierszu, więc go nie kończy.
        // Dopiero po chwili: przycisk nagrywania zdjęty z drzewa, zanim fokus stanie w nowym miejscu, okno bierze
        // za zgubiony fokus i zabiera go dla siebie, więc kliknięte pole by go nie dostało.
        if (editing === null || event.currentTarget.contains(event.relatedTarget)) return;
        window.clearTimeout(leaving.current);
        leaving.current = window.setTimeout(() => {
          if (row.current?.contains(document.activeElement)) return;
          back.current = null;
          setAnswer(null);
          onLeave();
        }, 0);
      }}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-medium">
            {command.label}
            {custom && <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 align-middle text-[0.6875rem] font-medium text-muted-foreground">zmieniony</span>}
          </p>
          {command.note && <p className={`mt-0.5 ${NOTE}`}>{command.note}</p>}
          {notes.map((note) => (
            <p key={note} className={`mt-0.5 ${NOTE}`}>
              {note}
            </p>
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          {editing !== null ? (
            <>
              <button
                type="button"
                // biome-ignore lint/a11y/noAutofocus: pole nagrywania powstaje po kliknięciu i od razu słucha klawiatury
                autoFocus
                ref={recorder}
                data-key-recording
                aria-label={`Naciśnij skrót dla polecenia: ${command.label}`}
                className="inline-flex h-8 min-w-36 items-center justify-center rounded-lg border border-ring bg-background px-2.5 text-sm text-muted-foreground ring-3 ring-ring/50 outline-none pointer-coarse:h-10"
              >
                Naciśnij skrót…
              </button>
              {editing < chords.length && (
                <Button
                  variant="ghost"
                  size="sm"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    setChords(
                      command.id,
                      chords.filter((_, index) => index !== editing),
                    );
                    finish();
                  }}
                >
                  Zdejmij
                </Button>
              )}
              <Button variant="ghost" size="sm" onMouseDown={keepFocus} onClick={finish}>
                Anuluj
              </Button>
            </>
          ) : (
            <>
              {chords.length === 0 && (
                <button type="button" data-key-slot={0} className={cn(pill, "px-2 text-sm text-muted-foreground")} aria-label={`${command.label}: bez skrótu. Nadaj skrót`} onClick={() => onEdit(0)}>
                  Bez skrótu
                </button>
              )}
              {chords.map((chord, index) => (
                <button type="button" key={chord} data-key-slot={index} className={pill} aria-label={`${command.label}: ${chordLabel(chord)}. Zmień skrót`} onClick={() => onEdit(index)}>
                  <Keys chord={chord} />
                </button>
              ))}
              {chords.length > 0 && chords.length < MAX_CHORDS && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground pointer-coarse:size-10" aria-label={`Dodaj kolejny skrót: ${command.label}`} onClick={() => onEdit(chords.length)}>
                      <Plus />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Dodaj kolejny skrót</TooltipContent>
                </Tooltip>
              )}
              {custom && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground pointer-coarse:size-10"
                      aria-label={`Przywróć domyślny skrót: ${command.label}`}
                      onClick={() => {
                        const lost = resetChords(command.id);
                        if (lost.length > 0) sync().notify(`Skrót wrócił do polecenia „${command.label}”. Bez niego ${lost.length === 1 ? "zostało" : "zostały"}: ${lost.map((item) => `„${item.label}”`).join(", ")}.`);
                      }}
                    >
                      <RotateCcw />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Przywróć domyślny skrót</TooltipContent>
                </Tooltip>
              )}
            </>
          )}
        </div>
      </div>
      {/* Akapit stoi w wierszu także pusty: czytnik ekranu ogłasza zmianę w miejscu, które już zna. */}
      <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5", !answer && "hidden")} data-key-answer>
        {answer && <p className="min-w-0 flex-1 basis-56 text-[0.8125rem] leading-relaxed text-warn">{answer.text}</p>}
        {answer?.take && (
          <span className="flex shrink-0 items-center gap-1.5">
            <Button ref={takeButton} size="sm" onMouseDown={keepFocus} onClick={() => answer.take && editing !== null && assign(answer.take, editing)}>
              Przenieś tutaj
            </Button>
            <Button variant="ghost" size="sm" onMouseDown={keepFocus} 
              onClick={() => {
                // Najpierw fokus, potem pytanie znika: przycisk, który znika z fokusem, zabrałby ze sobą nagrywanie.
                recorder.current?.focus();
                setAnswer(null);
              }}
            >
              Wybierz inny
            </Button>
          </span>
        )}
      </div>
    </li>
  );
}

function FixedItem({ row }: { row: KeyRow }) {
  const keys = fixedOf(row);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-key-row={row.id} data-fixed>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium">{row.label}</p>
        {row.note && <p className={`mt-0.5 ${NOTE}`}>{row.note}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 px-1.5">
        {keys.map((chord, index) => (
          <span key={chord} className="inline-flex items-center gap-1.5">
            {index > 0 && <span className="text-xs text-muted-foreground">albo</span>}
            <Keys chord={chord} />
          </span>
        ))}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="ml-1 inline-flex text-ink-3" role="img" aria-label="Skrót stały">
              <Lock className="size-3.5" aria-hidden />
            </span>
          </TooltipTrigger>
          <TooltipContent>Skrót stały: należy do edytora, okna albo listy</TooltipContent>
        </Tooltip>
      </div>
    </li>
  );
}

export function KeysSection() {
  const table = useKeys();
  const touch = useMedia(TOUCH_ONLY);
  // Telefon nie udaje, że ma klawiaturę: lista czeka na autora, który ją podłączył.
  const [wanted, setWanted] = useState(false);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [editing, setEditing] = useState<{ id: string; slot: number } | null>(null);

  const q = fold(query.trim());
  const groups = useMemo(() => {
    const fits = (row: KeyRow, title: string) => {
      const keys = isCommand(row) ? table.of[row.id] : fixedOf(row);
      if (show === "custom" && !(isCommand(row) && table.custom.has(row.id))) return false;
      if (show === "empty" && !(isCommand(row) && keys.length === 0)) return false;
      if (!q) return true;
      // Skrót znajduje się po zapisie z klawiatury („ctrl+k”, „⌘K”) i po samych klawiszach („ctrl k”).
      const labels = keys.flatMap((chord) => [chordLabel(chord), chordKeys(chord).join(" ")]).join(" ");
      return fold(`${row.label} ${row.note ?? ""} ${title} ${labels}`).includes(q);
    };
    return KEY_GROUPS.map((group) => ({ ...group, rows: ROWS.filter((row) => row.group === group.id && fits(row, group.title)) })).filter((group) => group.rows.length > 0);
  }, [table, q, show]);

  if (touch && !wanted) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border bg-card px-4 py-4">
        <p className="text-sm leading-relaxed text-muted-foreground">Skróty działają z klawiaturą. Do telefonu albo tabletu można ją podłączyć; wtedy przydają się te same skróty co na komputerze i tak samo da się je zmienić.</p>
        <Button variant="outline" onClick={() => setWanted(true)}>
          Pokaż skróty
        </Button>
      </div>
    );
  }

  const changed = table.custom.size;
  const sample = applePlatform() ? "⌘T, ⌘W, ⌘N" : "Ctrl+T, Ctrl+W, Ctrl+N";
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Kliknij skrót i naciśnij nowy, żeby go zmienić. Skróty są ustawieniem tego urządzenia: komputer i tablet mogą mieć inne.
        </p>
        <p className={NOTE}>Niektóre skróty przeglądarka zabiera dla siebie, zanim dotrą do Skryby ({sample}). Gdy skrót nie działa, wybierz inny.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Polecenie albo skrót" aria-label="Szukaj skrótu" className="bg-background pr-8 pl-8" />
          {query && (
            <button type="button" className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Wyczyść szukanie" onClick={() => setQuery("")}>
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={show} onValueChange={(value) => value && setShow(value as Show)} aria-label="Które skróty pokazać">
          <ToggleGroupItem value="all" className="px-2.5">
            Wszystkie
          </ToggleGroupItem>
          <ToggleGroupItem value="custom" className="px-2.5">
            Zmienione{changed > 0 ? ` ${changed}` : ""}
          </ToggleGroupItem>
          <ToggleGroupItem value="empty" className="px-2.5">
            Bez skrótu
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          variant="outline"
          size="sm"
          disabled={changed === 0}
          onClick={() => {
            const saved = keyOverrides();
            setEditing(null);
            resetAllChords();
            sync().notify({ text: "Wszystkie skróty są znowu domyślne.", action: { label: "Cofnij", run: () => restoreOverrides(saved) } });
          }}
        >
          <RotateCcw data-icon="inline-start" /> Przywróć domyślne
        </Button>
      </div>

      {groups.length === 0 && (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">
          {q ? `Żaden skrót nie pasuje do „${query.trim()}”.` : show === "custom" ? "Żaden skrót nie jest zmieniony: wszystkie są domyślne." : "Każde polecenie ma skrót."}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.id} className="flex flex-col gap-3" aria-labelledby={`klawisze-${group.id}`}>
          <h3 id={`klawisze-${group.id}`} className="text-base font-semibold">
            {group.title}
          </h3>
          <ul className="divide-y rounded-xl border bg-card">
            {group.rows.map((row) =>
              isCommand(row) ? (
                <CommandItem key={row.id} command={row} table={table} editing={editing?.id === row.id ? editing.slot : null} onEdit={(slot) => setEditing(slot === null ? null : { id: row.id, slot })} onLeave={() => setEditing((now) => (now?.id === row.id ? null : now))} />
              ) : (
                <FixedItem key={row.id} row={row} />
              ),
            )}
          </ul>
        </section>
      ))}
    </>
  );
}

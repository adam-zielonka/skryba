import { Merge, Scissors, Split } from "lucide-react";
import { type FormEvent, type ReactNode, type RefObject, useMemo, useRef, useState } from "react";
import { MAX_TEXT, type ShelfView, type Work, countWords, entryOf, firstWords, fold, nextPartTitle, pieceTitle } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pluralForm } from "../lib/history.ts";
import { KIND_META, formatNumber, titleOf } from "../lib/meta.ts";
import { type MoveSession, cutWork, joinCandidates, joinWork, planCut, planJoin, planSplit, splitWork } from "../lib/moves.ts";
import { sync, useSync } from "../sync.ts";
import type { EditorHandle } from "./Editor.tsx";
import { ErrorNote, Modal } from "./ui.tsx";

/**
 * Menu i okna przenoszenia treści między tekstami: podział w miejscu kursora, wycięcie zaznaczenia
 * i dołączenie innego tekstu. Co się dzieje z treścią i w jakiej kolejności, jest w `lib/moves.ts`;
 * tutaj autor widzi, co wyjdzie, zanim to zatwierdzi, i nadaje nowemu tekstowi tytuł.
 */

export type MoveKind = "split" | "cut" | "join";

/** Dlaczego działania nie da się teraz zacząć; `null`, gdy można otworzyć okno. */
export function moveRefusal(kind: MoveKind, session: MoveSession, book: boolean): string | null {
  if (session.blocked) return session.blocked;
  const handle = session.editor.current;
  if (!handle) return "Edytor nie jest gotowy.";
  const range = handle.range();
  if (kind === "split") return planSplit(session.text(), range.from).refusal;
  if (kind === "cut") return planCut(session.text(), range.from, range.to, book).refusal;
  const library = sync().getState().library;
  const work = entryOf(library.works, session.workId);
  if (!work) return "Tego tekstu nie ma już w bibliotece.";
  if (joinCandidates(library, work, book ? "book" : "collection").length === 0) return work.shelf ? `W zbiorze „${work.shelf}” nie ma innego tekstu z treścią, który dałoby się dołączyć.` : "Nie ma innego tekstu, który dałoby się dołączyć.";
  return null;
}

/** Pozycje menu „Więcej działań” w tekście. */
export function MoveMenuItems({ editor, book, onPick }: { editor: RefObject<EditorHandle | null>; book: boolean; onPick(kind: MoveKind): void }) {
  // Menu powstaje od nowa przy każdym otwarciu: zaznaczenie liczy się z tej chwili.
  const [selected] = useState(() => (editor.current?.selected() ?? "").trim() !== "");
  return (
    <>
      <DropdownMenuItem onSelect={() => onPick("split")}>
        <Split /> Podziel tekst w tym miejscu
      </DropdownMenuItem>
      {/* Bez zaznaczenia nie ma czego wyciąć, więc pozycji nie ma wcale. */}
      {selected && (
        <DropdownMenuItem onSelect={() => onPick("cut")}>
          <Scissors /> {book ? "Wytnij do Odłożonych" : "Wytnij do nowego tekstu"}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => onPick("join")}>
        <Merge /> Dołącz tekst…
      </DropdownMenuItem>
    </>
  );
}

interface DialogProps {
  session: MoveSession;
  work: Work;
  shelf: ShelfView | undefined;
  onClose(): void;
}

export function MoveDialogs({ kind, ...props }: DialogProps & { kind: MoveKind }) {
  if (kind === "split") return <SplitDialog {...props} />;
  if (kind === "cut") return <CutDialog {...props} />;
  if (kind === "join") return <JoinDialog {...props} />;
  return null;
}

/** Czym stanie się dalszy ciąg tekstu: zależy od tego, gdzie tekst leży. */
function partPlace(work: Work, shelf: ShelfView | undefined): string {
  if (shelf?.kind === "book") {
    if (work.role === "note") return "Dalszy ciąg stanie się osobną notatką tej książki.";
    if (work.role === "cut") return "Dalszy ciąg stanie się osobnym tekstem w Odłożonych.";
    return "Dalszy ciąg stanie się nowym rozdziałem zaraz po tym.";
  }
  if (shelf?.kind === "journal" && work.date) return "Dalszy ciąg stanie się osobnym wpisem z tą samą datą.";
  return work.shelf ? `Dalszy ciąg stanie się osobnym tekstem w zbiorze „${work.shelf}”.` : "Dalszy ciąg stanie się osobnym tekstem.";
}

function partTitleLabel(work: Work, shelf: ShelfView | undefined): string {
  if (shelf?.kind === "book" && (work.role ?? "manuscript") === "manuscript") return "Tytuł nowego rozdziału";
  if (shelf?.kind === "journal" && work.date) return "Tytuł nowego wpisu";
  return "Tytuł nowego tekstu";
}

/** Jak zaczyna się treść: początek pierwszego wiersza, żeby autor poznał miejsce. */
function opening(text: string): string {
  return firstWords(text, 90);
}

/** Dwie liczby obok siebie: ile słów zostaje i ile odchodzi. */
function Counts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-muted px-3 py-2.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const words = (count: number) => `${formatNumber(count)} ${pluralForm(count, "słowo", "słowa", "słów")}`;

function SplitDialog({ session, work, shelf, onClose }: DialogProps) {
  // Okno liczy z tego, co jest w edytorze teraz: gdy inne urządzenie zmieni tekst pod otwartym oknem,
  // podgląd pokazuje już nowy podział, a nie ten z chwili otwarcia.
  const text = session.text();
  const at = session.editor.current?.range().from ?? text.length;
  const plan = useMemo(() => planSplit(text, at), [text, at]);
  const [title, setTitle] = useState(() => plan.heading?.title ?? nextPartTitle(work.title, shelf?.works.map((other) => other.title) ?? []));
  // Nagłówek, który staje się tytułem, wychodzi z treści: podgląd i licznik pokazują ją już bez niego.
  const becomesTitle = plan.heading !== null && plan.heading.title === title.trim() && plan.heading.rest.trim() !== "";
  const body = becomesTitle && plan.heading ? plan.heading.rest : plan.tail;
  const counts = useMemo(() => ({ head: countWords(plan.head), tail: countWords(body) }), [plan, body]);
  /** Zdarzenia wychodzą raz, także gdy przycisk dostanie dwa naciśnięcia, zanim okno zniknie. */
  const done = useRef(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (done.current || plan.refusal) return;
    done.current = true;
    splitWork(session, title);
    onClose();
  };

  return (
    <Modal title="Podziel tekst" description={`To, co jest przed kursorem, zostaje w tym tekście. ${partPlace(work, shelf)}`} onClose={onClose}>
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="split-title">{partTitleLabel(work, shelf)}</Label>
          <Input id="split-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={KIND_META[shelf?.kind ?? "collection"].newTextHint} maxLength={300} />
          {plan.heading && (
            <p className="text-xs leading-relaxed break-words text-muted-foreground">
              {becomesTitle
                ? `Nagłówek „${plan.heading.title}”, od którego zaczyna się dalszy ciąg, staje się tytułem i nie powtarza się w treści.`
                : `Nagłówek „${plan.heading.title}” zostaje w treści nowego tekstu.`}
            </p>
          )}
        </div>
        {plan.refusal ? (
          <ErrorNote>{plan.refusal}</ErrorNote>
        ) : (
          <>
            <Counts
              rows={[
                ["Zostaje tutaj", words(counts.head)],
                ["Nowy tekst", words(counts.tail)],
              ]}
            />
            <p className="text-sm leading-relaxed break-words text-muted-foreground">
              Nowy tekst zacznie się od słów: <span className="text-foreground">„{opening(body)}”</span>
            </p>
            {plan.head.length > MAX_TEXT && (
              <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn">
                To, co zostanie tutaj, nadal będzie za długie, żeby się zapisać ({formatNumber(plan.head.length)} znaków przy granicy {formatNumber(MAX_TEXT)}). Dalszy ciąg zapisze się od razu, a tę część podzielisz jeszcze raz.
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={plan.refusal !== null}>
            Podziel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CutDialog({ session, work, shelf, onClose }: DialogProps) {
  const book = shelf?.kind === "book";
  const text = session.text();
  const range = session.editor.current?.range() ?? { from: 0, to: 0 };
  const plan = useMemo(() => planCut(text, range.from, range.to, book), [text, range.from, range.to, book]);
  const [title, setTitle] = useState(() => pieceTitle(plan.piece));
  const becomesTitle = plan.heading !== null && plan.heading.title === title.trim() && plan.heading.rest.trim() !== "";
  const body = becomesTitle && plan.heading ? plan.heading.rest : plan.piece;
  const counts = useMemo(() => ({ rest: countWords(plan.rest), piece: countWords(body) }), [plan, body]);
  const done = useRef(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (done.current || plan.refusal) return;
    done.current = true;
    cutWork(session, title, book);
    onClose();
  };

  const where = book
    ? "stanie się osobnym tekstem w Odłożonych tej książki. Wrócisz do niego w zakładce „Odłożone”."
    : shelf?.kind === "journal" && work.date
      ? "stanie się osobnym wpisem z tą samą datą."
      : work.shelf
        ? `stanie się osobnym tekstem w zbiorze „${work.shelf}”.`
        : "stanie się osobnym tekstem.";
  return (
    <Modal title={book ? "Wytnij do Odłożonych" : "Wytnij do nowego tekstu"} description={`Zaznaczony fragment zniknie z tego tekstu i ${where}`} onClose={onClose}>
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cut-title">Tytuł fragmentu</Label>
          <Input id="cut-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Tytuł" maxLength={300} />
          {plan.heading && (
            <p className="text-xs leading-relaxed break-words text-muted-foreground">
              {becomesTitle ? `Nagłówek „${plan.heading.title}”, od którego zaczyna się fragment, staje się tytułem i nie powtarza się w treści.` : `Nagłówek „${plan.heading.title}” zostaje w treści fragmentu.`}
            </p>
          )}
        </div>
        {plan.refusal ? (
          <ErrorNote>{plan.refusal}</ErrorNote>
        ) : (
          <>
            <Counts
              rows={[
                ["Zostaje tutaj", words(counts.rest)],
                ["Fragment", words(counts.piece)],
              ]}
            />
            <p className="text-sm leading-relaxed break-words text-muted-foreground">
              Fragment zaczyna się od słów: <span className="text-foreground">„{opening(body)}”</span>
            </p>
            {plan.rest.length > MAX_TEXT && (
              <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn">
                To, co zostanie tutaj, nadal będzie za długie, żeby się zapisać ({formatNumber(plan.rest.length)} znaków przy granicy {formatNumber(MAX_TEXT)}). Fragment zapisze się od razu, a resztę trzeba jeszcze podzielić.
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={plan.refusal !== null}>
            Wytnij
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Tyle wierszy pokazuje lista naraz; resztę zawęża pole nad nią. */
const JOIN_ROWS = 40;
/** Od tylu tekstów lista dostaje pole do zawężania. */
const JOIN_FILTER_FROM = 8;

function JoinDialog({ session, work, shelf, onClose }: DialogProps) {
  const { library } = useSync();
  const kind = shelf?.kind ?? "collection";
  // W wierszu jest to, po czym autor poznaje tekst: tytuł (wpis bez tytułu przedstawia się datą) i pierwsze słowa.
  const groups = useMemo(
    () =>
      joinCandidates(library, work, kind).map((group) => ({
        label: group.label,
        rows: group.works.map((other) => {
          const title = titleOf(other);
          const lead = firstWords(other.text, 80);
          return { work: other, title, lead, key: fold(`${title} ${lead}`) };
        }),
      })),
    [library, work, kind],
  );
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [keepTitle, setKeepTitle] = useState(false);
  const done = useRef(false);

  const needle = fold(query.trim());
  let room = JOIN_ROWS;
  let matching = 0;
  const shown = groups
    .map((group) => {
      const rows = needle ? group.rows.filter((row) => row.key.includes(needle)) : group.rows;
      matching += rows.length;
      const visible = rows.slice(0, room);
      room -= visible.length;
      return { label: group.label, rows: visible };
    })
    .filter((group) => group.rows.length > 0);

  // Tekst wybrany w oknie może tymczasem trafić do kosza albo do innego zbioru na innym urządzeniu.
  const picked = groups.flatMap((group) => group.rows).find((row) => row.work.id === pickedId)?.work;
  const text = session.text();
  const plan = useMemo(() => (picked ? planJoin(text, picked, keepTitle) : null), [text, picked, keepTitle]);
  const counts = useMemo(() => (picked ? { here: countWords(text), other: countWords(picked.text) } : null), [text, picked]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (done.current || !picked || !plan || plan.refusal) return;
    done.current = true;
    joinWork(session, picked.id, keepTitle);
    onClose();
  };

  return (
    <Modal title="Dołącz tekst" description="Treść wybranego tekstu stanie na końcu tego, po pustym wierszu. Tamten tekst trafi do kosza razem ze swoją historią; przywrócisz go w Ustawieniach." onClose={onClose}>
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
        {total >= JOIN_FILTER_FROM && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="join-filter">Zawęź listę</Label>
            <Input id="join-filter" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tytuł albo pierwsze słowa" autoComplete="off" />
          </div>
        )}
        <div role="radiogroup" aria-label="Tekst do dołączenia" className="flex max-h-[42dvh] flex-col gap-3 overflow-y-auto rounded-lg border p-1.5">
          {shown.length === 0 && <p className="px-2 py-3 text-sm break-words text-muted-foreground">Nic na liście nie pasuje do „{query.trim()}”.</p>}
          {shown.map((group) => (
            <section key={group.label ?? "wszystkie"} className="flex min-w-0 flex-col gap-0.5">
              {group.label && <h3 className="label px-2 pt-1">{group.label}</h3>}
              {group.rows.map((row) => {
                const checked = row.work.id === pickedId;
                return (
                  // biome-ignore lint/a11y/useSemanticElements: wiersz wyboru z tytułem i początkiem treści zamiast systemowego radio
                  <button
                    key={row.work.id}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => {
                      setPickedId(row.work.id);
                      setKeepTitle(false);
                    }}
                    className={`flex min-h-11 w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${checked ? "bg-accent" : "hover:bg-accent/60"}`}
                  >
                    <span aria-hidden className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border ${checked ? "border-primary" : "border-input"}`}>
                      {checked && <span className="size-2 rounded-full bg-primary" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{row.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{row.lead}</span>
                    </span>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
        {matching > JOIN_ROWS && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Lista pokazuje {JOIN_ROWS} z {formatNumber(matching)} tekstów. Wpisz tytuł albo pierwsze słowa, żeby ją zawęzić.
          </p>
        )}
        {picked?.title.trim() && (
          // biome-ignore lint/a11y/noLabelWithoutControl: pole wyboru Radiksa jest przyciskiem wewnątrz etykiety
          <label className="flex cursor-pointer items-start gap-2.5 text-sm leading-relaxed">
            <Checkbox className="mt-1" checked={keepTitle} onCheckedChange={(next) => setKeepTitle(next === true)} />
            <span className="min-w-0 break-words">Zachowaj tytuł „{picked.title.trim()}” jako nagłówek nad dołączoną treścią</span>
          </label>
        )}
        {plan?.refusal ? (
          <ErrorNote>{plan.refusal}</ErrorNote>
        ) : (
          counts && (
            <Counts
              rows={[
                ["Ten tekst", words(counts.here)],
                ["Dołączany", words(counts.other)],
                ["Razem", words(counts.here + counts.other)],
              ]}
            />
          )
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={!picked || plan?.refusal != null}>
            Dołącz
          </Button>
        </div>
      </form>
    </Modal>
  );
}

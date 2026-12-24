import { ChevronRight, FileUp } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type ShelfKind, countWords, shelfViews } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { KindSelect } from "../components/shelf.tsx";
import { ErrorNote, Hint, Modal, Spinner, errorMessage } from "../components/ui.tsx";
import {
  type ImportBatch,
  type ImportEnd,
  type ImportPlan,
  type ImportProgress,
  type ImportRow,
  ImportRun,
  type ImportTarget,
  dateOf,
  emptyShelves,
  namesShelves,
  readFiles,
  shelfOf,
  targetKinds,
} from "../lib/files.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { saveOpenWork } from "../lib/actions.ts";
import { KIND_META, formatNumber, titleOf } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";

/** Tyle wierszy jednej grupy widać od razu; dłuższa lista rozwija się na życzenie. */
const SHOWN = 150;
/** Chwila dla przeglądarki na narysowanie „Czytam pliki…”, zanim zacznie się czytanie. */
const PAINT_MS = 40;

const AS_FILES = "@files";
const NEW_SHELF = "@new";
const shelfValue = (name: string) => `s:${name}`;

const SKIPPED: Record<string, string> = {
  empty: "plik bez treści",
  "too-long": "za długi na jeden tekst",
  "too-big": "archiwum za duże, żeby rozpakować je w przeglądarce; podziel je na mniejsze",
  unreadable: "nie umiem przeczytać tego pliku",
};

/** Plik pominięty, bo taka treść już jest: autor może mimo to wgrać go jako osobny tekst. */
const forceable = (row: ImportRow) => (row.state === "present" || row.state === "repeated") && row.parsed !== undefined && !row.problem;

function skipReason(row: ImportRow): string {
  if (row.state === "present") {
    if (row.match) return `już jest w bibliotece: „${titleOf({ title: row.match.title, date: null })}”${row.match.shelf ? ` (${row.match.shelf})` : ""}`;
    return row.parsed?.capture ? "taki zapisek już czeka w Zebranych" : "już jest w bibliotece";
  }
  if (row.state === "repeated") return `ta sama treść co w pliku ${row.twin ?? "powyżej"}`;
  return SKIPPED[row.state] ?? "pominięty";
}

/**
 * Czego z dokumentu Worda nie będzie w tekście. Autor ma to wiedzieć, zanim wgra plik: po wgraniu
 * nic już nie wskaże, że w oryginale były przypisy albo ilustracje.
 */
function lostNote(row: ImportRow): string | null {
  const lost = row.lost;
  if (!lost) return null;
  const gone = [lost.notes > 0 ? plural(lost.notes, "przypisu", "przypisów", "przypisów") : null, lost.images > 0 ? plural(lost.images, "obrazu", "obrazów", "obrazów") : null].filter(Boolean).join(" i ");
  const kept = [
    lost.tables > 0 ? `${lost.tables === 1 ? "tabela wejdzie" : "tabele wejdą"} jako zwykłe akapity` : null,
    // Pusty akapit bywa przerwą między scenami, ale i odstępem między strofami: o tym, czym był, wie tylko autor.
    lost.gaps > 0 ? `${plural(lost.gaps, "pusty akapit zostaje", "puste akapity zostają", "pustych akapitów zostaje")} odstępem (przerwę między scenami wstaw w jego miejscu sam)` : null,
  ]
    .filter(Boolean)
    .join("; ");
  if (!gone) return `Z Worda: ${kept}.`;
  return `Z Worda bez ${gone}${kept ? `; ${kept}` : ""}.`;
}

/** Czego nie dało się odczytać wprost z pliku tekstowego: kodowania sprzed UTF-8 albo zepsutych znaków. */
function decodeNote(row: ImportRow): string | null {
  const note = row.decoded;
  if (!note) return null;
  if (note.damaged) return `${plural(note.damaged, "znaku", "znaków", "znaków")} nie dało się odczytać: w tekście stoi w ${note.damaged === 1 ? "jego" : "ich"} miejscu „\uFFFD”.`;
  if (note.legacy) return `Plik w starszym kodowaniu (${note.legacy === "iso-8859-2" ? "ISO 8859-2" : "Windows 1250"}): po wgraniu sprawdź polskie litery.`;
  return null;
}

function Row({ row, checked, onToggle, detail, note }: { row: ImportRow; checked?: boolean; onToggle?(next: boolean): void; detail?: string; note: string }) {
  const title = row.parsed ? titleOf({ title: row.parsed.title, date: row.parsed.date }) : row.name;
  const caution = onToggle ? [lostNote(row), decodeNote(row)].filter(Boolean).join(" ") || null : null;
  // Na wąskim ekranie data i liczba słów stoją pod nazwą pliku; obok zabierałyby tytułowi całe miejsce.
  const body = (
    <span className="grid min-w-0 flex-1 grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-3">
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{title}</span>
        {/* Nazwa pliku i to, co o nim wiadomo (dokąd trafi, dlaczego jest pominięty), łamią się, zamiast się ucinać:
            na telefonie długa nazwa zabrałaby inaczej cały wiersz, a powód jest tym, po co autor tu patrzy. */}
        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</span>
      </span>
      {detail && <span className="truncate text-xs text-muted-foreground tabular-nums sm:row-span-2 sm:self-center">{detail}</span>}
      {caution && <span className="text-xs text-warn sm:col-start-1">{caution}</span>}
    </span>
  );
  if (!onToggle) return <li className="flex items-center gap-3 px-3 py-2">{body}</li>;
  return (
    <li>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: pole wyboru Radiksa jest przyciskiem wewnątrz etykiety */}
      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50">
        <Checkbox checked={checked} onCheckedChange={(next) => onToggle(next === true)} aria-label={title} />
        {body}
      </label>
    </li>
  );
}

/** Lista plików jednej grupy; długa pokazuje początek i rozwija się na życzenie. */
function Rows({ count, children }: { count: number; children(limit: number): ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="divide-y">{children(all ? count : SHOWN)}</ul>
      {!all && count > SHOWN && (
        <div className="border-t px-3 py-2">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            Pokaż wszystkie ({count})
          </Button>
        </div>
      )}
    </>
  );
}

function GroupHeader({ id, title, count, picked, onAll }: { id: string; title: string; count: number; picked: number; onAll(next: boolean): void }) {
  return (
    <header className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2">
      <Checkbox id={id} checked={picked === count ? true : picked === 0 ? false : "indeterminate"} onCheckedChange={(next) => onAll(next === true)} />
      <Label htmlFor={id} className="flex-1 cursor-pointer">
        {title}
      </Label>
      <span className="text-xs text-muted-foreground tabular-nums">
        {picked} z {count}
      </span>
    </header>
  );
}

function Review({ batch, shelf, onStart, onAgain, onClose }: { batch: ImportBatch; shelf?: string; onStart(rows: ImportRow[], plan: ImportPlan): void; onAgain(): void; onClose(): void }) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library).filter((s) => s.name !== ""), [library]);
  // Pliki zostały ocenione przy czytaniu i ocena nie liczy się od nowa przy każdej zmianie biblioteki:
  // lista ma stać w miejscu, gdy autor ją czyta. Co przybyło tymczasem, sprawdza samo wgrywanie.
  const rows = batch.rows;
  const words = useMemo(() => rows.map((row) => (row.parsed && !row.problem ? countWords(row.parsed.text) : 0)), [rows]);
  const fresh = useMemo(() => rows.flatMap((row, index) => (row.state === "new" ? [index] : [])), [rows]);
  const changed = useMemo(() => rows.flatMap((row, index) => (row.state === "revision" ? [index] : [])), [rows]);
  const skipped = useMemo(() => rows.flatMap((row, index) => (row.state !== "new" && row.state !== "revision" ? [index] : [])), [rows]);
  // Plik pominięty, bo taka treść już jest, autor może zaznaczyć mimo to: on też potrzebuje zbioru, do którego wejdzie.
  const enterable = fresh.length + changed.length + skipped.filter((index) => forceable(rows[index] as ImportRow)).length;
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(fresh));
  const canFollowFiles = useMemo(() => namesShelves(batch.rows), [batch]);
  const [where, setWhere] = useState(() => (shelf !== undefined ? shelfValue(shelf) : canFollowFiles ? AS_FILES : shelves.length === 0 ? NEW_SHELF : ""));
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ShelfKind>("collection");
  const [fileDates, setFileDates] = useState(true);

  const newName = name.trim();
  const taken = where === NEW_SHELF && shelves.some((s) => s.name === newName);
  const target = useMemo((): ImportTarget | null => {
    if (where === AS_FILES) return { mode: "files" };
    if (where === NEW_SHELF) return newName && !taken ? { mode: "shelf", shelf: newName, kind } : null;
    return where.startsWith("s:") ? { mode: "shelf", shelf: where.slice(2) } : null;
  }, [where, newName, taken, kind]);
  const plan = useMemo((): ImportPlan | null => (target ? { target, manifest: batch.manifest, fileDates, seen: batch.seen, matched: batch.matched } : null), [target, batch, fileDates]);
  const kinds = useMemo(() => (plan ? targetKinds(library, plan, rows) : new Map<string, ShelfKind>()), [library, plan, rows]);
  const extraShelves = useMemo(() => (plan ? emptyShelves(library, plan) : []), [library, plan]);
  // Pliki z kopii Skryby wybrane bez jej spisu: o rodzaju zbiorów i kolejności rozdziałów nie ma kto powiedzieć.
  const orphaned = !batch.manifest && !batch.badManifest && rows.some((row) => row.parsed?.id !== undefined && row.parsed.created !== undefined);

  const toggle = (index: number, next: boolean) =>
    setPicked((before) => {
      const after = new Set(before);
      if (next) after.add(index);
      else after.delete(index);
      return after;
    });
  const toggleAll = (indexes: number[], next: boolean) =>
    setPicked((before) => {
      const after = new Set(before);
      for (const index of indexes) {
        if (next) after.add(index);
        else after.delete(index);
      }
      return after;
    });
  const pickedOf = (indexes: number[]) => indexes.reduce((sum, index) => sum + (picked.has(index) ? 1 : 0), 0);

  /** Zbiór i data, z którymi plik wejdzie przy bieżącym wyborze: autor widzi je, zanim cokolwiek się stanie. */
  const facts = (index: number): { note: string; detail: string } => {
    const row = rows[index] as ImportRow;
    const to = plan ? shelfOf(row, plan.target, plan.manifest) : undefined;
    const kindOfTarget = to ? kinds.get(to) : undefined;
    const date = plan && row.state !== "revision" && to !== null ? dateOf(row, kindOfTarget, plan.fileDates) : (row.parsed?.date ?? null);
    const fromFile = date !== null && row.parsed?.date == null;
    const place = plan?.target.mode === "files" ? (to === null ? "zapisek → Zebrane" : `→ ${to}`) : null;
    const note = [row.name, place].filter(Boolean).join(" · ");
    const count = words[index] ?? 0;
    const detail = [date ? `${date}${fromFile ? " (data pliku)" : ""}` : null, `${formatNumber(count)} ${pluralForm(count, "słowo", "słowa", "słów")}`].filter(Boolean).join(" · ");
    return { note, detail };
  };

  // Przełącznik daty pliku ma sens tylko wtedy, gdy któryś zaznaczony plik bez daty trafia do dziennika.
  // Liczą się też pliki zaznaczone mimo pominięcia: wchodzą jak nowe. Nowa wersja tekstu daty nie dostaje.
  const undated = plan
    ? rows.filter((row, index) => {
        if (!picked.has(index) || row.state === "revision" || row.parsed?.date || !row.modified) return false;
        const to = shelfOf(row, plan.target, plan.manifest);
        return to !== null && kinds.get(to) === "journal";
      }).length
    : 0;

  const chosen = rows.filter((_, index) => picked.has(index));
  const readCount = rows.length;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground" data-testid="import-summary">
        {plural(readCount + batch.known, "plik", "pliki", "plików")}: {fresh.length} do wgrania{changed.length > 0 ? `, ${changed.length} ze zmienioną treścią` : ""}
        {skipped.length + batch.known > 0 ? `, ${skipped.length + batch.known} ${pluralForm(skipped.length + batch.known, "pominięty", "pominięte", "pominiętych")}` : ""}.
        {batch.overflow > 0 &&
          ` To za dużo na jeden raz: poza listą ${pluralForm(batch.overflow, "został", "zostały", "zostało")} ${plural(batch.overflow, "plik", "pliki", "plików")}. Po wgraniu wybierz te same pliki jeszcze raz — to, co już weszło, zostanie pominięte, a lista pokaże następne.`}
      </p>
      {batch.badManifest && <Hint>Spisu zbiorów (skryba.json) nie udało się przeczytać. Teksty wejdą do zbiorów zapisanych w plikach, ale bez ich rodzaju, ustawień i kolejności rozdziałów.</Hint>}
      {orphaned && where === AS_FILES && <Hint>Te pliki pochodzą z kopii Skryby, ale nie ma wśród nich jej spisu (skryba.json). Dodaj go do wybranych plików, żeby wróciły też rodzaje zbiorów, ich ustawienia i kolejność rozdziałów.</Hint>}

      {enterable > 0 && (
        <div className="flex flex-col gap-3 rounded-lg bg-muted p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Label htmlFor="import-where" className="shrink-0">
              Dokąd
            </Label>
            <Select value={where} onValueChange={setWhere}>
              <SelectTrigger id="import-where" className="min-w-52 flex-1 bg-background" aria-label="Dokąd wgrać pliki">
                <SelectValue placeholder="Wybierz zbiór" />
              </SelectTrigger>
              <SelectContent>
                {canFollowFiles && <SelectItem value={AS_FILES}>Tak jak w plikach</SelectItem>}
                {shelves.map((s) => (
                  <SelectItem key={s.name} value={shelfValue(s.name)}>
                    {s.name} · {KIND_META[s.kind].label.toLowerCase()}
                  </SelectItem>
                ))}
                <SelectItem value={NEW_SHELF}>Nowy zbiór…</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {where === AS_FILES && (
            <Hint>
              Każdy plik trafi do zbioru zapisanego w nim albo nazwanego jak jego katalog, a zapiski wrócą do Zebranych. Zbiory, których jeszcze nie masz, powstaną same.
              {extraShelves.length > 0 && ` Razem z nimi ${extraShelves.length === 1 ? "wróci pusty zbiór" : "wrócą puste zbiory"} ze spisu: ${extraShelves.slice(0, 5).join(", ")}${extraShelves.length > 5 ? "…" : ""}.`}
            </Hint>
          )}
          {where === NEW_SHELF && (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap gap-2">
                <Input className="min-w-40 flex-1 bg-background" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nazwa nowego zbioru" aria-label="Nazwa nowego zbioru" maxLength={120} />
                <KindSelect value={kind} onChange={setKind} className="w-36 bg-background" />
              </div>
              {taken && <p className="text-xs text-destructive">Zbiór o tej nazwie już istnieje — wybierz go z listy.</p>}
            </div>
          )}
          {undated > 0 && (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor="import-file-dates">Wpisom bez daty nadaj datę pliku</Label>
                <p className="text-xs leading-relaxed text-muted-foreground">Dotyczy {plural(undated, "pliku", "plików", "plików")}: wpis dostanie dzień, w którym plik był ostatnio zmieniany.</p>
              </div>
              <Switch id="import-file-dates" checked={fileDates} onCheckedChange={setFileDates} />
            </div>
          )}
        </div>
      )}

      {fresh.length > 0 && (
        <section className="overflow-hidden rounded-lg border" aria-label="Nowe teksty">
          <GroupHeader id="import-new" title="Nowe teksty" count={fresh.length} picked={pickedOf(fresh)} onAll={(next) => toggleAll(fresh, next)} />
          <Rows count={fresh.length}>
            {(limit) =>
              fresh.slice(0, limit).map((index) => {
                const row = rows[index] as ImportRow;
                return <Row key={index} row={row} checked={picked.has(index)} onToggle={(next) => toggle(index, next)} {...facts(index)} />;
              })
            }
          </Rows>
        </section>
      )}

      {changed.length > 0 && (
        <section className="overflow-hidden rounded-lg border" aria-label="Pliki ze zmienioną treścią">
          <GroupHeader id="import-changed" title="Inna treść niż w bibliotece" count={changed.length} picked={pickedOf(changed)} onAll={(next) => toggleAll(changed, next)} />
          <p className="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Te pliki pochodzą ze Skryby i różnią się od tekstów, które masz w bibliotece. Zaznaczony plik stanie się nową wersją swojego tekstu; dotychczasowa zostaje w historii.
          </p>
          <Rows count={changed.length}>
            {(limit) =>
              changed.slice(0, limit).map((index) => {
                const row = rows[index] as ImportRow;
                const { detail } = facts(index);
                const known = row.match ? `nowa wersja tekstu „${titleOf({ title: row.match.title, date: null })}”${row.match.shelf ? ` (${row.match.shelf})` : ""}` : "nowa wersja";
                return <Row key={index} row={row} checked={picked.has(index)} onToggle={(next) => toggle(index, next)} detail={detail} note={`${row.name} · ${known}`} />;
              })
            }
          </Rows>
        </section>
      )}

      {skipped.length > 0 && (
        <Collapsible className="overflow-hidden rounded-lg border" defaultOpen={fresh.length + changed.length === 0}>
          <CollapsibleTrigger className="group flex w-full items-center gap-2 bg-muted/50 px-3 py-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden />
            <span className="flex-1">Pominięte</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{skipped.length}</span>
          </CollapsibleTrigger>
          <CollapsibleContent className="border-t">
            {skipped.some((index) => forceable(rows[index] as ImportRow)) && (
              <p className="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">Plik, którego treść już jest w bibliotece, możesz zaznaczyć: wejdzie wtedy mimo to, jako osobny tekst.</p>
            )}
            <Rows count={skipped.length}>
              {(limit) =>
                skipped.slice(0, limit).map((index) => {
                  const row = rows[index] as ImportRow;
                  const note = `${row.name} · ${skipReason(row)}`;
                  if (!forceable(row)) return <Row key={index} row={row} note={note} />;
                  return <Row key={index} row={row} checked={picked.has(index)} onToggle={(next) => toggle(index, next)} detail={facts(index).detail} note={note} />;
                })
              }
            </Rows>
            {batch.known > 0 && (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                …i jeszcze {plural(batch.known, "plik", "pliki", "plików")}, {pluralForm(batch.known, "którego", "których", "których")} treść już jest w bibliotece.
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}

      {readCount + batch.known === 0 && <Hint>W wybranych plikach nie znalazłem żadnego tekstu.</Hint>}

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={onAgain}>
          Wybierz inne pliki
        </Button>
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onClose}>
          Anuluj
        </Button>
        <Button type="button" className="max-sm:w-full" disabled={!plan || chosen.length === 0} onClick={() => plan && onStart(chosen, plan)}>
          <FileUp data-icon="inline-start" /> {chosen.length > 0 ? `Wgraj ${plural(chosen.length, "plik", "pliki", "plików")}` : "Wgraj"}
        </Button>
      </div>
    </div>
  );
}

function Summary({ run, end, onResume, onClose }: { run: ImportRun; end: ImportEnd; onResume(): void; onClose(): void }) {
  const parts = [
    run.created > 0 ? plural(run.created, "nowy tekst", "nowe teksty", "nowych tekstów") : null,
    run.revised > 0 ? plural(run.revised, "nowa wersja", "nowe wersje", "nowych wersji") : null,
    run.captured > 0 ? `${plural(run.captured, "zapisek", "zapiski", "zapisków")} w Zebranych` : null,
  ].filter(Boolean);
  const left = run.total - run.done;
  const remaining = `${pluralForm(left, "został", "zostały", "zostało")} ${plural(left, "plik", "pliki", "plików")}`;
  const only = run.shelves.size === 1 ? [...run.shelves][0] : undefined;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm" role="status" data-testid="import-result">
        {parts.length > 0 ? `Wgrano: ${parts.join(", ")}.` : "Nic nie zostało wgrane."}
        {run.skipped > 0 && ` ${run.skipped} ${pluralForm(run.skipped, "plik okazał się już niepotrzebny", "pliki okazały się już niepotrzebne", "plików okazało się już niepotrzebnych")}: taka treść jest w bibliotece.`}
        {/* Wgrane teksty mają nowe identyfikatory: autor ma wiedzieć, że odnośniki między nimi dalej działają. */}
        {run.relinked.size > 0 && ` Odnośniki między tekstami prowadzą do tekstów tej biblioteki (przepisane w ${run.relinked.size} ${pluralForm(run.relinked.size, "tekście", "tekstach", "tekstach")}).`}
      </p>
      {end === "stalled" && (
        <Hint>
          Serwer nie odbiera teraz zmian, więc wgrywanie stanęło; {remaining}. To, co już weszło, czeka bezpiecznie na tym urządzeniu. Zostaw to okno otwarte i wznów, gdy wróci połączenie.
        </Hint>
      )}
      {end === "stopped" && <Hint>Wgrywanie przerwane; {remaining}. To, co już weszło, zostaje w bibliotece.</Hint>}
      {run.failed.length > 0 && (
        <ErrorNote>
          Nie wszystko się udało:
          <ul className="mt-1 list-disc pl-5">
            {run.failed.slice(0, 20).map((failure, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lista tylko do odczytu
              <li key={index}>
                {failure.name} — {failure.reason}
              </li>
            ))}
            {run.failed.length > 20 && <li>…i {run.failed.length - 20} kolejnych.</li>}
          </ul>
        </ErrorNote>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        {end !== "done" && (
          <Button type="button" variant="outline" onClick={onResume}>
            Wznów
          </Button>
        )}
        {only && end === "done" && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onClose();
              go({ name: "shelf", shelf: only });
            }}
          >
            Otwórz zbiór
          </Button>
        )}
        <Button type="button" onClick={onClose}>
          Zamknij
        </Button>
      </div>
    </div>
  );
}

type Stage =
  | { name: "pick"; error?: string }
  | { name: "reading" }
  | { name: "review"; batch: ImportBatch }
  | { name: "running"; run: ImportRun; progress: ImportProgress }
  | { name: "done"; run: ImportRun; end: ImportEnd };

/**
 * Wgrywanie plików autora do biblioteki. Najpierw lista tego, co przeczytano, z podziałem na nowe teksty,
 * pliki o innej treści niż tekst już obecny i to, czego wgrywać nie trzeba; dopiero potem cokolwiek się zmienia.
 * `shelf` — zbiór, z którego okno otwarto: tam trafią pliki, o ile autor nie wybierze inaczej.
 */
export function ImportDialog({ shelf, onClose }: { shelf?: string; onClose(): void }) {
  const [stage, setStage] = useState<Stage>({ name: "pick" });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const active = useRef<ImportRun | null>(null);

  // Okno, które zniknęło w trakcie wgrywania (aplikacja się zamyka), nie zostawia przebiegu bez nadzoru:
  // staje on na najbliższym pliku, a autor dowiaduje się, ile weszło.
  useEffect(
    () => () => {
      const run = active.current;
      if (!run) return;
      stop.current = true;
      sync().notify({ text: `Wgrywanie przerwane po ${run.done} z ${plural(run.total, "pliku", "plików", "plików")}. Wybierz te same pliki jeszcze raz: to, co już weszło, zostanie pominięte.`, sticky: true });
    },
    [],
  );

  const take = (files: File[]) => {
    if (files.length === 0) return;
    setStage({ name: "reading" });
    // Lista ma się porównać z tym, co autor ma na ekranie, także z akapitem, którego edytor jeszcze nie zapisał.
    saveOpenWork();
    // Rozpakowanie archiwum zajmuje przeglądarkę bez przerw: najpierw niech pokaże, że czyta.
    setTimeout(() => {
      readFiles(files).then(
        (batch) => setStage({ name: "review", batch }),
        (error: unknown) => setStage({ name: "pick", error: errorMessage(error) }),
      );
    }, PAINT_MS);
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    take([...event.dataTransfer.files]);
  };

  const start = (run: ImportRun) => {
    stop.current = false;
    active.current = run;
    setStage({ name: "running", run, progress: { done: run.done, total: run.total, waiting: false } });
    const finish = (end: ImportEnd) => {
      active.current = null;
      setStage({ name: "done", run, end });
    };
    run.go({ progress: (progress) => setStage({ name: "running", run, progress }), stopped: () => stop.current }).then(finish, () => finish("stopped"));
  };

  const running = stage.name === "running";

  return (
    <Modal
      title="Wgraj pliki"
      description="Teksty z plików Markdown, zwykłych plików tekstowych i dokumentów Worda albo całe archiwum zip — także to pobrane ze Skryby."
      wide={stage.name !== "pick" && stage.name !== "reading"}
      // W trakcie wgrywania okno zamyka tylko „Przerwij”: przypadkowe naciśnięcie obok nie może zostawić połowy plików.
      onClose={running ? () => {} : onClose}
    >
      {stage.name === "pick" && (
        <div className="flex flex-col gap-3">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: miejsce na upuszczenie plików; to samo robi przycisk */}
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={drop}
            className={cn("flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center transition-colors", over && "border-primary bg-primary-soft/50")}
          >
            <FileUp className="size-7 text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">Przeciągnij pliki tutaj albo wybierz je z urządzenia.</p>
            <Button type="button" onClick={() => input.current?.click()}>
              Wybierz pliki
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-label="Pliki do wgrania"
              data-testid="import-files"
              onChange={(event) => {
                take([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
          <Hint>Pliki .md, .txt i .docx oraz archiwa .zip. Każdy plik staje się jednym tekstem. Zanim cokolwiek trafi do biblioteki, zobaczysz listę i wybierzesz, co ma wejść.</Hint>
          {stage.error && <ErrorNote>{stage.error}</ErrorNote>}
        </div>
      )}

      {stage.name === "reading" && (
        <div className="py-8 text-center">
          <Spinner label="Czytam pliki…" />
        </div>
      )}

      {stage.name === "review" && <Review batch={stage.batch} shelf={shelf} onStart={(rows, plan) => start(new ImportRun(rows, plan))} onAgain={() => setStage({ name: "pick" })} onClose={onClose} />}

      {stage.name === "running" && (
        <div className="flex flex-col gap-4 py-2">
          <Progress value={stage.progress.total > 0 ? (stage.progress.done / stage.progress.total) * 100 : 0} aria-label="Postęp wgrywania" />
          <p className="text-sm text-muted-foreground" role="status">
            {stage.progress.waiting ? "Czekam, aż serwer odbierze zmiany… " : "Wgrywam… "}
            {stage.progress.done} z {stage.progress.total}
          </p>
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                stop.current = true;
              }}
            >
              Przerwij
            </Button>
          </div>
        </div>
      )}

      {stage.name === "done" && <Summary run={stage.run} end={stage.end} onResume={() => start(stage.run)} onClose={onClose} />}
    </Modal>
  );
}

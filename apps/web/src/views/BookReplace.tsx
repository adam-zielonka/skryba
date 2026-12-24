import { ArrowLeft, ArrowRight, ReplaceAll, Search, Undo2 } from "lucide-react";
import { type Dispatch, type FormEvent, type SetStateAction, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Library, MAX_REPLACE_QUERY, MAX_TEXT, type ShelfView, manuscript } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { useNarrow } from "@/hooks/use-media";
import { Crumb, Overlay, OverlayHeader } from "../components/Overlay.tsx";
import { Chip, Hint, Spinner } from "../components/ui.tsx";
import { useHold } from "../lib/busy.ts";
import { formatTime, plural, pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";
import {
  type BookPreview,
  type BookSearch,
  type BookSource,
  type FormRow,
  type PlaceView,
  type ReplaceDraft,
  type ReplaceRecord,
  type RowChoice,
  SYNOPSIS_LIMIT,
  type Skipped,
  type SourcePreview,
  TITLE_LIMIT,
  type Trouble,
  changesLine,
  dismissReplaceNotice,
  formRows,
  jobOf,
  keepReplaceDraft,
  labelOf,
  previewBook,
  replaceDraft,
  rulesOf,
  runReplace,
  searchBook,
  sourceName,
  troubleOf,
  undoLine,
  undoReplace,
  useLastReplace,
} from "../lib/replace.ts";
import { useSync } from "../sync.ts";

const placesOf = (count: number) => `${formatNumber(count)} ${pluralForm(count, "miejsce", "miejsca", "miejsc")}`;
const inTexts = (count: number) => `${formatNumber(count)} ${pluralForm(count, "tekście", "tekstach", "tekstach")}`;
const titled = (title: string) => title || "Bez tytułu";
/** Wyliczenie w zdaniu: „a”, „a i b”, „a, b i c”. */
const listed = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} i ${items[items.length - 1]}` : (items[0] ?? ""));

/** Tyle miejsc jednego tekstu widać od razu; resztę pokazuje przycisk pod listą. */
const SHOWN = 30;

type Phase = "ask" | "places" | "working" | "done";

/**
 * „Znajdź i zamień w książce”: autor wpisuje słowo, dostaje listę jego form z liczbą miejsc, każdej daje
 * zamiennik, ogląda wszystkie miejsca w ich zdaniach i dopiero wtedy zamienia. Okno należy do widoku książki.
 */
export function ReplaceWindow({ shelf, library, onClose }: { shelf: ShelfView; library: Library; onClose(): void }) {
  // Otwarte okno to coś w toku: aplikacja nie przeładowuje się pod nim po pobraniu nowej wersji.
  useHold(true);
  // Okno zamyka też Esc i kliknięcie obok niego, więc otwarte ponownie wraca tam, gdzie autor skończył (`ReplaceDraft`).
  const [draft] = useState(() => replaceDraft(shelf.name));
  const [phase, setPhase] = useState<Phase>(draft?.places ? "places" : "ask");
  const [find, setFind] = useState(draft?.find ?? "");
  const [replacement, setReplacement] = useState(draft?.replacement ?? "");
  const [caseSensitive, setCaseSensitive] = useState(draft?.caseSensitive ?? false);
  const [notes, setNotes] = useState(draft?.scope.notes ?? false);
  const [cut, setCut] = useState(draft?.scope.cut ?? false);
  const [search, setSearch] = useState<BookSearch | null>(draft?.search ?? null);
  const [choices, setChoices] = useState<ReadonlyMap<string, RowChoice>>(draft?.choices ?? new Map());
  const [preview, setPreview] = useState<BookPreview | null>(draft?.preview ?? null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(draft?.picked ?? new Set());
  // Miejsca, które autor miał już przed sobą w podglądzie tego szukania.
  const [seen, setSeen] = useState<ReadonlySet<string>>(draft?.seen ?? new Set());
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [record, setRecord] = useState<ReplaceRecord | null>(null);
  const last = useLastReplace(shelf.name);
  const { notice } = useSync();
  const book = useMemo(() => manuscript(library, shelf.name), [library, shelf.name]);
  const rows = useMemo(() => (search ? formRows(search, replacement, choices) : []), [search, replacement, choices]);
  // Formy, miejsca i wynik dzielą jedno przewijane miejsce: każdy krok zaczyna się od góry.
  const body = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewinięcie wraca na górę przy każdej zmianie kroku
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [phase]);

  // Nad formularzem stoi ostatnia zamiana z własnym „Cofnij zamianę”, więc jej komunikat u dołu ekranu ustępuje:
  // na telefonie zasłania przycisk „Szukaj”, a krótkiej strony nie da się spod niego wysunąć.
  const remembered = last !== null && last.state !== "undone" && last.changes.length > 0 ? last : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: komunikat wraca na ekran, gdy nowszy zniknie, więc sprawdzenie idzie przy każdej jego zmianie
  useEffect(() => {
    if (phase === "ask" && remembered) dismissReplaceNotice(remembered);
  }, [phase, remembered, notice]);

  // Dopóki autor wybiera, okno zapisuje, na czym stoi. Wynik zamiany tego nie rusza: „Szczegóły” ostatniej
  // zamiany obejrzane w połowie wpisywania następnej niczego nie gubią.
  useEffect(() => {
    if (phase !== "ask" && phase !== "places") return;
    keepReplaceDraft(shelf.name, { find, replacement, caseSensitive, scope: { notes, cut }, choices, search, preview, picked, seen, places: phase === "places" && search !== null && preview !== null });
  }, [shelf.name, phase, find, replacement, caseSensitive, notes, cut, choices, search, preview, picked, seen]);

  /** Nowy wynik szukania albo jego brak: miejsca i ich zaznaczenie należały do poprzedniego. */
  const found = (next: BookSearch | null) => {
    setSearch(next);
    setPreview(null);
    setPicked(new Set());
    setSeen(new Set());
  };

  /**
   * Zmiana tego, czego i gdzie szukać, unieważnia listę form: autor ma ją zobaczyć od nowa. Inne słowo albo
   * inne liczenie zapisów to inne wiersze, więc to, co autor w nich ustawił, przepada (`forget`); zmiana
   * zakresu zostawia jego zamienniki.
   */
  const asking = <T,>(set: (value: T) => void, forget = false) => {
    return (value: T) => {
      set(value);
      found(null);
      if (forget) setChoices(new Map());
    };
  };

  // Ponowne „Szukaj” przy tym samym słowie czyta teksty od nowa (tak obejmuje się zamianą tekst, który się
  // tymczasem zmienił) i zostawia zamienniki wpisane w wierszach form.
  const run = (event: FormEvent) => {
    event.preventDefault();
    if (!find.trim()) return;
    found(searchBook(shelf.name, find, { caseSensitive, scope: { notes, cut } }));
  };

  const choose = (key: string, patch: RowChoice) => setChoices((before) => new Map(before).set(key, { ...before.get(key), ...patch }));

  /**
   * Podgląd miejsc. Nowe miejsce w treści jest zaznaczone od razu, a tytuły i streszczenia czekają, aż autor
   * sam je zaznaczy. Miejsce, które autor miał już przed sobą w tym szukaniu, zostaje tak, jak je zostawił:
   * powrót do form po poprawkę zamiennika nie zaznacza z powrotem tego, co odznaczył.
   */
  const showPlaces = () => {
    if (!search) return;
    const next = previewBook(search, rulesOf(rows));
    const marked = new Set(picked);
    const known = new Set(seen);
    for (const entry of next.texts) {
      for (const place of entry.places) {
        if (!known.has(place.id)) marked.add(place.id);
        known.add(place.id);
      }
    }
    for (const entry of next.meta) for (const place of entry.places) known.add(place.id);
    setPreview(next);
    setPicked(marked);
    setSeen(known);
    setPhase("places");
  };

  /** Pusty formularz z tymi samymi przełącznikami: stan po zamianie i po „Nowa zamiana”. */
  const cleared = (): ReplaceDraft => ({ find: "", replacement: "", caseSensitive, scope: { notes, cut }, choices: new Map(), search: null, preview: null, picked: new Set(), seen: new Set(), places: false });

  const apply = async () => {
    if (!search || !preview || phase !== "places") return;
    setProgress({ done: 0, total: 0 });
    setPhase("working");
    // Wybór autora idzie do zamiany: okno zamknięte w jej trakcie albo po niej otwiera się z pustym formularzem.
    keepReplaceDraft(shelf.name, cleared());
    const done = await runReplace(jobOf(search, preview, picked, labelOf(search, rows)), (count, total) => setProgress({ done: count, total }));
    setRecord(done);
    setPhase(done ? "done" : "places");
  };

  const again = () => {
    found(null);
    setRecord(null);
    setChoices(new Map());
    setFind("");
    setReplacement("");
    setPhase("ask");
  };

  const shownRecord = phase === "done" ? record : null;
  const bar = phase === "places" && search !== null && preview !== null && preview.texts.length + preview.meta.length > 0;
  return (
    <Overlay title="Znajdź i zamień w książce" onClose={onClose}>
      <OverlayHeader>
        {phase === "places" ? (
          <>
            <Button variant="ghost" size="sm" className="-ml-1.5 shrink-0" onClick={() => setPhase("ask")}>
              <ArrowLeft data-icon="inline-start" /> Formy
            </Button>
            <Crumb />
            <span className="px-1.5 font-medium">Miejsca</span>
          </>
        ) : (
          <>
            <span className="max-w-[45%] shrink-0 truncate text-muted-foreground">{shelf.name}</span>
            <Crumb />
            <span className="truncate px-1.5 font-medium">Znajdź i zamień</span>
          </>
        )}
      </OverlayHeader>
      {/* Bez belki u dołu to przewijane miejsce samo odsuwa treść od paska u dołu iPhone'a. */}
      <div ref={body} className={`min-h-0 flex-1 overflow-y-auto ${bar ? "" : "safe-bottom"}`}>
        {/* Wynik stoi razem z komunikatem „Cofnij” u dołu ekranu: zapas pod spodem pozwala wysunąć spod niego koniec listy. */}
        <div className={`mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 md:px-8 ${phase === "done" ? "pt-5 pb-56 md:pt-7 md:pb-32" : "py-5 md:py-7"}`}>
          {phase === "ask" && (
            <>
              <div className="flex flex-col gap-2">
                <h2 className="font-serif text-xl font-semibold">Znajdź i zamień w książce</h2>
                <Hint>
                  Zamienia słowo we wszystkich rozdziałach naraz, razem z jego odmianą: po wyszukaniu każda forma dostaje własny zamiennik. Zanim cokolwiek się zmieni, zobaczysz każde miejsce w jego zdaniu i odznaczysz te, które mają zostać.
                </Hint>
              </div>

              {remembered && (
                <LastReplace
                  record={remembered}
                  onDetails={() => {
                    setRecord(remembered);
                    setPhase("done");
                  }}
                />
              )}

              <form onSubmit={run} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="replace-find">Znajdź</Label>
                    <Input id="replace-find" value={find} onChange={(event) => asking(setFind, true)(event.target.value)} placeholder="słowo albo fraza, np. Marta" maxLength={MAX_REPLACE_QUERY} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="replace-with">Zamień na</Label>
                    <Input id="replace-with" value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="np. Maria" maxLength={MAX_REPLACE_QUERY} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
                  </div>
                </div>
                <div className="flex flex-col gap-2.5">
                  <label className="flex items-center justify-between gap-3 text-sm pointer-coarse:min-h-10">
                    <span className="min-w-0">
                      Rozróżniaj wielkie i małe litery
                      <span className="block text-xs leading-relaxed text-muted-foreground">Wyłączone: zamiennik dostaje w każdym miejscu taką wielkość liter, jaka tam była (Marta, marta, MARTA).</span>
                    </span>
                    <Switch checked={caseSensitive} onCheckedChange={asking(setCaseSensitive, true)} />
                  </label>
                  {book.notes.length > 0 && (
                    <label className="flex items-center justify-between gap-3 text-sm pointer-coarse:min-h-10">
                      <span>
                        Szukaj też w notatkach <span className="text-muted-foreground tabular-nums">· {book.notes.length}</span>
                      </span>
                      <Switch checked={notes} onCheckedChange={asking(setNotes)} />
                    </label>
                  )}
                  {book.cut.length > 0 && (
                    <label className="flex items-center justify-between gap-3 text-sm pointer-coarse:min-h-10">
                      <span>
                        Szukaj też w odłożonych <span className="text-muted-foreground tabular-nums">· {book.cut.length}</span>
                      </span>
                      <Switch checked={cut} onCheckedChange={asking(setCut)} />
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <p className="min-w-0 flex-1 basis-56 text-xs leading-relaxed text-muted-foreground">
                    {book.chapters.length === 0 ? "Rękopis nie ma jeszcze rozdziałów." : `Rękopis: ${plural(book.chapters.length, "rozdział", "rozdziały", "rozdziałów")}.`} Zawsze całe słowa; kod i adresy odnośników są pomijane.
                  </p>
                  <Button type="submit" disabled={!find.trim()}>
                    <Search data-icon="inline-start" /> Szukaj
                  </Button>
                </div>
              </form>

              {search && <Forms search={search} rows={rows} others={{ notes: book.notes.length, cut: book.cut.length }} onChoose={choose} onReplacement={setReplacement} onPlaces={showPlaces} />}
            </>
          )}
          {phase === "places" && search && preview && <Places search={search} preview={preview} library={library} picked={picked} onPicked={setPicked} label={labelOf(search, rows)} />}
          {phase === "working" && (
            <div className="flex flex-col gap-3 rounded-xl border bg-card p-5" role="status">
              <Spinner label={progress.total > 0 ? `Zamieniam: ${progress.done} z ${progress.total}…` : "Zamieniam…"} />
              <Progress value={progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0} aria-label="Postęp zamiany" />
            </div>
          )}
          {shownRecord && <Result record={shownRecord} onAgain={again} onClose={onClose} />}
        </div>
      </div>
      {bar && search && preview && <ApplyBar search={search} preview={preview} library={library} picked={picked} onApply={apply} />}
    </Overlay>
  );
}

/** Ostatnia zamiana tej karty w tej książce: żeby dało się ją cofnąć także po zamknięciu okna i komunikatu. */
function LastReplace({ record, onDetails }: { record: ReplaceRecord; onDetails(): void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm leading-relaxed">
      <p className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
        <span className="text-muted-foreground">Ostatnia zamiana ({formatTime(new Date(record.at).toISOString())}):</span> „{record.label.from}” → „{record.label.to}”. {changesLine(record.changes)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onDetails}>
          Szczegóły
        </Button>
        <Button variant="outline" disabled={record.state !== "applied"} onClick={() => void undoReplace(record)}>
          <Undo2 data-icon="inline-start" /> Cofnij zamianę
        </Button>
      </div>
    </div>
  );
}

/** Lista form szukanego słowa: każda z liczbą miejsc, przełącznikiem i własnym zamiennikiem. */
function Forms({
  search,
  rows,
  others,
  onChoose,
  onReplacement,
  onPlaces,
}: {
  search: BookSearch;
  rows: FormRow[];
  /** Ile książka ma notatek i tekstów odłożonych: od tego zależy, co jeszcze da się włączyć. */
  others: { notes: number; cut: number };
  onChoose(key: string, patch: RowChoice): void;
  onReplacement(value: string): void;
  onPlaces(): void;
}) {
  const narrow = useNarrow();
  const word = search.query.kind === "word";
  const total = search.scan.total;
  if (total === 0) {
    // Gdzie szukano i co jeszcze można włączyć: przełączniki notatek i tekstów odłożonych są tylko wtedy, gdy książka je ma.
    const searched = ["rozdziały rękopisu", ...(search.scope.notes ? ["notatki"] : []), ...(search.scope.cut ? ["teksty odłożone"] : [])];
    const more = [...(others.notes > 0 && !search.scope.notes ? ["notatki"] : []), ...(others.cut > 0 && !search.scope.cut ? ["teksty odłożone"] : [])].join(" i ");
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground" data-testid="replace-empty">
        {word ? `W książce nie ma słowa „${search.typed}” ani żadnej jego formy.` : `W książce nie ma frazy „${search.typed}”. Fraza jest szukana dosłownie, całymi słowami.`}
        {` Szukanie objęło ${listed(searched)}, razem z tytułami i streszczeniami.`}
        {more && ` ${more[0]?.toUpperCase()}${more.slice(1)} włącza się wyżej.`}
        {search.parts.length > 0 && ` ${word ? "Słowo" : "Fraza"} pada tylko w ${search.parts.length === 1 ? "nagłówku części" : "nagłówkach części"}, a te zmienia się w konspekcie książki.`}
      </p>
    );
  }
  const on = rows.filter((row) => row.on);
  const picked = on.reduce((sum, row) => sum + row.form.count, 0);
  const pickedMeta = on.reduce((sum, row) => sum + (search.spread.get(row.form.key)?.meta ?? 0), 0);
  const unsure = rows.some((row) => row.form.match === "maybe");
  return (
    <section className="flex flex-col gap-3" aria-label="Formy">
      <div className="flex flex-col gap-1.5">
        <h3 className="label">{word ? `${plural(rows.length, "forma", "formy", "form")} słowa „${search.typed}” · ${placesOf(total)}` : `Fraza „${search.typed}” · ${placesOf(total)}`}</h3>
        {word && (
          <Hint>
            Każda forma ma własny zamiennik. Propozycja pojawia się tylko tam, gdzie końcówkę da się przenieść bez zgadywania, i zawsze jest oznaczona: sprawdź ją, popraw albo wyłącz formę. Forma wyłączona i forma bez zamiennika zostają w
            tekście bez zmian.
          </Hint>
        )}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border bg-card" aria-label="Formy do zamiany">
        {rows.map((row) => {
          const spread = search.spread.get(row.form.key);
          const others = row.form.spellings.filter((spelling) => spelling.text !== row.form.shown);
          return (
            <li key={row.form.key} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]" data-form={row.form.key}>
              <Switch className="mt-1" checked={row.on} disabled={!row.usable} onCheckedChange={(next) => onChoose(row.form.key, { on: next })} aria-label={`Zamieniaj: ${row.form.shown}`} />
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-serif text-[1.0625rem] leading-snug font-semibold [overflow-wrap:anywhere]">{row.form.shown}</span>
                  <span className="text-sm text-muted-foreground tabular-nums">{placesOf(row.form.count)}</span>
                  {row.form.match === "maybe" && <Chip tone="warn">może inne słowo</Chip>}
                </p>
                {(others.length > 0 || (spread && spread.meta > 0)) && (
                  <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {others.length > 0 && `także: ${others.map((spelling) => `${spelling.text} ×${spelling.count}`).join(", ")}`}
                    {others.length > 0 && spread && spread.meta > 0 && " · "}
                    {spread && spread.meta > 0 && `w tym ${spread.meta} w tytułach i streszczeniach`}
                  </p>
                )}
              </div>
              <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
                <div className="flex items-center gap-2">
                  <ArrowRight className="size-4 shrink-0 text-ink-3" aria-hidden />
                  <Input
                    value={row.value}
                    onChange={(event) => (row.linked ? onReplacement(event.target.value) : onChoose(row.form.key, { value: event.target.value, on: row.proposed || !row.usable ? true : row.on }))}
                    placeholder={narrow ? "zamiennik" : "na co zamienić"}
                    maxLength={MAX_REPLACE_QUERY}
                    aria-label={`Zamiennik: ${row.form.shown}`}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                {row.proposed && (
                  <p className="pl-6 text-xs leading-relaxed text-muted-foreground">
                    <Chip tone="accent">propozycja</Chip> {row.on ? "sprawdź końcówkę" : "wyłączona, dopóki jej nie włączysz"}
                  </p>
                )}
                {!row.usable && <p className="pl-6 text-xs leading-relaxed text-muted-foreground">Bez zamiennika ta forma zostaje bez zmian.</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {unsure && (
        <Hint>
          „Może inne słowo”: taka forma pasuje do szukanego słowa, ale równie dobrze do innego (na przykład „Marcie” to Marta, ale i „w marcie”). Jest wyłączona, dopóki jej nie włączysz, a w następnym kroku odznaczysz pojedyncze miejsca.
        </Hint>
      )}
      {search.parts.length > 0 && (
        <Hint>
          {word ? "Słowo" : "Fraza"} pada też w {search.parts.length === 1 ? "nagłówku części" : "nagłówkach części"}: {search.parts.map((part) => `„${part}”`).join(", ")}. Nagłówki części zmienia się w konspekcie książki; to narzędzie ich nie rusza.
        </Hint>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground" data-testid="replace-forms-summary">
          {on.length === 0
            ? "Żadna forma nie jest włączona: wpisz, na co zamienić."
            : `Do zamiany: ${plural(on.length, "forma", "formy", "form")} · ${placesOf(picked)}${pickedMeta > 0 ? `, w tym ${pickedMeta} w tytułach i streszczeniach, które zaznacza się osobno w następnym kroku` : ""}.`}
        </p>
        <Button onClick={onPlaces} disabled={on.length === 0}>
          Pokaż miejsca <ArrowRight data-icon="inline-end" />
        </Button>
      </div>
    </section>
  );
}

/** Dlaczego tekst zostanie nietknięty: pełne zdanie nad jego miejscami. */
const TEXT_TROUBLE: Record<Trouble, string> = {
  changed: "Ten tekst zmienił się od chwili szukania, więc zostanie nietknięty.",
  gone: "Tego tekstu nie ma już w tej książce, więc zostanie nietknięty.",
  "too-long": `Po zamianie ten tekst byłby za długi (jeden tekst mieści najwyżej ${formatNumber(MAX_TEXT)} znaków), więc zostanie nietknięty. Odznacz część miejsc albo podziel rozdział.`,
};

/** To samo o tytule albo streszczeniu, pod jego wierszem. */
const META_TROUBLE: Record<Trouble, string> = {
  changed: "Brzmi już inaczej niż w chwili szukania: zostaje bez zmian.",
  gone: "Tego tekstu nie ma już w tej książce: zostaje bez zmian.",
  "too-long": `Po zamianie byłoby za długie (tytuł mieści ${TITLE_LIMIT} znaków, streszczenie ${formatNumber(SYNOPSIS_LIMIT)}): zostaje bez zmian.`,
};

/** Zaznaczone miejsca jednego źródła jako zmiany do wykonania. */
const editsOf = (entry: SourcePreview, picked: ReadonlySet<string>) => entry.places.filter((place) => picked.has(place.id)).map((place) => ({ from: place.from, to: place.to, text: place.text }));

/** Co zamiana zrobi przy bieżącym zaznaczeniu: ile miejsc w ilu tekstach, a czego nie ruszy. */
function reckon(preview: BookPreview, library: Library, shelf: string, picked: ReadonlySet<string>) {
  const troubles = new Map<string, Trouble>();
  let places = 0;
  let texts = 0;
  let meta = 0;
  for (const entry of [...preview.texts, ...preview.meta]) {
    const edits = editsOf(entry, picked);
    const trouble = troubleOf(library, shelf, entry.source, edits);
    if (trouble) {
      troubles.set(entry.source.id, trouble);
      continue;
    }
    if (edits.length === 0) continue;
    if (entry.source.kind === "text") {
      texts++;
      places += edits.length;
    } else meta += edits.length;
  }
  return { troubles, places, texts, meta };
}

/** Podgląd: każde miejsce w swoim zdaniu, z tym, co w nim stanie, pogrupowane po tekstach. */
function Places({ search, preview, library, picked, onPicked, label }: { search: BookSearch; preview: BookPreview; library: Library; picked: ReadonlySet<string>; onPicked: Dispatch<SetStateAction<ReadonlySet<string>>>; label: { from: string; to: string } }) {
  const { troubles } = useMemo(() => reckon(preview, library, search.shelf, picked), [preview, library, search.shelf, picked]);
  const total = preview.texts.reduce((sum, entry) => sum + entry.places.length, 0);
  const metaTotal = preview.meta.reduce((sum, entry) => sum + entry.places.length, 0);
  const metaIds = useMemo(() => preview.meta.flatMap((entry) => entry.places.map((place) => place.id)), [preview]);
  const metaPicked = metaIds.reduce((sum, id) => sum + (picked.has(id) ? 1 : 0), 0);

  // Ta sama funkcja przy każdym rysowaniu: wiersz miejsca (`PlaceRow`) rysuje się ponownie tylko wtedy, gdy zmienia
  // się jego własne zaznaczenie, a w długiej książce miejsc są tysiące.
  const toggle = useCallback(
    (ids: readonly string[], next: boolean) =>
      onPicked((before) => {
        const after = new Set(before);
        for (const id of ids) {
          if (next) after.add(id);
          else after.delete(id);
        }
        return after;
      }),
    [onPicked],
  );

  if (total + metaTotal === 0) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground" data-testid="replace-nothing">
        Nic by się nie zmieniło: {preview.same > 0 ? `w każdym znalezionym miejscu (${preview.same}) stoi już to, na co chcesz zamienić.` : "włączone formy nie mają żadnego miejsca do zamiany."}
      </p>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-serif text-xl font-semibold [overflow-wrap:anywhere]">
          „{label.from}” → „{label.to}”
        </h2>
        <Hint>
          {total > 0 ? `${placesOf(total)} w ${inTexts(preview.texts.length)}. Zaznaczone miejsca zostaną zamienione; odznacz te, które mają zostać, jak są.` : "W treści tekstów nie ma nic do zamiany: słowo pada tylko w tytułach i streszczeniach."}
          {preview.same > 0 && ` Poza listą ${pluralForm(preview.same, "jest", "są", "jest")} ${placesOf(preview.same)}, w ${preview.same === 1 ? "którym" : "których"} stoi już zamiennik.`}
        </Hint>
        {troubles.size > 0 && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn" role="status">
            {plural(troubles.size, "tekst jest oznaczony", "teksty są oznaczone", "tekstów jest oznaczonych")} poniżej i zostanie bez zmian. Żeby objąć zamianą tekst, który się zmienił, wróć do form i wyszukaj jeszcze raz.
          </p>
        )}
      </div>

      {preview.texts.map((entry) => (
        <SourceSection key={entry.source.id} entry={entry} picked={picked} trouble={troubles.get(entry.source.id)} onToggle={toggle} />
      ))}

      {preview.meta.length > 0 && (
        <section className="overflow-hidden rounded-xl border bg-card" aria-label="Tytuły i streszczenia" data-source="meta">
          <header className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2 pointer-coarse:py-0.5">
            <Checkbox id="replace-meta" checked={metaPicked === metaIds.length ? true : metaPicked === 0 ? false : "indeterminate"} onCheckedChange={(next) => toggle(metaIds, next === true)} />
            <Label htmlFor="replace-meta" className="flex-1 cursor-pointer pointer-coarse:min-h-10">
              Tytuły i streszczenia
            </Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {metaPicked} z {metaIds.length}
            </span>
          </header>
          <p className="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">Zmieniają się tylko wtedy, gdy je zaznaczysz. Tytuł i streszczenie nie mają historii wersji: zamianę w nich cofa tylko „Cofnij” zaraz po niej.</p>
          <ul className="divide-y">
            {preview.meta.flatMap((entry) =>
              entry.places.map((place) => (
                <PlaceRow key={place.id} place={place} checked={picked.has(place.id)} onToggle={toggle} lead={`${entry.source.kind === "title" ? "Tytuł" : "Streszczenie"} · ${whose(entry.source)}`} trouble={troubles.get(entry.source.id)} />
              )),
            )}
          </ul>
        </section>
      )}
    </>
  );
}

/** Czyj jest tytuł albo streszczenie: rozdział z numerem, notatka albo tekst odłożony. Tytuł widać w wierszu, więc nazwę dostaje tylko streszczenie. */
function whose(source: BookSource): string {
  const what = source.number !== null ? `rozdział ${source.number}` : source.role === "note" ? "notatka" : "tekst odłożony";
  return source.kind === "synopsis" ? `${what} „${titled(source.title)}”` : what;
}

function SourceSection({ entry, picked, trouble, onToggle }: { entry: SourcePreview; picked: ReadonlySet<string>; trouble: Trouble | undefined; onToggle(ids: readonly string[], next: boolean): void }) {
  const [all, setAll] = useState(false);
  const { source, places } = entry;
  const ids = useMemo(() => places.map((place) => place.id), [places]);
  const count = ids.reduce((sum, id) => sum + (picked.has(id) ? 1 : 0), 0);
  const id = `replace-${source.id}`;
  const shown = all ? places : places.slice(0, SHOWN);
  return (
    <section className="overflow-hidden rounded-xl border bg-card" aria-label={titled(source.title)} data-source={source.id}>
      <header className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2 pointer-coarse:py-0.5">
        <Checkbox id={id} checked={count === ids.length ? true : count === 0 ? false : "indeterminate"} onCheckedChange={(next) => onToggle(ids, next === true)} />
        {/* Etykieta jest wierszem elastycznym: numer i tytuł stoją w jednym elemencie, żeby długi tytuł łamał się jak zdanie. */}
        <Label htmlFor={id} className="min-w-0 flex-1 cursor-pointer py-1 leading-snug pointer-coarse:min-h-10">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {source.number !== null && <span className="text-muted-foreground">{source.number}. </span>}
            {titled(source.title)}
          </span>
        </Label>
        {source.role !== "manuscript" && <Chip>{source.role === "note" ? "notatka" : "odłożony"}</Chip>}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {count} z {ids.length}
        </span>
      </header>
      {trouble && (
        <p className="border-b bg-warn-soft px-3 py-2 text-xs leading-relaxed text-warn" role="status">
          {TEXT_TROUBLE[trouble]}
        </p>
      )}
      {source.conflicted && !trouble && <p className="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">Ten tekst ma dwie wersje do rozstrzygnięcia: zamiana obejmie tylko tę, którą widać w edytorze.</p>}
      <ul className="divide-y">
        {shown.map((place) => (
          <PlaceRow key={place.id} place={place} checked={picked.has(place.id)} onToggle={onToggle} />
        ))}
      </ul>
      {!all && places.length > SHOWN && (
        <div className="border-t px-3 py-2">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            Pokaż wszystkie miejsca ({places.length})
          </Button>
        </div>
      )}
    </section>
  );
}

/** Jedno miejsce: zdanie, w nim to, co jest, i to, co będzie. Rysuje się ponownie tylko wtedy, gdy zmienia się to, co samo pokazuje. */
const PlaceRow = memo(function PlaceRow({ place, checked, onToggle, lead, trouble }: { place: PlaceView; checked: boolean; onToggle(ids: readonly string[], next: boolean): void; lead?: string; trouble?: Trouble }) {
  return (
    <li>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: pole wyboru Radiksa jest przyciskiem wewnątrz etykiety */}
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-accent/50">
        <Checkbox className="mt-1" checked={checked} onCheckedChange={(next) => onToggle([place.id], next === true)} aria-label={`Zamień: ${place.found} na ${place.text}`} />
        <span className="min-w-0 flex-1">
          {lead && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{lead}</span>}
          <span className={`diff block font-serif text-[0.9375rem] leading-relaxed [overflow-wrap:anywhere] ${checked ? "" : "text-muted-foreground"}`}>
            {place.before}
            {checked ? (
              <>
                <del>{place.found}</del> <ins>{place.text}</ins>
              </>
            ) : (
              <span className="underline decoration-dotted underline-offset-4">{place.found}</span>
            )}
            {place.after}
          </span>
          {lead && trouble && <span className="block text-xs text-warn">{META_TROUBLE[trouble]}</span>}
        </span>
      </label>
    </li>
  );
});

/** Dolna belka podglądu: ile miejsc pójdzie do zamiany i przycisk, który ją robi. */
function ApplyBar({ search, preview, library, picked, onApply }: { search: BookSearch; preview: BookPreview; library: Library; picked: ReadonlySet<string>; onApply(): void }) {
  const { link } = useSync();
  const count = useMemo(() => reckon(preview, library, search.shelf, picked), [preview, library, search.shelf, picked]);
  const nothing = count.places + count.meta === 0;
  const meta = count.meta > 0 ? `${count.places > 0 ? " oraz " : ""}${placesOf(count.meta)} w tytułach i streszczeniach` : "";
  return (
    // Odstęp od paska u dołu iPhone'a (`safe-bottom`) ustawia cały dolny odstęp elementu, więc własny odstęp belki ma element w środku.
    <footer className="shrink-0 border-t bg-background safe-bottom">
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 md:px-8">
        <p className="min-w-0 flex-1 basis-56 text-sm leading-relaxed text-muted-foreground" data-testid="replace-apply-summary">
          {nothing ? "Nie zaznaczono żadnego miejsca." : `Do zamiany: ${count.places > 0 ? `${placesOf(count.places)} w ${inTexts(count.texts)}` : ""}${meta}.`}
          {!nothing && link !== "online" && " Nie ma połączenia: zmiany dotrą na serwer, gdy wróci."}
        </p>
        <Button onClick={onApply} disabled={nothing}>
          <ReplaceAll data-icon="inline-start" /> Zamień{nothing ? "" : ` ${placesOf(count.places + count.meta)}`}
        </Button>
      </div>
    </footer>
  );
}

const SKIPPED: { why: Skipped["why"]; title: string; note(skipped: Skipped[]): string }[] = [
  { why: "changed", title: "Zmieniły się od chwili szukania", note: () => "Miejsca wskazane w podglądzie mogły już oznaczać co innego, więc te teksty zostały nietknięte. Wyszukaj jeszcze raz, żeby objąć je zamianą." },
  { why: "gone", title: "Nie ma ich już w tej książce", note: () => "Trafiły do kosza albo do innego zbioru, zanim zamiana do nich doszła." },
  {
    why: "too-long",
    title: "Byłyby za długie",
    note: () => `Jeden tekst mieści najwyżej ${formatNumber(MAX_TEXT)} znaków, tytuł ${TITLE_LIMIT}, a streszczenie ${formatNumber(SYNOPSIS_LIMIT)}. Te zostały nietknięte: podziel rozdział albo zamień w nim mniej miejsc.`,
  },
  { why: "refused", title: "Biblioteka nie przyjęła zmiany", note: (skipped) => [...new Set(skipped.map((entry) => entry.reason).filter(Boolean))].join(" ") },
];

/** Wynik zamiany: co się zmieniło, czego narzędzie nie ruszyło i dlaczego, oraz cofnięcie. */
function Result({ record, onAgain, onClose }: { record: ReplaceRecord; onAgain(): void; onClose(): void }) {
  const undone = record.undone ? undoLine(record.undone) : null;
  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-5" data-testid="replace-result">
        <p className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">
          „{record.label.from}” → „{record.label.to}”
        </p>
        <h2 className="font-serif text-xl leading-snug font-semibold">{changesLine(record.changes)}</h2>
        {record.changes.some((change) => change.source.kind === "text") && (
          <Hint>Każdy zmieniony tekst dostał nową wersję z opisem zamiany, a poprzednia treść została w jego historii. Cofnięcie przywraca ją jako kolejną wersję, więc z historii nic nie znika.</Hint>
        )}
        {undone && (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed" role="status">
            {typeof undone === "string" ? undone : undone.text}
          </p>
        )}
        <div className="mt-1 flex flex-wrap gap-2">
          {record.changes.length > 0 && record.state !== "undone" && (
            <Button variant="outline" disabled={record.state !== "applied"} onClick={() => void undoReplace(record)}>
              <Undo2 data-icon="inline-start" /> Cofnij zamianę
            </Button>
          )}
          <Button variant="outline" onClick={onAgain}>
            Nowa zamiana
          </Button>
          <Button onClick={onClose}>Gotowe</Button>
        </div>
      </div>
      {SKIPPED.map((group) => {
        const skipped = record.skipped.filter((entry) => entry.why === group.why);
        if (skipped.length === 0) return null;
        return (
          <section key={group.why} className="flex flex-col gap-2" data-skipped={group.why}>
            <h3 className="label">
              {group.title} · {skipped.length}
            </h3>
            <div className="rounded-xl border bg-card px-4 py-3 text-sm leading-relaxed">
              <p className="[overflow-wrap:anywhere]">{skipped.map((entry) => sourceName(entry.source)).join(", ")}</p>
              <p className="mt-1 text-muted-foreground">{group.note(skipped)}</p>
            </div>
          </section>
        );
      })}
    </>
  );
}

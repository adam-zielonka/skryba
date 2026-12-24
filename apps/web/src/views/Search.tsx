import { ArrowUpRight, ChevronDown, ChevronUp, CircleQuestionMark, CornerDownLeft, FileText, Inbox as InboxIcon, Search, Sparkles, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { type Highlighter, type Library, type LibraryAnswer, type Range, type SearchHit, type SearchSort, type ShelfKind, type ShelfView, excerpt, matchRanges, replaceWord, tagCounts } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMedia, useNarrow } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import { useAiBlocked } from "../components/AiPanels.tsx";
import { BudgetNote } from "../components/budget.tsx";
import { Overlay } from "../components/Overlay.tsx";
import { ErrorNote, Spinner, errorMessage } from "../components/ui.tsx";
import { plural } from "../lib/history.ts";
import { localStamp } from "../lib/media.ts";
import { KIND_META, formatFullDate, titleOf } from "../lib/meta.ts";
import { type Route, currentRoute, go, replaceRoute } from "../lib/router.ts";
import { forgetSearches, recentSearches, rememberSearch, searchLibrary } from "../lib/search.ts";
import { sync } from "../sync.ts";

const PAGE = 30;
const ALL = "__wszystkie";
const KINDS: readonly ShelfKind[] = ["book", "journal", "collection"];
/** Po takiej przerwie w pisaniu ostatnie słowo przestaje być „początkiem słowa”. */
const SETTLE_MS = 600;

/** Tyle etykiet widać od razu; reszta rozwija się na życzenie. */
const LABELS_SHOWN = 24;

/**
 * Etykieta jako zapytanie: w cudzysłowie, bo wtedy liczy się cała nazwa i lista ma tyle tekstów, ile
 * pokazuje przegląd. Nazwy z cudzysłowem w środku nie da się tak zapisać: zostaje jej początek.
 */
export function tagQuery(tag: string): string {
  if (!/["”“„]/.test(tag)) return `#"${tag}"`;
  // Pierwszy kawałek nazwy, który nie jest pusty: etykieta może się od cudzysłowu zaczynać.
  const start = tag.split(/[\s"”“„]/).find(Boolean);
  return start ? `#${start}` : tag;
}

const EXAMPLES: { query: string; meaning: string }[] = [
  { query: "latarnia mgła", meaning: "oba słowa, w dowolnej odmianie" },
  { query: '"we mgle"', meaning: "dokładnie te słowa, obok siebie" },
  { query: "latarnia -statek", meaning: "bez tego słowa" },
  { query: "latar*", meaning: "słowa zaczynające się tak" },
  { query: "morze LUB ocean", meaning: "jedno albo drugie" },
  { query: "tytuł:burza", meaning: "tylko w tytule" },
  { query: "w:Sennik latarnia", meaning: "tylko w tym zbiorze" },
  { query: "#sen", meaning: "tylko z tą etykietą" },
  { query: "miejsce:Hel", meaning: "tylko z tym miejscem pisania" },
  { query: "etap:szkic", meaning: "etap pracy: pomysł, szkic, redakcja, gotowe albo brak" },
  { query: "rola:notatka", meaning: "miejsce w książce: rękopis, notatka albo odłożone" },
  { query: "data:2026-07", meaning: "dzień, miesiąc albo rok" },
  { query: "od:2026-01 do:2026-03", meaning: "zakres dat" },
];

/** Tekst z wyróżnionymi trafieniami. */
function Marked({ text, marks }: { text: string; marks: readonly (readonly [number, number])[] }) {
  if (marks.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  marks.forEach(([from, to], index) => {
    if (from > cursor) parts.push(text.slice(cursor, from));
    parts.push(
      // biome-ignore lint/suspicious/noArrayIndexKey: kolejność trafień w jednym tekście jest stała
      <mark key={index} className="hit">
        {text.slice(from, to)}
      </mark>,
    );
    cursor = to;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function Syntax({ onPick }: { onPick(query: string): void }) {
  return (
    <ul className="flex flex-col">
      {EXAMPLES.map((example) => (
        <li key={example.query}>
          <button type="button" className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => onPick(example.query)}>
            <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[0.8125rem]">{example.query}</code>
            <span className="text-muted-foreground">{example.meaning}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type Asked = { status: "loading"; question: string } | { status: "done"; question: string; reply: LibraryAnswer } | { status: "error"; question: string; message: string };

interface Entry {
  hit: SearchHit;
  title: string;
  titleMarks: SearchHit["titleMarks"];
  meta: string;
  text: string;
  trashed: boolean;
  /** Trafienia poza treścią i tytułem: miejsce, etykiety, streszczenie. */
  fields: { label: string; text: string; marks: Range[] }[];
}

export function SearchView({ initial, library, shelves, onClose }: { initial: string; library: Library; shelves: ShelfView[]; onClose(): void }) {
  const [query, setQuery] = useState(initial);
  const deferred = useDeferredValue(query);
  const [settled, setSettled] = useState(true);
  const [kind, setKind] = useState<"all" | ShelfKind>("all");
  const [shelf, setShelf] = useState<string | null>(null);
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [trashed, setTrashed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState(0);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [recent, setRecent] = useState(recentSearches);
  const [allLabels, setAllLabels] = useState(false);
  const wide = useMedia("(min-width: 1024px)");
  const narrow = useNarrow();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Ostatnie zapytanie zapisane w adresie przez ten widok; inne oznacza nawigację przeglądarki. */
  const written = useRef(initial);
  const blocked = useAiBlocked();

  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (initial === written.current) return;
    written.current = initial;
    setQuery(initial);
  }, [initial]);

  // Adres nadąża za zapytaniem, żeby „wstecz” z otwartego tekstu wracało do tych samych wyników.
  useEffect(() => {
    setSettled(false);
    const settle = setTimeout(() => setSettled(true), SETTLE_MS);
    const address = setTimeout(() => {
      // Autor mógł już otworzyć tekst z wyników, a zdarzenie o zmianie adresu jeszcze nie przyszło, więc okno
      // dalej stoi: spóźniony zapis zapytania cofnąłby adres do wyszukiwania i tekst by się nie otworzył.
      if (currentRoute().name !== "search") return;
      const clean = query.trim();
      written.current = clean;
      replaceRoute(clean ? { name: "search", query: clean } : { name: "search" });
    }, SETTLE_MS);
    return () => {
      clearTimeout(settle);
      clearTimeout(address);
    };
  }, [query]);

  const scope = useMemo(() => (kind === "all" ? null : shelves.filter((s) => s.kind === kind).map((s) => s.name)), [kind, shelves]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: biblioteka jest zależnością, bo wyniki mają nadążać za zmianami tekstów
  const { base, out } = useMemo(() => {
    const run = (names: readonly string[] | null) => {
      const options = { shelves: names, trashed, sort, limit, captures: kind === "all" && !shelf };
      const strict = settled ? searchLibrary(deferred, options) : null;
      // Dopóki autor pisze albo gdy pełne słowo nic nie daje, ostatnie słowo jest początkiem słowa.
      // „Nic nie daje” także wtedy, gdy zostają same teksty z częścią słów: w „latarnia mg” ostatnie
      // słowo jest niedokończone, a nie zbędne.
      if (strict && (strict.hits[0]?.tier ?? 2) < 2) return strict;
      const typed = searchLibrary(deferred, { ...options, typing: true });
      return strict && typed.total === 0 ? strict : typed;
    };
    const whole = run(scope);
    return { base: whole, out: shelf ? run([shelf]) : whole };
  }, [deferred, settled, scope, shelf, trashed, sort, limit, kind, library]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nowe zapytanie albo filtr zaczyna listę od początku
  useEffect(() => {
    setSelected(0);
    setFocusAt(null);
    setLimit(PAGE);
  }, [deferred, kind, shelf, sort, trashed]);

  const entries = useMemo<Entry[]>(
    () =>
      out.hits.flatMap((hit): Entry[] => {
        if (hit.kind === "capture") {
          const capture = library.captures[hit.id];
          return capture ? [{ hit, title: "Zapisek w Zebranych", titleMarks: [], meta: formatFullDate(localStamp(new Date(capture.at)).date), text: capture.text, trashed: false, fields: [] }] : [];
        }
        const work = library.works[hit.id];
        if (!work) return [];
        const meta = [work.shelf, work.date ? formatFullDate(work.date) : null, work.trashed ? "w koszu" : null].filter(Boolean).join(" · ");
        const fields = (
          [
            ["Miejsce", work.place ?? ""],
            ["Etykiety", work.tags.join(", ")],
            ["Streszczenie", work.synopsis ?? ""],
          ] as const
        )
          .map(([label, text]) => ({ label, text, marks: text ? matchRanges(text, out.highlighter) : [] }))
          .filter((field) => field.marks.length > 0);
        return [{ hit, title: titleOf(work), titleMarks: work.title ? hit.titleMarks : [], meta, text: work.text, trashed: work.trashed, fields }];
      }),
    [out, library],
  );
  const current = entries[Math.min(selected, entries.length - 1)];

  const target = (entry: Entry, at?: number): Route => {
    if (entry.hit.kind === "capture") return { name: "inbox" };
    if (entry.trashed) return { name: "settings", section: "kosz" };
    const place = at ?? entry.hit.snippets[0]?.at;
    return { name: "work", workId: entry.hit.id, find: query.trim(), ...(place !== undefined ? { at: place } : {}) };
  };
  const open = (entry: Entry, at?: number) => {
    const clean = query.trim();
    rememberSearch(clean);
    // „Wstecz” z otwartego tekstu ma wrócić do tych wyników, nie do zapytania sprzed chwili.
    written.current = clean;
    replaceRoute(clean ? { name: "search", query: clean } : { name: "search" });
    go(target(entry, at));
  };

  const pick = (index: number) => {
    setSelected(index);
    setFocusAt(null);
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView?.({ block: "nearest" });
  };

  const ask = async () => {
    const question = query.trim();
    if (!question || blocked || asked?.status === "loading") return;
    rememberSearch(question);
    setRecent(recentSearches());
    setAsked({ status: "loading", question });
    try {
      const reply = await sync().backend.askLibrary(question, shelf ? [shelf] : scope);
      setAsked({ status: "done", question, reply });
    } catch (error) {
      setAsked({ status: "error", question, message: errorMessage(error) });
    }
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void ask();
    } else if (event.key === "ArrowDown" && entries.length > 0) {
      event.preventDefault();
      pick(Math.min(selected + 1, entries.length - 1));
    } else if (event.key === "ArrowUp" && entries.length > 0) {
      event.preventDefault();
      pick(Math.max(selected - 1, 0));
    } else if (event.key === "Enter" && event.target === input.current && current) {
      event.preventDefault();
      open(current, focusAt ?? undefined);
    }
  };

  const fill = (text: string) => {
    setQuery(text);
    input.current?.focus();
  };

  const idle = out.empty;
  // Przegląd etykiet stoi tam, gdzie autor zaczyna szukać; liczy się tylko wtedy, gdy go widać.
  const labels = useMemo(() => (idle ? tagCounts(Object.values(library.works)) : []), [idle, library.works]);
  const tierLabel = (tier: number) => (tier === 1 ? "Podobne słowa" : tier === 2 ? "Pasuje tylko część słów" : null);

  return (
    <Overlay title="Szukaj w bibliotece" onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: klawisze strzałek i Enter działają w całym oknie wyszukiwania */}
      <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKey}>
        <div className="flex shrink-0 flex-col gap-2.5 border-b px-3 pt-2.5 pb-2.5 safe-top md:px-5 md:pt-4 md:pb-3">
          <div className="flex items-center gap-1">
            <InputGroup className="h-11 flex-1 text-base">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                ref={input}
                type="text"
                role="searchbox"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={narrow ? "Słowo albo pytanie" : "Słowo, wyrażenie w cudzysłowie albo pytanie"}
                aria-label="Szukaj w bibliotece"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <Button variant="ghost" size="icon-sm" onClick={() => fill("")} aria-label="Wyczyść zapytanie">
                    <X />
                  </Button>
                </InputGroupAddon>
              )}
            </InputGroup>
            {/* Poza polem: nieczynny przycisk w środku wyszarzałby całe pole. */}
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 text-primary md:hidden"
              onClick={() => void ask()}
              disabled={!query.trim() || Boolean(blocked) || asked?.status === "loading"}
              aria-label="Zapytaj Claude"
              title={blocked ?? "Claude odpowie na podstawie fragmentów znalezionych w bibliotece"}
            >
              <Sparkles />
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Jak szukać" className="max-md:hidden">
                  <CircleQuestionMark />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(92vw,26rem)]">
                <p className="px-2 pt-1 text-sm text-muted-foreground">Szukam w tytułach, treści, etykietach i miejscach. Odmiana, wielkość liter i polskie znaki nie mają znaczenia.</p>
                <Syntax onPick={fill} />
              </PopoverContent>
            </Popover>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Zamknij wyszukiwanie" className="-mr-1.5 shrink-0">
              <X />
            </Button>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]">
            <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={kind} onValueChange={(value) => value && (setKind(value as "all" | ShelfKind), setShelf(null))} aria-label="Rodzaj zbioru" className="shrink-0">
              <ToggleGroupItem value="all">Wszystko</ToggleGroupItem>
              {KINDS.map((name) => (
                <ToggleGroupItem key={name} value={name}>
                  {KIND_META[name].plural}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Select value={shelf ?? ALL} onValueChange={(value) => setShelf(value === ALL ? null : value)}>
              <SelectTrigger size="sm" className="max-w-56 shrink-0" aria-label="Zbiór">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Wszystkie zbiory</SelectItem>
                {(idle ? shelves.filter((s) => kind === "all" || s.kind === kind).map((s) => ({ shelf: s.name, count: null as number | null })) : base.shelves).map((row) => (
                  <SelectItem key={row.shelf} value={row.shelf}>
                    {row.shelf} {row.count !== null && <span className="text-muted-foreground tabular-nums">{row.count}</span>}
                  </SelectItem>
                ))}
                {shelf && !idle && !base.shelves.some((row) => row.shelf === shelf) && <SelectItem value={shelf}>{shelf}</SelectItem>}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(value) => setSort(value as SearchSort)}>
              <SelectTrigger size="sm" className="shrink-0" aria-label="Kolejność wyników">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="relevance">Najtrafniejsze</SelectItem>
                <SelectItem value="newest">Najnowsze</SelectItem>
                <SelectItem value="oldest">Najstarsze</SelectItem>
              </SelectContent>
            </Select>
            <Button variant={trashed ? "secondary" : "ghost"} size="sm" aria-pressed={trashed} onClick={() => setTrashed((on) => !on)} className={cn("shrink-0", !trashed && "text-muted-foreground")}>
              Też w koszu
            </Button>
            <span className="flex-1" />
            <Button variant="outline" size="sm" onClick={() => void ask()} disabled={!query.trim() || Boolean(blocked) || asked?.status === "loading"} title={blocked ?? "Claude odpowie na podstawie fragmentów znalezionych w bibliotece"} className="shrink-0 max-md:hidden">
              <Sparkles data-icon="inline-start" /> Zapytaj Claude
            </Button>
          </div>
          {/* Przy przycisku „Zapytaj Claude”, zanim pytanie wyjdzie; wyszukiwanie na urządzeniu nic nie kosztuje. */}
          {!blocked && <BudgetNote compact />}
        </div>

        <div className="flex min-h-0 flex-1">
          <div className={cn("flex min-h-0 w-full flex-col", wide && current && "lg:w-[27rem] lg:shrink-0 lg:border-r xl:w-[31rem]")}>
            <div className="min-h-0 flex-1 overflow-y-auto" data-testid="search-results">
              {asked && (
                <section className="m-3 flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 md:mx-5" aria-live="polite" data-testid="search-answer">
                  <div className="flex items-start gap-2">
                    <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    <p className="min-w-0 flex-1 text-sm font-medium">{asked.question}</p>
                    <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1.5 shrink-0" onClick={() => setAsked(null)} aria-label="Zamknij odpowiedź">
                      <X />
                    </Button>
                  </div>
                  {asked.status === "loading" && <Spinner label="Claude szuka w bibliotece i czyta fragmenty…" />}
                  {asked.status === "error" && <ErrorNote>{asked.message}</ErrorNote>}
                  {asked.status === "done" && (
                    <>
                      <p className="text-sm leading-relaxed whitespace-pre-wrap">{asked.reply.answer}</p>
                      {asked.reply.sources.length > 0 && (
                        <ol className="flex flex-col gap-1">
                          {asked.reply.sources.map((source, index) => {
                            const quote = source.quote.replace(/["„”“]/g, " ").trim();
                            return (
                              // biome-ignore lint/suspicious/noArrayIndexKey: źródła odpowiedzi mają stałą kolejność
                              <li key={index}>
                                <button
                                  type="button"
                                  className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                                  onClick={() => go({ name: "work", workId: source.workId, ...(quote ? { find: `"${quote}"` } : {}), at: source.at })}
                                >
                                  <span className="font-medium">
                                    {titleOf(source)} <span className="font-normal text-muted-foreground">· {[source.shelf, source.date ? formatFullDate(source.date) : null].filter(Boolean).join(" · ")}</span>
                                  </span>
                                  {source.quote && <span className="line-clamp-2 font-serif text-muted-foreground italic">„{source.quote}”</span>}
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {asked.reply.queries.length > 0 && <p className="text-xs text-muted-foreground">Claude szukał słów: {asked.reply.queries.join(", ")}.</p>}
                    </>
                  )}
                </section>
              )}

              {idle ? (
                <div className="flex flex-col gap-5 px-3 py-4 md:px-5">
                  {recent.length > 0 && (
                    <section className="flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-muted-foreground">Ostatnio szukane</h2>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted-foreground"
                          onClick={() => {
                            forgetSearches();
                            setRecent([]);
                          }}
                        >
                          Wyczyść
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {recent.map((item) => (
                          <Button key={item} variant="outline" size="sm" onClick={() => fill(item)} className="max-w-full">
                            <span className="truncate">{item}</span>
                          </Button>
                        ))}
                      </div>
                    </section>
                  )}
                  {labels.length > 0 && (
                    <section className="flex flex-col gap-2" data-testid="labels">
                      <h2 className="text-sm font-semibold text-muted-foreground">Etykiety</h2>
                      <div className="flex flex-wrap gap-1.5">
                        {(allLabels ? labels : labels.slice(0, LABELS_SHOWN)).map(({ tag, count }) => (
                          <Button key={tag} variant="outline" size="sm" onClick={() => fill(tagQuery(tag))} className="max-w-full" aria-label={`Etykieta ${tag}: ${plural(count, "tekst", "teksty", "tekstów")}`}>
                            <span className="truncate">{tag}</span>
                            <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
                          </Button>
                        ))}
                        {!allLabels && labels.length > LABELS_SHOWN && (
                          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAllLabels(true)}>
                            Pokaż wszystkie ({labels.length})
                          </Button>
                        )}
                      </div>
                    </section>
                  )}
                  <section className="flex flex-col gap-2">
                    <h2 className="text-sm font-semibold text-muted-foreground">Jak szukać</h2>
                    <p className="max-w-prose text-sm text-muted-foreground">
                      Wpisz słowo w dowolnej formie: „latarnia” znajdzie też „latarni” i „latarnią”, a literówka nie przeszkadza. Poniższe zapisy zawężają wyniki; kliknij, żeby
                      spróbować.
                    </p>
                    <div className="-mx-2 max-w-xl">
                      <Syntax onPick={fill} />
                    </div>
                  </section>
                  <section className="flex max-w-prose flex-col gap-1.5">
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
                      <Sparkles className="size-3.5" aria-hidden /> Zapytaj Claude
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      Gdy pamiętasz sens, a nie słowa, wpisz pytanie zwykłym zdaniem, na przykład „w którym wpisie była burza nad morzem?”. Claude dobierze słowa do
                      szukania, przeczyta znalezione fragmenty i odpowie, wskazując miejsca w tekstach. Do Claude idzie pytanie i te fragmenty, nie cała
                      biblioteka. Samo wyszukiwanie działa na tym urządzeniu i niczego nie wysyła.
                    </p>
                  </section>
                </div>
              ) : (
                <>
                  <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground md:px-5" role="status" data-testid="search-summary">
                    {out.total === 0
                      ? `Nic nie pasuje do „${deferred.trim()}”.`
                      : `${plural(out.total, "tekst", "teksty", "tekstów")}${out.occurrences > 0 ? ` · ${plural(out.occurrences, "trafienie", "trafienia", "trafień")} w treści` : ""}`}
                  </p>
                  {out.corrections.length > 0 && (
                    <p className="px-3 pb-1 text-sm md:px-5">
                      {out.corrections.map((fix) => (
                        <span key={fix.from} className="mr-2">
                          Nie ma słowa „{fix.from}”. Pokazuję podobne:{" "}
                          <span className="whitespace-nowrap">
                            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => fill(replaceWord(query, fix.from, fix.to))}>
                              {fix.to}
                            </button>
                            .
                          </span>
                        </span>
                      ))}
                    </p>
                  )}
                  {out.total === 0 && (
                    <div className="flex max-w-prose flex-col gap-2 px-3 py-2 text-sm text-muted-foreground md:px-5">
                      <p>Spróbuj innego słowa albo mniej słów naraz. Jeśli pamiętasz tylko sens, a nie słowa, zapytaj Claude zwykłym zdaniem.</p>
                      {(kind !== "all" || shelf) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="self-start"
                          onClick={() => {
                            setKind("all");
                            setShelf(null);
                          }}
                        >
                          Szukaj we wszystkich zbiorach
                        </Button>
                      )}
                    </div>
                  )}
                  <ul ref={list} className="flex flex-col px-1.5 pb-4 md:px-3" aria-label="Wyniki wyszukiwania">
                    {entries.map((entry, index) => {
                      const heading = tierLabel(entry.hit.tier);
                      const first = heading && entries[index - 1]?.hit.tier !== entry.hit.tier;
                      const active = wide && index === selected;
                      return (
                        <li key={`${entry.hit.kind}-${entry.hit.id}`} data-index={index}>
                          {first && <p className="px-2 pt-4 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{heading}</p>}
                          {/* biome-ignore lint/a11y/useKeyWithClickEvents: wybór klawiaturą obsługują strzałki i Enter w polu szukania */}
                          {/* biome-ignore lint/a11y/noStaticElementInteractions: wiersz zawiera własne przyciski, więc sam nie może być przyciskiem */}
                          <div
                            className={cn("group flex cursor-pointer flex-col gap-1 rounded-lg px-2 py-2.5 md:px-2.5", active ? "bg-accent" : "hover:bg-accent/50")}
                            data-testid="search-hit"
                            aria-current={active ? "true" : undefined}
                            onClick={() => (wide ? pick(index) : open(entry))}
                            onDoubleClick={() => open(entry)}
                          >
                            <div className="flex items-start gap-2">
                              {entry.hit.kind === "capture" ? <InboxIcon className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden /> : <FileText className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-serif text-base leading-snug font-semibold">
                                  <Marked text={entry.title} marks={entry.titleMarks} />
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {entry.meta}
                                  {entry.hit.count > 1 && ` · ${plural(entry.hit.count, "trafienie", "trafienia", "trafień")}`}
                                </p>
                              </div>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="-mt-0.5 shrink-0 text-muted-foreground max-lg:hidden"
                                aria-label={`Otwórz: ${entry.title}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  open(entry);
                                }}
                              >
                                <ArrowUpRight />
                              </Button>
                            </div>
                            {entry.fields.map((field) => (
                              <p key={field.label} className="ml-6 px-1.5 text-sm text-muted-foreground">
                                {field.label}: <Marked text={field.text} marks={field.marks} />
                              </p>
                            ))}
                            {entry.hit.snippets.length === 0 && entry.text.trim() && <p className="ml-6 line-clamp-2 px-1.5 font-serif text-sm leading-relaxed text-muted-foreground">{excerpt(entry.text, 180)}</p>}
                            {entry.hit.snippets.map((snippet) => (
                              <button
                                key={snippet.at}
                                type="button"
                                className="ml-6 rounded-md px-1.5 py-0.5 text-left font-serif text-sm leading-relaxed text-foreground/85 hover:bg-background/70"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (!wide) return open(entry, snippet.at);
                                  setSelected(index);
                                  setFocusAt(snippet.at);
                                }}
                              >
                                {snippet.clippedStart && "…"}
                                <Marked text={snippet.text} marks={snippet.marks} />
                                {snippet.clippedEnd && "…"}
                              </button>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {out.total > entries.length && (
                    <div className="px-3 pb-6 md:px-5">
                      <Button variant="outline" size="sm" onClick={() => setLimit((value) => value + PAGE)}>
                        Pokaż więcej ({out.total - entries.length})
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
            {wide && !idle && entries.length > 0 && (
              <p className="flex shrink-0 items-center gap-3 border-t px-5 py-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd> wybór
                </span>
                <span className="flex items-center gap-1">
                  <Kbd>Enter</Kbd> otwórz
                </span>
                <span className="flex items-center gap-1">
                  <Kbd>Ctrl</Kbd>
                  <Kbd>Enter</Kbd> zapytaj Claude
                </span>
              </p>
            )}
          </div>
          {wide && current && !idle && (
            <Preview key={`${current.hit.kind}-${current.hit.id}`} entry={current} highlighter={out.highlighter} focusAt={focusAt} onOpen={(at) => open(current, at)} />
          )}
        </div>
      </div>
    </Overlay>
  );
}

/** Podgląd całego tekstu obok listy: wszystkie trafienia naraz, bez opuszczania wyników. */
function Preview({ entry, highlighter, focusAt, onOpen }: { entry: Entry; highlighter: Highlighter; focusAt: number | null; onOpen(at?: number): void }) {
  const text = entry.text;
  const found = useMemo(() => matchRanges(text, highlighter), [text, highlighter]);
  // Wyniki liczą się jeszcze raz, gdy autor przestaje pisać i gdy w bibliotece cokolwiek się zmieni. Te same
  // trafienia to dla podglądu dalej te same: nie cofają do pierwszego i nie przewijają tekstu pod ręką.
  const same = found.map(([from, to]) => `${from}-${to}`).join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: tablica jest nowa przy każdym liczeniu, a liczy się jej treść
  const ranges = useMemo(() => found, [same]);
  const [active, setActive] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const index = focusAt === null ? 0 : ranges.findIndex(([from]) => from >= focusAt);
    setActive(Math.max(0, index));
  }, [focusAt, ranges]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: po zmianie trafień trzeba przewinąć także wtedy, gdy numer się nie zmienił
  useEffect(() => {
    const mark = body.current?.querySelector(`[data-hit="${active}"]`);
    if (mark) mark.scrollIntoView?.({ block: "center" });
    else body.current?.scrollTo?.({ top: 0 });
  }, [active, ranges]);

  const lines = useMemo(() => {
    const out: { key: number; heading: boolean; parts: ReactNode[] }[] = [];
    let offset = 0;
    let next = 0;
    let carry: number | null = null;
    for (const line of text.split("\n")) {
      const end = offset + line.length;
      const parts: ReactNode[] = [];
      let cursor = offset;
      const mark = (from: number, to: number, index: number) => {
        if (from > cursor) parts.push(text.slice(cursor, from));
        parts.push(
          <mark key={`${index}-${from}`} className="hit cursor-pointer" data-hit={index} data-from={from}>
            {text.slice(from, to)}
          </mark>,
        );
        cursor = to;
      };
      // Wyrażenie może przechodzić przez koniec linii: reszta trafienia zaczyna następną linię.
      if (carry !== null) {
        const to = Math.min(carry, end);
        if (to > offset) mark(offset, to, next);
        if (carry <= end) {
          carry = null;
          next += 1;
        }
      }
      while (carry === null && next < ranges.length) {
        const [from, to] = ranges[next] as [number, number];
        if (from >= end) break;
        if (to <= end) {
          mark(from, to, next);
          next += 1;
        } else {
          mark(from, end, next);
          carry = to;
        }
      }
      if (cursor < end) parts.push(text.slice(cursor, end));
      out.push({ key: offset, heading: /^#{1,6}\s/.test(line), parts });
      offset = end + 1;
    }
    return out;
  }, [text, ranges]);

  const step = (delta: number) => setActive((value) => (ranges.length === 0 ? 0 : (value + delta + ranges.length) % ranges.length));

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Podgląd tekstu" data-testid="search-preview">
      <header className="flex shrink-0 items-center gap-2 border-b px-5 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-serif text-lg leading-snug font-semibold">{entry.title}</p>
          <p className="truncate text-xs text-muted-foreground">{entry.meta}</p>
        </div>
        {ranges.length > 0 && (
          <div className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
            <span className="mr-1" data-testid="preview-counter">
              {active + 1} z {ranges.length}
            </span>
            <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Poprzednie trafienie">
              <ChevronUp />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Następne trafienie">
              <ChevronDown />
            </Button>
          </div>
        )}
        <Button size="sm" onClick={() => onOpen(ranges[active]?.[0])} className="shrink-0">
          {entry.hit.kind === "capture" ? "Otwórz Zebrane" : entry.trashed ? "Otwórz kosz" : "Otwórz tekst"} <CornerDownLeft data-icon="inline-end" />
        </Button>
      </header>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: trafienia mają przyciski poprzednie/następne i „Otwórz tekst” */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: kliknięcie w wyróżnione słowo to skrót do otwarcia tekstu w tym miejscu */}
      <div
        ref={body}
        className="prose-text min-h-0 flex-1 overflow-y-auto px-6 py-5 text-[1.0625rem] leading-[1.75] lg:px-10"
        lang="pl"
        onClick={(event) => {
          const from = (event.target as HTMLElement).closest?.("mark")?.getAttribute("data-from");
          if (from !== null && from !== undefined) onOpen(Number(from));
        }}
      >
        <div className="mx-auto max-w-[42rem]">
          {lines.map((line) =>
            line.parts.length === 0 ? (
              <div key={line.key} className="h-3" />
            ) : (
              <p key={line.key} className={line.heading ? "pt-2 font-semibold" : undefined}>
                {line.parts.map((part, index) => {
                  if (typeof part === "string") return part;
                  const element = part as React.ReactElement<{ "data-hit": number }>;
                  // biome-ignore lint/suspicious/noArrayIndexKey: części jednej linii mają stałą kolejność
                  return element.props["data-hit"] === active ? <span key={index} data-active-hit>{markActive(element)}</span> : part;
                })}
              </p>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

function markActive(element: React.ReactElement<{ "data-hit": number }>): ReactNode {
  const props = element.props as { "data-hit": number; "data-from"?: number; className?: string; children?: ReactNode };
  return (
    <mark className={props.className} data-hit={props["data-hit"]} data-from={props["data-from"]} data-active>
      {props.children}
    </mark>
  );
}

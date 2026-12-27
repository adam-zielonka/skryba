import { CircleAlert, Pause, Play, RotateCcw, ScanSearch, Square } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  AI_EFFORT_LABEL,
  AI_PRICES,
  type AiBudget,
  BULK_KIND,
  type BulkPlan,
  type BulkTool,
  type ChapterRef,
  type CostRange,
  type Library,
  type ShelfView,
  type Work,
  aiChoice,
  bulkCost,
  bulkPlan,
  entryOf,
  manuscript,
  aiProviderOf,
  pastCallCost,
  unfitForClaude,
  wordsOf,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { locate, useAiBlocked } from "../components/AiPanels.tsx";
import { assistantName, channelLabel, modelName, viaSubscription } from "../lib/assistant.ts";
import { BudgetNote } from "../components/budget.tsx";
import { wordsCount } from "../components/goals.tsx";
import { Hint, Modal, Spinner } from "../components/ui.tsx";
import { budgetAmounts, usd, useBudget } from "../lib/budget.ts";
import { type BulkRun, type RunItem, dismissRun, openBulk, openResult, outcome, resumeRun, retryFailed, startRun, stopRun, tally, totalSpent, useBulk, useBulkWindow } from "../lib/bulk.ts";
import { formatRelative, plural, pluralForm } from "../lib/history.ts";
import { type KeptResult, type Results, isCurrent, openSuggestions, useResults } from "../lib/results.ts";
import { useSync } from "../sync.ts";
import { Chooser, type ChoicePiece } from "./CompileChoice.tsx";

const TOOLS: Record<BulkTool, { label: string; hint: string }> = {
  proofread: { label: "Korekta", hint: "Ortografia, interpunkcja i gramatyka. Poprawki czekają przy rozdziale, aż je przyjmiesz albo pominiesz; w tekście nic nie zmienia się samo." },
  coherence: { label: "Spójność", hint: "Sprzeczności, urwane wątki i niejasne miejsca. Każdy rozdział czytany jest razem z tym, co stoi przed nim w książce." },
};

const titled = (title: string) => title || "Bez tytułu";
const chapters = (count: number) => plural(count, "rozdział", "rozdziały", "rozdziałów");
/** Kwota szacunku; ułamka centa nie udaje się zerem. */
const amount = (value: number) => (value < 0.01 ? "mniej niż 0,01 USD" : usd(value));

/** Numery rozdziałów w zdaniu: „2”, „1–4 i 7”. */
export function numbersOf(refs: readonly ChapterRef[]): string {
  const spans: [number, number][] = [];
  for (const { number } of refs) {
    const last = spans.at(-1);
    if (last && number === last[1] + 1) last[1] = number;
    else spans.push([number, number]);
  }
  const parts = spans.flatMap(([from, to]) => (from === to ? [String(from)] : to === from + 1 ? [String(from), String(to)] : [`${from}–${to}`]));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} i ${parts.at(-1)}` : (parts[0] ?? "");
}

/** Czy seria jeszcze trwa (idzie, zatrzymuje się albo czeka). */
const isLive = (run: BulkRun | null): run is BulkRun => run !== null && run.status !== "ended";

/** „3 z 12”: który rozdział jest teraz sprawdzany, a poza tym ile jest już za autorem. */
function position(run: BulkRun): number {
  const counts = tally(run);
  return counts.done + counts.failed + counts.skipped + counts.running;
}

/**
 * „Korekta i spójność” wielu rozdziałów: wybór rozdziałów z zapowiedzią, co pójdzie do Claude i ile może
 * kosztować, przebieg serii i lista wyników. Samą serię prowadzi `lib/bulk.ts`, poza drzewem widoków, więc
 * zamknięcie okna jej nie przerywa. Okno należy do widoku książki.
 */
export function CheckWindow({ shelf, library, onClose }: { shelf: ShelfView; library: Library; onClose(): void }) {
  useBulkWindow();
  const { run } = useBulk();
  const { kept, stamp } = useResults();
  const book = useMemo(() => manuscript(library, shelf.name), [library, shelf.name]);
  const mine = run?.shelf === shelf.name ? run : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` mówi, że w magazynie coś się zmieniło
  const counts = useMemo(() => {
    const of = (tool: BulkTool) => book.chapters.filter((work) => kept.get(tool, work.id)).length;
    return { proofread: of("proofread"), coherence: of("coherence") };
  }, [book, kept, stamp]);
  const [picked, setPicked] = useState<BulkTool | null>(null);
  // Bez wyboru autora: narzędzie serii, która trwa albo właśnie się skończyła, a potem to, które ma wyniki.
  const tool = (isLive(mine) ? mine.tool : null) ?? picked ?? mine?.tool ?? (counts.proofread === 0 && counts.coherence > 0 ? "coherence" : "proofread");
  const ran = mine?.tool === tool ? mine : null;
  const hasResults = ran !== null || counts[tool] > 0;
  const [wanted, setWanted] = useState<"results" | "setup">("results");
  const tab = hasResults && wanted === "results" ? "results" : "setup";

  const setup = <Setup key={tool} shelf={shelf} library={library} tool={tool} other={isLive(run) && !mine ? run : null} onStart={() => setWanted("results")} />;
  return (
    <Modal title="Korekta i spójność" description={shelf.name} wide onClose={onClose}>
      <div className="flex flex-col gap-2">
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={tool} onValueChange={(next) => next && setPicked(next as BulkTool)} disabled={isLive(mine)} aria-label="Narzędzie">
          {(Object.keys(TOOLS) as BulkTool[]).map((key) => (
            <ToggleGroupItem key={key} value={key} className="px-3">
              {TOOLS[key].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Hint>{TOOLS[tool].hint}</Hint>
      </div>
      {!hasResults ? (
        setup
      ) : (
        <Tabs value={tab} onValueChange={(next) => setWanted(next as "results" | "setup")} className="gap-4">
          <TabsList>
            <TabsTrigger value="results">Wyniki</TabsTrigger>
            {/* Jedna seria naraz: następną zaczyna się, gdy ta się skończy. */}
            <TabsTrigger value="setup" disabled={isLive(mine)}>
              Nowe sprawdzanie
            </TabsTrigger>
          </TabsList>
          <TabsContent value="results" className="flex flex-col gap-4">
            {ran && <RunPanel run={ran} library={library} onAgain={() => setWanted("setup")} />}
            <ResultList tool={tool} run={ran} chapters={book.chapters} library={library} kept={kept} />
          </TabsContent>
          <TabsContent value="setup">{setup}</TabsContent>
        </Tabs>
      )}
    </Modal>
  );
}

/** Wybór rozdziałów i zapowiedź: co pójdzie do Claude, jakim modelem i ile może kosztować. */
function Setup({ shelf, library, tool, other, onStart }: { shelf: ShelfView; library: Library; tool: BulkTool; /** Seria innej książki, która jeszcze trwa. */ other: BulkRun | null; onStart(): void }) {
  const { info } = useSync();
  const blocked = useAiBlocked(tool);
  const budget = useBudget();
  const { kept, stamp } = useResults();
  const book = useMemo(() => manuscript(library, shelf.name), [library, shelf.name]);
  const empty = book.chapters.filter((work) => unfitForClaude(work) === "empty").length;
  const long = book.chapters.filter((work) => unfitForClaude(work) === "long");
  const pieces = useMemo(() => {
    const list: ChoicePiece[] = [];
    let number = 0;
    for (const item of book.items) {
      if (item.type === "part") {
        list.push({ type: "part", title: item.title || "Część bez nazwy" });
        continue;
      }
      number += 1;
      const work = item.work;
      if (unfitForClaude(work) === null) list.push({ type: "text", id: work.id, label: `${number}. ${titled(work.title)}`, words: wordsOf(work), ...(work.status ? { status: work.status } : {}) });
    }
    return list;
  }, [book]);
  // Rozdział, który od ostatniego sprawdzenia się nie zmienił, jest na początku odznaczony: drugie takie samo
  // zapytanie kosztuje, a odpowiedź już jest na urządzeniu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` mówi, że w magazynie coś się zmieniło
  const current = useMemo(() => new Set(book.chapters.filter((work) => upToDate(kept, tool, work)).map((work) => work.id)), [book, kept, stamp, tool]);
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const skipped = chosen ?? current;
  const plan = useMemo(() => bulkPlan(library, shelf.name, tool, book.chapters.filter((work) => !skipped.has(work.id)).map((work) => work.id)), [library, shelf.name, tool, book, skipped]);
  const count = plan.chapters.length;
  const words = plan.chapters.reduce((sum, item) => sum + wordsOf(item.work), 0);
  const choice = info ? aiChoice(library.prefs.ai, tool, info.ai.model) : null;

  if (pieces.length === 0) return <Hint>W rękopisie nie ma jeszcze rozdziału z treścią, więc nie ma czego sprawdzać.</Hint>;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Chooser title="Rozdziały do sprawdzenia" pieces={pieces} skipped={skipped} forgotten={null} onChange={setChosen} />
        {current.size > 0 && chosen === null && (
          <Hint>
            {chapters(current.size)} {pluralForm(current.size, "nie zmienił", "nie zmieniły", "nie zmieniło")} się od ostatniego sprawdzenia i {pluralForm(current.size, "jest odznaczony", "są odznaczone", "jest odznaczonych")}: {pluralForm(current.size, "jego wynik czeka", "ich wyniki czekają", "ich wyniki czekają")} na tym urządzeniu.
          </Hint>
        )}
        {empty > 0 && (
          <Hint>
            Na liście nie ma {plural(empty, "rozdziału", "rozdziałów", "rozdziałów")} bez treści.
          </Hint>
        )}
        {long.map((work) => (
          <Hint key={work.id}>Rozdział „{titled(work.title)}” jest za długi, żeby wysłać go w jednym zapytaniu. Podziel go na dwa teksty, a wejdzie na listę.</Hint>
        ))}
      </div>
      {count > 0 && (
        <section aria-label={`Co pójdzie do ${assistantName(tool)}`} className="flex flex-col gap-2 rounded-lg border px-3 py-3 text-sm leading-relaxed" data-testid="check-plan">
          <p>
            Do {assistantName(tool)} {pluralForm(count, "pójdzie", "pójdą", "pójdzie")} <strong className="font-semibold">{chapters(count)}</strong> ({wordsCount(words)}), {count === 1 ? "jednym zapytaniem" : "każdy osobnym zapytaniem"}, razem z uwagami na marginesie i przypisami.
          </p>
          {tool === "coherence" && <ContextNote plan={plan} />}
          {choice && (
            <>
              <p>
                Model: {modelName(choice.model)}, rozumowanie: {AI_EFFORT_LABEL[choice.effort].toLowerCase()}. Zmienisz to w Ustawieniach → AI i dyktowanie.
              </p>
              {viaSubscription(tool, { library, info }) ? (
                // Przez subskrypcję nikt nie liczy od tokenu, więc szacunek w dolarach byłby nieprawdą.
                <p data-testid="check-cost">
                  Zapytania pójdą w ramach Twojej subskrypcji ({channelLabel(aiProviderOf(choice.model), "subscription")}): bez kosztu od tokenu, za to każde zużywa limit planu. Gdy limit się skończy, seria
                  stanie i poczeka.
                </p>
              ) : entryOf(AI_PRICES, choice.model) ? (
                <CostNote cost={bulkCost(plan, choice.model, choice.effort)} budget={budget} past={pastCallCost(library, BULK_KIND[tool], choice.model)} tool={tool} />
              ) : (
                <p>Skryba nie zna ceny tego modelu, więc nie poda szacunku kosztu.</p>
              )}
            </>
          )}
        </section>
      )}
      <BudgetNote />
      {other && (
        <Hint>
          Trwa sprawdzanie książki „{other.shelf}”. Następne zaczniesz, gdy tamto się skończy.
        </Hint>
      )}
      {blocked && <Hint>{blocked}</Hint>}
      <div className="flex justify-end">
        <Button
          disabled={count === 0 || blocked !== null || other !== null}
          onClick={() => {
            if (startRun(shelf.name, tool, plan.chapters.map((item) => item.work.id))) onStart();
          }}
        >
          <ScanSearch data-icon="inline-start" /> {count === 0 ? "Wybierz rozdziały" : `Sprawdź ${chapters(count)}`}
        </Button>
      </div>
    </div>
  );
}

/**
 * Czy wynik na urządzeniu mówi to samo, co powiedziałoby nowe zapytanie. Spójność oceniona w edytorze, bez
 * wcześniejszych rozdziałów, to inne pytanie niż to, które zadaje seria.
 */
const upToDate = (kept: Results, tool: BulkTool, work: Work): boolean => {
  const result = kept.get(tool, work.id);
  return result !== null && isCurrent(result, work.text) && (tool === "proofread" || result.coherence?.context !== undefined);
};

/** Co idzie do Claude razem z rozdziałem przy ocenie spójności. */
function ContextNote({ plan }: { plan: BulkPlan }) {
  const context = plan.context;
  if (!context) return null;
  if (plan.chapters.every((item) => !item.context || (item.context.pieces.length === 0 && item.context.omitted.length === 0))) return <p>Przed {plan.chapters.length === 1 ? "tym rozdziałem" : "tymi rozdziałami"} nie ma w książce żadnej treści, więc tła nie będzie.</p>;
  if (context.synopses.length === 0 && context.omitted.length === 0) return <p>Razem z każdym rozdziałem idą wszystkie wcześniejsze rozdziały książki, w całości, jako tło.</p>;
  return (
    <>
      <p>
        Razem z każdym rozdziałem idą wcześniejsze rozdziały książki jako tło. Wszystkie w całości się nie mieszczą: najbliższe idą w całości
        {context.synopses.length > 0 ? `, a dalsze (${numbersOf(context.synopses)}) przy części zapytań tylko jako Twoje streszczenia.` : "."}
      </p>
      {context.omitted.length > 0 && (
        <p>
          {context.omitted.length === 1 ? "Rozdziału" : "Rozdziałów"} {numbersOf(context.omitted)} {assistantName("coherence")} przy części zapytań nie zobaczy wcale, bo nie {pluralForm(context.omitted.length, "ma", "mają", "mają")} streszczenia. Dopisz je w konspekcie, a będzie wiedział, co się w {context.omitted.length === 1 ? "nim" : "nich"} dzieje.
        </p>
      )}
    </>
  );
}

/** Szacunek kosztu jako przedział i to, jak ma się do progu wydatków autora. */
function CostNote({ cost, budget, past, tool }: { cost: CostRange; budget: AiBudget | null; past: { calls: number; average: number } | null; tool: BulkTool }) {
  const left = budget ? budgetAmounts(budget).left : null;
  return (
    <>
      <p data-testid="check-cost">
        Szacowany koszt: <strong className="font-semibold">od {amount(cost.low)} do {amount(cost.high)}</strong>. Dolna granica to krótkie odpowiedzi, górna to każda odpowiedź dociągnięta do limitu długości; dokładną kwotę poda dopiero odpowiedź.
        {past && ` Dotąd ${tool === "proofread" ? "jedna korekta" : "jedna ocena spójności"} tym modelem kosztowała średnio ${amount(past.average)} (${plural(past.calls, "zapytanie", "zapytania", "zapytań")}).`}
      </p>
      {left !== null && budget && budget.level !== "over" && (
        <p data-testid="check-budget">
          {cost.high <= left
            ? `Nawet górna granica mieści się w tym, co zostało do progu wydatków w tym miesiącu (${usd(left)}).`
            : cost.low > left
              ? `To więcej, niż zostało do progu wydatków w tym miesiącu (${usd(left)}). Próg ostrzega, niczego nie zatrzyma.`
              : `Do progu wydatków w tym miesiącu zostało ${usd(left)}, a górna granica to więcej. Próg ostrzega, niczego nie zatrzyma.`}
        </p>
      )}
    </>
  );
}

/** Seria, która trwa, czeka albo się skończyła, z przyciskami do niej. */
function RunPanel({ run, library, onAgain }: { run: BulkRun; library: Library; onAgain(): void }) {
  const { link } = useSync();
  const counts = tally(run);
  const at = position(run);
  const reading = run.items.find((item) => item.state === "running");
  const live = run.status !== "ended";
  const spent = totalSpent(library) - run.spentBefore;
  return (
    <section aria-label="Przebieg sprawdzania" className="flex flex-col gap-3 rounded-lg border px-3 py-3 text-sm leading-relaxed" data-testid="check-run" data-status={run.status}>
      <div className="flex flex-col gap-1.5">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-medium">{live ? (run.status === "paused" ? "Sprawdzanie czeka" : run.status === "stopping" ? "Zatrzymuję" : "Sprawdzanie trwa") : run.stopped ? "Sprawdzanie zatrzymane" : "Sprawdzanie skończone"}</span>
          <span className="text-muted-foreground tabular-nums">
            {at} z {run.items.length}
          </span>
        </p>
        <Progress value={(100 * (at - counts.running)) / run.items.length} aria-label={`Sprawdzone rozdziały: ${at - counts.running} z ${run.items.length}`} />
      </div>
      {/* Przebieg mówi o sobie czytnikowi ekranu przy każdej zmianie rozdziału. */}
      <div role="status" className="flex flex-col gap-1">
        {run.status === "running" && (reading ? <Spinner label={`${assistantName(run.tool)} czyta rozdział ${reading.number}: „${titled(reading.title)}”`} /> : <Spinner label="Przygotowuję następny rozdział…" />)}
        {run.status === "stopping" && <p>{assistantName(run.tool)} kończy rozdział, który właśnie czyta; następne już nie pójdą.</p>}
        {run.pause && (
          <p className="flex items-start gap-2">
            <Pause className="mt-1 size-3.5 shrink-0" aria-hidden />
            <span>{run.pause.text}</span>
          </p>
        )}
        {!live && <p>{capital(outcome(run))}.</p>}
      </div>
      {live && <p className="text-xs text-muted-foreground">Możesz zamknąć to okno i pisać dalej: sprawdzanie idzie, dopóki Skryba jest otwarta w tej karcie. Wyniki, które już przyszły, zostają na urządzeniu.</p>}
      {spent > 0 && <p className="text-xs text-muted-foreground tabular-nums">Od początku tego sprawdzania pomoc AI kosztowała {amount(spent)}.</p>}
      {/* Seria płaci rozdział po rozdziale, więc próg pada najczęściej tutaj; komunikat leżałby na liście wyników. */}
      <BudgetNote then="narzędzia AI działają dalej" />
      <div className="flex flex-wrap gap-2">
        {run.status === "paused" && (
          <Button size="sm" onClick={resumeRun} disabled={link !== "online"}>
            <Play data-icon="inline-start" /> Wznów
          </Button>
        )}
        {live && (
          <Button size="sm" variant="outline" onClick={stopRun} disabled={run.status === "stopping"}>
            <Square data-icon="inline-start" /> {run.status === "paused" ? "Zakończ" : "Zatrzymaj"}
          </Button>
        )}
        {!live && counts.failed > 0 && (
          <Button size="sm" onClick={retryFailed} disabled={link !== "online"}>
            <RotateCcw data-icon="inline-start" /> Powtórz nieudane ({counts.failed})
          </Button>
        )}
        {!live && counts.waiting > 0 && (
          <Button size="sm" variant={counts.failed > 0 ? "outline" : "default"} onClick={resumeRun} disabled={link !== "online"}>
            <Play data-icon="inline-start" /> Sprawdź pozostałe ({counts.waiting})
          </Button>
        )}
        {!live && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              dismissRun();
              onAgain();
            }}
          >
            Nowe sprawdzanie
          </Button>
        )}
      </div>
    </section>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Co zostało z wyniku do przejrzenia, słowami. */
export function resultLine(result: KeptResult, text: string): { text: string; open: boolean } {
  const changed = isCurrent(result, text) ? "" : " · rozdział zmieniony od sprawdzenia";
  if (result.tool === "coherence") {
    const count = result.coherence?.findings.length ?? 0;
    return { text: `${count === 0 ? "bez uwag" : plural(count, "uwaga", "uwagi", "uwag")}${changed}`, open: count > 0 };
  }
  const all = result.proofread?.suggestions.length ?? 0;
  if (all === 0) return { text: `bez błędów${changed}`, open: false };
  const open = openSuggestions(result);
  // Tak samo liczy panel w edytorze: poprawka, której fragmentu nie ma już w tekście, nie ma czego poprawić.
  const located = locate(text, open).length;
  if (located > 0) return { text: `${plural(located, "poprawka", "poprawki", "poprawek")} do przejrzenia${changed}`, open: true };
  return { text: `${open.length > 0 ? "fragmentów z poprawek nie ma już w tekście" : "wszystkie poprawki rozpatrzone"}${open.length > 0 ? "" : changed}`, open: false };
}

/** Rozdziały serii i te, które mają wynik z wcześniej, w kolejności książki. */
function ResultList({ tool, run, chapters: list, library, kept }: { tool: BulkTool; run: BulkRun | null; chapters: readonly Work[]; library: Library; kept: Results }) {
  const items = new Map(run?.items.map((item) => [item.workId, item]));
  const rows: { id: string; number: number; title: string; item: RunItem | null; work: Work | null; result: KeptResult | null }[] = [];
  for (const [index, work] of list.entries()) {
    const item = items.get(work.id) ?? null;
    const result = kept.get(tool, work.id);
    items.delete(work.id);
    if (item || result) rows.push({ id: work.id, number: index + 1, title: work.title, item, work, result });
  }
  // Rozdział, który w trakcie serii wyszedł z rękopisu: stoi na końcu, z powodem, zamiast zniknąć bez śladu.
  for (const item of items.values()) rows.push({ id: item.workId, number: item.number, title: entryOf(library.works, item.workId)?.title ?? item.title, item, work: null, result: null });
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y overflow-hidden rounded-lg border" data-testid="check-results">
        {rows.map((row) => {
          const { text, tone } = stateOf(row.item, row.result, row.work);
          const opens = row.result !== null && row.work !== null && row.item?.state !== "running" && row.item?.state !== "waiting";
          const inside = (
            <>
              <span className="min-w-0 text-sm leading-snug font-medium [overflow-wrap:anywhere]">
                {row.number}. {titled(row.title)}
              </span>
              <span className={cn("text-xs leading-relaxed", tone === "bad" ? "text-del" : tone === "open" ? "text-foreground" : "text-muted-foreground")}>
                {tone === "bad" && <CircleAlert className="mr-1 inline size-3.5 align-[-0.2em]" aria-hidden />}
                {text}
                {row.result && <span className="text-muted-foreground"> · {formatRelative(row.result.at)}</span>}
              </span>
            </>
          );
          return (
            <li key={row.id} data-state={row.item?.state ?? "kept"}>
              {opens ? (
                <button type="button" className="flex min-h-11 w-full flex-col justify-center gap-0.5 px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset" onClick={() => openResult(row.id, tool)}>
                  {inside}
                </button>
              ) : (
                <div className="flex min-h-11 flex-col justify-center gap-0.5 px-3 py-2">{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
      <Hint>
        Rozdział otwiera się w edytorze z panelem, w którym czeka ten wynik; model nie jest pytany drugi raz.{" "}
        {kept.volatile ? "W tej przeglądarce wyniki zostają tylko do zamknięcia karty." : "Wyniki leżą na tym urządzeniu, nie w bibliotece: na innych urządzeniach ich nie zobaczysz."}
      </Hint>
    </div>
  );
}

/** Co mówi wiersz rozdziału: najpierw o serii, a gdy ta jest za nim — o wyniku. */
function stateOf(item: RunItem | null, result: KeptResult | null, work: Work | null): { text: ReactNode; tone: "bad" | "open" | "quiet" } {
  if (item?.state === "running") return { text: "W czytaniu…", tone: "open" };
  if (item?.state === "waiting") return { text: "czeka na swoją kolej", tone: "quiet" };
  if (item?.state === "failed") return { text: `Nie udało się: ${item.reason ?? "Coś poszło nie tak."}${result ? " Zostaje wynik z poprzedniego razu." : ""}`, tone: "bad" };
  if (item?.state === "skipped") return { text: `Pominięty: ${item.reason ?? ""}`, tone: "quiet" };
  if (!result || !work) return { text: "bez wyniku", tone: "quiet" };
  const line = resultLine(result, work.text);
  return { text: line.text, tone: line.open ? "open" : "quiet" };
}

/** Seria w toku, gdy jej okno jest zamknięte: wiersz w widoku książki, z którego się do niej wraca. */
export function CheckStatus({ shelf }: { shelf: string }) {
  const { run, dialog } = useBulk();
  if (!isLive(run) || run.shelf !== shelf || dialog === shelf) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-3 py-2 text-sm" data-testid="check-status">
      <span>
        {TOOLS[run.tool].label}: {run.status === "paused" ? "czeka" : "trwa"}, {position(run)} z {run.items.length}
      </span>
      <Button size="sm" variant="outline" onClick={() => openBulk(shelf)}>
        Pokaż
      </Button>
    </div>
  );
}

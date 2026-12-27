import { BookOpen, Check, ExternalLink, ScanSearch, SpellCheck, X } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { type AiTask, type CoherenceResult, type DefinitionResult, type FindingSeverity, type Suggestion, type SuggestionCategory, type Work, precedingChapters } from "@skryba/core";
import { aiMissing, assistantName } from "../lib/assistant.ts";
import { formatRelative, plural, pluralForm } from "../lib/history.ts";
import { type KeptResult, isCurrent, openSuggestions, printOf, results, useKeptResult } from "../lib/results.ts";
import { sync, useSync } from "../sync.ts";
import { BudgetNote } from "./budget.tsx";
import type { EditorHandle, Mark } from "./Editor.tsx";
import { Chip, ErrorNote, Hint, Panel, Spinner, errorMessage } from "./ui.tsx";

export interface PanelProps {
  work: Work;
  editor: RefObject<EditorHandle | null>;
  onClose(): void;
}

/**
 * Rośnie, gdy w edytorze zmienia się treść (z `selection` także zaznaczenie). Panel liczy wtedy na nowo
 * to, co wziął z tekstu, zamiast trzymać pozycje i zaznaczenie sprzed zmiany.
 */
export function useEditorTick(editor: RefObject<EditorHandle | null>, selection = false): number {
  const [tick, setTick] = useState(0);
  useEffect(() => editor.current?.watch((docChanged) => (docChanged || selection) && setTick((n) => n + 1)), [editor, selection]);
  return tick;
}

/** Wspólny komunikat, gdy tego zadania nie da się teraz zlecić. */
export function useAiBlocked(task: AiTask): string | null {
  const { link, info, library } = useSync();
  if (link !== "online") return "Do tej funkcji potrzebne jest połączenie z serwerem. Pisać możesz bez niego.";
  return aiMissing(task, { library, info });
}

const CATEGORY_TONE: Record<SuggestionCategory, "del" | "warn" | "accent" | "plain"> = {
  ortografia: "del",
  interpunkcja: "warn",
  gramatyka: "accent",
  styl: "plain",
};

interface Located extends Suggestion {
  key: number;
  from: number;
}

/** Odnajduje poprawki w aktualnym tekście; te, których fragmentu już nie ma, pomija. */
export function locate(text: string, suggestions: (Suggestion & { key: number })[]): Located[] {
  const taken: [number, number][] = [];
  const located: Located[] = [];
  for (const suggestion of suggestions) {
    if (!suggestion.original || suggestion.original === suggestion.replacement) continue;
    let from = text.indexOf(suggestion.original);
    while (from >= 0 && taken.some(([a, b]) => from < b && from + suggestion.original.length > a)) {
      from = text.indexOf(suggestion.original, from + 1);
    }
    if (from < 0) continue;
    taken.push([from, from + suggestion.original.length]);
    located.push({ ...suggestion, from });
  }
  return located.sort((a, b) => a.from - b.from);
}

/**
 * Skąd jest wynik w panelu: kiedy przyszedł i czy tekst jest dalej ten sam. Wynik zostaje na urządzeniu
 * (`lib/results.ts`), więc panel otwarty ponownie pokazuje go bez drugiego płatnego zapytania.
 */
function KeptNote({ kept, text }: { kept: KeptResult; text: string }) {
  return (
    <p className="text-xs leading-relaxed text-ink-3" data-testid="kept-note">
      Sprawdzone {formatRelative(kept.at)}.{!isCurrent(kept, text) && " Tekst zmienił się od tego czasu; nowy wynik da „Sprawdź ponownie”."}
    </p>
  );
}

export function ProofreadPanel({ work, editor, onClose, onApplied }: PanelProps & { onApplied(count: number): void }) {
  const blocked = useAiBlocked("proofread");
  const [error, setError] = useState<string | null>(null);
  const { kept, busy } = useKeptResult("proofread", work.id);
  const result = kept?.proofread ?? null;
  const open = useMemo(() => openSuggestions(kept), [kept]);
  const [active, setActive] = useState<number | null>(null);
  const version = useEditorTick(editor);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` wymusza przeliczenie po zmianie tekstu w edytorze
  const located = useMemo(() => locate(editor.current?.getText() ?? "", open), [open, version, editor]);

  useEffect(() => {
    const marks: Mark[] = located.map((s) => ({ from: s.from, to: s.from + s.original.length, active: s.key === active }));
    editor.current?.setMarks(marks);
  }, [located, active, editor]);

  useEffect(() => {
    const handle = editor.current;
    return () => handle?.setMarks([]);
  }, [editor]);

  const run = async () => {
    setError(null);
    try {
      const text = editor.current?.getText() ?? work.text;
      const response = await results().during("proofread", work.id, sync().backend.proofread(work.id, text));
      // Odpowiedź jest zapłacona, więc zostaje także wtedy, gdy autor zamknął tymczasem panel albo tekst.
      results().put({ tool: "proofread", workId: work.id, at: new Date().toISOString(), revisionId: work.headRevisionId, print: printOf(text), proofread: response });
      setActive(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const applyMany = (items: Located[]) => {
    const handle = editor.current;
    if (!handle || items.length === 0) return;
    // Pozycje liczone na nowo tuż przed zmianą: od pokazania listy tekst mógł się zmienić, a poprawka
    // wstawiona pod dawną pozycją zamazałaby to, co autor tymczasem napisał. Czego już nie ma, zostaje.
    const wanted = new Set(items.map((i) => i.key));
    const before = handle.getText();
    const found = locate(before, open).filter((s) => wanted.has(s.key));
    if (found.length === 0) return;
    // Od końca tekstu, żeby wcześniejsze pozycje pozostały aktualne.
    for (const item of found.sort((a, b) => b.from - a.from)) {
      handle.replace(item.from, item.from + item.original.length, item.replacement);
    }
    results().markDone(work.id, found.map((i) => i.key), { from: before, to: handle.getText() });
    onApplied(found.length);
  };

  const dismiss = (key: number) => results().markDone(work.id, [key]);
  const certain = located.filter((s) => s.category === "ortografia" || s.category === "interpunkcja");
  const lost = open.length - located.length;

  return (
    <Panel title="Korekta" onClose={onClose}>
      <Hint>
        {assistantName("proofread")} wskaże błędy ortograficzne, interpunkcyjne i gramatyczne. Każdą poprawkę przyjmujesz albo pomijasz osobno;
        tekst zmienia się dopiero po Twojej decyzji.
      </Hint>
      {blocked ? (
        <Hint>{blocked}</Hint>
      ) : (
        <>
          <BudgetNote />
          <button type="button" className="btn-primary w-full" onClick={run} disabled={busy}>
            <SpellCheck className="size-4" aria-hidden /> {result ? "Sprawdź ponownie" : "Sprawdź tekst"}
          </button>
        </>
      )}
      {busy && <Spinner label={`${assistantName("proofread")} czyta tekst…`} />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && !busy && (
        <>
          <p className="rounded-lg bg-paper-3 px-3 py-2 text-sm leading-relaxed">{result.summary}</p>
          {kept && <KeptNote kept={kept} text={editor.current?.getText() ?? work.text} />}
          {located.length === 0 ? (
            <Hint>{result.suggestions.length === 0 ? "Nie znalazłem błędów." : "Wszystkie poprawki rozpatrzone."}</Hint>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink-2">Zostało: {plural(located.length, "poprawka", "poprawki", "poprawek")}</p>
              {certain.length > 1 && (
                <button type="button" className="btn" onClick={() => applyMany(certain)}>
                  Przyjmij ortografię i interpunkcję ({certain.length})
                </button>
              )}
            </div>
          )}
          {lost > 0 && <Hint>{plural(lost, "poprawka dotyczy", "poprawki dotyczą", "poprawek dotyczy")} fragmentów, które już zmieniłeś.</Hint>}
          <ul className="space-y-2">
            {located.map((s) => (
              <li
                key={s.key}
                className={`card p-3 ${active === s.key ? "border-primary" : ""}`}
              >
                <button
                  type="button"
                  className="w-full text-left"
                  onClick={() => {
                    setActive(s.key);
                    editor.current?.reveal(s.from, s.from + s.original.length);
                  }}
                >
                  <Chip tone={CATEGORY_TONE[s.category]}>{s.category}</Chip>
                  <span className="diff mt-2 block font-serif text-[15px] leading-relaxed">
                    <del>{s.original}</del> <ins>{s.replacement}</ins>
                  </span>
                  <span className="mt-1.5 block text-sm text-ink-2">{s.explanation}</span>
                </button>
                <div className="mt-2.5 flex gap-2">
                  <button type="button" className="btn-primary flex-1" onClick={() => applyMany([s])}>
                    <Check className="size-4" aria-hidden /> Popraw
                  </button>
                  <button type="button" className="btn flex-1" onClick={() => dismiss(s.key)}>
                    <X className="size-4" aria-hidden /> Pomiń
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

const DICTIONARIES = [
  { name: "WSJP PAN", url: (w: string) => `https://wsjp.pl/szukaj/podstawowe/wyniki?szukaj=${encodeURIComponent(w)}` },
  { name: "SJP PWN", url: (w: string) => `https://sjp.pwn.pl/szukaj/${encodeURIComponent(w)}.html` },
  { name: "Wikisłownik", url: (w: string) => `https://pl.wiktionary.org/wiki/${encodeURIComponent(w)}` },
];

export function DictionaryPanel({ editor, onClose }: PanelProps) {
  const blocked = useAiBlocked("define");
  const [word, setWord] = useState("");
  const [context, setContext] = useState("");
  /** Miejsce słowa wziętego z tekstu razem z tym, co tam wtedy stało. */
  const [range, setRange] = useState<{ from: number; to: number; text: string } | null>(null);
  /** Tekst zmienił się w miejscu słowa: synonimu nie ma już gdzie wstawić. */
  const [moved, setMoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DefinitionResult | null>(null);
  /** Numer ostatniego pytania: odpowiedź na wcześniejsze, która przyjdzie później, jest pomijana. */
  const asked = useRef(0);

  const lookup = async (term: string, sentence: string) => {
    if (!term.trim()) return;
    const mine = ++asked.current;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const found = await sync().backend.define(term.trim(), sentence);
      if (mine === asked.current) setResult(found);
    } catch (e) {
      if (mine === asked.current) setError(errorMessage(e));
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  };

  // Miejsce słowa wędruje razem z tekstem, gdy autor pisze przed nim albo za nim.
  useEffect(() => editor.current?.watch((docChanged, mapPos) => docChanged && setRange((kept) => kept && { ...kept, from: mapPos(kept.from, 1), to: mapPos(kept.to, -1) })), [editor]);

  const fromEditor = (search: boolean) => {
    const selection = editor.current?.selection();
    if (!selection?.text.trim()) return;
    setWord(selection.text.trim());
    setContext(selection.context);
    setRange({ from: selection.from, to: selection.to, text: selection.text });
    setMoved(false);
    if (search && !blocked) void lookup(selection.text, selection.context);
  };

  const insert = (synonym: string) => {
    const handle = editor.current;
    if (!range || !handle) return;
    // Synonim trafia tylko tam, gdzie dalej stoi słowo, o które pytał autor: gdy sam je zmienił
    // albo skasował, nie ma już czego zastępować.
    if (handle.getText().slice(range.from, range.to) !== range.text) {
      setRange(null);
      setMoved(true);
      return;
    }
    handle.replace(range.from, range.to, synonym);
    setRange({ from: range.from, to: range.from + synonym.length, text: synonym });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: jednorazowo przy otwarciu panelu
  useEffect(() => fromEditor(true), []);

  const trimmed = word.trim();
  return (
    <Panel title="Słownik" onClose={onClose}>
      <Hint>Zaznacz słowo lub zwrot w tekście (albo ustaw w nim kursor) i sprawdź znaczenie, pisownię i synonimy.</Hint>
      {!blocked && <BudgetNote />}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) void lookup(word, context);
        }}
      >
        <input
          className="field"
          value={word}
          onChange={(e) => {
            setWord(e.target.value);
            setRange(null);
            setMoved(false);
          }}
          placeholder="słowo lub zwrot"
          aria-label="Słowo do sprawdzenia"
        />
        <button type="submit" className="btn-primary shrink-0" disabled={busy || !trimmed || Boolean(blocked)}>
          <BookOpen className="size-4" aria-hidden /> Sprawdź
        </button>
      </form>
      <button type="button" className="btn w-full" onClick={() => fromEditor(true)}>
        Weź słowo z tekstu
      </button>
      {blocked && <Hint>{blocked}</Hint>}
      {busy && <Spinner label="Szukam znaczenia…" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && (
        <div className="space-y-3">
          <div>
            <p className="font-serif text-2xl font-semibold">{result.lemma}</p>
            <p className="text-sm text-ink-3">{result.partOfSpeech}</p>
          </div>
          {result.spellingNote && (
            <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn">{result.spellingNote}</p>
          )}
          <ol className="list-decimal space-y-1.5 pl-5 font-serif text-[16px] leading-relaxed">
            {result.definitions.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ol>
          {result.fitsContext && (
            <div>
              <p className="label mb-1">W Twoim zdaniu</p>
              <p className="text-sm leading-relaxed">{result.fitsContext}</p>
            </div>
          )}
          {result.synonyms.length > 0 && (
            <div>
              <p className="label mb-1.5">Synonimy{range ? " — kliknij, by wstawić" : ""}</p>
              <div className="flex flex-wrap gap-1.5">
                {result.synonyms.map((synonym) => (
                  <button
                    key={synonym}
                    type="button"
                    className="rounded-full border border-line px-2.5 py-1 font-serif text-[15px] hover:bg-paper-3 disabled:opacity-100"
                    disabled={!range}
                    onClick={() => insert(synonym)}
                  >
                    {synonym}
                  </button>
                ))}
              </div>
              {moved && <Hint>To słowo zmieniło się w tekście od chwili sprawdzenia. Weź słowo z tekstu jeszcze raz, żeby wstawić synonim.</Hint>}
            </div>
          )}
          {result.examples.length > 0 && (
            <div>
              <p className="label mb-1">Przykłady</p>
              <ul className="space-y-1 font-serif text-[15px] leading-relaxed text-ink-2 italic">
                {result.examples.map((example) => (
                  <li key={example}>{example}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {trimmed && (
        <div>
          <p className="label mb-1.5">Słowniki w sieci</p>
          <div className="flex flex-wrap gap-2">
            {DICTIONARIES.map((dictionary) => (
              <a key={dictionary.name} className="btn" href={dictionary.url(result?.lemma || trimmed)} target="_blank" rel="noreferrer noopener">
                {dictionary.name} <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

const SEVERITY_TONE: Record<FindingSeverity, "del" | "warn" | "plain"> = {
  sprzeczność: "del",
  niejasność: "warn",
  drobiazg: "plain",
};

/** Z czym Claude porównał rozdział; serwer, który tła nie dokłada, nic o nim nie mówi. */
function contextLine(context: CoherenceResult["context"]): string {
  if (!context) return "Serwer jest starszy niż ta aplikacja i nie dołożył wcześniejszych rozdziałów: ocena dotyczy samego tekstu.";
  if (context.whole + context.synopses + context.omitted === 0) return "Przed tym rozdziałem nie ma w książce żadnej treści, więc ocena dotyczy samego tekstu.";
  const parts = [
    ...(context.whole > 0 ? [`${plural(context.whole, "rozdział", "rozdziały", "rozdziałów")} w całości`] : []),
    ...(context.synopses > 0 ? [`${plural(context.synopses, "rozdział", "rozdziały", "rozdziałów")} jako streszczenie`] : []),
  ];
  const missing = context.omitted > 0 ? ` Zabrakło ${plural(context.omitted, "rozdziału", "rozdziałów", "rozdziałów")}: ${pluralForm(context.omitted, "nie zmieścił się, a nie ma", "nie zmieściły się, a nie mają", "nie zmieściły się, a nie mają")} streszczenia.` : "";
  return `Ocena razem z tym, co stoi przed rozdziałem${parts.length > 0 ? `: ${parts.join(" i ")}` : ""}.${missing}`;
}

export function CoherencePanel({ work, editor, onClose }: PanelProps) {
  const blocked = useAiBlocked("coherence");
  const { library } = useSync();
  const { kept, busy } = useKeptResult("coherence", work.id);
  const [withShelf, setWithShelf] = useState(false);
  // Wynik z serii po rozdziałach powstał z tym, co stoi przed rozdziałem, więc ponowne sprawdzenie zaczyna od tego samego.
  const [withPreceding, setWithPreceding] = useState(kept?.series === true);
  const [onlySelection, setOnlySelection] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ocena samego zaznaczenia dotyczy fragmentu, więc nie zastępuje na urządzeniu oceny całego tekstu.
  const [part, setPart] = useState<CoherenceResult | null>(null);
  const result = part ?? kept?.coherence ?? null;

  const neighbours = Object.values(library.works).filter((w) => w.shelf === work.shelf && w.id !== work.id && !w.trashed).length;
  // Rozdział książki da się ocenić razem z tym, co stoi przed nim w konspekcie; dla innych tekstów tego wyboru nie ma.
  const earlier = useMemo(() => {
    const context = precedingChapters(library, work.id);
    return context ? context.pieces.length + context.omitted.length : 0;
  }, [library, work.id]);
  const preceding = withPreceding && earlier > 0;
  // Zaznaczenie zrobione przy otwartym panelu też się liczy: panel odświeża się razem z nim.
  useEditorTick(editor, true);
  const selection = editor.current?.selection();
  const hasSelection = Boolean(selection && selection.to - selection.from > 20);

  const run = async () => {
    setError(null);
    try {
      const text = editor.current?.getText() ?? work.text;
      // Zaznaczenie czytane w chwili pytania; gdy autor je zdjął, ocena dotyczy całego tekstu.
      const picked = editor.current?.selection();
      const focus = onlySelection && picked && picked.to - picked.from > 20 ? picked.text : null;
      const response = await results().during("coherence", work.id, sync().backend.coherence(work.id, text, focus, withShelf && !preceding, preceding));
      if (focus) setPart(response);
      else {
        setPart(null);
        results().put({ tool: "coherence", workId: work.id, at: new Date().toISOString(), revisionId: work.headRevisionId, print: printOf(text), coherence: response, ...(preceding ? { series: true } : {}) });
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const show = (quote: string) => {
    const text = editor.current?.getText() ?? "";
    const from = text.indexOf(quote);
    if (from >= 0) editor.current?.reveal(from, from + quote.length);
  };

  return (
    <Panel title="Sens i spójność" onClose={onClose}>
      <Hint>
        {assistantName("coherence")} przeczyta tekst jak redaktor: szuka sprzeczności, urwanych wątków i zdań, których sensu nie da się
        odtworzyć. Niczego nie zmienia — dostajesz listę uwag.
      </Hint>
      <fieldset className="space-y-2 text-sm">
        <label className={`flex items-start gap-2 ${hasSelection ? "" : "text-ink-3"}`}>
          <input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={onlySelection && hasSelection} disabled={!hasSelection} onChange={(e) => setOnlySelection(e.target.checked)} />
          <span>Oceń tylko zaznaczony fragment na tle całego tekstu{hasSelection ? "" : " (najpierw zaznacz fragment)"}</span>
        </label>
        {earlier > 0 && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-(--primary)"
              checked={preceding}
              onChange={(e) => {
                setWithPreceding(e.target.checked);
                if (e.target.checked) setWithShelf(false);
              }}
            />
            <span>Porównaj z tym, co stoi przed tym rozdziałem w książce ({plural(earlier, "rozdział", "rozdziały", "rozdziałów")})</span>
          </label>
        )}
        <label className={`flex items-start gap-2 ${neighbours > 0 ? "" : "text-ink-3"}`}>
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-(--primary)"
            checked={withShelf && neighbours > 0}
            disabled={neighbours === 0}
            onChange={(e) => {
              setWithShelf(e.target.checked);
              // Tło jest jedno: wcześniejsze rozdziały albo cały zbiór.
              if (e.target.checked) setWithPreceding(false);
            }}
          />
          <span>
            Porównaj też z innymi tekstami ze zbioru „{work.shelf}” ({neighbours}) — przydatne, gdy to części jednej całości
          </span>
        </label>
      </fieldset>
      {blocked ? (
        <Hint>{blocked}</Hint>
      ) : (
        <>
          <BudgetNote />
          <button type="button" className="btn-primary w-full" onClick={run} disabled={busy}>
            <ScanSearch className="size-4" aria-hidden /> {result ? "Sprawdź ponownie" : "Sprawdź spójność"}
          </button>
        </>
      )}
      {busy && <Spinner label={`${assistantName("coherence")} czyta uważnie; to może potrwać minutę…`} />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && !busy && (
        <>
          <p className="rounded-lg bg-paper-3 px-3 py-2 text-sm leading-relaxed">{result.summary}</p>
          {!part && kept && <KeptNote kept={kept} text={editor.current?.getText() ?? work.text} />}
          {!part && kept?.series && <Hint>{contextLine(kept.coherence?.context)}</Hint>}
          <ul className="space-y-2">
            {result.findings.map((finding) => (
              <li key={`${finding.quote}-${finding.issue}`} className="card p-3">
                <Chip tone={SEVERITY_TONE[finding.severity]}>{finding.severity}</Chip>
                <button type="button" className="mt-2 block w-full border-l-2 border-line pl-2.5 text-left font-serif text-[15px] leading-relaxed text-ink-2 italic hover:border-primary" onClick={() => show(finding.quote)}>
                  „{finding.quote}”
                </button>
                <p className="mt-2 text-sm leading-relaxed">{finding.issue}</p>
                {finding.suggestion && <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{finding.suggestion}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

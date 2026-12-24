import { BookOpen, Check, ExternalLink, MessageCircleQuestion, ScanSearch, SpellCheck, X } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type {
  CoherenceResult,
  DefinitionResult,
  FindingSeverity,
  ProofreadResult,
  Suggestion,
  SuggestionCategory,
  Work,
} from "@skryba/core";
import { plural } from "../lib/history.ts";
import { sync, useSync } from "../sync.ts";
import { BudgetNote } from "./budget.tsx";
import type { EditorHandle, Mark } from "./Editor.tsx";
import { Chip, ErrorNote, Hint, Panel, Spinner, errorMessage } from "./ui.tsx";

interface PanelProps {
  work: Work;
  editor: RefObject<EditorHandle | null>;
  onClose(): void;
}

/**
 * Rośnie, gdy w edytorze zmienia się treść (z `selection` także zaznaczenie). Panel liczy wtedy na nowo
 * to, co wziął z tekstu, zamiast trzymać pozycje i zaznaczenie sprzed zmiany.
 */
function useEditorTick(editor: RefObject<EditorHandle | null>, selection = false): number {
  const [tick, setTick] = useState(0);
  useEffect(() => editor.current?.watch((docChanged) => (docChanged || selection) && setTick((n) => n + 1)), [editor, selection]);
  return tick;
}

/** Wspólny komunikat, gdy funkcje Claude nie są teraz dostępne. */
export function useAiBlocked(): string | null {
  const { link, info } = useSync();
  if (link !== "online") return "Do tej funkcji potrzebne jest połączenie z serwerem. Pisać możesz bez niego.";
  if (info && !info.ai.available) return "Na serwerze nie ustawiono klucza API Anthropic, więc funkcje Claude są wyłączone.";
  return null;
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

export function ProofreadPanel({ work, editor, onClose, onApplied }: PanelProps & { onApplied(count: number): void }) {
  const blocked = useAiBlocked();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProofreadResult | null>(null);
  const [open, setOpen] = useState<(Suggestion & { key: number })[]>([]);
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
    setBusy(true);
    setError(null);
    try {
      const response = await sync().backend.proofread(work.id, editor.current?.getText() ?? work.text);
      setResult(response);
      setOpen(response.suggestions.map((s, key) => ({ ...s, key })));
      setActive(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const applyMany = (items: Located[]) => {
    const handle = editor.current;
    if (!handle || items.length === 0) return;
    // Pozycje liczone na nowo tuż przed zmianą: od pokazania listy tekst mógł się zmienić, a poprawka
    // wstawiona pod dawną pozycją zamazałaby to, co autor tymczasem napisał. Czego już nie ma, zostaje.
    const wanted = new Set(items.map((i) => i.key));
    const found = locate(handle.getText(), open).filter((s) => wanted.has(s.key));
    if (found.length === 0) return;
    // Od końca tekstu, żeby wcześniejsze pozycje pozostały aktualne.
    for (const item of found.sort((a, b) => b.from - a.from)) {
      handle.replace(item.from, item.from + item.original.length, item.replacement);
    }
    const done = new Set(found.map((i) => i.key));
    setOpen((list) => list.filter((s) => !done.has(s.key)));
    onApplied(found.length);
  };

  const dismiss = (key: number) => setOpen((list) => list.filter((s) => s.key !== key));
  const certain = located.filter((s) => s.category === "ortografia" || s.category === "interpunkcja");
  const lost = open.length - located.length;

  return (
    <Panel title="Korekta" onClose={onClose}>
      <Hint>
        Claude wskaże błędy ortograficzne, interpunkcyjne i gramatyczne. Każdą poprawkę przyjmujesz albo pomijasz osobno;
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
      {busy && <Spinner label="Claude czyta tekst…" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && !busy && (
        <>
          <p className="rounded-lg bg-paper-3 px-3 py-2 text-sm leading-relaxed">{result.summary}</p>
          {located.length === 0 ? (
            <Hint>{result.suggestions.length === 0 ? "Nie znalazłem błędów." : "Wszystkie poprawki rozpatrzone."}</Hint>
          ) : (
            <div className="flex items-center justify-between gap-2">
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
  const blocked = useAiBlocked();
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

export function CoherencePanel({ work, editor, onClose }: PanelProps) {
  const blocked = useAiBlocked();
  const { library } = useSync();
  const [withShelf, setWithShelf] = useState(false);
  const [onlySelection, setOnlySelection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CoherenceResult | null>(null);

  const neighbours = Object.values(library.works).filter((w) => w.shelf === work.shelf && w.id !== work.id && !w.trashed).length;
  // Zaznaczenie zrobione przy otwartym panelu też się liczy: panel odświeża się razem z nim.
  useEditorTick(editor, true);
  const selection = editor.current?.selection();
  const hasSelection = Boolean(selection && selection.to - selection.from > 20);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const text = editor.current?.getText() ?? work.text;
      // Zaznaczenie czytane w chwili pytania; gdy autor je zdjął, ocena dotyczy całego tekstu.
      const picked = editor.current?.selection();
      const focus = onlySelection && picked && picked.to - picked.from > 20 ? picked.text : null;
      setResult(await sync().backend.coherence(work.id, text, focus, withShelf));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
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
        Claude przeczyta tekst jak redaktor: szuka sprzeczności, urwanych wątków i zdań, których sensu nie da się
        odtworzyć. Niczego nie zmienia — dostajesz listę uwag.
      </Hint>
      <fieldset className="space-y-2 text-sm">
        <label className={`flex items-start gap-2 ${hasSelection ? "" : "text-ink-3"}`}>
          <input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={onlySelection && hasSelection} disabled={!hasSelection} onChange={(e) => setOnlySelection(e.target.checked)} />
          <span>Oceń tylko zaznaczony fragment na tle całego tekstu{hasSelection ? "" : " (najpierw zaznacz fragment)"}</span>
        </label>
        <label className={`flex items-start gap-2 ${neighbours > 0 ? "" : "text-ink-3"}`}>
          <input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={withShelf && neighbours > 0} disabled={neighbours === 0} onChange={(e) => setWithShelf(e.target.checked)} />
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
      {busy && <Spinner label="Claude czyta uważnie; to może potrwać minutę…" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && !busy && (
        <>
          <p className="rounded-lg bg-paper-3 px-3 py-2 text-sm leading-relaxed">{result.summary}</p>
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

export function AskPanel({ work, editor, onClose }: PanelProps) {
  const blocked = useAiBlocked();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<{ question: string; answer: string }[]>([]);

  const ask = async () => {
    const asked = question.trim();
    if (!asked) return;
    setBusy(true);
    setError(null);
    try {
      const { answer } = await sync().backend.ask(work.id, editor.current?.getText() ?? work.text, asked);
      setExchanges((list) => [{ question: asked, answer }, ...list]);
      setQuestion("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Zapytaj o tekst" onClose={onClose}>
      <Hint>Zadaj Claude pytanie o ten tekst: o postać, tempo, zakończenie, o to, co czytelnik zrozumie z danej sceny.</Hint>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <textarea className="field min-h-24 py-2" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="np. Czy zakończenie wynika z tego, co wiemy o bohaterze?" aria-label="Pytanie o tekst" />
        {blocked ? (
          <Hint>{blocked}</Hint>
        ) : (
          <>
            <BudgetNote />
            <button type="submit" className="btn-primary w-full" disabled={busy || !question.trim()}>
              <MessageCircleQuestion className="size-4" aria-hidden /> Zapytaj
            </button>
          </>
        )}
      </form>
      {busy && <Spinner label="Claude odpowiada…" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      <ul className="space-y-3">
        {exchanges.map((exchange, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista tylko rośnie od początku, wpisy się nie przestawiają
          <li key={exchanges.length - i} className="card p-3">
            <p className="text-sm font-semibold">{exchange.question}</p>
            <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">{exchange.answer}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

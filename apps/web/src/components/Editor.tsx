import { defaultKeymap, history, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands";
import { openSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import { Compartment, EditorState, type Extension, MapMode, Prec, type Range, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, keymap, placeholder } from "@codemirror/view";
import { SCENE_BREAK, emphasisSpans, smartInput } from "@skryba/core";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { type FormatKind, emptyPairCleanup, formatSpec } from "../lib/format.ts";
import type { Spot } from "../lib/place.ts";
import { getPrefs, usePrefs } from "../lib/prefs.ts";

export interface Mark {
  from: number;
  to: number;
  active: boolean;
}

export interface Selection {
  from: number;
  to: number;
  text: string;
  /** Zdanie (lub akapit), w którym leży zaznaczenie — kontekst dla słownika. */
  context: string;
}

export interface EditorHandle {
  getText(): string;
  /** Podmienia treść na wersję z biblioteki: poza historią cofania i bez ruszania kursora. */
  setText(text: string): void;
  /** Zaznaczenie albo, gdy nic nie zaznaczono, słowo pod kursorem. */
  selection(): Selection;
  /** Zamienia fragment treści; pozycje spoza tekstu (policzone dla starszej treści) nic nie zmieniają. */
  replace(from: number, to: number, insert: string): void;
  /**
   * Wstawia treść, która przyszła spoza klawiatury (przepisane nagranie), i nie zabiera autorowi kursora:
   * pisze on dalej tam, gdzie pisał. Tylko gdy kursor stoi dokładnie w miejscu wstawki, staje za nią.
   */
  insert(at: number, text: string): void;
  /**
   * Zdejmuje wstawkę zrobioną przez `insert`, gdy jej wersji nie dało się zapisać. Poza historią cofania:
   * wstawka znika też z niej, więc „cofnij” nie przywróci treści, której nie ma w żadnej wersji.
   */
  retract(at: number, length: number): void;
  /**
   * Woła `listener` po każdej zmianie treści albo zaznaczenia, także po treści wczytanej z biblioteki.
   * `docChanged` mówi, czy zmieniła się treść, a `mapPos` przelicza pozycję sprzed zmiany na pozycję
   * po niej (`assoc` jak w CodeMirror: po której stronie zostaje pozycja, gdy tekst wstawiono dokładnie
   * w niej). `change` mówi, skąd zmiana i czy miejsce, które pozycja oznaczała, jeszcze istnieje.
   * Zwraca funkcję, która kończy nasłuch.
   */
  watch(listener: Watcher): () => void;
  reveal(from: number, to: number): void;
  setMarks(marks: Mark[]): void;
  /**
   * Wyróżnia trafienia wyszukiwania; pusta lista zdejmuje wyróżnienia. Z `reveal` przewija do
   * wskazanego trafienia i stawia przy nim kursor (bez przenoszenia fokusu).
   */
  setHits(hits: readonly (readonly [number, number])[], active: number, reveal?: boolean): void;
  /** Położenie kursora w treści. */
  cursor(): number;
  /** To, co autor naprawdę zaznaczył; bez zaznaczenia pusty napis. */
  selected(): string;
  /** Granice zaznaczenia w treści; bez zaznaczenia obie są miejscem kursora. */
  range(): { from: number; to: number };
  /** Pogrubienie, kursywa, nagłówek, cytat, lista albo przerwa między scenami dla bieżącego zaznaczenia. */
  format(kind: FormatKind): void;
  undo(): void;
  redo(): void;
  /** Otwiera nad tekstem pasek „znajdź i zamień”. */
  openSearch(): void;
  /** Czy pasek „znajdź i zamień” jest otwarty: wtedy Escape należy do niego. */
  searchOpen(): boolean;
  focus(): void;
}

/** Co słuchacz wie o zmianie treści poza przeliczeniem pozycji. */
export interface WatchedChange {
  /** Treść podmieniona na wersję z biblioteki (`setText`), a nie pisanie autora. */
  loaded: boolean;
  /**
   * Zmiana wymieniła tekst po obu stronach tej pozycji, więc miejsca, które oznaczała, już nie ma.
   * `mapPos` oddaje wtedy początek wymienionego fragmentu: przy wczytanej wersji to przypadkowe miejsce.
   */
  gone(pos: number): boolean;
}

export type Watcher = (docChanged: boolean, mapPos: (pos: number, assoc?: number) => number, change: WatchedChange) => void;

const setMarks = StateEffect.define<Mark[]>();

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setMarks)) {
        next = Decoration.set(
          effect.value
            .filter((m) => m.to > m.from)
            .sort((a, b) => a.from - b.from)
            .map((m) => Decoration.mark({ class: m.active ? "cm-suggestion-active" : "cm-suggestion" }).range(m.from, m.to)),
        );
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const setHits = StateEffect.define<{ hits: readonly (readonly [number, number])[]; active: number }>();

const hitsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setHits)) {
        next = Decoration.set(
          effect.value.hits
            .map(([from, to], index) => ({ from, to, index }))
            .filter((hit) => hit.to > hit.from)
            .sort((a, b) => a.from - b.from)
            .map((hit) => Decoration.mark({ class: hit.index === effect.value.active ? "cm-hit cm-hit-active" : "cm-hit" }).range(hit.from, hit.to)),
        );
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const HEADING = /^(#{1,6})\s/;
const QUOTE = /^>\s?/;

const strong = Decoration.mark({ class: "cm-strong" });
const emphasised = Decoration.mark({ class: "cm-em" });
const both = Decoration.mark({ class: "cm-strong cm-em" });
const marker = Decoration.mark({ class: "cm-marker" });

/**
 * Lekkie wyróżnianie Markdown dla prozy: nagłówki, cytaty i przerwy między scenami dostają własny krój
 * całej linii, a pogrubienie i kursywa wyglądają w treści tak, jak wyjdą w złożonej książce. Miejsca
 * wyróżnień podaje ta sama funkcja, z której korzysta składanie; pełny parser Markdown byłby tu
 * kilkukrotnie cięższy niż sam edytor.
 */
function lineStyles(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      pos = line.to + 1;
      if (SCENE_BREAK.test(line.text)) {
        ranges.push(Decoration.line({ class: "cm-scene" }).range(line.from));
        continue;
      }
      const heading = HEADING.exec(line.text);
      if (heading) {
        const level = Math.min(heading[1]?.length ?? 1, 3);
        ranges.push(Decoration.line({ class: `cm-h${level}` }).range(line.from));
      } else if (QUOTE.test(line.text)) {
        ranges.push(Decoration.line({ class: "cm-quote" }).range(line.from));
      }
      if (!/[*_]/.test(line.text)) continue;
      for (const span of emphasisSpans(line.text, line.from)) {
        ranges.push((span.mark === 3 ? both : span.mark === 2 ? strong : emphasised).range(span.from, span.to));
        ranges.push(marker.range(span.from, span.from + span.mark), marker.range(span.to - span.mark, span.to));
      }
    }
  }
  return Decoration.set(ranges, true);
}

const markdownLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = lineStyles(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = lineStyles(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Ostatnia zamiana typograficzna: gdzie stoi jej wynik i co autor naprawdę wpisał. */
interface SmartEdit {
  from: number;
  to: number;
  typed: string;
}

const setSmart = StateEffect.define<SmartEdit | null>();

/** Zamiana, którą Backspace jeszcze cofnie: tylko dopóki kursor stoi tuż za nią i nic innego się nie zmieniło. */
const smartField = StateField.define<SmartEdit | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setSmart)) return effect.value;
    return transaction.docChanged || transaction.selection ? null : value;
  },
});

function revertSmart(view: EditorView): boolean {
  const last = view.state.field(smartField, false);
  const range = view.state.selection.main;
  if (!last || !range.empty || range.head !== last.to) return false;
  view.dispatch({
    changes: { from: last.from, to: last.to, insert: last.typed },
    selection: { anchor: last.from + last.typed.length },
    effects: setSmart.of(null),
    annotations: isolateHistory.of("full"),
    userEvent: "input",
    scrollIntoView: true,
  });
  return true;
}

/** Czy wiersz leży w bloku kodu między wierszami z trzema odwrotnymi apostrofami: tam znaki zostają dosłowne. */
function fenced(state: EditorState, lineNumber: number): boolean {
  let open = false;
  // Wiersze przed bieżącym; liczone dopiero wtedy, gdy reguła chce coś zamienić.
  for (const text of state.doc.iterLines(1, lineNumber)) if (/^\s{0,3}(?:```|~~~)/.test(text)) open = !open;
  return open;
}

/**
 * Polska typografia przy pisaniu: cudzysłowy „ ”, myślniki i wielokropek powstają ze zwykłych znaków
 * klawiatury (`smartInput`). Znak wpisany przez autora trafia do treści jako osobny krok, a zamiana
 * jako następny, więc „cofnij” oddaje to, co naprawdę wpisał; to samo robi Backspace zaraz po zamianie.
 * W trakcie składania znaku przez klawiaturę ekranową niczego nie ruszamy: zmiana treści zerwałaby je.
 */
const smartTyping: Extension = [
  smartField,
  Prec.high(keymap.of([{ key: "Backspace", run: revertSmart }])),
  EditorView.inputHandler.of((view, from, to, text) => {
    if (view.composing || view.compositionStarted || view.state.readOnly || text.length !== 1) return false;
    const { ranges, main } = view.state.selection;
    // Znak wpisany w miejsce zaznaczenia podlega tym samym regułom co wpisany przy kursorze.
    if (ranges.length !== 1 || main.from !== from || main.to !== to) return false;
    const line = view.state.doc.lineAt(from);
    const edit = smartInput(line.text.slice(0, from - line.from), text);
    if (!edit || fenced(view.state, line.number)) return false;
    const start = from - edit.remove;
    const typed = view.state.sliceDoc(start, from) + text;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + 1 }, userEvent: "input.type" });
    view.dispatch({
      changes: { from: start, to: from + 1, insert: edit.insert },
      selection: { anchor: start + edit.insert.length },
      effects: setSmart.of({ from: start, to: start + edit.insert.length, typed }),
      annotations: isolateHistory.of("full"),
      userEvent: "input.type",
      scrollIntoView: true,
    });
    return true;
  }),
];

/** Typografia przy pisaniu zależy od ustawień urządzenia i włącza się bez odtwarzania edytora. */
const typography = new Compartment();

/** Napisy paska „znajdź i zamień”, który CodeMirror ma po angielsku. */
// Przyciski i pola wyboru paska piszą się wielką literą, jak wszystkie inne w aplikacji (CodeMirror ma je małą).
const PHRASES = {
  Find: "Znajdź",
  Replace: "Zamień na",
  next: "Następne",
  previous: "Poprzednie",
  all: "Wszystkie",
  "match case": "Wielkość liter",
  "by word": "Całe słowa",
  regexp: "Wyrażenie regularne",
  replace: "Zamień",
  "replace all": "Zamień wszystkie",
  close: "Zamknij",
  "current match": "bieżące trafienie",
  "replaced $ matches": "zamienionych miejsc: $",
  "replaced match on line $": "zamieniono w wierszu $",
  "on line": "w wierszu",
  "Go to line": "Przejdź do wiersza",
  go: "Przejdź",
};

/**
 * Pasek „znajdź i zamień” w kolorach aplikacji. Domyślny wygląd CodeMirror jest jasny także w nocnym
 * motywie; reguły motywu edytora wygrywają z nim niezależnie od kolejności arkuszy stylów.
 */
const searchTheme = EditorView.theme({
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--foreground)", fontFamily: "var(--font-sans)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panel.cm-search": { padding: "0.5rem 2.5rem 0.375rem 0.75rem", fontSize: "0.875rem", lineHeight: "1.4" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "0.1875rem 0.375rem 0.1875rem 0" },
  ".cm-panel.cm-search label": { fontSize: "0.8125rem", color: "var(--muted-foreground)", display: "inline-flex", alignItems: "center", gap: "0.25rem", verticalAlign: "middle" },
  ".cm-panel.cm-search input[type=checkbox]": { accentColor: "var(--primary)", margin: "0" },
  ".cm-panel.cm-search .cm-textfield": {
    fontSize: "0.875rem",
    width: "13rem",
    maxWidth: "100%",
    padding: "0.3125rem 0.625rem",
    border: "1px solid var(--input)",
    borderRadius: "0.375rem",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
  },
  ".cm-panel.cm-search .cm-textfield:focus-visible": { outline: "none", borderColor: "var(--ring)", boxShadow: "0 0 0 3px color-mix(in srgb, var(--ring) 50%, transparent)" },
  ".cm-panel.cm-search .cm-button": {
    fontSize: "0.8125rem",
    fontWeight: "500",
    padding: "0.3125rem 0.75rem",
    border: "1px solid var(--border)",
    borderRadius: "0.375rem",
    backgroundImage: "none",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    cursor: "pointer",
  },
  ".cm-panel.cm-search .cm-button:hover": { backgroundColor: "var(--accent)" },
  ".cm-panel.cm-search .cm-button:active": { backgroundImage: "none", backgroundColor: "var(--secondary)" },
  ".cm-panel.cm-search .cm-button:focus-visible": { outline: "none", borderColor: "var(--ring)", boxShadow: "0 0 0 3px color-mix(in srgb, var(--ring) 50%, transparent)" },
  // „Wszystkie” zaznacza każde trafienie osobnym kursorem, a edytor prozy ma jeden kursor.
  ".cm-panel.cm-search button[name=select]": { display: "none" },
  ".cm-panel.cm-search button[name=close]": {
    top: "0.375rem",
    right: "0.5rem",
    width: "1.75rem",
    height: "1.75rem",
    margin: "0",
    borderRadius: "0.375rem",
    fontSize: "1.25rem",
    lineHeight: "1",
    color: "var(--muted-foreground)",
    backgroundColor: "transparent",
    cursor: "pointer",
  },
  ".cm-panel.cm-search button[name=close]:hover": { backgroundColor: "var(--accent)", color: "var(--foreground)" },
  ".cm-searchMatch": { backgroundColor: "var(--warn-soft)", boxShadow: "0 0 0 1px var(--warn-soft)", borderRadius: "2px" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--primary-soft)", boxShadow: "0 0 0 1px var(--primary)" },
  // Pole mniejsze niż 16 px powiększa na telefonie całą stronę przy dotknięciu.
  "@media (pointer: coarse)": {
    ".cm-panel.cm-search .cm-textfield": { fontSize: "16px", width: "100%", padding: "0.5rem 0.625rem" },
    ".cm-panel.cm-search .cm-button": { padding: "0.5rem 0.875rem" },
    ".cm-panel.cm-search label": { padding: "0.375rem 0" },
  },
});

const format = (kind: FormatKind) => (view: EditorView) => {
  view.dispatch({ ...formatSpec(view.state, kind), userEvent: "input", scrollIntoView: true });
  return true;
};

const WORD = /[\p{L}\p{N}'’-]/u;

interface Props {
  ref: Ref<EditorHandle>;
  /** Zmiana klucza (np. inny utwór) tworzy edytor od nowa z `initialText`. */
  docKey: string;
  initialText: string;
  /**
   * Treść się zmieniła. `typed` mówi, że zmianę zrobił autor własną ręką (klawiatura, wklejenie, pasek
   * formatowania, cofnięcie, „znajdź i zamień”), a nie program: przyjęta poprawka Claude albo wybrany
   * synonim zmieniają treść, ale nie są pisaniem.
   */
  onChange(text: string, typed: boolean): void;
  placeholderText?: string;
  /** Miejsce, w którym edytor ma się otworzyć: kursor i pierwszy widoczny wiersz. */
  initialSpot?: Spot | null;
  /** Autor przesunął kursor albo przewinął tekst. */
  onSpot?(spot: Spot): void;
}

/** Po tylu milisekundach spokoju miejsce w tekście zostaje zapamiętane. */
const SPOT_DELAY_MS = 300;

/** Atrybuty pola tekstu; podkreślanie błędów zależy od ustawień urządzenia i zmienia się bez odtwarzania edytora. */
const contentAttributes = new Compartment();
const attributes = (spellcheck: boolean) =>
  EditorView.contentAttributes.of({
    spellcheck: spellcheck ? "true" : "false",
    lang: "pl",
    autocorrect: spellcheck ? "on" : "off",
    autocapitalize: "sentences",
    "aria-label": "Treść tekstu",
  });

export function Editor({ ref, docKey, initialText, onChange, placeholderText, initialSpot, onSpot }: Props) {
  const { spellcheck, typography: smart } = usePrefs();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSpotRef = useRef(onSpot);
  onSpotRef.current = onSpot;
  /** Zapisuje od razu miejsce, które czeka na zapis. */
  const flushSpot = useRef<() => void>(() => {});
  /** Zmiany wprowadzone przez `setText` nie są pisaniem autora i nie wywołują zapisu. */
  const silent = useRef(false);
  const watchers = useRef(new Set<Watcher>());

  // biome-ignore lint/correctness/useExhaustiveDependencies: edytor odtwarzamy tylko przy zmianie utworu
  useEffect(() => {
    if (!host.current) return;
    const within = (pos: number) => Math.min(Math.max(0, pos), initialText.length);
    let spotTimer: ReturnType<typeof setTimeout> | undefined;
    let top = initialSpot ? within(initialSpot.top) : 0;
    const reportSpot = () => {
      clearTimeout(spotTimer);
      spotTimer = undefined;
      // Pierwszy widoczny wiersz: znak pod górną krawędzią okna, o ile tekst jest w ogóle przewinięty.
      // Edytor schowany (podgląd wersji) albo zdjęty ze strony nie ma układu: zostaje ostatnie znane przewinięcie.
      const edge = editor.scrollDOM.getBoundingClientRect();
      if (edge.height > 0) top = edge.top > editor.documentTop ? editor.posAtCoords({ x: editor.contentDOM.getBoundingClientRect().left + 1, y: edge.top + 1 }, false) : 0;
      onSpotRef.current?.({ head: editor.state.selection.main.head, top: Math.min(top, editor.state.doc.length) });
    };
    const spotSoon = () => {
      clearTimeout(spotTimer);
      spotTimer = setTimeout(reportSpot, SPOT_DELAY_MS);
    };
    const editor = new EditorView({
      parent: host.current,
      ...(initialSpot ? { scrollTo: EditorView.scrollIntoView(within(initialSpot.top), { y: "start" }) } : {}),
      state: EditorState.create({
        doc: initialText,
        ...(initialSpot ? { selection: { anchor: within(initialSpot.head) } } : {}),
        extensions: [
          history(),
          emptyPairCleanup,
          typography.of(getPrefs().typography ? smartTyping : []),
          keymap.of([{ key: "Mod-b", run: format("bold") }, { key: "Mod-i", run: format("italic") }, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          search({ top: true }),
          EditorState.phrases.of(PHRASES),
          searchTheme,
          markdownLines,
          EditorView.lineWrapping,
          contentAttributes.of(attributes(getPrefs().spellcheck)),
          placeholder(placeholderText ?? "Zacznij pisać…"),
          marksField,
          hitsField,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !silent.current) {
              // CodeMirror opisuje każdą zmianę z ręki autora (`userEvent`); zmiany wstawiane przez narzędzia opisu nie mają.
              const typed = update.transactions.some((transaction) => transaction.docChanged && transaction.annotation(Transaction.userEvent) !== undefined);
              onChangeRef.current(update.state.doc.toString(), typed);
            }
            if (update.selectionSet || update.docChanged) {
              spotSoon();
              // Pozycja spoza treści sprzed zmiany (nie powinna się zdarzyć) trafia na jej koniec, zamiast rzucać błędem.
              const within = (pos: number) => Math.min(Math.max(0, pos), update.changes.length);
              const mapPos = (pos: number, assoc?: number) => update.changes.mapPos(within(pos), assoc);
              const change: WatchedChange = { loaded: silent.current, gone: (pos) => update.changes.mapPos(within(pos), 1, MapMode.TrackDel) === null };
              for (const watcher of [...watchers.current]) watcher(update.docChanged, mapPos, change);
            }
          }),
        ],
      }),
    });
    view.current = editor;
    // Miejsce zapisuje się też, gdy karta lub aplikacja znika z ekranu: telefon potrafi ją potem zamknąć bez ostrzeżenia.
    const onHide = () => {
      if (document.visibilityState === "hidden" && spotTimer !== undefined) reportSpot();
    };
    const onLeave = () => {
      if (spotTimer !== undefined) reportSpot();
    };
    flushSpot.current = onLeave;
    editor.scrollDOM.addEventListener("scroll", spotSoon, { passive: true });
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      onLeave();
      flushSpot.current = () => {};
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      editor.destroy();
      view.current = null;
    };
  }, [docKey]);

  // Przy wychodzeniu z tekstu miejsce zapisuje się, póki edytor jest jeszcze na stronie i da się je zmierzyć.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sprzątanie ma się wykonać przy zmianie utworu
  useLayoutEffect(() => () => flushSpot.current(), [docKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: contentAttributes.reconfigure(attributes(spellcheck)) });
  }, [spellcheck]);

  useEffect(() => {
    view.current?.dispatch({ effects: typography.reconfigure(smart ? smartTyping : []) });
  }, [smart]);

  useImperativeHandle(
    ref,
    (): EditorHandle => ({
      getText: () => view.current?.state.doc.toString() ?? "",
      setText(text) {
        const editor = view.current;
        if (!editor) return;
        const current = editor.state.doc.toString();
        if (current === text) return;
        // Zmienia się tylko to, co się różni: wspólny początek i koniec zostają, więc kursor stoi przy tych
        // samych słowach. Zmiana omija historię cofania — inaczej Ctrl+Z przywróciłoby starszą treść
        // i zapisało ją na miejsce nowszej wersji.
        const shorter = Math.min(current.length, text.length);
        let start = 0;
        while (start < shorter && current.charCodeAt(start) === text.charCodeAt(start)) start++;
        let end = 0;
        while (end < shorter - start && current.charCodeAt(current.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
        silent.current = true;
        try {
          editor.dispatch({
            changes: { from: start, to: current.length - end, insert: text.slice(start, text.length - end) },
            annotations: Transaction.addToHistory.of(false),
          });
        } finally {
          silent.current = false;
        }
      },
      selection() {
        const editor = view.current;
        if (!editor) return { from: 0, to: 0, text: "", context: "" };
        const doc = editor.state.doc;
        let { from, to } = editor.state.selection.main;
        if (from === to) {
          const line = doc.lineAt(from);
          let start = from - line.from;
          let end = start;
          while (start > 0 && WORD.test(line.text[start - 1] ?? "")) start--;
          while (end < line.text.length && WORD.test(line.text[end] ?? "")) end++;
          from = line.from + start;
          to = line.from + end;
        }
        const text = doc.sliceString(from, to);
        const line = doc.lineAt(from).text;
        const offset = from - doc.lineAt(from).from;
        // Zdanie wokół zaznaczenia: od poprzedniej do następnej kropki w akapicie.
        const before = Math.max(line.lastIndexOf(". ", offset - 1), line.lastIndexOf("? ", offset - 1), line.lastIndexOf("! ", offset - 1));
        const afterCandidates = [". ", "? ", "! "].map((m) => line.indexOf(m, offset)).filter((i) => i >= 0);
        const after = afterCandidates.length > 0 ? Math.min(...afterCandidates) + 1 : line.length;
        return { from, to, text, context: line.slice(before >= 0 ? before + 2 : 0, after).trim() };
      },
      replace(from, to, insert) {
        const editor = view.current;
        if (!editor || from < 0 || to < from || to > editor.state.doc.length) return;
        editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
      },
      insert(at, text) {
        const editor = view.current;
        if (!editor || !text || at < 0 || at > editor.state.doc.length) return;
        const { main } = editor.state.selection;
        // Osobny krok cofania: inaczej jedno Ctrl+Z zabrałoby wstawkę razem z tym, co autor pisał tuż przed nią,
        // a zapisek, z którego przyszła, jest już odłożony do tekstu.
        editor.dispatch({
          changes: { from: at, insert: text },
          annotations: isolateHistory.of("full"),
          ...(main.empty && main.head === at ? { selection: { anchor: at + text.length } } : {}),
        });
      },
      retract(at, length) {
        const editor = view.current;
        if (!editor || length <= 0 || at < 0 || at + length > editor.state.doc.length) return;
        editor.dispatch({ changes: { from: at, to: at + length }, annotations: Transaction.addToHistory.of(false) });
      },
      watch(listener) {
        watchers.current.add(listener);
        return () => {
          watchers.current.delete(listener);
        };
      },
      reveal(from, to) {
        const editor = view.current;
        if (!editor) return;
        const end = Math.min(to, editor.state.doc.length);
        editor.dispatch({
          selection: { anchor: Math.min(from, end), head: end },
          effects: EditorView.scrollIntoView(Math.min(from, end), { y: "center" }),
        });
      },
      setMarks(marks) {
        const editor = view.current;
        if (!editor) return;
        const length = editor.state.doc.length;
        editor.dispatch({ effects: setMarks.of(marks.filter((m) => m.to <= length)) });
      },
      cursor: () => view.current?.state.selection.main.head ?? 0,
      selected() {
        const editor = view.current;
        if (!editor) return "";
        const { from, to } = editor.state.selection.main;
        return editor.state.sliceDoc(from, to);
      },
      range() {
        const main = view.current?.state.selection.main;
        return { from: main?.from ?? 0, to: main?.to ?? 0 };
      },
      format(kind) {
        const editor = view.current;
        if (!editor) return;
        format(kind)(editor);
        editor.focus();
      },
      undo() {
        const editor = view.current;
        if (!editor) return;
        undo(editor);
        editor.focus();
      },
      redo() {
        const editor = view.current;
        if (!editor) return;
        redo(editor);
        editor.focus();
      },
      openSearch() {
        if (view.current) openSearchPanel(view.current);
      },
      searchOpen: () => (view.current ? searchPanelOpen(view.current.state) : false),
      setHits(hits, active, reveal = true) {
        const editor = view.current;
        if (!editor) return;
        const length = editor.state.doc.length;
        const inside = hits.filter(([, to]) => to <= length);
        const target = reveal ? inside[active] : undefined;
        editor.dispatch({
          effects: [setHits.of({ hits: inside, active }), ...(target ? [EditorView.scrollIntoView(target[0], { y: "center" })] : [])],
          ...(target ? { selection: { anchor: target[0] } } : {}),
        });
      },
      focus: () => view.current?.focus(),
    }),
    [],
  );

  // `isolate`: pasek „znajdź i zamień” ma w CodeMirror wysoki `z-index`. Bez własnego kontekstu warstw
  // wychodził na wierzch panelu narzędzia, który na telefonie zakrywa cały ekran.
  return <div ref={host} className="isolate h-full min-h-0" />;
}

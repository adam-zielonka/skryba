import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, keymap, placeholder } from "@codemirror/view";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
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
   * Woła `listener` po każdej zmianie treści albo zaznaczenia, także po treści wczytanej z biblioteki.
   * `docChanged` mówi, czy zmieniła się treść, a `mapPos` przelicza pozycję sprzed zmiany na pozycję
   * po niej (`assoc` jak w CodeMirror: po której stronie zostaje pozycja, gdy tekst wstawiono dokładnie
   * w niej). Zwraca funkcję, która kończy nasłuch.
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
  focus(): void;
}

export type Watcher = (docChanged: boolean, mapPos: (pos: number, assoc?: number) => number) => void;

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

/**
 * Lekkie wyróżnianie Markdown dla prozy: nagłówki i cytaty dostają własny krój
 * całej linii. Pełny parser Markdown byłby tu kilkukrotnie cięższy niż sam edytor.
 */
function lineStyles(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      const heading = HEADING.exec(line.text);
      if (heading) {
        const level = Math.min(heading[1]?.length ?? 1, 3);
        builder.add(line.from, line.from, Decoration.line({ class: `cm-h${level}` }));
      } else if (QUOTE.test(line.text)) {
        builder.add(line.from, line.from, Decoration.line({ class: "cm-quote" }));
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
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

const WORD = /[\p{L}\p{N}'’-]/u;

interface Props {
  ref: Ref<EditorHandle>;
  /** Zmiana klucza (np. inny utwór) tworzy edytor od nowa z `initialText`. */
  docKey: string;
  initialText: string;
  onChange(text: string): void;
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
  const { spellcheck } = usePrefs();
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
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          search({ top: true }),
          markdownLines,
          EditorView.lineWrapping,
          contentAttributes.of(attributes(getPrefs().spellcheck)),
          placeholder(placeholderText ?? "Zacznij pisać…"),
          marksField,
          hitsField,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !silent.current) onChangeRef.current(update.state.doc.toString());
            if (update.selectionSet || update.docChanged) {
              spotSoon();
              // Pozycja spoza treści sprzed zmiany (nie powinna się zdarzyć) trafia na jej koniec, zamiast rzucać błędem.
              const mapPos = (pos: number, assoc?: number) => update.changes.mapPos(Math.min(Math.max(0, pos), update.changes.length), assoc);
              for (const watcher of [...watchers.current]) watcher(update.docChanged, mapPos);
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

  return <div ref={host} className="h-full min-h-0" />;
}

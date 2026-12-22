import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, keymap, placeholder } from "@codemirror/view";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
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
  setText(text: string): void;
  /** Zaznaczenie albo, gdy nic nie zaznaczono, słowo pod kursorem. */
  selection(): Selection;
  replace(from: number, to: number, insert: string): void;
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
}

/** Atrybuty pola tekstu; podkreślanie błędów zależy od ustawień urządzenia i zmienia się bez odtwarzania edytora. */
const contentAttributes = new Compartment();
const attributes = (spellcheck: boolean) =>
  EditorView.contentAttributes.of({
    spellcheck: spellcheck ? "true" : "false",
    lang: "pl",
    autocorrect: spellcheck ? "on" : "off",
    autocapitalize: "sentences",
    "aria-label": "Treść utworu",
  });

export function Editor({ ref, docKey, initialText, onChange, placeholderText }: Props) {
  const { spellcheck } = usePrefs();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /** Zmiany wprowadzone przez `setText` nie są pisaniem autora i nie wywołują zapisu. */
  const silent = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: edytor odtwarzamy tylko przy zmianie utworu
  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initialText,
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
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [docKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: contentAttributes.reconfigure(attributes(spellcheck)) });
  }, [spellcheck]);

  useImperativeHandle(
    ref,
    (): EditorHandle => ({
      getText: () => view.current?.state.doc.toString() ?? "",
      setText(text) {
        const editor = view.current;
        if (!editor || editor.state.doc.toString() === text) return;
        const head = Math.min(editor.state.selection.main.head, text.length);
        silent.current = true;
        try {
          editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: text },
            selection: { anchor: head },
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
        view.current?.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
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

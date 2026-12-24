import { type ChangeSpec, EditorSelection, EditorState, type Extension, type Line, type SelectionRange, StateEffect, StateField, type TransactionSpec } from "@codemirror/state";
import { type FootnoteDef, type FootnoteRef, type Markup, NOTE_MARK, SCENE_BREAK, emphasisSpans, imageMark, markupOf, noteKey, scanLine, workAddress, workLink } from "@skryba/core";

/**
 * Formatowanie z paska i ze skrótów: funkcje, które z treści i zaznaczenia robią gotową zmianę dla
 * edytora. Trzymają się tego Markdownu, który rozumie składanie (`packages/core/src/manuscript.ts`):
 * wyróżnienie nie wychodzi poza wiersz, znaczniki przylegają do słów, a kroje nie są zagnieżdżane
 * (pogrubienia wewnątrz kursywy składanie nie odczyta).
 */
export type FormatKind = "bold" | "italic" | "heading" | "quote" | "list" | "scene" | "note" | "footnote";

const WORD = /[\p{L}\p{N}'’]/u;
/** Początek wiersza, który należy do Markdownu, nie do zdania: nagłówek, cytat, pozycja listy. */
const BLOCK_PREFIX = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/;
const HEADING = /^(#{1,6})\s+/;
const QUOTE = /^\s*>\s?/;
/** Sama lista punktowana: liczba z kropką na początku wiersza bywa datą albo rokiem, więc przycisk jej nie rusza. */
const BULLET = /^\s*[-*+]\s+/;

/** Ile gwiazdek stoi w tekście bezpośrednio przed pozycją (`step` -1) albo za nią (`step` 1). */
function stars(text: string, at: number, step: 1 | -1): number {
  let count = 0;
  for (let index = step > 0 ? at : at - 1; text[index] === "*"; index += step) count++;
  return count;
}

/** Czy znacznik tej długości niesie dane wyróżnienie: kursywę jeden albo trzy znaki, pogrubienie dwa albo trzy. */
const carries = (mark: number, size: number) => (size === 1 ? mark === 1 || mark === 3 : mark >= 2);

/** Fragment jednego wiersza, w pozycjach całego tekstu. */
interface Piece {
  from: number;
  to: number;
}

/**
 * Części zaznaczenia w kolejnych wierszach: bez odstępów na brzegach i bez znaczników początku wiersza.
 * Przerwa między scenami nie jest zdaniem, więc zaznaczenie przechodzi nad nią bez zmian.
 */
function pieces(state: EditorState, range: SelectionRange): Piece[] {
  const out: Piece[] = [];
  for (let pos = range.from; pos <= range.to; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    if (SCENE_BREAK.test(line.text)) continue;
    let from = Math.max(range.from, line.from);
    let to = Math.min(range.to, line.to);
    if (from === line.from) from += BLOCK_PREFIX.exec(line.text)?.[0].length ?? 0;
    const text = state.sliceDoc(from, Math.max(from, to));
    from += text.length - text.trimStart().length;
    to -= text.length - text.trimEnd().length;
    if (to > from) out.push({ from, to });
  }
  return out;
}

interface Style {
  bold: boolean;
  italic: boolean;
}

const PLAIN: Style = { bold: false, italic: false };

/** Krój każdego znaku wiersza; `null` stoi w miejscu znacznika wyróżnienia, który nie należy do treści. */
function stylesOf(text: string): (Style | null)[] {
  const out: (Style | null)[] = Array.from({ length: text.length }, () => PLAIN);
  // Fragment zagnieżdżony stoi na liście po tym, który go obejmuje, więc jego krój wygrywa.
  for (const span of emphasisSpans(text)) {
    for (let at = span.from; at < span.to; at++) out[at] = at < span.from + span.mark || at >= span.to - span.mark ? null : { bold: span.bold, italic: span.italic };
  }
  return out;
}

const markOf = (style: Style) => (style.bold && style.italic ? "***" : style.bold ? "**" : style.italic ? "*" : "");

/**
 * Fragment wiersza zapisany od nowa: kolejne kawałki o jednym kroju, każdy we własnych znacznikach.
 * `moved` podaje dla znaków treści ich nowe miejsce w wyniku.
 */
function rewrite(text: string, given: (Style | null)[], from: number, to: number): { text: string; moved: Map<number, number> } {
  // Odstęp między dwoma kawałkami o tym samym kroju należy do nich: „**raz** **dwa**” to jedno „**raz dwa**”.
  const styles = [...given];
  let before: Style | null = null;
  let gap: number[] = [];
  for (let at = from; at < to; at++) {
    const style = styles[at];
    if (!style) continue;
    if ((text[at] ?? "").trim() === "") {
      gap.push(at);
      continue;
    }
    if (before && before.bold === style.bold && before.italic === style.italic) for (const index of gap) styles[index] = style;
    before = style;
    gap = [];
  }
  let out = "";
  const moved = new Map<number, number>();
  for (let at = from; at < to; ) {
    const style = styles[at];
    if (!style) {
      at++;
      continue;
    }
    const chars: number[] = [];
    for (; at < to; at++) {
      const next = styles[at];
      if (!next) continue;
      if (next.bold !== style.bold || next.italic !== style.italic) break;
      chars.push(at);
    }
    const run = chars.map((index) => text[index]).join("");
    const lead = run.length - run.trimStart().length;
    const core = run.trim().length;
    // Same odstępy nie dostają znaczników: znacznik przylega do słowa.
    const mark = core > 0 ? markOf(style) : "";
    chars.forEach((index, k) => moved.set(index, out.length + k + (k < lead ? 0 : k < lead + core ? mark.length : 2 * mark.length)));
    out += run.slice(0, lead) + mark + run.slice(lead, lead + core) + mark + run.slice(lead + core);
  }
  return { text: out, moved };
}

function emphasis(state: EditorState, size: 1 | 2): TransactionSpec {
  const mark = "*".repeat(size);
  const range = state.selection.main;
  let parts: Piece[];
  if (range.empty) {
    const line = state.doc.lineAt(range.head);
    const at = range.head - line.from;
    let start = at;
    let end = at;
    while (start > 0 && WORD.test(line.text[start - 1] ?? "")) start--;
    while (end < line.text.length && WORD.test(line.text[end] ?? "")) end++;
    if (start === at || at === end) {
      const before = stars(line.text, at, -1);
      const after = stars(line.text, at, 1);
      // Pusta para znaczników: drugie naciśnięcie ją zdejmuje.
      if (before === after && carries(before, size)) {
        return { changes: [{ from: range.head - size, to: range.head }, { from: range.head, to: range.head + size }], selection: { anchor: range.head - size }, effects: setEmptyPair.of(before > size ? { from: range.head - before, to: range.head + after - 2 * size } : null) };
      }
      // Kursor za słowem, przed znacznikiem zamykającym: wyróżnienie się kończy, pisanie idzie dalej za nim.
      const closing = before === 0 ? emphasisSpans(line.text).find((span) => span.to - span.mark === at && carries(span.mark, size)) : undefined;
      if (closing) return { selection: { anchor: line.from + closing.to } };
      return { changes: { from: range.head, insert: mark + mark }, selection: { anchor: range.head + size }, effects: setEmptyPair.of({ from: range.head - before, to: range.head + after + 2 * size }) };
    }
    // Kursor w środku słowa: skrót dotyczy całego słowa.
    parts = [{ from: line.from + start, to: line.from + end }];
  } else parts = pieces(state, range);

  const has = (style: Style) => (size === 2 ? style.bold : style.italic);
  // Każdy fragment leży w jednym wierszu; krój liczy się dla znaków treści, nie dla znaczników.
  const lines = parts.map((piece) => {
    const line = state.doc.lineAt(piece.from);
    const styles = stylesOf(line.text);
    const a = piece.from - line.from;
    const b = piece.to - line.from;
    const content: number[] = [];
    for (let at = a; at < b; at++) if (styles[at]) content.push(at);
    return { line, styles, a, b, content };
  }).filter((part) => part.content.length > 0);
  if (lines.length === 0) return {};

  // Skrót zdejmuje wyróżnienie tylko wtedy, gdy ma je całe zaznaczenie; inaczej dopełnia brakujące.
  const on = !lines.every((part) => part.content.every((at) => has(part.styles[at] as Style)));
  const changes: ChangeSpec[] = [];
  const spots = lines.map(({ line, styles, a, b, content }) => {
    for (const at of content) {
      const style = styles[at] as Style;
      styles[at] = size === 2 ? { ...style, bold: on } : { ...style, italic: on };
    }
    // Razem z fragmentem zapisują się od nowa wyróżnienia, które go dotykają: sąsiednie kawałki o tym samym kroju zlewają się w jeden.
    let from = a;
    let to = b;
    // Wyróżnienie oddzielone od fragmentu samym odstępem też go dotyka.
    let left = a;
    let right = b;
    while (left > 0 && (line.text[left - 1] ?? "").trim() === "") left--;
    while (right < line.text.length && (line.text[right] ?? "").trim() === "") right++;
    for (const span of emphasisSpans(line.text)) {
      if (span.from > right || span.to < left) continue;
      from = Math.min(from, span.from);
      to = Math.max(to, span.to);
    }
    const next = rewrite(line.text, styles, from, to);
    if (next.text !== line.text.slice(from, to)) changes.push({ from: line.from + from, to: line.from + to, insert: next.text });
    return { start: line.from + from, moved: next.moved, content };
  });
  const set = state.changes(changes);
  // Nowe miejsce znaku treści: początek przepisanego fragmentu po zmianach we wcześniejszych wierszach i przesunięcie w nim.
  const placed = (spot: (typeof spots)[number], at: number) => set.mapPos(spot.start, -1) + (spot.moved.get(at) ?? 0);
  const first = spots[0] as (typeof spots)[number];
  const last = spots[spots.length - 1] as (typeof spots)[number];
  if (range.empty) {
    const line = state.doc.lineAt(range.head);
    return { changes: set, selection: EditorSelection.cursor(placed(first, range.head - line.from)) };
  }
  // Zaznaczona zostaje ta sama treść, od pierwszego do ostatniego znaku: drugie naciśnięcie skrótu cofa pierwsze.
  return { changes: set, selection: EditorSelection.range(placed(first, first.content[0] as number), placed(last, last.content[last.content.length - 1] as number) + 1) };
}

/** Pusta para znaczników, którą wstawił skrót: gdzie stoi, dopóki nic w niej nie powstało. */
export const setEmptyPair = StateEffect.define<{ from: number; to: number } | null>();

const emptyPair = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setEmptyPair)) return effect.value;
    // Cokolwiek autor wpisze, para przestaje być pusta i zostaje w tekście.
    return transaction.docChanged ? null : value;
  },
});

/**
 * Pusta para znaczników znika, gdy autor odejdzie z niej kursorem, nic nie wpisawszy. Zostawiona
 * w pustym wierszu byłaby dla składania przerwą między scenami (`****`), a w zdaniu gołymi gwiazdkami.
 */
export const emptyPairCleanup: Extension = [
  emptyPair,
  EditorState.transactionFilter.of((transaction) => {
    const pair = transaction.startState.field(emptyPair, false);
    if (!pair || transaction.docChanged || !transaction.selection) return transaction;
    const head = transaction.selection.main.head;
    if (transaction.selection.main.empty && head > pair.from && head < pair.to) return transaction;
    if (!/^\*+$/.test(transaction.startState.sliceDoc(pair.from, pair.to))) return transaction;
    return [transaction, { changes: { from: pair.from, to: pair.to }, effects: setEmptyPair.of(null), sequential: true }];
  }),
];

/** Wiersze objęte zaznaczeniem; wiersz, na którego początku zaznaczenie tylko się kończy, już nie. */
function selectedLines(state: EditorState): Line[] {
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from);
  let last = state.doc.lineAt(range.to);
  if (!range.empty && last.number > first.number && range.to === last.from) last = state.doc.line(last.number - 1);
  const lines: Line[] = [];
  for (let number = first.number; number <= last.number; number++) lines.push(state.doc.line(number));
  // W zaznaczeniu z kilku wierszy puste wiersze dzielą akapity i zostają puste; przerwa między scenami też zostaje sobą.
  return lines.length > 1 ? lines.filter((line) => line.text.trim() !== "" && !SCENE_BREAK.test(line.text)) : lines.filter((line) => !SCENE_BREAK.test(line.text));
}

function withSelection(state: EditorState, changes: ChangeSpec[]): TransactionSpec {
  if (changes.length === 0) return {};
  const set = state.changes(changes);
  const range = state.selection.main;
  // Kursor na początku wiersza staje za dopisanym znacznikiem; zaznaczenie obejmuje go razem z tekstem.
  const selection = range.empty ? EditorSelection.cursor(set.mapPos(range.head, 1)) : EditorSelection.range(set.mapPos(range.from, -1), set.mapPos(range.to, 1));
  return { changes: set, selection };
}

/** Nagłówek: kolejne naciśnięcia dają stopień pierwszy, drugi, trzeci i z powrotem zwykły wiersz. */
function heading(state: EditorState): TransactionSpec {
  const lines = selectedLines(state);
  if (lines.length === 0) return {};
  const current = HEADING.exec(lines[0]?.text ?? "")?.[1]?.length ?? 0;
  const next = current >= 3 ? 0 : current + 1;
  return withSelection(
    state,
    lines.map((line) => ({ from: line.from, to: line.from + (HEADING.exec(line.text)?.[0].length ?? 0), insert: next > 0 ? `${"#".repeat(next)} ` : "" })),
  );
}

function prefix(state: EditorState, pattern: RegExp, mark: string): TransactionSpec {
  const lines = selectedLines(state);
  if (lines.length === 0) return {};
  if (lines.every((line) => pattern.test(line.text))) {
    return withSelection(
      state,
      lines.map((line) => ({ from: line.from, to: line.from + (pattern.exec(line.text)?.[0].length ?? 0) })),
    );
  }
  return withSelection(
    state,
    lines.filter((line) => !pattern.test(line.text)).map((line) => ({ from: line.from, insert: mark })),
  );
}

/**
 * Przerwa między scenami staje w miejscu kursora jako osobny akapit; dalsze pisanie zaczyna następny.
 * Zaznaczonego tekstu nie zastępuje: staje za nim, bo jedno naciśnięcie przycisku nie może niczego skasować.
 */
function scene(state: EditorState): TransactionSpec {
  const range = state.selection.main;
  const doc = state.doc;
  let at = range.to;
  // Miejsce podziału w środku wyróżnienia: wyróżnienie zamyka się przed przerwą i otwiera za nią od nowa,
  // inaczej zostałyby po nim dwie gołe gwiazdki. Na samym brzegu wyróżnienia przerwa staje tuż obok niego.
  const line = doc.lineAt(at);
  const spot = at - line.from;
  const around = emphasisSpans(line.text).find((span) => span.from < spot && spot < span.to);
  if (around) {
    const styles = stylesOf(line.text);
    const content = (from: number, to: number) => styles.slice(from, to).some((style, index) => style && (line.text[from + index] ?? "").trim() !== "");
    if (!content(around.from, spot)) at = line.from + around.from;
    else if (!content(spot, around.to)) at = line.from + around.to;
    else {
      const left = rewrite(line.text, styles, 0, spot).text.trimEnd();
      const right = rewrite(line.text, styles, spot, line.text.length).text.trimStart();
      const head = `${left}\n\n***\n\n`;
      return { changes: { from: line.from, to: line.to, insert: head + right }, selection: { anchor: line.from + head.length } };
    }
  }
  // Odstępy wokół miejsca podziału znikają: akapit nie kończy się spacją i nie zaczyna od niej.
  let from = at;
  let to = at;
  while (from > 0 && /[ \t]/.test(doc.sliceString(from - 1, from))) from--;
  while (to < doc.length && /[ \t]/.test(doc.sliceString(to, to + 1))) to++;
  const before = doc.sliceString(Math.max(0, from - 2), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + 2));
  const lead = from === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  // Na końcu tekstu powstaje od razu pusty akapit na ciąg dalszy.
  const trail = to === doc.length ? "\n\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const insert = `${lead}***${trail}`;
  const existing = to === doc.length ? 0 : 2 - trail.length;
  return { changes: { from, to, insert }, selection: { anchor: from + insert.length + existing } };
}

/** Uwagi na marginesie (`%% … %%`) jednego wiersza, w pozycjach całego tekstu. */
const notesIn = (line: Line) => scanLine(line.text, line.from).filter((span) => span.kind === "note");

/** Dwa kawałki sklejone tak, żeby na styku nie stanęły dwa odstępy z rzędu. */
const joined = (left: string, right: string) => (/\s$/.test(left) || left === "" ? left + right.trimStart() : left + right);

/**
 * Uwaga na marginesie. Zaznaczenie staje się uwagą, w każdym wierszu osobno, bo uwaga nie wychodzi poza
 * wiersz; bez zaznaczenia powstaje pusta uwaga z kursorem w środku. Drugie naciśnięcie zdejmuje znaczniki:
 * z uwagi, w której stoi kursor albo całe zaznaczenie, zostaje sama treść, a pusta uwaga znika.
 * Uwagi, które zaznaczenie obejmuje tylko w części, zlewają się z nim w jedną: znaczniki w środku uwagi
 * zamknęłyby ją za wcześnie.
 */
function note(state: EditorState): TransactionSpec {
  const range = state.selection.main;
  const inner = (span: { from: number; to: number }) => state.sliceDoc(span.from + NOTE_MARK, span.to - NOTE_MARK);
  if (range.empty) {
    const line = state.doc.lineAt(range.head);
    const around = notesIn(line).find((span) => span.from < range.head && range.head < span.to);
    if (around) {
      const text = inner(around);
      const kept = text.trim();
      // Kursor zostaje przy tym samym znaku treści; w samych znacznikach i odstępach staje na brzegu.
      const lead = text.length - text.trimStart().length;
      const within = Math.min(Math.max(0, range.head - around.from - NOTE_MARK - lead), kept.length);
      let { from, to } = around;
      if (!kept) {
        // Pusta uwaga znika razem z odstępem, który wstawiono z nią: wiersz wraca do postaci sprzed skrótu.
        const before = line.text[from - line.from - 1];
        const after = line.text[to - line.from];
        if ((before === undefined || /[\s([{„«]/.test(before)) && after === " ") to++;
        else if (before === " " && (after === undefined || /[.,;:!?…)\]}”»]/.test(after))) from--;
      }
      return { changes: { from, to, insert: kept }, selection: { anchor: from + within } };
    }
    const before = line.text.slice(0, range.head - line.from);
    const after = line.text.slice(range.head - line.from);
    const lead = before === "" || /[\s([{„«]$/.test(before) ? "" : " ";
    const trail = after === "" || /^[\s.,;:!?…)\]}”»]/.test(after) ? "" : " ";
    return { changes: { from: range.head, insert: `${lead}%%  %%${trail}` }, selection: { anchor: range.head + lead.length + NOTE_MARK + 1 } };
  }

  const parts = pieces(state, range).map((piece) => {
    const touching = notesIn(state.doc.lineAt(piece.from)).filter((span) => span.from < piece.to && span.to > piece.from);
    const only = touching.length === 1 ? touching[0] : undefined;
    return { piece, touching, inside: only !== undefined && only.from <= piece.from && piece.to <= only.to };
  });
  if (parts.length === 0) return {};
  const off = parts.every((part) => part.inside);
  const changes = parts.map(({ piece, touching }) => {
    if (off) {
      const span = touching[0] as { from: number; to: number };
      return { from: span.from, to: span.to, insert: inner(span).trim() };
    }
    const from = Math.min(piece.from, ...touching.map((span) => span.from));
    const to = Math.max(piece.to, ...touching.map((span) => span.to));
    let content = "";
    let at = from;
    for (const span of touching) {
      content = joined(joined(content, state.sliceDoc(at, span.from)), inner(span));
      at = span.to;
    }
    content = joined(content, state.sliceDoc(at, to)).trim();
    return { from, to, insert: `%% ${content} %%` };
  });
  const set = state.changes(changes);
  const first = changes[0] as { from: number; to: number };
  const last = changes[changes.length - 1] as { from: number; to: number };
  // Zaznaczone zostaje to, co powstało: drugie naciśnięcie cofa pierwsze.
  return { changes: set, selection: EditorSelection.range(set.mapPos(first.from, -1), set.mapPos(last.to, 1)) };
}

/** Treść przypisu o tej etykiecie: pierwsza, bo druga o tej samej do pliku nie trafia. */
export function definitionOf(markup: Markup, label: string): FootnoteDef | undefined {
  const key = noteKey(label);
  return markup.defs.find((def) => def.state !== "duplicate" && noteKey(def.label) === key);
}

/** Pierwszy odsyłacz w tekście do przypisu o tej etykiecie; odsyłacz stojący w treści przypisu się nie liczy. */
export function referenceOf(markup: Markup, label: string): FootnoteRef | undefined {
  const key = noteKey(label);
  return markup.refs.find((ref) => ref.state !== "nested" && noteKey(ref.label) === key);
}

/** Akapit z treścią przypisu na końcu tekstu: przed nim staje pusty wiersz, chyba że tekst już się nim kończy. */
function definitionAtEnd(state: EditorState, mark: string, emptyStart: boolean): string {
  const doc = state.doc;
  const tail = doc.sliceString(Math.max(0, doc.length - 2));
  const gap = emptyStart ? "\n\n" : tail.endsWith("\n\n") ? "" : tail.endsWith("\n") ? "\n" : "\n\n";
  return `${gap}${mark}: `;
}

/** Przycisk, który w tym miejscu nic nie wstawi, mówi dlaczego: martwy przycisk wygląda jak błąd aplikacji. */
const PLAIN_HERE = {
  footnote: "W tym miejscu przypis byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i naciśnij jeszcze raz.",
  link: "W tym miejscu odnośnik byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i wstaw odnośnik jeszcze raz.",
  image: "W tym miejscu obraz byłby zwykłym tekstem (tak jest w bloku kodu). Postaw kursor poza kodem i wstaw obraz jeszcze raz.",
} as const;

/**
 * Przypis: odsyłacz `[^n]` za kursorem (albo za zaznaczeniem, które zostaje nietknięte) i akapit
 * `[^n]: ` na końcu tekstu, z kursorem w środku, żeby od razu pisać treść. Numer jest o jeden większy
 * od największej liczby wśród etykiet tekstu: w pliku przypisy i tak liczą się w kolejności odsyłaczy,
 * a etykieta ma tylko się nie powtórzyć.
 *
 * Przycisk nie robi pary, która nie działa, a tam, gdzie przypis już jest, prowadzi na jego drugi koniec.
 * W treści przypisu odsyłacz byłby zwykłym tekstem, a autor, który skończył ją pisać, chce wrócić do
 * zdania: przycisk prowadzi za odsyłacz tego przypisu. Z kursorem w środku odsyłacza prowadzi do jego
 * treści, a gdy jej brak, zakłada ją. W uwadze na marginesie odsyłacz staje za uwagą, a w kodzie nie
 * staje wcale.
 */
function footnote(state: EditorState): TransactionSpec | string {
  const doc = state.doc;
  const text = doc.toString();
  const markup = markupOf(text);
  let at = state.selection.main.to;
  const line = doc.lineAt(at);
  const inside = markup.defs.find((def) => def.from <= line.to && def.to >= line.from);
  if (inside) {
    const back = referenceOf(markup, inside.label);
    return back ? { selection: { anchor: back.to } } : `Ten przypis nie ma odsyłacza w tekście, więc nie ma dokąd wrócić. Dopisz w zdaniu [^${inside.label}].`;
  }
  const within = markup.refs.find((ref) => ref.from < at && at < ref.to);
  if (within) {
    const content = definitionOf(markup, within.label);
    if (content) return { selection: { anchor: content.to } };
    const added = definitionAtEnd(state, `[^${within.label}]`, false);
    return { changes: { from: doc.length, insert: added }, selection: { anchor: doc.length + added.length } };
  }
  const around = markup.notes.find((note) => note.from < at && at < note.to);
  if (around) at = around.to;
  // W środku odnośnika odsyłacz rozerwałby go na pół: staje za nim.
  const linked = markup.links.find((link) => link.from < at && at < link.to);
  if (linked) at = linked.to;
  let last = 0;
  for (const item of [...markup.refs, ...markup.defs]) if (/^\d{1,9}$/.test(item.label)) last = Math.max(last, Number(item.label));
  const mark = `[^${last + 1}]`;
  // W kodzie (między grawisami albo w bloku kodu) znacznik zostałby dosłownym tekstem, a treść bez odsyłacza.
  const probe = markupOf(`${text.slice(0, at)}${mark}${text.slice(at)}`);
  if (!probe.refs.some((ref) => ref.from === at && ref.state !== "nested")) return PLAIN_HERE.footnote;
  const content = definitionAtEnd(state, mark, doc.length === 0 && at === 0);
  return { changes: [{ from: at, insert: mark }, { from: doc.length, insert: content }], selection: { anchor: doc.length + mark.length + content.length } };
}

/**
 * Odnośnik do innego tekstu biblioteki. Zaznaczone słowa stają się tekstem odnośnika (dostają nawiasy
 * i adres, nic z nich nie znika); bez zaznaczenia tekstem odnośnika jest tytuł. Zaznaczenie, które nie
 * może być tekstem odnośnika (ma nawias kwadratowy, przechodzi do następnego wiersza, zaczyna się w kodzie
 * albo w połowie innego znacznika), zostaje nietknięte, a odnośnik z tytułem staje za nim. Z kursorem
 * w środku innego odnośnika nowy staje za nim. Napis zamiast zmiany: tu odnośnik nie byłby odnośnikiem.
 */
export function linkSpec(state: EditorState, workId: string, title: string): TransactionSpec | string {
  const { from, to } = state.selection.main;
  const text = state.doc.toString();
  const picked = text.slice(from, to);
  // Czy z danej wstawki naprawdę wyjdzie odnośnik, mówi ten sam czytnik, który potem go pokaże.
  const works = (changed: string, addressTo: number) => markupOf(changed).links.some((link) => link.addressTo === addressTo && link.workId === workId);
  if (picked.trim() !== "" && !/[[\]\n]/.test(picked)) {
    const tail = `](${workAddress(workId)})`;
    const end = to + 1 + tail.length;
    if (markupOf(`${text.slice(0, from)}[${picked}${tail}${text.slice(to)}`).links.some((link) => link.from === from && link.to === end && link.workId === workId)) {
      return { changes: [{ from, insert: "[" }, { from: to, insert: tail }], selection: { anchor: end } };
    }
  }
  let at = to;
  const around = markupOf(text).links.find((link) => link.from < at && at < link.to);
  if (around) at = around.to;
  const link = workLink(title, workId);
  if (!works(`${text.slice(0, at)}${link}${text.slice(at)}`, at + link.length - 1)) return PLAIN_HERE.link;
  return { changes: { from: at, insert: link }, selection: { anchor: at + link.length } };
}

/** Czy odnośnik wstawiony teraz byłby odnośnikiem; napis, gdy nie, żeby nie otwierać wyboru tekstu na darmo. */
export function linkRefusal(state: EditorState): string | null {
  const plan = linkSpec(state, "x", "x");
  return typeof plan === "string" ? plan : null;
}

/**
 * Obraz ze składu serwera. Nie jest częścią zdania, więc staje własnym akapitem: w pustym wierszu
 * z kursorem albo pod wierszem, w którym kursor stoi (zdania nie rozrywa i niczego nie zastępuje).
 * Kursor na samym początku wiersza znaczy „przed tym akapitem”, więc obraz staje nad nim: inaczej
 * nie dałoby się wstawić obrazu na początek tekstu. Kursor trafia między nawiasy kwadratowe, żeby
 * od razu wpisać opis. Napis zamiast zmiany: tu obraz nie byłby obrazem.
 */
export function imageSpec(state: EditorState, sha: string, description = ""): TransactionSpec | string {
  const doc = state.doc;
  const head = state.selection.main.to;
  const line = doc.lineAt(head);
  const empty = line.text.trim() === "";
  const from = empty || head === line.from ? line.from : line.to;
  const to = empty ? line.to : from;
  const before = doc.sliceString(Math.max(0, from - 2), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + 2));
  const lead = from === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  // Na końcu tekstu powstaje od razu pusty akapit na ciąg dalszy, jak po przerwie między scenami.
  const trail = to === doc.length ? "\n\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const mark = imageMark(description, sha);
  const at = from + lead.length;
  const text = doc.toString();
  // Czy z wstawki naprawdę wyjdzie obraz, mówi ten sam czytnik, który potem go pokaże: w bloku kodu nie wyjdzie.
  if (!markupOf(`${text.slice(0, from)}${lead}${mark}${trail}${text.slice(to)}`).images.some((image) => image.from === at && image.sha === sha)) return PLAIN_HERE.image;
  // Kursor za opisem, przed nawiasem zamykającym: przy pustym opisie to miejsce między nawiasami.
  return { changes: { from, to, insert: `${lead}${mark}${trail}` }, selection: { anchor: at + mark.indexOf("](") } };
}

/** Czy obraz wstawiony teraz byłby obrazem; napis, gdy nie, żeby nie otwierać wyboru pliku na darmo. */
export function imageRefusal(state: EditorState): string | null {
  const plan = imageSpec(state, "0".repeat(64));
  return typeof plan === "string" ? plan : null;
}

/** Zmiana, którą dane formatowanie robi z bieżącym zaznaczeniem. */
export function formatSpec(state: EditorState, kind: FormatKind): TransactionSpec {
  const plan = formatPlan(state, kind);
  return typeof plan === "string" ? {} : plan;
}

/** Jak `formatSpec`, ale gdy w tym miejscu nic się nie da zrobić, zamiast pustej zmiany wraca zdanie dla autora. */
export function formatPlan(state: EditorState, kind: FormatKind): TransactionSpec | string {
  switch (kind) {
    case "bold":
      return emphasis(state, 2);
    case "italic":
      return emphasis(state, 1);
    case "heading":
      return heading(state);
    case "quote":
      return prefix(state, QUOTE, "> ");
    case "list":
      return prefix(state, BULLET, "- ");
    case "scene":
      return scene(state);
    case "note":
      return note(state);
    case "footnote":
      return footnote(state);
  }
}

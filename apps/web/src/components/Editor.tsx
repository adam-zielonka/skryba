import { defaultKeymap, history, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands";
import { openSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Facet, MapMode, Prec, type Range, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap, placeholder } from "@codemirror/view";
import { type LinkTarget, type Markup, NOTE_MARK, SCENE_BREAK, WORK_LINK, blankMarkup, emphasisSpans, imageLinkOf, markupOf, smartInput } from "@skryba/core";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { type FormatKind, definitionOf, emptyPairCleanup, formatPlan, imageRefusal, imageSpec, linkRefusal, linkSpec, referenceOf } from "../lib/format.ts";
import { titleOf } from "../lib/meta.ts";
import type { Spot } from "../lib/place.ts";
import { applePlatform } from "../lib/platform.ts";
import { getPrefs, usePrefs } from "../lib/prefs.ts";
import { ImageWidget } from "./editorImages.ts";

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
  /**
   * Pogrubienie, kursywa, nagłówek, cytat, lista, przerwa między scenami, uwaga na marginesie albo przypis
   * dla bieżącego zaznaczenia. Gdy w tym miejscu nic się nie da zrobić (przypis w kodzie), wraca zdanie dla autora.
   */
  format(kind: FormatKind): string | null;
  /**
   * Przechodzi z miejsca kursora: odnośnikiem do innego tekstu, z odsyłacza do treści przypisu albo z powrotem.
   * Fałsz, gdy w tym miejscu nie ma dokąd przejść.
   */
  follow(): boolean;
  /** Znaczniki Skryby w treści (uwagi na marginesie), policzone przez edytor dla tego, co jest w nim teraz. */
  markup(): Markup;
  /**
   * Wstawia odnośnik do tekstu biblioteki: zaznaczone słowa stają się jego tekstem, a bez zaznaczenia
   * tekstem jest `title`. Działa na zaznaczeniu, które edytor pamięta, także gdy fokus ma okno wyboru.
   * Gdy w tym miejscu odnośnik nie byłby odnośnikiem (kod), nic nie wstawia i wraca zdanie dla autora.
   */
  insertLink(workId: string, title: string): string | null;
  /** To samo zdanie przed otwarciem wyboru tekstu: autor nie wybiera na darmo. */
  linkRefusal(): string | null;
  /**
   * Wstawia obraz ze składu jako własny akapit pod wierszem z kursorem i stawia kursor w jego opisie.
   * W kodzie nic nie wstawia i wraca zdanie dla autora.
   */
  insertImage(sha: string): string | null;
  /** To samo zdanie przed otwarciem wyboru pliku. */
  imageRefusal(): string | null;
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
      // Gwiazdka w uwadze na marginesie ani podkreślnik w etykiecie przypisu nie otwierają wyróżnienia:
      // składanie zdejmuje te znaczniki, zanim je policzy.
      for (const span of emphasisSpans(blankMarkup(line.text), line.from)) {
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

const note = Decoration.mark({ class: "cm-note" });
const noteMark = Decoration.mark({ class: "cm-note-mark" });
const noteLine = Decoration.line({ class: "cm-note-line" });
const footnoteLine = Decoration.line({ class: "cm-fn-line" });
const footnoteBad = Decoration.mark({ class: "cm-fn cm-fn-bad" });

/** Co jest nie tak z przypisem, słowami: sam kolor ani podkreślenie nie powiedzą tego na telefonie. */
export const FOOTNOTE_PROBLEMS = {
  missing: "brak treści przypisu",
  nested: "odsyłacz w przypisie nie działa",
  orphan: "bez odsyłacza w tekście",
  duplicate: "ta etykieta ma już przypis",
} as const;

/** Krótki napis za znacznikiem (przypisu, odnośnika), z którym coś jest nie tak. Nie należy do treści tekstu. */
class ProblemBadge extends WidgetType {
  readonly text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  override eq(other: ProblemBadge) {
    return other.text === this.text;
  }
  toDOM() {
    const badge = document.createElement("span");
    badge.className = "cm-fn-badge";
    badge.textContent = this.text;
    return badge;
  }
  override ignoreEvent() {
    return false;
  }
}

const problem = (text: string) => Decoration.widget({ widget: new ProblemBadge(text), side: 1 });
const footnoteMark = (number: number) => Decoration.mark({ class: "cm-fn", attributes: { title: `Przypis ${number} w złożonym pliku` } });

/** Co edytor wie o bibliotece poza własną treścią: dokąd prowadzi odnośnik i jak nim przejść. */
interface LinkActions {
  target(workId: string): LinkTarget;
  follow(workId: string): void;
}

const linkActions = Facet.define<LinkActions, LinkActions | null>({ combine: (values) => values[0] ?? null });
/** Biblioteka się zmieniła: ten sam odnośnik może prowadzić teraz do tekstu w koszu albo o innym tytule. */
const refreshLinks = StateEffect.define<null>();

const linkText = Decoration.mark({ class: "cm-link" });
const linkBroken = Decoration.mark({ class: "cm-link cm-link-bad" });
const linkBracket = Decoration.mark({ class: "cm-link-mark" });
const linkAddress = Decoration.mark({ class: "cm-link-mark cm-link-address" });

/** Odnośnik, którym nie da się przejść, słowami: jak przy przypisach, sam kolor tego nie powie. */
export const LINK_PROBLEMS = {
  trashed: "tekst jest w koszu",
  missing: "nie ma takiego tekstu",
} as const;

const SVG = "http://www.w3.org/2000/svg";

/**
 * Przycisk za odnośnikiem do tekstu: przejście jednym dotknięciem, bez klawisza, którego telefon nie ma.
 * Podpis podaje dzisiejszy tytuł tekstu, bo tekst odnośnika bywa inny.
 */
class OpenLink extends WidgetType {
  readonly workId: string;
  readonly title: string;
  constructor(workId: string, title: string) {
    super();
    this.workId = workId;
    this.title = title;
  }
  override eq(other: OpenLink) {
    return other.workId === this.workId && other.title === this.title;
  }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-link-open";
    button.title = `Otwórz tekst: ${this.title}`;
    button.setAttribute("aria-label", button.title);
    const icon = document.createElementNS(SVG, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    for (const d of ["M7 7h10v10", "M7 17 17 7"]) {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      icon.append(path);
    }
    button.append(icon);
    // Naciśnięcie nie zabiera tekstowi fokusu ani kursora: gdy przejście się nie uda, autor pisze dalej tam, gdzie pisał.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      view.state.facet(linkActions)?.follow(this.workId);
    });
    return button;
  }
  override ignoreEvent() {
    return true;
  }
}

/**
 * Identyfikator w adresie odnośnika: w treści zostaje cały, na ekranie stoi za niego wielokropek.
 * Autor go nie pisze i nie czyta, a na telefonie zajmowałby osobny wiersz przy każdym odnośniku.
 * Gdy kursor wejdzie w adres, identyfikator widać w całości: nic nie jest wpisywane ani kasowane na ślepo.
 */
class HiddenId extends WidgetType {
  readonly title: string;
  constructor(title: string) {
    super();
    this.title = title;
  }
  override eq(other: HiddenId) {
    return other.title === this.title;
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "cm-link-id";
    mark.textContent = "…";
    mark.title = this.title;
    return mark;
  }
  override ignoreEvent() {
    return false;
  }
}

const hiddenId = Decoration.replace({ widget: new HiddenId("Identyfikator tekstu, do którego prowadzi odnośnik. Skryba wstawia go sama.") });
const hiddenSha = Decoration.replace({ widget: new HiddenId("Skrót pliku obrazu w składzie serwera. Skryba wstawia go sama.") });
const imageAlt = Decoration.mark({ class: "cm-image-alt" });

/**
 * Wyróżnienia znaczników Skryby dla całej treści: uwaga na marginesie i wiersz, który jest nią cały,
 * odsyłacz do przypisu i akapit z jego treścią. Przypis, który do pliku nie trafi tak, jak autor
 * zamierzał, ma falowane podkreślenie i napis mówiący, o co chodzi.
 */
function markupDecorations(state: EditorState, markup: Markup, open: number): { decorations: DecorationSet; atoms: DecorationSet; open: number } {
  const ranges: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  let marked = -1;
  for (const item of markup.notes) {
    ranges.push(note.range(item.from, item.to), noteMark.range(item.from, item.from + NOTE_MARK), noteMark.range(item.to - NOTE_MARK, item.to));
    if (!item.alone) continue;
    const line = state.doc.lineAt(item.from).from;
    if (line !== marked) ranges.push(noteLine.range(line));
    marked = line;
  }
  for (const ref of markup.refs) {
    if (ref.state === "ok") ranges.push(footnoteMark(ref.number).range(ref.from, ref.to));
    else ranges.push(footnoteBad.range(ref.from, ref.to), problem(FOOTNOTE_PROBLEMS[ref.state]).range(ref.to));
  }
  for (const def of markup.defs) {
    // Znacznik to `[^etykieta]:`; treść zaczyna się za nim, a kolejne wiersze należą do tego samego przypisu.
    const head = def.from + def.label.length + 4;
    if (def.state === "ok") ranges.push(footnoteMark(def.number).range(def.from, head));
    else ranges.push(footnoteBad.range(def.from, head), problem(FOOTNOTE_PROBLEMS[def.state]).range(head));
    for (let pos = def.from; pos <= def.to; ) {
      const line = state.doc.lineAt(pos);
      ranges.push(footnoteLine.range(line.from));
      pos = line.to + 1;
    }
  }
  // Odnośnik do tekstu: podkreślony tekst, przygaszone nawiasy z adresem i przycisk przejścia albo napis,
  // że nie ma dokąd przejść. Bez wiedzy o bibliotece (edytor poza widokiem tekstu) zostaje samo wyróżnienie.
  const actions = state.facet(linkActions);
  for (const link of markup.links) {
    const target = actions?.target(link.workId);
    ranges.push(linkBracket.range(link.from, link.textFrom), (target && target.state !== "ok" ? linkBroken : linkText).range(link.textFrom, link.textTo), linkAddress.range(link.textTo, link.to));
    // Wielokropek tylko za adres w postaci, w jakiej wstawia go Skryba: adres z odstępami zostaje widoczny cały.
    const id = link.addressFrom + WORK_LINK.length;
    if (link.addressFrom !== open && id < link.addressTo && state.sliceDoc(link.addressFrom, id) === WORK_LINK && !/\s/.test(state.sliceDoc(link.addressTo - 1, link.addressTo))) hidden.push(hiddenId.range(id, link.addressTo));
    if (target?.state === "ok") ranges.push(Decoration.widget({ widget: new OpenLink(link.workId, titleOf(target.work)), side: 1 }).range(link.to));
    else if (target) ranges.push(problem(LINK_PROBLEMS[target.state]).range(link.to));
  }
  // Obraz: przygaszone nawiasy z adresem (skrót pliku schowany jak identyfikator tekstu), opis zwykłym pismem
  // i sam obraz pod wierszem, w którym stoi jego znacznik.
  for (const image of markup.images) {
    ranges.push(linkBracket.range(image.from, image.textFrom), linkAddress.range(image.textTo, image.to));
    if (image.textTo > image.textFrom) ranges.push(imageAlt.range(image.textFrom, image.textTo));
    // Zdjęcie z importu dziennika ma inny początek adresu niż obraz wstawiony tutaj; chowa się tak samo.
    const link = imageLinkOf(state.sliceDoc(image.addressFrom, image.addressTo));
    if (image.addressFrom !== open && link && !/\s/.test(state.sliceDoc(image.addressTo - 1, image.addressTo))) hidden.push(hiddenSha.range(image.addressFrom + link.length, image.addressTo));
    ranges.push(Decoration.widget({ widget: new ImageWidget(image.sha, image.alt), block: true, side: 1 }).range(state.doc.lineAt(image.to).to));
  }
  ranges.push(...hidden);
  return { decorations: Decoration.set(ranges, true), atoms: Decoration.set(hidden, true), open };
}

/**
 * Początek adresu (odnośnika albo obrazu), w którym stoi kursor; -1, gdy w żadnym. Zaznaczenie adresu
 * nie odsłania.
 */
function openAddress(state: EditorState, markup: Markup): number {
  const range = state.selection.main;
  if (!range.empty) return -1;
  const within = (item: { addressFrom: number; addressTo: number }) => item.addressFrom <= range.head && range.head <= item.addressTo;
  return (markup.links.find(within) ?? markup.images.find(within))?.addressFrom ?? -1;
}

const readMarkup = (state: EditorState) => {
  const markup = markupOf(state.doc.toString());
  return { markup, ...markupDecorations(state, markup, openAddress(state, markup)) };
};

/**
 * Znaczniki Skryby w treści. Liczone dla całego tekstu, nie tylko dla widocznej części: o tym, czy `%%`
 * jest uwagą, decyduje też blok kodu otwarty wiele wierszy wyżej, a lista uwag obok tekstu pokazuje je wszystkie.
 */
const markupField = StateField.define<{ markup: Markup; decorations: DecorationSet; atoms: DecorationSet; open: number }>({
  create: readMarkup,
  update(value, transaction) {
    if (transaction.docChanged) return readMarkup(transaction.state);
    if (value.markup.links.length === 0 && value.markup.images.length === 0) return value;
    // Treść ta sama, ale biblioteka inna albo kursor wszedł w adres odnośnika (lub z niego wyszedł):
    // liczą się od nowa tylko wyróżnienia, i tylko gdy tekst ma odnośniki albo obrazy.
    const open = transaction.selection ? openAddress(transaction.state, value.markup) : value.open;
    if (open !== value.open || transaction.effects.some((effect) => effect.is(refreshLinks))) return { markup: value.markup, ...markupDecorations(transaction.state, value.markup, open) };
    return value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    // Schowany identyfikator jest jednym krokiem dla rozciąganego zaznaczenia: nie da się w nim utknąć.
    EditorView.atomicRanges.of((view) => view.state.field(field).atoms),
  ],
});

/**
 * „Znajdź i zamień” nie rusza adresów odnośników: zamiana litery albo słowa w całym tekście zmieniłaby
 * też identyfikatory, których autor nie widzi, i odnośniki przestałyby prowadzić do swoich tekstów.
 * Pisanie, wklejanie i kasowanie działają na adresie jak na każdym innym tekście.
 */
const keepAddresses = EditorState.changeFilter.of((transaction) => {
  if (!transaction.docChanged || !transaction.isUserEvent("input.replace")) return true;
  const { links, images } = transaction.startState.field(markupField).markup;
  if (links.length === 0 && images.length === 0) return true;
  // Odcinki mają iść po kolei; odnośniki i obrazy nie zachodzą na siebie, więc wystarczy je ułożyć.
  const spans = [...links, ...images].sort((a, b) => a.addressFrom - b.addressFrom);
  const kept: number[] = [];
  for (const span of spans) kept.push(span.addressFrom, span.addressTo);
  return kept;
});

/**
 * Kasowanie przy odnośniku i przy obrazie. Reguły patrzą na zmianę, nie na klawisz: kasowanie z klawiatury
 * telefonu przychodzi inną drogą niż z klawiatury komputera, a przytrzymany klawisz kasuje tam po kilka znaków.
 *
 * Odnośnik: Backspace tuż za nim (albo Delete tuż przed nim) zdejmuje go jednym krokiem i zostawia jego słowa.
 * Bez tego znikałby sam nawias, a w tekście zostawało pół odnośnika z odsłoniętym identyfikatorem, którego
 * autor nigdy nie wpisywał.
 *
 * Obraz jest jedną rzeczą: kasowanie, które naruszyłoby jego znacznik (wykrzyknik, nawias, kawałek opisu razem
 * z nawiasem), zabiera obraz w całości, bo inaczej zostałby po nim odsłonięty skrót pliku. Opis jest jak pole:
 * kasowanie w nim działa zwyczajnie, a klawisz na jego brzegu nie wychodzi poza nawias, chyba że opisu nie ma
 * wcale (autor rozmyślił się zaraz po wstawieniu). Adres odsłonięty kursorem autor poprawia jak zwykły tekst.
 */
const unlink = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || !transaction.isUserEvent("delete")) return transaction;
  const { links, images } = transaction.startState.field(markupField).markup;
  if (links.length === 0 && images.length === 0) return transaction;
  const back = transaction.isUserEvent("delete.backward");
  const forward = transaction.isUserEvent("delete.forward");
  let from = -1;
  let to = -1;
  let changes = 0;
  let pure = true;
  transaction.changes.iterChanges((start, end, _fromB, _toB, inserted) => {
    changes++;
    from = start;
    to = end;
    if (inserted.length > 0) pure = false;
  });
  if (changes !== 1 || !pure || to <= from) return transaction;
  const event = transaction.annotation(Transaction.userEvent) ?? "delete";

  let cutFrom = from;
  let cutTo = to;
  let damaged = false;
  for (const image of images) {
    if (image.to <= from) continue;
    if (image.from >= to) break;
    // Cały obraz i tak znika; zmiana w samym opisie albo w samym adresie jest zwykłą poprawką.
    if (from <= image.from && to >= image.to) continue;
    if (from >= image.textFrom && to <= image.textTo) continue;
    if (from >= image.addressFrom && to <= image.addressTo) continue;
    if (to - from === 1 && image.alt !== "" && ((back && from === image.textFrom - 1) || (forward && from === image.textTo))) return [];
    damaged = true;
    cutFrom = Math.min(cutFrom, image.from);
    cutTo = Math.max(cutTo, image.to);
  }
  if (damaged) return { changes: { from: cutFrom, to: cutTo }, selection: { anchor: cutFrom }, userEvent: event, scrollIntoView: true };

  if (to - from !== 1 || (!back && !forward)) return transaction;
  const link = links.find((item) => (back ? item.to === from + 1 : item.from === from));
  if (!link) return transaction;
  return {
    changes: [
      { from: link.from, to: link.textFrom },
      { from: link.textTo, to: link.to },
    ],
    selection: { anchor: back ? link.textTo - (link.textFrom - link.from) : link.from },
    userEvent: event,
    scrollIntoView: true,
  };
});

/** Stawia kursor we wskazanym miejscu i pokazuje je. */
function place(view: EditorView, pos: number): boolean {
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  view.focus();
  return true;
}

/**
 * Przejście z miejsca w treści: odnośnikiem do innego tekstu, z odsyłacza do treści przypisu albo
 * ze znacznika treści z powrotem do odsyłacza. Fałsz, gdy w tym miejscu nie ma dokąd przejść.
 */
function followAt(view: EditorView, pos: number): boolean {
  const { markup } = view.state.field(markupField);
  const link = markup.links.find((item) => item.from <= pos && pos <= item.to);
  if (link) {
    const actions = view.state.facet(linkActions);
    actions?.follow(link.workId);
    return actions !== null;
  }
  const ref = markup.refs.find((item) => item.from <= pos && pos <= item.to);
  if (ref) {
    const content = definitionOf(markup, ref.label);
    return content ? place(view, content.to) : false;
  }
  const def = markup.defs.find((item) => item.from <= pos && pos <= item.from + item.label.length + 4);
  if (def) {
    const back = referenceOf(markup, def.label);
    return back ? place(view, back.to) : false;
  }
  return false;
}

/** Klik z klawiszem aplikacji (⌘ na Macu, Ctrl gdzie indziej) przechodzi tam, dokąd prowadzi znacznik; skrót robi to przez `follow`. */
const following: Extension = [
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || !(applePlatform() ? event.metaKey : event.ctrlKey)) return false;
      // Dokładnie pod wskaźnikiem: klik w pusty margines za wierszem, który kończy się odnośnikiem, nim nie jest.
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      return pos !== null && followAt(view, pos);
    },
  }),
];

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

/**
 * Klawisze edytora bez tych, które Skryba oddaje autorowi do ustawienia: pogrubienie, kursywa, uwaga
 * i przejście odnośnikiem idą przez wspólny nasłuch (`lib/keys.ts`). Ctrl/⌘ + I i Ctrl/⌘ + / z domyślnego
 * zestawu CodeMirror (zaznaczanie składni, komentarz) w prozie nic nie znaczą i wracałyby, gdyby autor
 * przeniósł kursywę albo uwagę pod inny skrót.
 */
const EDITOR_KEYS = [...defaultKeymap.filter((binding) => binding.key !== "Mod-i" && binding.key !== "Mod-/"), ...historyKeymap, ...searchKeymap];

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
  /** Dokąd prowadzi odnośnik do tekstu o tym identyfikatorze. Nowa funkcja znaczy: biblioteka się zmieniła. */
  linkTarget?(workId: string): LinkTarget;
  /** Autor chce przejść odnośnikiem do tekstu. */
  onFollow?(workId: string): void;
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

export function Editor({ ref, docKey, initialText, onChange, placeholderText, initialSpot, onSpot, linkTarget, onFollow }: Props) {
  const { spellcheck, typography: smart } = usePrefs();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSpotRef = useRef(onSpot);
  onSpotRef.current = onSpot;
  const linkTargetRef = useRef(linkTarget);
  linkTargetRef.current = linkTarget;
  const onFollowRef = useRef(onFollow);
  onFollowRef.current = onFollow;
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
          keymap.of(EDITOR_KEYS),
          search({ top: true }),
          EditorState.phrases.of(PHRASES),
          searchTheme,
          markdownLines,
          // Przed polem znaczników: jego pierwsze wyróżnienia już pytają, dokąd prowadzą odnośniki.
          ...(linkTargetRef.current ? [linkActions.of({ target: (id) => linkTargetRef.current?.(id) ?? { state: "missing" }, follow: (id) => onFollowRef.current?.(id) })] : []),
          markupField,
          keepAddresses,
          unlink,
          following,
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: nowa funkcja to sygnał, że biblioteka się zmieniła
  useEffect(() => {
    view.current?.dispatch({ effects: refreshLinks.of(null) });
  }, [linkTarget]);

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
        if (!editor) return null;
        const plan = formatPlan(editor.state, kind);
        if (typeof plan !== "string") editor.dispatch({ ...plan, userEvent: "input", scrollIntoView: true });
        editor.focus();
        return typeof plan === "string" ? plan : null;
      },
      follow: () => (view.current ? followAt(view.current, view.current.state.selection.main.head) : false),
      markup: () => view.current?.state.field(markupField).markup ?? markupOf(""),
      linkRefusal: () => (view.current ? linkRefusal(view.current.state) : null),
      insertLink(workId, title) {
        const editor = view.current;
        if (!editor) return null;
        const plan = linkSpec(editor.state, workId, title);
        if (typeof plan !== "string") editor.dispatch({ ...plan, userEvent: "input", scrollIntoView: true });
        editor.focus();
        return typeof plan === "string" ? plan : null;
      },
      imageRefusal: () => (view.current ? imageRefusal(view.current.state) : null),
      insertImage(sha) {
        const editor = view.current;
        if (!editor) return null;
        const plan = imageSpec(editor.state, sha);
        if (typeof plan !== "string") editor.dispatch({ ...plan, userEvent: "input", scrollIntoView: true });
        editor.focus();
        return typeof plan === "string" ? plan : null;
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

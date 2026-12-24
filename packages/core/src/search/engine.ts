import { cardKindOf } from "../cards.ts";
import type { WorkRole, WorkStatus } from "../events.ts";
import { blankAddresses, ownAddresses } from "../markup.ts";
import type { Capture, Library, Work } from "../state.ts";
import { dayKey } from "../stats.ts";
import { fold } from "../text.ts";
import { type Clause, type ParsedQuery, parseQuery } from "./query.ts";
import { isStopword } from "./stopwords-pl.ts";
import { eachWord, editDistance, formOf, hasDiacritics, needsOwnMarks, stemOf, stemsOf, typoBudget } from "./tokens.ts";

/**
 * Wyszukiwarka pełnotekstowa biblioteki. Działa w całości w pamięci, tak samo w przeglądarce
 * (także bez sieci i w wersji pokazowej) i na serwerze.
 *
 * Indeks to słownik słów oraz, dla każdego tekstu, ciąg numerów słów z ich położeniem.
 * Zapytanie zamienia się na zbiory numerów słów z wagami (dokładna forma, inna odmiana tego
 * samego rdzenia, początek słowa, literówka), a wyszukiwanie to jedno przejście po ciągach
 * liczb — kilka milisekund dla biblioteki rzędu miliona słów. Dzięki zapisanym położeniom
 * wyrażenia w cudzysłowie, bliskość słów i fragmenty z wyróżnieniem nie wymagają osobnych struktur.
 */

export type DocKind = "work" | "capture";
export type SearchSort = "relevance" | "newest" | "oldest";
export type Range = [from: number, to: number];

export interface SearchOptions {
  /** Ile wyników dostaje fragmenty i trafia na listę; domyślnie 30. */
  limit?: number;
  sort?: SearchSort;
  /** Dokładne nazwy zbiorów, do których zawęża interfejs. */
  shelves?: readonly string[] | null;
  /** Szukaj też w koszu. */
  trashed?: boolean;
  /** Szukaj też w nieodłożonych zapiskach; domyślnie tak. */
  captures?: boolean;
  /** Autor jeszcze pisze: ostatnie słowo jest początkiem słowa. */
  typing?: boolean;
  /** Najwięcej fragmentów na jeden wynik; domyślnie 3. Zero oszczędza drugie przejście po treści (filtr listy). */
  snippets?: number;
  /**
   * „any”: wystarczy część słów, a im więcej ich pasuje, tym wyżej tekst. Tak szuka się
   * materiału do pytania zadanego zwykłym zdaniem; domyślnie („all”) muszą pasować wszystkie.
   */
  match?: "all" | "any";
}

/**
 * Fragment treści bez adresów własnych odnośników Skryby (razem z ich nawiasami): w wynikach autor widzi
 * swoje słowa, a nie identyfikator tekstu. Wyróżnienia przesuwają się o to, co wycięto przed nimi; w samym
 * adresie wyróżnienia nie ma, bo wyszukiwarka adresów nie czyta.
 */
function withoutAddresses(text: string, addresses: readonly number[], from: number, to: number, marks: Range[]): { text: string; marks: Range[] } {
  const pieces: string[] = [];
  const cuts: number[] = [];
  let copied = from;
  for (let index = 0; index < addresses.length; index += 2) {
    const start = Math.max(copied, (addresses[index] as number) - 1);
    const stop = Math.min(to, (addresses[index + 1] as number) + 1);
    if (stop <= start) continue;
    if (start >= to) break;
    pieces.push(text.slice(copied, start));
    cuts.push(start - from, stop - start);
    copied = stop;
  }
  if (cuts.length === 0) return { text: text.slice(from, to), marks };
  pieces.push(text.slice(copied, to));
  const moved = (position: number) => {
    let result = position;
    for (let index = 0; index < cuts.length; index += 2) {
      const at = cuts[index] as number;
      if (at >= position) break;
      result -= Math.min(cuts[index + 1] as number, position - at);
    }
    return result;
  };
  return { text: pieces.join(""), marks: marks.map(([start, end]) => [moved(start), moved(end)] as Range) };
}

/** Ile znaków odcinka zajmują adresy własnych odnośników razem z nawiasami. */
function hiddenIn(addresses: readonly number[], from: number, to: number): number {
  let hidden = 0;
  for (let index = 0; index < addresses.length; index += 2) {
    const start = Math.max(from, (addresses[index] as number) - 1);
    const stop = Math.min(to, (addresses[index + 1] as number) + 1);
    if (start >= to) break;
    if (stop > start) hidden += stop - start;
  }
  return hidden;
}

export interface Snippet {
  /** Fragment treści; odstępy i końce linii są pojedynczymi spacjami. */
  text: string;
  /** Wyróżnione miejsca, liczone od początku fragmentu. */
  marks: Range[];
  /** Położenie pierwszego trafienia w całej treści: tu otwiera się tekst. */
  at: number;
  clippedStart: boolean;
  clippedEnd: boolean;
}

export interface SearchHit {
  id: string;
  kind: DocKind;
  score: number;
  /** 0: pasują wszystkie słowa; 1: dopiero po wybaczeniu literówek; 2: pasuje tylko część słów. */
  tier: 0 | 1 | 2;
  /** Liczba trafień w treści. */
  count: number;
  titleMarks: Range[];
  snippets: Snippet[];
}

/** Opis trafień niezależny od indeksu: pozwala wyróżnić je w dowolnym tekście, np. w edytorze. */
export interface Highlighter {
  forms: Set<string>;
  /** Rdzenie szukanych słów: pasuje słowo, które ma taki rdzeń, główny albo dodatkowy. */
  stems: Set<string>;
  /** Dodatkowe rdzenie szukanych słów („ręce” → „ręka”): pasują tylko do głównego rdzenia słowa. */
  loose: Set<string>;
  prefixes: string[];
  phrases: string[][];
}

export interface SearchOutput {
  hits: SearchHit[];
  /** Wszystkie pasujące teksty, także te poza `limit`. */
  total: number;
  /** Suma trafień w treści wszystkich pasujących tekstów. */
  occurrences: number;
  /** Ile wyników przypada na zbiór, od najliczniejszego. */
  shelves: { shelf: string; count: number }[];
  /** Słowa, których nie było w bibliotece, i najbliższe im słowa, dla których są wyniki. */
  corrections: { from: string; to: string }[];
  highlighter: Highlighter;
  /** Zapytanie puste: nie było czego szukać. */
  empty: boolean;
}

interface Doc {
  no: number;
  key: string;
  id: string;
  kind: DocKind;
  /** Obiekt z biblioteki; ten sam obiekt oznacza, że nic się nie zmieniło. */
  ref: object;
  titleSource: string;
  extraSource: string;
  textSource: string;
  title: Int32Array;
  extra: Int32Array;
  text: Int32Array;
  starts: Int32Array;
  ends: Int32Array;
  shelf: string;
  shelfForm: string;
  tags: string[];
  place: string;
  /** Etap pracy tekstu; `none`, gdy go nie ma. Zapisek nie ma etapu ani miejsca w książce. */
  status: WorkStatus | "none";
  role: WorkRole;
  day: string;
  stamp: string;
  trashed: boolean;
  seen: number;
}

interface Matcher {
  /** Numer grupy zapytania; -1 dla słów wykluczonych. */
  group: number;
  titleOnly: boolean;
  /** Słowo: numery słów ze słownika i ich wagi. */
  weights: Map<number, number> | null;
  /** Wyrażenie: dopuszczalne numery słów na kolejnych miejscach. */
  sequence: Set<number>[] | null;
}

/** Przejście po bibliotece, które może zostać przerwane i podjęte w tym samym miejscu. */
interface Pass {
  /** Obiekty biblioteki, od których przejście się zaczęło: te same oznaczają tę samą bibliotekę. */
  works: Library["works"];
  captures: Library["captures"];
  workList: Work[];
  captureList: Capture[];
  /** Ile tekstów i zapisków już za nami. */
  next: number;
  generation: number;
}

interface Plan {
  matchers: Matcher[];
  groups: number;
  highlighter: Highlighter;
  corrections: { from: string; to: string }[];
  /** Któregoś słowa zapytania nie ma w bibliotece w żadnej formie, a jest dość długie na literówkę. */
  fuzzyUseful: boolean;
}

interface Found {
  doc: Doc;
  score: number;
  matched: number;
  count: number;
  tier: 0 | 1 | 2;
}

const BOOST_TITLE = 4;
const BOOST_EXTRA = 2.5;
const WEIGHT_FORM = 1;
const WEIGHT_OTHER_DIACRITICS = 0.9;
const WEIGHT_STEM = 0.75;
const WEIGHT_ALT = 0.65;
const WEIGHT_PREFIX = 0.6;
const WEIGHT_TYPO = [0, 0.45, 0.3] as const;
const WEIGHT_PHRASE = 1.5;
const K1 = 1.2;
const B = 0.5;
/** Poniżej tylu dokładnych wyników dochodzą wyniki z wybaczonymi literówkami. */
const FEW = 3;
const MAX_MATCHERS = 30;
const SNIPPET_BEFORE = 70;
const SNIPPET_AFTER = 110;
const SNIPPET_JOIN = 140;

const FIELD_TITLE = 0;
const FIELD_EXTRA = 1;
const FIELD_TEXT = 2;

const now = (): number => globalThis.performance?.now() ?? Date.now();
const EMPTY = new Int32Array(0);

/** Dzień chwili w czasie urządzenia: tekst założony pół godziny po północy należy do nowego dnia. */
function localDay(instant: string): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? instant.slice(0, 10) : dayKey(date);
}

function emptyHighlighter(): Highlighter {
  return { forms: new Set(), stems: new Set(), loose: new Set(), prefixes: [], phrases: [] };
}

export class SearchIndex {
  private words: string[] = [];
  private forms: string[] = [];
  private stems: string[] = [];
  /** Dodatkowe rdzenie słowa, gdy sama forma nie mówi, od czego pochodzi („ręce”: ręka czy „ręca”). */
  private alts: (readonly string[] | undefined)[] = [];
  /** W ilu tekstach występuje słowo; zero oznacza słowo, którego już nigdzie nie ma. */
  private usage: number[] = [];
  private wordIds = new Map<string, number>();
  private byForm = new Map<string, number[]>();
  private byStem = new Map<string, number[]>();
  private byAlt = new Map<string, number[]>();
  private docs: (Doc | undefined)[] = [];
  private free: number[] = [];
  private byKey = new Map<string, Doc>();
  private mask = new Uint32Array(1024);
  private generation = 0;
  private tokenTotal = 0;
  private lastLibrary: Library | null = null;
  private complete = false;
  private pass: Pass | null = null;

  /** Liczba tekstów w indeksie. */
  get size(): number {
    return this.byKey.size;
  }

  /** Liczba różnych słów w słowniku. */
  get vocabulary(): number {
    return this.words.length;
  }

  /**
   * Dogania indeks do stanu biblioteki: indeksuje nowe i zmienione teksty, usuwa nieistniejące.
   * Z `budgetMs` pracuje najwyżej tyle czasu i zwraca `false`, jeśli nie skończyło — wtedy
   * wystarczy zawołać ponownie. Bez zmian w bibliotece wraca od razu.
   */
  sync(library: Library, budgetMs = Number.POSITIVE_INFINITY): boolean {
    if (this.complete && this.lastLibrary?.works === library.works && this.lastLibrary.captures === library.captures) return true;
    const started = now();
    const overBudget = () => now() - started > budgetMs;
    // Przerwane przejście po tej samej bibliotece idzie dalej od miejsca, w którym stanęło. Zaczynane
    // za każdym razem od pierwszego tekstu zużywałoby w dużej bibliotece cały czas kroku na mijanie
    // tekstów już zindeksowanych i dokładało po jednym na krok.
    let pass = this.pass;
    if (!pass || pass.works !== library.works || pass.captures !== library.captures) {
      pass = {
        works: library.works,
        captures: library.captures,
        workList: Object.values(library.works),
        captureList: Object.values(library.captures),
        next: 0,
        generation: ++this.generation,
      };
      this.pass = pass;
    }
    const { workList, captureList, generation } = pass;

    while (pass.next < workList.length) {
      const work = workList[pass.next++] as Work;
      const key = `w:${work.id}`;
      const known = this.byKey.get(key);
      if (known?.ref === work) {
        known.seen = generation;
        continue;
      }
      // Inne nazwy z karty postaci albo miejsca: kartę da się znaleźć także po przezwisku. Liczą się, dopóki
      // tekst jest kartą: nazwy, których autor nigdzie nie widzi, nie mogą po cichu decydować o wynikach.
      const extra = [work.tags.join(" "), work.place ?? "", work.synopsis ?? "", (cardKindOf(work) ? (work.aliases ?? []) : []).join(" ")].join(" ").trim();
      const doc = this.put(key, work.id, "work", work, work.title, extra, work.text);
      doc.shelf = work.shelf;
      doc.shelfForm = fold(work.shelf);
      doc.tags = work.tags.map(fold);
      doc.place = fold(work.place ?? "");
      doc.status = work.status ?? "none";
      doc.role = work.role ?? "manuscript";
      doc.day = work.date ?? localDay(work.createdAt);
      doc.stamp = work.updatedAt;
      doc.trashed = work.trashed;
      doc.seen = generation;
      if (overBudget()) return this.unfinished();
    }
    while (pass.next < workList.length + captureList.length) {
      const capture = captureList[pass.next++ - workList.length] as Capture;
      if (capture.status === "filed" || capture.status === "discarded" || !capture.text.trim()) continue;
      const key = `c:${capture.id}`;
      const known = this.byKey.get(key);
      if (known?.ref === capture) {
        known.seen = generation;
        continue;
      }
      const doc = this.put(key, capture.id, "capture", capture, "", "", capture.text);
      doc.day = localDay(capture.at);
      doc.stamp = capture.at;
      doc.seen = generation;
      if (overBudget()) return this.unfinished();
    }
    for (const doc of [...this.byKey.values()]) if (doc.seen !== generation) this.remove(doc);
    this.pass = null;
    this.lastLibrary = library;
    this.complete = true;
    return true;
  }

  private unfinished(): boolean {
    this.complete = false;
    return false;
  }

  private intern(word: string): number {
    let id = this.wordIds.get(word);
    if (id !== undefined) return id;
    id = this.words.length;
    const form = formOf(word);
    // Słowo, któremu reguły nie zostawiły rdzenia, dostaje własną postać: pusty rdzeń łączyłby
    // ze sobą wszystkie takie słowa.
    const [stem = form, ...alts] = stemsOf(word);
    this.words.push(word);
    this.forms.push(form);
    this.stems.push(stem);
    this.alts.push(alts.length > 0 ? alts : undefined);
    for (const alt of alts) {
      const sameAlt = this.byAlt.get(alt);
      if (sameAlt) sameAlt.push(id);
      else this.byAlt.set(alt, [id]);
    }
    this.usage.push(0);
    this.wordIds.set(word, id);
    const sameForm = this.byForm.get(form);
    if (sameForm) sameForm.push(id);
    else this.byForm.set(form, [id]);
    const sameStem = this.byStem.get(stem);
    if (sameStem) sameStem.push(id);
    else this.byStem.set(stem, [id]);
    return id;
  }

  private encode(text: string, positions: boolean): { ids: Int32Array; starts: Int32Array; ends: Int32Array } {
    if (!text) return { ids: EMPTY, starts: EMPTY, ends: EMPTY };
    const ids: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    eachWord(text, (word, start, end) => {
      ids.push(this.intern(word));
      if (positions) {
        starts.push(start);
        ends.push(end);
      }
    });
    return { ids: Int32Array.from(ids), starts: Int32Array.from(starts), ends: Int32Array.from(ends) };
  }

  private count(doc: Doc, delta: 1 | -1): void {
    const unique = new Set<number>();
    for (const field of [doc.title, doc.extra, doc.text]) for (let i = 0; i < field.length; i++) unique.add(field[i] as number);
    for (const id of unique) this.usage[id] = (this.usage[id] as number) + delta;
    this.tokenTotal += delta * (doc.text.length + doc.title.length);
  }

  private put(key: string, id: string, kind: DocKind, ref: object, title: string, extra: string, text: string): Doc {
    let doc = this.byKey.get(key);
    if (doc && doc.titleSource === title && doc.extraSource === extra && doc.textSource === text) {
      doc.ref = ref;
      return doc;
    }
    if (doc) this.count(doc, -1);
    else {
      const no = this.free.pop() ?? this.docs.length;
      doc = {
        no,
        key,
        id,
        kind,
        ref,
        titleSource: "",
        extraSource: "",
        textSource: "",
        title: EMPTY,
        extra: EMPTY,
        text: EMPTY,
        starts: EMPTY,
        ends: EMPTY,
        shelf: "",
        shelfForm: "",
        tags: [],
        place: "",
        status: "none",
        role: "manuscript",
        day: "",
        stamp: "",
        trashed: false,
        seen: 0,
      };
      this.docs[no] = doc;
      this.byKey.set(key, doc);
    }
    doc.ref = ref;
    doc.titleSource = title;
    doc.extraSource = extra;
    doc.textSource = text;
    doc.title = this.encode(title, false).ids;
    doc.extra = this.encode(extra, false).ids;
    // Adres własnego odnośnika (do tekstu, do obrazu) nie jest słowem autora: „tekst” nie ma pasować do każdego odnośnika.
    const body = this.encode(blankAddresses(text), true);
    doc.text = body.ids;
    doc.starts = body.starts;
    doc.ends = body.ends;
    this.count(doc, 1);
    return doc;
  }

  private remove(doc: Doc): void {
    this.count(doc, -1);
    this.byKey.delete(doc.key);
    this.docs[doc.no] = undefined;
    this.free.push(doc.no);
  }

  /** Numery żywych słów o danej postaci albo rdzeniu. */
  private alive(ids: number[] | undefined): number[] {
    return ids ? ids.filter((id) => (this.usage[id] as number) > 0) : [];
  }

  private expand(clause: Clause, fuzzy: boolean, plan: Plan, guesses = true): Map<number, number> {
    const word = clause.words[0] as string;
    const form = formOf(word);
    const weights = new Map<number, number>();
    const marked = hasDiacritics(word);
    const offer = (id: number, weight: number) => {
      if ((weights.get(id) ?? 0) < weight) weights.set(id, weight);
    };
    const exact = this.alive(this.byForm.get(form));
    for (const id of exact) offer(id, !marked || this.words[id] === word ? WEIGHT_FORM : WEIGHT_OTHER_DIACRITICS);
    plan.highlighter.forms.add(form);
    if (clause.exact) return weights;

    // Rdzeń wpisanego słowa oraz rdzenie słów, które po zdjęciu polskich znaków wyglądają tak samo:
    // „czytajac” prowadzi przez „czytając” do wszystkich form „czytać”. Tylko tam, gdzie autor mógł
    // mieć to słowo na myśli: wpisane ze znakami („świat”) nie jest słowem o innych znakach („świąt”),
    // a formy, której lista odmiany każe mieć własne znaki („rąk”), nie zastąpi zapis bez nich
    // („rak”). Takie słowo dalej pasuje samą postacią, ale nie ciągnie za sobą całej swojej odmiany.
    const own = stemsOf(word);
    const stems = new Set<string>(own.slice(0, 1));
    const loose = new Set<string>(own.slice(1));
    for (const id of marked ? [] : exact) {
      if (needsOwnMarks(this.words[id] as string)) continue;
      stems.add(this.stems[id] as string);
      for (const alt of this.alts[id] ?? []) loose.add(alt);
    }
    for (const stem of stems) {
      plan.highlighter.stems.add(stem);
      for (const id of this.alive(this.byStem.get(stem))) offer(id, WEIGHT_STEM);
      if (guesses) for (const id of this.alive(this.byAlt.get(stem))) offer(id, WEIGHT_ALT);
    }
    // Rdzeń dodatkowy to domysł („ręce” od „ręka”), więc liczy się słabiej niż pewny, a słowu
    // wykluczonemu nie służy wcale: „-serek” nie może zabrać tekstu o sercu.
    for (const stem of guesses ? loose : []) {
      if (stems.has(stem)) continue;
      plan.highlighter.loose.add(stem);
      for (const id of this.alive(this.byStem.get(stem))) offer(id, WEIGHT_ALT);
    }
    if (clause.prefix && form.length >= 2) {
      plan.highlighter.prefixes.push(form);
      for (const [other, ids] of this.byForm) {
        if (other.length > form.length && other.startsWith(form)) for (const id of this.alive(ids)) offer(id, WEIGHT_PREFIX);
      }
    }
    // Literówki wybaczamy tylko słowu, którego w bibliotece nie ma wcale: istniejące słowo
    // („morze”) nie ma ściągać podobnych („może”).
    if (weights.size > 0) return weights;
    const budget = typoBudget(form.length);
    if (budget === 0) return weights;
    plan.fuzzyUseful = true;
    if (!fuzzy) return weights;
    let best: { id: number; rank: number } | null = null;
    const near = new Map<string, number>();
    for (const [other, ids] of this.byForm) {
      if (other === form) continue;
      let distance = editDistance(form, other, budget);
      // W trakcie pisania porównuj z początkiem dłuższego słowa: „latra” ~ „latar|nia”.
      if (distance > budget && clause.prefix && other.length > form.length) {
        distance = Math.min(editDistance(form, other.slice(0, form.length), budget), editDistance(form, other.slice(0, form.length + 1), budget));
      }
      if (distance > budget) continue;
      const live = this.alive(ids);
      if (live.length === 0) continue;
      const weight = WEIGHT_TYPO[distance] as number;
      for (const id of live) {
        offer(id, weight);
        near.set(this.stems[id] as string, Math.max(near.get(this.stems[id] as string) ?? 0, weight * 0.8));
        const rank = (this.usage[id] as number) / (distance * distance);
        if (!best || rank > best.rank) best = { id, rank };
      }
      plan.highlighter.forms.add(other);
    }
    for (const [stem, weight] of near) {
      for (const id of this.alive(this.byStem.get(stem))) {
        offer(id, weight);
        plan.highlighter.forms.add(this.forms[id] as string);
      }
    }
    // To samo na rdzeniach: literówka w słowie, które w bibliotece stoi tylko w innej odmianie
    // („falcohron” wobec „falochronem”).
    const ownStem = stemOf(word);
    const stemBudget = typoBudget(ownStem.length);
    if (stemBudget > 0) {
      for (const [other, ids] of this.byStem) {
        if (near.has(other)) continue;
        const distance = editDistance(ownStem, other, stemBudget);
        if (distance > stemBudget) continue;
        const weight = (WEIGHT_TYPO[distance] as number) * 0.9;
        for (const id of this.alive(ids)) {
          offer(id, weight);
          plan.highlighter.forms.add(this.forms[id] as string);
          const rank = (this.usage[id] as number) / (distance * distance + 1);
          if (!best || rank > best.rank) best = { id, rank };
        }
      }
    }
    // Słowo wpisane dwa razy to wciąż jedna podpowiedź.
    if (best && !plan.corrections.some((fix) => fix.from === word)) plan.corrections.push({ from: word, to: this.words[best.id] as string });
    return weights;
  }

  private matcher(clause: Clause, group: number, fuzzy: boolean, plan: Plan): Matcher {
    if (clause.exact && clause.words.length > 1) {
      const sequence = clause.words.map((word) => new Set(this.alive(this.byForm.get(formOf(word)))));
      if (group >= 0) plan.highlighter.phrases.push(clause.words.map(formOf));
      return { group, titleOnly: clause.title, weights: null, sequence };
    }
    // Słowa wykluczone nie trafiają do wyróżnień ani podpowiedzi.
    const scratch: Plan = group >= 0 ? plan : { ...plan, highlighter: emptyHighlighter(), corrections: [], fuzzyUseful: false };
    const weights = this.expand(clause, fuzzy && group >= 0, scratch, group >= 0);
    if (group >= 0) plan.fuzzyUseful = scratch.fuzzyUseful;
    return { group, titleOnly: clause.title, weights, sequence: null };
  }

  private plan(query: ParsedQuery, fuzzy: boolean): Plan {
    const plan: Plan = { matchers: [], groups: 0, highlighter: emptyHighlighter(), corrections: [], fuzzyUseful: false };
    // Miejsc jest tyle, ile bitów w masce słowa. Najpierw wykluczenia: pominięte słowo najwyżej
    // poszerza wyniki, a pominięte wykluczenie pokazałoby to, czego autor wprost nie chciał.
    for (const clause of query.excluded) {
      if (plan.matchers.length >= MAX_MATCHERS) break;
      plan.matchers.push(this.matcher(clause, -1, false, plan));
    }
    for (const group of query.groups) {
      // Grupa, która się nie mieści, nie zatrzymuje następnych.
      if (plan.matchers.length + group.length > MAX_MATCHERS) continue;
      for (const clause of group) plan.matchers.push(this.matcher(clause, plan.groups, fuzzy, plan));
      plan.groups += 1;
    }
    return plan;
  }

  /**
   * Zapytanie bez słów pomocniczych („w”, „się”, „czy”), o ile zostaje w nim coś jeszcze.
   * Służy tam, gdzie wystarcza część słów: pytanie wpisane zwykłym zdaniem ma prowadzić
   * do tekstów o tym, o co pyta, a nie do wszystkich, w których jest „się”.
   */
  private content(query: ParsedQuery): ParsedQuery | null {
    const helper = (clause: Clause) => !clause.exact && !clause.title && clause.words.length === 1 && isStopword(clause.words[0] as string);
    const groups = query.groups.filter((group) => !group.every(helper));
    return groups.length > 0 && groups.length < query.groups.length ? { ...query, groups } : null;
  }

  private arm(plan: Plan): number[] {
    if (this.mask.length < this.words.length) this.mask = new Uint32Array(Math.max(this.words.length, this.mask.length * 2));
    const touched: number[] = [];
    plan.matchers.forEach((matcher, index) => {
      const ids = matcher.weights ? matcher.weights.keys() : (matcher.sequence?.[0] ?? []);
      for (const id of ids) {
        if (this.mask[id] === 0) touched.push(id);
        this.mask[id] = (this.mask[id] as number) | (1 << index);
      }
    });
    return touched;
  }

  private disarm(touched: number[]): void {
    for (const id of touched) this.mask[id] = 0;
  }

  /**
   * Przechodzi po jednym polu tekstu. Zwraca `false`, gdy trafiło na słowo wykluczone.
   * `onHit` dostaje położenie trafienia w polu, jego długość w słowach i numer grupy.
   */
  private walk(ids: Int32Array, field: number, plan: Plan, onHit: (index: number, span: number, group: number, weight: number) => void): boolean {
    const mask = this.mask;
    const matchers = plan.matchers;
    for (let i = 0; i < ids.length; i++) {
      let bits = mask[ids[i] as number] as number;
      while (bits !== 0) {
        const bit = bits & -bits;
        bits ^= bit;
        const matcher = matchers[31 - Math.clz32(bit)] as Matcher;
        if (matcher.titleOnly && field !== FIELD_TITLE) continue;
        let weight: number;
        let span = 1;
        if (matcher.sequence) {
          const sequence = matcher.sequence;
          if (i + sequence.length > ids.length) continue;
          let whole = true;
          for (let k = 1; k < sequence.length; k++) {
            if (!(sequence[k] as Set<number>).has(ids[i + k] as number)) {
              whole = false;
              break;
            }
          }
          if (!whole) continue;
          span = sequence.length;
          weight = WEIGHT_PHRASE * span;
        } else {
          weight = matcher.weights?.get(ids[i] as number) ?? 0;
        }
        if (matcher.group < 0) return false;
        onHit(i, span, matcher.group, weight);
      }
    }
    return true;
  }

  private passes(doc: Doc, query: ParsedQuery, options: SearchOptions, shelves: Set<string> | null): boolean {
    if (doc.trashed && !options.trashed) return false;
    if (doc.kind === "capture" && options.captures === false) return false;
    if (shelves && !shelves.has(doc.shelf)) return false;
    const f = query.filters;
    if (f.shelves.length > 0 && !f.shelves.some((name) => doc.shelfForm.includes(name))) return false;
    if (f.notShelves.some((name) => doc.shelfForm.includes(name))) return false;
    if (!f.tags.every((tag) => doc.tags.some((own) => own === tag || own.startsWith(tag)))) return false;
    if (!f.exactTags.every((tag) => doc.tags.includes(tag))) return false;
    if (f.notTags.some((tag) => doc.tags.includes(tag))) return false;
    if (!f.places.every((place) => doc.place.includes(place))) return false;
    // Etap i miejsce w książce mają tylko teksty: filtr, który ich wymaga, zostawia zapiski z boku.
    if (f.statuses.length > 0 && (doc.kind !== "work" || !f.statuses.includes(doc.status))) return false;
    if (f.roles.length > 0 && (doc.kind !== "work" || !f.roles.includes(doc.role))) return false;
    if (doc.kind === "work" && (f.notStatuses.includes(doc.status) || f.notRoles.includes(doc.role))) return false;
    if (f.on !== null && !doc.day.startsWith(f.on)) return false;
    if (f.from !== null && doc.day < f.from) return false;
    if (f.to !== null && doc.day.slice(0, f.to.length) > f.to) return false;
    return true;
  }

  private scan(plan: Plan, query: ParsedQuery, options: SearchOptions, shelves: Set<string> | null): Found[] {
    const groups = plan.groups;
    const touched = this.arm(plan);
    const tf = new Float64Array(Math.max(groups, 1));
    const last = new Int32Array(Math.max(groups, 1));
    const containing = new Float64Array(Math.max(groups, 1));
    const found: { doc: Doc; tf: Float64Array; matched: number; count: number; closest: number }[] = [];
    let population = 0;
    try {
      for (const doc of this.docs) {
        if (!doc || !this.passes(doc, query, options, shelves)) continue;
        population += 1;
        tf.fill(0);
        last.fill(-1);
        let count = 0;
        let closest = Number.POSITIVE_INFINITY;
        let counted = -1;
        const titleAndExtra = (boost: number) => (_index: number, _span: number, group: number, weight: number) => {
          tf[group] = (tf[group] as number) + weight * boost;
        };
        if (!this.walk(doc.title, FIELD_TITLE, plan, titleAndExtra(BOOST_TITLE))) continue;
        if (!this.walk(doc.extra, FIELD_EXTRA, plan, titleAndExtra(BOOST_EXTRA))) continue;
        const clean = this.walk(doc.text, FIELD_TEXT, plan, (index, _span, group, weight) => {
          tf[group] = (tf[group] as number) + weight;
          if (index !== counted) {
            counted = index;
            count += 1;
          }
          last[group] = index;
          if (groups > 1) {
            let earliest = index;
            for (let g = 0; g < groups; g++) {
              const at = last[g] as number;
              if (at < 0) {
                earliest = -1;
                break;
              }
              if (at < earliest) earliest = at;
            }
            if (earliest >= 0 && index - earliest < closest) closest = index - earliest;
          }
        });
        if (!clean) continue;
        let matched = 0;
        for (let g = 0; g < groups; g++) {
          if ((tf[g] as number) > 0) {
            matched += 1;
            containing[g] = (containing[g] as number) + 1;
          }
        }
        if (groups > 0 && matched === 0) continue;
        found.push({ doc, tf: tf.slice(), matched, count, closest });
      }
    } finally {
      this.disarm(touched);
    }
    const average = this.byKey.size > 0 ? Math.max(1, this.tokenTotal / this.byKey.size) : 1;
    return found.map(({ doc, tf: own, matched, count, closest }) => {
      const norm = 1 - B + (B * (doc.text.length + doc.title.length)) / average;
      let score = 0;
      for (let g = 0; g < groups; g++) {
        const value = own[g] as number;
        if (value <= 0) continue;
        const n = containing[g] as number;
        const idf = Math.log(1 + (population - n + 0.5) / (n + 0.5));
        score += (idf * value * (K1 + 1)) / (value + K1 * norm);
      }
      if (groups > 1 && Number.isFinite(closest)) score *= 1 + 0.75 / (1 + Math.max(0, closest - (groups - 1)) * 0.5);
      return { doc, score, matched, count, tier: 0 };
    });
  }

  /** Położenia trafień w treści jednego tekstu: początek i koniec w znakach oraz grupa. */
  private hitsIn(doc: Doc, plan: Plan): { from: number; to: number; group: number }[] {
    const touched = this.arm(plan);
    const hits: { from: number; to: number; group: number }[] = [];
    try {
      this.walk(doc.text, FIELD_TEXT, plan, (index, span, group) => {
        hits.push({ from: doc.starts[index] as number, to: doc.ends[index + span - 1] as number, group });
      });
    } finally {
      this.disarm(touched);
    }
    return hits;
  }

  private snippets(doc: Doc, plan: Plan, max: number): Snippet[] {
    const text = (doc.ref as { text: string }).text;
    const hits = this.hitsIn(doc, plan);
    if (hits.length === 0) return [];
    const addresses = ownAddresses(text);
    const clusters: { first: number; last: number; score: number }[] = [];
    for (let i = 0; i < hits.length; ) {
      let j = i;
      const groups = new Set<number>();
      while (j < hits.length && (hits[j] as { from: number }).from - (hits[i] as { from: number }).from <= SNIPPET_JOIN) {
        groups.add((hits[j] as { group: number }).group);
        j++;
      }
      clusters.push({ first: i, last: j - 1, score: groups.size * 100 + Math.min(j - i, 20) });
      i = j;
    }
    const chosen = [...clusters].sort((a, b) => b.score - a.score || a.first - b.first).slice(0, max).sort((a, b) => a.first - b.first);
    return chosen.map((cluster) => {
      const firstHit = hits[cluster.first] as { from: number; to: number };
      // Wyrażenie potrafi kończyć się dalej niż słowo, które zaczyna się w jego środku, więc liczy
      // się najdalszy koniec, nie koniec ostatniego trafienia.
      let end = 0;
      for (let i = cluster.first; i <= cluster.last; i++) end = Math.max(end, (hits[i] as { to: number }).to);
      // Adres odnośnika w oknie fragmentu nie zabiera miejsca słowom: okno rośnie o to, co z niego zniknie.
      let from = Math.max(0, firstHit.from - SNIPPET_BEFORE);
      from = Math.max(0, from - hiddenIn(addresses, from, firstHit.from));
      let to = Math.min(text.length, end + SNIPPET_AFTER);
      to = Math.min(text.length, to + hiddenIn(addresses, end, to));
      // Fragment zaczyna się i kończy na granicy słowa.
      if (from > 0) {
        const space = text.slice(from, firstHit.from).search(/\s/);
        from = space < 0 ? firstHit.from : from + space + 1;
      }
      if (to < text.length) {
        const tail = text.slice(end, to);
        const space = tail.search(/\s\S*$/);
        to = space < 0 ? end : end + space;
      }
      const marks: Range[] = [];
      for (let i = cluster.first; i <= cluster.last; i++) {
        const hit = hits[i] as { from: number; to: number };
        const previous = marks[marks.length - 1];
        if (previous && hit.from - from <= previous[1]) previous[1] = Math.max(previous[1], hit.to - from);
        else marks.push([hit.from - from, hit.to - from]);
      }
      const shown = withoutAddresses(text, addresses, from, to, marks);
      return { text: shown.text.replace(/\s/g, " "), marks: shown.marks, at: firstHit.from, clippedStart: from > 0, clippedEnd: to < text.length };
    });
  }

  /** Szuka w zindeksowanych tekstach. Przed wołaniem indeks powinien być dogoniony przez `sync`. */
  search(input: string | ParsedQuery, options: SearchOptions = {}): SearchOutput {
    const query = typeof input === "string" ? parseQuery(input, options.typing ?? false) : input;
    const nothing = (empty: boolean): SearchOutput => ({ hits: [], total: 0, occurrences: 0, shelves: [], corrections: [], highlighter: emptyHighlighter(), empty });
    if (query.empty) return nothing(true);
    const shelves = options.shelves ? new Set(options.shelves) : null;
    const any = options.match === "any";
    const lean = this.content(query);
    const strict = this.plan(any && lean ? lean : query, false);
    const groups = strict.groups;
    // Zapytanie ma słowa, ale żadna grupa nie zmieściła się w planie: bez słów do sprawdzenia
    // pasowałaby cała biblioteka.
    if (groups === 0 && query.groups.length > 0) return nothing(false);
    let plan = strict;
    let records: Found[];
    let results: Found[];
    if (any && groups > 0) {
      if (strict.fuzzyUseful) plan = this.plan(lean ?? query, true);
      records = this.scan(plan, query, options, shelves);
      results = records;
      for (const found of results) {
        if (found.matched < groups) found.tier = 2;
        found.score *= (found.matched / groups) ** 1.5;
      }
    } else {
      records = this.scan(strict, query, options, shelves);
      results = records.filter((found) => found.matched === groups);
    }
    if (!any && groups > 0 && results.length < FEW && strict.fuzzyUseful) {
      const loose = this.plan(query, true);
      const again = this.scan(loose, query, options, shelves);
      const known = new Set(results.map((found) => found.doc.no));
      const extra = again.filter((found) => found.matched === groups && !known.has(found.doc.no));
      if (extra.length > 0) {
        for (const found of extra) found.tier = 1;
        results = [...results, ...extra];
        plan = loose;
      }
      records = again;
      // Bez żadnego pełnego dopasowania dalej liczą się wyniki tego luźniejszego przejścia.
      if (results.length === 0) plan = loose;
    }
    if (!any && results.length === 0 && groups > 1) {
      // Nic nie ma wszystkich słów: pokaż teksty z częścią, licząc tylko słowa, które coś znaczą.
      let wanted = groups;
      if (lean) {
        plan = this.plan(lean, strict.fuzzyUseful);
        records = this.scan(plan, lean, options, shelves);
        wanted = plan.groups;
      }
      results = records.filter((found) => found.matched > 0);
      for (const found of results) {
        found.tier = 2;
        found.score *= (found.matched / wanted) ** 2;
      }
    }
    const sort = groups === 0 && (options.sort ?? "relevance") === "relevance" ? "newest" : (options.sort ?? "relevance");
    const byDay = (a: Found, b: Found) => (a.doc.day === b.doc.day ? b.doc.stamp.localeCompare(a.doc.stamp) : b.doc.day.localeCompare(a.doc.day));
    results.sort((a, b) => {
      if (any) return b.score - a.score || byDay(a, b);
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (sort === "newest") return byDay(a, b);
      if (sort === "oldest") return byDay(b, a);
      return b.score - a.score || byDay(a, b);
    });

    const perShelf = new Map<string, number>();
    let occurrences = 0;
    for (const found of results) {
      occurrences += found.count;
      if (found.doc.kind === "work") perShelf.set(found.doc.shelf, (perShelf.get(found.doc.shelf) ?? 0) + 1);
    }
    const hits = results.slice(0, options.limit ?? 30).map((found): SearchHit => {
      const doc = found.doc;
      return {
        id: doc.id,
        kind: doc.kind,
        score: found.score,
        tier: found.tier,
        count: found.count,
        titleMarks: doc.titleSource ? matchRanges(doc.titleSource, plan.highlighter) : [],
        snippets: options.snippets === 0 ? [] : this.snippets(doc, plan, options.snippets ?? 3),
      };
    });
    return {
      hits,
      total: results.length,
      occurrences,
      shelves: [...perShelf.entries()].map(([shelf, count]) => ({ shelf, count })).sort((a, b) => b.count - a.count || a.shelf.localeCompare(b.shelf, "pl")),
      // Podpowiedź bez wyników obiecywałaby „podobne słowa”, których nie ma na liście.
      corrections: plan === strict || results.length === 0 ? [] : plan.corrections,
      highlighter: plan.highlighter,
      empty: false,
    };
  }

  /** Plan, według którego wyróżnia się trafienia: z wybaczaniem literówek, gdy któregoś słowa w bibliotece nie ma. */
  private marking(query: ParsedQuery): Plan {
    const strict = this.plan(query, false);
    return strict.fuzzyUseful ? this.plan(query, true) : strict;
  }

  /** Ile grup zapytania ma trafienie w tym tekście (w tytule, opisie albo treści) i czy któreś zaczyna się w treści w miejscu `at`. */
  private standing(doc: Doc, plan: Plan, at: number | undefined): { matched: number; here: boolean } {
    const seen = new Set<number>();
    let here = false;
    const note = (_index: number, _span: number, group: number) => void seen.add(group);
    const touched = this.arm(plan);
    try {
      this.walk(doc.title, FIELD_TITLE, plan, note);
      this.walk(doc.extra, FIELD_EXTRA, plan, note);
      this.walk(doc.text, FIELD_TEXT, plan, (index, _span, group) => {
        seen.add(group);
        if (doc.starts[index] === at) here = true;
      });
    } finally {
      this.disarm(touched);
    }
    return { matched: seen.size, here };
  }

  /**
   * Opis trafień dla zapytania: do wyróżnienia ich w tekście otwartym w edytorze. Z `typing`
   * ostatnie słowo jest początkiem słowa, tak jak na liście wyników, gdy autor jeszcze pisał.
   */
  highlighter(input: string, typing = false): Highlighter {
    return this.marking(parseQuery(input, typing)).highlighter;
  }

  /**
   * Opis trafień dla tekstu otwartego z listy wyników: te same słowa, które wyróżniła lista.
   * Lista czyta ostatnie słowo jako początek słowa, dopóki autor pisze albo gdy całe słowo nic nie
   * daje, a tekst otwiera się już bez tej wiedzy. Widać ją po nim samym: jeśli dopiero z początkiem
   * słowa ma więcej słów zapytania („lat” w tekście, w którym jest tylko „latarnia”) albo trafienie
   * w miejscu `at`, które autor wybrał na liście, to tak się na niej znalazł. A jeśli ma tylko część
   * słów, lista pominęła przy nim słowa pomocnicze.
   */
  highlighterIn(input: string, id: string, at?: number): Highlighter {
    const doc = this.byKey.get(`w:${id}`);
    const read = (typing: boolean) => {
      const query = parseQuery(input, typing);
      const plan = this.marking(query);
      return { query, plan, ...(doc ? this.standing(doc, plan, at) : { matched: 0, here: false }) };
    };
    const whole = read(false);
    if (!doc) return whole.plan.highlighter;
    const typed = read(true);
    const best = typed.matched > whole.matched || (typed.matched === whole.matched && typed.here && !whole.here) ? typed : whole;
    const lean = best.matched < best.plan.groups ? this.content(best.query) : null;
    return lean ? this.marking(lean).highlighter : best.plan.highlighter;
  }
}

/** Miejsca w dowolnym tekście, które pasują do zapytania, po kolei i bez nakładania się. */
export function matchRanges(text: string, highlighter: Highlighter): Range[] {
  const { forms, stems, loose, prefixes, phrases } = highlighter;
  if (forms.size === 0 && stems.size === 0 && prefixes.length === 0 && phrases.length === 0) return [];
  const byStem = (word: string): boolean => {
    if (stems.size === 0 && loose.size === 0) return false;
    const own = stemsOf(word);
    return own.some((stem) => stems.has(stem)) || loose.has(own[0] ?? "");
  };
  const ranges: Range[] = [];
  const tokenForms: string[] = [];
  const tokenStarts: number[] = [];
  const tokenEnds: number[] = [];
  const single: boolean[] = [];
  // Te same słowa, które zna indeks: bez adresów własnych odnośników.
  eachWord(blankAddresses(text), (word, start, end) => {
    const form = formOf(word);
    tokenForms.push(form);
    tokenStarts.push(start);
    tokenEnds.push(end);
    single.push(forms.has(form) || prefixes.some((prefix) => form.startsWith(prefix)) || byStem(word));
  });
  for (let i = 0; i < tokenForms.length; i++) {
    let span = single[i] ? 1 : 0;
    for (const phrase of phrases) {
      if (phrase.length <= span || i + phrase.length > tokenForms.length) continue;
      if (phrase.every((form, k) => tokenForms[i + k] === form)) span = phrase.length;
    }
    if (span === 0) continue;
    const from = tokenStarts[i] as number;
    const to = tokenEnds[i + span - 1] as number;
    const previous = ranges[ranges.length - 1];
    if (previous && from < previous[1]) previous[1] = Math.max(previous[1], to);
    else ranges.push([from, to]);
  }
  return ranges;
}

import { useSyncExternalStore } from "react";
import {
  type Library,
  MAX_TEXT,
  type ReplaceEdit,
  type ReplaceForm,
  type ReplacePreview,
  type ReplaceQuery,
  type ReplaceRule,
  type ReplaceScan,
  type Work,
  type WorkRole,
  adaptCase,
  applyEdits,
  entryOf,
  manuscript,
  newId,
  parseReplaceQuery,
  previewReplace,
  proposeForm,
  sameCasing,
  scanReplace,
} from "@skryba/core";
import { sync } from "../sync.ts";
import { saveOpenWork } from "./actions.ts";
import { hold } from "./busy.ts";
import { plural, pluralForm } from "./history.ts";
import { formatNumber } from "./meta.ts";

/**
 * „Znajdź i zamień w książce”: to, co narzędzie robi z biblioteką. Szukanie i liczenie miejsc jest
 * w `packages/core/src/replace.ts`; tutaj są teksty książki, wybór autora, zapis i cofnięcie.
 *
 * Zamiana to zwykłe zmiany z kolejki urządzenia, więc działa bez sieci: jedna nowa wersja na każdy
 * zmieniony tekst (`work.revised` z opisem) i `work.updated` dla tytułu albo streszczenia.
 */

/** Najdłuższy tytuł i najdłuższe streszczenie, jakie przyjmuje `validate` (`MAX_TITLE`, `MAX_NOTE` w `state.ts`). */
export const TITLE_LIMIT = 300;
export const SYNOPSIS_LIMIT = 4000;

/** Poza rozdziałami rękopisu: notatki książki i teksty odłożone. */
export interface ReplaceScope {
  notes: boolean;
  cut: boolean;
}

export type SourceKind = "text" | "title" | "synopsis";

/** Jedno przeszukiwane miejsce książki, takie, jakie było w chwili szukania. */
export interface BookSource {
  id: string;
  kind: SourceKind;
  workId: string;
  role: WorkRole;
  /** Numer rozdziału w rękopisie; notatki i teksty odłożone go nie mają. */
  number: number | null;
  /** Tytuł tekstu w chwili szukania. */
  title: string;
  /** To, co jest przeszukiwane: treść, tytuł albo streszczenie. */
  text: string;
  /** Tekst ma dwie wersje do rozstrzygnięcia: zamiana obejmie tylko tę, którą widać w edytorze. */
  conflicted: boolean;
}

const LIMIT: Record<SourceKind, number> = { text: MAX_TEXT, title: TITLE_LIMIT, synopsis: SYNOPSIS_LIMIT };
const field = (work: Work, kind: SourceKind): string => (kind === "text" ? work.text : kind === "title" ? work.title : (work.synopsis ?? ""));

/** Teksty książki do przeszukania: rozdziały w kolejności rękopisu, potem notatki i odłożone, jeśli autor je włączył. */
export function bookSources(library: Library, shelf: string, scope: ReplaceScope): BookSource[] {
  const book = manuscript(library, shelf);
  const works: { work: Work; role: WorkRole; number: number | null }[] = [
    ...book.chapters.map((work, index) => ({ work, role: "manuscript" as const, number: index + 1 })),
    ...(scope.notes ? book.notes.map((work) => ({ work, role: "note" as const, number: null })) : []),
    ...(scope.cut ? book.cut.map((work) => ({ work, role: "cut" as const, number: null })) : []),
  ];
  const sources: BookSource[] = [];
  for (const kind of ["text", "title", "synopsis"] as const) {
    for (const { work, role, number } of works) {
      const text = field(work, kind);
      if (text) sources.push({ id: `${kind}:${work.id}`, kind, workId: work.id, role, number, title: work.title, text, conflicted: work.conflict !== undefined });
    }
  }
  return sources;
}

/** Wynik szukania: zapytanie, teksty z tamtej chwili i znalezione miejsca. Nie zmienia się, gdy zmienia się biblioteka. */
export interface BookSearch {
  shelf: string;
  /** Zapytanie tak, jak wpisał je autor, bez odstępów na brzegach. */
  typed: string;
  query: ReplaceQuery;
  caseSensitive: boolean;
  scope: ReplaceScope;
  sources: BookSource[];
  scan: ReplaceScan;
  /** Ile miejsc każdej formy jest w treści tekstów, a ile w tytułach i streszczeniach. */
  spread: Map<string, { texts: number; meta: number }>;
  /** Nagłówki części, w których pada szukane słowo: narzędzie ich nie zmienia, tylko o nich mówi. */
  parts: string[];
}

/**
 * Szuka w książce. Otwarty edytor najpierw oddaje to, co trzyma, a teksty są zapamiętywane takie, jakie
 * są w tej chwili: lista miejsc ma stać, gdy autor ją czyta, a to, co zmieni się tymczasem, wyłapie sama zamiana.
 */
export function searchBook(shelf: string, raw: string, options: { caseSensitive: boolean; scope: ReplaceScope }): BookSearch {
  saveOpenWork();
  const library = sync().getState().library;
  const query = parseReplaceQuery(raw);
  const typed = query.kind === "word" ? query.word : query.kind === "phrase" ? query.phrase : "";
  const sources = bookSources(library, shelf, options.scope);
  const scan = scanReplace(
    sources.map((source) => ({ id: source.id, text: source.text, plain: source.kind !== "text" })),
    query,
    { caseSensitive: options.caseSensitive },
  );
  const kinds = new Map(sources.map((source) => [source.id, source.kind]));
  const spread = new Map<string, { texts: number; meta: number }>();
  for (const [id, places] of scan.places) {
    const inText = kinds.get(id) === "text";
    for (const place of places) {
      const counts = spread.get(place.key) ?? { texts: 0, meta: 0 };
      if (inText) counts.texts++;
      else counts.meta++;
      spread.set(place.key, counts);
    }
  }
  const headings = manuscript(library, shelf).items.flatMap((item) => (item.type === "part" && item.title ? [item.title] : []));
  const inHeadings = scanReplace(
    headings.map((text, index) => ({ id: String(index), text, plain: true })),
    query,
    { caseSensitive: options.caseSensitive },
  );
  const parts = headings.filter((_, index) => inHeadings.places.has(String(index)));
  return { shelf, typed, query, caseSensitive: options.caseSensitive, scope: options.scope, sources, scan, spread, parts };
}

// ——— Formy i ich zamienniki ———

/** To, co autor sam ustawił w wierszu formy; czego nie ruszył, liczy się z propozycji. */
export interface RowChoice {
  on?: boolean;
  value?: string;
}

export interface FormRow {
  form: ReplaceForm;
  /** Wiersz samego zapytania: jego zamiennikiem jest pole „Zamień na”. */
  linked: boolean;
  /** To, co stoi w polu zamiennika. */
  value: string;
  /** Zamiennik podsunęło narzędzie, autor go nie wpisał. */
  proposed: boolean;
  /** Forma będzie zamieniana. Bez zamiennika nie da się jej włączyć. */
  on: boolean;
  usable: boolean;
  /** Zapis, przy którym wpisano zamiennik: od niego zależy wielkość liter w każdym miejscu. */
  reference: string;
}

/**
 * Wiersze form z zamiennikami. Wiersz samego zapytania bierze zamiennik z pola „Zamień na”. Pozostałe
 * dostają propozycję tam, gdzie da się ją policzyć bez zgadywania, i są włączone tylko wtedy, gdy forma
 * na pewno należy do szukanego słowa; forma niepewna i forma bez zamiennika czekają na autora.
 */
export function formRows(search: BookSearch, replacement: string, choices: ReadonlyMap<string, RowChoice>): FormRow[] {
  const to = replacement.trim();
  const { typed, caseSensitive } = search;
  return search.scan.forms.map((form): FormRow => {
    const choice = choices.get(form.key);
    const linked = form.match === "exact" && (search.query.kind === "phrase" || !caseSensitive || form.shown === typed);
    let proposal: string | null = null;
    if (!linked && to && search.query.kind === "word") {
      // Inny zapis tego samego słowa (osobny wiersz ma tylko przy rozróżnianiu wielkości liter) albo inna forma.
      const raw = form.match === "exact" ? to : proposeForm(typed, to, form.shown);
      proposal = raw === null ? null : caseSensitive ? adaptCase(form.shown, typed, raw) : raw;
    }
    const own = linked ? undefined : choice?.value;
    const value = linked ? replacement : (own ?? proposal ?? "");
    const usable = value.trim() !== "";
    // Przy rozróżnianiu wielkości liter autor szuka jednego zapisu: inne zapisy czekają wyłączone.
    const likely = form.match !== "maybe" && (!caseSensitive || sameCasing(form.shown, typed));
    return {
      form,
      linked,
      value,
      proposed: !linked && own === undefined && proposal !== null,
      on: usable && (choice?.on ?? likely),
      usable,
      reference: own === undefined ? typed : form.shown,
    };
  });
}

export const rulesOf = (rows: readonly FormRow[]): Map<string, ReplaceRule> => new Map(rows.filter((row) => row.on).map((row) => [row.form.key, { replacement: row.value.trim(), reference: row.reference }]));

/** Jak nazwać zamianę w opisie wersji i w komunikatach: zapytanie i jego zamiennik, a gdy ten wiersz jest wyłączony — pierwsza zamieniana forma. */
export interface ReplaceLabel {
  from: string;
  to: string;
}

export function labelOf(search: BookSearch, rows: readonly FormRow[]): ReplaceLabel {
  const row = rows.find((candidate) => candidate.on && candidate.linked) ?? rows.find((candidate) => candidate.on);
  return row ? { from: row.linked ? search.typed : row.form.shown, to: row.value.trim() } : { from: search.typed, to: "" };
}

// ——— Podgląd ———

export interface PlaceView extends ReplacePreview {
  /** Klucz miejsca w całej książce. */
  id: string;
}

export interface SourcePreview {
  source: BookSource;
  /** Miejsca, w których coś się zmieni, w kolejności tekstu. */
  places: PlaceView[];
}

export interface BookPreview {
  /** Treść rozdziałów, notatek i tekstów odłożonych. */
  texts: SourcePreview[];
  /** Tytuły i streszczenia: zmieniane tylko na życzenie. */
  meta: SourcePreview[];
  /** Miejsca, które już mają postać zamiennika: zamiana niczego by w nich nie zmieniła. */
  same: number;
}

/** Wszystkie miejsca, które zmieni zamiana z podanymi zamiennikami, w kolejności książki. */
export function previewBook(search: BookSearch, rules: ReadonlyMap<string, ReplaceRule>): BookPreview {
  const preview: BookPreview = { texts: [], meta: [], same: 0 };
  for (const source of search.sources) {
    const found = search.scan.places.get(source.id);
    if (!found) continue;
    const places: PlaceView[] = [];
    for (const place of previewReplace(source.text, found, rules, { caseSensitive: search.caseSensitive })) {
      if (place.same) preview.same++;
      else places.push({ ...place, id: `${source.id}@${place.from}` });
    }
    if (places.length > 0) (source.kind === "text" ? preview.texts : preview.meta).push({ source, places });
  }
  return preview;
}

// ——— Zamiana ———

/** Dlaczego tekstu nie wolno ruszyć: zmienił się, wyszedł z książki albo po zamianie byłby za długi. */
export type Trouble = "changed" | "gone" | "too-long";

export interface JobItem {
  source: BookSource;
  edits: ReplaceEdit[];
}

export interface ReplaceJob {
  shelf: string;
  label: ReplaceLabel;
  items: JobItem[];
}

/** Zamiana do wykonania: zaznaczone miejsca każdego tekstu. */
export function jobOf(search: BookSearch, preview: BookPreview, picked: ReadonlySet<string>, label: ReplaceLabel): ReplaceJob {
  const items: JobItem[] = [];
  for (const { source, places } of [...preview.texts, ...preview.meta]) {
    const edits = places.filter((place) => picked.has(place.id)).map((place) => ({ from: place.from, to: place.to, text: place.text }));
    if (edits.length > 0) items.push({ source, edits });
  }
  return { shelf: search.shelf, label, items };
}

/** Długość tekstu po zamianie podanych miejsc. */
export const lengthAfter = (source: BookSource, edits: readonly ReplaceEdit[]): number => edits.reduce((length, edit) => length + edit.text.length - (edit.to - edit.from), source.text.length);

/**
 * Czy tekstu nie wolno ruszyć: zmienił się od chwili szukania (miejsca wskazują już co innego), wyszedł
 * z książki albo po zamianie nie zmieściłby się w bibliotece. Podgląd pyta o to na bieżąco, a zamiana
 * jeszcze raz tuż przed zapisem.
 */
export function troubleOf(library: Library, shelf: string, source: BookSource, edits: readonly ReplaceEdit[]): Trouble | null {
  const work = entryOf(library.works, source.workId);
  if (!work || work.trashed || work.shelf !== shelf) return "gone";
  if (field(work, source.kind) !== source.text) return "changed";
  return lengthAfter(source, edits) > LIMIT[source.kind] ? "too-long" : null;
}

export interface Change {
  source: BookSource;
  before: string;
  after: string;
  places: number;
}

export interface Skipped {
  source: BookSource;
  why: Trouble | "refused";
  /** Powód odmowy biblioteki, gdy to ona nie przyjęła zmiany. */
  reason?: string;
}

/** Co zostało po cofnięciu: co wróciło do poprzedniej treści i czego nie wolno było ruszyć, bo ma już nowsze słowa. */
export interface UndoResult {
  restored: Change[];
  left: Change[];
}

/** Wykonana zamiana: co zmieniła, czego nie ruszyła i jak ją cofnąć. Żyje tylko w pamięci tej karty. */
export interface ReplaceRecord {
  id: string;
  shelf: string;
  label: ReplaceLabel;
  at: number;
  changes: Change[];
  skipped: Skipped[];
  state: "applied" | "undoing" | "undone";
  undone: UndoResult | null;
}

const placesOf = (count: number) => `${formatNumber(count)} ${pluralForm(count, "miejsce", "miejsca", "miejsc")}`;
const inTexts = (count: number) => `${formatNumber(count)} ${pluralForm(count, "tekście", "tekstach", "tekstach")}`;
const pair = (label: ReplaceLabel) => `„${label.from}” → „${label.to}”`;

/** Zmienione miejsca i teksty z podziałem na treść, tytuły i streszczenia. */
export function tally(changes: readonly Change[]): { places: number; texts: number; titles: number; synopses: number } {
  const count = { places: 0, texts: 0, titles: 0, synopses: 0 };
  for (const change of changes) {
    if (change.source.kind === "text") {
      count.texts++;
      count.places += change.places;
    } else if (change.source.kind === "title") count.titles++;
    else count.synopses++;
  }
  return count;
}

/** Jedno zdanie o wykonanej zamianie: „Zamieniono 12 miejsc w 3 tekstach oraz 1 tytuł.” */
export function changesLine(changes: readonly Change[]): string {
  const count = tally(changes);
  const meta = [count.titles > 0 ? plural(count.titles, "tytuł", "tytuły", "tytułów") : "", count.synopses > 0 ? plural(count.synopses, "streszczenie", "streszczenia", "streszczeń") : ""].filter(Boolean).join(" i ");
  if (count.texts === 0) return meta ? `Zamieniono ${meta}.` : "Zamiana niczego nie zmieniła.";
  return `Zamieniono ${placesOf(count.places)} w ${inTexts(count.texts)}${meta ? ` oraz ${meta}` : ""}.`;
}

/** Oddaje głos przeglądarce, żeby pokazała postęp. Kanał, nie zegar: zegary karty w tle chodzą rzadko. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** Tyle zmian może czekać na wysłanie, zanim zamiana da serwerowi chwilę na ich odebranie. */
const QUEUE_ROOM = 40;
const DRAIN_WAIT_MS = 8000;

/**
 * Przerwa między zapisami. Każda zmiana odtwarza całą kolejkę urządzenia, więc przy połączeniu zamiana
 * czeka chwilę, aż serwer odbierze to, co już wyszło. Bez połączenia nie czeka na nic: zamiana ma się
 * skończyć cała, a jej zmiany wyjdą, gdy sieć wróci.
 */
async function pace(turn: number): Promise<void> {
  if (turn % 8 === 7) await breathe();
  const state = () => sync().getState();
  if (state().link !== "online" || state().pendingCount < QUEUE_ROOM) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(finish, DRAIN_WAIT_MS);
    const stop = sync().subscribe(() => {
      if (state().link !== "online" || state().pendingCount < QUEUE_ROOM / 2) finish();
    });
  });
}

/**
 * Zapisuje nową treść jednego miejsca książki. Treść tekstu staje się osobną wersją z opisem: `keepLast`
 * przed zapisem nie pozwala jej zastąpić autozapisu, który jeszcze czeka w kolejce (wersja sprzed zamiany
 * ma zostać w historii), a po zapisie nie pozwala następnemu autozapisowi zastąpić jej samej.
 */
function write(source: BookSource, work: Work, text: string, note: string): string | null {
  if (source.kind !== "text") return sync().dispatch("work.updated", source.kind === "title" ? { workId: work.id, title: text } : { workId: work.id, synopsis: text });
  sync().keepLast();
  const reason = sync().dispatch("work.revised", { workId: work.id, revisionId: newId(), baseRevisionId: work.headRevisionId, text, origin: "editor", note });
  sync().keepLast();
  return reason;
}

/**
 * Książka ma jeden komunikat zamiany: następna zamiana i cofnięcie zastępują poprzedni, zamiast stawać pod nim
 * w kolejce, bo komunikat, który ma zostać na ekranie, wraca, gdy nowszy zniknie.
 */
const noticeKey = (record: ReplaceRecord) => `replace:${record.shelf}`;

/**
 * To, na czym autor skończył w oknie zamiany jednej książki: pola, wynik szukania, zamienniki form i zaznaczenie
 * miejsc. Okno zamyka też Esc i kliknięcie obok niego, a wyjście do rozdziału po kontekst zdania jest zwykłą
 * rzeczą, więc otwarte ponownie wraca w to samo miejsce. Żyje w pamięci karty, jedno na książkę.
 * Teksty w `search` są z chwili szukania: co zmieniło się potem, wyłapuje `troubleOf`, tak jak w oknie otwartym długo.
 */
export interface ReplaceDraft {
  find: string;
  replacement: string;
  caseSensitive: boolean;
  scope: ReplaceScope;
  choices: ReadonlyMap<string, RowChoice>;
  search: BookSearch | null;
  preview: BookPreview | null;
  /** Zaznaczone miejsca. */
  picked: ReadonlySet<string>;
  /** Miejsca, które autor miał już przed sobą w podglądzie tego szukania: ich zaznaczenie jest jego decyzją. */
  seen: ReadonlySet<string>;
  /** Autor był przy liście miejsc, nie przy formach. */
  places: boolean;
}

const drafts = new Map<string, ReplaceDraft>();

export const replaceDraft = (shelf: string): ReplaceDraft | null => drafts.get(shelf) ?? null;

export function keepReplaceDraft(shelf: string, draft: ReplaceDraft): void {
  drafts.set(shelf, draft);
}

const records = new Map<string, ReplaceRecord>();
const listeners = new Set<() => void>();
let running = false;
let version = 0;

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Ostatnia zamiana w tej książce zrobiona w tej karcie, żeby dało się ją cofnąć także po zamknięciu okna. */
export function lastReplace(shelf: string): ReplaceRecord | null {
  return records.get(shelf) ?? null;
}

/** Ostatnia zamiana w książce jako stan widoku: odświeża się, gdy zamiana się kończy albo zostaje cofnięta. */
export function useLastReplace(shelf: string): ReplaceRecord | null {
  useSyncExternalStore(subscribe, () => version);
  return lastReplace(shelf);
}

/** Zapomina zamiany tej karty i to, na czym autor skończył w oknie (testy zaczynają od czystego stanu). */
export function forgetReplaces(): void {
  records.clear();
  drafts.clear();
  running = false;
  changed();
}

/**
 * Wykonuje zamianę: jedna nowa wersja na każdy zmieniony tekst, przez zwykłą kolejkę zmian. Tekst, który
 * zmienił się od chwili szukania, wyszedł z książki albo po zamianie byłby za długi, zostaje nietknięty
 * i trafia do `skipped`. Na koniec komunikat z „Cofnij”.
 */
export async function runReplace(job: ReplaceJob, progress?: (done: number, total: number) => void): Promise<ReplaceRecord | null> {
  if (running) return null;
  running = true;
  const release = hold();
  const record: ReplaceRecord = { id: newId(), shelf: job.shelf, label: job.label, at: Date.now(), changes: [], skipped: [], state: "applied", undone: null };
  try {
    for (const [turn, item] of job.items.entries()) {
      progress?.(turn, job.items.length);
      await pace(turn);
      const library = sync().getState().library;
      const { source, edits } = item;
      const trouble = troubleOf(library, job.shelf, source, edits);
      if (trouble) {
        record.skipped.push({ source, why: trouble });
        continue;
      }
      const after = applyEdits(source.text, edits);
      if (after === source.text) continue;
      const reason = write(source, library.works[source.workId] as Work, after, `Zamiana w książce: ${pair(job.label)} · ${placesOf(edits.length)}`);
      if (reason) record.skipped.push({ source, why: "refused", reason });
      else record.changes.push({ source, before: source.text, after, places: edits.length });
    }
    progress?.(job.items.length, job.items.length);
  } finally {
    running = false;
    release();
  }
  // Zamiana, która niczego nie zmieniła, nie zastępuje poprzedniej: tamtą dalej można cofnąć z okna.
  if (record.changes.length > 0) {
    records.set(job.shelf, record);
    changed();
    const skipped = record.skipped.length > 0 ? " Nie wszystko dało się zamienić: okno zamiany mówi, co zostało." : "";
    sync().notify({ text: `${changesLine(record.changes)}${skipped}`, action: { label: "Cofnij", run: () => void undoReplace(record) }, sticky: true, key: noticeKey(record) });
  }
  return record;
}

/**
 * Cofa zamianę: każdy zmieniony tekst dostaje z powrotem poprzednią treść jako nową wersję, więc z historii
 * nic nie znika. Tekst, który od zamiany zmienił się jeszcze raz (tutaj albo na innym urządzeniu), zostaje,
 * jak jest: cofnięcie zabrałoby słowa napisane później. Drugie naciśnięcie niczego nie robi.
 */
export async function undoReplace(record: ReplaceRecord): Promise<UndoResult | null> {
  if (record.state === "undone") {
    sync().notify("Ta zamiana jest już cofnięta.");
    return record.undone;
  }
  if (record.state === "undoing" || running) return null;
  running = true;
  record.state = "undoing";
  changed();
  const release = hold();
  const result: UndoResult = { restored: [], left: [] };
  try {
    // Otwarty edytor oddaje to, co trzyma: słowa dopisane po zamianie mają być widać jako zmiana tekstu.
    saveOpenWork();
    for (const [turn, change] of record.changes.entries()) {
      await pace(turn);
      const work = entryOf(sync().getState().library.works, change.source.workId);
      const now = work ? field(work, change.source.kind) : null;
      if (work && now === change.before) continue;
      if (!work || now !== change.after) {
        result.left.push(change);
        continue;
      }
      const reason = write(change.source, work, change.before, `Cofnięto zamianę w książce: ${pair(record.label)}`);
      if (reason) result.left.push(change);
      else result.restored.push(change);
    }
  } finally {
    running = false;
    release();
  }
  record.state = "undone";
  record.undone = result;
  changed();
  // Ten sam klucz co komunikat zamiany: cofnięcie z okna zdejmuje go z ekranu, inaczej wróciłby z „Cofnij”, które już nic nie robi.
  const line = undoLine(result);
  sync().notify(typeof line === "string" ? { text: line, key: noticeKey(record) } : { ...line, key: noticeKey(record) });
  return result;
}

/**
 * Zdejmuje z ekranu komunikat zamiany z „Cofnij”, o ile to on jest teraz widoczny; komunikatu o cofnięciu nie rusza.
 * Okno zamiany woła to, gdy samo pokazuje tę zamianę z „Cofnij zamianę” nad formularzem: komunikat u dołu
 * zasłaniałby na telefonie przycisk „Szukaj”.
 */
export function dismissReplaceNotice(record: ReplaceRecord): void {
  if (record.state !== "undone" && sync().getState().notice?.key === noticeKey(record)) sync().clearNotice();
}

const named = (source: BookSource) => `„${source.title || "Bez tytułu"}”`;

/** Jak nazwać miejsce książki w zdaniu: tekst po tytule, a tytuł i streszczenie z dopowiedzeniem, czyje. */
export function sourceName(source: BookSource): string {
  return source.kind === "text" ? named(source) : `${source.kind === "title" ? "tytuł" : "streszczenie"} tekstu ${named(source)}`;
}

/** Jedno albo dwa zdania o cofnięciu: gdzie wróciła poprzednia treść i co zostało po zamianie. */
export function undoLine(result: UndoResult): string | { text: string; sticky: true } {
  const count = tally(result.restored);
  const where = [
    count.texts > 0 ? inTexts(count.texts) : "",
    count.titles > 0 ? `${count.titles} ${pluralForm(count.titles, "tytule", "tytułach", "tytułach")}` : "",
    count.synopses > 0 ? `${count.synopses} ${pluralForm(count.synopses, "streszczeniu", "streszczeniach", "streszczeniach")}` : "",
  ].filter(Boolean);
  const last = where.pop();
  const back = last ? `Cofnięto zamianę w ${where.length > 0 ? `${where.join(", ")} i ${last}` : last}.` : "";
  if (result.left.length === 0) return back || "Nie było czego cofać: żaden tekst nie ma już treści z tej zamiany.";
  const names = result.left.slice(0, 5).map((change) => sourceName(change.source));
  const more = result.left.length > names.length ? ` i ${result.left.length - names.length} więcej` : "";
  const history = result.left.some((change) => change.source.kind === "text") ? " Treść sprzed zamiany jest w historii zmian tekstu." : "";
  const left = `${result.left.length === 1 ? "Bez zmian zostaje" : "Bez zmian zostają"} ${names.join(", ")}${more}: od zamiany treść zmieniła się tam jeszcze raz, a cofnięcie zabrałoby nowsze słowa.${history}`;
  return { text: [back, left].filter(Boolean).join(" "), sticky: true };
}

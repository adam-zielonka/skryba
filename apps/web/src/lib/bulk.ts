import { useEffect, useSyncExternalStore } from "react";
import { type BulkTool, type Library, type Work, entryOf, manuscript, shelfView, unfitForClaude } from "@skryba/core";
import { BackendError } from "../backend/types.ts";
import { type Sync, sync } from "../sync.ts";
import { saveOpenWork } from "./actions.ts";
import { assistantName } from "./assistant.ts";
import { hold } from "./busy.ts";
import { plural } from "./history.ts";
import { printOf, results } from "./results.ts";
import { go } from "./router.ts";

/**
 * Korekta albo ocena spójności wielu rozdziałów książki naraz. Serię prowadzi urządzenie: rozdział po
 * rozdziale, każdy osobnym zapytaniem przez to samo wejście co narzędzie przy jednym tekście, więc każde
 * zostawia swój ślad zużycia (`ai.used`), a serwer o serii nic nie wie. Seria żyje poza drzewem widoków:
 * autor może zamknąć okno i pisać dalej, a wyniki trafiają do pamięci urządzenia (`lib/results.ts`), nigdy
 * do dziennika zdarzeń. Przeładowanie strony kończy serię; wyniki, które już przyszły, zostają.
 */

export type RunItemState = "waiting" | "running" | "done" | "failed" | "skipped";

export interface RunItem {
  workId: string;
  /** Numer rozdziału w rękopisie w chwili startu. */
  number: number;
  title: string;
  state: RunItemState;
  /** Dlaczego się nie udało albo dlaczego rozdział pominięto. */
  reason?: string;
  /** Ile poprawek albo uwag przyszło. */
  count?: number;
  /** Ile razy połączenie urwało się przy tym rozdziale. */
  cut: number;
}

export type PauseKind = "offline" | "auth" | "limit" | "unavailable";

export interface BulkRun {
  shelf: string;
  tool: BulkTool;
  items: RunItem[];
  /** `stopping`: autor zatrzymał serię, a Claude kończy rozdział, który właśnie czyta. */
  status: "running" | "stopping" | "paused" | "ended";
  /** Dlaczego seria czeka. */
  pause: { kind: PauseKind; text: string } | null;
  /** Autor zatrzymał serię przed końcem. */
  stopped: boolean;
  /** Ile Claude kosztował w tej bibliotece do chwili startu: różnica mówi, ile kosztowała seria. */
  spentBefore: number;
}

interface BulkState {
  run: BulkRun | null;
  /** Książka, której okno sprawdzania jest otwarte. */
  dialog: string | null;
}

const EMPTY: BulkState = { run: null, dialog: null };

/** Biblioteka, do której seria należy: inne połączenie (następny test, inny serwer) zaczyna od pustej. */
let owner: Sync | null = null;
let state: BulkState = EMPTY;
/** Numer serii: odpowiedź, która przyjdzie po tym, jak seria przestała istnieć, jest pomijana. */
let generation = 0;
let release: (() => void) | null = null;
let unwatch: (() => void) | null = null;
/** Zegar ponowienia po zapytaniu, które urwało się, choć połączenie z serwerem stoi. */
let retry: ReturnType<typeof setTimeout> | undefined;
/** Wynik, z którym ma się otworzyć edytor: rozdział i narzędzie. Jednorazowe. */
let wanted: { workId: string; tool: BulkTool } | null = null;
/** Ile okien sprawdzania jest teraz na ekranie; bez żadnego o serii mówi komunikat. */
let windows = 0;
const listeners = new Set<() => void>();

function current(): BulkState {
  const now = sync();
  if (owner !== now) {
    owner = now;
    state = EMPTY;
    generation += 1;
    wanted = null;
    letGo();
  }
  return state;
}

function set(next: BulkState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Seria i okno dla widoków. */
export function useBulk(): BulkState {
  return useSyncExternalStore(subscribe, current);
}

export const bulkState = (): BulkState => current();

/**
 * Okno sprawdzania zgłasza, że jest na ekranie. Gdy znika razem z widokiem książki (autor przeszedł gdzie
 * indziej), przestaje też być „otwarte”: inaczej wróciłoby samo przy następnym wejściu do książki.
 */
export function useBulkWindow(): void {
  useEffect(() => {
    windows += 1;
    return () => {
      windows -= 1;
      // Po chwili, bo tryb ścisły Reacta zdejmuje i zakłada efekt od razu; wtedy okno nadal jest.
      queueMicrotask(() => {
        if (windows === 0) closeBulk();
      });
    };
  }, []);
}

/** Koniec zajętości i nasłuchu połączenia: seria skończona albo porzucona. */
function letGo(): void {
  release?.();
  release = null;
  unwatch?.();
  unwatch = null;
  clearTimeout(retry);
  retry = undefined;
}

/** Ile Claude kosztował dotąd w całej bibliotece. */
export const totalSpent = (library: Library): number => Object.values(library.usage).reduce((sum, month) => sum + month.costUsd, 0);

const TOOL_NAME: Record<BulkTool, string> = { proofread: "Korekta", coherence: "Ocena spójności" };

/** Nazwa narzędzia z nazwą książki, do komunikatów poza oknem. */
const titled = (run: BulkRun): string => `${TOOL_NAME[run.tool]} rozdziałów „${run.shelf}”`;

/** Ile rozdziałów w którym stanie. */
export function tally(run: BulkRun): Record<RunItemState, number> {
  const counts: Record<RunItemState, number> = { waiting: 0, running: 0, done: 0, failed: 0, skipped: 0 };
  for (const item of run.items) counts[item.state] += 1;
  return counts;
}

/** Jednym zdaniem, jak seria się skończyła. */
export function outcome(run: BulkRun): string {
  const counts = tally(run);
  const parts = [`sprawdzone ${counts.done} z ${run.items.length}`];
  if (counts.failed > 0) parts.push(plural(counts.failed, "nieudany", "nieudane", "nieudanych"));
  if (counts.skipped > 0) parts.push(plural(counts.skipped, "pominięty", "pominięte", "pominiętych"));
  if (counts.waiting > 0) parts.push(`${plural(counts.waiting, "czeka", "czekają", "czeka")}`);
  return parts.join(", ");
}

function patchRun(change: Partial<BulkRun>): void {
  const run = current().run;
  if (run) set({ ...state, run: { ...run, ...change } });
}

function patchItem(workId: string, change: Partial<RunItem>): void {
  const run = current().run;
  if (run) set({ ...state, run: { ...run, items: run.items.map((item) => (item.workId === workId ? { ...item, ...change } : item)) } });
}

/** Mówi o serii komunikatem, gdy jej okna nie ma na ekranie. */
function tell(text: string, run: BulkRun): void {
  if (windows > 0 && state.dialog === run.shelf) return;
  sync().notify({
    text,
    sticky: true,
    // Jeden komunikat na serię: koniec zastępuje wiadomość o przerwie, jeśli tamta jeszcze wisi.
    key: "bulk-check",
    action: { label: "Pokaż", run: () => showBulk(run.shelf) },
  });
}

/** Otwiera okno sprawdzania przy książce, także z innego widoku. */
export function showBulk(shelf: string): void {
  go({ name: "shelf", shelf });
  openBulk(shelf);
}

export function openBulk(shelf: string): void {
  set({ ...current(), dialog: shelf });
}

export function closeBulk(): void {
  if (current().dialog !== null) set({ ...state, dialog: null });
}

/** Otwiera rozdział w edytorze razem z panelem narzędzia, które trzyma jego wynik. */
export function openResult(workId: string, tool: BulkTool): void {
  current();
  wanted = { workId, tool };
  set({ ...state, dialog: null });
  go({ name: "work", workId });
}

/** Edytor pyta przy otwarciu tekstu, czy ma od razu pokazać panel z wynikiem; odpowiedź pada raz. */
export function takeResultRequest(workId: string): BulkTool | null {
  current();
  if (wanted?.workId !== workId) return null;
  const tool = wanted.tool;
  wanted = null;
  return tool;
}

const TOO_LONG = "Rozdział jest za długi, żeby wysłać go w jednym zapytaniu. Podziel go na dwa teksty.";

/** Dlaczego rozdział z serii nie pójdzie do Claude, choć był wybrany; `null`, gdy może iść. */
function skipReason(library: Library, shelf: string, work: Work | undefined): string | null {
  if (!work) return "Tego tekstu nie ma już w bibliotece.";
  if (work.trashed) return "Rozdział jest w koszu.";
  if (work.shelf !== shelf || shelfView(library, shelf)?.kind !== "book") return "Tekst nie należy już do tej książki.";
  if (!manuscript(library, shelf).chapters.some((chapter) => chapter.id === work.id)) return "Tekst nie jest już rozdziałem rękopisu.";
  if (unfitForClaude(work) === "empty") return "Rozdział jest pusty.";
  return null;
}

/** Błąd, po którym nie ma sensu wysyłać następnych rozdziałów: seria czeka zamiast psuć każdy z nich. */
function pauseKind(error: unknown): PauseKind | null {
  if (!(error instanceof BackendError)) return null;
  if (error.status === 0) return "offline";
  if (error.status === 401) return "auth";
  if (error.status === 429) return "limit";
  // 503: serwer nie jest połączony z dostawcą modelu albo ten odrzucił klucz czy logowanie; 403: serwer nie przyjmuje żądań z tego adresu.
  if (error.status === 503 || error.status === 403) return "unavailable";
  return null;
}

/** Błąd serwera albo Claude, który nie mówi nic o samym rozdziale. Drugi taki z rzędu zatrzymuje serię. */
const isOutage = (error: unknown): boolean => !(error instanceof BackendError) || error.status >= 500;

function failureReason(error: unknown): string {
  if (error instanceof BackendError && error.status === 404) return "Serwer nie zna jeszcze tego rozdziału: zmiany z tego urządzenia do niego nie dotarły.";
  if (error instanceof BackendError && error.status === 413) return TOO_LONG;
  return error instanceof Error && error.message ? error.message : "Coś poszło nie tak.";
}

/** Po takiej chwili rozdział idzie drugi raz, gdy urwało się samo zapytanie, a połączenie z serwerem stoi. */
const RETRY_MS = 2000;

const isOnline = (): boolean => sync().getState().link === "online";

/**
 * Urwało się samo zapytanie (zerwał je pośrednik przed serwerem albo sieć na chwilę), a kanał na żywo stoi
 * albo zdążył już wrócić. Żadnego „połączenie wróciło” wtedy nie będzie, więc seria nie ma na co czekać.
 */
const cutAlone = (item: RunItem, inFlight: boolean): boolean => inFlight && item.cut < 2 && isOnline();

/** Kto czyta rozdziały tej serii: „Claude” albo „GPT”. */
const reader = (): string => assistantName(state.run?.tool ?? "proofread");

/** Rozdział, przy którym urwało się połączenie, idzie jeszcze raz, a Claude mógł go już policzyć. */
const sentAgain = (item: RunItem): string => ` Rozdział „${item.title || "bez tytułu"}” pójdzie do ${reader()} jeszcze raz; jeśli ${reader()} zdążył go przeczytać, policzy go ponownie.`;

function pauseText(kind: PauseKind, item: RunItem, error: unknown, inFlight: boolean): string {
  if (kind === "offline") {
    const again = inFlight ? sentAgain(item) : "";
    if (item.cut >= 2) return `Połączenie z serwerem urwało się drugi raz przy tym samym rozdziale. Wznów sprawdzanie, gdy będzie stabilne.${again}`;
    if (cutAlone(item, inFlight)) return `Połączenie urwało się, zanim ${reader()} skończył. Sprawdzanie ruszy dalej samo za chwilę.${again}`;
    return `Nie ma połączenia z serwerem. Sprawdzanie czeka i ruszy dalej samo, gdy połączenie wróci.${again}`;
  }
  if (kind === "auth") return "Logowanie wygasło. Zaloguj się ponownie; wyniki, które już przyszły, zostają na urządzeniu.";
  if (kind === "limit") return `${reader()} chwilowo nie przyjmuje kolejnych zapytań (limit). Wznów sprawdzanie za chwilę.`;
  return `${error instanceof Error && error.message ? error.message : "Serwer nie może teraz sprawdzać tekstów."} Sprawdzanie czeka.`;
}

function pause(kind: PauseKind, item: RunItem, error: unknown, inFlight: boolean): void {
  const alone = kind === "offline" && cutAlone(item, inFlight);
  const text = pauseText(kind, item, error, inFlight);
  patchRun({ status: "paused", pause: { kind, text } });
  const run = state.run;
  // Komunikat poza oknem zostaje na ekranie dłużej niż ta chwila, więc nie mówi, że seria czeka.
  if (run) tell(alone ? `${titled(run)}: połączenie urwało się, zanim ${reader()} skończył.${sentAgain(item)}` : `${titled(run)} czeka. ${text}`, run);
  if (alone) retrySoon(item);
}

/**
 * Ponawia rozdział po chwili, gdy urwało się samo zapytanie. Robi to, co zrobiłby powrót połączenia
 * (`watchLink`), tylko bez czekania na zmianę, która nie nadejdzie; drugi raz przy tym samym rozdziale
 * decyduje już autor (`cut`), bo każda próba może kosztować.
 */
function retrySoon(item: RunItem): void {
  clearTimeout(retry);
  const mine = generation;
  retry = setTimeout(() => {
    retry = undefined;
    // Autor mógł tymczasem zatrzymać serię albo wznowić ją sam.
    const run = current().run;
    if (generation !== mine || run?.status !== "paused" || run.pause?.kind !== "offline") return;
    if (isOnline()) return resumeRun();
    // Połączenie jednak zniknęło: seria czeka na jego powrót i mówi o tym zamiast o „chwili”.
    patchRun({ pause: { kind: "offline", text: pauseText("offline", item, null, true) } });
  }, RETRY_MS);
}

function finish(): void {
  const run = current().run;
  if (!run) return;
  patchRun({ status: "ended", pause: null });
  letGo();
  const ended = state.run;
  if (ended) tell(`${titled(ended)}: ${outcome(ended)}.`, ended);
}

/**
 * Książka zmieniła nazwę w trakcie serii: seria idzie za swoimi rozdziałami, zamiast uznać każdy następny
 * za wyjęty z książki.
 */
function followShelf(library: Library, run: BulkRun): string {
  if (shelfView(library, run.shelf)) return run.shelf;
  for (const item of run.items) {
    const shelf = entryOf(library.works, item.workId)?.shelf;
    if (shelf && shelfView(library, shelf)?.kind === "book") {
      set({ ...state, run: { ...run, shelf }, dialog: state.dialog === run.shelf ? shelf : state.dialog });
      return shelf;
    }
  }
  return run.shelf;
}

/** Połączenie wróciło: seria, która czekała na nie, rusza sama, o ile nie urwało się dwa razy przy jednym rozdziale. */
function watchLink(): void {
  let online = sync().getState().link === "online";
  unwatch = sync().subscribe(() => {
    const now = sync().getState().link === "online";
    const back = now && !online;
    online = now;
    const run = state.run;
    if (!back || run?.status !== "paused" || run.pause?.kind !== "offline") return;
    const next = run.items.find((item) => item.state === "waiting");
    // Poza powiadomieniem synchronizacji: wznowienie każe edytorowi zapisać tekst, a to zmienia jej stan.
    if (next && next.cut < 2) {
      queueMicrotask(() => {
        // Autor mógł w tej chwili zatrzymać serię: zatrzymanej połączenie nie wznawia.
        if (state.run?.status === "paused" && state.run.pause?.kind === "offline") resumeRun();
      });
    }
  });
}

async function drive(mine: number): Promise<void> {
  /** Ile rozdziałów z rzędu skończyło się błędem serwera albo Claude. */
  let outages = 0;
  for (;;) {
    if (generation !== mine) return;
    const run = current().run;
    if (!run || run.status === "paused" || run.status === "ended") return;
    if (run.status === "stopping") return finish();
    const item = run.items.find((candidate) => candidate.state === "waiting");
    if (!item) return finish();
    // Otwarty edytor oddaje to, co trzyma: do Claude idzie tekst taki, jaki autor ma przed sobą.
    saveOpenWork();
    const { library, link } = sync().getState();
    const work = entryOf(library.works, item.workId);
    const skipped = skipReason(library, followShelf(library, run), work);
    if (!work || skipped) {
      patchItem(item.workId, { state: "skipped", reason: skipped ?? undefined });
      continue;
    }
    if (unfitForClaude(work) === "long") {
      patchItem(item.workId, { state: "failed", reason: TOO_LONG });
      continue;
    }
    if (link !== "online") return pause(link === "auth" ? "auth" : "offline", item, null, false);
    patchItem(item.workId, { state: "running", title: work.title, reason: undefined });
    const text = work.text;
    const kept = { tool: run.tool, workId: work.id, revisionId: work.headRevisionId, print: printOf(text) };
    try {
      if (run.tool === "proofread") {
        const result = await results().during(run.tool, work.id, sync().backend.proofread(work.id, text));
        if (generation !== mine) return;
        results().put({ ...kept, at: new Date().toISOString(), proofread: result });
        patchItem(work.id, { state: "done", count: result.suggestions.length });
      } else {
        const result = await results().during(run.tool, work.id, sync().backend.coherence(work.id, text, null, false, true));
        if (generation !== mine) return;
        results().put({ ...kept, at: new Date().toISOString(), coherence: result, series: true });
        patchItem(work.id, { state: "done", count: result.findings.length });
      }
      outages = 0;
    } catch (error) {
      if (generation !== mine) return;
      const kind = pauseKind(error);
      if (kind) {
        const cut = item.cut + (kind === "offline" ? 1 : 0);
        patchItem(item.workId, { state: "waiting", cut });
        // Autor zdążył zatrzymać serię: nie ma na co czekać.
        if (state.run?.status === "stopping") return finish();
        return pause(kind, { ...item, title: work.title, cut }, error, true);
      }
      patchItem(item.workId, { state: "failed", reason: failureReason(error) });
      outages = isOutage(error) ? outages + 1 : 0;
      if (outages >= 2 && state.run?.status === "running" && state.run.items.some((candidate) => candidate.state === "waiting")) {
        outages = 0;
        return pause("unavailable", item, new Error(`Dwa rozdziały z rzędu skończyły się błędem: „${failureReason(error)}”`), false);
      }
    }
  }
}

function begin(): void {
  release ??= hold();
  if (!unwatch) watchLink();
  // Seria rusza, sama albo ręką autora: zegar ponowienia, który jeszcze czeka, nie ma już czego ponawiać.
  // Bez tego wysłałby rozdział trzeci raz, gdyby połączenie urwało się znowu, zanim zdążył wybić.
  clearTimeout(retry);
  retry = undefined;
  void drive(generation);
}

/** Zaczyna serię dla wybranych rozdziałów, w kolejności książki. Jedna seria naraz. */
export function startRun(shelf: string, tool: BulkTool, workIds: Iterable<string>): boolean {
  const live = current().run;
  if (live && live.status !== "ended") return false;
  const picked = new Set(workIds);
  const library = sync().getState().library;
  const items: RunItem[] = manuscript(library, shelf)
    .chapters.map((work, index) => ({ workId: work.id, number: index + 1, title: work.title, state: "waiting" as const, cut: 0 }))
    .filter((item) => picked.has(item.workId));
  if (items.length === 0) return false;
  generation += 1;
  set({ ...state, run: { shelf, tool, items, status: "running", pause: null, stopped: false, spentBefore: totalSpent(library) } });
  begin();
  return true;
}

/** Zatrzymuje serię po rozdziale, który Claude właśnie czyta; serię, która czeka, kończy od razu. */
export function stopRun(): void {
  const run = current().run;
  if (!run || run.status === "ended") return;
  if (run.status === "paused") {
    patchRun({ stopped: true });
    finish();
    return;
  }
  patchRun({ status: "stopping", stopped: true });
}

/** Rusza dalej serię, która czeka albo została zatrzymana, od pierwszego rozdziału, którego jeszcze nie sprawdzono. */
export function resumeRun(): void {
  const run = current().run;
  if (!run || (run.status !== "paused" && run.status !== "ended")) return;
  if (!run.items.some((item) => item.state === "waiting")) return;
  patchRun({ status: "running", pause: null, stopped: false });
  begin();
}

/** Wysyła do Claude jeszcze raz tylko te rozdziały, które się nie udały. */
export function retryFailed(): void {
  const run = current().run;
  if (!run || run.status !== "ended" || !run.items.some((item) => item.state === "failed")) return;
  set({ ...state, run: { ...run, status: "running", pause: null, stopped: false, items: run.items.map((item) => (item.state === "failed" ? { ...item, state: "waiting" as const, reason: undefined, cut: 0 } : item)) } });
  begin();
}

/** Skończona seria schodzi z ekranu; wyniki zostają w pamięci urządzenia. */
export function dismissRun(): void {
  const run = current().run;
  if (run?.status === "ended") set({ ...state, run: null });
}

import type { AiEffort } from "./assistant.ts";
import { type CallChars, type CostRange, estimateCost } from "./pricing.ts";
import { manuscript, shelfView } from "./shelves.ts";
import { type Library, MAX_TEXT, type Work, entryOf } from "./state.ts";

/**
 * Tło oceny spójności rozdziału: to, co w książce stoi przed nim. Liczy je serwer, gdy składa prośbę do
 * Claude, i urządzenie, gdy mówi autorowi przed wysłaniem, co pójdzie razem z rozdziałem — ten sam kod,
 * żeby zapowiedź i prośba mówiły o tym samym.
 */

/** Tyle znaków innych tekstów idzie do Claude jako tło oceny spójności. */
export const SHELF_CONTEXT_CHARS = 400_000;

/**
 * Gdy wcześniejsze rozdziały nie mieszczą się w całości, granica między streszczeniami a całymi rozdziałami
 * przesuwa się skokami, mniej więcej co tyle znaków tekstu (część limitu tła). Kolejne wywołania serii
 * zaczynają się wtedy od tego samego tła i czytają je z pamięci podręcznej Claude; granica przesuwana
 * z każdym rozdziałem kazałaby za każdym razem płacić za całe tło od nowa.
 */
const CONTEXT_STEPS = 4;

export interface PrecedingPiece {
  workId: string;
  /** Numer rozdziału w rękopisie. */
  number: number;
  title: string;
  /** Cały tekst rozdziału albo streszczenie, które autor do niego napisał. */
  form: "whole" | "synopsis";
  text: string;
}

export interface PrecedingContext {
  /** Numer ocenianego rozdziału w rękopisie. */
  number: number;
  /** Wcześniejsze rozdziały w kolejności książki. */
  pieces: PrecedingPiece[];
  /** Rozdziały z treścią, które się nie zmieściły, a streszczenia nie mają: Claude ich nie zobaczy. */
  omitted: ChapterRef[];
}

/** To samo w liczbach: tyle wraca z odpowiedzią serwera i tyle pamięta urządzenie przy wyniku. */
export interface ContextSummary {
  whole: number;
  synopses: number;
  omitted: number;
}

export const summarizeContext = (context: PrecedingContext): ContextSummary => ({
  whole: context.pieces.filter((piece) => piece.form === "whole").length,
  synopses: context.pieces.filter((piece) => piece.form === "synopsis").length,
  omitted: context.omitted.length,
});

/** Czy tekst ma cokolwiek poza odstępami; bez kopiowania go, bo bywa długi i liczony dla każdego rozdziału. */
const written = (text: string): boolean => /\S/.test(text);

/**
 * Rozdziały rękopisu stojące przed podanym, w granicy `budget` znaków. Najbliższe idą w całości, bo to
 * z nimi rozdział musi się zgadzać zdanie po zdaniu; gdy całość się nie mieści, wcześniejsze idą jako
 * streszczenia autora, a rozdział bez streszczenia wypada i jest wymieniony w `omitted`, zamiast zniknąć
 * po cichu. `null`, gdy tekst nie jest dziś rozdziałem rękopisu książki.
 */
export function precedingChapters(lib: Library, workId: string, budget = SHELF_CONTEXT_CHARS): PrecedingContext | null {
  const work = entryOf(lib.works, workId);
  if (!work || work.trashed || shelfView(lib, work.shelf)?.kind !== "book") return null;
  const chapters = manuscript(lib, work.shelf).chapters;
  const at = chapters.findIndex((chapter) => chapter.id === workId);
  return at < 0 ? null : contextAt(chapters, at, budget);
}

/** Tło rozdziału stojącego w rękopisie na miejscu `at` (od zera). */
function contextAt(chapters: readonly Work[], at: number, budget: number): PrecedingContext {
  type Form = "whole" | "synopsis" | "omitted" | "none";
  const slots = chapters.slice(0, at).map((chapter, index): { chapter: Work; number: number; synopsis: string; full: boolean; form: Form } => {
    const synopsis = chapter.synopsis?.trim() ?? "";
    const full = written(chapter.text);
    return { chapter, number: index + 1, synopsis, full, form: synopsis ? "synopsis" : full ? "omitted" : "none" };
  });
  let used = slots.reduce((sum, slot) => sum + (slot.form === "synopsis" ? slot.synopsis.length : 0), 0);
  // Same streszczenia ponad miarę: ustępują najdawniejsze.
  for (const slot of slots) {
    if (used <= budget) break;
    if (slot.form !== "synopsis") continue;
    used -= slot.synopsis.length;
    slot.form = slot.full ? "omitted" : "none";
  }
  // Od najbliższego rozdziału wstecz: cały tekst zamiast streszczenia, dopóki się mieści. Pierwszy, który
  // się nie mieści, kończy ten ciąg: tło ma być „ostatnie rozdziały w całości”, a nie przypadkowy wybór krótszych.
  const raised: { index: number; before: Form }[] = [];
  let fits = true;
  for (let index = slots.length - 1; index >= 0; index -= 1) {
    const slot = slots[index];
    if (!slot?.full) continue;
    const next = used - (slot.form === "synopsis" ? slot.synopsis.length : 0) + slot.chapter.text.length;
    if (next > budget) {
      fits = false;
      break;
    }
    used = next;
    raised.push({ index, before: slot.form });
    slot.form = "whole";
  }
  // Nie wszystko się zmieściło: ciąg całych rozdziałów zaczyna się na najbliższej stałej granicy (`CONTEXT_STEPS`),
  // a rozdziały przed nią wracają do postaci sprzed podniesienia. Granica leży tam, gdzie tekst wcześniejszych
  // rozdziałów przekroczył kolejną wielokrotność kroku, więc zależy tylko od tego, co stoi przed nią, i nie
  // rusza się, gdy seria idzie dalej. Bez granicy w obrębie ciągu zostaje on taki, jaki jest.
  const first = raised.at(-1)?.index;
  const last = raised[0]?.index;
  if (!fits && first !== undefined && last !== undefined) {
    const step = budget / CONTEXT_STEPS;
    let chars = 0;
    let section = 0;
    let anchor: number | undefined;
    for (const [index, slot] of slots.entries()) {
      if (index > last) break;
      const here = Math.floor(chars / step);
      if (index >= first && here > section) {
        anchor = index;
        break;
      }
      section = here;
      chars += slot.chapter.text.length;
    }
    // Granica nie zabiera z tła więcej niż połowy limitu: przy rozdziale-olbrzymie lepiej zapłacić za tło
    // jeszcze raz, niż oddać Claude prawie puste.
    const lowered = raised.filter(({ index }) => anchor !== undefined && index < anchor);
    const lost = lowered.reduce((sum, { index }) => sum + (slots[index]?.chapter.text.length ?? 0), 0);
    if (lost <= budget / 2) {
      for (const { index, before } of lowered) {
        const slot = slots[index];
        if (slot) slot.form = before;
      }
    }
  }
  const pieces: PrecedingPiece[] = [];
  const omitted: PrecedingContext["omitted"] = [];
  for (const slot of slots) {
    if (slot.form === "whole") pieces.push({ workId: slot.chapter.id, number: slot.number, title: slot.chapter.title, form: "whole", text: slot.chapter.text });
    else if (slot.form === "synopsis") pieces.push({ workId: slot.chapter.id, number: slot.number, title: slot.chapter.title, form: "synopsis", text: slot.synopsis });
    else if (slot.form === "omitted") omitted.push({ workId: slot.chapter.id, number: slot.number, title: slot.chapter.title });
  }
  return { number: at + 1, pieces, omitted };
}

/** Narzędzia, które da się puścić po wielu rozdziałach naraz. */
export const BULK_TOOLS = ["proofread", "coherence"] as const;
export type BulkTool = (typeof BULK_TOOLS)[number];

/** Pod taką nazwą serwer zapisuje zużycie narzędzia (`kind` w `ai.used`). */
export const BULK_KIND: Record<BulkTool, string> = { proofread: "korekta", coherence: "spójność" };

/**
 * Polecenia, opis kształtu odpowiedzi i notka o autorze, które idą z każdym wywołaniem, w znakach.
 * Z zapasem: lepiej zawyżyć stałą część niż ją pominąć.
 */
const PROMPT_OVERHEAD_CHARS = 3000;

/** Znacznik, w którym rozdział tła idzie do Claude, w znakach. */
const PIECE_FRAME_CHARS = 60;

/** Dlaczego rozdział nie może pójść do Claude; `null`, gdy może. */
export function unfitForClaude(work: Pick<Work, "text">): "empty" | "long" | null {
  if (!written(work.text)) return "empty";
  return work.text.length > MAX_TEXT ? "long" : null;
}

/** Wskazanie rozdziału w komunikacie dla autora. */
export interface ChapterRef {
  workId: string;
  /** Numer w rękopisie. */
  number: number;
  title: string;
}

export interface BulkPlan {
  /** Rozdziały, które pójdą do Claude, w kolejności książki. */
  chapters: { work: Work; number: number; context: PrecedingContext | null }[];
  /** Znaki wybranych rozdziałów razem. */
  chars: number;
  /** Wywołania do oszacowania kosztu, po jednym na rozdział. */
  calls: CallChars[];
  /**
   * Tło przy spójności, dla całej serii: wcześniejsze rozdziały, które choć z jednym z wybranych pójdą tylko
   * jako streszczenie, i te, których Claude choć przy jednym nie zobaczy wcale (mają treść, nie mają
   * streszczenia i się nie zmieściły). Obie listy puste: wszystko, co stoi przed wybranymi, idzie w całości.
   */
  context: { synopses: ChapterRef[]; omitted: ChapterRef[] } | null;
}

/**
 * Co pójdzie do Claude przy sprawdzaniu wybranych rozdziałów książki i jak policzyć koszt. Kolejność jest
 * kolejnością rękopisu, niezależnie od kolejności zaznaczania: przy spójności każde wywołanie zaczyna się
 * wtedy od tego samego tła co poprzednie i czyta je z pamięci podręcznej. Rozdziały puste, za długie,
 * w koszu albo spoza rękopisu tej książki w planie się nie znajdą.
 */
export function bulkPlan(lib: Library, shelf: string, tool: BulkTool, workIds: Iterable<string>): BulkPlan {
  const wanted = new Set(workIds);
  const chapters: BulkPlan["chapters"] = [];
  const calls: CallChars[] = [];
  let chars = 0;
  let previous: PrecedingPiece[] = [];
  const synopses = new Map<string, ChapterRef>();
  const omitted = new Map<string, ChapterRef>();
  const all = shelfView(lib, shelf)?.kind === "book" ? manuscript(lib, shelf).chapters : [];
  for (const [index, work] of all.entries()) {
    if (!wanted.has(work.id) || unfitForClaude(work)) continue;
    chars += work.text.length;
    const context = tool === "coherence" ? contextAt(all, index, SHELF_CONTEXT_CHARS) : null;
    chapters.push({ work, number: index + 1, context });
    const own = work.title.length + work.text.length;
    if (!context) {
      calls.push({ plain: PROMPT_OVERHEAD_CHARS + own, marked: 0, repeated: 0 });
      continue;
    }
    // Początek tła wspólny z poprzednim wywołaniem serii czyta się z pamięci podręcznej; reszta jest nowa.
    let shared = 0;
    while (shared < context.pieces.length && previous[shared]?.workId === context.pieces[shared]?.workId && previous[shared]?.form === context.pieces[shared]?.form) shared += 1;
    const size = (pieces: PrecedingPiece[]) => pieces.reduce((sum, piece) => sum + piece.text.length + piece.title.length + PIECE_FRAME_CHARS, 0);
    // Sam rozdział idzie bez znacznika pamięci podręcznej: następne wywołanie serii ma już inne tło.
    calls.push({ plain: PROMPT_OVERHEAD_CHARS + own, marked: size(context.pieces.slice(shared)), repeated: size(context.pieces.slice(0, shared)) });
    previous = context.pieces;
    // Rozdział, który ma samo streszczenie (zaplanowany, jeszcze nienapisany), niczego tu nie traci.
    for (const piece of context.pieces) {
      if (piece.form === "synopsis" && written(all[piece.number - 1]?.text ?? "")) synopses.set(piece.workId, { workId: piece.workId, number: piece.number, title: piece.title });
    }
    for (const gone of context.omitted) omitted.set(gone.workId, gone);
  }
  const inOrder = (refs: Map<string, ChapterRef>) => [...refs.values()].sort((a, b) => a.number - b.number);
  return { chapters, chars, calls, context: tool === "coherence" ? { synopses: inOrder(synopses), omitted: inOrder(omitted) } : null };
}

/** Przedział kosztu dla planu, przy podanym modelu i głębokości rozumowania. */
export function bulkCost(plan: BulkPlan, model: string, effort: AiEffort): CostRange {
  return estimateCost(model, effort, plan.calls);
}

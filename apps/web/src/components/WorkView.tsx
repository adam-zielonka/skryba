import {
  ArrowLeft,
  AudioLines,
  BookOpen,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronLeft,
  Camera,
  ChevronRight,
  CloudOff,
  Columns2,
  Download,
  FileImage,
  FolderInput,
  History,
  ImagePlus,
  Info,
  Link2,
  MapPin,
  Maximize,
  Maximize2,
  Minimize,
  MessageCircleQuestion,
  Mic,
  Minimize2,
  MoreHorizontal,
  Plus,
  Replace,
  Save,
  ScanSearch,
  Search,
  SpellCheck,
  StickyNote,
  Trash2,
  TriangleAlert,
  Type,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type LimitUnit,
  MAX_TEXT,
  type Origin,
  PAGE_CHARS,
  type Range,
  type ShelfView,
  type Work,
  type WorkRole,
  byEntryTime,
  chapterGoalOf,
  countChars,
  countWords,
  entryOf,
  MAX_SYNOPSIS,
  MAX_TITLE,
  fold,
  isBlankWork,
  isIsoDate,
  linkTarget,
  linkingWorks,
  limitState,
  manuscript,
  markupOf,
  matchRanges,
  newId,
  pieceAt,
  placeCounts,
  placeKey,
  shelfViews,
  sourcesOf,
  tabOf,
  tabsOf,
  tagCounts,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { act, dropIfUntouched, moveWorks, onSaveRequest, takeStart } from "../lib/actions.ts";
import { takeResultRequest } from "../lib/bulk.ts";
import { useHold } from "../lib/busy.ts";
import { useFullscreen } from "../lib/fullscreen.ts";
import { formatDay, formatRelative, plural, pluralForm } from "../lib/history.ts";
import type { KeepTarget } from "../lib/keep.ts";
import { ROLE_LABEL, formatNumber, titleOf } from "../lib/meta.ts";
import type { MoveSession } from "../lib/moves.ts";
import { type Spot, rememberSpot, spotOf } from "../lib/place.ts";
import { applePlatform, shortcut } from "../lib/platform.ts";
import { type Route, cameFrom, currentRoute, go, goBackTo, href, replaceRoute } from "../lib/router.ts";
import { highlighterFor } from "../lib/search.ts";
import { type Typing, strokeAt, writtenSeconds } from "../lib/writingtime.ts";
import { useShell } from "../shell/context.ts";
import { type Notice, sync, useSync } from "../sync.ts";
import { CompileDialog } from "../views/Compile.tsx";
import { CoherencePanel, DictionaryPanel, ProofreadPanel } from "./AiPanels.tsx";
import { AskPanel, useAskTalk } from "./AskPanel.tsx";
import { CardFields, cardChanges, cardDraft } from "./CardFields.tsx";
import { CaptureSheet } from "./Capture.tsx";
import { ChapterGoalField, ChapterMeter, goalText, parseGoal } from "./chapter-goal.tsx";
import { Editor, type EditorHandle } from "./Editor.tsx";
import { FormatBar } from "./FormatBar.tsx";
import { HistoryPanel, RevisionDiff, useRevisions } from "./HistoryPanel.tsx";
import { LIMIT_UNIT_LABEL, LimitMeter, limitText, parseLimit, sameLimit } from "./limit.tsx";
import { ProposeBar, ProposedTags, ProposedText, useProposal } from "./Proposal.tsx";
import { BesidePanel } from "./BesidePanel.tsx";
import { Cheatsheet, CheatsheetMenuItem } from "./Cheatsheet.tsx";
import type { FormatKind } from "../lib/format.ts";
import { type CommandId, ariaKeys, keyHint, useCommands, useKeys } from "../lib/keys.ts";
import { ReadingView } from "./ReadingView.tsx";
import { ImageInsert, type ImageInsertHandle } from "./ImageInsert.tsx";
import { LinkPicker } from "./LinkPicker.tsx";
import { NotesPanel } from "./NotesPanel.tsx";
import { SourcePanel } from "./SourcePanel.tsx";
import { StylePanel } from "./StylePanel.tsx";
import { MoveDialogs, type MoveKind, MoveMenuItems, moveRefusal } from "./TextMoves.tsx";
import { StatusMenu, backOnClick } from "./bits.tsx";
import { MoveDialog, ShelfMark } from "./shelf.tsx";
import { Modal } from "./ui.tsx";

type PanelName = "history" | "proofread" | "dictionary" | "coherence" | "ask" | "style" | "source" | "beside" | "notes";

/** Po tylu milisekundach bez pisania powstaje nowa wersja. */
const IDLE_SAVE_MS = 8_000;
/** Przy pisaniu bez przerwy wersja powstaje najpóźniej po tylu milisekundach. */
const MAX_UNSAVED_MS = 60_000;

interface Tool {
  name: PanelName;
  label: string;
  icon: typeof History;
  /** Polecenie ze skrótem, które otwiera to narzędzie (`lib/keys.ts`). */
  command: CommandId;
}

const TOOLS: Tool[] = [
  { name: "history", label: "Historia", icon: History, command: "tool-history" },
  { name: "proofread", label: "Korekta", icon: SpellCheck, command: "tool-proofread" },
  { name: "dictionary", label: "Słownik", icon: BookOpen, command: "tool-dictionary" },
  { name: "coherence", label: "Spójność", icon: ScanSearch, command: "tool-coherence" },
  { name: "ask", label: "Zapytaj", icon: MessageCircleQuestion, command: "tool-ask" },
  // Jedyne narzędzie liczone na urządzeniu: działa bez sieci i bez Claude.
  { name: "style", label: "Styl", icon: AudioLines, command: "tool-style" },
  // Drugi tekst do czytania przy pisaniu: też bez sieci i bez Claude.
  { name: "beside", label: "Obok", icon: Columns2, command: "tool-beside" },
];

/** Narzędzie tylko dla tekstów, które powstały z kartki albo nagrania. */
const SOURCE_TOOL: Tool = { name: "source", label: "Źródło", icon: FileImage, command: "tool-source" };

/** Lista uwag na marginesie: narzędzie tylko dla tekstów, które je mają. */
const NOTES_TOOL: Tool = { name: "notes", label: "Uwagi", icon: StickyNote, command: "tool-notes" };

/** Po tylu milisekundach bez pisania wyróżnienia szukanych słów doganiają zmieniony tekst. */
const HITS_REFRESH_MS = 400;
/** Po tylu milisekundach spokoju stopka przelicza to, co autor zaznaczył. */
const SELECTION_COUNT_MS = 150;
/** Czy pasek formatowania jest rozwinięty tam, gdzie nie mieści się obok narzędzi (telefon, wąskie okno). */
const FORMAT_KEY = "skryba.formatbar";

/**
 * Objętość w stronach znormalizowanych: do dziesięciu stron z dokładnością do dziesiątej części.
 * Pusty napis, gdy tekst nie ma jeszcze dziesiątej części strony.
 */
function pagesOf(chars: number): string {
  const pages = chars / PAGE_CHARS;
  const shown = pages < 10 ? Math.round(pages * 10) / 10 : Math.round(pages);
  if (shown === 0) return "";
  const text = shown.toLocaleString("pl-PL");
  return `${text} ${Number.isInteger(shown) ? pluralForm(shown, "strona", "strony", "stron") : "strony"}`;
}

export function WorkView({ work, find, at }: { work: Work; /** Zapytanie, z którego autor przyszedł: jego trafienia są wyróżnione. */ find?: string; /** Położenie trafienia, od którego zacząć. */ at?: number }) {
  const { library, link, pendingCount, info } = useSync();
  const shell = useShell();
  const [dialog, setDialog] = useState<"details" | "move" | "download" | "link" | null>(null);
  /** Wersja, której autor właśnie nadaje nazwę. */
  const [naming, setNaming] = useState<string | null>(null);
  /** Komunikat po zapisie wersji, który trzyma działanie tego widoku. */
  const saveNotice = useRef<Notice | null>(null);
  const editor = useRef<EditorHandle>(null);
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [selectedRevision, setSelectedRevision] = useState<string | null>(null);
  const [words, setWords] = useState(() => countWords(work.text));
  const [chars, setChars] = useState(() => countChars(work.text));
  /** Słowa i znaki w zaznaczeniu; `null`, gdy nic nie jest zaznaczone. */
  const [picked, setPicked] = useState<{ words: number; chars: number } | null>(null);
  const [formatOpen, setFormatOpen] = useState(() => localStorage.getItem(FORMAT_KEY) === "1");
  /** Autor wybrał z menu „znajdź i zamień”: pasek otwiera się, gdy menu odda fokus. */
  const wantSearch = useRef(false);
  const toolsNav = useRef<HTMLElement>(null);
  const [dirty, setDirty] = useState(false);
  const [incoming, setIncoming] = useState(false);
  /** Serwer nie przyjął wersji, która jest w edytorze: zostaje na ekranie, ale sama drugi raz nie wychodzi. */
  const [refused, setRefused] = useState(false);
  /** Treść przekroczyła długość, jaką biblioteka przyjmuje: nie zapisze się, dopóki autor jej nie podzieli. */
  const [tooLong, setTooLong] = useState(false);
  // Niezapisany akapit istnieje tylko w tym oknie: dopóki jest, aplikacja nie przeładowuje się sama.
  useHold(dirty);
  const [refresh, setRefresh] = useState(0);
  const [, tick] = useState(0);
  // Tekst otwiera się tam, gdzie autor go zostawił; trafienie z wyszukiwania ma pierwszeństwo.
  const [initialSpot] = useState(() => (find ? null : spotOf(work.id)));
  const onSpot = useCallback((spot: Spot) => rememberSpot(work.id, spot), [work.id]);

  /** Treść ostatniej wersji zapisanej z tego edytora (albo wczytanej z biblioteki). */
  const committed = useRef(work.text);
  /**
   * To, co jest teraz w edytorze. Trzymane osobno, bo przy wychodzeniu z utworu
   * edytor znika wcześniej, niż zdążymy zapisać ostatnią wersję.
   */
  const latest = useRef(work.text);
  /** Wersja, na której opiera się to, co jest teraz w edytorze. */
  const base = useRef(work.headRevisionId);
  /** Wersje, które były już podstawą tego edytora. Powrót biblioteki do którejś z nich znaczy, że serwer nie przyjął późniejszej. */
  const seen = useRef(new Set([work.headRevisionId]));
  /** Treść wersji, której serwer nie przyjął. */
  const refusedText = useRef<string | null>(null);
  const aiFixes = useRef(0);
  /** Opis wersji, którą zaraz zapisze treść wstawiona z zapisku; statystyki liczą ją jako słowa z zapisków. */
  const captureNote = useRef<string | null>(null);
  /** Czas pisania w tym tekście (`lib/writingtime.ts`). Każdy tekst ma własny widok (`key` w `App.tsx`), więc i własny licznik. */
  const typing = useRef<Typing>({ last: null, ms: 0 });
  /** Opisy przeniesień (podział, wycięcie, dołączenie), które czekają na zapis: ich wersja nie jest pisaniem. */
  const moveNotes = useRef<string[]>([]);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const maxTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const workId = work.id;

  /**
   * Zapisuje treść edytora jako nową wersję; prawda znaczy, że w edytorze nie zostało nic niezapisanego.
   * Wersja, której serwer raz nie przyjął, wychodzi ponownie tylko na życzenie autora (`asked`): wysyłana
   * przy każdym autozapisie wracałaby za każdym razem jako kolejna kopia w Zebranych.
   */
  const commit = useCallback(
    (asked = false): boolean => {
      clearTimeout(idleTimer.current);
      clearTimeout(maxTimer.current);
      maxTimer.current = undefined;
      const text = latest.current;
      if (text === committed.current) return true;
      // Dłuższego tekstu biblioteka nie przyjmie przy żadnej próbie; autor widzi o tym stałą uwagę.
      if (text.length > MAX_TEXT) return false;
      if (text === refusedText.current && !asked) return false;
      const revisionId = newId();
      const moved = moveNotes.current.length > 0;
      const origin: Origin = moved ? "move" : captureNote.current ? "capture" : aiFixes.current > 0 ? "ai" : "editor";
      // Czas niesie tylko wersja pisana w edytorze. Wersja z poprawkami Claude, z treścią wstawioną z nagrania
      // albo przeniesioną między tekstami go nie dostaje, a to, co autor przed nimi napisał, czeka na następną
      // wersję z edytora.
      const seconds = origin === "editor" ? writtenSeconds(typing.current.ms) : 0;
      const reason = sync().dispatch("work.revised", {
        workId,
        revisionId,
        baseRevisionId: base.current,
        text,
        origin,
        ...(moved
          ? { note: moveNotes.current.join("; ").slice(0, 2000) }
          : captureNote.current
            ? { note: captureNote.current }
            : aiFixes.current > 0
              ? { note: `Korekta: ${plural(aiFixes.current, "poprawka", "poprawki", "poprawek")}` }
              : {}),
        ...(seconds > 0 ? { seconds } : {}),
      });
      if (reason) {
        sync().notify(reason);
        return false;
      }
      // Reszta poniżej sekundy zostaje do następnego zapisu, żeby krótkie zapisy nie gubiły czasu.
      typing.current.ms -= seconds * 1000;
      committed.current = text;
      base.current = revisionId;
      seen.current.add(revisionId);
      aiFixes.current = 0;
      captureNote.current = null;
      moveNotes.current = [];
      refusedText.current = null;
      setRefused(false);
      setDirty(false);
      setIncoming(false);
      return true;
    },
    [workId],
  );

  // Panel stylu na wąskim ekranie ustępuje tekstowi i zostawia w nim wyróżnienia wskazanego miejsca.
  // Znikają przy pierwszej zmianie tekstu albo gdy autor sięga po narzędzie: dalej byłyby już nieaktualne.
  const styleMarks = useRef(false);
  const dropStyleMarks = useCallback(() => {
    if (!styleMarks.current) return;
    styleMarks.current = false;
    editor.current?.setMarks([]);
  }, []);

  // Trafienia wyszukiwania w tym tekście. Bieżące to zawsze to, przy którym stoi kursor.
  const highlighter = useMemo(() => (find ? highlighterFor(find, workId, at) : null), [find, workId, at]);
  const [hitCount, setHitCount] = useState(0);
  const [activeHit, setActiveHit] = useState(-1);
  const hitsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const paintHits = useCallback(
    (pick: (ranges: Range[], cursor: number) => number, reveal: boolean) => {
      const ranges = highlighter ? matchRanges(latest.current, highlighter) : [];
      const active = ranges.length > 0 ? pick(ranges, editor.current?.cursor() ?? 0) : -1;
      editor.current?.setHits(ranges, active, reveal);
      setHitCount(ranges.length);
      setActiveHit(active);
    },
    [highlighter],
  );
  const underCursor = useCallback((ranges: Range[], cursor: number) => ranges.findIndex(([from, to]) => from <= cursor && cursor <= to), []);

  useEffect(() => {
    let marked = false;
    paintHits((ranges) => {
      marked = true;
      if (at === undefined) return 0;
      const index = ranges.findIndex(([, to]) => to > at);
      return index < 0 ? ranges.length - 1 : index;
    }, true);
    // Nie ma czego wyróżnić, a adres wskazuje miejsce: źródło odpowiedzi bez dosłownego cytatu albo
    // trafienie, którego po zmianie tekstu już nie widać. Miejsce podane wprost w adresie wygrywa
    // z zapamiętanym, bo edytor ustawił tamto, zanim doszło do tego wołania.
    if (!marked && at !== undefined) {
      editor.current?.reveal(at, at);
      // Samo miejsce, bez zapytania (dopisek z Zebranych, źródło odpowiedzi): po pokazaniu znika z adresu.
      // Inaczej przeładowanie strony albo „wstecz” pokazałyby je jeszcze raz zamiast miejsca, w którym autor skończył.
      // Adres mógł tymczasem pójść dalej, choć zdarzenie o tym jeszcze nie przyszło: wtedy zostaje, jaki jest.
      const now = currentRoute();
      if (!find && now.name === "work" && now.workId === workId && now.find === undefined && now.at === at) replaceRoute({ name: "work", workId });
    }
    return () => clearTimeout(hitsTimer.current);
  }, [paintHits, at, find, workId]);

  // Rozdział otwarty z listy wyników korekty albo spójności: od razu z panelem, w którym ten wynik czeka.
  useEffect(() => {
    const tool = takeResultRequest(workId);
    if (tool) setPanel(tool);
  }, [workId]);

  // Wpis założony przed chwilą z szablonu albo od pytania na dziś: kursor staje tam, gdzie autor ma pisać,
  // i edytor bierze fokus.
  // Miejsce służy raz, więc po przeładowaniu strony tekst otwiera się już tam, gdzie autor go zostawił.
  useEffect(() => {
    const start = takeStart(workId);
    if (start === null) return;
    editor.current?.reveal(start, start);
    editor.current?.focus();
  }, [workId]);

  const stepHit = (delta: 1 | -1) =>
    paintHits((ranges, cursor) => {
      if (delta > 0) {
        const next = ranges.findIndex(([from]) => from > cursor);
        return next < 0 ? 0 : next;
      }
      const previous = ranges.findLastIndex(([from]) => from < cursor);
      return previous < 0 ? ranges.length - 1 : previous;
    }, true);

  const onChange = useCallback(
    (text: string, typed: boolean) => {
      if (typed) typing.current = strokeAt(typing.current, Date.now());
      latest.current = text;
      dropStyleMarks();
      setWords(countWords(text));
      setChars(countChars(text));
      setDirty(text !== committed.current);
      setTooLong(text.length > MAX_TEXT);
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(commit, IDLE_SAVE_MS);
      maxTimer.current ??= setTimeout(commit, MAX_UNSAVED_MS);
      if (highlighter) {
        clearTimeout(hitsTimer.current);
        hitsTimer.current = setTimeout(() => paintHits(underCursor, false), HITS_REFRESH_MS);
      }
    },
    [commit, highlighter, paintHits, underCursor, dropStyleMarks],
  );

  /** Podmienia treść edytora na wersję z biblioteki; od tej chwili to ona jest podstawą dalszego pisania. */
  const show = useCallback(
    (text: string, revisionId: string) => {
      clearTimeout(idleTimer.current);
      clearTimeout(maxTimer.current);
      maxTimer.current = undefined;
      editor.current?.setText(text);
      latest.current = text;
      committed.current = text;
      base.current = revisionId;
      seen.current.add(revisionId);
      // Poprawki Claude i odmowa serwera dotyczyły treści, której w edytorze już nie ma.
      aiFixes.current = 0;
      captureNote.current = null;
      moveNotes.current = [];
      refusedText.current = null;
      setRefused(false);
      setTooLong(false);
      setWords(countWords(text));
      setChars(countChars(text));
      setDirty(false);
      setIncoming(false);
      paintHits(underCursor, false);
    },
    [paintHits, underCursor],
  );

  /** Tytuł w trakcie wpisywania; `null` — pole pokazuje tytuł z biblioteki, także zmieniony gdzie indziej. */
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const typedTitle = useRef<string | null>(null);
  /** Tytuł, który pole pokazywało, zanim autor zaczął w nim pisać. */
  const titleBefore = useRef(work.title);
  /**
   * Zapisuje tytuł z pola, o ile autor sam go zmienił: pole otwarte przed zmianą tytułu na innym
   * urządzeniu nie może przywrócić dawnego. `left` — autor opuścił pole, więc wraca ono do tytułu z biblioteki.
   */
  const saveTitle = useCallback(
    (left: boolean) => {
      const typed = typedTitle.current;
      if (typed === null) return;
      const title = typed.trim();
      if (title !== titleBefore.current && act("work.updated", { workId, title })) titleBefore.current = title;
      if (!left) return;
      typedTitle.current = null;
      setTitleDraft(null);
    },
    [workId],
  );

  /**
   * Zapis na życzenie (Ctrl/⌘S albo menu): to, co jest w edytorze, staje się wersją od razu, bez czekania
   * na autozapis, a autor może ją nazwać. Gdy nic się nie zmieniło, nazwę dostaje wersja bieżąca.
   */
  const saveVersion = useCallback(() => {
    saveTitle(false);
    const changed = latest.current !== committed.current;
    // Powód odmowy pokazał już `commit`; o za długim tekście mówi stała uwaga nad edytorem.
    if (!commit(true)) return;
    // Wersja zapisana na życzenie nie ustępuje następnemu autozapisowi, także gdy czeka jeszcze na wysłanie:
    // autor mógł ją właśnie nazwać albo skreślić akapit, ufając, że ona go pamięta.
    sync().keepLast();
    const revisionId = base.current;
    const notice = { text: changed ? "Zapisano wersję." : "Wszystko jest już zapisane.", action: { label: "Nazwij wersję", run: () => setNaming(revisionId) } };
    saveNotice.current = notice;
    sync().notify(notice);
  }, [commit, saveTitle]);

  // „Nazwij wersję” i „Pokaż” działają w tym widoku: po wyjściu z tekstu komunikat nie miałby czego otworzyć.
  useEffect(
    () => () => {
      const shown = sync().getState().notice;
      if (shown && (shown === saveNotice.current || shown === dictationNotice.current)) sync().clearNotice();
    },
    [],
  );

  /**
   * Dyktowanie do tekstu. Nagranie staje się zwykłym zapiskiem, a ten widok pamięta, gdzie ma stanąć jego
   * treść: miejsce przesuwa się razem z tym, co autor pisze, czekając. Gdy wyjdzie z tekstu wcześniej,
   * nic nie ginie: zapisek czeka w Zebranych jak każdy inny.
   */
  const [dictating, setDictating] = useState(false);
  const dictated = useRef<{ captureId: string; pos: number }[]>([]);
  const [awaiting, setAwaiting] = useState(0);
  // Przeładowana strona zapomniałaby, gdzie miało stanąć nagranie: dopóki na nie czeka, aplikacja zostaje.
  useHold(awaiting > 0);
  /** Ostatnia wstawka z nagrania, dla „Pokaż” w komunikacie. */
  const placed = useRef<[number, number] | null>(null);
  const dictationNotice = useRef<Notice | null>(null);
  useEffect(
    () =>
      editor.current?.watch((docChanged, mapPos, change) => {
        if (!docChanged) return;
        // Wczytana wersja (przywrócona, z innego urządzenia) wymienia naraz wszystko między wspólnym początkiem
        // a końcem. Miejsce w środku takiej wymiany przestało istnieć, a przeliczona pozycja wskazywałaby
        // przypadkowy punkt nowej treści: nagranie zostaje wtedy zwykłym zapiskiem w Zebranych.
        const kept = change.loaded ? dictated.current.filter((item) => !change.gone(item.pos)) : dictated.current;
        if (kept.length < dictated.current.length) {
          const lost = dictated.current.length - kept.length;
          dictated.current = kept;
          setAwaiting(kept.length);
          sync().notify({
            text:
              lost === 1
                ? "Wczytana wersja zmieniła miejsce, w którym miało stanąć nagranie. Przepisana treść będzie czekać w Zebranych."
                : "Wczytana wersja zmieniła miejsca, w których miały stanąć nagrania. Przepisana treść każdego będzie czekać w Zebranych.",
            action: { label: "Zebrane", run: () => go({ name: "inbox" }) },
          });
        }
        // To, co autor dopisze dokładnie w tym miejscu, czekając, zostaje za nagraniem: nagrał je wcześniej.
        for (const item of dictated.current) item.pos = mapPos(item.pos, -1);
        if (placed.current) placed.current = [mapPos(placed.current[0], 1), mapPos(placed.current[1], -1)];
      }),
    [],
  );

  /** Wstawia przepisane nagranie tam, gdzie czekało na nie miejsce. Fałsz znaczy: jeszcze nie teraz. */
  const placeDictation = useCallback(
    (item: { captureId: string; pos: number }, text: string): boolean => {
      const handle = editor.current;
      if (!handle) return false;
      const doc = latest.current;
      const at = Math.min(item.pos, doc.length);
      const piece = pieceAt(doc, at, text);
      const inbox = { label: "Zebrane", run: () => go({ name: "inbox" }) };
      if (doc.length + piece.insert.length > MAX_TEXT) {
        sync().notify({ text: "Ten tekst jest za długi, żeby wstawić do niego nagranie. Przepisana treść czeka w Zebranych.", action: inbox });
        return true;
      }
      // To, co autor napisał sam, zostaje własną wersją; nagranie dostaje następną, z opisem i własnym źródłem.
      // Gdy tej pierwszej nie da się zapisać, nagranie nie wchodzi do tekstu: inaczej słowa autora poszłyby
      // do historii jako przepisane, a zapisek zniknąłby z Zebranych przy tekście, którego serwer nie ma.
      if (!commit()) {
        sync().notify({ text: "Tego tekstu nie udało się teraz zapisać, więc przepisane nagranie czeka w Zebranych.", action: inbox });
        return true;
      }
      // Drugie nagranie podyktowane w tym samym miejscu staje za pierwszym, a nie przed nim.
      const order = dictated.current;
      const later = order.filter((other) => other.pos === at && order.indexOf(other) > order.indexOf(item));
      handle.insert(at, piece.insert);
      for (const other of later) other.pos = at + piece.insert.length;
      placed.current = [piece.from, piece.to];
      captureNote.current = "Wstawiono nagranie";
      // Bez zapisanej wersji zapisek zostaje w Zebranych (powód odmowy pokazał już `commit`), a wstawka schodzi
      // z edytora, poza historią cofania: inaczej treść byłaby i tu, i w Zebranych, a następny zapis autora
      // poszedłby do historii jako nagranie.
      if (!commit()) {
        captureNote.current = null;
        handle.retract(at, piece.insert.length);
        placed.current = null;
        return true;
      }
      if (!act("capture.filed", { captureId: item.captureId, workId })) return true;
      const notice: Notice = {
        text: "Nagranie przepisane i wstawione w tekst.",
        action: {
          label: "Pokaż",
          run: () => {
            if (placed.current) editor.current?.reveal(placed.current[0], placed.current[1]);
          },
        },
      };
      dictationNotice.current = notice;
      sync().notify(notice);
      return true;
    },
    [commit, workId],
  );

  // Stopka liczy zaznaczenie chwilę po tym, jak autor przestanie je zmieniać.
  // biome-ignore lint/correctness/useExhaustiveDependencies: nasłuch zakłada się od nowa dla każdego tekstu
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => {
      const text = editor.current?.selected() ?? "";
      setPicked(text.trim() ? { words: countWords(text), chars: countChars(text) } : null);
    };
    const stop = editor.current?.watch(() => {
      clearTimeout(timer);
      timer = setTimeout(count, SELECTION_COUNT_MS);
    });
    return () => {
      clearTimeout(timer);
      stop?.();
      setPicked(null);
    };
  }, [workId]);

  // Zapis przy wyjściu z utworu i gdy karta lub aplikacja znika z ekranu.
  useEffect(() => {
    const flush = () => {
      // Wyjście „wstecz” nie zdejmuje fokusu z pola tytułu, więc tytuł w trakcie wpisywania zapisuje się tutaj.
      saveTitle(false);
      commit();
      sync().persistNow();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    // Kopia biblioteki i wgranie plików chcą mieć w bibliotece także to, co jest dopiero w edytorze.
    const unlisten = onSaveRequest(() => {
      saveTitle(false);
      commit();
    });
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      unlisten();
      flush();
      // Po zapisie i po zmianie trasy: nowy wpis, w którym nic nie powstało, nie zostaje w bibliotece.
      setTimeout(() => dropIfUntouched(workId), 0);
    };
  }, [commit, saveTitle]);

  // Nowa wersja z innego urządzenia: wczytaj ją, chyba że tutaj są niezapisane zmiany.
  useEffect(() => {
    if (work.headRevisionId === base.current) return;
    if (seen.current.has(work.headRevisionId)) {
      // Biblioteka wróciła do wersji, którą ten edytor miał już za sobą: serwer nie przyjął tego, co stąd
      // wyszło. Treść zostaje na ekranie, a następny zapis oprze się na tym, co serwer naprawdę ma.
      base.current = work.headRevisionId;
      if (latest.current === committed.current && latest.current !== work.text) {
        refusedText.current = latest.current;
        setRefused(true);
      }
      committed.current = work.text;
      setDirty(latest.current !== work.text);
      return;
    }
    if (latest.current === committed.current) show(work.text, work.headRevisionId);
    else setIncoming(true);
  }, [work.headRevisionId, work.text, show]);

  // Przepisane nagranie staje w tekście. Ten efekt stoi za wczytaniem wersji z innego urządzenia: gdy jedno
  // i drugie przychodzi w tej samej aktualizacji biblioteki, wstawka trafia już do nowej treści i opiera się na niej.
  useEffect(() => {
    if (dictated.current.length === 0) return;
    const left: { captureId: string; pos: number }[] = [];
    for (const item of [...dictated.current]) {
      const capture = entryOf(library.captures, item.captureId);
      // Zapisek odłożony albo odrzucony gdzie indziej ma już swoje miejsce: tutaj nic się nie wstawia.
      if (!capture || capture.status === "filed" || capture.status === "discarded") continue;
      const inbox = { label: "Zebrane", run: () => go({ name: "inbox" }) };
      if (capture.status === "failed") sync().notify({ text: "Nagrania nie udało się przepisać. Czeka w Zebranych: tam spróbujesz ponownie.", action: inbox });
      else if (capture.status !== "ready") left.push(item);
      else if (!capture.text.trim()) sync().notify({ text: "W nagraniu nie było słów do przepisania. Czeka w Zebranych.", action: inbox });
      else if (!placeDictation(item, capture.text)) left.push(item);
    }
    dictated.current = left;
    setAwaiting(left.length);
  }, [library.captures, placeDictation]);

  // Odświeżanie napisu „zapisano … temu”.
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Porównanie wersji potrzebuje listy także wtedy, gdy panel historii jest schowany (wąski ekran).
  const history = useRevisions(work, panel === "history" || selectedRevision !== null, refresh);
  const shelves = useMemo(() => shelfViews(library), [library]);
  const shelf = useMemo(() => shelves.find((s) => s.name === work.shelf), [shelves, work.shelf]);
  // Cel ma tylko rozdział rękopisu książki; u notatki, wpisu dziennika i tekstu w teczce stopka go nie pokazuje.
  const goal = chapterGoalOf(work, shelf?.kind);
  // Odpowiedź Claude zachowana jako notatka zostaje przy tekście: w jego książce albo teczce. Dziennik to wpisy autora, więc tam autor wybiera miejsce sam.
  const keepTarget = useMemo<KeepTarget | null>(() => (shelf && shelf.kind !== "journal" ? { shelf: shelf.name, kind: shelf.kind } : null), [shelf]);
  const place = useMemo(() => placeOf(library, shelf, work), [library, shelf, work]);
  // Kartki i nagrania, z których powstał ten tekst; narzędzie „Źródło” pojawia się tylko, gdy są.
  const sources = useMemo(() => sourcesOf(library, workId), [library.captures, workId]);
  // Odnośniki do innych tekstów: edytor pyta, dokąd prowadzą, i dostaje nową funkcję, gdy biblioteka się zmienia.
  const targetOf = useCallback((id: string) => linkTarget(library.works, id), [library.works]);
  const follow = useCallback((id: string) => {
    // Biblioteka z tej chwili, nie z ostatniego rysowania: tekst mógł właśnie wrócić z kosza na innym urządzeniu.
    const target = linkTarget(sync().getState().library.works, id);
    if (target.state === "missing") sync().notify("Tego tekstu nie ma już w bibliotece: odnośnik prowadzi donikąd.");
    else if (target.state === "trashed") {
      sync().notify({ text: `„${titleOf(target.work)}” jest w koszu. Po przywróceniu odnośnik znów będzie do niego prowadził.`, action: { label: "Otwórz kosz", run: () => go({ name: "settings", section: "kosz" }) } });
    } else go({ name: "work", workId: id });
  }, []);
  /** Otwiera wybór tekstu dla odnośnika; przy porównaniu wersji najpierw wraca edytor, do którego odnośnik trafi. */
  const pickLink = useCallback(() => {
    // W kodzie odnośnik byłby zwykłym tekstem: autor dowiaduje się o tym, zanim zacznie wybierać.
    const refusal = editor.current?.linkRefusal();
    if (refusal) return sync().notify(refusal);
    setSelectedRevision(null);
    setDialog("link");
  }, []);
  // Obraz w tekście: wybór pliku albo aparat; samo wstawianie robi `ImageInsert`.
  const images = useRef<ImageInsertHandle>(null);
  const pickImage = useCallback((camera = false) => {
    setSelectedRevision(null);
    images.current?.pick(camera);
  }, []);
  /** Aparat jako osobna pozycja menu tylko tam, gdzie się go trzyma w ręku: na komputerze otwierałby to samo okno co wybór pliku. */
  const handheld = useMemo(() => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches, []);
  // Uwagi na marginesie liczy edytor; narzędzie z ich listą jest w pasku, dopóki tekst ma choć jedną
  // albo dopóki jego panel jest otwarty (ostatnia uwaga mogła właśnie zniknąć).
  const [noteCount, setNoteCount] = useState(() => markupOf(work.text).notes.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: nasłuch zakłada się od nowa dla każdego tekstu
  useEffect(
    () =>
      editor.current?.watch((docChanged) => {
        if (docChanged) setNoteCount(editor.current?.markup().notes.length ?? 0);
      }),
    [workId],
  );
  const hasNotes = noteCount > 0 || panel === "notes";
  const tools = useMemo(() => [...TOOLS, ...(hasNotes ? [NOTES_TOOL] : []), ...(sources.length > 0 ? [SOURCE_TOOL] : [])], [sources.length, hasNotes]);
  // Oryginał mógł odejść do innego tekstu na drugim urządzeniu: panel bez niczego w środku nie zostaje otwarty.
  useEffect(() => {
    if (panel === "source" && sources.length === 0) setPanel(null);
  }, [panel, sources.length]);
  const focus = shell.focus;
  const shelfRoute: Route = shelf ? { name: "shelf", shelf: shelf.name } : { name: "home" };
  /**
   * Lista, z której autor otworzył ten tekst, o ile leży w historii tuż pod nim: powrót do niej cofa historię,
   * więc lista stoi tam, gdzie została (`lib/visit.ts`). Strzałka „wróć” bierze każdą listę z tym tekstem, także
   * wspólną dla wszystkich dzienników i przegląd okresu; odnośnik z nazwą zbioru tylko taką, która jest tym zbiorem.
   */
  const listBehind = (named: boolean): Route => {
    const from = cameFrom();
    if (!shelf || !from || (from.name !== "shelf" && from.name !== "journal")) return shelfRoute;
    if (from.name === "shelf") return from.shelf === shelf.name && !(named && from.review) ? from : shelfRoute;
    if (shelf.kind !== "journal") return shelfRoute;
    return named && (from.review || shelves.filter((s) => s.kind === "journal").length > 1) ? shelfRoute : from;
  };

  const update = (patch: { date?: string | null }) => act("work.updated", { workId, ...patch });

  /**
   * Podział tekstu, wycięcie fragmentu i dołączenie innego tekstu (`lib/moves.ts`, okna w `TextMoves.tsx`).
   * Ten widok daje im tylko to, co trzyma sam: treść edytora i jej zapis.
   */
  const [move, setMove] = useState<MoveKind | null>(null);
  /** Treść otwarta w widoku do czytania: taka, jaka była w edytorze w chwili otwarcia. */
  const [reading, setReading] = useState<string | null>(null);
  /** Otwarta ściąga Markdownu i skrótów. */
  const [cheatsheet, setCheatsheet] = useState(false);
  const moveSession: MoveSession = {
    workId,
    editor,
    text: () => latest.current,
    settle: () => {
      saveTitle(false);
      // Tego, czego biblioteka nie przyjmie, nie ma co zapisywać przed podziałem: podział jest właśnie po to.
      if (latest.current.length > MAX_TEXT || latest.current === refusedText.current) return true;
      return commit();
    },
    rewrite: (text, note) => {
      // Poza historią cofania: „cofnij” nie przywraca tu treści, która jest już w innym tekście.
      editor.current?.setText(text);
      latest.current = text;
      moveNotes.current = [...moveNotes.current, note];
      dropStyleMarks();
      setWords(countWords(text));
      setChars(countChars(text));
      setTooLong(text.length > MAX_TEXT);
      setDirty(text !== committed.current);
      return commit(true);
    },
    blocked: incoming ? "Na innym urządzeniu zapisano nowszą wersję tego tekstu. Najpierw wybierz nad tekstem, która zostaje." : null,
  };
  const startMove = (kind: MoveKind) => {
    // Przy porównaniu wersji edytor jest schowany: autor ma widzieć tekst, który dzieli.
    setSelectedRevision(null);
    const refusal = moveRefusal(kind, moveSession, shelf?.kind === "book");
    if (refusal) sync().notify(refusal);
    else setMove(kind);
  };

  const takeIncoming = () => {
    if (latest.current === committed.current) return show(work.text, work.headRevisionId);
    // Najpierw treść z edytora staje się wersją — na wierzchu tamtej, bo autor właśnie rozstrzyga między
    // nimi — a dopiero potem wraca tamta. Obie zostają w historii.
    base.current = work.headRevisionId;
    if (!commit(true)) return;
    const revisionId = newId();
    const reason = sync().dispatch("work.revised", { workId, revisionId, baseRevisionId: base.current, text: work.text, origin: "restore", note: "Wczytano wersję z innego urządzenia" });
    if (reason) sync().notify(reason);
    else show(work.text, revisionId);
  };

  const keepMine = () => {
    // Treść z edytora ma zostać nowszą także wtedy, gdy autor cofnął w niej wszystko do ostatniego zapisu.
    if (latest.current === committed.current) committed.current = work.text;
    if (latest.current === committed.current) show(work.text, work.headRevisionId);
    else commit(true);
  };

  const toggle = (name: PanelName) => {
    dropStyleMarks();
    setPanel((current) => (current === name ? null : name));
    setSelectedRevision(null);
  };

  // Panel obok tekstu zwęża pasek narzędzi: przycisk otwartego narzędzia ma zostać na widoku.
  useEffect(() => {
    if (panel) toolsNav.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [panel]);

  const setFocus = shell.setFocus;
  /** Treść z edytora w tej chwili: bywa nowsza niż ostatnia zapisana wersja. */
  const readLatest = useCallback(() => latest.current, []);
  // Rozmowa z Claude o tym tekście należy do widoku, nie do panelu: zamknięcie panelu jej nie kończy.
  const talk = useAskTalk(
    workId,
    readLatest,
    panel === "ask",
    useCallback(() => {
      dropStyleMarks();
      setFocus(false);
      setPanel("ask");
      setSelectedRevision(null);
    }, [dropStyleMarks, setFocus]),
  );

  const enterFocus = () => {
    setPanel(null);
    setSelectedRevision(null);
    setFocus(true);
    editor.current?.focus();
  };

  // Escape wychodzi z trybu skupienia.
  useEffect(() => {
    if (!focus) return;
    const onKey = (event: KeyboardEvent) => {
      // Escape przy otwartym pasku „znajdź i zamień” zamyka pasek, nie tryb skupienia. Nasłuch stoi przed
      // edytorem, bo ten zużywa klawisz także wtedy, gdy tylko zwija zaznaczenie do kursora.
      if (event.key === "Escape" && !editor.current?.searchOpen()) setFocus(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [focus, setFocus]);

  /** Złożona proza bez narzędzi edytora i czytanie na głos; widok dostaje to, co jest w edytorze. */
  const openReading = () => {
    saveTitle(false);
    setReading(editor.current?.getText() ?? latest.current);
  };
  /** Plik powstaje z tego, co jest w edytorze, więc najpierw staje się to wersją. */
  const openDownload = () => {
    saveTitle(false);
    commit();
    setDialog("download");
  };
  const startDictating = () => {
    setSelectedRevision(null);
    setDictating(true);
  };

  const trash = () => {
    saveTitle(true);
    commit();
    // Kosz nie pokazuje tekstu, w którym nic nie powstało, więc komunikat nie obiecuje jego przywrócenia.
    const blank = isBlankWork(entryOf(sync().getState().library.works, workId) ?? work);
    if (!act("work.trashed", { workId })) return;
    sync().notify(blank ? "Pusty tekst został usunięty." : `„${work.title || "Bez tytułu"}” jest w koszu. Przywrócisz go w Ustawieniach.`);
    goBackTo(listBehind(false));
  };

  // Polecenia ze skrótami (`lib/keys.ts`): wszystko, co ten widok umie zrobić z klawiatury. Ctrl/⌘S w przeglądarce
  // zapisuje stronę do pliku; tutaj zapisuje wersję, a pod otwartym oknem nie robi nic, bo okno ma własne pola
  // i własny przycisk zapisu.
  const keys = useKeys();
  const hint = (id: CommandId) => keyHint(id, keys);
  const formatNow = (kind: FormatKind) => {
    const refusal = editor.current?.format(kind);
    if (refusal) sync().notify(refusal);
  };
  const openTool = (tool: Tool) => {
    if (!tools.includes(tool)) return sync().notify(`Narzędzia „${tool.label}” nie ma przy tym tekście.`);
    // W trybie skupienia panel nie ma gdzie stanąć.
    if (focus) setFocus(false);
    toggle(tool.name);
  };
  const stepTo = (target: Work | undefined) => {
    if (target) go({ name: "work", workId: target.id });
  };
  useCommands({
    bold: () => formatNow("bold"),
    italic: () => formatNow("italic"),
    note: () => formatNow("note"),
    heading: () => formatNow("heading"),
    quote: () => formatNow("quote"),
    list: () => formatNow("list"),
    scene: () => formatNow("scene"),
    footnote: () => formatNow("footnote"),
    link: pickLink,
    image: () => pickImage(),
    follow: () => editor.current?.follow() ?? false,
    save: saveVersion,
    focus: () => (focus ? setFocus(false) : enterFocus()),
    reading: openReading,
    details: () => setDialog("details"),
    // Bez przepisywania na serwerze nagranie nie stałoby się tekstem: polecenia wtedy nie ma, jak pozycji w menu.
    ...(info?.transcription.available ? { dictate: startDictating } : {}),
    previous: () => stepTo(place.previous),
    next: () => stepTo(place.next),
    move: () => setDialog("move"),
    download: openDownload,
    trash,
    ...Object.fromEntries([...TOOLS, NOTES_TOOL, SOURCE_TOOL].map((tool) => [tool.command, () => openTool(tool)])),
  });

  // Kopia nieprzyjętej wersji, którą synchronizacja odłożyła do Zebranych.
  const rescued = refused && Object.values(library.captures).some((capture) => capture.status === "ready" && capture.text === refusedText.current?.trim());

  const status = tooLong
    ? "Tekst jest za długi i nie zapisuje się"
    : refused && dirty
      ? "Ta wersja nie jest zapisana"
      : dirty
        ? "Piszesz… zapis za chwilę"
        : link === "online"
          ? pendingCount > 0
            ? "Wysyłam na serwer…"
            : `Zapisano ${formatRelative(work.updatedAt)}`
          : "Zapisano na tym urządzeniu";

  const step = (target: Work | undefined, label: string, Icon: typeof ChevronLeft) => (
    <Tooltip>
      <TooltipTrigger asChild>
        {target ? (
          <Button asChild variant="ghost" size="icon-sm">
            <a href={href({ name: "work", workId: target.id })} aria-label={`${label}: ${target.title || "Bez tytułu"}`}>
              <Icon />
            </a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" disabled aria-label={label}>
            <Icon />
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{target ? `${label}: ${target.title || "Bez tytułu"}` : label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className={cn("flex h-full min-h-0", focus && "focus-mode")}>
      <section className="relative flex min-w-0 flex-1 flex-col">
        {focus ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-end gap-1 p-2 safe-top">
            <FullscreenButton />
            {/* Na szerokim ekranie przycisk stoi na marginesie obok kolumny tekstu. Na wąskim tekst przewija się
                pod nim, więc dostaje tło, inaczej litery nachodzą na litery. */}
            <Button variant="ghost" size="sm" className="pointer-events-auto text-muted-foreground opacity-60 hover:opacity-100 focus-visible:opacity-100 max-md:bg-background/90 max-md:opacity-100" onClick={() => setFocus(false)}>
              <Minimize2 data-icon="inline-start" /> Wyjdź ze skupienia
            </Button>
          </div>
        ) : (
          <header className="@container border-b bg-background safe-top">
            <div className="flex h-12 items-center gap-1 pr-2 pl-1 md:pl-4">
              <Button asChild variant="ghost" size="icon" className="shrink-0 md:hidden">
                <a href={href(shelfRoute)} aria-label={`Wróć: ${work.shelf}`} onClick={(event) => backOnClick(listBehind(false))(event)}>
                  <ArrowLeft />
                </a>
              </Button>
              <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm" aria-label="Położenie tekstu">
                <a href={href(shelfRoute)} onClick={(event) => backOnClick(listBehind(true))(event)} className={cn("flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground", place.chapters && "max-md:hidden")}>
                  {shelf && <ShelfMark shelf={shelf} />}
                  <span className="truncate">{work.shelf}</span>
                </a>
                {place.chapters ? (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-ink-3 max-md:hidden" aria-hidden />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="shrink-0 gap-1 px-1.5 text-sm font-medium">
                          Rozdział {place.number} z {place.chapters.length} <ChevronDown className="size-3 opacity-60" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="max-h-[60dvh] w-72">
                        {place.items.map((item) =>
                          item.type === "part" ? (
                            <DropdownMenuLabel key={item.id} className="text-xs tracking-wide uppercase">
                              {item.title}
                            </DropdownMenuLabel>
                          ) : (
                            <DropdownMenuItem key={item.work.id} onSelect={() => go({ name: "work", workId: item.work.id })}>
                              <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{item.number}</span>
                              <span className="min-w-0 flex-1 truncate">{item.work.title || "Bez tytułu"}</span>
                              {item.work.id === work.id && <Check className="ml-auto" />}
                            </DropdownMenuItem>
                          ),
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                ) : place.label ? (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-ink-3" aria-hidden />
                    <span className="shrink-0 px-1 text-muted-foreground">{place.label}</span>
                  </>
                ) : null}
              </nav>
              {place.siblings && (
                <div className="flex shrink-0 items-center">
                  {step(place.previous, place.previousLabel, ChevronLeft)}
                  {step(place.next, place.nextLabel, ChevronRight)}
                </div>
              )}
              <StatusMenu work={work} compact dense />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Więcej działań">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  // Szerokość z treści: pozycja ze skrótem obok nazwy nie łamie się na dwa wiersze.
                  className="w-auto max-w-[calc(100vw-1.5rem)] min-w-56"
                  onCloseAutoFocus={(event) => {
                    // Fokus idzie do paska wyszukiwania w edytorze, nie z powrotem na przycisk menu.
                    if (!wantSearch.current) return;
                    wantSearch.current = false;
                    event.preventDefault();
                    editor.current?.openSearch();
                  }}
                >
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("details", keys)} onSelect={() => setDialog("details")}>
                    <Info /> Szczegóły tekstu
                    {hint("details") && <DropdownMenuShortcut>{hint("details")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("move", keys)} onSelect={() => setDialog("move")}>
                    <FolderInput /> Przenieś do…
                    {hint("move") && <DropdownMenuShortcut>{hint("move")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("focus", keys)} onSelect={enterFocus}>
                    <Maximize2 /> Tryb skupienia
                    {hint("focus") && <DropdownMenuShortcut>{hint("focus")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("reading", keys)} onSelect={openReading}>
                    <BookOpenText /> Widok do czytania
                    {hint("reading") && <DropdownMenuShortcut>{hint("reading")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    aria-keyshortcuts={applePlatform() ? "Meta+F" : "Control+F"}
                    onSelect={() => {
                      setSelectedRevision(null);
                      wantSearch.current = true;
                    }}
                  >
                    <Replace /> Znajdź i zamień
                    <DropdownMenuShortcut>{shortcut("F")}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("save", keys)} onSelect={saveVersion}>
                    <Save /> Zapisz wersję
                    {hint("save") && <DropdownMenuShortcut>{hint("save")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  {/* Bez przepisywania na serwerze nagranie nie stałoby się tekstem: zostaje wtedy zwykły zapisek. */}
                  {info?.transcription.available && (
                    <DropdownMenuItem aria-keyshortcuts={ariaKeys("dictate", keys)} onSelect={startDictating}>
                      <Mic /> Dyktuj do tekstu
                      {hint("dictate") && <DropdownMenuShortcut>{hint("dictate")}</DropdownMenuShortcut>}
                    </DropdownMenuItem>
                  )}
                  {/* Wstawki do treści mają własny blok menu. */}
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("link", keys)} onSelect={pickLink}>
                    <Link2 /> Wstaw odnośnik do tekstu
                    {hint("link") && <DropdownMenuShortcut>{hint("link")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("image", keys)} onSelect={() => pickImage()}>
                    <ImagePlus /> Wstaw obraz
                    {hint("image") && <DropdownMenuShortcut>{hint("image")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  {handheld && (
                    <DropdownMenuItem onSelect={() => pickImage(true)}>
                      <Camera /> Wstaw zdjęcie z aparatu
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("download", keys)} onSelect={openDownload}>
                    <Download /> Pobierz jako plik
                    {hint("download") && <DropdownMenuShortcut>{hint("download")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <MoveMenuItems editor={editor} book={shelf?.kind === "book"} onPick={startMove} />
                  <DropdownMenuSeparator />
                  <CheatsheetMenuItem onSelect={() => setCheatsheet(true)} />
                  <DropdownMenuSeparator />
                  <DropdownMenuItem aria-keyshortcuts={ariaKeys("trash", keys)} onSelect={trash}>
                    <Trash2 /> Do kosza
                    {hint("trash") && <DropdownMenuShortcut>{hint("trash")}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 px-2 md:px-4">
              <input
                className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 font-serif text-xl font-semibold placeholder:text-ink-3 hover:bg-muted focus:bg-muted focus:outline-none md:text-2xl"
                value={titleDraft ?? work.title}
                placeholder="Tytuł"
                aria-label="Tytuł tekstu"
                maxLength={300}
                onChange={(event) => {
                  if (typedTitle.current === null) titleBefore.current = work.title;
                  typedTitle.current = event.target.value;
                  setTitleDraft(event.target.value);
                }}
                onBlur={() => saveTitle(true)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                    editor.current?.focus();
                  }
                }}
              />
              {(shelf?.kind === "journal" || work.date) && (
                <EntryDate value={work.date} onCommit={(date) => update({ date })} />
              )}
              {(work.time || work.place) && (
                <button type="button" className="hidden max-w-56 shrink-0 truncate rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted @xl:block" onClick={() => setDialog("details")} title="Godzina i miejsce pisania — kliknij, żeby zmienić">
                  {[work.time, work.place].filter(Boolean).join(" · ")}
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 px-2 pt-1 pb-2 md:px-4">
              <nav ref={toolsNav} className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto" aria-label="Narzędzia">
                {tools.map((tool) => (
                  <Button key={tool.name} variant={panel === tool.name ? "secondary" : "ghost"} size="sm" aria-pressed={panel === tool.name} onClick={() => toggle(tool.name)} title={hint(tool.command) || undefined} className={cn("shrink-0", panel !== tool.name && "text-muted-foreground")}>
                    <tool.icon data-icon="inline-start" /> {tool.label}
                  </Button>
                ))}
              </nav>
              {/* Pasek stoi obok narzędzi, gdy nagłówek jest dość szeroki; inaczej chowa się pod przyciskiem. */}
              {/* Przy porównaniu wersji edytor jest schowany: pasek zmieniałby tekst, którego autor nie widzi. */}
              {!selectedRevision && <FormatBar editor={editor} onLink={pickLink} onImage={pickImage} className="hidden shrink-0 @4xl:flex" />}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={formatOpen ? "secondary" : "ghost"}
                    size="icon-sm"
                    className={cn("shrink-0 @4xl:hidden", !formatOpen && "text-muted-foreground")}
                    aria-label="Formatowanie"
                    aria-pressed={formatOpen}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      localStorage.setItem(FORMAT_KEY, formatOpen ? "0" : "1");
                      setFormatOpen(!formatOpen);
                    }}
                  >
                    <Type />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Formatowanie</TooltipContent>
              </Tooltip>
            </div>
            {formatOpen && !selectedRevision && <FormatBar editor={editor} onLink={pickLink} onImage={pickImage} stacked className="border-t px-2 py-1 @4xl:hidden md:px-4" />}
          </header>
        )}

        {find && !focus && (
          <div className="flex shrink-0 items-center gap-1 border-b bg-muted/60 py-1 pr-1.5 pl-3 text-sm md:pl-5" role="search" aria-label="Szukane w tym tekście" data-testid="find-bar">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <a href={href({ name: "search", query: find })} onClick={backOnClick({ name: "search", query: find })} className="min-w-0 truncate rounded px-1 font-medium hover:bg-accent" title="Wróć do wyników wyszukiwania">
              {find}
            </a>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-live="polite" data-testid="find-count">
              {hitCount === 0 ? "brak w treści" : activeHit >= 0 ? `${activeHit + 1} z ${hitCount}` : plural(hitCount, "trafienie", "trafienia", "trafień")}
            </span>
            <span className="flex-1" />
            <Button variant="ghost" size="icon-sm" disabled={hitCount === 0} onClick={() => stepHit(-1)} aria-label="Poprzednie trafienie">
              <ChevronLeft className="rotate-90" />
            </Button>
            <Button variant="ghost" size="icon-sm" disabled={hitCount === 0} onClick={() => stepHit(1)} aria-label="Następne trafienie">
              <ChevronRight className="rotate-90" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => replaceRoute({ name: "work", workId })} aria-label="Zdejmij wyróżnienia szukanych słów">
              <X />
            </Button>
          </div>
        )}

        {work.conflict && (
          <Banner>
            <span>Ten tekst zapisano równolegle na dwóch urządzeniach. Obie wersje są w historii — nic nie przepadło.</span>
            <button
              type="button"
              className="btn"
              onClick={() => {
                // Jak przy wyborze wersji z listy: to, co autor właśnie napisał, najpierw staje się wersją.
                commit();
                setFocus(false);
                // Na węższym ekranie panel zasłoniłby porównanie, o które autor prosi.
                setPanel(window.matchMedia("(max-width: 1279px)").matches ? null : "history");
                setSelectedRevision(work.conflict?.otherRevisionId ?? null);
              }}
            >
              Pokaż drugą wersję
            </button>
            <button type="button" className="btn" onClick={() => act("work.conflict-resolved", { workId })}>
              Zostaw bieżącą
            </button>
          </Banner>
        )}
        {incoming && (
          <Banner>
            <span>Na innym urządzeniu zapisano nowszą wersję, a tutaj masz niezapisane zmiany.</span>
            <button type="button" className="btn" onClick={takeIncoming}>
              Wczytaj tamtą
            </button>
            <button type="button" className="btn" onClick={keepMine}>
              Zapisz moją jako nowszą
            </button>
          </Banner>
        )}
        {refused && dirty && (
          <Banner>
            <span>
              Serwer nie przyjął tej wersji tekstu{rescued ? "; jej kopia czeka w Zebranych" : ""}. To, co widzisz, zostaje w edytorze, a następna zmiana zapisze się jako nowa wersja.
            </span>
            <button type="button" className="btn" onClick={() => commit(true)}>
              Zapisz ponownie
            </button>
          </Banner>
        )}
        {tooLong && (
          <Banner>
            <span>
              Ten tekst jest za długi, żeby go zapisać: ma ponad {formatNumber(MAX_TEXT)} znaków. Podziel go na mniejsze teksty — dopóki tego nie zrobisz, zmiany zostają tylko w tym oknie.
            </span>
            <button type="button" className="btn" onClick={() => startMove("split")}>
              Podziel w miejscu kursora
            </button>
          </Banner>
        )}

        <div className="relative min-h-0 flex-1">
          <div className={`h-full ${selectedRevision ? "hidden" : ""}`}>
            <Editor ref={editor} docKey={work.id} initialText={work.text} onChange={onChange} initialSpot={initialSpot} onSpot={onSpot} linkTarget={targetOf} onFollow={follow} />
          </div>
          {selectedRevision && (
            <div className="absolute inset-0 bg-background">
              <RevisionDiff
                work={work}
                revisions={history.revisions}
                revisionId={selectedRevision}
                currentText={latest.current}
                onBack={() => setSelectedRevision(null)}
                onLabeled={() => setTimeout(() => setRefresh((n) => n + 1), 800)}
                // Wybór wersji najpierw zapisuje treść edytora. Gdy to się nie udało (odmowa serwera, za długi tekst),
                // przywrócona wersja zajęłaby miejsce jedynego egzemplarza.
                blocked={dirty ? "To, co jest teraz w edytorze, nie zapisało się. Przywrócenie tej wersji by to skasowało." : null}
                onRestored={(text, revisionId) => {
                  show(text, revisionId);
                  setSelectedRevision(null);
                }}
              />
            </div>
          )}
        </div>

        <footer className={cn("flex items-center justify-between gap-3 px-4 py-1.5 text-xs text-ink-3 safe-bottom", focus ? "opacity-70" : "border-t bg-background")}>
          {/* Z limitem stopka może zająć dwa wiersze: długie liczby na wąskim telefonie schodzą niżej, zamiast znikać za wielokropkiem. */}
          <span className={cn("min-w-0 tabular-nums", (work.limit || goal !== undefined) && !picked ? "leading-snug" : "truncate")} title="Strona znormalizowana to 1800 znaków ze spacjami." data-testid="counts">
            {picked ? (
              <>
                Zaznaczono: {formatNumber(picked.words)} {pluralForm(picked.words, "słowo", "słowa", "słów")} · {formatNumber(picked.chars)} {pluralForm(picked.chars, "znak", "znaki", "znaków")}
              </>
            ) : goal !== undefined ? (
              // Rozdział z celem: jedna linia postępu, także wtedy, gdy tekst ma i cel, i limit.
              <ChapterMeter goal={goal} limit={work.limit} words={words} chars={chars} pages={pagesOf(chars)} />
            ) : work.limit ? (
              <>
                <LimitMeter limit={work.limit} words={words} chars={chars} />
                {/* Pozostałe liczniki: obok limitu stoją tylko tam, gdzie jest na nie miejsce. */}
                <span className="max-sm:hidden">
                  {work.limit.unit !== "words" && (
                    <>
                      {" "}
                      · {formatNumber(words)} {pluralForm(words, "słowo", "słowa", "słów")}
                    </>
                  )}
                  {work.limit.unit === "words" && (
                    <>
                      {" "}
                      · {formatNumber(chars)} {pluralForm(chars, "znak", "znaki", "znaków")}
                    </>
                  )}
                  {pagesOf(chars) && <> · {pagesOf(chars)}</>}
                </span>
              </>
            ) : (
              <>
                {formatNumber(words)} {pluralForm(words, "słowo", "słowa", "słów")}
                <span className="max-sm:hidden">
                  {" "}
                  · {formatNumber(chars)} {pluralForm(chars, "znak", "znaki", "znaków")}
                </span>
                {pagesOf(chars) && <> · {pagesOf(chars)}</>}
              </>
            )}
          </span>
          {/* Czytnik ekranu słyszy o przekroczeniu raz, gdy do niego dojdzie, a nie przy każdym kolejnym znaku. */}
          <span className="sr-only" role="status">
            {work.limit && limitState(work.limit, { words, chars }).over > 0 ? "Tekst przekroczył ustawiony limit długości." : goal !== undefined && words >= goal ? "Rozdział osiągnął swój cel." : ""}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5" aria-live="polite">
            {link !== "online" && <CloudOff className="size-3.5" aria-hidden />}
            {awaiting > 0 ? (link === "online" ? "Przepisuję nagranie…" : "Nagranie czeka na połączenie") : status}
          </span>
        </footer>
      </section>

      {panel === "history" && (
        <HistoryPanel
          work={work}
          revisions={history.revisions}
          error={history.error}
          selected={selectedRevision}
          onSelect={(id) => {
            commit();
            setSelectedRevision(id);
            // Na węższym ekranie panel zasłania porównanie, więc po wyborze go chowamy.
            if (id && window.matchMedia("(max-width: 1279px)").matches) setPanel(null);
          }}
          onClose={() => {
            setPanel(null);
            setSelectedRevision(null);
          }}
        />
      )}
      {panel === "proofread" && (
        <ProofreadPanel
          work={work}
          editor={editor}
          onClose={() => setPanel(null)}
          onApplied={(count) => {
            aiFixes.current += count;
          }}
        />
      )}
      {panel === "dictionary" && <DictionaryPanel work={work} editor={editor} onClose={() => setPanel(null)} />}
      {panel === "coherence" && <CoherencePanel work={work} editor={editor} onClose={() => setPanel(null)} />}
      {panel === "ask" && <AskPanel work={work} editor={editor} talk={talk} keepTarget={keepTarget} onClose={() => setPanel(null)} />}
      {panel === "style" && (
        <StylePanel
          work={work}
          editor={editor}
          onClose={() => setPanel(null)}
          onLeave={() => {
            styleMarks.current = true;
            setPanel(null);
          }}
        />
      )}
      {panel === "source" && sources.length > 0 && <SourcePanel sources={sources} editor={editor} onClose={() => setPanel(null)} />}
      {panel === "beside" && <BesidePanel work={work} shelf={shelf} neighbours={place} onClose={() => setPanel(null)} />}
      {panel === "notes" && <NotesPanel editor={editor} onClose={() => setPanel(null)} />}

      {dictating && (
        <CaptureSheet
          onClose={() => setDictating(false)}
          dictate={{
            workId,
            onAdded: (captureId) => {
              dictated.current = [...dictated.current, { captureId, pos: editor.current?.cursor() ?? latest.current.length }];
              setAwaiting(dictated.current.length);
            },
          }}
        />
      )}
      {move && <MoveDialogs kind={move} session={moveSession} work={work} shelf={shelf} onClose={() => setMove(null)} />}
      {reading !== null && <ReadingView work={work} text={reading} onClose={() => setReading(null)} />}
      {cheatsheet && <Cheatsheet onClose={() => setCheatsheet(false)} />}
      {dialog === "details" && <DetailsDialog work={work} shelf={shelf} currentText={readLatest} onClose={() => setDialog(null)} />}
      {/* Pola wyboru pliku dla obrazu w tekście: niewidoczne, otwiera je menu albo pasek. */}
      <ImageInsert ref={images} editor={editor} />
      {dialog === "link" && (
        <LinkPicker
          library={library}
          exclude={workId}
          onClose={() => setDialog(null)}
          onPick={(target) => {
            const refusal = editor.current?.insertLink(target.id, titleOf(target));
            if (refusal) sync().notify(refusal);
            setDialog(null);
          }}
          onPicked={() => editor.current?.focus()}
        />
      )}
      {dialog === "download" && <CompileDialog target={{ kind: "work", work, text: latest.current, ...(shelf?.meta?.author ? { author: shelf.meta.author } : {}) }} onClose={() => setDialog(null)} />}
      {naming && (
        <NameVersionDialog
          onClose={() => setNaming(null)}
          onSave={(label) => {
            if (!act("revision.labeled", { workId, revisionId: naming, label })) return;
            setNaming(null);
            sync().notify(`Wersja ma nazwę „${label}”. Znajdziesz ją w historii.`);
            // Lista wersji przychodzi z serwera: odświeża się, gdy zdarzenie zdąży tam dotrzeć.
            setTimeout(() => setRefresh((n) => n + 1), 800);
          }}
        />
      )}
      {dialog === "move" && (
        <MoveDialog
          count={1}
          from={work.shelf}
          onClose={() => setDialog(null)}
          onMove={(target) => {
            if (moveWorks([workId], target)) sync().notify(`Przeniesiono do „${target}”.`);
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

interface Place {
  /** Rozdziały książki, gdy tekst jest rozdziałem rękopisu. */
  chapters: Work[] | null;
  items: ReturnType<typeof manuscript>["items"];
  number: number;
  /** Opis miejsca, gdy tekst nie jest rozdziałem (notatka, odłożony fragment). */
  label: string | null;
  siblings: boolean;
  previous: Work | undefined;
  next: Work | undefined;
  previousLabel: string;
  nextLabel: string;
}

/** Gdzie tekst leży w swoim zbiorze i co jest przed nim i po nim. */
function placeOf(library: Parameters<typeof manuscript>[0], shelf: ShelfView | undefined, work: Work): Place {
  const none: Place = { chapters: null, items: [], number: 0, label: null, siblings: false, previous: undefined, next: undefined, previousLabel: "", nextLabel: "" };
  if (!shelf) return none;
  if (shelf.kind === "book") {
    const book = manuscript(library, shelf.name);
    const index = book.chapters.findIndex((w) => w.id === work.id);
    if (index < 0) return { ...none, label: ROLE_LABEL[work.role ?? "note"] };
    return { ...none, chapters: book.chapters, items: book.items, number: index + 1, siblings: true, previous: book.chapters[index - 1], next: book.chapters[index + 1], previousLabel: "Poprzedni rozdział", nextLabel: "Następny rozdział" };
  }
  if (shelf.kind === "journal" && work.date) {
    const dated = shelf.works.filter((w) => w.date !== null).sort(byEntryTime);
    const index = dated.findIndex((w) => w.id === work.id);
    return { ...none, siblings: dated.length > 1, previous: dated[index - 1], next: dated[index + 1], previousLabel: "Wcześniejszy wpis", nextLabel: "Późniejszy wpis" };
  }
  return none;
}

const ROLES: WorkRole[] = ["manuscript", "note", "cut"];

/** Granice pola daty: rok ma cztery cyfry. */
const MIN_DATE = "1000-01-01";
const MAX_DATE = "9999-12-31";

/** Ile używanych miejsc mieści menu przy polu „Miejsce”; do dalszych prowadzi wpisanie fragmentu nazwy. */
const OFFERED_PLACES = 8;

/**
 * Wartość pola daty, którą wolno zapisać: `null`, gdy autor pole wyczyścił, a `undefined`, gdy przeglądarka
 * uznaje wpis za błędny albo niedokończony. Przy wpisywaniu roku z klawiatury przeglądarka podaje po drodze
 * daty z roku 2, 20 i 202; tekst datowany na taki rok psuje statystyki.
 */
function dateFrom(field: HTMLInputElement): string | null | undefined {
  if (!field.validity.valid) return undefined;
  if (field.value === "") return null;
  return isIsoDate(field.value) && field.value >= MIN_DATE && field.value <= MAX_DATE ? field.value : undefined;
}

/**
 * Data wpisu w nagłówku. Zapisuje się dopiero, gdy autor opuści pole albo zatwierdzi je Enterem:
 * w trakcie wpisywania pole przechodzi przez daty, których autor nie miał na myśli.
 */
function EntryDate({ value, onCommit }: { value: string | null; onCommit(date: string | null): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  /** Ostatnia poprawna wartość wpisana w pole i jeszcze niezapisana. */
  const typed = useRef<string | null | undefined>(undefined);
  const stored = useRef(value);
  stored.current = value;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const save = useCallback(() => {
    const next = typed.current;
    typed.current = undefined;
    if (next !== undefined && next !== stored.current) commitRef.current(next);
  }, []);
  // Wyjście „wstecz” nie zdejmuje fokusu z pola, a po wyborze dnia z kalendarza kursor w nim zostaje:
  // data zapisuje się także wtedy, gdy znika pole albo cała aplikacja, tak jak tytuł w trakcie wpisywania.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") save();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [save]);
  return (
    // Najmniejsza szerokość: na iPhonie puste pole daty nie ma żadnej treści i bez niej kurczy się do samych
    // odstępów, czyli do miejsca, w które nie da się trafić palcem.
    <input
      type="date"
      aria-label="Data wpisu"
      className="h-8 min-w-20 shrink-0 rounded-md bg-transparent px-2 text-sm text-muted-foreground hover:bg-muted focus:bg-muted focus:outline-none pointer-coarse:text-base"
      min={MIN_DATE}
      max={MAX_DATE}
      value={draft ?? value ?? ""}
      onChange={(event) => {
        typed.current = dateFrom(event.target);
        setDraft(event.target.value);
      }}
      onBlur={() => {
        save();
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") save();
      }}
    />
  );
}

/** Etykiety z pola rozdzielonego przecinkami: bez znaku `#`, bez pustych i bez powtórzeń. */
const tagsFrom = (field: string) => [...new Set(field.split(",").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))];

/**
 * Pole szczegółów, które pokazuje wartość z biblioteki, dopóki autor go nie ruszy: propozycja Claude ma stać obok
 * obecnej wartości, także tej, którą inne urządzenie wpisało już po otwarciu okna. Pole przywrócone znak w znak
 * do tego, co autor miał przed sobą, zaczynając (`from`), znów idzie za biblioteką. Zmianą autora jest wartość inna
 * niż `from` i inna niż obecna w bibliotece: pole ruszone i przywrócone nie nadpisuje tego, co w tym czasie
 * zmieniło inne urządzenie. `normal` mówi, co w polu się liczy (odstępy na brzegach nie są zmianą).
 */
function useFollowing(current: string, normal: (value: string) => string = (value) => value.trim()) {
  const [edit, setEdit] = useState<{ from: string; to: string } | null>(null);
  const set = (to: string) =>
    setEdit((was) => {
      const from = was?.from ?? current;
      return to === from ? null : { from, to };
    });
  const changed = edit !== null && normal(edit.to) !== normal(edit.from) && normal(edit.to) !== normal(current);
  return { value: edit?.to ?? current, set, changed };
}

/** Wartość pola „Zakładka” dla tekstu, który nie stoi w żadnej: lista wyboru nie przyjmuje pustej. */
const NO_TAB = "-";

function DetailsDialog({ work, shelf, currentText, onClose }: { work: Work; shelf: ShelfView | undefined; /** Treść z edytora w tej chwili. */ currentText(): string; onClose(): void }) {
  // Wartości z chwili otwarcia okna. Zapisują się tylko pola, które autor sam zmienił: to, co w tym czasie
  // zmieniło inne urządzenie, zostaje nietknięte.
  const [initial] = useState(() => ({ date: work.date, time: work.time ?? "", place: work.place ?? "", role: work.role ?? ("manuscript" as WorkRole), limit: work.limit, goal: work.goal, tab: tabOf(work, tabsOf(shelf?.meta))?.id ?? NO_TAB }));
  const [limitCount, setLimitCount] = useState(() => limitText(initial.limit));
  const [goalCount, setGoalCount] = useState(() => goalText(initial.goal));
  // Konkursy i wydawnictwa najczęściej podają znaki ze spacjami, więc od nich zaczyna pusta lista.
  const [limitUnit, setLimitUnit] = useState<LimitUnit>(initial.limit?.unit ?? "chars");
  const title = useFollowing(work.title);
  const synopsis = useFollowing(work.synopsis ?? "");
  const tags = useFollowing(work.tags.join(", "), (field) => tagsFrom(field).join("\n"));
  const { library } = useSync();
  const proposal = useProposal(work.id, currentText);
  const proposed = proposal.state.status === "done" ? proposal.state.proposal : null;
  /** Etykiety wpisane w pole, w postaci do porównywania: wielkość liter i polskie znaki nie różnią nazw. */
  const typed = useMemo(() => new Set(tagsFrom(tags.value).map(fold)), [tags.value]);
  const used = useMemo(() => tagCounts(Object.values(library.works)), [library.works]);
  const known = useMemo(() => new Set(used.map(({ tag }) => fold(tag))), [used]);
  // Najczęstsze etykiety biblioteki, których tego tekstu jeszcze nie ma w polu i których nie niesie już propozycja.
  const offered = useMemo(() => {
    const shown = new Set(proposed?.tags.map(fold));
    return used.filter(({ tag }) => !typed.has(fold(tag)) && !shown.has(fold(tag))).slice(0, 8);
  }, [used, typed, proposed]);
  const addTags = (more: string[]) => tags.set([tags.value.trim().replace(/,$/, "").trim(), ...more].filter(Boolean).join(", "));
  const [date, setDate] = useState(initial.date ?? "");
  const [time, setTime] = useState(initial.time);
  const [place, setPlace] = useState(initial.place);
  // Miejsca już używane w bibliotece: przy pustym polu najczęstsze, w trakcie pisania te, które pasują do
  // wpisanego fragmentu, a gdy żadne nie pasuje — znów najczęstsze, żeby menu przy polu nie było puste.
  // Pisownia, która stoi w polu, nie wraca jako podpowiedź; ta sama nazwa zapisana inaczej („krakow” przy
  // trzech wpisach z „Kraków”) wraca, bo po to jest lista.
  const knownPlaces = useMemo(() => placeCounts(Object.values(library.works)), [library.works]);
  const offeredPlaces = useMemo(() => {
    const typed = placeKey(place);
    const own = place.replace(/\s+/g, " ").trim();
    const others = knownPlaces.filter((item) => item.place !== own);
    const fitting = typed ? others.filter((item) => item.key.includes(typed)) : others;
    return (fitting.length > 0 ? fitting : others).slice(0, OFFERED_PLACES);
  }, [knownPlaces, place]);
  const [role, setRole] = useState<WorkRole>(initial.role);
  // Karta postaci albo miejsca: tylko notatka książki, więc blok pokazuje się przy tej roli.
  const [card, setCard] = useState(() => cardDraft(work));
  const isNote = shelf?.kind === "book" && role === "note";
  // Zakładki ma teczka; lista idzie za biblioteką, bo okno zakładek zapisuje od razu, także na innym urządzeniu.
  const tabs = shelf?.kind === "collection" ? tabsOf(shelf.meta) : [];
  const [tab, setTab] = useState(initial.tab);
  const aimed = shelf?.kind === "book" && role === "manuscript";
  const dateField = useRef<HTMLInputElement>(null);
  // Teksty, które prowadzą tu odnośnikiem: autor widzi, co się do tego tekstu odwołuje, zanim go przeniesie albo usunie.
  const linking = useMemo(() => linkingWorks(library.works, work.id), [library.works, work.id]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    // Data błędna albo niedokończona nie zapisuje się wcale.
    const nextDate = dateField.current ? dateFrom(dateField.current) : undefined;
    const nextLimit = parseLimit(limitCount, limitUnit);
    const cardChange = isNote ? cardChanges(card) : {};
    if (!cardChange) return;
    // Cel ma tylko rozdział rękopisu: gdy pola nie widać, zapisana wartość zostaje, jaka była.
    const nextGoal = aimed ? parseGoal(goalCount) : (initial.goal ?? null);
    const changed = {
      ...(sameLimit(nextLimit, initial.limit) ? {} : { limit: nextLimit }),
      ...(nextGoal === (initial.goal ?? null) ? {} : { goal: nextGoal }),
      ...(title.changed ? { title: title.value.trim() } : {}),
      ...(synopsis.changed ? { synopsis: synopsis.value.trim() } : {}),
      ...(tags.changed ? { tags: tagsFrom(tags.value) } : {}),
      ...(nextDate !== undefined && nextDate !== initial.date ? { date: nextDate } : {}),
      ...(time !== initial.time ? { time: time || null } : {}),
      ...(place.trim() !== initial.place ? { place: place.trim() || null } : {}),
      ...(role !== initial.role ? { role } : {}),
      // Zakładka, której lista już nie ma, liczy się jak brak wyboru: zapis nie odsyła tekstu do usuniętej.
      ...(tabs.length > 0 && tab !== initial.tab && (tab === NO_TAB || tabs.some((item) => item.id === tab)) ? { tab: tab === NO_TAB ? null : tab } : {}),
      ...cardChange,
    };
    // „Zapisz” bez żadnej zmiany tylko zamyka okno: puste zdarzenie nie trafia do dziennika.
    if (Object.keys(changed).length === 0 || act("work.updated", { workId: work.id, ...changed })) onClose();
  };

  return (
    <Modal title="Szczegóły tekstu" onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <ProposeBar state={proposal.state} empty={!currentText().trim()} onAsk={proposal.ask} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-title">Tytuł</Label>
          <Input id="work-title" value={title.value} onChange={(e) => title.set(e.target.value)} maxLength={MAX_TITLE} />
          {proposed && <ProposedText id="title" name="tytuł" proposed={proposed.title} value={title.value} current="obecny" serif onUse={title.set} />}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-synopsis">Streszczenie</Label>
          {/* Na wąskim ekranie podpowiedź zajmuje trzy wiersze; pole mieści je dzięki rows (patrz ui/textarea.tsx). */}
          <Textarea id="work-synopsis" rows={3} value={synopsis.value} onChange={(e) => synopsis.set(e.target.value)} placeholder="Jedno–dwa zdania: o czym jest ten tekst. Widać je w konspekcie i na fiszkach." maxLength={MAX_SYNOPSIS} />
          {proposed && <ProposedText id="synopsis" name="streszczenie" proposed={proposed.synopsis} value={synopsis.value} current="obecne" onUse={synopsis.set} />}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-tags">Etykiety</Label>
          <Input id="work-tags" value={tags.value} onChange={(e) => tags.set(e.target.value)} placeholder="np. morze, dzieciństwo" />
          <p className="text-xs text-muted-foreground">Oddziel przecinkami. Po etykietach można filtrować listy tekstów.</p>
          {proposed && <ProposedTags proposed={proposed.tags} taken={(tag) => typed.has(fold(tag))} known={(tag) => known.has(fold(tag))} onAdd={addTags} />}
          {offered.length > 0 && (
            // Etykiety już używane w bibliotece: jedno naciśnięcie zamiast pisania tej samej nazwy trochę inaczej.
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Etykiety używane w bibliotece">
              {offered.map(({ tag }) => (
                <Button key={tag} type="button" variant="outline" size="sm" className="max-w-full pointer-coarse:h-10" onClick={() => addTags([tag])} aria-label={`Dodaj etykietę ${tag}`}>
                  <Plus data-icon="inline-start" />
                  <span className="truncate">{tag}</span>
                </Button>
              ))}
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-date">Data</Label>
            <Input ref={dateField} id="work-date" type="date" min={MIN_DATE} max={MAX_DATE} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-time">Godzina</Label>
            <Input id="work-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="work-place">Miejsce</Label>
            <div className="flex gap-2">
              <Input id="work-place" value={place} onChange={(e) => setPlace(e.target.value)} placeholder="np. Kraków, Planty" maxLength={300} className="min-w-0 flex-1" />
              {knownPlaces.length > 0 && (
                // Jedno naciśnięcie zamiast pisania tej samej nazwy trochę inaczej: lista miejsc liczy pisownie razem,
                // ale w tekstach i w plikach każda zostaje taka, jaką autor wpisał. Podpowiedzi są w menu przy polu,
                // nie pod nim: okno jest na telefonie wyższe niż ekran i każdy dodatkowy wiersz to dalsze przewijanie.
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="outline" size="icon" aria-label="Miejsca używane w bibliotece" disabled={offeredPlaces.length === 0}>
                      <MapPin />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto max-w-[min(20rem,calc(100vw-1.5rem))] min-w-52">
                    <DropdownMenuLabel>Miejsca używane w bibliotece</DropdownMenuLabel>
                    {offeredPlaces.map((item) => (
                      <DropdownMenuItem key={item.key} onSelect={() => setPlace(item.place)} aria-label={`Wpisz miejsce ${item.place}`}>
                        <MapPin /> <span className="truncate">{item.place}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-limit">Limit długości</Label>
            {/* Pole tekstowe: liczbowe oddaje pusty tekst przy wpisie, którego nie rozumie, a puste pole znosi limit. */}
            <Input id="work-limit" inputMode="decimal" value={limitCount} onChange={(e) => setLimitCount(e.target.value.replace(/[^\d\s,.]/g, ""))} placeholder="np. 18000" className="tabular-nums" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-limit-unit">Limit liczony w</Label>
            <Select value={limitUnit} onValueChange={(value) => setLimitUnit(value as LimitUnit)}>
              <SelectTrigger id="work-limit-unit" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(LIMIT_UNIT_LABEL) as LimitUnit[]).map((unit) => (
                  <SelectItem key={unit} value={unit}>
                    {LIMIT_UNIT_LABEL[unit]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="-mt-2 text-xs leading-relaxed text-muted-foreground sm:col-span-2">
            Na przykład z regulaminu konkursu. Pod tekstem zobaczysz, ile zostało do limitu; pisania i zapisu nic nie blokuje. Strona znormalizowana to 1800 znaków ze spacjami. Puste pole znosi limit.
          </p>
          {shelf?.kind === "book" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="work-role">Miejsce w książce</Label>
              <Select value={role} onValueChange={(value) => setRole(value as WorkRole)}>
                <SelectTrigger id="work-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {ROLE_LABEL[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {tabs.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="work-tab">Zakładka</Label>
              <Select value={tab === NO_TAB || tabs.some((item) => item.id === tab) ? tab : NO_TAB} onValueChange={setTab}>
                <SelectTrigger id="work-tab" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TAB}>Bez zakładki</SelectItem>
                  {tabs.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {isNote && <CardFields value={card} onChange={setCard} />}
          {aimed && (
            <>
              <ChapterGoalField value={goalCount} onChange={setGoalCount} />
              <p className="-mt-2 text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                Ile słów ma mieć ten rozdział. Konspekt, fiszka i stopka edytora pokażą, ile już jest; cel niczego nie blokuje i liczy się obok celu całej książki. Puste pole znosi cel.
              </p>
            </>
          )}
        </div>
        <div className="flex flex-col gap-1.5" data-testid="backlinks">
          <p className="text-sm leading-none font-medium">Odnośniki do tego tekstu</p>
          {linking.length === 0 ? (
            <p className="text-xs text-muted-foreground">Żaden tekst nie prowadzi tu odnośnikiem.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {plural(linking.length, "tekst", "teksty", "tekstów")} {pluralForm(linking.length, "prowadzi", "prowadzą", "prowadzi")} tu odnośnikiem. Wybranie tekstu zamyka to okno bez zapisywania zmian.
              </p>
              <ul className="flex max-h-40 flex-col overflow-y-auto rounded-md border">
                {linking.map((item) => (
                  <li key={item.id} className="border-b last:border-b-0">
                    <a href={href({ name: "work", workId: item.id })} onClick={onClose} className="flex min-h-10 items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
                      <span className="min-w-0 flex-1 truncate font-medium">{titleOf(item)}</span>
                      <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{item.shelf}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Utworzono {formatDay(work.createdAt)} · {plural(work.revisionCount, "wersja", "wersje", "wersji")} w historii
          {work.source ? ` · źródło: ${work.source}` : ""}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit">Zapisz</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Nazwa dla wersji zapisanej przed chwilą: po niej autor znajdzie ją w historii. */
function NameVersionDialog({ onSave, onClose }: { onSave(label: string): void; onClose(): void }) {
  const [label, setLabel] = useState("");
  return (
    <Modal title="Nazwa wersji" description="Nazwana wersja wyróżnia się w historii tekstu: łatwo do niej wrócić albo porównać z nią to, co powstanie później." onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (label.trim()) onSave(label.trim());
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="version-name">Nazwa</Label>
          <Input id="version-name" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="np. pierwsza pełna wersja" maxLength={80} />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={!label.trim()}>
            Zapisz nazwę
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Pełny ekran w trybie skupienia, w którym nie ma paska bocznego z tym przełącznikiem. Naciśnięcie myszą nie
 * zabiera fokusu edytorowi: autor przechodzi na pełny ekran i pisze dalej.
 */
function FullscreenButton() {
  const screen = useFullscreen();
  if (!screen.offered) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="pointer-events-auto text-muted-foreground opacity-60 hover:opacity-100 focus-visible:opacity-100 max-md:bg-background/90 max-md:opacity-100"
          aria-label={screen.label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={screen.toggle}
        >
          {screen.on ? <Minimize /> : <Maximize />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{screen.label}</TooltipContent>
    </Tooltip>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-warn-soft px-4 py-2 text-sm text-warn" role="status">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      {children}
    </div>
  );
}

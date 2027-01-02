import { Camera, Columns2, FilePlus2, ImageOff, Inbox as InboxIcon, ListChecks, Mic, PenLine, RefreshCw, Sparkles, TextCursorInput, Trash2, Type, X } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AppendPlace, type BlobRef, type Capture, type ShelfKind, type ShelfView, appendText, entryOf, excerpt, fold, headingsOf, newId, shelfViews, tabsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BackendError } from "../backend/types.ts";
import { act, createShelf, today } from "../lib/actions.ts";
import { aiMissing, assistantName } from "../lib/assistant.ts";
import { useHold } from "../lib/busy.ts";
import { formatDay, formatRelative, formatShortDate, plural, pluralForm } from "../lib/history.ts";
import { localStamp } from "../lib/media.ts";
import { KIND_META } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { useTurn } from "../lib/turns.ts";
import { useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";
import { Page, PageHeader } from "./bits.tsx";
import { CaptureCompare } from "./CaptureCompare.tsx";
import { CaptureText } from "./CaptureText.tsx";
import { Sound, TurnedImage, useBlobUrl, useLoadFailure } from "./media.tsx";
import { KINDS, type Selection, useSelection } from "./shelf.tsx";
import { Chip, ErrorNote, Hint, Modal, Spinner } from "./ui.tsx";

/**
 * Miniatura kartki na karcie zapisku. Naciśnięcie otwiera ją obok przepisanej treści (`CaptureCompare`), w samej
 * aplikacji: dawniej otwierało plik w nowej karcie przeglądarki, a aplikacja z ekranu telefonu zostawała wtedy z tyłu.
 */
function Photo({ blob, index, total, onOpen }: { blob: BlobRef; index: number; total: number; onOpen(): void }) {
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
  const [turn] = useTurn(blob.sha);
  if (!url) return <div className="aspect-[3/4] w-24 shrink-0 rounded-lg bg-paper-3" />;
  // Zdjęcie leży na serwerze: bez połączenia miniatura mówi, że się nie wczytała, i daje się ponowić.
  // Naciśnięcie myszą nie zabiera fokusu polu zapisku, tak jak pozostałe przyciski karty.
  if (load.failed)
    return (
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={load.retry}
        title="Nie udało się wczytać kartki. Naciśnij, żeby spróbować ponownie."
        className="flex aspect-[3/4] w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line bg-paper-3 px-1 text-center text-xs leading-tight text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ImageOff className="size-4" aria-hidden />
        <span>Kartka {index + 1} się nie wczytała. Ponów</span>
      </button>
    );
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      className="shrink-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`Kartka ${index + 1}${total > 1 ? ` z ${total}` : ""}: porównaj z tekstem`}
      title="Porównaj z tekstem"
    >
      {/* Kartka obrócona w oknie porównania jest tak samo obrócona na miniaturze. */}
      <TurnedImage src={url} alt={`Kartka ${index + 1}`} turn={turn} box={3 / 4} loading="lazy" className="aspect-[3/4] w-24 rounded-lg border border-line" onError={load.fail} />
    </button>
  );
}

const KIND = {
  text: { label: "Tekst", icon: Type },
  photo: { label: "Zdjęcie", icon: Camera },
  audio: { label: "Nagranie", icon: Mic },
} as const;

/** Kiedy powstał wpis: data i godzina odczytane z kartki albo zapisane w pliku nagrania. */
function whenOf(capture: Capture): { date: string | null; time: string | null } {
  const suggestion = capture.suggestion;
  if (suggestion && (suggestion.date || suggestion.time)) return { date: suggestion.date, time: suggestion.time };
  return capture.recorded ?? { date: null, time: null };
}

/** Ta sama data i godzina słowami. */
function writtenLabel(capture: Capture): string {
  const { date, time } = whenOf(capture);
  return [date ? formatDay(`${date}T12:00:00`) : "", time ?? ""].filter(Boolean).join(", ");
}

/**
 * Skąd pochodzi data: z kartki, z nagrania, a przy zapisku tekstowym z pliku, z którego wrócił
 * (kopia biblioteki niesie chwilę, w której autor go złapał).
 */
const whenSource = (capture: Capture) => (capture.kind === "audio" ? "nagrane" : capture.kind === "photo" ? "na kartce" : "zapisane");

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Dzień, w którym autor złapał zapisek, w czasie tego urządzenia. Chwila zapisku jest zapisana
 * w czasie uniwersalnym, więc jej pierwsze znaki tuż po północy wskazywałyby jeszcze wczoraj.
 */
function dayOf(capture: Capture): string {
  const moment = new Date(capture.at);
  return Number.isNaN(moment.getTime()) ? today() : localStamp(moment).date;
}

/** Data wpisu proponowana przy odkładaniu: z kartki albo z nagrania, a gdy jej nie ma — dzień zapisku. */
const entryDay = (capture: Capture) => whenOf(capture).date ?? dayOf(capture);

/**
 * Tekst autora i tekst, który w tym czasie przyszedł z serwera, razem: autora na górze, nowy pod nim.
 * Gdy serwer tylko dopisał coś pod tekstem, który autor miał już zapisany, pod spód trafia sam dopisek.
 */
export function joinBelow(mine: string, before: string, incoming: string): string {
  const added = (before && incoming.startsWith(before) ? incoming.slice(before.length) : incoming).replace(/^\s*\n/, "");
  if (!added.trim() || mine.includes(added.trim())) return mine;
  return mine.trim() ? `${mine.replace(/\s+$/, "")}\n\n${added}` : added;
}

/** Ile po ostatnim znaku tekst zapisku zapisuje się sam i ile najdłużej czeka przy pisaniu bez przerwy (np. przy dyktowaniu). */
const SAVE_MS = 1000;
const MAX_UNSAVED_MS = 10_000;

/** Tyle po odrzuceniu zapisku kolejne „Odrzuć” nie działa: karta niżej wjeżdża pod palec i drugie dotknięcie trafiłoby w nią. */
const DISCARD_GUARD_MS = 600;

/** Treść kilku zapisków jako jeden tekst: w kolejności łapania, każdy osobnym akapitem. */
export const joinedText = (items: readonly { text: string }[]): string =>
  items
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join("\n\n");

/**
 * Od najdawniej złapanego: tak autor je zapisywał i tak czyta się je w jednym tekście. Kartki jednej sesji zdjęć
 * i wpisy wydzielone z jednej serii powstają w tej samej milisekundzie; o ich kolejności mówi wtedy to, w jakiej
 * weszły do biblioteki. Lista, z której przychodzą, trzyma tę kolejność (`Object.values` biblioteki), a sortowanie
 * jej nie rusza, bo jest stabilne. Rozstrzyganie identyfikatorem ustawiałoby strony losowo.
 */
export const inCaptureOrder = (captures: readonly Capture[]): Capture[] => [...captures].sort((a, b) => a.at.localeCompare(b.at));

/**
 * Odkłada zapiski do tekstu, który ma już ich treść. Odmowa przy jednym nie zatrzymuje pozostałych: inaczej
 * zostałyby w Zebranych, choć są już w tekście. Autor dowiaduje się o pierwszej odmowie.
 */
function fileAll(captures: readonly Capture[], workId: string): void {
  const refused: string[] = [];
  for (const capture of captures) {
    const reason = sync().dispatch("capture.filed", { captureId: capture.id, workId });
    if (reason) refused.push(reason);
  }
  if (refused.length > 0) sync().notify(`Treść jest już w tekście, ale ${pluralForm(refused.length, "zapisek został", `${refused.length} zapiski zostały`, `${refused.length} zapisków zostało`)} w Zebranych: ${refused[0]}`);
}

/**
 * Zapamiętuje na urządzeniu ostatni wybór autora (zbiór, miejsce dopisku). Pełna albo wyłączona pamięć przeglądarki
 * nie może przerwać odkładania zapisku w połowie: tekst już wtedy istnieje, a formularz zostałby otwarty.
 */
function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* następnym razem formularz zacznie od wyboru domyślnego */
  }
}

/**
 * Robi z zapisku albo z kilku zapisków nowy tekst w zbiorze. Datę i godzinę z kartki dostaje tylko
 * wpis dziennika; to, co autor zapisał na kartce, zostaje też w opisie pierwszej wersji.
 */
function fileAsNew(captures: readonly Capture[], shelves: ShelfView[], draft: { text: string; title: string; shelf: string; date: string; /** Zakładka teczki, do której tekst trafia. */ tab?: string }): string | null {
  const lead = captures[0];
  if (!lead) return null;
  const writtenTime = whenOf(lead).time;
  const s = sync();
  const kind = shelves.find((x) => x.name === draft.shelf)?.kind;
  if (kind === undefined && !createShelf(draft.shelf, "collection")) return null;
  const written = writtenLabel(lead);
  const workId = newId();
  const reason = s.dispatch("work.created", {
    workId,
    revisionId: newId(),
    title: draft.title.trim(),
    shelf: draft.shelf,
    date: kind === "journal" ? draft.date || null : null,
    text: draft.text.trim(),
    origin: "capture",
    ...(kind === "journal" && writtenTime ? { time: writtenTime } : {}),
    ...(kind === "collection" && draft.tab ? { tab: draft.tab } : {}),
    note: captures.length > 1 ? `Z ${plural(captures.length, "zapisku", "zapisków", "zapisków")}` : `Z zapisku (${KIND[lead.kind].label.toLowerCase()})${written ? `, ${whenSource(lead)}: ${written}` : ""}`,
  });
  if (reason) {
    s.notify(reason);
    return null;
  }
  // Tekst już jest w bibliotece: odmowa przy odkładaniu zapisku nie może zostawić autora w formularzu,
  // bo drugie „Utwórz” zrobiłoby drugi taki sam tekst.
  fileAll(captures, workId);
  remember(LAST_SHELF_KEY, draft.shelf);
  go({ name: "work", workId });
  return workId;
}

/** To, czego działanie na kilku zapiskach potrzebuje od karty: treść z jej pola i zapis tej treści. */
interface CardHandle {
  text(): string;
  /** Zapisuje poprawkę z pola karty; fałsz, gdy biblioteka jej nie przyjęła (powód karta pokazała sama). */
  save(): boolean;
}

export function Inbox() {
  const { library } = useSync();
  const shell = useShell();
  /** Chwila ostatniego odrzucenia, wspólna dla wszystkich kart na liście. */
  const lastDiscard = useRef(Number.NEGATIVE_INFINITY);
  const selection = useSelection();
  const cards = useRef(new Map<string, CardHandle>());
  // Treść wpisana w polu karty żyje w karcie, dopóki autor nie wyjdzie z pola: pasek działań musi się
  // dowiedzieć, że pusty zapisek właśnie ją dostał, inaczej jego przyciski zostałyby wyłączone.
  const [, setTextState] = useState(0);
  const textStateChanged = useCallback(() => setTextState((n) => n + 1), []);
  const captures = useMemo(
    () =>
      Object.values(library.captures)
        .filter((c) => c.status !== "filed" && c.status !== "discarded")
        .sort((a, b) => b.at.localeCompare(a.at)),
    [library.captures],
  );
  return (
    <Page>
      <PageHeader
        title="Zebrane"
        description={
          captures.length > 0
            ? `${plural(captures.length, "zapisek czeka", "zapiski czekają", "zapisków czeka")} na miejsce. Zrób z nich nowy tekst albo dopisz do istniejącego.`
            : "Wszystko, co złapiesz w biegu: myśl, zdjęcie kartki, nagranie głosu."
        }
        actions={
          <>
            {/* Jednego zapisku nie ma z czym łączyć: zaznaczanie pojawia się od dwóch. */}
            {captures.length > 1 && !selection.active && (
              <Button variant="outline" onClick={() => selection.start()}>
                <ListChecks data-icon="inline-start" /> Zaznacz
              </Button>
            )}
            <Button onClick={shell.capture} className="max-md:hidden">
              <PenLine data-icon="inline-start" /> Nowy zapisek
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {captures.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon />
              </EmptyMedia>
              <EmptyTitle>Nic tu nie czeka</EmptyTitle>
              <EmptyDescription>Zapisek to najszybsza droga z głowy na ekran: tekst, zdjęcia rękopisu albo nagranie. Skryba przepisze je na tekst, a ty zdecydujesz, dokąd trafi — do rozdziału, dziennika czy teczki.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={shell.capture}>
                <PenLine data-icon="inline-start" /> Nowy zapisek
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          captures.map((capture) => <CaptureCard key={capture.id} capture={capture} lastDiscard={lastDiscard} selection={selection} cards={cards.current} onTextState={textStateChanged} />)
        )}
        {/* Pasek stoi w tym samym miejscu także przy pustej liście: gdy wszystkie zaznaczone zapiski odejdą naraz
            (odłożone albo odrzucone na innym urządzeniu), ma jeszcze zamknąć swoje okno i powiedzieć dlaczego. */}
        <BulkBar selection={selection} captures={captures} cards={cards.current} lastDiscard={lastDiscard} />
      </div>
    </Page>
  );
}

/**
 * Pasek działań na zaznaczonych zapiskach: jeden tekst z kilku, dopisanie ich razem albo odrzucenie.
 * Każdy zapisek zostaje odłożony do tego samego tekstu, więc jego zdjęcia i nagrania dalej są oryginałem tekstu.
 */
function BulkBar({ selection, captures, cards, lastDiscard }: { selection: Selection; captures: Capture[]; cards: Map<string, CardHandle>; lastDiscard: { current: number } }) {
  // Okno pamięta tylko, które zapiski autor wybrał. Same zapiski czyta przy każdym rysowaniu z biblioteki, jak karta:
  // propozycja zbioru, która doszła po otwarciu, wypełnia formularz, a zapisek odłożony albo odrzucony w tym czasie
  // na innym urządzeniu wypada z okna, zamiast trafić do tekstu drugi raz.
  const [form, setForm] = useState<{ mode: "new" | "append"; ids: string[] } | null>(null);
  const kept = form ? inCaptureOrder(captures.filter((capture) => form.ids.includes(capture.id))) : [];
  const emptied = form !== null && kept.length === 0;
  useEffect(() => {
    if (!emptied) return;
    setForm(null);
    sync().notify("Zaznaczone zapiski zostały w tym czasie odłożone albo odrzucone na innym urządzeniu.");
  }, [emptied]);
  // Lista zaznaczonych liczy się tylko, gdy pasek widać: przy otwartym oknie o wyborze mówi ono.
  if (!selection.active && !form) return null;
  const chosen = inCaptureOrder(captures.filter((capture) => selection.has(capture.id)));
  const all = captures.length > 0 && captures.every((capture) => selection.has(capture.id));
  // Zapisek bez treści albo jeszcze przepisywany nie staje się tekstem, tak samo jak na swojej karcie.
  const unready = (capture: Capture, text: string) => capture.status === "new" || capture.status === "processing" || !text.trim();
  const waiting = chosen.filter((capture) => unready(capture, cards.get(capture.id)?.text() ?? capture.text));
  const blocked = chosen.length === 0 || waiting.length > 0;
  const lacks = "jeszcze treści albo";
  const waitingNote =
    waiting.length === 0
      ? null
      : chosen.length === 1
        ? `Zaznaczony zapisek nie ma ${lacks} czeka na przepisanie.`
        : waiting.length === 1
          ? `Jeden z zaznaczonych zapisków nie ma ${lacks} czeka na przepisanie. Odznacz go, żeby odłożyć ${chosen.length === 2 ? "pozostały" : "pozostałe"}.`
          : `${plural(waiting.length, "zaznaczony zapisek nie ma", "zaznaczone zapiski nie mają", "zaznaczonych zapisków nie ma")} ${lacks} ${pluralForm(waiting.length, "czeka", "czekają", "czeka")} na przepisanie.${waiting.length < chosen.length ? ` Odznacz je, żeby odłożyć ${chosen.length - waiting.length === 1 ? "pozostały" : "pozostałe"}.` : ""}`;

  /**
   * Poprawki z pól kart idą do biblioteki przed działaniem, więc okno i odrzucenie biorą treść taką, jaką autor
   * widzi. Fałsz: którejś poprawki biblioteka nie przyjęła (karta pokazała powód) i działanie nie rusza.
   */
  const saved = (): boolean => chosen.map((capture) => cards.get(capture.id)?.save() ?? true).every(Boolean);
  const open = (mode: "new" | "append") => {
    if (saved()) setForm({ mode, ids: chosen.map((capture) => capture.id) });
  };

  const discard = () => {
    // Po odrzuceniu karty wjeżdżają pod palec: drugie dotknięcie nie może trafić w „Odrzuć” na którejś z nich.
    if (performance.now() - lastDiscard.current < DISCARD_GUARD_MS) return;
    saved();
    const done: string[] = [];
    for (const capture of chosen) if (act("capture.discarded", { captureId: capture.id })) done.push(capture.id);
    selection.stop();
    if (done.length === 0) return;
    lastDiscard.current = performance.now();
    sync().notify({
      text: `Odrzucono ${plural(done.length, "zapisek", "zapiski", "zapisków")}.`,
      action: {
        label: "Cofnij",
        run: () => {
          for (const captureId of done) act("capture.restored", { captureId });
        },
      },
    });
  };

  const close = () => setForm(null);
  const text = joinedText(kept);
  const gone = form ? form.ids.length - kept.length : 0;
  // Zapisek, który znów jest przepisywany, zatrzymuje całość jak na swojej karcie: przepisana treść doszłaby po
  // odłożeniu i została w zapisku, którego żaden widok już nie pokazuje. Formularz czeka schowany, z tym, co autor wpisał.
  const held = kept.filter((capture) => unready(capture, capture.text));
  return (
    <>
      {selection.active && captures.length > 0 && (
        <div className="sticky bottom-3 z-10 mx-auto flex w-full max-w-2xl flex-col gap-1.5 rounded-xl border bg-popover px-3 py-2 shadow-lg" role="toolbar" aria-label="Zaznaczone zapiski">
          {/* Na wąskim ekranie dwa wiersze: licznik z zamknięciem, pod nimi działania; na szerokim wszystko staje w jednym. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="px-1 text-sm font-medium tabular-nums">Zaznaczono: {chosen.length}</span>
            <Button variant="ghost" size="sm" onClick={() => selection.toggleMany(captures.map((capture) => capture.id))}>
              {all ? "Odznacz wszystkie" : `Zaznacz wszystkie (${captures.length})`}
            </Button>
            <span className="flex-1" />
            <div className="flex flex-wrap items-center gap-2 max-sm:order-last max-sm:w-full">
              <Button size="sm" disabled={blocked} onClick={() => open("new")}>
                <FilePlus2 data-icon="inline-start" /> Nowy tekst
              </Button>
              <Button variant="outline" size="sm" disabled={blocked} onClick={() => open("append")} aria-label="Dopisz do tekstu">
                <TextCursorInput data-icon="inline-start" /> Dopisz<span className="max-sm:hidden"> do tekstu</span>
              </Button>
              <Button variant="outline" size="sm" disabled={chosen.length === 0} onClick={discard}>
                <Trash2 data-icon="inline-start" /> Odrzuć
              </Button>
            </div>
            <Button variant="ghost" size="icon-sm" onClick={selection.stop} aria-label="Zakończ zaznaczanie">
              <X />
            </Button>
          </div>
          {waitingNote && (
            <p className="px-1 text-xs text-muted-foreground" data-testid="bulk-waiting">
              {waitingNote}
            </p>
          )}
        </div>
      )}
      {form && kept.length > 0 && (
        <Modal
          title={form.mode === "new" ? `Nowy tekst z ${plural(kept.length, "zapisku", "zapisków", "zapisków")}` : `Dopisz ${plural(kept.length, "zapisek", "zapiski", "zapisków")} do tekstu`}
          description={`Zapiski staną się jedną treścią w kolejności, w jakiej je złapano, każdy osobnym akapitem.${kept.some((capture) => capture.blobs.length > 0) ? " Ich zdjęcia i nagrania zostają oryginałem tekstu." : ""}`}
          onClose={close}
        >
          {gone > 0 && (
            <p className="text-sm text-muted-foreground" role="status" data-testid="bulk-gone">
              {`Bez ${plural(gone, "zapisku", "zapisków", "zapisków")}: w tym czasie ${pluralForm(gone, "trafił", "trafiły", "trafiło")} do tekstu albo do kosza na innym urządzeniu.`}
            </p>
          )}
          {/* Odstęp należy do ramki, a nie do obciętego akapitu: inaczej w dolnym odstępie widać górę czwartego wiersza. */}
          <div className="rounded-lg border bg-background px-3 py-2">
            <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground" data-testid="bulk-preview">
              {excerpt(text, 320)}
            </p>
          </div>
          {held.length > 0 && (
            <p className="text-sm" role="status" data-testid="bulk-held">
              {held.length === 1 ? "Jeden z zapisków jest znowu przepisywany albo stracił treść." : `${plural(held.length, "zapisek jest", "zapiski są", "zapisków jest")} znowu ${pluralForm(held.length, "przepisywany", "przepisywane", "przepisywanych")} albo bez treści.`} Formularz wróci, gdy
              treść będzie gotowa.
            </p>
          )}
          <div hidden={held.length > 0}>{form.mode === "new" ? <NewWorkForm captures={kept} text={text} onCancel={close} /> : <AppendForm captures={kept} text={text} onCancel={close} />}</div>
          {held.length > 0 && (
            <button type="button" className="btn" onClick={close}>
              Anuluj
            </button>
          )}
        </Modal>
      )}
    </>
  );
}

/**
 * Co stanie się po „Przepisz ponownie”: autor czyta to, zanim kartki pójdą do Claude drugi raz.
 * `alreadySplit`: seria ma już osobne zapiski dla dalszych wpisów, więc serwer nie dołoży ich ponownie.
 */
export function redoNote(capture: Pick<Capture, "kind" | "blobs" | "from" | "split">, alreadySplit: boolean): string {
  const pages = capture.blobs.length;
  const sent =
    capture.kind !== "photo"
      ? "Nagranie zostanie przepisane od nowa."
      : pages === 1
        ? `Kartka pójdzie do ${assistantName("photo")} jeszcze raz i przeczyta ją model wybrany teraz w ustawieniach.`
        : `${pages} ${pluralForm(pages, "kartka pójdzie", "kartki pójdą", "kartek pójdzie")} do ${assistantName("photo")} jeszcze raz i przeczyta je model wybrany teraz w ustawieniach.`;
  const series = capture.from
    ? ` To wpis wydzielony z serii zdjęć: ${assistantName("photo")} przeczyta ${pages === 1 ? "jego kartkę jako jeden tekst, razem z tym, co na niej" : "jego kartki jako jeden tekst, razem z tym, co na nich"} należy do sąsiedniego wpisu.`
    : !capture.split || capture.kind !== "photo"
      ? ""
      : alreadySplit
        ? " Dalsze wpisy tej serii są już osobnymi zapiskami i nie zmienią się: nowa treść dotyczy tylko tego zapisku."
        : ` Jeśli ${assistantName("photo")} znajdzie teraz na ${pages === 1 ? "kartce" : "kartkach"} kilka wpisów, dalsze staną się osobnymi zapiskami.`;
  return `${sent}${series} Nowa treść stanie pod obecną, więc nic nie zniknie: zostaw lepszą, a drugą usuń. Gdy wynik niczym się nie różni, treść zostaje bez zmian.`;
}

function CaptureCard({
  capture,
  lastDiscard,
  selection,
  cards,
  onTextState,
}: {
  capture: Capture;
  lastDiscard: { current: number };
  selection: Selection;
  cards: Map<string, CardHandle>;
  /** Pole treści stało się puste albo przestało nim być. */
  onTextState(): void;
}) {
  const { library, link, info } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  const suggestion = capture.suggestion;
  const suggested = shelves.find((s) => s.name === suggestion?.shelf);
  const written = writtenLabel(capture);
  // Nagranie podyktowane do tekstu, które zostało w Zebranych (autor wyszedł z tekstu, zanim przyszła treść,
  // albo jej miejsce przepadło): serwer nie proponuje mu zbioru, bo ma już swoje miejsce. Karta mówi, które.
  const dictated = entryOf(library.works, capture.into);
  const dictatedInto = dictated && !dictated.trashed ? dictated : undefined;
  const [text, setText] = useState(capture.text);
  const [mode, setMode] = useState<"idle" | "new" | "append">("idle");
  const [again, setAgain] = useState(false);
  /** Kartka otwarta obok treści; `null`, gdy okno porównania jest zamknięte. */
  const [compare, setCompare] = useState<number | null>(null);
  const kind = KIND[capture.kind];
  // Gotowy zapisek ze zdjęciem albo nagraniem da się przepisać jeszcze raz, na przykład po wyborze innego modelu.
  // Tylko gdy serwer to umie: bez klucza do modelu (kartki) albo bez programu do nagrań prośba zamieniłaby gotową kartę w nieudaną.
  const serverCan = capture.kind === "photo" ? info?.ai.available === true && aiMissing("photo") === null : info?.transcription.available === true;
  const canRedo = capture.kind !== "text" && capture.status === "ready" && capture.blobs.length > 0 && serverCan;
  /** Tekst zapisku w bibliotece, o którym ta karta już wie: ostatni stąd zapisany albo ostatni, który przyszedł. */
  const known = useRef(capture.text);
  /** Powód ostatniej odmowy zapisu, żeby ten sam komunikat nie wracał po każdej pauzie w pisaniu. */
  const refused = useRef<string | null>(null);
  const unsavedSince = useRef<number | null>(null);
  /** Pole, w którym autor pisał, gdy doszła treść z serwera, i miejsce kursora w nim. Pole jest na karcie albo w oknie porównania. */
  const caret = useRef<{ field: HTMLTextAreaElement; range: [number, number] } | null>(null);

  // Tekst z serwera (np. gotowa transkrypcja) trafia do pola. Gdy autor ma w nim niezapisane zmiany,
  // nowy tekst staje pod nimi: nie znikają ani jego słowa, ani to, co przepisano.
  useLayoutEffect(() => {
    const before = known.current;
    const incoming = capture.text;
    // Bez zmian albo własny zapis, który wrócił z biblioteki: pole ma już ten tekst lub nowszy.
    if (incoming === before) return;
    known.current = incoming;
    if (incoming === text) return;
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && active.dataset.captureText === capture.id) caret.current = { field: active, range: [active.selectionStart, active.selectionEnd] };
    setText(text === before ? incoming : joinBelow(text, before, incoming));
  }, [capture.text]);

  // Dopisany tekst nie przestawia kursora: autor pisze dalej tam, gdzie pisał.
  useLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at) at.field.setSelectionRange(at.range[0], at.range[1]);
  }, [text]);

  const dirty = text !== capture.text;
  // Niezapisana poprawka: aplikacja nie przeładowuje się sama, dopóki nie trafi do biblioteki.
  useHold(dirty);
  // Zapisek, który czeka na przepisanie albo właśnie jest przepisywany, nie staje się jeszcze tekstem: przepisana
  // treść doszłaby po odłożeniu i została w zapisku, którego żaden widok już nie pokazuje.
  const transcribing = capture.status === "new" || capture.status === "processing";
  const shown = transcribing ? "idle" : mode;
  // Formularz otwarty, zanim przepisywanie ruszyło jeszcze raz, na ten czas tylko się chowa: tytuł, zbiór i data,
  // które autor już wpisał, czekają w nim, aż zapisek znów da się odłożyć.
  const form = mode === "new" ? <NewWorkForm captures={[capture]} text={text} onCancel={() => setMode("idle")} /> : mode === "append" ? <AppendForm captures={[capture]} text={text} onCancel={() => setMode("idle")} /> : null;

  const saveText = (): boolean => {
    if (text === known.current) return true;
    // `seen` mówi każdej kopii biblioteki, na jakiej treści autor pracował: co doszło poza nią, zostaje pod jego tekstem.
    const reason = sync().dispatch("capture.text-set", { captureId: capture.id, text, seen: known.current });
    if (!reason) known.current = text;
    else if (reason !== refused.current) sync().notify(reason);
    refused.current = reason;
    return !reason;
  };
  const save = useRef(saveText);
  save.current = saveText;
  // Działanie na kilku zapiskach naraz bierze treść z pola tej karty i każe ją najpierw zapisać.
  const shownText = useRef(text);
  shownText.current = text;
  useEffect(() => {
    const handle: CardHandle = { text: () => shownText.current, save: () => save.current() };
    cards.set(capture.id, handle);
    return () => {
      if (cards.get(capture.id) === handle) cards.delete(capture.id);
    };
  }, [cards, capture.id]);
  const picked = selection.has(capture.id);
  const blank = !text.trim();
  // biome-ignore lint/correctness/useExhaustiveDependencies: liczy się sama zmiana „pusty / z treścią”
  useEffect(() => {
    if (selection.active) onTextState();
  }, [blank, selection.active, onTextState]);
  // Naciśnięcie przycisku myszą nie zabiera fokusu polu treści. Wyjście z pola zapisuje poprawkę, a zapis zdejmuje
  // z karty komunikat o nieudanym przepisaniu: przyciski pod nim przesuwały się między naciśnięciem a puszczeniem
  // i kliknięcie trafiało obok. Działania z dolnego rzędu same zaczynają od zapisu, a ponowieniu wystarcza autozapis.
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  // Zapis w trakcie pisania, chwilę po ostatnim znaku: poprawki nie czekają na wyjście z pola.
  useEffect(() => {
    if (!dirty) {
      unsavedSince.current = null;
      return;
    }
    unsavedSince.current ??= Date.now();
    const timer = setTimeout(() => save.current(), Math.max(0, Math.min(SAVE_MS, unsavedSince.current + MAX_UNSAVED_MS - Date.now())));
    return () => clearTimeout(timer);
  }, [text, dirty]);

  // Zapis przy wyjściu z Zebranych i gdy karta lub aplikacja znika z ekranu.
  useEffect(() => {
    const flush = () => save.current();
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const retry = () => {
    void sync()
      .backend.processCapture(capture.id)
      .catch((error: unknown) => {
        // Brak sieci to co innego niż odmowa serwera albo wygasłe logowanie: każde mówi, co dalej.
        const why =
          !(error instanceof BackendError) || error.status === 0
            ? "Spróbuj, gdy wróci połączenie."
            : error.status === 401
              ? "Logowanie wygasło: zaloguj się ponownie i spróbuj jeszcze raz."
              : error.message;
        sync().notify(`Nie udało się zlecić przepisania. ${why}`);
      });
  };

  const discard = () => {
    if (performance.now() - lastDiscard.current < DISCARD_GUARD_MS) return;
    // Poprawki z pola idą do biblioteki przed odrzuceniem, żeby „Cofnij” oddało zapisek razem z nimi.
    saveText();
    const captureId = capture.id;
    if (!act("capture.discarded", { captureId })) return;
    lastDiscard.current = performance.now();
    sync().notify({ text: "Zapisek odrzucony.", action: { label: "Cofnij", run: () => void act("capture.restored", { captureId }) } });
  };

  const sheets = capture.kind === "photo" ? capture.blobs.length : 0;
  // Skąd treść: ile kartek, czy to część serii i kto przepisał. Jeden wiersz drobnym pismem, żeby nagłówek karty
  // mieścił się na telefonie w jednym.
  const facts = [sheets > 0 ? `${sheets} ${pluralForm(sheets, "kartka", "kartki", "kartek")}` : "", capture.from ? "z tej samej serii zdjęć" : "", capture.engine ? `przepisał ${capture.engine}` : ""].filter(Boolean).join(" · ");
  const placeholder = capture.kind === "text" ? "Treść zapisku" : "Tu pojawi się przepisany tekst. Możesz go też wpisać lub poprawić ręcznie.";

  return (
    <article className={`card flex flex-col gap-3 p-3 sm:p-4 ${picked ? "ring-2 ring-primary/50" : ""}`} data-capture={capture.id}>
      <header className="flex items-center gap-2 text-sm text-ink-2">
        {selection.active && <Checkbox checked={picked} onMouseDown={keepFocus} onCheckedChange={() => selection.toggle(capture.id)} aria-label={`Zaznacz zapisek: ${excerpt(text, 60) || kind.label.toLowerCase()}`} />}
        <Chip>
          <kind.icon className="mr-1 size-3.5" aria-hidden /> {kind.label}
        </Chip>
        <span className="min-w-0 flex-1 truncate">
          {formatRelative(capture.at)} · {capture.device}
        </span>
        {/* Na telefonie sama ikona: napis zabierał nagłówkowi cały wiersz. Zanim cokolwiek pójdzie do przepisania, okno mówi, co się stanie. */}
        {canRedo && (
          <button
            type="button"
            className="btn-ghost -my-1.5"
            onMouseDown={keepFocus}
            onClick={() => setAgain(true)}
            disabled={link !== "online"}
            aria-label="Przepisz ponownie"
            title={link === "online" ? "Przepisz ponownie" : "Przepisuje serwer: spróbuj, gdy wróci połączenie."}
          >
            <RefreshCw className="size-4" aria-hidden /> <span className="max-sm:hidden">Przepisz ponownie</span>
          </button>
        )}
      </header>
      {again && (
        <Modal
          title="Przepisać jeszcze raz?"
          description={redoNote(
            capture,
            Object.values(library.captures).some((other) => other.from === capture.id),
          )}
          onClose={() => setAgain(false)}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setAgain(false)}>
              Anuluj
            </Button>
            <Button
              onClick={() => {
                setAgain(false);
                // Poprawki z pola idą do biblioteki najpierw: serwer dokłada nową treść pod tym, co tam zastanie.
                saveText();
                retry();
              }}
            >
              <RefreshCw data-icon="inline-start" /> Przepisz ponownie
            </Button>
          </div>
        </Modal>
      )}

      {capture.kind === "photo" && (
        // Jedna kartka zostawia obok siebie miejsce na opis i przycisk; przy kilku schodzą pod pasek miniatur.
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="flex max-w-full min-w-0 gap-2 overflow-x-auto pb-1">
            {capture.blobs.map((blob, index) => (
              <Photo key={blob.sha} blob={blob} index={index} total={capture.blobs.length} onOpen={() => setCompare(index)} />
            ))}
          </div>
          <div className="flex min-w-44 flex-1 flex-col items-start gap-2 pb-1">
            {facts && <p className="text-xs leading-snug text-muted-foreground">{facts}</p>}
            {sheets > 0 && (
              <Button variant="outline" size="sm" onMouseDown={keepFocus} onClick={() => setCompare(0)}>
                <Columns2 data-icon="inline-start" /> Porównaj z {sheets === 1 ? "kartką" : "kartkami"}
              </Button>
            )}
          </div>
        </div>
      )}
      {/* Odtwarzacz trzyma się góry ekranu, dopóki widać kartę: długą treść da się czytać i słuchać jej jednocześnie. */}
      {capture.kind === "audio" && capture.blobs.length > 0 && (
        <div className="sticky top-0 z-[1] -mx-3 -my-1.5 flex flex-col gap-1 bg-card px-3 py-1.5 sm:-mx-4 sm:px-4">
          {capture.blobs.map((blob) => (
            <Sound key={blob.sha} blob={blob} />
          ))}
        </div>
      )}
      {capture.kind === "audio" && facts && <p className="text-xs leading-snug text-muted-foreground">{facts}</p>}
      {compare !== null && sheets > 0 && (
        <CaptureCompare
          capture={capture}
          text={text}
          onText={setText}
          onLeave={saveText}
          start={compare}
          placeholder={placeholder}
          onClose={() => {
            saveText();
            setCompare(null);
          }}
        />
      )}

      {(capture.status === "new" || capture.status === "processing") && (
        <Spinner label={link === "online" ? "Przepisuję na tekst…" : "Czeka na połączenie z serwerem"} />
      )}
      {capture.status === "failed" && (
        <div className="space-y-2">
          <ErrorNote>{capture.error ?? "Przepisywanie nie powiodło się."}</ErrorNote>
          <button type="button" className="btn" onMouseDown={keepFocus} onClick={retry} disabled={link !== "online"}>
            <RefreshCw className="size-4" aria-hidden /> Spróbuj ponownie
          </button>
        </div>
      )}

      <CaptureText captureId={capture.id} text={text} onText={setText} onLeave={saveText} placeholder={placeholder} />

      {(suggested || written || dictatedInto) && (
        // Propozycja i jej działanie stoją razem: zdanie mówi dokąd, przycisk tam odkłada.
        <div className="flex flex-col gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-3" data-testid="capture-suggestion">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <p>
                {dictatedInto && (
                  <>
                    Podyktowane do tekstu: <strong className="font-semibold">{dictatedInto.title || "Bez tytułu"}</strong>
                    {(suggested || written) && ". "}
                  </>
                )}
                {suggested && (
                  <>
                    Pasuje do: <strong className="font-semibold">{suggested.name}</strong> ({KIND_META[suggested.kind].label.toLowerCase()})
                    {suggestion?.title && <> jako „{suggestion.title}”</>}
                    {written && ". "}
                  </>
                )}
                {written && <>{capitalized(whenSource(capture))}: {written}.</>}
              </p>
              {suggested && suggestion?.reason && <p className="text-xs text-muted-foreground">{suggestion.reason}</p>}
            </div>
          </div>
          {shown === "idle" && suggested && suggestion && (
            <button
              type="button"
              className="btn-primary max-sm:w-full"
              disabled={!text.trim() || transcribing}
              onMouseDown={keepFocus}
              onClick={() => {
                saveText();
                fileAsNew([capture], shelves, { text, title: suggestion.title, shelf: suggested.name, date: entryDay(capture) });
              }}
            >
              Odłóż do: {suggested.name}
            </button>
          )}
        </div>
      )}

      {form && <div hidden={transcribing}>{form}</div>}
      {shown === "idle" && (
        // Jeden rząd także na telefonie: „Dopisz” i kosz mają tam krótszą postać, a pełną nazwę dla czytnika ekranu.
        <div className="flex items-center gap-2" onMouseDown={keepFocus}>
          <button type="button" className={suggested || dictatedInto ? "btn" : "btn-primary"} disabled={!text.trim() || transcribing} onClick={() => { saveText(); setMode("new"); }}>
            <FilePlus2 className="size-4" aria-hidden /> Nowy tekst
          </button>
          <button
            type="button"
            className={dictatedInto && !suggested ? "btn-primary" : "btn"}
            disabled={!text.trim() || transcribing || Object.keys(library.works).length === 0}
            onClick={() => { saveText(); setMode("append"); }}
            aria-label="Dopisz do tekstu"
          >
            <TextCursorInput className="size-4" aria-hidden />
            <span>
              Dopisz<span className="max-sm:hidden"> do tekstu</span>
            </span>
          </button>
          <button type="button" className="btn-ghost ml-auto" onClick={discard} aria-label="Odrzuć" title="Odrzuć">
            <Trash2 className="size-4" aria-hidden /> <span className="max-sm:hidden">Odrzuć</span>
          </button>
        </div>
      )}
      {transcribing && <Hint>Zapisek odłożysz po przepisaniu: odłożony wcześniej zostałby bez przepisanej treści.</Hint>}
    </article>
  );
}

const LAST_SHELF_KEY = "skryba.inbox.shelf";
const FALLBACK_SHELF = "Szkice";

/** Wartość pola „Zakładka”, gdy tekst ma stanąć poza zakładkami: lista wyboru nie przyjmuje pustej. */
const NO_TAB = "-";

function NewWorkForm({ captures, text, onCancel }: { /** Jeden zapisek albo kilka, od najdawniej złapanego. */ captures: readonly Capture[]; text: string; onCancel(): void }) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  const capture = captures[0] as Capture;
  // Pierwszy nagłówek Markdown z zapisku staje się propozycją tytułu.
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  // Propozycja Claude (zbiór, tytuł, data z kartki) wypełnia formularz; autor może wszystko zmienić. Przychodzi
  // chwilę po przepisanej treści, a po ponownym przepisaniu jeszcze raz, więc formularz bywa już wtedy otwarty:
  // pole, którego autor nie ruszył, bierze ją także wtedy, a ruszone zostaje przy tym, co wpisał, choćby je wyczyścił.
  // Kilka zapisków naraz: zbiór i data z pierwszego, a tytuł, który Claude dał jednemu, nie nazywa całości.
  const suggestion = captures.length > 1 ? (capture.suggestion ? { ...capture.suggestion, title: "" } : undefined) : capture.suggestion;
  const [typedTitle, setTitle] = useState<string | null>(null);
  const [pickedShelf, setShelf] = useState<string | null>(null);
  const [pickedDate, setDate] = useState<string | null>(null);
  const [last] = useState(() => localStorage.getItem(LAST_SHELF_KEY));
  const pick = (name: string | null | undefined) => shelves.find((s) => s.name === name)?.name;
  const title = typedTitle ?? (suggestion?.title || heading);
  const shelf = pickedShelf ?? pick(suggestion?.shelf) ?? pick(last) ?? shelves.find((s) => s.kind === "collection")?.name ?? shelves[0]?.name ?? FALLBACK_SHELF;
  const date = pickedDate ?? entryDay(capture);
  const dateField = useRef<HTMLInputElement>(null);
  const target = shelves.find((s) => s.name === shelf);
  const kind: ShelfKind = target?.kind ?? "collection";
  // Zakładki wybranej teczki. Wybór dotyczy jednej teczki: po zmianie zbioru jego identyfikator nic już nie wskazuje.
  const tabs = kind === "collection" ? tabsOf(target?.meta) : [];
  const [pickedTab, setTab] = useState(NO_TAB);
  const tab = tabs.find((item) => item.id === pickedTab)?.id;

  return (
    <form
      className="flex flex-col gap-3 rounded-lg bg-muted p-3"
      onSubmit={(event) => {
        event.preventDefault();
        // Data, którą przeglądarka uznaje za błędną (niepełna albo spoza zakresu, np. rok 202), nie trafia do wpisu.
        const picked = kind === "journal" ? dateField.current : null;
        if (picked && !picked.checkValidity()) {
          picked.reportValidity();
          return;
        }
        fileAsNew(captures, shelves, { text, title, shelf, date, ...(tab ? { tab } : {}) });
      }}
    >
      <label className="block text-sm">
        <span className="label">Tytuł</span>
        {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
        <input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Można nadać później" autoFocus />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="text-sm">
          <span className="label" id={`dest-${capture.id}`}>
            Dokąd
          </span>
          <Select value={shelf} onValueChange={setShelf}>
            <SelectTrigger className="mt-1 w-full bg-background" aria-labelledby={`dest-${capture.id}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {shelves.length === 0 && <SelectItem value={FALLBACK_SHELF}>{FALLBACK_SHELF} (nowa teczka)</SelectItem>}
              {KINDS.map((group) => {
                const list = shelves.filter((s) => s.kind === group);
                return list.length === 0 ? null : (
                  <SelectGroup key={group}>
                    <SelectLabel>{KIND_META[group].plural}</SelectLabel>
                    {list.map((s) => (
                      <SelectItem key={s.name} value={s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        {kind === "journal" && (
          <label className="block text-sm">
            <span className="label">Data wpisu</span>
            <input ref={dateField} type="date" min="1000-01-01" max="9999-12-31" className="field mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        )}
        {tabs.length > 0 && (
          <div className="text-sm">
            <span className="label" id={`tab-${capture.id}`}>
              Zakładka
            </span>
            <Select value={tab ?? NO_TAB} onValueChange={setTab}>
              <SelectTrigger className="mt-1 w-full bg-background" aria-labelledby={`tab-${capture.id}`}>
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
      </div>
      <p className="text-xs text-muted-foreground">{kind === "book" ? "Trafi na koniec rękopisu jako nowy rozdział." : kind === "journal" ? "Trafi do dziennika jako wpis z tą datą." : "Trafi do teczki jako osobny tekst."}</p>
      <div className="flex gap-2">
        <button type="submit" className="btn-primary flex-1">
          Utwórz tekst
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Anuluj
        </button>
      </div>
    </form>
  );
}

/** Gdzie autor ostatnio dopisywał zapiski: kto prowadzi notatki od najnowszych, wybiera początek za każdym razem. */
const LAST_PLACE_KEY = "skryba.inbox.place";
type Where = "end" | "start" | "heading";
const WHERE: { value: Where; label: string }[] = [
  { value: "end", label: "na końcu tekstu" },
  { value: "start", label: "na początku tekstu" },
  { value: "heading", label: "pod wybranym nagłówkiem" },
];
const lastWhere = (): Where => WHERE.find((item) => item.value === localStorage.getItem(LAST_PLACE_KEY))?.value ?? "end";

function AppendForm({ captures, text, onCancel }: { /** Jeden zapisek albo kilka, od najdawniej złapanego. */ captures: readonly Capture[]; text: string; onCancel(): void }) {
  const { library } = useSync();
  const [query, setQuery] = useState("");
  const [where, setWhere] = useState<Where>(lastWhere);
  /** Tekst, którego nagłówki są rozwinięte do wyboru. */
  const [opened, setOpened] = useState<string | null>(null);
  const lead = captures[0] as Capture;
  /** Tekst, do którego podyktowano te nagrania: staje pierwszy na liście, choćby autor pisał potem gdzie indziej. */
  const dictatedInto = captures.every((capture) => capture.into === lead.into) ? lead.into : undefined;
  const matches = useMemo(() => {
    const q = fold(query.trim());
    const found = Object.values(library.works)
      .filter((w) => !w.trashed && (!q || fold(w.title).includes(q) || fold(w.shelf).includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return [...found.filter((w) => w.id === dictatedInto), ...found.filter((w) => w.id !== dictatedInto)].slice(0, 8);
  }, [library.works, query, dictatedInto]);

  const appendTo = (workId: string, place: AppendPlace) => {
    const work = library.works[workId];
    if (!work) return;
    const s = sync();
    const joined = appendText(work.text, text, place);
    const reason = s.dispatch("work.revised", {
      workId,
      revisionId: newId(),
      baseRevisionId: work.headRevisionId,
      text: joined.text,
      origin: "capture",
      note: captures.length > 1 ? `Dopisano ${plural(captures.length, "zapisek", "zapiski", "zapisków")}` : `Dopisano zapisek (${KIND[lead.kind].label.toLowerCase()})`,
    });
    if (reason) return s.notify(reason);
    // Dopisek już jest w tekście, więc nic po nim nie zatrzymuje autora w formularzu: ani odmowa przy odkładaniu
    // zapisku, ani pełna pamięć urządzenia przy zapamiętywaniu miejsca. Drugie dopisanie podwoiłoby treść.
    // Edytor otwiera się na dopisku, a nie tam, gdzie autor ostatnio pisał.
    fileAll(captures, workId);
    remember(LAST_PLACE_KEY, where);
    go({ name: "work", workId, at: joined.at });
  };

  return (
    <div className="space-y-2 rounded-lg bg-muted p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
        <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj po tytule lub zbiorze" aria-label="Szukaj tekstu" autoFocus />
        <Select
          value={where}
          onValueChange={(value) => {
            setWhere(value as Where);
            setOpened(null);
          }}
        >
          <SelectTrigger className="w-full bg-background sm:w-60" aria-label="Gdzie dopisać">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WHERE.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ul className="space-y-0.5">
        {matches.map((work) => {
          const headings = opened === work.id ? headingsOf(work.text) : null;
          return (
            <li key={work.id}>
              <button
                type="button"
                className="flex w-full items-baseline gap-2 rounded-lg px-3 py-2 text-left hover:bg-paper-3"
                aria-expanded={where === "heading" ? opened === work.id : undefined}
                onClick={() => (where === "heading" ? setOpened(opened === work.id ? null : work.id) : appendTo(work.id, where))}
              >
                <span className="truncate font-serif text-[16px]">{work.title || "Bez tytułu"}</span>
                {/* Wpisy dziennika często nie mają tytułu: rozróżnia je data. */}
                <span className="ml-auto shrink-0 text-xs text-ink-3">{work.id === dictatedInto ? "tu dyktowano" : [work.shelf, work.date ? formatShortDate(work.date) : ""].filter(Boolean).join(" · ")}</span>
              </button>
              {headings && headings.length === 0 && <p className="px-3 pb-2 text-sm text-muted-foreground">Ten tekst nie ma nagłówków. Wybierz powyżej „na końcu tekstu” albo „na początku tekstu”.</p>}
              {headings && headings.length > 0 && (
                <ul className="mb-2 ml-3 space-y-0.5 border-l pl-2" aria-label={`Nagłówki tekstu ${work.title || "bez tytułu"}`}>
                  {headings.map((heading, index) => (
                    <li key={heading.from}>
                      <button
                        type="button"
                        className="block w-full truncate rounded-lg py-1.5 pr-3 text-left text-sm hover:bg-paper-3"
                        style={{ paddingLeft: `${0.5 + (Math.min(heading.level, 4) - 1) * 0.75}rem` }}
                        title="Dopisek trafi na koniec tego, co jest pod tym nagłówkiem"
                        onClick={() => appendTo(work.id, { under: index })}
                      >
                        {heading.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {matches.length === 0 && <Hint>Nie ma tekstu o takim tytule.</Hint>}
      <button type="button" className="btn w-full" onClick={onCancel}>Anuluj</button>
    </div>
  );
}

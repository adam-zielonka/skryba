import { Camera, FilePlus2, ImageOff, Inbox as InboxIcon, Mic, PenLine, RefreshCw, Sparkles, TextCursorInput, Trash2, Type } from "lucide-react";
import { type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type BlobRef, type Capture, type ShelfKind, type ShelfView, fold, newId, shelfViews } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BackendError } from "../backend/types.ts";
import { act, createShelf, today } from "../lib/actions.ts";
import { useHold } from "../lib/busy.ts";
import { formatDay, formatRelative, plural, pluralForm } from "../lib/history.ts";
import { localStamp } from "../lib/media.ts";
import { KIND_META } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";
import { Page, PageHeader } from "./bits.tsx";
import { Sound, useBlobUrl, useLoadFailure } from "./media.tsx";
import { KINDS } from "./shelf.tsx";
import { Chip, ErrorNote, Hint, Modal, Spinner } from "./ui.tsx";

function Photo({ blob, index }: { blob: BlobRef; index: number }) {
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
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
    <a href={url} target="_blank" rel="noreferrer" className="shrink-0">
      <img src={url} alt={`Kartka ${index + 1}`} loading="lazy" className="aspect-[3/4] w-24 rounded-lg border border-line object-cover" onError={load.fail} />
    </a>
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

/**
 * Robi z zapisku nowy tekst w zbiorze. Datę i godzinę z kartki dostaje tylko
 * wpis dziennika; to, co autor zapisał na kartce, zostaje też w opisie pierwszej wersji.
 */
function fileAsNew(capture: Capture, shelves: ShelfView[], draft: { text: string; title: string; shelf: string; date: string }): string | null {
  const writtenTime = whenOf(capture).time;
  const s = sync();
  const kind = shelves.find((x) => x.name === draft.shelf)?.kind;
  if (kind === undefined && !createShelf(draft.shelf, "collection")) return null;
  const written = writtenLabel(capture);
  const workId = newId();
  const reason =
    s.dispatch("work.created", {
      workId,
      revisionId: newId(),
      title: draft.title.trim(),
      shelf: draft.shelf,
      date: kind === "journal" ? draft.date || null : null,
      text: draft.text.trim(),
      origin: "capture",
      ...(kind === "journal" && writtenTime ? { time: writtenTime } : {}),
      note: `Z zapisku (${KIND[capture.kind].label.toLowerCase()})${written ? `, ${whenSource(capture)}: ${written}` : ""}`,
    }) ?? s.dispatch("capture.filed", { captureId: capture.id, workId });
  if (reason) {
    s.notify(reason);
    return null;
  }
  localStorage.setItem(LAST_SHELF_KEY, draft.shelf);
  go({ name: "work", workId });
  return workId;
}

export function Inbox() {
  const { library } = useSync();
  const shell = useShell();
  /** Chwila ostatniego odrzucenia, wspólna dla wszystkich kart na liście. */
  const lastDiscard = useRef(Number.NEGATIVE_INFINITY);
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
          <Button onClick={shell.capture} className="max-md:hidden">
            <PenLine data-icon="inline-start" /> Nowy zapisek
          </Button>
        }
      />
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
        <div className="flex flex-col gap-4">
          {captures.map((capture) => (
            <CaptureCard key={capture.id} capture={capture} lastDiscard={lastDiscard} />
          ))}
        </div>
      )}
    </Page>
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
        ? "Kartka pójdzie do Claude jeszcze raz i przeczyta ją model wybrany teraz w ustawieniach."
        : `${pages} ${pluralForm(pages, "kartka pójdzie", "kartki pójdą", "kartek pójdzie")} do Claude jeszcze raz i przeczyta je model wybrany teraz w ustawieniach.`;
  const series = capture.from
    ? ` To wpis wydzielony z serii zdjęć: Claude przeczyta ${pages === 1 ? "jego kartkę jako jeden tekst, razem z tym, co na niej" : "jego kartki jako jeden tekst, razem z tym, co na nich"} należy do sąsiedniego wpisu.`
    : !capture.split || capture.kind !== "photo"
      ? ""
      : alreadySplit
        ? " Dalsze wpisy tej serii są już osobnymi zapiskami i nie zmienią się: nowa treść dotyczy tylko tego zapisku."
        : ` Jeśli Claude znajdzie teraz na ${pages === 1 ? "kartce" : "kartkach"} kilka wpisów, dalsze staną się osobnymi zapiskami.`;
  return `${sent}${series} Nowa treść stanie pod obecną, więc nic nie zniknie: zostaw lepszą, a drugą usuń. Gdy wynik niczym się nie różni, treść zostaje bez zmian.`;
}

function CaptureCard({ capture, lastDiscard }: { capture: Capture; lastDiscard: { current: number } }) {
  const { library, link, info } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  const suggestion = capture.suggestion;
  const suggested = shelves.find((s) => s.name === suggestion?.shelf);
  const written = writtenLabel(capture);
  const [text, setText] = useState(capture.text);
  const [mode, setMode] = useState<"idle" | "new" | "append">("idle");
  const [again, setAgain] = useState(false);
  const kind = KIND[capture.kind];
  // Gotowy zapisek ze zdjęciem albo nagraniem da się przepisać jeszcze raz, na przykład po wyborze innego modelu.
  // Tylko gdy serwer to umie: bez Claude (kartki) albo bez programu do nagrań prośba zamieniłaby gotową kartę w nieudaną.
  const serverCan = capture.kind === "photo" ? info?.ai.available === true : info?.transcription.available === true;
  const canRedo = capture.kind !== "text" && capture.status === "ready" && capture.blobs.length > 0 && serverCan;
  const field = useRef<HTMLTextAreaElement>(null);
  /** Tekst zapisku w bibliotece, o którym ta karta już wie: ostatni stąd zapisany albo ostatni, który przyszedł. */
  const known = useRef(capture.text);
  /** Powód ostatniej odmowy zapisu, żeby ten sam komunikat nie wracał po każdej pauzie w pisaniu. */
  const refused = useRef<string | null>(null);
  const unsavedSince = useRef<number | null>(null);
  const caret = useRef<[number, number] | null>(null);

  // Tekst z serwera (np. gotowa transkrypcja) trafia do pola. Gdy autor ma w nim niezapisane zmiany,
  // nowy tekst staje pod nimi: nie znikają ani jego słowa, ani to, co przepisano.
  useLayoutEffect(() => {
    const before = known.current;
    const incoming = capture.text;
    // Bez zmian albo własny zapis, który wrócił z biblioteki: pole ma już ten tekst lub nowszy.
    if (incoming === before) return;
    known.current = incoming;
    if (incoming === text) return;
    const area = field.current;
    if (area && document.activeElement === area) caret.current = [area.selectionStart, area.selectionEnd];
    setText(text === before ? incoming : joinBelow(text, before, incoming));
  }, [capture.text]);

  // Dopisany tekst nie przestawia kursora: autor pisze dalej tam, gdzie pisał.
  useLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at) field.current?.setSelectionRange(at[0], at[1]);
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
  const form = mode === "new" ? <NewWorkForm capture={capture} text={text} onCancel={() => setMode("idle")} /> : mode === "append" ? <AppendForm capture={capture} text={text} onCancel={() => setMode("idle")} /> : null;

  const saveText = () => {
    if (text === known.current) return;
    // `seen` mówi każdej kopii biblioteki, na jakiej treści autor pracował: co doszło poza nią, zostaje pod jego tekstem.
    const reason = sync().dispatch("capture.text-set", { captureId: capture.id, text, seen: known.current });
    if (!reason) known.current = text;
    else if (reason !== refused.current) sync().notify(reason);
    refused.current = reason;
  };
  const save = useRef(saveText);
  save.current = saveText;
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

  return (
    <article className="card space-y-3 p-4" data-capture={capture.id}>
      <header className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <Chip>
          <kind.icon className="mr-1 size-3.5" aria-hidden /> {kind.label}
        </Chip>
        <span>
          {formatRelative(capture.at)} · {capture.device}
        </span>
        {capture.from && <span>· z tej samej serii zdjęć</span>}
        {capture.engine && <span className="text-ink-3">· przepisał {capture.engine}</span>}
        {canRedo && (
          <button type="button" className="btn-ghost ml-auto" onMouseDown={keepFocus} onClick={() => setAgain(true)} disabled={link !== "online"} title={link === "online" ? undefined : "Przepisuje serwer: spróbuj, gdy wróci połączenie."}>
            <RefreshCw className="size-4" aria-hidden /> Przepisz ponownie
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
        <div className="flex gap-2 overflow-x-auto pb-1">
          {capture.blobs.map((blob, index) => (
            <Photo key={blob.sha} blob={blob} index={index} />
          ))}
        </div>
      )}
      {capture.kind === "audio" && capture.blobs.map((blob) => <Sound key={blob.sha} blob={blob} />)}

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

      <textarea
        ref={field}
        className="field prose-text min-h-32 py-2"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={saveText}
        lang="pl"
        placeholder={capture.kind === "text" ? "Treść zapisku" : "Tu pojawi się przepisany tekst. Możesz go też wpisać lub poprawić ręcznie."}
        aria-label="Treść zapisku"
      />

      {(suggested || written) && (
        <div className="flex items-start gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm" data-testid="capture-suggestion">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <p>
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
      )}

      {form && <div hidden={transcribing}>{form}</div>}
      {shown === "idle" && (
        <div className="flex flex-wrap gap-2" onMouseDown={keepFocus}>
          {suggested && suggestion && (
            <button
              type="button"
              className="btn-primary"
              disabled={!text.trim() || transcribing}
              onClick={() => {
                saveText();
                fileAsNew(capture, shelves, { text, title: suggestion.title, shelf: suggested.name, date: entryDay(capture) });
              }}
            >
              <Sparkles className="size-4" aria-hidden /> Odłóż do: {suggested.name}
            </button>
          )}
          <button type="button" className={suggested ? "btn" : "btn-primary"} disabled={!text.trim() || transcribing} onClick={() => { saveText(); setMode("new"); }}>
            <FilePlus2 className="size-4" aria-hidden /> Nowy tekst
          </button>
          <button type="button" className="btn" disabled={!text.trim() || transcribing || Object.keys(library.works).length === 0} onClick={() => { saveText(); setMode("append"); }}>
            <TextCursorInput className="size-4" aria-hidden /> Dopisz do tekstu
          </button>
          <button type="button" className="btn-ghost ml-auto" onClick={discard}>
            <Trash2 className="size-4" aria-hidden /> Odrzuć
          </button>
        </div>
      )}
      {transcribing && <Hint>Zapisek odłożysz po przepisaniu: odłożony wcześniej zostałby bez przepisanej treści.</Hint>}
    </article>
  );
}

const LAST_SHELF_KEY = "skryba.inbox.shelf";
const FALLBACK_SHELF = "Szkice";

function NewWorkForm({ capture, text, onCancel }: { capture: Capture; text: string; onCancel(): void }) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  // Pierwszy nagłówek Markdown z zapisku staje się propozycją tytułu.
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  // Propozycja Claude (zbiór, tytuł, data z kartki) wypełnia formularz; autor może wszystko zmienić. Przychodzi
  // chwilę po przepisanej treści, a po ponownym przepisaniu jeszcze raz, więc formularz bywa już wtedy otwarty:
  // pole, którego autor nie ruszył, bierze ją także wtedy, a ruszone zostaje przy tym, co wpisał, choćby je wyczyścił.
  const suggestion = capture.suggestion;
  const [typedTitle, setTitle] = useState<string | null>(null);
  const [pickedShelf, setShelf] = useState<string | null>(null);
  const [pickedDate, setDate] = useState<string | null>(null);
  const [last] = useState(() => localStorage.getItem(LAST_SHELF_KEY));
  const pick = (name: string | null | undefined) => shelves.find((s) => s.name === name)?.name;
  const title = typedTitle ?? (suggestion?.title || heading);
  const shelf = pickedShelf ?? pick(suggestion?.shelf) ?? pick(last) ?? shelves.find((s) => s.kind === "collection")?.name ?? shelves[0]?.name ?? FALLBACK_SHELF;
  const date = pickedDate ?? entryDay(capture);
  const dateField = useRef<HTMLInputElement>(null);
  const kind: ShelfKind = shelves.find((s) => s.name === shelf)?.kind ?? "collection";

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
        fileAsNew(capture, shelves, { text, title, shelf, date });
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

function AppendForm({ capture, text, onCancel }: { capture: Capture; text: string; onCancel(): void }) {
  const { library } = useSync();
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    const q = fold(query.trim());
    return Object.values(library.works)
      .filter((w) => !w.trashed && (!q || fold(w.title).includes(q) || fold(w.shelf).includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 8);
  }, [library.works, query]);

  const appendTo = (workId: string) => {
    const work = library.works[workId];
    if (!work) return;
    const s = sync();
    const joined = work.text.trim() ? `${work.text.replace(/\s+$/, "")}\n\n${text.trim()}\n` : `${text.trim()}\n`;
    const reason =
      s.dispatch("work.revised", {
        workId,
        revisionId: newId(),
        baseRevisionId: work.headRevisionId,
        text: joined,
        origin: "capture",
        note: `Dopisano zapisek (${KIND[capture.kind].label.toLowerCase()})`,
      }) ?? s.dispatch("capture.filed", { captureId: capture.id, workId });
    if (reason) s.notify(reason);
    else go({ name: "work", workId });
  };

  return (
    <div className="space-y-2 rounded-lg bg-muted p-3">
      {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
      <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj po tytule lub zbiorze" aria-label="Szukaj tekstu" autoFocus />
      <ul className="space-y-0.5">
        {matches.map((work) => (
          <li key={work.id}>
            <button type="button" className="flex w-full items-baseline gap-2 rounded-lg px-3 py-2 text-left hover:bg-paper-3" onClick={() => appendTo(work.id)}>
              <span className="truncate font-serif text-[16px]">{work.title || "Bez tytułu"}</span>
              <span className="ml-auto shrink-0 text-xs text-ink-3">{work.shelf}</span>
            </button>
          </li>
        ))}
      </ul>
      {matches.length === 0 && <Hint>Nie ma tekstu o takim tytule.</Hint>}
      <button type="button" className="btn w-full" onClick={onCancel}>Anuluj</button>
    </div>
  );
}

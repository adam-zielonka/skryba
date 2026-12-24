import { Camera, Download, FileAudio, Mic, Square, Type } from "lucide-react";
import { type FocusEvent, useEffect, useMemo, useRef, useState } from "react";
import { type BlobRef, type CaptureKind, MAX_BLOB_BYTES, newId } from "@skryba/core";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useHold } from "../lib/busy.ts";
import { saveFile } from "../lib/download.ts";
import { clearCaptureDraft, loadCaptureDraft, saveCaptureDraft } from "../lib/draft.ts";
import { formatDay } from "../lib/history.ts";
import { AUDIO_ACCEPT, type Recording, type RecordingEnd, audioMime, canRecord, extensionFor, localStamp, mp4CreationTime, sha256Hex, startRecording } from "../lib/media.ts";
import { go } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
import { PhotoCapture } from "./PhotoCapture.tsx";
import { ErrorNote, Hint, Modal, Spinner, errorMessage } from "./ui.tsx";

type Tab = "text" | "photo" | "audio";

const TABS: { name: Tab; label: string; icon: typeof Type }[] = [
  { name: "text", label: "Tekst", icon: Type },
  { name: "photo", label: "Zdjęcie", icon: Camera },
  { name: "audio", label: "Głos", icon: Mic },
];

/** Jedna zakładka okna. Wszystkie trzy są zamontowane naraz, więc każda dostaje wiadomość, czy autor ją widzi. */
interface PanelProps {
  active: boolean;
  /** Mówi oknu, co w tej zakładce czeka na zapisanie (np. „wpisany tekst”), albo null, gdy nic. */
  onContent(what: string | null): void;
  onDone(): void;
}

/** Dyktowanie do otwartego tekstu: nagranie staje się zapiskiem, a jego numer wraca do edytora, który wstawi przepisaną treść. */
export interface Dictation {
  /** Tekst, do którego autor dyktuje: zapisek niesie go w `into`, więc serwer nie szuka mu zbioru. */
  workId: string;
  onAdded(captureId: string): void;
}

const RECORDING = "trwające nagranie";

/** „a”, „a i b”, „a, b i c”. */
const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} i ${parts.at(-1)}` : (parts[0] ?? ""));

interface Attachment {
  ref: BlobRef;
  url: string;
}

async function attach(blob: Blob, name: string): Promise<Attachment> {
  const sha = await sha256Hex(blob);
  await sync().stashBlob(sha, blob);
  return { ref: { sha, mime: blob.type, size: blob.size, name }, url: URL.createObjectURL(blob) };
}

/** Dopisuje zapisek; zwraca jego numer albo null, gdy biblioteka go nie przyjęła (powód idzie do autora). */
function addCapture(kind: CaptureKind, text: string, blobs: BlobRef[], recorded?: { date: string; time: string | null } | null, into?: string): string | null {
  const captureId = newId();
  const reason = sync().dispatch("capture.added", { captureId, kind, text, blobs, ...(recorded ? { recorded } : {}), ...(into ? { into } : {}) });
  if (reason) sync().notify(reason);
  return reason ? null : captureId;
}

/**
 * Okno szybkiego zapisku: tekst, zdjęcia kartek albo nagranie głosu. Z `dictate` jest oknem dyktowania
 * do otwartego tekstu: zostaje samo nagranie, a zapisek po przepisaniu trafia w miejsce kursora.
 */
export function CaptureSheet({ onClose, stay, dictate }: { onClose(): void; /** Zostań przy pisanym tekście zamiast przechodzić do Zebranych. */ stay?: boolean; dictate?: Dictation }) {
  const [tab, setTab] = useState<Tab>(dictate ? "audio" : "text");
  // Zakładki są zamontowane wszystkie naraz i tylko chowane: przejście do innej nie kasuje
  // wpisanego tekstu, przygotowanych zdjęć ani nagrania, także trwającego.
  const [content, setContent] = useState<Record<Tab, string | null>>({ text: null, photo: null, audio: null });
  /** Zakładka, z której zapisek już poszedł, zaczyna od nowa, gdy okno zostaje otwarte dla pozostałych. */
  const [round, setRound] = useState<Record<Tab, number>>({ text: 0, photo: 0, audio: 0 });
  const [asking, setAsking] = useState(false);
  /** Miejsce w oknie, w którym autor był ostatnio: tam wraca fokus, gdy po pytaniu zostaje przy zapisku. */
  const lastFocus = useRef<HTMLElement | null>(null);
  const remember = (event: FocusEvent<HTMLElement>) => void (lastFocus.current = event.target);
  const report = useMemo(() => {
    const to = (name: Tab) => (what: string | null) => setContent((now) => (now[name] === what ? now : { ...now, [name]: what }));
    return { text: to("text"), photo: to("photo"), audio: to("audio") };
  }, []);
  const waiting = TABS.flatMap((item) => content[item.name] ?? []);
  // Dopóki w oknie coś jest albo trwa nagrywanie, aplikacja nie przeładowuje się sama.
  useHold(waiting.length > 0);
  // Gdy to, o co pytało okno, zniknęło samo (np. wczytywany plik okazał się nieczytelny), pytanie
  // nie czeka w tle, żeby wyskoczyć przy następnym wpisanym słowie.
  useEffect(() => {
    if (waiting.length === 0) setAsking(false);
  }, [waiting.length]);

  const done = (from: Tab) => {
    // Podyktowane do tekstu: o tym, co dalej, mówi edytor, który czeka na przepisaną treść.
    if (dictate) return onClose();
    const left = TABS.filter((item) => item.name !== from && content[item.name]);
    const next = left[0];
    if (!next) {
      onClose();
      if (stay) sync().notify("Zapisek czeka w Zebranych.");
      else go({ name: "inbox" });
      return;
    }
    // W innej zakładce zostało coś niezapisanego: okno zostaje otwarte i pokazuje, co jeszcze czeka.
    setRound((now) => ({ ...now, [from]: now[from] + 1 }));
    setTab(next.name);
    sync().notify(`Zapisek czeka w Zebranych. W tym oknie zostało jeszcze: ${listed(left.flatMap((item) => content[item.name] ?? []))}.`);
  };

  // Escape, dotknięcie obok okna i przycisk zamknięcia przechodzą tędy: przy niezapisanej treści najpierw pytanie.
  const requestClose = () => {
    if (waiting.length > 0) setAsking(true);
    else onClose();
  };

  return (
    <>
      <Modal
        title={dictate ? "Dyktuj do tekstu" : "Nowy zapisek"}
        description={dictate ? "Serwer przepisze nagranie, a treść stanie w tekście tam, gdzie jest kursor. Nagranie zostaje przy tekście jako jego oryginał." : "Złap myśl teraz, miejsce dla niej znajdziesz później — trafi do Zebranych."}
        onClose={requestClose}
      >
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="tablist" hidden={dictate !== undefined} onFocus={remember}>
          {TABS.map((item) => {
            // Kropka przy zakładce, której autor nie widzi, a w której coś czeka albo trwa nagrywanie.
            const what = tab === item.name ? null : content[item.name];
            return (
              <button
                key={item.name}
                type="button"
                role="tab"
                aria-selected={tab === item.name}
                aria-label={what ? `${item.label}: ${what}` : undefined}
                onClick={() => setTab(item.name)}
                className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-medium pointer-coarse:h-10 ${tab === item.name ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                <item.icon className="size-4" aria-hidden /> {item.label}
                {what && <span className={`size-2 rounded-full ${what === RECORDING ? "recording-dot bg-del" : "bg-primary"}`} aria-hidden data-testid="tab-mark" />}
              </button>
            );
          })}
        </div>
        {/* Przy dyktowaniu do tekstu pozostałych zakładek nie ma: wpisany tam szkic zapisku czeka na zwykłe okno. */}
        {!dictate && (
          <>
            <div role="tabpanel" aria-label="Tekst" hidden={tab !== "text"} onFocus={remember}>
              <TextCapture key={round.text} active={tab === "text"} onContent={report.text} onDone={() => done("text")} />
            </div>
            <div role="tabpanel" aria-label="Zdjęcie" hidden={tab !== "photo"} onFocus={remember}>
              <PhotoCapture key={round.photo} active={tab === "photo"} onContent={report.photo} onDone={() => done("photo")} />
            </div>
          </>
        )}
        <div role="tabpanel" aria-label="Głos" hidden={tab !== "audio"} onFocus={remember}>
          <AudioCapture key={round.audio} active={tab === "audio"} onContent={report.audio} onDone={() => done("audio")} dictate={dictate} />
        </div>
      </Modal>
      <AlertDialog open={asking && waiting.length > 0} onOpenChange={setAsking}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // Pytania nie otworzył żaden przycisk, więc samo nie wie, dokąd oddać fokus: wraca tam, gdzie autor pisał.
            event.preventDefault();
            lastFocus.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{dictate ? "Porzucić to nagranie?" : "Porzucić ten zapisek?"}</AlertDialogTitle>
            <AlertDialogDescription>Niezapisane w tym oknie: {listed(waiting)}. Po porzuceniu nie da się tego odzyskać.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Wróć do zapisku</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                // Szkic zapisku pisanego należy do zwykłego okna: okno dyktowania go nie rusza.
                if (!dictate) clearCaptureDraft();
                onClose();
              }}
            >
              Porzuć
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function TextCapture({ active, onContent, onDone }: PanelProps) {
  // Szkic z tego urządzenia wraca po przeładowaniu strony albo zamknięciu aplikacji w pół zdania.
  const [text, setText] = useState(loadCaptureDraft);
  const field = useRef<HTMLTextAreaElement>(null);
  const what = text.trim() ? "wpisany tekst" : null;
  useEffect(() => onContent(what), [onContent, what]);
  // Powrót do zakładki oddaje fokus polu, tak jak otwarcie okna.
  useEffect(() => {
    if (active) field.current?.focus();
  }, [active]);
  const change = (next: string) => {
    setText(next);
    saveCaptureDraft(next);
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim() || !addCapture("text", text.trim(), [])) return;
        clearCaptureDraft();
        onDone();
      }}
    >
      {/* biome-ignore lint/a11y/noAutofocus: okno otwiera się po to, żeby od razu pisać */}
      <textarea ref={field} className="field prose-text min-h-48 py-2" value={text} onChange={(e) => change(e.target.value)} placeholder="Myśl, zdanie, początek sceny… Możesz też dyktować mikrofonem z klawiatury." lang="pl" aria-label="Treść nowego zapisku" autoFocus />
      <button type="submit" className="btn-primary w-full" disabled={!text.trim()}>
        Zapisz w Zebranych
      </button>
    </form>
  );
}

const MEBIBYTE = 1024 * 1024;
const megabytes = (bytes: number) => Math.round(bytes / MEBIBYTE);
/** Rozmiar pliku zaokrąglony w górę, żeby plik odrobinę za duży nie wyglądał na równy limitowi. */
const tooBig = (bytes: number) => `To nagranie ma ${Math.ceil(bytes / MEBIBYTE)} MB, a zapisek mieści najwyżej ${megabytes(MAX_BLOB_BYTES)} MB.`;

/** Co powiedzieć autorowi, gdy nagrywanie skończyło się bez jego udziału. */
const ENDED_ITSELF: Record<Exclude<RecordingEnd, "stopped">, string> = {
  limit: `Nagrywanie zatrzymało się samo, bo nagranie zbliżyło się do ${megabytes(MAX_BLOB_BYTES)} MB — tyle mieści jeden zapisek. Niczego nie ubyło: zapisz to nagranie, a ciąg dalszy nagraj jako następny zapisek.`,
  interrupted: "Nagrywanie przerwało się samo — tak bywa, gdy mikrofon przejmie rozmowa telefoniczna albo zostanie odłączony. To, co zdążyło się nagrać, zostało.",
};

/** iPhone lub iPad: tam nagrania z systemowego dyktafonu trzeba najpierw zapisać w Plikach. */
const APPLE_TOUCH = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

type Stamp = { date: string; time: string };

/** Nagranie gotowe do zapisania: odłożone na urządzeniu, z adresem do odsłuchu i chwilą powstania, jeśli plik ją podaje. */
interface Clip extends Attachment {
  recorded: Stamp | null;
}

function AudioCapture({ onContent, onDone, dictate }: PanelProps & { dictate?: Dictation }) {
  const { info } = useSync();
  const [phase, setPhase] = useState<"idle" | "starting" | "recording">("idle");
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  /** Nagranie, którego nie udało się odłożyć na urządzeniu albo które nie mieści się w zapisku: zostaje w pamięci okna. */
  const [loose, setLoose] = useState<{ blob: Blob; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Dlaczego nagrywanie skończyło się samo. */
  const [note, setNote] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const active = useRef<Recording | null>(null);
  const starting = useRef(false);
  const alive = useRef(true);
  /** To samo co `clip`, do sprzątania przy zamknięciu okna. */
  const held = useRef<Clip | null>(null);

  const what = phase === "recording" ? RECORDING : clip || loose ? "nagranie" : reading ? "wczytywane nagranie" : null;
  useEffect(() => onContent(what), [onContent, what]);

  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // Zamknięcie okna w trakcie nagrywania zwalnia mikrofon.
      active.current?.cancel();
      active.current = null;
      // Nagranie, które nie stało się zapiskiem, nie zostaje na urządzeniu.
      if (held.current) forget(held.current);
      held.current = null;
    };
  }, []);

  /** Nowe nagranie zajmuje miejsce poprzedniego; tamto znika z urządzenia, chyba że to ten sam plik. */
  const replace = (next: Clip | null) => {
    const old = held.current;
    held.current = next;
    setClip(next);
    if (!old) return;
    URL.revokeObjectURL(old.url);
    if (old.ref.sha !== next?.ref.sha) void sync().forgetBlob(old.ref.sha);
  };

  /**
   * Zachowuje nagranie przy urządzeniu i pokazuje je do odsłuchu; mówi wprost, gdy się nie da.
   * Nagranie zrobione tutaj nie przepada nigdy: gdy nie mieści się w zapisku albo urządzenie go
   * nie przyjmie, zostaje w pamięci okna i można je zapisać jako plik.
   */
  const keep = async (blob: Blob, name: string, recorded: Stamp | null, fromMic: boolean): Promise<void> => {
    if (blob.size > MAX_BLOB_BYTES) {
      if (fromMic) {
        replace(null);
        setLoose({ blob, name });
        // Zostaje jeden komunikat: uwaga o końcu nagrywania radziłaby zapisać nagranie w zapisku, w którym się nie mieści.
        setNote(null);
      }
      setError(fromMic ? `${tooBig(blob.size)} Zapisz je jako plik na urządzeniu, żeby nie przepadło.` : `${tooBig(blob.size)} Podziel je na części albo zapisz w mniejszej jakości.`);
      return;
    }
    let next: Attachment;
    try {
      next = await attach(blob, name);
    } catch {
      if (!alive.current) return;
      if (fromMic) {
        replace(null);
        setLoose({ blob, name });
        setError("Nie udało się zachować nagrania na tym urządzeniu — być może brakuje miejsca. Nagranie jest jeszcze w pamięci tego okna: zapisz je jako plik albo zwolnij miejsce i spróbuj ponownie.");
      } else {
        setError("Nie udało się zachować nagrania na tym urządzeniu. Zwolnij trochę miejsca i wybierz plik ponownie.");
      }
      return;
    }
    // Okno zamknięto w trakcie: nagranie nie ma już dokąd trafić.
    if (!alive.current) return forget(next);
    setLoose(null);
    setError(null);
    replace({ ...next, recorded });
  };

  /** Koniec nagrywania, bez względu na to, kto je zakończył. */
  const ended = (blob: Blob, why: RecordingEnd) => {
    active.current = null;
    if (!alive.current) return;
    setPhase("idle");
    if (blob.size === 0) {
      setError(why === "stopped" ? "To nagranie jest puste." : "Nagrywanie przerwało się, zanim cokolwiek się nagrało. Spróbuj jeszcze raz.");
      return;
    }
    if (why !== "stopped") setNote(ENDED_ITSELF[why]);
    void keep(blob, `nagranie.${extensionFor(blob.type)}`, null, true);
  };

  const start = async () => {
    // Drugie dotknięcie, zanim przeglądarka odda mikrofon, nie zaczyna drugiego nagrania.
    if (starting.current || active.current) return;
    starting.current = true;
    setPhase("starting");
    setError(null);
    setNote(null);
    try {
      const next = await startRecording(ended);
      // Okno zamknięto, zanim przeglądarka oddała mikrofon: tego nagrania nikt by już nie zatrzymał.
      if (!alive.current) return next.cancel();
      active.current = next;
      setSeconds(0);
      setPhase("recording");
    } catch (e) {
      if (!alive.current) return;
      setPhase("idle");
      setError(errorMessage(e));
    } finally {
      starting.current = false;
    }
  };

  const pick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setNote(null);
    const mime = audioMime(file.name, file.type);
    if (!mime) {
      setError("To nie wygląda na nagranie. Skryba przyjmuje pliki dźwiękowe, między innymi M4A, MP3 i WAV.");
      return;
    }
    // Rozmiar jest znany od razu: za dużego pliku nie ma po co wczytywać do pamięci.
    if (file.size === 0) {
      setError("To nagranie jest puste.");
      return;
    }
    if (file.size > MAX_BLOB_BYTES) {
      setError(`${tooBig(file.size)} Podziel je na części albo zapisz w mniejszej jakości.`);
      return;
    }
    setReading(true);
    try {
      // Kopia w pamięci z ustalonym rodzajem: plik z aplikacji Pliki albo z chmury bywa dostępny
      // tylko przez chwilę po wybraniu, a wysyłka na serwer może nastąpić dużo później.
      let data: ArrayBuffer;
      try {
        data = await file.arrayBuffer();
      } catch {
        if (alive.current) setError("Nie udało się wczytać tego pliku. Jeśli leży w chmurze, pobierz go najpierw na urządzenie i wybierz ponownie.");
        return;
      }
      // Chwila nagrania z metadanych pliku: propozycja daty i godziny wpisu.
      let moment: Date | null = null;
      try {
        moment = mp4CreationTime(data);
      } catch {
        // Plik w innym formacie albo uszkodzony nagłówek: nagranie zostaje, tylko bez daty.
      }
      await keep(new Blob([data], { type: mime }), file.name, moment ? localStamp(moment) : null, false);
    } finally {
      if (alive.current) setReading(false);
    }
  };

  const send = () => {
    const captureId = clip ? addCapture("audio", "", [clip.ref], clip.recorded, dictate?.workId) : null;
    if (!clip || !captureId) return;
    // Zapisek poszedł: jego plik czeka na urządzeniu na wysyłkę, sprzątamy tylko adres podglądu.
    URL.revokeObjectURL(clip.url);
    held.current = null;
    dictate?.onAdded(captureId);
    onDone();
  };

  const busy = phase === "starting" || reading;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-3">
      {dictate ? (
        <Hint>Nagraj to, co ma trafić do tekstu. Potem możesz pisać dalej: przepisana treść wróci w to samo miejsce. Gdy wyjdziesz z tekstu wcześniej, nagranie poczeka w Zebranych.</Hint>
      ) : (
        <Hint>
          Nagraj myśl albo całą scenę. Nagranie zostaje przy zapisku.{" "}
          {info?.transcription.available
            ? "Serwer przepisze je na tekst w tle."
            : "Automatyczne przepisywanie nie jest jeszcze włączone na serwerze — do tego czasu tekst dopiszesz ręcznie albo podyktujesz mikrofonem z klawiatury w zakładce Tekst."}
        </Hint>
      )}
      {note && (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="alert">
          {note}
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {phase === "recording" ? (
        <button type="button" className="btn-primary min-h-16 w-full text-base" onClick={() => active.current?.stop()}>
          <Square className="size-5" aria-hidden /> Zakończ nagranie
          <span className="recording-dot ml-2 size-2.5 rounded-full bg-current" aria-hidden />
          <span className="tabular-nums">{clock}</span>
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn min-h-16 text-base" onClick={() => void start()} disabled={!canRecord() || busy}>
            <Mic className="size-5" aria-hidden /> {phase === "starting" ? "Czekam na mikrofon…" : clip || loose ? "Nagraj od nowa" : "Nagraj"}
          </button>
          <label className="btn min-h-16 cursor-pointer text-base has-[:disabled]:pointer-events-none has-[:disabled]:opacity-50">
            <FileAudio className="size-5" aria-hidden /> Wybierz plik
            {/* Na iPhonie bez filtra: system wyszarza tam nagrania z własnego dyktafonu, gdy nie rozpozna ich rodzaju. */}
            <input type="file" accept={APPLE_TOUCH ? undefined : AUDIO_ACCEPT} className="sr-only" disabled={busy} onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
      )}
      {reading && <Spinner label="Wczytuję nagranie…" />}
      {APPLE_TOUCH && phase !== "recording" && !clip && !loose && (
        <Hint>
          Nagranie z Dyktafonu: dotknij przy nim „…” i wybierz „Zachowaj w Plikach”. Potem dotknij tutaj „Wybierz plik” i wskaż je w Plikach.
        </Hint>
      )}
      {!canRecord() && <Hint>Ta przeglądarka nie pozwala nagrywać; możesz wybrać gotowy plik dźwiękowy.</Hint>}
      {loose && phase !== "recording" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary flex-1" onClick={() => saveFile(loose.name, loose.blob)}>
            <Download className="size-4" aria-hidden /> Zapisz plik na urządzeniu
          </button>
          {loose.blob.size <= MAX_BLOB_BYTES && (
            <button type="button" className="btn" onClick={() => void keep(loose.blob, loose.name, null, true)}>
              Spróbuj ponownie
            </button>
          )}
        </div>
      )}
      {clip && phase !== "recording" && (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst powstaje z transkrypcji */}
          <audio controls src={clip.url} className="w-full" />
          {clip.recorded && !dictate && (
            <Hint>
              Nagrane: {formatDay(`${clip.recorded.date}T12:00:00`)}, {clip.recorded.time}. Ta data i godzina będą propozycją przy odkładaniu zapisku.
            </Hint>
          )}
          {/* Dopóki wczytuje się plik, który ma zastąpić to nagranie, nie da się zapisać poprzedniego zamiast niego. */}
          <button type="button" className="btn-primary w-full" onClick={send} disabled={reading}>
            {dictate ? "Przepisz i wstaw w tekst" : "Zapisz w Zebranych"}
          </button>
        </>
      )}
    </div>
  );
}

/** Plik odłożony dla zapisku, który nie powstał: adres podglądu i kopia na urządzeniu nie są już potrzebne. */
function forget(item: Attachment): void {
  URL.revokeObjectURL(item.url);
  void sync().forgetBlob(item.ref.sha);
}

import { Camera, FileAudio, Mic, Square, Type } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type BlobRef, type CaptureKind, MAX_BLOB_BYTES, newId } from "@skryba/core";
import { formatDay } from "../lib/history.ts";
import { AUDIO_ACCEPT, type Recording, audioMime, canRecord, extensionFor, localStamp, mp4CreationTime, sha256Hex, startRecording } from "../lib/media.ts";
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

interface Attachment {
  ref: BlobRef;
  url: string;
}

async function attach(blob: Blob, name: string): Promise<Attachment> {
  const sha = await sha256Hex(blob);
  await sync().stashBlob(sha, blob);
  return { ref: { sha, mime: blob.type, size: blob.size, name }, url: URL.createObjectURL(blob) };
}

function addCapture(kind: CaptureKind, text: string, blobs: BlobRef[], recorded?: { date: string; time: string | null } | null): boolean {
  const reason = sync().dispatch("capture.added", { captureId: newId(), kind, text, blobs, ...(recorded ? { recorded } : {}) });
  if (reason) sync().notify(reason);
  return !reason;
}

/** Okno szybkiego zapisku: tekst, zdjęcia kartek albo nagranie głosu. */
export function CaptureSheet({ onClose, stay }: { onClose(): void; /** Zostań przy pisanym tekście zamiast przechodzić do Zebranych. */ stay?: boolean }) {
  const [tab, setTab] = useState<Tab>("text");
  const done = () => {
    onClose();
    if (stay) sync().notify("Zapisek czeka w Zebranych.");
    else go({ name: "inbox" });
  };
  return (
    <Modal title="Nowy zapisek" description="Złap myśl teraz, miejsce dla niej znajdziesz później — trafi do Zebranych." onClose={onClose}>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.name}
            type="button"
            role="tab"
            aria-selected={tab === item.name}
            onClick={() => setTab(item.name)}
            className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-medium pointer-coarse:h-10 ${tab === item.name ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            <item.icon className="size-4" aria-hidden /> {item.label}
          </button>
        ))}
      </div>
      {tab === "text" && <TextCapture onDone={done} />}
      {tab === "photo" && <PhotoCapture onDone={done} />}
      {tab === "audio" && <AudioCapture onDone={done} />}
    </Modal>
  );
}

function TextCapture({ onDone }: { onDone(): void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && addCapture("text", text.trim(), [])) onDone();
      }}
    >
      {/* biome-ignore lint/a11y/noAutofocus: okno otwiera się po to, żeby od razu pisać */}
      <textarea className="field prose-text min-h-48 py-2" value={text} onChange={(e) => setText(e.target.value)} placeholder="Myśl, zdanie, początek sceny… Możesz też dyktować mikrofonem z klawiatury." lang="pl" autoFocus />
      <button type="submit" className="btn-primary w-full" disabled={!text.trim()}>
        Zapisz w Zebranych
      </button>
    </form>
  );
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** iPhone lub iPad: tam nagrania z systemowego dyktafonu trzeba najpierw zapisać w Plikach. */
const APPLE_TOUCH = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

function AudioCapture({ onDone }: { onDone(): void }) {
  const { info } = useSync();
  const [recording, setRecording] = useState<Recording | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Attachment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  /** Kiedy powstało wybrane nagranie, jeśli plik to mówi. */
  const [recorded, setRecorded] = useState<{ date: string; time: string } | null>(null);
  const active = useRef<Recording | null>(null);

  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [recording]);

  // Zamknięcie okna w trakcie nagrywania zwalnia mikrofon.
  useEffect(() => () => active.current?.cancel(), []);

  const start = async () => {
    setError(null);
    setClip(null);
    setRecorded(null);
    setSeconds(0);
    try {
      const next = await startRecording();
      active.current = next;
      setRecording(next);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  /** Zachowuje nagranie przy urządzeniu i pokazuje je do odsłuchu; mówi wprost, gdy się nie da. */
  const keep = async (blob: Blob, name: string) => {
    if (blob.size === 0) {
      setError("To nagranie jest puste.");
      return;
    }
    if (blob.size > MAX_BLOB_BYTES) {
      setError(`To nagranie ma ${megabytes(blob.size)} MB, a zapisek mieści najwyżej ${megabytes(MAX_BLOB_BYTES)} MB. Podziel je na części albo zapisz w mniejszej jakości.`);
      return;
    }
    setClip(await attach(blob, name));
  };

  const stop = async () => {
    if (!recording) return;
    const blob = await recording.stop();
    active.current = null;
    setRecording(null);
    try {
      await keep(blob, `nagranie.${extensionFor(blob.type)}`);
    } catch {
      setError("Nie udało się zachować nagrania na tym urządzeniu. Zwolnij trochę miejsca i nagraj ponownie.");
    }
  };

  const pick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setClip(null);
    setRecorded(null);
    const mime = audioMime(file.name, file.type);
    if (!mime) {
      setError("To nie wygląda na nagranie. Skryba przyjmuje pliki dźwiękowe, między innymi M4A, MP3 i WAV.");
      return;
    }
    setReading(true);
    try {
      // Kopia w pamięci z ustalonym rodzajem: plik z aplikacji Pliki albo z chmury bywa dostępny
      // tylko przez chwilę po wybraniu, a wysyłka na serwer może nastąpić dużo później.
      const data = await file.arrayBuffer();
      await keep(new Blob([data], { type: mime }), file.name);
      // Chwila nagrania z metadanych pliku: propozycja daty i godziny wpisu.
      let moment: Date | null = null;
      try {
        moment = mp4CreationTime(data);
      } catch {
        // Plik w innym formacie albo uszkodzony nagłówek: nagranie zostaje, tylko bez daty.
      }
      setRecorded(moment ? localStamp(moment) : null);
    } catch {
      setError("Nie udało się wczytać tego pliku. Jeśli leży w chmurze, pobierz go najpierw na urządzenie i wybierz ponownie.");
    } finally {
      setReading(false);
    }
  };

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-3">
      <Hint>
        Nagraj myśl albo całą scenę. Nagranie zostaje przy zapisku.{" "}
        {info?.transcription.available
          ? "Serwer przepisze je na tekst w tle."
          : "Automatyczne przepisywanie nie jest jeszcze włączone na serwerze — do tego czasu tekst dopiszesz ręcznie albo podyktujesz mikrofonem z klawiatury w zakładce Tekst."}
      </Hint>
      {error && <ErrorNote>{error}</ErrorNote>}
      {recording ? (
        <button type="button" className="btn-primary min-h-16 w-full text-base" onClick={stop}>
          <Square className="size-5" aria-hidden /> Zakończ nagranie
          <span className="recording-dot ml-2 size-2.5 rounded-full bg-current" aria-hidden />
          <span className="tabular-nums">{clock}</span>
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn min-h-16 text-base" onClick={start} disabled={!canRecord()}>
            <Mic className="size-5" aria-hidden /> {clip ? "Nagraj od nowa" : "Nagraj"}
          </button>
          <label className="btn min-h-16 cursor-pointer text-base">
            <FileAudio className="size-5" aria-hidden /> Wybierz plik
            {/* Na iPhonie bez filtra: system wyszarza tam nagrania z własnego dyktafonu, gdy nie rozpozna ich rodzaju. */}
            <input type="file" accept={APPLE_TOUCH ? undefined : AUDIO_ACCEPT} className="sr-only" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
      )}
      {reading && <Spinner label="Wczytuję nagranie…" />}
      {APPLE_TOUCH && !recording && !clip && (
        <Hint>
          Nagranie z Dyktafonu: dotknij przy nim „…” i wybierz „Zachowaj w Plikach”. Potem dotknij tutaj „Wybierz plik” i wskaż je w Plikach.
        </Hint>
      )}
      {!canRecord() && <Hint>Ta przeglądarka nie pozwala nagrywać; możesz wybrać gotowy plik dźwiękowy.</Hint>}
      {clip && !recording && (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst powstaje z transkrypcji */}
          <audio controls src={clip.url} className="w-full" />
          {recorded && (
            <Hint>
              Nagrane: {formatDay(`${recorded.date}T12:00:00`)}, {recorded.time}. Ta data i godzina będą propozycją przy odkładaniu zapisku.
            </Hint>
          )}
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() => {
              if (addCapture("audio", "", [clip.ref], recorded)) onDone();
            }}
          >
            Zapisz w Zebranych
          </button>
        </>
      )}
    </div>
  );
}

import { Camera, FileAudio, Images, Mic, Square, Type } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type BlobRef, type CaptureKind, newId } from "@skryba/core";
import { type Recording, canRecord, extensionFor, sha256Hex, shrinkImage, startRecording } from "../lib/media.ts";
import { plural } from "../lib/history.ts";
import { go } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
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

function addCapture(kind: CaptureKind, text: string, blobs: BlobRef[]): boolean {
  const reason = sync().dispatch("capture.added", { captureId: newId(), kind, text, blobs });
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

function PhotoCapture({ onDone }: { onDone(): void }) {
  const { info } = useSync();
  const [pages, setPages] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const added: Attachment[] = [];
      for (const file of files) {
        const jpeg = await shrinkImage(file);
        added.push(await attach(jpeg, `${file.name.replace(/\.[^.]+$/, "") || "kartka"}.jpg`));
      }
      setPages((list) => [...list, ...added]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Hint>
        Sfotografuj kartki po kolei. Claude przepisze pismo na tekst, a zdjęcia zostaną przy zapisku, żebyś mógł porównać.
      </Hint>
      {info && !info.ai.available && (
        <Hint>Na serwerze nie ma teraz klucza API, więc zdjęcia zostaną zachowane, a przepisanie poczeka.</Hint>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="btn cursor-pointer">
          <Camera className="size-4" aria-hidden /> Zrób zdjęcie
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="btn cursor-pointer">
          <Images className="size-4" aria-hidden /> Wybierz z galerii
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {busy && <Spinner label="Przygotowuję zdjęcie…" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {pages.length > 0 && (
        <ol className="grid grid-cols-3 gap-2">
          {pages.map((page, index) => (
            <li key={page.ref.sha} className="relative">
              <img src={page.url} alt={`Kartka ${index + 1}`} className="aspect-[3/4] w-full rounded-lg border border-line object-cover" />
              <span className="absolute top-1 left-1 rounded bg-ink/80 px-1.5 text-xs font-semibold text-paper">{index + 1}</span>
              <button type="button" className="absolute top-1 right-1 rounded bg-ink/80 px-1.5 text-xs font-semibold text-paper" onClick={() => setPages((list) => list.filter((p) => p !== page))}>
                usuń
              </button>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="btn-primary w-full"
        disabled={pages.length === 0 || busy}
        onClick={() => {
          if (addCapture("photo", "", pages.map((p) => p.ref))) onDone();
        }}
      >
        Wyślij do przepisania{pages.length > 1 ? ` (${plural(pages.length, "kartka", "kartki", "kartek")})` : ""}
      </button>
    </div>
  );
}

function AudioCapture({ onDone }: { onDone(): void }) {
  const { info } = useSync();
  const [recording, setRecording] = useState<Recording | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Attachment | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    setSeconds(0);
    try {
      const next = await startRecording();
      active.current = next;
      setRecording(next);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const stop = async () => {
    if (!recording) return;
    const blob = await recording.stop();
    active.current = null;
    setRecording(null);
    setClip(await attach(blob, `nagranie.${extensionFor(blob.type)}`));
  };

  const pick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("audio/") && file.type !== "video/mp4" && file.type !== "video/webm") {
      setError("To nie wygląda na plik dźwiękowy.");
      return;
    }
    setClip(await attach(file, file.name));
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
            <input type="file" accept="audio/*,video/mp4,video/webm" className="sr-only" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
      )}
      {!canRecord() && <Hint>Ta przeglądarka nie pozwala nagrywać; możesz wybrać gotowy plik dźwiękowy.</Hint>}
      {clip && !recording && (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst powstaje z transkrypcji */}
          <audio controls src={clip.url} className="w-full" />
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() => {
              if (addCapture("audio", "", [clip.ref])) onDone();
            }}
          >
            Zapisz w Zebranych
          </button>
        </>
      )}
    </div>
  );
}

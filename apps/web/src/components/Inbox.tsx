import { ArrowLeft, Camera, FilePlus2, Mic, RefreshCw, TextCursorInput, Trash2, Type } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type BlobRef, type Capture, fold, newId, shelves } from "@skryba/core";
import { formatRelative } from "../lib/history.ts";
import { go } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
import { today } from "./Library.tsx";
import { Chip, ErrorNote, Hint, Spinner } from "./ui.tsx";

/** Adres pliku: najpierw kopia czekająca na tym urządzeniu, potem serwer. */
function useBlobUrl(ref: BlobRef): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    let cancelled = false;
    void sync()
      .localBlob(ref.sha)
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          revoke = URL.createObjectURL(blob);
          setUrl(revoke);
        } else {
          setUrl(sync().backend.blobUrl(ref.sha));
        }
      });
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [ref.sha]);
  return url;
}

function Photo({ blob, index }: { blob: BlobRef; index: number }) {
  const url = useBlobUrl(blob);
  if (!url) return <div className="aspect-[3/4] w-24 shrink-0 rounded-lg bg-paper-3" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="shrink-0">
      <img src={url} alt={`Kartka ${index + 1}`} loading="lazy" className="aspect-[3/4] w-24 rounded-lg border border-line object-cover" />
    </a>
  );
}

function Sound({ blob }: { blob: BlobRef }) {
  const url = useBlobUrl(blob);
  // biome-ignore lint/a11y/useMediaCaption: nagranie własnego głosu autora, tekst jest poniżej
  return url ? <audio controls preload="metadata" src={url} className="w-full" /> : null;
}

const KIND = {
  text: { label: "Tekst", icon: Type },
  photo: { label: "Zdjęcie", icon: Camera },
  audio: { label: "Nagranie", icon: Mic },
} as const;

export function Inbox() {
  const { library } = useSync();
  const captures = useMemo(
    () =>
      Object.values(library.captures)
        .filter((c) => c.status !== "filed" && c.status !== "discarded")
        .sort((a, b) => b.at.localeCompare(a.at)),
    [library.captures],
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-1 border-b border-line px-2 py-2 safe-top min-[900px]:px-6">
        <button type="button" className="btn-ghost min-[900px]:hidden" onClick={() => go({ name: "library" })} aria-label="Wróć do biblioteki">
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <h1 className="px-2 font-serif text-xl font-semibold min-[900px]:text-2xl">Skrzynka zapisków</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-4 px-4 py-5 pb-28">
          {captures.length === 0 ? (
            <Hint>
              Skrzynka jest pusta. Tu trafia wszystko, co złapiesz w biegu przyciskiem „Zapisek”: tekst, zdjęcia kartek
              i nagrania. Stąd odkładasz je na półkę jako nowy utwór albo dopisujesz do istniejącego.
            </Hint>
          ) : (
            captures.map((capture) => <CaptureCard key={capture.id} capture={capture} />)
          )}
        </div>
      </div>
    </div>
  );
}

function CaptureCard({ capture }: { capture: Capture }) {
  const { library, link } = useSync();
  const [text, setText] = useState(capture.text);
  const [mode, setMode] = useState<"idle" | "new" | "append">("idle");
  const kind = KIND[capture.kind];

  // Tekst z serwera (np. gotowa transkrypcja) zastępuje lokalny, o ile autor go nie zmienił.
  const [seen, setSeen] = useState(capture.text);
  if (capture.text !== seen) {
    setSeen(capture.text);
    if (text === seen) setText(capture.text);
  }

  const saveText = () => {
    if (text !== capture.text) sync().dispatch("capture.text-set", { captureId: capture.id, text });
  };

  const retry = () => {
    void sync()
      .backend.processCapture(capture.id)
      .catch(() => sync().notify("Nie udało się zlecić przepisania. Spróbuj, gdy wróci połączenie."));
  };

  return (
    <article className="card space-y-3 p-4">
      <header className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <Chip>
          <kind.icon className="mr-1 size-3.5" aria-hidden /> {kind.label}
        </Chip>
        <span>
          {formatRelative(capture.at)} · {capture.device}
        </span>
        {capture.engine && <span className="text-ink-3">· przepisał {capture.engine}</span>}
      </header>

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
          <button type="button" className="btn" onClick={retry} disabled={link !== "online"}>
            <RefreshCw className="size-4" aria-hidden /> Spróbuj ponownie
          </button>
        </div>
      )}

      <textarea
        className="field prose-text min-h-32 py-2"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={saveText}
        lang="pl"
        placeholder={capture.kind === "text" ? "Treść zapisku" : "Tu pojawi się przepisany tekst. Możesz go też wpisać lub poprawić ręcznie."}
        aria-label="Treść zapisku"
      />

      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!text.trim()} onClick={() => { saveText(); setMode("new"); }}>
            <FilePlus2 className="size-4" aria-hidden /> Nowy utwór
          </button>
          <button type="button" className="btn" disabled={!text.trim() || Object.keys(library.works).length === 0} onClick={() => { saveText(); setMode("append"); }}>
            <TextCursorInput className="size-4" aria-hidden /> Dopisz do utworu
          </button>
          <button type="button" className="btn-ghost ml-auto" onClick={() => sync().dispatch("capture.discarded", { captureId: capture.id })}>
            <Trash2 className="size-4" aria-hidden /> Odrzuć
          </button>
        </div>
      )}
      {mode === "new" && <NewWorkForm capture={capture} text={text} onCancel={() => setMode("idle")} />}
      {mode === "append" && <AppendForm capture={capture} text={text} onCancel={() => setMode("idle")} />}
    </article>
  );
}

function NewWorkForm({ capture, text, onCancel }: { capture: Capture; text: string; onCancel(): void }) {
  const { library } = useSync();
  const names = shelves(library).map((s) => s.name);
  // Pierwszy nagłówek Markdown z zapisku staje się propozycją tytułu.
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const [title, setTitle] = useState(heading);
  const [shelf, setShelf] = useState(names[0] ?? "Szkice");
  const [date, setDate] = useState(capture.at.slice(0, 10) || today());

  return (
    <form
      className="space-y-2 rounded-lg bg-paper-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const workId = newId();
        const s = sync();
        const reason =
          s.dispatch("work.created", {
            workId,
            revisionId: newId(),
            title: title.trim(),
            shelf: shelf.trim() || "Szkice",
            date: date || null,
            text: text.trim(),
            origin: "capture",
            note: `Z zapisku (${KIND[capture.kind].label.toLowerCase()})`,
          }) ?? s.dispatch("capture.filed", { captureId: capture.id, workId });
        if (reason) s.notify(reason);
        else go({ name: "work", workId });
      }}
    >
      <label className="block text-sm">
        <span className="label">Tytuł</span>
        {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
        <input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Można nadać później" autoFocus />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm">
          <span className="label">Półka</span>
          <input className="field mt-1" value={shelf} onChange={(e) => setShelf(e.target.value)} list="inbox-shelves" />
          <datalist id="inbox-shelves">
            {names.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>
        <label className="block text-sm">
          <span className="label">Data</span>
          <input type="date" className="field mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">Utwórz utwór</button>
        <button type="button" className="btn" onClick={onCancel}>Anuluj</button>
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
    <div className="space-y-2 rounded-lg bg-paper-2 p-3">
      {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
      <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj utworu po tytule lub półce" aria-label="Szukaj utworu" autoFocus />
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
      {matches.length === 0 && <Hint>Nie ma utworu o takim tytule.</Hint>}
      <button type="button" className="btn w-full" onClick={onCancel}>Anuluj</button>
    </div>
  );
}

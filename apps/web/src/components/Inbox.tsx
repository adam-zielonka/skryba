import { Camera, FilePlus2, Inbox as InboxIcon, Mic, PenLine, RefreshCw, Sparkles, TextCursorInput, Trash2, Type } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type BlobRef, type Capture, type ShelfKind, type ShelfView, fold, newId, shelfViews } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createShelf, today } from "../lib/actions.ts";
import { formatDay, formatRelative, plural } from "../lib/history.ts";
import { KIND_META } from "../lib/meta.ts";
import { go } from "../lib/router.ts";
import { useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";
import { Page, PageHeader } from "./bits.tsx";
import { KINDS } from "./shelf.tsx";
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

/** Skąd pochodzi data: z kartki czy z nagrania. */
const whenSource = (capture: Capture) => (capture.kind === "audio" ? "nagrane" : "na kartce");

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
            <CaptureCard key={capture.id} capture={capture} />
          ))}
        </div>
      )}
    </Page>
  );
}

function CaptureCard({ capture }: { capture: Capture }) {
  const { library, link } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  const suggestion = capture.suggestion;
  const suggested = shelves.find((s) => s.name === suggestion?.shelf);
  const written = writtenLabel(capture);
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
        {capture.from && <span>· z tej samej serii zdjęć</span>}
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
              {written && <>{capture.kind === "audio" ? "Nagrane" : "Na kartce"}: {written}.</>}
            </p>
            {suggested && suggestion?.reason && <p className="text-xs text-muted-foreground">{suggestion.reason}</p>}
          </div>
        </div>
      )}

      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          {suggested && suggestion && (
            <button
              type="button"
              className="btn-primary"
              disabled={!text.trim()}
              onClick={() => {
                saveText();
                fileAsNew(capture, shelves, { text, title: suggestion.title, shelf: suggested.name, date: whenOf(capture).date ?? capture.at.slice(0, 10) });
              }}
            >
              <Sparkles className="size-4" aria-hidden /> Odłóż do: {suggested.name}
            </button>
          )}
          <button type="button" className={suggested ? "btn" : "btn-primary"} disabled={!text.trim()} onClick={() => { saveText(); setMode("new"); }}>
            <FilePlus2 className="size-4" aria-hidden /> Nowy tekst
          </button>
          <button type="button" className="btn" disabled={!text.trim() || Object.keys(library.works).length === 0} onClick={() => { saveText(); setMode("append"); }}>
            <TextCursorInput className="size-4" aria-hidden /> Dopisz do tekstu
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

const LAST_SHELF_KEY = "skryba.inbox.shelf";
const FALLBACK_SHELF = "Szkice";

function NewWorkForm({ capture, text, onCancel }: { capture: Capture; text: string; onCancel(): void }) {
  const { library } = useSync();
  const shelves = useMemo(() => shelfViews(library), [library]);
  // Pierwszy nagłówek Markdown z zapisku staje się propozycją tytułu.
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  // Propozycja Claude (zbiór, tytuł, data z kartki) wypełnia formularz; autor może wszystko zmienić.
  const suggestion = capture.suggestion;
  const [title, setTitle] = useState(suggestion?.title || heading);
  const [shelf, setShelf] = useState(() => {
    const last = localStorage.getItem(LAST_SHELF_KEY);
    const pick = (name: string | null | undefined) => shelves.find((s) => s.name === name)?.name;
    return pick(suggestion?.shelf) ?? pick(last) ?? shelves.find((s) => s.kind === "collection")?.name ?? shelves[0]?.name ?? FALLBACK_SHELF;
  });
  const [date, setDate] = useState(whenOf(capture).date ?? (capture.at.slice(0, 10) || today()));
  const kind: ShelfKind = shelves.find((s) => s.name === shelf)?.kind ?? "collection";

  return (
    <form
      className="flex flex-col gap-3 rounded-lg bg-muted p-3"
      onSubmit={(event) => {
        event.preventDefault();
        fileAsNew(capture, shelves, { text, title, shelf, date });
      }}
    >
      <label className="block text-sm">
        <span className="label">Tytuł</span>
        {/* biome-ignore lint/a11y/noAutofocus: formularz otwiera się na wyraźne życzenie */}
        <input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Można nadać później" autoFocus />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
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
            <input type="date" className="field mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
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
      <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj tekstu po tytule lub zbiorze" aria-label="Szukaj tekstu" autoFocus />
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

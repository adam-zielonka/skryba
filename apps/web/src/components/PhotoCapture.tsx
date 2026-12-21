import { ArrowLeft, ArrowRight, Camera, Images, RotateCw, Scissors, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type BlobRef, newId } from "@skryba/core";
import { Switch } from "@/components/ui/switch";
import { plural } from "../lib/history.ts";
import { rotateImage, sha256Hex, shrinkImage } from "../lib/media.ts";
import { sync, useSync } from "../sync.ts";
import { ErrorNote, Hint, Spinner, errorMessage } from "./ui.tsx";

/** Jedna kartka w oknie dodawania; `startsNew` zaczyna od niej kolejny zapisek. */
export interface Page {
  ref: BlobRef;
  url: string;
  blob: Blob;
  startsNew: boolean;
}

/** Kartki zebrane w zapiski: każda z `startsNew` otwiera następny, pierwsza zawsze pierwszy. */
export function groupPages<T extends { startsNew: boolean }>(pages: T[]): T[][] {
  const groups: T[][] = [];
  for (const page of pages) {
    const last = groups.at(-1);
    if (!last || page.startsNew) groups.push([page]);
    else last.push(page);
  }
  return groups;
}

/** Przesuwa kartkę o jedno miejsce; granice zapisków zostają tam, gdzie były. */
export function movePage<T extends { startsNew: boolean }>(pages: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  const a = pages[index];
  const b = pages[target];
  if (!a || !b) return pages;
  const next = [...pages];
  next[index] = { ...b, startsNew: a.startsNew };
  next[target] = { ...a, startsNew: b.startsNew };
  return next;
}

/** Usuwa kartkę; jeśli zaczynała zapisek, zaczyna go następna. */
export function removePage<T extends { startsNew: boolean }>(pages: T[], index: number): T[] {
  const removed = pages[index];
  if (!removed) return pages;
  return pages.flatMap((page, i) => (i === index ? [] : [i === index + 1 && removed.startsNew ? { ...page, startsNew: true } : page]));
}

const SPLIT_KEY = "skryba.capture.split";

async function toPage(blob: Blob, name: string, startsNew: boolean): Promise<Page> {
  const sha = await sha256Hex(blob);
  await sync().stashBlob(sha, blob);
  return { ref: { sha, mime: blob.type, size: blob.size, name }, url: URL.createObjectURL(blob), blob, startsNew };
}

/**
 * Zdjęcia kartek: po jednym z aparatu albo cała seria z galerii, także przeciągnięta lub wklejona.
 * Kartki można ułożyć, obrócić i podzielić na kilka zapisków; wpisy z różnych dni rozdzieli Claude.
 */
export function PhotoCapture({ onDone }: { onDone(): void }) {
  const { info } = useSync();
  const [pages, setPages] = useState<Page[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextNew, setNextNew] = useState(false);
  const [split, setSplit] = useState(() => localStorage.getItem(SPLIT_KEY) !== "0");
  const startNext = useRef(false);
  startNext.current = nextNew;
  const busy = progress !== null;

  const add = async (files: Iterable<File> | null) => {
    const list = [...(files ?? [])].filter((file) => file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name));
    if (list.length === 0) return;
    setError(null);
    try {
      for (const [index, file] of list.entries()) {
        setProgress({ done: index, total: list.length });
        const jpeg = await shrinkImage(file);
        const page = await toPage(jpeg, `${file.name.replace(/\.[^.]+$/, "") || "kartka"}.jpg`, startNext.current);
        startNext.current = false;
        setNextNew(false);
        // To samo zdjęcie wybrane drugi raz nie dubluje kartki.
        setPages((current) => (current.some((p) => p.ref.sha === page.ref.sha) ? current : [...current, { ...page, startsNew: page.startsNew && current.length > 0 }]));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };
  const addRef = useRef(add);
  addRef.current = add;

  // Wklejenie zdjęcia ze schowka (zrzut, skan) działa jak wybranie pliku.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.some((file) => file.type.startsWith("image/"))) {
        event.preventDefault();
        void addRef.current(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const groups = groupPages(pages);
  const index = pages.findIndex((page) => page.ref.sha === selected);
  const current = index >= 0 ? pages[index] : undefined;

  const rotate = async (page: Page) => {
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      const turned = await toPage(await rotateImage(page.blob), page.ref.name, page.startsNew);
      URL.revokeObjectURL(page.url);
      setPages((list) => list.map((p) => (p.ref.sha === page.ref.sha ? turned : p)));
      setSelected(turned.ref.sha);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };

  const send = () => {
    for (const group of groups) {
      const reason = sync().dispatch("capture.added", { captureId: newId(), kind: "photo", text: "", blobs: group.map((page) => page.ref), ...(split ? { split: true } : {}) });
      if (reason) return sync().notify(reason);
    }
    onDone();
  };

  const count =
    groups.length > 1
      ? ` (${plural(groups.length, "zapisek", "zapiski", "zapisków")}, ${plural(pages.length, "kartka", "kartki", "kartek")})`
      : pages.length > 1
        ? ` (${plural(pages.length, "kartka", "kartki", "kartek")})`
        : "";

  return (
    <div
      className="space-y-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void add(event.dataTransfer.files);
      }}
    >
      {pages.length === 0 && <Hint>Sfotografuj kartki po kolei albo wybierz całą serię z galerii. Claude przepisze pismo na tekst, a zdjęcia zostaną przy zapisku, żebyś mógł porównać.</Hint>}
      {info && !info.ai.available && <Hint>Na serwerze nie ma teraz klucza API, więc zdjęcia zostaną zachowane, a przepisanie poczeka.</Hint>}

      {groups.map((group, g) => (
        <section key={group[0]?.ref.sha} className="space-y-1.5" aria-label={`Zapisek ${g + 1}`}>
          {groups.length > 1 && (
            <h3 className="text-xs font-medium text-muted-foreground">
              Zapisek {g + 1} · {plural(group.length, "kartka", "kartki", "kartek")}
            </h3>
          )}
          <ol className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {group.map((page, i) => (
              <li key={page.ref.sha}>
                <button
                  type="button"
                  aria-pressed={selected === page.ref.sha}
                  aria-label={`Kartka ${i + 1}${groups.length > 1 ? `, zapisek ${g + 1}` : ""}`}
                  onClick={() => setSelected(selected === page.ref.sha ? null : page.ref.sha)}
                  className={`relative block w-full overflow-hidden rounded-lg border focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${selected === page.ref.sha ? "border-primary ring-2 ring-primary" : "border-line"}`}
                >
                  <img src={page.url} alt="" className="aspect-[3/4] w-full object-cover" />
                  <span className="absolute top-1 left-1 rounded bg-ink/80 px-1.5 text-xs font-semibold text-paper">{i + 1}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}

      {current && (
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1" role="toolbar" aria-label="Wybrana kartka">
          <button type="button" className="btn-ghost" disabled={index === 0 || busy} onClick={() => setPages((list) => movePage(list, index, -1))}>
            <ArrowLeft className="size-4" aria-hidden /> Wcześniej
          </button>
          <button type="button" className="btn-ghost" disabled={index === pages.length - 1 || busy} onClick={() => setPages((list) => movePage(list, index, 1))}>
            Później <ArrowRight className="size-4" aria-hidden />
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void rotate(current)}>
            <RotateCw className="size-4" aria-hidden /> Obróć
          </button>
          {index > 0 && (
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => setPages((list) => list.map((p, i) => (i === index ? { ...p, startsNew: !p.startsNew } : p)))}>
              {current.startsNew ? <Undo2 className="size-4" aria-hidden /> : <Scissors className="size-4" aria-hidden />}
              {current.startsNew ? "Połącz z poprzednim" : "Nowy zapisek od tej kartki"}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost ml-auto"
            disabled={busy}
            onClick={() => {
              URL.revokeObjectURL(current.url);
              setPages((list) => removePage(list, index));
              setSelected(null);
            }}
          >
            <Trash2 className="size-4" aria-hidden /> Usuń
          </button>
        </div>
      )}
      {pages.length > 0 && !current && <Hint>Dotknij kartki, żeby ją obrócić, przesunąć, usunąć albo zacząć od niej kolejny zapisek.</Hint>}

      <div className="grid grid-cols-2 gap-2">
        <label className="btn cursor-pointer">
          <Camera className="size-4" aria-hidden /> {pages.length > 0 ? "Kolejne zdjęcie" : "Zrób zdjęcie"}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="btn cursor-pointer">
          <Images className="size-4" aria-hidden /> {pages.length > 0 ? "Dodaj z galerii" : "Wybierz z galerii"}
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {pages.length > 0 && (
        <button type="button" className="btn-ghost w-full" aria-pressed={nextNew} onClick={() => setNextNew(!nextNew)}>
          <Scissors className="size-4" aria-hidden />
          {nextNew ? `Następne zdjęcie zacznie zapisek ${groups.length + 1} — cofnij` : "Następne zdjęcia jako kolejny zapisek"}
        </button>
      )}
      {progress && <Spinner label={progress.total > 1 ? `Przygotowuję zdjęcie ${progress.done + 1} z ${progress.total}…` : "Przygotowuję zdjęcie…"} />}
      {error && <ErrorNote>{error}</ErrorNote>}

      <label className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
        <span>
          <span className="font-medium">Rozdziel wpisy z różnych dni</span>
          <span className="block text-muted-foreground">Każdy wpis z własną datą trafi do Zebranych osobno, także gdy zaczyna się w połowie strony.</span>
        </span>
        <Switch
          className="mt-0.5"
          checked={split}
          onCheckedChange={(next) => {
            setSplit(next);
            localStorage.setItem(SPLIT_KEY, next ? "1" : "0");
          }}
          aria-label="Rozdziel wpisy z różnych dni"
        />
      </label>

      <button type="button" className="btn-primary w-full" disabled={pages.length === 0 || busy} onClick={send}>
        Wyślij do przepisania{count}
      </button>
    </div>
  );
}

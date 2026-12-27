import { ArrowLeft, ArrowRight, Camera, Images, RotateCw, Scissors, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type BlobRef, newId } from "@skryba/core";
import { Switch } from "@/components/ui/switch";
import { useNarrow } from "@/hooks/use-media";
import { plural } from "../lib/history.ts";
import { rotateImage, sha256Hex, shrinkImage } from "../lib/media.ts";
import { aiMissing, assistantName } from "../lib/assistant.ts";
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

/** Zachowuje kartkę przy urządzeniu, żeby zapisek ze zdjęciem przetrwał brak sieci. */
async function toPage(blob: Blob, sha: string, name: string, startsNew: boolean): Promise<Page> {
  try {
    await sync().stashBlob(sha, blob);
  } catch {
    throw new Error("Nie udało się zachować zdjęcia na tym urządzeniu. Zwolnij trochę miejsca i spróbuj ponownie.");
  }
  return { ref: { sha, mime: blob.type, size: blob.size, name }, url: URL.createObjectURL(blob), blob, startsNew };
}

const isImage = (file: File) => file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name);

/** Nazwy plików w komunikacie; przy długiej liście pierwsze kilka i liczba pozostałych. */
function named(names: string[]): string {
  const shown = names.slice(0, 5).map((name) => `„${name}”`).join(", ");
  return names.length > 5 ? `${shown} i ${names.length - 5} innych` : shown;
}

/**
 * Zdjęcia kartek: po jednym z aparatu albo cała seria z galerii, także przeciągnięta lub wklejona.
 * Kartki można ułożyć, obrócić i podzielić na kilka zapisków; wpisy z różnych dni rozdzieli Claude.
 */
export function PhotoCapture({
  active,
  onContent,
  onDone,
}: {
  /** Autor patrzy teraz na tę zakładkę okna; pozostałe są schowane, ale zamontowane. */
  active: boolean;
  /** Mówi oknu, co tu czeka na wysłanie (np. „2 kartki”), albo null, gdy nic. */
  onContent(what: string | null): void;
  onDone(): void;
}) {
  const { info } = useSync();
  const narrow = useNarrow();
  const [pages, setPagesState] = useState<Page[]>([]);
  /** To samo co `pages`, ale od razu po zmianie: dodawanie zdjęć sprawdza tu powtórki, zanim widok się odświeży. */
  const staged = useRef<Page[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextNew, setNextNew] = useState(false);
  const [split, setSplit] = useState(() => localStorage.getItem(SPLIT_KEY) !== "0");
  const startNext = useRef(false);
  startNext.current = nextNew;
  const alive = useRef(true);
  /** Zdjęcia przygotowują się jedno po drugim, także gdy autor doda kolejne w trakcie. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const busy = progress !== null;

  const what = pages.length > 0 ? plural(pages.length, "kartka", "kartki", "kartek") : busy ? "przygotowywane zdjęcie" : null;
  useEffect(() => onContent(what), [onContent, what]);

  const setPages = (update: (list: Page[]) => Page[]) => {
    staged.current = update(staged.current);
    setPagesState(staged.current);
  };

  /** Kartka wypadła z serii: jej podgląd i kopia na urządzeniu nie są już potrzebne, chyba że ten sam plik w serii został. */
  const release = (page: Page) => {
    URL.revokeObjectURL(page.url);
    if (!staged.current.some((other) => other.ref.sha === page.ref.sha)) void sync().forgetBlob(page.ref.sha);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // Okno zamknięte bez wysłania: kartki nie stały się zapiskiem, więc nie zostają na urządzeniu.
      const left = staged.current;
      staged.current = [];
      for (const page of left) release(page);
    };
  }, []);

  const prepare = async (files: File[]) => {
    const list = files.filter(isImage);
    const skipped = files.filter((file) => !isImage(file)).map((file) => file.name);
    const failed: string[] = [];
    let reason = "";
    let added = 0;
    setError(null);
    try {
      for (const [index, file] of list.entries()) {
        setProgress({ done: index, total: list.length });
        try {
          const jpeg = await shrinkImage(file);
          const sha = await sha256Hex(jpeg);
          // To samo zdjęcie wybrane drugi raz nie dubluje kartki ani nie zużywa „następnego zapisku”.
          if (staged.current.some((page) => page.ref.sha === sha)) continue;
          const page = await toPage(jpeg, sha, `${file.name.replace(/\.[^.]+$/, "") || "kartka"}.jpg`, startNext.current);
          // Okno zamknięto w trakcie: ta kartka nie ma już dokąd trafić.
          if (!alive.current) {
            release(page);
            return;
          }
          setPages((current) => [...current, { ...page, startsNew: page.startsNew && current.length > 0 }]);
          startNext.current = false;
          setNextNew(false);
          added++;
        } catch (e) {
          // Jedno nieczytelne zdjęcie nie zatrzymuje reszty serii.
          failed.push(file.name || `zdjęcie ${index + 1}`);
          reason ||= errorMessage(e);
        }
        if (!alive.current) return;
      }
    } finally {
      if (alive.current) setProgress(null);
    }
    const problems: string[] = [];
    if (failed.length > 0) problems.push(`${failed.length === 1 ? `Nie udało się dodać zdjęcia ${named(failed)}.` : `Nie udało się dodać ${failed.length} zdjęć: ${named(failed)}.`} ${reason}${added > 0 ? " Pozostałe są w serii." : ""}`);
    if (skipped.length > 0) problems.push(`${skipped.length === 1 ? "Pominięto plik, który nie jest zdjęciem" : "Pominięto pliki, które nie są zdjęciami"}: ${named(skipped)}.`);
    if (problems.length > 0) setError(problems.join(" "));
  };

  const add = (files: Iterable<File> | null) => {
    const list = [...(files ?? [])];
    if (list.length === 0) return;
    queue.current = queue.current.then(() => (alive.current ? prepare(list) : undefined)).catch(() => {});
  };
  const addRef = useRef(add);
  addRef.current = add;
  const shown = useRef(active);
  shown.current = active;

  // Wklejenie zdjęcia ze schowka (zrzut, skan) działa jak wybranie pliku.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      // Wszystkie zakładki okna są zamontowane naraz; zdjęcie trafia do serii tylko wtedy, gdy autor ją widzi.
      if (!shown.current) return;
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.some((file) => file.type.startsWith("image/"))) {
        event.preventDefault();
        addRef.current(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const groups = groupPages(pages);
  const index = pages.findIndex((page) => page.ref.sha === selected);
  const current = index >= 0 ? pages[index] : undefined;

  const turn = async (page: Page) => {
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      const blob = await rotateImage(page.blob);
      const sha = await sha256Hex(blob);
      // Obrócona kartka wyszła identyczna z inną w serii: nie ma czego zamieniać.
      if (staged.current.some((other) => other.ref.sha === sha)) return;
      const turned = await toPage(blob, sha, page.ref.name, page.startsNew);
      if (!alive.current) {
        release(turned);
        return;
      }
      // Kartki mogło już nie być w serii: wtedy obrócona kopia nie ma czego zastąpić.
      if (!staged.current.some((other) => other.ref.sha === page.ref.sha)) {
        release(turned);
        return;
      }
      setPages((list) => list.map((p) => (p.ref.sha === page.ref.sha ? { ...turned, startsNew: p.startsNew } : p)));
      release(page);
      setSelected(turned.ref.sha);
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      if (alive.current) setProgress(null);
    }
  };
  const rotate = (page: Page) => {
    queue.current = queue.current.then(() => (alive.current ? turn(page) : undefined)).catch(() => {});
  };

  const send = () => {
    const sent = new Set<Page>();
    for (const group of groups) {
      const reason = sync().dispatch("capture.added", { captureId: newId(), kind: "photo", text: "", blobs: group.map((page) => page.ref), ...(split ? { split: true } : {}) });
      if (reason) {
        // Część serii już poszła: jej kartki schodzą z okna, żeby ponowne wysłanie ich nie zdublowało.
        setPages((list) => list.filter((page) => !sent.has(page)));
        for (const page of sent) URL.revokeObjectURL(page.url);
        setSelected(null);
        return sync().notify(reason);
      }
      for (const page of group) sent.add(page);
    }
    // Zapiski poszły: pliki kartek czekają na urządzeniu na wysyłkę, sprzątamy tylko adresy podglądów.
    for (const page of staged.current) URL.revokeObjectURL(page.url);
    staged.current = [];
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
        // Upuszczone może być coś, co nie jest plikiem (zaznaczony tekst, obrazek ze strony): wtedy mówimy, czego tu trzeba.
        if (event.dataTransfer.files.length === 0) setError("Tu można upuścić tylko pliki ze zdjęciami.");
        else add(event.dataTransfer.files);
      }}
    >
      {pages.length === 0 && <Hint>Sfotografuj kartki po kolei albo wybierz całą serię z galerii. {assistantName("photo")} przepisze pismo na tekst, a zdjęcia zostaną przy zapisku, żebyś mógł porównać.</Hint>}
      {info && aiMissing("photo") && <Hint>Serwer nie jest teraz połączony z dostawcą modelu, który czyta zdjęcia, więc zostaną zachowane, a przepisanie poczeka.</Hint>}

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
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => rotate(current)}>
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
              setPages((list) => removePage(list, index));
              release(current);
              setSelected(null);
            }}
          >
            <Trash2 className="size-4" aria-hidden /> Usuń
          </button>
        </div>
      )}
      {pages.length > 0 && !current && <Hint>Dotknij kartki, żeby ją obrócić, przesunąć, usunąć albo zacząć od niej kolejny zapisek.</Hint>}

      <div className="grid grid-cols-2 gap-2">
        <label className="btn cursor-pointer max-sm:gap-1.5 max-sm:px-2">
          <Camera className="size-4" aria-hidden /> {pages.length > 0 ? "Kolejne zdjęcie" : "Zrób zdjęcie"}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="btn cursor-pointer max-sm:gap-1.5 max-sm:px-2">
          {/* „Wybierz z galerii” nie mieści się w połowie okna na telefonie i łamie się w przycisku o stałej wysokości. */}
          <Images className="size-4" aria-hidden /> {pages.length > 0 || narrow ? "Dodaj z galerii" : "Wybierz z galerii"}
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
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

      {/* Napis z liczbą zapisków i kartek nie mieści się na telefonie w jednym wierszu: przycisk rośnie z nim. */}
      <button type="button" className="btn-primary h-auto min-h-9 w-full py-1.5 max-md:min-h-10" disabled={pages.length === 0 || busy} onClick={send}>
        Wyślij do przepisania{count}
      </button>
    </div>
  );
}

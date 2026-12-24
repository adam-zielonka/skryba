import { useCallback, useEffect, useMemo, useState } from "react";
import { type BookSnapshot, type SnapshotChanges, type SnapshotChapter, bookPages, entryOf, newId, snapshotChapters, snapshotItems, snapshotTextHere } from "@skryba/core";
import { BackendError } from "../backend/types.ts";
import { sync, useSync } from "../sync.ts";
import { act, saveOpenWork } from "./actions.ts";
import { pluralForm } from "./history.ts";
import { formatNumber } from "./meta.ts";

/**
 * Robi migawkę książki: zapisuje, z których wersji rozdziałów składa się teraz rękopis. Zwraca
 * identyfikator migawki albo `null`, gdy zmiana nie przeszła (powód idzie do komunikatu).
 *
 * Kolejność ma znaczenie. Otwarty edytor najpierw oddaje to, co trzyma, i dopiero potem czytana jest
 * biblioteka: migawka policzona wcześniej wskazałaby wersję, którą ten zapis właśnie zastąpił w kolejce
 * (autozapisy jednego tekstu sklejają się), czyli taką, która nigdy nie dotrze na serwer. Wersje wskazane
 * przez migawkę już w kolejce są bezpieczne: zastąpić można tylko ostatnią zmianę, a jest nią migawka.
 */
export function takeSnapshot(shelf: string, name: string): string | null {
  saveOpenWork();
  const library = sync().getState().library;
  const meta = entryOf(library.shelves, shelf);
  const snapshotId = newId();
  const taken = act("snapshot.taken", {
    snapshotId,
    shelf,
    name: name.trim(),
    items: snapshotItems(library, shelf),
    ...(meta?.subtitle?.trim() ? { subtitle: meta.subtitle } : {}),
    ...(meta?.author?.trim() ? { author: meta.author } : {}),
    // Strony dodatkowe i okładka z tej chwili: plik złożony z migawki ma je takie, jakie są teraz.
    ...bookPages(meta),
    ...(meta?.cover ? { cover: meta.cover } : {}),
  });
  return taken ? snapshotId : null;
}

/** Zdejmuje migawkę z listy; komunikat pozwala to cofnąć, bo dziennik trzyma migawkę dalej. */
export function removeSnapshot(snapshot: BookSnapshot): void {
  if (!act("snapshot.updated", { snapshotId: snapshot.id, removed: true })) return;
  sync().notify({
    text: `Migawka „${snapshot.name}” zeszła z listy.`,
    action: { label: "Cofnij", run: () => void act("snapshot.updated", { snapshotId: snapshot.id, removed: false }) },
  });
}

/** Treść jednego rozdziału migawki: gotowa, w drodze albo nie do wczytania. */
export type ChapterText = { state: "ready"; text: string } | { state: "loading" } | { state: "failed"; reason: string; offline: boolean };

/** Tyle dawnych wersji naraz aplikacja pobiera z serwera. */
const FETCHES = 3;

/**
 * Treść rozdziału migawki, jeśli jest pod ręką bez czekania: rozdział stoi dziś na tej samej wersji (albo ma
 * tę samą treść) albo wskazana wersja czeka jeszcze w kolejce zmian tego urządzenia. Serwer takiej
 * wersji jeszcze nie zna, więc pytanie o nią skończyłoby się odpowiedzią „nie ma takiej wersji”.
 */
function textHere(item: SnapshotChapter): string | null {
  const here = snapshotTextHere(sync().getState().library, item);
  if (here !== null) return here;
  return sync().queuedRevisions(item.work).revisions.find((revision) => revision.id === item.revision)?.text ?? null;
}

/**
 * Treść rozdziałów migawki. To, co jest pod ręką (`textHere`), bierze się stąd; pozostałe wersje z historii:
 * tej zachowanej na urządzeniu, a przy połączeniu z serwera (`Sync.history`), kilka naraz. Wersja pobrana
 * z serwera zostaje na urządzeniu, o ile autor otwierał ten rozdział na tym urządzeniu: historia trzyma
 * tylko takie teksty (`tracked` w `lib/kept.ts`). Nieudane pobranie zostaje przy rozdziale z powodem
 * i ponawia się samo, gdy wraca połączenie.
 */
export function useSnapshotTexts(snapshot: BookSnapshot | null, enabled: boolean): { texts: ReadonlyMap<string, ChapterText>; ready: boolean; waiting: number; offline: number; retry(): void } {
  const [loaded, setLoaded] = useState<{ id: string; texts: Map<string, ChapterText> }>({ id: "", texts: new Map() });
  const [attempt, setAttempt] = useState(0);
  const { link } = useSync();
  const chapters = useMemo(() => (snapshot ? snapshotChapters(snapshot) : []), [snapshot]);
  const id = snapshot?.id ?? "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `link` i `attempt` ponawiają pobieranie, a pozycje migawki o danym identyfikatorze się nie zmieniają
  useEffect(() => {
    if (!id || !enabled) return;
    let cancelled = false;
    const history = sync().history;
    const online = link === "online";
    const here = new Map(chapters.map(({ item }) => [item.work, textHere(item)]));
    setLoaded((current) => {
      const texts = new Map(current.id === id ? current.texts : []);
      for (const { item } of chapters) {
        if (texts.get(item.work)?.state === "ready") continue;
        const text = here.get(item.work) ?? null;
        texts.set(item.work, text === null ? { state: "loading" } : { state: "ready", text });
      }
      return { id, texts };
    });
    const queue = chapters.map((place) => place.item).filter((item) => here.get(item.work) === null);
    const put = (work: string, text: ChapterText) => {
      if (cancelled) return;
      setLoaded((current) => (current.id === id && current.texts.get(work)?.state !== "ready" ? { id, texts: new Map(current.texts).set(work, text) } : current));
    };
    const worker = async () => {
      for (let item = queue.shift(); item && !cancelled; item = queue.shift()) {
        try {
          const text = await history.text(item.work, item.revision, online);
          // `null`: urządzenie tej wersji nie zachowało, a serwera nie ma jak zapytać.
          put(item.work, text === null ? { state: "failed", reason: "Nie ma połączenia z serwerem.", offline: true } : { state: "ready", text });
        } catch (error) {
          const offline = error instanceof BackendError ? error.status === 0 : !(error instanceof Error) || error.name === "TypeError";
          put(item.work, { state: "failed", reason: error instanceof Error ? error.message : "Coś poszło nie tak.", offline });
        }
      }
    };
    for (let k = 0; k < FETCHES; k++) void worker();
    return () => {
      cancelled = true;
    };
  }, [id, enabled, link, attempt]);

  const texts = loaded.id === id ? loaded.texts : EMPTY;
  let waiting = 0;
  let offline = 0;
  let ready = chapters.length === 0 || texts.size > 0;
  for (const { item } of chapters) {
    const text = texts.get(item.work);
    if (text?.state !== "ready") ready = false;
    if (text?.state === "failed") {
      waiting += 1;
      if (text.offline) offline += 1;
    }
  }
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { texts, ready, waiting, offline, retry };
}

const EMPTY: ReadonlyMap<string, ChapterText> = new Map();

/** Zmiana liczby słów ze znakiem: „+1 240 słów”, „−12 słów”, „tyle samo słów”. */
export function wordsDelta(delta: number): string {
  if (delta === 0) return "tyle samo słów";
  const count = Math.abs(delta);
  return `${delta > 0 ? "+" : "−"}${formatNumber(count)} ${pluralForm(count, "słowo", "słowa", "słów")}`;
}

/** Jedno zdanie o tym, co zmieniło się od migawki: do listy migawek. */
export function changesSummary(changes: SnapshotChanges): string {
  if (changes.same) return "bez zmian od tamtej pory";
  const parts = [
    changes.edited.length > 0 ? `${changes.edited.length} ${pluralForm(changes.edited.length, "zmieniony", "zmienione", "zmienionych")}` : "",
    changes.added.length > 0 ? `${changes.added.length} ${pluralForm(changes.added.length, "nowy", "nowe", "nowych")}` : "",
    changes.removed.length > 0 ? `${changes.removed.length} ${pluralForm(changes.removed.length, "usunięty", "usunięte", "usuniętych")}` : "",
    changes.moved.length > 0 ? `${changes.moved.length} ${pluralForm(changes.moved.length, "przestawiony", "przestawione", "przestawionych")}` : "",
  ].filter(Boolean);
  // Same tytuły albo nagłówki części: rozdziały stoją, jak stały, a jednak coś się zmieniło.
  if (parts.length === 0) return "zmienione tytuły albo nagłówki części";
  return `od tamtej pory: ${parts.join(", ")}${changes.words !== 0 ? ` · ${wordsDelta(changes.words)}` : ""}`;
}

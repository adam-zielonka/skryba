import { del, get, keys, set } from "idb-keyval";
import { type BookImage, MAX_BLOB_BYTES, imageInfo, imagePlan, imagesOf } from "@skryba/core";
import { BackendError } from "../backend/types.ts";
import { type Sync, sync } from "../sync.ts";
import { sha256Hex } from "./media.ts";

/**
 * Obrazy w tekście po stronie urządzenia. Tekst wskazuje obraz przez skrót pliku (`skryba:obraz/<sha>`),
 * a sam plik leży w składzie serwera, tym samym co kartki i nagrania zapisków. Wstawiony obraz najpierw
 * zostaje na urządzeniu, potem idzie na serwer: bez sieci autor wstawia i widzi go od razu, a plik czeka
 * tutaj, aż wysyłka się uda, także po zamknięciu karty.
 *
 * Kolejka jest osobna od kolejki zmian (`sync.ts`) i ma własne klucze na dysku: plik zapisku wychodzi
 * razem ze swoim zdarzeniem i jest przy nim sprzątany, a obraz w tekście nie ma zdarzenia, do którego
 * należy. Wysyłka jest bezpieczna do powtórzenia, bo skład rozpoznaje plik po treści.
 *
 * Po wysłaniu plik zostaje na urządzeniu jako kopia do oglądania (`KEPT_PREFIX`): autor, który wstawił
 * zdjęcie w podróży, widzi je potem w swoim tekście także bez sieci. Kopii jest najwyżej `KEEP_MAX`,
 * najstarsze ustępują nowym; źródłem prawdy jest skład serwera, więc utrata kopii niczego nie psuje.
 */
const IMAGE_PREFIX = "skryba.image.";
const imageKey = (sha: string) => `${IMAGE_PREFIX}${sha}`;
/** Klucz kopii niesie chwilę jej odłożenia, więc lista kluczy z dysku mówi od razu, które są najstarsze. */
const KEPT_PREFIX = "skryba.image-kept.";
const keptKey = (sha: string, at: number) => `${KEPT_PREFIX}${String(at).padStart(13, "0")}.${sha}`;
/** Tyle wysłanych obrazów zostaje na urządzeniu, z którego je wstawiono. */
export const KEEP_MAX = 40;

/** Po tylu milisekundach kolejka próbuje jeszcze raz; każda kolejna porażka podwaja przerwę. */
const RETRY_MS = 5000;
const RETRY_MAX_MS = 5 * 60_000;

/** Tyle czeka się na jeden plik obrazu przy składaniu książki; potem uchodzi za niewczytany. */
const LOAD_TIMEOUT_MS = 20_000;

interface Stashed {
  blob: Blob;
  name: string;
}

interface Store {
  /** Bez dysku (wersja pokazowa) pliki czekają w pamięci karty. */
  persist: boolean;
  memory: Map<string, Stashed>;
  /** Skróty plików, które są na urządzeniu i jeszcze nie doszły na serwer. */
  waiting: Set<string>;
  /** Kopie plików, które serwer już ma: skrót → klucz na dysku. */
  kept: Map<string, string>;
  /** Chwila z klucza najnowszej kopii: następna dostaje późniejszą, także gdy zegar stoi w miejscu. */
  keptAt: number;
  /** Pliki, których serwer nie przyjmie nigdy (za duży, zły rodzaj): zostają na urządzeniu i nie są ponawiane. */
  refused: Set<string>;
  listeners: Set<() => void>;
  /** Odczyt listy plików czekających z dysku, raz na uruchomienie. */
  scanned: Promise<void>;
  flushing: boolean;
  again: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  delay: number;
}

const stores = new WeakMap<Sync, Store>();

/** Stan kolejki dla działającej synchronizacji; powstaje przy pierwszym pytaniu i od razu zaczyna pracę. */
function store(): Store {
  const owner = sync();
  let found = stores.get(owner);
  if (found) return found;
  const created: Store = {
    persist: !owner.backend.demo,
    memory: new Map(),
    waiting: new Set(),
    kept: new Map(),
    keptAt: 0,
    refused: new Set(),
    listeners: new Set(),
    scanned: Promise.resolve(),
    flushing: false,
    again: false,
    timer: undefined,
    delay: RETRY_MS,
  };
  found = created;
  stores.set(owner, created);
  if (created.persist) {
    created.scanned = keys()
      .then((found) => {
        for (const key of found) {
          if (typeof key !== "string") continue;
          if (key.startsWith(KEPT_PREFIX)) {
            created.kept.set(key.slice(key.lastIndexOf(".") + 1), key);
            created.keptAt = Math.max(created.keptAt, Number(key.slice(KEPT_PREFIX.length, key.lastIndexOf("."))) || 0);
          }
          else if (key.startsWith(IMAGE_PREFIX)) created.waiting.add(key.slice(IMAGE_PREFIX.length));
        }
        if (created.waiting.size > 0) emit(created);
        // Kopie ponad limit (odłożyła je druga karta) schodzą przy starcie.
        void trim(created);
      })
      // Dysk, którego nie da się przeczytać, to nie powód, żeby edytor nie pokazał obrazów z serwera.
      .catch(() => {});
  }
  // Połączenie wróciło: to, co czekało, wychodzi od razu, bez czekania na własny zegar kolejki.
  let link = owner.getState().link;
  owner.subscribe(() => {
    const next = owner.getState().link;
    if (next === link) return;
    link = next;
    if (next === "online") {
      created.delay = RETRY_MS;
      void flush(created);
    }
  });
  void created.scanned.then(() => flush(created));
  return created;
}

function emit(s: Store): void {
  for (const listener of [...s.listeners]) listener();
}

async function read(s: Store, sha: string): Promise<Stashed | undefined> {
  if (!s.persist) return s.memory.get(sha);
  return get<Stashed>(imageKey(sha));
}

/** Plik z urządzenia, czekający albo już wysłany; `undefined`, gdy urządzenie go nie ma albo dysk nie odpowiada. */
async function local(s: Store, sha: string): Promise<Stashed | undefined> {
  if (s.waiting.has(sha)) {
    const stashed = await read(s, sha).catch(() => undefined);
    if (stashed) return stashed;
  }
  const key = s.kept.get(sha);
  return key ? get<Stashed>(key).catch(() => undefined) : undefined;
}

/** Zdejmuje z dysku najstarsze kopie ponad limit. */
async function trim(s: Store): Promise<void> {
  // Klucze zaczynają się od chwili odłożenia, więc porządek napisów jest porządkiem czasu.
  const oldest = [...s.kept.entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1)).slice(0, Math.max(0, s.kept.size - KEEP_MAX));
  for (const [sha, key] of oldest) {
    s.kept.delete(sha);
    await del(key).catch(() => {});
  }
}

/**
 * Plik doszedł na serwer: schodzi z kolejki, a na urządzeniu zostaje jego kopia do oglądania bez sieci.
 * Kopia powstaje przed zdjęciem pliku z kolejki; gdy dysk jej nie przyjmie, obraz po prostu przyjdzie z serwera.
 */
async function keep(s: Store, sha: string, stashed: Stashed): Promise<void> {
  if (!s.kept.has(sha)) {
    // Dwa pliki wysłane w tej samej milisekundzie też mają kolejność: tę, w której wyszły.
    s.keptAt = Math.max(Date.now(), s.keptAt + 1);
    const key = keptKey(sha, s.keptAt);
    try {
      await set(key, stashed);
      s.kept.set(sha, key);
    } catch {
      /* brak miejsca: kopia jest wygodą, nie obowiązkiem */
    }
  }
  await del(imageKey(sha)).catch(() => {});
  await trim(s);
}

/**
 * Wysyła na serwer wszystko, co czeka. Plik schodzi z urządzenia dopiero po odpowiedzi serwera;
 * po porażce zostaje, a kolejka wraca do niego po przerwie albo gdy wróci połączenie.
 */
async function flush(s: Store): Promise<void> {
  if (s.flushing) {
    s.again = true;
    return;
  }
  s.flushing = true;
  clearTimeout(s.timer);
  let failed = false;
  try {
    await s.scanned;
    for (const sha of [...s.waiting]) {
      if (s.refused.has(sha)) continue;
      let stashed: Stashed | undefined;
      try {
        stashed = await read(s, sha);
      } catch {
        // Nie udało się przeczytać: to nie znaczy, że pliku nie ma. Następne podejście spróbuje jeszcze raz.
        failed = true;
        continue;
      }
      if (!stashed) {
        // Plik wysłała już inna karta tej przeglądarki.
        s.waiting.delete(sha);
        emit(s);
        continue;
      }
      try {
        await sync().backend.uploadBlob(stashed.blob, stashed.name);
      } catch (error) {
        if (error instanceof BackendError && (error.status === 413 || error.status === 415)) {
          s.refused.add(sha);
          emit(s);
          sync().notify({ text: `Serwer nie przyjął obrazu „${stashed.name}” (${error.message}). Obraz jest tylko na tym urządzeniu: w tekście na innych urządzeniach i w złożonym pliku zostanie po nim sam opis.`, sticky: true });
          continue;
        }
        // Brak sieci, wygasłe logowanie albo awaria serwera: nie ma co próbować z następnymi plikami.
        failed = true;
        break;
      }
      if (s.persist) await keep(s, sha, stashed);
      else s.memory.delete(sha);
      s.waiting.delete(sha);
      emit(s);
    }
  } finally {
    s.flushing = false;
    if (s.again) {
      s.again = false;
      void flush(s);
    } else if (failed) {
      s.timer = setTimeout(() => void flush(s), s.delay);
      s.delay = Math.min(RETRY_MAX_MS, s.delay * 2);
    } else s.delay = RETRY_MS;
  }
}

/** Uruchamia kolejkę obrazów razem z aplikacją: to, co czekało od poprzedniego razu, wychodzi bez otwierania tekstu. */
export function startImages(): void {
  store();
}

/** Zgłasza każdą zmianę tego, co czeka na wysłanie. Zwraca funkcję kończącą nasłuch. */
export function watchImages(listener: () => void): () => void {
  const s = store();
  s.listeners.add(listener);
  return () => {
    s.listeners.delete(listener);
  };
}

/** Co wiadomo o pliku na tym urządzeniu: czeka na wysłanie, serwer go odrzucił albo nic szczególnego. */
export type ImageState = "waiting" | "refused" | "sent";

export function imageState(sha: string): ImageState {
  const s = store();
  return s.refused.has(sha) ? "refused" : s.waiting.has(sha) ? "waiting" : "sent";
}

/** Ile obrazów czeka na tym urządzeniu na wysłanie. */
export function waitingImages(): number {
  return store().waiting.size;
}

export interface OpenImage {
  url: string;
  /** Plik wzięty z tego urządzenia, nie z serwera. */
  local: boolean;
  /** Zwalnia adres, gdy obraz znika z ekranu. */
  release(): void;
}

/**
 * Adres obrazu do pokazania: kopia z tego urządzenia, gdy plik jeszcze czeka albo został tu po wysłaniu,
 * inaczej skład serwera. Rzuca błąd, gdy adresu nie da się podać; kto pokazuje obraz, mówi wtedy, że go
 * nie wczytał.
 */
export async function openImage(sha: string): Promise<OpenImage> {
  const s = store();
  await s.scanned;
  const stashed = await local(s, sha);
  if (stashed) {
    const url = URL.createObjectURL(stashed.blob);
    return { url, local: true, release: () => URL.revokeObjectURL(url) };
  }
  const url = sync().backend.blobUrl(sha);
  if (!url) throw new Error("Nie ma takiego pliku.");
  return { url, local: false, release: () => {} };
}

/**
 * Plik obrazu do złożenia książki: bajty i wymiary. `null`, gdy pliku nie da się teraz wczytać (brak sieci,
 * nie ma go w składzie) albo nie jest obrazem, który da się wstawić do pliku.
 */
export async function loadBookImage(sha: string, signal?: AbortSignal): Promise<BookImage | null> {
  const s = store();
  await s.scanned;
  // Serwer, który nie odpowiada, nie może trzymać okna składania bez końca; okno zamknięte w trakcie też nie czeka.
  const control = new AbortController();
  const stop = () => control.abort();
  const timer = setTimeout(stop, LOAD_TIMEOUT_MS);
  signal?.addEventListener("abort", stop);
  try {
    // Kopia z urządzenia oszczędza pobieranie i działa bez sieci.
    let blob = (await local(s, sha))?.blob;
    if (!blob) {
      const url = sync().backend.blobUrl(sha);
      if (!url || signal?.aborted) return null;
      const response = await fetch(url, { credentials: "same-origin", signal: control.signal });
      if (!response.ok) return null;
      blob = await response.blob();
    }
    const data = new Uint8Array(await blob.arrayBuffer());
    const info = imageInfo(data);
    return info ? { ...info, data } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/** Skróty obrazów użytych w tekstach, każdy raz, w kolejności. */
export function imageShas(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const image of imagesOf(text)) found.add(image.sha);
  return [...found];
}

const READ_ERROR = "Nie udało się odczytać tego obrazu. Spróbuj zapisać go jako JPEG albo PNG.";

/** Rodzaj pliku odczytany z jego początku; przeglądarka i telefon podają go po swojemu albo wcale. */
async function sniff(file: Blob): Promise<string> {
  try {
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    return imageInfo(head)?.mime ?? file.type;
  } catch {
    return file.type;
  }
}

/**
 * Przygotowuje plik wybrany przez autora: duże zdjęcie zmniejsza (proporcje zostają, małe nie rośnie),
 * zdjęcie zapisuje od nowa jako JPEG (obrócone tak, jak je zrobiono, bez metadanych aparatu), a mały
 * rysunek PNG albo GIF zostawia bez zmian. Zasady liczy `imagePlan` w `packages/core/src/images.ts`.
 */
export async function prepareImage(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(READ_ERROR);
  }
  const mime = await sniff(file);
  const plan = imagePlan(mime, bitmap.width, bitmap.height, file.size);
  if (plan.keep) {
    bitmap.close();
    return file.type === mime ? file : new Blob([file], { type: mime });
  }
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Przeglądarka nie pozwoliła przetworzyć obrazu.");
  }
  // JPEG nie ma przezroczystości: bez białego tła przezroczyste miejsca wyszłyby czarne.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Nie udało się zapisać obrazu."))), "image/jpeg", 0.85);
  });
}

/** Nazwa pliku w składzie: nazwa od autora z rozszerzeniem tego, co naprawdę zostało zapisane. */
function storedName(name: string, mime: string): string {
  const base = name.replace(/\.[^./\\]*$/, "").trim() || "obraz";
  return `${base.slice(0, 80)}.${mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : "jpg"}`;
}

/**
 * Przyjmuje obraz od autora: przygotowuje go, odkłada na urządzeniu i zaczyna wysyłać. Zwraca skrót pliku,
 * który trafia do tekstu. Rzuca błąd ze zdaniem dla autora, gdy pliku nie da się odczytać albo odłożyć:
 * wtedy do tekstu nie trafia nic.
 */
export async function addImage(file: Blob, name = "obraz", prepare: (file: Blob) => Promise<Blob> = prepareImage): Promise<string> {
  const blob = await prepare(file);
  if (blob.size > MAX_BLOB_BYTES) throw new Error("Ten obraz jest za duży nawet po zmniejszeniu.");
  const sha = await sha256Hex(blob);
  const s = store();
  const stashed: Stashed = { blob, name: storedName(name, blob.type) };
  if (s.persist) {
    try {
      await set(imageKey(sha), stashed);
    } catch {
      throw new Error("Przeglądarka nie zapisała obrazu na tym urządzeniu (brak miejsca albo tryb prywatny). Obraz nie został wstawiony.");
    }
  } else s.memory.set(sha, stashed);
  s.waiting.add(sha);
  s.refused.delete(sha);
  emit(s);
  void flush(s);
  return sha;
}

/** Każe kolejce spróbować teraz; do testów i do przycisku ponowienia. */
export function sendImages(): Promise<void> {
  const s = store();
  s.delay = RETRY_MS;
  return flush(s);
}

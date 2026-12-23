import { MAX_BLOB_BYTES } from "@skryba/core";

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Zmniejsza zdjęcie kartki do rozsądnego rozmiaru i zapisuje jako JPEG.
 * Dzięki temu zdjęcie z telefonu (także HEIC w Safari) szybko się wysyła
 * i mieści w limitach odczytu obrazu, a pismo pozostaje czytelne.
 */
export async function shrinkImage(file: Blob, maxSide = 2200): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Nie udało się odczytać tego zdjęcia. Spróbuj zapisać je jako JPEG.");
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Przeglądarka nie pozwoliła przetworzyć zdjęcia.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Nie udało się zapisać zdjęcia."))),
      "image/jpeg",
      0.86,
    );
  });
}

/** Obraca zdjęcie o ćwierć obrotu w prawo: kartka sfotografowana bokiem wraca do pionu. */
export async function rotateImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.height;
  canvas.height = bitmap.width;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Przeglądarka nie pozwoliła przetworzyć zdjęcia.");
  context.translate(canvas.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Nie udało się zapisać zdjęcia."))), "image/jpeg", 0.9);
  });
}

const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];

/** Około 64 kbit/s: mowa zostaje wyraźna, a ponad godzina dyktowania mieści się w jednym załączniku. */
const AUDIO_BITS_PER_SECOND = 64_000;

/** Tyle przed limitem załącznika nagrywanie kończy się samo: ostatnia porcja dźwięku przychodzi już po zatrzymaniu i też musi się zmieścić. */
const RECORDING_MARGIN_BYTES = 1024 * 1024;

export function canRecord(): boolean {
  return typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

/** Dlaczego nagrywanie się skończyło: na życzenie autora, tuż przed limitem rozmiaru albo samo (mikrofon zniknął, błąd przeglądarki). */
export type RecordingEnd = "stopped" | "limit" | "interrupted";

export interface Recording {
  /** Kończy nagrywanie; gotowe nagranie przychodzi przez `onEnd`. */
  stop(): void;
  /** Porzuca nagranie i zwalnia mikrofon; `onEnd` już się nie odezwie. */
  cancel(): void;
}

/**
 * Zaczyna nagrywać. `onEnd` dostaje nagranie dokładnie raz, bez względu na to, kto je zakończył:
 * autor, limit rozmiaru czy sama przeglądarka (odłączony mikrofon, przerwane nagrywanie).
 * Obsługa końca jest podpięta od pierwszej chwili, więc nagranie przerwane przez system nie przepada,
 * a mikrofon jest zwalniany na każdej drodze.
 */
export async function startRecording(onEnd: (blob: Blob, why: RecordingEnd) => void, maxBytes = MAX_BLOB_BYTES - RECORDING_MARGIN_BYTES): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error("Brak dostępu do mikrofonu. Zezwól na niego w ustawieniach przeglądarki.");
  }
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  const mimeType = AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const chunks: Blob[] = [];
  let size = 0;
  let why: RecordingEnd | null = null;
  let over = false;
  let recorder: MediaRecorder;
  const finish = () => {
    if (over) return;
    over = true;
    release();
    const type = (recorder.mimeType || mimeType || "audio/webm").split(";")[0] || "audio/webm";
    onEnd(new Blob(chunks, { type }), why ?? "interrupted");
  };
  /** Prosi rejestrator o zakończenie; pierwszy powód zostaje. */
  const halt = (reason: RecordingEnd) => {
    why ??= reason;
    try {
      if (recorder.state !== "inactive") return recorder.stop();
    } catch {
      /* rejestrator już stoi */
    }
    // Rejestrator stanął sam (błąd, przerwanie przez system). Koniec nagrania zwykle właśnie nadchodzi
    // razem z ostatnią porcją dźwięku; gdyby nie przyszedł, po chwili oddajemy to, co się nagrało.
    setTimeout(finish, 1000);
  };
  try {
    recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: AUDIO_BITS_PER_SECOND });
    recorder.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      chunks.push(event.data);
      size += event.data.size;
      // Tuż przed limitem załącznika nagrywanie kończy się samo; to, co już się nagrało, zostaje.
      if (size >= maxBytes) halt("limit");
    };
    recorder.onstop = finish;
    recorder.onerror = () => halt("interrupted");
    // Mikrofon zniknął (odłączony, cofnięte pozwolenie): bez tego rejestrator mógłby „nagrywać” ciszę bez końca.
    for (const track of stream.getTracks()) track.onended = () => halt("interrupted");
    recorder.start(1000);
  } catch {
    release();
    throw new Error("Przeglądarka nie pozwoliła rozpocząć nagrywania.");
  }
  return {
    stop: () => halt("stopped"),
    cancel: () => {
      over = true;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        /* rejestrator już stoi */
      }
      release();
    },
  };
}

/** Rodzaj pliku dźwiękowego po rozszerzeniu: telefon często nie podaje go wcale albo podaje po swojemu. */
const AUDIO_BY_EXTENSION: Record<string, string> = {
  m4a: "audio/mp4",
  m4b: "audio/mp4",
  aac: "audio/aac",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  caf: "audio/x-caf",
  qta: "audio/quicktime",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  amr: "audio/amr",
  "3gp": "audio/3gpp",
  wma: "audio/x-ms-wma",
  weba: "audio/webm",
};

/**
 * Filtr okna wyboru nagrania poza iPhonem i iPadem: same rodzaje dźwiękowe. Tam filtra nie ma wcale,
 * bo system wyszarza pliki, których rodzaju nie dopasuje, i nagrania nie da się wskazać.
 */
export const AUDIO_ACCEPT = `audio/*,${Object.keys(AUDIO_BY_EXTENSION)
  .map((extension) => `.${extension}`)
  .join(",")}`;

/**
 * Rodzaj nagrania wybranego z urządzenia albo null, gdy to nie dźwięk. Ufa rodzajowi z przeglądarki,
 * a gdy go brakuje lub jest obcy (nagranie z dyktafonu w telefonie), rozpoznaje plik po rozszerzeniu.
 */
export function audioMime(name: string, type: string): string | null {
  const mime = (type.split(";")[0] ?? "").trim().toLowerCase();
  if (/^audio\/[\w.+-]+$/.test(mime)) return mime;
  const extension = name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
  const known = AUDIO_BY_EXTENSION[extension];
  if (known) return known;
  // Sam dźwięk bywa zapisany w pliku wideo: tak nagrywa choćby część przeglądarek.
  return mime === "video/mp4" || mime === "video/webm" ? mime : null;
}

/** Sekundy między początkiem czasu MP4 (1904) a początkiem czasu uniksowego (1970). */
const MP4_EPOCH_OFFSET = 2_082_844_800;

/**
 * Moment utworzenia zapisany w pliku MP4 lub QuickTime (M4A, QTA, 3GP…) albo null, gdy go nie ma.
 * Dyktafon w telefonie zapisuje tam chwilę nagrania; data samego pliku zmienia się przy kopiowaniu
 * i pobieraniu, więc nie jest brana pod uwagę.
 */
export function mp4CreationTime(data: ArrayBuffer): Date | null {
  const view = new DataView(data);
  /** Szuka atomu o danej nazwie między `start` a `end`; zwraca granice jego zawartości. */
  const find = (start: number, end: number, type: string): [number, number] | null => {
    let at = start;
    while (at + 8 <= end) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > end) return null;
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header || at + size > end) return null;
      const name = String.fromCharCode(view.getUint8(at + 4), view.getUint8(at + 5), view.getUint8(at + 6), view.getUint8(at + 7));
      if (name === type) return [at + header, at + size];
      at += size;
    }
    return null;
  };
  const moov = find(0, view.byteLength, "moov");
  const mvhd = moov && find(moov[0], moov[1], "mvhd");
  if (!mvhd || mvhd[1] - mvhd[0] < 12) return null;
  const seconds = view.getUint8(mvhd[0]) === 1 ? Number(view.getBigUint64(mvhd[0] + 4)) : view.getUint32(mvhd[0] + 4);
  const time = (seconds - MP4_EPOCH_OFFSET) * 1000;
  // Zero i daty spoza rozsądku to plik bez tej informacji, nie nagranie sprzed stu lat.
  if (seconds === 0 || time < Date.UTC(1990, 0, 1) || time > Date.now() + 24 * 60 * 60 * 1000) return null;
  return new Date(time);
}

/** Dzień i godzina w czasie tego urządzenia, w postaci zapisywanej przy zapisku. */
export function localStamp(moment: Date): { date: string; time: string } {
  const two = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`,
    time: `${two(moment.getHours())}:${two(moment.getMinutes())}`,
  };
}

export function extensionFor(mime: string): string {
  if (mime.includes("jpeg")) return "jpg";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("mp4")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mpeg")) return "mp3";
  if (mime.includes("wav")) return "wav";
  return "webm";
}

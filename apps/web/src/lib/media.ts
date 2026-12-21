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

export function canRecord(): boolean {
  return typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export interface Recording {
  stop(): Promise<Blob>;
  cancel(): void;
}

export async function startRecording(): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error("Brak dostępu do mikrofonu. Zezwól na niego w ustawieniach przeglądarki.");
  }
  const mimeType = AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.start(1000);
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release();
          const type = (recorder.mimeType || mimeType || "audio/webm").split(";")[0] ?? "audio/webm";
          resolve(new Blob(chunks, { type }));
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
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

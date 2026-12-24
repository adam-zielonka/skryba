/**
 * Obrazy w tekście od strony pliku: co to za plik, jakie ma wymiary i jak go zmieścić w składanej książce.
 * Bez zależności, więc działa też w przeglądarce. Plik przychodzi z urządzenia autora albo ze składu
 * serwera i bywa dowolny (ucięty, cudzy, zepsuty): każda funkcja czyta go raz, od początku, i nigdy poza
 * jego koniec.
 */

/** Rodzaje obrazów, które trafiają do tekstu: te rozumie każdy czytnik EPUB i Word. */
export const TEXT_IMAGE_MIMES = ["image/jpeg", "image/png", "image/gif"] as const;
export type TextImageMime = (typeof TEXT_IMAGE_MIMES)[number];

/** Najdłuższy bok obrazu w tekście: większe zdjęcie urządzenie zmniejsza przed wysłaniem. */
export const TEXT_IMAGE_MAX_SIDE = 2000;

/**
 * Największy plik PNG albo GIF, który zostaje taki, jaki jest (rysunek, zrzut ekranu, przezroczystość).
 * Większy staje się zdjęciem JPEG: inaczej jedna grafika ważyłaby w książce więcej niż cały jej tekst.
 */
export const TEXT_IMAGE_KEEP_BYTES = 1_500_000;

export interface ImageInfo {
  mime: TextImageMime;
  width: number;
  height: number;
}

/** Obraz gotowy do złożenia: bajty pliku i to, co o nim wiadomo. */
export interface BookImage extends ImageInfo {
  data: Uint8Array;
}

const be16 = (data: Uint8Array, at: number) => ((data[at] ?? 0) << 8) | (data[at + 1] ?? 0);
const be32 = (data: Uint8Array, at: number) => (((data[at] ?? 0) << 24) | ((data[at + 1] ?? 0) << 16) | ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0)) >>> 0;
const le16 = (data: Uint8Array, at: number) => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function sized(mime: TextImageMime, width: number, height: number): ImageInfo | null {
  return width > 0 && height > 0 ? { mime, width, height } : null;
}

/** Wymiary JPEG stoją w pierwszym znaczniku ramki (SOF); wcześniej bywają miniatury i metadane, które trzeba przeskoczyć. */
function jpegInfo(data: Uint8Array): ImageInfo | null {
  let at = 2;
  while (at + 3 < data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1] as number;
    // Bajty wypełnienia przed znacznikiem.
    if (marker === 0xff) {
      at++;
      continue;
    }
    // Znaczniki bez długości: początek pliku, numery odcinków, znacznik tymczasowy.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // Koniec pliku albo początek danych obrazu: ramki przed nimi nie było.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = be16(data, at + 2);
    if (length < 2) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return at + 9 <= data.length ? sized("image/jpeg", be16(data, at + 7), be16(data, at + 5)) : null;
    at += 2 + length;
  }
  return null;
}

/**
 * Rodzaj i wymiary obrazu odczytane z początku pliku; `null`, gdy to nie JPEG, PNG ani GIF albo plik jest
 * ucięty. Rodzajowi podanemu przez przeglądarkę albo serwer nie ma co ufać: liczy się to, co jest w pliku.
 */
export function imageInfo(data: Uint8Array): ImageInfo | null {
  if (data.length >= 24 && PNG_SIGNATURE.every((byte, index) => data[index] === byte)) {
    // Pierwszy kawałek PNG to zawsze IHDR: szerokość i wysokość stoją zaraz za jego nazwą.
    if (data[12] !== 0x49 || data[13] !== 0x48 || data[14] !== 0x44 || data[15] !== 0x52) return null;
    return sized("image/png", be32(data, 16), be32(data, 20));
  }
  if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38 && (data[4] === 0x37 || data[4] === 0x39) && data[5] === 0x61) {
    return sized("image/gif", le16(data, 6), le16(data, 8));
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) return jpegInfo(data);
  return null;
}

/** Rozszerzenie pliku obrazu w złożonej książce. */
export function imageExtension(mime: TextImageMime): string {
  return mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "gif";
}

/**
 * Wymiary po zmniejszeniu tak, żeby dłuższy bok nie przekraczał `maxSide`. Proporcje zostają, a obraz
 * mniejszy od limitu nie rośnie. Bok nigdy nie schodzi do zera, także przy bardzo wąskim pasku.
 */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number; scaled: boolean } {
  const longer = Math.max(width, height);
  if (!(longer > maxSide)) return { width, height, scaled: false };
  const scale = maxSide / longer;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scaled: true };
}

/**
 * Co zrobić z plikiem wybranym przez autora, zanim trafi do składu. Zdjęcie zawsze przechodzi przez
 * zapis od nowa: obraca się tak, jak je zrobiono (Word i część czytników nie czyta znacznika obrotu),
 * a z pliku znikają metadane aparatu razem z miejscem zrobienia zdjęcia. Mały PNG i GIF zostają bez zmian.
 */
export function imagePlan(mime: string, width: number, height: number, bytes: number): { keep: true } | { keep: false; width: number; height: number } {
  const fit = fitWithin(width, height, TEXT_IMAGE_MAX_SIDE);
  if ((mime === "image/png" || mime === "image/gif") && !fit.scaled && bytes <= TEXT_IMAGE_KEEP_BYTES) return { keep: true };
  return { keep: false, width: fit.width, height: fit.height };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Bajty jako base64, do adresu `data:` w pliku HTML. Kawałki zbiera lista: sklejany napis przepisywałby się co krok. */
export function base64(data: Uint8Array): string {
  const pieces: string[] = [];
  const CHUNK = 3 * 4096;
  for (let from = 0; from < data.length; from += CHUNK) {
    const to = Math.min(data.length, from + CHUNK);
    let piece = "";
    let at = from;
    for (; at + 2 < to; at += 3) {
      const n = ((data[at] as number) << 16) | ((data[at + 1] as number) << 8) | (data[at + 2] as number);
      piece += BASE64.charAt(n >> 18) + BASE64.charAt((n >> 12) & 63) + BASE64.charAt((n >> 6) & 63) + BASE64.charAt(n & 63);
    }
    // Reszta trafia się tylko w ostatnim kawałku: wcześniejsze mają długość podzielną przez trzy.
    if (at < to) {
      const rest = to - at;
      const n = ((data[at] as number) << 16) | (rest === 2 ? (data[at + 1] as number) << 8 : 0);
      piece += BASE64.charAt(n >> 18) + BASE64.charAt((n >> 12) & 63) + (rest === 2 ? BASE64.charAt((n >> 6) & 63) : "=") + "=";
    }
    pieces.push(piece);
  }
  return pieces.join("");
}

/** Jednostki Worda (EMU) na piksel obrazu przy 96 punktach na cal. */
const EMU_PER_PIXEL = 9525;
/** Szerokość kolumny tekstu w pliku Worda: strona A4 bez marginesów z `docxFiles`, w EMU. */
const DOCX_COLUMN_EMU = (11906 - 2 * 1417) * 635;
/** Najwyższy obraz w pliku Worda: zostaje miejsce na wiersz tekstu na tej samej stronie. */
const DOCX_MAX_HEIGHT_EMU = Math.round((16838 - 2 * 1417) * 635 * 0.85);

/** Rozmiar obrazu w pliku Worda: naturalny, a gdy nie mieści się w kolumnie albo na stronie, pomniejszony z proporcjami. */
export function docxExtent(image: { width: number; height: number }): { cx: number; cy: number } {
  const width = image.width * EMU_PER_PIXEL;
  const height = image.height * EMU_PER_PIXEL;
  const scale = Math.min(1, DOCX_COLUMN_EMU / width, DOCX_MAX_HEIGHT_EMU / height);
  return { cx: Math.max(1, Math.round(width * scale)), cy: Math.max(1, Math.round(height * scale)) };
}

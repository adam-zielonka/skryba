/**
 * Okładka książki po stronie urządzenia: przygotowanie obrazu wybranego przez autora, wysyłka do magazynu
 * załączników serwera i pobranie go z powrotem do pliku EPUB. Sam wybór trafia do biblioteki zdarzeniem
 * `shelf.set` (pole `cover`); tutaj nic nie zmienia biblioteki.
 */
import type { BookCover } from "@skryba/core";
import { BackendError } from "../backend/types.ts";
import { sync } from "../sync.ts";

/** Dłuższy bok okładki po zmniejszeniu, w pikselach: tyle wystarcza czytnikom i księgarniom, a plik zostaje lekki. */
export const COVER_MAX_SIDE = 2560;

/** Poniżej tylu pikseli na dłuższym boku okładka będzie na dużym ekranie nieostra. */
export const COVER_SMALL_SIDE = 1000;

export interface PreparedCover {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Obraz gotowy do wysłania: obrócony tak, jak pokazuje go aparat, zmniejszony do `COVER_MAX_SIDE` i zapisany
 * jako JPEG na białym tle (przezroczyste miejsca PNG nie wychodzą czarne). Jeden rodzaj pliku dla każdej
 * okładki znaczy, że pokaże ją każdy czytnik.
 */
export async function prepareCover(file: Blob): Promise<PreparedCover> {
  // Przeglądarka nie zawsze zna rodzaj pliku (pusty przy nietypowym rozszerzeniu), więc odmawiamy tylko temu, co na pewno nie jest obrazem.
  if (file.type && !file.type.startsWith("image/")) throw new Error("To nie jest obraz. Wybierz plik JPEG albo PNG.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Nie udało się odczytać tego obrazu. Zapisz go jako JPEG albo PNG i wybierz jeszcze raz.");
  }
  try {
    const scale = Math.min(1, COVER_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Przeglądarka nie pozwoliła przetworzyć obrazu.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("Nie udało się zapisać obrazu okładki."))), "image/jpeg", 0.9);
    });
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** Nazwa pliku okładki w magazynie: nazwa wybranego pliku z rozszerzeniem tego, co naprawdę wysyłamy. */
function coverName(original: string, mime: string): string {
  const base = original.replace(/\.[^./\\]{1,8}$/, "").trim();
  return `${(base || "okladka").slice(0, 150)}.${mime === "image/png" ? "png" : "jpg"}`;
}

/**
 * Przygotowuje wybrany plik i wysyła go do magazynu załączników. Oddaje wskazanie okładki do zapisania
 * przy książce; błąd ma treść gotową do pokazania autorowi. Bez połączenia nic nie zostaje w kolejce:
 * okładkę wybiera się jeszcze raz, gdy serwer odpowiada.
 */
export async function uploadCover(file: File): Promise<BookCover> {
  const image = await prepareCover(file);
  try {
    const ref = await sync().backend.uploadBlob(image.blob, coverName(file.name, image.blob.type));
    return { ...ref, width: image.width, height: image.height };
  } catch (error) {
    if (error instanceof BackendError && error.status === 0) throw new Error("Nie udało się wysłać okładki: brak połączenia z serwerem. Wybierz ją jeszcze raz, gdy połączenie wróci.");
    throw new Error(`Nie udało się wysłać okładki. ${error instanceof Error && error.message ? error.message : "Spróbuj ponownie."}`);
  }
}

/**
 * Obraz okładki z magazynu serwera, do włożenia w plik EPUB. Odpowiedź, która nie jest obrazem (strona
 * logowania, błąd pośrednika), jest błędem: inaczej trafiłaby do książki jako zepsuta okładka.
 */
export async function coverBytes(cover: Pick<BookCover, "sha">): Promise<Uint8Array<ArrayBuffer>> {
  const url = sync().backend.blobUrl(cover.sha);
  if (!url) throw new Error("Nie ma pliku okładki.");
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Serwer odpowiedział błędem ${response.status}.`);
  if (!(response.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("Serwer nie oddał obrazu.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("Plik okładki jest pusty.");
  return bytes;
}

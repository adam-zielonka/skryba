/**
 * Szkic nowego zapisku na tym urządzeniu: tekst wpisany w oknie „Nowy zapisek”, który nie stał się
 * jeszcze zapiskiem. Przeżywa przeładowanie strony i zamknięcie aplikacji; znika, gdy autor zapisze
 * zapisek albo świadomie go porzuci. Zdjęcia i nagrania tu nie trafiają: są za duże na tę pamięć.
 */
const DRAFT_KEY = "skryba.capture.draft";

/**
 * Szkic, którego pamięć przeglądarki nie przyjęła (pełna albo wyłączona): żyje do zamknięcia strony. Bez tego
 * treść udostępniona z innej aplikacji przepadałaby między startem a otwarciem okna zapisku.
 */
let unsaved: string | null = null;

export function loadCaptureDraft(): string {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Zapisuje szkic przy każdej zmianie; pusty tekst go usuwa. */
export function saveCaptureDraft(text: string): void {
  try {
    if (text.trim()) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
    unsaved = null;
  } catch {
    // Przeładowania strony taki szkic nie przeżyje, ale zamknięcie i otwarcie okna zapisku już tak.
    unsaved = text.trim() ? text : null;
  }
}

export function clearCaptureDraft(): void {
  saveCaptureDraft("");
}

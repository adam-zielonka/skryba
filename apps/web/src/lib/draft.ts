/**
 * Szkic nowego zapisku na tym urządzeniu: tekst wpisany w oknie „Nowy zapisek”, który nie stał się
 * jeszcze zapiskiem. Przeżywa przeładowanie strony i zamknięcie aplikacji; znika, gdy autor zapisze
 * zapisek albo świadomie go porzuci. Zdjęcia i nagrania tu nie trafiają: są za duże na tę pamięć.
 */
const DRAFT_KEY = "skryba.capture.draft";

export function loadCaptureDraft(): string {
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
  } catch {
    /* pamięć przeglądarki jest pełna albo wyłączona: szkic zostaje tylko w otwartym oknie */
  }
}

export function clearCaptureDraft(): void {
  saveCaptureDraft("");
}

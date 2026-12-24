import { MAX_TEXT } from "@skryba/core";
import { loadCaptureDraft, saveCaptureDraft } from "./draft.ts";
import { NEW_CAPTURE_PARAM, NEW_CAPTURE_VALUE, SHARE_PARAMS } from "./share-params.ts";

/**
 * Wejście z innych aplikacji. Zainstalowana Skryba staje w systemowym „Udostępnij” (Android, a na komputerze
 * Chrome albo Edge, zależnie od systemu; iPhone nie daje stronom takiej możliwości) i ma skróty pod ikoną.
 * System otwiera wtedy aplikację pod adresem z polami z `share-params.ts`.
 *
 * Taki adres może też podsunąć cudza strona zwykłym odnośnikiem, a przeglądarka dołączy do niego logowanie
 * autora. Dlatego udostępniona treść niczego sama nie zapisuje: trafia do szkicu nowego zapisku na tym
 * urządzeniu i otwiera jego okno, a zapiskiem staje się dopiero, gdy autor naciśnie „Zapisz w Zebranych”.
 */

/** Początek tekstu nie dłuższy niż `length`, bez połowy znaku spoza podstawowego zakresu (emoji) na końcu. */
function startOf(text: string, length: number): string {
  if (text.length <= length) return text;
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}

interface Fitted {
  text: string;
  /** Całość była dłuższa niż limit: `text` jest jej początkiem. */
  cut: boolean;
}

function fit(params: URLSearchParams, limit: number): Fitted {
  const clean = (name: string) => (params.get(name) ?? "").replace(/\r\n?/g, "\n").trim();
  const title = clean(SHARE_PARAMS.title);
  const text = clean(SHARE_PARAMS.text);
  const url = clean(SHARE_PARAMS.url);
  // Aplikacje często powtarzają tytuł w treści, a adres wkładają do treści zamiast do własnego pola.
  const before = title && !text.includes(title) ? title : "";
  const after = url && !text.includes(url) ? url : "";
  const join = (body: string) => [before, body, after].filter(Boolean).join("\n\n");
  const whole = join(text);
  if (whole.length <= limit) return { text: whole, cut: false };
  const room = limit - (whole.length - text.length);
  // Sam tytuł z adresem są dłuższe niż zapisek tylko w adresie zrobionym na złość: wtedy liczy się początek całości.
  return { text: room > 0 ? join(startOf(text, room).trimEnd()) : startOf(whole, limit), cut: true };
}

/**
 * Tytuł, treść i adres z udostępnienia jako jeden tekst: w osobnych akapitach i bez powtórzeń. Wchodzi
 * tyle, ile mieści zapisek (`MAX_TEXT`). Gdy całość jest dłuższa, ustępuje treść, a tytuł i adres strony
 * zostają: bez adresu autor nie wróciłby do reszty.
 */
export function sharedText(params: URLSearchParams, limit = MAX_TEXT): string {
  return fit(params, limit).text;
}

/** Szkic, który autor już miał, zostaje nad udostępnioną treścią; ta sama treść nie dokleja się drugi raz. */
export function joinDraft(draft: string, added: string): string {
  if (!added.trim()) return draft;
  if (!draft.trim()) return added;
  if (draft.includes(added)) return draft;
  return `${draft.trimEnd()}\n\n${added}`;
}

/** Czy adres prosi o nowy zapisek: udostępnienie z innej aplikacji albo skrót ikony. */
export function asksForCapture(params: URLSearchParams): boolean {
  return Object.values(SHARE_PARAMS).some((name) => params.has(name)) || params.get(NEW_CAPTURE_PARAM) === NEW_CAPTURE_VALUE;
}

/** Prośba o okno nowego zapisku, która czeka, aż aplikacja wstanie. */
export interface CaptureRequest {
  /** Udostępniona treść była dłuższa, niż mieści zapisek: w szkicu jest jej początek. */
  cut: boolean;
}

let waiting: CaptureRequest | null = null;

/**
 * Wołane raz, przy starcie, zanim cokolwiek się narysuje. Udostępniona treść od razu trafia do szkicu
 * zapisku (pamięć urządzenia nie potrzebuje biblioteki ani sieci), a pola znikają z adresu: przeładowanie
 * strony ani „wstecz” nie przyniosą tej samej treści drugi raz. Treść dłuższa, niż mieści zapisek, wchodzi
 * do szkicu początkiem, a aplikacja mówi o tym autorowi, gdy otworzy okno (`CaptureRequest.cut`); limit
 * podają tylko testy.
 */
export function catchShared(limit = MAX_TEXT): void {
  const params = new URLSearchParams(location.search);
  if (!asksForCapture(params)) return;
  const shared = fit(params, limit);
  if (shared.text) saveCaptureDraft(joinDraft(loadCaptureDraft(), shared.text));
  waiting = { cut: shared.cut };
  for (const name of [...Object.values(SHARE_PARAMS), NEW_CAPTURE_PARAM]) params.delete(name);
  const rest = params.toString();
  try {
    history.replaceState(history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
  } catch {
    // Przeglądarka nie dała zmienić adresu: treść jest już w szkicu, a start aplikacji jest ważniejszy niż czysty
    // adres. Po przeładowaniu ta sama treść nie doklei się do szkicu drugi raz (`joinDraft`).
  }
}

/** Raz po starcie z adresu, który prosił o nowy zapisek, oddaje tę prośbę: aplikacja otwiera wtedy jego okno. */
export function takeCaptureRequest(): CaptureRequest | null {
  const asked = waiting;
  waiting = null;
  return asked;
}

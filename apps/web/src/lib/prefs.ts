import { isReminderTime } from "@skryba/core";
import { useSyncExternalStore } from "react";

/**
 * Ustawienia tego urządzenia: wygląd i skład tekstu w edytorze. Trzymane lokalnie,
 * bo telefon i komputer potrzebują innego rozmiaru pisma. Ustawienia wspólne
 * dla wszystkich urządzeń (np. dzienny cel) żyją w bibliotece. Godzina przypomnienia
 * o pisaniu też zostaje tutaj: plik kalendarza pobiera się na to urządzenie.
 */

export type Palette = "kasztan" | "atrament" | "mech" | "wrzos" | "morze" | "grafit";
export type EditorFont = "serif" | "sans" | "mono";

export interface DevicePrefs {
  palette: Palette;
  font: EditorFont;
  /** Rozmiar pisma w edytorze, w pikselach. */
  size: number;
  /** Szerokość kolumny tekstu, w rem. */
  width: number;
  leading: number;
  spellcheck: boolean;
  /** Polska typografia przy pisaniu: cudzysłowy „ ”, myślniki i wielokropek ze zwykłych znaków klawiatury. */
  typography: boolean;
  /** Godzina przypomnienia o pisaniu („GG:MM”), którą niesie plik kalendarza; pusty tekst, dopóki autor jej nie wybrał. */
  reminder: string;
}

export const DEFAULT_PREFS: DevicePrefs = { palette: "kasztan", font: "serif", size: 18, width: 44, leading: 1.75, spellcheck: true, typography: true, reminder: "" };

export const PALETTES: { id: Palette; label: string; light: string; dark: string }[] = [
  { id: "kasztan", label: "Kasztan", light: "#8a3b2a", dark: "#e0a560" },
  { id: "atrament", label: "Atrament", light: "#2f4f7f", dark: "#8fb4e6" },
  { id: "mech", label: "Mech", light: "#3f6b3a", dark: "#a3c48a" },
  { id: "wrzos", label: "Wrzos", light: "#6f4a86", dark: "#c7a0d6" },
  { id: "morze", label: "Morze", light: "#1f6f6a", dark: "#6fc7bd" },
  { id: "grafit", label: "Grafit", light: "#45403a", dark: "#d9d2c5" },
];

export const FONTS: { id: EditorFont; label: string; stack: string }[] = [
  { id: "serif", label: "Szeryfowy", stack: "var(--font-serif)" },
  { id: "sans", label: "Bezszeryfowy", stack: "var(--font-sans)" },
  { id: "mono", label: "Maszynowy", stack: 'ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace' },
];

export const LIMITS = { size: [15, 24], width: [32, 60], leading: [1.4, 2.1] } as const;

const KEY = "skryba.prefs";
const listeners = new Set<() => void>();

const clamp = (value: unknown, [min, max]: readonly [number, number], fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

// Odczyt stoi po wszystkim, czego używa: wywołany wcześniej trafiał na `clamp`, którego jeszcze nie było,
// a własne `catch` zamieniało to po cichu na ustawienia domyślne przy każdym otwarciu aplikacji.
let current: DevicePrefs = read();

function read(): DevicePrefs {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<DevicePrefs>;
    return {
      palette: PALETTES.some((p) => p.id === stored.palette) ? (stored.palette as Palette) : DEFAULT_PREFS.palette,
      font: FONTS.some((f) => f.id === stored.font) ? (stored.font as EditorFont) : DEFAULT_PREFS.font,
      size: clamp(stored.size, LIMITS.size, DEFAULT_PREFS.size),
      width: clamp(stored.width, LIMITS.width, DEFAULT_PREFS.width),
      leading: clamp(stored.leading, LIMITS.leading, DEFAULT_PREFS.leading),
      spellcheck: stored.spellcheck !== false,
      typography: stored.typography !== false,
      reminder: isReminderTime(stored.reminder) ? stored.reminder.slice(0, 5) : DEFAULT_PREFS.reminder,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function applyPrefs(prefs: DevicePrefs): void {
  const root = document.documentElement;
  if (prefs.palette === DEFAULT_PREFS.palette) delete root.dataset.palette;
  else root.dataset.palette = prefs.palette;
  root.style.setProperty("--editor-font", FONTS.find((f) => f.id === prefs.font)?.stack ?? "var(--font-serif)");
  root.style.setProperty("--editor-size", `${prefs.size}px`);
  root.style.setProperty("--editor-width", `${prefs.width}rem`);
  root.style.setProperty("--editor-leading", String(prefs.leading));
}

export function getPrefs(): DevicePrefs {
  return current;
}

export function setPrefs(patch: Partial<DevicePrefs>): void {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  applyPrefs(current);
  for (const listener of listeners) listener();
}

export function resetTypography(): void {
  const { font, size, width, leading, spellcheck, typography } = DEFAULT_PREFS;
  setPrefs({ font, size, width, leading, spellcheck, typography });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePrefs(): DevicePrefs {
  return useSyncExternalStore(subscribe, getPrefs);
}

/** Wołane raz przy starcie, przed pierwszym rysowaniem. */
export function watchPrefs(): void {
  applyPrefs(current);
}

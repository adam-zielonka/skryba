import { useSyncExternalStore } from "react";
import { useMedia } from "@/hooks/use-media";
import { sync } from "../sync.ts";
import { TOUCH_ONLY } from "./platform.ts";

/**
 * Pełny ekran na komputerze: cała aplikacja bez ramek przeglądarki. Stan trzyma przeglądarka, nie aplikacja:
 * wychodzi się z niego także jej własnym sposobem, a przeładowanie strony go kończy.
 */

/** Blokada klawiszy w Chromium; inne przeglądarki jej nie mają. */
interface KeyboardLock {
  lock?(keys: string[]): Promise<void>;
  unlock?(): void;
}

const keyboard = (): KeyboardLock | undefined => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;

/** Aplikacja sama przeszła na pełny ekran (z F11 przeglądarka nie podaje tu nic). */
const isOn = (): boolean => document.fullscreenElement != null;

function subscribe(changed: () => void): () => void {
  document.addEventListener("fullscreenchange", changed);
  return () => document.removeEventListener("fullscreenchange", changed);
}

/**
 * Esc na pełnym ekranie należy do przeglądarki: wychodzi z niego i do strony nie dociera, więc zamknięcie okna
 * albo paska „znajdź i zamień” wyrzucałoby autora z pełnego ekranu. Gdzie przeglądarka umie oddać ten klawisz
 * stronie, Esc działa jak zawsze, a pełny ekran kończy dłuższe przytrzymanie (mówi o tym sama przeglądarka).
 */
function keepEscape(): void {
  keyboard()
    ?.lock?.(["Escape"])
    .catch(() => {});
}

document.addEventListener("fullscreenchange", () => {
  if (!isOn()) keyboard()?.unlock?.();
});

/** Wchodzi na pełny ekran albo z niego wychodzi. Musi paść wprost z naciśnięcia autora. */
export async function toggleFullscreen(): Promise<void> {
  try {
    if (isOn()) await document.exitFullscreen();
    else {
      await document.documentElement.requestFullscreen();
      keepEscape();
    }
  } catch {
    sync().notify(isOn() ? "Nie udało się wyjść z pełnego ekranu." : "Przeglądarka nie pozwoliła przejść na pełny ekran.");
  }
}

export interface Fullscreen {
  /** Czy przełącznik ma sens: przeglądarka to umie, urządzenie nie jest obsługiwane tylko palcem. */
  offered: boolean;
  on: boolean;
  /** Napis przełącznika w obecnym stanie. */
  label: string;
  toggle(): void;
}

/**
 * Przełącznik pełnego ekranu. Nie jest podawany na telefonie ani wtedy, gdy przeglądarka jest na pełnym ekranie
 * z własnej woli (F11, zielony przycisk okna): strona nie umie z niego wyjść, a wejście drugi raz nic nie daje.
 */
export function useFullscreen(): Fullscreen {
  const on = useSyncExternalStore(subscribe, isOn);
  const touchOnly = useMedia(TOUCH_ONLY);
  const filled = useMedia("(display-mode: fullscreen)");
  const offered = document.fullscreenEnabled === true && !touchOnly && (on || !filled);
  return { offered, on, label: on ? "Wyjdź z pełnego ekranu" : "Pełny ekran", toggle: () => void toggleFullscreen() };
}

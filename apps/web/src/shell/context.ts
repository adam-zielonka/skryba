import type { ShelfKind } from "@skryba/core";
import { createContext, useContext } from "react";

/** Okna i tryby wspólne dla całej aplikacji, dostępne z dowolnego widoku. */
export interface Shell {
  capture(): void;
  /** Pełne wyszukiwanie w bibliotece. */
  search(): void;
  /** Szybkie przejście do tekstu, zbioru albo polecenia. */
  jump(): void;
  newShelf(kind: ShelfKind): void;
  /**
   * Okno wgrywania plików; `shelf` to zbiór, z którego autor je otworzył. Okno należy do całej aplikacji,
   * nie do widoku: wgrywanie zmienia bibliotekę pod widokiem (zbiór bez ustawień potrafi w trakcie zmienić
   * rodzaj, a z nim widok), a przebieg nie może zostać bez okna, które o nim mówi.
   */
  importFiles(shelf?: string): void;
  /** Tryb skupienia: znika wszystko poza tekstem. */
  focus: boolean;
  setFocus(on: boolean): void;
}

export const ShellContext = createContext<Shell>({ capture() {}, search() {}, jump() {}, newShelf() {}, importFiles() {}, focus: false, setFocus() {} });

export function useShell(): Shell {
  return useContext(ShellContext);
}

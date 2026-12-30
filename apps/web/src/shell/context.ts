import type { ShelfKind } from "@skryba/core";
import { createContext, useContext } from "react";

/** Co autor ustawia w dzienniku w osobnym oknie. */
export type JournalSetupKind = "templates" | "questions";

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
  /**
   * Okno szablonów wpisu albo pytań dziennika. Też należy do całej aplikacji: dziennik, któremu na innym
   * urządzeniu zmieniono nazwę, znika spod swojego adresu razem z widokiem, a szablon albo pytanie pisane
   * w oknie ma to przetrwać.
   */
  journalSetup(shelf: string, what: JournalSetupKind): void;
  /** Okno zakładek teczki. Należy do całej aplikacji z tego samego powodu co okna dziennika. */
  folderTabs(shelf: string): void;
  /** Tryb skupienia: znika wszystko poza tekstem. */
  focus: boolean;
  setFocus(on: boolean): void;
}

export const ShellContext = createContext<Shell>({ capture() {}, search() {}, jump() {}, newShelf() {}, importFiles() {}, journalSetup() {}, folderTabs() {}, focus: false, setFocus() {} });

export function useShell(): Shell {
  return useContext(ShellContext);
}

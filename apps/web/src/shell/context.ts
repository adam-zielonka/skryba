import type { ShelfKind } from "@skryba/core";
import { createContext, useContext } from "react";

/** Okna i tryby wspólne dla całej aplikacji, dostępne z dowolnego widoku. */
export interface Shell {
  capture(): void;
  search(): void;
  newShelf(kind: ShelfKind): void;
  /** Tryb skupienia: znika wszystko poza tekstem. */
  focus: boolean;
  setFocus(on: boolean): void;
}

export const ShellContext = createContext<Shell>({ capture() {}, search() {}, newShelf() {}, focus: false, setFocus() {} });

export function useShell(): Shell {
  return useContext(ShellContext);
}

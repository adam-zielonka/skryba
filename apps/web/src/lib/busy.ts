import { useEffect } from "react";

/**
 * Miejsca, w których autor ma teraz coś, czego nie wolno mu zabrać spod ręki: niezapisany
 * akapit w edytorze, otwarty zapisek, trwające nagranie. Dopóki któreś trwa, aplikacja nie
 * przeładowuje się sama (np. po pobraniu nowej wersji).
 */
const holds = new Set<symbol>();

/** Zgłasza zajętość; zwrócona funkcja ją kończy. */
export function hold(): () => void {
  const key = Symbol("zajęte");
  holds.add(key);
  return () => {
    holds.delete(key);
  };
}

export function isBusy(): boolean {
  return holds.size > 0;
}

/** Zajętość na czas, gdy `active` jest prawdą. */
export function useHold(active: boolean): void {
  useEffect(() => (active ? hold() : undefined), [active]);
}

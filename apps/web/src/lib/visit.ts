import { type RefObject, createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";

/**
 * Pamięć wizyty: to, co widok trzyma pod wpisem historii przeglądarki, na którym stoi (`currentVisit`
 * w `router.ts`). Lista, z której autor otworzył tekst, jest po powrocie rysowana od nowa; bez tej pamięci
 * wracałaby na początek, bez filtra i na pierwszej zakładce. „Wstecz” wraca do dawnego wpisu, więc widok
 * dostaje z powrotem swoje miejsce, a nowe przejście (odnośnik, zakładka u dołu) zaczyna od początku.
 *
 * Żyje w pamięci karty: po przeładowaniu strony widoki zaczynają od początku.
 */

interface Kept {
  /** Przewinięcie strony widoku. */
  top?: number;
  /** Stan widoku pod nazwami, które sam sobie wybrał (`useVisitState`). */
  values: Map<string, unknown>;
}

/** Tyle wizyt ma pamięć; ustępują te najdawniej ruszane. */
const VISITS_LIMIT = 60;

const visits = new Map<string, Kept>();

function keptFor(visit: string): Kept {
  let kept = visits.get(visit);
  // Wyjęta i włożona na nowo staje na końcu kolejki do zapomnienia.
  if (kept) visits.delete(visit);
  else kept = { values: new Map() };
  visits.set(visit, kept);
  for (const old of visits.keys()) {
    if (visits.size <= VISITS_LIMIT) break;
    visits.delete(old);
  }
  return kept;
}

/** Zapomina wszystkie wizyty (testy zaczynają od czystej pamięci). */
export function forgetVisits(): void {
  visits.clear();
}

/**
 * Wizyta, do której należy widok pod spodem. Pusty napis znaczy, że widok nie ma własnego wpisu historii
 * (strona przeładowana z otwartym oknem nad nim) i niczego nie pamięta.
 */
export const VisitContext = createContext("");

/**
 * Stan widoku, który ma wrócić razem z nim: filtr listy, zakładka, miesiąc kalendarza. Działa jak `useState`,
 * tylko zaczyna od tego, co zostało pod tą wizytą. Nazwa jest wspólna dla całej wizyty, więc dwa miejsca
 * jednego widoku biorą różne.
 */
export function useVisitState<T>(name: string, initial: T | (() => T)): [T, (next: T) => void] {
  const visit = useContext(VisitContext);
  const [value, setValue] = useState<T>(() => {
    const values = visit ? visits.get(visit)?.values : undefined;
    if (values?.has(name)) return values.get(name) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  const where = useRef(visit);
  where.current = visit;
  const set = useCallback(
    (next: T) => {
      setValue(next);
      if (where.current) keptFor(where.current).values.set(name, next);
    },
    [name],
  );
  return [value, set];
}

/** Tyle czasu strona, która wróciła krótsza, niż była, ma na dorośnięcie do zapamiętanego miejsca. */
const SETTLE_MS = 1500;

/**
 * Przewijana strona widoku pamięta, dokąd była przewinięta, i wraca tam, gdy autor wraca do tej wizyty.
 * `scroller` to element, który się przewija, a `content` to jego treść: gdy przy powrocie jest jeszcze za
 * krótka (część listy dochodzi po chwili), strona czeka na nią, dopóki autor sam nie zacznie przewijać.
 */
export function useVisitScroll(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>): void {
  const visit = useContext(VisitContext);
  const where = useRef(visit);
  where.current = visit;
  // Strona, która jeszcze dochodzi do swojego miejsca, przewija się sama: tych położeń nie wolno zapamiętać.
  const settling = useRef(false);

  useLayoutEffect(() => {
    const page = scroller.current;
    if (!page) return;
    const onScroll = () => {
      if (settling.current || !where.current) return;
      keptFor(where.current).top = page.scrollTop;
    };
    page.addEventListener("scroll", onScroll, { passive: true });
    return () => page.removeEventListener("scroll", onScroll);
  }, [scroller]);

  useLayoutEffect(() => {
    const page = scroller.current;
    if (!page || !visit) return;
    const kept = keptFor(visit);
    // Nowa wizyta zaczyna tam, gdzie strona stoi: na początku, a gdy ta sama strona została pod nowym adresem
    // (lista zawężona do miejsca), w miejscu, w którym była. Powrót do tej wizyty wraca dokładnie tu.
    if (kept.top === undefined) {
      kept.top = page.scrollTop;
      return;
    }
    const top = kept.top;
    const reach = () => {
      page.scrollTop = top;
      // Przeglądarka nie przewinie dalej, niż sięga treść; ułamek piksela różnicy to już to samo miejsce.
      return Math.abs(page.scrollTop - top) < 2;
    };
    if (reach()) return;
    settling.current = true;
    const stop = () => {
      settling.current = false;
      clearTimeout(timer);
      watcher?.disconnect();
      for (const name of TOUCHES) page.removeEventListener(name, stop);
    };
    const watcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => reach() && stop());
    if (content.current) watcher?.observe(content.current);
    const timer = setTimeout(stop, SETTLE_MS);
    for (const name of TOUCHES) page.addEventListener(name, stop, { passive: true });
    return stop;
  }, [visit, scroller, content]);
}

/** Po tym widać, że stronę rusza autor, a nie ona sama. */
const TOUCHES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

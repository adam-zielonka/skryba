import { type Route, href, isOverlay, replaceRoute, routeOf, startHere } from "./router.ts";

/**
 * Pamięć miejsca na tym urządzeniu: widok, w którym autor skończył, i miejsce w każdym z ostatnio
 * otwieranych tekstów. Adres strony trzyma miejsce tylko do zamknięcia karty; aplikacja przypięta
 * do ekranu telefonu startuje zawsze spod adresu startowego, a powrót z logowania gubi adres.
 */

const PLACE_KEY = "skryba.place";
const SPOTS_KEY = "skryba.spots";
/** Tyle ostatnio otwieranych tekstów pamięta swoje miejsce. */
const SPOTS_LIMIT = 80;

/** Miejsce w tekście: kursor i pierwszy widoczny wiersz, oba jako położenia w treści. */
export interface Spot {
  head: number;
  top: number;
}

/** Zapamiętuje widok, w którym jest autor. Okna nad widokiem (ustawienia, statystyki, wyszukiwanie) nie są miejscem. */
export function rememberPlace(route: Route): void {
  if (isOverlay(route)) return;
  // Wyróżnienia z wyszukiwania należą do jednej wizyty: po powrocie tekst otwiera się zwyczajnie.
  const plain: Route = route.name === "work" ? { name: "work", workId: route.workId } : route;
  try {
    localStorage.setItem(PLACE_KEY, href(plain));
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: aplikacja działa dalej, tylko nie wróci w to miejsce.
  }
}

/** Widok, w którym autor był ostatnio na tym urządzeniu. */
export function lastPlace(): Route | null {
  try {
    const stored = localStorage.getItem(PLACE_KEY);
    if (!stored) return null;
    const route = routeOf(stored);
    return isOverlay(route) ? null : route;
  } catch {
    return null;
  }
}

/**
 * Aplikacja otwarta bez adresu (ikona na ekranie telefonu, powrót z logowania, sam adres strony)
 * wraca do ostatniego miejsca. Adres podany wprost zawsze wygrywa. Wołane przed pierwszym rysowaniem.
 */
export function resumePlace(): void {
  startHere();
  if (location.hash !== "" && location.hash !== "#") return;
  const place = lastPlace();
  if (!place || place.name === "home") return;
  replaceRoute(place);
}

/**
 * Zapomina zapamiętany widok, a gdy zawiódł widok tekstu, także miejsce w tym tekście. Po błędzie
 * widoku aplikacja otwarta od nowa nie może wracać prosto do tego, co ją przed chwilą wyłożyło.
 */
export function forgetPlace(failed?: Route): void {
  try {
    localStorage.removeItem(PLACE_KEY);
  } catch {
    // Wyłączona pamięć przeglądarki: nie ma czego zapominać.
  }
  if (failed?.name === "work") rememberSpot(failed.workId, { head: 0, top: 0 });
}

type Stored = Record<string, [head: number, top: number, at: number]>;

function readSpots(): Stored {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SPOTS_KEY) ?? "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Stored) : {};
  } catch {
    return {};
  }
}

const position = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0);

/** Miejsce, w którym autor ostatnio był w tym tekście. */
export function spotOf(workId: string): Spot | null {
  const entry = readSpots()[workId];
  if (!Array.isArray(entry)) return null;
  const spot = { head: position(entry[0]), top: position(entry[1]) };
  return spot.head === 0 && spot.top === 0 ? null : spot;
}

/** Zapamiętuje miejsce w tekście; najdawniej otwierane teksty ustępują nowszym. */
export function rememberSpot(workId: string, spot: Spot): void {
  const spots = readSpots();
  const known = spots[workId];
  if (spot.head === 0 && spot.top === 0) {
    if (!known) return;
    delete spots[workId];
  } else {
    if (known && known[0] === spot.head && known[1] === spot.top) return;
    spots[workId] = [spot.head, spot.top, Date.now()];
    const ids = Object.keys(spots);
    if (ids.length > SPOTS_LIMIT) {
      ids.sort((a, b) => (spots[a]?.[2] ?? 0) - (spots[b]?.[2] ?? 0));
      for (const id of ids.slice(0, ids.length - SPOTS_LIMIT)) delete spots[id];
    }
  }
  try {
    localStorage.setItem(SPOTS_KEY, JSON.stringify(spots));
  } catch {
    // Jak wyżej: brak miejsca w pamięci przeglądarki nie może przeszkadzać w pisaniu.
  }
}

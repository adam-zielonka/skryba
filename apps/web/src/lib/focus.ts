import { isOverlay, routeOf } from "./router.ts";

/**
 * Miejsce, w którym autor był, zanim otworzył okno. Szukanie, ustawienia, statystyki i szybkie
 * przejście otwiera adres albo skrót klawiszowy, a nie przycisk znany Radiksowi, więc po zamknięciu
 * same nie wiedzą, dokąd oddać fokus: zostawał na stronie i pisanie trafiało donikąd, dopóki autor
 * nie kliknął w tekst.
 *
 * Zamknięcie okna przywraca stan sprzed otwarcia i nic ponad to: fokus wraca do miejsca tylko wtedy,
 * gdy przeszedł z niego prosto do okna. W każdym innym razie zostaje na stronie, jak dawniej.
 * Pilnują tego cztery zastrzeżenia:
 * - gdy nad widokiem zostaje coś otwartego (inne okno, rozwinięte menu, lista wyboru), fokus wraca
 *   do tego, nigdy pod to: pisanie trafiałoby do tekstu, na który autor nie patrzy;
 * - miejsce, z którego autor sam wyszedł (kliknął obok, rozwinął menu, przeglądarka nie dała fokusu
 *   naciśniętemu przyciskowi), nie jest już jego miejscem, choćby nic innego go nie zastąpiło;
 * - miejsce jest ważne tylko w widoku, w którym autor je zostawił. Gdy okno zaprowadziło go gdzie
 *   indziej (tekst wybrany z szybkiego przejścia, wynik wyszukiwania), dawny odnośnik w pasku bocznym
 *   nie jest już „tam, gdzie był”: Enter wyprowadzałby z tekstu, który dopiero co się otworzył;
 * - miejsce zasłonięte (panel boczny na wąskim ekranie) nie dostaje fokusu: autor go nie widzi.
 */
const WINDOW = '[role="dialog"], [role="alertdialog"]';
/** Warstwy nad widokiem: okna, a także menu i listy wyboru. Fokus w warstwie nie jest miejscem autora w widoku. */
const LAYER = `${WINDOW}, [role="menu"], [role="listbox"]`;
/**
 * Warstwy, które stoją otwarte. Okno bez znacznika stanu liczy się jak otwarte: lepiej nie oddać fokusu,
 * niż oddać go pod okno. Menu i lista wyboru muszą mieć stan: lista wyników szybkiego przejścia go nie ma.
 */
const OPEN_LAYER =
  '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"][data-state="open"], [role="listbox"][data-state="open"]';
/** Niewidoczne strażniki Radiksa na brzegach strony: fokus bywa na nich przez chwilę i nie jest to miejsce autora. */
const GUARD = "[data-radix-focus-guard]";
/** To, co właśnie się zamyka (znikające tło okna), niczego już nie zasłania. */
const CLOSING = '[data-state="closed"]';

/** Widok pod oknami; ustawienia, statystyki i wyszukiwanie są oknem nad nim, nie widokiem. */
function viewOf(hash: string): string | null {
  const route = routeOf(hash);
  if (isOverlay(route)) return null;
  return route.name === "work" ? `work/${route.workId}` : route.name === "shelf" ? `shelf/${route.shelf}` : route.name;
}

let place: HTMLElement | null = null;
/** Widok, w którym autor zostawił miejsce. */
let placeView = "";
/**
 * Miejsce ma fokus albo oddało go prosto oknu. Gdy fokus odszedł z niego gdzie indziej albo donikąd,
 * autor z niego wyszedł i zamknięcie okna już go tam nie zaprowadzi.
 */
let held = false;
/** Ostatni zwykły widok: to on stoi pod oknem, którego adres jest teraz w pasku. */
let under = viewOf(location.hash) ?? "";
/** Ostatnie miejsce autora w każdej z warstw: do niego wraca fokus, gdy zamyka się okno leżące wyżej. */
const within = new WeakMap<Element, HTMLElement>();

const currentView = () => viewOf(location.hash) ?? under;

document.addEventListener(
  "focusin",
  (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target === document.body || target.matches(GUARD)) return;
    const layer = target.closest(LAYER);
    if (layer) {
      within.set(layer, target);
      return;
    }
    place = target;
    placeView = currentView();
    held = true;
  },
  true,
);
document.addEventListener(
  "focusout",
  (event) => {
    if (event.target !== place) return;
    const next = event.relatedTarget;
    held = next instanceof Element && next.closest(WINDOW) !== null;
  },
  true,
);
window.addEventListener("hashchange", () => {
  const now = viewOf(location.hash);
  if (now === null) return;
  under = now;
  // Miejsce, które zostało na ekranie z fokusem (odnośnik w pasku bocznym), przechodzi do nowego widoku razem z autorem.
  if (place && document.activeElement === place) placeView = now;
});

/**
 * Czy środek widocznej części elementu leży pod czymś innym. Przeglądarka, która tego nie powie
 * (i test bez układu strony), odpowiada „nie”: o tym, czy autor był w miejscu, mówi wtedy samo `held`.
 */
function covered(element: HTMLElement): boolean {
  if (typeof document.elementsFromPoint !== "function") return false;
  const box = element.getBoundingClientRect();
  const left = Math.max(box.left, 0);
  const right = Math.min(box.right, window.innerWidth);
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, window.innerHeight);
  if (right <= left || bottom <= top) return false;
  const above = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2).find((hit) => hit.closest(CLOSING) === null);
  return above !== undefined && !element.contains(above) && !above.contains(element);
}

/**
 * Do `onCloseAutoFocus` okna: przywraca fokus sprzed otwarcia. Fokus, który ma już nowe miejsce
 * (następne okno, pole w widoku pod spodem), zostaje, gdzie jest.
 */
export function returnFocus(event: Event): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) return;
  const open = document.querySelectorAll<HTMLElement>(OPEN_LAYER);
  const top = open[open.length - 1];
  if (top) {
    // Pod zamkniętym oknem zostało coś otwartego: fokus wraca do tego, tam gdzie autor w tym był.
    event.preventDefault();
    const inner = within.get(top);
    if (inner && top.contains(inner)) inner.focus({ preventScroll: true });
    // Tamto miejsce zniknęło albo nie przyjmuje fokusu: zostaje sama warstwa, żeby klawiatura nie pisała obok niej.
    if (!top.contains(document.activeElement)) top.focus({ preventScroll: true });
    return;
  }
  if (!held || !place?.isConnected || placeView !== currentView() || covered(place)) {
    // Fokus zostaje na stronie. Następne okno otworzy się już stąd, a nie z dawnego miejsca.
    held = false;
    return;
  }
  event.preventDefault();
  // Bez przewijania: widok pod oknem stoi tam, gdzie autor go zostawił.
  place.focus({ preventScroll: true });
}

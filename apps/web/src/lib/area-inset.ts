/**
 * Ukryty odstęp pola tekstowego. iPhone trzyma w polu `textarea` po bokach własny odstęp (trzy piksele), którego
 * nie ma w stylach i którego nie da się zdjąć: wiersze łamią się w nim wcześniej niż w zwykłym elemencie o tej
 * samej szerokości. Warstwa rysowana na polu (oznaczenia miejsc do sprawdzenia w `components/CaptureText.tsx`)
 * musi łamać wiersze tak samo, więc odstęp mierzy się tu raz, zamiast zgadywać go z nazwy przeglądarki: dwa słowa
 * stają w polu i w zwykłym elemencie, a różnica najmniejszej szerokości, przy której mieszczą się w jednym wierszu,
 * to dwa takie odstępy.
 */

const LINE = 20;
const WIDEST = 400;
const STEP = 0.25;
/** Większy wynik jest pomyłką pomiaru, nie odstępem. */
const SANE = 8;
const WORDS = "mmmmmmmm mmmmmmmm";

/** Najmniejsza szerokość, przy której treść mieści się w jednym wierszu; `null`, gdy nie mieści się w żadnej. */
export function narrowestFit(fits: (width: number) => boolean): number | null {
  if (!fits(WIDEST)) return null;
  let low = 0;
  let high = WIDEST;
  while (high - low > STEP) {
    const middle = (low + high) / 2;
    if (fits(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** Odstęp po jednej stronie pola z dwóch pomiarów; `null`, gdy pomiar się nie udał albo wyszedł niewiarygodnie. */
export function insetFrom(area: number | null, plain: number | null): number | null {
  if (area === null || plain === null) return null;
  const inset = (area - plain) / 2;
  if (inset < -1 || inset > SANE) return null;
  return Math.max(0, Math.round(inset * 2) / 2);
}

function probe(tag: "textarea" | "div"): { fits(width: number): boolean; remove(): void } {
  const element = document.createElement(tag);
  const css = element.style;
  css.position = "absolute";
  css.visibility = "hidden";
  css.left = "-9999px";
  css.top = "0";
  css.margin = "0";
  css.padding = "0";
  css.border = "0";
  css.boxSizing = "content-box";
  css.font = `16px/${LINE}px sans-serif`;
  css.letterSpacing = "normal";
  css.wordSpacing = "normal";
  css.textIndent = "0";
  css.textTransform = "none";
  css.whiteSpace = "pre-wrap";
  css.overflowWrap = "normal";
  css.wordBreak = "normal";
  css.overflow = "hidden";
  css.height = `${LINE}px`;
  css.minHeight = "0";
  css.resize = "none";
  if (element instanceof HTMLTextAreaElement) {
    element.rows = 1;
    element.readOnly = true;
    element.tabIndex = -1;
    element.value = WORDS;
  } else element.textContent = WORDS;
  element.setAttribute("aria-hidden", "true");
  document.body.append(element);
  return {
    fits(width) {
      css.width = `${width}px`;
      return element.scrollHeight < LINE * 1.5;
    },
    remove: () => element.remove(),
  };
}

function measure(): number {
  if (typeof document === "undefined" || !document.body) return 0;
  const area = probe("textarea");
  const plain = probe("div");
  const inset = insetFrom(narrowestFit(area.fits), narrowestFit(plain.fits));
  area.remove();
  plain.remove();
  if (inset !== null) return inset;
  // Pomiar zawiódł: zostaje to, co o tej przeglądarce wiadomo. Tej cechy stylu nie zna nic poza WebKitem na iPhonie.
  return typeof CSS !== "undefined" && CSS.supports?.("-webkit-touch-callout", "none") ? 3 : 0;
}

let known: number | null = null;

/** Odstęp, który przeglądarka trzyma w polu tekstowym po każdej stronie, w pikselach. Mierzony raz na stronę. */
export function hiddenInset(): number {
  if (known === null) known = measure();
  return known;
}

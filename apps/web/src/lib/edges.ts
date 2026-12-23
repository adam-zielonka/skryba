/** Najmniejszy odstęp menu, listy wyboru albo dymka od krawędzi okna. */
const GAP = 8;

type Edges = { top: number; right: number; bottom: number; left: number };

let probe: HTMLElement | null = null;

/** Miejsce zajęte przy krawędziach okna przez wycięcie ekranu i pasek u dołu iPhone'a, w pikselach. */
function safeArea(): Edges {
  if (typeof document === "undefined") return { top: 0, right: 0, bottom: 0, left: 0 };
  // Te wartości zna tylko CSS (`env(safe-area-inset-*)`), więc odczyt idzie przez niewidoczny element,
  // który ma je za odstępy. Element zostaje w dokumencie: wartości zmieniają się przy obrocie telefonu.
  if (!probe?.isConnected) {
    probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
    document.body.append(probe);
  }
  const style = getComputedStyle(probe);
  const px = (value: string) => Number.parseFloat(value) || 0;
  return { top: px(style.paddingTop), right: px(style.paddingRight), bottom: px(style.paddingBottom), left: px(style.paddingLeft) };
}

/**
 * Odstęp od krawędzi okna dla menu, list wyboru i dymków (`collisionPadding` w Radiksie). Bez niego rozwinięte
 * menu może sięgać samej krawędzi, a na iPhonie wchodzić pod pasek u dołu ekranu.
 *
 * Wartości powstają przy odczycie, nie przy tworzeniu obiektu. Radix czyta je, gdy menu się otwiera, a element,
 * który to menu opisuje, mógł się ostatnio rysować przed obrotem telefonu: odstęp policzony wtedy byłby już
 * nieaktualny. Zamknięte menu nie czyta ich wcale.
 */
export const EDGE_PADDING: Readonly<Edges> = Object.freeze({
  get top() {
    return GAP + safeArea().top;
  },
  get right() {
    return GAP + safeArea().right;
  },
  get bottom() {
    return GAP + safeArea().bottom;
  },
  get left() {
    return GAP + safeArea().left;
  },
});

/** Ekran dotykowy: palec zamiast myszy. */
export function coarsePointer(): boolean {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}

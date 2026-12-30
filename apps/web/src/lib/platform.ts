/** Komputery i tablety Apple: skróty aplikacji są tam pod ⌘, a Ctrl z literą to klawisze edycji tekstu. */
export function applePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/** Skrót z klawiszem aplikacji, zapisany tak, jak wygląda na klawiaturze autora: „⌘S” albo „Ctrl+S”. */
export function shortcut(key: string): string {
  return applePlatform() ? `⌘${key}` : `Ctrl+${key}`;
}

/**
 * Urządzenie obsługiwane tylko palcem: żaden wskaźnik nie umie najechać. Telefon z podłączoną myszą albo
 * tablet z gładzikiem już tu nie pasuje, a taki zwykle ma też klawiaturę.
 */
export const TOUCH_ONLY = "(any-hover: none) and (any-pointer: coarse)";

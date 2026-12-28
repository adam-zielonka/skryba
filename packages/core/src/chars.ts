/**
 * Rodzaj znaku bez wyrażenia regularnego. Słowa liczy się przy każdym naciśnięciu klawisza, przy starcie
 * aplikacji dla całej biblioteki i przy każdym zdarzeniu odtwarzanego dziennika; wyrażenie z `\p{L}` kosztuje
 * tam kilkanaście razy więcej niż odczyt z tablicy. O tym, co jest literą, dalej rozstrzyga to samo wyrażenie:
 * tablica zapamiętuje jego odpowiedzi stronami po 256 znaków, przy pierwszym znaku ze strony.
 */

/** Litera albo cyfra dowolnego alfabetu (`\p{L}`, `\p{N}`). */
export const WORD_CHAR = 1;
/** Znak łączący, np. akcent zapisany osobno (`\p{M}`). */
export const MARK_CHAR = 2;

const IS_WORD = /[\p{L}\p{N}]/u;
const IS_MARK = /\p{M}/u;

const classify = (char: string): number => (IS_WORD.test(char) ? WORD_CHAR : IS_MARK.test(char) ? MARK_CHAR : 0);

const pages: (Uint8Array | undefined)[] = [];

function pageOf(index: number): Uint8Array {
  const page = new Uint8Array(256);
  // Połówka pary zastępczej stojąca osobno nie jest literą także dla wyrażenia z flagą `u`.
  for (let low = 0; low < 256; low++) page[low] = classify(String.fromCharCode((index << 8) | low));
  pages[index] = page;
  return page;
}

/** Pierwsza strona osobno: w polskim tekście trafia w nią dziewięć znaków na dziesięć. */
const LATIN = pageOf(0);

/** Znaki spoza podstawowej płaszczyzny są rzadkie (dawne pisma, symbole matematyczne): pamięta je mapa. */
const astral = new Map<number, number>();

/**
 * Rodzaj jednej pozycji tekstu o podanym kodzie (`charCodeAt`): `WORD_CHAR`, `MARK_CHAR` albo zero.
 * Połówka pary zastępczej jest tu zerem; kto czyta tekst, pyta najpierw `isPair`.
 */
export function codeClass(code: number): number {
  return (code < 0x100 ? LATIN[code] : (pages[code >> 8] ?? pageOf(code >> 8))[code & 0xff]) as number;
}

/** Czy na pozycji `at` zaczyna się znak zapisany parą zastępczą; `code` to kod tej pozycji. */
export function isPair(text: string, at: number, code: number): boolean {
  if (code < 0xd800 || code > 0xdbff) return false;
  const next = text.charCodeAt(at + 1);
  return next >= 0xdc00 && next <= 0xdfff;
}

/** Rodzaj znaku zapisanego parą zastępczą, która zaczyna się na pozycji `at`. */
export function pairClass(text: string, at: number): number {
  const point = text.codePointAt(at) as number;
  let kind = astral.get(point);
  if (kind === undefined) {
    kind = classify(String.fromCodePoint(point));
    astral.set(point, kind);
  }
  return kind;
}

/** Rodzaj znaku, który zaczyna się na pozycji `at`; poza tekstem zero. */
export function charClass(text: string, at: number): number {
  if (at >= text.length) return 0;
  const code = text.charCodeAt(at);
  return isPair(text, at, code) ? pairClass(text, at) : codeClass(code);
}

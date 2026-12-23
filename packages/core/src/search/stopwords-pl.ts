import { fold } from "../text.ts";

/**
 * Słowa pomocnicze: przyimki, spójniki, zaimki i formy „być”. Stoją w prawie każdym tekście,
 * więc gdy zapytanie jest zdaniem i nie da się dopasować wszystkich jego słów, nie mówią nic
 * o tym, czego autor szuka. W zwykłym szukaniu (wszystkie słowa naraz) liczą się jak każde inne.
 */
const WORDS = `
a aby ach albo ale ani aż bardzo bez bo bowiem by być był była było byli były będzie będą bym byś co coś czego czemu
czy czyli czym dla do gdy gdyż gdzie go i ich ile im iż ja jak jaka jaki jakie jakiś jako je jego jej jest jestem jeszcze
jeśli jeżeli już ją kiedy kogo komu kto która które którego której który których którym którzy lub ma mam mi mnie mną
może można mój moja moje mu my na nad nam nas nasz nasza nasze nawet nic nich nie niech nim niż no o od on ona one oni
ono oraz po pod ponieważ potem przed przez przy sam są się sobie swoje swój ta tak także tam te tego tej ten teraz też to
tu tutaj twój tych tylko tym tę tą u w we wam was więc wtedy wy z za ze że żeby
`;

const LISTED = WORDS.trim().split(/\s+/);
const EXACT: ReadonlySet<string> = new Set(LISTED);

/** Słowa pomocnicze w postaci do porównań (bez polskich znaków). */
export const STOPWORDS_PL: ReadonlySet<string> = new Set(LISTED.map(fold));

/**
 * Czy słowo jest pomocnicze. Wpisane bez polskich znaków liczy się tak samo („zeby” to „żeby”),
 * ale słowo z własnymi znakami musi zgadzać się co do litery: „zęby” to nie „żeby”.
 */
export function isStopword(word: string): boolean {
  return EXACT.has(word) || (fold(word) === word && STOPWORDS_PL.has(word));
}

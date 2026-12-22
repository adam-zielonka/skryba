/**
 * Polski stemmer: sprowadza odmienione słowo do rdzenia („latarnią”, „latarni” → „latarn”),
 * żeby wyszukiwanie znajdowało wszystkie formy tego samego słowa.
 *
 * To ręczne przeniesienie algorytmu Snowball dla języka polskiego (autor: Dmitry Shachnev,
 * https://snowballstem.org/algorithms/polish/stemmer.html) na TypeScript. Zdejmuje końcówki
 * fleksyjne; przedrostków i przyrostków słowotwórczych nie rusza.
 *
 * Snowball: Copyright (c) 2001, Dr Martin Porter; Copyright (c) 2004,2005, Richard Boulton;
 * Copyright (c) 2013, Yoshiki Shibukawa; Copyright (c) 2006-2025, Olly Betts. All rights reserved.
 * Licencja BSD (3 klauzule), pełny tekst: LICENSES/snowball.txt.
 */

const VOWELS = new Set("aąeęioóuy");

/** Co dzieje się z końcówką. */
const Act = {
  Delete: 0,
  /** Końcówkę zastępuje „s” (noszę → nos). */
  ToS: 1,
  /** „szą”: w regionie R1 znika (lepszą → lep), poza nim zostaje „s” (noszą → nos). */
  Sza: 2,
  /** Końcówkę zastępuje „ł” (byłyśmy → był). */
  ToL: 3,
  /** Końcówka przymiotnika: po niej może zejść jeszcze przyrostek imiesłowu albo stopnia. */
  Adjective: 4,
  /** Końcówka rzeczownika: schodzi tylko w regionie R1. */
  Noun: 5,
} as const;
type Act = (typeof Act)[keyof typeof Act];

const ENDINGS = new Map<string, Act>();
const add = (act: Act, list: string) => {
  for (const ending of list.split(" ")) ENDINGS.set(ending, act);
};

add(
  Act.Delete,
  "asz esz isz amy emy imy acie ecie icie ają eść aść ać ieć ić ąć ając ąc " +
    "ałem iałem iłem ałam iałam iłam am ałeś iałeś iłeś ałaś iałaś iłaś ał iał ił ała iała iła ało iało iło " +
    "aliśmy ieliśmy iliśmy ałyśmy iałyśmy iłyśmy aliście ieliście iliście ałyście iałyście iłyście " +
    "ali ieli ili ały iały iły aj ajcie cie ę " +
    "ająca ąca iejsza sza ającą ącą iejszą ające ące iejsze sze",
);
add(Act.ToS, "szę sząca szącą szące");
add(Act.Sza, "szą");
add(Act.ToL, "łeś łaś liśmy łyśmy liście łyście");
add(Act.Adjective, "y ego iego emu iemu ym im ej iej ych ich ymi imi");
add(Act.Noun, "a o i u ia owi iowi ą ią em iem e iu ie ów om iom ami iami ach iach");

const MAX_ENDING = Math.max(...[...ENDINGS.keys()].map((ending) => ending.length));

/** Przyrostki schodzące po końcówce przymiotnika, od najdłuższego. */
const AFTER_ADJECTIVE: readonly (readonly [string, string])[] = [
  ["iejsz", ""],
  ["ając", ""],
  ["sząc", "s"],
  ["ąc", ""],
  ["sz", ""],
];

const CONDITIONAL = ["byście", "byśmy", "bym", "byś", "by"];

const SOFT: Record<string, string> = { ć: "c", ń: "n", ś: "s", ź: "z" };

/** Rdzeń słowa zapisanego małymi literami, z polskimi znakami. */
export function stemPl(input: string): string {
  let word = input;
  const length = word.length;

  // R1 zaczyna się za pierwszą spółgłoską, która stoi po samogłosce.
  let p1 = length;
  let i = 0;
  while (i < length && !VOWELS.has(word[i] as string)) i++;
  if (i < length) {
    i++;
    while (i < length && VOWELS.has(word[i] as string)) i++;
    if (i < length) p1 = i + 1;
  }

  if (length >= 2) {
    // Tryb przypuszczający (czytałbym, czytaliby): cząstka schodzi tylko w R1.
    for (const particle of CONDITIONAL) {
      if (word.endsWith(particle) && word.length - particle.length >= p1) {
        word = word.slice(0, -particle.length);
        break;
      }
    }
    // Najdłuższa pasująca końcówka; dwie pierwsze litery słowa są nietykalne.
    for (let size = Math.min(MAX_ENDING, word.length - 2); size >= 1; size--) {
      const start = word.length - size;
      const act = ENDINGS.get(word.slice(start));
      if (act === undefined) continue;
      if (act === Act.Noun && start < p1) continue;
      let head = word.slice(0, start);
      /** Miejsce, przed którym może jeszcze stać apostrof (Stephen'a → Stephen). */
      let cursor = start;
      let tail = "";
      if (act === Act.ToS || (act === Act.Sza && start < p1)) tail = "s";
      else if (act === Act.ToL) tail = "ł";
      else if (act === Act.Adjective) {
        for (const [suffix, replacement] of AFTER_ADJECTIVE) {
          if (head.endsWith(suffix) && head.length - suffix.length >= 2) {
            head = head.slice(0, -suffix.length);
            cursor = head.length;
            tail = replacement;
            break;
          }
        }
      }
      if (cursor > 2 && head[cursor - 1] === "'") head = head.slice(0, cursor - 1);
      return head + tail;
    }
  }

  // Bez końcówki: miękka spółgłoska traci kreskę, bo w przypadkach zależnych jej nie ma (miłość → miłośc).
  const last = word[word.length - 1] as string;
  return word.length > 1 && last in SOFT ? word.slice(0, -1) + SOFT[last] : word;
}

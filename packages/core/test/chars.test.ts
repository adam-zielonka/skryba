import assert from "node:assert/strict";
import { test } from "node:test";
import { countWords } from "../src/index.ts";
import { MARK_CHAR, WORD_CHAR, charClass } from "../src/chars.ts";
import { eachWord, normalizeWord } from "../src/search/tokens.ts";

/**
 * Wzorce, którymi słowa liczono i dzielono, zanim tekst zaczął być czytany znak po znaku. Zostają tutaj
 * jako miara: liczba słów leży w śladzie pisania i w migawkach książek, a położenia słów w indeksie
 * wyszukiwania, więc nowy sposób czytania musi dawać dokładnie to, co dawały one.
 */
const COUNTED = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

const countedBefore = (text: string): number => text.match(COUNTED)?.length ?? 0;
const wordsBefore = (text: string): string[] => [...text.matchAll(WORD)].map((match) => `${normalizeWord(match[0])}@${match.index}–${match.index + match[0].length}`);
const wordsNow = (text: string): string[] => {
  const words: string[] = [];
  eachWord(text, (word, start, end) => words.push(`${word}@${start}–${end}`));
  return words;
};

/** Połówki par zastępczych osobno i razem, znaki łączące, łączniki obok siebie, pisma spoza łaciny. */
const PIECES = [
  ..."aąbćeęłńóśzżźAĄŻZ0159 \n\t\r-'’.,;:!?()[]%*_`#—–„”…\u00a0\u00ad\u0301\u0308\u0327ПрижΩω你好中\u0130\u212b\ufb01",
  "𝒜",
  "😀",
  "𐐷",
  "\ud83d",
  "\ude00",
  "\ud835",
  "\udc9c",
  "--",
  "''",
  "-'",
  "’-",
  "e\u0301",
  "\u0301e",
];

test("rodzaj znaku: litera i cyfra każdego pisma, znak łączący osobno, połówka pary niczym", () => {
  for (const letter of ["a", "Ż", "ł", "7", "Я", "中", "𝒜", "²", "ǅ"]) assert.equal(charClass(letter, 0), WORD_CHAR, letter);
  for (const mark of ["\u0301", "\u0308", "\u20e3"]) assert.equal(charClass(mark, 0), MARK_CHAR);
  for (const other of [" ", "-", "’", "…", "_", "😀", "\ud83d", "\ude00", "\u00ad", "\0"]) assert.equal(charClass(other, 0), 0, JSON.stringify(other));
  assert.equal(charClass("ab", 2), 0);
  assert.equal(charClass("", 0), 0);
  // Para na końcu tekstu i połówka, po której nie ma drugiej.
  assert.equal(charClass("x𝒜", 1), WORD_CHAR);
  assert.equal(charClass("x\ud835", 1), 0);
});

test("liczba słów: łącznik i apostrof sklejają tylko między literami, i tylko pojedynczo", () => {
  const cases: [string, number][] = [
    ["", 0],
    ["   \n\t", 0],
    ["— … „”", 0],
    ["Biało-czerwona flaga, 2 maszty — i nic.", 6],
    ["d’Artagnan i o'clock", 3],
    ["a--b", 2],
    ["a-'b", 2],
    ["-a- 'b' ’c’", 3],
    ["a-", 1],
    ["3,14 i 1999", 4],
    // Akcent zapisany osobno dzieli tu słowo, jak dzielił zawsze: liczby słów leżą już w dzienniku.
    ["e\u0301te\u0301", 2],
    ["𝒜𝒷-𝒸 😀 𐐷", 2],
    ["pół\u00adtora", 2],
    ["a\ud83db", 2],
    ["Привет, 你好!", 2],
  ];
  for (const [text, words] of cases) {
    assert.equal(countedBefore(text), words, `wzorzec: ${JSON.stringify(text)}`);
    assert.equal(countWords(text), words, JSON.stringify(text));
  }
});

test("słowa do wyszukiwania: położenia w oryginale, małe litery, znak akcentu złożony z literą", () => {
  assert.deepEqual(wordsNow("Żółw i JEŻ."), ["żółw@0–4", "i@5–6", "jeż@7–10"]);
  assert.deepEqual(wordsNow("biało-czerwony d’Art"), ["biało@0–5", "czerwony@6–14", "d@15–16", "art@17–20"]);
  // Litera z akcentem zapisanym osobno to to samo słowo co litera z akcentem w jednym znaku.
  assert.deepEqual(wordsNow("e\u0301te\u0301"), ["été@0–5"]);
  assert.deepEqual(wordsNow("\u0301te"), ["te@1–3"]);
  assert.deepEqual(wordsNow("𝒜𝒷 x"), ["𝒜𝒷@0–4", "x@5–6"]);
  // Jedyna wielka litera, z której mała ma dwa znaki.
  assert.deepEqual(wordsNow("\u0130stanbul"), wordsBefore("\u0130stanbul"));
  assert.deepEqual(wordsNow("a".repeat(60)), [`${"a".repeat(40)}@0–60`]);
  assert.deepEqual(wordsNow(""), []);
  // Odwiedzający może sam dzielić inny tekst: czytanie nie trzyma stanu poza wywołaniem.
  const nested: string[] = [];
  eachWord("raz dwa", (outer) => eachWord("x y", (inner) => nested.push(outer + inner)));
  assert.deepEqual(nested, ["razx", "razy", "dwax", "dway"]);
});

test("słowa liczone i dzielone znak po znaku dają to samo co dawne wzorce, także na dziwnych ciągach", () => {
  let seed = 20261228;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let round = 0; round < 40_000; round++) {
    let text = "";
    for (let left = Math.floor(random() * 16); left > 0; left--) text += PIECES[Math.floor(random() * PIECES.length)];
    assert.equal(countWords(text), countedBefore(text), `liczba słów: ${JSON.stringify(text)}`);
    assert.deepEqual(wordsNow(text), wordsBefore(text), `słowa: ${JSON.stringify(text)}`);
  }
});

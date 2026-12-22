import { fold } from "../text.ts";
import { IRREGULAR_PL } from "./irregular-pl.ts";
import { stemPl } from "./stem-pl.ts";

/** Słowo: litery i cyfry dowolnego alfabetu; łącznik, apostrof i interpunkcja rozdzielają słowa. */
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const COMBINING = /[\u0300-\u036f]/;

/** Dłuższe ciągi (adresy, skróty kryptograficzne) nie są słowami do szukania; liczy się ich początek. */
const MAX_WORD = 40;

/** Słowo w postaci, w jakiej trafia do słownika indeksu: małe litery, znaki złożone w jeden. */
export function normalizeWord(raw: string): string {
  const lower = raw.toLowerCase();
  const composed = COMBINING.test(lower) ? lower.normalize("NFC") : lower;
  return composed.length > MAX_WORD ? composed.slice(0, MAX_WORD) : composed;
}

/** Woła `visit` dla każdego słowa tekstu z jego położeniem w oryginale. */
export function eachWord(text: string, visit: (word: string, start: number, end: number) => void): void {
  WORD.lastIndex = 0;
  for (let match = WORD.exec(text); match; match = WORD.exec(text)) {
    visit(normalizeWord(match[0]), match.index, match.index + match[0].length);
  }
}

/** Słowa tekstu po kolei, znormalizowane. */
export function wordsOfText(text: string): string[] {
  const words: string[] = [];
  eachWord(text, (word) => words.push(word));
  return words;
}

/** Postać do porównań: bez wielkich liter i polskich znaków („Żółw” → „zolw”). */
export function formOf(word: string): string {
  return fold(word);
}

const PLAIN_VOWELS = new Set("aeiouy");
const isVowel = (letter: string | undefined) => letter !== undefined && PLAIN_VOWELS.has(letter);

/**
 * Rdzeń po ujednoliceniu: bez polskich znaków i bez różnic, które w polszczyźnie niosą tylko
 * odmianę. Każda poprawka działa na wszystkie rdzenie jednakowo, więc formy jednego słowa
 * lądują razem także wtedy, gdy dla danego słowa poprawka „nie była potrzebna”.
 */
function unify(raw: string): string {
  // czas przeszły czasowników na „-ąć”: zaczął, zaczęła, zaczęli → jak zacząć
  let stem = fold(raw.replace(/(?:ął|ęł|ęl)$/, ""));
  // samogłoska, której stemmer nie zdjął z krótkiego słowa: mgła, mgłą, mgle → jak mgły
  if (stem.length >= 4 && isVowel(stem[stem.length - 1]) && !isVowel(stem[stem.length - 2])) stem = stem.slice(0, -1);
  // zmiękczenia przed końcówką: górze → góra, ogrodzie → ogród
  if (stem.length >= 4 && stem.endsWith("rz")) stem = stem.slice(0, -1);
  else if (stem.length >= 4 && stem.endsWith("dz")) stem = stem.slice(0, -1);
  // ruchome „e”: kartek → kartka, chłopiec → chłopca
  if (stem.length >= 5 && !isVowel(stem[stem.length - 3])) {
    if (stem.endsWith("ek")) stem = `${stem.slice(0, -2)}k`;
    else if (stem.endsWith("ec")) stem = `${stem.slice(0, -2)}c`;
  } else if (stem.length >= 6 && stem.endsWith("iec") && !isVowel(stem[stem.length - 4])) {
    stem = `${stem.slice(0, -3)}c`;
  }
  return stem;
}

/** Rdzenie wyliczone regułami: główny i te, które wynikają z cofnięcia wymiany spółgłosek. */
function ruleStems(word: string): string[] {
  const raw = stemPl(word);
  const out: string[] = [];
  const add = (candidate: string) => {
    const stem = unify(candidate);
    if (stem.length > 0 && !out.includes(stem)) out.push(stem);
  };
  // „-cie” stemmer bierze za końcówkę czasownika (robicie); w rzeczowniku to „życie” albo „momencie”.
  if (word.endsWith("cie") && word.length >= 5 && raw === word.slice(0, -3)) {
    add(word.slice(0, -2));
    if (word.endsWith("ście")) add(`${word.slice(0, -4)}st`);
    else add(`${raw}t`);
    add(raw);
    return out;
  }
  // bezokolicznik na „-eć”: myśleć → jak myśli
  add(word.endsWith("eć") && raw.endsWith("ec") ? raw.slice(0, -2) : raw);
  if (raw.length >= 3) {
    // celownik i miejscownik: ręce → ręka, drodze → droga
    if (word.endsWith("ce") && raw.endsWith("c")) add(`${raw.slice(0, -1)}k`);
    if (word.endsWith("dze") && raw.endsWith("dz")) add(`${raw.slice(0, -2)}g`);
  }
  // Stemmer zdejmuje końcówki czasowników także z rzeczowników i przymiotników, które tylko
  // tak wyglądają. Wtedy drugi rdzeń zostawia słowu to, co zabrano.
  if (raw.length < word.length && word.startsWith(raw)) {
    const tail = word.slice(raw.length);
    // czas przeszły: rozdział, biała, skały
    const past = /^i?[aeiy]ł/.exec(tail);
    if (past) add(word.slice(0, raw.length + past[0].length));
    // imiesłów: miesiąc, tysiąc
    if (tail.startsWith("ąc")) add(`${raw}ąc`);
    // bezokolicznik: powieść, treść
    if (tail === "eść") add(`${raw}eśc`);
    // stopień wyższy: pisze
    if (tail === "sze") add(`${raw}s`);
  }
  return out;
}

let irregular: { exact: Map<string, string>; plain: Map<string, string> } | null = null;

function irregularStem(word: string): string | undefined {
  if (!irregular) {
    irregular = { exact: new Map(), plain: new Map() };
    for (const line of IRREGULAR_PL.trim().split("\n")) {
      const [lemma = "", forms = ""] = line.split(":");
      const stem = ruleStems(lemma.trim())[0] as string;
      for (const form of forms.trim().split(/\s+/)) {
        irregular.exact.set(form, stem);
        irregular.plain.set(fold(form), stem);
      }
    }
  }
  // Bez polskich znaków pisze się też z rozpędu: „snie” to „śnie”. Słowo z własnymi znakami
  // („wierzę”) nie jest formą z listy („wierze”).
  return irregular.exact.get(word) ?? (fold(word) === word ? irregular.plain.get(word) : undefined);
}

const stemCache = new Map<string, readonly string[]>();
const STEM_CACHE_MAX = 50_000;

/**
 * Rdzenie słowa, wspólne dla form jego odmiany i zapisane bez polskich znaków („latarnią” →
 * „latarn”). Pierwszy jest główny. Dalsze pojawiają się tam, gdzie forma nie mówi, od czego
 * pochodzi: „ręce” to „ręka”, ale „ulice” to „ulica”, więc „ręce” dostaje oba rdzenie, a szukanie
 * przez rdzeń dodatkowy liczy się słabiej.
 *
 * Kolejno: krótka lista odmiany nieregularnej (sen – snu), stemmer Snowball, a po nim poprawki
 * dla wyszukiwania (`unify`).
 */
export function stemsOf(word: string): readonly string[] {
  const known = stemCache.get(word);
  if (known) return known;
  const special = irregularStem(word);
  const stems = special ? [special] : ruleStems(word);
  if (stemCache.size >= STEM_CACHE_MAX) stemCache.clear();
  stemCache.set(word, stems);
  return stems;
}

/** Główny rdzeń słowa. */
export function stemOf(word: string): string {
  return stemsOf(word)[0] ?? "";
}

export function hasDiacritics(word: string): boolean {
  return fold(word) !== word;
}

const rowA = new Int16Array(MAX_WORD + 2);
const rowB = new Int16Array(MAX_WORD + 2);
const rowC = new Int16Array(MAX_WORD + 2);

/**
 * Odległość edycyjna z zamianą sąsiednich liter (literówki „latarnai”, „latrnia”), liczona
 * tylko do `max`: wynik większy od `max` oznacza „za daleko”.
 */
export function editDistance(a: string, b: string, max: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la > MAX_WORD || lb > MAX_WORD) return a === b ? 0 : max + 1;
  let before = rowA;
  let previous = rowB;
  let current = rowC;
  for (let j = 0; j <= lb; j++) previous[j] = j;
  for (let i = 1; i <= la; i++) {
    current[0] = i;
    let best = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let value = (previous[j - 1] as number) + (ca === cb ? 0 : 1);
      const deletion = (previous[j] as number) + 1;
      if (deletion < value) value = deletion;
      const insertion = (current[j - 1] as number) + 1;
      if (insertion < value) value = insertion;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const swap = (before[j - 2] as number) + 1;
        if (swap < value) value = swap;
      }
      current[j] = value;
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    const spare = before;
    before = previous;
    previous = current;
    current = spare;
  }
  return previous[lb] as number;
}

/** Ile literówek wybaczamy słowu tej długości: krótkie słowa muszą się zgadzać co do litery. */
export function typoBudget(length: number): number {
  return length < 5 ? 0 : length < 9 ? 1 : 2;
}

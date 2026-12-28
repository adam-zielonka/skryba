import { WORD_CHAR, codeClass, isPair, pairClass } from "../chars.ts";
import { fold } from "../text.ts";
import { IRREGULAR_PL } from "./irregular-pl.ts";
import { stemPl } from "./stem-pl.ts";

/**
 * Słowo: litery i cyfry dowolnego alfabetu; łącznik, apostrof i interpunkcja rozdzielają słowa.
 * Zaczyna się literą albo cyfrą: sam znak akcentu słowem nie jest, bo po zdjęciu znaków
 * nie zostałoby z niego nic, a puste słowa pasowałyby do siebie nawzajem. Wyrażeniem to
 * `[\p{L}\p{N}][\p{L}\p{N}\p{M}]*` z flagą `u`; `eachWord` czyta tekst znak po znaku (`chars.ts`),
 * bo indeks wyszukiwania przechodzi tak przez całą bibliotekę, a karty postaci przez całą książkę.
 */
const COMBINING = /[\u0300-\u036f]/;
/**
 * Czy słowo z takim znakiem ma po zamianie na małe litery znak z `COMBINING`: sam taki znak albo „İ”,
 * jedyna litera, z której mała wychodzi jako dwa znaki (i z osobną kropką). `eachWord` sprawdza to przy
 * okazji czytania słowa, zamiast pytać wyrażenie o każde słowo biblioteki.
 */
const bringsCombining = (code: number): boolean => (code >= 0x300 && code <= 0x36f) || code === 0x130;

/** Dłuższe ciągi (adresy, skróty kryptograficzne) nie są słowami do szukania; liczy się ich początek. */
const MAX_WORD = 40;

/** Słowo w postaci, w jakiej trafia do słownika indeksu: małe litery, znaki złożone w jeden. */
export function normalizeWord(raw: string): string {
  const lower = raw.toLowerCase();
  return normalized(lower, COMBINING.test(lower));
}

function normalized(lower: string, combining: boolean): string {
  const composed = combining ? lower.normalize("NFC") : lower;
  return composed.length > MAX_WORD ? composed.slice(0, MAX_WORD) : composed;
}

/** Woła `visit` dla każdego słowa tekstu z jego położeniem w oryginale; słowo dostaje w postaci z `normalizeWord`. */
export function eachWord(text: string, visit: (word: string, start: number, end: number) => void): void {
  const length = text.length;
  let start = -1;
  let combining = false;
  for (let at = 0; at <= length; at++) {
    const code = at < length ? text.charCodeAt(at) : 0;
    const pair = isPair(text, at, code);
    const kind = pair ? pairClass(text, at) : codeClass(code);
    if (start < 0) {
      if (kind === WORD_CHAR) {
        start = at;
        combining = bringsCombining(code);
      }
    } else if (kind === 0) {
      visit(normalized(text.slice(start, at).toLowerCase(), combining), start, at);
      start = -1;
    } else if (bringsCombining(code)) {
      combining = true;
    }
    if (pair) at++;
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

const VOWELS = new Set("aąeęioóuy");
const isVowel = (letter: string | undefined) => letter !== undefined && VOWELS.has(letter);
/** Słowo zaczyna się samogłoską i spółgłoską („ufać”, „osa”): tam dwie litery są zwykłym rdzeniem. */
const opensWithSyllable = (word: string) => isVowel(word[0]) && !isVowel(word[1]);

/**
 * Rdzeń po ujednoliceniu: bez polskich znaków i bez różnic, które w polszczyźnie niosą tylko
 * odmianę. Każda poprawka działa na wszystkie rdzenie jednakowo, więc formy jednego słowa
 * lądują razem także wtedy, gdy dla danego słowa poprawka „nie była potrzebna”.
 */
function unify(raw: string): string {
  // czas przeszły czasowników na „-ąć”: zaczął, zaczęła, zaczęli → jak zacząć. Z krótkiego słowa
  // zostaje temat („ciął”, „cięła” → jak „ciąć”), a z najkrótszego całość w jednym zapisie
  // („jął”, „jęła”): jedna czy dwie litery to nie rdzeń, tylko początek wielu innych słów.
  // Sama końcówka („ął”) zostaje, jaka jest: z niczego przed nią nie byłoby rdzenia wcale.
  const nasal = /(?:ął|ęł|ęl)$/.exec(raw);
  let stem = raw;
  if (nasal) {
    const rest = raw.slice(0, nasal.index);
    if (rest.length >= 3 || (rest.length === 2 && opensWithSyllable(rest))) stem = rest;
    else if (rest.length === 2) stem = `${rest}ą`;
    else if (rest.length === 1) stem = `${rest}ął`;
  }
  stem = fold(stem);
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

/** Końcówka przymiotnika, także po przyrostku stopnia wyższego: złego, swej, mniejszy. */
const ADJECTIVE_TAIL = /^(?:iejsz[aąe]|(?:iejsz)?(?:y|ego|iego|emu|iemu|ym|im|ej|iej|ych|ich|ymi|imi))$/;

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
    // Dwie litery to początek słowa, nie rdzeń: „by” z „bycie”, „my” z „mycie”.
    if (raw.length >= 3) add(raw);
    return out;
  }
  const tail = raw.length < word.length && word.startsWith(raw) ? word.slice(raw.length) : "";
  // Końcówki czasownika stemmer zdejmuje bez względu na to, ile zostaje, więc ze słowa na spółgłoskę
  // potrafi zostawić dwie litery: „ci” z „ciało”, „mi” z „miał”, „si” z „siać” — tyle samo, co
  // z „ci”, „mi” i „się”. To początek słowa, nie rdzeń. Krótki rdzeń zostaje tylko zaimkom
  // i przymiotnikom, którym zeszła końcówka przymiotnika (złego, swej, czym → jak zły, swój, czy).
  const short = raw.length < 3 && word.length > 3 && tail !== "" && !opensWithSyllable(word) && !ADJECTIVE_TAIL.test(tail);
  // Stemmer zdejmuje końcówki czasowników także z rzeczowników i przymiotników, które tylko
  // tak wyglądają. Wtedy drugi rdzeń zostawia słowu to, co zabrano.
  const restored: string[] = [];
  // czas przeszły: rozdział, biała, skały, chwili
  const past = /^i?[aeiy]ł|^i?[aei]l(?=i)/.exec(tail);
  if (past) restored.push(word.slice(0, raw.length + past[0].length));
  // imiesłów: miesiąc, tysiąc
  if (tail.startsWith("ąc")) restored.push(`${raw}ąc`);
  // bezokolicznik: powieść, treść
  if (tail === "eść") restored.push(`${raw}eśc`);
  // stopień wyższy: wiersza, kosze, myszy, a w czasowniku „sz” wymienione z „s”: pisze
  if (short ? tail.startsWith("sz") : /^sz[aey]$/.test(tail)) restored.push(`${raw}sz`);
  if (short ? tail.startsWith("sz") : tail === "sze") restored.push(`${raw}s`);

  if (short) {
    // Słowo dostaje to, co mu zabrano („ciał”, „cisz”), a gdy nie ma czego oddać, rdzeń z samogłoską
    // tematu: „gra” dla „grać” i „grasz”, „śni” dla „śnić”. Tam, gdzie pasuje jedno i drugie
    // („grał” to forma „grać”, ale „ciał” to nie czasownik), temat jest rdzeniem dodatkowym.
    for (const stem of restored) add(stem);
    if (/^[aąi]/.test(tail)) add(word.slice(0, 3));
    else if (restored.length === 0) add(word);
  } else {
    // bezokolicznik na „-eć”: myśleć → jak myśli
    add(word.endsWith("eć") && raw.endsWith("ec") && raw.length >= 5 ? raw.slice(0, -2) : raw);
    if (raw.length >= 3) {
      // celownik i miejscownik: ręce → ręka, drodze → droga
      if (word.endsWith("ce") && raw.endsWith("c")) add(`${raw.slice(0, -1)}k`);
      if (word.endsWith("dze") && raw.endsWith("dz")) add(`${raw.slice(0, -2)}g`);
    }
    for (const stem of restored) add(stem);
  }
  // miejscownik: temacie, kobiecie, świcie → temat, kobieta, świt
  const locative = /^([aei])cie$/.exec(tail);
  if (locative) add(`${raw}${locative[1]}t`);
  return out;
}

let irregular: { exact: Map<string, string>; plain: Map<string, string>; markedOnly: Set<string> } | null = null;

function irregularForms(): NonNullable<typeof irregular> {
  if (!irregular) {
    irregular = { exact: new Map(), plain: new Map(), markedOnly: new Set() };
    for (const line of IRREGULAR_PL.trim().split("\n")) {
      const [lemma = "", forms = ""] = line.split(":");
      const stem = ruleStems(lemma.trim())[0] as string;
      // Po kresce stoją formy, których zapis bez polskich znaków jest innym słowem (rąk – rak).
      const [plainToo = "", markedOnly = ""] = forms.split("|");
      for (const form of plainToo.trim().split(/\s+/).filter(Boolean)) {
        irregular.exact.set(form, stem);
        irregular.plain.set(fold(form), stem);
      }
      for (const form of markedOnly.trim().split(/\s+/).filter(Boolean)) {
        irregular.exact.set(form, stem);
        irregular.markedOnly.add(form);
      }
    }
  }
  return irregular;
}

function irregularStem(word: string): string | undefined {
  const known = irregularForms();
  // Bez polskich znaków pisze się też z rozpędu: „snie” to „śnie”. Słowo z własnymi znakami
  // („wierzę”) nie jest formą z listy („wierze”).
  return known.exact.get(word) ?? (fold(word) === word ? known.plain.get(word) : undefined);
}

/** Forma z listy odmiany nieregularnej, która liczy się tylko z własnymi znakami: „rąk”, bo „rak” to inne słowo. */
export function needsOwnMarks(word: string): boolean {
  return irregularForms().markedOnly.has(word);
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

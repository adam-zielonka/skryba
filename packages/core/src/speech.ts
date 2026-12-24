import { type Block, type Inline, itemMark } from "./manuscript.ts";

/**
 * Czytanie na głos: co z tekstu złożonego do czytania trafia do syntezy mowy urządzenia i w jakich
 * kawałkach. Wejściem są bloki z `parseBlocks`, więc znaczniki Markdownu (krzyżyki nagłówków, gwiazdki
 * wyróżnień, znaki list i cytatów) są już zdjęte przez ten sam kod, który składa pliki. Tu odpada reszta,
 * której parser nie rozumie, a głos przeczytałby ją dosłownie: grawisy kodu, kreski tabel, znaczniki
 * HTML i adresy stron.
 *
 * Kawałek to kilka zdań jednego akapitu. Krótki, bo część przeglądarek urywa długą wypowiedź w połowie,
 * a wstrzymanie i zmiana tempa wracają najwyżej do początku kawałka. Wyrażenia są liniowe, jak przy
 * czytaniu plików: tekst bywa dowolnie długi.
 */

export interface SpeechPiece {
  /** Numer bloku (akapitu, nagłówka, listy), z którego pochodzi kawałek: ten blok aplikacja wyróżnia. */
  block: number;
  text: string;
}

/** Najwięcej znaków w jednym kawałku: przy zwykłym tempie kilkanaście sekund mowy. */
export const SPEECH_PIECE = 180;

/** Wiersz otwierający albo zamykający blok kodu. */
const FENCE = /^\s*(?:```|~~~)/;
/** Wiersz tabeli z samych kresek: oddziela nagłówek od reszty. */
const TABLE_RULE = /^[\s|:-]+$/;
const HTML_TAG = /<\/?[a-zA-Z][^<>]*>/g;
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>]+/g;
/** Coś do powiedzenia: litera albo cyfra. */
const SOUND = /[\p{L}\p{N}]/u;
/** Znaki, których nie widać i nie słychać: miękki łącznik, znaki zerowej szerokości. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);

/** Bez odstępów i przecinków na końcach. Pętla zamiast wyrażenia: długi ciąg przecinków w środku nie kosztuje. */
function trimmed(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && (isSpace(text[from]) || text[from] === ",")) from++;
  while (to > from && (isSpace(text[to - 1]) || text[to - 1] === ",")) to--;
  return text.slice(from, to);
}

/** Znaki, które stoją za adresem, ale do niego nie należą: kropka kończąca zdanie, nawias, cudzysłów. */
const AFTER_ADDRESS = ".,;:!?…)]\"”’»";

/** Słowo zamiast adresu; to, co kończy po nim zdanie, zostaje, żeby głos zrobił tam pauzę. */
function spokenAddress(address: string): string {
  // Nawias należy do adresu, dopóki ma w nim parę („…/Zima_(film)”); liczony raz, żeby długi adres nie kosztował.
  let spare = 0;
  for (const char of address) spare += char === ")" ? 1 : char === "(" ? -1 : 0;
  let end = address.length;
  while (end > 0) {
    const char = address[end - 1] as string;
    if (!AFTER_ADDRESS.includes(char)) break;
    if (char === ")") {
      if (spare <= 0) break;
      spare--;
    }
    end--;
  }
  return `odnośnik${address.slice(end)}`;
}

/** Jeden wiersz tekstu tak, jak ma zabrzmieć; pusty, gdy wiersz jest samym znacznikiem. */
function spokenLine(source: string): string {
  if (FENCE.test(source)) return "";
  if (source.includes("|") && source.includes("-") && TABLE_RULE.test(source)) return "";
  // Wiersz bez żadnej litery ani cyfry (sam krzyżyk, łącznik, wielokropek) nie ma czego powiedzieć.
  if (!SOUND.test(source)) return "";
  return trimmed(
    source
      .replace(INVISIBLE, "")
      .replace(HTML_TAG, " ")
      // Adres czytany znak po znaku trwa długo i nic nie mówi.
      .replace(ADDRESS, spokenAddress)
      // Grawisy kodu i znaczniki wyróżnienia, które zostały bez pary: dwie gwiazdki nie są słowem.
      .replace(/`+|\*{2,}|_{2,}/g, "")
      .replace(/[ \t\u00A0\u2009\u202F]+/g, " ")
      // Kreska między komórkami tabeli i kropka środkowa (godzina · miejsce) to pauza, nie słowo.
      .replace(/ ?[|·]+ ?/g, ", ")
      // Po zdjętym znaczniku zostaje odstęp przed kropką albo przecinkiem.
      .replace(/ ([.,;:!?…])/g, "$1"),
  );
}

/** Słowa bez numerów przypisów: „jeden” w środku zdania nie jest słowem autora. */
const plainOf = (inlines: Inline[]): string => inlines.map((inline) => (inline.note === undefined ? inline.text : "")).join("");

/** Skróty, po których kropka prawie nigdy nie kończy zdania. */
const ABBREVIATIONS = new Set(
  "np m.in tzw tzn tj ok ul al pl godz tel nr prof dr mgr inż doc ks św bł płk gen kpt mjr im wg zob por ww tys mln mld art ust pkt poz str".split(" "),
);
/** Najdłuższe słowo, które sprawdzamy jako skrót. */
const ABBREVIATION_MAX = 6;
/** Koniec zdania: kropki, wykrzykniki, pytajniki i wielokropek, a po nich to, co zamyka cytat albo nawias. */
const SENTENCE_END = /[.!?…]+[”"»’')\]]*/gu;
const LETTER = /\p{L}/u;
/** Od tego zaczyna się następne zdanie: wielka litera, cyfra, cudzysłów, nawias albo myślnik dialogu. */
const SENTENCE_START = /[\p{Lu}\p{N}„"«“(\[—–-]/u;

/** Słowo stojące tuż przed miejscem `end`, o ile jest krótkie; inaczej pusty napis. */
function shortWordBefore(text: string, end: number): string {
  let start = end;
  while (start > 0 && end - start <= ABBREVIATION_MAX && !isSpace(text[start - 1])) start--;
  if (end - start > ABBREVIATION_MAX) return "";
  return text.slice(start, end).replace(/^[„"«“(\[]+/u, "");
}

/** Zdania jednego akapitu. Błąd w jedną stronę to dłuższy kawałek, w drugą: krótka pauza w środku zdania. */
function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  let from = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (end < text.length && !isSpace(text[end])) continue; // 3.14, „m.in.”
    let next = end;
    while (next < text.length && isSpace(text[next])) next++;
    if (next < text.length && !SENTENCE_START.test(text[next] as string)) continue;
    if (match[0] === ".") {
      const word = shortWordBefore(text, match.index);
      // Inicjał („J. Nowak”) i skrót („np. jutro”) nie kończą zdania.
      if (word.length === 1 && LETTER.test(word)) continue;
      if (ABBREVIATIONS.has(word.toLowerCase())) continue;
    }
    sentences.push(text.slice(from, end).trim());
    from = next;
  }
  const rest = text.slice(from).trim();
  if (rest) sentences.push(rest);
  return sentences.filter(Boolean);
}

/** Zdanie dłuższe niż kawałek: cięte po przecinku albo myślniku, a gdy ich brak, między słowami. */
function splitLong(sentence: string, max: number): string[] {
  const parts: string[] = [];
  const half = Math.floor(max / 2);
  let from = 0;
  while (sentence.length - from > max) {
    const limit = from + max;
    let cut = -1;
    for (let at = limit; at >= from + half; at--) {
      if (isSpace(sentence[at]) && /[,;:—–]/.test(sentence[at - 1] as string)) {
        cut = at;
        break;
      }
    }
    for (let at = limit; cut < 0 && at >= from + half; at--) {
      if (isSpace(sentence[at])) cut = at;
    }
    // Ciąg bez odstępów (zlepek liter): cięcie w dowolnym miejscu, byle nie w środku pary zastępczej.
    if (cut < 0) cut = /[\uD800-\uDBFF]/.test(sentence[limit - 1] as string) ? limit - 1 : limit;
    const part = sentence.slice(from, cut).trim();
    if (part) parts.push(part);
    from = cut;
    while (from < sentence.length && isSpace(sentence[from])) from++;
  }
  const rest = sentence.slice(from).trim();
  if (rest) parts.push(rest);
  return parts;
}

/** Kawałki z jednego akapitu: całe zdania zbierane do granicy długości. */
function chunksOf(text: string, max: number): string[] {
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current) chunks.push(current);
    current = "";
  };
  for (const sentence of sentencesOf(text)) {
    if (sentence.length > max) {
      push();
      const parts = splitLong(sentence, max);
      current = parts.pop() ?? "";
      chunks.push(...parts);
      continue;
    }
    if (current && current.length + 1 + sentence.length > max) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

/** Wiersze akapitu albo cytatu jako jeden napis; przełamanie wiersza zostaje, bo głos robi przy nim pauzę. */
function linesText(lines: Inline[][]): string {
  return lines
    .map((line) => spokenLine(plainOf(line)))
    .filter(Boolean)
    .join("\n");
}

/** Napis spoza treści (tytuł, wiersz z godziną i miejscem) jako kawałki bloku o podanym numerze. */
export function speechLine(text: string, block: number, max = SPEECH_PIECE): SpeechPiece[] {
  return chunksOf(spokenLine(text), max).map((piece) => ({ block, text: piece }));
}

/**
 * Kawałki do wymówienia, po kolei. Przerwa między scenami niczego nie mówi; pozycja listy jest osobnym
 * kawałkiem, a numerowana zaczyna się od swojej liczby, tak jak stoi w tekście i w złożonym pliku.
 */
export function speechPieces(blocks: Block[], max = SPEECH_PIECE): SpeechPiece[] {
  const pieces: SpeechPiece[] = [];
  const add = (block: number, text: string) => {
    for (const piece of chunksOf(text, max)) pieces.push({ block, text: piece });
  };
  blocks.forEach((block, index) => {
    switch (block.type) {
      case "heading":
        add(index, spokenLine(plainOf(block.inlines)));
        break;
      case "paragraph":
      case "quote":
        add(index, linesText(block.lines));
        break;
      case "list":
        block.items.forEach((item, at) => {
          const text = spokenLine(plainOf(item));
          if (!text) return;
          const number = block.ordered ? Number.parseInt(itemMark(block, at), 10) : Number.NaN;
          add(index, Number.isFinite(number) ? `${number}. ${text}` : text);
        });
        break;
      default:
        // Przerwa między scenami, obraz, przypisy na końcu i każdy blok, którego ten kod jeszcze nie zna: cisza.
        break;
    }
  });
  return pieces;
}

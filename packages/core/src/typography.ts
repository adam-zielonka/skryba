/**
 * Polska typografia w dwóch miejscach: `typeset` poprawia gotowy tekst przy składaniu do pliku,
 * a `smartInput` robi to samo w trakcie pisania, znak po znaku. Obie strony znają te same znaki:
 * cudzysłów „ ”, półpauzę (–), pauzę (—), wielokropek (…) i twardą spację po wyrazie z jednej litery.
 */
import type { Block, Inline } from "./manuscript.ts";
import { insideNote, scanLine } from "./markup.ts";

const NBSP = "\u00A0";
/** Wyrazy, które nie powinny zostać na końcu wiersza: po nich idzie twarda spacja. */
const ORPHANS = "aiouwzAIOUWZ";
const WORD_CHAR = /[\p{L}\p{N}]/u;
/** Po tych znakach cudzysłów otwiera cytat; po każdym innym go zamyka. */
const OPENERS = "([{—–/„«";
/**
 * Po tych znakach cudzysłów też otwiera cytat, ale tylko gdy zaraz za nim stoi litera albo cyfra:
 * „pół-„żartem””, „…„Tak””, „rzekł:„dość””. Bez niej zamyka: „Tak...”, „Uwaga:”.
 */
const SOFT_OPENERS = "-.…:;,>";

const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);

function opensQuote(previous: string | undefined, next: string | undefined): boolean {
  if (next === undefined || isSpace(next)) return false;
  if (previous === undefined || isSpace(previous) || OPENERS.includes(previous)) return true;
  return SOFT_OPENERS.includes(previous) && WORD_CHAR.test(next);
}

/**
 * Miejsca wiersza, których reguły nie ruszają, bo ich znaki coś znaczą dosłownie: kod w odwrotnych
 * apostrofach, adres strony, znacznik HTML, strzałka z łączników i wiersz oddzielający nagłówek tabeli.
 * Uwaga na marginesie (`%% … %%`) też zostaje, jaka jest: to notatka autora dla siebie, nie skład.
 */
const LITERAL = /`[^`\n]+`|\b(?:https?:\/\/|www\.)[^\s<>"„”]+|<!--[^\n]*?-->|<\/?[a-zA-Z][^<>\n]*>|<-{1,2}(?!-)|(?<!-)-{1,2}>/g;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

/** Dla każdego znaku wiersza: czy zostaje taki, jaki jest. */
function literal(text: string): boolean[] {
  const kept = Array.from({ length: text.length }, () => false);
  if (!/[`<>/|%-]/.test(text)) return kept;
  if (TABLE_RULE.test(text)) return kept.fill(true);
  for (const match of text.matchAll(LITERAL)) kept.fill(true, match.index, match.index + match[0].length);
  for (const span of scanLine(text)) if (span.kind === "note") kept.fill(true, span.from, span.to);
  return kept;
}

/**
 * Jeden krok po tekście: co wypisać zamiast znaków od `at` i ile ich zużyć. Wszystko, czego reguły
 * nie znają, przechodzi bez zmian.
 */
function step(text: string, at: number): [out: string, used: number] {
  const char = text[at] as string;
  const previous = text[at - 1];
  if (char === '"') return [opensQuote(previous, text[at + 1]) ? "„" : "”", 1];
  if (char === "." && previous !== ".") {
    let dots = 1;
    while (text[at + dots] === ".") dots++;
    return dots === 3 ? ["…", 3] : [".".repeat(dots), dots];
  }
  if (char === "-" && previous !== "-") {
    let dashes = 1;
    while (text[at + dashes] === "-") dashes++;
    if (dashes === 3) return ["—", 3];
    if (dashes === 2) return ["–", 2];
    // Łącznik ze spacjami po obu stronach to myślnik; ten w „biało-czerwony” zostaje łącznikiem.
    if (dashes === 1 && isSpace(previous) && isSpace(text[at + 1])) return ["–", 1];
    return ["-".repeat(dashes), dashes];
  }
  if (char === " " && previous !== undefined && ORPHANS.includes(previous)) {
    const before = text[at - 2];
    const next = text[at + 1];
    // Litera po łączniku albo apostrofie to końcówka wyrazu („ZUS-u”, „Joyce’a”), nie osobny wyraz.
    if ((before === undefined || isSpace(before) || OPENERS.includes(before) || before === '"') && next !== undefined && !isSpace(next)) return [NBSP, 1];
  }
  return [char, 1];
}

/** Tekst jednego wiersza (tytułu, nagłówka) po polsku: bez znaczników, sam napis. */
export function typeset(text: string): string {
  const kept = literal(text);
  let out = "";
  for (let at = 0; at < text.length; ) {
    const [piece, used] = kept[at] ? [text[at] as string, 1] : step(text, at);
    out += piece;
    at += used;
  }
  return out;
}

/**
 * Wiersz złożony z kawałków o różnym kroju. Reguły patrzą na cały wiersz, więc cudzysłów zaraz po
 * kursywie wie, że zamyka cytat, a spacja po „w” zostaje twarda także wtedy, gdy następne słowo jest
 * pogrubione. Znak wynikowy trafia do kawałka, w którym zaczynał się zamieniany fragment.
 */
export function typesetInlines(inlines: Inline[]): Inline[] {
  // Numer przypisu nie jest częścią zdania: reguły patrzą na wiersz tak, jakby go nie było.
  const read = (inline: Inline) => (inline.note === undefined ? inline.text : "");
  const text = inlines.map(read).join("");
  const owner: number[] = [];
  inlines.forEach((inline, index) => {
    for (let k = 0; k < read(inline).length; k++) owner.push(index);
  });
  const out = inlines.map((inline) => (inline.note === undefined ? "" : inline.text));
  const kept = literal(text);
  for (let at = 0; at < text.length; ) {
    const [piece, used] = kept[at] ? [text[at] as string, 1] : step(text, at);
    const index = owner[at] as number;
    out[index] += piece;
    at += used;
  }
  return inlines.map((inline, index) => ({ ...inline, text: out[index] as string })).filter((inline) => inline.text !== "");
}

/** Treść rozdziału po polsku; przerwy między scenami zostają, jak były. */
export function typesetBlocks(blocks: Block[]): Block[] {
  return blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return { ...block, inlines: typesetInlines(block.inlines) };
      case "paragraph":
      case "quote":
        return { ...block, lines: block.lines.map(typesetInlines) };
      case "list":
        return { ...block, items: block.items.map(typesetInlines) };
      case "footnotes":
        return { ...block, items: block.items.map((item) => ({ ...item, lines: item.lines.map(typesetInlines) })) };
      case "image":
        // Opis obrazu bywa jedynym, co po obrazie zostaje w pliku, więc składa się jak zdanie.
        return block.alt ? { ...block, alt: typeset(block.alt) } : block;
      default:
        return block;
    }
  });
}

/** Zamiana przy pisaniu: ile znaków przed kursorem zniknie i co stanie w miejscu ich oraz wpisanego znaku. */
export interface SmartEdit {
  remove: number;
  insert: string;
}

/** Wiersz, w którym jak dotąd nie ma nic poza łącznikami: lista albo przerwa między scenami w trakcie wpisywania. */
const ONLY_DASHES = /^\s*-+$/;
/** To samo z odstępami między łącznikami: przerwa między scenami pisana jako „- - -”. */
const SPACED_DASHES = /^\s*-(?:\s+-)+$/;

/**
 * Co wstawić zamiast znaku, który autor właśnie wpisał; `null`, gdy znak zostaje taki, jaki jest.
 * `before` to treść wiersza przed kursorem.
 *
 * Reguły ustępują Markdownowi: łączniki na samym początku wiersza zostają, dopóki nie stanie po nich
 * spacja (`---` to przerwa między scenami, `- ` to lista), a we fragmencie w odwrotnych apostrofach
 * i w uwadze na marginesie (`%% …`) nic się nie zmienia.
 */
export function smartInput(before: string, typed: string): SmartEdit | null {
  if ((before.match(/`/g)?.length ?? 0) % 2 === 1 || insideNote(before)) return null;
  switch (typed) {
    case '"': {
      // Znaczniki wyróżnienia nie są treścią: w „*"Tytuł"*” cudzysłów po gwiazdce nadal otwiera cytat.
      const previous = before.replace(/[*_]+$/, "").at(-1);
      // Po znaku równości to zapis techniczny (`a="b"`), nie cytat.
      if (previous === "=") return null;
      // Drugi cudzysłów zaraz po otwierającym zamyka pustą parę; po łączniku i po znaku cytatu Markdownu cytat się zaczyna.
      const opens = previous === undefined || isSpace(previous) || (previous !== "„" && OPENERS.includes(previous)) || previous === "-" || previous === ">";
      return { remove: 0, insert: opens ? "„" : "”" };
    }
    case ".":
      return /(^|[^.])\.\.$/.test(before) ? { remove: 2, insert: "…" } : null;
    case "-":
      // Komentarz HTML zaczyna się od `<!--`: te łączniki zostają.
      if (ONLY_DASHES.test(before) || before.endsWith("<!-") || before.endsWith("<!")) return null;
      if (before.endsWith("–")) return { remove: 1, insert: "—" };
      return /(^|[^-])-$/.test(before) ? { remove: 1, insert: "–" } : null;
    case " ": {
      // Kwestia dialogowa: dwa albo trzy łączniki na początku wiersza i spacja.
      const opening = /^\s*(-{2,3})$/.exec(before);
      if (opening) return { remove: (opening[1] as string).length, insert: (opening[1] as string).length === 2 ? "– " : "— " };
      return /\s-$/.test(before) && !ONLY_DASHES.test(before) && !SPACED_DASHES.test(before) ? { remove: 1, insert: "– " } : null;
    }
    default:
      return null;
  }
}

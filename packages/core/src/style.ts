/**
 * Styl tekstu policzony na miejscu, bez Claude i bez sieci: długość zdań, powtórzenia w sąsiedztwie
 * i najczęstsze słowa. Odmiany jednego słowa („dom”, „domu”, „domem”) łączy stemmer wyszukiwarki,
 * więc wynik jest przybliżony tak samo jak tam: wskazuje miejsca do obejrzenia, a nie błędy.
 *
 * Tekst autora bywa dowolnie długi, a panel liczy go przy każdej przerwie w pisaniu, więc wszystkie
 * wyrażenia są tu liniowe (test z długimi ciągami odstępów i kropek w `style.test.ts`).
 */
import { blankMarkup } from "./markup.ts";
import { isStopword } from "./search/stopwords-pl.ts";
import { eachWord, stemOf } from "./search/tokens.ts";
import { fold } from "./text.ts";

/** Położenie w tekście: od znaku `from` do znaku przed `to`. */
export type StyleRange = readonly [from: number, to: number];

export interface StyleSentence {
  from: number;
  to: number;
  words: number;
}

/** To samo słowo, w dowolnej odmianie, co najmniej dwa razy blisko siebie. */
export interface StyleEcho {
  /** Rdzeń wspólny wystąpieniom: po nim panel poznaje to samo powtórzenie po zmianie tekstu. */
  stem: string;
  /** Postać, w której słowo pada tu najczęściej. */
  word: string;
  /** Wszystkie postaci, w kolejności pojawiania się. */
  forms: string[];
  ranges: StyleRange[];
}

export interface StyleWord {
  stem: string;
  word: string;
  forms: string[];
  count: number;
  ranges: StyleRange[];
}

export interface StyleReport {
  /** Słowa prozy wzięte pod uwagę: bez nagłówków, kodu, adresów i tabel. */
  words: number;
  sentences: number;
  /** Średnia długość zdania w słowach, z dokładnością do jednej dziesiątej. */
  mean: number;
  median: number;
  /** Ile zdań ma długość z kolejnych przedziałów `SENTENCE_BOUNDS`; ostatnia liczba to zdania dłuższe. */
  lengths: number[];
  /** Najdłuższe zdania, od najdłuższego. */
  longest: StyleSentence[];
  /** Powtórzenia w sąsiedztwie, w kolejności tekstu. */
  echoes: StyleEcho[];
  /** Najczęstsze słowa, od najczęstszego; tylko te, które padają co najmniej dwa razy. */
  frequent: StyleWord[];
}

export interface StyleOptions {
  /** O ile słów najdalej stoją od siebie dwa wystąpienia, żeby uznać je za powtórzenie w sąsiedztwie. */
  near?: number;
  /** Ile najdłuższych zdań oddać. */
  longest?: number;
  /** Ile najczęstszych słów oddać. */
  frequent?: number;
}

/** Górne granice przedziałów długości zdania (w słowach): do 5, 6–12, 13–20, 21–30 i dłuższe. */
export const SENTENCE_BOUNDS = [5, 12, 20, 30] as const;
/** Domyślny odstęp powtórzeń: mniej więcej dwa sąsiednie zdania. */
export const NEAR_WORDS = 30;

const set = (words: string) => new Set(words.trim().split(/\s+/));

/**
 * Słowa z listy wyszukiwarki, którymi autor naprawdę rządzi: ich nadmiar jest sprawą stylu, więc tutaj
 * liczą się jak każde inne (w postaci bez polskich znaków).
 */
const KEPT = set("bardzo jeszcze juz nawet potem teraz tylko wtedy moze");

/**
 * Słowa gramatyczne, których lista wyszukiwarki nie ma, bo tam wystarczają formy podstawowe: odmiana
 * zaimków, „być” i „mieć”, przyimki i spójniki. W tekście stoją wszędzie i nic nie mówią o stylu.
 */
const GRAMMAR = set(`
  jesteś jesteśmy jesteście byłem byłam byłeś byłaś byliśmy byłyśmy byliście byłby byłaby byłoby byliby byłyby
  będę będziesz będziemy będziecie bądź mieć masz mamy macie mają miał miała miało mieli miały miałem miałam
  ty ci cię ciebie tobie tobą niego niej nią nimi niemu nami wami siebie sobą
  swoja swoją swojej swojego swojemu swoim swoimi swoich moją mojej mojego mojemu moim moimi moich
  twoja twoje twoją twojej twojego twoim twoich naszą naszej naszego naszym naszych naszymi wasz wasza wasze
  temu tymi tamten tamta tamto tamte tamtego tamtej tamtym tamtych tamtą
  taki taka takie takiego takiej takim takich taką takimi którą któremu którymi
  jakaś jakieś jakiegoś jakiejś jakimś jakichś jakąś ktoś kogoś komuś kimś czegoś czymś
  nikt nikogo nikomu nikim niczego niczym wszystko wszystkie wszyscy wszystkich wszystkim wszystkimi wszystkiego
  choć chociaż jednak zaś natomiast lecz dlatego zatem również oto otóż gdyby
  między pomiędzy wśród podczas poprzez wobec według wzdłuż obok około dzięki mimo oprócz zamiast
  spod znad sprzed zza ponad poza przeciw przeciwko nade pode przede ode beze przeze wokół
  dlaczego skąd dokąd
`);
const GRAMMAR_FOLDED = new Set([...GRAMMAR].map(fold));

/** Jak `isStopword`: słowo wpisane bez polskich znaków liczy się tak samo, ale „mają” to nie „maja”. */
function grammatical(word: string): boolean {
  if (isStopword(word)) return !KEPT.has(fold(word));
  return GRAMMAR.has(word) || (fold(word) === word && GRAMMAR_FOLDED.has(word));
}

/**
 * Skróty, po których kropka nie kończy zdania, choć dalej stoi wielka litera albo liczba („prof. Nowak”,
 * „nr 5”). „Itd.” i „itp.” tu nie ma: najczęściej kończą zdanie. Nie ma też „tłum.”: w prozie to prawie
 * zawsze tłum ludzi na końcu zdania.
 */
const ABBREVIATIONS = set(`
  np tzn tj tzw in prof dr mgr inż doc hab św bł ks gen płk mjr kpt por ppor red wyd przyp
  ul al pl nr str godz tel art pkt poz tab ur zm tys mln mld ww pt zob ang łac niem fr gr ros
`);
/**
 * Skróty, które są też zwykłymi słowami („od jej ust.”, „bał się os.”, „pełna rys.”, „OK.”). Skrótem są
 * tylko przed liczbą („ust. 2”, „ok. 5 km”, „rys. 3”); przed wielką literą kończą zdanie jak każde słowo.
 */
const BEFORE_NUMBER = set("ust ok os rys");

const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
/** Przerwa między scenami: trzy gwiazdki, łączniki albo podkreślenia, także z odstępami. */
const BREAK = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const TABLE = /^\s*\|/;
/** Znaczniki cytatu, listy i pola do odhaczenia na początku wiersza: nie należą do zdania. */
const PREFIX = /^\s*(?:>\s?)*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(?:\[[ xX]\]\s+)?/;
/** Kod w odwrotnych apostrofach, adres strony i znacznik HTML: to nie proza autora. */
const LITERAL = /`[^`\n]+`|\b(?:https?:\/\/|www\.)[^\s<>"„”]+|<\/?[a-zA-Z][^<>\n]*>/g;
const HAS_LITERAL = /[`<]|:\/\/|www\./;

/** Kropka, przecinek albo nawias tuż za adresem strony należą do zdania, nie do adresu. */
const blank = (found: string) => {
  let end = found.length;
  if (!found.startsWith("`") && !found.startsWith("<")) while (end > 0 && ".,;:!?)…".includes(found[end - 1] as string)) end--;
  return " ".repeat(end) + found.slice(end);
};

/**
 * Wiersz, w którym to, co nie jest prozą, zastąpiły spacje: położenia znaków zostają te same.
 * Uwaga na marginesie (`%% … %%`) to notatka autora dla siebie, nie zdanie tekstu; znacznik przypisu
 * i adres odnośnika też nie są słowami. Treść przypisu i tekst odnośnika zostają: czytelnik je przeczyta.
 */
function prose(given: string): string {
  const line = blankMarkup(given);
  if (!HAS_LITERAL.test(line)) return line;
  let out = line;
  let open = out.indexOf("<!--");
  if (open >= 0) {
    const parts: string[] = [];
    let done = 0;
    while (open >= 0) {
      const close = out.indexOf("-->", open + 4);
      if (close < 0) break;
      parts.push(out.slice(done, open), " ".repeat(close + 3 - open));
      done = close + 3;
      open = out.indexOf("<!--", done);
    }
    parts.push(out.slice(done));
    out = parts.join("");
  }
  return out.replace(LITERAL, blank);
}

const WORD_CHAR = /[\p{L}\p{N}]/u;
const NUMBER = /^\p{N}+$/u;
const DIGIT = /\p{N}/u;
const UPPER = /\p{Lu}/u;
/** Znaki kończące zdanie, razem z cudzysłowem, nawiasem albo znacznikiem wyróżnienia, który je zamyka. */
const END = /[.!?…]+[”“"»)\]’'*_]*/g;
/**
 * Początek następnego zdania: odstęp (albo emotikon między zdaniami), potem ewentualny myślnik dialogu
 * i cudzysłów, a po nich wielka litera albo cyfra.
 */
const NEXT = /[\s\p{Extended_Pictographic}\u200d\ufe0f]+(?:[–—-]\s*)?[„"«(\[*_]*([\p{Lu}\p{N}])/uy;

const isSpace = (char: string | undefined) => char === " " || char === "\t" || char === "\u00A0" || char === "\r";

function skipSpace(line: string, from: number): number {
  let at = from;
  while (at < line.length && isSpace(line[at])) at++;
  return at;
}

/** Czy znaki `mark`, zaczynające się w `at` i kończące przed `end`, kończą zdanie. */
function endsSentence(line: string, at: number, end: number, mark: string, last: number): boolean {
  if (end >= last) return true;
  NEXT.lastIndex = end;
  const next = NEXT.exec(line);
  if (!next) return false;
  if (mark !== ".") return true;
  let start = at;
  while (start > 0 && WORD_CHAR.test(line[start - 1] as string)) start--;
  const token = line.slice(start, at);
  if (token === "") return true;
  const upper = UPPER.test(next[1] as string);
  const lower = token.toLowerCase();
  if (ABBREVIATIONS.has(lower)) return false;
  if (BEFORE_NUMBER.has(lower)) return upper;
  // „W roku 1920. Potem…” kończy zdanie, ale „12. 5.” to wyliczenie.
  if (NUMBER.test(token)) return upper;
  if (token.length > 1) return true;
  // Jedna mała litera to skrót („w XX w. Polska…”, „na s. 12”).
  if (token === lower) return upper;
  if (!upper) return false;
  // Jedna wielka litera to inicjał („J. Kowalski”, „Jan K. Nowak”) albo litera, która coś nazywa („plan B.”,
  // „rozmawiałem z M.”). Inicjał stoi na początku albo po słowie pisanym wielką literą; po zwykłym słowie
  // litera kończy zdanie. Pomyłka w tę stronę tylko dzieli zdanie, a nie skleja dwóch w jedno „najdłuższe”.
  let before = start;
  while (before > 0 && isSpace(line[before - 1])) before--;
  const previous = before > 0 ? (line[before - 1] as string) : "";
  if (!WORD_CHAR.test(previous)) return false;
  let first = before - 1;
  while (first > 0 && WORD_CHAR.test(line[first - 1] as string)) first--;
  const head = line[first] as string;
  return head === head.toLowerCase() && !DIGIT.test(head);
}

/** Zdania jednego wiersza prozy: zdanie nie przechodzi przez koniec wiersza, bo wiersz to akapit autora. */
function sentencesOf(line: string, start: number): [number, number][] {
  let last = line.length;
  while (last > start && isSpace(line[last - 1])) last--;
  const spans: [number, number][] = [];
  let from = skipSpace(line, start);
  END.lastIndex = from;
  for (let found = END.exec(line); found; found = END.exec(line)) {
    const end = found.index + found[0].length;
    if (!endsSentence(line, found.index, end, found[0], last)) continue;
    spans.push([from, end]);
    from = skipSpace(line, end);
    END.lastIndex = from;
  }
  if (from < last) spans.push([from, last]);
  return spans;
}

/**
 * Zdania jednego wiersza (akapitu autora) jako położenia w nim. Dla miejsc, które pokazują słowo w jego
 * zdaniu poza panelem stylu: te same reguły końca zdania, z pominięciem znaczników listy i cytatu.
 */
export function lineSentences(line: string): [number, number][] {
  const start = (PREFIX.exec(line) as RegExpExecArray)[0].length;
  return start >= line.length ? [] : sentencesOf(prose(line), start);
}

/** Znak przed słowem (z pominięciem odstępów i znaczników wyróżnienia) należy do toku zdania. */
function midSentence(line: string, from: number): boolean {
  let at = from - 1;
  while (at >= 0 && (isSpace(line[at]) || line[at] === "*" || line[at] === "_")) at--;
  if (at < 0) return false;
  const before = line[at] as string;
  return WORD_CHAR.test(before) || before === "," || before === ";" || before === ")" || before === "”";
}

/**
 * Polskie znaki z tematu słowa, które odróżniają słowa, a nie odmiany. Stemmer je zdejmuje, więc „sąd” i „sad”,
 * „pięć” i „piec”, „łaska” i „laska” mają wspólny rdzeń. Odmiana wymienia „ą” z „ę” i „ó” z „o” („ręka – rąk”,
 * „stół – stołu”), a spółgłoskę zmiękcza tylko na końcu tematu („stół – stole”, „koń – konia”): tych różnic
 * tu nie ma, każda inna znaczy inne słowo. Końcówka („mgła – mgłą”) też się nie liczy.
 */
export function marksOf(word: string, stemLength: number): string {
  const lower = word.toLowerCase();
  const zone = Math.min(lower.length, stemLength);
  let marks = "";
  for (let at = 0; at < zone; at++) {
    const char = lower[at] as string;
    if (char === "ą" || char === "ę") marks += "ę";
    else if (char === "ż" || (at < zone - 2 && "łńśćź".includes(char))) marks += char;
  }
  return marks;
}

interface Token {
  word: string;
  stem: string;
  /** Słowo pisane wielką literą w środku zdania: imię, nazwa albo skrótowiec. */
  named: boolean;
  from: number;
  to: number;
  /** Numer słowa w całej prozie tekstu: odległości liczą się w słowach, nie w znakach. */
  index: number;
  capital: boolean;
}

/** Postać najczęstsza wśród podanych; przy remisie ta, która padła pierwsza. */
function commonest(tokens: readonly Token[]): { word: string; forms: string[] } {
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token.word, (counts.get(token.word) ?? 0) + 1);
  let word = "";
  let best = 0;
  for (const [form, count] of counts) {
    if (count > best) {
      best = count;
      word = form;
    }
  }
  return { word, forms: [...counts.keys()] };
}

const rangesOf = (tokens: readonly Token[]): StyleRange[] => tokens.map((token) => [token.from, token.to] as const);

export function styleOf(text: string, options: StyleOptions = {}): StyleReport {
  const near = Math.max(1, options.near ?? NEAR_WORDS);
  const sentences: StyleSentence[] = [];
  const tokens: Token[] = [];
  let offset = 0;
  let fenced = false;
  let index = 0;

  for (const line of text.split("\n")) {
    const base = offset;
    offset += line.length + 1;
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || TABLE.test(line)) continue;
    if (HEADING.test(line) || BREAK.test(line)) {
      // Nowa scena albo rozdział: słowo sprzed nagłówka i słowo po nim nie są już sąsiadami.
      index += near + 1;
      continue;
    }
    const start = (PREFIX.exec(line) as RegExpExecArray)[0].length;
    if (start >= line.length) continue;
    const content = prose(line);
    const spans = sentencesOf(content, start);
    if (spans.length === 0) continue;
    const counts = spans.map(() => 0);
    let span = 0;
    let previousEnd = -2;
    let opened = -1;
    eachWord(content, (word, from, to) => {
      if (from < start) return;
      while (span < spans.length - 1 && from >= (spans[span] as [number, number])[1]) span++;
      // Łącznik i apostrof nie dzielą słowa na dwa, tak samo jak w liczniku słów („biało-czerwony”).
      const glued = from === previousEnd + 1 && "-'’".includes(content[previousEnd] as string);
      previousEnd = to;
      if (!glued) {
        counts[span] = (counts[span] as number) + 1;
        index++;
      }
      const initial = opened !== span;
      opened = span;
      const first = content[from] as string;
      // Liczby i słowa najkrótsze („ja”, „do”, „5”) nie są tym, czego autor szuka w swoim stylu.
      if (word.length < 3 || DIGIT.test(first) || grammatical(word)) return;
      const capital = first !== first.toLowerCase();
      const stem = stemOf(word);
      if (!stem) return;
      tokens.push({ word, stem, named: capital && !initial && midSentence(content, from), from: base + from, to: base + to, index, capital });
    });
    spans.forEach(([from, to], at) => {
      const words = counts[at] as number;
      if (words > 0) sentences.push({ from: base + from, to: base + to, words });
    });
  }

  // Wspólny rdzeń nie wystarcza, gdy słowa różnią się polskimi znakami: taka rodzina dzieli się na osobne słowa.
  // Forma nieregularna („snu” przy „sen”) nie zaczyna się od rdzenia, więc nie ma jak jej porównać: zostaje
  // przy pierwszym słowie rodziny.
  const marked = new Map<string, Map<string, string>>();
  for (const token of tokens) {
    if (!fold(token.word.toLowerCase()).startsWith(token.stem)) continue;
    const marks = marksOf(token.word, token.stem.length);
    const known = marked.get(token.stem);
    if (known) known.set(marks, marks);
    else marked.set(token.stem, new Map([[marks, marks]]));
  }
  for (const token of tokens) {
    const family = marked.get(token.stem);
    if (!family || family.size < 2) continue;
    const marks = marksOf(token.word, token.stem.length);
    const own = family.has(marks) ? marks : ((family.keys().next().value as string | undefined) ?? "");
    if (own) token.stem = `${token.stem}·${own}`;
  }
  /** Rdzenie słów pisanych wielką literą w środku zdania: imiona, nazwy i skrótowce. */
  const names = new Set<string>();
  for (const token of tokens) if (token.named) names.add(token.stem);

  const echoes: StyleEcho[] = [];
  const open = new Map<string, Token[]>();
  const all = new Map<string, Token[]>();
  const close = (stem: string, run: Token[]) => {
    if (run.length > 1) echoes.push({ stem, ...commonest(run), ranges: rangesOf(run) });
  };
  for (const token of tokens) {
    if (token.capital && names.has(token.stem)) continue;
    const seen = all.get(token.stem);
    if (seen) seen.push(token);
    else all.set(token.stem, [token]);
    const run = open.get(token.stem);
    if (run && token.index - (run[run.length - 1] as Token).index <= near) {
      run.push(token);
      continue;
    }
    if (run) close(token.stem, run);
    open.set(token.stem, [token]);
  }
  for (const [stem, run] of open) close(stem, run);
  echoes.sort((a, b) => (a.ranges[0] as StyleRange)[0] - (b.ranges[0] as StyleRange)[0]);

  const frequent: StyleWord[] = [...all.entries()]
    .filter(([, found]) => found.length > 1)
    .sort(([, a], [, b]) => b.length - a.length || (a[0] as Token).from - (b[0] as Token).from)
    .slice(0, Math.max(0, options.frequent ?? 24))
    .map(([stem, found]) => ({ stem, ...commonest(found), count: found.length, ranges: rangesOf(found) }));

  const sizes = sentences.map((sentence) => sentence.words).sort((a, b) => a - b);
  const words = sizes.reduce((sum, size) => sum + size, 0);
  const lengths = SENTENCE_BOUNDS.map(() => 0);
  lengths.push(0);
  for (const size of sizes) {
    const bucket = SENTENCE_BOUNDS.findIndex((bound) => size <= bound);
    const at = bucket < 0 ? SENTENCE_BOUNDS.length : bucket;
    lengths[at] = (lengths[at] as number) + 1;
  }
  const middle = sizes.length >> 1;
  const median = sizes.length === 0 ? 0 : sizes.length % 2 === 1 ? (sizes[middle] as number) : ((sizes[middle - 1] as number) + (sizes[middle] as number)) / 2;
  const longest = [...sentences].sort((a, b) => b.words - a.words || a.from - b.from).slice(0, Math.max(0, options.longest ?? 5));

  return {
    words,
    sentences: sentences.length,
    mean: sentences.length === 0 ? 0 : Math.round((words / sentences.length) * 10) / 10,
    median,
    lengths,
    longest,
    echoes,
    frequent,
  };
}

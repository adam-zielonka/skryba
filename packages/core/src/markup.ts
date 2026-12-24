/**
 * Znaczniki, które Skryba dokłada do Markdownu autora albo czyta w nim po swojemu. Jedno miejsce mówi,
 * gdzie w treści stoją, i korzystają z niego wszyscy, którzy muszą się co do tego zgadzać: składanie
 * do pliku, typografia, narzędzie stylu, edytor i lista uwag.
 *
 * Uwaga na marginesie to `%% treść %%`, zamknięta w tym samym wierszu. Znacznik bez zamknięcia jest
 * zwykłym tekstem, więc pomyłka nigdy nie chowa reszty akapitu. Uwagi się nie zagnieżdżają: pierwsze
 * `%%` po otwarciu zamyka uwagę. W kodzie między odwrotnymi apostrofami i w bloku kodu `%%` to
 * zwykłe znaki.
 *
 * Przypis to odsyłacz `[^etykieta]` w zdaniu i jego treść w osobnym akapicie zaczynającym się od
 * `[^etykieta]:`. Etykieta to litery, cyfry, łącznik i podkreślnik (wielkość liter nie ma znaczenia).
 * Treść przypisu kończy pusty wiersz albo początek następnego przypisu. Numer w złożonym pliku wynika
 * z kolejności pierwszych odsyłaczy, nie z etykiety. Odsyłacz bez treści zostaje w pliku dosłownie,
 * treść bez odsyłacza i druga treść o tej samej etykiecie do pliku nie trafiają, a odsyłacz w treści
 * przypisu nie działa: edytor pokazuje każdy z tych przypadków.
 *
 * Odnośnik do innego tekstu biblioteki to zwykły odnośnik Markdownu, którego adres podaje identyfikator
 * tekstu: `[tytuł](skryba:tekst/<identyfikator>)`. Identyfikator, nie tytuł: odnośnik przeżywa zmianę
 * tytułu i przeniesienie tekstu do innego zbioru. Składanie zostawia z niego sam tekst, jak z każdego
 * odnośnika; edytor pozwala nim przejść i mówi, gdy tekstu już nie ma.
 *
 * Obraz w tekście to zwykły obraz Markdownu, którego adres podaje plik w składzie serwera przez skrót
 * jego treści: `![opis](skryba:obraz/<sha256>)`. Opis jest tekstem zastępczym w złożonym pliku. Obraz
 * w uwadze na marginesie i w kodzie nie jest obrazem. Tym samym obrazem jest adres, pod którym plik oddaje
 * serwer (`/api/blobs/<sha256>`): tak wstawia zdjęcia do wpisów import Dziennika Apple.
 *
 * Tekst autora bywa dowolnie długi, a edytor liczy to przy pisaniu, więc nic tu nie jest wyrażeniem
 * regularnym z cofaniem: każdy wiersz czyta się raz, od lewej do prawej (testy z długimi ciągami
 * znaków w `markup.test.ts`).
 */

/** Kod między odwrotnymi apostrofami: jego treść jest dosłowna. */
export interface CodeSpan {
  kind: "code";
  from: number;
  to: number;
}

/** Uwaga na marginesie razem ze znacznikami `%%` po obu stronach. */
export interface NoteSpan {
  kind: "note";
  from: number;
  to: number;
}

export type MarkupSpan = CodeSpan | NoteSpan;

const TICK = 96; // `
const PERCENT = 37; // %
const TILDE = 126; // ~
const SPACE = 32;
const TAB = 9;
const BANG = 33; // !
const OPEN = 91; // [
const CLOSE = 93; // ]
const CARET = 94; // ^
const ROUND = 40; // (
const COLON = 58; // :

/** Długość znacznika uwagi po każdej stronie. */
export const NOTE_MARK = 2;

/** Wiersz otwierający albo zamykający blok kodu: trzy odwrotne apostrofy lub tyldy, najwyżej trzy spacje wcięcia. */
export function isFence(line: string): boolean {
  let at = 0;
  while (at < 3 && line.charCodeAt(at) === SPACE) at++;
  const mark = line.charCodeAt(at);
  return (mark === TICK || mark === TILDE) && line.charCodeAt(at + 1) === mark && line.charCodeAt(at + 2) === mark;
}

/** Czy w wierszu może stać cokolwiek, co ten moduł rozpoznaje: tani test przed czytaniem znak po znaku. */
function marked(line: string): boolean {
  return line.includes("%%");
}

/**
 * Znaczniki jednego wiersza, w kolejności, bez zachodzenia na siebie. O tym, co czym jest, decyduje
 * kolejność od lewej: kod otwarty przed uwagą chowa jej znaczniki, a uwaga otwarta przed kodem chowa
 * apostrofy. `start` pomija początek wiersza (znacznik listy albo cytatu), `offset` dolicza się do położeń.
 */
export function scanLine(line: string, offset = 0, start = 0): MarkupSpan[] {
  const spans: MarkupSpan[] = [];
  if (!marked(line)) return spans;
  const length = line.length;
  // Gdy raz zabrakło znaku zamykającego, dalej w wierszu też go nie ma: bez tego długi ciąg samych
  // otwarć kazałby przeszukiwać resztę wiersza przy każdym z nich.
  let ticks = true;
  let notes = true;
  for (let at = start; at < length; ) {
    const code = line.charCodeAt(at);
    if (code === TICK && ticks) {
      // Jak w typografii: między apostrofami musi stać choć jeden znak, więc pierwszy z dwóch sąsiednich nic nie otwiera.
      if (line.charCodeAt(at + 1) !== TICK) {
        const close = line.indexOf("`", at + 1);
        if (close < 0) ticks = false;
        else {
          spans.push({ kind: "code", from: offset + at, to: offset + close + 1 });
          at = close + 1;
          continue;
        }
      }
    } else if (code === PERCENT && notes && line.charCodeAt(at + 1) === PERCENT) {
      const close = line.indexOf("%%", at + NOTE_MARK);
      if (close < 0) notes = false;
      else {
        spans.push({ kind: "note", from: offset + at, to: offset + close + NOTE_MARK });
        at = close + NOTE_MARK;
        continue;
      }
    }
    at++;
  }
  return spans;
}

const isBlank = (code: number) => code === SPACE || code === TAB || code === 0xa0 || code === 13;

/** Odsyłacz do przypisu: `[^etykieta]`. */
export interface RefSpan {
  kind: "ref";
  from: number;
  to: number;
  label: string;
}

/** Odnośnik `[tekst](adres)` albo obraz `![opis](adres)`, od pierwszego znaku do nawiasu zamykającego. */
export interface LinkSpan {
  kind: "link" | "image";
  from: number;
  to: number;
  /** Tekst odnośnika albo opis obrazu, bez nawiasów kwadratowych. */
  textFrom: number;
  textTo: number;
  /** Adres, bez nawiasów okrągłych. */
  addressFrom: number;
  addressTo: number;
}

export type InlineSpan = CodeSpan | RefSpan | LinkSpan;

/** Najdłuższa etykieta przypisu: dłuższy napis w nawiasie to już nie etykieta, tylko zwykły tekst. */
export const MAX_NOTE_LABEL = 40;

const LABEL_LETTER = /[\p{L}\p{N}]/u;

/** Litera, cyfra, łącznik albo podkreślnik. */
function labelChar(line: string, at: number): boolean {
  const code = line.charCodeAt(at);
  if (code < 128) return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 45 || code === 95;
  return LABEL_LETTER.test(line[at] as string);
}

/** Koniec etykiety zaczynającej się w `from`; -1, gdy to nie etykieta. */
function labelEnd(line: string, from: number): number {
  let end = from;
  while (end - from <= MAX_NOTE_LABEL && end < line.length && labelChar(line, end)) end++;
  return end > from && end - from <= MAX_NOTE_LABEL ? end : -1;
}

/** Etykiety przypisów porównuje się bez względu na wielkość liter. */
export const noteKey = (label: string) => label.toLowerCase();

/** Początek adresu odnośnika do tekstu biblioteki; za nim stoi identyfikator tekstu. */
export const WORK_LINK = "skryba:tekst/";

/** Najdłuższy identyfikator tekstu, jaki biblioteka przyjmuje (`isId` w `state.ts`). */
const MAX_LINKED_ID = 200;

/**
 * Adres odnośnika do tekstu. Identyfikator bywa dowolnym napisem, więc idzie do adresu zakodowany;
 * nawiasy okrągłe też, bo pierwszy `)` kończy adres.
 */
export function workAddress(workId: string): string {
  return WORK_LINK + encodeURIComponent(workId).replaceAll("(", "%28").replaceAll(")", "%29");
}

/** Identyfikator tekstu, do którego prowadzi adres; `null`, gdy to nie jest odnośnik do tekstu. */
export function linkedWork(address: string): string | null {
  const given = address.trim();
  // Zakodowany znak zajmuje najwyżej dziewięć znaków adresu (trzy bajty po trzy znaki).
  if (!given.startsWith(WORK_LINK) || given.length > WORK_LINK.length + 9 * MAX_LINKED_ID) return null;
  try {
    const id = decodeURIComponent(given.slice(WORK_LINK.length));
    return id !== "" && id.length <= MAX_LINKED_ID ? id : null;
  } catch {
    return null;
  }
}

/**
 * Tekst odnośnika z tytułu: nawias kwadratowy zamknąłby go przed czasem, wiersz musi zostać jeden,
 * a `^` na początku zrobiłby z niego odsyłacz do przypisu. Pusty nie może być, bo `[](…)` nie jest odnośnikiem.
 */
export function linkLabel(title: string): string {
  const label = title.replace(/\s+/g, " ").replaceAll("[", "(").replaceAll("]", ")").replace(/^[\s^]+/, "").trim();
  return label || "tekst";
}

/** Gotowy odnośnik do tekstu, do wstawienia w treść. */
export function workLink(label: string, workId: string): string {
  return `[${linkLabel(label)}](${workAddress(workId)})`;
}

/** Początek adresu obrazu w tekście; za nim stoi skrót SHA-256 pliku w składzie serwera. */
export const IMAGE_LINK = "skryba:obraz/";

/** Adres, pod którym serwer oddaje plik ze składu; tak zdjęcia wpisu zapisuje import Dziennika Apple. */
export const BLOB_LINK = "/api/blobs/";

/** Początek adresu obrazu: własny albo ten z importu dziennika. `null`, gdy adres zaczyna się inaczej. */
export function imageLinkOf(address: string): string | null {
  return address.startsWith(IMAGE_LINK) ? IMAGE_LINK : address.startsWith(BLOB_LINK) ? BLOB_LINK : null;
}

/** Czy w treści może stać obraz ze składu: tani test przed czytaniem całości. */
export function mayHaveImages(text: string): boolean {
  return text.includes(IMAGE_LINK) || text.includes(BLOB_LINK);
}

const SHA_LENGTH = 64;

/** Czy napis jest skrótem pliku: 64 małe cyfry szesnastkowe, tak jak podaje je skład. */
function isSha(text: string): boolean {
  if (text.length !== SHA_LENGTH) return false;
  for (let at = 0; at < SHA_LENGTH; at++) {
    const code = text.charCodeAt(at);
    if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 102))) return false;
  }
  return true;
}

/** Adres obrazu o danym skrócie. */
export function imageAddress(sha: string): string {
  return IMAGE_LINK + sha;
}

/** Skrót pliku, na który wskazuje adres; `null`, gdy to nie jest obraz ze składu. */
export function linkedImage(address: string): string | null {
  // Adres ma stałą długość, więc dłuższego nie trzeba nawet przycinać.
  if (address.length > IMAGE_LINK.length + SHA_LENGTH + 8) return null;
  const given = address.trim();
  const link = imageLinkOf(given);
  if (link === null) return null;
  const sha = given.slice(link.length);
  return isSha(sha) ? sha : null;
}

/** Opis obrazu do wstawienia w treść: jeden wiersz, bez nawiasów kwadratowych, które zamknęłyby go przed czasem. */
export function imageLabel(description: string): string {
  return description.replace(/\s+/g, " ").replaceAll("[", "(").replaceAll("]", ")").trim();
}

/** Gotowy obraz do wstawienia w treść. */
export function imageMark(description: string, sha: string): string {
  return `![${imageLabel(description)}](${imageAddress(sha)})`;
}

/**
 * Odsyłacze do przypisów, odnośniki i obrazy jednego wiersza, w kolejności, bez zachodzenia na siebie,
 * a między nimi kod, w którym nic z tego nie działa. Wiersz ma być już bez uwag na marginesie albo
 * z uwagami zastąpionymi spacjami (`blankNotes`): uwaga jest pierwsza i nic w niej nie jest znacznikiem.
 *
 * Odnośnik i obraz mają tu ten sam kształt, jaki od początku rozumiało składanie: tekst bez `]`,
 * zaraz po nim adres w nawiasie, bez `)`. `start` pomija początek wiersza, `offset` dolicza się do położeń.
 */
export function scanMarks(line: string, offset = 0, start = 0): InlineSpan[] {
  const spans: InlineSpan[] = [];
  if (!line.includes("[")) return spans;
  const length = line.length;
  let ticks = true;
  // Najbliższy `]` i najbliższy `)` szuka się raz na odcinek: bez tego długi ciąg samych otwarć
  // przeszukiwałby resztę wiersza przy każdym z nich. -1 znaczy „trzeba poszukać”.
  let close = -1;
  let round = -1;
  let rounds = true;
  for (let at = start; at < length; ) {
    const code = line.charCodeAt(at);
    if (code === TICK && ticks) {
      if (line.charCodeAt(at + 1) !== TICK) {
        const end = line.indexOf("`", at + 1);
        if (end < 0) ticks = false;
        else {
          spans.push({ kind: "code", from: offset + at, to: offset + end + 1 });
          at = end + 1;
          continue;
        }
      }
    } else if (code === OPEN || (code === BANG && line.charCodeAt(at + 1) === OPEN)) {
      const image = code === BANG;
      const open = image ? at + 1 : at;
      if (!image && line.charCodeAt(open + 1) === CARET) {
        const end = labelEnd(line, open + 2);
        if (end > 0 && line.charCodeAt(end) === CLOSE) {
          spans.push({ kind: "ref", from: offset + at, to: offset + end + 1, label: line.slice(open + 2, end) });
          at = end + 1;
          continue;
        }
      }
      if (close < open + 1) close = line.indexOf("]", open + 1);
      // Bez nawiasu zamykającego do końca wiersza nie ma już ani odsyłacza, ani odnośnika, ani obrazu.
      if (close < 0) break;
      if (rounds && (image || close > open + 1) && line.charCodeAt(close + 1) === ROUND) {
        if (round < close + 2) round = line.indexOf(")", close + 2);
        // Bez nawiasu okrągłego dalej mogą być już tylko odsyłacze do przypisów.
        if (round < 0) rounds = false;
        else {
          spans.push({ kind: image ? "image" : "link", from: offset + at, to: offset + round + 1, textFrom: offset + open + 1, textTo: offset + close, addressFrom: offset + close + 2, addressTo: offset + round });
          at = round + 1;
          continue;
        }
      }
    }
    at++;
  }
  return spans;
}

/** Początek treści przypisu: `[^etykieta]:` na początku wiersza, najwyżej po trzech spacjach. */
export interface DefinitionStart {
  label: string;
  /** Etykieta w postaci do porównywania (`noteKey`). */
  key: string;
  /** Położenie nawiasu otwierającego. */
  from: number;
  /** Pierwszy znak treści: za dwukropkiem i odstępem po nim. */
  body: number;
}

export function definitionStart(line: string): DefinitionStart | null {
  let from = 0;
  while (from < 3 && line.charCodeAt(from) === SPACE) from++;
  if (line.charCodeAt(from) !== OPEN || line.charCodeAt(from + 1) !== CARET) return null;
  const end = labelEnd(line, from + 2);
  if (end < 0 || line.charCodeAt(end) !== CLOSE || line.charCodeAt(end + 1) !== COLON) return null;
  let body = end + 2;
  while (body < line.length && isBlank(line.charCodeAt(body))) body++;
  const label = line.slice(from + 2, end);
  return { label, key: noteKey(label), from, body };
}

/**
 * Czym jest wiersz dla znaczników: granicą bloku kodu, wierszem kodu, pustym wierszem, początkiem treści
 * przypisu, jej dalszym ciągiem albo zwykłym wierszem tekstu.
 */
export type LineRole = { kind: "fence" | "code" | "blank" | "more" | "text" } | { kind: "definition"; start: DefinitionStart };

const FENCE_LINE: LineRole = { kind: "fence" };
const CODE_LINE: LineRole = { kind: "code" };
const BLANK_LINE: LineRole = { kind: "blank" };
const MORE_LINE: LineRole = { kind: "more" };
const TEXT_LINE: LineRole = { kind: "text" };

/**
 * Czytnik ról: dostaje wiersze tekstu po kolei. Składanie i edytor pytają o to samo tym samym kodem,
 * więc nie mogą się rozejść co do tego, gdzie kończy się przypis.
 */
export function lineReader(): (line: string) => LineRole {
  let fenced = false;
  let noted = false;
  return (line) => {
    if (isFence(line)) {
      fenced = !fenced;
      noted = false;
      return FENCE_LINE;
    }
    if (fenced) return CODE_LINE;
    if (line.trim() === "") {
      noted = false;
      return BLANK_LINE;
    }
    const start = line.includes("[^") ? definitionStart(line) : null;
    if (start) {
      noted = true;
      return { kind: "definition", start };
    }
    return noted ? MORE_LINE : TEXT_LINE;
  };
}

/** Znaki, po których uwaga stoi jak na początku zdania: odstęp po niej byłby drugim z rzędu albo odstępem po nawiasie. */
const OPENING = "([{„«";
/** Znaki, przed którymi nie zostaje odstęp po zdjętej uwadze: „kota %% jakiego? %%.” to „kota.”. */
const CLOSING = ".,;:!?…)]}”»";

/**
 * Czy z wiersza został sam znacznik bloku (cytatu, nagłówka, pozycji listy) albo nic. Liczone ręcznie:
 * wzorzec z odstępami po obu stronach cofałby się po długim ciągu spacji.
 */
function barePrefix(line: string): boolean {
  const length = line.length;
  let at = 0;
  const skip = () => {
    while (at < length && isBlank(line.charCodeAt(at))) at++;
  };
  skip();
  while (line[at] === ">") {
    at++;
    skip();
  }
  const mark = line[at];
  if (mark === "#") {
    let level = 0;
    while (line[at] === "#" && level < 6) {
      at++;
      level++;
    }
  } else if (mark === "-" || mark === "*" || mark === "+") at++;
  else {
    let digits = 0;
    while (digits < 9 && at + digits < length && line.charCodeAt(at + digits) >= 48 && line.charCodeAt(at + digits) <= 57) digits++;
    const close = line[at + digits];
    if (digits > 0 && (close === "." || close === ")")) at += digits + 1;
  }
  skip();
  return at >= length;
}

/**
 * Wiersz bez wskazanych odcinków i bez dziury po nich. Odcinek między dwoma odstępami zabiera jeden z nich,
 * odcinek przed kropką zabiera odstęp przed sobą. `null` znaczy, że z wiersza nie zostało nic poza
 * znacznikiem bloku. Odcinki idą w kolejności i nie zachodzą na siebie.
 */
function cutSpans(line: string, spans: readonly { from: number; to: number }[]): string | null {
  // Kawałki zbiera lista, a ostatni znak pamięta zmienna: sklejany napis, czytany po każdym kawałku,
  // przepisywałby się za każdym razem od początku.
  const kept: string[] = [];
  let last = "";
  let at = 0;
  let removed = false;
  /** Odstęp na początku następnego kawałka byłby drugim z rzędu. */
  let tight = false;
  const trimTail = () => {
    while (kept.length > 0) {
      const tail = (kept.pop() as string).trimEnd();
      if (!tail) continue;
      kept.push(tail);
      break;
    }
  };
  const add = (piece: string) => {
    let from = 0;
    if (tight) while (from < piece.length && isBlank(piece.charCodeAt(from))) from++;
    if (from >= piece.length) return;
    if (removed && CLOSING.includes(piece[from] as string)) trimTail();
    tight = false;
    kept.push(from > 0 ? piece.slice(from) : piece);
    last = piece[piece.length - 1] as string;
  };
  for (const span of spans) {
    add(line.slice(at, span.from));
    at = span.to;
    removed = true;
    tight = kept.length === 0 || isBlank(last.charCodeAt(0)) || OPENING.includes(last);
  }
  if (!removed) return line;
  add(line.slice(at));
  const out = kept.join("").trimEnd();
  return barePrefix(out) ? null : out;
}

/**
 * Wiersz tak, jak trafia do złożonego pliku: bez uwag na marginesie i bez dziury po nich. Uwaga między
 * dwoma odstępami zabiera jeden z nich, uwaga przed kropką zabiera odstęp przed sobą. `null` znaczy, że
 * po zdjęciu uwag z wiersza nie zostało nic poza znacznikiem bloku: taki wiersz znika cały, razem ze
 * swoim końcem, żeby nie zostawił pustego akapitu, punktu listy ani nagłówka.
 */
export function withoutNotes(line: string): string | null {
  if (!line.includes("%%")) return line;
  return cutSpans(line, scanLine(line).filter((span) => span.kind === "note"));
}

/** Obraz jednego wiersza, do złożenia: plik i tekst zastępczy. */
export interface LineImage {
  sha: string;
  alt: string;
}

/**
 * Obrazy ze składu wyjęte z wiersza (już bez uwag na marginesie): obraz nie jest częścią zdania, więc
 * składanie stawia go pod akapitem, a z wiersza znika bez dziury, tak jak uwaga. `rest` jest `null`, gdy
 * poza obrazami nie było w wierszu nic prócz znacznika bloku. Wynik `null`: wiersz nie ma obrazu ze składu.
 */
export function splitImages(line: string): { rest: string | null; images: LineImage[] } | null {
  if (!mayHaveImages(line)) return null;
  const spans: LinkSpan[] = [];
  const images: LineImage[] = [];
  for (const span of scanMarks(line)) {
    if (span.kind !== "image") continue;
    const sha = linkedImage(line.slice(span.addressFrom, span.addressTo));
    if (sha === null) continue;
    spans.push(span);
    images.push({ sha, alt: line.slice(span.textFrom, span.textTo).trim() });
  }
  return images.length === 0 ? null : { rest: cutSpans(line, spans), images };
}

/**
 * Wiersz, w którym uwagi na marginesie zastąpiły spacje: położenia pozostałych znaków zostają te same.
 * Dla tych, którzy liczą coś na wierszu (zdania, wyróżnienia) i nie mogą brać uwag za treść.
 */
export function blankNotes(line: string): string {
  if (!line.includes("%%")) return line;
  let out = "";
  let at = 0;
  for (const span of scanLine(line)) {
    if (span.kind !== "note") continue;
    out += line.slice(at, span.from) + " ".repeat(span.to - span.from);
    at = span.to;
  }
  return at === 0 ? line : out + line.slice(at);
}

/**
 * Wiersz, w którym spacje zastąpiły wszystko, czego czytelnik nie przeczyta jako zdania: uwagi na
 * marginesie, odsyłacze do przypisów, znacznik początku przypisu, adresy odnośników i całe obrazy.
 * Tekst odnośnika zostaje. Położenia pozostałych znaków się nie zmieniają.
 */
export function blankMarkup(line: string): string {
  const clean = blankNotes(line);
  if (!clean.includes("[")) return clean;
  const start = definitionStart(clean);
  const lead = start ? start.body : 0;
  const pieces: string[] = [];
  let at = 0;
  if (lead > 0) {
    pieces.push(" ".repeat(lead));
    at = lead;
  }
  for (const span of scanMarks(clean, 0, lead)) {
    if (span.kind === "code") continue;
    pieces.push(clean.slice(at, span.from));
    if (span.kind === "link") pieces.push(" ", clean.slice(span.textFrom, span.textTo), " ".repeat(span.to - span.textTo));
    else pieces.push(" ".repeat(span.to - span.from));
    at = span.to;
  }
  return at === 0 ? clean : pieces.join("") + clean.slice(at);
}

/** Czy kursor stojący za `before` (treścią wiersza przed nim) jest w uwadze, którą autor właśnie pisze. */
export function insideNote(before: string): boolean {
  if (!before.includes("%%")) return false;
  let open = false;
  let ticks = true;
  for (let at = 0; at < before.length; ) {
    const code = before.charCodeAt(at);
    if (!open && code === TICK && ticks && before.charCodeAt(at + 1) !== TICK) {
      const close = before.indexOf("`", at + 1);
      if (close < 0) ticks = false;
      else {
        at = close + 1;
        continue;
      }
    } else if (code === PERCENT && before.charCodeAt(at + 1) === PERCENT) {
      open = !open;
      at += NOTE_MARK;
      continue;
    }
    at++;
  }
  return open;
}

/** Uwaga na marginesie w treści tekstu. */
export interface MarginNote {
  /** Od pierwszego znaku `%%` do ostatniego włącznie. */
  from: number;
  to: number;
  /** Sama treść uwagi, bez znaczników i odstępów na brzegach. */
  text: string;
  /** Uwaga zajmuje cały wiersz: poza nią i innymi uwagami nie ma w nim treści. */
  alone: boolean;
}

/** Odsyłacz do przypisu w treści tekstu. */
export interface FootnoteRef {
  /** Od `[` do `]` włącznie. */
  from: number;
  to: number;
  label: string;
  /** Numer, pod którym przypis stanie w złożonym pliku; zero, gdy odsyłacz niczego nie wskazuje. */
  number: number;
  /** `missing`: nie ma treści o tej etykiecie; `nested`: odsyłacz stoi w treści przypisu, gdzie nie działa. */
  state: "ok" | "missing" | "nested";
}

/** Treść przypisu: akapit zaczynający się od `[^etykieta]:`. */
export interface FootnoteDef {
  /** Od `[` do końca ostatniego wiersza treści. */
  from: number;
  to: number;
  /** Pierwszy znak treści, za znacznikiem i odstępem po nim. */
  body: number;
  label: string;
  /** Numer w złożonym pliku; zero, gdy treść do pliku nie trafia. */
  number: number;
  /** `orphan`: żaden odsyłacz na nią nie wskazuje; `duplicate`: tę etykietę ma już wcześniejszy przypis. */
  state: "ok" | "orphan" | "duplicate";
}

/** Odnośnik do innego tekstu biblioteki w treści tekstu. */
export interface WorkLink {
  /** Od `[` do `)` włącznie. */
  from: number;
  to: number;
  /** Tekst odnośnika, bez nawiasów kwadratowych. */
  textFrom: number;
  textTo: number;
  /** Adres, bez nawiasów okrągłych. */
  addressFrom: number;
  addressTo: number;
  /** Identyfikator tekstu, do którego prowadzi. */
  workId: string;
  /** Odnośnik stoi w uwadze na marginesie: działa w edytorze, a do pliku nie trafia razem z nią. */
  inNote: boolean;
}

/** Obraz ze składu serwera w treści tekstu. */
export interface TextImage {
  /** Od `!` do `)` włącznie. */
  from: number;
  to: number;
  /** Opis, bez nawiasów kwadratowych. */
  textFrom: number;
  textTo: number;
  /** Adres, bez nawiasów okrągłych. */
  addressFrom: number;
  addressTo: number;
  /** Skrót pliku w składzie. */
  sha: string;
  /** Opis bez odstępów na brzegach: tekst zastępczy w złożonym pliku. */
  alt: string;
}

/** Wszystko, co ten moduł rozpoznaje w treści tekstu, w położeniach całej treści. */
export interface Markup {
  notes: MarginNote[];
  refs: FootnoteRef[];
  defs: FootnoteDef[];
  links: WorkLink[];
  images: TextImage[];
}

const NOTHING: Markup = { notes: [], refs: [], defs: [], links: [], images: [] };

/** Znaczniki całego tekstu. Bloki kodu między wierszami z trzema apostrofami są pomijane w całości. */
export function markupOf(text: string): Markup {
  if (!text.includes("%%") && !text.includes("[")) return NOTHING;
  const notes: MarginNote[] = [];
  const refs: FootnoteRef[] = [];
  const defs: FootnoteDef[] = [];
  const links: WorkLink[] = [];
  const images: TextImage[] = [];
  // Odnośnik do tekstu: adres mówi, czy nim jest. `line` to wiersz, w którego położeniach liczy się `span`.
  const link = (span: LinkSpan, line: string, lineFrom: number, inNote: boolean) => {
    const workId = linkedWork(line.slice(span.addressFrom - lineFrom, span.addressTo - lineFrom));
    if (workId !== null) links.push({ from: span.from, to: span.to, textFrom: span.textFrom, textTo: span.textTo, addressFrom: span.addressFrom, addressTo: span.addressTo, workId, inNote });
  };
  let unordered = false;
  const role = lineReader();
  let open: FootnoteDef | null = null;
  for (let from = 0; from <= text.length; ) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = text.slice(from, end);
    const kind = role(line);
    if (kind.kind === "fence" || kind.kind === "code" || kind.kind === "blank") open = null;
    else {
      let lead = 0;
      if (kind.kind === "definition") {
        open = { from: from + kind.start.from, to: end, body: from + kind.start.body, label: kind.start.label, number: 0, state: "ok" };
        defs.push(open);
        lead = kind.start.body;
      } else if (kind.kind === "more" && open) open.to = end;
      let clean = line;
      if (line.includes("%%")) {
        const first = notes.length;
        let rest = false;
        let at = 0;
        let address = line.indexOf(WORK_LINK);
        const outside = (to: number) => {
          for (; at < to && !rest; at++) if (!isBlank(line.charCodeAt(at))) rest = true;
        };
        for (const span of scanLine(line)) {
          if (span.kind !== "note") continue;
          outside(span.from);
          at = span.to;
          notes.push({ from: from + span.from, to: from + span.to, text: line.slice(span.from + NOTE_MARK, span.to - NOTE_MARK).trim(), alone: false });
          // Odnośnik do tekstu działa też w uwadze: autor zapisuje w niej, gdzie czegoś szukać.
          // Najbliższy adres szuka się raz na odcinek, nie przy każdej uwadze od nowa.
          if (address >= 0 && address < span.from) address = line.indexOf(WORK_LINK, span.from);
          if (address >= 0 && address < span.to) {
            const inner = from + span.from + NOTE_MARK;
            for (const inside of scanMarks(line.slice(span.from + NOTE_MARK, span.to - NOTE_MARK), inner)) {
              if (inside.kind !== "link") continue;
              link(inside, line, from, true);
              unordered = true;
            }
          }
        }
        outside(line.length);
        if (!rest) for (let index = first; index < notes.length; index++) (notes[index] as MarginNote).alone = true;
        if (notes.length > first) clean = blankNotes(line);
      }
      if (clean.includes("[")) {
        for (const span of scanMarks(clean, from, lead)) {
          if (span.kind === "ref") refs.push({ from: span.from, to: span.to, label: span.label, number: 0, state: kind.kind === "text" ? "ok" : "nested" });
          else if (span.kind === "link") link(span, clean, from, false);
          else if (span.kind === "image") {
            const sha = linkedImage(clean.slice(span.addressFrom - from, span.addressTo - from));
            if (sha !== null) images.push({ from: span.from, to: span.to, textFrom: span.textFrom, textTo: span.textTo, addressFrom: span.addressFrom, addressTo: span.addressTo, sha, alt: clean.slice(span.textFrom - from, span.textTo - from).trim() });
          }
        }
      }
    }
    from = end + 1;
  }
  if (notes.length === 0 && refs.length === 0 && defs.length === 0 && links.length === 0 && images.length === 0) return NOTHING;
  // Odnośniki z uwag zapisują się przed pozostałymi z tego samego wiersza: kolejność wraca tutaj.
  if (unordered) links.sort((a, b) => a.from - b.from);
  // Numer daje kolejność pierwszych odsyłaczy; treść bez odsyłacza i powtórzona treść numeru nie dostają.
  const first = new Map<string, FootnoteDef>();
  for (const def of defs) {
    const key = noteKey(def.label);
    if (first.has(key)) def.state = "duplicate";
    else first.set(key, def);
  }
  const numbers = new Map<string, number>();
  for (const ref of refs) {
    if (ref.state !== "ok") continue;
    const key = noteKey(ref.label);
    if (!first.has(key)) {
      ref.state = "missing";
      continue;
    }
    let number = numbers.get(key);
    if (number === undefined) {
      number = numbers.size + 1;
      numbers.set(key, number);
    }
    ref.number = number;
  }
  for (const [key, def] of first) {
    const number = numbers.get(key);
    if (number === undefined) def.state = "orphan";
    else def.number = number;
  }
  return { notes, refs, defs, links, images };
}

const NO_IMAGES: readonly TextImage[] = [];

/** Obrazy ze składu w treści tekstu, w kolejności. Tekst bez adresu obrazu nie jest czytany wcale. */
export function imagesOf(text: string): readonly TextImage[] {
  return mayHaveImages(text) ? markupOf(text).images : NO_IMAGES;
}

/**
 * Obrazy, które czytelnik zobaczy jako obrazy: te z treści. Obraz wpisany w treść przypisu zostawia
 * w złożonym pliku tylko opis, więc tu go nie ma.
 */
export function shownImages(text: string): readonly TextImage[] {
  if (!mayHaveImages(text)) return NO_IMAGES;
  const { images, defs } = markupOf(text);
  if (defs.length === 0 || images.length === 0) return images;
  // Obie listy idą w kolejności położenia, więc wystarczy jedno przejście.
  const shown: TextImage[] = [];
  let at = 0;
  for (const image of images) {
    while (at < defs.length && (defs[at] as FootnoteDef).to <= image.from) at++;
    const def = defs[at];
    if (!def || image.from < def.from) shown.push(image);
  }
  return shown;
}

/**
 * Treść z odnośnikami do tekstów przepisanymi na inne identyfikatory: `target` podaje nowy identyfikator
 * albo nic, gdy odnośnik ma zostać, jaki jest. Po wgraniu kopii biblioteki teksty mają nowe
 * identyfikatory, a odnośniki między nimi mają dalej prowadzić do tych samych tekstów.
 */
export function relinkText(text: string, target: (workId: string) => string | null | undefined): string {
  if (!text.includes(WORK_LINK)) return text;
  const pieces: string[] = [];
  let at = 0;
  for (const link of markupOf(text).links) {
    const next = target(link.workId);
    if (next === null || next === undefined || next === link.workId) continue;
    pieces.push(text.slice(at, link.addressFrom), next === "" ? WORK_LINK : workAddress(next));
    at = link.addressTo;
  }
  if (at === 0) return text;
  pieces.push(text.slice(at));
  return pieces.join("");
}

/** Treść do porównań, w której nie liczy się, dokąd prowadzą odnośniki do tekstów (po wgraniu mają inne identyfikatory). */
export function withoutLinkTargets(text: string): string {
  return relinkText(text, () => "");
}

const OWN_ADDRESS = "](skryba:";
const IMPORTED_ADDRESS = `](${BLOB_LINK}`;

/**
 * Adresy własnych odnośników Skryby (do tekstu, do obrazu, także zdjęcia z importu dziennika) w treści:
 * pary położeń początku i końca adresu, bez nawiasów. Liczy się kształt, nie cel: adres donikąd też jest
 * adresem, którego autor nie pisał.
 */
export function ownAddresses(text: string): number[] {
  const own = addressesAfter(text, OWN_ADDRESS);
  const imported = addressesAfter(text, IMPORTED_ADDRESS);
  if (imported.length === 0) return own;
  if (own.length === 0) return imported;
  // Adresy nie zachodzą na siebie, więc dwie rosnące listy wystarczy scalić.
  const spans: number[] = [];
  let left = 0;
  let right = 0;
  while (left < own.length || right < imported.length) {
    const first = right >= imported.length || (left < own.length && (own[left] as number) < (imported[right] as number));
    if (first) spans.push(own[left++] as number, own[left++] as number);
    else spans.push(imported[right++] as number, imported[right++] as number);
  }
  return spans;
}

function addressesAfter(text: string, opening: string): number[] {
  const spans: number[] = [];
  let at = text.indexOf(opening);
  // Najbliższy `)` i najbliższy koniec wiersza szuka się raz na odcinek, jak w `scanMarks`.
  let close = -1;
  let line = -1;
  while (at >= 0) {
    const from = at + 2;
    if (close < from) {
      close = text.indexOf(")", from);
      if (close < 0) break;
    }
    if (line < from) {
      line = text.indexOf("\n", from);
      if (line < 0) line = text.length;
    }
    if (close < line) {
      spans.push(from, close);
      at = text.indexOf(opening, close);
    } else at = text.indexOf(opening, from);
  }
  return spans;
}

/**
 * Treść, w której adresy własnych odnośników Skryby zastąpiły spacje: wyszukiwarka nie ma brać ich za
 * słowa autora, bo „tekst” pasowałby do każdego tekstu z odnośnikiem. Położenia pozostałych znaków
 * zostają te same.
 */
export function blankAddresses(text: string): string {
  const spans = ownAddresses(text);
  if (spans.length === 0) return text;
  const pieces: string[] = [];
  let copied = 0;
  for (let index = 0; index < spans.length; index += 2) {
    const from = spans[index] as number;
    const to = spans[index + 1] as number;
    pieces.push(text.slice(copied, from), " ".repeat(to - from));
    copied = to;
  }
  pieces.push(text.slice(copied));
  return pieces.join("");
}

/** Które etykiety mają treść (wiersz pierwszej z nich) i do których prowadzi odsyłacz z tekstu. */
export function footnoteKeys(lines: readonly string[]): { first: Map<string, number>; referenced: Set<string> } {
  const first = new Map<string, number>();
  const referenced = new Set<string>();
  const role = lineReader();
  lines.forEach((line, index) => {
    const kind = role(line);
    if (kind.kind === "definition") {
      if (!first.has(kind.start.key)) first.set(kind.start.key, index);
    } else if (kind.kind === "text" && line.includes("[^")) {
      for (const span of scanMarks(blankNotes(line))) if (span.kind === "ref") referenced.add(noteKey(span.label));
    }
  });
  return { first, referenced };
}

/**
 * Wiersz bez znaczników: po odnośniku zostaje jego tekst, obraz znika, odsyłacz do przypisu, który ma treść,
 * też. `defined` mówi, które mają; `"all"` zdejmuje każdy odsyłacz.
 */
function withoutMarks(line: string, defined: ReadonlyMap<string, number> | "all" | null): string {
  if (!line.includes("[")) return line;
  const pieces: string[] = [];
  let at = 0;
  for (const span of scanMarks(line)) {
    if (span.kind === "code") continue;
    if (span.kind === "ref" && defined !== "all" && !defined?.has(noteKey(span.label))) continue;
    pieces.push(line.slice(at, span.from));
    if (span.kind === "link") pieces.push(line.slice(span.textFrom, span.textTo));
    at = span.to;
  }
  return at === 0 ? line : pieces.join("") + line.slice(at);
}

/**
 * Treść bez tego, czego czytelnik nie zobaczy: bez uwag na marginesie, bez znaczników przypisów
 * i bez adresów odnośników, w tych samych miejscach co w złożonym pliku. Treść przypisu zostaje, jeśli
 * do pliku trafi. Do liczenia słów, które idą do pliku, i do początku tekstu na listach.
 */
export function readerText(text: string): string {
  if (!text.includes("%%") && !text.includes("[")) return text;
  const lines = text.split("\n");
  const notes = text.includes("[^") ? footnoteKeys(lines) : null;
  const out: string[] = [];
  const role = lineReader();
  let kept = false;
  lines.forEach((line, index) => {
    const kind = role(line);
    if (kind.kind === "fence" || kind.kind === "code" || kind.kind === "blank") {
      out.push(line);
      return;
    }
    let rest = line;
    if (kind.kind === "definition") {
      kept = notes !== null && notes.first.get(kind.start.key) === index && notes.referenced.has(kind.start.key);
      rest = line.slice(kind.start.body);
    }
    if (kind.kind !== "text" && !kept) return;
    const clean = withoutNotes(rest);
    // Wiersz z samą uwagą znika; pusty początek przypisu też nie jest wierszem treści.
    if (clean === null || (kind.kind === "definition" && clean === "")) return;
    out.push(withoutMarks(clean, kind.kind === "text" && notes ? notes.first : null));
  });
  return out.join("\n");
}

/**
 * Jeden wiersz tak, jak się go czyta, bez pytania o resztę tekstu: bez uwag, odsyłaczy, znacznika początku
 * przypisu, adresów odnośników i obrazów. Dla tych, którzy pokazują początek tekstu albo robią z niego tytuł.
 * Pusty, gdy nic nie zostaje.
 */
export function readerLine(line: string): string {
  const clean = withoutNotes(line);
  if (clean === null) return "";
  const start = clean.includes("[^") ? definitionStart(clean) : null;
  return withoutMarks(start ? clean.slice(start.body) : clean, "all");
}

/**
 * Czy z tekstu cokolwiek trafi do złożonego pliku: tekst z samych uwag jest dla czytelnika pusty,
 * a tekst z samym obrazem (wpis dziennika, który jest zdjęciem) nie jest.
 */
export function hasReaderText(text: string): boolean {
  return readerText(text).trim() !== "" || shownImages(text).length > 0;
}

const DIACRITICS = /[\u0300-\u036f]/g;

/** Sprowadza tekst do postaci porównywalnej: małe litery, bez polskich znaków. */
export function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(DIACRITICS, "").replace(/ł/g, "l");
}

export function countWords(text: string): number {
  const m = text.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu);
  return m ? m.length : 0;
}

/** Strona znormalizowana maszynopisu: tyle znaków ze spacjami liczą wydawnictwa i konkursy. */
export const PAGE_CHARS = 1800;

/** Znaki ze spacjami, jak w liczniku edytora tekstu: końce wierszy się nie liczą. */
export function countChars(text: string): number {
  let breaks = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 10 || code === 13) breaks++;
  }
  return text.length - breaks;
}

const counted = new WeakMap<object, number>();

/** Liczba słów utworu, liczona raz dla danej wersji tekstu. */
export function wordsOf(work: { text: string }): number {
  let count = counted.get(work);
  if (count === undefined) {
    count = countWords(work.text);
    counted.set(work, count);
  }
  return count;
}

/** Zapamiętuje policzone już słowa, żeby kolejna wersja nie liczyła tego samego tekstu drugi raz. */
export function rememberWords(work: { text: string }, count: number): void {
  counted.set(work, count);
}

/** Pierwsze zdanie lub dwa bez znaczników Markdown, do listy utworów. */
export function excerpt(text: string, max = 140): string {
  const plain = text
    .replace(/^#{1,6}[ \t]+.*$/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length <= max ? plain : `${plain.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

/**
 * Data RRRR-MM-DD, która istnieje w kalendarzu. Sam wzorzec przepuszcza 31 lutego, a `Date.parse`
 * po cichu robi z niego początek marca, więc dzień musi wrócić z daty taki sam, jaki do niej wszedł.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * Chwila w zapisie ISO 8601 (np. `2026-07-20T18:30:00.000Z` albo ze strefą `+02:00`). Zdarzenia
 * niosą tylko taki zapis: z niego powstają klucze śladu pisania i kolejność wersji.
 */
export function isIsoInstant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/.test(value) &&
    isIsoDate(value.slice(0, 10)) &&
    !Number.isNaN(Date.parse(value))
  );
}

/**
 * Tekst, w którym nigdy niczego nie było: bez tytułu, bez treści, bez wcześniejszych wersji
 * i bez niczego, co autor wpisał o nim sam (etykiety, streszczenie, godzina, miejsce, etap).
 * Taki wpis powstaje od samego kliknięcia „nowy”; nie ma w nim nic do odzyskania.
 */
export function isBlankWork(work: {
  title: string;
  text: string;
  revisionCount: number;
  tags: string[];
  synopsis?: string;
  time?: string;
  place?: string;
  status?: string;
}): boolean {
  return (
    !work.text.trim() &&
    !work.title.trim() &&
    work.revisionCount <= 1 &&
    work.tags.length === 0 &&
    !work.synopsis?.trim() &&
    !work.time &&
    !work.place?.trim() &&
    !work.status
  );
}

/** Godzina w postaci GG:MM. */
export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Tekst zapisku po przepisaniu zdjęcia albo nagrania. To, co autor zdążył sam dopisać, czekając na
 * wynik, zostaje nad przepisaną treścią; ponowne przepisanie tej samej treści niczego nie dubluje.
 */
export function joinTranscript(own: string, transcript: string): string {
  const mine = own.trim();
  const read = transcript.trim();
  if (!mine || mine === read) return transcript;
  if (!read || mine.includes(read)) return own;
  return `${mine}\n\n${read}`;
}

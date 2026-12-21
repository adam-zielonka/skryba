const DIACRITICS = /[\u0300-\u036f]/g;

/** Sprowadza tekst do postaci porównywalnej: małe litery, bez polskich znaków. */
export function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(DIACRITICS, "").replace(/ł/g, "l");
}

export function countWords(text: string): number {
  const m = text.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu);
  return m ? m.length : 0;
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
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length <= max ? plain : `${plain.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * Utwór, w którym nigdy niczego nie było: bez tytułu, bez treści i bez wcześniejszych wersji.
 * Taki wpis powstaje od samego kliknięcia „nowy”; nie ma w nim nic do odzyskania.
 */
export function isBlankWork(work: { title: string; text: string; revisionCount: number; tags: string[] }): boolean {
  return !work.text.trim() && !work.title.trim() && work.revisionCount <= 1 && work.tags.length === 0;
}

/** Godzina w postaci GG:MM. */
export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export interface SearchHit {
  workId: string;
  /** Fragment tekstu wokół trafienia; puste przy trafieniu w sam tytuł. */
  snippet: string;
  inTitle: boolean;
}

/**
 * Wyszukiwanie w lokalnej kopii biblioteki. Każde słowo zapytania musi wystąpić
 * w tytule lub treści; wielkość liter i polskie znaki nie mają znaczenia.
 */
export function search(
  works: Iterable<{ id: string; title: string; text: string; trashed: boolean }>,
  query: string,
  limit = 50,
): SearchHit[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const work of works) {
    if (work.trashed) continue;
    const title = fold(work.title);
    const body = fold(work.text);
    if (!terms.every((t) => title.includes(t) || body.includes(t))) continue;
    const first = terms.map((t) => body.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
    let snippet = "";
    if (first !== undefined) {
      // fold() zachowuje długość dla polskich liter, więc indeksy pasują do oryginału
      const start = Math.max(0, first - 60);
      snippet = `${start > 0 ? "…" : ""}${work.text.slice(start, first + 100).replace(/\s+/g, " ")}…`;
    }
    hits.push({ workId: work.id, snippet, inTitle: terms.some((t) => title.includes(t)) });
    if (hits.length >= limit) break;
  }
  return hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle));
}

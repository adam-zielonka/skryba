import type { Library } from "../state.ts";
import type { SearchIndex } from "./engine.ts";

/** Fragment tekstu z biblioteki, podawany Claude jako materiał do odpowiedzi. */
export interface Passage {
  workId: string;
  title: string;
  shelf: string;
  date: string | null;
  text: string;
  /** Położenie fragmentu w treści tekstu. */
  from: number;
}

export interface PassageOptions {
  /** Zawężenie do zbiorów o tych nazwach. */
  shelves?: readonly string[] | null;
  /** Najwięcej fragmentów; domyślnie 12. */
  limit?: number;
  /** Łączny limit znaków we wszystkich fragmentach; domyślnie 18 000. */
  budget?: number;
}

/** Teksty krótsze niż tyle znaków idą w całości. */
const WHOLE = 1600;
const BEFORE = 500;
const AFTER = 900;
/** Jak daleko wolno przesunąć brzeg fragmentu, żeby wypadł na granicy akapitu albo zdania. */
const SNAP = 220;

/** Znaki składni wyszukiwarki: w zapytaniach układanych przez model mają być zwykłym odstępem. */
export function plainQuery(text: string): string {
  return text.replace(/["„”“:#*|()-]+/g, " ").replace(/\s+/g, " ").trim();
}

function window(text: string, at: number): [number, number] {
  if (text.length <= WHOLE) return [0, text.length];
  let from = Math.max(0, at - BEFORE);
  let to = Math.min(text.length, at + AFTER);
  if (from > 0) {
    const paragraph = text.indexOf("\n", from);
    const sentence = text.slice(from, from + SNAP).search(/[.!?…]\s/);
    if (paragraph >= 0 && paragraph - from < SNAP && paragraph < at) from = paragraph + 1;
    else if (sentence >= 0 && from + sentence + 2 <= at) from += sentence + 2;
  }
  if (to < text.length) {
    const paragraph = text.lastIndexOf("\n", to);
    const tail = text.slice(to - SNAP, to);
    const sentence = Math.max(tail.lastIndexOf(". "), tail.lastIndexOf("! "), tail.lastIndexOf("? "), tail.lastIndexOf(".\n"));
    if (paragraph > at && to - paragraph < SNAP) to = paragraph;
    else if (sentence >= 0) to = to - SNAP + sentence + 1;
  }
  return [from, to];
}

/**
 * Fragmenty biblioteki, które najlepiej pasują do zestawu zapytań. Każde zapytanie szuka
 * „po części słów”; teksty wskazane przez kilka zapytań albo wysoko na ich listach idą pierwsze.
 * Kosz i nieodłożone zapiski są pomijane.
 */
export function findPassages(index: SearchIndex, library: Library, queries: readonly string[], options: PassageOptions = {}): Passage[] {
  const scored = new Map<string, { workId: string; from: number; to: number; score: number }>();
  for (const query of queries) {
    const plain = plainQuery(query);
    if (!plain) continue;
    const out = index.search(plain, { match: "any", captures: false, shelves: options.shelves ?? null, limit: 8, snippets: 2 });
    out.hits.forEach((hit, rank) => {
      const work = library.works[hit.id];
      if (!work || hit.kind !== "work") return;
      const places = hit.snippets.length > 0 ? hit.snippets.map((snippet) => snippet.at) : [0];
      places.forEach((at, order) => {
        const [from, to] = window(work.text, at);
        if (to <= from) return;
        // Nakładające się okna tego samego tekstu to jeden fragment. Okno może spiąć dwa dotąd
        // osobne: wtedy i one stają się jednym, inaczej ten sam kawałek tekstu poszedłby dwa razy.
        const overlapping = [...scored].filter(([, other]) => other.workId === work.id && from < other.to && other.from < to);
        const gain = 1 / (10 + rank + order * 4);
        const first = overlapping[0]?.[1];
        if (first) {
          first.from = Math.min(first.from, from);
          first.to = Math.max(first.to, to);
          first.score += gain;
          for (const [key, other] of overlapping.slice(1)) {
            first.from = Math.min(first.from, other.from);
            first.to = Math.max(first.to, other.to);
            first.score += other.score;
            scored.delete(key);
          }
        } else {
          scored.set(`${work.id}:${from}`, { workId: work.id, from, to, score: gain });
        }
      });
    });
  }
  const passages: Passage[] = [];
  let budget = options.budget ?? 18_000;
  for (const entry of [...scored.values()].sort((a, b) => b.score - a.score)) {
    if (passages.length >= (options.limit ?? 12)) break;
    const work = library.works[entry.workId];
    if (!work) continue;
    const slice = work.text.slice(entry.from, entry.to);
    const text = slice.trim();
    if (!text || text.length > budget) continue;
    budget -= text.length;
    // Położenie dotyczy tego, co zostało po obcięciu odstępów: okno zaczyna się nieraz na końcu linii.
    const from = entry.from + slice.length - slice.trimStart().length;
    passages.push({ workId: work.id, title: work.title, shelf: work.shelf, date: work.date, text, from });
  }
  return passages;
}

/** Położenie cytatu w tekście; wybacza różnice w odstępach i końcach linii. -1, gdy cytatu nie ma. */
export function locateQuote(text: string, quote: string): number {
  const clean = quote.trim();
  if (!clean) return -1;
  const exact = text.indexOf(clean);
  if (exact >= 0) return exact;
  const pattern = clean
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  const found = new RegExp(pattern).exec(text);
  return found ? found.index : -1;
}

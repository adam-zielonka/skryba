import { MAX_TITLE, type Work } from "./state.ts";
import { tagCounts } from "./shelves.ts";
import { fold } from "./text.ts";

/**
 * Propozycja opisu tekstu od Claude: tytuł, streszczenie i etykiety. To zawsze tylko propozycja: aplikacja
 * pokazuje ją przy polach „Szczegółów tekstu”, a do biblioteki trafia dopiero to, co autor sam wybierze.
 */
export interface DetailsProposal {
  /** Tytuł w jednym wierszu; pusty, gdy Claude go nie podał. */
  title: string;
  /** Dwa–trzy zdania o tym, co jest w tekście. */
  synopsis: string;
  /** Najwyżej pięć etykiet, których tekst jeszcze nie ma; używane już w bibliotece w jej pisowni. */
  tags: string[];
}

/** Najwięcej etykiet w jednej propozycji. */
export const MAX_PROPOSED_TAGS = 5;
/** Tyle najczęstszych etykiet biblioteki idzie do Claude razem z tekstem. */
export const MAX_KNOWN_TAGS = 200;
/** Najdłuższa etykieta, jaką aplikacja przyjmie z propozycji; dłuższa to już zdanie, nie etykieta. */
export const MAX_PROPOSED_TAG = 60;
/** Najdłuższe streszczenie: tyle mieści pole w „Szczegółach tekstu”. */
export const MAX_SYNOPSIS = 2000;

/** Etykiety biblioteki podawane Claude z prośbą o propozycję: od najczęstszej, bez kosza. */
export function knownTags(works: Iterable<Work>, limit = MAX_KNOWN_TAGS): string[] {
  return tagCounts(works)
    .filter(({ tag }) => tag.trim() !== "" && tag.length <= MAX_PROPOSED_TAG)
    .slice(0, limit)
    .map(({ tag }) => tag);
}

/** Jedna linia bez nadmiarowych odstępów. */
const oneLine = (value: string) => value.split(/\s+/).filter(Boolean).join(" ");

const OPENING = new Set(["„", "\"", "«", "“", "'", "‚", "»"]);
const CLOSING = new Set(["”", "\"", "»", "“", "'", "’", "«"]);

/** Bez pojedynczej kropki na końcu; wielokropek zostaje. */
const withoutDot = (title: string) => (title.endsWith(".") && !title.endsWith("..") ? title.slice(0, -1).trimEnd() : title);

/** Tytuł bez cudzysłowu dookoła i bez kropki na końcu: model bywa nimi hojny, autor ich w tytułach nie stawia. */
function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  // Kropka bywa po cudzysłowie albo przed nim, więc schodzi przed zdjęciem cudzysłowu i po nim.
  let title = withoutDot(oneLine(value));
  if (title.length >= 2 && OPENING.has(title.charAt(0)) && CLOSING.has(title.charAt(title.length - 1))) title = withoutDot(title.slice(1, -1).trim());
  return title.length > MAX_TITLE ? title.slice(0, MAX_TITLE).trimEnd() : title;
}

function cleanSynopsis(value: unknown): string {
  if (typeof value !== "string") return "";
  // Streszczenie to jeden akapit: łamania wierszy stają się odstępami.
  const synopsis = oneLine(value);
  return synopsis.length > MAX_SYNOPSIS ? synopsis.slice(0, MAX_SYNOPSIS).trimEnd() : synopsis;
}

/**
 * Porządkuje odpowiedź modelu. Etykieta, którą biblioteka już zna, dostaje jej pisownię (wielkość liter
 * i polskie znaki nie różnią nazw), etykiety tego tekstu i powtórzenia odpadają, a przecinek, który w polu
 * etykiet rozdziela nazwy, staje się odstępem. `known` to etykiety biblioteki, `own` etykiety tekstu.
 */
export function cleanProposal(raw: { title?: unknown; synopsis?: unknown; tags?: unknown }, known: readonly string[], own: readonly string[]): DetailsProposal {
  const spelling = new Map<string, string>();
  for (const tag of known) if (!spelling.has(fold(tag))) spelling.set(fold(tag), tag);
  const seen = new Set(own.map((tag) => fold(tag.trim())));
  const tags: string[] = [];
  for (const entry of Array.isArray(raw.tags) ? raw.tags : []) {
    if (tags.length >= MAX_PROPOSED_TAGS) break;
    if (typeof entry !== "string") continue;
    let tag = oneLine(entry.split(",").join(" "));
    // Znak # przed nazwą to zapis z wyszukiwarki, nie część etykiety.
    let start = 0;
    while (start < tag.length && (tag.charAt(start) === "#" || tag.charAt(start) === " ")) start++;
    tag = tag.slice(start);
    if (!tag || tag.length > MAX_PROPOSED_TAG) continue;
    const key = fold(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(spelling.get(key) ?? tag);
  }
  return { title: cleanTitle(raw.title), synopsis: cleanSynopsis(raw.synopsis), tags };
}

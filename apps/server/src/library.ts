import { type Library, type LibraryAnswer, type LibrarySource, type SearchIndex, findPassages, locateQuote } from "@skryba/core";
import type { Ai } from "./ai.ts";

/**
 * Pytanie do całej biblioteki. Claude nie dostaje wszystkich tekstów: najpierw podpowiada,
 * jakimi słowami szukać, potem lokalna wyszukiwarka wybiera fragmenty, a odpowiedź powstaje
 * tylko z nich i wskazuje miejsca, do których da się przejść.
 */
export async function askLibrary(ai: Ai, index: SearchIndex, library: () => Library, question: string, shelves: string[] | null): Promise<LibraryAnswer> {
  const queries = await ai.libraryQueries(question);
  const current = library();
  index.sync(current);
  const passages = findPassages(index, current, [question, ...queries], { shelves });
  if (passages.length === 0) {
    return {
      answer: "W bibliotece nie ma tekstów, które pasowałyby do tego pytania. Spróbuj innych słów albo zdejmij zawężenie do zbioru.",
      sources: [],
      queries,
    };
  }
  const reply = await ai.libraryAnswer(question, passages);
  const sources: LibrarySource[] = [];
  for (const source of reply.sources) {
    const passage = passages[source.fragment - 1];
    const work = passage ? current.works[passage.workId] : undefined;
    if (!passage || !work) continue;
    const at = locateQuote(work.text, source.quote);
    // Cytat, którego nie ma w tekście, nie jest cytatem: zostaje samo wskazanie fragmentu.
    const quote = at >= 0 ? source.quote.trim() : "";
    if (sources.some((other) => other.workId === work.id && other.quote === quote)) continue;
    sources.push({ workId: work.id, title: work.title, shelf: work.shelf, date: work.date, quote, at: at >= 0 ? at : passage.from });
  }
  // Numery fragmentów znaczą coś tylko w rozmowie z Claude; autor widzi tytuły i cytaty.
  const answer = reply.answer.replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "").trim();
  return { answer, sources, queries };
}

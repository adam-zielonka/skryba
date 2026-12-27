import { LIBRARY_CONVERSATION_LIMITS, type Library, type LibraryAnswer, type LibraryExchange, type LibrarySource, type SearchIndex, bareQuote, conversationWindow, findPassages, locateQuote } from "@skryba/core";
import type { Ai } from "./ai.ts";

/**
 * Pytanie do całej biblioteki. Claude nie dostaje wszystkich tekstów: najpierw podpowiada,
 * jakimi słowami szukać, potem lokalna wyszukiwarka wybiera fragmenty, a odpowiedź powstaje
 * tylko z nich i wskazuje miejsca, do których da się przejść.
 *
 * Dopytanie (`history`) przechodzi tę samą drogę. Słowa do szukania Claude układa, widząc wcześniejsze pytania
 * i odpowiedzi, bo „a co z drugim rozdziałem?” samo niczego nie znajdzie. Do nowych trafień dochodzą fragmenty
 * spod miejsc, na które wskazała poprzednia odpowiedź: urządzenie przysyła tylko te miejsca, a treść serwer
 * bierze z biblioteki. Nadal idą wyłącznie fragmenty wybrane przez wyszukiwarkę, nigdy cała biblioteka.
 */
export async function askLibrary(ai: Ai, index: SearchIndex, library: () => Library, question: string, shelves: string[] | null, history: readonly LibraryExchange[] = []): Promise<LibraryAnswer> {
  const earlier = conversationWindow(history, LIBRARY_CONVERSATION_LIMITS).kept;
  const queries = await ai.libraryQueries(question, earlier);
  const current = library();
  index.sync(current);
  const passages = findPassages(index, current, [question, ...queries], { shelves, carry: earlier.at(-1)?.sources ?? [] });
  if (passages.length === 0) {
    return {
      answer: "W bibliotece nie ma tekstów, które pasowałyby do tego pytania. Spróbuj innych słów albo zdejmij zawężenie do zbioru.",
      sources: [],
      queries,
      earlier: earlier.length,
    };
  }
  const reply = await ai.libraryAnswer(question, passages, earlier);
  const sources: LibrarySource[] = [];
  for (const source of reply.sources) {
    const passage = passages[source.fragment - 1];
    const work = passage ? current.works[passage.workId] : undefined;
    if (!passage || !work) continue;
    // Claude czytał fragment, więc cytat wskazuje miejsce w nim: to samo zdanie może stać w tekście
    // także wcześniej. Dopiero gdy we fragmencie go nie ma, liczy się cały tekst.
    const cited = bareQuote(work.text, source.quote);
    const within = locateQuote(passage.text, cited);
    const found = within >= 0 ? passage.from + within : locateQuote(work.text, cited);
    // Cytat, którego nie ma w tekście, nie jest cytatem: zostaje samo wskazanie fragmentu.
    const quote = found >= 0 ? cited.trim() : "";
    const at = found >= 0 ? found : passage.from;
    // Bez cytatu źródła odróżnia tylko miejsce: dwa fragmenty jednego tekstu to dwa źródła.
    if (sources.some((other) => other.workId === work.id && other.quote === quote && (quote !== "" || other.at === at))) continue;
    sources.push({ workId: work.id, title: work.title, shelf: work.shelf, date: work.date, quote, at });
  }
  // Numery fragmentów znaczą coś tylko w rozmowie z Claude; autor widzi tytuły i cytaty.
  const answer = reply.answer.replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "").trim();
  return { answer, sources, queries, earlier: earlier.length };
}

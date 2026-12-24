import assert from "node:assert/strict";
import { test } from "node:test";
import { type Exchange, LIBRARY_CONVERSATION_LIMITS, type Library, type LibraryExchange, type Passage, SearchIndex, type Work, emptyLibrary } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import { askLibrary } from "../src/library.ts";

function work(id: string, title: string, text: string): Work {
  return {
    id,
    title,
    shelf: "Dziennik",
    date: null,
    tags: [],
    text,
    headRevisionId: `${id}-1`,
    revisionCount: 1,
    createdAt: "2026-01-10T08:00:00.000Z",
    updatedAt: "2026-01-10T08:00:00.000Z",
    trashed: false,
  };
}

const library = (works: Work[]): Library => ({ ...emptyLibrary(), works: Object.fromEntries(works.map((entry) => [entry.id, entry])) });

/** Claude na niby: źródła układa test z fragmentów, które serwer dla niego wybrał. */
function fakeAi(sources: (passages: Passage[]) => { fragment: number; quote: string }[]): { ai: Ai; seen: Passage[] } {
  const seen: Passage[] = [];
  const ai = {
    libraryQueries: async () => [],
    libraryAnswer: async (_question: string, passages: Passage[]) => {
      seen.push(...passages);
      return { answer: "Odpowiedź z fragmentów.", sources: sources(passages) };
    },
  } as unknown as Ai;
  return { ai, seen };
}

const FILLER = "Padało i wiało przez cały dzień, a w porcie nic się nie działo. ";

test("pytanie do biblioteki: cytat prowadzi w miejsce we fragmencie, który czytał Claude, nie do pierwszego takiego zdania w tekście", async () => {
  const text = `Morze było spokojne. ${FILLER.repeat(40)}Wieczorem przypłynął kuter. Morze było spokojne. Latarnik zapalił światło.\n\n${FILLER.repeat(40)}`;
  const lib = library([work("dziennik", "Wpis", text)]);
  const { ai, seen } = fakeAi(() => [
    { fragment: 1, quote: "Morze było spokojne." },
    // zdanie spoza fragmentu, ale z tego tekstu: znajduje się w całej treści
    { fragment: 1, quote: "Morze było spokojne. Padało i wiało" },
  ]);
  const reply = await askLibrary(ai, new SearchIndex(), () => lib, "kuter latarnik", null);

  const passage = seen[0];
  assert.ok(passage && passage.from > 0, "fragment nie zaczyna się na początku tekstu");
  const inside = text.indexOf("Morze było spokojne.", passage.from);
  assert.ok(inside > 0 && inside < passage.from + passage.text.length);
  assert.deepEqual(
    reply.sources.map((source) => [source.quote, source.at]),
    [
      ["Morze było spokojne.", inside],
      ["Morze było spokojne. Padało i wiało", 0],
    ],
  );
});

test("pytanie do biblioteki: dwa fragmenty jednego tekstu bez dosłownego cytatu to dwa źródła", async () => {
  const text = `${FILLER.repeat(15)}Rano przypłynął kuter z pocztą. ${FILLER.repeat(30)}Wieczorem kuter odpłynął bez listów. ${FILLER.repeat(15)}`;
  const lib = library([work("dziennik", "Wpis", text)]);
  const { ai, seen } = fakeAi(() => [
    { fragment: 1, quote: "kuter przywiózł pocztę rano" },
    { fragment: 2, quote: "wieczorem kutra już nie było" },
    // ten sam fragment wskazany drugi raz bez cytatu niczego nie dodaje
    { fragment: 2, quote: "kuter wypłynął" },
  ]);
  const reply = await askLibrary(ai, new SearchIndex(), () => lib, "kuter", null);

  assert.equal(seen.length, 2, "dwa odległe miejsca tego samego tekstu");
  assert.deepEqual(
    reply.sources.map((source) => [source.workId, source.quote, source.at]),
    [
      ["dziennik", "", seen[0]?.from],
      ["dziennik", "", seen[1]?.from],
    ],
  );
  // wskazanie fragmentu trafia w jego pierwszy znak
  for (const [n, source] of reply.sources.entries()) assert.equal(text.slice(source.at, source.at + 30), seen[n]?.text.slice(0, 30));
});

/** Claude na niby dla rozmowy: zapamiętuje, co dostał w każdym z dwóch kroków, i szuka słów podanych przez test. */
function talkingAi(queries: string[], sources: (passages: Passage[]) => { fragment: number; quote: string }[] = () => []) {
  const asked: { question: string; history: Exchange[] }[] = [];
  const answered: { question: string; passages: Passage[]; history: Exchange[] }[] = [];
  const ai = {
    libraryQueries: async (question: string, history: Exchange[] = []) => {
      asked.push({ question, history: [...history] });
      return queries;
    },
    libraryAnswer: async (question: string, passages: Passage[], history: Exchange[] = []) => {
      answered.push({ question, passages, history: [...history] });
      return { answer: "Odpowiedź z fragmentów.", sources: sources(passages) };
    },
  } as unknown as Ai;
  return { ai, asked, answered };
}

test("dopytanie: słowa do szukania powstają z rozmowy, a fragmenty wskazane poprzednio idą razem z nowymi", async () => {
  const sea = `${FILLER.repeat(30)}Wieczorem przypłynął kuter z pocztą i latarnik zszedł na brzeg.\n\n${FILLER.repeat(30)}`;
  const other = { ...work("list", "List do siostry", "Droga siostro, piszę z wyspy o tym, jak Helena naprawia zegary."), shelf: "Listy" };
  const lib = library([work("dziennik", "Wpis z lipca", sea), other, work("sen", "Sen", "Śnił mi się żółw z latarnią na grzbiecie.")]);
  const { ai, asked, answered } = talkingAi(["Helena zegary"], (passages) => passages.map((_, index) => ({ fragment: index + 1, quote: "" })));
  const at = sea.indexOf("Wieczorem przypłynął kuter");
  const history: LibraryExchange[] = [{ question: "Kiedy przypłynął kuter?", answer: "We wpisie z lipca: wieczorem.", sources: [{ workId: "dziennik", at }] }];

  const reply = await askLibrary(ai, new SearchIndex(), () => lib, "A co wtedy robiła Helena?", null, history);

  // Krok pierwszy dostaje rozmowę (bierze z niej pytania i odpowiedzi: co naprawdę idzie do Claude, sprawdza talk.test.ts).
  assert.deepEqual(asked, [{ question: "A co wtedy robiła Helena?", history: [{ question: "Kiedy przypłynął kuter?", answer: "We wpisie z lipca: wieczorem.", sources: [{ workId: "dziennik", at }] }] }]);
  // Krok drugi dostaje fragment spod poprzedniego źródła (nowe słowa go nie znajdują) i to, co znalazły nowe słowa.
  assert.deepEqual(answered[0]?.passages.map((passage) => passage.workId), ["dziennik", "list"]);
  assert.match(answered[0]?.passages[0]?.text ?? "", /przypłynął kuter z pocztą/);
  assert.ok((answered[0]?.passages[0]?.text.length ?? 0) < 1700, "fragment, nie cały tekst");
  assert.equal(answered[0]?.history.length, 1);
  assert.equal(reply.earlier, 1);
  assert.deepEqual(reply.sources.map((source) => source.workId), ["dziennik", "list"]);

  // Zawężenie do zbioru obowiązuje także to, co niesie rozmowa.
  await askLibrary(ai, new SearchIndex(), () => lib, "A co wtedy robiła Helena?", ["Listy"], history);
  assert.deepEqual(answered[1]?.passages.map((passage) => passage.workId), ["list"]);

  // Tekst, na który wskazywała odpowiedź, trafił tymczasem do kosza albo zniknął: rozmowa idzie dalej bez niego.
  const trashed = library([{ ...work("dziennik", "Wpis z lipca", sea), trashed: true }, other]);
  await askLibrary(ai, new SearchIndex(), () => trashed, "A co wtedy robiła Helena?", null, [...history, { question: "A potem?", answer: "Nic.", sources: [{ workId: "nie-ma", at: 0 }, { workId: "dziennik", at }] }]);
  assert.deepEqual(answered[2]?.passages.map((passage) => passage.workId), ["list"]);
});

test("dopytanie, do którego nic się nie znalazło, nie idzie do Claude drugi raz", async () => {
  const lib = library([work("sen", "Sen", "Śnił mi się żółw z latarnią na grzbiecie.")]);
  const { ai, asked, answered } = talkingAi(["wieloryb"]);
  const reply = await askLibrary(ai, new SearchIndex(), () => lib, "A wieloryb?", null, [{ question: "Co mi się śniło?", answer: "Żółw.", sources: [{ workId: "sen", at: 0 }] }]);
  // Poprzednie źródło jest materiałem także wtedy, gdy nowe słowa nic nie znajdują.
  assert.equal(answered.length, 1);
  assert.deepEqual(answered[0]?.passages.map((passage) => passage.workId), ["sen"]);
  assert.equal(reply.earlier, 1);

  const none = await askLibrary(ai, new SearchIndex(), () => lib, "A wieloryb?", null, [{ question: "Czy był śnieg?", answer: "Nie ma takich tekstów.", sources: [] }]);
  assert.equal(asked.length, 2);
  assert.equal(answered.length, 1, "bez fragmentów nie ma drugiego wywołania");
  assert.match(none.answer, /nie ma tekstów, które pasowałyby do tego pytania/);
  assert.deepEqual([none.sources, none.earlier], [[], 1]);
});

test("bardzo długa rozmowa z biblioteką: do Claude idą tylko ostatnie wymiany, a fragmenty niesie ostatnia", async () => {
  const lib = library([work("sen", "Sen", "Śnił mi się żółw z latarnią na grzbiecie."), work("list", "List", "Droga siostro, piszę z wyspy.")]);
  const { ai, asked, answered } = talkingAi([]);
  const history: LibraryExchange[] = Array.from({ length: LIBRARY_CONVERSATION_LIMITS.turns + 4 }, (_, n) => ({
    question: `Pytanie ${n + 1}?`,
    answer: `Odpowiedź ${n + 1}.`,
    sources: [{ workId: n === LIBRARY_CONVERSATION_LIMITS.turns + 3 ? "list" : "sen", at: 0 }],
  }));
  const reply = await askLibrary(ai, new SearchIndex(), () => lib, "I co dalej?", null, history);
  assert.equal(reply.earlier, LIBRARY_CONVERSATION_LIMITS.turns);
  assert.deepEqual(asked[0]?.history.map((exchange) => exchange.question), history.slice(4).map((exchange) => exchange.question));
  assert.deepEqual(answered[0]?.history.map((exchange) => exchange.question), history.slice(4).map((exchange) => exchange.question));
  // Tylko źródła ostatniej odpowiedzi: starsze wątki nie dokładają tekstów do każdego następnego pytania.
  assert.deepEqual(answered[0]?.passages.map((passage) => passage.workId), ["list"]);
});

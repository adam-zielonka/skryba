import assert from "node:assert/strict";
import { test } from "node:test";
import { type Library, type Passage, SearchIndex, type Work, emptyLibrary } from "@skryba/core";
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

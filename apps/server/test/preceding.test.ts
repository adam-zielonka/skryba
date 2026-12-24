import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type CoherenceResult, type Work, precedingChapters } from "@skryba/core";
import { AiError } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { createApp } from "../src/http.ts";
import { type Asked, REFUSED, callsByKind, withClaude } from "./claude.ts";

const BOOK = "Latarnia";
const REPLY = { summary: "Rozdział trzyma się poprzednich.", findings: [{ quote: "Na górze ktoś już był", issue: "W rozdziale drugim wieża była zamknięta.", suggestion: "Uzgodnij, kto miał klucz.", severity: "sprzeczność" }] };

let counter = 0;
const event = (type: string, payload: object): AnyDraftEvent => ({ id: `pr-${++counter}`, at: new Date(Date.UTC(2026, 11, 21, 10, 0, counter)).toISOString(), device: "test", type, payload }) as AnyDraftEvent;
const book = () => event("shelf.set", { shelf: BOOK, kind: "book" });
const chapter = (workId: string, text: string, extra: object = {}): AnyDraftEvent =>
  event("work.created", { workId, revisionId: `${workId}-1`, title: `Rozdział ${workId}`, shelf: BOOK, date: null, text, origin: "editor", ...extra });
const synopsis = (workId: string, text: string) => event("work.updated", { workId, synopsis: text });

/** Bloki poleceń ze znacznikiem pamięci podręcznej, po numerach. */
const marked = (asked: Asked | undefined) => (asked?.system ?? []).flatMap((block, index) => (block.cache_control ? [index] : []));
const post = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const lastLine = async (response: Response) => JSON.parse((await response.text()).trim().split("\n").at(-1) ?? "null") as CoherenceResult & { error?: string; status?: number };

test("spójność rozdziału książki: wcześniejsze rozdziały idą osobnymi blokami, a kolejne wywołanie zaczyna się od tych samych", async () => {
  await withClaude(REPLY, async ({ ai, engine, requests }) => {
    engine.dispatch([book(), chapter("a", "Latarnik przypłynął w marcu."), chapter("b", "Wieża była zamknięta na klucz."), chapter("c", "Na górze ktoś już był."), chapter("d", "Rano mgła zeszła.")], true);
    const works = engine.state.works;
    const third = await ai.coherence(works.c as Work, "Na górze ktoś już był. Latarnik stanął.", null, [], precedingChapters(engine.state, "c"));
    assert.deepEqual(third, REPLY);

    const first = requests[0];
    assert.equal(first?.system.length, 4);
    assert.match(first?.system[0]?.text ?? "", /^Jesteś redaktorem czytającym tekst literacki pod kątem sensu i spójności\. Autor pisze prozę\./);
    assert.match(first?.system[1]?.text ?? "", /^Oceniany tekst jest rozdziałem książki\. Poniżej wcześniejsze rozdziały w kolejności książki/);
    assert.match(first?.system[1]?.text ?? "", /brak szczegółu w streszczeniu nie jest sprzecznością\.$/);
    assert.equal(first?.system[2]?.text, '<rozdział numer="1" tytuł="Rozdział a" postać="całość">\nLatarnik przypłynął w marcu.\n</rozdział>');
    assert.equal(first?.system[3]?.text, '<rozdział numer="2" tytuł="Rozdział b" postać="całość">\nWieża była zamknięta na klucz.\n</rozdział>');
    // Znacznik pamięci podręcznej stoi na ostatnim bloku tła; sam rozdział go nie ma.
    assert.deepEqual(marked(first), [3]);
    assert.deepEqual(first?.messages, [
      {
        role: "user",
        content: [
          { type: "text", text: "Tytuł: Rozdział c\nTo rozdział 3 książki.\n\n<utwór-oceniany>\nNa górze ktoś już był. Latarnik stanął.\n</utwór-oceniany>" },
          { type: "text", text: "Oceń cały rozdział: czy trzyma się sam w sobie i czy zgadza się z wcześniejszymi rozdziałami." },
        ],
      },
    ]);

    // Następny rozdział serii: te same bloki co poprzednio i jeden nowy na końcu, ze znacznikiem.
    await ai.coherence(works.d as Work, (works.d as Work).text, null, [], precedingChapters(engine.state, "d"));
    const second = requests[1];
    assert.deepEqual(second?.system.slice(0, 4).map((block) => block.text), first?.system.map((block) => block.text));
    assert.equal(second?.system[4]?.text, '<rozdział numer="3" tytuł="Rozdział c" postać="całość">\nNa górze ktoś już był.\n</rozdział>');
    assert.deepEqual(marked(second), [4]);
    assert.match(second?.messages[0]?.content[0]?.text ?? "", /^Tytuł: Rozdział d\nTo rozdział 4 książki\.\n\n<utwór-oceniany>\nRano mgła zeszła\.\n<\/utwór-oceniany>$/);

    // Pierwszy rozdział nie ma tła: zostają same polecenia, a Claude wie, że nic przed nim nie stoi.
    await ai.coherence(works.a as Work, (works.a as Work).text, null, [], precedingChapters(engine.state, "a"));
    assert.equal(requests[2]?.system.length, 1);
    assert.deepEqual(marked(requests[2]), []);
    assert.match(requests[2]?.messages[0]?.content[0]?.text ?? "", /^Tytuł: Rozdział a\nTo rozdział 1 książki\.\n\n<utwór-oceniany>/);
    assert.equal(requests[2]?.messages[0]?.content[0]?.cache_control, undefined);

    // Każde wywołanie zostawia ślad zużycia przy swoim rozdziale.
    assert.deepEqual(callsByKind(engine), { spójność: 3 });
  });
});

test("spójność rozdziału książki: streszczenie jest podpisane, a o rozdziałach spoza tła Claude dowiaduje się przy samym rozdziale", async () => {
  await withClaude(REPLY, async ({ ai, engine, requests }) => {
    engine.dispatch([book(), chapter("a", "Pierwszy. ".repeat(20)), chapter("b", "Drugi. ".repeat(20)), chapter("c", "Trzeci. ".repeat(20)), chapter("d", "Czwarty."), synopsis("a", "Latarnik przypływa na wyspę.")], true);
    // Limit tła tak mały, że mieści się tylko rozdział trzeci: pierwszy idzie streszczeniem, drugi wypada.
    const context = precedingChapters(engine.state, "d", 200);
    await ai.coherence(engine.state.works.d as Work, "Czwarty.", null, [], context);
    assert.deepEqual(requests[0]?.system.slice(2).map((block) => block.text.split("\n")[0]), ['<rozdział numer="1" tytuł="Rozdział a" postać="streszczenie">', '<rozdział numer="3" tytuł="Rozdział c" postać="całość">']);
    assert.equal(requests[0]?.system[2]?.text, '<rozdział numer="1" tytuł="Rozdział a" postać="streszczenie">\nLatarnik przypływa na wyspę.\n</rozdział>');
    assert.equal(
      requests[0]?.messages[0]?.content[0]?.text,
      "Tytuł: Rozdział d\nTo rozdział 4 książki.\nW tle brakuje wcześniejszych rozdziałów o numerach: 2 (nie zmieściły się, a autor nie napisał ich streszczeń). To, czego czytelnik dowiedział się w nich, nie jest luką ocenianego rozdziału.\n\n<utwór-oceniany>\nCzwarty.\n</utwór-oceniany>",
    );

    // Nic się nie zmieściło: bez bloków tła, ale z wiadomością o brakujących rozdziałach.
    await ai.coherence(engine.state.works.c as Work, "Trzeci.", null, [], precedingChapters(engine.state, "c", 10));
    assert.equal(requests[1]?.system.length, 1);
    assert.match(requests[1]?.messages[0]?.content[0]?.text ?? "", /W tle brakuje wcześniejszych rozdziałów o numerach: 1, 2 /);
  });
});

test("spójność rozdziału długiej książki: najwyżej trzy znaczniki w tle, rozstawione tak, żeby sięgały do wcześniejszego zapisu", async () => {
  await withClaude(REPLY, async ({ ai, engine, requests }) => {
    const ids = Array.from({ length: 46 }, (_, index) => `r${String(index + 1).padStart(2, "0")}`);
    engine.dispatch([book(), ...ids.map((id) => chapter(id, `Treść rozdziału ${id}.`))], true);
    await ai.coherence(engine.state.works.r46 as Work, "Ostatni.", null, [], precedingChapters(engine.state, "r46"));
    // Polecenia, wstęp i 45 bloków rozdziałów (numery 2–46): znacznik na ostatnim i co 18 bloków wstecz.
    assert.equal(requests[0]?.system.length, 47);
    assert.deepEqual(marked(requests[0]), [10, 28, 46]);
    assert.equal(requests[0]?.messages[0]?.content.filter((block) => block.cache_control).length, 0);

    // Krótkie tło: jeden znacznik, na ostatnim bloku.
    await ai.coherence(engine.state.works.r05 as Work, "Piąty.", null, [], precedingChapters(engine.state, "r05"));
    assert.deepEqual(marked(requests[1]), [5]);
    await ai.coherence(engine.state.works.r25 as Work, "Dwudziesty piąty.", null, [], precedingChapters(engine.state, "r25"));
    assert.deepEqual(marked(requests[2]), [7, 25]);
  });
});

test("spójność bez tła rozdziałów zostaje, jaka była: teksty ze zbioru w jednym bloku, oceniany tekst ze znacznikiem", async () => {
  await withClaude(REPLY, async ({ ai, engine, requests }) => {
    engine.dispatch([chapter("a", "Pierwszy.", { shelf: "Opowiadania", date: "2026-03-01" }), chapter("b", "Drugi.", { shelf: "Opowiadania" })], true);
    const works = engine.state.works;
    await ai.coherence(works.b as Work, "Drugi.", null, [works.a as Work]);
    assert.equal(requests[0]?.system.length, 2);
    assert.equal(requests[0]?.system[1]?.text, 'Inne teksty autora z tej samej półki — tło, z którym oceniany tekst powinien się zgadzać:\n\n<utwór tytuł="Rozdział a" data="2026-03-01">\nPierwszy.\n</utwór>');
    assert.deepEqual(marked(requests[0]), [1]);
    assert.deepEqual(requests[0]?.messages[0]?.content, [
      { type: "text", text: "Tytuł: Rozdział b\n\n<utwór-oceniany>\nDrugi.\n</utwór-oceniany>", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Oceń cały utwór." },
    ]);
    await ai.coherence(works.b as Work, "Drugi.", "Drugi.", []);
    assert.equal(requests[1]?.system.length, 1);
    assert.equal(requests[1]?.messages[0]?.content[1]?.text, "Oceń zaznaczony fragment na tle całego utworu.\n\n<fragment>\nDrugi.\n</fragment>");
  });
});

test("wejście spójności z tłem rozdziałów: serwer liczy tło sam i mówi w odpowiedzi, co poszło", async () => {
  await withClaude(REPLY, async ({ ai, engine, store, requests }) => {
    const app = createApp({ engine, store, ai, captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor, verify: async () => "autor", webDir: null });
    engine.dispatch(
      [
        book(),
        chapter("a", "Latarnik przypłynął w marcu."),
        chapter("b", "Wieża była zamknięta na klucz."),
        chapter("c", "Na górze ktoś już był."),
        chapter("n", "Notatka o latarni."),
        event("work.updated", { workId: "n", role: "note" }),
        chapter("o1", "Pierwsze opowiadanie.", { shelf: "Opowiadania" }),
        chapter("o2", "Drugie opowiadanie.", { shelf: "Opowiadania" }),
      ],
      true,
    );
    const before = engine.state.works;

    // Treść z urządzenia jest oceniana, tło pochodzi z biblioteki serwera.
    const third = await app.request("/api/ai/coherence", post({ workId: "c", text: "Na górze ktoś już był. Stanął.", focus: null, withShelf: false, preceding: true }));
    assert.equal(third.status, 200);
    assert.deepEqual(await lastLine(third), { ...REPLY, context: { whole: 2, synopses: 0, omitted: 0 } });
    assert.deepEqual(requests[0]?.system.slice(2).map((block) => block.text.split("\n")[1]), ["Latarnik przypłynął w marcu.", "Wieża była zamknięta na klucz."]);
    assert.match(requests[0]?.messages[0]?.content[0]?.text ?? "", /<utwór-oceniany>\nNa górze ktoś już był\. Stanął\.\n<\/utwór-oceniany>$/);

    // Pierwszy rozdział: tło jest puste i odpowiedź mówi to liczbami, a nie milczeniem.
    assert.deepEqual((await lastLine(await app.request("/api/ai/coherence", post({ workId: "a", preceding: true })))).context, { whole: 0, synopses: 0, omitted: 0 });

    // Razem z „całym zbiorem”: tło rozdziałów wygrywa, bo zbiór książki to te same rozdziały bez kolejności.
    await (await app.request("/api/ai/coherence", post({ workId: "b", withShelf: true, preceding: true }))).text();
    assert.deepEqual(requests[2]?.system.slice(2).map((block) => block.text.split("\n")[0]), ['<rozdział numer="1" tytuł="Rozdział a" postać="całość">']);

    // Notatka książki i tekst spoza książki nie są rozdziałami: odpowiedź nie ma pola tła, a „cały zbiór” działa jak dotąd.
    const note = await lastLine(await app.request("/api/ai/coherence", post({ workId: "n", preceding: true })));
    assert.equal("context" in note, false);
    assert.equal(requests[3]?.system.length, 1);
    const story = await lastLine(await app.request("/api/ai/coherence", post({ workId: "o2", withShelf: true, preceding: true })));
    assert.equal("context" in story, false);
    assert.match(requests[4]?.system[1]?.text ?? "", /^Inne teksty autora z tej samej półki/);

    // Tylko dosłowne `true` włącza tło rozdziałów; bez pola wszystko jest jak dawniej.
    const loose = await lastLine(await app.request("/api/ai/coherence", post({ workId: "c", preceding: "tak" })));
    assert.equal("context" in loose, false);
    assert.equal(requests[5]?.system.length, 1);
    const plain = await lastLine(await app.request("/api/ai/coherence", post({ workId: "c" })));
    assert.deepEqual(plain, REPLY);
    assert.deepEqual(requests[6]?.messages[0]?.content[0]?.cache_control, { type: "ephemeral" });

    // Sprawdzanie niczego w tekstach nie zmienia, a każde wywołanie zostawia ślad zużycia.
    assert.equal(engine.state.works, before);
    assert.deepEqual(callsByKind(engine), { spójność: 7 });
  });
});

test("wejście spójności z tłem rozdziałów: odmowa Claude wraca zrozumiałym komunikatem, a złe żądanie nie dochodzi do Claude", async () => {
  await withClaude(REFUSED, async ({ ai, engine, store, requests }) => {
    const app = createApp({ engine, store, ai, captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor, verify: async () => "autor", webDir: null });
    engine.dispatch([book(), chapter("a", "Pierwszy."), chapter("b", "Drugi."), chapter("p", "  ")], true);
    const refused = await app.request("/api/ai/coherence", post({ workId: "b", preceding: true }));
    assert.equal(refused.status, 200);
    assert.deepEqual(await lastLine(refused), { error: "Claude odmówił przetworzenia tego fragmentu.", status: 422 });
    await assert.rejects(ai.coherence(engine.state.works.b as Work, "Drugi.", null, [], precedingChapters(engine.state, "b")), (error: unknown) => error instanceof AiError && error.status === 422);
    assert.equal(requests.length, 2);
    assert.equal((await app.request("/api/ai/coherence", post({ workId: "nie-ma", preceding: true }))).status, 404);
    assert.equal((await app.request("/api/ai/coherence", post({ workId: "p", preceding: true }))).status, 400);
    assert.equal((await app.request("/api/ai/coherence", post({ workId: "b", text: "x".repeat(2_000_001), preceding: true }))).status, 413);
    const foreign = await app.request("/api/ai/coherence", { ...post({ workId: "b", preceding: true }), headers: { "Content-Type": "application/json", Origin: "https://obca.example", "Sec-Fetch-Site": "cross-site" } });
    assert.equal(foreign.status, 403);
    assert.equal(requests.length, 2, "odrzucone żądania nie doszły do Claude");
  });
});

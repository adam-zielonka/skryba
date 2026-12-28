import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { type AnyDraftEvent, CONVERSATION_LIMITS, type Exchange, KEPT_ANSWER_SOURCE, MAX_LIBRARY_QUESTION, MAX_QUESTION, type Passage, SearchIndex } from "@skryba/core";
import { type Ai, AiError } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { askLibrary } from "../src/library.ts";
import { Store } from "../src/store.ts";
import { BROKEN, REFUSED, callsByKind, said, withClaude } from "./claude.ts";
import { tempDir } from "./tmp.ts";

const TEXT = "Latarnik wspinał się po schodach wolno, licząc stopnie. Na górze ktoś już był.";
const created = (workId: string, text: string, extra: object = {}): AnyDraftEvent =>
  ({ id: `e-${workId}`, at: "2026-12-21T10:00:00.000Z", device: "test", type: "work.created", payload: { workId, revisionId: `${workId}-1`, title: "Latarnik", shelf: "Opowiadania", date: null, text, origin: "editor", ...extra } }) as AnyDraftEvent;

const exchange = (n: number): Exchange => ({ question: `Pytanie ${n}?`, answer: `Odpowiedź ${n}.` });

test("pytanie o tekst: pierwsze idzie z samym tekstem, dopytanie niesie wcześniejszą rozmowę i obecną treść", async () => {
  await withClaude((_asked, index) => ({ answer: `Odpowiedź numer ${index + 1}.` }), async ({ ai, engine, requests }) => {
    assert.deepEqual(engine.dispatch([created("latarnik", TEXT)], true).rejected, []);
    const work = engine.state.works.latarnik;
    assert.ok(work);

    const first = await ai.ask(work, TEXT, "Kto czeka na górze?");
    assert.deepEqual(first, { answer: "Odpowiedź numer 1.", earlier: 0 });
    assert.equal(requests[0]?.messages.length, 1);
    const opening = requests[0]?.messages[0];
    assert.equal(opening?.role, "user");
    assert.match(opening?.content[0]?.text ?? "", /^Tytuł: Latarnik\n\n<utwór>\nLatarnik wspinał się/);
    assert.deepEqual(opening?.content[0]?.cache_control, { type: "ephemeral" });
    assert.deepEqual(opening?.content[1], { type: "text", text: "Kto czeka na górze?" });

    // Autor zmienił tekst i dopytuje: Claude dostaje obecną treść, a rozmowę jako kolejne wiadomości.
    const changed = `${TEXT} Dziewczynka w żółtym płaszczu.`;
    const history = [
      { question: "Kto czeka na górze?", answer: "Odpowiedź numer 1." },
      { question: "A skąd to wiadomo?", answer: "Z ostatniego zdania." },
    ];
    const next = await ai.ask(work, changed, "Co z płaszczem?", history);
    assert.deepEqual(next, { answer: "Odpowiedź numer 2.", earlier: 2 });
    const sent = requests[1]?.messages ?? [];
    assert.deepEqual(sent.map((message) => message.role), ["user", "assistant", "user", "assistant", "user"]);
    assert.match(sent[0]?.content[0]?.text ?? "", /Dziewczynka w żółtym płaszczu\.\n<\/utwór>$/);
    assert.equal(sent[0]?.content[1]?.text, "Kto czeka na górze?");
    assert.deepEqual(JSON.parse(said(sent[1])), { answer: "Odpowiedź numer 1." });
    assert.equal(said(sent[2]), "A skąd to wiadomo?");
    assert.deepEqual(JSON.parse(said(sent[3])), { answer: "Z ostatniego zdania." });
    assert.deepEqual(sent[4]?.content, [{ type: "text", text: "Co z płaszczem?", cache_control: { type: "ephemeral" } }]);
    // Rozmowa nie niesie niczego poza pytaniami i odpowiedziami: żadnej wcześniejszej postaci tekstu.
    assert.equal(sent.slice(1).some((message) => said(message).includes("<utwór>")), false);

    // Polecenie jest to samo przy pierwszym pytaniu i przy dopytaniu, więc pamięć podręczna tekstu działa dalej.
    assert.deepEqual(requests[1]?.system, requests[0]?.system);
    assert.match(requests[0]?.system[0]?.text ?? "", /Autor pisze prozę\./);
    assert.match(requests[0]?.system[0]?.text ?? "", /Tekst w znaczniku <utwór> jest zawsze jego obecną postacią/);
    // Każde wywołanie zostawia ślad zużycia przy tekście.
    assert.deepEqual(callsByKind(engine), { pytanie: 2 });
  });
});

test("pytanie o tekst: z bardzo długiej rozmowy do Claude idzie tylko jej koniec", async () => {
  await withClaude({ answer: "Jeszcze jedna odpowiedź." }, async ({ ai, engine, requests }) => {
    engine.dispatch([created("latarnik", TEXT)], true);
    const work = engine.state.works.latarnik;
    assert.ok(work);
    const history = Array.from({ length: CONVERSATION_LIMITS.turns + 4 }, (_, index) => exchange(index + 1));
    const reply = await ai.ask(work, TEXT, "A na koniec?", history);
    assert.equal(reply.earlier, CONVERSATION_LIMITS.turns);
    const sent = requests[0]?.messages ?? [];
    assert.equal(sent.length, CONVERSATION_LIMITS.turns * 2 + 1);
    // Pierwsze pytanie obok tekstu to najstarsze z tych, które zostały.
    assert.equal(sent[0]?.content[1]?.text, "Pytanie 5?");
    assert.equal(said(sent.at(-1)), "A na koniec?");
    assert.equal(JSON.stringify(sent).includes("Pytanie 4?"), false);

    // Jedna odpowiedź dłuższa niż cały limit: idzie jej początek, nie cała.
    const long = [{ question: "Opowiedz wszystko.", answer: "Długa odpowiedź. ".repeat(5000) }];
    await ai.ask(work, TEXT, "A krócej?", long);
    const carried = (requests[1]?.messages ?? []).slice(1).reduce((sum, message) => sum + said(message).length, 0);
    assert.ok(carried < CONVERSATION_LIMITS.chars + 200, `do Claude poszło ${carried} znaków rozmowy`);
  });
});

test("pytanie o tekst: odmowa i błąd API wracają zrozumiałym komunikatem, a policzona próba zostawia ślad", async () => {
  await withClaude((_asked, index) => (index === 0 ? REFUSED : BROKEN), async ({ ai, engine }) => {
    engine.dispatch([created("latarnik", TEXT)], true);
    const work = engine.state.works.latarnik;
    assert.ok(work);
    await assert.rejects(ai.ask(work, TEXT, "Kto czeka?", [exchange(1)]), (error: unknown) => error instanceof AiError && error.status === 422 && /odmówił/.test(error.message));
    assert.deepEqual(callsByKind(engine), { pytanie: 1 });
    await assert.rejects(ai.ask(work, TEXT, "Kto czeka?", [exchange(1)]), (error: unknown) => error instanceof AiError && /Claude zwrócił błąd 400/.test(error.message));
    assert.deepEqual(callsByKind(engine), { pytanie: 1 }, "błąd API przed odpowiedzią nic nie kosztuje");
  });
});

/** Aplikacja z Claude na niby: zapamiętuje, z czym serwer do niego poszedł. */
function setup() {
  const dir = tempDir("talk");
  const store = new Store(path.join(dir, "data"));
  const engine = new Engine(store);
  const asked: { text: string; question: string; history: Exchange[] }[] = [];
  /** Pytania do całej biblioteki: co doszło do każdego z dwóch kroków. */
  const library: { step: "słowa" | "odpowiedź"; question: string; history: Exchange[]; passages?: string[] }[] = [];
  const ai = {
    available: true,
    model: "na-niby",
    ask: async (_work: unknown, text: string, question: string, history: Exchange[]) => {
      asked.push({ text, question, history });
      return { answer: "Odpowiedź.", earlier: history.length };
    },
    libraryQueries: async (question: string, history: Exchange[] = []) => {
      library.push({ step: "słowa", question, history });
      return ["latarnik schody"];
    },
    libraryAnswer: async (question: string, passages: Passage[], history: Exchange[] = []) => {
      library.push({ step: "odpowiedź", question, history, passages: passages.map((passage) => passage.workId) });
      return { answer: "Odpowiedź z fragmentów.", sources: [{ fragment: 1, quote: "licząc stopnie" }] };
    },
  } as unknown as Ai;
  const app = createApp({ engine, store, ai, captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor, verify: async () => "autor", webDir: null });
  return { app, engine, asked, library, close: () => store.close() };
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
/** Wynik długiego zapytania: ostatni wiersz odpowiedzi. */
const lastLine = async (response: Response) => JSON.parse((await response.text()).trim().split("\n").at(-1) ?? "null") as unknown;

test("wejście pytań o tekst: rozmowa przechodzi dalej, zły kształt i cudza strona dostają odmowę", async () => {
  const { app, engine, asked, close } = setup();
  try {
    engine.dispatch([created("latarnik", TEXT)], true);
    const history = [{ question: "  Kto czeka na górze?  ", answer: "Dziewczynka." }, { question: "", answer: "bez pytania" }];
    const ok = await app.request("/api/ai/ask", post({ workId: "latarnik", text: `${TEXT} I mgła.`, question: "  A czego chce?  ", history }));
    assert.equal(ok.status, 200);
    assert.deepEqual(await lastLine(ok), { answer: "Odpowiedź.", earlier: 1 });
    assert.deepEqual(asked, [{ text: `${TEXT} I mgła.`, question: "A czego chce?", history: [{ question: "Kto czeka na górze?", answer: "Dziewczynka." }] }]);

    // Bez rozmowy działa jak dotąd; pytanie i pytania z rozmowy są przycinane do długości pola.
    const plain = await app.request("/api/ai/ask", post({ workId: "latarnik", question: "x".repeat(MAX_QUESTION + 10), history: [{ question: "y".repeat(MAX_QUESTION + 10), answer: "z" }] }));
    assert.equal(plain.status, 200);
    await plain.text();
    assert.equal(asked[1]?.text, TEXT);
    assert.equal(asked[1]?.question.length, MAX_QUESTION);
    assert.equal(asked[1]?.history[0]?.question.length, MAX_QUESTION);

    for (const bad of ["rozmowa", 3, { question: "a", answer: "b" }, [["a", "b"]], [{ question: "a" }], Array.from({ length: 201 }, () => ({ question: "a", answer: "b" }))]) {
      const refused = await app.request("/api/ai/ask", post({ workId: "latarnik", question: "Kto?", history: bad }));
      assert.equal(refused.status, 400, JSON.stringify(bad).slice(0, 60));
      assert.deepEqual(await refused.json(), { error: "Wcześniejsza część rozmowy ma zły kształt." });
    }
    assert.equal((await app.request("/api/ai/ask", post({ workId: "latarnik", question: "  ", history: [] }))).status, 400);
    assert.equal(asked.length, 2, "odrzucone żądania nie doszły do Claude");

    // Cudza strona nie zada pytania cudzym logowaniem, a treść ponad limit odpada przed wczytaniem.
    const foreign = await app.request("/api/ai/ask", post({ workId: "latarnik", question: "Kto?" }, { Origin: "https://obca.example", "Sec-Fetch-Site": "cross-site" }));
    assert.equal(foreign.status, 403);
    const huge = await app.request("/api/ai/ask", post({ workId: "latarnik", question: "Kto?" }, { "Content-Length": String(32 * 1024 * 1024 + 1) }));
    assert.equal(huge.status, 413);
    assert.equal(asked.length, 2);
  } finally {
    close();
  }
});

test("pytanie do biblioteki: dopytanie niesie rozmowę obok fragmentów, a polecenia zostają te same", async () => {
  const reply = (asked: { messages: { content: { text?: string }[] }[] }) =>
    (asked.messages[0]?.content.some((block) => block.text?.includes("<fragment")) ? { answer: "W liście: Helena naprawia zegary [1].", sources: [{ fragment: 1, quote: "Helena naprawia zegary" }] } : { queries: ["Helena zegary"] });
  await withClaude(reply, async ({ ai, engine, requests }) => {
    const letter = `Droga siostro, piszę z wyspy. Helena naprawia zegary w starej kuźni przy porcie. ${"Padało i wiało przez cały dzień. ".repeat(90)}`;
    engine.dispatch([created("list", letter, { title: "List do siostry", shelf: "Listy" }), created("sen", "Śnił mi się żółw.", { title: "Sen", shelf: "Sennik" })], true);
    const index = new SearchIndex();

    const first = await askLibrary(ai, index, () => engine.state, "Kto naprawia zegary?", null);
    assert.deepEqual([first.answer, first.earlier, first.sources.map((source) => [source.workId, source.quote])], ["W liście: Helena naprawia zegary.", 0, [["list", "Helena naprawia zegary"]]]);
    // Pierwsze pytanie idzie jak dotąd: samo pytanie, potem fragmenty i pytanie.
    assert.deepEqual(requests[0]?.messages.map((message) => [message.role, message.content.map((block) => block.text)]), [["user", ["Kto naprawia zegary?"]]]);
    assert.equal(requests[1]?.messages.length, 1);
    assert.equal(requests[1]?.messages[0]?.content.length, 2);
    assert.equal(requests[1]?.messages[0]?.content[1]?.text, "Pytanie autora: Kto naprawia zegary?");

    const history = [{ question: "Kto naprawia zegary?", answer: first.answer, sources: first.sources.map(({ workId, at }) => ({ workId, at })) }];
    const next = await askLibrary(ai, index, () => engine.state, "A gdzie?", null, history);
    assert.equal(next.earlier, 1);
    const talk = "<rozmowa>\n<pytanie>\nKto naprawia zegary?\n</pytanie>\n<odpowiedź>\nW liście: Helena naprawia zegary.\n</odpowiedź>\n</rozmowa>";
    // Słowa do szukania: rozmowa i nowe pytanie, żadnych fragmentów ani miejsc.
    assert.deepEqual(requests[2]?.messages.map((message) => [message.role, message.content.map((block) => block.text)]), [["user", [talk, "Nowe pytanie autora: A gdzie?"]]]);
    // Odpowiedź: fragmenty, rozmowa, nowe pytanie, w jednej wiadomości autora.
    const answering = requests[3]?.messages ?? [];
    assert.deepEqual(answering.map((message) => message.role), ["user"]);
    const blocks = answering[0]?.content.map((block) => block.text ?? "") ?? [];
    assert.equal(blocks.length, 3);
    assert.match(blocks[0] ?? "", /^<fragment nr="1" tytuł="List do siostry" zbiór="Listy">\nDroga siostro/);
    assert.deepEqual(blocks.slice(1), [talk, "Nowe pytanie autora: A gdzie?"]);
    // Do Claude idzie fragment listu, nie cały list, i nic z tekstu, którego wyszukiwarka nie wskazała.
    assert.ok((blocks[0]?.length ?? 0) < letter.length / 2, `fragment ma ${blocks[0]?.length} znaków z ${letter.length}`);
    assert.equal(JSON.stringify(requests).includes("żółw"), false);

    // Polecenia nie zależą od tego, czy to pierwsze pytanie.
    assert.deepEqual(requests[2]?.system, requests[0]?.system);
    assert.deepEqual(requests[3]?.system, requests[1]?.system);
    assert.match(requests[0]?.system[0]?.text ?? "", /dopowiedz z rozmowy konkretnymi słowami/);
    assert.match(requests[1]?.system[0]?.text ?? "", /Wcześniejsze odpowiedzi nie są źródłem/);
    // Cztery wywołania, cztery ślady zużycia.
    assert.deepEqual(callsByKind(engine), { biblioteka: 4 });
  });
});

test("pytanie do biblioteki: fragment zachowanej odpowiedzi Claude idzie oznaczony, tekst autora nie", async () => {
  const reply = (asked: { messages: { content: { text?: string }[] }[] }) =>
    (asked.messages[0]?.content.some((block) => block.text?.includes("<fragment")) ? { answer: "Zegary naprawia Helena.", sources: [{ fragment: 1, quote: "Helena naprawia zegary" }] } : { queries: ["Helena zegary"] });
  await withClaude(reply, async ({ ai, engine, requests }) => {
    engine.dispatch(
      [
        created("list", "Droga siostro, Helena naprawia zegary w starej kuźni przy porcie.", { title: "List do siostry", shelf: "Listy" }),
        // Notatka, którą autor założył z odpowiedzi: przy pytaniu do biblioteki wyszukiwarka znajdzie ją jak każdy tekst.
        created("notatka", "Odpowiedź Claude z 3 marca 2026 na pytanie do całej biblioteki.\n\nZegary naprawia Helena, w kuźni.", { title: "Kto naprawia zegary?", shelf: "Wypisy", origin: "ai", source: KEPT_ANSWER_SOURCE }),
      ],
      true,
    );
    await askLibrary(ai, new SearchIndex(), () => engine.state, "Kto naprawia zegary?", null);
    const material = requests[1]?.messages[0]?.content[0]?.text ?? "";
    assert.match(material, /<fragment nr="\d" tytuł="List do siostry" zbiór="Listy">\nDroga siostro/);
    assert.match(material, /<fragment nr="\d" tytuł="Kto naprawia zegary\?" zbiór="Wypisy" rodzaj="zachowana odpowiedź AI">\nOdpowiedź Claude z 3 marca/);
    assert.equal(material.match(/rodzaj=/g)?.length, 1);
    assert.match(requests[1]?.system[0]?.text ?? "", /rodzaj="zachowana odpowiedź AI" nie jest tekstem autora/);
  });
});

test("wejście pytań do biblioteki: rozmowa i jej miejsca przechodzą sprawdzone, zły kształt dostaje odmowę", async () => {
  const { app, engine, library, close } = setup();
  try {
    engine.dispatch([created("latarnik", TEXT)], true);
    const history = [
      { question: "  Kto liczył stopnie?  ", answer: "Latarnik.", sources: [{ workId: "latarnik", at: 0, title: "tego serwer nie bierze", quote: "ani tego" }] },
      { question: "", answer: "bez pytania", sources: [] },
    ];
    const ok = await app.request("/api/ai/library", post({ question: "  A po co?  ", shelves: null, history }));
    assert.equal(ok.status, 200);
    assert.deepEqual(await lastLine(ok), {
      answer: "Odpowiedź z fragmentów.",
      sources: [{ workId: "latarnik", title: "Latarnik", shelf: "Opowiadania", date: null, quote: "licząc stopnie", at: TEXT.indexOf("licząc stopnie") }],
      queries: ["latarnik schody"],
      earlier: 1,
    });
    const carried = [{ question: "Kto liczył stopnie?", answer: "Latarnik.", sources: [{ workId: "latarnik", at: 0 }] }];
    assert.deepEqual(library, [
      { step: "słowa", question: "A po co?", history: carried },
      { step: "odpowiedź", question: "A po co?", history: carried, passages: ["latarnik"] },
    ]);

    // Bez rozmowy działa jak dotąd, a pytanie jest przycinane do długości pola.
    const plain = await app.request("/api/ai/library", post({ question: "x".repeat(MAX_LIBRARY_QUESTION + 10), shelves: null }));
    assert.equal(plain.status, 200);
    assert.equal((await lastLine(plain) as { earlier: number }).earlier, 0);
    assert.equal(library[2]?.question.length, MAX_LIBRARY_QUESTION);
    assert.deepEqual(library[2]?.history, []);

    const before = library.length;
    for (const bad of ["rozmowa", [{ question: "a" }], [{ question: "a", answer: "b", sources: "latarnik" }], [{ question: "a", answer: "b", sources: [{ workId: "latarnik", at: -4 }] }], [{ question: "a", answer: "b", sources: [{ workId: 3, at: 0 }] }]]) {
      const refused = await app.request("/api/ai/library", post({ question: "Kto?", history: bad }));
      assert.equal(refused.status, 400, JSON.stringify(bad));
      assert.deepEqual(await refused.json(), { error: "Wcześniejsza część rozmowy ma zły kształt." });
    }
    const foreign = await app.request("/api/ai/library", post({ question: "Kto?", history: carried }, { Origin: "https://obca.example", "Sec-Fetch-Site": "cross-site" }));
    assert.equal(foreign.status, 403);
    assert.equal(library.length, before, "odrzucone żądania nie doszły do Claude");
  } finally {
    close();
  }
});

test("zdania o autorze: wpisane w Ustawieniach zastępują te z konfiguracji serwera, zdjęte do nich wracają", async () => {
  await withClaude({ answer: "Odpowiedź." }, async ({ ai, engine, requests }) => {
    engine.dispatch([created("latarnik", TEXT)], true);
    const work = engine.state.works.latarnik;
    assert.ok(work);
    const note = (authorNote: string | null, id: string): AnyDraftEvent => ({ id, at: "2026-12-21T11:00:00.000Z", device: "test", type: "prefs.set", payload: { authorNote } }) as AnyDraftEvent;
    const system = (index: number) => requests[index]?.system[0]?.text ?? "";

    await ai.ask(work, TEXT, "Kto czeka na górze?");
    assert.match(system(0), /Autor pisze prozę\. Głos, rytm i dobór słów są jego/);

    assert.deepEqual(engine.dispatch([note("Autorka pisze reportaże z wybrzeża.", "o1")], true).rejected, []);
    await ai.ask(work, TEXT, "Kto czeka na górze?");
    assert.match(system(1), /Autorka pisze reportaże z wybrzeża\. Głos, rytm i dobór słów są jego/);
    assert.ok(!system(1).includes("Autor pisze prozę."), "zdania serwera ustępują w całości");

    assert.deepEqual(engine.dispatch([note(null, "o2")], true).rejected, []);
    await ai.ask(work, TEXT, "Kto czeka na górze?");
    assert.match(system(2), /Autor pisze prozę\./);
    assert.equal(ai.authorNote, "Autor pisze prozę.", "aplikacja dostaje zdania serwera do pokazania");
  });
});

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { type AnyDraftEvent, SearchIndex } from "@skryba/core";
import { Ai, AiError, AiTruncated } from "../src/ai.ts";
import { Engine } from "../src/engine.ts";
import { slowJson } from "../src/http.ts";
import { askLibrary } from "../src/library.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
const prefs = (ai: unknown): AnyDraftEvent => ({ id: `p${++n}`, at: "2026-12-21T10:00:00.000Z", device: "test", type: "prefs.set", payload: { ai } }) as AnyDraftEvent;

interface Asked {
  model: string;
  max_tokens: number;
  stream?: boolean;
  output_config: { effort: string };
  fallbacks?: unknown;
  system: { type: string; text: string }[];
  messages: { content: { type: string; text?: string }[] }[];
}

/** Odpowiedź urwana na limicie długości: początek JSON-u bez końca. */
const CUT = Symbol("urwana");
/** Odpowiedź przerwana, bo nie mieściła się w zadanym kształcie. */
const MISFIT = Symbol("nie w kształcie");

/**
 * Udaje API Anthropic: zapamiętuje zapytania i odpowiada strumieniem z gotowym JSON-em.
 * Funkcja zamiast gotowej odpowiedzi dobiera ją do zapytania; `CUT` urywa odpowiedź w połowie.
 */
function fakeApi(answer: unknown | ((asked: Asked) => unknown)) {
  const requests: Asked[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const asked = JSON.parse(body) as Asked;
      requests.push(asked);
      const reply = typeof answer === "function" ? (answer as (asked: Asked) => unknown)(asked) : answer;
      const cut = reply === CUT || reply === MISFIT;
      const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", {
        message: { id: "msg_proba", type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
      });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: cut ? '{"entries":[{"text":"Zaczęło się i urw' : JSON.stringify(reply) } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: reply === MISFIT ? "schema_enforcement_failed" : cut ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      send("message_stop", {});
      response.end();
    });
  });
  return new Promise<{ requests: typeof requests; url: string; close: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }));
  });
}

test("Claude dostaje model i namysł wybrane przez autora, a zużycie zapisuje się pod tym modelem", async () => {
  const api = await fakeApi({ lemma: "latarnia", partOfSpeech: "rzeczownik", definitions: ["wieża ze światłem"], synonyms: [], examples: [], spellingNote: "", fitsContext: "" });
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
  try {
    // bez ustawień: model serwera, słownik szybko
    assert.deepEqual(ai.choice("define"), { model: "claude-opus-5-6", effort: "low" });
    const result = await ai.define("latarnia", "");
    assert.equal(result.lemma, "latarnia");
    assert.deepEqual([api.requests[0]?.model, api.requests[0]?.output_config.effort, api.requests[0]?.max_tokens, api.requests[0]?.stream], ["claude-opus-5-6", "low", 16000, true]);

    // jeden wybór dla wszystkich zadań
    assert.deepEqual(engine.dispatch([prefs({ all: { model: "claude-fable-5-2", effort: "max" } })], true).rejected, []);
    assert.deepEqual(ai.choice("photo"), { model: "claude-fable-5-2", effort: "max" });
    await ai.define("latarnia", "");
    assert.deepEqual([api.requests[1]?.model, api.requests[1]?.output_config.effort, api.requests[1]?.max_tokens], ["claude-fable-5-2", "max", 64000]);
    assert.equal(api.requests[1]?.fallbacks, "default");

    // osobno dla zadań: słownik tanio, reszta po staremu
    engine.dispatch([prefs({ perTask: true, all: { model: "claude-fable-5-2", effort: "max" }, tasks: { define: { model: "claude-haiku-5-5" }, coherence: { effort: "xhigh" } } })], true);
    await ai.define("latarnia", "");
    assert.deepEqual([api.requests[2]?.model, api.requests[2]?.output_config.effort], ["claude-haiku-5-5", "low"]);
    assert.deepEqual(ai.choice("coherence"), { model: "claude-opus-5-6", effort: "xhigh" });
    assert.deepEqual(ai.choice("proofread"), { model: "claude-opus-5-6", effort: "medium" });

    const used = Object.values(engine.state.aiLog).flat();
    assert.equal(JSON.stringify(engine.state.aiLog).includes("claude-haiku-5-5"), true, "zużycie pod wybranym modelem");
    assert.ok(used.length > 0);

    // wybór sprzed aktualizacji modeli idzie do następcy, nie do modelu, który zszedł z listy
    assert.deepEqual(engine.dispatch([prefs({ all: { model: "claude-sonnet-5-5" } })], true).rejected, []);
    assert.deepEqual(ai.choice("ask"), { model: "claude-sonnet-5-6", effort: "medium" });
    await ai.define("latarnia", "");
    assert.equal(api.requests[3]?.model, "claude-sonnet-5-6");

    // przeglądarka nie wybierze modelu spoza listy
    assert.match(engine.dispatch([prefs({ all: { model: "obcy-model" } })], true).rejected[0]?.reason ?? "", /nie zna takiego modelu/);
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("odpowiedź przerwana, bo nie mieściła się w zadanym kształcie, kończy się zrozumiałym błędem, a zużycie się liczy", async () => {
  const api = await fakeApi(MISFIT);
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
  try {
    await assert.rejects(ai.define("latarnia", ""), (error: unknown) => error instanceof AiError && !(error instanceof AiTruncated) && /oczekiwanej postaci/.test(error.message));
    assert.deepEqual(Object.values(engine.state.usage).map((month) => month.calls), [1]);
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("seria gęstych kartek: urwana odpowiedź dzieli zdjęcia na mniejsze części zamiast kończyć się błędem", async () => {
  const pages = (asked: Asked) => asked.messages[0]?.content.filter((block) => block.type === "image").length ?? 0;
  const api = await fakeApi((asked: Asked) => {
    const count = pages(asked);
    // sześć kartek naraz to za dużo, trzy już się mieszczą; pojedyncza kartka w tej próbie nie mieści się nigdy
    if (count > 3 || count === 1) return CUT;
    const later = asked.messages[0]?.content.at(-1)?.text?.includes("dalsza część serii") ?? false;
    return { entries: [{ text: later ? "ciąg dalszy." : "Początek wpisu", writtenDate: later ? null : "2026-12-20", writtenTime: null, pages: [1, 2, 3], continues: later }] };
  });
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
  try {
    const images = Array.from({ length: 6 }, () => ({ mime: "image/jpeg", data: Buffer.from("kartka") }));
    const reading = await ai.transcribePhotos(images, "2026-12-21", true);
    assert.deepEqual(api.requests.map(pages), [6, 3, 3], "najpierw całość, potem dwie połowy");
    assert.equal(api.requests[0]?.max_tokens, 64000, "przepisywanie dostaje największy limit odpowiedzi");
    assert.deepEqual(reading.entries, [{ text: "Początek wpisu ciąg dalszy.", date: "2026-12-20", time: null, pages: [1, 2, 3, 4, 5, 6] }]);
    // urwana próba też kosztowała, więc jest w zużyciu
    assert.equal(Object.values(engine.state.usage).reduce((sum, month) => sum + month.calls, 0), 3);

    // jedna kartka, której nie da się już podzielić, kończy się błędem z czytelnym powodem
    await assert.rejects(ai.transcribePhotos(images.slice(0, 1), "2026-12-21"), (error: unknown) => error instanceof AiTruncated && /nie zmieściła się w limicie/.test(error.message));
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("pytanie do biblioteki: Claude podpowiada słowa, serwer dobiera fragmenty, a odpowiedź wskazuje miejsca w tekstach", async () => {
  const said = (asked: Asked) => asked.messages[0]?.content.map((block) => block.text ?? "").join("\n") ?? "";
  const api = await fakeApi((asked: Asked) => {
    if (!said(asked).includes("<fragment")) return { queries: ["latarnia schody", "liczenie stopni"] };
    return {
      answer: "Latarnik liczył stopnie, choć znał je na pamięć [1].",
      sources: [
        { fragment: 1, quote: "licząc stopnie,  choć znał je na pamięć" },
        { fragment: 1, quote: "zdanie, którego w tekście nie ma" },
        { fragment: 9, quote: "fragment, którego nie było" },
      ],
    };
  });
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
  const text = "Wieczorem przyszła mgła. Latarnik wspinał się po schodach wolno, licząc stopnie, choć znał je na pamięć. Na górze ktoś już był.";
  const created = (workId: string, shelf: string, title: string, body: string): AnyDraftEvent =>
    ({ id: `w${++n}`, at: "2026-12-21T10:00:00.000Z", device: "test", type: "work.created", payload: { workId, revisionId: `${workId}-1`, title, shelf, date: null, text: body, origin: "editor" } }) as AnyDraftEvent;
  try {
    assert.deepEqual(
      engine.dispatch(
        [
          created("latarnik", "Opowiadania", "Latarnik", text),
          created("ogrod", "Pomysły", "Ogród", "Grządki trzeba przekopać przed zimą, a jabłonie przyciąć."),
        ],
        true,
      ).rejected,
      [],
    );
    const index = new SearchIndex();
    const reply = await askLibrary(ai, index, () => engine.state, "Co robił latarnik na schodach?", null);

    assert.equal(api.requests.length, 2, "dwa zapytania: słowa do szukania i odpowiedź");
    assert.equal(api.requests[0]?.output_config.effort, "low", "dobór słów jest szybki");
    assert.equal(api.requests[1]?.output_config.effort, "medium", "odpowiedź dostaje namysł ustawiony dla pytań do biblioteki");
    const second = said(api.requests[1] as Asked);
    assert.match(second, /tytuł="Latarnik"/);
    assert.match(second, /licząc stopnie/);
    assert.equal(second.includes("Grządki"), false, "tekst nie na temat nie trafia do Claude");

    assert.equal(reply.answer, "Latarnik liczył stopnie, choć znał je na pamięć.", "numer fragmentu nie trafia do autora");
    assert.deepEqual(reply.queries, ["latarnia schody", "liczenie stopni"]);
    // cytat dosłowny prowadzi w swoje miejsce; zmyślony zostaje wskazaniem fragmentu; nieistniejący fragment znika
    assert.deepEqual(reply.sources, [
      { workId: "latarnik", title: "Latarnik", shelf: "Opowiadania", date: null, quote: "licząc stopnie,  choć znał je na pamięć", at: text.indexOf("licząc stopnie") },
      { workId: "latarnik", title: "Latarnik", shelf: "Opowiadania", date: null, quote: "", at: 0 },
    ]);
    assert.equal(Object.values(engine.state.usage).reduce((sum, month) => sum + month.calls, 0), 2);
    assert.equal(JSON.stringify(engine.state.aiLog).includes("biblioteka"), true, "zużycie pod własną nazwą");

    // zawężenie do zbioru, w którym nic nie pasuje: bez drugiego zapytania i bez zmyślania
    const none = await askLibrary(ai, index, () => engine.state, "Co robił latarnik na schodach?", ["Nie ma takiego zbioru"]);
    assert.deepEqual(none.sources, []);
    assert.match(none.answer, /nie ma tekstów/);
    assert.equal(api.requests.length, 3, "tylko dobór słów");

    // wybór modelu dla tego zadania obowiązuje w obu krokach
    assert.deepEqual(engine.dispatch([prefs({ perTask: true, tasks: { library: { model: "claude-haiku-5-5", effort: "high" } } })], true).rejected, []);
    await askLibrary(ai, index, () => engine.state, "Co robił latarnik na schodach?", ["Opowiadania"]);
    assert.deepEqual(
      api.requests.slice(3).map((asked) => [asked.model, asked.output_config.effort]),
      [
        ["claude-haiku-5-5", "low"],
        ["claude-haiku-5-5", "high"],
      ],
    );
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("obraz wstawiony do tekstu nie idzie do Claude: każde narzędzie, które dostaje tekst, wysyła same litery", async () => {
  // Odpowiedź nie pasuje do żadnego narzędzia i nie musi: liczy się to, co każde z nich wysłało.
  const api = await fakeApi({ queries: ["mapa portu"] });
  process.env.ANTHROPIC_API_KEY = "proba";
  process.env.ANTHROPIC_BASE_URL = api.url;
  const store = new Store(tempDir("ai"));
  const engine = new Engine(store);
  const ai = new Ai(engine, "claude-opus-5-6", ["anthropic"], "");
  const mark = `![mapa portu z falochronem](skryba:obraz/${"a1".repeat(32)})`;
  const text = `Rano wyszli z portu.\n\n${mark}\n\nWieczorem wrócili, a mapa portu została na stole.`;
  try {
    assert.deepEqual(
      engine.dispatch([{ id: `w${++n}`, at: "2026-12-21T10:00:00.000Z", device: "test", type: "work.created", payload: { workId: "port", revisionId: "port-1", title: "Port", shelf: "Opowiadania", date: null, text, origin: "editor" } } as AnyDraftEvent], true).rejected,
      [],
    );
    const work = engine.state.works.port;
    assert.ok(work);
    const quiet = (call: Promise<unknown>) => call.catch(() => undefined);
    await quiet(ai.proofread(work, text));
    await quiet(ai.coherence(work, text, null, [work]));
    await quiet(ai.ask(work, text, "Dokąd wyszli?"));
    await quiet(ai.define("port", text));
    await quiet(ai.suggestFiling(text, [], [], { date: null }));
    await quiet(ai.tidyDictation(text));
    await quiet(askLibrary(ai, new SearchIndex(), () => engine.state, "Co zostało na stole obok mapy portu?", null));
    assert.ok(api.requests.length >= 7, `zapytań: ${api.requests.length}`);
    for (const asked of api.requests) {
      for (const message of asked.messages) for (const block of message.content) assert.equal(block.type, "text");
    }
    assert.equal(JSON.stringify(api.requests).includes("base64"), false);
    // Tekst idzie taki, jaki jest: opis obrazu i identyfikator pliku to jego litery, i tylko tyle z obrazu wychodzi.
    const said = (asked: Asked | undefined) => asked?.messages[0]?.content.map((block) => block.text ?? "").join("\n") ?? "";
    assert.ok(said(api.requests[0]).includes(mark));
    // Narzędzia, które dostają cały tekst, wiedzą, co jest w nim uwagą autora, a co tekstem.
    for (const asked of api.requests.slice(0, 3)) assert.ok(JSON.stringify(asked.system).includes("uwaga autora dla siebie"));
  } finally {
    api.close();
    store.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("długie zapytanie: puste wiersze podtrzymują połączenie, wynik albo błąd przychodzi w ostatnim", { timeout: 10_000 }, async () => {
  // Praca kończy się dopiero, gdy odbiorca dostał kilka pustych wierszy: test nie zależy od punktualności zegara
  // na zajętej maszynie. Gdyby wiersze przestały przychodzić, skończy go limit czasu.
  let finish: (result: { answer: string }) => void = () => {};
  const ok = slowJson(() => new Promise<{ answer: string }>((resolve) => (finish = resolve)), 5);
  assert.match(ok.headers.get("content-type") ?? "", /ndjson/);
  assert.ok(ok.body);
  const reader = ok.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (let reads = 0; text.split("\n").length - 1 < 4; reads++) {
      assert.ok(reads < 100, "puste wiersze nie przychodzą");
      const { value, done } = await reader.read();
      assert.equal(done, false, "strumień nie kończy się przed wynikiem");
      text += decoder.decode(value, { stream: true });
    }
    assert.equal(text.trim(), "", "przed wynikiem idą same puste wiersze");
    finish({ answer: "gotowe" });
    for (let part = await reader.read(); !part.done; part = await reader.read()) text += decoder.decode(part.value, { stream: true });
  } finally {
    // Także po porażce: zegar podtrzymujący połączenie nie może trzymać procesu testów przy życiu.
    await reader.cancel().catch(() => {});
  }
  const lines = text.split("\n");
  assert.ok(lines.filter((line) => line === "").length >= 4, "kilka pustych wierszy przed wynikiem");
  // starsza wersja aplikacji czyta całość jako JSON i dostaje ten sam wynik
  assert.deepEqual(JSON.parse(text), { answer: "gotowe" });

  const failed = await slowJson(async () => {
    throw new AiError("Claude odmówił przetworzenia tego fragmentu.", 422);
  }, 25).text();
  assert.deepEqual(JSON.parse(failed.trim().split("\n").at(-1) ?? ""), { error: "Claude odmówił przetworzenia tego fragmentu.", status: 422 });
});

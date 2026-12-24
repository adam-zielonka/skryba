import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent, ShelfKind, Work } from "@skryba/core";
import { type Ai, AiError } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { Store } from "../src/store.ts";
import { BROKEN, REFUSED, callsByKind, withClaude } from "./claude.ts";
import { tempDir } from "./tmp.ts";

const TEXT = "Latarnik wspinał się po schodach wolno, licząc stopnie. Na górze ktoś już był.";

let counter = 0;
const event = (type: string, payload: object): AnyDraftEvent => ({ id: `d-${++counter}`, at: "2026-12-21T10:00:00.000Z", device: "test", type, payload }) as AnyDraftEvent;
const created = (workId: string, text: string, extra: object = {}): AnyDraftEvent =>
  event("work.created", { workId, revisionId: `${workId}-1`, title: "Latarnik", shelf: "Opowiadania", date: null, text, origin: "editor", ...extra });
const tagged = (workId: string, tags: string[]): AnyDraftEvent => event("work.updated", { workId, tags });

test("propozycja opisu: do Claude idzie tekst, jego miejsce i etykiety biblioteki; odpowiedź wraca uporządkowana", async () => {
  const reply = { title: "„Sto dwadzieścia trzy stopnie.”", synopsis: "Latarnik wchodzi na wieżę.\nNa górze ktoś już jest.", tags: ["Morze", "latarnia", "#noc", "morze", "samotność", "mgła", "schody", "światło"] };
  await withClaude(reply, async ({ ai, engine, requests }) => {
    engine.dispatch([created("latarnik", TEXT), tagged("latarnik", ["noc"])], true);
    const work = engine.state.works.latarnik as Work;

    const proposal = await ai.describe(work, `${TEXT} Mgła.`, "collection", ["morze", "noc", "Hel"]);
    // Cudzysłów i kropka z tytułu znikają, streszczenie jest jednym akapitem, „Morze” dostaje pisownię biblioteki,
    // „noc” tekst już ma, a z ośmiu etykiet zostaje pięć pierwszych.
    assert.deepEqual(proposal, { title: "Sto dwadzieścia trzy stopnie", synopsis: "Latarnik wchodzi na wieżę. Na górze ktoś już jest.", tags: ["morze", "latarnia", "samotność", "mgła", "schody"] });

    const asked = requests[0];
    assert.equal(requests.length, 1);
    assert.deepEqual(asked?.messages.map((message) => [message.role, message.content.map((block) => block.text)]), [
      ["user", ["Etykiety, których autor już używa, od najczęstszej:\nmorze, noc, Hel", `To tekst w teczce.\nObecny tytuł: Latarnik\nEtykiety, które tekst już ma: noc\n\n<utwór>\n${TEXT} Mgła.\n</utwór>`]],
    ]);
    assert.match(asked?.system[0]?.text ?? "", /^Autor porządkuje własny tekst i prosi o propozycję opisu/);
    assert.match(asked?.system[0]?.text ?? "", /Najpierw wybieraj z listy etykiet, których autor już używa/);
    // Bez wyboru autora: model serwera i namysł grupy „Opis tekstu”.
    assert.deepEqual([asked?.model, asked?.output_config.effort], ["claude-opus-5-6", "medium"]);
    assert.deepEqual(callsByKind(engine), { opis: 1 });

    // Rozdział bez tytułu i bez etykiet, biblioteka bez etykiet: prośba mówi o tym wprost. Polecenia są te same.
    engine.dispatch([created("r1", TEXT, { title: "", shelf: "Powieść" })], true);
    await ai.describe(engine.state.works.r1 as Work, TEXT, "book", []);
    assert.deepEqual(requests[1]?.messages[0]?.content.map((block) => block.text), ["Autor nie używa jeszcze żadnych etykiet.", `To rozdział książki.\nObecny tytuł: (brak)\nEtykiety, które tekst już ma: (brak)\n\n<utwór>\n${TEXT}\n</utwór>`]);
    assert.deepEqual(requests[1]?.system, requests[0]?.system);
    await ai.describe(engine.state.works.r1 as Work, TEXT, "journal", []);
    await ai.describe(engine.state.works.r1 as Work, TEXT, null, []);
    assert.match(requests[2]?.messages[0]?.content[1]?.text ?? "", /^To wpis w dzienniku\.\n/);
    assert.match(requests[3]?.messages[0]?.content[1]?.text ?? "", /^To tekst\.\n/);

    // Autor wybrał dla tej grupy inny model i namysł: prośba idzie z nimi.
    engine.dispatch([event("prefs.set", { ai: { perTask: true, tasks: { describe: { model: "claude-haiku-5-5", effort: "low" } } } })], true);
    await ai.describe(work, TEXT, "collection", []);
    assert.deepEqual([requests[4]?.model, requests[4]?.output_config.effort], ["claude-haiku-5-5", "low"]);
    assert.deepEqual(callsByKind(engine), { opis: 5 });
  });
});

test("propozycja opisu: odmowa i błąd API wracają zrozumiałym komunikatem, a pusta odpowiedź jest pustą propozycją", async () => {
  await withClaude((_asked, index) => (index === 0 ? REFUSED : index === 1 ? BROKEN : { title: "  ", synopsis: "", tags: [] }), async ({ ai, engine }) => {
    engine.dispatch([created("latarnik", TEXT)], true);
    const work = engine.state.works.latarnik as Work;
    await assert.rejects(ai.describe(work, TEXT, "collection", []), (error: unknown) => error instanceof AiError && error.status === 422 && /odmówił/.test(error.message));
    assert.deepEqual(callsByKind(engine), { opis: 1 });
    await assert.rejects(ai.describe(work, TEXT, "collection", []), (error: unknown) => error instanceof AiError && /Claude zwrócił błąd 400/.test(error.message));
    assert.deepEqual(callsByKind(engine), { opis: 1 }, "błąd API przed odpowiedzią nic nie kosztuje");
    assert.deepEqual(await ai.describe(work, TEXT, "collection", []), { title: "", synopsis: "", tags: [] });
  });
});

/** Aplikacja z Claude na niby: zapamiętuje, z czym serwer do niego poszedł. */
function setup() {
  const dir = tempDir("describe");
  const store = new Store(path.join(dir, "data"));
  const engine = new Engine(store);
  const asked: { workId: string; text: string; kind: ShelfKind | null; labels: string[] }[] = [];
  const ai = {
    available: true,
    model: "na-niby",
    describe: async (work: Work, text: string, kind: ShelfKind | null, labels: string[]) => {
      asked.push({ workId: work.id, text, kind, labels });
      return { title: "Stopnie", synopsis: "Latarnik liczy stopnie.", tags: ["morze"] };
    },
  } as unknown as Ai;
  const app = createApp({ engine, store, ai, captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor, verify: async () => "autor", webDir: null });
  return { app, engine, asked, close: () => store.close() };
}

const post = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
/** Wynik długiego zapytania: ostatni wiersz odpowiedzi. */
const lastLine = async (response: Response) => JSON.parse((await response.text()).trim().split("\n").at(-1) ?? "null") as unknown;

test("wejście propozycji opisu: serwer sam dobiera rodzaj zbioru i etykiety biblioteki, niczego nie zapisuje", async () => {
  const { app, engine, asked, close } = setup();
  try {
    engine.dispatch(
      [
        event("shelf.set", { shelf: "Powieść", kind: "book" }),
        event("shelf.set", { shelf: "Sennik", kind: "journal" }),
        created("r1", TEXT, { shelf: "Powieść", title: "Rozdział pierwszy" }),
        created("sen", "Śnił mi się żółw.", { shelf: "Sennik", title: "", date: "2026-12-20" }),
        created("stary", "Tekst w koszu.", { shelf: "Opowiadania" }),
        created("pusty", "   ", { shelf: "Opowiadania" }),
        tagged("r1", ["morze", "latarnia"]),
        tagged("sen", ["morze", "sen"]),
        tagged("stary", ["kosz"]),
        event("work.trashed", { workId: "stary" }),
      ],
      true,
    );
    const before = engine.state;

    // Treść z edytora (nowsza niż zapisana) idzie do Claude; etykiety to etykiety całej biblioteki bez kosza, od najczęstszej.
    const ok = await app.request("/api/ai/describe", post({ workId: "r1", text: `${TEXT} I mgła.` }));
    assert.equal(ok.status, 200);
    assert.deepEqual(await lastLine(ok), { title: "Stopnie", synopsis: "Latarnik liczy stopnie.", tags: ["morze"] });
    assert.deepEqual(asked, [{ workId: "r1", text: `${TEXT} I mgła.`, kind: "book", labels: ["morze", "latarnia", "sen"] }]);

    // Bez treści w żądaniu serwer bierze zapisaną; o wpisie dziennika Claude dowiaduje się, że to wpis.
    await (await app.request("/api/ai/describe", post({ workId: "sen" }))).text();
    assert.deepEqual(asked[1], { workId: "sen", text: "Śnił mi się żółw.", kind: "journal", labels: ["morze", "latarnia", "sen"] });

    // Propozycja niczego nie zmienia w bibliotece: to autor wybiera, co z niej zapisać.
    assert.equal(engine.state, before);

    // Nie ma takiego tekstu, pusty tekst, tekst ponad limit, cudza strona, treść żądania ponad limit.
    assert.equal((await app.request("/api/ai/describe", post({ workId: "nie-ma" }))).status, 404);
    const empty = await app.request("/api/ai/describe", post({ workId: "pusty" }));
    assert.equal(empty.status, 400);
    assert.deepEqual(await empty.json(), { error: "Tekst jest pusty, nie ma czego sprawdzać." });
    assert.equal((await app.request("/api/ai/describe", post({ workId: "r1", text: "x".repeat(2_000_001) }))).status, 413);
    const foreign = await app.request("/api/ai/describe", post({ workId: "r1" }, { Origin: "https://obca.example", "Sec-Fetch-Site": "cross-site" }));
    assert.equal(foreign.status, 403);
    const huge = await app.request("/api/ai/describe", post({ workId: "r1" }, { "Content-Length": String(32 * 1024 * 1024 + 1) }));
    assert.equal(huge.status, 413);
    assert.equal(asked.length, 2, "odrzucone żądania nie doszły do Claude");
  } finally {
    close();
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_MODELS, AI_TASKS, type AiPrefs, type AnyDraftEvent, type Library, MAX_CUSTOM_MODELS, aiChoice, aiModelName, aiModels, aiProviderOf, apply, customModelError, emptyLibrary, validate } from "../src/index.ts";

let n = 0;
const set = (ai: unknown, extra: object = {}): AnyDraftEvent => ({ id: `ai${++n}`, at: "2026-03-01T10:00:00.000Z", device: "Komputer", type: "prefs.set", payload: { ...extra, ai } }) as AnyDraftEvent;

function fold(lib: Library, event: AnyDraftEvent): Library {
  assert.equal(validate(lib, event, true), null);
  return apply(lib, event);
}

test("bez ustawień działa model serwera i namysł dobrany do zadania", () => {
  assert.deepEqual(aiChoice(undefined, "define", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "low" });
  assert.deepEqual(aiChoice({}, "coherence", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "high" });
  assert.deepEqual(aiChoice({}, "photo", "model-z-konfiguracji"), { model: "model-z-konfiguracji", effort: "medium" });
});

test("jeden wybór dla wszystkich zadań, z pominiętym polem zostającym domyślnym", () => {
  let lib = fold(emptyLibrary(), set({ all: { model: "claude-fable-5-2", effort: "xhigh" } }));
  for (const task of AI_TASKS) {
    assert.deepEqual(aiChoice(lib.prefs.ai, task, "claude-opus-5-6"), { model: "claude-fable-5-2", effort: "xhigh" });
  }
  // sam model: namysł dalej dobiera się do zadania
  lib = fold(lib, set({ all: { model: "claude-haiku-5-5" } }));
  assert.deepEqual(aiChoice(lib.prefs.ai, "coherence", "claude-opus-5-6"), { model: "claude-haiku-5-5", effort: "high" });
  assert.deepEqual(aiChoice(lib.prefs.ai, "define", "claude-opus-5-6"), { model: "claude-haiku-5-5", effort: "low" });
});

test("osobny wybór dla zadań: wspólny zostaje zapamiętany, ale nie działa", () => {
  const prefs: AiPrefs = { perTask: true, all: { model: "claude-fable-5-2" }, tasks: { define: { model: "claude-haiku-5-5" }, photo: { effort: "max" } } };
  const lib = fold(emptyLibrary(), set(prefs));
  assert.deepEqual(lib.prefs.ai, prefs);
  assert.deepEqual(aiChoice(lib.prefs.ai, "define", "claude-opus-5-6"), { model: "claude-haiku-5-5", effort: "low" });
  assert.deepEqual(aiChoice(lib.prefs.ai, "photo", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "max" });
  assert.deepEqual(aiChoice(lib.prefs.ai, "ask", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "medium" });
  // powrót do jednego wyboru przywraca zapamiętany wspólny model
  const back = fold(lib, set({ ...prefs, perTask: false }));
  assert.deepEqual(aiChoice(back.prefs.ai, "define", "claude-opus-5-6"), { model: "claude-fable-5-2", effort: "low" });
});

test("ustawienie zastępuje poprzednie w całości, null wraca do domyślnych, dzienny cel zostaje", () => {
  let lib = fold(emptyLibrary(), set({ all: { model: "claude-sonnet-5-6", effort: "low" } }, { dailyGoal: 400 }));
  lib = fold(lib, set({ all: { effort: "high" } }));
  assert.deepEqual(lib.prefs.ai, { all: { effort: "high" } });
  lib = fold(lib, set(null));
  assert.equal(lib.prefs.ai, undefined);
  assert.equal(lib.prefs.dailyGoal, 400);
  // puste wybory nie zostawiają śladu w bibliotece
  lib = fold(lib, set({ perTask: false, all: {}, tasks: { define: {} } }));
  assert.equal(lib.prefs.ai, undefined);
  // zmiana samego celu nie rusza wyboru modelu
  lib = fold(lib, set({ all: { model: "claude-haiku-5-5" } }));
  lib = fold(lib, { id: "cel", at: "2026-03-02T10:00:00.000Z", device: "Telefon", type: "prefs.set", payload: { dailyGoal: 600 } });
  assert.deepEqual(lib.prefs.ai, { all: { model: "claude-haiku-5-5" } });
});

test("złe ustawienia są odrzucane zrozumiałym komunikatem", () => {
  const lib = emptyLibrary();
  assert.match(validate(lib, set({ all: { model: "gpt-od-kogoś-innego" } }), true) ?? "", /nie zna takiego modelu/);
  assert.match(validate(lib, set({ all: { effort: "ogromne" } }), true) ?? "", /głębokość rozumowania/);
  assert.match(validate(lib, set({ tasks: { tłumaczenie: { effort: "low" } } }), true) ?? "", /Nieznane zadanie/);
  assert.match(validate(lib, set({ perTask: "tak" }), true) ?? "", /Złe ustawienia/);
  assert.match(validate(lib, set("claude-opus-5-6"), true) ?? "", /Złe ustawienia/);
  assert.match(validate(lib, set({ tasks: { define: "claude-haiku-5-5" } }), true) ?? "", /Zły zapis/);
});

test("model zapisany przez nowszą wersję, której ta nie zna, ustępuje domyślnemu", () => {
  // tak wygląda dziennik odtwarzany przez starszy serwer po cofnięciu wydania
  const lib = apply(emptyLibrary(), set({ all: { model: "claude-jeszcze-nie-wydany", effort: "high" } }));
  assert.deepEqual(aiChoice(lib.prefs.ai, "proofread", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "high" });
});

test("wybór modelu, który zszedł z listy, przechodzi na jego następcę", () => {
  // zdarzenie sprzed aktualizacji albo z kolejki urządzenia, które jeszcze jej nie pobrało: przyjęte, nie odbite
  const lib = fold(emptyLibrary(), set({ perTask: true, all: { model: "claude-opus-5-5", effort: "high" }, tasks: { define: { model: "claude-sonnet-5-5" }, photo: { model: "claude-haiku-5-5" } } }));
  assert.deepEqual(lib.prefs.ai, { perTask: true, all: { model: "claude-opus-5-6", effort: "high" }, tasks: { define: { model: "claude-sonnet-5-6" }, photo: { model: "claude-haiku-5-5" } } });
  assert.deepEqual(aiChoice(lib.prefs.ai, "define", "claude-fable-5-2"), { model: "claude-sonnet-5-6", effort: "low" });
  // także wtedy, gdy ustawienia nie przeszły przez bibliotekę
  assert.deepEqual(aiChoice({ all: { model: "claude-opus-5-5" } }, "ask", "claude-fable-5-2"), { model: "claude-opus-5-6", effort: "medium" });
  // model wpisany w konfiguracji serwera zostaje taki, jak go wpisano
  assert.deepEqual(aiChoice(undefined, "ask", "claude-opus-5-5"), { model: "claude-opus-5-5", effort: "medium" });
});

test("model dopisany przez autora: wybiera się jak model z listy, a czyj jest, mówi jego nazwa", () => {
  const lib = fold(emptyLibrary(), set({ perTask: true, custom: [{ id: "gpt-7-nova", name: "  Nova  " }, { id: "claude-test-9" }], tasks: { ask: { model: "gpt-7-nova" }, define: { model: "claude-test-9", effort: "high" } } }));
  assert.deepEqual(lib.prefs.ai?.custom, [{ id: "gpt-7-nova", name: "Nova" }, { id: "claude-test-9" }]);
  assert.deepEqual(aiChoice(lib.prefs.ai, "ask", "claude-opus-5-6"), { model: "gpt-7-nova", effort: "medium" });
  assert.deepEqual(aiChoice(lib.prefs.ai, "define", "claude-opus-5-6"), { model: "claude-test-9", effort: "high" });
  assert.equal(aiProviderOf("gpt-7-nova"), "openai");
  assert.equal(aiProviderOf("claude-test-9"), "anthropic");
  assert.equal(aiModelName("gpt-7-nova", lib.prefs.ai), "Nova");
  assert.equal(aiModelName("claude-test-9", lib.prefs.ai), "claude-test-9");
  assert.deepEqual(aiModels(lib.prefs.ai).slice(AI_MODELS.length).map((model) => [model.id, model.custom]), [["gpt-7-nova", true], ["claude-test-9", true]]);
  assert.equal(aiModels(undefined), AI_MODELS);

  // model zdjęty z listy autora: wybór, który na niego wskazywał, wraca do domyślnego, a nie odbija zadania
  const without = fold(lib, set({ perTask: true, custom: [{ id: "claude-test-9" }], tasks: { define: { model: "claude-test-9" } } }));
  assert.deepEqual(aiChoice(without.prefs.ai, "ask", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "medium" });
  assert.deepEqual(aiChoice(without.prefs.ai, "define", "claude-opus-5-6"), { model: "claude-test-9", effort: "low" });
  // „Przywróć domyślne” zdejmuje także listę
  assert.equal(fold(without, set(null)).prefs.ai, undefined);
});

test("lista modeli autora: zły zapis jest odrzucany, a powtórzenie i model z listy Skryby znikają po cichu", () => {
  const lib = emptyLibrary();
  assert.match(validate(lib, set({ all: { model: "gpt-7-nova" } }), true) ?? "", /nie zna takiego modelu/);
  assert.match(validate(lib, set({ custom: "gpt-7-nova" }), true) ?? "", /najwyżej/);
  for (const id of ["", "x", "dwa wyrazy", "-zaczyna-od-myślnika", "rm -rf /", "a".repeat(81), 7, null]) {
    assert.match(validate(lib, set({ custom: [{ id }] }), true) ?? "", /Zła nazwa dopisanego modelu/, String(id));
  }
  assert.match(validate(lib, set({ custom: [{ id: "gpt-7-nova", name: "n".repeat(61) }] }), true) ?? "", /Zła nazwa/);
  assert.match(validate(lib, set({ custom: Array.from({ length: MAX_CUSTOM_MODELS + 1 }, (_, index) => ({ id: `model-${index}` })) }), true) ?? "", /najwyżej 12/);

  // nowsze wydanie może dodać do listy model, który autor miał dopisany: takie ustawienia dalej się zapisują
  const folded = fold(lib, set({ custom: [{ id: "claude-opus-5-6" }, { id: "claude-opus-5-5" }, { id: "gpt-7-nova" }, { id: "gpt-7-nova", name: "drugi raz" }], all: { model: "claude-opus-5-6" } }));
  assert.deepEqual(folded.prefs.ai, { all: { model: "claude-opus-5-6" }, custom: [{ id: "gpt-7-nova" }] });
});

test("podpowiedź przy dopisywaniu modelu mówi, czemu się nie da", () => {
  const prefs: AiPrefs = { custom: [{ id: "gpt-7-nova" }] };
  assert.equal(customModelError("ft:gpt-6.2-sol:moja-firma::abc123", prefs), null);
  assert.equal(customModelError("anthropic/claude-test@2027", prefs), null);
  assert.match(customModelError("dwa wyrazy", prefs) ?? "", /bez odstępów/);
  assert.match(customModelError("claude-opus-5-6", prefs) ?? "", /już na liście Skryby/);
  assert.match(customModelError("gpt-7-nova", prefs) ?? "", /już dopisany/);
  const full: AiPrefs = { custom: Array.from({ length: MAX_CUSTOM_MODELS }, (_, index) => ({ id: `model-${index}` })) };
  assert.match(customModelError("jeszcze-jeden", full) ?? "", /najwyżej 12/);
});

test("zdania o autorze: własne pole ustawień, które nie rusza wyboru modelu i daje się zdjąć", () => {
  const note = (authorNote: unknown): AnyDraftEvent => ({ id: `o${++n}`, at: "2026-03-03T10:00:00.000Z", device: "Telefon", type: "prefs.set", payload: { authorNote } }) as AnyDraftEvent;
  let lib = fold(emptyLibrary(), set({ all: { model: "claude-haiku-5-5" } }));
  lib = fold(lib, note("  Autorka pisze reportaże\n\ni krótkie opowiadania.  "));
  assert.equal(lib.prefs.authorNote, "Autorka pisze reportaże i krótkie opowiadania.", "jeden akapit, bez odstępów na brzegach");
  assert.deepEqual(lib.prefs.ai, { all: { model: "claude-haiku-5-5" } }, "wybór modelu zostaje");
  // Zmiana modelu z urządzenia, które o zdaniach nie wie, ich nie zdejmuje.
  lib = fold(lib, set({ all: { model: "claude-fable-5-2" } }));
  assert.equal(lib.prefs.authorNote, "Autorka pisze reportaże i krótkie opowiadania.");
  for (const empty of [null, "", "   \n "]) {
    const cleared = fold(lib, note(empty));
    assert.ok(!("authorNote" in cleared.prefs), "pusty napis i null wracają do zdań serwera");
  }
  assert.match(validate(lib, note("a".repeat(601)), true) ?? "", /najwyżej 600 znaków/);
  assert.match(validate(lib, note(7), true) ?? "", /najwyżej 600 znaków/);
  assert.equal(validate(lib, note("a".repeat(600)), true), null);
});

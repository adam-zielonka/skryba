import assert from "node:assert/strict";
import { test } from "node:test";
import { type AiPrefs, type AnyDraftEvent, type Library, aiChoice, apply, emptyLibrary, validate } from "../src/index.ts";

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
  for (const task of ["proofread", "define", "coherence", "ask", "library", "photo", "filing"] as const) {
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

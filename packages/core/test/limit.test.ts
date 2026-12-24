import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, type WorkLimit, PAGE_CHARS, apply, countChars, countWords, emptyLibrary, isBlankWork, limitError, limitState, validate } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], device = "Komputer"): AnyDraftEvent {
  return { id: `lm${++n}`, at: "2026-03-02T09:00:00.000Z", device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const created = (id: string, text = "") => ev("work.created", { workId: id, revisionId: `${id}-1`, title: "", shelf: "Konkursy", date: null, text, origin: "editor" });
const limited = (limit: WorkLimit | null, extra: object = {}) => ev("work.updated", { workId: "a", limit, ...extra });
const counts = (text: string) => ({ words: countWords(text), chars: countChars(text) });

test("limit tekstu: słowa, znaki i strony zapisują się przez szczegóły tekstu i dają się znieść", () => {
  let lib = fold([created("a", "Jedno zdanie."), limited({ count: 500, unit: "words" })]);
  assert.deepEqual(lib.works.a?.limit, { count: 500, unit: "words" });
  lib = fold([limited({ count: 1800, unit: "chars" })], lib);
  assert.deepEqual(lib.works.a?.limit, { count: 1800, unit: "chars" });
  // Strony mogą mieć jedno miejsce po przecinku: „dwie i pół strony”.
  lib = fold([limited({ count: 2.5, unit: "pages" })], lib);
  assert.deepEqual(lib.works.a?.limit, { count: 2.5, unit: "pages" });

  // Inne urządzenie zmienia tytuł, nie wiedząc o limicie: limit zostaje.
  lib = fold([ev("work.updated", { workId: "a", title: "Na konkurs" }, "Telefon")], lib);
  assert.deepEqual(lib.works.a?.limit, { count: 2.5, unit: "pages" });
  assert.equal(lib.works.a?.title, "Na konkurs");
  // Limit nie zmienia treści ani historii.
  assert.equal(lib.works.a?.text, "Jedno zdanie.");
  assert.equal(lib.works.a?.revisionCount, 1);

  lib = fold([limited(null)], lib);
  assert.equal(lib.works.a?.limit, undefined);
  assert.equal(lib.works.a?.title, "Na konkurs");
});

test("do biblioteki trafia tylko liczba i jednostka, nic więcej z tego, co przyniosło zdarzenie", () => {
  const lib = fold([created("a"), limited({ count: 300, unit: "words", note: "z regulaminu" } as WorkLimit)]);
  assert.deepEqual(lib.works.a?.limit, { count: 300, unit: "words" });
});

test("zły limit jest odrzucany z powodem, a zdarzenie bez limitu przechodzi jak dotąd", () => {
  const lib = fold([created("a")]);
  const refused = (limit: unknown) => validate(lib, limited(limit as WorkLimit), true);
  for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, "500"]) {
    assert.equal(refused({ count: bad, unit: "words" }), "Limit tekstu to liczba większa od zera.", `słowa: ${String(bad)}`);
    assert.equal(refused({ count: bad, unit: "pages" }), "Limit tekstu to liczba większa od zera.", `strony: ${String(bad)}`);
  }
  for (const unit of ["words", "chars"] as const) {
    assert.equal(refused({ count: 1.5, unit }), "Limit w słowach albo znakach to liczba całkowita od 1 do 2 000 000.");
    assert.equal(refused({ count: 2_000_001, unit }), "Limit w słowach albo znakach to liczba całkowita od 1 do 2 000 000.");
    assert.equal(refused({ count: 2_000_000, unit }), null);
    assert.equal(refused({ count: 1, unit }), null);
  }
  assert.equal(refused({ count: 0.25, unit: "pages" }), "Limit w stronach to liczba od 0,1 do 10 000, najwyżej z jednym miejscem po przecinku.");
  assert.equal(refused({ count: 10_000.5, unit: "pages" }), "Limit w stronach to liczba od 0,1 do 10 000, najwyżej z jednym miejscem po przecinku.");
  assert.equal(refused({ count: 0.1, unit: "pages" }), null);
  assert.equal(refused({ count: 10_000, unit: "pages" }), null);
  // 0,3 nie jest w pamięci komputera równe trzem dziesiątym co do bitu; limit i tak jest dobry.
  assert.equal(refused({ count: 0.1 + 0.2, unit: "pages" }), null);
  for (const bad of [{ count: 5, unit: "lines" }, { count: 5 }, 500, "500 słów", [], true]) {
    assert.equal(refused(bad), "Limit tekstu liczy się w słowach, znakach albo stronach.", JSON.stringify(bad));
  }
  assert.equal(limitError(null), "Limit tekstu liczy się w słowach, znakach albo stronach.");
  // Starsze urządzenie nie zna limitu: jego zmiana szczegółów przechodzi i limitu nie rusza.
  assert.equal(validate(lib, ev("work.updated", { workId: "a", synopsis: "O latarni." }), true), null);
  // Zniesienie limitu, którego nie ma, też jest w porządku.
  assert.equal(refused(null), null);
});

test("stan wobec limitu: ile zostało, o ile za dużo i kiedy limit jest pełny", () => {
  const text = "Latarnik zapalał lampę, zanim ktokolwiek zdążył zauważyć zmierzch.";
  const has = counts(text);
  assert.deepEqual(has, { words: 8, chars: 66 });

  assert.deepEqual(limitState({ count: 10, unit: "words" }, has), { unit: "words", used: 8, max: 10, left: 2, over: 0, percent: 80 });
  // Tekst równy limitowi mieści się w nim: nic nie zostało i nic nie jest ponad.
  assert.deepEqual(limitState({ count: 8, unit: "words" }, has), { unit: "words", used: 8, max: 8, left: 0, over: 0, percent: 100 });
  assert.deepEqual(limitState({ count: 7, unit: "words" }, has), { unit: "words", used: 8, max: 7, left: 0, over: 1, percent: 100 });
  assert.deepEqual(limitState({ count: 66, unit: "chars" }, has), { unit: "chars", used: 66, max: 66, left: 0, over: 0, percent: 100 });
  assert.deepEqual(limitState({ count: 65, unit: "chars" }, has), { unit: "chars", used: 66, max: 65, left: 0, over: 1, percent: 100 });
  // Jeden znak przed limitem to jeszcze nie sto procent.
  assert.equal(limitState({ count: 1000, unit: "chars" }, { words: 150, chars: 999 }).percent, 99);
});

test("limit w stronach liczy się w znakach: strona to 1800 znaków ze spacjami, bez końców wierszy", () => {
  assert.equal(PAGE_CHARS, 1800);
  const page = "a".repeat(1800);
  assert.deepEqual(limitState({ count: 1, unit: "pages" }, counts(page)), { unit: "chars", used: 1800, max: 1800, left: 0, over: 0, percent: 100 });
  // Koniec wiersza nie jest znakiem: dwa akapity po 900 znaków to dalej jedna strona.
  assert.equal(limitState({ count: 1, unit: "pages" }, counts(`${"a".repeat(900)}\n\n${"b".repeat(900)}`)).over, 0);
  assert.equal(limitState({ count: 1, unit: "pages" }, counts(`${page}b`)).over, 1);
  assert.deepEqual(limitState({ count: 2.5, unit: "pages" }, { words: 0, chars: 4000 }), { unit: "chars", used: 4000, max: 4500, left: 500, over: 0, percent: 88 });
  assert.equal(limitState({ count: 0.1, unit: "pages" }, { words: 0, chars: 0 }).max, 180);
});

test("pusty tekst z ustawionym limitem nie jest pustą kartką do sprzątnięcia", () => {
  let lib = fold([created("a")]);
  assert.equal(isBlankWork(lib.works.a as NonNullable<typeof lib.works.a>), true);
  lib = fold([limited({ count: 1800, unit: "chars" })], lib);
  assert.equal(isBlankWork(lib.works.a as NonNullable<typeof lib.works.a>), false);
  // Urządzenie, na którym autor założył tekst i wyszedł, sprząta tylko tekst nadal pusty.
  lib = fold([ev("work.trashed", { workId: "a", ifBlank: true }, "Telefon")], lib);
  assert.equal(lib.works.a?.trashed, false);
  // Po zniesieniu limitu tekst znowu jest pustą kartką.
  lib = fold([limited(null), ev("work.trashed", { workId: "a", ifBlank: true }, "Telefon")], lib);
  assert.equal(lib.works.a?.trashed, true);
});

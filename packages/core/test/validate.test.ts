import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  MAX_TEXT,
  apply,
  emptyLibrary,
  entryOf,
  isBlankWork,
  isIsoDate,
  isIsoInstant,
  joinTranscript,
  validate,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `v${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Zdarzenie o dowolnym kształcie: tak, jak mogłoby przyjść z zepsutej albo cudzej przeglądarki. */
function raw(type: string, payload: unknown, extra: Record<string, unknown> = {}): AnyDraftEvent {
  return { id: `v${++n}`, at: "2026-12-20T10:00:00.000Z", device: "test", type, payload, ...extra } as unknown as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], lib: Library = emptyLibrary()): Library {
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const SHA = "a".repeat(64);
const blank = (workId: string) => ev("work.created", { workId, revisionId: `${workId}-r1`, title: "", shelf: "Dziennik", date: null, text: "", origin: "editor" });
const written = (workId: string) => ev("work.created", { workId, revisionId: `${workId}-r1`, title: "Latarnia", shelf: "Teczka", date: null, text: "Mgła zeszła nad ranem.", origin: "editor" });

test("data musi istnieć w kalendarzu, a chwila zdarzenia mieć pełny zapis", () => {
  assert.equal(isIsoDate("2026-02-28"), true);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("2026-02-29"), false, "rok nieprzestępny");
  assert.equal(isIsoDate("2026-02-31"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("2026-00-10"), false);
  assert.equal(isIsoDate("0202-05-01"), true, "dawny rok jest poprawną datą");
  assert.equal(isIsoDate("2026-7-1"), false);
  assert.equal(isIsoDate(20260701), false);

  assert.equal(isIsoInstant("2026-07-20T18:30:00.000Z"), true);
  assert.equal(isIsoInstant("2026-07-20T18:30:00+02:00"), true);
  assert.equal(isIsoInstant("2026-07-20T18:30Z"), true);
  assert.equal(isIsoInstant("2026-07-20"), false, "sama data to nie chwila");
  assert.equal(isIsoInstant("2026-02-31T10:00:00.000Z"), false);
  assert.equal(isIsoInstant("wczoraj"), false);
  assert.equal(isIsoInstant(null), false);

  const lib = fold([written("w1")]);
  assert.match(validate(lib, ev("work.updated", { workId: "w1", date: "2026-02-31" }), true) ?? "", /data/);
  assert.equal(validate(lib, ev("work.updated", { workId: "w1", date: "2026-02-28" }), true), null);
  assert.match(validate(lib, raw("work.updated", { workId: "w1", title: "x" }, { at: "2026-12-20" }), true) ?? "", /poprawnej daty/);
});

test("nazwy dziedziczone po każdym obiekcie nie są identyfikatorami ani zbiorami", () => {
  const record: Record<string, number> = { latarnia: 1 };
  assert.equal(entryOf(record, "latarnia"), 1);
  for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) assert.equal(entryOf(record, key), undefined, key);
  assert.equal(entryOf(record, 7), undefined);
  assert.equal(entryOf(record, undefined), undefined);

  const lib = fold([written("w1")]);
  // Tekst o takim identyfikatorze „istniałby” już w pustej bibliotece i zepsuł ją przy składaniu.
  for (const id of ["constructor", "__proto__", "toString"]) {
    assert.notEqual(validate(lib, ev("work.created", { workId: id, revisionId: "r-x", title: "", shelf: "Teczka", date: null, text: "", origin: "editor" }), true), null, `tekst ${id}`);
    assert.notEqual(validate(lib, ev("work.updated", { workId: id, title: "x" }), true), null, `zmiana ${id}`);
    assert.notEqual(validate(lib, ev("work.trashed", { workId: id }), true), null, `kosz ${id}`);
    assert.notEqual(validate(lib, ev("capture.added", { captureId: id, kind: "text", text: "x", blobs: [] }), true), null, `zapisek ${id}`);
    assert.notEqual(validate(lib, ev("capture.discarded", { captureId: id }), true), null, `odrzucenie ${id}`);
    assert.notEqual(validate(lib, ev("work.created", { workId: `w-${id}`, revisionId: `r-${id}`, title: "", shelf: id, date: null, text: "", origin: "editor" }), true), null, `zbiór ${id}`);
    assert.notEqual(validate(lib, ev("shelf.set", { shelf: id, kind: "book" }), true), null, `ustawienia zbioru ${id}`);
  }
  // Zdarzenie, które mimo wszystko trafiło do dziennika (starszy serwer), nie psuje składania.
  const odd = apply(lib, ev("work.updated", { workId: "__proto__", title: "x" }));
  assert.deepEqual(Object.keys(odd.works), ["w1"]);
  assert.equal(({} as Record<string, unknown>).title, undefined, "prototyp obiektów zostaje nietknięty");
});

test("zdarzenie o złym kształcie nie przechodzi", () => {
  const lib = fold([written("w1")]);
  assert.match(validate(lib, raw("work.updated", null), true) ?? "", /nie ma treści/);
  assert.match(validate(lib, raw("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "w1-r1", text: "x".repeat(MAX_TEXT + 1), origin: "editor" }), true) ?? "", /za długi/);
  assert.equal(validate(lib, raw("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "w1-r1", text: "x".repeat(MAX_TEXT), origin: "editor" }), true), null);
  assert.notEqual(validate(lib, raw("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "w1-r1", text: 7, origin: "editor" }), true), null);
  assert.notEqual(validate(lib, raw("work.updated", { workId: "w1", tags: "morze" }), true), null, "etykiety to lista");
  assert.notEqual(validate(lib, raw("work.updated", { workId: "w1", title: "t".repeat(301) }), true), null);
  assert.notEqual(validate(lib, raw("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: "krótki", mime: "image/jpeg", name: "a.jpg", size: 1 }] }), true), null, "zły skrót pliku");
  assert.notEqual(validate(lib, raw("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: "nie lista" }), true), null);
  assert.equal(validate(lib, raw("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA, mime: "image/jpeg", name: "a.jpg", size: 1 }] }), true), null);
  assert.notEqual(validate(lib, raw("work.trashed", { workId: "w1", ifBlank: "tak" }), true), null);
  assert.notEqual(validate(lib, raw("capture.text-set", { captureId: "c0", text: "x" }), true), null, "nie ma takiego zapisku");
});

test("pusty tekst to tylko taki, w którym autor niczego nie zostawił", () => {
  const empty = { title: "", text: "  \n", revisionCount: 1, tags: [] };
  assert.equal(isBlankWork(empty), true);
  assert.equal(isBlankWork({ ...empty, title: "Sen" }), false);
  assert.equal(isBlankWork({ ...empty, text: "słowo" }), false);
  assert.equal(isBlankWork({ ...empty, revisionCount: 2 }), false);
  assert.equal(isBlankWork({ ...empty, tags: ["morze"] }), false);
  assert.equal(isBlankWork({ ...empty, synopsis: "O latarniku." }), false, "streszczenie");
  assert.equal(isBlankWork({ ...empty, time: "21:40" }), false, "godzina");
  assert.equal(isBlankWork({ ...empty, place: "Hel" }), false, "miejsce");
  assert.equal(isBlankWork({ ...empty, status: "draft" }), false, "etap");
  assert.equal(isBlankWork({ ...empty, synopsis: "  ", place: " " }), true, "same odstępy to nadal nic");
});

test("warunkowe wyrzucenie do kosza nie rusza tekstu, w którym coś już jest", () => {
  // Urządzenie A porzuca świeży, pusty wpis; urządzenie B zdążyło w nim coś napisać.
  let lib = fold([blank("w1"), blank("w2"), blank("w3")]);
  lib = fold([ev("work.revised", { workId: "w2", revisionId: "w2-r2", baseRevisionId: "w2-r1", text: "Pierwsze zdanie z telefonu.", origin: "editor" }), ev("work.updated", { workId: "w3", synopsis: "Plan sceny." })], lib);
  lib = fold([ev("work.trashed", { workId: "w1", ifBlank: true }), ev("work.trashed", { workId: "w2", ifBlank: true }), ev("work.trashed", { workId: "w3", ifBlank: true })], lib);
  assert.equal(lib.works.w1?.trashed, true, "pusty trafia do kosza");
  assert.equal(lib.works.w2?.trashed ?? false, false, "tekst z treścią zostaje");
  assert.equal(lib.works.w3?.trashed ?? false, false, "tekst ze streszczeniem zostaje");
  // Zwykłe wyrzucenie działa jak dotąd.
  lib = fold([ev("work.trashed", { workId: "w2" })], lib);
  assert.equal(lib.works.w2?.trashed, true);
});

test("odrzucony zapisek wraca do Zebranych", () => {
  let lib = fold([
    ev("capture.added", { captureId: "c1", kind: "text", text: "Latarnik liczy stopnie.", blobs: [] }),
    ev("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [{ sha: SHA, mime: "image/jpeg", name: "kartka.jpg", size: 10 }] }),
    ev("capture.added", { captureId: "c3", kind: "audio", text: "", blobs: [{ sha: SHA, mime: "audio/mp4", name: "mysl.m4a", size: 10 }] }),
    ev("capture.added", { captureId: "c4", kind: "text", text: "Zostaje w Zebranych.", blobs: [] }),
  ]);
  lib = apply(lib, ev("capture.transcribed", { captureId: "c3", text: "Przepisana myśl.", engine: "Whisper" }));
  lib = fold([ev("capture.discarded", { captureId: "c1" }), ev("capture.discarded", { captureId: "c2" }), ev("capture.discarded", { captureId: "c3" })], lib);
  assert.deepEqual([lib.captures.c1?.status, lib.captures.c2?.status, lib.captures.c3?.status], ["discarded", "discarded", "discarded"]);

  lib = fold([ev("capture.restored", { captureId: "c1" }), ev("capture.restored", { captureId: "c2" }), ev("capture.restored", { captureId: "c3" }), ev("capture.restored", { captureId: "c4" })], lib);
  assert.equal(lib.captures.c1?.status, "ready");
  assert.equal(lib.captures.c1?.text, "Latarnik liczy stopnie.");
  // Zdjęcie, którego nikt nie przepisał, wraca z możliwością ponowienia, a nie jako „gotowe” bez treści.
  assert.equal(lib.captures.c2?.status, "failed");
  assert.match(lib.captures.c2?.error ?? "", /bez przepisanej treści/);
  assert.equal(lib.captures.c2?.blobs.length, 1, "załącznik zostaje przy zapisku");
  assert.equal(lib.captures.c3?.status, "ready");
  assert.equal(lib.captures.c4?.status, "ready", "zapisek, którego nikt nie odrzucił, zostaje bez zmian");

  assert.match(validate(lib, ev("capture.restored", { captureId: "nie-ma" }), true) ?? "", /Nie ma takiego zapisku/);
  // Zapisek odłożony jako tekst nie „wraca”: nie był odrzucony.
  lib = fold([written("w1"), ev("capture.filed", { captureId: "c4", workId: "w1" }), ev("capture.restored", { captureId: "c4" })], lib);
  assert.equal(lib.captures.c4?.status, "filed");
});

test("poprawka zapisku nie kasuje treści, która doszła w międzyczasie", () => {
  const photo = ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA, mime: "image/jpeg", name: "kartka.jpg", size: 10 }] });
  const transcribed = (text: string) => ev("capture.transcribed", { captureId: "c1", text, engine: "Claude" });
  const edit = (text: string, seen?: string) => ev("capture.text-set", { captureId: "c1", text, ...(seen === undefined ? {} : { seen }) });

  // Autor dopisał notatkę, zanim zobaczył przepisaną kartkę; serwer dostał ją po przepisaniu.
  let lib = fold([photo]);
  lib = apply(lib, transcribed("Schody w latarni mają sto stopni."));
  lib = fold([edit("Do rozdziału trzeciego.", "")], lib);
  assert.equal(lib.captures.c1?.text, "Do rozdziału trzeciego.\n\nSchody w latarni mają sto stopni.");

  // Zwykła poprawka przepisanej treści: autor widział to, co jest, więc ją zastępuje.
  lib = fold([edit("Do rozdziału trzeciego.\n\nSchody w latarni mają sto jeden stopni.", lib.captures.c1?.text)], lib);
  assert.equal(lib.captures.c1?.text, "Do rozdziału trzeciego.\n\nSchody w latarni mają sto jeden stopni.");

  // Kolejne zapisy w trakcie pisania: serwer dokleił przepisaną treść pod pierwszym, drugi jej nie gubi ani nie dubluje.
  lib = fold([photo]);
  lib = fold([edit("Notatka", "")], lib);
  lib = apply(lib, transcribed(joinTranscript(lib.captures.c1?.text ?? "", "Schody w latarni.")));
  assert.equal(lib.captures.c1?.text, "Notatka\n\nSchody w latarni.");
  lib = fold([edit("Notatka z dopiskiem", "Notatka")], lib);
  assert.equal(lib.captures.c1?.text, "Notatka z dopiskiem\n\nSchody w latarni.");

  // Poprawka, która sama zawiera już to, co doszło, nie dokleja tego drugi raz.
  lib = fold([edit("Notatka z dopiskiem\n\nSchody w latarni. I taras.", "Notatka z dopiskiem")], lib);
  assert.equal(lib.captures.c1?.text, "Notatka z dopiskiem\n\nSchody w latarni. I taras.");

  // Autor wyczyścił swoją notatkę, a w międzyczasie doszła przepisana kartka: zostaje kartka.
  lib = fold([photo, edit("Notatka", "")]);
  lib = apply(lib, transcribed("Notatka\n\nSchody w latarni."));
  lib = fold([edit("", "Notatka")], lib);
  assert.equal(lib.captures.c1?.text, "Schody w latarni.");

  // Dwie różne poprawki tej samej treści z dwóch urządzeń: zostają obie.
  lib = fold([photo]);
  lib = apply(lib, transcribed("Schody w latarni."));
  lib = fold([edit("Schody w latarni, kręte.", "Schody w latarni."), edit("Schody w starej latarni.", "Schody w latarni.")], lib);
  assert.equal(lib.captures.c1?.text, "Schody w starej latarni.\n\nSchody w latarni, kręte.");

  // Zdarzenie bez pola „seen” (starsza aplikacja) działa jak dotąd: zastępuje treść.
  lib = fold([edit("Tylko to.")], lib);
  assert.equal(lib.captures.c1?.text, "Tylko to.");
  assert.notEqual(validate(lib, raw("capture.text-set", { captureId: "c1", text: "x", seen: 7 }), true), null);
});

test("poprawka w trakcie przepisywania nie kończy czekania na przepisaną treść", () => {
  const photo = ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: SHA, mime: "image/jpeg", name: "kartka.jpg", size: 10 }] });
  const edit = (text: string, seen?: string) => ev("capture.text-set", { captureId: "c1", text, ...(seen === undefined ? {} : { seen }) });

  // Zapisek czeka na serwer albo jest właśnie przepisywany: notatka autora niczego tu nie kończy.
  let lib = fold([photo, edit("Notatka", "")]);
  assert.deepEqual([lib.captures.c1?.status, lib.captures.c1?.text], ["new", "Notatka"]);
  lib = fold([edit("Notatka dłuższa", "Notatka")], apply(lib, ev("capture.processing", { captureId: "c1" })));
  assert.deepEqual([lib.captures.c1?.status, lib.captures.c1?.text], ["processing", "Notatka dłuższa"]);
  // Przepisanie kończy czekanie, a nieudane zostawia tekst autora i przycisk ponowienia.
  assert.equal(apply(lib, ev("capture.transcribed", { captureId: "c1", text: "Notatka dłuższa\n\nSchody.", engine: "Claude" })).captures.c1?.status, "ready");
  const failed = apply(lib, ev("capture.failed", { captureId: "c1", error: "Brak sieci." }));
  assert.deepEqual([failed.captures.c1?.status, failed.captures.c1?.text], ["failed", "Notatka dłuższa"]);
  // Po nieudanym przepisaniu poprawka robi z zapisku zwykły, gotowy do odłożenia.
  assert.equal(fold([edit("Przepisane ręcznie.", "Notatka dłuższa")], failed).captures.c1?.status, "ready");

  // Zdarzenie starszej aplikacji (bez „seen”) składa się jak zawsze: dawny dziennik daje ten sam stan.
  assert.equal(fold([photo, edit("Notatka")]).captures.c1?.status, "ready");
  assert.equal(fold([edit("Notatka")], apply(fold([photo]), ev("capture.processing", { captureId: "c1" }))).captures.c1?.status, "ready");
});

test("dopisek autora zostaje nad przepisaną treścią", () => {
  assert.equal(joinTranscript("", "Przepisane."), "Przepisane.");
  assert.equal(joinTranscript("  ", "Przepisane."), "Przepisane.");
  assert.equal(joinTranscript("Moja notatka.", "Przepisane."), "Moja notatka.\n\nPrzepisane.");
  assert.equal(joinTranscript("Moja notatka.", ""), "Moja notatka.", "puste przepisanie nie kasuje notatki");
  assert.equal(joinTranscript("Przepisane.", "Przepisane."), "Przepisane.", "ponowne przepisanie tego samego");
  assert.equal(joinTranscript("Notatka.\n\nPrzepisane.", "Przepisane."), "Notatka.\n\nPrzepisane.", "treść już jest w zapisku");
});

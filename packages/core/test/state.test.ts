import assert from "node:assert/strict";
import { test } from "node:test";
import {
  byEntryTime,
  type AnyDraftEvent,
  apply,
  countWords,
  emptyLibrary,
  excerpt,
  fold,
  shelfViews,
  validate,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(
  type: T,
  payload: Extract<AnyDraftEvent, { type: T }>["payload"],
  at = "2026-12-20T10:00:00.000Z",
): AnyDraftEvent {
  return { id: `e${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

function created(workId = "w1") {
  return ev("work.created", {
    workId,
    revisionId: `${workId}-r1`,
    title: "Księżycowy Stwór",
    shelf: "Krótkie",
    date: "2015-07-19",
    text: "Żółć wędrowała nocą.",
    origin: "editor",
  });
}

test("utwór powstaje i zbiera wersje", () => {
  let lib = apply(emptyLibrary(), created());
  assert.equal(lib.works.w1?.revisionCount, 1);
  lib = apply(
    lib,
    ev(
      "work.revised",
      { workId: "w1", revisionId: "w1-r2", baseRevisionId: "w1-r1", text: "Żółć wędrowała nocą i dniem.", origin: "editor" },
      "2026-12-20T11:00:00.000Z",
    ),
  );
  assert.equal(lib.works.w1?.text, "Żółć wędrowała nocą i dniem.");
  assert.equal(lib.works.w1?.headRevisionId, "w1-r2");
  assert.equal(lib.works.w1?.revisionCount, 2);
  assert.equal(lib.works.w1?.updatedAt, "2026-12-20T11:00:00.000Z");
});

test("apply nie zmienia poprzedniego stanu ani nietkniętych utworów", () => {
  const a = apply(apply(emptyLibrary(), created("w1")), created("w2"));
  const b = apply(a, ev("work.updated", { workId: "w1", title: "Nowy tytuł" }));
  assert.equal(a.works.w1?.title, "Księżycowy Stwór");
  assert.equal(b.works.w1?.title, "Nowy tytuł");
  assert.equal(a.works.w2, b.works.w2);
});

test("walidacja odrzuca zdarzenia bez sensu", () => {
  const lib = apply(emptyLibrary(), created());
  assert.match(validate(lib, created(), true) ?? "", /już istnieje/);
  assert.match(
    validate(lib, ev("work.revised", { workId: "brak", revisionId: "r", baseRevisionId: null, text: "", origin: "editor" }), true) ?? "",
    /Nie ma takiego tekstu/,
  );
  assert.match(validate(lib, ev("work.updated", { workId: "w1", date: "wczoraj" }), true) ?? "", /data/);
  assert.equal(validate(lib, ev("work.updated", { workId: "w1", date: null }), true), null);
});

test("zdarzeń serwera nie da się wysłać z przeglądarki", () => {
  const lib = apply(
    emptyLibrary(),
    ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: "a".repeat(64), mime: "image/jpeg", size: 1, name: "k.jpg" }] }),
  );
  const transcribed = ev("capture.transcribed", { captureId: "c1", text: "tekst", engine: "x" });
  assert.match(validate(lib, transcribed, true) ?? "", /nie można wysłać/);
  assert.equal(validate(lib, transcribed, false), null);
});

test("seria zdjęć: prośba o podział zostaje przy zapisku, a wydzielony zapisek pamięta, skąd pochodzi", () => {
  const blob = { sha: "a".repeat(64), mime: "image/jpeg", size: 1, name: "k.jpg" };
  let lib = apply(emptyLibrary(), { ...ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [blob], split: true }), device: "iPhone" });
  assert.equal(lib.captures.c1?.split, true);
  const part = { ...ev("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [blob], from: "c1" }), device: "serwer" };
  assert.match(validate(lib, part, true) ?? "", /po stronie serwera/);
  assert.equal(validate(lib, part, false), null);
  const orphan = ev("capture.added", { captureId: "c3", kind: "photo", text: "", blobs: [blob], from: "nie-ma" });
  assert.match(validate(lib, orphan, false) ?? "", /istniejącej serii/);
  lib = apply(lib, part);
  assert.deepEqual([lib.captures.c2?.from, lib.captures.c2?.device, lib.captures.c2?.split], ["c1", "iPhone", undefined]);
});

test("nagranie z pliku pamięta, kiedy powstało; zła data jest odrzucana", () => {
  const blob = { sha: "b".repeat(64), mime: "audio/mp4", size: 1, name: "Sen.m4a" };
  const added = ev("capture.added", { captureId: "n1", kind: "audio", text: "", blobs: [blob], recorded: { date: "2026-10-21", time: "02:56" } });
  assert.equal(validate(emptyLibrary(), added, true), null);
  const lib = apply(emptyLibrary(), added);
  assert.deepEqual(lib.captures.n1?.recorded, { date: "2026-10-21", time: "02:56" });
  // sama data, bez godziny, też jest w porządku
  assert.equal(validate(lib, ev("capture.added", { captureId: "n2", kind: "audio", text: "", blobs: [blob], recorded: { date: "2026-10-21", time: null } }), true), null);
  for (const recorded of [{ date: "21.10.2026", time: "02:56" }, { date: "2026-10-21", time: "2:56" }, { date: "2026-10-21" }, null]) {
    const bad = ev("capture.added", { captureId: "n3", kind: "audio", text: "", blobs: [blob], recorded } as never);
    assert.match(validate(lib, bad, true) ?? "", /Zła data nagrania/);
  }
  // zapisek bez tej informacji wygląda jak dotąd
  assert.equal("recorded" in (apply(lib, ev("capture.added", { captureId: "n4", kind: "audio", text: "", blobs: [blob] })).captures.n4 ?? {}), false);
});

test("nagranie podyktowane do tekstu pamięta, do którego, a zapisek bez tego pola składa się jak dotąd", () => {
  const blob = { sha: "c".repeat(64), mime: "audio/mp4", size: 10, name: "scena.m4a" };
  const dictated = ev("capture.added", { captureId: "d1", kind: "audio", text: "", blobs: [blob], into: "w1" });
  // Tekst nie musi istnieć w chwili sprawdzania: mógł trafić do kosza albo czeka w kolejce innego urządzenia.
  assert.equal(validate(emptyLibrary(), dictated, true), null);
  const lib = apply(emptyLibrary(), dictated);
  assert.equal(lib.captures.d1?.into, "w1");
  assert.equal(lib.captures.d1?.status, "new");
  for (const into of ["", 7, null, "__proto__", "x".repeat(300)]) {
    const bad = ev("capture.added", { captureId: "d2", kind: "audio", text: "", blobs: [blob], into } as never);
    assert.match(validate(lib, bad, true) ?? "", /do którego dyktowano/, JSON.stringify(into));
  }
  assert.equal("into" in (apply(lib, ev("capture.added", { captureId: "d3", kind: "audio", text: "", blobs: [blob] })).captures.d3 ?? {}), false);
});

test("zapisek ze zdjęcia przechodzi przez przepisanie do odłożenia na półkę", () => {
  let lib = apply(
    emptyLibrary(),
    ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: "a".repeat(64), mime: "image/jpeg", size: 1, name: "k.jpg" }] }),
  );
  assert.equal(lib.captures.c1?.status, "new");
  lib = apply(lib, ev("capture.processing", { captureId: "c1" }));
  lib = apply(lib, ev("capture.failed", { captureId: "c1", error: "brak klucza" }));
  assert.equal(lib.captures.c1?.status, "failed");
  lib = apply(lib, ev("capture.processing", { captureId: "c1" }));
  assert.equal(lib.captures.c1?.error, undefined);
  lib = apply(lib, ev("capture.transcribed", { captureId: "c1", text: "Sen o morzu", engine: "Claude" }));
  assert.equal(lib.captures.c1?.status, "ready");
  assert.equal(lib.captures.c1?.text, "Sen o morzu");
  lib = apply(lib, created());
  lib = apply(lib, ev("capture.filed", { captureId: "c1", workId: "w1" }));
  // spóźniony wynik przepisywania nie cofa odłożonego zapisku do skrzynki
  lib = apply(lib, ev("capture.transcribed", { captureId: "c1", text: "inny", engine: "Claude" }));
  assert.equal(lib.captures.c1?.status, "filed");
});

test("konflikt wersji jest oznaczany i zdejmowany", () => {
  let lib = apply(emptyLibrary(), created());
  lib = apply(lib, ev("work.diverged", { workId: "w1", revisionId: "b", otherRevisionId: "a" }));
  assert.deepEqual(lib.works.w1?.conflict, { revisionId: "b", otherRevisionId: "a" });
  lib = apply(lib, ev("work.conflict-resolved", { workId: "w1" }));
  assert.equal(lib.works.w1?.conflict, undefined);
});

test("zużycie API sumuje się w miesiącu", () => {
  const used = () =>
    ev("ai.used", { kind: "korekta", model: "m", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.008 });
  const lib = apply(apply(emptyLibrary(), used()), used());
  assert.equal(lib.usage["2026-12"]?.calls, 2);
  assert.ok(Math.abs((lib.usage["2026-12"]?.costUsd ?? 0) - 0.016) < 1e-9);
});

test("półki liczą utwory poza koszem", () => {
  let lib = apply(apply(emptyLibrary(), created("w1")), created("w2"));
  lib = apply(lib, ev("work.updated", { workId: "w2", shelf: "Sennik" }));
  lib = apply(lib, ev("work.trashed", { workId: "w1" }));
  assert.deepEqual(shelfViews(lib).map((s) => [s.name, s.works.length]), [["Krótkie", 0], ["Sennik", 1]].filter(([, n]) => n !== 0));
});

test("narzędzia tekstowe", () => {
  assert.equal(fold("Zażółć GĘŚLĄ jaźń"), "zazolc gesla jazn");
  assert.equal(countWords("Biało-czerwona flaga, 2 maszty — i nic."), 6);
  assert.equal(excerpt("# Tytuł\n\nPierwsze *zdanie* snu."), "Pierwsze zdanie snu.");
});

test("propozycja dla zapisku: zbiór, tytuł oraz data i godzina z kartki; zostaje po odłożeniu", () => {
  let lib = apply(
    emptyLibrary(),
    ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [{ sha: "a".repeat(64), mime: "image/jpeg", size: 1, name: "k.jpg" }] }),
  );
  const suggested = ev("capture.suggested", { captureId: "c1", shelf: "Sennik", title: "Latarnia", date: "2026-03-12", time: "21:40", reason: "Zapis snu." });
  assert.match(validate(lib, suggested, true) ?? "", /nie można wysłać/);
  assert.equal(validate(lib, suggested, false), null);
  assert.match(validate(lib, ev("capture.suggested", { captureId: "c1", shelf: null, title: "", date: "12.03.2026", time: null, reason: "" }), false) ?? "", /RRRR-MM-DD/);
  assert.match(validate(lib, ev("capture.suggested", { captureId: "c1", shelf: null, title: "", date: null, time: "25:00", reason: "" }), false) ?? "", /GG:MM/);
  assert.match(validate(lib, ev("capture.suggested", { captureId: "brak", shelf: null, title: "", date: null, time: null, reason: "" }), false) ?? "", /Nie ma takiego zapisku/);

  lib = apply(lib, ev("capture.transcribed", { captureId: "c1", text: "Sen o latarni", engine: "Claude" }));
  lib = apply(lib, suggested);
  assert.deepEqual(lib.captures.c1?.suggestion, { shelf: "Sennik", title: "Latarnia", date: "2026-03-12", time: "21:40", reason: "Zapis snu." });
  assert.equal(lib.captures.c1?.status, "ready");
  // Poprawka tekstu przez autora nie kasuje propozycji, a odłożony zapisek ją pamięta: z tego uczy się podpowiedź.
  lib = apply(lib, ev("capture.text-set", { captureId: "c1", text: "Sen o latarni morskiej" }));
  lib = apply(lib, created());
  lib = apply(lib, ev("capture.filed", { captureId: "c1", workId: "w1" }));
  assert.equal(lib.captures.c1?.suggestion?.shelf, "Sennik");
});

test("godzina i miejsce pisania: przy tworzeniu, zmiana i usunięcie; kolejność wpisów jednego dnia", () => {
  const base = { revisionId: "r", shelf: "Dziennik", date: "2026-03-12", text: "Wpis", origin: "editor" as const };
  const evening = ev("work.created", { ...base, workId: "wieczor", title: "Wieczór", time: "21:40", place: "  Kraków, Planty " });
  assert.equal(validate(emptyLibrary(), evening, true), null);
  assert.match(validate(emptyLibrary(), ev("work.created", { ...base, workId: "x", title: "", time: "9:5" }), true) ?? "", /GG:MM/);
  assert.match(validate(emptyLibrary(), ev("work.created", { ...base, workId: "x", title: "", place: "a".repeat(301) }), true) ?? "", /miejsca/);

  let lib = apply(emptyLibrary(), evening);
  assert.equal(lib.works.wieczor?.time, "21:40");
  assert.equal(lib.works.wieczor?.place, "Kraków, Planty");
  // Wpis poranny dopisany później niż wieczorny i tak stoi przed nim, bo liczy się godzina pisania.
  lib = apply(lib, ev("work.created", { ...base, workId: "rano", title: "Rano", time: "06:15" }, "2099-01-01T00:00:00.000Z"));
  lib = apply(lib, ev("work.created", { ...base, workId: "bez-daty", title: "Luźny", date: null }));
  assert.deepEqual(Object.values(lib.works).sort(byEntryTime).map((w) => w.id), ["rano", "wieczor", "bez-daty"]);

  assert.match(validate(lib, ev("work.updated", { workId: "rano", time: "24:00" }), true) ?? "", /GG:MM/);
  lib = apply(lib, ev("work.updated", { workId: "rano", time: null, place: "Gdynia" }));
  assert.equal(lib.works.rano?.time, undefined);
  assert.equal(lib.works.rano?.place, "Gdynia");
  lib = apply(lib, ev("work.updated", { workId: "rano", place: " " }));
  assert.equal(lib.works.rano?.place, undefined);
  // Zmiana innych pól nie rusza godziny ani miejsca.
  lib = apply(lib, ev("work.updated", { workId: "wieczor", title: "Późny wieczór" }));
  assert.equal(lib.works.wieczor?.time, "21:40");
});

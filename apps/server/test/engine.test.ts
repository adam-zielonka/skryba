import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent, StoredEvent } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import { photoBatches } from "../src/ai.ts";
import { CaptureProcessor, filingContext } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "skryba-test-"));
}

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at?: string): AnyDraftEvent {
  n += 1;
  return { id: `e${n}`, at: at ?? `2026-12-20T10:00:${String(n % 60).padStart(2, "0")}.000Z`, device: "test", type, payload } as AnyDraftEvent;
}

const created = () =>
  ev("work.created", { workId: "w1", revisionId: "r1", title: "Próba", shelf: "Szkice", date: null, text: "Jedno zdanie.", origin: "editor" });

test("zdarzenia trafiają do dziennika i odtwarzają stan po restarcie", () => {
  const dir = tempDir();
  let store = new Store(dir);
  let engine = new Engine(store);
  const result = engine.dispatch(
    [created(), ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: "Jedno zdanie. I drugie.", origin: "editor" })],
    true,
  );
  assert.deepEqual(result.rejected, []);
  assert.equal(result.seq, 2);
  store.close();

  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.snapshot().seq, 2);
  assert.equal(engine.state.works.w1?.text, "Jedno zdanie. I drugie.");
  assert.equal(store.revisionText("w1", "r1"), "Jedno zdanie.");
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("ponowne wysłanie tego samego zdarzenia niczego nie dubluje", () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  const event = created();
  engine.dispatch([event], true);
  const again = engine.dispatch([event], true);
  assert.deepEqual(again.accepted, [event.id]);
  assert.equal(again.seq, 1);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("dwie wersje z tej samej podstawy: obie zostają w historii, utwór dostaje znacznik", () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  const seen: StoredEvent[] = [];
  engine.subscribe((event) => seen.push(event));
  engine.dispatch(
    [
      created(),
      ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: "Z komputera.", origin: "editor" }),
      ev("work.revised", { workId: "w1", revisionId: "r3", baseRevisionId: "r1", text: "Z telefonu.", origin: "editor" }),
    ],
    true,
  );
  assert.deepEqual(engine.state.works.w1?.conflict, { revisionId: "r3", otherRevisionId: "r2" });
  assert.deepEqual(seen.map((e) => e.type), ["work.created", "work.revised", "work.revised", "work.diverged"]);
  assert.deepEqual(store.revisions("w1").map((r) => r.id).sort(), ["r1", "r2", "r3"]);
  assert.equal(store.revisionText("w1", "r2"), "Z komputera.");
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("historia: kolejność według daty tekstu, nazwy wersji, liczba słów", () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  engine.dispatch(
    [
      created(),
      // wersja zaimportowana później, ale powstała dawniej, ląduje niżej na liście
      ev("work.revised", { workId: "w1", revisionId: "stara", baseRevisionId: null, text: "Dawna wersja tekstu.", origin: "import" }, "2015-07-19T08:00:00.000Z"),
      ev("revision.labeled", { workId: "w1", revisionId: "stara", label: "rękopis" }),
    ],
    false,
  );
  const revisions = store.revisions("w1");
  assert.deepEqual(revisions.map((r) => r.id), ["r1", "stara"]);
  assert.equal(revisions[1]?.label, "rękopis");
  assert.equal(revisions[1]?.words, 3);
  assert.equal(revisions[1]?.origin, "import");
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("przeglądarka nie może podszyć się pod serwer, a błędne zdarzenie nie blokuje reszty paczki", () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  const result = engine.dispatch(
    [
      ev("ai.used", { kind: "x", model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 100 }),
      ev("work.trashed", { workId: "nie-ma" }),
      created(),
    ],
    true,
  );
  assert.equal(result.rejected.length, 2);
  assert.equal(result.accepted.length, 1);
  assert.deepEqual(engine.state.usage, {});
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("załączniki są adresowane treścią", () => {
  const dir = tempDir();
  const store = new Store(dir);
  const a = store.putBlob(Buffer.from("kartka"), "image/jpeg", "a.jpg");
  const b = store.putBlob(Buffer.from("kartka"), "image/jpeg", "b.jpg");
  assert.equal(a.sha, b.sha);
  const found = store.getBlob(a.sha);
  assert.equal(fs.readFileSync(found?.path ?? "", "utf8"), "kartka");
  assert.equal(store.getBlob("../../etc/passwd"), null);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("zdjęcie kartki: po przepisaniu serwer dokłada datę i godzinę z kartki oraz propozycję zbioru, ucząc się z decyzji autora", async () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("zdjęcie"), "image/jpeg", "kartka.jpg");
  engine.dispatch(
    [
      ev("shelf.set", { shelf: "Sennik", kind: "journal", description: "Sny zapisane zaraz po obudzeniu" }),
      ev("shelf.set", { shelf: "Pomysły", kind: "collection" }),
      ev("work.created", { workId: "w1", revisionId: "r1", title: "Latarnia", shelf: "Sennik", date: "2026-03-01", text: "Śniła mi się latarnia.", origin: "capture" }),
      // Wcześniejszy zapisek: Claude proponował Pomysły, autor odłożył go do Sennika.
      ev("capture.added", { captureId: "c0", kind: "text", text: "Śniła mi się latarnia.", blobs: [] }),
      ev("capture.suggested", { captureId: "c0", shelf: "Pomysły", title: "", date: null, time: null, reason: "" }),
      ev("capture.filed", { captureId: "c0", workId: "w1" }),
    ],
    false,
  );
  const context = filingContext(engine.state);
  assert.deepEqual(
    context.shelves.map((s) => [s.name, s.kind, s.description, s.works, s.recentTitles]),
    [
      ["Pomysły", "teczka", "", 0, []],
      ["Sennik", "dziennik", "Sny zapisane zaraz po obudzeniu", 1, ["Latarnia"]],
    ],
  );
  assert.deepEqual(context.examples, [{ excerpt: "Śniła mi się latarnia.", shelf: "Sennik", title: "Latarnia", suggested: "Pomysły" }]);

  const asked: { text: string; shelves: number; examples: number; date: string | null }[] = [];
  let fail = false;
  const ai = {
    available: true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => ({ entries: [{ text: "Znów latarnia, tym razem zgaszona.", date: "2026-03-12", time: "06:15", pages: [1] }] }),
    suggestFiling: async (text: string, shelves: unknown[], examples: unknown[], written: { date: string | null }) => {
      asked.push({ text, shelves: shelves.length, examples: examples.length, date: written.date });
      if (fail) throw new Error("brak sieci");
      return { shelf: "Sennik", title: "Zgaszona latarnia", reason: "Podobne zapiski odkładasz do Sennika." };
    },
  } as unknown as Ai;
  new CaptureProcessor(engine, store, ai, null);
  const settled = async (id: string) => {
    for (let i = 0; i < 200 && engine.state.captures[id]?.status !== "ready"; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 20));
    return engine.state.captures[id];
  };

  engine.dispatch([ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [blob] })], true);
  const first = await settled("c1");
  assert.equal(first?.text, "Znów latarnia, tym razem zgaszona.");
  assert.deepEqual(first?.suggestion, { shelf: "Sennik", title: "Zgaszona latarnia", reason: "Podobne zapiski odkładasz do Sennika.", date: "2026-03-12", time: "06:15" });
  assert.deepEqual(asked, [{ text: "Znów latarnia, tym razem zgaszona.", shelves: 2, examples: 1, date: "2026-03-12" }]);

  // Gdy podpowiedź się nie uda, zapisek i tak jest przepisany, a data z kartki zostaje.
  fail = true;
  engine.dispatch([ev("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [blob] })], true);
  const second = await settled("c2");
  assert.equal(second?.status, "ready");
  assert.deepEqual(second?.suggestion, { shelf: null, title: "", reason: "", date: "2026-03-12", time: "06:15" });
  store.close();
});

test("nagranie z pliku: data i godzina z metadanych stają się propozycją po przepisaniu", async () => {
  const dir = tempDir();
  const store = new Store(dir);
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("dźwięk"), "audio/mp4", "Sen.m4a");
  const asked: { date: string | null; source?: string }[] = [];
  const ai = {
    available: true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "low" }),
    tidyDictation: async (raw: string) => `${raw}.`,
    suggestFiling: async (_text: string, _shelves: unknown[], _examples: unknown[], written: { date: string | null; source?: string }) => {
      asked.push(written);
      return { shelf: null, title: "", reason: "" };
    },
  } as unknown as Ai;
  // polecenie „Whispera” na niby: wypisuje stały tekst
  new CaptureProcessor(engine, store, ai, "echo Śnił mi się kuter {file}");
  const settled = async (id: string) => {
    for (let i = 0; i < 400 && engine.state.captures[id]?.status !== "ready"; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 30));
    return engine.state.captures[id];
  };

  assert.deepEqual(engine.dispatch([ev("capture.added", { captureId: "n1", kind: "audio", text: "", blobs: [blob], recorded: { date: "2026-10-21", time: "02:56" } })], true).rejected, []);
  const first = await settled("n1");
  assert.equal(first?.engine, "Whisper + Claude");
  assert.deepEqual(first?.suggestion, { shelf: null, title: "", reason: "", date: "2026-10-21", time: "02:56" });
  assert.deepEqual(asked, [{ date: "2026-10-21", source: "nagranie" }]);

  // nagranie zrobione w aplikacji nie ma daty z pliku, więc i propozycji daty nie ma
  engine.dispatch([ev("capture.added", { captureId: "n2", kind: "audio", text: "", blobs: [blob] })], true);
  const second = await settled("n2");
  assert.equal(second?.status, "ready");
  assert.equal(second?.suggestion, undefined);
  store.close();
});

test("podłączone urządzenie dostaje zdarzenia zapisku ze zdjęciem po kolei, a błąd jednego słuchacza nie zatrzymuje reszty", async () => {
  const store = new Store(tempDir());
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("zdjęcie"), "image/jpeg", "kartka.jpg");
  const ai = {
    available: false,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => ({ entries: [{ text: "Przepisana kartka.", date: null, time: null, pages: [1] }] }),
  } as unknown as Ai;
  // Kolejność jak na serwerze: najpierw przepisywanie zapisków, potem urządzenia.
  new CaptureProcessor(engine, store, ai, null);
  engine.subscribe(() => {
    throw new Error("zerwane połączenie");
  });
  const seen: string[] = [];
  engine.subscribe((event) => seen.push(`${event.seq} ${event.type}`));

  engine.dispatch([ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [blob] })], true);
  for (let i = 0; i < 200 && engine.state.captures.c1?.status !== "ready"; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(seen, ["1 capture.added", "2 capture.processing", "3 capture.transcribed"]);
  store.close();
});

test("seria zdjęć: każdy wpis z własną datą staje się osobnym zapiskiem ze swoimi kartkami", async () => {
  const store = new Store(tempDir());
  const engine = new Engine(store);
  const pages = ["pierwsza", "druga", "trzecia"].map((name) => store.putBlob(Buffer.from(name), "image/jpeg", `${name}.jpg`));
  const asked: boolean[] = [];
  const ai = {
    available: true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async (_images: unknown[], _today: string, split: boolean) => {
      asked.push(split);
      return {
        entries: [
          { text: "Wpis z poniedziałku.", date: "2026-07-20", time: "20:38", pages: [1, 2] },
          { text: "Wpis z wtorku.", date: "2026-07-21", time: "06:33", pages: [2, 3] },
        ],
      };
    },
    suggestFiling: async () => ({ shelf: null, title: "", reason: "" }),
  } as unknown as Ai;
  new CaptureProcessor(engine, store, ai, null);
  const seen: string[] = [];
  engine.subscribe((event) => seen.push(`${event.seq} ${event.type}`));

  engine.dispatch([{ ...ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: pages, split: true }), device: "iPhone" }], true);
  for (let i = 0; i < 200 && Object.values(engine.state.captures).filter((c) => c.suggestion).length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 30));

  const [first, second] = Object.values(engine.state.captures).sort((a, b) => (a.from ? 1 : 0) - (b.from ? 1 : 0));
  assert.deepEqual([first?.status, first?.text, first?.suggestion?.date, first?.suggestion?.time], ["ready", "Wpis z poniedziałku.", "2026-07-20", "20:38"]);
  assert.deepEqual([second?.status, second?.text, second?.suggestion?.date, second?.suggestion?.time], ["ready", "Wpis z wtorku.", "2026-07-21", "06:33"]);
  assert.equal(second?.from, "c1");
  assert.equal(second?.device, "iPhone");
  assert.deepEqual(second?.blobs.map((blob) => blob.name), ["druga.jpg", "trzecia.jpg"]);
  // Wydzielony zapisek nie jest czytany drugi raz, a urządzenia dostają wszystko po kolei.
  assert.deepEqual(asked, [true]);
  assert.deepEqual(seen, ["1 capture.added", "2 capture.processing", "3 capture.transcribed", "4 capture.added", "5 capture.transcribed", "6 capture.suggested", "7 capture.suggested"]);
  // Przeglądarka nie może sama podać się za wydzielony zapisek.
  assert.equal(engine.dispatch([ev("capture.added", { captureId: "c9", kind: "photo", text: "", blobs: pages, from: "c1" })], true).rejected.length, 1);
  store.close();
});

test("długa seria zdjęć idzie do Claude w częściach mieszczących się w limicie zapytania", () => {
  const image = (bytes: number) => ({ data: { length: bytes } });
  const small = photoBatches(Array.from({ length: 19 }, () => image(1_500_000)));
  assert.deepEqual(small.map((batch) => [batch.first, batch.images.length]), [[0, 8], [8, 8], [16, 3]]);
  const heavy = photoBatches(Array.from({ length: 5 }, () => image(7_000_000)));
  assert.deepEqual(heavy.map((batch) => [batch.first, batch.images.length]), [[0, 2], [2, 2], [4, 1]]);
  assert.deepEqual(photoBatches([]), []);
});

test("po wymianie bazy urządzenie ze starą kopią zaczyna od migawki, a nowe i aktualne — nie", () => {
  const dir = tempDir();
  let store = new Store(dir);
  let engine = new Engine(store);
  engine.dispatch([created(), ev("work.updated", { workId: "w1", title: "Próba druga" }), ev("work.updated", { workId: "w1", title: "Próba trzecia" })], true);
  // Zwykły dziennik: liczy się tylko numer, którego serwer nie ma.
  assert.equal(engine.isForeign(0), false);
  assert.equal(engine.isForeign(2), false);
  assert.equal(engine.isForeign(3), false);
  assert.equal(engine.isForeign(4), true);

  assert.equal(store.markReplaced(), 3);
  store.close();
  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(store.replacedAt(), 3);
  assert.equal(engine.isForeign(0), false, "nowe urządzenie bierze cały dziennik");
  assert.equal(engine.isForeign(2), true, "kopia sprzed wymiany");
  assert.equal(engine.isForeign(3), false, "urządzenie po świeżej migawce");
  engine.dispatch([ev("work.updated", { workId: "w1", title: "Próba czwarta" })], true);
  assert.equal(engine.isForeign(3), false);
  assert.equal(engine.isForeign(4), false);
  store.close();
});

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { AnyDraftEvent, StoredEvent } from "@skryba/core";
import { snapshotChapters, snapshotItems } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import { photoBatches } from "../src/ai.ts";
import { CaptureProcessor, filingContext } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at?: string): AnyDraftEvent {
  n += 1;
  return { id: `e${n}`, at: at ?? `2026-12-20T10:00:${String(n % 60).padStart(2, "0")}.000Z`, device: "test", type, payload } as AnyDraftEvent;
}

const created = () =>
  ev("work.created", { workId: "w1", revisionId: "r1", title: "Próba", shelf: "Szkice", date: null, text: "Jedno zdanie.", origin: "editor" });

test("zdarzenia trafiają do dziennika i odtwarzają stan po restarcie", () => {
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
  const dir = tempDir("test");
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
    ready: () => true,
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
  const dir = tempDir("test");
  const store = new Store(dir);
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("dźwięk"), "audio/mp4", "Sen.m4a");
  const asked: { date: string | null; source?: string }[] = [];
  const ai = {
    available: true,
    ready: () => true,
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

test("nagranie podyktowane do tekstu: serwer nie pyta Claude o zbiór, a jego odłożenie nie jest przykładem decyzji autora", async () => {
  const dir = tempDir("test");
  const store = new Store(dir);
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("dźwięk"), "audio/mp4", "scena.m4a");
  let asked = 0;
  const ai = {
    available: true,
    ready: () => true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "low" }),
    tidyDictation: async (raw: string) => `${raw}.`,
    suggestFiling: async () => {
      asked += 1;
      return { shelf: "Pomysły", title: "Kuter", reason: "" };
    },
  } as unknown as Ai;
  new CaptureProcessor(engine, store, ai, "echo Podyktowane zdanie {file}");
  const settled = async (id: string) => {
    for (let i = 0; i < 400 && engine.state.captures[id]?.status !== "ready"; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 30));
    return engine.state.captures[id];
  };
  engine.dispatch(
    [
      ev("shelf.set", { shelf: "Pomysły", kind: "collection" }),
      ev("work.created", { workId: "w1", revisionId: "r1", title: "Scena", shelf: "Pomysły", date: null, text: "Początek sceny.", origin: "editor" }),
      ev("work.created", { workId: "w2", revisionId: "r2", title: "Inna scena", shelf: "Pomysły", date: null, text: "Coś innego.", origin: "editor" }),
    ],
    false,
  );

  // Dyktowanie do otwartego tekstu: przepisane, ale bez pytania o zbiór i bez propozycji.
  assert.deepEqual(engine.dispatch([ev("capture.added", { captureId: "d1", kind: "audio", text: "", blobs: [blob], into: "w1" })], true).rejected, []);
  const dictated = await settled("d1");
  assert.equal(dictated?.engine, "Whisper + Claude");
  assert.match(dictated?.text ?? "", /Podyktowane zdanie/);
  assert.equal(dictated?.suggestion, undefined);
  assert.equal(asked, 0);
  // Aplikacja odkłada je do tego samego tekstu: przykładów dla Claude od tego nie przybywa.
  engine.dispatch([ev("capture.filed", { captureId: "d1", workId: "w1" })], true);
  assert.deepEqual(filingContext(engine.state).examples, []);

  // Data z pliku dyktowanego nagrania zostaje propozycją daty, dalej bez pytania o zbiór.
  engine.dispatch([ev("capture.added", { captureId: "d2", kind: "audio", text: "", blobs: [blob], into: "w1", recorded: { date: "2026-10-21", time: "02:56" } })], true);
  assert.deepEqual((await settled("d2"))?.suggestion, { shelf: null, title: "", reason: "", date: "2026-10-21", time: "02:56" });
  assert.equal(asked, 0);
  // Autor wyszedł z tekstu, a zapisek odłożył sam, gdzie indziej: to już jego decyzja i przykład.
  engine.dispatch([ev("capture.filed", { captureId: "d2", workId: "w2" })], true);
  assert.deepEqual(
    filingContext(engine.state).examples.map((example) => [example.shelf, example.title]),
    [["Pomysły", "Inna scena"]],
  );

  // Zwykłe nagranie dalej dostaje propozycję zbioru.
  engine.dispatch([ev("capture.added", { captureId: "n1", kind: "audio", text: "", blobs: [blob] })], true);
  assert.deepEqual((await settled("n1"))?.suggestion, { shelf: "Pomysły", title: "Kuter", reason: "", date: null, time: null });
  assert.equal(asked, 1);
  store.close();
});

test("podłączone urządzenie dostaje zdarzenia zapisku ze zdjęciem po kolei, a błąd jednego słuchacza nie zatrzymuje reszty", async () => {
  const store = new Store(tempDir("test"));
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("zdjęcie"), "image/jpeg", "kartka.jpg");
  const ai = {
    available: false,
    ready: () => false,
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
  const store = new Store(tempDir("test"));
  const engine = new Engine(store);
  const pages = ["pierwsza", "druga", "trzecia"].map((name) => store.putBlob(Buffer.from(name), "image/jpeg", `${name}.jpg`));
  const asked: boolean[] = [];
  const ai = {
    available: true,
    ready: () => true,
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

test("ponowne przepisanie serii: już podzielona nie dostaje tych samych zapisków drugi raz, niepodzielona dzieli się teraz", async () => {
  const store = new Store(tempDir("test"));
  const engine = new Engine(store);
  const pages = ["pierwsza", "druga"].map((name) => store.putBlob(Buffer.from(name), "image/jpeg", `${name}.jpg`));
  // Pierwszy odczyt nie rozdziela wpisów, drugi (lepszy model) widzi dwa, trzeci znów dwa.
  const readings = [
    [{ text: "Poniedziałek i wtorek razem.", date: "2026-07-20", time: null, pages: [1, 2] }],
    [
      { text: "Wpis z poniedziałku.", date: "2026-07-20", time: "20:38", pages: [1] },
      { text: "Wpis z wtorku.", date: "2026-07-21", time: "06:33", pages: [2] },
    ],
    [
      { text: "Wpis z poniedziałku, czytelniej.", date: "2026-07-20", time: "20:38", pages: [1] },
      { text: "Wpis z wtorku, czytelniej.", date: "2026-07-21", time: "06:33", pages: [2] },
    ],
  ];
  let asked = 0;
  const ai = {
    available: true,
    ready: () => true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => ({ entries: readings[asked++] ?? [] }),
    suggestFiling: async () => ({ shelf: null, title: "", reason: "" }),
  } as unknown as Ai;
  const captures = new CaptureProcessor(engine, store, ai, null);
  let suggested = 0;
  engine.subscribe((event) => {
    if (event.type === "capture.suggested") suggested++;
  });
  /** Czeka, aż serwer skończy: ostatnim zdarzeniem każdego przepisania jest propozycja dla każdego zapisku. */
  const settle = async (suggestions: number) => {
    for (let i = 0; i < 200 && suggested < suggestions; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(suggested, suggestions);
  };
  const all = () => Object.values(engine.state.captures).sort((a, b) => (a.from ? 1 : 0) - (b.from ? 1 : 0));

  engine.dispatch([ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: pages, split: true })], true);
  await settle(1);
  assert.deepEqual(all().map((capture) => capture.text), ["Poniedziałek i wtorek razem."]);

  // Autor prosi o ponowne przepisanie: serii nikt jeszcze nie podzielił, więc dzieli się teraz.
  captures.request("c1");
  await settle(3);
  assert.deepEqual(all().map((capture) => [capture.text, capture.from ?? null]), [
    ["Poniedziałek i wtorek razem.\n\nWpis z poniedziałku.", null],
    ["Wpis z wtorku.", "c1"],
  ]);

  // Wydzielony wpis autor odłożył jako tekst; kolejne przepisanie serii nie dokłada go jeszcze raz.
  const second = all()[1]?.id ?? "";
  engine.dispatch([ev("work.created", { workId: "w1", revisionId: "r1", title: "Wtorek", shelf: "", date: null, text: "Wpis z wtorku.", origin: "capture" }), ev("capture.filed", { captureId: second, workId: "w1" })], true);
  captures.request("c1");
  await settle(4);
  assert.equal(asked, 3);
  assert.deepEqual(all().map((capture) => [capture.text, capture.status]), [
    ["Poniedziałek i wtorek razem.\n\nWpis z poniedziałku.\n\nWpis z poniedziałku, czytelniej.", "ready"],
    ["Wpis z wtorku.", "filed"],
  ]);
  store.close();
});

test("ponowne przepisanie potwierdzone, zanim przyszła propozycja zbioru, rusza po niej; prośba z kolejki przeżywa restart", async () => {
  const dir = tempDir("test");
  const store = new Store(dir);
  const engine = new Engine(store);
  const pages = ["kartka", "inna"].map((name) => store.putBlob(Buffer.from(name), "image/jpeg", `${name}.jpg`));
  let read = 0;
  // Propozycja zbioru czeka, aż test ją puści: przez ten czas karta jest już gotowa, a przebieg na serwerze jeszcze trwa.
  let release: (() => void) | null = null;
  const ai = {
    available: true,
    ready: () => true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => ({ entries: [{ text: `Odczyt ${++read}.`, date: null, time: null, pages: [1] }] }),
    suggestFiling: () =>
      new Promise((resolve) => {
        release = () => resolve({ shelf: null, title: "Tytuł", reason: "" });
      }),
  } as unknown as Ai;
  const captures = new CaptureProcessor(engine, store, ai, null);
  const until = async (done: () => boolean, what: string) => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(done(), what);
  };
  const letGo = () => {
    const go = release;
    release = null;
    go?.();
  };
  let announced = 0;
  engine.subscribe((event) => {
    if (event.type === "capture.processing" && event.payload.captureId === "c1") announced++;
  });
  const processing = () => announced;

  engine.dispatch([ev("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [pages[0] as (typeof pages)[number]] })], true);
  await until(() => engine.state.captures.c1?.status === "ready" && release !== null, "pierwszy odczyt gotowy, serwer czeka na propozycję");

  // Autor widzi gotową kartę i potwierdza „Przepisz ponownie”. Prośba nie przepada: karta od razu pokazuje stan.
  captures.request("c1");
  assert.equal(engine.state.captures.c1?.status, "processing");
  // Ta sama prośba drugi raz niczego nie dokłada.
  captures.request("c1");
  assert.equal(processing(), 2);
  letGo();
  await until(() => read === 2 && engine.state.captures.c1?.status === "ready" && release !== null, "drugi odczyt po zakończeniu pierwszego przebiegu");
  assert.equal(engine.state.captures.c1?.text, "Odczyt 1.\n\nOdczyt 2.");
  assert.equal(processing(), 2);
  letGo();
  await until(() => engine.state.captures.c1?.suggestion?.title === "Tytuł", "propozycja po drugim odczycie");

  // Prośba o zapisek, który czeka w kolejce za innym: stan widać od razu, a restart serwera jej nie gubi.
  engine.dispatch([ev("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [pages[1] as (typeof pages)[number]] })], true);
  await until(() => engine.state.captures.c2?.status === "ready" && release !== null, "drugi zapisek w toku");
  captures.request("c1");
  assert.equal(engine.state.captures.c1?.status, "processing");
  assert.equal(read, 3);
  store.close();

  const restarted = new Store(dir);
  const again = new Engine(restarted);
  assert.equal(again.state.captures.c1?.status, "processing");
  new CaptureProcessor(again, restarted, ai, null);
  await until(() => again.state.captures.c1?.status === "ready", "po restarcie serwer wraca do prośby");
  assert.equal(again.state.captures.c1?.text, "Odczyt 1.\n\nOdczyt 2.\n\nOdczyt 4.");
  restarted.close();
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
  const dir = tempDir("test");
  let store = new Store(dir);
  let engine = new Engine(store);
  engine.dispatch([created(), ev("work.updated", { workId: "w1", title: "Próba druga" }), ev("work.updated", { workId: "w1", title: "Próba trzecia" })], true);
  // Zwykły dziennik: liczy się tylko numer, którego serwer nie ma.
  assert.equal(engine.isForeign(0), false);
  assert.equal(engine.isForeign(2), false);
  assert.equal(engine.isForeign(3), false);
  assert.equal(engine.isForeign(4), true);

  const resumed = store.markReplaced();
  assert.ok(resumed > 1_000_000, "numeracja przeskakuje daleko za wszystko, co mogło pamiętać urządzenie");
  store.close();
  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(store.replacedAt(), resumed);
  assert.equal(engine.snapshot().seq, resumed, "migawka niesie nowy numer, zanim przybędzie pierwsze zdarzenie");
  assert.equal(engine.isForeign(0), false, "nowe urządzenie bierze cały dziennik");
  assert.equal(engine.isForeign(2), true, "kopia sprzed wymiany");
  assert.equal(engine.isForeign(3), true, "pełna kopia sprzed wymiany też zaczyna od nowa");
  assert.equal(engine.isForeign(resumed), false, "urządzenie po świeżej migawce");
  const result = engine.dispatch([ev("work.updated", { workId: "w1", title: "Próba czwarta" })], true);
  assert.equal(result.seq, resumed + 1, "nowe zdarzenia liczą się zaraz za przeskokiem");
  assert.equal(engine.isForeign(resumed), false);
  assert.equal(engine.isForeign(resumed + 1), false);
  assert.equal(engine.isForeign(resumed + 2), true);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("baza odtworzona ze starszej kopii: urządzenie, które pamięta więcej, zostaje obce także po nowych zmianach", () => {
  const dir = tempDir("test");
  let store = new Store(dir);
  let engine = new Engine(store);
  // Kopia zapasowa ma trzy zdarzenia; utracona baza miała ich dziesięć i tyle pamięta telefon.
  engine.dispatch([created(), ev("work.updated", { workId: "w1", title: "Druga" }), ev("work.updated", { workId: "w1", title: "Trzecia" })], true);
  const resumed = store.markReplaced();
  store.close();
  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.isForeign(10), true);
  // Na komputerze przybywa więcej zmian, niż telefonowi brakowało do swojego numeru.
  for (let i = 0; i < 12; i++) engine.dispatch([ev("work.updated", { workId: "w1", title: `Zmiana ${i}` })], true);
  assert.equal(engine.snapshot().seq, resumed + 12);
  assert.equal(engine.isForeign(10), true, "numer sprzed wymiany nigdy nie staje się znowu ważny");
  assert.equal(engine.isForeign(resumed + 5), false);
  // Druga wymiana przeskakuje jeszcze raz, także gdy od pierwszej nic nie przybyło.
  const again = store.markReplaced();
  assert.ok(again > resumed + 12);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("ta sama kopia zapasowa odtworzona drugi raz: urządzenie zgrane po pierwszym odtworzeniu znowu zaczyna od migawki", () => {
  const backup = tempDir("test");
  let store = new Store(backup);
  new Engine(store).dispatch([created(), ev("work.updated", { workId: "w1", title: "Druga" }), ev("work.updated", { workId: "w1", title: "Trzecia" })], true);
  store.close();
  const restore = (now: number) => {
    const dir = tempDir("test");
    fs.cpSync(backup, dir, { recursive: true });
    const restored = new Store(dir);
    const resumed = restored.markReplaced(now);
    restored.close();
    return { dir, resumed };
  };
  const monday = Date.UTC(2026, 11, 21, 8, 0, 0);

  // Pierwsze odtworzenie; telefon zgrywa się z nim i dostaje pięć nowych zmian.
  const first = restore(monday);
  store = new Store(first.dir);
  let engine = new Engine(store);
  for (let i = 0; i < 5; i++) engine.dispatch([ev("work.updated", { workId: "w1", title: `Po pierwszym ${i}` })], true);
  const phone = engine.snapshot().seq;
  assert.equal(phone, first.resumed + 5);
  assert.equal(engine.isForeign(phone), false);
  store.close();

  // Dysk pada jeszcze raz; ta sama kopia wraca godzinę później. Nie pamięta pierwszego odtworzenia.
  const second = restore(monday + 3_600_000);
  assert.ok(second.resumed > phone, "numeracja zaczyna się za wszystkim, co rozdało pierwsze odtworzenie");
  store = new Store(second.dir);
  engine = new Engine(store);
  assert.equal(engine.isForeign(phone), true);
  // Na komputerze przybywa więcej zmian, niż telefon dostał po pierwszym odtworzeniu.
  for (let i = 0; i < 12; i++) engine.dispatch([ev("work.updated", { workId: "w1", title: `Po drugim ${i}` })], true);
  assert.equal(engine.isForeign(phone), true, "kopia z pierwszego odtworzenia nie staje się znowu ważna");
  assert.equal(engine.isForeign(engine.snapshot().seq), false);
  // Zegar cofnięty między odtworzeniami nie cofa numeracji bazy, która już raz przeskoczyła.
  assert.ok(store.markReplaced(monday - 86_400_000) > engine.snapshot().seq);
  store.close();
  for (const dir of [backup, first.dir, second.dir]) fs.rmSync(dir, { recursive: true });
});

test("zdarzenie dopisane przez słuchacza w trakcie rozsyłania pary zdarzeń trafia za nią i nie cofa numeru", () => {
  const store = new Store(tempDir("test"));
  const engine = new Engine(store);
  engine.dispatch([created(), ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: "Wersja z komputera.", origin: "editor" })], true);
  const seen: string[] = [];
  // Jak przepisywanie zapisków: słuchacz odpowiada własnym zdarzeniem, zanim rozsyłanie się skończy.
  engine.subscribe((event) => {
    if (event.type === "work.revised" && event.payload.revisionId === "r3") engine.dispatch([ev("work.updated", { workId: "w1", title: "Po rozjeździe" })], true);
  });
  engine.subscribe((event) => seen.push(`${event.seq} ${event.type}`));
  // Wersja z telefonu pisana z tej samej podstawy: serwer dopisuje do niej znacznik rozjazdu.
  const result = engine.dispatch([ev("work.revised", { workId: "w1", revisionId: "r3", baseRevisionId: "r1", text: "Wersja z telefonu.", origin: "editor" })], true);
  assert.deepEqual(seen, ["3 work.revised", "4 work.diverged", "5 work.updated"]);
  assert.equal(result.seq, 5);
  assert.equal(engine.snapshot().seq, 5, "numer serwera nie cofa się do środka pary");
  assert.equal(engine.isForeign(5), false, "urządzenie, które dostało wszystko, nie jest obce");
  store.close();
});

test("nazwy odziedziczone po Object nie są identyfikatorami ani zbiorami", () => {
  const dir = tempDir("test");
  let store = new Store(dir);
  let engine = new Engine(store);
  engine.dispatch([created(), ev("capture.added", { captureId: "c1", kind: "text", text: "Myśl", blobs: [] })], true);
  const attempts: AnyDraftEvent[] = [
    ev("work.revised", { workId: "__proto__", revisionId: "rx", baseRevisionId: null, text: "x", origin: "editor" }),
    ev("work.revised", { workId: "constructor", revisionId: "ry", baseRevisionId: null, text: "x", origin: "editor" }),
    ev("work.trashed", { workId: "constructor" }),
    ev("work.updated", { workId: "toString", title: "x" }),
    ev("work.updated", { workId: "w1", shelf: "__proto__" }),
    ev("work.created", { workId: "__proto__", revisionId: "rz", title: "", shelf: "Szkice", date: null, text: "", origin: "editor" }),
    ev("work.created", { workId: "w9", revisionId: "constructor", title: "", shelf: "Szkice", date: null, text: "", origin: "editor" }),
    ev("work.created", { workId: "w9", revisionId: "r9", title: "", shelf: "hasOwnProperty", date: null, text: "", origin: "editor" }),
    ev("capture.text-set", { captureId: "__proto__", text: "x" }),
    ev("capture.discarded", { captureId: "valueOf" }),
    ev("capture.added", { captureId: "constructor", kind: "text", text: "x", blobs: [] }),
    ev("capture.filed", { captureId: "c1", workId: "__proto__" }),
    ev("shelf.set", { shelf: "__proto__", kind: "book" }),
    ev("shelf.set", { shelf: "constructor", kind: "book" }),
    ev("shelf.renamed", { from: "Szkice", to: "toString" }),
    ev("revision.labeled", { workId: "__proto__", revisionId: "r1", label: "x" }),
  ];
  const result = engine.dispatch(attempts, true);
  assert.deepEqual(result.accepted, []);
  assert.equal(result.rejected.length, attempts.length);
  assert.equal(result.seq, 2, "nic z tego nie trafiło do dziennika");
  assert.deepEqual(Object.keys(engine.state.works), ["w1"]);
  assert.deepEqual(Object.keys(engine.state.captures), ["c1"]);
  assert.deepEqual(Object.keys(engine.state.shelves), []);
  store.close();
  // Dziennik da się odtworzyć: żadne z tych zdarzeń nie zatrzymuje startu serwera.
  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.snapshot().seq, 2);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("zdarzenie o złym kształcie dostaje odmowę i nie trafia do dziennika", () => {
  const dir = tempDir("test");
  const store = new Store(dir);
  const engine = new Engine(store);
  engine.dispatch([created(), ev("capture.added", { captureId: "c1", kind: "text", text: "Myśl", blobs: [] })], true);
  const sha = "a".repeat(64);
  const bad = (type: string, payload: unknown): AnyDraftEvent => ev(type as "work.trashed", payload as { workId: string });
  const attempts: AnyDraftEvent[] = [
    bad("work.created", { workId: "w2", revisionId: "r2", title: "Bez tekstu", shelf: "Szkice", date: null, origin: "editor" }),
    bad("work.created", { workId: "w2", revisionId: "r2", title: "Zła data", shelf: "Szkice", date: "2023-02-31", text: "", origin: "editor" }),
    bad("work.created", { workId: "w2", revisionId: "r2", title: "Złe pochodzenie", shelf: "Szkice", date: null, text: "", origin: "obce" }),
    bad("work.created", { workId: "w2", revisionId: "r2", title: "Zły opis", shelf: "Szkice", date: null, text: "", origin: "editor", note: { a: 1 } }),
    bad("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", origin: "editor" }),
    bad("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: { a: 1 }, text: "x", origin: "editor" }),
    bad("capture.added", { captureId: "c2", kind: "text", blobs: [] }),
    bad("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [null] }),
    bad("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [{ sha }] }),
    bad("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [{ sha, mime: "image/jpeg", size: "duży", name: "a.jpg" }] }),
    bad("capture.text-set", { captureId: "c1" }),
    bad("shelf.set", { shelf: "Szkice", color: { a: 1 } }),
    bad("shelf.set", { shelf: "Szkice", goal: 5 }),
    bad("shelf.removed", { shelf: { a: 1 } }),
    bad("revision.labeled", { workId: "w1", revisionId: "r1", label: { a: 1 } }),
    bad("work.updated", { workId: "w1", tags: ["a", 5] }),
    { id: "zly-czas", at: "valueOf Dec 22 2026 10:00:00Z", device: "test", type: "work.trashed", payload: { workId: "w1" } },
    { id: "bez-tresci", at: "2026-12-20T10:00:00.000Z", device: "test", type: "work.trashed", payload: null } as unknown as AnyDraftEvent,
  ];
  for (const attempt of attempts) {
    const result = engine.dispatch([attempt], true);
    assert.deepEqual(result.accepted, [], `${attempt.type}: ${JSON.stringify(attempt.payload)}`);
    assert.equal(result.rejected.length, 1);
    assert.equal(typeof result.rejected[0]?.reason, "string");
  }
  assert.equal(engine.snapshot().seq, 2);
  // Poprawne wersje tych samych zdarzeń przechodzą dalej bez przeszkód.
  const good = engine.dispatch(
    [
      ev("capture.added", { captureId: "c2", kind: "photo", text: "", blobs: [{ sha, mime: "image/jpeg", size: 10, name: "a.jpg" }] }),
      ev("work.created", { workId: "w2", revisionId: "r2", title: "Luty", shelf: "Szkice", date: "2024-02-29", text: "", origin: "editor", note: "opis" }),
      ev("shelf.set", { shelf: "Szkice", kind: "collection", color: "plum", goal: { words: 1000, deadline: null } }),
      ev("revision.labeled", { workId: "w1", revisionId: "r1", label: "pierwsza" }),
    ],
    true,
  );
  assert.deepEqual(good.rejected, []);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("wersja o zajętym identyfikatorze nie zastępuje tamtej w historii", () => {
  const dir = tempDir("test");
  const store = new Store(dir);
  const engine = new Engine(store);
  engine.dispatch([created(), ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: "Druga wersja.", origin: "editor" })], true);
  // Inne zdarzenie, ten sam identyfikator wersji: bieżącej, wcześniejszej albo z innego tekstu.
  const head = engine.dispatch([ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r2", text: "Podmiana bieżącej.", origin: "editor" })], true);
  const older = engine.dispatch([ev("work.revised", { workId: "w1", revisionId: "r1", baseRevisionId: "r2", text: "Podmiana pierwszej.", origin: "editor" })], true);
  const other = engine.dispatch([ev("work.created", { workId: "w2", revisionId: "r1", title: "Inny", shelf: "Szkice", date: null, text: "Inny tekst.", origin: "editor" })], true);
  for (const result of [head, older, other]) {
    assert.deepEqual(result.accepted, []);
    assert.equal(result.rejected[0]?.reason, "Wersja o tym identyfikatorze już istnieje.");
  }
  assert.equal(store.revisionText("w1", "r1"), "Jedno zdanie.");
  assert.equal(store.revisionText("w1", "r2"), "Druga wersja.");
  assert.equal(engine.state.works.w1?.text, "Druga wersja.");
  assert.equal(engine.state.works.w2, undefined);
  assert.equal(engine.snapshot().seq, 2);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("migawka książki: serwer przyjmuje ją od urządzenia, odrzuca złą i po restarcie dalej ma wersje, które wskazuje", () => {
  const dir = tempDir("test");
  let store = new Store(dir);
  let engine = new Engine(store);
  const start = engine.dispatch(
    [
      ev("shelf.set", { shelf: "Szkice", kind: "book" }),
      created(),
      ev("work.revised", { workId: "w1", revisionId: "r2", baseRevisionId: "r1", text: "Jedno zdanie. I drugie.", origin: "editor" }),
    ],
    true,
  );
  assert.deepEqual(start.rejected, []);
  const items = snapshotItems(engine.state, "Szkice");
  assert.deepEqual(items.map((item) => ("work" in item ? [item.work, item.revision, item.words] : item.part)), [["w1", "r2", 4]]);
  const taken = engine.dispatch([ev("snapshot.taken", { snapshotId: "m1", shelf: "Szkice", name: "wysłane do redakcji", items })], true);
  assert.deepEqual(taken.rejected, []);
  // Autor pisze dalej: migawka zostaje przy tamtej wersji.
  assert.deepEqual(engine.dispatch([ev("work.revised", { workId: "w1", revisionId: "r3", baseRevisionId: "r2", text: "Zupełnie inne zdanie.", origin: "editor" })], true).rejected, []);

  // Odmowa jest ostateczna, więc dostaje ją tylko zdarzenie złe samo w sobie.
  const malformed = (type: string, payload: unknown): AnyDraftEvent => ev(type as "work.trashed", payload as { workId: string });
  const attempts: AnyDraftEvent[] = [
    ev("snapshot.taken", { snapshotId: "m1", shelf: "Szkice", name: "druga pod zajętym identyfikatorem", items }),
    ev("snapshot.taken", { snapshotId: "__proto__", shelf: "Szkice", name: "nazwa", items }),
    ev("snapshot.taken", { snapshotId: "m2", shelf: "constructor", name: "nazwa", items }),
    ev("snapshot.taken", { snapshotId: "m2", shelf: "Szkice", name: "   ", items }),
    ev("snapshot.taken", { snapshotId: "m2", shelf: "Szkice", name: "nazwa", items: [...items, ...items] }),
    malformed("snapshot.taken", { snapshotId: "m2", shelf: "Szkice", name: "nazwa", items: [{ work: "w1" }] }),
    malformed("snapshot.taken", { snapshotId: "m2", shelf: "Szkice", name: "nazwa" }),
    ev("snapshot.updated", { snapshotId: "nie-ma", name: "nazwa" }),
    ev("snapshot.updated", { snapshotId: "m1", name: "" }),
    malformed("snapshot.updated", { snapshotId: "m1", removed: "tak" }),
  ];
  for (const attempt of attempts) {
    const result = engine.dispatch([attempt], true);
    assert.deepEqual(result.accepted, [], `${attempt.type}: ${JSON.stringify(attempt.payload)}`);
    assert.equal(typeof result.rejected[0]?.reason, "string");
  }
  assert.equal(engine.snapshot().seq, 5, "żadna odmowa nie trafiła do dziennika");

  // Spóźniona migawka (zrobiona bez sieci) nie dostaje odmowy, choć jej zbioru ani wersji serwer nie zna.
  const late = engine.dispatch([ev("snapshot.taken", { snapshotId: "m3", shelf: "Dawna nazwa", name: "sprzed zmiany", items: [{ work: "w7", revision: "r7", title: "Nieznany", words: 2 }] })], true);
  assert.deepEqual(late.rejected, []);
  const changed = engine.dispatch(
    [ev("snapshot.updated", { snapshotId: "m1", name: "wysłane do redakcji, 20 grudnia" }), ev("snapshot.updated", { snapshotId: "m3", removed: true }), ev("shelf.renamed", { from: "Szkice", to: "Powieść" })],
    true,
  );
  assert.deepEqual(changed.rejected, []);
  store.close();

  // Po restarcie serwer składa migawki z dziennika, a treść wskazanej wersji dalej jest w historii.
  store = new Store(dir);
  engine = new Engine(store);
  assert.equal(engine.snapshot().seq, 9);
  const snapshot = engine.state.snapshots.m1;
  assert.deepEqual([snapshot?.name, snapshot?.shelf, snapshot?.title, snapshot?.chapters, snapshot?.words], ["wysłane do redakcji, 20 grudnia", "Powieść", "Szkice", 1, 4]);
  assert.deepEqual(
    snapshotChapters(snapshot ?? assert.fail("brak migawki")).map((place) => [place.item.work, place.item.revision]),
    [["w1", "r2"]],
  );
  assert.equal(store.revisionText("w1", "r2"), "Jedno zdanie. I drugie.");
  assert.equal(engine.state.works.w1?.text, "Zupełnie inne zdanie.");
  assert.equal(engine.state.snapshots.m3?.removed, true, "zdjęta z listy zostaje w bibliotece");
  store.close();
  fs.rmSync(dir, { recursive: true });
});

test("zdarzenie, którego nie da się złożyć, nie zatrzymuje startu serwera", () => {
  const dir = tempDir("test");
  let store = new Store(dir);
  let engine = new Engine(store);
  engine.dispatch([created()], true);
  // Tak wyglądał dziennik zatruty przed tą poprawką: zdarzenie zapisane, choć `apply` się na nim wykłada.
  store.append([{ id: "zatrute", at: "2026-12-20T11:00:00.000Z", device: "test", type: "work.created", payload: { workId: "w2", revisionId: "rz", title: "Zatruty", shelf: "Szkice", date: null, text: "", origin: "editor", place: 5 } } as unknown as AnyDraftEvent]);
  store.append([ev("work.updated", { workId: "w1", title: "Po zatrutym" })]);
  store.close();
  const logged = console.error;
  const errors: string[] = [];
  console.error = (message: unknown) => errors.push(String(message));
  try {
    store = new Store(dir);
    engine = new Engine(store);
  } finally {
    console.error = logged;
  }
  assert.equal(engine.snapshot().seq, 3);
  assert.equal(engine.state.works.w1?.title, "Po zatrutym");
  assert.equal(engine.state.works.w2, undefined);
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? "", /nr 2/);
  store.close();
  fs.rmSync(dir, { recursive: true });
});

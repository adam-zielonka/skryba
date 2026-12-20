import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent, StoredEvent } from "@skryba/core";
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

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { MAX_ALIASES, MAX_TIMELINE, MAX_WHEN, entryOf, type Library } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

/** Serwer na pustej bibliotece, bez Claude i bez logowania; `restart` otwiera ten sam dziennik od nowa. */
function setup() {
  const dir = tempDir("book");
  const data = path.join(dir, "data");
  let store = new Store(data);
  let engine = new Engine(store);
  const appOf = () =>
    createApp({
      engine,
      store,
      ai: { available: false, model: "brak" } as unknown as Ai,
      captures: { transcriptionAvailable: false, enqueue: () => {} } as unknown as CaptureProcessor,
      verify: async () => "autor",
      webDir: dir,
    });
  let app = appOf();
  let n = 0;
  return {
    /** Wysyła zdarzenia tak, jak robi to urządzenie, i oddaje powody odmów (pusta lista: przyjęte wszystkie). */
    async send(device: string, ...events: [type: string, payload: unknown][]): Promise<string[]> {
      const body = events.map(([type, payload]) => {
        n += 1;
        return { id: `e${n}`, at: `2026-12-20T10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`, device, type, payload };
      });
      const response = await app.request("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ events: body }) });
      assert.equal(response.status, 200);
      return ((await response.json()) as { rejected: { reason: string }[] }).rejected.map((r) => r.reason);
    },
    /** Biblioteka taka, jaką dostaje urządzenie przy połączeniu. */
    async library(): Promise<Library> {
      const response = await app.request("/api/snapshot");
      return ((await response.json()) as { library: Library }).library;
    },
    restart() {
      store.close();
      store = new Store(data);
      engine = new Engine(store);
      app = appOf();
    },
    close() {
      store.close();
      fs.rmSync(dir, { recursive: true });
    },
  };
}

const BOOK = "Latarnik";
const chapter = (workId: string, title: string, text = ""): [string, unknown] => [
  "work.created",
  { workId, revisionId: `${workId}-1`, title, shelf: BOOK, date: null, text, origin: "editor", role: "manuscript" },
];

test("karta postaci i oś czasu książki dochodzą na serwer, wracają w migawce i przeżywają restart", async () => {
  const server = setup();
  const rejected = await server.send(
    "komputer",
    ["shelf.set", { shelf: BOOK, kind: "book" }],
    chapter("r1", "Mgła", "Tomasz zapala lampę."),
    chapter("r2", "Sztorm"),
    ["work.created", { workId: "k1", revisionId: "k1-1", title: "Tomasz", shelf: BOOK, date: null, text: "", origin: "editor", role: "note", card: "character", aliases: ["latarnik", "stary Tomasz"] }],
    ["shelf.set", { shelf: BOOK, outline: [{ work: "r1" }, { work: "r2" }] }],
    ["shelf.set", { shelf: BOOK, timeline: [{ work: "r2", when: "noc przed sztormem" }, { work: "r1" }] }],
  );
  assert.deepEqual(rejected, []);

  for (const when of ["od razu", "po restarcie"]) {
    const library = await server.library();
    assert.equal(library.works.k1?.card, "character", when);
    assert.deepEqual(library.works.k1?.aliases, ["latarnik", "stary Tomasz"], when);
    assert.deepEqual(entryOf(library.shelves, BOOK)?.timeline, [{ work: "r2", when: "noc przed sztormem" }, { work: "r1" }], when);
    assert.deepEqual(entryOf(library.shelves, BOOK)?.outline, [{ work: "r1" }, { work: "r2" }], when);
    server.restart();
  }

  // Karta wraca do zwykłej notatki, a książka dostaje nową nazwę: oś idzie za zbiorem, inne nazwy zostają przy tekście.
  assert.deepEqual(await server.send("komputer", ["work.updated", { workId: "k1", card: null }], ["shelf.renamed", { from: BOOK, to: "Latarnik z Rozewia" }]), []);
  server.restart();
  const library = await server.library();
  assert.equal(library.works.k1?.card, undefined);
  assert.deepEqual(library.works.k1?.aliases, ["latarnik", "stary Tomasz"]);
  assert.equal(entryOf(library.shelves, BOOK), undefined);
  assert.deepEqual(entryOf(library.shelves, "Latarnik z Rozewia")?.timeline, [{ work: "r2", when: "noc przed sztormem" }, { work: "r1" }]);
  server.close();
});

test("oś czasu z jednego urządzenia i konspekt z drugiego zostają oba, w każdej kolejności dojścia", async () => {
  for (const first of ["oś", "konspekt"]) {
    const server = setup();
    await server.send("komputer", ["shelf.set", { shelf: BOOK, kind: "book" }], chapter("r1", "Mgła"), chapter("r2", "Sztorm"), chapter("r3", "Powrót"));
    await server.send("komputer", ["shelf.set", { shelf: BOOK, outline: [{ work: "r1" }, { work: "r2" }, { work: "r3" }], timeline: [{ work: "r1" }, { work: "r2" }, { work: "r3" }] }]);
    const timeline: [string, unknown] = ["shelf.set", { shelf: BOOK, timeline: [{ work: "r3", when: "rok wcześniej" }, { work: "r1" }, { work: "r2" }] }];
    const outline: [string, unknown] = ["shelf.set", { shelf: BOOK, outline: [{ work: "r2" }, { part: "Część druga", id: "p1" }, { work: "r1" }, { work: "r3" }] }];
    if (first === "oś") {
      assert.deepEqual(await server.send("telefon", timeline), [], first);
      assert.deepEqual(await server.send("komputer", outline), [], first);
    } else {
      assert.deepEqual(await server.send("komputer", outline), [], first);
      assert.deepEqual(await server.send("telefon", timeline), [], first);
    }
    server.restart();
    const shelf = entryOf((await server.library()).shelves, BOOK);
    assert.deepEqual(shelf?.timeline, [{ work: "r3", when: "rok wcześniej" }, { work: "r1" }, { work: "r2" }], first);
    assert.deepEqual(shelf?.outline, [{ work: "r2" }, { part: "Część druga", id: "p1" }, { work: "r1" }, { work: "r3" }], first);
    assert.equal(shelf?.kind, "book", first);
    server.close();
  }
});

test("serwer odmawia tylko osi i karty, które same są złe; rozdział, którego nie zna, i pustą listę przyjmuje", async () => {
  const server = setup();
  await server.send("komputer", ["shelf.set", { shelf: BOOK, kind: "book" }], chapter("r1", "Mgła"));
  const good = [{ work: "r1", when: "zimą" }];
  assert.deepEqual(await server.send("komputer", ["shelf.set", { shelf: BOOK, timeline: good }]), []);

  const bad: unknown[] = [
    "r1",
    { work: "r1" },
    [{ when: "bez rozdziału" }],
    [{ work: "" }],
    [{ work: "r1", when: 7 }],
    [{ work: "r1", when: "x".repeat(MAX_WHEN + 1) }],
    ["r1"],
    [null],
    Array.from({ length: MAX_TIMELINE + 1 }, (_, i) => ({ work: `r${i}` })),
  ];
  for (const timeline of bad) {
    assert.deepEqual(await server.send("komputer", ["shelf.set", { shelf: BOOK, timeline }]), ["Zła oś czasu."], JSON.stringify(timeline).slice(0, 60));
  }
  assert.deepEqual(entryOf((await server.library()).shelves, BOOK)?.timeline, good);

  // Rozdział, którego serwer nie zna (jego `work.created` czeka jeszcze w kolejce innego urządzenia), nie jest powodem odmowy.
  const early = [{ work: "r1", when: "zimą" }, { work: "jeszcze-nie-doszedl", when: "x".repeat(MAX_WHEN) }];
  assert.deepEqual(await server.send("telefon", ["shelf.set", { shelf: BOOK, timeline: early }]), []);
  assert.deepEqual(entryOf((await server.library()).shelves, BOOK)?.timeline, early);
  assert.deepEqual(await server.send("telefon", ["shelf.set", { shelf: BOOK, timeline: [] }]), []);
  assert.equal(entryOf((await server.library()).shelves, BOOK)?.timeline, undefined);

  const card = (extra: object): [string, unknown] => ["work.updated", { workId: "r1", ...extra }];
  assert.deepEqual(await server.send("komputer", card({ card: "przedmiot" })), ["Nieznany rodzaj karty."]);
  const [reason] = await server.send("komputer", card({ aliases: Array.from({ length: MAX_ALIASES + 1 }, (_, i) => `nazwa ${i}`) }));
  assert.match(reason ?? "", /^Inne nazwy: najwyżej /);
  assert.deepEqual(await server.send("komputer", card({ aliases: Array.from({ length: MAX_ALIASES }, (_, i) => `nazwa ${i}`) })), []);
  assert.equal((await server.library()).works.r1?.aliases?.length, MAX_ALIASES);
  server.close();
});

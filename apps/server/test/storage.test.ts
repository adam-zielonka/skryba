import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent, BlobRef, Capture, StorageReport, Work } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { kindOfBlob, linkedBlobs, stateOfCapture, storageReporter } from "../src/storage.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  return { id: `s${n}`, at: new Date(Date.UTC(2026, 11, 20, 10, 0, n)).toISOString(), device: "test", type, payload } as AnyDraftEvent;
}

function setup() {
  const dir = tempDir("storage");
  const store = new Store(dir);
  const engine = new Engine(store);
  const send = (events: AnyDraftEvent[], fromClient = true) => assert.deepEqual(engine.dispatch(events, fromClient).rejected, []);
  /** Plik o podanej wielkości; treść zależy od nazwy, więc dwa pliki tej samej wielkości to dwa załączniki. */
  const blob = (name: string, mime: string, size: number): BlobRef => store.putBlob(Buffer.alloc(size, name), mime, name);
  const text = (workId: string, body: string) =>
    send([ev("work.created", { workId, revisionId: `${workId}-1`, title: workId, shelf: "Teczka", date: null, text: body, origin: "editor" })]);
  return { dir, store, engine, send, blob, text, report: storageReporter(engine, store) };
}

/** Sprawozdanie w postaci, którą łatwo porównać: „rodzaj stan” → [pliki, bajty]. */
const shares = (report: StorageReport) => Object.fromEntries(report.attachments.map((share) => [`${share.kind} ${share.state}`, [share.files, share.bytes]]));

test("pusta biblioteka: baza już zajmuje miejsce, załączników nie ma żadnych", () => {
  const { report, store } = setup();
  const empty = report();
  assert.deepEqual(empty.attachments, []);
  assert.deepEqual(empty.files, { missing: 0, stray: { files: 0, bytes: 0 } });
  assert.equal(empty.log.events, 0);
  assert.equal(empty.log.revisions, 0);
  assert.ok(empty.log.bytes > 0, "pusta baza SQLite to też plik na dysku");
  if (empty.disk) assert.ok(empty.disk.free >= 0 && empty.disk.free <= empty.disk.total);
  store.close();
});

test("załączniki liczą się według rodzaju i tego, co się stało z ich zapiskiem", () => {
  const { report, store, send, blob, text } = setup();
  const waiting = blob("czeka.jpg", "image/jpeg", 1000);
  const filed = blob("odlozona.png", "image/png", 2000);
  const discarded = blob("odrzucona.webp", "image/webp", 3000);
  const voice = blob("nagranie.m4a", "audio/mp4", 50_000);
  const filmed = blob("nagranie.webm", "video/webm", 60_000);
  blob("niczyje.jpg", "image/jpeg", 700);
  text("wpis", "Wieczór nad zatoką.");
  send([
    ev("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [waiting] }),
    ev("capture.added", { captureId: "k2", kind: "photo", text: "Kartka z notesu.", blobs: [filed] }),
    ev("capture.filed", { captureId: "k2", workId: "wpis" }),
    ev("capture.added", { captureId: "k3", kind: "photo", text: "", blobs: [discarded] }),
    ev("capture.discarded", { captureId: "k3" }),
    ev("capture.added", { captureId: "k4", kind: "audio", text: "", blobs: [voice] }),
    ev("capture.added", { captureId: "k5", kind: "audio", text: "Z drogi.", blobs: [filmed] }),
    ev("capture.filed", { captureId: "k5", workId: "wpis" }),
    ev("capture.added", { captureId: "k6", kind: "text", text: "Sama myśl, bez pliku.", blobs: [] }),
  ]);

  const result = report();
  assert.deepEqual(shares(result), {
    "photo waiting": [1, 1000],
    "photo filed": [1, 2000],
    "photo discarded": [1, 3000],
    "photo loose": [1, 700],
    "recording waiting": [1, 50_000],
    "recording filed": [1, 60_000],
  });
  assert.deepEqual(
    result.attachments.map((share) => `${share.kind} ${share.state}`),
    ["photo waiting", "photo filed", "photo discarded", "photo loose", "recording waiting", "recording filed"],
    "kolejność: rodzaj, potem stan",
  );
  assert.deepEqual(result.files, { missing: 0, stray: { files: 0, bytes: 0 } });
  // Dziennik: jedno zdarzenie tekstu, dziewięć o zapiskach; wersja tekstu jest jedna.
  assert.equal(result.log.events, 10);
  assert.equal(result.log.revisions, 1);
  store.close();
});

test("plik wspólny dla kilku zapisków liczy się raz, pod stanem, w którym jest jeszcze potrzebny", () => {
  const { report, store, send, blob, text } = setup();
  const first = blob("kartka-1.jpg", "image/jpeg", 4000);
  const second = blob("kartka-2.jpg", "image/jpeg", 5000);
  const twice = blob("ta-sama.jpg", "image/jpeg", 600);
  text("wpis", "Dwa dni w górach.");
  send([ev("capture.added", { captureId: "seria", kind: "photo", text: "Pierwszy dzień.", blobs: [first, second], split: true })]);
  // Serwer wydziela z serii drugi wpis: nowy zapisek wskazuje na kartkę, którą trzyma też pierwszy.
  send([ev("capture.added", { captureId: "seria-2", kind: "photo", text: "Drugi dzień.", blobs: [second], from: "seria" })], false);
  send([ev("capture.filed", { captureId: "seria", workId: "wpis" }), ev("capture.discarded", { captureId: "seria-2" })]);
  // To samo zdjęcie wgrane dwa razy to jeden plik: raz w zapisku odrzuconym, raz w czekającym.
  send([
    ev("capture.added", { captureId: "a", kind: "photo", text: "", blobs: [twice] }),
    ev("capture.discarded", { captureId: "a" }),
    ev("capture.added", { captureId: "b", kind: "photo", text: "", blobs: [twice] }),
  ]);

  assert.deepEqual(shares(report()), { "photo waiting": [1, 600], "photo filed": [2, 9000] });
  store.close();
});

test("zapisek odrzucony tuż po odłożeniu dalej jest oryginałem tekstu, a przywrócony znów czeka", () => {
  const { report, store, send, blob, text } = setup();
  const page = blob("kartka.jpg", "image/jpeg", 1200);
  text("wpis", "Rano.");
  send([ev("capture.added", { captureId: "k", kind: "photo", text: "Rano.", blobs: [page] }), ev("capture.filed", { captureId: "k", workId: "wpis" })]);
  // Drugie urządzenie odrzuciło ten sam zapisek chwilę później.
  send([ev("capture.discarded", { captureId: "k" })]);
  assert.deepEqual(shares(report()), { "photo filed": [1, 1200] });
  send([ev("capture.restored", { captureId: "k" })]);
  assert.deepEqual(shares(report()), { "photo waiting": [1, 1200] });
  assert.equal(stateOfCapture({ status: "discarded" }), "discarded");
  assert.equal(stateOfCapture({ status: "failed" }), "waiting");
  store.close();
});

test("zdjęcie wstawione do treści tekstu przez import nie wygląda na niczyje, dopóki tekst je pokazuje", () => {
  const { report, store, send, blob, text } = setup();
  const inEntry = blob("z-dziennika.jpg", "image/jpeg", 8000);
  const inTrash = blob("z-kosza.heic", "image/heic", 9000);
  const inCapture = blob("w-zapisku.png", "image/png", 300);
  const other = blob("skan.pdf", "application/pdf", 40);
  text("wpis", `Port o świcie.\n\n![Zdjęcie](/api/blobs/${inEntry.sha})\n\nI jeszcze raz to samo: ![Zdjęcie](/api/blobs/${inEntry.sha})`);
  text("stary", `![Zdjęcie](https://skryba.example/api/blobs/${inTrash.sha}) oraz ${other.sha}`);
  send([ev("work.trashed", { workId: "stary" })]);
  // Treść odrzuconej zmiany wraca jako zapisek pisany: odnośnik siedzi wtedy w treści zapisku.
  send([ev("capture.added", { captureId: "zwrot", kind: "text", text: `Akapit ze zdjęciem ![Zdjęcie](/api/blobs/${inCapture.sha})`, blobs: [] })]);

  assert.deepEqual(shares(report()), { "photo text": [3, 17_300], "other loose": [1, 40] });

  // Autor usuwa zdjęcie z wpisu: bieżąca treść już na nie nie wskazuje (starsza wersja nadal, o czym mówi opis stanu).
  send([ev("work.revised", { workId: "wpis", revisionId: "wpis-2", baseRevisionId: "wpis-1", text: "Port o świcie.", origin: "editor" })]);
  assert.deepEqual(shares(report()), { "photo text": [2, 9300], "photo loose": [1, 8000], "other loose": [1, 40] });
  store.close();
});

test("obraz wstawiony w edytorze i na stronie książki ma swoje miejsce, także gdy pamięta go tylko migawka", () => {
  const { report, store, send, blob, text } = setup();
  const inText = blob("mapa.png", "image/png", 5000);
  const onPage = blob("winieta.jpg", "image/jpeg", 700);
  const loose = blob("niczyj.jpg", "image/jpeg", 30);
  text("wpis", `Port o świcie.\n\n![Mapa zatoki](skryba:obraz/${inText.sha})`);
  send([ev("shelf.set", { shelf: "Powieść", kind: "book", afterword: `Dziękuję.\n\n![Winieta](skryba:obraz/${onPage.sha})` })]);
  assert.deepEqual(shares(report()), { "photo text": [2, 5700], "photo loose": [1, 30] });
  // Posłowie bez winiety: plik jest potrzebny już tylko migawce.
  send([ev("snapshot.taken", { snapshotId: "m1", shelf: "Powieść", name: "do redakcji", items: [], afterword: `Dziękuję.\n\n![Winieta](skryba:obraz/${onPage.sha})` })]);
  send([ev("shelf.set", { shelf: "Powieść", afterword: "Dziękuję." })]);
  assert.deepEqual(shares(report()), { "photo text": [2, 5700], "photo loose": [1, 30] });
  assert.ok(loose.sha);
  store.close();
});

test("okładka książki trzyma swój plik; zastąpiona albo zdjęta zostaje na dysku jako plik bez wskazania", () => {
  const { report, store, send, blob } = setup();
  const first = blob("okladka.jpg", "image/jpeg", 40_000);
  const second = blob("okladka-druga.png", "image/png", 60_000);
  send([ev("shelf.set", { shelf: "Powieść", kind: "book", cover: { ...first, width: 1600, height: 2400 } })]);
  assert.deepEqual(shares(report()), { "photo cover": [1, 40_000], "photo loose": [1, 60_000] });

  send([ev("shelf.set", { shelf: "Powieść", cover: { ...second, width: 1600, height: 2400 } })]);
  assert.deepEqual(shares(report()), { "photo cover": [1, 60_000], "photo loose": [1, 40_000] });

  // Ten sam obraz jako kartka zapisku: plik liczy się raz, pod zapiskiem, który na niego czeka.
  send([ev("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [second] })]);
  assert.deepEqual(shares(report()), { "photo waiting": [1, 60_000], "photo loose": [1, 40_000] });

  send([ev("capture.discarded", { captureId: "k1" }), ev("shelf.set", { shelf: "Powieść", cover: null })]);
  assert.deepEqual(shares(report()), { "photo discarded": [1, 60_000], "photo loose": [1, 40_000] });
  store.close();
});

test("okładka, którą pamięta migawka książki, dalej jest okładką, choć książka ma już inną albo żadnej", () => {
  const { report, store, send, blob } = setup();
  const first = { ...blob("okladka.jpg", "image/jpeg", 40_000), width: 1600, height: 2400 };
  const second = { ...blob("okladka-druga.png", "image/png", 60_000), width: 1600, height: 2400 };
  send([ev("shelf.set", { shelf: "Powieść", kind: "book", cover: first })]);
  send([ev("snapshot.taken", { snapshotId: "m1", shelf: "Powieść", name: "wysłane do redakcji", items: [], cover: first })]);
  // Książka dostaje nową okładkę: plik pierwszej jest dalej potrzebny do pliku złożonego z migawki.
  send([ev("shelf.set", { shelf: "Powieść", cover: second })]);
  assert.deepEqual(shares(report()), { "photo cover": [2, 100_000] });
  // Migawka zdjęta z listy zostaje w bibliotece i da się ją przywrócić, więc dalej trzyma swój plik.
  send([ev("snapshot.updated", { snapshotId: "m1", removed: true }), ev("shelf.set", { shelf: "Powieść", cover: null })]);
  assert.deepEqual(shares(report()), { "photo cover": [1, 40_000], "photo loose": [1, 60_000] });
  store.close();
});

test("odnośniki w treści: tylko pełny identyfikator pliku, także w bardzo długim tekście", () => {
  const sha = "ab".repeat(32);
  assert.deepEqual(linkedBlobs("bez odnośników"), []);
  assert.deepEqual(linkedBlobs(`![a](/api/blobs/${sha})`), [sha]);
  assert.deepEqual(linkedBlobs(`/api/blobs/${sha.slice(0, 63)}`), [], "za krótki identyfikator to nie plik");
  assert.deepEqual(linkedBlobs(`/api/blobs/${sha.toUpperCase()}`), [], "identyfikator jest pisany małymi literami");
  assert.deepEqual(linkedBlobs(`/api/blobs//api/blobs/${sha}`), [sha]);
  assert.deepEqual(linkedBlobs(`![mapa](skryba:obraz/${sha}) i ![Zdjęcie](/api/blobs/${"cd".repeat(32)})`), ["cd".repeat(32), sha], "obraz z edytora i zdjęcie z importu");
  assert.deepEqual(linkedBlobs(`[tekst](skryba:tekst/${sha})`), [], "odnośnik do tekstu nie jest plikiem");
  const long = `${"/api/blobs/".repeat(200_000)}${sha}`;
  const started = performance.now();
  assert.deepEqual(linkedBlobs(long), [sha]);
  assert.ok(performance.now() - started < 2000, "szukanie jest liniowe");
  assert.equal(kindOfBlob("image/heic"), "photo");
  assert.equal(kindOfBlob("video/mp4"), "recording");
  assert.equal(kindOfBlob("audio/webm;codecs=opus"), "recording");
  assert.equal(kindOfBlob("text/plain"), "other");
});

test("katalog załączników porównany z bazą: brakujący plik i pliki, o których baza nie wie", () => {
  const { report, store, send, blob, dir } = setup();
  const kept = blob("jest.jpg", "image/jpeg", 100);
  const gone = blob("zniknal.jpg", "image/jpeg", 200);
  send([ev("capture.added", { captureId: "k", kind: "photo", text: "", blobs: [kept, gone] })]);
  const blobs = path.join(dir, "blobs");
  fs.rmSync(path.join(blobs, gone.sha.slice(0, 2), gone.sha));
  // Zapis przerwany w połowie zostawia plik tymczasowy; plik po starszej bazie leży pod własną nazwą.
  fs.writeFileSync(path.join(blobs, kept.sha.slice(0, 2), `${kept.sha}.4242.tmp`), Buffer.alloc(30));
  const foreign = createHash("sha256").update("obcy").digest("hex");
  fs.mkdirSync(path.join(blobs, foreign.slice(0, 2)), { recursive: true });
  fs.writeFileSync(path.join(blobs, foreign.slice(0, 2), foreign), Buffer.alloc(500));
  fs.writeFileSync(path.join(blobs, "notatka.txt"), "x");

  const result = report();
  // Baza dalej liczy oba pliki zapisku: sprawozdanie mówi osobno, że jednego nie ma na dysku.
  assert.deepEqual(shares(result), { "photo waiting": [2, 300] });
  assert.deepEqual(result.files, { missing: 1, stray: { files: 3, bytes: 531 } });
  store.close();
});

test("tysiące załączników i tekstów: odpowiedź nie czyta treści dziennika i nie szuka dwa razy w tym samym tekście", () => {
  const dir = tempDir("storage-many");
  const store = new Store(dir);
  const FILES = 4000;
  const WORKS = 1500;
  // Pliki powstają wprost na dysku i w tabeli, a stan biblioteki z ręki: cztery tysiące wgrań i sześć tysięcy
  // zdarzeń przez serwer trwałoby dłużej niż wszystkie pozostałe testy razem, a sprawozdanie czyta tylko to.
  const insert = store.db.prepare("INSERT INTO blobs (sha, mime, size, name, at) VALUES (?, ?, ?, ?, ?)");
  const refs: BlobRef[] = [];
  store.db.exec("BEGIN");
  for (let i = 0; i < FILES; i++) {
    const sha = createHash("sha256").update(`plik ${i}`).digest("hex");
    const mime = i % 4 === 0 ? "audio/mp4" : "image/jpeg";
    insert.run(sha, mime, 1000 + i, `plik-${i}`, "2026-12-20T10:00:00.000Z");
    const folder = path.join(dir, "blobs", sha.slice(0, 2));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, sha), "");
    refs.push({ sha, mime, size: 1000 + i, name: `plik-${i}` });
  }
  store.db.exec("COMMIT");
  const read = { texts: 0 };
  const paragraph = "Nad zatoką stała mgła, a kutry wracały jeden po drugim. ".repeat(40);
  const works: Record<string, Work> = {};
  for (let i = 0; i < WORKS; i++) {
    // Co dziesiąty tekst pokazuje zdjęcie z importu; pierwsze trzy tysiące plików należą do zapisków.
    const body = paragraph + (i % 10 === 0 ? `\n\n![Zdjęcie](/api/blobs/${refs[3000 + i / 10]?.sha})` : "");
    works[`t${i}`] = {
      id: `t${i}`,
      get text() {
        read.texts++;
        return body;
      },
    } as Work;
  }
  const captures: Record<string, Capture> = {};
  for (let i = 0; i < 3000; i++) {
    const status = i % 3 === 0 ? "ready" : i % 3 === 1 ? "filed" : "discarded";
    captures[`k${i}`] = { id: `k${i}`, kind: i % 4 === 0 ? "audio" : "photo", text: "", blobs: [refs[i] as BlobRef], status, ...(status === "filed" ? { workId: `t${i % WORKS}` } : {}) } as Capture;
  }
  const report = storageReporter({ state: { works, captures, shelves: {}, snapshots: {} } } as unknown as Engine, store);

  // Co serwer pyta bazę przy sprawozdaniu: treść zdarzeń (`payload`) nie może się w tym znaleźć.
  const asked: string[] = [];
  const prepare = store.db.prepare.bind(store.db);
  store.db.prepare = ((sql: string) => {
    asked.push(sql);
    return prepare(sql);
  }) as typeof store.db.prepare;

  const started = performance.now();
  const first = report();
  const took = performance.now() - started;
  assert.equal(read.texts, WORKS, "każdy tekst przeczytany raz");
  const second = report();
  assert.equal(read.texts, WORKS, "drugie pytanie nie czyta tekstów, które się nie zmieniły");
  assert.deepEqual(second.attachments, first.attachments);
  assert.ok(asked.length > 0 && asked.every((sql) => !/payload|json_extract/i.test(sql)), asked.join("\n"));
  // Na spokojnej maszynie to kilkadziesiąt milisekund; granica jest luźna, bo testy biegną obok innych prac.
  assert.ok(took < 3000, `sprawozdanie trwało ${Math.round(took)} ms`);

  assert.equal(first.attachments.reduce((sum, share) => sum + share.files, 0), FILES);
  const by = shares(first);
  const files = (state: string) => (by[`photo ${state}`]?.[0] ?? 0) + (by[`recording ${state}`]?.[0] ?? 0);
  assert.deepEqual([files("waiting"), files("filed"), files("discarded"), files("text"), files("loose")], [1000, 1000, 1000, 150, 850]);
  assert.equal(by["recording waiting"]?.[0], 250, "co czwarty plik to nagranie");
  assert.deepEqual(first.files, { missing: 0, stray: { files: 0, bytes: 0 } });
  store.close();
});

test("adres /api/storage: tylko dla zalogowanego autora, tylko do czytania, z nagłówkami jak reszta", async () => {
  const dir = tempDir("storage-http");
  const store = new Store(dir);
  const engine = new Engine(store);
  let user: string | null = "autor";
  const app = createApp({
    engine,
    store,
    ai: { available: false, model: "brak" } as unknown as Ai,
    captures: { transcriptionAvailable: false } as unknown as CaptureProcessor,
    verify: async () => user,
    webDir: null,
  });
  const photo = store.putBlob(Buffer.alloc(2048, "z"), "image/jpeg", "kartka.jpg");
  engine.dispatch([ev("capture.added", { captureId: "k", kind: "photo", text: "", blobs: [photo] })], true);

  const response = await app.request("/api/storage");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  const body = (await response.json()) as StorageReport;
  assert.deepEqual(body.attachments, [{ kind: "photo", state: "waiting", files: 1, bytes: 2048 }]);
  assert.equal(body.log.events, 1);

  // Sprawozdanie niczego nie zmienia: inne metody nie mają tu wejścia, a zdarzeń jest tyle samo co przedtem.
  for (const method of ["POST", "DELETE", "PUT"]) {
    const refused = await app.request("/api/storage", { method, headers: { "Sec-Fetch-Site": "same-origin" } });
    assert.equal(refused.status, 404, method);
  }
  const foreign = await app.request("/api/storage", { method: "POST", headers: { Origin: "https://obca.example", Host: "skryba.example" } });
  assert.equal(foreign.status, 403);
  assert.equal(store.lastSeq(), 1);
  assert.ok(fs.existsSync(path.join(dir, "blobs", photo.sha.slice(0, 2), photo.sha)));

  user = null;
  const anonymous = await app.request("/api/storage");
  assert.equal(anonymous.status, 401);
  assert.doesNotMatch(await anonymous.text(), /bytes|attachments/);
  store.close();
});

import { expect, test } from "vitest";
import { type AnyDraftEvent, type Library, type ServerMessage, type StoredEvent, apply, emptyLibrary } from "@skryba/core";
import { type Backend, BackendError, type LinkStatus } from "../src/backend/types.ts";
import { audioMime } from "../src/lib/media.ts";
import { Sync } from "../src/sync.ts";

/** Serwer na niby: dziennik w pamięci i kanał, którym test sam podaje komunikaty. */
function fakeServer() {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  let onMessage: (message: ServerMessage) => void = () => {};
  let onStatus: (status: LinkStatus) => void = () => {};
  const store = (event: AnyDraftEvent): StoredEvent => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    return stored;
  };
  const backend = {
    demo: true,
    info: async () => {
      throw new Error("bez informacji");
    },
    snapshot: async () => ({ library, seq: log.length }),
    postEvents: async (events: AnyDraftEvent[]) => {
      const accepted: string[] = [];
      for (const event of events) {
        if (!log.some((stored) => stored.id === event.id)) store(event);
        accepted.push(event.id);
      }
      return { accepted, rejected: [], seq: log.length };
    },
    connect: (_after: () => number, message: (message: ServerMessage) => void, status: (status: LinkStatus) => void) => {
      onMessage = message;
      onStatus = status;
      return () => {};
    },
  } as unknown as Backend;
  return {
    backend,
    log,
    store,
    send: (seq: number) => onMessage({ t: "event", event: log[seq - 1] as StoredEvent }),
    hello: () => {
      onMessage({ t: "hello", seq: log.length });
      onStatus("online");
    },
  };
}

const serverEvent = (type: string, payload: object): AnyDraftEvent => ({ id: `s-${type}-${Math.random()}`, at: new Date().toISOString(), device: "serwer", type, payload }) as AnyDraftEvent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const waiting = (sync: Sync) => Object.values(sync.getState().library.captures).filter((capture) => capture.status !== "discarded" && capture.status !== "filed");

test("zdarzenia nie po kolei: zapisek dostaje przepisany tekst, a odrzucony znika na dobre", async () => {
  const server = fakeServer();
  const sync = new Sync(server.backend);
  await sync.start();
  server.hello();

  expect(sync.dispatch("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [] })).toBeNull();
  await settle();
  expect(server.log.map((event) => event.type)).toEqual(["capture.added"]);

  // Serwer zdążył dopisać „przepisuję”, zanim rozesłał sam zapisek: numer 2 przychodzi przed 1.
  server.store(serverEvent("capture.processing", { captureId: "c1" }));
  server.send(2);
  expect(sync.getState().library.captures.c1?.status).toBe("new");
  server.send(1);
  expect(sync.getState().library.captures.c1?.status).toBe("processing");
  expect(sync.getState().pendingCount).toBe(0);

  server.store(serverEvent("capture.transcribed", { captureId: "c1", text: "Przepisana kartka.", engine: "próbny" }));
  server.send(3);
  expect(sync.getState().library.captures.c1).toMatchObject({ status: "ready", text: "Przepisana kartka." });

  sync.dispatch("capture.discarded", { captureId: "c1" });
  await settle();
  server.send(4);
  expect(waiting(sync)).toEqual([]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("kopia, która zgubiła przyjętą zmianę, naprawia się z migawki serwera", async () => {
  const server = fakeServer();
  const sync = new Sync(server.backend);
  await sync.start();
  server.hello();

  // Stan po dawnym błędzie: serwer ma zapisek i jego przepisanie, a kopia — tylko dalsze numery.
  sync.dispatch("capture.added", { captureId: "c1", kind: "photo", text: "", blobs: [] });
  await settle();
  server.store(serverEvent("capture.processing", { captureId: "c1" }));
  server.store(serverEvent("capture.transcribed", { captureId: "c1", text: "Przepisana kartka.", engine: "próbny" }));
  const broken = sync as unknown as { seq: number };
  broken.seq = 3;
  expect(sync.getState().library.captures.c1).toMatchObject({ status: "new", text: "" });
  expect(sync.getState().pendingCount).toBe(1);

  // Przy następnym połączeniu kolejka idzie jeszcze raz; serwer odpowiada, że zmianę już ma.
  server.hello();
  await settle();
  expect(sync.getState().library.captures.c1).toMatchObject({ status: "ready", text: "Przepisana kartka." });
  expect(sync.getState().pendingCount).toBe(0);
});

test("brakujący numer, który nie nadchodzi, kończy się odświeżeniem z migawki", async () => {
  const server = fakeServer();
  const sync = new Sync(server.backend);
  await sync.start();
  server.hello();
  server.store(serverEvent("capture.added", { captureId: "c1", kind: "text", text: "pierwszy", blobs: [] }));
  server.store(serverEvent("capture.added", { captureId: "c2", kind: "text", text: "drugi", blobs: [] }));
  server.send(2);
  expect(waiting(sync)).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 3200));
  expect(waiting(sync).map((capture) => capture.text).sort()).toEqual(["drugi", "pierwszy"]);
});

test("załącznik, którego serwer nie przyjmie, nie blokuje kolejki: zapisek odpada z wyjaśnieniem, reszta dociera", async () => {
  const server = fakeServer();
  const uploads: string[] = [];
  server.backend.uploadBlob = async (_blob, name) => {
    uploads.push(name);
    if (name === "za-duze.m4a") throw new BackendError("Plik jest pusty albo za duży.", 413);
    return { sha: name, mime: "audio/mp4", size: 1, name };
  };
  const sync = new Sync(server.backend);
  await sync.start();
  server.hello();

  for (const [index, name] of ["za-duze.m4a", "dobre.m4a"].entries()) {
    const sha = String(index).repeat(64);
    await sync.stashBlob(sha, new Blob(["x"], { type: "audio/mp4" }));
    expect(sync.dispatch("capture.added", { captureId: name, kind: "audio", text: "", blobs: [{ sha, mime: "audio/mp4", size: 1, name }] })).toBeNull();
  }
  expect(sync.dispatch("capture.added", { captureId: "tekst", kind: "text", text: "Myśl.", blobs: [] })).toBeNull();
  // Kolejka ponawia wysyłkę po dwóch sekundach: reszta zapisków idzie w następnym podejściu.
  await new Promise((resolve) => setTimeout(resolve, 2300));

  expect(uploads).toEqual(["za-duze.m4a", "dobre.m4a"]);
  expect(server.log.map((event) => (event.payload as { captureId: string }).captureId)).toEqual(["dobre.m4a", "tekst"]);
  expect(Object.keys(sync.getState().library.captures).sort()).toEqual(["dobre.m4a", "tekst"]);
  expect(sync.getState().notice).toMatch(/nie został zachowany.*za duży/);
});

test("nagranie z telefonu: rodzaj pliku z przeglądarki albo z rozszerzenia, gdy przeglądarka go nie zna", () => {
  expect(audioMime("Nowe nagranie 7.m4a", "audio/x-m4a")).toBe("audio/x-m4a");
  expect(audioMime("Nowe nagranie 7.m4a", "")).toBe("audio/mp4");
  expect(audioMime("Spacer.QTA", "video/quicktime")).toBe("audio/quicktime");
  expect(audioMime("notatka.mp3", "application/octet-stream")).toBe("audio/mpeg");
  expect(audioMime("nagranie.webm", "video/webm;codecs=opus")).toBe("video/webm");
  expect(audioMime("kartka.jpg", "image/jpeg")).toBeNull();
  expect(audioMime("bez-rozszerzenia", "")).toBeNull();
});

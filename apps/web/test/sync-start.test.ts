import { beforeEach, expect, test, vi } from "vitest";
import { Sync } from "../src/sync.ts";
import { type FakeDisk, clearDisk, created, drained, endTimersWithTest, fakeLocks, fakeServer, foreignEvent, note, pageVisibility, settle, storedEvent, tabOf, until } from "./sync-fakes.ts";

/**
 * Start przy dysku, który milczy. WebKit potrafi trzymać całą bazę IndexedDB pod transakcją strony, którą uśpił
 * (tej, z której autor wyszedł do logowania): odczyty nowej strony nie kończą się wtedy błędem, tylko czekają.
 */
const disk = vi.hoisted((): FakeDisk => ({ data: new Map<string, unknown>(), stuck: new Set<string>(), unreadable: new Set<string>(), broken: "" }));

vi.mock("idb-keyval", async () => (await import("./sync-fakes.ts")).diskModule(disk));
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

endTimersWithTest();

beforeEach(() => {
  clearDisk(disk);
  localStorage.clear();
  pageVisibility("visible");
  Reflect.deleteProperty(navigator, "locks");
});

/** Tyle start czeka w tych testach na dysk; w aplikacji trwa to sekundy. */
const WAIT = 40;

/** Dysk przestaje odpowiadać na odczyty i listę kluczy, dopóki test go nie puści. */
function silentDisk() {
  let release = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  disk.reading = () => blocked;
  disk.listing = () => blocked;
  return {
    answer: () => {
      release();
      disk.reading = null;
      disk.listing = null;
    },
  };
}

const NOTICE = /Pamięć tego urządzenia nie odpowiada/;

test("dysk milczy przy starcie: aplikacja otwiera się z biblioteki serwera, a zmiany po zamkniętej karcie wchodzą, gdy dysk odpowie", async () => {
  fakeLocks();
  const server = fakeServer();
  // kopia na dysku jest sprzed tekstu, który serwer już zna
  disk.data.set("skryba.snapshot", { library: server.library(), seq: 0, schema: 14 });
  disk.data.set("skryba.pending.dawna-karta", [storedEvent("e1", "capture.added", note("k1", "Zdanie z zamkniętej karty."))]);
  server.accept([foreignEvent("e0", "work.created", created("w1", "Brzeg", ""))]);
  const held = silentDisk();
  const link = server.client(false);
  const sync = new Sync(link.backend, WAIT);

  const outcome = await Promise.race([sync.start().then(() => "ruszyła"), settle(2000).then(() => "wisi")]);
  expect(outcome).toBe("ruszyła");
  expect(sync.getState().ready).toBe(true);
  expect(sync.getState().diskSilent).toBe(true);
  expect(sync.getState().library.works.w1?.title).toBe("Brzeg");
  expect(sync.getState().notice?.text).toMatch(NOTICE);
  expect(sync.getState().pendingCount).toBe(0);

  // to, co autor robi teraz, wychodzi na serwer i leży też w localStorage: dysk go jeszcze nie przyjmie
  expect(sync.dispatch("capture.added", note("k2", "Zdanie napisane przy milczącym dysku."))).toBeNull();
  const rescue = JSON.parse(localStorage.getItem(`skryba.rescue.${tabOf(sync)}`) ?? "null") as { tail: { type: string }[] } | null;
  expect(rescue?.tail.map((event) => event.type)).toEqual(["capture.added"]);
  link.hello();
  await drained(sync, link);
  expect(server.types()).toEqual(["work.created", "capture.added"]);

  held.answer();
  await until(() => !sync.getState().diskSilent, "dysk, który odpowiedział");
  expect(sync.getState().notice).toBeNull();
  // starsza kopia z dysku nie zastępuje biblioteki, którą dał serwer
  expect(sync.getState().library.works.w1?.title).toBe("Brzeg");
  await drained(sync, link);
  expect(Object.values(server.library().captures).map((capture) => capture.text).sort()).toEqual(["Zdanie napisane przy milczącym dysku.", "Zdanie z zamkniętej karty."]);
});

test("dysk milczy, a serwer nie daje biblioteki: aplikacja otwiera się z kopii na urządzeniu, gdy tylko dysk odpowie", async () => {
  fakeLocks();
  const server = fakeServer();
  server.accept([foreignEvent("e0", "work.created", created("w1", "Brzeg", ""))]);
  disk.data.set("skryba.snapshot", { library: server.library(), seq: 1, schema: 14 });
  const held = silentDisk();
  const link = server.client(false);
  link.backend.snapshot = async () => {
    throw new Error("bez sieci");
  };
  const sync = new Sync(link.backend, WAIT);

  await sync.start();
  expect(sync.getState()).toMatchObject({ ready: false, needsNetwork: true, diskSilent: true });

  held.answer();
  await until(() => sync.getState().ready, "biblioteka z kopii na urządzeniu");
  expect(sync.getState()).toMatchObject({ needsNetwork: false, diskSilent: false, notice: null });
  expect(sync.getState().library.works.w1?.title).toBe("Brzeg");
});

test("dysk, który odpowiada na czas, niczego nie zmienia: bez komunikatu i bez pytania serwera o bibliotekę", async () => {
  fakeLocks();
  const server = fakeServer();
  server.accept([foreignEvent("e0", "work.created", created("w1", "Brzeg", ""))]);
  disk.data.set("skryba.snapshot", { library: server.library(), seq: 1, schema: 14 });
  const sync = new Sync(server.client(false).backend, WAIT);

  await sync.start();
  await settle(WAIT * 2);
  expect(sync.getState()).toMatchObject({ ready: true, diskSilent: false, notice: null });
  expect(server.state.snapshots).toBe(0);
});

test("bez blokad kart start czeka na dysk do skutku: wspólna kolejka nie może wyjść przed swoimi końcówkami", async () => {
  const server = fakeServer();
  disk.data.set("skryba.snapshot", { library: server.library(), seq: 0, schema: 14 });
  disk.data.set("skryba.pending", [storedEvent("e1", "capture.added", note("k1", "Zdanie ze wspólnej kolejki."))]);
  const held = silentDisk();
  const sync = new Sync(server.client(false).backend, WAIT);

  const started = sync.start().then(() => "ruszyła");
  expect(await Promise.race([started, settle(WAIT * 5).then(() => "czeka")])).toBe("czeka");
  expect(sync.getState()).toMatchObject({ ready: false, diskSilent: false });
  expect(server.state.snapshots).toBe(0);

  held.answer();
  expect(await started).toBe("ruszyła");
  expect(sync.getState().ready).toBe(true);
  expect(sync.getState().pendingCount).toBe(1);
});

test("strona schodzi z ekranu, a kolejka się nie zmieniła: żadna transakcja nie rusza", async () => {
  fakeLocks();
  const server = fakeServer();
  disk.data.set("skryba.snapshot", { library: server.library(), seq: 0, schema: 14 });
  const sync = new Sync(server.client(false).backend, WAIT);
  await sync.start();
  await sync.saved();
  const before = disk.asked;

  sync.persistNow();
  sync.persistNow();
  await settle(0);
  expect(disk.asked).toBe(before);

  // zmiana sama zleca zapis, a zejście z ekranu w jego trakcie zostawia ją w localStorage
  const key = `skryba.pending.${tabOf(sync)}`;
  let release = () => {};
  disk.hold = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  expect(sync.dispatch("capture.added", note("k1", "Zdanie tuż przed wyjściem."))).toBeNull();
  sync.persistNow();
  await settle(0);
  expect(disk.data.has(key)).toBe(false);
  expect(localStorage.getItem(`skryba.rescue.${tabOf(sync)}`)).toContain("Zdanie tuż przed wyjściem.");
  disk.hold = null;
  release();
  await until(() => disk.data.has(key), "kolejka na dysku");
  await until(() => localStorage.getItem(`skryba.rescue.${tabOf(sync)}`) === null, "końcówka zdjęta po zapisie");
});

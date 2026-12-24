import { beforeEach, expect, test, vi } from "vitest";
import { Sync } from "../src/sync.ts";
import { type FakeDisk, adopt, brief, clearDisk, created, drained, endTimersWithTest, fakeLocks, fakeServer, foreignEvent, headOf, note, pageVisibility, pendingOf, revised, settle, storedEvent, tabOf, until } from "./sync-fakes.ts";

/**
 * Co zostaje po karcie, która zniknęła w pół zapisu, i jak następna składa z tego kolejkę: starszy stan
 * w IndexedDB, końcówka w localStorage, a między nimi zmiany, które zdążyły stracić ważność.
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

type Server = ReturnType<typeof fakeServer>;

/** Serwer zna już pusty tekst „Brzeg”, założony na innym urządzeniu. */
const seed = (server: Server) => server.accept([foreignEvent("e0", "work.created", created("w1", "Brzeg", ""))]);
const rescueOf = (sync: Sync) => JSON.parse(localStorage.getItem(`skryba.rescue.${tabOf(sync)}`) ?? "null") as { order: string[]; tail: unknown[]; dropped: string[] } | null;
const snapshotOnDisk = (server: Server) => disk.data.set("skryba.snapshot", { library: server.library(), seq: 0, schema: 10 });

/** Kanał na żywo i wysyłka wymieniają się do skutku: połączenie, a potem doręczenia, aż kolejka karty będzie pusta. */
async function exchange(sync: Sync, link: ReturnType<Server["client"]>): Promise<void> {
  link.hello();
  await drained(sync, link);
}

for (const withLocks of [true, false]) {
  const mode = withLocks ? "z blokadami kart" : "bez blokad kart";

  /**
   * Karta pracuje bez sieci i znika w pół zapisu: to, co zrobiło `before`, zdążyło do IndexedDB,
   * a to, co zrobiło `last`, zostało tylko w końcówce w localStorage. Potem otwiera się następna karta.
   */
  async function reopenedAfter(server: Server, before: (first: Sync) => void, last: (first: Sync) => void) {
    const locks = withLocks ? fakeLocks() : null;
    const first = new Sync(server.client(false).backend);
    await first.start();
    const key = withLocks ? `skryba.pending.${tabOf(first)}` : "skryba.pending";
    before(first);
    await first.saved();
    const onDisk = brief(disk.data.get(key));
    disk.stuck.add(key);
    last(first);
    first.persistNow();
    // zapis rusza przy zablokowanym kluczu i nie kończy się nigdy, jak w zamykanej stronie
    await settle(0);
    disk.stuck.clear();
    locks?.close(`skryba.tab.${tabOf(first)}`);
    await settle(0);
    expect(brief(disk.data.get(key))).toEqual(onDisk);

    const link = server.client(false);
    const second = new Sync(link.backend);
    await second.start();
    return { link, second, onDisk };
  }

  test(`${mode}: nowy tekst zdążył na dysk, jego pierwsza wersja już nie — po otwarciu idą w tej kolejności`, async () => {
    const server = fakeServer();
    const { link, second, onDisk } = await reopenedAfter(
      server,
      (first) => expect(first.dispatch("work.created", created("w1", "Brzeg", ""))).toBeNull(),
      (first) => expect(first.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Zdanie napisane tuż przed zamknięciem."))).toBeNull(),
    );
    expect(onDisk).toEqual(["nowy w1"]);
    expect(brief(pendingOf(second))).toEqual(["nowy w1", "r1<w1-r0"]);
    expect(second.getState().library.works.w1?.text).toBe("Zdanie napisane tuż przed zamknięciem.");

    await exchange(second, link);
    expect(server.refusals).toEqual([]);
    expect(server.library().works.w1?.text).toBe("Zdanie napisane tuż przed zamknięciem.");
    expect(server.library().captures).toEqual({});
    expect(second.getState().pendingCount).toBe(0);
    expect(second.getState().notice).toBeNull();
  });

  test(`${mode}: dwie wersje na dysku, trzecia w końcówce — tekst kończy na trzeciej i bez rozjazdu`, async () => {
    const server = fakeServer();
    seed(server);
    const { link, second, onDisk } = await reopenedAfter(
      server,
      (first) => {
        // poprawka przyjęta od Claude przerywa sklejanie, więc w kolejce są osobne wersje
        first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Raz."));
        first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Raz. Dwa.", "ai"));
      },
      (first) => first.dispatch("work.revised", revised("w1", "r3", headOf(first, "w1"), "Raz. Dwa. Trzy.")),
    );
    expect(onDisk).toEqual(["r1<w1-r0", "r2<r1"]);
    expect(brief(pendingOf(second))).toEqual(["r1<w1-r0", "r2<r1", "r3<r2"]);

    await exchange(second, link);
    expect(server.library().works.w1).toMatchObject({ text: "Raz. Dwa. Trzy.", headRevisionId: "r3" });
    expect(server.library().works.w1?.conflict).toBeUndefined();
    expect(second.getState().pendingCount).toBe(0);
  });

  test(`${mode}: autozapis zastąpiony nowszym został na dysku — po otwarciu wychodzi tylko nowszy`, async () => {
    const server = fakeServer();
    seed(server);
    const { link, second, onDisk } = await reopenedAfter(
      server,
      (first) => first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Pierwsze zdanie.")),
      (first) => {
        first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Pierwsze zdanie. Drugie, napisane tuż przed zamknięciem."));
        expect(brief(pendingOf(first))).toEqual(["r2<w1-r0"]);
      },
    );
    expect(onDisk).toEqual(["r1<w1-r0"]);
    expect(brief(pendingOf(second))).toEqual(["r2<w1-r0"]);

    await exchange(second, link);
    expect(server.types()).toEqual(["work.created", "work.revised"]);
    expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie, napisane tuż przed zamknięciem.", headRevisionId: "r2" });
    expect(server.library().works.w1?.conflict).toBeUndefined();
    expect(second.getState().pendingCount).toBe(0);
  });

  test(`${mode}: odrzucona zmiana została na dysku, a zapisek z jej treścią tylko w końcówce — nie wraca drugi raz`, async () => {
    const locks = withLocks ? fakeLocks() : null;
    const server = fakeServer();
    seed(server);
    const link = server.client(false);
    const first = new Sync(link.backend);
    await first.start();
    link.hello();
    const key = withLocks ? `skryba.pending.${tabOf(first)}` : "skryba.pending";

    // serwer odpowie odmową dopiero wtedy, gdy wersja będzie już na dysku
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    link.backend.postEvents = async (events) => {
      await asked;
      return server.accept(events);
    };
    server.state.refuse = (event) => (event.type === "work.revised" ? "Tekst jest za długi." : null);
    first.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Akapit, którego serwer nie chce."));
    await first.saved();
    expect(brief(disk.data.get(key))).toEqual(["r1<w1-r0"]);

    disk.stuck.add(key);
    answer();
    await settle();
    expect(brief(pendingOf(first))).toEqual(["capture.added"]);
    first.persistNow();
    await settle(0);
    disk.stuck.clear();
    locks?.close(`skryba.tab.${tabOf(first)}`);
    await settle(0);
    // na dysku wciąż leży odrzucona wersja, a końcówka wie, że już jej nie ma w kolejce
    expect(brief(disk.data.get(key))).toEqual(["r1<w1-r0"]);
    expect(rescueOf(first)?.dropped).toHaveLength(1);

    const again = server.client(false);
    const second = new Sync(again.backend);
    await second.start();
    expect(brief(pendingOf(second))).toEqual(["capture.added"]);
    await exchange(second, again);

    expect(server.refusals).toHaveLength(1);
    expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual(["Akapit, którego serwer nie chce."]);
    expect(second.getState().pendingCount).toBe(0);
    expect(second.getState().notice).toBeNull();
  });
}

test("końcówka w localStorage nadąża za kolejką także po powrocie karty na ekran", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  seed(server);
  const first = new Sync(server.client(false).backend);
  await first.start();
  const key = `skryba.pending.${tabOf(first)}`;
  first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Raz."));
  await first.saved();
  // bez zaległości na dysku końcówka nie jest potrzebna
  expect(rescueOf(first)).toBeNull();

  // karta znika z ekranu, a zapis w IndexedDB utyka
  disk.stuck.add(key);
  pageVisibility("hidden");
  first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Raz. Dwa.", "ai"));
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<r1"]);
  expect(rescueOf(first)?.order).toHaveLength(2);

  // karta wraca, autor pisze dalej: końcówka nie może zostać przy stanie sprzed tych zmian
  pageVisibility("visible");
  first.dispatch("work.revised", revised("w1", "r3", headOf(first, "w1"), "Raz. Dwa. Trzy."));
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<r1", "r3<r2"]);
  first.dispatch("work.revised", revised("w1", "r4", headOf(first, "w1"), "Raz. Dwa. Trzy. Cztery."));
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<r1", "r4<r2"]);
  expect(rescueOf(first)?.order).toHaveLength(3);

  // strona pada bez pożegnania; następna karta składa kolejkę z dysku i końcówki
  await settle(0);
  disk.stuck.clear();
  locks.close(`skryba.tab.${tabOf(first)}`);
  await settle(0);
  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  expect(brief(pendingOf(second))).toEqual(["r1<w1-r0", "r2<r1", "r4<r2"]);
  await exchange(second, link);
  expect(server.library().works.w1).toMatchObject({ text: "Raz. Dwa. Trzy. Cztery.", headRevisionId: "r4" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
});

test("końcówka znika z localStorage, gdy zapis w IndexedDB dobiegnie końca", async () => {
  fakeLocks();
  const server = fakeServer();
  const sync = new Sync(server.client(false).backend);
  await sync.start();
  pageVisibility("hidden");
  sync.dispatch("capture.added", note("c1", "Myśl zapisana przy gasnącym ekranie."));
  expect(rescueOf(sync)?.tail).toHaveLength(1);
  await sync.saved();
  expect(rescueOf(sync)).toBeNull();
  expect(disk.data.get(`skryba.pending.${tabOf(sync)}`)).toHaveLength(1);
});

test("końcówka, która nie mieści się w localStorage, nie zostawia po sobie starszej", async () => {
  fakeLocks();
  const server = fakeServer();
  const sync = new Sync(server.client(false).backend);
  await sync.start();
  disk.stuck.add(`skryba.pending.${tabOf(sync)}`);
  pageVisibility("hidden");
  sync.dispatch("capture.added", note("c1", "Pierwsza myśl."));
  expect(rescueOf(sync)?.tail).toHaveLength(1);

  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Brak miejsca.", "QuotaExceededError");
  });
  try {
    sync.dispatch("capture.added", note("c2", "Druga myśl, już bez miejsca w localStorage."));
  } finally {
    full.mockRestore();
  }
  // stara końcówka opisywałaby kolejkę sprzed drugiej zmiany, więc znika razem z nieudanym zapisem
  expect(rescueOf(sync)).toBeNull();
});

test("zapis własnej kolejki, który nigdy się nie kończy, nie zatrzymuje startu: zmiany po zamkniętej karcie są w pamięci i wychodzą", async () => {
  fakeLocks();
  const server = fakeServer();
  snapshotOnDisk(server);
  disk.data.set("skryba.pending.dawna-karta", [storedEvent("e1", "capture.added", note("k1", "Zdanie z zamkniętej karty."))]);
  const link = server.client(false);
  const sync = new Sync(link.backend);
  disk.stuck.add(`skryba.pending.${tabOf(sync)}`);

  const outcome = await Promise.race([sync.start().then(() => "ruszyła"), settle(500).then(() => "wisi")]);
  expect(outcome).toBe("ruszyła");
  expect(sync.getState().ready).toBe(true);
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie z zamkniętej karty."]);
  // cudza kolejka zostaje na dysku, dopóki własna nie jest zapisana
  expect(disk.data.has("skryba.pending.dawna-karta")).toBe(true);

  await exchange(sync, link);
  expect(server.types()).toEqual(["capture.added"]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("kolejka zamkniętej karty, której nie da się przeczytać, czeka razem z końcówką na następną okazję", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  const first = new Sync(server.client(false).backend);
  await first.start();
  const key = `skryba.pending.${tabOf(first)}`;
  first.dispatch("work.created", created("w1", "Brzeg", ""));
  await first.saved();
  disk.stuck.add(key);
  first.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Zdanie z końcówki."));
  first.persistNow();
  await settle(0);
  disk.stuck.clear();
  locks.close(`skryba.tab.${tabOf(first)}`);
  await settle(0);

  disk.unreadable.add(key);
  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  // sama końcówka trafiłaby przed tekst, którego dotyczy: bez kolejki z dysku nie rusza się nic
  expect(second.getState().pendingCount).toBe(0);
  expect(rescueOf(first)?.tail).toHaveLength(1);

  // następny przegląd dysku przychodzi po chwili (w aplikacji co pół minuty), już po zwolnieniu blokady z poprzedniego
  await settle(0);
  disk.unreadable.clear();
  await adopt(second);
  expect(brief(pendingOf(second))).toEqual(["nowy w1", "r1<w1-r0"]);
  await exchange(second, link);
  expect(server.refusals).toEqual([]);
  expect(server.library().works.w1?.text).toBe("Zdanie z końcówki.");
});

test("bez blokad kart: nieudany odczyt wspólnej kolejki to nie pusta kolejka — żaden zapis jej nie kasuje", async () => {
  const server = fakeServer();
  snapshotOnDisk(server);
  disk.data.set("skryba.pending", [storedEvent("e1", "capture.added", note("k1", "Niewysłane zdanie z poprzedniej sesji."))]);
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(sync.getState().pendingCount).toBe(0);
  const onDisk = () => (disk.data.get("skryba.pending") as { payload: { text: string } }[]).map((event) => event.payload.text);

  // dysk dalej nie daje się czytać: nowa zmiana nie nadpisuje kolejki, a autor dostaje ostrzeżenie
  sync.dispatch("capture.added", note("k2", "Nowa myśl."));
  await sync.saved();
  expect(onDisk()).toEqual(["Niewysłane zdanie z poprzedniej sesji."]);
  expect(sync.getState().notice).toMatchObject({ sticky: true });
  // …z odpowiedzią dysku, przez którą zapis nie ruszył
  expect(sync.getState().notice?.text).toMatch(/Przeglądarka nie zapisała kopii na tym urządzeniu \(UnknownError\)/);

  // odczyt wraca: stare i nowe zmiany są w kolejce po kolei i razem trafiają na dysk
  disk.unreadable.clear();
  sync.dispatch("capture.added", note("k3", "Jeszcze jedna."));
  await sync.saved();
  expect(onDisk()).toEqual(["Niewysłane zdanie z poprzedniej sesji.", "Nowa myśl.", "Jeszcze jedna."]);

  await exchange(sync, link);
  expect(server.types()).toEqual(["capture.added", "capture.added", "capture.added"]);
  expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual(["Niewysłane zdanie z poprzedniej sesji.", "Nowa myśl.", "Jeszcze jedna."]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("lista kluczy, której dysk chwilowo nie podaje, nie rozdziela kolejki i końcówki zamkniętej karty", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  seed(server);
  const first = new Sync(server.client(false).backend);
  await first.start();
  const key = `skryba.pending.${tabOf(first)}`;
  first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Pierwsze zdanie."));
  await first.saved();
  disk.stuck.add(key);
  // nowszy autozapis zajmuje w kolejce miejsce pierwszego, ale na dysku leży jeszcze pierwszy
  first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Pierwsze zdanie. Drugie."));
  first.persistNow();
  await settle(0);
  disk.stuck.clear();
  locks.close(`skryba.tab.${tabOf(first)}`);
  await settle(0);
  expect(brief(disk.data.get(key))).toEqual(["r1<w1-r0"]);
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<w1-r0"]);
  expect(rescueOf(first)?.dropped).toHaveLength(1);

  disk.unlistable = 1;
  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  // sama końcówka poszłaby na serwer bez wiedzy o wersji, która leży na dysku; ta wróciłaby potem jako nowsza
  expect(second.getState().pendingCount).toBe(0);
  expect(rescueOf(first)?.tail).toHaveLength(1);
  expect(disk.data.has(key)).toBe(true);

  await adopt(second);
  expect(brief(pendingOf(second))).toEqual(["r2<w1-r0"]);
  await exchange(second, link);
  expect(server.types()).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
  expect(second.getState().pendingCount).toBe(0);
  expect(rescueOf(first)).toBeNull();
  expect(disk.data.has(key)).toBe(false);
});

test("dysk, który zawiódł tylko przy starcie, nie rozdziela kolejki i końcówki zamkniętej karty", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  seed(server);
  const first = new Sync(server.client(false).backend);
  await first.start();
  const key = `skryba.pending.${tabOf(first)}`;
  first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Pierwsze zdanie."));
  await first.saved();
  disk.stuck.add(key);
  first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Pierwsze zdanie. Drugie."));
  first.persistNow();
  await settle(0);
  disk.stuck.clear();
  locks.close(`skryba.tab.${tabOf(first)}`);
  await settle(0);
  expect(brief(disk.data.get(key))).toEqual(["r1<w1-r0"]);
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<w1-r0"]);

  // przy starcie nie udaje się ani odczyt kopii biblioteki, ani pierwsze pytanie o klucze; potem dysk działa
  disk.unreadable.add("skryba.snapshot");
  disk.unlistable = 1;
  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  // dysk nie odpowiedział tej karcie ani razu, ale to nie przeglądarka bez dysku: końcówka przychodzi razem z kolejką
  expect(brief(pendingOf(second))).toEqual(["r2<w1-r0"]);
  await exchange(second, link);
  expect(server.types()).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
  expect(second.getState().pendingCount).toBe(0);
  expect(rescueOf(first)).toBeNull();
  expect(disk.data.has(key)).toBe(false);
});

test("dysk, który tej karcie odpowiedział dotąd tylko listą kluczy, przy późniejszej odmowie nie rozdziela kolejki i końcówki", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  seed(server);
  const first = new Sync(server.client(false).backend);
  await first.start();
  const key = `skryba.pending.${tabOf(first)}`;
  // druga karta startuje, gdy pierwsza jeszcze żyje: kopii biblioteki dysk jej nie daje, ale listę kluczy podaje
  disk.unreadable.add("skryba.snapshot");
  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  expect(second.getState().pendingCount).toBe(0);

  first.dispatch("work.revised", revised("w1", "r1", headOf(first, "w1"), "Pierwsze zdanie."));
  await first.saved();
  disk.stuck.add(key);
  first.dispatch("work.revised", revised("w1", "r2", headOf(first, "w1"), "Pierwsze zdanie. Drugie."));
  first.persistNow();
  await settle(0);
  disk.stuck.clear();
  locks.close(`skryba.tab.${tabOf(first)}`);
  await settle(0);
  expect(brief(disk.data.get(key))).toEqual(["r1<w1-r0"]);
  expect(brief(rescueOf(first)?.tail)).toEqual(["r2<w1-r0"]);

  // lista kluczy zawodzi, i to dwa razy z rzędu: to chwilowa odmowa dysku, który już odpowiadał, a nie przeglądarka
  // bez dysku, więc sama końcówka nie idzie przodem
  disk.unlistable = 2;
  await adopt(second);
  await settle(400);
  expect(brief(pendingOf(second))).toEqual([]);
  expect(rescueOf(first)?.tail).toHaveLength(1);
  expect(disk.data.has(key)).toBe(true);

  disk.unlistable = 0;
  await adopt(second);
  expect(brief(pendingOf(second))).toEqual(["r2<w1-r0"]);
  await exchange(second, link);
  expect(server.types()).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
  expect(rescueOf(first)).toBeNull();
  expect(disk.data.has(key)).toBe(false);
});

test("przeglądarka, w której dysk nie odpowiada wcale i nie ma po kim przejmować, startuje bez czekania na dysk", async () => {
  fakeLocks();
  const server = fakeServer();
  seed(server);
  disk.dead = true;
  const sync = new Sync(server.client(false).backend);
  void sync.start();
  // żaden zegar nie zdążył wybić: drugie pytanie o klucze jest tylko dla końcówek po zamkniętych kartach
  await settle(0);
  expect(sync.getState().ready).toBe(true);
  expect(sync.getState().library.works.w1?.title).toBe("Brzeg");
});

test("bez blokad kart: końcówka zamkniętej karty wraca razem ze wspólną kolejką, gdy tylko da się ją przeczytać", async () => {
  const server = fakeServer();
  const make = storedEvent("e1", "work.created", created("w1", "Brzeg", ""));
  const write = storedEvent("e2", "work.revised", revised("w1", "r1", "w1-r0", "Zdanie z końcówki."));
  disk.data.set("skryba.pending", [make]);
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e1", "e2"], tail: [write], dropped: [] }));
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(sync.getState().pendingCount).toBe(0);

  // dysk wraca; autor pisze dalej i to jego zapis, a nie powrót karty na ekran, czyta wspólną kolejkę jeszcze raz
  disk.unreadable.clear();
  sync.dispatch("capture.added", note("k1", "Myśl zapisana po powrocie dysku."));
  await sync.saved();
  expect(brief(pendingOf(sync))).toEqual(["nowy w1", "r1<w1-r0", "capture.added"]);
  await exchange(sync, link);
  expect(server.refusals).toEqual([]);
  expect(server.types()).toEqual(["work.created", "work.revised", "capture.added"]);
  expect(server.library().works.w1?.text).toBe("Zdanie z końcówki.");
  expect(server.library().works.w1?.conflict).toBeUndefined();
  expect(localStorage.getItem("skryba.rescue.dawna-karta")).toBeNull();
});

test("bez blokad kart: zmiany ze wspólnej kolejki nie wychodzą przed końcówką, która mówi, że jedna z nich jest już nieaktualna", async () => {
  const server = fakeServer();
  seed(server);
  const older = storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."));
  const newer = storedEvent("e2", "work.revised", revised("w1", "r2", "w1-r0", "Pierwsze zdanie. Drugie."));
  disk.data.set("skryba.pending", [older]);
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e2"], tail: [newer], dropped: ["e1"] }));
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  link.hello();
  await settle();
  // zapisek wychodzi na serwer, choć dysk nie daje jeszcze przeczytać wspólnej kolejki
  sync.dispatch("capture.added", note("k1", "Myśl zapisana, zanim dysk wrócił."));
  await until(() => server.types().includes("capture.added"), "zapisek na serwerze");
  await settle();
  expect(sync.getState().pendingCount).toBe(1);

  // dysk wraca; kolejkę czyta zapis po potwierdzeniu zapisku, gdy żadna wysyłka nie jest w drodze
  disk.unreadable.clear();
  link.deliver();
  await until(() => server.library().works.w1?.headRevisionId === "r2", "nowsza wersja na serwerze");
  await drained(sync, link);
  // starsza wersja wysłana przed końcówką zrobiłaby z jednego autozapisu rozjazd dwóch urządzeń
  expect(server.types()).toEqual(["work.created", "capture.added", "work.revised"]);
  expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
  expect(sync.getState().pendingCount).toBe(0);
  expect(localStorage.getItem("skryba.rescue.dawna-karta")).toBeNull();
});

for (const trigger of ["wysyłka zapisku wraca", "kanał na żywo otwiera się"] as const) {
  test(`bez blokad kart: ${trigger}, zanim dysk poda listę kluczy — autozapis unieważniony przez końcówkę nie wychodzi na serwer`, async () => {
    const server = fakeServer();
    seed(server);
    const older = storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."));
    const newer = storedEvent("e2", "work.revised", revised("w1", "r2", "w1-r0", "Pierwsze zdanie. Drugie."));
    disk.data.set("skryba.pending", [older]);
    localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e2"], tail: [newer], dropped: ["e1"] }));
    disk.unreadable.add("skryba.pending");
    const link = server.client(false);
    const sync = new Sync(link.backend);
    await sync.start();
    const online = trigger === "wysyłka zapisku wraca";
    if (online) {
      link.hello();
      await settle();
    }

    // dysk wraca, ale listę kluczy podaje dopiero po chwili: zapis zapisku czyta wspólną kolejkę i czeka na końcówki
    disk.unreadable.clear();
    let listed = () => {};
    const slow = new Promise<void>((resolve) => {
      listed = resolve;
    });
    // każde pytanie o klucze czeka na tę samą chwilę (pyta też dosyłanie załączników po otwarciu kanału)
    disk.listing = () => slow;
    // serwer odpowiada na wysyłkę zapisku dopiero wtedy, gdy dysk miał już czas oddać wspólną kolejkę
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    if (online) server.state.posting = () => answered;
    sync.dispatch("capture.added", note("k1", "Myśl zapisana, kiedy dysk wracał."));
    await settle();
    server.state.posting = null;
    if (online) answer();
    else link.hello();
    await until(() => server.types().includes("capture.added"), "zapisek na serwerze");
    // po wysyłce zapisku aplikacja od razu bierze następną partię: nie może w niej być wersji, którą końcówka unieważnia
    await settle();
    link.deliver();
    await settle();
    expect(server.types()).toEqual(["work.created", "capture.added"]);

    disk.listing = null;
    listed();
    await until(() => server.library().works.w1?.headRevisionId === "r2", "nowsza wersja na serwerze");
    await drained(sync, link);
    // starsza wersja wysłana przed końcówką zrobiłaby z jednego autozapisu rozjazd dwóch urządzeń
    expect(server.types()).toEqual(["work.created", "capture.added", "work.revised"]);
    expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
    expect(server.library().works.w1?.conflict).toBeUndefined();
    expect(localStorage.getItem("skryba.rescue.dawna-karta")).toBeNull();
  });
}

test("bez blokad kart: końcówka wspólnej kolejki staje przy niej od razu, a nie po kolejce innej karty, którą dysk czyta powoli", async () => {
  const server = fakeServer();
  seed(server);
  const older = storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."));
  const newer = storedEvent("e2", "work.revised", revised("w1", "r2", "w1-r0", "Pierwsze zdanie. Drugie."));
  disk.data.set("skryba.pending", [older]);
  // kolejka karty z czasów, gdy ta przeglądarka miała blokady kart
  disk.data.set("skryba.pending.stara-karta", [storedEvent("e3", "capture.added", note("k9", "Myśl z dawnej karty."))]);
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e2"], tail: [newer], dropped: ["e1"] }));
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(sync.getState().pendingCount).toBe(0);
  link.hello();
  await settle();

  disk.unreadable.clear();
  let read = () => {};
  const slow = new Promise<void>((resolve) => {
    read = resolve;
  });
  disk.reading = (key) => (key === "skryba.pending.stara-karta" ? slow : undefined);
  sync.dispatch("capture.added", note("k1", "Myśl zapisana, kiedy dysk wracał."));
  await until(() => pendingOf(sync).some((event) => event.type === "work.revised"), "wspólna kolejka w pamięci");
  // dysk czyta jeszcze kolejkę dawnej karty, a następna zmiana autora zabiera na serwer wszystko, co już stoi
  // w kolejce: wersja ze wspólnej kolejki musi w tej chwili wiedzieć, że zastąpiła ją nowsza
  sync.dispatch("capture.added", note("k2", "Druga myśl, zanim dysk skończył czytać."));
  await until(() => server.types().filter((type) => type === "capture.added").length === 2, "oba zapiski na serwerze");
  expect(server.library().works.w1?.headRevisionId).toBe("r2");
  expect(server.types()).toEqual(["work.created", "capture.added", "work.revised", "capture.added"]);

  disk.reading = null;
  read();
  await until(() => server.types().filter((type) => type === "capture.added").length === 3, "zapisek z dawnej karty na serwerze");
  await drained(sync, link);
  expect(server.refusals).toEqual([]);
  expect(server.types()).toEqual(["work.created", "capture.added", "work.revised", "capture.added", "capture.added"]);
  expect(server.library().works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
  await until(() => !disk.data.has("skryba.pending.stara-karta") && localStorage.getItem("skryba.rescue.dawna-karta") === null, "posprzątane klucze dawnych kart");
});

test("z blokadami kart: wspólna kolejka po przeglądarce bez blokad staje przed swoją końcówką, w kolejności, w jakiej podał je dysk", async () => {
  fakeLocks();
  const server = fakeServer();
  seed(server);
  const older = storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."));
  const newer = storedEvent("e2", "work.revised", revised("w1", "r2", "w1-r0", "Pierwsze zdanie. Drugie."));
  disk.data.set("skryba.pending", [older]);
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e2"], tail: [newer], dropped: ["e1"] }));
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  // końcówka wczytana przed kolejką nie miałaby komu powiedzieć, że starsza wersja straciła ważność
  expect(brief(pendingOf(sync))).toEqual(["r2<w1-r0"]);
  link.hello();
  await until(() => server.library().works.w1?.headRevisionId === "r2", "nowsza wersja na serwerze");
  await drained(sync, link);
  expect(server.types()).toEqual(["work.created", "work.revised"]);
  expect(server.library().works.w1?.conflict).toBeUndefined();
});

test("bez blokad kart: wspólna kolejka przeczytana dopiero przy zapisie wychodzi na serwer od razu, bez czekania na następną zmianę", async () => {
  const server = fakeServer();
  seed(server);
  disk.data.set("skryba.pending", [storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."))]);
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  link.hello();
  await settle();
  sync.dispatch("capture.added", note("k1", "Myśl zapisana, zanim dysk wrócił."));
  await until(() => server.types().includes("capture.added"), "zapisek na serwerze");
  await settle();

  // dysk wraca, a po zamkniętych kartach nie ma nic więcej: zmiana z kolejki nie ma na co czekać
  disk.unreadable.clear();
  link.deliver();
  await until(() => server.library().works.w1?.headRevisionId === "r1", "zmiana ze wspólnej kolejki na serwerze");
  expect(server.types()).toEqual(["work.created", "capture.added", "work.revised"]);
  expect(server.library().works.w1?.text).toBe("Pierwsze zdanie.");
  // autor widzi ją u siebie, zanim serwer odeśle ją kanałem na żywo
  expect(sync.getState().library.works.w1?.text).toBe("Pierwsze zdanie.");
  expect(sync.getState().pendingCount).toBe(1);
});

test("bez blokad kart: końcówka zamkniętej karty czeka, dopóki wspólnej kolejki nie da się przeczytać", async () => {
  const server = fakeServer();
  const make = storedEvent("e1", "work.created", created("w1", "Brzeg", ""));
  const write = storedEvent("e2", "work.revised", revised("w1", "r1", "w1-r0", "Zdanie z końcówki."));
  disk.data.set("skryba.pending", [make]);
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e1", "e2"], tail: [write], dropped: [] }));
  disk.unreadable.add("skryba.pending");
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  // wersja tekstu bez zdarzenia, które ten tekst zakłada, trafiłaby na serwer jako zmiana nieistniejącego tekstu
  expect(sync.getState().pendingCount).toBe(0);
  expect(localStorage.getItem("skryba.rescue.dawna-karta")).not.toBeNull();

  disk.unreadable.clear();
  await adopt(sync);
  expect(brief(pendingOf(sync))).toEqual(["nowy w1", "r1<w1-r0"]);
  await exchange(sync, link);
  expect(server.refusals).toEqual([]);
  expect(server.library().works.w1?.text).toBe("Zdanie z końcówki.");
  expect(server.library().captures).toEqual({});
});

test("przeglądarka, w której dysk nie odpowiada wcale: końcówka w localStorage jest wszystkim, co zostało, i wychodzi na serwer raz", async () => {
  fakeLocks();
  const server = fakeServer();
  disk.dead = true;
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e1"], tail: [storedEvent("e1", "capture.added", note("k1", "Zdanie z karty zamkniętej bez dysku."))], dropped: [] }));
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie z karty zamkniętej bez dysku."]);
  await exchange(sync, link);
  expect(server.types()).toEqual(["capture.added"]);
  expect(sync.getState().pendingCount).toBe(0);

  // końcówki nie było jak posprzątać, ale następny przegląd nie przynosi tej samej zmiany drugi raz
  expect(localStorage.getItem("skryba.rescue.dawna-karta")).not.toBeNull();
  const posts = server.posts.length;
  await adopt(sync);
  await settle();
  expect(sync.getState().pendingCount).toBe(0);
  expect(server.posts).toHaveLength(posts);
});

test("bez blokad kart, dysk nie odpowiada wcale: końcówka zamkniętej karty wychodzi na serwer raz, a aplikacja nie pyta dysku w kółko", async () => {
  const server = fakeServer();
  disk.dead = true;
  localStorage.setItem("skryba.rescue.dawna-karta", JSON.stringify({ order: ["e1"], tail: [storedEvent("e1", "capture.added", note("k1", "Zdanie z karty zamkniętej bez dysku."))], dropped: [] }));
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie z karty zamkniętej bez dysku."]);
  await exchange(sync, link);
  expect(server.types()).toEqual(["capture.added"]);
  expect(sync.getState().pendingCount).toBe(0);
  expect(localStorage.getItem("skryba.rescue.dawna-karta")).not.toBeNull();

  // Zapis, który bez odczytu wspólnej kolejki i tak się nie uda, nie zleca następnego przeglądu po zamkniętych
  // kartach. Dysk dostaje pytanie, gdy coś się dzieje, a nie co ćwierć sekundy do końca życia karty: po wymianie
  // z serwerem pytania ustają.
  let quiet = false;
  for (let round = 0; round < 5 && !quiet; round++) {
    const before = disk.asked;
    await settle(700);
    quiet = disk.asked === before;
  }
  expect(quiet).toBe(true);
  expect(server.types()).toEqual(["capture.added"]);

  // Dysk wraca: następna zmiana zapisuje kolejkę i dopiero wtedy znika końcówka po zamkniętej karcie. Nic nie idzie drugi raz.
  disk.dead = false;
  sync.dispatch("capture.added", note("k2", "Zdanie po powrocie dysku."));
  await drained(sync, link);
  await until(() => localStorage.getItem("skryba.rescue.dawna-karta") === null, "końcówka po zamkniętej karcie znika");
  expect(server.types()).toEqual(["capture.added", "capture.added"]);
  expect(server.refusals).toEqual([]);
  expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual(["Zdanie z karty zamkniętej bez dysku.", "Zdanie po powrocie dysku."]);
});

test("dysk odmawia zapisu: zmiana przejęta po zamkniętej karcie wychodzi raz i nie wraca na ekran przy następnym przeglądzie", async () => {
  fakeLocks();
  const server = fakeServer();
  seed(server);
  disk.data.set("skryba.pending.dawna-karta", [storedEvent("e1", "work.revised", revised("w1", "r1", "w1-r0", "Zdanie z zamkniętej karty."))]);
  disk.broken = "QuotaExceededError";
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  await exchange(sync, link);
  expect(server.library().works.w1?.text).toBe("Zdanie z zamkniętej karty.");
  expect(sync.getState().pendingCount).toBe(0);
  // własnego zapisu nie było, więc cudzy klucz został na dysku
  expect(disk.data.has("skryba.pending.dawna-karta")).toBe(true);

  // autor pisze dalej; kolejny przegląd dysku nie może cofnąć ekranu do zdania sprzed tej zmiany
  sync.dispatch("work.revised", revised("w1", "r2", headOf(sync, "w1"), "Zdanie z zamkniętej karty. I następne."));
  await drained(sync, link);
  const posts = server.posts.length;
  const snapshots = server.state.snapshots;
  await adopt(sync);
  expect(sync.getState().pendingCount).toBe(0);
  expect(sync.getState().library.works.w1?.text).toBe("Zdanie z zamkniętej karty. I następne.");
  await settle();
  link.deliver();
  expect(server.posts).toHaveLength(posts);
  expect(server.state.snapshots).toBe(snapshots);
  expect(server.library().works.w1).toMatchObject({ text: "Zdanie z zamkniętej karty. I następne.", headRevisionId: "r2" });
  expect(server.library().works.w1?.conflict).toBeUndefined();
});

test("dwie zamknięte karty zostawiły tę samą zmianę: wersja tekstu staje za zdarzeniem, które ten tekst zakłada", async () => {
  fakeLocks();
  const server = fakeServer();
  const make = storedEvent("e1", "work.created", created("w1", "Brzeg", ""));
  const write = storedEvent("e2", "work.revised", revised("w1", "r1", "w1-r0", "Zdanie dopisane w drugiej karcie."));
  // pierwsza karta zostawiła nowy tekst; druga go przejęła, dopisała zdanie i też zniknęła, zanim usunęła klucz pierwszej
  disk.data.set("skryba.pending.karta-a", [make]);
  disk.data.set("skryba.pending.karta-b", [make, write]);
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(brief(pendingOf(sync))).toEqual(["nowy w1", "r1<w1-r0"]);

  await exchange(sync, link);
  expect(server.refusals).toEqual([]);
  expect(server.library().works.w1?.text).toBe("Zdanie dopisane w drugiej karcie.");
  expect(server.library().captures).toEqual({});
  expect(sync.getState().pendingCount).toBe(0);
});

test("pytanie o zapis: zmiany, które doszły w trakcie czekania, nie wyglądają jak odmowa dysku", async () => {
  fakeLocks();
  const server = fakeServer();
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  link.hello();
  await settle();
  link.backend.postEvents = async () => {
    throw new TypeError("Failed to fetch");
  };
  const key = `skryba.pending.${tabOf(sync)}`;
  const gates: (() => void)[] = [];
  disk.hold = (target) => (target === key ? new Promise<void>((open) => gates.push(open)) : undefined);

  sync.dispatch("capture.added", note("c1", "Myśl zapisana tuż przed przeładowaniem."));
  await settle(0);
  // pierwszy zapis kolejki jest w drodze, gdy aplikacja pyta, czy wszystko leży już na dysku
  const answer = sync.saved();
  gates[0]?.();
  await settle(0);
  // teraz w drodze jest drugi zapis: ten, na który pytanie czeka
  expect(gates).toHaveLength(2);
  // w tej chwili przychodzi zmiana z laptopa, a autor dopisuje jeszcze jedną myśl: kolejka zapisuje się jeszcze raz
  server.accept([foreignEvent("lap-1", "capture.added", note("c9", "Zmiana z laptopa."))]);
  link.deliver();
  sync.dispatch("capture.added", note("c2", "Jeszcze jedna myśl, dopisana w trakcie."));
  disk.hold = null;
  gates[1]?.();

  // odpowiedź przychodzi dopiero po tym ostatnim zapisie i mówi o całej kolejce
  expect(await answer).toBe(true);
  expect(brief(disk.data.get(key))).toEqual(["capture.added", "capture.added"]);
});

test("zapis kolejki, który nigdy się nie kończy: pytanie o zapis dostaje odpowiedź, zamiast wisieć razem z nim", async () => {
  fakeLocks();
  const server = fakeServer();
  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  disk.stuck.add(`skryba.pending.${tabOf(sync)}`);
  sync.dispatch("capture.added", note("c1", "Myśl, której dysk nie kończy zapisywać."));
  expect(await sync.saved(30)).toBe(false);

  // zmiana wyszła na serwer: zawieszony zapis niczego już nie trzyma i przeładowanie nic nie zgubi
  await exchange(sync, link);
  expect(sync.getState().pendingCount).toBe(0);
  expect(await sync.saved(30)).toBe(true);
});

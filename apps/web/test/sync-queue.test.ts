import { beforeEach, expect, test, vi } from "vitest";
import { type AnyDraftEvent, apply, emptyLibrary, snapshotChapters, snapshotItems } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { saveFile } from "../src/lib/download.ts";
import { Sync } from "../src/sync.ts";
import { type FakeDisk, adopt, brief, clearDisk, created, drained, endTimersWithTest, fakeLocks, fakeServer, foreignEvent, headOf, note, pendingOf, revised, serverEvent, settle, tabOf, until } from "./sync-fakes.ts";

const disk = vi.hoisted((): FakeDisk => ({ data: new Map<string, unknown>(), stuck: new Set<string>(), unreadable: new Set<string>(), broken: "" }));

vi.mock("idb-keyval", async () => (await import("./sync-fakes.ts")).diskModule(disk));
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

endTimersWithTest();

beforeEach(() => {
  clearDisk(disk);
  localStorage.clear();
  vi.mocked(saveFile).mockClear();
  Reflect.deleteProperty(navigator, "locks");
});

/** Jedna karta połączona z serwerem; `demo` wyłącza zapis na dysk, tak jak w pozostałych testach kolejki. */
async function online(demo = true) {
  const server = fakeServer();
  const link = server.client(demo);
  const sync = new Sync(link.backend);
  await sync.start();
  link.hello();
  return { server, link, sync };
}

/** Połączenie i wymiana do skutku: wysyłka i doręczenie kanałem na żywo, aż kolejka będzie pusta. */
async function exchanged(sync: Sync, link: ReturnType<ReturnType<typeof fakeServer>["client"]>): Promise<void> {
  link.hello();
  await drained(sync, link);
}

/** Plik, który aplikacja oddała przeglądarce do zapisania: nazwa i treść. */
async function savedFile(index = 0): Promise<{ name: string; text: string }> {
  const [name, file] = vi.mocked(saveFile).mock.calls[index] as [string, Blob];
  return { name, text: await file.text() };
}

test("odpowiedź serwera przepadła: następny autozapis nie zastępuje wysłanej wersji i nie robi rozjazdu", async () => {
  const { server, link, sync } = await online();
  expect(sync.dispatch("work.created", created("w1", "Brzeg", ""))).toBeNull();
  await drained(sync, link);

  // Serwer zapisał wersję, ale odpowiedź nie wróciła, a kanał na żywo milczy.
  let lost = true;
  link.backend.postEvents = async (events) => {
    const result = server.accept(events);
    if (lost) {
      lost = false;
      throw new TypeError("Failed to fetch");
    }
    return result;
  };
  expect(sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie."))).toBeNull();
  await until(() => server.types().length === 2, "wersja tekstu na serwerze");
  expect(server.types()).toEqual(["work.created", "work.revised"]);
  expect(sync.getState().pendingCount).toBe(1);

  // Autor pisze dalej; edytor podaje jako podstawę wersję, którą ma przed sobą.
  expect(headOf(sync, "w1")).toBe("r1");
  expect(sync.dispatch("work.revised", revised("w1", "r2", "r1", "Pierwsze zdanie. Drugie."))).toBeNull();
  expect(sync.getState().pendingCount).toBe(2);
  await drained(sync, link);

  expect(server.types()).toEqual(["work.created", "work.revised", "work.revised"]);
  expect(server.refusals).toEqual([]);
  expect(sync.getState().library.works.w1).toMatchObject({ text: "Pierwsze zdanie. Drugie.", headRevisionId: "r2", revisionCount: 3 });
  expect(sync.getState().library.works.w1?.conflict).toBeUndefined();
  expect(sync.getState().pendingCount).toBe(0);
});

test("autozapisy bez sieci sklejają się w jedną wersję, ale nie przez inne zapisy ani dłużej niż pięć minut", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-03-01T08:00:00.000Z"));
    const server = fakeServer();
    const link = server.client();
    const sync = new Sync(link.backend);
    await sync.start();
    const queue = () => (sync as unknown as { pending: AnyDraftEvent[] }).pending.map((event) => (event.type === "work.revised" ? `${event.payload.revisionId}<${event.payload.baseRevisionId}` : event.type));
    const write = (revisionId: string, text: string, origin: "editor" | "ai" = "editor") => expect(sync.dispatch("work.revised", revised("w1", revisionId, headOf(sync, "w1"), text, origin))).toBeNull();

    sync.dispatch("work.created", created("w1", "Brzeg", ""));
    sync.dispatch("work.created", created("w2", "Latarnia", ""));
    write("r1", "Raz.");
    write("r2", "Raz. Dwa.");
    write("r3", "Raz. Dwa. Trzy.");
    // trzy autozapisy to jedna wersja, z podstawą pierwszego
    expect(queue()).toEqual(["work.created", "work.created", "r3<w1-r0"]);

    // poprawka przyjęta od Claude jest osobną wersją i przerywa sklejanie
    write("r4", "Raz, dwa, trzy.", "ai");
    write("r5", "Raz, dwa, trzy. Cztery.");
    write("r6", "Raz, dwa, trzy. Cztery. Pięć.");
    expect(queue()).toEqual(["work.created", "work.created", "r3<w1-r0", "r4<r3", "r6<r4"]);

    // zapis innego tekstu też: wersje dwóch tekstów nie mieszają się w kolejce
    sync.dispatch("work.revised", revised("w2", "l1", "w2-r0", "Światło."));
    write("r7", "Raz, dwa, trzy. Cztery. Pięć. Sześć.");
    expect(queue().slice(-2)).toEqual(["l1<w2-r0", "r7<r6"]);

    // po pięciu minutach ciągłego pisania zaczyna się nowa wersja, żeby historia miała do czego wrócić
    vi.setSystemTime(new Date("2026-03-01T08:04:59.000Z"));
    write("r8", "Siedem.");
    expect(queue().slice(-1)).toEqual(["r8<r6"]);
    vi.setSystemTime(new Date("2026-03-01T08:05:01.000Z"));
    write("r9", "Siedem. Osiem.");
    expect(queue().slice(-2)).toEqual(["r8<r6", "r9<r8"]);

    // po połączeniu wszystko dociera po kolei i serwer nie widzi w tym rozjazdu
    vi.useRealTimers();
    link.hello();
    await drained(sync, link);
    expect(server.types().filter((type) => type !== "work.created")).toEqual(["work.revised", "work.revised", "work.revised", "work.revised", "work.revised", "work.revised"]);
    expect(server.refusals).toEqual([]);
    expect(sync.getState().library.works.w1).toMatchObject({ text: "Siedem. Osiem.", headRevisionId: "r9" });
    expect(sync.getState().pendingCount).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("sklejone autozapisy sumują czas pisania, a wersja, która nie ustąpiła, zostaje przy swoim", async () => {
  const server = fakeServer();
  const link = server.client();
  const sync = new Sync(link.backend);
  await sync.start();
  const times = () =>
    (sync as unknown as { pending: AnyDraftEvent[] }).pending.flatMap((event) => (event.type === "work.revised" ? [`${event.payload.revisionId}:${event.payload.seconds ?? "-"}`] : []));
  const write = (revisionId: string, text: string, seconds?: number, origin: "editor" | "ai" = "editor") =>
    expect(sync.dispatch("work.revised", { ...revised("w1", revisionId, headOf(sync, "w1"), text, origin), ...(seconds === undefined ? {} : { seconds }) })).toBeNull();
  const measured = (library: ReturnType<typeof server.library>) =>
    Object.values(library.activity)
      .flatMap((bucket) => Object.values(bucket))
      .reduce((sum, entry) => sum + (entry.seconds ?? 0), 0);

  sync.dispatch("work.created", created("w1", "Brzeg", ""));
  write("r1", "Raz.", 20);
  write("r2", "Raz. Dwa.", 35);
  // autozapis bez czasu (wklejony akapit) nie gubi tego, co niosły poprzednie
  write("r3", "Raz. Dwa. Trzy.");
  expect(times()).toEqual(["r3:55"]);
  // kopia biblioteki na urządzeniu liczy czas każdej wersji raz, także tej, która ustąpiła następnej
  expect(measured(sync.getState().library)).toBe(55);

  // wersja z poprawkami Claude jest osobna i czasu nie niesie; autozapis po niej zaczyna od własnego
  write("r4", "Raz, dwa, trzy.", undefined, "ai");
  write("r5", "Raz, dwa, trzy. Cztery.", 12);
  expect(times()).toEqual(["r3:55", "r4:-", "r5:12"]);

  // wersja zapisana na życzenie nie ustępuje następnej: obie zostają przy swoim czasie
  sync.keepLast();
  write("r6", "Raz, dwa, trzy. Cztery. Pięć.", 7);
  expect(times()).toEqual(["r3:55", "r4:-", "r5:12", "r6:7"]);

  // suma nie przekracza doby, bo dłuższego czasu serwer by nie przyjął, a odmowa zabrałaby całą wersję
  write("r7", "Raz, dwa, trzy. Cztery. Pięć. Sześć.", 86_399);
  expect(times().at(-1)).toBe("r7:86400");

  link.hello();
  await drained(sync, link);
  expect(server.refusals).toEqual([]);
  expect(measured(server.library())).toBe(55 + 12 + 86_400);
  expect(measured(sync.getState().library)).toBe(55 + 12 + 86_400);
});

test("migawka książki zrobiona bez sieci chroni wersje, które wskazuje: dalsze pisanie staje za nią i obie wersje docierają", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-03-01T08:00:00.000Z"));
    const server = fakeServer();
    const link = server.client();
    const sync = new Sync(link.backend);
    await sync.start();
    const queue = () => brief((sync as unknown as { pending: AnyDraftEvent[] }).pending);
    const write = (workId: string, revisionId: string, text: string) => expect(sync.dispatch("work.revised", revised(workId, revisionId, headOf(sync, workId), text))).toBeNull();

    expect(sync.dispatch("shelf.set", { shelf: "Opowiadania", kind: "book" })).toBeNull();
    sync.dispatch("work.created", created("w1", "Brzeg", ""));
    sync.dispatch("work.created", created("w2", "Latarnia", "Światło."));
    write("w1", "r1", "Raz.");
    write("w1", "r2", "Raz. Dwa.");
    expect(queue()).toEqual(["shelf.set", "nowy w1", "nowy w2", "r2<w1-r0"]);

    // Migawka wskazuje autozapis, który jeszcze nie wyszedł, i wersję, z którą drugi rozdział powstał.
    const items = snapshotItems(sync.getState().library, "Opowiadania");
    expect(items.map((item) => ("work" in item ? item.revision : item.part))).toEqual(["r2", "w2-r0"]);
    expect(sync.dispatch("snapshot.taken", { snapshotId: "m1", shelf: "Opowiadania", name: "wysłane do redakcji", items })).toBeNull();

    // Autor pisze dalej w obu rozdziałach, w tej samej minucie: bez migawki „r3” zastąpiłoby „r2”.
    write("w1", "r3", "Raz. Dwa. Trzy.");
    write("w1", "r4", "Raz. Dwa. Trzy. Cztery.");
    write("w2", "l1", "Światło. Cień.");
    expect(queue()).toEqual(["shelf.set", "nowy w1", "nowy w2", "r2<w1-r0", "snapshot.taken", "r4<r2", "l1<w2-r0"]);
    // Sama zmiana nazwy migawki też nie otwiera drogi do sklejenia z wersją sprzed niej.
    expect(sync.dispatch("snapshot.updated", { snapshotId: "m1", name: "wysłane do redakcji, 1 marca" })).toBeNull();
    write("w2", "l2", "Światło. Cień. Mgła.");
    expect(queue().slice(-3)).toEqual(["l1<w2-r0", "snapshot.updated", "l2<l1"]);

    vi.useRealTimers();
    link.hello();
    await drained(sync, link);
    expect(server.refusals).toEqual([]);
    expect(server.types()).toEqual(["shelf.set", "work.created", "work.created", "work.revised", "snapshot.taken", "work.revised", "work.revised", "snapshot.updated", "work.revised"]);
    // Na serwerze jest każda wersja, którą migawka wskazuje, a po niej nowsza treść rozdziału.
    const stored = server.backup().events;
    const revisions = new Set(stored.flatMap((event) => (event.type === "work.created" || event.type === "work.revised" ? [event.payload.revisionId] : [])));
    const snapshot = server.library().snapshots.m1;
    expect(snapshot?.name).toBe("wysłane do redakcji, 1 marca");
    expect(snapshotChapters(snapshot ?? expect.fail("brak migawki")).map((place) => [place.item.revision, revisions.has(place.item.revision)])).toEqual([
      ["r2", true],
      ["w2-r0", true],
    ]);
    expect(stored.find((event) => event.type === "work.revised" && event.payload.revisionId === "r2")?.payload).toMatchObject({ text: "Raz. Dwa." });
    expect(server.library().works.w1).toMatchObject({ text: "Raz. Dwa. Trzy. Cztery.", headRevisionId: "r4" });
    expect(server.library().works.w1?.conflict).toBeUndefined();
    expect(sync.getState().library.snapshots.m1?.words).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});

test("plik, który chwilowo nie doszedł, zatrzymuje tylko swój zapisek: reszta kolejki idzie, a dopisek czeka na swoją kolej", async () => {
  const server = fakeServer();
  const link = server.client();
  const uploads: string[] = [];
  let down = true;
  link.backend.uploadBlob = async (_blob, name) => {
    uploads.push(name);
    if (down) throw new TypeError("Failed to fetch");
    return { sha: "a".repeat(64), mime: "image/jpeg", size: 1, name };
  };
  const sync = new Sync(link.backend);
  await sync.start();

  const sha = "a".repeat(64);
  await sync.stashBlob(sha, new Blob(["x"], { type: "image/jpeg" }));
  sync.dispatch("capture.added", { captureId: "kartka", kind: "photo", text: "", blobs: [{ sha, mime: "image/jpeg", size: 1, name: "kartka.jpg" }] });
  sync.dispatch("capture.text-set", { captureId: "kartka", text: "Dopisek do kartki." });
  sync.dispatch("capture.added", note("mysl", "Myśl."));
  sync.dispatch("work.created", created("w1", "Brzeg", "Początek."));

  link.hello();
  await drained(sync, link, 2);
  expect(uploads).toEqual(["kartka.jpg"]);
  expect(server.types()).toEqual(["capture.added", "work.created"]);
  expect(sync.getState().pendingCount).toBe(2);
  expect(sync.getState().notice).toBeNull();

  down = false;
  link.hello();
  await drained(sync, link);
  expect(uploads).toEqual(["kartka.jpg", "kartka.jpg"]);
  expect(server.types()).toEqual(["capture.added", "work.created", "capture.added", "capture.text-set"]);
  // dopisek nie poszedł przed swoim zapiskiem, więc serwer niczego nie odrzucił
  expect(server.refusals).toEqual([]);
  expect(sync.getState().library.captures.kartka).toMatchObject({ text: "Dopisek do kartki." });
  expect(sync.getState().pendingCount).toBe(0);
});

test("zmiana, której serwer nie przyjął, nie przepada: jej treść wraca jako zapisek, a komunikat czeka na zamknięcie", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Stary akapit."));
  await drained(sync, link);

  server.state.refuse = (event) => (event.type === "work.revised" ? "Tekst jest za długi." : null);
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Akapit, którego serwer nie chce."));
  await drained(sync, link);

  // tekst wraca do postaci z serwera, a to, co napisał autor, czeka w Zebranych
  expect(sync.getState().library.works.w1?.text).toBe("Stary akapit.");
  expect(server.types()).toEqual(["work.created", "capture.added"]);
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual(["Akapit, którego serwer nie chce."]);
  expect(sync.getState().pendingCount).toBe(0);
  expect(sync.getState().notice).toMatchObject({ text: "Serwer nie przyjął zmiany: Tekst jest za długi. Jej treść czeka w Zebranych.", sticky: true });

  // zwykły komunikat pokazuje się nad nim, ale go nie kasuje
  sync.notify("Tekst przeniesiony.");
  expect(sync.getState().notice?.text).toBe("Tekst przeniesiony.");
  sync.clearNotice();
  expect(sync.getState().notice?.text).toMatch(/czeka w Zebranych/);
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
});

test("zmiana powtarzająca to, co serwer już ma, schodzi z kolejki bez zapisku ratunkowego", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Ten sam akapit."));
  await drained(sync, link);

  server.state.refuse = () => "Wersja o tym identyfikatorze już istnieje.";
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Ten sam akapit."));
  await until(() => sync.getState().pendingCount === 0, "odrzucona zmiana poza kolejką");
  expect(sync.getState().pendingCount).toBe(0);
  expect(sync.getState().library.captures).toEqual({});
  expect(sync.getState().notice?.text).toBe("Serwer nie przyjął zmiany: Wersja o tym identyfikatorze już istnieje.");
});

test("zapisek ratunkowy, którego serwer też nie chce, zostaje na urządzeniu i nie krąży w kółko", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", ""));
  await drained(sync, link);

  server.state.refuse = () => "Serwer nie przyjmuje teraz zmian.";
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Zdanie, którego nie ma gdzie odłożyć."));
  await until(() => server.posts.length === 3, "wysyłka zapisku ratunkowego");
  // gdyby zapisek krążył, przez ten czas wyszedłby jeszcze nie raz
  await settle(120);

  expect(server.posts.slice(1).map((batch) => batch.map((event) => event.type))).toEqual([["work.revised"], ["capture.added"]]);
  // treść jest nadal w Zebranych na tym urządzeniu, choć serwer jej nie ma
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie, którego nie ma gdzie odłożyć."]);
  expect(sync.getState().pendingCount).toBe(1);
  expect(server.types()).toEqual(["work.created"]);
});

test("serwer odtworzony z kopii zapasowej: teksty, których nie zna, idą do pliku, a niewysłane zmiany dalej czekają", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  sync.dispatch("work.created", created("w2", "Latarnia", "Bez zmian."));
  await drained(sync, link);
  const backup = server.backup();

  // po zrobieniu kopii zapasowej autor pisał dalej, a serwer wszystko przyjął
  await settle(5);
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Wersja z wczoraj, której kopia zapasowa nie zna."));
  sync.dispatch("work.created", created("w3", "Nowy rozdział", "Tekst powstały po kopii."));
  sync.dispatch("capture.added", note("c1", "Zapisek powstały po kopii."));
  await drained(sync, link);

  // awaria: ostatnia myśl nie zdążyła wyjść
  let attempts = 0;
  link.backend.postEvents = async () => {
    attempts += 1;
    throw new TypeError("Failed to fetch");
  };
  sync.dispatch("capture.added", note("c2", "Myśl zapisana tuż przed awarią."));
  await until(() => attempts === 1, "nieudana wysyłka");
  expect(sync.getState().pendingCount).toBe(1);

  server.restore(backup);
  link.backend.postEvents = async (events) => server.accept(events);
  link.reset();
  await drained(sync, link);

  // kopia ustąpiła serwerowi…
  const library = sync.getState().library;
  expect(library.works.w1?.text).toBe("Wersja sprzed tygodnia.");
  expect(library.works.w3).toBeUndefined();
  expect(library.captures.c1).toBeUndefined();
  // …niewysłana zmiana poszła do odtworzonego dziennika…
  expect(server.types()).toEqual(["work.created", "work.created", "capture.added"]);
  expect(library.captures.c2).toMatchObject({ text: "Myśl zapisana tuż przed awarią." });
  expect(sync.getState().pendingCount).toBe(0);

  // …a to, co było tylko tutaj, czeka na zapisanie w pliku
  const notice = sync.getState().notice;
  expect(notice?.sticky).toBe(true);
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 2 teksty i 1 zapisek z tego urządzenia\. Zapisz to w pliku/);
  expect(notice?.action?.label).toBe("Zapisz w pliku");
  notice?.action?.run();
  expect(saveFile).toHaveBeenCalledTimes(1);
  const { name, text: markdown } = await savedFile();
  expect(name).toMatch(/^skryba-z-urzadzenia-\d{4}-\d{2}-\d{2}\.md$/);
  expect(markdown).toContain("## Brzeg");
  expect(markdown).toContain("Wersja z wczoraj, której kopia zapasowa nie zna.");
  expect(markdown).toContain("## Nowy rozdział");
  expect(markdown).toContain("Tekst powstały po kopii.");
  expect(markdown).toContain("Zapisek powstały po kopii.");
  expect(markdown).not.toContain("Bez zmian.");
  expect(markdown).not.toContain("Wersja sprzed tygodnia.");
});

test("serwer odtworzony z kopii zapasowej: wersja z urządzenia idzie do pliku także wtedy, gdy ktoś zdążył poprawić ten tekst na serwerze", async () => {
  const { server, link, sync: phone } = await online();
  phone.dispatch("work.created", created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  phone.dispatch("work.created", created("w2", "Latarnia", "Bez zmian."));
  phone.dispatch("capture.added", note("c1", "Notatka z dyktafonu, nieczytelna."));
  await drained(phone, link);
  const backup = server.backup();

  // po kopii zapasowej autor pisze na telefonie i poprawia zapisek; serwer wszystko przyjmuje, a potem traci dysk
  phone.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Rozdział napisany na telefonie po kopii zapasowej."));
  phone.dispatch("work.updated", { workId: "w2", synopsis: "Streszczenie dopisane po kopii zapasowej." });
  phone.dispatch("capture.text-set", { captureId: "c1", text: "Notatka przepisana ręcznie po kopii zapasowej." });
  await drained(phone, link);

  // serwer wraca z kopii; laptop łączy się pierwszy i poprawia ten sam tekst, więc na serwerze jest on teraz „nowszy”
  server.restore(backup);
  await settle(5);
  server.accept([foreignEvent("lap-1", "work.revised", revised("w1", "r9", "w1-r0", "Wersja sprzed tygodnia, z poprawioną literówką."))]);
  link.reset();
  await until(() => phone.getState().library.works.w1?.text === "Wersja sprzed tygodnia, z poprawioną literówką.", "biblioteka z odtworzonego serwera");

  const library = phone.getState().library;
  expect(library.works.w1?.text).toBe("Wersja sprzed tygodnia, z poprawioną literówką.");
  expect(library.works.w2?.synopsis).toBeUndefined();
  expect(library.captures.c1?.text).toBe("Notatka z dyktafonu, nieczytelna.");

  const notice = phone.getState().notice;
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 2 teksty i 1 zapisek z tego urządzenia\. Zapisz to w pliku/);
  notice?.action?.run();
  const { text } = await savedFile();
  expect(text).toContain("Rozdział napisany na telefonie po kopii zapasowej.");
  expect(text).toContain("Streszczenie: Streszczenie dopisane po kopii zapasowej.");
  expect(text).toContain("Notatka przepisana ręcznie po kopii zapasowej.");
});

test("serwer odtworzony z kopii zapasowej: tytuł zmieniony po kopii i opis zbioru też trafiają do pliku, a komunikat wymienia, co w nim jest", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Tekst bez zmian."));
  sync.dispatch("work.created", created("w2", "Latarnia", "Też bez zmian."));
  await drained(sync, link);
  const backup = server.backup();

  // po kopii zapasowej autor zmienia tylko tytuł i dopisuje opis zbioru: treść tekstów zostaje ta sama
  sync.dispatch("work.updated", { workId: "w1", title: "Brzeg o świcie" });
  sync.dispatch("shelf.set", { shelf: "Opowiadania", description: "Krótkie formy z lat nad zatoką." });
  sync.dispatch("capture.added", note("c1", "Pierwsza myśl po kopii."));
  sync.dispatch("capture.added", note("c2", "Druga myśl po kopii."));
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().library.works.w1?.title === "Brzeg", "biblioteka z odtworzonego serwera");
  expect(sync.getState().library.works.w1?.title).toBe("Brzeg");
  expect(sync.getState().library.shelves.Opowiadania?.description).toBeUndefined();

  // zapisek ani opis zbioru to nie „tekst”: autor czyta, co dokładnie czeka w pliku
  const notice = sync.getState().notice;
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 1 tekst, 2 zapiski i 1 opis zbioru z tego urządzenia\. Zapisz to w pliku, żeby nie przepadło\./);
  notice?.action?.run();
  const { text } = await savedFile();
  expect(text).toContain("## Brzeg o świcie");
  expect(text).toContain("Tekst bez zmian.");
  expect(text).toContain("## Opis zbioru „Opowiadania”\n\nKrótkie formy z lat nad zatoką.");
  expect(text).not.toContain("Latarnia");
});

test("serwer odtworzony z kopii zapasowej: szablony wpisu i pytania dziennika dodane po kopii trafiają do pliku, a te sprzed kopii nie", async () => {
  const { server, link, sync } = await online();
  const morning = { id: "t1", name: "Rano", text: "## Co mi się śniło\n\n" };
  const asked = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
  sync.dispatch("shelf.set", { shelf: "Sennik", kind: "journal", templates: [morning], questions: [asked] });
  await drained(sync, link);
  const backup = server.backup();

  // po kopii zapasowej autor dopisuje szablon i dwa pytania, a w drugim dzienniku zakłada pierwszy szablon
  sync.dispatch("shelf.set", { shelf: "Sennik", templates: [morning, { id: "t2", name: "Noc", text: "Godzina i pierwsza myśl:\n\n" }] });
  sync.dispatch("shelf.set", { shelf: "Sennik", questions: [asked, { id: "q2", text: "Czego nauczył mnie ten dzień?" }, { id: "q3", text: "Co odkładam na później?" }] });
  sync.dispatch("shelf.set", { shelf: "Podróże", kind: "journal", templates: [{ id: "t3", name: "Dzień w drodze", text: "Skąd i dokąd:\n\nCo widziałem:\n\n" }] });
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().library.shelves.Sennik?.templates?.length === 1, "biblioteka z odtworzonego serwera");
  expect(sync.getState().library.shelves.Sennik?.questions).toEqual([asked]);
  expect(sync.getState().library.shelves.Podróże).toBeUndefined();

  // komunikat liczy pozycje list, nie dzienniki: dwa szablony i dwa pytania
  const notice = sync.getState().notice;
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 2 szablony wpisu i 2 pytania na dziś z tego urządzenia\. Zapisz to w pliku, żeby nie przepadło\./);
  notice?.action?.run();
  const { text } = await savedFile();
  expect(text).toContain("## Szablon wpisu „Noc” (dziennik „Sennik”)\n\nGodzina i pierwsza myśl:");
  expect(text).toContain("## Szablon wpisu „Dzień w drodze” (dziennik „Podróże”)\n\nSkąd i dokąd:\n\nCo widziałem:");
  expect(text).toContain("## Pytania dziennika „Sennik”\n\n- Czego nauczył mnie ten dzień?\n- Co odkładam na później?");
  // to, co odtworzony serwer ma w tej samej postaci, do pliku nie idzie
  expect(text).not.toContain("Co mi się śniło");
  expect(text).not.toContain("Co mnie dziś zaskoczyło?");
});

test("serwer odtworzony drugi raz, zanim autor zapisał plik: jeden komunikat i jeden plik na wszystko, co czeka", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  await drained(sync, link);
  const backup = server.backup();
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Wersja, której kopia zapasowa nie zna."));
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().notice !== null, "komunikat o tekstach z urządzenia");
  expect(sync.getState().notice?.text).toMatch(/brakuje w tej postaci: 1 tekst z tego urządzenia/);

  // autor nie zapisał jeszcze pliku, pisze dalej, a serwer wraca z tej samej kopii jeszcze raz
  sync.dispatch("capture.added", note("c1", "Myśl zapisana między awariami."));
  await drained(sync, link);
  server.restore(backup);
  link.reset();
  await until(() => /1 tekst i 1 zapisek/.test(sync.getState().notice?.text ?? ""), "komunikat o wszystkim, co czeka na plik");

  const notice = sync.getState().notice;
  expect(notice?.text).toMatch(/brakuje w tej postaci: 1 tekst i 1 zapisek z tego urządzenia/);
  const action = notice?.action;
  sync.clearNotice();
  action?.run();
  expect(saveFile).toHaveBeenCalledTimes(1);
  const { text } = await savedFile();
  expect(text).toContain("Wersja, której kopia zapasowa nie zna.");
  expect(text).toContain("Myśl zapisana między awariami.");
  // po zamknięciu potwierdzenia wraca ten sam, jeden komunikat, a nie dwa osobne
  sync.clearNotice();
  expect(sync.getState().notice?.text).toMatch(/brakuje w tej postaci: 1 tekst i 1 zapisek z tego urządzenia/);
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
});

test("plik z tekstami z urządzenia: kopia w aplikacji zostaje, dopóki autor nie potwierdzi, że plik ma u siebie", async () => {
  const { server, link, sync } = await online(false);
  sync.dispatch("work.created", created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  await drained(sync, link);
  const backup = server.backup();
  sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Wersja, której kopia zapasowa nie zna."));
  await drained(sync, link);
  server.restore(backup);
  link.reset();
  await until(() => [...disk.data.keys()].some((key) => key.startsWith("skryba.orphans")), "teksty odłożone na dysku urządzenia");

  const stored = () => [...disk.data.keys()].filter((key) => key.startsWith("skryba.orphans"));
  expect(stored()).toHaveLength(1);
  /** Kliknięcie w przycisk komunikatu, tak jak robi to interfejs: komunikat znika, potem rusza działanie. */
  const press = (tab: Sync) => {
    const action = tab.getState().notice?.action;
    tab.clearNotice();
    action?.run();
  };

  // „Zapisz w pliku”: przeglądarka dostaje plik, ale aplikacja nie wie, czy go zapisała
  expect(sync.getState().notice?.action?.label).toBe("Zapisz w pliku");
  press(sync);
  expect(saveFile).toHaveBeenCalledTimes(1);
  expect(stored()).toHaveLength(1);
  expect(sync.getState().notice).toMatchObject({ sticky: true, action: { label: "Zapisane, usuń kopię" } });
  expect(sync.getState().notice?.text).toMatch(/^Przeglądarka dostała do zapisania: skryba-z-urzadzenia-\d{4}-\d{2}-\d{2}\.md\./);

  // zamknięcie drugiego komunikatu niczego nie usuwa: pierwszy wraca i plik można zapisać jeszcze raz
  sync.clearNotice();
  expect(sync.getState().notice?.action?.label).toBe("Zapisz w pliku");
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
  expect(stored()).toHaveLength(1);

  // po ponownym otwarciu aplikacji niezapisane teksty wracają z tym samym komunikatem
  const again = new Sync(server.client(false).backend);
  await again.start();
  await until(() => again.getState().notice !== null, "komunikat po ponownym otwarciu aplikacji");
  expect(again.getState().notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 1 tekst z tego urządzenia/);
  press(again);
  expect((await savedFile(1)).text).toContain("Wersja, której kopia zapasowa nie zna.");

  // dopiero potwierdzenie usuwa kopię i oba komunikaty
  expect(again.getState().notice?.action?.label).toBe("Zapisane, usuń kopię");
  press(again);
  await until(() => stored().length === 0, "kopia usunięta z urządzenia");
  expect(stored()).toEqual([]);
  expect(again.getState().notice).toBeNull();
});

test("zapis pliku z tekstami, który nigdy się nie kończy, nie zostawia urządzenia w pół drogi między dwiema bibliotekami", async () => {
  const { server, link, sync } = await online(false);
  sync.dispatch("work.created", created("w1", "Brzeg", "Wersja sprzed tygodnia."));
  await drained(sync, link);
  const backup = server.backup();
  sync.dispatch("work.created", created("w3", "Nowy rozdział", "Tekst powstały po kopii."));
  await drained(sync, link);

  server.restore(backup);
  disk.stuck.add("skryba.orphans.");
  link.reset();
  await until(() => sync.getState().notice?.action?.label === "Zapisz w pliku", "komunikat o tekstach z urządzenia");
  // kopia ustąpiła serwerowi, a komunikat o tekstach nie czekał na dysk
  expect(sync.getState().library.works.w3).toBeUndefined();
  expect(sync.getState().notice?.action?.label).toBe("Zapisz w pliku");

  // autor pisze dalej i zmiana dochodzi na serwer
  sync.dispatch("capture.added", note("c2", "Myśl zapisana po powrocie serwera."));
  await drained(sync, link);
  expect(server.types()).toEqual(["work.created", "capture.added"]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("załącznik, którego serwer nie przyjmie: plik zostaje na urządzeniu, dopóki autor nie potwierdzi, że zapisał go u siebie", async () => {
  const server = fakeServer();
  const link = server.client(false);
  link.backend.uploadBlob = async () => {
    throw new BackendError("Plik jest pusty albo za duży.", 413);
  };
  const sync = new Sync(link.backend);
  await sync.start();
  const sha = "b".repeat(64);
  await sync.stashBlob(sha, new Blob(["nagranie"], { type: "audio/webm" }));
  sync.dispatch("capture.added", { captureId: "glos", kind: "audio", text: "", blobs: [{ sha, mime: "audio/webm", size: 8, name: "nagranie.webm" }] });
  sync.dispatch("capture.text-set", { captureId: "glos", text: "Dopisek do nagrania." });
  link.hello();
  // Odczyt pliku z urządzenia dzieje się w tle, więc test czeka na skutek wymiany, nie na zegar.
  await until(() => {
    link.deliver();
    return Object.keys(server.library().captures).length > 0 && sync.getState().pendingCount === 0;
  }, "koniec wymiany z serwerem");

  // zapisek zszedł z kolejki, jego dopisek wrócił jako zwykły zapisek, a plik czeka
  expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual(["Dopisek do nagrania."]);
  expect(sync.getState().notice).toMatchObject({ text: "Zapisek nie został zachowany, bo serwer nie przyjął załącznika (nagranie.webm): Plik jest pusty albo za duży.", sticky: true, action: { label: "Zapisz plik na urządzeniu" } });
  const press = () => {
    const action = sync.getState().notice?.action;
    sync.clearNotice();
    action?.run();
  };
  press();
  expect(vi.mocked(saveFile).mock.calls.map(([name]) => name)).toEqual(["nagranie.webm"]);
  expect(disk.data.has(`skryba.blob.${sha}`)).toBe(true);
  expect(sync.getState().notice?.text).toMatch(/^Przeglądarka dostała do zapisania: nagranie\.webm\./);

  press();
  await until(() => !disk.data.has(`skryba.blob.${sha}`), "plik usunięty z urządzenia");
  expect(disk.data.has(`skryba.blob.${sha}`)).toBe(false);
  expect(sync.getState().notice).toBeNull();
});

test("dwa załączniki odrzucone z tego samego powodu: każdy plik ma własny komunikat i da się zapisać", async () => {
  const server = fakeServer();
  const link = server.client(false);
  link.backend.uploadBlob = async () => {
    throw new BackendError("Tego rodzaju pliku serwer nie przyjmuje.", 415);
  };
  const sync = new Sync(link.backend);
  await sync.start();
  const files = [
    { sha: "c".repeat(64), name: "poniedzialek.m4a" },
    { sha: "d".repeat(64), name: "wtorek.m4a" },
  ];
  for (const [index, file] of files.entries()) {
    await sync.stashBlob(file.sha, new Blob([`nagranie ${index}`], { type: "audio/x-nieznany" }));
    sync.dispatch("capture.added", { captureId: `glos-${index}`, kind: "audio", text: "", blobs: [{ sha: file.sha, mime: "audio/x-nieznany", size: 10, name: file.name }] });
  }
  link.hello();
  await drained(sync, link);

  // komunikaty o tej samej treści zlałyby się w jeden, a pierwszy plik zostałby na urządzeniu bez drogi wyjścia
  const press = () => {
    const action = sync.getState().notice?.action;
    sync.clearNotice();
    action?.run();
  };
  for (const file of [...files].reverse()) {
    expect(sync.getState().notice?.text).toBe(`Zapisek nie został zachowany, bo serwer nie przyjął załącznika (${file.name}): Tego rodzaju pliku serwer nie przyjmuje.`);
    press();
    press();
    await until(() => !disk.data.has(`skryba.blob.${file.sha}`), "plik usunięty z urządzenia");
  }
  expect(vi.mocked(saveFile).mock.calls.map(([name]) => name)).toEqual(["wtorek.m4a", "poniedzialek.m4a"]);
  expect([...disk.data.keys()].filter((key) => key.startsWith("skryba.blob."))).toEqual([]);
  expect(sync.getState().notice).toBeNull();
});

test("dwa nagrania o tej samej nazwie odrzucone z tego samego powodu: oba pliki da się zapisać", async () => {
  const server = fakeServer();
  const link = server.client(false);
  link.backend.uploadBlob = async () => {
    throw new BackendError("Załącznik jest za duży.", 413);
  };
  const sync = new Sync(link.backend);
  await sync.start();
  // każde nagranie zrobione w aplikacji nazywa się tak samo
  const recordings = ["e".repeat(64), "f".repeat(64)];
  for (const [index, sha] of recordings.entries()) {
    await sync.stashBlob(sha, new Blob([`nagranie ${index}`], { type: "audio/webm" }));
    sync.dispatch("capture.added", { captureId: `glos-${index}`, kind: "audio", text: "", blobs: [{ sha, mime: "audio/webm", size: 10, name: "nagranie.webm" }] });
  }
  link.hello();
  await drained(sync, link);

  const offer = "Zapisek nie został zachowany, bo serwer nie przyjął załącznika (nagranie.webm): Załącznik jest za duży.";
  const press = () => {
    const action = sync.getState().notice?.action;
    sync.clearNotice();
    action?.run();
  };
  // drugie nagranie: zapis, zamknięcie potwierdzenia bez potwierdzania, jeszcze jeden zapis i dopiero potwierdzenie
  expect(sync.getState().notice?.text).toBe(offer);
  press();
  expect(sync.getState().notice?.text).toMatch(/^Przeglądarka dostała do zapisania: nagranie\.webm\./);
  sync.clearNotice();
  expect(sync.getState().notice?.text).toBe(offer);
  press();
  press();
  await until(() => !disk.data.has(`skryba.blob.${recordings[1]}`), "drugie nagranie usunięte z urządzenia");
  expect([...disk.data.keys()].filter((key) => key.startsWith("skryba.blob."))).toEqual([`skryba.blob.${recordings[0]}`]);
  // pierwsze nagranie ma dalej własny komunikat, choć jego treść jest taka sama
  expect(sync.getState().notice?.text).toBe(offer);
  press();
  press();
  await until(() => !disk.data.has(`skryba.blob.${recordings[0]}`), "pierwsze nagranie usunięte z urządzenia");
  const saved = await Promise.all(vi.mocked(saveFile).mock.calls.map(([, blob]) => (blob as Blob).text()));
  expect(saved).toEqual(["nagranie 1", "nagranie 1", "nagranie 0"]);
  expect([...disk.data.keys()].filter((key) => key.startsWith("skryba.blob."))).toEqual([]);
  expect(sync.getState().notice).toBeNull();
});

test("ten sam komunikat zgłoszony kolejny raz nie staje w kolejce dwa razy", async () => {
  const server = fakeServer();
  const link = server.client();
  const sync = new Sync(link.backend);
  await sync.start();
  // nowa wersja zgłasza się po każdym sprawdzeniu aktualizacji, za każdym razem nowym komunikatem o tej samej treści
  for (let round = 0; round < 3; round += 1) sync.notify({ text: "Jest nowa wersja Skryby.", sticky: true, action: { label: "Przeładuj", run: () => {} } });
  sync.notify("Zapisano.");
  expect(sync.getState().notice?.text).toBe("Zapisano.");
  sync.clearNotice();
  expect(sync.getState().notice?.text).toBe("Jest nowa wersja Skryby.");
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
});

test("paczka do wysyłki liczy cały tekst zdarzenia, także treść, którą autor miał przed sobą przy poprawce zapisku", async () => {
  const server = fakeServer();
  const link = server.client();
  const sync = new Sync(link.backend);
  await sync.start();
  const long = (letter: string) => letter.repeat(1_400_000);
  sync.dispatch("capture.added", note("c1", long("a")));
  sync.dispatch("capture.added", note("c2", long("b")));
  await exchanged(sync, link);
  link.offline();

  // dwie poprawki niosą po 2,8 mln znaków: razem nie mieszczą się w jednym żądaniu, które serwer przyjmie
  sync.dispatch("capture.text-set", { captureId: "c1", text: long("c"), seen: long("a") });
  sync.dispatch("capture.text-set", { captureId: "c2", text: long("d"), seen: long("b") });
  const before = server.posts.length;
  await exchanged(sync, link);
  expect(server.posts.slice(before).map((batch) => batch.map((event) => (event.payload as { captureId: string }).captureId))).toEqual([["c1"], ["c2"]]);
  expect(server.refusals).toEqual([]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("zmiana streszczenia albo opisu zbioru, której serwer nie przyjął, też wraca jako zapisek", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", created("w1", "Brzeg", "Akapit."));
  await drained(sync, link);

  server.state.refuse = (event) => (event.type === "work.updated" || event.type === "shelf.set" ? "Serwer nie zna jeszcze tego pola." : null);
  sync.dispatch("work.updated", { workId: "w1", synopsis: "Bohater wraca nad morze i nie poznaje brzegu." });
  sync.dispatch("shelf.set", { shelf: "Opowiadania", description: "Krótkie formy z lat nad zatoką." });
  // zmiana bez treści autora (sam tytuł) nie zostawia po sobie zapisku
  sync.dispatch("work.updated", { workId: "w1", title: "Brzeg o świcie" });
  // Wymiana ma kilka kroków (odmowa, zapiski z odrzuconej treści, ich wysyłka), więc czeka na jej koniec, nie na zegar.
  await until(() => {
    link.deliver();
    return sync.getState().pendingCount === 0;
  }, "koniec wymiany z serwerem");

  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual([
    "Streszczenie tekstu „Brzeg”:\n\nBohater wraca nad morze i nie poznaje brzegu.",
    "Opis zbioru „Opowiadania”:\n\nKrótkie formy z lat nad zatoką.",
  ]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("szablony wpisu i pytania dziennika, których serwer nie przyjął, wracają jako zapiski; te, które serwer już ma, nie", async () => {
  const { server, link, sync } = await online();
  const morning = { id: "t1", name: "Rano", text: "## Co mi się śniło\n\n" };
  const asked = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
  sync.dispatch("shelf.set", { shelf: "Sennik", kind: "journal", templates: [morning], questions: [asked] });
  await drained(sync, link);

  server.state.refuse = (event) => (event.type === "shelf.set" ? "Serwer nie przyjmuje tej listy." : null);
  sync.dispatch("shelf.set", { shelf: "Sennik", templates: [morning, { id: "t2", name: "Noc", text: "Godzina i pierwsza myśl:\n\n" }] });
  sync.dispatch("shelf.set", { shelf: "Sennik", questions: [asked, { id: "q2", text: "  Czego nauczył\nmnie ten dzień? " }, { id: "q3", text: "Co odkładam na później?" }] });
  await until(() => {
    link.deliver();
    return sync.getState().pendingCount === 0;
  }, "koniec wymiany z serwerem");

  // Wraca tylko to, czego serwer nie ma: nowy szablon z nazwą i dziennikiem, a pytania razem, jako jedna lista.
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual([
    "Szablon wpisu „Noc” (dziennik „Sennik”):\n\nGodzina i pierwsza myśl:",
    "Pytania dziennika „Sennik”:\n\n- Czego nauczył mnie ten dzień?\n- Co odkładam na później?",
  ]);
  // Dziennik zostaje przy tym, co serwer przyjął.
  expect(sync.getState().library.shelves.Sennik?.templates).toEqual([morning]);
  expect(sync.getState().library.shelves.Sennik?.questions).toEqual([asked]);
});

test("serwer odpowiada błędem na każdą wysyłkę: po trzeciej autor dowiaduje się o tym raz, a zmiana czeka i dochodzi, gdy serwer wraca", async () => {
  vi.useFakeTimers();
  try {
    const server = fakeServer();
    const link = server.client();
    let attempts = 0;
    let broken = true;
    link.backend.postEvents = async (events) => {
      attempts += 1;
      if (broken) throw new BackendError("Serwer odpowiedział błędem 413.", 413);
      return server.accept(events);
    };
    const sync = new Sync(link.backend);
    await sync.start();
    link.hello();
    sync.dispatch("capture.added", note("c1", "Myśl."));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts).toBe(2);
    expect(sync.getState().notice).toBeNull();

    await vi.advanceTimersByTimeAsync(4000);
    expect(attempts).toBe(3);
    expect(sync.getState().notice).toMatchObject({ sticky: true });
    expect(sync.getState().notice?.text).toMatch(/^Serwer odpowiada błędem na wysyłkę zmian z tego urządzenia: Serwer odpowiedział błędem 413\. Zmiany czekają tutaj/);

    // zamknięty komunikat nie wraca przy każdej kolejnej próbie
    sync.clearNotice();
    await vi.advanceTimersByTimeAsync(8000 + 16_000);
    expect(attempts).toBe(5);
    expect(sync.getState().notice).toBeNull();
    expect(sync.getState().pendingCount).toBe(1);

    // serwer wraca: zmiana, która cały czas czekała w kolejce, dochodzi
    broken = false;
    await vi.advanceTimersByTimeAsync(32_000);
    link.deliver();
    expect(server.types()).toEqual(["capture.added"]);
    expect(sync.getState().pendingCount).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("serwer odpowiada, ale nie otwiera kanału zmian: autor dowiaduje się raz, a komunikat znika, gdy kanał wraca", async () => {
  const { server, link, sync } = await online();
  // zwykłe zerwanie (brak sieci, restart serwera) niczego nie ogłasza
  link.offline();
  expect(sync.getState()).toMatchObject({ link: "offline", blocked: false, notice: null });
  sync.dispatch("capture.added", note("c1", "Myśl zapisana bez kanału."));
  // przerwa, w której zmiana wyszłaby, gdyby aplikacja wysyłała mimo zamkniętego kanału
  await settle();
  expect(server.types()).toEqual([]);

  link.offline(true);
  expect(sync.getState().blocked).toBe(true);
  expect(sync.getState().notice).toMatchObject({ sticky: true });
  expect(sync.getState().notice?.text).toMatch(/^Serwer odpowiada, ale nie otwiera połączenia, którym idą zmiany\. To nie brak sieci: zmiany z tego urządzenia czekają tutaj/);
  // kolejne nieudane próby nie mnożą komunikatu, także gdy autor go zamknął
  link.offline(true);
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
  link.offline(true);
  expect(sync.getState().notice).toBeNull();
  expect(sync.getState().pendingCount).toBe(1);

  // kanał wraca: zmiana wychodzi
  link.hello();
  await drained(sync, link);
  expect(server.types()).toEqual(["capture.added"]);
  expect(sync.getState()).toMatchObject({ link: "online", blocked: false, notice: null, pendingCount: 0 });

  // następnym razem komunikat pojawia się znowu i sam znika po powrocie kanału
  link.offline(true);
  expect(sync.getState().notice?.text).toMatch(/nie otwiera połączenia/);
  // prawdziwy brak sieci po drodze przestaje być „serwer nie otwiera”, choć komunikat czeka na powrót kanału
  link.offline();
  expect(sync.getState()).toMatchObject({ link: "offline", blocked: false });
  expect(sync.getState().notice?.text).toMatch(/nie otwiera połączenia/);
  link.offline(true);
  expect(sync.getState().blocked).toBe(true);
  link.hello();
  expect(sync.getState()).toMatchObject({ blocked: false, notice: null });
});

test("komunikat o błędach serwera znika sam, gdy wysyłka znowu przechodzi", async () => {
  vi.useFakeTimers();
  try {
    const server = fakeServer();
    const link = server.client();
    let broken = true;
    link.backend.postEvents = async (events) => {
      if (broken) throw new BackendError("To żądanie przyszło z innej strony niż aplikacja.", 403);
      return server.accept(events);
    };
    const sync = new Sync(link.backend);
    await sync.start();
    link.hello();
    sync.dispatch("capture.added", note("c1", "Myśl."));
    await vi.advanceTimersByTimeAsync(2000 + 4000);
    expect(sync.getState().notice?.text).toMatch(/To żądanie przyszło z innej strony niż aplikacja\./);

    broken = false;
    await vi.advanceTimersByTimeAsync(8000);
    expect(server.types()).toEqual(["capture.added"]);
    expect(sync.getState().notice).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("wygasła sesja: stan połączenia mówi o logowaniu, a zmiany czekają i wychodzą po powrocie", async () => {
  const { server, link, sync } = await online();
  link.backend.postEvents = async () => {
    throw new BackendError("Sesja wygasła.", 401);
  };
  sync.dispatch("capture.added", note("c1", "Pierwsza myśl."));
  await until(() => sync.getState().link === "auth", "stan połączenia, który mówi o logowaniu");
  expect(sync.getState().link).toBe("auth");
  expect(sync.getState().pendingCount).toBe(1);

  link.backend.postEvents = async (events) => server.accept(events);
  sync.dispatch("capture.added", note("c2", "Druga myśl."));
  await drained(sync, link);
  expect(sync.getState().link).toBe("online");
  expect(server.types()).toEqual(["capture.added", "capture.added"]);
  expect(sync.getState().pendingCount).toBe(0);
});

test("nieudana wysyłka ponawia się coraz rzadziej, do minuty, a powrót połączenia zaczyna od nowa", async () => {
  vi.useFakeTimers();
  try {
    const server = fakeServer();
    const link = server.client();
    let attempts = 0;
    link.backend.postEvents = async () => {
      attempts += 1;
      throw new TypeError("Failed to fetch");
    };
    const sync = new Sync(link.backend);
    await sync.start();
    link.hello();
    sync.dispatch("capture.added", note("c1", "Myśl."));
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);

    const after = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms - 1);
      const before = attempts;
      await vi.advanceTimersByTimeAsync(1);
      return [before, attempts];
    };
    expect(await after(2000)).toEqual([1, 2]);
    expect(await after(4000)).toEqual([2, 3]);
    expect(await after(8000)).toEqual([3, 4]);
    expect(await after(16_000)).toEqual([4, 5]);
    expect(await after(32_000)).toEqual([5, 6]);
    expect(await after(60_000)).toEqual([6, 7]);
    expect(await after(60_000)).toEqual([7, 8]);

    link.hello();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(9);
    expect(await after(2000)).toEqual([9, 10]);
    expect(sync.getState().pendingCount).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

test("dwie karty: kolejka zamkniętej karty przechodzi do otwartej, a kolejki żyjącej nikt nie rusza", async () => {
  const locks = fakeLocks();
  const server = fakeServer();
  const first = new Sync(server.client(false).backend);
  await first.start();
  first.dispatch("capture.added", note("c1", "Zdanie z pierwszej karty."));
  await first.saved();
  const firstQueue = `skryba.pending.${tabOf(first)}`;
  expect(disk.data.get(firstQueue)).toHaveLength(1);
  expect(disk.data.has("skryba.pending")).toBe(false);

  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  expect(locks.held().sort()).toEqual([`skryba.tab.${tabOf(first)}`, `skryba.tab.${tabOf(second)}`].sort());
  await adopt(second);
  expect(second.getState().pendingCount).toBe(0);
  expect(disk.data.get(firstQueue)).toHaveLength(1);

  // pierwsza karta zamknięta: przeglądarka zwalnia jej blokadę
  locks.close(`skryba.tab.${tabOf(first)}`);
  await until(() => !locks.held().includes(`skryba.tab.${tabOf(first)}`), "zwolniona blokada zamkniętej karty");
  await adopt(second);
  expect(second.getState().pendingCount).toBe(1);
  expect(Object.values(second.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie z pierwszej karty."]);
  // najpierw zapis u siebie, dopiero potem znika kolejka zamkniętej karty
  await second.saved();
  await until(() => !disk.data.has(firstQueue), "kolejka zamkniętej karty posprzątana");
  expect(disk.data.has(firstQueue)).toBe(false);
  expect(disk.data.get(`skryba.pending.${tabOf(second)}`)).toHaveLength(1);

  link.hello();
  await drained(second, link);
  await second.saved();
  expect(server.types()).toEqual(["capture.added"]);
  expect(second.getState().pendingCount).toBe(0);
  // pusta kolejka karty nie zostawia po sobie klucza
  expect([...disk.data.keys()].filter((key) => key.startsWith("skryba.pending"))).toEqual([]);
});

test("kolejka zapisana przez starszą wersję aplikacji przechodzi do karty i nie skleja się z nowymi autozapisami", async () => {
  fakeLocks();
  const server = fakeServer();
  const link = server.client(false);
  server.accept([{ id: "e0", at: "2026-03-01T08:00:00.000Z", device: "Telefon", type: "work.created", payload: created("w1", "Brzeg", "") } as AnyDraftEvent]);
  // starsza aplikacja wysłała tę wersję, ale nie doczekała się potwierdzenia
  const old = { id: "e1", at: "2026-03-01T08:01:00.000Z", device: "Telefon", type: "work.revised", payload: revised("w1", "r1", "w1-r0", "Zdanie sprzed aktualizacji.") } as AnyDraftEvent;
  server.accept([old]);
  disk.data.set("skryba.pending", [old]);

  const sync = new Sync(link.backend);
  await sync.start();
  expect(sync.getState().pendingCount).toBe(1);
  expect(disk.data.has("skryba.pending")).toBe(false);
  expect(disk.data.get(`skryba.pending.${tabOf(sync)}`)).toHaveLength(1);

  sync.dispatch("work.revised", revised("w1", "r2", headOf(sync, "w1"), "Zdanie sprzed aktualizacji. I nowe."));
  expect(sync.getState().pendingCount).toBe(2);
  link.hello();
  await drained(sync, link);
  expect(server.types()).toEqual(["work.created", "work.revised", "work.revised"]);
  expect(sync.getState().library.works.w1?.conflict).toBeUndefined();
  expect(sync.getState().pendingCount).toBe(0);
});

test("strona zamknięta w pół zdania: zmiana, której dysk nie zdążył zapisać, wraca po ponownym otwarciu", async () => {
  const server = fakeServer();
  const first = new Sync(server.client(false).backend);
  await first.start();
  // zapis w IndexedDB nie kończy się przed zamknięciem strony
  disk.stuck.add("skryba.pending");
  first.dispatch("capture.added", note("c1", "Zdanie w pół słowa."));
  first.persistNow();
  // zapis ruszył i utknął na dobre: po zamkniętej stronie zostaje tylko końcówka w localStorage
  await settle(0);
  disk.stuck.clear();
  const rescue = `skryba.rescue.${tabOf(first)}`;
  expect(JSON.parse(localStorage.getItem(rescue) ?? "{}")).toMatchObject({ tail: [{ type: "capture.added" }] });
  expect(disk.data.has("skryba.pending")).toBe(false);

  const link = server.client(false);
  const second = new Sync(link.backend);
  await second.start();
  expect(second.getState().pendingCount).toBe(1);
  expect(Object.values(second.getState().library.captures).map((capture) => capture.text)).toEqual(["Zdanie w pół słowa."]);
  // najpierw zapis u siebie, dopiero potem znika kopia ratunkowa
  await second.saved();
  await until(() => localStorage.getItem(rescue) === null, "kopia ratunkowa posprzątana");
  expect(disk.data.get("skryba.pending")).toHaveLength(1);
  expect(localStorage.getItem(rescue)).toBeNull();

  link.hello();
  await drained(second, link);
  expect(server.types()).toEqual(["capture.added"]);
  expect(second.getState().pendingCount).toBe(0);
});

test("dysk urządzenia odmawia zapisu: autor dowiaduje się o tym raz, a zmiany i tak idą na serwer", async () => {
  const { server, link, sync } = await online(false);
  expect(await sync.saved()).toBe(true);
  disk.broken = "QuotaExceededError";
  link.offline();
  sync.dispatch("capture.added", note("c1", "Pierwsza myśl."));
  sync.dispatch("capture.added", note("c2", "Druga myśl."));
  // zmiany czekają na wysłanie, a dysk ich nie przyjął: żyją tylko w tej karcie
  expect(await sync.saved()).toBe(false);
  link.hello();
  await drained(sync, link);
  // po wysłaniu nie ma już czego trzymać na dysku
  disk.broken = "";
  expect(await sync.saved()).toBe(true);
  disk.broken = "QuotaExceededError";

  expect(server.types()).toEqual(["capture.added", "capture.added"]);
  expect(sync.getState().notice).toMatchObject({ sticky: true });
  expect(sync.getState().notice?.text).toMatch(/Przeglądarka nie zapisała kopii na tym urządzeniu \(QuotaExceededError\)/);
  sync.clearNotice();
  expect(sync.getState().notice).toBeNull();
  sync.dispatch("capture.added", note("c3", "Trzecia myśl."));
  // przerwa na zapis, który znowu zawodzi: zamknięty komunikat nie wraca przy każdym z nich
  await settle();
  expect(sync.getState().notice).toBeNull();
});

test("kopia zapisana przez starszą wersję aplikacji działa od razu, a po połączeniu ustępuje świeżej migawce", async () => {
  const server = fakeServer();
  const added = serverEvent("capture.added", note("c1", "Zapisek odłożony i przywrócony."));
  server.store(added);
  server.store(serverEvent("capture.discarded", { captureId: "c1" }));
  // starsza aplikacja nie znała przywracania zapisków: pominęła to zdarzenie, ale numer policzyła
  const old = apply(apply(emptyLibrary(), added), serverEvent("capture.discarded", { captureId: "c1" }));
  server.store(serverEvent("capture.restored", { captureId: "c1" }));
  disk.data.set("skryba.snapshot", { library: old, seq: 3 });

  const link = server.client(false);
  const sync = new Sync(link.backend);
  await sync.start();
  expect(sync.getState().ready).toBe(true);
  expect(sync.getState().library.captures.c1?.status).toBe("discarded");
  expect(server.state.snapshots).toBe(0);

  link.hello();
  await until(() => sync.getState().library.captures.c1?.status === "ready", "świeża migawka z serwera");
  expect(server.state.snapshots).toBe(1);
  expect(sync.getState().library.captures.c1?.status).toBe("ready");
  await sync.saved();
  expect(disk.data.get("skryba.snapshot")).toMatchObject({ seq: 3, schema: 15 });

  // kopia w bieżącym układzie nie prosi o migawkę przy każdym otwarciu
  const again = server.client(false);
  const next = new Sync(again.backend);
  await next.start();
  again.hello();
  // przerwa, w której aplikacja poprosiłaby o migawkę, gdyby kopia jej potrzebowała
  await settle();
  expect(server.state.snapshots).toBe(1);
  expect(next.getState().library.captures.c1?.status).toBe("ready");
});

test("biblioteka z kolejką liczy się raz: komunikat jej nie rusza, a po każdej zmianie jest tym, co dałoby złożenie kolejki od początku", async () => {
  const { server, link, sync } = await online();
  // Sieć znika: wszystko, co autor teraz zrobi, zostaje w kolejce.
  const post = link.backend.postEvents;
  link.backend.postEvents = async () => {
    throw new TypeError("Failed to fetch");
  };
  link.offline();
  /** To samo, co aplikacja pokazuje autorowi, policzone najprostszą drogą: stan serwera i po kolei cała kolejka. */
  const fromScratch = () => JSON.stringify(pendingOf(sync).reduce((library, event) => apply(library, event), server.library()));
  const shown = () => JSON.stringify(sync.getState().library);

  expect(sync.dispatch("work.created", created("w1", "Brzeg", "Pierwsze zdanie."))).toBeNull();
  expect(sync.dispatch("work.created", created("w2", "Molo", ""))).toBeNull();
  expect(sync.dispatch("capture.added", note("c1", "Zapisek z drogi."))).toBeNull();
  expect(sync.getState().pendingCount).toBe(3);
  expect(shown()).toBe(fromScratch());

  // Komunikat i zmiana stanu połączenia nie zmieniają biblioteki: to dalej ten sam obiekt, więc widoki nie liczą od nowa.
  const before = sync.getState().library;
  sync.notify("Zapisano kopię.");
  link.offline();
  sync.clearNotice();
  expect(sync.getState().library).toBe(before);

  // Zmiana dopisana na koniec kolejki, autozapis zastępujący poprzedni i zmiana po nim.
  expect(sync.dispatch("work.revised", revised("w1", "r1", "w1-r0", "Pierwsze zdanie. Drugie."))).toBeNull();
  expect(shown()).toBe(fromScratch());
  expect(sync.getState().library).not.toBe(before);
  // Tekst, którego ta zmiana nie dotyczy, zostaje tym samym obiektem.
  expect(sync.getState().library.works.w2).toBe(before.works.w2);
  expect(sync.dispatch("work.revised", revised("w1", "r2", "r1", "Pierwsze zdanie. Drugie. Trzecie."))).toBeNull();
  expect(sync.getState().pendingCount).toBe(4);
  expect(shown()).toBe(fromScratch());
  expect(sync.dispatch("work.updated", { workId: "w2", title: "Molo zimą" })).toBeNull();
  expect(shown()).toBe(fromScratch());
  expect(sync.getState().library.works.w1?.text).toBe("Pierwsze zdanie. Drugie. Trzecie.");

  // Zmiana z innego urządzenia przychodzi pod kolejkę: stan serwera jest inny, kolejka ta sama.
  server.store(foreignEvent("obce-1", "work.created", created("w9", "Z telefonu", "Napisane gdzie indziej.")));
  link.deliver();
  expect(shown()).toBe(fromScratch());
  expect(sync.getState().library.works.w9?.title).toBe("Z telefonu");
  expect(sync.getState().library.works.w2?.title).toBe("Molo zimą");

  // Sieć wraca: kolejka wychodzi, a biblioteka jest stanem serwera, tym samym obiektem przy następnym komunikacie.
  link.backend.postEvents = post;
  await exchanged(sync, link);
  expect(sync.getState().pendingCount).toBe(0);
  expect(shown()).toBe(JSON.stringify(server.library()));
  const settled = sync.getState().library;
  sync.notify("Wysłano.");
  expect(sync.getState().library).toBe(settled);
});

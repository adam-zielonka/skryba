import type { RevisionMeta, StoredEvent } from "@skryba/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeptDisk } from "../src/lib/kept-disk.ts";
import { KEPT_LIMITS, type KeptLimits, KeptHistory, ranked, wanted } from "../src/lib/kept.ts";

/**
 * Zachowana historia wersji na dysku na niby: to, co autor zobaczy w panelu historii bez sieci,
 * i to, czego nie zobaczy, gdy urządzenie nie ma miejsca albo dysk odmawia.
 */

/** Dysk, który można zepsuć: odmawia zapisu, nie daje spisu kluczy albo zwleka z odpowiedzią. */
function fakeDisk() {
  const data = new Map<string, unknown>();
  const state = { full: false, dead: false, stuck: false, writes: 0, held: [] as (() => void)[], slow: false };
  const wait = () => (state.slow ? new Promise<void>((resolve) => state.held.push(resolve)) : Promise.resolve());
  const disk: KeptDisk = {
    async get(key) {
      if (state.dead) throw new Error("dysk nie odpowiada");
      return data.get(key);
    },
    async set(key, value) {
      await wait();
      if (state.dead) throw new Error("dysk nie odpowiada");
      if (state.full) throw new DOMException("Brak miejsca na urządzeniu.", "QuotaExceededError");
      state.writes += 1;
      data.set(key, structuredClone(value));
    },
    async del(keys) {
      if (state.dead || state.stuck) throw new Error("dysk nie odpowiada");
      for (const key of keys) data.delete(key);
    },
    async keys() {
      if (state.dead) throw new Error("dysk nie odpowiada");
      return [...data.keys()];
    },
    async clear() {
      if (state.dead || state.stuck) throw new Error("dysk nie odpowiada");
      data.clear();
    },
  };
  return {
    disk,
    data,
    state,
    /** Puszcza zapisy, które czekały. */
    release() {
      state.slow = false;
      for (const resolve of state.held.splice(0)) resolve();
    },
    /** Treści wersji leżące na dysku, jako identyfikatory wersji. */
    texts: () => [...data.keys()].map((key) => JSON.parse(key) as unknown[]).filter((parts) => parts[0] === "t").map((parts) => String(parts[2])),
  };
}

const START = Date.parse("2026-03-02T08:00:00.000Z");

/** Wersja nr `n` tekstu: każda minutę po poprzedniej, więc kolejne tworzą jedną sesję pisania. */
function revision(n: number, patch: Partial<RevisionMeta> = {}): RevisionMeta {
  return { id: `r${n}`, seq: n, at: new Date(START + n * 60_000).toISOString(), device: "laptop", origin: "editor", words: 3, chars: textOf(`r${n}`).length, ...patch };
}

const textOf = (revisionId: string) => `Treść wersji ${revisionId}.`;

/** Serwer na niby: listy wersji od najnowszej i treść każdej wersji. */
function fakeBackend(lists: Record<string, RevisionMeta[]>) {
  const state = { offline: false, lists, asked: [] as string[], listed: [] as string[], wait: null as Promise<void> | null };
  return {
    state,
    backend: {
      async revisions(workId: string): Promise<RevisionMeta[]> {
        state.listed.push(workId);
        if (state.wait) await state.wait;
        if (state.offline) throw new Error("Brak połączenia z serwerem.");
        const list = state.lists[workId];
        if (!list) throw new Error("Nie ma takiego tekstu.");
        return [...list].sort((a, b) => b.seq - a.seq);
      },
      async revisionText(_workId: string, revisionId: string): Promise<string> {
        state.asked.push(revisionId);
        if (state.offline) throw new Error("Brak połączenia z serwerem.");
        return textOf(revisionId);
      },
    },
  };
}

const many = (count: number, patch: (n: number) => Partial<RevisionMeta> = () => ({})) => Array.from({ length: count }, (_, i) => revision(i + 1, patch(i + 1)));

function revised(workId: string, n: number, text = textOf(`r${n}`)): StoredEvent {
  return {
    id: `e${n}`,
    seq: n,
    at: new Date(START + n * 60_000).toISOString(),
    device: "telefon",
    type: "work.revised",
    payload: { workId, revisionId: `r${n}`, baseRevisionId: `r${n - 1}`, text, origin: "editor" },
  };
}

function labeled(workId: string, n: number, seq: number, label: string | null): StoredEvent {
  return { id: `l${seq}`, seq, at: new Date(START + seq * 60_000).toISOString(), device: "telefon", type: "revision.labeled", payload: { workId, revisionId: `r${n}`, label } };
}

const small = (patch: Partial<KeptLimits> = {}): KeptLimits => ({ ...KEPT_LIMITS, ...patch });
const ids = (list: RevisionMeta[] | null) => list?.map((item) => item.id) ?? null;
/** Czas na zapis paczki z kanału na żywo i na wszystko, co po nim. */
const settle = () => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
  vi.useFakeTimers({ now: START + 24 * 3600_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("historia wersji na urządzeniu", () => {
  it("tekst, o którego historię urządzenie nigdy nie pytało, ma pustą listę, a nie wieczne wczytywanie", async () => {
    const { backend } = fakeBackend({});
    const kept = new KeptHistory(backend, fakeDisk().disk);
    expect(kept.view("w1").revisions).toBeNull();
    await kept.open("w1");
    expect(kept.view("w1").revisions).toEqual([]);
    expect(await kept.text("w1", "r1", false)).toBeNull();
  });

  it("lista pobrana przy połączeniu jest na urządzeniu po ponownym uruchomieniu, bez pytania serwera", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3) });
    await new KeptHistory(server.backend, disk.disk).refresh("w1");

    server.state.offline = true;
    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect(ids(later.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    expect(server.state.listed).toEqual(["w1"]);
  });

  it("po otwarciu tekstu przy połączeniu treść wersji czeka na urządzeniu", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(5) });
    await new KeptHistory(server.backend, disk.disk).visit("w1", 5);
    expect(server.state.asked).toEqual(["r5", "r4", "r3", "r2", "r1"]);

    server.state.offline = true;
    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect([...later.view("w1").held].sort()).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(await later.text("w1", "r2", false)).toBe(textOf("r2"));
  });

  it("drugie otwarcie tekstu nie pyta o to, co już jest na urządzeniu", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(4) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 4);
    await kept.visit("w1", 4);
    expect(server.state.listed).toEqual(["w1"]);
    expect(server.state.asked).toHaveLength(4);

    // Przybyła wersja na innym urządzeniu, a to urządzenie jej nie dostało: lista jest krótsza, niż mówi biblioteka.
    server.state.lists.w1 = many(5);
    await kept.visit("w1", 5);
    expect(server.state.listed).toEqual(["w1", "w1"]);
    expect(server.state.asked.at(-1)).toBe("r5");
    expect(server.state.asked).toHaveLength(5);
  });

  it("wyjście z tekstu przerywa dociąganie treści", async () => {
    const server = fakeBackend({ w1: many(6) });
    const kept = new KeptHistory(server.backend, fakeDisk().disk);
    let left = false;
    const original = server.backend.revisionText;
    server.backend.revisionText = async (workId, revisionId) => {
      if (server.state.asked.length === 1) left = true;
      return original(workId, revisionId);
    };
    await kept.visit("w1", 6, () => left);
    expect(server.state.asked).toEqual(["r6", "r5"]);
  });

  it("z tekstu o setkach wersji zostają najnowsze, nazwane i ostatnia z każdej sesji, a nie wszystkie", async () => {
    // 600 wersji w sesjach po 30 zapisów, między sesjami godzina przerwy; trzy wersje mają nazwy.
    const list = Array.from({ length: 600 }, (_, i) => {
      const n = i + 1;
      const session = Math.floor(i / 30);
      return revision(n, { at: new Date(START + session * 3 * 3600_000 + (i % 30) * 60_000).toISOString(), ...(n === 7 || n === 100 || n === 333 ? { label: `wersja ${n}` } : {}) });
    });
    const disk = fakeDisk();
    const server = fakeBackend({ w1: list });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 600);

    const held = new Set(disk.texts());
    expect(held.size).toBe(KEPT_LIMITS.versions);
    expect(server.state.asked).toHaveLength(KEPT_LIMITS.versions);
    // Najnowsze.
    for (let n = 600; n > 600 - KEPT_LIMITS.recent; n -= 1) expect(held.has(`r${n}`)).toBe(true);
    // Nazwane, choć stare.
    for (const n of [7, 100, 333]) expect(held.has(`r${n}`)).toBe(true);
    // Ostatni zapis starszych sesji, a nie ich środek.
    expect(held.has("r570")).toBe(true);
    expect(held.has("r540")).toBe(true);
    expect(held.has("r555")).toBe(false);
    // Lista jest cała: bez sieci widać wszystkie wersje, także te bez treści.
    expect(kept.view("w1").revisions).toHaveLength(600);
    const usage = await kept.usage();
    expect(usage).toMatchObject({ works: 1, versions: KEPT_LIMITS.versions, refused: null, volatile: false });
  });

  it("wersja, która przyszła kanałem na żywo, zostaje z treścią bez pytania serwera", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 2);
    const asked = server.state.asked.length;

    kept.saw(revised("w1", 3));
    // Lista pokazuje wersję od razu, zanim cokolwiek trafi na dysk.
    expect(ids(kept.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    expect(await kept.text("w1", "r3", false)).toBe(textOf("r3"));
    await settle();
    expect(kept.view("w1").held.has("r3")).toBe(true);

    server.state.offline = true;
    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect(ids(later.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    expect(later.view("w1").revisions?.[0]).toMatchObject({ device: "telefon", origin: "editor", words: 3, chars: textOf("r3").length });
    expect(await later.text("w1", "r3", false)).toBe(textOf("r3"));
    expect(server.state.asked).toHaveLength(asked);
  });

  it("tekst, którego autor nie otwierał na tym urządzeniu, nie zbiera historii", async () => {
    const disk = fakeDisk();
    const kept = new KeptHistory(fakeBackend({}).backend, disk.disk);
    await kept.open("w1");
    kept.saw(revised("inny", 3));
    await settle();
    expect(disk.texts()).toEqual([]);
    expect((await kept.usage()).works).toBe(0);
  });

  it("zdarzenie, które przyszło przed wczytaniem spisu, nie przepada dla tekstu z historią na dysku", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    await new KeptHistory(server.backend, disk.disk).visit("w1", 2);

    // Nowe uruchomienie: kanał na żywo dostarcza zmianę z drugiego urządzenia, zanim autor cokolwiek otworzy.
    const later = new KeptHistory(server.backend, disk.disk);
    later.saw(revised("w1", 3));
    later.saw(revised("nieznany", 9));
    await settle();
    expect(disk.texts().sort()).toEqual(["r1", "r2", "r3"]);
    await later.open("w1");
    expect(ids(later.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
  });

  it("nazwa nadana wersji trafia na listę, a zdjęta z niej znika", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 2);
    kept.saw(labeled("w1", 1, 3, "pierwsza pełna"));
    expect(kept.view("w1").revisions?.find((item) => item.id === "r1")?.label).toBe("pierwsza pełna");
    await settle();

    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect(later.view("w1").revisions?.find((item) => item.id === "r1")?.label).toBe("pierwsza pełna");
    later.saw(labeled("w1", 1, 4, null));
    expect(later.view("w1").revisions?.find((item) => item.id === "r1")).not.toHaveProperty("label");
  });

  it("wersja, która przyszła, gdy lista była w drodze z serwera, zostaje na liście", async () => {
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, fakeDisk().disk);
    await kept.open("w1");
    let answer: () => void = () => {};
    server.state.wait = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const refreshing = kept.refresh("w1");
    await vi.advanceTimersByTimeAsync(0);
    // Serwer złożył odpowiedź z dwóch wersji; trzecia i nazwa pierwszej dotarły kanałem, zanim odpowiedź wróciła.
    kept.saw(revised("w1", 3));
    kept.saw(labeled("w1", 1, 4, "szkic"));
    answer();
    await refreshing;
    expect(ids(kept.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    expect(kept.view("w1").revisions?.[2]?.label).toBe("szkic");
  });

  it("wersja, która przyszła w trakcie zapisu poprzedniej paczki, też trafia na dysk", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(1) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 1);

    kept.saw(revised("w1", 2));
    disk.state.slow = true;
    await vi.advanceTimersByTimeAsync(500);
    // Dysk jeszcze pisze wersję drugą, a kanał przynosi trzecią.
    kept.saw(revised("w1", 3));
    disk.release();
    await settle();
    await settle();
    expect(disk.texts().sort()).toEqual(["r1", "r2", "r3"]);
    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect(ids(later.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
  });

  it("pełny dysk: nic nie zostaje, nic się nie psuje, a wersja otwarta przy połączeniu i tak się pokazuje", async () => {
    const disk = fakeDisk();
    disk.state.full = true;
    const server = fakeBackend({ w1: many(4) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 4);
    // Po pierwszej odmowie aplikacja nie pyta o następne treści: skończyłyby tak samo.
    expect(server.state.asked).toEqual(["r4"]);
    // Lista jest w pamięci karty, więc panel ją pokazuje.
    expect(ids(kept.view("w1").revisions)).toEqual(["r4", "r3", "r2", "r1"]);
    expect(kept.view("w1").held.size).toBe(0);
    expect(await kept.text("w1", "r2", true)).toBe(textOf("r2"));
    expect(await kept.text("w1", "r2", false)).toBeNull();
    kept.saw(revised("w1", 5));
    await settle();
    expect(disk.data.size).toBe(0);
    const usage = await kept.usage();
    expect(usage).toMatchObject({ works: 0, versions: 0, bytes: 0, volatile: false });
    expect(usage.refused).toContain("Brak miejsca");

    // Miejsce się znalazło: następna wersja zostaje, a wzmianka o odmowie znika.
    disk.state.full = false;
    kept.saw(revised("w1", 6));
    await settle();
    expect(disk.texts()).toEqual(["r6"]);
    expect((await kept.usage()).refused).toBeNull();
  });

  it("dysk, który nie odpowiada wcale, zostawia historię w pamięci karty", async () => {
    const disk = fakeDisk();
    disk.state.dead = true;
    const server = fakeBackend({ w1: many(3) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 3);
    server.state.offline = true;
    expect(ids(kept.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    expect(await kept.text("w1", "r1", false)).toBe(textOf("r1"));
    expect(await kept.usage()).toMatchObject({ works: 1, versions: 3, volatile: true });
  });

  it("przeglądarka bez dysku (i wersja pokazowa) trzyma historię do zamknięcia karty", async () => {
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, null);
    await kept.visit("w1", 2);
    expect(await kept.text("w1", "r1", false)).toBe(textOf("r1"));
    expect(await kept.usage()).toMatchObject({ works: 1, versions: 2, volatile: true, refused: null });
  });

  it("dwie karty jednej przeglądarki: treść zachowaną w jednej widzi druga", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3) });
    const first = new KeptHistory(server.backend, disk.disk);
    const second = new KeptHistory(server.backend, disk.disk);
    await second.open("w1");
    expect(second.view("w1").revisions).toEqual([]);

    await first.visit("w1", 3);
    server.state.offline = true;
    // Druga karta czytała spis, zanim pierwsza cokolwiek zachowała; po chwili zagląda do niego jeszcze raz.
    await vi.advanceTimersByTimeAsync(5000);
    expect(await second.text("w1", "r2", false)).toBe(textOf("r2"));
    expect(second.view("w1").held.has("r2")).toBe(true);
    // Listę też: autor zagląda do historii w drugiej karcie i widzi to, co pobrała pierwsza.
    await second.open("w1");
    expect(ids(second.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
  });

  it("dwie karty: lista zapisana przez jedną nie gubi wersji dopisanej przez drugą", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    const first = new KeptHistory(server.backend, disk.disk);
    const second = new KeptHistory(server.backend, disk.disk);
    await first.visit("w1", 2);
    await second.visit("w1", 2);
    // Każda karta dostała kanałem inną wersję (druga była chwilę bez połączenia).
    first.saw(revised("w1", 3));
    await settle();
    second.saw(revised("w1", 4));
    await settle();

    const later = new KeptHistory(server.backend, disk.disk);
    await later.open("w1");
    expect(ids(later.view("w1").revisions)).toEqual(["r4", "r3", "r2", "r1"]);
    expect(disk.texts().sort()).toEqual(["r1", "r2", "r3", "r4"]);
  });

  it("dwie karty: historia wyczyszczona w jednej nie udaje w drugiej, że nadal jest", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3) });
    const first = new KeptHistory(server.backend, disk.disk);
    const second = new KeptHistory(server.backend, disk.disk);
    await first.visit("w1", 3);
    await second.visit("w1", 3);
    expect(second.view("w1").held.has("r1")).toBe(true);

    await first.forget();
    server.state.offline = true;
    expect(await second.text("w1", "r1", false)).toBeNull();
    expect(second.view("w1").held.has("r1")).toBe(false);
  });

  it("wyczyszczenie kasuje wszystko z dysku, a otwarty tekst zostaje z pustą historią", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3), w2: many(2) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 3);
    await kept.visit("w2", 2);
    expect((await kept.usage()).versions).toBe(5);

    await kept.forget();
    expect(disk.data.size).toBe(0);
    expect(kept.view("w1")).toMatchObject({ revisions: [] });
    expect(kept.view("w1").held.size).toBe(0);
    expect(await kept.usage()).toMatchObject({ works: 0, versions: 0, bytes: 0 });
    // Tekst jest nadal otwarty, więc następna wersja z kanału zaczyna historię od nowa.
    kept.saw(revised("w1", 4));
    await settle();
    expect(disk.texts()).toEqual(["r4"]);
  });

  it("odpowiedź serwera, która wróciła po wyczyszczeniu, nie przywraca starej historii", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.open("w1");
    let answer: () => void = () => {};
    server.state.wait = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const visiting = kept.visit("w1", 3);
    await vi.advanceTimersByTimeAsync(0);
    // Serwer wrócił z innym dziennikiem, gdy stara lista była jeszcze w drodze.
    const forgetting = kept.forget();
    answer();
    await Promise.all([visiting, forgetting]);
    await settle();
    expect(disk.data.size).toBe(0);
    expect(kept.view("w1").revisions).toEqual([]);
  });

  it("gdy dysk nie daje się wyczyścić, urządzenie mówi, ile naprawdę zostało", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 2);
    disk.state.stuck = true;
    await kept.forget();
    const usage = await kept.usage();
    expect(usage).toMatchObject({ works: 1, versions: 2 });
    expect(usage.refused).toContain("dysk nie odpowiada");
  });

  it("ponad granicę jednego tekstu ustępują najmniej ważne treści, a dwie najnowsze zostają zawsze", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(3) });
    // Każda treść ma 16 znaków: granica 20 znaków mieści jedną, ale dwie najnowsze i tak zostają.
    const kept = new KeptHistory(server.backend, disk.disk, small({ workChars: 20 }));
    await kept.visit("w1", 3);
    expect(disk.texts().sort()).toEqual(["r2", "r3"]);
    for (const n of [4, 5, 6]) kept.saw(revised("w1", n));
    await settle();
    expect(disk.texts().sort()).toEqual(["r5", "r6"]);
    expect(ids(kept.view("w1").revisions)).toEqual(["r6", "r5", "r4", "r3", "r2", "r1"]);
  });

  it("wersja, którą autor sam otworzył, zostaje dłużej niż te, które aplikacja dociągnęła na zapas", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(10) });
    const kept = new KeptHistory(server.backend, disk.disk, small({ recent: 2, versions: 4 }));
    await kept.visit("w1", 10);
    expect(disk.texts().sort()).toEqual(["r10", "r7", "r8", "r9"]);
    // Autor otwiera starą wersję przy połączeniu.
    expect(await kept.text("w1", "r3", true)).toBe(textOf("r3"));
    await settle();
    for (const n of [11, 12, 13]) kept.saw(revised("w1", n));
    await settle();
    const held = disk.texts();
    expect(held).toContain("r3");
    expect(held).toContain("r13");
    expect(held).toContain("r12");
    expect(held).toHaveLength(4);
    // Po ponownym uruchomieniu urządzenie nadal pamięta, że autor ją otwierał.
    const later = new KeptHistory(server.backend, disk.disk, small({ recent: 2, versions: 4 }));
    await later.open("w1");
    for (const n of [14, 15, 16]) later.saw(revised("w1", n));
    await settle();
    expect(disk.texts()).toContain("r3");
  });

  it("ponad granicę urządzenia ustępują całe teksty, najdawniej otwierane pierwsze", async () => {
    const disk = fakeDisk();
    const lists: Record<string, RevisionMeta[]> = {};
    for (const name of ["a", "b", "c", "d"]) lists[name] = [1, 2, 3].map((n) => revision(n, { id: `${name}${n}`, chars: textOf(`${name}${n}`).length }));
    const server = fakeBackend(lists);
    // Treść ma 16 znaków, tekst trzy wersje: 48 znaków. Trzy teksty to 144, czwarty przekracza 160.
    const kept = new KeptHistory(server.backend, disk.disk, small({ totalChars: 160 }));
    for (const name of ["a", "b", "c"]) {
      await kept.visit(name, 3);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    // Autor wraca do pierwszego tekstu: jest odtąd ostatnio otwierany.
    await kept.open("a");
    await vi.advanceTimersByTimeAsync(60_000);
    await kept.visit("d", 3);

    const works = new Set([...disk.data.keys()].map((key) => (JSON.parse(key) as string[])[1]));
    expect(works.has("b")).toBe(false);
    expect(works.has("a")).toBe(true);
    expect(works.has("d")).toBe(true);
    const usage = await kept.usage();
    expect(usage.versions).toBeLessThanOrEqual(9);
    expect(usage.bytes).toBeGreaterThan(0);
  });

  it("liczy miejsce z samego spisu kluczy: dwa bajty na znak treści", async () => {
    const disk = fakeDisk();
    const server = fakeBackend({ w1: many(2) });
    const kept = new KeptHistory(server.backend, disk.disk);
    await kept.visit("w1", 2);
    const usage = await kept.usage();
    const list = JSON.stringify(kept.view("w1").revisions).length;
    expect(usage.bytes).toBe(2 * (textOf("r1").length + textOf("r2").length + list));
  });

  it("z trybem oszczędzania danych urządzenie bierze listę, ale nie treść na zapas", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    try {
      const disk = fakeDisk();
      const server = fakeBackend({ w1: many(3) });
      const kept = new KeptHistory(server.backend, disk.disk);
      await kept.visit("w1", 3);
      expect(server.state.asked).toEqual([]);
      expect(ids(kept.view("w1").revisions)).toEqual(["r3", "r2", "r1"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("kolejność, w jakiej treść wersji zostaje na urządzeniu", () => {
  it("najpierw najnowsze, potem otwierane przez autora, nazwane i końce sesji", () => {
    const list = [
      revision(9),
      revision(8),
      revision(7),
      // Przerwa: starsza sesja.
      revision(4, { at: new Date(START - 5 * 3600_000).toISOString() }),
      revision(3, { at: new Date(START - 5 * 3600_000 - 60_000).toISOString(), label: "nazwana" }),
      revision(2, { at: new Date(START - 5 * 3600_000 - 120_000).toISOString() }),
      revision(1, { at: new Date(START - 5 * 3600_000 - 180_000).toISOString() }),
    ];
    expect(ids(ranked(list, 2, ["r1"]))).toEqual(["r9", "r8", "r1", "r3", "r4", "r2", "r7"]);
    expect(ids(wanted(list, small({ recent: 2, versions: 3 }), ["r1"]))).toEqual(["r9", "r8", "r1"]);
  });
});

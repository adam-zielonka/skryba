import { beforeEach, expect, test, vi } from "vitest";
import { saveFile } from "../src/lib/download.ts";
import { Sync } from "../src/sync.ts";
import { type FakeDisk, clearDisk, drained, endTimersWithTest, fakeServer, until } from "./sync-fakes.ts";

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

async function online() {
  const server = fakeServer();
  const link = server.client(true);
  const sync = new Sync(link.backend);
  await sync.start();
  link.hello();
  return { server, link, sync };
}

const MORNING = { id: "t1", name: "Rano", text: "## Co mi się śniło\n\n" };
const NIGHT = { id: "t2", name: "Noc", text: "Godzina i pierwsza myśl:\n\n" };
const SURPRISE = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
const LESSON = { id: "q2", text: "Czego nauczył mnie ten dzień?" };

test("serwer odtworzony z kopii zapasowej: szablony wpisu i pytania dziennika dodane po kopii trafiają do pliku dla autora", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("shelf.set", { shelf: "Sennik", kind: "journal", templates: [MORNING], questions: [SURPRISE] });
  await drained(sync, link);
  const backup = server.backup();

  sync.dispatch("shelf.set", { shelf: "Sennik", templates: [MORNING, NIGHT] });
  sync.dispatch("shelf.set", { shelf: "Sennik", questions: [SURPRISE, LESSON] });
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().library.shelves.Sennik?.templates?.length === 1, "biblioteka z odtworzonego serwera");
  expect(sync.getState().library.shelves.Sennik?.questions).toEqual([SURPRISE]);

  const notice = sync.getState().notice;
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 1 szablon wpisu i 1 pytanie na dziś z tego urządzenia\. Zapisz to w pliku, żeby nie przepadło\./);
  notice?.action?.run();
  const [, file] = vi.mocked(saveFile).mock.calls[0] as [string, Blob];
  const text = await file.text();
  expect(text).toContain("## Szablon wpisu „Noc” (dziennik „Sennik”)\n\nGodzina i pierwsza myśl:");
  expect(text).toContain("## Pytania dziennika „Sennik”\n\n- Czego nauczył mnie ten dzień?");
  // To, co odtworzony serwer ma w tej samej postaci, do pliku nie trafia.
  expect(text).not.toContain("Co mi się śniło");
  expect(text).not.toContain("Co mnie dziś zaskoczyło?");
});

test("serwer odtworzony z kopii zapasowej zna te same szablony i pytania: nie ma czego oddawać", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("shelf.set", { shelf: "Sennik", kind: "journal", templates: [MORNING, NIGHT], questions: [SURPRISE, LESSON] });
  await drained(sync, link);
  const backup = server.backup();
  // Zmiana, która nie jest treścią autora: sam kolor dziennika.
  sync.dispatch("shelf.set", { shelf: "Sennik", color: "plum" });
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().library.shelves.Sennik?.color === undefined, "biblioteka z odtworzonego serwera");
  expect(sync.getState().library.shelves.Sennik?.templates).toEqual([MORNING, NIGHT]);
  expect(sync.getState().notice ?? null).toBeNull();
  expect(vi.mocked(saveFile)).not.toHaveBeenCalled();
});

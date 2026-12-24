import { beforeEach, expect, test, vi } from "vitest";
import { saveFile } from "../src/lib/download.ts";
import { Sync } from "../src/sync.ts";
import { type FakeDisk, clearDisk, created, drained, endTimersWithTest, fakeServer, until } from "./sync-fakes.ts";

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

test("strony dodatkowe książki, których serwer nie przyjął, wracają do autora jako zapisek", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", { ...created("w1", "Mgła", "Akapit."), shelf: "Latarnia" });
  sync.dispatch("shelf.set", { shelf: "Latarnia", kind: "book", dedication: "Rodzicom" });
  await drained(sync, link);

  // Starszy serwer albo granica zaostrzona po drodze: odmowa jest ostateczna, a treść nie może przepaść.
  server.state.refuse = (event) => (event.type === "shelf.set" ? "Strona książki „Posłowie” jest za długa albo ma zły format." : null);
  sync.dispatch("shelf.set", { shelf: "Latarnia", dedication: "Rodzicom", motto: "Wszystko płynie.", mottoSource: "Heraklit", afterword: "Ta książka powstała w zimie.", aboutAuthor: "" });
  await until(() => {
    link.deliver();
    return sync.getState().pendingCount === 0;
  }, "koniec wymiany z serwerem");

  // Dedykacji serwer już ma w tej postaci, a pusta nota nie jest treścią: wracają trzy pozostałe pola, każde pod swoją nazwą.
  expect(Object.values(sync.getState().library.captures).map((capture) => capture.text)).toEqual([
    "Motto książki „Latarnia”:\n\nWszystko płynie.\n\nŹródło motta książki „Latarnia”:\n\nHeraklit\n\nPosłowie książki „Latarnia”:\n\nTa książka powstała w zimie.",
  ]);
  expect(sync.getState().library.shelves.Latarnia?.motto).toBeUndefined();
  expect(sync.getState().notice?.text).toContain("Jej treść czeka w Zebranych.");
});

test("serwer odtworzony z kopii zapasowej: strony dodatkowe napisane po kopii trafiają do pliku dla autora", async () => {
  const { server, link, sync } = await online();
  sync.dispatch("work.created", { ...created("w1", "Mgła", "Tekst bez zmian."), shelf: "Latarnia" });
  sync.dispatch("shelf.set", { shelf: "Latarnia", kind: "book", dedication: "Rodzicom" });
  await drained(sync, link);
  const backup = server.backup();

  sync.dispatch("shelf.set", { shelf: "Latarnia", dedication: "Rodzicom i siostrze", afterword: "Ta książka powstała w zimie." });
  await drained(sync, link);

  server.restore(backup);
  link.reset();
  await until(() => sync.getState().library.shelves.Latarnia?.dedication === "Rodzicom", "biblioteka z odtworzonego serwera");
  expect(sync.getState().library.shelves.Latarnia?.afterword).toBeUndefined();

  const notice = sync.getState().notice;
  expect(notice?.text).toMatch(/Na serwerze brakuje w tej postaci: 2 strony dodatkowe książek z tego urządzenia\. Zapisz to w pliku, żeby nie przepadło\./);
  notice?.action?.run();
  const [, file] = vi.mocked(saveFile).mock.calls[0] as [string, Blob];
  const text = await file.text();
  expect(text).toContain("## Dedykacja książki „Latarnia”\n\nRodzicom i siostrze");
  expect(text).toContain("## Posłowie książki „Latarnia”\n\nTa książka powstała w zimie.");
  expect(text).not.toContain("Tekst bez zmian.");
});

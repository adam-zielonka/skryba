// Skróty klawiszowe: odczyt skrótu z naciśnięcia, skróty autora na urządzeniu i okno w Ustawieniach,
// w którym je zmienia. To, że każdy skrót domyślny coś robi, sprawdza `cheatsheet.test.tsx`.
process.env.TZ = "Europe/Warsaw";

import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { COMMANDS, KEY_GROUPS, ROWS, ariaKeys, chordLabel, chordNotes, chordRefusal, defaultsOf, fixedOf, holderOf, isPlain, keyTable, parseChord, readKey, resetAllChords, resetChords, setChords } from "../src/lib/keys.ts";
import { button, click, created, draft, fakeServer, hasButton, launch, menu, openWork, page, press, select, shown, shutdown, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  resetAllChords();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await shutdown();
});

const mac = () => vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
const touchOnly = () =>
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(any-hover: none) and (any-pointer: coarse)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const event = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
const keydown = (target: EventTarget | null | undefined, init: KeyboardEventInit) =>
  act(async () => {
    const pressed = event(init);
    (target === window || !target ? document.body : target).dispatchEvent(pressed);
    return pressed;
  });
const stored = () => JSON.parse(localStorage.getItem("skryba.keys") ?? "{}") as Record<string, string[]>;

const row = (id: string) => document.querySelector<HTMLElement>(`[data-key-row="${id}"]`);
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-key-row]")].map((item) => item.dataset.keyRow);
/** Skróty wiersza tak, jak je widać: każdy skrót to klawisze połączone plusem. */
const keysOf = (id: string) => [...(row(id)?.querySelectorAll("[data-key-slot], [data-fixed] span.inline-flex.items-center.gap-1") ?? [])].map((slot) => [...slot.querySelectorAll("kbd")].map((key) => key.textContent).join("+") || slot.textContent?.trim());
const slot = (id: string, index = 0) => row(id)?.querySelectorAll<HTMLButtonElement>("[data-key-slot]")[index] as HTMLButtonElement;
const recording = () => document.querySelector("[data-key-recording]");
const answer = (id: string) => row(id)?.querySelector("[data-key-answer]")?.textContent ?? "";
const palette = () => document.querySelector('[data-slot="command-input"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const sidebar = () => document.querySelector('[data-slot="sidebar"][data-state]')?.getAttribute("data-state");

test("skrót czyta się z naciśnięcia tak, jak wygląda na klawiaturze, a znak wpisany przez AltGr skrótem nie jest", () => {
  const read = (init: KeyboardEventInit) => readKey(event(init));
  // litera i cyfra z modyfikatorem; Shift z cyfrą dalej jest tą cyfrą
  expect(read({ key: "b", code: "KeyB", ctrlKey: true })).toEqual({ chord: "mod+b" });
  expect(read({ key: "F", code: "KeyF", ctrlKey: true, shiftKey: true })).toEqual({ chord: "mod+shift+f" });
  expect(read({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true })).toEqual({ chord: "mod+shift+1" });
  expect(read({ key: ",", code: "Comma", ctrlKey: true })).toEqual({ chord: "mod+," });
  expect(read({ key: "?", code: "Slash", ctrlKey: true, shiftKey: true })).toEqual({ chord: "mod+shift+/" });
  expect(read({ key: "n", code: "KeyN", altKey: true })).toEqual({ chord: "alt+n" });
  // układ bez liter łacińskich: liczy się miejsce klawisza
  expect(read({ key: "ы", code: "KeyS", ctrlKey: true })).toEqual({ chord: "mod+s" });
  // klawisze z nazwą i funkcyjne
  expect(read({ key: "Enter", altKey: true })).toEqual({ chord: "alt+enter" });
  expect(read({ key: "PageUp", altKey: true })).toEqual({ chord: "alt+pageup" });
  expect(read({ key: "ArrowDown", ctrlKey: true, altKey: true })).toEqual({ chord: "mod+alt+arrowdown" });
  expect(read({ key: "F6", shiftKey: true })).toEqual({ chord: "shift+f6" });
  expect(read({ key: " " })).toEqual({ chord: "space" });
  // sam znak: Shift jest częścią znaku, ale nie litery
  expect(read({ key: "/", code: "Slash" })).toEqual({ chord: "/" });
  expect(read({ key: "?", code: "Slash", shiftKey: true })).toEqual({ chord: "?" });
  expect(read({ key: "G", code: "KeyG", shiftKey: true })).toEqual({ chord: "shift+g" });
  // sam modyfikator, klawisz Windows, klawiatura numeryczna z Altem, składanie znaku
  expect(read({ key: "Shift", shiftKey: true })).toBeNull();
  expect(read({ key: "Control", ctrlKey: true })).toBeNull();
  expect(read({ key: "k", code: "KeyK", metaKey: true })).toBeNull();
  expect(read({ key: "1", code: "Numpad1", altKey: true })).toBeNull();
  expect(read({ key: "a", code: "KeyA", ctrlKey: true, isComposing: true })).toBeNull();

  // AltGr, czyli także Ctrl+Alt: polski znak to pisanie, cyfra bez znaku pod AltGr to skrót
  expect(read({ key: "ą", code: "KeyA", ctrlKey: true, altKey: true })).toEqual({ typed: "ą" });
  expect(read({ key: "Ą", code: "KeyA", ctrlKey: true, altKey: true, shiftKey: true })).toEqual({ typed: "Ą" });
  expect(read({ key: "ń", code: "KeyN", modifierAltGraph: true })).toEqual({ typed: "ń" });
  expect(read({ key: "€", code: "KeyU", ctrlKey: true, altKey: true })).toEqual({ typed: "€" });
  expect(read({ key: "[", code: "Digit8", ctrlKey: true, altKey: true })).toEqual({ typed: "[" });
  expect(read({ key: "1", code: "Digit1", ctrlKey: true, altKey: true })).toEqual({ chord: "mod+alt+1" });
  expect(read({ key: "!", code: "Digit1", ctrlKey: true, altKey: true, shiftKey: true })).toEqual({ chord: "mod+alt+shift+1" });
  expect(read({ key: "f", code: "KeyF", ctrlKey: true, altKey: true })).toEqual({ chord: "mod+alt+f" });

  // komputer Apple: klawiszem aplikacji jest ⌘, Ctrl jest osobnym klawiszem, a ⌥ zmienia znak, nie skrót
  mac();
  expect(read({ key: "k", code: "KeyK", metaKey: true })).toEqual({ chord: "mod+k" });
  expect(read({ key: "k", code: "KeyK", ctrlKey: true })).toEqual({ chord: "ctrl+k" });
  expect(read({ key: "¡", code: "Digit1", metaKey: true, altKey: true })).toEqual({ chord: "mod+alt+1" });
  expect(read({ key: "ń", code: "KeyN", ctrlKey: true, altKey: true })).toEqual({ chord: "ctrl+alt+n" });
  expect(read({ key: "ƒ", code: "KeyF", metaKey: true, altKey: true })).toEqual({ chord: "mod+alt+f" });
});

test("zapis skrótu ma jedną postać i nazwę zgodną z klawiaturą", () => {
  for (const good of ["mod+k", "mod+shift+f", "alt+enter", "/", "mod+alt+1", "ctrl+alt+n", "f6", "mod++", "+", "escape"]) expect(parseChord(good), good).not.toBeNull();
  for (const bad of ["", "mod+", "shift+mod+f", "mod+F", "hyper+k", "mod+mod+k", "mod+entr", "mod+ ", "k+mod"]) expect(parseChord(bad), bad).toBeNull();
  expect(["mod+shift+f", "alt+pageup", "mod++", "f6", "space", "mod+,"].map(chordLabel)).toEqual(["Ctrl+Shift+F", "Alt+PgUp", "Ctrl++", "F6", "Spacja", "Ctrl+,"]);
  expect([isPlain("/"), isPlain("shift+g"), isPlain("f6"), isPlain("alt+n"), isPlain("enter")]).toEqual([true, true, false, false, true]);
  // zapis dla czytnika ekranu: nazwy klawiszy z klawiatury, kilka skrótów po spacji
  expect([ariaKeys("search"), ariaKeys("previous"), ariaKeys("settings"), ariaKeys("follow"), ariaKeys("details")]).toEqual(["Control+Shift+F /", "Alt+PageUp", "Control+,", "Alt+Enter", undefined]);
  mac();
  expect(["mod+shift+f", "ctrl+alt+n", "mod+alt+1", "alt+enter"].map(chordLabel)).toEqual(["⇧⌘F", "⌃⌥N", "⌥⌘1", "⌥Enter"]);
  expect([ariaKeys("search"), ariaKeys("home")]).toEqual(["Meta+Shift+F /", "Control+Alt+1"]);
});

test("skróty domyślne są do przyjęcia na obu klawiaturach: bez powtórzeń w jednym zasięgu, bez skrótów stałych i bez polskich znaków pod Ctrl+Alt", () => {
  const check = (platform: string) => {
    const seen = new Map<string, string>();
    const fixed = new Set(ROWS.flatMap((item) => fixedOf(item)).filter((chord) => !isPlain(chord)));
    for (const command of COMMANDS) {
      for (const chord of defaultsOf(command.id)) {
        const where = `${platform}: ${command.id} ${chord}`;
        expect(parseChord(chord), where).not.toBeNull();
        expect(chordRefusal(chord, command.id), where).toBeNull();
        expect(fixed.has(chord), where).toBe(false);
        const key = `${command.scope} ${chord}`;
        expect(seen.get(key), where).toBeUndefined();
        seen.set(key, command.id);
        // Ctrl+Alt z literą, która ma polski znak, w Windows wpisuje ten znak i skrót nigdy by nie zadziałał.
        if (platform === "inne") expect(/^mod\+alt\+(shift\+)?[acelnosxzu]$/.test(chord), where).toBe(false);
      }
      expect(defaultsOf(command.id).length, command.id).toBeLessThanOrEqual(3);
    }
  };
  check("inne");
  mac();
  check("Apple");
  // każdy wiersz ma grupę, którą okno pokazuje, i własną nazwę
  expect(new Set(ROWS.map((item) => item.id)).size).toBe(ROWS.length);
  for (const item of ROWS) expect(KEY_GROUPS.some((group) => group.id === item.group), item.id).toBe(true);
});

test("czego nie da się przypisać i co autor słyszy o skrócie, który ma", () => {
  expect(chordRefusal("mod+shift+y", "capture")).toBeNull();
  expect(chordRefusal("f6", "bold")).toBeNull();
  expect(chordRefusal("n", "capture")).toBeNull();
  expect(chordRefusal("n", "bold")).toMatch(/w treści tekstu, gdzie sam znak jest pisaniem/);
  expect(chordRefusal("enter", "capture")).toMatch(/Enter jest potrzebny do pisania i poruszania się/);
  expect(chordRefusal("shift+tab", "capture")).toMatch(/Dodaj do niego Ctrl albo Alt/);
  expect(chordRefusal("mod+z", "capture")).toBe("Ctrl+Z to stały skrót: „Cofnij”.");
  expect(chordRefusal("mod+f", "search")).toBe("Ctrl+F to stały skrót: „Otwórz pasek „znajdź i zamień””.");
  expect(chordRefusal("mod+v", "capture")).toBe("Ctrl+V wkleja tekst w każdym polu.");
  expect(chordRefusal("alt+n", "new-text")).toBeNull();
  // uwagi: skrót, który w tekście należy do innego polecenia, sam znak i skrót przeglądarki
  expect(chordNotes("mod+b", "sidebar")).toEqual(["W treści tekstu Ctrl+B należy do polecenia „Pogrubienie”."]);
  expect(chordNotes("mod+b", "bold")).toEqual([]);
  expect(chordNotes("/", "search")).toEqual(["/ działa, gdy kursor nie stoi w polu do pisania. W Ustawieniach nie działa wcale."]);
  setChords("home", ["mod+s"]);
  expect(chordNotes("mod+s", "home")).toEqual(["Przy otwartym tekście Ctrl+S należy do polecenia „Zapisz wersję”."]);
  setChords("capture", ["mod+t"]);
  expect(chordNotes("mod+t", "capture")).toEqual(["Ctrl+T przeglądarka zwykle zabiera dla siebie, zanim dotrze do Skryby."]);
  mac();
  expect(chordRefusal("alt+n", "new-text")).toBe("Na komputerze Apple ⌥ z klawiszem wpisuje znak, na przykład ą. Dodaj ⌘ albo ⌃.");
  expect(chordRefusal("alt+enter", "follow")).toBeNull();
  expect(chordRefusal("ctrl+alt+n", "new-text")).toBeNull();
});

test("urządzenie pamięta tylko zmiany, a skrót ma w jednym zasięgu jedno polecenie", () => {
  expect(localStorage.getItem("skryba.keys")).toBeNull();
  setChords("capture", ["mod+shift+y"]);
  expect(stored()).toEqual({ capture: ["mod+shift+y"] });
  expect(keyTable().of.capture).toEqual(["mod+shift+y"]);
  expect(keyTable().custom.has("capture")).toBe(true);
  expect(keyTable().under.get("mod+j")).toBeUndefined();

  // skrót innego polecenia o tym samym zasięgu przechodzi do nowego właściciela
  expect(holderOf("alt+2", "home")?.id).toBe("writing");
  setChords("home", ["alt+1", "alt+2"]);
  expect(keyTable().of.home).toEqual(["alt+1", "alt+2"]);
  expect(keyTable().of.writing).toEqual([]);
  expect(stored()).toEqual({ capture: ["mod+shift+y"], home: ["alt+1", "alt+2"], writing: [] });
  // różne zasięgi dzielą skrót: w treści wygrywa węższy
  expect(holderOf("mod+b", "stats")?.id).toBe("sidebar");
  expect(holderOf("mod+b", "save")).toBeNull();
  setChords("save", ["mod+b"]);
  expect(keyTable().of.sidebar).toEqual(["mod+b"]);
  expect(keyTable().of.bold).toEqual(["mod+b"]);
  resetChords("save");

  // powrót do domyślnego zabiera skrót temu, kto go wziął, i mówi komu
  expect(resetChords("writing").map((command) => command.id)).toEqual(["home"]);
  expect(keyTable().of.writing).toEqual(["alt+2"]);
  expect(keyTable().of.home).toEqual(["alt+1"]);
  // skróty takie jak domyślne nie są zmianą i znikają z pamięci
  expect(stored().home).toBeUndefined();
  expect(stored().writing).toBeUndefined();
  setChords("capture", ["mod+j"]);
  expect(stored().capture).toBeUndefined();

  // powtórzenia i zapisy, które skrótem nie są, nie przechodzą; najwyżej trzy skróty
  setChords("capture", ["mod+j", "mod+j", "bzdura", "f6", "f7", "f8"]);
  expect(keyTable().of.capture).toEqual(["mod+j", "f6", "f7"]);
});

test("zepsuty zapis w pamięci przeglądarki nie psuje skrótów, a zmiana autora wygrywa z nowym skrótem domyślnym", async () => {
  localStorage.setItem("skryba.keys", JSON.stringify({ capture: ["mod+shift+y", "nonsens", "mod+shift+y"], nieznane: ["mod+k"], save: "mod+q", home: ["mod+j"], jump: [] }));
  vi.resetModules();
  const fresh = await import("../src/lib/keys.ts");
  const table = fresh.keyTable();
  expect(table.of.capture).toEqual(["mod+shift+y"]);
  // zapis, który nie jest listą, zostawia skrót domyślny
  expect(table.of.save).toEqual(["mod+s"]);
  // autor zdjął skrót: pusta lista jest zmianą
  expect(table.of.jump).toEqual([]);
  expect(table.of.home).toEqual(["mod+j"]);
  expect([...table.custom].sort()).toEqual(["capture", "home", "jump"]);

  // skrót, który autor komuś dał, zostaje jego, choć jest domyślnym skrótem innego polecenia
  localStorage.setItem("skryba.keys", JSON.stringify({ stats: ["mod+j"] }));
  vi.resetModules();
  const later = (await import("../src/lib/keys.ts")).keyTable();
  expect(later.of.stats).toEqual(["mod+j"]);
  expect(later.of.capture).toEqual([]);

  localStorage.setItem("skryba.keys", "{nie json");
  vi.resetModules();
  expect((await import("../src/lib/keys.ts")).keyTable().of.capture).toEqual(["mod+j"]);
});

test("Ustawienia → Skróty klawiszowe: skrót zmienia się naciśnięciem, od razu działa i zostaje na urządzeniu", async () => {
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await launch(server.backend, "#/ustawienia/skroty");
  await until(() => row("capture") !== null, "lista skrótów");
  // wszystkie wiersze, w kolejności listy; grupy mają tytuły
  expect(rows()).toEqual(ROWS.map((item) => item.id));
  for (const group of KEY_GROUPS) expect(page()).toContain(group.title);
  expect(keysOf("capture")).toEqual(["Ctrl+J"]);
  expect(keysOf("search")).toEqual(["Ctrl+Shift+F", "/"]);
  expect(keysOf("details")).toEqual(["Bez skrótu"]);
  expect(row("sidebar")?.textContent).toContain("W treści tekstu Ctrl+B należy do polecenia „Pogrubienie”.");
  // skrót stały stoi na liście bez przycisku
  expect(row("undo")?.hasAttribute("data-fixed")).toBe(true);
  expect(row("undo")?.querySelector("button")).toBeNull();
  expect(row("undo")?.textContent).toContain("Ctrl");
  expect(hasButton("Przywróć domyślne") && button("Przywróć domyślne").disabled).toBe(true);

  // kliknięty skrót słucha klawiatury; Esc kończy nagrywanie, a nie zamyka Ustawień
  await click(slot("capture"));
  expect(recording()?.getAttribute("aria-label")).toBe("Naciśnij skrót dla polecenia: Nowy zapisek");
  await keydown(recording(), { key: "Escape" });
  expect(recording()).toBeNull();
  expect(location.hash).toBe("#/ustawienia/skroty");
  expect(keysOf("capture")).toEqual(["Ctrl+J"]);
  expect(document.activeElement).toBe(slot("capture"));

  // nagrywa tylko pole nagrywania: Enter na przycisku obok należy do przycisku
  await click(slot("capture"));
  const enter = await keydown(button("Anuluj"), { key: "Enter" });
  expect(enter.defaultPrevented).toBe(false);
  expect(answer("capture")).toBe("");
  await click(button("Anuluj"));
  expect(recording()).toBeNull();

  // nowy skrót: sam modyfikator jeszcze nic nie znaczy
  await click(slot("capture"));
  await keydown(recording(), { key: "Control", ctrlKey: true });
  expect(recording()).not.toBeNull();
  await keydown(recording(), { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
  expect(recording()).toBeNull();
  expect(keysOf("capture")).toEqual(["Ctrl+Shift+Y"]);
  expect(row("capture")?.textContent).toContain("zmieniony");
  expect(stored()).toEqual({ capture: ["mod+shift+y"] });
  expect(button("Przywróć domyślne").disabled).toBe(false);

  // nagrywanie nie wykonuje poleceń: Ctrl+K nagrany dla innego polecenia nie otworzył szybkiego przejścia
  expect(palette()).toBeNull();

  // skrót działa od razu, a stary przestał
  await keydown(window, { key: "j", code: "KeyJ", ctrlKey: true });
  expect(page()).not.toContain("Zapisz w Zebranych");
  await keydown(window, { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
  await until(() => dialog()?.textContent?.includes("Nowy zapisek") === true, "okno zapisku z nowego skrótu");
  await click(button("Zamknij", dialog()));
  await until(() => !page().includes("Zapisz w Zebranych"), "zamknięte okno zapisku");

  // po ponownym uruchomieniu aplikacji skrót dalej jest ten sam
  await shutdown();
  await launch(server.backend, "#/ustawienia/skroty");
  await until(() => row("capture") !== null, "lista skrótów po powrocie");
  expect(keysOf("capture")).toEqual(["Ctrl+Shift+Y"]);

  // powrót do domyślnego przy samym wierszu
  await click(button("Przywróć domyślny skrót: Nowy zapisek"));
  expect(keysOf("capture")).toEqual(["Ctrl+J"]);
  expect(row("capture")?.textContent).not.toContain("zmieniony");
  expect(localStorage.getItem("skryba.keys")).toBeNull();
});

test("okno mówi, dlaczego skrótu nie przyjmuje, i pyta, zanim zabierze go innemu poleceniu", async () => {
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/skroty");
  await until(() => row("home") !== null, "lista skrótów");

  // znak wpisany przez AltGr, skrót stały, sam klawisz dla polecenia z treści tekstu
  await click(slot("bold"));
  await keydown(recording(), { key: "ą", code: "KeyA", ctrlKey: true, altKey: true });
  expect(answer("bold")).toBe("Ta kombinacja wpisuje znak „ą”, więc nie może być skrótem.");
  await keydown(recording(), { key: "z", code: "KeyZ", ctrlKey: true });
  expect(answer("bold")).toBe("Ctrl+Z to stały skrót: „Cofnij”.");
  await keydown(recording(), { key: "b", code: "KeyB" });
  expect(answer("bold")).toMatch(/sam znak jest pisaniem/);
  await keydown(recording(), { key: "Enter" });
  expect(answer("bold")).toMatch(/Enter jest potrzebny do pisania/);
  expect(keyTable().of.bold).toEqual(["mod+b"]);
  // ten sam skrót naciśnięty jeszcze raz niczego nie zmienia i kończy nagrywanie
  await keydown(recording(), { key: "b", code: "KeyB", ctrlKey: true });
  expect(recording()).toBeNull();
  expect(answer("bold")).toBe("");
  expect(keysOf("bold")).toEqual(["Ctrl+B"]);
  expect(localStorage.getItem("skryba.keys")).toBeNull();

  // skrót innego polecenia o tym samym zasięgu: pytanie, a nie cicha zamiana
  await click(slot("home"));
  await keydown(recording(), { key: "2", code: "Digit2", altKey: true });
  expect(answer("home")).toContain("Alt+2 należy już do polecenia „Pisanie: książki i teczki”.");
  expect(keysOf("writing")).toEqual(["Alt+2"]);
  expect(document.activeElement).toBe(button("Przenieś tutaj"));
  // „Wybierz inny” wraca do nagrywania
  await click(button("Wybierz inny"));
  expect(recording()).not.toBeNull();
  await keydown(recording(), { key: "2", code: "Digit2", altKey: true });
  await click(button("Przenieś tutaj"));
  expect(recording()).toBeNull();
  expect(keysOf("home")).toEqual(["Alt+2"]);
  expect(keysOf("writing")).toEqual(["Bez skrótu"]);
  expect(row("writing")?.textContent).toContain("zmieniony");

  // skrót polecenia o innym zasięgu wolno wziąć: wiersz mówi, gdzie ustąpi
  await click(slot("writing"));
  await keydown(recording(), { key: "i", code: "KeyI", ctrlKey: true });
  expect(keysOf("writing")).toEqual(["Ctrl+I"]);
  expect(keysOf("italic")).toEqual(["Ctrl+I"]);
  expect(row("writing")?.textContent).toContain("W treści tekstu Ctrl+I należy do polecenia „Kursywa”.");

  // drugi skrót tego samego polecenia i zdjęcie jednego z nich
  await click(button("Dodaj kolejny skrót: Dziś"));
  await keydown(recording(), { key: "F6", code: "F6" });
  expect(keysOf("home")).toEqual(["Alt+2", "F6"]);
  await click(slot("home", 0));
  await click(button("Zdejmij"));
  expect(keysOf("home")).toEqual(["F6"]);
  await click(slot("home"));
  await click(button("Zdejmij"));
  expect(keysOf("home")).toEqual(["Bez skrótu"]);
  expect(stored().home).toEqual([]);

  // powrót „Dziś” do domyślnego niczego nikomu nie zabiera, a powrót „Pisania” do Alt+2 już tak nie musi
  await click(button("Przywróć domyślny skrót: Dziś"));
  expect(keysOf("home")).toEqual(["Alt+1"]);

  // wszystkie naraz, z cofnięciem
  const before = stored();
  await click(button("Przywróć domyślne"));
  expect(localStorage.getItem("skryba.keys")).toBeNull();
  expect(keysOf("writing")).toEqual(["Alt+2"]);
  await until(() => page().includes("Wszystkie skróty są znowu domyślne."), "komunikat o przywróceniu");
  await click(button("Cofnij"));
  expect(stored()).toEqual(before);
  expect(keysOf("writing")).toEqual(["Ctrl+I"]);
});

test("lista skrótów daje się przeszukać po poleceniu i po klawiszach, a telefon bez klawiatury jej nie narzuca", async () => {
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/skroty");
  await until(() => row("jump") !== null, "lista skrótów");
  const search = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj skrótu"]');
  // wyjście fokusu z wiersza kończy nagrywanie, a fokus zostaje tam, dokąd autor poszedł
  await click(slot("jump"));
  expect(recording()).not.toBeNull();
  await act(async () => search()?.focus());
  await until(() => recording() === null, "koniec nagrywania po wyjściu z wiersza");
  expect(document.activeElement).toBe(search());
  expect(keysOf("jump")).toEqual(["Ctrl+K"]);
  await type(search(), "ctrl+k");
  expect(rows()).toEqual(["jump"]);
  await type(search(), "zapisek");
  expect(rows()).toEqual(["capture"]);
  await type(search(), "narzedzia");
  expect(rows()).toEqual(ROWS.filter((item) => item.group === "narzedzia").map((item) => item.id));
  await type(search(), "nie ma takiego");
  expect(rows()).toEqual([]);
  expect(page()).toContain("Żaden skrót nie pasuje do „nie ma takiego”.");
  await click(button("Wyczyść szukanie"));
  expect(rows()).toEqual(ROWS.map((item) => item.id));

  // tylko zmienione i tylko bez skrótu
  await act(async () => setChords("stats", ["mod+shift+u"]));
  await click(button(/^Zmienione/));
  expect(rows()).toEqual(["stats"]);
  await click(button("Bez skrótu"));
  expect(rows()).toEqual(COMMANDS.filter((command) => keyTable().of[command.id].length === 0).map((command) => command.id));
  expect(rows()).toContain("details");
  expect(rows()).not.toContain("undo");

  // „/” w Ustawieniach należy do ich własnej wyszukiwarki, nie do wyszukiwania w bibliotece
  await keydown(window, { key: "/", code: "Slash" });
  expect(location.hash).toBe("#/ustawienia/skroty");
  expect(document.activeElement).toBe(document.querySelector('input[aria-label="Szukaj w ustawieniach"]'));

  await shutdown();
  touchOnly();
  await launch(server.backend, "#/ustawienia/skroty");
  await until(() => page().includes("Skróty działają z klawiaturą."), "wyjaśnienie zamiast listy");
  expect(rows()).toEqual([]);
  await click(button("Pokaż skróty"));
  expect(rows()).toEqual(ROWS.map((item) => item.id));
});

test("zmieniony skrót działa w tekście, podpowiedzi idą za nim, a to, co autor pisze, nie jest skrótem", async () => {
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }), draft("shelf.set", { shelf: "Szuflada", kind: "collection" }));
  setChords("bold", ["mod+shift+b"]);
  setChords("save", ["mod+shift+s"]);
  setChords("details", ["mod+alt+i"]);
  await openWork(server.backend, "t1");

  // Ctrl+B nie należy już w treści do pogrubienia, więc zwija pasek boczny jak wszędzie indziej
  await select(0, 4);
  expect(sidebar()).toBe("expanded");
  await press("b", { ctrlKey: true });
  expect(shown()).toBe("Lena zamknęła kantor.");
  expect(sidebar()).toBe("collapsed");
  await press("B", { ctrlKey: true, shiftKey: true });
  expect(shown()).toBe("**Lena** zamknęła kantor.");
  // kursywa została przy swoim skrócie
  await select(9, 17);
  await press("i", { ctrlKey: true });
  expect(shown()).toBe("**Lena** *zamknęła* kantor.");

  // menu tekstu i dymek paska formatowania mówią o skrócie, który obowiązuje
  await act(async () => void button("Więcej działań").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  const item = (name: string) => [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent?.trim().startsWith(name))?.textContent?.trim();
  expect(item("Zapisz wersję")).toBe("Zapisz wersjęCtrl+Shift+S");
  expect(item("Szczegóły tekstu")).toBe("Szczegóły tekstuCtrl+Alt+I");
  expect(item("Tryb skupienia")).toBe("Tryb skupieniaCtrl+Alt+F");
  expect(item("Przenieś do…")).toBe("Przenieś do…");
  // czytnik ekranu dostaje skrót osobno: nazwa pozycji nie zmienia się razem ze skrótem autora
  const entry = (name: string) => [...document.querySelectorAll('[role="menuitem"]')].find((found) => found.textContent?.trim().startsWith(name));
  expect(entry("Zapisz wersję")?.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+S");
  expect(entry("Tryb skupienia")?.getAttribute("aria-keyshortcuts")).toBe("Control+Alt+F");
  expect(entry("Przenieś do…")?.hasAttribute("aria-keyshortcuts")).toBe(false);
  expect(entry("Zapisz wersję")?.querySelector('[data-slot="dropdown-menu-shortcut"]')?.getAttribute("aria-hidden")).toBe("true");
  await keydown(document.activeElement, { key: "Escape" });
  await until(() => document.querySelector('[role="menu"]') === null, "zamknięte menu");

  // znak z AltGr w treści zostaje pisaniem: aplikacja go nie zatrzymuje, choć Alt+N jest skrótem
  const typed = await keydown(view()?.contentDOM, { key: "ń", code: "KeyN", ctrlKey: true, altKey: true });
  expect(typed.defaultPrevented).toBe(false);
  expect(location.hash).toBe("#/w/t1");
  // sam znak w polu tytułu też: „/” otwiera wyszukiwanie tylko poza polami
  const slash = await keydown(document.querySelector('input[aria-label="Tytuł tekstu"]'), { key: "/", code: "Slash" });
  expect(slash.defaultPrevented).toBe(false);
  expect(location.hash).toBe("#/w/t1");

  // skrót polecenia tekstu otwiera okno, a pod oknem polecenia tekstu i przejścia milkną
  await keydown(window, { key: "i", code: "KeyI", ctrlKey: true, altKey: true });
  await until(() => dialog()?.textContent?.includes("Szczegóły tekstu") === true, "szczegóły tekstu ze skrótu");
  const versions = server.history("t1").length;
  const save = await keydown(window, { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true });
  // skrót zatrzymany przez okno nie wraca do przeglądarki, ale i nic nie zapisuje
  expect(save.defaultPrevented).toBe(true);
  await keydown(window, { key: "1", code: "Digit1", altKey: true });
  expect(location.hash).toBe("#/w/t1");
  expect(page()).not.toContain("Zapisano wersję.");
  await click(button("Anuluj", dialog()));
  await until(() => document.querySelector('[role="dialog"]') === null, "zamknięte szczegóły");
  expect(server.history("t1").length).toBe(versions);

  // przytrzymany klawisz nie powtarza polecenia
  await keydown(window, { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true });
  await until(() => page().includes("Zapisano wersję."), "zapisana wersja");
  const held = await keydown(window, { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true, repeat: true });
  expect(held.defaultPrevented).toBe(true);
});

test("nowy tekst ze skrótu powstaje tam, gdzie autor jest: w zakładce teczki, w dzienniku jako wpis z dzisiejszą datą", async () => {
  const server = fakeServer();
  server.seed(
    created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada", tab: "z1" }),
    draft("shelf.set", { shelf: "Szuflada", kind: "collection", tabs: [{ id: "z1", name: "Szkice" }] }),
    created("d1", "", "Wpis z marca.", { shelf: "Dziennik", date: "2026-03-01" }),
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
  );
  const works = () => Object.values(server.library().works);
  const fresh = (known: string[]) => works().find((work) => !known.includes(work.id));
  const settle = () => until(() => view() !== null && shown() === "", "nowy, pusty tekst");

  // strona Dziś z jednym dziennikiem: wpis w nim
  await launch(server.backend, "#/");
  await keydown(window, { key: "n", code: "KeyN", altKey: true });
  await settle();
  await until(() => fresh(["t1", "d1"]) !== undefined, "wpis na serwerze");
  const entry = fresh(["t1", "d1"]);
  expect(entry).toMatchObject({ shelf: "Dziennik" });
  expect(entry?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // z tekstu w teczce: ta sama teczka i ta sama zakładka
  await visit("#/w/t1");
  await until(() => shown() === "Lena zamknęła kantor.", "tekst w teczce");
  await keydown(window, { key: "n", code: "KeyN", altKey: true });
  await settle();
  const known = ["t1", "d1", entry?.id ?? ""];
  await until(() => fresh(known) !== undefined, "tekst w teczce na serwerze");
  expect(fresh(known)).toMatchObject({ shelf: "Szuflada", tab: "z1" });

  // tam, gdzie nie ma zbioru, skrót mówi, czego mu brakuje
  await visit("#/zebrane");
  await until(() => view() === null, "Zebrane");
  const count = works().length;
  await keydown(window, { key: "n", code: "KeyN", altKey: true });
  await until(() => page().includes("Nowy tekst powstaje w otwartym zbiorze"), "komunikat bez zbioru");
  expect(location.hash).toBe("#/zebrane");
  expect(works().filter((work) => !work.trashed).length).toBeLessThanOrEqual(count);
});

test("na komputerze Apple klawiszem aplikacji jest ⌘, a Ctrl z literą zostaje klawiszem edycji", async () => {
  mac();
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await openWork(server.backend, "t1");
  // Ctrl+K kasuje tam tekst do końca wiersza: szybkie przejście otwiera tylko ⌘K
  await keydown(window, { key: "k", code: "KeyK", ctrlKey: true });
  expect(palette()).toBeNull();
  await keydown(window, { key: "k", code: "KeyK", metaKey: true });
  await until(() => palette() !== null, "szybkie przejście");
  // polecenia w szybkim przejściu pokazują skróty tej klawiatury
  const item = (name: string) => [...document.querySelectorAll('[data-slot="command-item"]')].find((entry) => entry.textContent?.trim().startsWith(name))?.textContent?.trim();
  expect(item("Nowy zapisek")).toBe("Nowy zapisek⌘J");
  expect(item("Dziś")).toBe("Dziś⌃⌥1");
  expect(item("Nowa książka")).toBe("Nowa książka");
  const entry = (name: string) => [...document.querySelectorAll('[data-slot="command-item"]')].find((found) => found.textContent?.trim().startsWith(name));
  expect(entry("Nowy zapisek")?.getAttribute("aria-keyshortcuts")).toBe("Meta+J");
  expect(entry("Dziś")?.getAttribute("aria-keyshortcuts")).toBe("Control+Alt+1");
  await keydown(window, { key: "k", code: "KeyK", metaKey: true });
  await until(() => palette() === null, "zamknięte szybkie przejście");
  // narzędzie pod ⌥⌘ z cyfrą, choć ⌥ zmienia znak z klawisza
  await keydown(window, { key: "¡", code: "Digit1", metaKey: true, altKey: true });
  await until(() => document.querySelector('aside[aria-label="Historia zmian"]') !== null, "historia ze skrótu");
  await menu(button("Więcej działań"), "Tryb skupienia");
  await until(() => hasButton("Wyjdź ze skupienia"), "tryb skupienia");
});

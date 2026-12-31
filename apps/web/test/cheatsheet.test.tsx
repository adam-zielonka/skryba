// Ściąga Markdownu i skrótów: to, co mówi, ma być prawdą. Przykłady przechodzą przez prawdziwy parser
// i składanie, a każdy skrót z listy jest tu naciskany w całej aplikacji.
process.env.TZ = "Europe/Warsaw";

import { historyKeymap } from "@codemirror/commands";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Block, DEFAULT_COMPILE, blocksToHtml, compileMarkdown, docxFiles, parseBlocks, typesetBlocks } from "@skryba/core";
import { MARKDOWN, MARKDOWN_IMAGE, MARKDOWN_REST, shortcutGroups } from "../src/lib/cheatsheet.ts";
import { ROWS, chordLabel, fixedOf, resetAllChords } from "../src/lib/keys.ts";
import { button, click, created, draft, fakeServer, hasButton, host, key, launch, menu, openWork, page, press, select, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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
  // Skróty autora żyją w pamięci modułu: każdy test zaczyna od domyślnych.
  resetAllChords();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await shutdown();
});

const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((item) => item.textContent?.includes("Ściąga Markdownu i skróty") && item.querySelector('[role="tablist"]')) ?? null;
const tab = (name: string) => [...(sheet()?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])].find((item) => item.textContent?.trim() === name) as HTMLElement;
/** Zakładka Radix przełącza się na naciśnięcie myszy, nie na kliknięcie. */
const openTab = (name: string) => act(async () => void tab(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })));
const row = (id: string) => sheet()?.querySelector<HTMLElement>(`[data-row="${id}"]`) ?? null;
const rows = () => [...(sheet()?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].map((item) => item.dataset.row);
const keysIn = (scope: ParentNode | null) => [...(scope?.querySelectorAll("kbd") ?? [])].map((item) => item.textContent);
const keydown = (target: EventTarget | null | undefined, init: KeyboardEventInit & { keyCode?: number }) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    (target ?? window).dispatchEvent(event);
    return event;
  });
const escape = () => keydown(document.activeElement, { key: "Escape" });
const mac = () => vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
/** Telefon albo tablet obsługiwany palcem: żaden wskaźnik nie umie najechać. */
const touchOnly = () =>
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(any-hover: none) and (any-pointer: coarse)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);

const text = (block: Block | undefined): string => {
  if (!block) return "";
  if (block.type === "heading") return block.inlines.map((part) => part.text).join("");
  if (block.type === "paragraph" || block.type === "quote") return block.lines.map((line) => line.map((part) => part.text).join("")).join("\n");
  if (block.type === "list") return block.items.map((item) => item.map((part) => part.text).join("")).join("\n");
  return "";
};
const chapter = (body: string) => ({ title: "Próba", chapters: [{ title: "Rozdział", text: body }] });

test("wiersze ściągi mają własne nazwy, a przykład każdego daje u parsera blok, który wiersz zapowiada", () => {
  const markdown = MARKDOWN.flatMap((group) => group.rows);
  expect(new Set(markdown.map((item) => item.id)).size).toBe(markdown.length);
  expect(new Set(MARKDOWN.map((group) => group.id)).size).toBe(MARKDOWN.length);
  for (const item of markdown) {
    const blocks = parseBlocks(item.sample);
    expect(blocks.length, item.id).toBeGreaterThan(0);
    expect(blocks.map((block) => block.type), item.id).toEqual(Array.isArray(item.makes) ? item.makes : blocks.map(() => item.makes));
    expect(item.name.trim() && item.compiled.trim(), item.id).toBeTruthy();
  }
  const groups = shortcutGroups();
  const shortcuts = groups.flatMap((group) => group.rows);
  expect(new Set(shortcuts.map((item) => item.id)).size).toBe(shortcuts.length);
  expect(new Set(groups.map((group) => group.id)).size).toBe(groups.length);
  for (const item of shortcuts) expect(item.keys.length, item.id).toBeGreaterThan(0);
  // wiersz Markdownu wskazuje polecenie, które naprawdę istnieje i ma zasięg edytora
  for (const item of markdown) if (item.command) expect(ROWS.find((row) => row.id === item.command), item.id).toMatchObject({ scope: "editor" });
});

test("to, co ściąga mówi o składaniu, zgadza się z plikami", () => {
  const sample = (id: string) => MARKDOWN.flatMap((group) => group.rows).find((item) => item.id === id)?.sample ?? "";
  const html = (source: string) => blocksToHtml(typesetBlocks(parseBlocks(source)), "* * *");

  // akapit i nowy wiersz
  expect(parseBlocks(sample("akapit"))).toHaveLength(2);
  expect(html(sample("wiersz"))).toBe("<p>Kto liczy schody,<br/>ten nie patrzy w\u00a0górę.</p>");

  // nagłówek: śródtytuł pod tytułem rozdziału, niższy z każdym krzyżykiem; siedem krzyżyków to już zwykły akapit
  expect(compileMarkdown(chapter(`${sample("naglowek")}\n\n## Niżej`), DEFAULT_COMPILE)).toContain("## Rozdział 1. Rozdział\n\n### Na dworcu\n\n#### Niżej");
  expect(html("###### Sześć\n\n####### Siedem")).toBe("<h6>Sześć</h6>\n<p>####### Siedem</p>");
  // w pliku Worda wszystkie śródtytuły są jednego stopnia
  const word = docxFiles(chapter("# Raz\n\n### Trzy"), DEFAULT_COMPILE)["word/document.xml"] ?? "";
  expect(word.match(/w:pStyle w:val="Heading3"/g)).toHaveLength(2);

  // wyróżnienia; podkreślnik w środku słowa zostaje znakiem, a wyróżnienie nie przechodzi przez akapit
  expect(html(sample("kursywa"))).toBe("<p>Powiedziała to <em>cicho</em> albo <em>cicho</em>.</p>");
  expect(html(sample("pogrubienie"))).toBe("<p>To było <strong>ważne</strong> albo <strong>ważne</strong>.</p>");
  expect(html(sample("oba"))).toBe("<p>Krzyknął <strong><em>teraz</em></strong>.</p>");
  expect(html("plik stara_wersja_2 leży obok")).toBe("<p>plik stara_wersja_2 leży obok</p>");
  expect(html("*zaczęte\n\nskończone*")).toBe("<p>*zaczęte</p>\n<p>skończone*</p>");

  // cytat i listy
  expect(html(sample("cytat"))).toBe("<blockquote><p>Światło trzeba mieć gotowe<br/>wcześniej niż ciemność.</p></blockquote>");
  expect(html(sample("lista"))).toBe("<ul><li>chleb</li><li>sól</li><li>zapałki</li></ul>");
  expect(html("* raz\n+ dwa")).toBe("<ul><li>raz</li><li>dwa</li></ul>");
  expect(html("- raz\n  - wcięta")).toBe("<ul><li>raz</li><li>wcięta</li></ul>");
  expect(html(sample("lista-numerowana"))).toBe("<ol><li>Wstać.</li><li>Zaparzyć kawę.</li><li>Pisać.</li></ol>");
  expect(compileMarkdown(chapter("3. trzy\n5. pięć\n9) dziewięć"), DEFAULT_COMPILE)).toContain("3. trzy\n5. pięć\n9) dziewięć");
  expect(compileMarkdown(chapter("1. raz\n1. dwa\n1. trzy"), DEFAULT_COMPILE)).toContain("1. raz\n2. dwa\n3. trzy");

  // przerwa między scenami: trzy gwiazdki, łączniki albo podkreślniki; w pliku znak wpisany przy składaniu
  for (const sign of [sample("przerwa"), "---", "___", "* * *"]) expect(parseBlocks(`Przed\n\n${sign}\n\nPo`).map((block) => block.type), sign).toEqual(["paragraph", "break", "paragraph"]);
  expect(compileMarkdown(chapter("Przed\n\n***\n\nPo"), { ...DEFAULT_COMPILE, sceneBreak: "⁂" })).toContain("Przed\n\n⁂\n\nPo");

  // uwaga znika z pliku, przypis dostaje numer i treść pod tekstem, a z odnośnika zostają słowa
  expect(html(sample("uwaga"))).toBe("<p>Lena otworzyła drzwi.</p>");
  expect(compileMarkdown(chapter(sample("przypis").replaceAll("^1", "^kantor")), DEFAULT_COMPILE)).toContain("lutym[^1].\n\n[^1]: Według");
  expect(docxFiles(chapter(sample("przypis")), DEFAULT_COMPILE)["word/footnotes.xml"]).toContain("Według");
  expect(html(sample("odnosnik"))).toBe("<p>To samo miejsce co w\u00a0Latarni.</p>");
  expect(html("Strona [portu](https://example.org/port).")).toBe("<p>Strona portu.</p>");
  expect(parseBlocks(`Zdanie. ![Mapa](skryba:obraz/${"a".repeat(64)})`).map((block) => block.type)).toEqual(["paragraph", "image"]);

  // kod: między grawisami typografia niczego nie zamienia, a grawisy zostają w pliku
  expect(text(typesetBlocks(parseBlocks(sample("kod")))[0])).toBe('Wpisz `git commit -m "dzień 3"` i\u00a0czekaj.');
  expect(text(typesetBlocks(parseBlocks('Poza kodem "cudzysłów" -- i trzy kropki...'))[0])).toBe("Poza kodem „cudzysłów” – i\u00a0trzy kropki…");

  // reszta Markdownu zostaje zwykłym tekstem razem ze znakami
  expect(MARKDOWN_REST).toMatch(/Tabele, przekreślenie, bloki kodu .* i znaczniki HTML/);
  for (const plain of ["| a | b |\n|---|---|\n| 1 | 2 |", "~~skreślone~~", "```\nkod w ramce\n```", "<b>znacznik</b>"]) {
    const blocks = parseBlocks(plain);
    expect(blocks.map((block) => block.type), plain).toEqual(["paragraph"]);
    expect(text(blocks[0]), plain).toBe(plain);
  }
});

test("skrót jest zapisany tak, jak wygląda na klawiaturze autora", () => {
  const redo = ROWS.find((row) => row.id === "redo");
  if (!redo) throw new Error("Brak wiersza „Ponów”");
  const labels = () => ({
    bold: chordLabel("mod+b"),
    redo: fixedOf(redo).map(chordLabel).join(" "),
    search: chordLabel("mod+shift+f"),
    up: chordLabel("alt+arrowup"),
    tool: chordLabel("mod+alt+1"),
    plain: chordLabel("escape"),
  });
  expect(labels()).toEqual({ bold: "Ctrl+B", redo: "Ctrl+Y", search: "Ctrl+Shift+F", up: "Alt+↑", tool: "Ctrl+Alt+1", plain: "Esc" });
  mac();
  expect(labels()).toEqual({ bold: "⌘B", redo: "⇧⌘Z", search: "⇧⌘F", up: "⌥↑", tool: "⌥⌘1", plain: "Esc" });
  // CodeMirror ma „ponów” pod tymi samymi klawiszami, które podaje ściąga
  expect(historyKeymap.some((binding) => binding.key === "Mod-y" && binding.mac === "Mod-Shift-z")).toBe(true);
});

test("ściąga z menu tekstu: Markdown z przykładami złożonymi jak w pliku, skróty z klawiszem tej klawiatury", async () => {
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await openWork(server.backend, "t1");
  expect(sheet()).toBeNull();

  await menu(button("Więcej działań"), "Ściąga Markdownu i skróty");
  await until(() => sheet() !== null, "okno ściągi");
  expect(sheet()?.textContent).toContain("Znaki, które w tekście coś znaczą, i skróty, które działają w Skrybie.");
  // wszystkie wiersze z danych, w ich kolejności
  expect(rows()).toEqual(MARKDOWN.flatMap((group) => group.rows.map((item) => item.id)));
  for (const group of MARKDOWN) expect(sheet()?.textContent).toContain(group.title);

  // przykład stoi dosłownie, a obok to, co z niego wychodzi
  expect(row("naglowek")?.querySelector("pre")?.textContent).toBe("# Na dworcu");
  expect(row("naglowek")?.querySelector(".reading h3")?.textContent).toBe("Na dworcu");
  expect(row("kursywa")?.querySelectorAll(".reading em")).toHaveLength(2);
  expect(row("pogrubienie")?.querySelectorAll(".reading strong")).toHaveLength(2);
  expect(row("oba")?.querySelector(".reading strong em")?.textContent).toBe("teraz");
  expect(row("wiersz")?.querySelectorAll(".reading br")).toHaveLength(1);
  expect(row("akapit")?.querySelectorAll(".reading p")).toHaveLength(2);
  expect(row("cytat")?.querySelector(".reading blockquote")?.textContent).toContain("Światło trzeba mieć gotowe");
  expect([...(row("lista")?.querySelectorAll(".reading ul li") ?? [])].map((item) => item.textContent)).toEqual(["chleb", "sól", "zapałki"]);
  expect(row("lista-numerowana")?.querySelectorAll(".reading ol li")).toHaveLength(3);
  expect(row("przerwa")?.querySelector(".reading .scene")?.textContent).toBe("* * *");
  // kod zostaje znak w znak, razem z grawisami i prostym cudzysłowem
  expect(row("kod")?.querySelector(".reading")?.textContent).toBe('Wpisz `git commit -m "dzień 3"` i\u00a0czekaj.');
  expect(row("naglowek")?.textContent).toContain("W pliku to śródtytuł pod tytułem rozdziału");
  expect(row("przerwa")?.textContent).toContain("znak, który wpisujesz przy składaniu");
  expect(row("uwaga")?.querySelector(".reading")?.textContent).toBe("Lena otworzyła drzwi.");
  expect(row("przypis")?.querySelector(".reading .footnotes li")?.textContent).toContain("Według dziennika portu.");
  expect(row("odnosnik")?.querySelector(".reading")?.textContent).toBe("To samo miejsce co w\u00a0Latarni.");
  expect(sheet()?.textContent).toContain(MARKDOWN_IMAGE);
  expect(sheet()?.textContent).toContain(MARKDOWN_REST);
  // wyróżnienia mają przy sobie skrót, który je wstawia
  expect(keysIn(row("kursywa"))).toEqual(["Ctrl+I"]);
  expect(keysIn(row("pogrubienie"))).toEqual(["Ctrl+B"]);
  expect(keysIn(row("uwaga"))).toEqual(["Ctrl+/"]);
  expect(keysIn(row("cytat"))).toEqual([]);

  await openTab("Skróty klawiszowe");
  await until(() => row("bold") !== null, "lista skrótów");
  expect(rows()).toEqual(shortcutGroups().flatMap((group) => group.rows.map((item) => item.id)));
  for (const group of shortcutGroups()) expect(sheet()?.textContent).toContain(group.title);
  expect(keysIn(row("bold"))).toEqual(["Ctrl+B"]);
  expect(keysIn(row("redo"))).toEqual(["Ctrl+Y"]);
  expect(keysIn(row("line-up"))).toEqual(["Alt+↑"]);
  expect(keysIn(row("search"))).toEqual(["Ctrl+Shift+F", "/"]);
  expect(row("search")?.textContent).toContain("albo");
  expect(row("search")?.textContent).toContain("/ działa, gdy kursor nie stoi w polu do pisania.");
  expect(row("sidebar")?.textContent).toContain("W treści tekstu Ctrl+B należy do polecenia „Pogrubienie”.");
  expect(keysIn(row("tool-history"))).toEqual(["Ctrl+Alt+1"]);
  expect(keysIn(row("home"))).toEqual(["Alt+1"]);
  // polecenia bez skrótu ściąga pomija: wszystkie są w Ustawieniach
  expect(row("details")).toBeNull();
  expect(hasButton("Zmień skróty", sheet() as HTMLElement)).toBe(true);
  expect(sheet()?.textContent).not.toContain("⌘");

  // ściąga niczego nie zmienia: po zamknięciu tekst jest ten sam, a serwer nic nie dostał
  await escape();
  await until(() => sheet() === null, "zamknięcie ściągi");
  expect(shown()).toBe("Lena zamknęła kantor.");
  expect(server.posted).toEqual([]);
});

test("na komputerze Apple ściąga pokazuje ⌘, ⇧ i ⌥ zamiast Ctrl, Shift i Alt", async () => {
  mac();
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await openWork(server.backend, "t1");
  await menu(button("Więcej działań"), "Ściąga Markdownu i skróty");
  await until(() => sheet() !== null, "okno ściągi");
  expect(keysIn(row("kursywa"))).toEqual(["⌘I"]);
  await openTab("Skróty klawiszowe");
  await until(() => row("bold") !== null, "lista skrótów");
  expect(keysIn(row("bold"))).toEqual(["⌘B"]);
  expect(keysIn(row("redo"))).toEqual(["⇧⌘Z"]);
  expect(keysIn(row("line-down"))).toEqual(["⌥↓"]);
  expect(keysIn(row("search"))).toEqual(["⇧⌘F", "/"]);
  expect(keysIn(row("search-ask"))).toEqual(["⌘Enter"]);
  // nawigacja stoi tam na ⌃⌥, bo sam ⌥ z klawiszem wpisuje znak
  expect(keysIn(row("home"))).toEqual(["⌃⌥1"]);
  expect(keysIn(row("new-text"))).toEqual(["⌃⌥N"]);
  expect(keysIn(row("tool-ask"))).toEqual(["⌥⌘5"]);
  expect(keysIn(sheet()).some((label) => /Ctrl|Alt\+|Shift\+/.test(label ?? ""))).toBe(false);
});

test("telefon nie udaje, że ma klawiaturę: skróty czekają na autora, który ją podłączył", async () => {
  touchOnly();
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await openWork(server.backend, "t1");
  await menu(button("Więcej działań"), "Ściąga Markdownu i skróty");
  await until(() => sheet() !== null, "okno ściągi");
  // Markdown jest cały, ale bez klawiszy przy wyróżnieniach
  expect(rows()).toEqual(MARKDOWN.flatMap((group) => group.rows.map((item) => item.id)));
  expect(keysIn(sheet())).toEqual([]);

  await openTab("Skróty klawiszowe");
  await until(() => sheet()?.textContent?.includes("Skróty działają z klawiaturą.") === true, "wyjaśnienie zamiast listy");
  expect(rows()).toEqual([]);
  expect(keysIn(sheet())).toEqual([]);

  await click(button("Pokaż skróty", sheet() as HTMLElement));
  expect(rows()).toEqual(shortcutGroups().flatMap((group) => group.rows.map((item) => item.id)));
  expect(keysIn(row("bold"))).toEqual(["Ctrl+B"]);
  expect(sheet()?.textContent).not.toContain("Skróty działają z klawiaturą.");
  // autor, który poprosił o skróty, widzi je też przy wyróżnieniach
  await openTab("Markdown");
  await until(() => row("kursywa") !== null, "zakładka Markdown");
  expect(keysIn(row("kursywa"))).toEqual(["Ctrl+I"]);
});

test("ta sama ściąga otwiera się z Ustawień → Pisanie i wraca do nich po zamknięciu", async () => {
  const server = fakeServer();
  server.seed(created("t1", "Kantor", "Lena zamknęła kantor.", { shelf: "Szuflada" }));
  await launch(server.backend, "#/ustawienia/pisanie");
  await until(() => page().includes("Skład tekstu"), "ustawienia pisania");
  expect(page()).toContain("Jak zapisać nagłówek, wyróżnienie, listę, cytat i przerwę między scenami");
  expect(sheet()).toBeNull();

  await click(button("Otwórz ściągę"));
  await until(() => sheet() !== null, "okno ściągi");
  expect(row("naglowek")?.querySelector(".reading h3")?.textContent).toBe("Na dworcu");
  await openTab("Skróty klawiszowe");
  await until(() => row("jump") !== null, "lista skrótów");
  expect(keysIn(row("jump"))).toEqual(["Ctrl+K"]);

  await click(button("Zamknij", sheet() as HTMLElement));
  await until(() => sheet() === null, "zamknięcie ściągi");
  // ustawienia zostają otwarte pod spodem
  expect(page()).toContain("Skład tekstu");
  expect(hasButton("Otwórz ściągę")).toBe(true);

  // wyszukiwarka ustawień prowadzi do ściągi po słowie „skróty” i „markdown”
  for (const word of ["skróty", "markdown"]) {
    await type(document.querySelector('input[aria-label="Szukaj w ustawieniach"]'), word);
    const sections = [...document.querySelectorAll('nav[aria-label="Sekcje ustawień"] a, nav[aria-label="Sekcje ustawień"] button')].map((item) => item.textContent?.trim());
    expect(sections, word).toContain("Pisanie");
  }
});

/** Pasek boczny na szerokim ekranie: rozwinięty albo zwinięty do ikon. */
const sidebar = () => document.querySelector('[data-slot="sidebar"][data-state]')?.getAttribute("data-state");
const searchField = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj w bibliotece"]');
const palette = () => document.querySelector('[data-slot="command-input"]');
const currentHit = () => document.querySelector('[data-testid="search-hit"][aria-current="true"], [aria-current="true"] [data-testid="search-hit"], [aria-current="true"][data-testid="search-hit"]');
const findPanel = () => host.querySelector(".cm-search");
/** Otwarte narzędzie obok tekstu, po tytule jego panelu. */
const panel = (title: string) => document.querySelector(`aside[aria-label="${title}"]`);
const cursor = () => view()?.state.selection.main;
const TEXT = "pierwszy wiersz\ndrugi wiersz\ntrzeci wiersz";

/**
 * Sprawdzenie dla każdego skrótu z listy: naciśnięty w aplikacji robi to, co lista obiecuje. Nowy wiersz
 * w `SHORTCUTS` bez sprawdzenia tutaj zatrzymuje test, żeby ściąga nie obiecywała skrótu, którego nie ma.
 */
const PROOFS: Record<string, (server: ReturnType<typeof fakeServer>) => Promise<void>> = {
  bold: async () => {
    await select(0, 8);
    await press("b", { ctrlKey: true });
    expect(shown()).toBe(`**pierwszy** wiersz\ndrugi wiersz\ntrzeci wiersz`);
  },
  undo: async () => {
    // cofa pogrubienie sprzed chwili
    await press("z", { ctrlKey: true });
    expect(shown()).toBe(TEXT);
  },
  redo: async () => {
    await press("y", { ctrlKey: true });
    expect(shown()).toBe(`**pierwszy** wiersz\ndrugi wiersz\ntrzeci wiersz`);
    await press("z", { ctrlKey: true });
    expect(shown()).toBe(TEXT);
  },
  italic: async () => {
    await select(0, 8);
    await press("i", { ctrlKey: true });
    expect(shown()).toBe(`*pierwszy* wiersz\ndrugi wiersz\ntrzeci wiersz`);
    await press("z", { ctrlKey: true });
    expect(shown()).toBe(TEXT);
  },
  note: async () => {
    await select(0, 8);
    await press("/", { ctrlKey: true });
    expect(shown()).toBe(`%% pierwszy %% wiersz\ndrugi wiersz\ntrzeci wiersz`);
    // drugie naciśnięcie zdejmuje znaczniki
    await press("/", { ctrlKey: true });
    expect(shown()).toBe(TEXT);
  },
  follow: async () => {
    const noted = `pierwszy[^1] wiersz\ndrugi wiersz\ntrzeci wiersz\n\n[^1]: przypis`;
    await act(async () => view()?.dispatch({ changes: { from: 0, to: TEXT.length, insert: noted } }));
    await select(10);
    await keydown(view()?.contentDOM, { key: "Enter", altKey: true });
    expect(cursor()?.head).toBe(noted.length);
    // z początku przypisu wraca się za jego odsyłacz
    await select(noted.lastIndexOf("[^1]") + 2);
    await keydown(view()?.contentDOM, { key: "Enter", altKey: true });
    expect(cursor()?.head).toBe("pierwszy[^1]".length);
    await act(async () => view()?.dispatch({ changes: { from: 0, to: noted.length, insert: TEXT } }));
    expect(shown()).toBe(TEXT);
  },
  "select-all": async () => {
    await select(3);
    await press("a", { ctrlKey: true });
    expect([cursor()?.from, cursor()?.to]).toEqual([0, TEXT.length]);
  },
  "line-up": async () => {
    await select(TEXT.indexOf("drugi") + 2);
    await keydown(view()?.contentDOM, { key: "ArrowUp", altKey: true });
    expect(shown()).toBe("drugi wiersz\npierwszy wiersz\ntrzeci wiersz");
  },
  "line-down": async () => {
    // kursor został w przesuniętym wierszu
    await keydown(view()?.contentDOM, { key: "ArrowDown", altKey: true });
    expect(shown()).toBe(TEXT);
  },
  save: async (server) => {
    const before = server.history("t1").length;
    await act(async () => view()?.dispatch({ changes: { from: TEXT.length, insert: " i koniec" }, userEvent: "input.type" }));
    const event = await keydown(window, { key: "s", ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    await until(() => page().includes("Zapisano wersję."), "komunikat o zapisanej wersji");
    await settled();
    expect(server.history("t1").length).toBe(before + 1);
    expect(server.history("t1").at(-1)?.text).toBe(`${TEXT} i koniec`);
    await act(async () => view()?.dispatch({ changes: { from: TEXT.length, to: TEXT.length + " i koniec".length } }));
    expect(shown()).toBe(TEXT);
  },
  "revert-smart": async () => {
    await select(TEXT.length);
    await key(" ");
    await key('"');
    expect(shown()).toBe(`${TEXT} „`);
    await press("Backspace");
    expect(shown()).toBe(`${TEXT} "`);
    await act(async () => view()?.dispatch({ changes: { from: TEXT.length, to: TEXT.length + 2 } }));
    expect(shown()).toBe(TEXT);
  },
  "leave-focus": async () => {
    await menu(button("Więcej działań"), "Tryb skupienia");
    await until(() => hasButton("Wyjdź ze skupienia"), "tryb skupienia");
    await keydown(window, { key: "Escape" });
    await until(() => !hasButton("Wyjdź ze skupienia"), "wyjście z trybu skupienia");
  },
  focus: async () => {
    expect(hasButton("Wyjdź ze skupienia")).toBe(false);
    await keydown(window, { key: "f", ctrlKey: true, altKey: true });
    await until(() => hasButton("Wyjdź ze skupienia"), "tryb skupienia ze skrótu");
    // drugie naciśnięcie z niego wychodzi
    await keydown(window, { key: "f", ctrlKey: true, altKey: true });
    await until(() => !hasButton("Wyjdź ze skupienia"), "wyjście z trybu skupienia skrótem");
  },
  reading: async () => {
    await keydown(window, { key: "r", ctrlKey: true, altKey: true });
    await until(() => hasButton("Wróć do pisania"), "widok do czytania");
    expect(document.querySelector('[aria-label="Tekst do czytania"]')?.textContent).toContain("pierwszy wiersz");
    // ten sam skrót zamyka widok, choć widok jest oknem
    await keydown(window, { key: "r", ctrlKey: true, altKey: true });
    await until(() => !hasButton("Wróć do pisania"), "zamknięcie widoku do czytania");
  },
  dictate: async () => {
    await keydown(window, { key: "D", ctrlKey: true, shiftKey: true });
    await until(() => dialog()?.textContent?.includes("Dyktuj do tekstu") === true, "okno dyktowania");
    await click(button("Zamknij", dialog()));
    await until(() => !page().includes("Dyktuj do tekstu"), "zamknięte okno dyktowania");
  },
  ...Object.fromEntries(
    (
      [
        ["tool-history", "1", "Historia", "Historia zmian"],
        ["tool-proofread", "2", "Korekta", "Korekta"],
        ["tool-dictionary", "3", "Słownik", "Słownik"],
        ["tool-coherence", "4", "Spójność", "Sens i spójność"],
        ["tool-ask", "5", "Zapytaj", "Zapytaj o tekst"],
        ["tool-style", "6", "Styl", "Styl"],
        ["tool-beside", "7", "Obok", "Tekst obok"],
        ["tool-source", "9", "Źródło", "Źródło"],
      ] as const
    ).map(([id, digit, name, title]) => [
      id,
      async () => {
        expect(panel(title)).toBeNull();
        await keydown(window, { key: digit, ctrlKey: true, altKey: true });
        await until(() => panel(title) !== null, `narzędzie „${name}”`);
        expect(button(name).getAttribute("aria-pressed")).toBe("true");
        // drugie naciśnięcie zamyka narzędzie
        await keydown(window, { key: digit, ctrlKey: true, altKey: true });
        await until(() => panel(title) === null, `zamknięcie narzędzia „${name}”`);
      },
    ]),
  ),
  "tool-notes": async () => {
    // tekst bez uwagi nie ma tego narzędzia i skrót mówi o tym, zamiast milczeć
    await keydown(window, { key: "8", ctrlKey: true, altKey: true });
    await until(() => page().includes("Narzędzia „Uwagi” nie ma przy tym tekście."), "komunikat o braku narzędzia");
    expect(panel("Uwagi w tekście")).toBeNull();
    await act(async () => view()?.dispatch({ changes: { from: TEXT.length, insert: " %% sprawdzić %%" } }));
    await until(() => hasButton("Uwagi"), "narzędzie Uwagi w pasku");
    await keydown(window, { key: "8", ctrlKey: true, altKey: true });
    await until(() => panel("Uwagi w tekście") !== null, "narzędzie „Uwagi”");
    await keydown(window, { key: "8", ctrlKey: true, altKey: true });
    await until(() => panel("Uwagi w tekście") === null, "zamknięcie narzędzia „Uwagi”");
    await act(async () => view()?.dispatch({ changes: { from: TEXT.length, to: view()?.state.doc.length ?? TEXT.length } }));
    expect(shown()).toBe(TEXT);
  },
  capture: async () => {
    await keydown(window, { key: "j", ctrlKey: true });
    await until(() => dialog()?.textContent?.includes("Nowy zapisek") === true, "okno zapisku");
    await click(button("Zamknij", dialog()));
    await until(() => !document.querySelector('[role="dialog"]'), "zamknięte okno zapisku");
  },
  find: async () => {
    expect(findPanel()).toBeNull();
    await select(0);
    await press("f", { ctrlKey: true });
    await until(() => findPanel() !== null, "pasek „znajdź i zamień”");
  },
  "find-next": async () => {
    const field = findPanel()?.querySelector<HTMLInputElement>("input[name=search]");
    if (!field) throw new Error("Brak pola „Znajdź”");
    await act(async () => {
      field.value = "wiersz";
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await keydown(field, { key: "g", ctrlKey: true });
    expect([cursor()?.from, cursor()?.to]).toEqual([9, 15]);
    await keydown(field, { key: "g", ctrlKey: true });
    expect(cursor()?.from).toBe(TEXT.indexOf("wiersz", 16));
  },
  "find-previous": async () => {
    const field = findPanel()?.querySelector<HTMLInputElement>("input[name=search]");
    await keydown(field, { key: "G", keyCode: 71, ctrlKey: true, shiftKey: true });
    expect([cursor()?.from, cursor()?.to]).toEqual([9, 15]);
  },
  "find-close": async () => {
    await keydown(findPanel()?.querySelector("input[name=search]"), { key: "Escape" });
    await until(() => findPanel() === null, "zamknięcie paska");
    expect(shown()).toBe(TEXT);
  },
  jump: async () => {
    expect(palette()).toBeNull();
    await keydown(window, { key: "k", ctrlKey: true });
    await until(() => palette() !== null, "szybkie przejście");
    await escape();
    await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  },
  search: async () => {
    await keydown(window, { key: "f", ctrlKey: true, shiftKey: true });
    await until(() => searchField() !== null, "okno wyszukiwania");
    await escape();
    await until(() => searchField() === null, "zamknięcie wyszukiwania");
    // ukośnik, gdy kursor nie stoi w polu do pisania
    await keydown(window, { key: "/" });
    await until(() => searchField() !== null, "okno wyszukiwania po ukośniku");
    await escape();
    await until(() => searchField() === null, "zamknięcie wyszukiwania");
  },
  sidebar: async () => {
    expect(sidebar()).toBe("expanded");
    await keydown(window, { key: "b", ctrlKey: true });
    expect(sidebar()).toBe("collapsed");
    await keydown(window, { key: "b", ctrlKey: true });
    expect(sidebar()).toBe("expanded");
    // w treści tekstu ten sam skrót pogrubia i paska nie rusza
    await select(0, 8);
    await press("b", { ctrlKey: true });
    expect(shown().startsWith("**pierwszy**")).toBe(true);
    expect(sidebar()).toBe("expanded");
    await press("z", { ctrlKey: true });
    expect(shown()).toBe(TEXT);
  },
  "search-pick": async () => {
    await keydown(window, { key: "f", ctrlKey: true, shiftKey: true });
    await until(() => searchField() !== null, "okno wyszukiwania");
    await type(searchField(), "latarnia");
    await until(() => document.querySelectorAll('[data-testid="search-hit"]').length === 2, "dwa wyniki");
    const first = currentHit()?.textContent;
    await keydown(searchField(), { key: "ArrowDown" });
    const second = currentHit()?.textContent;
    expect(second).not.toBe(first);
    await keydown(searchField(), { key: "ArrowUp" });
    expect(currentHit()?.textContent).toBe(first);
    await keydown(searchField(), { key: "ArrowDown" });
    expect(currentHit()?.textContent).toBe(second);
  },
  "search-ask": async (server) => {
    const ask = (server.backend as unknown as { askLibrary: ReturnType<typeof vi.fn> }).askLibrary;
    expect(ask).not.toHaveBeenCalled();
    await keydown(searchField(), { key: "Enter", ctrlKey: true });
    await until(() => page().includes("Latarnia stoi w dwóch tekstach."), "odpowiedź Claude");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]?.[0]).toBe("latarnia");
  },
  "search-open": async () => {
    const opened = currentHit()?.textContent ?? "";
    await keydown(searchField(), { key: "Enter" });
    await until(() => searchField() === null && view() !== null, "otwarty tekst z wyników");
    expect(opened).toContain(document.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]')?.value ?? "brak tytułu");
  },
};

/**
 * Przejścia zmieniają widok, więc stoją na końcu: po nich edytora z tekstem próby już nie ma.
 */
const at = () => location.hash;
const LEAVING: Record<string, (server: ReturnType<typeof fakeServer>) => Promise<void>> = {
  "new-text": async (server) => {
    // z tekstu w teczce: nowy tekst w tej samej teczce, od razu otwarty
    const before = Object.keys(server.library().works).length;
    await keydown(window, { key: "n", altKey: true });
    await until(() => Object.keys(sync.getState().library.works).length === before + 1 && view() !== null && shown() === "", "nowy, pusty tekst");
    const id = decodeURIComponent(at().replace("#/w/", ""));
    expect(sync.getState().library.works[id]).toMatchObject({ shelf: "Szuflada", text: "" });
  },
  previous: async () => {
    await visit("#/w/k2");
    await until(() => shown() === "Drugi rozdział.", "drugi rozdział");
    await keydown(window, { key: "PageUp", altKey: true });
    await until(() => shown() === "Pierwszy rozdział.", "poprzedni rozdział");
    expect(at()).toBe("#/w/k1");
  },
  next: async () => {
    await keydown(window, { key: "PageDown", altKey: true });
    await until(() => shown() === "Drugi rozdział.", "następny rozdział");
    expect(at()).toBe("#/w/k2");
    // za ostatnim rozdziałem nie ma dokąd iść: skrót nic nie psuje
    await keydown(window, { key: "PageDown", altKey: true });
    expect(at()).toBe("#/w/k2");
  },
  home: async () => {
    await keydown(window, { key: "1", altKey: true });
    await until(() => at() === "#/", "strona Dziś");
  },
  writing: async () => {
    await keydown(window, { key: "2", altKey: true });
    await until(() => at() === "#/pisanie", "widok Pisanie");
  },
  journal: async () => {
    await keydown(window, { key: "3", altKey: true });
    await until(() => at() === "#/dziennik", "widok Dziennik");
  },
  inbox: async () => {
    await keydown(window, { key: "4", altKey: true });
    await until(() => at() === "#/zebrane", "Zebrane");
  },
  stats: async () => {
    await keydown(window, { key: "5", altKey: true });
    await until(() => at() === "#/statystyki", "statystyki");
    await escape();
    await until(() => at() === "#/zebrane", "zamknięte statystyki");
  },
  settings: async () => {
    await keydown(window, { key: ",", ctrlKey: true });
    await until(() => at() === "#/ustawienia", "ustawienia");
    // z Ustawień da się wyjść skrótem przejścia: to okno, z którego się wychodzi, nie formularz
    await keydown(window, { key: "1", altKey: true });
    await until(() => at() === "#/", "strona Dziś z Ustawień");
  },
};

/** Skróty, których jsdom nie umie pokazać, bo nie liczy układu strony; każdy ma wskazane sprawdzenie w przeglądarce. */
const ELSEWHERE: Record<string, string> = {
  reorder: "scena fiszek w .agents/skills/skryba-visual-check/scripts/phone/scenes.mjs przestawia rozdział Spacją i strzałkami",
};

test("każdy skrót z listy naciśnięty w aplikacji robi to, co lista obiecuje", async () => {
  const listed = shortcutGroups().flatMap((group) => group.rows.map((item) => item.id));
  expect(listed.filter((id) => !(id in PROOFS) && !(id in LEAVING) && !(id in ELSEWHERE)), "skróty bez sprawdzenia").toEqual([]);
  expect([...Object.keys(PROOFS), ...Object.keys(LEAVING)].filter((id) => !listed.includes(id)), "sprawdzenia bez skrótu na liście").toEqual([]);

  const server = fakeServer({ claude: true, transcription: true });
  (server.backend as unknown as { askLibrary: unknown }).askLibrary = vi.fn(async () => ({ answer: "Latarnia stoi w dwóch tekstach.", sources: [], queries: ["latarnia"] }));
  server.seed(
    created("t1", "Próba skrótów", TEXT, { shelf: "Szuflada" }),
    created("t2", "Rozewie", "Latarnia nad morzem świeci co noc.", { shelf: "Szuflada" }),
    created("t3", "Stopnie", "Stara latarnia ma dwieście stopni.", { shelf: "Szuflada" }),
    draft("shelf.set", { shelf: "Szuflada", kind: "collection" }),
    // dwa rozdziały książki dla skrótów „poprzedni” i „następny”
    created("k1", "Pierwszy", "Pierwszy rozdział.", { shelf: "Powieść" }, "2026-03-02T10:00:00.000Z"),
    created("k2", "Drugi", "Drugi rozdział.", { shelf: "Powieść" }, "2026-03-03T10:00:00.000Z"),
    draft("shelf.set", { shelf: "Powieść", kind: "book", outline: [{ work: "k1" }, { work: "k2" }] }),
    // kartka odłożona do tekstu próby: ma narzędzie „Źródło”
    draft("capture.added", { captureId: "kartka", kind: "photo", text: "", blobs: [{ sha: "a".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }] }),
    draft("capture.filed", { captureId: "kartka", workId: "t1" }),
  );
  await openWork(server.backend, "t1");
  // Kolejność ma znaczenie tam, gdzie jeden skrót odwraca drugi (cofnij po pogrubieniu, wiersz w dół po wierszu w górę).
  const order = [
    ...["bold", "undo", "redo", "italic", "note", "follow", "select-all", "line-up", "line-down", "save", "revert-smart", "leave-focus", "focus", "reading", "dictate"],
    ...["tool-history", "tool-proofread", "tool-dictionary", "tool-coherence", "tool-ask", "tool-style", "tool-beside", "tool-notes", "tool-source", "capture"],
    ...["find", "find-next", "find-previous", "find-close", "jump", "search", "sidebar", "search-pick", "search-ask", "search-open"],
    ...["new-text", "previous", "next", "home", "writing", "journal", "inbox", "stats", "settings"],
  ];
  expect([...order].sort()).toEqual([...Object.keys(PROOFS), ...Object.keys(LEAVING)].sort());
  for (const id of order) {
    try {
      await (PROOFS[id] ?? LEAVING[id])?.(server);
    } catch (error) {
      throw new Error(`Skrót „${id}”: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}, 60_000);

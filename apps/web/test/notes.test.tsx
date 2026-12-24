import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEFAULT_COMPILE, compileHtml, countWords, manuscript, shelfViews } from "@skryba/core";
import { setPrefs } from "../src/lib/prefs.ts";
import { bookSource, collectionSource, incipitOf, journalSource } from "../src/views/Compile.tsx";
import { button, click, created, draft, fakeServer, hasButton, host, key, launch, menu, openWork, page, press, select, settled, shown, shutdown, until, view, visit } from "./harness.tsx";

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Przeglądarka zapisałaby plik na dysku autora; test sprawdza, co do niej trafiło.
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const FIRST = "%% o której? %%";
const WHOLE = "%% Sprawdzić, czy latarnię zapalano ręcznie. %%";
const TEXT = ["# Latarnia", "", `Latarnik wstał ${FIRST} przed świtem i zszedł na brzeg.`, "", WHOLE, "", "Mgła przyszła później. Zostało 50%% zapasów."].join("\n");

const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const panel = () => host.querySelector('aside[aria-label="Uwagi w tekście"]') as HTMLElement | null;
const listed = () => [...(panel()?.querySelectorAll("ol li button") ?? [])].map((item) => [...item.querySelectorAll("span")].map((part) => part.textContent));
const marked = () => [...host.querySelectorAll(".cm-note")].map((mark) => mark.textContent);
const bar = () => host.querySelector('[role="toolbar"][aria-label="Formatowanie"]') as HTMLElement;
const counts = () => host.querySelector('[data-testid="counts"]')?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const selected = () => {
  const range = view()?.state.selection.main;
  return range ? shown().slice(range.from, range.to) : "";
};
const screen = (narrow: boolean) => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: narrow && query === "(max-width: 1279px)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const replace = (from: number, to: number, insert: string) => act(async () => view()?.dispatch({ changes: { from, to, insert }, userEvent: "input.type" }));

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
const textOf = async (index: number) => strFromU8(await bytesOf(saved[index]?.data as Blob));

async function open(text = TEXT) {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", text));
  await openWork(server.backend, "a");
  return server;
}

test("uwaga na marginesie jest w edytorze wyróżniona, a znacznik bez zamknięcia zostaje zwykłym tekstem", async () => {
  await open();
  expect(marked()).toEqual([FIRST, WHOLE]);
  // Wiersz, który jest uwagą cały, ma własny znak na marginesie; uwaga w zdaniu go nie ma.
  expect([...host.querySelectorAll(".cm-note-line")].map((line) => line.textContent)).toEqual([WHOLE]);
  // Same znaczniki schodzą na drugi plan, treść uwagi zostaje czytelna.
  expect([...host.querySelectorAll(".cm-note .cm-note-mark")].map((mark) => mark.textContent)).toEqual(["%%", "%%", "%%", "%%"]);
  // „50%% zapasów” nie ma zamknięcia: nie jest uwagą i niczego po sobie nie chowa.
  expect(host.querySelector(".cm-content")?.textContent).toContain("Zostało 50%% zapasów.");
  // Stopka liczy wszystko, co autor napisał, razem z uwagami.
  expect(countWords(TEXT)).toBe(22);
  expect(counts()).toMatch(/^22 słowa · /);
});

test("narzędzie „Uwagi” pokazuje listę i prowadzi od uwagi do uwagi", async () => {
  await open();
  screen(false);
  await click(button("Uwagi"));
  await until(() => panel() !== null, "panel uwag");
  expect(panel()?.querySelector('[data-testid="notes-count"]')?.textContent).toContain("2 uwagi na marginesie");
  expect(listed()).toEqual([
    ["o której?", "przy: Latarnik wstał przed świtem i zszedł na brzeg."],
    ["Sprawdzić, czy latarnię zapalano ręcznie.", "osobny akapit"],
  ]);

  await click(button(/^o której\?/, panel() as HTMLElement));
  expect(selected()).toBe(FIRST);
  expect(panel()?.querySelector('[aria-current="true"]')?.textContent).toContain("o której?");
  // Strzałki idą po kolei i zawijają się na końcach listy.
  await click(button("Następna uwaga"));
  expect(selected()).toBe(WHOLE);
  await click(button("Następna uwaga"));
  expect(selected()).toBe(FIRST);
  await click(button("Poprzednia uwaga"));
  expect(selected()).toBe(WHOLE);
  // Na szerokim ekranie panel zostaje obok tekstu.
  expect(panel()).not.toBeNull();
});

test("na wąskim ekranie panel uwag ustępuje tekstowi po wskazaniu uwagi", async () => {
  await open();
  screen(true);
  await click(button("Uwagi"));
  await until(() => panel() !== null, "panel uwag");
  await click(button(/^Sprawdzić, czy latarnię/, panel() as HTMLElement));
  expect(panel()).toBeNull();
  expect(selected()).toBe(WHOLE);
});

test("narzędzie „Uwagi” jest tylko przy tekście z uwagami: pojawia się z pierwszą i znika po ostatniej", async () => {
  await open("Latarnik liczył fale.");
  screen(false);
  expect(hasButton("Uwagi")).toBe(false);
  expect(marked()).toEqual([]);

  // Przycisk paska wstawia pustą uwagę z kursorem w środku; pisanie ją wypełnia.
  await select(9);
  await click(button("Uwaga na marginesie", bar()));
  expect(shown()).toBe("Latarnik %%  %% liczył fale.");
  for (const char of "ile fal?") await key(char);
  expect(shown()).toBe("Latarnik %% ile fal? %% liczył fale.");
  expect(marked()).toEqual(["%% ile fal? %%"]);
  await until(() => hasButton("Uwagi"), "narzędzie uwag");

  await click(button("Uwagi"));
  await until(() => listed().length === 1, "uwaga na liście");
  expect(panel()?.textContent).toContain("1 uwaga na marginesie");
  // Skrót w uwadze zdejmuje znaczniki: zostaje sama treść, a lista pustoszeje.
  await press("/", { ctrlKey: true });
  expect(shown()).toBe("Latarnik ile fal? liczył fale.");
  await until(() => listed().length === 0, "pusta lista uwag");
  expect(panel()?.textContent).toContain("W tym tekście nie ma uwag.");
  // Dopóki panel jest otwarty, narzędzie zostaje w pasku; znika razem z nim.
  expect(hasButton("Uwagi")).toBe(true);
  await click(button("Zamknij panel", panel() as HTMLElement));
  expect(hasButton("Uwagi")).toBe(false);
});

test("skrót i przycisk w panelu robią uwagę z zaznaczenia, a cofnięcie oddaje tekst", async () => {
  const server = await open("Latarnik liczył fale.\nZapisywał je w zeszycie.");
  screen(false);
  await select(9, 20);
  await press("/", { ctrlKey: true });
  expect(shown()).toBe("Latarnik %% liczył fale %%.\nZapisywał je w zeszycie.");
  expect(selected()).toBe("%% liczył fale %%");
  // Zaznaczenie przez dwa wiersze: każdy wiersz dostaje własną uwagę.
  await press("/", { ctrlKey: true });
  expect(shown()).toBe("Latarnik liczył fale.\nZapisywał je w zeszycie.");
  await select(0, shown().length);
  await press("/", { ctrlKey: true });
  expect(shown()).toBe("%% Latarnik liczył fale. %%\n%% Zapisywał je w zeszycie. %%");
  expect(marked()).toHaveLength(2);

  await click(button("Uwagi"));
  await until(() => listed().length === 2, "dwie uwagi na liście");
  await select(shown().length);
  await click(button(/^Dodaj uwagę w miejscu kursora/, panel() as HTMLElement));
  expect(shown()).toBe("%% Latarnik liczył fale. %%\n%% Zapisywał je w zeszycie. %% %%  %%");
  await click(button("Cofnij", bar()));
  expect(shown()).toBe("%% Latarnik liczył fale. %%\n%% Zapisywał je w zeszycie. %%");
  // Uwagi zapisują się razem z tekstem, znak w znak.
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await settled();
  expect(server.library().works.a?.text).toBe("%% Latarnik liczył fale. %%\n%% Zapisywał je w zeszycie. %%");
});

test("typografia przy pisaniu omija uwagę i wraca za nią", async () => {
  setPrefs({ typography: true });
  await open("Tekst %% uwaga  %% i dalej ");
  await select(15);
  await key('"');
  await key("-");
  await key("-");
  for (const char of "...") await key(char);
  expect(shown()).toBe('Tekst %% uwaga "--... %% i dalej ');
  await select(shown().length);
  await key('"');
  for (const char of "...") await key(char);
  expect(shown()).toBe('Tekst %% uwaga "--... %% i dalej „…');
});

test("okno pobierania liczy słowa bez uwag i mówi, ile ich zostaje w edytorze; Markdown tekstu je zachowuje", async () => {
  await open();
  await menu(more(), "Pobierz jako plik");
  // Dwadzieścia dwa słowa w edytorze, z czego siedem w uwagach: do pliku idzie piętnaście.
  expect(dialog().textContent).toContain("Podgląd · 15 słów");
  expect(dialog().querySelector('[data-testid="compile-notes"]')?.textContent).toBe("2 uwagi na marginesie zostają w edytorze: do pliku nie trafiają i nie liczą się do słów.");
  const preview = dialog().querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  // Po uwadze w zdaniu nie zostaje podwójny odstęp, a po uwadze na cały akapit pusty akapit.
  expect(preview).toContain("<p>Latarnik wstał przed świtem i\u00A0zszedł na brzeg.</p>\n<p>Mgła przyszła później. Zostało 50%% zapasów.</p>");
  expect(preview).not.toMatch(/o której|zapalano/);

  await click(button("Markdown", dialog()));
  expect(await textOf(0)).toBe(`# Latarnia\n\n${TEXT}\n`);
  expect(dialog().textContent).toContain("bez poprawek typograficznych i razem z uwagami na marginesie.");

  await click(button("HTML", dialog()));
  expect(await textOf(1)).not.toMatch(/o której|zapalano/);
  await click(button("Word (DOCX)", dialog()));
  const body = strFromU8(unzipSync(await bytesOf(saved[2]?.data as Blob))["word/document.xml"] as Uint8Array);
  expect(body).toContain("Latarnik wstał przed świtem i\u00A0zszedł na brzeg.");
  expect(body).not.toMatch(/o której|zapalano|<w:t xml:space="preserve"><\/w:t>/);
  await click(button("EPUB", dialog()));
  const chapter = strFromU8(unzipSync(await bytesOf(saved[3]?.data as Blob))["OEBPS/s001.xhtml"] as Uint8Array);
  expect(chapter).toContain("<p>Latarnik wstał przed świtem i\u00A0zszedł na brzeg.</p>");
  expect(chapter).not.toMatch(/o której|zapalano|<p><\/p>/);
});

test("okno pobierania odmienia liczbę uwag, a tekst z samych uwag nie ma czego oddać do pliku", async () => {
  const server = fakeServer();
  const notes = (count: number) => `Tekst.${" %% uwaga %%".repeat(count)}`;
  server.seed(created("n1", "Jedna", notes(1)), created("n5", "Pięć", notes(5)), created("n22", "Dwadzieścia dwie", notes(22)), created("n0", "Same uwagi", "%% pomysł %%\n\n- %% drugi %%"));
  await openWork(server.backend, "n1");
  const note = async () => {
    await menu(more(), "Pobierz jako plik");
    const text = dialog().querySelector('[data-testid="compile-notes"]')?.textContent ?? dialog().textContent ?? "";
    await click(button(/^(Close|Zamknij)$/, dialog()));
    return text;
  };
  expect(await note()).toBe("1 uwaga na marginesie zostaje w edytorze: do pliku nie trafia i nie liczy się do słów.");
  await visit("#/w/n5");
  await until(() => shown().startsWith("Tekst. %% uwaga %% %% uwaga %% %% uwaga %% %% uwaga %% %% uwaga %%") && shown().length === notes(5).length, "tekst z pięcioma uwagami");
  expect(await note()).toBe("5 uwag na marginesie zostaje w edytorze: do pliku nie trafia i nie liczy się do słów.");
  await visit("#/w/n22");
  await until(() => shown().length === notes(22).length, "tekst z dwudziestoma dwiema uwagami");
  expect(await note()).toBe("22 uwagi na marginesie zostają w edytorze: do pliku nie trafiają i nie liczą się do słów.");

  await visit("#/w/n0");
  await until(() => shown().startsWith("%% pomysł %%"), "tekst z samych uwag");
  const empty = await note();
  expect(empty).toContain("W tym tekście są same uwagi na marginesie, a one do pliku nie trafiają.");
  expect(empty).not.toContain("EPUB");
});

test("składanie książki, dziennika i teczki pomija tekst z samych uwag i bierze początek tekstu zza uwagi", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    created("c1", "Mgła", "Rano była mgła. %% rozwinąć %%", { shelf: "Latarnia" }),
    created("c2", "Sztorm", "%% cały rozdział do napisania %%\n\n## %% plan %%", { shelf: "Latarnia" }),
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "", "%% zapisać rano %%", { shelf: "Sennik", date: "2024-05-12" }),
    created("d2", "", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-13" }),
    draft("shelf.set", { shelf: "Szkice", kind: "collection" }),
    created("s1", "", "%% bez tytułu, z uwagą na początku %%\nSzedł brzegiem %% którym? %% morza i liczył fale.", { shelf: "Szkice" }),
    created("s2", "", "%% sama uwaga %%", { shelf: "Szkice" }),
  );
  const shelves = shelfViews(server.library());
  const shelf = (name: string) => shelves.find((view) => view.name === name) as (typeof shelves)[number];
  const book = bookSource(shelf("Latarnia"), manuscript(server.library(), "Latarnia"));
  expect(book.chapters.map((chapter) => chapter.title)).toEqual(["Mgła"]);
  expect(compileHtml(book, { ...DEFAULT_COMPILE, typography: false })).toContain("<p>Rano była mgła.</p>");
  expect(journalSource(shelf("Sennik"), { from: "", to: "", group: "none", details: true }).chapters.map((chapter) => chapter.text)).toEqual(["Śniło mi się morze."]);
  expect(collectionSource(shelf("Szkice"), "title").chapters.map((chapter) => chapter.incipit)).toEqual(["Szedł brzegiem morza i liczył fale…"]);
  expect(incipitOf("%% uwaga %%\n\n%% druga %%")).toBe("");

  // „Całość” książki: uwagi nie ma w czytaniu, a rozdział z samych uwag mówi o sobie wprost.
  await launch(server.backend, `#/z/${encodeURIComponent("Latarnia")}`);
  await click(button("Całość"));
  await until(() => page().includes("Rano była mgła."), "książka do czytania");
  const reading = host.querySelector("article.reading")?.textContent ?? "";
  expect(reading).toContain("Rano była mgła.");
  expect(reading).not.toMatch(/rozwinąć|do napisania|plan/);
  expect(reading).toContain("W tym rozdziale są na razie same uwagi na marginesie.");
});

test("uwaga zmieniona na innym urządzeniu przychodzi do edytora i na listę", async () => {
  const server = await open();
  screen(false);
  await click(button("Uwagi"));
  await until(() => listed().length === 2, "dwie uwagi");
  const next = TEXT.replace(WHOLE, "Zwykły akapit.");
  await server.remote(draft("work.revised", { workId: "a", revisionId: "r2", baseRevisionId: "r-a", text: next, origin: "editor" }, "telefon"));
  await until(() => shown() === next, "wersja z telefonu w edytorze");
  await until(() => listed().length === 1, "jedna uwaga na liście");
  expect(marked()).toEqual([FIRST]);
  // Autor skreśla ostatnią uwagę: lista to widzi, choć nikt jej nie odświeżał.
  const at = next.indexOf(FIRST);
  await replace(at, at + FIRST.length + 1, "");
  await until(() => listed().length === 0, "lista bez uwag");
  expect(marked()).toEqual([]);
});

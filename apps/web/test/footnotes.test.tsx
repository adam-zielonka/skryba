import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { countWords } from "@skryba/core";
import { zip } from "../src/lib/files.ts";
import { button, click, created, draft, fakeServer, host, key, launch, menu, openWork, page, select, settled, shown, shutdown, until, view, visit } from "./harness.tsx";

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

const TEXT = ["Latarnik liczył stopnie[^stopnie] i mewy[^1].", "", "[^1]: Mew było zawsze mniej.", "", "[^stopnie]: Dwieście trzy,", "licząc próg."].join("\n");

const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const bar = () => host.querySelector('[role="toolbar"][aria-label="Formatowanie"]') as HTMLElement;
const counts = () => host.querySelector('[data-testid="counts"]')?.textContent?.replace(/\s+/g, " ").trim() ?? "";
/** Znaczniki przypisów w edytorze: napis, czy jest w porządku, i podpowiedź. */
const marks = () => [...host.querySelectorAll<HTMLElement>(".cm-fn")].map((mark) => [mark.textContent, mark.classList.contains("cm-fn-bad") ? "źle" : "dobrze", mark.title]);
const badges = () => [...host.querySelectorAll(".cm-fn-badge")].map((badge) => badge.textContent);
const noteLines = () => [...host.querySelectorAll(".cm-fn-line")].map((line) => line.textContent);
const cursor = () => view()?.state.selection.main.head ?? -1;

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
const textOf = async (index: number) => strFromU8(await bytesOf(saved[index]?.data as Blob));
const partOf = async (index: number, name: string) => strFromU8(unzipSync(await bytesOf(saved[index]?.data as Blob))[name] as Uint8Array);

async function open(text = TEXT) {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", text));
  await openWork(server.backend, "a");
  return server;
}

test("edytor pokazuje odsyłacz i treść przypisu, a numer w podpowiedzi jest tym z pliku", async () => {
  await open();
  // Numer daje kolejność odsyłaczy: „stopnie” pada pierwsze, choć jego treść stoi niżej.
  expect(marks()).toEqual([
    ["[^stopnie]", "dobrze", "Przypis 1 w złożonym pliku"],
    ["[^1]", "dobrze", "Przypis 2 w złożonym pliku"],
    ["[^1]:", "dobrze", "Przypis 2 w złożonym pliku"],
    ["[^stopnie]:", "dobrze", "Przypis 1 w złożonym pliku"],
  ]);
  expect(badges()).toEqual([]);
  // Treść przypisu to cały akapit, razem z dalszym wierszem.
  expect(noteLines()).toEqual(["[^1]: Mew było zawsze mniej.", "[^stopnie]: Dwieście trzy,", "licząc próg."]);
  // Stopka liczy wszystko, co autor napisał, razem ze znacznikami.
  expect(counts()).toMatch(new RegExp(`^${countWords(TEXT)} słów · `));
});

test("edytor mówi słowami, co jest nie tak: odsyłacz bez treści, treść bez odsyłacza, powtórzona etykieta, odsyłacz w przypisie", async () => {
  const text = ["Zdanie[^jest] i drugie[^brak], a w kodzie `[^kod]`.", "", "[^jest]: Pierwsza treść z odsyłaczem[^sierota].", "", "[^jest]: Druga treść tej samej etykiety.", "", "[^sierota]: Nikt się do niej nie odwołuje."].join("\n");
  await open(text);
  expect(marks()).toEqual([
    ["[^jest]", "dobrze", "Przypis 1 w złożonym pliku"],
    ["[^brak]", "źle", ""],
    ["[^jest]:", "dobrze", "Przypis 1 w złożonym pliku"],
    ["[^sierota]", "źle", ""],
    ["[^jest]:", "źle", ""],
    ["[^sierota]:", "źle", ""],
  ]);
  expect(badges()).toEqual(["brak treści przypisu", "odsyłacz w przypisie nie działa", "ta etykieta ma już przypis", "bez odsyłacza w tekście"]);
  // Napis stoi zaraz za znacznikiem, którego dotyczy, i nie jest częścią tekstu.
  expect(host.querySelector(".cm-line")?.textContent).toContain("drugie[^brak]brak treści przypisu, a w kodzie `[^kod]`.");
  expect(shown()).toBe(text);

  // Autor dopisuje brakującą treść: ostrzeżenie znika bez odświeżania.
  await select(shown().length);
  for (const char of "\n\n[^brak]: Już jest.") await key(char);
  expect(badges()).toEqual(["odsyłacz w przypisie nie działa", "ta etykieta ma już przypis", "bez odsyłacza w tekście"]);
  expect(marks().filter(([label]) => label === "[^brak]" || label === "[^brak]:")).toEqual([
    ["[^brak]", "dobrze", "Przypis 2 w złożonym pliku"],
    ["[^brak]:", "dobrze", "Przypis 2 w złożonym pliku"],
  ]);
});

test("przycisk „Przypis” wstawia odsyłacz z kolejnym numerem i stawia kursor w nowej treści na końcu tekstu", async () => {
  const server = await open("Latarnik liczył fale. Zapisywał je w zeszycie.");
  await select(21);
  await click(button("Przypis", bar()));
  expect(shown()).toBe("Latarnik liczył fale.[^1] Zapisywał je w zeszycie.\n\n[^1]: ");
  expect(cursor()).toBe(shown().length);
  for (const char of "Fal było wiele.") await key(char);
  expect(shown()).toBe("Latarnik liczył fale.[^1] Zapisywał je w zeszycie.\n\n[^1]: Fal było wiele.");
  expect(badges()).toEqual([]);

  // Zaznaczony tekst zostaje: odsyłacz staje za nim. Numer jest o jeden większy od największego.
  await select(26, 35);
  await click(button("Przypis", bar()));
  expect(shown()).toBe("Latarnik liczył fale.[^1] Zapisywał[^2] je w zeszycie.\n\n[^1]: Fal było wiele.\n\n[^2]: ");
  expect(cursor()).toBe(shown().length);
  // Cofnięcie zdejmuje odsyłacz razem z jego akapitem: to jeden krok.
  await click(button("Cofnij", bar()));
  expect(shown()).toBe("Latarnik liczył fale.[^1] Zapisywał je w zeszycie.\n\n[^1]: Fal było wiele.");

  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await settled();
  expect(server.library().works.a?.text).toBe("Latarnik liczył fale.[^1] Zapisywał je w zeszycie.\n\n[^1]: Fal było wiele.");
});

test("kolejny numer omija etykiety słowne i liczby już użyte, także te bez pary", async () => {
  await open("Raz[^7] i dwa[^uwaga].\n\n[^12]: Treść bez odsyłacza.\n");
  await select(3);
  await click(button("Przypis", bar()));
  expect(shown()).toBe("Raz[^13][^7] i dwa[^uwaga].\n\n[^12]: Treść bez odsyłacza.\n\n[^13]: ");
});

test("w pustym tekście przycisk „Przypis” też działa: odsyłacz i akapit na jego treść", async () => {
  await open("");
  await click(button("Przypis", bar()));
  expect(shown()).toBe("[^1]\n\n[^1]: ");
  expect(cursor()).toBe(shown().length);
  expect(badges()).toEqual([]);
});

test("okno pobierania: przypisy w podglądzie, w pliku Worda i w EPUB, a Markdown tekstu zostaje znak w znak", async () => {
  await open();
  await menu(more(), "Pobierz jako plik");
  // Do pliku idzie zdanie i treść obu przypisów, bez znaczników: 5 + 4 + 4 słowa.
  expect(dialog().textContent).toContain("Podgląd · 13 słów");
  expect(dialog().querySelector('[data-testid="compile-footnotes"]')).toBeNull();
  const preview = dialog().querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  expect(preview).toContain('stopnie<sup class="fn"><a id="fnref-1-1" href="#fn-1-1" role="doc-noteref">1</a></sup> i\u00A0mewy<sup class="fn"><a id="fnref-1-2" href="#fn-1-2" role="doc-noteref">2</a></sup>.');
  expect(preview).toContain('<li id="fn-1-1"><p>Dwieście trzy,<br/>licząc próg.\u00A0<a class="fn-back" href="#fnref-1-1"');
  expect(preview).toContain('<li id="fn-1-2"><p>Mew było zawsze mniej.\u00A0<a class="fn-back" href="#fnref-1-2"');
  expect(preview).not.toContain("[^");

  await click(button("Markdown", dialog()));
  expect(await textOf(0)).toBe(`# Latarnia\n\n${TEXT}\n`);

  await click(button("Word (DOCX)", dialog()));
  const body = await partOf(1, "word/document.xml");
  expect(body).toContain('stopnie</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r>');
  expect(body).not.toMatch(/Dwieście|Mew było|\[\^/);
  const notes = await partOf(1, "word/footnotes.xml");
  expect(notes).toContain('<w:footnote w:id="1">');
  expect(notes).toContain("Dwieście trzy,</w:t></w:r><w:r><w:br/></w:r><w:r><w:t xml:space=\"preserve\">licząc próg.");
  expect(notes).toContain('<w:footnote w:id="2">');
  expect(await partOf(1, "[Content_Types].xml")).toContain("/word/footnotes.xml");

  await click(button("EPUB", dialog()));
  const chapter = await partOf(2, "OEBPS/s001.xhtml");
  expect(chapter).toContain('<a id="fnref-1-1" href="#fn-1-1" epub:type="noteref" role="doc-noteref">1</a>');
  expect(chapter).toContain('<section class="footnotes" epub:type="endnotes" role="doc-endnotes">');
  expect(chapter).toContain('<a class="fn-back" href="#fnref-1-2" role="doc-backlink" title="Wróć do tekstu" aria-label="Wróć do tekstu">');
});

test("okno pobierania mówi o przypisach, które do pliku nie trafią tak, jak autor zamierzał", async () => {
  const server = fakeServer();
  const loose = (count: number) => `Zdanie${Array.from({ length: count }, (_, index) => `[^brak${index}]`).join("")}.`;
  const dropped = (count: number) => `Zdanie.\n\n${Array.from({ length: count }, (_, index) => `[^sierota${index}]: Treść.`).join("\n\n")}`;
  server.seed(
    created("l1", "Jeden", loose(1)),
    created("l2", "Dwa", `${loose(2)}\n\n[^a]: Sierota.`),
    created("l5", "Pięć", `${loose(5)}\n\n${dropped(2).slice("Zdanie.\n\n".length)}`),
    created("d5", "Pięć sierot", dropped(5)),
    created("d22", "Dwadzieścia dwie", dropped(22)),
  );
  await openWork(server.backend, "l1");
  const line = async () => {
    await menu(more(), "Pobierz jako plik");
    const text = dialog().querySelector('[data-testid="compile-footnotes"]')?.textContent ?? "";
    await click(button(/^(Close|Zamknij)$/, dialog()));
    return text;
  };
  const go = async (id: string, text: string) => {
    await visit(`#/w/${id}`);
    await until(() => shown() === text, `tekst ${id}`);
  };
  expect(await line()).toBe("Przypisy do sprawdzenia: 1 odsyłacz zostaje w pliku dosłownie, w nawiasie kwadratowym, bo nie ma treści przypisu albo stoi w treści innego przypisu. Edytor pokazuje te miejsca.");
  await go("l2", `${loose(2)}\n\n[^a]: Sierota.`);
  expect(await line()).toBe(
    "Przypisy do sprawdzenia: 2 odsyłacze zostają w pliku dosłownie, w nawiasie kwadratowym, bo nie mają treści przypisu albo stoją w treści innego przypisu; 1 przypis nie trafia do pliku, bo nie prowadzi do niego żaden odsyłacz albo etykietę ma już inny przypis. Edytor pokazuje te miejsca.",
  );
  await go("l5", `${loose(5)}\n\n${dropped(2).slice("Zdanie.\n\n".length)}`);
  expect(await line()).toBe(
    "Przypisy do sprawdzenia: 5 odsyłaczy zostaje w pliku dosłownie, w nawiasie kwadratowym, bo nie ma treści przypisu albo stoi w treści innego przypisu; 2 przypisy nie trafiają do pliku, bo nie prowadzi do nich żaden odsyłacz albo etykietę ma już inny przypis. Edytor pokazuje te miejsca.",
  );
  await go("d5", dropped(5));
  expect(await line()).toBe("Przypisy do sprawdzenia: 5 przypisów nie trafia do pliku, bo nie prowadzi do nich żaden odsyłacz albo etykietę ma już inny przypis. Edytor pokazuje te miejsca.");
  await go("d22", dropped(22));
  expect(await line()).toBe("Przypisy do sprawdzenia: 22 przypisy nie trafiają do pliku, bo nie prowadzi do nich żaden odsyłacz albo etykietę ma już inny przypis. Edytor pokazuje te miejsca.");
});

test("„Całość” książki: przypisy na końcu rozdziału, od jedynki w każdym, z przejściem tam i z powrotem", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    created("c1", "Mgła", "Rano była mgła[^a], potem wiatr[^b], potem znów mgła[^a].\n\n[^b]: Zachodni.\n\n[^a]: Gęsta.", { shelf: "Latarnia" }),
    created("c2", "Sztorm", "Sztorm przyszedł nocą[^a].\n\n[^a]: Około trzeciej.", { shelf: "Latarnia" }),
  );
  await launch(server.backend, `#/z/${encodeURIComponent("Latarnia")}`);
  await click(button("Całość"));
  await until(() => page().includes("Rano była mgła"), "książka do czytania");
  const reading = host.querySelector("article.reading") as HTMLElement;
  const chapters = [...reading.querySelectorAll("section.mb-12")];
  const numbers = (chapter: Element) => [...chapter.querySelectorAll("button.fn-ref")].map((ref) => ref.textContent);
  // Za treścią przypisu stoi twarda spacja i strzałka powrotu; liczy się sama treść.
  const notes = (chapter: Element) => [...chapter.querySelectorAll(".footnotes li")].map((note) => (note.textContent ?? "").trim());
  expect(numbers(chapters[0] as Element)).toEqual(["1", "2", "1"]);
  expect(notes(chapters[0] as Element)).toEqual(["Gęsta.", "Zachodni."]);
  expect(numbers(chapters[1] as Element)).toEqual(["1"]);
  expect(notes(chapters[1] as Element)).toEqual(["Około trzeciej."]);
  expect(reading.textContent).not.toContain("[^");
  // Identyfikatory nie powtarzają się między rozdziałami ani przy drugim odsyłaczu do tego samego przypisu.
  const ids = [...reading.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);

  // Odsyłacz prowadzi do swojego przypisu, a przypis z powrotem do pierwszego odsyłacza.
  const second = (chapters[0] as Element).querySelectorAll<HTMLButtonElement>("button.fn-ref")[1] as HTMLButtonElement;
  expect(second.getAttribute("aria-label")).toBe("Przypis 2");
  await click(second);
  expect(document.activeElement?.textContent).toContain("Zachodni.");
  // Myszą fokusu nie widać, więc cel przejścia dostaje na chwilę tło.
  expect(document.activeElement?.classList.contains("fn-target")).toBe(true);
  await click(button("Wróć do tekstu: przypis 2", document.activeElement as HTMLElement));
  expect(document.activeElement).toBe(second);
  // Przypis drugiego rozdziału ma ten sam numer co pierwszy przypis pierwszego, ale własne miejsce.
  await click((chapters[1] as Element).querySelector("button.fn-ref") as Element);
  expect(document.activeElement?.textContent).toContain("Około trzeciej.");
});

test("plik Worda z przypisami wchodzi z przypisami, a okno wgrywania nie mówi o stracie", async () => {
  const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const docx = zip({
    "word/document.xml": `<w:document><w:body><w:p>${run("Latarnik liczył stopnie")}<w:r><w:footnoteReference w:id="2"/></w:r>${run(" i mewy")}<w:r><w:endnoteReference w:id="1"/></w:r>${run(".")}</w:p></w:body></w:document>`,
    "word/footnotes.xml": `<w:footnotes><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>${run(" Dwieście trzy.")}</w:p></w:footnote></w:footnotes>`,
    "word/endnotes.xml": `<w:endnotes><w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r>${run(" Mew było mniej.")}</w:p></w:endnote></w:endnotes>`,
  });
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Eseje", kind: "collection" }), created("e1", "Pierwszy", "Pierwszy esej.", { shelf: "Eseje" }));
  await launch(server.backend, "#/z/Eseje");
  await menu(document.querySelector('main button[aria-label="Więcej działań"]'), "Wgraj pliki");
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-files"]');
    if (!input) throw new Error("Brak pola wyboru plików");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([docx], "Latarnia.docx", { lastModified: Date.UTC(2026, 0, 15, 12) })] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until(() => (document.querySelector('[data-testid="import-summary"]')?.textContent ?? "") !== "", "lista przeczytanych plików");
  const rows = [...dialog().querySelectorAll('section[aria-label="Nowe teksty"] li')].map((row) => row.textContent ?? "");
  expect(rows).toHaveLength(1);
  expect(rows[0]).not.toContain("Z Worda");
  await click(button("Wgraj 1 plik"));
  await until(() => (document.querySelector('[data-testid="import-result"]')?.textContent ?? "") !== "", "koniec wgrywania", 20_000);
  await settled();
  const work = Object.values(server.library().works).find((item) => item.title === "Latarnia");
  expect(work?.text).toBe("Latarnik liczył stopnie[^1] i mewy[^2].\n\n[^1]: Dwieście trzy.\n\n[^2]: Mew było mniej.");
});

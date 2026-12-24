import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SKIPPED_LIMIT, rememberSkipped, skippedIn } from "../src/lib/choice.ts";
import { button, click, created, draft, fakeServer, hasButton, host, launch, menu, page, shutdown, type, until, visit, wait } from "./harness.tsx";

// Testy prowadzą całą aplikację i rozpakowują złożone pliki: na zajętej maszynie potrzebują więcej niż domyślne 20 sekund.
vi.setConfig({ testTimeout: 60_000 });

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

const BOOK = "Latarnia";
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const preview = (title = "Podgląd książki") => dialog().querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`)?.getAttribute("srcdoc") ?? "";
/** Wiersz nad podglądem: ile tekstów i słów ma plik. */
const summary = () => [...dialog().querySelectorAll("p")].find((p) => p.textContent?.startsWith("Podgląd"))?.textContent ?? "";
const warning = () => dialog().querySelector('[role="status"]')?.textContent ?? "";
const close = () => click(button(/^(Close|Zamknij)$/, dialog()));
const nameOf = (box: HTMLElement) => box.getAttribute("aria-label") ?? dialog().querySelector(`label[for="${box.id}"]`)?.textContent?.trim() ?? "";
const markOf = (box: HTMLElement) => ({ true: "✓", false: "·", mixed: "~" })[box.getAttribute("aria-checked") ?? ""] ?? "?";

/** Lista wyboru tak, jak widzi ją autor: kolejność, nazwy (części w nawiasach) i to, co zaznaczone. */
const rows = () => [...dialog().querySelectorAll<HTMLElement>('ul [role="checkbox"]')].map((box) => `${markOf(box)} ${box.hasAttribute("aria-label") ? nameOf(box) : `[${nameOf(box)}]`}`);

function box(name: string): HTMLElement {
  const found = [...dialog().querySelectorAll<HTMLElement>('ul [role="checkbox"]')].find((el) => nameOf(el) === name);
  if (!found) throw new Error(`Brak pola wyboru „${name}”: ${rows().join(" | ")}`);
  return found;
}

/** Pole wyboru całego etapu pracy. */
function stage(key: string): HTMLElement {
  const found = dialog().querySelector<HTMLElement>(`[role="group"][aria-label="Etap pracy"] [data-stage="${key}"]`);
  if (!found) throw new Error(`Brak etapu „${key}”`);
  return found;
}
const stages = () => [...dialog().querySelectorAll<HTMLElement>('[role="group"][aria-label="Etap pracy"] [role="checkbox"]')].map((el) => `${markOf(el)} ${nameOf(el)}`);

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Naciska przycisk pobierania i oddaje to, co trafiłoby na dysk autora. */
async function download(label: string): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  const before = saved.length;
  await click(button(label, dialog()));
  const file = saved[before];
  if (!file) throw new Error(`„${label}” niczego nie zapisało`);
  return { name: file.name, bytes: await bytesOf(file.data) };
}
const textOf = async (label: string) => strFromU8((await download(label)).bytes);
const unzipped = async (label: string) => Object.fromEntries(Object.entries(unzipSync((await download(label)).bytes)).map(([path, bytes]) => [path, strFromU8(bytes)]));

/**
 * Książka z trzema częściami: dwa rozdziały, dwa rozdziały i część, w której jest tylko pusty rozdział.
 * Słowa: Mgła 4, Sygnał 5, Wachta 6, Sztorm 3.
 */
function seedBook(server: ReturnType<typeof fakeServer>): void {
  server.seed(
    draft("shelf.set", {
      shelf: BOOK,
      kind: "book",
      author: "Autor Pokazowy",
      outline: [{ part: "Część pierwsza", id: "p1" }, { work: "c1" }, { work: "c2" }, { part: "Część druga", id: "p2" }, { work: "c3" }, { work: "c4" }, { part: "Część trzecia", id: "p3" }, { work: "c5" }],
    }),
    created("c1", "Mgła", "Mgła stała nad portem.", { shelf: BOOK, status: "done" }),
    created("c2", "Sygnał", "Sygnał szedł po wodzie daleko.", { shelf: BOOK, status: "draft" }),
    created("c3", "Wachta", "Wachta trwała do rana i dłużej.", { shelf: BOOK, status: "done" }),
    created("c4", "Sztorm", "Sztorm przyszedł nocą.", { shelf: BOOK }),
    created("c5", "Pusty", "", { shelf: BOOK, status: "idea" }),
  );
}

async function openBook(server: ReturnType<typeof fakeServer>): Promise<void> {
  await launch(server.backend, `#/z/${BOOK}`);
  await click(button("Złóż książkę"));
}

test("książka: autor wybiera rozdziały, a podgląd, licznik słów i każdy plik idą za tym wyborem", async () => {
  const server = fakeServer();
  seedBook(server);
  await openBook(server);
  expect(summary()).toBe("Podgląd · 4 rozdziały · 18 słów");
  // Dopóki plik ma wszystko, lista jest zwinięta i mówi tylko, ile w niej jest.
  expect(dialog().querySelector("ul")).toBeNull();
  expect(button(/^Rozdziały w pliku/, dialog()).textContent).toContain("wszystkie (4)");

  await click(button(/^Rozdziały w pliku/, dialog()));
  // Kolejność pliku, z częściami; część, w której jest tylko pusty rozdział, nie ma czego zaznaczyć.
  expect(rows()).toEqual(["✓ [Część pierwsza]", "✓ Mgła", "✓ Sygnał", "✓ [Część druga]", "✓ Wachta", "✓ Sztorm"]);
  expect(stages()).toEqual(["✓ Szkic1", "✓ Gotowe2", "✓ Bez etapu1"]);

  await click(box("Sygnał"));
  expect(summary()).toBe("Podgląd · 3 z 4 rozdziałów · 13 słów");
  expect(button(/^Rozdziały w pliku/, dialog()).textContent).toContain("3 z 4");
  expect(rows().slice(0, 3)).toEqual(["~ [Część pierwsza]", "✓ Mgła", "· Sygnał"]);
  // Numery idą za tym, co naprawdę jest w pliku: trzeci rozdział książki jest w nim drugi.
  expect(preview()).toContain("Rozdział 1. Mgła");
  expect(preview()).toContain("Rozdział 2. Wachta");
  expect(preview()).toContain("Rozdział 3. Sztorm");
  expect(preview()).not.toContain("Sygnał");

  // Cała część odznaczona jednym polem: jej nagłówek znika z pliku razem z rozdziałami.
  await click(box("Część druga"));
  expect(rows()).toEqual(["~ [Część pierwsza]", "✓ Mgła", "· Sygnał", "· [Część druga]", "· Wachta", "· Sztorm"]);
  expect(summary()).toBe("Podgląd · 1 z 4 rozdziałów · 4 słowa");
  expect(preview()).toContain("Część pierwsza");
  expect(preview()).not.toContain("Część druga");
  expect(preview()).not.toContain("Wachta");

  const markdown = await textOf("Markdown");
  expect(markdown).toBe("# Latarnia\n\nAutor Pokazowy\n\n# Część pierwsza\n\n## Rozdział 1. Mgła\n\nMgła stała nad portem.\n");
  expect(await textOf("HTML")).toBe(preview());
  const epub = await unzipped("EPUB");
  expect(Object.keys(epub).filter((path) => /s\d+\.xhtml$/.test(path))).toEqual(["OEBPS/s001.xhtml", "OEBPS/s002.xhtml"]);
  expect(epub["OEBPS/nav.xhtml"]).toContain(">Część pierwsza</a>");
  expect(epub["OEBPS/nav.xhtml"]).toContain(">Rozdział 1. Mgła</a>");
  expect(epub["OEBPS/nav.xhtml"]).not.toMatch(/Część druga|Sygnał|Wachta|Sztorm/);
  expect(epub["OEBPS/s002.xhtml"]).toContain("Mgła stała nad portem.");
  const word = (await unzipped("Word (DOCX)"))["word/document.xml"] ?? "";
  expect(word).toContain("Mgła stała nad portem.");
  expect(word).not.toMatch(/Część druga|Sygnał|Wachta|Sztorm/);

  // Część zaznaczona z powrotem oddaje oba rozdziały, a „Wszystkie” resztę.
  await click(box("Część druga"));
  expect(summary()).toBe("Podgląd · 3 z 4 rozdziałów · 13 słów");
  await click(button("Wszystkie", dialog()));
  expect(summary()).toBe("Podgląd · 4 rozdziały · 18 słów");
  expect(button("Wszystkie", dialog()).disabled).toBe(true);
  expect(preview()).toContain("Rozdział 2. Sygnał");
});

test("książka: tylko rozdziały na wybranym etapie pracy, jeden rozdział i żaden", async () => {
  const server = fakeServer();
  seedBook(server);
  await openBook(server);
  await click(button(/^Rozdziały w pliku/, dialog()));

  // Nic nie jest zaznaczone: okno mówi, co zrobić, i nie daje pobrać pustego pliku.
  await click(button("Żadne", dialog()));
  expect(summary()).toBe("Podgląd · 0 z 4 rozdziałów · 0 słów");
  expect(warning()).toBe("Żaden rozdział nie jest zaznaczony. Zaznacz na liście choć jeden, żeby złożyć plik.");
  expect(hasButton("EPUB", dialog())).toBe(false);
  expect(hasButton("Word (DOCX)", dialog())).toBe(false);
  expect(button("Żadne", dialog()).disabled).toBe(true);
  expect(preview()).not.toMatch(/Mgła|Sygnał|Wachta|Sztorm|Część/);

  // „Żadne”, a potem etap: w pliku są tylko rozdziały gotowe, z obu części, ponumerowane od jednego.
  await click(stage("done"));
  expect(stages()).toEqual(["· Szkic1", "✓ Gotowe2", "· Bez etapu1"]);
  expect(rows()).toEqual(["~ [Część pierwsza]", "✓ Mgła", "· Sygnał", "~ [Część druga]", "✓ Wachta", "· Sztorm"]);
  expect(summary()).toBe("Podgląd · 2 z 4 rozdziałów · 10 słów");
  expect(warning()).toBe("");
  expect(await textOf("Markdown")).toBe("# Latarnia\n\nAutor Pokazowy\n\n# Część pierwsza\n\n## Rozdział 1. Mgła\n\nMgła stała nad portem.\n\n# Część druga\n\n## Rozdział 2. Wachta\n\nWachta trwała do rana i\u00A0dłużej.\n");

  // Etap odznaczony w całości zabiera swoje rozdziały; zostaje jeden, który autor zaznaczył sam.
  await click(stage("done"));
  await click(box("Sztorm"));
  expect(summary()).toBe("Podgląd · 1 z 4 rozdziałów · 3 słowa");
  expect(stages()).toEqual(["· Szkic1", "· Gotowe2", "✓ Bez etapu1"]);
  const single = await textOf("HTML");
  // Jeden rozdział nie potrzebuje spisu treści; część, w której został, zostaje nad nim.
  expect(single).toContain("Rozdział 1. Sztorm");
  expect(single).toContain("Część druga");
  expect(single).not.toContain("Część pierwsza");
});

test("wybór rozdziałów zostaje na urządzeniu dla tej książki, a nowy rozdział wchodzi do pliku sam", async () => {
  const server = fakeServer();
  seedBook(server);
  server.seed(draft("shelf.set", { shelf: "Druga książka", kind: "book" }), created("x1", "Wstęp", "Inna książka, inny wybór.", { shelf: "Druga książka" }));
  await openBook(server);
  await click(button(/^Rozdziały w pliku/, dialog()));
  await click(box("Sygnał"));
  await click(box("Sztorm"));
  expect(skippedIn(BOOK).sort()).toEqual(["c2", "c4"]);
  await close();

  // Z zapamiętanym wyborem lista otwiera się sama: widać od razu, czego w pliku nie będzie.
  await click(button("Złóż książkę"));
  expect(rows()).toEqual(["~ [Część pierwsza]", "✓ Mgła", "· Sygnał", "~ [Część druga]", "✓ Wachta", "· Sztorm"]);
  expect(summary()).toBe("Podgląd · 2 z 4 rozdziałów · 10 słów");
  await close();

  // Rozdział, który przybył z innego urządzenia, jest w pliku, choć wybór powstał przed nim. Staje na końcu
  // konspektu, więc ostatnia część, dotąd pusta, ma już co pokazać.
  await server.remote(created("c6", "Świt", "Świt przyszedł szary.", { shelf: BOOK }, "2026-03-02T10:00:00.000Z"));
  await until(() => page().includes("Świt"), "nowy rozdział w konspekcie");
  await click(button("Złóż książkę"));
  expect(rows()).toEqual(["~ [Część pierwsza]", "✓ Mgła", "· Sygnał", "~ [Część druga]", "✓ Wachta", "· Sztorm", "✓ [Część trzecia]", "✓ Świt"]);
  expect(summary()).toBe("Podgląd · 3 z 5 rozdziałów · 13 słów");
  // Zaznaczenie wszystkiego czyści pamięć tego zbioru.
  await click(button("Wszystkie", dialog()));
  expect(skippedIn(BOOK)).toEqual([]);
  expect(localStorage.getItem("skryba.compile")).toBeNull();
  await click(box("Mgła"));
  await close();

  // Inna książka ma własny wybór.
  await visit(`#/z/${encodeURIComponent("Druga książka")}`);
  await until(() => page().includes("Wstęp"), "druga książka");
  await click(button("Złóż książkę"));
  expect(summary()).toBe("Podgląd · 1 rozdział · 4 słowa");
  expect(dialog().querySelector("ul")).toBeNull();
  expect(skippedIn(BOOK)).toEqual(["c1"]);
});

test("dziennik: okres z jednym wpisem, wpisy odznaczane pojedynczo i całym miesiącem", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("d1", "Morze", "Śniło mi się morze.", { shelf: "Sennik", date: "2024-05-12" }),
    created("d2", "", "Drugi sen tej wiosny.", { shelf: "Sennik", date: "2024-05-20" }),
    created("d3", "Las", "Las był cichy i ciemny.", { shelf: "Sennik", date: "2024-06-01" }),
    created("d4", "Bez daty", "Tego wpisu nie ma na liście.", { shelf: "Sennik" }),
  );
  await launch(server.backend, "#/z/Sennik");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  expect(summary()).toBe("Podgląd · 3 wpisy · 13 słów");
  await click(button(/^Wpisy w pliku/, dialog()));
  // Wpis bez tytułu nazywa się na liście swoją datą; wpisu bez daty na niej nie ma. Dziennik nie ma etapów pracy.
  expect(rows()).toEqual(["✓ 12 maja 2024 – Morze", "✓ 20 maja 2024", "✓ 1 czerwca 2024 – Las"]);
  expect(dialog().querySelector('[role="group"][aria-label="Etap pracy"]')).toBeNull();

  await click(box("20 maja 2024"));
  expect(summary()).toBe("Podgląd · 2 z 3 wpisów · 9 słów");
  expect(preview("Podgląd dziennika")).not.toContain("Drugi sen");

  // Okres zawężony do jednego dnia: jeden wpis, bez spisu treści, a wybór spoza okresu czeka.
  await type(dialog().querySelector("#compile-from"), "2024-06-01");
  expect(rows()).toEqual(["✓ 1 czerwca 2024 – Las"]);
  expect(summary()).toBe("Podgląd · 1 wpis · 5 słów");
  expect(preview("Podgląd dziennika")).not.toContain("Spis treści");
  // Polska typografia jest włączona: po „i” stoi twarda spacja.
  expect(await textOf("Markdown")).toBe("# Sennik\n\n## 1 czerwca 2024 – Las\n\nLas był cichy i\u00A0ciemny.\n");

  await type(dialog().querySelector("#compile-from"), "2024-05-01");
  expect(rows()).toEqual(["✓ 12 maja 2024 – Morze", "· 20 maja 2024", "✓ 1 czerwca 2024 – Las"]);

  // Okres bez wpisów to co innego niż odznaczone wpisy: nie ma listy i komunikat mówi o okresie.
  await type(dialog().querySelector("#compile-to"), "2024-05-02");
  expect(dialog().querySelector("ul")).toBeNull();
  expect(warning()).toBe("Nie ma czego składać: w tym okresie nie ma wpisów z datą i treścią.");
  await type(dialog().querySelector("#compile-to"), "2024-06-01");
  await until(() => rows().length === 3, "lista wpisów po powrocie do okresu");
  await close();

  // Po otwarciu z podziałem na miesiące miesiąc jest polem wyboru nad swoimi wpisami.
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  await click(dialog().querySelector("#compile-group") as Element);
  await click([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === "Miesiące jako części") as Element);
  expect(rows()).toEqual(["~ [Maj 2024]", "✓ 12 maja 2024 – Morze", "· 20 maja 2024", "✓ [Czerwiec 2024]", "✓ 1 czerwca 2024 – Las"]);
  await click(box("Maj 2024"));
  expect(rows().slice(0, 3)).toEqual(["✓ [Maj 2024]", "✓ 12 maja 2024 – Morze", "✓ 20 maja 2024"]);
  await click(box("Maj 2024"));
  expect(summary()).toBe("Podgląd · 1 z 3 wpisów · 5 słów");
  const html = await textOf("HTML");
  expect(html).toContain("Czerwiec 2024");
  expect(html).not.toContain("Maj 2024");
  await wait(0);
});

test("teczka: lista idzie w wybranej kolejności, a tekst bez tytułu przedstawia się początkiem", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Szkice", kind: "collection" }),
    created("s1", "Żuraw", "Stał na jednej nodze.", { shelf: "Szkice", status: "done" }, "2026-03-02T10:00:00.000Z"),
    created("s2", "Bocian", "Klekotał.", { shelf: "Szkice" }, "2026-03-02T11:00:00.000Z"),
    created("s3", "", "Bez tytułu i bez daty.", { shelf: "Szkice" }, "2026-03-02T12:00:00.000Z"),
  );
  await launch(server.backend, "#/z/Szkice");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż teczkę");
  expect(summary()).toBe("Podgląd · 3 teksty · 10 słów");
  await click(button(/^Teksty w pliku/, dialog()));
  expect(rows()).toEqual(["✓ Bocian", "✓ Żuraw", "✓ [Bez tytułu i bez daty…]"]);
  expect(stages()).toEqual(["✓ Gotowe1", "✓ Bez etapu2"]);

  await click(box("Bocian"));
  await click(dialog().querySelector("#compile-order") as Element);
  await click([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === "Od najstarszego") as Element);
  // Zmiana kolejności przestawia listę, a wybór zostaje przy tekstach.
  expect(rows()).toEqual(["✓ Żuraw", "· Bocian", "✓ [Bez tytułu i bez daty…]"]);
  expect(summary()).toBe("Podgląd · 2 z 3 tekstów · 9 słów");
  const markdown = await textOf("Markdown");
  expect(markdown).toBe("# Szkice\n\n## Żuraw\n\nStał na jednej nodze.\n\n## * * *\n\nBez tytułu i\u00A0bez daty.\n");
  await wait(0);
});

test("długi dziennik: lista pokazuje początek, a wybór, którego urządzenie nie zapamięta, jest nazwany", async () => {
  const server = fakeServer();
  const day = (index: number) => `2024-0${1 + Math.floor(index / 28)}-${String(1 + (index % 28)).padStart(2, "0")}`;
  server.seed(draft("shelf.set", { shelf: "Sennik", kind: "journal" }), ...Array.from({ length: 70 }, (_, index) => created(`d${index}`, `Sen ${index + 1}`, "Krótki sen.", { shelf: "Sennik", date: day(index) })));
  await launch(server.backend, "#/z/Sennik");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  expect(summary()).toBe("Podgląd · 70 wpisów · 140 słów");
  await click(button(/^Wpisy w pliku/, dialog()));
  expect(rows()).toHaveLength(60);
  // „Żadne” i „Wszystkie” obejmują też wiersze, których lista jeszcze nie pokazała.
  await click(button("Żadne", dialog()));
  expect(summary()).toBe("Podgląd · 0 z 70 wpisów · 0 słów");
  await click(button("Wszystkie", dialog()));
  expect(summary()).toBe("Podgląd · 70 wpisów · 140 słów");
  await click(button("Pokaż wszystkie (70)", dialog()));
  expect(rows()).toHaveLength(70);
  expect(rows().at(-1)).toBe("✓ 14 marca 2024 – Sen 70");
  expect(dialog().textContent).not.toContain("przy następnym składaniu");

  // Pamięć przeglądarki nie przyjmuje zapisu: wybór działa w oknie dalej, a okno mówi, że nie zostanie.
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("pełna", "QuotaExceededError");
  });
  await click(box("14 marca 2024 – Sen 70"));
  expect(summary()).toBe("Podgląd · 69 z 70 wpisów · 138 słów");
  expect(dialog().textContent).toContain("Pamięć przeglądarki nie przyjęła tego wyboru: przy następnym składaniu zaznaczone będą wszystkie.");
  await wait(0);
});

test("pamięć wyboru ma granice: za długa lista nie jest pamiętana, a najdawniej składane zbiory ustępują", () => {
  expect(rememberSkipped("Sennik", ["a", "b"])).toBeNull();
  expect(skippedIn("Sennik")).toEqual(["a", "b"]);
  expect(skippedIn("Inny")).toEqual([]);
  // Nazwa zbioru, która jest też nazwą wbudowanej własności obiektu, niczego nie udaje.
  expect(skippedIn("constructor")).toEqual([]);
  expect(skippedIn("__proto__")).toEqual([]);

  // Lista ponad limit: urządzenie mówi, że jej nie zapamiętało, i nie trzyma starej, nieaktualnej.
  const long = Array.from({ length: SKIPPED_LIMIT + 1 }, (_, index) => `w${index}`);
  expect(rememberSkipped("Sennik", long)).toBe("long");
  expect(skippedIn("Sennik")).toEqual([]);
  expect(rememberSkipped("Sennik", long.slice(1))).toBeNull();
  expect(skippedIn("Sennik")).toHaveLength(SKIPPED_LIMIT);

  // Czterdzieści zbiorów; czterdziesty pierwszy wypiera ten, który składano najdawniej.
  localStorage.clear();
  const clock = vi.spyOn(Date, "now");
  for (let index = 0; index < 41; index++) {
    clock.mockReturnValue(1_000 + index);
    expect(rememberSkipped(`Zbiór ${index}`, ["x"])).toBeNull();
  }
  expect(skippedIn("Zbiór 0")).toEqual([]);
  expect(skippedIn("Zbiór 1")).toEqual(["x"]);
  expect(skippedIn("Zbiór 40")).toEqual(["x"]);

  // Zepsuty wpis w pamięci przeglądarki to brak wyboru, nie błąd okna.
  localStorage.setItem("skryba.compile", "{nie json");
  expect(skippedIn("Zbiór 1")).toEqual([]);
  localStorage.setItem("skryba.compile", JSON.stringify({ Sennik: "tekst", Szkice: [1, "a", 7, null, "b"] }));
  expect(skippedIn("Sennik")).toEqual([]);
  expect(skippedIn("Szkice")).toEqual(["a", "b"]);

  // Pełna albo wyłączona pamięć przeglądarki: wybór działa do zamknięcia okna i okno o tym mówi.
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("pełna", "QuotaExceededError");
  });
  expect(rememberSkipped("Sennik", ["a"])).toBe("storage");
});

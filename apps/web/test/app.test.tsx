import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import { strFromU8, unzipSync } from "fflate";
import { DEFAULT_COMPILE, daysBetween, epubFiles, manuscript, shelfView, shiftDay, writingStats } from "@skryba/core";
import { locate } from "../src/components/AiPanels.tsx";
import { groupSessions } from "../src/lib/history.ts";
import { DEFAULT_PREFS, setPrefs } from "../src/lib/prefs.ts";
import { type Sync, initSync } from "../src/sync.ts";
import { groupPages, movePage, removePage } from "../src/components/PhotoCapture.tsx";
import { bookSource, fileName, zip } from "../src/views/Compile.tsx";
import { buckets } from "../src/views/Stats.tsx";

let root: Root;
let host: HTMLElement;
let sync: Sync;

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 6000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${host.textContent?.slice(0, 600)}`);
    await wait(50);
  }
}

function button(label: string | RegExp, scope: ParentNode = host.ownerDocument): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => {
    // Nazwa dostępna ma pierwszeństwo: przycisk może pokazywać skrót, a nazywać się pełnym słowem.
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`Brak przycisku ${label}`);
  return found;
}

const click = (element: Element) => act(async () => {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
});

const editorText = () => host.querySelector(".cm-content")?.textContent ?? "";

beforeEach(async () => {
  location.hash = "#/";
  host = document.createElement("div");
  document.body.append(host);
  sync = initSync(createDemoBackend());
  root = createRoot(host);
  await act(async () => {
    root.render(<App />);
    await sync.start();
  });
  await until(() => sync.getState().ready && sync.getState().link === "online", "start biblioteki");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  // ustawienia urządzenia żyją poza biblioteką; każdy test zaczyna od domyślnych
  setPrefs(DEFAULT_PREFS);
});

async function visit(hash: string): Promise<void> {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

async function open(workId: string): Promise<void> {
  await visit(`#/w/${workId}`);
  await until(() => host.querySelector(".cm-content") !== null, "edytor");
}

const page = () => document.body.textContent ?? "";
const library = () => sync.getState().library;
const BOOK = "Kantor pamięci";

async function type(input: Element | null | undefined, value: string): Promise<void> {
  if (!(input instanceof HTMLInputElement)) throw new Error("Brak pola do wpisania tekstu");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const submit = (form: HTMLFormElement | null | undefined) =>
  act(async () => {
    if (!form) throw new Error("Brak formularza");
    form.requestSubmit();
  });

/** Nazwa pozycji menu albo polecenia bez skrótu klawiszowego, który stoi przy niej. */
function nameOf(item: Element): string {
  const copy = item.cloneNode(true) as Element;
  for (const keys of copy.querySelectorAll('[data-slot$="-shortcut"]')) keys.remove();
  return copy.textContent?.trim() ?? "";
}

/** Otwiera menu Radix (reaguje na naciśnięcie wskaźnika, nie na kliknięcie) i wybiera pozycję. */
async function menu(trigger: Element | null | undefined, item: string): Promise<void> {
  if (!trigger) throw new Error(`Brak przycisku menu dla „${item}”`);
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const found = [...document.querySelectorAll('[role="menuitem"]')].find((el) => nameOf(el) === item);
  if (!found) throw new Error(`Brak pozycji menu „${item}”`);
  await click(found);
}

const outline = () => [...host.querySelectorAll("main ol > li")].map((li) => li.querySelector("a")?.textContent?.trim() ?? `[${li.querySelector("button[aria-label='Zmień nazwę części']")?.textContent?.trim()}]`);

test("strona główna prowadzi do książek, dzienników i zebranych zapisków", () => {
  const text = page();
  for (const expected of ["Co dziś napiszesz?", "Wróć do pisania", BOOK, "Opowiadania", "Sennik", "Podróże", "Codziennik", "Tego dnia w poprzednich latach", "Zebrane"]) {
    expect(text).toContain(expected);
  }
  // pasek boczny dzieli zbiory na trzy rodzaje
  const groups = [...host.querySelectorAll('[data-slot="sidebar-group-label"]')].map((el) => el.textContent);
  expect(groups).toEqual(["Książki", "Teczki", "Dzienniki"]);
});

test("szybkie przejście pod Ctrl+K znajduje tekst bez polskich znaków i otwiera go na trafieniu", async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  const input = document.querySelector('[data-slot="command-input"]');
  expect(input).not.toBeNull();
  await type(input, "dziewczynka zoltym");
  const items = () => [...document.querySelectorAll('[data-slot="command-item"]')];
  // jeden tekst i przejście do pełnego wyszukiwania
  expect(items()).toHaveLength(2);
  expect(items()[0]?.textContent).toContain("Latarnik");
  expect([...(items()[0]?.querySelectorAll("mark.hit") ?? [])].map((mark) => mark.textContent)).toEqual(["Dziewczynka", "żółtym"]);
  expect(items()[1]?.textContent).toContain("w całej bibliotece");
  await click(items()[0] as Element);
  await until(() => location.hash.startsWith("#/w/latarnik?szukaj=dziewczynka%20zoltym&m="), "tekst z wyróżnieniami");
  await until(() => host.querySelectorAll(".cm-hit").length === 2, "wyróżnienia w edytorze");
});

const searchInput = () => document.querySelector('input[aria-label="Szukaj w bibliotece"]');
const searchHits = () => [...document.querySelectorAll('[data-testid="search-hit"]')];
const marksOf = (element: Element | undefined) => [...(element?.querySelectorAll("mark.hit") ?? [])].map((mark) => mark.textContent?.toLowerCase() ?? "");

test("wyszukiwanie: odmiana słów i wyróżnione fragmenty, a otwarty tekst prowadzi od trafienia do trafienia", async () => {
  // „/” poza polem tekstowym otwiera wyszukiwanie
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
  });
  await until(() => searchInput() !== null, "pole szukania");
  expect(location.hash).toBe("#/szukaj");
  expect(page()).toContain("Jak szukać");

  await type(searchInput(), "latarnik mgly");
  await until(() => searchHits().length > 0, "wyniki");
  expect(searchHits()[0]?.textContent).toContain("Latarnik");
  // „mgly” bez polskich znaków znajduje „mgły” i „mgła”
  expect(marksOf(searchHits()[0])).toEqual(expect.arrayContaining(["latarnik", "mgły", "mgła"]));
  expect(document.querySelector('[data-testid="search-summary"]')?.textContent).toMatch(/^\d+ tekst/);

  // na szerokim ekranie obok listy stoi podgląd całego tekstu ze wszystkimi trafieniami
  const preview = () => document.querySelector('[data-testid="search-preview"]');
  await until(() => preview() !== null, "podgląd");
  expect(preview()?.textContent).toContain("Dziewczynka w żółtym płaszczu");
  const inPreview = preview()?.querySelectorAll("mark.hit").length ?? 0;
  expect(inPreview).toBeGreaterThan(3);
  expect(preview()?.querySelector('[data-testid="preview-counter"]')?.textContent).toBe(`1 z ${inPreview}`);
  await click(button("Następne trafienie", preview() as Element));
  expect(preview()?.querySelector('[data-testid="preview-counter"]')?.textContent).toBe(`2 z ${inPreview}`);
  expect(preview()?.querySelectorAll("mark.hit[data-active]")).toHaveLength(1);

  await click(button(/^Otwórz tekst/, preview() as Element));
  await until(() => location.hash.startsWith("#/w/latarnik?szukaj=latarnik%20mgly"), "otwarty tekst");
  await until(() => host.querySelectorAll(".cm-hit").length > 2, "wyróżnienia w edytorze");
  const count = () => host.querySelector('[data-testid="find-count"]')?.textContent ?? "";
  const total = host.querySelectorAll(".cm-hit").length;
  // tekst otwiera się na trafieniu wybranym w podglądzie
  expect(total).toBe(inPreview);
  expect(count()).toBe(`2 z ${total}`);
  expect(host.querySelectorAll(".cm-hit-active")).toHaveLength(1);
  await click(button("Następne trafienie", host));
  expect(count()).toBe(`3 z ${total}`);
  await click(button("Poprzednie trafienie", host));
  await click(button("Poprzednie trafienie", host));
  await click(button("Poprzednie trafienie", host));
  expect(count()).toBe(`${total} z ${total}`);

  // „wstecz” wraca do tych samych wyników
  await act(async () => {
    history.back();
  });
  await until(() => location.hash === "#/szukaj/latarnik%20mgly", "powrót do wyników");
  await until(() => searchHits().length > 0, "wyniki po powrocie");
  await act(async () => {
    history.forward();
  });
  await until(() => location.hash.startsWith("#/w/latarnik?szukaj="), "znów w tekście");

  // zdjęcie wyróżnień zostawia tekst pod zwykłym adresem
  await click(button("Zdejmij wyróżnienia szukanych słów"));
  await until(() => location.hash === "#/w/latarnik", "zwykły adres tekstu");
  expect(host.querySelectorAll(".cm-hit")).toHaveLength(0);
  expect(host.querySelector('[data-testid="find-bar"]')).toBeNull();
});

test("wyszukiwanie: wyrażenie w cudzysłowie, literówka, wykluczenie, rodzaj zbioru i kosz", async () => {
  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");

  // wyrażenie: dokładnie te słowa obok siebie
  await type(searchInput(), '"sto dwadzieścia trzy"');
  await until(() => searchHits().length === 1, "jeden tekst z wyrażeniem");
  expect(marksOf(searchHits()[0])).toContain("sto dwadzieścia trzy");

  // literówka: słowa nie ma w bibliotece, więc pokazują się podobne, z wyjaśnieniem
  await type(searchInput(), "latrania");
  await until(() => page().includes("Pokazuję podobne"), "podpowiedź poprawki");
  expect(searchHits().length).toBeGreaterThan(0);
  expect(page()).toContain("Podobne słowa");

  // wykluczenie zdejmuje teksty z tym słowem
  await type(searchInput(), "latarnia");
  await until(() => searchHits().length > 1 && !page().includes("Pokazuję podobne"), "wyniki dla latarni");
  const all = searchHits().length;
  // trafienie poza treścią mówi, gdzie jest: tu w miejscu pisania
  expect(page()).toContain("Miejsce: Rozewie, pod latarnią");
  await type(searchInput(), "latarnia -tęsknota");
  await until(() => searchHits().length === all - 1, "o jeden tekst mniej");

  // rodzaj zbioru: same dzienniki
  await type(searchInput(), "latarnia");
  await until(() => searchHits().length === all, "znów wszystkie");
  await click(button("Dzienniki"));
  await until(() => searchHits().length > 0 && searchHits().length < all, "tylko dzienniki");
  expect(searchHits().every((hit) => hit.textContent?.includes("Podróże"))).toBe(true);
  await click(button("Wszystko"));
  await until(() => searchHits().length === all, "wszystkie rodzaje");

  // tekst w koszu jest poza wynikami, dopóki autor nie poprosi
  await act(async () => {
    sync.dispatch("work.trashed", { workId: "pod1" });
  });
  await until(() => searchHits().length === all - 1, "bez tekstu z kosza");
  await click(button("Też w koszu"));
  await until(() => searchHits().length === all, "z koszem");
  expect(page()).toContain("w koszu");

  // nic nie pasuje: jasny komunikat zamiast pustej listy
  await type(searchInput(), "hipopotam");
  await until(() => page().includes("Nic nie pasuje do „hipopotam”"), "brak wyników");
});

test("wyszukiwanie: pytanie do Claude daje odpowiedź ze źródłami, a źródło otwiera tekst na cytacie", async () => {
  await visit("#/szukaj/kto%20pilnuje%20latarni");
  await until(() => searchInput() !== null, "pole szukania");
  expect((searchInput() as HTMLInputElement).value).toBe("kto pilnuje latarni");
  await click(button(/Zapytaj Claude/));
  const answer = () => document.querySelector('[data-testid="search-answer"]');
  await until(() => answer()?.textContent?.includes("przykładowa odpowiedź") ?? false, "odpowiedź");
  const sources = [...(answer()?.querySelectorAll("ol button") ?? [])];
  expect(sources.length).toBeGreaterThan(0);
  expect(answer()?.textContent).toContain("„");
  await click(sources[0] as Element);
  await until(() => /^#\/w\/[^?]+\?szukaj=%22/.test(location.hash), "tekst otwarty na cytacie");
  await until(() => host.querySelectorAll(".cm-hit").length > 0, "cytat wyróżniony w tekście");
  expect(host.querySelector('[data-testid="find-count"]')?.textContent).toMatch(/^1 z \d+$/);
});

test("książka: konspekt trzyma kolejność, przyjmuje nowe rozdziały i daje się przestawiać", async () => {
  await visit(`#/z/${encodeURIComponent(BOOK)}`);
  expect(outline()).toEqual(["[Część pierwsza: Kantor]", "Kurs dnia", "Człowiek bez wtorków", "Szuflada", "[Część druga: Za torami]", "Biedni budzą się od nowa", "Księga główna", "Żółta firanka", "Kurs zamknięcia"]);
  expect(page()).toContain("19% z 1500 słów");

  const field = host.querySelector<HTMLInputElement>('input[aria-label="Tytuł nowego rozdziału albo części"]');
  await type(field, "Epilog");
  await submit(field?.form);
  expect(outline().at(-1)).toBe("Epilog");
  expect(field?.value).toBe("");
  expect(manuscript(library(), BOOK).chapters).toHaveLength(8);

  await menu(host.querySelector('button[aria-label="Działania: Kurs dnia"]'), "Przesuń niżej");
  expect(outline().slice(0, 3)).toEqual(["[Część pierwsza: Kantor]", "Człowiek bez wtorków", "Kurs dnia"]);
  expect(manuscript(library(), BOOK).chapters.map((w) => w.title).slice(0, 2)).toEqual(["Człowiek bez wtorków", "Kurs dnia"]);

  // rozdział odłożony na bok znika z rękopisu, ale nie z książki
  await menu(host.querySelector('button[aria-label="Działania: Epilog"]'), "Odłóż na bok");
  expect(outline()).not.toContain("Epilog");
  expect(manuscript(library(), BOOK).cut.map((w) => w.title)).toContain("Epilog");
});

test("książka składa się w jeden plik, a EPUB ma poprawny początek archiwum", async () => {
  await visit(`#/z/${encodeURIComponent(BOOK)}`);
  await click(button("Złóż książkę"));
  expect(page()).toContain("Podgląd · 5 rozdziałów");
  const preview = document.querySelector<HTMLIFrameElement>('iframe[title="Podgląd książki"]')?.getAttribute("srcdoc") ?? "";
  expect(preview).toContain("Rozdział 1. Kurs dnia");
  expect(preview).not.toContain("Żółta firanka");

  const shelf = shelfView(library(), BOOK);
  if (!shelf) throw new Error("Brak książki pokazowej");
  const source = bookSource(shelf, manuscript(library(), BOOK));
  expect(source.chapters.map((c) => c.part ?? c.title)).toEqual(["Część pierwsza: Kantor", "Kurs dnia", "Człowiek bez wtorków", "Szuflada", "Część druga: Za torami", "Biedni budzą się od nowa", "Księga główna"]);
  // część, z której autor nie zostawił żadnego rozdziału, nie trafia do książki
  const unfinished = new Set(manuscript(library(), BOOK).chapters.filter((w) => w.status !== "done").map((w) => w.id));
  expect(bookSource(shelf, manuscript(library(), BOOK), unfinished).chapters.map((c) => c.part ?? c.title)).toEqual(["Część pierwsza: Kantor", "Kurs dnia", "Człowiek bez wtorków"]);

  const archive = zip(epubFiles(source, DEFAULT_COMPILE, { id: "00000000-0000-4000-8000-000000000000", modified: "2026-12-20T00:00:00Z" }));
  // pierwszy wpis: „mimetype”, bez kompresji (metoda 0), zaraz po nagłówku lokalnym
  expect([...archive.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  expect(archive[8]).toBe(0);
  expect(strFromU8(archive.slice(30, 38))).toBe("mimetype");
  expect(strFromU8(archive.slice(38, 58))).toBe("application/epub+zip");
  const files = unzipSync(archive);
  expect(Object.keys(files)).toContain("META-INF/container.xml");
  expect(fileName("Żółta Łódź: opowieść")).toBe("zolta-lodz-opowiesc");
});

test("dziennik: wpisy z kilku dzienników na osi czasu, hurtowe przeniesienie do nowego dziennika", async () => {
  await visit("#/dziennik");
  expect(page()).toContain("Wszystkie wpisy");
  const journals = new Set(Object.values(library().shelves).filter((s) => s.kind === "journal").map((s) => s.name));
  const entries = Object.values(library().works).filter((w) => journals.has(w.shelf)).length;
  expect(entries).toBeGreaterThan(40);
  expect(page()).toContain(`${entries} wpis`);
  const months = [...host.querySelectorAll("main section > header h2")].map((el) => el.textContent ?? "");
  expect(months.length).toBeGreaterThanOrEqual(4);
  expect(months.some((m) => m.endsWith(String(new Date().getFullYear() - 3)))).toBe(true);

  await click(button("Zaznacz"));
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "pociag");
  await click(button("Zaznacz widoczne (2)"));
  await click(button("Przenieś do…"));
  const name = document.querySelector<HTMLInputElement>("#move-new-name");
  await type(name, "Kolej");
  await submit(name?.form);

  expect(library().shelves.Kolej?.kind).toBe("journal");
  expect(library().works.pod2?.shelf).toBe("Kolej");
  expect(library().works.sen5?.shelf).toBe("Kolej");
  expect(shelfView(library(), "Sennik")?.works).toHaveLength(4);
  expect(page()).toContain("Przeniesiono 2 teksty do „Kolej”.");
});

test("hurtowe „Do kosza”: przywrócenie obiecane jest tekstom z treścią, puste po prostu znikają", async () => {
  // pusty wpis w tym samym dzienniku co wpisy z treścią
  const shelf = library().works.pod2?.shelf ?? "";
  await act(async () => {
    sync.dispatch("work.created", { workId: "pusty1", revisionId: "rp1", title: "", shelf, date: "2026-11-30", text: "", origin: "editor" });
  });
  await visit("#/dziennik");
  await click(button("Zaznacz"));
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "pociag");
  await click(button("Zaznacz widoczne (2)"));
  await click(button("Do kosza"));
  expect(sync.getState().notice?.text).toBe("2 teksty trafiły do kosza. Przywrócisz je w Ustawieniach.");
  expect(library().works.pod2?.trashed).toBe(true);

  await click(button("Zaznacz"));
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "");
  await click(button(/^Zaznacz widoczne \(\d\d+\)$/));
  await click(button("Do kosza"));
  expect(library().works.pusty1?.trashed).toBe(true);
  expect(sync.getState().notice?.text).toMatch(/^\d+ tekst(y trafiły|ów trafiło) do kosza\. Przywrócisz je w Ustawieniach\. 1 pusty tekst został usunięty\.$/);
});

test("wpis dziennika pokazuje godzinę i miejsce pisania, a szczegóły tekstu pozwalają je zmienić", async () => {
  await visit("#/dziennik");
  const row = [...host.querySelectorAll("main a")].find((a) => a.textContent?.includes("Rozewie, latarnia"));
  expect(row?.textContent).toContain("16:10 · Rozewie, pod latarnią");
  // Wpis z tego samego dnia o wcześniejszej godzinie stoi niżej: oś czasu biegnie od najnowszego.
  expect(library().works.pod1?.time).toBe("16:10");

  await open("pod1");
  await click(button(/16:10 · Rozewie/));
  expect(document.body.textContent).toContain("Szczegóły tekstu");
  await type(document.querySelector("#work-place"), "Rozewie, klif");
  await type(document.querySelector("#work-time"), "");
  await submit(document.querySelector<HTMLInputElement>("#work-place")?.form);
  expect(library().works.pod1?.place).toBe("Rozewie, klif");
  expect(library().works.pod1?.time).toBeUndefined();

  // Rok wpisywany z klawiatury: przeglądarka podaje po drodze 0002, 0020, 0201 i wreszcie 2012.
  // Data zapisuje się dopiero, gdy autor wyjdzie z pola.
  const dated = library().works.pod1?.updatedAt;
  const field = () => host.querySelector('input[aria-label="Data wpisu"]');
  for (const partial of ["0002-01-01", "0020-01-01", "0201-01-01", "2012-01-01"]) await type(field(), partial);
  expect(library().works.pod1?.updatedAt).toBe(dated);
  await act(async () => {
    field()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(library().works.pod1?.date).toBe("2012-01-01");
});

test("nowy dziennik zakłada się z paska bocznego i od razu otwiera", async () => {
  await click(button("Dodaj: dziennik"));
  expect(page()).toContain("Nowy zbiór");
  const name = document.querySelector<HTMLInputElement>("#new-shelf-name");
  await type(name, "Wdzięczność");
  await submit(name?.form);
  expect(library().shelves["Wdzięczność"]?.kind).toBe("journal");
  expect(decodeURIComponent(location.hash)).toBe("#/z/Wdzięczność");
  expect(page()).toContain("Ten dziennik jest jeszcze pusty");
});

test("rozdział pokazuje miejsce w książce i prowadzi do sąsiednich rozdziałów", async () => {
  await open("kp3");
  expect(page()).toContain("Rozdział 3 z 7");
  expect(host.querySelector('a[aria-label="Poprzedni rozdział: Człowiek bez wtorków"]')?.getAttribute("href")).toBe("#/w/kp2");
  expect(host.querySelector('a[aria-label="Następny rozdział: Biedni budzą się od nowa"]')?.getAttribute("href")).toBe("#/w/kp4");
  await menu(host.querySelector('button[aria-label="Więcej działań"]'), "Tryb skupienia");
  expect(host.querySelector('[data-slot="sidebar"]')).toBeNull();
  await click(button("Wyjdź ze skupienia"));
  expect(host.querySelector('[data-slot="sidebar"]')).not.toBeNull();
});

test("nowy wpis, w którym nic nie powstało, znika po wyjściu; zaczęty zostaje, a kosz pokazuje treść", async () => {
  const opened = () => /^#\/w\/(.+)$/.exec(location.hash)?.[1] ?? "";
  const trashedRows = () => [...document.querySelectorAll('[data-testid="trashed-work"]')];

  // kliknięcie w dziennik na stronie głównej otwiera pusty wpis; powrót bez pisania go nie zostawia
  await click(button("Nowy wpis: Sennik"));
  await until(() => opened() !== "" && host.querySelector(".cm-content") !== null, "edytor nowego wpisu");
  const blank = opened();
  expect(library().works[blank]?.trashed).toBe(false);
  // ustawienia otwarte nad wpisem to jeszcze nie wyjście
  await visit("#/ustawienia/kosz");
  await wait(30);
  expect(library().works[blank]?.trashed).toBe(false);
  await visit("#/dziennik");
  await until(() => library().works[blank]?.trashed === true, "pusty wpis odłożony");

  // wpis, w którym coś powstało, zostaje
  await visit("#/");
  await click(button("Nowy wpis: Sennik"));
  await until(() => opened() !== "" && opened() !== blank, "drugi nowy wpis");
  const kept = opened();
  await act(async () => {
    sync.dispatch("work.updated", { workId: kept, title: "Sen o kutrze" });
  });
  await visit("#/dziennik");
  await wait(60);
  expect(library().works[kept]?.trashed).toBe(false);

  // kosz: pustego wpisu nie ma, a tekst z treścią da się przeczytać przed przywróceniem
  await act(async () => {
    sync.dispatch("work.trashed", { workId: "latarnik" });
  });
  await visit("#/ustawienia/kosz");
  await until(() => trashedRows().length > 0, "kosz");
  expect(trashedRows().map((row) => row.querySelector("p")?.textContent)).toEqual(["Latarnik"]);
  const row = trashedRows()[0] as Element;
  expect(row.textContent).toContain("Opowiadania");
  expect(row.textContent).toContain("Latarnik z Rozewia nie lubił mgły");
  await click(button("Podgląd", row));
  expect(row.querySelector(".prose-text")?.textContent).toBe(library().works.latarnik?.text);
  await click(button("Zwiń", row));
  expect(row.querySelector(".prose-text")).toBeNull();
  await click(button("Przywróć", row));
  expect(library().works.latarnik?.trashed).toBe(false);
  expect(trashedRows()).toEqual([]);
});

test("utwór otwiera się w edytorze, a historia pokazuje wersje i porównanie", async () => {
  await open("latarnik");
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]')?.value).toBe("Latarnik");
  expect(editorText()).toContain("Latarnik z Rozewia nie lubił mgły");

  await click(button("Historia"));
  await until(() => (host.textContent ?? "").includes("pierwszy szkic"), "lista wersji");
  expect(host.textContent).toContain("4 wersje");
  expect(host.textContent).toContain("bieżąca");

  const labelled = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("pierwszy szkic"));
  expect(labelled).toBeDefined();
  await click(labelled as Element);
  await until(() => host.querySelector(".diff ins") !== null, "porównanie wersji");
  expect(host.querySelector(".diff ins")?.textContent).toContain("Wspinał się po schodach");
  expect(host.textContent).toContain("Wróć do pisania");
});

test("korekta: przyjęta poprawka zmienia tekst i tworzy wersję oznaczoną jako poprawki Claude", async () => {
  await open("latarnik");
  await click(button("Korekta"));
  await click(button("Sprawdź tekst"));
  await until(() => (host.textContent ?? "").includes("Zostało: 4 poprawki"), "lista poprawek", 8000);
  expect(host.querySelectorAll(".cm-suggestion").length).toBeGreaterThan(0);

  const before = sync.getState().library.works.latarnik?.revisionCount ?? 0;
  await click(button(/^Popraw$/));
  expect(editorText()).toContain("Mówił, że mgła to morze, które zapomniało, gdzie");
  expect(host.textContent).toContain("Zostało: 3 poprawki");

  // wyjście z utworu zapisuje wersję od razu
  await act(async () => {
    location.hash = "#/";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await until(() => (sync.getState().library.works.latarnik?.revisionCount ?? 0) === before + 1, "nowa wersja");
  expect(sync.getState().library.works.latarnik?.text).toContain("Mówił, że mgła");
  await until(() => sync.getState().pendingCount === 0, "potwierdzenie z serwera");
  const revisions = await sync.backend.revisions("latarnik");
  expect(revisions[0]?.origin).toBe("ai");
  expect(revisions[0]?.note).toBe("Korekta: 1 poprawka");
});

test("zapisek z Zebranych staje się nowym tekstem w wybranym zbiorze", async () => {
  await visit("#/zebrane");
  await until(() => host.querySelector('[data-capture="c1"] textarea') !== null, "zebrane");
  const card = host.querySelector('[data-capture="c1"]');
  expect(card?.querySelector("textarea")?.value).toContain("Najtrudniej jest zgasić światło");
  await click(button("Nowy tekst", card as Element));
  await click(button("Utwórz tekst", card as Element));
  await until(() => location.hash.startsWith("#/w/"), "przejście do nowego utworu");
  const created = Object.values(sync.getState().library.works).find((w) => w.text.includes("Najtrudniej jest zgasić światło"));
  expect(created?.shelf).toBe("Opowiadania");
  expect(created?.date).toBeNull();
  expect(sync.getState().library.captures.c1?.status).toBe("filed");
});

test("zdjęcie kartki: propozycja zbioru i tytułu, data z kartki, odłożenie jednym kliknięciem", async () => {
  await visit("#/zebrane");
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "foto", kind: "photo", text: "", blobs: [] });
  });
  const hint = () => host.querySelector('[data-capture="foto"] [data-testid="capture-suggestion"]');
  await until(() => hint() !== null, "propozycja dla zapisku");
  expect(hint()?.textContent).toContain("Pasuje do: Pomysły (teczka) jako „Schody w latarni”");
  expect(hint()?.textContent).toMatch(/Na kartce: \d{1,2} \S+ \d{4}, 21:40\./);
  const card = hint()?.closest("article") as Element;

  // formularz „Nowy tekst” jest wypełniony propozycją, ale autor może ją zmienić
  await click(button("Nowy tekst", card));
  expect(card.querySelector<HTMLInputElement>('input[placeholder="Można nadać później"]')?.value).toBe("Schody w latarni");
  await click(button("Anuluj", card));

  await click(button("Odłóż do: Pomysły", card));
  await until(() => location.hash.startsWith("#/w/"), "przejście do nowego utworu");
  const capture = sync.getState().library.captures.foto;
  const work = sync.getState().library.works[capture?.workId ?? ""];
  expect([capture?.status, work?.shelf, work?.title, work?.date]).toEqual(["filed", "Pomysły", "Schody w latarni", null]);
  // zdarzenie dociera do serwera chwilę po zapisaniu na urządzeniu
  let revisions = await sync.backend.revisions(work?.id ?? "");
  for (let i = 0; i < 40 && revisions.length === 0; i++) {
    await wait(50);
    revisions = await sync.backend.revisions(work?.id ?? "");
  }
  expect(revisions[0]?.note).toMatch(/^Z zapisku \(zdjęcie\), na kartce: .*21:40$/);
});

test("seria zdjęć: kartki dzielą się na zapiski, a wpis z innego dnia trafia do Zebranych osobno", async () => {
  // układanie kartek w oknie dodawania
  const pages = ["a", "b", "c", "d"].map((name, i) => ({ name, startsNew: i === 2 }));
  const names = (list: { name: string }[][]) => list.map((group) => group.map((page) => page.name).join(""));
  expect(names(groupPages(pages))).toEqual(["ab", "cd"]);
  // przesunięcie kartki nie rusza granicy zapisków, a usunięcie pierwszej kartki zapisku oddaje granicę następnej
  expect(names(groupPages(movePage(pages, 1, 1)))).toEqual(["ac", "bd"]);
  expect(names(groupPages(removePage(pages, 2)))).toEqual(["ab", "d"]);
  expect(names(groupPages(removePage(pages, 0)))).toEqual(["b", "cd"]);
  expect(movePage(pages, 0, -1)).toBe(pages);

  await visit("#/zebrane");
  const blob = (name: string) => ({ sha: name.repeat(64).slice(0, 64), mime: "image/jpeg", size: 1, name: `${name}.jpg` });
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "seria", kind: "photo", text: "", blobs: [blob("a"), blob("b"), blob("c")], split: true });
  });
  const parts = () => Object.values(library().captures).filter((capture) => capture.id === "seria" || capture.from === "seria");
  await until(() => parts().length === 2 && parts().every((capture) => capture.suggestion), "dwa zapiski z jednej serii", 8000);
  const second = parts().find((capture) => capture.from === "seria");
  expect(second?.status).toBe("ready");
  expect(second?.blobs.map((b) => b.name)).toEqual(["c.jpg"]);
  expect(second?.text).toContain("Latarnik");
  expect(second?.suggestion?.time).toBe("06:30");
  expect(page()).toContain("z tej samej serii zdjęć");
  // przeglądarka nie może sama podać się za zapisek wydzielony z serii
  expect(sync.dispatch("capture.added", { captureId: "lewy", kind: "photo", text: "", blobs: [], from: "seria" })).toMatch(/po stronie serwera/);
});

test("ustawienia: sekcje w oknie nad widokiem, wyszukiwarka i informacje o projekcie", async () => {
  await visit("#/z/Sennik");
  await visit("#/ustawienia");
  const dialog = () => document.querySelector('[role="dialog"]');
  await until(() => dialog() !== null, "okno ustawień");
  // pod oknem zostaje widok, z którego przyszedł autor
  expect(host.querySelector("h1")?.textContent).toContain("Sennik");
  const nav = [...(dialog()?.querySelectorAll('nav[aria-label="Sekcje ustawień"] a') ?? [])].map((a) => a.textContent?.trim());
  expect(nav).toEqual(["Wygląd", "Pisanie", "Skróty klawiszowe", "To urządzenie", "Biblioteka", "Kopie", "AI i dyktowanie", "Kosz", "Serwer", "O projekcie"]);

  const found = async (query: string) => {
    await type(dialog()?.querySelector('input[aria-label="Szukaj w ustawieniach"]'), query);
    return [...(dialog()?.querySelectorAll('nav[aria-label="Sekcje ustawień"] a') ?? [])].map((a) => a.textContent?.trim());
  };
  expect(await found("licencja")).toEqual(["O projekcie"]);
  // sekcję znajduje też nazwa jej grupy, także wpisana bez polskich znaków
  expect(await found("prywatnosc")).toEqual(["O projekcie"]);

  await visit("#/ustawienia/o-projekcie");
  // każda sprawa ma własną grupę z nagłówkiem, jak w pozostałych sekcjach ustawień
  const groups = () => [...(dialog()?.querySelectorAll("section") ?? [])];
  const heading = (section: Element) => section.querySelector("h3")?.textContent?.trim();
  const group = (title: string) => groups().find((section) => heading(section) === title);
  await until(() => group("Wersja") !== undefined, "sekcja o projekcie");
  expect(groups().map(heading)).toEqual(["Skryba", "Wersja", "Prywatność", "Licencje", "Strony projektu"]);
  expect(group("Skryba")?.textContent).toContain("Warsztat pisarski na komputer i telefon.");
  expect(group("Wersja")?.textContent).toContain("0.0.0 · abc1234 · pokazowa");
  expect(group("Prywatność")?.textContent).toContain("Teksty zostają w bazie tego serwera.");
  // każda droga, którą coś trafia do Claude, ma własny wiersz: narzędzia, zapiski ze zdjęć i nagrań, pytanie do biblioteki
  expect(group("Prywatność")?.textContent).toMatch(/Serwer.*Dostawca AI.*Narzędzia AI.*Zdjęcia i nagrania.*Wyszukiwanie/s);
  expect(group("Prywatność")?.textContent).toContain("pytanie do tekstu");
  expect(group("Prywatność")?.textContent).toContain("początki wcześniej odłożonych zapisków");
  expect(group("Prywatność")?.textContent).toContain("kilka zdań o autorze: te, które wpiszesz w „AI i dyktowanie”, a bez nich te z konfiguracji serwera");
  // wysyłka kopii poza serwer to też miejsce, do którego trafiają teksty
  expect(group("Prywatność")?.textContent).toContain("wszystkie teksty wychodzą tam otwartym tekstem razem z wcześniejszymi wersjami");
  // dopytanie i propozycja opisu niosą więcej niż samo pytanie albo sam tekst, i notka mówi co
  expect(group("Prywatność")?.textContent).toContain("Dopytanie niesie też wcześniejsze pytania i odpowiedzi z tej samej rozmowy.");
  expect(group("Prywatność")?.textContent).toContain("fragmenty, na które wskazała poprzednia odpowiedź");
  expect(group("Prywatność")?.textContent).toContain("Propozycja tytułu, streszczenia i etykiet wysyła otwarty tekst z jego tytułem i etykietami oraz nazwy etykiet używanych w bibliotece.");
  expect(group("Licencje")?.textContent).toContain("MIT");

  // tekst licencji Snowball idzie razem z aplikacją i rozwija się na żądanie
  expect(group("Licencje")?.querySelector("pre")).toBeNull();
  await click(button("Pokaż licencję"));
  expect(group("Licencje")?.querySelector("pre")?.textContent).toMatch(/^Copyright \(c\) 2001, Dr Martin Porter/);
  expect(button("Ukryj licencję").getAttribute("aria-expanded")).toBe("true");
  await click(button("Ukryj licencję"));
  expect(group("Licencje")?.querySelector("pre")).toBeNull();

  // odnośniki na zewnątrz stoją w jednej grupie i nigdzie indziej; wersja pokazowa nie odsyła sama do siebie
  const hrefs = (scope: Element | null | undefined) => [...(scope?.querySelectorAll("a[target=_blank]") ?? [])].map((a) => a.getAttribute("href"));
  const links = ["https://example.org/skryba", "https://example.org/skryba/blob/main/CHANGELOG.md", "https://example.org/skryba/issues"];
  expect(hrefs(group("Strony projektu"))).toEqual(links);
  expect(hrefs(dialog())).toEqual(links);

  // miejsce na wynik sprawdzenia stoi pod numerem wersji, zanim cokolwiek w nim będzie: czytnik ekranu ogłasza zmianę tylko tam, gdzie już je zna
  const status = () => group("Wersja")?.querySelector('[role="status"]');
  expect(status()?.textContent).toBe("");
  // sprawdzenie aktualizacji zawsze kończy się czytelną odpowiedzią; tutaj nie ma serwera, więc odmowną
  await click(button("Sprawdź aktualizacje"));
  await until(() => /Nie udało się sprawdzić|Masz najnowszą wersję/.test(status()?.textContent ?? ""), "wynik sprawdzenia aktualizacji");

  // zamknięcie cofa historię przeglądarki do widoku spod okna, a ta robi to z opóźnieniem
  await click(button("Zamknij"));
  await until(() => location.hash === "#/z/Sennik", "powrót do widoku spod okna");
  expect(dialog()).toBeNull();
});

test("ustawienia: paleta i skład tekstu zmieniają wygląd od razu, dzienny cel trafia do biblioteki", async () => {
  await visit("#/ustawienia/wyglad");
  await until(() => document.querySelector('[role="radiogroup"][aria-label="Paleta"]') !== null, "palety");
  const palette = [...document.querySelectorAll('[aria-label="Paleta"] [role="radio"]')].find((el) => el.textContent?.includes("Atrament"));
  await click(palette as Element);
  expect(document.documentElement.dataset.palette).toBe("atrament");
  expect(palette?.getAttribute("aria-checked")).toBe("true");

  await visit("#/ustawienia/pisanie");
  await until(() => document.querySelector('[aria-label="Krój pisma"]') !== null, "skład tekstu");
  await click(button("Maszynowy"));
  expect(document.documentElement.style.getPropertyValue("--editor-font")).toContain("monospace");
  expect(JSON.parse(localStorage.getItem("skryba.prefs") ?? "{}")).toMatchObject({ palette: "atrament", font: "mono" });
  await click(button("Przywróć domyślne"));
  expect(document.documentElement.style.getPropertyValue("--editor-font")).toBe("var(--font-serif)");

  const goal = document.querySelector<HTMLInputElement>('input[aria-label="Dzienny cel słów"]');
  expect(goal?.value).toBe("300");
  await type(goal, "750");
  await act(async () => {
    goal?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(library().prefs.dailyGoal).toBe(750);
});

test("ustawienia: model i rozumowanie Claude raz dla wszystkich albo osobno dla zadań", async () => {
  await visit("#/ustawienia/claude");
  const selects = (prefix: string) => [...document.querySelectorAll(`[aria-label^="${prefix}"]`)].map((el) => el.getAttribute("aria-label"));
  await until(() => selects("Model: ").length > 0, "wybór modelu");
  expect(selects("Model: ")).toEqual(["Model: Wszystkie zadania"]);
  expect(selects("Rozumowanie: ")).toEqual(["Rozumowanie: Wszystkie zadania"]);
  expect(page()).toContain("Model Claude Opus 5.6.");
  expect(page()).toContain("Dobrane do zadania");

  // wspólny wybór zapisany na innym urządzeniu widać od razu
  await act(async () => {
    expect(sync.dispatch("prefs.set", { ai: { all: { model: "claude-sonnet-5-6", effort: "high" } } })).toBeNull();
  });
  await until(() => page().includes("Model Claude Sonnet 5.6."), "podsumowanie po zmianie");
  expect(document.querySelector('[aria-label="Rozumowanie: Wszystkie zadania"]')?.textContent).toContain("Wnikliwe");

  // podział na zadania zaczyna od wspólnego wyboru, więc nic nie zmienia się bez decyzji autora
  const scope = [...document.querySelectorAll('[aria-label="Zakres wyboru modelu"] [role="radio"]')];
  await click(scope.find((el) => el.textContent?.includes("Osobno")) as Element);
  expect(library().prefs.ai?.perTask).toBe(true);
  expect(library().prefs.ai?.tasks?.photo).toEqual({ model: "claude-sonnet-5-6", effort: "high" });
  expect(library().prefs.ai?.tasks?.describe).toEqual({ model: "claude-sonnet-5-6", effort: "high" });
  expect(selects("Model: ")).toEqual([
    "Model: Korekta",
    "Model: Słownik",
    "Model: Spójność",
    "Model: Pytania do tekstu",
    "Model: Opis tekstu",
    "Model: Pytania do biblioteki",
    "Model: Zdjęcia rękopisów",
    "Model: Porządkowanie zapisków",
  ]);

  await act(async () => {
    sync.dispatch("prefs.set", { ai: { ...library().prefs.ai, tasks: { ...library().prefs.ai?.tasks, define: { model: "claude-haiku-5-5" } } } });
  });
  await until(() => page().includes("Modele dobrane do zadań"), "różne modele");
  expect(page()).toContain("Claude Haiku 5.5, Claude Sonnet 5.6");
  // słownik bez własnego namysłu pokazuje, jaki jest dla niego domyślny
  expect(document.querySelector('[aria-label="Rozumowanie: Słownik"]')?.textContent).toContain("Szybkie (domyślne)");

  await click(button("Przywróć domyślne"));
  expect(library().prefs.ai).toBeUndefined();
  expect(selects("Model: ")).toEqual(["Model: Wszystkie zadania"]);
  expect(page()).toContain("Model Claude Opus 5.6.");
});

test("statystyki: słowa w zakresie, podział na zbiory, filtr zbioru i zużycie Claude", async () => {
  await visit("#/statystyki");
  const dialog = () => document.querySelector('[role="dialog"]');
  await until(() => dialog()?.querySelector('[data-testid="stats-total"]') != null, "statystyki");
  const total = () => Number((dialog()?.querySelector('[data-testid="stats-total"]')?.textContent ?? "").replace(/\s/g, ""));
  const now = new Date();
  const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const from = new Date(now);
  from.setDate(from.getDate() - 29);
  const expected = writingStats(library(), { from: day(from), to: day(now) });
  expect(expected.total).toBeGreaterThan(2000);
  expect(total()).toBe(expected.total);
  const text = dialog()?.textContent ?? "";
  for (const part of ["Poranne strony", "Kalendarz pisania", "Pora dnia", "Skąd przyszły słowa", "Na czym piszesz", "Zestawienie", "Seria"]) expect(text).toContain(part);

  await click(button("7 dni"));
  const week = total();
  expect(week).toBeLessThan(expected.total);
  await click(button("Rok"));
  expect(total()).toBeGreaterThan(expected.total);
  expect(dialog()?.textContent).toContain("tydzień po tygodniu");

  await click(button("AI"));
  expect(dialog()?.textContent).toContain("Koszt w dolarach tydzień po tygodniu");
  expect(dialog()?.textContent).toContain("26 zapytań");
  expect(dialog()?.textContent).not.toContain("claude-opus-5-6");
  await click(button("Model"));
  expect(dialog()?.textContent).toContain("claude-opus-5-6");
});

test("locate: poprawki nie nachodzą na siebie i znikają, gdy fragmentu już nie ma", () => {
  const text = "Ala ma kota. Ala ma psa.";
  const found = locate(text, [
    { key: 0, original: "Ala ma", replacement: "Ola ma", category: "styl", explanation: "" },
    { key: 1, original: "Ala ma", replacement: "Ela ma", category: "styl", explanation: "" },
    { key: 2, original: "nie ma tego", replacement: "x", category: "styl", explanation: "" },
    { key: 3, original: "kota", replacement: "kota", category: "styl", explanation: "" },
  ]);
  expect(found.map((f) => [f.key, f.from])).toEqual([[0, 0], [1, 13]]);
});

test("groupSessions: autozapisy z jednego urządzenia łączą się, nazwane wersje stoją osobno", () => {
  const rev = (id: string, at: string, extra: object = {}) => ({ id, seq: 0, at, device: "Mac", origin: "editor" as const, words: 1, chars: 1, ...extra });
  const sessions = groupSessions([
    rev("d", "2026-12-20T10:30:00"),
    rev("c", "2026-12-20T10:20:00"),
    rev("b", "2026-12-20T10:10:00", { label: "szkic" }),
    rev("a", "2026-12-20T08:00:00"),
    rev("z", "2026-12-19T23:55:00", { device: "iPhone" }),
  ]);
  expect(sessions.map((s) => s.revisions.map((r) => r.id))).toEqual([["d", "c"], ["b"], ["a"], ["z"]]);
});

test("statystyki: kolumny wykresu rosną z zakresem — od dni po lata", () => {
  const span = (count: number) => daysBetween("2000-01-01", shiftDay("2000-01-01", count - 1)).map((day) => ({ day }));
  expect(buckets(span(30)).unit).toBe("day");
  expect(buckets(span(365)).unit).toBe("week");
  expect(buckets(span(4700)).unit).toBe("month");
  const years = buckets(span(9852));
  expect(years.unit).toBe("year");
  expect(years.list.slice(0, 2).map((bucket) => bucket.tick)).toEqual(["2000", "2001"]);
  expect(years.list.at(-1)?.label).toBe("2026");
  expect(years.list.reduce((sum, bucket) => sum + bucket.days.length, 0)).toBe(9852);
});

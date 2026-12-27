import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_QUESTIONS, MAX_QUESTION_TEXT, MAX_TEMPLATE_NAME, STARTER_QUESTIONS, libraryFiles, nextQuestion, questionOfDay, templateCursor } from "@skryba/core";
import { today } from "../src/lib/actions.ts";
import { rememberSkipped, skippedIn } from "../src/lib/choice.ts";
import { zip } from "../src/lib/files.ts";
import { href, routeOf } from "../src/lib/router.ts";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, host, key, launch, menu, openWork, page, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

// Każdy test prowadzi całą aplikację przez kilkanaście kroków i na zajętej maszynie nie mieści się w domyślnych
// 20 s. Test przerwany przez limit działa dalej w tle i psuje wszystkie następne w pliku, więc limit jest tu tylko
// ostatnią deską: o tym, że coś nie działa, mówi wcześniej `until` (8 s na krok).
vi.setConfig({ testTimeout: 120_000 });

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const TRAVELS = `#/z/${encodeURIComponent("Podróże")}`;
const journal = (name: string, extra: object = {}) => draft("shelf.set", { shelf: name, kind: "journal", ...extra });
const entry = (id: string, date: string, text: string, extra: object = {}) => created(id, "", text, { shelf: "Podróże", date, ...extra }, `${date}T09:00:00.000Z`);
const library = () => sync.getState().library;

/** Karta „Tego dnia w poprzednich latach” pokazuje wpis z listy drugi raz, gdy test biegnie w rocznicę jego daty. */
const isMemory = (link: Element) => link.closest("section")?.querySelector("h2")?.textContent === "Tego dnia w poprzednich latach";

/** Wpisy widoczne na liście dziennika, w kolejności z ekranu. */
const listed = () => [...host.querySelectorAll<HTMLAnchorElement>('main a[href^="#/w/"]')].filter((a) => !isMemory(a)).map((a) => decodeURIComponent((a.getAttribute("href") ?? "").slice(4)));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const more = () => host.querySelector('button[aria-label="Więcej działań"]');
const chip = () => host.querySelector<HTMLElement>('[data-testid="place-chip"]');

/** Autor naciska odnośnik: działa to, co odnośnik robi przy kliknięciu, a potem zmienia się adres. */
async function follow(link: Element | null | undefined): Promise<void> {
  if (!(link instanceof HTMLAnchorElement)) throw new Error(`Brak odnośnika\n${page().slice(0, 600)}`);
  const target = link.getAttribute("href") ?? "";
  await click(link);
  if (location.hash !== target) await visit(target);
}

const submit = (form: HTMLFormElement | null | undefined) =>
  act(async () => {
    if (!form) throw new Error("Brak formularza");
    form.requestSubmit();
  });

/** Dziennik podróży: jedno miejsce w trzech pisowniach, drugie o nazwie zawierającej pierwsze, wpis bez miejsca i wpis w koszu. */
function travels() {
  const server = fakeServer();
  server.seed(
    journal("Podróże"),
    entry("a", "2026-03-01", "Latarnia świeci nad portem.", { place: "Hel" }),
    entry("b", "2026-03-05", "Kutry wracają przed zmrokiem.", { place: "hel" }),
    entry("c", "2026-04-11", "Latarnia zgasła na chwilę.", { place: "Hel" }),
    entry("d", "2026-02-02", "Rynek pod śniegiem.", { place: "Chełm" }),
    entry("e", "2026-05-20", "Dzień bez podróży."),
    entry("f", "2026-06-01", "Wpis wyrzucony.", { place: "Hel" }),
    draft("work.trashed", { workId: "f" }),
  );
  return server;
}

test("adres dziennika niesie miejsce albo przegląd okresu", () => {
  expect(href({ name: "journal" })).toBe("#/dziennik");
  expect(href({ name: "journal", place: "Hel, stary port" })).toBe("#/dziennik?miejsce=Hel%2C%20stary%20port");
  expect(href({ name: "shelf", shelf: "Podróże", place: "Kraków" })).toBe("#/z/Podr%C3%B3%C5%BCe?miejsce=Krak%C3%B3w");
  expect(routeOf("#/dziennik?miejsce=Hel%2C%20stary%20port")).toEqual({ name: "journal", place: "Hel, stary port" });
  expect(routeOf("#/z/Podr%C3%B3%C5%BCe?miejsce=Krak%C3%B3w")).toEqual({ name: "shelf", shelf: "Podróże", place: "Kraków" });
  // Nazwa ze znakami, które w adresie coś znaczą, wraca taka sama.
  for (const place of ["Kawiarnia „Pod Zegarem”", "A&B? #1 + 2/3", "100% ciszy", "  z odstępami  "]) {
    expect(routeOf(href({ name: "journal", place }))).toEqual({ name: "journal", place: place.trim() });
  }
  // Puste miejsce to po prostu dziennik.
  expect(href({ name: "journal", place: "   " })).toBe("#/dziennik");
  expect(routeOf("#/dziennik?miejsce=")).toEqual({ name: "journal" });
  expect(routeOf("#/z/Sennik")).toEqual({ name: "shelf", shelf: "Sennik" });
});

test("lista miejsc: od najczęstszego, pisownie razem, a wybór pokazuje tylko wpisy z tego miejsca", async () => {
  const server = travels();
  await launch(server.backend, TRAVELS);
  await until(() => listed().length === 5, "wpisy dziennika");

  await click(button("Miejsca"));
  await until(() => dialog() !== null, "okno miejsc");
  const places = () => [...(dialog()?.querySelectorAll("li a") ?? [])].map((a) => a.textContent?.replace(/\s+/g, " ").trim());
  // „hel” i „Hel” to jedno miejsce pod częstszą pisownią; wpis z kosza się nie liczy, a Chełm nie jest Helem.
  expect(places()).toEqual(["Hel3 wpisy · ostatni 11 kwietnia 2026", "Chełm1 wpis · ostatni 2 lutego 2026"]);

  await follow(dialog()?.querySelector("li a"));
  await until(() => dialog() === null, "zamknięcie okna miejsc");
  expect(location.hash).toBe(`${TRAVELS}?miejsce=Hel`);
  await until(() => listed().length === 3, "wpisy z jednego miejsca");
  expect(listed()).toEqual(["c", "b", "a"]);
  expect(chip()?.textContent).toContain("Hel");
  expect(chip()?.textContent).toContain("3 wpisy");
  expect(button("Miejsca").getAttribute("aria-pressed")).toBe("true");

  // Filtr szuka już tylko wśród wpisów z tego miejsca.
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "latarnia");
  await until(() => listed().length === 2, "filtr w obrębie miejsca");
  expect(listed()).toEqual(["c", "a"]);
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "rynek");
  await until(() => page().includes("Żaden wpis z miejsca „Hel” nie pasuje do „rynek”."), "pusty wynik w miejscu");
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "");

  // Otwarty wpis i „wstecz”: lista jest dalej zawężona, bo miejsce jest w adresie.
  await visit("#/w/a");
  await until(() => host.querySelector(".cm-editor") !== null, "otwarty wpis");
  await visit(`${TRAVELS}?miejsce=Hel`);
  await until(() => listed().length === 3, "powrót do miejsca");

  await follow(chip()?.querySelector("a"));
  await until(() => listed().length === 5, "wszystkie wpisy");
  expect(chip()).toBeNull();
  expect(location.hash).toBe(TRAVELS);
});

test("miejsce w adresie pasuje w każdej pisowni, a nieznane mówi, że nie ma takich wpisów", async () => {
  const server = travels();
  await launch(server.backend, `${TRAVELS}?miejsce=${encodeURIComponent("CHELM")}`);
  await until(() => listed().length === 1, "wpis z Chełma");
  expect(listed()).toEqual(["d"]);
  // Nazwa jest ta, którą autor wpisał we wpisie, nie ta z adresu.
  expect(chip()?.textContent).toContain("Chełm");
  expect(chip()?.textContent).toContain("1 wpis");

  await visit(`${TRAVELS}?miejsce=Reda`);
  await until(() => page().includes("Żaden wpis nie ma miejsca „Reda”."), "komunikat o nieznanym miejscu");
  expect(listed()).toEqual([]);
  expect(chip()?.textContent).toContain("0 wpisów");
  await follow(chip()?.querySelector("a"));
  await until(() => listed().length === 5, "wyjście z nieznanego miejsca");
});

test("dziennik bez wpisów i dziennik bez miejsc: lista mówi, gdzie wpisać miejsce", async () => {
  const server = fakeServer();
  server.seed(journal("Podróże"), journal("Sennik"), created("s1", "", "Śniła mi się rzeka.", { shelf: "Sennik", date: "2026-01-03" }));
  await launch(server.backend, TRAVELS);
  await until(() => page().includes("Ten dziennik jest jeszcze pusty"), "pusty dziennik");
  await click(button("Miejsca"));
  await until(() => dialog() !== null, "okno miejsc");
  expect(dialog()?.textContent).toContain("Żaden wpis nie ma jeszcze miejsca");
  expect(dialog()?.querySelector("li")).toBeNull();
  expect(dialog()?.querySelector("input")).toBeNull();
  await click(button("Zamknij", dialog() ?? document));
  await until(() => dialog() === null, "zamknięcie");

  // Dziennik z wpisem, ale bez miejsca, mówi to samo.
  await visit(`#/z/${encodeURIComponent("Sennik")}`);
  await until(() => listed().length === 1, "dziennik z jednym wpisem");
  await click(button("Miejsca"));
  await until(() => dialog() !== null, "okno miejsc");
  expect(dialog()?.textContent).toContain("Żaden wpis nie ma jeszcze miejsca");
});

test("wspólny widok dzienników liczy miejsca ze wszystkich, a lista nadąża za drugim urządzeniem", async () => {
  const server = travels();
  server.seed(journal("Sennik"), created("s1", "", "Śnił mi się port.", { shelf: "Sennik", date: "2026-07-01", place: "HEL" }), created("o1", "Poza dziennikiem", "Opowiadanie z Helu.", { place: "Hel" }));
  await launch(server.backend, "#/dziennik");
  await until(() => listed().length === 6, "wpisy obu dzienników");
  await click(button("Miejsca"));
  await until(() => dialog() !== null, "okno miejsc");
  const first = () => dialog()?.querySelector("li a")?.textContent?.replace(/\s+/g, " ").trim();
  // Cztery wpisy z dwóch dzienników; opowiadanie spoza dzienników nie należy do tego widoku.
  expect(first()).toBe("Hel4 wpisy · ostatni 1 lipca 2026");

  // Telefon dopisuje wpis z miejscem: lista liczy go od razu.
  await server.remote(entry("g", "2026-08-09", "Wieczór na molo.", { place: "Hel" }));
  await until(() => first() === "Hel5 wpisów · ostatni 9 sierpnia 2026", "wpis z telefonu na liście miejsc");

  await follow(dialog()?.querySelector("li a"));
  expect(location.hash).toBe("#/dziennik?miejsce=Hel");
  await until(() => listed().length === 5, "wpisy z miejsca w obu dziennikach");
  expect(listed()).toEqual(["g", "s1", "c", "b", "a"]);
});

test("długa lista miejsc ma własne szukanie, a bardzo długa nazwa zostaje cała", async () => {
  const server = fakeServer();
  const long = `Schronisko pod przełęczą ${"nad doliną ".repeat(20)}`.trim();
  const names = ["Kraków", "Gdynia", "Reda", "Puck", "Hel", "Jastarnia", "Jurata", "Chałupy", "Władysławowo", long];
  server.seed(journal("Podróże"), ...names.map((place, index) => entry(`p${index}`, `2026-05-${String(index + 1).padStart(2, "0")}`, `Wpis ${index}.`, { place })));
  await launch(server.backend, TRAVELS);
  await until(() => listed().length === names.length, "wpisy");
  await click(button("Miejsca"));
  await until(() => dialog() !== null, "okno miejsc");
  const places = () => [...(dialog()?.querySelectorAll("li a span span:first-child") ?? [])].map((el) => el.textContent);
  expect(places()).toHaveLength(names.length);
  expect(places()).toContain(long);

  const search = dialog()?.querySelector<HTMLInputElement>('input[aria-label="Szukaj miejsca"]');
  await type(search, "WLADYS");
  expect(places()).toEqual(["Władysławowo"]);
  await type(search, "zzz");
  expect(dialog()?.textContent).toContain("Nie ma miejsca o takiej nazwie.");
  await type(search, "przełęczą");
  await follow(dialog()?.querySelector("li a"));
  await until(() => listed().length === 1, "wpis z długiego miejsca");
  expect(routeOf(location.hash)).toEqual({ name: "shelf", shelf: "Podróże", place: long });
  expect(chip()?.querySelector("[title]")?.getAttribute("title")).toBe(long);
});

/** Menu przy polu „Miejsce” w szczegółach tekstu: przycisk i to, co podpowiada (menu po odczycie znów zamknięte). */
const placesButton = () => button("Miejsca używane w bibliotece", dialog() ?? document);
async function offeredPlaces(): Promise<(string | null)[]> {
  await act(async () => {
    placesButton().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const names = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.getAttribute("aria-label"));
  await escape();
  await until(() => document.querySelector('[role="menu"]') === null, "zamknięcie menu miejsc");
  return names;
}

test("szczegóły tekstu podpowiadają używane miejsca i wpisują częstszą pisownię", async () => {
  const server = travels();
  server.seed(entry("n", "2026-09-01", "Nowy wpis bez miejsca."));
  await openWork(server.backend, "n");
  await menu(more(), "Szczegóły tekstu");
  const field = () => document.querySelector<HTMLInputElement>("#work-place");
  await until(() => field() !== null, "okno szczegółów");
  // Najczęstsze miejsce pierwsze, każde raz. Zamknięcie menu nie zamyka okna.
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Hel", "Wpisz miejsce Chełm"]);
  expect(field()).not.toBeNull();

  // W trakcie pisania zostają te, które pasują, bez względu na wielkość liter i polskie znaki.
  await type(field(), "chel");
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Chełm"]);
  await type(field(), "hel");
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Hel", "Wpisz miejsce Chełm"]);
  // Nowe miejsce nie pasuje do żadnego: menu pokazuje znów najczęstsze, zamiast zostać puste.
  await type(field(), "Reda");
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Hel", "Wpisz miejsce Chełm"]);

  await type(field(), "hel");
  await menu(placesButton(), "Hel");
  expect(field()?.value).toBe("Hel");
  // Pisownia, która stoi w polu, nie wraca jako podpowiedź.
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Chełm"]);
  await submit(field()?.form);
  await settled();
  expect(server.library().works.n?.place).toBe("Hel");
  expect(library().works.n?.place).toBe("Hel");
});

test("pole miejsca bez używanych miejsc nie ma menu, a przy jedynym miejscu, które już w nim stoi, menu nie ma czego podać", async () => {
  const server = fakeServer();
  server.seed(journal("Podróże"), entry("a", "2026-03-01", "Pierwszy wpis, jeszcze bez miejsca."));
  await openWork(server.backend, "a");
  await menu(more(), "Szczegóły tekstu");
  const field = () => document.querySelector<HTMLInputElement>("#work-place");
  await until(() => field() !== null, "okno szczegółów");
  expect(hasButton("Miejsca używane w bibliotece", dialog() ?? document)).toBe(false);

  // Pierwsze miejsce biblioteki: po zapisie pole wpisu, który je ma, nie ma czego podpowiedzieć.
  await type(field(), "Hel");
  await submit(field()?.form);
  await settled();
  expect(server.library().works.a?.place).toBe("Hel");
  await menu(more(), "Szczegóły tekstu");
  await until(() => field() !== null, "okno szczegółów po zapisie");
  expect((placesButton() as HTMLButtonElement).disabled).toBe(true);
  // Inna pisownia w polu: jedyne miejsce wraca jako podpowiedź.
  await type(field(), "hel, port");
  expect((placesButton() as HTMLButtonElement).disabled).toBe(false);
  expect(await offeredPlaces()).toEqual(["Wpisz miejsce Hel"]);
});

const opened = () => decodeURIComponent(/^#\/w\/([^?]+)/.exec(location.hash)?.[1] ?? "");
const dice = () => button("Losowy wpis", host);

test("losowy wpis: otwiera wpis z treścią, nigdy ten sam dwa razy z rzędu", async () => {
  const server = travels();
  server.seed(entry("pusty", "2026-07-07", ""));
  await launch(server.backend, TRAVELS);
  await until(() => listed().length === 6, "wpisy dziennika");
  // Zawsze ta sama liczba losowa: bez pamięci o ostatnim wpisie los padałby co chwilę na ten sam.
  vi.spyOn(Math, "random").mockReturnValue(0);

  const drawn: string[] = [];
  for (let turn = 0; turn < 4; turn++) {
    await click(dice());
    await until(() => opened() !== "", "otwarty wylosowany wpis");
    drawn.push(opened());
    await visit(TRAVELS);
    await until(() => listed().length === 6, "powrót do dziennika");
  }
  // Pusty wpis i wpis z kosza nie padają, a po każdym losowaniu przychodzi inny wpis.
  expect(drawn.every((id) => ["a", "b", "c", "d", "e"].includes(id))).toBe(true);
  expect(drawn.some((id, index) => id === drawn[index - 1])).toBe(false);
  expect(new Set(drawn).size).toBe(2);
});

test("losowy wpis: z jednym wpisem otwiera go za każdym razem, a bez treści nie ma czego losować", async () => {
  const server = fakeServer();
  server.seed(journal("Podróże"), journal("Sennik"), entry("jedyny", "2026-03-01", "Jedyny wpis."), created("s1", "", "", { shelf: "Sennik", date: "2026-01-03" }));
  await launch(server.backend, TRAVELS);
  await until(() => listed().length === 1, "dziennik z jednym wpisem");
  for (let turn = 0; turn < 2; turn++) {
    await click(dice());
    await until(() => opened() === "jedyny", "jedyny wpis");
    await visit(TRAVELS);
    await until(() => listed().length === 1, "powrót do dziennika");
  }

  // Dziennik, w którym jest tylko pusty wpis: przycisk jest, ale nieczynny.
  await visit(`#/z/${encodeURIComponent("Sennik")}`);
  await until(() => listed().length === 1, "dziennik z pustym wpisem");
  expect(dice().disabled).toBe(true);
  expect(dice().title).toBe("Nie ma wpisu z treścią");
});

test("losowy wpis: we wspólnym widoku losuje ze wszystkich dzienników, a przy wybranym miejscu tylko z niego", async () => {
  const server = travels();
  server.seed(journal("Sennik"), created("s1", "", "Śnił mi się port.", { shelf: "Sennik", date: "2026-07-01" }));
  await launch(server.backend, "#/dziennik");
  await until(() => listed().length === 6, "wpisy obu dzienników");
  // Najnowszy wpis na liście należy do drugiego dziennika: losowanie go widzi.
  vi.spyOn(Math, "random").mockReturnValue(0);
  await click(dice());
  await until(() => opened() === "s1", "wpis z drugiego dziennika");

  // Miejsce zawęża też losowanie: Chełm ma jeden wpis, więc pada on, choć dziennik ma ich więcej.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await visit(`${TRAVELS}?miejsce=${encodeURIComponent("Chełm")}`);
  await until(() => listed().length === 1, "wpisy z miejsca");
  await click(dice());
  await until(() => opened() === "d", "wpis z wybranego miejsca");

  // W trybie zaznaczania przycisku nie ma: tam naciśnięcie wpisu go zaznacza, a nie otwiera.
  await visit("#/dziennik");
  await until(() => listed().length === 6, "wspólny widok");
  await click(button("Zaznacz"));
  expect([...host.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Losowy wpis")).toBe(false);
});

const heading = () => host.querySelector("main h1")?.textContent ?? "";
const numbers = () => host.querySelector('[aria-label="Okres w liczbach"]')?.textContent?.replace(/\s+/g, " ") ?? "";
const panel = (title: string) => [...host.querySelectorAll("main section")].find((section) => section.querySelector("h3")?.textContent === title) ?? null;
/** Dni przeglądu: każdy jako napisy jego pól po kolei (dzień, dzień tygodnia, a przy wpisach tytuł, początek treści i fakty). */
const days = () =>
  [...host.querySelectorAll("main ol > li")].map((li) =>
    [...li.querySelectorAll("span")]
      .filter((span) => span.children.length === 0 && span.textContent)
      .map((span) => span.textContent)
      .join(" | "),
  );
const radio = (name: string) => {
  const found = [...host.querySelectorAll('[role="radio"]')].find((item) => item.textContent?.trim() === name);
  if (!found) throw new Error(`Brak przełącznika ${name}`);
  return found;
};
const reviewLink = (label: string | RegExp) =>
  [...host.querySelectorAll<HTMLAnchorElement>("main a[aria-label]")].find((a) => {
    const name = a.getAttribute("aria-label") ?? "";
    return typeof label === "string" ? name === label : label.test(name);
  }) ?? null;

/** Dwa lata dziennika: marzec 2026 z trzema wpisami w dwa dni, pusty kwiecień, maj, a wcześniej grudzień 2025. */
function years() {
  const server = fakeServer();
  server.seed(
    journal("Podróże", { color: "teal" }),
    entry("m1", "2026-03-01", "Raz dwa trzy.", { time: "07:15", place: "Hel", title: "Port" }),
    entry("m2", "2026-03-01", "Jeden dwa trzy cztery pięć sześć.", { time: "21:40", place: "hel" }),
    entry("m3", "2026-03-17", "Słowo i drugie.", { place: "Reda" }),
    entry("maj", "2026-05-02", "Majowy wpis o niczym.", { time: "07:50" }),
    entry("gru", "2025-12-31", "Ostatni dzień roku."),
    entry("bez-daty", "2026-03-05", "Wpis, który straci datę."),
    draft("work.updated", { workId: "bez-daty", date: null }),
    draft("work.updated", { workId: "m1", tags: ["morze"] }),
    draft("work.updated", { workId: "m2", tags: ["Morze", "noc"] }),
  );
  return server;
}

test("adres przeglądu: miesiąc albo rok, a zły okres to zwykły dziennik", () => {
  expect(href({ name: "journal", review: "2026-12" })).toBe("#/dziennik/przeglad/2026-12");
  expect(href({ name: "shelf", shelf: "Podróże", review: "2026" })).toBe("#/z/Podr%C3%B3%C5%BCe/przeglad/2026");
  expect(routeOf("#/dziennik/przeglad/2026-12")).toEqual({ name: "journal", review: "2026-12" });
  expect(routeOf("#/z/Podr%C3%B3%C5%BCe/przeglad/2026")).toEqual({ name: "shelf", shelf: "Podróże", review: "2026" });
  for (const bad of ["#/dziennik/przeglad", "#/dziennik/przeglad/2026-13", "#/dziennik/przeglad/grudzien", "#/dziennik/przeglad/2026-12-01"]) expect(routeOf(bad)).toEqual({ name: "journal" });
  expect(href({ name: "journal", review: "2026-13" })).toBe("#/dziennik");
  // Zbiór może nazywać się jak słowo z adresu: to dalej zbiór, nie przegląd.
  expect(routeOf("#/z/przeglad")).toEqual({ name: "shelf", shelf: "przeglad" });
  expect(routeOf("#/z/przeglad/przeglad/2026")).toEqual({ name: "shelf", shelf: "przeglad", review: "2026" });
  // Przegląd wygrywa z miejscem: to dwa różne widoki.
  expect(href({ name: "journal", review: "2026", place: "Hel" })).toBe("#/dziennik/przeglad/2026");
});

test("przegląd miesiąca: liczby, miejsca, etykiety, godziny i wpisy dzień po dniu", async () => {
  const server = years();
  await launch(server.backend, TRAVELS);
  await until(() => listed().length === 6, "wpisy dziennika");
  // Każdy miesiąc osi czasu, który ma wpisy, prowadzi do swojego przeglądu; grupa „bez daty” nie.
  expect([...host.querySelectorAll("main section > header a")].map((a) => a.getAttribute("aria-label"))).toEqual([
    "Przegląd miesiąca: maj 2026",
    "Przegląd miesiąca: marzec 2026",
    "Przegląd miesiąca: grudzień 2025",
  ]);

  await follow(reviewLink("Przegląd miesiąca: marzec 2026"));
  await until(() => heading() === "Marzec 2026", "przegląd marca");
  expect(location.hash).toBe(`${TRAVELS}/przeglad/2026-03`);
  // Trzy wpisy w dwa dni z trzydziestu jeden; wpis bez daty nie należy do żadnego miesiąca.
  expect(numbers()).toContain("Wpisy3");
  expect(numbers()).toContain("Dni z wpisem2 z 31");
  expect(numbers()).toContain("Słowa12średnio 4 na wpis");
  expect(numbers()).toContain("Najdłuższy wpis6 słów1 marca");
  expect(panel("Miejsca")?.textContent).toBe("MiejscaHel2Reda1");
  expect(panel("Etykiety")?.textContent).toBe("Etykietymorze2noc1");
  expect(panel("Godziny pisania")?.textContent).toContain("Bez godziny: 1 wpis.");
  expect(panel("Godziny pisania")?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Wpisy według godziny pisania: 2 wpisy z godziną.");
  // Jeden dziennik: nie ma zestawienia dzienników.
  expect(panel("Dzienniki")).toBeNull();
  expect(days()).toEqual(["1 | niedz | Port | Raz dwa trzy. | 07:15 · Hel | Jeden dwa trzy cztery pięć sześć. | 21:40 · hel", "17 | wt | Słowo i drugie. | Reda"]);

  // Miejsce z przeglądu prowadzi do wszystkich wpisów z tego miejsca.
  expect(panel("Miejsca")?.querySelector("a")?.getAttribute("href")).toBe(`${TRAVELS}?miejsce=Hel`);

  // Wpis otwarty z przeglądu i powrót: przegląd stoi pod własnym adresem.
  await follow(host.querySelector('main ol a[href="#/w/m3"]'));
  await until(() => host.querySelector(".cm-editor") !== null, "otwarty wpis");
  await visit(`${TRAVELS}/przeglad/2026-03`);
  await until(() => heading() === "Marzec 2026", "powrót do przeglądu");
});

test("przegląd: poprzedni i następny omijają miesiące bez wpisów, a rok pokazuje dwanaście miesięcy", async () => {
  const server = years();
  await launch(server.backend, `${TRAVELS}/przeglad/2026-03`);
  await until(() => heading() === "Marzec 2026", "przegląd marca");

  // Kwiecień jest pusty: następny jest maj, a poprzedni grudzień poprzedniego roku.
  await click(button("Następny miesiąc z wpisami: maj 2026"));
  await until(() => heading() === "Maj 2026", "maj");
  expect(button("Nie ma późniejszego okresu z wpisami").disabled).toBe(true);
  await click(button("Poprzedni miesiąc z wpisami: marzec 2026"));
  await click(button("Poprzedni miesiąc z wpisami: grudzień 2025"));
  await until(() => heading() === "Grudzień 2025", "grudzień");
  expect(button("Nie ma wcześniejszego okresu z wpisami").disabled).toBe(true);
  expect(numbers()).toContain("Wpisy1");
  // Jedyny wpis nie ma godziny ani miejsca: przegląd mówi to wprost zamiast pustego wykresu.
  expect(panel("Godziny pisania")?.textContent).toContain("Żaden wpis z tego okresu nie ma godziny.");
  expect(panel("Miejsca")?.textContent).toContain("Żaden wpis z tego okresu nie ma miejsca.");
  expect(panel("Etykiety")?.textContent).toContain("Żaden wpis z tego okresu nie ma etykiety.");

  // Rok: te same wpisy, dwanaście miesięcy, a nazwa miesiąca z wpisami prowadzi do niego.
  await click(button("Następny miesiąc z wpisami: marzec 2026"));
  await click(radio("Rok"));
  await until(() => heading() === "Rok 2026", "przegląd roku");
  expect(location.hash).toBe(`${TRAVELS}/przeglad/2026`);
  expect(numbers()).toContain("Wpisy4");
  expect(numbers()).toContain("Dni z wpisem3 z 365");
  const rows = [...host.querySelectorAll("main table tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent?.trim()).join("|"));
  expect(rows).toHaveLength(12);
  expect(rows[1]).toBe("Luty|—|—|—");
  expect(rows[2]).toBe("Marzec|3|2|12");
  expect(rows[4]).toBe("Maj|1|1|4");
  expect([...host.querySelectorAll("main table tbody a")].map((a) => a.getAttribute("href"))).toEqual([`${TRAVELS}/przeglad/2026-03`, `${TRAVELS}/przeglad/2026-05`]);
  expect(panel("Miesiące")?.querySelectorAll('[role="img"]')).toHaveLength(2);
  expect(button("Poprzedni rok z wpisami: rok 2025").disabled).toBe(false);
  // Dni roku stoją pod miesiącami.
  expect([...host.querySelectorAll("main section section > header h3")].map((h) => h.textContent)).toEqual(["marzec", "maj"]);

  await follow(reviewLink("Przegląd miesiąca: maj 2026"));
  await until(() => heading() === "Maj 2026", "wejście w miesiąc z roku");
  // Z miesiąca do roku i z powrotem: „Miesiąc” w przeglądzie roku otwiera jego ostatni miesiąc z wpisami.
  await click(radio("Rok"));
  await until(() => heading() === "Rok 2026", "rok");
  await click(radio("Miesiąc"));
  await until(() => heading() === "Maj 2026", "ostatni miesiąc roku");
});

test("przegląd okresu bez wpisów i dziennika bez wpisów", async () => {
  const server = years();
  server.seed(journal("Sennik"));
  await launch(server.backend, `${TRAVELS}/przeglad/2026-04`);
  await until(() => heading() === "Kwiecień 2026", "pusty miesiąc");
  expect(page()).toContain("W tym okresie nie ma wpisów");
  // Nie ma czego składać, ale strzałki prowadzą do najbliższych miesięcy z wpisami.
  expect([...host.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Złóż ten okres do pliku")).toBe(false);
  await click(button("Następny miesiąc z wpisami: maj 2026"));
  await until(() => heading() === "Maj 2026", "najbliższy miesiąc z wpisami");

  await visit(`#/z/${encodeURIComponent("Sennik")}/przeglad/2026`);
  await until(() => heading() === "Rok 2026", "rok pustego dziennika");
  expect(page()).toContain("Ten dziennik nie ma jeszcze żadnego wpisu z datą.");
  expect(button("Nie ma wcześniejszego okresu z wpisami").disabled).toBe(true);
  expect(button("Nie ma późniejszego okresu z wpisami").disabled).toBe(true);
});

test("przegląd wspólnego widoku liczy wpisy kilku dzienników i nadąża za drugim urządzeniem", async () => {
  const server = years();
  server.seed(journal("Sennik", { color: "plum" }), created("s1", "Rzeka", "Śniła mi się rzeka pod podłogą.", { shelf: "Sennik", date: "2026-03-17", time: "06:10" }));
  await launch(server.backend, "#/dziennik/przeglad/2026-03");
  await until(() => heading() === "Marzec 2026", "przegląd marca");
  expect(numbers()).toContain("Wpisy4z 2 dzienników");
  expect(panel("Dzienniki")?.textContent).toBe("DziennikiPodróże3Sennik1");
  // Wpisy jednego dnia według godziny, każdy z nazwą swojego dziennika.
  expect(days()[1]).toBe("17 | wt | Rzeka | Śniła mi się rzeka pod podłogą. | Sennik · 06:10 | Słowo i drugie. | Podróże · Reda");

  await server.remote(created("s2", "", "Drugi sen tej nocy.", { shelf: "Sennik", date: "2026-03-18" }));
  await until(() => numbers().includes("Wpisy5"), "wpis z telefonu w przeglądzie");
  expect(numbers()).toContain("Dni z wpisem3 z 31");

  // Lista zawężona filtrem nie prowadzi do przeglądu: miesiąc nie jest na niej cały.
  await visit("#/dziennik");
  await until(() => listed().length === 8, "wszystkie wpisy");
  expect(reviewLink(/^Przegląd miesiąca/)).not.toBeNull();
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "rzeka");
  await until(() => listed().length === 1, "filtr");
  expect(reviewLink(/^Przegląd miesiąca/)).toBeNull();
});

test("z przeglądu prosto do składania: okres jest już wybrany, a wpisy kilku dzienników niosą nazwę swojego", async () => {
  const server = years();
  server.seed(journal("Sennik"), created("s1", "Rzeka", "Śniła mi się rzeka.", { shelf: "Sennik", date: "2026-03-17" }));
  await launch(server.backend, `${TRAVELS}/przeglad/2026-03`);
  await until(() => heading() === "Marzec 2026", "przegląd marca");
  await click(button("Złóż ten okres do pliku"));
  const from = () => document.querySelector<HTMLInputElement>("#compile-from");
  await until(() => from() !== null, "okno składania");
  expect(from()?.value).toBe("2026-03-01");
  expect(document.querySelector<HTMLInputElement>("#compile-to")?.value).toBe("2026-03-31");
  // Trzy wpisy marca tego dziennika, bez majowego i bez grudniowego.
  expect(dialog()?.textContent).toContain("Podgląd · 3 wpisy");
  const preview = () => dialog()?.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  expect(preview()).toContain("Raz dwa trzy.");
  expect(preview()).not.toContain("Majowy wpis");
  await click(button("Zamknij", dialog() ?? document));
  await until(() => dialog() === null, "zamknięcie okna składania");

  // Rok ze wspólnego widoku: cały rok, miesiące jako części, a pod datą nazwa dziennika.
  await visit("#/dziennik/przeglad/2026");
  await until(() => heading() === "Rok 2026", "przegląd roku");
  await click(button("Złóż ten okres do pliku"));
  await until(() => from() !== null, "okno składania roku");
  expect(from()?.value).toBe("2026-01-01");
  expect(document.querySelector<HTMLInputElement>("#compile-to")?.value).toBe("2026-12-31");
  expect(dialog()?.textContent).toContain("Podgląd · 5 wpisów");
  expect(dialog()?.textContent).toContain("Miesiące jako części");
  expect(preview()).toContain("Dzienniki");
  expect(preview()).toMatch(/Sennik/);
  expect(preview()).toMatch(/Podróże · 07:15 · Hel/);
  expect(preview()).not.toContain("Ostatni dzień roku.");
});

test("wybór wpisów we wspólnym pliku wszystkich dzienników zostaje w oknie: nie bierze ani nie zmienia wyboru zbioru, który naprawdę nazywa się „Dzienniki”", async () => {
  const server = years();
  // Teczka o nazwie, którą przegląd daje wspólnemu plikowi, z własnym zapamiętanym wyborem.
  server.seed(journal("Sennik"), created("s1", "Rzeka", "Śniła mi się rzeka.", { shelf: "Sennik", date: "2026-03-17" }), created("x1", "Notatka", "Teczka o tej samej nazwie.", { shelf: "Dzienniki" }));
  expect(rememberSkipped("Dzienniki", ["x1", "s1"])).toBeNull();
  await launch(server.backend, "#/dziennik/przeglad/2026-03");
  await until(() => heading() === "Marzec 2026", "przegląd marca");
  await click(button("Złóż ten okres do pliku"));
  await until(() => dialog()?.textContent?.includes("Podgląd · 4 wpisy") === true, "okno składania ze wszystkimi wpisami marca");
  // Zapamiętany wybór teczki „Dzienniki” wskazuje wpis „Rzeka”, ale wspólny plik go nie bierze: wpis jest w pliku.
  const preview = () => dialog()?.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  expect(preview()).toContain("Śniła mi się rzeka.");

  await click(button(/^Wpisy w pliku/, dialog() ?? document));
  const boxes = () => [...(dialog()?.querySelectorAll<HTMLElement>('ul [role="checkbox"]') ?? [])];
  await until(() => boxes().length === 4, "lista wpisów do wyboru");
  const river = boxes().find((box) => (box.getAttribute("aria-label") ?? "").includes("Rzeka"));
  if (!river) throw new Error(`Brak wpisu „Rzeka” na liście: ${boxes().map((box) => box.getAttribute("aria-label")).join(" | ")}`);
  await click(river);
  await until(() => dialog()?.textContent?.includes("Podgląd · 3 z 4 wpisów") === true, "podgląd bez odznaczonego wpisu");
  expect(preview()).not.toContain("Śniła mi się rzeka.");
  // Pamięć teczki jest taka, jaka była, i nic nie doszło pod nazwą wspólnego pliku.
  expect(skippedIn("Dzienniki")).toEqual(["x1", "s1"]);
  await click(button("Zamknij", dialog() ?? document));
  await until(() => dialog() === null, "zamknięcie okna składania");

  // Otwarte ponownie zaczyna od wszystkich wpisów: wybór był chwilowy.
  await click(button("Złóż ten okres do pliku"));
  await until(() => dialog()?.textContent?.includes("Podgląd · 4 wpisy") === true, "okno składania otwarte ponownie");
  expect(skippedIn("Dzienniki")).toEqual(["x1", "s1"]);

  // W jednym dzienniku wybór jest pamiętany jak dotąd, pod jego nazwą.
  await click(button("Zamknij", dialog() ?? document));
  await until(() => dialog() === null, "zamknięcie okna");
  await visit("#/z/Sennik/przeglad/2026-03");
  await until(() => heading() === "Marzec 2026" && numbers().includes("Wpisy1"), "przegląd jednego dziennika");
  await click(button("Złóż ten okres do pliku"));
  await until(() => dialog()?.textContent?.includes("Podgląd · 1 wpis") === true, "okno składania jednego dziennika");
  await click(button(/^Wpisy w pliku/, dialog() ?? document));
  await until(() => boxes().length === 1, "lista wpisów jednego dziennika");
  await click(boxes()[0] as HTMLElement);
  await until(() => skippedIn("Sennik").length === 1, "wybór zapamiętany pod nazwą dziennika");
  expect(skippedIn("Sennik")).toEqual(["s1"]);
  expect(skippedIn("Dzienniki")).toEqual(["x1", "s1"]);
});

const DREAMS = "#/z/Sennik";
const dream = (id: string, date: string, text: string, extra: object = {}) => created(id, "", text, { shelf: "Sennik", date, ...extra }, `${date}T07:00:00.000Z`);
const RANO = { id: "t-rano", name: "Rano", text: "## Co mi się śniło\n\n\n## Z czym się budzę\n\n" };
const NOC = { id: "t-noc", name: "W środku nocy", text: "Godzina i pierwsza myśl:\n\n" };
const DROGA = { id: "t-droga", name: "Sen w podróży", text: "## Gdzie spałem\n\n" };

/** Okno na wierzchu: okno szablonów bywa otwarte nad ustawieniami zbioru. */
const top = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) ?? null;
const windowTitle = () => top()?.querySelector("h2")?.textContent ?? "";
const templateNames = () => [...(top()?.querySelectorAll('ol[aria-label="Szablony wpisu"] > li > button:first-child') ?? [])].map((row) => row.querySelector("span")?.textContent ?? "");
const escape = () =>
  act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
/** Słowa, które ślad pisania przypisał tekstowi. */
const written = (lib: ReturnType<typeof library>, workId: string) =>
  Object.values(lib.activity)
    .flatMap((month) => Object.values(month))
    .filter((item) => item.workId === workId)
    .reduce((sum, item) => sum + item.added, 0);
const openedId = () => decodeURIComponent(location.hash.replace(/^#\/w\//, "").replace(/\?.*$/, ""));

/** Okno szablonów otwarte ze strzałki przy „Nowy wpis” (dziennik ma już szablon). */
async function templatesWindow(journalName = "Sennik"): Promise<void> {
  await menu(button(`Wpis z szablonu: ${journalName}`), "Szablony wpisu");
  await until(() => windowTitle() === "Szablony wpisu", "okno szablonów");
}

test("szablon wpisu: autor zakłada go w ustawieniach dziennika, wybiera strzałką przy „Nowy wpis” i zaczyna od jego treści", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik"), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");
  // Dziennik bez szablonów wygląda jak dotąd: sam przycisk, bez strzałki.
  expect(hasButton("Wpis z szablonu: Sennik")).toBe(false);
  expect(button("Nowy wpis").textContent?.trim()).toBe("Nowy wpis");

  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");
  expect(button(/^Szablony wpisu/).textContent).toContain("Gotowy początek wpisu");
  await click(button(/^Szablony wpisu/));
  await until(() => windowTitle() === "Szablony wpisu", "okno szablonów");
  expect(top()?.textContent).toContain("Ten dziennik nie ma jeszcze szablonu.");

  await click(button("Nowy szablon", top() ?? undefined));
  await until(() => windowTitle() === "Nowy szablon", "formularz szablonu");
  const name = () => top()?.querySelector<HTMLInputElement>("#template-name");
  const text = () => top()?.querySelector<HTMLTextAreaElement>("#template-text");
  expect(name()?.maxLength).toBe(MAX_TEMPLATE_NAME);
  await type(name(), "  Rano ");
  // Szablon bez treści niczego do wpisu nie wnosi, więc nie da się go zapisać.
  expect(button("Zapisz szablon", top() ?? undefined).disabled).toBe(true);
  await type(text(), RANO.text);
  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  expect(templateNames()).toEqual(["Rano"]);
  expect(top()?.querySelector("ol li")?.textContent).toContain("Co mi się śniło");
  await settled();
  const saved = server.library().shelves.Sennik?.templates ?? [];
  expect(saved.map((item) => [item.name, item.text])).toEqual([["Rano", RANO.text]]);
  // Okno szablonów zapisuje tylko szablony: reszta ustawień dziennika idzie własną drogą.
  expect(server.posted.filter((event) => event.type === "shelf.set").map((event) => Object.keys(event.payload))).toEqual([["shelf", "templates"]]);

  await click(button("Gotowe", top() ?? undefined));
  await until(() => document.querySelectorAll('[role="dialog"]').length === 1, "zamknięcie okna szablonów");
  // Pod spodem zostały ustawienia zbioru, już z liczbą szablonów.
  expect(button(/^Szablony wpisu/).textContent).toContain("1 szablon");
  await click(button("Anuluj", dialog() ?? undefined));
  await until(() => dialog() === null, "zamknięcie ustawień");

  await menu(button("Wpis z szablonu: Sennik"), "Rano");
  await until(() => view() !== null, "edytor wpisu z szablonu");
  expect(shown()).toBe(RANO.text);
  // Kursor stoi w pierwszym pustym wierszu pod nagłówkiem, więc pisanie trafia pod niego.
  expect(templateCursor(RANO.text)).toBe(19);
  expect(view()?.state.selection.main.head).toBe(19);
  await key("Pociąg bez torów.");
  expect(shown()).toBe("## Co mi się śniło\nPociąg bez torów.\n\n## Z czym się budzę\n\n");
  const id = openedId();
  await visit(DREAMS);
  await until(() => listed().length === 2, "wpis z szablonu na liście");
  await settled();
  const made = server.library().works[id];
  expect(made?.shelf).toBe("Sennik");
  expect(made?.date).toBe(today());
  expect(made?.text).toBe("## Co mi się śniło\nPociąg bez torów.\n\n## Z czym się budzę\n\n");
  // Treści szablonu nikt dziś nie napisał: statystyki liczą trzy słowa autora, nie nagłówki.
  expect(written(server.library(), id)).toBe(3);
  expect(page()).not.toContain("został bez zmian");

  // Sam przycisk dalej zakłada pusty wpis jednym naciśnięciem, a pusty wpis zostawiony bez słowa znika jak dotąd.
  await click(button("Nowy wpis"));
  await until(() => view() !== null && location.hash.startsWith("#/w/"), "edytor pustego wpisu");
  expect(shown()).toBe("");
  const blank = openedId();
  await visit(DREAMS);
  await until(() => server.library().works[blank]?.trashed === true, "pusty wpis w koszu");
  expect(server.posted.filter((event) => event.type === "work.trashed").map((event) => event.payload)).toEqual([{ workId: blank, ifBlank: true }]);
});

test("wpis z szablonu zostawiony bez zmian nie znika sam: zostaje w dzienniku, a komunikat pozwala go wyrzucić", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { templates: [RANO] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");

  await menu(button("Wpis z szablonu: Sennik"), "Rano");
  await until(() => view() !== null, "edytor");
  const first = openedId();
  await visit(DREAMS);
  await until(() => page().includes("Wpis z szablonu „Rano” został bez zmian."), "komunikat o wpisie bez zmian");
  await settled();
  // Wpis ma treść, więc reguła o pustym wpisie go nie dotyczy: jest na liście i nie jest w koszu.
  expect(server.library().works[first]?.trashed).toBe(false);
  expect(server.library().works[first]?.text).toBe(RANO.text);
  expect(listed()).toContain(first);
  expect(written(server.library(), first)).toBe(0);
  expect(server.posted.some((event) => event.type === "work.trashed")).toBe(false);

  await click(button("Wyrzuć do kosza"));
  await until(() => server.library().works[first]?.trashed === true, "wpis w koszu");
  // Wyrzucił go autor, zwykłym zdarzeniem: wpis z treścią jest w koszu widoczny i da się go przywrócić.
  expect(server.posted.filter((event) => event.type === "work.trashed").map((event) => event.payload)).toEqual([{ workId: first }]);

  // Drugi wpis z szablonu: zanim autor nacisnął „Wyrzuć”, coś w nim powstało na innym urządzeniu.
  await menu(button("Wpis z szablonu: Sennik"), "Rano");
  await until(() => view() !== null && openedId() !== first, "drugi edytor");
  const second = openedId();
  await visit(DREAMS);
  await until(() => page().includes("Wpis z szablonu „Rano” został bez zmian."), "drugi komunikat");
  await settled();
  await server.remote(draft("work.revised", { workId: second, revisionId: "r-telefon", baseRevisionId: server.library().works[second]?.headRevisionId ?? null, text: `${RANO.text}Dopisane w tramwaju.`, origin: "editor" }, "telefon"));
  await click(button("Wyrzuć do kosza"));
  await until(() => page().includes("W tym wpisie coś już powstało, więc zostaje."), "wpis zostaje");
  await settled();
  expect(server.library().works[second]?.trashed).toBe(false);
});

test("szablony wpisu: kolejność, zmiana nazwy i treści, usunięcie z cofnięciem i pytanie przed porzuceniem zmian", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { templates: [RANO, NOC, DROGA] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  const stored = () => (server.library().shelves.Sennik?.templates ?? []).map((item) => item.name);
  await launch(server.backend, DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");
  await templatesWindow();
  expect(templateNames()).toEqual(["Rano", "W środku nocy", "Sen w podróży"]);
  expect(button("Przesuń wyżej: Rano").disabled).toBe(true);
  expect(button("Przesuń niżej: Sen w podróży").disabled).toBe(true);

  await click(button("Przesuń niżej: Rano"));
  await until(() => templateNames()[1] === "Rano", "przestawiony szablon");
  await click(button("Przesuń wyżej: Sen w podróży"));
  await until(() => templateNames()[1] === "Sen w podróży", "drugi przestawiony szablon");
  await settled();
  expect(stored()).toEqual(["W środku nocy", "Sen w podróży", "Rano"]);

  // Zmiana nazwy: nazwa zajęta przez inny szablon tego dziennika (także inną wielkością liter) nie przechodzi.
  await click(button("Zmień szablon: W środku nocy"));
  await until(() => windowTitle() === "Szablon wpisu", "formularz szablonu");
  const name = () => top()?.querySelector<HTMLInputElement>("#template-name");
  const text = () => top()?.querySelector<HTMLTextAreaElement>("#template-text");
  expect([name()?.value, text()?.value]).toEqual([NOC.name, NOC.text]);
  await type(name(), "RANO");
  expect(top()?.textContent).toContain("Ten dziennik ma już szablon o tej nazwie.");
  expect(button("Zapisz szablon").disabled).toBe(true);
  await type(name(), "Noc");
  await type(text(), "Która godzina:\n\n");
  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  await settled();
  expect(server.library().shelves.Sennik?.templates?.[0]).toEqual({ id: NOC.id, name: "Noc", text: "Która godzina:\n\n" });
  expect(stored()).toEqual(["Noc", "Sen w podróży", "Rano"]);

  // Usunięcie działa od razu, a komunikat pozwala je cofnąć: szablon wraca na swoje miejsce.
  await click(button("Usuń szablon: Sen w podróży"));
  await until(() => page().includes("Usunięto szablon „Sen w podróży”."), "komunikat o usunięciu");
  await settled();
  expect(stored()).toEqual(["Noc", "Rano"]);
  await click(button("Cofnij"));
  await until(() => templateNames().length === 3, "szablon z powrotem");
  await settled();
  expect(server.library().shelves.Sennik?.templates?.[1]).toEqual(DROGA);
  expect(stored()).toEqual(["Noc", "Sen w podróży", "Rano"]);

  // Niezapisana poprawka: ani „Anuluj”, ani Escape jej nie gubią bez pytania.
  await click(button("Zmień szablon: Rano"));
  await until(() => windowTitle() === "Szablon wpisu", "formularz szablonu");
  await type(text(), "## Zupełnie inny początek\n\n");
  await click(button("Anuluj", top() ?? undefined));
  await until(() => top()?.textContent?.includes("Szablon ma niezapisane zmiany.") === true, "pytanie o porzucenie");
  await click(button("Pisz dalej"));
  expect(text()?.value).toBe("## Zupełnie inny początek\n\n");
  await escape();
  await until(() => top()?.textContent?.includes("Szablon ma niezapisane zmiany.") === true, "pytanie po Escape");
  expect(windowTitle()).toBe("Szablon wpisu");
  await click(button("Porzuć zmiany"));
  await until(() => top() === null, "zamknięte okno");
  await settled();
  expect(server.library().shelves.Sennik?.templates?.[2]).toEqual(RANO);

  // Usunięcie ostatniego szablonu zdejmuje strzałkę: „Nowy wpis” jest znowu jednym przyciskiem.
  await templatesWindow();
  for (const item of ["Noc", "Sen w podróży", "Rano"]) await click(button(`Usuń szablon: ${item}`));
  await until(() => top()?.textContent?.includes("Ten dziennik nie ma jeszcze szablonu.") === true, "pusta lista");
  await settled();
  expect("templates" in (server.library().shelves.Sennik ?? {})).toBe(false);
  await click(button("Gotowe"));
  await until(() => top() === null, "zamknięte okno");
  expect(hasButton("Wpis z szablonu: Sennik")).toBe(false);
});

test("inne urządzenie zmienia ustawienia tego samego dziennika, gdy autor pisze szablon: zostaje jedno i drugie", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { color: "plum", templates: [RANO] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");
  await templatesWindow();
  await click(button("Nowy szablon"));
  await until(() => windowTitle() === "Nowy szablon", "formularz szablonu");
  await type(top()?.querySelector("#template-name"), "Sen w podróży");
  await type(top()?.querySelector("#template-text"), DROGA.text);

  // Telefon w tym czasie dodał własny szablon, przestawił listę i zmienił opis dziennika.
  const phone = { id: "t-telefon", name: "Z telefonu", text: "Krótko: " };
  await server.remote(draft("shelf.set", { shelf: "Sennik", description: "Sny zaraz po przebudzeniu.", templates: [phone, RANO] }, "telefon"));
  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  await settled();

  const shelf = server.library().shelves.Sennik;
  expect(shelf?.templates?.map((item) => item.name)).toEqual(["Z telefonu", "Rano", "Sen w podróży"]);
  expect(shelf?.description).toBe("Sny zaraz po przebudzeniu.");
  expect(shelf?.color).toBe("plum");
  expect(templateNames()).toEqual(["Z telefonu", "Rano", "Sen w podróży"]);

  // Szablon, który autor właśnie poprawia, został na telefonie usunięty: poprawka nie przepada.
  await click(button("Zmień szablon: Rano"));
  await until(() => windowTitle() === "Szablon wpisu", "formularz szablonu");
  await type(top()?.querySelector("#template-text"), "## Co mi się śniło tej nocy\n\n");
  await server.remote(draft("shelf.set", { shelf: "Sennik", templates: [phone] }, "telefon"));
  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  await settled();
  expect(server.library().shelves.Sennik?.templates).toEqual([phone, { id: RANO.id, name: "Rano", text: "## Co mi się śniło tej nocy\n\n" }]);
});

test("dziennik przemianowany na innym urządzeniu w trakcie pisania szablonu: szablon trafia pod nową nazwę, bez zbioru-widma", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { templates: [RANO] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."), journal("Notatnik nocny", { templates: [NOC] }));
  await launch(server.backend, DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");
  await templatesWindow();
  await click(button("Nowy szablon"));
  await until(() => windowTitle() === "Nowy szablon", "formularz szablonu");
  await type(top()?.querySelector("#template-name"), "Sen w podróży");
  await type(top()?.querySelector("#template-text"), DROGA.text);
  expect(top()?.textContent).toContain("Dziennik „Sennik”.");

  await server.remote(draft("shelf.renamed", { from: "Sennik", to: "Sny" }, "telefon"));
  // Widok dziennika zniknął spod starego adresu, ale okno z tym, co autor napisał, zostało i wie o nowej nazwie.
  await until(() => !location.hash.includes("Sennik"), "wyjście ze starego adresu");
  expect(windowTitle()).toBe("Nowy szablon");
  expect(top()?.querySelector<HTMLInputElement>("#template-name")?.value).toBe("Sen w podróży");
  expect(top()?.querySelector<HTMLTextAreaElement>("#template-text")?.value).toBe(DROGA.text);
  expect(top()?.textContent).toContain("Dziennik „Sny”.");

  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  await settled();
  expect(server.library().shelves.Sny?.templates?.map((item) => item.name)).toEqual(["Rano", "Sen w podróży"]);
  expect(server.library().shelves.Sennik).toBeUndefined();
  expect(Object.keys(server.library().shelves).sort()).toEqual(["Notatnik nocny", "Sny"]);
  expect(templateNames()).toEqual(["Rano", "Sen w podróży"]);
  await click(button("Gotowe"));
  await until(() => top() === null, "zamknięte okno");

  // Pusty dziennik usunięty na innym urządzeniu: okno mówi o tym wprost, a zapis zakłada dziennik ponownie.
  await visit(`#/z/${encodeURIComponent("Notatnik nocny")}`);
  await until(() => hasButton("Wpis z szablonu: Notatnik nocny"), "drugi dziennik");
  await templatesWindow("Notatnik nocny");
  await click(button("Nowy szablon"));
  await until(() => windowTitle() === "Nowy szablon", "formularz szablonu");
  await type(top()?.querySelector("#template-name"), "Bezsenność");
  await type(top()?.querySelector("#template-text"), "Co mnie obudziło:\n\n");
  await server.remote(draft("shelf.removed", { shelf: "Notatnik nocny" }, "telefon"));
  await until(() => top()?.querySelector('[role="alert"]')?.textContent?.includes("Dziennika „Notatnik nocny” już nie ma") === true, "uwaga o usuniętym dzienniku");
  expect(top()?.querySelector<HTMLInputElement>("#template-name")?.value).toBe("Bezsenność");
  await submit(top()?.querySelector("form"));
  await until(() => windowTitle() === "Szablony wpisu", "powrót do listy");
  await settled();
  expect(server.library().shelves["Notatnik nocny"]?.kind).toBe("journal");
  expect(server.library().shelves["Notatnik nocny"]?.templates?.map((item) => item.name)).toEqual(["Bezsenność"]);
});

test("szablony w widoku wszystkich dzienników i na „Dziś”; na wąskim ekranie strzałka nie poszerza nagłówka", async () => {
  const long = "Bardzo długa nazwa szablonu, którą autor wpisał do samego końca pola na nazwę!";
  expect(long.length).toBeLessThanOrEqual(MAX_TEMPLATE_NAME);
  const server = fakeServer();
  server.seed(
    journal("Sennik", { templates: [RANO, { id: "t-dlugi", name: long, text: "x\n\n" }] }),
    journal("Podróże"),
    dream("s1", "2026-03-01", "Śnił mi się pociąg."),
    entry("p1", "2026-03-02", "Mgła nad zatoką."),
  );
  await launch(server.backend, "#/dziennik");
  await until(() => listed().length === 2, "wpisy obu dzienników");

  // Jedno menu: najpierw dzienniki (pusty wpis, jak dotąd), pod nimi szablony z nazwą swojego dziennika.
  await menu(button("Nowy wpis"), "Rano");
  await until(() => view() !== null, "edytor wpisu z szablonu");
  expect(shown()).toBe(RANO.text);
  const fromAll = openedId();
  expect(library().works[fromAll]?.shelf).toBe("Sennik");
  await key("x");
  await visit("#/dziennik");
  await until(() => listed().length === 3, "nowy wpis na liście");
  await menu(button("Nowy wpis"), "Podróże");
  await until(() => view() !== null && openedId() !== fromAll, "pusty wpis w wybranym dzienniku");
  expect(shown()).toBe("");
  expect(library().works[openedId()]?.shelf).toBe("Podróże");
  await key("y");

  // „Dziś”: strzałka tylko przy dzienniku, który ma szablony.
  await visit("#/");
  await until(() => hasButton("Nowy wpis: Sennik"), "strona Dziś");
  expect(hasButton("Wpis z szablonu: Sennik")).toBe(true);
  expect(hasButton("Wpis z szablonu: Podróże")).toBe(false);
  await menu(button("Wpis z szablonu: Sennik"), long);
  await until(() => view() !== null && shown() === "x\n\n", "wpis z długiego szablonu");
  await key("z");
  await visit("#/");
  await until(() => hasButton("Nowy wpis: Sennik"), "strona Dziś");
  expect(page()).not.toContain("został bez zmian");

  // Wąski ekran: napis skraca się do „Wpis”, żeby strzałka nie zabrała miejsca tytułowi; nazwa dla czytnika zostaje.
  await shutdown();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(max-width: 639px)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  await launch(server.backend, DREAMS);
  await until(() => hasButton("Wpis z szablonu: Sennik"), "dziennik z szablonami");
  expect(button("Nowy wpis").textContent?.trim()).toBe("Wpis");
  await visit(TRAVELS);
  await until(() => document.title.startsWith("Podróże"), "dziennik bez szablonów");
  expect(button("Nowy wpis").textContent?.trim()).toBe("Nowy wpis");
  expect(hasButton("Wpis z szablonu: Podróże")).toBe(false);
});

// --- Pytanie na dziś --------------------------------------------------------------------------------------------

const Q1 = { id: "q-zdziwienie", text: "Co mnie dziś zaskoczyło?" };
const Q2 = { id: "q-nauka", text: "Czego nauczył mnie ten dzień?" };
const Q3 = { id: "q-odklad", text: "Co odkładam na później?" };
const ASKED = [Q1, Q2, Q3];
/** Pamięć urządzenia, w której zostaje wybór z „Inne pytanie”. */
const PICKS = "skryba.journal.question";

/** Karty z pytaniem na dziś, które są na ekranie. */
const cards = () => [...host.querySelectorAll<HTMLElement>('main section[aria-label^="Pytanie na dziś"]')];
const cardOf = (journalName: string) => cards().find((item) => item.getAttribute("aria-label") === `Pytanie na dziś: ${journalName}`) ?? null;
const askedIn = (card: HTMLElement | null | undefined) => card?.querySelector("p")?.textContent ?? "";
const answerLink = (card: HTMLElement | null | undefined) => card?.querySelector<HTMLAnchorElement>('a[href^="#/w/"]') ?? null;
/** Pytania w oknie pytań, w kolejności z ekranu (bez znaczka „dziś”). */
const questionRows = () => [...(top()?.querySelectorAll('ol[aria-label="Pytania na dziś"] > li > span') ?? [])].map((row) => row.childNodes[0]?.textContent ?? "");
const storedQuestions = (server: FakeServer, name = "Sennik") => (server.library().shelves[name]?.questions ?? []).map((item) => item.text);
const fresh = () => top()?.querySelector<HTMLInputElement>("#question-new");
const editField = () => top()?.querySelector<HTMLInputElement>('input[aria-label="Treść pytania"]') ?? null;
/** Autor wkleja tekst ze schowka do pola. */
const paste = (field: Element | null | undefined, text: string) =>
  act(async () => {
    if (!field) throw new Error("Brak pola do wklejenia");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    field.dispatchEvent(event);
  });

/** Okno pytań otwarte z karty pytania (dziennik ma już pytania). */
async function questionsWindow(journalName = "Sennik"): Promise<void> {
  await click(button(`Pytania dziennika: ${journalName}`));
  await until(() => windowTitle() === "Pytania na dziś", "okno pytań");
}

test("pytanie na dziś: dziennik bez pytań niczego nie pokazuje, a przykładowe pytania wchodzą dopiero wtedy, gdy autor je doda", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik"), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, "#/");
  await until(() => hasButton("Nowy wpis: Sennik"), "strona Dziś");
  expect(cards()).toEqual([]);
  await visit(DREAMS);
  await until(() => listed().length === 1, "wpis dziennika");
  expect(cards()).toEqual([]);

  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");
  expect(button(/^Pytania na dziś/).textContent).toContain("Twoje pytania: jedno każdego dnia.");
  await click(button(/^Pytania na dziś/));
  await until(() => windowTitle() === "Pytania na dziś", "okno pytań");
  expect(top()?.textContent).toContain("Ten dziennik nie ma jeszcze pytań");
  expect(top()?.textContent).toContain("Żadne nie pochodzi od Claude");
  // Przykłady są tylko pokazane: dopóki autor ich nie doda, dziennik nie dostaje żadnego pytania.
  expect([...(top()?.querySelectorAll('ul[aria-label="Przykładowe pytania"] li') ?? [])].map((item) => item.textContent)).toEqual([...STARTER_QUESTIONS]);
  await settled();
  expect(server.posted.filter((event) => event.type === "shelf.set")).toEqual([]);
  expect(server.library().shelves.Sennik?.questions).toBeUndefined();

  await click(button("Dodaj przykładowe pytania", top() ?? undefined));
  await until(() => storedQuestions(server).length === STARTER_QUESTIONS.length, "przykładowe pytania w bibliotece");
  expect(storedQuestions(server)).toEqual([...STARTER_QUESTIONS]);
  expect(questionRows()).toEqual([...STARTER_QUESTIONS]);
  expect(page()).toContain("Dodano 7 przykładowych pytań.");
  // Jedna zmiana i tylko z pytaniami: reszta ustawień dziennika idzie własną drogą.
  expect(server.posted.filter((event) => event.type === "shelf.set").map((event) => Object.keys(event.payload))).toEqual([["shelf", "questions"]]);

  await click(button("Gotowe", top() ?? undefined));
  await until(() => document.querySelectorAll('[role="dialog"]').length === 1, "zamknięcie okna pytań");
  expect(button(/^Pytania na dziś/).textContent).toContain("7 pytań");
  await click(button("Anuluj", dialog() ?? undefined));
  await until(() => dialog() === null, "zamknięcie ustawień");

  const todays = questionOfDay(server.library().shelves.Sennik?.questions ?? [], today());
  expect(cards()).toHaveLength(1);
  expect(askedIn(cards()[0])).toBe(todays?.text);
  expect(hasButton("Odpowiedz", cards()[0])).toBe(true);
  await visit("#/");
  await until(() => cards().length === 1, "pytanie na Dziś");
  expect(askedIn(cards()[0])).toBe(todays?.text);
  // Jeden dziennik: karta nie musi mówić, czyje to pytanie.
  expect(cards()[0]?.getAttribute("aria-label")).toBe("Pytanie na dziś");

  // „Cofnij” zdejmuje dokładnie to, co dodało naciśnięcie, a bez pytań karta znika.
  await click(button("Cofnij"));
  await until(() => storedQuestions(server).length === 0, "pytania cofnięte");
  expect(server.library().shelves.Sennik?.questions).toBeUndefined();
  await until(() => cards().length === 0, "karta znika");
});

test("„Odpowiedz” zakłada dzisiejszy wpis z pytaniem jako cytatem, a dzień z odpowiedzią pokazuje ten wpis zamiast drugiego pytania", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { questions: ASKED }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => cards().length === 1, "karta pytania");
  const first = questionOfDay(ASKED, today()) as (typeof ASKED)[number];
  const second = nextQuestion(ASKED, first.id) as (typeof ASKED)[number];
  expect(askedIn(cards()[0])).toBe(first.text);

  await click(button("Odpowiedz", cards()[0]));
  await until(() => view() !== null, "edytor wpisu z pytaniem");
  const start = `> ${first.text}\n\n`;
  expect(shown()).toBe(start);
  // Kursor stoi pod pytaniem, za pustym wierszem: odpowiedź nie wchodzi do cytatu.
  expect(view()?.state.selection.main.head).toBe(start.length);
  await key("Deszcz o świcie.");
  expect(shown()).toBe(`${start}Deszcz o świcie.`);
  const id = openedId();

  await visit(DREAMS);
  await until(() => answerLink(cards()[0]) !== null, "odpowiedź na karcie");
  await settled();
  const made = server.library().works[id];
  expect([made?.shelf, made?.date, made?.text]).toEqual(["Sennik", today(), `${start}Deszcz o świcie.`]);
  // Pytania nikt dziś nie napisał: statystyki liczą trzy słowa odpowiedzi.
  expect(written(server.library(), id)).toBe(3);
  expect(server.posted.find((event) => event.type === "work.created")?.payload).toMatchObject({ prefilled: true, text: start });
  // Dzień ma już odpowiedź na to pytanie: karta prowadzi do wpisu i nie proponuje drugiego.
  expect(askedIn(cards()[0])).toBe(first.text);
  expect(cards()[0]?.textContent).toContain("Twoja odpowiedź");
  expect(cards()[0]?.textContent).toContain("Deszcz o świcie.");
  expect(hasButton("Odpowiedz", cards()[0])).toBe(false);
  expect(answerLink(cards()[0])?.getAttribute("href")).toBe(href({ name: "work", workId: id }));
  expect(page()).not.toContain("został bez odpowiedzi");

  // „Inne pytanie” przechodzi do następnego z listy i pamięta wybór na tym urządzeniu, nie w bibliotece.
  await click(button("Inne pytanie", cards()[0]));
  expect(askedIn(cards()[0])).toBe(second.text);
  expect(hasButton("Odpowiedz", cards()[0])).toBe(true);
  expect(JSON.parse(localStorage.getItem(PICKS) ?? "null")).toEqual({ date: today(), picks: [["Sennik", second.id]] });
  await settled();
  expect(server.posted.filter((event) => event.type === "shelf.set")).toEqual([]);
  await visit("#/");
  await until(() => cards().length === 1, "karta na Dziś");
  expect(askedIn(cards()[0])).toBe(second.text);

  // Wybrane pytanie zniknęło z listy na innym urządzeniu: karta wraca do pytania dnia z tej listy, jaka została.
  const left = ASKED.filter((item) => item.id !== second.id);
  await server.remote(draft("shelf.set", { shelf: "Sennik", questions: left }, "telefon"));
  await until(() => askedIn(cards()[0]) === questionOfDay(left, today())?.text, "pytanie dnia po zmianie listy");
  await server.remote(draft("shelf.set", { shelf: "Sennik", questions: ASKED }, "telefon"));
  await until(() => askedIn(cards()[0]) === second.text, "wybór wraca razem z pytaniem");

  // Wybór sprzed północy dziś już nie obowiązuje: wraca pytanie dnia, razem z odpowiedzią.
  localStorage.setItem(PICKS, JSON.stringify({ date: "2026-01-01", picks: [["Sennik", second.id]] }));
  await visit(DREAMS);
  await until(() => cards().length === 1, "karta w dzienniku");
  expect(askedIn(cards()[0])).toBe(first.text);
  expect(answerLink(cards()[0])).not.toBeNull();

  // Po całej liście wraca pytanie dnia, a pamięć urządzenia jest pusta.
  await click(button("Inne pytanie", cards()[0]));
  await click(button("Inne pytanie", cards()[0]));
  expect(localStorage.getItem(PICKS)).not.toBeNull();
  await click(button("Inne pytanie", cards()[0]));
  expect(askedIn(cards()[0])).toBe(first.text);
  expect(localStorage.getItem(PICKS)).toBeNull();
});

test("wpis z pytaniem zostawiony bez odpowiedzi nie znika sam, nie dubluje się i daje się wyrzucić jednym ruchem", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { questions: ASKED }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => cards().length === 1, "karta pytania");
  const first = questionOfDay(ASKED, today()) as (typeof ASKED)[number];
  await click(button("Odpowiedz", cards()[0]));
  await until(() => view() !== null, "edytor");
  const id = openedId();
  await visit(DREAMS);
  await until(() => page().includes("Wpis z pytaniem na dziś został bez odpowiedzi."), "komunikat o wpisie bez odpowiedzi");
  await settled();
  // Wpis ma treść (pytanie), więc reguła o pustym wpisie go nie dotyczy: zostaje w dzienniku.
  expect(server.library().works[id]?.trashed).toBe(false);
  expect(server.posted.some((event) => event.type === "work.trashed")).toBe(false);
  expect(written(server.library(), id)).toBe(0);
  // Karta wskazuje ten wpis, zamiast zakładać drugi z tym samym pytaniem.
  expect(hasButton("Odpowiedz", cards()[0])).toBe(false);
  expect(cards()[0]?.textContent).toContain("Wpis czeka na odpowiedź.");
  expect(answerLink(cards()[0])?.getAttribute("href")).toBe(href({ name: "work", workId: id }));

  await click(button("Wyrzuć do kosza"));
  await until(() => server.library().works[id]?.trashed === true, "wpis w koszu");
  expect(server.posted.filter((event) => event.type === "work.trashed").map((event) => event.payload)).toEqual([{ workId: id }]);
  await until(() => hasButton("Odpowiedz", cards()[0]), "pytanie znów czeka");
  expect(askedIn(cards()[0])).toBe(first.text);

  // Odpowiedź napisana na innym urządzeniu też się liczy: karta pokazuje ją bez przeładowania.
  await server.remote(created("z-telefonu", "", `> ${first.text}\n\nNapisane w tramwaju.`, { shelf: "Sennik", date: today(), time: "08:10" }, new Date().toISOString()));
  await until(() => answerLink(cards()[0]) !== null, "odpowiedź z telefonu");
  expect(cards()[0]?.textContent).toContain("Twoja odpowiedź · 08:10");
  expect(cards()[0]?.textContent).toContain("Napisane w tramwaju.");
  // Wpis z innego dnia z tym samym pytaniem nie jest odpowiedzią na dziś.
  await server.remote(draft("work.trashed", { workId: "z-telefonu" }, "telefon"));
  await server.remote(created("wczoraj", "", `> ${first.text}\n\nWczorajsza odpowiedź.`, { shelf: "Sennik", date: "2026-03-02" }, new Date().toISOString()));
  await until(() => hasButton("Odpowiedz", cards()[0]), "pytanie bez dzisiejszej odpowiedzi");
});

test("okno pytań: dodanie, powtórzenie, wklejona lista, poprawka, usunięcie z cofnięciem i pytanie przed porzuceniem", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { questions: [Q1, Q2] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => cards().length === 1, "karta pytania");
  await questionsWindow();
  expect(questionRows()).toEqual([Q1.text, Q2.text]);
  expect(fresh()?.maxLength).toBe(MAX_QUESTION_TEXT);
  // Znaczek „dziś” stoi przy pytaniu, które wypada z daty.
  const todays = questionOfDay([Q1, Q2], today());
  expect([...(top()?.querySelectorAll('ol[aria-label="Pytania na dziś"] > li') ?? [])].filter((row) => row.textContent?.endsWith("dziś")).map((row) => row.querySelector("span")?.childNodes[0]?.textContent)).toEqual([todays?.text]);

  // To samo pytanie w innej pisowni nie wchodzi drugi raz.
  await type(fresh(), "  co mnie dzis   zaskoczylo? ");
  expect(top()?.textContent).toContain("To pytanie już jest na liście.");
  expect(button("Dodaj pytanie", top() ?? undefined).disabled).toBe(true);
  await type(fresh(), "  Co  odkładam\tna później? ");
  await submit(fresh()?.form);
  await until(() => storedQuestions(server).length === 3, "trzecie pytanie");
  // Pytanie jest jednym wierszem, bez zbędnych odstępów; pole czeka na następne.
  expect(storedQuestions(server)).toEqual([Q1.text, Q2.text, Q3.text]);
  expect(fresh()?.value).toBe("");

  // Wklejona lista: każdy wiersz to pytanie, znaki wyliczenia odpadają, powtórzone i za długie są pomijane.
  await paste(fresh(), `- Co dziś słyszałem?\n2. Kogo dziś spotkałem?\n\n• co dziś SŁYSZAŁEM?\n${"x".repeat(MAX_QUESTION_TEXT + 1)}\n`);
  await until(() => storedQuestions(server).length === 5, "pytania z wklejonej listy");
  expect(storedQuestions(server).slice(3)).toEqual(["Co dziś słyszałem?", "Kogo dziś spotkałem?"]);
  expect(page()).toContain("Dodano 2 pytania. Pominięto 2: za długie, powtórzone albo ponad miarę dziennika.");
  expect(server.posted.filter((event) => event.type === "shelf.set")).toHaveLength(2);
  // Jeden wiersz wkleja się zwyczajnie, do pola: niczego sam nie dodaje.
  await paste(fresh(), "Jedno pytanie?");
  await settled();
  expect(storedQuestions(server)).toHaveLength(5);

  // Poprawka brzmienia: identyfikator zostaje, więc inne urządzenia widzą to samo pytanie.
  await click(button(`Zmień pytanie: ${Q2.text}`, top() ?? undefined));
  await until(() => editField() !== null, "pole poprawki");
  await type(editField(), Q1.text.toUpperCase());
  expect(top()?.textContent).toContain("To pytanie już jest na liście.");
  expect(button("Zapisz pytanie", top() ?? undefined).disabled).toBe(true);
  await type(editField(), "Czego nauczył mnie dzisiejszy dzień?");
  // Zamknięcie okna z niezapisaną poprawką: okno pyta, zamiast ją zgubić.
  await escape();
  await until(() => (top()?.textContent ?? "").includes("Poprawka pytania nie jest zapisana."), "pytanie o poprawkę");
  await click(button("Pisz dalej", top() ?? undefined));
  expect(editField()?.value).toBe("Czego nauczył mnie dzisiejszy dzień?");
  await submit(editField()?.form);
  await until(() => storedQuestions(server)[1] === "Czego nauczył mnie dzisiejszy dzień?", "poprawione pytanie");
  expect(server.library().shelves.Sennik?.questions?.[1]?.id).toBe(Q2.id);
  expect(editField()).toBeNull();

  // Usunięcie z cofnięciem: pytanie wraca na swoje miejsce.
  await click(button(`Usuń pytanie: ${Q1.text}`, top() ?? undefined));
  await until(() => storedQuestions(server).length === 4, "pytanie usunięte");
  expect(storedQuestions(server)[0]).toBe("Czego nauczył mnie dzisiejszy dzień?");
  expect(page()).toContain("Usunięto pytanie.");
  await click(button("Cofnij"));
  await until(() => storedQuestions(server).length === 5, "pytanie przywrócone");
  expect(storedQuestions(server)[0]).toBe(Q1.text);

  // „Gotowe” z pytaniem zostawionym w polu też pyta, zamiast je zgubić.
  await type(fresh(), "Pytanie w pół słowa");
  await click(button("Gotowe", top() ?? undefined));
  await until(() => (top()?.textContent ?? "").includes("Pytanie w polu nie zostało dodane."), "pytanie o pole");
  await click(button("Porzuć zmiany", top() ?? undefined));
  await until(() => dialog() === null, "zamknięcie okna");
  await settled();
  expect(storedQuestions(server)).toHaveLength(5);
});

test("inne urządzenie zmienia pytania i nazwę dziennika, gdy okno pytań jest otwarte: nic nie ginie i nie powstaje zbiór-widmo", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { color: "plum", questions: [Q1, Q2], templates: [RANO] }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => cards().length === 1, "karta pytania");
  await questionsWindow();
  await type(fresh(), "Co dziś słyszałem?");

  // Telefon w tym czasie dodał własne pytanie i zmienił opis dziennika.
  const phone = { id: "q-telefon", text: "Kogo dziś spotkałem?" };
  await server.remote(draft("shelf.set", { shelf: "Sennik", description: "Sny zaraz po przebudzeniu.", questions: [phone, Q1, Q2] }, "telefon"));
  await until(() => questionRows().length === 3, "pytanie z telefonu na liście");
  expect(fresh()?.value).toBe("Co dziś słyszałem?");
  await submit(fresh()?.form);
  await until(() => storedQuestions(server).length === 4, "oba pytania");
  const shelf = server.library().shelves.Sennik;
  expect(storedQuestions(server)).toEqual([phone.text, Q1.text, Q2.text, "Co dziś słyszałem?"]);
  expect([shelf?.description, shelf?.color, shelf?.templates]).toEqual(["Sny zaraz po przebudzeniu.", "plum", [RANO]]);

  // Pytanie, które autor właśnie poprawia, zostało na telefonie usunięte: poprawka nie przepada.
  await click(button(`Zmień pytanie: ${Q2.text}`, top() ?? undefined));
  await until(() => editField() !== null, "pole poprawki");
  await type(editField(), "Czego nauczył mnie dzisiejszy dzień?");
  await server.remote(draft("shelf.set", { shelf: "Sennik", questions: [phone, Q1] }, "telefon"));
  expect(editField()?.value).toBe("Czego nauczył mnie dzisiejszy dzień?");
  expect(top()?.textContent).toContain("Tego pytania nie ma już na liście: usunięto je na innym urządzeniu.");
  await submit(editField()?.form);
  await until(() => storedQuestions(server).length === 3, "poprawione pytanie wraca");
  expect(server.library().shelves.Sennik?.questions).toEqual([phone, Q1, { id: Q2.id, text: "Czego nauczył mnie dzisiejszy dzień?" }]);

  // Dziennik przemianowany w trakcie pisania pytania: okno zostaje, wie o nowej nazwie i tam zapisuje.
  await type(fresh(), "Co odkładam na później?");
  await server.remote(draft("shelf.renamed", { from: "Sennik", to: "Sny" }, "telefon"));
  await until(() => !location.hash.includes("Sennik"), "wyjście ze starego adresu");
  expect(windowTitle()).toBe("Pytania na dziś");
  expect(top()?.textContent).toContain("Dziennik „Sny”.");
  expect(fresh()?.value).toBe("Co odkładam na później?");
  await submit(fresh()?.form);
  await until(() => storedQuestions(server, "Sny").length === 4, "pytanie pod nową nazwą");
  expect(Object.keys(server.library().shelves)).toEqual(["Sny"]);
  expect(server.library().shelves.Sny?.templates).toEqual([RANO]);
});

test("kilka dzienników: karta dla każdego, który ma pytania, z nazwą dziennika; zawężona lista i zaznaczanie ją chowają", async () => {
  const long = `${"Co z tego, co dziś widziałem po drodze, chcę umieć opisać tak, żeby ktoś zobaczył to samo? ".repeat(3)}I po co?`;
  expect(long.length).toBeLessThanOrEqual(MAX_QUESTION_TEXT);
  const server = fakeServer();
  server.seed(
    journal("Sennik", { questions: [{ id: "q-dlugie", text: long }] }),
    journal("Podróże", { questions: ASKED }),
    journal("Codziennik"),
    dream("s1", "2026-03-01", "Śnił mi się pociąg."),
    entry("p1", "2026-03-02", "Mgła nad zatoką.", { place: "Hel" }),
  );
  await launch(server.backend, "#/dziennik");
  await until(() => cards().length === 2, "karty dwóch dzienników");
  // Karta mówi, czyje to pytanie; dziennik bez pytań nie ma karty.
  expect(cards().map((item) => item.getAttribute("aria-label"))).toEqual(["Pytanie na dziś: Podróże", "Pytanie na dziś: Sennik"]);
  expect(askedIn(cardOf("Sennik"))).toBe(long);
  // Jedyne pytanie dziennika nie ma na co się zmienić.
  expect(hasButton("Inne pytanie", cardOf("Sennik") ?? undefined)).toBe(false);
  expect(hasButton("Inne pytanie", cardOf("Podróże") ?? undefined)).toBe(true);

  // Pytanie dotyczy dzisiejszego pisania: przy zawężonej liście i przy zaznaczaniu ustępuje miejsca wpisom.
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "mgła");
  await until(() => cards().length === 0, "karty schowane przy filtrze");
  await type(host.querySelector('input[aria-label="Filtruj wpisy"]'), "");
  await until(() => cards().length === 2, "karty wracają");
  await visit(href({ name: "journal", place: "Hel" }));
  await until(() => chip() !== null, "wybrane miejsce");
  expect(cards()).toEqual([]);
  await visit("#/dziennik");
  await until(() => cards().length === 2, "karty po zdjęciu miejsca");
  await click(button("Zaznacz"));
  await until(() => cards().length === 0, "karty schowane przy zaznaczaniu");
  await click(button("Zakończ zaznaczanie"));
  await until(() => cards().length === 2, "karty po zaznaczaniu");

  // Odpowiedź idzie do dziennika, którego jest pytanie, także ze strony „Dziś”.
  await visit("#/");
  await until(() => cards().length === 2, "karty na Dziś");
  const asked = questionOfDay(ASKED, today()) as (typeof ASKED)[number];
  await click(button("Odpowiedz", cardOf("Podróże") ?? undefined));
  await until(() => view() !== null, "edytor");
  expect(shown()).toBe(`> ${asked.text}\n\n`);
  expect(library().works[openedId()]?.shelf).toBe("Podróże");
  await key("Prom spóźnił się o godzinę.");
  await visit("#/");
  await until(() => answerLink(cardOf("Podróże")) !== null, "odpowiedź na Dziś");
  expect(hasButton("Odpowiedz", cardOf("Sennik") ?? undefined)).toBe(true);

  // Długie pytanie jest we wpisie jednym wierszem cytatu.
  await click(button("Odpowiedz", cardOf("Sennik") ?? undefined));
  await until(() => view() !== null && shown().startsWith("> Co z tego"), "edytor z długim pytaniem");
  expect(shown()).toBe(`> ${long}\n\n`);
  await key("x");
});

test("dziennik z pełną listą pytań mówi o tym wprost i nie przyjmuje następnego", async () => {
  const full = Array.from({ length: MAX_QUESTIONS }, (_, index) => ({ id: `q${index}`, text: `Pytanie numer ${index + 1}?` }));
  const server = fakeServer();
  server.seed(journal("Sennik", { questions: full }), dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await launch(server.backend, DREAMS);
  await until(() => cards().length === 1, "karta pytania");
  expect(askedIn(cards()[0])).toBe(questionOfDay(full, today())?.text);
  await questionsWindow();
  expect(questionRows()).toHaveLength(MAX_QUESTIONS);
  expect(fresh()?.disabled).toBe(true);
  expect(top()?.textContent).toContain("Dziennik mieści 366 pytań: po jednym na każdy dzień roku.");
  expect(top()?.textContent).toContain("366 pytań");
  // Wklejona lista też nie przejdzie ponad miarę.
  await paste(fresh(), "Jeszcze jedno?\nI jeszcze jedno?\n");
  await until(() => page().includes("Nie dodano żadnego pytania. Pominięto 2: za długie, powtórzone albo ponad miarę dziennika."), "komunikat o pominiętych");
  await settled();
  expect(server.posted.filter((event) => event.type === "shelf.set")).toEqual([]);
});

test("kopia biblioteki wgrana do pustej biblioteki przywraca szablony wpisu i pytania dziennika", async () => {
  const first = fakeServer();
  first.seed(
    journal("Sennik", { color: "plum", templates: [RANO, NOC], questions: ASKED }),
    dream("s1", "2026-03-01", "Śnił mi się pociąg."),
    draft("shelf.set", { shelf: "Teczka", kind: "collection" }),
    created("t1", "Latarnik", "Latarnik liczył fale.", { shelf: "Teczka" }),
  );
  const { files } = libraryFiles(first.library(), { exportedAt: "2026-12-24T12:00:00.000Z" });
  const archive = zip(Object.fromEntries(files.map((item) => [item.path, item.content])));

  const second = fakeServer();
  await launch(second.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-files"]');
    if (!input) throw new Error("Brak pola wyboru plików");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([archive], "skryba-kopia.zip")] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until(() => (document.querySelector('[data-testid="import-summary"]')?.textContent ?? "") !== "", "lista przeczytanych plików");
  await click(button("Wgraj 2 pliki"));
  await until(() => (document.querySelector('[data-testid="import-result"]')?.textContent ?? "") !== "", "koniec wgrywania", 20_000);
  await settled();
  const shelf = second.library().shelves.Sennik;
  expect([shelf?.kind, shelf?.color]).toEqual(["journal", "plum"]);
  expect(shelf?.templates).toEqual([RANO, NOC]);
  expect(shelf?.questions).toEqual(ASKED);
  // Teczka nie jest dziennikiem: nie dostaje ani szablonów, ani pytań.
  expect("templates" in (second.library().shelves.Teczka ?? {})).toBe(false);
  expect("questions" in (second.library().shelves.Teczka ?? {})).toBe(false);
});

/** Pytanie przed usunięciem zbioru: osobna warstwa nad oknem ustawień. */
const asked = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const removeButton = () => button("Usuń zbiór", dialog() ?? undefined);

test("dziennik bez wpisów, ale z szablonami albo pytaniami, znika dopiero po potwierdzeniu; pusty zbiór znika od razu, jak dotąd", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik", { templates: [RANO], questions: ASKED }), journal("Pusty"));
  await launch(server.backend, DREAMS);
  await until(() => more() !== null, "dziennik bez wpisów");
  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");

  await click(removeButton());
  await until(() => asked() !== null, "pytanie przed usunięciem");
  expect(asked()?.querySelector("h2")?.textContent).toBe("Usunąć zbiór „Sennik”?");
  expect(asked()?.textContent).toContain("Razem ze zbiorem usuniesz 1 szablon wpisu i 3 pytania na dziś. Tego nie da się cofnąć.");
  await settled();
  expect(server.posted.filter((event) => event.type === "shelf.removed")).toEqual([]);

  // „Zostaw zbiór”: nic nie wychodzi, a ustawienia zostają otwarte.
  await click(button("Zostaw zbiór", asked() ?? undefined));
  await until(() => asked() === null, "zamknięcie pytania");
  expect(dialog()?.querySelector("h2")?.textContent).toBe("Ustawienia zbioru");
  expect(server.library().shelves.Sennik?.templates).toHaveLength(1);
  expect(server.library().shelves.Sennik?.questions).toHaveLength(3);

  // Wpis z innego urządzenia, gdy pytanie jest otwarte: zbioru z tekstem usunąć nie można, więc pytanie znika.
  await click(removeButton());
  await until(() => asked() !== null, "pytanie przed usunięciem");
  await server.remote(dream("s1", "2026-03-01", "Śnił mi się pociąg."));
  await until(() => asked() === null, "pytanie znika, gdy przybywa wpis");
  expect(removeButton().disabled).toBe(true);
  expect(dialog()?.textContent).toContain("Usunąć można tylko pusty zbiór.");
  await server.remote(draft("work.trashed", { workId: "s1" }, "telefon"));
  await until(() => !removeButton().disabled, "dziennik znów bez wpisów");
  // Pytanie nie wraca samo: autor musi nacisnąć jeszcze raz.
  expect(asked()).toBeNull();

  // Pytania zdjęte na innym urządzeniu: pytanie mówi już tylko o tym, co zostało.
  await click(removeButton());
  await until(() => asked() !== null, "pytanie przed usunięciem");
  await server.remote(draft("shelf.set", { shelf: "Sennik", questions: [] }, "telefon"));
  await until(() => asked()?.textContent?.includes("Razem ze zbiorem usuniesz 1 szablon wpisu. Tego nie da się cofnąć.") === true, "pytanie o sam szablon");
  await settled();
  expect(server.posted.filter((event) => event.type === "shelf.removed")).toEqual([]);

  await click(button("Usuń zbiór", asked() ?? undefined));
  await until(() => server.library().shelves.Sennik === undefined, "dziennik usunięty");
  await until(() => asked() === null && dialog() === null, "zamknięte okna");
  expect(server.posted.filter((event) => event.type === "shelf.removed").map((event) => event.payload)).toEqual([{ shelf: "Sennik" }]);
  expect(location.hash).not.toContain("Sennik");

  // Zbiór, w którym nie ma niczego do stracenia, znika od razu.
  await visit(`#/z/${encodeURIComponent("Pusty")}`);
  await until(() => more() !== null, "pusty dziennik");
  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");
  await click(removeButton());
  await until(() => server.library().shelves.Pusty === undefined, "pusty zbiór usunięty");
  expect(asked()).toBeNull();
  await until(() => dialog() === null, "zamknięte ustawienia");
});

test("pytanie przed usunięciem liczy szablony, pytania i strony dodatkowe książki we właściwej formie, także w zbiorze, który zmienił rodzaj", async () => {
  const server = fakeServer();
  const many = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `q${at}`, text: `Pytanie numer ${at + 1}?` }));
  const forms = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `t${at}`, name: `Szablon ${at + 1}`, text: "Początek\n\n" }));
  server.seed(
    journal("Dwa i pięć", { templates: forms(2), questions: many(5) }),
    journal("Dwadzieścia dwa", { questions: many(22) }),
    journal("Pięć szablonów", { templates: forms(5) }),
    // Teczka, która była dziennikiem: szablonów nie widać w jej ustawieniach, ale dalej w niej leżą.
    journal("Dawny dziennik", { templates: forms(1), questions: many(1) }),
    draft("shelf.set", { shelf: "Dawny dziennik", kind: "collection" }),
    // Książka bez rozdziałów, ale ze stronami dodatkowymi: źródło motta należy do strony z mottem.
    draft("shelf.set", { shelf: "Książka ze stronami", kind: "book", dedication: "Rodzicom", motto: "Wszystko płynie.", mottoSource: "Heraklit" }),
    // Sama migawka też jest czymś do stracenia: bez książki nie ma skąd jej otworzyć. Zdjęta z listy się nie liczy.
    draft("shelf.set", { shelf: "Książka z migawką", kind: "book" }),
    draft("snapshot.taken", { snapshotId: "m1", shelf: "Książka z migawką", name: "Do redakcji", items: [] }),
    draft("snapshot.taken", { snapshotId: "m2", shelf: "Książka z migawką", name: "Pomyłka", items: [] }),
    draft("snapshot.updated", { snapshotId: "m2", removed: true }),
    // Dziennik zmieniony w książkę trzyma wszystko naraz.
    journal("Wszystko naraz", { templates: forms(1), questions: many(2) }),
    draft("shelf.set", { shelf: "Wszystko naraz", kind: "book", afterword: "Ta książka powstała w zimie." }),
  );
  const wording = async (name: string): Promise<string> => {
    await visit(`#/z/${encodeURIComponent(name)}`);
    await until(() => more() !== null, `zbiór ${name}`);
    await menu(more(), "Ustawienia zbioru");
    await until(() => dialog() !== null, "ustawienia zbioru");
    await click(removeButton());
    await until(() => asked() !== null, "pytanie przed usunięciem");
    const text = asked()?.querySelector("p")?.textContent ?? "";
    await click(button("Zostaw zbiór", asked() ?? undefined));
    await until(() => asked() === null, "zamknięcie pytania");
    await click(button("Anuluj", dialog() ?? undefined));
    await until(() => dialog() === null, "zamknięcie ustawień");
    return text;
  };
  await launch(server.backend, `#/z/${encodeURIComponent("Dwa i pięć")}`);
  await until(() => more() !== null, "pierwszy dziennik");
  expect(await wording("Dwa i pięć")).toBe("Razem ze zbiorem usuniesz 2 szablony wpisu i 5 pytań na dziś. Tego nie da się cofnąć.");
  expect(await wording("Dwadzieścia dwa")).toBe("Razem ze zbiorem usuniesz 22 pytania na dziś. Tego nie da się cofnąć.");
  expect(await wording("Pięć szablonów")).toBe("Razem ze zbiorem usuniesz 5 szablonów wpisu. Tego nie da się cofnąć.");
  expect(await wording("Dawny dziennik")).toBe("Razem ze zbiorem usuniesz 1 szablon wpisu i 1 pytanie na dziś. Tego nie da się cofnąć.");
  expect(await wording("Książka ze stronami")).toBe("Razem ze zbiorem usuniesz 2 strony dodatkowe książki. Tego nie da się cofnąć.");
  expect(await wording("Książka z migawką")).toBe("Razem ze zbiorem usuniesz 1 migawkę książki. Tego nie da się cofnąć.");
  expect(await wording("Wszystko naraz")).toBe("Razem ze zbiorem usuniesz 1 szablon wpisu, 2 pytania na dziś i 1 stronę dodatkową książki. Tego nie da się cofnąć.");
  expect(Object.keys(server.library().shelves).sort()).toEqual(["Dawny dziennik", "Dwa i pięć", "Dwadzieścia dwa", "Książka z migawką", "Książka ze stronami", "Pięć szablonów", "Wszystko naraz"]);
});

test("„Cofnij” po dodaniu pytań nie zakłada na nowo usuniętego dziennika, a „Cofnij” po usunięciu szablonu oddaje go razem z dziennikiem", async () => {
  const server = fakeServer();
  server.seed(journal("Sennik"), journal("Notatnik nocny", { templates: [NOC] }));
  const sets = () => server.posted.filter((event) => event.type === "shelf.set").length;
  await launch(server.backend, DREAMS);
  await until(() => more() !== null, "dziennik bez wpisów");
  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");
  await click(button(/^Pytania na dziś/));
  await until(() => windowTitle() === "Pytania na dziś", "okno pytań");
  await click(button("Dodaj przykładowe pytania", top() ?? undefined));
  await until(() => storedQuestions(server).length === STARTER_QUESTIONS.length, "przykładowe pytania w bibliotece");
  await click(button("Gotowe", top() ?? undefined));
  await until(() => document.querySelectorAll('[role="dialog"]').length === 1, "zamknięcie okna pytań");
  await click(removeButton());
  await until(() => asked() !== null, "pytanie przed usunięciem");
  expect(asked()?.textContent).toContain("Razem ze zbiorem usuniesz 7 pytań na dziś. Tego nie da się cofnąć.");
  await click(button("Usuń zbiór", asked() ?? undefined));
  await until(() => server.library().shelves.Sennik === undefined, "dziennik usunięty");

  // Komunikat o dodanych pytaniach jeszcze wisi. Jego „Cofnij” nie ma już czego zdejmować i niczego nie zakłada.
  expect(page()).toContain("Dodano 7 przykładowych pytań.");
  const before = sets();
  await click(button("Cofnij"));
  await settled();
  expect(server.library().shelves.Sennik).toBeUndefined();
  expect(sync.getState().library.shelves.Sennik).toBeUndefined();
  expect(sets()).toBe(before);

  // Usunięty szablon to tekst autora: jego „Cofnij” oddaje go także wtedy, gdy dziennika już nie ma.
  await visit(`#/z/${encodeURIComponent("Notatnik nocny")}`);
  await until(() => hasButton("Wpis z szablonu: Notatnik nocny"), "drugi dziennik");
  await templatesWindow("Notatnik nocny");
  await click(button("Usuń szablon: W środku nocy"));
  await until(() => page().includes("Usunięto szablon „W środku nocy”."), "komunikat o usunięciu");
  await click(button("Gotowe"));
  await until(() => top() === null, "zamknięte okno");
  await menu(more(), "Ustawienia zbioru");
  await until(() => dialog() !== null, "ustawienia zbioru");
  // W dzienniku nic już nie leży, więc znika od razu, bez pytania.
  await click(removeButton());
  await until(() => server.library().shelves["Notatnik nocny"] === undefined, "drugi dziennik usunięty");
  expect(asked()).toBeNull();
  await click(button("Cofnij"));
  await until(() => server.library().shelves["Notatnik nocny"]?.templates?.length === 1, "szablon z powrotem");
  expect(server.library().shelves["Notatnik nocny"]?.kind).toBe("journal");
  expect(server.library().shelves["Notatnik nocny"]?.templates).toEqual([NOC]);
});

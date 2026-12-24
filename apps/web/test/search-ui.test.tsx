// Dzień zapisku liczy się w czasie urządzenia; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import { EditorView } from "@codemirror/view";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LibraryAnswer } from "@skryba/core";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import { rememberSpot } from "../src/lib/place.ts";
import { href, routeOf } from "../src/lib/router.ts";
import { type Sync, initSync } from "../src/sync.ts";

let root: Root;
let host: HTMLElement;
let sync: Sync;
/** Odpowiedź, którą „Claude” da na pytanie do biblioteki; bez niej odpowiada wersja pokazowa. */
let answer: LibraryAnswer | null = null;

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 6000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 600)}`);
    await wait(50);
  }
}

function button(label: string | RegExp, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`Brak przycisku ${label}`);
  return found;
}

const click = (element: Element | null | undefined) =>
  act(async () => {
    if (!element) throw new Error("Brak elementu do kliknięcia");
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

async function type(input: Element | null | undefined, value: string): Promise<void> {
  if (!(input instanceof HTMLInputElement)) throw new Error("Brak pola do wpisania tekstu");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function visit(hash: string): Promise<void> {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(async () => {
  localStorage.clear();
  answer = null;
  location.hash = "#/";
  host = document.createElement("div");
  document.body.append(host);
  const backend = createDemoBackend();
  const demoAnswer = backend.askLibrary.bind(backend);
  backend.askLibrary = (question, shelves) => (answer ? Promise.resolve(answer) : demoAnswer(question, shelves));
  sync = initSync(backend);
  root = createRoot(host);
  await act(async () => {
    root.render(<App />);
    await sync.start();
  });
  await until(() => sync.getState().ready && sync.getState().link === "online", "start biblioteki");
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
});

const page = () => document.body.textContent ?? "";
const searchInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj w bibliotece"]');
const searchHits = () => [...document.querySelectorAll('[data-testid="search-hit"]')];
const marksOf = (element: Element | undefined) => [...(element?.querySelectorAll("mark.hit") ?? [])].map((mark) => mark.textContent?.toLowerCase() ?? "");
const editorHits = () => [...host.querySelectorAll(".cm-hit")].map((hit) => hit.textContent ?? "");
const findCount = () => host.querySelector('[data-testid="find-count"]')?.textContent ?? null;

/** Miejsce kursora w otwartym tekście. */
function cursor(): number {
  const dom = host.querySelector<HTMLElement>(".cm-editor");
  const view = dom ? EditorView.findFromDOM(dom) : null;
  return view ? view.state.selection.main.head : -1;
}

async function addText(workId: string, title: string, text: string): Promise<void> {
  await act(async () => {
    expect(sync.dispatch("work.created", { workId, revisionId: `${workId}-1`, title, shelf: "Opowiadania", date: null, text, origin: "editor" })).toBeNull();
  });
}

async function palette(query: string): Promise<Element[]> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  await until(() => document.querySelector('[data-slot="command-input"]') !== null, "szybkie przejście");
  await type(document.querySelector('[data-slot="command-input"]'), query);
  return [...document.querySelectorAll('[data-slot="command-item"]')];
}

test("adres tekstu niesie miejsce także bez zapytania", () => {
  expect(href({ name: "work", workId: "a", at: 120 })).toBe("#/w/a?m=120");
  expect(href({ name: "work", workId: "a", find: "we mgle", at: 0 })).toBe("#/w/a?szukaj=we%20mgle&m=0");
  expect(href({ name: "work", workId: "a", find: "mgła" })).toBe("#/w/a?szukaj=mg%C5%82a");
  expect(href({ name: "work", workId: "a" })).toBe("#/w/a");
  expect(routeOf("#/w/a?m=120")).toEqual({ name: "work", workId: "a", at: 120 });
  expect(routeOf("#/w/a?szukaj=we%20mgle&m=7")).toEqual({ name: "work", workId: "a", find: "we mgle", at: 7 });
  // brak miejsca to nie „początek tekstu”, a bzdura w adresie nie jest miejscem
  expect(routeOf("#/w/a?szukaj=mg%C5%82a")).toEqual({ name: "work", workId: "a", find: "mgła" });
  for (const broken of ["#/w/a?m=", "#/w/a?m=-3", "#/w/a?m=1.5", "#/w/a?m=tu"]) expect(routeOf(broken)).toEqual({ name: "work", workId: "a" });
});

test("szybkie przejście: niedokończone słowo otwiera tekst na trafieniu i wyróżnia je, choć takie całe słowo stoi gdzie indziej", async () => {
  await addText("kocur", "Kocur", "Na parapecie spał kot i nic go nie obchodziło.");
  const harbour = "Padało od rana.\n\nWieczorem rzucili kotwicę za falochronem. Rano kotwica trzymała jak trzeba.";
  await addText("przystan", "Przystań", harbour);

  // „kot” to całe słowo w jednym tekście i początek słowa w drugim; lista pokazuje oba
  const items = await palette("kot");
  const item = items.find((entry) => entry.textContent?.includes("Przystań"));
  expect(marksOf(item)).toEqual(["kotwicę", "kotwica"]);
  await click(item);
  await until(() => location.hash === `#/w/przystan?szukaj=kot&m=${harbour.indexOf("kotwicę")}`, "tekst otwarty z miejscem trafienia");
  await until(() => editorHits().length === 2, "wyróżnienia w edytorze");
  expect(editorHits()).toEqual(["kotwicę", "kotwica"]);
  expect(findCount()).toBe("1 z 2");
  expect(cursor()).toBe(harbour.indexOf("kotwicę"));

  // tekst, w którym słowo stoi w całości, dostaje wyróżnienie całego słowa
  const again = await palette("kot");
  await click(again.find((entry) => entry.textContent?.includes("Kocur")));
  await until(() => location.hash.startsWith("#/w/kocur?szukaj=kot&m="), "drugi tekst");
  await until(() => editorHits().length === 1, "jedno wyróżnienie");
  expect(editorHits()).toEqual(["kot"]);
  expect(findCount()).toBe("1 z 1");

  // tekst, który ma i całe słowo, i dłuższe: liczy się miejsce wybrane na liście, a tam stoi dłuższe
  const deck = "Przed świtem wciągnęli kotwicę na pokład.\n\nPod ławką spał okrętowy kot.";
  await addText("poklad", "Pokład", deck);
  const third = await palette("kot");
  const onDeck = third.find((entry) => entry.textContent?.includes("Pokład"));
  expect(marksOf(onDeck)).toEqual(["kotwicę", "kot"]);
  await click(onDeck);
  await until(() => location.hash === `#/w/poklad?szukaj=kot&m=${deck.indexOf("kotwicę")}`, "trzeci tekst");
  await until(() => editorHits().length === 2, "oba wyróżnienia");
  expect(editorHits()).toEqual(["kotwicę", "kot"]);
  expect(findCount()).toBe("1 z 2");
  expect(cursor()).toBe(deck.indexOf("kotwicę"));
});

test("tekst otwarty z miejscem w adresie: bez trafień do wyróżnienia kursor staje w tym miejscu, a adres wygrywa z pamięcią", async () => {
  // zapamiętane miejsce działa, gdy adres o niczym nie mówi
  rememberSpot("latarnik", { head: 40, top: 0 });
  await visit("#/w/latarnik");
  await until(() => cursor() === 40, "zapamiętane miejsce");

  // samo miejsce, bez zapytania: tak prowadzi źródło odpowiedzi bez dosłownego cytatu
  await visit("#/");
  await until(() => host.querySelector(".cm-editor") === null, "wyjście z tekstu");
  await visit("#/w/latarnik?m=300");
  await until(() => cursor() === 300, "miejsce z adresu");
  expect(host.querySelector('[data-testid="find-bar"]')).toBeNull();
  // pokazane miejsce nie zostaje w adresie: odświeżenie strony nie wraca do niego, gdy autor pisze już gdzie indziej
  await until(() => location.hash === "#/w/latarnik", "adres bez miejsca po pokazaniu");

  // zapytanie, którego w treści nie ma: pasek mówi to wprost, ale tekst i tak otwiera się we wskazanym miejscu
  await visit("#/");
  await until(() => host.querySelector(".cm-editor") === null, "wyjście z tekstu");
  await visit("#/w/latarnik?szukaj=hipopotam&m=120");
  await until(() => cursor() === 120, "miejsce z adresu mimo braku trafień");
  expect(findCount()).toBe("brak w treści");
  expect(editorHits()).toEqual([]);
});

test("pytanie do Claude: źródło bez dosłownego cytatu otwiera tekst w miejscu fragmentu", async () => {
  rememberSpot("latarnik", { head: 12, top: 0 });
  answer = {
    answer: "O latarniku jest w opowiadaniu, ale nie słowo w słowo.",
    sources: [{ workId: "latarnik", title: "Latarnik", shelf: "Opowiadania", date: null, quote: "", at: 310 }],
    queries: ["latarnik"],
  };
  await visit("#/szukaj/kto%20pilnuje%20latarni");
  await until(() => searchInput() !== null, "pole szukania");
  await click(button(/Zapytaj Claude/));
  const reply = () => document.querySelector('[data-testid="search-answer"]');
  await until(() => reply()?.textContent?.includes("nie słowo w słowo") ?? false, "odpowiedź");
  await click(reply()?.querySelector("ol button"));
  // Miejsce przychodzi w adresie i wygrywa z zapamiętanym; gdy edytor je pokaże, schodzi z adresu.
  await until(() => cursor() === 310, "tekst otwarty w miejscu fragmentu");
  await until(() => location.hash === "#/w/latarnik", "adres bez miejsca po pokazaniu");
  expect(cursor()).toBe(310);
  expect(host.querySelector('[data-testid="find-bar"]')).toBeNull();
});

test("wyszukiwanie: zapis zapytania w adresie, który przychodzi po otwarciu tekstu, nie cofa adresu", async () => {
  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  // Autor wpisuje słowo i od razu otwiera tekst. Adres wskazuje już tekst, ale zdarzenie o jego zmianie jeszcze
  // nie przyszło, więc okno wyszukiwania dalej stoi, a zapis wpisanego zapytania w adresie czeka na swoją kolej.
  await act(async () => {
    const input = searchInput();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "latarnik");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
    history.pushState(null, "", "#/w/latarnik");
  });
  expect(searchInput()).not.toBeNull();
  await wait(900);
  expect(location.hash).toBe("#/w/latarnik");
  await act(async () => {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await until(() => cursor() >= 0, "otwarty tekst");
  expect(searchInput()).toBeNull();
});

test("wyszukiwanie: po przerwie w pisaniu niedokończone słowo dalej jest początkiem słowa, jeśli całe daje tylko część słów", async () => {
  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  await type(searchInput(), "latarnik mg");
  await until(() => searchHits().length > 0, "wyniki w trakcie pisania");
  const typed = searchHits().map((hit) => hit.textContent);
  expect(marksOf(searchHits()[0])).toEqual(expect.arrayContaining(["latarnik", "mgły"]));
  expect(page()).not.toContain("Pasuje tylko część słów");
  // przerwa dłuższa niż ta, po której ostatnie słowo liczy się jako całe
  await wait(900);
  expect(page()).not.toContain("Pasuje tylko część słów");
  expect(searchHits().map((hit) => hit.textContent)).toEqual(typed);

  // słowo, które nie pasuje nawet jako początek, dalej zostawia teksty z częścią słów
  await type(searchInput(), "latarnik hipopotam");
  await wait(900);
  await until(() => searchHits().length > 0, "teksty z częścią słów");
  expect(page()).toContain("Pasuje tylko część słów");
});

test("wyszukiwanie: podgląd zostaje przy wybranym trafieniu, gdy te same wyniki liczą się jeszcze raz", async () => {
  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  await type(searchInput(), "latarnik mgly");
  const preview = () => document.querySelector('[data-testid="search-preview"]');
  const counter = () => preview()?.querySelector('[data-testid="preview-counter"]')?.textContent ?? "";
  await until(() => /^1 z \d+$/.test(counter()), "podgląd z trafieniami");
  const total = Number(counter().split(" z ")[1]);
  expect(total).toBeGreaterThan(2);
  // autor idzie do trzeciego trafienia, zanim minie przerwa, po której zapytanie liczy się jako skończone
  await click(button("Następne trafienie", preview() as Element));
  await click(button("Następne trafienie", preview() as Element));
  expect(counter()).toBe(`3 z ${total}`);
  // koniec pisania: wyniki liczą się jeszcze raz i są te same
  await until(() => location.hash.startsWith("#/szukaj/latarnik"), "zapytanie w adresie");
  await wait(50);
  expect(counter()).toBe(`3 z ${total}`);
  // tak samo po zmianie w bibliotece, która tego tekstu nie dotyczy
  await act(async () => {
    expect(sync.dispatch("capture.added", { captureId: "obok", kind: "text", text: "Zapisek bez związku z zapytaniem.", blobs: [] })).toBeNull();
  });
  await wait(50);
  expect(counter()).toBe(`3 z ${total}`);
  expect(preview()?.querySelectorAll("mark.hit[data-active]")).toHaveLength(1);

  // ten sam tekst z dopisanym początkiem: trafień jest tyle samo, ale stoją dalej, więc podgląd liczy je od nowa
  const words = () => [...(preview()?.querySelectorAll("mark.hit") ?? [])].map((mark) => mark.textContent);
  const marked = words();
  const work = sync.getState().library.works.latarnik;
  expect(preview()?.textContent).toContain(work?.text.slice(0, 40));
  await act(async () => {
    expect(sync.dispatch("work.revised", { workId: "latarnik", revisionId: "z-poczatkiem", baseRevisionId: work?.headRevisionId ?? "", text: `Zdanie dopisane na samym początku.\n\n${work?.text}`, origin: "editor" })).toBeNull();
  });
  await wait(50);
  expect(words()).toEqual(marked);
  expect(counter()).toBe(`1 z ${total}`);

  // inne zapytanie to inne trafienia: podgląd zaczyna od pierwszego
  await type(searchInput(), "latarnik");
  await until(() => /^1 z \d+$/.test(counter()) && Number(counter().split(" z ")[1]) !== total, "podgląd nowych trafień");
});

test("wyszukiwanie: przyjęta podpowiedź zamienia słowo, a nie kawałek wcześniejszego", async () => {
  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  await type(searchInput(), "latraniami latrania");
  await until(() => page().includes("Nie ma słowa „latrania”"), "podpowiedź do drugiego słowa");
  const hints = [...document.querySelectorAll("span")].filter((span) => span.textContent?.startsWith("Nie ma słowa „"));
  // każde słowo ma jedną podpowiedź
  expect(hints.map((span) => span.textContent?.match(/„(.+?)”/)?.[1])).toEqual(["latraniami", "latrania"]);
  const hint = hints[1]?.querySelector("button");
  const better = hint?.textContent ?? "";
  expect(better).toMatch(/^latarni/);
  await click(hint);
  expect(searchInput()?.value).toBe(`latraniami ${better}`);
});

test("wyszukiwanie: zapisek pokazuje dzień, który był u autora, nie dzień czasu uniwersalnego", async () => {
  // pół godziny po północy w Warszawie to jeszcze poprzedni dzień w zapisie zdarzenia
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-30T22:30:00.000Z"));
  await act(async () => {
    expect(sync.dispatch("capture.added", { captureId: "nocny", kind: "text", text: "Kormoran suszył skrzydła na palu.", blobs: [] })).toBeNull();
  });
  vi.useRealTimers();
  expect(sync.getState().library.captures.nocny?.at).toBe("2026-06-30T22:30:00.000Z");

  await visit("#/szukaj");
  await until(() => searchInput() !== null, "pole szukania");
  await type(searchInput(), "kormoran");
  await until(() => searchHits().length === 1, "zapisek w wynikach");
  expect(searchHits()[0]?.textContent).toContain("Zapisek w Zebranych");
  expect(searchHits()[0]?.textContent).toContain("1 lipca 2026");
  // filtr daty liczy ten sam dzień
  await type(searchInput(), "kormoran data:2026-07-01");
  await until(() => searchHits().length === 1, "zapisek pod dniem lokalnym");
  await type(searchInput(), "kormoran data:2026-06-30");
  await until(() => page().includes("Nic nie pasuje"), "brak pod dniem czasu uniwersalnego");
});

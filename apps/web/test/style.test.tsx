import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { styleOf } from "@skryba/core";
import { resolvePick } from "../src/components/StylePanel.tsx";
import { button, click, created, fakeServer, host, openWork, shown, shutdown, until, view, visit, wait } from "./harness.tsx";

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
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const TEXT = [
  "# Latarnia",
  "",
  "Dom stał pusty; w domu nie było nikogo, a za domem szumiało morze. Latarnik bardzo lubił ciszę.",
  "",
  "Potem przyszła zima i długo, bardzo długo nic się nie działo, aż w końcu ktoś otworzył okno i wpuścił do środka zimne powietrze znad zatoki, które pachniało solą.",
  "",
  "Morze zamarzło przy brzegu. Nikt nie pamiętał takiego morza.",
].join("\n");

const panel = () => host.querySelector('aside[aria-label="Styl"]') as HTMLElement | null;
const section = (name: string) => panel()?.querySelector(`section[aria-label="${name}"]`) as HTMLElement;
const rows = (name: string) => [...section(name).querySelectorAll("li button")].map((item) => item.getAttribute("aria-label") ?? "");
const pressed = () => [...(panel()?.querySelectorAll('[aria-pressed="true"]') ?? [])].map((item) => item.getAttribute("aria-label") ?? "");
const marks = () => [...host.querySelectorAll(".cm-suggestion, .cm-suggestion-active")].map((mark) => `${mark.classList.contains("cm-suggestion-active") ? "*" : ""}${mark.textContent}`);
const selected = () => {
  const range = view()?.state.selection.main;
  return range ? shown().slice(range.from, range.to) : "";
};
const screen = (narrow: boolean) => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: narrow && query === "(max-width: 1279px)", media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const replace = (from: number, to: number, insert: string) => act(async () => view()?.dispatch({ changes: { from, to, insert }, userEvent: "input.type" }));

async function open() {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", TEXT));
  await openWork(server.backend, "a");
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu");
  return server;
}

test("panel „Styl” liczy zdania, powtórzenia i najczęstsze słowa bez serwera", async () => {
  const server = await open();
  expect(panel()?.textContent).toContain("Policzone na tym urządzeniu, bez Claude i bez sieci");
  // Nagłówek nie jest zdaniem; pięć zdań prozy, z czego jedno bardzo długie.
  expect(panel()?.querySelector('[data-testid="style-summary"]')?.textContent).toBe("5 zdań · średnio 10,8 słowa · połowa ma najwyżej 5");
  expect(rows("Zdania")[0]).toMatch(/^Zdanie, 28 słów: Potem przyszła zima i długo, bardzo długo nic się nie działo/);
  expect(rows("Zdania")).toHaveLength(5);
  expect(panel()?.querySelector('[data-testid="style-echoes"]')?.textContent).toContain("4 miejsca, w których to samo słowo wraca w odstępie do 30 słów");
  expect(rows("Powtórzenia w pobliżu")).toEqual(["Powtórzenie „dom”: 3 razy (dom, domu, domem)", "Powtórzenie „bardzo”: 2 razy", "Powtórzenie „długo”: 2 razy", "Powtórzenie „morze”: 2 razy (morze, morza)"]);
  expect(rows("Najczęstsze słowa")).toEqual(["Słowo „dom”: 3 razy", "Słowo „morze”: 3 razy", "Słowo „bardzo”: 2 razy", "Słowo „długo”: 2 razy"]);
  // Liczenie nie pyta serwera o nic: żadnego wywołania narzędzi Claude.
  expect(server.posted.filter((event) => event.type === "ai.used")).toEqual([]);
});

test("wskazane powtórzenie jest wyróżnione w tekście i znika z listy po poprawce", async () => {
  await open();
  screen(false);
  await click(button(/^Powtórzenie „dom”/));
  expect(marks()).toEqual(["*Dom", "domu", "domem"]);
  expect(selected()).toBe("Dom");
  expect(pressed()).toEqual(["Powtórzenie „dom”: 3 razy (dom, domu, domem)"]);
  // Drugie naciśnięcie prowadzi do następnego wystąpienia.
  await click(button(/^Powtórzenie „dom”/));
  expect(marks()).toEqual(["Dom", "*domu", "domem"]);
  expect(selected()).toBe("domu");

  // Autor zamienia dwa wystąpienia: powtórzenia już nie ma, więc wyróżnienie znika razem z wierszem listy.
  const first = TEXT.indexOf("w domu");
  await replace(first, first + "w domu".length, "w środku");
  const second = shown().indexOf("za domem");
  await replace(second, second + "za domem".length, "za ścianą");
  await until(() => !rows("Powtórzenia w pobliżu").some((row) => row.startsWith("Powtórzenie „dom”")), "lista bez poprawionego powtórzenia");
  expect(marks()).toEqual([]);
  expect(pressed()).toEqual([]);

  // Zamknięcie panelu zdejmuje wyróżnienia.
  await click(button(/^Powtórzenie „bardzo”/));
  expect(marks()).toEqual(["*bardzo", "bardzo"]);
  await click(button("Zamknij panel", panel() as HTMLElement));
  expect(panel()).toBeNull();
  expect(marks()).toEqual([]);
});

test("najczęstsze słowo: wszystkie wystąpienia w tekście i przejście po nich; odstęp powtórzeń do wyboru", async () => {
  await open();
  screen(false);
  await click(button("Słowo „morze”: 3 razy"));
  expect(marks()).toEqual(["*morze", "Morze", "morza"]);
  expect(panel()?.querySelector('[data-testid="style-word"]')?.textContent).toContain("„morze”: 1 z 3 · morze, morza");
  await click(button("Następne wystąpienie słowa"));
  expect(marks()).toEqual(["morze", "*Morze", "morza"]);
  expect(selected()).toBe("Morze");
  await click(button("Poprzednie wystąpienie słowa"));
  await click(button("Poprzednie wystąpienie słowa"));
  expect(panel()?.querySelector('[data-testid="style-word"]')?.textContent).toContain("3 z 3");
  expect(selected()).toBe("morza");

  // „Morze” z pierwszego akapitu i z trzeciego dzielą 33 słowa: przy odstępie 30 liczą się tylko dwa ostatnie.
  expect(rows("Powtórzenia w pobliżu")).toContain("Powtórzenie „morze”: 2 razy (morze, morza)");
  await click(button("do 60 słów"));
  expect(rows("Powtórzenia w pobliżu")).toContain("Powtórzenie „morze”: 3 razy (morze, morza)");
  await click(button("do 15 słów"));
  expect(panel()?.querySelector('[data-testid="style-echoes"]')?.textContent).toContain("w odstępie do 15 słów");
  expect(rows("Powtórzenia w pobliżu")).toContain("Powtórzenie „morze”: 2 razy (morze, morza)");
});

test("na wąskim ekranie panel ustępuje tekstowi, wyróżnienia zostają do pierwszej zmiany, a lista pamięta miejsce", async () => {
  await open();
  const media = screen(true);
  await click(button(/^Powtórzenie „bardzo”/));
  expect(panel()).toBeNull();
  expect(marks()).toEqual(["*bardzo", "bardzo"]);
  expect(selected()).toBe("bardzo");

  // Po powrocie do panelu wybrany wiersz jest ten sam.
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu po powrocie");
  expect(pressed()).toEqual(["Powtórzenie „bardzo”: 2 razy"]);
  expect(marks()).toEqual(["*bardzo", "bardzo"]);

  // Najdłuższe zdanie też zostaje wyróżnione po zamknięciu panelu.
  await click(section("Zdania").querySelector("li button") as HTMLElement);
  expect(panel()).toBeNull();
  expect(marks().join("")).toMatch(/^\*Potem przyszła zima.*pachniało solą\.$/);

  // Pierwsza zmiana tekstu zdejmuje wyróżnienia: dalej mówiłyby o tekście sprzed poprawki.
  await replace(0, 0, "x");
  expect(marks()).toEqual([]);
  media.mockRestore();
});

test("panel wraca z odstępem, przy którym autor wskazał powtórzenie, a nowy tekst dostaje ostatnio wybrany", async () => {
  // Własne identyfikatory: panel pamięta wskazane miejsce po identyfikatorze tekstu do końca pliku testów.
  const server = fakeServer();
  server.seed(created("latarnia", "Latarnia", TEXT), created("zatoka", "Zatoka", "Zatoka była cicha. Nad zatoką wisiała mgła."));
  await openWork(server.backend, "latarnia");
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu");
  const media = screen(false);
  const distance = () => panel()?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("aria-label");
  expect(distance()).toBe("do 30 słów");

  // Wskazane wystąpienie zostaje wskazane, gdy szerszy odstęp dokłada wcześniejsze.
  await click(button("Powtórzenie „morze”: 2 razy (morze, morza)"));
  expect(marks()).toEqual(["*Morze", "morza"]);
  await click(button("do 60 słów"));
  expect(marks()).toEqual(["morze", "*Morze", "morza"]);
  expect(pressed()).toEqual(["Powtórzenie „morze”: 3 razy (morze, morza)"]);
  await click(button("Powtórzenie „morze”: 3 razy (morze, morza)"));
  expect(marks()).toEqual(["morze", "Morze", "*morza"]);

  // Na wąskim ekranie panel ustępuje tekstowi; po powrocie odstęp i wskazane miejsce są te same.
  media.mockRestore();
  const narrow = screen(true);
  await click(button("Powtórzenie „morze”: 3 razy (morze, morza)"));
  expect(panel()).toBeNull();
  expect(marks()).toEqual(["*morze", "Morze", "morza"]);
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu po powrocie");
  expect(distance()).toBe("do 60 słów");
  expect(pressed()).toEqual(["Powtórzenie „morze”: 3 razy (morze, morza)"]);
  expect(marks()).toEqual(["*morze", "Morze", "morza"]);
  narrow.mockRestore();

  // Odstęp jest wyborem autora na tym urządzeniu: inny tekst otwiera panel z tym samym.
  await click(button("Zamknij panel", panel() as HTMLElement));
  await visit("#/w/zatoka");
  await until(() => shown().startsWith("Zatoka"), "drugi tekst w edytorze");
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu w drugim tekście");
  expect(distance()).toBe("do 60 słów");
  expect(rows("Powtórzenia w pobliżu")).toEqual(["Powtórzenie „zatoka”: 2 razy (zatoka, zatoką)"]);
});

test("pusty tekst nie ma czego liczyć, a po dopisaniu zdania panel liczy sam", async () => {
  const server = fakeServer();
  server.seed(created("a", "Pusty", ""));
  await openWork(server.backend, "a");
  await click(button("Styl"));
  await until(() => panel() !== null, "panel stylu");
  expect(panel()?.textContent).toContain("W tym tekście nie ma jeszcze zdań do policzenia.");
  await replace(0, 0, "Okno było otwarte, a przez okno wpadał wiatr.");
  await wait(500);
  expect(panel()?.querySelector('[data-testid="style-summary"]')?.textContent).toContain("1 zdanie · średnio 8 słów");
  expect(rows("Powtórzenia w pobliżu")).toEqual(["Powtórzenie „okno”: 2 razy"]);
  expect(panel()?.querySelector('[data-testid="style-echoes"]')?.textContent).toContain("1 miejsce, w którym to samo słowo wraca w odstępie do 30 słów");
  // Paski długości zdań biorą kolor z palety wykresów; zmienna spoza palety zostawiała je bez wypełnienia.
  const fill = section("Zdania").querySelector("ul li span[aria-hidden] span") as HTMLElement;
  expect(fill.style.background).toBe("var(--chart-extra)");
});

test("wskazane powtórzenie odnajduje się po zmianie tekstu przez rdzeń i położenie", () => {
  const before = "Dom stał pusty, a w domu cisza. " + "Nikt tu nie zaglądał od wielu długich zimowych miesięcy ani tygodni. ".repeat(6) + "Drugi dom też stał pusty, ale w tym domu ktoś był.";
  const report = styleOf(before);
  const houses = report.echoes.filter((echo) => echo.word === "dom" || echo.word === "domu");
  expect(houses).toHaveLength(2);
  const pick = { kind: "echo" as const, stem: houses[0]?.stem ?? "", at: 0 };
  // Położenie rozstrzyga, o które z dwóch powtórzeń tego samego słowa chodzi.
  expect(resolvePick(report, pick, houses[0]?.ranges[0]?.[0] ?? -1)).toBe(houses[0]?.ranges);
  expect(resolvePick(report, pick, houses[1]?.ranges[0]?.[0] ?? -1)).toBe(houses[1]?.ranges);
  // Powtórzenie, którego już nie ma, nie jest brane z drugiego końca tekstu.
  const fixed = styleOf(before.replace("a w domu cisza", "a w środku cisza"));
  expect(resolvePick(fixed, pick, 0)).toBeNull();
  expect(resolvePick(fixed, { kind: "word", stem: pick.stem, at: 0 }, 0)?.length).toBe(3);
  // Zdanie zostaje wskazane, dopóki należy do najdłuższych; pierwsze, krótkie, do nich nie należy.
  const long = fixed.longest[0];
  expect(resolvePick(fixed, { kind: "sentence", stem: "", at: 0 }, (long?.from ?? 0) + 3)).toEqual([[long?.from, long?.to]]);
  expect(resolvePick(fixed, { kind: "sentence", stem: "", at: 0 }, 0)).toBeNull();
});

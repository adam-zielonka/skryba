import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TOUCH_ONLY } from "../src/lib/platform.ts";
import { button, click, created, fakeServer, hasButton, host, launch, menu, openWork, page, shutdown, sync, type, until, view } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

const ENTER = "Pełny ekran";
const LEAVE = "Wyjdź z pełnego ekranu";

/** Zapytania CSS, na które przeglądarka z testu odpowiada „tak”. */
let media = new Set<string>();

/**
 * Przeglądarka, która umie pełny ekran: jsdom go nie ma. Zapisuje, o co strona prosiła, i sama zgłasza zmianę,
 * tak jak prawdziwa.
 */
function fakeScreen(options: { refuse?: boolean; lock?: boolean } = {}) {
  const calls: string[] = [];
  let current: Element | null = null;
  const change = (next: Element | null) => {
    current = next;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
  Object.defineProperty(document, "fullscreenElement", { get: () => current, configurable: true });
  Object.defineProperty(document, "exitFullscreen", {
    configurable: true,
    value: async () => {
      calls.push("exit");
      change(null);
    },
  });
  Object.defineProperty(Element.prototype, "requestFullscreen", {
    configurable: true,
    value: async function requestFullscreen(this: Element) {
      calls.push("request");
      if (options.refuse) throw new TypeError("Fullscreen request denied");
      change(this);
    },
  });
  if (options.lock !== false) {
    Object.defineProperty(navigator, "keyboard", {
      configurable: true,
      value: { lock: async (keys: string[]) => void calls.push(`lock ${keys.join(",")}`), unlock: () => void calls.push("unlock") },
    });
  }
  return {
    calls,
    /** Autor wychodzi sposobem przeglądarki (przytrzymane Esc), bez udziału aplikacji. */
    leaveByBrowser: () => act(async () => change(null)),
  };
}

function removeScreen() {
  Reflect.deleteProperty(document, "fullscreenEnabled");
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
  Reflect.deleteProperty(Element.prototype, "requestFullscreen");
  Reflect.deleteProperty(navigator, "keyboard");
}

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  media = new Set();
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({ matches: media.has(query), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
});

afterEach(async () => {
  await shutdown();
  removeScreen();
  vi.restoreAllMocks();
});

function library() {
  const server = fakeServer();
  server.seed(created("s", "Scena", "Lena liczy wtorki.", { shelf: "Opowiadania" }));
  return server;
}

const sidebar = () => host.querySelector<HTMLElement>('[data-slot="sidebar"]') as HTMLElement;
const openPalette = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  await until(() => document.querySelector("[cmdk-input]") !== null, "szybkie przejście");
};
const commands = () => [...document.querySelectorAll("[cmdk-item]")].map((item) => item.textContent?.trim());

test("pasek boczny przechodzi na pełny ekran i z niego wychodzi, a Esc zostaje przy aplikacji", async () => {
  const screen = fakeScreen();
  await launch(library().backend, "#/");
  await click(button(ENTER, sidebar()));
  await until(() => hasButton(LEAVE, sidebar()), "przełącznik po wejściu na pełny ekran");
  expect(document.fullscreenElement).toBe(document.documentElement);
  expect(hasButton(ENTER, sidebar())).toBe(false);
  // Esc ma dalej zamykać okna, więc aplikacja prosi przeglądarkę, żeby go jej oddała.
  expect(screen.calls).toEqual(["request", "lock Escape"]);

  await click(button(LEAVE, sidebar()));
  await until(() => hasButton(ENTER, sidebar()), "przełącznik po wyjściu z pełnego ekranu");
  expect(document.fullscreenElement).toBeNull();
  expect(screen.calls).toEqual(["request", "lock Escape", "exit", "unlock"]);
});

test("wyjście sposobem przeglądarki też wraca przełącznik do „Pełny ekran”", async () => {
  const screen = fakeScreen();
  await launch(library().backend, "#/");
  await click(button(ENTER, sidebar()));
  await until(() => hasButton(LEAVE, sidebar()), "pełny ekran");
  await screen.leaveByBrowser();
  expect(hasButton(ENTER, sidebar())).toBe(true);
  expect(hasButton(LEAVE)).toBe(false);
  expect(screen.calls).toEqual(["request", "lock Escape", "unlock"]);
});

test("przeglądarka bez blokady klawiszy przechodzi na pełny ekran tak samo", async () => {
  const screen = fakeScreen({ lock: false });
  await launch(library().backend, "#/");
  await click(button(ENTER, sidebar()));
  await until(() => hasButton(LEAVE, sidebar()), "pełny ekran");
  await click(button(LEAVE, sidebar()));
  expect(screen.calls).toEqual(["request", "exit"]);
  expect(sync.getState().notice).toBeNull();
});

test("przełącznika nie ma, gdy przeglądarka nie umie pełnego ekranu, na urządzeniu tylko z palcem i przy F11", async () => {
  // jsdom: bez pełnego ekranu.
  await launch(library().backend, "#/");
  expect(hasButton(ENTER)).toBe(false);
  await openPalette();
  expect(commands()).toContain("Ustawienia");
  expect(commands()).not.toContain(ENTER);
  await shutdown();

  fakeScreen();
  media = new Set([TOUCH_ONLY]);
  await launch(library().backend, "#/");
  expect(hasButton(ENTER)).toBe(false);
  await shutdown();

  // Przeglądarka sama stoi na pełnym ekranie: strona nie ma z czego wychodzić ani do czego wchodzić.
  media = new Set(["(display-mode: fullscreen)"]);
  await launch(library().backend, "#/");
  expect(hasButton(ENTER)).toBe(false);
  expect(hasButton(LEAVE)).toBe(false);
  await shutdown();

  media = new Set();
  await launch(library().backend, "#/");
  expect(hasButton(ENTER, sidebar())).toBe(true);
});

test("pełny ekran aplikacji zostawia przełącznik, choć przeglądarka zgłasza wtedy tryb pełnoekranowy", async () => {
  fakeScreen();
  await launch(library().backend, "#/");
  await click(button(ENTER, sidebar()));
  media = new Set(["(display-mode: fullscreen)"]);
  await shutdown();
  await launch(library().backend, "#/");
  expect(hasButton(LEAVE, sidebar())).toBe(true);
});

test("odmowa przeglądarki kończy się komunikatem, a przełącznik zostaje, jaki był", async () => {
  const screen = fakeScreen({ refuse: true });
  await launch(library().backend, "#/");
  await click(button(ENTER, sidebar()));
  await until(() => page().includes("Przeglądarka nie pozwoliła przejść na pełny ekran."), "komunikat o odmowie");
  expect(hasButton(ENTER, sidebar())).toBe(true);
  expect(screen.calls).toEqual(["request"]);
});

test("szybkie przejście ma polecenie pełnego ekranu w obecnym stanie", async () => {
  const screen = fakeScreen();
  await launch(library().backend, "#/");
  await openPalette();
  const command = [...document.querySelectorAll("[cmdk-item]")].find((item) => item.textContent?.trim() === ENTER);
  expect(command).toBeDefined();
  await click(command as Element);
  await until(() => document.fullscreenElement !== null, "pełny ekran z polecenia");
  expect(screen.calls[0]).toBe("request");
  await until(() => document.querySelector("[cmdk-input]") === null, "zamknięcie szybkiego przejścia");
  await openPalette();
  expect(commands()).toContain(LEAVE);
  expect(commands()).not.toContain(ENTER);
  // Kto wpisze „pełny ekran”, znajduje także wyjście z niego, choć to polecenie nazywa się inaczej.
  await type(document.querySelector("[cmdk-input]"), "pelny ekran");
  expect(commands()).toContain(LEAVE);
});

test("tryb skupienia ma własny przełącznik pełnego ekranu, a wyjście ze skupienia zostawia pełny ekran", async () => {
  fakeScreen();
  await openWork(library().backend, "s");
  await menu(button("Więcej działań"), "Tryb skupienia");
  await until(() => hasButton("Wyjdź ze skupienia"), "tryb skupienia");
  expect(host.querySelector('[data-slot="sidebar"]')).toBeNull();

  const toggle = button(ENTER);
  // Naciśnięcie myszą nie zabiera fokusu edytorowi.
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  toggle.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  await click(toggle);
  await until(() => hasButton(LEAVE), "pełny ekran w trybie skupienia");

  // Esc wychodzi ze skupienia, nie z pełnego ekranu: ten kończy przeglądarka albo przełącznik.
  await act(async () => {
    view()?.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await until(() => !hasButton("Wyjdź ze skupienia"), "wyjście ze skupienia");
  expect(document.fullscreenElement).toBe(document.documentElement);
  expect(hasButton(LEAVE, sidebar())).toBe(true);
});

test("tryb skupienia bez pełnego ekranu w przeglądarce nie pokazuje przełącznika", async () => {
  await openWork(library().backend, "s");
  await menu(button("Więcej działań"), "Tryb skupienia");
  await until(() => hasButton("Wyjdź ze skupienia"), "tryb skupienia");
  expect(hasButton(ENTER)).toBe(false);
});

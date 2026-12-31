import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AiEntry, type AiPrefs, type Library, streaks } from "@skryba/core";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import type { Backend, LinkStatus } from "../src/backend/types.ts";
import { today } from "../src/lib/actions.ts";
import { lastPlace } from "../src/lib/place.ts";
import { DEFAULT_PREFS, setPrefs } from "../src/lib/prefs.ts";
import { browserEnv, newVersionReady } from "../src/lib/update.ts";
import { type Sync, initSync } from "../src/sync.ts";

// Miesiąc i dzień liczą się z zegara autora. Strefa musi być znana, zanim którykolwiek moduł
// aplikacji zbuduje swoje formaty dat, stąd ustawienie jeszcze przed importami.
const trap = vi.hoisted(() => {
  process.env.TZ = "Europe/Warsaw";
  /** Widoki, które na życzenie testu wykładają się przy rysowaniu. */
  return { writing: false, stats: false };
});

vi.mock("../src/views/Writing.tsx", async (original) => {
  const real = await original<typeof import("../src/views/Writing.tsx")>();
  const { createElement } = await import("react");
  return {
    ...real,
    Writing: (props: Parameters<typeof real.Writing>[0]) => {
      if (trap.writing) throw new Error("Widok pisania wyłożony na próbę");
      return createElement(real.Writing, props);
    },
  };
});

vi.mock("../src/views/Stats.tsx", async (original) => {
  const real = await original<typeof import("../src/views/Stats.tsx")>();
  const { createElement } = await import("react");
  return {
    ...real,
    StatsView: (props: Parameters<typeof real.StatsView>[0]) => {
      if (trap.stats) throw new Error("Statystyki wyłożone na próbę");
      return createElement(real.StatsView, props);
    },
  };
});

let root: Root | null = null;
let host: HTMLElement;
let sync: Sync;

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 4000): Promise<void> {
  const started = performance.now();
  while (!check()) {
    if (performance.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 600)}`);
    await wait(30);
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

/** Nazwa pozycji menu albo polecenia bez skrótu klawiszowego, który stoi przy niej. */
function nameOf(item: Element): string {
  const copy = item.cloneNode(true) as Element;
  for (const keys of copy.querySelectorAll('[data-slot$="-shortcut"]')) keys.remove();
  return copy.textContent?.trim() ?? "";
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

/** Wyjście z pola: React słucha zdarzenia `focusout`. */
const leave = (input: Element | null | undefined) =>
  act(async () => {
    input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });

async function key(target: EventTarget | null | undefined, init: KeyboardEventInit): Promise<KeyboardEvent> {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => {
    (target ?? window).dispatchEvent(event);
  });
  return event;
}

async function visit(hash: string): Promise<void> {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

/** Otwiera menu Radix (reaguje na naciśnięcie wskaźnika, nie na kliknięcie) i wybiera pozycję. */
async function menu(trigger: Element, item: string): Promise<void> {
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await click([...document.querySelectorAll('[role="menuitem"]')].find((el) => nameOf(el) === item));
}

/** Wybiera pozycję z listy rozwijanej o podanej nazwie. */
async function choose(list: string, option: string): Promise<void> {
  await click(document.querySelector(`[aria-label="${list}"]`));
  await click([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === option));
}

async function mount(backend: Backend = createDemoBackend()): Promise<void> {
  location.hash = "#/";
  host = document.createElement("div");
  document.body.append(host);
  sync = initSync(backend);
  const mounted = createRoot(host);
  root = mounted;
  await act(async () => {
    mounted.render(<App />);
    await sync.start();
  });
  await until(() => sync.getState().ready && sync.getState().link === "online", "start biblioteki");
}

async function unmount(): Promise<void> {
  const mounted = root;
  root = null;
  if (mounted) await act(async () => mounted.unmount());
  host?.remove();
}

/** Biblioteka pokazowa, w której kopia z urządzenia niesie coś, czego dzisiejsza aplikacja sama by nie zapisała. */
function demoWith(change: (library: Library) => Partial<Library>): Backend {
  const demo = createDemoBackend();
  return {
    ...demo,
    snapshot: async () => {
      const copy = await demo.snapshot();
      return { ...copy, library: { ...copy.library, ...change(copy.library) } };
    },
  };
}

const withAi = (ai: AiPrefs) => demoWith((library) => ({ prefs: { ...library.prefs, ai } }));

/** Zużycie Claude wpisane godzina po godzinie (czas uniwersalny), zamiast przykładowego z wersji pokazowej. */
function withUsage(entries: { hour: string; calls: number; costUsd: number }[]): Backend {
  const aiLog: Library["aiLog"] = {};
  const usage: Library["usage"] = {};
  for (const { hour, calls, costUsd } of entries) {
    const month = hour.slice(0, 7);
    const entry: AiEntry = { hour, kind: "korekta", model: "claude-opus-5-6", calls, costUsd, inputTokens: 900 * calls, outputTokens: 140 * calls };
    aiLog[month] = { ...aiLog[month], [`${hour}|korekta|claude-opus-5-6`]: entry };
    const sum = usage[month] ?? { costUsd: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
    usage[month] = { costUsd: sum.costUsd + costUsd, inputTokens: sum.inputTokens + entry.inputTokens, outputTokens: sum.outputTokens + entry.outputTokens, calls: sum.calls + calls };
  }
  return demoWith(() => ({ aiLog, usage }));
}

const page = () => document.body.textContent ?? "";
const library = () => sync.getState().library;
const dialog = () => document.querySelector('[role="dialog"]');
const failure = () => document.querySelector('[role="alert"]');
/** Podpisy osi pionowej każdego wykresu w otwartym oknie, od dołu. */
const axes = () => [...(dialog()?.querySelectorAll('[data-testid="chart-axis"]') ?? [])].map((axis) => [...axis.children].map((tick) => tick.textContent ?? ""));
/** Liczba z kafla statystyk o podanym podpisie. */
const tile = (label: string) => [...(dialog()?.querySelectorAll("p") ?? [])].find((p) => p.textContent === label)?.nextElementSibling?.textContent;
const BOOK = "Kantor pamięci";

beforeEach(async () => {
  localStorage.clear();
  // Koszt Claude w bibliotece pokazowej zależy od dnia miesiąca i pod jego koniec dochodzi do progu. Te testy pytają
  // o inne komunikaty, więc ostrzeżenie o progu uchodzi za już pokazane.
  localStorage.setItem("skryba.budget", JSON.stringify({ month: today().slice(0, 7), budget: 1, level: "over" }));
  await mount();
});

afterEach(async () => {
  trap.writing = false;
  trap.stats = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
  await unmount();
  // ustawienia urządzenia żyją poza biblioteką; każdy test zaczyna od domyślnych
  setPrefs(DEFAULT_PREFS);
});

test("kosz: odrzucone zapiski czekają w ustawieniach od najnowszych i wracają do Zebranych", async () => {
  for (let i = 1; i <= 23; i++) {
    await act(async () => {
      sync.dispatch("capture.added", { captureId: `mysl-${i}`, kind: "text", text: `Odrzucona myśl numer ${i}.`, blobs: [] });
      sync.dispatch("capture.discarded", { captureId: `mysl-${i}` });
    });
    // kolejność w koszu wyznacza chwila powstania zapisku
    await wait(3);
  }
  // zdjęcia odrzucone, zanim ktokolwiek je przepisał: zamiast treści widać, czym są
  const blob = (name: string) => ({ sha: name.repeat(64), mime: "image/jpeg", size: 1, name: `${name}.jpg` });
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "kartki", kind: "photo", text: "", blobs: [blob("a"), blob("b")] });
    sync.dispatch("capture.discarded", { captureId: "kartki" });
  });

  await visit("#/ustawienia/kosz");
  const rows = () => [...document.querySelectorAll('[data-testid="discarded-capture"]')];
  await until(() => rows().length > 0, "odrzucone zapiski w koszu", 2000);
  expect(rows()).toHaveLength(20);
  expect(rows()[0]?.textContent).toContain("Zapisek ze zdjęcia");
  expect(rows()[0]?.textContent).toContain("2 zdjęcia bez przepisanej treści");
  expect(rows()[1]?.textContent).toContain("Odrzucona myśl numer 23.");
  expect(rows()[19]?.textContent).toContain("Odrzucona myśl numer 5.");
  expect(page()).toContain("Pokazano 20 z 24, od najnowszych.");

  await click(button("Pokaż starsze"));
  expect(rows()).toHaveLength(24);
  expect(rows()[23]?.textContent).toContain("Odrzucona myśl numer 1.");

  await click(button("Przywróć", rows()[1]));
  expect(library().captures["mysl-23"]?.status).toBe("ready");
  expect(rows()).toHaveLength(23);
  expect(rows().some((row) => row.textContent?.includes("numer 23."))).toBe(false);

  await visit("#/zebrane");
  await until(() => [...host.querySelectorAll("textarea")].some((area) => area.value === "Odrzucona myśl numer 23."), "przywrócony zapisek w Zebranych");
});

test("statystyki: rok wpisany z błędem nie wykłada widoku, a „Całość” mówi, dokąd sięga", async () => {
  await act(async () => {
    expect(sync.dispatch("work.created", { workId: "rok", revisionId: "rok-1", title: "Literówka w roku", shelf: "Codziennik", date: "0202-05-01", text: "kilka słów z kartki", origin: "capture" })).toBeNull();
  });
  await visit("#/statystyki");
  const total = () => Number((dialog()?.querySelector('[data-testid="stats-total"]')?.textContent ?? "").replace(/\s/g, ""));
  await until(() => dialog()?.querySelector('[data-testid="stats-total"]') != null, "statystyki");
  expect(dialog()?.querySelector('[data-testid="stats-clipped"]')).toBeNull();
  const month = total();

  await click(button("Całość"));
  expect(dialog()?.textContent).toContain("Kalendarz pisania");
  expect(dialog()?.textContent).toContain("rok po roku");
  // słowa spod roku 202 leżą dalej niż sto lat wstecz; autor dowiaduje się, że ich tu nie ma
  const note = dialog()?.querySelector('[data-testid="stats-clipped"]')?.textContent ?? "";
  expect(note).toContain("1 maja 202");
  expect(note).toContain("sto lat wstecz");
  expect(total()).toBeGreaterThanOrEqual(month);
});

test("widok, który się wyłożył, zostaje w swoim miejscu: aplikacja działa dalej i daje się z niego wyjść", async () => {
  const logged: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => void logged.push(parts.map(String).join(" ")));
  trap.writing = true;
  await visit("#/pisanie");
  expect(failure()?.textContent).toContain("Ten widok nie dał się wyświetlić");
  expect(logged.some((line) => line.includes("Skryba: widok nie dał się wyświetlić.") && line.includes("Widok pisania wyłożony na próbę"))).toBe(true);
  // pasek boczny, komunikaty i zapisywanie zmian działają dalej
  expect(host.querySelectorAll('[data-slot="sidebar-group-label"]')).toHaveLength(3);
  await act(async () => {
    expect(sync.dispatch("capture.added", { captureId: "mimo-bledu", kind: "text", text: "Myśl zapisana mimo błędu widoku.", blobs: [] })).toBeNull();
    sync.notify("Zapisano w Zebranych.");
  });
  expect(sync.getState().notice?.text).toBe("Zapisano w Zebranych.");
  expect(page()).toContain("Zapisano w Zebranych.");
  expect(library().captures["mimo-bledu"]?.status).toBe("ready");

  // ponowna próba rysuje widok jeszcze raz: dopóki zawodzi, wraca to samo wyjaśnienie
  await click(button("Spróbuj ponownie"));
  expect(failure()).not.toBeNull();
  trap.writing = false;
  await click(button("Spróbuj ponownie"));
  expect(failure()).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Pisanie");

  // przejście do innego widoku samo zdejmuje wyjaśnienie
  trap.writing = true;
  await visit("#/zebrane");
  await visit("#/pisanie");
  expect(failure()).not.toBeNull();
  await visit("#/zebrane");
  expect(failure()).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Zebrane");

  // „Wróć do Dziś” zastępuje zepsuty widok stroną główną także w pamięci miejsca i w historii przeglądarki
  await visit("#/pisanie");
  expect(lastPlace()).toEqual({ name: "writing" });
  const steps = history.length;
  await click(button("Wróć do Dziś"));
  expect(location.hash).toBe("#/");
  expect(history.length).toBe(steps);
  expect(lastPlace()).toEqual({ name: "home" });
  expect(failure()).toBeNull();
  expect(page()).toContain("Co dziś napiszesz?");
});

test("okno, które się wyłożyło, daje się zamknąć, a widok pod nim zostaje", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await visit("#/z/Sennik");
  trap.stats = true;
  await visit("#/statystyki");
  expect(dialog()?.textContent).toContain("Statystyki");
  expect(failure()?.textContent).toContain("To okno nie dało się wyświetlić");
  expect(host.querySelector("h1")?.textContent).toContain("Sennik");
  await click(button("Zamknij"));
  await until(() => location.hash === "#/z/Sennik", "powrót do widoku spod okna");
  expect(dialog()).toBeNull();
  expect(host.querySelector("h1")?.textContent).toContain("Sennik");

  await visit("#/statystyki");
  await click(button("Wróć do Dziś"));
  expect(location.hash).toBe("#/");
  expect(dialog()).toBeNull();
  expect(page()).toContain("Co dziś napiszesz?");
});

test("termin książki: data z rokiem spoza kalendarza nie zapisuje się", async () => {
  await visit(`#/z/${encodeURIComponent(BOOK)}`);
  await until(() => host.querySelector("h1")?.textContent?.includes(BOOK) ?? false, "widok książki");
  await menu(button("Więcej działań", host), "Ustawienia zbioru");
  const deadline = () => document.querySelector<HTMLInputElement>("#shelf-deadline");
  await until(() => deadline() !== null, "okno ustawień zbioru");
  await type(document.querySelector("#shelf-goal"), "60000");
  const before = library().shelves[BOOK]?.goal;

  // rok wpisany z literówką: przeglądarka zgłasza datę spoza zakresu i nic się nie zapisuje
  await type(deadline(), "0202-05-01");
  expect(deadline()?.validity.valid).toBe(false);
  await act(async () => deadline()?.form?.requestSubmit());
  expect(library().shelves[BOOK]?.goal).toEqual(before);
  expect(deadline()).not.toBeNull();

  await type(deadline(), "2031-06-30");
  await act(async () => deadline()?.form?.requestSubmit());
  expect(library().shelves[BOOK]?.goal).toEqual({ words: 60000, deadline: "2031-06-30" });
  expect(deadline()).toBeNull();
});

test("dzienny cel: tylko naprawdę puste pole go wyłącza, a po odmowie w polu zostaje to, co zapisane", async () => {
  await visit("#/ustawienia/pisanie");
  const goal = () => document.querySelector<HTMLInputElement>('input[aria-label="Dzienny cel słów"]');
  await until(() => goal() !== null, "pole celu");
  expect(goal()?.value).toBe("300");

  // odstęp między tysiącami to dalej liczba, a kropka i litery w ogóle nie wchodzą do pola
  await type(goal(), "1 000");
  await leave(goal());
  expect(library().prefs.dailyGoal).toBe(1000);
  expect(goal()?.value).toBe("1000");
  await type(goal(), "1.5oo");
  expect(goal()?.value).toBe("15");
  await type(goal(), "1.500");
  await leave(goal());
  expect(library().prefs.dailyGoal).toBe(1500);

  // liczba spoza zakresu: odmowa z powodem, a w polu znów stoi zapisany cel
  for (const refused of ["500000", "0"]) {
    await type(goal(), refused);
    await leave(goal());
    expect(sync.getState().notice?.text).toBe("Dzienny cel to liczba słów od 1 do 100 000.");
    expect(library().prefs.dailyGoal).toBe(1500);
    expect(goal()?.value).toBe("1500");
    await act(async () => sync.clearNotice());
  }

  await type(goal(), "");
  await leave(goal());
  expect(library().prefs.dailyGoal).toBeUndefined();
  expect(sync.getState().notice).toBeNull();
});

test("„/” w ustawieniach prowadzi do ich wyszukiwarki, a nie do szukania w bibliotece", async () => {
  await visit("#/ustawienia/pisanie");
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Szukaj w ustawieniach"]');
  await until(() => field() !== null, "ustawienia");
  const slash = await key(dialog(), { key: "/" });
  expect(location.hash).toBe("#/ustawienia/pisanie");
  expect(document.activeElement).toBe(field());
  expect(slash.defaultPrevented).toBe(true);
  // w samym polu „/” jest zwykłym znakiem
  const typed = await key(field(), { key: "/" });
  expect(typed.defaultPrevented).toBe(false);
  expect(location.hash).toBe("#/ustawienia/pisanie");
});

test("model zapisany przed zmianą listy: widać jego następcę, a nieznany model nie blokuje innych zmian", async () => {
  await unmount();
  await mount(withAi({ all: { model: "claude-opus-5-5", effort: "high" } }));
  await visit("#/ustawienia/claude");
  const model = () => document.querySelector('[aria-label="Model: Wszystkie zadania"]');
  await until(() => model() !== null, "sekcja Claude");
  expect(model()?.textContent).toBe("Claude Opus 5.6");

  // model, którego ta wersja aplikacji nie zna (np. wybrany na urządzeniu z nowszą): działa i wygląda jak domyślny
  await unmount();
  await mount(withAi({ all: { model: "claude-z-nowszej-wersji", effort: "high" } }));
  await visit("#/ustawienia/claude");
  await until(() => model() !== null, "sekcja Claude");
  expect(model()?.textContent).toBe("Opus 5.6 (domyślny)");
  await click(button("Osobno dla zadań"));
  expect(sync.getState().notice).toBeNull();
  expect(library().prefs.ai).toMatchObject({ perTask: true, all: { effort: "high" }, tasks: { proofread: { effort: "high" }, filing: { effort: "high" } } });
  expect(JSON.stringify(library().prefs.ai)).not.toContain("nowszej");
});

test("osie wykresów: każda linia siatki ma własny podpis, także przy jednym słowie i ułamku centa", async () => {
  // jedno słowo dziś w osobnej teczce, bez linii dziennego celu
  await act(async () => {
    sync.dispatch("prefs.set", { dailyGoal: null });
    sync.dispatch("work.created", { workId: "slowo", revisionId: "slowo-1", title: "", shelf: "Jedno słowo", date: null, text: "Mgła", origin: "editor" });
  });
  await visit("#/statystyki");
  await until(() => dialog()?.querySelector('[data-testid="stats-total"]') != null, "statystyki");
  await choose("Zbiór", "Jedno słowo");
  expect(dialog()?.querySelector('[data-testid="stats-total"]')?.textContent).toBe("1");
  // słowa dzień po dniu, pora dnia i dzień tygodnia: wszędzie szczyt to jedno słowo
  expect(axes()).toEqual([["0", "1"], ["0", "1"], ["0", "1"]]);

  // koszt poniżej centa: oś dostaje tyle miejsc po przecinku, ile trzeba, żeby podpisy się różniły
  await unmount();
  await mount(withUsage([{ hour: new Date().toISOString().slice(0, 13), calls: 1, costUsd: 0.004 }]));
  await visit("#/statystyki");
  await until(() => dialog()?.querySelector('[data-testid="stats-total"]') != null, "statystyki");
  await click(button("AI"));
  expect(axes()).toEqual([["0,000", "0,001", "0,002", "0,003", "0,004"]]);
});

test("statystyki: kafle serii idą za wybranym zbiorem", async () => {
  await act(async () => {
    sync.dispatch("work.created", { workId: "dzis", revisionId: "dzis-1", title: "Jedno zdanie", shelf: "Próby", date: null, text: "Trzy krótkie słowa", origin: "editor" });
  });
  const whole = streaks(library(), today());
  expect(whole.longest).toBeGreaterThan(1);
  await visit("#/statystyki");
  await until(() => dialog()?.querySelector('[data-testid="stats-total"]') != null, "statystyki");
  expect(tile("Najdłuższa seria")).toBe(`${whole.longest} dni`);

  await choose("Zbiór", "Próby");
  expect(tile("Napisane słowa")).toBe("3");
  expect(tile("Seria")).toBe("1 dzień");
  expect(tile("Najdłuższa seria")).toBe("1 dzień");
  expect(dialog()?.textContent).toContain("dziś: 3 słowa");
});

test("„Ten miesiąc” w ustawieniach to miesiąc z zegara autora, nie czasu uniwersalnego", async () => {
  await unmount();
  // Noc sylwestrowa w Warszawie: jest już styczeń, a w czasie uniwersalnym jeszcze grudzień.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T00:30:00+01:00"));
  await mount(
    withUsage([
      { hour: "2026-12-15T10", calls: 3, costUsd: 1.5 },
      { hour: "2026-12-31T23", calls: 1, costUsd: 0.02 },
    ]),
  );
  await visit("#/ustawienia/claude");
  await until(() => page().includes("Ten miesiąc"), "sekcja Claude");
  expect(dialog()?.textContent).toMatch(/0,02\sUSD · 1 zapytanie/);
  expect(dialog()?.textContent).not.toContain("zapytania");
});

test("szybkie przejście na Macu otwiera tylko ⌘K: Ctrl+K zostaje tam klawiszem edycji tekstu", async () => {
  const palette = () => document.querySelector('[data-slot="command-input"]');
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const ctrl = await key(window, { key: "k", ctrlKey: true });
  expect(palette()).toBeNull();
  expect(ctrl.defaultPrevented).toBe(false);
  const command = await key(window, { key: "k", metaKey: true });
  expect(palette()).not.toBeNull();
  expect(command.defaultPrevented).toBe(true);
  await key(window, { key: "k", metaKey: true });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");

  // poza komputerami Apple Ctrl+K działa jak dotąd
  platform.mockRestore();
  await key(window, { key: "k", ctrlKey: true });
  expect(palette()).not.toBeNull();
});

test("szybkie przejście zamyka się bez animacji, żeby litery wpisane zaraz po Esc trafiały do tekstu", async () => {
  // Fokus wraca do tekstu dopiero, gdy okno zniknie z dokumentu, a animacja zamykania trzyma je tam ułamek sekundy.
  // Tutaj animacji nie ma wcale (nie odtwarza ich środowisko testu), więc test pilnuje samego wyłącznika;
  // że litery nie giną, widać dopiero w prawdziwej przeglądarce.
  const frame = () => document.querySelector('[data-slot="command-input"]')?.closest('[data-slot="dialog-content"]');
  await key(window, { key: "k", ctrlKey: true });
  await until(() => frame() != null, "szybkie przejście");
  expect(frame()?.classList.contains("data-closed:animate-none!")).toBe(true);
});

test("okno otwarte skrótem albo z szybkiego przejścia oddaje po zamknięciu fokus miejscu, w którym autor był", async () => {
  const palette = () => document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
  const command = (label: string) => [...document.querySelectorAll("[cmdk-item]")].find((item) => nameOf(item) === label);
  const escape = () => key(document.activeElement, { key: "Escape" });
  // Polecenie wybiera się z okna, które ma już fokus: inaczej następne okno wzięłoby za miejsce powrotu to samo co ono.
  const openPalette = async () => {
    await key(window, { key: "k", ctrlKey: true });
    await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  };
  await visit("#/z/Sennik");
  await until(() => host.querySelector('a[href^="#/"]') !== null, "widok zbioru");
  const place = host.querySelector<HTMLElement>('a[href^="#/"]') as HTMLElement;
  place.focus();
  expect(document.activeElement).toBe(place);

  // szybkie przejście: zamknięte bez wyboru
  await openPalette();
  await escape();
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  await until(() => document.activeElement === place, "fokus po szybkim przejściu");

  // szukanie w bibliotece otwarte skrótem
  await key(window, { key: "f", ctrlKey: true, shiftKey: true });
  await until(() => dialog() !== null && location.hash.startsWith("#/szukaj"), "okno szukania");
  expect(document.activeElement).not.toBe(place);
  await escape();
  await until(() => dialog() === null, "zamknięcie szukania");
  await until(() => document.activeElement === place, "fokus po szukaniu");

  // ustawienia otwarte z szybkiego przejścia: okna, z którego je otwarto, już nie ma
  await openPalette();
  await click(command("Ustawienia"));
  await until(() => location.hash.startsWith("#/ustawienia") && palette() === null && dialog() !== null, "okno ustawień");
  // Szybkie przejście kończy się zamykać chwilę po otwarciu następnego okna; Esc pada dopiero potem.
  await wait(30);
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  await escape();
  await until(() => dialog() === null, "zamknięcie ustawień");
  await until(() => document.activeElement === place, "fokus po ustawieniach");

  // to samo dla zwykłego okna (nowy zapisek) otwartego z szybkiego przejścia
  await openPalette();
  await click(command("Nowy zapisek"));
  await until(() => palette() === null && dialog()?.textContent?.includes("Nowy zapisek") === true && dialog()?.contains(document.activeElement) === true, "okno zapisku");
  await wait(30);
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  await escape();
  await until(() => dialog() === null, "zamknięcie zapisku");
  await until(() => document.activeElement === place, "fokus po zapisku");
});

test("okno zamknięte nad innym otwartym oknem oddaje fokus temu oknu, a nie tekstowi pod spodem", async () => {
  const palette = () => document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
  const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  const openPalette = async () => {
    await key(window, { key: "k", ctrlKey: true });
    await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  };
  const closePalette = async () => {
    await key(document.activeElement, { key: "Escape" });
    await until(() => palette() === null, "zamknięcie szybkiego przejścia");
    // Okno oddaje fokus chwilę po zniknięciu.
    await wait(30);
  };
  await visit("#/z/Sennik");
  await until(() => host.querySelector('a[href^="#/"]') !== null, "widok zbioru");
  const place = host.querySelector<HTMLElement>('a[href^="#/"]') as HTMLElement;
  place.focus();

  // szukanie w bibliotece, a nad nim szybkie przejście zamknięte bez wyboru
  await key(window, { key: "f", ctrlKey: true, shiftKey: true });
  await until(() => dialog() !== null && location.hash.startsWith("#/szukaj"), "okno szukania");
  const search = dialog() as HTMLElement;
  const field = search.querySelector<HTMLInputElement>("input") as HTMLInputElement;
  field.focus();
  expect(document.activeElement).toBe(field);
  await openPalette();
  await closePalette();
  expect(windows()).toEqual([search]);
  expect(document.activeElement).toBe(field);

  // to samo, gdy drugi raz naciśnięty skrót zamyka szybkie przejście
  await openPalette();
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia skrótem");
  await wait(30);
  expect(document.activeElement).toBe(field);
  await key(document.activeElement, { key: "Escape" });
  await until(() => dialog() === null, "zamknięcie szukania");
  await until(() => document.activeElement === place, "fokus po szukaniu");

  // nowy zapisek w trakcie pisania: reszta zdania ma trafić do zapisku, nie do widoku pod oknem
  await openPalette();
  await click([...document.querySelectorAll("[cmdk-item]")].find((item) => nameOf(item) === "Nowy zapisek"));
  await until(() => palette() === null && dialog()?.querySelector("textarea") != null, "okno zapisku");
  const capture = dialog() as HTMLElement;
  const note = capture.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
  note.focus();
  await openPalette();
  await closePalette();
  expect(windows()).toEqual([capture]);
  expect(document.activeElement).toBe(note);
});

test("okno zamknięte nad rozwiniętym menu oddaje fokus menu, a nie tekstowi pod spodem", async () => {
  const palette = () => document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
  const opened = () => document.querySelector<HTMLElement>('[role="menu"][data-state="open"]');
  const inMenu = () => opened()?.contains(document.activeElement) === true;
  await visit("#/w/latarnik");
  await until(() => host.querySelector(".cm-content") !== null, "edytor");
  const text = host.querySelector<HTMLElement>(".cm-content") as HTMLElement;
  text.focus();
  expect(document.activeElement).toBe(text);
  // Menu rozwinięte wskaźnikiem: Radix nie daje fokusu przyciskowi, tylko samemu menu, więc ostatnim
  // miejscem autora poza menu jest tekst.
  const trigger = button("Więcej działań", host);
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  await until(inMenu, "menu z fokusem");

  // szybkie przejście nad menu, zamknięte bez wyboru: strzałka i Enter mają trafić do menu, nie do rękopisu
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  await key(document.activeElement, { key: "Escape" });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  await until(inMenu, "fokus w menu po szybkim przejściu");

  // szukanie w bibliotece otwarte skrótem nad menu
  await key(window, { key: "f", ctrlKey: true, shiftKey: true });
  await until(() => dialog() !== null && location.hash.startsWith("#/szukaj") && dialog()?.contains(document.activeElement) === true, "okno szukania");
  await key(document.activeElement, { key: "Escape" });
  await until(() => dialog() === null, "zamknięcie szukania");
  await until(inMenu, "fokus w menu po szukaniu");

  // ustawienia otwarte z szybkiego przejścia nad menu
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  await click([...document.querySelectorAll("[cmdk-item]")].find((item) => nameOf(item) === "Ustawienia"));
  await until(() => location.hash.startsWith("#/ustawienia") && palette() === null && dialog()?.contains(document.activeElement) === true, "okno ustawień");
  await wait(30);
  await key(document.activeElement, { key: "Escape" });
  await until(() => dialog() === null, "zamknięcie ustawień");
  await until(inMenu, "fokus w menu po ustawieniach");
  expect(document.activeElement).not.toBe(text);

  // menu zamknięte klawiszem oddaje fokus swojemu przyciskowi; dopiero stąd okno wraca do miejsca autora
  await key(document.activeElement, { key: "Escape" });
  await until(() => opened() === null, "zamknięcie menu");
  await until(() => document.activeElement === trigger, "fokus na przycisku menu");
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  await key(document.activeElement, { key: "Escape" });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  await until(() => document.activeElement === trigger, "fokus na przycisku po szybkim przejściu");
});

test("tekst, z którego autor wyszedł bez fokusu w nowym miejscu, nie dostaje go po zamknięciu okna", async () => {
  const palette = () => document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
  await visit("#/w/latarnik");
  await until(() => host.querySelector(".cm-content") !== null, "edytor");
  const text = host.querySelector<HTMLElement>(".cm-content") as HTMLElement;
  text.focus();
  expect(document.activeElement).toBe(text);
  // Safari nie daje fokusu naciśniętemu przyciskowi: tekst traci fokus i nic go nie przejmuje. Ten test pilnuje
  // tylko tego. Że panel historii zasłania tekst na węższym ekranie, sprawdza osobno „zasłonięte miejsce nie
  // dostaje fokusu” w focus.test.ts: tutaj nie ma układu strony.
  await act(async () => text.blur());
  await click(button("Historia", host));
  await until(() => host.querySelector('aside[aria-label="Historia zmian"]') !== null, "panel historii");
  expect(document.activeElement).toBe(document.body);

  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  await key(document.activeElement, { key: "Escape" });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  // Okno oddaje fokus chwilę po zniknięciu.
  await wait(30);
  expect(document.activeElement).toBe(document.body);

  // autor wraca do tekstu: odtąd znów jest to jego miejsce
  await click(button("Zamknij panel", host));
  text.focus();
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście z fokusem w polu");
  await key(document.activeElement, { key: "Escape" });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  await until(() => document.activeElement === text, "fokus w tekście po szybkim przejściu");
});

test("po wybraniu tekstu z szybkiego przejścia fokus nie wraca do odnośnika z poprzedniego widoku", async () => {
  const palette = () => document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
  await visit("#/z/Sennik");
  await until(() => host.querySelector('a[href="#/"]') !== null, "pasek boczny");
  // autor przeszedł na „Dziś” odnośnikiem z paska bocznego: fokus został na odnośniku
  const side = host.querySelector<HTMLElement>('a[href="#/"]') as HTMLElement;
  side.focus();
  await visit("#/");
  expect(document.activeElement).toBe(side);

  // szybkie przejście zamknięte bez wyboru: autor jest tam, gdzie był, więc fokus wraca na odnośnik
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście");
  await key(document.activeElement, { key: "Escape" });
  await until(() => palette() === null, "zamknięcie szybkiego przejścia");
  await until(() => document.activeElement === side, "fokus po zamknięciu bez wyboru");

  // tekst wybrany z szybkiego przejścia: Enter na dawnym odnośniku wyprowadzałby z tekstu, który dopiero się otworzył
  await key(window, { key: "k", ctrlKey: true });
  await until(() => palette() !== null && document.activeElement === palette(), "szybkie przejście");
  await click(document.querySelector('[cmdk-item][data-value^="w-"]'));
  await until(() => location.hash.startsWith("#/w/") && palette() === null, "tekst otwarty z szybkiego przejścia");
  await wait(30);
  expect(side.isConnected).toBe(true);
  expect(document.activeElement).not.toBe(side);
});

test("zamknięcie okna nie zostawia w historii kroku, który „wstecz” zamieniałby z powrotem w okno", async () => {
  await visit("#/dziennik");
  await visit("#/z/Sennik");
  await visit("#/ustawienia");
  await until(() => dialog() !== null, "okno ustawień");
  // przejście między sekcjami to kolejny krok w historii; zamknięcie ma cofnąć oba
  await click(dialog()?.querySelector('nav[aria-label="Sekcje ustawień"] a[href="#/ustawienia/pisanie"]'));
  await until(() => dialog()?.querySelector('input[aria-label="Dzienny cel słów"]') != null, "sekcja Pisanie");
  expect(location.hash).toBe("#/ustawienia/pisanie");
  await click(button("Zamknij"));
  await until(() => location.hash === "#/z/Sennik", "widok spod okna");
  expect(dialog()).toBeNull();
  expect(host.querySelector("h1")?.textContent).toContain("Sennik");

  await act(async () => history.back());
  await until(() => location.hash === "#/dziennik", "poprzedni widok po „wstecz”");
  expect(dialog()).toBeNull();
});

test("nowa wersja nie przeładowuje aplikacji, na którą autor patrzy ani w której ma coś otwarte", async () => {
  const reload = vi.spyOn(browserEnv, "reload").mockImplementation(() => {});
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  /** Aplikacja znika z ekranu albo na niego wraca. */
  const show = async (visible: boolean) => {
    visibility.mockReturnValue(visible ? "visible" : "hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await wait(30);
  };

  await act(async () => {
    expect(await newVersionReady()).toBe("waiting");
  });
  expect(reload).not.toHaveBeenCalled();
  expect(sync.getState().notice).toMatchObject({ text: "Jest nowa wersja Skryby.", sticky: true });

  // otwarte okno ustawień zbioru to praca w toku: ani zniknięcie z ekranu, ani „Przeładuj” go nie zabiera
  await visit(`#/z/${encodeURIComponent(BOOK)}`);
  await until(() => host.querySelector("h1")?.textContent?.includes(BOOK) ?? false, "widok książki");
  await menu(button("Więcej działań", host), "Ustawienia zbioru");
  await until(() => document.querySelector("#shelf-name") !== null, "okno ustawień zbioru");
  await show(false);
  await show(true);
  await click(button("Przeładuj"));
  // odmowa pada po chwili, w której to, co w toku, mogło skończyć się samo
  await until(() => sync.getState().notice?.text.includes("Masz coś w toku") ?? false, "odmowa przeładowania");
  expect(reload).not.toHaveBeenCalled();

  // po zamknięciu okna komunikat z przyciskiem dalej czeka, a strona w tle przeładowuje się sama
  await click(button("Anuluj"));
  await click(button("Zamknij komunikat"));
  expect(sync.getState().notice).toMatchObject({ text: "Jest nowa wersja Skryby.", sticky: true });
  await show(false);
  await until(() => reload.mock.calls.length === 1, "ciche przeładowanie w tle");
});

test("pasek boczny: serwer, który odpowiada, a kanału zmian nie otwiera, to nie „bez sieci”", async () => {
  const demo = createDemoBackend();
  let report: (status: LinkStatus, blocked?: boolean) => void = () => {};
  await mount({
    ...demo,
    connect(after, onMessage, onStatus) {
      report = onStatus;
      return demo.connect(after, onMessage, onStatus);
    },
  });
  const status = () => document.querySelector('[data-sidebar="footer"] [role="status"]')?.textContent?.trim() ?? "";
  expect(status()).toBe("");

  await act(async () => report("offline"));
  expect(status()).toBe("Bez sieci · zapis lokalny");
  expect(document.querySelector("[data-notice]")).toBeNull();

  // Napis w pasku nie może przeczyć komunikatowi, który mówi „To nie brak sieci”.
  await act(async () => report("offline", true));
  expect(status()).toBe("Brak połączenia · zapis lokalny");
  expect(document.querySelector("[data-notice]")?.textContent).toMatch(/Serwer odpowiada, ale nie otwiera połączenia, którym idą zmiany\. To nie brak sieci/);

  await act(async () => report("online"));
  expect(status()).toBe("");
  expect(document.querySelector("[data-notice]")).toBeNull();
});

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import { locate } from "../src/components/AiPanels.tsx";
import { groupSessions } from "../src/lib/history.ts";
import { type Sync, initSync } from "../src/sync.ts";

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
    const text = b.textContent?.trim() ?? "";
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
});

async function open(workId: string): Promise<void> {
  await act(async () => {
    location.hash = `#/w/${workId}`;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await until(() => host.querySelector(".cm-content") !== null, "edytor");
}

test("biblioteka pokazuje półki, utwory i licznik skrzynki", () => {
  const text = host.textContent ?? "";
  for (const expected of ["Skryba", "Opowiadania", "Latarnik", "Sennik", "Miasto bez godziny", "Pomysły", "Skrzynka zapisków"]) {
    expect(text).toContain(expected);
  }
});

test("wyszukiwanie znajduje tekst bez polskich znaków", async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="search"]');
  expect(input).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "dziewczynka zoltym");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("Znalezione: 1");
  expect(host.textContent).toContain("Latarnik");
});

test("utwór otwiera się w edytorze, a historia pokazuje wersje i porównanie", async () => {
  await open("latarnik");
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Tytuł utworu"]')?.value).toBe("Latarnik");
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

test("zapisek ze skrzynki staje się nowym utworem", async () => {
  await act(async () => {
    location.hash = "#/skrzynka";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await until(() => (host.textContent ?? "").includes("Zdanie na początek rozdziału") || host.querySelector("textarea") !== null, "skrzynka");
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toContain("Najtrudniej jest zgasić światło");
  const card = host.querySelector("article");
  expect(card).not.toBeNull();
  await click(button("Nowy utwór", card as Element));
  await click(button("Utwórz utwór", card as Element));
  await until(() => location.hash.startsWith("#/w/"), "przejście do nowego utworu");
  const created = Object.values(sync.getState().library.works).find((w) => w.text.includes("Najtrudniej jest zgasić światło"));
  expect(created).toBeDefined();
  expect(sync.getState().library.captures.c1?.status).toBe("filed");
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

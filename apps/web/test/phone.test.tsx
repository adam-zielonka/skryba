import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { Input } from "../src/components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../src/components/ui/select.tsx";
import { Textarea } from "../src/components/ui/textarea.tsx";
import { useNarrow } from "../src/hooks/use-media.ts";
import { EDGE_PADDING } from "../src/lib/edges.ts";

// jsdom nie liczy układu strony, więc tego, czy widok mieści się na telefonie, żaden z tych testów nie
// widzi: to sprawdza przeglądarka (skill skryba-visual-check). Tu stoją tylko reguły, których złamanie
// wraca jako usterka na iPhonie, a na komputerze nie zostawia śladu.

// `URL` w tym środowisku należy do jsdom, a nie do Node, więc ścieżki nie liczy się tu z `import.meta.url`.
const SRC = path.join(import.meta.dirname, "..", "src");
const styles = readFileSync(path.join(SRC, "styles.css"), "utf8");

let root: Root | null = null;

function render(node: React.ReactNode): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

function media(matching: (query: string) => boolean) {
  const listeners = new Set<() => void>();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        get matches() {
          return matching(query);
        },
        media: query,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      }) as unknown as MediaQueryList,
  );
  return { changed: () => act(() => listeners.forEach((listener) => listener())) };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

test("pole daty i godziny nie ma natywnego wyglądu, bo iPhone ustawia mu wtedy własną szerokość i wysokość", () => {
  const rule = /input:where\(([^)]*)\)\s*\{([^}]*)\}/.exec(styles);
  expect(rule?.[1]).toContain('[type="date"]');
  expect(rule?.[1]).toContain('[type="time"]');
  expect(rule?.[2]).toMatch(/-webkit-appearance:\s*none/);
  expect(rule?.[2]).toMatch(/[^-]appearance:\s*none/);
});

test("na ekranie dotykowym pole do pisania ma pismo co najmniej 16 px, inaczej iPhone powiększa stronę", () => {
  // Pola z komponentów: 16 px na wąskim ekranie, a na dotykowym także na szerokim (telefon trzymany poziomo).
  expect(renderToStaticMarkup(<Input />)).toMatch(/class="[^"]*\btext-base\b[^"]*\bpointer-coarse:text-base\b/);
  expect(renderToStaticMarkup(<Textarea />)).toMatch(/class="[^"]*\btext-base\b[^"]*\bpointer-coarse:text-base\b/);
  // Pola z klasą `.field`.
  expect(/\.field\s*\{([^}]*)\}/.exec(styles)?.[1]).toContain("pointer-coarse:text-base");
  // Edytor: rozmiar z ustawień, ale nie mniej niż 16 px, także po odjęciu punktu na wąskim ekranie.
  const coarse = [...styles.matchAll(/@media \(pointer: coarse\)\s*\{\s*\.cm-editor \.cm-scroller\s*\{\s*font-size:\s*([^;]+);/g)].map((m) => m[1]);
  expect(coarse).toEqual(["max(16px, var(--editor-size))", "max(16px, calc(var(--editor-size) - 1px))"]);
});

test("pole tekstowe mieści tyle wierszy, ile zapowiada, także gdy samo dopasowuje wysokość do treści", () => {
  expect(renderToStaticMarkup(<Textarea rows={3} />)).toContain("min-height:max(4rem, calc(3lh + 1rem + 2px))");
  expect(renderToStaticMarkup(<Textarea />)).not.toContain("min-height");
  // Odstęp podany przez wywołującego wygrywa.
  expect(renderToStaticMarkup(<Textarea rows={3} style={{ minHeight: "10rem" }} />)).toContain("min-height:10rem");
});

test("belka wyszukiwania ma własny odstęp od krawędzi okna obok odstępu od wycięcia ekranu, nie zamiast niego", () => {
  // `safe-top` stoi w `styles.css` poza warstwami, więc na tym samym elemencie wygrywa z `pt-*` i zeruje go wszędzie,
  // gdzie nie ma wycięcia: na komputerze pole przylegało do krawędzi okna, a jego obwódka była ucięta.
  const bars = [...readFileSync(path.join(SRC, "views", "Search.tsx"), "utf8").matchAll(/className="([^"]*\bsafe-top\b[^"]*)"/g)].map((match) => match[1] ?? "");
  expect(bars).toHaveLength(1);
  expect(bars[0]).not.toMatch(/(?:^|[\s:])p[ty]?-/);
});

test("menu i listy trzymają odstęp od krawędzi okna powiększony o wycięcie ekranu i pasek u dołu iPhone'a", () => {
  expect({ ...EDGE_PADDING }).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });

  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const probe = element instanceof HTMLElement && element.getAttribute("aria-hidden") === "true" && element.style.position === "fixed";
    return probe ? ({ paddingTop: "0px", paddingRight: "50px", paddingBottom: "34px", paddingLeft: "50px" } as CSSStyleDeclaration) : real(element, pseudo);
  });
  // Ten sam obiekt podaje już nowe wartości: menu czyta je, gdy się otwiera, a nie gdy powstaje jego opis,
  // więc po obrocie telefonu dostaje odstęp z nowego ułożenia.
  expect({ ...EDGE_PADDING }).toEqual({ top: 8, right: 58, bottom: 42, left: 58 });
});

test("lista wyboru: na ekranie dotykowym otwiera się przy polu i liczy się z krawędziami, myszą — na polu", () => {
  const list = () => (
    <Select open value="2026">
      <SelectTrigger aria-label="Rok">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="2026">2026</SelectItem>
        <SelectItem value="2025">2025</SelectItem>
      </SelectContent>
    </Select>
  );
  const placed = () => document.querySelector('[data-slot="select-content"]')?.getAttribute("data-align-trigger");

  media(() => false);
  render(list());
  expect(placed()).toBe("true");
  act(() => root?.unmount());

  media((query) => query === "(pointer: coarse)");
  render(list());
  expect(placed()).toBe("false");
});

test("wąski ekran: skrócona podpowiedź w polu zmienia się razem z szerokością okna", () => {
  let width = 375;
  const screen = media((query) => query === "(max-width: 639px)" && width < 640);
  function Field() {
    return <input placeholder={useNarrow() ? "Tytuł nowego tekstu" : "Tytuł nowego tekstu (można nadać później)"} />;
  }
  const host = render(<Field />);
  expect(host.querySelector("input")?.placeholder).toBe("Tytuł nowego tekstu");
  width = 812;
  screen.changed();
  expect(host.querySelector("input")?.placeholder).toBe("Tytuł nowego tekstu (można nadać później)");
});

test("siatka z kolumnami dopiero od szerszego ekranu ma na telefonie jedną kolumnę, która umie się zwęzić", () => {
  // Bez `grid-cols-1` jedyna kolumna jest automatyczna i rośnie do najdłuższego nierozdzielnego napisu:
  // tytuł obcięty wielokropkiem (`truncate`) rozpycha wtedy całą stronę poza ekran.
  const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((name) => name.endsWith(".tsx"));
  const loose: string[] = [];
  for (const name of files) {
    const text = readFileSync(path.join(SRC, name), "utf8");
    for (const [, classes] of text.matchAll(/"([^"\n]*\bgrid\b[^"\n]*)"/g)) {
      const tokens = (classes ?? "").split(/\s+/);
      if (tokens.includes("grid") && tokens.some((token) => /^(sm|md|lg|xl|2xl):grid-cols-/.test(token)) && !tokens.some((token) => token.startsWith("grid-cols-"))) loose.push(`${name}: ${classes}`);
    }
  }
  expect(loose).toEqual([]);
});

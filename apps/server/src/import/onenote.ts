import { createHash } from "node:crypto";
import { countWords, fold, isClockTime, isIsoDate, type AnyDraftEvent, type Library, type ShelfKind } from "@skryba/core";
import { decode, wrap } from "./apple-journal.ts";
import { keyOf, normalizeText, similarity } from "./markdown.ts";

/**
 * Import notesu OneNote przerobionego na HTML programem one2html
 * (https://github.com/msiemens/one2html): katalog sekcji ze stronami `*.html`.
 * Każda strona staje się utworem z tytułem i datą utworzenia strony,
 * a sekcja — zbiorem.
 */

interface Element {
  tag: string;
  attrs: string;
  children: Node[];
}
type Node = Element | string;

const VOID = new Set(["br", "img", "hr", "meta", "link", "input"]);
/** Znaczniki pomijane razem z zawartością: ikony, skrypty i nawigacja spisu stron. */
const SKIPPED = new Set(["head", "svg", "script", "style", "nav", "iframe"]);
const BLOCK = new Set(["#root", "html", "body", "div", "p", "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);

function parseHtml(html: string): Element {
  const root: Element = { tag: "#root", attrs: "", children: [] };
  const stack: Element[] = [root];
  let skip: string | null = null;
  for (const token of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) ?? []) {
    const tag = /^<\s*(\/?)\s*([a-z][a-z0-9]*)([\s\S]*?)(\/?)>$/i.exec(token);
    const name = (tag?.[2] ?? "").toLowerCase();
    if (skip) {
      if (tag?.[1] === "/" && name === skip) skip = null;
      continue;
    }
    const top = stack[stack.length - 1] ?? root;
    if (!tag) {
      if (!token.startsWith("<")) top.children.push(token);
      continue;
    }
    if (tag[1] === "/") {
      const index = stack.findLastIndex((element) => element.tag === name);
      if (index > 0) stack.length = index;
      continue;
    }
    if (SKIPPED.has(name)) {
      if (!tag[4]) skip = name;
      continue;
    }
    const element: Element = { tag: name, attrs: tag[3] ?? "", children: [] };
    top.children.push(element);
    if (!VOID.has(name) && !tag[4]) stack.push(element);
  }
  return root;
}

function attr(element: Element, name: string): string {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, "i").exec(element.attrs)?.[1] ?? "";
}

const hasClass = (element: Element, name: string) => attr(element, "class").split(/\s+/).includes(name);

function find(node: Element, test: (element: Element) => boolean): Element | null {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (test(child)) return child;
    const inner = find(child, test);
    if (inner) return inner;
  }
  return null;
}

const tidy = (text: string) =>
  text
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();

/** Wyróżnienie elementu jako znaczniki Markdown, od zewnętrznego: np. `~~ **`. Pusty napis dla zwykłego tekstu. */
function styleOf(node: Element): string {
  const style = attr(node, "style");
  const bold = node.tag === "strong" || node.tag === "b" || /font-weight:\s*(bold|[6-9]00)/.test(style);
  const italic = node.tag === "em" || node.tag === "i" || /font-style:\s*italic/.test(style);
  const struck = node.tag === "s" || node.tag === "del" || /line-through/.test(style);
  return [struck ? "~~" : "", bold && italic ? "***" : bold ? "**" : italic ? "*" : ""].filter(Boolean).join(" ");
}

const styled = (text: string, style: string) => style.split(" ").reduceRight((inner, mark) => wrap(inner, mark), text);

/** Elementy o własnym zapisie, których nie wolno zlać z sąsiednim tekstem. */
const standsAlone = (node: Element) => node.tag === "br" || node.tag === "a" || attr(node, "role") === "checkbox";

/**
 * Tekst ciągu węzłów. OneNote tnie jedno wyróżnienie na kilka sąsiednich kawałków
 * (choćby przy każdej literze z innego kroju), więc sąsiedzi o tym samym wyróżnieniu
 * dostają wspólne znaczniki — inaczej w środku słowa zostawałyby gwiazdki.
 */
function inlineOf(nodes: Node[]): string {
  const runs: { style: string; text: string }[] = [];
  for (const node of nodes) {
    const plain = typeof node === "string" || standsAlone(node);
    const style = plain ? "" : styleOf(node);
    const text = plain ? inline(node) : inlineOf(node.children);
    const last = runs[runs.length - 1];
    if (last && last.style === style) last.text += text;
    else runs.push({ style, text });
  }
  return runs.map((run) => styled(run.text, run.style)).join("");
}

function inline(node: Node): string {
  if (typeof node === "string") return decode(node.replace(/\s+/g, " "));
  if (node.tag === "br") return "\n";
  if (attr(node, "role") === "checkbox") return attr(node, "aria-checked") === "true" ? "[x] " : "[ ] ";
  const text = inlineOf(node.children);
  if (node.tag === "a") {
    const href = decode(attr(node, "href"));
    const label = text.trim();
    if (!/^https?:/i.test(href)) return text;
    return !label || label === href ? href : `[${label}](${href})`;
  }
  return styled(text, styleOf(node));
}

interface Block {
  lines: string[];
  list?: boolean;
}

function blocksOf(nodes: Node[]): Block[] {
  const out: Block[] = [];
  let run: Node[] = [];
  const flush = () => {
    const text = tidy(inlineOf(run));
    run = [];
    if (text) out.push({ lines: text.split("\n") });
  };
  for (const node of nodes) {
    if (typeof node === "string" || !BLOCK.has(node.tag)) {
      run.push(node);
      continue;
    }
    flush();
    out.push(...blockOf(node));
  }
  flush();
  return out;
}

function blockOf(element: Element): Block[] {
  if (element.tag === "ul" || element.tag === "ol") return listOf(element);
  if (element.tag === "table") return tableOf(element);
  const heading = /^h([1-6])$/.exec(element.tag);
  if (heading) {
    const text = tidy(inlineOf(element.children)).replace(/\n/g, " ");
    return text ? [{ lines: [`${"#".repeat(Number(heading[1]))} ${text}`] }] : [];
  }
  if (element.tag === "blockquote") return blocksOf(element.children).map((block) => ({ lines: block.lines.map((line) => `> ${line}`) }));
  return blocksOf(element.children);
}

function listOf(element: Element): Block[] {
  const ordered = element.tag === "ol";
  const lines: string[] = [];
  let count = 0;
  for (const child of element.children) {
    if (typeof child === "string") continue;
    const [first, ...rest] = child.tag === "li" ? blocksOf(child.children) : blockOf(child);
    if (!first) continue;
    if (child.tag !== "li" || first.list) {
      // Punkt bez własnego tekstu: lista z jego wnętrza zostaje na tym samym poziomie.
      for (const block of [first, ...rest]) lines.push(...block.lines);
      continue;
    }
    count++;
    const marker = ordered ? `${count}. ` : "- ";
    const pad = " ".repeat(marker.length);
    lines.push(marker + (first.lines[0] ?? ""), ...first.lines.slice(1).map((line) => pad + line));
    for (const block of rest) {
      if (!block.list) lines.push("");
      lines.push(...block.lines.map((line) => (line ? pad + line : line)));
    }
  }
  return lines.length > 0 ? [{ lines, list: true }] : [];
}

function tableOf(element: Element): Block[] {
  const rows: string[][] = [];
  const visit = (node: Element) => {
    for (const child of node.children) {
      if (typeof child === "string") continue;
      if (child.tag === "tr") {
        const cells = child.children.filter((cell): cell is Element => typeof cell !== "string" && (cell.tag === "td" || cell.tag === "th"));
        rows.push(
          cells.map((cell) =>
            blocksOf(cell.children)
              .flatMap((block) => block.lines)
              .map((line) => line.trim().replace(/^(- |\d+\. )/, ""))
              .filter(Boolean)
              .join(" / ")
              .replace(/\|/g, "\\|"),
          ),
        );
      } else visit(child);
    }
  };
  visit(element);
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (width === 0) return [];
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [{ lines: [line(head), line(Array<string>(width).fill("---")), ...body.map(line)] }];
}

const MONTHS = [["sty", "jan"], ["lut", "feb"], ["mar"], ["kwi", "apr"], ["maj", "may"], ["cze", "jun"], ["lip", "jul"], ["sie", "aug"], ["wrz", "sep"], ["paz", "oct"], ["lis", "nov"], ["gru", "dec"]];

function isoDate(year: string, month: number, day: string): string | null {
  const date = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isIsoDate(date) ? date : null;
}

/** Data z nagłówka strony: „30 września 2015”, „September 30, 2015”, „30.09.2015” albo „2015-09-30”. */
export function parseNoteDate(text: string): string | null {
  const monthOf = (word: string) => MONTHS.findIndex((stems) => stems.includes(fold(word).slice(0, 3))) + 1;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return isoDate(iso[1] ?? "", Number(iso[2]), iso[3] ?? "");
  const dotted = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(text);
  if (dotted) return isoDate(dotted[3] ?? "", Number(dotted[2]), dotted[1] ?? "");
  const dayFirst = /(\d{1,2})\.?\s+(\p{L}+)\s+(\d{4})/u.exec(text);
  if (dayFirst) return isoDate(dayFirst[3] ?? "", monthOf(dayFirst[2] ?? ""), dayFirst[1] ?? "");
  const monthFirst = /(\p{L}+)\s+(\d{1,2}),\s*(\d{4})/u.exec(text);
  if (monthFirst) return isoDate(monthFirst[3] ?? "", monthOf(monthFirst[1] ?? ""), monthFirst[2] ?? "");
  return null;
}

/**
 * Godzina z nagłówka strony („18:28”, „6:28 PM”) w postaci GG:MM. OneNote pisze ją pod datą, w czasie
 * urządzenia, na którym strona powstała.
 */
export function parseNoteTime(text: string): string | null {
  const match = /(?:^|[^\d:.])(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([ap])\.?m\b)?/i.exec(text);
  if (!match) return null;
  const half = match[3]?.toLowerCase();
  let hour = Number(match[1]);
  if (half && (hour < 1 || hour > 12)) return null;
  if (half === "p" && hour < 12) hour += 12;
  if (half === "a" && hour === 12) hour = 0;
  const time = `${String(hour).padStart(2, "0")}:${match[2]}`;
  return isClockTime(time) ? time : null;
}

export interface NotePage {
  /** Ścieżka pliku strony względem katalogu notesu, z ukośnikami. */
  path: string;
  /** Sekcja: katalog strony względem katalogu notesu. */
  section: string;
  title: string;
  date: string | null;
  /** Godzina powstania strony z jej nagłówka (GG:MM); nagłówek nie zawsze ją ma. */
  time?: string | null;
  text: string;
}

/** Czyta stronę zapisaną przez one2html. Pliki bez nagłówka strony (spisy sekcji) dają null. */
export function parsePage(html: string): Pick<NotePage, "title" | "date" | "time" | "text"> | null {
  const root = parseHtml(html);
  const heading = find(root, (element) => element.tag === "div" && hasClass(element, "title"));
  if (!heading) return null;
  const parts = heading.children
    .filter((child): child is Element => typeof child !== "string")
    .map((child) => tidy(child.children.map(inline).join(" ")).replace(/\s+/g, " "));
  // Tytuł stoi w pierwszej ramce nagłówka, data i godzina w następnej; strona bez tytułu ma samą datę.
  const titled = parts.length > 1 || parseNoteDate(parts[0] ?? "") === null;
  const title = titled ? (parts[0] ?? "") : "";
  const stamp = parts.slice(titled ? 1 : 0).join(" ");
  const date = parseNoteDate(stamp);
  // Godzina liczy się tylko przy dacie: sama mówiłaby o dniu, którego nagłówek nie podaje.
  const time = date ? parseNoteTime(stamp) : null;
  const strip = (node: Element): Element => ({ ...node, children: node.children.filter((child) => child !== heading).map((child) => (typeof child === "string" ? child : strip(child))) });
  const text = normalizeText(
    blocksOf(strip(root).children)
      .map((block) => block.lines.join("\n"))
      .join("\n\n"),
  );
  return { title: title.normalize("NFC"), date, time, text };
}

export interface NoteShelfSummary {
  kind: ShelfKind;
  /** Zbiór powstanie przy imporcie. */
  fresh: boolean;
  works: number;
  words: number;
  from: string | null;
  to: string | null;
}

export interface NotePlan {
  events: AnyDraftEvent[];
  created: number;
  /** Strony już obecne w bibliotece: z wcześniejszego importu albo z tą samą datą, tytułem i podobną treścią. */
  present: number;
  /** Teksty już obecne, które dostają godzinę ze strony: wcześniejszy import jej nie czytał. */
  timed: number;
  /** Strony bez treści. */
  empty: number;
  /** Strony z pominiętych sekcji. */
  skipped: number;
  shelves: Map<string, NoteShelfSummary>;
}

export interface NoteOptions {
  /** Nazwa notesu: wchodzi do identyfikatorów, więc ten sam import niczego nie dubluje. */
  sourceId: string;
  /** Zbiór dla sekcji albo null, gdy sekcję należy pominąć. */
  shelfOf(section: string): string | null;
  /** Rodzaj dla zbioru, którego jeszcze nie ma w bibliotece. */
  kindOf(shelf: string): ShelfKind;
  /** Chwila importu: data zdarzeń dla stron bez daty. */
  now: string;
}

const DEVICE = "import";
const SAME_PIECE = 0.5;

function hash(...parts: string[]): string {
  return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 24);
}

export function planNoteImport(pages: NotePage[], library: Library, options: NoteOptions): NotePlan {
  const plan: NotePlan = { events: [], created: 0, present: 0, timed: 0, empty: 0, skipped: 0, shelves: new Map() };
  const existing = Object.values(library.works).filter((work) => !work.trashed);
  const timed = new Set<string>();

  for (const page of [...pages].sort((a, b) => a.path.localeCompare(b.path))) {
    const shelf = options.shelfOf(page.section);
    if (shelf === null) {
      plan.skipped++;
      continue;
    }
    if (!page.text) {
      plan.empty++;
      continue;
    }
    const workId = `n-${hash("onenote", options.sourceId, page.path)}`;
    const key = keyOf(page.title, null);
    const own = library.works[workId];
    const twin = existing.find((work) => work.date === page.date && keyOf(work.title, null) === key && similarity(work.text, page.text) >= SAME_PIECE);
    if (own || twin) {
      plan.present++;
      // Import sprzed czytania godzin zostawił tekst bez niej. Dostaje ją teraz, o ile dalej ma dzień strony
      // i nie ma własnej godziny. Identyfikator zdarzenia jest stały, więc godzina zdjęta potem przez autora
      // nie wraca przy następnej powtórce.
      const target = own && !own.trashed ? own : twin;
      if (target && page.time && !target.time && target.date === page.date && !timed.has(target.id)) {
        timed.add(target.id);
        plan.timed++;
        plan.events.push({ id: `n-${hash("time", target.id, page.time)}`, at: options.now, device: DEVICE, type: "work.updated", payload: { workId: target.id, time: page.time } });
      }
      continue;
    }

    let summary = plan.shelves.get(shelf);
    if (!summary) {
      const known = library.shelves[shelf]?.kind;
      summary = { kind: known ?? options.kindOf(shelf), fresh: known === undefined, works: 0, words: 0, from: null, to: null };
      plan.shelves.set(shelf, summary);
      if (known === undefined) {
        plan.events.push({ id: `n-${hash("shelf", shelf)}`, at: options.now, device: DEVICE, type: "shelf.set", payload: { shelf, kind: summary.kind } });
      }
    }
    summary.works++;
    summary.words += countWords(page.text);
    if (page.date) {
      if (!summary.from || page.date < summary.from) summary.from = page.date;
      if (!summary.to || page.date > summary.to) summary.to = page.date;
    }

    const revisionId = `r-${hash(workId, page.text)}`;
    plan.events.push({
      id: `n-${hash(workId, revisionId)}`,
      at: page.date ? `${page.date}T12:00:00.000Z` : options.now,
      device: DEVICE,
      type: "work.created",
      payload: {
        workId,
        revisionId,
        title: page.title,
        shelf,
        date: page.date,
        text: page.text,
        origin: "import",
        note: "OneNote",
        source: `OneNote: ${options.sourceId}/${page.path}`,
        ...(page.date && page.time ? { time: page.time } : {}),
      },
    });
    plan.created++;
  }
  return plan;
}

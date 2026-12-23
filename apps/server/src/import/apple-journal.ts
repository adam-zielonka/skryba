import { createHash } from "node:crypto";
import type { AnyDraftEvent, Library, Work } from "@skryba/core";
import { keyOf, normalizeText, plainForm, similarity } from "./markdown.ts";

/**
 * Import eksportu z aplikacji Dziennik (Apple Journal): katalog `Entries`
 * z plikami `RRRR-MM-DD_Tytuł.html` i katalog `Resources` ze zdjęciami.
 */

export interface JournalEntry {
  file: string;
  date: string;
  title: string;
  text: string;
  /** Nazwy plików z katalogu Resources, w kolejności z wpisu. */
  images: string[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** Otacza tekst znacznikiem Markdown, zostawiając odstępy na zewnątrz znacznika. */
export function wrap(text: string, mark: string): string {
  if (!mark || !text.trim()) return text;
  const lead = /^\s*/.exec(text)?.[0] ?? "";
  const trail = /\s*$/.exec(text)?.[0] ?? "";
  return `${lead}${mark}${text.trim()}${mark}${trail}`;
}

/**
 * Zamienia treść wpisu (HTML z „Cocoa HTML Writer”) na Markdown: akapity,
 * cytaty, listy, kursywa i pogrubienie. Krój i rozmiar pisma są pomijane.
 */
export function htmlToMarkdown(body: string, css: string): string {
  const marks = new Map<string, string>();
  for (const [, name = "", rules = ""] of css.matchAll(/span\.(\w+)\s*\{([^}]*)\}/g)) {
    const bold = /font-weight:\s*(bold|[6-9]00)/.test(rules);
    const italic = /font-style:\s*italic/.test(rules);
    marks.set(name, bold && italic ? "***" : bold ? "**" : italic ? "*" : "");
  }

  /** `list` to numer listy, do której należy punkt (0 dla zwykłego akapitu). */
  const blocks: { prefix: string; text: string; list: number }[] = [];
  const inline: { mark: string; text: string }[] = [{ mark: "", text: "" }];
  const lists: { ordered: boolean; count: number; serial: number }[] = [];
  let listSerial = 0;
  let quote = 0;
  let item = false;

  const append = (text: string) => {
    const top = inline[inline.length - 1];
    if (top) top.text += text;
  };
  const flush = () => {
    while (inline.length > 1) {
      const closed = inline.pop();
      if (closed) append(wrap(closed.text, closed.mark));
    }
    const root = inline[0];
    if (!root) return;
    const text = root.text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
    root.text = "";
    if (!text) return;
    const list = lists[lists.length - 1];
    let prefix = "> ".repeat(quote);
    if (item && list) prefix += list.ordered ? `${list.count}. ` : "- ";
    blocks.push({ prefix, text, list: item && list ? list.serial : 0 });
    item = false;
  };

  for (const token of body.match(/<[^>]+>|[^<]+/g) ?? []) {
    if (!token.startsWith("<")) {
      append(decode(token.replace(/\s+/g, " ")));
      continue;
    }
    const tag = /^<\s*(\/?)\s*([a-z0-9]+)/i.exec(token);
    if (!tag) continue;
    const closing = tag[1] === "/";
    const name = (tag[2] ?? "").toLowerCase();
    switch (name) {
      case "p":
      case "div":
        flush();
        break;
      case "br":
        // Sam <br> w akapicie to pusty wiersz; w środku tekstu — złamanie wiersza.
        if (inline.some((level) => level.text.trim())) append("\n");
        break;
      case "blockquote":
        flush();
        quote = Math.max(0, quote + (closing ? -1 : 1));
        break;
      case "ul":
      case "ol":
        flush();
        if (closing) lists.pop();
        else lists.push({ ordered: name === "ol", count: 0, serial: ++listSerial });
        break;
      case "li": {
        flush();
        const list = lists[lists.length - 1];
        if (!closing && list) {
          list.count++;
          item = true;
        }
        break;
      }
      case "span":
        if (closing) {
          if (inline.length > 1) {
            const closed = inline.pop();
            if (closed) append(wrap(closed.text, closed.mark));
          }
        } else {
          const className = /class\s*=\s*["']([^"']+)["']/.exec(token)?.[1] ?? "";
          inline.push({ mark: marks.get(className) ?? "", text: "" });
        }
        break;
      case "b":
      case "strong":
      case "i":
      case "em":
        if (closing) {
          if (inline.length > 1) {
            const closed = inline.pop();
            if (closed) append(wrap(closed.text, closed.mark));
          }
        } else {
          inline.push({ mark: name === "b" || name === "strong" ? "**" : "*", text: "" });
        }
        break;
      default:
        break;
    }
  }
  flush();

  let out = "";
  blocks.forEach((block, index) => {
    const previous = blocks[index - 1];
    if (previous) out += block.list !== 0 && previous.list === block.list ? "\n" : "\n\n";
    out += block.text
      .split("\n")
      .map((line, lineIndex) => (lineIndex === 0 ? block.prefix : block.prefix.replace(/(- |\d+\. )$/, "  ")) + line)
      .join("\n");
  });
  return normalizeText(out);
}

export function parseEntry(file: string, html: string): JournalEntry | null {
  const name = /^(\d{4}-\d{2}-\d{2})/.exec(file);
  if (!name?.[1]) return null;
  const bodyStart = html.indexOf("<body");
  const css = bodyStart > 0 ? html.slice(0, bodyStart) : "";
  const body = bodyStart > 0 ? html.slice(bodyStart) : html;
  const title = decode((/<div class=['"]title['"]>([\s\S]*?)<\/div>/.exec(body)?.[1] ?? "").replace(/<[^>]+>/g, "")).trim();
  const marker = /<div class=['"]bodyText['"]>/.exec(body);
  const content = marker ? body.slice(marker.index + marker[0].length).replace(/<\/body>[\s\S]*$/, "") : "";
  const images = [...body.matchAll(/<img[^>]+src=["'](?:\.\.\/)?Resources\/([^"']+)["']/g)].map((m) => decodeURIComponent(m[1] ?? ""));
  return { file, date: name[1], title: title.normalize("NFC"), text: htmlToMarkdown(content, css), images };
}

export interface JournalPlan {
  events: AnyDraftEvent[];
  created: number;
  /** Wpisy dopasowane do istniejących utworów, których treść się różni: nowa wersja. */
  revised: number;
  /** Wpisy dopasowane do istniejących utworów o tej samej treści. */
  unchanged: number;
  /** Wpisy bez treści. */
  empty: number;
  /** Ta sama data i tytuł co istniejący utwór, ale wyraźnie inna treść: osobny utwór. */
  lookalikes: number;
  /** Wpisy już obecne w bibliotece, przeniesione do wskazanego dziennika (opcja `assign`). */
  moved: number;
}

export interface JournalOptions {
  shelf: string;
  /**
   * Przenosi do `shelf` także wpisy, które już są w bibliotece. Eksport całego
   * Dziennika Apple nie zapisuje, do którego dziennika należał wpis — podział
   * odtwarza się, eksportując każdy dziennik osobno i importując go z tą opcją.
   */
  assign?: boolean;
  /** Chwila importu; od niej liczą się nowe wersje dopasowanych utworów. */
  now: string;
  /** Zamienia nazwę pliku ze zdjęciem na odnośnik Markdown (albo null, gdy pliku brak). */
  attach(image: string): string | null;
  /**
   * Czy wersja o tym identyfikatorze jest już w historii biblioteki. Dzięki temu ponowny import
   * tego samego eksportu nie kładzie dawnej treści wpisu na wierzch tego, co autor napisał potem
   * w Skrybie. Bez tej funkcji import zachowuje się jak przy pierwszym uruchomieniu.
   */
  known?(revisionId: string): boolean;
}

const DEVICE = "import";
const SAME_PIECE = 0.5;
const DIFFERENT_PIECE = 0.3;

function hash(...parts: string[]): string {
  return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 24);
}

/**
 * Dopasowuje wpisy do utworów już obecnych w bibliotece (po dacie i tytule,
 * a przy samym tytule dodatkowo po podobieństwie treści) i planuje zdarzenia.
 */
export function planJournalImport(entries: JournalEntry[], library: Library, options: JournalOptions): JournalPlan {
  const plan: JournalPlan = { events: [], created: 0, revised: 0, unchanged: 0, empty: 0, lookalikes: 0, moved: 0 };
  if (library.shelves[options.shelf]?.kind === undefined) {
    plan.events.push({ id: `j-${hash("shelf", options.shelf)}`, at: options.now, device: DEVICE, type: "shelf.set", payload: { shelf: options.shelf, kind: "journal" } });
  }
  const assign = (work: Work) => {
    if (!options.assign || work.trashed || work.shelf === options.shelf) return;
    plan.events.push({ id: `j-${hash("assign", work.id, options.shelf)}`, at: options.now, device: DEVICE, type: "work.updated", payload: { workId: work.id, shelf: options.shelf } });
    plan.moved++;
  };
  const works = Object.values(library.works).filter((w) => !w.trashed);
  const byTitle = new Map<string, Work[]>();
  for (const work of works) {
    const key = keyOf(work.title, null);
    if (!key) continue;
    const list = byTitle.get(key);
    if (list) list.push(work);
    else byTitle.set(key, [work]);
  }
  const titleCount = new Map<string, number>();
  for (const entry of entries) {
    const key = keyOf(entry.title, null);
    if (key) titleCount.set(key, (titleCount.get(key) ?? 0) + 1);
  }
  const taken = new Set<string>();

  for (const entry of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    let text = entry.text;
    for (const image of entry.images) {
      const link = options.attach(image);
      if (link) text = `${text}\n\n${link}`.trim();
    }
    if (!text) {
      plan.empty++;
      continue;
    }
    const key = keyOf(entry.title, null);
    const sameTitle = (key ? (byTitle.get(key) ?? []) : []).filter((w) => !taken.has(w.id));
    let match: Work | undefined;
    const dated = sameTitle.filter((w) => w.date === entry.date);
    if (dated.length === 1 && dated[0]) {
      if (similarity(dated[0].text, text) >= DIFFERENT_PIECE) match = dated[0];
      else plan.lookalikes++;
    } else if (key && sameTitle.length === 1 && sameTitle[0] && titleCount.get(key) === 1) {
      if (similarity(sameTitle[0].text, text) >= SAME_PIECE) match = sameTitle[0];
    }

    if (match) {
      taken.add(match.id);
      assign(match);
      if (match.date === null) {
        plan.events.push({
          id: `j-${hash("date", match.id, entry.date)}`,
          at: options.now,
          device: DEVICE,
          type: "work.updated",
          payload: { workId: match.id, date: entry.date },
        });
      }
      if (plainForm(match.text) === plainForm(text)) {
        plan.unchanged++;
        continue;
      }
      const revisionId = `r-${hash(match.id, "journal", text)}`;
      // Ta treść wpisu już raz trafiła do tego tekstu: przy założeniu albo jako wersja z eksportu.
      // Różnica bierze się więc z pisania w Skrybie i ponowny import nie ma czego dokładać.
      if (options.known?.(revisionId) || options.known?.(`r-${hash(match.id, text)}`)) {
        plan.unchanged++;
        continue;
      }
      plan.events.push({
        id: `j-${hash(match.id, revisionId)}`,
        at: options.now,
        device: DEVICE,
        type: "work.revised",
        payload: {
          workId: match.id,
          revisionId,
          baseRevisionId: match.headRevisionId,
          text,
          origin: "import",
          note: `Dziennik Apple: ${entry.file}`,
        },
      });
      plan.revised++;
      continue;
    }

    const workId = `j-${hash("journal", entry.file)}`;
    const earlier = library.works[workId];
    if (earlier) {
      // Wpis zaimportowany wcześniej (także gdy utwór został potem zmieniony lub wyrzucony).
      assign(earlier);
      plan.unchanged++;
      continue;
    }
    const revisionId = `r-${hash(workId, text)}`;
    plan.events.push({
      id: `j-${hash(workId, revisionId)}`,
      at: `${entry.date}T12:00:00.000Z`,
      device: DEVICE,
      type: "work.created",
      payload: {
        workId,
        revisionId,
        title: entry.title,
        shelf: options.shelf,
        date: entry.date,
        text,
        origin: "import",
        note: "Dziennik Apple",
        source: `Dziennik Apple: ${entry.file}`,
      },
    });
    plan.created++;
  }
  return plan;
}

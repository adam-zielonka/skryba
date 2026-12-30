/**
 * Biblioteka jako pliki i pliki jako teksty. Każdy tekst to plik Markdown z nagłówkiem (tytuł, zbiór,
 * data, etykiety…); ten sam zapis czyta potem `parseTextFile`. Bez zależności, więc działa
 * w przeglądarce, w wersji pokazowej i w skryptach serwera.
 */
import {
  type EntryTemplate,
  type JournalQuestion,
  type LimitUnit,
  MAX_QUESTIONS,
  MAX_QUESTION_TEXT,
  MAX_TAB_NAME,
  MAX_TEMPLATES,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_TEXT,
  type OutlineItem,
  type ShelfGoal,
  type ShelfKind,
  type ShelfTab,
  type WorkLimit,
  type WorkRole,
  type WorkStatus,
} from "./events.ts";
import type { CardKind, TimelineItem } from "./events.ts";
import { boundedAliases } from "./cards.ts";
import { SCENE_BREAK } from "./manuscript.ts";
import { BOOK_PAGES, BOOK_PAGE_LIMIT, type BookPages, bookPages } from "./pages.ts";
import { manuscript, outlineOf as bookOutline, resolveKind } from "./shelves.ts";
import { type Capture, entryOf, type Library, type Work } from "./state.ts";
import { tabLine, tabOfWork, tabsFrom } from "./tabs.ts";
import { chapterGoalError, excerpt, isBlankWork, isClockTime, isIsoDate, limitError, questionLine } from "./text.ts";
import { MAX_TIMELINE, cleanTimeline } from "./timeline.ts";

/** Nazwa pliku albo katalogu z tytułu: bez znaków, których nie przyjmie któryś z systemów plików. */
export function safeName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  return cleaned.slice(0, 120) || "Bez tytułu";
}

/**
 * Napis w nagłówku pliku: zapis JSON jest też poprawnym YAML-em i nie gubi cudzysłowów ani dwukropków.
 * Dwa znaki końca wiersza, których JSON nie cytuje (U+2028, U+2029), rozcięłyby nagłówek w pół wartości.
 */
const quoted = (value: string) => JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/**
 * Treść do pliku: bez pustych wierszy na początku i bez odstępów na końcu. Wcięcie pierwszego wiersza
 * zostaje, bo jest częścią tekstu autora.
 */
export const fileBody = (text: string): string => text.replace(/^(?:[ \t]*\n)+/, "").trimEnd();

/**
 * Tekst jako plik Markdown: nagłówek z tym, co biblioteka o nim wie, potem tytuł i treść. `tab` to nazwa zakładki
 * teczki, w której tekst stoi: leży przy zbiorze, nie przy tekście, więc podaje ją ten, kto ma bibliotekę
 * (`tabOfWork`). Plik niesie nazwę, nie identyfikator: tak czyta się w katalogu i tak wraca przy wgrywaniu.
 */
export function workFile(work: Work, tab?: string): string {
  const header = [
    "---",
    `id: ${quoted(work.id)}`,
    `title: ${quoted(work.title)}`,
    `shelf: ${quoted(work.shelf)}`,
    ...(tab ? [`tab: ${quoted(tab)}`] : []),
    ...(work.date ? [`date: ${work.date}`] : []),
    ...(work.time ? [`time: ${quoted(work.time)}`] : []),
    ...(work.place ? [`place: ${quoted(work.place)}`] : []),
    ...(work.tags.length > 0 ? [`tags: [${work.tags.map(quoted).join(", ")}]`] : []),
    ...(work.role ? [`role: ${quoted(work.role)}`] : []),
    ...(work.card ? [`card: ${quoted(work.card)}`] : []),
    ...(work.aliases?.length ? [`aliases: [${work.aliases.map(quoted).join(", ")}]`] : []),
    ...(work.status ? [`status: ${quoted(work.status)}`] : []),
    ...(work.synopsis ? [`synopsis: ${quoted(work.synopsis)}`] : []),
    // Liczba z jednostką, bez cudzysłowu: tak czyta się w pliku i tak wraca (`measureOf`).
    ...(work.goal ? [`goal: ${work.goal} words`] : []),
    ...(work.limit ? [`limit: ${work.limit.count} ${work.limit.unit}`] : []),
    `revisions: ${work.revisionCount}`,
    `created: ${work.createdAt}`,
    `updated: ${work.updatedAt}`,
    "---",
    "",
  ].join("\n");
  return `${header}${work.title ? `# ${work.title}\n\n` : ""}${fileBody(work.text)}\n`;
}

/** Zapisek jako plik: chwila złapania i — gdy kartka albo nagranie ją podały — data i godzina samego wpisu. */
function captureFile(capture: Capture): string {
  const hint = capture.suggestion;
  const when = hint && (hint.date || hint.time) ? hint : capture.recorded;
  const header = ["---", 'kind: "capture"', `captured: ${capture.at}`, ...(when?.date ? [`date: ${when.date}`] : []), ...(when?.time ? [`time: ${quoted(when.time)}`] : []), "---", ""].join("\n");
  return `${header}${fileBody(capture.text)}\n`;
}

export interface PortableFile {
  /** Ścieżka w archiwum, z ukośnikami. */
  path: string;
  content: string;
}

/**
 * Opis zbioru w spisie archiwum: to, czego nie da się odczytać z samych plików tekstów.
 * Strony dodatkowe książki (dedykacja, motto, posłowie, nota o autorze) jadą razem z nim.
 */
export interface PortableShelf extends BookPages {
  name: string;
  /** Katalog z tekstami tego zbioru. */
  folder: string;
  kind: ShelfKind;
  /** Ile tekstów zbioru jest w archiwum; zero to zbiór założony, w którym nic jeszcze nie powstało. */
  works?: number;
  description?: string;
  color?: string;
  author?: string;
  subtitle?: string;
  goal?: ShelfGoal;
  outline?: OutlineItem[];
  /** Oś czasu książki: rozdziały w kolejności, w jakiej się dzieją, z „kiedy” autora. */
  timeline?: TimelineItem[];
  /** Szablony wpisu dziennika: treść autora, której nie ma w żadnym pliku tekstu. */
  templates?: EntryTemplate[];
  /** Pytania dziennika: też treść autora spoza plików tekstów. */
  questions?: JournalQuestion[];
  /** Zakładki teczki, w kolejności autora; plik tekstu mówi, w której stoi, jej nazwą (`tab`). */
  tabs?: ShelfTab[];
}

/** Spis archiwum (`skryba.json`). */
export interface PortableManifest {
  format: 1;
  app: "Skryba";
  version?: string;
  exportedAt: string;
  shelves: PortableShelf[];
  works: number;
  captures: number;
}

export const MANIFEST_NAME = "skryba.json";
const NO_SHELF = "Bez zbioru";
const INBOX = "Zebrane";

/**
 * Cała biblioteka jako pliki: każdy tekst poza koszem w katalogu swojego zbioru, zapiski czekające
 * w Zebranych w osobnym katalogu i spis zbiorów. Historii wersji, zdjęć i nagrań tu nie ma: kopia
 * biblioteki na urządzeniu ich nie trzyma. Tekst założony pusty i nietknięty nie ma czego zapisać.
 */
export function libraryFiles(lib: Library, info: { exportedAt: string; version?: string }): { files: PortableFile[]; manifest: PortableManifest } {
  const taken = new Set<string>();
  const place = (folder: string, base: string): string => {
    let path = `${folder}/${base}.md`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}/${base} (${n}).md`;
    taken.add(path.toLowerCase());
    return path;
  };
  const files: PortableFile[] = [];
  const works = Object.values(lib.works)
    .filter((work) => !work.trashed && !isBlankWork(work))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const folders = new Map<string, string>();
  const byShelf = new Map<string, Work[]>();
  for (const work of works) {
    const folder = safeName(work.shelf || NO_SHELF);
    folders.set(work.shelf, folder);
    byShelf.set(work.shelf, [...(byShelf.get(work.shelf) ?? []), work]);
    files.push({ path: place(folder, safeName([work.date, work.title].filter(Boolean).join(" ") || work.id)), content: workFile(work, tabOfWork(lib, work)?.name) });
  }

  // Zapiski nie należą do żadnego zbioru; ich katalog nie może się zlać ze zbiorem o tej samej nazwie.
  const inbox = [...folders.values()].some((folder) => folder.toLowerCase() === INBOX.toLowerCase()) ? `${INBOX} (zapiski)` : INBOX;
  const captures = Object.values(lib.captures)
    .filter((capture) => capture.status !== "filed" && capture.status !== "discarded" && capture.text.trim())
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  for (const capture of captures) {
    files.push({ path: place(inbox, safeName(`${capture.at.slice(0, 10)} ${excerpt(capture.text, 48).replace(/…$/, "")}`)), content: captureFile(capture) });
  }

  const names = new Set([...Object.keys(lib.shelves), ...byShelf.keys()]);
  names.delete("");
  const shelves: PortableShelf[] = [...names]
    .sort((a, b) => a.localeCompare(b, "pl"))
    .map((name) => {
      const meta = entryOf(lib.shelves, name);
      const kind = resolveKind(meta, byShelf.get(name) ?? []);
      // Książka idzie do spisu w kolejności, którą autor widzi: zapisany konspekt nie zna rozdziałów
      // dodanych po ostatnim przestawianiu, a w aplikacji stoją one na końcu w kolejności powstania.
      const shown = kind === "book" ? manuscript(lib, name).items : null;
      const outline = shown ? bookOutline(shown, { items: shown, outline: meta?.outline ?? [] }) : (meta?.outline ?? []);
      return {
        name,
        folder: folders.get(name) ?? safeName(name),
        kind,
        works: byShelf.get(name)?.length ?? 0,
        ...(meta?.description ? { description: meta.description } : {}),
        ...(meta?.color ? { color: meta.color } : {}),
        ...(meta?.author ? { author: meta.author } : {}),
        ...(meta?.subtitle ? { subtitle: meta.subtitle } : {}),
        ...bookPages(meta),
        ...(meta?.goal ? { goal: meta.goal } : {}),
        ...(outline.length > 0 ? { outline } : {}),
        // Oś idzie taka, jaka leży przy zbiorze: razem z pozycjami, których autor akurat nie widzi.
        ...(meta?.timeline?.length ? { timeline: meta.timeline } : {}),
        ...(meta?.templates?.length ? { templates: meta.templates } : {}),
        ...(meta?.questions?.length ? { questions: meta.questions } : {}),
        ...(meta?.tabs?.length ? { tabs: meta.tabs } : {}),
      };
    });
  const manifest: PortableManifest = {
    format: 1,
    app: "Skryba",
    ...(info.version ? { version: info.version } : {}),
    exportedAt: info.exportedAt,
    shelves,
    works: works.length,
    captures: captures.length,
  };
  files.push({ path: MANIFEST_NAME, content: `${JSON.stringify(manifest, null, 2)}\n` });
  return { files, manifest };
}

const SHELF_KINDS: readonly ShelfKind[] = ["book", "journal", "collection"];
const MAX_NAME = 300;
const MAX_DETAIL = 4000;
const MAX_OUTLINE = 5000;
/** Najdłuższy identyfikator, jaki przyjmuje biblioteka (`validate`). */
const MAX_ID = 200;

const filled = (value: unknown, max: number): string | undefined => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

function outlineOf(value: unknown): OutlineItem[] {
  if (!Array.isArray(value)) return [];
  const items: OutlineItem[] = [];
  for (const entry of value.slice(0, MAX_OUTLINE)) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { work?: unknown; part?: unknown; id?: unknown };
    // Identyfikator dłuższy, niż przyjmuje biblioteka, nie jest ucinany: ucięty mógłby wskazać co innego.
    if (typeof item.work === "string" && item.work && item.work.length <= MAX_ID) items.push({ work: item.work });
    else if (typeof item.part === "string" && typeof item.id === "string" && item.id && item.id.length <= MAX_ID) items.push({ part: item.part.slice(0, MAX_NAME), id: item.id });
  }
  return items;
}

function timelineFrom(value: unknown): TimelineItem[] {
  if (!Array.isArray(value)) return [];
  const items: TimelineItem[] = [];
  for (const entry of value.slice(0, MAX_TIMELINE)) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { work?: unknown; when?: unknown };
    if (typeof item.work !== "string" || !item.work || item.work.length > MAX_ID) continue;
    items.push(typeof item.when === "string" ? { work: item.work, when: item.when } : { work: item.work });
  }
  // Powtórzony rozdział liczy się raz, a „kiedy” wraca w jednym wierszu, przycięte do granicy dziennika.
  return cleanTimeline(items);
}

/**
 * Szablony wpisu ze spisu. Szablon bez nazwy, bez treści albo dłuższy, niż przyjmuje biblioteka, jest pomijany:
 * ucięta treść byłaby innym szablonem pod tą samą nazwą.
 */
function templatesOf(value: unknown): EntryTemplate[] {
  if (!Array.isArray(value)) return [];
  const items: EntryTemplate[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (items.length >= MAX_TEMPLATES) break;
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { id?: unknown; name?: unknown; text?: unknown };
    const name = filled(item.name, MAX_TEMPLATE_NAME);
    // Identyfikator, którego biblioteka nie przyjmie (także nazwa dziedziczona po Object), odrzuciłby cały zbiór.
    if (typeof item.id !== "string" || !item.id || item.id.length > MAX_ID || item.id in Object.prototype || ids.has(item.id) || !name) continue;
    if (typeof item.text !== "string" || !item.text.trim() || item.text.length > MAX_TEMPLATE_TEXT) continue;
    ids.add(item.id);
    items.push({ id: item.id, name, text: item.text });
  }
  return items;
}

/** Pytania dziennika ze spisu, każde jednym wierszem. Puste i dłuższe, niż przyjmuje biblioteka, są pomijane. */
function questionsOf(value: unknown): JournalQuestion[] {
  if (!Array.isArray(value)) return [];
  const items: JournalQuestion[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (items.length >= MAX_QUESTIONS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as { id?: unknown; text?: unknown };
    if (typeof item.id !== "string" || !item.id || item.id.length > MAX_ID || item.id in Object.prototype || ids.has(item.id)) continue;
    // Długość liczy się przed złożeniem w jeden wiersz: tak samo, jak policzy ją biblioteka.
    if (typeof item.text !== "string" || item.text.length > MAX_QUESTION_TEXT) continue;
    const text = questionLine(item.text);
    if (!text) continue;
    ids.add(item.id);
    items.push({ id: item.id, text });
  }
  return items;
}

function goalOf(value: unknown): ShelfGoal | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const goal = value as { words?: unknown; deadline?: unknown };
  if (typeof goal.words !== "number" || !Number.isFinite(goal.words) || goal.words <= 0) return undefined;
  return { words: goal.words, deadline: isIsoDate(goal.deadline) ? goal.deadline : null };
}

/**
 * Czyta spis archiwum. Plik mógł poprawić człowiek albo inny program, więc każde pole jest sprawdzane
 * osobno: zbiór bez nazwy jest pomijany, nieznany rodzaj staje się teczką, a spis, którego nie da się
 * zrozumieć, jest po prostu brakiem spisu — teksty wchodzą wtedy bez ustawień zbiorów.
 */
export function parseManifest(content: string): PortableManifest | null {
  let data: unknown;
  try {
    data = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const raw = data as Record<string, unknown>;
  if (raw.format !== 1 || !Array.isArray(raw.shelves)) return null;
  const shelves: PortableShelf[] = [];
  const names = new Set<string>();
  for (const entry of raw.shelves.slice(0, MAX_OUTLINE)) {
    if (typeof entry !== "object" || entry === null) continue;
    const shelf = entry as Record<string, unknown>;
    const name = filled(shelf.name, MAX_NAME);
    if (!name || names.has(name)) continue;
    names.add(name);
    const description = filled(shelf.description, MAX_DETAIL);
    const color = filled(shelf.color, MAX_NAME);
    const author = filled(shelf.author, MAX_DETAIL);
    const subtitle = filled(shelf.subtitle, MAX_DETAIL);
    const goal = goalOf(shelf.goal);
    const outline = outlineOf(shelf.outline);
    // Strona dłuższa niż przyjmuje serwer wchodzi przycięta do granicy: inaczej odmowa zabrałaby całe ustawienia zbioru.
    const pages: BookPages = {};
    for (const page of BOOK_PAGES) {
      const text = shelf[page];
      if (typeof text === "string" && text.trim()) pages[page] = text.slice(0, BOOK_PAGE_LIMIT[page]);
    }
    const timeline = timelineFrom(shelf.timeline);
    const templates = templatesOf(shelf.templates);
    const questions = questionsOf(shelf.questions);
    const tabs = tabsFrom(shelf.tabs);
    shelves.push({
      name,
      folder: filled(shelf.folder, MAX_NAME) ?? safeName(name),
      kind: SHELF_KINDS.includes(shelf.kind as ShelfKind) ? (shelf.kind as ShelfKind) : "collection",
      ...(typeof shelf.works === "number" && Number.isFinite(shelf.works) && shelf.works >= 0 ? { works: Math.floor(shelf.works) } : {}),
      ...(description ? { description } : {}),
      ...(color ? { color } : {}),
      ...(author ? { author } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...pages,
      ...(goal ? { goal } : {}),
      ...(outline.length > 0 ? { outline } : {}),
      ...(timeline.length > 0 ? { timeline } : {}),
      ...(templates.length > 0 ? { templates } : {}),
      ...(questions.length > 0 ? { questions } : {}),
      ...(tabs.length > 0 ? { tabs } : {}),
    });
  }
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
  const version = filled(raw.version, MAX_NAME);
  return {
    format: 1,
    app: "Skryba",
    ...(version ? { version } : {}),
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt.slice(0, MAX_NAME) : "",
    shelves,
    works: count(raw.works),
    captures: count(raw.captures),
  };
}

/** To, co plik mówi o tekście. Pola, których w pliku nie ma, zostają puste. */
export interface ImportedText {
  title: string;
  text: string;
  date: string | null;
  time?: string;
  place?: string;
  tags: string[];
  status?: WorkStatus;
  role?: WorkRole;
  /** Karta postaci albo miejsca i inne nazwy z tej karty. */
  card?: CardKind;
  aliases?: string[];
  synopsis?: string;
  /** Cel rozdziału w słowach. Plik niesie go także dla tekstu, który rozdziałem akurat nie jest. */
  goal?: number;
  /** Limit długości tekstu. */
  limit?: WorkLimit;
  /** Zbiór zapisany w nagłówku pliku (np. w archiwum ze Skryby); pusty napis to tekst bez zbioru. */
  shelf?: string;
  /** Nazwa zakładki teczki, w której tekst stał. Liczy się, gdy zbiór, do którego plik wchodzi, ma zakładkę o tej nazwie. */
  tab?: string;
  /** Identyfikator, pod którym tekst był znany w bibliotece, z której pochodzi plik. */
  id?: string;
  /** Plik jest zapiskiem z Zebranych, nie tekstem. */
  capture?: boolean;
  /** Chwila, w której tekst powstał w bibliotece, z której pochodzi plik: po niej wraca kolejność powstania. */
  created?: string;
  /** Chwila, w której autor złapał zapisek. */
  captured?: string;
}

type Meta = Record<string, string | string[]>;

function unquote(value: string): string {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "string") return parsed;
    } catch {
      /* cudzysłów bez poprawnych sekwencji ucieczki: bierzemy to, co między nimi */
    }
    return text.slice(1, -1);
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  return text;
}

/** Elementy listy zapisanej w jednym wierszu; przecinek w cudzysłowie nie rozdziela. */
function splitList(inner: string): string[] {
  const items: string[] = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i] as string;
    if (quote) {
      current += char;
      if (char === "\\" && quote === '"' && i + 1 < inner.length) current += inner[++i];
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ",") {
      items.push(current);
      current = "";
    } else current += char;
  }
  items.push(current);
  return items.map(unquote).filter((item) => item !== "");
}

/**
 * Klucze, po których poznajemy nagłówek pliku: te, które zapisuje Skryba, i te, które zwykle stawiają
 * edytory Markdownu. Bez żadnego z nich początek pliku między dwiema liniami `---` jest treścią.
 */
const KNOWN_KEYS = new Set([
  "id", "title", "shelf", "date", "time", "place", "tags", "role", "status", "synopsis", "revisions", "updated", "kind", "captured",
  "summary", "author", "created", "modified", "description", "draft", "categories", "aliases", "layout", "slug", "lang", "language",
  "permalink", "published", "type", "subtitle", "excerpt", "url", "source",
]);

interface BlockScalar {
  key: string;
  fold: boolean;
  lines: string[];
}

const blockText = (block: BlockScalar) => block.lines.join(block.fold ? " " : "\n").replace(/[ \t]+/g, " ").trim();

/**
 * Nagłówek pliku: wiersze `klucz: wartość` między dwiema liniami `---`. Rozumiany jest zakres, który
 * zapisuje Skryba i popularne edytory Markdownu: napisy (także w cudzysłowie), listy w nawiasach
 * kwadratowych, listy w kolejnych wierszach z myślnikiem i tekst w wierszach z wcięciem (`>`, `|`).
 *
 * Tekst może zaczynać się od `---` jako przerwy między scenami. Nagłówkiem jest więc tylko taki
 * początek, w którym każdy wiersz ma postać nagłówka i pada choć jeden znany klucz; w razie
 * wątpliwości wszystko zostaje treścią, bo treści nie wolno zgubić, a nagłówek da się skasować.
 */
function frontMatter(raw: string): { meta: Meta | null; body: string } {
  const none = { meta: null, body: raw };
  if (!raw.startsWith("---\n")) return none;
  const close = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(raw.slice(3));
  if (!close) return none;
  const meta: Meta = {};
  let known = false;
  let seenKey = false;
  let list: string[] | null = null;
  let block: BlockScalar | null = null;
  for (const line of raw.slice(4, 3 + close.index).split("\n")) {
    if (!line.trim()) {
      block?.lines.push("");
      continue;
    }
    const indented = /^[ \t]/.test(line);
    if (block && indented) {
      block.lines.push(line.trim());
      continue;
    }
    if (block) meta[block.key] = blockText(block);
    block = null;
    if (/^\s*#/.test(line)) continue;
    const item = /^\s*-(?:\s+([^\n]*))?$/.exec(line);
    if (item && list) {
      list.push(unquote(item[1] ?? ""));
      continue;
    }
    // Wartość zagnieżdżona pod kluczem (np. `image:` i wcięte `src:`): poprawny nagłówek, ale nie nasz.
    if (indented && seenKey) continue;
    // Wartość to wszystko do końca wiersza; kropka pominęłaby znaki U+2028 i U+2029, a z nimi cały nagłówek.
    const pair = /^([A-Za-z_][\w-]*):(?:[ \t]+([^\n]*))?$/.exec(line);
    if (!pair) return none;
    seenKey = true;
    list = null;
    const key = (pair[1] as string).toLowerCase();
    const value = (pair[2] ?? "").trim();
    known ||= KNOWN_KEYS.has(key);
    if (value === "") {
      list = [];
      meta[key] = list;
    } else if (/^[>|][+-]?$/.test(value)) block = { key, fold: value.startsWith(">"), lines: [] };
    else if (value.startsWith("[") && value.endsWith("]")) meta[key] = splitList(value.slice(1, -1));
    else meta[key] = unquote(value);
  }
  if (block) meta[block.key] = blockText(block);
  if (!known) return none;
  return { meta, body: raw.slice(3 + close.index + close[0].length) };
}

const one = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

const STATUS_NAMES: Record<string, WorkStatus> = { idea: "idea", pomysł: "idea", pomysl: "idea", draft: "draft", szkic: "draft", revision: "revision", redakcja: "revision", done: "done", gotowe: "done" };
const ROLE_NAMES: Record<string, WorkRole> = { manuscript: "manuscript", rękopis: "manuscript", rekopis: "manuscript", note: "note", notatka: "note", notatki: "note", cut: "cut", odłożone: "cut", odlozone: "cut" };
/**
 * Rodzaj karty (`card`). Tego klucza, tak jak zakładki teczki (`tab`), nie ma wśród `KNOWN_KEYS`: plik ze Skryby i tak poznajemy po innych,
 * a sam wiersz „card: …” na początku cudzego tekstu nie robi z niego nagłówka.
 */
const CARD_NAMES: Record<string, CardKind> = { character: "character", postać: "character", postac: "character", place: "place", miejsce: "place" };

const MAX_TITLE = 300;
const MAX_SYNOPSIS = 4000;
const MAX_TAGS = 100;

/**
 * Pierwszy wiersz treści jako nagłówek pierwszego stopnia: jego tekst i długość wiersza razem z końcem.
 * Krzyżyki na końcu zamykają nagłówek tylko wtedy, gdy stoi przed nimi odstęp („# Tytuł #”); w tytule
 * „Sonata F#” należą do niego. `whole` to tekst nagłówka bez tej poprawki, tak jak zapisała go Skryba.
 */
function firstHeading(text: string): { own: string; whole: string; length: number } | null {
  if (text[0] !== "#" || (text[1] !== " " && text[1] !== "\t")) return null;
  const end = text.indexOf("\n");
  const whole = (end === -1 ? text : text.slice(0, end)).slice(1).trim();
  if (!whole) return null;
  let cut = whole.length;
  while (cut > 0 && whole[cut - 1] === "#") cut--;
  const closed = cut > 0 && cut < whole.length && (whole[cut - 1] === " " || whole[cut - 1] === "\t");
  return { own: closed ? whole.slice(0, cut).trimEnd() : whole, whole, length: end === -1 ? text.length : end + 1 };
}

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const YEAR_FIRST = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/;
const DAY_FIRST = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})(?!\d)/;
const DAY_NAMED = /^(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})(?!\d)/i;

/**
 * Data na początku napisu: od roku (2024-05-12) albo po polsku, od dnia (12.05.2024, 12 maja 2024).
 * Zwraca ją w zapisie biblioteki razem z liczbą znaków, które zajęła.
 */
function leadingDate(value: string): { date: string; length: number } | null {
  const year = YEAR_FIRST.exec(value);
  const day = year ? null : DAY_FIRST.exec(value);
  const named = year || day ? null : DAY_NAMED.exec(value);
  const month = named ? MONTHS.indexOf((named[2] ?? "").toLowerCase()) + 1 : 0;
  const parts = year ? [year[1], year[2], year[3]] : day ? [day[3], day[2], day[1]] : named && month > 0 ? [named[3], String(month), named[1]] : null;
  const found = year ?? day ?? named;
  if (!parts || !found) return null;
  const date = `${parts[0]}-${(parts[1] ?? "").padStart(2, "0")}-${(parts[2] ?? "").padStart(2, "0")}`;
  return isIsoDate(date) ? { date, length: found[0].length } : null;
}

/** Godzina z zegara: „7:30”, „07:30”, „7.30”, także z sekundami; w zapisie biblioteki zawsze GG:MM. */
function clockOf(value: string | undefined): string | undefined {
  const found = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?$/.exec((value ?? "").trim());
  if (!found) return undefined;
  const time = `${(found[1] ?? "").padStart(2, "0")}:${found[2]}`;
  return isClockTime(time) ? time : undefined;
}

const UNIT_NAMES = new Map<string, LimitUnit>([
  ...["words", "word", "słowa", "słów", "słowo", "slowa", "slow", "slowo"].map((name) => [name, "words"] as const),
  ...["chars", "char", "characters", "znaki", "znaków", "znak", "znakow"].map((name) => [name, "chars"] as const),
  ...["pages", "page", "strony", "stron", "strona"].map((name) => [name, "pages"] as const),
]);

/**
 * Liczba z jednostką zapisana w nagłówku: „3000 words”, „2.5 pages”, po polsku „2,5 strony” albo „18 000 znaków”.
 * Sama liczba nie mówi, w czym jest liczona, więc wraca bez jednostki. Strony bywają ułamkiem; słowa i znaki są
 * całe, więc kropka albo przecinek przed trzema cyframi dzieli w nich tysiące („3.000”, „3,000”).
 */
function measureOf(value: string | undefined): { count: number; unit?: LimitUnit } | null {
  const text = (value ?? "").trim();
  if (text.length === 0 || text.length > 60) return null;
  let end = 0;
  while (end < text.length && /[\d.,\s]/.test(text[end] as string)) end++;
  const number = text.slice(0, end).replace(/\s/g, "");
  const name = text.slice(end).trim().toLowerCase();
  const unit = UNIT_NAMES.get(name);
  if (name !== "" && unit === undefined) return null;
  const digits = unit === "pages" ? number.replace(",", ".") : /^\d{1,3}(?:[.,]\d{3})+$/.test(number) ? number.replace(/[.,]/g, "") : number;
  if (!/^\d+(?:\.\d+)?$/.test(digits)) return null;
  return { count: Number(digits), ...(unit ? { unit } : {}) };
}

/** Chwila zapisana w nagłówku, o ile da się ją odczytać. */
const instantOf = (value: string | undefined): string | undefined => (value && !Number.isNaN(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : undefined);

/**
 * Czyta plik tekstowy (Markdown albo zwykły tekst) jako tekst do biblioteki. Tytuł bierze z nagłówka
 * pliku, z pierwszego nagłówka treści albo z nazwy pliku — w tej kolejności; nazwa zaczynająca się
 * od daty (`2024-05-12 Wieczór.md`, `12.05.2024 Wieczór.md`) daje też datę wpisu, o ile plik sam jej
 * nie podaje. Plik zapisany przez Skrybę mówi o sobie wszystko w nagłówku, więc jego nazwa niczego nie dodaje.
 */
export function parseTextFile(name: string, content: string): ImportedText {
  const raw = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const { meta, body } = frontMatter(raw);
  let text = body.replace(/^\n+/, "").trimEnd();
  const capture = one(meta?.kind) === "capture";
  const ours = meta !== null && meta.id !== undefined && meta.revisions !== undefined && meta.updated !== undefined;

  const base = (name.split(/[\\/]/).pop() ?? name).replace(/\.[A-Za-z0-9]{1,8}$/, "").trim();
  const named = ours ? null : leadingDate(base);
  const afterDate = named ? /^(?:[ _.,\-–—]+([^\n]*))?$/.exec(base.slice(named.length)) : null;
  // Data w nazwie liczy się tylko wtedy, gdy po niej stoi odstęp albo nic: „1984.md” i „2024-05-12a” to tytuły.
  const nameDate = named && afterDate ? named.date : null;

  let title = one(meta?.title);
  // Zapisek nie ma tytułu: wiersz zaczynający się od „# ” jest jego treścią.
  const heading = capture ? null : firstHeading(text);
  if (heading) {
    const rest = text.slice(heading.length);
    const mine = title?.trim() ?? "";
    // Nagłówek powtarzający tytuł z nagłówka pliku dopisała Skryba przy zapisie. Bez tytułu w pliku
    // tytułem jest jedyny nagłówek pierwszego stopnia; gdy jest ich więcej, to rozdziały i zostają w treści.
    // Nagłówek dłuższy niż tytuł w bibliotece zostaje w treści w całości, zamiast stracić koniec.
    const repeated = mine !== "" && mine.length <= MAX_TITLE && (mine === heading.own || mine === heading.whole);
    const only = title === undefined && heading.own.length <= MAX_TITLE && !/^#[ \t]+\S/m.test(rest);
    if (repeated || only) {
      title ??= heading.own;
      text = rest.replace(/^\n+/, "");
    }
  }
  title ??= nameDate ? (afterDate?.[1] ?? "").trim() : base;

  const stamp = (one(meta?.date) ?? "").trim();
  const dated = leadingDate(stamp);
  // „2024-05-12 21:30” bez strefy to godzina z zegara autora; ze strefą nie wiadomo, czyjego zegara.
  const stampTime = dated ? clockOf(/^[ T]+(\d{1,2}:\d{2}(?::\d{2})?)$/.exec(stamp.slice(dated.length))?.[1]) : undefined;
  const time = clockOf(one(meta?.time)) ?? stampTime;
  const place = one(meta?.place)?.trim().slice(0, MAX_TITLE);
  const tagSource = meta?.tags;
  const tags = [...new Set((Array.isArray(tagSource) ? tagSource : (tagSource ?? "").split(",")).map((tag) => tag.trim().replace(/^#/, "").slice(0, MAX_TITLE)).filter(Boolean))].slice(0, MAX_TAGS);
  const status = STATUS_NAMES[(one(meta?.status) ?? "").trim().toLowerCase()];
  const role = ROLE_NAMES[(one(meta?.role) ?? "").trim().toLowerCase()];
  const cardName = (one(meta?.card) ?? "").trim().toLowerCase();
  const card = Object.hasOwn(CARD_NAMES, cardName) ? CARD_NAMES[cardName] : undefined;
  const aliasSource = meta?.aliases;
  const aliases = boundedAliases(Array.isArray(aliasSource) ? aliasSource : (aliasSource ?? "").split(","));
  const synopsis = (one(meta?.synopsis) ?? one(meta?.summary))?.trim().slice(0, MAX_SYNOPSIS);
  const shelf = one(meta?.shelf)?.trim().slice(0, MAX_TITLE);
  // Nazwa dłuższa, niż mieści zakładka, nie jest ucinana: ucięta wskazałaby inną zakładkę albo żadną.
  const tabName = tabLine(one(meta?.tab) ?? "");
  const tab = tabName && tabName.length <= MAX_TAB_NAME ? tabName : undefined;
  // Cel liczy się w słowach, więc sama liczba wystarcza; limit bez jednostki nie mówi, czego jest limitem.
  // Wartość, której biblioteka by nie przyjęła, jest pomijana: odmowa zabrałaby razem z nią etykiety i streszczenie.
  const aim = measureOf(one(meta?.goal));
  const goal = aim && (aim.unit ?? "words") === "words" && chapterGoalError(aim.count) === null ? aim.count : undefined;
  const cap = measureOf(one(meta?.limit));
  const limit = cap?.unit && limitError({ count: cap.count, unit: cap.unit }) === null ? { count: cap.count, unit: cap.unit } : undefined;
  const id = one(meta?.id)?.trim();
  const created = ours ? instantOf(one(meta?.created)) : undefined;
  const captured = capture ? instantOf(one(meta?.captured)) : undefined;

  return {
    title: title.trim().replace(/\s+/g, " ").slice(0, MAX_TITLE),
    text,
    // Zapisek niesie własną chwilę złapania (`captured`); data w nazwie jego pliku jest tylko jej skrótem.
    date: dated?.date ?? (capture ? null : nameDate),
    ...(time ? { time } : {}),
    ...(place ? { place } : {}),
    tags,
    ...(status ? { status } : {}),
    ...(role ? { role } : {}),
    ...(card ? { card } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(synopsis ? { synopsis } : {}),
    ...(goal ? { goal } : {}),
    ...(limit ? { limit } : {}),
    ...(shelf !== undefined ? { shelf } : {}),
    ...(tab ? { tab } : {}),
    ...(id ? { id } : {}),
    ...(capture ? { capture: true } : {}),
    ...(created ? { created } : {}),
    ...(captured ? { captured } : {}),
  };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, name: string) => {
    if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name] ?? whole;
  });
}

/** Właściwość kroju (`<w:b/>`, `<w:i/>`) jest włączona, chyba że sama mówi inaczej. */
function switchedOn(props: string, tag: string): boolean {
  const found = new RegExp(`<w:${tag}(?:\\s[^>]*)?/>`).exec(props);
  return found !== null && !/w:val="(?:0|false|off|none)"/.test(found[0]);
}

interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
}

/**
 * Przypisy dokumentu Worda w trakcie czytania: treść każdego (z `word/footnotes.xml` i `word/endnotes.xml`)
 * i numery w kolejności, w jakiej padają odsyłacze. Przypis dolny i końcowy stają się tym samym: `[^n]`.
 */
interface DocxNotes {
  /** Treść według rodzaju i identyfikatora („footnote:2”). */
  content: Map<string, string>;
  numbers: Map<string, number>;
  /** Ile odsyłaczy wskazywało przypis, którego treści w pliku nie ma. */
  missed: number;
}

/** Znacznik w miejscu odsyłacza; pusty, gdy treści przypisu w pliku nie ma. */
function noteMark(notes: DocxNotes | null, kind: string, id: string): string {
  if (!notes) return "";
  const key = `${kind}:${id}`;
  if (!notes.content.has(key)) {
    notes.missed++;
    return "";
  }
  let number = notes.numbers.get(key);
  if (number === undefined) {
    number = notes.numbers.size + 1;
    notes.numbers.set(key, number);
  }
  return `[^${number}]`;
}

/**
 * Akapit bez tego, co śledzenie zmian oznaczyło jako usunięte. Sam tekst usunięty nie wymaga tego kroku
 * (ma własny znacznik, którego nikt nie czyta), ale odsyłacz do przypisu w usuniętym zdaniu wyglądałby
 * jak każdy inny. Czytane ręcznie, od lewej do prawej: wzorzec szukający zamknięcia cofałby się
 * po pliku z samymi otwarciami.
 */
function withoutDeleted(paragraph: string): string {
  const kept: string[] = [];
  let done = 0;
  for (let open = paragraph.indexOf("<w:del"); open >= 0; open = paragraph.indexOf("<w:del", done)) {
    const next = paragraph[open + 6];
    const end = paragraph.indexOf(">", open);
    if (end < 0) break;
    if ((next !== " " && next !== ">") || paragraph[end - 1] === "/") {
      kept.push(paragraph.slice(done, end + 1));
      done = end + 1;
      continue;
    }
    const close = paragraph.indexOf("</w:del>", end);
    if (close < 0) break;
    kept.push(paragraph.slice(done, open));
    done = close + 8;
  }
  return done === 0 ? paragraph : kept.join("") + paragraph.slice(done);
}

function runsOf(given: string, notes: DocxNotes | null = null): Run[] {
  const runs: Run[] = [];
  const paragraph = notes && given.includes("noteReference") ? withoutDeleted(given) : given;
  for (const match of paragraph.matchAll(/<w:r(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/w:r>/g)) {
    const inner = match[1] ?? "";
    const props = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(inner)?.[1] ?? "";
    let text = "";
    // Pusty `<w:t/>` nie ma zamknięcia: bez tego zastrzeżenia zabrałby znaczniki aż do następnego `</w:t>`.
    for (const piece of inner.matchAll(/<w:t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/w:t>|<w:(tab|br|cr|noBreakHyphen)(?:\s[^>]*)?\/>|<w:(footnote|endnote)Reference\s[^>]*?w:id="(-?\d+)"[^>]*>/g)) {
      if (piece[1] !== undefined) text += unescapeXml(piece[1]);
      else if (piece[3] !== undefined) text += noteMark(notes, piece[3], piece[4] as string);
      else if (piece[2] === "tab") text += " ";
      else if (piece[2] === "noBreakHyphen") text += "-";
      // Koniec strony nie jest częścią treści; zwykły koniec wiersza zostaje.
      else if (!/w:type="(?:page|column)"/.test(piece[0])) text += "\n";
    }
    if (!text) continue;
    // Style znakowe „Pogrubienie” i „Uwydatnienie” robią to samo co przyciski B oraz I.
    const style = /<w:rStyle\s+w:val="([^"]*)"/.exec(props)?.[1] ?? "";
    const run = { text, bold: switchedOn(props, "b") || /^(?:strong|pogrubienie)$/i.test(style), italic: switchedOn(props, "i") || /^(?:emphasis|uwydatnienie)$/i.test(style) };
    const last = runs[runs.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic) last.text += run.text;
    else runs.push(run);
  }
  return runs;
}

function markdownOf(runs: Run[], plain: boolean): string {
  return runs
    .map((run) => {
      const escaped = run.text.replace(/([*\\])/g, "\\$1");
      const mark = plain ? "" : run.bold && run.italic ? "***" : run.bold ? "**" : run.italic ? "*" : "";
      if (!mark || !escaped.trim()) return escaped;
      // Wyróżnienie nie może zaczynać się ani kończyć odstępem, a każdy wiersz dostaje własne znaczniki.
      return escaped
        .split("\n")
        .map((line) => {
          const lead = /^\s*/.exec(line)?.[0] ?? "";
          const trail = /\s*$/.exec(line)?.[0] ?? "";
          return line.trim() ? `${lead}${mark}${line.trim()}${mark}${trail}` : line;
        })
        .join("\n");
    })
    .join("");
}

/** Styl tytułu całego dokumentu (w polskim Wordzie zapisany bez „ł”). */
const TITLE_STYLE = /^(?:title|tytu[lł]?)$/i;

/** Poziom nagłówka ze stylu akapitu: wbudowane style Worda w kilku językach; zero, gdy to nie nagłówek. */
function headingLevel(props: string): number {
  const style = /<w:pStyle\s+w:val="([^"]*)"/.exec(props)?.[1] ?? "";
  const numbered = /^(?:heading|nag[lł]?[oó]?wek|berschrift|überschrift|titre|rubrik|ttulo|título)\s*([1-6])$/i.exec(style);
  if (numbered) return Number(numbered[1]);
  const outline = /<w:outlineLvl\s+w:val="(\d)"/.exec(props)?.[1];
  return outline !== undefined && Number(outline) < 6 ? Number(outline) + 1 : 0;
}

/**
 * Treść dokumentu bez tego, co jest w nim drugi raz albo czego autor już nie widzi: zapisu zastępczego
 * pól tekstowych i obrazów (stary format obok nowego), a ze śledzenia zmian — dawnego kroju i układu
 * akapitu oraz tekstu, który został przeniesiony w inne miejsce.
 */
function docxBody(documentXml: string): string {
  let body = /<w:body>([\s\S]*)<\/w:body>/.exec(documentXml)?.[1] ?? documentXml;
  // Zapis zastępczy bywa zagnieżdżony (pole tekstowe w polu tekstowym), więc znika od najgłębszego.
  for (let round = 0; round < 8 && body.includes("<mc:Fallback"); round++) {
    const next = body.replace(/<mc:Fallback(?:\s[^>]*)?>(?:(?!<mc:Fallback[\s>])[\s\S])*?<\/mc:Fallback>/g, "");
    if (next === body) break;
    body = next;
  }
  return body.replace(/<w:(rPrChange|pPrChange)(?:\s[^>]*)?(?<!\/)>[\s\S]*?<\/w:\1>/g, "").replace(/<w:moveFrom(?:\s[^>]*)?(?<!\/)>[\s\S]*?<\/w:moveFrom>/g, "");
}

/**
 * Czy lista z przycisku jest numerowana, mówi osobny plik dokumentu (`word/numbering.xml`): numer listy
 * i poziom wskazują w nim zapis liczb. Bez tego pliku albo bez wpisu odpowiedź brzmi „nie wiadomo”.
 */
function numberedLists(numberingXml: string | undefined): (list: string, level: string) => boolean | undefined {
  if (!numberingXml) return () => undefined;
  const formats = new Map<string, Map<string, string>>();
  for (const found of numberingXml.matchAll(/<w:abstractNum\s[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const levels = new Map<string, string>();
    for (const level of (found[2] ?? "").matchAll(/<w:lvl\s[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      const format = /<w:numFmt\s[^>]*w:val="([^"]*)"/.exec(level[2] ?? "")?.[1];
      if (format) levels.set(level[1] as string, format);
    }
    formats.set(found[1] as string, levels);
  }
  const lists = new Map<string, string>();
  for (const found of numberingXml.matchAll(/<w:num\s[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const base = /<w:abstractNumId\s[^>]*w:val="(\d+)"/.exec(found[2] ?? "")?.[1];
    if (base !== undefined) lists.set(found[1] as string, base);
  }
  return (list, level) => {
    const format = formats.get(lists.get(list) ?? "")?.get(level);
    return format === undefined ? undefined : format !== "bullet" && format !== "none";
  };
}

type DocxBlock = { text: string; list?: "bullet" | "ordered" } | { gap: true };

/** Inne części pliku .docx, z których korzysta czytanie dokumentu. */
export interface DocxParts {
  /** `word/numbering.xml`: mówi, czy lista z przycisku jest numerowana. */
  numbering?: string;
  /** `word/footnotes.xml` i `word/endnotes.xml`: treść przypisów. */
  footnotes?: string;
  endnotes?: string;
}

/**
 * Treść przypisów z części pliku: akapity przypisu to kolejne wiersze jego treści. Części czyta się
 * ręcznie, od otwarcia do zamknięcia, żeby plik z samymi otwarciami nie kazał wracać po każdym z nich.
 */
function noteContents(xml: string | undefined, kind: "footnote" | "endnote", into: Map<string, string>): void {
  if (!xml) return;
  const open = `<w:${kind} `;
  const close = `</w:${kind}>`;
  for (let at = xml.indexOf(open); at >= 0; ) {
    const head = xml.indexOf(">", at);
    const end = head < 0 ? -1 : xml.indexOf(close, head);
    if (end < 0) break;
    const attrs = xml.slice(at, head);
    const id = /w:id="(-?\d+)"/.exec(attrs)?.[1];
    // Kreska nad przypisami też jest w tym pliku „przypisem”, tyle że szczególnego rodzaju.
    if (id !== undefined && !/w:type="(?:separator|continuationSeparator|continuationNotice)"/.test(attrs)) {
      const lines: string[] = [];
      for (const paragraph of xml.slice(head + 1, end).split("</w:p>")) {
        for (const line of markdownOf(runsOf(paragraph), false).split("\n")) if (line.trim()) lines.push(line.trim());
      }
      into.set(`${kind}:${id}`, lines.join("\n"));
    }
    at = xml.indexOf(open, end + close.length);
  }
}

function convertDocx(documentXml: string, parts: DocxParts): { text: string; gaps: number; missed: number | null } {
  const body = docxBody(documentXml);
  const numberingXml = parts.numbering;
  const notes: DocxNotes | null = parts.footnotes || parts.endnotes ? { content: new Map(), numbers: new Map(), missed: 0 } : null;
  if (notes) {
    noteContents(parts.footnotes, "footnote", notes.content);
    noteContents(parts.endnotes, "endnote", notes.content);
  }
  const numbered = numberedLists(numberingXml);
  // Dokument z własnym tytułem ma rozdziały o stopień niżej: inaczej tytuł byłby jednym z wielu
  // nagłówków pierwszego stopnia i nie dałoby się go odróżnić od rozdziału.
  const titled = [...body.matchAll(/<w:pStyle\s+w:val="([^"]*)"/g)].some((match) => TITLE_STYLE.test(match[1] ?? ""));
  const out: DocxBlock[] = [];
  /** Inicjał: Word trzyma pierwszą literę akapitu w osobnym akapicie; tu wraca na początek następnego. */
  let cap = "";
  const block = (paragraph: string, inTable: boolean) => {
    const props = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(paragraph)?.[1] ?? "";
    const runs = runsOf(paragraph, notes);
    // Gwiazdki między scenami są w Wordzie zwykłym akapitem; tu mają zostać przerwą, nie tekstem z gwiazdek.
    if (SCENE_BREAK.test(runs.map((run) => run.text).join(""))) {
      out.push({ text: "***" });
      return;
    }
    const style = /<w:pStyle\s+w:val="([^"]*)"/.exec(props)?.[1] ?? "";
    const heading = headingLevel(props);
    const level = TITLE_STYLE.test(style) ? 1 : heading > 0 ? Math.min(6, heading + (titled ? 1 : 0)) : 0;
    const own = markdownOf(runs, level > 0)
      .split("\n")
      .map((line) => line.trim())
      .filter((line, index, lines) => line !== "" || (index > 0 && index < lines.length - 1))
      .join("\n");
    if (!own.trim()) {
      // Pusty akapit między akapitami to odstęp, którym autor coś rozdzielił. Nie jest nim pusta komórka
      // tabeli, akapit z samym obrazem albo końcem strony ani taki, z którego śledzenie zmian zabrało
      // całą treść (usunięty albo przeniesiony).
      const held = /<w:(?:drawing|pict|object|sectPr)[\s>]|<w:br\s[^>]*w:type="(?:page|column)"/.test(paragraph);
      if (!inTable && !held && !/<w:(?:moveFrom|del)\s/.test(props)) out.push({ gap: true });
      return;
    }
    if (/<w:framePr\s[^>]*w:dropCap="(?:drop|margin)"/.test(props)) {
      cap += own;
      return;
    }
    const text = cap + own;
    cap = "";
    // Lista z przycisku ma numerację w akapicie (zero ją wyłącza); lista ze stylu ma ją w samym stylu,
    // a wtedy nazwa stylu mówi też, czy pozycje są numerowane.
    const styled = /^lista?\s?(bullet|number|punktowana|numerowana)\s?\d?$/i.exec(style)?.[1]?.toLowerCase();
    const numbering = /<w:numPr>[\s\S]*?<\/w:numPr>/.exec(props)?.[0];
    const list = numbering === undefined ? undefined : /<w:numId\s+w:val="(\d+)"\s*\/>/.exec(numbering)?.[1];
    const listed = styled !== undefined || (numbering !== undefined && list !== "0");
    const ordered = styled === "number" || styled === "numerowana" || (list !== undefined && numbered(list, /<w:ilvl\s+w:val="(\d+)"\s*\/>/.exec(numbering ?? "")?.[1] ?? "0") === true);
    if (level > 0) out.push({ text: `${"#".repeat(level)} ${text.replace(/\n/g, " ")}` });
    else if (listed) out.push({ text: text.replace(/\n/g, " "), list: ordered ? "ordered" : "bullet" });
    else if (/^(?:quote|intensequote|cytat\w*)$/i.test(style)) out.push({ text: text.replace(/^/gm, "> ") });
    else out.push({ text });
  };
  // Akapit bywa w akapicie (pole tekstowe zakotwiczone w zdaniu). Każdy składa się więc z własnych
  // kawałków: wewnętrzny wychodzi pierwszy, a zewnętrzny nie gubi tego, co stoi za polem.
  const open: string[][] = [];
  let last = 0;
  let tables = 0;
  for (const tag of body.matchAll(/<w:p(?:\s[^>]*)?(?<!\/)>|<\/w:p>|<w:p(?:\s[^>]*)?\/>|<w:tbl>|<\/w:tbl>/g)) {
    if (tag[0] === "<w:tbl>" || tag[0] === "</w:tbl>") {
      tables = Math.max(0, tables + (tag[0] === "<w:tbl>" ? 1 : -1));
      continue;
    }
    if (tag[0].endsWith("/>")) {
      // Akapit bez treści i bez zamknięcia: tak Word zapisuje pusty wiersz.
      if (open.length === 0 && tables === 0) out.push({ gap: true });
      continue;
    }
    open[open.length - 1]?.push(body.slice(last, tag.index));
    last = tag.index + tag[0].length;
    if (tag[0] !== "</w:p>") open.push([]);
    else {
      const parts = open.pop();
      if (parts) block(parts.join(""), tables > 0);
    }
  }
  // Uszkodzony plik z akapitem bez zamknięcia: to, co udało się zebrać, też jest treścią.
  open[open.length - 1]?.push(body.slice(last));
  for (let parts = open.pop(); parts; parts = open.pop()) block(parts.join(""), false);
  if (cap) out.push({ text: cap });
  // Ile pustych akapitów stoi przed każdym akapitem z treścią; te przed pierwszym i za ostatnim niczego nie dzielą.
  const blocks: { item: Exclude<DocxBlock, { gap: true }>; empty: number }[] = [];
  let empty = 0;
  for (const item of out) {
    if ("gap" in item) empty++;
    else {
      blocks.push({ item, empty: blocks.length === 0 ? 0 : empty });
      empty = 0;
    }
  }
  // Kto po każdym akapicie naciska Enter dwa razy, ten pustym akapitem niczego nie wyróżnia: odstępem
  // jest u niego dopiero drugi pusty akapit z rzędu.
  const spaced = blocks.length > 4 && blocks.filter((entry) => entry.empty > 0).length >= (blocks.length - 1) * 0.8;
  // Kolejne pozycje jednej listy stoją w sąsiednich wierszach; wszystko inne dzieli pusty wiersz,
  // a tam, gdzie autor zostawił odstęp, dwa.
  let number = 0;
  let gaps = 0;
  let text = "";
  blocks.forEach(({ item, empty: before }, index) => {
    const gap = before > (spaced ? 1 : 0);
    const previous = blocks[index - 1]?.item;
    const same = !gap && item.list !== undefined && previous?.list === item.list;
    number = item.list === "ordered" ? (same ? number + 1 : 1) : 0;
    const mark = item.list === "ordered" ? `${number}. ` : item.list === "bullet" ? "- " : "";
    if (gap) gaps++;
    text += (index === 0 ? "" : same ? "\n" : gap ? "\n\n\n" : "\n\n") + mark + item.text;
  });
  // Treść przypisów staje na końcu tekstu, każda swoim akapitem, w kolejności odsyłaczy.
  for (const [key, number] of notes?.numbers ?? []) text += `${text ? "\n\n" : ""}[^${number}]: ${notes?.content.get(key) ?? ""}`;
  return { text, gaps, missed: notes ? notes.missed : null };
}

/** Części pliku podane po staremu (sam plik numeracji) albo razem z przypisami. */
const partsOf = (given: string | DocxParts | undefined): DocxParts => (typeof given === "string" ? { numbering: given } : (given ?? {}));

/**
 * Treść dokumentu Worda (`word/document.xml` z pliku .docx) jako Markdown: nagłówki ze stylów (tytuł
 * dokumentu jest jedynym nagłówkiem pierwszego stopnia), pogrubienie i kursywa, listy, cytaty i przerwy
 * między scenami. Pusty akapit zostaje dodatkowym pustym wierszem. Tabele rozpadają się na akapity,
 * a komentarze i obrazy są pomijane; ile ich było, mówi `docxOmissions`. O tym, czy lista z przycisku
 * jest numerowana, mówi `word/numbering.xml`; bez niego wchodzi z myślnikami. Przypisy dolne i końcowe
 * wchodzą jako `[^n]` z treścią na końcu tekstu, jeśli czytający poda ich części pliku; bez nich
 * znikają i są policzone jak dotąd.
 */
export function docxToMarkdown(documentXml: string, parts?: string | DocxParts): string {
  return convertDocx(documentXml, partsOf(parts)).text;
}

/** To, czego z dokumentu Worda nie ma w tekście albo co wygląda w nim inaczej niż w dokumencie. */
export interface DocxOmissions {
  /** Przypisy dolne i końcowe, których treści nie dało się odczytać: w tekście nie zostaje po nich ślad. */
  notes: number;
  /** Obrazy osadzone w dokumencie. */
  images: number;
  /** Tabele: ich komórki stają się kolejnymi akapitami. */
  tables: number;
  /** Puste akapity, którymi autor coś rozdzielił: w tekście zostają dodatkowym pustym wierszem. */
  gaps: number;
}

function omissionsOf(body: string, gaps: number, missed: number | null = null): DocxOmissions {
  const count = (pattern: RegExp) => body.match(pattern)?.length ?? 0;
  return {
    // Bez części z przypisami przepada każdy odsyłacz; z nimi tylko ten, którego treści w pliku nie było.
    notes: missed ?? count(/<w:(?:footnote|endnote)Reference[\s/>]/g),
    images: count(/<pic:pic[\s>]|<v:imagedata[\s/>]/g),
    tables: count(/<w:tbl>/g),
    gaps,
  };
}

/** Liczy to, co przy czytaniu dokumentu Worda przepada albo zmienia postać, żeby autor dowiedział się o tym przed wgraniem. */
export function docxOmissions(documentXml: string, parts?: DocxParts): DocxOmissions {
  const { gaps, missed } = convertDocx(documentXml, parts ?? {});
  return omissionsOf(docxBody(documentXml), gaps, missed);
}

/** Dokument Worda za jednym przejściem: tekst i to, czego w nim nie ma. */
export function readDocx(documentXml: string, parts?: string | DocxParts): { text: string; lost: DocxOmissions } {
  const { text, gaps, missed } = convertDocx(documentXml, partsOf(parts));
  return { text, lost: omissionsOf(docxBody(documentXml), gaps, missed) };
}

/**
 * Biblioteka jako pliki u autora i pliki autora jako teksty: archiwum do pobrania, czytanie wybranych
 * plików (Markdown, zwykły tekst, Word, zip) i wgranie ich zdarzeniami, tak jak każdą inną zmianę.
 * Wszystko dzieje się w przeglądarce, więc działa też bez sieci i w wersji pokazowej.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  type DocxOmissions,
  type EventPayloads,
  type EventType,
  type ImportedText,
  type Library,
  MANIFEST_NAME,
  MAX_TEXT,
  type OutlineItem,
  type PortableManifest,
  type ShelfKind,
  type TimelineItem,
  bookPages,
  WORK_LINK,
  entryOf,
  libraryFiles,
  newId,
  manuscript,
  parseManifest,
  parseTextFile,
  readDocx,
  relinkText,
  shelfViews,
  tabNamed,
  tabsOf,
  withoutLinkTargets,
} from "@skryba/core";
import { sync } from "../sync.ts";
import { saveOpenWork } from "./actions.ts";
import { localStamp } from "./media.ts";

/**
 * Archiwum zip z plików tekstowych i gotowych bajtów (okładka, obrazy z tekstów); `mimetype` (EPUB) trafia pierwszy
 * i bez kompresji. Bajty idą bez kompresji: obrazy są już ściśnięte.
 */
export function zip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [path, content] of Object.entries(files)) {
    entries[path] = typeof content === "string" ? [strToU8(content), { level: path === "mimetype" ? 0 : 6 }] : [content, { level: 0 }];
  }
  return new Uint8Array(zipSync(entries));
}

export interface LibraryArchive {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  works: number;
  captures: number;
}

/**
 * Cała biblioteka z kopii na urządzeniu jako archiwum do zapisania u autora. Otwarty edytor trzyma
 * ostatnie zdania u siebie, więc najpierw je zapisuje: kopia ma zawierać to, co autor widzi na ekranie.
 */
export function libraryArchive(now = new Date()): LibraryArchive {
  saveOpenWork();
  const { files, manifest } = libraryFiles(sync().getState().library, { exportedAt: now.toISOString(), version: __PROJECT__.version });
  return {
    name: `skryba-${localStamp(now).date}.zip`,
    data: zip(Object.fromEntries(files.map((file) => [file.path, file.content]))),
    works: manifest.works,
    captures: manifest.captures,
  };
}

export type ImportProblem = "unreadable" | "too-long" | "too-big" | "empty";

/** Co przy czytaniu pliku tekstowego nie było oczywiste: autor ma to zobaczyć, zanim plik wejdzie do biblioteki. */
export interface DecodeNote {
  /** Plik nie był w UTF-8; odczytany w jednym ze starszych kodowań polskich liter. */
  legacy?: "windows-1250" | "iso-8859-2";
  /** Tyle znaków nie dało się odczytać; w tekście stoi w ich miejscu „�”. */
  damaged?: number;
}

/** Jeden plik wybrany do wgrania: to, co udało się z niego przeczytać, albo powód, dla którego się nie udało. */
export interface ImportItem {
  /** Nazwa do pokazania autorowi; plik z archiwum ma ją ze ścieżką. */
  name: string;
  /** Katalog najwyższego poziomu w archiwum: przy układzie „tak jak w plikach” staje się zbiorem. */
  folder?: string;
  /** Dzień ostatniej zmiany pliku na dysku autora, w czasie urządzenia; pliki z archiwum go nie niosą. */
  modified?: string;
  parsed?: ImportedText;
  problem?: ImportProblem;
  /** Dokument Worda miał coś, czego tekst w bibliotece nie przeniesie albo przeniesie inaczej. */
  lost?: DocxOmissions;
  decoded?: DecodeNote;
}

/**
 * Co stanie się z plikiem: nowy tekst, nowa wersja tekstu, który już jest w bibliotece (plik pochodzi
 * ze Skryby i niesie jego identyfikator, ale inną treść), albo nic — bo taka treść już jest w bibliotece,
 * powtarza wcześniejszy plik, albo pliku nie da się wgrać.
 */
export type RowState = "new" | "revision" | "present" | "repeated" | ImportProblem;

export interface ImportRow extends ImportItem {
  state: RowState;
  /** Tekst z biblioteki, do którego odnosi się stan „nowa wersja” albo „już jest”. */
  match?: { id: string; title: string; shelf: string };
  /** Wcześniejszy plik z tą samą treścią. */
  twin?: string;
}

export interface ImportBatch {
  /** Przeczytane pliki, ocenione względem biblioteki z chwili czytania. */
  rows: ImportRow[];
  /** Spis archiwum pobranego ze Skryby: rodzaje i ustawienia zbiorów oraz kolejność rozdziałów. */
  manifest: PortableManifest | null;
  /** Pliki ponad limit jednej partii: nie zostały przeczytane. */
  overflow: number;
  /** Pliki, których treść już jest w bibliotece, ponad te pokazane na liście. */
  known: number;
  /** Spisu (`skryba.json`) nie dało się zrozumieć: zbiory wejdą bez rodzaju, ustawień i kolejności rozdziałów. */
  badManifest: boolean;
  /** Teksty, które biblioteka miała w chwili oceny plików: po nich widać, co przybyło tymczasem. */
  seen: ReadonlySet<string>;
  /** Teksty z archiwum Skryby, które biblioteka już ma: identyfikator z pliku i identyfikator w bibliotece. */
  matched: Map<string, string>;
}

/** Tyle plików do wgrania mieści jedna lista; pliki, których treść biblioteka już ma, do tej liczby nie wchodzą. */
export const MAX_IMPORT_FILES = 2000;
/** Tyle plików „już jest w bibliotece” lista pokazuje z nazwy; kolejne są tylko policzone. */
const MAX_KNOWN_ROWS = 300;
/** Tekst biblioteki ma najwyżej dwa miliony znaków, czyli w UTF-8 nie więcej niż osiem megabajtów. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
/** Dokument Worda trzyma treść w XML-u, kilka razy obszerniejszym od samego tekstu. */
const MAX_DOCX_BYTES = 64 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
/** Tyle treści do wgrania mieści się naraz w pamięci telefonu; reszta wchodzi przy następnym podejściu. */
const MAX_KEPT_BYTES = 512 * 1024 * 1024;
/** Archiwum rozpakowuje się porcjami: tyle plików albo tyle bajtów naraz. */
const WINDOW_FILES = 256;
const WINDOW_BYTES = 32 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(["md", "markdown", "mdown", "txt", "text"]);
const DOCX_BODY = "word/document.xml";
const DOCX_NUMBERING = "word/numbering.xml";
/** Treść przypisów dolnych i końcowych: bez tych części po przypisie nie zostałby w tekście ślad. */
const DOCX_FOOTNOTES = "word/footnotes.xml";
const DOCX_ENDNOTES = "word/endnotes.xml";
const DOCX_EXTRAS = new Set([DOCX_NUMBERING, DOCX_FOOTNOTES, DOCX_ENDNOTES]);

const natural = new Intl.Collator("pl", { numeric: true, sensitivity: "base" });

const extensionOf = (name: string): string => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? "";
const baseOf = (path: string): string => path.split("/").pop() ?? path;
const readable = (name: string) => TEXT_EXTENSIONS.has(extensionOf(name)) || extensionOf(name) === "docx";

/**
 * Pliki, które systemy dokładają same: nie są tekstami autora i nie warto o nich mówić. Ukryty jest katalog
 * albo plik z jedną kropką na początku (`.git`, `.DS_Store`); tekst nazwany „...i cisza.md” ukryty nie jest,
 * a plik z kropką i rozszerzeniem tekstu (`.notatki.md`) też zostaje, bo ktoś go tak nazwał.
 */
function junk(path: string): boolean {
  const parts = path.split("/");
  const file = parts.pop() ?? "";
  if (parts.some((part) => /^\.[^.]/.test(part) || part === "__MACOSX")) return true;
  if (file.startsWith("._") || /^(?:thumbs\.db|desktop\.ini)$/i.test(file)) return true;
  return /^\.[^.]/.test(file) && !readable(file);
}

async function bytesOf(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Nie udało się przeczytać pliku."));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Starsze pliki z polskimi literami bywają w stronie kodowej Windows albo w ISO 8859-2. Rozróżniają je
 * bajty ą, ś i ź, które w każdej z nich leżą gdzie indziej; przy remisie wygrywa częstsza, Windows.
 */
function legacyEncoding(bytes: Uint8Array): "windows-1250" | "iso-8859-2" {
  let windows = 0;
  let iso = 0;
  for (const byte of bytes) {
    if (byte === 0xa5 || byte === 0xb9 || byte === 0x8c || byte === 0x9c || byte === 0x8f || byte === 0x9f) windows++;
    else if (byte === 0xa1 || byte === 0xb1 || byte === 0xa6 || byte === 0xb6 || byte === 0xac || byte === 0xbc) iso++;
  }
  return iso > windows ? "iso-8859-2" : "windows-1250";
}

/** Ile znaków spoza ASCII jest zapisanych poprawnie w UTF-8, a ile bajtów nie pasuje do żadnego znaku. */
function utf8Fit(bytes: Uint8Array): { good: number; bad: number } {
  let good = 0;
  let bad = 0;
  for (let i = 0; i < bytes.length; ) {
    const byte = bytes[i] as number;
    if (byte < 0x80) {
      i++;
      continue;
    }
    const more = byte >= 0xc2 && byte <= 0xdf ? 1 : byte >= 0xe0 && byte <= 0xef ? 2 : byte >= 0xf0 && byte <= 0xf4 ? 3 : 0;
    let whole = more > 0;
    for (let k = 1; whole && k <= more; k++) whole = ((bytes[i + k] ?? 0) & 0xc0) === 0x80;
    if (whole) {
      good++;
      i += more + 1;
    } else {
      bad++;
      i++;
    }
  }
  return { good, bad };
}

/**
 * Tekst pliku: UTF-8, UTF-16 ze znacznikiem albo jedno ze starszych kodowań; plik binarny to brak tekstu.
 * Plik w UTF-8 z kilkoma zepsutymi bajtami (ucięty w pół znaku, sklejony z dwóch) zostaje plikiem w UTF-8:
 * czytany jako starsze kodowanie straciłby wszystkie polskie litery zamiast kilku znaków.
 */
function decode(bytes: Uint8Array): { text: string; note?: DecodeNote } | null {
  let text: string;
  let note: DecodeNote | undefined;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le").decode(bytes);
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder("utf-16be").decode(bytes);
    else {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        const fit = utf8Fit(bytes);
        if (fit.good > fit.bad) {
          text = new TextDecoder("utf-8").decode(bytes);
          note = { damaged: text.split("\uFFFD").length - 1 };
        } else {
          const legacy = legacyEncoding(bytes);
          text = new TextDecoder(legacy).decode(bytes);
          note = { legacy };
        }
      }
    }
  } catch {
    return null;
  }
  return text.includes("\u0000") ? null : { text, ...(note ? { note } : {}) };
}

type Content = { text: string; lost?: DocxOmissions; note?: DecodeNote } | { problem: ImportProblem };

function docxText(bytes: Uint8Array): Content {
  let oversized = false;
  try {
    const files = unzipSync(bytes, {
      filter: (file) => {
        if (DOCX_EXTRAS.has(file.name)) return file.originalSize <= MAX_TEXT_BYTES;
        if (file.name !== DOCX_BODY) return false;
        oversized = file.originalSize > MAX_DOCX_BYTES;
        return !oversized;
      },
    });
    const body = files[DOCX_BODY];
    if (oversized) return { problem: "too-long" };
    if (!body) return { problem: "unreadable" };
    const part = (name: string) => (files[name] ? strFromU8(files[name] as Uint8Array) : undefined);
    const numbering = part(DOCX_NUMBERING);
    const footnotes = part(DOCX_FOOTNOTES);
    const endnotes = part(DOCX_ENDNOTES);
    const { text, lost } = readDocx(strFromU8(body), { ...(numbering ? { numbering } : {}), ...(footnotes ? { footnotes } : {}), ...(endnotes ? { endnotes } : {}) });
    return { text, ...(lost.notes + lost.images + lost.tables + lost.gaps > 0 ? { lost } : {}) };
  } catch {
    return { problem: "unreadable" };
  }
}

function plainText(bytes: Uint8Array): Content {
  const read = decode(bytes);
  return read === null ? { problem: "unreadable" } : { text: read.text, ...(read.note ? { note: read.note } : {}) };
}

/**
 * Tekst bez treści wchodzi tylko z archiwum Skryby: tam bywa rozdziałem z samym tytułem, streszczeniem
 * albo etykietami. Biblioteka takie teksty trzyma (`isBlankWork`), więc kopia też je oddaje.
 */
function isEmpty(parsed: ImportedText): boolean {
  if (parsed.text.trim()) return false;
  const kept = parsed.title || parsed.synopsis || parsed.tags.length > 0 || parsed.status || parsed.time || parsed.place || parsed.aliases?.length || parsed.goal || parsed.limit;
  return !(parsed.id && !parsed.capture && kept);
}

function itemOf(name: string, bytes: Uint8Array, where: Pick<ImportItem, "folder" | "modified">): ImportItem {
  const extension = extensionOf(name);
  const content: Content = extension === "docx" ? docxText(bytes) : TEXT_EXTENSIONS.has(extension) ? plainText(bytes) : { problem: "unreadable" };
  if ("problem" in content) return { name, ...where, problem: content.problem };
  const parsed = parseTextFile(name, content.text);
  if (isEmpty(parsed)) return { name, ...where, parsed, problem: "empty" };
  if (parsed.text.length > MAX_TEXT) return { name, ...where, parsed: { ...parsed, text: "" }, problem: "too-long" };
  return { name, ...where, parsed, ...(content.lost ? { lost: content.lost } : {}), ...(content.note ? { decoded: content.note } : {}) };
}

/**
 * Katalog, od którego liczą się ścieżki w archiwum. W archiwum ze Skryby to miejsce spisu; w zwykłym —
 * wspólny katalog wszystkich plików, o ile pod nim są jeszcze katalogi (ktoś spakował folder z folderami).
 * Jedyny katalog z samymi plikami zostaje: to najpewniej zbiór, nie opakowanie.
 */
function rootOf(paths: string[], manifestPath: string | undefined): string {
  if (manifestPath !== undefined) return manifestPath.slice(0, manifestPath.length - MANIFEST_NAME.length);
  const first = paths[0]?.split("/")[0];
  if (first === undefined || !paths.every((path) => path.startsWith(`${first}/`))) return "";
  return paths.some((path) => path.split("/").length > 2) ? `${first}/` : "";
}

/** Polskie litery w stronie kodowej 852, którą nazwy plików zapisuje „folder skompresowany” starszych Windows. */
const DOS_POLISH: Record<number, string> = {
  0xa5: "ą", 0x86: "ć", 0xa9: "ę", 0x88: "ł", 0xe4: "ń", 0xa2: "ó", 0x98: "ś", 0xab: "ź", 0xbe: "ż",
  0xa4: "Ą", 0x8f: "Ć", 0xa8: "Ę", 0x9d: "Ł", 0xe3: "Ń", 0xe0: "Ó", 0x97: "Ś", 0x8d: "Ź", 0xbd: "Ż",
};

/**
 * Nazwy plików, które biblioteka do archiwów odczytała źle. Archiwum mówi przy każdej nazwie, czy jest
 * w UTF-8; gdy tego nie mówi, nazwa bywa w nim mimo to (tak pakuje Finder na Macu) albo w stronie kodowej
 * DOS-u. Zwraca nazwę odczytaną bajt po bajcie (taką podaje `unzipSync`) i tę, którą autor nadał plikowi.
 */
function zipNames(bytes: Uint8Array): Map<string, string> {
  const fixed = new Map<string, string>();
  if (bytes.length < 22) return fixed;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  for (const floor = Math.max(0, end - 65_535); end >= floor && view.getUint32(end, true) !== 0x06054b50; end--);
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) return fixed;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  // Bardzo duże archiwum trzyma te liczby gdzie indziej; nazwy zostają wtedy takie, jakie podała biblioteka.
  if (count === 0xffff || at === 0xffffffff) return fixed;
  for (let index = 0; index < count && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; index++) {
    const flagged = (view.getUint16(at + 8, true) & 0x800) !== 0;
    const length = view.getUint16(at + 28, true);
    const raw = bytes.subarray(at + 46, at + 46 + length);
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (flagged || !raw.some((byte) => byte >= 0x80)) continue;
    let seenAs = "";
    for (const byte of raw) seenAs += String.fromCharCode(byte);
    let name: string;
    try {
      name = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      name = "";
      for (const byte of raw) name += DOS_POLISH[byte] ?? String.fromCharCode(byte);
    }
    fixed.set(seenAs, name);
  }
  return fixed;
}

/** Spisy kilku archiwów wybranych naraz składają się w jeden; o zbiorze mówi ten, który padł pierwszy. */
function mergeManifests(first: PortableManifest | null, next: PortableManifest): PortableManifest {
  if (!first) return next;
  const names = new Set(first.shelves.map((shelf) => shelf.name));
  return { ...first, shelves: [...first.shelves, ...next.shelves.filter((shelf) => !names.has(shelf.name))], works: first.works + next.works, captures: first.captures + next.captures };
}

/**
 * Treść do porównania: bez różnic w końcach wierszy i w odstępach na brzegach. Nie liczy się też, dokąd
 * prowadzą odnośniki do tekstów: po wgraniu kopii mają tu inne identyfikatory niż w pliku, a ten sam plik
 * wybrany drugi raz ma dalej być rozpoznany jako treść, którą biblioteka już ma.
 */
const comparable = (text: string): string => withoutLinkTargets(text.replace(/\r\n?/g, "\n").trim());
const blankKey = (shelf: string, title: string): string => `${shelf}\u0000${title.trim()}`;

type Match = { id: string; title: string; shelf: string };

/**
 * Ocenia pliki po kolei względem biblioteki: wgrać warto tylko to, czego w niej jeszcze nie ma.
 * Każdy tekst biblioteki odpowiada najwyżej jednemu plikowi: dwa wpisy o tej samej treści („Nic nowego.”)
 * to w kopii ze Skryby dwa pliki i oba mają wrócić. Pliki spoza Skryby o tej samej treści są powtórzeniem.
 */
export function reviewer(library: Library, manifest: () => PortableManifest | null = () => null): (item: ImportItem) => ImportRow {
  const byText = new Map<string, Match[]>();
  /** Teksty bez treści (rozdziały z samym tytułem): poznajemy je po zbiorze i tytule. */
  const blank = new Map<string, Match>();
  for (const work of Object.values(library.works)) {
    if (work.trashed) continue;
    const text = comparable(work.text);
    const match = { id: work.id, title: work.title, shelf: work.shelf };
    if (!text) blank.set(blankKey(work.shelf, work.title), match);
    else byText.set(text, [...(byText.get(text) ?? []), match]);
  }
  const waiting = new Set<string>();
  for (const capture of Object.values(library.captures)) {
    if (capture.status !== "filed" && capture.status !== "discarded") waiting.add(comparable(capture.text));
  }
  /** Tekst biblioteki przestaje być wolny, gdy jakiś plik już się do niego przyznał. */
  const claim = (text: string, id?: string): Match | undefined => {
    const free = byText.get(text);
    if (!free || free.length === 0) return undefined;
    const at = id === undefined ? 0 : free.findIndex((match) => match.id === id);
    return at < 0 ? undefined : free.splice(at, 1)[0];
  };
  /** Wcześniejsze pliki: ze Skryby po identyfikatorze i po treści, pozostałe po samej treści. */
  const seenId = new Map<string, string>();
  const seenOurs = new Map<string, string>();
  const seenPlain = new Map<string, string>();
  return (item): ImportRow => {
    if (item.problem || !item.parsed) return { ...item, state: item.problem ?? "unreadable" };
    const parsed = item.parsed;
    const text = comparable(parsed.text);
    const id = parsed.capture ? undefined : parsed.id;
    // Zapisek i tekst o tej samej treści to dwie różne rzeczy; puste rozdziały z archiwum też się nie powtarzają.
    const key = text ? `${parsed.capture ? "c" : "w"}:${text}` : undefined;
    // Dwa pliki ze Skryby o tej samej treści, ale innych identyfikatorach, to dwa teksty; każda inna para to powtórzenie.
    // Ten sam identyfikator z inną treścią powtórzeniem nie jest: to dwie wersje jednego tekstu.
    const own = id !== undefined ? `${id}\u0000${text}` : undefined;
    const twin = own !== undefined ? (seenId.get(own) ?? (key ? seenPlain.get(key) : undefined)) : key ? (seenPlain.get(key) ?? seenOurs.get(key)) : undefined;
    const remember = () => {
      if (own !== undefined) seenId.set(own, item.name);
      if (key && id !== undefined && !seenOurs.has(key)) seenOurs.set(key, item.name);
      if (key && id === undefined) seenPlain.set(key, item.name);
    };
    // Plik ze Skryby, którego tekst biblioteka zna z identyfikatora, mówi o sobie najpewniej: to ten tekst.
    const known = id !== undefined ? entryOf(library.works, id) : undefined;
    if (known && !known.trashed) {
      const match = { id: known.id, title: known.title, shelf: known.shelf };
      if (comparable(known.text) === text) {
        claim(text, known.id);
        remember();
        return { ...item, state: "present", match };
      }
      if (twin !== undefined) return { ...item, state: "repeated", twin };
      remember();
      return { ...item, state: "revision", match };
    }
    if (twin !== undefined) return { ...item, state: "repeated", twin };
    remember();
    if (parsed.capture) {
      if (waiting.has(text)) return { ...item, state: "present" };
      // Zapisek, którego treść jest już tekstem w bibliotece, nie ma do czego wracać.
      const filed = byText.get(text)?.[0];
      return filed ? { ...item, state: "present", match: filed } : { ...item, state: "new" };
    }
    const match = text ? claim(text) : blank.get(blankKey(shelfOf(item, { mode: "files" }, manifest()) ?? "", parsed.title));
    return match ? { ...item, state: "present", match } : { ...item, state: "new" };
  };
}

/** Ocenia gotową listę plików; kolejność ma znaczenie, bo powtórzeniem jest zawsze plik późniejszy. */
export function reviewItems(items: readonly ImportItem[], library: Library, manifest: PortableManifest | null = null): ImportRow[] {
  const review = reviewer(library, () => manifest);
  return items.map(review);
}

/** Czytanie jednej partii: ocenia każdy plik od razu, żeby limit liczył tylko to, czego biblioteka nie ma. */
class Reading {
  readonly batch: ImportBatch;
  private room = MAX_IMPORT_FILES;
  private budget = MAX_KEPT_BYTES;
  private knownRows = 0;
  private review: (item: ImportItem) => ImportRow;

  constructor(library: Library) {
    this.batch = {
      rows: [],
      manifest: null,
      overflow: 0,
      known: 0,
      badManifest: false,
      seen: new Set(Object.values(library.works).flatMap((work) => (work.trashed ? [] : [work.id]))),
      matched: new Map(),
    };
    this.review = reviewer(library, () => this.batch.manifest);
  }

  /** Czy lista przyjmie jeszcze plik tej wielkości. */
  fits(size: number): boolean {
    return this.room > 0 && size <= this.budget;
  }

  manifest(content: string | null): void {
    const manifest = content === null ? null : parseManifest(content);
    if (manifest) this.batch.manifest = mergeManifests(this.batch.manifest, manifest);
    else this.batch.badManifest = true;
  }

  take(item: ImportItem, size: number): void {
    const row = this.review(item);
    if ((row.state === "present" || row.state === "revision") && row.parsed?.id && row.match && !row.parsed.capture) this.batch.matched.set(row.parsed.id, row.match.id);
    if (row.state === "present") {
      if (this.knownRows >= MAX_KNOWN_ROWS) {
        this.batch.known++;
        return;
      }
      this.knownRows++;
    } else {
      this.room--;
      this.budget -= size;
    }
    this.batch.rows.push(row);
  }
}

async function readArchive(file: File, reading: Reading): Promise<void> {
  const batch = reading.batch;
  if (file.size > MAX_ARCHIVE_BYTES) {
    reading.take({ name: file.name, problem: "too-big" }, 0);
    return;
  }
  let bytes: Uint8Array;
  const listed: { path: string; size: number }[] = [];
  let manifests: Record<string, Uint8Array>;
  try {
    bytes = await bytesOf(file);
    // Pierwsze przejście niczego nie rozpakowuje poza spisem: zbiera nazwy i wielkości plików.
    manifests = unzipSync(bytes, {
      filter: (entry) => {
        if (entry.name.endsWith("/")) return false;
        if (baseOf(entry.name) === MANIFEST_NAME) return entry.originalSize <= MAX_TEXT_BYTES;
        listed.push({ path: entry.name, size: entry.originalSize });
        return false;
      },
    });
  } catch {
    reading.take({ name: file.name, problem: "unreadable" }, 0);
    return;
  }
  const names = zipNames(bytes);
  const nameOf = (path: string) => (names.get(path) ?? path).normalize("NFC");
  const entries = listed.map((entry) => ({ ...entry, name: nameOf(entry.path) })).filter((entry) => !junk(entry.name));
  entries.sort((a, b) => natural.compare(a.name, b.name));
  // Spis leży w archiwum najwyżej; głębszy plik o tej nazwie należy do czegoś innego.
  const manifestPath = Object.keys(manifests).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))[0];
  const before = batch.manifest;
  if (manifestPath !== undefined) reading.manifest(decode(manifests[manifestPath] as Uint8Array)?.text ?? null);
  const root = rootOf(entries.map((entry) => entry.name), manifestPath !== undefined && batch.manifest !== before ? nameOf(manifestPath) : undefined);
  const limitOf = (name: string) => (extensionOf(name) === "docx" ? MAX_DOCX_BYTES : MAX_TEXT_BYTES);

  for (let next = 0; next < entries.length; ) {
    if (!reading.fits(0)) {
      batch.overflow += entries.length - next;
      return;
    }
    const from = next;
    const wanted = new Set<string>();
    for (let size = 0; next < entries.length && wanted.size < WINDOW_FILES && size < WINDOW_BYTES; next++) {
      const entry = entries[next] as (typeof entries)[number];
      if (readable(entry.name) && entry.size <= limitOf(entry.name)) {
        wanted.add(entry.path);
        size += entry.size;
      }
    }
    let unpacked: Record<string, Uint8Array> = {};
    if (wanted.size > 0) {
      try {
        unpacked = unzipSync(bytes, { filter: (entry) => wanted.has(entry.name) });
      } catch {
        // Uszkodzona porcja archiwum: jej pliki są na liście jako nieczytelne, reszta czyta się dalej.
      }
    }
    for (let index = from; index < next; index++) {
      const entry = entries[index] as (typeof entries)[number];
      if (!reading.fits(entry.size)) {
        batch.overflow++;
        continue;
      }
      const shown = entry.name.startsWith(root) ? entry.name.slice(root.length) : entry.name;
      const parts = shown.split("/");
      const folder = parts.length > 1 ? (parts[0] as string).trim().slice(0, 300) : "";
      const where = folder ? { folder } : {};
      const data = unpacked[entry.path];
      if (!readable(entry.name)) reading.take({ name: shown, ...where, problem: "unreadable" }, 0);
      else if (entry.size > limitOf(entry.name)) reading.take({ name: shown, ...where, problem: "too-long" }, 0);
      else if (!data) reading.take({ name: shown, ...where, problem: "unreadable" }, 0);
      else reading.take(itemOf(shown, data, where), entry.size);
    }
    await breathe();
  }
}

/**
 * Czyta wybrane pliki w kolejności nazw (z liczbami po ludzku: 2 przed 10) i od razu ocenia je względem
 * biblioteki; archiwa rozpakowuje w miejscu. Limit jednej listy liczy tylko pliki, których biblioteka nie ma,
 * więc kopię większą niż limit da się wgrać w kilku podejściach: za każdym razem lista zaczyna się tam,
 * gdzie poprzednia skończyła.
 */
export async function readFiles(files: readonly File[], library: Library = sync().getState().library): Promise<ImportBatch> {
  const reading = new Reading(library);
  const batch = reading.batch;
  const sorted = [...files].sort((a, b) => natural.compare(a.name, b.name));
  // Spis z rozpakowanego archiwum: pliki mówią same, do którego zbioru należą, a spis — jakie to zbiory.
  for (const file of sorted) {
    if (file.name !== MANIFEST_NAME) continue;
    const bytes = file.size <= MAX_TEXT_BYTES ? await bytesOf(file).catch(() => null) : null;
    reading.manifest(bytes ? (decode(bytes)?.text ?? null) : null);
  }
  for (const file of sorted) {
    const name = file.name.normalize("NFC");
    if (file.name === MANIFEST_NAME) continue;
    if (extensionOf(name) === "zip") {
      await readArchive(file, reading);
      continue;
    }
    if (junk(name)) continue;
    if (!reading.fits(0)) {
      batch.overflow++;
      continue;
    }
    const modified = file.lastModified > 0 ? localStamp(new Date(file.lastModified)).date : undefined;
    const where = modified ? { modified } : {};
    if (!readable(name)) reading.take({ name, ...where, problem: "unreadable" }, 0);
    else if (file.size > (extensionOf(name) === "docx" ? MAX_DOCX_BYTES : MAX_TEXT_BYTES)) reading.take({ name, ...where, problem: "too-long" }, 0);
    else if (!reading.fits(file.size)) batch.overflow++;
    else {
      try {
        reading.take(itemOf(name, await bytesOf(file), where), file.size);
      } catch {
        reading.take({ name, ...where, problem: "unreadable" }, 0);
      }
    }
  }
  return batch;
}

/** Dokąd idą pliki: każdy do zbioru zapisanego w pliku (albo w nazwie katalogu), albo wszystkie do jednego. */
export type ImportTarget = { mode: "files" } | { mode: "shelf"; shelf: string; /** Rodzaj zbioru, który trzeba dopiero założyć. */ kind?: ShelfKind };

export interface ImportPlan {
  target: ImportTarget;
  manifest: PortableManifest | null;
  /** Wpis dziennika bez daty dostaje dzień ostatniej zmiany pliku. */
  fileDates: boolean;
  /** Teksty biblioteki z chwili oceny plików (`ImportBatch.seen`). */
  seen?: ReadonlySet<string>;
  /** Teksty z archiwum, które biblioteka już ma (`ImportBatch.matched`): ich miejsce w konspekcie też wraca. */
  matched?: ReadonlyMap<string, string>;
}

/**
 * Zbiór dla pliku, który sam żadnego nie wskazuje. Tekst bez zbioru nie ma w aplikacji swojego miejsca,
 * więc dostaje teczkę o tej samej nazwie, pod jaką takie teksty leżą w kopii biblioteki.
 */
export const UNSORTED_SHELF = "Bez zbioru";

/** Zbiór, do którego trafi plik; `null` to Zebrane (zapisek z archiwum Skryby wraca tam, skąd wyszedł). */
export function shelfOf(item: ImportItem, target: ImportTarget, manifest: PortableManifest | null): string | null {
  if (target.mode === "shelf") return target.shelf;
  if (item.parsed?.capture) return null;
  if (item.parsed?.shelf !== undefined) return item.parsed.shelf || UNSORTED_SHELF;
  if (item.folder === undefined) return UNSORTED_SHELF;
  return manifest?.shelves.find((shelf) => shelf.folder === item.folder)?.name ?? item.folder;
}

/** Czy w tej partii „tak jak w plikach” znaczy cokolwiek: jakiś plik wskazuje zbiór albo leży w katalogu. */
export function namesShelves(items: readonly ImportItem[]): boolean {
  return items.some((item) => item.parsed !== undefined && !item.problem && (item.parsed.capture || item.parsed.shelf !== undefined || item.folder !== undefined));
}

/**
 * Rodzaje zbiorów, do których trafią pliki: istniejących z biblioteki, nowych ze spisu albo z wyboru autora.
 * Zbiór, o którym nic z tego nie mówi, a którego plik niesie miejsce w książce (notatka, odłożony fragment),
 * jest książką: tylko ona ma takie miejsca. „Bez zbioru” jest teczką.
 */
export function targetKinds(library: Library, plan: ImportPlan, rows: readonly ImportItem[] = []): Map<string, ShelfKind> {
  const kinds = new Map<string, ShelfKind>();
  if (plan.target.mode === "files") {
    kinds.set(UNSORTED_SHELF, "collection");
    for (const row of rows) {
      const shelf = row.parsed?.role ? shelfOf(row, plan.target, plan.manifest) : null;
      if (shelf) kinds.set(shelf, "book");
    }
    for (const shelf of plan.manifest?.shelves ?? []) kinds.set(shelf.name, shelf.kind);
  }
  if (plan.target.mode === "shelf" && plan.target.kind) kinds.set(plan.target.shelf, plan.target.kind);
  for (const shelf of shelfViews(library)) kinds.set(shelf.name, shelf.kind);
  return kinds;
}

/** Dzień, w którym autor złapał zapisek, w czasie tego urządzenia. */
function capturedOn(item: ImportItem): { date: string; time: string } | null {
  const captured = item.parsed?.captured;
  return captured ? localStamp(new Date(captured)) : null;
}

/** Data, z którą plik wejdzie do zbioru danego rodzaju. */
export function dateOf(item: ImportItem, kind: ShelfKind | undefined, fileDates: boolean): string | null {
  if (item.parsed?.date) return item.parsed.date;
  if (kind !== "journal") return null;
  // Zapisek odłożony prosto do dziennika jest wpisem z dnia, w którym powstał.
  return capturedOn(item)?.date ?? (fileDates ? (item.modified ?? null) : null);
}

/** Zbiory ze spisu, w których w chwili kopii nic nie było: wracają razem z resztą, choć nie mają plików. */
export function emptyShelves(library: Library, plan: ImportPlan): string[] {
  if (plan.target.mode !== "files") return [];
  const existing = new Set(shelfViews(library).map((shelf) => shelf.name));
  return (plan.manifest?.shelves ?? []).filter((shelf) => shelf.works === 0 && !existing.has(shelf.name)).map((shelf) => shelf.name);
}

export interface ImportProgress {
  done: number;
  total: number;
  /** Kolejka zmian jest pełna: import czeka, aż serwer ją odbierze. */
  waiting: boolean;
}

/** Jak skończył się przebieg: wszystko wgrane, przerwane przez autora albo zatrzymane, bo serwer nie odbiera zmian. */
export type ImportEnd = "done" | "stopped" | "stalled";

/** Tyle zmian serwer przyjmuje w jednym żądaniu; dłuższa kolejka spowalnia każdą następną zmianę. */
const QUEUE_BATCH = 50;
/** Tyle zmian może czekać na urządzeniu, gdy serwer ich nie odbiera; reszta plików czeka w oknie. */
const QUEUE_LIMIT = 300;
const DRAIN_WAIT_MS = 30_000;
const MAX_SOURCE = 200;

/** Oddaje głos przeglądarce, żeby pokazała postęp. Kanał, nie zegar: zegary karty w tle chodzą raz na sekundę albo rzadziej. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** Czeka, aż w kolejce zostanie najwyżej `room` zmian; fałsz, gdy serwer nie zdążył ich odebrać albo autor przerwał. */
function drained(room: number, timeoutMs: number, stopped: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const state = () => sync().getState();
    if (state().pendingCount <= room) {
      resolve(true);
      return;
    }
    let stop = () => {};
    const timer = setTimeout(() => finish(false), timeoutMs);
    const watch = setInterval(() => stopped() && finish(false), 200);
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      clearInterval(watch);
      stop();
      resolve(ok);
    };
    stop = sync().subscribe(() => {
      if (state().pendingCount <= room) finish(true);
      else if (state().link !== "online") finish(false);
    });
  });
}

/**
 * Teksty powstające w tej samej milisekundzie nie mają między sobą kolejności, a pliki ją mają (rozdział 2
 * przed rozdziałem 10). Czekanie na następną milisekundę jest krótsze niż jeden zapis; granica obrotów
 * jest na zegar, który stoi albo chodzi skokami, bo wtedy kolejności i tak nie da się wymusić.
 */
function nextMillisecond(after: number): void {
  for (let spins = 0; spins < 100_000 && Date.now() <= after; spins++);
}

/**
 * Pliki z kopii Skryby wchodzą w kolejności, w jakiej teksty powstały w tamtej bibliotece (`created`),
 * a nie w kolejności nazw: po niej układają się wpisy jednego dnia bez godziny i rozdziały poza konspektem.
 * Pliki bez tej chwili zostają na swoich miejscach.
 */
function inCreationOrder(rows: readonly ImportRow[]): ImportRow[] {
  const dated = rows.filter((row) => row.parsed?.created !== undefined).sort((a, b) => (a.parsed?.created ?? "").localeCompare(b.parsed?.created ?? ""));
  let next = 0;
  return rows.map((row) => (row.parsed?.created !== undefined ? (dated[next++] as ImportRow) : row));
}

/**
 * Jeden import: wybrane pliki po kolei stają się tekstami, nowymi wersjami albo zapiskami. Przebieg można
 * przerwać i podjąć dalej (`go`), a to, co już weszło, zostaje: każdy plik to zwykła zmiana w kolejce urządzenia.
 */
export class ImportRun {
  created = 0;
  revised = 0;
  captured = 0;
  /** Pliki, które w chwili wgrywania okazały się już niepotrzebne (ta sama treść jest w bibliotece). */
  skipped = 0;
  /** Czego nie udało się zapisać: plik, ustawienia zbioru albo etykiety tekstu, z powodem. */
  failed: { name: string; reason: string }[] = [];
  /** Zbiory, do których coś trafiło. */
  shelves = new Set<string>();
  /** Teksty, w których odnośniki do innych tekstów kopii prowadzą teraz do tekstów tej biblioteki. */
  relinked = new Set<string>();
  private next = 0;
  /** Chwila, w której skończył się poprzedni zapis: następny tekst powstaje dopiero po niej. */
  private stamp = 0;
  private prepared = false;
  private outlined = false;
  private linksDone = false;
  /** Serwer jest połączony, ale kolejki nie odbiera: dalsze pliki nie czekają na niego, tylko dochodzą do granicy kolejki. */
  private sluggish = false;
  /** Identyfikatory z archiwum i te, pod którymi teksty weszły teraz: z nich powstaje konspekt książki. */
  private ids = new Map<string, string>();
  /** Pod jakim identyfikatorem tekst z kopii jest w tej bibliotece: rozpoznany przy przeglądzie albo wgrany teraz. */
  private targets: Map<string, string>;
  /** Teksty założone przez ten import. */
  private made = new Set<string>();
  /** Zbiory założone przez ten import. */
  private fresh = new Set<string>();
  private kinds = new Map<string, ShelfKind>();
  /** Treści, które przybyły do biblioteki z innego urządzenia albo karty po ocenie plików, i ile razy. */
  private arrived = new Map<string, number>();

  private rows: readonly ImportRow[];
  private plan: ImportPlan;

  constructor(rows: readonly ImportRow[], plan: ImportPlan) {
    this.rows = inCreationOrder(rows);
    this.plan = plan;
    this.targets = new Map(plan.matched ?? []);
  }

  get total(): number {
    return this.rows.length;
  }

  get done(): number {
    return this.next;
  }

  private send<T extends EventType>(name: string, type: T, payload: EventPayloads[T]): boolean {
    const reason = sync().dispatch(type, payload);
    if (reason) this.failed.push({ name, reason });
    return !reason;
  }

  /** Zakłada zbiory, których biblioteka jeszcze nie ma, z rodzajem i ustawieniami ze spisu albo z wyboru autora. */
  private prepare(): void {
    const library = sync().getState().library;
    this.kinds = targetKinds(library, this.plan, this.rows);
    const existing = new Set(shelfViews(library).map((shelf) => shelf.name));
    const wanted = new Set<string>(emptyShelves(library, this.plan));
    for (const row of this.rows) {
      const shelf = shelfOf(row, this.plan.target, this.plan.manifest);
      if (shelf) wanted.add(shelf);
    }
    for (const name of wanted) {
      if (existing.has(name)) continue;
      const listed = this.plan.target.mode === "files" ? this.plan.manifest?.shelves.find((shelf) => shelf.name === name) : undefined;
      const kind = this.kinds.get(name);
      // Zbiór bez ustawień powstaje sam z pierwszym tekstem; rodzaj dobierze się wtedy do treści.
      if (!kind) continue;
      const made = this.send(`zbiór „${name}”`, "shelf.set", {
        shelf: name,
        kind,
        ...(listed?.description ? { description: listed.description } : {}),
        ...(listed?.color ? { color: listed.color } : {}),
        ...(listed?.author ? { author: listed.author } : {}),
        ...(listed?.subtitle ? { subtitle: listed.subtitle } : {}),
        ...bookPages(listed),
        ...(listed?.goal ? { goal: listed.goal } : {}),
        ...(listed?.templates && kind === "journal" ? { templates: listed.templates } : {}),
        ...(listed?.questions && kind === "journal" ? { questions: listed.questions } : {}),
        // Zakładki wracają razem ze zbiorem, który ten import zakłada; pliki tekstów trafią w nie po nazwie.
        ...(listed?.tabs ? { tabs: listed.tabs } : {}),
      });
      if (made) this.fresh.add(name);
    }
  }

  /**
   * Co przybyło do biblioteki, odkąd pliki zostały ocenione, a nie pochodzi z tego importu: inna karta
   * albo inne urządzenie mogły w tym czasie wgrać te same pliki.
   */
  private watchArrivals(): void {
    this.arrived.clear();
    const seen = this.plan.seen;
    if (!seen) return;
    for (const work of Object.values(sync().getState().library.works)) {
      if (work.trashed || seen.has(work.id) || this.made.has(work.id)) continue;
      const text = comparable(work.text);
      if (text) this.arrived.set(text, (this.arrived.get(text) ?? 0) + 1);
    }
  }

  private put(row: ImportRow): void {
    const parsed = row.parsed;
    if (!parsed) return;
    const state = sync().getState();
    const shelf = shelfOf(row, this.plan.target, this.plan.manifest);
    const source = `plik: ${row.name.slice(-MAX_SOURCE)}`;
    if (shelf === null) {
      const when = parsed.date ? { date: parsed.date, time: parsed.time ?? null } : capturedOn(row);
      if (this.send(row.name, "capture.added", { captureId: newId(), kind: "text", text: parsed.text, blobs: [], ...(when ? { recorded: when } : {}) })) this.captured++;
      return;
    }
    if (row.state === "revision" && row.match) {
      const work = entryOf(state.library.works, row.match.id);
      if (work && !work.trashed) {
        // Między przeglądem a wgraniem tekst mógł dostać tę samą treść z innego urządzenia.
        if (comparable(work.text) === comparable(parsed.text)) this.skipped++;
        else {
          const text = this.relink(parsed.text, state.library.works);
          if (this.send(row.name, "work.revised", { workId: work.id, revisionId: newId(), baseRevisionId: work.headRevisionId, text, origin: "import", note: source })) {
            this.revised++;
            this.shelves.add(work.shelf);
            if (text !== parsed.text) this.relinked.add(work.id);
          }
        }
        return;
      }
      // Tekst trafił tymczasem do kosza: plik wchodzi jako nowy.
    }
    if (row.state === "new") {
      // Plik zaznaczony mimo „już jest w bibliotece” wchodzi na życzenie autora; nowy — tylko gdy dalej jest nowy.
      const text = comparable(parsed.text);
      const copies = text ? (this.arrived.get(text) ?? 0) : 0;
      if (copies > 0) {
        this.arrived.set(text, copies - 1);
        this.skipped++;
        return;
      }
    }
    const kind = this.kinds.get(shelf);
    const workId = newId();
    // Odnośniki do tekstów, które już tu są, prowadzą do nich od razu; resztę dopisuje przebieg po ostatnim pliku.
    const text = this.relink(parsed.text, state.library.works);
    const date = dateOf(row, kind, this.plan.fileDates);
    const time = parsed.time ?? (parsed.capture && kind === "journal" && !parsed.date ? capturedOn(row)?.time : undefined);
    const tab = parsed.tab ? tabNamed(tabsOf(entryOf(state.library.shelves, shelf)), parsed.tab) : undefined;
    const made = this.send(row.name, "work.created", {
      workId,
      revisionId: newId(),
      title: parsed.title,
      shelf,
      date,
      text,
      origin: "import",
      source,
      ...(parsed.status ? { status: parsed.status } : {}),
      // Notatki i odłożone fragmenty istnieją tylko w książce; gdzie indziej plik jest zwykłym tekstem.
      ...(parsed.role && parsed.role !== "manuscript" && kind === "book" ? { role: parsed.role } : {}),
      // Karta postaci albo miejsca istnieje tylko w książce. Inne nazwy wchodzą z kartą albo z pliku samej Skryby
      // (notatka, która kartą była); w cudzym pliku `aliases` znaczy co innego i autor nigdzie by ich nie zobaczył.
      ...(parsed.card && kind === "book" ? { card: parsed.card } : {}),
      ...(parsed.aliases?.length && kind === "book" && (parsed.card || parsed.id) ? { aliases: parsed.aliases } : {}),
      ...(time ? { time } : {}),
      ...(parsed.place ? { place: parsed.place } : {}),
      // Zakładka z pliku liczy się, gdy zbiór ma dziś zakładkę o tej nazwie (z tej kopii albo własną autora);
      // nazwa, której zbiór nie zna, niczego nie zakłada: tekst wchodzi bez zakładki.
      ...(tab ? { tab: tab.id } : {}),
    });
    if (!made) return;
    this.created++;
    this.made.add(workId);
    this.shelves.add(shelf);
    if (text !== parsed.text) this.relinked.add(workId);
    if (parsed.id) {
      this.ids.set(parsed.id, workId);
      this.targets.set(parsed.id, workId);
    }
    if (parsed.tags.length > 0 || parsed.synopsis) {
      this.send(`${row.name} (etykiety i streszczenie)`, "work.updated", { workId, ...(parsed.tags.length > 0 ? { tags: parsed.tags } : {}), ...(parsed.synopsis ? { synopsis: parsed.synopsis } : {}) });
    }
    // Osobną zmianą, żeby odmowa jednej nie zabrała drugiej: etykiety i streszczenie nie zależą od celu ani limitu.
    if (parsed.goal || parsed.limit) {
      this.send(`${row.name} (cel i limit)`, "work.updated", { workId, ...(parsed.goal ? { goal: parsed.goal } : {}), ...(parsed.limit ? { limit: parsed.limit } : {}) });
    }
  }

  /**
   * Kolejność rozdziałów i części książek ze spisu oraz ich oś czasu, przepisane na identyfikatory, pod którymi
   * teksty są w tej bibliotece. Dostaje je książka założona przez ten import, a także taka, która nie ma jeszcze
   * własnego konspektu (albo własnej osi) i składa się wyłącznie z tekstów tej kopii (wgrywanie przerwane
   * i podjęte od nowa). Książki, którą autor układał sam albo w której ma inne teksty, import nie przestawia.
   */
  private restoreOutlines(): void {
    if (this.plan.target.mode !== "files") return;
    const library = sync().getState().library;
    const known = new Map([...(this.plan.matched ?? []), ...this.ids]);
    if (known.size === 0) return;
    const ours = new Set(known.values());
    for (const listed of this.plan.manifest?.shelves ?? []) {
      if ((!listed.outline && !listed.timeline) || listed.kind !== "book") continue;
      const fresh = this.fresh.has(listed.name);
      const meta = entryOf(library.shelves, listed.name);
      if (!fresh) {
        const chapters = manuscript(library, listed.name).chapters;
        if (chapters.length === 0 || chapters.some((work) => !ours.has(work.id))) continue;
      }
      if (listed.outline && (fresh || !meta?.outline?.length)) {
        const outline: OutlineItem[] = [];
        for (const item of listed.outline) {
          if (!("work" in item)) outline.push(item);
          else {
            const work = known.get(item.work);
            if (work) outline.push({ work });
          }
        }
        if (outline.some((item) => "work" in item)) this.send(`konspekt zbioru „${listed.name}”`, "shelf.set", { shelf: listed.name, outline });
      }
      // Oś czasu wraca na tych samych zasadach, osobno od konspektu: książka, która ma już własną oś, zostaje przy niej.
      if (listed.timeline && (fresh || !meta?.timeline?.length)) {
        const timeline: TimelineItem[] = [];
        for (const item of listed.timeline) {
          const work = known.get(item.work);
          if (work) timeline.push(item.when ? { work, when: item.when } : { work });
        }
        if (timeline.length > 0) this.send(`oś czasu zbioru „${listed.name}”`, "shelf.set", { shelf: listed.name, timeline });
      }
    }
  }

  /**
   * Treść, w której odnośniki do tekstów kopii prowadzą do tych samych tekstów w tej bibliotece. Wgrany
   * tekst dostaje nowy identyfikator, więc odnośnik z pliku wskazywałby tekst, którego tu nie ma.
   * Odnośnik zostaje, jaki jest, gdy jego cel żyje tu pod dawnym identyfikatorem (kopia wraca do
   * biblioteki, z której wyszła) albo jeszcze nie wszedł: taki czeka na `relinkRest`.
   */
  private relink(text: string, works: Library["works"]): string {
    return relinkText(text, (id) => {
      const here = this.targets.get(id);
      if (here === undefined || here === id) return null;
      const old = entryOf(works, id);
      return old && !old.trashed ? null : here;
    });
  }

  /**
   * Po ostatnim pliku: odnośniki, których cel wszedł później niż tekst z odnośnikiem, i odnośniki w tekstach
   * tej kopii wgranych wcześniej (wgrywanie przerwane i podjęte w nowym oknie). Każda poprawka to zwykła
   * nowa wersja tekstu. Przebieg nie staje przy pełnej kolejce: poprawek jest najwyżej tyle, ile tekstów.
   */
  private async relinkRest(hooks: { progress(progress: ImportProgress): void; stopped(): boolean }): Promise<void> {
    const ours = [...new Set(this.targets.values())];
    for (let index = 0, turn = 0; index < ours.length; index++) {
      const before = entryOf(sync().getState().library.works, ours[index]);
      // Tani test przed czytaniem treści: większość tekstów nie ma żadnego odnośnika.
      if (!before || before.trashed || !before.text.includes(WORK_LINK)) continue;
      const state = sync().getState();
      if (state.pendingCount >= QUEUE_BATCH && state.link === "online" && !this.sluggish) {
        hooks.progress({ done: this.next, total: this.rows.length, waiting: true });
        this.sluggish = !(await drained(QUEUE_BATCH / 2, DRAIN_WAIT_MS, hooks.stopped));
      }
      if (turn++ % 8 === 0) await breathe();
      // Po czekaniu biblioteka mogła się zmienić: liczy się tekst z tej chwili.
      const works = sync().getState().library.works;
      const work = entryOf(works, ours[index]);
      if (!work || work.trashed) continue;
      const text = this.relink(work.text, works);
      if (text === work.text) continue;
      const sent = this.send(`odnośniki w tekście „${work.title || "Bez tytułu"}”`, "work.revised", { workId: work.id, revisionId: newId(), baseRevisionId: work.headRevisionId, text, origin: "import", note: "odnośniki między tekstami po wgraniu plików" });
      if (sent) this.relinked.add(work.id);
    }
  }

  /** Wgrywa pliki od miejsca, w którym skończył poprzedni przebieg. */
  async go(hooks: { progress(progress: ImportProgress): void; stopped(): boolean }): Promise<ImportEnd> {
    // Otwarty edytor zapisuje, co ma: plik z nowszą wersją otwartego tekstu musi trafić na jego bieżącą wersję.
    saveOpenWork();
    if (!this.prepared) {
      this.prepare();
      this.prepared = true;
    }
    this.watchArrivals();
    let end: ImportEnd = "done";
    this.sluggish = false;
    for (let turn = 0; this.next < this.rows.length; turn++) {
      if (hooks.stopped()) {
        end = "stopped";
        break;
      }
      const state = sync().getState();
      if (state.pendingCount < QUEUE_BATCH) this.sluggish = false;
      else {
        if (state.link === "online" && !this.sluggish) {
          hooks.progress({ done: this.next, total: this.rows.length, waiting: true });
          this.sluggish = !(await drained(QUEUE_BATCH / 2, DRAIN_WAIT_MS, hooks.stopped));
          if (hooks.stopped()) {
            end = "stopped";
            break;
          }
        }
        const now = sync().getState();
        if ((this.sluggish || now.link !== "online") && now.pendingCount >= QUEUE_LIMIT) {
          end = "stalled";
          break;
        }
      }
      if (turn % 8 === 0) {
        hooks.progress({ done: this.next, total: this.rows.length, waiting: false });
        await breathe();
      }
      nextMillisecond(this.stamp);
      this.put(this.rows[this.next] as ImportRow);
      this.stamp = Date.now();
      this.next++;
    }
    // Konspekt wraca raz, gdy weszły wszystkie pliki: po części plików części książki stałyby nie tam, gdzie trzeba.
    if (end === "done" && !this.outlined) {
      this.restoreOutlines();
      this.outlined = true;
    }
    // Odnośniki między tekstami też dopiero teraz: wcześniej nie wiadomo, pod jakim identyfikatorem wejdzie ich cel.
    if (end === "done" && !this.linksDone && this.targets.size > 0) {
      this.linksDone = true;
      await this.relinkRest(hooks);
    }
    hooks.progress({ done: this.next, total: this.rows.length, waiting: false });
    return end;
  }
}

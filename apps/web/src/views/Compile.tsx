import { Download, Printer } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  type BookChapter,
  type BookSnapshot,
  type BookSource,
  type CompileOptions,
  DEFAULT_COMPILE,
  type Manuscript,
  type Numbering,
  type ShelfView,
  SCENE_BREAK,
  type Work,
  type WorkStatus,
  bookPages,
  byEntryTime,
  compileHtml,
  compileMarkdown,
  countChars,
  countReaderWords,
  countWords,
  docxFiles,
  docxMedia,
  epubCoverPath,
  epubFiles,
  epubMedia,
  fileBody,
  fold,
  hasReaderText,
  manuscriptDocxFiles,
  markupOf,
  noteLine,
  parseBlocks,
  readerLine,
  readerText,
  snapshotFront,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BookPicturesNote, useBookPictures } from "../components/BookPictures.tsx";
import { Modal } from "../components/ui.tsx";
import { type Forgotten, rememberSkipped, skippedIn } from "../lib/choice.ts";
import { saveFile } from "../lib/download.ts";
import { zip } from "../lib/files.ts";
import { plural, pluralForm } from "../lib/history.ts";
import { formatFullDate, formatMonth, formatNumber, standardPages } from "../lib/meta.ts";
import { Chooser } from "./CompileChoice.tsx";
import { CoverNote, useCoverFile } from "./CompileCover.tsx";

function download(name: string, data: BlobPart, mime: string): void {
  saveFile(name, new Blob([data], { type: mime }));
}

export { zip };

export function fileName(title: string, fallback = "ksiazka"): string {
  return (
    fold(title)
      .replace(/ł/g, "l")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

/**
 * Tytuł, podtytuł i autor zbioru: to, co trafia na stronę tytułową. Książka niesie też swoje strony
 * dodatkowe (dedykację, motto, posłowie, notę o autorze); dziennik i teczka ich nie mają.
 */
function cover(shelf: ShelfView): Omit<BookSource, "chapters"> {
  return {
    title: shelf.name,
    ...(shelf.meta?.subtitle ? { subtitle: shelf.meta.subtitle } : {}),
    ...(shelf.meta?.author ? { author: shelf.meta.author } : {}),
    ...(shelf.kind === "book" ? bookPages(shelf.meta) : {}),
  };
}

/**
 * Pozycja materiału do złożenia: nagłówek części albo tekst, który autor może zostawić poza plikiem.
 * Ta sama lista daje wiersze wyboru w oknie i rozdziały pliku, więc kolejność jest jedna.
 */
export type Piece =
  | { type: "part"; title: string }
  | { type: "text"; id: string; /** Nazwa na liście wyboru. */ label: string; words: number; status?: WorkStatus; chapter: BookChapter };

const NONE: ReadonlySet<string> = new Set();

function textPiece(work: Work, label: string, chapter: BookChapter): Piece {
  return { type: "text", id: work.id, label, words: countReaderWords(work.text), ...(work.status ? { status: work.status } : {}), chapter };
}

/**
 * Rozdziały pliku z pozycji, których autor nie odznaczył. Część, w której nie został żaden tekst,
 * nie trafia do pliku: jej nagłówek ustępuje następnemu.
 */
export function chaptersOf(pieces: readonly Piece[], skip: ReadonlySet<string> = NONE): BookChapter[] {
  const chapters: BookChapter[] = [];
  const dropEmptyPart = () => {
    if (chapters[chapters.length - 1]?.part !== undefined) chapters.pop();
  };
  for (const piece of pieces) {
    if (piece.type === "text") {
      if (!skip.has(piece.id)) chapters.push(piece.chapter);
      continue;
    }
    dropEmptyPart();
    chapters.push({ part: piece.title, title: "", text: "" });
  }
  dropEmptyPart();
  return chapters;
}

/**
 * Rękopis w kolejności konspektu; puste rozdziały (same tytuły z konspektu) są pomijane. Pusty jest też
 * rozdział, w którym są na razie same uwagi na marginesie: do pliku nie trafiłoby z niego nic poza nagłówkiem.
 */
export function bookPieces(book: Manuscript): Piece[] {
  const pieces: Piece[] = [];
  for (const item of book.items) {
    if (item.type === "part") pieces.push({ type: "part", title: item.title });
    else if (hasReaderText(item.work.text)) pieces.push(textPiece(item.work, item.work.title.trim() || "Bez tytułu", { title: item.work.title, text: item.work.text }));
  }
  return pieces;
}

/** Rękopis jako materiał do złożenia, bez rozdziałów, które autor zostawił poza plikiem (`skip`). */
export function bookSource(shelf: ShelfView, book: Manuscript, skip: ReadonlySet<string> = NONE): BookSource {
  return { ...cover(shelf), chapters: chaptersOf(bookPieces(book), skip) };
}

export type JournalGroup = "none" | "month" | "year";

export interface JournalChoice {
  /** Pierwszy i ostatni dzień okresu, RRRR-MM-DD; pusty napis nie ogranicza. */
  from: string;
  to: string;
  /** Miesiące albo lata jako części, z własnym nagłówkiem. */
  group: JournalGroup;
  /** Godzina i miejsce pisania pod datą wpisu. */
  details: boolean;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Wpisy dziennika, które mają datę i treść, od najstarszego. */
export function datedEntries(shelf: ShelfView): Work[] {
  return shelf.works.filter((work) => work.date !== null && hasReaderText(work.text)).sort(byEntryTime);
}

/**
 * Wpisy dziennika z wybranego okresu po kolei, każdy pod swoją datą, z miesiącami albo latami jako częściami.
 * Wpis bez daty nie ma miejsca w tej kolejności, więc do pliku nie trafia. `mixed`: wpisy pochodzą
 * z kilku dzienników (przegląd wspólnego widoku), więc każdy niesie pod datą nazwę swojego.
 */
export function journalPieces(shelf: ShelfView, choice: JournalChoice, mixed = false): Piece[] {
  const pieces: Piece[] = [];
  let group = "";
  for (const work of datedEntries(shelf)) {
    const date = work.date as string;
    if ((choice.from && date < choice.from) || (choice.to && date > choice.to)) continue;
    const key = choice.group === "month" ? date.slice(0, 7) : choice.group === "year" ? date.slice(0, 4) : "";
    if (key !== group) {
      group = key;
      pieces.push({ type: "part", title: choice.group === "month" ? capitalized(formatMonth(date)) : key });
    }
    // Godzina i miejsce idą osobnym polem, nie Markdownem w treści: nazwa miejsca może mieć w sobie gwiazdkę.
    const facts = [mixed ? work.shelf : "", choice.details ? whenAndWhere(work) : ""].filter(Boolean).join(" · ");
    const title = entryHeading(work);
    pieces.push(textPiece(work, title, { title, text: work.text, ...(facts ? { note: facts } : {}) }));
  }
  return pieces;
}

/** Dziennik jako materiał do złożenia, bez wpisów, które autor zostawił poza plikiem (`skip`). */
export function journalSource(shelf: ShelfView, choice: JournalChoice, skip: ReadonlySet<string> = NONE, mixed = false): BookSource {
  return { ...cover(shelf), chapters: chaptersOf(journalPieces(shelf, choice, mixed), skip) };
}

/** Nagłówek wpisu: pełna data, a po niej tytuł, gdy wpis go ma. */
function entryHeading(work: Pick<Work, "date" | "title">): string {
  return [work.date ? formatFullDate(work.date) : "", work.title.trim()].filter(Boolean).join(" – ");
}

/** Godzina i miejsce pisania, tak jak stoją pod datą w nagłówku tekstu. */
function whenAndWhere(work: Pick<Work, "time" | "place">): string {
  return [work.time, work.place?.trim()].filter(Boolean).join(" · ");
}

/** Tyle znaków początku tekstu bez tytułu trafia do spisu treści. */
const INCIPIT = 60;

/**
 * Początek tekstu bez tytułu, jak w spisie treści tomiku: pierwszy wiersz bez znaczników, przycięty
 * na granicy słowa i zakończony wielokropkiem.
 */
export function incipitOf(text: string): string {
  // Pierwszy wiersz, z którego coś zostaje po zdjęciu uwag na marginesie, przypisów i obrazów.
  let row = "";
  for (let from = 0; from <= text.length && !row; ) {
    const stop = text.indexOf("\n", from);
    const end = stop < 0 ? text.length : stop;
    const line = readerLine(text.slice(from, end));
    if (line.trim() !== "" && !SCENE_BREAK.test(line)) row = line;
    from = end + 1;
  }
  const [block] = parseBlocks(row);
  const inlines = block?.type === "heading" ? block.inlines : block?.type === "list" ? block.items[0] : block?.type === "paragraph" || block?.type === "quote" ? block.lines[0] : undefined;
  let line = (inlines ?? []).map((inline) => inline.text).join("").replace(/\s+/g, " ").trim();
  if (line.length > INCIPIT) {
    // Cięcie na ostatniej spacji, która mieści się w limicie; bardzo długie słowo jest cięte w środku.
    const cut = line.slice(0, INCIPIT + 1);
    const space = cut.lastIndexOf(" ");
    line = space >= INCIPIT / 2 ? cut.slice(0, space) : line.slice(0, INCIPIT);
  }
  line = line.replace(/[\s.,;:!?…–—-]+$/u, "");
  return line ? `${line}…` : "";
}

export type CollectionOrder = "title" | "created" | "updated";

/** Teksty teczki, które mają treść, w wybranej kolejności. */
export function collectionPieces(shelf: ShelfView, order: CollectionOrder): Piece[] {
  const works = shelf.works.filter((work) => hasReaderText(work.text));
  // Tekst bez tytułu nie nazywa się „Bez tytułu”: nagłówkiem jest u niego data albo trzy gwiazdki.
  const named = (work: Work) => work.title.trim() || (work.date ? formatFullDate(work.date) : "");
  const byBirth = (a: Work, b: Work) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  works.sort(
    order === "title"
      ? // Liczby w tytułach idą po kolei (2 przed 10), a teksty bez tytułu stoją na końcu, od najstarszego.
        (a, b) => Number(!named(a)) - Number(!named(b)) || named(a).localeCompare(named(b), "pl", { numeric: true }) || byBirth(a, b)
      : order === "created"
        ? byBirth
        : (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
  return works.map((work) => {
    const title = named(work);
    if (title) return textPiece(work, title, { title, text: work.text });
    const incipit = incipitOf(work.text);
    return textPiece(work, incipit ? `[${incipit}]` : "Bez tytułu", { title: "", text: work.text, incipit });
  });
}

/** Teczka jako materiał do złożenia, bez tekstów, które autor zostawił poza plikiem (`skip`). */
export function collectionSource(shelf: ShelfView, order: CollectionOrder, skip: ReadonlySet<string> = NONE): BookSource {
  return { ...cover(shelf), chapters: chaptersOf(collectionPieces(shelf, order), skip) };
}

/**
 * Jeden tekst jako materiał do złożenia. Plik niesie to, co nagłówek tekstu w aplikacji: datę przed
 * tytułem, a pod nią godzinę i miejsce. Bez tytułu i bez daty idzie sama treść, bez nagłówka.
 */
export function workSource(work: Work, text: string, author?: string): BookSource {
  const title = entryHeading(work);
  const facts = whenAndWhere(work);
  return { title: title || "Bez tytułu", ...(author ? { author } : {}), chapters: [{ title, text, headless: true, ...(facts ? { note: facts } : {}) }] };
}

/**
 * Migawka książki jako pozycje do złożenia: tamte rozdziały w tamtej kolejności i pod tamtymi tytułami, każdy
 * z treścią wersji, którą migawka wskazuje (`texts`, według identyfikatora tekstu). Puste są pomijane, jak
 * przy składaniu książki.
 */
export function snapshotPieces(snapshot: BookSnapshot, texts: ReadonlyMap<string, string>): Piece[] {
  const pieces: Piece[] = [];
  for (const item of snapshot.items) {
    if (!("work" in item)) {
      pieces.push({ type: "part", title: item.part });
      continue;
    }
    const text = texts.get(item.work) ?? "";
    if (hasReaderText(text)) pieces.push({ type: "text", id: item.work, label: item.title.trim() || "Bez tytułu", words: countReaderWords(text), chapter: { title: item.title, text } });
  }
  return pieces;
}

/** Co składamy: książkę z konspektu, dziennik z okresu, teczkę, jeden tekst albo migawkę książki. */
export type CompileTarget =
  | { kind: "book"; shelf: ShelfView; book: Manuscript }
  | {
      kind: "journal";
      shelf: ShelfView;
      /** Okres, od którego okno zaczyna, zamiast całego dziennika: przegląd miesiąca albo roku składa swój okres. */
      period?: { from: string; to: string; group?: JournalGroup };
      /** `shelf` zbiera wpisy kilku dzienników: każdy wpis dostaje pod datą nazwę swojego. */
      mixed?: boolean;
    }
  | { kind: "collection"; shelf: ShelfView }
  | { kind: "work"; work: Work; /** Treść z edytora: może być nowsza niż w bibliotece. */ text: string; author?: string }
  /** Migawka książki; `texts` to treść wskazanych przez nią wersji, pobrana z historii (`useSnapshotTexts`). */
  | { kind: "snapshot"; shelf: ShelfView; snapshot: BookSnapshot; texts: ReadonlyMap<string, string> };

const NUMBERING: { value: Numbering; label: string }[] = [
  { value: "arabic", label: "Rozdział 1, Rozdział 2…" },
  { value: "roman", label: "I, II, III…" },
  { value: "none", label: "Same tytuły" },
];

const GROUPS: { value: JournalGroup; label: string }[] = [
  { value: "none", label: "Bez podziału" },
  { value: "month", label: "Miesiące jako części" },
  { value: "year", label: "Lata jako części" },
];

const ORDERS: { value: CollectionOrder; label: string }[] = [
  { value: "title", label: "Według tytułu" },
  { value: "created", label: "Od najstarszego" },
  { value: "updated", label: "Od ostatnio zmienianego" },
];

/** Napisy okna zależne od tego, co się składa. */
const COPY = {
  book: {
    title: "Złóż książkę",
    description: "Rozdziały w kolejności z konspektu trafiają do jednego pliku. Notatki, odłożone fragmenty i puste rozdziały są pomijane.",
    unit: ["rozdział", "rozdziały", "rozdziałów"],
    of: ["rozdziału", "rozdziałów"],
    choice: "Rozdziały w pliku",
    pages: "Każdy rozdział od nowej strony",
    fresh: ", każdy rozdział od nowej strony",
    heading: "Nagłówki rozdziałów",
    empty: "Nie ma czego składać: żaden rozdział nie ma jeszcze treści.",
    unpicked: "Żaden rozdział nie jest zaznaczony. Zaznacz na liście choć jeden, żeby złożyć plik.",
    preview: "Podgląd książki",
  },
  journal: {
    title: "Złóż dziennik",
    description: "Wpisy z wybranego okresu trafiają do jednego pliku, od najstarszego. Wpisy bez daty i puste są pomijane.",
    unit: ["wpis", "wpisy", "wpisów"],
    of: ["wpisu", "wpisów"],
    choice: "Wpisy w pliku",
    pages: "Każdy wpis od nowej strony",
    fresh: ", każdy wpis od nowej strony",
    heading: "",
    empty: "Nie ma czego składać: w tym okresie nie ma wpisów z datą i treścią.",
    unpicked: "Żaden wpis nie jest zaznaczony. Zaznacz na liście choć jeden, żeby złożyć plik.",
    preview: "Podgląd dziennika",
  },
  collection: {
    title: "Złóż teczkę",
    description: "Teksty z teczki trafiają do jednego pliku w wybranej kolejności. Puste teksty są pomijane.",
    unit: ["tekst", "teksty", "tekstów"],
    of: ["tekstu", "tekstów"],
    choice: "Teksty w pliku",
    pages: "Każdy tekst od nowej strony",
    fresh: ", każdy tekst od nowej strony",
    heading: "Nagłówki tekstów",
    empty: "Nie ma czego składać: żaden tekst w tej teczce nie ma jeszcze treści.",
    unpicked: "Żaden tekst nie jest zaznaczony. Zaznacz na liście choć jeden, żeby złożyć plik.",
    preview: "Podgląd teczki",
  },
  work: {
    title: "Pobierz tekst",
    description: "Ten tekst jako plik do czytania, druku albo wysłania dalej.",
    unit: ["tekst", "teksty", "tekstów"],
    of: ["tekstu", "tekstów"],
    choice: "",
    pages: "",
    fresh: "",
    heading: "",
    empty: "Ten tekst jest pusty: nie ma czego pobrać.",
    unpicked: "",
    preview: "Podgląd tekstu",
  },
  snapshot: {
    title: "Złóż migawkę",
    description:
      "Książka taka, jaka była w chwili migawki: tamte wersje rozdziałów, w tamtej kolejności, pod tamtymi tytułami, z ówczesną stroną tytułową, stronami dodatkowymi i okładką. Puste rozdziały są pomijane.",
    unit: ["rozdział", "rozdziały", "rozdziałów"],
    of: ["rozdziału", "rozdziałów"],
    choice: "Rozdziały w pliku",
    pages: "Każdy rozdział od nowej strony",
    fresh: ", każdy rozdział od nowej strony",
    heading: "Nagłówki rozdziałów",
    empty: "Nie ma czego składać: w tej migawce nie ma rozdziału z treścią.",
    unpicked: "Żaden rozdział nie jest zaznaczony. Zaznacz na liście choć jeden, żeby złożyć plik.",
    preview: "Podgląd migawki",
  },
} as const;

/**
 * Numer strony w wydruku stawia sam dokument, w polu marginesu strony. Umie to Chromium (Chrome, Edge); w innej
 * przeglądarce numerów z dokumentu nie ma, a to, co dopisuje jej okno drukowania, jest poza zasięgiem aplikacji.
 */
const PRINT_NOTE = "Numery stron mają plik Worda i wydruk: w wydruku stawiają je Chrome i Edge, a w innych przeglądarkach o nagłówku i stopce decyduje okno drukowania.";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Objętość tak, jak liczą ją wydawnictwa i konkursy: znaki ze spacjami i strony znormalizowane po 1800 znaków.
 * Ułamek strony odmienia się inaczej niż liczba całkowita: „2,5 strony”, ale „5 stron”.
 */
export function volumeOf(chars: number): string {
  const signs = `${formatNumber(chars)} ${pluralForm(chars, "znak", "znaki", "znaków")} ze spacjami`;
  const pages = standardPages(chars);
  if (pages === null) return signs;
  const unit = Number.isInteger(pages) ? pluralForm(pages, "strona znormalizowana", "strony znormalizowane", "stron znormalizowanych") : "strony znormalizowanej";
  return `${signs}, czyli ${formatNumber(pages)} ${unit}`;
}

/** Ustawienia, od których zaczyna okno: dziennik i teczka nie numerują tekstów, a wpisy idą jeden pod drugim. */
function initialOptions(kind: CompileTarget["kind"]): CompileOptions {
  if (kind === "book" || kind === "snapshot") return DEFAULT_COMPILE;
  if (kind === "work") return { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" };
  return { ...DEFAULT_COMPILE, numbering: "none", pageBreaks: kind === "collection" };
}

/** Składanie w jeden plik: kilka ustawień, wybór tekstów, podgląd i pobranie. */
export function CompileDialog({ target, onClose }: { target: CompileTarget; onClose(): void }) {
  const kind = target.kind;
  const copy = COPY[kind];
  const [options, setOptions] = useState<CompileOptions>(() => initialOptions(kind));
  const [order, setOrder] = useState<CollectionOrder>("title");
  const entries = useMemo(() => (target.kind === "journal" ? datedEntries(target.shelf) : []), [target]);
  const [journal, setJournal] = useState<JournalChoice>(() => {
    const period = target.kind === "journal" ? target.period : undefined;
    return {
      from: period?.from ?? entries[0]?.date ?? "",
      to: period?.to ?? entries[entries.length - 1]?.date ?? "",
      group: period?.group ?? "none",
      details: entries.some((work) => work.time || work.place),
    };
  });
  // Wybór tekstów jest pamiętany pod nazwą zbioru, więc dwa cele mają tylko chwilowy. Migawka: to, co autor
  // odznaczy w niej, nie staje się wyborem dla książki. Wspólny zbiór z przeglądu wszystkich dzienników nie
  // istnieje w bibliotece, a wybór zapamiętany pod jego umowną nazwą trafiłby do zbioru, który naprawdę się
  // tak nazywa.
  const shelf = target.kind === "work" || target.kind === "snapshot" || (target.kind === "journal" && target.mixed) ? null : target.shelf;
  // To, co autor odznaczył poprzednim razem w tym zbiorze, zostaje odznaczone; nowe teksty wchodzą do pliku same.
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set(shelf ? skippedIn(shelf.name) : []));
  const [forgotten, setForgotten] = useState<Forgotten | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // Okładkę ma tylko książka i tylko jej plik EPUB; migawka niesie tę, którą książka miała w tamtej chwili.
  const bookCover = target.kind === "book" ? (target.shelf.meta?.cover ?? null) : target.kind === "snapshot" ? (target.snapshot.cover ?? null) : null;
  const coverFile = useCoverFile(bookCover);

  const pieces = useMemo(() => {
    switch (target.kind) {
      case "book":
        return bookPieces(target.book);
      case "journal":
        return journalPieces(target.shelf, journal, target.mixed);
      case "collection":
        return collectionPieces(target.shelf, order);
      case "work":
        return [];
      case "snapshot":
        return snapshotPieces(target.snapshot, target.texts);
    }
  }, [target, journal, order]);
  const source = useMemo(
    () =>
      target.kind === "work"
        ? workSource(target.work, target.text, target.author)
        : { ...(target.kind === "snapshot" ? snapshotFront(target.snapshot) : cover(target.shelf)), chapters: chaptersOf(pieces, skipped) },
    [target, pieces, skipped],
  );
  // Obrazy z tekstów: pliki do pobrania niosą je w sobie, a podgląd pokazuje te same pliki z pamięci.
  const pictures = useBookPictures(source);
  const html = useMemo(() => compileHtml(pictures.preview.source, options, pictures.preview.addresses), [pictures.preview, options]);
  /** Teksty, które mogą trafić do pliku, i te z nich, które autor zostawił zaznaczone. */
  const listed = useMemo(() => pieces.filter((piece) => piece.type === "text"), [pieces]);
  const picked = useMemo(() => listed.filter((piece) => !skipped.has(piece.id)), [listed, skipped]);
  const count = target.kind === "work" ? Number(hasReaderText(target.text)) : picked.length;
  // Słowa, znaki i uwagi tego, co naprawdę idzie do pliku: uwagi na marginesie zostają w edytorze, więc się tu nie liczą.
  // Znaki (objętość maszynopisu) obejmują też strony dodatkowe książki, bez nagłówków, tak jak w stopce edytora.
  // Przypisy, które do pliku nie trafią tak, jak autor zamierzał, są policzone osobno: edytor je pokazuje,
  // ale plik idzie często do kogoś innego, więc okno mówi o nich jeszcze raz.
  const { words, chars, notes, loose, dropped } = useMemo(() => {
    const sum = { words: 0, chars: 0, notes: 0, loose: 0, dropped: 0 };
    const add = (text: string, chapter: boolean) => {
      const read = readerText(text);
      if (chapter) sum.words += countWords(read);
      sum.chars += countChars(read);
      const markup = markupOf(text);
      sum.notes += markup.notes.length;
      sum.loose += markup.refs.filter((ref) => ref.state !== "ok").length;
      sum.dropped += markup.defs.filter((def) => def.state !== "ok").length;
    };
    for (const chapter of source.chapters) if (chapter.part === undefined) add(chapter.text, true);
    for (const page of [source.dedication, source.motto, source.mottoSource, source.afterword, source.aboutAuthor]) if (page) add(page, false);
    return sum;
  }, [source]);
  const name =
    target.kind === "work"
      ? fileName(source.title, "tekst")
      : target.kind === "snapshot"
        ? // Plik migawki nosi jej nazwę obok tytułu książki: inaczej nadpisałby na dysku plik złożony z bieżącego rękopisu.
          fileName(`${source.title} ${target.snapshot.name}`, "migawka")
        : fileName(target.shelf.name, kind === "book" ? "ksiazka" : kind === "journal" ? "dziennik" : "teczka");
  const set = (patch: Partial<CompileOptions>) => setOptions((current) => ({ ...current, ...patch }));
  const choose = (next: ReadonlySet<string>) => {
    setSkipped(next);
    if (!shelf) return;
    // Wybór dotyczy tekstów, które zbiór nadal ma: wyrzucone i przeniesione gdzie indziej nie zajmują pamięci.
    const here = new Set(shelf.works.map((work) => work.id));
    setForgotten(rememberSkipped(shelf.name, [...next].filter((id) => here.has(id))));
  };
  // Pojedynczy tekst w Markdownie to jego źródło, znak w znak (złożony plik zgubiłby np. odsyłacze),
  // pod tym samym nagłówkiem co w pozostałych plikach. Wcięcie pierwszego wiersza zostaje.
  const markdown = () => {
    if (target.kind !== "work") return compileMarkdown(source, options);
    const [chapter] = source.chapters;
    return `${[chapter?.title ? `# ${chapter.title}` : "", chapter?.note ? noteLine(chapter.note) : "", fileBody(target.text)].filter(Boolean).join("\n\n")}\n`;
  };
  /** EPUB: pliki tekstowe z rdzenia, a obok nich obrazy z tekstów i obraz okładki, jeśli książka ją ma i dał się wczytać. */
  const epub = async () => {
    const image = bookCover ? await coverFile.image() : null;
    const files: Record<string, string | Uint8Array> = epubFiles(pictures.source, options, {
      id: crypto.randomUUID(),
      modified: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
      ...(bookCover && image ? { cover: bookCover } : {}),
    });
    if (bookCover && image) files[epubCoverPath(bookCover)] = image;
    download(`${name}.epub`, zip({ ...files, ...epubMedia(pictures.source, options) }), "application/epub+zip");
  };
  const counted = picked.length === listed.length ? `${count} ${pluralForm(count, copy.unit[0], copy.unit[1], copy.unit[2])}` : `${count} z ${listed.length} ${pluralForm(listed.length, copy.of[0], copy.of[1], copy.of[1])}`;

  return (
    <Modal wide title={copy.title} description={copy.description} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {kind === "journal" && (
            <>
              <div className="flex items-center justify-between gap-3 text-sm">
                <Label htmlFor="compile-from" className="font-normal">
                  Od dnia
                </Label>
                <Input id="compile-from" type="date" className="w-40" value={journal.from} max={journal.to || undefined} onChange={(e) => setJournal((current) => ({ ...current, from: e.target.value }))} />
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                <Label htmlFor="compile-to" className="font-normal">
                  Do dnia
                </Label>
                <Input id="compile-to" type="date" className="w-40" value={journal.to} min={journal.from || undefined} onChange={(e) => setJournal((current) => ({ ...current, to: e.target.value }))} />
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                <Label htmlFor="compile-group" className="font-normal">
                  Podział
                </Label>
                <Select value={journal.group} onValueChange={(group) => setJournal((current) => ({ ...current, group: group as JournalGroup }))}>
                  <SelectTrigger id="compile-group" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GROUPS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center justify-between gap-3 text-sm">
                Godzina i miejsce pod datą
                <Switch checked={journal.details} onCheckedChange={(details) => setJournal((current) => ({ ...current, details }))} />
              </label>
            </>
          )}
          {kind === "collection" && (
            <div className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
              {/* Obok szerokiej listy etykieta łamie się na telefonie na dwa wiersze: bez własnej interlinii stykają się. */}
              <Label htmlFor="compile-order" className="font-normal leading-snug">
                Kolejność tekstów
              </Label>
              <Select value={order} onValueChange={(value) => setOrder(value as CollectionOrder)}>
                <SelectTrigger id="compile-order" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ORDERS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {kind !== "work" && (
            <>
              <label className="flex items-center justify-between gap-3 text-sm">
                Strona tytułowa
                <Switch checked={options.titlePage} onCheckedChange={(titlePage) => set({ titlePage })} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                Spis treści
                <Switch checked={options.toc} onCheckedChange={(toc) => set({ toc })} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                {copy.pages}
                <Switch checked={options.pageBreaks} onCheckedChange={(pageBreaks) => set({ pageBreaks })} />
              </label>
            </>
          )}
          <label className="flex items-center justify-between gap-3 text-sm" title="U dołu strony w pliku Worda i w wydruku. Strona tytułowa, dedykacja i motto liczą się, ale numeru nie mają.">
            Numery stron
            <Switch checked={options.pageNumbers} onCheckedChange={(pageNumbers) => set({ pageNumbers })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm" title="Cudzysłowy „ ”, myślniki zamiast łączników, wielokropek i twarda spacja po „w”, „z”, „i”. Tekst w bibliotece się nie zmienia.">
            Polska typografia
            <Switch checked={options.typography} onCheckedChange={(typography) => set({ typography })} />
          </label>
          <div className="flex items-center justify-between gap-3 text-sm">
            <Label htmlFor="scene-break" className="font-normal">
              Przerwa między scenami
            </Label>
            <Input id="scene-break" className="w-24 text-center" value={options.sceneBreak} onChange={(e) => set({ sceneBreak: e.target.value })} maxLength={12} />
          </div>
          {copy.heading && (
            <div className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
              <Label htmlFor="numbering" className="font-normal leading-snug">
                {copy.heading}
              </Label>
              <Select value={options.numbering} onValueChange={(numbering) => set({ numbering: numbering as Numbering })}>
                <SelectTrigger id="numbering" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NUMBERING.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {listed.length > 0 && <Chooser title={copy.choice} pieces={pieces} skipped={skipped} forgotten={forgotten} onChange={choose} />}

        <div className="flex flex-col gap-1.5">
          <p className="label">
            Podgląd{kind !== "work" && ` · ${counted}`} · {formatNumber(words)} {pluralForm(words, "słowo", "słowa", "słów")}
            {pictures.count > 0 && ` · ${plural(pictures.count, "obraz", "obrazy", "obrazów")}`}
          </p>
          <iframe ref={frame} title={copy.preview} sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-72 w-full rounded-lg border bg-white sm:h-80" />
          {notes > 0 && count > 0 && (
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="compile-notes">
              {plural(notes, "uwaga", "uwagi", "uwag")} na marginesie {pluralForm(notes, "zostaje", "zostają", "zostaje")} w edytorze: do pliku {pluralForm(notes, "nie trafia", "nie trafiają", "nie trafia")} i nie {pluralForm(notes, "liczy", "liczą", "liczy")} się do słów.
            </p>
          )}
          {(loose > 0 || dropped > 0) && count > 0 && (
            <p className="text-xs leading-relaxed text-warn" data-testid="compile-footnotes">
              Przypisy do sprawdzenia:{" "}
              {[
                loose > 0
                  ? `${plural(loose, "odsyłacz", "odsyłacze", "odsyłaczy")} ${pluralForm(loose, "zostaje", "zostają", "zostaje")} w pliku dosłownie, w nawiasie kwadratowym, bo ${pluralForm(loose, "nie ma", "nie mają", "nie ma")} treści przypisu albo ${pluralForm(loose, "stoi", "stoją", "stoi")} w treści innego przypisu`
                  : null,
                dropped > 0 ? `${plural(dropped, "przypis", "przypisy", "przypisów")} ${pluralForm(dropped, "nie trafia", "nie trafiają", "nie trafia")} do pliku, bo nie prowadzi do ${pluralForm(dropped, "niego", "nich", "nich")} żaden odsyłacz albo etykietę ma już inny przypis` : null,
              ]
                .filter(Boolean)
                .join("; ")}
              . Edytor pokazuje te miejsca.
            </p>
          )}
          {count > 0 && <BookPicturesNote pictures={pictures} />}
        </div>

        {count === 0 ? (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="status">
            {listed.length > 0 ? copy.unpicked : notes > 0 && kind === "work" ? "W tym tekście są same uwagi na marginesie, a one do pliku nie trafiają." : copy.empty}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="label">Pobierz</p>
            <div className="flex flex-wrap gap-2">
              {/* Pliki, które niosą obrazy, czekają, aż obrazy się wczytają: inaczej wyszłyby z samymi opisami. */}
              <Button disabled={pictures.loading} onClick={() => void epub()}>
                <Download data-icon="inline-start" /> EPUB
              </Button>
              <Button variant="outline" disabled={pictures.loading} onClick={() => download(`${name}.docx`, zip({ ...docxFiles(pictures.source, options), ...docxMedia(pictures.source, options) }), DOCX_MIME)}>
                <Download data-icon="inline-start" /> Word (DOCX)
              </Button>
              <Button variant="outline" disabled={pictures.loading} onClick={() => download(`${name}-maszynopis.docx`, zip({ ...manuscriptDocxFiles(pictures.source, options), ...docxMedia(pictures.source, options) }), DOCX_MIME)}>
                <Download data-icon="inline-start" /> Maszynopis (DOCX)
              </Button>
              <Button variant="outline" disabled={pictures.loading} onClick={() => frame.current?.contentWindow?.print()}>
                <Printer data-icon="inline-start" /> Drukuj / PDF
              </Button>
              <Button variant="outline" onClick={() => download(`${name}.md`, markdown(), "text/markdown;charset=utf-8")}>
                <Download data-icon="inline-start" /> Markdown
              </Button>
              {/* Pobrana strona jest jednym plikiem, więc obrazy jadą w niej samej; podgląd ma je pod adresami z pamięci. */}
              <Button variant="outline" disabled={pictures.loading} onClick={() => download(`${name}.html`, compileHtml(pictures.source, options), "text/html;charset=utf-8")}>
                <Download data-icon="inline-start" /> HTML
              </Button>
            </div>
            <div className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <p>
                EPUB otworzysz w czytniku, DOCX wyślesz redaktorowi lub wydawnictwu, a „Drukuj / PDF” pozwala zapisać plik PDF z okna drukowania.
                {kind === "work" && ` Markdown to tekst dokładnie tak, jak jest zapisany, bez poprawek typograficznych${notes > 0 ? " i razem z uwagami na marginesie" : ""}.`}
                {pictures.count > 0 && " Plik Markdown nie niesie obrazów: zostaje w nim znacznik obrazu, który rozumie tylko Skryba."}
              </p>
              <p>
                Maszynopis to plik Worda w układzie, o który proszą wydawnictwa i konkursy: pismo maszynowe, podwójny odstęp, szerokie marginesy{copy.fresh}, a u góry strony {source.author ? "autor, tytuł i numer" : "tytuł i numer"}. Objętość: {volumeOf(chars)}.
              </p>
              <p>{PRINT_NOTE}</p>
              {(kind === "book" || kind === "snapshot") && <CoverNote file={coverFile} />}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

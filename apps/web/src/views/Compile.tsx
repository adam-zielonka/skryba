import { Download, Printer } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  type BookSource,
  type CompileOptions,
  DEFAULT_COMPILE,
  type Manuscript,
  type Numbering,
  type ShelfView,
  SCENE_BREAK,
  type Work,
  byEntryTime,
  compileHtml,
  compileMarkdown,
  countWords,
  docxFiles,
  epubFiles,
  fileBody,
  fold,
  noteLine,
  parseBlocks,
  wordsOf,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Modal } from "../components/ui.tsx";
import { saveFile } from "../lib/download.ts";
import { zip } from "../lib/files.ts";
import { pluralForm } from "../lib/history.ts";
import { formatFullDate, formatMonth, formatNumber } from "../lib/meta.ts";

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

/** Tytuł, podtytuł i autor zbioru: to, co trafia na stronę tytułową. */
function cover(shelf: ShelfView): Pick<BookSource, "title" | "subtitle" | "author"> {
  return {
    title: shelf.name,
    ...(shelf.meta?.subtitle ? { subtitle: shelf.meta.subtitle } : {}),
    ...(shelf.meta?.author ? { author: shelf.meta.author } : {}),
  };
}

/** Rękopis jako materiał do złożenia; puste rozdziały (same tytuły z konspektu) są pomijane. */
export function bookSource(shelf: ShelfView, book: Manuscript, onlyDone: boolean): BookSource {
  const chapters: BookSource["chapters"] = [];
  for (const item of book.items) {
    if (item.type === "part") chapters.push({ part: item.title, title: "", text: "" });
    else if (item.work.text.trim() && (!onlyDone || item.work.status === "done")) chapters.push({ title: item.work.title, text: item.work.text });
  }
  // Część, w której nie został żaden rozdział, nie trafia do książki.
  const kept = chapters.filter((chapter, index) => chapter.part === undefined || (chapters[index + 1] !== undefined && chapters[index + 1]?.part === undefined));
  return { ...cover(shelf), chapters: kept };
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
  return shelf.works.filter((work) => work.date !== null && work.text.trim() !== "").sort(byEntryTime);
}

/**
 * Dziennik jako materiał do złożenia: wpisy z wybranego okresu po kolei, każdy pod swoją datą.
 * Wpis bez daty nie ma miejsca w tej kolejności, więc do pliku nie trafia.
 */
export function journalSource(shelf: ShelfView, choice: JournalChoice): BookSource {
  const chapters: BookSource["chapters"] = [];
  let group = "";
  for (const work of datedEntries(shelf)) {
    const date = work.date as string;
    if ((choice.from && date < choice.from) || (choice.to && date > choice.to)) continue;
    const key = choice.group === "month" ? date.slice(0, 7) : choice.group === "year" ? date.slice(0, 4) : "";
    if (key !== group) {
      group = key;
      chapters.push({ part: choice.group === "month" ? capitalized(formatMonth(date)) : key, title: "", text: "" });
    }
    // Godzina i miejsce idą osobnym polem, nie Markdownem w treści: nazwa miejsca może mieć w sobie gwiazdkę.
    const facts = choice.details ? whenAndWhere(work) : "";
    chapters.push({ title: entryHeading(work), text: work.text, ...(facts ? { note: facts } : {}) });
  }
  return { ...cover(shelf), chapters };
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
  const row = text.split("\n").find((line) => line.trim() !== "" && !SCENE_BREAK.test(line)) ?? "";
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

/** Teczka jako materiał do złożenia: teksty z treścią w wybranej kolejności. */
export function collectionSource(shelf: ShelfView, order: CollectionOrder, onlyDone: boolean): BookSource {
  const works = shelf.works.filter((work) => work.text.trim() !== "" && (!onlyDone || work.status === "done"));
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
  return { ...cover(shelf), chapters: works.map((work) => (named(work) ? { title: named(work), text: work.text } : { title: "", text: work.text, incipit: incipitOf(work.text) })) };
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

/** Co składamy: książkę z konspektu, dziennik z okresu, teczkę albo jeden tekst. */
export type CompileTarget =
  | { kind: "book"; shelf: ShelfView; book: Manuscript }
  | { kind: "journal"; shelf: ShelfView }
  | { kind: "collection"; shelf: ShelfView }
  | { kind: "work"; work: Work; /** Treść z edytora: może być nowsza niż w bibliotece. */ text: string; author?: string };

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
    done: "Tylko rozdziały oznaczone „Gotowe”",
    pages: "Każdy rozdział od nowej strony",
    heading: "Nagłówki rozdziałów",
    empty: "Nie ma czego składać: żaden rozdział nie spełnia warunków.",
    preview: "Podgląd książki",
  },
  journal: {
    title: "Złóż dziennik",
    description: "Wpisy z wybranego okresu trafiają do jednego pliku, od najstarszego. Wpisy bez daty i puste są pomijane.",
    unit: ["wpis", "wpisy", "wpisów"],
    done: "",
    pages: "Każdy wpis od nowej strony",
    heading: "",
    empty: "Nie ma czego składać: w tym okresie nie ma wpisów z datą i treścią.",
    preview: "Podgląd dziennika",
  },
  collection: {
    title: "Złóż teczkę",
    description: "Teksty z teczki trafiają do jednego pliku w wybranej kolejności. Puste teksty są pomijane.",
    unit: ["tekst", "teksty", "tekstów"],
    done: "Tylko teksty oznaczone „Gotowe”",
    pages: "Każdy tekst od nowej strony",
    heading: "Nagłówki tekstów",
    empty: "Nie ma czego składać: żaden tekst nie spełnia warunków.",
    preview: "Podgląd teczki",
  },
  work: {
    title: "Pobierz tekst",
    description: "Ten tekst jako plik do czytania, druku albo wysłania dalej.",
    unit: ["tekst", "teksty", "tekstów"],
    done: "",
    pages: "",
    heading: "",
    empty: "Ten tekst jest pusty: nie ma czego pobrać.",
    preview: "Podgląd tekstu",
  },
} as const;

/** Ustawienia, od których zaczyna okno: dziennik i teczka nie numerują tekstów, a wpisy idą jeden pod drugim. */
function initialOptions(kind: CompileTarget["kind"]): CompileOptions {
  if (kind === "book") return DEFAULT_COMPILE;
  if (kind === "work") return { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" };
  return { ...DEFAULT_COMPILE, numbering: "none", pageBreaks: kind === "collection" };
}

/** Składanie w jeden plik: kilka ustawień, podgląd i pobranie. */
export function CompileDialog({ target, onClose }: { target: CompileTarget; onClose(): void }) {
  const kind = target.kind;
  const copy = COPY[kind];
  const [options, setOptions] = useState<CompileOptions>(() => initialOptions(kind));
  const [onlyDone, setOnlyDone] = useState(false);
  const [order, setOrder] = useState<CollectionOrder>("title");
  const entries = useMemo(() => (target.kind === "journal" ? datedEntries(target.shelf) : []), [target]);
  const [journal, setJournal] = useState<JournalChoice>(() => ({
    from: entries[0]?.date ?? "",
    to: entries[entries.length - 1]?.date ?? "",
    group: "none",
    details: entries.some((work) => work.time || work.place),
  }));
  const frame = useRef<HTMLIFrameElement>(null);

  const source = useMemo(() => {
    switch (target.kind) {
      case "book":
        return bookSource(target.shelf, target.book, onlyDone);
      case "journal":
        return journalSource(target.shelf, journal);
      case "collection":
        return collectionSource(target.shelf, order, onlyDone);
      case "work":
        return workSource(target.work, target.text, target.author);
    }
  }, [target, onlyDone, journal, order]);
  const html = useMemo(() => compileHtml(source, options), [source, options]);
  const texts = source.chapters.filter((chapter) => chapter.part === undefined);
  const count = texts.filter((chapter) => chapter.text.trim() !== "").length;
  const words = useMemo(() => {
    if (target.kind === "book") return target.book.chapters.filter((w) => w.text.trim() && (!onlyDone || w.status === "done")).reduce((sum, w) => sum + wordsOf(w), 0);
    return texts.reduce((sum, chapter) => sum + countWords(chapter.text), 0);
  }, [target, onlyDone, texts]);
  const name = target.kind === "work" ? fileName(source.title, "tekst") : fileName(target.shelf.name, kind === "book" ? "ksiazka" : kind === "journal" ? "dziennik" : "teczka");
  const set = (patch: Partial<CompileOptions>) => setOptions((current) => ({ ...current, ...patch }));
  // Pojedynczy tekst w Markdownie to jego źródło, znak w znak (złożony plik zgubiłby np. odsyłacze),
  // pod tym samym nagłówkiem co w pozostałych plikach. Wcięcie pierwszego wiersza zostaje.
  const markdown = () => {
    if (target.kind !== "work") return compileMarkdown(source, options);
    const [chapter] = source.chapters;
    return `${[chapter?.title ? `# ${chapter.title}` : "", chapter?.note ? noteLine(chapter.note) : "", fileBody(target.text)].filter(Boolean).join("\n\n")}\n`;
  };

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
          {copy.done && (
            <label className="flex items-center justify-between gap-3 text-sm">
              {copy.done}
              <Switch checked={onlyDone} onCheckedChange={setOnlyDone} />
            </label>
          )}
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

        <div className="flex flex-col gap-1.5">
          <p className="label">
            Podgląd{kind !== "work" && ` · ${count} ${pluralForm(count, copy.unit[0], copy.unit[1], copy.unit[2])}`} · {formatNumber(words)} {pluralForm(words, "słowo", "słowa", "słów")}
          </p>
          <iframe ref={frame} title={copy.preview} sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-72 w-full rounded-lg border bg-white sm:h-80" />
        </div>

        {count === 0 ? (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{copy.empty}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="label">Pobierz</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => download(`${name}.epub`, zip(epubFiles(source, options, { id: crypto.randomUUID(), modified: new Date().toISOString().replace(/\.\d+Z$/, "Z") })), "application/epub+zip")}>
                <Download data-icon="inline-start" /> EPUB
              </Button>
              <Button variant="outline" onClick={() => download(`${name}.docx`, zip(docxFiles(source, options)), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}>
                <Download data-icon="inline-start" /> Word (DOCX)
              </Button>
              <Button variant="outline" onClick={() => frame.current?.contentWindow?.print()}>
                <Printer data-icon="inline-start" /> Drukuj / PDF
              </Button>
              <Button variant="outline" onClick={() => download(`${name}.md`, markdown(), "text/markdown;charset=utf-8")}>
                <Download data-icon="inline-start" /> Markdown
              </Button>
              <Button variant="outline" onClick={() => download(`${name}.html`, html, "text/html;charset=utf-8")}>
                <Download data-icon="inline-start" /> HTML
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              EPUB otworzysz w czytniku, DOCX wyślesz redaktorowi lub wydawnictwu, a „Drukuj / PDF” pozwala zapisać plik PDF z okna drukowania.
              {kind === "work" && " Markdown to tekst dokładnie tak, jak jest zapisany, bez poprawek typograficznych."}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}

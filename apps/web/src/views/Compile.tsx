import { Download, Printer } from "lucide-react";
import { strToU8, zipSync } from "fflate";
import { useMemo, useRef, useState } from "react";
import {
  type BookSource,
  type CompileOptions,
  DEFAULT_COMPILE,
  type Manuscript,
  type Numbering,
  type ShelfView,
  compileHtml,
  compileMarkdown,
  docxFiles,
  epubFiles,
  fold,
  wordsOf,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Modal } from "../components/ui.tsx";
import { plural } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";

function download(name: string, data: BlobPart, mime: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Archiwum zip z plików tekstowych; `mimetype` (EPUB) trafia pierwszy i bez kompresji. */
export function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [path, content] of Object.entries(files)) entries[path] = [strToU8(content), { level: path === "mimetype" ? 0 : 6 }];
  return new Uint8Array(zipSync(entries));
}

export function fileName(title: string): string {
  return (
    fold(title)
      .replace(/ł/g, "l")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "ksiazka"
  );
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
  return {
    title: shelf.name,
    ...(shelf.meta?.subtitle ? { subtitle: shelf.meta.subtitle } : {}),
    ...(shelf.meta?.author ? { author: shelf.meta.author } : {}),
    chapters: kept,
  };
}

const NUMBERING: { value: Numbering; label: string }[] = [
  { value: "arabic", label: "Rozdział 1, Rozdział 2…" },
  { value: "roman", label: "I, II, III…" },
  { value: "none", label: "Same tytuły" },
];

/** Składanie książki w jeden plik: kilka ustawień, podgląd i pobranie. */
export function CompileDialog({ shelf, book, onClose }: { shelf: ShelfView; book: Manuscript; onClose(): void }) {
  const [options, setOptions] = useState<CompileOptions>(DEFAULT_COMPILE);
  const [onlyDone, setOnlyDone] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const source = useMemo(() => bookSource(shelf, book, onlyDone), [shelf, book, onlyDone]);
  const html = useMemo(() => compileHtml(source, options), [source, options]);
  const count = source.chapters.filter((c) => c.part === undefined).length;
  const words = useMemo(() => book.chapters.filter((w) => w.text.trim() && (!onlyDone || w.status === "done")).reduce((sum, w) => sum + wordsOf(w), 0), [book, onlyDone]);
  const name = fileName(shelf.name);
  const set = (patch: Partial<CompileOptions>) => setOptions((current) => ({ ...current, ...patch }));

  return (
    <Modal wide title="Złóż książkę" description="Rozdziały w kolejności z konspektu trafiają do jednego pliku. Notatki, odłożone fragmenty i puste rozdziały są pomijane." onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <label className="flex items-center justify-between gap-3 text-sm">
            Strona tytułowa
            <Switch checked={options.titlePage} onCheckedChange={(titlePage) => set({ titlePage })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            Spis treści
            <Switch checked={options.toc} onCheckedChange={(toc) => set({ toc })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            Tylko rozdziały oznaczone „Gotowe”
            <Switch checked={onlyDone} onCheckedChange={setOnlyDone} />
          </label>
          <div className="flex items-center justify-between gap-3 text-sm">
            <Label htmlFor="scene-break" className="font-normal">
              Przerwa między scenami
            </Label>
            <Input id="scene-break" className="w-24 text-center" value={options.sceneBreak} onChange={(e) => set({ sceneBreak: e.target.value })} maxLength={12} />
          </div>
          <div className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            <Label htmlFor="numbering" className="font-normal">
              Nagłówki rozdziałów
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
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="label">
            Podgląd · {plural(count, "rozdział", "rozdziały", "rozdziałów")} · {formatNumber(words)} słów
          </p>
          <iframe ref={frame} title="Podgląd książki" sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-72 w-full rounded-lg border bg-white sm:h-80" />
        </div>

        {count === 0 ? (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">Nie ma czego składać: żaden rozdział nie spełnia warunków.</p>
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
              <Button variant="outline" onClick={() => download(`${name}.md`, compileMarkdown(source, options), "text/markdown;charset=utf-8")}>
                <Download data-icon="inline-start" /> Markdown
              </Button>
              <Button variant="outline" onClick={() => download(`${name}.html`, html, "text/html;charset=utf-8")}>
                <Download data-icon="inline-start" /> HTML
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">EPUB otworzysz w czytniku, DOCX wyślesz redaktorowi lub wydawnictwu, a „Drukuj / PDF” pozwala zapisać plik PDF z okna drukowania.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

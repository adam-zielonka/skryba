import { parseBlocks, typesetBlocks } from "@skryba/core";
import { CircleHelp, Keyboard } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMedia } from "@/hooks/use-media";
import { MARKDOWN, MARKDOWN_IMAGE, MARKDOWN_REST, type MarkdownRow, type ShortcutRow, shortcutGroups } from "../lib/cheatsheet.ts";
import { type Chord, chordLabel, useKeys } from "../lib/keys.ts";
import { TOUCH_ONLY } from "../lib/platform.ts";
import { go } from "../lib/router.ts";
import { Blocks } from "./Blocks.tsx";
import { Modal } from "./ui.tsx";

/** Nazwa okna i pozycji, która je otwiera: jedna, żeby menu tekstu i Ustawienia mówiły tak samo. */
export const CHEATSHEET_LABEL = "Ściąga Markdownu i skróty";

/** Pozycja menu tekstu, która otwiera ściągę. */
export function CheatsheetMenuItem({ onSelect }: { onSelect(): void }) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <CircleHelp /> {CHEATSHEET_LABEL}
    </DropdownMenuItem>
  );
}

function KeyList({ keys }: { keys: readonly Chord[] }) {
  return (
    <span className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
      {keys.map((chord, index) => {
        const label = chordLabel(chord);
        return (
          <Fragment key={label}>
            {index > 0 && <span className="text-xs text-muted-foreground">albo</span>}
            <Kbd className="h-6 px-1.5 text-[0.8125rem] text-foreground">{label}</Kbd>
          </Fragment>
        );
      })}
    </span>
  );
}

const NOTE = "text-[0.8125rem] leading-relaxed text-muted-foreground";

function MarkdownEntry({ row, keys }: { row: MarkdownRow; /** Skróty polecenia, które wstawia te znaki; bez klawiatury i bez skrótu nic. */ keys: readonly Chord[] }) {
  // Przykład przechodzi tę samą drogę co tekst w widoku do czytania i w pliku: parser, potem polska typografia.
  const blocks = useMemo(() => typesetBlocks(parseBlocks(row.sample)), [row.sample]);
  return (
    <li className="flex flex-col gap-2 px-3 py-3" data-row={row.id}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="text-sm font-medium">{row.name}</h4>
        {keys.length > 0 && <KeyList keys={keys.slice(0, 1)} />}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <figure className="min-w-0 rounded-lg bg-muted/60 px-3 py-2">
          <figcaption className="mb-1 text-xs text-muted-foreground">Piszesz</figcaption>
          <pre className="font-mono text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap">{row.sample}</pre>
        </figure>
        <figure className="min-w-0 rounded-lg border px-3 py-2">
          <figcaption className="mb-1 text-xs text-muted-foreground">Wychodzi</figcaption>
          <div className="reading text-[0.9375rem] leading-[1.6] break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
            <Blocks blocks={blocks} />
          </div>
        </figure>
      </div>
      <p className={NOTE}>{row.compiled}</p>
    </li>
  );
}

function ShortcutEntry({ row }: { row: ShortcutRow }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2.5" data-row={row.id}>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm">{row.label}</p>
        {row.note && <p className={`mt-0.5 ${NOTE}`}>{row.note}</p>}
      </div>
      <KeyList keys={row.keys} />
    </li>
  );
}

/**
 * Okno ze ściągą: Markdown, który Skryba rozumie, i skróty klawiszowe. Otwiera je menu tekstu i Ustawienia
 * → Pisanie; treść bierze z `lib/cheatsheet.ts`.
 */
export function Cheatsheet({ onClose }: { onClose(): void }) {
  const touch = useMedia(TOUCH_ONLY);
  // Telefon nie udaje, że ma klawiaturę: lista skrótów czeka na autora, który ją podłączył.
  const [wanted, setWanted] = useState(false);
  const keys = !touch || wanted;
  // Skróty autora: ściąga mówi to, co działa na tym urządzeniu teraz, także po zmianie w Ustawieniach.
  const table = useKeys();
  const groups = useMemo(() => shortcutGroups(table), [table]);
  return (
    <Modal wide title={CHEATSHEET_LABEL} description="Znaki, które w tekście coś znaczą, i skróty, które działają w Skrybie." onClose={onClose}>
      <Tabs defaultValue="markdown" className="min-w-0 gap-4">
        {/* Na ekranie dotykowym zakładka ma być celem na palec: pasek wyższy niż domyślny. */}
        <TabsList className="w-full sm:w-fit pointer-coarse:group-data-horizontal/tabs:h-12">
          <TabsTrigger value="markdown" className="sm:px-3">
            Markdown
          </TabsTrigger>
          <TabsTrigger value="keys" className="sm:px-3">
            Skróty klawiszowe
          </TabsTrigger>
        </TabsList>
        <TabsContent value="markdown" className="flex flex-col gap-5">
          <p className="text-sm leading-relaxed text-muted-foreground">Skryba zapisuje tekst zwykłymi znakami, a kilka z nich coś znaczy. Te same znaki wstawia pasek formatowania nad tekstem.</p>
          {MARKDOWN.map((group) => (
            <section key={group.id} className="flex flex-col gap-2" aria-labelledby={`sciaga-${group.id}`}>
              <h3 id={`sciaga-${group.id}`} className="text-sm font-semibold">
                {group.title}
              </h3>
              <ul className="divide-y rounded-xl border bg-card">
                {group.rows.map((row) => (
                  <MarkdownEntry key={row.id} row={row} keys={keys && row.command ? table.of[row.command] : []} />
                ))}
              </ul>
            </section>
          ))}
          <p className={NOTE}>{MARKDOWN_IMAGE}</p>
          <p className={NOTE}>{MARKDOWN_REST}</p>
        </TabsContent>
        <TabsContent value="keys" className="flex flex-col gap-5">
          {keys ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-muted-foreground">To skróty, które działają teraz na tym urządzeniu. Poleceniom bez skrótu możesz go nadać, a każdy zmienić.</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    // Okno ściągi stoi nad widokiem, a Ustawienia są osobnym oknem: jedno ustępuje drugiemu.
                    onClose();
                    go({ name: "settings", section: "skroty" });
                  }}
                >
                  <Keyboard data-icon="inline-start" /> Zmień skróty
                </Button>
              </div>
              {groups.map((group) => (
                <section key={group.id} className="flex flex-col gap-2" aria-labelledby={`skroty-${group.id}`}>
                  <h3 id={`skroty-${group.id}`} className="text-sm font-semibold">
                    {group.title}
                  </h3>
                  <ul className="divide-y rounded-xl border bg-card">
                    {group.rows.map((row) => (
                      <ShortcutEntry key={row.id} row={row} />
                    ))}
                  </ul>
                </section>
              ))}
            </>
          ) : (
            <div className="flex flex-col items-start gap-3 rounded-xl border bg-card px-4 py-4">
              <p className="text-sm leading-relaxed text-muted-foreground">Skróty działają z klawiaturą. Do telefonu albo tabletu można ją podłączyć; wtedy przydają się te same skróty co na komputerze.</p>
              <Button variant="outline" onClick={() => setWanted(true)}>
                Pokaż skróty
              </Button>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </Modal>
  );
}

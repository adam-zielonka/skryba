import { Bold, Heading, ImagePlus, Italic, Link2, List, Redo2, SeparatorHorizontal, StickyNote, Superscript, TextQuote, Undo2 } from "lucide-react";
import type { MouseEvent, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { FormatKind } from "../lib/format.ts";
import { type CommandId, keyHint, useKeys, withHint } from "../lib/keys.ts";
import { shortcut } from "../lib/platform.ts";
import { sync } from "../sync.ts";
import type { EditorHandle } from "./Editor.tsx";

/** `kind` jest też nazwą polecenia ze skrótem (`lib/keys.ts`): dymek pokazuje skrót, który autor mu dał. */
const ACTIONS: { kind: FormatKind & CommandId; label: string; icon: typeof Bold }[] = [
  { kind: "bold", label: "Pogrubienie", icon: Bold },
  { kind: "italic", label: "Kursywa", icon: Italic },
  { kind: "heading", label: "Nagłówek", icon: Heading },
  { kind: "quote", label: "Cytat", icon: TextQuote },
  { kind: "list", label: "Lista", icon: List },
  { kind: "scene", label: "Przerwa między scenami", icon: SeparatorHorizontal },
];

/** Znaczniki Skryby, których zwykły Markdown nie ma: własna grupa za formatowaniem. */
const MARKUP: { kind: FormatKind & CommandId; label: string; icon: typeof Bold }[] = [
  { kind: "note", label: "Uwaga na marginesie", icon: StickyNote },
  { kind: "footnote", label: "Przypis", icon: Superscript },
];

/**
 * Pasek formatowania edytora. Naciśnięcie przycisku nie zabiera fokusu z tekstu: kursor zostaje
 * tam, gdzie był, a klawiatura ekranowa telefonu się nie chowa.
 *
 * Przyciski stoją w trzech grupach: formatowanie, znaczniki i wstawki Skryby, cofanie. Pasek pod
 * nagłówkiem tekstu (`stacked`) w wąskim nagłówku staje w dwóch rzędach, formatowanie z cofaniem
 * nad wstawkami: w jednym rzędzie telefon chowałby ostatnie przyciski za przewijaniem w bok,
 * a „Cofnij” nie ma tam innego miejsca.
 */
export function FormatBar({
  editor,
  className,
  stacked = false,
  onLink,
  onImage,
}: {
  editor: RefObject<EditorHandle | null>;
  className?: string;
  /** Pasek we własnym wierszu pod nagłówkiem tekstu; przyciski, które się nie mieszczą, schodzą do drugiego rzędu. */
  stacked?: boolean;
  /** Otwiera wybór tekstu, do którego ma prowadzić odnośnik; okno należy do widoku tekstu, nie do paska. */
  onLink?(): void;
  /** Otwiera wybór pliku z obrazem; na telefonie system proponuje tam także aparat. */
  onImage?(): void;
}) {
  const keys = useKeys();
  const keepFocus = (event: MouseEvent) => event.preventDefault();
  /** Przycisk, który w tym miejscu nic nie zmieni (przypis w kodzie), mówi dlaczego. */
  const format = (kind: FormatKind) => {
    const refusal = editor.current?.format(kind);
    if (refusal) sync().notify(refusal);
  };
  const button = (label: string, hint: string, Icon: typeof Bold, run: () => void) => (
    <Tooltip key={label}>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={label} onMouseDown={keepFocus} onClick={run}>
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
  const group = "flex shrink-0 items-center gap-0.5";
  // W dwóch rzędach grupy dzieli odstęp i nowy rząd, więc kreska między nimi znika.
  const rule = <span className={cn("mx-1 h-4 w-px shrink-0 bg-border", stacked && "@max-lg:hidden")} aria-hidden />;
  return (
    <div role="toolbar" aria-label="Formatowanie" className={cn("flex items-center gap-0.5", stacked && "flex-wrap gap-y-0.5", className)}>
      <span className={group}>
        {ACTIONS.map((action) => button(action.label, withHint(action.label, keyHint(action.kind, keys)), action.icon, () => format(action.kind)))}
      </span>
      {rule}
      <span className={cn(group, stacked && "@max-lg:order-3 @max-lg:basis-full")}>
        {MARKUP.map((action) => button(action.label, withHint(action.label, keyHint(action.kind, keys)), action.icon, () => format(action.kind)))}
        {/* Wstawki, które najpierw pytają w oknie, co wstawić. */}
        {onLink && button("Odnośnik do tekstu", withHint("Wstaw odnośnik do tekstu", keyHint("link", keys)), Link2, onLink)}
        {onImage && button("Obraz", withHint("Wstaw obraz", keyHint("image", keys)), ImagePlus, () => onImage())}
      </span>
      {rule}
      <span className={cn(group, stacked && "@max-lg:order-2 @max-lg:ml-auto")}>
        {button("Cofnij", `Cofnij (${shortcut("Z")})`, Undo2, () => editor.current?.undo())}
        {button("Ponów", "Ponów", Redo2, () => editor.current?.redo())}
      </span>
    </div>
  );
}

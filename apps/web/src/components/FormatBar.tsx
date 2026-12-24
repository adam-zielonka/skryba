import { Bold, Heading, Italic, List, Redo2, SeparatorHorizontal, TextQuote, Undo2 } from "lucide-react";
import type { MouseEvent, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { FormatKind } from "../lib/format.ts";
import { shortcut } from "../lib/platform.ts";
import type { EditorHandle } from "./Editor.tsx";

const ACTIONS: { kind: FormatKind; label: string; icon: typeof Bold; key?: string }[] = [
  { kind: "bold", label: "Pogrubienie", icon: Bold, key: "B" },
  { kind: "italic", label: "Kursywa", icon: Italic, key: "I" },
  { kind: "heading", label: "Nagłówek", icon: Heading },
  { kind: "quote", label: "Cytat", icon: TextQuote },
  { kind: "list", label: "Lista", icon: List },
  { kind: "scene", label: "Przerwa między scenami", icon: SeparatorHorizontal },
];

/**
 * Pasek formatowania edytora. Naciśnięcie przycisku nie zabiera fokusu z tekstu: kursor zostaje
 * tam, gdzie był, a klawiatura ekranowa telefonu się nie chowa.
 */
export function FormatBar({ editor, className }: { editor: RefObject<EditorHandle | null>; className?: string }) {
  const keepFocus = (event: MouseEvent) => event.preventDefault();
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
  return (
    <div role="toolbar" aria-label="Formatowanie" className={cn("flex items-center gap-0.5", className)}>
      {ACTIONS.map((action) => button(action.label, action.key ? `${action.label} (${shortcut(action.key)})` : action.label, action.icon, () => editor.current?.format(action.kind)))}
      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
      {button("Cofnij", `Cofnij (${shortcut("Z")})`, Undo2, () => editor.current?.undo())}
      {button("Ponów", "Ponów", Redo2, () => editor.current?.redo())}
    </div>
  );
}

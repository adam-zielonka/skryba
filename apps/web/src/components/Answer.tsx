import { useMemo } from "react";
import { parseBlocks } from "@skryba/core";
import { cn } from "@/lib/utils";
import { Blocks } from "./Blocks.tsx";

/**
 * Odpowiedź Claude złożona do czytania. Claude pisze Markdownem (akapity, listy, wyróżnienia), więc
 * odpowiedź przechodzi przez ten sam parser co tekst przy składaniu, zamiast pokazywać gwiazdki i myślniki.
 */
export function Answer({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return (
    <div className={cn("answer", className)}>
      <Blocks blocks={blocks} />
    </div>
  );
}

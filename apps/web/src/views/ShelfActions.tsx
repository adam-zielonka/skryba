import { FileDown, FileUp } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { ShelfView } from "@skryba/core";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ShelfMenuButton } from "../components/shelf.tsx";
import { useShell } from "../shell/context.ts";
import { CompileDialog } from "./Compile.tsx";

const COMPILE_LABEL = { journal: "Złóż dziennik", collection: "Złóż teczkę" } as const;

/**
 * Menu „więcej” zbioru z tym, co dotyczy plików: wgranie tekstów z dysku i — dla dziennika oraz teczki —
 * złożenie zbioru do jednego pliku. Książka składa się z własnego przycisku, bo potrzebuje konspektu.
 */
export function ShelfActions({ shelf, children }: { shelf: ShelfView; children?: ReactNode }) {
  const [dialog, setDialog] = useState<"compile" | null>(null);
  const { importFiles } = useShell();
  const close = () => setDialog(null);
  return (
    <>
      <ShelfMenuButton shelf={shelf}>
        {children}
        {shelf.kind !== "book" && (
          <DropdownMenuItem onSelect={() => setDialog("compile")}>
            <FileDown /> {COMPILE_LABEL[shelf.kind]}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => importFiles(shelf.name)}>
          <FileUp /> Wgraj pliki
        </DropdownMenuItem>
      </ShelfMenuButton>
      {dialog === "compile" && shelf.kind === "journal" && <CompileDialog target={{ kind: "journal", shelf }} onClose={close} />}
      {dialog === "compile" && shelf.kind === "collection" && <CompileDialog target={{ kind: "collection", shelf }} onClose={close} />}
    </>
  );
}

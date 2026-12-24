import { Loader2 } from "lucide-react";
import { type Ref, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useHold } from "../lib/busy.ts";
import { addImage } from "../lib/images.ts";
import { sync } from "../sync.ts";
import type { EditorHandle } from "./Editor.tsx";

export interface ImageInsertHandle {
  /**
   * Otwiera wybór pliku albo, z `camera`, aparat. W miejscu, w którym obraz byłby zwykłym tekstem (blok kodu),
   * niczego nie otwiera i mówi dlaczego: autor nie wybiera zdjęcia na darmo.
   */
  pick(camera?: boolean): void;
}

const LEFT = "Obraz nie został wstawiony: tekst, do którego miał trafić, nie jest już otwarty. Otwórz tekst i wstaw obraz jeszcze raz.";

/**
 * Wstawianie obrazu do tekstu: dwa niewidoczne pola wyboru pliku (z galerii albo dysku i wprost z aparatu)
 * oraz to, co dzieje się po wyborze. Plik jest przygotowywany i odkładany na urządzeniu (`addImage`),
 * a do tekstu trafia jego znacznik z kursorem w opisie. Gdy pliku nie da się odczytać albo odłożyć,
 * do tekstu nie trafia nic, a autor dostaje zdanie o tym, co się stało.
 */
export function ImageInsert({ ref, editor, onInserted }: { ref: Ref<ImageInsertHandle>; editor: RefObject<EditorHandle | null>; /** Obraz stanął w tekście: widok może np. wrócić do edytora. */ onInserted?(): void }) {
  const file = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  // Zdjęcie w trakcie przygotowywania to praca autora w toku: aplikacja nie przeładuje się pod nią sama.
  useHold(busy > 0);
  // Mały rysunek jest gotowy od razu i napis tylko by mignął; duże zdjęcie z telefonu trwa dłużej i wtedy
  // autor ma wiedzieć, że coś się dzieje, zanim obraz stanie w tekście.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (busy === 0) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, [busy]);

  useImperativeHandle(
    ref,
    () => ({
      pick(fromCamera = false) {
        const refusal = editor.current?.imageRefusal();
        if (refusal) return sync().notify(refusal);
        (fromCamera ? camera : file).current?.click();
      },
    }),
    [editor],
  );

  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy((count) => count + 1);
    try {
      for (const picked of files) {
        try {
          const sha = await addImage(picked, picked.name);
          // Przygotowanie dużego zdjęcia trwa, a autor mógł przez ten czas wyjść z tekstu. Obraz nie staje wtedy
          // nigdzie, a autor ma się o tym dowiedzieć: inaczej szukałby go w tekście.
          const target = editor.current;
          if (!target) {
            sync().notify(LEFT);
            return;
          }
          const refusal = target.insertImage(sha);
          if (refusal) sync().notify(refusal);
          else onInserted?.();
        } catch (error) {
          sync().notify(error instanceof Error && error.message ? error.message : "Nie udało się wstawić obrazu.");
        }
      }
    } finally {
      setBusy((count) => count - 1);
    }
  };

  const field = (target: RefObject<HTMLInputElement | null>, name: string, extra: { capture?: "environment"; multiple?: boolean }) => (
    <input
      ref={target}
      type="file"
      accept="image/*"
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      data-testid={name}
      {...extra}
      onChange={(event) => {
        // Lista plików jest kopiowana od razu: wyczyszczenie pola (żeby ten sam plik dało się wybrać ponownie) ją opróżnia.
        void add([...(event.target.files ?? [])]);
        event.target.value = "";
      }}
    />
  );

  return (
    <>
      {field(file, "image-file", { multiple: true })}
      {field(camera, "image-camera", { capture: "environment" })}
      {slow && (
        // W tym samym miejscu i w tym samym stroju co komunikaty aplikacji, ale bez zabierania dotknięć.
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-[59] flex justify-center px-4" role="status" data-testid="image-busy">
          <span className="flex items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-sm text-background shadow-lg">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Przygotowuję obraz…
          </span>
        </div>
      )}
    </>
  );
}

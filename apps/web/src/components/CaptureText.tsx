import { Check, ChevronLeft, ChevronRight, PenLine, Undo2 } from "lucide-react";
import { type FormEvent, type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Doubt, acceptDoubt, doubtSnippet, doubtedWord, doubtsOf, replaceDoubt } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { plural } from "../lib/history.ts";

/** Przewijany obszar, w którym stoi pole treści: kolumna okna porównania albo cała strona Zebranych. */
const SCROLLER = "[data-text-scroller], [data-page]";

/** Cechy pisma i ramki, od których zależy łamanie wierszy w polu. */
const COPIED = [
  "boxSizing",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textTransform",
  "textIndent",
  "tabSize",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

/**
 * Jak nisko w polu stoi znak o podanym położeniu. Pole tekstowe samo tego nie mówi, więc ten sam tekst staje
 * na chwilę w niewidocznym elemencie o tym samym piśmie i szerokości. To miara do przewijania, nie do rysowania:
 * różnica jednego wiersza (iPhone ma w polu własny, niewidoczny odstęp) nie robi tu szkody.
 */
function lineTop(area: HTMLTextAreaElement, index: number): number {
  const style = getComputedStyle(area);
  const mirror = document.createElement("div");
  for (const name of COPIED) mirror.style[name] = style[name];
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";
  mirror.style.borderStyle = "solid";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.width = `${area.offsetWidth}px`;
  mirror.textContent = area.value.slice(0, index);
  const mark = document.createElement("span");
  mark.textContent = area.value.slice(index, index + 1) || ".";
  mirror.append(mark);
  document.body.append(mirror);
  const top = mark.offsetTop;
  mirror.remove();
  return top;
}

const calm = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Przewija tak, żeby wiersz z tym znakiem był widać; gdy już go widać, nic nie rusza. */
function showLine(area: HTMLTextAreaElement, index: number): void {
  const scroller = area.closest<HTMLElement>(SCROLLER);
  if (!scroller || typeof scroller.scrollTo !== "function") return;
  const line = area.getBoundingClientRect().top - scroller.getBoundingClientRect().top + lineTop(area, index);
  if (line > scroller.clientHeight * 0.08 && line < scroller.clientHeight * 0.7) return;
  scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + line - scroller.clientHeight * 0.3), behavior: calm() ? "auto" : "smooth" });
}

/**
 * Pole ma wysokość swojej treści, więc nie przewija się w środku: czyta się je razem ze stroną. Przeglądarka mierzy
 * treść tylko w polu bez ustawionej wysokości, a takie na chwilę kurczy stronę, dlatego przewinięcie obszaru wraca
 * na miejsce, zanim cokolwiek zostanie narysowane.
 */
function fitHeight(area: HTMLTextAreaElement): void {
  // Bez układu (testy) przeglądarka nie zna wysokości treści: pole zostaje przy wysokości z arkusza stylów.
  if (area.scrollHeight === 0) return;
  const scroller = area.closest<HTMLElement>(SCROLLER);
  const kept = scroller?.scrollTop ?? 0;
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  if (scroller && scroller.scrollTop !== kept) scroller.scrollTop = kept;
}

/** Naciśnięcie myszą nie zabiera fokusu polu treści: wyjście z pola zapisuje poprawkę i potrafi przesunąć kartę spod kursora. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

/**
 * Treść zapisku do czytania i poprawiania, a nad nią miejsca, które przepisujący oznaczył do sprawdzenia
 * (`[?]` po niepewnym słowie, `[nieczytelne]`). Miejsca idą po kolei, każde z kawałkiem zdania: „Zgadza się”
 * zdejmuje znacznik jednym naciśnięciem, „Popraw” daje wpisać słowo bez szukania go w tekście, a naciśnięcie
 * fragmentu prowadzi do tego miejsca w polu. Ten sam blok stoi na karcie w Zebranych i w oknie porównania z kartką
 * (`pane`): tam pasek nie przewija się razem z treścią.
 */
export function CaptureText({
  captureId,
  text,
  onText,
  onLeave,
  placeholder,
  pane = false,
}: {
  captureId: string;
  text: string;
  /** Nowa treść: z pola albo z paska miejsc do sprawdzenia. */
  onText(text: string): void;
  /** Autor wyszedł z pola. */
  onLeave(): void;
  placeholder: string;
  pane?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const doubts = useMemo(() => doubtsOf(text), [text]);
  const [position, setPosition] = useState(0);
  const index = Math.min(position, doubts.length - 1);
  const current = doubts[index];
  /** Poprawka wpisywana w pasku i fragment tekstu, którego dotyczy: gdy tekst zmieni się pod nią, nie trafia w inne miejsce. */
  const [fix, setFix] = useState<{ value: string; marked: string } | null>(null);
  /** Ostatnia zmiana z paska, do cofnięcia, dopóki treść jest dokładnie tym, co po niej zostało. */
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  /** Co zrobić z polem, gdy nowa treść już w nim stoi: gdzie postawić kursor i które miejsce pokazać. */
  const after = useRef<{ caret?: number; show?: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: wysokość i kursor liczą się po każdej zmianie treści
  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    fitHeight(field);
    const todo = after.current;
    after.current = null;
    if (!todo) return;
    if (todo.caret !== undefined && document.activeElement === field) field.setSelectionRange(todo.caret, todo.caret);
    if (todo.show !== undefined) showLine(field, todo.show);
  }, [text]);

  // Szerokość pola zmienia łamanie wierszy (obrót telefonu, pasek boczny), a z nim wysokość treści.
  useEffect(() => {
    const field = area.current;
    if (!field || typeof ResizeObserver !== "function") return;
    let width = field.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      fitHeight(field);
    });
    observer.observe(field);
    // Pismo szeryfowe dociera po pierwszym rysowaniu i łamie wiersze inaczej niż zastępcze.
    const refit = () => fitHeight(field);
    document.fonts?.addEventListener?.("loadingdone", refit);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener?.("loadingdone", refit);
    };
  }, []);

  /** Zmiana z paska: treść, kursor za zmienionym miejscem i następne miejsce do sprawdzenia przed oczami. */
  const change = (next: { text: string; at: number }) => {
    const left = doubtsOf(next.text);
    const shown = left[Math.min(index, left.length - 1)];
    after.current = { caret: next.at, ...(pane && shown ? { show: shown.from } : {}) };
    setUndo({ before: text, after: next.text });
    setFix(null);
    onText(next.text);
  };

  const step = (delta: 1 | -1) => {
    if (doubts.length === 0) return;
    const next = (index + delta + doubts.length) % doubts.length;
    setPosition(next);
    setFix(null);
    const field = area.current;
    const target = doubts[next];
    // Na karcie strona zostaje w miejscu: pasek stoi nad polem i przewinięcie do dalekiego wiersza zabrałoby go spod palca.
    if (pane && field && target) showLine(field, target.from);
  };

  /** Miejsce w samym tekście: zaznaczone razem ze słowem, więc pisanie od razu je zastępuje. */
  const show = (doubt: Doubt) => {
    const field = area.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(doubt.start, doubt.to);
    showLine(field, doubt.from);
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    if (!fix || !current) return;
    // Treść zmieniła się pod otwartą poprawką (doszło przepisanie): poprawka nie trafia w inne miejsce.
    if (text.slice(current.start, current.to) !== fix.marked) return setFix(null);
    change(replaceDoubt(text, current, fix.value));
  };

  const undone = undo !== null && undo.after === text;
  const hasWord = current !== undefined && current.start < current.from;
  const snippet = current ? doubtSnippet(text, current) : null;

  const bar =
    current && snippet ? (
      <div className="flex flex-col gap-2 rounded-lg bg-warn-soft px-3 py-2 text-sm" role="group" aria-label="Miejsca do sprawdzenia" data-testid="capture-doubts">
        <div className="flex items-center gap-1" onMouseDown={keepFocus}>
          <span className="min-w-0 flex-1 font-medium text-warn">{doubts.length === 1 ? "1 miejsce do sprawdzenia" : `Do sprawdzenia: ${index + 1} z ${doubts.length}`}</span>
          {doubts.length > 1 && (
            <>
              <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Poprzednie miejsce do sprawdzenia">
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Następne miejsce do sprawdzenia">
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
        {fix === null ? (
          <>
            <button
              type="button"
              className="rounded-md text-left font-serif text-[1rem] leading-relaxed text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              onMouseDown={keepFocus}
              onClick={() => show(current)}
              title="Pokaż to miejsce w tekście"
              data-testid="doubt-snippet"
            >
              <span aria-live="polite">
                {snippet.before}
                <mark className="rounded-sm bg-[color-mix(in_srgb,var(--warn)_30%,transparent)] px-0.5 font-semibold text-inherit">{snippet.marked}</mark>
                {snippet.after}
              </span>
            </button>
            <div className="flex flex-wrap items-center gap-2" onMouseDown={keepFocus}>
              {hasWord ? (
                <>
                  <Button size="sm" onClick={() => change(acceptDoubt(text, current))}>
                    <Check data-icon="inline-start" /> Zgadza się
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setFix({ value: doubtedWord(text, current), marked: snippet.marked })}>
                    <PenLine data-icon="inline-start" /> Popraw
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" onClick={() => setFix({ value: "", marked: snippet.marked })}>
                    <PenLine data-icon="inline-start" /> Wpisz
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => change(acceptDoubt(text, current))}>
                    Usuń znacznik
                  </Button>
                </>
              )}
              {undone && (
                <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onText(undo.before)}>
                  <Undo2 data-icon="inline-start" /> Cofnij
                </Button>
              )}
            </div>
          </>
        ) : (
          <form className="flex items-center gap-2" onSubmit={confirm} data-doubt-fix>
            <input
              className="field min-w-0 flex-1"
              value={fix.value}
              onChange={(event) => setFix({ ...fix, value: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                // Escape porzuca poprawkę; okno, w którym stoi pasek, zostaje otwarte.
                event.stopPropagation();
                setFix(null);
              }}
              placeholder={hasWord ? "Poprawne słowo" : "Co tu jest napisane"}
              aria-label={hasWord ? "Poprawne słowo" : "Brakujące słowa"}
              lang="pl"
              autoCapitalize="none"
              // biome-ignore lint/a11y/noAutofocus: pole otwiera się na wyraźne życzenie
              autoFocus
            />
            <Button size="sm" type="submit">
              Zapisz
            </Button>
            <Button variant="ghost" size="sm" type="button" onClick={() => setFix(null)}>
              Anuluj
            </Button>
          </form>
        )}
      </div>
    ) : undone ? (
      <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-sm text-muted-foreground" data-testid="capture-doubts" onMouseDown={keepFocus}>
        <Check className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1" role="status">
          Nie ma już miejsc do sprawdzenia.
        </span>
        <Button variant="ghost" size="sm" onClick={() => onText(undo.before)}>
          <Undo2 data-icon="inline-start" /> Cofnij
        </Button>
      </div>
    ) : null;

  const field = (
    <textarea
      ref={area}
      // Puste pole zostawia miejsce na podpowiedź w trzech wierszach; pole z treścią ma dokładnie jej wysokość.
      className={pane ? "prose-text block min-h-24 w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-ink-3" : `field prose-text block resize-none overflow-hidden py-2 ${text ? "" : "min-h-28"}`}
      value={text}
      onChange={(event) => onText(event.target.value)}
      onBlur={onLeave}
      lang="pl"
      placeholder={placeholder}
      aria-label="Treść zapisku"
      data-capture-text={captureId}
    />
  );

  if (!pane)
    return (
      <div className="flex flex-col gap-2">
        {bar}
        {field}
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar && <div className="shrink-0 border-b p-2">{bar}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-text-scroller>
        {/* Kolumna bywa wyższa niż treść: naciśnięcie pod ostatnim wierszem też stawia kursor w polu, na końcu tekstu. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: samo pole jest dostępne z klawiatury; to tylko większy cel dla myszy i palca */}
        <div
          className="mx-auto min-h-full max-w-[44rem] px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+6rem)] md:px-6 md:pt-5"
          onMouseDown={(event) => {
            const field = area.current;
            if (event.target !== event.currentTarget || !field) return;
            event.preventDefault();
            field.focus({ preventScroll: true });
            field.setSelectionRange(field.value.length, field.value.length);
          }}
        >
          {field}
        </div>
      </div>
    </div>
  );
}

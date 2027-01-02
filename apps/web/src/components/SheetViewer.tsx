import { ChevronLeft, ChevronRight, ExternalLink, Minus, Plus, RotateCcw, RotateCw } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BlobRef } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { turnLabel, useTurn } from "../lib/turns.ts";
import { LoadFailure, TurnedImage, useBlobUrl, useLoadFailure } from "./media.tsx";

/** Powiększenie liczy się od szerokości ramki: 1 to kartka na całą szerokość. */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
/** Krok przycisków i klawiszy. */
const STEP = 1.4;
/** Powiększenie po dwukrotnym naciśnięciu: przy nim odręczne pismo czyta się także na telefonie. */
const TAP_ZOOM = 2.5;
/** Dwa naciśnięcia to jedno podwójne, gdy dzieli je najwyżej tyle milisekund i pikseli. */
const DOUBLE_MS = 320;
const DOUBLE_PX = 28;
/** Największy krok jednego zdarzenia kółka z Ctrl: powiększenie zmienia się wtedy najwyżej o jedną trzecią. */
const WHEEL_STEP = 30;
/** Ruch myszą dłuższy niż to jest przesuwaniem kartki, a nie naciśnięciem. */
const DRAG_PX = 4;

const clamp = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
const span = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

/**
 * Kartka zapisku do czytania obok przepisanej treści: w szerokości ramki, z powiększaniem i przesuwaniem.
 *
 * Kartka przesuwa się zwykłym przewijaniem ramki, więc palec ma bezwładność, którą daje przeglądarka, a kółko
 * i strzałki działają same. Powiększenie to szerokość obrazu: po zmianie ramka przewija się tak, żeby punkt pod
 * palcem albo kursorem został na miejscu (`anchor`). Dwa palce powiększają przez zdarzenia dotyku; `touch-action`
 * zostawia przeglądarce przesuwanie, a zabiera jej powiększanie całej strony. Kto nie ma dwóch palców ani kółka
 * z Ctrl, ma przyciski, klawisze + i - oraz podwójne naciśnięcie.
 *
 * Kartkę sfotografowaną bokiem autor obraca o ćwierć obrotu (przyciski, klawisze R i Shift + R); obrót pamięta
 * urządzenie (`lib/turns.ts`), a powiększenie dalej liczy się od szerokości tego, co widać.
 */
export function SheetViewer({ blobs, index, onIndex }: { blobs: BlobRef[]; index: number; onIndex(index: number): void }) {
  const shown = Math.min(Math.max(index, 0), blobs.length - 1);
  const blob = blobs[shown] as BlobRef;
  const url = useBlobUrl(blob);
  const load = useLoadFailure(url);
  const [turn, turnBy] = useTurn(blob.sha);
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  /** Powiększenie znane od razu, także między dwoma zdarzeniami tego samego gestu. */
  const zoomNow = useRef(1);
  /** Punkt kartki, który po zmianie powiększenia ma zostać pod tym samym miejscem ramki. */
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);

  const zoomTo = (next: number, focal?: { x: number; y: number }) => {
    const box = stage.current;
    const wanted = clamp(next);
    if (!box || wanted === zoomNow.current) return;
    const rect = box.getBoundingClientRect();
    const x = focal ? focal.x - rect.left : box.clientWidth / 2;
    const y = focal ? focal.y - rect.top : box.clientHeight / 2;
    anchor.current = { x, y, left: (box.scrollLeft + x) / zoomNow.current, top: (box.scrollTop + y) / zoomNow.current };
    zoomNow.current = wanted;
    setZoom(wanted);
  };
  const zoomBy = useRef(zoomTo);
  zoomBy.current = zoomTo;

  useLayoutEffect(() => {
    const box = stage.current;
    const kept = anchor.current;
    anchor.current = null;
    if (!box || !kept) return;
    box.scrollLeft = kept.left * zoom - kept.x;
    box.scrollTop = kept.top * zoom - kept.y;
  }, [zoom]);

  // Następna kartka zaczyna się od góry; powiększenie zostaje, bo kartki jednego notesu są tej samej wielkości.
  // Obrócona też: to, co było pod kursorem, leży po obrocie gdzie indziej.
  // biome-ignore lint/correctness/useExhaustiveDependencies: liczy się zmiana kartki i jej obrót
  useEffect(() => {
    stage.current?.scrollTo?.(0, 0);
  }, [blob.sha, turn]);

  // Kółko z Ctrl (i szczypanie na gładziku, które przeglądarka podaje tak samo) oraz dwa palce na ekranie.
  // Oba muszą umieć zatrzymać domyślne działanie przeglądarki, a React zakłada te zdarzenia jako bierne.
  useEffect(() => {
    const box = stage.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // Gładzik podaje szczypanie drobnymi krokami, kółko myszy jednym dużym (albo wierszami): krok ma granicę,
      // żeby jedno przekręcenie kółka nie przeskakiwało od razu do największego powiększenia.
      const raw = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      const delta = Math.max(-WHEEL_STEP, Math.min(WHEEL_STEP, raw));
      zoomBy.current(zoomNow.current * Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY });
    };
    let pinch: { span: number; zoom: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const [a, b] = [event.touches[0], event.touches[1]];
      pinch = event.touches.length === 2 && a && b ? { span: span(a, b), zoom: zoomNow.current } : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const [a, b] = [event.touches[0], event.touches[1]];
      if (!pinch || event.touches.length !== 2 || !a || !b || pinch.span === 0) return;
      if (event.cancelable) event.preventDefault();
      zoomBy.current(pinch.zoom * (span(a, b) / pinch.span), { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("touchstart", onTouchStart, { passive: true });
    box.addEventListener("touchmove", onTouchMove, { passive: false });
    box.addEventListener("touchend", onTouchEnd);
    box.addEventListener("touchcancel", onTouchEnd);
    return () => {
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("touchstart", onTouchStart);
      box.removeEventListener("touchmove", onTouchMove);
      box.removeEventListener("touchend", onTouchEnd);
      box.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  // Mysz chwyta kartkę i przesuwa ją; palec przesuwa ją zwykłym przewijaniem.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = stage.current;
    if (!box || event.pointerType !== "mouse" || event.button !== 0) return;
    // Naciśnięcie na pasku przewijania należy do paska: chwycona razem z nim kartka jechałaby w przeciwną stronę.
    const rect = box.getBoundingClientRect();
    if (event.clientX - rect.left >= box.clientWidth || event.clientY - rect.top >= box.clientHeight) return;
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
    box.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = stage.current;
    const held = drag.current;
    if (!box || !held) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < DRAG_PX) return;
    held.moved = true;
    box.scrollLeft = held.left - dx;
    box.scrollTop = held.top - dy;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    drag.current = null;
    stage.current?.releasePointerCapture?.(event.pointerId);
    // Puszczenie po przesunięciu kartki nie jest naciśnięciem: nie zaczyna podwójnego.
    if (held?.moved) lastTap.current = { at: Number.NEGATIVE_INFINITY, x: 0, y: 0 };
  };

  // Podwójne naciśnięcie powiększa w tym miejscu, a przy powiększonej kartce wraca do szerokości ramki.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const last = lastTap.current;
    const now = performance.now();
    if (last && last.at === Number.NEGATIVE_INFINITY) {
      lastTap.current = null;
      return;
    }
    if (last && now - last.at < DOUBLE_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_PX) {
      lastTap.current = null;
      zoomTo(zoomNow.current > 1.05 ? 1 : TAP_ZOOM, { x: event.clientX, y: event.clientY });
      return;
    }
    lastTap.current = { at: now, x: event.clientX, y: event.clientY };
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomTo(zoomNow.current * STEP);
    else if (event.key === "-") zoomTo(zoomNow.current / STEP);
    else if (event.key === "0") zoomTo(1);
    else if (event.key === "r") turnBy(1);
    else if (event.key === "R") turnBy(-1);
    else return;
    event.preventDefault();
  };

  const total = blobs.length;
  const label = total > 1 ? `Kartka ${shown + 1} z ${total}` : "Kartka";
  const percent = `${Math.round(zoom * 100)}%`;
  const turned = turnLabel(turn);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-muted" data-sheet-viewer>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: przewijana kartka musi dać się przewijać i powiększać klawiaturą */}
      <div
        ref={stage}
        tabIndex={0}
        role="group"
        aria-label={`${label}, powiększenie ${percent}${turned ? `, ${turned}` : ""}`}
        className={`min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset ${url && !load.failed ? "cursor-grab active:cursor-grabbing" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onClick}
        onKeyDown={onKeyDown}
        data-sheet-stage
      >
        {!url ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground" role="status">
            Wczytuję kartkę…
          </div>
        ) : load.failed ? (
          <div className="p-4">
            <LoadFailure what="kartki" onRetry={load.retry} className="bg-card" />
          </div>
        ) : (
          <TurnedImage src={url} alt={label} turn={turn} draggable={false} className="mx-auto select-none" style={{ width: `${zoom * 100}%` }} onError={load.fail} />
        )}
      </div>
      {/* Przyciski leżą na kartce, a nie pod nią: na telefonie kartka ma i tak niewiele ponad jedną trzecią ekranu. */}
      {/* Na szerokim ekranie stoją dalej od krawędzi, żeby nie zasłaniały pasków przewijania ramki. */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2 md:inset-x-5 md:bottom-5">
        {total > 1 ? (
          <div className="pointer-events-auto flex shrink-0 items-center rounded-lg border bg-popover/95 shadow-sm">
            <Button variant="ghost" size="icon-sm" disabled={shown === 0} onClick={() => onIndex(shown - 1)} aria-label="Poprzednia kartka">
              <ChevronLeft />
            </Button>
            <span className="px-1 text-xs font-medium whitespace-nowrap tabular-nums" aria-live="polite">
              {shown + 1} z {total}
            </span>
            <Button variant="ghost" size="icon-sm" disabled={shown === total - 1} onClick={() => onIndex(shown + 1)} aria-label="Następna kartka">
              <ChevronRight />
            </Button>
          </div>
        ) : (
          <span />
        )}
        <div className="pointer-events-auto flex shrink-0 items-center rounded-lg border bg-popover/95 shadow-sm">
          <Button variant="ghost" size="icon-sm" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(zoomNow.current / STEP)} aria-label="Pomniejsz kartkę">
            <Minus />
          </Button>
          <Button variant="ghost" size="sm" className="min-w-12 px-1 tabular-nums" onClick={() => zoomTo(1)} aria-label={`Powiększenie ${percent}: dopasuj do szerokości`} title="Dopasuj do szerokości">
            {percent}
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoomNow.current * STEP)} aria-label="Powiększ kartkę">
            <Plus />
          </Button>
          {/* Obok przełączania kartek pasek mieści oba obroty dopiero od 368 px; węziej zostaje jeden, a trzy naciśnięcia
              w prawo to jedno w lewo. Poniżej 340 px ustępuje też odnośnik do nowej karty. */}
          <Button variant="ghost" size="icon-sm" className="max-[368px]:hidden" onClick={() => turnBy(-1)} aria-label="Obróć kartkę w lewo" title="Obróć w lewo (Shift + R)">
            <RotateCcw />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => turnBy(1)} aria-label="Obróć kartkę w prawo" title="Obróć w prawo (R)">
            <RotateCw />
          </Button>
          {url && !load.failed && (
            <Button variant="ghost" size="icon-sm" className="max-[340px]:hidden" asChild>
              <a href={url} target="_blank" rel="noreferrer" aria-label="Otwórz kartkę w nowej karcie" title="Otwórz w nowej karcie">
                <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

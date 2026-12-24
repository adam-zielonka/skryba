import { ChartLine, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { type ProgressUnit, type ShelfGoal, bookOutlook, bookProgress, progressFrame, progressPeriods, progressRange, shiftDay, wordsOn } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { today } from "../lib/actions.ts";
import { formatMonth, formatNumber } from "../lib/meta.ts";
import { PROGRESS_DEFINITION, paceSentence, stateSentence } from "../lib/progress.ts";
import { useSync } from "../sync.ts";
import { Legend, type TrendLine, type TrendReading, TrendChart } from "./charts.tsx";
import { Modal } from "./ui.tsx";

/**
 * Wykres postępu książki względem celu i terminu. Liczy go `packages/core/src/progress.ts`; tu są tylko linie,
 * podpisy i zdania. Barwy są dwie, obie z serii sprawdzonych pod kątem daltonizmu: rękopis i jego prognoza mają
 * barwę książki (prognoza przerywaną kreską, bo nie jest pomiarem), a potrzebne tempo barwę drugiej serii.
 */
const MANUSCRIPT = "var(--chart-book)";
const NEEDED = "var(--chart-journal)";

const dayShort = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short" });
const dayShortYear = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", year: "numeric" });
const monthTick = new Intl.DateTimeFormat("pl-PL", { month: "short", year: "2-digit" });
const dayFull = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const at = (day: string) => new Date(`${day}T12:00:00`);
const short = (day: string) => dayShort.format(at(day)).replace(".", "");
const signed = (value: number) => (value === 0 ? "—" : `${value > 0 ? "+" : "−"}${formatNumber(Math.abs(value))}`);

const EACH: Record<ProgressUnit, string> = { day: "dzień po dniu", week: "tydzień po tygodniu", month: "miesiąc po miesiącu", year: "rok po roku" };

/** Przycisk przy celu książki; wykres otwiera się na życzenie, żeby nagłówek książki mieścił się na telefonie. */
export function BookProgressButton({ shelf, goal }: { shelf: string; goal: ShelfGoal }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" className="self-start" onClick={() => setOpen(true)}>
        <ChartLine data-icon="inline-start" /> Wykres postępu
      </Button>
      {open && <BookProgressWindow shelf={shelf} goal={goal} onClose={() => setOpen(false)} />}
    </>
  );
}

function BookProgressWindow({ shelf, goal, onClose }: { shelf: string; goal: ShelfGoal; onClose(): void }) {
  const { library } = useSync();
  const day = today();
  const [whole, setWhole] = useState(false);
  const progress = useMemo(() => bookProgress(library, shelf, day), [library, shelf, day]);
  const outlook = useMemo(() => bookOutlook(progress, goal, day), [progress, goal, day]);
  const recent = useMemo(() => progressRange(progress, day), [progress, day]);
  const from = whole && recent.earlier ? progressRange(progress, day, true).from : recent.from;
  const frame = useMemo(() => progressFrame(progress, outlook, from, day), [progress, outlook, from, day]);
  const table = useMemo(() => progressPeriods(progress, from, day), [progress, from, day]);

  const span = frame.past + frame.ahead;
  const total = outlook.total;
  const lines: TrendLine[] = [];
  // Najpierw linie w przyszłość, rękopis na wierzchu: jego kropka stoi tam, skąd obie wychodzą.
  if (frame.needed) lines.push({ name: "Potrzebne tempo do terminu", color: NEEDED, dot: true, points: [{ x: frame.past, value: total }, { x: frame.past + frame.needed.ahead, value: frame.needed.words }] });
  if (frame.projected) lines.push({ name: "Prognoza w ostatnim tempie", color: MANUSCRIPT, dashed: true, dot: true, points: [{ x: frame.past, value: total }, { x: frame.past + frame.projected.ahead, value: frame.projected.words }] });
  lines.push({ name: "Rękopis", color: MANUSCRIPT, area: true, dot: true, points: frame.line.map((point) => ({ x: point.x, value: point.words })) });
  const legend = [...lines].reverse().map((line) => ({ name: line.name, color: line.color, line: line.dashed ? ("dashed" as const) : ("solid" as const) }));

  const marks: { x: number; name: string; dashed?: boolean }[] = [{ x: frame.past, name: frame.deadline === 0 ? "dziś, termin" : "dziś" }];
  if (frame.deadline !== null && frame.deadline !== 0 && outlook.deadline) marks.push({ x: frame.past + frame.deadline, name: `termin ${short(outlook.deadline.day)}`, dashed: true });

  // Najwyżej cztery podpisy osi, rozłożone równo: tyle mieści się obok siebie na telefonie.
  const tickLabel = (x: number) => (span > 180 ? monthTick.format(at(shiftDay(frame.from, x))) : short(shiftDay(frame.from, x)));
  const ticks = [...new Set((span <= 3 ? Array.from({ length: span + 1 }, (_, index) => index) : [0, 1 / 3, 2 / 3, 1].map((part) => Math.round(part * span))))].map((x) => ({ x, label: tickLabel(x) }));

  const read = (x: number): TrendReading => {
    const date = shiftDay(frame.from, x);
    const ahead = x - frame.past;
    const rows: TrendReading["rows"] = [];
    if (ahead <= 0) rows.push({ name: "rękopis", value: wordsOn(progress, date), color: MANUSCRIPT });
    else {
      const along = (line: { ahead: number; words: number }) => Math.round(Math.min(line.words, total + ((line.words - total) * ahead) / line.ahead));
      // Prognoza kończy się, gdy dojdzie do celu; w dniu, w którym to się dzieje, mówi już „cel”.
      if (frame.projected && ahead < frame.projected.ahead + 1) rows.push({ name: "prognoza", value: along(frame.projected), color: MANUSCRIPT, dashed: true });
      if (frame.needed && ahead <= frame.needed.ahead) rows.push({ name: "potrzebne tempo", value: along(frame.needed), color: NEEDED });
    }
    const change = ahead <= 0 ? progress.points.find((point) => point.day === date)?.change : undefined;
    return {
      title: `${dayFull.format(at(date))}${ahead === 0 ? " (dziś)" : ""}`,
      rows,
      note: change ? `${signed(change)} tego dnia` : rows.length === 0 ? "poza prognozą" : undefined,
    };
  };

  const periodName = (period: { from: string; to: string }) =>
    table.unit === "day" ? short(period.from) : table.unit === "week" ? (period.from === period.to ? short(period.from) : `${short(period.from)} – ${short(period.to)}`) : table.unit === "month" ? formatMonth(period.from) : period.from.slice(0, 4);
  const pace = paceSentence(outlook);

  return (
    <Modal title="Postęp rękopisu" description={shelf} wide onClose={onClose}>
      {(recent.earlier || lines.length > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          {recent.earlier && (
            <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={whole ? "whole" : "recent"} onValueChange={(next) => next && setWhole(next === "whole")} aria-label="Zakres wykresu">
              <ToggleGroupItem value="recent" className="px-2.5 whitespace-nowrap">
                Od {dayShortYear.format(at(shiftDay(recent.from, 1))).replace(".", "")}
              </ToggleGroupItem>
              <ToggleGroupItem value="whole" className="px-2.5 whitespace-nowrap">
                Cała historia
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {lines.length > 1 && <Legend items={legend} />}
        </div>
      )}
      <TrendChart
        lines={lines}
        span={span}
        level={{ value: outlook.goal, name: "cel" }}
        marks={marks}
        ticks={ticks}
        read={read}
        start={frame.past}
        surface="var(--popover)"
        label={`Postęp rękopisu książki „${shelf}”: ${formatNumber(total)} z ${formatNumber(outlook.goal)} słów celu. Strzałki wybierają dzień.`}
      />
      <div className="flex flex-col gap-1.5 text-sm leading-relaxed" data-testid="progress-words">
        <p>{stateSentence(outlook)}</p>
        {pace && <p>{pace}</p>}
        <p className="text-xs text-muted-foreground">{PROGRESS_DEFINITION}</p>
      </div>
      <Collapsible className="overflow-hidden rounded-lg border">
        <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 bg-muted/50 px-3 py-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
          <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden />
          Liczby {EACH[table.unit]}
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t">
          <table className="w-full text-sm" data-testid="progress-table">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Okres</th>
                <th className="px-3 py-2 text-right font-medium">Zmiana</th>
                <th className="px-3 py-2 text-right font-medium">Rękopis</th>
              </tr>
            </thead>
            <tbody>
              {table.periods.map((period) => (
                <tr key={period.from} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-2">{periodName(period)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{signed(period.change)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{formatNumber(period.words)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CollapsibleContent>
      </Collapsible>
    </Modal>
  );
}

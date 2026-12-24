import { ChevronDown, ChevronUp } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { NEAR_WORDS, SENTENCE_BOUNDS, type StyleRange, type StyleReport, type Work, excerpt, styleOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { plural, pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";
import type { EditorHandle } from "./Editor.tsx";
import { BarList } from "./charts.tsx";
import { Hint, Panel } from "./ui.tsx";

/** Po tylu milisekundach bez pisania panel liczy tekst na nowo. */
const RECOUNT_MS = 400;
/** Okno węższe niż próg, od którego panel stoi obok tekstu: panel zakrywa wtedy tekst. */
const COVERS_TEXT = "(max-width: 1279px)";
/** Tyle powtórzeń widać od razu; reszta czeka pod przyciskiem. */
const ECHOES_SHOWN = 12;
/** Odstępy do wyboru: to samo zdanie, sąsiednie zdania, akapit. */
const NEAR_OPTIONS = [15, NEAR_WORDS, 60] as const;
/**
 * O tyle znaków wskazane powtórzenie może się przesunąć, gdy panel był zamknięty, a autor pisał.
 * Niewiele: powtórzenie, które autor poprawił, nie ma się odnaleźć w sąsiednim akapicie.
 */
const ANCHOR_SLACK = 200;

/** Wybrane znalezisko: zdanie, powtórzenie w pobliżu albo jedno z najczęstszych słów. */
export interface StylePick {
  kind: "sentence" | "echo" | "word";
  /** Rdzeń słowa; dla zdania pusty. */
  stem: string;
  /** Które wystąpienie jest bieżące. */
  at: number;
}

/**
 * Ostatnio wskazane miejsce w każdym tekście. Na telefonie panel zakrywa tekst i po skoku się zamyka,
 * więc po ponownym otwarciu lista wraca tam, gdzie autor skończył. `anchor` to położenie znaleziska,
 * a `near` odstęp, przy którym autor je wskazał: powtórzenie znalezione przy 60 słowach przy 30 nie istnieje.
 */
const remembered = new Map<string, { pick: StylePick; anchor: number; near: number }>();

/** Odstęp, który autor ostatnio wybrał na tym urządzeniu: kto szuka powtórzeń w całym akapicie, nie wybiera go przy każdym otwarciu. */
const NEAR_KEY = "skryba.style.near";
const lastNear = (): number => NEAR_OPTIONS.find((option) => String(option) === localStorage.getItem(NEAR_KEY)) ?? NEAR_WORDS;
/** Panel otwiera się z odstępem zapamiętanego powtórzenia, a gdy takiego nie ma, z ostatnio wybranym. */
const startNear = (workId: string): number => {
  const kept = remembered.get(workId);
  return kept?.pick.kind === "echo" ? kept.near : lastNear();
};

const spanOf = (ranges: readonly StyleRange[]): StyleRange => [(ranges[0] as StyleRange)[0], (ranges[ranges.length - 1] as StyleRange)[1]];

/**
 * Wystąpienia wybranego znaleziska w świeżo policzonym tekście; `null`, gdy po poprawce już go nie ma.
 * Dla powtórzenia i słowa oddaje tę samą tablicę, którą niesie raport, więc wiersz listy poznaje się po niej.
 */
export function resolvePick(report: StyleReport, pick: StylePick, anchor: number): readonly StyleRange[] | null {
  if (pick.kind === "word") return report.frequent.find((word) => word.stem === pick.stem)?.ranges ?? null;
  if (pick.kind === "sentence") {
    const sentence = report.longest.find((found) => found.from <= anchor && anchor < found.to);
    return sentence ? [[sentence.from, sentence.to]] : null;
  }
  let best: readonly StyleRange[] | null = null;
  let distance = ANCHOR_SLACK;
  for (const echo of report.echoes) {
    if (echo.stem !== pick.stem) continue;
    const [from, to] = spanOf(echo.ranges);
    const away = anchor < from ? from - anchor : anchor > to ? anchor - to : 0;
    if (away <= distance) {
      best = echo.ranges;
      distance = away;
    }
  }
  return best;
}

const LENGTH_LABELS = [`do ${SENTENCE_BOUNDS[0]} słów`, ...SENTENCE_BOUNDS.slice(1).map((bound, index) => `${(SENTENCE_BOUNDS[index] as number) + 1}–${bound}`), `ponad ${SENTENCE_BOUNDS[SENTENCE_BOUNDS.length - 1]}`];

const decimal = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });

const ROW = "flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2.5";
const ROW_CHOSEN = "bg-primary-soft hover:bg-primary-soft";

interface Analysis {
  /** Treść, z której powstał raport: położenia w raporcie dotyczą jej, nie tego, co autor dopisał potem. */
  text: string;
  report: StyleReport;
}

/**
 * Styl tekstu policzony na urządzeniu: długość zdań, powtórzenia w pobliżu i najczęstsze słowa.
 * Nic stąd nie idzie do Claude ani na serwer, więc panel działa też bez sieci i w wersji pokazowej.
 * `onLeave` zamyka panel po skoku na wąskim ekranie i zostawia wyróżnienia w tekście.
 */
export function StylePanel({ work, editor, onClose, onLeave }: { work: Work; editor: RefObject<EditorHandle | null>; onClose(): void; onLeave(): void }) {
  const analyse = (near: number): Analysis => {
    const text = editor.current?.getText() ?? work.text;
    return { text, report: styleOf(text, { near }) };
  };
  const [near, setNear] = useState<number>(() => startNear(work.id));
  const nearNow = useRef(near);
  const [{ text, report }, setAnalysis] = useState<Analysis>(() => analyse(near));
  const [pick, setPick] = useState<StylePick | null>(() => remembered.get(work.id)?.pick ?? null);
  const anchor = useRef(remembered.get(work.id)?.anchor ?? 0);
  const [allEchoes, setAllEchoes] = useState(() => {
    const kept = remembered.get(work.id);
    if (kept?.pick.kind !== "echo") return false;
    const found = resolvePick(report, kept.pick, kept.anchor);
    return report.echoes.findIndex((echo) => echo.ranges === found) >= ECHOES_SHOWN;
  });
  /** Panel ustąpił tekstowi po skoku: wyróżnienia zostają w tekście, zamiast znikać razem z panelem. */
  const left = useRef(false);
  const list = useRef<HTMLDivElement>(null);

  const select = (next: StylePick | null) => {
    setPick(next);
    if (next) remembered.set(work.id, { pick: next, anchor: anchor.current, near: nearNow.current });
    else remembered.delete(work.id);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `analyse` czyta bieżącą treść edytora przy każdym wołaniu
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = editor.current?.watch((docChanged, mapPos) => {
      if (!docChanged) return;
      anchor.current = mapPos(anchor.current, 1);
      const kept = remembered.get(work.id);
      if (kept) kept.anchor = anchor.current;
      clearTimeout(timer);
      timer = setTimeout(() => setAnalysis(analyse(nearNow.current)), RECOUNT_MS);
    });
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [editor, work.id]);

  const ranges = useMemo(() => (pick ? resolvePick(report, pick, anchor.current) : null), [report, pick]);

  // Znalezisko, którego po poprawce już nie ma, przestaje być wybrane.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `select` zmienia tylko stan tego panelu
  useEffect(() => {
    if (pick && !ranges) select(null);
  }, [pick, ranges]);

  useEffect(() => {
    const active = pick && ranges ? Math.min(pick.at, ranges.length - 1) : -1;
    editor.current?.setMarks((ranges ?? []).map(([from, to], index) => ({ from, to, active: index === active })));
  }, [ranges, pick, editor]);

  useEffect(() => {
    const handle = editor.current;
    return () => {
      if (!left.current) handle?.setMarks([]);
    };
  }, [editor]);

  // Po ponownym otwarciu lista wraca do znaleziska, przy którym autor skończył.
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "center" });
  }, []);

  /** Prowadzi do wystąpienia `at` wskazanego znaleziska. */
  const show = (kind: StylePick["kind"], stem: string, found: readonly StyleRange[], at: number) => {
    const handle = editor.current;
    const target = found[at];
    if (!handle || !target) return;
    // Autor dopisał coś przed chwilą i raport jeszcze tego nie widzi: położenia byłyby przesunięte.
    if (handle.getText() !== text) {
      setAnalysis(analyse(near));
      return;
    }
    anchor.current = (found[0] as StyleRange)[0];
    select({ kind, stem, at });
    handle.reveal(target[0], target[1]);
    // Na węższym ekranie panel zasłania tekst, więc po skoku ustępuje mu miejsca, a wyróżnienia zostają.
    if (window.matchMedia(COVERS_TEXT).matches) {
      left.current = true;
      handle.setMarks(found.map(([from, to], index) => ({ from, to, active: index === at })));
      onLeave();
      // Na ekranie dotykowym fokus w tekście wysunąłby klawiaturę na to, co autor chce obejrzeć.
      if (!window.matchMedia("(pointer: coarse)").matches) handle.focus();
    }
  };

  /** Kolejne naciśnięcie tego samego znaleziska prowadzi do jego następnego wystąpienia. */
  const choose = (kind: StylePick["kind"], stem: string, found: readonly StyleRange[], chosen: boolean) => show(kind, stem, found, chosen && pick ? (pick.at + 1) % found.length : 0);

  const step = (delta: 1 | -1) => {
    if (!pick || !ranges) return;
    show(pick.kind, pick.stem, ranges, (Math.min(pick.at, ranges.length - 1) + delta + ranges.length) % ranges.length);
  };

  const echoes = allEchoes ? report.echoes : report.echoes.slice(0, ECHOES_SHOWN);
  const pickedWord = pick?.kind === "word" && ranges ? report.frequent.find((word) => word.stem === pick.stem) : undefined;

  return (
    <Panel title="Styl" onClose={onClose}>
      <Hint>Policzone na tym urządzeniu, bez Claude i bez sieci. To miejsca do obejrzenia, a nie błędy: o tym, co zostaje, decydujesz Ty.</Hint>
      {report.sentences === 0 ? (
        <Hint>W tym tekście nie ma jeszcze zdań do policzenia.</Hint>
      ) : (
        <div ref={list} className="flex flex-col gap-6">
          <section className="flex flex-col gap-3" aria-label="Zdania">
            <p className="label">Zdania</p>
            <p className="text-sm" data-testid="style-summary">
              {plural(report.sentences, "zdanie", "zdania", "zdań")} · średnio {decimal.format(report.mean)} {Number.isInteger(report.mean) ? pluralForm(report.mean, "słowo", "słowa", "słów") : "słowa"} · połowa ma najwyżej {decimal.format(report.median)}
            </p>
            <BarList rows={report.lengths.map((value, index) => ({ name: LENGTH_LABELS[index] as string, value }))} color="var(--chart-extra)" format={formatNumber} empty="Brak zdań." />
            <div className="flex flex-col gap-1">
              <p className="label">Najdłuższe</p>
              <ul className="flex flex-col gap-1">
                {report.longest.map((sentence) => {
                  const chosen = pick?.kind === "sentence" && ranges?.[0]?.[0] === sentence.from;
                  return (
                    <li key={sentence.from}>
                      <button
                        type="button"
                        aria-pressed={chosen}
                        aria-label={`Zdanie, ${plural(sentence.words, "słowo", "słowa", "słów")}: ${excerpt(text.slice(sentence.from, sentence.to), 90)}`}
                        className={cn(ROW, chosen && ROW_CHOSEN)}
                        onClick={() => show("sentence", "", [[sentence.from, sentence.to]], 0)}
                      >
                        <span className="w-8 shrink-0 text-right font-medium tabular-nums">{sentence.words}</span>
                        <span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">{excerpt(text.slice(sentence.from, sentence.to), 90)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          <section className="flex flex-col gap-3" aria-label="Powtórzenia w pobliżu">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="label">Powtórzenia w pobliżu</p>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={String(near)}
                onValueChange={(next) => {
                  if (!next) return;
                  nearNow.current = Number(next);
                  localStorage.setItem(NEAR_KEY, next);
                  const fresh = analyse(nearNow.current);
                  // Wskazane powtórzenie, które przy nowym odstępie dalej istnieje, zostaje wskazane już z nim,
                  // na tym samym wystąpieniu: szersze powtórzenie zaczyna się wcześniej, więc numer się przesuwa.
                  const kept = remembered.get(work.id);
                  if (kept) kept.near = nearNow.current;
                  const active = pick && ranges ? ranges[Math.min(pick.at, ranges.length - 1)] : undefined;
                  const found = pick && active ? resolvePick(fresh.report, pick, anchor.current) : null;
                  const at = found && active ? found.findIndex(([from]) => from === active[0]) : -1;
                  if (pick && found && at >= 0) {
                    anchor.current = (found[0] as StyleRange)[0];
                    select({ ...pick, at });
                  }
                  setNear(nearNow.current);
                  setAnalysis(fresh);
                }}
                aria-label="Największy odstęp między powtórzeniami, w słowach"
              >
                {NEAR_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option} value={String(option)} aria-label={`do ${option} słów`} className="px-2.5 tabular-nums">
                    {option}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            {report.echoes.length === 0 ? (
              <Hint>Żadne słowo nie wraca w odstępie do {near} słów. Słów pomocniczych, imion i nazw panel nie liczy.</Hint>
            ) : (
              <>
                <p className="text-sm text-muted-foreground" data-testid="style-echoes">
                  {plural(report.echoes.length, "miejsce", "miejsca", "miejsc")}, w {report.echoes.length === 1 ? "którym" : "których"} to samo słowo wraca w odstępie do {near} słów. Bez słów pomocniczych, imion i nazw.
                </p>
                <ul className="flex flex-col gap-1">
                  {echoes.map((echo) => {
                    const chosen = pick?.kind === "echo" && ranges === echo.ranges;
                    return (
                      <li key={(echo.ranges[0] as StyleRange)[0]}>
                        <button
                          type="button"
                          aria-pressed={chosen}
                          aria-label={`Powtórzenie „${echo.word}”: ${echo.ranges.length} razy${echo.forms.length > 1 ? ` (${echo.forms.join(", ")})` : ""}`}
                          className={cn(ROW, chosen && ROW_CHOSEN)}
                          onClick={() => choose("echo", echo.stem, echo.ranges, chosen)}
                        >
                          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                            <span className="font-medium">{echo.word}</span>
                            {echo.forms.length > 1 && <span className="text-muted-foreground"> · {echo.forms.join(", ")}</span>}
                          </span>
                          <span className="shrink-0 text-muted-foreground tabular-nums">{echo.ranges.length}×</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {!allEchoes && report.echoes.length > ECHOES_SHOWN && (
                  <Button variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={() => setAllEchoes(true)}>
                    Pokaż wszystkie ({report.echoes.length})
                  </Button>
                )}
              </>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-label="Najczęstsze słowa">
            <p className="label">Najczęstsze słowa</p>
            {report.frequent.length === 0 ? (
              <Hint>Żadne słowo poza pomocniczymi nie pada tu dwa razy.</Hint>
            ) : (
              <>
                <ul className="flex flex-wrap gap-1.5">
                  {report.frequent.map((word) => {
                    const chosen = pick?.kind === "word" && pick.stem === word.stem;
                    return (
                      <li key={word.stem}>
                        <Button
                          variant={chosen ? "secondary" : "outline"}
                          size="sm"
                          aria-pressed={chosen}
                          aria-label={`Słowo „${word.word}”: ${word.count} razy`}
                          title={word.forms.length > 1 ? word.forms.join(", ") : undefined}
                          onClick={() => choose("word", word.stem, word.ranges, chosen)}
                          className="h-auto min-h-7 py-1 font-normal pointer-coarse:min-h-9"
                        >
                          {word.word} <span className="text-muted-foreground tabular-nums">{word.count}</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                {pickedWord && pick && ranges && (
                  <div className="flex items-center gap-1 rounded-lg bg-muted py-1 pr-1 pl-3 text-sm" data-testid="style-word">
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      „{pickedWord.word}”: {Math.min(pick.at, ranges.length - 1) + 1} z {ranges.length}
                      {pickedWord.forms.length > 1 && <span className="text-muted-foreground"> · {pickedWord.forms.join(", ")}</span>}
                    </span>
                    <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Poprzednie wystąpienie słowa">
                      <ChevronUp />
                    </Button>
                    <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Następne wystąpienie słowa">
                      <ChevronDown />
                    </Button>
                  </div>
                )}
                <Hint>Odmiany jednego słowa liczą się razem. Bez słów pomocniczych, imion i nazw.</Hint>
              </>
            )}
          </section>
        </div>
      )}
    </Panel>
  );
}

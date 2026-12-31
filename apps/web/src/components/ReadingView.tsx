import { ArrowLeft, Pause, Play, Square } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Work, parseBlocks, speechLine, speechPieces, typeset, typesetBlocks } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHold } from "../lib/busy.ts";
import { useCommands } from "../lib/keys.ts";
import { returnFocus } from "../lib/focus.ts";
import { type Reader, SPEECH_RATES, type SpeechState, createReader, setSpeechPrefs, speechEngine, speechPrefs, watchVoices } from "../lib/speech.ts";
import { workSource } from "../views/Compile.tsx";
import { Blocks } from "./Blocks.tsx";
import { keepOpenForNotice } from "./ui.tsx";

/** Numery „bloków” spoza treści: nagłówek tekstu i wiersz z godziną i miejscem. Treść liczy się od zera. */
const HEADING = -2;
const FACTS = -1;

const IDLE: SpeechState = { status: "idle", piece: -1, block: null, problem: null };
const idle = () => IDLE;
const never = () => () => {};

/**
 * Akapit, który głos właśnie czyta, dostaje tło. Cień w tym samym kolorze poszerza je poza tekst bez
 * ruszania układu: odstęp w środku zatrzymałby marginesy akapitu i tekst skakałby przy każdej zmianie.
 */
const READ =
  "rounded-sm transition-[background-color,box-shadow] duration-200 motion-reduce:transition-none data-[now]:bg-(--read-now) data-[now]:shadow-[0_0_0_0.45rem_var(--read-now)]";

const rateLabel = (rate: number) => `${String(rate).replace(".", ",")}×`;
/**
 * Zdanie przy przycisku: skąd czytanie rusza i dokąd tekst trafia. Synteza mowy to sprawa przeglądarki,
 * więc do Claude ani na serwer nie idzie nic; głos, który nie działa na urządzeniu, dostaje jednak tekst
 * od przeglądarki, i autor ma o tym wiedzieć, zanim naciśnie. Nazwa głosu stoi w zdaniu tylko wtedy,
 * gdy nie ma jej obok na liście wyboru.
 */
function privacyNote(voice: SpeechSynthesisVoice, listed: boolean): string {
  if (voice.localService) return `Czyta głos tego urządzenia${listed ? "" : ` (${voice.name})`}, od akapitu u góry ekranu. Tekst nie trafia do AI ani na serwer.`;
  const lead = listed ? "Czytanie zaczyna się od akapitu u góry ekranu." : `Czyta głos ${voice.name}, od akapitu u góry ekranu.`;
  return `${lead} Ten głos może działać przez internet: wtedy przeglądarka wysyła czytany tekst jego dostawcy. Do AI ani na serwer Skryby tekst nie trafia.`;
}

/** Głos, który nie działa na urządzeniu, mówi o tym już na liście: wysyła czytany tekst swojemu dostawcy. */
const voiceLabel = (voice: SpeechSynthesisVoice) => `${voice.name}${voice.localService ? "" : " (przez internet)"}`;
const sameVoices = (a: SpeechSynthesisVoice[], b: SpeechSynthesisVoice[]) => a.length === b.length && a.every((voice, index) => voice.voiceURI === b[index]?.voiceURI);

/**
 * Widok do czytania jednego tekstu: proza złożona tak jak w pliku (ten sam parser, ta sama polska
 * typografia, ten sam nagłówek z datą co „Pobierz jako plik”), bez narzędzi edytora, pismem i szerokością
 * z ustawień składu na tym urządzeniu. Stąd „Czytaj na głos” głosem urządzenia (`lib/speech.ts`).
 *
 * Każdy blok stoi we własnym elemencie z numerem (`data-read`), bo czytanie wyróżnia akapit po numerze
 * bloku. Ramkę dokłada `wrap`, a `Blocks` dostaje cały tekst naraz: przypis z końca musi mieć ten sam cel
 * przejścia co jego odsyłacz w zdaniu. Głos przypisów, obrazów i uwag nie czyta (`speech.ts`).
 */
export function ReadingView({ work, text, onClose }: { work: Work; text: string; onClose(): void }) {
  // Otwarty widok to coś w toku: aplikacja nie przeładowuje się pod nim w pół zdania.
  useHold(true);
  const chapter = useMemo(() => workSource(work, text).chapters[0], [work, text]);
  const heading = useMemo(() => typeset(chapter?.title ?? ""), [chapter]);
  const facts = useMemo(() => typeset(chapter?.note ?? ""), [chapter]);
  const blocks = useMemo(() => typesetBlocks(parseBlocks(text)), [text]);
  const spoken = useMemo(() => speechPieces(blocks), [blocks]);
  const pieces = useMemo(() => [...speechLine(heading, HEADING), ...speechLine(facts, FACTS), ...spoken], [heading, facts, spoken]);
  const body = useMemo(
    () => (
      <Blocks
        blocks={blocks}
        wrap={(block, index) => (
          <div data-read={index} className={READ}>
            {block}
          </div>
        )}
      />
    ),
    [blocks],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const engine = useMemo(() => speechEngine(), []);
  const [voices, setVoices] = useState<{ list: SpeechSynthesisVoice[]; settled: boolean }>({ list: [], settled: false });
  useEffect(() => {
    if (!engine) return;
    return watchVoices(engine.synth, (list, settled) => setVoices((current) => (current.settled === settled && sameVoices(current.list, list) ? current : { list, settled })));
  }, [engine]);
  const [prefs, setPrefs] = useState(speechPrefs);
  const voice = voices.list.find((candidate) => candidate.voiceURI === prefs.voice) ?? voices.list[0] ?? null;
  const voiceNow = useRef(voice);
  voiceNow.current = voice;
  const rateNow = useRef(prefs.rate);
  rateNow.current = prefs.rate;

  const [reader, setReader] = useState<Reader | null>(null);
  useEffect(() => {
    if (!engine) return;
    const next = createReader(engine, pieces, { voice: voiceNow.current, rate: rateNow.current });
    setReader(next);
    // Przeglądarka potrafi mówić dalej po wyjściu ze strony: zamknięcie widoku i strony ucisza głos.
    const hush = () => next.stop();
    window.addEventListener("pagehide", hush);
    return () => {
      window.removeEventListener("pagehide", hush);
      next.dispose();
      setReader((current) => (current === next ? null : current));
    };
  }, [engine, pieces]);
  const state = useSyncExternalStore(reader ? reader.subscribe : never, reader ? reader.state : idle);

  // Lista głosów przychodzi czasem drugi raz z tymi samymi głosami: liczy się adres głosu, nie obiekt.
  const voiceUri = voice?.voiceURI ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: nowy obiekt tego samego głosu nie jest zmianą głosu
  useEffect(() => {
    reader?.setVoice(voiceNow.current);
  }, [reader, voiceUri]);

  // Wyróżnienie idzie prosto do elementu: tekst bywa długi, a zmienia się jeden akapit.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    for (const lit of root.querySelectorAll("[data-now]")) lit.removeAttribute("data-now");
    if (state.block === null) return;
    const target = root.querySelector<HTMLElement>(`[data-read="${state.block}"]`);
    if (!target) return;
    target.setAttribute("data-now", "");
    if (state.status !== "speaking") return;
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [state.block, state.status]);

  /** Kawałek, od którego zacząć: pierwszy z bloku widocznego u góry ekranu, a na początku tekstu od nagłówka. */
  const firstVisible = (): number => {
    const root = scroller.current;
    if (!root || root.scrollTop <= 4) return 0;
    const top = root.getBoundingClientRect().top;
    for (const element of root.querySelectorAll<HTMLElement>("[data-read]")) {
      if (element.getBoundingClientRect().bottom <= top + 8) continue;
      const block = Number(element.dataset.read);
      const index = pieces.findIndex((piece) => piece.block >= block);
      return index < 0 ? 0 : index;
    }
    return 0;
  };

  const setRate = (rate: number) => {
    setSpeechPrefs({ rate });
    setPrefs((current) => ({ ...current, rate }));
    reader?.setRate(rate);
  };
  const setVoice = (uri: string) => {
    setSpeechPrefs({ voice: uri });
    setPrefs((current) => ({ ...current, voice: uri }));
  };

  // Skrót, który otworzył ten widok, także go zamyka: zgłasza go samo okno, więc nie milknie pod nim.
  useCommands({ reading: onClose }, true, "window");

  const speaking = state.status === "speaking";
  const paused = state.status === "paused";
  // Lista głosów przychodzi po chwili: do tego czasu pasek nie udaje ani braku głosu, ani gotowości.
  const waiting = engine !== null && !voice && !voices.settled;

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onInteractOutside={keepOpenForNotice}
          // Fokus idzie do tekstu, żeby strzałki i spacja od razu go przewijały.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            scroller.current?.focus();
          }}
          onCloseAutoFocus={returnFocus}
          className="fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none safe-x"
        >
          {/* `safe-top` i `safe-bottom` ustawiają cały odstęp od krawędzi ekranu, więc własny odstęp belki stoi poziom niżej. */}
          <header className="shrink-0 border-b safe-top">
            <div className="flex min-h-12 items-center gap-2 px-2 py-1">
              <DialogPrimitive.Close asChild>
                <Button variant="ghost">
                  <ArrowLeft data-icon="inline-start" /> Wróć do pisania
                </Button>
              </DialogPrimitive.Close>
              <DialogPrimitive.Title className="sr-only">Widok do czytania</DialogPrimitive.Title>
            </div>
          </header>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: przewijany tekst musi dać się przewijać klawiaturą */}
          <div ref={scroller} tabIndex={0} role="region" aria-label="Tekst do czytania" className="min-h-0 flex-1 overflow-y-auto px-5 pt-8 pb-16 outline-none md:pt-12">
            <article
              className="reading mx-auto break-words [--read-now:color-mix(in_srgb,var(--primary)_13%,transparent)]"
              style={{ maxWidth: "var(--editor-width)", fontFamily: "var(--editor-font)", fontSize: "var(--editor-size)", lineHeight: "var(--editor-leading)" }}
            >
              {heading && (
                <h1 data-read={HEADING} className={`mb-[0.5em] text-[1.55em] leading-tight font-semibold ${READ}`}>
                  {heading}
                </h1>
              )}
              {facts && (
                <p data-read={FACTS} className={`text-muted-foreground italic ${READ}`}>
                  {facts}
                </p>
              )}
              {blocks.length > 0 ? body : <p className="text-ink-3 italic">Ten tekst jest jeszcze pusty.</p>}
            </article>
          </div>
          {spoken.length > 0 && !waiting && (
            <footer className="shrink-0 border-t bg-card safe-bottom" aria-label="Czytanie na głos">
              {/* Pasek trzyma się kolumny tekstu, żeby przycisk stał pod akapitami, a nie obok nich. */}
              <div className="mx-auto flex flex-col gap-2.5 px-5 py-3" style={{ maxWidth: "calc(var(--editor-width) + 2.5rem)" }}>
                {!engine ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">Ta przeglądarka nie ma syntezy mowy, więc nie przeczyta tu tekstu na głos.</p>
                ) : !voice ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">To urządzenie nie ma polskiego głosu, więc nie przeczyta tu tekstu na głos; głos dodaje się w ustawieniach systemu.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                      <div className="flex items-center gap-2">
                        <Button
                          onClick={() => {
                            if (speaking) reader?.pause();
                            else if (paused) reader?.resume();
                            else reader?.start(firstVisible());
                          }}
                        >
                          {speaking ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                          {speaking ? "Wstrzymaj" : paused ? "Wznów" : "Czytaj na głos"}
                        </Button>
                        {(speaking || paused) && (
                          <Button variant="outline" onClick={() => reader?.stop()}>
                            <Square data-icon="inline-start" /> Zatrzymaj
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span id="read-rate" className="label">
                          Tempo
                        </span>
                        <ToggleGroup type="single" variant="outline" spacing={0} aria-labelledby="read-rate" value={String(prefs.rate)} onValueChange={(next) => next && setRate(Number(next))}>
                          {SPEECH_RATES.map((rate) => (
                            <ToggleGroupItem key={rate} value={String(rate)} aria-label={`tempo ${rateLabel(rate)}`} className="px-2 tabular-nums">
                              {rateLabel(rate)}
                            </ToggleGroupItem>
                          ))}
                        </ToggleGroup>
                      </div>
                      {voices.list.length > 1 && (
                        <div className="flex min-w-0 items-center gap-2">
                          <span id="read-voice" className="label">
                            Głos
                          </span>
                          <Select value={voice.voiceURI} onValueChange={setVoice}>
                            {/* Nazwa głosu bywa długa („Microsoft … Online (Natural) - Polish (Poland)”): w polu jest skracana, na liście łamie się w wiersze. */}
                            <SelectTrigger aria-labelledby="read-voice" className="max-w-[min(15rem,58vw)] min-w-0 *:data-[slot=select-value]:min-w-0">
                              <SelectValue>
                                <span className="min-w-0 truncate">{voiceLabel(voice)}</span>
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent className="max-w-[calc(100vw-1.5rem)]">
                              {voices.list.map((candidate) => (
                                <SelectItem key={candidate.voiceURI} value={candidate.voiceURI} className="break-words">
                                  {voiceLabel(candidate)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                    {state.problem && (
                      <p className="text-sm leading-relaxed text-del" role="alert">
                        {state.problem}
                      </p>
                    )}
                    {!speaking && !paused && <p className="text-xs leading-relaxed text-muted-foreground">{privacyNote(voice, voices.list.length > 1)}</p>}
                  </>
                )}
              </div>
            </footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

import type { SpeechPiece } from "@skryba/core";

/**
 * Czytanie na głos syntezą mowy urządzenia (`speechSynthesis`). Tekst idzie do głosu kawałkami
 * (`speechPieces` w `packages/core/src/speech.ts`), po jednym: następny rusza, gdy poprzedni się skończy.
 *
 * Sterownik używa tylko `speak` i `cancel`. Wbudowane `pause` i `resume` zachowują się na każdym
 * urządzeniu inaczej (na Androidzie wstrzymanie kończy wypowiedź, w Chrome długa pauza nie daje się
 * wznowić), więc wstrzymanie to tutaj przerwanie z zapamiętanym miejscem, a wznowienie to nowa wypowiedź
 * od ostatniego słowa, które głos zaczął, albo od początku kawałka, gdy przeglądarka nie mówi, które to
 * słowo. Tak samo działa zmiana tempa i głosu w trakcie czytania.
 */

export interface SpeechEngine {
  synth: SpeechSynthesis;
  Utterance: typeof SpeechSynthesisUtterance;
}

/** Synteza mowy tej przeglądarki albo `null`, gdy jej nie ma. Sprawdzana przy użyciu, nie przy starcie aplikacji. */
export function speechEngine(): SpeechEngine | null {
  if (typeof window === "undefined") return null;
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  const Utterance = window.SpeechSynthesisUtterance as typeof SpeechSynthesisUtterance | undefined;
  if (!synth || typeof synth.speak !== "function" || typeof synth.getVoices !== "function" || typeof Utterance !== "function") return null;
  return { synth, Utterance };
}

const isPolish = (voice: SpeechSynthesisVoice): boolean => /^pl(?:$|[-_])/i.test(voice.lang);
/** Lepsze głosy systemu mają to w nazwie (Apple: „rozszerzony”, „premium”; Microsoft: „Natural”). */
const BETTER = /premium|enhanced|rozszerz|ulepsz|natural/i;

/**
 * Polskie głosy urządzenia, najlepszy pierwszy: głos działający na urządzeniu przed takim, który wysyła
 * tekst swojemu dostawcy, a wśród nich lepszy przed zwykłym.
 */
export function polishVoices(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices
    .map((voice, index) => ({ voice, index }))
    .filter(({ voice }) => isPolish(voice))
    .sort(
      (a, b) =>
        Number(b.voice.localService) - Number(a.voice.localService) ||
        Number(BETTER.test(b.voice.name)) - Number(BETTER.test(a.voice.name)) ||
        Number(b.voice.default) - Number(a.voice.default) ||
        a.index - b.index,
    )
    .map(({ voice }) => voice);
}

/** Po tylu milisekundach bez polskiego głosu uznajemy, że urządzenie go nie ma. Lista głosów przychodzi z opóźnieniem. */
export const VOICE_WAIT_MS = 1500;

/**
 * Podaje polskie głosy teraz i za każdym razem, gdy przeglądarka doczyta listę. `settled` mówi, że czas
 * oczekiwania minął: dopiero wtedy brak głosu jest brakiem, a nie listą, która jeszcze nie przyszła.
 */
export function watchVoices(synth: SpeechSynthesis, onChange: (voices: SpeechSynthesisVoice[], settled: boolean) => void): () => void {
  let settled = false;
  let stopped = false;
  const read = () => {
    if (stopped) return;
    let voices: SpeechSynthesisVoice[] = [];
    try {
      voices = polishVoices(synth.getVoices());
    } catch {
      // Przeglądarka, która nie umie podać listy, nie ma głosu, którym dałoby się czytać.
    }
    onChange(voices, settled || voices.length > 0);
  };
  // Starszy Safari nie zgłasza zmiany listy, więc pytamy też sami.
  const timers = [250, 700, VOICE_WAIT_MS].map((ms) =>
    setTimeout(() => {
      if (ms === VOICE_WAIT_MS) settled = true;
      read();
    }, ms),
  );
  synth.addEventListener?.("voiceschanged", read);
  read();
  return () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
    synth.removeEventListener?.("voiceschanged", read);
  };
}

/** Tempa do wyboru; 1 to zwykłe tempo głosu. */
export const SPEECH_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

const KEY = "skryba.speech";

interface Stored {
  rate: number;
  /** Głos wybrany przez autora (`voiceURI`); `null`, gdy zostaje przy tym, który aplikacja uznała za najlepszy. */
  voice: string | null;
}

/** Tempo i głos czytania zapamiętane na tym urządzeniu: głosy są inne na każdym. */
export function speechPrefs(): Stored {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Stored> | null;
    return {
      rate: SPEECH_RATES.includes(stored?.rate as (typeof SPEECH_RATES)[number]) ? (stored?.rate as number) : 1,
      voice: typeof stored?.voice === "string" && stored.voice ? stored.voice : null,
    };
  } catch {
    return { rate: 1, voice: null };
  }
}

export function setSpeechPrefs(patch: Partial<Stored>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...speechPrefs(), ...patch }));
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: czytanie działa, tylko nie pamięta wyboru.
  }
}

export type SpeechStatus = "idle" | "speaking" | "paused";

export interface SpeechState {
  status: SpeechStatus;
  /** Kawałek, który jest czytany albo na którym czytanie stoi; -1 przed początkiem i po końcu. */
  piece: number;
  /** Blok tekstu do wyróżnienia: ten, z którego pochodzi bieżący kawałek. */
  block: number | null;
  /** Dlaczego czytanie się urwało, słowami dla autora. */
  problem: string | null;
}

export interface Reader {
  state(): SpeechState;
  subscribe(listener: () => void): () => void;
  /** Zaczyna od podanego kawałka; bez niego od początku. */
  start(piece?: number): void;
  pause(): void;
  resume(): void;
  stop(): void;
  setRate(rate: number): void;
  setVoice(voice: SpeechSynthesisVoice | null): void;
  /** Ucisza głos i przestaje zgłaszać zmiany: widok został zamknięty. */
  dispose(): void;
}

/** Przerwa między przerwaniem wypowiedzi a następną: Safari gubi wypowiedź zleconą zaraz po `cancel`. */
export const RESTART_MS = 80;

/** Błędy, które znaczą tylko tyle, że wypowiedź została przerwana. */
const QUIET = new Set(["interrupted", "canceled"]);

function problemOf(error: string): string {
  if (error === "network") return "Ten głos działa przez internet, a połączenia teraz nie ma. Wybierz głos urządzenia albo spróbuj później.";
  if (error === "not-allowed") return "Przeglądarka nie pozwoliła zacząć czytania. Naciśnij „Czytaj na głos” jeszcze raz.";
  return "Głos urządzenia przerwał czytanie. Spróbuj jeszcze raz albo wybierz inny głos.";
}

export function createReader(engine: SpeechEngine, pieces: readonly SpeechPiece[], options: { voice: SpeechSynthesisVoice | null; rate: number }): Reader {
  const { synth, Utterance } = engine;
  let state: SpeechState = { status: "idle", piece: -1, block: null, problem: null };
  let voice = options.voice;
  let rate = options.rate;
  /** Numer bieżącej wypowiedzi. Zdarzenia wypowiedzi przerwanych przychodzą po czasie i mają starszy numer. */
  let run = 0;
  /** Od którego znaku kawałka zaczyna się bieżąca wypowiedź. */
  let offset = 0;
  /** Początek ostatniego słowa, które głos zaczął, liczony w znakach kawałka. */
  let heard = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Chrome zbiera wypowiedź, do której nic się nie odwołuje, i jej zdarzenia nie przychodzą. */
  let current: SpeechSynthesisUtterance | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();

  const set = (next: Partial<SpeechState>) => {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  };

  /** Ucisza głos; wypowiedź, która była w toku, przestaje się liczyć. */
  const hush = () => {
    run++;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    current = null;
    try {
      synth.cancel();
    } catch {
      // Głos, który nie daje się uciszyć, i tak już nic od nas nie dostanie.
    }
  };

  const finish = (problem: string | null = null) => {
    run++;
    current = null;
    set({ status: "idle", piece: -1, block: null, problem });
  };

  const utter = (index: number, from: number) => {
    if (disposed) return;
    const piece = pieces[index];
    if (!piece) {
      finish();
      return;
    }
    const id = ++run;
    // Miejsce poza kawałkiem (głos podał dziwną liczbę) znaczy: od początku.
    offset = from > 0 && from < piece.text.length ? from : 0;
    heard = offset;
    const text = piece.text.slice(offset);
    const utterance = new Utterance(text);
    utterance.lang = voice?.lang || "pl-PL";
    if (voice) utterance.voice = voice;
    utterance.rate = rate;
    utterance.onboundary = (event) => {
      if (id !== run || (event.name && event.name !== "word")) return;
      const at = offset + event.charIndex;
      if (Number.isFinite(at) && at > heard && at < piece.text.length) heard = at;
    };
    utterance.onend = () => {
      if (id !== run) return;
      if (index + 1 < pieces.length) utter(index + 1, 0);
      else finish();
    };
    utterance.onerror = (event) => {
      if (id !== run) return;
      // Coś spoza aplikacji przerwało mowę (inna karta, system): czytanie po prostu staje.
      finish(QUIET.has(event.error) ? null : problemOf(event.error));
    };
    current = utterance;
    set({ status: "speaking", piece: index, block: piece.block, problem: null });
    try {
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    } catch {
      if (id === run) finish(problemOf("synthesis-failed"));
    }
  };

  /** Ta sama wypowiedź od ostatniego usłyszanego słowa, już z nowym tempem albo głosem. */
  const restart = () => {
    const index = state.piece;
    const at = heard;
    hush();
    timer = setTimeout(() => {
      timer = null;
      utter(index, at);
    }, RESTART_MS);
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start(piece = 0) {
      if (disposed || pieces.length === 0) return;
      const index = Math.min(Math.max(0, piece), pieces.length - 1);
      // Pierwsza wypowiedź musi wyjść wprost z naciśnięcia przycisku: iPhone nie pozwala zacząć mowy inaczej.
      // Odczekanie po `cancel` jest potrzebne tylko wtedy, gdy coś jeszcze mówi.
      if (state.status === "idle" && !synth.speaking && !synth.pending) {
        utter(index, 0);
        return;
      }
      hush();
      set({ status: "speaking", piece: index, block: pieces[index]?.block ?? null, problem: null });
      timer = setTimeout(() => {
        timer = null;
        utter(index, 0);
      }, RESTART_MS);
    },
    pause() {
      if (state.status !== "speaking") return;
      const at = heard;
      hush();
      heard = at;
      set({ status: "paused" });
    },
    resume() {
      if (state.status !== "paused") return;
      utter(state.piece, heard);
    },
    stop() {
      if (state.status === "idle" && state.problem === null) return;
      hush();
      set({ status: "idle", piece: -1, block: null, problem: null });
    },
    setRate(next) {
      rate = next;
      if (state.status === "speaking") restart();
    },
    setVoice(next) {
      voice = next;
      if (state.status === "speaking") restart();
    },
    dispose() {
      disposed = true;
      hush();
      listeners.clear();
    },
  };
}

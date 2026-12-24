import type { SpeechEngine } from "../src/lib/speech.ts";

/**
 * Synteza mowy na niby: zapisuje, co aplikacja kazała powiedzieć, a test sam mówi, kiedy głos zaczął
 * słowo, skończył wypowiedź albo zawiódł. Przeglądarka w testach nie ma żadnego głosu.
 */

export interface FakeVoice {
  name: string;
  lang?: string;
  local?: boolean;
  default?: boolean;
  uri?: string;
}

export const ZOSIA: FakeVoice = { name: "Zosia", lang: "pl-PL", local: true };
export const SIECIOWY: FakeVoice = { name: "Polski sieciowy", lang: "pl-PL", local: false };
export const SAMANTHA: FakeVoice = { name: "Samantha", lang: "en-US", local: true };

const voiceOf = (voice: FakeVoice): SpeechSynthesisVoice => ({ name: voice.name, lang: voice.lang ?? "pl-PL", localService: voice.local ?? true, default: voice.default ?? false, voiceURI: voice.uri ?? `voice:${voice.name}` });

export class FakeUtterance {
  text: string;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  onboundary: ((event: { name?: string; charIndex: number }) => void) | null = null;
  onend: ((event: object) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text = "") {
    this.text = text;
  }
}

export function fakeSpeech(voices: FakeVoice[] = [ZOSIA]) {
  let list = voices.map(voiceOf);
  const listeners = new Set<() => void>();
  const spoken: FakeUtterance[] = [];
  /** Kolejność wywołań, żeby test widział, czy uciszenie przyszło przed nową wypowiedzią. */
  const calls: string[] = [];
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => list,
    speak(utterance: FakeUtterance) {
      calls.push(`speak:${utterance.text}`);
      spoken.push(utterance);
      synth.speaking = true;
    },
    cancel() {
      calls.push("cancel");
      synth.speaking = false;
      synth.pending = false;
    },
    pause() {
      calls.push("pause");
      synth.paused = true;
    },
    resume() {
      calls.push("resume");
      synth.paused = false;
    },
    addEventListener(type: string, listener: () => void) {
      if (type === "voiceschanged") listeners.add(listener);
    },
    removeEventListener(_type: string, listener: () => void) {
      listeners.delete(listener);
    },
  };
  const last = () => {
    const utterance = spoken.at(-1);
    if (!utterance) throw new Error("Aplikacja nie kazała jeszcze niczego powiedzieć.");
    return utterance;
  };
  return {
    engine: { synth, Utterance: FakeUtterance } as unknown as SpeechEngine,
    synth,
    spoken,
    calls,
    last,
    texts: () => spoken.map((utterance) => utterance.text),
    /** Głos zaczął słowo, które w wypowiedzi stoi od znaku `charIndex`. */
    boundary: (charIndex: number, name: string | undefined = "word", utterance = last()) => utterance.onboundary?.({ ...(name === undefined ? {} : { name }), charIndex }),
    /** Głos doczytał wypowiedź do końca. */
    end(utterance = last()) {
      synth.speaking = false;
      utterance.onend?.({});
    },
    fail(error: string, utterance = last()) {
      synth.speaking = false;
      utterance.onerror?.({ error });
    },
    /** Przeglądarka doczytała listę głosów. */
    setVoices(next: FakeVoice[]) {
      list = next.map(voiceOf);
      for (const listener of [...listeners]) listener();
    },
    listening: () => listeners.size,
    /** Stawia syntezę w oknie, tak jak ma ją przeglądarka. */
    install() {
      Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true, writable: true });
      Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true, writable: true });
    },
  };
}

/** Okno bez syntezy mowy, jak w przeglądarce, która jej nie ma. */
export function removeSpeech(): void {
  Reflect.deleteProperty(window, "speechSynthesis");
  Reflect.deleteProperty(window, "SpeechSynthesisUtterance");
}

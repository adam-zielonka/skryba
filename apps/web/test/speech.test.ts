import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SpeechPiece } from "@skryba/core";
import { RESTART_MS, SPEECH_RATES, VOICE_WAIT_MS, createReader, polishVoices, setSpeechPrefs, speechEngine, speechPrefs, watchVoices } from "../src/lib/speech.ts";
import { SAMANTHA, SIECIOWY, ZOSIA, fakeSpeech, removeSpeech } from "./fake-speech.ts";

const PIECES: SpeechPiece[] = [
  { block: -2, text: "Kantor pamięci" },
  { block: 0, text: "Lena liczy wtorki. Potem zamyka kantor." },
  { block: 0, text: "Witold czeka." },
  { block: 2, text: "Koniec." },
];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  removeSpeech();
});

function reading(pieces = PIECES, rate = 1) {
  const speech = fakeSpeech();
  const voice = speech.synth.getVoices()[0] ?? null;
  const reader = createReader(speech.engine, pieces, { voice, rate });
  const seen: string[] = [];
  reader.subscribe(() => seen.push(`${reader.state().status}:${reader.state().block}`));
  return { speech, reader, seen, voice };
}

test("czyta kawałek po kawałku polskim głosem i kończy po ostatnim", () => {
  const { speech, reader, seen } = reading();
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: null });

  reader.start();
  // Pierwsza wypowiedź wychodzi wprost z naciśnięcia, bez uciszania i bez czekania: inaczej iPhone jej nie zacznie.
  expect(speech.calls).toEqual(["speak:Kantor pamięci"]);
  expect(speech.last()).toMatchObject({ lang: "pl-PL", rate: 1, voice: { name: "Zosia" } });
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 0, block: -2 });

  speech.end();
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 1, block: 0 });
  speech.end();
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 2, block: 0 });
  speech.end();
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 3, block: 2 });
  speech.end();
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: null });
  expect(speech.texts()).toEqual(PIECES.map((piece) => piece.text));
  expect(speech.calls.filter((call) => call === "cancel")).toEqual([]);
  expect(seen).toEqual(["speaking:-2", "speaking:0", "speaking:0", "speaking:2", "idle:null"]);
});

test("wstrzymanie ucisza głos, a wznowienie zaczyna od ostatniego słowa, które głos zaczął", () => {
  const { speech, reader } = reading();
  reader.start(1);
  const first = speech.last();
  speech.boundary(0);
  speech.boundary(5);
  speech.boundary(11); // „wtorki.”
  reader.pause();
  expect(speech.calls.at(-1)).toBe("cancel");
  expect(reader.state()).toMatchObject({ status: "paused", piece: 1, block: 0 });

  // Przerwana wypowiedź zgłasza się po czasie: to nie jest ani koniec kawałka, ani błąd czytania.
  speech.fail("interrupted", first);
  speech.end(first);
  expect(reader.state()).toMatchObject({ status: "paused", piece: 1, problem: null });
  expect(speech.spoken).toHaveLength(1);

  reader.resume();
  expect(speech.last().text).toBe("wtorki. Potem zamyka kantor.");
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 1, block: 0 });
  // Miejsca słów w dalszej części liczą się od początku kawałka, nie wypowiedzi.
  speech.boundary(8); // „Potem” w wypowiedzi, znak 19 kawałka
  reader.pause();
  reader.resume();
  expect(speech.last().text).toBe("Potem zamyka kantor.");
  speech.end();
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 2 });
  expect(speech.last().text).toBe("Witold czeka.");
});

test("głos, który nie mówi, gdzie jest, wznawia od początku kawałka", () => {
  const { speech, reader } = reading();
  reader.start(1);
  reader.pause();
  reader.resume();
  expect(speech.texts()).toEqual([PIECES[1]?.text, PIECES[1]?.text]);
  // Zgłoszenie bez sensu (początek zdania, liczba spoza kawałka, nie-liczba) nie przesuwa miejsca.
  speech.boundary(7, "sentence");
  speech.boundary(4000);
  speech.boundary(Number.NaN);
  reader.pause();
  reader.resume();
  expect(speech.last().text).toBe(PIECES[1]?.text);
  // Głos, który nie nazywa zdarzenia, zgłasza słowa.
  speech.boundary(5, undefined);
  reader.pause();
  reader.resume();
  expect(speech.last().text).toBe("liczy wtorki. Potem zamyka kantor.");
});

test("zmiana tempa w trakcie czytania: ta sama wypowiedź od usłyszanego słowa, po chwili ciszy", () => {
  const { speech, reader } = reading();
  reader.start(1);
  speech.boundary(5);
  reader.setRate(1.5);
  expect(speech.calls.at(-1)).toBe("cancel");
  // Safari gubi wypowiedź zleconą zaraz po uciszeniu, więc nowa wychodzi po chwili.
  expect(speech.spoken).toHaveLength(1);
  expect(reader.state().status).toBe("speaking");
  vi.advanceTimersByTime(RESTART_MS);
  expect(speech.last()).toMatchObject({ text: "liczy wtorki. Potem zamyka kantor.", rate: 1.5 });

  // Dwie zmiany jedna po drugiej dają jedną wypowiedź, z ostatnim tempem.
  reader.setRate(2);
  reader.setRate(0.75);
  vi.advanceTimersByTime(RESTART_MS);
  expect(speech.spoken).toHaveLength(3);
  expect(speech.last()).toMatchObject({ text: "liczy wtorki. Potem zamyka kantor.", rate: 0.75 });

  // Wstrzymanie w tej chwili ciszy nie daje się wyprzedzić zaplanowanej wypowiedzi.
  reader.setRate(1);
  reader.pause();
  vi.advanceTimersByTime(RESTART_MS * 3);
  expect(speech.spoken).toHaveLength(3);
  expect(reader.state().status).toBe("paused");
  reader.resume();
  expect(speech.last()).toMatchObject({ text: "liczy wtorki. Potem zamyka kantor.", rate: 1 });

  // Tempo zmienione przy wstrzymanym i przy zatrzymanym czytaniu obowiązuje od następnej wypowiedzi.
  reader.pause();
  reader.setRate(1.25);
  expect(speech.spoken).toHaveLength(4);
  reader.resume();
  expect(speech.last().rate).toBe(1.25);
  reader.stop();
  reader.setRate(2);
  reader.start();
  expect(speech.last()).toMatchObject({ text: "Kantor pamięci", rate: 2 });
});

test("zmiana głosu działa jak zmiana tempa", () => {
  const speech = fakeSpeech([ZOSIA, SIECIOWY]);
  const [zosia, remote] = speech.synth.getVoices();
  const reader = createReader(speech.engine, PIECES, { voice: zosia ?? null, rate: 1 });
  reader.start(3);
  reader.setVoice(remote ?? null);
  vi.advanceTimersByTime(RESTART_MS);
  expect(speech.last()).toMatchObject({ text: "Koniec.", voice: { name: "Polski sieciowy" } });
});

test("zatrzymanie kończy czytanie, a następne zaczyna od wskazanego kawałka", () => {
  const { speech, reader } = reading();
  reader.start();
  const first = speech.last();
  reader.stop();
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: null });
  expect(speech.calls.at(-1)).toBe("cancel");
  speech.end(first);
  expect(speech.spoken).toHaveLength(1);

  // Numer spoza tekstu znaczy najbliższy kawałek, który istnieje.
  reader.start(99);
  expect(speech.last().text).toBe("Koniec.");
  reader.stop();
  reader.start(-5);
  expect(speech.last().text).toBe("Kantor pamięci");
});

test("start, gdy coś jeszcze mówi: najpierw cisza, potem nowa wypowiedź", () => {
  const { speech, reader } = reading();
  speech.synth.speaking = true;
  reader.start(2);
  expect(speech.calls).toEqual(["cancel"]);
  expect(reader.state()).toMatchObject({ status: "speaking", piece: 2, block: 0 });
  vi.advanceTimersByTime(RESTART_MS);
  expect(speech.calls).toEqual(["cancel", "speak:Witold czeka."]);

  // Start od innego miejsca w trakcie czytania.
  reader.start(3);
  vi.advanceTimersByTime(RESTART_MS);
  expect(speech.last().text).toBe("Koniec.");
  // Przeglądarka została ze wstrzymaną mową po kimś innym: wypowiedź by nie ruszyła.
  reader.stop();
  speech.synth.paused = true;
  reader.start();
  expect(speech.calls.slice(-2)).toEqual(["resume", "speak:Kantor pamięci"]);
});

test("błąd głosu kończy czytanie i mówi autorowi dlaczego", () => {
  const { speech, reader } = reading();
  reader.start();
  speech.fail("synthesis-failed");
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: "Głos urządzenia przerwał czytanie. Spróbuj jeszcze raz albo wybierz inny głos." });

  reader.start();
  expect(reader.state().problem).toBeNull();
  speech.fail("network");
  expect(reader.state().problem).toBe("Ten głos działa przez internet, a połączenia teraz nie ma. Wybierz głos urządzenia albo spróbuj później.");

  reader.start();
  speech.fail("not-allowed");
  expect(reader.state().problem).toBe("Przeglądarka nie pozwoliła zacząć czytania. Naciśnij „Czytaj na głos” jeszcze raz.");
  // „Zatrzymaj” zdejmuje komunikat.
  reader.stop();
  expect(reader.state().problem).toBeNull();

  // Coś spoza aplikacji przerwało mowę: czytanie staje bez komunikatu o błędzie.
  reader.start();
  speech.fail("interrupted");
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: null });
  reader.start();
  speech.fail("canceled");
  expect(reader.state()).toEqual({ status: "idle", piece: -1, block: null, problem: null });
});

test("przeglądarka, która rzuca wyjątkiem przy mówieniu, nie wykłada widoku", () => {
  const { speech, reader } = reading();
  speech.synth.speak = () => {
    throw new Error("zepsuty głos");
  };
  reader.start();
  expect(reader.state()).toMatchObject({ status: "idle", problem: "Głos urządzenia przerwał czytanie. Spróbuj jeszcze raz albo wybierz inny głos." });
  speech.synth.cancel = () => {
    throw new Error("zepsute uciszanie");
  };
  expect(() => reader.stop()).not.toThrow();
});

test("zamknięty widok: głos milknie, a spóźnione zdarzenia i przyciski nic już nie robią", () => {
  const { speech, reader, seen } = reading();
  reader.start();
  const first = speech.last();
  reader.setRate(1.5);
  reader.dispose();
  expect(speech.calls.at(-1)).toBe("cancel");
  const before = seen.length;
  vi.advanceTimersByTime(RESTART_MS * 3);
  speech.end(first);
  reader.start();
  reader.resume();
  expect(speech.spoken).toHaveLength(1);
  expect(seen).toHaveLength(before);
});

test("tekst bez niczego do powiedzenia: start nic nie robi", () => {
  const { speech, reader } = reading([]);
  reader.start();
  expect(speech.calls).toEqual([]);
  expect(reader.state().status).toBe("idle");
  reader.pause();
  reader.resume();
  reader.stop();
  expect(speech.calls).toEqual([]);
});

test("polskie głosy: najpierw głos urządzenia, potem lepszy, potem domyślny", () => {
  const speech = fakeSpeech([
    SAMANTHA,
    { name: "Sieciowy", lang: "pl-PL", local: false, default: true },
    { name: "Zosia", lang: "pl_PL" },
    { name: "Ewa (premium)", lang: "pl-PL" },
    { name: "Krzysztof", lang: "pl", default: true },
    { name: "Zosia (rozszerzony)", lang: "PL-pl" },
    { name: "Plautdietsch", lang: "pdt" },
    { name: "Portugalski", lang: "pt-PT" },
  ]);
  expect(polishVoices(speech.synth.getVoices()).map((voice) => voice.name)).toEqual(["Ewa (premium)", "Zosia (rozszerzony)", "Krzysztof", "Zosia", "Sieciowy"]);
  expect(polishVoices([])).toEqual([]);
});

test("lista głosów przychodzi z opóźnieniem: brak głosu jest brakiem dopiero po odczekaniu", () => {
  const speech = fakeSpeech([]);
  const seen: [string[], boolean][] = [];
  const stop = watchVoices(speech.engine.synth, (voices, settled) => seen.push([voices.map((voice) => voice.name), settled]));
  expect(seen).toEqual([[[], false]]);
  vi.advanceTimersByTime(VOICE_WAIT_MS - 1);
  expect(seen.every(([voices, settled]) => voices.length === 0 && !settled)).toBe(true);
  vi.advanceTimersByTime(1);
  expect(seen.at(-1)).toEqual([[], true]);
  // Głos doinstalowany później też się pojawia.
  speech.setVoices([SAMANTHA, ZOSIA]);
  expect(seen.at(-1)).toEqual([["Zosia"], true]);
  stop();
  expect(speech.listening()).toBe(0);
  const count = seen.length;
  speech.setVoices([ZOSIA, SIECIOWY]);
  expect(seen).toHaveLength(count);

  // Głos od razu na liście: nie ma na co czekać.
  const ready = fakeSpeech([ZOSIA]);
  const first: boolean[] = [];
  const halt = watchVoices(ready.engine.synth, (_voices, settled) => first.push(settled));
  expect(first).toEqual([true]);
  halt();
  const quiet = first.length;
  vi.advanceTimersByTime(VOICE_WAIT_MS * 2);
  expect(first).toHaveLength(quiet);

  // Starsza przeglądarka bez zdarzeń na syntezie: lista i tak dochodzi, bo pytamy sami.
  const old = fakeSpeech([]);
  const bare = { ...old.synth, addEventListener: undefined, removeEventListener: undefined, getVoices: () => old.synth.getVoices() };
  const late: string[][] = [];
  const end = watchVoices(bare as unknown as SpeechSynthesis, (voices) => late.push(voices.map((voice) => voice.name)));
  old.setVoices([ZOSIA]);
  vi.advanceTimersByTime(300);
  expect(late.at(-1)).toEqual(["Zosia"]);
  end();
});

test("synteza mowy przeglądarki: jest albo jej nie ma", () => {
  removeSpeech();
  expect(speechEngine()).toBeNull();
  const speech = fakeSpeech();
  speech.install();
  expect(speechEngine()?.synth).toBe(speech.synth);
  // Okno z atrapą bez mówienia to też brak syntezy.
  Object.defineProperty(window, "speechSynthesis", { value: {}, configurable: true, writable: true });
  expect(speechEngine()).toBeNull();
});

test("tempo i głos zostają na urządzeniu, a zepsuty zapis wraca do zwykłego tempa", () => {
  expect(speechPrefs()).toEqual({ rate: 1, voice: null });
  setSpeechPrefs({ rate: 1.5 });
  setSpeechPrefs({ voice: "voice:Zosia" });
  expect(speechPrefs()).toEqual({ rate: 1.5, voice: "voice:Zosia" });
  expect(SPEECH_RATES).toContain(1.5);
  localStorage.setItem("skryba.speech", JSON.stringify({ rate: 17, voice: 5 }));
  expect(speechPrefs()).toEqual({ rate: 1, voice: null });
  localStorage.setItem("skryba.speech", "{nie");
  expect(speechPrefs()).toEqual({ rate: 1, voice: null });
  localStorage.setItem("skryba.speech", "null");
  expect(speechPrefs()).toEqual({ rate: 1, voice: null });
});

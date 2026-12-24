// Data wpisu z zapisku liczy się w czasie urządzenia autora; test musi mieć strefę inną niż uniwersalna.
process.env.TZ = "Europe/Warsaw";

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Capture, MAX_BLOB_BYTES, type ServerMessage } from "@skryba/core";
import { App } from "../src/App.tsx";
import { createDemoBackend } from "../src/backend/demo.ts";
import { type Backend, BackendError } from "../src/backend/types.ts";
import { joinBelow } from "../src/components/Inbox.tsx";
import { isBusy } from "../src/lib/busy.ts";
import { saveFile } from "../src/lib/download.ts";
import { startRecording } from "../src/lib/media.ts";
import { DEFAULT_PREFS, setPrefs } from "../src/lib/prefs.ts";
import { type Sync, initSync } from "../src/sync.ts";

// Zapis pliku na urządzeniu kończy się w przeglądarce pobraniem; tu wystarczy wiedzieć, co miało zostać zapisane.
vi.mock("../src/lib/download.ts", () => ({ saveFile: vi.fn() }));

let root: Root;
let host: HTMLElement;
let sync: Sync;
/** Adresy podglądów, które okno zwolniło. */
let revoked: string[] = [];

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function until(check: () => boolean, what: string, timeout = 6000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Nie doczekałem się: ${what}\n${document.body.textContent?.slice(0, 600)}`);
    await wait(30);
  }
}

function button(label: string | RegExp, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`Brak przycisku ${label}`);
  return found;
}

const hasButton = (label: string | RegExp, scope: ParentNode = document) => {
  try {
    button(label, scope);
    return true;
  } catch {
    return false;
  }
};

const click = (element: Element) => act(async () => {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
});

async function type(field: Element | null | undefined, value: string): Promise<void> {
  if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLTextAreaElement)) throw new Error("Brak pola do wpisania tekstu");
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function visit(hash: string): Promise<void> {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

async function mount(backend: Backend = createDemoBackend()): Promise<void> {
  location.hash = "#/";
  host = document.createElement("div");
  document.body.append(host);
  sync = initSync(backend);
  root = createRoot(host);
  await act(async () => {
    root.render(<App />);
    await sync.start();
  });
  await until(() => sync.getState().ready && sync.getState().link === "online", "start biblioteki");
}

async function unmount(): Promise<void> {
  await act(async () => root.unmount());
  host.remove();
}

beforeEach(async () => {
  localStorage.clear();
  revoked = [];
  // jsdom nie umie zrobić adresu z własnego pliku; oknu wystarczy jakikolwiek, a test liczy zwolnione.
  let urls = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:proba-${++urls}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
  await mount();
});

afterEach(async () => {
  await unmount();
  setPrefs(DEFAULT_PREFS);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(document, "visibilityState");
});

const library = () => sync.getState().library;
const dialog = () => document.querySelector('[role="dialog"]');
const question = () => document.querySelector('[role="alertdialog"]');
const tab = (name: string) => [...document.querySelectorAll('[role="tab"]')].find((item) => item.textContent?.trim() === name) as HTMLElement;
const panel = (name: string) => document.querySelector(`[role="tabpanel"][aria-label="${name}"]`) as HTMLElement;
const draftField = () => panel("Tekst").querySelector("textarea") as HTMLTextAreaElement;
const card = (captureId: string) => document.querySelector(`article[data-capture="${captureId}"]`) as HTMLElement;
const cardText = (captureId: string) => card(captureId).querySelector("textarea") as HTMLTextAreaElement;
const notice = () => sync.getState().notice?.text ?? "";

async function openCapture(): Promise<void> {
  await click(button("Nowy zapisek"));
  await until(() => dialog() !== null, "okno zapisku");
}

const escape = () =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });

/**
 * Dotknięcie przyciemnionego tła obok okna. Okno zaczyna słuchać takich dotknięć dopiero chwilę po tym,
 * jak się pokazało albo wróciło spod pytania, stąd krótka pauza: palec i tak nie jest szybszy.
 */
async function tapOutside(): Promise<void> {
  await wait(20);
  await act(async () => {
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    if (!overlay) throw new Error("Brak tła okna");
    overlay.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  });
}

/** Wybranie plików w polu, tak jak robi to systemowe okno wyboru. */
async function choose(input: Element | null | undefined, files: File[]): Promise<void> {
  if (!(input instanceof HTMLInputElement)) throw new Error("Brak pola wyboru pliku");
  await act(async () => {
    Object.defineProperty(input, "files", { value: files, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** Mikrofon i MediaRecorder na niby: widać, które strumienie zwolniono i co dostał rejestrator. */
function fakeMedia(options: { refuse?: boolean; broken?: boolean } = {}) {
  const streams: { stopped: boolean }[] = [];
  const recorders: FakeRecorder[] = [];
  const pending: (() => void)[] = [];
  class FakeRecorder {
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    static isTypeSupported = () => true;
    readonly options: unknown;
    constructor(_stream: unknown, given?: unknown) {
      if (options.broken) throw new Error("NotSupportedError");
      this.options = given;
      recorders.push(this);
    }
    start() {
      this.state = "recording";
      this.feed(new Blob(["dźwięk"]));
    }
    /** Porcja dźwięku, jaką przeglądarka oddaje co sekundę. */
    feed(data: Blob) {
      this.ondataavailable?.({ data });
    }
    /** Jak w specyfikacji: na nieczynnym rejestratorze nic nie robi, a koniec przychodzi po chwili. */
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      setTimeout(() => this.onstop?.(), 0);
    }
    /** Nagrywanie kończy się bez udziału aplikacji: odłączony mikrofon, przerwanie przez system. */
    endByItself() {
      this.state = "inactive";
      this.onstop?.();
    }
  }
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: () =>
        new Promise((resolve, reject) => {
          pending.push(() => {
            if (options.refuse) return reject(new Error("NotAllowedError"));
            const stream = {
              stopped: false,
              getTracks: () => [{ stop: () => void (stream.stopped = true), onended: null }],
            };
            streams.push(stream);
            resolve(stream);
          });
        }),
    },
  });
  return {
    streams,
    recorders,
    /** Przeglądarka oddaje mikrofon wszystkim, którzy o niego poprosili. */
    grant: () =>
      act(async () => {
        for (const go of pending.splice(0)) go();
      }),
  };
}

/** Obrazy na niby: „JPEG” to treść pliku, obrót dopisuje do niej znak, a plik zaczynający się od „zepsute” się nie otwiera. */
function fakeImages(): void {
  let source = "";
  vi.stubGlobal("createImageBitmap", async (file: Blob) => {
    const content = new TextDecoder().decode(await file.arrayBuffer());
    if (content.startsWith("zepsute")) throw new Error("to nie jest obraz");
    source = content;
    return { width: 30, height: 40, close() {} };
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage() {},
    translate() {},
    rotate() {
      source = `${source} (obrócone)`;
    },
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, mime) => done(new Blob([source], { type: mime ?? "image/jpeg" })));
}

const photo = (name: string, content: string) => new File([content], name, { type: "image/jpeg" });
const gallery = () => panel("Zdjęcie").querySelector('input[type="file"][multiple]');
const pagesShown = () => panel("Zdjęcie").querySelectorAll('button[aria-label^="Kartka"]').length;

/** Skróty plików odłożonych w tym teście na urządzeniu, w kolejności odkładania. */
function watchStash(): string[] {
  const shas: string[] = [];
  const stash = sync.stashBlob.bind(sync);
  vi.spyOn(sync, "stashBlob").mockImplementation(async (sha, blob) => {
    shas.push(sha);
    await stash(sha, blob);
  });
  return shas;
}

const stashed = async (sha: string | undefined) => (await sync.localBlob(sha ?? "")) !== undefined;

async function record(media: ReturnType<typeof fakeMedia>): Promise<void> {
  await click(button(/^Nagraj/, panel("Głos")));
  await media.grant();
  await until(() => hasButton(/Zakończ nagranie/, panel("Głos")), "nagrywanie");
}

async function finish(): Promise<void> {
  await click(button(/Zakończ nagranie/, panel("Głos")));
  await until(() => panel("Głos").querySelector("audio") !== null, "gotowe nagranie");
}

// --- 2: odrzucenie zapisku ---

test("odrzucony zapisek wraca po „Cofnij” razem z poprawkami, a szybkie drugie dotknięcie nie odrzuca następnego", async () => {
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "drugi", kind: "text", text: "Druga myśl, o kutrze bez nazwy.", blobs: [] });
  });
  await visit("#/zebrane");
  await until(() => card("c1") !== null && card("drugi") !== null, "dwa zapiski");
  const original = library().captures.c1?.text ?? "";
  await type(cardText("c1"), `${original} Poprawka sprzed odrzucenia.`);

  // Dwa dotknięcia jedno po drugim: karta niżej wjeżdża pod palec, ale zostaje.
  await act(async () => {
    button("Odrzuć", card("c1")).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    button("Odrzuć", card("drugi")).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(library().captures.c1?.status).toBe("discarded");
  expect(library().captures.drugi?.status).toBe("ready");
  expect(card("c1")).toBeNull();
  expect(notice()).toBe("Zapisek odrzucony.");

  await click(button("Cofnij"));
  expect(library().captures.c1?.status).toBe("ready");
  expect(library().captures.c1?.text).toBe(`${original} Poprawka sprzed odrzucenia.`);
  await until(() => card("c1") !== null, "zapisek z powrotem w Zebranych");
  expect(cardText("c1").value).toContain("Poprawka sprzed odrzucenia.");

  // Po chwili „Odrzuć” działa znowu.
  await wait(650);
  await click(button("Odrzuć", card("drugi")));
  expect(library().captures.drugi?.status).toBe("discarded");
});

test("odrzucenie zapisku nie kasuje jego załącznika z urządzenia", async () => {
  const sha = "f".repeat(64);
  await sync.stashBlob(sha, new Blob(["kartka odrzuconego zapisku"], { type: "image/jpeg" }));
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "zdjecie", kind: "photo", text: "Opis kartki.", blobs: [{ sha, mime: "image/jpeg", size: 26, name: "kartka.jpg" }] });
  });
  await visit("#/zebrane");
  await until(() => card("zdjecie") !== null, "zapisek ze zdjęciem");
  await click(button("Odrzuć", card("zdjecie")));
  expect(library().captures.zdjecie?.status).toBe("discarded");
  await sync.forgetBlob(sha);
  expect(await stashed(sha)).toBe(true);
});

// --- 3: okno zapisku ---

test("okno zapisku: Escape, dotknięcie obok i przycisk zamknięcia pytają, zanim zniknie wpisany tekst", async () => {
  const before = Object.keys(library().captures).length;
  await openCapture();
  // Puste okno zamyka się od razu, bez pytania.
  await escape();
  expect(dialog()).toBeNull();
  expect(isBusy()).toBe(false);

  await openCapture();
  await type(draftField(), "Długa myśl, której nie chcę stracić.");
  expect(isBusy()).toBe(true);

  await escape();
  expect(question()?.textContent).toContain("Porzucić ten zapisek?");
  expect(question()?.textContent).toContain("wpisany tekst");
  expect(dialog()).not.toBeNull();
  await click(button("Wróć do zapisku"));
  expect(question()).toBeNull();
  expect(draftField().value).toBe("Długa myśl, której nie chcę stracić.");
  // Autor wraca tam, gdzie pisał: fokus nie zostaje poza oknem.
  await until(() => document.activeElement === draftField(), "fokus z powrotem w polu tekstu", 1000);

  await tapOutside();
  expect(question()).not.toBeNull();
  expect(dialog()).not.toBeNull();
  // Escape przy pytaniu wraca do zapisku, nie porzuca go.
  await escape();
  expect(question()).toBeNull();
  expect(draftField().value).toBe("Długa myśl, której nie chcę stracić.");

  await click(button("Zamknij", dialog() as Element));
  expect(question()).not.toBeNull();
  await click(button("Porzuć"));
  expect(dialog()).toBeNull();
  expect(question()).toBeNull();
  expect(isBusy()).toBe(false);
  expect(Object.keys(library().captures)).toHaveLength(before);

  // Porzucony świadomie tekst nie wraca przy następnym otwarciu.
  await openCapture();
  expect(draftField().value).toBe("");
});

test("okno zapisku: przejście do innej zakładki nie kasuje tekstu, kartek ani nagrania, także trwającego", async () => {
  fakeImages();
  const media = fakeMedia();
  await openCapture();
  await type(draftField(), "Notatka do kartki z notesu.");

  await click(tab("Zdjęcie"));
  expect(panel("Tekst").hidden).toBe(true);
  await choose(gallery(), [photo("notes-1.jpg", "kartka pierwsza z notesu")]);
  await until(() => pagesShown() === 1, "kartka w serii");

  await click(tab("Głos"));
  await record(media);
  // Przypadkowe dotknięcie zakładki obok w trakcie nagrywania: nagranie trwa, a zakładka to pokazuje.
  await click(tab("Tekst"));
  expect(media.recorders[0]?.state).toBe("recording");
  expect(media.streams[0]?.stopped).toBe(false);
  expect(tab("Głos").getAttribute("aria-label")).toBe("Głos: trwające nagranie");
  expect(tab("Głos").querySelector('[data-testid="tab-mark"]')).not.toBeNull();
  expect(draftField().value).toBe("Notatka do kartki z notesu.");
  expect(isBusy()).toBe(true);

  await click(tab("Głos"));
  await finish();
  expect(media.streams[0]?.stopped).toBe(true);

  // Gotowe nagranie zostaje, gdy autor zajrzy do pozostałych zakładek.
  await click(tab("Tekst"));
  expect(draftField().value).toBe("Notatka do kartki z notesu.");
  await click(tab("Zdjęcie"));
  expect(pagesShown()).toBe(1);
  await click(tab("Głos"));
  expect(panel("Głos").querySelector("audio")).not.toBeNull();
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(true);

  // Zamknięcie wylicza wszystko, co przepadłoby razem z oknem.
  await escape();
  expect(question()?.textContent).toContain("wpisany tekst, 1 kartka i nagranie");
  await click(button("Wróć do zapisku"));
});

test("okno zapisku: dotknięcie obok w trakcie nagrywania nie przerywa nagrania", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  await tapOutside();
  expect(question()?.textContent).toContain("trwające nagranie");
  expect(media.recorders[0]?.state).toBe("recording");
  expect(media.streams[0]?.stopped).toBe(false);
  await click(button("Wróć do zapisku"));
  await finish();
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(true);

  // Świadome porzucenie zwalnia mikrofon i zamyka okno.
  await click(button(/^Nagraj/, panel("Głos")));
  await media.grant();
  await until(() => hasButton(/Zakończ nagranie/, panel("Głos")), "drugie nagrywanie");
  await escape();
  await click(button("Porzuć"));
  expect(dialog()).toBeNull();
  expect(media.recorders[1]?.state).toBe("inactive");
  expect(media.streams[1]?.stopped).toBe(true);
  expect(isBusy()).toBe(false);
});

test("pytanie o porzucenie znika, gdy nie ma już czego porzucać, i nie wraca samo", async () => {
  await openCapture();
  await click(tab("Głos"));
  const file = new File(["nagranie, które leży w chmurze"], "z-chmury.m4a", { type: "audio/mp4" });
  let fail: (reason: Error) => void = () => {};
  vi.spyOn(file, "arrayBuffer").mockReturnValue(new Promise((_, reject) => void (fail = reject)));
  await choose(panel("Głos").querySelector('input[type="file"]'), [file]);
  await escape();
  expect(question()?.textContent).toContain("wczytywane nagranie");
  // Plik okazał się nieczytelny: w oknie nie ma już nic do stracenia.
  await act(async () => fail(new Error("NotReadableError")));
  await until(() => question() === null, "pytanie znika samo");
  expect(dialog()).not.toBeNull();
  expect(panel("Głos").textContent).toContain("Nie udało się wczytać tego pliku");
  // Następne wpisane słowo nie przywołuje pytania z powrotem.
  await click(tab("Tekst"));
  await type(draftField(), "Nowa myśl, już po nieudanym pliku.");
  expect(question()).toBeNull();
  expect(dialog()).not.toBeNull();
});

test("szkic tekstu wraca po przeładowaniu strony i znika, gdy zapisek trafi do Zebranych", async () => {
  await openCapture();
  await type(draftField(), "Zdanie przerwane przeładowaniem strony.");

  // Przeładowanie: aplikacja startuje od zera, w pamięci przeglądarki zostaje tylko szkic.
  await unmount();
  await mount();
  await openCapture();
  expect(draftField().value).toBe("Zdanie przerwane przeładowaniem strony.");
  expect(isBusy()).toBe(true);

  const before = Object.keys(library().captures).length;
  await click(button("Zapisz w Zebranych", panel("Tekst")));
  const added = Object.values(library().captures).filter((capture) => capture.text === "Zdanie przerwane przeładowaniem strony.");
  expect(added).toHaveLength(1);
  expect(Object.keys(library().captures)).toHaveLength(before + 1);
  expect(dialog()).toBeNull();
  expect(location.hash).toBe("#/zebrane");
  expect(isBusy()).toBe(false);

  await openCapture();
  expect(draftField().value).toBe("");
});

test("zapisanie jednej zakładki nie zamyka okna, dopóki w innej coś czeka", async () => {
  const media = fakeMedia();
  await openCapture();
  await type(draftField(), "Tekst zapisany w trakcie pracy nad nagraniem.");
  await click(tab("Głos"));
  await record(media);
  await finish();
  await click(tab("Tekst"));

  await act(async () => (draftField().form as HTMLFormElement).requestSubmit());
  expect(Object.values(library().captures).some((capture) => capture.text === "Tekst zapisany w trakcie pracy nad nagraniem.")).toBe(true);
  // Okno zostaje i pokazuje zakładkę z nagraniem; zapisana zakładka zaczyna od nowa.
  expect(dialog()).not.toBeNull();
  expect(tab("Głos").getAttribute("aria-selected")).toBe("true");
  expect(panel("Głos").querySelector("audio")).not.toBeNull();
  expect(draftField().value).toBe("");
  expect(notice()).toBe("Zapisek czeka w Zebranych. W tym oknie zostało jeszcze: nagranie.");
  // Drugie dotknięcie „Zapisz” w zakładce, która już poszła, nie robi drugiego zapisku.
  const saved = Object.keys(library().captures).length;
  await act(async () => (draftField().form as HTMLFormElement).requestSubmit());
  expect(Object.keys(library().captures)).toHaveLength(saved);

  await click(button("Zapisz w Zebranych", panel("Głos")));
  expect(dialog()).toBeNull();
  expect(Object.values(library().captures).filter((capture) => capture.kind === "audio")).toHaveLength(1);
});

// --- 5 i 6: tekst w karcie zapisku ---

/** Wersja pokazowa z kanałem, który test może wstrzymać: zdarzenia serwera czekają, aż je wypuści. */
function gatedDemo() {
  const demo = createDemoBackend();
  const held: ServerMessage[] = [];
  let deliver: (message: ServerMessage) => void = () => {};
  let closed = false;
  const backend: Backend = {
    ...demo,
    connect: (after, onMessage, onStatus) => {
      deliver = onMessage;
      return demo.connect(after, (message) => (closed ? void held.push(message) : onMessage(message)), onStatus);
    },
  };
  return {
    backend,
    held,
    close: () => {
      closed = true;
    },
    open: () =>
      act(async () => {
        closed = false;
        for (const message of held.splice(0)) deliver(message);
      }),
    /** Przepuszcza wstrzymane wiadomości do pierwszej wskazanej włącznie; reszta czeka dalej. */
    passThrough: (last: (message: ServerMessage) => boolean) =>
      act(async () => {
        for (const message of held.splice(0, held.findIndex(last) + 1)) deliver(message);
      }),
  };
}

test("transkrypcja, która przychodzi w trakcie pisania, staje pod tekstem autora i nie przestawia kursora", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  await visit("#/zebrane");
  gate.close();
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "foto", kind: "photo", text: "", blobs: [{ sha: "a".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }] });
  });
  await until(() => card("foto") !== null, "karta zapisku");
  await until(() => gate.held.some((message) => message.t === "event" && message.event.type === "capture.transcribed"), "transkrypcja po stronie serwera", 8000);
  const transcribed = gate.held.flatMap((message) => (message.t === "event" && message.event.type === "capture.transcribed" ? [message.event.payload.text] : []))[0] ?? "";
  expect(transcribed.length).toBeGreaterThan(20);

  const typed = "Notatka pisana, zanim przyszedł przepisany tekst.";
  cardText("foto").focus();
  await type(cardText("foto"), typed);
  cardText("foto").setSelectionRange(7, 7);
  await gate.open();

  expect(cardText("foto").value).toBe(`${typed}\n\n${transcribed}`);
  expect([cardText("foto").selectionStart, cardText("foto").selectionEnd]).toEqual([7, 7]);
  // Oba teksty trafiają do biblioteki bez opuszczania pola.
  await until(() => library().captures.foto?.text === `${typed}\n\n${transcribed}`, "zapis połączonego tekstu");
});

test("zapisek, który czeka na przepisanie, nie daje się jeszcze odłożyć: przepisana treść nie zostaje poza tekstem", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  await visit("#/zebrane");
  gate.close();
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "foto", kind: "photo", text: "Własna notatka autora.", blobs: [{ sha: "e".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }] });
  });
  await until(() => card("foto") !== null, "karta zapisku");
  const waits = () => {
    expect(button("Nowy tekst", card("foto"))?.disabled).toBe(true);
    expect(button("Dopisz do tekstu", card("foto"))?.disabled).toBe(true);
    expect(card("foto").textContent).toContain("Zapisek odłożysz po przepisaniu");
    // Odrzucić i poprawić treść można przez cały czas.
    expect(button("Odrzuć", card("foto"))?.disabled).toBe(false);
  };
  // Karta ma już tekst (własną notatkę), ale kartka czeka na przepisanie…
  expect(library().captures.foto?.status).toBe("new");
  waits();
  // …i tak samo, gdy serwer właśnie ją przepisuje.
  await until(() => gate.held.some((message) => message.t === "event" && message.event.type === "capture.transcribed"), "transkrypcja po stronie serwera", 8000);
  await gate.passThrough((message) => message.t === "event" && message.event.type === "capture.processing");
  await until(() => library().captures.foto?.status === "processing", "przepisywanie");
  waits();

  await gate.open();
  await until(() => library().captures.foto?.status === "ready", "przepisany zapisek");
  expect(button("Nowy tekst", card("foto"))?.disabled).toBe(false);
  expect(button("Dopisz do tekstu", card("foto"))?.disabled).toBe(false);
  expect(card("foto").textContent).not.toContain("Zapisek odłożysz po przepisaniu");

  // Formularz otwarty przed ponownym przepisaniem chowa się na jego czas: zapisku nie da się odłożyć w połowie.
  const shownForm = () => [...card("foto").querySelectorAll("form")].find((form) => form.closest("[hidden]") === null) ?? null;
  await click(button("Nowy tekst", card("foto")));
  expect(shownForm()).not.toBeNull();
  await type(shownForm()?.querySelector("input"), "Tytuł wpisany przed ponownym przepisaniem");
  await act(async () => void sync.backend.processCapture("foto"));
  await until(() => library().captures.foto?.status === "processing", "ponowne przepisywanie");
  expect(shownForm()).toBeNull();
  waits();
  await until(() => library().captures.foto?.status === "ready", "zapisek przepisany ponownie", 8000);

  // Po przepisaniu formularz wraca z tym, co autor w nim wpisał, a odłożony zapisek niesie i jego notatkę, i przepisaną kartkę.
  await until(() => shownForm() !== null, "formularz po przepisaniu");
  expect(card("foto").querySelectorAll("form")).toHaveLength(1);
  expect(shownForm()?.querySelector("input")?.value).toBe("Tytuł wpisany przed ponownym przepisaniem");
  expect(card("foto").textContent).not.toContain("Zapisek odłożysz po przepisaniu");
  await act(async () => (shownForm() as HTMLFormElement).requestSubmit());
  const made = Object.values(library().works).find((work) => work.text.includes("Własna notatka autora."));
  expect(made?.title).toBe("Tytuł wpisany przed ponownym przepisaniem");
  expect(made?.text).toBe(library().captures.foto?.text);
  expect((made?.text.length ?? 0) > "Własna notatka autora.".length + 20).toBe(true);
});

const isEvent = (type: string) => (message: ServerMessage) => message.t === "event" && message.event.type === type;

/** Zmienia propozycję, która czeka w kanale: serwer po każdym przepisaniu układa ją od nowa i potrafi zaproponować co innego. */
function propose(gate: ReturnType<typeof gatedDemo>, change: { shelf: string; title: string; date: string; time: string }): void {
  for (const message of gate.held) {
    if (message.t === "event" && message.event.type === "capture.suggested") message.event = { ...message.event, payload: { ...message.event.payload, ...change } };
  }
}

/** Formularz „Nowy tekst” w karcie zapisku i to, co autor w nim widzi. */
function filing(captureId: string) {
  const form = () => [...card(captureId).querySelectorAll("form")].find((item) => item.closest("[hidden]") === null) ?? null;
  const date = () => form()?.querySelector<HTMLInputElement>('input[type="date"]') ?? null;
  return {
    form,
    title: () => form()?.querySelector("input") as HTMLInputElement,
    date,
    shelf: () => form()?.querySelector('[role="combobox"]')?.textContent?.trim(),
    seen: () => [form()?.querySelector("input")?.value, form()?.querySelector('[role="combobox"]')?.textContent?.trim(), date()?.value ?? null],
    pick: async (name: string) => {
      await click(form()?.querySelector('[role="combobox"]') as Element);
      await click([...document.querySelectorAll('[role="option"]')].find((item) => item.textContent?.trim() === name) as Element);
    },
    submit: () => act(async () => (form() as HTMLFormElement).requestSubmit()),
  };
}

const page = (sha: string) => ({ captureId: "foto", kind: "photo" as const, text: "", blobs: [{ sha: sha.repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }] });

test("formularz odkładania otwarty, zanim przyszła propozycja, bierze z niej pola, których autor nie ruszył", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  localStorage.setItem("skryba.inbox.shelf", "Opowiadania");
  await visit("#/zebrane");
  gate.close();
  await act(async () => void sync.dispatch("capture.added", page("b")));
  await until(() => gate.held.some(isEvent("capture.suggested")), "propozycja po stronie serwera", 8000);
  propose(gate, { shelf: "Sennik", title: "Sen o schodach", date: "2026-03-12", time: "06:40" });
  // Jak na prawdziwym serwerze: przepisana treść dochodzi pierwsza, a propozycja zbioru, tytułu i daty z kartki chwilę po niej.
  await gate.passThrough(isEvent("capture.transcribed"));
  await until(() => library().captures.foto?.status === "ready", "przepisany zapisek");
  expect(library().captures.foto?.suggestion).toBeUndefined();

  const { seen, submit } = filing("foto");
  await click(button("Nowy tekst", card("foto")));
  expect(seen()).toEqual(["", "Opowiadania", null]);
  await gate.open();
  await until(() => library().captures.foto?.suggestion !== undefined, "propozycja");
  expect(seen()).toEqual(["Sen o schodach", "Sennik", "2026-03-12"]);
  await submit();
  const made = library().works[library().captures.foto?.workId ?? ""];
  expect([made?.title, made?.shelf, made?.date, made?.time]).toEqual(["Sen o schodach", "Sennik", "2026-03-12", "06:40"]);
});

test("propozycja ze zbiorem, którego w bibliotece nie ma, nie zakłada go: formularz zostaje przy zbiorze autora", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  localStorage.setItem("skryba.inbox.shelf", "Opowiadania");
  await visit("#/zebrane");
  gate.close();
  await act(async () => void sync.dispatch("capture.added", page("e")));
  await until(() => gate.held.some(isEvent("capture.suggested")), "propozycja po stronie serwera", 8000);
  // Zbiór mógł zniknąć albo zmienić nazwę, zanim propozycja dotarła na to urządzenie.
  propose(gate, { shelf: "Zbiór, którego nie ma", title: "Sen o schodach", date: "2026-03-12", time: "06:40" });
  await gate.open();
  await until(() => library().captures.foto?.suggestion?.shelf === "Zbiór, którego nie ma", "propozycja");

  const { seen, submit } = filing("foto");
  await click(button("Nowy tekst", card("foto")));
  expect(seen()).toEqual(["Sen o schodach", "Opowiadania", null]);
  await submit();
  const made = library().works[library().captures.foto?.workId ?? ""];
  expect([made?.title, made?.shelf]).toEqual(["Sen o schodach", "Opowiadania"]);
  expect(Object.values(library().works).some((work) => work.shelf === "Zbiór, którego nie ma")).toBe(false);
});

test("po ponownym przepisaniu formularz odkładania bierze nową propozycję, a pole zmienione przez autora zostaje", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  await visit("#/zebrane");
  await act(async () => void sync.dispatch("capture.added", page("c")));
  await until(() => library().captures.foto?.suggestion !== undefined, "pierwsza propozycja", 8000);
  const { form, title, seen, submit } = filing("foto");
  await click(button("Nowy tekst", card("foto")));
  expect(seen()).toEqual(["Schody w latarni", "Pomysły", null]);
  await type(title(), "Tytuł autora");

  // Kartka przepisana jeszcze raz: tym razem data z kartki i zbiór wychodzą inne.
  gate.close();
  await act(async () => void sync.backend.processCapture("foto"));
  await until(() => gate.held.some(isEvent("capture.suggested")), "druga propozycja po stronie serwera", 8000);
  propose(gate, { shelf: "Sennik", title: "Sen o schodach", date: "2026-03-12", time: "06:40" });
  await gate.passThrough(isEvent("capture.processing"));
  expect(form()).toBeNull();
  await gate.open();
  await until(() => library().captures.foto?.suggestion?.shelf === "Sennik", "druga propozycja");
  // Z pierwszej propozycji nie zostaje nic: zbiór i data idą za drugą, a tytuł jest ten, który wpisał autor.
  expect(seen()).toEqual(["Tytuł autora", "Sennik", "2026-03-12"]);
  await submit();
  const made = library().works[library().captures.foto?.workId ?? ""];
  expect([made?.title, made?.shelf, made?.date, made?.time]).toEqual(["Tytuł autora", "Sennik", "2026-03-12", "06:40"]);
});

test("pola formularza odkładania, które autor zmienił albo wyczyścił, zostają przy jego wyborze, gdy przychodzi propozycja", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  localStorage.setItem("skryba.inbox.shelf", "Sennik");
  await visit("#/zebrane");
  gate.close();
  await act(async () => void sync.dispatch("capture.added", page("d")));
  await until(() => gate.held.some(isEvent("capture.suggested")), "propozycja po stronie serwera", 8000);
  propose(gate, { shelf: "Podróże", title: "Sen o schodach", date: "2026-03-12", time: "06:40" });
  await gate.passThrough(isEvent("capture.transcribed"));
  await until(() => library().captures.foto?.status === "ready", "przepisany zapisek");

  const { title, date, seen, pick, submit } = filing("foto");
  await click(button("Nowy tekst", card("foto")));
  expect(seen().slice(0, 2)).toEqual(["", "Sennik"]);
  // Autor wpisuje tytuł i kasuje go, wybiera inny dziennik i własną datę.
  await type(title(), "Szkic tytułu");
  await type(title(), "");
  await pick("Codziennik");
  await type(date(), "2026-01-05");
  await gate.open();
  await until(() => library().captures.foto?.suggestion !== undefined, "propozycja");
  expect(seen()).toEqual(["", "Codziennik", "2026-01-05"]);
  // Datę też można wyczyścić: nie wraca do niej ta z kartki.
  await type(date(), "");
  expect(seen()).toEqual(["", "Codziennik", ""]);
  await type(date(), "2026-01-06");
  await submit();
  const made = library().works[library().captures.foto?.workId ?? ""];
  expect([made?.title, made?.shelf, made?.date]).toEqual(["", "Codziennik", "2026-01-06"]);
});

test("poprawka zapisana, zanim urządzenie zobaczyło transkrypcję, nie kasuje jej", async () => {
  await unmount();
  const gate = gatedDemo();
  await mount(gate.backend);
  await visit("#/zebrane");
  gate.close();
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "foto", kind: "photo", text: "", blobs: [{ sha: "c".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }] });
  });
  await until(() => card("foto") !== null, "karta zapisku");
  await until(() => gate.held.some((message) => message.t === "event" && message.event.type === "capture.transcribed"), "transkrypcja po stronie serwera", 8000);
  const transcribed = gate.held.flatMap((message) => (message.t === "event" && message.event.type === "capture.transcribed" ? [message.event.payload.text] : []))[0] ?? "";

  // Serwer ma już transkrypcję, ale urządzenie jej nie widziało (chwilowy brak łączności), a poprawka autora właśnie idzie na serwer.
  const typed = "Dopisek autora sprzed transkrypcji.";
  await type(cardText("foto"), typed);
  await until(() => library().captures.foto?.text === typed, "zapis poprawki w trakcie pisania", 3000);
  await gate.open();

  await until(() => library().captures.foto?.text === `${typed}\n\n${transcribed}` && sync.getState().pendingCount === 0, "transkrypcja pod tekstem autora");
  expect(cardText("foto").value).toBe(`${typed}\n\n${transcribed}`);
});

test("joinBelow: tekst autora zostaje na górze, a z dopisanego pod spodem tekstu trafia do pola tylko nowa część", () => {
  // Serwer dopisał transkrypcję pod zapisanym tekstem, a autor zdążył dopisać coś jeszcze.
  expect(joinBelow("Moja notatka o schodach", "Moja notatka", "Moja notatka\n\nPrzepisane z kartki.")).toBe("Moja notatka o schodach\n\nPrzepisane z kartki.");
  // Nic nie było zapisane: pod tekst autora trafia cała transkrypcja.
  expect(joinBelow("Notatka\n", "", "Przepisane z kartki.")).toBe("Notatka\n\nPrzepisane z kartki.");
  // Tekst zastąpiony w całości (np. z innego urządzenia) też staje pod spodem.
  expect(joinBelow("Wersja stąd", "Wersja wspólna", "Wersja stamtąd")).toBe("Wersja stąd\n\nWersja stamtąd");
  // Autor wyczyścił pole: zostaje to, co przyszło.
  expect(joinBelow("", "Stare", "Stare\n\nPrzepisane z kartki.")).toBe("Przepisane z kartki.");
  // To, co już jest w polu, nie dubluje się.
  expect(joinBelow("Mam już: Przepisane z kartki.", "", "Przepisane z kartki.")).toBe("Mam już: Przepisane z kartki.");
});

test("poprawka w karcie zapisku zapisuje się sama chwilę po ostatnim znaku", async () => {
  await visit("#/zebrane");
  await until(() => card("c1") !== null, "zapisek");
  const original = library().captures.c1?.text ?? "";
  await type(cardText("c1"), `${original} Dopisane zdanie.`);
  expect(library().captures.c1?.text).toBe(original);
  expect(isBusy()).toBe(true);
  await until(() => library().captures.c1?.text === `${original} Dopisane zdanie.`, "zapis w trakcie pisania", 3000);
  await until(() => !isBusy(), "koniec niezapisanych zmian");
});

test("poprawka w karcie zapisku przetrwa wyjście z Zebranych i ukrycie strony bez opuszczenia pola", async () => {
  await visit("#/zebrane");
  await until(() => card("c1") !== null, "zapisek");
  const original = library().captures.c1?.text ?? "";
  cardText("c1").focus();
  await type(cardText("c1"), `${original} Zdanie sprzed gestu „wstecz”.`);
  // „Wstecz” w przeglądarce albo gest cofania: adres się zmienia, pole nie dostaje zdarzenia opuszczenia.
  await visit("#/");
  expect(library().captures.c1?.text).toBe(`${original} Zdanie sprzed gestu „wstecz”.`);

  await visit("#/zebrane");
  await until(() => card("c1") !== null, "zapisek po powrocie");
  await type(cardText("c1"), `${original} Zdanie sprzed przełączenia aplikacji.`);
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(library().captures.c1?.text).toBe(`${original} Zdanie sprzed przełączenia aplikacji.`);
  // Każda poprawka to jedno zdarzenie: wyjście z widoku nie zapisuje tego samego drugi raz.
  await until(() => sync.getState().pendingCount === 0, "potwierdzenie z serwera");
});

// --- 7 i 8: nagrywanie ---

test("nagrywanie prosi o 64 kbit/s, samo kończy się przed limitem i oddaje to, co się nagrało", async () => {
  const media = fakeMedia();
  const ends: { size: number; why: string }[] = [];
  const started = startRecording((blob, why) => ends.push({ size: blob.size, why }), 1000);
  await media.grant();
  const recording = await started;
  const recorder = media.recorders[0];
  if (!recorder) throw new Error("Brak rejestratora");
  expect(recorder.options).toMatchObject({ audioBitsPerSecond: 64_000 });
  // Koniec nagrania jest obsłużony od startu, nie dopiero po naciśnięciu „Zakończ”.
  expect(recorder.onstop).not.toBeNull();
  expect(recorder.onerror).not.toBeNull();

  const first = new Blob(["dźwięk"]).size;
  recorder.feed(new Blob([new Uint8Array(600)]));
  expect(recorder.state).toBe("recording");
  recorder.feed(new Blob([new Uint8Array(600)]));
  expect(recorder.state).toBe("inactive");
  await wait(20);
  expect(ends).toEqual([{ size: first + 1200, why: "limit" }]);
  expect(media.streams[0]?.stopped).toBe(true);
  // Spóźnione „Zakończ” niczego nie zmienia.
  recording.stop();
  await wait(20);
  expect(ends).toHaveLength(1);
});

test("nagrywanie: odmowa mikrofonu i rejestrator, który nie rusza, mówią o tym po polsku i zwalniają mikrofon", async () => {
  const refused = fakeMedia({ refuse: true });
  const first = expect(startRecording(() => {})).rejects.toThrow("Brak dostępu do mikrofonu");
  await refused.grant();
  await first;

  const broken = fakeMedia({ broken: true });
  const second = expect(startRecording(() => {})).rejects.toThrow("Przeglądarka nie pozwoliła rozpocząć nagrywania.");
  await broken.grant();
  await second;
  expect(broken.streams[0]?.stopped).toBe(true);
});

test("nagranie zatrzymane przy limicie zostaje do zapisania i mówi, dlaczego się zatrzymało", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  // Długie dyktowanie: rejestrator dochodzi do granicy rozmiaru załącznika.
  const nearLimit = new Blob(["długie dyktowanie"]);
  Object.defineProperty(nearLimit, "size", { value: MAX_BLOB_BYTES - 1024 });
  await act(async () => media.recorders[0]?.feed(nearLimit));
  expect(media.recorders[0]?.state).toBe("inactive");
  await until(() => panel("Głos").querySelector("audio") !== null, "nagranie zachowane");
  expect(media.streams[0]?.stopped).toBe(true);
  expect(panel("Głos").textContent).toContain("Nagrywanie zatrzymało się samo");
  expect(panel("Głos").textContent).toContain("40 MB");
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(true);
});

test("nagranie większe niż limit albo takie, którego urządzenie nie przyjęło, zostaje w pamięci i daje się zapisać jako plik", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  // Urządzenie odmawia miejsca: pierwsza próba odłożenia nagrania się nie udaje.
  vi.spyOn(sync, "stashBlob").mockRejectedValueOnce(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
  await record(media);
  await click(button(/Zakończ nagranie/, panel("Głos")));
  await until(() => hasButton("Zapisz plik na urządzeniu", panel("Głos")), "nagranie w pamięci okna");
  expect(panel("Głos").querySelector('[role="alert"]')?.textContent).toContain("Nie udało się zachować nagrania na tym urządzeniu");
  expect(panel("Głos").querySelector("audio")).toBeNull();
  await click(button("Zapisz plik na urządzeniu", panel("Głos")));
  expect(vi.mocked(saveFile)).toHaveBeenCalledTimes(1);
  const [name, saved] = vi.mocked(saveFile).mock.calls[0] ?? [];
  expect(name).toBe("nagranie.webm");
  expect(saved?.size).toBe(new Blob(["dźwięk"]).size);
  // Okno wciąż trzyma nagranie: nie zamknie się bez pytania.
  await escape();
  expect(question()?.textContent).toContain("nagranie");
  await click(button("Wróć do zapisku"));
  // Gdy miejsce się znajdzie, to samo nagranie trafia do zapisku.
  await click(button("Spróbuj ponownie", panel("Głos")));
  await until(() => panel("Głos").querySelector("audio") !== null, "nagranie zachowane za drugim razem");
  expect(hasButton("Zapisz plik na urządzeniu", panel("Głos"))).toBe(false);
  expect(panel("Głos").querySelector('[role="alert"]')).toBeNull();

  // Rejestrator oddał naraz więcej, niż mieści zapisek: nagranie nie przepada, da się je zapisać w pliku.
  await click(button("Nagraj od nowa", panel("Głos")));
  await media.grant();
  await until(() => hasButton(/Zakończ nagranie/, panel("Głos")), "drugie nagrywanie");
  await act(async () => media.recorders[1]?.feed(new Blob([new Uint8Array(MAX_BLOB_BYTES + 1024)])));
  await until(() => hasButton("Zapisz plik na urządzeniu", panel("Głos")), "za duże nagranie w pamięci okna", 15_000);
  expect(panel("Głos").querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(panel("Głos").querySelector('[role="alert"]')?.textContent).toMatch(/To nagranie ma 41 MB, a zapisek mieści najwyżej 40 MB\. Zapisz je jako plik/);
  expect(hasButton("Spróbuj ponownie", panel("Głos"))).toBe(false);
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(false);
  await click(button("Zapisz plik na urządzeniu", panel("Głos")));
  expect(vi.mocked(saveFile).mock.calls[1]?.[1].size).toBeGreaterThan(MAX_BLOB_BYTES);
});

test("dwa dotknięcia „Nagraj”, zanim przeglądarka odda mikrofon, zaczynają jedno nagranie", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  const start = button("Nagraj", panel("Głos"));
  await act(async () => {
    start.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    start.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await click(start);
  await media.grant();
  expect(media.streams).toHaveLength(1);
  expect(media.recorders.map((recorder) => recorder.state)).toEqual(["recording"]);
  await finish();
  expect(media.streams.map((stream) => stream.stopped)).toEqual([true]);
});

test("okno zamknięte, zanim przeglądarka oddała mikrofon: nagranie nie rusza w tle", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await click(button("Nagraj", panel("Głos")));
  await escape();
  expect(dialog()).toBeNull();
  await media.grant();
  await wait(30);
  expect(media.streams.map((stream) => stream.stopped)).toEqual([true]);
  expect(media.recorders.map((recorder) => recorder.state)).toEqual(["inactive"]);
});

test("nagranie przerwane przez system nie przepada, a okno nie zostaje w stanie nagrywania", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  await act(async () => media.recorders[0]?.endByItself());
  await until(() => panel("Głos").querySelector("audio") !== null, "nagranie zachowane");
  expect(hasButton(/Zakończ nagranie/, panel("Głos"))).toBe(false);
  expect(media.streams[0]?.stopped).toBe(true);
  expect(panel("Głos").textContent).toContain("Nagrywanie przerwało się samo");
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(true);
});

test("rejestrator, który stanął bez słowa, po „Zakończ nagranie” mimo to oddaje nagranie", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  // Przeglądarka przerwała nagrywanie i nie dała o tym znać: żadnego zdarzenia końca.
  const recorder = media.recorders[0];
  if (!recorder) throw new Error("Brak rejestratora");
  recorder.state = "inactive";
  await click(button(/Zakończ nagranie/, panel("Głos")));
  await until(() => panel("Głos").querySelector("audio") !== null, "nagranie zachowane mimo braku zdarzenia końca");
  expect(hasButton(/Zakończ nagranie/, panel("Głos"))).toBe(false);
  expect(media.streams[0]?.stopped).toBe(true);
  expect(hasButton("Zapisz w Zebranych", panel("Głos"))).toBe(true);
});

// --- 9 i pole daty ---

test("zapisek złapany tuż po północy dostaje w dzienniku dzień autora, nie dzień uniwersalny", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T00:30:00+01:00"));
  // W czasie uniwersalnym jest jeszcze 21 grudnia.
  expect([new Date().getDate(), new Date().toISOString().slice(0, 10)]).toEqual([22, "2026-12-21"]);
  await act(async () => {
    sync.dispatch("capture.added", { captureId: "nocny", kind: "text", text: "Myśl zapisana tuż po północy.", blobs: [] });
  });
  localStorage.setItem("skryba.inbox.shelf", "Sennik");
  await visit("#/zebrane");
  await until(() => card("nocny") !== null, "zapisek");
  await click(button("Nowy tekst", card("nocny")));
  const date = card("nocny").querySelector<HTMLInputElement>('input[type="date"]');
  expect(date?.value).toBe("2026-12-22");
  await act(async () => (card("nocny").querySelector("form") as HTMLFormElement).requestSubmit());
  const made = Object.values(library().works).find((work) => work.text.includes("tuż po północy"));
  expect([made?.shelf, made?.date]).toEqual(["Sennik", "2026-12-22"]);
});

test("data wpisu, którą przeglądarka uznaje za błędną, nie trafia do dziennika", async () => {
  localStorage.setItem("skryba.inbox.shelf", "Sennik");
  await visit("#/zebrane");
  await until(() => card("c1") !== null, "zapisek");
  await click(button("Nowy tekst", card("c1")));
  const date = card("c1").querySelector<HTMLInputElement>('input[type="date"]');
  expect([date?.min, date?.max]).toEqual(["1000-01-01", "9999-12-31"]);
  const works = Object.keys(library().works).length;
  // Rok wpisany do połowy: przeglądarka podaje datę z roku 202. Formularz wysłany mimo to (bez jej własnej kontroli) nic nie tworzy.
  await type(date, "0202-05-01");
  await act(async () => {
    card("c1").querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(Object.keys(library().works)).toHaveLength(works);
  expect(library().captures.c1?.status).toBe("ready");

  await type(date, "2026-05-01");
  await act(async () => (card("c1").querySelector("form") as HTMLFormElement).requestSubmit());
  expect(library().captures.c1?.status).toBe("filed");
  expect(library().works[library().captures.c1?.workId ?? ""]?.date).toBe("2026-05-01");
});

// --- 17, 18, 19: załączniki ---

test("kartki usunięte, obrócone i porzucone razem z oknem znikają z urządzenia, a wysłane zostają", async () => {
  fakeImages();
  await openCapture();
  const shas = watchStash();
  await click(tab("Zdjęcie"));
  await choose(gallery(), [photo("sprzatanie-1.jpg", "kartka pierwsza do sprzątania"), photo("sprzatanie-2.jpg", "kartka druga do sprzątania")]);
  await until(() => pagesShown() === 2, "dwie kartki");
  const [first, second] = shas;
  expect([await stashed(first), await stashed(second)]).toEqual([true, true]);

  // Usunięta kartka nie zostaje na urządzeniu.
  await click(button("Kartka 1", panel("Zdjęcie")));
  await click(button("Usuń", panel("Zdjęcie")));
  expect(pagesShown()).toBe(1);
  await until(() => revoked.length === 1, "zwolniony podgląd usuniętej kartki");
  expect([await stashed(first), await stashed(second)]).toEqual([false, true]);

  // Obrócona kartka zastępuje poprzednią także na urządzeniu.
  await click(button("Kartka 1", panel("Zdjęcie")));
  await click(button("Obróć", panel("Zdjęcie")));
  await until(() => shas.length === 3, "obrócona kartka");
  const turned = shas[2];
  await until(() => revoked.length === 2, "zwolniony podgląd kartki sprzed obrotu");
  expect([await stashed(second), await stashed(turned)]).toEqual([false, true]);

  // Porzucone okno zabiera ze sobą to, co w nim zostało.
  await escape();
  await click(button("Porzuć"));
  expect(dialog()).toBeNull();
  await until(() => revoked.length === 3, "zwolniony podgląd porzuconej kartki");
  expect(await stashed(turned)).toBe(false);

  // Kartki wysłane do przepisania zostają na urządzeniu, dopóki nie dojdą na serwer.
  await openCapture();
  await click(tab("Zdjęcie"));
  await choose(gallery(), [photo("wyslana.jpg", "kartka wysłana do przepisania")]);
  await until(() => pagesShown() === 1, "kartka do wysłania");
  const sent = shas[3];
  await click(button(/^Wyślij do przepisania/, panel("Zdjęcie")));
  expect(dialog()).toBeNull();
  expect(Object.values(library().captures).some((capture) => capture.blobs.some((blob) => blob.sha === sent))).toBe(true);
  expect(await stashed(sent)).toBe(true);
});

test("nagranie zastąpione nowym albo porzucone z oknem znika z urządzenia, a zapisane zostaje", async () => {
  const media = fakeMedia();
  await openCapture();
  const shas = watchStash();
  await click(tab("Głos"));
  await record(media);
  await act(async () => media.recorders[0]?.feed(new Blob(["pierwsze podejście do nagrania"])));
  await finish();
  expect(await stashed(shas[0])).toBe(true);

  // Poprzednie nagranie zostaje, dopóki nowe nie jest gotowe.
  await click(button("Nagraj od nowa", panel("Głos")));
  await media.grant();
  await until(() => hasButton(/Zakończ nagranie/, panel("Głos")), "drugie nagrywanie");
  expect(await stashed(shas[0])).toBe(true);
  await act(async () => media.recorders[1]?.feed(new Blob(["drugie podejście do nagrania"])));
  await finish();
  await until(() => shas.length === 2, "drugie nagranie odłożone");
  await until(() => revoked.length === 1, "zwolniony podgląd pierwszego nagrania");
  expect([await stashed(shas[0]), await stashed(shas[1])]).toEqual([false, true]);

  await escape();
  await click(button("Porzuć"));
  await until(() => revoked.length === 2, "zwolniony podgląd porzuconego nagrania");
  expect(await stashed(shas[1])).toBe(false);

  // Nagranie, które stało się zapiskiem, zostaje na urządzeniu do wysyłki.
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  await act(async () => media.recorders[2]?.feed(new Blob(["nagranie zapisane w Zebranych"])));
  await finish();
  await click(button("Zapisz w Zebranych", panel("Głos")));
  expect(dialog()).toBeNull();
  expect(await stashed(shas[2])).toBe(true);
});

test("dodawanie zdjęć: nieczytelne nie zatrzymuje reszty, powtórka nie zużywa „następnego zapisku”, a obcy plik dostaje odpowiedź", async () => {
  fakeImages();
  await openCapture();
  await click(tab("Zdjęcie"));

  await choose(gallery(), [photo("strona-1.jpg", "strona pierwsza serii"), new File(["zepsute dane"], "strona-2.heic", { type: "image/heic" }), photo("strona-3.jpg", "strona trzecia serii")]);
  await until(() => pagesShown() === 2, "dwie kartki mimo jednej nieczytelnej");
  const problem = () => panel("Zdjęcie").querySelector('[role="alert"]')?.textContent ?? "";
  expect(problem()).toContain("Nie udało się dodać zdjęcia „strona-2.heic”.");
  expect(problem()).toContain("Pozostałe są w serii.");

  // To samo zdjęcie wybrane drugi raz nie zużywa przełącznika „następne zdjęcia jako kolejny zapisek”.
  await click(button("Następne zdjęcia jako kolejny zapisek", panel("Zdjęcie")));
  await choose(gallery(), [photo("strona-1-jeszcze-raz.jpg", "strona pierwsza serii")]);
  await wait(100);
  expect(pagesShown()).toBe(2);
  expect(button(/^Następne zdjęcie zacznie zapisek 2/, panel("Zdjęcie")).getAttribute("aria-pressed")).toBe("true");
  await choose(gallery(), [photo("strona-4.jpg", "strona czwarta, już z następnego dnia")]);
  await until(() => pagesShown() === 3, "trzecia kartka");
  expect([...panel("Zdjęcie").querySelectorAll("section")].map((section) => section.getAttribute("aria-label"))).toEqual(["Zapisek 1", "Zapisek 2"]);
  expect(panel("Zdjęcie").querySelectorAll('section[aria-label="Zapisek 2"] button[aria-label^="Kartka"]')).toHaveLength(1);

  // Upuszczony plik, który nie jest zdjęciem, nie znika bez słowa.
  await act(async () => {
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["%PDF"], "notatki.pdf", { type: "application/pdf" })] } });
    panel("Zdjęcie").firstElementChild?.dispatchEvent(drop);
  });
  await until(() => problem().includes("notatki.pdf"), "odpowiedź na obcy plik");
  expect(problem()).toBe("Pominięto plik, który nie jest zdjęciem: „notatki.pdf”.");
  expect(pagesShown()).toBe(3);

  // Seria wychodzi jako dwa zapiski, bez pola `from`.
  // Wersja pokazowa ma już własny zapisek ze zdjęciem, więc liczą się tylko te, które doszły teraz.
  const known = new Set(Object.keys(library().captures));
  const before = known.size;
  await click(button(/^Wyślij do przepisania \(2 zapiski, 3 kartki\)/, panel("Zdjęcie")));
  const added = Object.values(library().captures).filter((capture) => capture.kind === "photo" && !known.has(capture.id));
  expect(Object.keys(library().captures)).toHaveLength(before + 2);
  expect(added.map((capture) => capture.blobs.length).sort()).toEqual([1, 2]);
  expect(added.every((capture) => capture.from === undefined)).toBe(true);
});

test("za duży plik z nagraniem dostaje odmowę, zanim zostanie wczytany, a gotowe nagranie zostaje", async () => {
  const media = fakeMedia();
  await openCapture();
  await click(tab("Głos"));
  await record(media);
  await finish();

  const huge = new File(["początek długiego pliku"], "wyklad.m4a", { type: "audio/mp4" });
  Object.defineProperty(huge, "size", { value: MAX_BLOB_BYTES + 1 });
  const read = vi.spyOn(huge, "arrayBuffer");
  await choose(panel("Głos").querySelector('input[type="file"]'), [huge]);
  await wait(50);
  expect(read).not.toHaveBeenCalled();
  expect(panel("Głos").querySelector('[role="alert"]')?.textContent).toMatch(/To nagranie ma 41 MB, a zapisek mieści najwyżej 40 MB\./);
  // Nagranie zrobione wcześniej nie znika przez nieudany wybór pliku.
  expect(panel("Głos").querySelector("audio")).not.toBeNull();

  // Plik, który wczytuje się dłuższą chwilę (np. z chmury): test sam decyduje, kiedy odczyt się kończy.
  const ok = new File(["krótka notatka głosowa z pliku"], "notatka.m4a", { type: "" });
  const bytes = await ok.arrayBuffer();
  let finishReading: (data: ArrayBuffer) => void = () => {};
  vi.spyOn(ok, "arrayBuffer").mockReturnValue(new Promise((resolve) => void (finishReading = resolve)));
  await choose(panel("Głos").querySelector('input[type="file"]'), [ok]);
  expect(panel("Głos").querySelector('[role="alert"]')).toBeNull();
  // Dopóki plik się wczytuje, nie da się zapisać poprzedniego nagrania zamiast niego.
  const save = () => button("Zapisz w Zebranych", panel("Głos"));
  expect(save().disabled).toBe(true);
  await act(async () => finishReading(bytes));
  await until(() => !save().disabled, "plik przyjęty");
  await click(save());
  const saved = Object.values(library().captures).find((capture) => capture.kind === "audio") as Capture;
  expect(saved.blobs.map((blob) => [blob.name, blob.mime])).toEqual([["notatka.m4a", "audio/mp4"]]);
});

// --- 24: ponowienie przepisania ---

test("nieudane zlecenie przepisania mówi, co się stało: brak sieci, wygasłe logowanie albo odpowiedź serwera", async () => {
  await unmount();
  const demo = createDemoBackend();
  let failure = new BackendError("Nie ma takiego zapisku.", 404);
  const failed: Capture = { id: "nieprzepisany", kind: "photo", text: "", blobs: [{ sha: "b".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }], status: "failed", error: "Przepisywanie nie powiodło się. Spróbuj ponownie.", at: new Date().toISOString(), device: "iPhone" };
  await mount({
    ...demo,
    snapshot: async () => {
      const snapshot = await demo.snapshot();
      return { ...snapshot, library: { ...snapshot.library, captures: { ...snapshot.library.captures, [failed.id]: failed } } };
    },
    processCapture: async () => {
      throw failure;
    },
  });
  await visit("#/zebrane");
  await until(() => card("nieprzepisany") !== null, "zapisek do ponowienia");
  const retry = () => click(button("Spróbuj ponownie", card("nieprzepisany")));

  await retry();
  expect(notice()).toBe("Nie udało się zlecić przepisania. Nie ma takiego zapisku.");
  failure = new BackendError("Brak połączenia z serwerem.", 0);
  await retry();
  expect(notice()).toBe("Nie udało się zlecić przepisania. Spróbuj, gdy wróci połączenie.");
  failure = new BackendError("Sesja logowania wygasła.", 401);
  await retry();
  expect(notice()).toBe("Nie udało się zlecić przepisania. Logowanie wygasło: zaloguj się ponownie i spróbuj jeszcze raz.");
});

// --- 25: naciśnięcie przycisku zaraz po pisaniu ---

test("naciśnięcie przycisku myszą nie zabiera fokusu polu treści: zapis przy wyjściu z pola przesuwałby przyciski spod kursora", async () => {
  await unmount();
  const demo = createDemoBackend();
  const failed: Capture = { id: "nieprzepisany", kind: "photo", text: "", blobs: [{ sha: "b".repeat(64), mime: "image/jpeg", size: 10, name: "kartka.jpg" }], status: "failed", error: "Przepisywanie nie powiodło się. Spróbuj ponownie.", at: new Date().toISOString(), device: "iPhone" };
  await mount({
    ...demo,
    snapshot: async () => {
      const snapshot = await demo.snapshot();
      return { ...snapshot, library: { ...snapshot.library, captures: { ...snapshot.library.captures, [failed.id]: failed } } };
    },
  });
  await visit("#/zebrane");
  await until(() => card("nieprzepisany") !== null, "zapisek z nieudanym przepisaniem");
  cardText("nieprzepisany").focus();
  await type(cardText("nieprzepisany"), "Wiatr od morza.");

  // Przeglądarka przenosi fokus przy naciśnięciu, chyba że strona to odwoła. Pole, które traci fokus, zapisuje
  // poprawkę, a zapisany zapisek przestaje być nieudanym: komunikat znika i przyciski pod nim idą w górę,
  // zanim autor puści klawisz myszy. Odwołane naciśnięcie zostawia kartę taką, w jaką autor celował.
  const pressed = (label: string) => !button(label, card("nieprzepisany")).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  for (const label of ["Spróbuj ponownie", "Nowy tekst", "Dopisz do tekstu", "Odrzuć"]) expect([label, pressed(label)]).toEqual([label, true]);
  expect(document.activeElement).toBe(cardText("nieprzepisany"));
  expect(library().captures.nieprzepisany).toMatchObject({ text: "", status: "failed" });

  // Samo kliknięcie zapisuje poprawkę i otwiera formularz w jednym kroku.
  await click(button("Nowy tekst", card("nieprzepisany")));
  expect(library().captures.nieprzepisany).toMatchObject({ text: "Wiatr od morza.", status: "ready" });
  expect(card("nieprzepisany").querySelector('input[placeholder="Można nadać później"]')).not.toBeNull();
});

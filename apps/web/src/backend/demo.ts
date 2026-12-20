import {
  type AnyDraftEvent,
  type Library,
  type RevisionMeta,
  type ServerMessage,
  type StoredEvent,
  type Suggestion,
  apply,
  countWords,
  emptyLibrary,
  newId,
  validate,
} from "@skryba/core";
import type { Backend } from "./types.ts";

/**
 * Wersja pokazowa: cały „serwer” działa w pamięci przeglądarki, na zmyślonych
 * tekstach. Służy do oglądania interfejsu bez instalacji i bez klucza API.
 */

const LATARNIK_1 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę.`;

const LATARNIK_2 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę. Wspinał się po schodach wolno, licząc stopnie, choć znał je na pamięć: sto dwadzieścia trzy.

Na górze ktoś już był.`;

const LATARNIK_3 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę. Wspinał się po schodach wolno, licząc stopnie, choć znał je na pamięć: sto dwadzieścia trzy.

Na górze ktoś już był. Dziewczynka w żółtym płaszczu siedziała przy soczewce i wogóle nie wyglądała na przestraszoną.

— Napewno pan mnie nie pamięta — powiedziała. — Byłam tu wczoraj. I jutro też będę.

Latarnik miał sześćdziesiąt lat i rzadnej wnuczki. Postawił lampę na podłodze, usiadł na ostatnim, sto dwudziestym stopniu i postanowił, że tym razem nie zapyta o nic.`;

const SEN_1 = `09:40

Szedłem przez miasto, w którym wszystkie zegary pokazywały inną godzinę, a ludzie umawiali się „na wczoraj”. W tramwaju konduktor sprzedawał bilety na przystanki, których jeszcze nie zbudowano. Kupiłem jeden. Wysiadłem w polu.`;

const SEN_2 = `07:15

Dom babci, ale z dodatkowym piętrem, o którym nikt mi nie powiedział. Na piętrze stał stół nakryty dla dwunastu osób i wszystkie krzesła były ciepłe.`;

const POMYSL = `Miasto, w którym pamięć jest walutą: za chleb płaci się wspomnieniem. Bogaci pamiętają wszystko, biedni budzą się codziennie od nowa.

Bohaterka pracuje w kantorze i widzi, co ludzie sprzedają najchętniej.`;

const ZAPISEK = `Zdanie na początek rozdziału: „Najtrudniej jest zgasić światło, które samemu się zapaliło.”`;

const PRZEPISANE = `Schody w latarni skrzypią tylko wtedy, gdy ktoś schodzi. W górę idzie się po cichu.

Sprawdzić, czy to prawda [?] — zapytać w Rozewiu.`;

const TYPOS: Suggestion[] = [
  { original: "Mówił że mgła to morze które zapomniało gdzie", replacement: "Mówił, że mgła to morze, które zapomniało, gdzie", category: "interpunkcja", explanation: "Przed „że”, „które” i „gdzie” wprowadzającymi zdanie podrzędne stawiamy przecinek." },
  { original: "i wogóle nie wyglądała", replacement: "i w ogóle nie wyglądała", category: "ortografia", explanation: "„W ogóle” piszemy zawsze rozdzielnie." },
  { original: "— Napewno pan mnie", replacement: "— Na pewno pan mnie", category: "ortografia", explanation: "„Na pewno” piszemy rozdzielnie." },
  { original: "sześćdziesiąt lat i rzadnej wnuczki", replacement: "sześćdziesiąt lat i żadnej wnuczki", category: "ortografia", explanation: "„Żaden” piszemy przez „ż”; „rzadki” (nieczęsty) to inne słowo." },
];

function seed(): AnyDraftEvent[] {
  let n = 0;
  const event = <T extends AnyDraftEvent["type"]>(
    at: string,
    device: string,
    type: T,
    payload: Extract<AnyDraftEvent, { type: T }>["payload"],
  ) => ({ id: `demo-${++n}`, at, device, type, payload }) as AnyDraftEvent;
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  return [
    event(ago(60 * 24 * 9), "Mac", "work.created", { workId: "latarnik", revisionId: "l1", title: "Latarnik", shelf: "Opowiadania", date: ago(60 * 24 * 9).slice(0, 10), text: LATARNIK_1, origin: "editor" }),
    event(ago(60 * 24 * 9 - 6), "Mac", "work.revised", { workId: "latarnik", revisionId: "l2", baseRevisionId: "l1", text: LATARNIK_2, origin: "editor" }),
    event(ago(60 * 24 * 9 - 7), "Mac", "revision.labeled", { workId: "latarnik", revisionId: "l2", label: "pierwszy szkic" }),
    event(ago(60 * 26), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l3", baseRevisionId: "l2", text: LATARNIK_3.replace(" Postawił lampę na podłodze, usiadł na ostatnim, sto dwudziestym stopniu i postanowił, że tym razem nie zapyta o nic.", ""), origin: "editor" }),
    event(ago(60 * 26 - 4), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l4", baseRevisionId: "l3", text: LATARNIK_3, origin: "editor" }),
    event(ago(60 * 24 * 30), "Mac", "work.created", { workId: "kantor", revisionId: "k1", title: "Kantor pamięci", shelf: "Pomysły", date: null, text: POMYSL, origin: "editor" }),
    event(ago(60 * 24 * 3), "iPhone", "work.created", { workId: "sen1", revisionId: "s1", title: "Miasto bez godziny", shelf: "Sennik", date: ago(60 * 24 * 3).slice(0, 10), text: SEN_1, origin: "capture", note: "Z zapisku (nagranie)" }),
    event(ago(60 * 24 * 12), "iPhone", "work.created", { workId: "sen2", revisionId: "s2", title: "Dodatkowe piętro", shelf: "Sennik", date: ago(60 * 24 * 12).slice(0, 10), text: SEN_2, origin: "editor" }),
    event(ago(50), "iPhone", "capture.added", { captureId: "c1", kind: "text", text: ZAPISEK, blobs: [] }),
  ];
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createDemoBackend(): Backend {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  const listeners = new Set<(message: ServerMessage) => void>();
  const blobs = new Map<string, string>();

  const append = (event: AnyDraftEvent): void => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    for (const listener of listeners) listener({ t: "event", event: stored });
  };
  const emit = <T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]) =>
    append({ id: newId(), at: new Date().toISOString(), device: "serwer", type, payload } as AnyDraftEvent);

  for (const event of seed()) append(event);

  return {
    demo: true,
    info: async () => ({
      user: "wersja pokazowa",
      ai: { available: true, model: "przykładowe odpowiedzi" },
      transcription: { available: true, engine: "przykładowe" },
    }),
    snapshot: async () => ({ library, seq: log.length }),

    async postEvents(events) {
      await delay(120);
      const accepted: string[] = [];
      const rejected: { id: string; reason: string }[] = [];
      for (const event of events) {
        if (log.some((e) => e.id === event.id)) {
          accepted.push(event.id);
          continue;
        }
        const reason = validate(library, event, true);
        if (reason) {
          rejected.push({ id: event.id, reason });
          continue;
        }
        append(event);
        accepted.push(event.id);
        if (event.type === "capture.added" && event.payload.kind !== "text") {
          const captureId = event.payload.captureId;
          emit("capture.processing", { captureId });
          setTimeout(() => emit("capture.transcribed", { captureId, text: PRZEPISANE, engine: "przykład" }), 2500);
        }
      }
      return { accepted, rejected, seq: log.length };
    },

    connect(after, onMessage, onStatus) {
      const start = after();
      queueMicrotask(() => {
        for (const event of log) if (event.seq > start) onMessage({ t: "event", event });
        listeners.add(onMessage);
        onStatus("online");
        onMessage({ t: "hello", seq: log.length });
      });
      return () => listeners.delete(onMessage);
    },

    async revisions(workId) {
      const labels = new Map<string, string | null>();
      for (const e of log) if (e.type === "revision.labeled" && e.payload.workId === workId) labels.set(e.payload.revisionId, e.payload.label);
      const list: RevisionMeta[] = [];
      for (const e of log) {
        if ((e.type !== "work.created" && e.type !== "work.revised") || e.payload.workId !== workId) continue;
        const label = labels.get(e.payload.revisionId);
        list.push({
          id: e.payload.revisionId,
          seq: e.seq,
          at: e.at,
          device: e.device,
          origin: e.payload.origin,
          ...(e.payload.note ? { note: e.payload.note } : {}),
          ...(label ? { label } : {}),
          words: countWords(e.payload.text),
          chars: e.payload.text.length,
        });
      }
      return list.sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
    },

    async revisionText(workId, revisionId) {
      for (const e of log) {
        if ((e.type === "work.created" || e.type === "work.revised") && e.payload.workId === workId && e.payload.revisionId === revisionId) {
          return e.payload.text;
        }
      }
      throw new Error("Nie ma takiej wersji.");
    },

    async uploadBlob(blob, name) {
      const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      blobs.set(sha, URL.createObjectURL(blob));
      return { sha, mime: blob.type, size: blob.size, name };
    },
    blobUrl: (sha) => blobs.get(sha) ?? "",
    async processCapture(captureId) {
      emit("capture.processing", { captureId });
      setTimeout(() => emit("capture.transcribed", { captureId, text: PRZEPISANE, engine: "przykład" }), 2000);
    },

    async proofread(_workId, text) {
      await delay(1400);
      const suggestions = TYPOS.filter((s) => text.includes(s.original));
      return {
        suggestions,
        summary:
          suggestions.length > 0
            ? "Powtarzają się dwie rzeczy: brak przecinka przed „że” i „które” oraz pisownia łączna wyrażeń, które piszemy rozdzielnie."
            : "W wersji pokazowej korekta zna tylko błędy z opowiadania „Latarnik”. Prawdziwy Claude sprawdzi każdy tekst.",
      };
    },

    async define(word) {
      await delay(900);
      return {
        lemma: word.toLowerCase(),
        partOfSpeech: "przykład",
        definitions: [
          "To przykładowa odpowiedź wersji pokazowej. W prawdziwej aplikacji Claude podaje znaczenia słowa, zaczynając od tego, które pasuje do Twojego zdania.",
        ],
        synonyms: ["przykład", "wzór", "próbka"],
        examples: ["W prawdziwej aplikacji znajdziesz tu jedno–dwa zdania z użyciem słowa."],
        spellingNote: "",
        fitsContext: "Tutaj Claude ocenia, czy słowo pasuje do zdania, w którym je zaznaczono.",
      };
    },

    async coherence(_workId, text) {
      await delay(1800);
      const findings = [];
      if (text.includes("sto dwadzieścia trzy") && text.includes("sto dwudziestym stopniu")) {
        findings.push({
          quote: "usiadł na ostatnim, sto dwudziestym stopniu",
          severity: "sprzeczność" as const,
          issue: "Wcześniej schody mają sto dwadzieścia trzy stopnie, a tutaj ostatni jest sto dwudziesty.",
          suggestion: "Ujednolić liczbę stopni albo pokazać, że latarnik się pomylił — wtedy pomyłka może coś znaczyć.",
        });
      }
      if (text.includes("Byłam tu wczoraj")) {
        findings.push({
          quote: "Byłam tu wczoraj. I jutro też będę.",
          severity: "niejasność" as const,
          issue: "Nie wiadomo, czy latarnik widzi dziewczynkę pierwszy raz. „Tym razem nie zapyta” sugeruje, że nie, ale wcześniej nic na to nie wskazuje.",
          suggestion: "Jedno zdanie wcześniej, które zdradzi, że to się już zdarzało, przygotuje zakończenie.",
        });
      }
      return {
        summary:
          findings.length > 0
            ? "Scena trzyma nastrój i ma mocne zakończenie. Dwie rzeczy mogą zatrzymać czytelnika."
            : "To przykładowa odpowiedź wersji pokazowej; uwagi są przygotowane dla opowiadania „Latarnik”.",
        findings,
      };
    },

    async ask() {
      await delay(1200);
      return {
        answer:
          "To przykładowa odpowiedź wersji pokazowej. W prawdziwej aplikacji Claude odpowiada na pytanie o Twój tekst, cytując jego fragmenty.",
      };
    },
  };
}

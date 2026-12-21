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

const POMYSL = `Latarnia, która świeci tylko wtedy, gdy ktoś na lądzie tęskni. Im większa tęsknota, tym dalej sięga światło.

Kto pilnuje takiej latarni? Ktoś, kto sam nie umie tęsknić?`;

const POMYSL_2 = `Bibliotekarka, która wypożycza ludziom cudze dni: wtorek rybaka, niedzielę kominiarza. Trzeba je oddać w terminie i bez zagnieceń.`;

const MALE = `Stary zegarmistrz naprawiał tylko te zegarki, które się spieszyły. O spóźnialskich mówił, że mają rację.`;

/** Książka pokazowa: krótkie rozdziały, żeby było widać konspekt, części i etapy pracy. */
const BOOK = "Kantor pamięci";

const CHAPTERS: { id: string; title: string; status?: "idea" | "draft" | "revision" | "done"; synopsis?: string; text: string }[] = [
  {
    id: "kp1",
    title: "Kurs dnia",
    status: "done",
    synopsis: "Lena otwiera kantor i wywiesza kurs: ile chleba za jedno wspomnienie z dzieciństwa.",
    text: `Kantor otwierano o siódmej, zanim miasto zdążyło sobie cokolwiek przypomnieć. Lena wywiesiła tabliczkę z kursem dnia: jedno lato nad rzeką — trzy bochenki chleba, pierwszy śnieg — pół litra mleka.

Wspomnienia z dzieciństwa trzymały cenę najlepiej. Ludzie oddawali je niechętnie i dlatego właśnie były coś warte.

Pierwszy klient przyszedł z imieniem psa. Chciał za nie bilet tramwajowy.

— Na pewno? — zapytała, bo tak kazał regulamin.

— Pies i tak już nie żyje — powiedział i położył imię na ladzie.

***

Wieczorem policzyła kasę. Zgadzało się wszystko poza jednym: w szufladzie leżało wspomnienie, którego nikt nie sprzedał.`,
  },
  {
    id: "kp2",
    title: "Człowiek bez wtorków",
    status: "done",
    synopsis: "Do kantoru przychodzi Witold, który sprzedał wszystkie swoje wtorki i chce odkupić jeden.",
    text: `Witold sprzedawał wtorki od dwudziestu lat. Zaczął od nudnych, potem poszły te z deszczem, a na końcu — jak sam mówił — także te, w których coś się działo.

— Chcę odkupić jeden — oznajmił. — Ten, w którym poznałem żonę.

Lena sprawdziła w księdze. Wtorek był dawno odsprzedany dalej, komuś, kto za niego zapłacił całą jesienią.

— Mogę panu zaproponować cudzy — powiedziała ostrożnie. — Bardzo podobny.

Witold długo patrzył na swoje ręce, jakby szukał w nich odpowiedzi, którą kiedyś znał.`,
  },
  {
    id: "kp3",
    title: "Szuflada",
    status: "revision",
    synopsis: "Lena ogląda wspomnienie z szuflady: obcy pokój, w którym ktoś woła ją po imieniu.",
    text: `Nie wolno było oglądać towaru. Regulamin mówił o tym w paragrafie drugim, zaraz po godzinach otwarcia.

Wspomnienie z szuflady było ciepłe jak kamień po całym dniu słońca. Lena obejrzała je przy zgaszonym świetle: obcy pokój, żółta firanka, zapach pasty do podłóg. Ktoś wołał z kuchni.

Wołał ją. Po imieniu, którego nie używała od lat.`,
  },
  {
    id: "kp4",
    title: "Biedni budzą się od nowa",
    status: "draft",
    synopsis: "Dzielnica za torami: ludzie, którzy sprzedali wszystko i co rano poznają się na nowo.",
    text: `Za torami mieszkali ci, którzy sprzedali wszystko. Rano wychodzili przed domy i przedstawiali się sobie nawzajem, grzecznie, z lekkim ukłonem, jak goście na cudzym weselu.

Lena szła tam pierwszy raz. Niosła w kieszeni cudze wspomnienie i miała wrażenie, że wszyscy to słyszą.`,
  },
  {
    id: "kp5",
    title: "Księga główna",
    status: "draft",
    text: `W księdze głównej każda transakcja miała dwie strony: kto sprzedał i kto kupił. Przy wspomnieniu z żółtą firanką druga rubryka była pusta.

To znaczy — nie pusta. Wytarta.`,
  },
  { id: "kp6", title: "Żółta firanka", status: "idea", synopsis: "Lena odnajduje dom ze wspomnienia. Mieszka tam ktoś, kto pamięta ją lepiej niż ona siebie.", text: "" },
  { id: "kp7", title: "Kurs zamknięcia", status: "idea", text: "" },
];

const NOTATKA_POSTACIE = `## Lena

Kasjerka w kantorze, trzydzieści cztery lata. Nie pamięta niczego sprzed dziesiątego roku życia i uważa, że tak ma każdy.

## Witold

Sprzedał wszystkie wtorki. Mówi powoli, bo w zdaniach też brakuje mu słów.`;

const NOTATKA_ZASADY = `- Wspomnienia nie da się skopiować: sprzedane znika u sprzedającego.
- Kurs ustala się codziennie rano.
- Kupione wspomnienie pamięta się jak własne, ale „pod światło” widać, że jest cudze.`;

const ODLOZONE = `Tramwaj numer sześć jeździł tylko we wspomnieniach. Kto chciał nim pojechać, musiał najpierw kupić cudzą podróż.`;

const DZIENNIK: { id: string; shelf: string; title: string; daysAgo?: number; yearsAgo?: number; text: string }[] = [
  { id: "sen1", shelf: "Sennik", title: "Miasto bez godziny", daysAgo: 3, text: SEN_1 },
  { id: "sen2", shelf: "Sennik", title: "Dodatkowe piętro", daysAgo: 12, text: SEN_2 },
  { id: "sen3", shelf: "Sennik", title: "Rzeka pod podłogą", daysAgo: 41, text: `06:50\n\nPod deskami w kuchni płynęła rzeka. Wszyscy o niej wiedzieli i nikt nie uważał, że to dziwne. Mama podnosiła jedną deskę i łowiła łyżki.` },
  { id: "sen4", shelf: "Sennik", title: "Egzamin z ciszy", yearsAgo: 1, text: `08:05\n\nZdawałem egzamin z ciszy. Komisja siedziała za stołem i słuchała, czy milczę wystarczająco głośno.` },
  { id: "sen5", shelf: "Sennik", title: "Pociąg do środy", yearsAgo: 3, text: `05:30\n\nNa dworcu zapowiadali pociąg do środy. Peron był pełen ludzi z walizkami, w których tykały budziki.` },
  { id: "pod1", shelf: "Podróże", title: "Rozewie, latarnia", daysAgo: 6, text: `Wiatr taki, że notes trzeba trzymać oburącz. Latarnik (prawdziwy!) powiedział, że mgła przychodzi tu „jak sąsiadka — bez pukania”.\n\nSchodów jest więcej, niż się wydaje z dołu.` },
  { id: "pod2", shelf: "Podróże", title: "Pociąg nocny", daysAgo: 7, text: `Przedział na sześć osób i jedna lampka. Pani naprzeciwko obiera jabłko tak, żeby skórka się nie urwała. Udaje jej się aż do Bydgoszczy.` },
  { id: "pod3", shelf: "Podróże", title: "Stary port", daysAgo: 220, text: `Liny grubsze od ramienia, a węzły zawiązane tak, jakby ktoś chciał coś powiedzieć na zawsze.` },
  { id: "pod4", shelf: "Podróże", title: "Schronisko pod przełęczą", yearsAgo: 2, text: `Herbata z termosu smakuje tu jak nagroda. Na ścianie wisi mapa, na której ktoś ołówkiem dorysował ścieżkę „tylko dla upartych”.` },
  { id: "cod1", shelf: "Codziennik", title: "", daysAgo: 0, text: `Dwie strony przed śniadaniem. Rozdział czwarty wreszcie ruszył, kiedy przestałem tłumaczyć, a zacząłem pokazywać.` },
  { id: "cod2", shelf: "Codziennik", title: "Dzień bez pisania", daysAgo: 1, text: `Nic nie napisałem i nie mam z tego powodu wyrzutów. Za to długi spacer i jedno zdanie zapisane na paragonie.` },
  { id: "cod3", shelf: "Codziennik", title: "Wdzięczność", daysAgo: 30, text: `Za ciszę w czytelni. Za ołówek, który nie skrzypi. Za to, że ktoś oddał mój zgubiony notes.` },
];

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
  const DAY = 60 * 24;
  const pad = (value: number) => String(value).padStart(2, "0");
  /** Data lokalna sprzed tylu dni albo tego samego dnia sprzed tylu lat. */
  const dateOf = (daysAgo: number, yearsAgo = 0) => {
    const d = new Date(now - daysAgo * DAY * 60_000);
    return `${d.getFullYear() - yearsAgo}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const deadline = new Date(now + 21 * DAY * 60_000);

  const events: AnyDraftEvent[] = [
    event(ago(DAY * 60), "Mac", "shelf.set", {
      shelf: BOOK,
      kind: "book",
      author: "Autor Pokazowy",
      subtitle: "Opowieść o mieście, w którym płaci się wspomnieniami",
      description: "Przykładowa książka: konspekt, części, etapy pracy i notatki.",
      goal: { words: 1500, deadline: `${deadline.getFullYear()}-${pad(deadline.getMonth() + 1)}-${pad(deadline.getDate())}` },
    }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Sennik", kind: "journal", color: "plum", description: "Sny zapisywane zaraz po przebudzeniu." }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Podróże", kind: "journal", color: "teal" }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Codziennik", kind: "journal", color: "amber" }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Opowiadania", kind: "collection" }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Pomysły", kind: "collection", description: "Zalążki, do których warto wrócić." }),

    event(ago(DAY * 9), "Mac", "work.created", { workId: "latarnik", revisionId: "l1", title: "Latarnik", shelf: "Opowiadania", date: null, text: LATARNIK_1, origin: "editor", status: "revision" }),
    event(ago(DAY * 9 - 6), "Mac", "work.revised", { workId: "latarnik", revisionId: "l2", baseRevisionId: "l1", text: LATARNIK_2, origin: "editor" }),
    event(ago(DAY * 9 - 7), "Mac", "revision.labeled", { workId: "latarnik", revisionId: "l2", label: "pierwszy szkic" }),
    event(ago(60 * 26), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l3", baseRevisionId: "l2", text: LATARNIK_3.replace(" Postawił lampę na podłodze, usiadł na ostatnim, sto dwudziestym stopniu i postanowił, że tym razem nie zapyta o nic.", ""), origin: "editor" }),
    event(ago(60 * 26 - 4), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l4", baseRevisionId: "l3", text: LATARNIK_3, origin: "editor" }),
    event(ago(DAY * 20), "Mac", "work.created", { workId: "zegarmistrz", revisionId: "z1", title: "Zegarmistrz", shelf: "Opowiadania", date: null, text: MALE, origin: "editor", status: "draft" }),
    event(ago(DAY * 30), "Mac", "work.created", { workId: "tesknota", revisionId: "t1", title: "Latarnia tęsknoty", shelf: "Pomysły", date: null, text: POMYSL, origin: "editor", status: "idea" }),
    event(ago(DAY * 14), "iPhone", "work.created", { workId: "dni", revisionId: "d1", title: "Wypożyczalnia dni", shelf: "Pomysły", date: null, text: POMYSL_2, origin: "capture", note: "Z zapisku (tekst)", status: "idea" }),
  ];

  CHAPTERS.forEach((chapter, index) => {
    const at = ago(DAY * (40 - index * 5));
    events.push(
      event(at, "Mac", "work.created", {
        workId: chapter.id,
        revisionId: `${chapter.id}-1`,
        title: chapter.title,
        shelf: BOOK,
        date: null,
        text: chapter.text,
        origin: "editor",
        ...(chapter.status ? { status: chapter.status } : {}),
      }),
    );
    if (chapter.synopsis) events.push(event(at, "Mac", "work.updated", { workId: chapter.id, synopsis: chapter.synopsis }));
  });
  events.push(
    event(ago(DAY * 35), "Mac", "work.created", { workId: "kp-postacie", revisionId: "kpn1", title: "Postacie", shelf: BOOK, date: null, text: NOTATKA_POSTACIE, origin: "editor", role: "note" }),
    event(ago(DAY * 34), "Mac", "work.created", { workId: "kp-zasady", revisionId: "kpn2", title: "Zasady świata", shelf: BOOK, date: null, text: NOTATKA_ZASADY, origin: "editor", role: "note" }),
    event(ago(DAY * 18), "Mac", "work.created", { workId: "kp-tramwaj", revisionId: "kpc1", title: "Tramwaj numer sześć", shelf: BOOK, date: null, text: ODLOZONE, origin: "editor", role: "cut" }),
    event(ago(DAY * 17), "Mac", "shelf.set", {
      shelf: BOOK,
      outline: [
        { part: "Część pierwsza: Kantor", id: "p1" },
        { work: "kp1" },
        { work: "kp2" },
        { work: "kp3" },
        { part: "Część druga: Za torami", id: "p2" },
        { work: "kp4" },
        { work: "kp5" },
        { work: "kp6" },
        { work: "kp7" },
      ],
    }),
  );

  for (const entry of DZIENNIK) {
    const date = dateOf(entry.daysAgo ?? 0, entry.yearsAgo ?? 0);
    const at = entry.yearsAgo ? `${date}T08:30:00.000Z` : ago((entry.daysAgo ?? 0) * DAY + 90);
    events.push(event(at, "iPhone", "work.created", { workId: entry.id, revisionId: `${entry.id}-1`, title: entry.title, shelf: entry.shelf, date, text: entry.text, origin: "editor" }));
  }

  events.push(event(ago(50), "iPhone", "capture.added", { captureId: "c1", kind: "text", text: ZAPISEK, blobs: [] }));
  // Dziennik zdarzeń jest uporządkowany w czasie, tak jak na prawdziwym serwerze.
  return events.sort((a, b) => a.at.localeCompare(b.at));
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

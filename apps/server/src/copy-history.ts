import { type AnyDraftEvent, type Library, type StoredEvent, type Work, apply, safeName, tabOfWork, workFile } from "@skryba/core";

/**
 * Biblioteka jako pliki Markdown i jej historia jako kolejne stany tych plików. Z tego samego układu plików
 * korzysta zwykły eksport do katalogu (`scripts/export.ts`) i kopia w repozytorium Git (`scripts/export-git.ts`),
 * która odtwarza dziennik zdarzeń krok po kroku i każdy krok zapisuje osobnym wpisem w historii repozytorium.
 * Nic tu nie dotyka dysku ani Gita.
 */

/** Spis plików, który eksport zostawia po sobie: tylko je wolno mu potem nadpisać albo usunąć. */
export const MANIFEST = ".skryba-export.json";

export const manifestOf = (paths: Iterable<string>): string => `${JSON.stringify([...paths].sort(), null, 2)}\n`;

/**
 * Pliki tekstów złożone wcześniej. Plik zależy od tekstu i od nazwy jego zakładki, która leży przy zbiorze:
 * tekst bywa tym samym obiektem, gdy autor zmienił tylko nazwę zakładki.
 */
export type Rendered = WeakMap<Work, { tab: string | undefined; content: string }>;

/**
 * Pliki tekstów w jednej chwili: ścieżka z ukośnikami (zbiór, potem data i tytuł) i treść pliku. Teksty z kosza
 * nie mają pliku. Dwa teksty pod tą samą nazwą dostają numer w kolejności powstania, tak samo jak nazwa, pod którą
 * leży już cudzy plik (`taken`). Plik tekstu, którego obiekt się nie zmienił, nie jest składany drugi raz.
 */
export function libraryTree(library: Library, taken: (relative: string) => boolean, rendered: Rendered = new WeakMap()): Map<string, string> {
  const works = Object.values(library.works)
    .filter((work) => !work.trashed)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const tree = new Map<string, string>();
  const written = new Set<string>();
  for (const work of works) {
    const shelf = safeName(work.shelf || "Bez półki");
    const base = safeName([work.date, work.title].filter(Boolean).join(" ") || work.id);
    const busy = (name: string) => written.has(name.toLowerCase()) || taken(name);
    let relative = `${shelf}/${base}.md`;
    for (let n = 2; busy(relative); n++) relative = `${shelf}/${base} (${n}).md`;
    written.add(relative.toLowerCase());
    const tab = tabOfWork(library, work)?.name;
    let made = rendered.get(work);
    if (made === undefined || made.tab !== tab) {
      made = { tab, content: workFile(work, tab) };
      rendered.set(work, made);
    }
    tree.set(relative, made.content);
  }
  return tree;
}

/** Jeden krok historii: stan biblioteki po nim, zdarzenie, na którym się kończy, i opis dla wpisu w repozytorium. */
export interface HistoryStep {
  library: Library;
  seq: number;
  /** Data wpisu: chwila ostatniego zdarzenia kroku, a dla tekstu odłożonego z zapisku jego własna, dawna data. */
  at: string;
  subject: string;
  /** Dopisek do opisu wpisu: kiedy tekst trafił do biblioteki, gdy wpis stoi pod dawną datą. */
  note?: string;
}

/** Autozapisy jednego tekstu bez dłuższej przerwy to jeden krok, jak jedna sesja w panelu historii. */
const SESSION_GAP_MS = 20 * 60 * 1000;
const MAX_NAME = 80;

/**
 * Zmiany opisu z jednej chwili i jednego urządzenia to jedno działanie (import dopisujący godziny, przeniesienie
 * zaznaczonych tekstów), więc jeden krok, choć zdarzeń jest tyle, ile tekstów.
 */
const sameBatch = (event: StoredEvent, last: StoredEvent) => event.type === "work.updated" && last.type === "work.updated" && event.at === last.at && event.device === last.device;

/**
 * Tekst odłożony z zapisku ma własną datę, gdy powstał wcześniej, niż trafił do biblioteki: kartka sfotografowana
 * po latach, nagranie sprzed tygodnia. W historii staje pod tą datą, nie pod dniem przepisania. Godzina to zegar
 * autora zapisany jak czas uniwersalny, więc `git log` pokazuje ją tak, jak stoi przy tekście; bez godziny południe.
 * Git nie zapisuje dat sprzed 1970 roku: taki tekst zostaje przy dniu zdarzenia. Dotyczy tylko powstania tekstu:
 * późniejsze poprawki i dopiski to praca z dnia, w którym je zrobiono.
 */
function ownMoment(event: StoredEvent): string | null {
  if (event.type !== "work.created" || event.payload.origin !== "capture") return null;
  const { date, time } = event.payload;
  if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date) || date >= event.at.slice(0, 10)) return null;
  const moment = `${date}T${typeof time === "string" && /^\d\d:\d\d$/.test(time) ? time : "12:00"}:00.000Z`;
  const ms = Date.parse(moment);
  return Number.isFinite(ms) && ms > 0 ? moment : null;
}

/** Zdarzenia, po których pliki mogą wyglądać inaczej. Inne (zapiski, zużycie AI, ustawienia) nie kończą sesji pisania. */
const touchesFiles = (type: string) => type.startsWith("work.") || type.startsWith("shelf.") || type.startsWith("revision.");

/** Autozapis z edytora: bez opisu, więc nic nie ginie, gdy stanie w jednym wpisie z sąsiednimi. */
function isAutosave(event: AnyDraftEvent): event is Extract<AnyDraftEvent, { type: "work.revised" }> {
  return event.type === "work.revised" && event.payload.origin === "editor" && !event.payload.note;
}

const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
const short = (text: string, limit = MAX_NAME) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);
const named = (text: string) => `„${short(oneLine(text), 60)}”`;

function workLabel(work: Work | undefined): string {
  if (!work) return "Tekst";
  const name = oneLine([work.date, work.title].filter(Boolean).join(" ")) || "bez tytułu";
  return `${oneLine(work.shelf) || "Bez zbioru"} / ${short(name)}`;
}

/** Co się stało z tekstem, słowami historii zmian w aplikacji. */
function whatHappened(event: AnyDraftEvent, before: Work | undefined, after: Work | undefined): string {
  switch (event.type) {
    case "work.created": {
      const { origin, note } = event.payload;
      if (origin === "import") return note ? `import: ${short(oneLine(note))}` : "import";
      if (origin === "capture") return "nowy tekst z zapisku";
      if (origin === "ai") return "odpowiedź AI zachowana jako notatka";
      if (origin === "move") return note ? short(oneLine(note)) : "nowy tekst z przeniesionej treści";
      return "nowy tekst";
    }
    case "work.revised": {
      const { origin, note } = event.payload;
      if (origin === "import") return note ? `import: ${short(oneLine(note))}` : "import";
      if (note) return short(oneLine(note));
      if (origin === "capture") return "dopisek z zapisku";
      if (origin === "ai") return "poprawki AI przyjęte przez autora";
      if (origin === "restore") return "przywrócona wersja";
      if (origin === "move") return "przeniesiona treść";
      return "pisanie";
    }
    case "work.updated": {
      if (before && after && before.shelf !== after.shelf) return `przeniesiony ze zbioru ${named(before.shelf || "Bez zbioru")}`;
      if (before && after && before.title !== after.title) return before.title ? `zmiana tytułu, dawniej ${named(before.title)}` : "nadany tytuł";
      if (before && after && (before.date ?? null) !== (after.date ?? null)) return before.date ? `zmiana daty, dawniej ${before.date}` : "nadana data";
      if (before && after && (before.time ?? null) !== (after.time ?? null)) return after.time ? `godzina wpisu ${after.time}` : "zdjęta godzina wpisu";
      if (before && after && (before.tab ?? null) !== (after.tab ?? null)) return after.tab ? "zmiana zakładki" : "zdjęty z zakładki";
      return "zmiana opisu";
    }
    case "work.trashed":
      return "do kosza";
    case "work.untrashed":
      return "przywrócony z kosza";
    case "work.diverged":
      return "dwie wersje z dwóch urządzeń";
    case "work.conflict-resolved":
      return "wybrana jedna z dwóch wersji";
    default:
      return "zmiana";
  }
}

function subjectOf(first: AnyDraftEvent, last: AnyDraftEvent, before: Library, after: Library, works: number): string {
  if (works > 1) return `Zmiana opisu ${works} tekstów`;
  if (first.type === "shelf.renamed") return `Zbiór ${named(first.payload.from)} nazywa się teraz ${named(first.payload.to)}`;
  if (first.type === "shelf.set" || first.type === "shelf.removed") return `Zbiór ${named(first.payload.shelf)}: zmiana ustawień`;
  const workId = (first.payload as { workId?: unknown }).workId;
  if (typeof workId !== "string") return "Zmiana w bibliotece";
  const was = Object.hasOwn(before.works, workId) ? before.works[workId] : undefined;
  const is = Object.hasOwn(after.works, workId) ? after.works[workId] : undefined;
  return `${workLabel(is ?? was)}: ${whatHappened(last, was, is)}`;
}

/**
 * Kroki historii od stanu `base`: po każdym zdarzeniu, które mogło zmienić pliki, jeden krok, a kolejne autozapisy
 * tego samego tekstu z jednego urządzenia razem, tak jak zmiany opisu wielu tekstów zrobione jednym działaniem. Zdarzenie, którego nie da się złożyć, jest pomijane, jak przy
 * starcie serwera. Czy krok naprawdę zmienił pliki, sprawdza ten, kto je zapisuje.
 */
export function* historySteps(base: Library, events: Iterable<StoredEvent>): Generator<HistoryStep> {
  let state = base;
  let pending: { first: StoredEvent; last: StoredEvent; before: Library; works: Set<unknown> } | null = null;
  const workOf = (event: StoredEvent) => (event.payload as { workId?: unknown }).workId;
  const take = (event: StoredEvent) => {
    try {
      state = apply(state, event);
    } catch {
      /* zdarzenie nie do złożenia: stan zostaje, jaki był */
    }
  };
  const step = (group: NonNullable<typeof pending>): HistoryStep => {
    const subject = subjectOf(group.first, group.last, group.before, state, group.works.size);
    const own = group.first === group.last ? ownMoment(group.last) : null;
    if (!own) return { library: state, seq: group.last.seq, at: group.last.at, subject };
    // Wpis stoi pod datą tekstu; kiedy tekst naprawdę trafił do biblioteki, mówi jego opis.
    return { library: state, seq: group.last.seq, at: own, subject, note: `Tekst ma własną datę; do biblioteki trafił ${group.last.at.slice(0, 10)}.` };
  };
  for (const event of events) {
    if (!touchesFiles(event.type)) {
      take(event);
      continue;
    }
    const sameSession =
      pending !== null &&
      isAutosave(event) &&
      isAutosave(pending.last) &&
      event.payload.workId === pending.last.payload.workId &&
      event.device === pending.last.device &&
      Math.abs(Date.parse(event.at) - Date.parse(pending.last.at)) < SESSION_GAP_MS;
    if (pending && (sameSession || sameBatch(event, pending.last))) {
      take(event);
      pending.last = event;
      pending.works.add(workOf(event));
      continue;
    }
    if (pending) yield step(pending);
    pending = { first: event, last: event, before: state, works: new Set([workOf(event)]) };
    take(event);
    // Autozapis i zmiana opisu czekają na następne zdarzenie: może należeć do tej samej sesji albo tego samego działania.
    if (!isAutosave(event) && event.type !== "work.updated") {
      yield step(pending);
      pending = null;
    }
  }
  if (pending) yield step(pending);
}

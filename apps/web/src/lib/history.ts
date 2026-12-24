import type { Origin, RevisionMeta } from "@skryba/core";

/** Kolejne autozapisy z jednego urządzenia, bez dłuższej przerwy, tworzą jedną sesję pisania. */
export interface Session {
  /** Wersje od najnowszej. */
  revisions: RevisionMeta[];
  day: string;
}

const SESSION_GAP_MS = 20 * 60 * 1000;

/**
 * Dzieli wersje (podane od najnowszej) na sesje. Wersja nazwana, zaimportowana
 * albo przywrócona zawsze zaczyna własną sesję, żeby była widoczna na liście. Tak samo wersja
 * z opisem (zamiana w całej książce i jej cofnięcie): opis widać tylko przy wersji, która stoi osobno.
 */
export function groupSessions(revisions: RevisionMeta[]): Session[] {
  const sessions: Session[] = [];
  for (const revision of revisions) {
    const last = sessions[sessions.length - 1];
    const previous = last?.revisions[last.revisions.length - 1];
    const joins =
      last !== undefined &&
      previous !== undefined &&
      revision.origin === "editor" &&
      previous.origin === "editor" &&
      !revision.label &&
      !previous.label &&
      !revision.note &&
      !previous.note &&
      revision.device === previous.device &&
      dayOf(revision.at) === last.day &&
      Date.parse(previous.at) - Date.parse(revision.at) < SESSION_GAP_MS;
    if (joins) last.revisions.push(revision);
    else sessions.push({ revisions: [revision], day: dayOf(revision.at) });
  }
  return sessions;
}

function dayOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const ORIGIN_LABEL: Record<Origin, string> = {
  editor: "pisanie",
  import: "import",
  capture: "z zapisku",
  ai: "poprawki Claude",
  restore: "przywrócenie",
  move: "przeniesienie",
};

/**
 * Skąd wzięła się wersja. Tekst założony z pochodzeniem „ai” to odpowiedź Claude zachowana jako notatka,
 * a nie poprawki przyjęte w edytorze: `first` mówi, że to wersja, od której tekst się zaczął.
 */
export function originLabel(origin: Origin, first = false): string {
  return first && origin === "ai" ? "odpowiedź Claude" : ORIGIN_LABEL[origin];
}

/** Wersja, od której tekst się zaczął: ta o najniższym numerze zdarzenia, bez względu na zegary urządzeń. */
export function firstRevision(revisions: readonly RevisionMeta[]): string | null {
  let first: RevisionMeta | null = null;
  for (const revision of revisions) if (!first || revision.seq < first.seq) first = revision;
  return first?.id ?? null;
}

const dateFormat = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric" });
const shortDate = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit" });

export function formatDay(iso: string): string {
  return dateFormat.format(new Date(iso));
}

export function formatShortDate(iso: string): string {
  return shortDate.format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso));
}

export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

/** „przed chwilą”, „12 min temu”, „wczoraj”, a dalej zwykła data. */
export function formatRelative(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "przed chwilą";
  if (minutes < 60) return `${minutes} min temu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} godz. temu`;
  const days = Math.round(hours / 24);
  if (days === 1) return "wczoraj";
  if (days < 7) return `${days} dni temu`;
  return formatShortDate(iso);
}

/** Sama forma rzeczownika pasująca do liczby: 1 słowo, 2 słowa, 5 słów. */
export function pluralForm(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const lastTwo = n % 100;
  const last = n % 10;
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return few;
  return many;
}

export function plural(n: number, one: string, few: string, many: string): string {
  return `${n} ${pluralForm(n, one, few, many)}`;
}

import type { EntryTemplate, JournalQuestion } from "./events.ts";
import { byEntryTime, tagCounts } from "./shelves.ts";
import { type Library, type Work, entryOf } from "./state.ts";
import { fold, questionLine, wordsOf } from "./text.ts";

/**
 * Liczenie dziennika: miejsca, w których autor pisał, losowy wpis, przegląd miesiąca i roku, szablony wpisu, pytanie na dziś.
 * Wszystko liczy się z daty wpisu (`Work.date`), nie z chwili jego powstania, i tylko z podanych tekstów:
 * te same funkcje działają w przeglądarce, w wersji pokazowej i w testach. Nic stąd nie trafia do dziennika
 * zdarzeń ani poza urządzenie.
 */

/**
 * Miejsce pisania w postaci porównywalnej. Miejsce jest wolnym tekstem, więc „Kraków”, „krakow” i „KRAKÓW”
 * to dla autora jedno miejsce: klucz nie rozróżnia wielkości liter, polskich znaków ani liczby odstępów.
 * Przecinek i reszta znaków zostają: „Kraków” i „Kraków, Planty” to dwa miejsca.
 */
export function placeKey(place: string): string {
  return fold(place).replace(/\s+/g, " ").trim();
}

export interface PlaceCount {
  /** Nazwa tak, jak autor pisze ją najczęściej. */
  place: string;
  /** Klucz wspólny dla wszystkich pisowni (`placeKey`). */
  key: string;
  /** Ile tekstów powstało w tym miejscu. */
  count: number;
  /** Data najnowszego z nich; `null`, gdy żaden nie ma daty. */
  latest: string | null;
}

/** Ile znaków pisowni różni się od jej klucza: wielkie litery i polskie znaki, czyli staranność zapisu. */
function care(spelling: string): number {
  const plain = fold(spelling);
  let different = 0;
  for (let index = 0; index < spelling.length; index++) if (spelling[index] !== plain[index]) different++;
  return different;
}

/**
 * Miejsca, w których powstały podane teksty, od najczęstszego; przy tej samej liczbie pierwsze jest to,
 * w którym autor pisał ostatnio. Pisownie różniące się tylko wielkością liter albo polskimi znakami liczą
 * się razem, a nazwę daje najczęstsza z nich; gdy dwie są równie częste, wygrywa staranniejsza
 * („Kraków”, nie „krakow”). Teksty z kosza i teksty bez miejsca się nie liczą.
 */
export function placeCounts(works: Iterable<Work>): PlaceCount[] {
  const groups = new Map<string, { count: number; latest: string | null; spellings: Map<string, number> }>();
  for (const work of works) {
    if (work.trashed || !work.place) continue;
    const key = placeKey(work.place);
    if (!key) continue;
    const group = groups.get(key) ?? { count: 0, latest: null, spellings: new Map<string, number>() };
    groups.set(key, group);
    group.count += 1;
    if (work.date !== null && (group.latest === null || work.date > group.latest)) group.latest = work.date;
    const spelling = work.place.replace(/\s+/g, " ").trim();
    group.spellings.set(spelling, (group.spellings.get(spelling) ?? 0) + 1);
  }
  return [...groups]
    .map(([key, group]) => {
      const [place = ""] = [...group.spellings].sort((a, b) => b[1] - a[1] || care(b[0]) - care(a[0]) || a[0].localeCompare(b[0], "pl"))[0] ?? [];
      return { place, key, count: group.count, latest: group.latest };
    })
    .sort((a, b) => b.count - a.count || (b.latest ?? "").localeCompare(a.latest ?? "") || a.place.localeCompare(b.place, "pl"));
}

/** Teksty napisane w podanym miejscu, w dowolnej jego pisowni. */
export function worksAt<T extends Pick<Work, "place">>(works: readonly T[], place: string): T[] {
  const key = placeKey(place);
  return key ? works.filter((work) => work.place !== undefined && placeKey(work.place) === key) : [];
}

/**
 * Losowy wpis do ponownego przeczytania: tylko spośród wpisów, które mają treść i nie leżą w koszu, i nigdy
 * ten sam dwa razy z rzędu (`last` to poprzednio wylosowany), chyba że innego nie ma. Liczbę z przedziału
 * [0, 1) podaje wołający, żeby wynik dało się sprawdzić; `null`, gdy nie ma z czego losować.
 */
export function randomEntry<T extends Pick<Work, "id" | "text" | "trashed">>(works: readonly T[], last: string | null, random: () => number = Math.random): T | null {
  const written = works.filter((work) => !work.trashed && work.text.trim() !== "");
  const pool = written.length > 1 ? written.filter((work) => work.id !== last) : written;
  if (pool.length === 0) return null;
  return pool[Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)))] ?? null;
}

const PERIOD = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const two = (value: number) => String(value).padStart(2, "0");
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Dni miesiąca (1–12). Liczone z reguły, nie z `Date`: ta źle rozumie lata sprzed setnego, a data wpisu bywa literówką. */
function daysInMonth(year: number, month: number): number {
  return month === 2 && isLeap(year) ? 29 : (MONTH_DAYS[month - 1] ?? 30);
}

/** Okres przeglądu dziennika: rok (`RRRR`) albo miesiąc (`RRRR-MM`). */
export function isPeriod(value: unknown): value is string {
  return typeof value === "string" && PERIOD.test(value);
}

/** Pierwszy i ostatni dzień okresu oraz liczba jego dni; rok przestępny ma 366 dni, a jego luty 29. */
export function periodBounds(period: string): { from: string; to: string; days: number } {
  const year = Number(period.slice(0, 4));
  if (period.length === 4) return { from: `${period}-01-01`, to: `${period}-12-31`, days: isLeap(year) ? 366 : 365 };
  const days = daysInMonth(year, Number(period.slice(5, 7)));
  return { from: `${period}-01`, to: `${period}-${two(days)}`, days };
}

/** Który to dzień okresu (od 1): dzień miesiąca albo dzień roku. Data musi leżeć w okresie. */
function dayOfPeriod(period: string, date: string): number {
  const day = Number(date.slice(8, 10));
  if (period.length === 7) return day;
  const year = Number(date.slice(0, 4));
  let before = 0;
  for (let month = 1; month < Number(date.slice(5, 7)); month++) before += daysInMonth(year, month);
  return before + day;
}

/**
 * Miesiące i lata, w których są wpisy, od najstarszego. Przegląd otwiera się tylko dla nich, a „poprzedni”
 * i „następny” przeskakują okresy bez wpisów.
 */
export function journalPeriods(works: Iterable<Work>): { months: string[]; years: string[] } {
  const months = new Set<string>();
  for (const work of works) if (!work.trashed && work.date !== null) months.add(work.date.slice(0, 7));
  const sorted = [...months].sort();
  return { months: sorted, years: [...new Set(sorted.map((month) => month.slice(0, 4)))] };
}

/** Najbliższy okres z listy przed podanym (`-1`) albo po nim (`1`); sam okres nie musi na niej być. */
export function stepPeriod(periods: readonly string[], period: string, direction: -1 | 1): string | null {
  if (direction < 0) {
    for (let index = periods.length - 1; index >= 0; index--) if ((periods[index] as string) < period) return periods[index] as string;
    return null;
  }
  return periods.find((other) => other > period) ?? null;
}

/** Jeden miesiąc w przeglądzie roku. */
export interface MonthSummary {
  /** `RRRR-MM`. */
  month: string;
  entries: number;
  /** Dni z wpisem. */
  days: number;
  words: number;
}

export interface JournalReview {
  period: string;
  /** Pierwszy i ostatni dzień okresu. */
  from: string;
  to: string;
  /** Dni okresu: 28–31 w miesiącu, 365 albo 366 w roku. */
  totalDays: number;
  /** Dni okresu, które już nadeszły, z dzisiejszym; cały okres, gdy minął, i 0, gdy jeszcze się nie zaczął. */
  elapsedDays: number;
  /** Wpisy okresu po kolei, od najstarszego (`byEntryTime`). */
  entries: Work[];
  /** Dni, w których jest choć jeden wpis. */
  days: number;
  /** Z tych dni te, które już nadeszły: wpis z jutrzejszą datą nie liczy się do „dotąd”. */
  daysSoFar: number;
  words: number;
  /** Wpis o największej liczbie słów; przy remisie wcześniejszy. `null`, gdy żaden wpis nie ma treści. */
  longest: Work | null;
  places: PlaceCount[];
  tags: { tag: string; count: number }[];
  /** Wpisy według godziny pisania (`Work.time`): 24 liczby, od północy. */
  hours: number[];
  /** Wpisy bez godziny: nie ma ich wśród godzin. */
  untimed: number;
  /** Wpisy dzień po dniu; dni bez wpisu tu nie ma. */
  byDay: { date: string; works: Work[] }[];
  /** Dwanaście miesięcy roku, także te bez wpisów; `null` w przeglądzie miesiąca. */
  months: MonthSummary[] | null;
  /** Dzienniki, z których są wpisy, od najliczniejszego. */
  journals: { shelf: string; entries: number; words: number }[];
}

/**
 * Przegląd miesiąca albo roku: co autor w tym okresie zapisał. Liczy się data wpisu (`Work.date`), więc wpis
 * dopisany dziś pod datą sprzed roku należy do tamtego roku, a wpis bez daty nie należy do żadnego okresu.
 * Wpisy z kosza się nie liczą; pusty wpis liczy się jak na liście dziennika (jest wpisem, ma zero słów).
 * To przegląd wpisów, nie pisania: ile słów powstało danego dnia i jakie były serie, liczy `stats.ts`.
 */
export function journalReview(works: Iterable<Work>, period: string, today: string): JournalReview {
  const { from, to, days: totalDays } = periodBounds(period);
  const entries = [...works].filter((work) => !work.trashed && work.date !== null && work.date >= from && work.date <= to).sort(byEntryTime);
  const elapsedDays = today < from ? 0 : today > to ? totalDays : dayOfPeriod(period, today);

  const byDay: { date: string; works: Work[] }[] = [];
  const hours = Array<number>(24).fill(0);
  const perJournal = new Map<string, { shelf: string; entries: number; words: number }>();
  const months: MonthSummary[] | null = period.length === 4 ? Array.from({ length: 12 }, (_, index) => ({ month: `${period}-${two(index + 1)}`, entries: 0, days: 0, words: 0 })) : null;
  let words = 0;
  let untimed = 0;
  let longest: Work | null = null;
  for (const work of entries) {
    const date = work.date as string;
    const count = wordsOf(work);
    words += count;
    if (count > 0 && (longest === null || count > wordsOf(longest))) longest = work;
    const last = byDay[byDay.length - 1];
    const firstOfDay = last?.date !== date;
    if (last && !firstOfDay) last.works.push(work);
    else byDay.push({ date, works: [work] });
    const hour = work.time && /^\d{2}:\d{2}$/.test(work.time) ? Number(work.time.slice(0, 2)) : Number.NaN;
    if (hour >= 0 && hour < 24) hours[hour] = (hours[hour] ?? 0) + 1;
    else untimed += 1;
    const journal = perJournal.get(work.shelf) ?? { shelf: work.shelf, entries: 0, words: 0 };
    perJournal.set(work.shelf, journal);
    journal.entries += 1;
    journal.words += count;
    const month = months?.[Number(date.slice(5, 7)) - 1];
    if (month) {
      month.entries += 1;
      month.words += count;
      if (firstOfDay) month.days += 1;
    }
  }
  return {
    period,
    from,
    to,
    totalDays,
    elapsedDays,
    entries,
    days: byDay.length,
    daysSoFar: byDay.filter((day) => day.date <= today).length,
    words,
    longest,
    places: placeCounts(entries),
    tags: tagCounts(entries),
    hours,
    untimed,
    byDay,
    months,
    journals: [...perJournal.values()].sort((a, b) => b.entries - a.entries || b.words - a.words || a.shelf.localeCompare(b.shelf, "pl")),
  };
}

/**
 * Gdzie staje kursor we wpisie zaczętym z szablonu: w pierwszym pustym wierszu, który ma nad sobą treść
 * (pod pierwszym nagłówkiem albo pytaniem), a gdy takiego nie ma — na końcu. Autor ustawia więc to miejsce
 * samym układem szablonu, bez osobnego znacznika.
 */
export function templateCursor(text: string): number {
  let offset = 0;
  let above = false;
  for (const line of text.split("\n")) {
    const blank = line.trim() === "";
    if (blank && above) return offset;
    if (!blank) above = true;
    offset += line.length + 1;
  }
  return text.length;
}

/**
 * Lista z jedną pozycją zmienioną albo dopisaną na końcu. Listy ustawień (szablony wpisu) zapisują się
 * w całości, więc każda zmiana autora jest nakładana na listę, która jest w bibliotece w chwili zapisu,
 * a nie na tę sprzed otwarcia okna: pozycje dodane tymczasem na innym urządzeniu zostają. Pozycja, którą
 * tam usunięto, a tu właśnie poprawiono, wraca na koniec — praca autora nie przepada.
 */
export function withItem<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.some((other) => other.id === item.id) ? list.map((other) => (other.id === item.id ? item : other)) : [...list, item];
}

export function withoutItem<T extends { id: string }>(list: readonly T[], id: string): T[] {
  return list.filter((item) => item.id !== id);
}

/** Lista z pozycją przesuniętą o jedno miejsce w górę (`-1`) albo w dół (`1`); na brzegu zostaje bez zmian. */
export function movedItem<T extends { id: string }>(list: readonly T[], id: string, by: -1 | 1): T[] {
  const from = list.findIndex((item) => item.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[from], next[to]] = [next[to] as T, next[from] as T];
  return next;
}

/**
 * Pod jaką nazwą jest teraz zbiór, którego nazwa zniknęła z biblioteki. Zmiana nazwy (także na innym
 * urządzeniu) przenosi teksty i ustawienia pod nową nazwę, a biblioteka nie pamięta, że to ten sam zbiór;
 * okno otwarte dla starej nazwy zapisałoby ustawienia do zbioru, którego już nie ma, i założyło go na nowo.
 * Zwraca tę samą nazwę, gdy zbiór jest na miejscu, nową po zmianie nazwy i `null`, gdy zbioru nie ma.
 */
export function shelfMovedTo(before: Library, after: Library, name: string): string | null {
  const has = (lib: Library, shelf: string) => entryOf(lib.shelves, shelf) !== undefined || Object.values(lib.works).some((work) => work.shelf === shelf);
  if (has(after, name)) return name;
  // Zmiana nazwy przenosi wszystkie teksty zbioru naraz, razem z tymi w koszu, pod nazwę, której przedtem nie było.
  const targets = new Set<string>();
  for (const work of Object.values(before.works)) {
    if (work.shelf !== name) continue;
    const now = entryOf(after.works, work.id);
    if (now) targets.add(now.shelf);
  }
  if (targets.size > 0) {
    const [target] = targets;
    return targets.size === 1 && target !== undefined && !has(before, target) ? target : null;
  }
  // Zbiór bez tekstów: nowa nazwa niesie tę samą chwilę założenia.
  const meta = entryOf(before.shelves, name);
  if (!meta) return null;
  const fresh = Object.values(after.shelves).filter((shelf) => entryOf(before.shelves, shelf.name) === undefined && shelf.createdAt === meta.createdAt);
  return fresh.length === 1 && fresh[0] ? fresh[0].name : null;
}

/** Treść z list dziennika oddawana autorowi: jak ją nazwać, ona sama i ile pozycji listy niesie. */
export interface JournalWriting {
  kind: "template" | "questions";
  title: string;
  text: string;
  count: number;
}

/**
 * Szablony wpisu i pytania na dziś, których `other` nie ma w tej postaci: tytuł dla autora i sama treść.
 * Tak wraca do autora lista, której serwer nie przyjął, i taka, której nie zna serwer odtworzony ze starszej
 * kopii. Odrzucona lista mogła zostać odrzucona właśnie za kształt, więc pola są sprawdzane, zanim cokolwiek
 * z nich powstanie. Każdy szablon jest osobnym tekstem; pytania wracają razem, bo każde to jedno zdanie.
 */
export function journalWritings(name: string, mine: { templates?: unknown; questions?: unknown }, other: { templates?: EntryTemplate[]; questions?: JournalQuestion[] } | undefined): JournalWriting[] {
  const found: JournalWriting[] = [];
  for (const item of Array.isArray(mine.templates) ? mine.templates : []) {
    if (typeof item !== "object" || item === null) continue;
    const { id, name: label, text } = item as { id?: unknown; name?: unknown; text?: unknown };
    if (typeof text !== "string" || !text.trim()) continue;
    if (other?.templates?.some((kept) => kept.id === id && kept.text === text)) continue;
    found.push({ kind: "template", title: `Szablon wpisu „${typeof label === "string" ? label.trim() : ""}” (dziennik „${name}”)`, text: text.trim(), count: 1 });
  }
  const questions: string[] = [];
  for (const item of Array.isArray(mine.questions) ? mine.questions : []) {
    if (typeof item !== "object" || item === null) continue;
    const { id, text: raw } = item as { id?: unknown; text?: unknown };
    if (typeof raw !== "string") continue;
    const text = questionLine(raw);
    if (!text || other?.questions?.some((kept) => kept.id === id && kept.text === text)) continue;
    questions.push(`- ${text}`);
  }
  if (questions.length > 0) found.push({ kind: "questions", title: `Pytania dziennika „${name}”`, text: questions.join("\n"), count: questions.length });
  return found;
}

// --- Pytanie na dziś -------------------------------------------------------------------------------------------

/**
 * Pytania na początek: wymyślone, zwyczajne, w formie, która nie zakłada, kim jest autor. Dziennik dostaje je
 * tylko wtedy, gdy autor sam je doda — potem są zwykłymi pytaniami, które może poprawić albo usunąć.
 */
export const STARTER_QUESTIONS: readonly string[] = [
  "Co mnie dziś zaskoczyło?",
  "Za co mogę dziś podziękować?",
  "Czego nauczył mnie ten dzień?",
  "Co chcę zapamiętać z dzisiejszego dnia?",
  "Co odkładam na później i dlaczego?",
  "Jaki obraz, dźwięk albo zapach zostanie ze mną po dzisiejszym dniu?",
  "Co jutro chcę zrobić inaczej?",
];

/** Numer dnia w samym kalendarzu, bez stref czasowych: ta sama data daje ten sam numer na każdym urządzeniu. */
export function dayNumber(date: string): number {
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(time) ? 0 : Math.floor(time / 86_400_000);
}

/**
 * Pytanie na dany dzień. Lista idzie po kolei, dzień po dniu, i za ostatnim pytaniem zaczyna się od nowa, więc
 * żadne nie wraca, dopóki nie padną wszystkie. Wybór zależy tylko od daty i od listy: każde urządzenie z tą
 * samą biblioteką pokazuje to samo pytanie, bez niczego zapisanego na boku.
 */
export function questionOfDay<T extends { id: string }>(questions: readonly T[], date: string): T | null {
  if (questions.length === 0) return null;
  const day = dayNumber(date) % questions.length;
  return questions[day < 0 ? day + questions.length : day] ?? null;
}

/** Pytanie stojące na liście za wskazanym; za ostatnim stoi pierwsze. Pytanie spoza listy daje pierwsze. */
export function nextQuestion<T extends { id: string }>(questions: readonly T[], id: string): T | null {
  if (questions.length === 0) return null;
  return questions[(questions.findIndex((item) => item.id === id) + 1) % questions.length] ?? null;
}

/**
 * Początek wpisu, który odpowiada na pytanie: pytanie jako cytat, pusty wiersz i miejsce na odpowiedź. Cytat,
 * bo składanie do pliku zna go w każdej postaci (Markdown, strona, EPUB, Word) i odróżnia od słów autora,
 * a w bibliotece to zwykły Markdown, który autor może poprawić albo skreślić. Odpowiedź zaczyna się po pustym
 * wierszu: wiersz tuż pod cytatem należałby jeszcze do niego.
 */
export function questionEntry(question: string): string {
  return `> ${questionLine(question)}\n\n`;
}

const QUOTED = /^\s*>\s?(.*)$/;

/**
 * Cytat, od którego zaczyna się tekst (puste wiersze przed nim nie liczą się), złożony w jeden wiersz, i treść
 * pod nim. `null`, gdy tekst nie zaczyna się cytatem. Czyta tylko początek, wiersz po wierszu: wpis bywa długi,
 * a kartę z pytaniem rysuje się przy każdej zmianie biblioteki.
 */
export function leadingQuote(text: string): { quote: string; rest: string } | null {
  const quoted: string[] = [];
  let at = 0;
  while (at < text.length) {
    const end = text.indexOf("\n", at);
    const line = end === -1 ? text.slice(at) : text.slice(at, end);
    const match = QUOTED.exec(line);
    if (match) quoted.push(match[1] ?? "");
    // Pusty wiersz przed cytatem jest tylko odstępem; po cytacie kończy go każdy wiersz, który cytatem nie jest.
    else if (quoted.length > 0 || line.trim() !== "") break;
    at = end === -1 ? text.length : end + 1;
  }
  return quoted.length === 0 ? null : { quote: questionLine(quoted.join(" ")), rest: text.slice(at) };
}

/**
 * Wpis z danego dnia, który odpowiada na pytanie, czyli zaczyna się od niego jako cytatu. Liczy się brzmienie
 * pytania, bo wpis nie niesie niczego poza własną treścią. Gdy takich wpisów jest kilka (dwa urządzenia bez
 * sieci), wskazany jest założony najwcześniej, żeby każde urządzenie pokazało ten sam.
 */
export function answerTo<T extends Pick<Work, "id" | "text" | "date" | "trashed" | "createdAt">>(works: Iterable<T>, date: string, question: string): T | null {
  const asked = questionLine(question);
  let found: T | null = null;
  for (const work of works) {
    if (work.trashed || work.date !== date || leadingQuote(work.text)?.quote !== asked) continue;
    if (!found || work.createdAt < found.createdAt || (work.createdAt === found.createdAt && work.id < found.id)) found = work;
  }
  return found;
}

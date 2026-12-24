/**
 * Przypomnienie o pisaniu jako plik kalendarza (iCalendar, RFC 5545): jedno powtarzające się zdarzenie
 * z alarmem, w każdy dzień tygodnia poza dniami wolnymi. Skryba sama nie wysyła powiadomień; plik otwiera
 * kalendarz telefonu albo komputera i to on przypomina. Bez zależności, więc działa w przeglądarce
 * i w wersji pokazowej.
 */

export interface WritingReminder {
  /** Godzina przypomnienia, „GG:MM”. Bez strefy: kalendarz przypomina o tej godzinie tam, gdzie autor akurat jest. */
  time: string;
  /** Dni wolne od pisania: 0 = poniedziałek … 6 = niedziela. */
  freeDays?: Iterable<number>;
  /** Chwila wystawienia pliku. Od niej liczy się pierwszy dzień przypomnienia, w czasie urządzenia. */
  now: Date;
}

/** Ten sam identyfikator w każdym pliku: kalendarz, który go już ma, podmienia przypomnienie zamiast dodawać drugie. */
export const REMINDER_UID = "przypomnienie-o-pisaniu@skryba";
export const REMINDER_FILE = "skryba-przypomnienie.ics";
const SUMMARY = "Pora pisania";
/** Dni tygodnia w zapisie iCalendar, od poniedziałku. */
const BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
/** Dni tygodnia w narzędniku: „poza sobotą i niedzielą”. */
const WITHOUT = ["poniedziałkiem", "wtorkiem", "środą", "czwartkiem", "piątkiem", "sobotą", "niedzielą"] as const;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?$/;

/** Czy tekst jest godziną z pola wyboru godziny („07:30”, także z sekundami). */
export function isReminderTime(value: unknown): value is string {
  return typeof value === "string" && TIME.test(value);
}

/**
 * Dni wolne, które przypomnienie omija, od poniedziałku. Wartość spoza tygodnia nie jest dniem, a tydzień
 * z samych dni wolnych nie ma kiedy przypominać, więc znaczy to samo co brak dni wolnych (tak samo liczy
 * go seria w statystykach).
 */
function skippedDays(freeDays: Iterable<number> | undefined): number[] {
  const days = [...new Set(freeDays ?? [])].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort((a, b) => a - b);
  return days.length >= 7 ? [] : days;
}

/** „codziennie” albo „w każdy dzień poza sobotą i niedzielą”: kiedy plik przypomina, słowami dla autora. */
export function reminderDays(freeDays?: Iterable<number>): string {
  const names = skippedDays(freeDays).map((day) => WITHOUT[day] ?? "");
  if (names.length === 0) return "codziennie";
  const last = names.pop();
  return `w każdy dzień poza ${names.length > 0 ? `${names.join(", ")} i ${last}` : last}`;
}

/** Tekst w polu iCalendar: ukośnik, średnik, przecinek i koniec wiersza mają tam własne znaczenie. */
function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Ile bajtów zajmie znak w UTF-8: wiersz pliku liczy się w bajtach, nie w znakach. */
function octets(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/**
 * Wiersz dłuższy niż 75 bajtów łamie się na kilka: każdy następny zaczyna się od spacji, którą czytający
 * usuwa. Łamanie idzie między znakami, nigdy przez środek znaku zapisanego kilkoma bajtami.
 */
function foldLine(line: string): string[] {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const char of line) {
    const width = octets(char);
    // Następne wiersze mają o bajt mniej miejsca: zabiera go spacja na początku.
    const room = parts.length === 0 ? 75 : 74;
    if (size + width > room) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += char;
    size += width;
  }
  parts.push(part);
  return parts.map((text, index) => (index === 0 ? text : ` ${text}`));
}

const two = (value: number) => String(value).padStart(2, "0");
/** Chwila w czasie uniwersalnym: „20261224T021500Z”. */
const utcStamp = (date: Date) => `${date.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

/**
 * Plik kalendarza z przypomnieniem albo `null`, gdy godzina nie jest godziną. Zdarzenie zaczyna się
 * w pierwszym dniu pisania, w którym ta godzina jeszcze nie minęła, i powtarza się co tydzień w dni
 * inne niż wolne. Godzina jest „pływająca” (bez strefy), a alarm staje równo o niej.
 */
export function reminderCalendar(reminder: WritingReminder): string | null {
  const match = isReminderTime(reminder.time) ? TIME.exec(reminder.time) : null;
  if (!match || Number.isNaN(reminder.now.getTime())) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const free = new Set(skippedDays(reminder.freeDays));
  const now = reminder.now;

  // Początek musi sam być jednym z powtórzeń: inaczej kalendarze pokazują dodatkowe zdarzenie w dniu wolnym.
  const passed = now.getHours() * 60 + now.getMinutes() > hour * 60 + minute;
  let start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (passed ? 1 : 0));
  for (let step = 0; step < 7 && free.has((start.getDay() + 6) % 7); step++) start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);

  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Skryba//Przypomnienie o pisaniu//PL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${REMINDER_UID}`,
    `DTSTAMP:${stamp}`,
    `LAST-MODIFIED:${stamp}`,
    // Numer wydania rośnie z czasem (minuty od 1970 roku): nowszy plik zastępuje w kalendarzu starszy.
    `SEQUENCE:${Math.max(0, Math.floor(now.getTime() / 60_000))}`,
    `DTSTART:${start.getFullYear()}${two(start.getMonth() + 1)}${two(start.getDate())}T${two(hour)}${two(minute)}00`,
    "DURATION:PT15M",
    `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY.filter((_, day) => !free.has(day)).join(",")}`,
    `SUMMARY:${escapeText(SUMMARY)}`,
    `DESCRIPTION:${escapeText(`Przypomnienie ze Skryby: ${reminderDays(free)}.`)}`,
    // Przypomnienie nie zajmuje czasu w kalendarzu: autor nie jest wtedy „zajęty” dla innych.
    "TRANSP:TRANSPARENT",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(SUMMARY)}`,
    "TRIGGER:PT0S",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.flatMap(foldLine).join("\r\n")}\r\n`;
}

// Pierwszy dzień przypomnienia liczy się w czasie urządzenia; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { REMINDER_FILE, REMINDER_UID, isReminderTime, reminderCalendar, reminderDays } from "../src/index.ts";

/** Środa 4 marca 2026, 6:15 w Warszawie (5:15 czasu uniwersalnego). */
const WEDNESDAY = new Date(2026, 2, 4, 6, 15);

function calendar(time: string, freeDays: Iterable<number> | undefined, now = WEDNESDAY): string {
  const file = reminderCalendar({ time, freeDays, now });
  assert.ok(file, `plik dla godziny ${time}`);
  return file;
}

/** Wiersze tak, jak leżą w pliku. */
const physical = (file: string) => file.split("\r\n").slice(0, -1);
/** Wiersze po złożeniu z powrotem tego, co plik połamał: tak czyta je kalendarz. */
const logical = (file: string) => file.replace(/\r\n /g, "").split("\r\n").slice(0, -1);
const value = (file: string, name: string) =>
  logical(file)
    .filter((line) => line.startsWith(`${name}:`))
    .map((line) => line.slice(name.length + 1));
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

test("przypomnienie: cały plik, wiersz po wierszu", () => {
  const file = calendar("07:30", [5, 6]);
  assert.equal(
    file,
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Skryba//Przypomnienie o pisaniu//PL",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      "UID:przypomnienie-o-pisaniu@skryba",
      "DTSTAMP:20260304T051500Z",
      "LAST-MODIFIED:20260304T051500Z",
      `SEQUENCE:${Math.floor(WEDNESDAY.getTime() / 60_000)}`,
      // Godzina bez „Z” i bez strefy: 7:30 tam, gdzie autor akurat jest.
      "DTSTART:20260304T073000",
      "DURATION:PT15M",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
      "SUMMARY:Pora pisania",
      // Wiersz ma 79 bajtów (polskie litery liczą się podwójnie), więc łamie się po siedemdziesiątym piątym.
      "DESCRIPTION:Przypomnienie ze Skryby: w każdy dzień poza sobotą i niedzie",
      " lą.",
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Pora pisania",
      "TRIGGER:PT0S",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n"),
  );
  assert.equal(bytes("DESCRIPTION:Przypomnienie ze Skryby: w każdy dzień poza sobotą i niedzie"), 75);
  assert.equal(REMINDER_UID, "przypomnienie-o-pisaniu@skryba");
  assert.equal(REMINDER_FILE, "skryba-przypomnienie.ics");
});

test("przypomnienie: końce wierszy CRLF, żadnego wiersza ponad 75 bajtów i żadnego znaku przeciętego w pół", () => {
  // Sześć dni wolnych: najdłuższy opis, z przecinkami i polskimi literami.
  const file = calendar("21:05", [0, 1, 2, 3, 4, 5]);
  assert.ok(file.endsWith("END:VCALENDAR\r\n"));
  assert.equal(file.replaceAll("\r\n", "").includes("\n"), false, "samotny znak nowej linii");
  assert.equal(file.replaceAll("\r\n", "").includes("\r"), false, "samotny znak powrotu");
  assert.equal(file.includes("\r\n\r\n"), false, "pusty wiersz");

  // Plik pocięty tak, jak leży na dysku: po bajtach, nie po znakach.
  const raw = Buffer.from(file, "utf8");
  const strict = new TextDecoder("utf-8", { fatal: true });
  let from = 0;
  let count = 0;
  let folded = 0;
  for (let at = raw.indexOf("\r\n"); at !== -1; at = raw.indexOf("\r\n", from)) {
    const line = raw.subarray(from, at);
    assert.ok(line.length <= 75, `wiersz ${count + 1} ma ${line.length} bajtów`);
    assert.ok(line.length > 0, `wiersz ${count + 1} jest pusty`);
    // Wiersz przecięty w środku znaku nie dałby się odczytać jako UTF-8.
    assert.doesNotThrow(() => strict.decode(line), `wiersz ${count + 1} kończy się w pół znaku`);
    if (line[0] === 0x20) folded += 1;
    from = at + 2;
    count += 1;
  }
  assert.equal(from, raw.length, "plik kończy się końcem wiersza");
  assert.ok(folded >= 1, "długi opis jest połamany");
  // Wiersz zaczęty spacją jest dalszym ciągiem poprzedniego; żaden inny wiersz nie zaczyna się odstępem.
  assert.equal(physical(file).filter((line) => /^\s/.test(line)).length, folded);

  // Po złożeniu wraca cały opis; przecinki mają ukośnik, bo sam przecinek rozdziela w iCalendar wartości.
  assert.deepEqual(value(file, "DESCRIPTION"), ["Przypomnienie ze Skryby: w każdy dzień poza poniedziałkiem\\, wtorkiem\\, środą\\, czwartkiem\\, piątkiem i sobotą.", "Pora pisania"]);
  assert.deepEqual(value(file, "RRULE"), ["FREQ=WEEKLY;BYDAY=SU"]);
  assert.deepEqual(value(file, "DTSTART"), ["20260308T210500"]);
});

test("przypomnienie: budowa pliku, którą kalendarz sprawdza przy wczytaniu", () => {
  const file = calendar("07:30", [6]);
  const stack: string[] = [];
  const seen = new Map<string, string[]>();
  for (const line of logical(file)) {
    const colon = line.indexOf(":");
    assert.ok(colon > 0, `wiersz bez nazwy: ${line}`);
    const name = line.slice(0, colon);
    const rest = line.slice(colon + 1);
    assert.match(name, /^[A-Z][A-Z-]*$/, `nazwa pola: ${name}`);
    if (name === "BEGIN") stack.push(rest);
    else if (name === "END") assert.equal(stack.pop(), rest, `zamknięcie ${rest}`);
    else {
      const where = stack.join(">");
      seen.set(where, [...(seen.get(where) ?? []), name]);
    }
  }
  assert.deepEqual(stack, [], "wszystko zamknięte");
  assert.deepEqual(seen.get("VCALENDAR"), ["VERSION", "PRODID", "CALSCALE", "METHOD"]);
  assert.deepEqual(seen.get("VCALENDAR>VEVENT"), ["UID", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE", "DTSTART", "DURATION", "RRULE", "SUMMARY", "DESCRIPTION", "TRANSP"]);
  // Alarm, który ma coś pokazać, musi mieć treść i chwilę; tu staje równo z początkiem zdarzenia.
  assert.deepEqual(seen.get("VCALENDAR>VEVENT>VALARM"), ["ACTION", "DESCRIPTION", "TRIGGER"]);
  assert.deepEqual(value(file, "ACTION"), ["DISPLAY"]);
  assert.deepEqual(value(file, "TRIGGER"), ["PT0S"]);
  assert.deepEqual(value(file, "VERSION"), ["2.0"]);
  // Godzina „pływająca”: sama data i czas, bez „Z”, bez strefy i bez jej opisu w pliku.
  assert.match(value(file, "DTSTART")[0] ?? "", /^\d{8}T\d{6}$/);
  assert.equal(file.includes("TZID"), false);
  assert.equal(file.includes("VTIMEZONE"), false);
  // Chwila wystawienia pliku jest za to w czasie uniwersalnym.
  assert.match(value(file, "DTSTAMP")[0] ?? "", /^\d{8}T\d{6}Z$/);
});

test("przypomnienie: dni tygodnia z dni wolnych, także gdy lista jest dziwna", () => {
  const days = (freeDays: Iterable<number> | undefined) => value(calendar("07:30", freeDays), "RRULE")[0];
  assert.equal(days(undefined), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU");
  assert.equal(days([]), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU");
  assert.equal(days([0]), "FREQ=WEEKLY;BYDAY=TU,WE,TH,FR,SA,SU");
  assert.equal(days([5, 6]), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  assert.equal(days(new Set([6, 2])), "FREQ=WEEKLY;BYDAY=MO,TU,TH,FR,SA");
  assert.equal(days([1, 2, 3, 4, 5, 6]), "FREQ=WEEKLY;BYDAY=MO");
  // Tydzień z samych dni wolnych nie ma kiedy przypominać: znaczy tyle, co brak dni wolnych, jak w serii.
  assert.equal(days([0, 1, 2, 3, 4, 5, 6]), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU");
  // Powtórzenia i wartości spoza tygodnia nie są dniami.
  assert.equal(days([6, 6, 7, -1, 2.5, Number.NaN]), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA");

  assert.equal(reminderDays(), "codziennie");
  assert.equal(reminderDays([]), "codziennie");
  assert.equal(reminderDays([0, 1, 2, 3, 4, 5, 6]), "codziennie");
  assert.equal(reminderDays([6]), "w każdy dzień poza niedzielą");
  assert.equal(reminderDays([6, 5]), "w każdy dzień poza sobotą i niedzielą");
  assert.equal(reminderDays([0, 2, 4]), "w każdy dzień poza poniedziałkiem, środą i piątkiem");
  assert.equal(reminderDays([1, 3]), "w każdy dzień poza wtorkiem i czwartkiem");
  assert.deepEqual(value(calendar("07:30", []), "DESCRIPTION"), ["Przypomnienie ze Skryby: codziennie.", "Pora pisania"]);
});

test("przypomnienie: zaczyna się w pierwszym dniu pisania, w którym godzina jeszcze nie minęła", () => {
  const start = (time: string, now: Date, freeDays: number[] = []) => value(calendar(time, freeDays, now), "DTSTART")[0];
  // Środa rano: 7:30 jeszcze przed autorem, więc dziś. Równo o 7:30 też dziś, minutę później już jutro.
  assert.equal(start("07:30", new Date(2026, 2, 4, 6, 15)), "20260304T073000");
  assert.equal(start("07:30", new Date(2026, 2, 4, 7, 30, 59)), "20260304T073000");
  assert.equal(start("07:30", new Date(2026, 2, 4, 7, 31)), "20260305T073000");
  // Piątek wieczorem przy wolnym weekendzie: dopiero w poniedziałek.
  assert.equal(start("07:30", new Date(2026, 2, 6, 20, 0), [5, 6]), "20260309T073000");
  // Sobota rano, dzień wolny: godzina jeszcze nie minęła, ale dziś przypomnienia nie ma.
  assert.equal(start("07:30", new Date(2026, 2, 7, 6, 0), [5, 6]), "20260309T073000");
  // Pisze się tylko w niedziele: ze środy do najbliższej niedzieli.
  assert.equal(start("18:00", new Date(2026, 2, 4, 6, 15), [0, 1, 2, 3, 4, 5]), "20260308T180000");
  // Przełom roku i północ.
  assert.equal(start("07:00", new Date(2026, 11, 31, 23, 0)), "20270101T070000");
  assert.equal(start("00:00", new Date(2026, 11, 31, 23, 59)), "20270101T000000");
  assert.equal(start("23:59", new Date(2026, 1, 28, 23, 58)), "20260228T235900");
  // Pierwszy dzień sam jest jednym z powtórzeń: nigdy nie wypada w dzień wolny.
  for (let day = 1; day <= 14; day++) {
    for (const free of [[0], [5, 6], [1, 2, 3], [0, 1, 2, 3, 4, 5]]) {
      const first = start("12:00", new Date(2026, 2, day, 13, 0), free) ?? "";
      const date = new Date(Number(first.slice(0, 4)), Number(first.slice(4, 6)) - 1, Number(first.slice(6, 8)));
      assert.equal(free.includes((date.getDay() + 6) % 7), false, `początek ${first} przy dniach wolnych ${free}`);
      // I nie dalej niż tydzień od chwili pobrania.
      assert.ok(date.getTime() - new Date(2026, 2, day).getTime() <= 7 * 86_400_000, `początek ${first} za daleko`);
    }
  }
});

test("przypomnienie: godzina to godzina, a nie cokolwiek", () => {
  for (const good of ["00:00", "07:30", "19:05", "23:59", "07:30:15", "07:30:15.250"]) assert.equal(isReminderTime(good), true, good);
  for (const bad of ["", "7:30", "24:00", "12:60", "ab:cd", "07:30 ", " 07:30", "0730", "07:30:61", "07-30", null, undefined, 730, ["07:30"]]) {
    assert.equal(isReminderTime(bad), false, String(bad));
    assert.equal(reminderCalendar({ time: bad as string, now: WEDNESDAY }), null, String(bad));
  }
  // Sekundy z pola nie trafiają do pliku: przypomnienie staje na pełnej minucie.
  assert.deepEqual(value(calendar("07:30:45", []), "DTSTART"), ["20260304T073000"]);
  // Zegar, który nie podaje chwili, nie daje pliku z „NaN” w środku.
  assert.equal(reminderCalendar({ time: "07:30", now: new Date(Number.NaN) }), null);
});

test("przypomnienie: ten sam identyfikator w każdym pliku, a nowszy plik ma wyższy numer", () => {
  const first = calendar("07:30", [5, 6], new Date(2026, 2, 4, 6, 15));
  const second = calendar("19:00", [], new Date(2026, 2, 4, 6, 16));
  const later = calendar("19:00", [], new Date(2027, 0, 1, 12, 0));
  assert.deepEqual(value(first, "UID"), [REMINDER_UID]);
  assert.deepEqual(value(second, "UID"), [REMINDER_UID]);
  assert.deepEqual(value(later, "UID"), [REMINDER_UID]);
  const sequence = (file: string) => Number(value(file, "SEQUENCE")[0]);
  assert.ok(Number.isInteger(sequence(first)) && sequence(first) > 0);
  assert.ok(sequence(second) > sequence(first));
  assert.ok(sequence(later) > sequence(second));
  // Numer mieści się w liczbie 32-bitowej, bo tak czytają go starsze kalendarze.
  assert.ok(sequence(calendar("19:00", [], new Date(2099, 11, 31, 12, 0))) < 2 ** 31);
  // Ten sam moment i te same ustawienia dają ten sam plik co do znaku.
  assert.equal(calendar("07:30", [5, 6], new Date(2026, 2, 4, 6, 15)), first);
});

test("przypomnienie: ta sama godzina na zegarze w innej strefie daje tę samą godzinę w pliku", () => {
  const warsaw = calendar("07:30", [5, 6], new Date(2026, 2, 4, 6, 15));
  const before = process.env.TZ;
  try {
    process.env.TZ = "Asia/Tokyo";
    // Ta sama środa i ta sama 6:15 na zegarze autora, tyle że w Tokio.
    const tokyo = calendar("07:30", [5, 6], new Date(2026, 2, 4, 6, 15));
    assert.deepEqual(value(tokyo, "DTSTART"), value(warsaw, "DTSTART"));
    assert.deepEqual(value(tokyo, "RRULE"), value(warsaw, "RRULE"));
    // Chwila wystawienia jest inna, bo 6:15 w Tokio to wcześniejsza chwila niż 6:15 w Warszawie.
    assert.deepEqual(value(tokyo, "DTSTAMP"), ["20260303T211500Z"]);
    assert.deepEqual(value(warsaw, "DTSTAMP"), ["20260304T051500Z"]);
  } finally {
    process.env.TZ = before;
  }
});

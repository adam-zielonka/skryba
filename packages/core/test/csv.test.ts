// Dni w plikach CSV liczą się w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, type Origin, aiUsageCsv, aiUsageRows, apply, csv, emptyLibrary, validate, writingCsv, writingStats } from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `cs${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const created = (workId: string, at: string, text = "", extra: { shelf?: string; origin?: Origin; device?: string; date?: string | null } = {}) =>
  ev("work.created", { workId, revisionId: `${workId}-r0`, title: workId, shelf: extra.shelf ?? "Szkice", date: extra.date ?? null, text, origin: extra.origin ?? "editor" }, at, extra.device);
let revision = 0;
const revised = (workId: string, text: string, at: string, extra: { seconds?: number; origin?: Origin; device?: string } = {}) =>
  ev("work.revised", { workId, revisionId: `${workId}-r${++revision}`, baseRevisionId: null, text, origin: extra.origin ?? "editor", ...(extra.seconds ? { seconds: extra.seconds } : {}) }, at, extra.device);
const used = (at: string, kind: string, model: string, costUsd: number, input = 1000, output = 200, cache = 0) =>
  ev("ai.used", { kind, model, inputTokens: input, outputTokens: output, cacheReadTokens: cache, cacheWriteTokens: 0, costUsd }, at, "serwer");

/** Plik rozłożony z powrotem na wiersze i komórki, tak jak przeczyta go arkusz (bez cudzysłowów w tych testach). */
const lines = (file: string) => file.slice(1, -2).split("\r\n");
const table = (file: string) => lines(file).map((line) => line.split(";"));

test("csv: znacznik BOM, średniki, końce wierszy CRLF i przecinek dziesiętny", () => {
  const file = csv([
    ["Data", "Słowa", "Czas (min)"],
    ["2026-03-10", 1250, 12.5],
    ["2026-03-11", 0, null],
    ["2026-03-12", -3, undefined],
  ]);
  assert.equal(file, "\uFEFFData;Słowa;Czas (min)\r\n2026-03-10;1250;12,5\r\n2026-03-11;0;\r\n2026-03-12;-3;\r\n");
  // Znacznik stoi raz, na samym początku: bez niego Excel czyta polskie litery jak krzaki.
  assert.equal(file.charCodeAt(0), 0xfeff);
  assert.equal(file.indexOf("\uFEFF", 1), -1);
  // Żaden wiersz nie kończy się samym znakiem nowej linii.
  assert.equal(file.replaceAll("\r\n", "").includes("\n"), false);
  // Sam nagłówek to też poprawny plik.
  assert.equal(csv([["Data"]]), "\uFEFFData\r\n");
});

test("csv: liczby bez zapisu wykładniczego i bez ogona po przecinku", () => {
  const cells = (values: number[]) => lines(csv([values]))[0];
  assert.equal(cells([0.1 + 0.2, 1 / 3, 2.5, 100, 1e-7, 1234567.891]), "0,3;0,333333;2,5;100;0;1234567,891");
  // Liczba ujemna zostaje liczbą: arkusz ma ją sumować, a nie dostać tekst z apostrofem.
  assert.equal(cells([-12, -0.5]), "-12;-0,5");
  // Wartość, która nie jest liczbą, to pusta komórka, a nie napis „NaN”.
  assert.equal(cells([Number.NaN, Number.POSITIVE_INFINITY, 7]), ";;7");
});

test("csv: cudzysłów tam, gdzie komórka inaczej rozsypałaby wiersz", () => {
  const cell = (text: string) => lines(csv([[text]]))[0];
  assert.equal(cell("zwykły tekst"), "zwykły tekst");
  assert.equal(cell("jedno; drugie"), '"jedno; drugie"');
  assert.equal(cell('powiedział "nie"'), '"powiedział ""nie"""');
  assert.equal(cell(" odstęp z przodu"), '" odstęp z przodu"');
  assert.equal(cell("odstęp z tyłu "), '"odstęp z tyłu "');
  assert.equal(cell("przecinek, bez zmian"), "przecinek, bez zmian");
  assert.equal(cell(""), "");
  // Koniec wiersza w środku komórki zostaje w niej, w cudzysłowie.
  assert.equal(csv([["dwa\nwiersze", "obok"]]), '\uFEFF"dwa\nwiersze";obok\r\n');
  assert.equal(csv([["dwa\r\nwiersze"]]), '\uFEFF"dwa\r\nwiersze"\r\n');
});

test("csv: tekst zaczynający się jak formuła zostaje tekstem", () => {
  const cell = (text: string) => lines(csv([[text]]))[0];
  assert.equal(cell("=1+1"), "'=1+1");
  assert.equal(cell("+48 600 100 200"), "'+48 600 100 200");
  assert.equal(cell("-5"), "'-5");
  assert.equal(cell("@SUM(A1:A9)"), "'@SUM(A1:A9)");
  // Arkusze gubią odstęp, tabulator i znak powrotu z początku komórki, więc formuła za nimi też dostaje apostrof.
  assert.equal(cell("\t=1+1"), "\"'\t=1+1\"");
  assert.equal(cell("\r=1+1"), "\"'\r=1+1\"");
  assert.equal(cell("  =1+1"), "'  =1+1");
  assert.equal(cell("\tzwykły"), "\"'\tzwykły\"");
  // Formuła z cudzysłowem i średnikiem: apostrof, a potem zwykłe cytowanie.
  assert.equal(cell('=HYPERLINK("http://example.invalid";"kliknij")'), '"\'=HYPERLINK(""http://example.invalid"";""kliknij"")"');
  // Znak w środku tekstu niczego nie zmienia.
  assert.equal(cell("claude-opus-5-6"), "claude-opus-5-6");
  assert.equal(cell("a=b"), "a=b");
  assert.equal(cell("e-mail @ dom"), "e-mail @ dom");
});

test("pisanie dzień po dniu: każdy dzień zakresu ma wiersz, a źródła dają razem słowa dnia", () => {
  const lib = fold([
    // 9 marca: tekst z edytora, 120 słów w dwóch zapisach.
    created("a", "2026-03-09T08:00:00.000Z"),
    revised("a", words(120), "2026-03-09T08:10:00.000Z"),
    // 10 marca: w edytorze przybyło 100 słów i 30 ubyło, a poprawka Claude dołożyła 3. Netto 73.
    created("b", "2026-03-10T09:00:00.000Z"),
    revised("b", words(100), "2026-03-10T09:10:00.000Z"),
    revised("b", words(70), "2026-03-10T09:20:00.000Z"),
    revised("b", words(73), "2026-03-10T09:30:00.000Z", { origin: "ai" }),
    // Tego samego dnia zapisek z telefonu stał się tekstem: 40 słów.
    created("c", "2026-03-10T10:00:00.000Z", words(40), { origin: "capture", device: "Telefon" }),
    // 12 marca: plik wgrany z dysku, 500 słów, bez własnej daty.
    created("d", "2026-03-12T11:00:00.000Z", words(500), { origin: "import", device: "import" }),
  ]);
  const file = writingCsv(lib, { from: "2026-03-08", to: "2026-03-13" });
  assert.deepEqual(table(file), [
    ["Data", "Słowa", "Pisane w edytorze", "Z zapisków i dyktowania", "Z importu", "Poprawki AI", "Zapisy", "Czas pisania (min)"],
    ["2026-03-08", "0", "0", "0", "0", "0", "0", ""],
    ["2026-03-09", "120", "120", "0", "0", "0", "2", ""],
    // 100 i 3 słowa przeskalowane do 73 dają 70,87 i 2,13: po zaokrągleniu 71 i 2, razem dalej 73.
    ["2026-03-10", "113", "71", "40", "0", "2", "5", ""],
    ["2026-03-11", "0", "0", "0", "0", "0", "0", ""],
    ["2026-03-12", "500", "0", "0", "500", "0", "1", ""],
    ["2026-03-13", "0", "0", "0", "0", "0", "0", ""],
  ]);
  // W każdym wierszu cztery źródła sumują się do słów dnia, także po zaokrągleniach.
  for (const row of table(file).slice(1)) {
    assert.equal(Number(row[2]) + Number(row[3]) + Number(row[4]) + Number(row[5]), Number(row[1]), `dzień ${row[0]}`);
  }
  // Te same liczby co w statystykach na ekranie.
  const stats = writingStats(lib, { from: "2026-03-08", to: "2026-03-13" });
  assert.equal(stats.total, 733);
  assert.deepEqual(stats.days.find((day) => day.day === "2026-03-10")?.bySource, { editor: 71, capture: 40, import: 0, ai: 2 });
});

test("pisanie dzień po dniu: filtr zbioru i urządzenia zawęża plik tak samo jak widok", () => {
  const lib = fold([
    created("a", "2026-03-09T08:00:00.000Z", words(100), { shelf: "Powieść" }),
    created("b", "2026-03-09T09:00:00.000Z", words(40), { shelf: "Dziennik", device: "Telefon" }),
    created("c", "2026-03-10T09:00:00.000Z", words(25), { shelf: "Powieść", device: "Telefon" }),
  ]);
  const range = { from: "2026-03-09", to: "2026-03-10" };
  const rows = (file: string) =>
    table(file)
      .slice(1)
      .map((row) => `${row[0]} ${row[1]} ${row[6]}`);
  assert.deepEqual(rows(writingCsv(lib, range)), ["2026-03-09 140 2", "2026-03-10 25 1"]);
  assert.deepEqual(rows(writingCsv(lib, { ...range, shelf: "Powieść" })), ["2026-03-09 100 1", "2026-03-10 25 1"]);
  assert.deepEqual(rows(writingCsv(lib, { ...range, device: "Telefon" })), ["2026-03-09 40 1", "2026-03-10 25 1"]);
  assert.deepEqual(rows(writingCsv(lib, { ...range, shelf: "Powieść", device: "Telefon" })), ["2026-03-09 0 0", "2026-03-10 25 1"]);
  // Zakres bez pisania to sam nagłówek i puste dni, nie pusty plik.
  assert.deepEqual(rows(writingCsv(lib, { from: "2026-04-01", to: "2026-04-02" })), ["2026-04-01 0 0", "2026-04-02 0 0"]);
});

test("pisanie dzień po dniu: czas stoi od dnia pierwszego pomiaru, wcześniej komórka jest pusta", () => {
  const lib = fold([
    created("a", "2026-03-09T08:00:00.000Z"),
    // Dzień sprzed pomiaru: słowa są, czasu nikt nie mierzył.
    revised("a", words(50), "2026-03-09T08:10:00.000Z"),
    revised("a", words(150), "2026-03-10T08:20:00.000Z", { seconds: 540 }),
    revised("a", words(200), "2026-03-10T08:40:00.000Z", { seconds: 215 }),
    // Dzień po pierwszym pomiarze bez pisania i dzień z samym przepisywaniem (tekst nie urósł).
    revised("a", words(200).replace("słowo0", "inne"), "2026-03-12T08:40:00.000Z", { seconds: 90 }),
  ]);
  const file = writingCsv(lib, { from: "2026-03-08", to: "2026-03-12" });
  assert.deepEqual(
    table(file)
      .slice(1)
      .map((row) => [row[0], row[1], row[7]]),
    [
      ["2026-03-08", "0", ""],
      ["2026-03-09", "50", ""],
      // 755 sekund to 12 minut i 35 sekund: w minutach z jednym miejscem po przecinku.
      ["2026-03-10", "150", "12,6"],
      ["2026-03-11", "0", "0"],
      ["2026-03-12", "0", "1,5"],
    ],
  );
  // Biblioteka bez żadnego pomiaru nie ma w tej kolumnie ani jednej liczby.
  const older = fold([created("x", "2026-03-09T08:00:00.000Z", words(10))]);
  assert.deepEqual(
    table(writingCsv(older, { from: "2026-03-09", to: "2026-03-10" }))
      .slice(1)
      .map((row) => row[7]),
    ["", ""],
  );
});

test("zużycie Claude: wiersz na dzień, rodzaj pomocy i model, w dniach urządzenia", () => {
  const lib = fold([
    used("2026-03-09T10:00:00.000Z", "korekta", "claude-opus-5-6", 0.0123, 1000, 200, 500),
    used("2026-03-09T10:30:00.000Z", "korekta", "claude-opus-5-6", 0.0077, 800, 100),
    used("2026-03-09T15:00:00.000Z", "korekta", "claude-haiku-5-5", 0.001, 300, 50),
    used("2026-03-09T16:00:00.000Z", "słownik", "claude-haiku-5-5", 0.0004, 120, 30),
    // 23:30 czasu uniwersalnego to w Warszawie już następny dzień.
    used("2026-03-09T23:30:00.000Z", "pytanie", "claude-opus-5-6", 0.05, 4000, 900),
    used("2026-03-20T12:00:00.000Z", "pytanie", "claude-opus-5-6", 0.02, 2000, 400),
  ]);
  assert.deepEqual(
    aiUsageRows(lib, "2026-03-09", "2026-03-10").map((row) => `${row.day} ${row.kind} ${row.model} ${row.calls} ${row.inputTokens} ${row.outputTokens}`),
    [
      "2026-03-09 korekta claude-haiku-5-5 1 300 50",
      // Tokeny wejściowe razem z tymi z pamięci podręcznej, jak na ekranie.
      "2026-03-09 korekta claude-opus-5-6 2 2300 300",
      "2026-03-09 słownik claude-haiku-5-5 1 120 30",
      "2026-03-10 pytanie claude-opus-5-6 1 4000 900",
    ],
  );
  assert.equal(
    aiUsageCsv(lib, "2026-03-09", "2026-03-10"),
    [
      "\uFEFFData;Rodzaj pomocy;Model;Zapytania;Tokeny wejściowe;Tokeny wyjściowe;Koszt (USD);Subskrypcja według cennika API (USD)",
      "2026-03-09;korekta;claude-haiku-5-5;1;300;50;0,001;0",
      // 0,0123 + 0,0077 w liczbach zmiennoprzecinkowych nie daje równo 0,02; w pliku ma dać.
      "2026-03-09;korekta;claude-opus-5-6;2;2300;300;0,02;0",
      "2026-03-09;słownik;claude-haiku-5-5;1;120;30;0,0004;0",
      "2026-03-10;pytanie;claude-opus-5-6;1;4000;900;0,05;0",
      "",
    ].join("\r\n"),
  );
  // Zakres bez zapytań i pusta biblioteka: sam nagłówek.
  const head = "\uFEFFData;Rodzaj pomocy;Model;Zapytania;Tokeny wejściowe;Tokeny wyjściowe;Koszt (USD);Subskrypcja według cennika API (USD)\r\n";
  assert.equal(aiUsageCsv(lib, "2026-04-01", "2026-04-30"), head);
  assert.equal(aiUsageCsv(emptyLibrary(), "2026-03-01", "2026-03-31"), head);
});

test("zużycie Claude: nazwa pomocy albo modelu, która wygląda jak formuła, nie staje się formułą", () => {
  const lib = fold([used("2026-03-09T10:00:00.000Z", "=cmd|' /C calc'!A0", "+model; z średnikiem", 0.5), used("2026-03-10T11:00:00.000Z", "@zadanie", "-model", 0.25)]);
  const file = aiUsageCsv(lib, "2026-03-09", "2026-03-10");
  assert.deepEqual(lines(file).slice(1), ["2026-03-09;'=cmd|' /C calc'!A0;\"'+model; z średnikiem\";1;1000;200;0,5;0", "2026-03-10;'@zadanie;'-model;1;1000;200;0,25;0"]);
  // Żadna komórka pliku nie zaczyna się znakiem, od którego arkusz zaczyna formułę.
  for (const line of lines(file)) {
    for (const cell of line.split(";")) assert.doesNotMatch(cell.replace(/^"/, ""), /^[=+@]|^-\D/, cell);
  }
});

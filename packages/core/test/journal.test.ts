// Wpis bez godziny liczy się z godziną utworzenia w czasie lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  DEFAULT_COMPILE,
  type EntryTemplate,
  type JournalQuestion,
  type Library,
  MANIFEST_NAME,
  MAX_QUESTIONS,
  MAX_QUESTION_TEXT,
  MAX_TEMPLATES,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_TEXT,
  STARTER_QUESTIONS,
  type Work,
  answerTo,
  apply,
  compileHtml,
  compileMarkdown,
  dayNumber,
  emptyLibrary,
  isPeriod,
  journalPeriods,
  journalReview,
  journalWritings,
  leadingQuote,
  libraryFiles,
  movedItem,
  nextQuestion,
  parseBlocks,
  parseManifest,
  periodBounds,
  placeCounts,
  placeKey,
  questionEntry,
  questionLine,
  questionOfDay,
  randomEntry,
  shelfMovedTo,
  stepPeriod,
  templateCursor,
  validate,
  withItem,
  withoutItem,
  worksAt,
} from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

let n = 0;

/** Wpis dziennika do liczenia: tylko to, co test chce o nim powiedzieć. */
function entry(extra: Partial<Work> = {}): Work {
  const id = extra.id ?? `w${++n}`;
  return {
    id,
    title: "",
    shelf: "Podróże",
    date: "2026-03-01",
    tags: [],
    text: "Mgła zeszła nad ranem.",
    headRevisionId: `${id}-r1`,
    revisionCount: 1,
    createdAt: "2026-03-01T08:00:00.000Z",
    updatedAt: "2026-03-01T08:00:00.000Z",
    trashed: false,
    ...extra,
  };
}

test("miejsca: pisownie różniące się wielkością liter i polskimi znakami są jednym miejscem", () => {
  const works = [
    entry({ place: "Kraków", date: "2026-01-10" }),
    entry({ place: "krakow", date: "2026-02-11" }),
    entry({ place: "KRAKÓW", date: "2025-12-01" }),
    entry({ place: "Kraków", date: "2026-01-12" }),
    entry({ place: "Hel", date: "2026-03-01" }),
    entry({ place: "  Hel  ", date: "2024-07-02" }),
    entry({ place: "Łódź" }),
    entry({}),
  ];
  assert.deepEqual(placeCounts(works), [
    { place: "Kraków", key: "krakow", count: 4, latest: "2026-02-11" },
    { place: "Hel", key: "hel", count: 2, latest: "2026-03-01" },
    { place: "Łódź", key: "lodz", count: 1, latest: "2026-03-01" },
  ]);
});

test("miejsca: przy remisie pisowni wygrywa staranniejsza, a przy tej samej liczbie wpisów nowsze miejsce", () => {
  const works = [
    entry({ place: "gdansk, stocznia", date: "2026-01-01" }),
    entry({ place: "Gdańsk, stocznia", date: "2026-01-02" }),
    entry({ place: "Sopot", date: "2026-05-05" }),
    entry({ place: "sopot", date: "2026-05-06" }),
    entry({ place: "Zakopane", date: "2026-06-01" }),
    entry({ place: "Ameryka", date: "2026-06-01" }),
  ];
  assert.deepEqual(
    placeCounts(works).map((p) => [p.place, p.count, p.latest]),
    [
      ["Sopot", 2, "2026-05-06"],
      ["Gdańsk, stocznia", 2, "2026-01-02"],
      ["Ameryka", 1, "2026-06-01"],
      ["Zakopane", 1, "2026-06-01"],
    ],
  );
});

test("miejsca: kosz, brak miejsca i brak daty", () => {
  assert.deepEqual(placeCounts([]), []);
  assert.deepEqual(placeCounts([entry({}), entry({ place: "" }), entry({ place: "   " })]), []);
  const works = [entry({ place: "Hel", trashed: true }), entry({ place: "Hel", date: null }), entry({ place: "Rozewie", date: null }), entry({ place: "Rozewie", date: "2020-02-29" })];
  assert.deepEqual(placeCounts(works), [
    { place: "Rozewie", key: "rozewie", count: 2, latest: "2020-02-29" },
    { place: "Hel", key: "hel", count: 1, latest: null },
  ]);
});

test("miejsca: przecinek rozdziela miejsca, a liczba odstępów nie", () => {
  assert.equal(placeKey("  Kraków,   Planty "), "krakow, planty");
  assert.notEqual(placeKey("Kraków"), placeKey("Kraków, Planty"));
  const works = [entry({ id: "a", place: "Kraków" }), entry({ id: "b", place: "Kraków,  Planty" }), entry({ id: "c", place: "krakow, planty" }), entry({ id: "d", place: "Chełm" }), entry({ id: "e" })];
  assert.deepEqual(placeCounts(works).map((p) => [p.place, p.count]), [
    ["Kraków, Planty", 2],
    ["Chełm", 1],
    ["Kraków", 1],
  ]);
  // „Hel” nie jest częścią „Chełma”: liczy się cała nazwa, nie jej fragment.
  assert.deepEqual(worksAt(works, "hel"), []);
  assert.deepEqual(worksAt(works, "KRAKOW, PLANTY").map((w) => w.id), ["b", "c"]);
  assert.deepEqual(worksAt(works, "Kraków").map((w) => w.id), ["a"]);
  assert.deepEqual(worksAt(works, "  "), []);
});

test("miejsca: liczba przy miejscu zgadza się z liczbą tekstów, które ono pokaże", () => {
  const works = [entry({ place: "Kawiarnia „Pod Zegarem”" }), entry({ place: 'kawiarnia "pod zegarem"' }), entry({ place: "Kawiarnia „Pod Zegarem”" }), entry({ place: "Dworzec Główny" }), entry({ place: "dworzec glowny" })];
  for (const item of placeCounts(works)) assert.equal(worksAt(works, item.place).length, item.count, item.place);
  // Długa nazwa jest dalej jedną nazwą.
  const long = `${"Schronisko pod przełęczą ".repeat(11)}nad doliną`;
  assert.equal(placeCounts([entry({ place: long }), entry({ place: long.toUpperCase() })])[0]?.count, 2);
});

test("losowy wpis: tylko z treścią, spoza kosza i nigdy ten sam dwa razy z rzędu", () => {
  const works = [entry({ id: "a" }), entry({ id: "pusty", text: "" }), entry({ id: "odstępy", text: " \n\t " }), entry({ id: "b" }), entry({ id: "kosz", trashed: true }), entry({ id: "c" })];
  // Liczba losowa wybiera spośród wpisów z treścią, po kolei z listy.
  assert.equal(randomEntry(works, null, () => 0)?.id, "a");
  assert.equal(randomEntry(works, null, () => 0.34)?.id, "b");
  assert.equal(randomEntry(works, null, () => 0.999999)?.id, "c");
  // Poprzednio wylosowany odpada, więc ta sama liczba daje następny wpis.
  assert.equal(randomEntry(works, "a", () => 0)?.id, "b");
  assert.equal(randomEntry(works, "c", () => 0.999999)?.id, "b");
  // Wiele losowań z rzędu: żadnego powtórzenia, żadnego pustego ani wyrzuconego wpisu, a każdy z treścią w końcu pada.
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const drawn: string[] = [];
  for (let turn = 0; turn < 200; turn++) drawn.push(randomEntry(works, drawn[drawn.length - 1] ?? null, random)?.id ?? "");
  assert.deepEqual([...new Set(drawn)].sort(), ["a", "b", "c"]);
  assert.equal(drawn.some((id, index) => id === drawn[index - 1]), false);
});

test("losowy wpis: jeden wpis wraca za każdym razem, a pusty dziennik nie ma czego losować", () => {
  const only = [entry({ id: "jedyny" }), entry({ id: "pusty", text: "" })];
  assert.equal(randomEntry(only, null)?.id, "jedyny");
  assert.equal(randomEntry(only, "jedyny")?.id, "jedyny");
  assert.equal(randomEntry([], null), null);
  assert.equal(randomEntry([entry({ text: "" }), entry({ trashed: true })], null), null);
  // Liczba spoza przedziału nie wyprowadza poza listę.
  assert.equal(randomEntry(only, null, () => 1)?.id, "jedyny");
  assert.equal(randomEntry(only, null, () => -0.5)?.id, "jedyny");
  // Ostatnio wylosowany wpis mógł tymczasem zniknąć: losowanie działa dalej.
  assert.equal(randomEntry([entry({ id: "a" }), entry({ id: "b" })], "nieznany", () => 0.9)?.id, "b");
});

test("okres przeglądu: rok albo miesiąc, z dniami lat przestępnych", () => {
  for (const good of ["2026", "2026-01", "2026-12", "0202-05"]) assert.equal(isPeriod(good), true, good);
  for (const bad of ["", "26", "2026-", "2026-0", "2026-00", "2026-13", "2026-1", "2026-12-01", "abcd", 2026, null]) assert.equal(isPeriod(bad), false, String(bad));

  assert.deepEqual(periodBounds("2026-02"), { from: "2026-02-01", to: "2026-02-28", days: 28 });
  assert.deepEqual(periodBounds("2024-02"), { from: "2024-02-01", to: "2024-02-29", days: 29 });
  assert.deepEqual(periodBounds("2026-12"), { from: "2026-12-01", to: "2026-12-31", days: 31 });
  assert.deepEqual(periodBounds("2026-04"), { from: "2026-04-01", to: "2026-04-30", days: 30 });
  assert.deepEqual(periodBounds("2026"), { from: "2026-01-01", to: "2026-12-31", days: 365 });
  assert.deepEqual(periodBounds("2024"), { from: "2024-01-01", to: "2024-12-31", days: 366 });
  // Lata podzielne przez sto są przestępne tylko co czwarte stulecie.
  assert.equal(periodBounds("1900").days, 365);
  assert.equal(periodBounds("2000").days, 366);
  assert.equal(periodBounds("2100-02").days, 28);
  assert.equal(periodBounds("2000-02").days, 29);
  // Rok z literówki sprzed setnego też ma swoje dni.
  assert.equal(periodBounds("0096-02").days, 29);
});

test("okresy z wpisami i przejście do sąsiedniego: miesiące bez wpisów są pomijane", () => {
  const works = [
    entry({ date: "2026-03-01" }),
    entry({ date: "2026-03-17" }),
    entry({ date: "2025-11-30" }),
    entry({ date: "2023-01-05" }),
    entry({ date: "2026-12-24" }),
    entry({ date: null }),
    entry({ date: "2019-06-06", trashed: true }),
  ];
  const { months, years } = journalPeriods(works);
  assert.deepEqual(months, ["2023-01", "2025-11", "2026-03", "2026-12"]);
  assert.deepEqual(years, ["2023", "2025", "2026"]);
  assert.equal(stepPeriod(months, "2026-03", -1), "2025-11");
  assert.equal(stepPeriod(months, "2026-03", 1), "2026-12");
  assert.equal(stepPeriod(months, "2023-01", -1), null);
  assert.equal(stepPeriod(months, "2026-12", 1), null);
  // Okres, w którym nie ma wpisów (adres wpisany z ręki), też ma sąsiadów.
  assert.equal(stepPeriod(months, "2026-07", -1), "2026-03");
  assert.equal(stepPeriod(months, "2026-07", 1), "2026-12");
  assert.equal(stepPeriod(years, "2025", -1), "2023");
  assert.equal(stepPeriod(years, "2024", 1), "2025");
  assert.deepEqual(journalPeriods([]), { months: [], years: [] });
  assert.equal(stepPeriod([], "2026", 1), null);
});

test("przegląd miesiąca: wpisy, dni, słowa, najdłuższy wpis, miejsca, etykiety i godziny", () => {
  const works = [
    entry({ id: "a", date: "2024-02-01", time: "07:15", place: "Hel", tags: ["morze"], text: "Raz dwa trzy." }),
    entry({ id: "b", date: "2024-02-01", time: "23:40", place: "hel", tags: ["Morze", "noc"], text: "Jeden dwa trzy cztery pięć." }),
    entry({ id: "c", date: "2024-02-29", place: "Reda", text: "Dzień, którego zwykle nie ma." }),
    entry({ id: "d", date: "2024-02-10", time: "07:59", text: "Słowo." }),
    entry({ id: "pusty", date: "2024-02-11", text: "" }),
    // Poza miesiącem, bez daty i w koszu: nie liczą się.
    entry({ id: "styczeń", date: "2024-01-31", time: "07:00", place: "Hel" }),
    entry({ id: "marzec", date: "2024-03-01", place: "Hel" }),
    entry({ id: "bez-daty", date: null, place: "Hel" }),
    entry({ id: "kosz", date: "2024-02-02", trashed: true, place: "Hel" }),
  ];
  const review = journalReview(works, "2024-02", "2026-12-24");
  assert.deepEqual(review.entries.map((w) => w.id), ["a", "b", "d", "pusty", "c"]);
  assert.equal(review.from, "2024-02-01");
  assert.equal(review.to, "2024-02-29");
  assert.equal(review.totalDays, 29);
  assert.equal(review.elapsedDays, 29);
  assert.equal(review.days, 4);
  assert.equal(review.daysSoFar, 4);
  assert.equal(review.words, 3 + 5 + 5 + 1);
  // Dwa wpisy po pięć słów: najdłuższym jest wcześniejszy.
  assert.equal(review.longest?.id, "b");
  assert.deepEqual(review.places.map((p) => [p.place, p.count]), [["Hel", 2], ["Reda", 1]]);
  assert.deepEqual(review.tags, [{ tag: "morze", count: 2 }, { tag: "noc", count: 1 }]);
  // Godziny tylko z wpisów, które ją mają; wpis bez godziny jest policzony osobno.
  assert.equal(review.hours.length, 24);
  assert.equal(review.hours[7], 2);
  assert.equal(review.hours[23], 1);
  assert.equal(review.hours.reduce((sum, n) => sum + n, 0), 3);
  assert.equal(review.untimed, 2);
  assert.deepEqual(review.byDay.map((day) => [day.date, day.works.map((w) => w.id)]), [
    ["2024-02-01", ["a", "b"]],
    ["2024-02-10", ["d"]],
    ["2024-02-11", ["pusty"]],
    ["2024-02-29", ["c"]],
  ]);
  assert.equal(review.months, null);
  assert.deepEqual(review.journals, [{ shelf: "Podróże", entries: 5, words: 14 }]);
});

test("przegląd miesiąca bez wpisów i miesiąca, który jeszcze trwa", () => {
  const works = [entry({ id: "a", date: "2026-12-02" }), entry({ id: "b", date: "2026-12-02" }), entry({ id: "c", date: "2026-12-24" }), entry({ id: "jutro", date: "2026-12-25" })];
  const empty = journalReview(works, "2026-11", "2026-12-24");
  assert.equal(empty.entries.length, 0);
  assert.equal(empty.days, 0);
  assert.equal(empty.words, 0);
  assert.equal(empty.longest, null);
  assert.deepEqual(empty.places, []);
  assert.deepEqual(empty.tags, []);
  assert.deepEqual(empty.byDay, []);
  assert.equal(empty.untimed, 0);
  assert.equal(empty.totalDays, 30);
  assert.deepEqual(empty.journals, []);

  // Grudzień trwa: z 31 dni nadeszły 24, a wpis z jutrzejszą datą nie liczy się do „dotąd”.
  const running = journalReview(works, "2026-12", "2026-12-24");
  assert.equal(running.totalDays, 31);
  assert.equal(running.elapsedDays, 24);
  assert.equal(running.days, 3);
  assert.equal(running.daysSoFar, 2);
  // Miesiąc, który jeszcze się nie zaczął, i taki, który minął.
  assert.equal(journalReview(works, "2027-01", "2026-12-24").elapsedDays, 0);
  assert.equal(journalReview(works, "2026-02", "2026-12-24").elapsedDays, 28);
  // Same wpisy bez treści: jest co policzyć, ale nie ma najdłuższego.
  const blank = journalReview([entry({ date: "2026-05-05", text: "" })], "2026-05", "2026-12-24");
  assert.equal(blank.entries.length, 1);
  assert.equal(blank.longest, null);
});

test("przegląd roku: dwanaście miesięcy obok siebie, wpisy kilku dzienników i dzień roku przestępnego", () => {
  const works = [
    entry({ id: "s1", shelf: "Sennik", date: "2024-01-01", time: "06:00", text: "Sen pierwszy." }),
    entry({ id: "s2", shelf: "Sennik", date: "2024-02-29", text: "Sen z dnia przestępnego, dłuższy od innych." }),
    entry({ id: "p1", shelf: "Podróże", date: "2024-02-29", time: "18:30", place: "Hel", text: "Port." }),
    entry({ id: "p2", shelf: "Podróże", date: "2024-12-31", time: "23:59", place: "Hel", text: "Koniec roku." }),
    entry({ id: "c1", shelf: "Codziennik", date: "2024-07-15", text: "Środek lata." }),
    entry({ id: "inny-rok", shelf: "Sennik", date: "2025-01-01", text: "Już nie ten rok." }),
    entry({ id: "poprzedni", shelf: "Sennik", date: "2023-12-31", text: "Jeszcze nie ten rok." }),
  ];
  const review = journalReview(works, "2024", "2024-03-01");
  assert.deepEqual(review.entries.map((w) => w.id), ["s1", "p1", "s2", "c1", "p2"]);
  assert.equal(review.totalDays, 366);
  // 1 marca roku przestępnego to 61. dzień roku: 31 + 29 + 1.
  assert.equal(review.elapsedDays, 61);
  assert.equal(journalReview(works, "2023", "2023-03-01").elapsedDays, 60);
  assert.equal(journalReview(works, "2024", "2024-12-31").elapsedDays, 366);
  assert.equal(review.days, 4);
  assert.equal(review.daysSoFar, 2);
  assert.equal(review.longest?.id, "s2");
  assert.equal(review.untimed, 2);
  assert.equal(review.hours[6] ?? 0, 1);
  assert.equal(review.hours[18] ?? 0, 1);
  assert.equal(review.hours[23] ?? 0, 1);

  assert.equal(review.months?.length, 12);
  assert.deepEqual(review.months?.map((m) => m.month).slice(0, 3), ["2024-01", "2024-02", "2024-03"]);
  assert.deepEqual(review.months?.map((m) => m.entries), [1, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Dwa wpisy tego samego dnia to jeden dzień z wpisem.
  assert.deepEqual(review.months?.map((m) => m.days), [1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.equal(review.months?.[1]?.words, 7 + 1);
  assert.equal(review.months?.reduce((sum, m) => sum + m.words, 0), review.words);
  assert.equal(review.months?.reduce((sum, m) => sum + m.entries, 0), review.entries.length);

  // Od najliczniejszego; przy tej samej liczbie wpisów pierwszy jest dziennik z większą liczbą słów.
  assert.deepEqual(review.journals, [
    { shelf: "Sennik", entries: 2, words: 9 },
    { shelf: "Podróże", entries: 2, words: 3 },
    { shelf: "Codziennik", entries: 1, words: 2 },
  ]);
  // Rok bez wpisów ma dalej dwanaście miesięcy, wszystkie puste.
  const quiet = journalReview(works, "2022", "2026-12-24");
  assert.equal(quiet.entries.length, 0);
  assert.deepEqual(quiet.months?.map((m) => m.entries), Array(12).fill(0));
  assert.equal(quiet.totalDays, 365);
});

test("przegląd: wpisy jednego dnia idą według godziny, a wpis bez godziny według chwili powstania", () => {
  const works = [
    entry({ id: "wieczór", date: "2026-06-10", time: "21:00", createdAt: "2026-06-10T05:00:00.000Z" }),
    entry({ id: "rano", date: "2026-06-10", time: "06:30", createdAt: "2026-06-10T19:00:00.000Z" }),
    entry({ id: "bez-godziny", date: "2026-06-10", createdAt: "2026-06-10T10:00:00.000Z" }),
  ];
  // Bez godziny wpis stoi tam, gdzie wskazuje chwila powstania: 10:00 czasu uniwersalnego to południe w Warszawie.
  assert.deepEqual(journalReview(works, "2026-06", "2026-12-24").byDay[0]?.works.map((w) => w.id), ["rano", "bez-godziny", "wieczór"]);
  // Godzina spoza doby (uszkodzone dane) nie trafia do wykresu godzin.
  const odd = journalReview([entry({ date: "2026-06-11", time: "24:10" }), entry({ date: "2026-06-11", time: "7:5" })], "2026-06", "2026-12-24");
  assert.equal(odd.hours.reduce((sum, n) => sum + n, 0), 0);
  assert.equal(odd.untimed, 2);
});

let e = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `j${++e}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Biblioteka po zdarzeniach; każde musi przejść `validate`, tak jak na serwerze. */
function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} ${JSON.stringify(event.payload).slice(0, 120)}`);
    lib = apply(lib, event);
  }
  return lib;
}

const MORNING: EntryTemplate = { id: "t1", name: "Poranne strony", text: "## Co mam w głowie\n\n## Jedna rzecz na dziś\n" };
const EVENING: EntryTemplate = { id: "t2", name: "Wieczór", text: "Najlepsza chwila dnia: " };

test("szablony wpisu: dziennik je przyjmuje, zmiana nazwy ich nie gubi, a pusta lista je zdejmuje", () => {
  let lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal", color: "plum" }),
    ev("shelf.set", { shelf: "Sennik", templates: [{ ...MORNING, name: "  Poranne strony " }, EVENING] }),
  ]);
  // Nazwa bez odstępów na brzegach; treść znak w znak, bo odstęp na końcu wiersza bywa miejscem na odpowiedź.
  assert.deepEqual(lib.shelves.Sennik?.templates, [MORNING, EVENING]);
  assert.equal(lib.shelves.Sennik?.color, "plum");

  // Inne ustawienie tego samego dziennika (z innego urządzenia) nie rusza szablonów.
  lib = fold([ev("shelf.set", { shelf: "Sennik", description: "Sny zaraz po przebudzeniu." })], lib);
  assert.deepEqual(lib.shelves.Sennik?.templates, [MORNING, EVENING]);

  lib = fold([ev("shelf.renamed", { from: "Sennik", to: "Sny" })], lib);
  assert.equal(lib.shelves.Sennik, undefined);
  assert.deepEqual(lib.shelves.Sny?.templates, [MORNING, EVENING]);

  lib = fold([ev("shelf.set", { shelf: "Sny", templates: [] })], lib);
  assert.equal("templates" in (lib.shelves.Sny ?? {}), false);
  assert.equal(lib.shelves.Sny?.description, "Sny zaraz po przebudzeniu.");
});

test("szablony wpisu: validate odrzuca tylko to, co samo jest złe", () => {
  const lib = emptyLibrary();
  const set = (templates: unknown) => validate(lib, ev("shelf.set", { shelf: "Sennik", templates: templates as EntryTemplate[] }), true);
  const many = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `t${index}`, name: `Szablon ${index}`, text: "x" }));

  assert.equal(set([MORNING]), null);
  assert.equal(set([]), null);
  assert.equal(set(many(MAX_TEMPLATES)), null);
  assert.equal(set([{ id: "t1", name: "n".repeat(MAX_TEMPLATE_NAME), text: "x".repeat(MAX_TEMPLATE_TEXT) }]), null);
  // Pusta treść nie szkodzi nikomu: wpis z takiego szablonu jest po prostu pusty.
  assert.equal(set([{ id: "t1", name: "Pusty", text: "" }]), null);

  assert.equal(set("szablon"), "Złe szablony wpisu.");
  assert.equal(set([null]), "Złe szablony wpisu.");
  assert.equal(set([{ name: "Bez identyfikatora", text: "x" }]), "Złe szablony wpisu.");
  assert.equal(set([{ id: "constructor", name: "Odziedziczony", text: "x" }]), "Złe szablony wpisu.");
  assert.equal(set([MORNING, { ...EVENING, id: MORNING.id }]), "Złe szablony wpisu.");
  assert.equal(set(many(MAX_TEMPLATES + 1)), `Za dużo szablonów wpisu: dziennik mieści ich ${MAX_TEMPLATES}.`);
  assert.equal(set([{ id: "t1", name: "   ", text: "x" }]), "Szablon wpisu nie ma nazwy albo ma za długą.");
  assert.equal(set([{ id: "t1", name: "n".repeat(MAX_TEMPLATE_NAME + 1), text: "x" }]), "Szablon wpisu nie ma nazwy albo ma za długą.");
  assert.equal(set([{ id: "t1", name: 7, text: "x" }]), "Szablon wpisu nie ma nazwy albo ma za długą.");
  assert.equal(set([{ id: "t1", name: "Długi", text: "x".repeat(MAX_TEMPLATE_TEXT + 1) }]), "Szablon wpisu jest za długi.");
  assert.equal(set([{ id: "t1", name: "Bez treści" }]), "Szablon wpisu jest za długi.");
});

test("wpis z szablonu ma treść od pierwszej wersji, ale ślad pisania liczy dopiero to, co autor dopisał", () => {
  const created = (workId: string, extra: { prefilled?: boolean }) =>
    ev("work.created", { workId, revisionId: `${workId}-r1`, title: "", shelf: "Sennik", date: "2026-12-20", text: "## Co mam w głowie\n\n## Jedna rzecz na dziś\n", origin: "editor", ...extra });
  const added = (lib: Library, workId: string) =>
    Object.values(lib.activity)
      .flatMap((month) => Object.values(month))
      .filter((item) => item.workId === workId)
      .reduce((sum, item) => sum + item.added, 0);

  let lib = fold([created("zwykly", {}), created("z-szablonu", { prefilled: true })]);
  assert.equal(lib.works["z-szablonu"]?.text, lib.works.zwykly?.text);
  assert.equal(added(lib, "zwykly"), 8);
  assert.equal(added(lib, "z-szablonu"), 0);

  lib = fold([ev("work.revised", { workId: "z-szablonu", revisionId: "r2", baseRevisionId: "z-szablonu-r1", text: "## Co mam w głowie\nSen o pociągu.\n\n## Jedna rzecz na dziś\n", origin: "editor" }, "2026-12-20T10:30:00.000Z")], lib);
  assert.equal(added(lib, "z-szablonu"), 3);

  assert.equal(validate(lib, ev("work.created", { workId: "zly", revisionId: "zly-r1", title: "", shelf: "Sennik", date: null, text: "x", origin: "editor", prefilled: "tak" as unknown as boolean }), true), "Zły znacznik treści początkowej.");
});

test("kursor we wpisie z szablonu staje w pierwszym pustym wierszu pod treścią, a bez takiego — na końcu", () => {
  assert.equal(templateCursor("## Co mam w głowie\n\n## Jedna rzecz na dziś\n"), 19);
  assert.equal(templateCursor("Pogoda:\nNastrój:"), 16);
  assert.equal(templateCursor("Najlepsza chwila dnia: "), 23);
  // Puste wiersze przed treścią nie są miejscem do pisania; pusty wiersz na końcu jest.
  assert.equal(templateCursor("\n\n# Sen\n"), 8);
  assert.equal(templateCursor("# Sen\n   \nDalej"), 6);
  assert.equal(templateCursor(""), 0);
});

test("zmiany listy szablonów nakładają się na listę z biblioteki, nie na tę sprzed otwarcia okna", () => {
  const third: EntryTemplate = { id: "t3", name: "Podróż", text: "Skąd, dokąd, czym." };
  const list = [MORNING, EVENING];

  // Poprawka szablonu, który jest na liście, zostaje na jego miejscu; nowy idzie na koniec.
  assert.deepEqual(withItem(list, { ...MORNING, name: "Rano" }), [{ ...MORNING, name: "Rano" }, EVENING]);
  assert.deepEqual(withItem(list, third), [MORNING, EVENING, third]);
  // Szablon usunięty tymczasem na innym urządzeniu, a tu właśnie poprawiony, wraca: praca autora nie przepada.
  assert.deepEqual(withItem([EVENING], { ...MORNING, text: "Nowa treść" }), [EVENING, { ...MORNING, text: "Nowa treść" }]);

  assert.deepEqual(withoutItem(list, "t1"), [EVENING]);
  assert.deepEqual(withoutItem(list, "nie-ma"), list);

  assert.deepEqual(movedItem([MORNING, EVENING, third], "t3", -1), [MORNING, third, EVENING]);
  assert.deepEqual(movedItem([MORNING, EVENING, third], "t1", 1), [EVENING, MORNING, third]);
  assert.deepEqual(movedItem(list, "t1", -1), list);
  assert.deepEqual(movedItem(list, "t2", 1), list);
  assert.deepEqual(movedItem(list, "nie-ma", 1), list);
  assert.equal(list.length, 2, "lista wejściowa zostaje nietknięta");
});

test("okno ustawień dziennika idzie za zmianą jego nazwy i wie, kiedy dziennika już nie ma", () => {
  const entryIn = (workId: string, shelf: string) => ev("work.created", { workId, revisionId: `${workId}-r1`, title: "", shelf, date: "2026-12-20", text: "Sen.", origin: "editor" });
  const before = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal" }, "2026-01-01T10:00:00.000Z"),
    ev("shelf.set", { shelf: "Pusty", kind: "journal" }, "2026-02-02T10:00:00.000Z"),
    ev("shelf.set", { shelf: "Podróże", kind: "journal" }, "2026-03-03T10:00:00.000Z"),
    entryIn("a", "Sennik"),
    entryIn("b", "Sennik"),
    entryIn("c", "Bez ustawień"),
    ev("work.trashed", { workId: "b" }),
  ]);
  assert.equal(shelfMovedTo(before, before, "Sennik"), "Sennik");

  // Zmiana nazwy przenosi teksty (także z kosza) i ustawienia; po drodze mogło przyjść coś jeszcze.
  const renamed = fold([ev("shelf.renamed", { from: "Sennik", to: "Sny" }), entryIn("d", "Sny"), ev("shelf.set", { shelf: "Sny", templates: [MORNING] })], before);
  assert.equal(shelfMovedTo(before, renamed, "Sennik"), "Sny");
  assert.equal(shelfMovedTo(before, renamed, "Podróże"), "Podróże");

  // Dwie zmiany nazwy z rzędu, zanim okno zobaczyło pierwszą.
  assert.equal(shelfMovedTo(before, fold([ev("shelf.renamed", { from: "Sny", to: "Nocne" })], renamed), "Sennik"), "Nocne");

  // Dziennik bez tekstów: nową nazwę wskazuje chwila założenia.
  assert.equal(shelfMovedTo(before, fold([ev("shelf.renamed", { from: "Pusty", to: "Notatnik" })], before), "Pusty"), "Notatnik");
  // Zbiór bez ustawień istnieje przez swoje teksty i też może zmienić nazwę.
  assert.equal(shelfMovedTo(before, fold([ev("shelf.renamed", { from: "Bez ustawień", to: "Luźne" })], before), "Bez ustawień"), "Luźne");

  // Usunięty dziennik to nie zmiana nazwy; teksty przeniesione do dziennika, który już był, też nie.
  assert.equal(shelfMovedTo(before, fold([ev("shelf.removed", { shelf: "Pusty" })], before), "Pusty"), null);
  const emptied = fold([ev("work.updated", { workId: "a", shelf: "Podróże" }), ev("work.updated", { workId: "b", shelf: "Podróże" }), ev("shelf.removed", { shelf: "Sennik" })], before);
  assert.equal(shelfMovedTo(before, emptied, "Sennik"), null);
});

test("kopia biblioteki niesie szablony wpisu, a spis poprawiony ręcznie gubi tylko to, czego biblioteka nie przyjmie", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal", templates: [MORNING, EVENING] }),
    ev("shelf.set", { shelf: "Teczka", kind: "collection" }),
  ]);
  const { files, manifest } = libraryFiles(lib, { exportedAt: "2026-12-24T12:00:00.000Z" });
  assert.deepEqual(manifest.shelves.find((shelf) => shelf.name === "Sennik")?.templates, [MORNING, EVENING]);
  assert.equal("templates" in (manifest.shelves.find((shelf) => shelf.name === "Teczka") ?? {}), false);

  const read = parseManifest(files.find((file) => file.path === MANIFEST_NAME)?.content ?? "");
  assert.deepEqual(read?.shelves.find((shelf) => shelf.name === "Sennik")?.templates, [MORNING, EVENING]);

  const edited = parseManifest(
    JSON.stringify({
      format: 1,
      shelves: [
        {
          name: "Sennik",
          kind: "journal",
          templates: [
            MORNING,
            { ...EVENING, id: MORNING.id },
            { id: "bez-nazwy", name: "  ", text: "x" },
            { id: "bez-tresci", name: "Pusty", text: "  " },
            { id: "za-dlugi", name: "Długi", text: "x".repeat(MAX_TEMPLATE_TEXT + 1) },
            { id: "constructor", name: "Odziedziczony", text: "x" },
            "napis",
            { id: "t9", name: `  ${"n".repeat(MAX_TEMPLATE_NAME + 20)}`, text: "Zostaje." },
          ],
        },
        { name: "Zepsuty", kind: "journal", templates: "nie lista" },
      ],
    }),
  );
  assert.deepEqual(edited?.shelves[0]?.templates, [MORNING, { id: "t9", name: "n".repeat(MAX_TEMPLATE_NAME), text: "Zostaje." }]);
  assert.equal("templates" in (edited?.shelves[1] ?? {}), false);
  // To, co spis oddaje, biblioteka przyjmuje bez odmowy.
  assert.equal(validate(emptyLibrary(), ev("shelf.set", { shelf: "Sennik", kind: "journal", templates: edited?.shelves[0]?.templates ?? [] }), true), null);
});

const ASKED: JournalQuestion[] = [
  { id: "q1", text: "Co mnie dziś zaskoczyło?" },
  { id: "q2", text: "Czego nauczył mnie ten dzień?" },
  { id: "q3", text: "Co odkładam na później?" },
];

test("pytania dziennika: jeden wiersz każde, zmiana nazwy ich nie gubi, pusta lista je zdejmuje i nie rusza szablonów", () => {
  let lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal", templates: [MORNING] }),
    ev("shelf.set", { shelf: "Sennik", questions: [{ id: "q1", text: "  Co mnie dziś\n zaskoczyło?  " }, ASKED[1] as JournalQuestion] }),
  ]);
  // Pytanie jest jednym wierszem: odstępy i łamanie wiersza stają się jedną spacją, tak samo na każdym urządzeniu.
  assert.deepEqual(lib.shelves.Sennik?.questions, [ASKED[0], ASKED[1]]);
  assert.deepEqual(lib.shelves.Sennik?.templates, [MORNING]);

  // Szablony zapisane z innego urządzenia nie ruszają pytań, a pytania szablonów.
  lib = fold([ev("shelf.set", { shelf: "Sennik", templates: [MORNING, EVENING] })], lib);
  assert.deepEqual(lib.shelves.Sennik?.questions, [ASKED[0], ASKED[1]]);

  lib = fold([ev("shelf.renamed", { from: "Sennik", to: "Sny" })], lib);
  assert.deepEqual(lib.shelves.Sny?.questions, [ASKED[0], ASKED[1]]);

  lib = fold([ev("shelf.set", { shelf: "Sny", questions: [] })], lib);
  assert.equal("questions" in (lib.shelves.Sny ?? {}), false);
  assert.deepEqual(lib.shelves.Sny?.templates, [MORNING, EVENING]);
});

test("pytania dziennika: validate odrzuca tylko to, co samo jest złe", () => {
  const lib = emptyLibrary();
  const set = (questions: unknown) => validate(lib, ev("shelf.set", { shelf: "Sennik", questions: questions as JournalQuestion[] }), true);
  const many = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `q${index}`, text: `Pytanie ${index}?` }));

  assert.equal(set(ASKED), null);
  assert.equal(set([]), null);
  assert.equal(set(many(MAX_QUESTIONS)), null);
  assert.equal(set([{ id: "q1", text: "x".repeat(MAX_QUESTION_TEXT) }]), null);
  // To samo brzmienie dwa razy nikomu nie szkodzi; okno pytań po prostu go nie proponuje.
  assert.equal(set([ASKED[0], { id: "q9", text: ASKED[0]?.text }]), null);

  assert.equal(set("pytanie"), "Złe pytania dziennika.");
  assert.equal(set([null]), "Złe pytania dziennika.");
  assert.equal(set([{ text: "Bez identyfikatora?" }]), "Złe pytania dziennika.");
  assert.equal(set([{ id: "constructor", text: "Odziedziczone?" }]), "Złe pytania dziennika.");
  assert.equal(set([ASKED[0], { ...ASKED[1], id: "q1" }]), "Złe pytania dziennika.");
  assert.equal(set(many(MAX_QUESTIONS + 1)), `Za dużo pytań: dziennik mieści ich ${MAX_QUESTIONS}.`);
  assert.equal(set([{ id: "q1", text: "   " }]), "Pytanie dziennika jest puste albo za długie.");
  assert.equal(set([{ id: "q1", text: 7 }]), "Pytanie dziennika jest puste albo za długie.");
  assert.equal(set([{ id: "q1", text: "x".repeat(MAX_QUESTION_TEXT + 1) }]), "Pytanie dziennika jest puste albo za długie.");
});

test("dziennik zdarzeń ze starszego serwera: lista szablonów albo pytań o złej postaci niczego nie zmienia i nie zatrzymuje odtwarzania", () => {
  // Serwer sprzed tych pól przyjmował je bez sprawdzania, więc w dzienniku może leżeć cokolwiek.
  const good = fold([ev("shelf.set", { shelf: "Sennik", kind: "journal", templates: [MORNING], questions: ASKED })]);
  const replay = (payload: object) => apply(good, { id: "stare", at: "2026-12-21T10:00:00.000Z", device: "test", type: "shelf.set", payload: { shelf: "Sennik", ...payload } } as AnyDraftEvent);
  const broken: object[] = [
    { templates: "Poranne strony" },
    { templates: { 0: MORNING } },
    { templates: [null] },
    { templates: [MORNING, { id: "t9", name: 7, text: "x" }] },
    { templates: [{ id: "t9", name: "Bez treści" }] },
    { questions: 366 },
    { questions: [ASKED[0], "Co dalej?"] },
    { questions: [{ id: "q9" }] },
    { questions: [{ text: "Bez identyfikatora?" }] },
  ];
  for (const payload of broken) {
    let after = good;
    assert.doesNotThrow(() => {
      after = replay(payload);
    }, JSON.stringify(payload));
    assert.deepEqual(after.shelves.Sennik?.templates, [MORNING], JSON.stringify(payload));
    assert.deepEqual(after.shelves.Sennik?.questions, ASKED, JSON.stringify(payload));
    // Wejście serwera takiego zdarzenia nie przyjmuje wcale.
    assert.notEqual(validate(good, { id: "nowe", at: "2026-12-21T10:00:00.000Z", device: "test", type: "shelf.set", payload: { shelf: "Sennik", ...payload } } as AnyDraftEvent, true), null, JSON.stringify(payload));
  }
  // Zła lista nie zabiera reszty zdarzenia: opis zapisany razem z nią zostaje.
  const mixed = replay({ description: "Sny zapisywane rano.", templates: [null] });
  assert.equal(mixed.shelves.Sennik?.description, "Sny zapisywane rano.");
  assert.deepEqual(mixed.shelves.Sennik?.templates, [MORNING]);
  // Lista dłuższa, niż dziś wolno, ale o dobrej postaci, odtwarza się w całości: dziennik zdarzeń jest prawdą.
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `t${index + 10}`, name: `Szablon ${index + 1}`, text: "" }));
  assert.equal(replay({ templates: many }).shelves.Sennik?.templates?.length, 30);
});

test("pytanie na dziś zależy tylko od daty i listy: po kolei, dzień po dniu, i od nowa", () => {
  assert.equal(questionOfDay([], "2026-12-24"), null);
  assert.equal(questionOfDay([ASKED[0] as JournalQuestion], "2026-12-24")?.id, "q1");
  assert.equal(questionOfDay([ASKED[0] as JournalQuestion], "1999-01-01")?.id, "q1");

  // Kolejne dni biorą kolejne pytania, także przez koniec miesiąca, roku i przez 29 lutego.
  const days = ["2027-12-30", "2027-12-31", "2028-01-01", "2028-01-02", "2028-02-28", "2028-02-29", "2028-03-01"];
  const first = dayNumber("2027-12-30");
  assert.deepEqual(days.map((day) => dayNumber(day) - first), [0, 1, 2, 3, 60, 61, 62]);
  const order = days.slice(0, 4).map((day) => ASKED.indexOf(questionOfDay(ASKED, day) as JournalQuestion));
  assert.deepEqual(order.map((index) => (index - (order[0] ?? 0) + 3) % 3), [0, 1, 2, 0]);
  // Ta sama data to to samo pytanie, kiedykolwiek i gdziekolwiek jest liczona.
  assert.equal(questionOfDay(ASKED, "2026-12-24"), questionOfDay([...ASKED], "2026-12-24"));
  assert.equal(dayNumber("1970-01-01"), 0);
  assert.equal(dayNumber("2026-12-24"), 20811);
  assert.equal(questionOfDay(ASKED, "2026-12-24")?.id, "q1");
  // Data sprzed 1970 roku i zapis, który datą nie jest, też dają pytanie z listy.
  assert.equal(questionOfDay(ASKED, "1969-12-31")?.id, "q3");
  assert.equal(questionOfDay(ASKED, "kiedyś")?.id, "q1");

  assert.equal(nextQuestion(ASKED, "q1")?.id, "q2");
  assert.equal(nextQuestion(ASKED, "q3")?.id, "q1");
  assert.equal(nextQuestion(ASKED, "nie-ma")?.id, "q1");
  assert.equal(nextQuestion([ASKED[0] as JournalQuestion], "q1")?.id, "q1");
  assert.equal(nextQuestion([], "q1"), null);
});

test("wpis z odpowiedzią zaczyna się od pytania jako cytatu i po tym cytacie daje się rozpoznać", () => {
  const question = ASKED[0]?.text ?? "";
  assert.equal(questionEntry(`  ${question}\n`), "> Co mnie dziś zaskoczyło?\n\n");
  assert.equal(questionLine(" Co \t mnie\n\ndziś?  "), "Co mnie dziś?");

  assert.deepEqual(leadingQuote("> Co mnie dziś zaskoczyło?\n\nDeszcz o świcie."), { quote: question, rest: "\nDeszcz o świcie." });
  assert.deepEqual(leadingQuote("\n\n  >Co mnie dziś\n> zaskoczyło?\nDeszcz."), { quote: question, rest: "Deszcz." });
  assert.deepEqual(leadingQuote("> Samo pytanie?"), { quote: "Samo pytanie?", rest: "" });
  assert.equal(leadingQuote("Deszcz o świcie.\n\n> Cytat niżej."), null);
  assert.equal(leadingQuote(""), null);
  assert.equal(leadingQuote("\n \n"), null);
  // Czytany jest tylko początek: bardzo długi wpis bez cytatu kończy się na pierwszym wierszu.
  const long = `${" ".repeat(200_000)}\n${"słowo ".repeat(200_000)}`;
  const started = cpuNow();
  assert.equal(leadingQuote(long), null);
  assert.equal(leadingQuote(`${"\n".repeat(200_000)}> Na końcu?`)?.quote, "Na końcu?");
  assert.ok(cpuNow() - started < 1000, "czytanie początku wpisu nie zależy od jego długości");

  const works = [
    entry({ id: "inny-dzien", date: "2026-12-23", text: questionEntry(question) }),
    entry({ id: "inne-pytanie", date: "2026-12-24", text: `${questionEntry("Co odkładam na później?")}Porządki.` }),
    entry({ id: "bez-cytatu", date: "2026-12-24", text: `${question}\n\nBez znaku cytatu to zwykły wpis.` }),
    entry({ id: "w-koszu", date: "2026-12-24", text: questionEntry(question), trashed: true, createdAt: "2026-12-24T05:00:00.000Z" }),
    entry({ id: "pozniejszy", date: "2026-12-24", text: `${questionEntry(question)}Druga odpowiedź.`, createdAt: "2026-12-24T09:00:00.000Z" }),
    entry({ id: "odpowiedz", date: "2026-12-24", text: `${questionEntry(question)}Deszcz o świcie.`, createdAt: "2026-12-24T07:00:00.000Z" }),
  ];
  assert.equal(answerTo(works, "2026-12-24", question)?.id, "odpowiedz");
  // Odstępy w pytaniu nie mają znaczenia, wielkość liter i znaki mają: to ma być to samo pytanie.
  assert.equal(answerTo(works, "2026-12-24", `  Co mnie  dziś zaskoczyło? `)?.id, "odpowiedz");
  assert.equal(answerTo(works, "2026-12-24", "co mnie dzis zaskoczylo?"), null);
  assert.equal(answerTo(works, "2026-12-25", question), null);
  assert.equal(answerTo(works, "2026-12-24", "Co odkładam na później?")?.id, "inne-pytanie");
  assert.equal(answerTo([], "2026-12-24", question), null);
});

test("pytanie na początku wpisu składa się do pliku jako cytat, a odpowiedź jako zwykły akapit", () => {
  const text = `${questionEntry("Co mnie dziś zaskoczyło?")}Deszcz o świcie.`;
  assert.deepEqual(parseBlocks(text).map((block) => block.type), ["quote", "paragraph"]);
  const source = { title: "Sennik", chapters: [{ title: "24 grudnia 2026", text }] };
  // Bez typografii składu, żeby test mówił o budowie pliku, a nie o twardych spacjach.
  const options = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false };
  assert.equal(compileMarkdown(source, options), "## 24 grudnia 2026\n\n> Co mnie dziś zaskoczyło?\n\nDeszcz o świcie.\n");
  assert.match(compileHtml(source, options), /<blockquote><p>Co mnie dziś zaskoczyło\?<\/p><\/blockquote>\s*<p>Deszcz o świcie\.<\/p>/);
});

test("przykładowe pytania mieszczą się w granicach dziennika i nie powtarzają się", () => {
  assert.ok(STARTER_QUESTIONS.length >= 5 && STARTER_QUESTIONS.length <= 10);
  assert.equal(new Set(STARTER_QUESTIONS.map((text) => placeKey(text))).size, STARTER_QUESTIONS.length);
  for (const text of STARTER_QUESTIONS) {
    assert.equal(questionLine(text), text);
    assert.ok(text.length <= MAX_QUESTION_TEXT && text.endsWith("?"), text);
  }
  const questions = STARTER_QUESTIONS.map((text, index) => ({ id: `s${index}`, text }));
  assert.equal(validate(emptyLibrary(), ev("shelf.set", { shelf: "Sennik", kind: "journal", questions }), true), null);
});

test("kopia biblioteki niesie pytania dziennika, a spis poprawiony ręcznie gubi tylko to, czego biblioteka nie przyjmie", () => {
  const lib = fold([
    ev("shelf.set", { shelf: "Sennik", kind: "journal", questions: ASKED }),
    ev("shelf.set", { shelf: "Teczka", kind: "collection" }),
  ]);
  const { files, manifest } = libraryFiles(lib, { exportedAt: "2026-12-24T12:00:00.000Z" });
  assert.deepEqual(manifest.shelves.find((shelf) => shelf.name === "Sennik")?.questions, ASKED);
  assert.equal("questions" in (manifest.shelves.find((shelf) => shelf.name === "Teczka") ?? {}), false);
  const read = parseManifest(files.find((file) => file.path === MANIFEST_NAME)?.content ?? "");
  assert.deepEqual(read?.shelves.find((shelf) => shelf.name === "Sennik")?.questions, ASKED);

  const edited = parseManifest(
    JSON.stringify({
      format: 1,
      shelves: [
        {
          name: "Sennik",
          kind: "journal",
          questions: [
            ASKED[0],
            { ...ASKED[1], id: "q1" },
            { id: "puste", text: "   " },
            { id: "za-dlugie", text: "x".repeat(MAX_QUESTION_TEXT + 1) },
            { id: "constructor", text: "Odziedziczone?" },
            "napis",
            { id: "q9", text: "  Dwa\nwiersze? " },
          ],
        },
        { name: "Zepsuty", kind: "journal", questions: "nie lista" },
      ],
    }),
  );
  assert.deepEqual(edited?.shelves[0]?.questions, [ASKED[0], { id: "q9", text: "Dwa wiersze?" }]);
  assert.equal("questions" in (edited?.shelves[1] ?? {}), false);
  assert.equal(validate(emptyLibrary(), ev("shelf.set", { shelf: "Sennik", kind: "journal", questions: edited?.shelves[0]?.questions ?? [] }), true), null);
});

test("listy dziennika wracają do autora: szablon osobno, pytania razem, a tego, co druga strona już ma, nie ma wcale", () => {
  const morning: EntryTemplate = { id: "t1", name: "Rano", text: "## Co mi się śniło\n\n" };
  const night: EntryTemplate = { id: "t2", name: "  Noc ", text: "\nGodzina i pierwsza myśl:\n\n" };
  const asked: JournalQuestion = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
  const mine = { templates: [morning, night], questions: [asked, { id: "q2", text: "  Czego nauczył\nmnie ten dzień? " }, { id: "q3", text: "Co odkładam na później?" }] };

  // Druga strona nie zna dziennika wcale: wraca wszystko, każdy szablon pod własnym tytułem, pytania jedną listą.
  assert.deepEqual(journalWritings("Sennik", mine, undefined), [
    { kind: "template", title: "Szablon wpisu „Rano” (dziennik „Sennik”)", text: "## Co mi się śniło", count: 1 },
    { kind: "template", title: "Szablon wpisu „Noc” (dziennik „Sennik”)", text: "Godzina i pierwsza myśl:", count: 1 },
    { kind: "questions", title: "Pytania dziennika „Sennik”", text: "- Co mnie dziś zaskoczyło?\n- Czego nauczył mnie ten dzień?\n- Co odkładam na później?", count: 3 },
  ]);

  // To, co druga strona ma w tej samej postaci, nie wraca; szablon o zmienionej treści wraca, o zmienionej nazwie nie.
  const theirs = { templates: [{ ...morning, name: "Poranek" }, { ...night, text: "Godzina:" }], questions: [asked, { id: "q3", text: "Co odkładam na później?" }] };
  assert.deepEqual(journalWritings("Sennik", mine, theirs), [
    { kind: "template", title: "Szablon wpisu „Noc” (dziennik „Sennik”)", text: "Godzina i pierwsza myśl:", count: 1 },
    { kind: "questions", title: "Pytania dziennika „Sennik”", text: "- Czego nauczył mnie ten dzień?", count: 1 },
  ]);
  // Pytanie zapisane na serwerze jednym wierszem to to samo pytanie, które autor wkleił w dwóch.
  assert.deepEqual(journalWritings("Sennik", mine, { templates: mine.templates, questions: mine.questions.map((item) => ({ ...item, text: questionLine(item.text) })) }), []);

  // Lista odrzucona przez serwer mogła mieć zły kształt: nic się na niej nie wywraca i nic z niej nie powstaje.
  const broken = { templates: [null, 7, "napis", { id: "t3", name: 5, text: "Bez nazwy" }, { id: "t4", name: "Pusty", text: "   " }, { id: "t5", name: "Bez treści" }], questions: [null, { id: "q4" }, { id: "q5", text: " \n " }, { id: "q6", text: 3 }] };
  assert.deepEqual(journalWritings("Sennik", broken, undefined), [{ kind: "template", title: "Szablon wpisu „” (dziennik „Sennik”)", text: "Bez nazwy", count: 1 }]);
  assert.deepEqual(journalWritings("Sennik", { templates: "nie lista", questions: {} }, undefined), []);
  assert.deepEqual(journalWritings("Sennik", {}, undefined), []);
});

test("listy dziennika: pytanie zmienione pod tym samym identyfikatorem wraca, a pozycja bez identyfikatora niczego nie psuje", () => {
  const first: JournalQuestion = { id: "q1", text: "Co mnie dziś zaskoczyło?" };
  // Ten sam identyfikator pod inną treścią to inne pytanie: druga strona go w tej postaci nie ma.
  assert.deepEqual(journalWritings("Sennik", { questions: [{ id: "q1", text: "Co mnie dziś ucieszyło?" }] }, { questions: [first] }), [
    { kind: "questions", title: "Pytania dziennika „Sennik”", text: "- Co mnie dziś ucieszyło?", count: 1 },
  ]);
  // Lista odrzucona za kształt: to, co da się przeczytać, wraca, i liczy się tylko to.
  assert.deepEqual(journalWritings("Sennik", { templates: "nie lista", questions: [null, 7, { id: "q", text: 5 }, { text: "Bez identyfikatora?" }, { id: "p", text: "   " }] }, undefined), [
    { kind: "questions", title: "Pytania dziennika „Sennik”", text: "- Bez identyfikatora?", count: 1 },
  ]);
  // Dwa dzienniki to dwie listy pytań, każda pod nazwą swojego dziennika i z własną liczbą pozycji.
  const both = [...journalWritings("Sennik", { questions: [first] }, undefined), ...journalWritings("Podróże", { questions: [first, { id: "q2", text: "Dokąd dziś?" }] }, undefined)];
  assert.deepEqual(both.map((writing) => [writing.title, writing.count]), [
    ["Pytania dziennika „Sennik”", 1],
    ["Pytania dziennika „Podróże”", 2],
  ]);
});

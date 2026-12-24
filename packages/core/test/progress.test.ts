// Krzywa postępu liczy dni w czasie lokalnym, jak statystyki; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  MAX_AHEAD_DAYS,
  apply,
  bookOutlook,
  bookProgress,
  countWords,
  daysApart,
  emptyLibrary,
  historyDays,
  manuscript,
  progressFrame,
  progressPeriods,
  progressRange,
  recentPace,
  shiftDay,
  validate,
  wordChanges,
  wordsOn,
  writingStats,
} from "../src/index.ts";

const BOOK = "Powieść";
let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at: string, device = "Komputer"): AnyDraftEvent {
  return { id: `pr${++n}`, at, device, type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, false), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

type Origin = "editor" | "import" | "capture" | "ai" | "move";
const words = (count: number) => Array.from({ length: count }, (_, i) => `słowo${i}`).join(" ");
const book = (at = "2026-01-01T08:00:00.000Z") => ev("shelf.set", { shelf: BOOK, kind: "book" }, at);
const created = (id: string, count: number, at: string, extra: { origin?: Origin; date?: string; shelf?: string; role?: "manuscript" | "note" | "cut" } = {}) =>
  ev("work.created", { workId: id, revisionId: `${id}-1`, title: id, shelf: extra.shelf ?? BOOK, date: extra.date ?? null, text: words(count), origin: extra.origin ?? "editor", ...(extra.role ? { role: extra.role } : {}) }, at);
let rev = 0;
const revised = (id: string, count: number, at: string, origin: "editor" | "restore" | "capture" | "ai" | "move" = "editor") =>
  ev("work.revised", { workId: id, revisionId: `${id}-r${++rev}`, baseRevisionId: null, text: words(count), origin }, at);
/** Południe czasu uniwersalnego podanego dnia: w Warszawie ten sam dzień. */
const at = (day: string, hour = 12) => `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const curve = (lib: Library, today: string) => bookProgress(lib, BOOK, today).points.map((point) => [point.day, point.words]);

/** Krzywa kończy się na dzisiejszej sumie rękopisu, a ślad każdego rozdziału daje jego liczbę słów. */
function holds(lib: Library, today: string): void {
  const progress = bookProgress(lib, BOOK, today);
  const chapters = manuscript(lib, BOOK).chapters;
  assert.equal(progress.total, chapters.reduce((sum, work) => sum + countWords(work.text), 0));
  assert.equal(progress.points.at(-1)?.words ?? 0, progress.total);
  assert.equal(progress.points.reduce((sum, point) => sum + point.change, 0), progress.total);
  assert.ok(progress.points.every((point) => point.change !== 0 && point.day <= today));
}

test("krzywa rośnie z każdym wpisem śladu, także z przywróconej wersji i z treści przeniesionej między rozdziałami", () => {
  const lib = fold([
    book(),
    created("a", 300, at("2026-03-02")),
    revised("a", 400, at("2026-03-03")),
    // podział: 150 słów odchodzi do nowego rozdziału, suma rękopisu stoi w miejscu
    created("b", 150, at("2026-03-04"), { origin: "move" }),
    revised("a", 250, at("2026-03-04"), "move"),
    // skreślenie, a po dwóch dniach przywrócona wersja sprzed skreślenia
    revised("b", 50, at("2026-03-05")),
    revised("b", 150, at("2026-03-07"), "restore"),
    // poprawka Claude przyjęta w edytorze i dopisek z zapisku
    revised("a", 255, at("2026-03-08"), "ai"),
    revised("a", 275, at("2026-03-09"), "capture"),
  ]);
  assert.deepEqual(curve(lib, "2026-03-10"), [
    ["2026-03-02", 300],
    ["2026-03-03", 400],
    ["2026-03-05", 300],
    ["2026-03-07", 400],
    ["2026-03-08", 405],
    ["2026-03-09", 425],
  ]);
  holds(lib, "2026-03-10");
  // Statystyki pisania tych samych dni liczą mniej: podział i przywrócenie nie są pisaniem.
  assert.equal(writingStats(lib, { from: "2026-03-01", to: "2026-03-10" }).total, 425);
  assert.equal(writingStats(lib, { from: "2026-03-07", to: "2026-03-07" }).total, 0);
  // Ślad każdego rozdziału z osobna daje jego dzisiejszą liczbę słów.
  const { byWork } = wordChanges(lib, new Set(["a", "b"]));
  assert.deepEqual([byWork.get("a"), byWork.get("b")], [275, 150]);
});

test("liczą się rozdziały, które dziś tworzą rękopis: nowy wnosi całą swoją przeszłość, odłożony ją zabiera", () => {
  const start = fold([
    book(),
    created("a", 100, at("2026-03-02")),
    created("notatka", 500, at("2026-03-02"), { role: "note" }),
    created("stary", 80, at("2026-02-10"), { role: "cut" }),
    revised("stary", 120, at("2026-02-12")),
    created("obcy", 900, at("2026-03-03"), { shelf: "Teczka" }),
    created("kosz", 40, at("2026-03-04")),
    ev("work.trashed", { workId: "kosz" }, at("2026-03-05")),
  ]);
  assert.deepEqual(curve(start, "2026-03-10"), [["2026-03-02", 100]]);
  holds(start, "2026-03-10");

  // Odłożony fragment wraca do rękopisu: krzywa zaczyna się teraz w lutym.
  const back = fold([ev("work.updated", { workId: "stary", role: "manuscript" }, at("2026-03-09"))], start);
  assert.deepEqual(curve(back, "2026-03-10"), [
    ["2026-02-10", 80],
    ["2026-02-12", 120],
    ["2026-03-02", 220],
  ]);
  holds(back, "2026-03-10");

  // Tekst z innego zbioru przeniesiony do książki i rozdział wyjęty z kosza też wnoszą swoją historię.
  const more = fold([ev("work.updated", { workId: "obcy", shelf: BOOK }, at("2026-03-09")), ev("work.untrashed", { workId: "kosz" }, at("2026-03-09"))], back);
  assert.equal(bookProgress(more, BOOK, "2026-03-10").total, 1160);
  assert.equal(wordsOn(bookProgress(more, BOOK, "2026-03-10"), "2026-03-03"), 1120);
  holds(more, "2026-03-10");

  // Rozdział przeniesiony do notatek zabiera swoją historię z krzywej.
  const less = fold([ev("work.updated", { workId: "a", role: "note" }, at("2026-03-09"))], back);
  assert.deepEqual(curve(less, "2026-03-10"), [
    ["2026-02-10", 80],
    ["2026-02-12", 120],
  ]);
  holds(less, "2026-03-10");
});

test("rozdział założony z odpowiedzi Claude nie ma śladu po pierwszych słowach: stają w dniu, w którym powstał", () => {
  const lib = fold([
    book(),
    created("a", 100, at("2026-03-02")),
    created("zachowana", 300, at("2026-03-03"), { origin: "ai" }),
    revised("zachowana", 320, at("2026-03-05")),
  ]);
  assert.equal(wordChanges(lib, new Set(["zachowana"])).byWork.get("zachowana"), 20);
  assert.deepEqual(curve(lib, "2026-03-10"), [
    ["2026-03-02", 100],
    ["2026-03-03", 400],
    ["2026-03-05", 420],
  ]);
  holds(lib, "2026-03-10");
});

test("dzień jest lokalny, import i zapisek stoją pod własną datą tekstu, a nic nie stoi po dzisiejszym dniu", () => {
  const lib = fold([
    book("2020-01-01T08:00:00.000Z"),
    // 23:30 czasu uniwersalnego to w Warszawie już następny dzień
    created("nocny", 10, "2026-03-02T23:30:00.000Z"),
    // rozdziały wgrane hurtem jednego dnia: pod własnymi datami, a bez daty w dniu wgrania
    created("dawny", 200, at("2026-03-04"), { origin: "import", date: "2019-05-06" }),
    created("bezdaty", 70, at("2026-03-04"), { origin: "import" }),
    // dopisek z kartki pod datą wpisu, poprawka w edytorze w dniu, w którym ją zrobiono
    revised("dawny", 230, at("2026-03-06"), "capture"),
    revised("dawny", 235, at("2026-03-06")),
    // tekst z datą z przyszłości: jego słowa już dziś są w rękopisie
    created("jutro", 30, at("2026-03-07"), { origin: "import", date: "2031-01-01" }),
  ]);
  assert.deepEqual(curve(lib, "2026-03-10"), [
    ["2019-05-06", 230],
    ["2026-03-03", 240],
    ["2026-03-04", 310],
    ["2026-03-06", 315],
    ["2026-03-10", 345],
  ]);
  holds(lib, "2026-03-10");
  // Zmiana daty tekstu przenosi jego wgrane słowa, tak jak w statystykach.
  const moved = fold([ev("work.updated", { workId: "dawny", date: "2019-05-07" }, at("2026-03-08"))], lib);
  assert.equal(curve(moved, "2026-03-10")[0]?.[0], "2019-05-07");
  // Zdarzenie z zegara przestawionego do przodu też nie wychodzi poza dziś.
  const ahead = fold([revised("nocny", 25, at("2026-04-01"))], lib);
  assert.deepEqual(curve(ahead, "2026-03-10").at(-1), ["2026-03-10", 360]);
  holds(ahead, "2026-03-10");
});

test("zakres: cała krótka historia, a z rozdziałów wgranych pod datami sprzed lat tylko ostatni rok albo miesiąc", () => {
  const today = "2026-12-24";
  const empty = bookProgress(fold([book()]), BOOK, today);
  assert.deepEqual(progressRange(empty, today), { from: "2026-12-23", earlier: false });
  assert.equal(historyDays(empty, today), 0);

  // Jeden dzień historii: oś zaczyna się wczoraj, więc widać, że rękopis ruszył z zera.
  const oneDay = bookProgress(fold([book(), created("a", 400, at(today, 9))]), BOOK, today);
  assert.deepEqual(progressRange(oneDay, today), { from: "2026-12-23", earlier: false });
  assert.equal(historyDays(oneDay, today), 1);
  const frame = progressFrame(oneDay, bookOutlook(oneDay, { words: 1000, deadline: null }, today), "2026-12-23", today);
  assert.deepEqual(frame.line, [
    { x: 0, words: 0 },
    { x: 1, words: 400 },
  ]);

  // Pół roku pisania: cała historia, bez przełącznika.
  const halfYear = bookProgress(fold([book(), created("a", 100, at("2026-06-10")), revised("a", 300, at("2026-12-01"))]), BOOK, today);
  assert.deepEqual(progressRange(halfYear, today), { from: "2026-06-09", earlier: false });
  assert.deepEqual(progressRange(halfYear, today, true), { from: "2026-06-09", earlier: false });

  // Rozdziały wgrane pod datami sprzed lat, potem pisanie od października: oś zaczyna się dzień przed pierwszą zmianą z ostatniego roku.
  const imported = fold([
    book("2015-01-01T08:00:00.000Z"),
    created("r1", 5000, at("2026-10-01"), { origin: "import", date: "2016-03-01" }),
    created("r2", 7000, at("2026-10-01"), { origin: "import", date: "2019-11-20" }),
    revised("r2", 7400, at("2026-10-05")),
  ]);
  const old = bookProgress(imported, BOOK, today);
  assert.deepEqual(progressRange(old, today), { from: "2026-10-04", earlier: true });
  assert.deepEqual(progressRange(old, today, true), { from: "2016-02-29", earlier: false });
  assert.equal(wordsOn(old, "2026-10-04"), 12_000);
  // Krzywa w zakresie zaczyna się z poziomu sprzed zakresu, nie od zera.
  assert.deepEqual(progressFrame(old, bookOutlook(old, { words: 20_000, deadline: null }, today), "2026-10-04", today).line, [
    { x: 0, words: 12_000 },
    { x: 1, words: 12_400 },
    { x: 81, words: 12_400 },
  ]);

  // Nic się nie zmieniło od lat: ostatnie trzydzieści dni płaskiej linii, reszta pod przełącznikiem.
  const still = bookProgress(fold([book("2015-01-01T08:00:00.000Z"), created("r1", 5000, at("2026-10-01"), { origin: "import", date: "2016-03-01" })]), BOOK, today);
  assert.deepEqual(progressRange(still, today), { from: "2026-11-24", earlier: true });
  // Zmiana sprzed tygodnia w starej książce: i tak widać co najmniej trzydzieści dni.
  const lately = bookProgress(fold([revised("r1", 5100, at("2026-12-17"))], imported), BOOK, today);
  assert.deepEqual(progressRange(lately, today), { from: "2026-10-04", earlier: true });
  const onlyLately = bookProgress(fold([book("2015-01-01T08:00:00.000Z"), created("r1", 5000, at("2026-10-01"), { origin: "import", date: "2016-03-01" }), revised("r1", 5100, at("2026-12-17"))]), BOOK, today);
  assert.deepEqual(progressRange(onlyLately, today), { from: "2026-11-24", earlier: true });

  // Tekst z datą sprzed roku 1000 (literówka w roku): cała historia sięga najwyżej sto lat wstecz.
  const typo = bookProgress(fold([book("2015-01-01T08:00:00.000Z"), created("r1", 50, at("2026-10-01"), { origin: "import", date: "0202-03-01" })]), BOOK, today);
  assert.equal(typo.points[0]?.day, "0202-03-01");
  assert.equal(daysApart(progressRange(typo, today, true).from, today), 36_599);
  assert.equal(progressFrame(typo, bookOutlook(typo, { words: 100, deadline: null }, today), progressRange(typo, today, true).from, today).line[0]?.words, 50);
});

/** Rękopis, który rośnie o podaną liczbę słów w kolejnych dniach kończących się dziś. */
function grown(today: string, daily: number[]): Library {
  const first = shiftDay(today, 1 - daily.length);
  let total = 0;
  const events: AnyDraftEvent[] = [book("2020-01-01T08:00:00.000Z")];
  daily.forEach((change, index) => {
    total += change;
    const day = shiftDay(first, index);
    if (index === 0) events.push(created("a", total, at(day)));
    else if (change !== 0) events.push(revised("a", total, at(day)));
  });
  return fold(events);
}

test("tempo: ostatnie czternaście dni kalendarzowych, krótsze okno przy krótkiej historii, a poniżej trzech dni żadne", () => {
  const today = "2026-12-24";
  // dwadzieścia dni: 1000 słów pierwszego dnia, potem po 50 dziennie z trzema dniami przerwy
  const daily = [1000, 50, 50, 50, 50, 50, 50, 50, 50, 50, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50];
  const steady = bookProgress(grown(today, daily), BOOK, today);
  assert.equal(steady.total, 1800);
  assert.deepEqual(recentPace(steady, today), { days: 14, change: 550, perDay: 550 / 14 });

  // pięć dni historii: okno ma pięć dni i obejmuje pierwszy z nich
  const short = bookProgress(grown(today, [200, 0, 100, 0, 50]), BOOK, today);
  assert.deepEqual(recentPace(short, today), { days: 5, change: 350, perDay: 70 });
  assert.equal(recentPace(bookProgress(grown(today, [200, 50, 50]), BOOK, today), today)?.days, 3);
  // dwa dni i jeden dzień: za wcześnie na tempo
  assert.equal(recentPace(bookProgress(grown(today, [200, 50]), BOOK, today), today), null);
  assert.equal(recentPace(bookProgress(grown(today, [200]), BOOK, today), today), null);
  assert.equal(recentPace(bookProgress(fold([book()]), BOOK, today), today), null);

  // rękopis, który w oknie się skrócił, i taki, który stoi
  const cut = bookProgress(grown(today, [3000, ...Array.from({ length: 18 }, () => 0), -400]), BOOK, today);
  assert.deepEqual(recentPace(cut, today), { days: 14, change: -400, perDay: -400 / 14 });
  const idle = bookProgress(grown(today, [3000, ...Array.from({ length: 19 }, () => 0)]), BOOK, today);
  assert.deepEqual(recentPace(idle, today), { days: 14, change: 0, perDay: 0 });
});

test("widoki na cel: bez terminu, z terminem przed nami, dziś i wczoraj, po osiągnięciu celu i przy rękopisie, który się skraca", () => {
  const today = "2026-12-24";
  // 14 dni po 100 słów, wcześniej 600: razem 2000, tempo 100 dziennie
  const lib = grown(today, [600, ...Array.from({ length: 14 }, () => 100)]);
  const progress = bookProgress(lib, BOOK, today);
  assert.equal(progress.total, 2000);

  const open = bookOutlook(progress, { words: 5000, deadline: null }, today);
  assert.deepEqual(
    { remaining: open.remaining, over: open.over, deadline: open.deadline, history: open.history, pace: open.pace?.perDay, forecast: open.forecast },
    { remaining: 3000, over: 0, deadline: null, history: 15, pace: 100, forecast: { days: 30, day: "2027-01-23", afterDeadline: null } },
  );

  // termin za 20 dni (21 razem z dzisiejszym): 143 słowa dziennie, a w obecnym tempie cel dziesięć dni po terminie
  const due = bookOutlook(progress, { words: 5000, deadline: "2027-01-13" }, today);
  assert.deepEqual(due.deadline, { day: "2027-01-13", daysLeft: 21, perDay: 143 });
  assert.deepEqual(due.forecast, { days: 30, day: "2027-01-23", afterDeadline: 10 });
  // w dniu terminu i przed terminem
  assert.equal(bookOutlook(progress, { words: 5000, deadline: "2027-01-23" }, today).forecast?.afterDeadline, 0);
  assert.equal(bookOutlook(progress, { words: 5000, deadline: "2027-03-01" }, today).forecast?.afterDeadline, -37);

  // termin dziś: jeden dzień, cała reszta na dziś; termin wczoraj: minął
  assert.deepEqual(bookOutlook(progress, { words: 5000, deadline: today }, today).deadline, { day: today, daysLeft: 1, perDay: 3000 });
  const late = bookOutlook(progress, { words: 5000, deadline: "2026-12-23" }, today);
  assert.deepEqual(late.deadline, { day: "2026-12-23", daysLeft: 0, perDay: null });
  assert.equal(late.forecast?.afterDeadline, 31);

  // cel osiągnięty i przekroczony: nic nie brakuje, prognozy nie ma
  const done = bookOutlook(progress, { words: 1500, deadline: "2027-01-13" }, today);
  assert.deepEqual({ remaining: done.remaining, over: done.over, forecast: done.forecast, perDay: done.deadline?.perDay }, { remaining: 0, over: 500, forecast: null, perDay: null });
  assert.equal(bookOutlook(progress, { words: 2000, deadline: null }, today).over, 0);

  // rękopis, który się skrócił albo stoi: prognozy nie ma
  const cut = bookProgress(grown(today, [3000, ...Array.from({ length: 18 }, () => 0), -400]), BOOK, today);
  assert.equal(bookOutlook(cut, { words: 5000, deadline: null }, today).forecast, null);
  // słowo na dwa tygodnie przy wielkim celu: dzień prognozy leży poza horyzontem
  const crawl = bookProgress(grown(today, [100, ...Array.from({ length: 19 }, () => 0), 1]), BOOK, today);
  const far = bookOutlook(crawl, { words: 1_000_000, deadline: null }, today);
  assert.equal(far.forecast?.day, null);
  assert.ok((far.forecast?.days ?? 0) > 10_000_000);
  // za krótka historia: nie ma tempa ani prognozy
  const fresh = bookOutlook(bookProgress(grown(today, [400]), BOOK, today), { words: 5000, deadline: "2027-01-13" }, today);
  assert.deepEqual({ pace: fresh.pace, forecast: fresh.forecast, history: fresh.history, perDay: fresh.deadline?.perDay }, { pace: null, forecast: null, history: 1, perDay: 220 });
});

test("oś wykresu: kończy się na terminie, a bez niego na dniu z prognozy; linie zaczynają się od dzisiejszej sumy", () => {
  const today = "2026-12-24";
  const progress = bookProgress(grown(today, [600, ...Array.from({ length: 14 }, () => 100)]), BOOK, today);
  const from = progressRange(progress, today).from;
  assert.equal(from, "2026-12-09");
  const frame = (goal: { words: number; deadline: string | null }) => progressFrame(progress, bookOutlook(progress, goal, today), from, today);

  // termin za 20 dni, prognoza dochodzi do celu dziesięć dni po nim: obie linie kończą się w dniu terminu
  const due = frame({ words: 5000, deadline: "2027-01-13" });
  assert.deepEqual({ from: due.from, to: due.to, past: due.past, ahead: due.ahead, deadline: due.deadline, peak: due.peak }, { from: "2026-12-09", to: "2027-01-13", past: 15, ahead: 20, deadline: 20, peak: 5000 });
  assert.deepEqual(due.needed, { ahead: 20, words: 5000 });
  assert.deepEqual(due.projected, { ahead: 20, words: 4000, reaches: false });
  assert.deepEqual(due.line.at(0), { x: 0, words: 0 });
  assert.deepEqual(due.line.at(-1), { x: 15, words: 2000 });

  // termin daleko: prognoza dochodzi do celu przed nim i tam się kończy
  const easy = frame({ words: 5000, deadline: "2027-03-01" });
  assert.deepEqual({ to: easy.to, ahead: easy.ahead, deadline: easy.deadline }, { to: "2027-03-01", ahead: 67, deadline: 67 });
  assert.deepEqual(easy.projected, { ahead: 30, words: 5000, reaches: true });

  // bez terminu: oś sięga do dnia z prognozy
  const open = frame({ words: 5000, deadline: null });
  assert.deepEqual({ to: open.to, ahead: open.ahead, deadline: open.deadline, needed: open.needed }, { to: "2027-01-23", ahead: 30, deadline: null, needed: null });
  assert.deepEqual(open.projected, { ahead: 30, words: 5000, reaches: true });
  // …ale nie dalej niż sześćdziesiąt dni albo dwa razy tyle, ile widać przeszłości
  const distant = frame({ words: 50_000, deadline: null });
  assert.deepEqual({ ahead: distant.ahead, projected: distant.projected }, { ahead: 60, projected: { ahead: 60, words: 8000, reaches: false } });

  // termin dziś: znacznik stoi na dzisiejszym dniu, potrzebnego tempa nie ma czym narysować
  const now = frame({ words: 5000, deadline: today });
  assert.deepEqual({ deadline: now.deadline, needed: now.needed, ahead: now.ahead }, { deadline: 0, needed: null, ahead: 30 });
  // termin wczoraj i termin sprzed początku osi
  assert.equal(frame({ words: 5000, deadline: "2026-12-23" }).deadline, -1);
  assert.equal(frame({ words: 5000, deadline: "2026-11-01" }).deadline, null);

  // cel osiągnięty: oś kończy się dziś, żadnej linii w przyszłość, a szczyt to rękopis, nie cel
  const done = frame({ words: 1500, deadline: "2027-01-13" });
  assert.deepEqual({ to: done.to, ahead: done.ahead, needed: done.needed, projected: done.projected, deadline: done.deadline, peak: done.peak }, { to: today, ahead: 0, needed: null, projected: null, deadline: null, peak: 2000 });

  // termin za sto lat: oś sięga pięć lat, linia potrzebnego tempa kończy się na krawędzi poniżej celu
  const century = frame({ words: 5000, deadline: "2126-12-24" });
  assert.equal(century.ahead, MAX_AHEAD_DAYS);
  assert.equal(century.deadline, null);
  assert.ok((century.needed?.words ?? 0) > 2000 && (century.needed?.words ?? 0) < 2200);

  // rękopis, który urósł ponad cel i się skrócił: szczyt krzywej wyznacza skalę
  const cut = bookProgress(grown(today, [3000, ...Array.from({ length: 18 }, () => 0), -400]), BOOK, today);
  const shrunk = progressFrame(cut, bookOutlook(cut, { words: 2800, deadline: null }, today), progressRange(cut, today).from, today);
  assert.deepEqual({ peak: shrunk.peak, ahead: shrunk.ahead, last: shrunk.line.at(-1) }, { peak: 3000, ahead: 0, last: { x: 20, words: 2600 } });
});

test("liczby pod wykresem: dni, tygodnie od poniedziałku, miesiące i lata, zawsze z dzisiejszą sumą na końcu", () => {
  const today = "2026-12-24";
  const check = (progress: ReturnType<typeof bookProgress>, from: string) => {
    const table = progressPeriods(progress, from, today);
    assert.equal(table.periods.at(-1)?.words, progress.total);
    assert.equal(table.periods.at(-1)?.to, today);
    assert.equal(table.periods[0]?.from, shiftDay(from, 1));
    assert.equal(table.periods.reduce((sum, period) => sum + period.change, 0), progress.total - wordsOn(progress, from));
    return table;
  };
  const week = bookProgress(grown(today, [200, 0, 100, 0, 50]), BOOK, today);
  const days = check(week, progressRange(week, today).from);
  assert.equal(days.unit, "day");
  assert.deepEqual(days.periods.map((period) => [period.from, period.to, period.change, period.words]), [
    ["2026-12-20", "2026-12-20", 200, 200],
    ["2026-12-21", "2026-12-21", 0, 200],
    ["2026-12-22", "2026-12-22", 100, 300],
    ["2026-12-23", "2026-12-23", 0, 300],
    ["2026-12-24", "2026-12-24", 50, 350],
  ]);

  const month = bookProgress(grown(today, Array.from({ length: 40 }, () => 10)), BOOK, today);
  const weeks = check(month, progressRange(month, today).from);
  assert.equal(weeks.unit, "week");
  // 15 listopada 2026 to niedziela: pierwszy tydzień ma jeden dzień, ostatni kończy się dziś, w czwartek
  assert.deepEqual(weeks.periods.map((period) => [period.from, period.to, period.change]), [
    ["2026-11-15", "2026-11-15", 10],
    ["2026-11-16", "2026-11-22", 70],
    ["2026-11-23", "2026-11-29", 70],
    ["2026-11-30", "2026-12-06", 70],
    ["2026-12-07", "2026-12-13", 70],
    ["2026-12-14", "2026-12-20", 70],
    ["2026-12-21", "2026-12-24", 40],
  ]);

  const year = bookProgress(fold([book("2020-01-01T08:00:00.000Z"), created("a", 100, at("2026-01-31")), revised("a", 400, at("2026-02-28")), revised("a", 450, at("2026-12-01"))]), BOOK, today);
  const months = check(year, progressRange(year, today).from);
  assert.equal(months.unit, "month");
  assert.deepEqual(months.periods.slice(0, 3).map((period) => [period.from, period.to, period.change, period.words]), [
    ["2026-01-31", "2026-01-31", 100, 100],
    ["2026-02-01", "2026-02-28", 300, 400],
    ["2026-03-01", "2026-03-31", 0, 400],
  ]);
  assert.equal(months.periods.length, 12);

  const long = bookProgress(fold([book("2015-01-01T08:00:00.000Z"), created("a", 100, at("2026-10-01"), { origin: "import", date: "2016-03-01" }), revised("a", 400, at("2026-10-05"))]), BOOK, today);
  const years = check(long, progressRange(long, today, true).from);
  assert.equal(years.unit, "year");
  assert.deepEqual(years.periods.map((period) => [period.from.slice(0, 4), period.change]), [["2016", 100], ["2017", 0], ["2018", 0], ["2019", 0], ["2020", 0], ["2021", 0], ["2022", 0], ["2023", 0], ["2024", 0], ["2025", 0], ["2026", 300]]);
  assert.equal(years.periods[0]?.from, "2016-03-01");
});

test("luty w roku przestępnym i zmiana czasu nie gubią dnia", () => {
  assert.equal(daysApart("2024-02-28", "2024-03-01"), 2);
  assert.equal(daysApart("2026-03-28", "2026-03-30"), 2);
  assert.equal(daysApart("2026-10-24", "2026-10-26"), 2);
  assert.equal(daysApart("2026-12-24", "2026-12-23"), -1);
  const progress = bookProgress(fold([book("2020-01-01T08:00:00.000Z"), created("a", 10, at("2024-01-15")), revised("a", 30, at("2024-02-29")), revised("a", 60, at("2024-03-31"))]), BOOK, "2024-04-02");
  const table = progressPeriods(progress, "2024-01-14", "2024-04-02");
  assert.equal(table.unit, "week");
  assert.equal(table.periods.find((period) => period.from <= "2024-02-29" && period.to >= "2024-02-29")?.change, 20);
  const months = progressPeriods(progress, "2023-11-30", "2024-04-02");
  assert.deepEqual(months.periods.map((period) => [period.from, period.to]), [
    ["2023-12-01", "2023-12-31"],
    ["2024-01-01", "2024-01-31"],
    ["2024-02-01", "2024-02-29"],
    ["2024-03-01", "2024-03-31"],
    ["2024-04-01", "2024-04-02"],
  ]);
});

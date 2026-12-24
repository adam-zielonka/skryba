import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type CardView,
  type Library,
  MAX_ALIAS,
  MAX_ALIASES,
  apply,
  boundedAliases,
  cardKindOf,
  cardName,
  castOf,
  emptyLibrary,
  entryOf,
  isBlankWork,
  manuscript,
  namesOf,
  validate,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-20T10:00:00.000Z"): AnyDraftEvent {
  return { id: `k${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

/** Zdarzenie o dowolnym kształcie: tak, jak mogłoby przyjść z zepsutej albo cudzej przeglądarki. */
function raw(type: string, payload: unknown): AnyDraftEvent {
  return { id: `k${++n}`, at: "2026-12-20T10:00:00.000Z", device: "test", type, payload } as unknown as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const BOOK = "Kantor";
const book = () => ev("shelf.set", { shelf: BOOK, kind: "book" });
let minute = 0;
/** Rozdziały powstają w kolejnych minutach, więc bez konspektu stoją w kolejności dopisywania. */
const stamp = () => `2026-12-20T10:${String(minute++ % 60).padStart(2, "0")}:${String(Math.floor(minute / 60) % 60).padStart(2, "0")}.000Z`;
const chapter = (id: string, text: string, title = `Rozdział ${id}`) => ev("work.created", { workId: id, revisionId: `${id}-r1`, title, shelf: BOOK, date: null, text, origin: "editor" }, stamp());
const card = (id: string, title: string, kind: "character" | "place" = "character", aliases?: string[], text = "") =>
  ev("work.created", { workId: id, revisionId: `${id}-r1`, title, shelf: BOOK, date: null, text, origin: "editor", role: "note", card: kind, ...(aliases ? { aliases } : {}) }, stamp());

const cast = (lib: Library) => castOf(manuscript(lib, BOOK));
const all = (lib: Library) => [...cast(lib).characters, ...cast(lib).places];
const find = (lib: Library, id: string): CardView => {
  const view = all(lib).find((entry) => entry.work.id === id);
  assert.ok(view, `karta ${id} powinna być w książce`);
  return view;
};
/** Ile miejsc ma karta o tej nazwie w jednym rozdziale o tej treści. */
function count(name: string, text: string, aliases?: string[]): number {
  return find(fold([book(), card("c", name, "character", aliases), chapter("r", text)]), "c").total;
}

test("karta to notatka książki z rodzajem i innymi nazwami; stare zdarzenia składają się jak dotąd", () => {
  let lib = fold([book(), card("lena", "Lena", "character", ["  kasjerka ", "Lena  Mroz", "kasjerka", ""]), card("kantor", "Kantor", "place"), chapter("r1", "Treść.")]);
  assert.equal(entryOf(lib.works, "lena")?.card, "character");
  assert.deepEqual(entryOf(lib.works, "lena")?.aliases, ["kasjerka", "Lena Mroz"], "bez zbędnych odstępów, pustych i powtórzeń");
  assert.equal(entryOf(lib.works, "kantor")?.card, "place");
  assert.equal("aliases" in (entryOf(lib.works, "kantor") ?? {}), false);
  assert.equal("card" in (entryOf(lib.works, "r1") ?? {}), false, "rozdział bez nowych pól wygląda jak przed zmianą");

  // Zwykła notatka staje się kartą i z powrotem; inne nazwy czekają przy tekście.
  lib = fold([ev("work.created", { workId: "n", revisionId: "n-r1", title: "Witold", shelf: BOOK, date: null, text: "", origin: "editor", role: "note" })], lib);
  assert.equal(cardKindOf(entryOf(lib.works, "n") ?? {}), undefined);
  lib = fold([ev("work.updated", { workId: "n", card: "character", aliases: ["pan Witold"] })], lib);
  assert.equal(cardKindOf(entryOf(lib.works, "n") ?? {}), "character");
  lib = fold([ev("work.updated", { workId: "n", card: null })], lib);
  assert.equal(entryOf(lib.works, "n")?.card, undefined);
  assert.deepEqual(entryOf(lib.works, "n")?.aliases, ["pan Witold"]);
  assert.deepEqual(cast(lib).notes.map((work) => work.id), ["n"], "karta zamieniona z powrotem jest zwykłą notatką");
  lib = fold([ev("work.updated", { workId: "n", aliases: [] })], lib);
  assert.equal(entryOf(lib.works, "n")?.aliases, undefined, "pusta lista usuwa inne nazwy");

  // Rodzaj karty zostaje przy tekście, ale kartą jest tylko notatka.
  lib = fold([ev("work.updated", { workId: "lena", role: "cut" })], lib);
  assert.equal(entryOf(lib.works, "lena")?.card, "character");
  assert.equal(cardKindOf(entryOf(lib.works, "lena") ?? {}), undefined);
  assert.deepEqual(cast(lib).characters, []);
  lib = fold([ev("work.updated", { workId: "lena", role: "note" })], lib);
  assert.deepEqual(cast(lib).characters.map((view) => view.work.id), ["lena"], "wraca jako karta, gdy znów jest notatką");
});

test("dziennik odrzuca tylko kartę złą samą w sobie", () => {
  const lib = fold([book(), card("lena", "Lena")]);
  const created = (extra: Record<string, unknown>) => raw("work.created", { workId: "x", revisionId: "x-r1", title: "X", shelf: BOOK, date: null, text: "", origin: "editor", role: "note", ...extra });
  const updated = (extra: Record<string, unknown>) => raw("work.updated", { workId: "lena", ...extra });

  assert.equal(validate(lib, created({ card: "animal" }), true), "Nieznany rodzaj karty.");
  assert.equal(validate(lib, created({ card: null }), true), "Nieznany rodzaj karty.", "nowy tekst nie ma czego zdejmować");
  assert.equal(validate(lib, updated({ card: "animal" }), true), "Nieznany rodzaj karty.");
  assert.equal(validate(lib, updated({ card: 7 }), true), "Nieznany rodzaj karty.");
  assert.equal(validate(lib, updated({ card: null }), true), null);
  assert.equal(validate(lib, updated({ card: "place" }), true), null);

  const full = Array.from({ length: MAX_ALIASES }, (_, index) => `${"n".repeat(MAX_ALIAS - 2)}${String(index).padStart(2, "0")}`);
  assert.equal(validate(lib, updated({ aliases: full }), true), null, "lista na granicy przechodzi");
  assert.deepEqual(entryOf(apply(lib, updated({ aliases: full })).works, "lena")?.aliases, full);
  assert.equal(validate(lib, created({ aliases: full }), true), null);
  for (const bad of [[...full, "jeszcze jedna"], ["n".repeat(MAX_ALIAS + 1)], "Lena", [7], [null], { 0: "Lena" }, null]) {
    assert.match(validate(lib, updated({ aliases: bad }), true) ?? "", /^Inne nazwy: najwyżej 20, każda do 100 znaków\.$/);
    assert.match(validate(lib, created({ aliases: bad }), true) ?? "", /^Inne nazwy/);
  }
  // Kartą może zostać każdy tekst: to, gdzie leży, zmienia się niezależnie i na innym urządzeniu.
  assert.equal(validate(fold([chapter("r1", "Treść.")], lib), raw("work.updated", { workId: "r1", card: "place" }), true), null);
});

test("pusta karta jest tak samo pusta jak pusta notatka, ale inne nazwy to już coś wpisanego", () => {
  const empty = { title: "", text: "", revisionCount: 1, tags: [] };
  assert.equal(isBlankWork({ ...empty, card: "character" } as Parameters<typeof isBlankWork>[0]), true, "rodzaj karty to miejsce w książce, nie treść");
  assert.equal(isBlankWork({ ...empty, aliases: ["Lena"] }), false);
  assert.equal(isBlankWork({ ...empty, aliases: [] }), true);

  let lib = fold([book(), card("pusta", ""), card("nazwana", "", "character", ["Lena"])]);
  lib = fold([ev("work.trashed", { workId: "pusta", ifBlank: true }), ev("work.trashed", { workId: "nazwana", ifBlank: true })], lib);
  assert.equal(entryOf(lib.works, "pusta")?.trashed, true, "opuszczona pusta karta trafia do kosza jak każdy pusty tekst");
  assert.equal(entryOf(lib.works, "nazwana")?.trashed, false, "karta z inną nazwą zostaje");
});

test("nazwa z tytułu kończy się na dopowiedzeniu, a inne nazwy dochodzą do niej", () => {
  assert.equal(cardName("Witold, klient kantoru"), "Witold");
  assert.equal(cardName("Lena (kasjerka)"), "Lena");
  assert.equal(cardName("Stare  Miasto – dzielnica"), "Stare Miasto");
  assert.equal(cardName("Jan Nowak-Kowalski - lekarz"), "Jan Nowak-Kowalski", "łącznik w nazwisku zostaje, myślnik z odstępem kończy nazwę");
  assert.equal(cardName("  "), "");
  assert.equal(cardName("(bez nazwy)"), "");
  assert.deepEqual(namesOf({ title: "Witold, klient", aliases: ["Kowalski", "Witold", "pan Kowalski"] }), ["Witold", "Kowalski", "pan Kowalski"]);
  assert.deepEqual(namesOf({ title: "" }), []);
  assert.deepEqual(boundedAliases([" a ", "a", "b".repeat(MAX_ALIAS + 20), ...Array.from({ length: 30 }, (_, index) => `n${index}`)]).length, MAX_ALIASES);
  assert.equal(boundedAliases(["b".repeat(MAX_ALIAS + 20)])[0]?.length, MAX_ALIAS);
});

test("karta pokazuje rozdziały, w których pada jej nazwa, także w odmianie", () => {
  const lib = fold([
    book(),
    card("witold", "Witold"),
    card("lena", "Lena"),
    chapter("r1", "Kantor otwierano o siódmej. Lena wywiesiła tabliczkę."),
    chapter("r2", "Witold sprzedawał wtorki. Lena spojrzała na Witolda i podała Witoldowi kwit. – Witoldzie – powiedziała."),
    chapter("r3", "Nikogo nie było."),
    chapter("r4", "O Lenie mówiono różnie. Z Leną nikt nie rozmawiał, Lenę omijano, a Leny to nie obchodziło."),
  ]);
  const witold = find(lib, "witold");
  assert.deepEqual(
    witold.chapters.map((entry) => [entry.work.id, entry.number, entry.count]),
    [["r2", 2, 4]],
  );
  assert.equal(witold.total, 4);
  assert.equal(witold.chapters[0]?.at, 0, "pierwsze miejsce to początek rozdziału");
  const lena = find(lib, "lena");
  assert.deepEqual(
    lena.chapters.map((entry) => [entry.number, entry.count]),
    [
      [1, 1],
      [2, 1],
      [4, 4],
    ],
  );
  const text = entryOf(lib.works, "r1")?.text ?? "";
  assert.equal(lena.chapters[0]?.at, text.indexOf("Lena"), "adres rozdziału może wskazać pierwsze takie miejsce");
  assert.equal(lena.total, 6);

  // W drugą stronę: kto występuje w rozdziale, od najczęściej wymienianych.
  const inside = cast(lib).byChapter;
  assert.deepEqual(inside.get("r2")?.map((entry) => [entry.card.id, entry.kind, entry.count]), [
    ["witold", "character", 4],
    ["lena", "character", 1],
  ]);
  assert.equal(inside.has("r3"), false);
});

test("odmiana polskich imion i nazw miejsc", () => {
  const forms: Record<string, string> = {
    Witold: "Witolda Witoldowi Witoldem Witoldzie",
    Adam: "Adama Adamowi Adamem Adamie",
    Mikołaj: "Mikołaja Mikołajowi Mikołajem Mikołaju",
    Paweł: "Pawła Pawłowi Pawłem Pawle",
    Marek: "Marka Markowi Markiem Marku",
    Aleksander: "Aleksandra Aleksandrowi Aleksandrem Aleksandrze",
    Andrzej: "Andrzeja Andrzejowi Andrzejem Andrzeju",
    Łukasz: "Łukasza Łukaszowi Łukaszem Łukaszu",
    Staś: "Stasia Stasiowi Stasiem Stasiu",
    Jerzy: "Jerzego Jerzemu Jerzym",
    Kowalski: "Kowalskiego Kowalskiemu Kowalskim",
    Bruno: "Brunona Bruna Brunem",
    Ania: "Ani Anię Anią Aniu",
    Maria: "Marii Marię Marią Mario",
    Marta: "Marty Marcie Martę Martą",
    Olga: "Olgi Oldze Olgę Olgą",
    Agnieszka: "Agnieszki Agnieszce Agnieszkę Agnieszką",
    Ada: "Ady Adzie Adę Adą",
    Maja: "Mai Maję Mają",
    Róża: "Róży Różę Różą Różo",
    Wanda: "Wandy Wandzie Wandę Wandą",
    Barbara: "Barbary Barbarze Barbarę Barbarą",
    Kraków: "Krakowa Krakowie Krakowem",
    Łódź: "Łodzi Łodzią",
    Wisła: "Wisły Wiśle Wisłę Wisłą",
    Gdańsk: "Gdańska Gdańsku Gdańskiem",
    Wrocław: "Wrocławia Wrocławiu Wrocławiem",
    Zakopane: "Zakopanego Zakopanem Zakopanemu",
    Gniezno: "Gniezna Gnieznu Gnieźnie",
    Tatry: "Tatr Tatrom Tatrami Tatrach",
    Katowice: "Katowic Katowicom Katowicach",
    Dworzec: "Dworca Dworcu Dworcem",
    Rynek: "Rynku Rynkiem",
    Praga: "Pragi Pradze Pragę",
    Miasto: "Miasta Miastem Mieście",
  };
  for (const [name, list] of Object.entries(forms)) {
    for (const form of [name, ...list.split(" ")]) {
      assert.equal(count(name, `Wczoraj widziano tam ${form} i nikogo więcej.`), 1, `„${form}” to forma nazwy „${name}”`);
    }
  }
});

test("słowo, które tylko zaczyna się jak nazwa, nie jest jej formą", () => {
  const others: Record<string, string> = {
    Ada: "Adam Adama Adamowi",
    Adam: "Ada Ady Adę",
    Jan: "Janek Janka Janina Janiny Janusz Janusza",
    Tom: "Tomek Tomka Tomasz Tomasza",
    Emil: "Emilia Emilii Emilię Emilią Emilian",
    Emilia: "Emil Emila Emilowi Emilem Emilu",
    Maria: "Marta Marty Marcie Marek Marka Marian Mariana",
    Marta: "Maria Marii Marię Marcin Marcina",
    Ania: "Anna Anny Aniela Anieli Anita",
    Karol: "Karolina Karoliny",
    Ola: "Olaf Olafa Olga Olgi",
    Kasia: "Kasa Kasy Kasę Kasjer",
    Wit: "Witold Witolda",
    Witold: "Wit Wita",
    Kraków: "Krak Kraka Krakus",
    Stary: "Starość Start Starszy",
    // Ten sam rdzeń, inny polski znak w temacie.
    Łoś: "Los Losu Losem",
  };
  for (const [name, list] of Object.entries(others)) {
    for (const word of list.split(" ")) {
      assert.equal(count(name, `Wczoraj widziano tam ${word} i nikogo więcej.`), 0, `„${word}” to nie „${name}”`);
    }
  }
  // Nazwa w środku dłuższego słowa nie jest słowem.
  assert.equal(count("Jan", "Dojan, Bojan i Janowiec poszli na ojanie; jan-usz też."), 0);
  assert.equal(count("Lena", "Helena i Marlena kupiły polenę. Lena została."), 1);
});

test("nazwa, która jest też zwykłym słowem: wielka litera odróżnia Różę od róży", () => {
  const text = "Róża weszła do kantoru. Na stole stała róża, a obok druga róża. Dał Róży różę.";
  const lib = fold([book(), card("roza", "Róża"), chapter("r1", text)]);
  const rose = find(lib, "roza");
  assert.equal(rose.total, 2, "„Róża” i „Róży”");
  assert.deepEqual(rose.lower, [{ name: "róża", count: 3 }], "trzy miejsca pisane małą literą karta pokazuje osobno");

  // Słowo pospolite autor wpisuje małą literą i wtedy liczy się każde.
  const common = fold([book(), card("kantor", "Kantor", "place", ["kantor"]), chapter("r1", "Kantor otwierano o siódmej. Do kantoru przyszedł Witold. W kantorze było cicho.")]);
  assert.equal(find(common, "kantor").total, 3);
  assert.deepEqual(find(common, "kantor").lower, []);
  const proper = fold([book(), card("kantor", "Kantor", "place"), chapter("r1", "Kantor otwierano o siódmej. Do kantoru przyszedł Witold. W kantorze było cicho.")]);
  assert.equal(find(proper, "kantor").total, 1);
  assert.deepEqual(find(proper, "kantor").lower, [{ name: "kantor", count: 2 }]);
  // Tytuł wpisany małą literą też liczy każde miejsce.
  assert.equal(count("mama", "Mama weszła. Dałem mamie kwiaty, bo mamy dawno nie było."), 3);

  // Słowa pomocnicze nie są imionami: „Ale” na początku zdania to nie Ala, „ani” to nie Ania.
  assert.equal(count("Ala", "Ale Ala nie przyszła. – Ale skąd! Ali nie było, ale Alę widziano."), 3);
  assert.equal(count("Ania", "Ani Ania, ani Ola. Nie dałem Ani listu. Ani słowa."), 2, "„Ani” liczy się tylko wielką literą w toku zdania");
});

test("nazwa z kilku słów pasuje jako całość, a najdłuższa wygrywa", () => {
  const lib = fold([
    book(),
    card("kowalski", "Jan Kowalski", "character", ["Jan"]),
    card("nowak", "Jan Nowak", "character", ["doktor Nowak"]),
    card("miasto", "Stare Miasto", "place"),
    card("tory", "Za torami", "place"),
    chapter("r1", "Jan Nowak wszedł pierwszy. Za nim Jan Kowalski. Jan milczał, a Jana Kowalskiego to bawiło. Doktora Nowaka nie."),
    chapter("r2", "Na Starym Mieście padało. Stare domy, nowe miasto. Za torami było sucho, więc poszli za tory i dalej, za torami w prawo."),
  ]);
  // „Jan” przy „Nowak” należy do Nowaka; sam „Jan” liczy się temu, kto ma taką inną nazwę.
  assert.equal(find(lib, "kowalski").total, 3, "„Jan Kowalski”, „Jan” i „Jana Kowalskiego”");
  assert.equal(find(lib, "nowak").total, 2, "„Jan Nowak” i „Doktora Nowaka”");
  assert.equal(find(lib, "miasto").total, 1, "„Stare” ani „miasto” osobno to nie Stare Miasto");
  assert.equal(find(lib, "tory").total, 2, "nazwa pisana małą literą poza pierwszym słowem liczy się w każdym zapisie");

  // Imię i nazwisko obok siebie to jedno miejsce, nie dwa.
  assert.equal(count("Witold", "Witold Kowalski wszedł. Kowalski usiadł, Witold też.", ["Kowalski"]), 3);
  // Dwie karty o tej samej nazwie liczą to samo.
  const twins = fold([book(), card("a", "Lena"), card("b", "Lena"), chapter("r1", "Lena i Lena.")]);
  assert.deepEqual([find(twins, "a").total, find(twins, "b").total], [2, 2]);
  // Skrót z kropką i inicjał.
  assert.equal(count("św. Jan", "Kościół św. Jana stał pusty. Jan nie przyszedł."), 1);
  assert.equal(count("Józef K.", "Józef K. wstał. Józefa K. aresztowano. Józef wyszedł."), 2);
});

test("książka bez kart, karta bez nazwy i postać, której nigdzie nie ma", () => {
  const plain = fold([book(), chapter("r1", "Lena."), ev("work.created", { workId: "n1", revisionId: "n1-r1", title: "Zasady świata", shelf: BOOK, date: null, text: "", origin: "editor", role: "note" })]);
  const none = cast(plain);
  assert.deepEqual([none.characters, none.places, none.notes.map((work) => work.id), none.byChapter.size], [[], [], ["n1"], 0]);
  assert.deepEqual(castOf(manuscript(emptyLibrary(), "Nie ma takiej")), { characters: [], places: [], notes: [], byChapter: new Map() });

  const lib = fold([book(), card("bez", ""), card("znaki", "???"), card("nigdzie", "Bogumił"), card("miejsce", "Dworzec", "place"), chapter("r1", "Lena czekała.")]);
  assert.deepEqual(find(lib, "bez").names, []);
  assert.deepEqual([find(lib, "bez").total, find(lib, "znaki").total, find(lib, "nigdzie").total], [0, 0, 0]);
  assert.deepEqual(find(lib, "nigdzie").chapters, []);
  assert.deepEqual(cast(lib).places.map((view) => view.work.id), ["miejsce"]);
  assert.equal(cast(lib).byChapter.size, 0);
});

test("liczą się tylko rozdziały rękopisu, w kolejności opowiadania", () => {
  let lib = fold([
    book(),
    card("lena", "Lena"),
    chapter("r1", "Lena pierwsza."),
    chapter("r2", "Lena druga, Lena."),
    chapter("r3", "Lena trzecia."),
    ev("work.created", { workId: "odl", revisionId: "odl-r1", title: "Odłożone", shelf: BOOK, date: null, text: "Lena odłożona.", origin: "editor", role: "cut" }),
    ev("work.created", { workId: "not", revisionId: "not-r1", title: "Notatka", shelf: BOOK, date: null, text: "Lena w notatce.", origin: "editor", role: "note" }),
    ev("work.created", { workId: "inny", revisionId: "inny-r1", title: "Inny zbiór", shelf: "Teczka", date: null, text: "Lena gdzie indziej.", origin: "editor" }),
    ev("shelf.set", { shelf: BOOK, outline: [{ work: "r3" }, { part: "Część druga", id: "p" }, { work: "r1" }, { work: "r2" }] }),
  ]);
  assert.deepEqual(
    find(lib, "lena").chapters.map((entry) => [entry.work.id, entry.number, entry.count]),
    [
      ["r3", 1, 1],
      ["r1", 2, 1],
      ["r2", 3, 2],
    ],
  );
  lib = fold([ev("work.trashed", { workId: "r1" })], lib);
  assert.deepEqual(find(lib, "lena").chapters.map((entry) => [entry.work.id, entry.number]), [["r3", 1], ["r2", 2]], "rozdział w koszu nie liczy się i nie ma numeru");
  lib = fold([ev("work.untrashed", { workId: "r1" }), ev("work.revised", { workId: "r2", revisionId: "r2-r2", baseRevisionId: "r2-r1", text: "Nikogo.", origin: "editor" })], lib);
  assert.deepEqual(find(lib, "lena").chapters.map((entry) => entry.work.id), ["r3", "r1"], "zmieniony rozdział jest liczony od nowa");
  // Karta w koszu przestaje być kartą książki.
  lib = fold([ev("work.trashed", { workId: "lena" })], lib);
  assert.deepEqual(cast(lib).characters, []);
});

/** Czas procesora, nie zegara: na zajętej maszynie zegar mierzy głównie czekanie na swoją kolej. */
function cpuMs(run: () => void): number {
  const before = process.cpuUsage();
  run();
  const used = process.cpuUsage(before);
  return (used.user + used.system) / 1000;
}

test("długa książka i złośliwa treść liczą się w czasie proporcjonalnym do długości", () => {
  const sentence = "Lena spojrzała na Witolda, a potem na zegar w kantorze, który od rana stał. ";
  const long = [book(), card("lena", "Lena", "character", ["kasjerka", "pani Lena"]), card("witold", "Witold Kowalski", "character", ["Witold"]), card("kantor", "Kantor", "place", ["kantor"])];
  for (let index = 0; index < 60; index++) long.push(chapter(`d${index}`, sentence.repeat(400)));
  let lib = fold(long);
  let took = cpuMs(() => {
    assert.equal(find(lib, "lena").total, 60 * 400);
    assert.equal(find(lib, "witold").total, 60 * 400);
    assert.equal(find(lib, "kantor").chapters.length, 60);
  });
  assert.ok(took < 5000, `książka na ponad 300 tysięcy słów liczyła się ${took} ms`);
  took = cpuMs(() => assert.equal(find(lib, "lena").total, 60 * 400));
  assert.ok(took < 500, `drugie liczenie tej samej książki trwało ${took} ms`);

  const spaces = " ".repeat(300_000);
  const hostile = [
    `Lena${spaces}Lena`,
    `${"*".repeat(300_000)}Ale${" ".repeat(300_000)}Ani`,
    "Jan ".repeat(150_000),
    "Jan Jan Kowalsk ".repeat(50_000),
    `${"a".repeat(1_000_000)} Lena`,
    "Lena-".repeat(100_000),
    "Lena, ".repeat(100_000),
    `${"ą̨̨".repeat(100_000)} Lena ${"\u0301".repeat(100_000)}`,
    "Ale ".repeat(150_000),
    "Ali ".repeat(150_000),
  ];
  lib = fold([
    book(),
    card("lena", "Lena"),
    card("jan", "Jan Kowalski", "character", ["Jan Jan Jan Jan Jan Jan Jan Jan Jan Jan", "(.*)+$", "__proto__", "constructor", "a".repeat(MAX_ALIAS)]),
    card("ala", "Ala", "character", ["Ania"]),
    ...hostile.map((text, index) => chapter(`h${index}`, text)),
  ]);
  took = cpuMs(() => {
    // Imiona sklejone łącznikiem albo odstępem to jedno miejsce; rozdzielone przecinkiem — osobne.
    assert.equal(find(lib, "lena").total, 2 + 1 + 1 + 100_000 + 1);
    // Osiem „Janów” z rzędu to jedna nazwa i jedno miejsce; „Jan Kowalsk” to forma „Jana Kowalskiego”
    // (sam temat, jak „Tatr” przy „Tatry”); słowo na milion liter liczy się po swoim początku, jak w wyszukiwarce.
    assert.equal(find(lib, "jan").total, 1 + 50_000 + 1);
    assert.equal(find(lib, "ala").total, 1 + 1, "„Ani” po długim odstępie stoi w toku zdania; „Ali” obok siebie to jedno miejsce");
  });
  assert.ok(took < 5000, `złośliwa treść liczyła się ${took} ms`);
  // Nazwy, które są nazwami pól każdego obiektu, są zwykłymi nazwami.
  assert.equal(count("constructor", "Tu stoi constructor i __proto__.", ["__proto__", "toString", "hasOwnProperty"]), 2);
});

test("nazwa w uwadze na marginesie i w adresie nie pada w książce, a w przypisie i w tekście odnośnika tak", () => {
  assert.equal(count("Lena", "%% Lena tu nie pasuje %% Szła sama."), 0);
  assert.equal(count("Lena", "Szła Lena %% a może Lena jednak nie? %% i Lena."), 2);
  assert.equal(count("Lena", "Zobacz [Lenę](skryba:tekst/Lena) w kantorze."), 1);
  assert.equal(count("Lena", "Zdanie[^Lena].\n\n[^Lena]: Tak mówiła Lena."), 1);
  // Miejsce wskazuje na treść autora, nie na kopię bez uwag.
  const text = "%% uwaga %% Szła Lena.";
  const view = find(fold([book(), card("c", "Lena"), chapter("r", text)]), "c");
  assert.equal(view.chapters[0]?.at, text.indexOf("Lena"));
  // W bloku kodu procenty są zwykłymi znakami.
  assert.equal(count("Lena", "```\n%% Lena %%\n```"), 1);
});

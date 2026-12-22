import assert from "node:assert/strict";
import { test } from "node:test";
import { type Capture, type Library, SearchIndex, type Work, emptyLibrary, findPassages, locateQuote, matchRanges, parseQuery, stemPl } from "../src/index.ts";

function work(id: string, shelf: string, title: string, text: string, extra: Partial<Work> = {}): Work {
  return {
    id,
    title,
    shelf,
    date: null,
    tags: [],
    text,
    headRevisionId: `${id}-1`,
    revisionCount: 1,
    createdAt: "2026-01-10T08:00:00.000Z",
    updatedAt: "2026-01-10T08:00:00.000Z",
    trashed: false,
    ...extra,
  };
}

function library(works: Work[], captures: Capture[] = []): Library {
  return { ...emptyLibrary(), works: Object.fromEntries(works.map((w) => [w.id, w])), captures: Object.fromEntries(captures.map((c) => [c.id, c])) };
}

const LATARNIA = work(
  "latarnia",
  "Dziennik",
  "Latarnia we mgle",
  "Latarnia stała dziś we mgle od samego rana. Liczyłem stopnie, jak zawsze, i znowu wyszło mi sto czterdzieści dwa.\n\nPo południu przypłynął kuter z pocztą. Latarnik czytał listy na głos, a mewy krzyczały nad falochronem.",
  { date: "2026-07-20", tags: ["morze"], place: "Hel" },
);
const SEN = work(
  "sen",
  "Sennik",
  "Sen o żółwiu",
  "Śnił mi się żółw, który niósł na grzbiecie małą latarnię. Szedł powoli przez las, a ja czytałem mu mapę. Żółwie nie lubią pośpiechu.",
  { date: "2026-03-02", tags: ["sen", "zwierzęta"] },
);
const LIST = work(
  "list",
  "Listy",
  "List do siostry",
  "Droga siostro, piszę z wyspy. Wczoraj długo patrzyłem na morze i myślałem o naszych rozmowach. Może kiedyś przypłyniesz tu statkiem.",
  { date: "2025-11-05" },
);
const ROZDZIAL = work(
  "rozdzial",
  "Powieść o wyspie",
  "Rozdział pierwszy",
  "Statek odbił od brzegu o świcie. Kapitan nie oglądał się za siebie. Na pokładzie pachniało smołą i mokrym drewnem, a wyspa malała za rufą.",
);
const KOSZ = work("kosz", "Dziennik", "Wyrzucone", "Stara notatka o latarni, której już nie potrzebuję.", { trashed: true, date: "2026-07-01" });

const base = library([LATARNIA, SEN, LIST, ROZDZIAL, KOSZ]);

function indexOf(lib: Library): SearchIndex {
  const index = new SearchIndex();
  assert.equal(index.sync(lib), true);
  return index;
}

const ids = (index: SearchIndex, query: string, options = {}) => index.search(query, options).hits.map((hit) => hit.id);

test("stemmer: odmiany jednego słowa mają wspólny rdzeń", () => {
  const sample =
    "ambulatoryjna:ambulatoryjn aspekcie:aspek botaniku:botanik byków:byk codzienne:codzienn czyjeś:czyjes dolinami:dolin " +
    "doświadcza:doświadcz dysponują:dysponuj ekologii:ekologi gazet:gazet goździk:goździk gładką:gładk instrukcja:instrukcj " +
    "kaucyjny:kaucyjn konkursów:konkurs koziej:koz kręgu:kręg kłamie:kłam maski:mask musiały:mus naiwnie:naiwn narodową:narodow " +
    "nieuczciwymi:nieuczciw nowszą:now oburzającym:oburz odnalezienia:odnalezien osiągnęliśmy:osiągnęł pacjentki:pacjentk " +
    "pocztowe:pocztow podszył:podszył porankiem:porank potwierdzała:potwierdz pozytywniej:pozytywn przebywać:przebyw " +
    "przemiany:przemian północ:północ razem:raz rozebranie:rozebran serią:ser skok:skok sprawdzanie:sprawdzan stworzony:stworzon " +
    "sądowymi:sądow teflonowego:teflonow tradycji:tradycj turystyce:turystyc udanego:udan unikną:unikn wahaniom:wahan " +
    "wiadomości:wiadomośc wprowadzi:wprowadz wybierają:wybier wyjściu:wyjśc wyznaczane:wyznaczan zagrażającego:zagraż " +
    "zamkowe:zamkow zarzucał:zarzuc zazielenimy:zazielen zestawem:zestaw zmrok:zmrok zwiedzam:zwiedz świątyni:świątyn " +
    "czytałbym:czyt byłyśmy:był noszę:nos lepszą:lep miłość:miłośc a:a ty:ty";
  for (const pair of sample.split(" ")) {
    const [word, stem] = pair.split(":") as [string, string];
    assert.equal(stemPl(word), stem, word);
  }
  const family = ["latarnia", "latarni", "latarnie", "latarnią", "latarniom", "latarniami", "latarniach"].map(stemPl);
  assert.deepEqual([...new Set(family)], ["latarn"]);
});

test("zapytanie: wyrażenia, wykluczenia, filtry i LUB", () => {
  const q = parseQuery('latarnia "we mgle" -statek -"biała noc" w:Sennik #sen od:2026-01 do:2026-03-15 tytuł:burza morze LUB ocean');
  assert.deepEqual(
    q.groups.map((group) => group.map((clause) => `${clause.title ? "t:" : ""}${clause.exact ? '"' : ""}${clause.words.join(" ")}`)),
    [["latarnia"], ['"we mgle'], ["t:burza"], ["morze", "ocean"]],
  );
  assert.deepEqual(q.excluded.map((clause) => clause.words.join(" ")), ["statek", "biała noc"]);
  assert.deepEqual(q.filters, { shelves: ["sennik"], notShelves: [], tags: ["sen"], notTags: [], places: [], on: null, from: "2026-01", to: "2026-03-15" });
  assert.equal(q.empty, false);

  assert.equal(parseQuery("   ").empty, true);
  assert.equal(parseQuery("-statek").empty, true);
  assert.equal(parseQuery("#sen").empty, false);
  // cudzysłowy drukarskie i niedomknięte
  assert.deepEqual(parseQuery("„we mgle”").groups[0]?.[0]?.words, ["we", "mgle"]);
  assert.deepEqual(parseQuery('"sto czterdzie').groups[0]?.[0]?.words, ["sto", "czterdzie"]);
  // pisanie w toku: ostatnie słowo jest początkiem, a pojedyncza litera jeszcze nie zawęża
  assert.equal(parseQuery("latar", true).groups[0]?.[0]?.prefix, true);
  assert.equal(parseQuery("latar ", true).groups[0]?.[0]?.prefix, false);
  assert.equal(parseQuery("latarnia m", true).groups.length, 1);
  assert.equal(parseQuery("latarnia m", false).groups.length, 2);
  assert.equal(parseQuery("latar*").groups[0]?.[0]?.prefix, true);
  // klucz bez sensownej wartości jest zwykłym słowem, a „do” bez dwukropka zwykłym przyimkiem
  assert.deepEqual(parseQuery("od:wczoraj do domu").groups.map((group) => group[0]?.words[0]), ["wczoraj", "do", "domu"]);
  assert.deepEqual(parseQuery("-w:Kosz -#szkic").filters.notShelves, ["kosz"]);
});

test("szukanie: odmiana, polskie znaki i wielkość liter", () => {
  const index = indexOf(base);
  // inna forma niż w tekście
  assert.deepEqual(ids(index, "latarniami"), ["latarnia", "sen"]);
  assert.deepEqual(ids(index, "żółwiowi"), ["sen"]);
  // bez polskich znaków i wielkimi literami
  assert.deepEqual(ids(index, "ZOLW"), ["sen"]);
  assert.deepEqual(ids(index, "snil"), ["sen"]);
  // bez polskich znaków w końcówce: „czytajac” prowadzi do „czytał” i „czytałem”
  assert.deepEqual(new Set(ids(index, "czytać")), new Set(["latarnia", "sen"]));
  // formy, których sam stemmer nie łączy: biernik na „-ię” i dopełniacz z ruchomym „e”
  assert.deepEqual(ids(index, "latarnię"), ["latarnia", "sen"]);
  const cards = indexOf(library([work("k1", "Dziennik", "", "Zapisałem dziesięć kartek."), work("k2", "Dziennik", "", "Jedna kartka wypadła."), work("k3", "Dziennik", "", "Człowiek człowieka zrozumie.")]));
  assert.deepEqual(new Set(ids(cards, "kartka")), new Set(["k1", "k2"]));
  assert.deepEqual(ids(cards, "człowiekowi"), ["k3"]);
  const reading = indexOf(library([LATARNIA, SEN, work("c", "Dziennik", "", "Czytając, zasnąłem.")]));
  assert.deepEqual(new Set(ids(reading, "czytajac")), new Set(["latarnia", "sen", "c"]));
  // kosz jest pomijany, dopóki autor o niego nie poprosi
  assert.ok(!ids(index, "latarnia").includes("kosz"));
  assert.ok(ids(index, "latarnia", { trashed: true }).includes("kosz"));
  assert.deepEqual(ids(index, "smok"), []);
});

test("szukanie: pytanie wpisane zdaniem prowadzi do tekstów na temat, bez liczenia słów pomocniczych", () => {
  const index = indexOf(base);
  // żaden tekst nie ma wszystkich słów zdania, więc liczy się część: „stopnie” i „latarnia”, a nie „się” czy „w”
  const out = index.search("ile stopni się liczy w tej latarni");
  assert.deepEqual(
    out.hits.map((hit) => [hit.id, hit.tier]),
    [
      ["latarnia", 2],
      ["sen", 2],
    ],
  );
  const marked = out.hits.flatMap((hit) => hit.snippets.flatMap((snippet) => snippet.marks.map(([from, to]) => snippet.text.slice(from, to).toLowerCase())));
  assert.ok(marked.includes("stopnie") && marked.includes("latarnia"), marked.join(", "));
  assert.ok(!marked.includes("w") && !marked.includes("się"), marked.join(", "));
  assert.deepEqual(matchRanges("Liczyłem stopnie w latarni.", out.highlighter), [
    [9, 16],
    [19, 26],
  ]);
  // w zwykłym szukaniu słowo pomocnicze liczy się jak każde inne, a samo też da się znaleźć
  assert.deepEqual(ids(index, "we mgle"), ["latarnia"]);
  assert.deepEqual(ids(index, '"we mgle"'), ["latarnia"]);
  assert.ok(ids(index, "się").length > 0);
});

test("szukanie: polska odmiana z wymianą głosek, ruchomym „e” i formami nieregularnymi", () => {
  // każdy wiersz: zapytanie w formie podstawowej i zdanie, w którym słowo stoi w innej formie
  const cases: [string, string][] = [
    ["mgła", "Rano nie było już mgły."],
    ["ręka", "Trzymał to w ręce."],
    ["droga", "Byliśmy już w drodze."],
    ["książka", "Zostawiłem zakładkę w książce."],
    ["góra", "Na górze leżał śnieg."],
    ["ogród", "Siedzieli w ogrodzie do zmroku."],
    ["moment", "W tym momencie zgasło światło."],
    ["tekst", "W tekście brakowało przecinków."],
    ["życie", "Nie zmieniłby tego życia na inne."],
    ["sen", "Opowiedział mi o swoich snach."],
    ["dzień", "Pod koniec dnia przyszedł list."],
    ["grudzień", "Wrócił dopiero w grudniu."],
    ["pies", "Nie miał wtedy psa."],
    ["ojciec", "Pojechał do ojca."],
    ["świat", "Najlepsza kawa na świecie."],
    ["miasto", "Mieszkała w mieście od zawsze."],
    ["mąż", "Czekała na męża."],
    ["oko", "Miał zmęczone oczy."],
    ["dziecko", "Bawił się z dziećmi."],
    ["rozdział", "W drugim rozdziale nic się nie dzieje."],
    ["powieść", "Do końca powieści zostało sto stron."],
    ["miesiąc", "Po miesiącu wrócił nad morze."],
    ["biały", "Szła w białej sukience."],
    ["chłopiec", "Zawołała chłopca."],
    ["pisać", "Od rana pisze przy oknie."],
    ["zacząć", "Zaczęła od początku."],
    ["myśleć", "Długo o tym myślał."],
  ];
  const index = indexOf(library(cases.map(([, text], n) => work(`t${n}`, "Dziennik", "", text))));
  for (const [n, [query, text]] of cases.entries()) {
    assert.deepEqual(ids(index, query), [`t${n}`], `„${query}” ma znaleźć: ${text}`);
  }
  // i w drugą stronę: odmieniona forma w zapytaniu, podstawowa w tekście
  const back = indexOf(library([work("a", "Dziennik", "", "Ręka mu drżała."), work("b", "Dziennik", "", "Długa droga do domu."), work("c", "Dziennik", "", "Krótki sen przed świtem.")]));
  assert.deepEqual(ids(back, "ręce"), ["a"]);
  assert.deepEqual(ids(back, "drodze"), ["b"]);
  assert.deepEqual(ids(back, "snu"), ["c"]);
  assert.deepEqual(ids(back, "snie"), ["c"], "także bez polskich znaków");
  // domysł nie skleja słów, które tylko wyglądają podobnie: „ulice” to nie „ulik”, „serce” to nie „serek”
  const apart = indexOf(library([work("u", "Dziennik", "", "Puste ulice po deszczu."), work("s", "Dziennik", "", "Serce biło mu szybko.")]));
  assert.deepEqual(ids(apart, "ulica"), ["u"]);
  assert.deepEqual(ids(apart, "serca"), ["s"]);
  // wyróżnienie w dowolnym tekście idzie tą samą drogą
  const marks = matchRanges("Ręce miał zimne, a w ręku trzymał list.", back.highlighter("ręka"));
  assert.deepEqual(marks, [
    [0, 4],
    [21, 25],
  ]);
});

test("szukanie: wszystkie słowa muszą pasować, tytuł waży więcej, bliskość podbija wynik", () => {
  const index = indexOf(base);
  assert.deepEqual(ids(index, "statek wyspa"), ["rozdzial", "list"]);
  // słowo w tytule i w treści wygrywa z samą treścią
  assert.equal(ids(index, "latarnia")[0], "latarnia");
  const near = work("blisko", "Dziennik", "", "Stary żółw spał. Obok stała latarnia żółwia, niska i zielona.");
  const far = work("daleko", "Dziennik", "", `Latarnia świeciła nad portem. ${"Padało i wiało przez cały dzień. ".repeat(12)}Żółw schował się pod ławką.`);
  const ranked = indexOf(library([near, far]));
  assert.deepEqual(ids(ranked, "latarnia żółw"), ["blisko", "daleko"]);
});

test("szukanie: wyrażenie w cudzysłowie, wykluczenie, początek słowa, LUB", () => {
  const index = indexOf(base);
  assert.deepEqual(ids(index, '"we mgle"'), ["latarnia"]);
  assert.deepEqual(ids(index, '"mgle we"'), []);
  // cudzysłów wyłącza odmianę: „latarnię” jest tylko w śnie
  assert.deepEqual(ids(index, '"latarnię"'), ["sen"]);
  assert.deepEqual(ids(index, "latarnia -żółw"), ["latarnia"]);
  assert.deepEqual(ids(index, 'wyspa -"o świcie"'), ["list"]);
  assert.deepEqual(new Set(ids(index, "falo", { typing: true })), new Set(["latarnia"]));
  assert.deepEqual(ids(index, "falo"), []);
  assert.deepEqual(ids(index, "falo*"), ["latarnia"]);
  assert.deepEqual(new Set(ids(index, "kuter LUB kapitan")), new Set(["latarnia", "rozdzial"]));
  assert.deepEqual(ids(index, "tytuł:sen"), ["sen"]);
  assert.deepEqual(ids(index, "tytuł:mewy"), []);
});

test("szukanie: literówka daje wyniki przybliżone i podpowiedź, istniejące słowo nie ściąga podobnych", () => {
  const index = indexOf(base);
  const typo = index.search("latrania falochron");
  assert.deepEqual(typo.hits.map((hit) => [hit.id, hit.tier]), [["latarnia", 1]]);
  assert.deepEqual(typo.corrections, [{ from: "latrania", to: "latarnia" }]);
  // zamienione litery i literówka w trakcie pisania
  assert.equal(index.search("falcohron").hits[0]?.id, "latarnia");
  assert.equal(index.search("latra", { typing: true }).hits[0]?.tier, 1);
  // „morze” istnieje, więc nie dociąga tekstów z „może”
  assert.deepEqual(ids(index, "morze"), ["latarnia", "list"]);
  assert.deepEqual(index.search("morze").corrections, []);
  // krótkie słowa muszą się zgadzać co do litery
  assert.deepEqual(ids(index, "lus"), []);
});

test("szukanie: gdy nic nie zawiera wszystkich słów, zostają teksty z częścią słów", () => {
  const index = indexOf(base);
  const partial = index.search("żółw kapitan mewy");
  assert.equal(partial.hits.length, 3);
  assert.ok(partial.hits.every((hit) => hit.tier === 2));
});

test("szukanie: filtry zbioru, etykiety, miejsca i daty, sortowanie i podział na zbiory", () => {
  const index = indexOf(base);
  assert.deepEqual(ids(index, "latarnia w:sennik"), ["sen"]);
  assert.deepEqual(ids(index, "latarnia -w:sennik"), ["latarnia"]);
  assert.deepEqual(ids(index, "latarnia", { shelves: ["Sennik"] }), ["sen"]);
  assert.deepEqual(ids(index, "#sen"), ["sen"]);
  assert.deepEqual(ids(index, "#zwierzeta latarnia"), ["sen"]);
  assert.deepEqual(ids(index, "miejsce:hel"), ["latarnia"]);
  assert.deepEqual(ids(index, "data:2026"), ["latarnia", "sen", "rozdzial"]);
  assert.deepEqual(ids(index, "data:2026-07"), ["latarnia"]);
  assert.deepEqual(ids(index, "od:2026-03-02 do:2026-07"), ["latarnia", "sen"]);
  assert.deepEqual(ids(index, "do:2025"), ["list"]);
  assert.deepEqual(ids(index, "latarnia", { sort: "oldest" }), ["sen", "latarnia"]);
  assert.deepEqual(ids(index, "latarnia", { sort: "newest" }), ["latarnia", "sen"]);
  const out = index.search("wyspa LUB latarnia");
  assert.equal(out.total, 4);
  assert.deepEqual(out.shelves.map((entry) => `${entry.shelf}:${entry.count}`).sort(), ["Dziennik:1", "Listy:1", "Powieść o wyspie:1", "Sennik:1"]);
  assert.equal(index.search("latarnia", { limit: 1 }).hits.length, 1);
  assert.equal(index.search("latarnia", { limit: 1 }).total, 2);
});

test("szukanie: fragmenty pokazują trafienia i miejsce w tekście", () => {
  const index = indexOf(base);
  const hit = index.search("latarnik listy").hits[0];
  assert.equal(hit?.id, "latarnia");
  const snippet = hit?.snippets[0];
  assert.ok(snippet);
  const marked = snippet.marks.map(([from, to]) => snippet.text.slice(from, to));
  assert.deepEqual(marked, ["Latarnik", "listy"]);
  assert.equal(LATARNIA.text.slice(snippet.at, snippet.at + 8), "Latarnik");
  assert.equal(snippet.clippedStart, true);
  assert.ok(!/\n/.test(snippet.text));
  // tytuł też dostaje wyróżnienie, a liczba trafień obejmuje wszystkie formy w treści
  const lamp = index.search("latarnia").hits[0];
  assert.deepEqual(lamp?.titleMarks, [[0, 8]]);
  assert.equal(lamp?.count, 1);
  assert.equal(index.search("latarnia").occurrences, 2);
  // wyrażenie jest jednym wyróżnieniem
  const phrase = index.search('"sto czterdzieści dwa"').hits[0]?.snippets[0];
  assert.deepEqual(phrase?.marks.map(([from, to]) => phrase.text.slice(from, to)), ["sto czterdzieści dwa"]);
  // trafienie tylko w tytule nie ma fragmentu
  assert.deepEqual(index.search("tytuł:siostry").hits[0]?.snippets, []);
});

test("wyróżnianie w dowolnym tekście: także w słowach, których indeks nie zna", () => {
  const index = indexOf(base);
  const text = "Nowa latarnia i dwie stare latarnie. Latarnikowi nikt nie pomógł.";
  const marks = (query: string) => matchRanges(text, index.highlighter(query)).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(marks("latarnia"), ["latarnia", "latarnie"]);
  assert.deepEqual(marks('"dwie stare"'), ["dwie stare"]);
  assert.deepEqual(marks("latrania"), ["latarnia", "latarnie"]);
  assert.deepEqual(marks("-latarnia stare"), ["stare"]);
  assert.deepEqual(marks(""), []);
});

test("indeks nadąża za biblioteką: zmiany, kosz, zapiski i praca na raty", () => {
  const index = indexOf(base);
  const changed = { ...SEN, text: "Śnił mi się jeż, który niósł parasol.", updatedAt: "2026-03-03T08:00:00.000Z" };
  const capture: Capture = { id: "z1", kind: "audio", text: "Nagranie o wielorybie widzianym z falochronu.", blobs: [], status: "ready", at: "2026-08-01T10:00:00.000Z", device: "Telefon" };
  const next = library([LATARNIA, changed, LIST, ROZDZIAL, { ...KOSZ, trashed: false }], [capture]);
  assert.equal(index.sync(next), true);
  assert.deepEqual(ids(index, "mapa"), []);
  assert.deepEqual(ids(index, "jeż parasol"), ["sen"]);
  assert.ok(ids(index, "latarnia").includes("kosz"));
  // zapisek czekający w Zebranych jest wynikiem, odłożony już nie
  assert.deepEqual(index.search("wieloryb").hits.map((hit) => [hit.id, hit.kind]), [["z1", "capture"]]);
  assert.deepEqual(ids(index, "wieloryb", { captures: false }), []);
  assert.equal(index.sync(library([LATARNIA, changed, LIST, ROZDZIAL], [{ ...capture, status: "filed" }])), true);
  assert.deepEqual(ids(index, "wieloryb"), []);
  assert.equal(index.size, 4);
  // słowo, którego już nigdzie nie ma, nie wraca jako podpowiedź
  assert.deepEqual(index.search("grzbiet").corrections, []);
  assert.deepEqual(ids(index, "grzbiet"), []);

  // budżet czasu zero: każde wołanie indeksuje choć jeden tekst i w końcu kończy
  const slow = new SearchIndex();
  let rounds = 0;
  while (!slow.sync(base, 0)) rounds += 1;
  assert.ok(rounds >= 4, `rund: ${rounds}`);
  assert.equal(slow.size, 5);
  assert.deepEqual(ids(slow, "kuter"), ["latarnia"]);
});

test("szukanie materiału do pytania: wystarczy część słów, pełniejsze dopasowanie wyżej", () => {
  const index = indexOf(base);
  const out = index.search("gdzie pisałem o żółwiu i latarni w lesie", { match: "any", limit: 3 });
  assert.equal(out.hits[0]?.id, "sen");
  assert.ok(out.total >= 2);
  assert.ok(out.hits[0]?.snippets.length);
});

test("fragmenty do odpowiedzi: krótki tekst w całości, z długiego okno wokół trafienia, bez kosza", () => {
  const filler = "Padało i wiało przez cały dzień, a w porcie nic się nie działo. ";
  const long = work("dlugi", "Dziennik", "Długi wpis", `${filler.repeat(40)}Wieczorem zobaczyłem wieloryba tuż za falochronem.\n\n${filler.repeat(40)}`, { date: "2026-08-02" });
  const lib = library([LATARNIA, SEN, LIST, long, KOSZ]);
  const index = indexOf(lib);
  const passages = findPassages(index, lib, ["wieloryb falochron", 'latarnia: "mgła"', "   "]);
  const whale = passages.find((passage) => passage.workId === "dlugi");
  assert.ok(whale);
  assert.match(whale.text, /wieloryba/);
  assert.ok(whale.text.length < 1700 && whale.text.length > 300, `długość ${whale.text.length}`);
  assert.equal(long.text.slice(whale.from, whale.from + 20), whale.text.slice(0, 20));
  // krótki tekst idzie cały, a tekst wskazany przez dwa zapytania jest pierwszy
  assert.equal(passages[0]?.workId, "latarnia");
  assert.equal(passages[0]?.text, LATARNIA.text);
  assert.ok(!passages.some((passage) => passage.workId === "kosz"));
  assert.deepEqual(findPassages(index, lib, ["latarnia"], { shelves: ["Sennik"] }).map((passage) => passage.workId), ["sen"]);
  assert.equal(findPassages(index, lib, ["wieloryb"], { budget: 100 }).length, 0);

  assert.equal(locateQuote(LATARNIA.text, "kuter z pocztą"), LATARNIA.text.indexOf("kuter z pocztą"));
  assert.equal(locateQuote(LATARNIA.text, "sto czterdzieści dwa.  Po południu"), LATARNIA.text.indexOf("sto czterdzieści dwa"));
  assert.equal(locateQuote(LATARNIA.text, "tego tu nie ma"), -1);
});

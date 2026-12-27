// Teksty bez daty wyszukiwarka liczy pod dniem lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Capture, type Library, SearchIndex, type Work, bareQuote, emptyLibrary, findPassages, locateQuote, matchRanges, parseQuery, replaceWord, stemPl } from "../src/index.ts";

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

const ids = (index: SearchIndex, query: string | ReturnType<typeof parseQuery>, options = {}) => index.search(query, options).hits.map((hit) => hit.id);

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
  assert.deepEqual(q.filters, { shelves: ["sennik"], notShelves: [], tags: ["sen"], exactTags: [], notTags: [], places: [], statuses: [], notStatuses: [], roles: [], notRoles: [], on: null, from: "2026-01", to: "2026-03-15" });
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
  // przyjęta podpowiedź zamienia całe słowo, gdziekolwiek stoi, a nie taki sam ciąg liter w dłuższym
  assert.equal(replaceWord("latraniami latrania", "latrania", "latarnia"), "latraniami latarnia");
  assert.equal(replaceWord("Latrania we mgle -statek, latrania!", "latrania", "latarnia"), "latarnia we mgle -statek, latarnia!");
  assert.equal(replaceWord("we mgle", "latrania", "latarnia"), "we mgle");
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

test("szukanie: słowo pomocnicze poznaje się po zapisie — „zęby” to nie „żeby”", () => {
  const lib = library([work("zeby", "Dziennik", "", "Od rana bolały mnie zęby, więc poszedłem do dentysty."), work("glowa", "Dziennik", "", "Bardzo bolała mnie głowa.")]);
  const index = indexOf(lib);
  // żaden tekst nie ma obu słów, więc liczy się część: „zęby” to słowo, którego autor szuka
  const partial = index.search("zęby rwanie");
  assert.deepEqual(partial.hits.map((hit) => [hit.id, hit.tier]), [["zeby", 2]]);
  assert.ok(partial.highlighter.forms.has("zeby"));
  assert.deepEqual(index.search("zęby kanałowe leczenie", { match: "any" }).hits.map((hit) => hit.id), ["zeby"]);
  assert.deepEqual(findPassages(index, lib, ["kiedy rwano mi zęby"]).map((passage) => passage.workId), ["zeby"]);
  // „żeby”, także wpisane bez polskich znaków, dalej nic nie mówi o tym, czego autor szuka
  assert.deepEqual(ids(index, "żeby rwanie"), []);
  assert.deepEqual(ids(index, "zeby rwanie"), []);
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
    // miejscownik na „-cie” po samogłosce, „sz” przed końcówką, dopełniacz na „-li”
    ["temat", "W tym temacie nie ma nic nowego."],
    ["kobieta", "Przyglądał się kobiecie przy oknie."],
    ["wiersz", "Nie dokończył wiersza."],
    ["kosz", "Wrzucił kartki do kosza."],
    ["cisza", "Lubię tę ciszę."],
    ["mysz", "W spiżarni nie widziano myszy."],
    ["chwila", "Po chwili zrobiło się jasno."],
    // słowa o rdzeniu z dwóch i trzech liter
    ["gra", "Nie znał zasad tej gry."],
    ["zło", "Nie widział w tym zła."],
    ["tło", "Na jasnym tle rysowały się maszty."],
    ["dno", "Kamień poszedł do dna."],
    ["krew", "Na rękawie zostały ślady krwi."],
    ["ciało", "Nie czuł własnego ciała."],
    ["spać", "Kot śpi na parapecie."],
    ["wiedzieć", "Sam już nie wiem."],
    // krótkie czasowniki, którym czas teraźniejszy zostawia po końcówce dwie litery
    ["słać", "Ślę serdeczne pozdrowienia."],
    ["rwać", "Rwie się do roboty."],
    ["zwać", "Nikt nie pamięta, jak się zwie ta rzeka."],
    ["ssać", "Niemowlę ssie kciuk."],
    ["giąć", "Gałąź gnie się pod ciężarem."],
    ["dąć", "Wiatr dmie od wschodu."],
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
  // wykluczenie nie zgaduje wcale: „-serek” nie zabiera tekstu o sercu ani „-serce” tekstu o serku
  const cheese = indexOf(library([work("serce", "Dziennik", "", "Serce biło mu szybko."), work("serek", "Dziennik", "", "Kupiłem serek i chleb."), work("oba", "Dziennik", "", "Chleb z serkiem, a serce spokojne.")]));
  assert.deepEqual(ids(cheese, "serce -serek"), ["serce"]);
  assert.deepEqual(ids(cheese, "chleb -serce"), ["serek"]);
  assert.deepEqual(ids(cheese, "chleb -serek"), []);
  // krótkie czasowniki trzymają swoją odmianę razem i nie biorą słów, które tylko podobnie wyglądają:
  // „dała” to nie „dęła”, „gną” to nie „gnają”, „gniesz” to nie „gnijesz”, a „mieli” to najczęściej „mieć”
  const verbs = indexOf(
    library([
      work("mieli", "Dziennik", "", "Nie mieli nic do stracenia."),
      work("mieliby", "Dziennik", "", "Mieliby wolne popołudnie."),
      work("miele", "Dziennik", "", "Od rana mielę kawę."),
      work("dala", "Dziennik", "", "Dała mu znać listownie."),
      work("dal", "Dziennik", "", "Wiatr dął od morza."),
      work("gnal", "Dziennik", "", "Koń gnał przez pole."),
      work("gna", "Dziennik", "", "Gałęzie gną się do ziemi."),
      work("gnic", "Dziennik", "", "Drewno zaczęło gnić."),
      work("gniesz", "Dziennik", "", "Gniesz kartkę w palcach."),
      work("slal", "Dziennik", "", "Słał listy co tydzień."),
    ]),
  );
  const among = (query: string) => new Set(ids(verbs, query));
  assert.deepEqual(among("mieć"), new Set(["mieli", "mieliby"]));
  assert.deepEqual(among("miała"), new Set(["mieli", "mieliby"]));
  assert.deepEqual(among("mielibyśmy"), new Set(["mieli", "mieliby"]));
  assert.deepEqual(among("mielić"), new Set(["miele"]));
  assert.deepEqual(among("dała"), new Set(["dala"]));
  assert.deepEqual(among("dęła"), new Set(["dal"]));
  assert.deepEqual(among("dmie"), new Set(["dal"]));
  assert.deepEqual(among("gnać"), new Set(["gnal"]));
  assert.deepEqual(among("gnę"), new Set(["gna", "gniesz"]));
  assert.deepEqual(among("giąć"), new Set(["gna", "gniesz"]));
  assert.deepEqual(among("gniła"), new Set(["gnic"]));
  assert.deepEqual(among("ślesz"), new Set(["slal"]));
  // zapis bez polskich znaków jest innym słowem: „gna” i „dac” nie ciągną za sobą odmiany „giąć” ani „dąć”
  assert.deepEqual(among("gna"), new Set(["gnal", "gna"]));
  assert.deepEqual(among("dal"), new Set(["dala", "dal"]));
  // skrót pisany tymi samymi literami co forma bez polskich znaków zostaje skrótem: „SSE” to nie „ssę”
  const short = indexOf(
    library([
      work("strefa", "Dziennik", "", "Fabryka stanęła w SSE pod miastem."),
      work("ssie", "Dziennik", "", "Niemowlę ssie kciuk."),
      work("sse", "Dziennik", "", "Ssę miętowy cukierek."),
      work("ustawa", "Dziennik", "", "O DMA pisały wszystkie gazety."),
      work("dmie", "Dziennik", "", "Wiatr dmie od wschodu."),
      work("dma", "Dziennik", "", "Wiatry dmą tu od zawsze."),
      work("spolka", "Dziennik", "", "Akcje RWE poszły w górę."),
      work("rwie", "Dziennik", "", "Rwie się do roboty."),
      work("rwe", "Dziennik", "", "Rwę kartkę na pół."),
    ]),
  );
  const amongShort = (query: string) => new Set(ids(short, query));
  assert.deepEqual(amongShort("ssać"), new Set(["ssie", "sse"]));
  assert.deepEqual(amongShort("ssę"), new Set(["ssie", "sse", "strefa"]), "słowo różniące się tylko znakami zostaje na liście, jak zawsze");
  assert.deepEqual(amongShort("SSE"), new Set(["strefa", "sse"]));
  assert.deepEqual(amongShort("dąć"), new Set(["dmie", "dma"]));
  assert.deepEqual(amongShort("DMA"), new Set(["ustawa", "dma"]));
  assert.deepEqual(amongShort("rwać"), new Set(["rwie", "rwe"]));
  assert.deepEqual(amongShort("RWE"), new Set(["spolka", "rwe"]));
  // wyróżnienie w dowolnym tekście idzie tą samą drogą
  const marks = matchRanges("Ręce miał zimne, a w ręku trzymał list.", back.highlighter("ręka"));
  assert.deepEqual(marks, [
    [0, 4],
    [21, 25],
  ]);
});

test("szukanie: dwie litery to początek słowa, nie rdzeń — zaimki nie mieszają się z rzeczownikami i czasownikami", () => {
  const index = indexOf(
    library([
      work("cie", "Dziennik", "", "Kocham cię i dam ci znać."),
      work("mi", "Dziennik", "", "Daj mi spokój."),
      work("sie", "Dziennik", "", "Położył się wcześnie."),
      work("my", "Dziennik", "", "To my tu mieszkamy."),
      work("by", "Dziennik", "", "Chciał, by wróciła."),
      work("cialo", "Dziennik", "", "Ciało odmówiło posłuszeństwa."),
      work("cisza", "Dziennik", "", "W domu panowała cisza."),
      work("cisze", "Dziennik", "", "Lubię tę ciszę."),
      work("mial", "Dziennik", "", "Miał dobry dzień."),
      work("siac", "Dziennik", "", "Trzeba siać wiosną."),
      work("myszy", "Dziennik", "", "Kot przyniósł dwie myszy."),
      work("bycie", "Dziennik", "", "Samo bycie tutaj wystarcza."),
    ]),
  );
  const found = (query: string) => new Set(ids(index, query));
  // rzeczownik i czasownik znajdują swoje formy, a nie zaimek o tym samym początku
  assert.deepEqual(found("ciało"), new Set(["cialo"]));
  assert.deepEqual(found("ciała"), new Set(["cialo"]));
  assert.deepEqual(found("ciele"), new Set(["cialo"]));
  assert.deepEqual(found("cisza"), new Set(["cisza", "cisze"]));
  assert.deepEqual(found("ciszy"), new Set(["cisza", "cisze"]));
  assert.deepEqual(found("miał"), new Set(["mial"]));
  assert.deepEqual(found("mieć"), new Set(["mial"]));
  assert.deepEqual(found("siać"), new Set(["siac"]));
  assert.deepEqual(found("mysz"), new Set(["myszy"]));
  assert.deepEqual(found("bycie"), new Set(["bycie"]));
  // i w drugą stronę: zaimek nie ściąga słów, które tylko tak się zaczynają
  assert.deepEqual(found("cię"), new Set(["cie"]));
  assert.deepEqual(found("ci"), new Set(["cie"]));
  assert.deepEqual(found("mi"), new Set(["mi"]));
  assert.deepEqual(found("się"), new Set(["sie"]));
  assert.deepEqual(found("my"), new Set(["my"]));
  assert.deepEqual(found("by"), new Set(["by"]));
  // najlepszy wynik to tekst ze słowem, a wyróżnienie w edytorze omija zaimek
  assert.equal(ids(index, "cisza")[0], "cisza");
  const text = "Kocham cię, a ciało i tak boli.";
  assert.deepEqual(matchRanges(text, index.highlighter("ciało")).map(([from, to]) => text.slice(from, to)), ["ciało"]);
});

test("szukanie: forma nieregularna pisana bez polskich znaków nie zabiera innego słowa", () => {
  const index = indexOf(
    library([
      work("reka", "Dziennik", "", "Podał jej rękę."),
      work("rak", "Dziennik", "", "W wiadrze siedział rak."),
      work("raka", "Dziennik", "", "Złowił raka."),
      work("swiat", "Dziennik", "", "Objechał pół świata i światem się nie nacieszył."),
      work("swieta", "Dziennik", "", "Na święta wracał do domu, po świętach znikał."),
      work("zebami", "Dziennik", "", "Zgrzytał zębami przez sen."),
      work("zeby", "Dziennik", "", "Wstał, żeby zamknąć okno."),
    ]),
  );
  const found = (query: string) => new Set(ids(index, query));
  // „rak” to nie „rąk”
  assert.deepEqual(found("rak"), new Set(["rak", "raka"]));
  assert.deepEqual(found("raka"), new Set(["rak", "raka"]));
  assert.deepEqual(found("ręka"), new Set(["reka"]));
  assert.deepEqual(found("ręce"), new Set(["reka"]));
  // „rąk” prowadzi do ręki; słowo różniące się tylko znakami („rak”) też zostaje na liście, jak zawsze
  assert.ok(found("rąk").has("reka"));
  // „swiat” to „świat”, nie „świąt”
  assert.deepEqual(found("swiat"), new Set(["swiat"]));
  assert.deepEqual(found("świat"), new Set(["swiat"]));
  assert.deepEqual(found("świąt"), new Set(["swieta"]));
  assert.deepEqual(found("święto"), new Set(["swieta"]));
  // „zeby” to „żeby”, a nie „zęby”; ząb znajduje się po zębach
  assert.deepEqual(found("zeby"), new Set(["zeby"]));
  assert.deepEqual(found("żeby"), new Set(["zeby"]));
  assert.deepEqual(found("ząb"), new Set(["zebami"]));
  assert.ok(found("zęby").has("zebami"));
  // forma, której zapis bez znaków nie jest innym słowem, działa jak dotąd
  const dream = indexOf(library([work("sen", "Dziennik", "", "Krótki sen przed świtem."), work("reka", "Dziennik", "", "Ręka mu drżała.")]));
  assert.deepEqual(ids(dream, "snie"), ["sen"]);
  assert.deepEqual(ids(dream, "rece"), ["reka"]);

  // To samo, gdy w bibliotece stoi i sama ta forma. Tekst z „rąk” pasuje do „rak” postacią, jak każde
  // słowo różniące się tylko znakami, ale nie robi z „rak” całej odmiany ręki — ani odwrotnie.
  const mixed = indexOf(
    library([
      work("rak", "Dziennik", "", "Pod kamieniem siedział rak."),
      work("raka", "Dziennik", "", "Złowił raka."),
      work("wolnych-rak", "Dziennik", "", "Nie miał wolnych rąk."),
      work("reke", "Dziennik", "", "Podał jej rękę."),
      work("swiat", "Dziennik", "", "Cały świat stanął w miejscu."),
      work("swiata", "Dziennik", "", "Objechał pół świata."),
      work("do-swiat", "Dziennik", "", "Do świąt zostały dwa dni."),
      work("swieta", "Dziennik", "", "Święta minęły spokojnie."),
      work("zeby", "Dziennik", "", "Wstał, żeby zamknąć okno."),
      work("bolaly-zeby", "Dziennik", "", "Rano bolały go zęby."),
      work("zebami", "Dziennik", "", "Zgrzytał zębami przez sen."),
    ]),
  );
  const among = (query: string) => new Set(ids(mixed, query));
  assert.deepEqual(among("rak"), new Set(["rak", "raka", "wolnych-rak"]));
  assert.deepEqual(among("raka"), new Set(["rak", "raka"]));
  assert.deepEqual(among("rąk"), new Set(["wolnych-rak", "reke", "rak"]));
  assert.deepEqual(among("ręka"), new Set(["wolnych-rak", "reke"]));
  assert.deepEqual(among("swiat"), new Set(["swiat", "swiata", "do-swiat"]));
  assert.deepEqual(among("świat"), new Set(["swiat", "swiata", "do-swiat"]));
  assert.deepEqual(among("świąt"), new Set(["do-swiat", "swieta", "swiat"]));
  assert.deepEqual(among("święto"), new Set(["do-swiat", "swieta"]));
  assert.deepEqual(among("zeby"), new Set(["zeby", "bolaly-zeby"]));
  assert.deepEqual(among("żeby"), new Set(["zeby", "bolaly-zeby"]));
  assert.deepEqual(among("zęby"), new Set(["bolaly-zeby", "zebami", "zeby"]));
  assert.deepEqual(among("ząb"), new Set(["bolaly-zeby", "zebami"]));
  // słowo wpisane ze znakami stoi przed tym, które różni się tylko nimi
  assert.equal(ids(mixed, "rąk")[0], "wolnych-rak");
  assert.equal(ids(mixed, "świat")[0], "swiat");
  assert.equal(ids(mixed, "świąt")[0], "do-swiat");
  assert.equal(ids(mixed, "zęby")[0], "bolaly-zeby");
  // a zapis bez znaków dalej prowadzi przez słowo ze znakami do całej jego odmiany
  const reading = indexOf(library([work("czyta", "Dziennik", "", "Siedział, czytając list."), work("czytal", "Dziennik", "", "Czytał do późna.")]));
  assert.deepEqual(new Set(ids(reading, "czytajac")), new Set(["czyta", "czytal"]));
  const text = "Złowił raka i nie miał wolnych rąk, bo w ręku trzymał wiadro.";
  assert.deepEqual(matchRanges(text, mixed.highlighter("rak")).map(([from, to]) => text.slice(from, to)), ["raka", "rąk"]);
});

test("szukanie: słowa bez liter i same końcówki nie pasują do siebie nawzajem", () => {
  const lib = library([work("a", "Dziennik", "", "Dziwny zapis: e \u0301 oraz \u0308 koniec."), work("b", "Listy", "", "Skrót ęł w notatce.")]);
  const index = indexOf(lib);
  // sam znak akcentu nie jest słowem, a „ął” nie jest formą „ęł”
  assert.deepEqual(ids(index, "\u0301"), []);
  assert.equal(index.search("\u0301").empty, true);
  assert.deepEqual(ids(index, "ął"), []);
  assert.deepEqual(ids(index, "ęł"), ["b"]);
  assert.deepEqual(matchRanges("a \u0301 b", index.highlighter("\u0308")), []);
  // filtr, z którego po zdjęciu znaków nic nie zostaje, nie pasuje do całej biblioteki
  assert.equal(index.search("w:\u0301").total, 0);
  assert.equal(index.search("#\u0301").total, 0);
  assert.equal(index.search("miejsce:\u0301").total, 0);
  assert.equal(index.search("w:listy").total, 1);
  // znak przy literze dalej należy do słowa
  const decomposed = "z\u0307o\u0301\u0142w";
  const turtle = indexOf(library([work("z", "Dziennik", "", `Stary ${decomposed} spał.`)]));
  assert.deepEqual(ids(turtle, "żółw"), ["z"]);
  assert.deepEqual(matchRanges(`Stary ${decomposed} spał.`, turtle.highlighter("żółw")), [[6, 6 + decomposed.length]]);
});

test("szukanie: kartę postaci znajduje także inna nazwa z karty", () => {
  const card = work("lena", "Kantor", "Lena", "Trzydzieści cztery lata, mówi mało.", { role: "note", card: "character", aliases: ["kasjerka", "pani Mroz"] });
  const index = indexOf(library([LATARNIA, card]));
  assert.deepEqual(ids(index, "kasjerka"), ["lena"]);
  assert.deepEqual(ids(index, "kasjerki"), ["lena"], "w odmianie, jak każde słowo");
  assert.deepEqual(ids(index, '"pani mroz"'), ["lena"]);
  assert.deepEqual(ids(index, "bibliotekarka"), []);
  // Karta zamieniona z powrotem w zwykłą notatkę zachowuje inne nazwy, ale autor ich już nie widzi: nie szukają.
  const plain = work("lena", "Kantor", "Lena", "Trzydzieści cztery lata, mówi mało.", { role: "note", aliases: ["kasjerka"] });
  assert.deepEqual(ids(indexOf(library([LATARNIA, plain])), "kasjerka"), []);
  assert.deepEqual(ids(indexOf(library([LATARNIA, { ...card, role: "manuscript" }])), "kasjerka"), [], "rozdział rękopisu nie jest kartą");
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

test("szukanie: zapytanie większe niż plan nie gubi wykluczeń i nie zwraca całej biblioteki", () => {
  const words = Array.from({ length: 30 }, (_, n) => `znak${n + 10}`);
  const index = indexOf(
    library([work("a", "Dziennik", "", `${words.join(" ")} statek`), work("b", "Dziennik", "", words.join(" ")), work("c", "Dziennik", "", "Zupełnie inny tekst.")]),
  );
  // trzydzieści słów i wykluczenie: wykluczenie ma pierwszeństwo przed ostatnim słowem
  assert.deepEqual(ids(index, `${words.join(" ")} -statek`), ["b"]);
  assert.deepEqual(ids(index, `${words.slice(0, 29).join(" ")} -statek`), ["b"]);
  // jedna grupa LUB, która się nie mieści: nie ma czego szukać, więc nie ma wyników
  const absent = Array.from({ length: 31 }, (_, n) => `nieobecne${n}`).join(" LUB ");
  const none = index.search(absent);
  assert.equal(none.total, 0);
  assert.equal(none.empty, false);
  assert.equal(index.search(Array.from({ length: 30 }, (_, n) => `nieobecne${n}`).join(" LUB ")).total, 0);
  // taka grupa nie zatrzymuje słów, które stoją po niej
  assert.deepEqual(ids(index, `${absent} inny`), ["c"]);
  assert.deepEqual(ids(index, `inny ${absent}`), ["c"]);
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
  // podpowiedź przychodzi tylko razem z wynikami: zawężenie, w którym podobnego słowa nie ma, zostaje bez niej
  for (const out of [index.search("latrania", { shelves: ["Listy"] }), index.search("latrania w:listy"), index.search("latrania -mgła -żółw")]) {
    assert.equal(out.total, 0);
    assert.deepEqual(out.corrections, []);
  }
  // słowo wpisane dwa razy to jedna podpowiedź
  assert.deepEqual(index.search("latrania latrania").corrections, [{ from: "latrania", to: "latarnia" }]);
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
  // początek etykiety wystarcza; w cudzysłowie liczy się cała nazwa, także wielowyrazowa
  const tagged = indexOf(library([work("t1", "Teczka", "Jeden", "Pierwszy.", { tags: ["sen"] }), work("t2", "Teczka", "Dwa", "Drugi.", { tags: ["sennik", "Biała noc"] })]));
  assert.deepEqual(ids(tagged, "#sen").sort(), ["t1", "t2"]);
  assert.deepEqual(ids(tagged, '#"sen"'), ["t1"]);
  assert.deepEqual(ids(tagged, '#"biała noc"'), ["t2"]);
  assert.deepEqual(ids(tagged, "etykieta:„Biala noc”"), ["t2"]);
  assert.deepEqual(ids(tagged, '#"biała"'), []);
  assert.deepEqual(parseQuery('#"sen" -#"sennik"').filters.exactTags, ["sen"]);
  assert.deepEqual(parseQuery('#"sen" -#"sennik"').filters.notTags, ["sennik"]);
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

test("szukanie: etap pracy i miejsce w książce jako filtry, także z minusem i w trakcie pisania", () => {
  const filters = (query: string, typing = false) => {
    const f = parseQuery(query, typing).filters;
    return { statuses: f.statuses, notStatuses: f.notStatuses, roles: f.roles, notRoles: f.notRoles };
  };
  // nazwy takie, jak pokazuje je aplikacja: z polskimi znakami albo bez, w paru odmianach, wielkość liter dowolna
  assert.deepEqual(filters("etap:szkic Etap:Pomysł etap:redakcji etap:GOTOWE etap:brak"), { statuses: ["draft", "idea", "revision", "done", "none"], notStatuses: [], roles: [], notRoles: [] });
  assert.deepEqual(filters("rola:rękopis rola:notatki rola:odlozone -rola:notatka -etap:gotowy"), { statuses: [], notStatuses: ["done"], roles: ["manuscript", "note", "cut"], notRoles: ["note"] });
  // początek nazwy wystarcza, więc filtr działa, zanim autor skończy pisać
  assert.deepEqual(filters("etap:sz", true).statuses, ["draft"]);
  assert.deepEqual(filters("rola:n", true).roles, ["note"]);
  assert.equal(parseQuery("etap:szkic").empty, false);
  assert.equal(parseQuery("-rola:notatka").empty, false);
  // „etap” i „rola” to też zwykłe słowa: z nieznaną nazwą zostają w zapytaniu oba, jak zanim stały się kluczami
  const words = (query: string, typing = false) => parseQuery(query, typing).groups.map((group) => group[0]?.words[0]);
  assert.deepEqual(words("etap:kiedyś"), ["etap", "kiedyś"]);
  assert.deepEqual(words("rola:ojca w rodzinie"), ["rola", "ojca", "w", "rodzinie"]);
  assert.deepEqual(filters("etap:kiedyś"), { statuses: [], notStatuses: [], roles: [], notRoles: [] });
  // przecinek albo kropka przyklejone do nazwy nie robią z niej innego słowa
  assert.deepEqual(filters("etap:gotowe, potem"), { statuses: ["done"], notStatuses: [], roles: [], notRoles: [] });
  assert.deepEqual(words("etap:gotowe, potem"), ["potem"]);
  assert.deepEqual(filters("rola:notatka."), { statuses: [], notStatuses: [], roles: ["note"], notRoles: [] });
  // sam znak po dwukropku nie jest nazwą
  assert.deepEqual(filters("etap:,"), { statuses: [], notStatuses: [], roles: [], notRoles: [] });

  const szkic = work("a", "Powieść", "Rozdział o burzy", "Burza przyszła od morza.", { status: "draft" });
  const gotowy = work("b", "Powieść", "Rozdział o ciszy", "Po burzy była cisza.", { status: "done" });
  const notatka = work("c", "Powieść", "Postacie", "Latarnik boi się burzy.", { role: "note" });
  const odlozony = work("d", "Powieść", "Wycięta scena", "Burza zrywa dach.", { role: "cut", status: "draft" });
  const wpis = work("e", "Dziennik", "", "Burza nad zatoką.", { date: "2026-08-01" });
  const zapisek: Capture = { id: "z", kind: "text", text: "Burza: sprawdzić, jak brzmi grom nad wodą.", blobs: [], status: "ready", at: "2026-08-02T10:00:00.000Z", device: "Telefon" };
  const index = indexOf(library([szkic, gotowy, notatka, odlozony, wpis], [zapisek]));
  const found = (query: string) => ids(index, query).sort();
  assert.deepEqual(found("burza"), ["a", "b", "c", "d", "e", "z"]);
  assert.deepEqual(found("burza etap:szkic"), ["a", "d"]);
  assert.deepEqual(found("burza etap:szkic etap:gotowe"), ["a", "b", "d"]);
  // filtr, który wymaga etapu albo miejsca w książce, zostawia zapiski z boku: mają je tylko teksty
  assert.deepEqual(found("burza etap:brak"), ["c", "e"]);
  assert.deepEqual(found("burza rola:rękopis"), ["a", "b", "e"]);
  assert.deepEqual(found("burza rola:notatka"), ["c"]);
  assert.deepEqual(found("burza rola:odłożone etap:szkic"), ["d"]);
  // minus wyklucza teksty, a zapiskowi nie ma czego odmówić
  assert.deepEqual(found("burza -etap:gotowe"), ["a", "c", "d", "e", "z"]);
  assert.deepEqual(found("burza -rola:notatka -rola:odłożone"), ["a", "b", "e", "z"]);
  // sam filtr, bez słów, jest zapytaniem
  assert.deepEqual(found("etap:gotowe"), ["b"]);
  assert.deepEqual(found("rola:notatka"), ["c"]);
  // samo wykluczenie nie jest pytaniem w oknie szukania, ale lista tekstów zawęża nim to, co już pokazuje
  assert.equal(index.search("-cisza").empty, true);
  assert.deepEqual(ids(index, { ...parseQuery("-cisza"), empty: false }).sort(), ["a", "c", "d", "e", "z"]);
  assert.deepEqual(ids(index, { ...parseQuery("-morza -cisza"), empty: false }).sort(), ["c", "d", "e", "z"]);

  // zmiana etapu dociera do indeksu, choć tytuł i treść zostały te same
  assert.equal(index.sync(library([{ ...szkic, status: "done" }, gotowy, notatka, odlozony, wpis], [zapisek])), true);
  assert.deepEqual(found("burza etap:gotowe"), ["a", "b"]);
});

test("szukanie: tekst bez daty i zapisek liczą się pod dniem, który był u autora", () => {
  // pół godziny po północy w Warszawie to jeszcze poprzedni dzień czasu uniwersalnego
  const night = work("noc", "Teczka", "", "Notatka nocna.", { createdAt: "2026-06-30T22:30:00.000Z", updatedAt: "2026-06-30T22:30:00.000Z" });
  const dated = work("wpis", "Dziennik", "", "Notatka z datą.", { date: "2026-06-30", createdAt: "2026-06-30T22:40:00.000Z", updatedAt: "2026-06-30T22:40:00.000Z" });
  const capture: Capture = { id: "z", kind: "text", text: "Notatka z telefonu.", blobs: [], status: "ready", at: "2026-06-30T22:45:00.000Z", device: "Telefon" };
  const index = indexOf(library([night, dated], [capture]));
  assert.deepEqual(new Set(ids(index, "notatka data:2026-07")), new Set(["noc", "z"]));
  assert.deepEqual(new Set(ids(index, "notatka data:2026-07-01")), new Set(["noc", "z"]));
  // data wpisana przez autora jest ważniejsza niż chwila założenia
  assert.deepEqual(ids(index, "notatka data:2026-06"), ["wpis"]);
  assert.deepEqual(ids(index, "notatka do:2026-06-30"), ["wpis"]);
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
  // wyrażenie z bardzo długim słowem i słowo w jego środku: fragment sięga do końca wyróżnienia
  const token = "x".repeat(150);
  const stretched = `${"wstęp ".repeat(40)}alfa beta ${token} gamma${" koniec".repeat(40)}`;
  const wide = indexOf(library([work("p", "Dziennik", "", stretched)])).search(`"alfa beta ${token} gamma" beta`).hits[0]?.snippets[0];
  assert.ok(wide);
  assert.deepEqual(wide.marks.map(([from, to]) => wide.text.slice(from, to)), [`alfa beta ${token} gamma`]);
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
  // słowo, którego autor nie dokończył: wyróżnienie umie je przeczytać tak samo jak lista wyników
  const typed = (query: string) => matchRanges(text, index.highlighter(query, true)).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(marks("latarnik"), ["Latarnikowi"]);
  assert.deepEqual(marks("lat"), []);
  assert.deepEqual(typed("lat"), ["latarnia", "latarnie", "Latarnikowi"]);
  assert.deepEqual(typed("stare lat"), ["latarnia", "stare", "latarnie", "Latarnikowi"]);
  assert.deepEqual(typed("lat "), [], "po odstępie słowo jest już całe");
  assert.deepEqual(index.highlighter("falo", true), index.search("falo", { typing: true }).highlighter);
});

test("wyróżnianie w otwartym tekście: to samo czytanie zapytania, w którym tekst trafił na listę", () => {
  const years = work("lata", "Dziennik", "", "Minęło sto lat i nikt nie przyszedł.");
  const lamp = work("lampa", "Dziennik", "", "Stara latarnia zgasła. Po latarni został słup.");
  const both = work("oba", "Dziennik", "", "Od stu lat stoi tu latarnia.");
  const index = indexOf(library([years, lamp, both, LATARNIA]));
  const marked = (query: string, target: Work) => matchRanges(target.text, index.highlighterIn(query, target.id)).map(([from, to]) => target.text.slice(from, to));
  // „lat” jest całym słowem w jednym tekście, a w drugim tylko początkiem słowa: lista w trakcie pisania pokazuje oba
  assert.deepEqual(new Set(ids(index, "lat", { typing: true })), new Set(["lata", "lampa", "oba", "latarnia"]));
  assert.deepEqual(new Set(ids(index, "lat")), new Set(["lata", "oba"]));
  assert.deepEqual(marked("lat", lamp), ["latarnia", "latarni"]);
  // tekst, który ma całe słowo, dostaje wyróżnienie całego słowa, tak jak po przerwie w pisaniu
  assert.deepEqual(marked("lat", years), ["lat"]);
  assert.deepEqual(marked("lat", both), ["lat"]);
  // chyba że autor wybrał na liście miejsce, w którym stoi dopiero dłuższe słowo: wtedy lista czytała początek słowa
  const markedAt = (query: string, target: Work, word: string) => matchRanges(target.text, index.highlighterIn(query, target.id, target.text.indexOf(word))).map(([from, to]) => target.text.slice(from, to));
  assert.deepEqual(markedAt("lat", both, "latarnia"), ["lat", "latarnia"]);
  assert.deepEqual(markedAt("lat", both, "lat"), ["lat"]);
  assert.deepEqual(markedAt("lat", both, "stoi"), ["lat"], "miejsce bez trafienia niczego nie zmienia");
  // dwa słowa, drugie niedokończone
  assert.deepEqual(marked("słup lat", lamp), ["latarnia", "latarni", "słup"]);
  assert.deepEqual(marked("stoi lat", both), ["lat", "stoi"]);
  // tekst spoza indeksu i zapytanie bez niedokończonego słowa: zwykłe czytanie
  assert.deepEqual(index.highlighterIn("lat", "nie-ma"), index.highlighter("lat"));
  assert.deepEqual(marked("latarnia", lamp), ["latarnia", "latarni"]);

  // zdanie, z którego tekst ma tylko część słów: jak na liście, bez słów pomocniczych
  const sentence = "ile stopni się liczy w tej latarni";
  const listed = index.search(sentence);
  assert.equal(listed.hits.find((hit) => hit.id === "latarnia")?.tier, 2);
  assert.deepEqual(matchRanges(LATARNIA.text, index.highlighterIn(sentence, "latarnia")), matchRanges(LATARNIA.text, listed.highlighter));
  assert.ok(!marked(sentence, LATARNIA).some((word) => ["w", "we", "się", "i"].includes(word.toLowerCase())), marked(sentence, LATARNIA).join(", "));
  // a gdy tekst ma wszystkie słowa, słowo pomocnicze jest jednym z nich
  assert.deepEqual(marked("we mgle", LATARNIA), ["we", "mgle"]);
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

test("indeks na raty: przerwane przejście idzie dalej od miejsca, w którym stanęło", () => {
  const works = Array.from({ length: 40 }, (_, n) => work(`t${n}`, "Dziennik", `Wpis ${n}`, `Wpis numer ${n} o latarni nad morzem.`));
  const lib = library(works);
  // Licznik wyliczeń biblioteki: jedno na całe przejście, a nie jedno na każdy krok.
  let listed = 0;
  const watched: Library = {
    ...lib,
    works: new Proxy(lib.works, {
      ownKeys(target) {
        listed += 1;
        return Reflect.ownKeys(target);
      },
    }),
  };
  const index = new SearchIndex();
  let steps = 1;
  while (!index.sync(watched, 0)) steps += 1;
  assert.ok(steps >= 20, `kroków: ${steps}`);
  assert.equal(listed, 1, "kolejne kroki nie zaczynają od pierwszego tekstu");
  assert.equal(index.size, 40);
  assert.equal(index.sync(watched, 0), true);
  assert.equal(listed, 1, "bez zmian w bibliotece nie ma czego przeglądać");
  const all = (from: SearchIndex) => from.search("latarnia", { limit: 100 }).hits.map((hit) => `${hit.id}:${hit.score.toFixed(6)}`).sort();
  assert.deepEqual(all(index), all(indexOf(lib)));

  // przerwane przejście da się dokończyć jednym wołaniem bez limitu czasu
  const hurried = new SearchIndex();
  for (let n = 0; n < 10; n++) assert.equal(hurried.sync(lib, 0), false);
  assert.ok(hurried.size >= 10 && hurried.size < 40, `tekstów: ${hurried.size}`);
  assert.equal(hurried.sync(lib), true);
  assert.deepEqual(all(hurried), all(indexOf(lib)));

  // biblioteka zmieniona w pół drogi: nowe przejście kończy na jej nowym stanie
  const half = new SearchIndex();
  for (let n = 0; n < 10; n++) assert.equal(half.sync(lib, 0), false);
  const capture: Capture = { id: "z", kind: "text", text: "Zapisek o latarni.", blobs: [], status: "ready", at: "2026-08-01T10:00:00.000Z", device: "Telefon" };
  const next = library(
    [...works.slice(1, 30), { ...(works[30] as Work), text: "Zupełnie inna treść o wielorybie." }, work("nowy", "Dziennik", "", "Dopisany później tekst o żółwiu.")],
    [capture],
  );
  while (!half.sync(next, 0));
  assert.equal(half.size, 32);
  assert.deepEqual(ids(half, "wieloryb"), ["t30"]);
  assert.deepEqual(ids(half, "żółw"), ["nowy"]);
  assert.deepEqual(all(half), all(indexOf(next)));
  assert.ok(!ids(half, "latarnia", { limit: 100 }).includes("t0"), "tekst usunięty w pół drogi znika z indeksu");
  // powrót do poprzedniej biblioteki to znowu nowe przejście
  while (!half.sync(lib, 0));
  assert.deepEqual(all(half), all(indexOf(lib)));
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

  // okno zaczęte na pustej linii między akapitami: położenie wskazuje pierwszy znak fragmentu, nie koniec linii przed nim
  const paragraphs = work("akapity", "Dziennik", "Akapity", `${filler.repeat(30)}\n\n${filler.repeat(6)}Wieczorem widziałem delfina tuż za falochronem.\n\n${filler.repeat(40)}`);
  const single = library([paragraphs]);
  const [dolphin] = findPassages(indexOf(single), single, ["delfin"]);
  assert.ok(dolphin);
  assert.match(dolphin.text, /^Padało i wiało/);
  assert.equal(paragraphs.text.slice(dolphin.from, dolphin.from + dolphin.text.length), dolphin.text);

  // trzecie okno spina dwa dotąd osobne: do Claude idzie jeden fragment, a nie dwa zachodzące na siebie
  const bridge = work("most", "Dziennik", "Most", `${filler.repeat(15)}Rano przypłynął kuter. ${filler.repeat(12)}W południe zgasła latarnia. ${filler.repeat(12)}Wieczorem kuter odpłynął. ${filler.repeat(15)}`);
  const joined = library([bridge]);
  const apart = findPassages(indexOf(joined), joined, ["kuter"]);
  assert.equal(apart.length, 2, "dwa odległe miejsca to dwa fragmenty");
  const bridged = findPassages(indexOf(joined), joined, ["kuter", "latarnia"]);
  assert.equal(bridged.length, 1);
  assert.match(bridged[0]?.text ?? "", /przypłynął kuter[\s\S]*zgasła latarnia[\s\S]*kuter odpłynął/);
  assert.equal(bridge.text.slice(bridged[0]?.from, (bridged[0]?.from ?? 0) + (bridged[0]?.text.length ?? 0)), bridged[0]?.text);

  // dopytanie: miejsca wskazane przez poprzednią odpowiedź idą pierwsze, choć nowe słowa ich nie znajdują
  const carried = findPassages(index, lib, ["żółw"], { carry: [{ workId: "dlugi", at: long.text.indexOf("Wieczorem zobaczyłem wieloryba") }, { workId: "list", at: 0 }] });
  assert.deepEqual(carried.map((passage) => passage.workId), ["dlugi", "list", "sen"]);
  assert.match(carried[0]?.text ?? "", /wieloryba/);
  assert.equal(long.text.slice(carried[0]?.from, (carried[0]?.from ?? 0) + (carried[0]?.text.length ?? 0)), carried[0]?.text);
  // to samo miejsce znalezione jeszcze raz przez nowe słowa nie idzie dwa razy
  assert.deepEqual(findPassages(index, lib, ["wieloryb"], { carry: [{ workId: "dlugi", at: long.text.indexOf("Wieczorem zobaczyłem wieloryba") }] }).map((passage) => passage.workId), ["dlugi"]);
  // kosz, nieznany tekst i tekst spoza zawężenia nie wracają, a miejsce za końcem tekstu (tekst tymczasem skrócono) wskazuje jego koniec
  assert.deepEqual(findPassages(index, lib, [], { carry: [{ workId: "kosz", at: 0 }, { workId: "nie-ma", at: 0 }, { workId: "__proto__", at: 0 }] }), []);
  assert.deepEqual(findPassages(index, lib, [], { shelves: ["Sennik"], carry: [{ workId: "list", at: 0 }, { workId: "sen", at: 0 }] }).map((passage) => passage.workId), ["sen"]);
  const past = findPassages(index, lib, [], { carry: [{ workId: "dlugi", at: long.text.length + 5000 }] });
  assert.equal(past.length, 1);
  assert.equal(long.text.trimEnd().endsWith(past[0]?.text ?? "?"), true);

  assert.equal(locateQuote(LATARNIA.text, "kuter z pocztą"), LATARNIA.text.indexOf("kuter z pocztą"));
  assert.equal(locateQuote(LATARNIA.text, "sto czterdzieści dwa.  Po południu"), LATARNIA.text.indexOf("sto czterdzieści dwa"));
  assert.equal(locateQuote(LATARNIA.text, "tego tu nie ma"), -1);
  // Model bywa, że sam zamyka cytat w cudzysłowie; cudzysłów autora zostaje.
  assert.equal(bareQuote(LATARNIA.text, "„kuter z pocztą”"), "kuter z pocztą");
  assert.equal(bareQuote("Napis „Olszyny” zbladł.", "„Olszyny”"), "„Olszyny”");
  assert.equal(bareQuote(LATARNIA.text, "„tego tu nie ma”"), "„tego tu nie ma”");
});

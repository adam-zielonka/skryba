import assert from "node:assert/strict";
import { test } from "node:test";
import { NEAR_WORDS, SENTENCE_BOUNDS, styleOf } from "../src/index.ts";

/** Zdania tekstu tak, jak je widzi panel stylu: wycięte z oryginału po położeniach. */
const sentences = (text: string) =>
  styleOf(text, { longest: 1000 })
    .longest.sort((a, b) => a.from - b.from)
    .map((sentence) => text.slice(sentence.from, sentence.to));

const echoes = (text: string, near?: number) => styleOf(text, { near }).echoes.map((echo) => [echo.word, echo.ranges.map(([from, to]) => text.slice(from, to))]);

test("styl: zdania kończy kropka, pytajnik, wykrzyknik i wielokropek przed wielką literą", () => {
  assert.deepEqual(sentences("Latarnik nie lubił mgły. Mówił o niej rzadko! Dlaczego? Nie wiem... Może dlatego, że… sam nie wie."), [
    "Latarnik nie lubił mgły.",
    "Mówił o niej rzadko!",
    "Dlaczego?",
    "Nie wiem...",
    "Może dlatego, że… sam nie wie.",
  ]);
  // Cudzysłów, nawias i znacznik wyróżnienia zamykają zdanie razem z kropką.
  assert.deepEqual(sentences("„Wróć”. Napisał to raz. (Tak było.) Potem *naprawdę?* Tak."), ["„Wróć”.", "Napisał to raz.", "(Tak było.)", "Potem *naprawdę?*", "Tak."]);
});

test("styl: skrót, inicjał i liczba z kropką nie kończą zdania", () => {
  assert.deepEqual(sentences("Prof. Nowak przyjechał ok. 5 po południu, np. Kraków mu się podobał. J. Kowalski mieszkał przy ul. Długiej."), [
    "Prof. Nowak przyjechał ok. 5 po południu, np. Kraków mu się podobał.",
    "J. Kowalski mieszkał przy ul. Długiej.",
  ]);
  assert.deepEqual(sentences("Punkty 1. 2. i 3. są gotowe. W roku 1920. Potem na s. 12 napisał o tym w XX w. Polska była wtedy inna."), [
    "Punkty 1. 2. i 3. są gotowe.",
    "W roku 1920.",
    "Potem na s. 12 napisał o tym w XX w.",
    "Polska była wtedy inna.",
  ]);
  // „Itd.” najczęściej kończy zdanie, a liczba dziesiętna i adres nie mają po kropce odstępu.
  assert.deepEqual(sentences("Kupił chleb, mleko itd. Wrócił o 15.30 i zajrzał na www.example.org po 3.5 godziny."), ["Kupił chleb, mleko itd.", "Wrócił o 15.30 i zajrzał na www.example.org po 3.5 godziny."]);
});

test("styl: słowo, które bywa skrótem, kończy zdanie jak każde inne", () => {
  // „ust”, „os”, „rys” i „OK” to zwykłe słowa; skrótem są tylko przed liczbą. „Tłum” skrótem tu nie jest wcale.
  assert.deepEqual(sentences("Zebrał się tłum. Ktoś krzyknął. Nie odrywał wzroku od jej ust. Potem wyszedł."), [
    "Zebrał się tłum.",
    "Ktoś krzyknął.",
    "Nie odrywał wzroku od jej ust.",
    "Potem wyszedł.",
  ]);
  assert.deepEqual(sentences("Bał się os. Potem przestał. Szyba była pełna rys. Nikt jej nie wymienił. – OK. Zrobię to jutro."), [
    "Bał się os.",
    "Potem przestał.",
    "Szyba była pełna rys.",
    "Nikt jej nie wymienił.",
    "– OK.",
    "Zrobię to jutro.",
  ]);
  assert.deepEqual(sentences("Zajrzał do ust. 2 umowy i na rys. 3, a potem czekał ok. 5 minut na os. 1000-lecia."), ["Zajrzał do ust. 2 umowy i na rys. 3, a potem czekał ok. 5 minut na os. 1000-lecia."]);
});

test("styl: jedna wielka litera po zwykłym słowie kończy zdanie, a inicjał przed nazwiskiem nie", () => {
  assert.deepEqual(sentences("To był plan B. Potem przyszedł plan C. Rozmawiałem z M. Powiedziała, że wróci."), ["To był plan B.", "Potem przyszedł plan C.", "Rozmawiałem z M.", "Powiedziała, że wróci."]);
  // Inicjał stoi na początku zdania, po innym inicjale, po skrócie albo po imieniu.
  assert.deepEqual(sentences("J. R. Kowalski mieszkał obok. Prof. A. Nowak też. Jan K. Wiśniewski przyjechał później, a Józef K. wstał."), [
    "J. R. Kowalski mieszkał obok.",
    "Prof. A. Nowak też.",
    "Jan K. Wiśniewski przyjechał później, a Józef K. wstał.",
  ]);
});

test("styl: kropka po adresie strony, niemiecki cudzysłów i emotikon między zdaniami kończą zdanie", () => {
  assert.deepEqual(sentences("Zobacz https://example.org/strona. Potem wróć."), ["Zobacz https://example.org/strona.", "Potem wróć."]);
  assert.deepEqual(sentences("Powiedział: „Wracam.“ Potem wyszedł."), ["Powiedział: „Wracam.“", "Potem wyszedł."]);
  assert.deepEqual(sentences("Udało się. 🎉 Jutro piszę dalej.").length, 2);
  assert.equal(styleOf("Udało się. 🎉 Jutro piszę dalej.").words, 5);
});

test("styl: kwestia dialogu z didaskaliami to jedno zdanie", () => {
  assert.deepEqual(sentences("– Idziemy? – zapytała Anna. – Nie wiem. Może jutro.\n– Jutro będzie za późno – powiedział i wyszedł."), [
    "– Idziemy? – zapytała Anna.",
    "– Nie wiem.",
    "Może jutro.",
    "– Jutro będzie za późno – powiedział i wyszedł.",
  ]);
});

test("styl: liczy się proza, bez nagłówków, kodu, tabel, adresów i znaczników listy", () => {
  const text = [
    "# Tytuł, który nie jest zdaniem",
    "",
    "Pierwsze zdanie prozy. Drugie z `kodem w środku` i adresem https://example.org/a.b?c=1 oraz <b>znacznikiem</b>.",
    "",
    "```",
    "To jest kod. Nie zdanie.",
    "```",
    "",
    "> Cytat też jest prozą.",
    "- [ ] punkt listy",
    "12. numerowany punkt",
    "",
    "| tabela | nie |",
    "|---|---|",
    "",
    "* * *",
    "",
    "Po przerwie. <!-- uwaga dla siebie --> Koniec.",
  ].join("\n");
  assert.deepEqual(sentences(text), [
    "Pierwsze zdanie prozy.",
    "Drugie z `kodem w środku` i adresem https://example.org/a.b?c=1 oraz <b>znacznikiem</b>.",
    "Cytat też jest prozą.",
    "punkt listy",
    "numerowany punkt",
    "Po przerwie.",
    "Koniec.",
  ]);
  const report = styleOf(text);
  // Słowa z kodu, adresu i komentarza się nie liczą: „Drugie z … i adresem … oraz znacznikiem”.
  assert.equal(report.longest[0]?.words, 6);
  assert.equal(report.words, 3 + 6 + 4 + 2 + 2 + 2 + 1);
  assert.equal(report.sentences, 7);
});

test("styl: długość zdania liczy słowa tak jak licznik edytora, a przedziały sumują się do liczby zdań", () => {
  const text = "Biało-czerwony sztandar wisiał. Tak. A potem długo, bardzo długo nic się nie działo, aż w końcu ktoś otworzył okno i wpuścił do środka zimne powietrze znad zatoki, które pachniało solą.";
  const report = styleOf(text);
  assert.deepEqual(
    report.longest.map((sentence) => sentence.words),
    [26, 3, 1],
  );
  assert.equal(report.words, 30);
  assert.equal(report.mean, 10);
  assert.equal(report.median, 3);
  assert.equal(SENTENCE_BOUNDS.length + 1, report.lengths.length);
  assert.deepEqual(report.lengths, [2, 0, 0, 1, 0]);
  assert.equal(
    report.lengths.reduce((sum, count) => sum + count, 0),
    report.sentences,
  );
  // Pusty tekst i sam nagłówek nie mają czego liczyć.
  assert.deepEqual(styleOf(""), { words: 0, sentences: 0, mean: 0, median: 0, lengths: [0, 0, 0, 0, 0], longest: [], echoes: [], frequent: [] });
  assert.equal(styleOf("# Tylko tytuł").sentences, 0);
});

test("styl: powtórzenie w sąsiedztwie łączy odmiany słowa i pomija słowa pomocnicze", () => {
  const text = "Dom stał pusty; w domu nie było nikogo, a za domem szumiało morze. Na stole leżał list i na stole stała lampa.";
  assert.deepEqual(echoes(text), [
    ["dom", ["Dom", "domu", "domem"]],
    ["stał", ["stał", "stała"]],
    ["stole", ["stole", "stole"]],
  ]);
  // „W”, „na”, „nie”, „było” stoją wszędzie i powtórzeniem nie są; „bardzo” i „już” to wybór autora.
  assert.deepEqual(echoes("Bardzo chciał wrócić, ale to było bardzo trudne i już nie było na to czasu, już nie."), [
    ["bardzo", ["Bardzo", "bardzo"]],
    ["już", ["już", "już"]],
  ]);
  const report = styleOf(text);
  assert.deepEqual(report.echoes[0]?.forms, ["dom", "domu", "domem"]);
  assert.equal(typeof report.echoes[0]?.stem, "string");
});

test("styl: słowa różne tylko polskimi znakami to różne słowa, a odmiana z wymianą głosek zostaje jednym", () => {
  // Stemmer zdejmuje polskie znaki, więc „sąd” i „sad”, „pięć” i „piec”, „łaska” i „laska” mają wspólny rdzeń.
  const mixed = "Kat stał w kącie celi. W sadzie zebrał się sąd. Pięć osób grzało się przy piecu, a laska leżała obok. To była łaska.";
  assert.deepEqual(echoes(mixed, 60), []);
  assert.deepEqual(styleOf(mixed).frequent, []);
  // Te same słowa wracają naprawdę: każde liczy się osobno.
  assert.deepEqual(echoes("W sadzie rosły jabłonie. Sąd zebrał się rano. Za sadem płynęła rzeka, a sądu nikt nie słuchał.", 60), [
    ["sadzie", ["sadzie", "sadem"]],
    ["sąd", ["Sąd", "sądu"]],
  ]);
  // Odmiana wymienia „ą” z „ę”, „ó” z „o” i zmiękcza spółgłoskę na końcu tematu; końcówka też może mieć ogonek.
  assert.deepEqual(echoes("Podał jej rękę. Rąk nie cofnęła, choć ręka drżała.", 60), [["rękę", ["rękę", "Rąk", "ręka"]]]);
  assert.deepEqual(echoes("Stół stał krzywo. Na stole leżał chleb, pod stołem pies.", 60), [["stół", ["Stół", "stole", "stołem"]]]);
  assert.deepEqual(echoes("Mgła przyszła o świcie. We mgle zniknął port, a za mgłą morze.", 60), [["mgła", ["Mgła", "mgle", "mgłą"]]]);
  assert.deepEqual(echoes("Koń stanął. Konia nikt nie poganiał, bo koniem był dobrym.", 60), [["koń", ["Koń", "Konia", "koniem"]]]);
  // Forma nieregularna nie zaczyna się od rdzenia: zostaje przy swoim słowie.
  assert.deepEqual(echoes("Miał dziwny sen. Ze snu wyrwał go dzwonek, a we śnie biegł.", 60), [["sen", ["sen", "snu", "śnie"]]]);
});

test("styl: powtórzeniem jest tylko słowo, które wraca blisko", () => {
  const far = `Latarnia świeciła nad portem. ${"Morze szumiało za oknem i nikt nie spał tej nocy spokojnie. ".repeat(4)}Latarnia zgasła nad ranem.`;
  assert.deepEqual(
    echoes(far).filter(([word]) => word === "latarnia"),
    [],
  );
  assert.deepEqual(
    echoes(far, 60).filter(([word]) => word === "latarnia"),
    [["latarnia", ["Latarnia", "Latarnia"]]],
  );
  assert.ok(NEAR_WORDS < 60);
  // Trzy wystąpienia w dwóch miejscach tekstu to dwa osobne powtórzenia, każde ze swoimi położeniami.
  const twice = `Okno było otwarte, a przez okno wpadał wiatr. ${"Nikt tego dnia nie przyszedł ani nie zadzwonił do drzwi. ".repeat(5)}Zamknął okno i długo patrzył w okno.`;
  const found = styleOf(twice).echoes.filter((echo) => echo.word === "okno");
  assert.equal(found.length, 2);
  assert.ok((found[0]?.ranges[1]?.[0] ?? 0) < (found[1]?.ranges[0]?.[0] ?? 0));
});

test("styl: nagłówek i przerwa między scenami rozdzielają sąsiadów", () => {
  assert.deepEqual(echoes("Zgasił lampę.\n\n***\n\nLampa stała na stole."), []);
  assert.deepEqual(echoes("Zgasił lampę.\n\n## Rano\n\nLampa stała na stole."), []);
  assert.deepEqual(echoes("Zgasił lampę.\n\nLampa stała na stole."), [["lampę", ["lampę", "Lampa"]]]);
});

test("styl: imiona, nazwy i skrótowce nie są powtórzeniami ani najczęstszymi słowami", () => {
  const text = "Rano przyszła Anna. Anna usiadła, a potem Anna wyszła i wróciła z Anną. W ZUS powiedzieli, że ZUS nie wie. Wieczorem zajrzała pani Róża. Róża spojrzała na Annę, a na stole stała róża obok drugiej róży.";
  // „Róża” jest tu imieniem (pada wielką literą w środku zdania), a „róża” zwykłym słowem.
  assert.deepEqual(echoes(text), [["róża", ["róża", "róży"]]]);
  assert.deepEqual(
    styleOf(text).frequent.map((word) => word.word),
    ["róża"],
  );
  // Wielka litera na początku zdania o niczym nie przesądza: słowo liczy się zwyczajnie.
  assert.deepEqual(echoes("Drzwi skrzypnęły. Drzwi były stare."), [["drzwi", ["Drzwi", "Drzwi"]]]);
});

test("styl: najczęstsze słowa liczą się rodzinami, od najczęstszego, bez słów pomocniczych", () => {
  const text = "Morze było szare. Nad morzem wisiała mgła, a mgła nad morzem to zwykła rzecz. Rybacy znali morze i znali mgłę, i nie bali się ani jej, ani jego.";
  const report = styleOf(text);
  assert.deepEqual(
    report.frequent.map((word) => [word.word, word.count]),
    [
      // Dwie postaci padają po dwa razy: nazwą rodziny jest ta, która stoi w tekście pierwsza.
      ["morze", 4],
      ["mgła", 3],
      ["znali", 2],
    ],
  );
  const sea = report.frequent[0];
  assert.deepEqual(sea?.forms, ["morze", "morzem"]);
  assert.deepEqual(
    sea?.ranges.map(([from, to]) => text.slice(from, to)),
    ["Morze", "morzem", "morzem", "morze"],
  );
  assert.equal(styleOf(text, { frequent: 1 }).frequent.length, 1);
  // Słowo wpisane bez polskich znaków jest tym samym słowem pomocniczym („zeby” to „żeby”), ale słowo
  // z własnymi znakami musi zgadzać się co do litery: „zęby” to nie „żeby”.
  assert.deepEqual(
    styleOf("Zeby tylko zeby byly zdrowe. Zęby bolą, gdy zęby są chore, a oni mają czas i mają chęci.").frequent.map((word) => word.word),
    ["zęby"],
  );
});

test("styl: dziwny tekst nie zatrzymuje liczenia", () => {
  const cases = [
    `Zdanie.${" ".repeat(200_000)}Drugie.`,
    ".".repeat(200_000),
    ". ".repeat(100_000),
    `Tak. ${"- ".repeat(100_000)}`,
    `${"* ".repeat(100_000)}x`,
    "`".repeat(200_000),
    "`a".repeat(100_000),
    "<!--".repeat(50_000),
    "<!-- a -->".repeat(20_000),
    "<a".repeat(100_000),
    `${"> ".repeat(100_000)}x`,
    `${"a".repeat(200_000)}. B`,
    "a\n".repeat(100_000),
    // emotikony między zdaniami, same inicjały i długie słowo przed każdą literą z kropką
    `Tak.${"🎉".repeat(100_000)}nie`,
    `Tak. ${"🎉 ".repeat(100_000)}nie`,
    "A. ".repeat(100_000),
    `${"a".repeat(200_000)} B. ${"C. ".repeat(50_000)}`,
    // adres z samych kropek i setki słów różnych tylko polskimi znakami
    `https://${".".repeat(200_000)}`,
    "sąd sad ".repeat(50_000),
  ];
  for (const text of cases) assert.ok(styleOf(text).sentences >= 0);
  assert.equal(styleOf(`Zdanie.${" ".repeat(200_000)}Drugie.`).sentences, 2);
});

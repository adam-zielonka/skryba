import assert from "node:assert/strict";
import { test } from "node:test";
import { type ReplaceOptions, type ReplaceRule, adaptCase, applyEdits, maskLiterals, parseReplaceQuery, previewReplace, proposeForm, scanReplace } from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

const scan = (text: string, query: string, options: ReplaceOptions = {}) => scanReplace([{ id: "t", text }], parseReplaceQuery(query), options);
const forms = (text: string, query: string, options: ReplaceOptions = {}) => scan(text, query, options).forms.map((form) => [form.shown, form.count, form.match]);
const found = (text: string, query: string, options: ReplaceOptions = {}) => (scan(text, query, options).places.get("t") ?? []).map((place) => place.found);

/** Zamienia wszystkie miejsca wskazanych form i oddaje tekst po zamianie. */
function replaced(text: string, query: string, rules: Record<string, string | ReplaceRule>, options: ReplaceOptions = {}): string {
  const result = scan(text, query, options);
  const map = new Map(Object.entries(rules).map(([key, rule]) => [key, typeof rule === "string" ? { replacement: rule, reference: result.forms.find((form) => form.key === key)?.shown ?? key } : rule]));
  const preview = previewReplace(text, result.places.get("t") ?? [], map, options);
  return applyEdits(
    text,
    preview.filter((place) => !place.same),
  );
}

test("zapytanie: jedno słowo szuka całej rodziny, kilka słów i znaki spoza słowa dosłownie", () => {
  assert.deepEqual(parseReplaceQuery(""), { kind: "empty" });
  assert.deepEqual(parseReplaceQuery("  \n "), { kind: "empty" });
  assert.deepEqual(parseReplaceQuery("  Marta "), { kind: "word", word: "Marta" });
  assert.deepEqual(parseReplaceQuery("1920"), { kind: "word", word: "1920" });
  assert.deepEqual(parseReplaceQuery("pan Kowalski"), { kind: "phrase", phrase: "pan Kowalski" });
  assert.deepEqual(parseReplaceQuery("Marta\nZielna"), { kind: "phrase", phrase: "Marta Zielna" });
  assert.deepEqual(parseReplaceQuery("Anna-Maria"), { kind: "phrase", phrase: "Anna-Maria" });
  assert.deepEqual(parseReplaceQuery("Marta!"), { kind: "phrase", phrase: "Marta!" });
  assert.deepEqual(parseReplaceQuery("..."), { kind: "phrase", phrase: "..." });
  // Ciąg dłuższy niż słowo, które da się odmieniać, szukany jest dosłownie; za długie zapytanie jest przycinane.
  assert.equal(parseReplaceQuery("a".repeat(41)).kind, "phrase");
  assert.equal((parseReplaceQuery(`${"słowo ".repeat(100)}`) as { phrase: string }).phrase.length, 200);
  // Znak, którym kopia do szukania zasłania kod, nie może przyjść z zapytania.
  assert.deepEqual(parseReplaceQuery("Mar\u0000ta"), { kind: "word", word: "Marta" });
});

const MARTA =
  "Marta wstała przed świtem. Latarnik widział Martę z daleka i szedł z Martą aż do domu Marty, a potem długo myślał o Marcie. — Marto! — zawołał. W marcie padało bez przerwy. MARTA nie odpowiedziała. Dwiema Martami nazywano w porcie dwie łodzie.";

test("rodzina form: każda odmiana imienia ze swoją liczbą miejsc, pewne przed niepewnymi", () => {
  assert.deepEqual(forms(MARTA, "Marta"), [
    ["Marta", 2, "exact"],
    ["Martami", 1, "family"],
    ["Martą", 1, "family"],
    ["Martę", 1, "family"],
    ["Marto", 1, "family"],
    ["Marty", 1, "family"],
    // „Marcie” to celownik Marty, ale i „w marcie”: forma stoi na liście jako niepewna, z oboma zapisami.
    ["Marcie", 2, "maybe"],
  ]);
  const result = scan(MARTA, "Marta");
  assert.equal(result.total, 9);
  assert.deepEqual(result.forms[0]?.spellings, [
    { text: "Marta", count: 1 },
    { text: "MARTA", count: 1 },
  ]);
  assert.deepEqual(result.forms.at(-1)?.spellings, [
    { text: "Marcie", count: 1 },
    { text: "marcie", count: 1 },
  ]);
  // Miejsca idą w kolejności tekstu i wskazują dokładnie znalezione słowo.
  const places = result.places.get("t") ?? [];
  assert.deepEqual(
    places.map((place) => MARTA.slice(place.from, place.to)),
    ["Marta", "Martę", "Martą", "Marty", "Marcie", "Marto", "marcie", "MARTA", "Martami"],
  );
  assert.ok(places.every((place, index) => index === 0 || (places[index - 1]?.to ?? 0) <= place.from));
  // Szukanie od innej formy znajduje tę samą rodzinę.
  assert.deepEqual(
    forms(MARTA, "Martę").map(([shown]) => shown),
    ["Martę", "Marta", "Martami", "Martą", "Marto", "Marty", "Marcie"],
  );
});

test("tylko całe słowa: słowo, które jest też początkiem dłuższych słów", () => {
  const text = "Kotara zasłaniała kotłownię, kotlet stygł, a kotka spała. Kot patrzył na kota sąsiadów; z kotem nie było żartów, bo koty pamiętają.";
  assert.deepEqual(found(text, "kot"), ["Kot", "kota", "kotem", "koty"]);
  assert.deepEqual(found("Marta-Anna i Martano, Martak oraz o’Marta.", "Marta"), ["Marta", "Marta"]);
  // Słowo sklejone z liczbą albo z innym alfabetem to inne słowo.
  assert.deepEqual(found("kot2 2kot kotα kot.", "kot"), ["kot"]);
});

test("słowa różne tylko polskim znakiem to różne słowa, a odmiana z wymianą zostaje razem", () => {
  const text = "Sąd odroczył sprawę. W sadzie rosły jabłonie, a sad był stary. Sądu nikt nie pytał. Łaska pańska, laska dziadka i łaski bez.";
  assert.deepEqual(found(text, "sad"), ["sadzie", "sad"]);
  assert.deepEqual(found(text, "sąd"), ["Sąd", "Sądu"]);
  assert.deepEqual(found(text, "laska"), ["laska"]);
  assert.deepEqual(found(text, "łaska"), ["Łaska", "łaski"]);
  // „Ręka” i „rąk”, „stół” i „stołu” różnią się znakiem, ale to jedno słowo.
  assert.deepEqual(found("Ręka w rękę, obie ręce, tyle rąk.", "ręka"), ["Ręka", "rękę", "ręce", "rąk"]);
  assert.deepEqual(found("Stół, na stole, obok stołu.", "stół"), ["Stół", "stole", "stołu"]);
});

test("ruchome e: formy Pawła stoją przy Pawle jako niepewne", () => {
  const text = "Paweł wrócił. Nie było Pawła, dali Pawłowi list, szli z Pawłem i mówili o Pawle. Pawełek spał, a pawilon stał pusty.";
  assert.deepEqual(forms(text, "Paweł"), [
    ["Paweł", 1, "exact"],
    ["Pawle", 1, "maybe"],
    ["Pawła", 1, "maybe"],
    ["Pawłem", 1, "maybe"],
    ["Pawłowi", 1, "maybe"],
  ]);
  assert.deepEqual(
    forms(text, "Pawła").map(([shown, , match]) => [shown, match]),
    [
      ["Pawła", "exact"],
      ["Pawle", "family"],
      ["Pawłem", "family"],
      ["Pawłowi", "family"],
      ["Paweł", "maybe"],
    ],
  );
});

test("wiersz formy pokazuje zapis pisany tak jak zapytanie, a nie ten z początku zdania", () => {
  const text = "Wspomnienia wracały nocą. Lena liczyła wspomnienia. Wspomnienia bolały. WSPOMNIENIA!";
  const row = (query: string) => scan(text, query).forms.map((form) => [form.shown, form.count, form.spellings.map((spelling) => `${spelling.text} ${spelling.count}`).join(", ")]);
  // Rzeczownik szukany małą literą: wielka litera z początku zdania nie trafia do wiersza, choć pada częściej.
  assert.deepEqual(row("wspomnienie"), [["wspomnienia", 4, "Wspomnienia 2, wspomnienia 1, WSPOMNIENIA 1"]]);
  assert.deepEqual(row("Wspomnienie"), [["Wspomnienia", 4, "Wspomnienia 2, wspomnienia 1, WSPOMNIENIA 1"]]);
  assert.deepEqual(row("WSPOMNIENIE"), [["WSPOMNIENIA", 4, "Wspomnienia 2, wspomnienia 1, WSPOMNIENIA 1"]]);
  // Zapisu takiego jak zapytanie nie ma: zostaje najczęstszy.
  assert.deepEqual(
    scan("Marta wstała. Marty nie było, MARTY też.", "marta").forms.map((form) => form.shown),
    ["Marta", "Marty"],
  );
});

test("imię, którego w książce nie ma, i puste zapytanie nie dają ani form, ani miejsc", () => {
  for (const query of ["Kornelia", "", "pani Kornelia"]) {
    const result = scan(MARTA, query);
    assert.deepEqual(result.forms, []);
    assert.equal(result.places.size, 0);
    assert.equal(result.total, 0);
  }
  assert.deepEqual(scanReplace([], parseReplaceQuery("Marta")).forms, []);
});

test("forma, która pada trzysta razy: wszystkie miejsca, każde w swoim zdaniu, jedna zamiana", () => {
  const text = Array.from({ length: 300 }, (_, index) => `Zdanie ${index + 1}, w którym Marta liczy fale.`).join(" ");
  const result = scan(text, "Marta");
  assert.deepEqual(
    result.forms.map((form) => [form.shown, form.count]),
    [["Marta", 300]],
  );
  const preview = previewReplace(text, result.places.get("t") ?? [], new Map([["marta", { replacement: "Anna", reference: "Marta" }]]));
  assert.equal(preview.length, 300);
  assert.equal(preview[0]?.before, "Zdanie 1, w którym ");
  assert.equal(preview[299]?.before, "Zdanie 300, w którym ");
  assert.ok(preview.every((place) => place.after === " liczy fale." && place.text === "Anna" && !place.same));
  const after = applyEdits(text, preview);
  assert.equal(after.match(/Anna/g)?.length, 300);
  assert.equal(after.includes("Marta"), false);
  assert.equal(after.length, text.length - 300);
});

test("wielkość liter miejsca zostaje: marta, Marta i MARTA dostają zamiennik pisany tak samo", () => {
  // Miarą jest zapis, przy którym autor wpisał zamiennik.
  assert.equal(adaptCase("marta", "Marta", "Maria"), "maria");
  assert.equal(adaptCase("Marta", "Marta", "Maria"), "Maria");
  assert.equal(adaptCase("MARTA", "Marta", "Maria"), "MARIA");
  assert.equal(adaptCase("Marta", "marta", "maria"), "Maria");
  assert.equal(adaptCase("MARTA", "marta", "maria"), "MARIA");
  assert.equal(adaptCase("marta", "marta", "maria"), "maria");
  // Zwykłe słowo zamieniane na imię i imię na zwykłe słowo zostają takie, jak je wpisano.
  assert.equal(adaptCase("kot", "kot", "Mruczek"), "Mruczek");
  assert.equal(adaptCase("Kot", "kot", "Mruczek"), "Mruczek");
  assert.equal(adaptCase("KOT", "kot", "Mruczek"), "MRUCZEK");
  assert.equal(adaptCase("Jan", "Jan", "ojciec"), "ojciec");
  assert.equal(adaptCase("Jan", "Jan", "ojciec", true), "Ojciec");
  assert.equal(adaptCase("JAN", "Jan", "ojciec"), "OJCIEC");
  // Skrótowiec pisany wersalikami nie robi wersalików z zamiennika.
  assert.equal(adaptCase("NATO", "NATO", "Sojusz"), "Sojusz");
  assert.equal(adaptCase("nato", "NATO", "Sojusz"), "sojusz");
  assert.equal(adaptCase("A", "a", "lub"), "Lub");
  // Fraza: liczy się pierwsza litera i to, czy całość jest wersalikami.
  assert.equal(adaptCase("Pan Kowalski", "pan Kowalski", "pan Nowak"), "Pan Nowak");
  assert.equal(adaptCase("PAN KOWALSKI", "pan Kowalski", "pan Nowak"), "PAN NOWAK");
  assert.equal(adaptCase("pan Kowalski", "pan Kowalski", "pan Nowak"), "pan Nowak");
  // Napis bez liter niczego o wielkości nie mówi; znak przed pierwszą literą zostaje.
  assert.equal(adaptCase("1920", "1920", "rok później"), "rok później");
  assert.equal(adaptCase("Marta", "marta", "„maria”"), "„Maria”");

  const text = "Marta wyszła. Widziałem, jak marta biegnie. MARTA WRACA.\n\n— Marta! — zawołał. Jan milczał, bo Jan tak ma.";
  assert.equal(replaced(text, "Marta", { marta: "Maria" }), "Maria wyszła. Widziałem, jak maria biegnie. MARIA WRACA.\n\n— Maria! — zawołał. Jan milczał, bo Jan tak ma.");
  // Imię zamienione na zwykłe słowo: wielka litera tylko tam, gdzie zaczyna się zdanie albo wypowiedź.
  assert.equal(replaced(text, "Jan", { jan: "ojciec" }), "Marta wyszła. Widziałem, jak marta biegnie. MARTA WRACA.\n\n— Marta! — zawołał. Ojciec milczał, bo ojciec tak ma.");
  assert.equal(replaced("- Jan kupił chleb.\n> Jan wrócił.\n## Jan", "Jan", { jan: "ojciec" }), "- Ojciec kupił chleb.\n> Ojciec wrócił.\n## Ojciec");
});

test("z rozróżnianiem wielkości liter każdy zapis ma własny wiersz i dostaje zamiennik dokładnie taki, jak wpisano", () => {
  const text = "Róża przyszła z różą w ręku. RÓŻA stała w wazonie, a Róży już nie było.";
  assert.deepEqual(forms(text, "Róża", { caseSensitive: true }), [
    ["Róża", 1, "exact"],
    ["RÓŻA", 1, "exact"],
    ["różą", 1, "family"],
    ["Róży", 1, "family"],
  ]);
  assert.equal(replaced(text, "Róża", { Róża: "Lilia", Róży: "Lilii" }, { caseSensitive: true }), "Lilia przyszła z różą w ręku. RÓŻA stała w wazonie, a Lilii już nie było.");
  // Bez tej opcji zapisy stoją w jednym wierszu.
  assert.deepEqual(forms(text, "Róża"), [
    ["Róża", 2, "exact"],
    ["różą", 1, "family"],
    ["Róży", 1, "family"],
  ]);
});

test("kod, bloki kodu, adresy i znaczniki są pomijane, a słowa autora wokół nich nie", () => {
  const cases: [text: string, places: string[]][] = [
    ["`Marta` i ``Marta ` Marta`` oraz Marta.", ["Marta"]],
    ["Samotny grawis ` nie zasłania: Marta.", ["Marta"]],
    ["```\nMarta\n```\nMarta\n~~~~ txt\nMarta\n```\nMarta\n~~~~\nMarta", ["Marta", "Marta"]],
    ["Marta\n```\nMarta\nMarta", ["Marta"]],
    ["    Marta w akapicie z wcięciem.", ["Marta"]],
    ['[Marta](https://example.com/marta) i [o Marcie](marta.md "Marta") oraz ![Marta](obrazy/marta.png).', ["Marta", "Marcie", "Marta"]],
    ["[hasło](https://pl.example.org/wiki/Marta_(imię)) Marta", ["Marta"]],
    ["](Marta ((( [a](marta) Marta", ["Marta"]],
    ['[marta]: https://example.com/marta "Marta"', ["marta", "Marta"]],
    ["[marta]: marta.md", ["marta"]],
    ["[1]: Marta mówiła o tym wcześniej.", ["Marta"]],
    ["[^1]: Marta mówiła o tym wcześniej.", ["Marta"]],
    ["<https://example.com/marta>, <marta@example.com>, marta@example.com, www.marta.example.pl i https://example.com/Marta.", []],
    ["Napisz: marta.zielna@poczta.example.org. Marta czeka.", ["Marta"]],
    ['<a href="marta.html" title="Marta">Marta</a> <!-- Marta --> <span class="marta">', ["Marta", "Marta"]],
    ["| Marta | 12 |\n|---|---|\n## Marta wraca", ["Marta", "Marta"]],
    ["Marta @ Marta i a@b Marta", ["Marta", "Marta", "Marta"]],
  ];
  for (const [text, places] of cases) {
    assert.deepEqual(found(text, "Marta"), places, text);
    assert.equal(maskLiterals(text).length, text.length, text);
  }
  // Po zamianie to, co pominięte, stoi znak w znak.
  const text = "Marta pisze `Marta` w [liście do Marty](listy/marta.md).\n```\nMarta = 1\n```\nmarta@example.com";
  assert.equal(replaced(text, "Marta", { marta: "Anna", marty: "Anny" }), "Anna pisze `Marta` w [liście do Anny](listy/marta.md).\n```\nMarta = 1\n```\nmarta@example.com");
  // Tytuł i streszczenie to zwykłe napisy: grawis ani nawias niczego w nich nie zasłaniają.
  assert.equal(scanReplace([{ id: "tytuł", text: "`Marta` (marta.md)", plain: true }], parseReplaceQuery("Marta")).total, 2);
});

test("fraza: dosłownie, całymi słowami, z wielkością liter każdego miejsca", () => {
  const text = "Pan Kowalski wszedł. Czekał tam pan Kowalski i nibypan Kowalski, a także list do pan Kowalskiego. PAN KOWALSKI. Był pan\u00a0Kowalski i `pan Kowalski`.";
  assert.deepEqual(found(text, "pan Kowalski"), ["Pan Kowalski", "pan Kowalski", "PAN KOWALSKI", "pan\u00a0Kowalski"]);
  assert.deepEqual(forms(text, "pan Kowalski"), [["pan Kowalski", 4, "exact"]]);
  const key = scan(text, "pan Kowalski").forms[0]?.key ?? "";
  assert.equal(
    replaced(text, "pan Kowalski", { [key]: "pan Nowak" }),
    "Pan Nowak wszedł. Czekał tam pan Nowak i nibypan Kowalski, a także list do pan Kowalskiego. PAN NOWAK. Był pan Nowak i `pan Kowalski`.",
  );
  assert.deepEqual(found(text, "pan Kowalski", { caseSensitive: true }), ["pan Kowalski", "pan\u00a0Kowalski"]);
  // Fraza nie odmienia: inna forma to inna fraza.
  assert.deepEqual(found("Pana Kowalskiego nie było, był pan Kowalski.", "pan Kowalski"), ["pan Kowalski"]);
  // Znaki spoza słowa szuka się tak samo; granica słowa liczy się tylko tam, gdzie fraza zaczyna się albo kończy literą.
  assert.deepEqual(found("No... tak... A....", "..."), ["...", "...", "..."]);
  assert.deepEqual(found("Anna-Maria i Anna-Mariana, Joanna-Maria.", "Anna-Maria"), ["Anna-Maria"]);
  assert.equal(replaced("No... tak...", "...", { "...": "…" }), "No… tak…");
});

test("zamiennik równy oryginałowi niczego nie zmienia", () => {
  const result = scan(MARTA, "Marta");
  const preview = previewReplace(MARTA, result.places.get("t") ?? [], new Map([["marta", { replacement: "Marta", reference: "Marta" }]]));
  assert.equal(preview.length, 2);
  assert.ok(preview.every((place) => place.same));
  assert.equal(replaced(MARTA, "Marta", { marta: "Marta" }), MARTA);
  // Miejsce pisane inaczej niż zamiennik liczy się jako zmiana, a pisane tak samo nie.
  const mixed = previewReplace("Anna i Marta.", [...(scan("Anna i Marta.", "Marta").places.get("t") ?? [])], new Map([["marta", { replacement: "Anna", reference: "Marta" }]]));
  assert.deepEqual(
    mixed.map((place) => place.same),
    [false],
  );
});

test("zamiennik ze znakami, które coś znaczą w Markdownie albo w zamianie, wchodzi znak w znak", () => {
  const odd = "*Ma$&ria*_`[x](y)`\\$1 $$ # > \n|";
  assert.equal(replaced("Tu Marta, tam Marta.", "Marta", { marta: odd }), `Tu ${odd}, tam ${odd}.`);
  assert.equal(replaced("Tu Marta.", "Marta", { marta: "" }), "Tu .");
});

test("zamiana wielu miejsc: kolejność dowolna, a miejsca nachodzące na siebie to błąd, nie zgadywanie", () => {
  assert.equal(
    applyEdits("abcdef", [
      { from: 4, to: 6, text: "X" },
      { from: 0, to: 1, text: "YY" },
      { from: 2, to: 2, text: "-" },
    ]),
    "YYb-cdX",
  );
  assert.equal(applyEdits("abc", []), "abc");
  assert.throws(() =>
    applyEdits("abcdef", [
      { from: 0, to: 3, text: "x" },
      { from: 2, to: 4, text: "y" },
    ]),
  );
  assert.throws(() => applyEdits("abc", [{ from: 2, to: 9, text: "x" }]));
  assert.throws(() => applyEdits("abc", [{ from: 2, to: 1, text: "x" }]));
  assert.throws(() => applyEdits("abc", [{ from: 0.5, to: 1, text: "x" }]));
});

test("propozycja formy powstaje tylko tam, gdzie końcówka przenosi się bez zgadywania pisowni", () => {
  const proposals = (query: string, replacement: string, list: string) => list.split(" ").map((form) => proposeForm(query, replacement, form));
  assert.deepEqual(proposals("Marta", "Anna", "Marty Marcie Martę Martą Marto"), ["Anny", null, "Annę", "Anną", "Anno"]);
  assert.deepEqual(proposals("Marta", "Agata", "Marty Marcie Martę Martą Marto"), ["Agaty", "Agacie", "Agatę", "Agatą", "Agato"]);
  // Inny temat, inna pisownia końcówek: zostają tylko te, które jej nie zmieniają.
  assert.deepEqual(proposals("Marta", "Maria", "Marty Marcie Martę Martą Marto"), [null, null, "Marię", "Marią", null]);
  assert.deepEqual(proposals("Marta", "Monika", "Marty Marcie Martę Martą Marto"), [null, null, "Monikę", "Moniką", null]);
  assert.deepEqual(proposals("Lena", "Ewa", "Leny Lenie Lenę Leną Leno"), ["Ewy", "Ewie", "Ewę", "Ewą", "Ewo"]);
  assert.deepEqual(proposals("Maria", "Zofia", "Marii Marię Marią Mario"), ["Zofii", "Zofię", "Zofią", "Zofio"]);
  assert.deepEqual(proposals("Maria", "Kasia", "Marii Marię Marią Mario"), [null, "Kasię", "Kasią", null]);
  assert.deepEqual(proposals("Marta", "Augusta", "Marty Marcie"), ["Augusty", null]);
  assert.deepEqual(proposals("Jan", "Adam", "Jana Janowi Janem Janie"), ["Adama", "Adamowi", "Adamem", "Adamie"]);
  assert.deepEqual(proposals("Jan", "Piotr", "Jana Janowi Janem Janie"), ["Piotra", "Piotrowi", "Piotrem", null]);
  // Ruchome „e” w nowym słowie: nie wiadomo, czy zostaje, więc propozycji nie ma.
  assert.deepEqual(proposals("Jan", "Paweł", "Jana Janowi Janem Janie"), [null, null, null, null]);
  assert.deepEqual(proposals("Piotr", "Jan", "Piotra Piotrze"), ["Jana", null]);
  assert.deepEqual(proposals("Tomek", "Bartek", "Tomka Tomkowi Tomkiem Tomku"), ["Bartka", "Bartkowi", "Bartkiem", "Bartku"]);
  assert.deepEqual(proposals("Tomek", "Jasiek", "Tomka Tomkowi"), [null, null]);
  assert.deepEqual(proposals("Kowalska", "Nowacka", "Kowalskiej Kowalską"), ["Nowackiej", "Nowacką"]);
  assert.deepEqual(proposals("Kasia", "Basia", "Kasi Kasię Kasią Kasiu"), ["Basi", "Basię", "Basią", "Basiu"]);
  // Nowe słowo kończy się inaczej niż szukane albo forma jest nieregularna: autor wpisuje sam.
  assert.deepEqual(proposals("Marta", "Ines", "Marty Martę"), [null, null]);
  assert.deepEqual(proposals("pies", "kot", "psa psu"), [null, null]);
  assert.equal(proposeForm("Marta", "", "Marty"), null);
  assert.equal(proposeForm("Marta", "Anna", "Marta"), null);
  // Wielkość liter bierze się z zamiennika, końcówka z formy.
  assert.equal(proposeForm("marta", "Anna", "MARTY"), "Anny");
  assert.equal(proposeForm("MARTA", "ANNA", "MARTY"), "ANNY");
  assert.equal(proposeForm("Marta", "McKenna", "Martę"), "McKennę");
});

test("podgląd pokazuje miejsce w jego zdaniu, a długie zdanie przycina przy miejscu", () => {
  const rules = new Map([["marta", { replacement: "Anna", reference: "Marta" }]]);
  const preview = (text: string, context?: number) => previewReplace(text, scan(text, "Marta").places.get("t") ?? [], rules, { context });
  const text = "Rano padało. Potem prof. Marta Zielna wyszła na molo i długo patrzyła na wodę. Wieczorem wróciła.\n- Marta kupiła chleb.\n## Marta wraca";
  assert.deepEqual(
    preview(text).map((place) => [place.before, place.found, place.text, place.after]),
    [
      ["Potem prof. ", "Marta", "Anna", " Zielna wyszła na molo i długo patrzyła na wodę."],
      ["", "Marta", "Anna", " kupiła chleb."],
      ["## ", "Marta", "Anna", " wraca"],
    ],
  );
  const long = `${"bardzo długie zdanie bez końca ".repeat(200)}Marta ${"idzie dalej i dalej ".repeat(200)}`;
  const [place] = preview(long, 40);
  assert.ok(place);
  assert.match(place.before, /^…\S.* $/);
  assert.match(place.after, /^ .*\S…$/);
  assert.ok(place.before.length <= 41 && place.after.length <= 41);
  // Miejsce bez reguły (forma wyłączona) do podglądu nie wchodzi.
  assert.equal(previewReplace(text, scan(text, "Marta").places.get("t") ?? [], new Map()).length, 0);
  // Emotikon na granicy przycięcia nie jest cięty na pół.
  const emoji = `${"🎉".repeat(200)}Marta${"🎉".repeat(200)}`;
  const [cut] = preview(emoji, 41);
  assert.ok(cut);
  // Połówka pary zastępczej stojąca osobno jest w trybie Unicode znakiem kategorii Cs; cała para nim nie jest.
  assert.doesNotMatch(cut.before + cut.after, /\p{Cs}/u);
  assert.match(cut.before, /^…🎉+$/u);
  assert.match(cut.after, /^🎉+…$/u);
});

test("długa książka i złośliwe wiersze liczą się od razu", () => {
  const started = cpuNow();
  // Dwieście rozdziałów po kilkanaście tysięcy znaków, w każdym imię w sześciu formach.
  const chapter = `${"Latarnik liczył fale i zapisywał je w zeszycie w kratkę. ".repeat(40)}Marta wróciła, nie było Marty, dał Marcie list, widział Martę, szedł z Martą. Marto!\n\n`.repeat(6);
  const sources = Array.from({ length: 200 }, (_, index) => ({ id: `r${index}`, text: chapter }));
  const book = scanReplace(sources, parseReplaceQuery("Marta"));
  assert.equal(book.total, 200 * 6 * 6);
  assert.equal(book.places.size, 200);
  const rules = new Map(book.forms.map((form) => [form.key, { replacement: "Anna", reference: form.shown }]));
  assert.equal(previewReplace(chapter, book.places.get("r0") ?? [], rules).length, 36);
  assert.equal(scanReplace(sources, parseReplaceQuery("nie było Marty")).total, 200 * 6);

  const hostile = [
    "`".repeat(200_000),
    "`a".repeat(100_000),
    // ciągi grawisów coraz dłuższe: każdy szuka zamknięcia swojej długości
    Array.from({ length: 600 }, (_, index) => "`".repeat(index + 1)).join(" Marta "),
    "](".repeat(100_000),
    `${"](".repeat(100_000)})`,
    `${"](((".repeat(50_000)})`,
    `${"](a) ".repeat(50_000)}Marta`,
    "<a".repeat(100_000),
    `<a ${"b".repeat(200_000)}`,
    "@".repeat(200_000),
    "a@".repeat(100_000),
    `${"a".repeat(200_000)}@${"b".repeat(200_000)}`,
    "a@b.".repeat(50_000),
    "www.".repeat(50_000),
    `https://${".".repeat(200_000)}`,
    "[x]: ".repeat(50_000),
    `[x]: ${"a.".repeat(100_000)}`,
    " ".repeat(200_000),
    "~~~\n".repeat(100_000),
    "```\n".repeat(100_000),
    "Marta\n".repeat(100_000),
    "a\u0301".repeat(100_000),
    "🎉".repeat(100_000),
  ];
  for (const text of hostile) {
    assert.equal(maskLiterals(text).length, text.length);
    const result = scanReplace([{ id: "x", text }], parseReplaceQuery("Marta"));
    const all = new Map(result.forms.map((form) => [form.key, { replacement: "Anna", reference: form.shown }]));
    assert.equal(previewReplace(text, result.places.get("x") ?? [], all).length, result.total);
  }
  // Jedno zdanie bez końca z tysiącami miejsc: każde miejsce czyta tylko swoją okolicę.
  const endless = "Marta i ".repeat(50_000);
  const one = scanReplace([{ id: "x", text: endless }], parseReplaceQuery("Marta"));
  assert.equal(one.total, 50_000);
  const shown = previewReplace(endless, one.places.get("x") ?? [], new Map([["marta", { replacement: "Anna", reference: "Marta" }]]));
  assert.equal(applyEdits(endless, shown), "Anna i ".repeat(50_000));
  // Fraza, która prawie pasuje w każdym miejscu.
  assert.equal(scanReplace([{ id: "x", text: "a b ".repeat(100_000) }], parseReplaceQuery("a b a b a c")).total, 0);
  assert.equal(scanReplace([{ id: "x", text: "aa ".repeat(100_000) }], parseReplaceQuery("aa aa")).total, 50_000);
  // Na spokojnej maszynie całość trwa kilka sekund; zapas jest na maszynę zajętą, a wyrażenie, które się cofa, liczyłoby godzinami.
  assert.ok(cpuNow() - started < 60_000, `liczenie trwało ${cpuNow() - started} ms`);
});

test("znaczniki Skryby: adresy i etykiety przypisów zostają, uwagi i treść przypisu są słowami autora", () => {
  const text = `Mapa[^mapa] i [mapa](skryba:tekst/mapa) oraz ![mapa](skryba:obraz/${"a".repeat(64)}). %% mapa do sprawdzenia %%\n\n[^mapa]: Stara mapa.`;
  assert.deepEqual(found(text, "mapa"), ["Mapa", "mapa", "mapa", "mapa", "mapa"]);
  const out = replaced(text, "mapa", { mapa: "plan" });
  assert.equal(out, `Plan[^mapa] i [plan](skryba:tekst/mapa) oraz ![plan](skryba:obraz/${"a".repeat(64)}). %% plan do sprawdzenia %%\n\n[^mapa]: Stara plan.`);
  assert.equal(maskLiterals(text).length, text.length);
});

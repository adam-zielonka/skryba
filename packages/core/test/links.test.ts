// Teksty bez daty wyszukiwarka liczy pod dniem lokalnym; test ustala strefę, żeby wynik nie zależał od komputera.
process.env.TZ = "Europe/Warsaw";

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BookSource,
  DEFAULT_COMPILE,
  type Library,
  SearchIndex,
  type Work,
  blankAddresses,
  blankMarkup,
  compileHtml,
  compileMarkdown,
  countReaderWords,
  docxFiles,
  emptyLibrary,
  epubFiles,
  excerpt,
  fileBody,
  linkLabel,
  linkTarget,
  linkedWork,
  linkingWorks,
  markupOf,
  matchRanges,
  parseBlocks,
  readerText,
  relinkText,
  styleOf,
  withoutLinkTargets,
  workAddress,
  workLink,
} from "../src/index.ts";

const BARE = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };
const book = (...texts: string[]): BookSource => ({ title: "Latarnie", chapters: texts.map((text, index) => ({ title: `Rozdział ${index + 1}`, text })) });

function work(id: string, title: string, text: string, extra: Partial<Work> = {}): Work {
  return { id, title, shelf: "Latarnie", date: null, tags: [], text, headRevisionId: `${id}-1`, revisionCount: 1, createdAt: "2026-01-10T08:00:00.000Z", updatedAt: "2026-01-10T08:00:00.000Z", trashed: false, ...extra };
}

function library(...works: Work[]): Library {
  return { ...emptyLibrary(), works: Object.fromEntries(works.map((item) => [item.id, item])) };
}

/** Odnośniki tekstu jako czytelne pary: tekst odnośnika i identyfikator, do którego prowadzi. */
const links = (text: string) => markupOf(text).links.map((link) => `${text.slice(link.textFrom, link.textTo)}→${link.workId}${link.inNote ? " (uwaga)" : ""}`);

test("adres odnośnika podaje identyfikator tekstu i wraca z niego bez strat, także z dziwnych identyfikatorów", () => {
  assert.equal(workAddress("kp1"), "skryba:tekst/kp1");
  assert.equal(workLink("Kurs dnia", "kp1"), "[Kurs dnia](skryba:tekst/kp1)");
  for (const id of ["kp1", "z odstępem", "nawias(y) i ]kwadrat[", "żółw/ślimak", "100%", "a?b#c&d", "x".repeat(200), "🙂", "..", "a\nb"]) {
    const address = workAddress(id);
    assert.equal(/[()\s]/.test(address), false, `adres „${address}” nie może mieć nawiasu ani odstępu`);
    assert.equal(linkedWork(address), id);
    // Odnośnik z takim adresem czyta się z treści w całości.
    assert.deepEqual(links(`Zobacz [tu](${address}).`), [`tu→${id}`]);
  }
  // Tytuł staje się tekstem odnośnika: nawias kwadratowy zamknąłby go przed czasem, a wiersz ma zostać jeden.
  assert.equal(linkLabel("  Rozdział [roboczy]\n drugi "), "Rozdział (roboczy) drugi");
  assert.equal(workLink("Rozdział [roboczy]", "a"), "[Rozdział (roboczy)](skryba:tekst/a)");
  // Tytuł od „^” dałby odsyłacz do przypisu, a pusty tekst nie daje odnośnika wcale.
  assert.equal(linkLabel("^2 i pół"), "2 i pół");
  assert.deepEqual(links(`Zobacz ${workLink("^2", "a")}.`), ["2→a"]);
  assert.deepEqual(markupOf(`Zobacz ${workLink("^2", "a")}.`).refs, []);
  for (const empty of ["", "  ", "^", " ^ ^ "]) assert.equal(workLink(empty, "a"), "[tekst](skryba:tekst/a)");
  assert.equal(workLink("[]", "a"), "[()](skryba:tekst/a)");
});

test("adres, który nie jest odnośnikiem do tekstu, zostaje zwykłym adresem", () => {
  for (const address of ["", "skryba:tekst/", "skryba:tekst", "skryba:obraz/abc", "https://example.org/skryba:tekst/a", "tekst/a", "skryba:tekst/%E0%A4%A", "SKRYBA:TEKST/a", `skryba:tekst/${"x".repeat(201)}`, `skryba:tekst/${"%C5%BC".repeat(700)}`]) {
    assert.equal(linkedWork(address), null, address.slice(0, 40));
  }
  // Odstępy na brzegach adresu nie przeszkadzają: autor mógł je wpisać ręcznie.
  assert.equal(linkedWork("  skryba:tekst/kp1 "), "kp1");
  assert.deepEqual(links("Strona [w sieci](https://example.org) i [bez adresu]() oraz ![obraz](skryba:tekst/kp1)."), []);
});

test("odnośnik działa w zdaniu, liście, cytacie, nagłówku, treści przypisu i uwadze na marginesie, a w kodzie nie", () => {
  const text = [
    "# Plan z [Kursem](skryba:tekst/kp1)",
    "",
    "Zdanie z [pierwszym](skryba:tekst/a) i [drugim](skryba:tekst/b) odnośnikiem.[^p]",
    "",
    "- pozycja [listy](skryba:tekst/c)",
    "> cytat [z odnośnikiem](skryba:tekst/d)",
    "",
    "%% porównać z [Postaciami](skryba:tekst/e) %% a potem [dalej](skryba:tekst/f) %% i [jeszcze](skryba:tekst/g) %%",
    "",
    "Kod `[nie](skryba:tekst/h)` zostaje dosłowny.",
    "",
    "```",
    "[też nie](skryba:tekst/i)",
    "```",
    "",
    "[^p]: Przypis z [odnośnikiem](skryba:tekst/j).",
  ].join("\n");
  assert.deepEqual(links(text), ["Kursem→kp1", "pierwszym→a", "drugim→b", "listy→c", "z odnośnikiem→d", "Postaciami→e (uwaga)", "dalej→f", "jeszcze→g (uwaga)", "odnośnikiem→j"]);
  // Położenia wskazują dokładnie odnośnik i jego adres w treści.
  const first = markupOf(text).links[1];
  assert.ok(first);
  assert.equal(text.slice(first.from, first.to), "[pierwszym](skryba:tekst/a)");
  assert.equal(text.slice(first.addressFrom, first.addressTo), "skryba:tekst/a");
  // Niezamknięty nawias nie robi odnośnika z reszty akapitu.
  assert.deepEqual(links("Tu [zaczęty](skryba:tekst/a i nic więcej.\n\nDalej [dobry](skryba:tekst/b)."), ["dobry→b"]);
  // Tekst odnośnika kończy pierwszy `]`, jak zawsze przy składaniu: wcześniejszy nawias bez pary do niego należy.
  assert.deepEqual(links("Tu [bez końca i [dobry](skryba:tekst/b)."), ["bez końca i [dobry→b"]);
});

test("w złożonym pliku z odnośnika zostaje sam tekst: adresu nie ma w żadnym formacie ani w licznikach", () => {
  const text = "Lena wraca do [Kursu dnia](skryba:tekst/kp1), a potem do **[Zasad](skryba:tekst/kp-zasady)**.[^a]\n\n%% zob. [Postacie](skryba:tekst/kp-postacie) %%\n\n[^a]: Por. [Postacie](skryba:tekst/kp-postacie).";
  const html = compileHtml(book(text), BARE);
  assert.match(html, /<p>Lena wraca do Kursu dnia, a potem do <strong>Zasad<\/strong>\.<sup/);
  assert.match(html, /<li id="fn-1-1"><p>Por\. Postacie\.\u00A0<a class="fn-back"/);
  const epub = epubFiles(book(text), BARE, META)["OEBPS/s001.xhtml"] ?? "";
  const docx = docxFiles(book(text), BARE);
  const markdown = compileMarkdown(book(text), BARE);
  assert.match(markdown, /Lena wraca do Kursu dnia, a potem do \*\*Zasad\*\*\.\[\^1\]/);
  for (const [name, content] of Object.entries({ html, epub, markdown, document: docx["word/document.xml"] ?? "", footnotes: docx["word/footnotes.xml"] ?? "" })) {
    assert.equal(content.includes("skryba:"), false, `${name}: adres trafił do pliku`);
    assert.equal(content.includes("]("), false, `${name}: znaczniki odnośnika trafiły do pliku`);
  }
  assert.match(docx["word/document.xml"] ?? "", /Lena wraca do Kursu dnia, a potem do /);
  // Plik Markdown jednego tekstu to jego treść znak w znak: odnośnik zostaje, bo wgranie go odczyta.
  assert.equal(fileBody(text), text);
  // Czytelnik dostaje tekst odnośnika, więc tylko on jest słowami i zdaniem.
  assert.equal(readerText("Zobacz [Kurs dnia](skryba:tekst/kp1) jutro."), "Zobacz Kurs dnia jutro.");
  assert.equal(countReaderWords("Zobacz [Kurs dnia](skryba:tekst/kp1) jutro."), 4);
  assert.equal(excerpt("Zobacz [Kurs dnia](skryba:tekst/kp1) jutro.", 80), "Zobacz Kurs dnia jutro.");
  assert.equal(blankMarkup("Zobacz [Kurs dnia](skryba:tekst/kp1) jutro.").replace(/ +/g, " "), "Zobacz Kurs dnia jutro.");
  const report = styleOf("Latarnik wraca do [latarni](skryba:tekst/tekst-o-latarni). Latarnia stoi.");
  assert.equal(report.words, 6);
  assert.equal(report.frequent.some((item) => /skryba|tekst/.test(item.word)), false);
  assert.deepEqual(parseBlocks("- [Kurs dnia](skryba:tekst/kp1)"), [{ type: "list", ordered: false, items: [[{ text: "Kurs dnia" }]] }]);
});

test("po wgraniu kopii odnośniki przepisują się na nowe identyfikatory, a reszta treści zostaje znak w znak", () => {
  const text = "Zob. [Kurs](skryba:tekst/stary-1) i [Zasady](skryba:tekst/stary%202), a także [obcy](skryba:tekst/nieznany).\n\n%% [Postacie](skryba:tekst/stary-1) %%\n\n`[kod](skryba:tekst/stary-1)` i [sieć](https://example.org/stary-1).";
  const ids = new Map([
    ["stary-1", "nowy(1)"],
    ["stary 2", "nowy 2"],
  ]);
  const moved = relinkText(text, (id) => ids.get(id));
  assert.equal(moved, "Zob. [Kurs](skryba:tekst/nowy%281%29) i [Zasady](skryba:tekst/nowy%202), a także [obcy](skryba:tekst/nieznany).\n\n%% [Postacie](skryba:tekst/nowy%281%29) %%\n\n`[kod](skryba:tekst/stary-1)` i [sieć](https://example.org/stary-1).");
  assert.deepEqual(links(moved), ["Kurs→nowy(1)", "Zasady→nowy 2", "obcy→nieznany", "Postacie→nowy(1) (uwaga)"]);
  // Nic do przepisania: ten sam napis, nie kopia.
  assert.equal(relinkText(text, () => null), text);
  assert.equal(relinkText(text, (id) => id), text);
  assert.equal(relinkText("Bez odnośników.", () => "x"), "Bez odnośników.");
  // Do porównania treści nie liczy się, dokąd prowadzi odnośnik, ale liczy się, że w ogóle jest.
  assert.equal(withoutLinkTargets(text), withoutLinkTargets(moved));
  assert.notEqual(withoutLinkTargets("Zob. [Kurs](skryba:tekst/a)."), withoutLinkTargets("Zob. Kurs."));
  assert.notEqual(withoutLinkTargets("Zob. [Kurs](skryba:tekst/a)."), withoutLinkTargets("Zob. [Kurz](skryba:tekst/a)."));
});

test("lista tekstów, które tu prowadzą: bez kosza, bez samego tekstu, z odnośnikami z uwag i przypisów", () => {
  const lib = library(
    work("cel", "Kurs dnia", "Treść z odnośnikiem do siebie: [tu](skryba:tekst/cel)."),
    work("a", "Żuraw", "Zob. [Kurs](skryba:tekst/cel)."),
    work("b", "Albatros", "%% wrócić do [Kursu](skryba:tekst/cel) %%"),
    work("c", "Mewa", "Zdanie.[^1]\n\n[^1]: Por. [Kurs](skryba:tekst/cel)."),
    work("d", "Ćma", "Dwa razy: [raz](skryba:tekst/cel) i [dwa](skryba:tekst/cel)."),
    work("e", "W koszu", "Zob. [Kurs](skryba:tekst/cel).", { trashed: true }),
    work("f", "Kod", "`[Kurs](skryba:tekst/cel)`"),
    work("g", "Inny cel", "Zob. [Zasady](skryba:tekst/zasady) i sam adres skryba:tekst/cel bez odnośnika."),
  );
  assert.deepEqual(
    linkingWorks(lib.works, "cel").map((item) => item.title),
    ["Albatros", "Ćma", "Mewa", "Żuraw"],
  );
  assert.deepEqual(linkingWorks(lib.works, "nikt"), []);
  assert.equal(linkTarget(lib.works, "cel").state, "ok");
  assert.equal(linkTarget(lib.works, "e").state, "trashed");
  assert.equal(linkTarget(lib.works, "nie-ma").state, "missing");
  // Nazwy, które ma każdy obiekt, nie są tekstami biblioteki.
  assert.equal(linkTarget(lib.works, "constructor").state, "missing");
  assert.equal(linkTarget(lib.works, "__proto__").state, "missing");
});

test("wyszukiwarka nie bierze adresu odnośnika za słowa autora", () => {
  const lib = library(
    work("a", "Notatka", "Lena wraca do [Kursu dnia](skryba:tekst/kp1) wieczorem."),
    work("b", "Proza", "Ten tekst skryba przepisał dwa razy."),
    work("c", "Szkic", "Mapa: ![wyspa bez nazwy](skryba:obraz/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef) i podpis."),
  );
  const index = new SearchIndex();
  assert.equal(index.sync(lib), true);
  const ids = (query: string) => index.search(query, {}).hits.map((hit) => hit.id);
  assert.deepEqual(ids("skryba"), ["b"]);
  assert.deepEqual(ids("tekst"), ["b"]);
  assert.deepEqual(ids("kp1"), []);
  assert.deepEqual(ids("obraz"), []);
  assert.deepEqual(ids("0123456789abcdef"), []);
  // Tekst odnośnika i opis obrazu zostają słowami, a wyrażenie przechodzi przez odnośnik tak, jak czyta je człowiek.
  assert.deepEqual(ids("kursu"), ["a"]);
  assert.deepEqual(ids('"kursu dnia wieczorem"'), ["a"]);
  assert.deepEqual(ids("wyspa"), ["c"]);
  // Wyróżnienia w otwartym tekście liczą te same słowa co indeks.
  const text = lib.works.a?.text ?? "";
  const marks = matchRanges(text, index.search("tekst kursu", {}).highlighter).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(marks, ["Kursu"]);
  assert.equal(blankAddresses(text).length, text.length);
  assert.equal(blankAddresses(text), `Lena wraca do [Kursu dnia](${" ".repeat("skryba:tekst/kp1".length)}) wieczorem.`);
  assert.equal(blankAddresses("Bez odnośników (ale z nawiasem)."), "Bez odnośników (ale z nawiasem).");
  // Adres bez końca w tym samym wierszu nie zabiera reszty tekstu.
  assert.equal(blankAddresses("[a](skryba:tekst/x\ndalej) i [b](skryba:tekst/y)"), `[a](skryba:tekst/x\ndalej) i [b](${" ".repeat(14)})`);

  // Fragment w wynikach pokazuje słowa autora bez adresu, a wyróżnienie zostaje na swoim słowie:
  // przed odnośnikiem, w jego tekście i za nim, także przy dwóch odnośnikach w jednym fragmencie.
  const id = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
  const long = library(work("d", "Długi", `Rano Lena wraca do [Kursu dnia](skryba:tekst/${id}) i do [mapy portu](skryba:tekst/${id}), a wieczorem liczy monety.`));
  const second = new SearchIndex();
  second.sync(long);
  const shown = (query: string) => {
    const snippet = second.search(query, {}).hits[0]?.snippets[0];
    return snippet ? { text: snippet.text, marked: snippet.marks.map(([from, to]) => snippet.text.slice(from, to)), at: snippet.at } : null;
  };
  const whole = "Rano Lena wraca do [Kursu dnia] i do [mapy portu], a wieczorem liczy monety.";
  const source = long.works.d?.text ?? "";
  // Okno fragmentu liczy słowa, nie adresy: dwa długie identyfikatory nie skracają tego, co widać.
  assert.deepEqual(shown("rano"), { text: whole, marked: ["Rano"], at: 0 });
  assert.deepEqual(shown("kursu"), { text: whole, marked: ["Kursu"], at: source.indexOf("Kursu") });
  assert.deepEqual(shown("portu"), { text: whole, marked: ["portu"], at: source.indexOf("portu") });
  // Okno przed trafieniem rośnie o adresy, które w nim stały, nie dalej: początek bywa przycięty wcześniej.
  const tail = shown("monety");
  assert.equal(tail?.text, "i do [mapy portu], a wieczorem liczy monety.");
  assert.deepEqual([tail?.marked, tail?.at], [["monety"], source.indexOf("monety")]);
  // Długi tekst: fragment jest przycięty z obu stron, a adresu dalej w nim nie ma.
  const filler = "Słowo za słowem szło przez stronę bez pośpiechu. ".repeat(12);
  const far = new SearchIndex();
  far.sync(library(work("f", "Daleki", `${filler}Tu jest [kotwica](skryba:tekst/${id}) w środku. ${filler}`)));
  const middle = far.search("kotwica", {}).hits[0]?.snippets[0];
  assert.equal(middle?.clippedStart && middle.clippedEnd, true);
  assert.equal(middle?.text.includes("skryba:"), false);
  assert.equal(middle?.text.includes("[kotwica] w środku."), true);
  assert.deepEqual(middle?.marks.map(([from, to]) => middle.text.slice(from, to)), ["kotwica"]);
  // Tekst bez własnych odnośników wychodzi znak w znak jak dotąd, razem ze zwykłym adresem w nawiasie.
  const plain = new SearchIndex();
  plain.sync(library(work("e", "Zwykły", "Zobacz [stronę](https://example.org/a) i wróć (zaraz).")));
  assert.equal(plain.search("wróć", {}).hits[0]?.snippets[0]?.text, "Zobacz [stronę](https://example.org/a) i wróć (zaraz).");
});

test("dziwny tekst nie zatrzymuje czytania odnośników", () => {
  const cases: [string, string][] = [
    ["same początki adresów", "](skryba:".repeat(100_000)],
    ["same początki odnośników do tekstu", "[a](skryba:tekst/".repeat(60_000)],
    ["sto tysięcy odnośników w jednym wierszu", "[a](skryba:tekst/b) ".repeat(100_000)],
    ["sto tysięcy odnośników w osobnych wierszach", "[a](skryba:tekst/b)\n".repeat(100_000)],
    ["uwagi bez odnośników i jeden adres na końcu", `${"%% a %% ".repeat(100_000)}[x](skryba:tekst/y)`],
    ["uwagi z odnośnikami w jednym wierszu", "%% [a](skryba:tekst/b) %% ".repeat(60_000)],
    ["adres bez końca przed długim tekstem", `[a](skryba:tekst/${"x".repeat(300_000)}`],
    ["bardzo długi adres", `[a](skryba:tekst/${"%C5%BC".repeat(60_000)})`],
    ["adresy bez końca w wielu wierszach", "[a](skryba:tekst/b\n".repeat(100_000)],
  ];
  for (const [name, text] of cases) {
    // Czas procesora, nie zegara: na zajętej maszynie zegar mierzy też cudzą pracę.
    const started = process.cpuUsage();
    const found = markupOf(text).links.length;
    relinkText(text, (id) => `${id}-nowy`);
    withoutLinkTargets(text);
    blankAddresses(text);
    readerText(text);
    const used = process.cpuUsage(started);
    const took = (used.user + used.system) / 1000;
    assert.ok(took < 20_000, `${name}: ${Math.round(took)} ms`);
    assert.ok(found >= 0);
  }
  assert.equal(markupOf("[a](skryba:tekst/b) ".repeat(100_000)).links.length, 100_000);
  assert.equal(markupOf("%% [a](skryba:tekst/b) %% ".repeat(60_000)).links.length, 60_000);
});

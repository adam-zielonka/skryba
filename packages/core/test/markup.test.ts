import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_COMPILE,
  blankNotes,
  compileHtml,
  compileMarkdown,
  countWords,
  docxFiles,
  epubFiles,
  excerpt,
  fileBody,
  insideNote,
  markupOf,
  parseBlocks,
  readerText,
  scanLine,
  smartInput,
  styleOf,
  typeset,
  withoutNotes,
} from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

const NBSP = "\u00A0";
const BARE = { ...DEFAULT_COMPILE, titlePage: false, toc: false, numbering: "none" as const, typography: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };

/** Uwagi tekstu tak, jak pokaże je lista: sama treść każdej. */
const notes = (text: string) => markupOf(text).notes.map((note) => note.text);

test("uwaga na marginesie: zamknięta w wierszu jest uwagą, bez zamknięcia zostaje zwykłym tekstem", () => {
  assert.deepEqual(notes("Latarnik wstał o świcie. %% sprawdzić godzinę %% Potem zszedł na brzeg."), ["sprawdzić godzinę"]);
  assert.deepEqual(notes("%%bez odstępów%% i %%  %% pusta"), ["bez odstępów", ""]);
  // Znacznik bez zamknięcia niczego nie chowa: ani reszty wiersza, ani następnego akapitu.
  assert.deepEqual(notes("Zostało 50%% zapasów.\n\nDrugi akapit %% już nie uwaga"), []);
  assert.equal(withoutNotes("Zostało 50%% zapasów."), "Zostało 50%% zapasów.");
  // Uwaga nie przechodzi przez koniec wiersza: każdy wiersz liczy się osobno.
  assert.deepEqual(notes("Pierwszy %% otwarta\nzamknięta %% drugi"), []);
  // Trzy znaki procentu nie są uwagą, cztery to uwaga pusta.
  assert.deepEqual(notes("100%%% pewności"), []);
  assert.deepEqual(notes("a %%%% b"), [""]);
});

test("uwagi się nie zagnieżdżają: pierwsze zamknięcie kończy uwagę, a sąsiednie są osobne", () => {
  assert.deepEqual(notes("%% raz %% środek %% dwa %%"), ["raz", "dwa"]);
  assert.deepEqual(notes("%% raz %%%% dwa %%"), ["raz", "dwa"]);
  assert.deepEqual(notes("%% a %% b %% c"), ["a"]);
  assert.equal(withoutNotes("%% a %% b %% c"), "b %% c");
});

test("w kodzie znaki procentu są dosłowne, a uwaga otwarta przed apostrofem chowa także jego", () => {
  assert.deepEqual(notes("Wpisz `%% to nie uwaga %%` i gotowe. %% a to tak %%"), ["a to tak"]);
  assert.deepEqual(notes("%% uwaga z ` apostrofem %% i `kod`"), ["uwaga z ` apostrofem"]);
  assert.deepEqual(notes("```\n%% w bloku kodu %%\n```\n%% poza blokiem %%\n~~~\n%% w drugim %%\n~~~"), ["poza blokiem"]);
  assert.deepEqual(
    scanLine("a `kod` %% b %%", 10).map((span) => [span.kind, span.from, span.to]),
    [
      ["code", 12, 17],
      ["note", 18, 25],
    ],
  );
});

test("uwagi mają położenie w treści i wiedzą, czy zajmują cały wiersz", () => {
  const text = "Akapit %% w zdaniu %% dalej.\n\n  %% cały wiersz %%\n\n%% dwie %% %% obok %%\n- %% w liście %%";
  const found = markupOf(text).notes;
  assert.deepEqual(
    found.map((note) => [text.slice(note.from, note.to), note.alone]),
    [
      ["%% w zdaniu %%", false],
      ["%% cały wiersz %%", true],
      ["%% dwie %%", true],
      ["%% obok %%", true],
      ["%% w liście %%", false],
    ],
  );
  assert.equal(markupOf("Tekst bez uwag.").notes.length, 0);
});

test("uwaga nie zostawia dziury: ani podwójnego odstępu, ani odstępu przed kropką", () => {
  assert.equal(withoutNotes("Ala %% sprawdzić imię %% ma kota."), "Ala ma kota.");
  assert.equal(withoutNotes("Ala ma kota %% jakiego? %%."), "Ala ma kota.");
  assert.equal(withoutNotes("Ala ma kota %% jakiego? %%, a Jan psa."), "Ala ma kota, a Jan psa.");
  assert.equal(withoutNotes("Ala ma kota. %% koniec sceny? %%"), "Ala ma kota.");
  assert.equal(withoutNotes("%% zacząć inaczej %% Ala ma kota."), "Ala ma kota.");
  assert.equal(withoutNotes("Ala %% raz %% %% dwa %% ma kota."), "Ala ma kota.");
  assert.equal(withoutNotes("Ala (%% które? %% te z portu) wraca."), "Ala (te z portu) wraca.");
  assert.equal(withoutNotes("Ala (te z portu %% które? %%) wraca."), "Ala (te z portu) wraca.");
  // Uwaga wpisana w słowo nie dokłada odstępu, którego autor nie postawił.
  assert.equal(withoutNotes("przed%% w środku %%po"), "przedpo");
  // Wiersz bez uwag wraca ten sam, znak w znak.
  assert.equal(withoutNotes("  Wcięty wiersz  z dwoma odstępami. "), "  Wcięty wiersz  z dwoma odstępami. ");
});

test("wiersz złożony z samej uwagi znika cały, także gdy został po nim tylko znacznik bloku", () => {
  for (const line of ["%% uwaga %%", "   %% uwaga %%  ", "- %% uwaga %%", "* %% uwaga %%", "12. %% uwaga %%", "3) %% uwaga %%", "## %% uwaga %%", "> %% uwaga %%", "> > %% uwaga %% %% druga %%"]) {
    assert.equal(withoutNotes(line), null, line);
  }
  assert.equal(withoutNotes("- %% uwaga %% punkt"), "- punkt");
  assert.equal(withoutNotes("## %% uwaga %% Tytuł"), "## Tytuł");
  assert.equal(withoutNotes("> %% uwaga %% cytat"), "> cytat");
});

test("składanie pomija uwagi: nie ma pustego akapitu, punktu listy ani nagłówka", () => {
  const text = [
    "# %% rozdział do przepisania %%",
    "",
    "Latarnik wstał %% o której? %% przed świtem.",
    "",
    "%% Cały akapit uwagi, który nie idzie do pliku. %%",
    "",
    "Wers pierwszy",
    "%% między wersami %%",
    "wers drugi",
    "",
    "- punkt pierwszy",
    "- %% punkt do dopisania %%",
    "- punkt drugi %% rozwinąć %%",
    "",
    "> Cytat %% sprawdzić źródło %% z listu.",
    "> %% druga linia cytatu? %%",
    "",
    "## Tytuł %% roboczy %%",
  ].join("\n");
  assert.deepEqual(parseBlocks(text), [
    { type: "paragraph", lines: [[{ text: "Latarnik wstał przed świtem." }]] },
    { type: "paragraph", lines: [[{ text: "Wers pierwszy" }], [{ text: "wers drugi" }]] },
    { type: "list", ordered: false, items: [[{ text: "punkt pierwszy" }], [{ text: "punkt drugi" }]] },
    { type: "quote", lines: [[{ text: "Cytat z listu." }]] },
    { type: "heading", level: 2, inlines: [{ text: "Tytuł" }] },
  ]);

  const book = { title: "Próba", chapters: [{ title: "Jeden", text }] };
  const files: Record<string, string> = {
    ...docxFiles(book, BARE),
    ...epubFiles(book, BARE, META),
    "ksiazka.html": compileHtml(book, BARE),
    "ksiazka.md": compileMarkdown(book, BARE),
  };
  for (const name of ["word/document.xml", "OEBPS/s001.xhtml", "ksiazka.html", "ksiazka.md"]) {
    const content = (files[name] ?? "").replace(/<style>[\s\S]*<\/style>/, "");
    assert.ok(content, name);
    assert.doesNotMatch(content, /%%|sprawdzić|rozwinąć|roboczy|do pliku/, name);
    assert.doesNotMatch(content, / {2}| \./, name);
  }
  assert.match(files["ksiazka.html"] ?? "", /<p>Latarnik wstał przed świtem\.<\/p>\n<p>Wers pierwszy<br\/>wers drugi<\/p>\n<ul><li>punkt pierwszy<\/li><li>punkt drugi<\/li><\/ul>\n<blockquote><p>Cytat z listu\.<\/p><\/blockquote>\n<h4>Tytuł<\/h4>/);
  assert.doesNotMatch(files["ksiazka.html"] ?? "", /<p><\/p>|<li><\/li>|<h\d><\/h\d>/);
  assert.equal(files["ksiazka.md"], "## Jeden\n\nLatarnik wstał przed świtem.\n\nWers pierwszy\nwers drugi\n\n- punkt pierwszy\n- punkt drugi\n\n> Cytat z listu.\n\n#### Tytuł\n");
  assert.doesNotMatch(files["word/document.xml"] ?? "", /<w:t xml:space="preserve"><\/w:t>/);
});

test("uwaga w wyróżnieniu i w kodzie: wyróżnienie zostaje całe, a kod dosłowny", () => {
  assert.deepEqual(parseBlocks("To **mocne %% za mocne? %% słowo** i `%% kod %%` na końcu."), [
    { type: "paragraph", lines: [[{ text: "To " }, { text: "mocne słowo", bold: true }, { text: " i `%% kod %%` na końcu." }]] },
  ]);
  // W bloku kodu wiersz z samymi znakami procentu zostaje wierszem.
  assert.deepEqual(parseBlocks("```\n%% zostaje %%\n```"), [{ type: "paragraph", lines: [[{ text: "```" }], [{ text: "%% zostaje %%" }], [{ text: "```" }]] }]);
});

test("plik Markdown pojedynczego tekstu zachowuje uwagi znak w znak", () => {
  const text = "Ala %% sprawdzić %% ma kota.\n\n%% cały akapit %%";
  assert.equal(fileBody(text), text);
});

test("typografia omija uwagi tak jak kod, przy składaniu i przy pisaniu", () => {
  assert.equal(typeset('Mówi "tak" %% czy "nie"? -- sprawdzić... %% i wychodzi...'), `Mówi „tak” %% czy "nie"? -- sprawdzić... %% i${NBSP}wychodzi…`);
  // Pisanie w uwadze zostawia znaki z klawiatury; po jej zamknięciu reguły wracają.
  assert.equal(smartInput("Tekst %% uwaga ", '"'), null);
  assert.equal(smartInput("Tekst %% uwaga..", "."), null);
  assert.equal(smartInput("Tekst %% uwaga -", "-"), null);
  assert.deepEqual(smartInput("Tekst %% uwaga %% i ", '"'), { remove: 0, insert: "„" });
  assert.deepEqual(smartInput("Kod `%%` i ", '"'), { remove: 0, insert: "„" });
  assert.equal(insideNote("a %% b"), true);
  assert.equal(insideNote("a %% b %% c"), false);
  assert.equal(insideNote("a `%%` b"), false);
  assert.equal(insideNote("a %% b ` c"), true);
});

test("narzędzie stylu nie liczy uwag: ani słów, ani zdań, ani powtórzeń", () => {
  const text = "Latarnia świeciła nad zatoką. %% Latarnia, latarnia, latarnia: za dużo latarni? %% Mgła przyszła później.\n\n%% Latarnia w całym akapicie uwagi. %%";
  const report = styleOf(text);
  assert.equal(report.sentences, 2);
  assert.equal(report.words, 4 + 3);
  assert.deepEqual(report.echoes, []);
  assert.deepEqual(
    [...report.longest].sort((a, b) => a.from - b.from).map((sentence) => text.slice(sentence.from, sentence.to)),
    ["Latarnia świeciła nad zatoką.", "Mgła przyszła później."],
  );
  // Uwaga w środku zdania go nie dzieli, a położenia słów po niej zostają prawdziwe.
  const split = "Mgła %% Gęsta. Biała? %% przyszła nad mgłę.";
  const echo = styleOf(split).echoes[0];
  assert.equal(styleOf(split).sentences, 1);
  assert.deepEqual(
    echo?.ranges.map(([from, to]) => split.slice(from, to)),
    ["Mgła", "mgłę"],
  );
  assert.equal(blankNotes("a %% b %% c"), "a         c");
  assert.equal(blankNotes("bez uwag"), "bez uwag");
});

test("słowa, które idą do pliku, liczą się bez uwag, a początek tekstu na liście ich nie pokazuje", () => {
  const text = "Ala %% dwa słowa %% ma kota.\n\n%% trzy słowa uwagi %%\n\nKoniec.";
  assert.equal(countWords(text), 9);
  assert.equal(countWords(readerText(text)), 4);
  assert.equal(readerText(text), "Ala ma kota.\n\n\nKoniec.");
  assert.equal(readerText("Bez uwag."), "Bez uwag.");
  assert.equal(readerText("```\n%% kod %%\n```"), "```\n%% kod %%\n```");
  assert.equal(excerpt(text), "Ala ma kota. Koniec.");
  // Tekst z samych uwag nie jest pusty: lista pokazuje wtedy ich treść.
  assert.equal(excerpt("%% pomysł na scenę %%"), "pomysł na scenę");
});

test("dziwny tekst nie zatrzymuje czytania znaczników: długie ciągi procentów, apostrofów i odstępów", () => {
  const started = cpuNow();
  const cases = [
    "%".repeat(200_000),
    "%% ".repeat(70_000),
    `%%${" ".repeat(200_000)}`,
    `${" ".repeat(200_000)}%% a %%${" ".repeat(200_000)}x`,
    `%% a %%${" ".repeat(200_000)}`,
    "`".repeat(200_000),
    "`a".repeat(100_000),
    // na przemian kod i uwaga: każdy kawałek wiersza zostaje, żaden nie jest czytany drugi raz
    "`%%".repeat(70_000),
    `${"> ".repeat(100_000)}%% a %%`,
    `${"#".repeat(200_000)} %% a %%`,
    `${"1".repeat(200_000)}. %% a %%`,
    "%% a %%\n".repeat(30_000),
    "```\n".repeat(50_000),
  ];
  for (const text of cases) {
    assert.ok(markupOf(text).notes.length >= 0);
    assert.ok(readerText(text).length >= 0);
    assert.ok(parseBlocks(text.slice(0, 20_000)).length >= 0);
    const line = text.split("\n", 1)[0] as string;
    assert.equal(blankNotes(line).length, line.length);
    assert.equal(typeof insideNote(line), "boolean");
    assert.ok(typeset(line.slice(0, 20_000)).length >= 0);
    assert.ok(styleOf(text).sentences >= 0);
  }
  assert.equal(markupOf("%% a %%\n".repeat(30_000)).notes.length, 30_000);
  // Czytanie kwadratowe trwałoby tu minuty; granica jest luźna, bo testy biegną też na zajętej maszynie.
  assert.ok(cpuNow() - started < 20_000, `czytanie trwało ${cpuNow() - started} ms`);
});

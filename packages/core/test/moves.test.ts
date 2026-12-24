import assert from "node:assert/strict";
import { test } from "node:test";
import { type AnyDraftEvent, type Library, apply, cutText, emptyLibrary, firstWords, joinText, leadingHeading, manuscript, nextPartTitle, outlineAfter, pieceTitle, splitText, validate } from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

/** Dzieli treść w miejscu znaku `|`. */
const split = (marked: string) => splitText(marked.replace("|", ""), marked.indexOf("|"));
/** Wycina to, co stoi między `[` a `]`. */
const cut = (marked: string) => cutText(marked.replace(/[[\]]/g, ""), marked.indexOf("["), marked.indexOf("]") - 1);

test("podział między akapitami: znika tylko odstęp", () => {
  assert.deepEqual(split("Pierwszy akapit.\n\n|Drugi akapit.\n\nTrzeci.\n"), { head: "Pierwszy akapit.\n", tail: "Drugi akapit.\n\nTrzeci.\n" });
  assert.deepEqual(split("Pierwszy akapit.|\n\n\n\nDrugi akapit."), { head: "Pierwszy akapit.\n", tail: "Drugi akapit." });
  // Kursor w pustym wierszu między akapitami.
  assert.deepEqual(split("Pierwszy.\n|\nDrugi."), { head: "Pierwszy.\n", tail: "Drugi." });
});

test("podział w środku zdania zostawia słowa po obu stronach bez zbędnych odstępów", () => {
  assert.deepEqual(split("Szli długo, | aż zrobiło się ciemno."), { head: "Szli długo,\n", tail: "aż zrobiło się ciemno." });
  assert.deepEqual(split("Szli dłu|go."), { head: "Szli dłu\n", tail: "go." });
});

test("kursor na samym początku albo końcu daje pustą część", () => {
  assert.deepEqual(split("|Cały tekst."), { head: "", tail: "Cały tekst." });
  assert.deepEqual(split("\n\n  |Cały tekst."), { head: "", tail: "  Cały tekst." });
  assert.deepEqual(split("Cały tekst.|"), { head: "Cały tekst.\n", tail: "" });
  assert.deepEqual(split("Cały tekst.|\n\n   \n"), { head: "Cały tekst.\n", tail: "" });
  assert.deepEqual(split("|"), { head: "", tail: "" });
  // Miejsce spoza treści nie rzuca błędem: liczy się najbliższy koniec.
  assert.deepEqual(splitText("Ala", 99), { head: "Ala\n", tail: "" });
  assert.deepEqual(splitText("Ala", -5), { head: "", tail: "Ala" });
  assert.deepEqual(splitText("Ala", Number.NaN), { head: "", tail: "Ala" });
});

test("wcięcie pierwszego wiersza drugiej części zostaje", () => {
  assert.deepEqual(split("Wstęp.\n\n|    wcięty wiersz\n"), { head: "Wstęp.\n", tail: "    wcięty wiersz\n" });
  // Kursor w samym wcięciu tnie przed wierszem.
  assert.deepEqual(split("Wstęp.\n  |  wcięty wiersz\n"), { head: "Wstęp.\n", tail: "    wcięty wiersz\n" });
});

test("podział listy: obie części zostają listami", () => {
  assert.deepEqual(split("- jeden\n- dwa\n|- trzy\n- cztery\n"), { head: "- jeden\n- dwa\n", tail: "- trzy\n- cztery\n" });
  // W środku pozycji: jej druga połowa dostaje własny znak listy.
  assert.deepEqual(split("- jeden\n- dwa i |pół\n- trzy\n"), { head: "- jeden\n- dwa i\n", tail: "- pół\n- trzy\n" });
  assert.deepEqual(split("1. jeden\n2. dwa i |pół\n3. trzy\n"), { head: "1. jeden\n2. dwa i\n", tail: "2. pół\n3. trzy\n" });
  assert.deepEqual(split("  * wcięta po|zycja\n"), { head: "  * wcięta po\n", tail: "  * zycja\n" });
  // Kursor tuż za znakiem listy: cała pozycja idzie do drugiej części.
  assert.deepEqual(split("- jeden\n- |dwa\n"), { head: "- jeden\n", tail: "- dwa\n" });
  // Koniec pozycji: nie ma czego oznaczać.
  assert.deepEqual(split("- jeden|\n- dwa\n"), { head: "- jeden\n", tail: "- dwa\n" });
});

test("podział cytatu i nagłówka", () => {
  assert.deepEqual(split("> Pierwsze zdanie. |Drugie zdanie.\n"), { head: "> Pierwsze zdanie.\n", tail: "> Drugie zdanie.\n" });
  assert.deepEqual(split("# Tytuł |rozdziału\n\nTreść."), { head: "# Tytuł\n", tail: "rozdziału\n\nTreść." });
  assert.deepEqual(split("Wstęp.\n\n## |Część druga\n\nTreść."), { head: "Wstęp.\n", tail: "## Część druga\n\nTreść." });
});

test("podział w bloku kodu zamyka blok w pierwszej części i otwiera go w drugiej", () => {
  const code = "Wstęp.\n\n```js\nconst a = 1;\n|const b = 2;\n```\n\nDalej.\n";
  assert.deepEqual(split(code), { head: "Wstęp.\n\n```js\nconst a = 1;\n```\n", tail: "```js\nconst b = 2;\n```\n\nDalej.\n" });
  // W środku wiersza kodu: nic z kodu nie znika, nawet odstępy.
  assert.deepEqual(split("```\nlet x =|  1;\n# to nie nagłówek\n```\n"), { head: "```\nlet x =\n```\n", tail: "```\n  1;\n# to nie nagłówek\n```\n" });
  // Blok z tyldami zamyka się tyldami.
  assert.deepEqual(split("~~~~\na\n|b\n~~~~\n"), { head: "~~~~\na\n~~~~\n", tail: "~~~~\nb\n~~~~\n" });
});

test("kursor przy granicy bloku kodu nie zostawia pustego bloku", () => {
  const whole = { head: "Wstęp.\n", tail: "```js\nkod();\n```\n\nDalej.\n" };
  // Na wierszu otwierającym i tuż za nim: cały blok idzie do drugiej części.
  assert.deepEqual(split("Wstęp.\n\n|```js\nkod();\n```\n\nDalej.\n"), whole);
  assert.deepEqual(split("Wstęp.\n\n```js|\nkod();\n```\n\nDalej.\n"), whole);
  assert.deepEqual(split("Wstęp.\n\n```js\n|kod();\n```\n\nDalej.\n"), whole);
  // Na wierszu zamykającym i tuż przed nim: cały blok zostaje w pierwszej.
  const kept = { head: "Wstęp.\n\n```js\nkod();\n```\n", tail: "Dalej.\n" };
  assert.deepEqual(split("Wstęp.\n\n```js\nkod();|\n```\n\nDalej.\n"), kept);
  assert.deepEqual(split("Wstęp.\n\n```js\nkod();\n|```\n\nDalej.\n"), kept);
  assert.deepEqual(split("Wstęp.\n\n```js\nkod();\n```|\n\nDalej.\n"), kept);
});

test("nic poza odstępem nie znika przy żadnym miejscu podziału", () => {
  const text = "# Tytuł\n\nAkapit pierwszy, *ważny*.\n\n- raz\n- dwa\n\n> cytat\n\n```\nkod  z odstępami\n\n# nie nagłówek\n```\n\n***\n\nKoniec.\n";
  const letters = (value: string) => value.replace(/\s/g, "");
  for (let at = 0; at <= text.length; at++) {
    const { head, tail } = splitText(text, at);
    // Dochodzi najwyżej znacznik: zamknięcie i otwarcie bloku kodu albo znak listy, cytatu.
    const added = letters(head + tail).length - letters(text).length;
    assert.ok(added >= 0 && added <= 6, `miejsce ${at}: różnica ${added}`);
    assert.ok(letters(head + tail).replace(/```/g, "").replace(/[->]/g, "").length >= letters(text).replace(/```/g, "").replace(/[->]/g, "").length, `miejsce ${at}`);
  }
});

test("bardzo długi tekst dzieli się szybko, także gdy jest jednym wierszem", () => {
  const line = "słowo ".repeat(600_000);
  const lines = "Zdanie w akapicie.\n\n".repeat(200_000);
  const started = cpuNow();
  // W środku słowa nie znika nic, a pierwsza część kończy się końcem wiersza.
  const one = splitText(line, 1_800_003);
  assert.equal(one.head.length + one.tail.length, line.length + 1);
  // Między akapitami: z dwóch końców wiersza zostaje jeden.
  const many = splitText(lines, 2_000_000);
  assert.equal(many.head.length + many.tail.length, lines.length - 1);
  assert.equal(many.tail.length, 2_000_000);
  const piece = cutText(lines, 1_000_000, 3_000_000);
  assert.equal(piece.piece.length, 2_000_000 - 1);
  assert.equal(joinText(many.head, many.tail).text.length, lines.length - 1);
  assert.ok(cpuNow() - started < 2000, "podział nie może zamrozić karty");
});

test("nagłówek na początku drugiej części staje się propozycją tytułu", () => {
  assert.deepEqual(leadingHeading("## Część druga\n\nTreść.\n"), { title: "Część druga", rest: "Treść.\n" });
  assert.deepEqual(leadingHeading("\n\n# *Wyróżniony* tytuł ##\nTreść."), { title: "Wyróżniony tytuł", rest: "Treść." });
  assert.deepEqual(leadingHeading("# Sam nagłówek"), { title: "Sam nagłówek", rest: "" });
  assert.equal(leadingHeading("Zwykły akapit.\n\n# Nagłówek dalej"), null);
  assert.equal(leadingHeading("```\n# komentarz w kodzie\n```"), null);
  assert.equal(leadingHeading(`# ${"bardzo ".repeat(60)}długi`), null, "nagłówek dłuższy niż tytuł");
  assert.equal(leadingHeading(""), null);
});

test("tytuł dalszego ciągu liczy części i omija zajęte tytuły", () => {
  assert.equal(nextPartTitle("Latarnik"), "Latarnik (2)");
  assert.equal(nextPartTitle("Latarnik (2)"), "Latarnik (3)");
  assert.equal(nextPartTitle("Latarnik", ["Latarnik (2)", "Latarnik (3)"]), "Latarnik (4)");
  assert.equal(nextPartTitle("  "), "");
  const long = nextPartTitle("a".repeat(300));
  assert.equal(long.length, 300);
  assert.ok(long.endsWith(" (2)"));
});

test("tytuł wyciętego fragmentu to jego nagłówek albo pierwsze słowa", () => {
  assert.equal(pieceTitle("## Scena w tramwaju\n\nJechali długo."), "Scena w tramwaju");
  assert.equal(pieceTitle("Jechali *długo*, aż za rzekę."), "Jechali długo, aż za rzekę");
  // Tytułem jest pierwszy wiersz, nie cały fragment.
  assert.equal(pieceTitle("Dokąd jechali?\n\nNikt nie wiedział."), "Dokąd jechali?");
  // Znak listy, cytatu i kreska dialogu nie należą do tytułu; blok kodu daje tytuł ze swojego pierwszego wiersza.
  assert.equal(pieceTitle("- Do młynarzowej dwa bochenki.\n- Do szkoły trzy.\n"), "Do młynarzowej dwa bochenki");
  assert.equal(pieceTitle("> Zima też się liczy.\n"), "Zima też się liczy");
  assert.equal(pieceTitle("— Chcę odkupić jeden — oznajmił. — Ten, w którym poznałem żonę i w którym padało.\n"), "Chcę odkupić jeden — oznajmił");
  assert.equal(pieceTitle("```js\nconst b = 2;\n```\n"), "const b = 2;");
  assert.equal(pieceTitle("Tak. Potem wyjechali z miasta i nikt ich więcej nie widział, choć szukano długo."), "Tak. Potem wyjechali z miasta i nikt ich więcej nie…");
  assert.equal(pieceTitle("Jechali..."), "Jechali...");
  assert.equal(pieceTitle("   \n"), "");
  // Początek treści do podglądu: pierwszy wiersz bez znaczników, skrócony na granicy słowa.
  assert.equal(firstWords("\n\n## *Zima* druga\n\nRok później."), "Zima druga");
  assert.equal(firstWords("1. Pierwsza rzecz na liście.\n2. Druga."), "Pierwsza rzecz na liście.");
  assert.equal(firstWords("Rok później śnieg nie spadł wcale.", 20), "Rok później śnieg…");
  assert.equal(firstWords("Pamiętnikznalezionywszufladziestaregobiurka", 10), "Pamiętnik…");
  assert.equal(firstWords("```\n```\n"), "");
  assert.equal(pieceTitle("Jechali długo, aż za rzekę, gdzie kończyły się tory i zaczynały pola, a potem jeszcze dalej."), "Jechali długo, aż za rzekę, gdzie kończyły się tory i…");
});

test("wycięcie ze środka zdania zrasta zdanie", () => {
  assert.deepEqual(cut("Ala ma [kota i] psa."), { rest: "Ala ma psa.", piece: "kota i\n", at: 6 });
  assert.deepEqual(cut("Ala ma [kota], a nie psa."), { rest: "Ala ma, a nie psa.", piece: "kota\n", at: 6 });
  assert.deepEqual(cut("Ala ma ko[tecz]ka."), { rest: "Ala ma koka.", piece: "tecz\n", at: 9 });
});

test("wycięcie całych akapitów zostawia jeden pusty wiersz", () => {
  assert.deepEqual(cut("Pierwszy.\n\n[Drugi.\n\n]Trzeci.\n"), { rest: "Pierwszy.\n\nTrzeci.\n", piece: "Drugi.\n", at: 11 });
  assert.deepEqual(cut("Pierwszy.\n\n[Drugi.]\n\nTrzeci.\n"), { rest: "Pierwszy.\n\nTrzeci.\n", piece: "Drugi.\n", at: 11 });
  assert.deepEqual(cut("Pierwszy.\n\nDrugi. [Koniec drugiego.]\n\nTrzeci.\n"), { rest: "Pierwszy.\n\nDrugi.\n\nTrzeci.\n", piece: "Koniec drugiego.\n", at: 19 });
});

test("wycięcie z początku, z końca i całości", () => {
  assert.deepEqual(cut("[Pierwszy.\n\n]Drugi.\n"), { rest: "Drugi.\n", piece: "Pierwszy.\n", at: 0 });
  assert.deepEqual(cut("Pierwszy.\n\n[Drugi.\n]"), { rest: "Pierwszy.\n", piece: "Drugi.\n", at: 9 });
  assert.deepEqual(cut("[Cały tekst.\n]"), { rest: "", piece: "Cały tekst.\n", at: 0 });
  // Zaznaczenie z samych odstępów niczego nie wycina.
  assert.deepEqual(cut("Pierwszy.[\n\n]Drugi."), { rest: "Pierwszy.\n\nDrugi.", piece: "", at: 9 });
  // Koniec przed początkiem: zaznaczenie prowadzone od tyłu.
  assert.deepEqual(cutText("Ala ma kota.", 11, 7), { rest: "Ala ma.", piece: "kota\n", at: 6 });
});

test("wycięcie pozycji listy nie rozrywa listy", () => {
  assert.deepEqual(cut("- raz\n[- dwa\n]- trzy\n"), { rest: "- raz\n- trzy\n", piece: "- dwa\n", at: 6 });
  // Wiersz zaznaczony bez swojego końca: po nim nie zostaje pusty wiersz w środku listy.
  assert.deepEqual(cut("- raz\n[- dwa]\n- trzy\n"), { rest: "- raz\n- trzy\n", piece: "- dwa\n", at: 6 });
  // Ostatnia pozycja listy przed akapitem i pierwsza po akapicie: odstęp między blokami zostaje.
  assert.deepEqual(cut("- raz\n[- dwa]\n\nAkapit.\n"), { rest: "- raz\n\nAkapit.\n", piece: "- dwa\n", at: 7 });
  assert.deepEqual(cut("Akapit.\n\n[- raz]\n- dwa\n"), { rest: "Akapit.\n\n- dwa\n", piece: "- raz\n", at: 9 });
  // Akapit spomiędzy akapitów: zostaje jeden pusty wiersz, nie dwa.
  assert.deepEqual(cut("Pierwszy.\n\n[Drugi.]\n\nTrzeci.\n"), { rest: "Pierwszy.\n\nTrzeci.\n", piece: "Drugi.\n", at: 11 });
  // Koniec wiersza razem z początkiem następnego: reszty zrastają się w jedno zdanie, jak po skreśleniu.
  assert.deepEqual(cut("Ala ma [kota.\nOla ma ]psa.\n"), { rest: "Ala ma psa.\n", piece: "kota.\nOla ma\n", at: 6 });
  // Od końca wiersza do środka następnego: to, co zostało z drugiego wiersza, zostaje w osobnym wierszu.
  assert.deepEqual(cut("Ala ma kota.[\nOla ma ]psa.\n"), { rest: "Ala ma kota.\npsa.\n", piece: "Ola ma\n", at: 13 });
  // Wcięcie zagnieżdżonej pozycji, która zostaje, nie znika razem z wierszem nad nią.
  assert.deepEqual(cut("- raz\n[- dwa\n]  - trzy\n"), { rest: "- raz\n  - trzy\n", piece: "- dwa\n", at: 6 });
});

test("wycięcie w bloku kodu: fragment i reszta mają zamknięte bloki", () => {
  assert.deepEqual(cut("```js\na();\n[b();\n]c();\n```\n"), { rest: "```js\na();\nc();\n```\n", piece: "```js\nb();\n```\n", at: 11 });
  // Zaznaczenie wchodzi do bloku z zewnątrz: blok dzieli się między fragment i resztę.
  assert.deepEqual(cut("Wstęp.\n\n[Akapit.\n\n```\na();\n]b();\n```\n"), { rest: "Wstęp.\n\n```\nb();\n```\n", piece: "Akapit.\n\n```\na();\n```\n", at: 8 });
  // Zaznaczenie wychodzi z bloku.
  assert.deepEqual(cut("```\na();\n[b();\n```\n\nAkapit.\n]\nKoniec.\n"), { rest: "```\na();\n```\n\nKoniec.\n", piece: "```\nb();\n```\n\nAkapit.\n", at: 14 });
});

test("dołączenie tekstu: pusty wiersz między nimi, tytuł jako nagłówek", () => {
  assert.deepEqual(joinText("Pierwszy tekst.\n", "Drugi tekst.\n"), { text: "Pierwszy tekst.\n\nDrugi tekst.\n", at: 17 });
  assert.deepEqual(joinText("Pierwszy tekst.", "\n\nDrugi tekst.\n\n\n", "Tytuł  drugiego"), { text: "Pierwszy tekst.\n\n# Tytuł drugiego\n\nDrugi tekst.\n", at: 17 });
  // Nagłówek staje na poziomie najwyższych nagłówków tekstu, do którego dołącza.
  assert.equal(joinText("## Część pierwsza\n\nA.\n\n### Scena\n\nB.", "C.", "Część druga").text, "## Część pierwsza\n\nA.\n\n### Scena\n\nB.\n\n## Część druga\n\nC.\n");
  // Do pustego tekstu i pusty tekst.
  assert.deepEqual(joinText("", "Drugi."), { text: "Drugi.\n", at: 0 });
  assert.deepEqual(joinText("Pierwszy.", "  \n"), { text: "Pierwszy.", at: 9 });
  assert.deepEqual(joinText("Pierwszy.", "", "Sam tytuł"), { text: "Pierwszy.\n\n# Sam tytuł\n", at: 11 });
  // Niezamknięty blok kodu nie pochłania dołączonej treści.
  assert.equal(joinText("```\nkod\n", "Proza.").text, "```\nkod\n```\n\nProza.\n");
});

let counter = 0;
function event<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  counter += 1;
  return { id: `e${counter}`, at: new Date(Date.UTC(2026, 2, 1, 8, counter)).toISOString(), device: "test", type, payload } as AnyDraftEvent;
}

function book(): Library {
  let lib = emptyLibrary();
  lib = apply(lib, event("shelf.set", { shelf: "Książka", kind: "book" }));
  for (const id of ["a", "b", "c"]) lib = apply(lib, event("work.created", { workId: id, revisionId: `${id}1`, title: id, shelf: "Książka", date: null, text: "", origin: "editor" }));
  lib = apply(lib, event("work.created", { workId: "notatka", revisionId: "n1", title: "notatka", shelf: "Książka", date: null, text: "", origin: "editor", role: "note" }));
  return lib;
}

const order = (lib: Library) => manuscript(lib, "Książka").items.map((item) => (item.type === "part" ? `[${item.title}]` : item.work.id));

test("nowy rozdział staje w konspekcie tuż za tym, z którego powstał", () => {
  let lib = book();
  lib = apply(lib, event("shelf.set", { shelf: "Książka", outline: [{ part: "Część I", id: "p1" }, { work: "a" }, { work: "b" }, { part: "Część II", id: "p2" }, { work: "c" }] }));
  lib = apply(lib, event("work.created", { workId: "nowy", revisionId: "nowy1", title: "nowy", shelf: "Książka", date: null, text: "", origin: "move" }));
  assert.deepEqual(order(lib), ["[Część I]", "a", "b", "[Część II]", "c", "nowy"], "bez konspektu nowy rozdział stoi na końcu");
  const outline = outlineAfter(lib, "Książka", "a", "nowy");
  assert.deepEqual(outline, [{ part: "Część I", id: "p1" }, { work: "a" }, { work: "nowy" }, { work: "b" }, { part: "Część II", id: "p2" }, { work: "c" }]);
  lib = apply(lib, event("shelf.set", { shelf: "Książka", outline: outline ?? [] }));
  assert.deepEqual(order(lib), ["[Część I]", "a", "nowy", "b", "[Część II]", "c"]);
  // Ostatni rozdział części: nowy zostaje w tej samej części, przed nagłówkiem następnej.
  assert.deepEqual(outlineAfter(lib, "Książka", "b", "nowy"), [{ part: "Część I", id: "p1" }, { work: "a" }, { work: "b" }, { work: "nowy" }, { part: "Część II", id: "p2" }, { work: "c" }]);
});

test("konspekt powstaje także w książce, która go jeszcze nie ma, i nie gubi rozdziału z kosza", () => {
  let lib = book();
  lib = apply(lib, event("work.created", { workId: "nowy", revisionId: "nowy1", title: "nowy", shelf: "Książka", date: null, text: "", origin: "move" }));
  assert.deepEqual(outlineAfter(lib, "Książka", "a", "nowy"), [{ work: "a" }, { work: "nowy" }, { work: "b" }, { work: "c" }]);
  // Rozdział w koszu trzyma swoje miejsce w konspekcie na wypadek przywrócenia.
  lib = apply(lib, event("shelf.set", { shelf: "Książka", outline: [{ work: "a" }, { work: "b" }, { work: "c" }] }));
  lib = apply(lib, event("work.trashed", { workId: "b" }));
  assert.deepEqual(outlineAfter(lib, "Książka", "a", "nowy"), [{ work: "a" }, { work: "nowy" }, { work: "b" }, { work: "c" }]);
});

test("notatka i tekst spoza książki nie zmieniają konspektu", () => {
  let lib = book();
  lib = apply(lib, event("work.created", { workId: "nowy", revisionId: "nowy1", title: "nowy", shelf: "Książka", date: null, text: "", origin: "move", role: "cut" }));
  assert.equal(outlineAfter(lib, "Książka", "a", "nowy"), null, "odłożony fragment nie jest rozdziałem");
  assert.equal(outlineAfter(lib, "Książka", "notatka", "a"), null);
  assert.equal(outlineAfter(lib, "Książka", "a", "a"), null);
  assert.equal(outlineAfter(lib, "Nie ma takiej", "a", "b"), null);
  // Teczka i dziennik nie mają konspektu: podział nie zakłada im go przy okazji.
  lib = apply(lib, event("work.created", { workId: "t1", revisionId: "t1r", title: "t1", shelf: "Teczka", date: null, text: "", origin: "editor" }));
  lib = apply(lib, event("work.created", { workId: "t2", revisionId: "t2r", title: "t2", shelf: "Teczka", date: null, text: "", origin: "move" }));
  assert.equal(outlineAfter(lib, "Teczka", "t1", "t2"), null);
  lib = apply(lib, event("shelf.set", { shelf: "Teczka", kind: "collection" }));
  assert.equal(outlineAfter(lib, "Teczka", "t1", "t2"), null);
});

test("wersja z przeniesioną treścią: urządzenie może ją wysłać, a ślad pisania pamięta jej pochodzenie", () => {
  let lib = emptyLibrary();
  const first = event("work.created", { workId: "a", revisionId: "a1", title: "Całość", shelf: "Teczka", date: null, text: "raz dwa trzy cztery", origin: "editor" });
  assert.equal(validate(lib, first, true), null);
  lib = apply(lib, first);
  const tail = event("work.created", { workId: "b", revisionId: "b1", title: "Całość (2)", shelf: "Teczka", date: null, text: "trzy cztery", origin: "move", note: "Wydzielono z tekstu „Całość”" });
  const head = event("work.revised", { workId: "a", revisionId: "a2", baseRevisionId: "a1", text: "raz dwa", origin: "move", note: "Dalszy ciąg przeniesiono do tekstu „Całość (2)”" });
  assert.equal(validate(lib, tail, true), null);
  lib = apply(lib, tail);
  assert.equal(validate(lib, head, true), null);
  lib = apply(lib, head);
  assert.equal(lib.works.a?.text, "raz dwa");
  assert.equal(lib.works.b?.text, "trzy cztery");
  const trail = Object.values(lib.activity).flatMap((bucket) => Object.values(bucket));
  assert.deepEqual(trail.map((entry) => [entry.workId, entry.origin, entry.added, entry.removed]).sort(), [
    ["a", "editor", 4, 0],
    ["a", "move", 0, 2],
    ["b", "move", 2, 0],
  ]);
  // Pochodzenie, którego biblioteka nie zna, nadal jest odmową.
  const unknown = { ...head, id: "inne", payload: { ...head.payload, revisionId: "a3", baseRevisionId: "a2", origin: "teleport" } } as unknown as AnyDraftEvent;
  assert.equal(validate(lib, unknown, true), "Nieznane pochodzenie wersji.");
});

// ——— Przypisy ———

test("podział: treść przypisu idzie za swoim odsyłaczem", () => {
  // Odsyłacz zostaje, treść stała za kursorem.
  assert.deepEqual(split("Pierwszy[^1].\n\n|Drugi[^2].\n\n[^1]: do pierwszego\n\n[^2]: do drugiego\n"), {
    head: "Pierwszy[^1].\n\n[^1]: do pierwszego\n",
    tail: "Drugi[^2].\n\n[^2]: do drugiego\n",
  });
  // Odsyłacz odchodzi, treść stała przed kursorem.
  assert.deepEqual(split("Pierwszy.\n\n[^mapa]: skala\ndrugi wiersz\n\nŚrodek.\n\n|Drugi[^Mapa].\n"), {
    head: "Pierwszy.\n\nŚrodek.\n",
    tail: "Drugi[^Mapa].\n\n[^mapa]: skala\ndrugi wiersz\n",
  });
  // Przypisy bez pustego wiersza między sobą, a za nimi dalszy tekst.
  assert.deepEqual(split("A[^1] i[^2].\n\n|B.\n\n[^1]: raz\n[^2]: dwa\n\nC.\n"), { head: "A[^1] i[^2].\n\n[^1]: raz\n\n[^2]: dwa\n", tail: "B.\n\nC.\n" });
});

test("podział: przypis potrzebny w obu częściach jest w obu, a zepsuty zostaje, gdzie był", () => {
  assert.deepEqual(split("A[^1].\n\n|B[^1].\n\n[^1]: wspólny\n"), { head: "A[^1].\n\n[^1]: wspólny\n", tail: "B[^1].\n\n[^1]: wspólny\n" });
  // Odsyłacz bez treści, treść bez odsyłacza i druga treść o tej samej etykiecie nikogo nie ruszają.
  const odd = "A[^x].\n\nB.\n\n[^sam]: nikt mnie nie woła\n";
  assert.deepEqual(split(odd.replace("B.", "|B.")), { head: "A[^x].\n", tail: "B.\n\n[^sam]: nikt mnie nie woła\n" });
  assert.deepEqual(split("A[^1].\n\n|B.\n\n[^1]: raz\n\n[^1]: drugi raz\n"), { head: "A[^1].\n\n[^1]: raz\n", tail: "B.\n\n[^1]: drugi raz\n" });
  // Odsyłacz w kodzie i w uwadze niczego nie woła.
  assert.deepEqual(split("A `[^1]` %%[^1]%%\n\n|B[^1].\n\n[^1]: raz\n"), { head: "A `[^1]` %%[^1]%%\n", tail: "B[^1].\n\n[^1]: raz\n" });
});

test("kursor przed samymi przypisami to kursor na końcu treści", () => {
  assert.deepEqual(split("Całość[^1].\n\n|[^1]: przypis\n"), { head: "Całość[^1].\n\n[^1]: przypis\n", tail: "" });
});

test("wycięcie: przypis idzie za fragmentem, a miejsce po fragmencie dalej się zgadza", () => {
  const text = "Wstęp.\n\n[^2]: do środka\n\nPrzed.\n\nŚrodek[^2].\n\nPo[^1].\n\n[^1]: do końca\n";
  const from = text.indexOf("Środek");
  const parts = cutText(text, from, from + "Środek[^2].".length);
  assert.equal(parts.piece, "Środek[^2].\n\n[^2]: do środka\n");
  assert.equal(parts.rest, "Wstęp.\n\nPrzed.\n\nPo[^1].\n\n[^1]: do końca\n");
  assert.equal(parts.rest.slice(parts.at), "Po[^1].\n\n[^1]: do końca\n");
  // Przypis zaznaczony razem z cudzym odsyłaczem zostaje przy odsyłaczu.
  const mixed = "A[^1].\n\nB.\n\n[^1]: raz\n";
  const start = mixed.indexOf("B.");
  assert.deepEqual(cutText(mixed, start, mixed.length), { rest: "A[^1].\n\n[^1]: raz\n", piece: "B.\n", at: "A[^1].".length });
  // Same przypisy autor wycina świadomie: idą tam, dokąd je wycina.
  const only = cutText("A[^1].\n\n[^1]: raz\n", "A[^1].\n\n".length, "A[^1].\n\n[^1]: raz\n".length);
  assert.equal(only.piece, "[^1]: raz\n");
  assert.equal(only.rest, "A[^1].\n");
});

test("dołączenie: przypisy o tych samych etykietach się nie mieszają", () => {
  const joined = joinText("Raz[^1] i[^mapa].\n\n[^1]: pierwszy\n\n[^mapa]: plan\n", "Dwa[^1], trzy[^2] i[^mapa].\n\n[^1]: inny\n\n[^2]: drugi\n\n[^mapa]: szkic\n");
  assert.equal(joined.text, "Raz[^1] i[^mapa].\n\n[^1]: pierwszy\n\n[^mapa]: plan\n\nDwa[^3], trzy[^2] i[^mapa-2].\n\n[^3]: inny\n\n[^2]: drugi\n\n[^mapa-2]: szkic\n");
  // Ta sama treść to ten sam przypis; odsyłacz bez treści trafia na swoją.
  assert.equal(joinText("A[^1].\n\n[^1]: wspólny\n", "B[^1].\n\n[^1]: wspólny\n").text, "A[^1].\n\n[^1]: wspólny\n\nB[^1].\n");
  assert.equal(joinText("A.\n\n[^1]: raz\n", "B[^1].\n").text, "A.\n\n[^1]: raz\n\nB[^1].\n");
});

test("podział i dołączenie z powrotem oddają te same odsyłacze i te same przypisy", () => {
  const source = "A[^1].\n\nB[^2] i[^1].\n\n[^1]: raz\n\n[^2]: dwa\n";
  const { head, tail } = splitText(source, source.indexOf("B["));
  const back = joinText(head, tail).text;
  assert.equal(back, "A[^1].\n\n[^1]: raz\n\nB[^2] i[^1].\n\n[^2]: dwa\n");
});

test("przypisy: tytuł i pierwsze słowa bez znaczników, a nagłówek z uwagą zostaje w treści", () => {
  assert.equal(firstWords("%% od czego zacząć? %%\n\nSzli długo[^1] %% za długo %%.\n"), "Szli długo.");
  assert.equal(leadingHeading("# Powrót %% zmienić %%\n\nTreść."), null);
  assert.equal(leadingHeading("# Powrót[^1]\n\nTreść."), null);
  assert.equal(pieceTitle("# Powrót[^1]\n\nTreść."), "Powrót");
});

test("przypisy w bardzo długim tekście: podział i dołączenie liczą się od razu", () => {
  const paragraphs = Array.from({ length: 4000 }, (_, index) => `Akapit ${index}[^${index}].`);
  const notes = Array.from({ length: 4000 }, (_, index) => `[^${index}]: przypis ${index}`);
  const long = `${paragraphs.join("\n\n")}\n\n${notes.join("\n\n")}\n`;
  const started = process.cpuUsage();
  const { head, tail } = splitText(long, long.indexOf("Akapit 2000"));
  assert.ok(head.endsWith("[^1999]: przypis 1999\n"));
  assert.ok(!tail.includes("[^1999]:") && tail.includes("[^2000]: przypis 2000"));
  const joined = joinText(long, long.replaceAll(": przypis", ": inny")).text;
  assert.ok(joined.includes("[^7999]: inny 3999"));
  splitText(`[^${"[^".repeat(100_000)}`, 50_000);
  const { user, system } = process.cpuUsage(started);
  assert.ok((user + system) / 1000 < 4000, `${(user + system) / 1000} ms`);
});

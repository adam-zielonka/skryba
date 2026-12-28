import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGE_CHARS, appendText, countChars, excerpt, excerptOf, headingsOf, pieceAt } from "../src/index.ts";
import { cpuMs } from "./cpu.ts";

test("początek tekstu na listę: nagłówek znika razem ze swoją linią, a pusty nie zabiera następnej", () => {
  assert.equal(excerpt("# Tytuł\n\nPierwszy akapit tekstu."), "Pierwszy akapit tekstu.");
  assert.equal(excerpt("##\tRozdział drugi\nTreść *wyróżniona*."), "Treść wyróżniona.");
  // sam znak nagłówka, z odstępem po nim albo bez: linia pod spodem jest już treścią
  assert.equal(excerpt("##\nPierwszy akapit tekstu.\n\nDrugi akapit."), "Pierwszy akapit tekstu. Drugi akapit.");
  assert.equal(excerpt("## \nPierwszy akapit tekstu."), "Pierwszy akapit tekstu.");
});

test("początek tekstu z biblioteki liczy się raz dla wersji i długości, a nowa wersja ma własny", () => {
  const text = `# Tytuł\n\n${"Pierwszy akapit tekstu, dość długi. ".repeat(12)}`;
  const work = { text };
  assert.equal(excerptOf(work, 60), excerpt(text, 60));
  assert.equal(excerptOf(work, 190), excerpt(text, 190));
  assert.equal(excerptOf(work), excerpt(text));
  // Zapamiętane: drugi odczyt nie czyta treści (obiekt z biblioteki się nie zmienia, tu zmieniony na próbę).
  const peeked = { text };
  assert.equal(excerptOf(peeked, 60), excerpt(text, 60));
  peeked.text = "Zupełnie inna treść.";
  assert.equal(excerptOf(peeked, 60), excerpt(text, 60));
  assert.equal(excerptOf(peeked, 61), "Zupełnie inna treść.");
  // Nowa wersja tekstu to nowy obiekt, więc i nowy początek.
  assert.equal(excerptOf({ ...work, text: "Krótko." }, 60), "Krótko.");
  assert.equal(excerptOf({ text: "" }, 60), "");
});

test("znaki ze spacjami: końce wierszy się nie liczą", () => {
  assert.equal(countChars(""), 0);
  assert.equal(countChars("Zażółć gęślą jaźń."), 18);
  assert.equal(countChars("Raz.\n\nDwa, trzy.\r\n"), 14);
  assert.equal(PAGE_CHARS, 1800);
});

test("nagłówki treści: poziom, tytuł i zakres; kod między płotkami się nie liczy", () => {
  const text = ["Wstęp.", "", "# Postacie", "Lena.", "", "## Witold", "Sprzedał wtorki.", "", "```", "# to nie nagłówek", "```", "", "# Miejsca", "Kantor."].join("\n");
  const headings = headingsOf(text);
  assert.deepEqual(
    headings.map((heading) => [heading.level, heading.title, text.slice(heading.from, heading.end).split("\n")[0]]),
    [
      [1, "Postacie", "# Postacie"],
      [2, "Witold", "## Witold"],
      [1, "Miejsca", "# Miejsca"],
    ],
  );
  // „Postacie” obejmuje też podrozdział, „Witold” kończy się przed następnym nagłówkiem wyższego poziomu.
  assert.equal(text.slice(headings[0]?.from, headings[0]?.end).includes("Sprzedał wtorki."), true);
  assert.equal(text.slice(headings[0]?.from, headings[0]?.end).includes("Kantor."), false);
  assert.equal(text.slice(headings[1]?.from, headings[1]?.end).endsWith("```\n\n"), true);
  assert.equal(headings[2]?.end, text.length);
  // Sam znak „#” bez tytułu i „#bez odstępu” nie są nagłówkami; końce wierszy z Windows nie psują tytułu.
  assert.deepEqual(headingsOf("#\n#etykieta\n# Tytuł\r\nTreść").map((heading) => heading.title), ["Tytuł"]);
  assert.deepEqual(headingsOf(""), []);
  // Krzyżyki zamykające nagłówek nie należą do tytułu; krzyżyk bez odstępu przed nim tak.
  assert.deepEqual(
    headingsOf("# Tytuł #\n## Drugi ##  \n# Język C#\n# Uwagi # i dopiski\n# #").map((heading) => heading.title),
    ["Tytuł", "Drugi", "Język C#", "Uwagi # i dopiski", "#"],
  );
});

test("dopisek do tekstu: na końcu, na początku i pod nagłówkiem, zawsze jako osobny akapit", () => {
  const text = "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\n# Miejsca\nKantor.\n";
  const end = appendText(text, "  Nowa myśl.\n", "end");
  assert.equal(end.text, "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\n# Miejsca\nKantor.\n\nNowa myśl.\n");
  assert.equal(end.text.slice(end.at), "Nowa myśl.\n");

  const start = appendText(`\n \n  Wcięty początek.\nDalej.`, "Nowa myśl.", "start");
  assert.equal(start.text, "Nowa myśl.\n\n  Wcięty początek.\nDalej.");
  assert.equal(start.at, 0);

  // Pod nagłówkiem: na końcu tego, co do niego należy, przed następnym nagłówkiem tego samego poziomu.
  const under = appendText(text, "Marta.", { under: 0 });
  assert.equal(under.text, "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\nMarta.\n\n# Miejsca\nKantor.\n");
  assert.equal(under.text.slice(under.at, under.at + 6), "Marta.");
  const nested = appendText(text, "Chce odkupić jeden.", { under: 1 });
  assert.equal(nested.text, "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\nChce odkupić jeden.\n\n# Miejsca\nKantor.\n");
  const last = appendText(text, "Dworzec.", { under: 2 });
  assert.equal(last.text, "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\n# Miejsca\nKantor.\n\nDworzec.\n");

  // Pusty tekst, pusty dopisek i nagłówek, którego już nie ma.
  assert.deepEqual(appendText("", "Pierwsze zdanie.", "end"), { text: "Pierwsze zdanie.\n", at: 0 });
  assert.deepEqual(appendText("  \n", "Pierwsze zdanie.", "start"), { text: "Pierwsze zdanie.\n", at: 0 });
  assert.deepEqual(appendText(text, "   ", "end"), { text, at: text.length });
  assert.equal(appendText(text, "Dopisek.", { under: 7 }).text, appendText(text, "Dopisek.", "end").text);
});

test("dopisek do tekstu nie zawiesza się na długich ciągach odstępów", () => {
  const spaces = " ".repeat(300_000);
  const spent = cpuMs(() => {
    appendText(`${spaces}a${spaces}`, "Dopisek.", "end");
    appendText(`${spaces}a${spaces}`, "Dopisek.", "start");
    appendText(`# A\n${spaces}a${"\n".repeat(200_000)}# B\n`, "Dopisek.", { under: 0 });
    headingsOf(`${"#".repeat(200_000)} ${spaces}\n`.repeat(2));
    // Tytuł z długim ciągiem odstępów w środku i krzyżykami na końcu: zamknięcie nagłówka szuka się od końca.
    assert.equal(headingsOf(`# a${spaces}b ${"#".repeat(100_000)}\n# c${spaces}#`).length, 2);
    // Sto tysięcy nagłówków, także schodzących coraz głębiej: zakresy liczą się jednym przejściem.
    assert.equal(headingsOf("# a\n".repeat(100_000)).length, 100_000);
    assert.equal(headingsOf(Array.from({ length: 60_000 }, (_, index) => `${"#".repeat((index % 6) + 1)} a`).join("\n")).length, 60_000);
  });
  assert.ok(spent < 2000, `zajęło ${Math.round(spent)} ms procesora`);
});

test("wstawka w miejscu kursora: w zdaniu zostaje w zdaniu, poza nim staje osobnym akapitem", () => {
  const put = (text: string, mark: string, addition: string) => {
    const at = text.indexOf(mark);
    const base = text.replace(mark, "");
    const piece = pieceAt(base, at, addition);
    const result = base.slice(0, at) + piece.insert + base.slice(at);
    // Zakres wskazuje samą wstawkę, bez odstępów dodanych dookoła.
    assert.equal(result.slice(piece.from, piece.to), addition.trim());
    return result;
  };
  // W środku zdania: jeden odstęp z każdej strony, bez podwajania istniejących i bez odstępu przed kropką.
  assert.equal(put("Latarnik|schodził.", "|", "powoli"), "Latarnik powoli schodził.");
  assert.equal(put("Latarnik |schodził.", "|", "powoli"), "Latarnik powoli schodził.");
  assert.equal(put("Latarnik| schodził.", "|", "powoli"), "Latarnik powoli schodził.");
  assert.equal(put("Latarnik schodził|.", "|", "powoli"), "Latarnik schodził powoli.");
  // Na końcu akapitu, na początku akapitu i na pustym wierszu: osobny akapit.
  assert.equal(put("Pierwszy akapit.|\n\nDrugi akapit.", "|", " Nowy akapit.\n"), "Pierwszy akapit.\n\nNowy akapit.\n\nDrugi akapit.");
  assert.equal(put("Pierwszy akapit.|\nDrugi wiersz.", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.\n\nDrugi wiersz.");
  assert.equal(put("Pierwszy akapit.\n\n|Drugi akapit.", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.\n\nDrugi akapit.");
  assert.equal(put("Pierwszy akapit.\n|\nDrugi akapit.", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.\n\nDrugi akapit.");
  assert.equal(put("Pierwszy akapit.\n\n|\n\nDrugi akapit.", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.\n\nDrugi akapit.");
  // Po otwierającym cudzysłowie albo nawiasie wstawka nie dostaje odstępu, także na końcu wiersza.
  assert.equal(put("Powiedziała: „|”, i wyszła.", "|", "na pewno tak"), "Powiedziała: „na pewno tak”, i wyszła.");
  assert.equal(put("Latarnik (|) schodził.", "|", "stary"), "Latarnik (stary) schodził.");
  assert.equal(put("Powiedziała: „|", "|", "na pewno tak"), "Powiedziała: „na pewno tak");
  // Tak samo w pustej parze znaków, które same nie mówią, czy otwierają, czy zamykają.
  assert.equal(put("Powiedziała: »|«, i wyszła.", "|", "na pewno tak"), "Powiedziała: »na pewno tak«, i wyszła.");
  assert.equal(put('Powiedziała: "|", i wyszła.', "|", "na pewno tak"), 'Powiedziała: "na pewno tak", i wyszła.');
  assert.equal(put("Powiedziała: '|', i wyszła.", "|", "na pewno tak"), "Powiedziała: 'na pewno tak', i wyszła.");
  assert.equal(put("Powiedziała: ‚|’, i wyszła.", "|", "na pewno tak"), "Powiedziała: ‚na pewno tak’, i wyszła.");
  // Między dwoma osobnymi cytatami odstępy zostają: to nie jest pusta para.
  assert.equal(put("«Tak»|«Nie»", "|", "albo"), "«Tak» albo «Nie»");
  assert.equal(put('"Tak"|i wyszła.', "|", "powiedziała"), '"Tak" powiedziała i wyszła.');
  // Wiersz zaczęty znacznikiem listy, cytatu albo nagłówka: podyktowane staje się jego treścią, a lista zostaje listą.
  assert.equal(put("- chleb\n- |\n- sól", "|", "mleko"), "- chleb\n- mleko\n- sól");
  assert.equal(put("- chleb\n-|", "|", "mleko"), "- chleb\n- mleko");
  assert.equal(put("1. chleb\n2. |", "|", "mleko"), "1. chleb\n2. mleko");
  assert.equal(put("> |\n\nDalej.", "|", "Cytat z nagrania."), "> Cytat z nagrania.\n\nDalej.");
  assert.equal(put("## |", "|", "Tytuł z nagrania"), "## Tytuł z nagrania");
  // Lista zagnieżdżona, pole wyboru, lista w cytacie i myślnik, którym zaczyna się kwestia dialogu.
  assert.equal(put("- zakupy\n    - |", "|", "mleko"), "- zakupy\n    - mleko");
  assert.equal(put("- [ ] |\n- [x] chleb", "|", "mleko"), "- [ ] mleko\n- [x] chleb");
  assert.equal(put("> - |", "|", "mleko"), "> - mleko");
  assert.equal(put("> > |", "|", "Cytat w cytacie."), "> > Cytat w cytacie.");
  assert.equal(put("— |\n— Dobry wieczór.", "|", "Dzień dobry."), "— Dzień dobry.\n— Dobry wieczór.");
  assert.equal(put("–|", "|", "Dzień dobry."), "– Dzień dobry.");
  // Myślnik po słowach nie jest początkiem kwestii: koniec takiego wiersza to dalej koniec akapitu.
  assert.equal(put("Tak —|", "|", "Nowy akapit."), "Tak —\n\nNowy akapit.");
  // Znacznik, po którym w wierszu jest już treść, niczego nie zmienia: koniec takiego wiersza to koniec akapitu.
  assert.equal(put("- chleb|\n- sól", "|", "Nowy akapit."), "- chleb\n\nNowy akapit.\n\n- sól");
  // Koniec i początek tekstu, pusty tekst.
  assert.equal(put("Pierwszy akapit.|", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.");
  assert.equal(put("Pierwszy akapit.\n|", "|", "Nowy akapit."), "Pierwszy akapit.\n\nNowy akapit.");
  assert.equal(put("|Pierwszy akapit.", "|", "Nowy akapit."), "Nowy akapit.\n\nPierwszy akapit.");
  assert.equal(put("|", "|", "Nowy akapit."), "Nowy akapit.");
  // Miejsce spoza treści trafia na jej koniec, a pusta wstawka niczego nie zmienia.
  assert.deepEqual(pieceAt("Akapit.", 99, "Dalej."), { insert: "\n\nDalej.", from: 9, to: 15 });
  assert.deepEqual(pieceAt("Akapit.", 3, "  \n"), { insert: "", from: 3, to: 3 });
  // Długi ciąg odstępów przy kursorze nie zawiesza liczenia.
  const spent = cpuMs(() => {
    pieceAt(`a${" ".repeat(400_000)}b`, 200_000, "x");
    pieceAt(`${">".repeat(400_000)}`, 400_000, "x");
    pieceAt(`- ${"a".repeat(400_000)}`, 400_002, "x");
    pieceAt(`${"\n".repeat(400_000)}`, 200_000, "x");
    // Znaczniki, które prawie pasują: długie wcięcie, ciąg znaków cytatu i cyfr bez końca znacznika.
    pieceAt(`${" ".repeat(400_000)}a`, 400_001, "x");
    pieceAt(`${"> ".repeat(200_000)}a`, 400_001, "x");
    pieceAt(`${">".repeat(400_000)}1`, 400_001, "x");
    pieceAt(`${" ".repeat(200_000)}${"9".repeat(200_000)}`, 400_000, "x");
  });
  assert.ok(spent < 1000, `zajęło ${Math.round(spent)} ms procesora`);
});

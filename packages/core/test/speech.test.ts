import assert from "node:assert/strict";
import { test } from "node:test";
import { SPEECH_PIECE, parseBlocks, speechLine, speechPieces, typesetBlocks } from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

/** Kawałki tekstu tak, jak czyta je widok: po złożeniu z polską typografią. */
const pieces = (markdown: string, max?: number) => speechPieces(typesetBlocks(parseBlocks(markdown)), max);
const spoken = (markdown: string, max?: number) => pieces(markdown, max).map((piece) => piece.text);

test("znaczniki Markdownu nie są czytane: nagłówek, wyróżnienia, lista, cytat, przerwa między scenami", () => {
  const text = "## Dworzec\n\nPowiedział: **wracam** *jutro* i ***na pewno***.\n\n- chleb\n- _mleko_\n\n> Cytat z listu.\n> Drugi wiersz.\n\n***\n\nPo przerwie.\n";
  assert.deepEqual(pieces(text), [
    { block: 0, text: "Dworzec" },
    { block: 1, text: "Powiedział: wracam jutro i na pewno." },
    { block: 2, text: "chleb" },
    { block: 2, text: "mleko" },
    { block: 3, text: "Cytat z listu. Drugi wiersz." },
    // Blok 4 to przerwa między scenami: cisza.
    { block: 5, text: "Po przerwie." },
  ]);
  for (const piece of spoken(text)) assert.doesNotMatch(piece, /[#*_>]/);
});

test("lista numerowana zaczyna pozycję od liczby autora, punktowana nie ma znaku", () => {
  assert.deepEqual(spoken("7. siódmy\n8) ósmy\n"), ["7. siódmy", "8. ósmy"]);
  assert.deepEqual(spoken("1. raz\n1. dwa\n1. trzy\n"), ["1. raz", "2. dwa", "3. trzy"]);
  assert.deepEqual(spoken("* raz\n+ dwa\n"), ["raz", "dwa"]);
});

test("kod, tabela, znaczniki HTML i adresy: zostaje treść, znikają znaki", () => {
  assert.deepEqual(spoken("Napisz `git status` i czekaj.\n"), ["Napisz git status i czekaj."]);
  assert.deepEqual(spoken("```js\nconst a = 1;\n```\n"), ["const a = 1;"]);
  assert.deepEqual(spoken("~~~\nwiersz w ramce\n~~~\n"), ["wiersz w ramce"]);
  assert.deepEqual(spoken("| Imię | Wiek |\n|------|:----:|\n| Lena | 31 |\n"), ["Imię, Wiek\nLena, 31"]);
  assert.deepEqual(spoken("Pierwszy<br>drugi <span class=\"x\">trzeci</span>.\n"), ["Pierwszy drugi trzeci."]);
  assert.deepEqual(spoken("Zajrzyj na https://example.org/a/b?c=1 albo www.example.org.\n"), ["Zajrzyj na odnośnik albo odnośnik."]);
  // Znaki za adresem do niego nie należą: zdanie dalej się kończy, a nawias się zamyka.
  assert.deepEqual(spoken("Źródło (https://example.org/a_(b)). Potem cisza.\n"), ["Źródło (odnośnik). Potem cisza."]);
  assert.deepEqual(spoken("Adres www.example.org, a potem reszta.\n"), ["Adres odnośnik, a potem reszta."]);
  assert.deepEqual(spoken("[opis](https://example.org) i ![obraz](x.png) koniec\n"), ["opis i koniec"]);
  // Wyróżnienie bez pary zostaje u parsera gwiazdkami: głos ich nie czyta.
  assert.deepEqual(spoken("To **zdanie bez końca.\n"), ["To zdanie bez końca."]);
  assert.deepEqual(spoken("Miękki\u00ADłącznik i\u200Bznak zerowej szerokości.\n"), ["Miękkiłącznik iznak zerowej szerokości."]);
});

test("typografia nie przeszkadza mowie: twarda spacja jest zwykłym odstępem", () => {
  const [piece] = spoken('Poszedł "do domu" i w las - tak po prostu...\n');
  assert.equal(piece, "Poszedł „do domu” i w las – tak po prostu…");
  assert.doesNotMatch(piece ?? "", /\u00A0/);
});

test("kawałek zbiera całe zdania do granicy długości i trzyma się akapitu", () => {
  const first = "Kantor otwierano o siódmej, zanim miasto zdążyło sobie cokolwiek przypomnieć.";
  const second = "Lena wywiesiła tabliczkę z kursem dnia.";
  const third = "Pierwszy klient przyszedł z imieniem psa i chciał za nie bilet tramwajowy, najlepiej całodobowy.";
  const out = pieces(`${first} ${second} ${third}\n\nDrugi akapit.\n`);
  assert.deepEqual(out, [
    { block: 0, text: `${first} ${second}` },
    { block: 0, text: third },
    { block: 1, text: "Drugi akapit." },
  ]);
  for (const piece of out) assert.ok(piece.text.length <= SPEECH_PIECE);
});

test("koniec zdania: skrót, inicjał, liczba i wielokropek go nie udają", () => {
  const sentences = (text: string) => spoken(text, 20);
  // Granica 20 znaków: każde zdanie staje się własnym kawałkiem, więc widać, gdzie kod je rozdzielił.
  assert.deepEqual(sentences("Kup np. Chleb i ser.\n"), ["Kup np. Chleb i ser."]);
  assert.deepEqual(sentences("Był tam m.in. Jan.\n"), ["Był tam m.in. Jan."]);
  assert.deepEqual(sentences("Pisał J. Nowak sam.\n"), ["Pisał J. Nowak sam."]);
  assert.deepEqual(sentences("Miał 3.14 metra.\n"), ["Miał 3.14 metra."]);
  assert.deepEqual(sentences("No… nie wiem sam.\n"), ["No… nie wiem sam."]);
  assert.deepEqual(sentences("Wyszedł. Wróciła!\n"), ["Wyszedł. Wróciła!"]);
  assert.deepEqual(sentences("Wyszedł o świcie. Wróciła nocą?! Tak… Chyba tak.\n"), ["Wyszedł o świcie.", "Wróciła nocą?! Tak…", "Chyba tak."]);
  // Cudzysłów i myślnik dialogu zaczynają następne zdanie.
  assert.deepEqual(sentences("„Wracam jutro”. — Kiedy? — zapytała cicho.\n"), ["„Wracam jutro”.", "— Kiedy?", "— zapytała cicho."]);
});

test("zdanie dłuższe niż kawałek jest cięte po przecinku, potem między słowami, a zlepek liter gdziekolwiek", () => {
  const long = "Szli długo przez las, w którym nikt od lat nie bywał, potem przez łąkę, na której stały jeszcze stogi, aż do rzeki";
  const out = spoken(`${long}.\n`, 60);
  assert.deepEqual(out, ["Szli długo przez las, w którym nikt od lat nie bywał,", "potem przez łąkę, na której stały jeszcze stogi,", "aż do rzeki."]);
  const words = spoken(`${"słowo ".repeat(30).trim()}\n`, 40);
  assert.ok(words.length > 3);
  for (const piece of words) {
    assert.ok(piece.length <= 40);
    assert.match(piece, /^słowo( słowo)*$/);
  }
  const lump = "ż".repeat(500);
  const cut = spoken(`${lump}\n`, 100);
  assert.deepEqual(cut.map((piece) => piece.length), [100, 100, 100, 100, 100]);
  assert.equal(cut.join(""), lump);
  // Para zastępcza (litera spoza podstawowego zakresu) nie jest rozcinana w połowie.
  const far = spoken(`${"𝐚".repeat(60)}\n`, 25);
  assert.ok(far.length > 4);
  for (const piece of far) assert.equal(piece.length % 2, 0);
  assert.equal(far.join(""), "𝐚".repeat(60));
  // Wiersz z samych obrazków nie ma liter: głos go pomija.
  assert.deepEqual(spoken("😀😀😀\n"), []);
});

test("wiersz w akapicie zostaje wierszem, pusty tekst i same znaczniki nie dają kawałków", () => {
  assert.deepEqual(spoken("Idzie niebo ciemną nocą\nma w fartuszku pełno gwiazd\n"), ["Idzie niebo ciemną nocą\nma w fartuszku pełno gwiazd"]);
  assert.deepEqual(pieces(""), []);
  assert.deepEqual(pieces("\n\n***\n\n---\n"), []);
  assert.deepEqual(pieces("```\n```\n\n|---|---|\n"), []);
  assert.deepEqual(pieces("#  \n\n- \n"), []);
});

test("tytuł i wiersz z godziną i miejscem: osobne kawałki z własnym numerem", () => {
  assert.deepEqual(speechLine("Poniedziałek, 9 lutego 2026 – Kantor", -2), [{ block: -2, text: "Poniedziałek, 9 lutego 2026 – Kantor" }]);
  assert.deepEqual(speechLine("07:40 · Kraków, Planty", -1), [{ block: -1, text: "07:40, Kraków, Planty" }]);
  assert.deepEqual(speechLine("  ", -2), []);
});

test("nieznany rodzaj bloku jest ciszą, a nie błędem", () => {
  const blocks = [...parseBlocks("Akapit.\n"), { type: "figure", src: "x.png" } as never, ...parseBlocks("Drugi.\n")];
  assert.deepEqual(speechPieces(blocks), [
    { block: 0, text: "Akapit." },
    { block: 2, text: "Drugi." },
  ]);
});

test("dziwny i bardzo długi tekst liczy się szybko", () => {
  const started = cpuNow();
  // Długi ciąg odstępów, przecinków, kresek i otwartych znaczników: żadne wyrażenie nie może się na nim zapętlić.
  const odd = [`a${" ".repeat(200_000)}b`, `a${",".repeat(200_000)}b`, `a${"|".repeat(200_000)}b`, `<a ${"<a ".repeat(100_000)}`, `${"słowo ".repeat(150_000)}koniec`, `${"x".repeat(300_000)}`, `${". ".repeat(150_000)}`].join("\n\n");
  const out = speechPieces(parseBlocks(odd));
  assert.ok(out.length > 1000);
  for (const piece of out) assert.ok(piece.text.length <= SPEECH_PIECE);
  assert.ok(cpuNow() - started < 4000, `trwało ${cpuNow() - started} ms`);
});

test("przypisy, uwagi i obrazy: głos czyta same zdania", () => {
  const text = `Zdanie z przypisem[^1] idzie dalej[^1]. %% sprawdzić datę %%\n\n![mapa portu](skryba:obraz/${"a".repeat(64)})\n\nDrugi akapit.\n\n[^1]: Treść przypisu.\n`;
  assert.deepEqual(spoken(text), ["Zdanie z przypisem idzie dalej.", "Drugi akapit."]);
  // Numer bloku dalej wskazuje akapit, który widać: obraz jest między nimi.
  assert.deepEqual(pieces(text).map((piece) => piece.block), [0, 2]);
});

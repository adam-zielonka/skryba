import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type BookSource,
  type Library,
  BOOK_PAGES,
  BOOK_PAGE_LIMIT,
  DEFAULT_COMPILE,
  apply,
  bookPages,
  compileHtml,
  compileMarkdown,
  docxFiles,
  emptyLibrary,
  epubFiles,
  frontPages,
  sections,
  shelfWritings,
  validate,
} from "../src/index.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"], at = "2026-12-24T10:00:00.000Z"): AnyDraftEvent {
  return { id: `p${++n}`, at, device: "test", type, payload } as AnyDraftEvent;
}

function fold(events: AnyDraftEvent[], from: Library = emptyLibrary()): Library {
  let lib = from;
  for (const event of events) {
    assert.equal(validate(lib, event, true), null, `${event.type} powinno przejść`);
    lib = apply(lib, event);
  }
  return lib;
}

const PAGES = {
  dedication: "Mojej siostrze,\nktóra pierwsza w to uwierzyła",
  motto: 'Kto liczy fale, ten "nie liczy" dni.',
  mottoSource: "Latarnik z Rozewia, *Dziennik wachtowy*",
  afterword: "Ta książka powstała w zimie.\n\nDziękuję wszystkim, którzy czytali ją w odcinkach.",
  aboutAuthor: "Autor Pokazowy pisze o morzu i o ludziach, którzy go pilnują.",
};

const BOOK: BookSource = {
  title: "Latarnia",
  author: "Autor Pokazowy",
  chapters: [{ part: "Część pierwsza", title: "", text: "" }, { title: "Mgła", text: "Mgła stała nad portem." }, { title: "Sygnał", text: "Sygnał szedł po wodzie." }],
  ...PAGES,
};
const PLAIN = { ...DEFAULT_COMPILE, typography: false };
const META = { id: "0000", modified: "2026-12-24T00:00:00Z" };
/** Kolejność, w jakiej podane fragmenty stoją w pliku; brakujący ma -1. */
const order = (content: string, ...needles: string[]) => needles.map((needle) => content.indexOf(needle));
const rising = (positions: number[]) => positions.every((at, index) => at >= 0 && (index === 0 || at > (positions[index - 1] as number)));

test("strony dodatkowe książki zapisuje shelf.set: pole pominięte zostaje, puste usuwa stronę, a zmiana nazwy ich nie gubi", () => {
  let lib = fold([ev("shelf.set", { shelf: "Latarnia", kind: "book", author: "Autor Pokazowy", ...PAGES })]);
  assert.deepEqual(bookPages(lib.shelves.Latarnia), PAGES);

  // Zmiana innych ustawień (albo starsza aplikacja, która tych pól nie zna) zostawia strony w spokoju.
  lib = fold([ev("shelf.set", { shelf: "Latarnia", subtitle: "Powieść", description: "Rzecz o świetle." })], lib);
  assert.deepEqual(bookPages(lib.shelves.Latarnia), PAGES);

  // Pusty napis i sama biel usuwają stronę; pozostałe zostają.
  lib = fold([ev("shelf.set", { shelf: "Latarnia", dedication: "", motto: "  \n " })], lib);
  assert.deepEqual(bookPages(lib.shelves.Latarnia), { mottoSource: PAGES.mottoSource, afterword: PAGES.afterword, aboutAuthor: PAGES.aboutAuthor });
  assert.equal("dedication" in (lib.shelves.Latarnia ?? {}), false);
  assert.equal("motto" in (lib.shelves.Latarnia ?? {}), false);

  lib = fold([ev("shelf.set", { shelf: "Latarnia", dedication: "Rodzicom" }), ev("shelf.renamed", { from: "Latarnia", to: "Latarnik z Rozewia" })], lib);
  assert.equal(lib.shelves.Latarnia, undefined);
  assert.deepEqual(bookPages(lib.shelves["Latarnik z Rozewia"]), { dedication: "Rodzicom", mottoSource: PAGES.mottoSource, afterword: PAGES.afterword, aboutAuthor: PAGES.aboutAuthor });
  assert.equal(lib.shelves["Latarnik z Rozewia"]?.author, "Autor Pokazowy");

  // Dziennik zdarzeń sprzed tych pól odtwarza się do tego samego stanu co dotąd.
  const old = fold([ev("shelf.set", { shelf: "Stara", kind: "book", author: "Autor Pokazowy" })]);
  assert.deepEqual(old.shelves.Stara, { name: "Stara", kind: "book", author: "Autor Pokazowy", createdAt: "2026-12-24T10:00:00.000Z" });
  assert.deepEqual(bookPages(old.shelves.Stara), {});
  assert.deepEqual(bookPages(undefined), {});
});

test("serwer odrzuca stronę dłuższą niż granica i mówi, o którą chodzi; strona równa granicy przechodzi", () => {
  const lib = emptyLibrary();
  for (const page of BOOK_PAGES) {
    const limit = BOOK_PAGE_LIMIT[page];
    assert.equal(validate(lib, ev("shelf.set", { shelf: "Latarnia", [page]: "a".repeat(limit) }), true), null, `${page} równe granicy`);
    assert.match(validate(lib, ev("shelf.set", { shelf: "Latarnia", [page]: "a".repeat(limit + 1) }), true) ?? "", /^Strona książki „.+” jest za długa albo ma zły format\.$/, `${page} ponad granicę`);
    assert.ok(validate(lib, ev("shelf.set", { shelf: "Latarnia", [page]: 7 as never }), true), `${page} nie jest napisem`);
    assert.ok(validate(lib, ev("shelf.set", { shelf: "Latarnia", [page]: null as never }), true), `${page} jest null`);
  }
  assert.match(validate(lib, ev("shelf.set", { shelf: "Latarnia", afterword: "a".repeat(BOOK_PAGE_LIMIT.afterword + 1) }), true) ?? "", /„Posłowie”/);
  assert.match(validate(lib, ev("shelf.set", { shelf: "Latarnia", mottoSource: "a".repeat(301) }), true) ?? "", /„Źródło motta”/);
  // Strony przy zbiorze, który nie jest książką, nie są błędem samym w sobie: rodzaj może się zmienić w innej kolejności.
  assert.equal(validate(lib, ev("shelf.set", { shelf: "Sennik", kind: "journal", dedication: "Rodzicom" }), true), null);
});

test("to, co autor napisał w ustawieniach zbioru, daje się odzyskać: opis i strony, których druga strona nie ma w tej postaci", () => {
  const mine = { description: "Rzecz o świetle.", dedication: "Rodzicom", motto: "  ", afterword: "Dziękuję." };
  assert.deepEqual(shelfWritings("Latarnia", mine, undefined), [
    { field: "description", title: "Opis zbioru „Latarnia”", text: "Rzecz o świetle." },
    { field: "dedication", title: "Dedykacja książki „Latarnia”", text: "Rodzicom" },
    { field: "afterword", title: "Posłowie książki „Latarnia”", text: "Dziękuję." },
  ]);
  assert.deepEqual(shelfWritings("Latarnia", mine, { description: "Rzecz o świetle.", dedication: "Rodzicom", afterword: "Dziękuję wszystkim." }), [{ field: "afterword", title: "Posłowie książki „Latarnia”", text: "Dziękuję." }]);
  assert.deepEqual(shelfWritings("Latarnia", mine, mine), []);
  assert.deepEqual(shelfWritings("Latarnia", {}, undefined), []);
});

test("dedykacja i motto stoją przed tekstem i poza spisem treści, posłowie i nota o autorze po tekście i w spisie", () => {
  const html = compileHtml(BOOK, PLAIN);
  assert.ok(rising(order(html, 'class="title-page"', 'class="dedication"', 'class="motto"', 'class="toc"', 'class="part"', "Rozdział 1. Mgła</h2>", "Rozdział 2. Sygnał</h2>", "<h2>Posłowie</h2>", "<h2>O autorze</h2>")), html);
  assert.match(html, /<section class="dedication"><p>Mojej siostrze,<br\/>która pierwsza w to uwierzyła<\/p><\/section>/);
  assert.match(html, /<section class="motto"><p>Kto liczy fale, ten &quot;nie liczy&quot; dni\.<\/p>\n<p class="motto-source">Latarnik z Rozewia, <em>Dziennik wachtowy<\/em><\/p><\/section>/);
  const toc = /<nav class="toc">.*?<\/nav>/s.exec(html)?.[0] ?? "";
  assert.deepEqual([...toc.matchAll(/<li class="toc-(\w+)"><a href="#s\d+">([^<]*)<\/a>/g)].map((m) => `${m[1]}: ${m[2]}`), ["part: Część pierwsza", "chapter: Rozdział 1. Mgła", "chapter: Rozdział 2. Sygnał", "back: Posłowie", "back: O autorze"]);
  assert.doesNotMatch(toc, /siostrze|liczy fale|Dziennik wachtowy/);
  // Strony po tekście nie są rozdziałami: nie dostają numeru, a rozdziały liczą się jak bez nich.
  assert.deepEqual(sections(BOOK, { ...PLAIN, numbering: "roman" }).map((s) => `${s.kind}: ${s.heading}`), ["part: Część pierwsza", "chapter: I. Mgła", "chapter: II. Sygnał", "back: Posłowie", "back: O autorze"]);
  // W druku każda strona dodatkowa zaczyna własną stronę, także gdy rozdziały idą jeden pod drugim.
  for (const page of [html, compileHtml(BOOK, { ...PLAIN, pageBreaks: false })]) {
    assert.match(page, /\.dedication, \.motto, \.back, \.dedication \+ \.chapter, \.motto \+ \.chapter \{ break-before: page; \}/);
  }

  const md = compileMarkdown(BOOK, PLAIN);
  assert.equal(
    md,
    [
      "# Latarnia",
      "Autor Pokazowy",
      "Mojej siostrze,\nktóra pierwsza w to uwierzyła",
      '> Kto liczy fale, ten "nie liczy" dni.\n>\n> Latarnik z Rozewia, *Dziennik wachtowy*',
      "# Część pierwsza",
      "## Rozdział 1. Mgła",
      "Mgła stała nad portem.",
      "## Rozdział 2. Sygnał",
      "Sygnał szedł po wodzie.",
      // W książce z częściami strona po tekście stoi na ich poziomie: nie należy do ostatniej części.
      "# Posłowie",
      "Ta książka powstała w zimie.",
      "Dziękuję wszystkim, którzy czytali ją w odcinkach.",
      "# O autorze",
      "Autor Pokazowy pisze o morzu i o ludziach, którzy go pilnują.",
    ].join("\n\n") + "\n",
  );
  assert.match(compileMarkdown({ ...BOOK, chapters: BOOK.chapters.slice(1) }, PLAIN), /\n## Posłowie\n/);
});

test("EPUB: dedykacja i motto mają własne pliki przed spisem treści, a strony po tekście są w spisie i zawsze we własnym pliku", () => {
  const epub = epubFiles(BOOK, { ...PLAIN, pageBreaks: false }, META);
  const opf = epub["OEBPS/content.opf"] ?? "";
  assert.deepEqual([...opf.matchAll(/<itemref idref="([^"]+)"\/>/g)].map((m) => m[1]), ["title", "dedication", "motto", "nav", "s001", "s002", "s003", "s004"]);
  for (const id of ["dedication", "motto"]) assert.match(opf, new RegExp(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml\\+xml"/>`));
  assert.match(epub["OEBPS/dedication.xhtml"] ?? "", /<section class="dedication" epub:type="dedication"><p>Mojej siostrze,<br\/>która pierwsza w to uwierzyła<\/p><\/section>/);
  assert.match(epub["OEBPS/motto.xhtml"] ?? "", /<section class="motto" epub:type="epigraph"><p>Kto liczy fale.*<p class="motto-source">Latarnik z Rozewia, <em>Dziennik wachtowy<\/em><\/p><\/section>/s);
  const nav = epub["OEBPS/nav.xhtml"] ?? "";
  assert.deepEqual([...nav.matchAll(/<a href="([^"]+)">([^<]*)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`), ["s001.xhtml Część pierwsza", "s002.xhtml Rozdział 1. Mgła", "s002.xhtml#c3 Rozdział 2. Sygnał", "s003.xhtml Posłowie", "s004.xhtml O autorze"]);
  assert.doesNotMatch(nav, /dedication|motto|siostrze/);
  assert.match(epub["OEBPS/s003.xhtml"] ?? "", /<section class="chapter back"><h2>Posłowie<\/h2>\n<p>Ta książka powstała w zimie\.<\/p>/);
  assert.match(epub["OEBPS/style.css"] ?? "", /\.dedication \{[^}]*font-style: italic/);
});

test("DOCX: każda strona dodatkowa zaczyna własną stronę, dedykacja i motto mają swoje style, a strony po tekście nagłówek rozdziału", () => {
  const docx = docxFiles(BOOK, { ...PLAIN, pageBreaks: false });
  const body = docx["word/document.xml"] ?? "";
  // Nową stronę zaczyna znak nowej strony albo koniec sekcji stron przed tekstem (gdy plik ma numery stron).
  const breakBefore = (needle: string) => body.slice(0, body.indexOf(needle)).split(/<w:br w:type="page"\/>|<\/w:sectPr><\/w:pPr>/).length - 1;
  assert.ok(rising(order(body, ">Latarnia<", ">Mojej siostrze,<", ">Kto liczy fale", ">Latarnik z Rozewia, <", ">Część pierwsza<", ">Rozdział 1. Mgła<", ">Rozdział 2. Sygnał<", ">Posłowie<", ">O autorze<")), body);
  // Strona tytułowa, dedykacja, motto, część, pierwszy rozdział po części, posłowie, nota: sześć nowych stron.
  assert.deepEqual([">Mojej siostrze,<", ">Kto liczy fale", ">Część pierwsza<", ">Rozdział 1. Mgła<", ">Rozdział 2. Sygnał<", ">Posłowie<", ">O autorze<"].map(breakBefore), [1, 2, 3, 4, 4, 5, 6]);
  assert.match(body, /<w:pStyle w:val="Dedication"\/><\/w:pPr><w:r><w:t xml:space="preserve">Mojej siostrze,<\/w:t><\/w:r><w:r><w:br\/><\/w:r>/);
  assert.match(body, /<w:pStyle w:val="Motto"\/><\/w:pPr><w:r><w:t xml:space="preserve">Kto liczy fale, ten &quot;nie liczy&quot; dni\.<\/w:t>/);
  // Źródło motta kończy strony przed tekstem, więc jego akapit niesie koniec sekcji bez stopki.
  assert.match(body, /<w:pStyle w:val="MottoSource"\/><w:sectPr><w:pgSz [^>]*\/><w:pgMar [^>]*\/><\/w:sectPr><\/w:pPr><w:r><w:t xml:space="preserve">Latarnik z Rozewia, <\/w:t><\/w:r><w:r><w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve">Dziennik wachtowy<\/w:t>/);
  // W książce z częściami posłowie wygląda jak rozdział, ale w konspekcie Worda stoi na poziomie części.
  assert.match(body, /<w:pStyle w:val="Heading2"\/><w:outlineLvl w:val="0"\/><\/w:pPr><w:r><w:t xml:space="preserve">Posłowie<\/w:t>/);
  assert.match(docxFiles({ ...BOOK, chapters: BOOK.chapters.slice(1) }, PLAIN)["word/document.xml"] ?? "", /<w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Posłowie<\/w:t>/);
  for (const style of ["Dedication", "Motto", "MottoSource"]) assert.match(docx["word/styles.xml"] ?? "", new RegExp(`<w:style w:type="paragraph" w:styleId="${style}">`));
  // Bez strony tytułowej pierwsza strona dodatkowa otwiera plik: przed nią nie ma pustej kartki.
  const bare = docxFiles(BOOK, { ...PLAIN, titlePage: false })["word/document.xml"] ?? "";
  assert.equal(bare.slice(0, bare.indexOf(">Mojej siostrze,<")).includes('<w:br w:type="page"/>'), false);
});

test("pusta strona dodatkowa nie powstaje w żadnym pliku, a źródło bez motta nie ma gdzie stanąć", () => {
  const empty: BookSource = { ...BOOK, dedication: "  \n\n ", motto: "", mottoSource: "Latarnik z Rozewia", afterword: "\n", aboutAuthor: undefined };
  const bare: BookSource = { title: BOOK.title, author: BOOK.author, chapters: BOOK.chapters };
  assert.deepEqual(frontPages(empty, PLAIN), []);
  assert.equal(compileHtml(empty, PLAIN), compileHtml(bare, PLAIN));
  assert.equal(compileMarkdown(empty, PLAIN), compileMarkdown(bare, PLAIN));
  assert.deepEqual(epubFiles(empty, PLAIN, META), epubFiles(bare, PLAIN, META));
  assert.deepEqual(docxFiles(empty, PLAIN), docxFiles(bare, PLAIN));
  // Każda strona z osobna: tylko ta, która ma treść.
  const only = compileHtml({ ...bare, aboutAuthor: PAGES.aboutAuthor }, PLAIN);
  assert.match(only, /<h2>O autorze<\/h2>/);
  assert.doesNotMatch(only, /<h2>Posłowie<\/h2>|class="dedication"|class="motto"/);
  const motto = epubFiles({ ...bare, motto: PAGES.motto }, PLAIN, META);
  assert.equal("OEBPS/dedication.xhtml" in motto, false);
  assert.doesNotMatch(motto["OEBPS/motto.xhtml"] ?? "", /motto-source/);
});

test("strony dodatkowe słuchają polskiej typografii, a nagłówek strony po tekście autor może nazwać sam", () => {
  const book: BookSource = {
    ...BOOK,
    dedication: 'Tym, którzy mówili "nie" - i mieli rację...',
    afterword: "# Od autorki\n\nPisałam w domu i w pociągu.\n\n## Podziękowania\n\nDziękuję redakcji.",
    aboutAuthor: "### O autorce\n\nMieszka w Gdyni.",
  };
  const set = compileHtml(book, DEFAULT_COMPILE);
  assert.match(set, /<section class="dedication"><p>Tym, którzy mówili „nie” – i\u00A0mieli rację…<\/p><\/section>/);
  assert.match(set, /<p>Kto liczy fale, ten „nie liczy” dni\.<\/p>/);
  assert.match(set, /<p>Pisałam w\u00A0domu i\u00A0w\u00A0pociągu\.<\/p>/);
  const raw = compileHtml(book, PLAIN);
  assert.match(raw, /<p>Tym, którzy mówili &quot;nie&quot; - i mieli rację\.\.\.<\/p>/);
  // Domyślny nagłówek słucha typografii tak samo jak treść.
  assert.deepEqual(sections(BOOK, DEFAULT_COMPILE).filter((s) => s.kind === "back").map((s) => s.heading), ["Posłowie", "O\u00A0autorze"]);
  // Pierwszy nagłówek strony zastępuje domyślny, dowolnego poziomu; dalsze są śródtytułami.
  assert.deepEqual(sections(book, PLAIN).filter((s) => s.kind === "back").map((s) => s.heading), ["Od autorki", "O autorce"]);
  assert.match(raw, /<section class="chapter back" id="s3"><h2>Od autorki<\/h2>\n<p>Pisałam w domu i w pociągu\.<\/p>\n<h4>Podziękowania<\/h4>\n<p>Dziękuję redakcji\.<\/p><\/section>/);
  assert.doesNotMatch(raw, /Posłowie|O autorze</);
  assert.match(compileMarkdown(book, PLAIN), /\n# Od autorki\n\nPisałam w domu i w pociągu\.\n\n#### Podziękowania\n/);
  // Strona, która jest samym nagłówkiem, zostaje stroną z nagłówkiem; cytat Markdowna w motcie jest zwykłym akapitem.
  assert.deepEqual(sections({ ...BOOK, afterword: "# Zamiast posłowia", aboutAuthor: "" }, PLAIN).at(-1), { kind: "back", heading: "Zamiast posłowia", blocks: [] });
  assert.deepEqual(frontPages({ ...BOOK, motto: "> Wszystko płynie." }, PLAIN)[1]?.blocks, [{ type: "paragraph", lines: [[{ text: "Wszystko płynie." }]] }]);
});

test("bardzo długa dedykacja i znaki, które w XML trzeba zapisać inaczej, trafiają do plików w całości", () => {
  const long = Array.from({ length: 40 }, (_, index) => `Akapit ${index + 1} dedykacji dla <wszystkich> & "każdego" z osobna, kto czekał.`).join("\n\n");
  assert.ok(long.length > 2500 && long.length <= BOOK_PAGE_LIMIT.dedication);
  const book: BookSource = { ...BOOK, title: 'Sól & "Piasek" <tom 1>', dedication: long, mottoSource: "A & B <C>" };
  const escaped = "Akapit 40 dedykacji dla &lt;wszystkich&gt; &amp; &quot;każdego&quot; z osobna, kto czekał.";
  const html = compileHtml(book, PLAIN);
  const epub = epubFiles(book, PLAIN, META);
  const docx = docxFiles(book, PLAIN);
  for (const content of [html, epub["OEBPS/dedication.xhtml"] ?? "", docx["word/document.xml"] ?? ""]) {
    assert.ok(content.includes(escaped));
    assert.equal(content.includes("<wszystkich>"), false);
  }
  assert.equal((epub["OEBPS/dedication.xhtml"] ?? "").split("<p>").length - 1, 40);
  assert.match(epub["OEBPS/motto.xhtml"] ?? "", /<p class="motto-source">A &amp; B &lt;C&gt;<\/p>/);
  assert.match(docx["word/document.xml"] ?? "", /<w:pStyle w:val="MottoSource"\/>(?:<w:sectPr>.*?<\/w:sectPr>)?<\/w:pPr><w:r><w:t xml:space="preserve">A &amp; B &lt;C&gt;<\/w:t>/);
  assert.match(html, /<title>Sól &amp; &quot;Piasek&quot; &lt;tom 1&gt;<\/title>/);
  assert.ok(compileMarkdown(book, PLAIN).includes('Akapit 40 dedykacji dla <wszystkich> & "każdego" z osobna, kto czekał.'));
});

test("nagłówek strony po tekście wchodzi do spisu bez numeru przypisu, a przypis zostaje na stronie", () => {
  const pages = sections({ title: "Książka", chapters: [{ title: "Raz", text: "Treść." }], afterword: "# Od tłumacza[^1]\n\nSłowo[^1].\n\n[^1]: Skąd ten tytuł.\n" }, PLAIN);
  const page = pages.at(-1);
  assert.equal(page?.heading, "Od tłumacza");
  assert.equal(page?.blocks.at(-1)?.type, "footnotes");
});

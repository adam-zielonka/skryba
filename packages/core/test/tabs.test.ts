import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnyDraftEvent,
  type Library,
  MANIFEST_NAME,
  MAX_TABS,
  MAX_TAB_NAME,
  type ShelfTab,
  apply,
  emptyLibrary,
  isBlankWork,
  libraryFiles,
  parseManifest,
  parseTextFile,
  shelfViews,
  tabCounts,
  tabNamed,
  tabOf,
  tabOfWork,
  tabsFrom,
  tabsOf,
  validate,
  workFile,
} from "../src/index.ts";

let counter = 0;
const ev = (type: string, payload: object, device = "komputer"): AnyDraftEvent => {
  counter += 1;
  return { id: `z-${counter}`, at: new Date(Date.UTC(2026, 11, 1, 8) + counter * 60_000).toISOString(), device, type, payload } as AnyDraftEvent;
};
/** Składa zdarzenia tak jak serwer: każde musi przejść `validate`. */
const fold = (events: AnyDraftEvent[], from: Library = emptyLibrary()): Library =>
  events.reduce((lib, event) => {
    assert.equal(validate(lib, event, true), null, JSON.stringify(event.payload));
    return apply(lib, event);
  }, from);

const BIRTHDAY: ShelfTab = { id: "t-urodziny", name: "Urodzinowe" };
const HOLIDAYS: ShelfTab = { id: "t-swieta", name: "Święta" };
const NEW_YEAR: ShelfTab = { id: "t-nowy-rok", name: "Noworoczne" };
const wish = (workId: string, title: string, extra: object = {}) => ev("work.created", { workId, revisionId: `${workId}-1`, title, shelf: "Życzenia", date: null, text: `${title}: wszystkiego dobrego.`, origin: "editor", ...extra });

function wishes(): Library {
  return fold([
    ev("shelf.set", { shelf: "Życzenia", kind: "collection", tabs: [BIRTHDAY, HOLIDAYS, NEW_YEAR] }),
    wish("w1", "Dla babci", { tab: BIRTHDAY.id }),
    wish("w2", "Dla sąsiadów", { tab: HOLIDAYS.id }),
    wish("w3", "Dla chrzestnego", { tab: BIRTHDAY.id }),
    wish("w4", "Na każdą okazję"),
  ]);
}

test("teczka trzyma zakładki w kolejności autora, a tekst wskazuje swoją identyfikatorem", () => {
  const lib = wishes();
  assert.deepEqual(lib.shelves.Życzenia?.tabs, [BIRTHDAY, HOLIDAYS, NEW_YEAR]);
  assert.equal(lib.works.w1?.tab, BIRTHDAY.id);
  assert.equal("tab" in (lib.works.w4 ?? {}), false);
  const tabs = tabsOf(lib.shelves.Życzenia);
  assert.equal(tabOf(lib.works.w2!, tabs)?.name, "Święta");
  assert.equal(tabOf(lib.works.w4!, tabs), undefined);
  const { counts, loose } = tabCounts(shelfViews(lib)[0]!.works, tabs);
  assert.deepEqual([...counts], [[BIRTHDAY.id, 2], [HOLIDAYS.id, 1], [NEW_YEAR.id, 0]]);
  assert.equal(loose, 1);
});

test("zmiana nazwy i kolejności zakładek nie rusza tekstów; zdjęcie z zakładki zostawia tekst w teczce", () => {
  let lib = wishes();
  const before = lib.works.w1;
  lib = fold([ev("shelf.set", { shelf: "Życzenia", tabs: [NEW_YEAR, { id: BIRTHDAY.id, name: "  Na   urodziny " }, HOLIDAYS] })], lib);
  // Nazwa wraca w jednym wierszu, a tekst jest tym samym obiektem: listy nie rysują się od nowa.
  assert.deepEqual(lib.shelves.Życzenia?.tabs, [NEW_YEAR, { id: BIRTHDAY.id, name: "Na urodziny" }, HOLIDAYS]);
  assert.equal(lib.works.w1, before);
  assert.equal(tabOfWork(lib, lib.works.w1!)?.name, "Na urodziny");

  lib = fold([ev("work.updated", { workId: "w1", tab: null }), ev("work.updated", { workId: "w4", tab: NEW_YEAR.id })], lib);
  assert.equal(lib.works.w1?.tab, undefined);
  assert.equal(lib.works.w1?.shelf, "Życzenia");
  assert.equal(lib.works.w4?.tab, NEW_YEAR.id);
  // Zmiana, która zakładki nie dotyczy, zostawia ją na miejscu.
  lib = fold([ev("work.updated", { workId: "w4", title: "Na Nowy Rok" })], lib);
  assert.equal(lib.works.w4?.tab, NEW_YEAR.id);
});

test("usunięta zakładka zostawia teksty bez zakładki, a przywrócona pod tym samym identyfikatorem oddaje je z powrotem", () => {
  let lib = wishes();
  lib = fold([ev("shelf.set", { shelf: "Życzenia", tabs: [HOLIDAYS, NEW_YEAR] })], lib);
  const tabs = tabsOf(lib.shelves.Życzenia);
  assert.equal(tabOf(lib.works.w1!, tabs), undefined);
  assert.equal(tabCounts(shelfViews(lib)[0]!.works, tabs).loose, 3);
  // Wskazanie zostało przy tekście: „Cofnij” po usunięciu nie musi przenosić tekstów z powrotem.
  assert.equal(lib.works.w1?.tab, BIRTHDAY.id);
  lib = fold([ev("shelf.set", { shelf: "Życzenia", tabs: [BIRTHDAY, HOLIDAYS, NEW_YEAR] })], lib);
  assert.equal(tabCounts(shelfViews(lib)[0]!.works, tabsOf(lib.shelves.Życzenia)).loose, 1);

  lib = fold([ev("shelf.set", { shelf: "Życzenia", tabs: [] })], lib);
  assert.equal("tabs" in (lib.shelves.Życzenia ?? {}), false);
  assert.equal(tabsOf(lib.shelves.Życzenia).length, 0);
});

test("zakładka należy do zbioru: tekst przeniesiony gdzie indziej jej nie ma, a po powrocie ma ją znowu", () => {
  let lib = fold([ev("shelf.set", { shelf: "Pomysły", kind: "collection", tabs: [{ id: "t-inna", name: "Urodzinowe" }] })], wishes());
  lib = fold([ev("work.updated", { workId: "w1", shelf: "Pomysły" })], lib);
  assert.equal(tabOfWork(lib, lib.works.w1!), undefined);
  lib = fold([ev("work.updated", { workId: "w1", shelf: "Życzenia" })], lib);
  assert.equal(tabOfWork(lib, lib.works.w1!)?.id, BIRTHDAY.id);
  // Zbiór bez ustawień (istnieje tylko dlatego, że ma tekst) i zbiór o nazwie dziedziczonej po Object nie mają zakładek.
  lib = fold([ev("work.updated", { workId: "w1", shelf: "Luzem" })], lib);
  assert.equal(tabOfWork(lib, lib.works.w1!), undefined);
  assert.equal(tabOfWork(lib, { tab: BIRTHDAY.id, shelf: "constructor" }), undefined);
});

test("zmiana nazwy teczki zabiera zakładki ze sobą", () => {
  const lib = fold([ev("shelf.renamed", { from: "Życzenia", to: "Kartki" })], wishes());
  assert.deepEqual(lib.shelves.Kartki?.tabs, [BIRTHDAY, HOLIDAYS, NEW_YEAR]);
  assert.equal(tabOfWork(lib, lib.works.w3!)?.name, "Urodzinowe");
});

test("pusty tekst założony w zakładce jest dalej pusty: zakładka to miejsce, nie treść", () => {
  const lib = fold([ev("work.created", { workId: "p", revisionId: "p-1", title: "", shelf: "Życzenia", date: null, text: "", origin: "editor", tab: BIRTHDAY.id })], wishes());
  assert.equal(isBlankWork(lib.works.p!), true);
  const cleaned = fold([ev("work.trashed", { workId: "p", ifBlank: true })], lib);
  assert.equal(cleaned.works.p?.trashed, true);
});

test("`validate` odrzuca tylko zakładki, które same są złe", () => {
  const lib = wishes();
  const set = (tabs: unknown) => validate(lib, ev("shelf.set", { shelf: "Życzenia", tabs: tabs as ShelfTab[] }), true);
  assert.equal(set([]), null);
  assert.equal(set([{ id: "a", name: "n".repeat(MAX_TAB_NAME) }]), null);
  // Dwa urządzenia mogły dodać tę samą nazwę bez sieci, każde ze swoim identyfikatorem.
  assert.equal(set([BIRTHDAY, { id: "t-druga", name: "Urodzinowe" }]), null);
  assert.equal(set(Array.from({ length: MAX_TABS }, (_, index) => ({ id: `t${index}`, name: `Zakładka ${index + 1}` }))), null);
  assert.match(set(Array.from({ length: MAX_TABS + 1 }, (_, index) => ({ id: `t${index}`, name: `Zakładka ${index + 1}` }))) ?? "", /Za dużo zakładek/);
  assert.match(set("Urodzinowe") ?? "", /Złe zakładki/);
  assert.match(set([null]) ?? "", /Złe zakładki/);
  assert.match(set([BIRTHDAY, { ...HOLIDAYS, id: BIRTHDAY.id }]) ?? "", /Złe zakładki/);
  assert.match(set([{ id: "constructor", name: "Urodzinowe" }]) ?? "", /Złe zakładki/);
  assert.match(set([{ id: "a", name: "   " }]) ?? "", /nie ma nazwy/);
  assert.match(set([{ id: "a", name: "n".repeat(MAX_TAB_NAME + 1) }]) ?? "", /nie ma nazwy albo ma za długą/);
  assert.match(set([{ id: "a", name: 7 }]) ?? "", /nie ma nazwy/);

  // Tekst może wskazać zakładkę, której biblioteka jeszcze albo już nie zna: zmiana zrobiona bez sieci bywa spóźniona.
  assert.equal(validate(lib, ev("work.updated", { workId: "w4", tab: "nieznana" }), true), null);
  assert.equal(validate(lib, wish("w9", "Spóźniony", { tab: "nieznana" }), true), null);
  for (const bad of ["", 7, {}, "toString", "x".repeat(201)]) {
    assert.match(validate(lib, ev("work.updated", { workId: "w4", tab: bad }), true) ?? "", /identyfikator zakładki/, String(bad));
    assert.match(validate(lib, wish("w9", "Zły", { tab: bad }), true) ?? "", /identyfikator zakładki/, String(bad));
  }
  assert.match(validate(lib, wish("w9", "Zły", { tab: null }), true) ?? "", /identyfikator zakładki/);
});

test("dawny dziennik z listą zakładek o złej postaci nie zatrzymuje odtwarzania i niczego nie zmienia", () => {
  const good = wishes();
  for (const tabs of ["Urodzinowe", { 0: BIRTHDAY }, [null], [BIRTHDAY, { id: "x", name: 7 }], [{ id: "x" }]]) {
    const after = apply(good, ev("shelf.set", { shelf: "Życzenia", description: "Na różne okazje.", tabs }));
    assert.deepEqual(after.shelves.Życzenia?.tabs, [BIRTHDAY, HOLIDAYS, NEW_YEAR], JSON.stringify(tabs));
    assert.equal(after.shelves.Życzenia?.description, "Na różne okazje.");
  }
  const odd = apply(good, ev("work.updated", { workId: "w1", tab: 7 }));
  assert.equal(odd.works.w1?.tab, undefined);
});

test("plik tekstu niesie nazwę zakładki, a spis kopii biblioteki całą listę", () => {
  const lib = wishes();
  const { files, manifest } = libraryFiles(lib, { exportedAt: "2026-12-30T10:00:00.000Z" });
  const listed = manifest.shelves.find((shelf) => shelf.name === "Życzenia");
  assert.deepEqual(listed?.tabs, [BIRTHDAY, HOLIDAYS, NEW_YEAR]);
  const granny = files.find((file) => file.path.endsWith("Dla babci.md"));
  assert.match(granny?.content ?? "", /\nshelf: "Życzenia"\ntab: "Urodzinowe"\n/);
  // Tekst bez zakładki ma plik taki jak dotąd, znak w znak.
  const plain = files.find((file) => file.path.endsWith("Na każdą okazję.md"));
  assert.equal(plain?.content, workFile(lib.works.w4!));
  assert.equal(/^tab:/m.test(plain?.content ?? ""), false);

  const read = parseTextFile("Dla babci.md", granny?.content ?? "");
  assert.equal(read.tab, "Urodzinowe");
  assert.equal(read.title, "Dla babci");
  assert.equal(read.text, "Dla babci: wszystkiego dobrego.");
  assert.equal(parseTextFile("x.md", plain?.content ?? "").tab, undefined);

  const back = parseManifest(files.find((file) => file.path === MANIFEST_NAME)?.content ?? "");
  assert.deepEqual(back?.shelves.find((shelf) => shelf.name === "Życzenia")?.tabs, [BIRTHDAY, HOLIDAYS, NEW_YEAR]);
});

test("plik tekstu, który przestał stać w zakładce, nie niesie jej nazwy", () => {
  let lib = fold([ev("work.updated", { workId: "w1", shelf: "Inne" })], wishes());
  assert.equal(/^tab:/m.test(libraryFiles(lib, { exportedAt: "2026-12-30T10:00:00.000Z" }).files.find((file) => file.path.endsWith("Dla babci.md"))?.content ?? ""), false);
  lib = fold([ev("work.updated", { workId: "w1", shelf: "Życzenia" }), ev("shelf.set", { shelf: "Życzenia", tabs: [{ ...BIRTHDAY, name: 'Na "okrągłe": urodziny' }] })], lib);
  const file = libraryFiles(lib, { exportedAt: "2026-12-30T10:00:00.000Z" }).files.find((item) => item.path.endsWith("Dla babci.md"))?.content ?? "";
  // Nazwa z cudzysłowem i dwukropkiem wraca z pliku bez zmian.
  assert.equal(parseTextFile("x.md", file).tab, 'Na "okrągłe": urodziny');
});

test("spis poprawiony ręcznie: zakładka bez nazwy, za długa albo z powtórzonym identyfikatorem jest pomijana", () => {
  assert.deepEqual(
    tabsFrom([BIRTHDAY, null, { id: "a" }, { id: "b", name: "  " }, { id: BIRTHDAY.id, name: "Druga" }, { id: "__proto__", name: "Dziwna" }, { id: "c", name: "n".repeat(MAX_TAB_NAME + 1) }, { id: "d", name: " Na   imieniny " }]),
    [BIRTHDAY, { id: "d", name: "Na imieniny" }],
  );
  assert.deepEqual(tabsFrom("Urodzinowe"), []);
  assert.equal(tabsFrom(Array.from({ length: MAX_TABS + 5 }, (_, index) => ({ id: `t${index}`, name: `Z ${index}` }))).length, MAX_TABS);
  const manifest = parseManifest(JSON.stringify({ format: 1, shelves: [{ name: "Życzenia", kind: "collection", tabs: [BIRTHDAY, { id: "x", name: 7 }] }, { name: "Zepsuty", tabs: "nie lista" }] }));
  assert.deepEqual(manifest?.shelves[0]?.tabs, [BIRTHDAY]);
  assert.equal("tabs" in (manifest?.shelves[1] ?? {}), false);
  // To, co wróciło ze spisu, biblioteka przyjmuje.
  assert.equal(validate(emptyLibrary(), ev("shelf.set", { shelf: "Życzenia", kind: "collection", tabs: manifest?.shelves[0]?.tabs ?? [] }), true), null);
});

test("nazwa zakładki z pliku trafia w zakładkę mimo innej wielkości liter i polskich znaków", () => {
  const tabs = [BIRTHDAY, HOLIDAYS, NEW_YEAR];
  assert.equal(tabNamed(tabs, " swieta ")?.id, HOLIDAYS.id);
  assert.equal(tabNamed(tabs, "URODZINOWE")?.id, BIRTHDAY.id);
  assert.equal(tabNamed(tabs, "Imieninowe"), undefined);
  assert.equal(tabNamed(tabs, "  "), undefined);
  // Nazwa dłuższa, niż mieści zakładka, nie jest ucinana do innej.
  assert.equal(parseTextFile("x.md", `---\ntitle: "Kartka"\ntab: "${"n".repeat(MAX_TAB_NAME + 1)}"\n---\nTreść.\n`).tab, undefined);
  assert.equal(parseTextFile("x.md", '---\ntitle: "Kartka"\ntab: Święta\n---\nTreść.\n').tab, "Święta");
});

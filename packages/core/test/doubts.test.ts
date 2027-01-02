import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptDoubt, doubtSnippet, doubtedWord, doubtsOf, replaceDoubt } from "../src/doubts.ts";
import { cpuMs } from "./cpu.ts";

const first = (text: string) => {
  const [doubt] = doubtsOf(text);
  if (!doubt) throw new Error("brak miejsca do sprawdzenia");
  return doubt;
};

test("miejsca do sprawdzenia: znak zapytania dotyczy słowa przed nim, nieczytelne miejsce samego siebie", () => {
  const text = "Rano była mgła [?].\n\nPotem [nieczytelne] i słońce[?]";
  const found = doubtsOf(text);
  assert.deepEqual(found.map((doubt) => [doubt.kind, text.slice(doubt.start, doubt.to)]), [
    ["word", "mgła [?]"],
    ["gap", "[nieczytelne]"],
    ["word", "słońce[?]"],
  ]);
  assert.deepEqual(found.map((doubt) => text.slice(doubt.from, doubt.to)), ["[?]", "[nieczytelne]", "[?]"]);
  assert.deepEqual(found.map((doubt) => doubtedWord(text, doubt)), ["mgła", "", "słońce"]);
});

test("słowo przed znakiem zapytania: z łącznikiem i apostrofem w środku, bez znaków przestankowych i bez poprzedniego wiersza", () => {
  const word = (text: string) => doubtedWord(text, first(text));
  assert.equal(word("flaga biało-czerwona [?]"), "biało-czerwona");
  assert.equal(word("list do d’Arc [?]"), "d’Arc");
  assert.equal(word("powiedział: „tak” [?]"), "");
  assert.equal(word("koniec wiersza\n[?] dalej"), "");
  assert.equal(word("[?] od początku"), "");
  assert.equal(word("rok 1987 [?]"), "1987");
  assert.equal(word("myślnik - [?]"), "");
  // Znak spoza podstawowej płaszczyzny jest jednym znakiem, nie dwiema połówkami.
  assert.equal(word("runa 𐌰𐌱 [?]"), "𐌰𐌱");
});

test("nawias kwadratowy, który nie jest znacznikiem, nie jest miejscem do sprawdzenia", () => {
  assert.deepEqual(doubtsOf("[szkic] i [? ] oraz [nieczytelny] i [[?"), []);
  assert.deepEqual(doubtsOf("[[?]]").map((doubt) => [doubt.from, doubt.to]), [[1, 4]]);
});

test("„zgadza się” zdejmuje sam znacznik i nie zostawia po nim podwójnego odstępu", () => {
  const accept = (text: string) => acceptDoubt(text, first(text)).text;
  assert.equal(accept("Schodów jest więcej [?], niż się wydaje."), "Schodów jest więcej, niż się wydaje.");
  assert.equal(accept("czy to prawda [?] — zapytać"), "czy to prawda — zapytać");
  assert.equal(accept("jedno słowo[?] dalej"), "jedno słowo dalej");
  assert.equal(accept("jedno słowo [?]dalej"), "jedno słowo dalej");
  assert.equal(accept("na końcu [?]"), "na końcu");
  assert.equal(accept("[?] od początku"), "od początku");
  assert.equal(accept("wiersz\n[?] drugi"), "wiersz\ndrugi");
  assert.equal(accept("Potem [nieczytelne] i słońce."), "Potem i słońce.");
  assert.equal(acceptDoubt("była mgła [?].", first("była mgła [?].")).at, "była mgła".length);
});

test("poprawka staje w miejscu słowa razem ze znacznikiem, a pusta wycina słowo", () => {
  const replace = (text: string, value: string) => replaceDoubt(text, first(text), value);
  assert.deepEqual(replace("Schodów jest wiecej [?], niż się wydaje.", " więcej "), { text: "Schodów jest więcej, niż się wydaje.", at: "Schodów jest więcej".length });
  assert.equal(replace("Potem [nieczytelne] i słońce.", "deszcz").text, "Potem deszcz i słońce.");
  assert.equal(replace("Potem zbędne [?] i słońce.", "").text, "Potem i słońce.");
  assert.equal(replace("po cudzysłowie” [?] dalej", "słowo").text, "po cudzysłowie” słowo dalej");
});

test("fragment wokół miejsca: całe słowa, wielokropek tam, gdzie tekst idzie dalej, wiersze jako odstępy", () => {
  const text = `${"Dawno temu latarnik liczył stopnie. ".repeat(3)}Schodów jest\nwięcej [?], niż się wydaje z dołu. ${"Potem zszedł na brzeg. ".repeat(4)}`;
  const snippet = doubtSnippet(text, first(text), 30);
  assert.equal(snippet.marked, "więcej [?]");
  assert.equal(snippet.before.startsWith("…"), true);
  assert.equal(snippet.before.endsWith("Schodów jest "), true);
  assert.ok(!snippet.before.includes("\n"));
  assert.equal(snippet.after.startsWith(", niż się wydaje"), true);
  assert.equal(snippet.after.endsWith("…"), true);
  // Kropka przed wielokropkiem znika: „więcej.…” wyglądałoby jak cztery kropki.
  const ended = "Szyper [?] mówi, że fok jest coraz więcej. Sieci suszą się na płocie.";
  assert.equal(doubtSnippet(ended, first(ended), 34).after, " mówi, że fok jest coraz więcej…");
  // Krótki tekst mieści się cały, więc wielokropków nie ma.
  assert.deepEqual(doubtSnippet("Była mgła [?].", first("Była mgła [?].")), { before: "Była ", marked: "mgła [?]", after: "." });
});

test("długi tekst z samymi nawiasami i znacznikami czyta się raz", () => {
  const text = `${"[".repeat(200_000)}${"słowo [?] ".repeat(20_000)}${"x".repeat(200_000)} [?]`;
  let found: ReturnType<typeof doubtsOf> = [];
  const spent = cpuMs(() => {
    found = doubtsOf(text);
  });
  assert.equal(found.length, 20_001);
  assert.ok(spent < 1500, `czytanie trwało ${spent} ms`);
});

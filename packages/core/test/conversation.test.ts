import assert from "node:assert/strict";
import { test } from "node:test";
import { CONVERSATION_LIMITS, type Exchange, LIBRARY_CONVERSATION_LIMITS, MAX_CARRIED_SOURCES, MAX_EXCHANGES_SENT, MAX_LIBRARY_QUESTION, MAX_QUESTION, conversationWindow, exchangesFrom, libraryExchangesFrom } from "../src/index.ts";

const turn = (n: number, answerChars = 100): Exchange => ({ question: `Pytanie ${n}?`, answer: `Odpowiedź ${n}. `.padEnd(answerChars, "x") });
const turns = (count: number, answerChars = 100) => Array.from({ length: count }, (_, i) => turn(i + 1, answerChars));

test("krótka rozmowa idzie cała, w kolejności pytań", () => {
  const history = turns(3);
  assert.deepEqual(conversationWindow(history), { kept: history, dropped: 0, clipped: false });
  assert.deepEqual(conversationWindow([]), { kept: [], dropped: 0, clipped: false });
});

test("ponad limit wymian idą tylko najnowsze", () => {
  const history = turns(CONVERSATION_LIMITS.turns + 3);
  const window = conversationWindow(history);
  assert.equal(window.dropped, 3);
  assert.equal(window.clipped, false);
  assert.deepEqual(window.kept, history.slice(3));
});

test("ponad limit znaków odpadają najstarsze, bez dziur w środku", () => {
  // Trzy długie odpowiedzi: mieszczą się dwie ostatnie, choć krótka pierwsza zmieściłaby się obok nich.
  const history = [turn(1, 50), turn(2, 15_000), turn(3, 15_000), turn(4, 15_000)];
  const window = conversationWindow(history, { turns: 10, chars: 32_000 });
  assert.deepEqual(window.kept.map((e) => e.question), ["Pytanie 3?", "Pytanie 4?"]);
  assert.equal(window.dropped, 2);
  const sent = window.kept.reduce((sum, e) => sum + e.question.length + e.answer.length, 0);
  assert.ok(sent <= 32_000);
});

test("ostatnia wymiana idzie zawsze: odpowiedź dłuższa niż cały limit jest ucinana", () => {
  const long = { question: "O czym jest zakończenie?", answer: "Zakończenie ".repeat(10_000) };
  const window = conversationWindow([turn(1), long]);
  assert.equal(window.clipped, true);
  assert.equal(window.dropped, 1);
  assert.equal(window.kept.length, 1);
  const [sent] = window.kept;
  assert.equal(sent?.question, long.question);
  assert.equal((sent?.question.length ?? 0) + (sent?.answer.length ?? 0), CONVERSATION_LIMITS.chars);
  assert.ok(sent?.answer.startsWith("Zakończenie Zakończenie"));
  assert.ok(sent?.answer.endsWith(" […]"));
  // Serwer liczy to samo drugi raz i niczego już nie zmienia.
  assert.deepEqual(conversationWindow(window.kept).kept, window.kept);
});

test("pola spoza pytania i odpowiedzi zostają przy wymianie", () => {
  const history = [{ ...turn(1), sources: [{ workId: "a", at: 12 }] }];
  assert.deepEqual(conversationWindow(history).kept[0]?.sources, [{ workId: "a", at: 12 }]);
});

test("rozmowa z urządzenia: przyjęta w dobrym kształcie, odrzucona w złym", () => {
  assert.deepEqual(exchangesFrom(undefined), []);
  assert.deepEqual(exchangesFrom(null), []);
  assert.deepEqual(exchangesFrom([{ question: "  Kto mówi?  ", answer: "Narrator.", extra: 1 }]), [{ question: "Kto mówi?", answer: "Narrator." }]);
  // wymiana bez pytania albo bez odpowiedzi niczego nie niesie
  assert.deepEqual(exchangesFrom([{ question: " ", answer: "Coś." }, { question: "A potem?", answer: "  " }, turn(2)]), [turn(2)]);
  // za długie pytanie jest przycinane do tego, co przyjmuje pole w aplikacji
  assert.equal(exchangesFrom([{ question: "a".repeat(MAX_QUESTION + 50), answer: "b" }])?.[0]?.question.length, MAX_QUESTION);
  assert.equal(exchangesFrom([{ question: "a".repeat(300), answer: "b" }], 200)?.[0]?.question.length, 200);
  for (const bad of ["tekst", 7, {}, [null], ["pytanie"], [{ question: "Kto?" }], [{ question: 1, answer: "x" }], [{ question: "Kto?", answer: ["x"] }]]) {
    assert.equal(exchangesFrom(bad), null, JSON.stringify(bad));
  }
  assert.equal(exchangesFrom(turns(MAX_EXCHANGES_SENT + 1)), null);
  assert.equal(exchangesFrom(turns(MAX_EXCHANGES_SENT))?.length, MAX_EXCHANGES_SENT);
});

test("rozmowa z całą biblioteką: miejsca źródeł wracają sprawdzone, treści tekstów nie ma w żądaniu", () => {
  assert.deepEqual(libraryExchangesFrom(undefined), []);
  assert.deepEqual(libraryExchangesFrom([{ question: " Gdzie była burza? ", answer: "We wpisie z lipca.", sources: [{ workId: "w1", at: 120, quote: "tego pole nie przenosi", text: "ani tego" }] }]), [
    { question: "Gdzie była burza?", answer: "We wpisie z lipca.", sources: [{ workId: "w1", at: 120 }] },
  ]);
  // bez źródeł (odpowiedź „nie ma takich tekstów”) wymiana też się liczy
  assert.deepEqual(libraryExchangesFrom([{ question: "A śnieg?", answer: "Nie ma." }]), [{ question: "A śnieg?", answer: "Nie ma.", sources: [] }]);
  // ponad limit zostają pierwsze miejsca, czyli te, które odpowiedź uznała za najważniejsze
  const many = Array.from({ length: MAX_CARRIED_SOURCES + 3 }, (_, i) => ({ workId: `w${i}`, at: i }));
  assert.deepEqual(libraryExchangesFrom([{ question: "P?", answer: "O.", sources: many }])?.[0]?.sources, many.slice(0, MAX_CARRIED_SOURCES));
  assert.equal(libraryExchangesFrom([{ question: "x".repeat(MAX_LIBRARY_QUESTION + 50), answer: "O." }])?.[0]?.question.length, MAX_LIBRARY_QUESTION);
  // zły kształt unieważnia całość: serwer nie zgaduje, co urządzenie miało na myśli
  for (const sources of ["w1", [null], [{ workId: 7, at: 0 }], [{ workId: "w1", at: -1 }], [{ workId: "w1", at: 1.5 }], [{ workId: "w1", at: "3" }], [{ workId: "", at: 0 }], [{ workId: "w".repeat(201), at: 0 }], [{ workId: "w1" }]]) {
    assert.equal(libraryExchangesFrom([{ question: "P?", answer: "O.", sources }]), null, JSON.stringify(sources));
  }
  assert.equal(libraryExchangesFrom("rozmowa"), null);
  assert.equal(libraryExchangesFrom(Array.from({ length: MAX_EXCHANGES_SENT + 1 }, () => ({ question: "P?", answer: "O." }))), null);
  // limit rozmowy z biblioteką jest ciaśniejszy niż rozmowy o jednym tekście
  const long = Array.from({ length: 9 }, (_, i) => ({ question: `Pytanie ${i}?`, answer: "Odpowiedź.", sources: [{ workId: "w1", at: i }] }));
  const window = conversationWindow(long, LIBRARY_CONVERSATION_LIMITS);
  assert.equal(window.kept.length, LIBRARY_CONVERSATION_LIMITS.turns);
  assert.deepEqual(window.kept.at(-1)?.sources, [{ workId: "w1", at: 8 }]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_TASKS, AI_TASK_META, MAX_PROPOSED_TAG, MAX_SYNOPSIS, type Work, aiChoice, aiPrefsError, cleanAiPrefs, cleanProposal, knownTags } from "../src/index.ts";
import { cpuNow } from "./cpu.ts";

const work = (id: string, tags: string[], trashed = false) => ({ id, tags, ...(trashed ? { trashed: true } : {}) }) as unknown as Work;

test("propozycja opisu: etykiety biblioteki w jej pisowni, bez etykiet tekstu i powtórzeń, najwyżej pięć", () => {
  const known = ["morze", "Hel", "dzieciństwo", "sen"];
  const proposal = cleanProposal(
    { title: "  Latarnik liczy\nstopnie  ", synopsis: " Latarnik wchodzi na wieżę.\n\nNa górze ktoś już jest. ", tags: ["Morze", "#hel", "MORZE", "mgła, noc", "dziecinstwo", "  ", 7, "sen", "latarnia", "światło", "schody"] },
    known,
    ["Sen"],
  );
  assert.equal(proposal.title, "Latarnik liczy stopnie");
  assert.equal(proposal.synopsis, "Latarnik wchodzi na wieżę. Na górze ktoś już jest.");
  // „Morze” i „#hel” to etykiety biblioteki pisane po swojemu; „sen” tekst już ma; przecinek nie rozbija nazwy na dwie.
  assert.deepEqual(proposal.tags, ["morze", "Hel", "mgła noc", "dzieciństwo", "latarnia"]);
});

test("propozycja opisu: tytuł bez cudzysłowu i kropki, a to, czego model nie podał albo podał źle, jest puste", () => {
  assert.equal(cleanProposal({ title: "„Sto dwadzieścia trzy stopnie.”", synopsis: "", tags: [] }, [], []).title, "Sto dwadzieścia trzy stopnie");
  assert.equal(cleanProposal({ title: '"Mgła"', synopsis: "", tags: [] }, [], []).title, "Mgła");
  // Kropka po cudzysłowie zamykającym schodzi razem z nim.
  assert.equal(cleanProposal({ title: "„Setny stopień”.", synopsis: "", tags: [] }, [], []).title, "Setny stopień");
  assert.equal(cleanProposal({ title: "Setny stopień.", synopsis: "", tags: [] }, [], []).title, "Setny stopień");
  // Cudzysłów w środku tytułu i wielokropek na końcu zostają.
  assert.equal(cleanProposal({ title: "Dzień, w którym „Hel” odpłynął...", synopsis: "", tags: [] }, [], []).title, "Dzień, w którym „Hel” odpłynął...");
  assert.equal(cleanProposal({ title: "Kto tam?", synopsis: "", tags: [] }, [], []).title, "Kto tam?");
  assert.deepEqual(cleanProposal({ title: 4, synopsis: null, tags: "morze" }, [], []), { title: "", synopsis: "", tags: [] });
  assert.deepEqual(cleanProposal({}, [], []), { title: "", synopsis: "", tags: [] });
  // Za długie odpowiedzi są przycinane do tego, co mieszczą pola, a etykieta dłuższa niż zdanie odpada.
  const long = cleanProposal({ title: "a".repeat(900), synopsis: "słowo ".repeat(900), tags: ["x".repeat(MAX_PROPOSED_TAG + 1), "y".repeat(MAX_PROPOSED_TAG)] }, [], []);
  assert.equal(long.title.length, 300);
  assert.ok(long.synopsis.length <= MAX_SYNOPSIS);
  assert.deepEqual(long.tags, ["y".repeat(MAX_PROPOSED_TAG)]);
});

test("propozycja opisu: porządkowanie nie zawiesza się na bardzo długim ciągu odstępów", () => {
  const started = cpuNow();
  const spaces = " ".repeat(400_000);
  const proposal = cleanProposal({ title: `a${spaces}b`, synopsis: `${spaces}x${spaces}`, tags: [`#${spaces}morze${spaces}`, `${"#".repeat(50_000)}sen`] }, ["morze"], []);
  assert.deepEqual([proposal.title, proposal.synopsis, proposal.tags], ["a b", "x", ["morze", "sen"]]);
  assert.ok(cpuNow() - started < 2000, `trwało ${cpuNow() - started} ms`);
});

test("etykiety biblioteki dla Claude: od najczęstszej, bez kosza i bez nazw dłuższych niż etykieta z propozycji", () => {
  const works = [work("a", ["morze", "sen"]), work("b", ["morze", "x".repeat(MAX_PROPOSED_TAG + 1)]), work("c", ["kosz"], true), work("d", ["sen", "Hel", "morze"])];
  assert.deepEqual(knownTags(works), ["morze", "sen", "Hel"]);
  assert.deepEqual(knownTags(works, 2), ["morze", "sen"]);
});

test("opis tekstu jest osobną grupą zadań: autor wybiera dla niej model i namysł", () => {
  assert.ok(AI_TASKS.includes("describe"));
  assert.equal(AI_TASK_META.describe.label, "Opis tekstu");
  const prefs = { perTask: true, tasks: { describe: { model: "claude-haiku-5-5", effort: "low" as const } } };
  assert.equal(aiPrefsError(prefs), null);
  assert.deepEqual(cleanAiPrefs(prefs), prefs);
  assert.deepEqual(aiChoice(prefs, "describe", "claude-opus-5-6"), { model: "claude-haiku-5-5", effort: "low" });
  // Bez wyboru autora: model serwera i namysł grupy.
  assert.deepEqual(aiChoice(undefined, "describe", "claude-opus-5-6"), { model: "claude-opus-5-6", effort: "medium" });
});

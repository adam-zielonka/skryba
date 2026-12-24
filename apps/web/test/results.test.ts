import { beforeEach, expect, test } from "vitest";
import type { CoherenceResult, ProofreadResult, Suggestion } from "@skryba/core";
import { isBusy } from "../src/lib/busy.ts";
import { type KeptDisk, memoryDisk } from "../src/lib/kept-disk.ts";
import { type KeptResult, RESULTS_LIMIT, Results, isCurrent, openSuggestions, printOf } from "../src/lib/results.ts";

/** Magazyn wyników korekty i spójności na urządzeniu: co zostaje, co ustępuje i co się dzieje, gdy dysk zawodzi. */

const TEXT = "Statek przybił puźno, a morze było spokojne.";
const suggestion = (original: string, replacement: string): Suggestion => ({ original, replacement, category: "ortografia", explanation: "" });
const proofread: ProofreadResult = { suggestions: [suggestion("puźno", "późno"), suggestion("spokojne", "ciche")], summary: "Dwie." };
const coherence: CoherenceResult = { findings: [], summary: "Trzyma się.", context: { whole: 2, synopses: 0, omitted: 0 } };
const result = (workId: string, change: Partial<KeptResult> = {}): KeptResult => ({ tool: "proofread", workId, at: "2026-03-01T10:00:00.000Z", revisionId: `${workId}-1`, print: printOf(TEXT), proofread, ...change });

let disk: KeptDisk;
beforeEach(() => {
  disk = memoryDisk();
});

const opened = async (source: KeptDisk | null = disk): Promise<Results> => {
  const kept = new Results(source);
  await kept.ready;
  return kept;
};
/** Zapis na dysk nie wstrzymuje widoku, więc test daje mu chwilę. */
const written = () => new Promise((resolve) => setTimeout(resolve, 0));

test("wynik przeżywa zamknięcie karty, osobno dla każdego narzędzia, a nowy zastępuje poprzedni", async () => {
  const first = await opened();
  first.put(result("a"));
  first.put(result("a", { tool: "coherence", proofread: undefined, coherence, series: true }));
  first.put(result("a", { at: "2026-03-02T10:00:00.000Z", proofread: { suggestions: [], summary: "Czysto." } }));
  await written();
  const second = await opened();
  expect(second.count()).toBe(2);
  expect(second.get("proofread", "a")?.proofread?.summary).toBe("Czysto.");
  expect(second.get("coherence", "a")).toMatchObject({ series: true, coherence: { context: { whole: 2 } } });
  expect(second.get("proofread", "b")).toBeNull();
});

test("rozpatrzone poprawki nie wracają, a przyjęta przesuwa odcisk razem z tekstem", async () => {
  const kept = await opened();
  kept.put(result("a"));
  const fixed = TEXT.replace("puźno", "późno");
  kept.markDone("a", [0], { from: TEXT, to: fixed });
  const after = kept.get("proofread", "a") as KeptResult;
  expect(openSuggestions(after).map((item) => item.key)).toEqual([1]);
  expect(isCurrent(after, fixed)).toBe(true);
  // Autor dopisał zdanie sam: wynik jest sprzed zmiany i następna poprawka tego nie zasłoni.
  const longer = `${fixed} I tyle.`;
  kept.markDone("a", [1], { from: longer, to: longer.replace("spokojne", "ciche") });
  const last = kept.get("proofread", "a") as KeptResult;
  expect(openSuggestions(last)).toEqual([]);
  expect(isCurrent(last, longer.replace("spokojne", "ciche"))).toBe(false);
  await written();
  expect((await opened()).get("proofread", "a")?.done).toEqual([0, 1]);
  // Tekst bez wyniku: nie ma czego odznaczać.
  kept.markDone("b", [0]);
  expect(kept.get("proofread", "b")).toBeNull();
});

test("ponad limit ustępują najstarsze", async () => {
  const kept = await opened();
  const at = (index: number) => new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString();
  for (let index = 0; index < RESULTS_LIMIT + 3; index += 1) kept.put(result(`w${index}`, { at: at(index) }));
  expect(kept.count()).toBe(RESULTS_LIMIT);
  expect(kept.get("proofread", "w2")).toBeNull();
  expect(kept.get("proofread", "w3")).not.toBeNull();
  await written();
  expect(await disk.keys()).toHaveLength(RESULTS_LIMIT);
});

test("wpis, którego nie da się odczytać, znika z dysku, a reszta zostaje", async () => {
  await disk.set("proofread:a", result("a"));
  await disk.set("proofread:b", { tool: "proofread", workId: "b" });
  await disk.set("proofread:c", result("c", { proofread: undefined }));
  await disk.set("proofread:d", result("inny"));
  await disk.set("coherence:e", "tekst");
  await disk.set("proofread:f", { ...result("f"), done: ["0"] });
  const kept = await opened();
  expect(kept.count()).toBe(1);
  expect(kept.volatile).toBe(false);
  expect(await disk.keys()).toEqual(["proofread:a"]);
});

test("dysk, który odmawia, nie zabiera wyniku: zostaje w pamięci karty i magazyn to mówi", async () => {
  const refusing: KeptDisk = { ...disk, set: () => Promise.reject(new Error("QuotaExceededError")) };
  const kept = await opened(refusing);
  expect(kept.volatile).toBe(false);
  kept.put(result("a"));
  await written();
  expect(kept.volatile).toBe(true);
  expect(kept.get("proofread", "a")).not.toBeNull();
  const silent = await opened({ ...disk, keys: () => Promise.reject(new Error("InvalidStateError")) });
  expect(silent.volatile).toBe(true);
  expect((await opened(null)).volatile).toBe(true);
});

test("wynik, który przyszedł, zanim dysk odpowiedział, wygrywa z zapisanym", async () => {
  await disk.set("proofread:a", result("a"));
  const kept = new Results(disk);
  kept.put(result("a", { at: "2026-03-05T10:00:00.000Z", proofread: { suggestions: [], summary: "Nowszy." } }));
  await kept.ready;
  expect(kept.get("proofread", "a")?.proofread?.summary).toBe("Nowszy.");
});

test("czyszczenie usuwa wszystko, także z dysku, i mówi o tym widokom", async () => {
  const kept = await opened();
  kept.put(result("a"));
  await written();
  let told = 0;
  const stop = kept.subscribe(() => {
    told += 1;
  });
  const before = kept.version();
  kept.clear();
  await written();
  expect(kept.count()).toBe(0);
  expect(await disk.keys()).toEqual([]);
  expect(told).toBe(1);
  expect(kept.version()).toBeGreaterThan(before);
  stop();
});

test("zapytanie w drodze jest pamiętane poza panelem, a jego koniec, także z błędem, zdejmuje je i zajętość", async () => {
  const kept = await opened();
  let answer = (_value: string): void => {};
  let fail = (_error: Error): void => {};
  const first = kept.during("proofread", "a", new Promise<string>((resolve) => { answer = resolve; }));
  const second = kept.during("proofread", "a", new Promise<string>((_, reject) => { fail = reject; }));
  expect(kept.waiting("proofread", "a")).toBe(true);
  expect(kept.waiting("coherence", "a")).toBe(false);
  expect(isBusy()).toBe(true);
  fail(new Error("Nie udało się."));
  await expect(second).rejects.toThrow("Nie udało się.");
  // Drugie zapytanie o ten sam tekst wciąż jest w drodze.
  expect(kept.waiting("proofread", "a")).toBe(true);
  answer("gotowe");
  expect(await first).toBe("gotowe");
  expect(kept.waiting("proofread", "a")).toBe(false);
  expect(isBusy()).toBe(false);
});

test("odcisk odróżnia treści, a dla tej samej jest stały", () => {
  expect(printOf("")).toBe(printOf(""));
  expect(printOf("ab")).not.toBe(printOf("ba"));
  expect(printOf("Ala ma kota.")).not.toBe(printOf("Ala ma kota. "));
});

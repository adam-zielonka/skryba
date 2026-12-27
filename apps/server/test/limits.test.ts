import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeLimits, codexLimits } from "../src/limits.ts";

const NOW = new Date("2026-12-27T17:06:22.000Z");

test("limit Claude: oba okna z wiersza narzędzia, zużycie w procentach, chwile jako daty", () => {
  // Wiersz w kształcie, w jakim pisze go Claude Code 2.1.352 (liczby wymyślone).
  const told = {
    status: "allowed",
    resetsAt: 1798393200,
    rateLimitType: "five_hour",
    overageStatus: "rejected",
    isUsingOverage: false,
    unifiedWindows: { five_hour: { utilization: 0.01, resetsAt: 1798393200, status: "allowed" }, seven_day: { utilization: 0.424, resetsAt: 1798966800, status: "allowed" }, seven_day_inny: { utilization: 0.9, resetsAt: 1798966800 } },
    usageScopes: { others: {} },
  };
  assert.deepEqual(claudeLimits(told, NOW), {
    at: "2026-12-27T17:06:22.000Z",
    windows: [
      { minutes: 300, used: 1, resetsAt: "2026-12-27T17:40:00.000Z" },
      // Okna o nazwie, której serwer nie zna, nie da się autorowi opisać: nie ma go na liście.
      { minutes: 10080, used: 42, resetsAt: "2027-01-03T09:00:00.000Z" },
    ],
  });
});

test("limit Claude: starszy kształt z jednym oknem, wyczerpany limit i wiersz bez treści", () => {
  assert.deepEqual(claudeLimits({ status: "allowed_warning", resetsAt: 1798966800, rateLimitType: "seven_day", utilization: 0.83 }, NOW)?.windows, [{ minutes: 10080, used: 83, resetsAt: "2027-01-03T09:00:00.000Z" }]);
  // Odmowa bez liczby: okno, które ją spowodowało, jest pełne.
  assert.deepEqual(claudeLimits({ status: "rejected", resetsAt: 1798393200, rateLimitType: "five_hour" }, NOW), { at: NOW.toISOString(), windows: [{ minutes: 300, used: 100, resetsAt: "2026-12-27T17:40:00.000Z" }], reached: true });
  // Odmowa, o której narzędzie nie mówi nic więcej, dalej jest odmową.
  assert.deepEqual(claudeLimits({ status: "rejected" }, NOW), { at: NOW.toISOString(), windows: [], reached: true });
  // Zużycie ponad okno i liczba, która częścią okna już być nie może, nie wychodzą poza 100%.
  assert.equal(claudeLimits({ status: "allowed", unifiedWindows: { five_hour: { utilization: 1 } } }, NOW)?.windows[0]?.used, 100);
  assert.equal(claudeLimits({ status: "allowed", unifiedWindows: { five_hour: { utilization: 37 } } }, NOW)?.windows[0]?.used, 37);
  for (const nothing of [undefined, null, "limit", {}, { status: "allowed" }, { status: "allowed", unifiedWindows: { five_hour: { utilization: "dużo" } } }]) assert.equal(claudeLimits(nothing, NOW), undefined);
});

test("limit Codex: okna z odpowiedzi narzędzia, bez okna bez liczby", () => {
  // Odpowiedź w kształcie, w jakim daje ją Codex 0.180.0 (liczby wymyślone).
  const answer = {
    ordinaryUsageAllowed: true,
    rateLimits: {
      limitId: "codex",
      primary: { usedPercent: 12.6, windowDurationMins: 1440, resetsAt: 1798484693 },
      secondary: null,
      credits: { hasCredits: false, unlimited: false, balance: null },
      spendControlReached: false,
      planType: "plus",
      rateLimitReachedType: null,
    },
  };
  assert.deepEqual(codexLimits(answer, NOW), { at: NOW.toISOString(), windows: [{ minutes: 1440, used: 13, resetsAt: "2026-12-28T19:04:53.000Z" }] });
  const reached = codexLimits({ rateLimits: { primary: { usedPercent: 140, windowDurationMins: null, resetsAt: null }, secondary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: 1798900000 }, rateLimitReachedType: "rate_limit_reached" } }, NOW);
  assert.deepEqual(reached, { at: NOW.toISOString(), windows: [{ used: 100 }, { minutes: 10080, used: 60, resetsAt: "2027-01-02T14:26:40.000Z" }], reached: true });
  for (const nothing of [undefined, null, {}, { rateLimits: null }, { rateLimits: { primary: null, secondary: null } }, { rateLimits: { primary: { usedPercent: "sporo" } } }]) assert.equal(codexLimits(nothing, NOW), undefined);
});

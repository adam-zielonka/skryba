import { expect, test } from "vitest";
import { limitsSummary, momentLabel, windowLine, windowName } from "../src/lib/limits.ts";

// Chwile w czasie urządzenia, budowane z części daty: wynik nie zależy od strefy komputera.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const NOW = at(27, 19, 5);

test("okno limitu ma nazwę z długości, a bez długości jej nie udaje", () => {
  expect([300, 10080, 1440, 4320, 90, 45, undefined].map(windowName)).toEqual(["5 godzin", "tydzień", "doba", "3 dni", "90 minut", "45 minut", "okno limitu"]);
  expect(windowName(60)).toBe("1 godzina");
  expect(windowName(120)).toBe("2 godziny");
});

test("chwila odnowienia mówi dniem względem dziś, w czasie urządzenia", () => {
  expect(momentLabel(at(27, 21, 40).toISOString(), NOW)).toBe("dziś o 21:40");
  expect(momentLabel(at(28, 9).toISOString(), NOW)).toBe("jutro o 09:00".replace("09", "9"));
  expect(momentLabel(at(26, 23, 15).toISOString(), NOW)).toBe("wczoraj o 23:15");
  // 31 grudnia 2026 to czwartek.
  expect(momentLabel(at(31, 9).toISOString(), NOW)).toBe("w czwartek o 9:00");
  expect(momentLabel(new Date(2027, 0, 9, 8, 30).toISOString(), NOW)).toBe("9 stycznia o 8:30");
  expect(momentLabel("kiedyś", NOW)).toBe("");
});

test("okno, które odnowiło się po ostatnim odczycie, nie udaje bieżącego stanu", () => {
  expect(windowLine({ minutes: 300, used: 37, resetsAt: at(27, 21, 40).toISOString() }, NOW)).toEqual({ name: "5 godzin", used: 37, stale: false, reset: "odnowi się dziś o 21:40" });
  expect(windowLine({ minutes: 300, used: 92, resetsAt: at(27, 17).toISOString() }, NOW)).toEqual({ name: "5 godzin", used: 92, stale: true, reset: "odnowiło się dziś o 17:00" });
  expect(windowLine({ used: 12 }, NOW)).toEqual({ name: "okno limitu", used: 12, stale: false, reset: "" });
});

test("limit w jednym wierszu: bieżące okna, a wyczerpany limit słowami", () => {
  const later = at(27, 21, 40).toISOString();
  const earlier = at(27, 17).toISOString();
  const week = { minutes: 10080, used: 81, resetsAt: at(31, 9).toISOString() };
  expect(limitsSummary({ at: NOW.toISOString(), windows: [{ minutes: 300, used: 37, resetsAt: later }, week] }, NOW)).toBe("5 godzin 37%, tydzień 81%");
  expect(limitsSummary({ at: NOW.toISOString(), windows: [{ minutes: 300, used: 92, resetsAt: earlier }, week] }, NOW)).toBe("tydzień 81%");
  expect(limitsSummary({ at: NOW.toISOString(), reached: true, windows: [{ minutes: 300, used: 100, resetsAt: later }, week] }, NOW)).toBe("limit planu wyczerpany");
  // Wyczerpane okno już się odnowiło: zostaje to, co dalej jest prawdą.
  expect(limitsSummary({ at: NOW.toISOString(), reached: true, windows: [{ minutes: 300, used: 100, resetsAt: earlier }, week] }, NOW)).toBe("tydzień 81%");
  expect(limitsSummary({ at: NOW.toISOString(), reached: true, windows: [] }, NOW)).toBe("limit planu wyczerpany");
  expect(limitsSummary({ at: NOW.toISOString(), windows: [{ minutes: 300, used: 92, resetsAt: earlier }] }, NOW)).toBe("");
});

import { beforeEach, expect, test, vi } from "vitest";
import { TURNS_LIMIT, setTurn, turnLabel, turnOf } from "../src/lib/turns.ts";

const KEY = "skryba.sheet.turns";
const sha = (n: number) => n.toString(16).padStart(64, "0");

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("obrót kartki zostaje w pamięci urządzenia, a zero go zapomina", () => {
  expect(turnOf(sha(1))).toBe(0);
  setTurn(sha(1), 1, 1000);
  setTurn(sha(2), 3, 2000);
  expect(turnOf(sha(1))).toBe(1);
  expect(turnOf(sha(2))).toBe(3);
  expect(JSON.parse(localStorage.getItem(KEY) ?? "")).toEqual({ [sha(1)]: [1, 1000], [sha(2)]: [3, 2000] });
  setTurn(sha(1), 0, 3000);
  expect(turnOf(sha(1))).toBe(0);
  expect(JSON.parse(localStorage.getItem(KEY) ?? "")).toEqual({ [sha(2)]: [3, 2000] });
});

test("pamięć obrotów ma granicę: ustępują kartki obracane najdawniej", () => {
  for (let n = 0; n < TURNS_LIMIT + 5; n++) setTurn(sha(n), 1, n);
  expect(Object.keys(JSON.parse(localStorage.getItem(KEY) ?? "")).length).toBe(TURNS_LIMIT);
  expect(turnOf(sha(0))).toBe(0);
  expect(turnOf(sha(4))).toBe(0);
  expect(turnOf(sha(5))).toBe(1);
  expect(turnOf(sha(TURNS_LIMIT + 4))).toBe(1);
});

test("zepsuty zapis znaczy tyle, co żaden, a zmiana z innej karty jest widoczna od razu", () => {
  localStorage.setItem(KEY, "{nie json");
  expect(turnOf(sha(1))).toBe(0);
  localStorage.setItem(KEY, JSON.stringify({ [sha(1)]: [7, 1], [sha(2)]: "w prawo", [sha(3)]: [2, 5] }));
  expect(turnOf(sha(1))).toBe(0);
  expect(turnOf(sha(2))).toBe(0);
  expect(turnOf(sha(3))).toBe(2);
  localStorage.setItem(KEY, JSON.stringify([1, 2]));
  expect(turnOf(sha(3))).toBe(0);
});

test("gdy przeglądarka nie daje zapisać, kartka zostaje obrócona do zamknięcia karty", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("pełna pamięć");
  });
  setTurn(sha(9), 2, 10);
  expect(turnOf(sha(9))).toBe(2);
  expect(localStorage.getItem(KEY)).toBeNull();
});

test("obrót ma nazwę dla czytnika ekranu", () => {
  expect([0, 1, 2, 3].map((turn) => turnLabel(turn as 0 | 1 | 2 | 3))).toEqual(["", "obrócona w prawo", "obrócona do góry nogami", "obrócona w lewo"]);
});

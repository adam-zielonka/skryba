import { expect, test } from "vitest";
import { hiddenInset, insetFrom, narrowestFit } from "../src/lib/area-inset.ts";

/** Element, w którym dwa słowa mieszczą się w wierszu od podanej szerokości. */
const fitsFrom = (threshold: number) => (width: number) => width >= threshold;

test("najmniejsza szerokość jednego wiersza wychodzi z dokładnością do ćwierci piksela", () => {
  expect(Math.abs((narrowestFit(fitsFrom(137.3)) ?? 0) - 137.3)).toBeLessThanOrEqual(0.25);
  expect(narrowestFit(() => false)).toBeNull();
});

test("ukryty odstęp pola to połowa różnicy między polem a zwykłym elementem", () => {
  // iPhone: pole łamie wiersz o sześć pikseli wcześniej, po trzy z każdej strony.
  expect(insetFrom(narrowestFit(fitsFrom(143.3)), narrowestFit(fitsFrom(137.3)))).toBe(3);
  // Przeglądarka bez ukrytego odstępu.
  expect(insetFrom(narrowestFit(fitsFrom(137.3)), narrowestFit(fitsFrom(137.3)))).toBe(0);
  expect(insetFrom(137.25, 137.5)).toBe(0);
  // Pomiar, który się nie udał albo wyszedł niewiarygodnie, nie jest odstępem.
  expect(insetFrom(null, 137)).toBeNull();
  expect(insetFrom(137, null)).toBeNull();
  expect(insetFrom(400, 137)).toBeNull();
  expect(insetFrom(100, 137)).toBeNull();
});

test("bez układu strony odstęp wychodzi zerowy", () => {
  expect(hiddenInset()).toBe(0);
});

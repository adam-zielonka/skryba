import { beforeEach, expect, test, vi } from "vitest";

// Ustawienia urządzenia czyta się raz, przy wczytaniu modułu: tak jak przy starcie aplikacji. Każdy test
// wczytuje więc moduł od nowa, z tym, co leży w pamięci urządzenia.
beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

const opened = async () => await import("../src/lib/prefs.ts");

test("ustawienia urządzenia wracają po ponownym otwarciu aplikacji", async () => {
  const chosen = { palette: "mech", font: "sans", size: 22, width: 50, leading: 2, spellcheck: false, typography: false };
  localStorage.setItem("skryba.prefs", JSON.stringify(chosen));
  const prefs = await opened();
  expect(prefs.getPrefs()).toMatchObject(chosen);
  // Zmiana jednego ustawienia nie zapisuje pozostałych jako domyślnych.
  prefs.setPrefs({ size: 20 });
  expect(JSON.parse(localStorage.getItem("skryba.prefs") ?? "{}")).toMatchObject({ ...chosen, size: 20 });
});

test("zapis nieczytelny albo spoza zakresu wraca do ustawień domyślnych pole po polu", async () => {
  localStorage.setItem("skryba.prefs", JSON.stringify({ palette: "nieznana", font: "mono", size: 99, width: "szeroko" }));
  const first = await opened();
  expect(first.getPrefs()).toMatchObject({ palette: first.DEFAULT_PREFS.palette, font: "mono", size: 24, width: first.DEFAULT_PREFS.width, spellcheck: true, typography: true });

  localStorage.setItem("skryba.prefs", "{to nie jest zapis");
  vi.resetModules();
  const second = await opened();
  expect(second.getPrefs()).toEqual(second.DEFAULT_PREFS);
});

test("urządzenie bez zapisu zaczyna od ustawień domyślnych", async () => {
  const prefs = await opened();
  expect(prefs.getPrefs()).toEqual(prefs.DEFAULT_PREFS);
});

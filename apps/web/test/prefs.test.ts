import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Ustawienia urządzenia czyta się raz, przy wczytaniu modułu: tak jak przy starcie aplikacji. Każdy test
// wczytuje więc moduł od nowa, z tym, co leży w pamięci urządzenia.
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.palette;
  vi.resetModules();
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.palette;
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

test("ustawienia składu i paleta zapisane na urządzeniu wracają po ponownym uruchomieniu aplikacji", async () => {
  const first = await opened();
  expect(first.getPrefs()).toEqual(first.DEFAULT_PREFS);
  first.setPrefs({ palette: "morze", font: "mono", size: 24, width: 60, leading: 2.1, spellcheck: false, typography: false });

  vi.resetModules();
  const second = await opened();
  expect(second.getPrefs()).toEqual({ ...second.DEFAULT_PREFS, palette: "morze", font: "mono", size: 24, width: 60, leading: 2.1, spellcheck: false, typography: false });
  second.watchPrefs();
  const root = document.documentElement;
  expect(root.dataset.palette).toBe("morze");
  expect([root.style.getPropertyValue("--editor-size"), root.style.getPropertyValue("--editor-width"), root.style.getPropertyValue("--editor-leading")]).toEqual(["24px", "60rem", "2.1"]);
  expect(root.style.getPropertyValue("--editor-font")).toContain("monospace");
});

test("zapis spoza zakresu albo zepsuty wraca do tego, co wolno, a nie wykłada startu", async () => {
  localStorage.setItem("skryba.prefs", JSON.stringify({ palette: "tęcza", font: "gotyk", size: 400, width: 2, leading: "duża", spellcheck: "tak" }));
  const odd = await opened();
  expect(odd.getPrefs()).toEqual({ ...odd.DEFAULT_PREFS, size: 24, width: 32 });

  vi.resetModules();
  localStorage.setItem("skryba.prefs", "{to nie jest zapis");
  const broken = await opened();
  expect(broken.getPrefs()).toEqual(broken.DEFAULT_PREFS);
});

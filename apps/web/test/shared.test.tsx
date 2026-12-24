import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadCaptureDraft, saveCaptureDraft } from "../src/lib/draft.ts";
import { asksForCapture, catchShared, joinDraft, sharedText, takeCaptureRequest } from "../src/lib/shared.ts";
import { button, click, created, fakeServer, launch, page, settled, shutdown, sync, until } from "./harness.tsx";

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  // Szkic, którego pamięć nie przyjęła, żyje w module do końca strony: każdy test zaczyna bez niego.
  saveCaptureDraft("");
  history.replaceState(null, "", location.pathname);
  takeCaptureRequest();
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const params = (fields: Record<string, string>) => new URLSearchParams(fields);
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement | undefined;
const field = () => dialog()?.querySelector("textarea") ?? null;
/**
 * Aplikacja startuje pod adresem, pod którym system otwiera ją z „Udostępnij” albo ze skrótu ikony.
 * Oddaje zapytanie, które zostało w adresie po odebraniu treści (uprząż testów sama je potem kasuje).
 */
async function openedWith(server: ReturnType<typeof fakeServer>, query: string, hash = ""): Promise<string> {
  history.replaceState(null, "", `${location.pathname}${query}${hash}`);
  catchShared();
  const left = `${location.search}${location.hash}`;
  await launch(server.backend, hash);
  return left;
}

test("udostępniona treść: tytuł, tekst i adres stają w osobnych akapitach, bez powtórzeń", () => {
  expect(sharedText(params({ tytul: "Mgła nad zatoką", tresc: "Rano nie było widać latarni.", adres: "https://przyklad.test/mgla" }))).toBe("Mgła nad zatoką\n\nRano nie było widać latarni.\n\nhttps://przyklad.test/mgla");
  // Przeglądarka telefonu podaje zwykle tytuł strony i jej adres, bez treści.
  expect(sharedText(params({ tytul: "Mgła nad zatoką", adres: "https://przyklad.test/mgla" }))).toBe("Mgła nad zatoką\n\nhttps://przyklad.test/mgla");
  // Niektóre aplikacje wkładają adres do treści, a tytuł powtarzają na jej początku.
  expect(sharedText(params({ tytul: "Mgła nad zatoką", tresc: "Mgła nad zatoką https://przyklad.test/mgla", adres: "https://przyklad.test/mgla" }))).toBe("Mgła nad zatoką https://przyklad.test/mgla");
  expect(sharedText(params({ tresc: "  pierwszy wiersz\r\ndrugi wiersz  " }))).toBe("pierwszy wiersz\ndrugi wiersz");
  expect(sharedText(params({ zapisek: "nowy" }))).toBe("");
  // Długa treść wchodzi cała: zapisek mieści tyle, co tekst.
  expect(sharedText(params({ tresc: "a".repeat(50000) }))).toHaveLength(50000);
});

test("udostępniona treść dłuższa, niż mieści zapisek: ustępuje treść, tytuł i adres strony zostają, a znak nie pęka w połowie", () => {
  const long = { tytul: "Mgła nad zatoką", tresc: `${"słowo ".repeat(40)}koniec`, adres: "https://przyklad.test/mgla" };
  // Tytuł, adres i odstępy zajmują 45 znaków; z 123 zostaje 78 na treść, czyli trzynaście słów z odstępem,
  // który na końcu nie zostaje.
  expect(sharedText(params(long), 123)).toBe(`Mgła nad zatoką\n\n${"słowo ".repeat(13).trimEnd()}\n\nhttps://przyklad.test/mgla`);
  // Cięcie może wypaść w środku słowa: liczy się, że nic poza końcem treści nie ubyło.
  expect(sharedText(params(long), 120)).toBe(`Mgła nad zatoką\n\n${"słowo ".repeat(12)}sło\n\nhttps://przyklad.test/mgla`);
  expect(sharedText(params(long), 120)).toHaveLength(120);
  // Limit, w którym mieści się wszystko, niczego nie zmienia.
  expect(sharedText(params(long), 500)).toBe(`Mgła nad zatoką\n\n${"słowo ".repeat(40)}koniec\n\nhttps://przyklad.test/mgla`);
  // Cięcie wypada w środku emoji (dwie jednostki): zostaje cały poprzedni znak, a nie połowa tego.
  const emoji = sharedText(params({ tresc: `ab${"🙂".repeat(10)}` }), 5);
  expect(emoji).toBe("ab🙂");
  // Tytuł i adres same dłuższe niż zapisek: liczy się początek całości.
  expect(sharedText(params({ tytul: "t".repeat(50), tresc: "treść", adres: "https://przyklad.test/" }), 20)).toBe("t".repeat(20));
});

test("start z udostępnioną treścią dłuższą, niż mieści zapisek: w oknie jest jej początek z adresem strony, a autor dostaje o tym komunikat, który sam nie znika", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", "Treść sceny."));
  // Prawdziwa granica to dwa miliony znaków; test podaje własną, żeby nie nosić takiego adresu.
  history.replaceState(null, "", `${location.pathname}?tresc=${encodeURIComponent(`${"słowo ".repeat(40)}koniec`)}&adres=https%3A%2F%2Fprzyklad.test%2Fmgla`);
  catchShared(106);
  expect(location.search).toBe("");
  await launch(server.backend, "");
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toBe(`${"słowo ".repeat(13).trimEnd()}\n\nhttps://przyklad.test/mgla`);
  expect(sync.getState().notice).toMatchObject({ text: "Udostępniona treść jest dłuższa, niż mieści jeden zapisek: w oknie jest jej początek.", sticky: true });
  // Komunikat stoi nad oknem i nie zamyka go; samo otwarcie dalej niczego nie zapisało.
  expect(Object.keys(server.library().captures)).toHaveLength(0);
  expect(sync.getState().pendingCount).toBe(0);
});

test("udostępniona treść, która mieści się w zapisku, nie przynosi komunikatu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", "Treść sceny."));
  await openedWith(server, `?tresc=${"a".repeat(30000)}`);
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toHaveLength(30000);
  expect(sync.getState().notice).toBeNull();
});

test("start aplikacji odbiera udostępnioną treść, zanim cokolwiek narysuje i zanim ruszy wymiana z serwerem", () => {
  // `main.tsx` uruchamia aplikację już przy wczytaniu, więc test czyta jego treść. Bez tego wywołania adres
  // z „Udostępnij” otwierałby zwykły widok, a treść zostawałaby w adresie: żaden inny test by tego nie zauważył.
  const boot = readFileSync(path.join(import.meta.dirname, "..", "src", "main.tsx"), "utf8");
  const caught = boot.indexOf("  catchShared();");
  expect(caught).toBeGreaterThan(-1);
  for (const later of ["initSync(", "createRoot("]) {
    expect(boot.indexOf(later)).toBeGreaterThan(-1);
    expect(caught).toBeLessThan(boot.indexOf(later));
  }
});

test("szkic, który autor już miał, zostaje nad udostępnioną treścią, a ta sama treść nie dokleja się dwa razy", () => {
  expect(joinDraft("", "Nowa myśl.")).toBe("Nowa myśl.");
  expect(joinDraft("Zaczęte zdanie", "Nowa myśl.")).toBe("Zaczęte zdanie\n\nNowa myśl.");
  expect(joinDraft("Zaczęte zdanie\n\nNowa myśl.", "Nowa myśl.")).toBe("Zaczęte zdanie\n\nNowa myśl.");
  expect(joinDraft("Zaczęte zdanie\n\n", "")).toBe("Zaczęte zdanie\n\n");
});

test("o nowy zapisek prosi tylko adres z polami udostępnienia albo ze skrótu ikony", () => {
  expect(asksForCapture(params({ tresc: "" }))).toBe(true);
  expect(asksForCapture(params({ adres: "https://przyklad.test" }))).toBe(true);
  expect(asksForCapture(params({ zapisek: "nowy" }))).toBe(true);
  expect(asksForCapture(params({ zapisek: "stary" }))).toBe(false);
  expect(asksForCapture(params({ utm_source: "poczta" }))).toBe(false);
  expect(asksForCapture(params({}))).toBe(false);
});

test("start z „Udostępnij”: okno nowego zapisku ma udostępnioną treść, adres jest czysty, a zapisek powstaje dopiero po „Zapisz”", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", "Treść sceny."));
  const left = await openedWith(server, "?tytul=Mg%C5%82a+nad+zatok%C4%85&adres=https%3A%2F%2Fprzyklad.test%2Fmgla&utm_source=poczta");
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toBe("Mgła nad zatoką\n\nhttps://przyklad.test/mgla");
  // Pola udostępnienia zniknęły z adresu, cudze zostały; samo otwarcie niczego nie zapisało.
  expect(left).toBe("?utm_source=poczta");
  expect(Object.keys(server.library().captures)).toHaveLength(0);
  expect(sync.getState().pendingCount).toBe(0);

  await click(button("Zapisz w Zebranych", dialog()));
  await settled();
  const captures = Object.values(server.library().captures);
  expect(captures).toHaveLength(1);
  expect(captures[0]?.text).toBe("Mgła nad zatoką\n\nhttps://przyklad.test/mgla");
  expect(loadCaptureDraft()).toBe("");
});

test("udostępniona treść staje pod szkicem, który czekał na urządzeniu, i wraca po przeładowaniu, dopóki autor jej nie zapisze", async () => {
  saveCaptureDraft("Zdanie zaczęte wczoraj");
  const server = fakeServer();
  expect(await openedWith(server, "?tresc=Zdanie+z+innej+aplikacji.")).toBe("");
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toBe("Zdanie zaczęte wczoraj\n\nZdanie z innej aplikacji.");
  await shutdown();

  // Przeładowanie strony: adres jest już czysty, więc okno nie otwiera się samo, a treść czeka w szkicu.
  await openedWith(server, "");
  expect(dialog()).toBeUndefined();
  expect(loadCaptureDraft()).toBe("Zdanie zaczęte wczoraj\n\nZdanie z innej aplikacji.");
  expect(Object.keys(server.library().captures)).toHaveLength(0);
});

test("pamięć przeglądarki, która nie przyjmuje szkicu, nie gubi udostępnionej treści", async () => {
  const write = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === "skryba.capture.draft") throw new DOMException("pamięć jest pełna", "QuotaExceededError");
    write.call(this, key, value);
  });
  const server = fakeServer();
  expect(await openedWith(server, "?tresc=Zdanie+z+innej+aplikacji.")).toBe("");
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toBe("Zdanie z innej aplikacji.");
  expect(localStorage.getItem("skryba.capture.draft")).toBeNull();
  full.mockRestore();
  await click(button("Zapisz w Zebranych", dialog()));
  await settled();
  expect(Object.values(server.library().captures).map((capture) => capture.text)).toEqual(["Zdanie z innej aplikacji."]);
  expect(loadCaptureDraft()).toBe("");
});

test("skrót ikony „Nowy zapisek” otwiera puste okno nad zapamiętanym widokiem", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", "Treść sceny."));
  expect(await openedWith(server, "?zapisek=nowy", "#/zebrane")).toBe("#/zebrane");
  await until(() => field() !== null, "okno nowego zapisku");
  expect(field()?.value).toBe("");
  expect(page()).toContain("Zebrane");
});

test("zwykły start aplikacji nie otwiera okna zapisku", async () => {
  const server = fakeServer();
  await openedWith(server, "");
  expect(dialog()).toBeUndefined();
});

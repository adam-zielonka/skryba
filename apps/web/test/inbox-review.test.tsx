import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { button, click, draft, fakeServer, hasButton, launch, settled, shutdown, type, until } from "./harness.tsx";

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
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const SHA = (letter: string) => letter.repeat(64);
const photo = (letter: string) => ({ sha: SHA(letter), mime: "image/jpeg", size: 10, name: `kartka-${letter}.jpg` });
const card = (id: string) => document.querySelector<HTMLElement>(`[data-capture="${id}"]`) as HTMLElement;
const field = (scope: ParentNode) => scope.querySelector("textarea") as HTMLTextAreaElement;
const doubts = (scope: ParentNode) => scope.querySelector<HTMLElement>('[data-testid="capture-doubts"]');
const marked = (scope: ParentNode) => doubts(scope)?.querySelector("mark")?.textContent ?? null;
const fixField = (scope: ParentNode) => scope.querySelector<HTMLInputElement>("[data-doubt-fix] input");
const compare = () => document.querySelector<HTMLElement>("[data-capture-compare]");
const sheet = () => compare()?.querySelector<HTMLImageElement>("[data-sheet-stage] img") ?? null;
const stage = () => compare()?.querySelector<HTMLElement>("[data-sheet-stage]") as HTMLElement;

/** Enter w polu poprawki. */
const submit = (input: HTMLInputElement | null) =>
  act(async () => {
    input?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const escape = (target: Element | null) =>
  act(async () => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });

const FIRST = "Kuter wrócił przed świtem. Szyper [?] mówi, że dorsza jest coraz mniej.";
const SECOND = "Kupić [nieczytelne] i znaczki. Zapytać o rejs do Jastarnii [?].";
const TEXT = `${FIRST}\n\n${SECOND}`;

function seeded() {
  const server = fakeServer({ claude: true, transcription: true });
  server.seed(
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [photo("a"), photo("b")] }, "telefon"),
    draft("capture.transcribed", { captureId: "k1", text: TEXT, engine: "Claude" }, "serwer"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Zwykły zapisek bez znaczników.", blobs: [] }, "telefon"),
    draft("capture.added", { captureId: "k3", kind: "audio", text: "", blobs: [{ sha: SHA("d"), mime: "audio/mp4", size: 10, name: "nagranie.m4a" }] }, "telefon"),
    draft("capture.transcribed", { captureId: "k3", text: "Nagranie o mewach.", engine: "Whisper" }, "serwer"),
  );
  return server;
}

test("miejsca do sprawdzenia na karcie: zgadza się, cofnij, wpisz, popraw, a każda zmiana trafia do biblioteki", async () => {
  const server = seeded();
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k2") !== null, "karty zapisków");
  const k1 = card("k1");
  // Pasek jest tylko tam, gdzie przepisujący zostawił znaczniki, i od razu pokazuje pierwsze miejsce ze zdaniem wokół.
  expect(doubts(card("k2"))).toBeNull();
  expect(doubts(k1)?.textContent).toContain("Do sprawdzenia: 1 z 3");
  expect(marked(k1)).toBe("Szyper [?]");
  expect(doubts(k1)?.textContent).toContain("Kuter wrócił przed świtem. Szyper [?] mówi, że dorsza jest coraz mniej.");

  // „Zgadza się” zdejmuje sam znacznik, a pasek przechodzi do następnego miejsca.
  await click(button("Zgadza się", k1));
  expect(field(k1).value).toBe(`Kuter wrócił przed świtem. Szyper mówi, że dorsza jest coraz mniej.\n\n${SECOND}`);
  expect(doubts(k1)?.textContent).toContain("Do sprawdzenia: 1 z 2");
  expect(marked(k1)).toBe("[nieczytelne]");
  await until(() => server.library().captures.k1?.text === field(k1).value, "zmiana z paska zapisana w bibliotece");

  // Jedno „Cofnij” oddaje znacznik, dopóki treść jest tym, co zostało po zmianie.
  await click(button("Cofnij", k1));
  expect(field(k1).value).toBe(TEXT);
  expect(doubts(k1)?.textContent).toContain("Do sprawdzenia: 1 z 3");
  expect(hasButton("Cofnij", k1)).toBe(false);

  // Miejsce nieodczytane: tu nie ma czego potwierdzać, jest co wpisać.
  await click(button("Następne miejsce do sprawdzenia", k1));
  expect(doubts(k1)?.textContent).toContain("Do sprawdzenia: 2 z 3");
  expect(marked(k1)).toBe("[nieczytelne]");
  expect(hasButton("Zgadza się", k1)).toBe(false);
  expect(hasButton("Usuń znacznik", k1)).toBe(true);
  await click(button("Wpisz", k1));
  expect(fixField(k1)?.getAttribute("aria-label")).toBe("Brakujące słowa");
  expect(document.activeElement).toBe(fixField(k1));
  await type(fixField(k1), " świece ");
  await submit(fixField(k1));
  expect(field(k1).value).toBe(`${FIRST}\n\nKupić świece i znaczki. Zapytać o rejs do Jastarnii [?].`);
  expect(fixField(k1)).toBeNull();

  // Pasek stoi teraz na następnym: niepewne słowo czeka w polu poprawki, a poprawka zastępuje je razem ze znacznikiem.
  expect(doubts(k1)?.textContent).toContain("Do sprawdzenia: 2 z 2");
  expect(marked(k1)).toBe("Jastarnii [?]");
  await click(button("Popraw", k1));
  expect(fixField(k1)?.value).toBe("Jastarnii");
  // Escape porzuca poprawkę i niczego nie zmienia.
  await escape(fixField(k1));
  expect(fixField(k1)).toBeNull();
  expect(field(k1).value).toContain("Jastarnii [?]");
  await click(button("Popraw", k1));
  await type(fixField(k1), "Jastarni");
  await submit(fixField(k1));
  expect(field(k1).value).toBe(`${FIRST}\n\nKupić świece i znaczki. Zapytać o rejs do Jastarni.`);

  // Zostało jedno miejsce: strzałek nie ma, a naciśnięcie fragmentu prowadzi do niego w samym tekście.
  expect(doubts(k1)?.textContent).toContain("1 miejsce do sprawdzenia");
  expect(hasButton("Następne miejsce do sprawdzenia", k1)).toBe(false);
  await click(k1.querySelector('[data-testid="doubt-snippet"]') as HTMLElement);
  expect(document.activeElement).toBe(field(k1));
  expect(field(k1).value.slice(field(k1).selectionStart, field(k1).selectionEnd)).toBe("Szyper [?]");

  // Ostatnie „Zgadza się”: pasek mówi, że nic nie zostało, i dalej daje cofnąć.
  await click(button("Zgadza się", k1));
  const done = `Kuter wrócił przed świtem. Szyper mówi, że dorsza jest coraz mniej.\n\nKupić świece i znaczki. Zapytać o rejs do Jastarni.`;
  expect(field(k1).value).toBe(done);
  expect(doubts(k1)?.textContent).toContain("Nie ma już miejsc do sprawdzenia.");
  await until(() => server.library().captures.k1?.text === done, "sprawdzona treść w bibliotece");
  await settled();
  // Autor pisze dalej: cofnięcie zmiany sprzed jego słów zabrałoby je, więc znika.
  await type(field(k1), `${done} I jeszcze zdanie.`);
  expect(doubts(k1)).toBeNull();
});

test("okno porównania pokazuje kartkę obok tej samej treści, którą ma karta", async () => {
  const server = seeded();
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k3") !== null, "karty zapisków");
  const k1 = card("k1");
  // Porównywać jest co tylko przy zdjęciach: zapisek pisany i nagranie nie mają kartek.
  expect(hasButton(/^Porównaj/, card("k2"))).toBe(false);
  expect(hasButton(/^Porównaj/, card("k3"))).toBe(false);
  expect(k1.textContent).toContain("2 kartki · przepisał Claude");

  await click(button("Porównaj z kartkami", k1));
  await until(() => sheet() !== null, "kartka w oknie");
  expect(sheet()?.getAttribute("src")).toBe(`/api/blobs/${SHA("a")}`);
  expect(sheet()?.alt).toBe("Kartka 1 z 2");
  expect(button("Poprzednia kartka", compare() as HTMLElement).disabled).toBe(true);
  await click(button("Następna kartka", compare() as HTMLElement));
  await until(() => sheet()?.getAttribute("src") === `/api/blobs/${SHA("b")}`, "druga kartka");
  expect(sheet()?.alt).toBe("Kartka 2 z 2");
  expect(button("Następna kartka", compare() as HTMLElement).disabled).toBe(true);

  // Powiększenie to szerokość obrazu w ramce; przycisk z liczbą wraca do szerokości ramki.
  expect(stage().getAttribute("aria-label")).toBe("Kartka 2 z 2, powiększenie 100%");
  await click(button("Powiększ kartkę", compare() as HTMLElement));
  expect(stage().getAttribute("aria-label")).toBe("Kartka 2 z 2, powiększenie 140%");
  expect(sheet()?.style.width).toBe("140%");
  await click(button(/dopasuj do szerokości/, compare() as HTMLElement));
  expect(sheet()?.style.width).toBe("100%");

  // Pole w oknie i pole na karcie to ten sam tekst: zmiana w jednym jest w drugim, także ta z paska.
  const inWindow = () => field(compare() as HTMLElement);
  expect(inWindow().value).toBe(TEXT);
  expect(doubts(compare() as HTMLElement)?.textContent).toContain("Do sprawdzenia: 1 z 3");
  await click(button("Zgadza się", compare() as HTMLElement));
  const accepted = `Kuter wrócił przed świtem. Szyper mówi, że dorsza jest coraz mniej.\n\n${SECOND}`;
  expect(inWindow().value).toBe(accepted);
  expect(field(k1).value).toBe(accepted);

  // Escape w polu poprawki porzuca poprawkę, a okno zostaje.
  await click(button("Wpisz", compare() as HTMLElement));
  expect(document.activeElement).toBe(fixField(compare() as HTMLElement));
  await escape(fixField(compare() as HTMLElement));
  expect(compare()).not.toBeNull();
  expect(fixField(compare() as HTMLElement)).toBeNull();

  // Autor pisze w oknie, a w tym czasie dochodzi treść z serwera: staje pod jego słowami, jak na karcie.
  inWindow().focus();
  await type(inWindow(), `${accepted} Dopisek z okna.`);
  await server.transcribe("k1", "Druga kartka, przepisana później.", "Claude");
  await until(() => inWindow().value.includes("Druga kartka, przepisana później."), "przepisana treść w oknie");
  expect(inWindow().value.startsWith(`${accepted} Dopisek z okna.`)).toBe(true);
  expect(field(k1).value).toBe(inWindow().value);

  // Zamknięcie zapisuje to, co autor zostawił w polu.
  const left = inWindow().value;
  await click(button("Wróć do Zebranych", compare() as HTMLElement));
  await until(() => compare() === null, "zamknięte okno");
  await until(() => server.library().captures.k1?.text === left, "treść z okna w bibliotece");
  expect(field(k1).value).toBe(left);

  // Miniatura otwiera okno na swojej kartce, w aplikacji, a nie w nowej karcie przeglądarki.
  await until(() => hasButton(/^Kartka 2 z 2/, k1), "miniatury kartek");
  expect(k1.querySelector("a[target]")).toBeNull();
  await click(button(/^Kartka 2 z 2/, k1));
  await until(() => sheet()?.alt === "Kartka 2 z 2", "okno na drugiej kartce");
  await escape(document.activeElement);
  await until(() => compare() === null, "okno zamknięte klawiszem Escape");
});

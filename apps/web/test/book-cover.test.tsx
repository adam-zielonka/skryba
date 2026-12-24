import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BookCover } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { COVER_MAX_SIDE, coverBytes, prepareCover } from "../src/lib/cover.ts";
import { zip } from "../src/lib/files.ts";
import { button, click, created, draft, fakeServer, hasButton, host, launch, menu, settled, shutdown, type, until, visit, wait } from "./harness.tsx";

// Testy prowadzą całą aplikację i rozpakowują złożone pliki: na zajętej maszynie potrzebują więcej niż domyślne 20 sekund.
vi.setConfig({ testTimeout: 60_000 });

const { disk, saved } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[] }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Przeglądarka zapisałaby plik na dysku autora; test sprawdza, co do niej trafiło.
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const BOOK = "Latarnia";
const COVER: BookCover = { sha: "c0".repeat(32), mime: "image/jpeg", size: 48_211, name: "okladka.jpg", width: 1600, height: 2400 };
/** Początek prawdziwego pliku JPEG i trochę treści: tyle wystarczy, żeby poznać go w archiwum. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xff, 0xd9]);

const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const alert = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const frame = () => dialog().querySelector<HTMLElement>('[data-testid="cover-frame"]') as HTMLElement;
const shown = () => frame().querySelector("img");
const group = () => frame().closest<HTMLElement>('[role="group"]') as HTMLElement;
const openSettings = () => menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Ustawienia zbioru");
const shelfSets = (server: ReturnType<typeof fakeServer>) => server.posted.filter((event) => event.type === "shelf.set").map((event) => event.payload as Record<string, unknown>);

function seedBook(server: ReturnType<typeof fakeServer>, extra: object = {}, name = BOOK): void {
  server.seed(
    draft("shelf.set", { shelf: name, kind: "book", author: "Autor Pokazowy", ...extra }),
    created("c1", "Mgła", "Mgła stała nad portem.", { shelf: name }),
    created("c2", "Sygnał", "Sygnał szedł po wodzie daleko.", { shelf: name }),
  );
}

/** Autor wybiera plik w polu okładki. */
const give = (file: File) =>
  act(async () => {
    const input = dialog().querySelector<HTMLInputElement>('[data-testid="cover-file"]');
    if (!input) throw new Error("Brak pola wyboru okładki");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

/**
 * Obrazy na niby: przeglądarka „odczytuje” plik o podanych wymiarach, a płótno zapisuje go jako JPEG.
 * Plik zaczynający się od „zepsute” się nie otwiera. Oddaje zapis tego, co narysowano.
 */
function fakeImages(width: number, height: number) {
  const drawn: string[] = [];
  const canvases: HTMLCanvasElement[] = [];
  vi.stubGlobal("createImageBitmap", async (file: Blob, options?: { imageOrientation?: string }) => {
    const content = new TextDecoder().decode(await file.arrayBuffer());
    if (content.startsWith("zepsute")) throw new Error("to nie jest obraz");
    drawn.push(`odczyt:${options?.imageOrientation ?? ""}`);
    return { width, height, close: () => void drawn.push("zamknięte") };
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    canvases.push(this);
    return {
      set fillStyle(value: string) {
        drawn.push(`tło:${value}`);
      },
      fillRect: (...box: number[]) => void drawn.push(`prostokąt:${box.join(",")}`),
      drawImage: (_image: unknown, ...box: number[]) => void drawn.push(`obraz:${box.join(",")}`),
    } as never;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, mime, quality) => {
    drawn.push(`zapis:${mime}:${quality}`);
    done(new Blob([JPEG], { type: mime ?? "image/png" }));
  });
  return { drawn, canvases };
}

/** Serwer oddaje obraz okładki (albo zawodzi): okno składania pobiera go zwykłym żądaniem. */
function serveCover(answer: () => Response | Promise<Response>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url));
    return answer();
  });
  return asked;
}
const image = () => new Response(JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Naciska przycisk pobierania i oddaje rozpakowane archiwum: ścieżka → bajty. */
async function archive(label: string): Promise<Record<string, Uint8Array>> {
  const before = saved.length;
  await click(button(label, dialog()));
  await until(() => saved.length > before, `plik po „${label}”`);
  return unzipSync(await bytesOf((saved[before] as { data: Blob }).data));
}
const text = (files: Record<string, Uint8Array>, path: string) => strFromU8(files[path] ?? new Uint8Array());

function expectWellFormed(files: Record<string, Uint8Array>): void {
  for (const path of Object.keys(files)) {
    if (!/\.(xml|xhtml|opf|rels)$/.test(path)) continue;
    const parsed = new DOMParser().parseFromString(text(files, path), "application/xml");
    expect(parsed.querySelector("parsererror")?.textContent ?? "", path).toBe("");
  }
}

test("okładkę wybiera się w ustawieniach książki: obraz jest zmniejszany, wysyłany na serwer i zapisywany razem z ustawieniami", async () => {
  const server = fakeServer();
  seedBook(server);
  const { drawn, canvases } = fakeImages(4000, 6000);
  const sent: { type: string; size: number; name: string }[] = [];
  const upload = server.backend.uploadBlob.bind(server.backend);
  server.backend.uploadBlob = async (blob, name) => {
    sent.push({ type: blob.type, size: blob.size, name });
    return upload(blob, name);
  };
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();

  // Książka bez okładki: pusta ramka i jeden przycisk.
  expect(group().textContent).toContain("Okładka");
  expect(group().textContent).toContain("Trafia do pliku EPUB jako okładka i pierwsza strona.");
  expect(shown()).toBeNull();
  expect(hasButton("Usuń okładkę", dialog())).toBe(false);

  await give(new File(["obraz z aparatu"], "moja okładka.PNG", { type: "image/png" }));
  await until(() => shown() !== null, "okładka w ramce");

  // Duży obraz zmniejszony do 2560 pikseli na dłuższym boku, z zachowaniem proporcji, na białym tle, jako JPEG.
  expect(COVER_MAX_SIDE).toBe(2560);
  expect(canvases.map((canvas) => [canvas.width, canvas.height])).toEqual([[1707, 2560]]);
  expect(drawn).toEqual(["odczyt:from-image", "tło:#ffffff", "prostokąt:0,0,1707,2560", "obraz:0,0,1707,2560", "zapis:image/jpeg:0.9", "zamknięte"]);
  expect(sent).toEqual([{ type: "image/jpeg", size: JPEG.length, name: "moja okładka.jpg" }]);

  // Okładka jest w ramce, ale przy książce jeszcze jej nie ma: okno mówi, że czeka na zapis.
  const sha = shown()?.getAttribute("src")?.replace("/api/blobs/", "") ?? "";
  expect(sha).toMatch(/^[0-9a-f]{64}$/);
  expect(shown()?.getAttribute("alt")).toBe("Okładka książki „Latarnia”");
  expect(group().textContent).toContain("1707 × 2560 pikseli.");
  expect(group().textContent).toContain("Nowa okładka zostanie przy książce po zapisaniu ustawień.");
  expect(button("Zmień obraz", dialog())).toBeTruthy();
  expect(shelfSets(server)).toEqual([]);

  await click(button("Zapisz", dialog()));
  await settled();
  expect(shelfSets(server)).toHaveLength(1);
  expect(shelfSets(server)[0]?.cover).toEqual({ sha, mime: "image/jpeg", size: JPEG.length, name: "moja okładka.jpg", width: 1707, height: 2560 });
  expect(server.library().shelves[BOOK]?.cover?.sha).toBe(sha);

  // Otwarte ponownie okno pokazuje zapisaną okładkę i nie ma już nic do zapisania.
  await openSettings();
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${sha}`);
  expect(group().textContent).not.toContain("po zapisaniu ustawień");
  await click(button("Anuluj", dialog()));
  expect(alert()).toBeNull();
  expect(shelfSets(server)).toHaveLength(1);
});

test("plik, który nie jest obrazem, i obraz, którego nie da się odczytać, zostawiają okładkę bez zmian", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  fakeImages(800, 1200);
  let uploads = 0;
  server.backend.uploadBlob = async () => {
    uploads += 1;
    throw new Error("tego pliku nie powinno tu być");
  };
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${COVER.sha}`);
  expect(group().textContent).toContain("1600 × 2400 pikseli.");

  await give(new File(["%PDF-1.7"], "umowa.pdf", { type: "application/pdf" }));
  await until(() => dialog().querySelector('[role="alert"]') !== null, "wyjaśnienie");
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("To nie jest obraz. Wybierz plik JPEG albo PNG. Okładka zostaje bez zmian.");

  await give(new File(["zepsute dane"], "zdjecie.jpg", { type: "image/jpeg" }));
  await until(() => dialog().querySelector('[role="alert"]')?.textContent?.startsWith("Nie udało się odczytać") === true, "wyjaśnienie o zepsutym obrazie");
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Nie udało się odczytać tego obrazu. Zapisz go jako JPEG albo PNG i wybierz jeszcze raz. Okładka zostaje bez zmian.");

  // Nic nie poszło na serwer, w ramce stoi poprzednia okładka, a zapis ustawień jej nie rusza.
  expect(uploads).toBe(0);
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${COVER.sha}`);
  expect(group().textContent).not.toContain("po zapisaniu ustawień");
  await click(button("Zapisz", dialog()));
  await settled();
  expect(shelfSets(server)).toHaveLength(1);
  expect("cover" in (shelfSets(server)[0] ?? {})).toBe(false);
  expect(server.library().shelves[BOOK]?.cover).toEqual(COVER);
});

test("bez połączenia okładka się nie wysyła: autor dostaje wyjaśnienie, książka zostaje przy poprzedniej, a po powrocie sieci ten sam plik wchodzi", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  fakeImages(600, 900);
  const upload = server.backend.uploadBlob.bind(server.backend);
  let failure: Error | null = new BackendError("Brak połączenia z serwerem.", 0);
  server.backend.uploadBlob = async (blob, name) => {
    if (failure) throw failure;
    return upload(blob, name);
  };
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  const file = new File(["nowa okładka"], "nowa.jpg", { type: "image/jpeg" });

  await give(file);
  await until(() => dialog().querySelector('[role="alert"]') !== null, "wyjaśnienie");
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Nie udało się wysłać okładki: brak połączenia z serwerem. Wybierz ją jeszcze raz, gdy połączenie wróci. Okładka zostaje bez zmian.");
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${COVER.sha}`);
  expect(group().textContent).not.toContain("po zapisaniu ustawień");
  expect(button("Zmień obraz", dialog()).disabled).toBe(false);

  // Serwer odpowiada, ale pliku nie przyjmuje: powód od serwera trafia do autora.
  failure = new BackendError("Plik jest pusty albo za duży.", 413);
  await give(file);
  await until(() => dialog().querySelector('[role="alert"]')?.textContent?.includes("za duży") === true, "odmowa serwera");
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Nie udało się wysłać okładki. Plik jest pusty albo za duży. Okładka zostaje bez zmian.");

  // Połączenie wraca: ten sam plik wybrany jeszcze raz wchodzi, a wyjaśnienie znika.
  failure = null;
  await give(file);
  await until(() => shown()?.getAttribute("src") !== `/api/blobs/${COVER.sha}`, "nowa okładka w ramce");
  expect(dialog().querySelector('[role="alert"]')).toBeNull();
  // Mały obraz wchodzi, ale okno uprzedza, jak będzie wyglądał.
  expect(group().textContent).toContain("600 × 900 pikseli: na dużym ekranie taki obraz będzie nieostry.");
  expect(group().textContent).toContain("Nowa okładka zostanie przy książce po zapisaniu ustawień.");
  await click(button("Zapisz", dialog()));
  await settled();
  expect(server.library().shelves[BOOK]?.cover).toMatchObject({ mime: "image/jpeg", name: "nowa.jpg", width: 600, height: 900 });
  expect(server.library().shelves[BOOK]?.cover?.sha).not.toBe(COVER.sha);
});

test("okładka, której serwer nie oddaje, ma w ustawieniach wyjaśnienie i ponowienie", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  expect(group().textContent).not.toContain("Nie udało się wczytać okładki");

  await act(async () => void shown()?.dispatchEvent(new Event("error")));
  expect(shown()).toBeNull();
  expect(group().querySelector('[role="status"]')?.textContent).toContain("Nie udało się wczytać okładki. Obraz leży na serwerze: sprawdź połączenie.");
  // Okładka dalej jest przy książce: można ją zmienić, usunąć albo spróbować wczytać jeszcze raz.
  expect(hasButton("Zmień obraz", dialog())).toBe(true);
  expect(hasButton("Usuń okładkę", dialog())).toBe(true);

  await click(button("Spróbuj ponownie", dialog()));
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${COVER.sha}`);
  expect(group().textContent).not.toContain("Nie udało się wczytać okładki");

  // Samo oglądanie niczego nie zmienia: zapis ustawień nie niesie okładki.
  await click(button("Zapisz", dialog()));
  await settled();
  expect("cover" in (shelfSets(server)[0] ?? {})).toBe(false);
});

test("usunięta albo nowa okładka czeka na zapis: zamknięcie okna najpierw pyta, a porzucenie zostawia książkę, jaka była", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  fakeImages(1200, 1800);
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();

  await click(button("Usuń okładkę", dialog()));
  expect(shown()).toBeNull();
  expect(group().textContent).toContain("Okładka zniknie z książki po zapisaniu ustawień.");
  expect(hasButton("Wybierz obraz", dialog())).toBe(true);
  expect(hasButton("Usuń okładkę", dialog())).toBe(false);

  await click(button("Anuluj", dialog()));
  expect(alert()?.textContent).toContain("Porzucić niezapisane zmiany?");
  expect(alert()?.textContent).toContain("Niezapisane w tym oknie: okładka. Po porzuceniu okładka zostanie taka, jaka była.");
  await click(button("Porzuć", alert() as HTMLElement));
  await wait(50);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(shelfSets(server)).toEqual([]);
  expect(server.library().shelves[BOOK]?.cover).toEqual(COVER);

  // Nowa okładka i dopisana dedykacja: pytanie wymienia jedno i drugie i ostrzega o tekście.
  await openSettings();
  await give(new File(["inna"], "inna.jpg", { type: "image/jpeg" }));
  await until(() => shown()?.getAttribute("src") !== `/api/blobs/${COVER.sha}`, "nowa okładka w ramce");
  await click(button(/^Strony dodatkowe/, dialog()));
  await type(dialog().querySelector("textarea[id$='-dedication']"), "Mojej siostrze");
  await click(button("Anuluj", dialog()));
  expect(alert()?.textContent).toContain("Niezapisane w tym oknie: dedykacja, okładka. Po porzuceniu nie da się tego odzyskać.");
  await click(button("Wróć do ustawień", alert() as HTMLElement));
  await wait(50);

  // Okładka wybrana, potem usunięta: do zapisania idzie jej brak.
  await click(button("Usuń okładkę", dialog()));
  await click(button("Zapisz", dialog()));
  await settled();
  expect(shelfSets(server)).toHaveLength(1);
  expect(shelfSets(server)[0]).toMatchObject({ dedication: "Mojej siostrze", cover: null });
  expect("cover" in (server.library().shelves[BOOK] ?? {})).toBe(false);
});

test("EPUB dostaje okładkę jako obraz i pierwszą stronę; pozostałe pliki jej nie mają, a okno o tym mówi", async () => {
  const server = fakeServer();
  const long = 'Latarnia & "mgła" <szkic>';
  seedBook(server, { cover: COVER, dedication: "Mojej siostrze" }, long);
  const asked = serveCover(image);
  await launch(server.backend, `#/z/${encodeURIComponent(long)}`);
  await click(button("Złóż książkę"));
  await until(() => dialog().textContent?.includes("Okładkę z ustawień książki dostaje tylko plik EPUB") === true, "zdanie o okładce");
  expect(dialog().textContent).toContain("Okładkę z ustawień książki dostaje tylko plik EPUB; podgląd i pozostałe pliki jej nie mają.");
  expect(asked).toEqual([`/api/blobs/${COVER.sha}`]);

  const epub = await archive("EPUB");
  expectWellFormed(epub);
  // Archiwum zaczyna się od `mimetype`, a obraz okładki jest w nim bajt w bajt taki, jaki oddał serwer.
  expect(Object.keys(epub)[0]).toBe("mimetype");
  expect(text(epub, "mimetype")).toBe("application/epub+zip");
  expect([...(epub["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
  const opf = new DOMParser().parseFromString(text(epub, "OEBPS/content.opf"), "application/xml");
  const items = [...opf.getElementsByTagName("item")];
  const covers = items.filter((item) => item.getAttribute("properties") === "cover-image");
  expect(covers.map((item) => [item.getAttribute("href"), item.getAttribute("media-type")])).toEqual([["cover.jpg", "image/jpeg"]]);
  // Każda pozycja spisu plików ma w archiwum swój plik, także obraz.
  for (const item of items) expect(Object.keys(epub), item.getAttribute("href") ?? "").toContain(`OEBPS/${item.getAttribute("href")}`);
  expect([...opf.getElementsByTagName("itemref")].map((ref) => ref.getAttribute("idref")).slice(0, 4)).toEqual(["cover", "title", "dedication", "nav"]);
  expect(text(epub, "OEBPS/content.opf")).toContain('<meta name="cover" content="cover-image"/>');
  const page = text(epub, "OEBPS/cover.xhtml");
  expect(page).toContain('viewBox="0 0 1600 2400"');
  expect(page).toContain('xlink:href="cover.jpg"');
  // Tytuł przechodzi przez polską typografię jak w całej książce, a znaki XML są zapisane bezpiecznie.
  expect(page).toContain("<title>Okładka: Latarnia &amp; „mgła” &lt;szkic&gt;</title>");

  // Pozostałe pliki i podgląd okładki nie mają.
  const docx = await archive("Word (DOCX)");
  expect(Object.keys(docx).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/footer1.xml", "word/styles.xml"]);
  const manuscript = await archive("Maszynopis (DOCX)");
  expect(Object.keys(manuscript).some((path) => /cover|media/.test(path))).toBe(false);
  const html = dialog().querySelector<HTMLIFrameElement>('iframe[title="Podgląd książki"]')?.getAttribute("srcdoc") ?? "";
  expect(html).not.toMatch(/<img|cover\.jpg|Okładka/);
  await click(button("Markdown", dialog()));
  await click(button("HTML", dialog()));
  const [markdown, page2] = await Promise.all(saved.slice(-2).map(async (file) => strFromU8(await bytesOf(file.data))));
  expect(markdown).not.toMatch(/!\[|cover|Okładka/);
  expect(page2).toBe(html);
  // Obraz wczytał się raz, przy otwarciu okna: pobrania go nie ponawiają.
  expect(asked).toHaveLength(1);
  await wait(0);
});

test("okładka, której nie udało się wczytać: okno mówi o tym przed pobraniem, EPUB powstaje bez niej, a ponowienie ją dokłada", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  let answer: () => Response | Promise<Response> = () => Promise.reject(new TypeError("Failed to fetch"));
  const asked = serveCover(() => answer());
  await launch(server.backend, `#/z/${BOOK}`);
  await click(button("Złóż książkę"));
  await until(() => dialog().textContent?.includes("Nie udało się wczytać okładki z serwera") === true, "zdanie o nieudanym wczytaniu");
  expect(dialog().textContent).toContain("Nie udało się wczytać okładki z serwera, więc plik EPUB powstanie bez niej. Sprawdź połączenie.");
  expect(dialog().textContent).not.toContain("dostaje tylko plik EPUB");

  const bare = await archive("EPUB");
  expectWellFormed(bare);
  expect(Object.keys(bare).filter((path) => /cover/.test(path))).toEqual([]);
  expect(text(bare, "OEBPS/content.opf")).not.toContain("cover");
  expect(text(bare, "OEBPS/content.opf")).toContain('<itemref idref="title"/>');

  // Strona logowania zamiast obrazu (odpowiedź 200, ale nie obraz) i błąd serwera to też brak okładki, nie zepsuty plik.
  answer = () => new Response("<html>Zaloguj się</html>", { status: 200, headers: { "Content-Type": "text/html" } });
  await click(button("Spróbuj ponownie", dialog()));
  await until(() => asked.length === 2, "drugie podejście");
  await wait(20);
  expect(dialog().textContent).toContain("Nie udało się wczytać okładki z serwera");
  answer = () => new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  await click(button("Spróbuj ponownie", dialog()));
  await until(() => asked.length === 3, "trzecie podejście");
  await wait(20);
  expect(dialog().textContent).toContain("Nie udało się wczytać okładki z serwera");
  expect(Object.keys(await archive("EPUB")).filter((path) => /cover/.test(path))).toEqual([]);

  // Serwer wraca: po ponowieniu okładka trafia do pliku.
  answer = image;
  await click(button("Spróbuj ponownie", dialog()));
  await until(() => dialog().textContent?.includes("dostaje tylko plik EPUB") === true, "zdanie o okładce");
  expect(hasButton("Spróbuj ponownie", dialog())).toBe(false);
  const full = await archive("EPUB");
  expect([...(full["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
  expect(text(full, "OEBPS/content.opf")).toContain('properties="cover-image"');
  await wait(0);
});

test("pobranie EPUB w trakcie wczytywania okładki czeka na nią, zamiast ją pominąć", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  let release: (response: Response) => void = () => {};
  serveCover(() => new Promise<Response>((resolve) => (release = resolve)));
  await launch(server.backend, `#/z/${BOOK}`);
  await click(button("Złóż książkę"));
  await click(button("EPUB", dialog()));
  await wait(30);
  expect(saved).toHaveLength(0);
  await act(async () => release(image()));
  await until(() => saved.length === 1, "plik EPUB");
  const epub = unzipSync(await bytesOf((saved[0] as { data: Blob }).data));
  expect([...(epub["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
});

test("książka bez okładki: okno podpowiada, gdzie ją wybrać; dziennik i pojedynczy tekst o okładce nie mówią", async () => {
  const server = fakeServer();
  seedBook(server);
  server.seed(draft("shelf.set", { shelf: "Sennik", kind: "journal" }), created("s1", "Sen o latarni", "Śniła mi się latarnia.", { shelf: "Sennik", date: "2026-03-01" }));
  const asked = serveCover(image);
  await launch(server.backend, `#/z/${BOOK}`);
  await click(button("Złóż książkę"));
  expect(dialog().textContent).toContain("Okładkę do pliku EPUB wybierzesz w ustawieniach książki.");
  const epub = await archive("EPUB");
  expect(Object.keys(epub).filter((path) => /cover/.test(path))).toEqual([]);
  await click(button("Zamknij", dialog()));

  await visit("#/z/Sennik");
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  expect(dialog().textContent).toContain("Numery stron mają plik Worda i wydruk");
  expect(dialog().textContent).not.toMatch(/[Oo]kładk/);
  expect(asked).toEqual([]);
  await wait(0);
});

test("zmiana nazwy książki nie gubi okładki: zostaje w ustawieniach i w pliku EPUB pod nowym tytułem", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  serveCover(image);
  await launch(server.backend, `#/z/${BOOK}`);
  await openSettings();
  await type(dialog().querySelector("#shelf-name"), "Latarnia morska");
  await click(button("Zapisz", dialog()));
  await settled();
  expect(server.library().shelves[BOOK]).toBeUndefined();
  expect(server.library().shelves["Latarnia morska"]?.cover).toEqual(COVER);
  // Zapis ustawień przy zmianie nazwy nie niesie okładki: nie zmieniła się.
  expect("cover" in (shelfSets(server)[0] ?? {})).toBe(false);

  await openSettings();
  expect(shown()?.getAttribute("src")).toBe(`/api/blobs/${COVER.sha}`);
  expect(shown()?.getAttribute("alt")).toBe("Okładka książki „Latarnia morska”");
  await click(button("Anuluj", dialog()));
  await click(button("Złóż książkę"));
  await until(() => dialog().textContent?.includes("dostaje tylko plik EPUB") === true, "zdanie o okładce");
  const epub = await archive("EPUB");
  expect(saved.at(-1)?.name).toBe("latarnia-morska.epub");
  expect([...(epub["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
  expect(text(epub, "OEBPS/cover.xhtml")).toContain("<title>Okładka: Latarnia morska</title>");
  await wait(0);
});

test("przygotowanie okładki: mały obraz zostaje w swoich wymiarach, leżący zmniejsza się po szerokości, a plik bez rodzaju jest próbowany", async () => {
  const small = fakeImages(800, 1200);
  expect(await prepareCover(new File(["a"], "a.png", { type: "image/png" }))).toMatchObject({ width: 800, height: 1200 });
  expect(small.drawn).toContain("obraz:0,0,800,1200");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  fakeImages(6000, 4000);
  expect(await prepareCover(new File(["a"], "a.jpg", { type: "image/jpeg" }))).toMatchObject({ width: 2560, height: 1707 });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  // Dokładnie na granicy nic się nie zmienia; pasek o wysokości ułamka piksela nie znika do zera.
  fakeImages(2560, 2560);
  expect(await prepareCover(new File(["a"], "a.jpg", { type: "image/jpeg" }))).toMatchObject({ width: 2560, height: 2560 });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeImages(30_000, 3);
  expect(await prepareCover(new File(["a"], "a.jpg", { type: "image/jpeg" }))).toMatchObject({ width: 2560, height: 1 });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  // Przeglądarka nie rozpoznała rodzaju pliku (pusty): próbujemy go odczytać, zamiast odmawiać z góry.
  fakeImages(600, 900);
  const blob = (await prepareCover(new File(["a"], "okladka.heic", { type: "" }))).blob;
  expect(blob.type).toBe("image/jpeg");
  await expect(prepareCover(new File(["zepsute"], "okladka.heic", { type: "" }))).rejects.toThrow("Nie udało się odczytać tego obrazu.");
  await expect(prepareCover(new File(["tekst"], "notatka.txt", { type: "text/plain" }))).rejects.toThrow("To nie jest obraz. Wybierz plik JPEG albo PNG.");
  await expect(prepareCover(new File(["nagranie"], "glos.m4a", { type: "audio/mp4" }))).rejects.toThrow("To nie jest obraz.");
});

test("archiwum przyjmuje obok tekstu gotowe bajty i oddaje je bez zmian", () => {
  const packed = unzipSync(zip({ mimetype: "application/epub+zip", "OEBPS/tekst.xhtml": "<p>zażółć</p>", "OEBPS/cover.jpg": JPEG }));
  expect(Object.keys(packed)).toEqual(["mimetype", "OEBPS/tekst.xhtml", "OEBPS/cover.jpg"]);
  expect(strFromU8(packed["OEBPS/tekst.xhtml"] ?? new Uint8Array())).toBe("<p>zażółć</p>");
  expect([...(packed["OEBPS/cover.jpg"] ?? [])]).toEqual([...JPEG]);
});

test("obraz okładki z serwera: pusta odpowiedź i brak adresu są błędem, a nie pustą okładką", async () => {
  const server = fakeServer();
  seedBook(server, { cover: COVER });
  await launch(server.backend, `#/z/${BOOK}`);
  serveCover(() => new Response(new Uint8Array(), { status: 200, headers: { "Content-Type": "image/jpeg" } }));
  await expect(coverBytes(COVER)).rejects.toThrow("Plik okładki jest pusty.");
  vi.unstubAllGlobals();
  serveCover(image);
  expect([...(await coverBytes(COVER))]).toEqual([...JPEG]);
  // Wersja pokazowa bez płótna nie ma adresu obrazu: to też brak okładki.
  server.backend.blobUrl = () => "";
  await expect(coverBytes(COVER)).rejects.toThrow("Nie ma pliku okładki.");
});

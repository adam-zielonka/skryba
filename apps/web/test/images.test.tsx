import { readFileSync } from "node:fs";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MANIFEST_NAME, imageInfo } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { DEMO_MAP, DEMO_SKETCH, demoImage } from "../src/backend/demoImages.ts";
import { BackendError } from "../src/backend/types.ts";
import { AUTO_IMAGES } from "../src/components/BookPictures.tsx";
import { IMAGE_NOTES } from "../src/components/editorImages.ts";
import { isBusy } from "../src/lib/busy.ts";
import { KEEP_MAX, addImage, sendImages } from "../src/lib/images.ts";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, host, key, launch, menu, openWork, page, press, select, settled, shown, shutdown, sync, type, until, view, visit, wait } from "./harness.tsx";

const { disk, saved, trouble } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), saved: [] as { name: string; data: Blob }[], trouble: { fullDisk: false } }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => {
    // Przeglądarka bez miejsca albo w trybie prywatnym: zapis pliku się nie udaje.
    if (trouble.fullDisk && key.startsWith("skryba.image.")) throw new Error("QuotaExceededError");
    disk.set(key, value);
  },
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));
// Przeglądarka zapisałaby plik na dysku autora; test sprawdza, co do niej trafiło.
vi.mock("../src/lib/download.ts", () => ({ saveFile: (name: string, data: Blob) => void saved.push({ name, data }) }));

/** Adresy plików z pamięci, które aplikacja wzięła i oddała. */
let made: string[] = [];
let revoked: string[] = [];
/** Wymiary płócien, na których aplikacja zapisała obraz od nowa. */
let canvases: { width: number; height: number }[] = [];
/** Przeglądarka na niby czyta obraz tak długo, aż test ją puści; bez tego od razu. */
let decoding: Promise<void> | null = null;

beforeEach(() => {
  disk.clear();
  saved.length = 0;
  trouble.fullDisk = false;
  made = [];
  revoked = [];
  canvases = [];
  decoding = null;
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
  // jsdom nie umie zrobić adresu z własnego pliku; aplikacji wystarczy jakikolwiek, a test liczy wzięte i oddane.
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    made.push(`blob:obraz-${made.length + 1}`);
    return made.at(-1) as string;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
  // Przeglądarka na niby: obraz ma wymiary zapisane w pliku, a płótno oddaje „JPEG” o swoich wymiarach.
  vi.stubGlobal("createImageBitmap", async (file: Blob) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sized = imageInfo(bytes) ?? /^zdjęcie (\d+)x(\d+)/.exec(new TextDecoder().decode(bytes))?.slice(1).map(Number);
    if (!sized) throw new Error("to nie jest obraz");
    if (decoding) await decoding;
    return Array.isArray(sized) ? { width: sized[0], height: sized[1], close() {} } : { width: sized.width, height: sized.height, close() {} };
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillStyle: "", fillRect() {}, drawImage() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done, mime) {
    canvases.push({ width: this.width, height: this.height });
    done(new Blob([jpeg(this.width, this.height)], { type: mime ?? "image/jpeg" }));
  });
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Najmniejszy plik PNG, jaki rozpozna czytnik wymiarów: podpis i początek pierwszego kawałka. */
function png(width: number, height: number, salt = 0): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(40);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  data[39] = salt;
  return data;
}

/** JPEG z samymi wymiarami w ramce: tyle czyta z niego aplikacja. */
function jpeg(width: number, height: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
}

const fileOf = (bytes: BlobPart, name: string, type: string) => new File([bytes], name, { type });

async function shaOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Wymyślone skróty plików, które „leżą na serwerze”. */
const MAPA = "a1".repeat(32);
const PORT = "b2".repeat(32);
const mark = (alt: string, sha: string) => `![${alt}](skryba:obraz/${sha})`;

/** Co serwer dostał do składu; `fail` każe mu odmówić albo udaje brak sieci. */
function watchUploads(server: FakeServer, fail: () => Error | null = () => null) {
  const uploads: { name: string; blob: Blob }[] = [];
  const attempts = { count: 0 };
  const real = server.backend.uploadBlob.bind(server.backend);
  server.backend.uploadBlob = async (blob, name) => {
    attempts.count++;
    const error = fail();
    if (error) throw error;
    uploads.push({ name, blob });
    return real(blob, name);
  };
  return { uploads, attempts };
}

const stash = () => [...disk.keys()].filter((name) => name.startsWith("skryba.image."));
/** Kopie plików, które serwer już ma: zostają na urządzeniu, żeby obraz było widać bez sieci. */
const kept = () => [...disk.keys()].filter((name) => name.startsWith("skryba.image-kept."));
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const bar = () => host.querySelector('[role="toolbar"][aria-label="Formatowanie"]') as HTMLElement;
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const notice = () => sync.getState().notice;
const cursor = () => view()?.state.selection.main.head ?? -1;
const input = (name: "image-file" | "image-camera") => host.querySelector<HTMLInputElement>(`input[data-testid="${name}"]`) as HTMLInputElement;
const boxes = () => [...host.querySelectorAll<HTMLElement>(".cm-image")];
const box = (index = 0) => boxes()[index] as HTMLElement;
const picture = (index = 0) => box(index)?.querySelector<HTMLImageElement>("img.cm-image-picture") ?? null;
const said = (index = 0) => [...(box(index)?.querySelectorAll(".cm-image-note > span") ?? [])].map((row) => row.textContent);
const fire = (element: Element | null | undefined, type: "load" | "error") => act(async () => void element?.dispatchEvent(new Event(type)));

/** Autor wybrał pliki w oknie systemu. */
async function pick(files: File[], field = input("image-file")): Promise<void> {
  await act(async () => {
    Object.defineProperty(field, "files", { value: files, configurable: true });
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const inText = (count = 1) => until(() => (shown().match(/\]\(skryba:obraz\//g) ?? []).length === count, `obraz w tekście (${count})`);

test("obraz z pliku staje w tekście własnym akapitem, pod wierszem z kursorem, a plik idzie na serwer", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu.\n\nWieczorem wrócili."));
  const { uploads } = watchUploads(server);
  await openWork(server.backend, "a");
  await select(5);
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  await click(button("Obraz", bar()));
  // Przycisk otwiera wybór pliku z dysku albo galerii, bez wymuszania aparatu.
  expect(opened.mock.contexts).toEqual([input("image-file")]);
  expect(input("image-file").accept).toBe("image/*");
  expect(input("image-file").hasAttribute("capture")).toBe(false);

  const bytes = png(320, 240);
  const sha = await shaOf(bytes);
  await pick([fileOf(bytes, "mapa portu.png", "image/png")]);
  await inText();
  const text = `Rano wyszli z portu.\n\n![](skryba:obraz/${sha})\n\nWieczorem wrócili.`;
  expect(shown()).toBe(text);
  // Kursor czeka między nawiasami na opis.
  expect(cursor()).toBe(text.indexOf("![") + 2);

  // Mały rysunek idzie bez zmian, pod swoją nazwą; po wysłaniu schodzi z kolejki, a na urządzeniu zostaje jego kopia.
  await until(() => uploads.length === 1 && stash().length === 0, "wysłanie obrazu");
  expect(kept()).toEqual([expect.stringMatching(new RegExp(`^skryba\\.image-kept\\.\\d{13}\\.${sha}$`))]);
  expect(uploads[0]?.name).toBe("mapa portu.png");
  expect(uploads[0]?.blob.type).toBe("image/png");
  expect(await bytesOf(uploads[0]?.blob as Blob)).toEqual(bytes);
  expect(canvases).toEqual([]);

  // Obraz jest pod swoim wierszem, a skrótu pliku w tekście nie widać, dopóki kursor nie stanie w adresie.
  await until(() => picture() !== null && box().dataset.state === "sent", "obraz w edytorze");
  expect(boxes()).toHaveLength(1);
  expect(box().dataset.sha).toBe(sha);
  expect(said()).toEqual([IMAGE_NOTES.undescribed]);
  expect(view()?.contentDOM.textContent).not.toContain(sha);
  expect(view()?.contentDOM.textContent).toContain("skryba:obraz/…");

  // Opis wpisany z klawiatury nie rysuje obrazu od nowa: ten sam element dostaje nowy opis.
  const [frame, image] = [box(), picture()];
  await key("mapa portu");
  expect(shown()).toBe(text.replace("![]", "![mapa portu]"));
  expect(box()).toBe(frame);
  expect(picture()).toBe(image);
  expect(picture()?.alt).toBe("mapa portu");
  expect(said()).toEqual([]);
  expect(box().querySelector<HTMLElement>(".cm-image-note")?.hidden).toBe(true);

  // Kursor w adresie odsłania go w całości.
  await select(shown().indexOf("skryba:obraz/") + 3);
  expect(view()?.contentDOM.textContent).toContain(sha);

  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await settled();
  expect(server.library().works.a?.text).toBe(text.replace("![]", "![mapa portu]"));
  // Nowe zdarzenie nie było potrzebne: obraz jest w treści tekstu.
  expect([...new Set(server.posted.map((event) => event.type))]).toEqual(["work.revised"]);
});

test("bez połączenia obraz jest w tekście od razu, plik czeka na urządzeniu i wychodzi, gdy sieć wróci", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  let online = false;
  const { uploads, attempts } = watchUploads(server, () => (online ? null : new TypeError("Failed to fetch")));
  await openWork(server.backend, "a");
  await server.link("offline");
  await select(3);

  const bytes = png(640, 480, 1);
  const sha = await shaOf(bytes);
  await pick([fileOf(bytes, "szkic.png", "image/png")]);
  await inText();
  expect(shown()).toBe(`Rano wyszli z portu.\n\n![](skryba:obraz/${sha})\n\n`);
  await until(() => box()?.dataset.state === "waiting" && picture() !== null, "obraz czekający na wysłanie");
  // Autor widzi obraz z własnego urządzenia i wie, że plik jeszcze nie wyszedł.
  expect(picture()?.getAttribute("src")).toBe(made[0]);
  expect(said()).toEqual([IMAGE_NOTES.waiting, IMAGE_NOTES.undescribed]);
  expect(stash()).toEqual([`skryba.image.${sha}`]);
  expect(uploads).toEqual([]);
  expect(attempts.count).toBeGreaterThan(0);

  const image = picture();
  online = true;
  await server.link("online");
  await until(() => stash().length === 0 && box().dataset.state === "sent", "wysłanie obrazu po powrocie sieci");
  expect(uploads.map((upload) => upload.name)).toEqual(["szkic.png"]);
  expect(said()).toEqual([IMAGE_NOTES.undescribed]);
  // Obraz na ekranie się nie zmienił: ten sam element, ten sam adres.
  expect(picture()).toBe(image);
});

test("obraz, który nie zdążył wyjść, wychodzi po ponownym uruchomieniu aplikacji, bez otwierania tekstu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  let online = false;
  const { uploads } = watchUploads(server, () => (online ? null : new TypeError("Failed to fetch")));
  await openWork(server.backend, "a");
  await server.link("offline");
  const bytes = png(640, 480, 2);
  const sha = await shaOf(bytes);
  await pick([fileOf(bytes, "szkic.png", "image/png")]);
  await inText();
  await until(() => stash().length === 1, "plik odłożony na urządzeniu");
  await shutdown();

  online = true;
  await launch(server.backend, "#/");
  await until(() => uploads.length > 0 && stash().length === 0, "wysłanie obrazu po starcie");
  expect(uploads[0]?.name).toBe("szkic.png");
  expect(await shaOf(await bytesOf(uploads[0]?.blob as Blob))).toBe(sha);
});

test("obraz wstawiony na tym urządzeniu widać po wysłaniu także bez sieci: kopia zostaje, a najstarsze ustępują nowym", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  const { uploads } = watchUploads(server);
  await openWork(server.backend, "a");
  const bytes = png(640, 480, 4);
  const sha = await shaOf(bytes);
  await pick([fileOf(bytes, "szkic.png", "image/png")]);
  await inText();
  await key("szkic portu");
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await settled();
  await until(() => uploads.length === 1 && stash().length === 0 && kept().length === 1, "wysłanie obrazu");
  await shutdown();

  // Aplikacja wraca bez sieci: plik jest już na serwerze, ale obraz przychodzi z kopii na urządzeniu.
  made = [];
  await openWork(server.backend, "a");
  await server.link("offline");
  await until(() => picture() !== null, "obraz z kopii na urządzeniu");
  expect(picture()?.getAttribute("src")).toBe(made[0]);
  expect(picture()?.getAttribute("src")).not.toContain("/api/blobs/");
  // To nie jest plik, który czeka: napisu o wysyłaniu nie ma i nic nie wychodzi drugi raz.
  expect(box().dataset.state).toBe("sent");
  expect(said()).toEqual([]);
  await act(async () => void (await sendImages()));
  expect(uploads).toHaveLength(1);

  // Kopii jest ograniczona liczba: gdy przybywa nowych, schodzą najstarsze, a serwer ma je wszystkie.
  const same = async (file: Blob) => file;
  const shas: string[] = [];
  for (let index = 0; index < KEEP_MAX + 2; index++) shas.push(await addImage(fileOf(png(20, 20, 100 + index), `rysunek ${index}.png`, "image/png"), `rysunek ${index}.png`, same));
  await server.link("online");
  await until(() => stash().length === 0 && uploads.length === KEEP_MAX + 3, "wysłanie wszystkich obrazów");
  expect(kept()).toHaveLength(KEEP_MAX);
  const held = kept().map((name) => name.slice(name.lastIndexOf(".") + 1));
  // Zeszły trzy najstarsze: obraz z początku testu i dwa pierwsze z serii.
  expect(held).not.toContain(sha);
  expect(held).not.toContain(shas[0]);
  expect(held).not.toContain(shas[1]);
  expect(new Set(held)).toEqual(new Set(shas.slice(2)));
});

test("ustawienia urządzenia mówią, że plik obrazu czeka na wysłanie, i przestają, gdy wyjdzie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  let online = false;
  watchUploads(server, () => (online ? null : new TypeError("Failed to fetch")));
  await openWork(server.backend, "a");
  await server.link("offline");
  await pick([fileOf(png(640, 480, 5), "szkic.png", "image/png"), fileOf(png(640, 480, 6), "plan.png", "image/png")]);
  await inText(2);
  await until(() => stash().length === 2, "pliki odłożone na urządzeniu");
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await visit("#/ustawienia/urzadzenie");
  await until(() => page().includes("Obrazy czekające na wysłanie"), "wiersz o obrazach");
  expect(page()).toContain("Pliki obrazów wstawionych do tekstów są na razie tylko na tym urządzeniu. Nie czyść danych przeglądarki, dopóki się nie wyślą.");
  // Liczba stoi w tym samym wierszu ustawień co tytuł.
  const title = [...document.querySelectorAll("p")].find((line) => line.textContent === "Obrazy czekające na wysłanie");
  expect(title?.parentElement?.parentElement?.lastElementChild?.textContent).toBe("2");

  online = true;
  await server.link("online");
  await until(() => !page().includes("Obrazy czekające na wysłanie"), "wiersz znika po wysłaniu");
  expect(stash()).toEqual([]);
});

test("serwer odrzuca plik: autor dostaje komunikat, obraz zostaje na urządzeniu i nie jest wysyłany w kółko", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  const { uploads, attempts } = watchUploads(server, () => new BackendError("Plik jest za duży.", 413));
  await openWork(server.backend, "a");
  const bytes = png(640, 480, 3);
  await pick([fileOf(bytes, "plan.png", "image/png")]);
  await inText();
  await until(() => box()?.dataset.state === "refused", "odmowa serwera");
  expect(notice()?.text).toBe("Serwer nie przyjął obrazu „plan.png” (Plik jest za duży.). Obraz jest tylko na tym urządzeniu: w tekście na innych urządzeniach i w złożonym pliku zostanie po nim sam opis.");
  expect(notice()?.sticky).toBe(true);
  expect(said()).toEqual([IMAGE_NOTES.refused, IMAGE_NOTES.undescribed]);
  expect(stash()).toHaveLength(1);
  await act(async () => void (await sendImages()));
  expect(attempts.count).toBe(1);
  expect(uploads).toEqual([]);
});

test("obraz, którego nie da się wczytać, mówi o tym w edytorze i daje spróbować ponownie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", `Rano wyszli.\n\n${mark("mapa portu", MAPA)}\n\nWieczorem wrócili.`));
  await openWork(server.backend, "a");
  await until(() => picture() !== null, "obraz w edytorze");
  expect(picture()?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  expect(picture()?.alt).toBe("mapa portu");
  expect(box().dataset.state).toBe("sent");
  expect(said()).toEqual([]);

  await fire(picture(), "error");
  expect(box().dataset.state).toBe("failed");
  expect(picture()).toBeNull();
  expect(said()).toEqual([IMAGE_NOTES.failed]);
  expect(box().querySelector(".cm-image-note")?.getAttribute("role")).toBe("status");

  await click(button(IMAGE_NOTES.retry, box()));
  await until(() => picture() !== null, "druga próba");
  expect(picture()?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  await fire(picture(), "load");
  expect(box().dataset.state).toBe("sent");
  expect(said()).toEqual([]);
  expect(hasButton(IMAGE_NOTES.retry, box())).toBe(false);
  // Tekst nie zmienił się ani o znak.
  expect(shown()).toBe(`Rano wyszli.\n\n${mark("mapa portu", MAPA)}\n\nWieczorem wrócili.`);
});

test("blok obrazu w edytorze nie ma pionowych marginesów: edytor ich nie mierzy i klik pod obrazem trafiałby w wiersz niżej", () => {
  // jsdom nie liczy układu, więc samego kliku tu nie widać (pilnuje go scena „tekst-obrazy” w przeglądarce).
  // Tu stoi reguła: edytor zna wysokość bloku bez marginesów, więc odstęp nad i pod blokiem musi być paddingiem.
  // `URL` w tym środowisku należy do jsdom, więc ścieżki nie liczy się z `import.meta.url`.
  const styles = readFileSync(path.join(import.meta.dirname, "..", "src", "styles.css"), "utf8");
  const zero = (part: string | undefined) => /^0[a-z%]*$/.test(part ?? "");
  // Klasy widżetów blokowych edytora (`Decoration.widget` z `block: true`); nowy widżet trzeba tu dopisać.
  for (const name of ["cm-image"]) {
    const rules = [...styles.matchAll(new RegExp(`(?:^|\\n)[ \\t]*\\.${name}(?:\\[[^\\]]*\\]|:[\\w-]+)*\\s*\\{([^}]*)\\}`, "g"))].map((rule) => rule[1] ?? "");
    expect(rules.length, `reguła .${name} w styles.css`).toBeGreaterThan(0);
    const vertical = rules.flatMap((body) =>
      [...body.matchAll(/(?:^|[;\s])(margin(?:-(?:top|bottom|block(?:-start|-end)?))?)\s*:\s*([^;]+)/g)].filter(([, property, value]) => {
        const parts = (value ?? "").trim().split(/\s+/);
        // W zapisie skróconym pionowe są pierwsza wartość i trzecia (gdy jej nie ma: znów pierwsza).
        return property === "margin" ? !(zero(parts[0]) && zero(parts[2] ?? parts[0])) : !parts.every(zero);
      }),
    );
    expect(vertical.map(([, property, value]) => `.${name} { ${property}: ${(value ?? "").trim()} }`)).toEqual([]);
  }
});

test("zdjęcie z Dziennika Apple, wstawione przez import zwykłym adresem pliku, widać w tekście i na liście wpisów", async () => {
  const text = `Rano wyszli.\n\n![](/api/blobs/${MAPA})\n\nWieczorem wrócili.`;
  const server = fakeServer();
  server.seed(draft("shelf.set", { shelf: "Podróże", kind: "journal" }), created("a", "Port", text, { shelf: "Podróże", date: "2026-03-03" }));
  await openWork(server.backend, "a");
  await until(() => picture() !== null, "zdjęcie w edytorze");
  expect(picture()?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  // Skrót pliku chowa się tak jak w obrazie wstawionym w Skrybie, a treść zostaje, jaka była.
  expect(host.querySelector(".cm-content")?.textContent).not.toContain(MAPA);
  expect(host.querySelector(".cm-link-id")).not.toBeNull();
  expect(shown()).toBe(text);

  await visit(`#/z/${encodeURIComponent("Podróże")}`);
  await until(() => host.querySelector("main [data-thumb] img") !== null, "ilustracja na liście");
  expect(host.querySelector("main [data-thumb] img")?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  expect(page()).not.toContain("/api/blobs/");
});

test("plik, którego nie da się odczytać albo odłożyć, niczego nie wstawia i mówi dlaczego", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  const { attempts } = watchUploads(server);
  await openWork(server.backend, "a");
  await pick([fileOf("to nie jest obraz", "notatka.pdf", "application/pdf")]);
  await until(() => notice() !== null, "komunikat");
  expect(notice()?.text).toBe("Nie udało się odczytać tego obrazu. Spróbuj zapisać go jako JPEG albo PNG.");
  expect(shown()).toBe("Rano wyszli z portu.");

  // Przeglądarka nie ma gdzie odłożyć pliku: bez kopii na urządzeniu obraz mógłby przepaść przed wysłaniem.
  await act(async () => sync.clearNotice());
  trouble.fullDisk = true;
  await pick([fileOf(png(320, 240, 4), "mapa.png", "image/png")]);
  await until(() => notice() !== null, "komunikat o braku miejsca");
  expect(notice()?.text).toBe("Przeglądarka nie zapisała obrazu na tym urządzeniu (brak miejsca albo tryb prywatny). Obraz nie został wstawiony.");
  expect(shown()).toBe("Rano wyszli z portu.");
  expect(stash()).toEqual([]);
  expect(attempts.count).toBe(0);
  expect(boxes()).toEqual([]);
});

test("duże zdjęcie jest zmniejszane przed wysłaniem, małe nie rośnie, a kilka plików staje w kolejności wyboru", async () => {
  const server = fakeServer();
  server.seed(created("a", "Plaża", "Zdjęcia z plaży."));
  const { uploads } = watchUploads(server);
  await openWork(server.backend, "a");
  await select(3);
  const drawing = png(320, 240, 5);
  await pick([
    fileOf(jpeg(6000, 4000), "plaża.jpeg", "image/jpeg"),
    // Zdjęcie z iPhone'a: przeglądarka je otwiera, ale serwer i czytniki książek takiego pliku nie znają.
    fileOf("zdjęcie 3024x4032", "IMG_0001.HEIC", "image/heic"),
    fileOf(drawing, "rysunek.png", "image/png"),
    fileOf(png(3000, 100, 6), "pasek.png", "image/png"),
    fileOf(jpeg(800, 600), "mały.jpg", "image/jpeg"),
  ]);
  await inText(5);
  await until(() => uploads.length === 5, "wysłanie pięciu obrazów");
  // Dłuższy bok najwyżej 2000 punktów, proporcje zostają; zdjęcie 800 × 600 zostaje przy swoich wymiarach.
  expect(canvases).toEqual([
    { width: 2000, height: 1333 },
    { width: 1500, height: 2000 },
    { width: 2000, height: 67 },
    { width: 800, height: 600 },
  ]);
  expect(uploads.map((upload) => [upload.name, upload.blob.type])).toEqual([
    ["plaża.jpg", "image/jpeg"],
    ["IMG_0001.jpg", "image/jpeg"],
    ["rysunek.png", "image/png"],
    ["pasek.jpg", "image/jpeg"],
    ["mały.jpg", "image/jpeg"],
  ]);
  expect(await bytesOf(uploads[2]?.blob as Blob)).toEqual(drawing);
  // W tekście stoją w tej samej kolejności, każdy własnym akapitem.
  const shas = await Promise.all(uploads.map(async (upload) => shaOf(await bytesOf(upload.blob))));
  expect(shown()).toBe(`Zdjęcia z plaży.\n\n${shas.map((sha) => `![](skryba:obraz/${sha})`).join("\n\n")}\n\n`);
  expect(boxes().map((frame) => frame.dataset.sha)).toEqual(shas);
});

test("przygotowanie dużego zdjęcia widać na ekranie, a aplikacja nie przeładuje się w jego trakcie", async () => {
  const server = fakeServer();
  server.seed(created("a", "Plaża", "Zdjęcia z plaży."));
  await openWork(server.backend, "a");
  let decoded = () => {};
  decoding = new Promise((resolve) => {
    decoded = resolve;
  });
  const busy = () => document.querySelector('[data-testid="image-busy"]');
  await pick([fileOf(jpeg(6000, 4000), "plaża.jpg", "image/jpeg")]);
  expect(isBusy()).toBe(true);
  await until(() => busy() !== null, "napis o przygotowywaniu obrazu");
  expect(busy()?.textContent).toContain("Przygotowuję obraz…");
  expect(busy()?.getAttribute("role")).toBe("status");
  expect(shown()).toBe("Zdjęcia z plaży.");
  await act(async () => decoded());
  await inText();
  await until(() => busy() === null, "koniec przygotowywania");
  // Po wstawieniu w toku jest już tylko niezapisany tekst: zapisany zwalnia aplikację.
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await settled();
  await until(() => !isBusy(), "nic w toku");
});

test("autor wyszedł z tekstu, zanim zdjęcie było gotowe: obraz nie staje w żadnym tekście, a autor się o tym dowiaduje", async () => {
  const server = fakeServer();
  server.seed(created("a", "Plaża", "Zdjęcia z plaży."), created("b", "Góry", "Zdjęcia z gór."));
  await openWork(server.backend, "a");
  let decoded = () => {};
  decoding = new Promise((resolve) => {
    decoded = resolve;
  });
  await pick([fileOf(jpeg(6000, 4000), "plaża.jpg", "image/jpeg"), fileOf(png(40, 30), "muszla.png", "image/png")]);
  await until(() => document.querySelector('[data-testid="image-busy"]') !== null, "napis o przygotowywaniu obrazu");
  await visit("#/w/b");
  await until(() => shown() === "Zdjęcia z gór.", "drugi tekst otwarty");
  await act(async () => decoded());
  await until(() => notice()?.text.includes("Obraz nie został wstawiony") === true, "komunikat o obrazie, który nie trafił do tekstu");
  expect(notice()?.text).toContain("nie jest już otwarty");
  await settled();
  // Ani w tekście, z którego autor wyszedł, ani w tym, do którego przeszedł; drugi plik nie jest już przygotowywany.
  expect(shown()).toBe("Zdjęcia z gór.");
  expect(sync.getState().library.works.a?.text).toBe("Zdjęcia z plaży.");
  expect(sync.getState().library.works.b?.text).toBe("Zdjęcia z gór.");
  expect(boxes()).toHaveLength(0);
  // Pierwszy plik był już gotowy, więc leży na urządzeniu i na serwerze (nic go nie wskazuje); drugiego nikt nie ruszył.
  await until(() => kept().length === 1, "kopia pierwszego pliku");
  expect(stash()).toHaveLength(0);
  await until(() => !isBusy(), "nic w toku");
});

test("w bloku kodu obraz byłby zwykłym tekstem: przycisk mówi dlaczego i nie otwiera wyboru pliku", async () => {
  const server = fakeServer();
  server.seed(created("a", "Kod", "Przykład:\n\n```\nwiersz kodu\n```\n\nKoniec."));
  await openWork(server.backend, "a");
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  await select(shown().indexOf("wiersz") + 3);
  await click(button("Obraz", bar()));
  expect(notice()?.text).toBe("W tym miejscu obraz byłby zwykłym tekstem (tak jest w bloku kodu). Postaw kursor poza kodem i wstaw obraz jeszcze raz.");
  expect(opened).not.toHaveBeenCalled();

  // Poza kodem to samo działanie z menu otwiera wybór pliku; aparat jest w menu tylko na ekranie dotykowym.
  await act(async () => sync.clearNotice());
  await select(shown().length);
  await menu(more(), "Wstaw obraz");
  expect(opened.mock.contexts).toEqual([input("image-file")]);
  expect(notice()).toBeNull();
  await act(async () => void more()?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  expect([...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent?.includes("Wstaw zdjęcie z aparatu"))).toBe(false);
});

test("na telefonie menu wstawia też zdjęcie prosto z aparatu", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query.includes("pointer: coarse"), media: query, addEventListener() {}, removeEventListener() {} }) as never);
  const server = fakeServer();
  server.seed(created("a", "Plaża", "Zdjęcia z plaży."));
  const { uploads } = watchUploads(server);
  await openWork(server.backend, "a");
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  await menu(more(), "Wstaw zdjęcie z aparatu");
  expect(opened.mock.contexts).toEqual([input("image-camera")]);
  expect(input("image-camera").getAttribute("capture")).toBe("environment");
  expect(input("image-camera").multiple).toBe(false);

  await pick([fileOf(jpeg(4032, 3024), "image.jpg", "image/jpeg")], input("image-camera"));
  await inText();
  await until(() => uploads.length === 1, "wysłanie zdjęcia");
  expect(canvases).toEqual([{ width: 2000, height: 1500 }]);
});

test("kasowanie przy obrazie: obraz znika cały albo wcale, a opis poprawia się jak zwykły tekst", async () => {
  const server = fakeServer();
  const image = mark("mapa portu", MAPA);
  const text = `Przed obrazem.\n\n${image}\n\nPo obrazie.`;
  server.seed(created("a", "Port", text));
  await openWork(server.backend, "a");
  const at = text.indexOf(image);
  const end = at + image.length;
  const gone = "Przed obrazem.\n\n\n\nPo obrazie.";
  const undo = () => press("z", { ctrlKey: true });

  // Backspace tuż za obrazem i Delete tuż przed nim zabierają go jednym krokiem; „cofnij” go oddaje.
  await select(end);
  await press("Backspace");
  expect(shown()).toBe(gone);
  expect(cursor()).toBe(at);
  await undo();
  expect(shown()).toBe(text);
  await select(at);
  await press("Delete");
  expect(shown()).toBe(gone);
  await undo();

  // W opisie kasowanie działa zwyczajnie.
  await select(at + 2 + "mapa portu".length);
  await press("Backspace");
  expect(shown()).toBe(text.replace("mapa portu", "mapa port"));
  await undo();

  // Na brzegach opisu klawisz nie wychodzi poza nawias: znacznik się nie psuje.
  await select(at + 2);
  await press("Backspace");
  expect(shown()).toBe(text);
  await select(at + 2 + "mapa portu".length);
  await press("Delete");
  expect(shown()).toBe(text);

  // Kursor między nawiasem opisu a adresem: tu nie ma czego poprawiać, więc znika cały obraz.
  await select(at + 2 + "mapa portu".length + 1);
  await press("Backspace");
  expect(shown()).toBe(gone);
  await undo();

  // Zaznaczenie, które zabrałoby kawałek znacznika, zabiera obraz w całości.
  await select("Przed ".length, at + 2 + "mapa".length);
  await press("Backspace");
  expect(shown()).toBe("Przed \n\nPo obrazie.");
  expect(shown()).not.toContain(MAPA);
  await undo();
  expect(shown()).toBe(text);

  // Zaznaczenie w samym opisie jest zwykłą poprawką.
  await select(at + 2, at + 2 + "mapa ".length);
  await press("Backspace");
  expect(shown()).toBe(text.replace("mapa portu", "portu"));
  expect(boxes()).toHaveLength(1);
});

test("obraz bez opisu znika po jednym Backspace: autor rozmyślił się zaraz po wstawieniu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli z portu."));
  await openWork(server.backend, "a");
  await select(3);
  await pick([fileOf(png(320, 240, 7), "mapa.png", "image/png")]);
  await inText();
  await until(() => boxes().length === 1, "obraz w edytorze");
  await press("Backspace");
  expect(shown()).toBe("Rano wyszli z portu.\n\n\n\n");
  expect(boxes()).toEqual([]);

  // Kursor na samym początku tekstu: obraz staje nad pierwszym akapitem i tak samo znika jednym naciśnięciem.
  await select(0);
  await pick([fileOf(png(320, 240, 8), "plan.png", "image/png")]);
  await inText();
  expect(shown()).toMatch(/^!\[\]\(skryba:obraz\/[0-9a-f]{64}\)\n\nRano wyszli z portu\./);
  expect(cursor()).toBe(2);
  await until(() => boxes().length === 1, "obraz nad tekstem");
  await press("Backspace");
  expect(shown()).toBe("\n\nRano wyszli z portu.\n\n\n\n");
  expect(boxes()).toEqual([]);
});

test("„znajdź i zamień” zmienia opis obrazu, a adresu pliku nie rusza", async () => {
  const server = fakeServer();
  const text = `Port a1 i ${mark("port a1", MAPA)} obok.`;
  server.seed(created("a", "Port", text));
  await openWork(server.backend, "a");
  await menu(more(), "Znajdź i zamień");
  await until(() => host.querySelector(".cm-search") !== null, "pasek wyszukiwania w edytorze");
  const panel = host.querySelector(".cm-search") as HTMLElement;
  const fill = async (name: string, value: string) => {
    const field = panel.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
    await type(field, value);
    await act(async () => void field.dispatchEvent(new Event("change", { bubbles: true })));
  };
  // „a1” jest też w skrócie pliku, trzydzieści dwa razy; „obraz” jest w adresie.
  await fill("search", "a1");
  await fill("replace", "B2");
  await click(button("Zamień wszystkie", panel));
  await fill("search", "obraz");
  await fill("replace", "rysunek");
  await click(button("Zamień wszystkie", panel));
  expect(shown()).toBe(`Port B2 i ${mark("port B2", MAPA)} obok.`);
  expect(boxes().map((frame) => frame.dataset.sha)).toEqual([MAPA]);
});

test("„Całość” książki pokazuje obraz pod akapitem, a gdy pliku nie da się wczytać — opis i ponowienie", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    created("c1", "Port", `Rano ${mark("mapa portu", MAPA)} wyszli.\n\nWieczorem wrócili.`, { shelf: "Latarnia" }),
    created("c2", "Sam obraz", mark("", PORT), { shelf: "Latarnia" }),
  );
  await launch(server.backend, `#/z/${encodeURIComponent("Latarnia")}`);
  await click(button("Całość"));
  await until(() => host.querySelectorAll("article.reading figure.text-image img").length === 2, "obrazy w książce");
  const reading = host.querySelector("article.reading") as HTMLElement;
  const figures = () => [...reading.querySelectorAll<HTMLElement>("figure.text-image")];
  // Znacznik nie trafia do czytanego tekstu; obraz stoi za akapitem, w którym go wpisano.
  expect(reading.textContent).not.toContain("skryba:obraz");
  expect(reading.textContent).toContain("Rano wyszli.");
  expect(figures()[0]?.previousElementSibling?.textContent).toBe("Rano wyszli.");
  expect(figures()[0]?.querySelector("img")?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  expect(figures()[0]?.querySelector("img")?.alt).toBe("mapa portu");
  // Rozdział z samym obrazem nie jest pusty.
  expect(reading.textContent).not.toMatch(/jeszcze pusty|same uwagi/);

  await fire(figures()[0]?.querySelector("img"), "error");
  expect(figures()[0]?.dataset.state).toBe("failed");
  expect(figures()[0]?.textContent).toContain(IMAGE_NOTES.failed);
  expect(figures()[0]?.textContent).toContain("Opis: mapa portu");
  expect(figures()[1]?.dataset.state).toBe("sent");
  await click(button(IMAGE_NOTES.retry, figures()[0]));
  await until(() => figures()[0]?.querySelector("img") != null, "druga próba");
  expect(figures()[0]?.dataset.state).toBe("sent");
});

test("dziennik: wpis z obrazem ma na liście małą ilustrację, a wpis, który jest samym zdjęciem, pokazuje jego opis", async () => {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Podróże", kind: "journal" }),
    created("d1", "Port", `Rano wyszli z portu.\n\n${mark("mapa portu", MAPA)}\n\n${mark("drugi obraz", PORT)}`, { shelf: "Podróże", date: "2026-03-03" }),
    created("d2", "", mark("Szkic latarni ołówkiem", PORT), { shelf: "Podróże", date: "2026-03-02" }),
    created("d3", "Bez obrazu", "Padało cały dzień.", { shelf: "Podróże", date: "2026-03-01" }),
  );
  await launch(server.backend, `#/z/${encodeURIComponent("Podróże")}`);
  await until(() => host.querySelectorAll("main [data-thumb] img").length === 2, "ilustracje na liście");
  const rows = [...host.querySelectorAll<HTMLAnchorElement>('main a[href^="#/w/"]')];
  const thumb = (id: string) => rows.find((row) => row.getAttribute("href") === `#/w/${id}`)?.querySelector<HTMLElement>("[data-thumb]") ?? null;
  // Pierwszy obraz tekstu, z opisem dla czytnika ekranu; tekst bez obrazu nie dostaje nic.
  expect(thumb("d1")?.querySelector("img")?.getAttribute("src")).toBe(`/api/blobs/${MAPA}`);
  expect(thumb("d1")?.querySelector("img")?.alt).toBe("mapa portu");
  expect(thumb("d2")?.querySelector("img")?.getAttribute("src")).toBe(`/api/blobs/${PORT}`);
  expect(thumb("d3")).toBeNull();
  // Znacznika obrazu na liście nie ma: jest początek tekstu albo opis zdjęcia.
  expect(page()).not.toContain("skryba:obraz");
  expect(page()).toContain("Rano wyszli z portu.");
  expect(page()).toContain("Szkic latarni ołówkiem");
  expect(page()).not.toContain("Pusty wpis.");

  // Plik się nie wczytał: wiersz zostaje w tym samym układzie, a w miejscu ilustracji jest znak z opisem.
  await fire(thumb("d1")?.querySelector("img"), "error");
  expect(thumb("d1")?.dataset.thumb).toBe("failed");
  expect(thumb("d1")?.getAttribute("aria-label")).toBe("Nie udało się wczytać ilustracji");
  expect(thumb("d1")?.querySelector("img")).toBeNull();
});

/** Serwer oddaje pliki obrazów: `files` mówi, co ma, reszta kończy się błędem jak przy braku sieci. */
function serveImages(files: Map<string, Uint8Array<ArrayBuffer>>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const sha = String(url).split("/").at(-1) ?? "";
    asked.push(sha);
    const bytes = files.get(sha);
    if (!bytes) throw new TypeError("Failed to fetch");
    return { ok: true, blob: async () => new Blob([bytes]) };
  });
  return asked;
}

const partOf = async (index: number, name: string) => unzipSync(await bytesOf(saved[index]?.data as Blob))[name];
const textPart = async (index: number, name: string) => strFromU8((await partOf(index, name)) as Uint8Array);
const textOf = async (index: number) => strFromU8(await bytesOf(saved[index]?.data as Blob));
/** Zdanie okna o obrazach, bez napisu na przycisku obok. */
const imagesNote = () => {
  const note = dialog().querySelector('[data-testid="compile-images"]');
  return (note?.matches("p") ? note : note?.querySelector("p"))?.textContent?.replace(/\s+/g, " ").trim() ?? null;
};
const frameOf = () => dialog().querySelector("iframe")?.getAttribute("srcdoc") ?? "";

test("okno pobierania: EPUB i Word niosą plik obrazu z opisem, strona HTML ma go w sobie, a Markdown zostaje przy znaczniku", async () => {
  const server = fakeServer();
  const text = `Rano ${mark('mapa "portu"', MAPA)} wyszli.\n\nWieczorem wrócili.`;
  server.seed(created("a", "Port", text));
  const file = png(320, 240, 8);
  const asked = serveImages(new Map([[MAPA, file]]));
  await openWork(server.backend, "a");
  await menu(more(), "Pobierz jako plik");
  await until(() => frameOf().includes("<figure"), "obraz w podglądzie");
  expect(asked).toEqual([MAPA]);
  expect(dialog().textContent).toContain("Podgląd · 4 słowa · 1 obraz");
  expect(imagesNote()).toBeNull();
  // Podgląd pokazuje plik z pamięci, pod adresem na czas otwartego okna.
  expect(frameOf()).toContain(`<p>Rano wyszli.</p>\n<figure class="image"><img src="${made.at(-1)}" alt="mapa „portu”"/></figure>`);
  expect(frameOf()).not.toContain("data:image");

  await click(button("EPUB", dialog()));
  expect(await partOf(0, `OEBPS/images/${MAPA}.png`)).toEqual(file);
  expect(await textPart(0, "OEBPS/s001.xhtml")).toContain(`<figure class="image"><img src="images/${MAPA}.png" alt="mapa „portu”"/></figure>`);
  expect(await textPart(0, "OEBPS/content.opf")).toContain(`<item id="img1" href="images/${MAPA}.png" media-type="image/png"/>`);

  await click(button("Word (DOCX)", dialog()));
  expect(await partOf(1, "word/media/image1.png")).toEqual(file);
  expect(await textPart(1, "word/document.xml")).toContain('descr="mapa „portu”"');
  expect(await textPart(1, "word/_rels/document.xml.rels")).toContain('Target="media/image1.png"');

  await click(button("HTML", dialog()));
  const html = await textOf(2);
  expect(html).toContain('<img src="data:image/png;base64,');
  expect(html).not.toContain("blob:");

  await click(button("Markdown", dialog()));
  expect(await textOf(3)).toBe(`# Port\n\n${text}\n`);
  expect(dialog().textContent).toContain("Plik Markdown nie niesie obrazów: zostaje w nim znacznik obrazu, który rozumie tylko Skryba.");

  // Zamknięte okno oddaje adresy, które wzięło dla podglądu.
  const shownUrl = made.at(-1) as string;
  await click(button(/^(Close|Zamknij)$/, dialog()));
  await until(() => revoked.includes(shownUrl), "zwolnienie adresu podglądu");
});

test("okno pobierania mówi przed pobraniem, że obrazu nie udało się wczytać, a po ponowieniu go wstawia", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", `Rano wyszli.\n\n${mark("mapa portu", MAPA)}\n\n${mark("stary port", PORT)}`));
  const files = new Map<string, Uint8Array<ArrayBuffer>>([[PORT, png(64, 48, 9)]]);
  const asked = serveImages(files);
  await openWork(server.backend, "a");
  await menu(more(), "Pobierz jako plik");
  await until(() => imagesNote()?.startsWith("Nie udało się") === true, "informacja o brakującym obrazie");
  expect(imagesNote()).toBe("Nie udało się wczytać 1 obrazu z 2: w pliku zostanie po nim sam opis, a po obrazie bez opisu nic. Pliki obrazów leżą na serwerze, więc sprawdź połączenie.");
  expect(dialog().textContent).toContain("· 2 obrazy");
  // Podgląd i plik mają w miejscu brakującego obrazu jego opis.
  expect(frameOf()).toContain('<p class="image-alt">mapa portu</p>');
  await click(button("EPUB", dialog()));
  expect(await textPart(0, "OEBPS/s001.xhtml")).toContain('<p class="image-alt">mapa portu</p>');
  expect(await partOf(0, `OEBPS/images/${MAPA}.png`)).toBeUndefined();
  expect(await partOf(0, `OEBPS/images/${PORT}.png`)).toBeDefined();

  // Sieć wróciła: ponowienie pyta tylko o plik, którego brakowało.
  files.set(MAPA, png(320, 240, 8));
  asked.length = 0;
  await click(button("Spróbuj ponownie", dialog()));
  await until(() => imagesNote() === null && frameOf().split("<figure").length === 3, "obraz po ponowieniu");
  expect(asked).toEqual([MAPA]);
  await click(button("EPUB", dialog()));
  expect(await partOf(1, `OEBPS/images/${MAPA}.png`)).toBeDefined();
  expect(await textPart(1, "OEBPS/s001.xhtml")).not.toContain("image-alt");
});

test("okno pobierania czeka z plikami na obrazy, liczy je po polsku i przy wielu pyta, zanim zacznie je pobierać", async () => {
  const server = fakeServer();
  const count = AUTO_IMAGES + 1;
  const shas = Array.from({ length: count }, (_, index) => (index + 16).toString(16).padStart(2, "0").repeat(32));
  server.seed(
    draft("shelf.set", { shelf: "Podróże", kind: "journal" }),
    ...shas.map((sha, index) => created(`d${index}`, "", `Dzień ${index + 1}.\n\n${mark("", sha)}`, { shelf: "Podróże", date: `2026-03-${String(index + 1).padStart(2, "0")}` })),
  );
  // Serwer nie odpowiada od razu: okno ma pokazać, że czeka.
  const waiting: (() => void)[] = [];
  const asked: string[] = [];
  let down = false;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url).split("/").at(-1) ?? "");
    await new Promise<void>((resolve) => waiting.push(resolve));
    if (down) throw new TypeError("Failed to fetch");
    return { ok: true, blob: async () => new Blob([png(32, 24, asked.length)]) };
  });
  const release = () => act(async () => void waiting.splice(0).forEach((go) => go()));
  const drain = async (done: () => boolean, what: string) => {
    for (let round = 0; round < 60 && !done(); round++) {
      await release();
      await wait(20);
    }
    expect(done(), what).toBe(true);
  };
  await launch(server.backend, `#/z/${encodeURIComponent("Podróże")}`);
  await menu(host.querySelector('main button[aria-label="Więcej działań"]'), "Złóż dziennik");
  const until_ = (day: number) => type(dialog().querySelector<HTMLInputElement>("#compile-to"), `2026-03-${String(day).padStart(2, "0")}`);

  // Dużo obrazów: okno najpierw pyta. Nic nie pobiera, a pliki da się pobrać bez nich.
  expect(imagesNote()).toBe(`W tym pliku jest ${count} obrazów. Żeby do niego trafiły, trzeba je najpierw pobrać z serwera; bez tego zostaną po nich same opisy.`);
  expect(hasButton("Wczytaj obrazy", dialog())).toBe(true);
  expect(asked).toEqual([]);
  expect(button("EPUB", dialog()).disabled).toBe(false);

  // Mniej obrazów wczytuje się samo; do tego czasu pliki, które je niosą, czekają.
  await until_(2);
  await until(() => imagesNote()?.startsWith("Wczytuję") === true, "wczytywanie obrazów");
  expect(imagesNote()).toBe("Wczytuję obrazy: 0 z 2… EPUB, Word, druk i HTML poczekają, aż będą wszystkie.");
  expect(dialog().textContent).toContain("· 2 obrazy");
  expect(["EPUB", "Word (DOCX)", "Drukuj / PDF", "HTML", "Markdown"].map((label) => button(label, dialog()).disabled)).toEqual([true, true, true, true, false]);
  await drain(() => imagesNote() === null, "dwa obrazy wczytane");
  expect(button("EPUB", dialog()).disabled).toBe(false);
  expect(frameOf().split("<figure").length).toBe(3);

  for (const [days, label] of [
    [1, "· 1 obraz"],
    [5, "· 5 obrazów"],
    [22, "· 22 obrazy"],
  ] as const) {
    await until_(days);
    await drain(() => imagesNote() === null, `${days}: obrazy wczytane`);
    expect(dialog().textContent).toContain(label);
  }
  // Każdy plik pobrany raz, choć okres zmieniał się kilka razy.
  expect(new Set(asked).size).toBe(asked.length);

  // Powrót do całego dziennika znów pyta; zgoda autora zaczyna pobieranie brakujących plików.
  await until_(count);
  expect(imagesNote()).toContain(`jest ${count} obrazów`);
  down = true;
  await click(button("Wczytaj obrazy", dialog()));
  await drain(() => imagesNote()?.startsWith("Nie udało się") === true, "brakujące obrazy");
  expect(imagesNote()).toContain(`Nie udało się wczytać ${count - 22} obrazów z ${count}: w pliku zostaną po nich same opisy`);
});

test("kopia biblioteki mówi, że obrazy z tekstów zostają na serwerze, a plik tekstu niesie znacznik z opisem", async () => {
  const server = fakeServer();
  const text = `Rano wyszli.\n\n${mark("mapa portu", MAPA)}`;
  server.seed(created("a", "Port", text), created("b", "Molo", `${mark("molo", PORT)}\n\n${mark("ta sama mapa", MAPA)}`));
  await launch(server.backend, "#/ustawienia/biblioteka");
  expect(page()).toContain("obrazy wstawione do tekstów zostają na serwerze");
  await click(button("Pobierz"));
  expect(notice()?.text).toMatch(/^Kopia biblioteki: 2 teksty w pliku skryba-\d{4}-\d{2}-\d{2}\.zip\. 2 obrazy z tekstów zostają na serwerze: w kopii są po nich znaczniki z opisem\.$/);
  const archive = unzipSync(await bytesOf(saved[0]?.data as Blob));
  expect(Object.keys(archive).sort()).toEqual(["Opowiadania/Molo.md", "Opowiadania/Port.md", MANIFEST_NAME].sort());
  expect(strFromU8(archive["Opowiadania/Port.md"] as Uint8Array)).toContain(text);

  // Jeden obraz i pięć: liczebnik po polsku.
  await server.remote(draft("work.revised", { workId: "b", revisionId: "r-b2", baseRevisionId: "r-b", text: "Bez obrazu.", origin: "editor" }));
  await act(async () => sync.clearNotice());
  await click(button("Pobierz"));
  expect(notice()?.text).toContain("1 obraz z tekstów zostaje na serwerze: w kopii jest po nim znacznik z opisem.");
  const five = Array.from({ length: 5 }, (_, index) => mark("", `${index}f`.repeat(32))).join("\n\n");
  await server.remote(draft("work.revised", { workId: "b", revisionId: "r-b3", baseRevisionId: "r-b2", text: five, origin: "editor" }));
  await act(async () => sync.clearNotice());
  await click(button("Pobierz"));
  expect(notice()?.text).toContain("6 obrazów z tekstów zostaje na serwerze: w kopii są po nich znaczniki z opisem.");
});

test("ustawienia mówią w „Prywatności”, że obraz z tekstu nie trafia do Claude", async () => {
  const server = fakeServer();
  server.seed(created("a", "Port", "Rano wyszli."));
  await launch(server.backend, "#/ustawienia/o-projekcie");
  await until(() => page().includes("Obrazy w tekście"), "opis prywatności");
  expect(page()).toContain("Obraz wstawiony do tekstu leży na tym serwerze, a jego kopia na urządzeniu, z którego go wstawiono; do Claude nie trafia nigdy.");
  expect(page()).toContain("bez danych aparatu o miejscu i czasie");
});

test("wersja pokazowa ma własne obrazy: prawdziwe pliki PNG, ilustrację we wpisie dziennika i mapę w opowiadaniu", async () => {
  for (const sha of [DEMO_MAP, DEMO_SKETCH]) {
    const file = demoImage(sha);
    expect(imageInfo(file as Uint8Array)).toEqual({ mime: "image/png", width: 720, height: sha === DEMO_MAP ? 450 : 480 });
    expect((file as Uint8Array).length).toBeLessThan(20_000);
  }
  expect(demoImage(MAPA)).toBeNull();
  const backend = createDemoBackend();
  await launch(backend, `#/z/${encodeURIComponent("Podróże")}`);
  await until(() => host.querySelector("main [data-thumb] img") !== null, "ilustracja wpisu w dzienniku");
  const thumb = host.querySelector<HTMLImageElement>("main [data-thumb] img");
  expect(thumb?.alt).toBe("Szkic z notesu: latarnia na cyplu, dwie łodzie i słońce nisko nad wodą");
  expect(thumb?.getAttribute("src")).toBe(backend.blobUrl(DEMO_SKETCH));
  expect(backend.blobUrl(DEMO_SKETCH)).toMatch(/^(blob:|data:image\/png;base64,)/);

  await visit("#/w/kartograf");
  await until(() => picture() !== null, "mapa w opowiadaniu");
  expect(picture()?.alt).toBe("Mapa kartografa: wyspa z poziomicami, kurs statku i druga wyspa narysowana przerywaną kreską");
  expect(box().dataset.sha).toBe(DEMO_MAP);
});

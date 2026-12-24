import { undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { button, click, created, draft, fakeServer, hasButton, host, key, menu, openWork, select, settled, shown, shutdown, sync, until, view, visit } from "./harness.tsx";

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
  // jsdom nie umie zrobić adresu z własnego pliku; oknu wystarczy jakikolwiek.
  let urls = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:proba-${++urls}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const TEXT = "Pierwszy akapit.\n\nDrugi akapit.";
const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement | undefined;
const status = () => host.querySelector("footer [aria-live]")?.textContent ?? "";
const notice = () => sync.getState().notice?.text ?? "";
const audio = (name = "scena.m4a") => new File(["dźwięk na niby"], name, { type: "audio/mp4" });

/** Autor wybiera gotowe nagranie i każe je przepisać do tekstu; zwraca numer zapisku, który z niego powstał. */
async function dictate(server: ReturnType<typeof fakeServer>, file = audio()): Promise<string> {
  const before = new Set(Object.keys(sync.getState().library.captures));
  await menu(more(), "Dyktuj do tekstu");
  await until(() => dialog() !== undefined, "okno dyktowania");
  const input = dialog()?.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("Brak pola wyboru pliku");
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until(() => dialog()?.querySelector("audio") !== null, "gotowe nagranie");
  await click(button("Przepisz i wstaw w tekst", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");
  await settled();
  const made = Object.keys(server.library().captures).find((id) => !before.has(id));
  if (!made) throw new Error("Nagranie nie stało się zapiskiem");
  return made;
}

test("dyktowanie do tekstu: przepisane nagranie staje w miejscu kursora jako własna wersja, a zapisek jest odłożony do tekstu", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  // Kursor na końcu pierwszego akapitu.
  await select(16);
  await menu(more(), "Dyktuj do tekstu");
  await until(() => dialog() !== undefined, "okno dyktowania");
  // Okno dyktowania ma samo nagranie: bez zakładek tekstu i zdjęcia, z własnym opisem.
  expect(dialog()?.textContent).toContain("Dyktuj do tekstu");
  expect(dialog()?.textContent).toContain("treść stanie w tekście tam, gdzie jest kursor");
  expect(dialog()?.querySelector('[role="tablist"]')?.hasAttribute("hidden")).toBe(true);
  expect(dialog()?.querySelector('[role="tabpanel"][aria-label="Tekst"]')).toBeNull();
  await click(button("Zamknij", dialog()));
  await until(() => dialog() === undefined, "zamknięte okno");

  const captureId = await dictate(server);
  // Zapisek pamięta, do którego tekstu go dyktowano: serwer nie pyta wtedy Claude o zbiór dla niego.
  expect(server.library().captures[captureId]).toMatchObject({ kind: "audio", status: "new", into: "a" });
  expect(status()).toBe("Przepisuję nagranie…");

  // Czekając, autor pisze dalej na końcu tekstu: jego kursor zostaje tam, gdzie pisze.
  await select(TEXT.length);
  await key(" I jeszcze.");
  await server.transcribe(captureId, "Podyktowane zdanie.");
  await until(() => shown().includes("Podyktowane zdanie."), "wstawione nagranie");
  expect(shown()).toBe("Pierwszy akapit.\n\nPodyktowane zdanie.\n\nDrugi akapit. I jeszcze.");
  expect(view()?.state.selection.main.head).toBe(shown().length);
  await settled();

  // Dwie wersje: to, co autor napisał sam, i wstawka z nagrania z własnym źródłem i opisem.
  expect(server.history("a").map((version) => [version.origin, version.note ?? null])).toEqual([
    ["editor", null],
    ["editor", null],
    ["capture", "Wstawiono nagranie"],
  ]);
  expect(server.library().works.a?.text).toBe(shown());
  // Zapisek jest odłożony do tego tekstu, więc nagranie jest jego oryginałem (panel „Źródło”).
  expect(server.library().captures[captureId]).toMatchObject({ status: "filed", workId: "a" });
  await until(() => hasButton("Źródło"), "narzędzie Źródło");
  expect(status()).not.toBe("Przepisuję nagranie…");

  // Komunikat prowadzi do wstawki.
  expect(notice()).toBe("Nagranie przepisane i wstawione w tekst.");
  await click(button("Pokaż"));
  const range = view()?.state.selection.main;
  expect(shown().slice(range?.from, range?.to)).toBe("Podyktowane zdanie.");
});

test("dyktowanie w środku zdania i dwa nagrania w tym samym miejscu: kolejność taka, w jakiej je nagrano", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", "Latarnik schodził."));
  await openWork(server.backend, "a");
  await select(8);
  const first = await dictate(server, audio("pierwsze.m4a"));
  const second = await dictate(server, audio("drugie.m4a"));
  // Drugie przychodzi wcześniej niż pierwsze: i tak staje za nim.
  await server.transcribe(second, "bardzo wolno");
  await until(() => shown().includes("bardzo wolno"), "drugie nagranie");
  expect(shown()).toBe("Latarnik bardzo wolno schodził.");
  await server.transcribe(first, "tego wieczoru");
  await until(() => shown().includes("tego wieczoru"), "pierwsze nagranie");
  expect(shown()).toBe("Latarnik tego wieczoru bardzo wolno schodził.");
  await settled();
  expect(server.library().captures[first]).toMatchObject({ status: "filed", workId: "a" });
  expect(server.library().captures[second]).toMatchObject({ status: "filed", workId: "a" });
});

test("wstawione nagranie jest osobnym krokiem cofania: „cofnij” zdejmuje je, a nie to, co autor napisał obok", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", "Latarnik schodził."));
  await openWork(server.backend, "a");
  await select(8);
  const captureId = await dictate(server);
  // Autor pisze dalej dokładnie tam, gdzie stanie nagranie, a przepisana treść przychodzi zaraz po ostatniej literze.
  await key(" powoli");
  await server.transcribe(captureId, "tego wieczoru");
  await until(() => shown().includes("tego wieczoru"), "wstawione nagranie");
  expect(shown()).toBe("Latarnik tego wieczoru powoli schodził.");
  await act(async () => void undo(view() as EditorView));
  expect(shown()).toBe("Latarnik powoli schodził.");
  await act(async () => void undo(view() as EditorView));
  expect(shown()).toBe("Latarnik schodził.");
});

test("wersja z innego urządzenia, która wymieniła miejsce czekające na nagranie, zostawia je w Zebranych, a pozostałe miejsca zostają", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  // Pierwsze nagranie czeka w środku pierwszego akapitu, drugie w środku drugiego.
  await select(8);
  const first = await dictate(server, audio("pierwsze.m4a"));
  await select(23);
  const second = await dictate(server, audio("drugie.m4a"));
  // Na telefonie autor napisał pierwszy akapit od nowa: miejsca pierwszego nagrania już nie ma.
  await server.remote(draft("work.revised", { workId: "a", revisionId: "r2", baseRevisionId: "r-a", text: "Całkiem inny początek.\n\nDrugi akapit.", origin: "editor" }, "telefon"));
  await until(() => shown().startsWith("Całkiem inny"), "wczytana wersja");
  expect(notice()).toBe("Wczytana wersja zmieniła miejsce, w którym miało stanąć nagranie. Przepisana treść będzie czekać w Zebranych.");
  // Aplikacja dalej czeka na drugie nagranie.
  expect(status()).toBe("Przepisuję nagranie…");

  await server.transcribe(first, "tego wieczoru");
  await server.transcribe(second, "krótki");
  await until(() => shown().includes("krótki"), "drugie nagranie w tekście");
  expect(shown()).toBe("Całkiem inny początek.\n\nDrugi krótki akapit.");
  await settled();
  expect(server.library().works.a?.text).toBe(shown());
  expect(server.library().captures[first]).toMatchObject({ status: "ready", text: "tego wieczoru" });
  expect(server.library().captures[first]?.workId).toBeUndefined();
  expect(server.library().captures[second]).toMatchObject({ status: "filed", workId: "a" });
  expect(status()).not.toBe("Przepisuję nagranie…");
});

test("przepisana treść i wersja z innego urządzenia w tej samej chwili: nagranie staje już w nowej treści i opiera się na niej", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await select(23);
  const captureId = await dictate(server);
  // Obie zmiany dochodzą jednym tchem, więc aplikacja rysuje się raz, z nową wersją i z gotowym zapiskiem naraz.
  await act(async () => {
    server.seed(
      draft("work.revised", { workId: "a", revisionId: "r2", baseRevisionId: "r-a", text: "Całkiem inny początek.\n\nDrugi akapit.", origin: "editor" }, "telefon"),
      draft("capture.transcribed", { captureId, text: "krótki", engine: "Whisper" }, "serwer"),
    );
  });
  await until(() => shown().includes("krótki"), "wstawione nagranie");
  expect(shown()).toBe("Całkiem inny początek.\n\nDrugi krótki akapit.");
  await settled();
  // Jedna linia historii: wersja z telefonu, a na niej wstawka. Bez drugiej wersji z tej samej podstawy.
  expect(server.history("a").map((version) => [version.origin, version.base])).toEqual([
    ["editor", null],
    ["editor", "r-a"],
    ["capture", "r2"],
  ]);
  expect(server.library().works.a?.text).toBe(shown());
  expect(server.library().captures[captureId]).toMatchObject({ status: "filed", workId: "a" });
});

test("wersja z nagraniem, której biblioteka nie przyjęła: wstawka schodzi z tekstu, zapisek zostaje, a następny zapis jest zapisem autora", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", "Latarnik schodził."));
  await openWork(server.backend, "a");
  await select(8);
  const captureId = await dictate(server);
  const real = sync.dispatch.bind(sync);
  const refusal = vi.spyOn(sync, "dispatch").mockImplementation((type, payload) => (type === "work.revised" && (payload as { origin?: string }).origin === "capture" ? "Tej wersji biblioteka nie przyjęła." : real(type, payload)));
  await server.transcribe(captureId, "tego wieczoru");
  await until(() => notice() === "Tej wersji biblioteka nie przyjęła.", "powód odmowy");
  await settled();
  refusal.mockRestore();
  // Tekst jest taki jak przed nagraniem, a zapisek czeka w Zebranych z przepisaną treścią.
  expect(shown()).toBe("Latarnik schodził.");
  expect(server.library().captures[captureId]).toMatchObject({ status: "ready", text: "tego wieczoru" });
  expect(server.library().captures[captureId]?.workId).toBeUndefined();
  // „Cofnij” nie przywraca wstawki, której nie ma w żadnej wersji.
  await act(async () => void undo(view() as EditorView));
  expect(shown()).toBe("Latarnik schodził.");
  // To, co autor napisze potem, idzie do historii jako jego pisanie, bez opisu „Wstawiono nagranie”.
  await key(" powoli");
  await menu(more(), "Zapisz wersję");
  await settled();
  expect(server.library().works.a?.text).toBe("Latarnik powoli schodził.");
  expect(server.history("a").at(-1)).toMatchObject({ origin: "editor", note: undefined });
});

test("nagranie, którego nie udało się przepisać albo które jest puste, zostaje w Zebranych i tekst się nie zmienia", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await select(16);
  const failed = await dictate(server);
  await server.remote(draft("capture.failed", { captureId: failed, error: "Serwer nie dał rady." }, "serwer"));
  await until(() => notice().startsWith("Nagrania nie udało się przepisać"), "komunikat o błędzie");
  expect(notice()).toBe("Nagrania nie udało się przepisać. Czeka w Zebranych: tam spróbujesz ponownie.");
  expect(status()).not.toBe("Przepisuję nagranie…");
  expect(shown()).toBe(TEXT);
  expect(server.library().captures[failed]?.status).toBe("failed");

  const silent = await dictate(server, audio("cisza.m4a"));
  await server.transcribe(silent, "");
  await until(() => notice().startsWith("W nagraniu nie było słów"), "komunikat o pustym nagraniu");
  expect(shown()).toBe(TEXT);
  expect(server.library().captures[silent]?.status).toBe("ready");
});

test("wyjście z tekstu przed przepisaniem: nagranie czeka w Zebranych jak zwykły zapisek", async () => {
  const server = fakeServer({ transcription: true });
  server.seed(created("a", "Scena", TEXT), created("b", "Inny tekst", "Zupełnie inna treść."));
  await openWork(server.backend, "a");
  await select(16);
  const captureId = await dictate(server);
  await visit("#/w/b");
  await until(() => shown() === "Zupełnie inna treść.", "drugi tekst");
  await server.transcribe(captureId, "Podyktowane zdanie.");
  await settled();
  // Ani tekst, z którego autor wyszedł, ani ten, który ma teraz otwarty, nie dostają wstawki.
  expect(shown()).toBe("Zupełnie inna treść.");
  expect(server.library().works.a?.text).toBe(TEXT);
  expect(server.library().captures[captureId]).toMatchObject({ status: "ready", text: "Podyktowane zdanie." });
  expect(server.library().captures[captureId]?.workId).toBeUndefined();
});

test("nagranie, które zostało w Zebranych, pamięta swój tekst: karta go nazywa, a „Dopisz do tekstu” podsuwa go pierwszego", async () => {
  const server = fakeServer({ transcription: true });
  // Drugi tekst jest nowszy: bez pamięci o dyktowaniu to on stałby pierwszy na liście.
  server.seed(created("a", "Scena", TEXT), created("b", "Inny tekst", "Zupełnie inna treść.", {}, "2026-03-02T10:00:00.000Z"));
  await openWork(server.backend, "a");
  await select(16);
  const captureId = await dictate(server);
  await visit("#/w/b");
  await until(() => shown() === "Zupełnie inna treść.", "drugi tekst");
  await server.transcribe(captureId, "Podyktowane zdanie.");
  await settled();

  await visit("#/zebrane");
  const hint = () => host.querySelector('[data-testid="capture-suggestion"]')?.textContent ?? "";
  await until(() => hint() !== "", "karta mówi, dokąd dyktowano");
  expect(hint()).toContain("Podyktowane do tekstu: Scena");
  // Serwer nie proponuje zbioru takiemu nagraniu, więc pierwszym działaniem karty jest dopisanie do tekstu.
  expect(button("Dopisz do tekstu").className).toContain("btn-primary");
  expect(button("Nowy tekst").className).not.toContain("btn-primary");

  // Tekst wyrzucony do kosza na innym urządzeniu przestaje być miejscem, które karta podsuwa; przywrócony wraca.
  await server.remote(draft("work.trashed", { workId: "a" }, "telefon"));
  await until(() => !hint().includes("Podyktowane do tekstu"), "karta bez tekstu z kosza");
  expect(button("Nowy tekst").className).toContain("btn-primary");
  await server.remote(draft("work.untrashed", { workId: "a" }, "telefon"));
  await until(() => hint().includes("Podyktowane do tekstu: Scena"), "karta po przywróceniu tekstu");

  await click(button("Dopisz do tekstu"));
  const rows = () => [...(host.querySelector('input[aria-label="Szukaj tekstu"]')?.closest(".bg-muted")?.querySelectorAll(":scope > ul > li > button") ?? [])].map((row) => row.textContent);
  expect(rows()).toEqual(["Scenatu dyktowano", "Inny tekstOpowiadania"]);
  await click(button(/^Scena/));
  await until(() => shown().includes("Podyktowane zdanie."), "tekst z dopiskiem");
  await settled();
  expect(server.library().works.a?.text).toBe(`${TEXT}\n\nPodyktowane zdanie.\n`);
  expect(server.library().captures[captureId]).toMatchObject({ status: "filed", workId: "a" });
});

test("bez przepisywania na serwerze menu tekstu nie proponuje dyktowania", async () => {
  const server = fakeServer();
  server.seed(created("a", "Scena", TEXT));
  await openWork(server.backend, "a");
  await act(async () => {
    more()?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim() ?? "");
  expect(items.some((item) => item.startsWith("Zapisz wersję"))).toBe(true);
  expect(items.some((item) => item.startsWith("Dyktuj do tekstu"))).toBe(false);
});

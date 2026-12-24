import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { redoNote } from "../src/components/Inbox.tsx";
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
const field = (id: string) => card(id).querySelector("textarea") as HTMLTextAreaElement;
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;

test("gotowy zapisek ze zdjęciem daje się przepisać ponownie: nowa treść staje pod obecną razem z poprawką autora", async () => {
  const server = fakeServer({ claude: true, transcription: true });
  server.seed(
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [photo("a")] }, "telefon"),
    draft("capture.transcribed", { captureId: "k1", text: "Latarnik liczyl stopnie.", engine: "Claude (dawny model)" }, "serwer"),
    draft("capture.added", { captureId: "k2", kind: "photo", text: "", blobs: [photo("b"), photo("c")], split: true }, "telefon"),
    draft("capture.transcribed", { captureId: "k2", text: "Pierwszy wpis z serii.", engine: "Claude (dawny model)" }, "serwer"),
    draft("capture.added", { captureId: "k3", kind: "text", text: "Zwykły zapisek pisany.", blobs: [] }, "telefon"),
    draft("capture.added", { captureId: "k4", kind: "audio", text: "", blobs: [{ sha: SHA("d"), mime: "audio/mp4", size: 10, name: "nagranie.m4a" }] }, "telefon"),
    draft("capture.transcribed", { captureId: "k4", text: "Nagranie o mewach.", engine: "Whisper" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k4") !== null, "karty zapisków");
  await until(() => hasButton("Przepisz ponownie", card("k1")), "serwer powiedział, co umie");
  // Zdjęcie, seria zdjęć i nagranie z gotową treścią mają przycisk. Zapisek pisany nie ma czego przepisywać.
  expect(hasButton("Przepisz ponownie", card("k1"))).toBe(true);
  expect(hasButton("Przepisz ponownie", card("k2"))).toBe(true);
  expect(hasButton("Przepisz ponownie", card("k4"))).toBe(true);
  expect(hasButton("Przepisz ponownie", card("k3"))).toBe(false);
  // Seria, której nikt jeszcze nie podzielił, może się podzielić teraz: pytanie mówi o tym, zanim kartki pójdą.
  await click(button("Przepisz ponownie", card("k2")));
  expect(dialog().textContent).toContain("2 kartki pójdą do Claude jeszcze raz");
  expect(dialog().textContent).toContain("Jeśli Claude znajdzie teraz na kartkach kilka wpisów, dalsze staną się osobnymi zapiskami.");
  await click(button("Anuluj", dialog()));

  // Autor poprawia literówkę i od razu prosi o ponowne przepisanie.
  await type(field("k1"), "Latarnik liczył stopnie.");
  await click(button("Przepisz ponownie", card("k1")));
  expect(dialog().textContent).toContain("Kartka pójdzie do Claude jeszcze raz i przeczyta ją model wybrany teraz w ustawieniach.");
  expect(dialog().textContent).not.toContain("serii");
  expect(dialog().textContent).toContain("Nowa treść stanie pod obecną, więc nic nie zniknie");
  // Samo otwarcie pytania niczego nie zleca, a „Anuluj” je zamyka.
  await click(button("Anuluj", dialog()));
  expect(server.processed).toEqual([]);

  await click(button("Przepisz ponownie", card("k1")));
  await click(button("Przepisz ponownie", dialog()));
  await until(() => server.processed.length === 1, "zlecenie przepisania");
  expect(server.processed).toEqual(["k1"]);
  await settled();
  // Poprawka autora dotarła na serwer przed wynikiem, a zapisek czeka: nie da się go odłożyć w połowie.
  expect(server.library().captures.k1?.text).toBe("Latarnik liczył stopnie.");
  await until(() => card("k1").textContent?.includes("Przepisuję na tekst…") === true, "trwające przepisywanie");
  expect(button(/Nowy tekst/, card("k1")).disabled).toBe(true);
  expect(hasButton("Przepisz ponownie", card("k1"))).toBe(false);

  await server.transcribe("k1", "Latarnik liczył stopnie i mewy.", "Claude (nowy model)");
  await until(() => field("k1").value === "Latarnik liczył stopnie.\n\nLatarnik liczył stopnie i mewy.", `obie treści w polu: ${field("k1").value}`);
  expect(card("k1").textContent).toContain("przepisał Claude (nowy model)");
  expect(button(/Nowy tekst/, card("k1")).disabled).toBe(false);

  // Drugi raz z tym samym wynikiem: nic się nie dubluje.
  await click(button("Przepisz ponownie", card("k1")));
  await click(button("Przepisz ponownie", dialog()));
  await until(() => server.processed.length === 2, "drugie zlecenie");
  await server.transcribe("k1", "Latarnik liczył stopnie i mewy.", "Claude (nowy model)");
  await until(() => hasButton("Przepisz ponownie", card("k1")), "koniec drugiego przepisywania");
  expect(field("k1").value).toBe("Latarnik liczył stopnie.\n\nLatarnik liczył stopnie i mewy.");

  // Nagranie pyta własnymi słowami: nie idzie do Claude jako zdjęcie.
  await click(button("Przepisz ponownie", card("k4")));
  expect(dialog().textContent).toContain("Nagranie zostanie przepisane od nowa.");
  await click(button("Anuluj", dialog()));
});

test("pytanie przed ponownym przepisaniem mówi, co stanie się z serią zdjęć", async () => {
  const pages = (count: number) => Array.from({ length: count }, (_, index) => photo(String.fromCharCode(97 + index)));
  const rest = " Nowa treść stanie pod obecną, więc nic nie zniknie: zostaw lepszą, a drugą usuń. Gdy wynik niczym się nie różni, treść zostaje bez zmian.";
  expect(redoNote({ kind: "photo", blobs: pages(5), split: true }, true)).toBe(`5 kartek pójdzie do Claude jeszcze raz i przeczyta je model wybrany teraz w ustawieniach. Dalsze wpisy tej serii są już osobnymi zapiskami i nie zmienią się: nowa treść dotyczy tylko tego zapisku.${rest}`);
  expect(redoNote({ kind: "photo", blobs: pages(3), from: "seria" }, false)).toBe(`3 kartki pójdą do Claude jeszcze raz i przeczyta je model wybrany teraz w ustawieniach. To wpis wydzielony z serii zdjęć: Claude przeczyta jego kartki jako jeden tekst, razem z tym, co na nich należy do sąsiedniego wpisu.${rest}`);
  expect(redoNote({ kind: "photo", blobs: pages(1), from: "seria" }, false)).toBe(`Kartka pójdzie do Claude jeszcze raz i przeczyta ją model wybrany teraz w ustawieniach. To wpis wydzielony z serii zdjęć: Claude przeczyta jego kartkę jako jeden tekst, razem z tym, co na niej należy do sąsiedniego wpisu.${rest}`);
  expect(redoNote({ kind: "audio", blobs: pages(1) }, false)).toBe(`Nagranie zostanie przepisane od nowa.${rest}`);
  expect(redoNote({ kind: "photo", blobs: pages(1), split: true }, false)).toBe(`Kartka pójdzie do Claude jeszcze raz i przeczyta ją model wybrany teraz w ustawieniach. Jeśli Claude znajdzie teraz na kartce kilka wpisów, dalsze staną się osobnymi zapiskami.${rest}`);

  // Na karcie: seria, z której serwer wydzielił już drugi wpis.
  const server = fakeServer({ claude: true });
  server.seed(
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: pages(2), split: true }, "telefon"),
    draft("capture.transcribed", { captureId: "k1", text: "Pierwszy wpis z serii.", engine: "Claude" }, "serwer"),
    draft("capture.added", { captureId: "k2", kind: "photo", text: "", blobs: [photo("b")], from: "k1" }, "serwer"),
    draft("capture.transcribed", { captureId: "k2", text: "Drugi wpis z serii.", engine: "Claude" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k2") !== null, "karty serii");
  await until(() => hasButton("Przepisz ponownie", card("k1")), "serwer powiedział, co umie");
  await click(button("Przepisz ponownie", card("k1")));
  expect(dialog().textContent).toContain("Dalsze wpisy tej serii są już osobnymi zapiskami i nie zmienią się");
  await click(button("Anuluj", dialog()));
  await click(button("Przepisz ponownie", card("k2")));
  expect(dialog().textContent).toContain("To wpis wydzielony z serii zdjęć");
  await click(button("Anuluj", dialog()));
});

test("bez połączenia „Przepisz ponownie” czeka: przepisuje serwer", async () => {
  const server = fakeServer({ claude: true });
  server.seed(
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [photo("a")] }, "telefon"),
    draft("capture.transcribed", { captureId: "k1", text: "Latarnik liczył stopnie.", engine: "Claude" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null, "karta zapisku");
  await until(() => hasButton("Przepisz ponownie", card("k1")), "serwer powiedział, co umie");
  expect(button("Przepisz ponownie", card("k1")).disabled).toBe(false);
  await server.link("offline");
  await until(() => button("Przepisz ponownie", card("k1")).disabled, "przycisk wyłączony bez połączenia");
});

test("serwer, który czegoś nie umie, nie proponuje ponownego przepisania", async () => {
  // Bez Claude nie ma kto czytać kartek: prośba zamieniłaby gotową kartę w nieudaną. Nagrania ten serwer przepisuje.
  const server = fakeServer({ claude: false, transcription: true });
  server.seed(
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [photo("a")] }, "telefon"),
    draft("capture.transcribed", { captureId: "k1", text: "Kartka przepisana kiedyś.", engine: "Claude" }, "serwer"),
    draft("capture.added", { captureId: "k2", kind: "audio", text: "", blobs: [{ sha: SHA("d"), mime: "audio/mp4", size: 10, name: "nagranie.m4a" }] }, "telefon"),
    draft("capture.transcribed", { captureId: "k2", text: "Nagranie o mewach.", engine: "Whisper" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k2") !== null, "karty zapisków");
  await until(() => hasButton("Przepisz ponownie", card("k2")), "nagranie da się przepisać ponownie");
  expect(hasButton("Przepisz ponownie", card("k1"))).toBe(false);
});

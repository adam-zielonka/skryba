import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { joinedText, redoNote } from "../src/components/Inbox.tsx";
import { button, choose, click, created, draft, fakeServer, hasButton, launch, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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

const NOTES = "# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\n# Miejsca\nKantor.\n";
const where = () => document.querySelector('[aria-label="Gdzie dopisać"]') as HTMLElement;
const textOf = (server: ReturnType<typeof fakeServer>, id: string) => server.library().works[id]?.text;

test("„Dopisz do tekstu” pyta o miejsce: pod nagłówkiem, na początku albo na końcu, a edytor otwiera się na dopisku", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    created("n2", "Bez nagłówków", "Jedno zdanie."),
    created("d1", "", "Wpis bez tytułu.", { shelf: "Dziennik", date: "2026-02-14" }),
    draft("capture.added", { captureId: "k1", kind: "text", text: "Marta, siostra Leny.", blobs: [] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Dworzec o świcie.", blobs: [] }, "telefon", "2026-03-02T11:00:00.000Z"),
    draft("capture.added", { captureId: "k3", kind: "text", text: "Zdanie na koniec.", blobs: [] }, "telefon", "2026-03-02T12:00:00.000Z"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k3") !== null, "karty zapisków");

  // Domyślnie na końcu, tak jak dotąd: jedno naciśnięcie tekstu dopisuje.
  await click(button("Dopisz do tekstu", card("k3")));
  expect(where().textContent).toBe("na końcu tekstu");
  // Wpis dziennika bez tytułu poznaje się po dacie.
  expect(button(/^Bez tytułu/, card("k3")).textContent).toBe("Bez tytułuDziennik · 14 lut 2026");
  await click(button(/^Bez nagłówków/, card("k3")));
  await until(() => view() !== null, "edytor");
  await settled();
  expect(textOf(server, "n2")).toBe("Jedno zdanie.\n\nZdanie na koniec.\n");
  expect(server.library().captures.k3).toMatchObject({ status: "filed", workId: "n2" });
  // Kursor staje na dopisku, a nie tam, gdzie autor ostatnio pisał. Miejsce przyszło w adresie i schodzi
  // z niego, gdy edytor je pokaże: inaczej wracałoby przy każdym odświeżeniu strony i przy „wstecz”.
  expect(view()?.state.selection.main.head).toBe(15);
  expect(location.hash).toBe("#/w/n2");

  // Pod nagłówkiem: tekst rozwija swoje nagłówki, a dopisek staje na końcu tego, co do nagłówka należy.
  await visit("#/zebrane");
  await until(() => card("k1") !== null, "powrót do Zebranych");
  await click(button("Dopisz do tekstu", card("k1")));
  await choose(where(), "pod wybranym nagłówkiem");
  await click(button(/^Bez nagłówków/, card("k1")));
  expect(card("k1").textContent).toContain("Ten tekst nie ma nagłówków.");
  await click(button(/^Notatki do książki/, card("k1")));
  expect([...card("k1").querySelectorAll('ul[aria-label="Nagłówki tekstu Notatki do książki"] button')].map((item) => item.textContent)).toEqual(["Postacie", "Witold", "Miejsca"]);
  await click(button("Postacie", card("k1")));
  await until(() => view() !== null && shown().includes("Marta"), "edytor z dopiskiem");
  await settled();
  expect(textOf(server, "n1")).toBe("# Postacie\nLena.\n\n## Witold\nSprzedał wtorki.\n\nMarta, siostra Leny.\n\n# Miejsca\nKantor.\n");
  expect(shown().slice(view()?.state.selection.main.head ?? 0).startsWith("Marta, siostra Leny.")).toBe(true);
  expect(server.library().captures.k1).toMatchObject({ status: "filed", workId: "n1" });

  // Wybór miejsca zostaje na urządzeniu do następnego razu; początek tekstu dopisuje jednym naciśnięciem.
  await visit("#/zebrane");
  await until(() => card("k2") !== null, "powrót do Zebranych");
  await click(button("Dopisz do tekstu", card("k2")));
  expect(where().textContent).toBe("pod wybranym nagłówkiem");
  await choose(where(), "na początku tekstu");
  await click(button(/^Notatki do książki/, card("k2")));
  await until(() => view() !== null && shown().startsWith("Dworzec"), "edytor z dopiskiem na początku");
  await settled();
  expect(textOf(server, "n1")?.startsWith("Dworzec o świcie.\n\n# Postacie\nLena.")).toBe(true);
  // Każdy dopisek to osobna wersja tekstu z opisem, skąd przyszła.
  expect(server.posted.filter((event) => event.type === "work.revised").map((event) => (event.payload as { note?: string }).note)).toEqual(["Dopisano zapisek (tekst)", "Dopisano zapisek (tekst)", "Dopisano zapisek (tekst)"]);
});

const check = (id: string) => card(id).querySelector('[role="checkbox"]') as HTMLElement;
const bar = () => document.querySelector('[role="toolbar"][aria-label="Zaznaczone zapiski"]') as HTMLElement | null;

test("kilka zapisków naraz: jeden tekst z zaznaczonych, w kolejności łapania, ze wszystkimi oryginałami", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    draft("capture.added", { captureId: "k1", kind: "text", text: "Pierwsza myśl.", blobs: [] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.added", { captureId: "k2", kind: "photo", text: "", blobs: [photo("a")] }, "telefon", "2026-03-02T11:00:00.000Z"),
    draft("capture.transcribed", { captureId: "k2", text: "Druga, z kartki.", engine: "Claude" }, "serwer"),
    draft("capture.added", { captureId: "k3", kind: "audio", text: "", blobs: [{ sha: SHA("c"), mime: "audio/mp4", size: 10, name: "nagranie.m4a" }] }, "telefon", "2026-03-02T12:00:00.000Z"),
    // Kartka, z której nic nie dało się przepisać: zapisek gotowy, ale bez treści.
    draft("capture.added", { captureId: "k4", kind: "photo", text: "", blobs: [photo("b")] }, "telefon", "2026-03-02T13:00:00.000Z"),
    draft("capture.transcribed", { captureId: "k4", text: "", engine: "Claude" }, "serwer"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k4") !== null, "karty zapisków");
  expect(bar()).toBeNull();
  expect(card("k1").querySelector('[role="checkbox"]')).toBeNull();

  await click(button("Zaznacz"));
  expect(bar()?.textContent).toContain("Zaznaczono: 0");
  expect(button("Nowy tekst", bar() as HTMLElement).disabled).toBe(true);
  // Zapisek, który czeka na przepisanie, nie staje się tekstem: pasek mówi, co zrobić.
  await click(check("k2"));
  await click(check("k3"));
  expect(bar()?.textContent).toContain("Zaznaczono: 2");
  expect(bar()?.querySelector('[data-testid="bulk-waiting"]')?.textContent).toBe("Jeden z zaznaczonych zapisków nie ma jeszcze treści albo czeka na przepisanie. Odznacz go, żeby odłożyć pozostały.");
  expect(button("Nowy tekst", bar() as HTMLElement).disabled).toBe(true);
  await click(check("k3"));
  await click(check("k1"));
  expect(bar()?.querySelector('[data-testid="bulk-waiting"]')).toBeNull();

  // Pusty zapisek dostaje treść w polu karty: pasek wie o tym od razu, zanim autor wyjdzie z pola.
  await click(check("k4"));
  expect(bar()?.querySelector('[data-testid="bulk-waiting"]')).not.toBeNull();
  expect(button("Nowy tekst", bar() as HTMLElement).disabled).toBe(true);
  await type(field("k4"), "Trzecia, dopisana z pamięci.");
  expect(bar()?.querySelector('[data-testid="bulk-waiting"]')).toBeNull();
  expect(button("Nowy tekst", bar() as HTMLElement).disabled).toBe(false);
  await click(check("k4"));

  // Sam zapisek pisany nie ma zdjęcia ani nagrania, więc okno nie obiecuje oryginału.
  await click(check("k2"));
  await click(button("Nowy tekst", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Nowy tekst z 1 zapisku");
  expect(dialog().textContent).not.toContain("oryginałem tekstu");
  await click(button("Anuluj", dialog()));
  await click(check("k2"));

  // Poprawka wpisana w polu karty tuż przed działaniem wchodzi do tekstu.
  await type(field("k1"), "Pierwsza myśl, poprawiona.");
  await click(button("Nowy tekst", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Nowy tekst z 2 zapisków");
  expect(dialog().textContent).toContain("Ich zdjęcia i nagrania zostają oryginałem tekstu.");
  expect(dialog().querySelector('[data-testid="bulk-preview"]')?.textContent).toBe("Pierwsza myśl, poprawiona. Druga, z kartki.");
  await type(dialog().querySelector('input[placeholder="Można nadać później"]'), "Dwie myśli");
  await click(button("Utwórz tekst", dialog()));
  await until(() => view() !== null, "edytor nowego tekstu");
  await settled();
  const made = Object.values(server.library().works).find((work) => work.title === "Dwie myśli");
  expect(made?.text).toBe("Pierwsza myśl, poprawiona.\n\nDruga, z kartki.");
  expect(server.library().captures.k1).toMatchObject({ status: "filed", workId: made?.id, text: "Pierwsza myśl, poprawiona." });
  expect(server.library().captures.k2).toMatchObject({ status: "filed", workId: made?.id });
  expect(server.library().captures.k3?.status).toBe("new");
  expect(server.posted.find((event) => event.type === "work.created" && (event.payload as { title?: string }).title === "Dwie myśli")?.payload).toMatchObject({ origin: "capture", note: "Z 2 zapisków" });
});

test("kilka zapisków naraz: dopisanie do tekstu w wybranym miejscu i odrzucenie z jednym „Cofnij”", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    draft("capture.added", { captureId: "k1", kind: "text", text: "Pierwsza myśl.", blobs: [] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Druga myśl.", blobs: [] }, "telefon", "2026-03-02T11:00:00.000Z"),
    draft("capture.added", { captureId: "k3", kind: "text", text: "Trzecia myśl.", blobs: [] }, "telefon", "2026-03-02T12:00:00.000Z"),
    draft("capture.added", { captureId: "k4", kind: "text", text: "Czwarta myśl.", blobs: [] }, "telefon", "2026-03-02T13:00:00.000Z"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k4") !== null, "karty zapisków");
  await click(button("Zaznacz"));
  await click(button("Zaznacz wszystkie (4)", bar() as HTMLElement));
  expect(bar()?.textContent).toContain("Zaznaczono: 4");
  expect(hasButton("Odznacz wszystkie", bar() as HTMLElement)).toBe(true);
  await click(check("k1"));
  await click(check("k2"));

  // Odrzucenie dwóch zapisków i jedno „Cofnij”, które oddaje oba.
  await click(button("Odrzuć", bar() as HTMLElement));
  await until(() => card("k3") === null && card("k4") === null, "odrzucone karty znikają");
  expect(bar()).toBeNull();
  await click(button("Cofnij"));
  await until(() => card("k3") !== null && card("k4") !== null, "zapiski wracają");
  await settled();
  expect(server.library().captures.k3?.status).toBe("ready");

  // Dopisanie dwóch pod nagłówkiem: jedna wersja tekstu, oba zapiski odłożone do niego.
  await click(button("Zaznacz"));
  await click(check("k4"));
  await click(check("k3"));
  await click(button("Dopisz do tekstu", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Dopisz 2 zapiski do tekstu");
  await choose(dialog().querySelector('[aria-label="Gdzie dopisać"]'), "pod wybranym nagłówkiem");
  await click(button(/^Notatki do książki/, dialog()));
  await click(button("Miejsca", dialog()));
  await until(() => view() !== null && shown().includes("Czwarta"), "edytor z dopiskami");
  await settled();
  expect(textOf(server, "n1")).toBe(`${NOTES}\nTrzecia myśl.\n\nCzwarta myśl.\n`);
  expect(server.library().captures.k3).toMatchObject({ status: "filed", workId: "n1" });
  expect(server.library().captures.k4).toMatchObject({ status: "filed", workId: "n1" });
  expect(server.posted.filter((event) => event.type === "work.revised").map((event) => (event.payload as { note?: string }).note)).toEqual(["Dopisano 2 zapiski"]);
  expect(server.library().captures.k1?.status).toBe("ready");
});

test("kartki z jednej chwili stają w tekście w kolejności, w jakiej weszły do biblioteki", async () => {
  const server = fakeServer();
  const moment = "2026-03-02T10:00:00.000Z";
  // Zdjęcia jednej sesji i wpisy wydzielone z jednej serii niosą tę samą chwilę. Identyfikatory są losowe:
  // tutaj ułożone odwrotnie, żeby porządek według nich dał strony od końca.
  server.seed(
    draft("capture.added", { captureId: "kc", kind: "text", text: "Strona pierwsza.", blobs: [] }, "telefon", moment),
    draft("capture.added", { captureId: "kb", kind: "text", text: "Strona druga.", blobs: [] }, "telefon", moment),
    draft("capture.added", { captureId: "ka", kind: "text", text: "Strona trzecia.", blobs: [] }, "telefon", moment),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("ka") !== null && card("kc") !== null, "karty zapisków");
  await click(button("Zaznacz"));
  // Kolejność zaznaczania nie ma znaczenia: liczy się kolejność łapania.
  await click(check("ka"));
  await click(check("kc"));
  await click(check("kb"));
  await click(button("Nowy tekst", bar() as HTMLElement));
  expect(dialog().querySelector('[data-testid="bulk-preview"]')?.textContent).toBe("Strona pierwsza. Strona druga. Strona trzecia.");
  await click(button("Utwórz tekst", dialog()));
  await until(() => view() !== null, "edytor nowego tekstu");
  await settled();
  expect(shown()).toBe("Strona pierwsza.\n\nStrona druga.\n\nStrona trzecia.");
});

test("okno działania na kilku zapiskach czyta je na bieżąco: późna propozycja, zapisek odłożony gdzie indziej i ponowne przepisywanie", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    created("d1", "", "Dawny wpis.", { shelf: "Dziennik", date: "2026-02-14" }),
    draft("shelf.set", { shelf: "Dziennik", kind: "journal" }),
    draft("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [photo("a")] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.transcribed", { captureId: "k1", text: "Pierwsza kartka.", engine: "Claude" }, "serwer"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Druga myśl.", blobs: [] }, "telefon", "2026-03-02T11:00:00.000Z"),
    draft("capture.added", { captureId: "k3", kind: "text", text: "Trzecia myśl.", blobs: [] }, "telefon", "2026-03-02T12:00:00.000Z"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k3") !== null, "karty zapisków");
  await click(button("Zaznacz"));
  await click(button("Zaznacz wszystkie (3)", bar() as HTMLElement));
  await click(button("Nowy tekst", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Nowy tekst z 3 zapisków");
  const form = () => dialog().querySelector("form") as HTMLFormElement;
  const seen = () => [form().querySelector("input")?.value, form().querySelector('[role="combobox"]')?.textContent?.trim(), form().querySelector<HTMLInputElement>('input[type="date"]')?.value ?? null];
  expect(seen()).toEqual(["", "Opowiadania", null]);

  // Propozycja zbioru i daty z kartki dochodzi chwilę po przepisanej treści, już przy otwartym oknie. Tytuł,
  // który Claude dał jednej kartce, nie nazywa całości.
  await server.remote(draft("capture.suggested", { captureId: "k1", shelf: "Dziennik", title: "Kartka z podróży", date: "2026-02-20", time: "07:15", reason: "Wpis z datą." }, "serwer"));
  await until(() => seen()[1] === "Dziennik", "propozycja w formularzu");
  expect(seen()).toEqual(["", "Dziennik", "2026-02-20"]);

  // Drugi zapisek trafia do tekstu na innym urządzeniu: wypada z okna, zamiast wejść do tekstu drugi raz.
  await server.remote(draft("capture.filed", { captureId: "k2", workId: "n1" }, "telefon"));
  await until(() => dialog().querySelector('[data-testid="bulk-gone"]') !== null, "wiadomość o zapisku, który odszedł");
  expect(dialog().querySelector('[data-testid="bulk-gone"]')?.textContent).toBe("Bez 1 zapisku: w tym czasie trafił do tekstu albo do kosza na innym urządzeniu.");
  expect(dialog().textContent).toContain("Nowy tekst z 2 zapisków");
  expect(dialog().querySelector('[data-testid="bulk-preview"]')?.textContent).toBe("Pierwsza kartka. Trzecia myśl.");

  // Kartka idzie do ponownego przepisania (z drugiego urządzenia): formularz chowa się z tym, co autor wpisał.
  await type(form().querySelector("input"), "Dwie kartki z drogi");
  await server.remote(draft("capture.processing", { captureId: "k1" }, "serwer"));
  await until(() => dialog().querySelector('[data-testid="bulk-held"]') !== null, "wiadomość o przepisywaniu");
  expect(dialog().querySelector('[data-testid="bulk-held"]')?.textContent).toBe("Jeden z zapisków jest znowu przepisywany albo stracił treść. Formularz wróci, gdy treść będzie gotowa.");
  expect(form().closest("[hidden]")).not.toBeNull();
  expect(Object.keys(server.library().works)).toEqual(["n1", "d1"]);

  await server.transcribe("k1", "Dopisek z drugiego czytania.");
  await until(() => dialog().querySelector('[data-testid="bulk-held"]') === null, "formularz po przepisaniu");
  expect(form().closest("[hidden]")).toBeNull();
  expect(seen()).toEqual(["Dwie kartki z drogi", "Dziennik", "2026-02-20"]);
  expect(dialog().querySelector('[data-testid="bulk-preview"]')?.textContent).toBe("Pierwsza kartka. Dopisek z drugiego czytania. Trzecia myśl.");
  await click(button("Utwórz tekst", dialog()));
  await until(() => view() !== null, "edytor nowego tekstu");
  await settled();
  const made = Object.values(server.library().works).find((work) => work.title === "Dwie kartki z drogi");
  expect([made?.shelf, made?.date, made?.time]).toEqual(["Dziennik", "2026-02-20", "07:15"]);
  expect(made?.text).toBe("Pierwsza kartka.\n\nDopisek z drugiego czytania.\n\nTrzecia myśl.");
  expect(server.library().captures.k1).toMatchObject({ status: "filed", workId: made?.id });
  expect(server.library().captures.k3).toMatchObject({ status: "filed", workId: made?.id });
  // Zapisek odłożony na drugim urządzeniu został przy swoim tekście.
  expect(server.library().captures.k2).toMatchObject({ status: "filed", workId: "n1" });
});

test("okno działania na kilku zapiskach zamyka się, gdy wszystkie zaznaczone odeszły na innym urządzeniu", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    draft("capture.added", { captureId: "k1", kind: "text", text: "Pierwsza myśl.", blobs: [] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Druga myśl.", blobs: [] }, "telefon", "2026-03-02T11:00:00.000Z"),
    draft("capture.added", { captureId: "k3", kind: "text", text: "Trzecia myśl.", blobs: [] }, "telefon", "2026-03-02T12:00:00.000Z"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k3") !== null, "karty zapisków");
  await click(button("Zaznacz"));
  await click(check("k1"));
  await click(check("k2"));
  await click(button("Dopisz do tekstu", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Dopisz 2 zapiski do tekstu");
  await server.remote(draft("capture.discarded", { captureId: "k1" }, "telefon"));
  await server.remote(draft("capture.filed", { captureId: "k2", workId: "n1" }, "telefon"));
  await until(() => document.querySelector('[role="dialog"]') === null, "zamknięte okno");
  expect(sync.getState().notice?.text).toBe("Zaznaczone zapiski zostały w tym czasie odłożone albo odrzucone na innym urządzeniu.");
  // Nic nie zostało dopisane, a zapisek, którego nikt nie ruszył, dalej czeka.
  expect(textOf(server, "n1")).toBe(NOTES);
  expect(server.posted.some((event) => event.type === "work.revised")).toBe(false);
  expect(card("k3")).not.toBeNull();
});

test("okno działania na kilku zapiskach zamyka się z komunikatem także wtedy, gdy Zebrane zostają puste", async () => {
  const server = fakeServer();
  server.seed(
    created("n1", "Notatki do książki", NOTES),
    draft("capture.added", { captureId: "k1", kind: "text", text: "Pierwsza myśl.", blobs: [] }, "telefon", "2026-03-02T10:00:00.000Z"),
    draft("capture.added", { captureId: "k2", kind: "text", text: "Druga myśl.", blobs: [] }, "telefon", "2026-03-02T11:00:00.000Z"),
  );
  await launch(server.backend, "#/zebrane");
  await until(() => card("k1") !== null && card("k2") !== null, "karty zapisków");
  await click(button("Zaznacz"));
  await click(check("k1"));
  await click(check("k2"));
  await click(button("Nowy tekst", bar() as HTMLElement));
  expect(dialog().textContent).toContain("Nowy tekst z 2 zapisków");
  // Oba zapiski, czyli wszystko, co było w Zebranych, odchodzą na innym urządzeniu: lista robi się pusta.
  await server.remote(draft("capture.discarded", { captureId: "k1" }, "telefon"));
  await server.remote(draft("capture.filed", { captureId: "k2", workId: "n1" }, "telefon"));
  await until(() => document.querySelector('[role="dialog"]') === null, "zamknięte okno");
  expect(sync.getState().notice?.text).toBe("Zaznaczone zapiski zostały w tym czasie odłożone albo odrzucone na innym urządzeniu.");
  expect(document.body.textContent).toContain("Nic tu nie czeka");
  expect(bar()).toBeNull();
  // Nic nowego nie powstało.
  expect(Object.keys(server.library().works)).toEqual(["n1"]);
  expect(server.posted.some((event) => event.type === "work.created")).toBe(false);
});

test("treść kilku zapisków łączy się akapitami, bez pustych", () => {
  expect(joinedText([{ text: "  Pierwszy.\n" }, { text: "   " }, { text: "Drugi.\n\nZ dwoma akapitami." }])).toBe("Pierwszy.\n\nDrugi.\n\nZ dwoma akapitami.");
  expect(joinedText([])).toBe("");
});

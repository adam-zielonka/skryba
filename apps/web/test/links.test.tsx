import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Library, countWords, libraryFiles, linkingWorks, markupOf } from "@skryba/core";
import { ImportRun, readFiles, zip } from "../src/lib/files.ts";
import { button, click, created, draft, fakeServer, hasButton, host, launch, menu, openWork, page, select, settled, shown, shutdown, sync, type, until, view, visit } from "./harness.tsx";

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
});

const link = (text: string, id: string) => `[${text}](skryba:tekst/${id})`;
const LINKED = `Zobacz ${link("mapę portu", "b")} i ${link("stary szkic", "c")}, a potem ${link("nic", "brak")}. W kodzie \`${link("kod", "b")}\` nic.`;

const more = () => host.querySelector('header button[aria-label="Więcej działań"]');
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) as HTMLElement;
const dialogs = () => document.querySelectorAll('[role="dialog"]').length;
const bar = () => host.querySelector('[role="toolbar"][aria-label="Formatowanie"]') as HTMLElement;
const counts = () => host.querySelector('[data-testid="counts"]')?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const notice = () => sync.getState().notice?.text ?? "";
const cursor = () => view()?.state.selection.main.head ?? -1;
/** Odnośniki w edytorze: tekst i to, czy da się nim przejść. */
const marks = () => [...host.querySelectorAll<HTMLElement>(".cm-link")].map((mark) => [mark.textContent, mark.classList.contains("cm-link-bad") ? "źle" : "dobrze"]);
const openers = () => [...host.querySelectorAll<HTMLElement>(".cm-link-open")].map((opener) => opener.getAttribute("aria-label"));
const badges = () => [...host.querySelectorAll(".cm-fn-badge")].map((badge) => badge.textContent);
/** Teksty w oknie wyboru: tytuł ze zbiorem, w kolejności z ekranu. */
const offered = () => [...document.querySelectorAll("[cmdk-item]")].map((item) => item.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim());
const pick = (title: string) => click([...document.querySelectorAll("[cmdk-item]")].find((item) => item.querySelector("p")?.textContent?.startsWith(title)) as Element);
const backlinks = () => dialog().querySelector('[data-testid="backlinks"]') as HTMLElement;
const altEnter = () =>
  act(async () => {
    view()?.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true, cancelable: true }));
  });
const save = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));

function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
const textOf = async (index: number) => strFromU8(await bytesOf(saved[index]?.data as Blob));
const partOf = async (index: number, name: string) => strFromU8(unzipSync(await bytesOf(saved[index]?.data as Blob))[name] as Uint8Array);

/** Biblioteka z tekstem, który prowadzi do drugiego, do tekstu w koszu i donikąd. */
async function open(text = LINKED) {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", text), created("b", "Mapa portu", "Port ma dwa baseny."), created("c", "Szkic", "Stary szkic."), draft("work.trashed", { workId: "c" }));
  await openWork(server.backend, "a");
  return server;
}

test("edytor pokazuje odnośnik do tekstu: przycisk przejścia z dzisiejszym tytułem, a odnośnik donikąd słowami", async () => {
  await open();
  expect(marks()).toEqual([
    ["mapę portu", "dobrze"],
    ["stary szkic", "źle"],
    ["nic", "źle"],
  ]);
  // Przycisk mówi, dokąd prowadzi: tekst odnośnika bywa inny niż tytuł.
  expect(openers()).toEqual(["Otwórz tekst: Mapa portu"]);
  expect(badges()).toEqual(["tekst jest w koszu", "nie ma takiego tekstu"]);
  // Odnośnik w kodzie jest zwykłym tekstem: bez wyróżnienia i bez przycisku.
  expect(host.querySelectorAll(".cm-link-address")).toHaveLength(3);
  // Identyfikator w adresie zastępuje na ekranie wielokropek; w treści zostaje cały.
  expect([...host.querySelectorAll(".cm-link-address")].map((address) => address.textContent)).toEqual(["](skryba:tekst/…)", "](skryba:tekst/…)", "](skryba:tekst/…)"]);
  expect(view()?.contentDOM.textContent).toContain("`[kod](skryba:tekst/b)`");
  expect(shown()).toBe(LINKED);
  // Stopka liczy wszystko, co autor napisał, razem z adresami.
  expect(counts()).toMatch(new RegExp(`^${countWords(LINKED)} słów · `));
});

test("przejście odnośnikiem: przyciskiem za odnośnikiem i z klawiatury", async () => {
  await open();
  await click(host.querySelector(".cm-link-open") as Element);
  await until(() => shown() === "Port ma dwa baseny.", "tekst, do którego prowadzi odnośnik");
  expect(location.hash).toBe("#/w/b");

  await visit("#/w/a");
  await until(() => shown() === LINKED, "powrót do tekstu z odnośnikami");
  // Kursor w tekście odnośnika i Alt+Enter: to samo co przycisk. Także z kursorem w adresie.
  await select(LINKED.indexOf("mapę") + 2);
  await altEnter();
  await until(() => shown() === "Port ma dwa baseny.", "przejście z klawiatury");
  await visit("#/w/a");
  await until(() => shown() === LINKED, "powrót do tekstu z odnośnikami");
  await select(LINKED.indexOf("skryba:") + 3);
  await altEnter();
  await until(() => shown() === "Port ma dwa baseny.", "przejście z adresu odnośnika");
});

test("odnośnik do tekstu w koszu i do tekstu, którego nie ma, mówi, co się stało, zamiast niczego nie otworzyć", async () => {
  await open();
  await select(LINKED.indexOf("stary") + 2);
  await altEnter();
  expect(notice()).toBe("„Szkic” jest w koszu. Po przywróceniu odnośnik znów będzie do niego prowadził.");
  expect(location.hash).toBe("#/w/a");
  // Komunikat prowadzi do kosza, w którym tekst da się przywrócić.
  await click(button("Otwórz kosz"));
  await until(() => location.hash === "#/ustawienia/kosz", "kosz w ustawieniach");
  await visit("#/w/a");
  await until(() => shown() === LINKED, "powrót do tekstu z odnośnikami");

  await select(LINKED.indexOf("nic]") + 1);
  await altEnter();
  expect(notice()).toBe("Tego tekstu nie ma już w bibliotece: odnośnik prowadzi donikąd.");
  expect(location.hash).toBe("#/w/a");
  // Poza odnośnikiem Alt+Enter niczego nie otwiera i niczego nie zmienia.
  await select(2);
  await altEnter();
  expect(location.hash).toBe("#/w/a");
  expect(shown()).toBe(LINKED);
});

test("odnośnik w edytorze nadąża za biblioteką: kosz, powrót z kosza i nowy tytuł widać bez ruszania tekstu", async () => {
  const server = await open(`Zobacz ${link("mapę portu", "b")}.`);
  expect(openers()).toEqual(["Otwórz tekst: Mapa portu"]);
  await server.remote(draft("work.trashed", { workId: "b" }, "telefon"));
  await until(() => badges().length === 1, "napis o tekście w koszu");
  expect(badges()).toEqual(["tekst jest w koszu"]);
  expect(openers()).toEqual([]);
  expect(marks()).toEqual([["mapę portu", "źle"]]);

  await server.remote(draft("work.untrashed", { workId: "b" }, "telefon"));
  await until(() => openers().length === 1, "przycisk przejścia po powrocie tekstu z kosza");
  expect(badges()).toEqual([]);

  // Zmiana tytułu niczego nie psuje: odnośnik trzyma identyfikator, a przycisk podaje nowy tytuł.
  await server.remote(draft("work.updated", { workId: "b", title: "Port o świcie" }, "telefon"));
  await until(() => openers()[0] === "Otwórz tekst: Port o świcie", "nowy tytuł na przycisku");
  expect(shown()).toBe(`Zobacz ${link("mapę portu", "b")}.`);
  await click(host.querySelector(".cm-link-open") as Element);
  await until(() => shown() === "Port ma dwa baseny.", "tekst pod nowym tytułem");
});

test("„Wstaw odnośnik do tekstu”: ostatnio zmieniane teksty i wybór po tytule, także bez polskich znaków", async () => {
  const server = fakeServer();
  server.seed(
    created("a", "Latarnia", "Latarnik liczył fale.", {}, "2026-03-01T10:00:00.000Z"),
    created("b", "Mapa portu", "Port ma dwa baseny.", {}, "2026-03-02T10:00:00.000Z"),
    created("c", "Żuraw nad basenem", "Żuraw stał %% sprawdzić nazwę %% bez ruchu.", { shelf: "Szkice" }, "2026-03-03T10:00:00.000Z"),
    created("d", "Stary szkic", "Do kosza.", {}, "2026-03-04T10:00:00.000Z"),
    draft("work.trashed", { workId: "d" }),
  );
  await openWork(server.backend, "a");
  await select(8);
  await click(button("Odnośnik do tekstu", bar()));
  expect(dialog().textContent).toContain("Wstaw odnośnik do tekstu");
  // Bez wpisanych liter: teksty ostatnio zmieniane, bez tego, w którym autor pisze, i bez kosza.
  expect(dialog().textContent).toContain("Ostatnio zmieniane");
  expect(offered()).toEqual(["Żuraw nad basenem · Szkice", "Mapa portu · Opowiadania"]);
  // Pod tytułem początek tekstu, bez uwag na marginesie.
  expect(dialog().textContent).toContain("Żuraw stał bez ruchu.");

  // Tytuł da się wpisać bez polskich znaków i od środka.
  await type(dialog().querySelector("[cmdk-input]"), "zuraw");
  expect(offered()).toEqual(["Żuraw nad basenem · Szkice"]);
  await type(dialog().querySelector("[cmdk-input]"), "port");
  expect(offered()).toEqual(["Mapa portu · Opowiadania"]);
  await type(dialog().querySelector("[cmdk-input]"), "szkic");
  expect(offered()).toEqual([]);
  expect(dialog().textContent).toContain("Żaden tytuł nie pasuje do „szkic”.");

  await type(dialog().querySelector("[cmdk-input]"), "ZURAW");
  expect(offered()).toEqual(["Żuraw nad basenem · Szkice"]);
});

test("wybrany tekst staje się odnośnikiem: z tytułem albo z zaznaczonymi słowami, a pisanie wraca do tekstu", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."), created("b", "Mapa portu", "Port ma dwa baseny."), created("c", "Żuraw nad basenem", "Żuraw stał bez ruchu.", { shelf: "Szkice" }));
  await openWork(server.backend, "a");
  await select(8);
  await click(button("Odnośnik do tekstu", bar()));
  await pick("Żuraw nad basenem");
  await until(() => dialogs() === 0, "zamknięcie okna wyboru");
  expect(shown()).toBe(`Latarnik${link("Żuraw nad basenem", "c")} liczył fale.`);
  // Kursor stoi za odnośnikiem, a pisanie trafia do tekstu.
  expect(cursor()).toBe(8 + link("Żuraw nad basenem", "c").length);
  // Okno oddaje fokus chwilę po zniknięciu z ekranu, więc test na to czeka, zamiast sprawdzać od razu.
  await until(() => view()?.hasFocus === true, "fokus w tekście po wyborze");
  expect(openers()).toEqual(["Otwórz tekst: Żuraw nad basenem"]);

  // Zaznaczone słowo zostaje i staje się tekstem odnośnika; tym razem z menu.
  const from = shown().indexOf("fale");
  await select(from, from + 4);
  await menu(more(), "Wstaw odnośnik do tekstu");
  await pick("Mapa portu");
  await until(() => dialogs() === 0, "zamknięcie okna wyboru");
  expect(shown()).toBe(`Latarnik${link("Żuraw nad basenem", "c")} liczył ${link("fale", "b")}.`);
  await until(() => view()?.hasFocus === true, "fokus w tekście po wyborze");
  // Cofnięcie zdejmuje cały odnośnik naraz.
  await click(button("Cofnij", bar()));
  expect(shown()).toBe(`Latarnik${link("Żuraw nad basenem", "c")} liczył fale.`);

  await save();
  await settled();
  expect(server.library().works.a?.text).toBe(`Latarnik${link("Żuraw nad basenem", "c")} liczył fale.`);
});

test("okno wyboru zamknięte bez wyboru niczego nie zmienia, a w kodzie przycisk mówi, dlaczego nic nie wstawi", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Polecenie `ls -la` i tyle."), created("b", "Mapa portu", "Port ma dwa baseny."));
  await openWork(server.backend, "a");
  await select(13);
  await click(button("Odnośnik do tekstu", bar()));
  // Kursor stoi w kodzie: okno wyboru się nie otwiera, autor nie wybiera na darmo.
  expect(dialogs()).toBe(0);
  expect(notice()).toBe("W tym miejscu odnośnik byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i wstaw odnośnik jeszcze raz.");
  // To samo z przypisem.
  await click(button("Przypis", bar()));
  expect(notice()).toBe("W tym miejscu przypis byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i naciśnij jeszcze raz.");
  expect(shown()).toBe("Polecenie `ls -la` i tyle.");

  await select(shown().length);
  await click(button("Odnośnik do tekstu", bar()));
  expect(dialogs()).toBe(1);
  await act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await until(() => dialogs() === 0, "zamknięcie okna wyboru");
  expect(shown()).toBe("Polecenie `ls -la` i tyle.");
});

test("okno wyboru w bibliotece z jednym tekstem i w dużej bibliotece mówi, co pokazuje", async () => {
  const server = fakeServer();
  server.seed(created("a", "Latarnia", "Latarnik liczył fale."));
  await openWork(server.backend, "a");
  await click(button("Odnośnik do tekstu", bar()));
  expect(offered()).toEqual([]);
  expect(dialog().textContent).toContain("W bibliotece nie ma jeszcze innego tekstu.");
  await act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await until(() => dialogs() === 0, "zamknięcie okna wyboru");

  // Czterdzieści pięć tekstów: okno pokazuje trzydzieści i mówi, jak dojść do reszty.
  // Wszystkie przychodzą z innego urządzenia naraz: jedna zmiana ekranu zamiast czterdziestu pięciu.
  await act(async () => void server.seed(...Array.from({ length: 45 }, (_, index) => created(`n${index + 1}`, `Notatka ${index + 1}`, `Treść ${index + 1}.`, {}, `2026-04-01T10:${String(index + 1).padStart(2, "0")}:00.000Z`))));
  await until(() => Object.keys(sync.getState().library.works).length === 46, "teksty z innego urządzenia");
  await click(button("Odnośnik do tekstu", bar()));
  expect(offered()).toHaveLength(30);
  expect(offered()[0]).toBe("Notatka 45 · Opowiadania");
  expect(dialog().textContent).toContain("Pokazano 30 z 45 tekstów. Wpisz kawałek tytułu, żeby zawęzić listę.");
  // Tytuł zaczynający się od wpisanych liter stoi przed tym, który ma je w środku.
  await server.remote(created("x", "Stara notatka 4", "Inna.", {}, "2026-05-01T10:00:00.000Z"));
  await type(dialog().querySelector("[cmdk-input]"), "notatka 4");
  expect(offered().slice(0, 2)).toEqual(["Notatka 45 · Opowiadania", "Notatka 44 · Opowiadania"]);
  expect(offered().at(-1)).toBe("Stara notatka 4 · Opowiadania");
  expect(offered()).toHaveLength(8);
});

test("„Szczegóły tekstu” wymieniają teksty, które tu prowadzą, i liczą je po polsku", async () => {
  const server = fakeServer();
  const many = Array.from({ length: 22 }, (_, index) => created(`n${index + 1}`, `Notatka ${String(index + 1).padStart(2, "0")}`, `Por. ${link("latarnię", "a")}.`, { shelf: index === 0 ? "Szkice" : "Opowiadania" }));
  server.seed(created("a", "Latarnia", `Latarnik liczył fale. Sam do siebie: ${link("tu", "a")}.`), created("b", "Mapa portu", "Port bez odnośnika."), ...many);
  await openWork(server.backend, "a");
  await menu(more(), "Szczegóły tekstu");
  expect(backlinks().textContent).toContain("Odnośniki do tego tekstu");
  // Odnośnik do samego siebie się nie liczy.
  expect(backlinks().textContent).toContain("22 teksty prowadzą tu odnośnikiem.");
  const rows = () => [...backlinks().querySelectorAll("a")].map((row) => row.textContent?.replace(/\s+/g, " ").trim());
  expect(rows()).toHaveLength(22);
  expect(rows()[0]).toBe("Notatka 01Szkice");

  // Lista nadąża za biblioteką: teksty wyrzucone do kosza na innym urządzeniu znikają z niej.
  const trash = (from: number, to: number) => act(async () => void server.seed(...Array.from({ length: to - from + 1 }, (_, index) => draft("work.trashed", { workId: `n${from + index}` }, "telefon"))));
  await trash(6, 22);
  await until(() => rows().length === 5, "pięć tekstów na liście");
  expect(backlinks().textContent).toContain("5 tekstów prowadzi tu odnośnikiem.");
  await trash(3, 5);
  await until(() => rows().length === 2, "dwa teksty na liście");
  expect(backlinks().textContent).toContain("2 teksty prowadzą tu odnośnikiem.");
  await trash(2, 2);
  await until(() => rows().length === 1, "jeden tekst na liście");
  expect(backlinks().textContent).toContain("1 tekst prowadzi tu odnośnikiem.");

  // Wybranie tekstu z listy zamyka okno i otwiera ten tekst.
  expect(backlinks().querySelector("a")?.getAttribute("href")).toBe("#/w/n1");
  await click(backlinks().querySelector("a") as Element);
  await visit("#/w/n1");
  await until(() => shown() === `Por. ${link("latarnię", "a")}.`, "tekst z listy");
  expect(dialogs()).toBe(0);

  // Tekst, do którego nic nie prowadzi, też to mówi.
  await visit("#/w/b");
  await until(() => shown() === "Port bez odnośnika.", "tekst bez odnośników");
  await menu(more(), "Szczegóły tekstu");
  expect(backlinks().textContent).toContain("Żaden tekst nie prowadzi tu odnośnikiem.");
  expect(backlinks().querySelectorAll("a")).toHaveLength(0);
});

test("w złożonym pliku z odnośnika zostaje sam tekst, a Markdown tekstu zostaje znak w znak", async () => {
  const text = `Wrócił do ${link("mapy portu", "b")} i do ${link("szkicu", "brak")}.`;
  await open(text);
  await menu(more(), "Pobierz jako plik");
  // Do pliku idzie zdanie bez adresów: siedem słów, choć stopka edytora liczy też adresy.
  expect(dialog().textContent).toContain("Podgląd · 7 słów");
  expect(countWords(text)).toBeGreaterThan(7);
  const preview = dialog().querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  expect(preview).toContain("<p>Wrócił do mapy portu i\u00A0do szkicu.</p>");
  expect(preview).not.toContain("skryba:");

  await click(button("Markdown", dialog()));
  expect(await textOf(0)).toBe(`# Latarnia\n\n${text}\n`);
  await click(button("Word (DOCX)", dialog()));
  const body = await partOf(1, "word/document.xml");
  expect(body).toContain("mapy portu i");
  expect(body).not.toContain("skryba:");
  await click(button("EPUB", dialog()));
  const chapter = await partOf(2, "OEBPS/s001.xhtml");
  expect(chapter).toContain("mapy portu i");
  expect(chapter).not.toContain("skryba:");
});

test("„znajdź i zamień” zmienia słowa autora, także w tekście odnośnika, a adresów odnośników nie rusza", async () => {
  const server = fakeServer();
  const text = `Bak i ${link("bak", "bak-1")}, potem ${link("drugi", "b")} bak.`;
  server.seed(created("a", "Latarnia", text), created("bak-1", "Bak", "Pełny."), created("b", "Beczka", "Pusta."));
  await openWork(server.backend, "a");
  await menu(more(), "Znajdź i zamień");
  await until(() => host.querySelector(".cm-search") !== null, "pasek wyszukiwania w edytorze");
  const panel = host.querySelector(".cm-search") as HTMLElement;
  const fill = async (name: string, value: string) => {
    const field = panel.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
    await type(field, value);
    await act(async () => void field.dispatchEvent(new Event("change", { bubbles: true })));
  };
  await fill("search", "bak");
  await fill("replace", "zbiornik");
  await click(button("Zamień wszystkie", panel));
  // Słowo autora zamienione wszędzie, także w tekście odnośnika; identyfikator „bak-1” został.
  expect(shown()).toBe(`zbiornik i ${link("zbiornik", "bak-1")}, potem ${link("drugi", "b")} zbiornik.`);
  expect(openers()).toEqual(["Otwórz tekst: Bak", "Otwórz tekst: Beczka"]);
  // Litera, która jest całym identyfikatorem, i słowo z początku adresu: adresy zostają.
  await fill("search", "b");
  await fill("replace", "B");
  await click(button("Zamień wszystkie", panel));
  await fill("search", "tekst");
  await fill("replace", "utwór");
  await click(button("Zamień wszystkie", panel));
  expect(shown()).toBe(`zBiornik i ${link("zBiornik", "bak-1")}, potem ${link("drugi", "b")} zBiornik.`);
  expect(badges()).toEqual([]);

});

test("identyfikator w adresie widać w całości, gdy kursor stoi w adresie, a rozciągane zaznaczenie bierze go za jeden znak", async () => {
  const text = `Zobacz ${link("bak", "bak-1")} i ${link("drugi", "b")}.`;
  const server = fakeServer();
  server.seed(created("a", "Latarnia", text), created("bak-1", "Bak", "Pełny."), created("b", "Beczka", "Pusta."));
  await openWork(server.backend, "a");
  const editor = view();
  if (!editor) throw new Error("Brak edytora");
  const addresses = () => [...host.querySelectorAll(".cm-link-address")].map((address) => address.textContent);
  await select(0);
  expect(addresses()).toEqual(["](skryba:tekst/…)", "](skryba:tekst/…)"]);
  // Kursor w adresie pierwszego odnośnika: jego identyfikator jest na ekranie, drugi zostaje schowany.
  const id = text.indexOf("bak-1");
  await select(id + 2);
  expect(addresses()).toEqual(["](skryba:tekst/bak-1)", "](skryba:tekst/…)"]);
  // To, co autor tu wpisze, widzi od razu: odnośnik prowadzi teraz donikąd i mówi o tym.
  await act(async () => void editor.dispatch({ changes: { from: id + 2, insert: "X" }, selection: { anchor: id + 3 }, userEvent: "input.type" }));
  expect(addresses()).toEqual(["](skryba:tekst/baXk-1)", "](skryba:tekst/…)"]);
  expect(badges()).toEqual(["nie ma takiego tekstu"]);
  await click(button("Cofnij", bar()));
  expect(shown()).toBe(text);
  // Kursor poza adresem: identyfikator znowu chowa się pod wielokropkiem.
  await select(text.length);
  expect(addresses()).toEqual(["](skryba:tekst/…)", "](skryba:tekst/…)"]);
  expect(badges()).toEqual([]);

  // Zaznaczenie rozciągane znak po znaku przechodzi schowany identyfikator jednym krokiem.
  const before = text.indexOf("skryba:tekst/bak-1") + "skryba:tekst/".length;
  await act(async () => void editor.dispatch({ selection: { anchor: 0, head: before } }));
  expect(addresses()[0]).toBe("](skryba:tekst/…)");
  await act(async () => {
    const next = editor.moveByChar(editor.state.selection.main, true);
    editor.dispatch({ selection: { anchor: 0, head: next.head } });
  });
  expect(editor.state.selection.main.head).toBe(before + "bak-1".length);
});

test("Backspace tuż za odnośnikiem zdejmuje odnośnik i zostawia jego słowa; cofnięcie go oddaje", async () => {
  const text = `Zobacz ${link("mapę portu", "b")} i dalej.`;
  await open(text);
  const editor = view();
  if (!editor) throw new Error("Brak edytora");
  const key = (name: string) => act(async () => void editor.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  await select(text.indexOf(" i dalej"));
  await key("Backspace");
  // Jeden krok: znikają nawiasy i adres, słowa autora zostają, a kursor stoi za nimi.
  expect(shown()).toBe("Zobacz mapę portu i dalej.");
  expect(cursor()).toBe("Zobacz mapę portu".length);
  expect(openers()).toEqual([]);
  await click(button("Cofnij", bar()));
  expect(shown()).toBe(text);
  expect(openers()).toEqual(["Otwórz tekst: Mapa portu"]);

  // Delete tuż przed odnośnikiem robi to samo od drugiej strony.
  await select(text.indexOf("["));
  await key("Delete");
  expect(shown()).toBe("Zobacz mapę portu i dalej.");
  expect(cursor()).toBe("Zobacz ".length);
  await click(button("Cofnij", bar()));

  // Kasowanie w innym miejscu działa jak zawsze: znak przed kursorem, nic więcej.
  await select(text.length);
  await key("Backspace");
  expect(shown()).toBe(`Zobacz ${link("mapę portu", "b")} i dalej`);
  // Zaznaczony odnośnik kasuje się cały, razem ze słowami.
  await select(text.indexOf("["), text.indexOf(")") + 1);
  await key("Backspace");
  expect(shown()).toBe("Zobacz  i dalej");
});

/** Biblioteka, w której teksty prowadzą do siebie nawzajem: z rozdziału do notatki, z notatki do rozdziału, z wpisu do obu. */
function seedLinked(server: ReturnType<typeof fakeServer>): void {
  server.seed(
    draft("shelf.set", { shelf: "Latarnia", kind: "book" }),
    draft("shelf.set", { shelf: "Sennik", kind: "journal" }),
    created("w1", "Mgła", `Rano była mgła. Zob. ${link("postacie", "n1")} i jeszcze raz ${link("Postacie", "n1")}.`, { shelf: "Latarnia" }, "2026-03-01T10:00:00.000Z"),
    created("w2", "Sztorm", `Wiało[^1] od północy. %% por. ${link("Mgła", "w1")} %%\n\n[^1]: Jak w ${link("Postaciach", "n1")}.`, { shelf: "Latarnia" }, "2026-03-01T11:00:00.000Z"),
    created("n1", "Postacie", `Latarnik z ${link("Mgły", "w1")} i ze ${link("Sztormu", "w2")}. Sam o sobie: ${link("tu", "n1")}. Donikąd: ${link("zgubiony", "nie-ma")}. W kodzie: \`${link("kod", "w1")}\`.`, { shelf: "Latarnia", role: "note" }, "2026-03-01T12:00:00.000Z"),
    created("d1", "", `Śniła mi się ${link("mgła", "w1")}.`, { shelf: "Sennik", date: "2024-05-12" }, "2026-03-02T10:00:00.000Z"),
    created("o1", "Bez odnośników", "Zwykły tekst.", { shelf: "Opowiadania" }, "2026-03-03T10:00:00.000Z"),
  );
}

/** Dokąd prowadzą odnośniki biblioteki: tytuł tekstu, a za strzałką tytuły celów (albo „?”, gdy celu nie ma). */
function web(lib: Library): string[] {
  const name = (id: string) => lib.works[id]?.title || lib.works[id]?.date || "?";
  return Object.values(lib.works)
    .filter((work) => !work.trashed)
    .map((work) => `${name(work.id)} → ${markupOf(work.text).links.map((item) => name(item.workId)).join(", ")}`)
    .sort();
}

const copyOf = (lib: Library) => {
  const { files } = libraryFiles(lib, { exportedAt: "2026-12-23T12:00:00.000Z" });
  return () => new File([zip(Object.fromEntries(files.map((entry) => [entry.path, entry.content])))], "kopia.zip", { lastModified: Date.UTC(2026, 0, 15, 12) });
};
const planOf = (batch: Awaited<ReturnType<typeof readFiles>>) => ({ target: { mode: "files" as const }, manifest: batch.manifest, fileDates: true, seen: batch.seen, matched: batch.matched });
const hooks = { progress: () => {}, stopped: () => false };

test("kopia biblioteki wgrana do pustej biblioteki: odnośniki prowadzą do tych samych tekstów pod nowymi identyfikatorami", async () => {
  const source = fakeServer();
  seedLinked(source);
  const wanted = web(source.library());
  expect(wanted).toEqual(["2024-05-12 → Mgła", "Bez odnośników → ", "Mgła → Postacie, Postacie", "Postacie → Mgła, Sztorm, Postacie, ?", "Sztorm → Mgła, Postacie"]);
  const copy = copyOf(source.library());

  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  const batch = await readFiles([copy()]);
  expect(batch.rows.map((row) => row.state)).toEqual(["new", "new", "new", "new", "new"]);
  const run = new ImportRun(batch.rows, planOf(batch));
  expect(await act(() => run.go(hooks))).toBe("done");
  await settled();

  const lib = server.library();
  // Żaden tekst nie zachował identyfikatora z kopii, a każdy odnośnik znalazł swój tekst.
  expect(Object.keys(lib.works).some((id) => ["w1", "w2", "n1", "d1", "o1"].includes(id))).toBe(false);
  expect(web(lib)).toEqual(wanted);
  const byTitle = (title: string) => Object.values(lib.works).find((work) => work.title === title);
  const fog = byTitle("Mgła");
  const cast = byTitle("Postacie");
  const storm = byTitle("Sztorm");
  // Reszta treści zostaje znak w znak: zmienia się tylko adres.
  expect(fog?.text).toBe(`Rano była mgła. Zob. ${link("postacie", cast?.id ?? "")} i jeszcze raz ${link("Postacie", cast?.id ?? "")}.`);
  expect(storm?.text).toBe(`Wiało[^1] od północy. %% por. ${link("Mgła", fog?.id ?? "")} %%\n\n[^1]: Jak w ${link("Postaciach", cast?.id ?? "")}.`);
  // Odnośnik donikąd i odnośnik w kodzie zostają, jakie były.
  expect(cast?.text).toBe(`Latarnik z ${link("Mgły", fog?.id ?? "")} i ze ${link("Sztormu", storm?.id ?? "")}. Sam o sobie: ${link("tu", cast?.id ?? "")}. Donikąd: ${link("zgubiony", "nie-ma")}. W kodzie: \`${link("kod", "w1")}\`.`);
  expect(linkingWorks(lib.works, fog?.id ?? "").map((work) => work.title || work.date)).toEqual(["2024-05-12", "Postacie", "Sztorm"]);
  // Okno podsumowania dostaje liczbę tekstów, w których odnośniki przepisano.
  expect(run.relinked.size).toBe(4);
  // Poprawka odnośników jest zwykłą wersją w historii tekstu, a nie zmianą obok dziennika.
  const fixes = server.log.filter((event) => event.type === "work.revised");
  expect(fixes.length).toBeGreaterThan(0);
  expect(fixes.every((event) => event.type === "work.revised" && event.payload.origin === "import")).toBe(true);
  // Najwyżej jedna poprawka na tekst.
  expect(new Set(fixes.map((event) => (event.type === "work.revised" ? event.payload.workId : ""))).size).toBe(fixes.length);

  // Ta sama kopia wybrana drugi raz: biblioteka ma już wszystko, choć adresy w plikach są inne niż w tekstach.
  const again = await readFiles([copy()]);
  expect(again.rows.map((row) => row.state)).toEqual(["present", "present", "present", "present", "present"]);
  const before = server.log.length;
  const idle = new ImportRun([], planOf(again));
  expect(await act(() => idle.go(hooks))).toBe("done");
  await settled();
  expect(server.log).toHaveLength(before);
  expect(idle.relinked.size).toBe(0);
});

test("wgrywanie przerwane w połowie i podjęte od nowa kończy też odnośniki w tekstach z pierwszego podejścia", async () => {
  const source = fakeServer();
  seedLinked(source);
  const wanted = web(source.library());
  const copy = copyOf(source.library());

  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  const batch = await readFiles([copy()]);
  const run = new ImportRun(batch.rows, planOf(batch));
  expect(await act(() => run.go({ progress: () => {}, stopped: () => run.done >= 2 }))).toBe("stopped");
  await settled();
  // Po dwóch plikach nic nie jest jeszcze poprawiane po fakcie: nie wszystkie cele weszły.
  expect(server.log.filter((event) => event.type === "work.revised")).toHaveLength(0);
  expect(Object.keys(server.library().works)).toHaveLength(2);

  const rest = await readFiles([copy()]);
  expect(rest.rows.filter((row) => row.state === "present")).toHaveLength(2);
  const second = new ImportRun(rest.rows.filter((row) => row.state === "new"), planOf(rest));
  expect(await act(() => second.go(hooks))).toBe("done");
  await settled();
  expect(web(server.library())).toEqual(wanted);
});

test("kopia wgrana do biblioteki, z której wyszła, niczego w odnośnikach nie zmienia", async () => {
  const server = fakeServer();
  seedLinked(server);
  const copy = copyOf(server.library());
  // Autor wyrzucił jeden tekst do kosza: plik z kopii wraca jako nowy tekst, a odnośniki do niego idą za nim.
  server.seed(draft("work.trashed", { workId: "w2" }));
  await launch(server.backend, "#/ustawienia/biblioteka");
  const batch = await readFiles([copy()]);
  expect(batch.rows.map((row) => [row.name, row.state])).toEqual([
    ["Latarnia/Mgła.md", "present"],
    ["Latarnia/Postacie.md", "present"],
    ["Latarnia/Sztorm.md", "new"],
    ["Opowiadania/Bez odnośników.md", "present"],
    ["Sennik/2024-05-12.md", "present"],
  ]);
  const run = new ImportRun(batch.rows.filter((row) => row.state === "new"), planOf(batch));
  expect(await act(() => run.go(hooks))).toBe("done");
  await settled();
  const lib = server.library();
  const storm = Object.values(lib.works).find((work) => work.title === "Sztorm" && !work.trashed);
  expect(storm?.id).not.toBe("w2");
  // Teksty, które żyją pod dawnymi identyfikatorami, zostają celem swoich odnośników.
  expect(storm?.text).toBe(`Wiało[^1] od północy. %% por. ${link("Mgła", "w1")} %%\n\n[^1]: Jak w ${link("Postaciach", "n1")}.`);
  expect(lib.works.w1?.text).toBe(`Rano była mgła. Zob. ${link("postacie", "n1")} i jeszcze raz ${link("Postacie", "n1")}.`);
  // Odnośnik do tekstu z kosza prowadzi teraz do tekstu, który wrócił z kopii.
  expect(lib.works.n1?.text).toContain(link("Sztormu", storm?.id ?? ""));
  expect(lib.works.n1?.text).toContain(link("Mgły", "w1"));
  expect(run.relinked.size).toBe(1);
});

test("okno wgrywania mówi po polsku, w ilu tekstach przepisało odnośniki", async () => {
  const source = fakeServer();
  seedLinked(source);
  const copy = copyOf(source.library());
  const server = fakeServer();
  await launch(server.backend, "#/ustawienia/biblioteka");
  await click(button("Wgraj pliki"));
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-files"]');
    if (!input) throw new Error("Brak pola wyboru plików");
    Object.defineProperty(input, "files", { configurable: true, value: [copy()] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until(() => hasButton("Wgraj 5 plików", dialog()), "lista przeczytanych plików");
  await click(button("Wgraj 5 plików"));
  await until(() => (document.querySelector('[data-testid="import-result"]')?.textContent ?? "") !== "", "koniec wgrywania", 20_000);
  expect(document.querySelector('[data-testid="import-result"]')?.textContent).toContain("Odnośniki między tekstami prowadzą do tekstów tej biblioteki (przepisane w 4 tekstach).");
  await settled();
  expect(page()).not.toContain("nie udało");
});

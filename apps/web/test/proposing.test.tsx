import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DetailsProposal, Work } from "@skryba/core";
import { BackendError } from "../src/backend/types.ts";
import { type FakeServer, button, click, created, draft, fakeServer, hasButton, host, key, menu, openWork, select, settled, shown, shutdown, sync, type, until as untilSoon, visit } from "./harness.tsx";

// Te testy prowadzą całą aplikację przez kilka okien i odpowiedzi Claude: na zajętej maszynie trwają kilka razy
// dłużej niż zwykle, więc dostają więcej czasu na cały test i na każde czekanie.
vi.setConfig({ testTimeout: 60_000 });
const until = (check: () => boolean, what: string) => untilSoon(check, what, 20_000);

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

/** Prośba o propozycję opisu, która doszła do Claude na niby. */
interface DescribeCall {
  workId: string;
  text: string;
  reply(answer: Partial<DetailsProposal> | Error): Promise<void>;
}

/** Claude na niby dla propozycji opisu: każda prośba czeka, aż test na nią odpowie. */
function fakeDescribe(server: FakeServer): DescribeCall[] {
  const calls: DescribeCall[] = [];
  server.backend.describe = (workId, text) =>
    new Promise<DetailsProposal>((resolve, reject) => {
      calls.push({
        workId,
        text,
        reply: (answer) =>
          act(async () => {
            if (answer instanceof Error) reject(answer);
            else resolve({ title: "", synopsis: "", tags: [], ...answer });
          }),
      });
    });
  return calls;
}

const TEXT = "Latarnik wspinał się po schodach wolno, licząc stopnie. Na górze ktoś już był.";
const PROPOSAL = { title: "Sto dwadzieścia trzy stopnie", synopsis: "Latarnik wchodzi na wieżę, licząc stopnie. Na górze ktoś już na niego czeka.", tags: ["morze", "mgła"] };

/** Biblioteka: rozdział z tytułem i jedną etykietą; etykiety „morze” używa już inny tekst. */
function library(): FakeServer {
  const server = fakeServer();
  server.seed(
    draft("shelf.set", { shelf: "Powieść", kind: "book" }),
    created("a", "Latarnik", TEXT, { shelf: "Powieść" }),
    created("b", "Mgła", "Mgła przyszła od morza.", { shelf: "Powieść" }),
    created("pusty", "Pusty", "", { shelf: "Powieść" }),
    draft("work.updated", { workId: "a", tags: ["noc"] }),
    draft("work.updated", { workId: "b", tags: ["morze", "noc"] }),
  );
  return server;
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const field = (id: string) => dialog()?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#work-${id}`) ?? null;
const values = () => ({ title: field("title")?.value, synopsis: field("synopsis")?.value, tags: field("tags")?.value });
const bar = () => dialog()?.querySelector<HTMLElement>('[data-testid="propose"]') ?? null;
const proposed = (id: "title" | "synopsis" | "tags") => dialog()?.querySelector<HTMLElement>(`[data-testid="proposed-${id}"]`) ?? null;
const work = (id = "a") => sync.getState().library.works[id] as Work;
const updates = (server: FakeServer) => server.posted.filter((event) => event.type === "work.updated").map((event) => event.payload);
const headerTitle = () => host.querySelector<HTMLInputElement>('input[aria-label="Tytuł tekstu"]')?.value;

async function openDetails(): Promise<void> {
  await menu(button("Więcej działań"), "Szczegóły tekstu");
  await until(() => field("title") !== null, "szczegóły tekstu");
}

/** Otwiera tekst i jego szczegóły, prosi o propozycję i dostaje ją. */
async function proposedFor(server: FakeServer, answer: Partial<DetailsProposal> = PROPOSAL, workId = "a"): Promise<DescribeCall[]> {
  const calls = fakeDescribe(server);
  await openWork(server.backend, workId);
  await openDetails();
  await click(button("Zaproponuj", dialog() as HTMLElement));
  await calls[0]?.reply(answer);
  await until(() => bar()?.textContent?.includes("Propozycje stoją przy polach") ?? false, "propozycja");
  return calls;
}

test("propozycja staje przy polach i niczego nie zmienia, dopóki autor nie wybierze; „Anuluj” zostawia tekst bez zmian", async () => {
  const server = library();
  const calls = fakeDescribe(server);
  await openWork(server.backend, "a");
  // Autor dopisał zdanie i od razu otwiera szczegóły: do Claude idzie to, co jest w edytorze.
  await select(TEXT.length);
  await key(" Mgła stała w oknach.");
  await openDetails();
  expect(values()).toEqual({ title: "Latarnik", synopsis: "", tags: "noc" });
  expect(bar()?.textContent).toContain("Nic się nie zmieni, dopóki nie wybierzesz propozycji i nie zapiszesz.");

  await click(button("Zaproponuj", dialog() as HTMLElement));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ workId: "a", text: `${TEXT} Mgła stała w oknach.` });
  expect(shown()).toBe(calls[0]?.text);
  expect(bar()?.textContent).toContain("Claude czyta tekst…");
  expect(button("Zaproponuj", dialog() as HTMLElement).disabled).toBe(true);

  await calls[0]?.reply(PROPOSAL);
  await until(() => proposed("title") !== null, "propozycja przy polach");
  // Pola stoją, jak stały.
  expect(values()).toEqual({ title: "Latarnik", synopsis: "", tags: "noc" });
  expect(proposed("title")?.textContent).toContain("Sto dwadzieścia trzy stopnie");
  expect(proposed("synopsis")?.textContent).toContain("Na górze ktoś już na niego czeka.");
  // Tytuł już jest, więc przycisk mówi, że go zastąpi; puste streszczenie wystarczy „użyć”.
  expect(hasButton("Zastąp obecny", proposed("title") as HTMLElement)).toBe(true);
  expect(hasButton("Użyj", proposed("synopsis") as HTMLElement)).toBe(true);
  // Etykieta, której biblioteka już używa, i nowa: nowa jest oznaczona.
  expect([...(proposed("tags")?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Dodaj proponowaną etykietę morze", "Dodaj proponowaną etykietę mgła (nowa)", "Użyj wszystkich"]);
  // Etykieta z propozycji nie stoi drugi raz wśród etykiet biblioteki.
  expect(hasButton("Dodaj etykietę morze", dialog() as HTMLElement)).toBe(false);

  // Streszczenie: „Użyj” wstawia je w pole i da się to cofnąć.
  await click(button("Użyj", proposed("synopsis") as HTMLElement));
  expect(values().synopsis).toBe(PROPOSAL.synopsis);
  expect(proposed("synopsis")?.textContent).toContain("Wstawione w pole.");
  // Przyjęta propozycja nie powtarza pod polem tego, co widać już w polu.
  expect(proposed("synopsis")?.textContent).not.toContain("Na górze ktoś już na niego czeka.");
  // Tytuł: zastąpienie i powrót do tego, co było.
  await click(button("Zastąp obecny", proposed("title") as HTMLElement));
  expect(values().title).toBe("Sto dwadzieścia trzy stopnie");
  await click(button("Cofnij", proposed("title") as HTMLElement));
  expect(values().title).toBe("Latarnik");
  expect(hasButton("Zastąp obecny", proposed("title") as HTMLElement)).toBe(true);
  // Etykiety tylko się dopisują: „noc” zostaje.
  await click(button("Dodaj proponowaną etykietę morze", proposed("tags") as HTMLElement));
  expect(values().tags).toBe("noc, morze");
  expect(hasButton("Użyj wszystkich", proposed("tags") as HTMLElement)).toBe(false);
  await click(button("Dodaj proponowaną etykietę mgła (nowa)", proposed("tags") as HTMLElement));
  expect(values().tags).toBe("noc, morze, mgła");
  expect(proposed("tags")?.textContent).toContain("Wszystkie proponowane etykiety są już w polu.");

  // Do tej chwili nic nie wyszło z okna; „Anuluj” zostawia tekst taki, jaki był.
  expect(updates(server)).toEqual([]);
  await click(button("Anuluj", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([]);
  expect(work()).toMatchObject({ title: "Latarnik", tags: ["noc"] });
  expect(work().synopsis).toBeUndefined();

  // Po ponownym otwarciu okno zaczyna od nowa: bez propozycji, z tym, co jest w bibliotece.
  await openDetails();
  expect(values()).toEqual({ title: "Latarnik", synopsis: "", tags: "noc" });
  expect(proposed("title")).toBeNull();
  expect(hasButton("Zaproponuj", dialog() as HTMLElement)).toBe(true);
});

test("zapis niesie tylko to, co autor wybrał z propozycji; nowy tytuł widać od razu w nagłówku tekstu", async () => {
  const server = library();
  await proposedFor(server);

  await click(button("Użyj", proposed("synopsis") as HTMLElement));
  await click(button("Użyj wszystkich", proposed("tags") as HTMLElement));
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  // Tytułu autor nie ruszył, więc go w zmianie nie ma.
  expect(updates(server)).toEqual([{ workId: "a", synopsis: PROPOSAL.synopsis, tags: ["noc", "morze", "mgła"] }]);
  expect(work()).toMatchObject({ title: "Latarnik", synopsis: PROPOSAL.synopsis, tags: ["noc", "morze", "mgła"] });
  expect(headerTitle()).toBe("Latarnik");

  // Druga propozycja: streszczenie jest już to samo, a etykiety tekst już ma.
  const again = fakeDescribe(server);
  await openDetails();
  await click(button("Zaproponuj", dialog() as HTMLElement));
  await again[0]?.reply(PROPOSAL);
  await until(() => proposed("title") !== null, "druga propozycja");
  expect(proposed("synopsis")?.textContent).toContain("Bez zmian: w polu jest już to samo.");
  expect(proposed("synopsis")?.textContent).not.toContain(PROPOSAL.synopsis);
  expect(hasButton("Cofnij", proposed("synopsis") as HTMLElement)).toBe(false);
  expect(proposed("tags")?.textContent).toContain("Wszystkie proponowane etykiety są już w polu.");
  await click(button("Zastąp obecny", proposed("title") as HTMLElement));
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)[1]).toEqual({ workId: "a", title: "Sto dwadzieścia trzy stopnie" });
  expect(headerTitle()).toBe("Sto dwadzieścia trzy stopnie");
});

test("autor poprawia propozycję w polu albo pisze własne: zapisuje się to, co jest w polu", async () => {
  const server = library();
  await proposedFor(server);

  await click(button("Użyj", proposed("synopsis") as HTMLElement));
  await type(field("synopsis"), "Latarnik liczy stopnie, a na górze ktoś czeka.");
  // Pole odeszło od propozycji: „Cofnij” znika, bo przywróciłoby stan, którego autor już nie ma przed oczami.
  expect(hasButton("Cofnij", proposed("synopsis") as HTMLElement)).toBe(false);
  expect(hasButton("Zastąp obecne", proposed("synopsis") as HTMLElement)).toBe(true);
  // Własny tytuł obok propozycji, której autor nie bierze.
  await type(field("title"), "  Stopnie  ");
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([{ workId: "a", title: "Stopnie", synopsis: "Latarnik liczy stopnie, a na górze ktoś czeka." }]);
});

test("prośba bez propozycji: odmowa, błąd, starszy serwer i pusta odpowiedź mówią, co się stało, a pola zostają", async () => {
  const server = library();
  const calls = fakeDescribe(server);
  await openWork(server.backend, "a");
  await openDetails();

  await click(button("Zaproponuj", dialog() as HTMLElement));
  await calls[0]?.reply(new Error("Claude odmówił odpowiedzi na tę prośbę."));
  await until(() => bar()?.querySelector('[role="alert"]')?.textContent === "Claude odmówił odpowiedzi na tę prośbę.", "odmowa");
  expect(values()).toEqual({ title: "Latarnik", synopsis: "", tags: "noc" });
  expect(proposed("title")).toBeNull();

  // Serwer sprzed tej funkcji nie zna jej adresu.
  await click(button("Spróbuj ponownie", dialog() as HTMLElement));
  expect(bar()?.querySelector('[role="alert"]')).toBeNull();
  await calls[1]?.reply(new BackendError("Nie ma takiego adresu.", 404));
  await until(() => bar()?.textContent?.includes("Serwer działa w starszej wersji, która nie umie jeszcze proponować opisu tekstu.") ?? false, "starszy serwer");
  // Tekst, którego serwer jeszcze nie zna, to inna sprawa: komunikat serwera zostaje.
  await click(button("Spróbuj ponownie", dialog() as HTMLElement));
  await calls[2]?.reply(new BackendError("Nie ma takiego tekstu.", 404));
  await until(() => bar()?.textContent?.includes("Nie ma takiego tekstu.") ?? false, "nieznany tekst");

  // Pusta odpowiedź: nie ma czego pokazać przy polach.
  await click(button("Spróbuj ponownie", dialog() as HTMLElement));
  await calls[3]?.reply({});
  await until(() => bar()?.textContent?.includes("Claude nie miał dla tego tekstu żadnej propozycji.") ?? false, "pusta propozycja");
  expect([proposed("title"), proposed("synopsis"), proposed("tags")]).toEqual([null, null, null]);

  // Sama etykieta: propozycja stoi tylko przy etykietach.
  await click(button("Zaproponuj jeszcze raz", dialog() as HTMLElement));
  await calls[4]?.reply({ tags: ["morze"] });
  await until(() => proposed("tags") !== null, "propozycja etykiety");
  expect([proposed("title"), proposed("synopsis")]).toEqual([null, null]);
  expect(hasButton("Użyj wszystkich", proposed("tags") as HTMLElement)).toBe(false);

  // Reszta okna działa mimo wszystkich niepowodzeń.
  await type(field("synopsis"), "Własne streszczenie.");
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([{ workId: "a", synopsis: "Własne streszczenie." }]);
});

test("bez sieci i w pustym tekście nie da się poprosić o propozycję, a okno mówi dlaczego", async () => {
  const server = library();
  const calls = fakeDescribe(server);
  await openWork(server.backend, "pusty");
  await openDetails();
  expect(bar()?.textContent).toContain("Tekst jest pusty: nie ma z czego proponować.");
  expect(button("Zaproponuj", dialog() as HTMLElement).disabled).toBe(true);
  await click(button("Zaproponuj", dialog() as HTMLElement));
  expect(calls).toHaveLength(0);
  await click(button("Anuluj", dialog() as HTMLElement));

  await visit("#/w/a");
  await until(() => shown() === TEXT, "drugi tekst");
  await openDetails();
  expect(button("Zaproponuj", dialog() as HTMLElement).disabled).toBe(false);
  await server.link("offline");
  await until(() => bar()?.textContent?.includes("Do tej funkcji potrzebne jest połączenie z serwerem.") ?? false, "powód bez sieci");
  expect(hasButton("Zaproponuj", dialog() as HTMLElement)).toBe(false);
  // Szczegóły dalej dają się poprawić i zapisać: zmiana czeka w kolejce urządzenia.
  await type(field("synopsis"), "Bez sieci.");
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  expect(work().synopsis).toBe("Bez sieci.");
});

test("propozycja, na którą autor nie czeka, przepada: zamknięte okno, wyjście z tekstu i ponowiona prośba", async () => {
  const server = library();
  const calls = fakeDescribe(server);
  await openWork(server.backend, "a");
  await openDetails();

  // Okno zamknięte w trakcie: odpowiedź nie otwiera go i niczego nie zmienia.
  await click(button("Zaproponuj", dialog() as HTMLElement));
  await click(button("Anuluj", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await calls[0]?.reply(PROPOSAL);
  expect(dialog()).toBeNull();
  await openDetails();
  expect(proposed("title")).toBeNull();
  expect(hasButton("Zaproponuj", dialog() as HTMLElement)).toBe(true);

  // Autor wychodzi z tekstu, zanim Claude odpowie.
  await click(button("Zaproponuj", dialog() as HTMLElement));
  await visit("#/");
  await until(() => dialog() === null && host.querySelector(".cm-editor") === null, "wyjście z tekstu");
  await calls[1]?.reply(PROPOSAL);
  await calls[1]?.reply(new Error("spóźniony błąd"));
  expect(document.body.textContent).not.toContain("Sto dwadzieścia trzy stopnie");
  await settled();
  expect(updates(server)).toEqual([]);
});

test("zmiana z innego urządzenia przy otwartym oknie: nietknięte pole ją pokazuje, a propozycja jej po cichu nie zastąpi", async () => {
  const server = library();
  const calls = fakeDescribe(server);
  await openWork(server.backend, "a");
  await openDetails();
  expect(values().synopsis).toBe("");
  // Autor zaczął już poprawiać etykiety.
  await type(field("tags"), "noc, schody");

  await click(button("Zaproponuj", dialog() as HTMLElement));
  // Na telefonie ktoś tymczasem dopisał streszczenie, zmienił etykiety i sam tekst.
  await server.remote(draft("work.updated", { workId: "a", synopsis: "Z telefonu.", tags: ["telefon"] }, "telefon"));
  await server.remote(draft("work.revised", { workId: "a", revisionId: "r-a-2", baseRevisionId: "r-a", text: `${TEXT} Dopisek z telefonu.`, origin: "editor" }, "telefon"));
  await until(() => values().synopsis === "Z telefonu.", "streszczenie z telefonu w polu");
  // Pole, które autor ruszył, zostaje przy tym, co wpisał.
  expect(values().tags).toBe("noc, schody");

  await calls[0]?.reply(PROPOSAL);
  await until(() => proposed("synopsis") !== null, "propozycja");
  // Streszczenie nie jest już puste: propozycja może je tylko jawnie zastąpić, i da się to cofnąć.
  expect(hasButton("Użyj", proposed("synopsis") as HTMLElement)).toBe(false);
  await click(button("Zastąp obecne", proposed("synopsis") as HTMLElement));
  expect(values().synopsis).toBe(PROPOSAL.synopsis);
  await click(button("Cofnij", proposed("synopsis") as HTMLElement));
  expect(values().synopsis).toBe("Z telefonu.");

  // Zapis bez wybranej propozycji streszczenia: streszczenie z telefonu zostaje, idą tylko etykiety autora.
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([{ workId: "a", tags: ["noc", "schody"] }]);
  expect(work()).toMatchObject({ synopsis: "Z telefonu.", tags: ["noc", "schody"] });
});

test("pole ruszone i przywrócone niczego nie nadpisuje: propozycja wzięta i cofnięta, litera dopisana i skasowana", async () => {
  const server = library();
  server.seed(draft("work.updated", { workId: "a", synopsis: "Latarnik idzie na górę." }));
  await proposedFor(server);

  // Autor bierze propozycję tytułu i streszczenia, po czym z obu rezygnuje; w etykietach dopisuje literę i ją kasuje.
  await click(button("Zastąp obecny", proposed("title") as HTMLElement));
  await click(button("Zastąp obecne", proposed("synopsis") as HTMLElement));
  await click(button("Cofnij", proposed("title") as HTMLElement));
  await click(button("Cofnij", proposed("synopsis") as HTMLElement));
  await type(field("tags"), "noc, m");
  await type(field("tags"), "noc");
  expect(values()).toEqual({ title: "Latarnik", synopsis: "Latarnik idzie na górę.", tags: "noc" });

  // Tymczasem telefon zmienia wszystkie trzy pola: przywrócone pola znów idą za biblioteką.
  await server.remote(draft("work.updated", { workId: "a", title: "Wieża", synopsis: "Z telefonu.", tags: ["telefon"] }, "telefon"));
  await until(() => values().title === "Wieża", "zmiana z telefonu w polach");
  expect(values()).toEqual({ title: "Wieża", synopsis: "Z telefonu.", tags: "telefon" });
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([]);
  expect(work()).toMatchObject({ title: "Wieża", synopsis: "Z telefonu.", tags: ["telefon"] });

  // Sam odstęp na końcu pola nie jest zmianą: pole zostaje przy tym, co autor wpisał, ale zapis nie cofa zmiany z telefonu.
  await openDetails();
  await type(field("title"), "Wieża ");
  await server.remote(draft("work.updated", { workId: "a", title: "Wieża nad morzem" }, "telefon"));
  await until(() => work().title === "Wieża nad morzem", "druga zmiana z telefonu");
  expect(values().title).toBe("Wieża ");
  await click(button("Zapisz", dialog() as HTMLElement));
  await until(() => dialog() === null, "zamknięte okno");
  await settled();
  expect(updates(server)).toEqual([]);
  expect(work().title).toBe("Wieża nad morzem");
});

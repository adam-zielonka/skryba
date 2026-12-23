import { expect, test } from "vitest";
import { type UpdateEnv, checkForUpdate, newVersionReady, watchForUpdates } from "../src/lib/update.ts";
import type { Notice } from "../src/sync.ts";

const page = (script: string) => `<!doctype html><html><head><script type="module" crossorigin src="${script}"></script></head><body></body></html>`;

/** Chwila na dokończenie obietnic, które już się rozstrzygnęły. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Przeglądarka na niby: liczy przeładowania, zbiera komunikaty i pozwala podstawić service workera,
 * stronę startową oraz to, czy autor patrzy na stronę i czy ma coś w toku. Z `slowSave` zapis na
 * urządzeniu trwa, dopóki test nie zawoła `finishSave`; z `endsSoon` to, co w toku, kończy się samo
 * po chwili (pole zapisane przy utracie fokusu, okno zamknięte tym samym naciśnięciem).
 */
function fakeEnv(overrides: Partial<UpdateEnv> = {}, { slowSave = false } = {}) {
  const state = { hidden: false, busy: false, endsSoon: false, diskRefuses: false };
  const calls = { reloads: 0, saves: 0, pauses: 0, notices: [] as Notice[] };
  const hides: (() => void)[] = [];
  let release: (() => void) | null = null;
  const env: UpdateEnv = {
    registration: async () => undefined,
    fetchIndex: async () => page("/assets/index-stary.js"),
    currentScript: () => "/assets/index-stary.js",
    reload: () => {
      calls.reloads += 1;
    },
    hidden: () => state.hidden,
    busy: () => state.busy,
    saved: () => {
      calls.saves += 1;
      return slowSave
        ? new Promise<boolean>((resolve) => {
            release = () => resolve(!state.diskRefuses);
          })
        : Promise.resolve(!state.diskRefuses);
    },
    notify: (notice) => {
      calls.notices.push(notice);
    },
    onHide: (run) => {
      hides.push(run);
    },
    pause: async () => {
      calls.pauses += 1;
      if (state.endsSoon) state.busy = false;
    },
    ...overrides,
  };
  return {
    env,
    calls,
    state,
    /** Strona znika z ekranu albo na niego wraca. */
    async show(visible: boolean) {
      state.hidden = !visible;
      if (!visible) for (const run of hides) run();
      await settle();
    },
    async finishSave() {
      release?.();
      await settle();
    },
    /** Klika „Przeładuj” w ostatnim komunikacie, który ma ten przycisk. */
    async pressReload() {
      calls.notices.findLast((notice) => notice.action)?.action?.run();
      await settle();
    },
  };
}

/** Service worker, który po `update()` ma (albo nie ma) nowszą wersję w trakcie instalacji. */
function fakeRegistration(fresh: boolean, failing = false) {
  const listeners: (() => void)[] = [];
  const worker = { state: "installing", addEventListener: (_type: string, listener: () => void) => listeners.push(listener) };
  const registration = {
    installing: null as typeof worker | null,
    waiting: null,
    update: async () => {
      if (failing) throw new TypeError("brak sieci");
      if (fresh) registration.installing = worker;
    },
  };
  const become = (state: string) => {
    worker.state = state;
    for (const listener of listeners) listener();
  };
  return { registration: registration as unknown as ServiceWorkerRegistration, activate: () => become("activated"), abandon: () => become("redundant") };
}

test("nowa wersja przejęła stronę, na którą autor patrzy: komunikat z „Przeładuj” zamiast przeładowania", async () => {
  const browser = fakeEnv();
  expect(await newVersionReady(browser.env)).toBe("waiting");
  expect(browser.calls.reloads).toBe(0);
  expect(browser.calls.notices).toHaveLength(1);
  expect(browser.calls.notices[0]).toMatchObject({ text: "Jest nowa wersja Skryby.", sticky: true, action: { label: "Przeładuj" } });

  // strona znika z ekranu, ale autor ma otwarty zapisek: dalej nic
  browser.state.busy = true;
  await browser.show(false);
  expect(browser.calls.reloads).toBe(0);
  await browser.show(true);

  // następnym razem nic nie jest w toku: najpierw zapis, potem ciche przeładowanie
  browser.state.busy = false;
  await browser.show(false);
  expect(browser.calls.saves).toBe(1);
  expect(browser.calls.reloads).toBe(1);

  // przeładowanie zlecone raz: kolejne sygnały go nie powtarzają
  await browser.show(false);
  expect(await newVersionReady(browser.env)).toBe("reloading");
  expect(browser.calls.reloads).toBe(1);
});

test("strona w tle, w której nic się nie dzieje, czeka na zapis zmian i przeładowuje się sama", async () => {
  const browser = fakeEnv({}, { slowSave: true });
  browser.state.hidden = true;
  const result = newVersionReady(browser.env);
  await settle();
  expect(browser.calls.saves).toBe(1);
  expect(browser.calls.reloads).toBe(0);
  await browser.finishSave();
  expect(await result).toBe("reloading");
  expect(browser.calls.reloads).toBe(1);
  expect(browser.calls.notices).toHaveLength(0);
});

test("autor wrócił do strony albo zaczął coś robić, zanim zapis się skończył: przeładowania nie ma", async () => {
  for (const change of ["wrócił", "zaczął pisać"] as const) {
    const browser = fakeEnv({}, { slowSave: true });
    browser.state.hidden = true;
    const result = newVersionReady(browser.env);
    await settle();
    if (change === "wrócił") browser.state.hidden = false;
    else browser.state.busy = true;
    await browser.finishSave();
    expect(await result).toBe("waiting");
    expect(browser.calls.reloads).toBe(0);
    expect(browser.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby."]);
  }
});

test("„Przeładuj” czeka na zapis zmian, a gdy autor ma coś w toku, mówi o tym i zostawia komunikat", async () => {
  const browser = fakeEnv({}, { slowSave: true });
  await newVersionReady(browser.env);
  await browser.pressReload();
  expect(browser.calls.saves).toBe(1);
  expect(browser.calls.reloads).toBe(0);
  await browser.finishSave();
  expect(browser.calls.reloads).toBe(1);

  const working = fakeEnv();
  await newVersionReady(working.env);
  working.state.busy = true;
  await working.pressReload();
  expect(working.calls.reloads).toBe(0);
  // odmowa pada dopiero po chwili, w której to, co w toku, mogło skończyć się samo
  expect(working.calls.pauses).toBe(4);
  // komunikat z przyciskiem wraca (aplikacja zdejmuje go po kliknięciu), a nad nim stoi wyjaśnienie
  expect(working.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby.", "Jest nowa wersja Skryby.", expect.stringContaining("Masz coś w toku")]);
  working.state.busy = false;
  await working.pressReload();
  expect(working.calls.reloads).toBe(1);
});

test("urządzenie odmówiło zapisu zmian: strona nie przeładowuje się sama ani na prośbę, dopóki zmiany nie wyjdą", async () => {
  const browser = fakeEnv();
  browser.state.diskRefuses = true;
  // karta w tle, nic w toku: zwykle przeładowałaby się po cichu
  browser.state.hidden = true;
  expect(await newVersionReady(browser.env)).toBe("waiting");
  await browser.show(false);
  expect(browser.calls.reloads).toBe(0);
  // autor prosi sam: dostaje wyjaśnienie, a komunikat z przyciskiem zostaje
  await browser.show(true);
  await browser.pressReload();
  expect(browser.calls.reloads).toBe(0);
  expect(browser.calls.notices.at(-2)?.text).toBe("Jest nowa wersja Skryby.");
  expect(browser.calls.notices.at(-1)?.text).toMatch(/^Zmian, które czekają na wysłanie, nie udało się zapisać na tym urządzeniu, więc przeładowanie by je zgubiło\./);
  // zmiany wyszły na serwer albo dysk znowu przyjmuje zapis: przeładowanie działa
  browser.state.diskRefuses = false;
  await browser.pressReload();
  expect(browser.calls.reloads).toBe(1);
});

test("to, co kończy się samo po naciśnięciu „Przeładuj” albo zniknięciu strony, nie wymaga drugiej próby", async () => {
  // naciśnięcie zabrało fokus z pola, które wtedy się zapisało, albo zamknęło okno: zajętość schodzi po chwili
  const pressed = fakeEnv();
  await newVersionReady(pressed.env);
  pressed.state.busy = true;
  pressed.state.endsSoon = true;
  await pressed.pressReload();
  expect(pressed.calls.pauses).toBe(1);
  expect(pressed.calls.saves).toBe(1);
  expect(pressed.calls.reloads).toBe(1);
  expect(pressed.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby."]);

  // strona zniknęła z ekranu, a otwarty tekst zapisał przy tym ostatnie słowa
  const hidden = fakeEnv();
  await newVersionReady(hidden.env);
  hidden.state.busy = true;
  hidden.state.endsSoon = true;
  await hidden.show(false);
  expect(hidden.calls.reloads).toBe(1);

  // strona, na którą autor patrzy, na nic nie czeka: komunikat pojawia się od razu
  const visible = fakeEnv();
  visible.state.busy = true;
  visible.state.endsSoon = true;
  expect(await newVersionReady(visible.env)).toBe("waiting");
  expect(visible.calls.pauses).toBe(0);
  expect(visible.calls.reloads).toBe(0);
});

test("rejestracja service workera oddaje aplikacji decyzję o przeładowaniu", async () => {
  const browser = fakeEnv();
  let options: { immediate?: boolean; onNeedReload?: () => void } = {};
  watchForUpdates((given) => {
    options = given;
  }, browser.env);
  expect(options.immediate).toBe(true);
  // Bez `onNeedReload` wtyczka przeładowuje stronę sama, gdy tylko nowa wersja ją przejmie.
  expect(options.onNeedReload).toBeTypeOf("function");
  options.onNeedReload?.();
  await settle();
  expect(browser.calls.reloads).toBe(0);
  expect(browser.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby."]);
});

test("nowa wersja na serwerze: aplikacja czeka, aż się pobierze i zmiany będą zapisane, i dopiero wtedy się przeładowuje", async () => {
  const worker = fakeRegistration(true);
  const { env, calls } = fakeEnv({ registration: async () => worker.registration });
  let found = 0;
  const result = checkForUpdate(env, { found: () => found++ });
  await settle();
  expect(found).toBe(1);
  expect(calls.reloads).toBe(0);
  worker.activate();
  expect(await result).toBe("reloading");
  expect(calls.saves).toBe(1);
  expect(calls.reloads).toBe(1);
  expect(calls.notices).toHaveLength(0);
});

test("instalacja nowej wersji się nie udała: odpowiedź zamiast przycisku, który czeka bez końca", async () => {
  const worker = fakeRegistration(true);
  const { env, calls } = fakeEnv({ registration: async () => worker.registration });
  const result = checkForUpdate(env);
  await settle();
  worker.abandon();
  expect(await result).toBe("failed");
  expect(calls.reloads).toBe(0);
});

test("sprawdzenie z przycisku nie przeładowuje strony, gdy autor ma coś w toku albo odszedł od przycisku", async () => {
  const worker = fakeRegistration(true);
  const working = fakeEnv({ registration: async () => worker.registration });
  working.state.busy = true;
  const result = checkForUpdate(working.env);
  await settle();
  worker.activate();
  expect(await result).toBe("waiting");
  expect(working.calls.reloads).toBe(0);
  expect(working.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby."]);

  // drugie sprawdzenie po skończeniu: paczka jest już nowa, strona wciąż działa na starym skrypcie
  const again = fakeEnv({ fetchIndex: async () => page("/assets/index-nowy.js") });
  expect(await checkForUpdate(again.env)).toBe("reloading");
  expect(again.calls.reloads).toBe(1);

  // autor zamknął ustawienia, zanim nowa wersja się pobrała
  const later = fakeRegistration(true);
  const gone = fakeEnv({ registration: async () => later.registration });
  let here = true;
  const pending = checkForUpdate(gone.env, { wanted: () => here });
  await settle();
  here = false;
  later.activate();
  expect(await pending).toBe("waiting");
  expect(gone.calls.reloads).toBe(0);
  expect(gone.calls.notices.map((notice) => notice.text)).toEqual(["Jest nowa wersja Skryby."]);
});

test("nic nowego: bez przeładowania; brak sieci albo wygasłe logowanie to osobna odpowiedź", async () => {
  const same = fakeEnv({ registration: async () => fakeRegistration(false).registration });
  expect(await checkForUpdate(same.env)).toBe("current");
  expect(same.calls.reloads).toBe(0);

  const offline = fakeEnv({ registration: async () => fakeRegistration(false, true).registration });
  expect(await checkForUpdate(offline.env)).toBe("failed");
  expect(offline.calls.reloads).toBe(0);
});

test("karta działa na starszym skrypcie niż strona startowa: przeładowanie, także bez service workera", async () => {
  const stale = fakeEnv({ registration: async () => fakeRegistration(false).registration, fetchIndex: async () => page("/assets/index-nowy.js") });
  expect(await checkForUpdate(stale.env)).toBe("reloading");
  expect(stale.calls.reloads).toBe(1);

  // wersja pokazowa: nie ma service workera, jest tylko strona na serwerze
  const demo = fakeEnv({ fetchIndex: async () => page("/skryba/assets/index-nowy.js"), currentScript: () => "/skryba/assets/index-stary.js" });
  expect(await checkForUpdate(demo.env)).toBe("reloading");
  expect(demo.calls.reloads).toBe(1);
  const demoSame = fakeEnv();
  expect(await checkForUpdate(demoSame.env)).toBe("current");
  const demoOffline = fakeEnv({
    fetchIndex: async () => {
      throw new Error("brak sieci");
    },
  });
  expect(await checkForUpdate(demoOffline.env)).toBe("failed");
});

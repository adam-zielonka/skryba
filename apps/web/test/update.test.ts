import { expect, test } from "vitest";
import { type UpdateEnv, checkForUpdate } from "../src/lib/update.ts";

const page = (script: string) => `<!doctype html><html><head><script type="module" crossorigin src="${script}"></script></head><body></body></html>`;

/** Przeglądarka na niby: liczy przeładowania i pozwala podstawić service workera oraz stronę startową. */
function fakeEnv(overrides: Partial<UpdateEnv> = {}) {
  const calls = { reloads: 0 };
  const env: UpdateEnv = {
    registration: async () => undefined,
    fetchIndex: async () => page("/assets/index-stary.js"),
    currentScript: () => "/assets/index-stary.js",
    reload: () => {
      calls.reloads += 1;
    },
    ...overrides,
  };
  return { env, calls };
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
  const activate = () => {
    worker.state = "activated";
    for (const listener of listeners) listener();
  };
  return { registration: registration as unknown as ServiceWorkerRegistration, activate };
}

test("nowa wersja na serwerze: aplikacja czeka, aż się pobierze, i dopiero wtedy się przeładowuje", async () => {
  const worker = fakeRegistration(true);
  const { env, calls } = fakeEnv({ registration: async () => worker.registration });
  expect(await checkForUpdate(env)).toBe("reloading");
  expect(calls.reloads).toBe(0);
  worker.activate();
  expect(calls.reloads).toBe(1);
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
  const demoSame = fakeEnv();
  expect(await checkForUpdate(demoSame.env)).toBe("current");
  const demoOffline = fakeEnv({
    fetchIndex: async () => {
      throw new Error("brak sieci");
    },
  });
  expect(await checkForUpdate(demoOffline.env)).toBe("failed");
});

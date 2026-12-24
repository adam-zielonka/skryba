import { type Notice, sync } from "../sync.ts";
import { isBusy } from "./busy.ts";

/**
 * Wynik sprawdzenia: aplikacja jest aktualna, właśnie się przeładowuje, nowa wersja czeka, aż autor
 * skończy to, co ma w toku, albo nie dało się sprawdzić.
 */
export type UpdateCheck = "current" | "reloading" | "waiting" | "failed";

/** To, czego sprawdzenie potrzebuje od przeglądarki i od aplikacji; test podstawia własne. */
export interface UpdateEnv {
  /** Rejestracja service workera, jeśli aplikacja go ma (wersja pokazowa nie ma). */
  registration(): Promise<ServiceWorkerRegistration | undefined>;
  /** Świeża strona startowa prosto z serwera albo z paczki, którą trzyma service worker. */
  fetchIndex(): Promise<string>;
  /** Adres głównego skryptu strony, która teraz działa. */
  currentScript(): string | null;
  reload(): void;
  /** Strony nie widać: karta w tle, aplikacja zwinięta albo zgaszony ekran. */
  hidden(): boolean;
  /** Autor ma coś w toku: niezapisany akapit, otwarty zapisek, nagranie (`lib/busy.ts`). */
  busy(): boolean;
  /** Czeka na zapis zmian autora; fałsz, gdy urządzenie odmówiło zapisu i zmiany żyją tylko w tej karcie. */
  saved(): Promise<boolean>;
  notify(notice: Notice): void;
  /** Woła `run` za każdym razem, gdy strona znika z ekranu. */
  onHide(run: () => void): void;
  /** Krótka chwila: tyle potrzeba, żeby skończyło się to, co kończy samo naciśnięcie albo zniknięcie strony. */
  pause(): Promise<void>;
}

/** Ten, kto kazał sprawdzić (przycisk w ustawieniach). */
export interface UpdateWatcher {
  /** Nowa wersja jest i właśnie się pobiera. */
  found?(): void;
  /** Czy autor wciąż czeka na wynik. Kto odszedł od przycisku, nie spodziewa się już przeładowania. */
  wanted?(): boolean;
}

const ENTRY = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

/** Przeglądarka i aplikacja naprawdę; test podmienia w niej samo przeładowanie. */
export const browserEnv: UpdateEnv = {
  registration: async () => ("serviceWorker" in navigator ? navigator.serviceWorker.getRegistration() : undefined),
  fetchIndex: async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}index.html`, { cache: "no-store" });
    if (!response.ok) throw new Error("Strona startowa niedostępna.");
    return response.text();
  },
  currentScript: () => document.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null,
  reload: () => location.reload(),
  hidden: () => document.visibilityState === "hidden",
  busy: isBusy,
  saved: () => sync().saved(),
  notify: (notice) => sync().notify(notice),
  // Dopiero po pozostałych nasłuchach tego zdarzenia: edytor właśnie w nich zapisuje ostatnie słowa.
  onHide: (run) => document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && setTimeout(run, 0)),
  pause: () => new Promise((resolve) => setTimeout(resolve, 100)),
};

/** Co aplikacja wie o nowej wersji w tej karcie. */
interface Watch {
  /** Autor sam kazał sprawdzić i czeka na wynik: tylko wtedy wolno przeładować stronę, na którą patrzy. */
  asked: (() => boolean) | null;
  /** Nasłuch na zniknięcie strony z ekranu już jest założony. */
  armed: boolean;
  /** Przeładowanie zlecone; drugiego nie trzeba. */
  leaving: boolean;
}

const watches = new WeakMap<UpdateEnv, Watch>();

function watchOf(env: UpdateEnv): Watch {
  let watch = watches.get(env);
  if (!watch) {
    watch = { asked: null, armed: false, leaving: false };
    watches.set(env, watch);
  }
  return watch;
}

/** Tyle krótkich chwil `leave` czeka, aż skończy się to, co autor miał w toku. */
const PAUSES = 4;

/**
 * Przeładowuje stronę, jeśli wolno: nic nie jest w toku, a wszystko, co autor zmienił, leży już na
 * urządzeniu. `allowed` mówi, czy chwila jest dobra: strony nie widać albo autor sam o to poprosił.
 */
async function leave(env: UpdateEnv, allowed: () => boolean): Promise<"left" | "busy" | "unsaved"> {
  const watch = watchOf(env);
  const free = () => !env.busy() && allowed();
  // To, co autor ma w toku, często kończy się samo w tej właśnie chwili: naciśnięcie „Przeładuj”
  // zabiera fokus z pola, które wtedy się zapisuje, albo zamyka okno, a strona znikająca z ekranu
  // zapisuje otwarty tekst. Zajętość schodzi wtedy dopiero po chwili, więc odmowa na nią czeka.
  for (let tries = 0; tries < PAUSES && !watch.leaving && env.busy() && allowed(); tries++) await env.pause();
  if (watch.leaving) return "left";
  if (!free()) return "busy";
  // Urządzenie odmówiło zapisu: po przeładowaniu nie byłoby zmian, które jeszcze nie wyszły na serwer.
  if (!(await env.saved())) return "unsaved";
  // Zapis trwa chwilę: w tym czasie autor mógł wrócić do strony albo coś zacząć.
  if (watch.leaving) return "left";
  if (!free()) return "busy";
  watch.leaving = true;
  env.reload();
  return "left";
}

/** Komunikat z „Przeładuj” i ciche przeładowanie, gdy strona następnym razem zniknie z ekranu, a nic nie będzie w toku. */
function tell(env: UpdateEnv): void {
  const watch = watchOf(env);
  env.notify({ text: "Jest nowa wersja Skryby.", sticky: true, action: { label: "Przeładuj", run: () => void reloadNow(env) } });
  if (watch.armed) return;
  watch.armed = true;
  env.onHide(() => void leave(env, () => env.hidden()));
}

/** „Przeładuj” z komunikatu. Autor prosi sam, ale i wtedy nie ginie to, co ma w toku. */
async function reloadNow(env: UpdateEnv): Promise<void> {
  const outcome = await leave(env, () => true);
  if (outcome === "left") return;
  // Komunikat z przyciskiem zniknął po kliknięciu: wraca, żeby było czym przeładować po skończeniu.
  tell(env);
  env.notify({
    text:
      outcome === "unsaved"
        ? "Zmian, które czekają na wysłanie, nie udało się zapisać na tym urządzeniu, więc przeładowanie by je zgubiło. Poczekaj, aż wyjdą na serwer, a potem wybierz „Przeładuj”."
        : "Masz coś w toku: niezapisany tekst, otwarty zapisek, nagranie albo rozmowę z Claude. Dokończ to, a potem wybierz „Przeładuj”.",
  });
}

/**
 * Nowa wersja przejęła tę kartę. Strona, na którą autor patrzy albo w której coś robi, nie
 * przeładowuje się sama: dostaje komunikat z „Przeładuj”, a przeładowanie czeka, aż strona zniknie
 * z ekranu i nic nie będzie w toku. Strona w tle, w której nic się nie dzieje, przeładowuje się od razu.
 */
export async function newVersionReady(env: UpdateEnv = browserEnv): Promise<"reloading" | "waiting"> {
  const watch = watchOf(env);
  if ((await leave(env, () => env.hidden() || watch.asked?.() === true)) === "left") return "reloading";
  tell(env);
  return "waiting";
}

/** Rejestracja service workera z wtyczki PWA (`registerSW` z `virtual:pwa-register`). */
type RegisterSW = (options: { immediate?: boolean; onNeedReload?: () => void }) => unknown;

/**
 * Rejestruje service workera. Wtyczka w trybie `autoUpdate` sama przeładowałaby stronę, gdy tylko
 * nowa wersja przejmie kartę, także w pół zdania; `onNeedReload` oddaje tę decyzję aplikacji.
 */
export function watchForUpdates(register: RegisterSW, env: UpdateEnv = browserEnv): void {
  register({ immediate: true, onNeedReload: () => void newVersionReady(env) });
}

/** Czeka, aż nowy service worker przejmie stronę (prawda) albo przeglądarka go porzuci (fałsz). */
function settled(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const look = () => {
      if (worker.state === "activated") resolve(true);
      if (worker.state === "redundant") resolve(false);
    };
    worker.addEventListener("statechange", look);
    look();
  });
}

/**
 * Sprawdza od razu, czy serwer ma nowszą aplikację, zamiast czekać, aż przeglądarka zrobi to sama
 * (robi to przy otwarciu strony, a aplikacja przypięta do ekranu telefonu potrafi nie otwierać jej dniami).
 * Nowa wersja pobiera się, a strona przeładowuje się, gdy zmiany autora są zapisane i nic nie jest w toku.
 */
export async function checkForUpdate(env: UpdateEnv = browserEnv, watcher: UpdateWatcher = {}): Promise<UpdateCheck> {
  const watch = watchOf(env);
  watch.asked = watcher.wanted ?? (() => true);
  try {
    return await check(env, watcher);
  } finally {
    watch.asked = null;
  }
}

async function check(env: UpdateEnv, watcher: UpdateWatcher): Promise<UpdateCheck> {
  let registration: ServiceWorkerRegistration | undefined;
  try {
    registration = await env.registration();
    await registration?.update();
  } catch {
    // Brak sieci albo wygasłe logowanie: serwer nie oddał pliku service workera.
    return "failed";
  }
  const fresh = registration?.installing ?? registration?.waiting;
  if (fresh) {
    watcher.found?.();
    // Nowy service worker pobiera paczkę i sam przejmuje stronę. Gdy instalacja się nie uda
    // (zerwane pobieranie), przeglądarka go porzuca i zostaje poprzednia wersja.
    return (await settled(fresh)) ? newVersionReady(env) : "failed";
  }
  // Paczka jest aktualna, ale otwarta karta może wciąż działać na starszym skrypcie
  // (albo, jak w wersji pokazowej, service workera nie ma wcale): porównaj stronę startową.
  let stale = false;
  try {
    const entry = ENTRY.exec(await env.fetchIndex())?.[1];
    const running = env.currentScript();
    stale = Boolean(entry && running && entry !== running);
  } catch {
    return registration ? "current" : "failed";
  }
  return stale ? newVersionReady(env) : "current";
}

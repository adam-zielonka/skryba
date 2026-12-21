/** Wynik sprawdzenia: aplikacja jest aktualna, właśnie się przeładowuje albo nie dało się sprawdzić. */
export type UpdateCheck = "current" | "reloading" | "failed";

/** To, czego sprawdzenie potrzebuje od przeglądarki; test podstawia własne. */
export interface UpdateEnv {
  /** Rejestracja service workera, jeśli aplikacja go ma (wersja pokazowa nie ma). */
  registration(): Promise<ServiceWorkerRegistration | undefined>;
  /** Świeża strona startowa prosto z serwera albo z paczki, którą trzyma service worker. */
  fetchIndex(): Promise<string>;
  /** Adres głównego skryptu strony, która teraz działa. */
  currentScript(): string | null;
  reload(): void;
}

const ENTRY = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

const browserEnv: UpdateEnv = {
  registration: async () => ("serviceWorker" in navigator ? navigator.serviceWorker.getRegistration() : undefined),
  fetchIndex: async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}index.html`, { cache: "no-store" });
    if (!response.ok) throw new Error("Strona startowa niedostępna.");
    return response.text();
  },
  currentScript: () => document.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null,
  reload: () => location.reload(),
};

/**
 * Sprawdza od razu, czy serwer ma nowszą aplikację, zamiast czekać, aż przeglądarka zrobi to sama
 * (robi to przy otwarciu strony, a aplikacja przypięta do ekranu telefonu potrafi nie otwierać jej dniami).
 * Nowa wersja pobiera się i strona przeładowuje się sama.
 */
export async function checkForUpdate(env: UpdateEnv = browserEnv): Promise<UpdateCheck> {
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
    // Nowy service worker pobiera paczkę i sam przejmuje stronę; przeładowanie pokazuje nową wersję.
    if (fresh.state === "activated") env.reload();
    else fresh.addEventListener("statechange", () => fresh.state === "activated" && env.reload());
    return "reloading";
  }
  // Paczka jest aktualna, ale otwarta karta może wciąż działać na starszym skrypcie
  // (albo, jak w wersji pokazowej, service workera nie ma wcale): porównaj stronę startową.
  try {
    const entry = ENTRY.exec(await env.fetchIndex())?.[1];
    const running = env.currentScript();
    if (entry && running && entry !== running) {
      env.reload();
      return "reloading";
    }
  } catch {
    return registration ? "current" : "failed";
  }
  return "current";
}

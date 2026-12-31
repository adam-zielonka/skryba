import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "writing" }
  | ({ name: "journal" } & JournalScope)
  | ({ name: "shelf"; shelf: string } & JournalScope)
  | { name: "work"; workId: string; /** Zapytanie, którego trafienia mają być wyróżnione w tekście. */ find?: string; /** Położenie w treści, od którego zacząć: trafienie albo samo miejsce, bez zapytania. */ at?: number }
  | { name: "inbox" }
  | { name: "settings"; section?: SettingsSection }
  | { name: "stats"; /** Podsumowanie tego roku zamiast zwykłego widoku statystyk. */ year?: number }
  | { name: "search"; query?: string };

/**
 * Co widok dziennika pokazuje zamiast całej listy. Jest w adresie, a nie w stanie widoku, żeby „wstecz”
 * z otwartego wpisu wracało do tego samego miejsca albo przeglądu, a nie do wszystkich wpisów.
 */
export interface JournalScope {
  /** Tylko wpisy z tego miejsca pisania, w dowolnej jego pisowni. */
  place?: string;
  /** Przegląd okresu zamiast listy: rok (`RRRR`) albo miesiąc (`RRRR-MM`). */
  review?: string;
}

const PERIOD = /^\d{4}(-(0[1-9]|1[0-2]))?$/;

function scopeOf(segments: string[], extra: string): JournalScope {
  if (segments[0] === "przeglad" && PERIOD.test(segments[1] ?? "")) return { review: segments[1] as string };
  const place = new URLSearchParams(extra).get("miejsce")?.trim();
  return place ? { place } : {};
}

function scopeSuffix(scope: JournalScope): string {
  if (scope.review && PERIOD.test(scope.review)) return `/przeglad/${scope.review}`;
  return scope.place?.trim() ? `?miejsce=${encodeURIComponent(scope.place.trim())}` : "";
}

export const SETTINGS_SECTIONS = ["wyglad", "pisanie", "skroty", "urzadzenie", "biblioteka", "kopie", "claude", "kosz", "serwer", "o-projekcie"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Ustawienia i statystyki otwierają się jako okno nad widokiem, z którego przyszedł autor. */
export function isOverlay(route: Route): boolean {
  return route.name === "settings" || route.name === "stats" || route.name === "search";
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parse(hash: string): Route {
  const [path = "", extra = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  const arg = parts[1] ? decode(parts[1]) : "";
  if (parts[0] === "w" && arg) {
    const params = new URLSearchParams(extra);
    const find = params.get("szukaj")?.trim();
    // Położenie liczy się także bez zapytania: źródło odpowiedzi bez dosłownego cytatu wskazuje samo miejsce.
    const mark = params.get("m");
    const at = mark ? Number(mark) : Number.NaN;
    return { name: "work", workId: arg, ...(find ? { find } : {}), ...(Number.isInteger(at) && at >= 0 ? { at } : {}) };
  }
  if (parts[0] === "szukaj") return arg ? { name: "search", query: arg } : { name: "search" };
  if (parts[0] === "z" && arg) return { name: "shelf", shelf: arg, ...scopeOf(parts.slice(2), extra) };
  if (parts[0] === "pisanie") return { name: "writing" };
  if (parts[0] === "dziennik") return { name: "journal", ...scopeOf(parts.slice(1), extra) };
  if (parts[0] === "zebrane" || parts[0] === "skrzynka") return { name: "inbox" };
  if (parts[0] === "ustawienia") {
    const section = SETTINGS_SECTIONS.find((id) => id === arg);
    return section ? { name: "settings", section } : { name: "settings" };
  }
  if (parts[0] === "statystyki") {
    // Rok w adresie ma cztery cyfry; cokolwiek innego to zwykłe statystyki.
    return /^[1-9]\d{3}$/.test(arg) ? { name: "stats", year: Number(arg) } : { name: "stats" };
  }
  return { name: "home" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "work": {
      const base = `#/w/${encodeURIComponent(route.workId)}`;
      const extra = [route.find ? `szukaj=${encodeURIComponent(route.find)}` : "", route.at !== undefined ? `m=${route.at}` : ""].filter(Boolean).join("&");
      return extra ? `${base}?${extra}` : base;
    }
    case "search":
      return route.query ? `#/szukaj/${encodeURIComponent(route.query)}` : "#/szukaj";
    case "shelf":
      return `#/z/${encodeURIComponent(route.shelf)}${scopeSuffix(route)}`;
    case "writing":
      return "#/pisanie";
    case "journal":
      return `#/dziennik${scopeSuffix(route)}`;
    case "inbox":
      return "#/zebrane";
    case "settings":
      return route.section ? `#/ustawienia/${route.section}` : "#/ustawienia";
    case "stats":
      return route.year ? `#/statystyki/${route.year}` : "#/statystyki";
    case "home":
      return "#/";
  }
}

/** Trasa zapisana w adresie; nieznany adres to strona główna. */
export function routeOf(hash: string): Route {
  return parse(hash);
}

export function go(route: Route): void {
  location.hash = href(route);
  // Znacznik od razu, nie dopiero przy zdarzeniu: następna zmiana adresu może przyjść przed nim.
  track();
}

/** Zmienia adres bez dokładania kroku do historii przeglądarki: „wstecz” wraca tam, skąd autor przyszedł. */
export function replaceRoute(route: Route): void {
  const target = href(route);
  if (location.hash === target) return;
  // Wpis, który przestaje być oknem, nie ma już drogi powrotnej do pilnowania. Pokazuje odtąd co innego, więc
  // dostanie nowy znacznik wizyty; to, co leży w historii pod nim, zostaje, czym było.
  const from = stepOf(history.state)?.from;
  history.replaceState(isOverlay(route) ? history.state : { skryba: from ? { from } : {} }, "", target);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

let cached: { hash: string; route: Route } = { hash: location.hash, route: parse(location.hash) };

/** Trasa, na której aplikacja jest w tej chwili. */
export function currentRoute(): Route {
  return current();
}

function current(): Route {
  if (cached.hash !== location.hash) cached = { hash: location.hash, route: parse(location.hash) };
  return cached.route;
}

/**
 * Znacznik wpisu w historii przeglądarki (`history.state`). Okno otwarte z aplikacji pamięta w nim,
 * ile kroków wstecz leży widok, z którego wyszło, i jaki to był widok. Dzięki temu zamknięcie okna
 * cofa historię, zamiast dokładać do niej krok, który „wstecz” zamieniałby z powrotem w okno.
 */
interface Step {
  /** Tyle kroków wstecz leży widok spod okna. */
  under?: number;
  /** Adres tego widoku. */
  base?: string;
  /** Znacznik wizyty: pod nim widok trzyma to, do czego „wstecz” ma wrócić (`lib/visit.ts`). */
  id?: string;
  /** Adres, z którego autor przeszedł do tego wpisu, czyli wpisu leżącego w historii tuż pod nim. */
  from?: string;
}

let serial = 0;

/** Znacznik nie może powtórzyć się po przeładowaniu strony: wpisy historii je przeżywają, licznik nie. */
function newId(): string {
  serial += 1;
  return `${Date.now().toString(36)}.${serial}`;
}

function stepOf(state: unknown): Step | null {
  const step = state && typeof state === "object" ? (state as { skryba?: unknown }).skryba : null;
  return step && typeof step === "object" ? (step as Step) : null;
}

/** Wpis, na którym aplikacja stała przed chwilą: od niego liczy się droga powrotna nowego okna. */
let last: { route: Route; step: Step } = { route: current(), step: {} };

/**
 * Każdy wpis historii dostaje znacznik, gdy aplikacja staje na nim pierwszy raz. Wpis bez znacznika
 * jest więc nowym krokiem (kliknięty odnośnik, `go`), a powrót do znanego wpisu niczego nie zmienia.
 */
function track(start = false): void {
  const route = current();
  let step = stepOf(history.state);
  if (!step) {
    step = !isOverlay(route) ? {} : !isOverlay(last.route) ? { under: 1, base: href(last.route) } : last.step.under ? { under: last.step.under + 1, base: last.step.base } : {};
    // Wpis, od którego aplikacja startuje, nie ma pod sobą niczego, co byłoby jej widokiem.
    if (!start) step.from = href(last.route);
  }
  if (!step.id) {
    step = { ...step, id: newId() };
    history.replaceState({ skryba: step }, "");
  }
  last = { route, step };
}

/**
 * Aplikacja właśnie wystartowała pod bieżącym adresem (świeże otwarcie, przeładowanie strony):
 * wpis, na którym stoi, nie jest krokiem zrobionym w aplikacji. Wołane przed pierwszym rysowaniem.
 */
export function startHere(): void {
  last = { route: current(), step: {} };
  track(true);
}

startHere();
window.addEventListener("hashchange", () => track());

/**
 * Znacznik wizyty: wpisu historii, na którym aplikacja stoi. Nowy krok (odnośnik, `go`) i adres zastąpiony
 * innym widokiem dostają nowy, a „wstecz” i „dalej” wracają do dawnego.
 */
export function currentVisit(): string {
  // Adres mógł zmienić się przed chwilą, a zdarzenie o tym jeszcze nie przyszło.
  track();
  return last.step.id ?? "";
}

/** Widok, z którego autor przeszedł tutaj, czyli ten, do którego prowadzi „wstecz”. `null`, gdy aplikacja tego nie wie. */
export function cameFrom(): Route | null {
  track();
  const from = last.step.from;
  return from === undefined ? null : parse(from);
}

let returning: ReturnType<typeof setTimeout> | undefined;

/**
 * Powrót do widoku, z którego autor tu przyszedł: gdy w historii tuż pod spodem leży `to`, cofa historię, więc
 * widok wraca w stanie, w jakim został (`lib/visit.ts`), a „wstecz” nie prowadzi potem z powrotem tutaj.
 * W każdym innym razie to zwykłe przejście.
 */
export function goBackTo(to: Route): void {
  if (returning !== undefined) return;
  const from = cameFrom();
  if (!from || href(from) !== href(to)) {
    go(to);
    return;
  }
  const settle = () => {
    clearTimeout(returning);
    returning = undefined;
    window.removeEventListener("hashchange", settle);
    // Historia się nie cofnęła albo pod spodem leżało już co innego: autor i tak ma trafić tam, dokąd szedł.
    if (href(current()) !== href(to)) go(to);
  };
  window.addEventListener("hashchange", settle);
  returning = setTimeout(settle, 500);
  history.back();
}

/** Powrót jest w drodze: historia cofa się chwilę po `goBackTo`, a adres przez ten czas jest jeszcze dawny. */
export function isReturning(): boolean {
  return returning !== undefined;
}

/** Czy `goBackTo(to)` cofnie historię, zamiast dokładać do niej krok. */
export function isBehind(to: Route): boolean {
  const from = cameFrom();
  return from !== null && href(from) === href(to);
}

let closing: ReturnType<typeof setTimeout> | undefined;

/**
 * Zamyka okno nad widokiem (ustawienia, statystyki, wyszukiwanie) bez nowego kroku w historii.
 * Okno otwarte z aplikacji cofa historię do widoku, z którego wyszło, więc „wstecz” po zamknięciu
 * nie otwiera go z powrotem. Okno otwarte z adresu (zakładka, przeładowanie strony) albo takie, pod
 * którym jest już inny widok, zastępuje swój wpis widokiem spod spodu.
 */
export function closeOverlay(under: Route): void {
  // Drugie „zamknij”, zanim przeglądarka zdążyła cofnąć historię, cofnęłoby ją o krok za daleko.
  if (closing !== undefined) return;
  // Adres mógł zmienić się przed chwilą, a zdarzenie o tym jeszcze nie przyszło: znacznik ma być aktualny.
  track();
  const step = stepOf(history.state);
  if (!step?.under || !Number.isInteger(step.under) || step.under < 1 || step.base !== href(under)) {
    replaceRoute(under);
    return;
  }
  const settle = () => {
    clearTimeout(closing);
    closing = undefined;
    window.removeEventListener("hashchange", settle);
    // Historia nie cofnęła się do zwykłego widoku (albo wcale): okno i tak ma się zamknąć.
    if (isOverlay(current())) replaceRoute(under);
  };
  window.addEventListener("hashchange", settle);
  closing = setTimeout(settle, 500);
  history.go(-step.under);
}

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current);
}

/** Znacznik wizyty pod bieżącym adresem (`currentVisit`). */
export function useVisit(): string {
  return useSyncExternalStore(subscribe, currentVisit);
}

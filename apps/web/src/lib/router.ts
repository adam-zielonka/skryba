import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "writing" }
  | { name: "journal" }
  | { name: "shelf"; shelf: string }
  | { name: "work"; workId: string; /** Zapytanie, którego trafienia mają być wyróżnione w tekście. */ find?: string; /** Położenie trafienia, od którego zacząć. */ at?: number }
  | { name: "inbox" }
  | { name: "settings"; section?: SettingsSection }
  | { name: "stats" }
  | { name: "search"; query?: string };

export const SETTINGS_SECTIONS = ["wyglad", "pisanie", "urzadzenie", "biblioteka", "claude", "kosz", "o-projekcie"] as const;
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
    const at = Number(params.get("m"));
    return { name: "work", workId: arg, ...(find ? { find, ...(Number.isInteger(at) && at >= 0 ? { at } : {}) } : {}) };
  }
  if (parts[0] === "szukaj") return arg ? { name: "search", query: arg } : { name: "search" };
  if (parts[0] === "z" && arg) return { name: "shelf", shelf: arg };
  if (parts[0] === "pisanie") return { name: "writing" };
  if (parts[0] === "dziennik") return { name: "journal" };
  if (parts[0] === "zebrane" || parts[0] === "skrzynka") return { name: "inbox" };
  if (parts[0] === "ustawienia") {
    const section = SETTINGS_SECTIONS.find((id) => id === arg);
    return section ? { name: "settings", section } : { name: "settings" };
  }
  if (parts[0] === "statystyki") return { name: "stats" };
  return { name: "home" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "work": {
      const base = `#/w/${encodeURIComponent(route.workId)}`;
      if (!route.find) return base;
      return `${base}?szukaj=${encodeURIComponent(route.find)}${route.at !== undefined ? `&m=${route.at}` : ""}`;
    }
    case "search":
      return route.query ? `#/szukaj/${encodeURIComponent(route.query)}` : "#/szukaj";
    case "shelf":
      return `#/z/${encodeURIComponent(route.shelf)}`;
    case "writing":
      return "#/pisanie";
    case "journal":
      return "#/dziennik";
    case "inbox":
      return "#/zebrane";
    case "settings":
      return route.section ? `#/ustawienia/${route.section}` : "#/ustawienia";
    case "stats":
      return "#/statystyki";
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
}

/** Zmienia adres bez dokładania kroku do historii przeglądarki: „wstecz” wraca tam, skąd autor przyszedł. */
export function replaceRoute(route: Route): void {
  const target = href(route);
  if (location.hash === target) return;
  history.replaceState(history.state, "", target);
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

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current);
}

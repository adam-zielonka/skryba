import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "writing" }
  | { name: "journal" }
  | { name: "shelf"; shelf: string }
  | { name: "work"; workId: string }
  | { name: "inbox" }
  | { name: "settings"; section?: SettingsSection }
  | { name: "stats" };

export const SETTINGS_SECTIONS = ["wyglad", "pisanie", "urzadzenie", "biblioteka", "claude", "kosz", "o-projekcie"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Ustawienia i statystyki otwierają się jako okno nad widokiem, z którego przyszedł autor. */
export function isOverlay(route: Route): boolean {
  return route.name === "settings" || route.name === "stats";
}

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const arg = parts[1] ? decodeURIComponent(parts[1]) : "";
  if (parts[0] === "w" && arg) return { name: "work", workId: arg };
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
    case "work":
      return `#/w/${encodeURIComponent(route.workId)}`;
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

export function go(route: Route): void {
  location.hash = href(route);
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

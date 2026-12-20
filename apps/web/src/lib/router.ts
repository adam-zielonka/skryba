import { useSyncExternalStore } from "react";

export type Route =
  | { name: "library" }
  | { name: "work"; workId: string }
  | { name: "inbox" }
  | { name: "settings" };

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "w" && parts[1]) return { name: "work", workId: decodeURIComponent(parts[1]) };
  if (parts[0] === "skrzynka") return { name: "inbox" };
  if (parts[0] === "ustawienia") return { name: "settings" };
  return { name: "library" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "work":
      return `#/w/${encodeURIComponent(route.workId)}`;
    case "inbox":
      return "#/skrzynka";
    case "settings":
      return "#/ustawienia";
    case "library":
      return "#/";
  }
}

export function go(route: Route): void {
  location.hash = href(route);
}

let cached: { hash: string; route: Route } = { hash: location.hash, route: parse(location.hash) };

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

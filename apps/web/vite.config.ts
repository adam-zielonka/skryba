import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { NEW_CAPTURE_PARAM, NEW_CAPTURE_VALUE, SHARE_PARAMS } from "./src/lib/share-params.ts";

/** Dane do sekcji „O projekcie”: z głównego package.json, żeby fork zmieniał je w jednym miejscu. */
export function projectInfo() {
  const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  let commit = process.env.GITHUB_SHA?.slice(0, 7) ?? "";
  if (!commit) {
    try {
      commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      // Budowanie poza repozytorium: wersja bez numeru zatwierdzenia.
    }
  }
  return {
    version: String(pkg.version ?? ""),
    commit,
    license: String(pkg.license ?? ""),
    repository: String(pkg.repository?.url ?? "").replace(/\.git$/, ""),
    demo: String(pkg.homepage ?? ""),
  };
}

// Tryb „demo” buduje wersję pokazową: bez serwera, z przykładowymi tekstami.
// Domyślnie pod ścieżką /skryba/ (wspólny podgląd, GitHub Pages); inną podaje SKRYBA_BASE.
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  const base = demo ? (process.env.SKRYBA_BASE ?? "/skryba/") : "/";
  return {
    base,
    define: { __DEMO__: JSON.stringify(demo), __PROJECT__: JSON.stringify(projectInfo()) },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        disable: demo,
        registerType: "autoUpdate",
        injectRegister: null,
        includeAssets: ["favicon.svg", "apple-touch-icon.png"],
        manifest: {
          name: "Skryba",
          short_name: "Skryba",
          description: "Prywatny warsztat pisarski",
          lang: "pl",
          start_url: base,
          scope: base,
          display: "standalone",
          background_color: "#f7f3ea",
          theme_color: "#f7f3ea",
          icons: [
            { src: "icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
          // Skróty pod ikoną zainstalowanej aplikacji (Android, Chrome i Edge na komputerze; iPhone ich nie pokazuje).
          shortcuts: [
            { name: "Nowy zapisek", url: `${base}?${NEW_CAPTURE_PARAM}=${NEW_CAPTURE_VALUE}`, icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
            { name: "Zebrane", url: `${base}#/zebrane`, icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
            { name: "Szukaj", url: `${base}#/szukaj`, icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
          ],
          // Skryba w systemowym „Udostępnij”: tekst albo adres strony otwiera okno nowego zapisku (`lib/shared.ts`).
          // To zwykłe otwarcie adresu z treścią w zapytaniu; zapisek powstaje dopiero po „Zapisz” autora. Dopóki
          // stronę podaje service worker, zapytanie nie wychodzi z urządzenia. Bez niego (pierwsze otwarcie,
          // przeglądarka, która go wyłączyła) adres z treścią idzie do pośrednika i serwera jak każdy inny,
          // a bardzo długi może tam zostać odrzucony.
          // `enctype` jest domyślne także bez wpisu, ale Chrome zgłasza jego brak jako błąd manifestu.
          share_target: { action: base, method: "GET", enctype: "application/x-www-form-urlencoded", params: SHARE_PARAMS },
        },
        workbox: {
          // Z krojów pisma w pamięci podręcznej lądują tylko zestawy łacińskie; reszta doczyta się w razie potrzeby.
          globPatterns: ["**/*.{js,css,html,svg,png}", "**/*-latin-wght-*.woff2", "**/*-latin-ext-wght-*.woff2"],
          navigateFallback: `${base}index.html`,
          // /cdn-cgi/ to adresy Cloudflare, m.in. powrót z logowania Access: muszą trafić do sieci,
          // inaczej aplikacja z pamięci podręcznej przechwyci je i logowanie nigdy się nie dokończy.
          navigateFallbackDenylist: [/^\/api\//, /^\/healthz/, /^\/cdn-cgi\//],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: {
      port: 5174,
      proxy: { "/api": { target: "http://127.0.0.1:3004", ws: true } },
    },
    build: { target: "es2022", sourcemap: false },
  };
});

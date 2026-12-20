import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Tryb „demo” buduje wersję pokazową: bez serwera, z przykładowymi tekstami,
// pod ścieżką /skryba/ wspólnego podglądu.
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  const base = demo ? "/skryba/" : "/";
  return {
    base,
    define: { __DEMO__: JSON.stringify(demo) },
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
        },
        workbox: {
          // Z krojów pisma w pamięci podręcznej lądują tylko zestawy łacińskie; reszta doczyta się w razie potrzeby.
          globPatterns: ["**/*.{js,css,html,svg,png}", "**/*-latin-wght-*.woff2", "**/*-latin-ext-wght-*.woff2"],
          navigateFallback: `${base}index.html`,
          navigateFallbackDenylist: [/^\/api\//, /^\/healthz/],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    server: {
      port: 5174,
      proxy: { "/api": { target: "http://127.0.0.1:3004", ws: true } },
    },
    build: { target: "es2022", sourcemap: false },
  };
});

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: {
    __DEMO__: "true",
    __PROJECT__: JSON.stringify({ version: "0.0.0", commit: "abc1234", license: "MIT", repository: "https://example.org/skryba", demo: "https://example.org/demo/" }),
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "jsdom",
    setupFiles: ["test/setup.ts"],
    css: false,
    testTimeout: 20_000,
  },
});

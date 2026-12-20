import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: { __DEMO__: "true" },
  test: {
    environment: "jsdom",
    setupFiles: ["test/setup.ts"],
    css: false,
    testTimeout: 20_000,
  },
});

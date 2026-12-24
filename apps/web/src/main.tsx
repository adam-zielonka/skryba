import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App.tsx";
import { AppFailed, ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { remoteBackend } from "./backend/remote.ts";
import { resumePlace } from "./lib/place.ts";
import { watchPrefs } from "./lib/prefs.ts";
import { catchShared } from "./lib/shared.ts";
import { watchTheme } from "./lib/theme.ts";
import { watchForUpdates } from "./lib/update.ts";
import { initSync } from "./sync.ts";
import "./styles.css";

async function boot(): Promise<void> {
  // Zanim cokolwiek się narysuje: udostępniona treść idzie z adresu do szkicu zapisku, a okno zapisku
  // otworzy się nad widokiem, który zaraz przywróci `resumePlace` (adres z udostępnienia nie ma własnego).
  catchShared();
  watchPrefs();
  watchTheme();
  resumePlace();
  // Wersja pokazowa ładuje swój „serwer” osobno, żeby nie obciążał prawdziwej aplikacji.
  const backend = __DEMO__ ? (await import("./backend/demo.ts")).createDemoBackend() : remoteBackend;
  const sync = initSync(backend);
  const root = document.getElementById("root");
  if (!root) throw new Error("Brak elementu #root.");
  createRoot(root).render(
    <StrictMode>
      {/* Widoki mają własne zabezpieczenie w App; to łapie błąd w samej powłoce, żeby nie została pusta strona. */}
      <ErrorBoundary resetKey="aplikacja" fallback={(retry) => <AppFailed retry={retry} />}>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
  await sync.start();
  if (!__DEMO__) watchForUpdates(registerSW);
}

void boot();

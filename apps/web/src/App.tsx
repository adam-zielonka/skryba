import { Feather, PenLine, X } from "lucide-react";
import { useEffect, useState } from "react";
import { CaptureSheet } from "./components/Capture.tsx";
import { Inbox } from "./components/Inbox.tsx";
import { Library } from "./components/Library.tsx";
import { Settings } from "./components/Settings.tsx";
import { WorkView } from "./components/WorkView.tsx";
import { Hint, Spinner } from "./components/ui.tsx";
import { go, useRoute } from "./lib/router.ts";
import { sync, useSync } from "./sync.ts";

export function App() {
  const state = useSync();
  const route = useRoute();
  const [capturing, setCapturing] = useState(false);
  const demo = sync().backend.demo;

  const work = route.name === "work" ? state.library.works[route.workId] : undefined;

  // Adres nieistniejącego lub wyrzuconego utworu prowadzi z powrotem do biblioteki.
  useEffect(() => {
    if (state.ready && route.name === "work" && (!work || work.trashed)) go({ name: "library" });
  }, [state.ready, route.name, work]);

  useEffect(() => {
    document.title = work ? `${work.title || "Bez tytułu"} — Skryba` : "Skryba";
  }, [work]);

  if (!state.ready) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        {state.needsNetwork ? (
          <div className="max-w-sm space-y-3">
            <p className="font-serif text-2xl font-semibold">Skryba</p>
            <Hint>
              Pierwsze uruchomienie na tym urządzeniu wymaga połączenia z serwerem, żeby pobrać bibliotekę. Potem pisać
              można także bez sieci.
            </Hint>
            {state.link === "auth" ? (
              <a className="btn-primary" href="/api/login">Zaloguj się ponownie</a>
            ) : (
              <button type="button" className="btn-primary" onClick={() => location.reload()}>Spróbuj ponownie</button>
            )}
          </div>
        ) : (
          <Spinner label="Otwieram bibliotekę…" />
        )}
      </div>
    );
  }

  const onLibrary = route.name === "library";
  return (
    <div className="flex h-full flex-col">
      {demo && (
        <p className="bg-ink px-4 py-1.5 text-center text-xs font-medium text-paper">
          Wersja pokazowa z przykładowymi tekstami. Zmiany znikają po odświeżeniu strony, a odpowiedzi Claude są przykładowe.
        </p>
      )}
      {state.link === "auth" && (
        <p className="flex flex-wrap items-center justify-center gap-3 bg-warn-soft px-4 py-2 text-sm text-warn" role="alert">
          Logowanie wygasło. Twoje zmiany są bezpieczne na tym urządzeniu i wyślą się po zalogowaniu.
          <a className="btn" href="/api/login">Zaloguj się ponownie</a>
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div className={`min-h-0 w-full min-[900px]:block min-[900px]:w-[21rem] min-[900px]:shrink-0 min-[900px]:border-r min-[900px]:border-line ${onLibrary ? "" : "hidden"}`}>
          <Library route={route} />
        </div>
        <main className={`min-h-0 min-w-0 flex-1 ${onLibrary ? "hidden min-[900px]:block" : ""}`}>
          {route.name === "work" && work && !work.trashed && <WorkView key={work.id} work={work} />}
          {route.name === "inbox" && <Inbox />}
          {route.name === "settings" && <Settings />}
          {onLibrary && <Welcome onCapture={() => setCapturing(true)} />}
        </main>
      </div>

      <button
        type="button"
        onClick={() => setCapturing(true)}
        className={`fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 min-h-14 items-center gap-2 rounded-full bg-accent px-5 text-base font-semibold text-accent-ink shadow-lg shadow-black/20 transition-transform active:scale-95 min-[900px]:right-auto min-[900px]:left-[20rem] min-[900px]:inline-flex min-[900px]:-translate-x-full ${
          route.name === "work" ? "hidden" : "inline-flex"
        }`}
      >
        <PenLine className="size-5" aria-hidden /> Zapisek
      </button>

      {capturing && <CaptureSheet onClose={() => setCapturing(false)} />}

      {state.notice && (
        <div className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4" role="status">
          <div className="flex max-w-md items-start gap-2 rounded-xl bg-ink px-4 py-3 text-sm text-paper shadow-lg">
            <span className="leading-relaxed">{state.notice}</span>
            <button type="button" className="-mr-1 shrink-0 p-0.5" onClick={() => sync().clearNotice()} aria-label="Zamknij komunikat">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Welcome({ onCapture }: { onCapture(): void }) {
  return (
    <div className="grid h-full place-items-center p-10">
      <div className="max-w-md space-y-4 text-center">
        <Feather className="mx-auto size-10 text-accent" aria-hidden />
        <p className="font-serif text-3xl font-semibold">Co dziś napiszesz?</p>
        <Hint>
          Wybierz utwór z biblioteki po lewej albo złap nową myśl. Każda zmiana zapisuje się sama i trafia do historii
          utworu, więc do każdej wersji można wrócić.
        </Hint>
        <button type="button" className="btn-primary" onClick={onCapture}>
          <PenLine className="size-4" aria-hidden /> Nowy zapisek
        </button>
      </div>
    </div>
  );
}

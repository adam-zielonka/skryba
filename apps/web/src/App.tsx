import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ShelfKind, aiBudget, entryOf, shelfViews } from "@skryba/core";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CaptureSheet } from "./components/Capture.tsx";
import { ErrorBoundary, ViewFailed } from "./components/ErrorBoundary.tsx";
import { Inbox } from "./components/Inbox.tsx";
import { Overlay, OverlayHeader } from "./components/Overlay.tsx";
import { WorkView } from "./components/WorkView.tsx";
import { NewShelfDialog } from "./components/shelf.tsx";
import { Hint, Spinner } from "./components/ui.tsx";
import { createWork, today } from "./lib/actions.ts";
import { announceBudget } from "./lib/budget.ts";
import { useFullscreen } from "./lib/fullscreen.ts";
import { startImages } from "./lib/images.ts";
import { handleKey, useCommands } from "./lib/keys.ts";
import { forgetPlace, lastPlace, rememberPlace } from "./lib/place.ts";
import { type Route, closeOverlay, currentRoute, go, href, isOverlay, isReturning, replaceRoute, useRoute, useVisit } from "./lib/router.ts";
import { warmSearch } from "./lib/search.ts";
import { takeCaptureRequest } from "./lib/shared.ts";
import { setTheme } from "./lib/theme.ts";
import { VisitContext } from "./lib/visit.ts";
import { AppSidebar } from "./shell/AppSidebar.tsx";
import { CommandPalette } from "./shell/CommandPalette.tsx";
import { MobileTabs } from "./shell/MobileTabs.tsx";
import { type JournalSetupKind, type Shell, ShellContext } from "./shell/context.ts";
import { sync, useSync } from "./sync.ts";
import { BookView } from "./views/Book.tsx";
import { CollectionView } from "./views/Collection.tsx";
import { FolderTabsDialog } from "./views/FolderTabs.tsx";
import { Home } from "./views/Home.tsx";
import { ImportDialog } from "./views/Import.tsx";
import { JournalView } from "./views/Journal.tsx";
import { JournalSetupDialog } from "./views/JournalSetup.tsx";
import { startEntry } from "./views/NewEntry.tsx";
import { SearchView } from "./views/Search.tsx";
import { SettingsView } from "./views/Settings.tsx";
import { StatsView } from "./views/Stats.tsx";
import { Writing } from "./views/Writing.tsx";

const SIDEBAR_KEY = "skryba.sidebar";

/** Tyle czeka adres tekstu albo zbioru, którego kopia na urządzeniu nie zna, zanim serwer się odezwie. */
const UNKNOWN_WAIT_MS = 6000;

/** Pełne wyszukiwanie; zaznaczony kawałek tekstu staje się szukanym wyrażeniem. */
function openSearch(): void {
  // Już otwarte: skrót wraca do pola, nie kasuje zapytania.
  if (currentRoute().name === "search") {
    const field = document.querySelector<HTMLInputElement>('input[role="searchbox"]');
    field?.focus();
    field?.select();
    return;
  }
  const picked = (window.getSelection()?.toString() ?? "").trim();
  const phrase = picked && picked.length <= 80 && !picked.includes("\n") ? picked.replace(/["„”“]/g, "") : "";
  go(phrase ? { name: "search", query: /\s/.test(phrase) ? `"${phrase}"` : phrase } : { name: "search" });
}

/** Wyjście z widoku, który zawiódł: strona Dziś zamiast niego i czysta pamięć miejsca, żeby aplikacja otwarta od nowa nie wróciła prosto do niego. */
function leaveFailed(failed: Route): void {
  forgetPlace(failed);
  replaceRoute({ name: "home" });
}

/** Tytuły okien nad widokiem, potrzebne, gdy samo okno nie dało się narysować. */
const OVERLAY_TITLE: Partial<Record<Route["name"], string>> = { settings: "Ustawienia", stats: "Statystyki", search: "Szukaj w bibliotece" };

export function App() {
  const state = useSync();
  const address = useRoute();
  // Ustawienia, statystyki i wyszukiwanie są oknem nad ostatnim zwykłym widokiem; pod spodem zostaje to, co było.
  // Po przeładowaniu strony z otwartym oknem pod spodem jest miejsce zapamiętane na urządzeniu.
  const background = useRef<Route | null>(null);
  background.current ??= lastPlace() ?? { name: "home" };
  // Widok pod spodem pamięta swoje miejsce pod wpisem historii, na którym stoi; okno nad nim ma własny wpis.
  const visit = useVisit();
  const under = useRef("");
  if (!isOverlay(address)) {
    background.current = address;
    under.current = visit;
  }
  const route = background.current;
  useEffect(() => rememberPlace(route), [route]);
  const [capturing, setCapturing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [newShelf, setNewShelf] = useState<ShelfKind | null>(null);
  const [importing, setImporting] = useState<{ shelf?: string } | null>(null);
  const [journalSetup, setJournalSetup] = useState<{ shelf: string; what: JournalSetupKind } | null>(null);
  const [folderTabs, setFolderTabs] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "0");
  const demo = sync().backend.demo;

  const shelves = useMemo(() => shelfViews(state.library), [state.library]);
  const work = route.name === "work" ? entryOf(state.library.works, route.workId) : undefined;
  const shelf = route.name === "shelf" ? shelves.find((s) => s.name === route.shelf) : undefined;
  const journals = shelves.filter((s) => s.kind === "journal");
  const inboxCount = useMemo(() => Object.values(state.library.captures).filter((c) => c.status !== "filed" && c.status !== "discarded").length, [state.library.captures]);

  // Adres nieistniejącego tekstu albo zbioru prowadzi z powrotem na stronę główną. Kopia z urządzenia
  // może jednak nie znać jeszcze tego, co powstało gdzie indziej: taki adres czeka, aż serwer się odezwie.
  const unknown = state.ready && ((route.name === "work" && !work) || (route.name === "shelf" && !shelf));
  const awaited = unknown && !state.caughtUp;
  const lost = state.ready && !awaited && (unknown || (route.name === "work" && work?.trashed === true));
  useEffect(() => {
    // Tekst wyrzucony do kosza właśnie wraca do listy, z której autor go otworzył (`goBackTo`): adres jest jeszcze
    // jego, ale tylko przez chwilę. Zastąpiony teraz stroną Dziś zgubiłby tę drogę.
    if (lost && !isReturning()) replaceRoute({ name: "home" });
  }, [lost]);
  useEffect(() => {
    if (!awaited) return;
    const timer = setTimeout(() => replaceRoute({ name: "home" }), UNKNOWN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [awaited, route]);

  // Obraz wstawiony do tekstu, który nie zdążył wyjść na serwer, wychodzi po starcie bez otwierania tekstu.
  useEffect(() => startImages(), []);

  // Tryb skupienia dotyczy tylko pisania.
  useEffect(() => {
    if (route.name !== "work") setFocus(false);
  }, [route.name]);

  useEffect(() => {
    const name = work ? work.title || "Bez tytułu" : shelf ? shelf.name : null;
    document.title = name ? `${name} — Skryba` : "Skryba";
  }, [work, shelf]);

  // Jeden nasłuch klawiszy dla całej aplikacji (`lib/keys.ts`), w fazie przechwytywania: skrót ma zadziałać,
  // zanim zobaczy go edytor, który ma własne „znajdź w tekście” i własne klawisze edycji.
  useEffect(() => {
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, []);

  const screen = useFullscreen();
  /** Nowy tekst tam, gdzie autor jest: w otwartym zbiorze albo w zbiorze otwartego tekstu. */
  const newText = () => {
    const name = shelf?.name ?? (work && !work.trashed ? work.shelf : null);
    const target = shelves.find((s) => s.name === name) ?? ((route.name === "journal" || route.name === "home") && journals.length === 1 ? journals[0] : undefined);
    if (!target) return sync().notify("Nowy tekst powstaje w otwartym zbiorze: otwórz książkę, dziennik, teczkę albo tekst, który do nich należy.");
    if (target.kind === "journal") return startEntry(target.name);
    // Tekst założony z tekstu w teczce staje w tej samej zakładce.
    const tab = target.kind === "collection" && work && !work.trashed ? work.tab : undefined;
    const id = createWork(target.name, tab ? { tab } : {});
    if (id) go({ name: "work", workId: id });
  };
  useCommands(
    {
      jump: () => setSearching((open) => !open),
      search: () => {
        setSearching(false);
        openSearch();
      },
      capture: () => setCapturing(true),
      "new-text": newText,
      home: () => go({ name: "home" }),
      writing: () => go({ name: "writing" }),
      journal: () => go({ name: "journal" }),
      inbox: () => go({ name: "inbox" }),
      // Okno, które już jest otwarte, zostaje na swojej stronie: skrót nie cofa autora z roku albo z sekcji na początek.
      stats: () => void (currentRoute().name !== "stats" && go({ name: "stats" })),
      settings: () => void (currentRoute().name !== "settings" && go({ name: "settings" })),
      keys: () => go({ name: "settings", section: "skroty" }),
      theme: () => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark"),
      "new-book": () => setNewShelf("book"),
      "new-journal": () => setNewShelf("journal"),
      "new-folder": () => setNewShelf("collection"),
      // Pełny ekran tylko tam, gdzie przełącznik ma sens; wejście pada wprost z naciśnięcia klawisza.
      ...(screen.offered ? { fullscreen: screen.toggle } : {}),
    },
    state.ready,
  );

  // Start z systemowego „Udostępnij” albo ze skrótu ikony: treść czeka już w szkicu, okno zapisku ją pokaże.
  useEffect(() => {
    const asked = state.ready ? takeCaptureRequest() : null;
    if (!asked) return;
    setCapturing(true);
    if (asked.cut) sync().notify({ text: "Udostępniona treść jest dłuższa, niż mieści jeden zapisek: w oknie jest jej początek.", sticky: true });
  }, [state.ready]);

  // Indeks wyszukiwarki buduje się w tle, gdy tylko biblioteka jest na miejscu.
  useEffect(() => {
    if (state.ready) warmSearch();
  }, [state.ready]);

  // O progu wydatków na Claude urządzenie mówi raz na poziom i miesiąc, gdy tylko zobaczy, że koszt do niego doszedł.
  useEffect(() => {
    if (state.ready) announceBudget(aiBudget(state.library, today()));
  }, [state.ready, state.library]);

  // Komunikaty znikają same; dłuższe zostają dłużej. Te o czymś, czego nie da się powtórzyć, czekają na zamknięcie.
  const notice = state.notice;
  useEffect(() => {
    if (!notice || notice.sticky) return;
    const timer = setTimeout(() => sync().clearNotice(), Math.max(notice.action ? 8000 : 5000, notice.text.length * 70));
    return () => clearTimeout(timer);
  }, [notice]);

  const shell = useMemo<Shell>(
    () => ({
      capture: () => setCapturing(true),
      search: openSearch,
      jump: () => setSearching(true),
      newShelf: setNewShelf,
      importFiles: (shelf) => setImporting(shelf === undefined ? {} : { shelf }),
      journalSetup: (shelf, what) => setJournalSetup({ shelf, what }),
      folderTabs: (shelf) => setFolderTabs(shelf),
      focus,
      setFocus,
    }),
    [focus],
  );

  if (!state.ready) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        {state.needsNetwork ? (
          <div className="flex max-w-sm flex-col items-center gap-3">
            <p className="font-serif text-2xl font-semibold">Skryba</p>
            <Hint>
              {state.diskSilent
                ? "Pamięć tego urządzenia nie odpowiada, a biblioteki nie udało się pobrać z serwera. Aplikacja otworzy się sama, gdy odpowie jedno z nich."
                : "Pierwsze uruchomienie na tym urządzeniu wymaga połączenia z serwerem, żeby pobrać bibliotekę. Potem pisać można także bez sieci."}
            </Hint>
            {state.link === "auth" ? (
              <a className="btn-primary" href="/api/login">
                Zaloguj się ponownie
              </a>
            ) : (
              <button type="button" className="btn-primary" onClick={() => location.reload()}>
                Spróbuj ponownie
              </button>
            )}
          </div>
        ) : (
          <Spinner label={state.diskSilent ? "Pamięć urządzenia nie odpowiada, pobieram bibliotekę z serwera…" : "Otwieram bibliotekę…"} />
        )}
      </div>
    );
  }

  const activeShelf = shelf?.name ?? (work && !work.trashed ? work.shelf : null);
  const activeKind = shelves.find((s) => s.name === activeShelf)?.kind;
  const tab =
    route.name === "home"
      ? "home"
      : route.name === "inbox"
        ? "inbox"
        : route.name === "journal" || activeKind === "journal"
          ? "journal"
          : route.name === "writing" || activeKind === "book" || activeKind === "collection"
            ? "writing"
            : null;
  const writing = route.name === "work";

  return (
    <ShellContext.Provider value={shell}>
      <TooltipProvider delayDuration={400}>
        <SidebarProvider
          open={sidebarOpen}
          onOpenChange={(open) => {
            setSidebarOpen(open);
            localStorage.setItem(SIDEBAR_KEY, open ? "1" : "0");
          }}
          className="h-dvh min-h-0 overflow-hidden safe-x"
        >
          {!focus && <AppSidebar route={address} shelves={shelves} activeShelf={activeShelf} inboxCount={inboxCount} state={state} />}
          <SidebarInset className="h-full min-w-0 overflow-hidden">
            {demo && !focus && (
              <p className="shrink-0 border-b bg-muted px-4 py-1.5 text-center text-xs font-medium text-muted-foreground safe-top">
                Wersja pokazowa z przykładowymi tekstami. Zmiany znikają po odświeżeniu strony, a odpowiedzi AI są przykładowe.{" "}
                <a className="underline underline-offset-2 hover:text-foreground" href={href({ name: "settings", section: "o-projekcie" })}>
                  O projekcie
                </a>
              </p>
            )}
            {state.link === "auth" && (
              <p className="flex shrink-0 flex-wrap items-center justify-center gap-3 bg-warn-soft px-4 py-2 text-sm text-warn" role="alert">
                Logowanie wygasło. Twoje zmiany są bezpieczne na tym urządzeniu i wyślą się po zalogowaniu.
                <a className="btn" href="/api/login">
                  Zaloguj się ponownie
                </a>
              </p>
            )}
            <div className="min-h-0 flex-1">
              {/* Błąd jednego widoku zostaje w nim: pasek, zakładki, komunikaty i synchronizacja działają dalej. */}
              <ErrorBoundary resetKey={href(route)} fallback={(retry) => <ViewFailed retry={retry} home={route.name === "home" ? undefined : () => leaveFailed(route)} />}>
                <VisitContext.Provider value={under.current}>
                  {route.name === "home" && <Home library={state.library} shelves={shelves} inboxCount={inboxCount} />}
                  {route.name === "writing" && <Writing library={state.library} shelves={shelves} />}
                  {route.name === "journal" && <JournalView key="wszystkie" shelves={shelves} current={journals.length === 1 ? (journals[0] ?? null) : null} route={route} />}
                  {shelf?.kind === "book" && <BookView key={shelf.name} shelf={shelf} library={state.library} />}
                  {route.name === "shelf" && shelf?.kind === "journal" && <JournalView key={shelf.name} shelves={shelves} current={shelf} route={route} />}
                  {shelf?.kind === "collection" && <CollectionView key={shelf.name} shelf={shelf} />}
                  {route.name === "work" && work && !work.trashed && <WorkView key={work.id} work={work} find={route.find} at={route.at} />}
                  {route.name === "inbox" && <Inbox />}
                  {awaited && (
                    <div className="grid h-full place-items-center">
                      <Spinner label="Otwieram…" />
                    </div>
                  )}
                </VisitContext.Provider>
              </ErrorBoundary>
            </div>
            {!writing && <MobileTabs active={tab} inboxCount={inboxCount} />}
          </SidebarInset>
        </SidebarProvider>

        <ErrorBoundary
          resetKey={href(address)}
          fallback={(retry) => {
            const title = OVERLAY_TITLE[address.name];
            return title ? (
              <Overlay title={title} onClose={() => closeOverlay(route)}>
                <OverlayHeader>
                  <span className="font-semibold">{title}</span>
                </OverlayHeader>
                <ViewFailed title="To okno nie dało się wyświetlić" retry={retry} home={() => leaveFailed(address)} />
              </Overlay>
            ) : null;
          }}
        >
          {/* Okno ma własny wpis historii, więc własną pamięć wizyty: wyniki wyszukiwania wracają tam, gdzie były. */}
          <VisitContext.Provider value={isOverlay(address) ? visit : ""}>
            {address.name === "settings" && <SettingsView section={address.section ?? null} library={state.library} shelves={shelves} onClose={() => closeOverlay(route)} />}
            {address.name === "stats" && <StatsView library={state.library} shelves={shelves} year={address.year ?? null} onClose={() => closeOverlay(route)} />}
            {address.name === "search" && <SearchView initial={address.query ?? ""} library={state.library} shelves={shelves} onClose={() => closeOverlay(route)} />}
          </VisitContext.Provider>
        </ErrorBoundary>
        <CommandPalette open={searching} onOpenChange={setSearching} library={state.library} shelves={shelves} />
        {capturing && <CaptureSheet onClose={() => setCapturing(false)} stay={writing} />}
        {newShelf && <NewShelfDialog initialKind={newShelf} onClose={() => setNewShelf(null)} />}
        {importing && <ImportDialog {...(importing.shelf !== undefined ? { shelf: importing.shelf } : {})} onClose={() => setImporting(null)} />}
        {journalSetup && <JournalSetupDialog key={`${journalSetup.what}:${journalSetup.shelf}`} journal={journalSetup.shelf} what={journalSetup.what} onClose={() => setJournalSetup(null)} />}
        {folderTabs !== null && <FolderTabsDialog key={folderTabs} folder={folderTabs} onClose={() => setFolderTabs(null)} />}

        {/* W tekście komunikat stoi nad paskiem stanu, a gdy narzędzie zakrywa ekran i ma u dołu pole — nad tym polem (`Panel`). */}
        {notice && (
          <div className={`pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4 ${writing ? "bottom-[max(calc(3rem+env(safe-area-inset-bottom)),calc(var(--panel-footer,0px)+0.5rem))]" : "bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6"}`} role="status" data-notice>
            {/* Naciśnięcie komunikatu myszą nie zabiera fokusu miejscu, w którym autor pisze: po zamknięciu komunikatu
                albo okna, które otworzyło jego działanie („Nazwij wersję”), pisanie trafia tam, gdzie trafiało. */}
            <div className="pointer-events-auto flex max-w-md items-start gap-2 rounded-xl bg-foreground px-4 py-3 text-sm text-background shadow-lg" onMouseDown={(event) => event.preventDefault()}>
              <span className="leading-relaxed">{notice.text}</span>
              {notice.action && (
                <button
                  type="button"
                  className="relative shrink-0 rounded px-1.5 py-0.5 font-semibold underline underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-2 hover:bg-background/15"
                  onClick={() => {
                    const action = notice.action;
                    sync().clearNotice();
                    action?.run();
                  }}
                >
                  {notice.action.label}
                </button>
              )}
              <button type="button" className="relative -mr-1 shrink-0 rounded p-0.5 after:absolute after:-inset-y-2.5 after:-right-2.5 after:-left-1 hover:bg-background/15" onClick={() => sync().clearNotice()} aria-label="Zamknij komunikat">
                <X className="size-4" aria-hidden />
              </button>
            </div>
          </div>
        )}
      </TooltipProvider>
    </ShellContext.Provider>
  );
}

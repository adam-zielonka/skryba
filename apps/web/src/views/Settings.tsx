import {
  ArrowLeft,
  Bug,
  CalendarPlus,
  ChartColumn,
  Check,
  ChevronRight,
  Code,
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  History,
  Info,
  Keyboard,
  LibraryBig,
  MonitorPlay,
  MonitorSmartphone,
  Moon,
  Palette as PaletteIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server as ServerIcon,
  Sparkles,
  Sun,
  Trash,
  TriangleAlert,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AI_EFFORTS,
  AI_EFFORT_LABEL,
  AI_MODELS,
  type AiCustomModel,
  MAX_MODEL_ID,
  aiModelName,
  aiModels,
  customModelError,
  AI_TASKS,
  AI_TASK_META,
  type AiChoice,
  type AiEffort,
  type AiPrefs,
  type AiTask,
  type Capture,
  type Library,
  MAX_AUTHOR_NOTE,
  REMINDER_FILE,
  type ShelfView,
  type StorageReport,
  aiBudget,
  aiChoice,
  type AiProvider,
  aiProviderOf,
  aiStats,
  cleanAiPrefs,
  cleanAuthorNote,
  countWords,
  currentAiModel,
  excerptOf,
  fold,
  isBlankWork,
  isReminderTime,
  reminderCalendar,
  reminderDays,
  wordsOf,
} from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { CHEATSHEET_LABEL, Cheatsheet } from "../components/Cheatsheet.tsx";
import { Crumb, Overlay, OverlayHeader } from "../components/Overlay.tsx";
import { budgetStanding } from "../components/budget.tsx";
import { formatCount } from "../components/charts.tsx";
import { KIND_ICON, ShelfMenuButton } from "../components/shelf.tsx";
import { deviceName, setDeviceName } from "../device.ts";
import { act, today } from "../lib/actions.ts";
import { serverProviders } from "../lib/assistant.ts";
import { markBudgetTold } from "../lib/budget.ts";
import { formatBytes } from "../lib/bytes.ts";
import { saveFile } from "../lib/download.ts";
import { libraryArchive } from "../lib/files.ts";
import { useShell } from "../shell/context.ts";
import { CopiesSection } from "./SettingsCopies.tsx";
import { KeysSection } from "./SettingsKeys.tsx";
import { ProvidersGroup } from "./SettingsProviders.tsx";
import { ServerSection } from "./SettingsServer.tsx";
import { Group, Row, Status } from "./settings-parts.tsx";
import { BackendError } from "../backend/types.ts";
import { formatRelative, plural, pluralForm } from "../lib/history.ts";
import { imageShas, waitingImages, watchImages } from "../lib/images.ts";
import type { KeptUsage } from "../lib/kept.ts";
import { type StorageLine, deviceStorage, summarizeStorage } from "../lib/storage.ts";
import { KIND_META, titleOf } from "../lib/meta.ts";
import snowballLicense from "../../../../LICENSES/snowball.txt?raw";
import { DEFAULT_PREFS, FONTS, LIMITS, PALETTES, type Palette, resetTypography, setPrefs, usePrefs } from "../lib/prefs.ts";
import { useResults } from "../lib/results.ts";
import { type SettingsSection, go, href } from "../lib/router.ts";
import { type Theme, getTheme, setTheme } from "../lib/theme.ts";
import { type UpdateCheck, checkForUpdate } from "../lib/update.ts";
import { sync, useSync } from "../sync.ts";

interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: typeof Sun;
  group: string;
  /** Słowa, po których sekcję znajduje wyszukiwarka ustawień. */
  keywords: string;
}

const SECTIONS: SectionMeta[] = [
  { id: "wyglad", label: "Wygląd", icon: PaletteIcon, group: "Aplikacja", keywords: "motyw jasny ciemny papier przy świecy paleta kolor akcent" },
  { id: "pisanie", label: "Pisanie", icon: Type, group: "Aplikacja", keywords: "krój pisma czcionka font rozmiar tekstu szerokość kolumny interlinia pisownia typografia cudzysłowy myślnik pauza wielokropek dzienny tygodniowy miesięczny cel słów dni wolne weekend seria ściąga markdown skróty klawiszowe klawiatura pomoc nagłówek kursywa pogrubienie lista cytat" },
  { id: "skroty", label: "Skróty klawiszowe", icon: Keyboard, group: "Aplikacja", keywords: "skróty klawiszowe klawiatura klawisze klawisz skrót zmień przypisz polecenia ctrl alt shift cmd kombinacja keybindings" },
  { id: "urzadzenie", label: "To urządzenie", icon: MonitorSmartphone, group: "Aplikacja", keywords: "nazwa urządzenia synchronizacja połączenie niewysłane zmiany offline historia wersji bez sieci miejsce wyczyść wyniki korekta spójność" },
  { id: "biblioteka", label: "Biblioteka", icon: LibraryBig, group: "Warsztat", keywords: "zbiory książki dzienniki teczki liczba tekstów słów rodzaj zbioru kopia zapasowa pobierz bibliotekę eksport import wgraj pliki archiwum zip markdown word docx miejsce na dysku zajętość rozmiar bazy zdjęcia nagrania załączniki" },
  { id: "kopie", label: "Kopie", icon: DatabaseBackup, group: "Warsztat", keywords: "kopia zapasowa backup stan kopii ostatnia kopia repozytorium git github deploy key klucz wdrożeniowy ssh wysyłka push harmonogram co godzinę nocą onedrive chmura archiwum odtwarzanie" },
  { id: "claude", label: "AI i dyktowanie", icon: Sparkles, group: "Warsztat", keywords: "o autorze zdania o autorze notka claude gpt openai anthropic ai api klucz model rozumowanie namysł haiku sonnet opus fable korekta słownik spójność zdjęcia przepisywanie nagrań whisper zużycie koszt próg wydatków budżet limit kosztów dolary ostrzeżenie logowanie konto dostawcy dostawca subskrypcja chatgpt codex zaloguj połączenie własny model własne modele" },
  { id: "kosz", label: "Kosz", icon: Trash, group: "Warsztat", keywords: "usunięte teksty odrzucone zapiski zebrane przywróć" },
  { id: "serwer", label: "Serwer", icon: ServerIcon, group: "Skryba", keywords: "serwer stan wersja serwera działa od uptime restart logowanie cloudflare access adres aplikacji host katalog danych plik środowiska zmienne whisper model domyślny node połączone urządzenia dziennik zdarzeń skrypty import" },
  { id: "o-projekcie", label: "O projekcie", icon: Info, group: "Skryba", keywords: "wersja aktualizacja aktualizacje sprawdź nowa wersja prywatność serwer licencja licencje snowball wolne oprogramowanie kod źródłowy github historia zmian błąd pomysł wersja pokazowa" },
];

const THEMES: { value: Theme; label: string; hint: string }[] = [
  { value: "auto", label: "Jak w systemie", hint: "Za dnia papier, wieczorem świeca" },
  { value: "light", label: "Papier", hint: "Jasny" },
  { value: "dark", label: "Przy świecy", hint: "Ciemny" },
];

const usd = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function SettingsView({ section, library, shelves, onClose }: { section: SettingsSection | null; library: Library; shelves: ShelfView[]; onClose(): void }) {
  const mobile = useIsMobile();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // Na telefonie najpierw lista sekcji; na komputerze od razu pierwsza z nich.
  const current = section ?? (mobile ? null : "wyglad");
  const meta = SECTIONS.find((s) => s.id === current);

  const q = fold(query.trim());
  const visible = q ? SECTIONS.filter((s) => fold(`${s.label} ${s.keywords}`).includes(q)) : SECTIONS;

  // „/” przenosi do wyszukiwarki, tak jak w wielu programach.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || target?.closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const nav = (
    <nav aria-label="Sekcje ustawień" className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          ref={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && visible[0]) {
              go({ name: "settings", section: visible[0].id });
              setQuery("");
            }
          }}
          placeholder="Szukaj"
          aria-label="Szukaj w ustawieniach"
          className="bg-background pr-8 pl-8"
        />
        <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 max-md:hidden">/</Kbd>
      </div>
      {visible.length === 0 && <p className="px-2 text-sm text-muted-foreground">Nic nie pasuje do „{query}”.</p>}
      {[...new Set(visible.map((s) => s.group))].map((group) => (
        <div key={group} className="flex flex-col gap-0.5">
          <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group}</p>
          {visible
            .filter((s) => s.group === group)
            .map((s) => (
              <a
                key={s.id}
                href={href({ name: "settings", section: s.id })}
                aria-current={current === s.id ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center gap-2.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:h-12 max-md:text-[0.9375rem] max-md:text-foreground",
                  current === s.id && "bg-accent text-foreground",
                )}
              >
                <s.icon className="size-4 shrink-0" aria-hidden />
                <span className="flex-1">{s.label}</span>
                <ChevronRight className="size-4 text-muted-foreground md:hidden" aria-hidden />
              </a>
            ))}
        </div>
      ))}
    </nav>
  );

  return (
    <Overlay title="Ustawienia" onClose={onClose}>
      <div className="flex min-h-0 flex-1">
        <aside className="w-64 shrink-0 overflow-y-auto border-r bg-sidebar p-3 max-md:hidden">{nav}</aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <OverlayHeader>
            {mobile && meta ? (
              <Button asChild variant="ghost" size="sm" className="-ml-1.5">
                <a href={href({ name: "settings" })}>
                  <ArrowLeft /> Ustawienia
                </a>
              </Button>
            ) : (
              <>
                <span className={cn(meta ? "text-muted-foreground" : "font-semibold")}>Ustawienia</span>
                {meta && (
                  <>
                    <Crumb />
                    <span className="font-semibold">{meta.label}</span>
                  </>
                )}
              </>
            )}
          </OverlayHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {current === null ? (
              <div className="p-4 md:hidden">{nav}</div>
            ) : (
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
                {mobile && meta && <h2 className="font-serif text-2xl font-semibold">{meta.label}</h2>}
                {current === "wyglad" && <Appearance />}
                {current === "pisanie" && <Writing library={library} />}
                {current === "skroty" && <KeysSection />}
                {current === "urzadzenie" && <Device />}
                {current === "biblioteka" && <LibrarySection library={library} shelves={shelves} />}
                {current === "kopie" && <CopiesSection />}
                {current === "claude" && <Claude library={library} />}
                {current === "kosz" && <TrashSection library={library} />}
                {current === "kosz" && <DiscardedCaptures library={library} />}
                {current === "serwer" && <ServerSection />}
                {current === "o-projekcie" && <About />}
              </div>
            )}
          </div>
        </div>
      </div>
    </Overlay>
  );
}

/** Grupa ustawień: nagłówek i karta z wierszami. */
function ThemePreview({ mode }: { mode: Theme }) {
  const pane = (dark: boolean, className?: string) => (
    <div className={cn("flex h-full", className)} style={{ background: dark ? "#1b1815" : "#f8f4ec" }}>
      <div className="flex w-[30%] flex-col gap-1.5 p-2" style={{ background: dark ? "#171512" : "#f1ebdf" }}>
        <span className="h-2 rounded-full" style={{ background: "var(--primary)" }} />
        <span className="h-1.5 w-4/5 rounded-full" style={{ background: dark ? "#3a342b" : "#dfd6c5" }} />
        <span className="h-1.5 w-3/5 rounded-full" style={{ background: dark ? "#3a342b" : "#dfd6c5" }} />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <span className="h-2 w-2/5 rounded-full" style={{ background: dark ? "#ebe3d5" : "#2a2520" }} />
        <span className="h-1.5 w-full rounded-full" style={{ background: dark ? "#4a4337" : "#cfc5b1" }} />
        <span className="h-1.5 w-11/12 rounded-full" style={{ background: dark ? "#4a4337" : "#cfc5b1" }} />
        <span className="h-1.5 w-3/5 rounded-full" style={{ background: dark ? "#4a4337" : "#cfc5b1" }} />
      </div>
    </div>
  );
  return (
    <div className="relative h-24 overflow-hidden rounded-lg border" aria-hidden>
      {mode === "auto" ? (
        <>
          {pane(false)}
          <div className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">{pane(true, "absolute inset-y-0 right-0 w-[200%]")}</div>
        </>
      ) : (
        pane(mode === "dark")
      )}
    </div>
  );
}

const orb = (color: string) => `radial-gradient(circle at 32% 28%, color-mix(in oklab, ${color} 35%, white), ${color} 62%, color-mix(in oklab, ${color} 75%, black))`;

function Appearance() {
  const prefs = usePrefs();
  const [theme, setThemeState] = useState(getTheme);
  return (
    <>
      <Group title="Motyw" plain>
        <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Motyw">
          {THEMES.map((option) => (
            // biome-ignore lint/a11y/useSemanticElements: karta z podglądem zamiast gołego pola wyboru
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={theme === option.value}
              onClick={() => {
                setTheme(option.value);
                setThemeState(option.value);
              }}
              className={cn(
                "flex flex-col gap-2 rounded-xl border bg-card p-2 text-left transition-colors hover:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                theme === option.value && "border-primary ring-1 ring-primary",
              )}
            >
              <ThemePreview mode={option.value} />
              <span className="px-1 pb-1">
                <span className="block text-sm font-medium">{option.label}</span>
                <span className="block text-xs text-muted-foreground max-sm:hidden">{option.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Group>

      <Group title="Paleta" plain>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Paleta">
          {PALETTES.map((palette) => {
            const active = prefs.palette === palette.id;
            return (
              // biome-ignore lint/a11y/useSemanticElements: karta z próbką kolorów zamiast gołego pola wyboru
              <button
                key={palette.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setPrefs({ palette: palette.id as Palette })}
                className={cn(
                  "flex flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active && "border-primary ring-1 ring-primary",
                )}
              >
                <span className="flex justify-center gap-4" aria-hidden>
                  <span className="grid size-12 place-items-center rounded-full ring-4 ring-[#f8f4ec]" style={{ background: orb(palette.light) }}>
                    <Sun className="size-4 text-white/90" />
                  </span>
                  <span className="grid size-12 place-items-center rounded-full ring-4 ring-[#1b1815]" style={{ background: orb(palette.dark) }}>
                    <Moon className="size-4 text-black/70" />
                  </span>
                </span>
                <span className="flex items-center justify-between text-sm font-medium">
                  {palette.label}
                  {active && <Check className="size-4 text-primary" aria-hidden />}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          Paleta zmienia kolor przewodni przycisków, zaznaczeń i kursora. Papier i atrament zostają takie same. Wybór dotyczy tylko tego urządzenia.
        </p>
      </Group>
    </>
  );
}

function SliderRow({
  title,
  hint,
  value,
  limits,
  step,
  format,
  onChange,
}: {
  title: string;
  hint?: string;
  value: number;
  limits: readonly [number, number];
  step: number;
  format(value: number): string;
  onChange(value: number): void;
}) {
  return (
    <Row title={title} hint={hint}>
      <span className="w-16 rounded-md bg-muted px-2 py-1 text-center text-xs font-medium tabular-nums">{format(value)}</span>
      <Slider className="w-40 sm:w-48" min={limits[0]} max={limits[1]} step={step} value={[value]} onValueChange={([next]) => next !== undefined && onChange(next)} aria-label={title} />
    </Row>
  );
}

/**
 * Pole celu w słowach albo, z `money`, kwoty z groszami po przecinku. Dopóki autor w nim nie pisze, pokazuje
 * to, co jest zapisane: zmianę z innego urządzenia widać więc od razu, a wyjście z nietkniętego pola niczego
 * nie wysyła (inaczej stara liczba z ekranu nadpisałaby nowszą). Po odmowie w polu też stoi zapisana
 * wartość, nie liczba, której nikt nie przyjął.
 */
function GoalInput({ label, saved, placeholder, onSave, money }: { label: string; saved: number | null; placeholder: string; onSave(value: number | null): void; money?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const digits = draft.replace(/\s/g, "").replace(",", ".");
    // Cel wyłącza tylko naprawdę puste pole. Każda liczba idzie do sprawdzenia w całości, więc odmowa ma powód.
    const parsed = digits === "" ? null : Number(digits);
    if (parsed !== saved) onSave(parsed);
    setDraft(null);
  };
  const shown = !saved ? "" : money && !Number.isInteger(saved) ? saved.toFixed(2).replace(".", ",") : String(saved);
  return (
    // Pole tekstowe, nie liczbowe: liczbowe oddaje pusty tekst przy każdym wpisie, którego nie rozumie, a pusty tekst wyłącza cel.
    <Input
      inputMode={money ? "decimal" : "numeric"}
      value={draft ?? shown}
      onChange={(event) => setDraft(event.target.value.replace(money ? /[^\d\s.,]/g : /[^\d\s]/g, ""))}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      placeholder={placeholder}
      aria-label={label}
      className="w-28 bg-background text-right tabular-nums"
    />
  );
}

const WEEKDAYS = [
  ["Pn", "poniedziałek"],
  ["Wt", "wtorek"],
  ["Śr", "środa"],
  ["Cz", "czwartek"],
  ["Pt", "piątek"],
  ["So", "sobota"],
  ["Nd", "niedziela"],
] as const;

/**
 * Dni tygodnia, w które autor nie planuje pisać. Zaznaczenie pochodzi z biblioteki, nie z własnej pamięci
 * przełącznika: po odmowie (siódmy dzień) i po zmianie z innego urządzenia widać to, co naprawdę obowiązuje.
 */
function FreeDays({ saved }: { saved: readonly number[] }) {
  return (
    <ToggleGroup
      type="multiple"
      variant="outline"
      size="sm"
      spacing={0}
      value={saved.map(String)}
      onValueChange={(values) => {
        const next = values.map(Number).sort((a, b) => a - b);
        act("prefs.set", { freeDays: next.length > 0 ? next : null });
      }}
      aria-label="Dni wolne od pisania"
    >
      {WEEKDAYS.map(([short, long], index) => (
        <ToggleGroupItem key={long} value={String(index)} aria-label={long} className="px-2">
          {short}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** „7:30” z „07:30”: godzina tak, jak się ją mówi. */
const hourOf = (time: string) => `${Number(time.slice(0, 2))}:${time.slice(3, 5)}`;

/**
 * Przypomnienie o pisaniu: godzina zostaje na tym urządzeniu, a plik kalendarza niesie ją razem z dniami
 * wolnymi z chwili pobrania. Skryba niczego nie wysyła; przypomina kalendarz, do którego autor doda plik.
 */
function Reminder({ time, freeDays }: { time: string; freeDays: readonly number[] }) {
  const download = () => {
    const calendar = reminderCalendar({ time, freeDays, now: new Date() });
    if (!calendar) return;
    saveFile(REMINDER_FILE, new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    sync().notify(`Przypomnienie o pisaniu jest w pliku ${REMINDER_FILE}. Otwórz go, żeby dodać je do kalendarza.`);
  };
  return (
    // Na telefonie pole stoi nad przyciskiem: obok siebie nie mieszczą się na wąskim ekranie, a pole godziny
    // z zegarem dwunastogodzinnym („07:30 AM”) potrzebuje więcej miejsca niż z dwudziestoczterogodzinnym.
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
      <Input
        type="time"
        value={time}
        onChange={(event) => setPrefs({ reminder: isReminderTime(event.target.value) ? event.target.value.slice(0, 5) : "" })}
        aria-label="Godzina przypomnienia"
        className="bg-background tabular-nums sm:w-32"
      />
      <Button variant="outline" size="sm" disabled={!isReminderTime(time)} onClick={download}>
        <CalendarPlus /> Pobierz plik kalendarza
      </Button>
    </div>
  );
}

function Writing({ library }: { library: Library }) {
  const prefs = usePrefs();
  const changed = (["font", "size", "width", "leading", "spellcheck", "typography"] as const).some((key) => prefs[key] !== DEFAULT_PREFS[key]);
  const [cheatsheet, setCheatsheet] = useState(false);
  const chars = Math.round((prefs.width * 16) / (prefs.size * (prefs.font === "mono" ? 0.6 : 0.47)));

  return (
    <>
      <Group
        title="Skład tekstu"
        action={
          changed ? (
            <Button variant="ghost" size="sm" onClick={resetTypography}>
              <RotateCcw /> Przywróć domyślne
            </Button>
          ) : undefined
        }
      >
        <div className="px-4 py-5" aria-hidden>
          <p
            className="mx-auto text-foreground"
            style={{ fontFamily: "var(--editor-font)", fontSize: "var(--editor-size)", lineHeight: "var(--editor-leading)", maxWidth: "var(--editor-width)" }}
          >
            Latarnik zapalał lampę, zanim ktokolwiek zdążył zauważyć zmierzch. Mówił, że światło trzeba mieć gotowe wcześniej niż ciemność.
          </p>
        </div>
        <Row title="Krój pisma" hint="Dotyczy edytora; tytuły i interfejs zostają bez zmian.">
          <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={prefs.font} onValueChange={(value) => value && setPrefs({ font: value as typeof prefs.font })} aria-label="Krój pisma">
            {FONTS.map((font) => (
              <ToggleGroupItem key={font.id} value={font.id} className="px-2.5" style={{ fontFamily: font.stack }}>
                {font.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Row>
        <SliderRow title="Rozmiar tekstu" hint="Na telefonie o punkt mniejszy, najmniej 16 px." value={prefs.size} limits={LIMITS.size} step={1} format={(v) => `${v} px`} onChange={(size) => setPrefs({ size })} />
        <SliderRow
          title="Szerokość kolumny"
          hint={`Około ${chars} znaków w wierszu. Najwygodniej czyta się przy 60–80.`}
          value={prefs.width}
          limits={LIMITS.width}
          step={1}
          format={(v) => `${v} rem`}
          onChange={(width) => setPrefs({ width })}
        />
        <SliderRow title="Interlinia" value={prefs.leading} limits={LIMITS.leading} step={0.05} format={(v) => v.toFixed(2).replace(".", ",")} onChange={(leading) => setPrefs({ leading: Math.round(leading * 100) / 100 })} />
        <Row title="Podkreślanie błędów przez przeglądarkę" hint="Słownik przeglądarki albo telefonu. Korekta AI działa niezależnie od tego.">
          <Switch checked={prefs.spellcheck} onCheckedChange={(spellcheck) => setPrefs({ spellcheck })} aria-label="Podkreślanie błędów przez przeglądarkę" />
        </Row>
        <Row
          title="Polska typografia przy pisaniu"
          hint="Cudzysłowy „ ”, wielokropek z trzech kropek i myślnik z dwóch albo trzech łączników powstają same. Backspace zaraz po zamianie przywraca to, co było wpisane."
        >
          <Switch checked={prefs.typography} onCheckedChange={(typography) => setPrefs({ typography })} aria-label="Polska typografia przy pisaniu" />
        </Row>
      </Group>

      <Group title="Cele">
        <Row title="Dzienny cel słów" hint="Wspólny dla wszystkich urządzeń. Widać go na stronie Dziś i jako linię na wykresie statystyk. Puste pole wyłącza cel.">
          <GoalInput label="Dzienny cel słów" saved={library.prefs.dailyGoal ?? null} placeholder="np. 500" onSave={(dailyGoal) => act("prefs.set", { dailyGoal })} />
        </Row>
        <Row title="Tygodniowy cel słów" hint="Tydzień liczy się od poniedziałku do niedzieli. Postęp widać na stronie Dziś i w statystykach.">
          <GoalInput label="Tygodniowy cel słów" saved={library.prefs.weeklyGoal ?? null} placeholder="np. 3000" onSave={(weeklyGoal) => act("prefs.set", { weeklyGoal })} />
        </Row>
        <Row title="Miesięczny cel słów" hint="Miesiąc kalendarzowy, od pierwszego do ostatniego dnia.">
          <GoalInput label="Miesięczny cel słów" saved={library.prefs.monthlyGoal ?? null} placeholder="np. 12000" onSave={(monthlyGoal) => act("prefs.set", { monthlyGoal })} />
        </Row>
        <Row
          title="Dni wolne"
          hint="Dni tygodnia, w które nie planujesz pisać. Dzień wolny bez pisania nie przerywa serii i nie liczy się do dziennego celu; to, co wtedy napiszesz, liczy się jak zwykle."
        >
          <FreeDays saved={library.prefs.freeDays ?? []} />
        </Row>
        <Row
          title="Przypomnienie o pisaniu"
          hint="Skryba nie wysyła powiadomień, ale da plik dla kalendarza: otwórz go w telefonie albo na komputerze, a kalendarz będzie przypominał o pisaniu o wybranej godzinie w każdy dzień, który nie jest wolny. Po zmianie godziny albo dni wolnych pobierz plik jeszcze raz."
          status={isReminderTime(prefs.reminder) ? `W pliku: o ${hourOf(prefs.reminder)}, ${reminderDays(library.prefs.freeDays ?? [])}.` : "Wybierz godzinę przypomnienia."}
        >
          <Reminder time={prefs.reminder} freeDays={library.prefs.freeDays ?? []} />
        </Row>
        <Row title="Cel książki" hint="Liczbę słów i termin każdej książki ustawiasz w jej „Ustawieniach zbioru”." />
      </Group>

      {/* To samo okno otwiera menu tekstu w edytorze. */}
      <Group title="Pomoc">
        <Row title={CHEATSHEET_LABEL} hint="Jak zapisać nagłówek, wyróżnienie, listę, cytat i przerwę między scenami, co robi z nimi składanie do pliku i które skróty klawiszowe działają.">
          <Button variant="outline" size="sm" className="pointer-coarse:h-10" onClick={() => setCheatsheet(true)}>
            Otwórz ściągę
          </Button>
        </Row>
      </Group>
      {cheatsheet && <Cheatsheet onClose={() => setCheatsheet(false)} />}
    </>
  );
}

function Device() {
  const { link, pendingCount } = useSync();
  // Plik obrazu wstawionego do tekstu wychodzi własną kolejką, nie razem ze zmianami.
  const pictures = useSyncExternalStore(watchImages, waitingImages);
  const [device, setDevice] = useState(deviceName);
  const connection = link === "online" ? "Połączono z serwerem" : link === "auth" ? "Logowanie wygasło" : "Brak połączenia z serwerem";
  return (
    <Group title="To urządzenie">
      <Row title="Nazwa urządzenia" hint="Widać ją w historii zmian przy każdej wersji i w statystykach.">
        <Input
          value={device}
          onChange={(event) => setDevice(event.target.value)}
          onBlur={() => {
            setDeviceName(device);
            setDevice(deviceName());
          }}
          maxLength={40}
          aria-label="Nazwa urządzenia"
          className="w-48 bg-background"
        />
      </Row>
      <Row title="Połączenie" hint="Pisać można także bez sieci: zmiany czekają na urządzeniu i dosyłają się same.">
        <span className="flex items-center gap-2 text-sm">
          <span className={cn("size-2 rounded-full", link === "online" ? "bg-add" : "bg-warn")} aria-hidden />
          {connection}
        </span>
        {link === "auth" && (
          <Button asChild size="sm">
            <a href="/api/login">Zaloguj się ponownie</a>
          </Button>
        )}
      </Row>
      <Row title="Niewysłane zmiany" hint={pendingCount > 0 ? "Nie czyść danych przeglądarki, dopóki się nie wyślą." : "Wszystkie zmiany są na serwerze."}>
        <span className="text-sm font-medium tabular-nums">{pendingCount}</span>
      </Row>
      {pictures > 0 && (
        <Row title="Obrazy czekające na wysłanie" hint="Pliki obrazów wstawionych do tekstów są na razie tylko na tym urządzeniu. Nie czyść danych przeglądarki, dopóki się nie wyślą.">
          <span className="text-sm font-medium tabular-nums">{pictures}</span>
        </Row>
      )}
      <KeptHistoryRow />
      <KeptResultsRow />
      <Row
        title="Wejście z innych aplikacji"
        hint="Skryba zainstalowana na Androidzie, a na komputerze z Chrome albo Edge, staje w systemowym „Udostępnij”, jeśli system na to pozwala: zaznaczony tekst albo adres strony otwiera okno nowego zapisku, a zapisek powstaje dopiero po „Zapisz w Zebranych”. Pod ikoną są też skróty do nowego zapisku, Zebranych i wyszukiwania. iPhone nie daje stronom takiej możliwości."
      />
    </Group>
  );
}

/**
 * Historia wersji zachowana na urządzeniu (`lib/kept.ts`): ile zajmuje i przycisk, który ją czyści.
 * To kopia podręczna; na serwerze historia jest zawsze cała, więc czyszczenie niczego autorowi nie zabiera,
 * poza tym, co miał pod ręką bez sieci.
 */
function KeptHistoryRow() {
  const online = useSync().link === "online";
  const [usage, setUsage] = useState<KeptUsage | null>(null);
  const [status, setStatus] = useState("");
  /** Bez połączenia wyczyszczonej historii nie da się pobrać z powrotem, więc przycisk pyta drugi raz. */
  const [sure, setSure] = useState(false);
  useEffect(() => {
    let closed = false;
    void sync()
      .history.usage()
      .then((next) => {
        if (!closed) setUsage(next);
      });
    return () => {
      closed = true;
    };
  }, []);
  const empty = usage !== null && usage.works === 0 && usage.versions === 0;
  const clear = async () => {
    if (!online && !sure) {
      setSure(true);
      setStatus("Bez połączenia z serwerem nie da się jej pobrać z powrotem. Naciśnij jeszcze raz, żeby wyczyścić mimo to.");
      return;
    }
    await sync().history.forget();
    const left = await sync().history.usage();
    setUsage(left);
    setSure(false);
    setStatus(
      left.works === 0 && left.versions === 0
        ? "Wyczyszczono. Historia zbierze się od nowa z tekstów otwieranych przy połączeniu."
        : "Przeglądarka nie dała wyczyścić wszystkiego.",
    );
  };
  const counts = usage && !empty ? ` Teraz: ${plural(usage.works, "tekst", "teksty", "tekstów")}, ${plural(usage.versions, "wersja", "wersje", "wersji")} z treścią.` : "";
  const where = !usage?.volatile ? "" : sync().backend.demo ? " W wersji pokazowej zostaje tylko do zamknięcia karty." : " W tej przeglądarce zostaje tylko do zamknięcia karty.";
  const refused = usage?.refused ? ` Przeglądarka nie zapisała ostatnio historii na tym urządzeniu (${usage.refused}).` : "";
  return (
    <Row
      title="Historia wersji bez sieci"
      hint={`Historia tekstu otwieranego przy połączeniu zostaje na tym urządzeniu, żeby dało się ją czytać, porównywać i przywracać wersje także bez sieci. Na serwerze jest zawsze cała; tutaj teksty najdawniej otwierane ustępują miejsca same.${counts}${where}${refused}`}
      status={status}
    >
      <span className="text-sm font-medium tabular-nums">{usage ? formatBytes(usage.bytes) : "…"}</span>
      <Button variant="outline" size="sm" onClick={() => void clear()} disabled={!usage || empty}>
        {sure ? "Wyczyść mimo to" : "Wyczyść"}
      </Button>
    </Row>
  );
}

/**
 * Wyniki korekty i oceny spójności zachowane na urządzeniu (`lib/results.ts`). Inaczej niż historia wersji
 * nie leżą nigdzie indziej: usuniętego wyniku nie da się pobrać z powrotem, więc przycisk zawsze pyta drugi raz.
 */
function KeptResultsRow() {
  const { kept } = useResults();
  const [sure, setSure] = useState(false);
  const count = kept.count();
  const where = !kept.volatile ? "" : sync().backend.demo ? " W wersji pokazowej zostają tylko do zamknięcia karty." : " W tej przeglądarce zostają tylko do zamknięcia karty.";
  return (
    <Row
      title="Wyniki korekty i spójności"
      hint={`To, co AI odpowiedziało o tekście, zostaje na tym urządzeniu, żeby wrócić do tego bez drugiego zapytania. Po jednym, ostatnim wyniku na tekst; najstarsze ustępują miejsca same.${where}`}
      status={sure && count > 0 ? "Wyników nie ma nigdzie indziej: nowy to nowe, płatne zapytanie. Naciśnij jeszcze raz, żeby je usunąć." : ""}
    >
      <span className="text-sm font-medium tabular-nums">{plural(count, "wynik", "wyniki", "wyników")}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={count === 0}
        onClick={() => {
          if (sure) kept.clear();
          setSure(!sure);
        }}
      >
        {sure && count > 0 ? "Usuń mimo to" : "Usuń"}
      </Button>
    </Row>
  );
}

function LibrarySection({ library, shelves }: { library: Library; shelves: ShelfView[] }) {
  const live = useMemo(() => Object.values(library.works).filter((w) => !w.trashed), [library.works]);
  const words = useMemo(() => live.reduce((sum, w) => sum + wordsOf(w), 0), [live]);
  const { importFiles } = useShell();
  const download = () => {
    const archive = libraryArchive();
    saveFile(archive.name, new Blob([archive.data], { type: "application/zip" }));
    const captures = archive.captures > 0 ? ` i ${plural(archive.captures, "zapisek", "zapiski", "zapisków")}` : "";
    // Pliki obrazów leżą na serwerze i do kopii nie trafiają; autor ma to usłyszeć wtedy, gdy kopia powstaje.
    const pictures = imageShas(live.map((work) => work.text)).length;
    const left =
      pictures > 0
        ? ` ${plural(pictures, "obraz", "obrazy", "obrazów")} z tekstów ${pluralForm(pictures, "zostaje", "zostają", "zostaje")} na serwerze: w kopii ${pluralForm(pictures, "jest po nim znacznik", "są po nich znaczniki", "są po nich znaczniki")} z opisem.`
        : "";
    sync().notify(`Kopia biblioteki: ${plural(archive.works, "tekst", "teksty", "tekstów")}${captures} w pliku ${archive.name}.${left}`);
  };
  return (
    <>
      <Group title="W liczbach">
        <Row title={`${plural(live.length, "tekst", "teksty", "tekstów")} · ${formatCount(words)} słów`} hint={`${plural(shelves.length, "zbiór", "zbiory", "zbiorów")}. Ile i kiedy piszesz, pokazują statystyki.`}>
          <Button asChild variant="outline" size="sm">
            <a href={href({ name: "stats" })}>
              <ChartColumn /> Statystyki
            </a>
          </Button>
        </Row>
      </Group>
      <Group title="Zbiory">
        {shelves.length === 0 && <Row title="Nie ma jeszcze żadnego zbioru" hint="Książkę, dziennik albo teczkę założysz z paska bocznego." />}
        {shelves.map((shelf) => {
          const Icon = KIND_ICON[shelf.kind];
          return (
            <div key={shelf.name} className="flex items-center gap-3 px-4 py-2.5">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <a href={href({ name: "shelf", shelf: shelf.name })} className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium underline-offset-2 hover:underline">{shelf.name}</span>
                <span className="text-xs text-muted-foreground">
                  {KIND_META[shelf.kind].label} · {plural(shelf.works.length, "tekst", "teksty", "tekstów")} · {formatCount(shelf.words)} słów
                </span>
              </a>
              <ShelfMenuButton shelf={shelf} />
            </div>
          );
        })}
      </Group>
      <Group title="Kopia i pliki">
        <Row
          title="Pobierz bibliotekę"
          hint="Wszystkie teksty jako pliki Markdown w jednym archiwum zip: katalog na każdy zbiór, zapiski z Zebranych i spis zbiorów. W kopii nie ma tekstów z kosza; historia wersji, zdjęcia i nagrania zapisków, okładki książek oraz obrazy wstawione do tekstów zostają na serwerze. Po obrazie jest w pliku tekstu jego znacznik z opisem."
        >
          <Button variant="outline" size="sm" onClick={download}>
            <Download /> Pobierz
          </Button>
        </Row>
        <Row title="Wgraj pliki" hint="Teksty z plików .md, .txt i .docx albo całe archiwum zip, także to pobrane stąd. Przed wgraniem zobaczysz listę i wybierzesz, co ma wejść.">
          <Button variant="outline" size="sm" onClick={() => importFiles()}>
            <FileUp /> Wgraj pliki
          </Button>
        </Row>
      </Group>
      <StorageGroup />
    </>
  );
}

/** Liczba z odstępami między tysiącami i rzeczownik w dobrej formie: „18 404 zdarzenia”. */
const counted = (n: number, one: string, few: string, many: string) => `${formatCount(n)} ${pluralForm(n, one, few, many)}`;
const filesOf = (n: number) => counted(n, "plik", "pliki", "plików");

function storageError(error: unknown): string {
  // Serwer sprzed tego wydania odpowiada na nieznany adres kodem 404.
  if (error instanceof BackendError && error.status === 404) return "Serwer w tej wersji nie podaje jeszcze, ile miejsca zajmuje biblioteka.";
  if (error instanceof BackendError) return error.message;
  return "Serwer nie podał, ile miejsca zajmuje biblioteka.";
}

/**
 * Miejsce na dysku: liczby z serwera (`GET /api/storage`) i to, co o tym urządzeniu mówi przeglądarka.
 * Wyłącznie do czytania: nic stąd nie znika, a przycisk tylko pyta jeszcze raz.
 */
function StorageGroup() {
  const { link, pendingCount } = useSync();
  const online = link === "online";
  const [server, setServer] = useState<{ report: StorageReport } | { error: string } | null>(null);
  const [loading, setLoading] = useState(false);
  /** `undefined`, dopóki przeglądarka nie odpowie; `null`, gdy nie podaje zajętości. */
  const [device, setDevice] = useState<{ usage: number; quota: number | null } | null | undefined>(undefined);
  const [asked, setAsked] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` to prośba autora o ponowne policzenie
  useEffect(() => {
    let closed = false;
    void deviceStorage().then((next) => {
      if (!closed) setDevice(next);
    });
    return () => {
      closed = true;
    };
  }, [asked]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: jak wyżej
  useEffect(() => {
    if (!online) return;
    let closed = false;
    setLoading(true);
    Promise.resolve()
      .then(() => sync().backend.storage())
      .then(
        (report) => {
          if (!closed) setServer({ report });
        },
        (error: unknown) => {
          if (!closed) setServer({ error: storageError(error) });
        },
      )
      .finally(() => {
        if (!closed) setLoading(false);
      });
    return () => {
      closed = true;
    };
  }, [online, asked]);

  const report = server && "report" in server ? server.report : null;
  const summary = useMemo(() => (report ? summarizeStorage(report) : null), [report]);
  const state = (key: string) => summary?.states.find((line) => line.key === key)?.files ?? 0;
  const waiting = pendingCount > 0 ? ` ${pendingCount} ${pluralForm(pendingCount, "zmiana czeka", "zmiany czekają", "zmian czeka")} na wysłanie.` : " Wszystkie zmiany są na serwerze.";
  const value = "text-sm font-medium tabular-nums whitespace-nowrap";
  return (
    <Group
      title="Miejsce na dysku"
      action={
        <Button variant="ghost" size="sm" onClick={() => setAsked((n) => n + 1)} disabled={!online || loading}>
          <RefreshCw /> Odśwież
        </Button>
      }
    >
      {!report && (
        <Row
          title="Serwer"
          status={
            server && "error" in server
              ? server.error
              : online
                ? "Pytam serwer, ile miejsca zajmuje biblioteka…"
                : "Brak połączenia z serwerem. Liczby z serwera pojawią się, gdy wróci."
          }
        />
      )}
      {report && summary && (
        <>
          <Row
            title="Dziennik zdarzeń"
            hint={`Wszystkie teksty razem z całą historią wersji: ${counted(report.log.events, "zdarzenie", "zdarzenia", "zdarzeń")}, w tym ${counted(report.log.revisions, "wersja tekstu", "wersje tekstów", "wersji tekstów")}.${sync().backend.demo ? " W wersji pokazowej liczby z serwera są przykładowe." : ""}`}
          >
            <span className={value}>{formatBytes(report.log.bytes)}</span>
          </Row>
          <div className="px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-medium">Zdjęcia i nagrania</p>
                <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {summary.total.files === 0
                    ? "Na serwerze nie ma żadnych zdjęć ani nagrań."
                    : `${filesOf(summary.total.files)} na serwerze. Zostają tam także po odrzuceniu zapisku: nic nie jest usuwane.`}
                </p>
              </div>
              <span className={value}>{formatBytes(summary.total.bytes)}</span>
            </div>
            {summary.total.files > 0 && (
              // Nazwa w atrybucie, nie w ukrytym podpisie: element ukryty przez `sr-only` jest pozycjonowany względem
              // całego okna ustawień i na telefonie robi z niego warstwę, którą przeglądarka umie przewinąć.
              <table aria-label="Zdjęcia i nagrania na serwerze: liczba plików i rozmiar" className="mt-2 w-full text-[0.8125rem]">
                <StorageLines title="Według rodzaju" lines={summary.kinds} />
                <StorageLines title="Według tego, co się stało z zapiskiem" lines={summary.states} />
              </table>
            )}
            {(state("text") > 0 || state("loose") > 0 || report.files.missing > 0 || report.files.stray.files > 0) && (
              <div className="mt-2 flex flex-col gap-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                {state("text") > 0 && <p>„W treści tekstu” to obrazy wstawione w edytorze albo na stronach książki i zdjęcia z importu dziennika: nie mają zapisku, ale tekst je pokazuje.</p>}
                {state("loose") > 0 && (
                  <p>„Bez zapisku” znaczy, że na plik nie wskazuje dziś żaden zapisek, bieżąca treść tekstu ani okładka książki. Starszych wersji tekstów to zestawienie nie sprawdza.</p>
                )}
                {report.files.missing > 0 && (
                  <p className="text-warn">
                    Na dysku serwera brakuje {filesOf(report.files.missing)}, o których wie dziennik: takie zdjęcie albo nagranie się nie otworzy.
                  </p>
                )}
                {report.files.stray.files > 0 && (
                  <p>
                    Poza tym w katalogu załączników {pluralForm(report.files.stray.files, "leży", "leżą", "leży")} {filesOf(report.files.stray.files)} ({formatBytes(report.files.stray.bytes)}), o których dziennik nie
                    wie.
                  </p>
                )}
              </div>
            )}
          </div>
          {report.disk && (
            <Row title="Wolne miejsce na serwerze" hint="Na dysku, na którym serwer trzyma bibliotekę.">
              <span className={value}>
                {formatBytes(report.disk.free)} z {formatBytes(report.disk.total)}
              </span>
            </Row>
          )}
        </>
      )}
      <Row
        title="To urządzenie"
        hint={
          device === null
            ? `Ta przeglądarka nie podaje, ile miejsca zajmuje u niej Skryba.${waiting}`
            : `Kopia biblioteki do pracy bez sieci, zmiany, które czekają na wysłanie, i zachowana historia wersji.${device?.quota ? ` Przeglądarka pozwala na ${formatBytes(device.quota)}.` : ""}${waiting}`
        }
      >
        <span className={value}>{device ? formatBytes(device.usage) : device === null ? "—" : "…"}</span>
        <Button asChild variant="outline" size="sm">
          <a href={href({ name: "settings", section: "urzadzenie" })}>
            <MonitorSmartphone /> Szczegóły
          </a>
        </Button>
      </Row>
    </Group>
  );
}

/** Część zestawienia załączników: nagłówek i wiersze z liczbą plików i rozmiarem. */
function StorageLines({ title, lines }: { title: string; lines: StorageLine[] }) {
  return (
    <tbody>
      <tr>
        <th colSpan={3} scope="rowgroup" className="pt-2 pb-1 text-left text-xs font-medium text-muted-foreground">
          {title}
        </th>
      </tr>
      {lines.map((line) => (
        <tr key={line.key}>
          <th scope="row" className="py-1 pr-3 text-left font-normal">
            {line.label}
          </th>
          <td className="py-1 pr-3 text-right whitespace-nowrap text-muted-foreground tabular-nums">{line.files > 0 ? filesOf(line.files) : "brak"}</td>
          <td className="w-[4.75rem] py-1 text-right whitespace-nowrap tabular-nums">{line.files > 0 ? formatBytes(line.bytes) : ""}</td>
        </tr>
      ))}
    </tbody>
  );
}

function Claude({ library }: { library: Library }) {
  const { info } = useSync();
  // Miesiąc z zegara autora, liczony tak samo jak w statystykach, a nie miesiąc czasu uniwersalnego.
  const now = today();
  const usage = useMemo(() => aiStats(library, `${now.slice(0, 7)}-01`, now), [library, now]);
  const budget = useMemo(() => aiBudget(library, now), [library, now]);
  if (!info) {
    return (
      <Group title="AI i dyktowanie">
        <Row title="Brak połączenia" hint="Informacje o serwerze pojawią się po połączeniu." />
      </Group>
    );
  }
  return (
    <>
      <Group title="Pomoc w pisaniu">
        <Row title="Korekta, słownik, spójność, zdjęcia rękopisów" hint={info.ai.available ? modelSummary(library.prefs.ai, info.ai.model) : "Wyłączone: serwer nie jest połączony z żadnym dostawcą modeli. Połączysz go niżej, w grupie „Dostawcy”."}>
          <Status on={info.ai.available} />
        </Row>
        <Row title="Przepisywanie nagrań" hint={info.transcription.available ? `Silnik: ${info.transcription.engine}.` : "Nie skonfigurowano programu do przepisywania."}>
          <Status on={info.transcription.available} />
        </Row>
      </Group>
      <ProvidersGroup />
      <AiSettings prefs={library.prefs.ai ?? {}} serverModel={info.ai.model} providers={serverProviders(info)} />
      <AuthorNote saved={library.prefs.authorNote ?? ""} serverNote={info.ai.note} />
      <Group title="Zużycie">
        <Row
          title="Ten miesiąc"
          hint="Szacunek z liczby tokenów według cennika; dokładny rachunek pokazuje konsola dostawcy (Anthropic albo OpenAI). Zapytania przez subskrypcję liczą się tu bez kosztu: nie płacisz za nie od tokenu, zużywają limit planu. Ile kosztowałyby kluczem API, stoi osobno i do progu wydatków się nie liczy."
          status={usage.worthUsd > 0 ? `Przez subskrypcję: równowartość ${usd.format(usage.worthUsd)} według cennika API.` : ""}
        >
          <span className="text-sm font-medium tabular-nums">{usage.calls > 0 ? `${usd.format(usage.costUsd)} · ${plural(usage.calls, "zapytanie", "zapytania", "zapytań")}` : "jeszcze nic"}</span>
          <Button asChild variant="outline" size="sm">
            <a href={href({ name: "stats" })}>
              <ChartColumn /> Szczegóły
            </a>
          </Button>
        </Row>
        <Row
          title="Miesięczny próg wydatków"
          hint="W dolarach, tak jak koszt powyżej. Przy 80% i przy 100% progu zobaczysz ostrzeżenie tutaj, w statystykach i przy narzędziach AI. Próg tylko ostrzega: niczego nie blokuje. Puste pole go wyłącza."
          status={
            budget ? (
              <span className={cn(budget.level !== "under" && "font-medium text-warn")} data-testid="budget-status" data-level={budget.level}>
                {budget.level !== "under" && <TriangleAlert className="mr-1 inline size-3.5 align-[-0.15em]" aria-hidden />}
                {budget.percent}% progu. {budgetStanding(budget)}
              </span>
            ) : (
              ""
            )
          }
        >
          <GoalInput
            money
            label="Miesięczny próg wydatków na AI w dolarach"
            saved={library.prefs.aiBudget ?? null}
            placeholder="np. 5"
            onSave={(value) => {
              // Autor widzi skutek od razu w tym wierszu: osobny komunikat o progu, który sam przed chwilą ustawił, byłby powtórzeniem.
              if (act("prefs.set", { aiBudget: value })) markBudgetTold(aiBudget(sync().getState().library, today()));
            }}
          />
          <span className="text-sm text-muted-foreground">USD</span>
        </Row>
      </Group>
      <Group title="Konto">
        <Row title="Zalogowano jako" hint="Logowaniem zarządza serwer, na którym działa Skryba.">
          <span className="max-w-64 truncate text-sm">{info.user}</span>
        </Row>
      </Group>
    </>
  );
}

/** Jedno zdanie o tym, czym pracują teraz zadania: wspólny model albo wyliczenie różnych. */
function modelSummary(prefs: AiPrefs | undefined, serverModel: string): string {
  const listed = aiModels(prefs);
  const order = (id: string) => listed.findIndex((model) => model.id === id);
  const name = (id: string) => aiModelName(id, prefs);
  const models = [...new Set(AI_TASKS.map((task) => aiChoice(prefs, task, serverModel).model))].sort((a, b) => order(a) - order(b));
  return models.length === 1 ? `Model ${name(models[0] ?? serverModel)}.` : `Modele dobrane do zadań: ${models.map(name).join(", ")}.`;
}

const DEFAULT_CHOICE = "default";

/**
 * Model z listy, którym dziś wykonuje się zapisany wybór. Kopia biblioteki na urządzeniu może nieść
 * poprzednika (lista pokazuje wtedy następcę) albo model, którego ta wersja aplikacji nie zna: taki
 * wybór działa jak domyślny i tak jest pokazywany.
 */
function knownModel(id: string | undefined, prefs: AiPrefs): string | undefined {
  const current = id === undefined ? undefined : currentAiModel(id);
  return aiModels(prefs).some((model) => model.id === current) ? current : undefined;
}

/** Dwie listy: model i głębokość rozumowania. Pozycja „domyślnie” zostawia wybór serwerowi i zadaniu. */
function ChoiceSelects({ label, choice, prefs, serverModel, providers, taskEffort, onChange }: { label: string; choice: AiChoice; prefs: AiPrefs; serverModel: string; providers: readonly AiProvider[]; taskEffort?: AiEffort; onChange: (next: AiChoice) => void }) {
  const set = (model: string | undefined, effort: AiEffort | undefined) => onChange({ ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
  const model = knownModel(choice.model, prefs);
  // Model firmy, z którą serwer nie jest połączony, zostaje na liście tylko wtedy, gdy jest wybrany: autor ma widzieć, czemu zadanie nie działa.
  const offered = aiModels(prefs).filter((item) => providers.includes(aiProviderOf(item.id)) || item.id === model);
  return (
    <div className="flex flex-wrap gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-1">
      <Select value={model ?? DEFAULT_CHOICE} onValueChange={(value) => set(value === DEFAULT_CHOICE ? undefined : value, choice.effort)}>
        <SelectTrigger size="sm" className="w-[11.5rem] max-sm:w-full max-sm:min-w-0" aria-label={`Model: ${label}`}>
          <SelectValue />
        </SelectTrigger>
        {/* Nazwa własnego modelu bywa długa: lista nie wychodzi z nią poza ekran, tylko łamie wiersz. */}
        <SelectContent className="max-w-[min(22rem,calc(100vw-1.5rem))]">
          <SelectItem value={DEFAULT_CHOICE} className="wrap-anywhere">{aiModelName(serverModel, prefs).replace(/^Claude /, "")} (domyślny)</SelectItem>
          {offered.map((item) => (
            <SelectItem key={item.id} value={item.id} className="wrap-anywhere">
              {item.name}
              {!providers.includes(aiProviderOf(item.id)) && " (niepołączony)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={choice.effort ?? DEFAULT_CHOICE} onValueChange={(value) => set(choice.model, value === DEFAULT_CHOICE ? undefined : (value as AiEffort))}>
        <SelectTrigger size="sm" className="w-[11.5rem] max-sm:w-full max-sm:min-w-0" aria-label={`Rozumowanie: ${label}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_CHOICE}>{taskEffort ? `${AI_EFFORT_LABEL[taskEffort]} (domyślne)` : "Dobrane do zadania"}</SelectItem>
          {AI_EFFORTS.map((effort) => (
            <SelectItem key={effort} value={effort}>
              {AI_EFFORT_LABEL[effort]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Zdania o autorze, które serwer dołącza do próśb do modelu (`prefs.authorNote`). Dotąd dało się je ustawić tylko
 * w pliku środowiska serwera i autor nie widział, co o nim idzie; teraz pole pokazuje zdania serwera jako podpowiedź,
 * a wpisane tutaj je zastępują. Zapis jest jawny, przyciskiem: to treść wysyłana na zewnątrz.
 */
function AuthorNote({ saved, serverNote }: { saved: string; serverNote: string | undefined }) {
  const [text, setText] = useState(saved);
  // Zdania zmienione na innym urządzeniu: pole idzie za biblioteką, dopóki autor nie zaczął tu pisać.
  const base = useRef(saved);
  useEffect(() => {
    if (base.current === saved) return;
    if (text === base.current) setText(saved);
    base.current = saved;
  }, [saved, text]);
  const clean = cleanAuthorNote(text);
  const changed = clean !== saved;
  return (
    <Group title="O autorze">
      <Row
        stack
        title="Kilka zdań o Tobie i Twoim pisaniu"
        hint="Idą do modelu razem z korektą, oceną spójności, pytaniem o tekst i propozycją zbioru dla zapisku, żeby wiedział, czyj tekst czyta i czego po nim chcesz. Zawsze dochodzi do nich zastrzeżenie, że głos i dobór słów są Twoje. Puste pole wraca do zdań z konfiguracji serwera."
        status={saved ? "Do modelu idą zdania wpisane tutaj." : serverNote ? `Teraz do modelu idą zdania z konfiguracji serwera: „${serverNote}”` : "Teraz do modelu idą zdania z konfiguracji serwera."}
      >
        <div className="flex w-full flex-col gap-2">
          {/* Zdania serwera stoją pod polem, nie w nim: podpowiedź dłuższą niż wiersz iPhone ucina. */}
          <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={MAX_AUTHOR_NOTE} placeholder="Co i jak piszesz" aria-label="Zdania o autorze dołączane do próśb do modelu" className="bg-background" />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={!changed} onClick={() => act("prefs.set", { authorNote: clean || null })}>
              Zapisz
            </Button>
            {changed && (
              <Button variant="ghost" size="sm" onClick={() => setText(saved)}>
                Porzuć zmianę
              </Button>
            )}
          </div>
        </div>
      </Row>
    </Group>
  );
}

/** Którym modelem i z jakim namysłem pracują zadania: raz dla wszystkich zadań albo osobno dla każdego. */
function AiSettings({ prefs, serverModel, providers }: { prefs: AiPrefs; serverModel: string; providers: readonly AiProvider[] }) {
  const save = (next: AiPrefs) => {
    // Ustawienia idą w całości, a jeden nieznany model odrzuca je wszystkie: taki wybór wraca
    // do domyślnego, zamiast blokować każdą inną zmianę.
    // Model dopisany przez autora jest znany tylko, dopóki stoi na liście w tym samym zapisie.
    const known = (choice: AiChoice | undefined): AiChoice => {
      const model = knownModel(choice?.model, next);
      return { ...(model ? { model } : {}), ...(choice?.effort ? { effort: choice.effort } : {}) };
    };
    const clean = cleanAiPrefs({ ...next, all: known(next.all), tasks: Object.fromEntries(AI_TASKS.map((task) => [task, known(next.tasks?.[task])])) });
    act("prefs.set", { ai: Object.keys(clean).length > 0 ? clean : null });
  };
  const all = prefs.all ?? {};
  const setMode = (perTask: boolean) => {
    if (!perTask) return save({ ...prefs, perTask: false });
    // Pierwsze przejście na „osobno” zaczyna od wspólnego wyboru, żeby nic się nie zmieniło bez decyzji autora.
    const tasks = prefs.tasks ?? Object.fromEntries(AI_TASKS.map((task) => [task, all]));
    save({ ...prefs, perTask: true, tasks });
  };
  const setTask = (task: AiTask, choice: AiChoice) => save({ ...prefs, tasks: { ...prefs.tasks, [task]: choice } });
  const changed = Object.keys(prefs).length > 0;
  // Na telefonie dwie listy nie mieszczą się obok opisu: idą pod nim, na całą szerokość.
  const mobile = useIsMobile();
  return (
    <Group
      title="Model i rozumowanie"
      action={
        changed ? (
          <Button variant="ghost" size="sm" onClick={() => act("prefs.set", { ai: null })}>
            <RotateCcw /> Przywróć domyślne
          </Button>
        ) : undefined
      }
    >
      <Row title="Zakres" hint="Ten sam model i namysł do wszystkiego albo osobny wybór dla każdego zadania. Ustawienie jest wspólne dla Twoich urządzeń.">
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={prefs.perTask ? "tasks" : "all"} onValueChange={(value) => value && setMode(value === "tasks")} aria-label="Zakres wyboru modelu">
          <ToggleGroupItem value="all">Jeden dla wszystkich</ToggleGroupItem>
          <ToggleGroupItem value="tasks">Osobno dla zadań</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      {prefs.perTask ? (
        AI_TASKS.map((task) => (
          <Row key={task} stack={mobile} title={AI_TASK_META[task].label} hint={AI_TASK_META[task].hint}>
            <ChoiceSelects label={AI_TASK_META[task].label} choice={prefs.tasks?.[task] ?? {}} prefs={prefs} serverModel={serverModel} providers={providers} taskEffort={AI_TASK_META[task].effort} onChange={(choice) => setTask(task, choice)} />
          </Row>
        ))
      ) : (
        <Row stack={mobile} title="Wszystkie zadania" hint="Korekta, słownik, spójność, pytania do tekstu, zdjęcia rękopisów i porządkowanie zapisków.">
          <ChoiceSelects label="Wszystkie zadania" choice={all} prefs={prefs} serverModel={serverModel} providers={providers} onChange={(choice) => save({ ...prefs, all: choice })} />
        </Row>
      )}
      <CustomModels prefs={prefs} stack={mobile} onChange={(custom) => save({ ...prefs, custom })} />
      <Row
        stack
        title="Jak wybrać"
        hint={
          <>
            {AI_MODELS.filter((model) => providers.length === 0 || providers.includes(aiProviderOf(model.id))).map((model) => (
              <span key={model.id} className="block">
                <span className="text-foreground">{model.name}</span> — {model.note}.
              </span>
            ))}
            <span className="mt-1.5 block">
              {providers.length > 1
                ? "Wybór modelu to także wybór firmy, do której idą teksty: Claude należy do Anthropic, GPT do OpenAI."
                : providers.includes("openai")
                  ? "Modele Claude pojawią się, gdy połączysz Anthropic w grupie „Dostawcy”."
                  : "Modele GPT pojawią się, gdy połączysz OpenAI w grupie „Dostawcy”."}
            </span>
            <span className="mt-1.5 block">
              Głębsze rozumowanie daje staranniejszą odpowiedź, ale trwa dłużej i kosztuje więcej; „Najgłębsze” potrafi zająć kilka minut. Bez wyboru każde zadanie ma namysł
              dobrany do siebie: słownik szybki, spójność wnikliwy.
            </span>
            {__DEMO__ && <span className="mt-1.5 block">W wersji pokazowej odpowiedzi są przykładowe, więc wybór niczego w nich nie zmienia.</span>}
          </>
        }
      />
    </Group>
  );
}

/**
 * Modele spoza listy Skryby, dopisane przez autora pod nazwą, którą zna je dostawca. Lista jest wspólna dla
 * urządzeń (`prefs.set`); model usunięty z niej zwalnia zadania, które go miały, do modelu domyślnego.
 */
function CustomModels({ prefs, stack, onChange }: { prefs: AiPrefs; stack: boolean; onChange(custom: AiCustomModel[]): void }) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const custom = prefs.custom ?? [];
  const add = () => {
    const id = draft.trim();
    if (!id) return;
    const reason = customModelError(id, prefs);
    setProblem(reason ?? "");
    if (reason) return;
    onChange([...custom, { id }]);
    setDraft("");
  };
  return (
    <Row
      stack={stack || custom.length > 0}
      title="Własne modele"
      hint="Model, którego nie ma na liście, dopiszesz pod nazwą, pod jaką zna go dostawca. Czyj jest, mówi sama nazwa: zaczynające się od „gpt-” idą do OpenAI, pozostałe do Anthropic. Skryba nie zna cennika takiego modelu, więc jego koszt liczy według modelu domyślnego."
      status={problem}
    >
      <div className="flex w-full min-w-0 flex-col gap-2">
        {custom.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Dopisane modele">
            {custom.map((model) => (
              <li key={model.id} className="flex min-w-0 items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2.5 text-sm">
                <span className="min-w-0 truncate font-mono text-[0.8125rem]">{model.id}</span>
                <Button variant="ghost" size="icon-sm" aria-label={`Usuń model ${model.id}`} onClick={() => onChange(custom.filter((item) => item.id !== model.id))}>
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex min-w-0 gap-2">
          <Input
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblem("");
            }}
            onKeyDown={(event) => event.key === "Enter" && add()}
            placeholder="nazwa modelu"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={MAX_MODEL_ID}
            aria-label="Nazwa modelu do dopisania"
            className="min-w-0 flex-1 bg-background font-mono sm:w-56 sm:flex-none"
          />
          <Button variant="outline" size="sm" disabled={draft.trim().length === 0} onClick={add}>
            <Plus /> Dodaj
          </Button>
        </div>
      </div>
    </Row>
  );
}

function TrashSection({ library }: { library: Library }) {
  /** Tekst, którego treść jest rozwinięta do przeczytania. */
  const [open, setOpen] = useState<string | null>(null);
  const trashed = Object.values(library.works)
    // Wpis, w którym nigdy nic nie było, nie ma czego pokazać ani przywrócić.
    .filter((w) => w.trashed && !isBlankWork(w))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const discarded = Object.values(library.captures).some((capture) => capture.status === "discarded");
  return (
    <Group title="Kosz">
      {trashed.length === 0 &&
        (discarded ? (
          <Row title="Nie ma tu usuniętych tekstów" hint="Teksty w koszu zachowują całą historię. Nic nie jest usuwane na stałe." />
        ) : (
          <Row title="Kosz jest pusty" hint="Teksty w koszu zachowują całą historię, a odrzucone zapiski czekają tu na przywrócenie. Nic nie jest usuwane na stałe." />
        ))}
      {trashed.map((work) => {
        const words = countWords(work.text);
        const shown = open === work.id;
        return (
          <div key={work.id} data-testid="trashed-work">
            <Row
              title={titleOf(work)}
              hint={
                <>
                  {work.shelf} · {plural(words, "słowo", "słowa", "słów")} · zmieniono {formatRelative(work.updatedAt)}
                  {work.text.trim() && !shown && <span className="mt-1 line-clamp-2 block font-serif text-foreground/80">{excerptOf(work, 180)}</span>}
                </>
              }
            >
              <Button variant="ghost" size="sm" aria-expanded={shown} onClick={() => setOpen(shown ? null : work.id)}>
                {shown ? <EyeOff /> : <Eye />} {shown ? "Zwiń" : "Podgląd"}
              </Button>
              <Button variant="outline" size="sm" onClick={() => sync().dispatch("work.untrashed", { workId: work.id })}>
                <Undo2 /> Przywróć
              </Button>
            </Row>
            {shown && (
              <div className="prose-text mx-4 mb-4 max-h-[60dvh] overflow-y-auto rounded-lg border bg-background px-4 py-3 whitespace-pre-wrap" lang="pl">
                {work.text.trim() ? work.text : <span className="text-muted-foreground">W tym tekście nie ma teraz treści. Wcześniejsze wersje są w historii — po przywróceniu.</span>}
              </div>
            )}
          </div>
        );
      })}
      {trashed.length > 0 && <Row title="Nic nie znika na stałe" hint="Teksty w koszu zachowują całą historię wersji." />}
    </Group>
  );
}

/** Tyle odrzuconych zapisków widać od razu; starsze czekają pod przyciskiem. */
const DISCARDED_PAGE = 20;

const CAPTURE_TITLE = { text: "Zapisek pisany", photo: "Zapisek ze zdjęcia", audio: "Zapisek z nagrania" } as const;

/** Czym jest załącznik zapisku, którego nikt jeszcze nie przepisał. */
function attachmentOf(capture: Capture): string {
  if (capture.kind === "audio") return "nagranie bez przepisanej treści";
  if (capture.blobs.length === 0) return "bez treści";
  return `${plural(capture.blobs.length, "zdjęcie", "zdjęcia", "zdjęć")} bez przepisanej treści`;
}

/** Zapiski odrzucone w Zebranych: stąd wracają jednym kliknięciem, tak jak teksty z kosza. */
function DiscardedCaptures({ library }: { library: Library }) {
  const [shown, setShown] = useState(DISCARDED_PAGE);
  // Zapisek nie pamięta chwili odrzucenia, więc kolejność wyznacza chwila, w której powstał.
  const discarded = useMemo(() => Object.values(library.captures).filter((capture) => capture.status === "discarded").sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [library.captures]);
  if (discarded.length === 0) return null;
  return (
    <Group title="Odrzucone zapiski">
      {discarded.slice(0, shown).map((capture) => (
        <div key={capture.id} data-testid="discarded-capture">
          <Row
            title={CAPTURE_TITLE[capture.kind]}
            hint={
              <>
                {formatRelative(capture.at)} · {capture.device}
                {capture.text.trim() ? <span className="mt-1 line-clamp-2 block font-serif text-foreground/80">{excerptOf(capture, 180)}</span> : ` · ${attachmentOf(capture)}`}
              </>
            }
          >
            <Button variant="outline" size="sm" onClick={() => act("capture.restored", { captureId: capture.id })}>
              <Undo2 /> Przywróć
            </Button>
          </Row>
        </div>
      ))}
      {discarded.length > shown && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <span className="text-[0.8125rem] text-muted-foreground">
            Pokazano {shown} z {discarded.length}, od najnowszych.
          </span>
          <Button variant="ghost" size="sm" onClick={() => setShown(shown + DISCARDED_PAGE)}>
            Pokaż starsze
          </Button>
        </div>
      )}
      <Row title="Przywrócony zapisek wraca do Zebranych" hint="Tam znów można go odłożyć do zbioru albo dopisać do tekstu." />
    </Group>
  );
}

const UPDATE_NOTE: Record<UpdateCheck | "checking" | "fetching", string> = {
  checking: "Sprawdzam…",
  fetching: "Jest nowa wersja. Pobieram ją…",
  current: "Masz najnowszą wersję.",
  reloading: "Jest nowa wersja. Aplikacja zaraz się przeładuje.",
  waiting: "Jest nowa wersja, ale masz coś w toku: niezapisany tekst, otwarty zapisek albo nagranie. Gdy skończysz, wybierz „Przeładuj” w komunikacie.",
  failed: "Nie udało się sprawdzić. Sprawdź połączenie, a jeśli logowanie wygasło, zaloguj się ponownie.",
};

/** Która wersja działa, z przyciskiem, który od razu pyta serwer o nowszą, zamiast czekać na przeglądarkę. */
function VersionRow() {
  const { version, commit } = __PROJECT__;
  const [state, setState] = useState<UpdateCheck | "checking" | "fetching" | null>(null);
  // Kto zamknął ustawienia, zanim nowa wersja się pobrała, nie czeka już na przeładowanie: dostanie komunikat.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const busy = state === "checking" || state === "fetching" || state === "reloading";
  return (
    <Row
      title={
        <span className="tabular-nums">
          {version || "nieznana"}
          {commit && <span className="font-normal text-ink-3"> · {commit}</span>}
          {__DEMO__ && <span className="font-normal text-ink-3"> · pokazowa</span>}
        </span>
      }
      status={state ? UPDATE_NOTE[state] : null}
    >
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
          setState("checking");
          void checkForUpdate(undefined, { found: () => setState("fetching"), wanted: () => here.current }).then(setState, () => setState("failed"));
        }}
      >
        <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden /> Sprawdź aktualizacje
      </Button>
    </Row>
  );
}

/** Wiersz, który cały jest odnośnikiem na stronę poza aplikacją. */
function LinkRow({ to, icon: Icon, children }: { to: string; icon: typeof Sun; children: ReactNode }) {
  return (
    <a
      href={to}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors first:rounded-t-[calc(var(--radius-xl)-1px)] last:rounded-b-[calc(var(--radius-xl)-1px)] hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset max-md:py-3.5"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </a>
  );
}

/** Tekst licencji idzie razem z aplikacją, tak jak wymaga tego licencja BSD. */
const SNOWBALL_LICENSE = snowballLicense.slice(snowballLicense.indexOf("Copyright")).trim();

/**
 * Czym jest Skryba, która wersja działa, dokąd trafiają teksty, na jakich licencjach i gdzie szukać kodu.
 * Każda z tych spraw ma własną grupę, jak w pozostałych sekcjach ustawień.
 */
function About() {
  const { license, repository, demo } = __PROJECT__;
  /** Tekst licencji Snowball jest rozwinięty do przeczytania. */
  const [licenseShown, setLicenseShown] = useState(false);
  return (
    <>
      <section aria-labelledby="about-heading" className="flex flex-col gap-3 rounded-xl border bg-card p-4 md:p-5">
        <div className="flex flex-col gap-1.5">
          <h3 id="about-heading" className="font-serif text-xl">
            Skryba
          </h3>
          <p className="text-[0.9375rem] leading-relaxed">
            Warsztat pisarski na komputer i telefon. Książki z konspektem, dzienniki i luźne teksty trzyma w jednym miejscu, pamięta każdą
            wersję i przyjmuje zapiski pisane, dyktowane albo sfotografowane z kartki.
          </p>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Skryba jest wolnym oprogramowaniem: każdy może uruchomić ją na własnym serwerze i zmieniać według potrzeb.
        </p>
      </section>

      <Group title="Wersja">
        <VersionRow />
      </Group>

      <Group title="Prywatność">
        <Row title="Serwer" hint="Teksty zostają w bazie tego serwera." />
        {/* Opis ma zgadzać się z tym, co serwer naprawdę wysyła: trasy narzędzi w `apps/server/src/http.ts` i zapiski w `captures.ts`. */}
        <Row
          title="Dostawca AI"
          hint="Prośby idą do firmy, której model wybierzesz w „AI i dyktowanie”: Claude do Anthropic, GPT do OpenAI. Gdy serwer nie jest połączony z tą firmą, zadanie się nie wykona; Skryba nie wyśle tekstu do drugiej. Kluczem API OpenAI dostaje prośby z zastrzeżeniem, żeby nie zapisywać ich na koncie; dzienniki do wykrywania nadużyć może trzymać do 30 dni."
        />
        {/* Zgadza się z `apps/server/src/subscription.ts` i `providers.ts`: którędy idzie prośba, mówi `info.ai.channels`. */}
        <Row
          title="Subskrypcja zamiast klucza"
          hint="Gdy firma jest połączona Twoją subskrypcją, tę samą treść co kluczem wysyła oficjalne narzędzie tej firmy uruchamiane na serwerze: Claude Code do Anthropic, Codex do OpenAI. Prośba podlega wtedy ustawieniom Twojego konta u tej firmy (w tym zgodzie na uczenie modeli na Twoich rozmowach), a zastrzeżenia „nie zapisuj” z drogi kluczem tu nie ma. Narzędzie dokłada do prośby własne polecenia i może wysyłać firmie dane o swoim działaniu. Zdjęcia kartek narzędzie Codex dostaje jako pliki w katalogu tymczasowym serwera, usuwane po odpowiedzi. Gdy otwierasz „AI i dyktowanie”, Codex pyta OpenAI o limit Twojego planu; w tym pytaniu nie ma niczego z biblioteki."
        />
        <Row
          title="Klucze i logowanie"
          hint="Klucz API wpisany w „AI i dyktowanie” leży w pliku na serwerze, czytelnym tylko dla usługi Skryby; aplikacja pokazuje potem samą końcówkę. Logowanie subskrypcji trzymają narzędzia firm w katalogu danych serwera. Jedno i drugie nie trafia do biblioteki, na urządzenia ani do kopii biblioteki; jest za to w kopii zapasowej katalogu danych, jeśli ją robisz."
        />
        <Row
          title="Narzędzia AI"
          hint="Do wybranego modelu trafia to, co wyślesz narzędziem. Korekta, pytanie do tekstu i spójność wysyłają otwarty tekst, słownik — słowo ze zdaniem, w którym stoi. Tekst idzie cały, razem z uwagami na marginesie i przypisami. Dopytanie niesie też wcześniejsze pytania i odpowiedzi z tej samej rozmowy. Propozycja tytułu, streszczenia i etykiet wysyła otwarty tekst z jego tytułem i etykietami oraz nazwy etykiet używanych w bibliotece. Spójność dołącza inne teksty ze zbioru albo wcześniejsze rozdziały książki, gdy zaznaczysz porównanie z nimi. „Korekta i spójność” w książce wysyła wybrane rozdziały po kolei, każdy osobno, a przy spójności także te, które stoją przed nim: w całości albo, gdy się nie mieszczą, jako Twoje streszczenia. Zanim cokolwiek pójdzie, okno mówi, które to rozdziały. Korekta, spójność, pytanie o tekst i propozycja zbioru dla zapisku niosą też kilka zdań o autorze: te, które wpiszesz w „AI i dyktowanie”, a bez nich te z konfiguracji serwera. Narzędzie „Styl” liczy tekst na urządzeniu i niczego nie wysyła."
        />
        <Row
          title="Zdjęcia i nagrania"
          hint="Zdjęcie z zapisku idzie do modelu AI do przepisania. Nagranie przepisuje program na serwerze, a jego zapis trafia do modelu AI, który porządkuje interpunkcję i akapity. „Przepisz ponownie” wysyła je jeszcze raz. Za każdym razem model proponuje potem zbiór i tytuł: dostaje do tego nazwy i opisy zbiorów, ich ostatnie tytuły oraz początki wcześniej odłożonych zapisków. „Dyktuj do tekstu” w edytorze to takie samo nagranie i idzie tą samą drogą, tylko bez propozycji zbioru: ma już swoje miejsce. Dodanie zapisku pisanego niczego nie wysyła."
        />
        <Row
          title="Wyszukiwanie"
          hint="Pytanie do całej biblioteki wysyła samo pytanie i fragmenty tekstów, które znalazła do niego wyszukiwarka. Dopytanie niesie też wcześniejsze pytania i odpowiedzi z tej rozmowy oraz fragmenty, na które wskazała poprzednia odpowiedź. Zwykłe wyszukiwanie nie wysyła niczego."
        />
        {/* Synteza mowy należy do przeglądarki i systemu, nie do Skryby: o głosie sieciowym mówi też pasek w widoku do czytania. */}
        <Row
          title="Czytanie na głos"
          hint="Tekst czyta głos urządzenia: nic nie trafia do AI ani na serwer. Głos oznaczony „przez internet” należy do dostawcy przeglądarki albo systemu i może wysyłać mu czytany tekst. „Obok”, widok do czytania i ściąga niczego nie wysyłają."
        />
        {/* Zgadza się z `apps/server/src/copies.ts`: wysyłka idzie tylko pod adres zapisany w sekcji „Kopie” i tylko po włączeniu. */}
        <Row
          title="Kopie"
          hint="Kopia w repozytorium Git leży na tym serwerze. Dopiero gdy w sekcji „Kopie” podasz adres repozytorium i włączysz wysyłkę, wszystkie teksty wychodzą tam otwartym tekstem razem z wcześniejszymi wersjami i zostają w jego historii także po usunięciu tutaj; tekst z kosza nie ma tam pliku, ale jego wersje są w historii. Zapiski, zdjęcia i nagrania nie wychodzą. Klucz do wysyłki leży w katalogu danych serwera: nie trafia do biblioteki ani na urządzenia. Kopię zapasową katalogu danych robi osobny program na serwerze, a dokąd ją wysyła, zależy od tego, kto go ustawił."
        />
        {/* Zgadza się z `apps/server/src/ai.ts`: obraz do Claude buduje tylko `transcribePhotos`, z plików zapisku. */}
        <Row
          title="Obrazy w tekście"
          hint="Obraz wstawiony do tekstu leży na tym serwerze, a jego kopia na urządzeniu, z którego go wstawiono; do AI nie trafia nigdy. Narzędzia wysyłają tekst literami, więc po obrazie jest w nim tylko to, co widać w edytorze: opis i identyfikator pliku. Zdjęcie jest przed wysłaniem na serwer zmniejszane i zapisywane od nowa na urządzeniu, bez danych aparatu o miejscu i czasie; mały rysunek PNG albo GIF idzie bez zmian."
        />
      </Group>

      <Group title="Licencje">
        {license && (
          <Row title="Skryba">
            <span className="text-sm">{license}</span>
          </Row>
        )}
        <div>
          <Row title="Snowball" hint="Odmianę słów w wyszukiwarce liczy algorytm Snowball dla języka polskiego, przeniesiony na TypeScript.">
            {/* Oba napisy są tej samej długości: krótszy przestawiłby przycisk na wąskim ekranie w inne miejsce, spod palca. */}
            <Button variant="outline" size="sm" aria-expanded={licenseShown} onClick={() => setLicenseShown(!licenseShown)}>
              {licenseShown ? <EyeOff /> : <Eye />} {licenseShown ? "Ukryj licencję" : "Pokaż licencję"}
            </Button>
          </Row>
          {licenseShown && (
            <pre className="mx-4 mb-4 max-h-64 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{SNOWBALL_LICENSE}</pre>
          )}
        </div>
      </Group>

      {repository && (
        <Group title="Strony projektu">
          <LinkRow to={repository} icon={Code}>
            Kod źródłowy i instrukcja
          </LinkRow>
          {demo && !__DEMO__ && (
            <LinkRow to={demo} icon={MonitorPlay}>
              Wersja pokazowa
            </LinkRow>
          )}
          <LinkRow to={`${repository}/blob/main/CHANGELOG.md`} icon={History}>
            Historia zmian
          </LinkRow>
          <LinkRow to={`${repository}/issues`} icon={Bug}>
            Zgłoś błąd lub pomysł
          </LinkRow>
        </Group>
      )}
    </>
  );
}

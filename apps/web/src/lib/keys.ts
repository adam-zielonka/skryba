import { useEffect, useRef, useSyncExternalStore } from "react";
import { applePlatform } from "./platform.ts";
import { currentRoute } from "./router.ts";

/**
 * Skróty klawiszowe: lista poleceń, które je mają, skróty autora zapisane na urządzeniu i jeden nasłuch
 * klawiszy dla całej aplikacji. Skróty są ustawieniem urządzenia, nie biblioteki: klawiatura komputera
 * Apple i każda inna mają inne zwyczaje, a telefon klawiatury zwykle nie ma.
 *
 * Nowe polecenie to wiersz w `ROWS` z zasięgiem (`scope`) i skrótami domyślnymi oraz `useCommands` w widoku,
 * który je wykonuje. Okno w Ustawieniach, ściąga, podpowiedzi przy przyciskach i szybkie przejście biorą
 * wszystko stąd.
 */

/**
 * Skrót zapisany napisem: modyfikatory w stałej kolejności (`mod`, `ctrl`, `alt`, `shift`) i klawisz,
 * połączone plusami, na przykład `mod+shift+f`, `alt+enter`, `/`. `mod` to klawisz aplikacji: ⌘ na
 * komputerach Apple, Ctrl na pozostałych; `ctrl` istnieje tylko na Apple, gdzie jest osobnym klawiszem.
 */
export type Chord = string;

/**
 * Gdzie polecenie działa. Ten sam skrót może mieć polecenia o różnych zasięgach: wygrywa węższy
 * (`editor` przed `text`, `text` przed `app`), tak jak Ctrl+B pogrubia w treści, a poza nią zwija pasek boczny.
 */
export type Scope = "editor" | "text" | "app";

type Platformed = readonly Chord[] | { apple: readonly Chord[]; other: readonly Chord[] };

export type KeyGroupId = "pisanie" | "tekst" | "narzedzia" | "znajdz" | "przejscia" | "aplikacja" | "wyszukiwanie" | "konspekt";

export const KEY_GROUPS: readonly { id: KeyGroupId; title: string }[] = [
  { id: "pisanie", title: "Pisanie" },
  { id: "tekst", title: "Otwarty tekst" },
  { id: "narzedzia", title: "Narzędzia tekstu" },
  { id: "znajdz", title: "Znajdź i zamień w tekście" },
  { id: "przejscia", title: "Przejścia" },
  { id: "aplikacja", title: "Cała aplikacja" },
  { id: "wyszukiwanie", title: "Okno wyszukiwania" },
  { id: "konspekt", title: "Konspekt i fiszki książki" },
];

interface RowBase {
  id: string;
  label: string;
  note?: string;
  group: KeyGroupId;
}

/** Polecenie, któremu autor może zmienić skrót. */
interface CommandRow extends RowBase {
  scope: Scope;
  defaults: Platformed;
  /** Działa także przy otwartym oknie (szybkie przejście i wyszukiwanie otwierają się nad wszystkim). */
  always?: boolean;
}

/** Skrót stały: należy do edytora, okna albo listy i nie da się go przestawić. */
interface FixedRow extends RowBase {
  fixed: Platformed;
}

/** Nawigacja po aplikacji stoi na Alt, a na komputerach Apple na ⌃⌥: tam sam ⌥ z klawiszem wpisuje znak. */
const place = (key: string): Platformed => ({ apple: [`ctrl+alt+${key}`], other: [`alt+${key}`] });

const ROW_LIST = [
  // Pisanie: działa, gdy kursor stoi w treści tekstu.
  { id: "bold", label: "Pogrubienie", group: "pisanie", scope: "editor", defaults: ["mod+b"] },
  { id: "italic", label: "Kursywa", group: "pisanie", scope: "editor", defaults: ["mod+i"] },
  { id: "note", label: "Uwaga na marginesie", note: "Zaznaczone słowa stają się uwagą, a drugie naciśnięcie zdejmuje z nich znaczniki.", group: "pisanie", scope: "editor", defaults: ["mod+/"] },
  { id: "heading", label: "Nagłówek", group: "pisanie", scope: "editor", defaults: [] },
  { id: "quote", label: "Cytat", group: "pisanie", scope: "editor", defaults: [] },
  { id: "list", label: "Lista", group: "pisanie", scope: "editor", defaults: [] },
  { id: "scene", label: "Przerwa między scenami", group: "pisanie", scope: "editor", defaults: [] },
  { id: "footnote", label: "Przypis", group: "pisanie", scope: "editor", defaults: [] },
  { id: "link", label: "Wstaw odnośnik do tekstu", group: "pisanie", scope: "editor", defaults: [] },
  { id: "image", label: "Wstaw obraz", group: "pisanie", scope: "editor", defaults: [] },
  {
    id: "follow",
    label: "Przejdź odnośnikiem albo do przypisu i z powrotem",
    note: "Gdy kursor stoi w odnośniku do tekstu, w odsyłaczu albo na początku przypisu.",
    group: "pisanie",
    scope: "editor",
    defaults: ["alt+enter"],
  },
  { id: "undo", label: "Cofnij", group: "pisanie", fixed: ["mod+z"] },
  { id: "redo", label: "Ponów", group: "pisanie", fixed: { apple: ["mod+shift+z"], other: ["mod+y"] } },
  { id: "select-all", label: "Zaznacz cały tekst", group: "pisanie", fixed: ["mod+a"] },
  { id: "line-up", label: "Przesuń akapit wyżej", note: "Przesuwa wiersz, w którym stoi kursor; akapit pisany bez Entera jest jednym wierszem.", group: "pisanie", fixed: ["alt+arrowup"] },
  { id: "line-down", label: "Przesuń akapit niżej", group: "pisanie", fixed: ["alt+arrowdown"] },
  {
    id: "revert-smart",
    label: "Przywróć wpisany znak po zamianie na cudzysłów, myślnik albo wielokropek",
    note: "Zaraz po zamianie, gdy polska typografia przy pisaniu jest włączona.",
    group: "pisanie",
    fixed: ["backspace"],
  },

  // Otwarty tekst: działa w widoku tekstu, także gdy kursor stoi w tytule.
  { id: "save", label: "Zapisz wersję", group: "tekst", scope: "text", defaults: ["mod+s"] },
  { id: "focus", label: "Tryb skupienia", note: "Drugie naciśnięcie z niego wychodzi.", group: "tekst", scope: "text", defaults: ["mod+alt+f"] },
  { id: "leave-focus", label: "Wyjdź z trybu skupienia", group: "tekst", fixed: ["escape"] },
  { id: "reading", label: "Widok do czytania", group: "tekst", scope: "text", defaults: ["mod+alt+r"] },
  { id: "details", label: "Szczegóły tekstu", group: "tekst", scope: "text", defaults: [] },
  { id: "dictate", label: "Dyktuj do tekstu", note: "Gdy serwer umie przepisywać nagrania.", group: "tekst", scope: "text", defaults: ["mod+shift+d"] },
  { id: "previous", label: "Poprzedni rozdział albo wpis", group: "tekst", scope: "text", defaults: ["alt+pageup"] },
  { id: "next", label: "Następny rozdział albo wpis", group: "tekst", scope: "text", defaults: ["alt+pagedown"] },
  { id: "move", label: "Przenieś tekst do innego zbioru", group: "tekst", scope: "text", defaults: [] },
  { id: "download", label: "Pobierz tekst jako plik", group: "tekst", scope: "text", defaults: [] },
  { id: "trash", label: "Wyrzuć tekst do kosza", group: "tekst", scope: "text", defaults: [] },

  // Narzędzia obok tekstu: cyfry idą w kolejności paska narzędzi.
  { id: "tool-history", label: "Historia", group: "narzedzia", scope: "text", defaults: ["mod+alt+1"] },
  { id: "tool-proofread", label: "Korekta", group: "narzedzia", scope: "text", defaults: ["mod+alt+2"] },
  { id: "tool-dictionary", label: "Słownik", group: "narzedzia", scope: "text", defaults: ["mod+alt+3"] },
  { id: "tool-coherence", label: "Spójność", group: "narzedzia", scope: "text", defaults: ["mod+alt+4"] },
  { id: "tool-ask", label: "Zapytaj", group: "narzedzia", scope: "text", defaults: ["mod+alt+5"] },
  { id: "tool-style", label: "Styl", group: "narzedzia", scope: "text", defaults: ["mod+alt+6"] },
  { id: "tool-beside", label: "Obok", group: "narzedzia", scope: "text", defaults: ["mod+alt+7"] },
  { id: "tool-notes", label: "Uwagi", note: "Gdy tekst ma uwagę na marginesie.", group: "narzedzia", scope: "text", defaults: ["mod+alt+8"] },
  { id: "tool-source", label: "Źródło", note: "Gdy tekst powstał z kartki albo nagrania.", group: "narzedzia", scope: "text", defaults: ["mod+alt+9"] },

  { id: "find", label: "Otwórz pasek „znajdź i zamień”", group: "znajdz", fixed: ["mod+f"] },
  { id: "find-next", label: "Następne trafienie", group: "znajdz", fixed: ["mod+g"] },
  { id: "find-previous", label: "Poprzednie trafienie", group: "znajdz", fixed: ["mod+shift+g"] },
  { id: "find-close", label: "Zamknij pasek", group: "znajdz", fixed: ["escape"] },

  { id: "jump", label: "Szybkie przejście do tekstu albo zbioru", group: "przejscia", scope: "app", defaults: ["mod+k"], always: true },
  { id: "search", label: "Szukaj w bibliotece", group: "przejscia", scope: "app", defaults: ["mod+shift+f", "/"], always: true },
  { id: "home", label: "Dziś", group: "przejscia", scope: "app", defaults: place("1") },
  { id: "writing", label: "Pisanie: książki i teczki", group: "przejscia", scope: "app", defaults: place("2") },
  { id: "journal", label: "Dziennik", group: "przejscia", scope: "app", defaults: place("3") },
  { id: "inbox", label: "Zebrane", group: "przejscia", scope: "app", defaults: place("4") },
  { id: "stats", label: "Statystyki", group: "przejscia", scope: "app", defaults: place("5") },
  { id: "settings", label: "Ustawienia", group: "przejscia", scope: "app", defaults: ["mod+,"] },
  { id: "keys", label: "Skróty klawiszowe", group: "przejscia", scope: "app", defaults: [] },

  { id: "capture", label: "Nowy zapisek", group: "aplikacja", scope: "app", defaults: ["mod+j"] },
  {
    id: "new-text",
    label: "Nowy tekst w otwartym zbiorze",
    note: "W dzienniku wpis z dzisiejszą datą, w książce rozdział, w teczce tekst. Działa w zbiorze i w tekście, który do niego należy.",
    group: "aplikacja",
    scope: "app",
    defaults: place("n"),
  },
  { id: "sidebar", label: "Zwiń albo rozwiń pasek boczny", group: "aplikacja", scope: "app", defaults: ["mod+b"] },
  { id: "fullscreen", label: "Pełny ekran", note: "Na komputerze, gdy przeglądarka na to pozwala.", group: "aplikacja", scope: "app", defaults: [] },
  { id: "theme", label: "Przełącz motyw: papier albo przy świecy", group: "aplikacja", scope: "app", defaults: [] },
  { id: "new-book", label: "Nowa książka", group: "aplikacja", scope: "app", defaults: [] },
  { id: "new-journal", label: "Nowy dziennik", group: "aplikacja", scope: "app", defaults: [] },
  { id: "new-folder", label: "Nowa teczka", group: "aplikacja", scope: "app", defaults: [] },

  { id: "search-pick", label: "Następny albo poprzedni wynik", group: "wyszukiwanie", fixed: ["arrowdown", "arrowup"] },
  { id: "search-open", label: "Otwórz wybrany wynik", group: "wyszukiwanie", fixed: ["enter"] },
  { id: "search-ask", label: "Zapytaj AI o całą bibliotekę", note: "Gdy serwer ma klucz API.", group: "wyszukiwanie", fixed: ["mod+enter"] },

  {
    id: "reorder",
    label: "Przestaw rozdział",
    note: "Spacja na uchwycie rozdziału podnosi go, strzałki przesuwają, druga Spacja odkłada, a Esc anuluje.",
    group: "konspekt",
    fixed: ["space"],
  },
] as const satisfies readonly (CommandRow | FixedRow)[];

export type CommandId = Extract<(typeof ROW_LIST)[number], { scope: Scope }>["id"];
export type Command = CommandRow & { id: CommandId };
export type KeyRow = (CommandRow | FixedRow) & { id: string };

/** Wszystkie wiersze w kolejności, w jakiej pokazują je okno w Ustawieniach i ściąga. */
export const ROWS: readonly KeyRow[] = ROW_LIST;
export const COMMANDS: readonly Command[] = ROW_LIST.filter((row): row is Extract<(typeof ROW_LIST)[number], { scope: Scope }> => "scope" in row);
const COMMAND = new Map<string, Command>(COMMANDS.map((command) => [command.id, command]));

export const isCommand = (row: KeyRow): row is Command => "scope" in row;
export const commandOf = (id: CommandId): Command => COMMAND.get(id) as Command;

/** Najwyżej tyle skrótów ma jedno polecenie. */
export const MAX_CHORDS = 3;

const forPlatform = (keys: Platformed): readonly Chord[] => ("apple" in keys ? (applePlatform() ? keys.apple : keys.other) : keys);

export const defaultsOf = (id: CommandId): readonly Chord[] => forPlatform(commandOf(id).defaults);
/** Skróty wiersza stałego na tej klawiaturze. */
export const fixedOf = (row: KeyRow): readonly Chord[] => ("fixed" in row ? forPlatform(row.fixed) : []);

// ---------------------------------------------------------------------------------------------------------
// Zapis skrótu

const MODIFIERS = ["mod", "ctrl", "alt", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

interface Parts {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

/** Klawisze z nazwą; reszta to znak, który klawisz wpisuje. */
const NAMED: Record<string, string> = {
  Enter: "enter",
  Escape: "escape",
  " ": "space",
  Spacebar: "space",
  Backspace: "backspace",
  Delete: "delete",
  Tab: "tab",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  Insert: "insert",
};

const KEY_LABEL: Record<string, string> = {
  enter: "Enter",
  escape: "Esc",
  space: "Spacja",
  backspace: "Backspace",
  delete: "Delete",
  tab: "Tab",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  home: "Home",
  end: "End",
  pageup: "PgUp",
  pagedown: "PgDn",
  insert: "Insert",
};

/** Znak, który klawisz ma na układzie polskim i amerykańskim: potrzebny, gdy Shift albo ⌥ podaje inny. */
const PUNCTUATION: Record<string, string> = {
  Slash: "/",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

const FUNCTION_KEY = /^f([1-9]|1\d|2[0-4])$/;

function join(parts: Parts): Chord {
  return [...MODIFIERS.filter((name) => parts[name]), parts.key].join("+");
}

/** Rozkłada zapis skrótu; `null`, gdy napis nim nie jest. */
export function parseChord(chord: string): Parts | null {
  if (typeof chord !== "string" || chord.length === 0 || chord.length > 40) return null;
  // Klawiszem bywa sam plus: „mod++”.
  const plus = chord === "+" || chord.endsWith("++");
  const names = (plus ? chord.slice(0, -1) : chord).split("+");
  const key = plus ? "+" : (names.pop() ?? "");
  if (plus) names.pop();
  const parts: Parts = { mod: false, ctrl: false, alt: false, shift: false, key };
  for (const name of names) {
    if (!MODIFIERS.includes(name as Modifier) || parts[name as Modifier]) return null;
    parts[name as Modifier] = true;
  }
  const known = key in KEY_LABEL || FUNCTION_KEY.test(key) || ([...key].length === 1 && key === key.toLowerCase() && key.trim() !== "");
  // Zapis ma jedną postać: kolejność modyfikatorów jest stała, inaczej ten sam skrót byłby dwoma.
  return known && join(parts) === chord ? parts : null;
}

/** Klawisz zapisany tak, jak wygląda na klawiaturze. */
const keyLabel = (key: string): string => KEY_LABEL[key] ?? (FUNCTION_KEY.test(key) ? key.toUpperCase() : key.toUpperCase());

/** Skrót rozłożony na klawisze, do pokazania każdego osobno: „Ctrl”, „Shift”, „F”. */
export function chordKeys(chord: Chord): string[] {
  const parts = parseChord(chord);
  if (!parts) return [chord];
  const apple = applePlatform();
  // Na klawiaturze Apple modyfikatory stoją w kolejności ⌃ ⌥ ⇧ ⌘.
  const names = apple
    ? [parts.ctrl && "⌃", parts.alt && "⌥", parts.shift && "⇧", parts.mod && "⌘"]
    : [(parts.mod || parts.ctrl) && "Ctrl", parts.alt && "Alt", parts.shift && "Shift"];
  return [...names.filter((name): name is string => typeof name === "string"), keyLabel(parts.key)];
}

/** Skrót zapisany tak, jak wygląda na klawiaturze autora: „⇧⌘F” albo „Ctrl+Shift+F”. */
export function chordLabel(chord: Chord): string {
  return chordKeys(chord).join(applePlatform() ? "" : "+");
}

/** Sam klawisz albo klawisz z Shiftem: bez Ctrl, ⌘ i Alt jest zwykłym pisaniem. */
export function isPlain(chord: Chord): boolean {
  const parts = parseChord(chord);
  return parts !== null && !parts.mod && !parts.ctrl && !parts.alt && !FUNCTION_KEY.test(parts.key);
}

/** Co naciśnięcie znaczy: skrót, znak wpisany przez AltGr albo nic (sam modyfikator). */
export type Pressed = { chord: Chord } | { typed: string } | null;

/**
 * Czyta skrót z naciśnięcia. Litera i cyfra liczą się tak, jak je widać na klawiszu; gdy układ klawiatury
 * podaje w tym miejscu inny znak (cyrylica, ⌥ na komputerze Apple, Shift z cyfrą), liczy się miejsce klawisza.
 * Wyjątkiem jest AltGr, czyli na komputerach innych niż Apple także Ctrl+Alt: tam inny znak to pisanie
 * („ą”, „€”), a nie skrót, i nie wolno go autorowi zabrać.
 */
export function readKey(event: KeyboardEvent): Pressed {
  if (event.isComposing) return null;
  const apple = applePlatform();
  // Klawisz Windows nie jest klawiszem aplikacji: jego skróty należą do systemu.
  if (!apple && event.metaKey) return null;
  const parts: Parts = { mod: apple ? event.metaKey : event.ctrlKey, ctrl: apple && event.ctrlKey, alt: event.altKey, shift: event.shiftKey, key: "" };
  const named = NAMED[event.key] ?? (FUNCTION_KEY.test(event.key.toLowerCase()) ? event.key.toLowerCase() : undefined);
  if (named) return { chord: join({ ...parts, key: named }) };
  const typed = event.key;
  if ([...typed].length !== 1) {
    // Martwy klawisz albo nazwa bez znaku: skrótem jest tylko wtedy, gdy trzymany modyfikator wskazuje miejsce klawisza.
    if (typed !== "Dead" || !(parts.mod || parts.ctrl || parts.alt)) return null;
  }
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
  const digit = /^Digit(\d)$/.exec(event.code)?.[1];
  const base = letter ?? digit ?? PUNCTUATION[event.code];
  const held = parts.mod || parts.ctrl || parts.alt;
  // Klawiatura numeryczna z Altem wpisuje w Windows znak po jego numerze.
  if (held && event.code.startsWith("Numpad")) return null;
  const altGr = !apple && (event.getModifierState?.("AltGraph") === true || (event.ctrlKey && event.altKey));
  if (altGr) {
    if ([...typed].length !== 1) return null;
    // Znak inny niż ten z klawisza to litera albo symbol, który autor właśnie pisze.
    // Z Shiftem cyfra i znak przestankowy podają swój drugi znak („!”): to dalej ten sam klawisz.
    const sign = typed.toLowerCase();
    const shifted = parts.shift && !letter && /^[!-~]$/.test(sign);
    if (base ? sign !== base && !shifted : !/^[!-~]$/.test(sign)) return { typed };
    return { chord: join({ ...parts, key: base ?? sign }) };
  }
  if (!held) {
    if ([...typed].length !== 1) return null;
    // Shift jest częścią znaku („?”), ale nie litery: Shift+G to inny skrót niż G.
    const isLetter = typed.toLowerCase() !== typed.toUpperCase();
    return { chord: join({ ...parts, shift: parts.shift && isLetter, key: typed.toLowerCase() }) };
  }
  const ascii = /^[a-z]$/i.test(typed) ? typed.toLowerCase() : undefined;
  const plainSign = !parts.shift && !(apple && parts.alt) && /^[!-/:-@[-`{-~]$/.test(typed) ? typed : undefined;
  const key = ascii ?? digit ?? plainSign ?? base ?? ([...typed].length === 1 ? typed.toLowerCase() : undefined);
  return key ? { chord: join({ ...parts, key }) } : null;
}

/** Skrót z naciśnięcia; `null`, gdy naciśnięcie nim nie jest. */
export function chordOf(event: KeyboardEvent): Chord | null {
  const pressed = readKey(event);
  return pressed && "chord" in pressed ? pressed.chord : null;
}

// ---------------------------------------------------------------------------------------------------------
// Skróty autora na urządzeniu

type Overrides = Partial<Record<CommandId, readonly Chord[]>>;

export interface KeyTable {
  /** Skróty każdego polecenia, w kolejności, w jakiej autor je widzi. */
  of: Readonly<Record<CommandId, readonly Chord[]>>;
  /** Polecenia pod skrótem, od najwęższego zasięgu. */
  under: ReadonlyMap<Chord, readonly Command[]>;
  /** Polecenia, którym autor zmienił skróty. */
  custom: ReadonlySet<CommandId>;
}

const STORE_KEY = "skryba.keys";
const SCOPE_ORDER: Record<Scope, number> = { editor: 0, text: 1, app: 2 };
const listeners = new Set<() => void>();

const sameChords = (a: readonly Chord[], b: readonly Chord[]) => a.length === b.length && a.every((chord, index) => chord === b[index]);

/** Lista skrótów bez powtórzeń i bez zapisów, które skrótem nie są, najwyżej `MAX_CHORDS`. */
function cleanChords(value: unknown): Chord[] | null {
  if (!Array.isArray(value)) return null;
  const chords: Chord[] = [];
  for (const item of value) if (typeof item === "string" && parseChord(item) && !chords.includes(item)) chords.push(item);
  return chords.slice(0, MAX_CHORDS);
}

function read(): Overrides {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as unknown;
    if (!stored || typeof stored !== "object") return {};
    const overrides: Overrides = {};
    for (const [id, value] of Object.entries(stored)) {
      const chords = COMMAND.has(id) ? cleanChords(value) : null;
      if (chords) overrides[id as CommandId] = chords;
    }
    return overrides;
  } catch {
    return {};
  }
}

// Odczyt stoi po wszystkim, czego używa: `read` woła `parseChord` i `COMMAND`.
let overrides: Overrides = read();
let cached: { overrides: Overrides; apple: boolean; table: KeyTable } | null = null;

function build(): KeyTable {
  const of = {} as Record<CommandId, readonly Chord[]>;
  const under = new Map<Chord, Command[]>();
  const custom = new Set<CommandId>(COMMANDS.filter((command) => overrides[command.id]).map((command) => command.id));
  const taken = new Set<string>();
  // Dwa polecenia o tym samym zasięgu nie dzielą skrótu. Najpierw biorą je polecenia zmienione przez autora:
  // skrót domyślny dodany w nowszym wydaniu nie zabiera tego, który autor już komuś dał.
  for (const command of [...COMMANDS.filter((item) => custom.has(item.id)), ...COMMANDS.filter((item) => !custom.has(item.id))]) {
    const chords = (overrides[command.id] ?? defaultsOf(command.id)).filter((chord) => !taken.has(`${command.scope} ${chord}`));
    for (const chord of chords) {
      taken.add(`${command.scope} ${chord}`);
      under.set(chord, [...(under.get(chord) ?? []), command]);
    }
    of[command.id] = chords;
  }
  for (const commands of under.values()) commands.sort((a, b) => SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope]);
  return { of, under, custom };
}

/** Obowiązujące skróty: domyślne z nałożonymi zmianami autora. */
export function keyTable(): KeyTable {
  const apple = applePlatform();
  if (!cached || cached.overrides !== overrides || cached.apple !== apple) cached = { overrides, apple, table: build() };
  return cached.table;
}

function store(next: Overrides): void {
  overrides = next;
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: skróty działają do zamknięcia karty.
  }
  for (const listener of listeners) listener();
}

/** Zmiany, które przechodzą razem: polecenie dostaje skrót, a to, które go miało, traci. */
function change(patch: Partial<Record<CommandId, readonly Chord[]>>): void {
  const next: Overrides = { ...overrides };
  for (const [id, chords] of Object.entries(patch) as [CommandId, readonly Chord[]][]) {
    const clean = cleanChords(chords) ?? [];
    // Skróty takie jak domyślne nie są zmianą: polecenie pójdzie za nowymi domyślnymi w następnym wydaniu.
    if (sameChords(clean, defaultsOf(id))) delete next[id];
    else next[id] = clean;
  }
  store(next);
}

/** Polecenie o tym samym zasięgu, które ma już ten skrót. */
export function holderOf(chord: Chord, id: CommandId): Command | null {
  const scope = commandOf(id).scope;
  return keyTable().under.get(chord)?.find((command) => command.id !== id && command.scope === scope) ?? null;
}

/**
 * Ustawia skróty polecenia. Skrót, który miało inne polecenie o tym samym zasięgu, przechodzi tutaj:
 * to, kto pyta autora o zgodę, jest sprawą okna.
 */
export function setChords(id: CommandId, chords: readonly Chord[]): void {
  const patch: Partial<Record<CommandId, readonly Chord[]>> = { [id]: chords };
  for (const chord of chords) {
    const holder = holderOf(chord, id);
    if (holder) patch[holder.id] = (patch[holder.id] ?? keyTable().of[holder.id]).filter((item) => item !== chord);
  }
  change(patch);
}

/** Przywraca poleceniu skróty domyślne; zwraca polecenia, które przez to straciły skrót. */
export function resetChords(id: CommandId): Command[] {
  const lost = defaultsOf(id)
    .map((chord) => holderOf(chord, id))
    .filter((command): command is Command => command !== null);
  setChords(id, defaultsOf(id));
  return [...new Set(lost)];
}

/** Zapis zmian autora, do przywrócenia po „Cofnij”. */
export function keyOverrides(): Overrides {
  return overrides;
}

export function restoreOverrides(saved: Overrides): void {
  store({ ...saved });
}

export function resetAllChords(): void {
  store({});
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useKeys(): KeyTable {
  return useSyncExternalStore(subscribe, keyTable);
}

/** Najkrótszy skrót polecenia zapisany dla tej klawiatury; pusty napis, gdy polecenie go nie ma. */
export function keyHint(id: CommandId, table: KeyTable = keyTable()): string {
  const labels = table.of[id].map(chordLabel);
  return labels.reduce((best, label) => (best === "" || label.length < best.length ? label : best), "");
}

export function useKeyHint(id: CommandId): string {
  return keyHint(id, useKeys());
}

/** Nazwy klawiszy w zapisie `aria-keyshortcuts`: wartości `KeyboardEvent.key`, a spacja i plus słowem. */
const ARIA_NAMES: Record<string, string> = { ...Object.fromEntries(Object.entries(NAMED).map(([key, name]) => [name, key])), space: "Space", "+": "Plus" };

/**
 * Skróty polecenia dla czytnika ekranu (`aria-keyshortcuts`). Napis ze skrótem obok nazwy pozycji menu jest
 * przed nim ukryty: nazwa pozycji nie zmienia się wtedy razem ze skrótem, który autor sobie ustawił.
 */
export function ariaKeys(id: CommandId, table: KeyTable = keyTable()): string | undefined {
  const all = table.of[id].flatMap((chord) => {
    const parts = parseChord(chord);
    if (!parts) return [];
    const key = ARIA_NAMES[parts.key] ?? parts.key.toUpperCase();
    return [[parts.mod && (applePlatform() ? "Meta" : "Control"), parts.ctrl && "Control", parts.alt && "Alt", parts.shift && "Shift", key].filter(Boolean).join("+")];
  });
  return all.length > 0 ? all.join(" ") : undefined;
}

/** Napis z dopisanym skrótem, do dymka przy przycisku: „Pogrubienie (Ctrl+B)”. */
export const withHint = (label: string, hint: string): string => (hint ? `${label} (${hint})` : label);

// ---------------------------------------------------------------------------------------------------------
// Czego nie da się przypisać i co autor powinien wiedzieć

/** Skróty, których zmiana zabrałaby autorowi schowek. */
const CLIPBOARD: Record<Chord, string> = { "mod+c": "kopiuje", "mod+x": "wycina", "mod+v": "wkleja" };

/** Skróty, które przeglądarka zwykle bierze dla siebie, zanim strona je zobaczy. */
const BROWSER = new Set<Chord>(["mod+t", "mod+n", "mod+w", "mod+shift+t", "mod+shift+n", "mod+shift+w", "mod+tab", "mod+shift+tab", "ctrl+tab", "ctrl+shift+tab", "mod+q", "alt+f4"]);

/** Stały skrót z modyfikatorem, który stoi pod tym zapisem. */
function fixedUnder(chord: Chord): KeyRow | null {
  if (isPlain(chord)) return null;
  return ROWS.find((row) => fixedOf(row).includes(chord)) ?? null;
}

/** Dlaczego ten skrót nie może należeć do polecenia; `null`, gdy może. */
export function chordRefusal(chord: Chord, id: CommandId): string | null {
  const parts = parseChord(chord);
  if (!parts) return "Tego naciśnięcia nie da się zapisać jako skrótu.";
  const label = chordLabel(chord);
  const plain = isPlain(chord);
  const sign = [...parts.key].length === 1;
  if (plain && !sign) return `${label} jest potrzebny do pisania i poruszania się po aplikacji. Dodaj do niego ${applePlatform() ? "⌘, ⌃ albo ⌥" : "Ctrl albo Alt"}.`;
  if (plain && commandOf(id).scope === "editor") return `To polecenie działa w treści tekstu, gdzie sam znak jest pisaniem. Dodaj ${applePlatform() ? "⌘ albo ⌃" : "Ctrl albo Alt"}.`;
  if (applePlatform() && parts.alt && !parts.mod && !parts.ctrl && sign) return "Na komputerze Apple ⌥ z klawiszem wpisuje znak, na przykład ą. Dodaj ⌘ albo ⌃.";
  if (chord in CLIPBOARD) return `${label} ${CLIPBOARD[chord]} tekst w każdym polu.`;
  const fixed = fixedUnder(chord);
  if (fixed) return `${label} to stały skrót: „${fixed.label}”.`;
  return null;
}

/** Uwagi do skrótu, który polecenie już ma: gdzie nie zadziała i kto może go zabrać. */
export function chordNotes(chord: Chord, id: CommandId, table: KeyTable = keyTable()): string[] {
  const notes: string[] = [];
  const own = commandOf(id);
  const label = chordLabel(chord);
  const narrower = table.under.get(chord)?.find((command) => SCOPE_ORDER[command.scope] < SCOPE_ORDER[own.scope]);
  if (narrower) notes.push(`${narrower.scope === "editor" ? "W treści tekstu" : "Przy otwartym tekście"} ${label} należy do polecenia „${narrower.label}”.`);
  if (isPlain(chord)) notes.push(`${label} działa, gdy kursor nie stoi w polu do pisania. W Ustawieniach nie działa wcale.`);
  if (BROWSER.has(chord)) notes.push(`${label} przeglądarka zwykle zabiera dla siebie, zanim dotrze do Skryby.`);
  return notes;
}

// ---------------------------------------------------------------------------------------------------------
// Jeden nasłuch klawiszy

/** Fałsz znaczy: w tym miejscu polecenie nie ma nic do zrobienia, klawisz idzie dalej. */
type Run = () => boolean | undefined | void;

/** Kto zgłasza polecenie: widok pod oknami albo samo okno, którego inne okna nie uciszają. */
type Layer = "view" | "window";

interface Handler {
  run: Run;
  layer: Layer;
}

const handlers = new Map<CommandId, Handler[]>();
let recording = false;

/** Okno w Ustawieniach nagrywa skrót: przez ten czas żadne polecenie nie rusza. */
export function setRecording(on: boolean): void {
  recording = on;
}

function register(id: CommandId, handler: Handler): () => void {
  handlers.set(id, [...(handlers.get(id) ?? []), handler]);
  return () => {
    handlers.set(
      id,
      (handlers.get(id) ?? []).filter((item) => item !== handler),
    );
  };
}

/**
 * Widok mówi, co polecenia w nim robią. Gdy to samo polecenie zgłasza kilka widoków, wykonuje je ostatni
 * (widok zbioru podaje własne „nowy tekst” nad tym z całej aplikacji). Okno, które samo zgłasza polecenie
 * (`window`: widok do czytania zamyka się skrótem, który go otworzył), nie jest uciszane przez to, że jest oknem.
 */
export function useCommands(runs: Partial<Record<CommandId, Run>>, enabled = true, layer: Layer = "view"): void {
  const latest = useRef(runs);
  latest.current = runs;
  const ids = Object.keys(runs).sort().join(" ");
  useEffect(() => {
    if (!enabled || !ids) return;
    const offs = (ids.split(" ") as CommandId[]).map((id) => register(id, { layer, run: () => (latest.current[id] ? latest.current[id]?.() : false) }));
    return () => {
      for (const off of offs) off();
    };
  }, [ids, enabled, layer]);
}

/** Wykonuje polecenie tak, jak zrobiłby to jego skrót; fałsz, gdy nikt go teraz nie obsługuje. */
export function runCommand(id: CommandId): boolean {
  const handler = handlers.get(id)?.at(-1);
  return handler ? handler.run() !== false : false;
}

/** Czy fokus jest w miejscu, w którym się pisze: tam sam znak jest pisaniem. */
export function typingSomewhere(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/**
 * Czy otwarte okno zatrzymuje polecenie. Polecenia tekstu milkną pod każdym oknem (okno ma własne pola
 * i własny przycisk zapisu), a polecenia całej aplikacji tylko pod takim, w którym autor coś wypełnia:
 * z Ustawień, statystyk i wyszukiwania da się wyjść skrótem.
 */
function underWindow(scope: Scope): boolean {
  return document.querySelector(scope === "app" ? '[role="dialog"]:not([data-overlay]), [role="alertdialog"]' : '[role="dialog"], [role="alertdialog"]') !== null;
}

/** Nasłuch dla całej aplikacji, w fazie przechwytywania: skrót ma zadziałać, zanim zobaczy go edytor. */
export function handleKey(event: KeyboardEvent): void {
  if (recording) return;
  const chord = chordOf(event);
  const commands = chord ? keyTable().under.get(chord) : undefined;
  if (!chord || !commands) return;
  // W Ustawieniach „/” należy do ich własnej wyszukiwarki, tak jak mówi podpowiedź przy polu.
  if (isPlain(chord) && (typingSomewhere(event.target) || currentRoute().name === "settings")) return;
  const inText = event.target instanceof Element && event.target.closest(".cm-content") !== null;
  let stopped = false;
  for (const command of commands) {
    if (command.scope === "editor" && !inText) continue;
    const handler = handlers.get(command.id)?.at(-1);
    if (!handler) continue;
    if (!command.always && handler.layer === "view" && underWindow(command.scope)) {
      stopped = true;
      continue;
    }
    // Przytrzymany klawisz nie powtarza polecenia, ale i nie wraca do przeglądarki.
    if (!event.repeat && handler.run() === false) continue;
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  // Skrót zatrzymany przez okno nie robi też tego, co zrobiłaby z nim przeglądarka (Ctrl+S zapisałby stronę).
  if (stopped) event.preventDefault();
}

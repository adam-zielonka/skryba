import type { Block } from "@skryba/core";
import { applePlatform, shortcut } from "./platform.ts";

/**
 * Ściąga: Markdown, który Skryba rozumie, i skróty klawiszowe, które naprawdę działają. Jedno i drugie to
 * dane, nie opis wpisany w okno: nowa składnia albo nowy skrót dopisuje tu wiersz, a okno
 * (`components/Cheatsheet.tsx`) pokazuje go samo. Prawdy pilnuje `test/cheatsheet.test.tsx`: przykład musi
 * dać u parsera blok, który wiersz zapowiada, a każdy skrót ma tam sprawdzenie, że coś robi.
 */

/** Klawisz z modyfikatorami. `mod` to klawisz aplikacji: ⌘ na komputerach Apple, Ctrl na pozostałych. */
export interface Combo {
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Napis z klawisza: litera wielka, strzałka jako znak, słowo dla klawiszy z nazwą (Enter, Esc, Spacja). */
  key: string;
}

/** Skrót bywa inny na komputerach Apple i na pozostałych (ponów: ⇧⌘Z i Ctrl+Y). */
export type Keys = Combo | { apple: Combo; other: Combo };

/** Skrót zapisany tak, jak wygląda na klawiaturze autora: „⇧⌘F” albo „Ctrl+Shift+F”. */
export function keysLabel(keys: Keys): string {
  const apple = applePlatform();
  const combo = "key" in keys ? keys : apple ? keys.apple : keys.other;
  // Na klawiaturze Apple modyfikatory stoją przed klawiszem bez plusów, w kolejności ⌥ ⇧ ⌘.
  if (apple) return `${combo.alt ? "⌥" : ""}${combo.shift ? "⇧" : ""}${combo.mod ? shortcut(combo.key) : combo.key}`;
  const rest = `${combo.alt ? "Alt+" : ""}${combo.shift ? "Shift+" : ""}${combo.key}`;
  return combo.mod ? shortcut(rest) : rest;
}

export interface MarkdownRow {
  id: string;
  name: string;
  /** To, co autor wpisuje. Okno składa ten przykład tym samym parserem co pliki, więc pokazuje to, co naprawdę wyjdzie. */
  sample: string;
  /** Co robi z tym składanie do pliku. */
  compiled: string;
  /** Blok, który ma z przykładu powstać; lista, gdy powstają różne. */
  makes: Block["type"] | Block["type"][];
  /** Skrót, który wstawia te znaki. */
  keys?: Keys;
}

export interface MarkdownGroup {
  id: string;
  title: string;
  rows: MarkdownRow[];
}

export const MARKDOWN: MarkdownGroup[] = [
  {
    id: "akapity",
    title: "Akapity i wiersze",
    rows: [
      {
        id: "akapit",
        name: "Akapit",
        sample: "Lena zamknęła kantor o zmierzchu.\n\nRano klucz nie pasował do zamka.",
        compiled: "Pusty wiersz zaczyna nowy akapit. W pliku EPUB, Worda i do druku akapit zaczyna się wcięciem, poza pierwszym pod nagłówkiem i po przerwie między scenami.",
        makes: "paragraph",
      },
      {
        id: "wiersz",
        name: "Nowy wiersz",
        sample: "Kto liczy schody,\nten nie patrzy w górę.",
        compiled: "Sam Enter zaczyna nowy wiersz tego samego akapitu: tak zapisuje się wiersze i adresy. W pliku zostaje złamaniem wiersza.",
        makes: "paragraph",
      },
    ],
  },
  {
    id: "naglowki",
    title: "Nagłówki",
    rows: [
      {
        id: "naglowek",
        name: "Nagłówek",
        sample: "# Na dworcu",
        compiled:
          "Od jednego do sześciu krzyżyków i odstęp. W pliku to śródtytuł pod tytułem rozdziału; więcej krzyżyków to niższy stopień (w pliku Worda wszystkie są jednego stopnia). Tytuł rozdziału bierze się z tytułu tekstu, nie z nagłówka.",
        makes: "heading",
      },
    ],
  },
  {
    id: "wyroznienia",
    title: "Wyróżnienia",
    rows: [
      {
        id: "kursywa",
        name: "Kursywa",
        sample: "Powiedziała to *cicho* albo _cicho_.",
        compiled: "W pliku kursywa. Podkreślnik w środku słowa, jak w „stara_wersja_2”, zostaje zwykłym znakiem.",
        makes: "paragraph",
        keys: { mod: true, key: "I" },
      },
      {
        id: "pogrubienie",
        name: "Pogrubienie",
        sample: "To było **ważne** albo __ważne__.",
        compiled: "W pliku pogrubienie.",
        makes: "paragraph",
        keys: { mod: true, key: "B" },
      },
      {
        id: "oba",
        name: "Jedno i drugie",
        sample: "Krzyknął ***teraz***.",
        compiled: "W pliku pogrubiona kursywa. Wyróżnienie nie przechodzi do następnego akapitu: w każdym zapisuje się je osobno.",
        makes: "paragraph",
      },
    ],
  },
  {
    id: "cytat-listy",
    title: "Cytat i listy",
    rows: [
      {
        id: "cytat",
        name: "Cytat",
        sample: "> Światło trzeba mieć gotowe\n> wcześniej niż ciemność.",
        compiled: "Wiersze zaczęte znakiem > stają się w pliku blokiem cytatu: wciętym i złożonym kursywą.",
        makes: "quote",
      },
      {
        id: "lista",
        name: "Lista punktowana",
        sample: "- chleb\n- sól\n- zapałki",
        compiled: "Łącznik, gwiazdka albo plus i odstęp. W pliku lista z punktami. Lista ma jeden poziom: wcięta pozycja staje w tym samym szeregu.",
        makes: "list",
      },
      {
        id: "lista-numerowana",
        name: "Lista numerowana",
        sample: "1. Wstać.\n2. Zaparzyć kawę.\n3. Pisać.",
        compiled: "Liczba z kropką albo nawiasem. W pliku zostają numery, które wpisano, także 3, 5, 9. Lista pisana samymi jedynkami liczy się sama.",
        makes: "list",
      },
    ],
  },
  {
    id: "sceny",
    title: "Sceny",
    rows: [
      {
        id: "przerwa",
        name: "Przerwa między scenami",
        sample: "***",
        compiled: "Trzy gwiazdki, łączniki albo podkreślniki w osobnym wierszu. W pliku staje tu wyśrodkowany znak, który wpisujesz przy składaniu (domyślnie * * *).",
        makes: "break",
      },
    ],
  },
  {
    id: "skryba",
    title: "Uwagi, przypisy i odnośniki",
    rows: [
      {
        id: "uwaga",
        name: "Uwaga na marginesie",
        sample: "Lena otworzyła drzwi. %% Czy nie za wcześnie? %%",
        compiled: "Dla autora: w edytorze jest wyróżniona, a listę uwag z całego tekstu pokazuje narzędzie „Uwagi”. W pliku i w widoku do czytania jej nie ma. Zamyka się ją w tym samym wierszu.",
        makes: "paragraph",
        keys: { mod: true, key: "/" },
      },
      {
        id: "przypis",
        name: "Przypis",
        sample: "Kantor zamknięto w lutym[^1].\n\n[^1]: Według dziennika portu.",
        compiled:
          "Odsyłacz w zdaniu i treść w osobnym akapicie, pod tą samą etykietą; wstawia je razem przycisk nad tekstem. Numery liczą się same. W pliku Worda przypis staje na dole strony, a w EPUB-ie i w druku na końcu rozdziału.",
        makes: ["paragraph", "footnotes"],
      },
      {
        id: "odnosnik",
        name: "Odnośnik do tekstu",
        sample: "To samo miejsce co w [Latarni](skryba:tekst/latarnia).",
        compiled: "Wstawia go przycisk nad tekstem, razem z adresem. W edytorze otwiera tamten tekst, a w pliku zostają same słowa. Tak samo traci adres odnośnik do strony w internecie.",
        makes: "paragraph",
      },
    ],
  },
  {
    id: "kod",
    title: "Kod",
    rows: [
      {
        id: "kod",
        name: "Kod w wierszu",
        sample: 'Wpisz `git commit -m "dzień 3"` i czekaj.',
        compiled:
          "Między grawisami typografia niczego nie zamienia: cudzysłowy, łączniki i kropki zostają takie, jak je wpisano. Grawisy zostają w pliku razem z treścią; osobnego kroju pisma dla kodu składanie nie ma.",
        makes: "paragraph",
      },
    ],
  },
];

/** Obraz nie ma własnego wiersza: przykład musiałby wskazywać plik, którego na serwerze autora nie ma. */
export const MARKDOWN_IMAGE =
  "Obraz też wstawia przycisk nad tekstem: w treści zostaje po nim znacznik ![opis](adres), a w edytorze widać go pod wierszem. W pliku staje pod akapitem, a opis jest jego tekstem zastępczym.";

/** To, czego Skryba w Markdownie nie rozumie; mówi o tym jedno zdanie pod ściągą. */
export const MARKDOWN_REST = "Tabele, przekreślenie, bloki kodu między wierszami ``` i znaczniki HTML nie mają w Skrybie znaczenia: zostają w pliku zwykłym tekstem, razem ze swoimi znakami.";

export interface ShortcutRow {
  id: string;
  label: string;
  /** Skróty równorzędne: każdy robi to samo. */
  keys: Keys[];
  note?: string;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  rows: ShortcutRow[];
}

const mod = (key: string): Combo => ({ mod: true, key });

export const SHORTCUTS: ShortcutGroup[] = [
  {
    id: "pisanie",
    title: "Pisanie",
    rows: [
      { id: "bold", label: "Pogrubienie", keys: [mod("B")] },
      { id: "italic", label: "Kursywa", keys: [mod("I")] },
      { id: "note", label: "Uwaga na marginesie", keys: [mod("/")], note: "Zaznaczone słowa stają się uwagą, a drugie naciśnięcie zdejmuje z nich znaczniki." },
      {
        id: "follow",
        label: "Przejdź odnośnikiem albo do przypisu i z powrotem",
        keys: [{ alt: true, key: "Enter" }],
        note: "Gdy kursor stoi w odnośniku do tekstu, w odsyłaczu albo na początku przypisu.",
      },
      { id: "undo", label: "Cofnij", keys: [mod("Z")] },
      { id: "redo", label: "Ponów", keys: [{ apple: { mod: true, shift: true, key: "Z" }, other: mod("Y") }] },
      { id: "select-all", label: "Zaznacz cały tekst", keys: [mod("A")] },
      { id: "line-up", label: "Przesuń akapit wyżej", keys: [{ alt: true, key: "↑" }], note: "Przesuwa wiersz, w którym stoi kursor; akapit pisany bez Entera jest jednym wierszem." },
      { id: "line-down", label: "Przesuń akapit niżej", keys: [{ alt: true, key: "↓" }] },
      { id: "save", label: "Zapisz wersję", keys: [mod("S")] },
      {
        id: "revert-smart",
        label: "Przywróć wpisany znak po zamianie na cudzysłów, myślnik albo wielokropek",
        keys: [{ key: "Backspace" }],
        note: "Zaraz po zamianie, gdy polska typografia przy pisaniu jest włączona.",
      },
      { id: "leave-focus", label: "Wyjdź z trybu skupienia", keys: [{ key: "Esc" }] },
    ],
  },
  {
    id: "znajdz",
    title: "Znajdź i zamień w tekście",
    rows: [
      { id: "find", label: "Otwórz pasek „znajdź i zamień”", keys: [mod("F")] },
      { id: "find-next", label: "Następne trafienie", keys: [mod("G")] },
      { id: "find-previous", label: "Poprzednie trafienie", keys: [{ mod: true, shift: true, key: "G" }] },
      { id: "find-close", label: "Zamknij pasek", keys: [{ key: "Esc" }] },
    ],
  },
  {
    id: "aplikacja",
    title: "Cała aplikacja",
    rows: [
      { id: "jump", label: "Szybkie przejście do tekstu albo zbioru", keys: [mod("K")] },
      {
        id: "search",
        label: "Szukaj w bibliotece",
        keys: [{ mod: true, shift: true, key: "F" }, { key: "/" }],
        note: "Ukośnik działa, gdy kursor nie stoi w polu do pisania. W Ustawieniach przenosi do ich własnej wyszukiwarki.",
      },
      { id: "sidebar", label: "Zwiń albo rozwiń pasek boczny", keys: [mod("B")], note: "Poza treścią tekstu: w edytorze ten sam skrót pogrubia." },
    ],
  },
  {
    id: "wyszukiwanie",
    title: "Okno wyszukiwania",
    rows: [
      { id: "search-pick", label: "Następny albo poprzedni wynik", keys: [{ key: "↓" }, { key: "↑" }] },
      { id: "search-open", label: "Otwórz wybrany wynik", keys: [{ key: "Enter" }] },
      { id: "search-ask", label: "Zapytaj Claude o całą bibliotekę", keys: [{ mod: true, key: "Enter" }], note: "Gdy serwer ma Claude." },
    ],
  },
  {
    id: "konspekt",
    title: "Konspekt i fiszki książki",
    rows: [
      {
        id: "reorder",
        label: "Przestaw rozdział",
        keys: [{ key: "Spacja" }],
        note: "Spacja na uchwycie rozdziału podnosi go, strzałki przesuwają, druga Spacja odkłada, a Esc anuluje.",
      },
    ],
  },
];

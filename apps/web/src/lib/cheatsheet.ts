import type { Block } from "@skryba/core";
import { type Chord, type CommandId, KEY_GROUPS, type KeyTable, ROWS, chordNotes, fixedOf, isCommand, keyTable } from "./keys.ts";

/**
 * Ściąga: Markdown, który Skryba rozumie, i skróty klawiszowe, które naprawdę działają. Jedno i drugie to
 * dane, nie opis wpisany w okno: nowa składnia dopisuje wiersz tutaj, nowy skrót wiersz w `lib/keys.ts`,
 * a okno (`components/Cheatsheet.tsx`) pokazuje je samo. Prawdy pilnuje `test/cheatsheet.test.tsx`: przykład
 * musi dać u parsera blok, który wiersz zapowiada, a każdy skrót ma tam sprawdzenie, że coś robi.
 */

export interface MarkdownRow {
  id: string;
  name: string;
  /** To, co autor wpisuje. Okno składa ten przykład tym samym parserem co pliki, więc pokazuje to, co naprawdę wyjdzie. */
  sample: string;
  /** Co robi z tym składanie do pliku. */
  compiled: string;
  /** Blok, który ma z przykładu powstać; lista, gdy powstają różne. */
  makes: Block["type"] | Block["type"][];
  /** Polecenie, które wstawia te znaki; wiersz pokazuje skrót, który autor ma dla niego ustawiony. */
  command?: CommandId;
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
        command: "heading",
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
        command: "italic",
      },
      {
        id: "pogrubienie",
        name: "Pogrubienie",
        sample: "To było **ważne** albo __ważne__.",
        compiled: "W pliku pogrubienie.",
        makes: "paragraph",
        command: "bold",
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
        command: "quote",
      },
      {
        id: "lista",
        name: "Lista punktowana",
        sample: "- chleb\n- sól\n- zapałki",
        compiled: "Łącznik, gwiazdka albo plus i odstęp. W pliku lista z punktami. Lista ma jeden poziom: wcięta pozycja staje w tym samym szeregu.",
        makes: "list",
        command: "list",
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
        command: "scene",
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
        command: "note",
      },
      {
        id: "przypis",
        name: "Przypis",
        sample: "Kantor zamknięto w lutym[^1].\n\n[^1]: Według dziennika portu.",
        compiled:
          "Odsyłacz w zdaniu i treść w osobnym akapicie, pod tą samą etykietą; wstawia je razem przycisk nad tekstem. Numery liczą się same. W pliku Worda przypis staje na dole strony, a w EPUB-ie i w druku na końcu rozdziału.",
        makes: ["paragraph", "footnotes"],
        command: "footnote",
      },
      {
        id: "odnosnik",
        name: "Odnośnik do tekstu",
        sample: "To samo miejsce co w [Latarni](skryba:tekst/latarnia).",
        compiled: "Wstawia go przycisk nad tekstem, razem z adresem. W edytorze otwiera tamten tekst, a w pliku zostają same słowa. Tak samo traci adres odnośnik do strony w internecie.",
        makes: "paragraph",
        command: "link",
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
  keys: readonly Chord[];
  note?: string;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  rows: ShortcutRow[];
}

/**
 * Skróty, które działają na tym urządzeniu: stałe i te, które autor ma ustawione dla poleceń. Polecenia bez
 * skrótu ściąga pomija; całą listę, razem z nimi, pokazują Ustawienia → Skróty klawiszowe.
 */
export function shortcutGroups(table: KeyTable = keyTable()): ShortcutGroup[] {
  return KEY_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    rows: ROWS.filter((row) => row.group === group.id).flatMap((row): ShortcutRow[] => {
      const keys = isCommand(row) ? table.of[row.id] : fixedOf(row);
      if (keys.length === 0) return [];
      // Uwagi o tym, gdzie skrót ustępuje innemu, liczą się z obecnych skrótów, nie z opisu.
      const notes = [...(row.note ? [row.note] : []), ...(isCommand(row) ? [...new Set(keys.flatMap((chord) => chordNotes(chord, row.id, table)))] : [])];
      return [{ id: row.id, label: row.label, keys, ...(notes.length > 0 ? { note: notes.join(" ") } : {}) }];
    }),
  })).filter((group) => group.rows.length > 0);
}

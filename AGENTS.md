# Skryba — wskazówki dla agentów

Skryba to warsztat pisarski: serwer z dziennikiem zdarzeń i aplikacja WWW (PWA).
Interfejs i komunikaty są po polsku.

## Układ

- `packages/core` — wspólne typy zdarzeń i czysta funkcja stanu (`validate`, `apply`).
  Ten sam kod działa na serwerze, w przeglądarce i w wersji pokazowej.
- `apps/server` — Hono + WebSocket + SQLite (`node:sqlite`). Dziennik zdarzeń jest
  jedynym źródłem prawdy; stan biblioteki powstaje z jego odtworzenia.
- `apps/web` — React + CodeMirror. Zmiany idą do lokalnej kolejki (IndexedDB)
  i dopiero potem na serwer, więc pisanie działa bez sieci.
  - `src/shell` — pasek boczny, dolne zakładki telefonu, wyszukiwarka (Ctrl/⌘K).
  - `src/views` — Dziś, Pisanie, książka, dziennik, teczka, ustawienia i statystyki
    (dwa ostatnie jako okno nad bieżącym widokiem, `components/Overlay.tsx`); `src/components` — edytor
    z narzędziami, Zebrane, ustawienia i części wspólne (`shelf.tsx`, `bits.tsx`).
  - `src/components/ui` — komponenty shadcn/ui (styl radix-nova) z kolorami
    z `src/styles.css`. Nowe elementy interfejsu buduj z nich, nie od zera.

## Pojęcia

- Tekst (`Work`) należy do zbioru (`shelf`). Zbiór ma rodzaj: książka, dziennik albo
  teczka (`shelf.set`); zbiór bez ustawień istnieje, dopóki ma choć jeden tekst.
- Książka: kolejność rozdziałów i nagłówki części to `outline` zbioru; tekst ma rolę
  (rękopis, notatka, odłożony), etap pracy i streszczenie. Składanie do plików robi
  `packages/core/src/manuscript.ts` — bez zależności, więc działa też w przeglądarce.
- Dziennik: wpisy mają datę (`date`); widoki liczą się z niej, nie z daty utworzenia.
  Tekst może mieć też godzinę i miejsce pisania (`time`, `place`); wpisy jednego dnia
  układa godzina, a gdy jej brak — chwila utworzenia (`byEntryTime`).
- Zapisek (`Capture`) czeka w „Zebranych”, aż stanie się tekstem albo dopiskiem.
  Po przepisaniu zdjęcia lub nagrania serwer dokłada propozycję (`capture.suggested`):
  datę i godzinę zapisane na kartce oraz zbiór i tytuł. Podpowiedź uczy się autora
  z kontekstu, nie z treningu: `filingContext` w `apps/server/src/captures.ts` podaje
  Claude zbiory i ostatnie decyzje autora razem z poprawkami jego propozycji.
- Statystyki powstają ze śladu pisania (`Library.activity`): `apply` dopisuje do niego
  zmianę liczby słów przy każdym zapisie, w podziale na godzinę (czas uniwersalny), tekst,
  urządzenie i źródło. Liczy je `packages/core/src/stats.ts`; dni i godziny przelicza na
  czas lokalny dopiero tam. Import liczy się tam pod własną datą tekstu (`Work.date`),
  a dopiero bez niej w dniu wgrania. Nowe pole wyliczane z historii wymaga świeżej migawki
  u klientów ze starszą kopią — patrz `stale` w `apps/web/src/sync.ts`.
- Urządzenia dostają zdarzenia w kolejności numerów: `Engine.deliver` kolejkuje to, co słuchacz
  dopisze w trakcie rozsyłania (np. „przepisuję” zaraz po nowym zapisku). Kopia w przeglądarce
  składa je tylko po kolei; numer przed czasem czeka, a zgubioną zmianę naprawia migawka
  (`resync` w `apps/web/src/sync.ts`).
- Ustawienia są dwojakie: wspólne dla urządzeń (zdarzenie `prefs.set`, np. dzienny cel)
  i lokalne dla urządzenia (`apps/web/src/lib/prefs.ts`: paleta, skład tekstu w edytorze).
- Kolory serii na wykresach (`--chart-*`, `--heat-*` w `styles.css`) są sprawdzone pod
  kątem rozróżnialności przy daltonizmie w obu motywach; zmieniając je, sprawdź ponownie.

## Zasady

- Dziennik zdarzeń jest tylko do dopisywania. Nie zmieniaj znaczenia istniejących
  typów zdarzeń; nowe potrzeby to nowe typy albo nowe pola opcjonalne.
- Tekstów użytkownika nie wolno zgubić: żadnej zmiany, która nadpisuje wersję
  bez śladu w historii. Rozjazd dwóch urządzeń zostawia obie wersje.
- Serwer ma jednego pisarza. Skrypty piszące do bazy (`scripts/import.ts`)
  działają tylko przy zatrzymanym serwerze.
- Nieznane typy zdarzeń `apply` pomija, więc starszy klient nie psuje się na nowszym
  dzienniku; nie zakładaj jednak, że starszy serwer odtworzy nowe zdarzenia poprawnie.
- Słownictwo interfejsu: tekst, zbiór (książka / dziennik / teczka), rozdział, wpis,
  zapisek, Zebrane. Nie „utwór”, „półka” ani „skrzynka” w nowych napisach.
- W repozytorium nie ma prawdziwych tekstów ani adresów. Testy i wersja pokazowa
  korzystają wyłącznie z wymyślonych przykładów.
- Wywołania Claude idą przez oficjalny SDK w `apps/server/src/ai.ts`; każde
  zużycie jest zapisywane zdarzeniem `ai.used`.

## Skille

Procedury z pułapkami, które już raz kosztowały czas, są w `.agents/skills/`
(Claude Code widzi je przez dowiązanie `.claude/skills`):

- `skryba-import` — wgrywanie tekstów z Gita, Dziennika Apple i OneNote: przegląd
  źródła, próba na kopii bazy, import przy zatrzymanym serwerze.
- `skryba-deploy` — wdrożenie na własnym serwerze, próba na kopii danych, cofanie.
- `skryba-new-event` — nowy typ zdarzenia, nowe pole albo wartość liczona z historii.
- `skryba-visual-check` — zrzuty wersji pokazowej na komputerze i telefonie po zmianie interfejsu.

## Sprawdzenie przed oddaniem

```
pnpm check        # typy i testy wszystkich pakietów
pnpm build        # aplikacja WWW i serwer
pnpm build:demo   # wersja pokazowa bez serwera
```

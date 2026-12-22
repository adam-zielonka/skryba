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
  - `src/shell` — pasek boczny, dolne zakładki telefonu, szybkie przejście (Ctrl/⌘K).
  - `src/views` — Dziś, Pisanie, książka, dziennik, teczka, wyszukiwanie, ustawienia i statystyki
    (trzy ostatnie jako okno nad bieżącym widokiem, `components/Overlay.tsx`); `src/components` — edytor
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
- Nagranie wybrane z pliku niesie w `capture.added` pole `recorded`: chwilę nagrania odczytaną
  w przeglądarce z metadanych MP4 (`mp4CreationTime` w `lib/media.ts`), w czasie urządzenia autora.
  Serwer oddaje ją jako datę i godzinę w `capture.suggested`, tak jak datę z kartki.
- Seria zdjęć (`components/PhotoCapture.tsx`): kartki ułożone w grupy, każda grupa to jedno
  `capture.added`. Z `split: true` serwer prosi Claude o podział na wpisy z własną datą
  (`transcribePhotos` w `apps/server/src/ai.ts`, paczki po kilka zdjęć) i dla każdego wpisu
  poza pierwszym sam dopisuje zapisek z `from` wskazującym serię. Klient nie może wysłać `from`.
- Statystyki powstają ze śladu pisania (`Library.activity`): `apply` dopisuje do niego
  zmianę liczby słów przy każdym zapisie, w podziale na godzinę (czas uniwersalny), tekst,
  urządzenie i źródło. Liczy je `packages/core/src/stats.ts`; dni i godziny przelicza na
  czas lokalny dopiero tam. Import i zapiski (źródła `import` i `capture`) liczą się tam pod
  własną datą i godziną tekstu (`Work.date`, `Work.time`); bez daty zostaje dzień zdarzenia,
  bez godziny — żadna, chyba że zapisek odłożono w dniu wpisu. Nowe pole wyliczane z historii wymaga świeżej migawki
  u klientów ze starszą kopią — patrz `stale` w `apps/web/src/sync.ts`.
- Urządzenia dostają zdarzenia w kolejności numerów: `Engine.deliver` kolejkuje to, co słuchacz
  dopisze w trakcie rozsyłania (np. „przepisuję” zaraz po nowym zapisku). Kopia w przeglądarce
  składa je tylko po kolei; numer przed czasem czeka, a zgubioną zmianę naprawia migawka
  (`resync` w `apps/web/src/sync.ts`).
- Model i głębokość rozumowania Claude wybiera autor (`prefs.set` z polem `ai`, raz dla wszystkich
  zadań albo osobno dla każdej grupy z `AI_TASKS`). Lista modeli, grup i domyślnych poziomów jest
  w `packages/core/src/assistant.ts`; serwer pyta o nie przy każdym wywołaniu (`Ai.choice`).
  Nowe wywołanie Claude podaje `task`, nie własny poziom namysłu. Odpowiedzi narzędzi wracają
  przez `slowJson` w `apps/server/src/http.ts`, bo pośrednik przed serwerem zrywa ciche połączenia.
  Gdy wychodzi nowsze wydanie modelu w tej samej cenie, zastępuje poprzednie na liście `AI_MODELS`,
  a poprzednie trafia do `AI_SUCCESSORS`: dziennik i kolejki urządzeń mogą dalej nieść stary
  identyfikator, więc `validate` go przyjmuje, a `apply` i `aiChoice` zamieniają na następcę.
  Przy takiej zmianie dopisz ceny w `PRICES` (`apps/server/src/ai.ts`), także dla modeli, na które
  API przechodzi po odmowie, i sprawdź identyfikatory w Models API zamiast je zgadywać.
- Wyszukiwanie (`packages/core/src/search`) działa na kopii biblioteki w przeglądarce, więc także bez
  sieci i w wersji pokazowej. `SearchIndex` to słownik słów i tablice ich numerów dla każdego tekstu;
  `sync` dogania bibliotekę po tożsamości obiektów (`apply` zostawia nietknięte teksty tymi samymi
  obiektami), a `apps/web/src/lib/search.ts` buduje indeks w tle małymi porcjami. Nic z indeksu nie
  trafia do dziennika zdarzeń ani na dysk. Składnię zapytań opisuje `query.ts`.
- Odmiana w wyszukiwaniu to trzy warstwy w `search/tokens.ts` (`stemsOf`): krótka lista form
  nieregularnych (`irregular-pl.ts`: sen – snu), stemmer Snowball przeniesiony ręcznie
  (`stem-pl.ts`, licencja w `LICENSES/snowball.txt`) i poprawki po nim (`unify`). Słowo może mieć
  rdzeń dodatkowy, gdy forma nie mówi, od czego pochodzi („ręce”: ręka; „ulice”: ulica); dopasowanie
  przez taki rdzeń waży mniej. Każda poprawka musi działać na wszystkie rdzenie jednakowo, inaczej
  rozdzieli formy, które dotąd były razem; zmianę sprawdza test rodzin wyrazów w `test/search.test.ts`.
- Literówki wyszukiwarka wybacza tylko słowu, którego w bibliotece nie ma wcale, i zawsze mówi o tym
  wprost (`corrections`). Wyniki mają poziomy: wszystkie słowa, podobne słowa, część słów; przy
  części słów nie liczą się słowa pomocnicze (`stopwords-pl.ts`).
- Pytanie do całej biblioteki (`apps/server/src/library.ts`) to dwa wywołania Claude: najpierw słowa
  do szukania, potem odpowiedź z fragmentów, które wybrała ta sama wyszukiwarka (`findPassages`).
  Do Claude idą tylko te fragmenty, nigdy cała biblioteka. Cytat ze źródła jest sprawdzany w tekście
  (`locateQuote`); niedosłowny znika, zostaje wskazanie miejsca.
- Ustawienia są dwojakie: wspólne dla urządzeń (zdarzenie `prefs.set`, np. dzienny cel)
  i lokalne dla urządzenia (`apps/web/src/lib/prefs.ts`: paleta, skład tekstu w edytorze).
- Miejsce autora też jest lokalne dla urządzenia (`apps/web/src/lib/place.ts`): ostatni widok
  i położenie w ostatnio otwieranych tekstach. Adres strony (`#/…`) zawsze wygrywa; pamięć
  działa tylko, gdy aplikacja startuje bez adresu (ikona na ekranie telefonu, powrót
  z logowania) albo z oknem nad widokiem. Adres tekstu, którego kopia na urządzeniu nie zna,
  czeka na serwer (`caughtUp` w `apps/web/src/sync.ts`), zanim zostanie uznany za nieistniejący.
- Kolory serii na wykresach (`--chart-*`, `--heat-*` w `styles.css`) są sprawdzone pod
  kątem rozróżnialności przy daltonizmie w obu motywach; zmieniając je, sprawdź ponownie.

## Zasady

- Dziennik zdarzeń jest tylko do dopisywania. Nie zmieniaj znaczenia istniejących
  typów zdarzeń; nowe potrzeby to nowe typy albo nowe pola opcjonalne.
- Tekstów użytkownika nie wolno zgubić: żadnej zmiany, która nadpisuje wersję
  bez śladu w historii. Rozjazd dwóch urządzeń zostawia obie wersje.
- Wyjątek od „nic nie znika samo”: tekst założony pusty i opuszczony, zanim cokolwiek w nim
  powstało, trafia do kosza (`dropIfUntouched` w `lib/actions.ts`), a kosz nie pokazuje tekstów,
  dla których `isBlankWork` jest prawdą. Nie rozszerzaj tego na teksty z treścią, tytułem,
  etykietą albo historią.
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
- `skryba-release` — numer wersji: kiedy rośnie druga, a kiedy trzecia liczba, wpis
  w `CHANGELOG.md`, znacznik po scaleniu.
- `skryba-new-event` — nowy typ zdarzenia, nowe pole albo wartość liczona z historii.
- `skryba-visual-check` — zrzuty wersji pokazowej na komputerze i telefonie po zmianie interfejsu.

## Wersja

Repozytorium ma jeden numer `0.DRUGA.TRZECIA` (główny `package.json`, powtórzony
w pakietach). Każda zmiana zachowania aplikacji dostaje numer i wpis w `CHANGELOG.md`
przed scaleniem: nowa funkcja albo nowe zdarzenie lub pole — druga liczba, poprawka —
trzecia; dokumentacja, testy i skille numeru nie zmieniają. Numer ustawia
`node scripts/version.mjs <x.y.z>`, a `pnpm check` pilnuje zgodności pakietów
z historią zmian. Po scaleniu `main` dostaje znacznik `vX.Y.Z`.

## Sprawdzenie przed oddaniem

```
pnpm check        # typy i testy wszystkich pakietów
pnpm build        # aplikacja WWW i serwer
pnpm build:demo   # wersja pokazowa bez serwera
```

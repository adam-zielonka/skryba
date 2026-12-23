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
  układa godzina, a gdy jej brak — godzina, o której wpis powstał, w czasie urządzenia (`byEntryTime`).
- Zapisek (`Capture`) czeka w „Zebranych”, aż stanie się tekstem albo dopiskiem.
  Po przepisaniu zdjęcia lub nagrania serwer dokłada propozycję (`capture.suggested`):
  datę i godzinę zapisane na kartce oraz zbiór i tytuł. Podpowiedź uczy się autora
  z kontekstu, nie z treningu: `filingContext` w `apps/server/src/captures.ts` podaje
  Claude zbiory i ostatnie decyzje autora razem z poprawkami jego propozycji. Propozycja przychodzi
  chwilę po przepisanej treści, a po ponownym przepisaniu jeszcze raz, więc formularz odkładania bywa
  już otwarty: jego pola liczą się z propozycji przy każdym rysowaniu, dopóki autor ich nie ruszy
  (`NewWorkForm` w `apps/web/src/components/Inbox.tsx`), zamiast kopiować ją przy otwarciu.
- To, co autor sam wpisał do zapisku, zostaje nad przepisaną treścią (`joinTranscript`
  w `packages/core/src/text.ts`). `capture.text-set` niesie w `seen` treść, którą autor miał
  przed sobą, zaczynając poprawkę: gdy w międzyczasie przyszło przepisanie, `apply` dokleja je
  pod poprawką, zamiast je zgubić. Odłożony zapisek wraca do „Zebranych” zdarzeniem
  `capture.restored`; zdjęcie albo nagranie bez przepisanej treści wraca z przyciskiem ponowienia.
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
  bez godziny — żadna, chyba że zapisek odłożono w dniu wpisu. Nowe pole wyliczane z historii
  i nowy rodzaj zdarzenia wymagają świeżej migawki u klientów ze starszą kopią: podnieś
  `SNAPSHOT_SCHEMA` w `apps/web/src/sync.ts`.
- Urządzenia dostają zdarzenia w kolejności numerów: `Engine.deliver` kolejkuje to, co słuchacz
  dopisze w trakcie rozsyłania (np. „przepisuję” zaraz po nowym zapisku). Kopia w przeglądarce
  składa je tylko po kolei; numer przed czasem czeka, a zgubioną zmianę naprawia migawka
  (`resync` w `apps/web/src/sync.ts`).
- Kolejka zmian urządzenia (`pending` w `apps/web/src/sync.ts`) idzie na dysk przy każdej zmianie.
  Zapis do IndexedDB może nie zdążyć przed zamknięciem strony, więc gdy strona schodzi z ekranu,
  do `localStorage` trafia wpis ratunkowy (`Rescue`): kolejność całej kolejki (`order`), zdarzenia,
  których dysk jeszcze nie ma (`tail`), i te, które z kolejki zeszły, a na dysku jeszcze są
  (`dropped`). `absorb` składa z dysku i z wpisu kolejkę w dawnej kolejności; samego wpisu, bez
  kolejki z dysku, nie wolno wczytać. Każda karta ma własną kolejkę i blokadę Web Locks; kolejkę
  zamkniętej karty przejmuje inna (`adoptLeftovers`). Start czeka na odczyty z dysku, nigdy na zapis.
  W przeglądarce bez blokad kolejka jest jedna, wspólna, a końcówki zamkniętych kart należą do niej.
  Wysyłka między wczytaniem kolejki a jej końcówkami zabrałaby autozapis, który końcówka unieważnia,
  więc po starcie nie ma między nimi czekania na dysk. Przy samym starcie jest (kolejka, lista kluczy,
  końcówki) i nie szkodzi tylko dlatego, że nic nie wychodzi przed `backend.connect`. Znana luka: gdy
  przy starcie dysk nie poda listy kluczy, choć kolejkę dał przeczytać, kolejka wychodzi bez końcówek,
  a unieważniony autozapis zostaje na serwerze jako druga wersja tekstu (`work.diverged`); nic nie ginie.
  Zmiany, która mogła już dotrzeć na serwer (`sent`), nie wolno zastąpić nowszym autozapisem:
  serwer zobaczyłby dwie wersje z jednej podstawy. Odmowa serwera jest ostateczna, więc treść
  odrzuconej zmiany wraca jako zapisek w „Zebranych”; gdy serwer wraca z innym dziennikiem
  (`reset`), teksty i zapiski, których serwer nie ma w tej postaci, idą do pliku dla autora
  (`keepOrphans`). Kopia, którą autor ma zapisać u siebie, znika z urządzenia dopiero po jego
  potwierdzeniu (`offerDownload`): przeglądarka nie mówi, czy plik naprawdę powstał.
- Komunikat (`Notice`) może mieć jedno działanie i zostać na ekranie do zamknięcia (`sticky`).
  Ten sam komunikat nie staje w kolejce dwa razy; o tym, czy to ten sam, mówi jego treść, a gdy dwa
  komunikaty o tej samej treści niosą co innego (każdy własny plik do zapisania) — pole `key`.
  Kolejka, która po cichu nie wychodzi, wygląda jak zapisana praca, więc autor dowiaduje się, gdy
  serwer trzy razy z rzędu odpowiada błędem na wysyłkę (`countRefusal`) albo odpowiada, a nie
  otwiera kanału na żywo (`blocked` w `Backend.connect`).
- Autor ma coś w toku (niezapisany akapit, otwarty zapisek, nagranie): zgłasza to `hold` albo
  `useHold` z `apps/web/src/lib/busy.ts`. Aplikacja nie przeładowuje się sama, dopóki `isBusy()`.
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
  Jedno wywołanie bywa kilkoma płatnymi podejściami (model odmówił, odpowiedział następny):
  `billedAttempts` zapisuje `ai.used` dla każdego, które API policzyło, w cenie jego modelu.
- Wyszukiwanie (`packages/core/src/search`) działa na kopii biblioteki w przeglądarce, więc także bez
  sieci i w wersji pokazowej. `SearchIndex` to słownik słów i tablice ich numerów dla każdego tekstu;
  `sync` dogania bibliotekę po tożsamości obiektów (`apply` zostawia nietknięte teksty tymi samymi
  obiektami), a `apps/web/src/lib/search.ts` buduje indeks w tle małymi porcjami. Nic z indeksu nie
  trafia do dziennika zdarzeń ani na dysk. Składnię zapytań opisuje `query.ts`.
- Odmiana w wyszukiwaniu to trzy warstwy w `search/tokens.ts` (`stemsOf`): krótka lista form
  nieregularnych (`irregular-pl.ts`: sen – snu; formy po `|` liczą się tylko pisane z polskimi
  znakami, bo bez nich są innym słowem: rąk – rak), stemmer Snowball przeniesiony ręcznie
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
  Adres tekstu może nieść miejsce (`m`), także bez zapytania; wygrywa ono z zapamiętanym.
- Okno nad widokiem (ustawienia, statystyki, wyszukiwanie) zamyka `closeOverlay`
  z `apps/web/src/lib/router.ts`, nie `go`: inaczej „wstecz” otwierałoby je z powrotem. Stronę
  przeładowuje tylko `apps/web/src/lib/update.ts`, i tylko gdy nic nie jest w toku (`isBusy`),
  a zmiany autora leżą na urządzeniu (`sync().saved()`). Otwarte okno (`Modal`) samo zgłasza zajętość.
  Naciśnięcie komunikatu u dołu ekranu (`data-notice`) nie zamyka okna (`keepOpenForNotice`).
  Fokus po zamknięciu okna oddaje `returnFocus` z `apps/web/src/lib/focus.ts`: warstwie, która została
  otwarta pod spodem (okno, rozwinięte menu, lista wyboru), a gdy takiej nie ma — miejscu, z którego
  autor przeszedł prosto do okna, o ile widok jest ten sam i nic tego miejsca nie zasłania. Miejsce,
  z którego autor sam wyszedł, fokusu nie dostaje; rozwinięcie menu też jest wyjściem, więc po oknie
  otwartym z pozycji menu fokus zostaje na stronie. Okna (`Modal`, `Overlay`, szybkie przejście) podają
  `returnFocus` w `onCloseAutoFocus` i nie pamiętają własnego przycisku otwierającego. Wyjątki: pytanie
  o porzucenie zapisku (`components/Capture.tsx`) samo oddaje fokus polu, w którym autor pisał, a wysuwany
  pasek boczny na wąskim ekranie (`components/ui/sidebar.tsx`) zostaje przy zachowaniu Radiksa.
  Szybkie przejście zamyka się bez animacji: fokus wraca dopiero, gdy okno zniknie, a litery wpisane
  przez ten czas przepadają.
- Telefon. Strona ma `viewport-fit=cover`, więc sama odsuwa treść od wycięcia ekranu i paska u dołu
  iPhone'a: `safe-top`, `safe-bottom` i `safe-x` w `styles.css`, a menu, listy wyboru i dymki przez
  `EDGE_PADDING` z `apps/web/src/lib/edges.ts` (Radix przyjmuje odstęp w pikselach). Lista wyboru na ekranie
  dotykowym otwiera się przy polu (`popper`), bo tylko tak ułożona liczy się z tym odstępem. Pole do pisania
  ma na ekranie dotykowym pismo co najmniej 16 px (`pointer-coarse:text-base`, w edytorze `max(16px, …)`):
  przy mniejszym iPhone powiększa stronę i sam jej nie oddala. Pola daty i godziny nie mają natywnego
  wyglądu (`appearance: none` w warstwie bazowej), bo z nim WebKit narzuca im `box-sizing: content-box`
  i własną najmniejszą szerokość. Podpowiedź w polu jest jednym wierszem: gdy nie mieści się w polu na
  wąskim ekranie, pole dostaje krótszą (`useNarrow`) albo najmniejszą szerokość, przy której sąsiedzi
  schodzą do następnego wiersza. Siatka z kolumnami dopiero od szerszego ekranu dostaje `grid-cols-1`:
  bez tego tytuł obcięty wielokropkiem rozpycha stronę poza ekran. Reguł pilnuje
  `apps/web/test/phone.test.tsx`, a to, czy widok się mieści, mierzy przeglądarka (skill `skryba-visual-check`).
- Kolory serii na wykresach (`--chart-*`, `--heat-*` w `styles.css`) są sprawdzone pod
  kątem rozróżnialności przy daltonizmie w obu motywach; zmieniając je, sprawdź ponownie.

## Zasady

- Dziennik zdarzeń jest tylko do dopisywania. Nie zmieniaj znaczenia istniejących
  typów zdarzeń; nowe potrzeby to nowe typy albo nowe pola opcjonalne.
- Tekstów użytkownika nie wolno zgubić: żadnej zmiany, która nadpisuje wersję
  bez śladu w historii. Rozjazd dwóch urządzeń zostawia obie wersje.
- Wyjątek od „nic nie znika samo”: tekst założony pusty i opuszczony, zanim cokolwiek w nim
  powstało, trafia do kosza (`dropIfUntouched` w `lib/actions.ts`), a kosz nie pokazuje tekstów,
  dla których `isBlankWork` jest prawdą. Zdarzenie niesie `ifBlank`, więc `apply` zostawia tekst,
  w którym tymczasem coś powstało na innym urządzeniu. Nie rozszerzaj tego na teksty z treścią,
  tytułem, etykietą, streszczeniem, godziną, miejscem, etapem albo historią.
- Serwer ma jednego pisarza. Skrypty piszące do bazy (`apps/server/scripts/import.ts`)
  działają tylko przy zatrzymanym serwerze; pilnuje tego plik `server.pid` w katalogu danych
  (`apps/server/src/lock.ts`).
- Ciasteczko logowania przeglądarka dołącza także cudzej stronie, więc żądania zmieniające dane
  i kanał na żywo (`apps/server/src/live.ts`) przechodzą tylko z adresu samej aplikacji
  (`sameOrigin` w `apps/server/src/http.ts`; adres za pośrednikiem podaje `SKRYBA_PUBLIC_HOST`).
  Nowe wejście, które coś zmienia albo oddaje bibliotekę poza `createApp`, sprawdza to samo.
  Treść żądania ma limit wielkości (`bodyLimit`), zanim serwer wczyta ją do pamięci.
- Odmowa serwera jest ostateczna: urządzenie zdejmuje odrzuconą zmianę z kolejki. `validate`
  odrzuca więc tylko zdarzenie, które samo jest złe, a zaostrzając je, pamiętaj o zmianach,
  które urządzenia mają jeszcze w kolejkach.
- Nieznane typy zdarzeń `apply` pomija, więc starszy klient nie psuje się na nowszym
  dzienniku; nie zakładaj jednak, że starszy serwer odtworzy nowe zdarzenia poprawnie.
- Słownictwo interfejsu: tekst, zbiór (książka / dziennik / teczka), rozdział, wpis,
  zapisek, Zebrane. Nie „utwór”, „półka” ani „skrzynka” w nowych napisach.
- W repozytorium nie ma prawdziwych tekstów ani adresów. Testy i wersja pokazowa
  korzystają wyłącznie z wymyślonych przykładów.
- Wywołania Claude idą przez oficjalny SDK w `apps/server/src/ai.ts`; każde
  zużycie jest zapisywane zdarzeniem `ai.used`.
- Co i kiedy trafia do Claude, mówi autorowi grupa „Prywatność” w Ustawieniach → O projekcie
  (`About` w `apps/web/src/views/Settings.tsx`). Nowe wywołanie Claude albo nowa treść dołączana
  do istniejącego (na przykład w `filingContext`) wymaga poprawienia tego opisu w tej samej zmianie.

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
- `skryba-live-check` — próba na żywo: zbudowany serwer na pustej, tymczasowej bibliotece i prawdziwa
  przeglądarka (dwa urządzenia, praca bez sieci, dwie karty, obca strona, pośrednik podmieniający `Host`).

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

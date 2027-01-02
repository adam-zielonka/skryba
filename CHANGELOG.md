# Historia zmian

Co zmieniło się w Skrybie, wersja po wersji — pisane dla osoby, która w niej pisze
albo prowadzi ją na własnym serwerze. Najnowsze na górze.

Numer ma postać `0.DRUGA.TRZECIA`:

- **druga liczba** rośnie, gdy przybywa coś, co widać w aplikacji, albo gdy dziennik
  zdarzeń dostaje nowy typ lub nowe pole (to wyznacza, do której wersji da się cofnąć serwer);
- **trzecia liczba** rośnie przy poprawkach i drobnych usprawnieniach bez nowych zdarzeń;
- zmiany samej dokumentacji, testów i skilli numeru nie zmieniają;
- `1.0.0` przyjdzie, gdy format dziennika zdarzeń zostanie uznany za stały.

Każda wersja to zatwierdzenie w `main` ze znacznikiem `vX.Y.Z`. Numer i skrót
zatwierdzenia widać w aplikacji: Ustawienia → O projekcie.

## 0.39.0 — 2027-01-02

### Nowe

- **Obracanie kartki.** Zdjęcie zeszytu leżącego bokiem daje się obrócić o ćwierć obrotu w lewo albo w prawo:
  przyciskami w oknie „Porównaj z kartką”, klawiszami R i Shift + R, a także pod kartką w panelu „Źródło” przy
  tekście. Obrót pamięta urządzenie, więc ta sama kartka stoi potem tak samo w oknie, na miniaturze w Zebranych
  i w panelu „Źródło”. Plik na serwerze się nie zmienia, a na drugim urządzeniu kartkę obraca się osobno.
- **Miejsca do sprawdzenia oznaczone w treści.** Słowa z `[?]` i miejsca `[nieczytelne]` są podświetlone w samej
  przepisanej treści, na karcie i w oknie porównania, a to, o którym mówi pasek nad treścią, mocniej. Okno
  porównania otwiera się przewinięte do tego miejsca, strzałki paska przewijają do następnego, a kursor postawiony
  w oznaczonym słowie wybiera je w pasku.

## 0.38.0 — 2027-01-02

### Nowe

- **Miejsca do sprawdzenia w przepisanej kartce.** Gdy przy przepisywaniu zdjęcia słowo było niepewne (`[?]`) albo
  nie dało się go odczytać (`[nieczytelne]`), karta zapisku mówi nad treścią, ile takich miejsc zostało, i prowadzi
  przez nie po kolei, każde z kawałkiem zdania. „Zgadza się” zdejmuje znacznik jednym naciśnięciem, „Popraw” daje
  wpisać właściwe słowo bez szukania go w tekście, a „Cofnij” oddaje ostatnią zmianę. Naciśnięcie fragmentu zaznacza
  to miejsce w samej treści.
- **Zapisek obok kartki.** „Porównaj z kartką” albo naciśnięcie miniatury otwiera kartkę obok przepisanej treści,
  na telefonie nad nią, bez wychodzenia z aplikacji. Kartkę powiększają dwa palce, podwójne naciśnięcie, Ctrl + kółko
  myszy, przyciski i klawisze + i −, a przesuwa ją palec albo mysz; przy kilku kartkach są strzałki. Treść poprawia
  się w tym samym oknie, razem z miejscami do sprawdzenia, i zapisuje tak jak na karcie.

### Zmienione

- **Treść zapisku widać całą.** Pole na karcie w Zebranych ma wysokość swojej treści zamiast czterech wierszy
  z przewijaniem w środku: długi zapisek czyta się i poprawia razem ze stroną.
- **Karta zapisku na telefonie jest niższa.** Nagłówek mieści się w jednym wierszu, a działania w jednym rzędzie
  („Przepisz ponownie” i „Odrzuć” jako ikony, „Dopisz do tekstu” jako „Dopisz”). Przycisk „Odłóż do: …” stoi
  w ramce propozycji, której dotyczy.
- Odtwarzacz nagrania zostaje u góry ekranu, gdy przewijasz długą przepisaną treść.
- Wersja pokazowa ma w Zebranych zapisek ze zdjęciem kartki, na którym widać miejsca do sprawdzenia.

## 0.37.0 — 2026-12-31

### Nowe

- **Skróty klawiszowe do zmiany.** Ustawienia → Skróty klawiszowe pokazują wszystkie polecenia ze skrótami, w grupach
  i z wyszukiwarką (po nazwie polecenia albo po klawiszach). Kliknij skrót i naciśnij nowy; polecenie może mieć do
  trzech skrótów albo żadnego, a „Przywróć domyślne” działa dla jednego polecenia i dla wszystkich naraz (z „Cofnij”).
  Gdy skrót należy już do innego polecenia, Skryba pyta, czy go przenieść, zamiast robić to po cichu. Skróty są
  ustawieniem urządzenia: komputer i tablet z klawiaturą mogą mieć inne.
- **Skróty do tego, co dotąd było tylko pod myszą.** Narzędzia tekstu (Ctrl+Alt+1…9, na komputerach Apple ⌥⌘1…9:
  historia, korekta, słownik, spójność, zapytaj, styl, obok, uwagi, źródło), tryb skupienia (Ctrl+Alt+F), widok do
  czytania (Ctrl+Alt+R), dyktowanie do tekstu (Ctrl+Shift+D), poprzedni i następny rozdział albo wpis (Alt+PgUp,
  Alt+PgDn), nowy zapisek (Ctrl+J), nowy tekst w otwartym zbiorze (Alt+N; w dzienniku wpis z dzisiejszą datą,
  w teczce tekst w otwartej zakładce), przejścia do Dziś, Pisania, Dziennika, Zebranych i Statystyk (Alt+1…5, na
  komputerach Apple ⌃⌥1…5) oraz Ustawienia (Ctrl+,).
- **Polecenia bez skrótu, którym można go nadać:** nagłówek, cytat, lista, przerwa między scenami, przypis, odnośnik
  do tekstu, obraz, szczegóły tekstu, przenoszenie, pobieranie pliku, kosz, pełny ekran, zmiana motywu, nowa książka,
  dziennik i teczka.
- Skróty widać tam, gdzie polecenie: w menu tekstu, w dymkach paska formatowania i paska bocznego oraz przy
  poleceniach szybkiego przejścia. Ściąga skrótów pokazuje te, które obowiązują na tym urządzeniu, i prowadzi do
  Ustawień.

### Zmienione

- Dotychczasowe skróty (Ctrl+K, Ctrl+Shift+F i „/”, Ctrl+S, Ctrl+B, Ctrl+I, Ctrl+/, Alt+Enter) działają jak dotąd
  i też dają się zmienić. Skróty samego edytora (cofnij, ponów, „znajdź i zamień”, przesuwanie akapitu) i list
  zostają stałe: stoją na liście z kłódką.
- Znak wpisywany prawym Altem („ą”, „ń”, „€”) nigdy nie jest skrótem, a sam znak bez Ctrl, ⌘ i Alt (jak „/”) działa
  tylko poza polami do pisania. Enter, strzałki i skróty schowka nie dają się przypisać.
- Część skrótów przeglądarka zabiera dla siebie, zanim zobaczy je strona (Ctrl+T, Ctrl+W, Ctrl+N): okno mówi o tym
  przy takim skrócie. Na telefonie bez klawiatury lista czeka pod przyciskiem „Pokaż skróty”.

## 0.36.0 — 2026-12-30

### Nowe

- **Pełny ekran na komputerze.** Skryba umie zająć cały ekran, bez pasków przeglądarki: „Pełny ekran” jest na dole
  paska bocznego (także zwiniętego) i wśród poleceń szybkiego przejścia (Ctrl/⌘K). Ta sama pozycja potem z niego
  wychodzi.
- **Pełny ekran z trybem skupienia.** W trybie skupienia przełącznik stoi obok „Wyjdź ze skupienia”, więc na ekranie
  zostaje sam tekst. To dwa osobne tryby: wyjście ze skupienia zostawia pełny ekran i odwrotnie.
- **Esc dalej zamyka okna.** W Chrome i Edge Esc na pełnym ekranie działa jak zawsze (zamyka okno, pasek „znajdź
  i zamień”, tryb skupienia), a z pełnego ekranu wychodzi dłuższe przytrzymanie Esc albo przełącznik. Firefox i Safari
  nie oddają stronie tego klawisza: tam Esc od razu kończy pełny ekran.
- Przełącznika nie ma na telefonie ani wtedy, gdy przeglądarka już stoi na pełnym ekranie z własnego skrótu (F11).

## 0.35.0 — 2026-12-30

### Nowe

- **Zakładki w teczkach.** Teczka może dzielić swoje teksty na grupy: na przykład „Życzenia” z zakładkami
  „Urodzinowe”, „Święta” i „Noworoczne”. Zakładki zakładasz w menu teczki („Zakładki”) albo w jej ustawieniach;
  da się je potem przemianować, przestawić i usunąć. Nad listą tekstów staje pasek: „Wszystkie”, każda zakładka
  z liczbą tekstów i „Bez zakładki”, gdy są teksty poza zakładkami. Otwarta zakładka zawęża listę, etapy pracy
  i filtr, a „Nowy tekst” trafia od razu do niej.
- **Tekst stoi najwyżej w jednej zakładce.** Wybierasz ją w „Szczegółach tekstu”, a kilka tekstów naraz
  przenosisz po „Zaznacz teksty”: okno „Przenieś do…” pokazuje najpierw zakładki tej teczki, potem inne zbiory.
  Zapisek z Zebranych odkładany do teczki z zakładkami też może dostać zakładkę. Tekst podzielony albo wycięty
  z innego zostaje w tej samej zakładce.
- **Usunięcie zakładki niczego nie usuwa.** Jej teksty zostają w teczce bez zakładki, a „Cofnij” z komunikatu
  oddaje zakładkę razem z nimi. Tekst przeniesiony do innego zbioru pamięta swoją zakładkę i wraca do niej,
  gdy wróci do teczki.
- **Zakładka jedzie z plikami.** Plik Markdown tekstu i kopia biblioteki niosą nazwę zakładki, a wgranie kopii
  odtwarza zakładki teczki, którą samo zakłada. Kopia w repozytorium Git zapisuje zmianę zakładki i jej nową
  nazwę jak każdą inną zmianę opisu tekstu.
- Wersja pokazowa ma teczkę „Życzenia” z trzema zakładkami.

### Poprawione

- Okno „Przenieś do…” nie rozpycha się już w bok na telefonie, gdy któryś zbiór ma bardzo długą nazwę.

### Dla prowadzących serwer

- Nowe pola opcjonalne: `tabs` w `shelf.set` (lista zakładek zbioru, najwyżej 24) oraz `tab` w `work.created`
  i `work.updated` (identyfikator zakładki; `null` zdejmuje). Bez nowych typów zdarzeń.
- Powrót do 0.34.1 niczego nie psuje i niczego nie kasuje, ale tamten serwer tych pól nie zna: po jego starcie
  biblioteka nie ma zakładek, dopóki nie wróci 0.35.0 (zdarzenia zostają w dzienniku). Kopia w repozytorium Git
  zrobiona w tym czasie zapisałaby pliki bez wiersza `tab`.
- Zakładki nie idą do Claude ani GPT: propozycja zbioru dla zapisku ich nie zna.

## 0.34.1 — 2026-12-30

### Poprawione

- **Tekst odłożony z zapisku stoi w historii kopii Git pod własną datą.** Kartka sfotografowana po latach albo
  nagranie sprzed tygodnia trafiały do historii repozytorium pod dniem, w którym zostały przepisane. Teraz tekst
  założony z zapisku z datą wcześniejszą niż dzień odłożenia dostaje w historii tę datę i godzinę (bez godziny
  południe), a opis wpisu mówi, którego dnia tekst trafił do biblioteki. Późniejsze poprawki, dopiski i zmiana daty
  w „Szczegółach tekstu” zostają pod dniem, w którym je zrobiono.

### Dla prowadzących serwer

- Wpisy, które repozytorium kopii już ma, zostają przy dawnej dacie. Nową dostają dopiero po odbudowie historii:
  `pnpm run export:git --data … --repo … --rebuild` (z `--push` wysyłka zastępuje historię także poza serwerem).
  Przycisku „Odbuduj historię” przy pełnej historii nie ma, więc robi się to z terminala.
- Daty w historii kopii nie rosną już zawsze razem z kolejnością wpisów. Daty sprzed 1970 roku Git nie zapisuje:
  taki tekst zostaje pod dniem odłożenia.
- Bez nowych typów zdarzeń i pól. Powrót do 0.34.0 jest bezpieczny.

## 0.34.0 — 2026-12-30

### Nowe

- **Kopia w repozytorium Git niesie historię wersji.** Dotąd każda kopia była jednym wpisem „tyle plików się
  zmieniło”. Teraz każda zapisana wersja tekstu to osobny wpis w historii repozytorium: z datą i godziną zmiany,
  nazwą zbioru i tekstu oraz tym, co się stało (nowy tekst, pisanie, nazwa wersji, przyjęte poprawki AI, przywrócona
  wersja, zmiana tytułu, przeniesienie do innego zbioru, kosz). Autozapisy jednej sesji pisania łączą się w jeden
  wpis, tak jak w historii zmian w edytorze, a zmiana opisu wielu tekstów naraz to też jeden wpis. Historię tekstu da się więc czytać każdym narzędziem Gita, bez Skryby.
- **„Odbuduj historię” w Ustawienia → Kopie.** Repozytorium, w którym kopia była już wcześniej, ma dokładną historię
  dopiero od tej wersji. Przycisk zastępuje ją historią od pierwszego dnia biblioteki. Pyta dwa razy, bo dotychczasowe
  wpisy znikają, a przy włączonej wysyłce znikają też z repozytorium poza serwerem. W odbudowanej historii są także
  wersje tekstów, które leżą dziś w koszu.
- Nowa kopia w pustym repozytorium ma pełną historię od razu.

### Poprawione

- **Import z OneNote zachowuje godzinę utworzenia strony.** Dotąd brał z niej sam dzień.
- **Import z repozytorium Git zachowuje dzień i godzinę, które zapisał autor zmiany.** Dzień liczył się dotąd
  w czasie uniwersalnym, więc tekst zapisany tuż po północy trafiał do poprzedniego dnia, a godziny nie było wcale.
  Wpis z własną datą w nagłówku bierze godzinę z pierwszego wiersza treści, gdy jest nim sama godzina.
- Teksty wgrane wcześniejszymi wersjami da się poprawić: to samo polecenie importu uruchomione jeszcze raz niczego
  nie dubluje, a tekstom bez godziny dopisuje ją (raport mówi, ilu). Tekstu, któremu autor zmienił tymczasem datę,
  nie rusza.

### Dla prowadzących serwer

- Pierwsza kopia po aktualizacji dopisuje do istniejącego repozytorium jeden pusty wpis-znacznik; od niego historia
  idzie wersja po wersji. Niczego nie przepisuje, dopóki nie naciśniesz „Odbuduj historię” albo nie uruchomisz
  skryptu z `--rebuild`. Po odbudowie następna wysyłka to `git push --force`: klony repozytorium kopii trzeba potem
  pobrać od nowa, a gałąź chronioną przed nadpisaniem trzeba na ten jeden raz odblokować.
- Kopia sama pamięta, dokąd doszła: numer zdarzenia stoi w stopce każdego wpisu (`Skryba-Zdarzenie`), nie w pliku obok.
- `pnpm run import git … --zone Europe/Warsaw` mówi, w jakiej strefie czytać zmiany zapisane bez przesunięcia czasu
  (tak zapisuje je edytor w przeglądarce serwisu z repozytorium).
- Bez nowych typów zdarzeń i pól. Powrót do 0.33.4 jest bezpieczny: starszy skrypt dopisuje do tego samego
  repozytorium po jednym wpisie na kopię, jak dawniej.

## 0.33.4 — 2026-12-28

### Poprawione

- **Aplikacja otwiera się szybciej, gdy biblioteka jest duża.** Liczenie słów i przygotowanie wyszukiwarki po starcie
  zabierały przeglądarce najwięcej czasu. W próbnej bibliotece z tysiącem tekstów start razem z przygotowaniem
  wyszukiwarki wymaga teraz o mniej więcej jedną trzecią mniej pracy, a powtórne otwarcie z kopii na urządzeniu
  o mniej więcej jedną czwartą.
- **Pisanie w długim rozdziale jest lżejsze.** Każdy wpisany znak w rozdziale na kilkanaście tysięcy słów to o ponad
  jedną trzecią mniej pracy przeglądarki: licznik słów w stopce czyta tekst szybciej, a biblioteka z niewysłanymi
  zmianami nie jest składana od nowa, gdy nic się w niej nie zmieniło.
- Powrót z dziennika na „Dziś” i okno statystyk albo ustawień otwarte nad długą listą nie liczą od nowa początków
  wszystkich tekstów na liście.

To samo działanie, te same wyniki: liczby słów, statystyki i wyniki wyszukiwania są takie jak dotąd.

### Dla prowadzących serwer

- Serwer wstaje szybciej: dziennik zdarzeń odtwarza przy starcie jednym przebiegiem. Przy bibliotece wielkości
  pięciuset tekstów to ułamek sekundy zamiast dwóch trzecich sekundy, przy dzienniku z dwudziestoma tysiącami zdarzeń
  dwie sekundy zamiast dwudziestu kilku.
- Bez nowych zdarzeń i pól, bez zmian w danych na dysku. Powrót do 0.33.3 jest bezpieczny.

## 0.33.3 — 2026-12-28

### Poprawione

- **Wyniki wyszukiwania wracają tam, gdzie były.** Po otwarciu tekstu z wyników i powrocie lista stawała na początku,
  skrócona do pierwszych trzydziestu pozycji i bez wybranego zawężenia. Teraz „wstecz” (gest, przycisk przeglądarki
  i szukane słowo nad tekstem) wraca do wyników w tym samym miejscu: z tym samym rodzajem zbioru, zbiorem,
  kolejnością, „Też w koszu”, listą rozwiniętą przez „Pokaż więcej” i tym samym wynikiem w podglądzie obok.
  Nowe zapytanie i wyszukiwanie otwarte od nowa zaczynają jak dotąd od początku.
- Szukane słowo nad tekstem cofa do wyników, zamiast otwierać wyszukiwanie jeszcze raz, więc „wstecz” nie prowadzi
  potem z powrotem do tekstu.
- Wyszukiwanie otwarte z gotowym zapytaniem (z adresu albo z zaznaczonego fragmentu) pokazuje od razu ostateczne
  wyniki, bez chwili, w której lista była liczona jak dla słowa w trakcie pisania.

## 0.33.2 — 2026-12-28

### Poprawione

- **Lista wraca tam, gdzie była.** Po otwarciu wpisu z dziennika i powrocie lista stawała na początku, bez filtra,
  a kalendarz na ostatnim miesiącu. Teraz „wstecz” (gest, przycisk przeglądarki i strzałka nad tekstem) wraca do listy
  w tym samym miejscu, z tym samym filtrem, miesiącem i dniem kalendarza. To samo dotyczy teczki (filtr, kolejność,
  etap), książki (zakładka, z której otwarto rozdział albo notatkę), strony Dziś, Pisania i Zebranych, a także
  powrotu po wyrzuceniu tekstu do kosza. Wejście do widoku od nowa, na przykład z zakładek u dołu ekranu, zaczyna
  jak dotąd od początku.
- **Strzałka nad tekstem cofa, zamiast iść dalej.** Gdy tekst został otwarty z listy, strzałka wraca do tej listy
  (także do „Wszystkich wpisów” i do przeglądu miesiąca), a „wstecz” nie prowadzi potem z powrotem do tekstu.
- W teczce etap wybrany jako filtr zostaje na liście etapów także wtedy, gdy nie ma w nim już żadnego tekstu,
  więc zawsze da się go wyłączyć.

## 0.33.1 — 2026-12-28

### Poprawione

- **Biblioteka nie otwiera się długo po ponownym zalogowaniu.** Na iPhonie po powrocie ze strony logowania aplikacja
  potrafiła stać na „Otwieram bibliotekę…” nawet wiele minut. Czekała na pamięć urządzenia, którą przeglądarka
  trzymała jeszcze dla uśpionej strony sprzed logowania. Teraz strona schodząca z ekranu nie zaczyna zapisu, gdy
  nie ma czego zapisać, więc tej blokady zwykle w ogóle nie będzie, a gdyby pamięć urządzenia mimo to milczała,
  aplikacja po trzech sekundach bierze bibliotekę z serwera i otwiera się. Mówi o tym komunikatem: zmiany, które
  czekały na urządzeniu na wysłanie, wracają same, gdy pamięć odpowie, a to, co piszesz w tym czasie, wychodzi
  na serwer jak zwykle.

## 0.33.0 — 2026-12-28

### Nowe

- **Kopie w Ustawieniach.** Nowa sekcja „Kopie” mówi, co chroni Twoje teksty poza samą bazą serwera, i pozwala
  ustawić to bez terminala.
  - **Kopia w repozytorium Git.** Serwer sam zapisuje wszystkie teksty jako pliki Markdown w repozytorium Git
    w swoim katalogu danych i dopisuje wpis do jego historii, gdy coś się zmieniło. Wybierasz, jak często: tylko
    na żądanie, co godzinę albo raz na dobę, nocą; „Zrób kopię teraz” robi ją od ręki. Sekcja pokazuje ostatni
    wpis, liczbę wpisów w historii, termin następnej kopii i powód, gdy ostatnia się nie udała.
  - **Wysyłka poza serwer.** Podajesz adres SSH prywatnego repozytorium, serwer tworzy klucz tylko do tej kopii
    i pokazuje jego publiczną połowę do wklejenia w ustawieniach repozytorium (klucz wdrożeniowy z prawem
    zapisu). Po włączeniu wysyłki każda kopia wychodzi także tam, a ta, której nie udało się wysłać, wychodzi
    z następną. Prywatna połowa klucza nie opuszcza serwera, a aplikacja pokazuje odcisk klucza serwera
    repozytorium zapamiętany przy pierwszym połączeniu.
  - **Stan kopii zapasowej serwera.** Gdy program robiący kopię całego katalogu danych zostawia w nim plik
    stanu, sekcja pokazuje, kiedy powstała ostatnia udana kopia, ile zajmuje, ile zdarzeń przybyło od niej
    w dzienniku, oraz mówi wprost, gdy kopia się spóźnia albo ostatnia próba się nie udała.
- **Sekcja „Serwer”.** Wersja serwera (i to, czy jest ta sama co aplikacja na urządzeniu), od kiedy działa,
  numer ostatniego zdarzenia, liczba połączonych urządzeń, sposób logowania i adres, pod którym serwer przyjmuje
  zmiany. Osobna grupa wymienia to, co celowo zostaje w konfiguracji serwera, i mówi, jak jest teraz ustawione:
  katalog danych, przepisywanie nagrań, model domyślny, skrypty importu.
- **Zdania o autorze w aplikacji.** Kilka zdań o Tobie i Twoim pisaniu, dołączanych do korekty, oceny
  spójności, pytania o tekst i propozycji zbioru dla zapisku, wpisujesz teraz w Ustawieniach → AI i dyktowanie.
  Dotąd dało się je zmienić tylko w pliku konfiguracji serwera. Są wspólne dla Twoich urządzeń, a puste pole
  wraca do zdań z konfiguracji.

### Dla prowadzących serwer

- Kopia w Gicie z aplikacji żyje w katalogu `git-copy` katalogu danych: repozytorium, ustawienia, klucz (tryb
  0600) i zapamiętane klucze serwera repozytorium. Kopia zapasowa katalogu danych niesie więc także ten klucz.
  Serwer potrzebuje programów `git`, `ssh` i `ssh-keygen`; bez nich sekcja mówi, czego brakuje. Wydanie niesie
  teraz skrypty `export.mjs` i `export-git.mjs` obok serwera, a serwer uruchamia ten sam skrypt, którym kopię
  robiło się dotąd z terminala, jako osobny proces. Adres repozytorium musi być adresem SSH; serwer łączy się
  tylko własnym kluczem i nie czyta ustawień Gita ani SSH konta, na którym działa.
- Własny zegar systemd z kopią do Gita działa dalej, ale nie jest już potrzebny. Nie kieruj go na repozytorium
  w `git-copy`: dwie kopie naraz w jednym repozytorium wchodziłyby sobie w drogę.
- Stan kopii zapasowej serwer czyta z pliku `backup-status.json` w katalogu danych. Zapisuje go program kopii
  po każdej próbie: `name`, `at` (chwila ostatniej udanej kopii), `seq` (numer ostatniego zdarzenia w kopii),
  `bytes`, `attachments`, `kept`, `everyHours` i `failed` (`at`, `reason`), gdy ostatnia próba się nie udała.
  Każde pole poza `name` jest opcjonalne; plik może być też listą takich opisów. Bez pliku sekcja mówi, że
  serwer o żadnej kopii nie wie.
- Ustawienia mają nowe, opcjonalne pole `authorNote` w zdarzeniu `prefs.set`. Serwer 0.32.0 odtwarza taki
  dziennik bez przeszkód (pola nie zna i go pomija), więc cofnięcie wersji jest bezpieczne: zdania o autorze
  wracają wtedy do `SKRYBA_AUTHOR_NOTE`, a katalog `git-copy` leży nieużywany.
- „Prywatność” w Ustawieniach → O projekcie ma nowy wiersz o kopiach: włączona wysyłka wynosi wszystkie teksty
  poza koszem do wskazanego repozytorium, otwartym tekstem.

## 0.32.0 — 2026-12-27

### Nowe

- **Limit planu przy subskrypcji.** Karta dostawcy w Ustawieniach → AI i dyktowanie pokazuje, jaka część limitu
  Twojego planu jest zużyta i kiedy okno liczy się od nowa: osobno dla każdego okna, które podaje narzędzie
  (zwykle pięć godzin i tydzień). Najważniejsze widać bez rozwijania karty. Codex odpowiada na pytanie o limit,
  więc przy ChatGPT stan jest bieżący. Claude Code mówi o limicie tylko razem z odpowiedzią na prośbę, więc przy
  Claude widzisz stan z ostatniego zadania wysłanego tą drogą, a aplikacja mówi, z której godziny pochodzi
  i które okno zdążyło się odnowić.
- **Zużycie subskrypcji w cenach API.** Prośby wysłane przez subskrypcję dalej nic nie kosztują, ale Skryba
  zapisuje przy nich, ile kosztowałyby kluczem API według tego samego cennika. Statystyki AI pokazują tę
  równowartość osobno od kosztu: zdaniem przy sumie, drugą serią na wykresie, kolumną „Subskrypcja” w zestawieniu
  i w pliku dla arkusza; Ustawienia podają ją przy zużyciu z tego miesiąca. Do progu wydatków się nie liczy, bo
  nikt nie wystawi za nią rachunku. Liczona jest od tej wersji: wcześniejsze prośby przez subskrypcję zostają
  bez niej.
- **Konto API bez środków.** Gdy Anthropic albo OpenAI odmawia prośbie, bo na koncie skończyły się środki albo
  osiągnęło limit wydatków, dostajesz o tym zdanie zamiast kodu błędu, sprawdzanie rozdziałów staje, zamiast
  odbijać się od pustego konta rozdział po rozdziale, a karta dostawcy pamięta odmowę do pierwszej prośby, która
  przejdzie. Samego salda Skryba nie pokaże: żadna z firm nie podaje go kluczowi API. Karta prowadzi więc prosto
  do strony rozliczeń dostawcy.

### Dla prowadzących serwer

- Zdarzenie `ai.used` ma nowe, opcjonalne pole `worthUsd`. Serwer 0.31.x odtwarza taki dziennik bez przeszkód
  (pola nie zna i go pomija), więc cofnięcie wersji jest bezpieczne; równowartości wtedy nie widać.
- Limit planu i pamięć o odmowie z braku środków leżą tylko w pamięci serwera: po restarcie Codex poda limit
  przy pierwszym wejściu w Ustawienia, a Claude Code przy pierwszej prośbie.
- Gdy otwierasz Ustawienia → AI i dyktowanie, zalogowany Codex pyta OpenAI o limit planu (najwyżej raz na
  minutę). To pytanie o konto, bez treści z biblioteki; opis w „Prywatności” to mówi.

## 0.31.1 — 2026-12-27

### Poprawione

- **Logowanie do ChatGPT na telefonie.** W aplikacji zainstalowanej na ekranie telefonu strona logowania
  OpenAI otwiera się na wierzchu Skryby i zasłania kod, który trzeba tam wpisać. Kod stoi teraz w pierwszym
  kroku, a przycisk „Skopiuj kod i otwórz stronę” robi obie rzeczy naraz: na stronie OpenAI wystarczy wkleić.
  Po zalogowaniu zamykasz tamtą stronę, a Skryba sama zauważa, że się udało.
- **Polecenie logowania do Claude działa od razu.** Polecenie pokazywane przy subskrypcji Claude uruchamiało
  narzędzie na koncie osoby, która je wkleiła, zwykle administratora, a wtedy logowanie zostawiało pliki,
  których serwer nie mógł przeczytać. Gdy serwer działa na koncie usługi bez powłoki, polecenie samo przełącza
  się teraz na to konto (`sudo -H -u …`), a aplikacja mówi, po co to robi. To samo dotyczy wylogowania.

## 0.31.0 — 2026-12-27

### Nowe

- **Dostawcy modeli ustawiani w aplikacji.** Ustawienia → AI i dyktowanie mają nową grupę „Dostawcy”: przy
  Anthropic i przy OpenAI widać, czy firma jest połączona i którędy idą do niej zadania. Klucz API można tam
  wpisać, zmienić i usunąć bez zaglądania do konfiguracji serwera. Serwer sprawdza klucz u dostawcy, zanim go
  zapisze, a potem pokazuje już tylko jego końcówkę.
- **Subskrypcja zamiast klucza.** Zadania mogą iść w ramach Twojej subskrypcji ChatGPT albo Claude, bez opłat
  od tokenu: wykonuje je wtedy oficjalne narzędzie tej firmy zainstalowane na serwerze (Codex albo Claude Code).
  Do ChatGPT logujesz się przyciskiem „Zaloguj”: aplikacja podaje adres i kod do wpisania na stronie OpenAI
  i sama zauważa, że logowanie się udało. Logowania do claude.ai aplikacja nie prowadzi, bo Anthropic nie
  pozwala na to innym programom: podaje gotowe polecenie do uruchomienia w terminalu serwera. Gdy działa i klucz,
  i subskrypcja, wybierasz, którędy idą zadania; bez wyboru zostaje klucz.
- **Własne modele.** Model, którego nie ma na liście Skryby, dopiszesz pod nazwą, pod jaką zna go dostawca,
  i wybierzesz jak każdy inny, także osobno dla zadań. Lista jest wspólna dla Twoich urządzeń.
- Zapytania przez subskrypcję liczą się w statystykach bez kosztu, a okno sprawdzania książki zamiast szacunku
  w dolarach mówi wtedy, że zużyją limit planu. Opis w Ustawienia → O projekcie → Prywatność mówi, co zmienia
  subskrypcja i gdzie leżą klucze.

### Dla prowadzących serwer

- Klucz wpisany w aplikacji leży w pliku `providers.json` w katalogu danych, czytelnym tylko dla usługi, i ma
  pierwszeństwo przed `ANTHROPIC_API_KEY` i `OPENAI_API_KEY`, które działają jak dotąd. Logowania subskrypcji
  trzymają narzędzia w `ai/claude` i `ai/codex` w tym samym katalogu, osobno od logowań innych programów na tym
  komputerze. Kopia zapasowa katalogu danych zawiera więc odtąd klucz i logowania.
- Subskrypcja wymaga narzędzia, które usługa Skryby może uruchomić: `claude` (Claude Code) albo `codex`. Usługa
  z `deploy/skryba.service` nie widzi katalogów domowych, więc narzędzie zainstalowane dla innego użytkownika
  trzeba jej udostępnić osobno i wskazać zmienną `SKRYBA_CLAUDE_CMD` albo `SKRYBA_CODEX_CMD`. Bez narzędzia
  aplikacja mówi, czego brakuje, a klucze działają dalej.
- Bez `SKRYBA_MODEL` model domyślny idzie za połączeniem: kto połączy w aplikacji tylko OpenAI, dostaje domyślnie
  `gpt-6.2-sol`.
- Przez subskrypcję prośby nie niosą zastrzeżenia „nie zapisuj”, które Skryba dodaje przy kluczu OpenAI: podlegają
  ustawieniom konta u dostawcy. Przeczytaj też warunki swojego planu: Anthropic dopuszcza własne użycie
  niezmienionego Claude Code na swoim koncie, a nie pozwala programom innych firm oferować logowania claude.ai.
- Można wrócić do 0.30.x. Starsza wersja nie zna modeli dopisanych przez autora (zadania, którym je wybrano,
  wykona tam model domyślny, a lista zniknie przy następnej zmianie ustawień AI) i nie czyta `providers.json`:
  zostają jej klucze ze zmiennych serwera.

## 0.30.0 — 2026-12-27

### Nowe

- **Modele GPT obok Claude.** Gdy serwer ma klucz OpenAI, w Ustawienia → AI i dyktowanie można wybrać także
  GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol i GPT-6.3 Astra: do wszystkiego albo osobno do korekty, słownika,
  spójności, pytań, opisu, zdjęć rękopisów i porządkowania zapisków. Koszt, szacunek przed sprawdzaniem książki
  i próg wydatków liczą obie firmy razem.
- **Widać, do kogo idzie tekst.** Narzędzia mówią „Claude” albo „GPT” zależnie od wybranego modelu, a notatka
  z odpowiedzi podaje, czyja to odpowiedź. Tam, gdzie mowa o wszystkim naraz (koszt, statystyki, historia),
  zamiast „Claude” jest teraz „AI”. Gdy serwer nie ma klucza firmy wybranego modelu, narzędzie to mówi
  i niczego nie wysyła: Skryba nie odda tekstu drugiej firmie sama. Opis w Ustawienia → O projekcie →
  Prywatność jest uzupełniony.

### Dla prowadzących serwer

- Nowa zmienna `OPENAI_API_KEY`. Może stać obok `ANTHROPIC_API_KEY` albo zamiast niego. Dopisanie jej nic samo
  nie przełącza: domyślny zostaje Claude, dopóki nie wybierzesz inaczej albo nie ustawisz `SKRYBA_MODEL`.
  Z samym kluczem OpenAI domyślny jest `gpt-6.2-sol`.
- Nagrania dalej przepisuje program na serwerze; OpenAI ich nie dostaje.
- Można wrócić do 0.29.x. Starsza wersja nie zna modeli GPT, więc zadania, którym je wybrano, wykona tam
  domyślny Claude.

## 0.29.3 — 2026-12-27

### Poprawione

- **Sprawdzanie rozdziałów nie czeka już na połączenie, które wcale nie zniknęło.** Gdy zapytanie do Claude
  urwało się w połowie, a Skryba dalej miała połączenie z serwerem albo zdążyła je odzyskać, „Korekta
  i spójność” książki stawała z napisem, że ruszy sama, gdy połączenie wróci, i stała tak, dopóki nie nacisnęło
  się „Wznów”. Teraz po chwili sama wysyła ten rozdział jeszcze raz, a okno i komunikat mówią wprost, że urwało
  się samo zapytanie. Drugi raz przy tym samym rozdziale dalej czeka na Ciebie, bo każda próba może kosztować.
- **Klik myszą pod obrazem trafia we właściwy wiersz.** W tekście z obrazem kursor stawał o pół wiersza niżej,
  niż wskazywała mysz, a klik z Ctrl/⌘ w odnośnik pod obrazem nie otwierał tekstu. Dotyczyło to pracy myszą
  na komputerze, także we wpisach ze zdjęciami wgranymi z Dziennika Apple; przy dotknięciu palcem błędu nie było.
- **Pole wyszukiwania nie przylega już do krawędzi okna.** W oknie „Szukaj w bibliotece” górny odstęp znikał,
  więc obwódka aktywnego pola była ucięta.

## 0.29.2 — 2026-12-27

### Poprawione

- **Komunikat o progu wydatków nie zasłania już narzędzi Claude na telefonie.** W „Zapytaj” leżał na
  przycisku „Przywróć rozmowę” i na odpowiedziach, w „Szczegółach tekstu” na streszczeniu, a w „Korekcie
  i spójności” książki na liście wyników, dopóki się go nie zamknęło. Teraz po otwarciu narzędzia zostaje samo
  ostrzeżenie w jego treści, a komunikat schodzi i nie wraca. Trwające sprawdzanie książki też mówi o progu
  u siebie, nad przyciskami. Poza narzędziami komunikat pada jak dotąd: raz przy 80% progu i raz przy pełnym.

## 0.29.1 — 2026-12-26

### Poprawione

- **Nagłówek dziennika, książki i teczki na telefonie wykorzystuje całą szerokość.** Tytuł i opis stały
  w wąskiej kolumnie między strzałką a przyciskiem, więc opis łamał się co dwa słowa i spychał wpisy pod
  dolną krawędź ekranu. Strzałka i przyciski mają teraz własny wiersz, a tytuł i opis stoją pod nim na całą
  szerokość, równo z listą. Tak samo ułożone są „Dziś”, „Zebrane”, „Wszystkie wpisy” i przegląd okresu, także
  na telefonie trzymanym poziomo.
- Liczba tekstów, lata i liczba słów stoją w osobnym wierszu pod opisem, zamiast doklejać się do jego końca.
  Dotyczy to też komputera.
- **„Skocz do roku” zajmuje na telefonie jeden wiersz** i przewija się w bok, zamiast z każdym rokiem
  dziennika odsuwać listę wpisów.

## 0.29.0 — 2026-12-24

Książka: cele rozdziałów, wykres postępu rękopisu oraz korekta i ocena spójności wielu rozdziałów
naraz.

### Nowe

Książka:

- **Cel rozdziału.** „Ustaw cel rozdziału…” w menu rozdziału w konspekcie i pole w „Szczegółach tekstu”
  zapisują, ile słów ma mieć rozdział. Konspekt i fiszka mówią wtedy „1240 z 3000 słów”, a po dojściu
  do celu „cel osiągnięty”. Stopka edytora mierzy postęp tak samo; gdy tekst ma i cel, i limit,
  ułamek należy do jednego z nich, a drugie jest krótkim dopiskiem. Cel niczego nie blokuje.
  Rozdział przeniesiony do notatek zachowuje swój cel i odzyskuje go po powrocie do rękopisu.
- Pod postępem książki stoi suma celów rozdziałów wobec celu całości: ile ich jest osiągniętych
  i ile rozdziałów celu nie ma.
- **Wykres postępu.** Książka z celem ma przy postępie przycisk „Wykres postępu”: jak rósł rękopis,
  gdzie dojdzie w tempie z ostatnich czternastu dni i jakie tempo jest potrzebne, żeby zdążyć na
  termin. Pod wykresem to samo mówią zdania i tabela liczb. Krzywa liczy rozdziały, które dziś
  tworzą rękopis, także za czas, zanim do niego trafiły. Zaczyna się od ostatniego roku; „Cała
  historia” pokazuje resztę.
- **Korekta i spójność wielu rozdziałów.** „Korekta i spójność” w menu książki. Zaznaczasz
  rozdziały (także całą częścią albo etapem pracy), a okno mówi przed wysłaniem, ile rozdziałów
  i słów pójdzie do Claude, jakim modelem, ile to może kosztować (od – do) i jak się to ma do progu
  wydatków. Rozdziały idą jeden po drugim, każdy osobnym zapytaniem.
- Spójność ocenia każdy rozdział razem z tym, co stoi przed nim w książce. Gdy wcześniejsze
  rozdziały nie mieszczą się w całości, najbliższe idą całe, a dalsze jako Twoje streszczenia; okno
  wymienia rozdziały, których Claude nie zobaczy, bo streszczenia nie mają.
- Okno można zamknąć i pisać dalej. Widok książki pokazuje, na czym seria stoi, a koniec ogłasza
  komunikat z „Pokaż”. „Zatrzymaj” kończy po rozdziale, który Claude właśnie czyta. Nieudany rozdział
  nie zatrzymuje reszty i da się go powtórzyć osobno. Gdy zniknie połączenie, seria czeka i rusza
  sama, kiedy wróci. Seria działa, dopóki Skryba jest otwarta w tej karcie.
- Rozdział z listy wyników otwiera się w edytorze z panelem, w którym czekają jego poprawki albo
  uwagi. Claude niczego w tekście nie zmienia: każdą poprawkę przyjmujesz albo pomijasz sam.

Korekta i spójność przy jednym tekście:

- **Wynik nie znika.** Odpowiedź korekty i oceny spójności zostaje na urządzeniu, więc po zamknięciu
  panelu albo odświeżeniu strony wraca bez drugiego zapytania. Panel mówi, kiedy tekst był sprawdzany
  i czy od tego czasu się zmienił. Rozpatrzone poprawki nie wracają.
- Spójność rozdziału ma nowy wybór: „Porównaj z tym, co stoi przed tym rozdziałem w książce”.
- Ustawienia → To urządzenie mówią, ile wyników leży na urządzeniu, i dają je usunąć.

Kopia biblioteki:

- Nagłówek pliku tekstu niesie teraz także cel rozdziału i limit tekstu, a wgrywanie je oddaje.
  Dotąd limit przepadał przy wgraniu kopii.

### Poprawione

- Wysokie okna (na przykład „Złóż książkę” i „Szczegóły tekstu”) kończą się na iPhonie nad paskiem
  u dołu ekranu; dotąd wchodziły w niego o kilka pikseli.
- Usunięcie książki bez tekstów, która ma migawki, pyta teraz najpierw i mówi, ile ich zniknie z widoku.
- Podpowiedź w polu „Inne nazwy” na karcie postaci i miejsca mieści się na wąskim telefonie.

### Dla prowadzących serwer

- Zdarzenia `work.created` i `work.updated` mają nowe pole opcjonalne `goal` (cel rozdziału w słowach).
  Po powrocie do 0.28.0 serwer przyjmuje i odtwarza dziennik jak dotąd, tylko celów nie zna; wracają
  razem z wersją 0.29.0.
- Serwer nie wie o serii: każdy rozdział to zwykłe zapytanie do `/api/ai/proofread` albo
  `/api/ai/coherence` i własne zdarzenie `ai.used`. Przy spójności urządzenie prosi polem `preceding`
  o tło, a serwer sam składa je ze swojej biblioteki (najwyżej 400 000 znaków) i zaznacza do pamięci
  podręcznej Claude, żeby następny rozdział nie płacił za nie od nowa.
- Tabela cen Claude i limity długości odpowiedzi są teraz w `packages/core/src/pricing.ts`: z tych samych
  liczb korzysta rachunek na serwerze i szacunek na urządzeniu.

## 0.28.0 — 2026-12-24

Edytor: uwagi na marginesie, przypisy, odnośniki między tekstami i obrazy w tekście.

### Nowe

Edytor:

- **Uwaga na marginesie.** `%% sprawdzić nazwę portu %%` to notatka dla siebie w środku tekstu.
  W edytorze stoi mniejszym, pochyłym pismem z kreskowanym podkreśleniem, a wiersz, który jest
  uwagą cały, ma kreskę na marginesie. Do złożonego pliku i do podglądu książki uwaga nie trafia
  i nie zostawia po sobie dziury: znika razem z odstępem, a wiersz z samą uwagą razem z wierszem.
  Przycisk „Uwaga na marginesie” w pasku i skrót Ctrl/⌘ + / robią uwagę z zaznaczenia albo
  wstawiają pustą; naciśnięte w uwadze zdejmują jej znaczniki. Uwaga kończy się w wierszu,
  w którym się zaczęła, więc niedomknięta nigdy nie chowa reszty akapitu. Reguły typografii
  i narzędzie „Styl” omijają uwagi tak jak kod.
- **„Uwagi” w narzędziach tekstu** (gdy tekst ma choć jedną): lista uwag z początkiem akapitu,
  przy którym stoją, i strzałki od jednej do następnej. Dobra do przejścia przed oddaniem tekstu.
- **Słowa a uwagi.** Stopka edytora, dzienny cel i statystyki liczą wszystko, co napisałeś,
  razem z uwagami. Okno składania liczy to, co naprawdę trafi do pliku, i mówi, ile uwag zostaje
  w edytorze. Markdown pojedynczego tekstu to dalej jego treść znak w znak, razem z uwagami.
- **Przypisy.** Odsyłacz `[^1]` w zdaniu i akapit `[^1]: treść przypisu`; etykietą może być też
  słowo (`[^mapy]`). Przycisk „Przypis” wstawia odsyłacz z kolejnym wolnym numerem i stawia kursor
  w nowej treści na końcu tekstu; naciśnięty w treści przypisu wraca do zdania, a w odsyłaczu
  prowadzi do jego treści. Edytor pokazuje napisem odsyłacz bez treści, treść bez odsyłacza,
  drugą treść o tej samej etykiecie i odsyłacz w treści innego przypisu (taki nie działa).
- **Odnośnik do innego tekstu.** „Wstaw odnośnik do tekstu” w pasku i w menu tekstu otwiera
  wybór po tytule; ostatnio zmieniane teksty są na górze. Zaznaczone słowa stają się tekstem
  odnośnika, bez zaznaczenia jest nim tytuł. Odnośnik wskazuje tekst, nie jego tytuł, więc
  przeżywa zmianę tytułu i przeniesienie do innego zbioru. Przejście: przycisk ze strzałką za
  odnośnikiem (na telefonie dotknięcie), kliknięcie z Ctrl/⌘ albo Alt + Enter z kursorem
  w odnośniku. Odnośnik do tekstu, który jest w koszu albo którego nie ma, jest podkreślony
  falą i podpisany, a przejście mówi, co się stało, zamiast nie robić nic.
- Adres odnośnika jest w edytorze schowany za wielokropkiem i pokazuje się, gdy stanie w nim
  kursor. Backspace tuż za odnośnikiem zdejmuje sam odnośnik i zostawia jego słowa. „Znajdź
  i zamień” nie zmienia adresów, a wyszukiwarka nie bierze ich za słowa tekstu.
- **„Szczegóły tekstu” pokazują, skąd prowadzą tu odnośniki**: lista tekstów, które wskazują
  ten tekst, z przejściem do każdego.
- **Obrazy w tekście.** „Wstaw obraz” w pasku formatowania i w menu tekstu wybiera plik
  z urządzenia; na telefonie „Wstaw zdjęcie z aparatu” otwiera aparat. Obraz staje własnym
  akapitem pod wierszem z kursorem (nad nim, gdy kursor stoi na samym początku wiersza),
  a kursor czeka między nawiasami `![ ]` na opis: w złożonym pliku jest on tekstem zastępczym.
  W treści to znacznik `![opis](skryba:obraz/…)`; edytor pokazuje pod nim obraz, a długi
  identyfikator pliku chowa za wielokropkiem, tak jak adres odnośnika. Kilka plików wybranych
  naraz staje jeden pod drugim.
- **Duże zdjęcia są zmniejszane na urządzeniu**, zanim pójdą na serwer: dłuższy bok ma najwyżej
  2000 pikseli, proporcje zostają, a mały obraz nie rośnie. Zdjęcie jest zapisywane od nowa jako
  JPEG, obrócone tak, jak je zrobiono, i bez danych aparatu o miejscu i czasie. Mały rysunek PNG
  albo GIF idzie bez zmian.
- **Obraz bez połączenia.** Obraz staje w tekście od razu, a plik czeka na urządzeniu; edytor
  pisze pod nim „Czeka na wysłanie na serwer”. Wychodzi sam, gdy wróci sieć, także po zamknięciu
  i ponownym otwarciu aplikacji. Gdy obrazu nie da się wczytać (brak sieci albo plik nie dotarł
  jeszcze z innego urządzenia), w jego miejscu jest napis i przycisk „Spróbuj ponownie”.
- **Własny obraz widać także bez sieci.** Po wysłaniu plik zostaje na urządzeniu, z którego go
  wstawiono (ostatnie 40 obrazów), więc zdjęcie wstawione w podróży widać w tekście również
  wtedy, gdy nie ma połączenia. Obraz wstawiony na innym urządzeniu potrzebuje sieci.
- Ustawienia → To urządzenie pokazują, ile plików obrazów czeka jeszcze na wysłanie.
- Obraz usuwa się w całości: Backspace albo Delete na brzegu znacznika zabiera cały znacznik,
  a nie jego połowę z odsłoniętym identyfikatorem. Opis poprawia się jak zwykły tekst. „Znajdź
  i zamień” nie zmienia identyfikatorów plików.
- **Zdjęcia z Dziennika Apple widać w tekście.** Wpisy wgrane z Dziennika Apple miały po zdjęciach sam
  adres; edytor, podgląd, lista wpisów i złożony plik pokazują je teraz jak obrazy wstawione w Skrybie.
  Zdjęcia w formacie HEIC zobaczy tylko Safari: inne przeglądarki powiedzą, że nie umieją ich pokazać.
- Przycisk, który w danym miejscu nic by nie zrobił (przypis, odnośnik albo obraz w kodzie), mówi
  dlaczego.
- **Pasek formatowania na telefonie ma dwa rzędy** zamiast przewijania w bok: w pierwszym
  formatowanie oraz „Cofnij” i „Ponów”, w drugim uwaga, przypis, odnośnik i obraz. Na wąskim
  ekranie widać więc wszystkie przyciski naraz.

Składanie do pliku:

- **Przypisy w każdym formacie.** W EPUB to przypisy połączone ze zdaniem w obie strony,
  w pliku Worda prawdziwe przypisy dolne, w PDF i w podglądzie numerowana lista na końcu
  rozdziału. Numery idą w kolejności odsyłaczy, od jedynki w każdym rozdziale; Word numeruje
  sam przez cały dokument, a w jednym pliku Markdown numery idą przez całą książkę. Typografia
  działa także w treści przypisu. Okno składania mówi przed pobraniem, ile odsyłaczy zostanie
  w pliku dosłownie i ile przypisów do niego nie trafi.
- Podgląd książki („Całość”) pokazuje przypisy pod rozdziałem; numer w zdaniu przenosi do
  przypisu, a strzałka przy przypisie z powrotem. Oba mają pole dotyku większe niż sam znak.
- Przypisy działają też w posłowiu, w nocie o autorze i w maszynopisie znormalizowanym.
- Z odnośnika do tekstu zostaje w pliku sam jego tekst.
- **Obrazy w złożonym pliku.** EPUB i plik Worda niosą obrazy w sobie, z opisem jako tekstem
  zastępczym; „Drukuj / PDF” i pobierany HTML też. Plik Markdown obrazów nie niesie: zostaje
  w nim znacznik, który rozumie tylko Skryba, i okno mówi o tym przy przyciskach. Okno składania
  samo pobiera pliki obrazów z serwera, a przy więcej niż 24 obrazach najpierw pyta (to bywa
  sporo danych na telefonie). Gdy któregoś obrazu nie da się pobrać, mówi o tym, zanim powstanie
  plik: zostaje wtedy po nim sam opis.
- Podgląd książki („Całość”) pokazuje obrazy tam, gdzie stoją w tekście.
- Tekst, w którym jest tylko obraz, nie uchodzi już za pusty: trafia do złożonego pliku, a na
  listach ma opis obrazu zamiast początku treści.

Znaczniki w pozostałych narzędziach:

- **Podział, wycięcie i dołączenie prowadzą przypisy.** Treść przypisu idzie do tego tekstu, w którym
  jest jej odsyłacz, a gdy odsyłacze są w obu, zostaje w obu. Przy dołączaniu przypisy o tej samej
  etykiecie i różnej treści dostają osobne numery.
- **„Znajdź i zamień w książce”** szuka też w uwagach i w treści przypisów, ale etykiet przypisów,
  adresów i identyfikatorów obrazów nie zmienia.
- **Karty postaci i miejsc** liczą nazwę tylko tam, gdzie zobaczy ją czytelnik: nie w uwadze na
  marginesie ani w adresie odnośnika.
- **Czytanie na głos** pomija uwagi, numery przypisów, treść przypisów i obrazy. W widoku do czytania
  przypisy stoją pod tekstem, a numery prowadzą tam i z powrotem.
- **Ściąga** ma nową grupę „Uwagi, przypisy i odnośniki” oraz oba nowe skróty.

Dziennik:

- **Ilustracja przy wpisie.** Wpis, w którym jest obraz, ma na liście i w kalendarzu małą
  miniaturę swojego pierwszego obrazu.

Kopia biblioteki i prywatność:

- **Kopia biblioteki nie zawiera plików obrazów.** W plikach tekstów są ich znaczniki z opisem,
  a same pliki zostają na serwerze, tak jak zdjęcia i nagrania zapisków. Ustawienia mówią o tym
  przy przycisku „Pobierz”, a komunikat po pobraniu podaje, ilu obrazów to dotyczy.
- **Obrazy nie trafiają do Claude.** Narzędzia wysyłają tekst literami, więc z obrazu idzie tylko
  to, co widać w edytorze: opis i identyfikator pliku. Mówi o tym „Prywatność” w Ustawieniach →
  O projekcie.
- **Uwagi na marginesie idą do Claude razem z tekstem.** Claude dostaje przy tym wyjaśnienie, że to
  notatki autora: korekta ma ich nie poprawiać, a propozycja streszczenia ma ich nie brać za treść.
- **„Miejsce na dysku”** zalicza obrazy wstawione do tekstów i do stron dodatkowych książki do plików
  „w treści tekstu”.

Wgrywanie plików:

- **Przypisy z Worda.** Przypisy dolne i końcowe dokumentu `.docx` wchodzą jako `[^1]` z treścią
  na końcu tekstu; dotąd przepadały.
- **Odnośniki po wgraniu kopii biblioteki.** Wgrane teksty dostają nowe identyfikatory, więc
  odnośniki między nimi są przepisywane na nowe po ostatnim pliku. Podsumowanie mówi, w ilu
  tekstach. Wgrywanie przerwane i wznowione też to kończy.

### Dla prowadzących serwer

- Wydanie nie dodaje nowych zdarzeń ani pól, więc powrót do 0.27.0 jest bezpieczny. Uwagi,
  przypisy, odnośniki i obrazy to zwykła treść tekstu; starsza wersja pokaże je jako znaki, które
  autor wpisał. W serwerze zmieniły się polecenia dla Claude i sprawozdanie o miejscu na dysku.
- Pliki obrazów leżą w tym samym składzie co kartki i nagrania zapisków (`POST /api/blobs`,
  katalog `blobs` w danych serwera), więc kopia zapasowa katalogu danych obejmuje je bez zmian.
  Tekst wskazuje plik skrótem jego treści: ten sam obraz wstawiony dwa razy to jeden plik.
- Pliki w składzie nie są dziś usuwane nigdy: obraz wyjęty z tekstu i tekst wyrzucony do kosza
  zostawiają plik na serwerze. Trwałe usuwanie plików to osobna decyzja, nie część tego wydania.
- Poprawione odnośniki po wgraniu kopii to zwykłe wersje tekstu (`work.revised` z pochodzeniem
  `import`), w historii podpisane „odnośniki między tekstami po wgraniu plików”.
- Narzędzia, które dostają tekst, dostają go razem z uwagami i przypisami, tak jak są zapisane.
  Obraz jest w takim tekście znacznikiem z opisem i identyfikatorem pliku; sam plik do Claude nie idzie.

## 0.27.0 — 2026-12-24

Książka: nazwana migawka całego rękopisu oraz „Znajdź i zamień” we wszystkich rozdziałach naraz,
razem z odmianą słowa.

### Nowe

Książka:

- **Migawki książki.** „Migawki książki” w menu książki (trzy kropki obok „Złóż książkę”)
  zapamiętują pod nazwą, z których wersji rozdziałów składa się rękopis w tej chwili, w jakiej
  kolejności i pod jakimi nagłówkami części, razem z datą i liczbą słów — na przykład „wysłane do
  redakcji”. Do migawki wchodzi rękopis; notatki i teksty odłożone nie. Jeśli właśnie piszesz,
  migawka obejmuje też ostatnie słowa. Nazwę można potem zmienić, a migawkę usunąć z listy
  („Cofnij” w komunikacie ją przywraca); z historii rozdziałów nic przy tym nie znika.
- **Książka taka, jaka była.** Otwarta migawka pokazuje rękopis do czytania w tamtych wersjach,
  w tamtej kolejności i pod tamtymi tytułami. Rozdział, który później trafił do kosza, dostał inny
  tytuł albo przeszedł do innego zbioru, czyta się w migawce tak jak wtedy.
- **Co się zmieniło od migawki.** Druga zakładka wylicza rozdziały o zmienionej treści (ze zmianą
  liczby słów), nowe, takie, których w rękopisie już nie ma (i gdzie są dziś), przestawione
  i przemianowane, a także zmiany nagłówków części. „Porównaj” przy zmienionym rozdziale otwiera
  to samo porównanie wersji, które zna historia w edytorze, razem z przywróceniem tamtej treści
  jako nowej wersji.
- **Migawka do pliku.** „Złóż do pliku” w otwartej migawce składa książkę dokładnie taką, jaka
  wtedy była, w tych samych formatach i z tymi samymi ustawieniami co „Złóż książkę”: z ówczesną
  stroną tytułową, stronami dodatkowymi (dedykacja, motto, posłowie, nota o autorze) i okładką,
  także gdy książka ma dziś inne. Rozdziały do pliku można wybrać jak przy książce; wybór z migawki
  jest chwilowy i nie zmienia tego, co urządzenie pamięta dla książki. Nazwa migawki trafia do
  nazwy pliku.
- **Bez połączenia** migawkę można zrobić (dotrze na serwer razem z resztą zmian) i sprawdzić, co
  się od niej zmieniło. Dawne wersje rozdziałów leżą w historii na serwerze; bez połączenia okno
  pokazuje rozdziały, które od migawki się nie zmieniły, i te, których tamtą wersję urządzenie
  zachowało (historia tekstów otwieranych na tym urządzeniu zostaje na nim). Gdy to komplet,
  migawkę da się wtedy czytać, porównywać z bieżącą treścią, przywracać z niej rozdział i składać
  do pliku; gdy czegoś brakuje, okno mówi wprost, ile rozdziałów się wczytało, zamiast pokazywać
  pustą stronę.
- **Znajdź i zamień w książce.** Nowa pozycja w tym samym menu książki. Wpisujesz słowo, na
  przykład imię bohaterki, a okno wylicza wszystkie jego formy, które padają w książce („Marta”,
  „Marty”, „Martę”, „Marto”…), z liczbą miejsc. Każda forma ma własny zamiennik i przełącznik.
  Kilka słów naraz to fraza: jest szukana dosłownie, bez odmiany.
- **Propozycje form są tylko propozycjami.** Tam, gdzie końcówkę da się przenieść bez zgadywania
  („Marta” → „Anna”, więc „Martę” → „Annę”), zamiennik jest podsunięty i oznaczony jako
  propozycja; tam, gdzie pisownia mogłaby wyjść zła („Marcie”, „Pawła”), pole jest puste i formę
  wpisujesz sam. Forma bez zamiennika i forma wyłączona zostają w tekście bez zmian. Forma, która
  może być też innym słowem („Marcie”, ale i „w marcie”), jest oznaczona i wyłączona, dopóki jej
  nie włączysz.
- **Najpierw podgląd.** Zanim cokolwiek się zmieni, widzisz każde miejsce w jego zdaniu, z tym, co
  jest, i tym, co będzie, pogrupowane po rozdziałach, każde z własnym polem wyboru. Zamieniane są
  tylko całe słowa („kot” nie rusza „kotary”), wielkość liter zostaje taka, jaka była w danym
  miejscu (marta → maria, Marta → Maria, MARTA → MARIA; można też kazać rozróżniać wielkie i małe
  litery), a kod i adresy odnośników są pomijane. Domyślnie zamiana obejmuje rozdziały rękopisu;
  notatki i teksty odłożone włącza się przełącznikami. Tytuły i streszczenia są na osobnej liście
  i zmieniają się tylko po zaznaczeniu. Nagłówków części narzędzie nie rusza — mówi tylko, że
  słowo w nich pada.
- **Okno pamięta, na czym skończyłeś.** Zamknięte w połowie — także przypadkiem, klawiszem Esc albo
  kliknięciem obok — otwiera się z tym samym słowem, tymi samymi zamiennikami i tym samym
  zaznaczeniem miejsc, dopóki zamiana nie zostanie zrobiona albo aplikacja przeładowana. Miejsce
  odznaczone w podglądzie zostaje odznaczone także wtedy, gdy wrócisz do form poprawić zamiennik.
- **Każdy zmieniony tekst dostaje nową wersję** z opisem, na przykład „Zamiana w książce: „Marta”
  → „Anna” · 12 miejsc”; poprzednia treść zostaje w historii. Tekst, który zmienił się między
  podglądem a zamianą (na przykład na drugim urządzeniu), zostaje nietknięty, a okno mówi który;
  tak samo tekst, który po zamianie byłby za długi.
- **„Cofnij”** w komunikacie po zamianie przywraca poprzednią treść każdego zmienionego tekstu
  jako kolejną wersję. Okno zamiany pamięta ostatnią zamianę w książce i pozwala ją cofnąć także
  później, dopóki aplikacja nie zostanie przeładowana. Tekstu, w którym od zamiany dopisałeś coś
  jeszcze, cofnięcie nie rusza i mówi, który to — jego treść sprzed zamiany jest w historii zmian.
  Tytuły i streszczenia nie mają historii, więc zamianę w nich cofa tylko ten przycisk.
- Zamiana działa bez połączenia: to zwykłe zmiany, które dotrą na serwer razem z resztą.

### Dla prowadzących serwer

- Dwa nowe zdarzenia w dzienniku: `snapshot.taken` (migawka: nazwa, książka, nagłówki części
  i rozdziały z identyfikatorem wersji, tytułem, liczbą słów i odciskiem treści, a do tego
  podtytuł, autor, strony dodatkowe książki i wskazanie pliku okładki z tamtej chwili) oraz
  `snapshot.updated` (zmiana nazwy, zdjęcie z listy, przywrócenie). Migawka nie kopiuje treści
  rozdziałów: wskazuje wersje, które i tak są w historii. Strony dodatkowe kopiuje, bo te nie
  mają historii wersji. Zdjęta z listy zostaje w dzienniku i w bibliotece.
- „Miejsce na dysku” liczy plik okładki, którą pamięta migawka, jako okładkę książki, także gdy
  książka ma już inną albo żadnej: jest potrzebny do pliku złożonego z migawki.
- **Nie cofaj serwera poniżej 0.27.0**, gdy ktoś zrobił już migawkę. Sprawdzone na 0.15.3
  (wcześniejsze wydania zachowują się tak samo): starszy serwer odrzuca oba zdarzenia wysłane
  z przeglądarki („Zdarzenia „snapshot.taken” nie można wysłać z przeglądarki.”), a odmowa jest
  ostateczna — urządzenie zdejmuje migawkę z kolejki i mówi o tym autorowi. Teksty i ich wersje
  zostają nietknięte, ginie tylko sama migawka. Migawki zapisane wcześniej w dzienniku starszy
  serwer pomija przy odtwarzaniu, więc książki nie pokazują żadnej; wracają po ponownym
  podniesieniu wersji.
- Karta przeglądarki ze starszą wersją aplikacji pomija nowe zdarzenia i po prostu nie pokazuje
  migawek. Po wejściu nowej wersji każde urządzenie raz pobiera świeżą kopię biblioteki.
- Kopia biblioteki do pliku (katalogi ze spisem `skryba.json`) nie niesie historii wersji, więc nie
  niesie też migawek; okno migawek mówi o tym autorowi. Kopia bazy serwera niesie wszystko.
- „Znajdź i zamień w książce” nie dodaje zdarzeń ani pól: zapisuje zwykłe `work.revised`
  (pochodzenie `editor`, z opisem w `note`) i `work.updated`. Wszystko liczy się w przeglądarce;
  nic z tego nie trafia do Claude.

## 0.26.0 — 2026-12-24

Dziennik: lista miejsc, losowy wpis, przegląd miesiąca i roku, szablony wpisu i pytanie na dziś.

### Nowe

Miejsca:

- **Lista miejsc.** Przycisk „Miejsca” w polu filtra dziennika pokazuje miejsca, w których powstały
  wpisy: przy każdym liczba wpisów i data ostatniego, najczęstsze na górze. Nazwy różniące się tylko
  wielkością liter albo polskimi znakami („Hel” i „hel”) to jedno miejsce, pokazane w pisowni, której
  używasz najczęściej. Wybrane miejsce zawęża dziennik do swoich wpisów, razem z filtrem, jeśli jest
  wpisany; zawężenie stoi w adresie strony, więc „wstecz” i zakładka do niego wracają. Dłuższa lista
  ma własne pole szukania. Działa w jednym dzienniku i we „Wszystkich wpisach”.
- **Pole „Miejsce” podpowiada miejsca już używane.** W „Szczegółach tekstu” przycisk przy polu
  otwiera listę miejsc z biblioteki: najczęstsze na górze, a po wpisaniu kawałka nazwy te, które do
  niego pasują. Jedno naciśnięcie wpisuje miejsce w pisowni, której używasz najczęściej, więc to samo
  miejsce nie dostaje trzech pisowni.
- Mapy nie ma i to celowo: wymagałaby wysyłania nazw miejsc do zewnętrznej usługi.

Dziennik:

- **Losowy wpis.** Przycisk z kostkami w wierszu narzędzi dziennika otwiera przypadkowy wpis spośród
  tych, które właśnie widać: z jednego dziennika albo ze wszystkich, z uwzględnieniem filtra
  i wybranego miejsca. Losują się tylko wpisy z treścią i nigdy ten sam dwa razy z rzędu.
- **Przegląd miesiąca i roku.** Przy każdym miesiącu na osi czasu i przy kalendarzu jest wejście
  „Przegląd”. Pokazuje okres w liczbach: wpisy, dni z wpisem na tle dni okresu, słowa i najdłuższy
  wpis; do tego najczęstsze miejsca i etykiety, godziny pisania (z godziny zapisanej przy wpisie)
  i wpisy dzień po dniu z pierwszym zdaniem. Przegląd roku stawia obok siebie dwanaście miesięcy
  (wpisy i słowa) i prowadzi do każdego z nich. Strzałki przechodzą do poprzedniego i następnego
  okresu, w którym są wpisy, a „Złóż do pliku” otwiera składanie z tym okresem już ustawionym.
  We „Wszystkich wpisach” przegląd obejmuje wszystkie dzienniki i mówi, ile wpisów ma każdy;
  plik złożony z takiego przeglądu podpisuje każdy wpis nazwą jego dziennika, a wybór wpisów działa
  w nim do zamknięcia okna (urządzenie pamięta wybór osobno dla każdego dziennika, nie dla wszystkich naraz).
  Wszystko liczy się z daty wpisu, nie z chwili, w której został zapisany.

Początek wpisu:

- **Szablony wpisu.** Dziennik może mieć nazwane szablony, czyli gotowy początek wpisu: nagłówki,
  stałe pytania, układ dnia. Zakładasz je w Ustawieniach zbioru → „Szablony wpisu”; tam też
  zmieniasz ich nazwę i treść, ustawiasz kolejność i usuwasz (usunięcie da się cofnąć). „Nowy wpis”
  działa jak dotąd i dalej zakłada pusty wpis; gdy dziennik ma szablony, obok przycisku pojawia się
  strzałka z ich listą — w dzienniku, we „Wszystkich wpisach” i na stronie „Dziś”. Wpis z szablonu
  zaczyna się od jego treści, z kursorem w pierwszym miejscu do pisania. Słowa szablonu nie liczą się
  jako napisane. Wpis z szablonu, w którym nic nie zmienisz, nie znika sam, tak jak znika pusty:
  po wyjściu z niego aplikacja mówi, że został bez zmian, i daje „Wyrzuć do kosza”.
- **Pytanie na dziś.** Dziennik może mieć listę Twoich własnych pytań (Ustawienia zbioru →
  „Pytania na dziś”; mieści ich 366, po jednym na każdy dzień roku). Gdy lista nie jest pusta,
  dziennik i strona „Dziś” pokazują jedno pytanie na dany dzień: po kolei z listy, na każdym
  urządzeniu to samo. „Inne pytanie” pokazuje następne; ten wybór zostaje na urządzeniu i trwa
  do końca dnia. „Odpowiedz” zakłada dzisiejszy wpis z pytaniem na górze, zapisanym jako cytat,
  i kursorem pod nim; w pliku złożonym z dziennika pytanie też jest cytatem nad odpowiedzią.
  Dzień, który ma już odpowiedź na to pytanie, pokazuje ją zamiast przycisku i prowadzi do wpisu.
  Kilka pytań naraz można wkleić: każdy wiersz staje się osobnym pytaniem. Dodanie albo usunięcie
  pytania może zmienić pytanie na dziś, bo kolejka liczy się wtedy od nowa.
- Żadne pytanie nie pochodzi od Claude, a lista pytań i szablony nie są nigdzie wysyłane poza Twój
  serwer. Na początek jest siedem przykładowych pytań: dodajesz je jednym naciśnięciem i możesz
  to od razu cofnąć; same nie włączają się nigdy.
- Szablony i pytania są wspólne dla urządzeń, zostają przy dzienniku po zmianie jego nazwy i są
  w kopii biblioteki („Pobierz bibliotekę”), więc wracają razem z nią po wgraniu.
- Zbiór bez tekstów, ale z szablonami, pytaniami albo stronami dodatkowymi książki (dedykacja,
  motto, posłowie, nota o autorze), usuwa się dopiero po potwierdzeniu: „Usuń zbiór” mówi najpierw,
  ile szablonów, pytań i stron zniknie razem z nim. Zbiór, w którym nic nie leży, znika jak dotąd
  od razu.
- Szablony i pytania, których serwer nie przyjął, wracają jako zapisek w „Zebranych”, tak jak opis
  zbioru. Gdy serwer wraca z inną biblioteką (po odtworzeniu z kopii zapasowej), szablony i pytania,
  których na nim nie ma, trafiają do pliku dla autora razem z tekstami, opisami zbiorów i stronami
  dodatkowymi książek, a komunikat mówi, ile ich jest.

Wersja pokazowa:

- Dzienniki „Poranne strony” i „Podróże” mają przykładowe szablony, „Codziennik” ma pytania na
  dziś, a kilka wpisów z podróży ma to samo miejsce zapisane na dwa sposoby.

### Dla prowadzących serwer

- **Nowe pola opcjonalne**, bez nowych typów zdarzeń: `templates` i `questions` w `shelf.set`
  (szablony i pytania dziennika, każda lista zapisywana w całości) oraz `prefilled` w `work.created`
  (wpis założony z gotową treścią, której nie liczy się jako napisanej).
- **Cofnięcie do starszego wydania nie psuje danych** (sprawdzone na serwerze 0.17.0). Starszy serwer
  przyjmuje i zapisuje te zdarzenia, ale pól nie rozumie: szablony i pytania znikają z aplikacji,
  a słowa wpisu zaczętego z szablonu albo od pytania liczą się w statystykach jako napisane.
  Po powrocie do tego wydania wszystko wraca z dziennika zdarzeń, a statystyki przeliczają się od nowa.
- Po aktualizacji każde urządzenie raz pobiera świeżą kopię biblioteki z serwera; niewysłane zmiany
  zostają w kolejce urządzenia, jak przy każdym pobraniu.
- Szablony i pytania nie trafiają do Claude: nie ma ich w tym, co serwer dołącza do prośby
  o propozycję zbioru dla zapisku.

## 0.25.0 — 2026-12-24

Książka: karty postaci i miejsc oraz oś czasu fabuły.

### Nowe

Książka:

- **Karty postaci i miejsc.** Notatka książki może powiedzieć, o kim albo o czym jest. Zakładka
  „Notatki” ma teraz trzy części: „Postaci”, „Miejsca” i „Pozostałe notatki”, a pod pierwszymi
  dwiema pole z przyciskiem „Nowa postać” albo „Nowe miejsce”. Nazwą karty jest tytuł tekstu.
  Inne nazwy (przezwisko, samo nazwisko, dawna nazwa ulicy) dopisujesz na karcie albo
  w szczegółach tekstu, najwyżej dwadzieścia. Zwykłą notatkę zmienisz w kartę i z powrotem
  w szczegółach tekstu („Rodzaj notatki”); treść zostaje, jaka była, a inne nazwy czekają przy
  tekście, gdyby znów miał być kartą.
- **Karta mówi, gdzie jej nazwa pada w rękopisie:** ile razy, w ilu rozdziałach, gdzie pierwszy
  i gdzie ostatni raz, a naciśnięcie rozdziału otwiera go w pierwszym takim miejscu. Skryba
  rozpoznaje odmianę („Leny”, „Lenie”, „Leną”) i nazwy z kilku słów. Wielka litera ma znaczenie:
  karta „Róża” nie liczy „róży” z ogrodu. Gdy nazwa pada w rękopisie także małą literą, karta
  mówi, ile razy, i pozwala jednym naciśnięciem liczyć także taki zapis. Liczy urządzenie, na
  którym piszesz; nic nie idzie do Claude ani na serwer.
- **Rozdział pokazuje, kto w nim jest i gdzie się dzieje.** W konspekcie, na fiszkach i na osi
  czasu rozdział ma przy sobie liczbę postaci i miejsc. Naciśnięcie rozwija ich listę z liczbą
  wystąpień, a wybranie pozycji otwiera rozdział tam, gdzie nazwa pada pierwszy raz.
- **Oś czasu fabuły** to czwarty widok rękopisu, obok konspektu, fiszek i całości: rozdziały
  w kolejności, w jakiej się dzieją. Każdy ma własne „kiedy”, pisane Twoimi słowami („wtorek,
  tydzień wcześniej”; Skryba dat nie rozumie i nie sortuje), numer w książce, streszczenie oraz
  postaci i miejsca. Przestawiasz przeciąganiem (mysz, palec, klawiatura) albo z menu rozdziału.
  Tam, gdzie książka opowiada inaczej, niż się działo, wiersz mówi to słowami („w książce
  później: rozdział 7”), a zdanie nad osią liczy takie rozdziały.
- **Oś czasu i konspekt są od siebie niezależne.** Przestawienie jednego nie zmienia drugiego,
  także gdy robisz to na dwóch urządzeniach w tej samej chwili.
- Rozdziały, których jeszcze nie postawiłeś, czekają pod osią („Poza osią czasu”). „Na oś” stawia
  rozdział obok sąsiadów z książki, „Postaw wszystkie” całą resztę; nowy rozdział zaczyna poza
  osią. Rozdział zdjęty z osi traci swoje „kiedy”, więc przez chwilę da się to cofnąć. Rozdział
  przeniesiony do notatek, odłożonych, innego zbioru albo do kosza znika z widoku osi, a po
  powrocie staje tam, gdzie stał, ze swoim „kiedy”.

Pliki i szukanie:

- Plik tekstu niesie rodzaj karty i inne nazwy, a spis kopii biblioteki także oś czasu książki.
  Wgranie kopii odtwarza karty i oś razem z konspektem. Książce, w której masz już własną oś,
  wgrywanie jej nie zastępuje.
- Kartę znajdziesz w wyszukiwarce także po innej nazwie.

Wersja pokazowa:

- Przykładowa książka ma karty dwóch postaci i dwóch miejsc oraz oś czasu, na której jeden
  rozdział dzieje się wcześniej, niż książka o nim opowiada.

### Poprawione

- **Konspekt: rozdział przeciągany do krawędzi ekranu nie wydłuża już strony.** Trzymany przy
  dolnej krawędzi wychodził poza listę, strona rosła razem z nim, a przewijanie nie miało końca:
  na telefonie lista uciekała spod palca, a po upuszczeniu widok skakał. Teraz rozdział w ręku
  zostaje w liście, a lista przewija się dopiero przy samej krawędzi, tak jak fiszki.

### Dla prowadzących serwer

- Nowe pola opcjonalne: `card` i `aliases` w zdarzeniach `work.created` i `work.updated` oraz
  `timeline` w `shelf.set`. Starszy serwer (sprawdzone na 0.18.0) przyjmuje takie zdarzenia
  i zapisuje je w dzienniku w całości, ale pól nie rozumie: po cofnięciu karty są zwykłymi
  notatkami, a osi czasu nie widać. Dziennik zostaje nietknięty, więc po powrocie do tego
  wydania karty i oś wracają.
- Urządzenia ze starszą kopią biblioteki pobierają po aktualizacji świeżą migawkę, raz.
- Nic nowego nie trafia do Claude. Wystąpienia postaci i miejsc liczy urządzenie, a oś czasu jest
  częścią biblioteki tak jak konspekt.

## 0.24.0 — 2026-12-24

Składanie do pliku: wybór rozdziałów, strony dodatkowe książki, numery stron, maszynopis
znormalizowany i okładka w pliku EPUB.

### Nowe

Składanie do pliku:

- **Wybór rozdziałów.** Okno składania ma listę „Rozdziały w pliku” (w dzienniku wpisy, w teczce
  teksty) w kolejności, w jakiej trafią do pliku. Odznaczasz to, co ma zostać poza plikiem:
  pojedynczo, całą częścią książki albo przyciskami „Wszystkie” i „Żadne”. Gdy teksty mają etapy
  pracy, jest też wybór po etapie, na przykład same rozdziały „Gotowe”; zastępuje on dawny
  przełącznik „Tylko rozdziały oznaczone »Gotowe«”. Nagłówek części, z której nie został żaden
  rozdział, znika z pliku, a numery rozdziałów idą po tym, co w pliku jest. Podgląd, liczba słów
  i wszystkie pliki korzystają z tego samego wyboru. Urządzenie pamięta go osobno dla każdego
  zbioru; rozdział dopisany później trafia do pliku sam, dopóki go nie odznaczysz.
- **Strony dodatkowe książki.** Ustawienia książki mają grupę „Strony dodatkowe”: dedykację,
  motto ze źródłem, posłowie i notę o autorze. W złożonym pliku dedykacja i motto stoją na
  własnych stronach przed tekstem i nie ma ich w spisie treści; posłowie i „O autorze” idą po
  tekście i są w spisie. Pusta strona do pliku nie trafia. Strony przechodzą przez polską
  typografię tak jak rozdziały, zostają przy książce po zmianie jej nazwy i są w kopii
  biblioteki. Zamknięcie ustawień z niezapisaną stroną najpierw pyta, czy ją porzucić.
- **Numery stron.** Plik Worda ma numer strony w stopce, a wydruk i PDF z „Drukuj / PDF” na dole
  strony; strona tytułowa, dedykacja i motto numeru nie mają. Przełącznik „Numery stron” w oknie
  składania je wyłącza. W wydruku numery stawiają Chrome i Edge; w innych przeglądarkach
  o nagłówku i stopce decyduje okno drukowania, na co aplikacja nie ma wpływu, i okno składania
  mówi o tym jednym zdaniem.
- **Maszynopis znormalizowany.** „Maszynopis (DOCX)” robi drugi plik Worda, w układzie, o który
  proszą wydawnictwa i konkursy: pismo maszynowe Courier New 12 pt, około 1800 znaków na stronie
  (30 wierszy po 60 znaków), podwójny odstęp, szeroki lewy margines na uwagi, tekst do lewej
  z wcięciami akapitów, każdy rozdział od nowej strony, a u góry strony autor, tytuł i numer.
  Okno mówi, ile znaków ze spacjami i ile stron znormalizowanych ma plik; to ta sama miara co
  w stopce edytora.
- **Okładka w pliku EPUB.** W ustawieniach książki wybierasz obraz okładki. Duży obraz jest przed
  wysłaniem zmniejszany na urządzeniu (dłuższy bok do 2560 pikseli) i zapisywany jako JPEG; pole
  pokazuje okładkę i jej wymiary, a przy małym obrazie uprzedza, że na dużym ekranie będzie
  nieostry. Plik EPUB dostaje ją jako okładkę w bibliotece czytnika i jako pierwszą stronę; podgląd
  i pozostałe pliki jej nie mają, o czym mówi okno składania. Okładkę wybiera się przy połączeniu
  z serwerem: bez niego aplikacja mówi, że obraz nie wyszedł, i zostawia dotychczasową. Gdy przy
  składaniu okładki nie da się wczytać, EPUB powstaje bez niej, a okno mówi o tym i pozwala
  spróbować ponownie.

Wersja pokazowa:

- Przykładowa książka ma dedykację, motto, posłowie, notę o autorze i okładkę, żeby było co złożyć.

### Poprawione

- Wydruk złożonego pliku z Chrome i Edge nie dostaje już nagłówka i stopki przeglądarki (daty,
  tytułu i adresu strony), także przy wyłączonych numerach stron.

### Dla prowadzących serwer

- Nowe pola opcjonalne zdarzenia `shelf.set`: `dedication`, `motto`, `mottoSource`, `afterword`
  i `aboutAuthor` (strony dodatkowe) oraz `cover` (okładka). Cofnięcie do wcześniejszego wydania nie psuje danych:
  starszy serwer przyjmuje takie zdarzenia i pomija te pola, więc strony dodatkowe i okładki
  znikają z aplikacji i z plików do powrotu nowszej wersji, która odtworzy je z dziennika.
- Obraz okładki leży w magazynie załączników serwera, razem ze zdjęciami i nagraniami zapisków;
  serwer nie dostał nowych adresów ani ustawień. Z magazynu nic nie jest usuwane: po zmianie albo
  zdjęciu okładki stary plik zostaje na dysku. „Miejsce na dysku” w ustawieniach liczy okładki
  w użyciu pod własną nazwą („Okładka książki”), a zdjęte i zastąpione między plikami „Bez zapisku”. Kopia biblioteki pobierana w aplikacji okładek nie
  zawiera, tak jak zdjęć i nagrań; mają je kopie katalogu danych.
- Po aktualizacji każde urządzenie raz pobiera bibliotekę z serwera od nowa, żeby zobaczyć strony
  dodatkowe i okładki zapisane wcześniej z innego urządzenia. Niewysłane zmiany zostają w kolejce
  urządzenia i wychodzą jak zwykle.

## 0.23.0 — 2026-12-24

Historia wersji działa bez sieci, ustawienia mówią, ile miejsca zajmuje biblioteka, a serwer
umie odkładać kopię tekstów do repozytorium Git.

### Nowe

Edytor:

- **Historia wersji bez sieci.** Historia tekstu, który otwierasz przy połączeniu, zostaje na
  urządzeniu: lista wersji i treść tych, do których najpewniej wrócisz (najnowsze, nazwane,
  ostatnia z każdej sesji pisania i każda, którą sam otworzyłeś). Bez sieci panel „Historia”
  pokazuje to, co urządzenie ma, pozwala porównywać wersje i przywracać je; przywrócona wersja
  idzie na serwer zwykłą drogą, gdy sieć wróci. Wersje zapisane na tym urządzeniu, które jeszcze
  nie wyszły, są na liście od razu, z dopiskiem „czeka na wysłanie”. Panel mówi wprost, czego
  nie ma: przy wersji, której treści urządzenie nie pobrało, przy liście, na której czegoś
  brakuje, i przy tekście, którego historii nigdy tu nie było.
  Na serwerze historia jest zawsze cała. Na urządzeniu ma granice: treść najwyżej 40 wersji
  jednego tekstu, a gdy zbierze się jej dużo, ustępują teksty najdawniej otwierane. Przy
  włączonym w przeglądarce oszczędzaniu danych aplikacja pobiera na zapas samą listę wersji;
  treść zostaje tylko po wersjach, które otworzysz albo zapiszesz.

Ustawienia:

- **Historia wersji bez sieci** w „To urządzenie”: ile miejsca zajmuje zachowana historia, z ilu
  tekstów i wersji się składa, i przycisk „Wyczyść”. Czyszczenie niczego nie usuwa z serwera,
  a historia zbiera się potem od nowa; bez połączenia przycisk pyta drugi raz, bo wtedy nie da
  się jej pobrać z powrotem.
- **Miejsce na dysku** w „Biblioteka”: rozmiar dziennika zdarzeń z liczbą zdarzeń i wersji,
  zdjęcia i nagrania z liczbą plików i rozmiarem — według rodzaju i według tego, co się stało
  z zapiskiem (czeka w Zebranych, odłożony do tekstu, odrzucony) — oraz wolne miejsce na dysku
  serwera. Osobno stoją zdjęcia wstawione do wpisów przy imporcie i pliki, na które nie wskazuje
  już żaden zapisek ani tekst. Obok jest to, co o tym urządzeniu mówi przeglądarka, i liczba
  zmian, które czekają na wysłanie. Zestawienie mówi też, gdy na dysku serwera brakuje pliku,
  o którym wie biblioteka. Liczby są tylko do czytania: nic stąd nie znika, a zdjęcia i nagrania
  zostają na serwerze także po odrzuceniu zapisku.

Wersja pokazowa:

- Bez sieci zachowuje się jak aplikacja bez serwera: historia wersji pokazuje to, co karta
  zdążyła zobaczyć, a „Miejsce na dysku” ma przykładowe liczby i mówi, że są przykładowe.

### Dla prowadzących serwer

- Wydanie nie dodaje nowych zdarzeń ani pól, więc powrót do wcześniejszego wydania jest bezpieczny.
  Zachowana historia leży w osobnej bazie przeglądarki (`skryba-historia`), obok kopii biblioteki
  i kolejki zmian, których to wydanie nie rusza; po takim powrocie zostaje tam nieużywana.
- Nowe wejście tylko do czytania, `GET /api/storage`, podaje liczby do „Miejsca na dysku”. Nie
  czyta treści dziennika, więc odpowiada od razu także przy dużej bibliotece. Plików zdjęć
  i nagrań szuka w zapiskach i w bieżącej treści tekstów; starszych wersji tekstów nie sprawdza.
- **Kopia biblioteki w repozytorium Git.** `pnpm run export:git --data <katalog danych> --repo
  <katalog w repozytorium> [--push]` robi eksport do plików Markdown i dopisuje wpis do historii
  repozytorium tylko wtedy, gdy coś się zmieniło, z datą i liczbą zmienionych plików w opisie.
  Zapisuje wyłącznie pliki eksportu (cudze pliki w tym samym repozytorium zostawia, a te, które
  wyklucza `.gitignore`, pomija i liczy), nie zakłada repozytorium, nie zna i nie zapisuje haseł
  ani kluczy, a wysyła (`git push`) tylko z `--push`. Odmawia repozytorium z kodem Skryby,
  repozytorium w połowie scalania i bez gałęzi. Kopia nie zastępuje kopii zapasowej katalogu
  danych: nie ma w niej zapisków, zdjęć, nagrań ani historii wersji. Jak uruchamiać ją co noc
  (przykład jednostek systemd), opisuje skill `skryba-deploy`; nic nie włącza się samo.

## 0.22.0 — 2026-12-24

Edytor: dzielenie, wycinanie i łączenie tekstów, drugi tekst obok do czytania, widok do czytania
z czytaniem na głos oraz ściąga Markdownu i skrótów.

### Nowe

Dzielenie i łączenie (menu tekstu „Więcej działań”):

- **„Podziel tekst w tym miejscu”.** To, co stoi przed kursorem, zostaje, a dalszy ciąg staje
  się osobnym tekstem: w książce nowym rozdziałem zaraz po tym, w tej samej części (notatka
  zostaje notatką, tekst odłożony odłożonym), w dzienniku wpisem z tą samą datą, godziną
  i miejscem, w teczce tekstem tego samego zbioru. Okno pokazuje, jak zaczyna się dalszy ciąg
  i ile słów zostaje po każdej stronie. Tytuł można wpisać własny; nagłówek stojący na początku
  dalszego ciągu staje się tytułem. Podział w środku listy albo bloku kodu zostawia obie części
  czytelne. Tekst za długi, żeby go zapisać, da się tak rozłożyć na części.
- **„Wytnij do Odłożonych” i „Wytnij do nowego tekstu”** pojawiają się, gdy w tekście jest
  zaznaczenie. Fragment znika z tekstu i staje się osobnym tekstem: w książce trafia do
  Odłożonych (zakładka „Odłożone”), poza książką do tego samego zbioru. Zdanie, z którego
  wycięto słowa, zrasta się bez podwójnych odstępów.
- **„Dołącz tekst…”** dopisuje na końcu otwartego tekstu treść innego tekstu z tego samego
  zbioru i odkłada tamten do kosza razem z jego historią (przywrócisz go w Ustawieniach → Kosz).
  Lista idzie tak, jak szukasz: w książce rozdziały według konspektu, potem notatki i odłożone;
  w dzienniku najpierw wpisy z tego samego dnia. Dłuższą listę zawęża pole nad nią, po tytule
  i początku treści. Tytuł dołączanego tekstu może zostać nagłówkiem nad jego treścią, a jego
  etykiety przechodzą na tekst, do którego trafił. Tekstu zapisanego równolegle na dwóch
  urządzeniach nie da się dołączyć, dopóki nie wybierzesz jego wersji.
- Każde z tych działań zostawia ślad w historii obu tekstów („Wydzielono z…”, „Dalszy ciąg
  przeniesiono do…”, „Wycięto fragment do…”, „Dołączono tekst…”), więc da się je cofnąć,
  przywracając wcześniejszą wersję. To, co dopisałeś tuż przed działaniem, zapisuje się najpierw
  zwykłą wersją. Wszystko działa też bez sieci: zmiany czekają w kolejce urządzenia.
- **Statystyki nie liczą przeniesionych słów jako napisanych.** Podział, wycięcie i dołączenie
  nie zmieniają dziennego wyniku ani serii: słowa tylko zmieniają tekst, w którym stoją.
  W historii taka wersja ma pochodzenie „przeniesienie”.

Czytanie:

- **Narzędzie „Obok”** otwiera przy edytorze drugi tekst, tylko do czytania: streszczenie tego
  tekstu, poprzedni albo następny rozdział (w dzienniku wcześniejszy albo późniejszy wpis),
  notatkę tej samej książki albo dowolny tekst znaleziony po tytule, także bez polskich znaków.
  Tekst jest złożony jak w pliku, z polską typografią. Na szerszym ekranie stoi obok edytora,
  na telefonie zakrywa ekran. Urządzenie pamięta, co stało obok którego tekstu; gdy tamten
  tekst trafi do kosza albo streszczenie zniknie, panel mówi o tym i daje wybrać coś innego.
- **„Widok do czytania”** w menu tekstu pokazuje sam tekst, złożony jak w pliku: z polską
  typografią, tytułem (wpis dziennika z datą, godziną i miejscem), bez narzędzi edytora.
  Krój, rozmiar pisma, szerokość kolumny i interlinia są z ustawień urządzenia. Widok pokazuje
  to, co jest w edytorze w chwili otwarcia, także jeszcze niezapisane.
- **„Czytaj na głos”** w widoku do czytania, gdy urządzenie ma polski głos: start, wstrzymanie
  i wznowienie (od słowa, na którym głos stanął, a gdy głos nie podaje słów — od początku
  czytanego fragmentu), zatrzymanie, tempo od 0,75× do 2×, a gdy głosów jest kilka — wybór
  głosu. Czytany akapit jest wyróżniony i przewija się na środek ekranu; czytanie zaczyna się
  od akapitu u góry ekranu. Znaczniki Markdownu nie są czytane, adres strony brzmi
  „odnośnik”. Czyta głos urządzenia i nic nie trafia do Claude ani na serwer; głos oznaczony
  „przez internet” może wysyłać czytany tekst swojemu dostawcy i pasek mówi o tym wprost.
  Tempo i głos zostają na urządzeniu. Bez syntezy mowy albo bez polskiego głosu w miejscu
  przycisku stoi jedno zdanie wyjaśnienia.

Pomoc:

- **„Ściąga Markdownu i skróty”** w menu tekstu i w Ustawieniach → Pisanie. Pierwsza zakładka
  pokazuje znaki, które Skryba rozumie (akapit i nowy wiersz, nagłówek, kursywa i pogrubienie,
  cytat, listy, przerwa między scenami, kod): co wpisać, co z tego wychodzi i co robi z tym
  składanie do pliku. Druga to skróty klawiszowe, które naprawdę działają, zapisane tak, jak
  wyglądają na Twojej klawiaturze (⌘ na komputerach Apple, Ctrl na pozostałych). Telefon nie
  udaje, że ma klawiaturę: lista skrótów pokazuje się tam dopiero na życzenie.

### Dla prowadzących serwer

- Wersja tekstu może mieć nowe pochodzenie `move` (pole `origin` w `work.created`
  i `work.revised`): tak zapisuje się podział, wycięcie i dołączenie. Nowych typów zdarzeń ani
  pól nie ma. Urządzenia pobiorą po aktualizacji świeżą kopię biblioteki, żeby ślad pisania
  nie liczył przeniesień policzonych jeszcze przez starszą aplikację.
- Powrót do wcześniejszego wydania po tym, jak ktoś dzielił albo łączył teksty: dziennik odtwarza się
  poprawnie i żaden tekst nie ginie, ale statystyki starszego wydania policzą przeniesione
  słowa jako napisane w dniu przeniesienia. Zmiany z pochodzeniem `move`, które czekają jeszcze
  w kolejkach urządzeń, starszy serwer odrzuci („Nieznane pochodzenie wersji.”): ich treść
  wróci wtedy jako zapiski w Zebranych, a tekst na serwerze zostanie taki, jaki był. Tekst
  odłożony do kosza przy dołączaniu przywraca się w Ustawieniach → Kosz.
- Czytanie na głos, „Obok”, widok do czytania i ściąga działają w przeglądarce: serwer nic
  o nich nie wie, a Claude nie dostaje żadnego nowego wywołania. Notka o prywatności
  w Ustawieniach → O projekcie ma nowy wiersz o czytaniu na głos.

## 0.21.0 — 2026-12-24

Claude jako rozmówca i pomocnik przy porządkach: po odpowiedzi można dopytać, odpowiedź zachować
jako notatkę, a o tytuł, streszczenie i etykiety poprosić jednym przyciskiem. Twojego tekstu Claude
dalej nie pisze i nie zmienia: odpowiada, wskazuje i proponuje, a o wszystkim decydujesz Ty.

### Nowe

Zapytaj o tekst:

- **Dopytanie.** Pod odpowiedzią możesz pytać dalej. Claude dostaje wtedy tekst w obecnej postaci
  i wcześniejsze pytania z odpowiedziami, więc wystarcza krótkie „a w drugiej scenie?”. Rozmowa trwa,
  dopóki tekst jest otwarty: zostaje po zamknięciu panelu, a gdy odpowiedź przyjdzie przy zamkniętym,
  mówi o tym komunikat. „Nowa rozmowa” zaczyna od zera; poprzednią można jeszcze przywrócić.
- Gdy zmienisz tekst między pytaniami, panel o tym mówi, a Claude trzyma się tego, co jest w tekście
  teraz. Z bardzo długiej rozmowy idzie do Claude tylko jej koniec; panel pokazuje, od którego miejsca.
- **„Zachowaj jako notatkę”** pod każdą odpowiedzią zakłada z niej nowy tekst. Przy rozdziale książki
  notatka staje wśród notatek tej książki, przy tekście z teczki w tej samej teczce, a przy wpisie
  dziennika wybierasz teczkę albo książkę, albo zakładasz nową teczkę. Tytułem jest Twoje pytanie,
  a pierwszy wiersz mówi, że to odpowiedź Claude, z którego dnia i o który tekst pytano. Tych słów
  statystyki nie liczą jako Twojego pisania, a historia tekstu podpisuje je „odpowiedź Claude”.
  Po zachowaniu przycisk prowadzi do notatki, więc ta sama odpowiedź nie trafi do biblioteki dwa razy.

Pytanie do całej biblioteki:

- **Rozmowa zamiast jednego pytania.** Pod odpowiedzią jest pole dopytania. Każde dopytanie ma własne
  szukanie: Claude najpierw układa do niego słowa, znając rozmowę (więc „a w drugim rozdziale?”
  wystarczy), a potem odpowiada z fragmentów znalezionych teraz i z tych, na które wskazała
  poprzednia odpowiedź. Cała biblioteka nadal nigdzie nie idzie.
- Rozmowa zostaje po otwarciu źródła i powrocie do wyszukiwania. Pytanie wpisane w pole szukania
  zaczyna nową, a poprzednią da się przywrócić, tak samo jak rozmowę zamkniętą przyciskiem.
  Po przeładowaniu strony rozmowy już nie ma: to, do czego chcesz wrócić, zachowaj jako notatkę.
- **Odpowiedź z biblioteki jako notatka** ma pod spodem źródła: tytuły tekstów, ich zbiory i cytaty,
  które zgadzają się z tekstem słowo w słowo. Wybierasz teczkę albo książkę, w której ma leżeć.
  Gdy taka notatka trafi później między fragmenty kolejnego pytania, Claude wie, że to jego
  wcześniejsza odpowiedź, a nie Twoje słowa; lista źródeł też tak ją oznacza.

Szczegóły tekstu:

- **„Zaproponuj”**: Claude czyta tekst i proponuje tytuł, streszczenie w dwóch albo trzech zdaniach
  i do pięciu etykiet, najpierw spośród tych, których już używasz (nowe są oznaczone). Propozycje
  stają przy polach, każda z własnym przyciskiem. Pole, w którym coś już jest, zmienia się dopiero
  po „Zastąp obecne” i da się to cofnąć; etykiety są tylko dopisywane. Do tekstu trafia wyłącznie
  to, co wybierzesz i zapiszesz.
- Okno ma teraz także pole „Tytuł”.
- W Ustawieniach → Claude jest nowa grupa zadań „Opis tekstu”: do propozycji można wybrać inny model
  i inną głębokość rozumowania niż do reszty.

Wersja pokazowa:

- Dopytania, zachowywanie odpowiedzi i propozycję opisu można wypróbować na przykładowych tekstach.
  Odpowiedzi są przygotowane z góry.

### Zmienione

- **Co trafia do Claude.** Dopytanie niesie wcześniejsze pytania i odpowiedzi z tej samej rozmowy,
  a w pytaniu do biblioteki także fragmenty, na które wskazała poprzednia odpowiedź. Propozycja opisu
  wysyła otwarty tekst z jego tytułem i etykietami oraz nazwy etykiet używanych w bibliotece.
  Opisuje to Ustawienia → O projekcie → Prywatność.
- Tytuł, streszczenie i etykiety w „Szczegółach tekstu” pokazują zmianę z innego urządzenia, dopóki
  ich nie ruszysz, a zapisują się tylko te pola, w których naprawdę coś zmienisz.
- Aplikacja nie przeładowuje się sama po pobraniu nowej wersji, gdy czekasz na odpowiedź Claude,
  masz przy tekście otwartą rozmowę albo rozmowę w otwartym oknie wyszukiwania.
- Etykiety do dodania jednym naciśnięciem w „Szczegółach tekstu” są na telefonie wyższe: łatwiej
  w nie trafić palcem.
- Ostrzeżenie o miesięcznym progu wydatków (0.20.0) stoi także przy „Zaproponuj” w „Szczegółach
  tekstu” i nad polem pytania przez całą rozmowę o tekście.

### Dla prowadzących serwer

- Wydanie nie dodaje nowych typów zdarzeń ani pól. Notatka z odpowiedzi to zwykłe `work.created`
  z pochodzeniem `ai`, które dziennik zna od dawna; nowe jest to, że słowa tak założonego tekstu nie
  wchodzą do śladu pisania. Urządzenia pobierają po aktualizacji świeżą migawkę, raz. Powrót do
  poprzedniej wersji jest bezpieczny: notatki zostają zwykłymi tekstami, a starsza wersja policzy
  ich słowa w statystykach jako „Poprawki Claude”.
- Wybór modelu ma nową grupę zadań `describe` („Opis tekstu”). Serwer sprzed tego wydania odrzuci
  zmianę ustawień Claude, która ją wymienia: wybór dla tej grupy albo przejście na „osobno dla zadań”
  przy ustawionym wspólnym modelu, zrobione w nowszej aplikacji. Taką zmianę zapisaną już w dzienniku
  odtworzy bez błędu, pomijając nieznaną grupę. Po cofnięciu serwera przeładuj aplikację na urządzeniach.
- Nowe wejście `POST /api/ai/describe`. `POST /api/ai/ask` i `POST /api/ai/library` przyjmują
  wcześniejszą część rozmowy (`history`) i oddają, ile z niej uwzględniły (`earlier`). Starszy serwer
  pomija `history` i odpowiada bez rozmowy, a aplikacja mówi o tym pod odpowiedzią; na propozycję
  opisu odpowiada, że nie ma takiego adresu, i okno szczegółów mówi wtedy, że serwer działa
  w starszej wersji.
- Zużycie: propozycja opisu zapisuje się jako `ai.used` z rodzajem „opis”, dopytania pod
  dotychczasowymi rodzajami („pytanie”, „biblioteka”). Dopytanie kosztuje więcej niż pierwsze
  pytanie, bo niesie rozmowę: najwyżej 10 ostatnich wymian i 40 000 znaków przy pytaniu o tekst,
  6 wymian i 12 000 znaków przy pytaniu do biblioteki. Pytanie do biblioteki to nadal dwa wywołania.

## 0.20.0 — 2026-12-24

Statystyki i cele: tydzień i miesiąc obok dnia, dni wolne, limit długości tekstu, próg wydatków
na Claude, zmierzony czas pisania, podsumowanie roku, pliki dla arkusza i przypomnienie w kalendarzu.

### Nowe

Cele:

- **Cel tygodniowy i miesięczny** obok dziennego, każdy osobno i każdy do wyłączenia (Ustawienia →
  Pisanie → Cele). Tydzień liczy się od poniedziałku do niedzieli, miesiąc kalendarzowo, a dni
  w czasie urządzenia. Postęp widać na stronie Dziś i w statystykach; cel, którego nie ma, nie
  zajmuje miejsca.
- **Dni wolne.** Dni tygodnia, w które nie planujesz pisać. Dzień wolny bez pisania nie przerywa
  serii i nie liczy się do dziennego celu, a to, co wtedy napiszesz, liczy się jak zwykle. Strona
  Dziś mówi wprost, że dziś jest dzień wolny. Bez dni wolnych serie liczą się dokładnie jak dotąd.
- **Limit długości tekstu** w „Szczegółach tekstu”: liczba słów, znaków ze spacjami albo stron
  znormalizowanych (1800 znaków). Stopka edytora pokazuje, ile zostało, a po przekroczeniu mówi
  o tym słowami, nie samym kolorem. Limit niczego nie blokuje: pisać i zapisywać można dalej.

Claude:

- **Miesięczny próg wydatków** w dolarach (Ustawienia → Claude i dyktowanie). Gdy koszt zapisany
  w tym miesiącu dojdzie do 80% i do 100% progu, mówią o tym statystyki Claude, ustawienia przy
  samym progu i narzędzia Claude przed wysłaniem zapytania, także pytanie do biblioteki. To
  ostrzeżenie, nie blokada: nic nie jest odrzucane. Komunikat pada raz na próg, miesiąc
  i urządzenie, a nie przy każdym zapytaniu.

Statystyki:

- **Czas pisania.** Edytor mierzy czas, w którym naprawdę piszesz w tekście: liczą się odstępy
  między kolejnymi zmianami, a przerwa dłuższa niż minuta nie. Statystyki pokazują czas dzień
  po dniu i razem oraz słowa na godzinę pisania. Czas niosą tylko wersje pisane w edytorze:
  import, zapiski i poprawki Claude go nie mają. Wcześniejsza historia czasu nie ma, więc
  statystyki mówią, od którego dnia jest liczony, zamiast pokazywać zera.
- **Podsumowanie roku** dla każdego roku, w którym coś powstało: napisane słowa, dni pisania,
  najdłuższa seria w tym roku, najlepszy dzień i miesiąc, dzień tygodnia i godzina z największą
  liczbą słów, nowe teksty, złapane zapiski, zbiory z największą liczbą słów i wykres miesiąc
  po miesiącu. Otwiera się z listy lat w statystykach; rok, który trwa, sięga dzisiaj.
- **Pliki dla arkusza (CSV).** Na dole statystyk pisania: plik z wierszem na każdy dzień
  wybranego zakresu, dla wybranego zbioru i urządzenia (data, słowa razem i według źródła, liczba
  zapisów, czas pisania w minutach tam, gdzie był mierzony). Na dole statystyk Claude: zużycie
  dzień po dniu według rodzaju pomocy i modelu (zapytania, tokeny, koszt w dolarach). Pliki mają
  średniki między komórkami, przecinek w ułamkach i znacznik UTF-8, czyli to, czego oczekuje arkusz
  z polskimi ustawieniami. Tekst, który arkusz mógłby wziąć za formułę, zostaje tekstem.

Przypomnienie:

- **Przypomnienie o pisaniu w kalendarzu.** Skryba nie wysyła powiadomień. W Ustawieniach →
  Pisanie → Cele wybierasz godzinę i pobierasz plik kalendarza (.ics): po otwarciu go w telefonie
  albo na komputerze kalendarz przypomina o tej godzinie w każdy dzień, który nie jest dniem
  wolnym. Po zmianie godziny albo dni wolnych pobierz plik jeszcze raz. Plik niesie stały
  identyfikator przypomnienia, po którym kalendarz może podmienić poprzednie zamiast dodać drugie;
  jeśli Twój kalendarz tego nie robi, stare usuń ręcznie. Godzina zostaje na urządzeniu.

Wersja pokazowa:

- Przykładowa biblioteka ma cele na dzień, tydzień i miesiąc, wolną niedzielę, próg wydatków,
  tekst z limitem jednej strony i zmierzony czas pisania z ostatnich tygodni.

### Dla prowadzących serwer

- Nowe pola opcjonalne w istniejących zdarzeniach, bez nowych typów: `weeklyGoal`, `monthlyGoal`,
  `freeDays` i `aiBudget` w `prefs.set`, `limit` w `work.updated`, `seconds` w `work.revised`.
  Zdarzenia bez tych pól znaczą to samo co dotąd.
- Sprawdzone na kodzie 0.15.3 i 0.17.0: starszy serwer przyjmuje zdarzenia z nowymi polami (jego
  `validate` ich nie odrzuca) i zapisuje je w dzienniku w całości, a składając stan, pomija to,
  czego nie zna. Powrót do starszej wersji niczego więc nie psuje i niczego nie gubi: starsza
  aplikacja nie pokazuje celów tygodnia i miesiąca, dni wolnych, limitu, progu ani czasu pisania,
  a po ponownym przejściu na 0.20.0 wszystko wraca z dziennika, także czas z wersji, które
  urządzenia z nowszą aplikacją zapisały w międzyczasie.
- Czas pisania (`seconds`) to pełne sekundy od poprzedniego zapisu z tego samego widoku edytora,
  od 0 do 86 400. Serwer odrzuca tylko wartość, która sama jest zła, i dolicza czas wyłącznie
  wersjom o pochodzeniu `editor`.
- Próg wydatków jest ostrzeżeniem w aplikacji: serwer niczego nie odmawia i nie wstrzymuje żadnego
  wywołania Claude.
- Urządzenia pobierają po aktualizacji świeżą migawkę biblioteki, bo ślad pisania niesie nową
  wartość liczoną z historii.
- Pliki CSV i plik kalendarza powstają w przeglądarce; serwer w tym nie uczestniczy.

## 0.19.0 — 2026-12-24

Skryba w systemowym „Udostępnij” i skróty pod jej ikoną.

### Nowe

- **Wejście z innych aplikacji.** Skryba zainstalowana na Androidzie, a na komputerze z Chrome
  albo Edge (o ile system na to pozwala), staje w systemowym „Udostępnij”: zaznaczony tekst albo
  adres strony otwiera okno nowego zapisku z tą treścią (tytuł, tekst i adres w osobnych
  akapitach, bez powtórzeń). Zapisek powstaje dopiero po „Zapisz w Zebranych”, więc sam
  odnośnik, nawet podsunięty przez cudzą stronę, niczego w bibliotece nie zapisuje. Treść trafia
  do szkicu zapisku na urządzeniu: staje pod tym, co już w nim czekało, i przeżywa zamknięcie
  aplikacji. Wchodzi tyle, ile mieści zapisek (dwa miliony znaków); z dłuższej zostaje początek
  razem z tytułem i adresem strony, a aplikacja mówi o tym komunikatem.
- **Skróty pod ikoną** zainstalowanej aplikacji (przytrzymanie ikony na Androidzie, prawy
  przycisk na komputerze): „Nowy zapisek”, „Zebrane” i „Szukaj”.
- iPhone nie daje stronom ani jednego, ani drugiego: tam zostaje ikona na ekranie i przycisk
  nowego zapisku w aplikacji. Mówi o tym wiersz „Wejście z innych aplikacji” w Ustawieniach →
  To urządzenie.

### Poprawione

- **Ustawienia urządzenia wracają po ponownym otwarciu aplikacji**: paleta, krój i rozmiar pisma,
  szerokość i interlinia tekstu, sprawdzanie pisowni i polska typografia. Dotąd aplikacja przy
  każdym starcie wracała do ustawień domyślnych, choć wybór leżał zapisany na urządzeniu,
  a pierwsza zmiana któregoś ustawienia zapisywała wtedy pozostałe jako domyślne.
- Szkic nowego zapisku, którego pamięć przeglądarki nie przyjęła (pełna albo wyłączona), zostaje
  do zamknięcia strony: dotąd znikał już przy zamknięciu okna zapisku.
- Nagranie podyktowane do tekstu, które zostało w Zebranych (autor wyszedł z tekstu, zanim
  przyszła przepisana treść), mówi na karcie, do którego tekstu je dyktowano, a „Dopisz do
  tekstu” podsuwa ten tekst pierwszy. Dotąd taki zapisek nie miał żadnej podpowiedzi, bo serwer
  nie proponuje mu zbioru.
- Tekst otwierany z wyników wyszukiwania albo ze źródła odpowiedzi tuż po wpisaniu pytania
  czasem się nie otwierał: zapis pytania w adresie strony, spóźniony o ułamek sekundy, cofał
  ją do okna wyszukiwania. Zdarzało się to rzadko, głównie na wolnym albo zajętym urządzeniu.
- Nagranie podyktowane do tekstu staje w wierszu, w którym autor postawił kursor, także po
  myślniku otwierającym kwestię dialogu, w zagnieżdżonej liście, w punkcie z polem wyboru
  oraz w liście albo nagłówku wewnątrz cytatu: dotąd w tych miejscach szło do osobnego akapitu.
  Między pustą parą cudzysłowów (prostych albo »«) nie dostaje już odstępów.
- Wersja z nagraniem, której biblioteka nie przyjęła (na przykład tekst przekroczył dozwoloną
  długość): wstawka schodzi z tekstu, a zapisek zostaje w Zebranych. Dotąd wstawka zostawała,
  a następny zapis autora dostawał opis „z nagrania”.
- Komunikat o nagraniach, które po wczytaniu innej wersji tekstu zostały w Zebranych, mówi
  o jednym albo o kilku, zależnie od tego, ile ich było.
- Okno działania na kilku zaznaczonych zapiskach zamyka się z komunikatem także wtedy, gdy
  ostatni z nich odłożono albo odrzucono na innym urządzeniu i Zebrane zostają puste. Dotąd
  znikało wtedy bez słowa.

### Dla prowadzących serwer

- Bez nowych zdarzeń i pól, a serwer się nie zmienia: powrót do 0.18.0 jest bezpieczny.
- Zmienia się manifest aplikacji (`share_target`, `shortcuts`). Zainstalowana aplikacja odświeża
  go sama, na Androidzie zwykle w ciągu kilku dni; do tego czasu „Udostępnij” jej nie pokazuje.
- Udostępnienie otwiera aplikację pod adresem `/?tytul=…&tresc=…&adres=…`, a skrót nowego
  zapisku pod `/?zapisek=nowy`. To zwykłe otwarcie strony: pośrednik z logowaniem przed
  serwerem musi po zalogowaniu wrócić pod ten sam adres razem z zapytaniem, inaczej treść
  przepadnie po drodze. Aplikacja zdejmuje te pola z adresu, gdy tylko je odbierze.
- Dopóki stronę podaje service worker zainstalowanej aplikacji, adres z udostępnioną treścią
  nie wychodzi z urządzenia. Gdy go nie ma (pierwsze otwarcie, wyczyszczone dane strony),
  adres idzie do pośrednika i serwera jak każdy inny i może trafić do ich dzienników, a bardzo
  długi zostanie odrzucony: serwer Node przyjmuje domyślnie 16 KiB nagłówków żądania razem
  z adresem.
- Na Androidzie udostępnienie do Skryby, która jest już otwarta, otwiera ją od nowa, tak jak
  odświeżenie strony: tekst w edytorze i szkic zapisku są wtedy zapisane, ale trwające nagranie
  albo niezapisana seria zdjęć przepada.

## 0.18.0 — 2026-12-24

Zebrane: dopisek w wybranym miejscu tekstu, kilka zapisków naraz i dyktowanie wprost do otwartego
tekstu.

### Nowe

Zebrane:

- **„Dopisz do tekstu” pyta, gdzie.** Dopisek staje na końcu tekstu, na jego początku albo pod
  wybranym nagłówkiem: po naciśnięciu tekstu rozwijają się jego nagłówki, a dopisek trafia na
  koniec tego, co pod nagłówkiem stoi, razem z podrozdziałami. Wybór miejsca zostaje na urządzeniu
  do następnego razu. Po dopisaniu edytor otwiera się na dopisku, a nie tam, gdzie ostatnio
  skończyłeś pisać. Wpisy dziennika bez tytułu mają na liście tekstów datę, żeby dało się je
  rozróżnić.
- **Zaznaczanie zapisków.** „Zaznacz” w nagłówku Zebranych (gdy zapisków jest więcej niż jeden)
  dodaje pola wyboru i pasek działań: jeden nowy tekst z zaznaczonych, dopisanie ich razem do
  istniejącego tekstu albo odrzucenie. Treści łączą się w kolejności łapania, każda osobnym
  akapitem, razem z poprawkami wpisanymi przed chwilą na kartach; kartki z jednej sesji zdjęć
  zostają w kolejności, w jakiej je zrobiono. Wszystkie zapiski są odkładane do tego samego
  tekstu, więc ich zdjęcia i nagrania zostają jego oryginałem (panel „Źródło”). Odrzucenie kilku
  naraz cofa jedno „Cofnij”. Zapisek bez treści albo jeszcze przepisywany wstrzymuje odkładanie,
  a pasek mówi o tym wprost. Okno czyta zapiski na bieżąco: propozycja zbioru, która doszła po
  jego otwarciu, wypełnia formularz, zapisek odłożony albo odrzucony w tym czasie na innym
  urządzeniu wypada z okna, a przepisywany ponownie chowa formularz do końca przepisywania.

Edytor:

- **„Dyktuj do tekstu”** w menu tekstu, gdy serwer przepisuje nagrania. Nagrywasz, a przepisana
  treść staje tam, gdzie był kursor: w środku zdania jako jego dalszy ciąg, w pustym wierszu
  jako osobny akapit, a w wierszu z samym znakiem listy, nagłówka albo cytatu jako jego treść.
  Czekając, możesz pisać dalej; miejsce przesuwa się razem z tekstem. Wstawka jest osobną wersją
  w historii („Wstawiono nagranie”) i osobnym krokiem „cofnij”, w statystykach liczy się jako
  słowa z zapisków, a nagranie zostaje przy tekście jako oryginał. Gdy wyjdziesz z tekstu, zanim
  treść wróci, przepisanie się nie uda albo wersja z innego urządzenia wymieni fragment, w którym
  miało stanąć nagranie, czeka ono w Zebranych jak każdy zapisek.

### Poprawione

- Gdy tekst z zapisku już powstał, a samego zapisku biblioteka na urządzeniu nie pozwoliła
  odłożyć, aplikacja otwiera ten tekst i mówi, że zapisek został w Zebranych. Dotąd zostawała
  w formularzu, a drugie naciśnięcie robiło drugi taki sam tekst albo dopisywało tę samą treść
  jeszcze raz.
- Po „Dopisz do tekstu” adres tekstu nie trzyma już miejsca dopisku: odświeżenie strony
  i „wstecz” otwierają tekst tam, gdzie ostatnio w nim byłeś, a nie na dawnym dopisku.
- Nagłówek zapisany z zamykającymi krzyżykami (`# Tytuł #`) ma na liście miejsc dopisku samą
  nazwę.

### Dla prowadzących serwer

- Jedno nowe pole opcjonalne: `capture.added` niesie `into`, czyli tekst, do którego podyktowano
  nagranie. Nowych zdarzeń nie ma. Starszy serwer przyjmuje takie zdarzenie i pomija pole, więc
  powrót do 0.17.0 jest bezpieczny (dyktowane nagrania dostaną wtedy propozycję zbioru jak
  każde inne). Każde urządzenie pobiera przy pierwszym połączeniu po aktualizacji świeżą kopię
  biblioteki z serwera: starsza aplikacja nie zapisywała tego pola w swojej kopii. Zmiany, które
  czekają na urządzeniu na wysłanie, zostają w kolejce.
- Dyktowanie do tekstu jest dla serwera zapiskiem z nagraniem: przepisanie i uporządkowanie
  zapisu przez Claude, jak zawsze z zapisem zużycia (`ai.used`). Dzięki `into` serwer nie pyta
  Claude o zbiór i tytuł dla takiego nagrania, a jego odłożenie do tekstu nie trafia do
  przykładów decyzji autora, z których Claude uczy się odkładania. Datę i godzinę z pliku
  nagrania serwer proponuje dalej. Notka o prywatności w Ustawieniach → O projekcie mówi
  o dyktowaniu.

## 0.17.0 — 2026-12-24

Sześć mniejszych rzeczy, do których podstawa już była: szukanie po etapie pracy i etykietach,
ponowne przepisanie kartki, przestawianie fiszek i liczenie stylu bez Claude.

### Nowe

Szukanie i listy:

- **Etap pracy i miejsce w książce w zapytaniach.** `etap:szkic` pokazuje teksty na tym etapie
  (pomysł, szkic, redakcja, gotowe albo brak), `rola:notatka` teksty o tym miejscu w książce
  (rękopis, notatka albo odłożone). Wystarcza początek nazwy, a minus przed zapisem wyklucza:
  `-etap:gotowe`. Sam taki zapis, bez żadnego słowa, też jest pytaniem: „wszystkie szkice”.
  Gdy po dwukropku stoi coś, co nie jest nazwą etapu ani miejsca („rola:ojca”), oba słowa są
  szukane zwyczajnie; przecinek albo kropka zaraz po nazwie nie przeszkadza.
- **Etykieta w cudzysłowie** oznacza całą nazwę: `#"biała noc"` znajduje etykietę ze spacją,
  a `#"sen"` nie ściąga „sennika”. Zapis bez cudzysłowu działa jak dotąd, po początku nazwy.
- **Przegląd etykiet.** Puste okno wyszukiwania pokazuje etykiety, których używasz, z liczbą
  tekstów przy każdej; naciśnięcie pokazuje te teksty. W szczegółach tekstu pod polem etykiet
  stoją etykiety z biblioteki, których ten tekst jeszcze nie ma, do dodania jednym naciśnięciem.
  Etykiety różniące się tylko wielkością liter albo polskimi znakami („Sen” i „sen”) stoją
  w przeglądzie jako jedna, bo wyszukiwarka i tak znajduje je razem.
- **Filtr w dzienniku i w teczce szuka tak jak wyszukiwarka.** Zna odmianę („rzeki” znajduje
  „rzekę”), niedokończone słowo dopasowuje do początku, przyjmuje `#etykieta`, `etap:` i daty,
  a gdy wpisanego słowa nie ma w bibliotece, pokazuje podobne i mówi o tym wprost. Kolejność
  listy zostaje taka sama. Samo wykluczenie (`-cisza`) pokazuje teksty bez tego słowa, a pierwsza
  litera, która niczego jeszcze nie znajduje, nie opróżnia listy. Dotąd filtr szukał dowolnego
  ciągu liter; kawałek ze środka słowa już nie wystarcza.

Zebrane:

- **„Przepisz ponownie”** na gotowym zapisku ze zdjęciem albo nagraniem, na przykład po zmianie
  modelu w ustawieniach albo gdy kartka wyszła słabo. Przed wysłaniem aplikacja pyta i mówi, ile
  kartek pójdzie do Claude. Nowa treść staje pod obecną, razem z Twoimi poprawkami, więc nic nie
  znika: zostawiasz lepszą, a drugą usuwasz. Wynik taki sam jak poprzednio niczego nie zmienia.
  Seria zdjęć, którą Claude podzielił już na wpisy, nie dzieli się drugi raz: dalsze wpisy
  zostają, jak były, także te już odłożone do tekstów. Przycisk jest tylko tam, gdzie serwer
  ma czym przepisać: zdjęcie potrzebuje Claude, nagranie usługi przepisującej nagrania.

Książka:

- **Fiszki dają się przestawiać.** Uchwyt w rogu fiszki działa myszą, palcem i z klawiatury
  (Spacja podnosi, strzałki przenoszą, Spacja upuszcza, Escape odkłada na miejsce). Kolejność
  jest ta sama co w konspekcie, a naciśnięcie fiszki dalej otwiera rozdział.

Edytor:

- **Narzędzie „Styl”** liczy tekst na urządzeniu, bez Claude i bez sieci, więc działa też bez
  połączenia i niczego nie kosztuje. Pokazuje długość zdań (średnią, medianę, rozkład i pięć
  najdłuższych), powtórzenia tego samego słowa w pobliżu (w odstępie 15, 30 albo 60 słów)
  i najczęstsze słowa. Odmiany jednego słowa liczą się razem, ale słowa różniące się tylko
  polskim znakiem („sąd” i „sad”, „łaska” i „laska”) są osobne; słowa pomocnicze, imiona i nazwy
  nie liczą się wcale, a nagłówki, kod i tabele są pomijane. Naciśnięcie pozycji prowadzi do
  miejsca w tekście i wyróżnia wszystkie wystąpienia; kolejne naciśnięcie idzie do następnego.
  Na telefonie panel ustępuje wtedy tekstowi, a po powrocie pamięta ostatnio wskazane miejsce
  i odstęp. Wybrany odstęp zostaje na urządzeniu także dla następnych tekstów.
  To miejsca do obejrzenia, a nie błędy: narzędzie niczego w tekście nie zmienia.

Wersja pokazowa:

- Przykładowe teksty mają etykiety, żeby przegląd etykiet i filtry było na czym wypróbować.

### Dla prowadzących serwer

- Wydanie nie dodaje nowych zdarzeń ani pól, więc powrót do 0.16.0 jest bezpieczny.
- „Przepisz ponownie” korzysta z tego samego wejścia co „Spróbuj ponownie” po nieudanym
  przepisaniu i tak samo zapisuje zużycie (`ai.used`). Serwer nie dokłada już drugi raz zapisków
  z serii zdjęć, która ma wydzielone wpisy; serwer 0.16.0 by je dołożył, gdyby urządzenie
  z nowszą wersją aplikacji zdążyło o to poprosić po cofnięciu wydania.
- Prośba o ponowne przepisanie zapisku, przy którym serwer jeszcze pracuje (treść już jest,
  propozycja zbioru w drodze), nie przepada: przepisywanie rusza zaraz po niej. Zapisek od razu
  dostaje stan „przepisuję”, także gdy czeka w kolejce, więc prośba przeżywa restart serwera.

## 0.16.0 — 2026-12-23

Cztery rzeczy, których w warsztacie brakowało najbardziej: pliki w obie strony, oryginał obok
przepisanego tekstu, podstawy edytora i składanie do pliku czegoś więcej niż książki.

### Nowe

Pliki:

- **Kopia biblioteki jednym przyciskiem.** Ustawienia → Biblioteka → „Pobierz bibliotekę” zapisuje
  wszystkie teksty jako pliki Markdown w jednym archiwum zip: katalog na każdy zbiór, zapiski
  czekające w Zebranych i spis zbiorów z ich ustawieniami i kolejnością rozdziałów taką, jaką
  widać w konspekcie. Archiwum powstaje na urządzeniu, więc działa też bez sieci, i zawiera także
  akapit, którego otwarty edytor jeszcze nie zapisał. Nie ma w nim tekstów z kosza, historii
  wersji, zdjęć ani nagrań: te zostają na serwerze.
- **„Wgraj pliki”** w Ustawieniach → Biblioteka i w menu każdego zbioru. Przyjmuje pliki .md, .txt
  i .docx oraz archiwa zip, także kopię pobraną ze Skryby. Zanim cokolwiek trafi do biblioteki,
  pokazuje listę: nowe teksty, pliki, których treść już w bibliotece jest (te pomija), i pliki ze
  Skryby o innej treści niż tekst, który masz. Taki plik wchodzi tylko po zaznaczeniu i staje się
  nową wersją swojego tekstu; dotychczasowa zostaje w historii. Plik pominięty, bo taka treść już
  jest, też można zaznaczyć: wchodzi wtedy jako osobny tekst. Wgrywanie niczego nie zastępuje
  i niczego nie usuwa.
- Kopia wgrana do pustej biblioteki odtwarza zbiory z ich rodzajem i ustawieniami (także puste),
  konspekt książek z częściami, etykiety, etapy pracy, streszczenia, daty, godziny, miejsca
  i zapiski w Zebranych razem z chwilą, w której zostały złapane. Teksty wchodzą w kolejności,
  w jakiej powstawały, ale chwilą ich powstania i ostatniej zmiany staje się chwila wgrania.
  Ta sama kopia wgrana drugi raz niczego nie dubluje, także gdy pierwsze wgrywanie zostało
  przerwane; dwa teksty o tej samej treści wracają oba.
- Z dokumentów Worda przechodzą nagłówki, pogrubienie, kursywa, listy (numerowane zostają
  numerowane), cytaty, przerwy między scenami i odstępy zrobione pustym akapitem. Dokument ze
  śledzeniem zmian wchodzi w postaci po zmianach. Tytuł dokumentu zostaje tytułem tekstu,
  a rozdziały pod nim schodzą o poziom niżej. Przypisów i obrazów Skryba nie przenosi, a tabela
  wchodzi jako zwykłe akapity: lista mówi o tym przy pliku, zanim cokolwiek trafi do biblioteki.
- Starsze pliki tekstowe z Windows są czytane z polskimi literami, a lista mówi przy pliku, że tak
  go odczytała; plik w UTF-8 z kilkoma zepsutymi znakami zostaje plikiem w UTF-8 i też jest
  oznaczony. Nazwy plików w archiwach ze starszych programów zachowują polskie litery. Data
  na początku nazwy pliku (`2024-05-12 Wieczór.md`, `12.05.2024 Wieczór.md`, `12 maja 2024.md`)
  staje się datą wpisu, a wpis dziennika bez daty może dostać datę pliku.
- Duże wgrywanie pokazuje postęp, daje się przerwać i wznowić. Bez połączenia z serwerem zatrzymuje
  się po kilkuset plikach i czeka w oknie, zamiast zapychać urządzenie. Jedna lista mieści 2000
  nowych plików; pliki, które biblioteka już ma, nie liczą się do tej liczby, więc większą kopię
  wgrywa się w kilku podejściach, wybierając za każdym razem te same pliki.
- **Jeden tekst jako plik.** Menu tekstu → „Pobierz jako plik”: EPUB, Word, PDF z okna drukowania,
  HTML albo Markdown. Wpis dziennika ma w pliku nad sobą datę, a pod nią godzinę i miejsce.
  Markdown to treść tekstu znak w znak, bez poprawek typograficznych.

Oryginał obok tekstu:

- **Panel „Źródło”** przy tekście, który powstał ze zdjęcia kartki albo z nagrania. Pokazuje kartki
  albo odtwarzacz, liczy miejsca, które przepisujący oznaczył jako niepewne (`[?]`,
  `[nieczytelne]`), i prowadzi po nich strzałkami. Na komputerze i na tablecie trzymanym poziomo
  stoi obok tekstu, żeby dało się je porównywać; na telefonie zajmuje ekran i po skoku do miejsca
  odsłania tekst. Narzędzie widać tylko przy tekstach, które mają oryginał.
- Kartki i nagrania leżą na serwerze. Gdy nie da się ich wczytać, panel i karta zapisku mówią
  o tym i dają spróbować ponownie, zamiast pokazywać pustą ramkę.

Edytor:

- **Stopka liczy znaki i strony znormalizowane** (1800 znaków ze spacjami), a przy zaznaczeniu
  podaje słowa i znaki samego zaznaczenia.
- **Pasek formatowania i skróty:** pogrubienie (Ctrl/⌘B), kursywa (Ctrl/⌘I), nagłówek, cytat, lista,
  przerwa między scenami, cofnij i ponów. Pogrubienie i kursywę widać w tekście od razu.
  Wyróżnienie zaznaczenia, które obejmuje kilka akapitów, dostaje każdy akapit z osobna, a drugie
  naciśnięcie je zdejmuje. Na wąskim ekranie pasek chowa się pod przyciskiem obok narzędzi.
- **Polska typografia przy pisaniu:** znak `"` staje się „ albo ”, trzy kropki wielokropkiem, dwa
  łączniki półpauzą, trzy pauzą, a łącznik między spacjami myślnikiem. Backspace zaraz po zamianie
  przywraca to, co było wpisane. Listy, przerwy między scenami, kod i adresy zostają, jak były.
  Wyłącza się w Ustawieniach → Pisanie, osobno na każdym urządzeniu.
- **Ctrl/⌘S zapisuje wersję od razu**, bez czekania na autozapis, i pozwala ją nazwać. To samo
  robi „Zapisz wersję” w menu tekstu. Tak zapisana wersja zostaje w historii także wtedy, gdy
  zaraz po niej przychodzi autozapis, a urządzenie nie ma połączenia z serwerem.
- **„Znajdź i zamień” w menu tekstu**, po polsku i w kolorach aplikacji.

Składanie:

- **Dziennik i teczka składają się do pliku** tak jak książka („Złóż dziennik”, „Złóż teczkę”
  w menu zbioru). Dziennik: wpisy z wybranego okresu, każdy pod swoją datą, z godziną i miejscem
  albo bez, z miesiącami lub latami jako częściami. Teczka: w kolejności tytułów (liczby po kolei:
  2 przed 10), powstania albo ostatniej zmiany. Tekst bez tytułu ma nad sobą trzy gwiazdki,
  a w spisie treści swój początek.
- **Polska typografia w złożonym pliku:** cudzysłowy, myślniki, wielokropek i twarda spacja po
  jednoliterowych słowach („w”, „z”, „i”), żeby nie zostawały na końcu wiersza. Kod, adresy
  i tabele zostają bez zmian. Tekst w bibliotece się nie zmienia; przełącznik jest w oknie składania.
- Okno składania ma przełącznik „od nowej strony” dla rozdziałów, wpisów i tekstów. Działa też
  w EPUB: bez niego teksty idą w czytniku jeden pod drugim.

### Poprawione

- **Lista numerowana w złożonym pliku zostaje przy liczbach autora.** Akapit zaczynający się od
  liczby z kropką („12. marca wyjechaliśmy”, „1945. Koniec wojny”) wychodził w książce jako „1.”,
  a punkty 3, 5 i 9 jako 1, 2 i 3. Dotyczyło wszystkich plików i widoku „Czytaj”. Lista pisana
  samymi jedynkami nadal liczy się od jedynki w górę.
- Liczba stron w widoku książki nie liczy już końców wierszy jako znaków.
- Naciśnięcie myszą komunikatu u dołu ekranu („Cofnij”, „Nazwij wersję”) nie zabiera już kursora
  z miejsca, w którym piszesz.
- **Zebrane: przycisk naciśnięty zaraz po wpisaniu treści działa za pierwszym razem.** W zapisku,
  którego nie udało się przepisać, zapis wpisanej treści zdejmował komunikat o błędzie właśnie
  w chwili naciśnięcia. Przyciski przesuwały się wtedy pod kursorem i „Nowy tekst”, „Dopisz do
  tekstu” albo „Spróbuj ponownie” nie robiły nic. Dotyczyło myszy, nie dotyku.

### Dla prowadzących serwer

- Wydanie nie dodaje nowych zdarzeń ani pól. Teksty wgrane z plików są w dzienniku zwykłymi
  zdarzeniami, takimi samymi jak przy pisaniu w aplikacji, więc powrót do 0.15.2 jest bezpieczny
  i niczego nie kosztuje poza samymi nowościami.
- Wgrywanie plików w aplikacji nie wymaga zatrzymania serwera i nie zastępuje skryptów importu
  z Gita, Dziennika Apple i OneNote: te nadal przenoszą historię i daty ze źródła.
- Pliki ze skryptu `apps/server/scripts/export.ts` mają w nagłówku także chwilę powstania tekstu
  (`created:`), tak jak pliki z kopii pobranej w aplikacji.
## 0.15.3 — 2026-12-23

Wydanie po przejściu wszystkich widoków na ekranie telefonu: w aplikacji z ekranu początkowego
iPhone'a, w pionie i w poziomie.

### Poprawione

- **Pola daty i godziny na iPhonie mieszczą się w formularzu.** W „Szczegółach tekstu”, w ustawieniach
  zbioru i przy odkładaniu zapisku pole daty wystawało poza okno i było wyższe od sąsiednich. Puste pole
  daty w nagłówku wpisu nie kurczy się już do rozmiaru, w który nie da się trafić palcem.
- **iPhone nie przybliża strony po wejściu w pole.** Robi to przy piśmie mniejszym niż 16 px i sam potem
  nie wraca do zwykłej skali. Takie pismo miały: data w nagłówku wpisu, nazwa części i streszczenie
  w konspekcie, pola narzędzi i Zebranych, szybkie przejście oraz edytor przy dwóch najmniejszych
  rozmiarach tekstu. Na ekranie dotykowym pismo w polach ma teraz co najmniej 16 px.
- **Długa nazwa książki nie wypycha „Pisania” i „Dziś” poza ekran.** Tytuł skraca się wielokropkiem;
  to samo groziło fiszkom z długim tytułem rozdziału.
- **Kalendarz dziennika mieści się na telefonie**: przycisk „Dziś” wystawał z karty, a widok dawał się
  przesuwać w bok.
- **Podpowiedzi w pustych polach nie urywają się w pół słowa.** Na wąskim ekranie pole dostaje krótszą
  albo cały wiersz: filtr dziennika i teczki, tytuł nowego tekstu, rozdziału i notatki, wyszukiwarka,
  dopisywanie zapisku do tekstu, nazwa nowego dziennika, szukanie w ustawieniach. Podpowiedź
  w streszczeniu tekstu i w opisie zbioru widać w całości; na iPhonie jej ostatni wiersz był ucięty.
- **Rozwinięte menu i listy wyboru trzymają odstęp od krawędzi ekranu** i nie wchodzą pod pasek u dołu
  iPhone'a. Lista wyboru na ekranie dotykowym otwiera się przy polu (pod nim albo nad nim), nie na nim.
  Menu części książki ma zwykłą szerokość: jego pozycje łamały się na dwa wiersze.
- **Telefon trzymany poziomo**: pasek boczny, treść i narzędzia tekstu nie wchodzą pod wycięcie ekranu.
- **Łatwiej trafić palcem** w pozycje menu i list wyboru, w przełączniki w wyszukiwarce, statystykach,
  konspekcie i ustawieniach, w zamknięcie komunikatu, nazwę części w konspekcie i suwaki w ustawieniach.
- Przycisk „Wyjdź ze skupienia” ma na telefonie tło, więc przewijany tekst nie nachodzi na jego napis.
- W oknie zdjęć napisy przycisków mieszczą się w jednym wierszu, a przycisk wysyłki rośnie, gdy jego
  napis zajmuje dwa.
- W statystykach nazwa „Z zapisków i dyktowania” mieści się na telefonie w całości.

## 0.15.2 — 2026-12-23

### Poprawione

- **Ustawienia → O projekcie → Prywatność mówią o wszystkim, co trafia do Claude.** Dotąd notka
  wymieniała korektę, słownik, pytanie o spójność i zdjęcie do przepisania. Brakowało w niej
  pytania do tekstu oraz tego, co serwer wysyła sam przy zapiskach: zapisu przepisanego nagrania
  (Claude porządkuje w nim interpunkcję i akapity) i tego, co idzie razem z prośbą o propozycję
  zbioru i tytułu — nazw i opisów zbiorów, ich ostatnich tytułów oraz początków wcześniej
  odłożonych zapisków. Notka mówi też, co wysyła każde narzędzie: korekta, pytanie do tekstu
  i spójność otwarty tekst, słownik słowo ze zdaniem, a spójność inne teksty ze zbioru tylko po
  zaznaczeniu porównania z nimi. Jest w niej także wzmianka o kilku zdaniach o autorze
  z konfiguracji serwera (`SKRYBA_AUTHOR_NOTE`), które niesie część próśb. Zmienił się sam opis;
  aplikacja wysyła to samo co wcześniej.

## 0.15.1 — 2026-12-23

### Poprawione

- **Ustawienia → O projekcie mają osobne części zamiast jednej karty ze wszystkim naraz.** Pod opisem
  Skryby stoją teraz „Wersja” z przyciskiem „Sprawdź aktualizacje”, „Prywatność” (co zostaje na
  serwerze, co trafia do Claude, co wysyła wyszukiwanie), „Licencje” i „Strony projektu”
  z odnośnikami do kodu, historii zmian i zgłoszeń. Treść została ta sama.
- Wyszukiwarka ustawień znajduje tę sekcję także po słowach „prywatność” i „historia zmian”.

## 0.15.0 — 2026-12-23

Wydanie po przeglądzie całej aplikacji. Najwięcej zmian pilnuje jednego: żeby nic z tego,
co wpisane, nie mogło zginąć ani zostać po cichu zastąpione.

### Nowe

- **Odrzucony zapisek da się przywrócić.** „Odrzuć” w Zebranych ma „Cofnij”, a Ustawienia → Kosz
  pokazują odrzucone zapiski z przyciskiem „Przywróć”. Zdjęcie albo nagranie bez przepisanej
  treści wraca z przyciskiem ponownego przepisania.
- **Nowa wersja aplikacji nie przeładowuje strony pod ręką.** Pojawia się komunikat „Jest nowa
  wersja Skryby.” z przyciskiem „Przeładuj”. Aplikacja przeładowuje się sama tylko wtedy, gdy jest
  w tle i nic nie jest w toku: żaden niezapisany akapit, otwarte okno ani nagranie.
- **Okno „Nowy zapisek” pilnuje tego, co w nim jest.** Pyta przed zamknięciem, gdy trzyma tekst,
  zdjęcia albo nagranie. Przejście między zakładkami niczego nie kasuje, a nagranie trwa dalej.
  Tekst wpisany w oknie wraca po przeładowaniu strony; zdjęcia i nagrania — nie.
- **Poprawki w karcie zapisku zapisują się same**, chwilę po ostatnim znaku, bez wychodzenia z pola.
- **Aplikacja mówi, gdy zmiany nie wychodzą.** Kiedy serwer kilka razy z rzędu odpowiada błędem
  na wysyłkę albo odpowiada, ale nie otwiera połączenia, którym idą zmiany, pojawia się komunikat
  z wyjaśnieniem, zamiast cichego „bez połączenia”. Pasek boczny pisze wtedy „Brak połączenia”,
  a nie „Bez sieci”.
- **Komunikaty z działaniem.** Część komunikatów ma przycisk („Cofnij”, „Przeładuj”, „Zapisz
  plik”), a te, które mówią o czymś, czego nie da się powtórzyć, zostają na ekranie do zamknięcia.
- **Widok, który zawiódł, nie zostawia pustej strony.** Pokazuje wyjaśnienie z „Spróbuj ponownie”
  i „Wróć do Dziś”; reszta aplikacji działa dalej.
- Źródło odpowiedzi Claude bez dosłownego cytatu otwiera tekst w miejscu fragmentu, o którym mowa.

### Poprawione

Pisanie:

- Wersja z innego urządzenia wchodzi do edytora bez mieszania w historii cofania, a kursor zostaje
  przy tych samych słowach.
- Pole tytułu idzie za zmianą zrobioną na innym urządzeniu i jej nie cofa. „Szczegóły tekstu”
  zapisują tylko to, co zmienione.
- „Wczytaj tamtą” i „Pokaż drugą wersję” najpierw zapisują to, co wpisane, więc zostaje to
  w historii. Na telefonie i tablecie porównanie wersji nie chowa się już pod panelem historii.
- Gdy serwer nie przyjmie wersji, tekst zostaje w edytorze z uwagą i przyciskiem „Zapisz
  ponownie”, a treść odrzuconej zmiany trafia też jako zapisek do Zebranych. Tekst dłuższy niż
  2 000 000 znaków dostaje stałą uwagę zamiast powtarzanych komunikatów.
- „Przywróć” w historii jest niedostępne, dopóki edytor trzyma tekst, którego nie udało się zapisać.
- Korekta i słownik nie wpisują poprawki w złe miejsce, gdy tekst zmienił się po sprawdzeniu.
  Spójność widzi zaznaczenie zrobione po otwarciu panelu.
- Tytuł, streszczenie albo data wpisane tuż przed wyjściem „wstecz” zapisują się. Data zapisuje się
  po wyjściu z pola albo Enterze, nie w trakcie pisania, a rok musi mieć cztery cyfry.
- Streszczenie rozdziału i nazwa części wpisane w konspekcie zapisują się także wtedy, gdy zamkniesz
  kartę albo schowasz aplikację w telefonie, zanim wyjdziesz z pola.
- Przestawianie rozdziałów w konspekcie nie gubi miejsca rozdziałów odłożonych na bok albo
  wyrzuconych do kosza.
- Wpisy z jednego dnia mają stałą kolejność: według godziny wpisu, a wpis bez godziny stoi tam,
  gdzie wskazuje chwila, w której powstał. Wpis dopisany nazajutrz pod wczorajszą datą zamyka tamten
  dzień. Wpis założony po północy dostaje nową datę, także gdy strona była otwarta od wczoraj.
- Złożona książka zachowuje podkreślniki w środku słów i nie psuje się na znakach sterujących
  wklejonych z Worda albo PDF-a.
- W plikach EPUB i HTML oraz w wydruku podtytuł i autor na stronie tytułowej stoją na środku, jak
  tytuł; dotąd były wyjustowane z wcięciem akapitu.
- Pusty tekst założony na jednym urządzeniu nie trafia do kosza, jeśli w tym czasie dostał treść
  na innym. Wyrzucenie pustego tekstu nie obiecuje już, że da się go przywrócić.

Zapiski:

- Przepisana treść, która przychodzi w trakcie pisania w karcie zapisku, staje pod tekstem autora,
  zamiast go zastąpić albo samej zniknąć.
- Zdjęcie albo nagranie da się odłożyć do tekstu dopiero po przepisaniu. Odłożone wcześniej
  zostawało bez przepisanej treści: trafiała do zapisku, którego żaden widok już nie pokazywał.
  Formularz otwarty, zanim przepisywanie ruszyło jeszcze raz, chowa się na ten czas i wraca
  z tym, co w nim wpisane.
- Formularz „Nowy tekst” bierze propozycję zbioru, tytułu i daty także wtedy, gdy przyszła już po
  jego otwarciu albo po ponownym przepisaniu. Pola, których nie ruszyłeś, idą za nią; zmienione
  albo wyczyszczone zostają przy Twoim wyborze.
- Nagrania głosowe powstają w około 64 kbit/s i same kończą się tuż przed limitem 40 MB,
  zachowując to, co się nagrało. Nagranie, którego urządzenie nie może przechować, da się zapisać
  jako plik. Nagranie przerwane przez system nie przepada.
- Zapisek złapany tuż po północy trafia pod dzień autora, a nie dzień czasu uniwersalnego.
- Dwa szybkie dotknięcia „Odrzuć” nie odrzucają następnego zapisku.
- Jaśniejsze komunikaty przy nieczytelnych zdjęciach, plikach innego rodzaju, za dużych nagraniach
  i nieudanym zleceniu przepisania.

Wyszukiwanie:

- Zaimki („cię”, „mi”, „się”) nie mieszają się już z rzeczownikami i czasownikami („ciało”,
  „miał”, „siać”).
- Słowo wpisane bez polskich znaków znaczy to słowo: „rak” nie przyciąga odmiany „ręki”, „świat” —
  „świąt”, a „żeby” — „zębów”.
- Znajduje więcej form, na przykład: temacie, wiersza, chwili, gry, zła, tle, dna, krwi, śpi, wiem,
  ślę (słać), rwie, zwie, gnie (giąć), dmie (dąć). „Mieli” i „mieliby” prowadzą do „mieć”.
  Kosztem kilku rzadkich par: „ma” nie znajduje już „macie” (podobnie da–dacie, je–jecie),
  a „mielić” — „mieli”. Skrót zostaje skrótem: „SSE” nie przyciąga odmiany „ssać”, „DMA” — „dąć”,
  a „RWE” — „rwać”.
- Wynik znaleziony przez niedokończone słowo otwiera tekst na trafieniu i je wyróżnia. Po przerwie
  w pisaniu niedokończone słowo dalej liczy się jako początek słowa.
- Podpowiedź podobnego słowa pojawia się tylko wtedy, gdy daje wyniki, raz na słowo, a przyjęta
  zamienia całe słowo.
- Teksty bez daty i zapiski są filtrowane i pokazywane według dnia autora.
- Podgląd obok wyników zostaje przy wybranym trafieniu, gdy te same wyniki liczą się jeszcze raz:
  po przerwie w pisaniu albo po zmianie w bibliotece. Dotąd wracał wtedy do pierwszego.
- Wykluczenia działają także w bardzo długich zapytaniach i nie usuwają tekstów przez zgadnięty rdzeń.
- Indeks budowany w tle nie zatrzymuje się już na dużych bibliotekach.

Statystyki, ustawienia, okna:

- Zamknięcie ustawień, statystyk albo wyszukiwania wraca do widoku spod spodu, a „wstecz” nie
  otwiera okna z powrotem.
- Statystyki nie psują się na dacie z błędnym rokiem. „Całość” obejmuje ostatnie sto lat i mówi
  o tym; kafle serii idą za wybranym zbiorem i urządzeniem; podpisy osi się nie powtarzają.
- Dzienny cel przyjmuje tylko cyfry. „/” w ustawieniach prowadzi do ich wyszukiwarki. „Ten miesiąc”
  liczy się według zegara urządzenia. Model zapisany przed zmianą listy pokazuje swojego następcę.
- „Sprawdź aktualizacje” mówi, że pobiera nową wersję, i zgłasza nieudaną instalację, zamiast
  kręcić się bez końca.
- Termin książki nie przyjmuje roku spoza zakresu 1000–9999.
- Na Macu szybkie przejście otwiera tylko ⌘K; Ctrl+K zostaje tam klawiszem edycji tekstu.
- Na wąskim ekranie szybkie przejście pokazuje cały wiersz „Wszystkie wyniki”, bez dopisku, który
  go ucinał.
- Okno po zamknięciu oddaje fokus miejscu, z którego przeszedłeś prosto do niego: naciśniętemu
  przyciskowi, a przy skrócie klawiszowym (wyszukiwanie, szybkie przejście) tekstowi, w którym stał
  kursor — po Esc można pisać dalej bez klikania. Szybkie przejście znika przy tym od razu, bez
  animacji: przez czas jej trwania litery wpisane po Esc nie trafiały do tekstu. Gdy pod zamkniętym
  oknem zostaje inne okno, rozwinięte menu albo lista wyboru, fokus wraca do nich, a nie do tekstu
  pod spodem. Nie wraca też do miejsca z poprzedniego widoku ani do takiego, które zasłania panel
  narzędzi. Po oknie otwartym z pozycji menu (np. „Więcej działań” → „Szczegóły tekstu”) fokus
  zostaje na stronie, jak dotąd.
- Naciśnięcie komunikatu u dołu ekranu nie zamyka okna razem z tym, co w nim wpisane.

Zmiany, które czekają na wysłanie:

- Zmiana zrobiona na urządzeniu przetrwa zamknięcie karty w pół zdania, przeładowanie strony,
  zgubioną odpowiedź serwera, wygasłe logowanie i drugą kartę tej samej aplikacji. Każda karta ma
  własną kolejkę; kolejkę zamkniętej karty przejmuje inna.
- Kolejka przejęta po zamkniętej karcie zachowuje kolejność zmian i nie idzie na serwer drugi raz,
  także gdy przeglądarka chwilowo nie pozwala czytać albo zapisywać danych urządzenia.
- Autozapis nie zastępuje wersji, która mogła już dotrzeć na serwer; dawniej potrafiło to dać
  rozjazd wersji, którego nie było.
- Duże poprawki zapisków idą w osobnych paczkach, więc mieszczą się w limicie wielkości żądania.
- Gdy serwer nie przyjmie załącznika, komunikat podaje nazwę pliku, a każdy taki załącznik ma własny
  komunikat z możliwością zapisania go jako plik — także dwa nagrania o tej samej nazwie.
- Gdy serwer wraca z inną biblioteką (baza odtworzona z kopii), aplikacja oddaje jako plik teksty
  i zapiski, których serwer nie ma w tej postaci, razem ze zmienionymi tytułami i opisami zbiorów,
  i trzyma ich kopię, dopóki nie potwierdzisz, że plik się zapisał. Komunikat mówi, ile jest w nim
  tekstów, zapisków i opisów zbiorów.
- Przed przeładowaniem na nową wersję aplikacja czeka także na zapisy, które doszły w trakcie
  czekania, a gdy przeglądarka nie odpowiada, nie czeka bez końca.
- Gdy przeglądarka nie może zapisać kopii na urządzeniu, aplikacja mówi o tym wprost, a nowa
  wersja nie przeładowuje wtedy strony.

Claude:

- Koszt wywołania liczy każdą płatną próbę (jeden model odmówił, odpowiedział następny) w cenie
  modelu, który ją wykonał. Haiku 5.5 ma osobną cenę dla bardzo długich próśb.
- Cytat w odpowiedzi na pytanie do biblioteki prowadzi do fragmentu, który czytał Claude, a dwa
  fragmenty jednego tekstu to dwa źródła.
- Propozycja zbioru i daty dla zapisku nie przepada z powodu za długiego tytułu.

### Dla prowadzących serwer

- **Nowe zdarzenie i pola.** Dziennik dostaje zdarzenie `capture.restored` oraz pola opcjonalne
  `ifBlank` (w `work.trashed`) i `seen` (w `capture.text-set`). Gdy w dzienniku jest już
  `capture.restored`, nie cofaj serwera poniżej 0.15.0.
- **Cofnięcie do 0.14.0 a niewysłane zmiany.** Aplikacja trzyma teraz niewysłane zmiany osobno dla
  każdej karty, a 0.14.0 tych kolejek nie czyta. Przed cofnięciem otwórz aplikację na każdym
  urządzeniu i poczekaj, aż nic nie będzie czekało na wysłanie; inaczej te zmiany zostaną na
  urządzeniu do powrotu wersji 0.15.0 albo nowszej.
- **Zmiany i połączenie na żywo tylko z adresu aplikacji.** Serwer porównuje adres strony
  (`Origin`) z nagłówkiem `Host` albo `X-Forwarded-Host`. Cloudflare Tunnel w zwykłym ustawieniu
  podaje je bez zmian; zapis może się różnić domyślnym portem (`:443`), kropką na końcu nazwy albo
  zapisem adresu IPv6. Gdy pośrednik przed serwerem wpisuje tam co innego, ustaw nowe,
  nieobowiązkowe `SKRYBA_PUBLIC_HOST`; odmowy zostawiają w dzienniku usługi wiersz „Odmowa: …”.
  Po wdrożeniu otwórz aplikację i sprawdź, że pokazuje połączenie, a zmiana z jednego urządzenia
  dociera na drugie.
- Połączenie zerwane w chwili otwierania kanału na żywo nie zatrzymuje już serwera.
- Każda odpowiedź niesie nagłówki przeciw osadzaniu w cudzej stronie (`X-Frame-Options: DENY`,
  `Content-Security-Policy: frame-ancestors 'none'`).
- Żądanie ma limit wielkości: 32 MB dla danych, 40 MB dla załącznika. Najdłuższy tekst to
  2 000 000 znaków.
- **Plik środowiska.** Serwer nie rusza, gdy ustawiono `CF_ACCESS_ISSUER` albo
  `SKRYBA_OWNER_EMAIL` bez `CF_ACCESS_AUD`, a w pliku zostało `SKRYBA_DEV_NO_AUTH=1`: taka
  kombinacja działała dotąd bez logowania. Sprawdź nazwy zmiennych przed wdrożeniem.
- `server.pid` w katalogu danych niesie numer i chwilę startu procesu. Plik po zabitym serwerze
  nie blokuje startu po restarcie maszyny, a skrypt piszący do bazy nie ruszy obok działającego
  serwera ani drugiego takiego skryptu.
- `library-replaced`: numeracja po wymianie bazy przeskakuje za bieżący czas, więc także druga
  wymiana z tej samej kopii odcina dawne kopie na urządzeniach. Polecenie nie zakłada pustej bazy
  pod pomyloną ścieżką.
- Import: nieznana opcja go zatrzymuje; próba (`--dry-run`) niczego nie zapisuje ani nie zakłada;
  plik w innym kodowaniu niż UTF-8 zatrzymuje import, zanim cokolwiek powstanie; raport mówi, ile
  tekstów jest nowych, a ile biblioteka już ma; `--source-id` pozwala powtórzyć import z kopii pod
  inną nazwą. Ponowny import Dziennika Apple nie kładzie dawnej treści na to, co zmienione
  w Skrybie. Eksport nie nadpisuje cudzych plików w katalogu docelowym.
- Zdarzenie, którego nie da się złożyć, nie trafia już do dziennika, a gdyby w nim było, nie
  zatrzymuje startu serwera: jest pomijane z wpisem w dzienniku usługi.
- Usługa systemd dostała `OOMPolicy=continue`: zabicie procesu przepisującego nagranie nie
  zatrzymuje serwera.
- Brakujący plik aplikacji (na przykład skrypt poprzedniego wydania) to teraz 404, a nie strona
  główna pod adresem skryptu.

## 0.14.0 — 2026-12-22

### Nowe

- **Skryba pamięta, gdzie skończyłeś.** Aplikacja otwarta od nowa (z ikony na ekranie
  telefonu, z samego adresu strony albo po ponownym zalogowaniu) wraca do tekstu, zbioru
  albo dziennika, w którym byłeś ostatnio na tym urządzeniu, zamiast na stronę główną.
  Jeśli sam wyszedłeś na stronę główną, zaczyna od niej. Adres wpisany lub otwarty wprost
  prowadzi tam, dokąd wskazuje.
- **Tekst otwiera się w miejscu, w którym go zostawiłeś.** Kursor i przewinięcie wracają
  po odświeżeniu strony, po ponownym otwarciu aplikacji i po powrocie do tekstu z innego
  widoku. Pamięć obejmuje 80 ostatnio otwieranych tekstów i jest osobna dla każdego urządzenia.
  Przejście do tekstu z wyszukiwania nadal otwiera go na trafieniu.

### Poprawione

- Po odświeżeniu strony z otwartymi ustawieniami, statystykami albo wyszukiwaniem
  (tak działa też „Sprawdź aktualizacje”) zamknięcie okna wraca do miejsca, w którym
  byłeś, a nie na stronę główną.
- Adres tekstu albo zbioru, który powstał na innym urządzeniu i jeszcze nie dotarł na to,
  nie odsyła już na stronę główną: aplikacja czeka chwilę na serwer i otwiera go.
- Powrót ze strony nieistniejącego tekstu przyciskiem „wstecz” nie wpada już w pętlę.

### Dla prowadzących serwer

- Zmiana dotyczy tylko aplikacji w przeglądarce: bez nowych zdarzeń i bez zmian w danych
  na serwerze. Miejsce zapisuje się w pamięci przeglądarki, nie w bibliotece. Cofnięcie
  do 0.13.0 jest bezpieczne.

## 0.13.0 — 2026-12-22

### Nowe

- **Nowe modele Claude: Opus 5.6 i Sonnet 5.6.** Zastępują na liście wyboru Opusa 5.5
  i Sonneta 5.5, w tej samej cenie. Bez własnego wyboru Skryba pracuje teraz Opusem 5.6.
  Haiku 5.5 i Fable 5.2 zostają: nowszych wydań tych modeli nie ma.
- Kto wcześniej wybrał w ustawieniach Opusa 5.5 albo Sonneta 5.5, ma teraz jego następcę
  i nie musi niczego przestawiać. Głębokość rozumowania zostaje taka, jaka była.

### Poprawione

- Nowe modele potrafią przerwać odpowiedź, gdy nie umieją ułożyć jej w postaci, której Skryba
  potrzebuje (lista poprawek, wpisy z kartek). Skryba mówi wtedy wprost, że trzeba spróbować
  ponownie, zamiast pokazywać ogólny błąd.
- Gdy Claude odmówi i zapytanie samo przejdzie na starszy model, koszt w statystykach liczy się
  po cenie modelu, który faktycznie odpowiedział.

### Dla prowadzących serwer

- Domyślny model to teraz `claude-opus-5-6`. Wartość `SKRYBA_MODEL` z konfiguracji zostaje taka,
  jak ją wpisano: jeśli stoi tam `claude-opus-5-5`, zmień ją albo usuń tę linię.
- Do serwera 0.12.0 da się wrócić bez szkody dla dziennika. Starszy serwer nie zna modeli 5.6,
  więc zapisany wybór takiego modelu pominie i użyje swojego domyślnego.

## 0.12.0 — 2026-12-22

### Nowe

- **Wyszukiwanie w całej bibliotece.** Nowy widok pod przyciskiem „Szukaj…”, klawiszem `/`
  albo Ctrl/⌘+Shift+F (zaznaczony w tekście fragment od razu staje się szukanym wyrażeniem);
  na telefonie pod lupą na stronie „Dziś”. Wyniki pojawiają się w trakcie pisania, z fragmentami
  tekstu i wyróżnionymi słowami, liczbą tekstów i trafień. Na komputerze obok listy stoi podgląd
  całego tekstu, po którym można przechodzić od trafienia do trafienia, zanim się go otworzy.
- **Polska odmiana.** Słowo wystarczy wpisać w jednej formie: „droga” znajdzie „w drodze”,
  „ręka” — „w ręce”, „sen” — „snu” i „śnie”, „moment” — „w tym momencie”, „rozdział” —
  „w rozdziale”. Wielkość liter i polskie znaki nie mają znaczenia („zolw” znajdzie „żółwia”).
- **Literówki.** Gdy wpisanego słowa nie ma w bibliotece wcale, Skryba pokazuje wyniki dla
  najbliższego słowa i mówi o tym wprost: „Nie ma słowa «latrania». Pokazuję podobne: latarnia”.
  Słowo, które w bibliotece jest, nie ściąga podobnych („morze” nie pokaże „może”).
- **Zapis zapytań.** `"dokładne wyrażenie"`, `-bez tego słowa`, `począt*`, `morze LUB ocean`,
  `tytuł:burza`, `w:Sennik`, `#etykieta`, `miejsce:Hel`, `data:2026-07`, `od:` i `do:`.
  Ściągawka jest w widoku wyszukiwania; obok są filtry: rodzaj zbioru, zbiór z liczbą wyników,
  kolejność (najtrafniejsze, najnowsze, najstarsze) i „też w koszu”. Szukane są też zapiski
  czekające w Zebranych.
- **Otwarty tekst pamięta, czego szukano.** Tekst otwiera się na wybranym trafieniu, wszystkie
  są wyróżnione, a pasek nad tekstem prowadzi do następnego i poprzedniego. „Wstecz” wraca
  do tych samych wyników.
- **Zapytaj Claude.** Pytanie wpisane zwykłym zdaniem („w którym wpisie była burza nad morzem?”)
  można przekazać Claude. Claude dobiera słowa do szukania, dostaje fragmenty, które znalazła
  wyszukiwarka, i odpowiada na ich podstawie, wskazując teksty i cytaty; kliknięcie cytatu otwiera
  tekst w tym miejscu. Do Claude trafia pytanie i znalezione fragmenty, nie cała biblioteka.
  Model i namysł dla tych pytań ustawia się osobno: Ustawienia → Claude → „Pytania do biblioteki”.
- **Szybkie przejście (Ctrl/⌘K)** korzysta z tej samej wyszukiwarki: pokazuje kilka najlepszych
  tekstów z fragmentem i prowadzi do pełnych wyników.

### Jak to działa

- Wyszukiwarka pracuje na kopii biblioteki w przeglądarce: odpowiada w kilka milisekund,
  działa bez sieci i w wersji pokazowej, a zwykłe szukanie niczego nie wysyła. Indeks powstaje
  w tle po otwarciu aplikacji i nie jest nigdzie zapisywany.
- Gdy żaden tekst nie ma wszystkich wpisanych słów, wyniki pokazują te, w których jest część —
  pod nagłówkiem „Pasuje tylko część słów” i bez liczenia słów pomocniczych („w”, „się”, „czy”).
- Odmianę liczy algorytm Snowball dla języka polskiego, uzupełniony o wymiany głosek i listę
  najczęstszych form nieregularnych. Rzadkie formy nieregularne spoza listy (np. „orzeł” – „orła”)
  mogą wymagać wpisania drugiej formy.

### Dla prowadzących serwer

- Nowe wywołania Claude zapisują zużycie pod nazwą „biblioteka”. Jedno pytanie to dwa wywołania:
  krótkie (dobór słów) i właściwe (odpowiedź z fragmentów, do ok. 18 tys. znaków tekstu).
- Ustawienia Claude mają nową grupę zadań `library`. Starszy serwer odrzuci zdarzenie `prefs.set`
  z wyborem modelu dla tej grupy, więc po takim wyborze nie cofaj serwera poniżej 0.12.0.

## 0.11.1 — 2026-12-21

### Poprawione

- **Statystyki: zapisek liczy się pod datą wpisu, a nie pod dniem przepisania.** Kartka sfotografowana
  po miesiącu albo stare nagranie z dyktafonu nie są pisaniem z dzisiaj. Słowa z zapisków
  (zdjęcia, nagrania, szybkie notatki) trafiają teraz do dnia, który ma wpis — tak samo jak teksty
  z importu. Poprawki zrobione w edytorze po przepisaniu zostają w dniu, w którym je zrobiono,
  a zapisek odłożony do tekstu bez daty liczy się jak dotąd, w dniu odłożenia.
- „Pora dnia” bierze dla takiego wpisu jego własną godzinę; bez niej wpis spod innej daty
  nie ma godziny wcale.

## 0.11.0 — 2026-12-21

### Nowe

- **Podgląd treści w koszu.** Każdy tekst w koszu pokazuje teraz, skąd pochodzi, ile ma słów,
  kiedy był zmieniany i jak się zaczyna. Przycisk „Podgląd” rozwija całą treść na miejscu,
  więc widać, co się przywraca, zanim się to zrobi.

### Poprawione

- **Koniec z pustymi wpisami po przypadkowym kliknięciu.** Nowy wpis, w którym nic nie powstało
  — ani tytuł, ani treść, ani etykieta — po wyjściu z niego sam trafia do kosza, zamiast zostawać
  w dzienniku jako „Pusty wpis”. Wystarczy jedno słowo, żeby został.
- Przyciski pod „Nowy wpis w dzienniku” na stronie głównej mają teraz plus, żeby było widać,
  że zakładają wpis, a nie otwierają dziennik.
- Kosz nie pokazuje już zupełnie pustych tekstów — nie ma w nich czego przywracać.

## 0.10.0 — 2026-12-21

### Nowe

- **Data nagrania jako propozycja daty wpisu.** Nagranie wybrane z pliku (na przykład z dyktafonu
  telefonu) ma zwykle zapisaną chwilę, w której powstało. Skryba odczytuje ją przy wyborze pliku,
  pokazuje pod odtwarzaczem i po przepisaniu proponuje jako datę i godzinę wpisu — tak samo jak
  datę zapisaną na kartce przy zdjęciach. Wszystko da się zmienić przed odłożeniem zapisku.
  Odczyt działa dla plików M4A, MP4, QTA i 3GP; nagranie zrobione w samej aplikacji dostaje
  po prostu chwilę zapisu, jak dotąd.

### Dla prowadzących serwer

- Nowe pole opcjonalne `recorded` w zdarzeniu `capture.added`. Cofnięcie do 0.9.0 nie psuje
  danych: starszy serwer pomija to pole i nie proponuje daty nagrania.

## 0.9.0 — 2026-12-21

### Nowe

- **Przycisk „Sprawdź aktualizacje”** w Ustawieniach → O projekcie. Od razu pyta serwer o nowszą
  aplikację, pobiera ją i przeładowuje stronę. Bez niego nowa wersja pojawia się dopiero wtedy,
  gdy przeglądarka sama sprawdzi serwer, a aplikacja przypięta do ekranu telefonu potrafi z tym
  czekać. Gdy nic nowego nie ma albo serwer jest niedostępny, przycisk mówi to wprost.

## 0.8.2 — 2026-12-21

### Poprawione

- **Ciche i szeptane nagrania przepisują się w całości.** Filtr ciszy przed rozpoznawaniem mowy
  potrafił uznać za mowę tylko drobną część takiego nagrania i z kilkunastu minut zostawało
  kilka zdań. Gdy filtr słyszy mowę w mniej niż połowie nagrania, rozpoznawanie dostaje teraz
  całość. Trwa to dłużej — mniej więcej połowę do trzech czwartych czasu nagrania — a tekst
  z tak cichej mowy wymaga uważniejszego przeczytania.
- Zdanie powtórzone przez rozpoznawanie mowy dwa razy z rzędu jest pomijane.
- Limit czasu na przepisanie jednego nagrania wzrósł z 30 minut do 2 godzin.

### Dla prowadzących serwer

- Zmienił się `deploy/whisper/transcribe.py`: po aktualizacji skopiuj go ponownie do katalogu
  Whispera, tak jak przy instalacji. Bez tego aplikacja działa jak dotąd, ze starym skryptem.

## 0.8.1 — 2026-12-21

### Poprawione

- **Długa seria gęsto zapisanych kartek przepisuje się do końca.** Przepisywanie zdjęć dostało
  czterokrotnie większy limit odpowiedzi, a gdy odpowiedź mimo to się nie zmieści, Skryba sam
  dzieli serię na mniejsze części zamiast kończyć błędem „Przepisywanie nie powiodło się”.
- **Nagranie z dyktafonu telefonu daje się dodać.** Na iPhonie i iPadzie plik nagrania bywał
  wyszarzony w oknie wyboru; teraz można tam wskazać każdy plik, a Skryba sam sprawdza, czy to
  nagranie — także po rozszerzeniu (M4A, QTA, MP3, WAV i inne), gdy telefon nie podaje rodzaju
  pliku. Jest też podpowiedź, jak przenieść nagranie z Dyktafonu do Skryby.
- Gdy nagrania nie da się dodać, widać dlaczego: jest za duże (limit 40 MB), puste, nie jest
  dźwiękiem albo nie daje się odczytać z chmury. Wcześniej wybór pliku potrafił skończyć się niczym.
- Załącznik, którego serwer nie przyjmie, nie wstrzymuje już wysyłki pozostałych zmian z tego urządzenia.
- Zużycie Claude liczy się także za odpowiedź, która urwała się na limicie długości.

## 0.8.0 — 2026-12-21

### Nowe

- **Wybór modelu Claude i głębokości rozumowania** w Ustawieniach → Claude i dyktowanie.
  Jeden wybór dla wszystkich zadań albo osobny dla każdego: korekty, słownika, spójności,
  pytań do tekstu, zdjęć rękopisów i porządkowania zapisków. Do wyboru Haiku 5.5,
  Sonnet 5.5, Opus 5.5 i Fable 5.2 oraz pięć poziomów namysłu, od szybkiego po najgłębszy.
  Ustawienie jest wspólne dla wszystkich urządzeń; bez wyboru działa model z konfiguracji
  serwera i namysł dobrany do zadania, jak dotąd.

### Poprawione

- Długie zapytania do Claude nie urywają się po drodze: serwer odbiera odpowiedź strumieniem
  i podtrzymuje połączenie z przeglądarką, gdy namysł trwa minuty.
- Głębszy namysł dostaje większy limit odpowiedzi, żeby wynik nie kończył się w połowie.

### Dla prowadzących serwer

- Nowe pole opcjonalne `ai` w zdarzeniu `prefs.set`. Cofnięcie do 0.7.0 nie psuje danych:
  starszy serwer pomija wybór i wraca do modelu z `SKRYBA_MODEL`.
- `SKRYBA_MODEL` pozostaje modelem domyślnym, gdy autor niczego nie wybrał.

## 0.7.0 — 2026-12-21

### Nowe

- **Seria zdjęć, kilka zapisków naraz.** Kartki układa się w grupy — każda grupa
  staje się osobnym zapiskiem w Zebranych. Kartkę można przesunąć, obrócić, usunąć,
  zacząć od niej nowy zapisek albo połączyć ją z poprzednim.
- **Wygodne dokładanie zdjęć.** „Kolejne zdjęcie” otwiera aparat raz za razem,
  „Dodaj z galerii” przyjmuje wiele plików, na komputerze działa przeciąganie
  i wklejanie ze schowka. To samo zdjęcie dodane dwa razy liczy się raz.
- **Rozdzielanie wpisów z różnych dni.** Gdy na kartkach jest kilka wpisów z własną
  datą, każdy trafia do Zebranych osobno, ze swoją datą, godziną i swoimi kartkami —
  także gdy nowy wpis zaczyna się w połowie strony. Przełącznik przy wysyłaniu, domyślnie włączony.
- **Pora dnia z godziny wpisu.** Tekst z importu, który ma zapisaną godzinę pisania,
  liczy się w statystykach pod tą godziną.
- **Numer wersji i ta historia zmian**, z odnośnikiem w Ustawieniach → O projekcie.

### Poprawione

- Zdjęcie potrafiło zostać na „Przepisuję na tekst…” mimo gotowego tekstu,
  a odrzucony zapisek wracał. Urządzenia dostają teraz zdarzenia po kolei, a kopia
  w przeglądarce sama naprawia się z migawki, gdy czegoś jej zabraknie.
- Długa seria zdjęć idzie do Claude w paczkach, więc nie odbija się od limitu
  wielkości zapytania; wpis przerwany między paczkami jest sklejany.
- Data wpisu wpisywana z klawiatury zapisuje się dopiero po podaniu całego roku.

### Dla prowadzących serwer

- Nowe pola opcjonalne zdarzenia `capture.added`: `split` i `from`. Cofnięcie do
  0.6.2 nie psuje danych, ale przywraca błąd z kolejnością zdarzeń.

## 0.6.2 — 2026-12-21

- Statystyki obejmują całą historię, bez limitu dni; przy bardzo długim okresie
  słupki są roczne.
- Tekst z importu liczy się pod własną datą, a nie pod dniem zapisanym w źródle.

## 0.6.1 — 2026-12-21

- Po wymianie bazy na serwerze urządzenia ze starą kopią zaczynają od świeżej
  migawki (`pnpm run library-replaced`). Poniżej tej wersji nie cofaj serwera,
  jeśli baza była wymieniana.

## 0.6.0 — 2026-12-21

- Tekst pamięta godzinę i miejsce pisania; wpisy jednego dnia układa godzina.

## 0.5.0 — 2026-12-21

- Z kartki Claude odczytuje dzień i godzinę, a potem podpowiada zbiór i tytuł —
  na podstawie tego, dokąd autor odkładał poprzednie zapiski.
- Skille dla agentów pracujących w repozytorium (`.agents/skills`).

## 0.4.0 — 2026-12-21

- Import notesu OneNote przerobionego na HTML programem one2html, z wyborem stron.

## 0.3.0 — 2026-12-21

- Ustawienia jako okno z sekcjami.
- Widok statystyk: słowa dzień po dniu, zbiory, pora dnia, urządzenia, serie dni,
  dzienny cel i zużycie Claude.

## 0.2.1 — 2026-12-21

- Powrót z logowania przez Cloudflare Access omija pamięć podręczną aplikacji.

## 0.2.0 — 2026-12-21

- Nowy interfejs: książki z konspektem, dzienniki, teczki, widok „Dziś”.
- Wersja pokazowa na GitHub Pages i sekcja „O projekcie”.

## 0.1.1 — 2026-12-20

- Wdrożenie na tym samym komputerze (`scripts/deploy-local.sh`), przykład
  przepisywania nagrań Whisperem, poprawka kolejki zapisków.

## 0.1.0 — 2026-12-20

- Pierwsza wersja: dziennik zdarzeń, historia wersji tekstu, pisanie bez sieci,
  zapiski ze zdjęć i z głosu, pomoc Claude w pisaniu, import i eksport.

Wersje sprzed 0.7.0 dostały numery wstecz, przy ustalaniu zasad; nie mają
znaczników w repozytorium, a aplikacja pokazywała przy nich `0.1.0`.

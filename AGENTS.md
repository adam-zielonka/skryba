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
  - `test/harness.tsx` — serwer na niby i działania autora dla testów, które prowadzą całą aplikację
    (nowe testy biorą je stąd; starsze pliki mają własne kopie). `fakeServer({ claude, transcription })`
    mówi, co ten serwer umie; bez tych opcji `info` zawodzi.

## Pojęcia

- Tekst (`Work`) należy do zbioru (`shelf`). Zbiór ma rodzaj: książka, dziennik albo
  teczka (`shelf.set`); zbiór bez ustawień istnieje, dopóki ma choć jeden tekst.
- Książka: kolejność rozdziałów i nagłówki części to `outline` zbioru; tekst ma rolę
  (rękopis, notatka, odłożony), etap pracy i streszczenie. Składanie do plików robi
  `packages/core/src/manuscript.ts` — bez zależności, więc działa też w przeglądarce.
- Konspekt i fiszki (`views/Book.tsx`) przestawiają rozdziały tym samym kodem (`useOutlineOrder`).
  Fiszki stoją w miejscu, gdy jedna jest w ręku (`stayPut`): siatka ma kilka kolumn i nagłówki części,
  więc miejsce upuszczenia pokazuje ramka na fiszce pod spodem, a nie rozsuwanie sąsiadów. Trzy rzeczy
  trzymają to na telefonie: fiszka w ręku nie wychodzi poza listę (`withinList`), bo inaczej sama
  powiększa przewijany obszar i lista ucieka spod palca; przewijanie przy krawędzi jest wolniejsze
  (`CALM_SCROLL`); siatka ma `overflow-anchor: none`, bo przeglądarka trzymająca w miejscu pierwszą
  widoczną fiszkę przesuwa widok po upuszczeniu. Klawiatura zaczyna słuchać strzałek chwilę po Spacji,
  więc skrypt, który przestawia fiszkę, czeka między nimi.
- Karta postaci albo miejsca to notatka książki z polem `card` (`work.created`, `work.updated`); nazwą jest
  tytuł tekstu, a `aliases` to inne nazwy (najwyżej `MAX_ALIASES`). Kartą jest tylko notatka książki
  (`cardKindOf` w `packages/core/src/cards.ts`): po zmianie roli albo zbioru oba pola czekają przy tekście,
  a widoki i wyszukiwarka ich nie biorą. Gdzie nazwa pada w rękopisie, liczy `castOf` na urządzeniu (z kopii
  rozdziału bez uwag, adresów i odsyłaczy: `readableCopy`, tej samej długości co rozdział); nic
  z tego nie idzie do Claude ani do dziennika. Rdzenie daje stemmer wyszukiwarki, ale wspólny rdzeń to za mało
  („Adam” przy „Ada”), więc o formie rozstrzyga też końcówka (`plausible`); nazwa z kilku słów liczy się tylko
  jako całość, a gdzie pasuje kilka nazw, wygrywa najdłuższa. Wielka litera ma znaczenie: nazwa pisana na
  karcie wielką nie liczy słowa pisanego małą („Róża” i „róża”); karta podaje takie miejsca osobno (`lower`),
  a autor dopisuje zapis małą literą jako inną nazwę. Pomyłka w stronę „nie policzone” daje się naprawić inną
  nazwą, w drugą nie. Wyrażenia są liniowe, a rozdział, który się nie zmienił, nie jest czytany drugi raz:
  `castOf` liczy się przy każdej zmianie biblioteki. Pusta karta jest tak samo pusta jak pusta notatka
  (`isBlankWork`): rodzaj karty to miejsce tekstu w książce, jak rola, a inne nazwy są już czymś, co autor
  wpisał. Pola karty w szczegółach tekstu to osobny blok (`components/CardFields.tsx`), widok to
  `views/BookNotes.tsx`.
- Oś czasu fabuły (`packages/core/src/timeline.ts`, `views/BookTimeline.tsx`) to drugi porządek książki:
  pole `timeline` w `shelf.set`, lista rozdziałów z nieobowiązkowym „kiedy” słowami autora (dat nikt tu nie
  rozumie). `apply` zmienia tylko pola obecne w zdarzeniu, więc oś i konspekt nie ruszają się nawzajem, także
  zmieniane na dwóch urządzeniach naraz; pusta lista zdejmuje pole. Oś zapisuje się w całości, jak konspekt,
  dlatego zapis idzie przez `timelineOf`: pozycje, których lista autora nie pokazuje (rozdział w koszu,
  w notatkach, w innym zbiorze, dopisany tymczasem na innym urządzeniu), zostają za tą, za którą stały.
  `validate` przyjmuje więc oś z identyfikatorem tekstu, którego nie zna, a rozdział po powrocie staje na
  swoim miejscu ze swoim „kiedy”. Widok (`timelineView`) pokazuje tylko rozdziały rękopisu. Odstępstwa od
  kolejności opowiadania liczy od głównej linii (najdłuższy rosnący podciąg numerów rozdziałów), więc jedna
  retrospekcja to jeden oznaczony rozdział, a nie wszystkie po niej, i mówi o nich słowami, nie samym
  kolorem. Rozdział stawiany na osi staje obok sąsiadów z głównej linii (`withPlaced`). Pusty rozdział
  postawiony na osi nie jest sprzątany (`onTimeline` w `dropIfUntouched` i w `apply` przy `ifBlank`): jego
  „kiedy” leży przy zbiorze, więc sam tekst dalej wygląda na pusty. Spis kopii niesie oś taką, jaka leży przy
  zbiorze, a wgrywanie przepisuje ją na nowe identyfikatory osobno od konspektu (`restoreOutlines`). Oś,
  konspekt i fiszki przestawiają się tym samym kodem (`useListOrder`), a wiersz w ręku nie wychodzi poza
  listę i przewija ją spokojnie (`withinList`, `CALM_SCROLL`) na wszystkich trzech: pilnują tego sceny
  `ksiazka-os-czasu-palcem` i `ksiazka-konspekt-palcem` w skillu wyglądu.
- Migawka książki (`BookSnapshot` w `state.ts`; `Snapshot` to co innego: kopia biblioteki dla urządzenia)
  powstaje zdarzeniem `snapshot.taken`: nazwa i pozycje rękopisu z tamtej chwili, czyli nagłówki części
  i rozdziały z identyfikatorem wersji, tytułem, liczbą słów i odciskiem treści (`textDigest`
  w `packages/core/src/snapshots.ts`; jego wyniki leżą w dzienniku, więc sposobu liczenia nie wolno zmienić).
  Treści rozdziałów migawka nie niesie. Rozdział, który ma dziś tę samą wersję albo tę samą treść, bierze się
  z kopii na urządzeniu (`snapshotTextHere`), wersję, która jeszcze czeka w kolejce, z kolejki
  (`Sync.queuedRevisions`), a każdą inną z historii: tej zachowanej na urządzeniu, przy połączeniu z serwera
  (`Sync.history.text`, jak panel historii). Bez połączenia migawka czyta się więc w całości tylko wtedy, gdy
  urządzenie ma wszystkie jej wersje; okno mówi, ile rozdziałów wczytało. Dzięki temu rozdział wyrzucony
  potem do kosza, przemianowany albo przeniesiony do innego zbioru czyta się w migawce jak dawniej.
  Strony dodatkowe książki i jej okładkę zdarzenie niesie za to w całości (pola jak w `shelf.set`, te same
  granice): stron nikt nie wersjonuje, a plik z migawki ma być książką z tamtej chwili (`snapshotFront`).
  Nowe pole książki, które trafia do złożonego pliku, dopisuj też do `snapshot.taken` i do `takeSnapshot`.
  `shelf.renamed` zabiera migawki ze zbiorem, a `title` migawki zostaje tytułem książki z tamtej chwili.
  `snapshot.updated` zmienia nazwę albo zdejmuje migawkę z listy (`removed`, `false` przywraca); migawka
  zostaje w `Library.snapshots`. `validate` nie sprawdza, czy zbiór i wersje istnieją: migawka zrobiona bez
  sieci dociera po czasie, a odmowa jest ostateczna.
  `takeSnapshot` (`apps/web/src/lib/snapshots.ts`) najpierw woła `saveOpenWork`, dopiero potem czyta
  bibliotekę. Wersji, którą migawka wskazuje, kolejka nie sklei z późniejszym autozapisem, bo `dispatch`
  zastępuje tylko ostatnią zmianę w kolejce, a każda inna zmiana, także migawka, kończy sklejanie.
  Pilnuje tego test w `sync-queue.test.ts`: kto zmienia sklejanie, nie może pozwolić mu sięgać za migawkę.
  Okno (`views/Snapshots.tsx`) liczy „co się zmieniło” na urządzeniu (`snapshotChanges`), rozdział porównuje
  tym samym `RevisionDiff` co historia w edytorze, a do pliku składa przez cel `snapshot` w `Compile.tsx`
  (`snapshotPieces`, `snapshotFront`), dopiero gdy ma wszystkie dawne wersje. Wybór rozdziałów w oknie
  składania migawki jest chwilowy: nie zaczyna od wyboru zapamiętanego dla książki i go nie zapisuje.
  Kopia biblioteki do pliku nie niesie historii wersji, więc nie niesie migawek; mówi o tym lista migawek.
- „Znajdź i zamień w książce” (`views/BookReplace.tsx`, `lib/replace.ts`; czysta część w
  `packages/core/src/replace.ts`) nie ma własnych zdarzeń: zapisuje zwykłe `work.revised` i `work.updated`.
  Jedno słowo to rodzina form (`scanReplace` na `stemsOf`): ten sam rdzeń główny to forma pewna, a rdzeń
  dodatkowy albo ruchome „e” („Marcie”, „Pawła”) forma niepewna (`maybe`), wyłączona, dopóki autor jej nie
  włączy; `marksOf` rozdziela słowa różne tylko polskim znakiem. Kilka słów to fraza szukana dosłownie.
  Kod, adresy, znaczniki HTML i etykiety przypisów zasłania `maskLiterals` (uwagi, treść przypisów i opisy
  obrazów zostają do zamiany): kopia tekstu tej samej długości, więc położenia
  z kopii są położeniami w tekście. Wszystko tam jest liniowe (pętle zamiast wyrażeń, które by się cofały);
  pilnuje tego test z długą książką i złośliwymi wierszami w `replace.test.ts`. `proposeForm` celowo zwraca
  `null`, gdy końcówki nie da się przenieść bez zgadywania pisowni: zła końcówka w czterdziestu rozdziałach
  jest gorsza niż sześć form wpisanych ręcznie, więc nowy przypadek dopisuj razem z wierszem tabeli w teście.
  Wielkość liter każdego miejsca liczy `adaptCase` względem zapisu, przy którym autor wpisał zamiennik:
  zapytania (wiersz zapytania i propozycje) albo formy z wiersza (zamiennik wpisany ręcznie).
  Szukanie zamraża teksty (`BookSearch`), a `runReplace` tuż przed każdym zapisem pyta `troubleOf`: tekst
  zmieniony od chwili szukania, wyjęty z książki albo za długi po zamianie zostaje nietknięty i trafia do
  wyniku. Wersja ma pochodzenie `editor`, więc `write` woła `keepLast` przed zapisem i po nim: bez tego
  zamiana zastąpiłaby w kolejce niewysłany autozapis (wersja sprzed zamiany nie trafiłaby do historii) albo
  sama zostałaby zastąpiona następnym. `undoReplace` najpierw woła `saveOpenWork` i przywraca poprzednią
  treść tylko tam, gdzie tekst jest znak w znak tym, co zostawiła zamiana; reszty nie rusza i mówi, co
  zostało. Zapis zamiany (`ReplaceRecord`) żyje w pamięci karty, jeden na książkę; tak samo to, na czym autor
  skończył w oknie (`ReplaceDraft`: pola, zamrożone szukanie, zamienniki, zaznaczenie miejsc). Okno zamyka też
  Esc i kliknięcie obok niego, więc otwarte ponownie wraca w to samo miejsce, a początek zamiany zostawia po
  sobie pusty formularz. Zaznaczenie miejsca, które autor miał już przed sobą (`seen`), jest jego decyzją
  i zostaje przy powrocie do form; nowe szukanie je kasuje, bo położenia mogły się zmienić. Komunikat z „Cofnij”
  ma klucz książki (`noticeKey`), więc następna zamiana i cofnięcie zastępują go, zamiast stawać pod nim:
  komunikat, który ma zostać, wraca, gdy nowszy zniknie. Okno, które samo pokazuje ostatnią zamianę nad
  formularzem, zdejmuje go (`dismissReplaceNotice`): na telefonie zasłaniał przycisk „Szukaj”, a strony
  krótszej niż ekran nie da się spod komunikatu wysunąć. Wersja z opisem stoi w historii zmian osobno
  (`groupSessions`), inaczej opis zamiany ginąłby w sesji pisania. Nagłówków części narzędzie nie zmienia.
  `safe-bottom` ustawia cały dolny odstęp elementu (wygrywa z `py-*`), więc belka okna ma własny odstęp
  na elemencie w środku.
- Dziennik: wpisy mają datę (`date`); widoki liczą się z niej, nie z daty utworzenia.
  Tekst może mieć też godzinę i miejsce pisania (`time`, `place`); wpisy jednego dnia
  układa godzina, a gdy jej brak — godzina, o której wpis powstał, w czasie urządzenia (`byEntryTime`).
- Dziennik liczy `packages/core/src/journal.ts`: miejsca, losowy wpis, przegląd okresu, szablony wpisu i pytanie
  na dziś. To czyste funkcje na podanych tekstach, wszystkie liczą z `Work.date`.
- Miejsce wpisu jest wolnym tekstem. `placeKey` łączy pisownie różne tylko wielkością liter, polskimi znakami
  i odstępami, a `placeCounts` pokazuje najczęstszą z nich. Wpisy z jednego miejsca to adres (`?miejsce=`
  w `JournalScope`, `lib/router.ts`) i `worksAt`, nie zapytanie wyszukiwarki: `miejsce:` pasuje tam po fragmencie
  nazwy („Hel” znalazłby też „Chełm”), a lista musi trafiać w dokładnie to miejsce. Filtr listy działa potem na
  wpisach już zawężonych. Pole „Miejsce” w „Szczegółach tekstu” podpowiada używane miejsca w menu przy polu,
  nie pod nim. Mapy nie ma celowo: geokodowanie i kafelki to wysyłanie miejsc autora na zewnątrz, a o tym
  decyduje właściciel.
- Losowy wpis (`randomEntry`) losuje spośród wpisów, które widać (filtr i miejsce zawężają także losowanie),
  tylko z treścią. Ostatnio wylosowany pamięta urządzenie (`skryba.journal.random`), więc nie wraca dwa razy z rzędu.
- Przegląd miesiąca i roku to strona (`…/przeglad/RRRR-MM` albo `RRRR`, pole `review` w `JournalScope`,
  `views/JournalReview.tsx`), liczona przez `journalReview`. Otwiera się tylko dla okresów z wpisami
  (`journalPeriods`), a strzałki przechodzą przez `replaceRoute`, żeby „wstecz” wychodziło z przeglądu, zamiast
  cofać się okres po okresie. To przegląd wpisów: słowa napisane danego dnia i serie liczy `stats.ts`. Składanie
  okresu z przeglądu podaje oknu składania `period`, a we wspólnym widoku także `mixed` (umowny zbiór „Dzienniki”,
  z nazwą dziennika pod datą wpisu). Wyboru wpisów w takim wspólnym pliku urządzenie nie zapamiętuje: pamięć jest
  pod nazwą zbioru, a umowna trafiłaby w zbiór, który naprawdę się tak nazywa.
- Szablony wpisu i pytania na dziś to pola `templates` i `questions` w `shelf.set`: całe listy z identyfikatorami,
  ograniczone w `validate` (`MAX_TEMPLATES`, `MAX_QUESTIONS` i sąsiednie stałe w `events.ts`). Lista zapisuje się
  w całości, więc każdą zmianę autora nakłada się na listę z biblioteki w chwili zapisu (`withItem`, `withoutItem`,
  `movedItem`), nie na tę sprzed otwarcia okna: inaczej zapis zdjąłby pozycję dodaną tymczasem na innym urządzeniu.
  Okna (`views/JournalSetup.tsx`) należą do całej aplikacji (`Shell.journalSetup`) i idą za dziennikiem, któremu
  inne urządzenie zmieniło nazwę (`shelfMovedTo`): zapis pod starą nazwą założyłby ten zbiór na nowo. Listy, których
  druga strona nie ma w tej postaci, oddaje autorowi `journalWritings` (obok `shelfWritings` dla opisu i stron
  książki): jako zapisek po odmowie serwera (`lostText` w `sync.ts`) i w pliku, gdy serwer wraca z innym dziennikiem
  zdarzeń (`keepOrphans`); komunikat liczy wtedy pozycje list (`JournalWriting.count`), nie dzienniki. Kopia
  biblioteki je niesie (`portable.ts`), a wgrywanie oddaje je tylko dziennikowi, który samo założyło.
- Zbiór bez tekstów bywa więc niepusty. „Usuń zbiór” (`ShelfSettingsDialog` w `components/shelf.tsx`) pyta, zanim
  usunie taki, który ma szablony, pytania, zakładki, strony dodatkowe książki albo jej migawki, i mówi, ile ich zniknie
  (migawki zostają w dzienniku, tylko bez książki nie ma ich skąd otworzyć); liczy to, co leży
  w bibliotece, nie rodzaj zbioru, bo dziennik zmieniony w teczkę dalej je trzyma. To okno ma też drugie pytanie,
  o porzucenie niezapisanych stron i okładki (`asking`); pytanie o usunięcie ma własny stan (`removing`).
  To strażnik w interfejsie: `validate` dla `shelf.removed` zostaje,
  jakie było, bo urządzenia mogą mieć to zdarzenie w kolejkach. „Cofnij” z komunikatu żyje dłużej niż okno i niż
  dziennik: po dodaniu pytań nie zakłada na nowo dziennika, którego już nie ma (`undoAdded`), a po usunięciu
  szablonu albo pytania oddaje tekst autora, więc dziennik zakłada.
- Zakładki teczki (`packages/core/src/tabs.ts`, `views/FolderTabs.tsx`, pasek w `views/Collection.tsx`) to pole
  `tabs` w `shelf.set`: cała lista `{ id, name }` (`MAX_TABS`, `MAX_TAB_NAME`), zapisywana jak szablony, czyli
  nakładana na listę z biblioteki w chwili zapisu (`withItem`, `withoutItem`, `movedItem`); okno należy do całej
  aplikacji (`Shell.folderTabs`) i idzie za teczką, której zmieniono nazwę (`useFollowedShelf`). Tekst wskazuje
  zakładkę identyfikatorem (`tab` w `work.created` i `work.updated`, `null` zdejmuje), więc nazwę zmienia się
  w jednym miejscu. Zakładka liczy się tylko wtedy, gdy zbiór tekstu ma zakładkę o tym identyfikatorze (`tabOf`,
  `tabOfWork`): po usunięciu zakładki albo przeniesieniu tekstu wskazanie czeka przy tekście, tekst jest „bez
  zakładki”, a „Cofnij” i powrót do teczki oddają mu miejsce bez osobnego zdarzenia. `validate` nie sprawdza więc,
  czy zakładka istnieje (zmiana bez sieci dociera po czasie), a dwie zakładki mogą nazywać się tak samo: pilnuje
  tego tylko okno. Pusty tekst z zakładką dalej jest pusty (`isBlankWork`): zakładka to miejsce, jak zbiór. Lista
  zostaje przy zbiorze, który przestał być teczką, ale interfejs pokazuje ją tylko w teczce. Pasek nad listą
  (`ALL`, zakładki, `LOOSE`, gdy są teksty bez zakładki) zawęża teksty, zanim policzą się etapy i filtr; otwartą
  zakładkę pamięta wizyta (`useVisitState`), nowy tekst trafia do niej, a część podzielonego albo wyciętego tekstu
  dziedziczy ją (`lib/moves.ts`). Zaznaczone teksty przenosi `MoveDialog` (`setWorksTab`): zakładki tej teczki stoją
  w nim nad zbiorami. Plik tekstu i wpis w kopii Git niosą nazwę zakładki (`tab: "…"` w nagłówku; `libraryTree`
  składa plik od nowa, gdy nazwa się zmieni, choć obiekt tekstu jest ten sam: `Rendered`), spis kopii listę
  zakładek, a wgrywanie oddaje ją teczce, którą samo założyło, i dopasowuje teksty po nazwie (`tabNamed`); plik
  z nazwą, której teczka nie ma, wchodzi bez zakładki. Zakładek nie zna wyszukiwarka, składanie do pliku ani
  propozycja zbioru dla zapisku (nie idą do Claude; gdyby miały iść, notka o prywatności zmienia się razem z tym).
- Wpis z gotowym początkiem (szablon albo pytanie) zakłada `startEntry` w `views/NewEntry.tsx`. `work.created`
  niesie wtedy `prefilled`, więc `apply` nie dopisuje tej treści do śladu pisania, a `NewWork.seed` mówi, gdzie
  stanąć kursorem (`takeStart`, raz) i co powiedzieć, gdy autor wyjdzie, nic nie zmieniwszy. Taki wpis nie jest
  pusty (`isBlankWork`) i nie znika sam: `dropIfUntouched` pokazuje komunikat z „Wyrzuć do kosza”, a kosz to
  zwykłe `work.trashed` po sprawdzeniu, że treść dalej jest nietknięta. „Nowy wpis” bez szablonu działa jak dotąd.
- Pytanie na dziś (`questionOfDay`) to reszta z dzielenia numeru dnia przez długość listy: po kolei, na każdym
  urządzeniu to samo i bez niczego zapisanego na boku. Dodanie albo usunięcie pytania przesuwa więc kolejkę
  i może zmienić dzisiejsze. „Inne pytanie” pamięta urządzenie, na jeden dzień (`lib/question.ts`). „Odpowiedz”
  zakłada wpis z pytaniem jako cytatem, pustym wierszem i kursorem (`questionEntry`): cytat, bo składanie do pliku
  zna go w każdej postaci. Odpowiedź rozpoznaje `answerTo` po cytacie na początku dzisiejszego wpisu, czyli po
  brzmieniu pytania: poprawione pytanie albo zmieniony cytat zrywają to powiązanie i karta znów daje „Odpowiedz”.
  Przykładowe pytania (`STARTER_QUESTIONS`) trafiają do dziennika tylko po naciśnięciu przycisku. Szablony i pytania
  nie idą do Claude (nie ma ich w `filingContext`); gdyby miały iść, notka o prywatności zmienia się w tej samej zmianie.
- Okno „Ustawienia zbioru” dziennika mieści się na telefonie 375×762 na styk (686 px z 694, które zostają nad
  paskiem u dołu). Nowa pozycja w nim to pomiar w przeglądarce: podpowiedzi i wejścia do dalszych okien mają jeden
  wiersz opisu albo siedzą w menu przy polu, zamiast dokładać wiersze pod nim. „Szczegóły tekstu” są już wyższe
  niż ten ekran (1195 px treści w oknie o wysokości 701 px) i przewijają się w oknie; podpowiedź miejsc zostaje
  w menu przy polu, żeby ich nie wydłużać.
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
- Karta zapisku zapisuje treść przy wyjściu z pola, a zapis zmienia jej układ (znika komunikat o nieudanym
  przepisaniu). Przyciski karty nie zabierają więc polu fokusu przy naciśnięciu myszą (`keepFocus`
  w `components/Inbox.tsx`): inaczej przesuwają się między naciśnięciem a puszczeniem i kliknięcie przepada.
  Na telefonie nagłówek karty i jej działania mieszczą się każde w jednym wierszu: „Przepisz ponownie” i „Odrzuć”
  są tam samą ikoną, „Dopisz do tekstu” ma krótki napis, a „Odłóż do: …” stoi w ramce propozycji, której dotyczy.
  Pełną nazwę niesie `aria-label`, więc testy i sceny szukają tych przycisków po nazwie. Odtwarzacz nagrania
  trzyma się góry ekranu (`sticky`), dopóki widać kartę: długą treść da się czytać i słuchać jej naraz.
- Miejsca do sprawdzenia (`packages/core/src/doubts.ts`). Przepisujący kartki stawia `[?]` zaraz po słowie, którego
  nie jest pewien, a `[nieczytelne]` tam, gdzie nie odczytał nic (polecenie w `transcribePhotos`); kto zmienia te
  znaki w poleceniu, zmienia `DOUBT_WORD` i `DOUBT_GAP`. `doubtsOf` oddaje je razem ze słowem, którego dotyczą
  (`start`; łącznik i apostrof należą do słowa tylko między jego częściami), `acceptDoubt` zdejmuje sam znacznik,
  `replaceDoubt` zastępuje słowo razem z nim, a oba zabierają przy tym jeden sąsiedni odstęp (`cut`), żeby nie
  zostało „więcej , niż”. Z tego samego miejsca czyta panel „Źródło” (`nextDoubt`). Wszystko tam jest liniowe:
  liczy się przy każdym znaku wpisanym w zapisku.
- Treść zapisku w Zebranych (`components/CaptureText.tsx`) to zwykłe pole tekstowe o wysokości swojej treści
  (`fitHeight`): czyta się je razem ze stroną, bez przewijania w środku. Wysokość liczy się po każdej zmianie treści,
  po zmianie szerokości pola i po wczytaniu pisma; jsdom nie zna wysokości treści, więc tam pole zostaje przy
  wysokości z arkusza. Nad polem stoi pasek miejsc do sprawdzenia: fragment zdania z oznaczonym słowem, „Zgadza się”,
  „Popraw” albo „Wpisz” z polem w samym pasku, „Usuń znacznik”, strzałki i jedno „Cofnij”, które żyje, dopóki treść
  jest znak w znak tym, co zostawiła zmiana z paska. Zmiana z paska to zwykła zmiana treści karty (`onText`), więc
  zapisuje ją ten sam autozapis `capture.text-set`. Poprawka otwarta w pasku pamięta fragment, którego dotyczy
  (`fix.marked`), i przepada, gdy treść zmieni się pod nią (doszło przepisanie). Naciśnięcie fragmentu w pasku
  zaznacza miejsce w polu razem ze słowem, więc pisanie od razu je zastępuje.
- Te same miejsca są oznaczone w samej treści (`.doubt-mark`), a to, o którym mówi pasek, mocniej (`data-current`);
  kursor postawiony w oznaczonym słowie wybiera je w pasku (`follow`). Pole tekstowe nie umie niczego w sobie
  wyróżnić, a CodeMirror w każdej karcie to za dużo, więc oznaczenia rysuje warstwa leżąca na polu
  (`data-capture-marks`): ten sam tekst niewidocznym pismem, z tymi samymi klasami pisma i ramki co pole (`shape`),
  bez łapania myszy i palca. Oznaczenie nie ma odstępów ani ramki, tylko tło i cień, bo inaczej przesunęłoby słowa
  względem pola. Dwie rzeczy pilnują, żeby stało przy swoim słowie: iPhone ma w polu tekstowym własny, ukryty odstęp
  po bokach, więc mierzy go `hiddenInset` (`lib/area-inset.ts`: dwa słowa w polu i w zwykłym elemencie, różnica
  najmniejszej szerokości jednego wiersza), zamiast zgadywać z nazwy przeglądarki; a gdy warstwa i pole mimo to
  wychodzą różnej wysokości, czyli łamią wiersze inaczej, warstwa znika (`fit`): brak oznaczeń jest lepszy niż
  oznaczenie nie tego słowa. Wysokość treści pola mierzy się do tego bez jego najmniejszej wysokości i przy `rows={1}`.
  W Chromium pole i warstwa dają ten sam obraz piksel w piksel; na iPhonie nikt tego nie zmierzył. Okno porównania
  otwiera się przewinięte do miejsca z paska, a strzałki paska przewijają do następnego (`showDoubt`, położenie
  z oznaczenia w warstwie); na karcie strona zostaje w miejscu, bo pasek stoi nad polem.
- „Porównaj z kartką” (`components/CaptureCompare.tsx`, `components/SheetViewer.tsx`) to okno na cały ekran: kartka
  obok treści, na telefonie nad nią, z tym samym polem i paskiem co karta (`CaptureText` z `pane`; pasek nie
  przewija się tam razem z treścią). Okno nie ma własnej kopii treści: stan trzyma karta, więc autozapis
  i przepisanie, które dochodzi w trakcie (`joinBelow`), działają w nim bez drugiej drogi; karta szuka pola z kursorem
  po `data-capture-text`, bo pole jest raz na karcie, raz w oknie. Miniatura kartki otwiera to okno, a nie nową
  kartę przeglądarki, która w aplikacji zainstalowanej na telefonie wyprowadzała autora z aplikacji (odnośnik „w nowej
  karcie” został w oknie). Powiększenie to szerokość obrazu w procentach ramki, a przesuwanie to zwykłe przewijanie
  ramki; po zmianie powiększenia punkt pod palcem albo kursorem zostaje na miejscu (`anchor`). Dwa palce obsługuje
  ramka (`touchmove` bez `passive`, `touch-action: pan-x pan-y`), więc nie powiększa się cała strona; są też
  podwójne naciśnięcie, Ctrl + kółko, ciągnięcie myszą, przyciski i klawisze + − 0. Kartkę sfotografowaną bokiem
  autor obraca o ćwierć obrotu (przyciski, klawisze R i Shift + R). Obrót pamięta urządzenie pod skrótem pliku
  (`lib/turns.ts`, `skryba.sheet.turns`, najwyżej `TURNS_LIMIT` kartek): nie jest zdarzeniem i plik na serwerze
  zostaje, jaki był, a do modelu przy „Przepisz ponownie” idzie nieobrócony. Obraca sam styl (`TurnedImage`
  w `components/media.tsx`): przy ćwierci obrotu obraz stoi w ramce o odwróconych proporcjach, znanych dopiero po
  wczytaniu, i do tej chwili jest niewidoczny; w stałej ramce miniatury (`box`) wypełnia ją z zamienionymi bokami.
  Ten sam obrót mają miniatura na karcie i kartka w panelu „Źródło”, który też daje ją obrócić. Powiększenie
  i obrót niesie ramka kartki (`data-turn`), nie sam obraz. Pasek na kartce mieści obok przełączania kartek oba
  obroty dopiero od 368 px; węziej zostaje jeden, a poniżej 340 px ustępuje też odnośnik „w nowej karcie”. Nowy
  przycisk w tym pasku to pomiar z zapiskiem o kilku kartkach na 320 px. Wysokość kartki na telefonie
  (`clamp(10rem,36dvh,22rem)`) jest dobrana tak, żeby nagłówek, kartka i pole poprawki mieściły się nad klawiaturą
  iPhone'a bez śledzenia `visualViewport`: zmieniając ją, zmierz profil `keyboard`. Esc w polu poprawki porzuca
  poprawkę, a okno zostaje (`data-doubt-fix`); zamknięcie okna zapisuje treść. Wersja pokazowa ma do tego zapisek
  ze zdjęciem kartki i znacznikami (`c3`, `KARTKA`, `SHEETS` w `backend/demo.ts`); kartka jest rysowana w kodzie.
- Nagranie wybrane z pliku niesie w `capture.added` pole `recorded`: chwilę nagrania odczytaną
  w przeglądarce z metadanych MP4 (`mp4CreationTime` w `lib/media.ts`), w czasie urządzenia autora.
  Serwer oddaje ją jako datę i godzinę w `capture.suggested`, tak jak datę z kartki.
- Seria zdjęć (`components/PhotoCapture.tsx`): kartki ułożone w grupy, każda grupa to jedno
  `capture.added`. Z `split: true` serwer prosi Claude o podział na wpisy z własną datą
  (`transcribePhotos` w `apps/server/src/ai.ts`, paczki po kilka zdjęć) i dla każdego wpisu
  poza pierwszym sam dopisuje zapisek z `from` wskazującym serię. Klient nie może wysłać `from`.
- „Przepisz ponownie” na gotowym zapisku (`canRedo` w `components/Inbox.tsx`) idzie tym samym wejściem
  co ponowienie po błędzie (`processCapture`), a nowa treść staje pod obecną (`joinTranscript`).
  Seria, która ma już zapiski z `from`, nie dzieli się drugi raz (`alreadySplit` w `captures.ts`):
  z nowego odczytu zostaje tylko jej pierwszy wpis. Pierwszy zapisek serii trzyma wszystkie kartki,
  więc idą do Claude wszystkie; pytanie przed wysłaniem (`redoNote`) mówi, ile ich jest i co będzie
  z serią. Przycisk jest tylko wtedy, gdy serwer ma czym przepisać (`serverCan`, z `info`). Prośbę
  przyjmuje `CaptureProcessor.request`: zapisek od razu dostaje `capture.processing`, więc prośba
  w kolejce przeżywa restart, a gdy serwer jeszcze pracuje przy tym zapisku (czeka na propozycję
  zbioru), przepisanie rusza po niej (`again`), zamiast przepaść.
- „Dopisz do tekstu” (`AppendForm` w `components/Inbox.tsx`) pyta o miejsce: koniec, początek albo nagłówek
  (`appendText`, `headingsOf` w `packages/core/src/text.ts`; nagłówek obejmuje swoje podrozdziały), a potem
  otwiera tekst na dopisku (`go` z `at`). Miejsce z adresu bez zapytania schodzi z niego, gdy edytor je pokaże
  (`replaceRoute` w `WorkView.tsx`): inaczej wracałoby przy odświeżeniu i przy „wstecz”, choć tekst już jest inny.
  Zaznaczone zapiski (`BulkBar`) stają się jedną treścią w kolejności łapania (`joinedText`, `inCaptureOrder`)
  i wszystkie są odkładane do tego samego tekstu, więc każdy zostaje jego oryginałem. Zapiski z tej samej chwili
  (kartki jednej sesji zdjęć, wpisy wydzielone z serii) zostają w kolejności, w jakiej weszły do biblioteki:
  rozstrzyganie identyfikatorem ustawiałoby strony losowo. Karta trzyma poprawkę w swoim polu do wyjścia z niego,
  dlatego pasek bierze treść z kart (`CardHandle`), każe ją najpierw zapisać, a karta zgłasza, że jej pole
  przestało być puste (`onTextState`). Okno działania pamięta tylko identyfikatory wybranych zapisków i czyta je
  z biblioteki przy każdym rysowaniu, jak karta: propozycja, która doszła po otwarciu, wypełnia formularz, zapisek
  odłożony albo odrzucony na innym urządzeniu wypada (`bulk-gone`), a przepisywany ponownie chowa formularz
  (`bulk-held`). Gdy tekst już powstał albo dostał dopisek, odmowa przy odkładaniu zapisku nie zatrzymuje autora
  w formularzu (`fileAll`): drugie naciśnięcie podwoiłoby treść. Z tego samego powodu pamięć urządzenia zapisuje
  ostatni wybór dopiero potem i nie może przerwać działania (`remember`).
- „Dyktuj do tekstu” (`WorkView.tsx`, `CaptureSheet` z `dictate`) to zapisek z nagraniem, który niesie tekst,
  do którego go podyktowano (`into` w `capture.added`). Edytor trzyma tylko w pamięci, gdzie ma stanąć przepisana
  treść (`dictated`; miejsce przesuwa `mapPos`), a gdy zapisek jest gotowy, wstawia ją (`pieceAt` w `text.ts`:
  w środku wiersza zostaje w zdaniu, w pustym wierszu jest akapitem, po samym znaku listy, nagłówka, cytatu albo
  myślniku dialogu jest treścią tego wiersza: `MARKER_ONLY`), zapisuje osobną wersją o pochodzeniu `capture`
  (`captureNote`) i odkłada zapisek do tekstu. Wstawka jest osobnym krokiem „cofnij” (`isolateHistory` w `insert`).
  Gdy biblioteka nie przyjmie tej wersji, wstawka schodzi z tekstu poza historią (`retract` w `Editor.tsx`, dokładnie
  ten zakres; `setText` wybrałby inny i zepsuł późniejsze „cofnij”), a zapisek zostaje w Zebranych. Wyjście z tekstu, przeładowanie
  strony, nieudane albo puste przepisanie zostawiają zapisek w Zebranych; tak samo wczytana wersja (przywrócona,
  z innego urządzenia), która wymieniła fragment z miejscem czekającym na nagranie (`WatchedChange.gone`):
  przeliczona pozycja wskazywałaby przypadkowy punkt nowej treści. Serwer nie pyta Claude o zbiór dla zapisku
  z `into`, a jego odłożenie do tego tekstu nie jest przykładem decyzji autora (`filingContext`); datę i godzinę
  z pliku nagrania proponuje dalej. Taki zapisek, gdy zostanie w Zebranych, nie ma więc propozycji zbioru: karta
  mówi za to, do którego tekstu go dyktowano (o ile tekst nie jest w koszu), jej pierwszym działaniem jest
  „Dopisz do tekstu”, a `AppendForm` stawia ten tekst na początku listy. W testach serwer, który przepisuje nagrania, to
  `fakeServer({ transcription: true })` z `test/harness.tsx`.
- Statystyki powstają ze śladu pisania (`Library.activity`): `apply` dopisuje do niego
  zmianę liczby słów przy każdym zapisie, w podziale na godzinę (czas uniwersalny), tekst,
  urządzenie i źródło. Liczy je `packages/core/src/stats.ts`; dni i godziny przelicza na
  czas lokalny dopiero tam. Import i zapiski (źródła `import` i `capture`) liczą się tam pod
  własną datą i godziną tekstu (`Work.date`, `Work.time`); bez daty zostaje dzień zdarzenia,
  bez godziny — żadna, chyba że zapisek odłożono w dniu wpisu. Nowe pole wyliczane z historii
  i nowy rodzaj zdarzenia wymagają świeżej migawki u klientów ze starszą kopią: podnieś
  `SNAPSHOT_SCHEMA` w `apps/web/src/sync.ts`.
- Cele pisania są trzy (`dailyGoal`, `weeklyGoal`, `monthlyGoal` w `prefs.set`); `freeDays` to dni tygodnia,
  w które autor nie planuje pisać (0 = poniedziałek). Liczą je `writingGoals` i `streaks` w `stats.ts`:
  tydzień od poniedziałku, dni w czasie urządzenia, cała biblioteka bez filtrów widoku. Seria (`runs`) składa
  się tylko z dni z pisaniem: dzień wolny bez pisania jej nie przerywa i do niej nie wchodzi, więc bez dni
  wolnych liczby są takie jak dawniej. Siedmiu dni wolnych `validate` nie przyjmuje, a taka lista w starszym
  dzienniku znaczy „brak dni wolnych” (`freeWeekdays`).
- Limit tekstu (`Work.limit` z `work.updated`: liczba i jednostka — słowa, znaki ze spacjami albo strony po
  1800 znaków) liczy `limitState` w `text.ts`, a stopka edytora mówi o nim słowami (`components/limit.tsx`).
  Limit niczego nie blokuje. Tekst z limitem nie jest pusty (`isBlankWork`), więc nie znika sam.
- Cel rozdziału (`Work.goal` z `work.created` i `work.updated`, sama liczba słów) to co innego niż limit i cel
  książki (`ShelfGoal`). Liczy się tylko w rękopisie książki (`chapterGoalOf` w `shelves.ts`); poza nim leży
  przy tekście i czeka. Tekst z celem nie jest pusty. Mówią o nim konspekt, fiszka i stopka
  (`components/chapter-goal.tsx`); stopka mierzy naraz do jednej miary, a druga jest krótkim dopiskiem
  (`ChapterMeter`). W pliku Markdown cel i limit to wiersze `goal: 3000 words` i `limit: 1800 chars`,
  bez cudzysłowu (`measureOf` w `portable.ts`).
- Wykres postępu (`packages/core/src/progress.ts`, `components/BookProgress.tsx`, zdania w `lib/progress.ts`)
  liczy, jak rosły rozdziały, które dziś tworzą rękopis: sumuje cały ich ślad pisania, także wpisy `restore`
  i `move`, których statystyki nie liczą, bo bez nich podzielony rozdział skracałby książkę. Krzywa kończy się
  zawsze dokładnie na dzisiejszej sumie rękopisu; różnicę między śladem a tekstem (tekst z odpowiedzi Claude)
  stawia w dniu powstania tekstu. Pilnuje tego test na całej bibliotece pokazowej. Tempo to ostatnie
  czternaście dni kalendarzowych, a poniżej trzech dni historii żadne.
- Próg wydatków na Claude (`prefs.aiBudget`, dolary z dokładnością do centa) to ostrzeżenie, nie blokada:
  serwer niczego nie odmawia. `aiBudget` w `stats.ts` liczy koszt z `ai.used` w miesiącu kalendarzowym
  urządzenia i poziomy 80% i 100%. Mówią o nim statystyki Claude, ustawienia, `BudgetNote` przy przycisku
  wysyłki każdego narzędzia Claude (`components/budget.tsx`; nowe narzędzie też ją dostaje) i komunikat,
  który pada raz na próg, miesiąc, wartość progu i urządzenie (`lib/budget.ts`). Dopóki `BudgetNote` stoi na
  ekranie, komunikat o tym samym schodzi i nie pada (`budgetOnScreen`): na telefonie leżał na treści narzędzia.
- Czas pisania: `work.revised` niesie `seconds`, czyli czas, w którym autor naprawdę pisał w tym widoku
  edytora od poprzedniego zapisu. Edytor mówi w `onChange`, czy zmiana przyszła od autora (`typed`:
  transakcja z `userEvent`), a `WorkView` sumuje odstępy między takimi zmianami, każdy najwyżej minutowy
  (`lib/writingtime.ts`). Czas niosą tylko zapisy o pochodzeniu `editor`; przyjęta poprawka Claude go nie
  zabiera, zostaje dla następnego zapisu z edytora. Autozapisy sklejane w kolejce sumują sekundy (`dispatch`
  w `sync.ts`). Brak pola znaczy „nie mierzono”, nie zero: statystyki mówią, od którego dnia czas jest
  liczony (`writingTimeSince`), i nie pokazują zer jako pomiaru.
- Podsumowanie roku (`yearSummary` w `stats.ts`) ma adres `#/statystyki/<rok>` i jest tym samym oknem
  statystyk (`StatsView` z `year`). Liczy całą bibliotekę bez filtrów, rok bieżący do dziś, a serię tylko
  z dni tego roku. Zmiana roku zastępuje adres (`replaceRoute`), więc „wstecz” wraca do statystyk.
- Pliki dla arkusza robi `packages/core/src/csv.ts`: `csv` (znacznik BOM, średnik, CRLF, przecinek
  dziesiętny, cudzysłów tam, gdzie trzeba, i apostrof przed tekstem, który arkusz wziąłby za formułę),
  `writingCsv` (dzień po dniu z zakresem i filtrami widoku; części według źródła dają razem słowa dnia,
  bo zaokrągla je `roundToTotal` w `stats.ts`) i `aiUsageCsv`. Nowa kolumna idzie przez `csv`, nigdy przez
  własne sklejanie napisów. Czas w pliku jest pusty przed pierwszym dniem pomiaru.
- Przypomnienie o pisaniu to plik kalendarza z `packages/core/src/calendar.ts` (`reminderCalendar`): jedno
  powtarzane zdarzenie z alarmem, CRLF, wiersze łamane po 75 bajtach między znakami, stały `REMINDER_UID`,
  godzina bez strefy, `RRULE` z `BYDAY` bez dni wolnych. Początek jest pierwszym dniem pisania, w którym
  godzina jeszcze nie minęła, bo musi sam być jednym z powtórzeń. Godzina to ustawienie urządzenia
  (`reminder` w `lib/prefs.ts`). Skryba nie wysyła powiadomień: push wymaga usługi i kluczy, czyli decyzji
  właściciela.
- Urządzenia dostają zdarzenia w kolejności numerów: `Engine.deliver` kolejkuje to, co słuchacz
  dopisze w trakcie rozsyłania (np. „przepisuję” zaraz po nowym zapisku). Kopia w przeglądarce
  składa je tylko po kolei; numer przed czasem czeka, a zgubioną zmianę naprawia migawka
  (`resync` w `apps/web/src/sync.ts`).
- Serwer odtwarza dziennik przy starcie jednym przebiegiem (`replay` w `packages/core/src/state.ts`). `apply` kopiuje
  spis tekstów przy każdym zdarzeniu, co przy całym dzienniku rośnie z kwadratem jego długości; w `replay` zapis
  idzie przez `put` wprost do spisu, który ten przebieg sam założył (`fresh`), a stan podany na wejściu i obiekty
  nietkniętych tekstów zostają te same. Stąd reguła dla `apply`: zapis do spisu (`put`) jest ostatnim krokiem
  zdarzenia, po wszystkim, co może rzucić błąd, bo zdarzenie odrzucone w połowie zostawiłoby w odtwarzanym stanie
  ślad, którego `apply` po jednym nie zostawia. Pilnuje tego `packages/core/test/replay.test.ts`: dziennik ze
  wszystkimi rodzajami zdarzeń i kilka tysięcy zdarzeń zepsutych pole po polu mają dać to samo obiema drogami.
  Nowy przypadek w `apply` dopisuj też do dziennika w tym teście.
- Biblioteka, którą widzi aplikacja, to stan serwera z nałożoną kolejką (`optimistic` w `sync.ts`). Liczy się raz
  dla pary: stan i kolejka; zmiana dopisana na końcu kolejki nakłada się na policzoną już bibliotekę, a każda inna
  zmiana kolejki albo stanu (potwierdzenie z serwera, zastąpiony autozapis) składa kolejkę od początku. Działa to
  tylko dlatego, że `base` i `pending` są zawsze zastępowane nowym obiektem, nigdy zmieniane w miejscu: nowe
  miejsce, które rusza kolejkę, też przypisuje nową tablicę.
- Kolejka zmian urządzenia (`pending` w `apps/web/src/sync.ts`) idzie na dysk przy każdej zmianie.
  Zapis do IndexedDB może nie zdążyć przed zamknięciem strony, więc gdy strona schodzi z ekranu,
  do `localStorage` trafia wpis ratunkowy (`Rescue`): kolejność całej kolejki (`order`), zdarzenia,
  których dysk jeszcze nie ma (`tail`), i te, które z kolejki zeszły, a na dysku jeszcze są
  (`dropped`). `absorb` składa z dysku i z wpisu kolejkę w dawnej kolejności; samego wpisu, bez
  kolejki z dysku, nie wolno wczytać. Każda karta ma własną kolejkę i blokadę Web Locks; kolejkę
  zamkniętej karty przejmuje inna (`adoptLeftovers`). Start czeka na odczyty z dysku, nigdy na zapis,
  a z blokadami kart najwyżej `DISK_WAIT_MS`: WebKit trzyma całą bazę IndexedDB pod transakcją strony, którą
  uśpił (tej, z której autor wyszedł do logowania), i odczyty nowej strony nie kończą się wtedy błędem, tylko
  czekają, czasem wiele minut. Po tym czasie aplikacja otwiera się z migawki serwera (`diskIsSilent`, komunikat,
  `SyncState.diskSilent`), każda zmiana idzie także do `localStorage`, a odczyty kończą się w tle: kopia z dysku
  otwiera aplikację tylko, gdy serwer jeszcze tego nie zrobił, a zmiany po zamkniętych kartach wchodzą jak przy
  każdym późniejszym przeglądzie. Z tego samego powodu strona schodząca z ekranu (`persistNow`) nie zaczyna
  zapisu kolejki, która się nie zmieniła: każda zmiana kolejki sama zleca zapis, więc nowe miejsce, które ją
  zmienia, też woła `saveQueue`.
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
  otwiera kanału na żywo (`blocked` w `Backend.connect`). Narzędzie ze stopką (`footer` w `Panel`,
  na przykład pole pytania w „Zapytaj”) podaje jej wysokość w `--panel-footer`, a komunikat staje nad
  nią, zamiast zakrywać pole, w którym autor pisze (`App.tsx`).
- Autor ma coś w toku (niezapisany akapit, otwarty zapisek, nagranie): zgłasza to `hold` albo
  `useHold` z `apps/web/src/lib/busy.ts`. Aplikacja nie przeładowuje się sama, dopóki `isBusy()`.
- Model i głębokość rozumowania wybiera autor (`prefs.set` z polem `ai`, raz dla wszystkich
  zadań albo osobno dla każdej grupy z `AI_TASKS`). Lista modeli, grup i domyślnych poziomów jest
  w `packages/core/src/assistant.ts`; serwer pyta o nie przy każdym wywołaniu (`Ai.choice`).
  Nowe wywołanie Claude podaje `task`, nie własny poziom namysłu. Odpowiedzi narzędzi wracają
  przez `slowJson` w `apps/server/src/http.ts`, bo pośrednik przed serwerem zrywa ciche połączenia.
  Gdy wychodzi nowsze wydanie modelu w tej samej cenie, zastępuje poprzednie na liście `AI_MODELS`,
  a poprzednie trafia do `AI_SUCCESSORS`: dziennik i kolejki urządzeń mogą dalej nieść stary
  identyfikator, więc `validate` go przyjmuje, a `apply` i `aiChoice` zamieniają na następcę.
  Przy takiej zmianie dopisz ceny w `AI_PRICES` (`packages/core/src/pricing.ts`), także dla modeli, na które
  API przechodzi po odmowie, i sprawdź identyfikatory w Models API (u OpenAI w dokumentacji modeli) zamiast je zgadywać; droższe długie prośby ma `AI_LONG_PROMPT`.
  Z tej samej tabeli serwer liczy `ai.used`, a okno sprawdzania rozdziałów szacuje koszt (`estimateCost`):
  od krótkiej odpowiedzi do odpowiedzi dociągniętej do `AI_MAX_TOKENS`. Szacunek to zawsze przedział.
  Jedno wywołanie bywa kilkoma płatnymi podejściami (model odmówił, odpowiedział następny):
  `billedAttempts` zapisuje `ai.used` dla każdego, które API policzyło, w cenie jego modelu.
- Modele są od dwóch firm (`AI_PROVIDERS`), a czyj jest model, mówi jego nazwa (`aiProviderOf`). „Claude” w tym
  pliku i w komentarzach kodu znaczy zwykle model wybrany do zadania, także GPT. `Ai` układa każdą prośbę raz,
  w kształcie Messages API (`ModelRequest`); `askClaude` wysyła ją wprost, a `apps/server/src/openai.ts` przekłada
  na Responses API. Nowe narzędzie nie wie więc, kto je wykona, ale nowy rodzaj bloku trzeba dopisać w `contentOf`.
  Trzy rzeczy w `openai.ts` są celowe: `store: false` (bez tego OpenAI trzyma treść co najmniej 30 dni), jawne
  znaczniki pamięci podręcznej (domyślny tryb dopłaca za zapis całej prośby; stoją na każdym bloku aż do ostatniego
  oznaczonego, bo OpenAI szuka zapisu tylko w miejscach ze znacznikiem i porównuje początek razem z nimi) i czytanie strumienia bez
  `responses.stream`, który na odpowiedzi urwanej w połowie rzuca błąd, zanim policzymy jej koszt.
  Bez połączenia z firmą wybranego modelu zadanie kończy się błędem 503 i nigdy nie przechodzi na drugą firmę: o tym,
  komu trafiają teksty, decyduje autor. Zdanie w interfejsie przy konkretnym narzędziu nazywa odbiorcę przez
  `assistantName(zadanie)` (`apps/web/src/lib/assistant.ts`: „Claude” albo „GPT”, oba nieodmienne), a zdanie
  o wszystkich zadaniach naraz (koszt, statystyki, historia) mówi „AI”. Narzędzie pyta o dostępność przez
  `useAiBlocked(zadanie)`, nie przez samo `info.ai.available`. `KEPT_ANSWER_SOURCE` zostaje „odpowiedź Claude” także
  dla GPT, bo to znacznik leżący w dziennikach.
- Połączenia z dostawcami (`apps/server/src/providers.ts`, `views/SettingsProviders.tsx`). Do każdej firmy są dwie
  drogi (`AI_CHANNELS`): klucz API albo subskrypcja autora. Klucz wpisany w aplikacji i wybór drogi leżą w pliku
  `providers.json` w katalogu danych (tryb 0600), nigdy w dzienniku zdarzeń: dziennik idzie na każde urządzenie
  i do kopii biblioteki. Serwer klucza nie oddaje, pokazuje końcówkę; klucz z aplikacji wygrywa ze zmienną serwera,
  a przed zapisem serwer pyta dostawcę o listę modeli (`Ai.checkKey`; odrzucony nie zastępuje działającego).
  Subskrypcji Skryba nie obsługuje własnym protokołem: `subscription.ts` uruchamia oficjalne narzędzie firmy
  (`claude -p`, `codex exec`) z katalogiem logowania w `ai/claude` i `ai/codex` katalogu danych, bez narzędzi,
  ustawień i pamięci rozmów, w pustym katalogu tymczasowym, i bez zmiennych z kluczami (`KEY_VARIABLES`), które
  przełączyłyby narzędzie z subskrypcji na klucz. Prośba jest ta sama co dla klucza (`ModelRequest`); rozmowa idzie
  jedną wiadomością (`oneMessage`), a polecenia zadania do Codeksa w treści prośby, bo własnych poleceń tego
  narzędzia nie da się trwale zastąpić. Ta droga nie ma znaczników pamięci podręcznej ani przejścia na inny model
  po odmowie; zużycie zapisuje `ai.used` z tokenami, kosztem zero (`Attempt.free`) i polem `worthUsd`: tyle ta
  prośba kosztowałaby według cennika API. To miara zużycia planu, nie wydatek: `aiStats` niesie ją osobno
  (`worthUsd`), a `aiMonthCost` i próg wydatków jej nie liczą. Statystyki, Ustawienia i plik CSV pokazują ją obok
  kosztu, nigdy w nim, i tylko tam, gdzie coś poszło przez subskrypcję. Logowanie do ChatGPT prowadzi
  `codex app-server` (`codex-rpc.ts`: kod urządzenia albo adres powrotu wklejony przez autora, odpytywany tylko
  pod stałym adresem narzędzia). Logowania do claude.ai aplikacja nie prowadzi i nie wolno tego dodać: Anthropic
  nie pozwala cudzym programom oferować logowania claude.ai ani trzymać jego żetonów, więc aplikacja podaje
  polecenie dla terminala serwera i tylko czyta stan (`claude auth status`). Stan narzędzi serwer pamięta
  (`probes`), bo `channel` jest pytany przy każdym zadaniu: odświeża go start (`warm`), wejście w Ustawienia,
  `/api/info` co minutę i prośba, która wróciła z „niezalogowany” (`recheck`). Polecenie logowania Claude
  przełącza się samo na konto usługi (`sudo -H -u …`), gdy serwer działa na koncie bez powłoki (`serviceAccount`):
  logowanie z konta administratora zostawia pliki, których serwer nie przeczyta.
  Limit planu (`AiLimits`, `apps/server/src/limits.ts`) serwer trzyma tylko w pamięci: Codex odpowiada na pytanie
  (`account/rateLimits/read`, najwyżej raz na minutę i tylko gdy autor patrzy na Ustawienia), a Claude Code mówi
  o limicie wyłącznie przy okazji prośby (wiersz `rate_limit_event`), więc stan Claude bywa dawny i karta to mówi
  (`windowLine` w `apps/web/src/lib/limits.ts`: okno, które się tymczasem odnowiło, nie udaje bieżącego). Okno
  o nazwie, której serwer nie zna, nie jest pokazywane. Salda konta API żadna z firm kluczowi nie podaje: karta
  prowadzi do strony rozliczeń (`AI_PROVIDER_META.billing`) i pamięta do pierwszej udanej prośby, że firma odmówiła
  z braku środków (`AiError.reason === "funds"`, `key.noFunds`; status 503, więc seria rozdziałów staje). Urządzenie zna drogę z
  `info.ai.channels` (`serverChannel`, `viaSubscription`): gdzie mowa o koszcie przed wysłaniem, subskrypcja
  dostaje zdanie o limicie planu zamiast szacunku. Po każdej zmianie w grupie „Dostawcy” aplikacja pyta o `info`
  od nowa (`Sync.reloadInfo`). W testach narzędzia udają dwa małe programy z `apps/server/test/tools.ts`.
- Modele dopisane przez autora to pole `custom` w `prefs.set` (`AiPrefs.custom`, najwyżej `MAX_CUSTOM_MODELS`):
  sama nazwa u dostawcy, a czyj jest model, mówi ta nazwa (`aiProviderOf`), jak przy liście Skryby. Kto pokazuje
  albo wybiera modele, pyta `aiModels(prefs)` i `aiModelName`, nie samo `AI_MODELS`. Model, który tymczasem wszedł
  na listę Skryby, i powtórzenie `cleanAiPrefs` zdejmuje po cichu, zamiast odrzucać całe ustawienia. Cennika
  takiego modelu Skryba nie zna: koszt liczy według modelu domyślnego serwera.
- Korekta i spójność wielu rozdziałów (`views/BookCheck.tsx`, seria w `lib/bulk.ts`, wyniki w `lib/results.ts`,
  plan i tło w `packages/core/src/preceding.ts`). Serię prowadzi urządzenie, poza drzewem widoków: rozdział po
  rozdziale, przez te same wejścia co narzędzie przy jednym tekście, więc serwer o serii nic nie wie i nic z niej
  nie trafia do dziennika poza `ai.used`. Jedno zapytanie naraz i jedna seria naraz. Błąd rozdziału nie zatrzymuje
  reszty; błąd, który rozdziału nie dotyczy (brak sieci, logowanie, limit, brak klucza, dwa błędy serwera z rzędu),
  wstrzymuje serię, zamiast psuć każdy następny. Po powrocie sieci seria rusza sama, ale tylko raz przy tym samym
  rozdziale: urwane zapytanie mogło już kosztować. O powrocie sieci mówi tylko kanał na żywo (`link`), a zapytanie
  do Claude jest osobnym, długim połączeniem: pośrednik potrafi zerwać je samo, przy stojącym kanale, i wtedy żadnego
  „wróciło” nie będzie. Seria ponawia więc taki rozdział po chwili sama (`retrySoon`, `RETRY_MS`), z tą samą granicą
  jednego razu; zegar ponowienia gaśnie, gdy seria rusza (`begin`), bo inaczej wysłałby rozdział trzeci raz po
  wznowieniu ręką autora. Rozdziały sprawdza tuż przed wysłaniem (`skipReason`: kosz,
  inny zbiór, notatka, pusty), a za książką, której zmieniono nazwę, idzie (`followShelf`). Seria zgłasza zajętość
  (`hold`), więc aplikacja się pod nią nie przeładuje; przeładowanie przez autora kończy serię, wyniki zostają.
  W wersji pokazowej pierwsza korekta i pierwsza ocena spójności jednego rozdziału (`FLAKY_CHAPTER`
  w `backend/demo.ts`) po każdym wczytaniu strony kończy się błędem, także w panelu przy samym tekście: seria ma
  dzięki temu nieudany rozdział do pokazania, a sceny `ksiazka-sprawdzanie*` na tym polegają.
- Tło spójności (`precedingChapters`) liczy ten sam kod na serwerze i na urządzeniu, więc zapowiedź w oknie mówi
  to, co naprawdę pójdzie. Najbliższe rozdziały idą całe, dalsze jako streszczenia autora, a te bez streszczenia
  są wymienione w `omitted`. Granica przesuwa się skokami (`CONTEXT_STEPS`), a serwer dzieli tło na bloki ze
  znacznikami pamięci podręcznej (`precedingBlocks` w `ai.ts`): granica ruszana z każdym rozdziałem kazałaby za
  każdym razem płacić za całe tło od nowa. Odpowiedź niesie `context`, czyli co poszło; odpowiedź bez tego pola
  jest z serwera sprzed tej funkcji i aplikacja to mówi.
- Wyniki korekty i spójności (`lib/results.ts`) leżą na urządzeniu w osobnej bazie IndexedDB (`skryba-wyniki`,
  otwierana przez `openDatabase` z `lib/kept-disk.ts`), także te z panelu przy jednym tekście. Jeden, ostatni wynik
  na tekst i narzędzie, najwyżej `RESULTS_LIMIT`. To pamięć podręczna: odmowa dysku zostawia wynik w pamięci karty
  i nic więcej. Czy wynik dotyczy dzisiejszej treści, mówi jej odcisk (`printOf`), a przyjęta poprawka przesuwa go
  razem z tekstem (`markDone`), więc „zmieniony” znaczy: zmieniony przez autora. Ocena samego zaznaczenia nie jest
  zapamiętywana. Zapytanie w drodze też jest pamiętane poza panelem (`during`, `waiting`): panel otwarty ponownie
  dalej czeka na odpowiedź, zamiast dać autorowi zapłacić drugi raz. Wersja pokazowa i jsdom trzymają wyniki w pamięci karty (`volatile`).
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
- Zapytanie zawęża też etap pracy i miejsce w książce (`etap:`, `rola:`); nazwy, które autor może
  wpisać, są w `STATUS_NAMES` i `ROLE_NAMES` w `query.ts`, więc nowy etap albo rola potrzebuje tam nazwy.
  Nieznana nazwa po `etap:` albo `rola:` zamienia cały zapis w zwykłe słowa, żeby „rola:ojca” czegoś szukało.
  Etykieta bez cudzysłowu pasuje po początku nazwy, w cudzysłowie (`#"biała noc"`) tylko cała; przegląd
  etykiet (`tagCounts` w `shelves.ts`) łączy pisownie tak samo jak wyszukiwarka (`fold`).
  Filtr listy w dzienniku i w teczce to ta sama wyszukiwarka zawężona do zbiorów widoku (`filterWorks`
  w `apps/web/src/lib/search.ts`): mówi tylko, które teksty pasują, a kolejność zostaje taka, jaką
  ma lista. O poprawionej literówce i o filtrze bez wyników mówi `FilterNote` (`components/shelf.tsx`).
  `parseQuery` uznaje samo wykluczenie (`-cisza`) za puste pytanie, bo okno wyszukiwania nie ma wtedy
  czego pokazać; filtr listy ma, więc `filterWorks` sam zdejmuje z takiego pytania `empty`.
- Pytanie do całej biblioteki (`apps/server/src/library.ts`) to dwa wywołania Claude: najpierw słowa
  do szukania, potem odpowiedź z fragmentów, które wybrała ta sama wyszukiwarka (`findPassages`).
  Do Claude idą tylko te fragmenty, nigdy cała biblioteka. Cytat ze źródła jest sprawdzany w tekście
  (`locateQuote`); niedosłowny znika, zostaje wskazanie miejsca. Dopytanie przechodzi przez oba wywołania
  od nowa: pierwsze dostaje rozmowę, żeby ułożyć słowa do pytania, które samo ich nie niesie („a w drugim
  rozdziale?”), a do fragmentów znalezionych teraz serwer dokłada te spod miejsc, na które wskazała
  poprzednia odpowiedź (`carry`). Urządzenie przysyła tylko te miejsca (`workId`, `at`); fragmenty serwer
  wycina sam, ze swojej biblioteki i w granicach zawężenia do zbiorów.
- Rozmowa z Claude (`packages/core/src/conversation.ts`). API niczego nie pamięta, więc dopytanie niesie
  wcześniejsze pytania i odpowiedzi. `conversationWindow` wybiera z nich koniec, który mieści się w limicie,
  tak samo na urządzeniu (które mówi autorowi, od którego miejsca Claude rozmowy już nie dostaje) i na
  serwerze (który nie ufa temu, co przyszło). Odpowiedź oddaje w `earlier`, ile wymian serwer uwzględnił:
  serwer sprzed dopytań tego pola nie zna i aplikacja mówi wtedy pod odpowiedzią, że rozmowa nie została
  uwzględniona. Przy pytaniu o tekst rozmowa to kolejne wiadomości, tekst idzie zawsze w obecnej postaci,
  a polecenie systemowe jest to samo dla pierwszego pytania i dla dopytań. Rozmowę o tekście trzyma
  `useAskTalk` w `WorkView` (żyje, dopóki tekst jest otwarty, także przy zamkniętym panelu), a rozmowę
  z biblioteką `lib/libraryTalk.ts` poza drzewem widoków (żyje do przeładowania strony, więc zostaje po
  otwarciu źródła). Obie pamiętają jedną zastąpioną rozmowę do przywrócenia i zgłaszają zajętość.
  Odpowiedź, na którą nikt już nie czeka, przepada; pusta odpowiedź jest błędem, nie odpowiedzią.
  Klawisze z karty rozmowy w wyszukiwarce nie wychodzą do widoku wyszukiwania (`keepKeys`
  w `components/LibraryTalk.tsx`), także z okna otwartego z tej karty: zdarzenia Reacta idą przez
  portal do przodków, więc Ctrl+Enter w oknie zadałby nowe pytanie pod spodem.
- Odpowiedź Claude jako notatka (`apps/web/src/lib/keep.ts`, `components/KeepAnswer.tsx`): `work.created`
  z pochodzeniem `ai` i polem `source` równym `KEPT_ANSWER_SOURCE`. Tekst założony z pochodzeniem `ai`
  nie zostawia śladu pisania (`apply`), więc statystyki nie liczą słów Claude jako pisania autora;
  poprawka przyjęta z korekty (`work.revised` z `ai`) liczy się jak dotąd. Notatka mówi w pierwszym
  wierszu, czyje to słowa, a historia podpisuje jej pierwszą wersję „odpowiedź Claude” (`originLabel`).
  To, czy odpowiedź jest zachowana, liczy się z biblioteki (tekst o tym identyfikatorze istnieje poza
  koszem), nie z pamięci panelu: notatkę odrzuconą przez serwer albo wyrzuconą da się zachować znowu.
  Zachowana odpowiedź jest zwykłym tekstem, więc wyszukiwarka ją znajduje: fragment z niej idzie do
  Claude oznaczony (`Passage.kept`, dopisek `rodzaj` we fragmencie), a lista źródeł mówi to autorowi.
- Propozycja opisu tekstu (`packages/core/src/proposal.ts`, `Ai.describe`, `components/Proposal.tsx`):
  jedno wywołanie oddaje tytuł, streszczenie i etykiety, a `cleanProposal` porządkuje je tak samo na
  serwerze i w wersji pokazowej (pisownia etykiet biblioteki, bez tych, które tekst już ma, najwyżej pięć).
  Nazwy etykiet biblioteki i rodzaj zbioru serwer liczy sam; urządzenie przysyła tylko tekst z edytora.
  Propozycja niczego nie zmienia: staje przy polach „Szczegółów tekstu”, a pole zmienia dopiero naciśnięcie
  autora i dopiero „Zapisz” trafia do biblioteki. Pole z treścią propozycja może tylko jawnie zastąpić,
  etykiety tylko dopisuje. Tytuł, streszczenie i etykiety idą w oknie za biblioteką, dopóki autor ich nie
  ruszy (`useFollowing` w `WorkView.tsx`), a zapisują się tylko wtedy, gdy różnią się od tego, co miał
  przed sobą, zaczynając: zmiana z innego urządzenia nie ginie pod polem, którego autor nie zmienił.
- Testy wywołań Claude nie dotykają prawdziwego API. W aplikacji odpowiedzi na pytania o tekst podstawia
  `fakeClaude` z `apps/web/test/harness.tsx`; testy serwera stawiają API Anthropic na niby
  (`apps/server/test/claude.ts`; OpenAI w `openai.test.ts`) i widzą całe żądanie, które SDK wysyła: polecenia,
  wiadomości i wymagany kształt odpowiedzi.
- Ustawienia są dwojakie: wspólne dla urządzeń (zdarzenie `prefs.set`, np. dzienny cel)
  i lokalne dla urządzenia (`apps/web/src/lib/prefs.ts`: paleta, skład tekstu w edytorze, godzina
  przypomnienia). Lokalne czyta się z pamięci przeglądarki raz, przy wczytaniu modułu (`read`), i ten
  odczyt łapie własne błędy: stoi więc po wszystkim, czego używa, a tego, że ustawienia naprawdę wracają,
  pilnuje test w `apps/web/test/reminder.test.tsx`.
- Miejsce autora też jest lokalne dla urządzenia (`apps/web/src/lib/place.ts`): ostatni widok
  i położenie w ostatnio otwieranych tekstach. Adres strony (`#/…`) zawsze wygrywa; pamięć
  działa tylko, gdy aplikacja startuje bez adresu (ikona na ekranie telefonu, powrót
  z logowania) albo z oknem nad widokiem. Adres tekstu, którego kopia na urządzeniu nie zna,
  czeka na serwer (`caughtUp` w `apps/web/src/sync.ts`), zanim zostanie uznany za nieistniejący.
  Adres tekstu może nieść miejsce (`m`), także bez zapytania; wygrywa ono z zapamiętanym.
- Adres zmienia się od razu, a zdarzenie o tym (`hashchange`) przychodzi chwilę później: przez ten czas
  na ekranie stoi jeszcze stary widok z jego zegarami. Kod, który poprawia adres z opóźnieniem albo po
  narysowaniu (`replaceRoute` w zegarze albo w efekcie), sprawdza więc najpierw w `currentRoute()`, czy adres
  jest dalej jego: inaczej cofa przejście, które autor właśnie zrobił (zapis zapytania w `views/Search.tsx`,
  zdejmowanie miejsca z adresu tekstu w `WorkView.tsx`).
- Pamięć wizyty (`apps/web/src/lib/visit.ts`). Widok pod spodem jest po każdej zmianie adresu rysowany od nowa,
  więc to, do czego „wstecz” ma wrócić, leży pod wpisem historii przeglądarki: każdy wpis ma w `history.state`
  znacznik (`Step.id`, `currentVisit` w `router.ts`), a `App` podaje widokowi znacznik jego wpisu (`VisitContext`;
  okno nad widokiem ma własny wpis, więc nie zmienia tego, co pamięta widok pod nim). `Page` trzyma tam przewinięcie
  (`useVisitScroll`), a widok stan, który ma wrócić razem z nim (`useVisitState`: filtr listy, miesiąc i dzień
  kalendarza, zakładka książki, kolejność i etap w teczce). Nowe przejście (odnośnik, zakładka u dołu, `go`) to
  nowy wpis, więc zaczyna od początku; `replaceRoute` na zwykły widok też daje nowy znacznik. Pamięć żyje w karcie
  i ma granicę (`VISITS_LIMIT`). Strzałka „wróć” (`PageHeader`, nagłówek tekstu, także po „Do kosza”) cofa historię,
  gdy widok, do którego prowadzi, leży tuż pod spodem (`Step.from`, `goBackTo`, `backOnClick`), inaczej jest zwykłym
  odnośnikiem; w tekście strzałka bierze każdą listę z tym tekstem, a odnośnik z nazwą zbioru tylko ten zbiór
  (`listBehind` w `WorkView.tsx`). Cofnięcie historii trwa chwilę: przez ten czas adres jest dawny (`isReturning`),
  a test, który zaraz potem zmienia adres, czeka najpierw na powrót. Nowy stan listy, po którym autor trafia
  do tekstu, bierz z `useVisitState`; filtr, który wraca, musi dać się wyłączyć także wtedy, gdy nic już do niego
  nie pasuje (etap bez tekstów w teczce). Okno wyszukiwania ma wizytę własnego wpisu (`App` podaje ją oknom nad
  widokiem osobno), a pisane zapytanie zastępuje adres tego samego wpisu, więc wizyta zostaje: pod nią leżą
  przewinięcie wyników, rodzaj, zbiór, kolejność, „też w koszu”, długość listy i wybrany wynik, a zapytanie niesie
  adres. Okno otwarte z zapytaniem z adresu nie liczy go jako pisanego (`typed` w `views/Search.tsx`): wyniki są
  od razu ostateczne, a to, co wróciło z wizytą, nie jest zerowane (`shownFor`); zeruje je dopiero zmiana zapytania
  albo filtra. Odnośnik z szukanym słowem nad tekstem cofa do wyników tak jak strzałka do listy.
- Okno nad widokiem (ustawienia, statystyki, wyszukiwanie) zamyka `closeOverlay`
  z `apps/web/src/lib/router.ts`, nie `go`: inaczej „wstecz” otwierałoby je z powrotem. Stronę
  przeładowuje tylko `apps/web/src/lib/update.ts`, i tylko gdy nic nie jest w toku (`isBusy`),
  a zmiany autora leżą na urządzeniu (`sync().saved()`). Otwarte okno (`Modal`) samo zgłasza zajętość.
  Naciśnięcie komunikatu u dołu ekranu (`data-notice`) nie zamyka okna (`keepOpenForNotice`)
  i nie zabiera myszą fokusu z miejsca, w którym autor pisze (`App.tsx`).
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
- Wejście z innych aplikacji (`apps/web/src/lib/shared.ts`): manifest ma `share_target` i `shortcuts`
  (`vite.config.ts`; nazwy pól adresu w `lib/share-params.ts`, wspólne dla manifestu i aplikacji). System otwiera
  aplikację zwykłym adresem z zapytaniem, a taki adres może też podsunąć cudza strona odnośnikiem, razem
  z logowaniem autora. Dlatego udostępniona treść niczego sama nie zapisuje: `catchShared` wkłada ją do szkicu
  nowego zapisku (`lib/draft.ts`), zdejmuje pola z adresu i każe otworzyć okno zapisku (`takeCaptureRequest`),
  a zapisek powstaje dopiero po „Zapisz w Zebranych”. Nie dodawaj tu drogi, która zapisuje bez naciśnięcia autora.
  Do szkicu wchodzi tyle, ile mieści zapisek (`MAX_TEXT`); z dłuższej treści zostaje początek z tytułem i adresem
  strony, a aplikacja mówi o tym komunikatem (`CaptureRequest.cut`), bo przycięcie po cichu wygląda jak całość.
  Adres z treścią nie wychodzi z urządzenia tylko wtedy, gdy stronę podaje service worker; bez niego idzie
  do pośrednika i serwera, które długi adres odrzucą.
  Wersja pokazowa nie ma manifestu (`disable: demo`), więc nie staje w „Udostępnij”. iPhone tego nie obsługuje.
- Telefon. Strona ma `viewport-fit=cover`, więc sama odsuwa treść od wycięcia ekranu i paska u dołu
  iPhone'a: `safe-top`, `safe-bottom` i `safe-x` w `styles.css`, a menu, listy wyboru i dymki przez
  `EDGE_PADDING` z `apps/web/src/lib/edges.ts` (Radix przyjmuje odstęp w pikselach). Okno na środku ekranu
  (`Modal`) ma wysokość z `window-fit`: najwyżej 92% ekranu i nigdy w pasie u dołu. Lista wyboru na ekranie
  dotykowym otwiera się przy polu (`popper`), bo tylko tak ułożona liczy się z tym odstępem. Pole do pisania
  ma na ekranie dotykowym pismo co najmniej 16 px (`pointer-coarse:text-base`, w edytorze `max(16px, …)`):
  przy mniejszym iPhone powiększa stronę i sam jej nie oddala. Pola daty i godziny nie mają natywnego
  wyglądu (`appearance: none` w warstwie bazowej), bo z nim WebKit narzuca im `box-sizing: content-box`
  i własną najmniejszą szerokość. Podpowiedź w polu jest jednym wierszem: gdy nie mieści się w polu na
  wąskim ekranie, pole dostaje krótszą (`useNarrow`) albo najmniejszą szerokość, przy której sąsiedzi
  schodzą do następnego wiersza. Siatka z kolumnami dopiero od szerszego ekranu dostaje `grid-cols-1`:
  bez tego tytuł obcięty wielokropkiem rozpycha stronę poza ekran. Nagłówek strony (`PageHeader`) układa się
  według własnej szerokości (`@container`), nie okna: wąski daje strzałce i przyciskom osobny wiersz, a liczby
  o zbiorze idą polem `meta`, nie na końcu opisu. Reguł pilnuje
  `apps/web/test/phone.test.tsx`, a to, czy widok się mieści, mierzy przeglądarka (skill `skryba-visual-check`).
- Pełny ekran na komputerze (`apps/web/src/lib/fullscreen.ts`, `useFullscreen`) to Fullscreen API na całej stronie,
  osobny od trybu skupienia: przełącznik stoi w stopce paska bocznego, w szybkim przejściu i obok „Wyjdź ze skupienia”
  (tam paska bocznego nie ma). Stan trzyma przeglądarka (`document.fullscreenElement`), nie aplikacja, a wejście musi
  paść wprost z naciśnięcia autora. Przełącznika nie ma na urządzeniu obsługiwanym tylko palcem (`TOUCH_ONLY`
  w `lib/platform.ts`) ani wtedy, gdy przeglądarka sama stoi na pełnym ekranie (F11: `display-mode: fullscreen` bez
  `fullscreenElement`), bo strona nie umie z niego wyjść. Esc na pełnym ekranie zabiera przeglądarka, zanim klawisz
  dotrze do strony, więc po wejściu aplikacja prosi o niego (`navigator.keyboard.lock`, tylko Chromium): Esc zamyka
  wtedy okna jak zawsze, a pełny ekran kończy przytrzymanie. W Firefoksie i Safari Esc wychodzi z pełnego ekranu
  i aplikacja tego nie zmieni. jsdom pełnego ekranu nie ma, więc test stawia go sam (`fakeScreen`
  w `test/fullscreen.test.tsx`); przeglądarka bez ekranu przechodzi na pełny ekran, ale klawiszy, które wysyła skrypt,
  blokada nie dotyczy, więc Esc sprawdza się tylko prawdziwą klawiaturą.
- Element ukryty klasą `sr-only` jest pozycjonowany względem najbliższego przodka z pozycją. W oknie nad widokiem
  (`Overlay`, np. ustawienia) jest nim całe okno, więc taki element w treści robi z okna warstwę, którą przeglądarka
  umie przewinąć, a pomiar widoków na telefonie zgłasza ucięte elementy. Nazwę dla czytnika ekranu dawaj tam
  atrybutem (`aria-label`), nie ukrytym podpisem.
- Pliki w obie strony: `packages/core/src/portable.ts` zapisuje tekst jako plik Markdown z nagłówkiem
  (`workFile`, ten sam zapis co skrypt `apps/server/scripts/export.ts`), całą bibliotekę jako katalogi
  ze spisem `skryba.json` (`libraryFiles`) i czyta pliki z powrotem (`parseTextFile`, `parseManifest`,
  `readDocx`). Początek pliku między liniami `---` jest nagłówkiem tylko wtedy, gdy każdy wiersz
  ma postać nagłówka i pada znany klucz: tekst może zaczynać się od przerwy między scenami i nie wolno
  go wtedy zgubić. Treść idzie do pliku przez `fileBody`: bez pustych wierszy na początku, ale z wcięciem
  pierwszego wiersza. Zapisek zaczynający się od `# ` zatrzymuje ten wiersz (plik zapisku nie ma tytułu).
  Spis niesie konspekt taki, jaki autor widzi (z rozdziałami dodanymi po ostatnim przeciąganiu), liczbę
  tekstów zbioru i zbiory puste; plik tekstu niesie chwilę powstania (`created`), a plik zapisku chwilę
  złapania (`captured`). Wyrażenia czytające pliki muszą być liniowe: plik bywa dowolnie duży i dziwny,
  a zamrożona karta to utracone okno wgrywania (test z długim ciągiem odstępów w `portable.test.ts`).
  Z Worda nie przechodzą obrazy, układ tabel ani przypisy, których treści nie dało się odczytać;
  `docxOmissions` je liczy, a okno wgrywania mówi o nich przy pliku, zanim cokolwiek wejdzie do biblioteki. Dokument ze śledzeniem zmian czyta się
  w postaci po zmianach, a pusty akapit jest odstępem tylko tam, gdzie nie robi go każdy akapit.
- Wgrywanie plików w aplikacji (`apps/web/src/lib/files.ts`, okno `views/Import.tsx`) to zwykłe zdarzenia
  z kolejki urządzenia (`work.created` z pochodzeniem `import`), nigdy zapis obok dziennika. Niczego nie
  zastępuje: plik o treści, która już jest w bibliotece, jest pomijany, a plik ze Skryby o innej treści
  niż tekst o tym samym identyfikatorze wchodzi tylko po zaznaczeniu, jako nowa wersja. Pliki ocenia
  `reviewer` już w trakcie czytania, raz, i wiersza nie przelicza się potem z części listy: każdy tekst
  biblioteki odpowiada najwyżej jednemu plikowi (dwa pliki o tej samej treści to dwa teksty), a limit listy
  (`MAX_IMPORT_FILES`) liczy tylko pliki, których biblioteka nie ma, więc dużą kopię wgrywa się w kilku
  podejściach. Archiwum rozpakowuje się oknami (`readArchive`), nie w całości do pamięci.
  Teksty dostają nowe identyfikatory; konspekt książki ze spisu jest przepisywany na nie dopiero po
  ostatnim pliku (`restoreOutlines`), do książki założonej przez ten import albo takiej, która nie ma
  własnego konspektu i składa się wyłącznie z tekstów tej kopii. `ImportRun` dawkuje zmiany (każde
  potwierdzenie z serwera składa całą kolejkę od nowa, więc długa kolejka spowalnia aplikację), staje, gdy serwer
  ich nie odbiera, i przed każdym plikiem sprawdza, czy tekst nie przybył tymczasem z innego urządzenia.
  Okno należy do całej aplikacji (`Shell.importFiles`), nie do widoku, z którego je otwarto: widok może
  zniknąć w trakcie (zbiór bez ustawień zmienia rodzaj, gdy wchodzą do niego pliki), a wgrywanie nie może
  wtedy zostać bez okna i bez raportu. Plik bez zbioru trafia do teczki „Bez zbioru”: tekst z pustym
  `shelf` nie ma w interfejsie miejsca. Zapisek z kopii wraca z chwilą złapania w polu `recorded`.
- Kto potrzebuje całej biblioteki naraz (kopia do pliku, wgrywanie), woła najpierw `saveOpenWork`
  z `lib/actions.ts`: otwarty edytor zapisuje wtedy to, co trzyma (`onSaveRequest` w `WorkView`).
- Polska typografia (`packages/core/src/typography.ts`) działa w dwóch miejscach na tych samych znakach:
  `typeset*` przy składaniu do pliku (także twarda spacja po jednoliterowym słowie; tekst w bibliotece
  się nie zmienia) i `smartInput` przy pisaniu (`smartTyping` w `components/Editor.tsx`, ustawienie
  urządzenia `typography`). Przy pisaniu reguły ustępują Markdownowi (`---`, `- `) i nie wstawiają
  niewidocznych znaków; wpisany znak i jego zamiana to dwa kroki historii, więc „cofnij” i Backspace
  oddają to, co autor wpisał. W obu miejscach reguły omijają kod między grawisami, bloki kodu, adresy,
  znaczniki HTML i tabele.
- Formatowanie z paska i ze skrótów liczy `apps/web/src/lib/format.ts` na samym stanie edytora
  (`formatSpec`), z tym samym rozumieniem wyróżnień co składanie (`emphasisSpans`). Żadne działanie
  paska nie kasuje zaznaczonego tekstu. Wyróżnienie nie przechodzi przez granicę akapitu (parser składania
  go tam nie rozumie), więc zaznaczenie przez kilka akapitów dostaje znaczniki w każdym z osobna.
- Znaczniki, które Skryba dokłada do Markdownu albo czyta po swojemu, zna jedno miejsce:
  `packages/core/src/markup.ts`. Pytają je wszyscy, którzy muszą się zgadzać co do tego, gdzie znacznik
  stoi: składanie (`manuscript.ts`), typografia, narzędzie stylu, wyszukiwarka, edytor i listy. Nic tam
  nie jest wyrażeniem regularnym z cofaniem: wiersz czyta się raz, od lewej (`scanLine` dla kodu i uwag,
  `scanMarks` dla kodu, odsyłaczy, odnośników i obrazów), najbliższy znak zamykający szuka się raz na
  odcinek, a kawałki zbiera lista. Edytor liczy to przy pisaniu, więc nowy znacznik dostaje test z długim
  ciągiem znaków (`markup.test.ts`, miara to `process.cpuUsage`, nie zegar). Kolejność od lewej rozstrzyga,
  co czym jest: kod otwarty przed uwagą chowa jej znaczniki i odwrotnie, a w kodzie nic nie jest znacznikiem.
- Uwaga na marginesie to `%% treść %%` zamknięta w tym samym wierszu (niedomknięta jest zwykłym tekstem,
  więc pomyłka nie chowa reszty akapitu). Do złożonego pliku i do `Blocks` nie trafia: `withoutNotes`
  zdejmuje ją razem z odstępem, a wiersz, z którego nic nie zostało, znika cały (`null`), żeby nie dzielił
  akapitu. Kto liczy coś na wierszu i potrzebuje tych samych położeń, bierze `blankNotes` albo `blankMarkup`
  (spacje w miejscu znaczników); typografia ma uwagę za dosłowną (`literal`, `insideNote` przy pisaniu).
  Słowa: `countWords` liczy wszystko, co autor napisał, razem z uwagami (stopka edytora, cele, statystyki,
  ślad pisania w `apply`), a `countReaderWords` to, co trafi do pliku (okno składania); `excerpt` uwag nie
  pokazuje. Markdown jednego tekstu (`fileBody`) i kopia biblioteki niosą uwagi bez zmian. Lista uwag to
  `components/NotesPanel.tsx`; narzędzie jest w pasku tylko wtedy, gdy tekst ma uwagę. Skrót Ctrl/⌘ + /.
- Słowa liczy i wycina czytnik znaków, nie wyrażenie z `\p{L}` (`packages/core/src/chars.ts`: rodzaj znaku
  z tablicy dopełnianej przy pierwszym pytaniu o stronę Unicode). `countWords` i `eachWord` wyszukiwarki czytają
  tekst raz; to one stały na czele pomiarów startu i pisania. Wynik ma być znak w znak taki jak dawne wyrażenie,
  bo liczby słów leżą w migawkach książki, a ślad pisania liczy się z nich przy każdym odtworzeniu dziennika:
  `packages/core/test/chars.test.ts` porównuje oba sposoby na losowych napisach i zmieniać go wolno tylko razem
  z tym porównaniem.
- Początek tekstu na liście to `excerptOf(tekst, długość)` (`text.ts`): wynik leży przy obiekcie z biblioteki,
  a nietknięty tekst zostaje tym samym obiektem, więc lista rysowana od nowa (każda zmiana biblioteki, okno otwarte
  nad widokiem) nie czyta treści drugi raz. Tylko dla obiektów biblioteki; dla napisu zostaje `excerpt`.
- Przypis to odsyłacz `[^etykieta]` i akapit `[^etykieta]: treść`, który kończy pusty wiersz albo następny
  przypis. Gdzie się kończy, mówi `lineReader`, tym samym kodem dla składania i edytora. Numer wynika
  z kolejności pierwszych odsyłaczy, od jedynki w każdym rozdziale; przypisy rozdziału to blok `footnotes`,
  zawsze ostatni. Odsyłacz bez treści zostaje w pliku dosłownie, treść bez odsyłacza i druga treść o tej
  samej etykiecie do pliku nie trafiają, a odsyłacz w treści przypisu nie działa: edytor pokazuje każdy
  z tych przypadków napisem (`FOOTNOTE_PROBLEMS`), a okno składania liczy je przed pobraniem. W EPUB
  przypis i odsyłacz wskazują na siebie (`NotePlace`), w DOCX to części `word/footnotes.xml`
  i `word/settings.xml` oraz dwa style, dokładane tylko wtedy, gdy przypisy są (dokument bez nich jest
  taki jak dotąd); Word numeruje sam przez cały dokument, więc drugi odsyłacz do tego samego przypisu
  jest zwykłą cyfrą w indeksie górnym. W jednym pliku Markdown numery idą przez całą książkę (`shift`).
  Z Worda przypisy dolne i końcowe wchodzą w tej samej postaci (`noteContents` w `portable.ts`).
  Nowy rodzaj bloku albo kawałka wiersza trzeba dopisać w czterech miejscach składania (`compileMarkdown`,
  `blocksToHtml`, `docxFiles`, `typesetBlocks`) i w `components/Blocks.tsx`, z którego czytają podglądy.
- Odnośnik do innego tekstu to zwykły odnośnik Markdownu z adresem `skryba:tekst/<identyfikator>`
  (`workAddress`, `linkedWork`, `workLink`; identyfikator jest zakodowany, bo bywa dowolnym napisem).
  Wskazuje identyfikator, więc przeżywa zmianę tytułu. Dokąd prowadzi i kto prowadzi do tekstu, liczy
  `packages/core/src/links.ts` (`linkTarget`: jest, w koszu, nie ma; `linkingWorks` dla „Szczegółów
  tekstu”). Składanie zostawia sam tekst odnośnika. W edytorze (`markupField` w `components/Editor.tsx`)
  identyfikator jest schowany za wielokropkiem i odsłania się, gdy stanie w nim kursor; „znajdź i zamień”
  nie zmienia adresów (`keepAddresses`), a Backspace tuż za odnośnikiem zdejmuje go w całości i zostawia
  słowa (`unlink`), bo połowa odnośnika z odsłoniętym identyfikatorem to śmieci w tekście. Przejście:
  przycisk za odnośnikiem (`OpenLink`), klik z Ctrl/⌘ i Alt + Enter; o bibliotece edytor wie tyle, ile
  poda mu `linkActions`, a po jej zmianie dostaje `refreshLinks`. Wybór tekstu to `components/LinkPicker.tsx`.
  Wyszukiwarka indeksuje treść bez adresów (`blankAddresses`) i wycina je z pokazywanych fragmentów.
- Wgrywanie kopii biblioteki daje tekstom nowe identyfikatory, więc `ImportRun` przepisuje odnośniki:
  przy zakładaniu tekstu na cele już znane i jeszcze raz po ostatnim pliku (`relinkRest`, zwykłe
  `work.revised` z pochodzeniem `import`). Odnośnik, którego dawny identyfikator jest tu żywym tekstem,
  zostaje. `comparable` porównuje treść bez celów odnośników (`withoutLinkTargets`): inaczej ta sama kopia
  wgrana drugi raz wyglądałaby na inną treść. Ceną jest to, że plik różniący się tylko celem odnośnika
  uchodzi za już obecny.
- Działanie paska, które w danym miejscu nic by nie zmieniło (przypis albo odnośnik w kodzie), nie może
  milczeć: `formatPlan` i `linkSpec` w `lib/format.ts` oddają wtedy zdanie dla autora zamiast zmiany,
  a pasek pokazuje je jako komunikat. O tym, czy wstawka zadziała, rozstrzyga próba tym samym czytnikiem
  (`markupOf` na treści po zmianie), nie osobne reguły.
- Obraz w tekście to znacznik `![opis](skryba:obraz/<skrót>)`: skrót to SHA-256 pliku w składzie serwera,
  tym samym co kartki i nagrania zapisków (`POST /api/blobs`), więc obraz nie ma własnego zdarzenia.
  Znacznik zna `markup.ts` (`imageMark`, `linkedImage`, `imagesOf`; `shownImages` to te, które zobaczy
  czytelnik: poza kodem i uwagami). Drugą postacią tego samego adresu jest `/api/blobs/<skrót>`: tak zdjęcia
  wstawiał import Dziennika Apple, a tych wpisów nikt nie przepisuje. Obie rozumie `imageLinkOf`, więc nowe
  miejsce, które szuka obrazów w tekście, pyta je albo `mayHaveImages`, nie sam `IMAGE_LINK`. Obraz nie jest częścią zdania: składanie wyjmuje go z wiersza
  (`splitImages`) i stawia osobnym blokiem `image` pod akapitem, w którym stał, a w treści przypisu zostaje
  po nim sam opis. Tekst z samym obrazem nie jest pusty (`hasReaderText`), a `excerpt` pokazuje jego opis.
  Na liście wpisów dziennika pierwszy obraz tekstu jest małą ilustracją (`WorkThumb`).
- Plik obrazu przygotowuje urządzenie (`prepareImage` w `apps/web/src/lib/images.ts`, zasady w `imagePlan`
  w `packages/core/src/images.ts`): dłuższy bok najwyżej `TEXT_IMAGE_MAX_SIDE`, nigdy w górę; zdjęcie jest
  zapisywane od nowa jako JPEG (obrócone tak, jak je zrobiono, bez metadanych aparatu), a mały PNG albo GIF
  idzie bez zmian. Pliki mają własną kolejkę, osobną od kolejki zmian (`sync.ts` o obrazach nie wie):
  `skryba.image.<skrót>` w IndexedDB czeka na wysłanie, także po zamknięciu karty, a po wysłaniu zostaje
  kopia `skryba.image-kept.<chwila>.<skrót>`, najwyżej `KEEP_MAX`, żeby autor widział swój obraz bez sieci.
  Źródłem prawdy jest skład serwera. Kto pokazuje obraz, pyta `openImage` (kopia z urządzenia, inaczej
  serwer) i mówi, gdy pliku nie da się wczytać: edytor w `ImageWidget` (`components/editorImages.ts`),
  podgląd i listy w `components/TextImage.tsx`. Plików w składzie serwer dziś nie usuwa.
- W edytorze obraz rysuje widżet blokowy pod wierszem ze znacznikiem. Ten sam obraz zostaje tym samym
  elementem (`eq`, a przy zmianie opisu `updateDOM`): inaczej każda litera opisu rysowałaby obraz od nowa.
  Blok nie ma pionowych marginesów, odstęp nad i pod obrazem to jego padding (`.cm-image` w `styles.css`):
  edytor mierzy wysokość bloku bez marginesów, więc z marginesem każdy wiersz pod obrazem stoi dla niego
  wyżej niż na ekranie i klik myszą stawia kursor w wierszu niżej, a klik z Ctrl/⌘ nie trafia w odnośnik.
  Kursor po dotknięciu palcem stawia sama przeglądarka, więc na telefonie tego nie widać; pilnują tego
  test w `apps/web/test/images.test.tsx` i klik myszą w scenie „tekst-obrazy”.
  Skrót pliku jest schowany jak identyfikator odnośnika, „znajdź i zamień” go nie zmienia (`keepAddresses`),
  a usunięcie, które uszkodziłoby znacznik (Backspace tuż za nim, Delete tuż przed nim, wycięcie obejmujące
  jego część), zdejmuje obraz w całości (`unlink`). Wstawienie (`imageSpec` w `lib/format.ts`) robi z obrazu
  osobny akapit z kursorem w opisie: pod wierszem z kursorem, a gdy kursor stoi na samym początku wiersza,
  nad nim (tylko tak obraz trafia na początek tekstu). Pola wyboru pliku i aparatu to
  `components/ImageInsert.tsx`; pozycja menu z aparatem jest tylko na ekranie dotykowym.
- Złożony plik niesie obrazy w sobie, więc okno składania najpierw je wczytuje (`useBookPictures`
  w `components/BookPictures.tsx`): do `AUTO_IMAGES` samo, powyżej pyta, a EPUB, DOCX, druk i HTML czekają
  na komplet. Bajty idą polem `BookSource.images`; pliki dokładają `epubMedia` i `docxMedia`, strona HTML
  do pobrania niesie obrazy jako adresy `data:`, a podgląd w oknie dostaje adresy `blob:` (`addresses`
  w `compileHtml`). Obraz, którego nie udało się wczytać, zostawia w pliku swój opis (bez opisu nic) i okno
  mówi o tym przed pobraniem. Markdown zostawia znacznik bez zmian. Kopia biblioteki (`libraryFiles`) plików
  obrazów nie niesie: mówią o tym opis w Ustawieniach i komunikat po pobraniu kopii.
- Uwagi, przypisy i adresy idą do Claude razem z tekstem. Co znaczą, mówi mu stała `MARKS` w `ai.ts`,
  dołączona do poleceń korekty, spójności, pytania i propozycji opisu; nowe narzędzie, które dostaje cały
  tekst, też ją dostaje, a nowy znacznik dopisuje się w niej.
- Obraz z tekstu nie trafia do Claude: narzędzia wysyłają tekst literami, a obraz buduje tylko
  `transcribePhotos`, z plików zapisku. Pilnuje tego test w `apps/server/test/ai.test.ts` (każde narzędzie,
  które dostaje tekst, wysyła same bloki `text`); nowe wywołanie Claude z treścią tekstu ma przez niego przejść.
- Pasek formatowania pod nagłówkiem tekstu (`FormatBar` ze `stacked`) na wąskim ekranie układa się w dwa
  rzędy, zamiast przewijać się w bok: formatowanie i cofanie w pierwszym, znaczniki Skryby i wstawki
  w drugim. Nowy przycisk trafia do swojej grupy, a pasek trzeba potem zmierzyć na 320 px.
- Obrazy wersji pokazowej (`apps/web/src/backend/demoImages.ts`) są rysowane w kodzie, nie są zdjęciami.
- Wersja zapisana na życzenie autora (Ctrl/⌘S, „Zapisz wersję”) kończy scalanie autozapisów
  (`keepLast` w `sync.ts`): inaczej następny autozapis zastąpiłby ją w kolejce, zanim wyjdzie, a nazwa
  wersji wskazywałaby coś, czego nie ma.
- Historia wersji bez sieci (`apps/web/src/lib/kept.ts`, `Sync.history`): listy wersji i treść części z nich leżą
  w osobnej bazie IndexedDB (`skryba-historia`, `lib/kept-disk.ts`), nigdy w kolejce zmian ani w jej magazynach.
  To pamięć podręczna, nie źródło prawdy: wolno ją skasować w każdej chwili, odmowa dysku nie jest błędem dla
  autora (mówi o niej tylko wiersz w Ustawienia → To urządzenie), a gdy serwer wraca z innym dziennikiem, znika
  przy przyjęciu jego migawki (`forget` w `fetchSnapshot`). Zasilają ją odpowiedzi serwera i kanał na żywo (`saw`);
  chwilę po otwarciu tekstu przy połączeniu aplikacja dociąga po cichu treść wersji w kolejności `ranked` (`visit`),
  a przy oszczędzaniu danych w przeglądarce samą listę. Czy lista jest cała, mówi `Work.revisionCount`, nie magazyn.
  Granice są w `KEPT_LIMITS`; ustępują teksty najdawniej otwierane. Wersje zapisane na urządzeniu i jeszcze
  niewysłane panel bierze z kolejki tylko do odczytu (`queuedRevisions`, `unsentOf`). Widok tekstu woła
  `useRevisions` (`components/HistoryPanel.tsx`) także przy zamkniętym panelu, bo ten hak zaczyna ciche dociąganie,
  ale magazynu słucha tylko przy otwartym (`watching`): inaczej każda zachowana wersja rysowałaby edytor od nowa.
  Wersja pokazowa i przeglądarka bez IndexedDB trzymają historię w pamięci karty (`volatile`), a serwer na niby
  odmawia bez sieci (`needServer` w `backend/demo.ts`), żeby stany bez połączenia dało się obejrzeć.
- Oryginał tekstu (`sourcesOf` w `packages/core/src/sources.ts`): zapiski ze zdjęciem albo nagraniem
  odłożone do tego tekstu. Liczy się `workId` zapisku, nie jego stan: zapisek odrzucony na drugim
  urządzeniu tuż po odłożeniu dalej jest oryginałem tekstu, który z niego powstał. Pokazuje je panel
  „Źródło” (`components/SourcePanel.tsx`); narzędzie jest w edytorze tylko wtedy, gdy tekst ma oryginał,
  a panel zamyka się sam, gdy oryginał odejdzie. Panel służy do porównywania z tekstem, więc staje
  obok niego już od `lg` (`dock` w `Panel`, `components/ui.tsx`); pozostałe narzędzia od `xl`.
  Kartki i nagrania leżą na serwerze: gdzie aplikacja je pokazuje, mówi też, że nie dały się wczytać
  (`useLoadFailure` w `components/media.tsx`).
- Zdjęcia i nagrania zostają na serwerze na zawsze, także po odrzuceniu zapisku: nic ich dziś nie usuwa. Ile
  zajmują, mówi `GET /api/storage` (`apps/server/src/storage.ts`, kształt w `packages/core/src/api.ts`) i grupa
  „Miejsce na dysku” w Ustawienia → Biblioteka (`StorageGroup`; `summarizeStorage` w `apps/web/src/lib/storage.ts`,
  rozmiary przez `formatBytes` z `lib/bytes.ts`). Sprawozdanie ma odpowiadać od razu, więc nie czyta dziennika:
  zapiski i teksty bierze ze stanu w pamięci, pliki z tabeli `blobs`, a adresów obrazów w treści, w obu
  postaciach (`linkedBlobs`; także w stronach dodatkowych książki i jej migawek), szuka raz dla każdego obiektu,
  bo `apply` zostawia nietknięte teksty tymi samymi obiektami. Plik liczy się raz, pod najmocniejszym ze stanów (czeka, odłożony,
  odrzucony, w treści tekstu, okładka książki albo jej migawki, bez wskazania). „Bez wskazania” nie znaczy „wolno usunąć”: usuwanie musiałoby
  sprawdzić także starsze wersje tekstów w dzienniku (przywrócenie wersji przywraca odnośnik), `capture.added`
  w kolejkach urządzeń (plik wychodzi przed zdarzeniem), `capture.restored` na odrzuconym zapisku, zapiski
  z `workId` (oryginał tekstu także po odrzuceniu) i serię zdjęć, której zapiski dzielą te same kartki.
- Narzędzie „Styl” (`packages/core/src/style.ts`, `components/StylePanel.tsx`) liczy tekst na urządzeniu:
  długość zdań, powtórzenia słowa w pobliżu i najczęstsze słowa. Nic nie idzie do Claude ani na serwer,
  i tak mówi notka o prywatności. Słowa łączy ten sam stemmer co w wyszukiwaniu; słowa pomocnicze, imiona
  i nazwy (słowo pisane wielką literą w środku zdania) nie liczą się, a nagłówki, kod, tabele i przerwy
  między scenami są pomijane. Stemmer wyszukiwarki zdejmuje polskie znaki, bo autor szuka też bez nich;
  tu to byłby błąd, więc `marksOf` rozdziela rodzinę, w której formy różnią się znakiem w rdzeniu
  („sąd” i „sad”), a wymianę w odmianie („ręka” – „rąk”) zostawia razem. Koniec zdania to kompromis
  (`endsSentence`): skrót, po którym bywa i liczba, i nowe zdanie, jest skrótem tylko przed cyfrą
  (`BEFORE_NUMBER`), a pojedyncza wielka litera kończy zdanie po słowie pisanym małą („plan B.”).
  Fałszywy podział jest tu łagodniejszym błędem niż sklejenie dwóch zdań w „najdłuższe”.
  Wyrażenia w `style.ts` muszą być liniowe, jak przy czytaniu plików: tekst
  jest liczony przy pisaniu. Wskazane miejsca edytor wyróżnia przez `setMarks`; na wąskim ekranie panel
  ustępuje tekstowi, a wyróżnienia zostają do pierwszej zmiany tekstu albo otwarcia innego narzędzia
  (`dropStyleMarks` w `WorkView.tsx`). Panel pamięta ostatnio wskazane miejsce każdego tekstu
  (`remembered`), razem z odstępem, przy którym je wskazano, i po zmianie tekstu odnajduje je po rdzeniu
  i położeniu (`resolvePick`); wybrany odstęp zostaje na urządzeniu (`NEAR_KEY`).
- Edytor ma własny kontekst warstw (`isolate` na jego pojemniku w `components/Editor.tsx`): pasek
  „znajdź i zamień” ma w CodeMirror wysoki `z-index` i bez tego wychodzi na wierzch narzędzia, które
  na telefonie zakrywa cały ekran.
- Podział, wycięcie i dołączenie (`packages/core/src/moves.ts` liczy miejsca cięcia, tytuły i konspekt;
  `apps/web/src/lib/moves.ts` układa z tego zdarzenia; okna i pozycje menu są w `components/TextMoves.tsx`)
  przenoszą treść między tekstami zwykłymi `work.created` i `work.revised` o pochodzeniu `move`. Kolejność
  jest zawsze ta sama: najpierw powstaje miejsce, do którego treść idzie, potem znika stamtąd, gdzie była,
  więc odmowa albo przerwa w połowie zostawia treść dwa razy, nigdy zero. Statystyki pomijają `move` tak jak
  `restore` (`sourceOf` w `stats.ts`): przeniesione słowa nie są napisane. Starszy serwer, który go nie zna,
  odmawia tego pochodzenia, a odrzucona treść wraca jako zapisek. `WorkView` daje tym działaniom tylko `MoveSession`
  (treść edytora, jej zapis, zakres zaznaczenia z `EditorHandle.range`); to, co autor dopisał przed
  działaniem, idzie najpierw zwykłą wersją. Przy dołączaniu etykiety idą za treścią, tamten tekst trafia do
  kosza, a tekstu z dwiema wersjami (`conflict`) dołączyć się nie da: druga wersja zostałaby tylko w historii
  tekstu z kosza. Treść przypisu idzie za odsyłaczem (`settleNotes`; w obu częściach, gdy obie go mają),
  a przy dołączaniu ta sama etykieta z inną treścią dostaje wolną (`withFreeLabels`). Cięcie w środku uwagi
  albo treści przypisu nie jest traktowane osobno: zostaje tam, gdzie autor je postawił.
- „Obok” (`components/BesidePanel.tsx`) pokazuje przy edytorze drugi tekst albo streszczenie, tylko do
  czytania, złożone jak plik (`parseBlocks`, `typesetBlocks`, `Blocks`). Co stało obok którego tekstu, pamięta
  urządzenie (`lib/beside.ts`, klucz `skryba.beside`, ostatnie 80 par); para, której tekst zniknął, jest
  zapominana, a panel mówi dlaczego. Panel nie otwiera się sam.
- Widok do czytania (`components/ReadingView.tsx`) to warstwa nad edytorem ze stanem w `WorkView`, bez adresu:
  dostaje treść edytora z chwili otwarcia, nagłówek i wiersz godziny z miejscem bierze z `workSource`
  (`views/Compile.tsx`), a skład z ustawień urządzenia. Każdy blok ma własną ramkę z `data-read`, żeby dało
  się wyróżnić czytany akapit. Bloki idą do `Blocks` wszystkie naraz, bo numery przypisów i ich odsyłacze
  liczą się z całej listy; ramkę dokłada `wrap`.
- Czytanie na głos. Co i w jakich kawałkach idzie do głosu, liczy `packages/core/src/speech.ts` (bez znaczników,
  uwag, numerów i treści przypisów oraz obrazów, adres jako „odnośnik”, kawałki do `SPEECH_PIECE` znaków, wyrażenia liniowe). Głosem steruje `createReader`
  z `apps/web/src/lib/speech.ts` i używa tylko `speak` i `cancel`: wstrzymanie to `cancel` z zapamiętanym
  miejscem, bo `pause` i `resume` przeglądarek zawodzą. Jedna wypowiedź naraz, następna z `onend`; pierwsze
  `speak` musi paść wprost z naciśnięcia (iPhone), a po `cancel` nowa wypowiedź rusza po `RESTART_MS` (Safari).
  Lista głosów przychodzi z opóźnieniem (`watchVoices`); głos urządzenia wygrywa z sieciowym, a sieciowy jest
  podpisany „przez internet”, bo przeglądarka może wysyłać czytany tekst jego dostawcy. Przeglądarka bez
  ekranu nie ma głosów: testy biorą `test/fake-speech.ts`, a sceny `fakeVoices` w `scenes.mjs`.
- Ściąga Markdownu i skrótów (`components/Cheatsheet.tsx`) pokazuje dane z `apps/web/src/lib/cheatsheet.ts`:
  nowa składnia to nowy wiersz w `MARKDOWN`, a skróty bierze z tej samej listy co Ustawienia (`shortcutGroups`
  z `ROWS` w `lib/keys.ts`), w postaci, jaką mają teraz na tym urządzeniu; polecenie bez skrótu w ściądze nie stoi.
  Przykład wiersza okno składa prawdziwym parserem, a `test/cheatsheet.test.tsx` pilnuje, żeby dał blok albo bloki,
  które wiersz zapowiada (`makes`), i żeby każdy skrót domyślny miał tam sprawdzenie w aplikacji (`PROOFS`; `LEAVING`
  dla tych, które zmieniają widok) albo wskazane sprawdzenie w przeglądarce (`ELSEWHERE`). Na urządzeniu
  obsługiwanym tylko palcem lista skrótów czeka na życzenie autora.
- Skróty klawiszowe (`apps/web/src/lib/keys.ts`, okno `views/SettingsKeys.tsx`, test `test/keys.test.tsx`).
  Polecenie ze skrótem to wiersz w `ROWS`: nazwa, grupa, zasięg (`editor`: treść tekstu, `text`: otwarty tekst,
  `app`) i skróty domyślne, osobno dla klawiatury Apple, gdzie trzeba. Skrót to napis z modyfikatorami w stałej
  kolejności (`mod+shift+f`; `mod` to ⌘ albo Ctrl, a `ctrl` istnieje tylko na Apple), czytany z naciśnięcia przez
  `readKey` i pokazywany przez `chordLabel`. Zmiany autora leżą na urządzeniu (`skryba.keys`, tylko to, co różni się
  od domyślnych, więc nowy skrót domyślny dociera do każdego, kto tego polecenia nie ruszał); nie są zdarzeniem,
  bo klawiatury urządzeń są różne. Całą aplikację obsługuje jeden nasłuch (`handleKey`, faza przechwytywania
  na oknie, zakładany w `App.tsx`): widok mówi tylko, co polecenie w nim robi (`useCommands`; ostatni zgłaszający
  wygrywa, a `false` znaczy „tu nie mam nic do zrobienia” i klawisz idzie dalej). Nie dodawaj osobnego nasłuchu
  `keydown` ani wpisu w mapie klawiszy CodeMirror dla czegoś, co ma być poleceniem: `EDITOR_KEYS` w `Editor.tsx`
  zostawia edytorowi tylko skróty stałe (wiersze z `fixed`, których autor nie zmienia, bo należą do edytora, okna
  albo listy). Ten sam skrót mogą mieć polecenia o różnych zasięgach i wygrywa węższy (Ctrl+B pogrubia w treści,
  a poza nią zwija pasek boczny); w jednym zasięgu skrót ma jedno polecenie, więc `setChords` zabiera go
  poprzedniemu, a okno pyta o to autora. Trzy reguły, o które łatwo się potknąć: (1) znak wpisany przez AltGr
  nie jest skrótem (`readKey` oddaje `typed`; w Windows AltGr to Ctrl+Alt, więc Ctrl+Alt z literą, która ma polski
  znak, nie może być skrótem domyślnym, czego pilnuje test), a na Apple ⌥ z samym znakiem jest odrzucany
  (`chordRefusal`); (2) pod oknem (`role="dialog"`) polecenia tekstu milkną, a polecenia aplikacji tylko pod
  takim, w którym autor coś wypełnia: okna nad widokiem mają `data-overlay` (`Overlay.tsx`) i dają się opuścić
  skrótem, polecenie z `always` (szybkie przejście, wyszukiwanie) działa wszędzie, a okno, które samo zgłasza
  polecenie, podaje warstwę `"window"` (widok do czytania zamyka się skrótem, który go otworzył); skrót zatrzymany
  przez okno i tak nie wraca do przeglądarki; (3) sam znak bez Ctrl, ⌘ i Alt („/”) działa tylko poza polami
  do pisania i nie w Ustawieniach. Nowe polecenie: wiersz w `ROWS`, obsługa w `useCommands`, podpowiedź przy
  przycisku albo pozycji menu przez `keyHint`/`withHint` (nigdy skrót wpisany w napis), a gdy dostaje skrót
  domyślny, także sprawdzenie w `cheatsheet.test.tsx`. Napis ze skrótem w menu i w szybkim przejściu jest ukryty
  przed czytnikiem ekranu (`aria-hidden` w `DropdownMenuShortcut` i `CommandShortcut`), a pozycja niesie
  `aria-keyshortcuts` (`ariaKeys`): nazwa pozycji nie zmienia się razem ze skrótem autora, więc testy i sceny
  szukają jej po samej nazwie. Nagrywanie w oknie (`CommandItem`) słucha tylko, gdy fokus
  stoi w polu nagrywania, i kończy się chwilę po wyjściu fokusu z wiersza, nie od razu: przycisk zdjęty z drzewa
  w trakcie zmiany fokusu Radix bierze za zgubiony fokus i zabiera go klikniętemu polu. Tego jsdom nie pokaże;
  pilnuje tego scena `ustawienia-skroty` i próba prawdziwą klawiaturą.
- `safe-top` i `safe-bottom` ustawiają cały odstęp po swojej stronie, więc wygrywają z `py-*` na tym samym
  elemencie: własny odstęp paska idzie na element w środku (nagłówek i stopka `ReadingView`).
- Ustawienia urządzenia (`apps/web/src/lib/prefs.ts`) odczytują się przy wczytaniu modułu: to, czego `read`
  wtedy potrzebuje, musi być deklaracją funkcji albo stać wyżej. Stała zadeklarowana niżej kończyła odczyt
  błędem i urządzenie co start wracało do ustawień domyślnych (`test/prefs.test.ts`).
- Składanie do pliku (`views/Compile.tsx`) ma pięć celów (`CompileTarget`): książkę z konspektu,
  dziennik z okresu, teczkę, jeden tekst i migawkę książki. Każdy cel buduje `BookSource`, a pliki robi ten sam
  `manuscript.ts`. To, co program dopisuje do treści autora, idzie osobnym polem rozdziału, nie
  Markdownem doklejonym do tekstu: godzina i miejsce wpisu to `note`, a początek tekstu bez tytułu to
  `incipit` (nagłówkiem są wtedy trzy gwiazdki). Lista numerowana zostaje przy liczbach autora (`marks`
  w bloku listy); pisana jednym numerem liczy się od niego w górę. EPUB zaczyna nową stronę z każdym
  plikiem, więc bez „od nowej strony” rozdziały idą w jednym pliku. Markdown jednego tekstu to jego
  treść znak w znak (`fileBody`), bez typografii, pod tym samym nagłówkiem co w pozostałych plikach.
- Wybór tekstów do pliku (`Chooser` w `views/CompileChoice.tsx`): lista w kolejności pliku z polami wyboru,
  „Wszystkie” i „Żadne”, a w książce także pole przy nagłówku części i przy każdym etapie pracy (trzy stany:
  wszystkie, żaden, część). Okno trzyma zbiór pominiętych identyfikatorów (`skipped`), z którego liczą się
  podgląd, liczba słów i każdy plik; nagłówek części bez rozdziałów znika, a numery rozdziałów idą po tym,
  co jest w pliku. Urządzenie pamięta, co autor odznaczył, osobno dla zbioru (`lib/choice.ts`), a nie to,
  co zostawił: tekst, który przybędzie później, trafia do pliku bez pytania. Pamięć ma granice
  (`SKIPPED_LIMIT`, `SHELVES_LIMIT`), bo ten sam `localStorage` trzyma końcówkę kolejki zmian; gdy wyboru
  nie da się zapamiętać, okno mówi to wprost (`Forgotten`).
- Strony dodatkowe książki (`packages/core/src/pages.ts`): dedykacja, motto ze źródłem, posłowie i nota
  o autorze to pięć pól opcjonalnych `shelf.set` (Markdown, granice w `BOOK_PAGE_LIMIT`, pusty napis usuwa
  stronę). Autor pisze je w ustawieniach książki (`components/BookPagesFields.tsx`): zapis niesie tylko
  zmienione strony (`changedPages`), a zamknięcie okna z niezapisaną stroną albo okładką najpierw pyta.
  W pliku (`frontPages`, `backPages` w `manuscript.ts`) dedykacja i motto stoją na własnych stronach przed
  tekstem i poza spisem treści, posłowie i „O autorze” po tekście, w spisie, bez numeru rozdziału.
  Strony jadą w spisie kopii biblioteki (`PortableShelf`) i wracają przy wgrywaniu; gdy serwer nie przyjął
  zmiany albo wrócił z innym dziennikiem, oddaje je autorowi `shelfWritings` (jak treść tekstów w `sync.ts`).
- Numery stron w złożonym pliku (`CompileOptions.pageNumbers`). Word: pole PAGE w stopce sekcji; strona
  tytułowa, dedykacja i motto są osobną sekcją bez stopki (`docxContent` dzieli treść na `front` i `body`,
  `docxPackage` składa części pliku z opisu `DocxLayout`). Wydruk: pola marginesu CSS (`pageMargins`), a strony
  bez numeru (tytułowa, dedykacja, motto, tytuł części) to nazwane strony z `UNNUMBERED`. Puste pole
  marginesu zostaje także przy wyłączonych numerach: Chromium nie dokłada wtedy własnego nagłówka i stopki.
  Inne przeglądarki decydują o nich w oknie drukowania i okno składania to mówi (`PRINT_NOTE`).
- Maszynopis znormalizowany (`manuscriptDocxFiles`): drugi układ Worda z tej samej treści (`docxContent`).
  Courier New 12 pt, 60 znaków w wierszu i 30 wierszy na stronie (`MANUSCRIPT_LINE`, `MANUSCRIPT_LINES`;
  rachunek jest przy `MANUSCRIPT_PAGE`), wiersze dokładnie co 24 pt, tekst do lewej z wcięciem, żywa pagina
  „autor / tytuł” z numerem strony (`runningHead` skraca ją bez wiszącej litery), każdy rozdział od nowej
  strony i zawsze z numerami, niezależnie od przełączników okna. Objętość w oknie (`volumeOf` w `Compile.tsx`,
  `standardPages` w `lib/meta.ts`) to znaki ze spacjami wybranych tekstów i stron dodatkowych. Części obu
  plików Worda sprawdza `packages/core/test/ooxml.ts` (poprawny XML, kolejność elementów, relacje, typy
  części); na serwerze deweloperskim nie ma edytora tekstu, więc otwarcia pliku w Wordzie nikt nie sprawdził.
- Okładka książki (`BookCover` w `events.ts`: wskazanie pliku w magazynie załączników i wymiary w pikselach)
  to pole `cover` w `shelf.set`; `null` ją zdejmuje, `validate` przyjmuje tylko JPEG i PNG (`COVER_MIMES`).
  Urządzenie zmniejsza obraz i zapisuje go jako JPEG (`prepareCover` w `apps/web/src/lib/cover.ts`), wysyła
  od razu przy wyborze (`uploadCover`), a nie przez kolejkę zmian: bez połączenia autor dostaje komunikat
  i wybiera obraz jeszcze raz. Wskazanie zapisuje dopiero „Zapisz” w ustawieniach książki
  (`components/BookCoverField.tsx`). Okładkę dostaje tylko EPUB: `epubFiles` z `meta.cover` dopisuje stronę
  okładki i wpisy spisu, a bajty obrazu dokłada okno składania pod `epubCoverPath` (`views/CompileCover.tsx`
  pobiera je przy otwarciu okna; gdy się nie da, plik powstaje bez okładki i okno to mówi). `svg` na stronie
  okładki ma `display: block`: bez tego strona wystaje o kilka pikseli i czytnik dokłada pustą. Kod okładki
  stoi osobno od obrazów w tekstach. Magazyn niczego nie usuwa, więc zmieniona okładka zostawia stary plik
  na serwerze; kopia biblioteki okładki nie niesie. Wersja pokazowa rysuje swoją na płótnie (`coverImage`
  w `backend/demo.ts`), więc w jsdom jej nie ma.
- Testy, które prowadzą całą aplikację przez okno składania albo ustawienia książki i rozpakowują archiwa
  (`compile*.test.tsx`, `book-*.test.tsx`), mają limit 60 s (`vi.setConfig`): na zajętej maszynie
  20 s nie wystarcza, a zwykle kończą się w kilka sekund.
- Kolory serii na wykresach (`--chart-*`, `--heat-*` w `styles.css`) są sprawdzone pod
  kątem rozróżnialności przy daltonizmie w obu motywach; zmieniając je, sprawdź ponownie.
- Kopie w Ustawieniach (`apps/server/src/copies.ts`, `views/SettingsCopies.tsx`, zdania w `lib/copies.ts`, kształty
  w `packages/core/src/api.ts`). Kopię w repozytorium Git serwer robi, uruchamiając jako osobny proces ten sam
  skrypt co terminal (`export-git.ts`; wydanie niesie go jako `dist/export-git.mjs` obok `export.mjs`, a `copyScript`
  wybiera plik zbudowany albo źródłowy): jego gwarancje zostają w jednym miejscu, a Git, który utknął, nie zatrzymuje
  serwera. Wszystko leży w `git-copy` katalogu danych (repozytorium, `settings.json`, `state.json`, klucz w trybie
  0600, `known_hosts`), nigdy w dzienniku zdarzeń: dziennik idzie na każde urządzenie i do kopii biblioteki.
  Serwer klucza prywatnego nie oddaje, tylko publiczną połowę. Adres to wyłącznie SSH (`remoteError`; adres bywa
  poleceniem dla Gita, więc lista dozwolonych postaci jest ścisła, a `GIT_ALLOW_PROTOCOL` zostawia sam `ssh`).
  Git i SSH nie czytają ustawień konta ani otoczenia serwera (`GIT_CONFIG_GLOBAL=/dev/null`, `-F /dev/null`, bez
  zmiennych `SKRYBA_*`, kluczy API i agenta SSH), a `GIT_CEILING_DIRECTORIES` nie pozwala wziąć za repozytorium
  kopii tego, w którym leży katalog danych (praca z checkoutu). Klucz serwera repozytorium jest przyjmowany przy
  pierwszym połączeniu (`accept-new`) i pokazywany autorowi; zapisanie adresu kasuje zapamiętane klucze. Jedna kopia
  naraz (`run` odmawia 409, zmiana ustawień w trakcie też), harmonogram `off | hourly | daily` liczy zegar
  w procesie serwera co minutę (`tick`: dobowa po 3:00 czasu serwera, nieudana ponawiana po godzinie), a stan
  ostatniej kopii przeżywa restart. Nowe wejścia sprawdza `sameOrigin` jak każde, które coś zmienia.
  `GitCopyStatus.history` mówi, czy historia repozytorium sięga początku biblioteki (`full`: pierwszy wpis niesie
  numer zdarzenia) czy dnia włączenia kopii (`partial`); tylko przy `partial` sekcja pokazuje „Odbuduj historię”,
  z drugim naciśnięciem jako zgodą, bo odbudowa zastępuje wpisy także poza serwerem (`run({ rebuild: true })`).
- Stanu kopii zapasowej serwer nie wytwarza: `readBackups` czyta `backup-status.json` z katalogu danych, plik
  programu, który kopię robi (obiekt albo lista, najwyżej osiem pozycji, każde pole poza `name` opcjonalne), i dokłada
  `behind`, czyli ile zdarzeń przybyło od numeru w kopii. Zły albo brakujący plik znaczy „serwer o kopii nie wie”,
  nigdy błąd. Poziomy (`backupLevel`: aktualna, spóźniona po dwóch opuszczonych terminach, nieudana, gdy ostatnia
  próba jest nowsza niż ostatnia udana) liczy urządzenie i mówi o nich słowami, nie samym kolorem.
- Sekcja „Serwer” (`views/SettingsServer.tsx`, `GET /api/server`, `ServerStatus`) tylko czyta: wersję
  (`apps/server/src/version.ts`), start, numer zdarzenia, liczbę kanałów na żywo, tryb logowania i to, co zostaje
  w pliku środowiska. Logowania, adresu, katalogu danych i polecenia przepisywania nagrań nie da się ustawiać
  z aplikacji celowo: błąd w nich odcina autora od aplikacji, którą miałby go naprawić. Wartości zmiennych
  z sekretami to wejście nie oddaje; nowe pole dopisuj tylko wtedy, gdy nie jest sekretem.
- Zdania o autorze to pole `authorNote` w `prefs.set` (`cleanAuthorNote`, najwyżej `MAX_AUTHOR_NOTE` znaków, jeden
  akapit), osobne od `ai`: `ai` zapisuje się w całości, więc starsza aplikacja, zmieniając model, zdjęłaby zdania
  trzymane w nim. `Ai.author` bierze zdania z biblioteki, a bez nich `SKRYBA_AUTHOR_NOTE`; zastrzeżenie o głosie
  autora (`VOICE`) dochodzi zawsze. Zdania serwera aplikacja zna z `info.ai.note` i pokazuje pod polem, nie w nim.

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
- Import zachowuje dzień i godzinę, które zapisał autor. Z repozytorium Git to zegar autora zmiany razem z jego
  przesunięciem (`Change.local`, `clockOf` w `import/git-history.ts`), nie czas uniwersalny: zmiana kwadrans po
  północy należy do nowego dnia. `--zone` mówi, w jakiej strefie czytać zmiany zapisane bez przesunięcia (edytor
  w przeglądarce serwisu z repozytorium zapisuje je w czasie uniwersalnym). Wpis z własną datą w nagłówku bierze
  godzinę z pierwszego wiersza treści, jeśli jest nim sama godzina (`leadingTime`), bo zmiana, którą trafił do
  repozytorium, bywa o lata późniejsza. Z OneNote godzina stoi w nagłówku strony pod datą (`parseNoteTime`).
  Powtórzony import dopisuje godzinę tekstom, które już są w bibliotece bez niej (`work.updated` o stałym
  identyfikatorze, licznik `timed`): tylko gdy dzień tekstu jest dalej tym z importu, i tylko raz, więc godzina
  zdjęta potem przez autora nie wraca.
- Kopia biblioteki w repozytorium Git (`apps/server/scripts/export-git.ts`, `pnpm run export:git`) przenosi do
  historii repozytorium historię wersji: czyta dziennik zdarzeń od miejsca, w którym skończyła poprzednia kopia,
  i każdą zapisaną wersję tekstu (a także zmianę tytułu, zbioru, opisu, kosz) dopisuje osobnym wpisem z datą zmiany
  jako datą autora. Co jest jednym wpisem i jak się nazywa, liczy `historySteps` w `apps/server/src/copy-history.ts`
  (autozapisy jednej sesji pisania łączą się jak w panelu historii, przerwa 20 minut, a zmiany opisu wielu tekstów
  z jednej chwili i jednego urządzenia, na przykład godziny dopisane importem, to jeden wpis); drzewo plików i spis to
  `libraryTree` i `manifestOf`, te same dla `export.ts`. Jeden wyjątek od daty zmiany: tekst założony z zapisku
  (`work.created` o pochodzeniu `capture`) z własną datą wcześniejszą niż dzień odłożenia staje w historii pod tą
  datą (`ownMoment`: zegar autora zapisany jak czas uniwersalny, bez godziny południe), a opis wpisu mówi, kiedy
  trafił do biblioteki (`HistoryStep.note`). Kartka sfotografowana po latach stoi więc w `git log` w swoim roku.
  Dotyczy tylko powstania tekstu: dopisek z zapisku, poprawka i zmiana daty w „Szczegółach tekstu” to praca z dnia,
  w którym je zrobiono. Daty sprzed 1970 roku Git nie zapisze, więc taki tekst zostaje przy dniu zdarzenia. Wpisy
  idą w kolejności dziennika, nie dat: kto czyta historię, nie może zakładać, że daty autora rosną. Miejsce w dzienniku niosą same wpisy, w stopce
  (`Skryba-Zdarzenie`, `Skryba-Dziennik`), więc nic nie leży obok repozytorium i klon kopii wystarcza, żeby iść
  dalej. Każda kopia zaczyna od uzgodnienia plików ze stanem z tamtego miejsca (wpis „Kopia biblioteki Skryby z …”
  tylko wtedy, gdy coś się nie zgadzało: pliki zmienione ręcznie, inny format pliku po nowym wydaniu), a repozytorium
  sprzed tej funkcji albo biblioteka z innym dziennikiem (`replaced_at`) dostają pusty wpis-znacznik i historię od
  obecnego stanu. `--rebuild` buduje całą historię od pierwszego zdarzenia w osobnym repozytorium tymczasowym
  i dopiero gotową podstawia pod gałąź; odmawia, gdy w repozytorium są cudze pliki, bo zniknęłyby z historii.
  Po odbudowie plik `skryba-wymus-wysylke` w katalogu Gita każe następnej wysyłce użyć `git push --force`, aż się
  uda: to jedyne miejsce, w którym skrypt nadpisuje historię poza serwerem, i tylko po jawnym `--rebuild`.
  Zapisuje wyłącznie pliki ze spisu eksportu (`.skryba-export.json`, z tego i z poprzedniego razu), podane Gitowi
  dosłownie i przez wejście (`--literal-pathspecs`, `--pathspec-from-file`), bo tytuł tekstu bywa wzorcem
  („[szkic]”); cudzych plików, także przygotowanych do zapisania, nie rusza. Nie zakłada repozytorium, nie zmienia
  jego ustawień i nie zna haseł; `git push` tylko z `--push`. Zmienne, które wskazują Gitowi inne repozytorium (`GIT_DIR` i pokrewne), zdejmuje
  z otoczenia, a repozytorium z kodem Skryby odmawia. Test (`apps/server/test/export-git.test.ts`) trzyma Gita
  w katalogu tymczasowym (`cleanEnv`: bez ustawień użytkownika, z `GIT_CEILING_DIRECTORIES`) i nigdy nie wskazuje
  prawdziwego repozytorium, także po to, żeby sprawdzić odmowę. Ten sam skrypt uruchamia serwer, gdy autor włączy
  kopię w Ustawienia → Kopie (`copies.ts`), więc jego wyjście czyta też aplikacja: zmieniając zdania, które wypisuje,
  sprawdź `Copies.run`. Zegar systemd poza aplikacją to dalej decyzja właściciela (skill `skryba-deploy`).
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
- Claude nie pisze tekstu za autora. Odpowiada na pytania, wskazuje miejsca i proponuje opis (tytuł,
  streszczenie, etykiety), który autor przyjmuje albo pomija. Nic od Claude nie trafia do treści tekstu
  ani do jego opisu bez działania autora, które znaczy dokładnie to; słowa Claude zachowane w bibliotece
  są podpisane i nie liczą się jako pisanie autora.
- Wywołania modeli idą przez oficjalne SDK obu firm (`apps/server/src/ai.ts`, `openai.ts`); każde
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
  w `CHANGELOG.md`, znacznik i wydanie na GitHubie po scaleniu.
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
z historią zmian. Po scaleniu `main` dostaje znacznik `vX.Y.Z`, a znacznik od razu wydanie na GitHubie z tym samym
wpisem historii zmian (skill `skryba-release`).

## Sprawdzenie przed oddaniem

```
pnpm check        # typy i testy wszystkich pakietów
pnpm build        # aplikacja WWW i serwer
pnpm build:demo   # wersja pokazowa bez serwera
```

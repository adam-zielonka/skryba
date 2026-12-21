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

# Skryba

Warsztat pisarski, który masz zawsze przy sobie. Zbiera to, co powstaje na
papierze, głosem i na klawiaturze, w jedno miejsce — i pamięta każdą wersję.

- **Książki, dzienniki, teczki.** Książka trzyma rozdziały w kolejności:
  konspekt z częściami, streszczeniami i etapami pracy, fiszki, czytanie całości,
  oś czasu fabuły (rozdziały w kolejności, w jakiej się dzieją), karty postaci
  i miejsc, które mówią, w których rozdziałach ich nazwy padają, notatki obok
  rękopisu, cele rozdziałów i całości z wykresem postępu, nazwane migawki rękopisu,
  zamiana słowa we wszystkich rozdziałach razem z jego odmianą i składanie do EPUB,
  DOCX (także maszynopis znormalizowany), PDF lub Markdown, z okładką, dedykacją,
  mottem, posłowiem i notą o autorze.
  Dziennik porządkuje wpisy w czasie — oś miesięcy, kalendarz,
  „tego dnia” — i można prowadzić ich kilka; wpis pamięta też godzinę i miejsce
  pisania. Dziennik ma listę miejsc, przegląd miesiąca i roku, losowy wpis, szablony
  wpisu i Twoje własne pytania na dziś. Teczka zbiera luźne teksty.
- **Edytor.** Markdown z paskiem formatowania i ściągą, polska typografia przy pisaniu,
  uwagi na marginesie, które nie trafiają do pliku, przypisy, odnośniki między tekstami
  i obrazy. Tekst da się podzielić, dołączyć do innego, czytać obok drugiego albo
  posłuchać na głos; „Styl” pokazuje powtórzenia i długość zdań.
- **Wyszukiwanie.** Słowa w dowolnej odmianie („droga” znajdzie „w drodze”, „sen” — „snu”),
  wyrażenia w cudzysłowie, wykluczenia, początek słowa, zawężanie do zbioru, etykiety, miejsca
  i dat; literówki i brak polskich znaków nie przeszkadzają. Wyniki pokazują fragmenty
  z wyróżnionymi słowami, a otwarty tekst prowadzi od trafienia do trafienia. Szuka w kopii
  na urządzeniu, więc odpowiada od razu i działa bez sieci. Pytanie zadane zwykłym zdaniem
  można przekazać Claude: odpowie na podstawie znalezionych fragmentów i wskaże miejsca w tekstach.
- **Statystyki.** Ile słów powstaje dzień po dniu, w których zbiorach, o jakiej
  porze i na czym, ile czasu to zajęło; kalendarz pisania, serie dni, cele na dzień,
  tydzień i miesiąc, podsumowanie roku i zużycie Claude z progiem wydatków.
- **Komputer i telefon.** Aplikacja WWW, którą można zainstalować na ekranie
  głównym. Pisanie działa bez sieci; zmiany dosyłają się, gdy sieć wróci.
- **Historia zmian.** Każdy zapis to wersja. Można je porównać, nazwać
  i przywrócić. Gdy dwa urządzenia zapiszą co innego, zostają obie wersje.
- **Z papieru i z głosu.** Zdjęcie rękopisu odczytuje Claude; nagranie
  przepisuje wskazany przez Ciebie program (np. Whisper na własnym serwerze).
  Wszystko trafia najpierw do „Zebranych”, skąd dołączasz to do tekstu. Zdjęcia
  można wrzucić całą serią: kartki układasz w zapiski, a wpisy z różnych dni
  Claude rozdziela sam. Z kartki
  Claude odczytuje też dzień i godzinę, które na niej zapisałeś, i podpowiada, do
  którego zbioru zapisek pasuje — ucząc się z tego, dokąd odkładałeś poprzednie.
- **Pomoc w pisaniu.** Korekta ortografii i interpunkcji z poprawkami do
  przyjęcia pojedynczo, znaczenie słowa i synonimy, sprawdzenie, czy fragment
  ma sens i zgadza się z resztą tekstu, rozmowa o własnym tekście i propozycja
  tytułu, streszczenia i etykiet. Korektę i spójność da się puścić po wielu
  rozdziałach książki naraz, z szacunkiem kosztu przed wysłaniem. Claude niczego
  nie zmienia sam.
- **Twoje dane.** Teksty leżą w jednym pliku SQLite na Twoim serwerze.
  W każdej chwili można je wyeksportować do zwykłych plików Markdown.

**[Wypróbuj wersję pokazową](https://adam-zielonka.github.io/skryba/)** — działa
w przeglądarce, bez konta i bez serwera, na przykładowych tekstach. Zmiany znikają
po odświeżeniu strony, a odpowiedzi Claude są przykładowe.

Skryba jest na wczesnym etapie. Interfejs jest po polsku.

## Uruchomienie u siebie

Potrzebny jest Node.js 24 i pnpm.

```bash
pnpm install
cp .env.example .env
pnpm dev            # aplikacja: http://localhost:5173
```

Wersja do stałego używania:

```bash
pnpm build
SKRYBA_WEB_DIR=apps/web/dist SKRYBA_DATA_DIR=/var/lib/skryba \
  SKRYBA_DEV_NO_AUTH=1 pnpm start      # http://127.0.0.1:3004
```

Żeby zobaczyć aplikację bez serwera, z wymyślonymi tekstami:
`pnpm build:demo` tworzy statyczną stronę w `apps/web/dist-demo`. Strona zakłada
adres `/skryba/`; inny podaje zmienna `SKRYBA_BASE` (np. `SKRYBA_BASE=/ pnpm build:demo`).
W forku na GitHubie wystarczy włączyć Pages ze źródłem „GitHub Actions” — przepływ
`.github/workflows/pages.yml` sam opublikuje wersję pokazową pod nazwą repozytorium.
Adresy w sekcji „O projekcie” pochodzą z pól `repository` i `homepage` głównego `package.json`.

## Logowanie

Skryba nie ma własnych haseł. Są dwa tryby:

- **Cloudflare Access** (zalecany w sieci). Wystaw serwer przez Cloudflare Tunnel,
  załóż aplikację Access z regułą dla swojego adresu e-mail i ustaw
  `CF_ACCESS_ISSUER`, `CF_ACCESS_AUD` oraz `SKRYBA_OWNER_EMAIL`. Serwer
  sprawdza podpis każdego żądania.
- **Bez logowania** (`SKRYBA_DEV_NO_AUTH=1`) — tylko gdy serwer słucha na
  `127.0.0.1`. Nadaje się na własny komputer albo za prywatną siecią (VPN).

Nie wystawiaj serwera do Internetu bez Cloudflare Access.

Niezależnie od logowania serwer przyjmuje zmiany i połączenie na żywo tylko ze strony otwartej
pod jego własnym adresem, żeby inna strona w tej samej przeglądarce nie mogła czytać ani zmieniać
biblioteki cudzą sesją. Adres zna z nagłówka `Host` albo `X-Forwarded-Host`; Cloudflare Tunnel
w zwykłym ustawieniu podaje go bez zmian. Jeśli Twój pośrednik wpisuje tam co innego, aplikacja
powie, że serwer nie otwiera połączenia, a dziennik usługi pokaże wiersz „Odmowa: …” — wtedy wpisz
adres aplikacji w `SKRYBA_PUBLIC_HOST`.

## Ustawienia

Wszystkie zmienne z opisem są w [.env.example](.env.example). Najważniejsze:

| Zmienna | Znaczenie |
| --- | --- |
| `SKRYBA_DATA_DIR` | Katalog z bazą i załącznikami. To jego kopie zapasowe chronią Twoje teksty. |
| `ANTHROPIC_API_KEY` | Klucz API Claude (Anthropic). Bez żadnego klucza działa wszystko poza funkcjami AI. |
| `OPENAI_API_KEY` | Klucz API OpenAI: dodaje do wyboru modele GPT. Działa obok klucza Anthropic albo zamiast niego. |
| `SKRYBA_CLAUDE_CMD`, `SKRYBA_CODEX_CMD` | Ścieżki narzędzi Claude Code i Codex, przez które zadania idą w ramach subskrypcji zamiast klucza. Potrzebne, gdy poleceń `claude` i `codex` nie ma w `PATH` usługi. |
| `SKRYBA_MODEL` | Model, gdy autor nie wybrał innego w ustawieniach aplikacji (domyślnie `claude-opus-5-6`, a gdy połączone jest tylko OpenAI: `gpt-6.2-sol`). |
| `SKRYBA_AUTHOR_NOTE` | Kilka zdań o Tobie i Twoim pisaniu, dołączanych do próśb do modelu. Zdania wpisane w aplikacji (Ustawienia → AI i dyktowanie) zastępują te stąd. |
| `SKRYBA_WHISPER_CMD` | Polecenie przepisujące nagrania; `{file}` to ścieżka pliku, tekst na standardowe wyjście. |
| `SKRYBA_PUBLIC_HOST` | Adres, pod którym otwierasz aplikację. Potrzebny tylko wtedy, gdy pośrednik przed serwerem podmienia nagłówek `Host`. |

Model i głębokość rozumowania zmienia się w aplikacji (Ustawienia → AI i dyktowanie):
raz dla wszystkich zadań albo osobno dla korekty, słownika, spójności, pytań do tekstu,
zdjęć rękopisów i porządkowania zapisków. Koszt każdego wywołania jest zapisywany;
sumę z miesiąca widać w Ustawieniach.

Wybór modelu to także wybór firmy, do której idą teksty: Claude należy do Anthropic, GPT do OpenAI.
Gdy serwer nie jest połączony z firmą wybranego modelu, zadanie kończy się komunikatem, a nie prośbą do
drugiej firmy. Prośby do OpenAI kluczem API idą z `store: false`, więc nie zostają na koncie jako zapisane odpowiedzi.

Połączenie z każdą firmą ustawia się też w aplikacji (Ustawienia → AI i dyktowanie → Dostawcy): klucz API
wpisany tam trafia do pliku `providers.json` w katalogu danych i ma pierwszeństwo przed zmienną serwera.
Zamiast klucza zadania mogą iść w ramach subskrypcji autora, przez oficjalne narzędzie firmy uruchamiane
na serwerze: Codex (logowanie do ChatGPT przyciskiem w aplikacji) albo Claude Code (logowanie poleceniem
w terminalu serwera, które aplikacja podaje; Anthropic nie pozwala innym programom prowadzić logowania
claude.ai). Tą drogą prośby podlegają ustawieniom konta u dostawcy, bez zastrzeżenia `store: false`,
a zużycie jest zapisywane bez kosztu, z osobno podaną równowartością według cennika API. Karta dostawcy
pokazuje limit planu, tak jak podaje go narzędzie; salda konta API żadna z firm kluczowi nie podaje, więc
karta prowadzi do strony rozliczeń i mówi, gdy firma odmówiła prośbie z braku środków.

Nagrań Skryba nie wysyła do żadnej z tych firm, dlatego dyktowanie wymaga osobnego
programu. Bez niego nadal można dyktować klawiaturą telefonu — tekst trafia
wtedy prosto do edytora.

### Dyktowanie z Whisperem na własnym serwerze

Gotowy przykład jest w [deploy/whisper](deploy/whisper): skrypt korzystający
z [faster-whisper](https://github.com/SYSTRAN/faster-whisper) i polecenie dla Skryby.

```bash
python3 -m venv /opt/skryba/whisper/venv
/opt/skryba/whisper/venv/bin/pip install faster-whisper "av<17"
/opt/skryba/whisper/venv/bin/python -c "from faster_whisper.utils import download_model; \
  download_model('large-v3-turbo', output_dir='/opt/skryba/whisper/models/large-v3-turbo')"
install -m 644 deploy/whisper/transcribe.py /opt/skryba/whisper/
install -m 755 deploy/whisper/przepisz /opt/skryba/whisper/
# w pliku środowiska: SKRYBA_WHISPER_CMD=/opt/skryba/whisper/przepisz {file}
```

Model `large-v3-turbo` zajmuje 1,6 GB na dysku i około 2 GB pamięci. Na dwóch
rdzeniach procesora przepisuje minutę polskiej mowy w mniej więcej pół minuty.
Mniejsze modele są szybsze, ale po polsku mylą się wyraźnie częściej.
Język i liczbę wątków ustawiają zmienne `SKRYBA_WHISPER_LANGUAGE` i `SKRYBA_WHISPER_THREADS`.

## Import i eksport

Serwer musi być zatrzymany na czas importu. Każdy import ma tryb próbny
(`--dry-run`), a powtórzony niczego nie dubluje. Import z Gita rozpoznaje teksty
po nazwie źródła (nazwa katalogu repozytorium albo `--source-id`), ścieżce pliku
i tytule: powtarzając go z kopii pod inną nazwą, podaj `--source-id` z nazwą
z pierwszego razu. Raport mówi, ile tekstów jest nowych, a ile biblioteka już ma.

```bash
# Repozytorium Git z plikami Markdown: każdy plik to tekst, historia zatwierdzeń
# staje się historią wersji, a katalog — zbiorem. --split dzieli wskazane pliki na
# teksty według nagłówków ##, --book robi ze zbioru książkę z rozdziałami w kolejności plików.
# Tekst dostaje dzień i godzinę pierwszej zmiany według zegara jej autora; --zone Europe/Warsaw
# mówi, jak czytać zmiany zapisane bez strefy (edytor w przeglądarce zapisuje je w czasie uniwersalnym).
pnpm run import git ~/teksty --data /var/lib/skryba --subdir src --split Dziennik/ --book "Moja powieść" --dry-run

# Eksport z aplikacji Dziennik (Apple Journal): katalog z Entries/ i Resources/.
pnpm run import apple-journal ~/AppleJournalEntries --data /var/lib/skryba --shelf Dziennik --dry-run

# Notes OneNote, przerobiony wcześniej na HTML programem one2html. Każda sekcja staje się
# dziennikiem; --shelf kieruje sekcję do innego zbioru, --collection robi ze zbioru teczkę,
# --skip pomija sekcję, --page ogranicza import do stron o podanych tytułach.
# Strony dostają tytuł oraz datę i godzinę utworzenia z OneNote.
one2html -i ~/Notes/"Otwórz notes.onetoc2" -o ~/notes-html
pnpm run import onenote ~/notes-html/Notes --data /var/lib/skryba --shelf "Pamiętnik 2015=Pamiętnik" --collection Cele --dry-run

# Eksport do plików Markdown (np. do repozytorium z kopią).
pnpm run export --data /var/lib/skryba --out ~/kopia-tekstow

# Kopia w repozytorium Git, które już masz, razem z historią: każda zapisana wersja tekstu to osobny
# wpis z datą zmiany (jedna sesja pisania to jeden wpis; tekst odłożony z zapisku z dawną datą, na
# przykład kartka sfotografowana po latach, stoi pod tą datą), a następne uruchomienie dopisuje tylko to,
# co przybyło. --push wysyła repozytorium dalej. Skrypt nie zna i nie zapisuje haseł.
pnpm run export:git --data /var/lib/skryba --repo ~/kopia-tekstow --push

# Repozytorium, w którym kopia była już wcześniej, ma historię od dnia jej włączenia. --rebuild
# zastępuje ją historią od początku biblioteki; z --push wysyłka zastępuje wtedy także historię
# na serwerze repozytorium (git push --force), więc jego klony trzeba potem pobrać od nowa.
pnpm run export:git --data /var/lib/skryba --repo ~/kopia-tekstow --rebuild --push
```

Powtórzony import uzupełnia godzinę tekstom, które wgrano, zanim importery zaczęły ją czytać:
to samo polecenie co za pierwszym razem dopisuje samą godzinę i mówi w raporcie, ilu tekstom.

Kopię w repozytorium Git serwer robi też sam, bez terminala: Ustawienia → Kopie ustawiają, jak często,
i dokąd ją wysyłać, a „Odbuduj historię” robi tam to samo co `--rebuild`. Tam też widać stan kopii zapasowej całego katalogu danych, jeśli program, który ją
robi, zostawia w nim plik `backup-status.json` (opis pól w `CHANGELOG.md` przy wersji 0.33.0).

Eksport całego Dziennika Apple nie zapisuje, do którego dziennika należał wpis,
więc wszystkie trafiają do jednego. Podział odtworzysz na dwa sposoby: w aplikacji
(„Zaznacz” → filtr → „Przenieś do…”, także całymi miesiącami) albo importując
osobny eksport każdego dziennika z `--shelf <nazwa> --assign` — wpisy już obecne
w bibliotece zostaną wtedy przeniesione do wskazanego dziennika, bez dublowania.

## Jak to jest zbudowane

Układ jest wzorowany na [T3 Code](https://github.com/pingdotgg/t3code): serwer
prowadzi dziennik zdarzeń, a klient jest stale podłączony i odtwarza z niego stan.

- `packages/core` — typy zdarzeń i czysta funkcja stanu, wspólna dla serwera i przeglądarki.
- `apps/server` — Node.js, Hono, WebSocket, SQLite. Dziennik zdarzeń tylko do dopisywania.
- `apps/web` — React, CodeMirror, Tailwind i komponenty [shadcn/ui](https://ui.shadcn.com/); kolejka zmian w IndexedDB.

```bash
pnpm check    # typy i testy
```

Wdrożenie na tym samym komputerze (użytkownik systemowy, usługa systemd, kolejne
wydania w `/opt/skryba/releases`): przygotuj `/etc/skryba/skryba.env`, potem
`pnpm check && pnpm build && sudo scripts/deploy-local.sh`.

## Wersje

Co zmieniło się w kolejnych wersjach i jak nadawane są numery, opisuje
[CHANGELOG.md](CHANGELOG.md). Numer działającej wersji widać w aplikacji:
Ustawienia → O projekcie.

## Licencja

[MIT](LICENSE). Wyszukiwarka zawiera przeniesiony na TypeScript algorytm odmiany
[Snowball dla języka polskiego](https://snowballstem.org/algorithms/polish/stemmer.html)
(licencja BSD, 3 klauzule: [LICENSES/snowball.txt](LICENSES/snowball.txt)).

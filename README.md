# Skryba

Warsztat pisarski, który masz zawsze przy sobie. Zbiera to, co powstaje na
papierze, głosem i na klawiaturze, w jedno miejsce — i pamięta każdą wersję.

- **Komputer i telefon.** Aplikacja WWW, którą można zainstalować na ekranie
  głównym. Pisanie działa bez sieci; zmiany dosyłają się, gdy sieć wróci.
- **Historia zmian.** Każdy zapis to wersja. Można je porównać, nazwać
  i przywrócić. Gdy dwa urządzenia zapiszą co innego, zostają obie wersje.
- **Z papieru i z głosu.** Zdjęcie rękopisu odczytuje Claude; nagranie
  przepisuje wskazany przez Ciebie program (np. Whisper na własnym serwerze).
  Wszystko trafia najpierw do „Zebranych”, skąd dołączasz to do utworu.
- **Pomoc w pisaniu.** Korekta ortografii i interpunkcji z poprawkami do
  przyjęcia pojedynczo, znaczenie słowa i synonimy, sprawdzenie, czy fragment
  ma sens i zgadza się z resztą utworu, pytania do własnego tekstu.
- **Twoje dane.** Teksty leżą w jednym pliku SQLite na Twoim serwerze.
  W każdej chwili można je wyeksportować do zwykłych plików Markdown.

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
`pnpm build:demo` tworzy statyczną stronę w `apps/web/dist-demo`.

## Logowanie

Skryba nie ma własnych haseł. Są dwa tryby:

- **Cloudflare Access** (zalecany w sieci). Wystaw serwer przez Cloudflare Tunnel,
  załóż aplikację Access z regułą dla swojego adresu e-mail i ustaw
  `CF_ACCESS_ISSUER`, `CF_ACCESS_AUD` oraz `SKRYBA_OWNER_EMAIL`. Serwer
  sprawdza podpis każdego żądania.
- **Bez logowania** (`SKRYBA_DEV_NO_AUTH=1`) — tylko gdy serwer słucha na
  `127.0.0.1`. Nadaje się na własny komputer albo za prywatną siecią (VPN).

Nie wystawiaj serwera do Internetu bez Cloudflare Access.

## Ustawienia

Wszystkie zmienne z opisem są w [.env.example](.env.example). Najważniejsze:

| Zmienna | Znaczenie |
| --- | --- |
| `SKRYBA_DATA_DIR` | Katalog z bazą i załącznikami. To jego kopie zapasowe chronią Twoje teksty. |
| `ANTHROPIC_API_KEY` | Klucz API Claude. Bez niego działa wszystko poza funkcjami Claude. |
| `SKRYBA_MODEL` | Model Claude (domyślnie `claude-opus-5-5`). |
| `SKRYBA_AUTHOR_NOTE` | Kilka zdań o Tobie i Twoim pisaniu, dołączanych do próśb do Claude. |
| `SKRYBA_WHISPER_CMD` | Polecenie przepisujące nagrania; `{file}` to ścieżka pliku, tekst na standardowe wyjście. |

Koszt każdego wywołania Claude jest zapisywany; sumę z miesiąca widać w Ustawieniach.

Claude nie przyjmuje nagrań dźwiękowych, dlatego dyktowanie wymaga osobnego
programu. Bez niego nadal można dyktować klawiaturą telefonu — tekst trafia
wtedy prosto do edytora.

## Import i eksport

Serwer musi być zatrzymany na czas importu. Każdy import ma tryb próbny
(`--dry-run`), a powtórzony niczego nie dubluje.

```bash
# Repozytorium Git z plikami Markdown: każdy plik to utwór, historia zatwierdzeń
# staje się historią wersji. --split dzieli wskazane pliki na utwory według nagłówków ##.
pnpm run import git ~/teksty --data /var/lib/skryba --subdir src --split Dziennik/ --dry-run

# Eksport z aplikacji Dziennik (Apple Journal): katalog z Entries/ i Resources/.
pnpm run import apple-journal ~/AppleJournalEntries --data /var/lib/skryba --shelf Dziennik --dry-run

# Eksport do plików Markdown (np. do repozytorium z kopią).
pnpm run export --data /var/lib/skryba --out ~/kopia-tekstow
```

## Jak to jest zbudowane

Układ jest wzorowany na [T3 Code](https://github.com/pingdotgg/t3code): serwer
prowadzi dziennik zdarzeń, a klient jest stale podłączony i odtwarza z niego stan.

- `packages/core` — typy zdarzeń i czysta funkcja stanu, wspólna dla serwera i przeglądarki.
- `apps/server` — Node.js, Hono, WebSocket, SQLite. Dziennik zdarzeń tylko do dopisywania.
- `apps/web` — React, CodeMirror, Tailwind; kolejka zmian w IndexedDB.

```bash
pnpm check    # typy i testy
```

Przykładowa usługa systemd jest w [deploy/skryba.service](deploy/skryba.service).

## Licencja

[MIT](LICENSE)

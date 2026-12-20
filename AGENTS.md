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

## Zasady

- Dziennik zdarzeń jest tylko do dopisywania. Nie zmieniaj znaczenia istniejących
  typów zdarzeń; nowe potrzeby to nowe typy albo nowe pola opcjonalne.
- Tekstów użytkownika nie wolno zgubić: żadnej zmiany, która nadpisuje wersję
  bez śladu w historii. Rozjazd dwóch urządzeń zostawia obie wersje.
- Serwer ma jednego pisarza. Skrypty piszące do bazy (`scripts/import.ts`)
  działają tylko przy zatrzymanym serwerze.
- W repozytorium nie ma prawdziwych tekstów ani adresów. Testy i wersja pokazowa
  korzystają wyłącznie z wymyślonych przykładów.
- Wywołania Claude idą przez oficjalny SDK w `apps/server/src/ai.ts`; każde
  zużycie jest zapisywane zdarzeniem `ai.used`.

## Sprawdzenie przed oddaniem

```
pnpm check        # typy i testy wszystkich pakietów
pnpm build        # aplikacja WWW i serwer
pnpm build:demo   # wersja pokazowa bez serwera
```

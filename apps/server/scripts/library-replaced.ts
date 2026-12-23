/**
 * Zaznacza, że baza w katalogu danych została wymieniona albo odtworzona z kopii.
 *
 *   node apps/server/scripts/library-replaced.ts --data <katalog danych>
 *
 * Przeglądarki trzymają kopię biblioteki i po połączeniu proszą tylko o zdarzenia,
 * których jeszcze nie znają. Gdy pod spodem jest już inny dziennik, dołożyłyby jego
 * końcówkę do starej kopii. Po tym poleceniu każde urządzenie z kopią sprzed wymiany
 * zaczyna od świeżej migawki. Serwer musi być zatrzymany.
 */
import fs from "node:fs";
import path from "node:path";
import { claim, serverIsRunning } from "../src/lock.ts";
import { Store } from "../src/store.ts";

const at = process.argv.indexOf("--data");
const dataDir = at >= 0 ? process.argv[at + 1] : undefined;
if (!dataDir) {
  console.error("Użycie: library-replaced.ts --data <katalog danych>");
  process.exit(1);
}
// Literówka w ścieżce założyłaby pustą bazę obok prawdziwej i polecenie wyglądałoby na udane.
if (!fs.existsSync(path.join(dataDir, "skryba.sqlite"))) {
  console.error(`W ${dataDir} nie ma bazy Skryby.`);
  process.exit(1);
}
if (serverIsRunning(dataDir)) {
  console.error("Serwer Skryby korzysta teraz z tego katalogu danych. Zatrzymaj go najpierw.");
  process.exit(1);
}
// Katalog jest zajęty na czas zapisu, żeby serwer nie wystartował w jego trakcie.
process.on("exit", claim(dataDir));
const store = new Store(dataDir);
console.log(`Dziennik liczy się teraz od numeru ${store.markReplaced()}. Każde urządzenie z wcześniejszą kopią zacznie od świeżej migawki.`);
store.close();

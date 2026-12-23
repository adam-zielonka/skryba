import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const made: string[] = [];

/**
 * Katalog tymczasowy testu, np. na bibliotekę. Znika razem z procesem pliku testów, także gdy test
 * się nie powiódł: bez tego każdy przebieg zostawiałby w katalogu tymczasowym kilkadziesiąt bibliotek.
 */
export function tempDir(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `skryba-${name}-`));
  made.push(dir);
  return dir;
}

process.on("exit", () => {
  for (const dir of made) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* katalog trzyma jeszcze otwarty plik (Windows): zostaje do sprzątania systemu */
    }
  }
});

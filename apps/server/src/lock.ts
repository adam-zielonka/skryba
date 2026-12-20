import fs from "node:fs";
import path from "node:path";

const file = (dataDir: string) => path.join(dataDir, "server.pid");

/** Czy działający serwer korzysta z tego katalogu danych. */
export function serverIsRunning(dataDir: string): boolean {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(file(dataDir), "utf8").trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: proces istnieje, ale należy do innego użytkownika.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Oznacza katalog danych jako zajęty przez ten proces. Dziennik zdarzeń ma
 * jednego pisarza: serwer trzyma stan w pamięci, więc drugi proces piszący
 * do tej samej bazy rozjechałby go z dyskiem.
 */
export function claim(dataDir: string): () => void {
  if (serverIsRunning(dataDir)) throw new Error(`Inny serwer Skryby używa już katalogu ${dataDir}.`);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(dataDir), String(process.pid), { mode: 0o600 });
  return () => {
    try {
      if (fs.readFileSync(file(dataDir), "utf8").trim() === String(process.pid)) fs.unlinkSync(file(dataDir));
    } catch {
      /* plik już zniknął */
    }
  };
}

import fs from "node:fs";
import path from "node:path";

const file = (dataDir: string) => path.join(dataDir, "server.pid");

/**
 * Chwila startu procesu według jądra (Linux): odróżnia serwer od obcego procesu, który po
 * restarcie maszyny dostał ten sam numer. Tam, gdzie nie ma /proc, zwraca null.
 */
function startOf(pid: number): string | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    // Nazwa programu stoi w nawiasach i może zawierać spacje, więc pola liczą się od ostatniego nawiasu.
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] || null;
  } catch {
    return null;
  }
}

/** Wiersz polecenia procesu (Linux); null tam, gdzie nie da się go przeczytać. */
function commandOf(pid: number): string | null {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
  } catch {
    return null;
  }
}

/** Znacznik zapisany w katalogu danych (null, gdy go nie ma) i to, czy proces, który go zostawił, wciąż działa. */
function holder(dataDir: string): { mark: string | null; running: boolean } {
  let mark: string;
  try {
    mark = fs.readFileSync(file(dataDir), "utf8").trim();
  } catch {
    return { mark: null, running: false };
  }
  const [first = "", started] = mark.split(/\s+/);
  const pid = Number(first);
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return { mark, running: false };
  try {
    process.kill(pid, 0);
  } catch (error) {
    // EPERM: proces istnieje, ale należy do innego użytkownika.
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return { mark, running: false };
  }
  // Serwer zabity bez sprzątania zostawia plik; po restarcie maszyny jego numer nosi zwykle inny
  // program. Zgadza się numer, ale nie chwila startu: to nie nasz serwer i katalog jest wolny.
  if (started) {
    const now = startOf(pid);
    return { mark, running: !(now && started !== now) };
  }
  // Plik starszej wersji ma sam numer procesu. Skryba zawsze działa pod Node, więc żywy proces
  // o tym numerze z innym wierszem polecenia (albo bez niego, jak wątek jądra) to nie serwer.
  const command = commandOf(pid);
  return { mark, running: command === null || /node|skryba/i.test(command) };
}

/** Czy działający serwer korzysta z tego katalogu danych. */
export function serverIsRunning(dataDir: string): boolean {
  return holder(dataDir).running;
}

/**
 * Oznacza katalog danych jako zajęty przez ten proces: serwer albo skrypt, który zapisuje
 * do biblioteki. Dziennik zdarzeń ma jednego pisarza: serwer trzyma stan w pamięci, więc
 * drugi proces piszący do tej samej bazy rozjechałby go z dyskiem.
 */
export function claim(dataDir: string): () => void {
  const busy = () => new Error(`Inny proces Skryby (serwer albo import) używa już katalogu ${dataDir}.`);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const mark = [process.pid, startOf(process.pid)].filter(Boolean).join(" ");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = holder(dataDir);
    if (seen.running) throw busy();
    try {
      // Plik po procesie, którego już nie ma, ustępuje, o ile wciąż jest tym samym plikiem: w tej chwili
      // katalog mógł zająć ktoś inny.
      if (seen.mark !== null && fs.readFileSync(file(dataDir), "utf8").trim() === seen.mark) fs.unlinkSync(file(dataDir));
      // „wx”: plik powstaje tylko wtedy, gdy żadnego nie ma. Z dwóch procesów, które ruszają naraz,
      // katalog dostaje jeden, a drugi przy następnym obrocie widzi go jako zajęty.
      fs.writeFileSync(file(dataDir), mark, { mode: 0o600, flag: "wx" });
      return () => {
        try {
          if (fs.readFileSync(file(dataDir), "utf8").trim() === mark) fs.unlinkSync(file(dataDir));
        } catch {
          /* plik już zniknął */
        }
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "ENOENT") throw error;
    }
  }
  throw busy();
}

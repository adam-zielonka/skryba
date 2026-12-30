import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BackupStatus, type CopiesReport, GIT_COPY_SCHEDULES, type GitCopyChange, type GitCopySchedule, type GitCopyStatus } from "@skryba/core";
import { KEY_VARIABLES, OWN_VARIABLES, quoted } from "./providers.ts";

/**
 * Kopie biblioteki, o których serwer wie: kopia w repozytorium Git, którą prowadzi sam, i kopia zapasowa
 * katalogu danych, którą robi program poza Skrybą.
 *
 * Kopię w Gicie robi ten sam skrypt co z terminala (`scripts/export-git.ts`, w wydaniu zbudowany obok serwera),
 * uruchamiany jako osobny proces: jego gwarancje (tylko pliki eksportu, wymuszona wysyłka wyłącznie po odbudowie
 * historii, o którą autor sam poprosił, odmowa w połowie scalania) zostają w jednym miejscu, a Git, który się
 * zawiesi, nie zatrzymuje serwera. Skrypt zapisuje każdą wersję tekstu osobnym wpisem w historii repozytorium. Serwer dokłada to, co
 * przy skrypcie robi człowiek: repozytorium w katalogu danych (`git-copy/repo`), harmonogram, adres wysyłki
 * i klucz. Ustawienia, stan i klucz leżą w `git-copy` w katalogu danych, nigdy w dzienniku zdarzeń: dziennik idzie
 * na każde urządzenie. Klucza prywatnego serwer nie oddaje nikomu; wysyłka idzie wyłącznie przez SSH tym kluczem.
 *
 * Stanu kopii zapasowej serwer nie wytwarza: czyta plik `backup-status.json`, który zostawia w katalogu danych
 * program robiący kopię.
 */

/** Błąd, który wraca do aplikacji jako zdanie dla autora, z kodem HTTP. */
export class CopyError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface CopiesOptions {
  dataDir: string;
  /** Skrypt kopii: zbudowany obok serwera albo ze źródeł; `null`, gdy to wydanie go nie ma. */
  script: string | null;
  /** Numer ostatniego zdarzenia w dzienniku. */
  seq(): number;
  /** Programy, którymi serwer się posługuje; testy podstawiają własne. */
  commands?: Partial<Record<"git" | "ssh" | "keygen", string>>;
  env?: NodeJS.ProcessEnv;
  now?(): Date;
}

interface Settings {
  schedule: GitCopySchedule;
  push: boolean;
}

interface State {
  last?: { at: string; ok: boolean; message: string };
  sentAt?: string;
}

const HOUR_MS = 3_600_000;
const TICK_MS = 60_000;
/** Kopia „raz na dobę” powstaje po tej godzinie czasu serwera. */
const NIGHT_HOUR = 3;
/** Wiersz opisu wpisu, którym skrypt kopii zaznacza, do którego zdarzenia dziennika doszła historia. */
const SEQ_LINE = /^Skryba-Zdarzenie: \d+$/m;
/** Bez limitu wysyłka, która się zawiesi, wstrzymałaby każdą następną kopię. */
const RUN_TIMEOUT_MS = 15 * 60_000;
const GIT_TIMEOUT_MS = 20_000;
const MAX_MESSAGE = 2000;
const MAX_REMOTE = 300;
const MAX_BACKUPS = 8;

/**
 * Adres repozytorium: tylko SSH, w jednej z dwóch postaci, z ostrożnym zestawem znaków. Git przyjmuje też adresy,
 * które uruchamiają polecenie (`ext::`) albo czytają pliki serwera, a adres przychodzi z przeglądarki.
 */
const HOST = "[a-z0-9]([a-z0-9.-]*[a-z0-9])?";
const USER = "[a-z_][a-z0-9_.-]*";
const REPO_PATH = "[a-z0-9_.~/][a-z0-9_.~/-]*";
const SCP_LIKE = new RegExp(`^${USER}@${HOST}:${REPO_PATH}$`, "i");
const SSH_URL = new RegExp(`^ssh://${USER}@${HOST}(:\\d{1,5})?/${REPO_PATH}$`, "i");

/** Dlaczego tego adresu serwer nie przyjmie; `null`, gdy przyjmie. */
export function remoteError(address: string): string | null {
  if (address.length > MAX_REMOTE) return "Adres repozytorium jest za długi.";
  if (/^https?:\/\//i.test(address)) return "Podaj adres SSH repozytorium, na przykład git@github.com:ty/kopia-skryby.git. Adres https wymagałby hasła, a serwer łączy się tylko kluczem.";
  if (!SCP_LIKE.test(address) && !SSH_URL.test(address)) return "To nie wygląda na adres SSH repozytorium. Ma postać git@serwer:ścieżka/repozytorium.git albo ssh://git@serwer/ścieżka.";
  return null;
}

interface Ran {
  code: number | null;
  out: string;
  err: string;
  /** Programu nie ma albo nie wolno go uruchomić. */
  missing: boolean;
  timedOut: boolean;
}

function exec(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number }): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(command, args, { ...options, maxBuffer: 8 * 1024 * 1024, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const failure = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
      const told = { out: String(stdout), err: String(stderr).trim() };
      if (failure && (failure.code === "ENOENT" || failure.code === "EACCES")) return resolve({ code: null, ...told, missing: true, timedOut: false });
      resolve({ code: failure ? (typeof failure.code === "number" ? failure.code : 1) : 0, ...told, missing: false, timedOut: failure?.killed === true });
    });
  });
}

const isTime = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Jedna pozycja pliku `backup-status.json` w postaci, którą serwer oddaje aplikacji; `null`, gdy nic z niej nie wynika. */
function backupFrom(entry: unknown, seq: number): BackupStatus | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
  const told = entry as Record<string, unknown>;
  const status: BackupStatus = { name: typeof told.name === "string" && told.name.trim() ? told.name.trim().slice(0, 80) : "Kopia zapasowa" };
  if (isTime(told.at)) status.at = new Date(told.at).toISOString();
  for (const field of ["seq", "bytes", "attachments", "kept"] as const) {
    if (isCount(told[field])) status[field] = Math.floor(told[field]);
  }
  if (isCount(told.everyHours) && told.everyHours > 0) status.everyHours = told.everyHours;
  const failed = told.failed;
  if (typeof failed === "object" && failed !== null && isTime((failed as Record<string, unknown>).at)) {
    const reason = (failed as Record<string, unknown>).reason;
    status.failed = { at: new Date((failed as { at: string }).at).toISOString(), ...(typeof reason === "string" && reason.trim() ? { reason: reason.trim().slice(0, 300) } : {}) };
  }
  if (status.at === undefined && status.failed === undefined) return null;
  // Kopia nowsza niż dziennik to kopia innej biblioteki (baza odtworzona ze starszej): nie ma czego doliczać.
  if (status.at !== undefined && status.seq !== undefined && status.seq <= seq) status.behind = seq - status.seq;
  return status;
}

/**
 * Stan kopii zapasowych z pliku w katalogu danych: jeden obiekt albo lista. Pliku może nie być, może być w połowie
 * zapisany albo napisany przez program, którego nikt tu nie zna, więc każde pole jest sprawdzane, a zły plik
 * znaczy po prostu „serwer nie wie o żadnej kopii”.
 */
export function readBackups(file: string, seq: number): BackupStatus[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  return entries
    .slice(0, MAX_BACKUPS)
    .map((entry) => backupFrom(entry, seq))
    .filter((status): status is BackupStatus => status !== null);
}

function readJson(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(`Nie udało się wczytać ${file}: ${error instanceof Error ? error.message : String(error)}.`);
    return {};
  }
}

export class Copies {
  private readonly options: CopiesOptions;
  private readonly dir: string;
  private readonly repo: string;
  private readonly keyFile: string;
  private readonly hostsFile: string;
  private readonly settingsFile: string;
  private readonly stateFile: string;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private settings: Settings;
  private state: State;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: CopiesOptions) {
    this.options = options;
    this.dir = path.join(options.dataDir, "git-copy");
    this.repo = path.join(this.dir, "repo");
    this.keyFile = path.join(this.dir, "key");
    this.hostsFile = path.join(this.dir, "known_hosts");
    this.settingsFile = path.join(this.dir, "settings.json");
    this.stateFile = path.join(this.dir, "state.json");
    // Git i ssh nie dostają kluczy do modeli ani ustawień Skryby, ani niczego, co wskazałoby im inne repozytorium,
    // inny klucz albo agenta kluczy z konta, z którego ktoś uruchomił serwer.
    this.baseEnv = { ...(options.env ?? process.env) };
    for (const name of Object.keys(this.baseEnv)) {
      if (KEY_VARIABLES.includes(name) || OWN_VARIABLES.test(name) || name.startsWith("GIT_") || name === "SSH_AUTH_SOCK" || name === "SSH_ASKPASS") delete this.baseEnv[name];
    }
    const saved = readJson(this.settingsFile);
    this.settings = {
      schedule: (GIT_COPY_SCHEDULES as readonly unknown[]).includes(saved.schedule) ? (saved.schedule as GitCopySchedule) : "off",
      push: saved.push === true,
    };
    const state = readJson(this.stateFile);
    const last = state.last as Record<string, unknown> | undefined;
    this.state = {
      ...(typeof last === "object" && last !== null && isTime(last.at) ? { last: { at: last.at, ok: last.ok === true, message: typeof last.message === "string" ? last.message.slice(0, MAX_MESSAGE) : "" } } : {}),
      ...(isTime(state.sentAt) ? { sentAt: state.sentAt } : {}),
    };
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private command(name: "git" | "ssh" | "keygen"): string {
    return this.options.commands?.[name] ?? (name === "keygen" ? "ssh-keygen" : name);
  }

  /** Zapis w całości, przez plik obok i zamianę: przerwany zapis nie zostawia połowy ustawień. */
  private write(file: string, value: unknown): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const next = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(next, file);
  }

  /**
   * Otoczenie Gita: żadnych ustawień użytkownika ani systemu, żadnego pytania o hasło, żadnego repozytorium
   * powyżej katalogu kopii (katalog danych bywa w środku innego repozytorium) i wysyłka wyłącznie przez SSH,
   * kluczem kopii, z własną listą znanych serwerów.
   */
  private env(): NodeJS.ProcessEnv {
    const ssh = [
      quoted(this.command("ssh")),
      "-F /dev/null",
      `-i ${quoted(this.keyFile)}`,
      "-o IdentitiesOnly=yes",
      "-o IdentityAgent=none",
      "-o BatchMode=yes",
      // Klucz serwera repozytorium jest zapamiętywany przy pierwszym połączeniu; zmieniony potem zatrzymuje wysyłkę.
      "-o StrictHostKeyChecking=accept-new",
      `-o ${quoted(`UserKnownHostsFile="${this.hostsFile}"`)}`,
      "-o GlobalKnownHostsFile=/dev/null",
      "-o ConnectTimeout=20",
    ].join(" ");
    return {
      ...this.baseEnv,
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CEILING_DIRECTORIES: this.dir,
      GIT_ALLOW_PROTOCOL: "ssh",
      GIT_SSH_COMMAND: ssh,
    };
  }

  private hasRepo(): boolean {
    return fs.existsSync(path.join(this.repo, ".git"));
  }

  private git(args: string[]): Promise<Ran> {
    return exec(this.command("git"), args, { cwd: this.hasRepo() ? this.repo : this.options.dataDir, env: this.env(), timeout: GIT_TIMEOUT_MS });
  }

  /** Repozytorium kopii zakłada serwer, w swoim katalogu danych; cudzego nie zakłada ani nie zmienia. */
  private async ensureRepo(): Promise<void> {
    if (this.hasRepo()) return;
    fs.mkdirSync(this.repo, { recursive: true, mode: 0o700 });
    const made = await exec(this.command("git"), ["init", "--quiet", "--initial-branch=main"], { cwd: this.repo, env: this.env(), timeout: GIT_TIMEOUT_MS });
    if (made.missing) throw new CopyError("Na serwerze nie ma programu git.", 503);
    if (made.code !== 0) throw new CopyError(`Nie udało się założyć repozytorium kopii.${made.err ? ` ${made.err}` : ""}`, 500);
    // Wysyłka bez nazwy gałęzi po drugiej stronie: zwykłe `git push` skryptu trafia w gałąź o tej samej nazwie.
    await this.git(["config", "push.default", "current"]);
  }

  private async remote(): Promise<string | null> {
    if (!this.hasRepo()) return null;
    const told = await this.git(["config", "--get", "remote.origin.url"]);
    return told.code === 0 && told.out.trim() ? told.out.trim() : null;
  }

  private publicKey(): string | null {
    try {
      return fs.readFileSync(`${this.keyFile}.pub`, "utf8").trim() || null;
    } catch {
      return null;
    }
  }

  /** Odciski kluczy zapamiętanych serwerów: „github.com · ED25519 · SHA256:…”. */
  private async hostKeys(): Promise<string[]> {
    if (!fs.existsSync(this.hostsFile)) return [];
    const told = await exec(this.command("keygen"), ["-l", "-f", this.hostsFile], { cwd: this.options.dataDir, env: this.baseEnv, timeout: GIT_TIMEOUT_MS });
    if (told.code !== 0) return [];
    const keys: string[] = [];
    for (const line of told.out.split("\n")) {
      const found = /^\d+ (\S+) (\S+) \(([^)]+)\)$/.exec(line.trim());
      if (found) keys.push(`${found[2]} · ${found[3]} · ${found[1]}`);
    }
    return keys.slice(0, 12);
  }

  /** Kiedy kopia ma powstać sama; `null`, gdy harmonogram jest wyłączony. Chwila w przeszłości znaczy „teraz”. */
  private nextRun(): Date | null {
    const { schedule } = this.settings;
    if (schedule === "off") return null;
    const last = this.state.last;
    if (!last) return new Date(0);
    const at = Date.parse(last.at);
    // Nieudana kopia ponawia się po godzinie także przy kopii nocnej: sieć zwykle wraca wcześniej niż następna noc.
    if (schedule === "hourly" || !last.ok) return new Date(at + HOUR_MS);
    const night = new Date(at);
    night.setHours(NIGHT_HOUR, 0, 0, 0);
    if (night.getTime() <= at) night.setDate(night.getDate() + 1);
    return night;
  }

  async status(): Promise<GitCopyStatus> {
    const version = await exec(this.command("git"), ["--version"], { cwd: this.options.dataDir, env: this.env(), timeout: GIT_TIMEOUT_MS });
    const unavailable = !this.options.script ? "To wydanie serwera nie ma skryptu kopii." : version.missing || version.code !== 0 ? "Na serwerze nie ma programu git." : undefined;
    const status: GitCopyStatus = {
      ...(unavailable ? { unavailable } : {}),
      schedule: this.settings.schedule,
      remote: null,
      push: false,
      publicKey: this.publicKey(),
      hostKeys: await this.hostKeys(),
      running: this.running !== null,
      ...(this.state.last ? { last: this.state.last } : {}),
      commits: 0,
      unsent: null,
      ...(this.state.sentAt ? { sentAt: this.state.sentAt } : {}),
    };
    if (!unavailable && this.hasRepo()) {
      status.remote = await this.remote();
      status.push = this.settings.push && status.remote !== null;
      const newest = await this.git(["log", "-1", "--format=%H%x00%cI%x00%s"]);
      const [id, at, subject] = newest.code === 0 ? newest.out.trim().split("\0") : [];
      if (id && at && isTime(at)) {
        status.commit = { id: id.slice(0, 12), at: new Date(at).toISOString(), subject: (subject ?? "").slice(0, 200) };
        const all = await this.git(["rev-list", "--count", "HEAD"]);
        status.commits = all.code === 0 ? Number(all.out.trim()) || 0 : 0;
        // Historia od początku biblioteki zaczyna się wpisem skryptu, który zna numer zdarzenia. Kopia włączona
        // przed historią wersji zaczyna się wpisem zbiorczym z dnia włączenia: tę da się odbudować.
        const root = await this.git(["log", "--max-parents=0", "--format=%B", "HEAD"]);
        if (root.code === 0) status.history = SEQ_LINE.test(root.out) ? "full" : "partial";
        if (status.remote !== null) {
          // Wpisy, których nie ma na żadnej gałęzi zapamiętanej z serwera repozytorium: przed pierwszą wysyłką wszystkie.
          const waiting = await this.git(["rev-list", "--count", "HEAD", "--not", "--remotes=origin"]);
          status.unsent = waiting.code === 0 ? Number(waiting.out.trim()) || 0 : null;
        }
      }
    }
    const next = unavailable ? null : this.nextRun();
    if (next) status.next = new Date(Math.max(next.getTime(), this.now().getTime())).toISOString();
    return status;
  }

  async report(): Promise<CopiesReport> {
    return { git: await this.status(), backups: readBackups(path.join(this.options.dataDir, "backup-status.json"), this.options.seq()) };
  }

  /** Zmienia harmonogram, adres repozytorium poza serwerem albo to, czy kopia ma tam wychodzić. */
  async change(change: GitCopyChange): Promise<void> {
    if (this.running) throw new CopyError("Kopia właśnie trwa. Zmień ustawienia, gdy się skończy.", 409);
    const next: Settings = { ...this.settings };
    if (change.schedule !== undefined) {
      if (!(GIT_COPY_SCHEDULES as readonly unknown[]).includes(change.schedule)) throw new CopyError("Nieznany harmonogram kopii.");
      next.schedule = change.schedule;
    }
    if (change.remote !== undefined) {
      if (change.remote !== null && typeof change.remote !== "string") throw new CopyError("Zły zapis adresu repozytorium.");
      const address = (change.remote ?? "").trim();
      if (address === "") {
        if (this.hasRepo()) await this.git(["remote", "remove", "origin"]);
        next.push = false;
      } else {
        const reason = remoteError(address);
        if (reason) throw new CopyError(reason);
        await this.ensureRepo();
        const known = await this.remote();
        const set = await this.git(known === null ? ["remote", "add", "origin", address] : ["remote", "set-url", "origin", address]);
        if (set.code !== 0) throw new CopyError(`Nie udało się zapisać adresu repozytorium.${set.err ? ` ${set.err}` : ""}`, 500);
      }
      // Nowy adres to może być inny serwer, a ten sam adres zapisany jeszcze raz to zgoda autora na jego nowy klucz.
      fs.rmSync(this.hostsFile, { force: true });
    }
    if (change.push !== undefined) {
      if (typeof change.push !== "boolean") throw new CopyError("Złe ustawienie wysyłki.");
      if (change.push) {
        if ((await this.remote()) === null) throw new CopyError("Najpierw podaj adres repozytorium, do którego kopia ma wychodzić.", 409);
        if (this.publicKey() === null) throw new CopyError("Najpierw utwórz klucz i dodaj go w ustawieniach repozytorium.", 409);
      }
      next.push = change.push;
    }
    this.settings = next;
    this.write(this.settingsFile, next);
  }

  /**
   * Tworzy klucz, którym serwer będzie się łączył z repozytorium; poprzedni znika. Prywatna połowa zostaje
   * w katalogu danych (plik czytelny tylko dla usługi), publiczną autor wpisuje w ustawieniach repozytorium.
   */
  async newKey(): Promise<void> {
    if (this.running) throw new CopyError("Kopia właśnie trwa. Wymień klucz, gdy się skończy.", 409);
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const file of [this.keyFile, `${this.keyFile}.pub`]) fs.rmSync(file, { force: true });
    const made = await exec(this.command("keygen"), ["-q", "-t", "ed25519", "-N", "", "-C", "skryba-kopia", "-f", this.keyFile], { cwd: this.dir, env: this.baseEnv, timeout: GIT_TIMEOUT_MS });
    if (made.missing) throw new CopyError("Na serwerze nie ma programu ssh-keygen, którym powstaje klucz.", 503);
    if (made.code !== 0 || this.publicKey() === null) throw new CopyError(`Nie udało się utworzyć klucza.${made.err ? ` ${made.err}` : ""}`, 500);
  }

  /**
   * Zaczyna kopię i oddaje obietnicę jej końca. Kopia, która się nie udała, zostawia powód w stanie, nie wyjątek.
   * `rebuild` zastępuje historię repozytorium historią od pierwszego zdarzenia biblioteki; wysyłka jest potem
   * wymuszona, więc o to prosi tylko autor, nigdy harmonogram.
   */
  run(options: { rebuild?: boolean } = {}): Promise<void> {
    if (this.running) throw new CopyError("Kopia właśnie trwa.", 409);
    this.running = this.execute(options.rebuild === true).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async execute(rebuild: boolean): Promise<void> {
    let ok = false;
    let message: string;
    let sent = false;
    try {
      const { script } = this.options;
      if (!script) throw new CopyError("To wydanie serwera nie ma skryptu kopii.", 503);
      await this.ensureRepo();
      // Serwer jest jedynym, kto pisze do tego repozytorium, i robi to jedną kopią naraz: blokada, która tu leży,
      // została po kopii przerwanej restartem i zatrzymałaby każdą następną.
      fs.rmSync(path.join(this.repo, ".git", "index.lock"), { force: true });
      const push = this.settings.push && (await this.remote()) !== null;
      const ran = await exec(process.execPath, [script, "--data", this.options.dataDir, "--repo", this.repo, ...(push ? ["--push"] : []), ...(rebuild ? ["--rebuild"] : [])], { cwd: this.dir, env: this.env(), timeout: RUN_TIMEOUT_MS });
      if (ran.timedOut) throw new CopyError("Kopia nie skończyła się w kwadrans i została przerwana.");
      ok = ran.code === 0;
      sent = ok && push;
      message = (ok ? ran.out : ran.err || ran.out) || (ok ? "Kopia gotowa." : "Kopia się nie powiodła.");
    } catch (error) {
      if (!(error instanceof CopyError)) console.error(error);
      message = error instanceof CopyError ? error.message : "Kopia się nie powiodła: błąd serwera.";
    }
    // Skrypt mówi językiem terminala: ścieżka katalogu i nazwa opcji nic autorowi nie dają.
    message = message.replaceAll(` do ${this.repo}`, "").replace(" przy następnym uruchomieniu z --push", " przy następnej kopii").replace(" (git push --force)", "").trim();
    const at = this.now().toISOString();
    this.state = { last: { at, ok, message: message.slice(-MAX_MESSAGE) }, ...(sent ? { sentAt: at } : this.state.sentAt ? { sentAt: this.state.sentAt } : {}) };
    try {
      this.write(this.stateFile, this.state);
    } catch (error) {
      console.error(`Nie udało się zapisać stanu kopii: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }

  /** Sprawdza, czy pora na kopię z harmonogramu. Woła to zegar; testy wołają wprost. */
  tick(): Promise<void> | null {
    const next = this.nextRun();
    if (this.running || !next || next.getTime() > this.now().getTime()) return null;
    return this.run();
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Gdzie leży skrypt kopii: obok zbudowanego serwera albo w źródłach, gdy serwer działa prosto z nich. */
export function copyScript(): string | null {
  const here = import.meta.dirname;
  for (const candidate of [path.join(here, "export-git.mjs"), path.join(here, "../scripts/export-git.ts")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

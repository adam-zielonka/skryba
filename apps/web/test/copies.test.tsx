import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BackupStatus, CopiesReport, GitCopyChange, GitCopyStatus, ServerInfo, ServerStatus } from "@skryba/core";
import { createDemoBackend } from "../src/backend/demo.ts";
import { BackendError } from "../src/backend/types.ts";
import { backupLevel, backupSummary, backupWarning, copySubject, gitCopySummary, gitPushSummary, uptimeLabel } from "../src/lib/copies.ts";
import { type FakeServer, button, choose, click, fakeServer, hasButton, launch, page, settled, shutdown, type, until, wait } from "./harness.tsx";

/**
 * Ustawienia → Kopie i → Serwer oraz zdania o autorze w „AI i dyktowanie”. Serwer jest na niby i pamięta tyle co
 * prawdziwy: harmonogram, adres, czy ma klucz i co powiedziała ostatnia kopia. Klucza prywatnego nie ma tu wcale.
 */

const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

const NOW = new Date(2026, 10, 3, 12, 0, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute, 0).toISOString();
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

const git = (extra: Partial<GitCopyStatus> = {}): GitCopyStatus => ({ schedule: "off", remote: null, push: false, publicKey: null, hostKeys: [], running: false, commits: 0, unsent: null, ...extra });

test("stan kopii zapasowej słowami: aktualna, spóźniona, nieudana, a nieudana próba sprzed udanej kopii się nie liczy", () => {
  const fresh: BackupStatus = { name: "Chmura", at: at(3, 3, 13), seq: 90, bytes: 812 * 1024 * 1024, attachments: 323, kept: 14, everyHours: 24, behind: 0 };
  expect(backupLevel(fresh, NOW)).toBe("ok");
  expect(plain(backupSummary(fresh, NOW))).toBe("Ostatnia udana: dziś o 3:13. 812 MB, 323 załączniki. Ma wszystko, co jest dziś w dzienniku zdarzeń. Program trzyma 14 ostatnich kopii.");
  expect(backupWarning(fresh, NOW)).toBe("");

  expect(plain(backupSummary({ ...fresh, behind: 1 }, NOW))).toContain("Od tej kopii w dzienniku przybyło 1 zdarzenie.");
  expect(plain(backupSummary({ ...fresh, behind: 3 }, NOW))).toContain("przybyły 3 zdarzenia.");
  expect(plain(backupSummary({ ...fresh, behind: 1240 }, NOW))).toContain("przybyło 1240 zdarzeń.");
  expect(plain(backupSummary({ name: "Chmura", at: at(3, 3, 13) }, NOW))).toBe("Ostatnia udana: dziś o 3:13.");

  // Jedna opuszczona noc to jeszcze nie alarm; dwie już tak.
  expect(backupLevel({ ...fresh, at: at(2, 3, 13) }, NOW)).toBe("ok");
  const late = { ...fresh, at: at(1, 3, 13) };
  expect(backupLevel(late, NOW)).toBe("late");
  expect(backupWarning(late, NOW)).toBe("Kopia się spóźnia: miała powstawać co dobę.");
  expect(backupWarning({ ...late, everyHours: 6 }, NOW)).toBe("Kopia się spóźnia: miała powstawać co 6 godzin.");
  expect(backupLevel({ name: "Bez rytmu", at: at(1, 3, 13) }, NOW)).toBe("ok");

  const failed = { ...fresh, at: at(2, 3, 13), failed: { at: at(3, 3, 12), reason: "rclone failed (exit 1)." } };
  expect(backupLevel(failed, NOW)).toBe("failed");
  expect(backupWarning(failed, NOW)).toBe("Ostatnia próba, dziś o 3:12, się nie udała: rclone failed (exit 1).");
  expect(backupLevel({ ...fresh, failed: { at: at(2, 3, 12) } }, NOW)).toBe("ok");
  expect(backupLevel({ name: "Nigdy", failed: { at: at(3, 3, 12) } }, NOW)).toBe("failed");
  expect(backupSummary({ name: "Nigdy", failed: { at: at(3, 3, 12) } }, NOW)).toBe("Serwer nie zna żadnej udanej kopii z tego miejsca.");
  expect(backupWarning({ name: "Nigdy", failed: { at: at(3, 3, 12) } }, NOW)).toBe("Ostatnia próba, dziś o 3:12, się nie udała.");
});

test("stan kopii w Gicie słowami: ostatni wpis, kopia bez zmian i wysyłka", () => {
  expect(copySubject("Kopia biblioteki Skryby z 2026-11-03: 3 zmienione pliki")).toBe("3 zmienione pliki");
  expect(gitCopySummary(git(), NOW)).toBe("Jeszcze żadnej. Pierwsza zapisze wszystkie teksty.");
  const commit = { id: "4f1c2ab09d3e", at: at(2, 3, 4), subject: "Kopia biblioteki Skryby z 2026-11-02: 3 zmienione pliki" };
  expect(gitCopySummary(git({ commit, commits: 1, last: { at: at(2, 3, 4), ok: true, message: "" } }), NOW)).toBe("Ostatni wpis: wczoraj o 3:04, 3 zmienione pliki. W historii repozytorium jest 1 wpis.");
  expect(gitCopySummary(git({ commit, commits: 212, last: { at: at(3, 3, 1), ok: true, message: "" } }), NOW)).toBe(
    "Ostatni wpis: wczoraj o 3:04, 3 zmienione pliki. W historii repozytorium jest 212 wpisów. Sprawdzona dziś o 3:01: bez zmian.",
  );
  expect(gitCopySummary(git({ commit, commits: 3, last: { at: at(3, 3, 1), ok: false, message: "błąd" } }), NOW)).toBe("Ostatni wpis: wczoraj o 3:04, 3 zmienione pliki. W historii repozytorium są 3 wpisy.");
  // Wpis jednej wersji tekstu zostaje cały, a historia od początku biblioteki mówi to o sobie.
  const version = { id: "9c1d2ab09d3e", at: at(2, 3, 4), subject: "Teczka / Latarnia: pisanie" };
  expect(copySubject(version.subject)).toBe("Teczka / Latarnia: pisanie");
  expect(gitCopySummary(git({ commit: version, commits: 824, history: "full", last: { at: at(2, 3, 4), ok: true, message: "" } }), NOW)).toBe(
    "Ostatni wpis: wczoraj o 3:04, Teczka / Latarnia: pisanie. W historii repozytorium są 824 wpisy, od początku biblioteki.",
  );
  expect(gitCopySummary(git({ commit: version, commits: 5, history: "partial" }), NOW)).toBe("Ostatni wpis: wczoraj o 3:04, Teczka / Latarnia: pisanie. W historii repozytorium jest 5 wpisów.");

  expect(gitPushSummary(git(), NOW)).toMatch(/^Bez adresu repozytorium kopia zostaje na tym serwerze/);
  const remote = "git@git.example.org:autorka/kopia.git";
  expect(gitPushSummary(git({ remote }), NOW)).toMatch(/^Wysyłka jest wyłączona/);
  expect(gitPushSummary(git({ remote, push: true, unsent: 0 }), NOW)).toBe("Pierwsza kopia wyjdzie razem z pierwszym wpisem.");
  expect(gitPushSummary(git({ remote, push: true, commit, commits: 2, unsent: 2 }), NOW)).toBe("2 wpisy czekają na wysłanie; wyjdą przy następnej kopii.");
  expect(gitPushSummary(git({ remote, push: true, commit, commits: 2, unsent: 1 }), NOW)).toBe("1 wpis czeka na wysłanie; wyjdzie przy następnej kopii.");
  expect(gitPushSummary(git({ remote, push: true, commit, commits: 2, unsent: 0, sentAt: at(2, 3, 5) }), NOW)).toBe("Wszystko wysłane, ostatnio wczoraj o 3:05.");

  expect(uptimeLabel(at(3, 11, 30), NOW)).toBe("niecałą godzinę");
  expect(uptimeLabel(at(3, 7), NOW)).toBe("5 godzin");
  expect(uptimeLabel(at(1, 12), NOW)).toBe("2 dni");
});

interface Served {
  schedule: GitCopyStatus["schedule"];
  remote: string | null;
  push: boolean;
  key: string | null;
  running: boolean;
  commits: number;
  history?: GitCopyStatus["history"];
  last?: GitCopyStatus["last"];
  backups: BackupStatus[];
}

/** Serwer z kopiami, które ustawia test; zapamiętuje, o co aplikacja prosiła, a kopię kończy na życzenie testu. */
function serving(start: Partial<Served> = {}) {
  const server: FakeServer = fakeServer({ claude: true });
  const state: Served = { schedule: "off", remote: null, push: false, key: null, running: false, commits: 0, backups: [], ...start };
  const asked: { what: string; body?: unknown }[] = [];
  const report = (): CopiesReport => ({
    git: {
      schedule: state.schedule,
      remote: state.remote,
      push: state.push,
      publicKey: state.key,
      hostKeys: state.remote && state.commits > 0 && state.push ? ["git.example.org · ED25519 · SHA256:odciskProbny"] : [],
      running: state.running,
      ...(state.last ? { last: state.last } : {}),
      ...(state.commits > 0 ? { commit: { id: "abc1234def56", at: new Date().toISOString(), subject: "Kopia biblioteki Skryby z 2026-11-03: 2 zmienione pliki" } } : {}),
      commits: state.commits,
      ...(state.history ? { history: state.history } : {}),
      unsent: state.remote === null ? null : 0,
    },
    backups: state.backups,
  });
  Object.assign(server.backend, {
    copies: async () => {
      asked.push({ what: "read" });
      return report();
    },
    changeGitCopy: async (change: GitCopyChange) => {
      asked.push({ what: "change", body: change });
      if (change.schedule) state.schedule = change.schedule;
      if (change.remote !== undefined) {
        if (change.remote?.startsWith("https://")) throw new BackendError("Podaj adres SSH repozytorium.", 400);
        state.remote = change.remote;
        if (change.remote === null) state.push = false;
      }
      if (change.push !== undefined) state.push = change.push;
      return report();
    },
    runGitCopy: async (options?: { rebuild?: boolean }) => {
      asked.push({ what: "run", ...(options ? { body: options } : {}) });
      state.running = true;
      return report();
    },
    newGitCopyKey: async () => {
      asked.push({ what: "key" });
      state.key = `ssh-ed25519 AAAAkluczProbny${asked.filter((entry) => entry.what === "key").length} skryba-kopia`;
      return report();
    },
  });
  const finish = (ok: boolean, message: string) => {
    state.running = false;
    if (ok) state.commits += 1;
    state.last = { at: new Date().toISOString(), ok, message };
  };
  return { server, state, asked, finish };
}

const section = (title: string): HTMLElement => {
  const heading = [...document.querySelectorAll("h3")].find((h) => h.textContent === title);
  if (!heading) throw new Error(`Brak grupy „${title}”\n${page().slice(0, 600)}`);
  return heading.closest("section") as HTMLElement;
};
const text = (title: string) => plain(section(title).textContent ?? "");
const note = () => document.querySelector('[data-testid="copy-note"]')?.textContent ?? "";
const open = async (server: FakeServer) => {
  await launch(server.backend, "#/ustawienia/kopie");
  await until(() => [...document.querySelectorAll("h3")].some((h) => h.textContent === "Kopia w repozytorium Git"), "grupa kopii w Gicie");
};
const changes = (asked: { what: string; body?: unknown }[]) => asked.filter((entry) => entry.what === "change").map((entry) => entry.body);

test("serwer bez kopii zapasowej mówi to wprost, a z kopią pokazuje jej stan i to, co jest nie tak", async () => {
  const none = serving();
  await open(none.server);
  expect(text("Kopia zapasowa serwera")).toContain("Serwer nie wie o żadnej kopii zapasowej");
  expect(text("Kopia zapasowa serwera")).toContain("backup-status.json");
  await shutdown();

  const now = Date.now();
  const hours = (n: number) => new Date(now - n * 3_600_000).toISOString();
  const some = serving({
    backups: [
      { name: "Dysk w chmurze", at: hours(5), seq: 90, bytes: 2 * 1024 * 1024, attachments: 5, kept: 14, everyHours: 24, behind: 12 },
      { name: "Drugi dysk", at: hours(80), everyHours: 24, failed: { at: hours(3), reason: "brak miejsca" } },
      { name: "Dysk w piwnicy", at: hours(200), everyHours: 24 },
    ],
  });
  await open(some.server);
  const levels = [...document.querySelectorAll('[data-testid="backup-level"]')].map((el) => `${el.getAttribute("data-level")}: ${el.textContent}`);
  expect(levels).toEqual(["ok: Aktualna", "failed: Nieudana", "late: Spóźniona"]);
  const backups = text("Kopia zapasowa serwera");
  expect(backups).toContain("Dysk w chmurze");
  expect(backups).toMatch(/2,0 MB, 5 załączników\. Od tej kopii w dzienniku przybyło 12 zdarzeń\. Program trzyma 14 ostatnich kopii\./);
  const warnings = [...document.querySelectorAll('[data-testid="backup-warning"]')].map((el) => el.textContent);
  expect(warnings).toHaveLength(2);
  expect(warnings[0]).toMatch(/^Ostatnia próba, .+, się nie udała: brak miejsca\.$/);
  expect(warnings[1]).toBe("Kopia się spóźnia: miała powstawać co dobę.");

  // „Odśwież” pyta serwer jeszcze raz.
  const before = some.asked.filter((entry) => entry.what === "read").length;
  await click(button("Odśwież", section("Kopia zapasowa serwera")));
  await until(() => some.asked.filter((entry) => entry.what === "read").length > before, "ponowne pytanie o kopie");
});

test("kopia w Gicie: harmonogram, kopia na żądanie i jej wynik, także nieudany", async () => {
  const { server, state, asked, finish } = serving();
  await open(server);
  expect(text("Kopia w repozytorium Git")).toContain("Serwer nie robi tej kopii sam.");
  expect(text("Kopia w repozytorium Git")).toContain("Jeszcze żadnej. Pierwsza zapisze wszystkie teksty.");

  await choose(document.querySelector('[aria-label="Jak często serwer robi kopię w repozytorium Git"]'), "Raz na dobę, nocą");
  await until(() => state.schedule === "daily", "zapis harmonogramu");
  expect(changes(asked)).toEqual([{ schedule: "daily" }]);
  await until(() => text("Kopia w repozytorium Git").includes("Kopia bez zmian w tekstach nie zostawia wpisu."), "opis włączonego harmonogramu");

  await click(button("Zrób kopię teraz"));
  await until(() => hasButton("Kopia trwa"), "kopia w toku");
  expect(button("Kopia trwa").disabled).toBe(true);
  expect(text("Kopia w repozytorium Git")).toContain("Kopia trwa…");
  // Aplikacja sama dopytuje, aż serwer skończy.
  finish(true, "Zapisano 2 tekstów; usunięto 0 nieaktualnych plików.");
  await until(() => hasButton("Zrób kopię teraz"), "koniec kopii", 6000);
  expect(text("Kopia w repozytorium Git")).toMatch(/Ostatni wpis: dziś o \d?\d:\d\d, 2 zmienione pliki\. W historii repozytorium jest 1 wpis\./);
  expect(document.querySelector('[data-testid="copy-failure"]')).toBeNull();

  await click(button("Zrób kopię teraz"));
  await until(() => hasButton("Kopia trwa"), "druga kopia w toku");
  finish(false, "Nie udało się wysłać kopii (git push). Kopia jest zapisana w repozytorium na tym komputerze i wyjdzie przy następnej kopii.\nssh: connect to host git.example.org port 22: Connection timed out");
  await until(() => document.querySelector('[data-testid="copy-failure"]') !== null, "powód nieudanej kopii", 6000);
  const failure = document.querySelector('[data-testid="copy-failure"]')?.textContent ?? "";
  expect(failure).toMatch(/Ostatnia próba, dziś o \d?\d:\d\d, się nie udała\. Nie udało się wysłać kopii \(git push\)\./);
  expect(failure).toContain("Connection timed out");
});

test("odbudowa historii: wiersz jest tylko przy kopii sprzed historii wersji, a przycisk pyta drugi raz", async () => {
  const { server, state, asked, finish } = serving({ commits: 2, history: "partial", remote: "git@git.example.org:autorka/kopia.git", key: "ssh-ed25519 AAAAkluczProbny skryba-kopia", push: true });
  await open(server);
  expect(text("Kopia w repozytorium Git")).toContain("Historia tego repozytorium zaczyna się w dniu, w którym kopia została włączona.");
  await click(button("Odbuduj historię"));
  // Pierwsze naciśnięcie niczego nie wysyła: mówi, co zniknie, także poza serwerem.
  expect(asked.filter((entry) => entry.what === "run")).toEqual([]);
  expect(text("Kopia w repozytorium Git")).toContain("Dotychczasowe wpisy znikną, także z repozytorium poza serwerem: wysyłka zastąpi tam całą historię (git push --force). Naciśnij jeszcze raz, żeby odbudować.");
  await click(button("Odbuduj mimo to"));
  await until(() => hasButton("Kopia trwa"), "odbudowa w toku");
  expect(asked.filter((entry) => entry.what === "run")).toEqual([{ what: "run", body: { rebuild: true } }]);
  expect(button("Odbuduj historię").disabled).toBe(true);

  // Serwer skończył: historia jest pełna, więc nie ma już czego odbudowywać.
  state.history = "full";
  finish(true, "Historia repozytorium odbudowana od początku biblioteki: 824 wpisy.");
  await until(() => hasButton("Zrób kopię teraz"), "koniec odbudowy", 6000);
  expect(hasButton("Odbuduj historię")).toBe(false);
  expect(text("Kopia w repozytorium Git")).toContain("od początku biblioteki.");
  // Zwykła kopia nie prosi o odbudowę.
  await click(button("Zrób kopię teraz"));
  await until(() => asked.filter((entry) => entry.what === "run").length === 2, "zwykła kopia");
  expect(asked.filter((entry) => entry.what === "run")[1]).toEqual({ what: "run" });
  await shutdown();

  // Bez wysyłki ostrzeżenie nie mówi o repozytorium poza serwerem.
  const local = serving({ commits: 2, history: "partial" });
  await open(local.server);
  await click(button("Odbuduj historię"));
  expect(text("Kopia w repozytorium Git")).toContain("Dotychczasowe wpisy znikną. Naciśnij jeszcze raz, żeby odbudować.");
});

test("wysyłka: zły adres zostaje w polu z powodem, klucz pokazuje tylko publiczną połowę, a przełącznik czeka na oba", async () => {
  const { server, state, asked } = serving();
  await open(server);
  const toggle = () => document.querySelector('[aria-label="Wysyłaj kopię do repozytorium poza serwerem"]') as HTMLButtonElement;
  const field = () => document.querySelector('[aria-label="Adres SSH repozytorium kopii"]') as HTMLInputElement;
  expect(toggle().disabled).toBe(true);
  expect(button("Zapisz adres").disabled).toBe(true);

  await type(field(), "https://example.org/kopia.git");
  await click(button("Zapisz adres"));
  await until(() => note() === "Podaj adres SSH repozytorium.", "odmowa adresu https");
  expect(field().value).toBe("https://example.org/kopia.git");
  expect(state.remote).toBeNull();

  await type(field(), "  git@git.example.org:autorka/kopia.git ");
  await click(button("Zapisz adres"));
  await until(() => note() === "Adres zapisany.", "zapis adresu");
  expect(state.remote).toBe("git@git.example.org:autorka/kopia.git");
  expect(toggle().disabled).toBe(true);

  expect(document.querySelector('[data-testid="copy-public-key"]')).toBeNull();
  await click(button("Utwórz klucz"));
  await until(() => document.querySelector('[data-testid="copy-public-key"]') !== null, "klucz publiczny");
  expect(document.querySelector('[data-testid="copy-public-key"]')?.textContent).toBe("ssh-ed25519 AAAAkluczProbny1 skryba-kopia");
  expect(page()).not.toContain("PRIVATE KEY");
  expect(hasButton("Kopiuj klucz")).toBe(true);

  expect(toggle().disabled).toBe(false);
  await click(toggle());
  await until(() => state.push, "włączenie wysyłki");
  expect(note()).toBe("Wysyłka włączona: pierwsza pójdzie z następną kopią.");

  // Wymiana klucza pyta drugi raz: stary przestaje działać od razu.
  await click(button("Wymień klucz"));
  expect(asked.filter((entry) => entry.what === "key")).toHaveLength(1);
  expect(text("Kopia w repozytorium Git")).toContain("Stary klucz przestanie działać");
  await click(button("Wymień mimo to"));
  await until(() => document.querySelector('[data-testid="copy-public-key"]')?.textContent === "ssh-ed25519 AAAAkluczProbny2 skryba-kopia", "nowy klucz");

  // Puste pole zdejmuje adres i wysyłkę razem z nim.
  await type(field(), "");
  await click(button("Zapisz adres"));
  await until(() => note() === "Adres zdjęty: kopia zostaje na serwerze.", "zdjęcie adresu");
  expect(changes(asked)).toEqual([{ remote: "https://example.org/kopia.git" }, { remote: "git@git.example.org:autorka/kopia.git" }, { push: true }, { remote: null }]);
  expect(toggle().disabled).toBe(true);
  expect(toggle().getAttribute("aria-checked")).toBe("false");
});

test("serwer bez programu git i serwer sprzed tego wydania: sekcja mówi, czego brakuje, i niczego nie udaje", async () => {
  const { server } = serving();
  const copies = server.backend as unknown as { copies(): Promise<CopiesReport> };
  const base = await copies.copies();
  Object.assign(server.backend, { copies: async () => ({ ...base, git: { ...base.git, unavailable: "Na serwerze nie ma programu git." } }) });
  await open(server);
  expect(text("Kopia w repozytorium Git")).toContain("Na serwerze nie ma programu git.");
  expect(button("Zrób kopię teraz").disabled).toBe(true);
  expect(button("Utwórz klucz").disabled).toBe(true);
  await shutdown();

  const old = fakeServer({ claude: true });
  Object.assign(old.backend, {
    copies: async () => {
      throw new BackendError("Nie ma takiego adresu.", 404);
    },
    serverStatus: async () => {
      throw new BackendError("Nie ma takiego adresu.", 404);
    },
  });
  await launch(old.backend, "#/ustawienia/kopie");
  await until(() => page().includes("Serwer w tej wersji nie podaje jeszcze stanu kopii."), "komunikat starszego serwera");
  expect([...document.querySelectorAll("h3")].map((h) => h.textContent)).not.toContain("Kopia w repozytorium Git");
  expect(hasButton("Biblioteka") || page().includes("Pobierz bibliotekę")).toBe(true);
  await shutdown();
  await launch(old.backend, "#/ustawienia/serwer");
  await until(() => page().includes("Serwer w tej wersji nie podaje jeszcze swojego stanu."), "komunikat starszego serwera o stanie");
});

test("sekcja „Serwer”: wersja, dostęp i to, co zostaje w pliku środowiska", async () => {
  const server = fakeServer({ claude: true });
  const status: ServerStatus = { version: "0.0.0", startedAt: new Date(Date.now() - 50 * 3_600_000).toISOString(), runtime: "24.11.1", seq: 18_404, devices: 2, auth: "cloudflare-access", hosts: ["skryba.example.org"], dataDir: "/var/lib/skryba", account: "skryba", model: { id: "claude-opus-5-6", set: false }, transcription: false };
  let served = status;
  Object.assign(server.backend, { serverStatus: async () => served });
  await launch(server.backend, "#/ustawienia/serwer");
  await until(() => page().includes("Wersja serwera"), "stan serwera");
  const state = text("Stan");
  expect(state).toContain("Wersja serwera" + "Ta sama co aplikacja na tym urządzeniu.");
  expect(state).toContain("0.0.0");
  expect(state).toContain("2 dni");
  expect(state).toContain("nr 18 404");
  const access = text("Dostęp");
  expect(access).toContain("próba");
  expect(access).toContain("Cloudflare Access");
  expect(access).toContain("skryba.example.org");
  const fixed = text("Ustawiane na serwerze");
  expect(fixed).toContain("/var/lib/skryba");
  expect(fixed).toContain("Serwer działa na koncie skryba.");
  expect(fixed).toContain("SKRYBA_WHISPER_CMD. Nie jest ustawione");
  expect(fixed).toContain("Idzie za połączonym dostawcą; wprost podaje go zmienna SKRYBA_MODEL.");
  expect(fixed).toContain("Node 24.11.1");

  // Serwer nowszy niż aplikacja na urządzeniu i tryb lokalny bez logowania.
  served = { ...status, version: "9.9.9", auth: "off", hosts: [], model: { id: "claude-opus-5-6", set: true }, transcription: true };
  await click(button("Odśwież", section("Stan")));
  await until(() => text("Stan").includes("9.9.9"), "odświeżony stan");
  expect(text("Stan")).toContain("Aplikacja na tym urządzeniu ma wersję 0.0.0.");
  expect(text("Dostęp")).toContain("Tryb lokalny");
  expect(text("Dostęp")).toContain(location.host);
  expect(text("Ustawiane na serwerze")).toContain("Podany wprost w zmiennej SKRYBA_MODEL.");
});

test("zdania o autorze: pole pokazuje zdania serwera, zapis idzie do biblioteki, a puste pole do nich wraca", async () => {
  const server = fakeServer({ claude: true });
  const info = server.backend.info;
  Object.assign(server.backend, {
    info: async (): Promise<ServerInfo> => {
      const told = (await info()) as ServerInfo;
      return { ...told, ai: { ...told.ai, note: "Autor pisze prozę." } };
    },
    aiProviders: async () => ({ providers: [] }),
  });
  await launch(server.backend, "#/ustawienia/claude");
  await until(() => [...document.querySelectorAll("h3")].some((h) => h.textContent === "O autorze"), "grupa „O autorze”");
  const field = () => document.querySelector('[aria-label="Zdania o autorze dołączane do próśb do modelu"]') as HTMLTextAreaElement;
  const save = () => button("Zapisz", section("O autorze"));
  expect(field().value).toBe("");
  // Podpowiedź w polu jest jednym krótkim wierszem; zdania serwera stoją pod polem.
  expect(field().placeholder).toBe("Co i jak piszesz");
  expect(text("O autorze")).toContain("Teraz do modelu idą zdania z konfiguracji serwera: „Autor pisze prozę.”");
  expect(save().disabled).toBe(true);

  await type(field(), "  Autorka pisze reportaże\nz wybrzeża.  ");
  expect(save().disabled).toBe(false);
  await click(save());
  await settled();
  expect(server.library().prefs.authorNote).toBe("Autorka pisze reportaże z wybrzeża.");
  await until(() => text("O autorze").includes("Do modelu idą zdania wpisane tutaj."), "potwierdzenie zapisu");
  expect(save().disabled).toBe(true);

  // Porzucona zmiana wraca do zapisanych zdań, a puste pole zdejmuje je z biblioteki.
  await type(field(), "Coś innego.");
  await click(button("Porzuć zmianę", section("O autorze")));
  expect(field().value).toBe("Autorka pisze reportaże z wybrzeża.");
  await type(field(), "   ");
  await click(save());
  await settled();
  expect("authorNote" in server.library().prefs).toBe(false);
  await until(() => text("O autorze").includes("Teraz do modelu idą zdania z konfiguracji serwera"), "powrót do zdań serwera");
});

test("wersja pokazowa: kopie i serwer mają co pokazać, a kopia na żądanie kończy się sama", async () => {
  const backend = createDemoBackend();
  const first = await backend.copies();
  expect(first.git.schedule).toBe("daily");
  expect(first.git.remote).toMatch(/^git@git\.example\.org:/);
  expect(first.git.publicKey).toMatch(/^ssh-ed25519 \S+ skryba-kopia$/);
  expect(first.backups).toHaveLength(1);
  expect(first.backups[0]?.behind).toBe(0);
  expect((await backend.serverStatus()).version).toBe("0.0.0");
  expect((await backend.info()).ai.note).toMatch(/^Autor pisze po polsku/);

  await expect(backend.changeGitCopy({ remote: "https://example.org/kopia.git" })).rejects.toThrow(/adres SSH/);
  const started = await backend.runGitCopy();
  expect(started.git.running).toBe(true);
  await expect(backend.runGitCopy()).rejects.toThrow(/Kopia właśnie trwa/);
  await wait(2000);
  const done = await backend.copies();
  expect(done.git.running).toBe(false);
  expect(done.git.last?.message).toContain("Bez zmian od poprzedniej kopii");
  expect(done.git.commits).toBe(first.git.commits);
  expect((await backend.newGitCopyKey()).git.publicKey).not.toBe(first.git.publicKey);

  // Kopia pokazowa jest sprzed historii wersji, więc odbudowę da się obejrzeć: po niej historia jest pełna.
  expect(first.git.history).toBe("partial");
  await backend.runGitCopy({ rebuild: true });
  await wait(2000);
  const rebuilt = await backend.copies();
  expect(rebuilt.git.history).toBe("full");
  expect(rebuilt.git.last?.message).toMatch(/^Historia repozytorium odbudowana od początku biblioteki: \d+ wpis/);
  expect(rebuilt.git.commits).toBeGreaterThan(40);
});

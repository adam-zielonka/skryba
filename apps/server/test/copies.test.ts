import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AnyDraftEvent, CopiesReport, ServerStatus } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import type { CaptureProcessor } from "../src/captures.ts";
import { Copies, CopyError, readBackups, remoteError } from "../src/copies.ts";
import { Engine } from "../src/engine.ts";
import { createApp } from "../src/http.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/export-git.ts");

/**
 * `ssh` na niby: zamiast łączyć się z serwerem, wykonuje polecenie Gita na tym komputerze, więc wysyłka „przez SSH”
 * trafia do repozytorium w katalogu tymczasowym. Zostawia po sobie, z czym je wywołano i co dostało w otoczeniu.
 * Żaden test nie łączy się z niczym poza tym komputerem.
 */
function fakeSsh(): { command: string; calls: () => string; env: () => string } {
  const dir = tempDir("kopie-ssh");
  const command = path.join(dir, "ssh");
  fs.writeFileSync(
    command,
    `#!/bin/sh
printf '%s\\n' "$*" >> '${dir}/calls.log'
env > '${dir}/env.log'
for last; do :; done
exec sh -c "$last"
`,
    { mode: 0o755 },
  );
  const read = (name: string) => () => {
    try {
      return fs.readFileSync(path.join(dir, name), "utf8");
    } catch {
      return "";
    }
  };
  return { command, calls: read("calls.log"), env: read("env.log") };
}

/** Otoczenie, w którym test nie zobaczy ustawień Gita użytkownika ani repozytorium powyżej katalogu tymczasowego. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_") || name === "EMAIL") delete env[name];
  const home = tempDir("kopie-dom");
  return { ...env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, "brak"), GIT_CEILING_DIRECTORIES: fs.realpathSync(os.tmpdir()), ...extra };
}

function git(dir: string, args: string[]): string {
  assert.ok(fs.realpathSync(dir).startsWith(fs.realpathSync(os.tmpdir()) + path.sep), `polecenie git poza katalogiem tymczasowym: ${dir}`);
  const result = spawnSync("git", args, { cwd: dir, env: cleanEnv(), encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  return { id: `k${n}`, at: new Date(Date.UTC(2026, 10, 3, 8, 0, 0) + n * 1000).toISOString(), device: "test", type, payload } as AnyDraftEvent;
}
const created = (workId: string, title: string, text: string) => ev("work.created", { workId, revisionId: `${workId}-1`, title, shelf: "Teczka", date: null, text, origin: "editor" });

/** Serwer na niby: biblioteka w katalogu tymczasowym, otwarta jak przy działającym serwerze, i kopie obok niej. */
function setup(options: { now?: () => Date; env?: Record<string, string> } = {}) {
  const data = tempDir("kopie-dane");
  const store = new Store(data);
  const engine = new Engine(store);
  const send = (events: AnyDraftEvent[]) => assert.deepEqual(engine.dispatch(events, true).rejected, []);
  const ssh = fakeSsh();
  const make = () =>
    new Copies({ dataDir: data, script: SCRIPT, seq: () => engine.snapshot().seq, commands: { ssh: ssh.command }, env: cleanEnv(options.env), ...(options.now ? { now: options.now } : {}) });
  const repo = path.join(data, "git-copy", "repo");
  return { data, store, engine, send, ssh, make, copies: make(), repo };
}

function bareRemote(): { dir: string; address: string; head: () => string } {
  const dir = tempDir("kopie-zdalne");
  git(dir, ["init", "--quiet", "--bare", "--initial-branch=main"]);
  return { dir, address: `git@kopia.invalid:${dir}`, head: () => git(dir, ["for-each-ref", "--format=%(objectname)", "refs/heads/main"]).trim() };
}

test("kopia z serwera: repozytorium powstaje w katalogu danych, a stan mówi, co zapisano", async () => {
  const { copies, send, repo, data, store } = setup();
  send([created("a", "Latarnia", "Latarnia świeciła nad wodą."), created("b", "Molo", "Molo skrzypiało.")]);

  const before = await copies.status();
  assert.equal(before.unavailable, undefined);
  assert.deepEqual({ schedule: before.schedule, remote: before.remote, push: before.push, publicKey: before.publicKey, commits: before.commits, unsent: before.unsent, running: before.running }, { schedule: "off", remote: null, push: false, publicKey: null, commits: 0, unsent: null, running: false });
  assert.equal(before.next, undefined, "wyłączona kopia nie zapowiada następnej");
  assert.ok(!fs.existsSync(path.join(data, "git-copy")), "samo pytanie o stan niczego nie zakłada");

  const running = copies.run();
  assert.equal((await copies.status()).running, true);
  assert.throws(() => copies.run(), (error: unknown) => error instanceof CopyError && error.status === 409, "druga kopia naraz nie rusza");
  await assert.rejects(copies.change({ schedule: "daily" }), /Kopia właśnie trwa/);
  await running;

  const done = await copies.status();
  assert.equal(done.running, false);
  assert.equal(done.last?.ok, true, done.last?.message);
  assert.match(done.last?.message ?? "", /W kopii są 2 teksty\./);
  assert.match(done.last?.message ?? "", /Zapisano w historii repozytorium 2 wpisy \([0-9a-f]{7,}\); ostatni: Teczka \/ Molo: nowy tekst\./);
  assert.ok(!done.last?.message.includes(data), "komunikat nie niesie ścieżek serwera");
  assert.equal(done.commits, 2, "każdy tekst ma własny wpis");
  assert.equal(done.commit?.subject, "Teczka / Molo: nowy tekst");
  assert.equal(done.history, "full", "nowa kopia ma historię od pierwszego zdarzenia biblioteki");
  assert.equal(git(repo, ["rev-parse", "HEAD"]).trim().slice(0, 12), done.commit?.id);
  assert.equal(git(repo, ["show", "HEAD:Teczka/Latarnia.md"]).includes("Latarnia świeciła nad wodą."), true);
  assert.equal(git(repo, ["log", "-1", "--format=%an <%ae>"]).trim(), "Skryba <skryba@localhost>", "wpis ma neutralny podpis, a nie podpis z konta serwera");
  assert.equal(git(repo, ["branch", "--show-current"]).trim(), "main");

  // Bez zmian: żadnego pustego wpisu, a stan mówi to słowami skryptu.
  await copies.run();
  const again = await copies.status();
  assert.equal(again.commits, 2);
  assert.match(again.last?.message ?? "", /Bez zmian od poprzedniej kopii/);

  send([ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  await copies.run();
  const third = await copies.status();
  assert.equal(third.commits, 3);
  assert.equal(third.commit?.subject, "Teczka / Latarnia: pisanie");
  store.close();
});

test("odbudowa historii z serwera: kopia sprzed historii wersji dostaje ją od początku, a wysyłka zastępuje tę poza serwerem", async () => {
  const { copies, send, repo, ssh, store } = setup();
  const remote = bareRemote();
  send([created("a", "Latarnia", "Latarnia świeciła nad wodą."), created("b", "Molo", "Molo skrzypiało."), ev("work.revised", { workId: "a", revisionId: "a-2", baseRevisionId: "a-1", text: "Latarnia zgasła.", origin: "editor" })]);
  await copies.change({ remote: remote.address });
  await copies.newKey();
  await copies.change({ push: true });
  // Kopia taka, jaką zostawiała Skryba sprzed historii wersji: pliki i jeden wpis zbiorczy, wysłany poza serwer.
  const exported = spawnSync(process.execPath, [path.resolve(import.meta.dirname, "../scripts/export.ts"), "--data", path.dirname(path.dirname(repo)), "--out", repo], { encoding: "utf8", env: cleanEnv() });
  assert.equal(exported.status, 0, exported.stderr);
  git(repo, ["add", "--all"]);
  git(repo, ["-c", "user.name=Skryba", "-c", "user.email=skryba@localhost", "commit", "--quiet", "-m", "Kopia biblioteki Skryby z 2026-11-03: 3 zmienione pliki"]);
  await copies.run();
  const old = await copies.status();
  assert.equal(old.last?.ok, true, old.last?.message);
  assert.equal(old.history, "partial", "historia zaczyna się wpisem zbiorczym");
  assert.equal(old.commits, 2);
  assert.equal(old.unsent, 0);
  const sentBefore = remote.head();

  await copies.run({ rebuild: true });
  const done = await copies.status();
  assert.equal(done.last?.ok, true, done.last?.message);
  assert.match(done.last?.message ?? "", /Historia repozytorium odbudowana od początku biblioteki: 3 wpisy\./);
  assert.match(done.last?.message ?? "", /Wysłano repozytorium na serwer z odbudowaną historią\.$/, "bez poleceń terminala");
  assert.equal(done.history, "full");
  assert.equal(done.commits, 3);
  assert.equal(done.unsent, 0);
  assert.notEqual(remote.head(), sentBefore);
  assert.equal(remote.head(), git(repo, ["rev-parse", "HEAD"]).trim(), "repozytorium poza serwerem ma nową historię");
  assert.deepEqual(git(repo, ["log", "--format=%s"]).trim().split("\n"), ["Teczka / Latarnia: pisanie", "Teczka / Molo: nowy tekst", "Teczka / Latarnia: nowy tekst"]);
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
  assert.match(ssh.calls(), /git-receive-pack/);

  // Harmonogram nigdy nie prosi o odbudowę: następna kopia jest zwykła.
  send([created("c", "Mewy", "Mewy krążyły nad molem.")]);
  await copies.run();
  assert.match((await copies.status()).last?.message ?? "", /Wysłano repozytorium na serwer \(git push\)\.$/);
  assert.equal(remote.head(), git(repo, ["rev-parse", "HEAD"]).trim());
  store.close();
});

test("adres repozytorium: tylko SSH w ostrożnym zapisie; nic, co Git wykonałby albo przeczytał z dysku serwera", () => {
  for (const good of ["git@github.com:autorka/kopia-skryby.git", "git@codeberg.org:autorka/kopia.git", "ssh://git@git.example.org:2222/autorka/kopia.git", "kopie@nas.example:/srv/git/skryba.git", "git@host:~/kopia.git"]) {
    assert.equal(remoteError(good), null, good);
  }
  assert.match(remoteError("https://github.com/autorka/kopia.git") ?? "", /Podaj adres SSH repozytorium/);
  for (const bad of [
    "ext::sh -c 'touch /tmp/x'",
    "/srv/git/kopia.git",
    "file:///srv/git/kopia.git",
    "git://example.org/kopia.git",
    "-oProxyCommand=touch /tmp/x",
    "git@host:-oProxyCommand=x",
    "git@-host:kopia.git",
    "git@host:kopia.git --upload-pack=x",
    "git@host:ko pia.git",
    "git@host:kopia.git\nssh://x",
    "ssh://git@host/kopia.git?x=1",
    "git@host",
    "",
    `git@host:${"a".repeat(400)}`,
  ]) {
    assert.notEqual(remoteError(bad), null, bad);
  }
});

test("wysyłka: adres, klucz i dopiero potem zgoda; nieudana nie gubi kopii, a następna ją dosyła", async () => {
  const { copies, send, repo, data, store, ssh, make } = setup({ env: { ANTHROPIC_API_KEY: "sk-ant-proba", SKRYBA_OWNER_EMAIL: "autorka@example.org", SSH_AUTH_SOCK: "/tmp/agent" } });
  const remote = bareRemote();
  send([created("a", "Latarnia", "Latarnia świeciła nad wodą.")]);

  await assert.rejects(copies.change({ remote: "https://example.org/kopia.git" }), (error: unknown) => error instanceof CopyError && error.status === 400 && /adres SSH/.test(error.message));
  await assert.rejects(copies.change({ remote: "ext::sh -c 'touch /tmp/x'" }), /nie wygląda na adres SSH/);
  await assert.rejects(copies.change({ push: true }), /Najpierw podaj adres repozytorium/);
  assert.ok(!fs.existsSync(repo), "odrzucona zmiana niczego nie założyła");

  await copies.change({ remote: `  ${remote.address}  ` });
  assert.equal((await copies.status()).remote, remote.address);
  await assert.rejects(copies.change({ push: true }), /Najpierw utwórz klucz/);
  assert.equal((await copies.status()).push, false);

  await copies.newKey();
  const key = path.join(data, "git-copy", "key");
  assert.equal(fs.statSync(key).mode & 0o777, 0o600, "klucz prywatny czyta tylko konto serwera");
  assert.match(fs.readFileSync(key, "utf8"), /BEGIN OPENSSH PRIVATE KEY/);
  const withKey = await copies.status();
  assert.match(withKey.publicKey ?? "", /^ssh-ed25519 \S+ skryba-kopia$/);
  assert.ok(!JSON.stringify(await copies.report()).includes("PRIVATE KEY"), "odpowiedź nie niesie klucza prywatnego");

  await copies.change({ push: true });
  assert.equal((await copies.status()).push, true);

  await copies.run();
  const sent = await copies.status();
  assert.equal(sent.last?.ok, true, sent.last?.message);
  assert.match(sent.last?.message ?? "", /Wysłano repozytorium na serwer/);
  assert.equal(sent.unsent, 0);
  assert.ok(sent.sentAt);
  assert.equal(remote.head(), git(repo, ["rev-parse", "HEAD"]).trim(), "wpis jest w repozytorium poza serwerem");
  // Wysyłka szła przez ssh z kluczem kopii i własną listą znanych serwerów, a nie tym, co ma konto serwera.
  assert.match(ssh.calls(), new RegExp(`-F /dev/null -i ${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} -o IdentitiesOnly=yes`));
  assert.match(ssh.calls(), /StrictHostKeyChecking=accept-new/);
  assert.match(ssh.calls(), /git@kopia\.invalid git-receive-pack/);
  for (const secret of ["ANTHROPIC_API_KEY", "SKRYBA_OWNER_EMAIL", "SSH_AUTH_SOCK"]) assert.ok(!ssh.env().includes(secret), `${secret} nie trafia do ssh`);

  // Serwer repozytorium znika: wpis powstaje, wysyłka nie, a stan mówi jedno i drugie.
  fs.renameSync(remote.dir, `${remote.dir}-nieobecne`);
  send([created("b", "Molo", "Molo skrzypiało.")]);
  await copies.run();
  const failed = await copies.status();
  assert.equal(failed.last?.ok, false);
  assert.match(failed.last?.message ?? "", /Nie udało się wysłać kopii \(git push\)\. Kopia jest zapisana w repozytorium na tym komputerze i wyjdzie przy następnej kopii\./);
  assert.equal(failed.commits, 2);
  assert.equal(failed.unsent, 1);
  assert.equal(failed.sentAt, sent.sentAt, "chwila ostatniej udanej wysyłki zostaje");

  // Stan i ustawienia przeżywają restart serwera.
  const restarted = make();
  const after = await restarted.status();
  assert.deepEqual({ push: after.push, remote: after.remote, unsent: after.unsent, ok: after.last?.ok, sentAt: after.sentAt }, { push: true, remote: remote.address, unsent: 1, ok: false, sentAt: sent.sentAt });

  fs.renameSync(`${remote.dir}-nieobecne`, remote.dir);
  await restarted.run();
  const late = await restarted.status();
  assert.equal(late.last?.ok, true, late.last?.message);
  assert.equal(late.unsent, 0);
  assert.equal(remote.head(), git(repo, ["rev-parse", "HEAD"]).trim());

  // Zdjęcie adresu wyłącza wysyłkę; kopia zostaje na serwerze.
  await restarted.change({ remote: null });
  const local = await restarted.status();
  assert.deepEqual({ remote: local.remote, push: local.push, unsent: local.unsent, commits: local.commits }, { remote: null, push: false, unsent: null, commits: 2 });
  // Nowy klucz zastępuje poprzedni.
  await restarted.newKey();
  assert.notEqual((await restarted.status()).publicKey, withKey.publicKey);
  store.close();
});

test("harmonogram: pierwsza kopia od razu, nocna po trzeciej, nieudana ponawia się po godzinie", async () => {
  let now = new Date(2026, 10, 3, 21, 15, 0);
  const { copies, send, store, repo, data } = setup({ now: () => now });
  send([created("a", "Latarnia", "Latarnia świeciła nad wodą.")]);
  assert.equal(copies.tick(), null, "wyłączona kopia nie rusza sama");

  await copies.change({ schedule: "daily" });
  assert.equal((await copies.status()).next, now.toISOString(), "pierwsza kopia jest od razu");
  await copies.tick();
  assert.equal((await copies.status()).commits, 1);
  assert.equal((await copies.status()).next, new Date(2026, 10, 4, 3, 0, 0).toISOString());

  now = new Date(2026, 10, 4, 2, 59, 0);
  assert.equal(copies.tick(), null, "przed trzecią w nocy jeszcze nie");
  now = new Date(2026, 10, 4, 3, 1, 0);
  send([created("b", "Molo", "Molo skrzypiało.")]);
  await copies.tick();
  assert.equal((await copies.status()).commits, 2);
  assert.equal((await copies.status()).next, new Date(2026, 10, 5, 3, 0, 0).toISOString());
  now = new Date(2026, 10, 4, 23, 0, 0);
  assert.equal(copies.tick(), null, "tej samej doby drugi raz nie");

  // Kopia, która się nie udała (repozytorium w połowie scalania), wraca po godzinie, nie następnej nocy.
  now = new Date(2026, 10, 5, 3, 5, 0);
  fs.writeFileSync(path.join(repo, ".git", "MERGE_HEAD"), `${git(repo, ["rev-parse", "HEAD"]).trim()}\n`);
  await copies.tick();
  const failed = await copies.status();
  assert.equal(failed.last?.ok, false);
  assert.match(failed.last?.message ?? "", /W repozytorium trwa scalanie/);
  assert.equal(failed.next, new Date(2026, 10, 5, 4, 5, 0).toISOString());
  now = new Date(2026, 10, 5, 3, 40, 0);
  assert.equal(copies.tick(), null);
  fs.rmSync(path.join(repo, ".git", "MERGE_HEAD"));
  now = new Date(2026, 10, 5, 4, 6, 0);
  await copies.tick();
  assert.equal((await copies.status()).last?.ok, true);

  // Co godzinę: godzina od ostatniej kopii. Blokada po kopii przerwanej restartem nie zatrzymuje następnej.
  await copies.change({ schedule: "hourly" });
  now = new Date(2026, 10, 5, 4, 50, 0);
  assert.equal(copies.tick(), null);
  now = new Date(2026, 10, 5, 5, 7, 0);
  fs.writeFileSync(path.join(repo, ".git", "index.lock"), "");
  send([created("c", "Mewy", "Mewy krążyły nad molem.")]);
  await copies.tick();
  const hourly = await copies.status();
  assert.equal(hourly.last?.ok, true, hourly.last?.message);
  assert.equal(hourly.commits, 3);
  assert.equal(hourly.next, new Date(2026, 10, 5, 6, 7, 0).toISOString());

  await copies.change({ schedule: "off" });
  assert.equal((await copies.status()).next, undefined);
  now = new Date(2026, 10, 9, 12, 0, 0);
  assert.equal(copies.tick(), null);
  await assert.rejects(copies.change({ schedule: "co minutę" as never }), /Nieznany harmonogram/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, "git-copy", "settings.json"), "utf8")), { schedule: "off", push: false });
  store.close();
});

test("serwer bez programu git albo bez skryptu kopii mówi to, zamiast udawać kopię", async () => {
  const data = tempDir("kopie-brak");
  const noGit = new Copies({ dataDir: data, script: SCRIPT, seq: () => 0, commands: { git: path.join(data, "nie-ma-gita") }, env: cleanEnv() });
  assert.equal((await noGit.status()).unavailable, "Na serwerze nie ma programu git.");
  await noGit.change({ schedule: "hourly" });
  assert.equal((await noGit.status()).next, undefined);
  await noGit.run();
  assert.deepEqual({ ok: (await noGit.status()).last?.ok, message: (await noGit.status()).last?.message }, { ok: false, message: "Na serwerze nie ma programu git." });

  const noScript = new Copies({ dataDir: tempDir("kopie-brak"), script: null, seq: () => 0, env: cleanEnv() });
  assert.equal((await noScript.status()).unavailable, "To wydanie serwera nie ma skryptu kopii.");
  await noScript.run();
  assert.equal((await noScript.status()).last?.message, "To wydanie serwera nie ma skryptu kopii.");
});

test("stan kopii zapasowej: plik w katalogu danych, czytany ostrożnie", () => {
  const dir = tempDir("kopie-stan");
  const file = path.join(dir, "backup-status.json");
  assert.deepEqual(readBackups(file, 100), [], "bez pliku serwer nie wie o żadnej kopii");

  fs.writeFileSync(file, JSON.stringify({ name: "  Dysk w chmurze  ", at: "2026-11-03T03:13:39+00:00", seq: 90, bytes: 2048.7, attachments: 12, kept: 14, everyHours: 24, secret: "nie do pokazania" }));
  assert.deepEqual(readBackups(file, 100), [{ name: "Dysk w chmurze", at: "2026-11-03T03:13:39.000Z", seq: 90, bytes: 2048, attachments: 12, kept: 14, everyHours: 24, behind: 10 }]);

  // Lista kopii, nieudana próba po udanej kopii i kopia nowsza niż dziennik (baza odtworzona ze starszej).
  fs.writeFileSync(
    file,
    JSON.stringify([
      { name: "Chmura", at: "2026-11-02T03:00:00Z", seq: 80, failed: { at: "2026-11-03T03:00:00Z", reason: "rclone failed (exit 1)" } },
      { at: "2026-11-03T04:00:00Z", seq: 500 },
      { name: "Sama porażka", failed: { at: "2026-11-03T05:00:00Z" } },
      { name: "Nic nie mówi" },
      "napis",
      null,
      { name: "Zła data", at: "wczoraj" },
    ]),
  );
  assert.deepEqual(readBackups(file, 100), [
    { name: "Chmura", at: "2026-11-02T03:00:00.000Z", seq: 80, failed: { at: "2026-11-03T03:00:00.000Z", reason: "rclone failed (exit 1)" }, behind: 20 },
    { name: "Kopia zapasowa", at: "2026-11-03T04:00:00.000Z", seq: 500 },
    { name: "Sama porażka", failed: { at: "2026-11-03T05:00:00.000Z" } },
  ]);

  for (const broken of ["", "{", "[1, 2", "null", "7", JSON.stringify({ at: 12, seq: -1, bytes: "dużo" })]) {
    fs.writeFileSync(file, broken);
    assert.deepEqual(readBackups(file, 100), [], broken);
  }
  fs.writeFileSync(file, JSON.stringify(Array.from({ length: 30 }, (_, index) => ({ name: `Kopia ${index}`, at: "2026-11-03T03:00:00Z" }))));
  assert.equal(readBackups(file, 100).length, 8, "lista ma granicę");
});

test("adresy serwera: stan kopii i serwera do czytania, zmiana tylko z samej aplikacji", async () => {
  const { copies, store, engine, data, send } = setup();
  send([created("a", "Latarnia", "Latarnia świeciła nad wodą.")]);
  fs.writeFileSync(path.join(data, "backup-status.json"), JSON.stringify({ name: "Chmura", at: "2026-11-03T03:00:00Z", seq: 0 }));
  const status: ServerStatus = { version: "9.9.9", startedAt: "2026-11-03T08:00:00.000Z", runtime: "24.0.0", seq: 1, devices: 2, auth: "off", hosts: [], dataDir: data, model: { id: "brak", set: false }, transcription: false };
  const deps = { engine, store, ai: { available: false, model: "brak", authorNote: "Autorka pisze opowiadania." } as unknown as Ai, captures: { transcriptionAvailable: false } as unknown as CaptureProcessor, verify: async () => "autor", webDir: null };
  const app = createApp({ ...deps, copies, status: () => status });
  const put = (body: unknown, headers: Record<string, string> = {}) => app.request("/api/copies/git", { method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

  const report = (await (await app.request("/api/copies")).json()) as CopiesReport;
  assert.equal(report.git.schedule, "off");
  assert.deepEqual(report.backups, [{ name: "Chmura", at: "2026-11-03T03:00:00.000Z", seq: 0, behind: 1 }]);
  assert.deepEqual(await (await app.request("/api/server")).json(), status);
  assert.equal(((await (await app.request("/api/info")).json()) as { ai: { note?: string } }).ai.note, "Autorka pisze opowiadania.");

  const changed = await put({ schedule: "daily" });
  assert.equal(changed.status, 200);
  assert.equal(((await changed.json()) as CopiesReport).git.schedule, "daily");
  const refused = await put({ remote: "https://example.org/kopia.git" });
  assert.equal(refused.status, 400);
  assert.match(((await refused.json()) as { error: string }).error, /adres SSH/);
  assert.equal((await put({ push: true })).status, 409);
  assert.equal((await put({ push: "tak" })).status, 400);

  // Cudza strona, do której przeglądarka dołączyła logowanie autora, niczego nie ustawi ani nie uruchomi.
  const foreign = { Origin: "https://obca.example", "Sec-Fetch-Site": "cross-site", Host: "skryba.example" };
  assert.equal((await put({ remote: "git@obcy.example:lup.git" }, foreign)).status, 403);
  assert.equal((await app.request("/api/copies/git/run", { method: "POST", headers: foreign })).status, 403);
  assert.equal((await app.request("/api/copies/git/key", { method: "POST", headers: foreign })).status, 403);
  assert.equal((await copies.status()).remote, null);
  assert.equal((await copies.status()).publicKey, null);

  const started = await app.request("/api/copies/git/run", { method: "POST" });
  assert.equal(started.status, 200);
  assert.equal(((await started.json()) as CopiesReport).git.running, true);
  assert.equal((await app.request("/api/copies/git/run", { method: "POST" })).status, 409, "druga kopia naraz");
  for (let waited = 0; (await copies.status()).running; waited += 50) {
    assert.ok(waited < 60_000, "kopia się nie skończyła");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await copies.status()).commits, 1);

  // Serwer złożony bez kopii (starszy sposób uruchomienia) odpowiada 404, nie błędem.
  const bare = createApp(deps);
  assert.equal((await bare.request("/api/copies")).status, 404);
  assert.equal((await bare.request("/api/server")).status, 404);
  store.close();
});

---
name: skryba-deploy
description: Deploy a Skryba release on the machine that hosts it with scripts/deploy-local.sh, verify it, or roll it back; also how the copy of the library into a private Git repository works (set up in the app from 0.33.0, or apps/server/scripts/export-git.ts with a systemd timer) and how a backup program reports its state to Ustawienia → Kopie. Use for authorized production updates of a self-hosted Skryba and when the owner asks for the Git copy to be switched on, checked or repaired. Excludes imports of texts, the GitHub Pages demo build and server administration outside the Skryba service.
---

# Deploying Skryba on its host

Deploy what is on `main` with its version number set and tagged
(`skryba-release`). Deployment replaces the running server, so it needs the owner's go-ahead for
this release; approval of an earlier one does not carry over. The procedure is
the same for every release:

```
pnpm check && pnpm build && bash scripts/deploy-local.sh
```

The script copies the built server and web app into a new directory under
`/opt/skryba/releases/<time>-v<version>-<commit>`, switches the `current` link, installs
`deploy/skryba.service`, restarts the service and waits for `/healthz`. Data
(`SKRYBA_DATA_DIR`, by default `/var/lib/skryba`) and the environment file
(`/etc/skryba/skryba.env`) are not touched. Never print the environment file.

On every run the script also replaces `/opt/skryba/runtime/node` with the
`node` of the invoking shell and resets the owner and mode of the data
directory. Run it from a shell whose `node` is the version the project needs
(`node --version` first; `sudo` may pick another one). The switch to the new
release happens before the health check: when the check fails, the script
prints the service status and exits 1 with the new release still linked.

## Before

- Take a backup of the data directory. The event log in the SQLite file is the
  only source of truth.
- **When the release changes how state is built from events** (`validate` or
  `apply` in `packages/core`, new folded fields, new event types), rehearse on a
  copy: back the database up with `node:sqlite` `backup()` into a private
  directory, start the built server on it with `SKRYBA_DEV_NO_AUTH=1` on another
  port, check `/healthz` and compare counts from `/api/snapshot` (texts, last
  event number) with production. The server replays the whole log at start, so
  a fold that throws on one real event keeps the service down. Stop the
  rehearsal server and see its port closed before deleting the copy (see
  Pitfalls).
- **When the release changes how changes travel or how a device keeps them**
  (`apps/web/src/sync.ts`, `backend/remote.ts`, the service worker settings, the
  same-origin rule in `apps/server/src/http.ts` and `live.ts`), run both scripts
  of `skryba-live-check` first: they use an empty temporary library, so they
  need no production data.

## After

- `/healthz` answers and the service log line reports the expected number of
  texts and the last event number.
- The `current` link points at the new release.
- Sign-in through the access proxy cannot be checked with curl; ask the owner
  to confirm it, and say so in the report.
- From 0.15.0 the server takes changes and the live channel only from a page
  opened at its own address: it compares the browser's `Origin` with `Host`,
  `X-Forwarded-Host` or `SKRYBA_PUBLIC_HOST`. Whether the proxy in front passes
  the public host through cannot be seen from the host itself either. Ask the
  owner to open the app, confirm it shows as connected and that a change made
  on one device reaches another. A refused request leaves a line starting with
  `Odmowa:` in the service log (`journalctl -u skryba`), naming the headers
  that decided; when `Origin` there is the address the owner uses, put that
  host in `SKRYBA_PUBLIC_HOST` in the environment file and restart.
- Open tabs keep the previous version until reloaded; the service worker then
  updates itself.

## Provider connections (from 0.31.0)

- Keys entered in the app live in `providers.json` in the data directory (mode
  0600), and the sign-ins of the official tools in `ai/claude` and `ai/codex`
  there. A backup of the data directory now carries secrets: keep it as private
  as the environment file, and never print these files.
- A subscription works only when the service user can run the tool. The unit
  runs as `skryba` with `ProtectHome=true`, so a tool installed in an
  administrator's home directory is invisible to it. Install Claude Code and
  Codex where the service can execute them, put the full paths in
  `SKRYBA_CLAUDE_CMD` and `SKRYBA_CODEX_CMD` in the environment file, restart,
  and check Ustawienia → AI i dyktowanie → Dostawcy: each tool shows its version
  or "nie znaleziono na serwerze". Installing the tools and changing the
  environment file are the owner's decisions, each asked for separately.
- ChatGPT sign-in is a button in the app. Claude sign-in is a command run in the
  server's terminal as the service user (from 0.31.1 the app shows it with
  `sudo -H -u <service user>` and the right `CLAUDE_CONFIG_DIR`; run from another
  account it leaves files the service cannot read); do not automate it and do not move sign-in files from
  another account into the data directory.
- From 0.32.0 `ai.used` may carry `worthUsd` (what a subscription request would
  have cost at API prices). Releases from 0.31.0 replay such a log unchanged and
  simply do not show the figure, so rolling back across 0.32.0 is safe.
- Rolling back to 0.30.x leaves these files unused; the server goes back to the
  keys in the environment file. A model the author added in the app is unknown
  to the older release, which then uses the server's default model.

## Copies and server state in the app (from 0.33.0)

- Ustawienia → Kopie runs the Git copy from the server itself: schedule, remote
  address, deploy key and push are set there by the owner, not by an agent on
  the host. Everything lives in `git-copy` in the data directory (the
  repository, `settings.json`, `state.json`, the private key with mode 0600,
  `known_hosts`). Never print the key file, and treat a backup of the data
  directory as carrying it. The server needs `git`, `ssh` and `ssh-keygen` on
  the service's `PATH`; the section says which one is missing.
- The release now carries `apps/server/dist/export.mjs` and `export-git.mjs`
  next to `server.mjs`; the server spawns the latter with its own Node. A
  deploy that copies only `server.mjs` leaves the section saying that the copy
  script is missing.
- The unit's `ReadWritePaths=/var/lib/skryba` is enough: nothing is written
  outside the data directory. Outgoing SSH (port 22, or the port in an
  `ssh://` address) must be allowed from the host for the push.
- The state of the backup of the whole data directory is shown only when the
  backup program writes `backup-status.json` into the data directory, readable
  by the service user: `{ "name", "at", "seq", "bytes", "attachments", "kept",
  "everyHours", "failed": { "at", "reason" } }`, every field but `name`
  optional, or a list of such objects (up to eight). `at` and `seq` describe
  the last copy that succeeded and stay when a later attempt fails; `failed`
  is written by a failed attempt and removed by the next success. Write the
  file atomically (temporary file, then rename) and never put paths with
  secrets or remote credentials in `reason`: the app shows it to the author.
  Changing a host's backup script to write this file is server administration
  and needs the owner's word.
- `prefs.set` may carry `authorNote`. Releases from 0.32.0 replay such a log
  unchanged and fall back to `SKRYBA_AUTHOR_NOTE`, and `git-copy` is simply
  left unused, so rolling back across 0.33.0 is safe. A systemd timer set up
  earlier keeps working; do not point it at the repository in `git-copy`.
- From 0.34.0 the copy carries history (see "Copy of the library in a Git
  repository" below). A repository that held copies before gets one empty
  marker commit on the first run and per-version commits from then on; the
  section shows „Odbuduj historię” for it. Rebuilding replaces every commit of
  the copy's branch and makes the next push a forced one, so it is the owner's
  decision each time: an approval given for one repository does not carry to
  another. Rolling back to 0.33.x is safe: the older script does not read the
  trailers and goes on adding one commit per run.

## Rollback

Point `current` at an earlier directory from `releases`
(`ln -s <release> /opt/skryba/current.new && mv -Tf /opt/skryba/current.new /opt/skryba/current`)
and restart the service. The Node binary and the unit file are shared by all
releases and stay as the last deploy left them; reinstall them from the older
checkout only when the older release cannot run on them.

A server older than an event type already in the log will not rebuild state
correctly, so roll back only to releases that know every event type the log
contains. When a release introduces a new event type, record the commit from
which rollback stays safe. 0.15.0 introduced `capture.restored`: once one is in
the log, roll back no further than 0.15.0.

The web app changes with the server. From 0.15.0 each tab keeps its unsent
changes under its own key (`skryba.pending.<tab>` in IndexedDB, plus
`skryba.rescue.<tab>` in localStorage); 0.14.0 and older read only
`skryba.pending`. After a rollback across that line, changes a device had not
sent yet stay on it unread until a 0.15.0 or newer app is served again. Before
such a rollback ask the owner to open the app on every device while the newer
server still runs and wait until nothing is waiting to be sent.

## A copy of the library in a Git repository

Optional, and switched on only when the owner asks for it: the copy holds every
text in the clear, and with `--push` it leaves the machine. From 0.33.0 the
owner can switch it on in the app (Ustawienia → Kopie, see above), which needs
no checkout, timer or unit; what follows is the older way, run from a terminal
or a systemd timer, still supported for a repository kept outside the data
directory.

```
pnpm run export:git --data <data dir> --repo <directory in a Git repository> [--push]
```

`apps/server/scripts/export-git.ts` writes the library as files (one Markdown
file per text, a directory per zbiór, texts in the trash left out) and, from
0.34.0, replays the event log into the repository's history: every saved
version of a text, and every change of title, zbiór, description or trash
state, is one commit whose author date is the time of the change and whose
subject says what happened (`Opowiadania / 2024-03-01 Latarnia: pisanie`). The
autosaves of one writing session (same text and device, gaps under 20 minutes)
make one commit, as in the app's history panel, and so do changes of
description made to many texts at one instant by one device (an import adding
times, a bulk move): `Zmiana opisu 128 tekstów`. One exception to "the time
of the change" (from 0.34.1): a text made from a zapisek with a date of its
own earlier than the day it was filed (a page photographed years later) gets
that date as the author date, with its time read as the author's wall clock
(noon without one), and the commit body says when it reached the library.
Later edits and appends keep their own time, dates before 1970 keep the time
of the event, and author dates therefore do not grow along the branch.
Commits already in a repository keep the date they were made with; only
`--rebuild` gives them the new one. Each commit ends with two
trailers, `Skryba-Zdarzenie: <event number>` and `Skryba-Dziennik: <id of the
log>`; the next run reads them from the branch and continues from there, so a
run with nothing new adds nothing, and a fresh clone of the copy is enough to
go on. It may run while the server runs.

- Before the new commits the script compares the files with the library as it
  was at the recorded event. Only when they differ (files edited by hand, a
  release that changed the file format) there is a commit named after the day
  and the number of files (`Kopia biblioteki Skryby z 2026-11-03: 3 zmienione
  pliki`).
- A repository that held copies made before 0.34.0, and a library whose log
  was replaced (`library-replaced`), get an empty marker commit and history
  from the library's present state; nothing is rewritten.
- `--rebuild` replaces the branch with history from the first event of the
  library. It is built in a temporary repository inside the Git directory and
  swapped in only when complete, so a failure leaves the repository as it was.
  It refuses when the repository tracks files that are not the copy's (they
  would vanish from history), when the copy is a subdirectory, and when the
  library is empty. After a rebuild a marker file in the Git directory
  (`skryba-wymus-wysylke`) makes every `--push` a `git push --force` until one
  succeeds. Clones of the copy elsewhere must be fetched anew afterwards.
  Trashed texts have no file but their versions are in the rebuilt history:
  say so before the owner rebuilds a repository that leaves the machine.
  On a library of 468 texts and 1427 events the rebuild made 765 commits in
  16 seconds.

What it guarantees, and what its test
(`apps/server/test/export-git.test.ts`) checks:

- It commits only the files the copy wrote or removed and the copy's own
  list (`.skryba-export.json`). Other files in the repository stay as they
  were, staged or not, and files excluded by the repository's `.gitignore` are
  left out and counted in the output, so a zbiór can be kept out of the copy
  with one line there.
- It never creates a repository, changes its settings or stores a password,
  token or key. `--push` is a plain `git push` with the access the invoking
  user already has, and it runs on every start with that flag, so a copy that
  could not be sent goes out with the next run. A failed push exits 1 with the
  commit kept locally.
- It refuses a directory that is not a Git work tree, a repository in the
  middle of a merge or rebase, a detached HEAD, and the repository that holds
  Skryba's own code (any work tree of it).

The copy is not a backup of the data directory: it has no captures, no photos
or recordings, and no files for texts in the trash. The backup
under "Before" stays necessary.

### Setting it up (the owner's steps; do not run them unasked)

1. A private repository for the copy, in a directory only the user that will
   run the copy can read (`install -d -m 700 <copy repo>`, `git init`). Never
   the repository with the code, and never a public one.
2. For sending: a remote and a key that can write to that one repository only
   (a deploy key), named in the repository's own settings so that nothing has
   to be set for the user or in the unit:
   `git -C <copy repo> config core.sshCommand "ssh -i <key file> -o IdentitiesOnly=yes"`.
   Set `user.name` and `user.email` the same way; without them commits are
   signed `Skryba <skryba@localhost>`.
3. The first run by hand, then the first push by hand:
   `git -C <copy repo> push --set-upstream origin <branch>`. This is the step
   that ties the branch to the remote and records the host key; the script
   does neither.
4. Only then the timer.

### Running it on a schedule

Two unit files, as an example to adapt. They are not part of
`scripts/deploy-local.sh` and nothing installs them.

```ini
# /etc/systemd/system/skryba-kopia.service
[Unit]
Description=Skryba: kopia biblioteki w repozytorium Git
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
# A checkout of this repository with dependencies installed (pnpm install),
# at the deployed version or newer.
WorkingDirectory=<checkout>
ExecStart=/opt/skryba/runtime/node apps/server/scripts/export-git.ts --data /var/lib/skryba --repo <copy repo> --push
# Without a limit a push that hangs would hold back every later run.
TimeoutStartSec=15min
Nice=10
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/skryba <copy repo>
```

```ini
# /etc/systemd/system/skryba-kopia.timer
[Unit]
Description=Skryba: codzienna kopia biblioteki w repozytorium Git

[Timer]
OnCalendar=*-*-* 03:40:00
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
```

`systemctl daemon-reload`, start the service once
(`systemctl start skryba-kopia.service`) and read its log
(`journalctl -u skryba-kopia.service`) before `systemctl enable --now
skryba-kopia.timer`. Afterwards `systemctl list-timers skryba-kopia.timer`
shows the next run, and a run that failed (export, commit or push) leaves the
service in the failed state with the reason in its log.

Things that decide whether this works:

- The scripts are TypeScript run from a checkout, not part of the release under
  `/opt/skryba`: the unit needs a checkout it can read, with `node_modules`.
  Keep that checkout at the deployed version or newer. Older code skips event
  types it does not know, and the copy would silently lack what they changed.
- The export opens the database the way the server does, so its user must be
  able to write in the data directory (SQLite keeps `-wal` and `-shm` files
  there even for a reader). As root, as in the example, that holds, and SQLite
  gives files it creates the owner of the database, so the service user is not
  locked out (checked with `node:sqlite` on a database owned by another user).
  The same user must own the copy repository, or Git refuses it as unsafe.
- `ProtectSystem=strict` makes everything but the two listed directories
  read-only for the unit. If the checkout or the key lives under a home
  directory, do not add `ProtectHome=true`.
- A system service has no `HOME`, so user-level Git settings (name, e-mail,
  credential helpers) are not read. Keep what the copy needs in the copy
  repository itself, as in the steps above.
- Nobody else should commit to the copy's branch on the remote: the script
  does not pull, and a push that is not a fast-forward fails until someone
  sorts it out by hand. A commit made by hand on top of the copy has no
  trailers; the script then looks further back for the last one that has.
- A release that changes the file format (`workFile` in
  `packages/core/src/portable.ts`) makes the next copy touch every file once,
  in the leading "Kopia biblioteki Skryby z …" commit.

## Pitfalls

- Browsers keep a copy of the library and ask only for events they have not
  seen. After the database file is replaced or restored from a backup, run
  `pnpm run library-replaced --data <data dir>` while the server is stopped:
  devices holding a copy from before then start from a fresh snapshot instead
  of adding the tail of the new log to the old copy.
- Scripts that write to the database (`apps/server/scripts/import.ts`) run only
  while the server is stopped, and files they create must be handed back to the
  service user.
- The server refuses to start when the environment file sets
  `CF_ACCESS_ISSUER` or `SKRYBA_OWNER_EMAIL` without `CF_ACCESS_AUD` while
  `SKRYBA_DEV_NO_AUTH=1` is present: that combination used to run with sign-in
  switched off. Check the names of the variables set (never their values)
  before a deploy that crosses version 0.15.0.
- The service worker serves the cached page for navigation requests. Paths
  owned by a proxy in front of the app (sign-in callbacks, for example
  `/cdn-cgi/`) must be listed in `navigateFallbackDenylist` in
  `apps/web/vite.config.ts`, otherwise re-login never completes and the old
  interface stays on screen.
- A rehearsal server has sign-in switched off and holds the whole library in
  memory, so deleting the copy of the database does not end it: it keeps
  answering on its port with every text. Stop it by the process id of `node`
  itself, then check that nothing listens on the port (`ss -ltnp`), and only
  then delete the copy. In a shell script `$!` after `cd <dir> && node … &` is
  the subshell, not the server; killing it leaves the server running. Change
  directory first and background `node` alone, or start it with `exec`. This
  happened on the 0.15.0 deploy: two rehearsal servers stayed up for a quarter
  of an hour after their data directory was gone.
- Pushing to `main` rebuilds the public demo on GitHub Pages through
  `.github/workflows/pages.yml`; that is separate from the production deploy.

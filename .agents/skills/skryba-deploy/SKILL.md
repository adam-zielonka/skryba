---
name: skryba-deploy
description: Deploy a Skryba release on the machine that hosts it with scripts/deploy-local.sh, verify it, or roll it back. Use for authorized production updates of a self-hosted Skryba. Excludes imports of texts, the GitHub Pages demo build and server administration outside the Skryba service.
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

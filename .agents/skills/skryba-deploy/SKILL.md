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

## Before

- Take a backup of the data directory. The event log in the SQLite file is the
  only source of truth.
- **When the release changes how state is built from events** (`validate` or
  `apply` in `packages/core`, new folded fields, new event types), rehearse on a
  copy: back the database up with `node:sqlite` `backup()` into a private
  directory, start the built server on it with `SKRYBA_DEV_NO_AUTH=1` on another
  port, check `/healthz` and compare counts from `/api/snapshot` (texts, last
  event number) with production. The server replays the whole log at start, so
  a fold that throws on one real event keeps the service down.

## After

- `/healthz` answers and the service log line reports the expected number of
  texts and the last event number.
- The `current` link points at the new release.
- Sign-in through the access proxy cannot be checked with curl; ask the owner
  to confirm it, and say so in the report.
- Open tabs keep the previous version until reloaded; the service worker then
  updates itself.

## Rollback

Point `current` at an earlier directory from `releases` and restart the
service. A server older than an event type already in the log will not rebuild
state correctly, so roll back only to releases that know every event type the
log contains. When a release introduces a new event type, record the commit
from which rollback stays safe.

## Pitfalls

- Browsers keep a copy of the library and ask only for events they have not
  seen. After the database file is replaced or restored from a backup, run
  `pnpm run library-replaced --data <data dir>` while the server is stopped:
  devices holding a copy from before then start from a fresh snapshot instead
  of adding the tail of the new log to the old copy.
- Scripts that write to the database (`scripts/import.ts`) run only while the
  server is stopped, and files they create must be handed back to the service
  user.
- The service worker serves the cached page for navigation requests. Paths
  owned by a proxy in front of the app (sign-in callbacks, for example
  `/cdn-cgi/`) must be listed in `navigateFallbackDenylist` in
  `apps/web/vite.config.ts`, otherwise re-login never completes and the old
  interface stays on screen.
- Pushing to `main` rebuilds the public demo on GitHub Pages through
  `.github/workflows/pages.yml`; that is separate from the production deploy.

---
name: skryba-live-check
description: Run the built Skryba server on an empty temporary library and drive the real web app in a headless browser - two devices syncing, work without network across a page reload, two tabs of one browser, a foreign page being refused, a proxy that rewrites Host, the history of a text read and restored without network, the disk-space report, the copy into a Git repository made by the server, and a device moving from the previous release to the new one with unsent changes. Use before a release that touches how changes travel or are kept on the device (apps/web/src/sync.ts, lib/kept.ts, backend/remote.ts, the service worker settings, apps/server/src/http.ts, live.ts, engine.ts or lock.ts), and when asked whether sync, offline work, an upgrade or the same-origin rule really work in a browser. Not a replacement for the test suite, for the visual check of the demo build, or for the rehearsal on a copy of production data before a deploy.
---

# Trying the real server with a real browser

The test suite runs the sync code against fakes and the server against a test
client. Neither sees what a browser actually sends, whether the service worker
serves the app without a network, or whether Web Locks hand a closed tab's
unsent changes to another tab. This check does, in about two minutes.

## How

```
pnpm build
PLAYWRIGHT_CORE=<dir of playwright-core> \
  node .agents/skills/skryba-live-check/scripts/live.mjs [dir for screenshots on failure]
```

The script starts `apps/server/dist/server.mjs` itself, on a free port of
`127.0.0.1`, with a data directory it creates under the system temporary
directory, sign-in switched off and neither Claude nor dictation configured. It
passes the server only the variables it sets, so nothing from the calling shell
or from a production environment file reaches it. When it ends, it stops that
server and removes the directory. It never touches a running Skryba service or
its data; do not point `SKRYBA_SERVER` or `SKRYBA_WEB_DIR` at anything but a
build you made.

It needs `playwright-core` with a Chromium it has installed, like
`skryba-visual-check`; the repository does not depend on it.

`SKRYBA_BROWSER=firefox` (or `webkit`) makes both scripts start that engine
instead, when the Playwright copy has it downloaded and the host has the system
libraries it needs. That path has never been run: where the scripts were
written, Firefox was downloaded but could not start for lack of GTK libraries.
Treat its first run as a test of the script as much as of the app. Outside
Chromium the script cannot see the headers of the live channel's handshake, so
the lines that print `Origin` show none.

Each line of output is one claim, `OK` or `ŹLE`, and the exit code is non-zero
when any claim failed. The last lines of the trial server's log are printed
after a failure.

## What it covers

1. Two devices (two browser contexts): the live channel opens, a capture made
   on one appears on the other without a reload, in both directions. The line
   for the channel prints the `Origin` and `Sec-Fetch-Site` the browser sent.
2. Without network: a capture made offline survives a page reload served by
   the service worker, shows as waiting in Ustawienia → To urządzenie, and
   reaches the other device when the network returns.
3. Two tabs of one browser: each makes a change offline, one tab is closed, and
   the remaining tab sends both. Both devices end with the same captures and
   no duplicates.
4. A page from another origin can neither add an event (a no-preflight POST),
   nor read the library or the disk-space report, nor open the live channel,
   and the refusal leaves an `Odmowa:` line in the server log.
5. A proxy that rewrites `Host` and sends no `X-Forwarded-Host`: the app says
   the server answers but does not open the connection, the sidebar does not
   call it a missing network, the change waits on the device; after a restart
   with `SKRYBA_PUBLIC_HOST` the same page connects and sends it.
6. History of a text without network: a text with three versions is opened
   online, its history lands in the device's IndexedDB (database
   `skryba-historia`, read by the script without creating it), and after a
   reload without network the panel lists the kept versions, compares them, a
   second tab shows the same history, and a restored version waits in the
   normal queue, reaches the server when the network returns and is itself
   kept on the device. Ustawienia → To urządzenie reports the size and
   „Wyczyść” empties the database.
7. Disk space: a photo and a recording are uploaded, the recording's capture
   is discarded, and `GET /api/storage` of the built server counts the events,
   the size of the database, both files by kind and by what happened to their
   capture, and the free space of the disk. Ustawienia → Biblioteka shows the
   same numbers together with what this browser reports for the device
   (`navigator.storage.estimate()`), and „Odśwież” asks again without adding
   anything to the log.

8. Copies: `GET /api/server` reports the version of the build, and with no
   repository yet Ustawienia → Kopie makes the first copy on „Zrób kopię
   teraz”. The script then reads the repository in the trial data directory
   with its own `git`: a commit for every version saved so far, dated at the
   change and ending with the event number, the texts as files, no commit for
   a copy without changes, one more commit after a text is revised. The schedule
   is saved in the data directory, an address that is not SSH and a push
   without a key are refused, the private key stays a 0600 file the answers
   never contain, a request from a foreign origin changes nothing, a
   `backup-status.json` planted in the data directory shows up as a late
   backup, and Ustawienia → Serwer shows the version and the data directory.
   Nothing is pushed anywhere: sending to a real remote is covered only by the
   server tests, with a stand-in for `ssh`.

When a scenario here changes meaning (a renamed button, a new notice text),
update the script in the same change; it finds elements by their Polish labels.

## A device moving from the previous release

A release that changes how the device keeps its copy or its unsent changes
(keys or formats in `sync.ts`, the snapshot schema, the service worker) must
not strand what a device had not sent yet. `scripts/upgrade.mjs` plays that
out with two builds:

```
mkdir <tmp>/old && git archive <previous tag> | tar -x -C <tmp>/old
(cd <tmp>/old && pnpm install --frozen-lockfile --prefer-offline && pnpm build)
pnpm build
PLAYWRIGHT_CORE=<dir of playwright-core> \
  node .agents/skills/skryba-live-check/scripts/upgrade.mjs <tmp>/old zamknieta
PLAYWRIGHT_CORE=<dir of playwright-core> \
  node .agents/skills/skryba-live-check/scripts/upgrade.mjs <tmp>/old otwarta
PLAYWRIGHT_CORE=<dir of playwright-core> \
  node .agents/skills/skryba-live-check/scripts/upgrade.mjs <tmp>/old dwie
```

Use `git archive`, not a second worktree: it leaves nothing behind in the
repository. On the old build the script writes a journal entry, goes offline,
adds a sentence and a capture, then swaps the server for the new build on the
same port and data directory. `zamknieta`: the app was closed during the
deploy; when it is opened again the old page may not send anything (the script
blocks it), so the new version has to take over the queue it finds. `otwarta`:
the old page stayed open and sends its changes to the new server itself; the
new version arrives with a reload. `dwie`: as `zamknieta`, but the app is then
opened in two tabs at once. The previous release writes its shared queue again
whenever its page goes away, so a tab that reloads late can take over changes
another tab already holds; the script recreates that state and both tabs send
the same changes. In every variant the entry must end with both sentences, the
capture must exist exactly once, and writing must go on.

Since 0.15.0 a page the author is looking at does not reload itself when the
new version takes over: it shows "Jest nowa wersja Skryby." with "Przeładuj"
and reloads on its own only once it is hidden and nothing is in progress
(`apps/web/src/lib/update.ts`). The script presses that button the way the
author would (`arrive`) and each line about the new version says whether the
press was needed. A trial that stops at "nowa wersja aplikacji" with that
notice in the screenshot means the notice or its button changed, not that the
upgrade failed.

## Limits to state in the report

One Chromium on one machine: Safari, Firefox, a phone's installed app, touch
input and a real proxy with sign-in (Cloudflare Access) stay unverified, and so
do Claude, dictation and libraries of real size. The proxy in scenario 5 is a
stand-in written for the check, not the one in front of production; whether the
real one passes the public host through is confirmed only by opening the
deployed app (`skryba-deploy`, "After").

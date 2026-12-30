---
name: skryba-release
description: Give a Skryba change its version number - decide whether main gets a new minor or patch version, write the CHANGELOG.md entry, bump every package.json with scripts/version.mjs, and tag the release after it is merged. Use before merging any change to how the app behaves, and whenever asked which version is running or why the number did not change. Excludes the production deploy itself (skryba-deploy).
---

# Releasing a Skryba version

The number in Settings → O projekcie is the only thing that tells the owner, and
anyone running their own copy, which Skryba they are looking at. It stayed at
`0.1.0` through ten releases because nothing made bumping it part of the work.
It is now part of every change that alters behaviour, and `pnpm check` fails
when the packages and the changelog disagree.

## Which number

The whole repository has one version, `0.MINOR.PATCH`, kept in the root
`package.json` and mirrored in the three workspace packages.

- **MINOR** — something a writer can see or use that was not there before, or
  any change to the event log vocabulary: a new event type, a new field, a new
  folded value. The log rule matters more than it looks: a server older than an
  event in the log may rebuild state wrongly, so the minor number is what the
  rollback note refers to.
- **PATCH** — fixes and small polish with no new events or fields.
- **No bump** — documentation, tests, skills, CI, refactors nobody can observe.
- `1.0.0` is the owner's decision (the event log format declared stable). Do
  not reach it by counting.

Several changes merged together get one number: the highest kind among them.
When unsure between minor and patch, ask whether rolling the server back one
version after this release has run for a day would be harmless. If not, minor.

## Steps

Do these on the branch, before merging:

1. `node scripts/version.mjs <x.y.z>` — writes the number into all four
   `package.json` files and refuses a number that is not higher.
2. Add a section at the top of `CHANGELOG.md`, directly under the rules:
   `## x.y.z — YYYY-MM-DD`. Write it in Polish, for the person who writes in the
   app: what they can now do, what stopped going wrong. No commit hashes, no
   file names, no internal terms. Group as `### Nowe`, `### Poprawione` when
   there is more than a couple of lines. Add `### Dla prowadzących serwer` when
   the release touches events, data on disk, configuration or rollback: name
   the lowest version it is safe to roll back to and what returning there costs.
3. `pnpm check` — runs `scripts/version.mjs` with no argument, which fails when
   a package or the first changelog heading carries a different number.

After the merge is on `main` and pushed:

4. Tag that commit and push the tag: `git tag -a vx.y.z -m "Skryba x.y.z"`,
   `git push origin vx.y.z`. Tag only what is on `main`; a tag on a branch
   commit that later gets rewritten points at nothing useful.
5. Publish the same notes as a GitHub release, every time, right after the
   tag (the owner's standing rule since 0.34.1; no separate ask):
   `gh release create vx.y.z --verify-tag --title "Skryba x.y.z" --notes-file
   <file with that changelog section> --latest`. When several versions are
   published at once, create them oldest first and pass `--latest=false` to
   all but the newest. `gh release list` against `git tag` shows what is
   missing.

Deploying is a separate, separately authorized step (`skryba-deploy`). The
release directory name carries the version, so `readlink /opt/skryba/current`
answers "what is running" on the host.

## Pitfalls

- The web build reads the version from the root `package.json` at build time
  (`projectInfo` in `apps/web/vite.config.ts`). A bump made after the build
  does not show up until the next build.
- Open tabs keep the old bundle until reloaded, so "the number did not change"
  right after a deploy usually means the page has not been reloaded. Settings →
  O projekcie → „Sprawdź aktualizacje” (since 0.9.0) fetches the new bundle and
  reloads; an installed phone app may otherwise wait until its next cold start.
- Versions before 0.7.0 were numbered in the changelog after the fact and have
  no tags. Do not add tags for them: their `package.json` says `0.1.0`.
- Never reuse or move a pushed tag. A mistake in a released version is fixed by
  the next patch version.

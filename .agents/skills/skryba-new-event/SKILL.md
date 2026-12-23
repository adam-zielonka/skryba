---
name: skryba-new-event
description: Add a new event type, a new optional field on an existing event, or a new value folded from the event log in Skryba. Use when a feature needs to store something new in the library (settings, metadata on texts or captures, derived statistics). Not needed for interface-only changes or device-local preferences.
---

# Storing something new in Skryba

Everything the library knows is folded from an append-only event log by two
pure functions in `packages/core/src/state.ts`: `validate` and `apply`. The
same code runs on the server, in the browser (offline queue) and in the demo
backend, so a change is complete only when all three agree.

## Rules that do not bend

- Never change the meaning of an existing event type or field. New needs are a
  new type or a new optional field. Old logs must replay to the same state.
- No change may overwrite a version of a text without leaving it in history.
- `apply` ignores unknown event types, so an older client survives a newer log.
  An older server does not: once a new type is in a production log, rollback
  is safe only to releases that know it. Say so when you hand the work over.
- A refusal is final. The device drops a rejected event from its queue and puts
  any text it carried into Zebrane as a new capture. `validate` may therefore
  refuse only an event that is wrong in itself, never one that is merely early
  or late, and a rule tightened later still meets events that devices queued
  under the old rule.

## Checklist

1. `packages/core/src/events.ts`: add the payload to the events map with a
   comment on each non-obvious field. Add the type to `CLIENT_EVENT_TYPES` only
   if the browser may send it; types emitted by the server (transcription
   results, AI usage, suggestions) stay out, and `validate` then rejects them
   from clients.
2. `packages/core/src/state.ts`: validate every field in `validate` with a
   Polish message the author can understand, and fold the event in `apply`
   without mutating the previous library. A new top-level field also goes into
   `emptyLibrary()`.
3. Derived values (anything computed from history, such as the writing trail
   in `Library.activity`) are filled while replaying, so they appear on the
   server after a restart with no migration. Clients holding a cached snapshot
   from before the change need a fresh one: raise `SNAPSHOT_SCHEMA` in
   `apps/web/src/sync.ts`. A copy saved under a lower number keeps working and
   is replaced by a fresh snapshot at the next connection. A new event type
   needs this too: the older app skipped such events but counted their numbers,
   so its copy would never receive them again.
4. Tests in `packages/core/test/`: acceptance, each rejection, the folded
   result, and that a client cannot send a server-only type.
5. `apps/web/src/backend/demo.ts`: seed or emit the event so the demo shows the
   feature. Demo data is invented; no real texts or addresses in the repository.
6. Server side, when the server emits it: `engine.emit(type, payload)`; calls to
   Claude go through `apps/server/src/ai.ts` only, and each records `ai.used`.
7. `AGENTS.md`: one line under "Pojęcia" when the change adds a concept.

Device-local preferences (appearance, editor typography) are not events: they
live in `apps/web/src/lib/prefs.ts`. Settings shared by all devices are, through
`prefs.set`.

Finish with `pnpm check`, `pnpm build` and `pnpm build:demo`.

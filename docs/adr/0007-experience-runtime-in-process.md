# 0007 — Experience Runtime in process

Status: Accepted
Date: 2026-11-29

## Context

Games are plug-ins built on the Experience SDK; the core knows nothing about any game. Games are written by the
team and shipped with the platform. A faulty game must not take down other rooms, and a game must not reach the
database, sockets or other rooms.

## Decision

**Placement and trust**

- The Runtime runs in the server process. Games are trusted TypeScript modules in `experiences/*`, registered in
  code. Uploading or running arbitrary code is not allowed.
- A game talks to the platform only through the SDK: no database, no sockets, no `LiveRoom`, no other rooms.
- The Runtime core (lifecycle, call order, context, state) lives in `@vuoo/experience-sdk/runtime` without
  transport, so the conformance suite exercises the real Runtime. The server adapter binds it to the `LiveRoom`.
  Games may not import the `runtime` subpath.

**Declared commands and events**

- `defineExperience({ manifest, configurationSchema, commands, events, create })`. Each command declares its
  allowed actors (`participant`, `host`) and a Zod payload schema; each event declares a Zod payload schema. All
  types live in the game's namespace.
- The registry validates everything at startup; an invalid definition stops the server.
- The Runtime refuses, before calling the game, an undeclared type or invalid payload
  (`INVALID_EXPERIENCE_COMMAND`) and an actor without the role (`FORBIDDEN`). The game receives the normalized
  payload and decides the game rule.
- Results per actor + `commandId` are memorized (up to 10,000 per instance), so a resend gets the same answer.

**State**

- The instance keeps the last public state and each participant's private state as JSON copies, with one
  increasing `stateVersion` shared by both. Snapshots carry it; clients discard older updates.
- Public state and events go to the whole room; private state only to its owner.
- Game state lives in memory only; a server restart ends running instances, and open rooms start their game again
  at boot ([0008](0008-experience-presentation-and-open-room-runs-its-game.md)).

**Containment**

- Every call into the game races a timer: 2 s per command, 5 s per lifecycle call or presence notice.
- A timeout (`EXPERIENCE_TIMEOUT`) or exception moves the instance to `STOPPED`, discards anything it publishes
  afterwards and notifies the room with `experience.stopped`. Other rooms are unaffected. Dispose always completes.

**Capabilities and conformance**

- Platform capabilities: `multiplayer` and `controller` (required), `pause` (optional, if and only if the game
  implements `pause`/`resume`). An undeclared or unsupported capability fails at registration.
- Every game passes `runExperienceConformance`, with one valid example per declared command, including 30
  simultaneous participants through the Runtime.

## Alternatives considered

- **Worker threads or separate processes** — real isolation, but cost and complexity without third-party code.
- **Validation only inside the game** — the Runtime could not guarantee namespace, role and schema.
- **Schemas in JSON Schema in the manifest** — only useful if games were loaded outside the server code.

## Consequences

- An infinite synchronous loop in a game blocks the event loop of all rooms; timeouts cover only exceptions and
  promises. Third-party games require isolated execution and a new ADR.
- Adding a command or event always means declaring its schema and a conformance example.

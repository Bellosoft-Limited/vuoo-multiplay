# 0010 — Persistence with PostgreSQL and Drizzle

Status: Accepted
Date: 2026-11-29

## Context

Platform data (users, rooms, sessions, participants, credentials) needs a durable source of truth with real
constraints. High-frequency game state changes many times per second and does not need to survive a restart.

## Decision

- PostgreSQL is the persistent source of platform data. Game state stays in the Runtime, in memory
  ([0007](0007-experience-runtime-in-process.md)).
- Drizzle ORM + drizzle-kit. The schema is TypeScript in `apps/server/src/persistence`; migrations are generated
  SQL, versioned in the repository, reviewed as SQL and applied forward only. Constraints the DSL cannot express
  (`CHECK`, partial indexes) are written in the migration SQL.
- Internal identifiers are UUID v7.
- Presence: `participants.last_seen_at` records each presence change (never each heartbeat). A `DISCONNECTED`
  participant whose `last_seen_at` is older than the reconnection window counts as expired, so a server restart
  during the window needs no sweeper.
- Closing or restarting a room is one transaction (session `ACTIVE → CLOSED`, credentials revoked); the `CLOSING`
  step is validated by the domain but not stored. Connections are closed in memory after the commit.
- A recreated `LiveRoom` learns who is returning from the credential resolver (`returning`), never by reading the
  database itself.
- Database integration tests run when `DATABASE_URL` is set.

## Alternatives considered

- **Kysely with hand-written SQL migrations** — equivalent; Drizzle keeps the schema in TypeScript.
- **Prisma or TypeORM** — heavier abstraction, weaker control of SQL.
- **A periodic sweep to record expiry** — an extra scheduler with a single process.
- **Storing `CLOSING`** — a crash between two transactions would leave sessions stuck.

## Consequences

- Rollback restores the previous image only; a destructive change needs a two-step migration (expand, then
  contract) — see `docs/guides/database-migration.md`.
- A crash without graceful shutdown leaves participants `CONNECTED` until they return or the session ends.
- Revisit recorded `CLOSING` and the sweeper if the server runs more than one process.

# Changing the domain or the database

How to change entities, state machines or the PostgreSQL schema.

References: [domain-model.md](../domain-model.md), [stack.md](../stack.md) §9, [architecture.md](../architecture.md).

## 1. Domain first

- Is the change described in [domain-model.md](../domain-model.md)? If not, update it (or record an ADR)
  **before** the code.
- Rules and transitions live in `packages/domain` as pure functions testable without a database.
- State machines use an explicit transition table; an invalid transition returns `INVALID_STATE_TRANSITION`.
- Closed sessions never reopen: reopening a room creates a new `RoomSession` (domain-model.md §6).

## 2. Migration

1. Change `apps/server/src/persistence/schema.ts`.
2. `pnpm db:generate` (drizzle-kit) and review the generated SQL.
3. `pnpm db:migrate` on the local database.

Rules:

- One migration per logical change, descriptive name.
- Forward-only in production. Destructive changes in two steps (add → migrate data → remove later).
- `timestamptz` for dates; states as `text` + `CHECK`; foreign keys on every relation.
- Domain constraints live in the database, not only in code (domain-model.md §11), e.g.
  `UNIQUE (room_id, sequence_number)`, a partial unique index for one active session per room
  (`WHERE status IN (...)`), `UNIQUE` on `public_code`, `token_hash`, `experience.key`.
- Indexes only for queries that exist.
- `persistence/` is the only folder that imports `drizzle-orm`/`pg`.

## 3. Sensitive data

- High-entropy tokens: store SHA-256, never plain. Passwords: Argon2id.
- Participant data: the minimum (nickname). No e-mail or phone without a recorded decision (LGPD).
- A new column with personal data documents its retention policy (domain-model.md §10).

## 4. Isolation

Every room or session query filters by the context (`room_session_id`) passed from the server use case, never by
a free client parameter.

## 5. Tests

- Unit tests for transitions: every valid transition and at least one invalid per state (QA-M*).
- Integration (runs when `DATABASE_URL` is set; keep it next to the repository): the migration applies on a
  clean database; constraints reject invalid data (e.g. a second active session in the same room).
- Composite operations (open, close, restart) run in a transaction, with a mid-failure test.

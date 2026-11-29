# AGENTS.md

Instructions for coding agents and assistants working in this repository. Humans: the same rules are in
[CONTRIBUTING.md](CONTRIBUTING.md) and [docs/](docs/README.md).

## What this is

VUOO Multiplay is one server that hosts multiplayer games for events. A signed-in user picks a game, opens a
room and players join from their phones through a QR Code or link, without an account. Games that need a big
screen show it on the Display. Each game is a plug-in **experience** under `experiences/`, built only on the
Experience SDK; the platform core knows nothing about any game.

Start here: [docs/architecture.md](docs/architecture.md), [docs/glossary.md](docs/glossary.md) and, to add a
game, [docs/guides/adding-a-game.md](docs/guides/adding-a-game.md).

## Invariants — never violate

1. **Server-authoritative.** The client sends intentions; the server decides state, score and outcome.
2. **Room isolation.** Every connection belongs to one room session, resolved by the server from the
   credential. Client-supplied IDs never grant access.
3. **Game-agnostic core.** Nothing specific to a game enters `domain`, `contracts` (outside the experience
   namespace) or `multiplayer-core`.
4. **Experiences speak only through the SDK.** No database, sockets, live room objects or other rooms.
5. **Validation at the edge** with Zod schemas from `packages/contracts`; types derived with `z.infer`.
6. **Secrets and tokens** never in URLs, logs, error responses or the repository. Persisted only as hashes.
7. **Transport-independent core:** `domain`, `multiplayer-core`, `experience-sdk` and `i18n` do not import
   `ws`, Fastify, database drivers or React.

Dependency direction is enforced by ESLint (`no-restricted-imports`):

```text
domain → contracts → multiplayer-core → experience-sdk, i18n → realtime-client, ui → apps/*, experiences/*
```

Use cases are plain functions in `apps/server/src/application` and `experiences/*/src/rules`; routes,
realtime handlers, repositories and UI entrypoints are thin adapters. Details: [docs/architecture.md](docs/architecture.md).

## Rules

- **English everywhere** in the repository (code, comments, docs, commits). Exceptions: `pt-BR` locale catalogs
  and game content packs. User-facing text always goes through `@vuoo/i18n` and exists in `pt-BR` and `en-GB`
  ([docs/localization.md](docs/localization.md)).
- **No overengineering.** No Redis, queues, microservices, DI containers, global state libraries, monorepo
  build tools or third-party i18n/multiplayer frameworks (Colyseus, Socket.IO). New dependencies need a
  concrete need; baseline changes need an ADR ([docs/adr/](docs/adr/README.md)).
- **Docs are part of the change.** Protocol, domain, SDK or localization changes update the governing doc in
  the same PR. Docs describe the current state only — no history, dates or "previously" notes.
- **Commits:** Conventional Commits with the package scope, in English, without tool attribution
  ([CONTRIBUTING.md](CONTRIBUTING.md#commits)).

## Procedures

| Task | Guide |
|---|---|
| Add or change a game | [docs/guides/adding-a-game.md](docs/guides/adding-a-game.md) |
| Implement a feature end to end | [docs/guides/implementing-a-feature.md](docs/guides/implementing-a-feature.md) |
| Add or change a realtime message | [docs/guides/realtime-message.md](docs/guides/realtime-message.md) |
| Change entities, states or the schema | [docs/guides/database-migration.md](docs/guides/database-migration.md) |
| Add or change user-facing text | [docs/guides/localizing.md](docs/guides/localizing.md) |
| Run a capacity test | [docs/guides/load-testing.md](docs/guides/load-testing.md) |
| Record an architectural decision | [docs/adr/README.md](docs/adr/README.md) |

Before opening a PR, review the diff against the checklists that apply:
[boundaries](docs/review/boundaries.md), [isolation and security](docs/review/isolation.md),
[localization](docs/review/localization.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Installs dependencies and the git hooks |
| `pnpm dev` | Server (3000), web app (5173), Display (5174) |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` | ESLint + Prettier + language/i18n checks, `tsc`, Vitest |
| `pnpm test:e2e` | Playwright, both locales |
| `pnpm db:up` · `pnpm db:migrate` · `pnpm db:generate` | Dev database, apply migrations, generate a migration |

While developing, run the tests for what changed; run the full suite and E2E before opening a PR.

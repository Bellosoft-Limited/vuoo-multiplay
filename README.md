# VUOO Multiplay

Multiplayer games for events. One server hosts the games: a signed-in user picks a game and opens a room,
players join from their phones through a QR Code or link (no account needed), and games that need a big screen
show it on the Display — all in real time.

Each game is a plug-in **experience** in `experiences/`, built on the Experience SDK. To build one, copy
`experiences/template` and follow [docs/guides/adding-a-game.md](docs/guides/adding-a-game.md). A game declares
whether it has a big screen (phones as controllers) or runs on the phones only.

## Requirements

- Node.js 24 (version in `.nvmrc`)
- pnpm (`corepack enable` activates the version pinned in `package.json`)
- Docker with Docker Compose

## Getting started

```sh
cp .env.example .env.development      # then change the passwords
pnpm install                          # also installs the git hooks
pnpm db:up                            # development PostgreSQL
pnpm db:migrate
pnpm admin:create --email you@example.com --name "Your name"   # asks for the password
pnpm dev
```

Open `http://localhost:5173` (web app) and `http://localhost:5174` (Display).

The server scripts read `.env.development` and, if present, a `.env` whose values take precedence; shell
variables take precedence over both. Neither file is versioned. If port 5432 is taken, change `POSTGRES_PORT`
and the port in `DATABASE_URL`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Server (3000), web app (5173: sign-in, menu, rooms, player), Display (5174) |
| `pnpm build` | Builds all packages and apps |
| `pnpm lint` | ESLint (including package boundaries), Prettier, language and i18n checks |
| `pnpm typecheck` | `tsc` across the workspace |
| `pnpm test` | Vitest; database tests run when `DATABASE_URL` is set |
| `pnpm test:e2e` | Playwright, both locales |
| `pnpm db:up` | Starts the development PostgreSQL container |
| `pnpm db:generate` · `pnpm db:migrate` · `pnpm db:reset` | Generate a migration, apply migrations, reset the local database |
| `pnpm admin:create --email <email> --name <name>` | Creates a `local` operator account; the password is read without echo or from stdin, never as an argument |
| `pnpm prod:local` · `pnpm prod:local:down` | Production topology at `http://localhost:8080` (needs `.env.local`, see [docs/deploy.md](docs/deploy.md)) |
| `pnpm smoke <baseUrl>` | Health, `/realtime` handshake and HTML checks against a running deployment |

## Structure

```text
apps/            server (Fastify + ws), web (React: sign-in, menu, rooms, player), display (React), e2e
packages/        domain, contracts, multiplayer-core, experience-sdk, i18n, realtime-client, ui
experiences/     the games, one package each; `template` is the starting point for a new one
infrastructure/  server image
deploy/          nginx configuration
docs/            architecture, references, guides, review checklists and ADRs
```

## Documentation

- [docs/README.md](docs/README.md) — map of the documentation
- [CONTRIBUTING.md](CONTRIBUTING.md) — workflow, commits, pull requests and tests
- [AGENTS.md](AGENTS.md) — instructions for coding agents
- [SECURITY.md](SECURITY.md) — reporting vulnerabilities and handling secrets

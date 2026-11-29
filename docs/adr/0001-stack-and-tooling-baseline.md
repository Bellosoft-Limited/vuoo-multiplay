# 0001 — Stack and tooling baseline

Status: Accepted
Date: 2026-11-29

## Context

The platform runs multiplayer games at events: one server, a few hundred concurrent connections, a small team.
Operational simplicity and low coupling matter more than distributed scale. The stack must let one language and
one set of contracts run across the server, the web apps and the games.

## Decision

| Layer | Choice |
|---|---|
| Language | TypeScript, strict, ESM, everywhere (server, apps, games, shared contracts) |
| Workspace | pnpm workspaces (version pinned in `packageManager`, Node in `.nvmrc`) |
| Server | Node.js + Fastify; realtime over `ws` in the same process ([0002](0002-own-realtime-core-over-ws.md)) |
| Validation | Zod schemas in `packages/contracts`; types derived with `z.infer` |
| Database | PostgreSQL + Drizzle ([0010](0010-persistence-postgresql-and-drizzle.md)) |
| Web apps | React + Vite; `react-router` in `apps/web` only |
| Game UIs | Plain DOM through the SDK `mount` contract ([0009](0009-web-apps-and-experience-ui-loading.md)) |
| Styling | Tailwind CSS + shadcn/ui components copied into `packages/ui`, **without Radix**: native `<label>` and `<dialog>`; utilities `clsx`, `tailwind-merge`, `class-variance-authority` |
| Tests | Vitest (Node by default; `happy-dom` per file only where a React effect or DOM mount must run) + Playwright for E2E |
| Packaging | Docker and Docker Compose ([0013](0013-environments-and-deployment.md)) |
| CI | GitHub Actions ([0014](0014-continuous-integration.md)) |

Not in the MVP: Redis, microservices, queues, Kubernetes, DI containers, CQRS, event sourcing, Redux/Zustand,
Turborepo/Nx, Storybook, OpenTelemetry, multiplayer frameworks, third-party i18n frameworks, horizontal scaling,
third-party experiences in isolated processes, a marketplace or dynamic module distribution, persistence of
in-game state. Each is revisited only when a concrete requirement appears (see `docs/stack.md`).

Dependency direction between packages is enforced by ESLint (`docs/architecture.md`).

## Alternatives considered

- **Separate languages for server and clients** — loses shared contracts and doubles review effort.
- **Radix primitives for dialogs and labels** — native `<dialog>` already handles focus, Esc and inert page.
- **jsdom for all UI tests** — slower; most UI tests only need server-side rendering.

## Consequences

- One `pnpm install` gives the whole toolchain; contracts are shared, not duplicated.
- A component that needs a menu, popover or combobox reopens the Radix question for that component only.
- A change to this baseline needs evidence (test, measurement or requirement) and a new ADR.

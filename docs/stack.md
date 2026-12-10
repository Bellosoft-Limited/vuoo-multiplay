# Stack

Implementation standards for each technology in the baseline, so the code stays consistent, secure and testable.
The rule for every standard: **solve a problem we already have**. Tools that only solve future problems are listed
in "Do not adopt now" and enter only with evidence and an ADR.

## 1. Versions

- **TypeScript 6.0**, not 7.x: typescript-eslint (type-aware lint, §4) does not yet support TypeScript 7.
- Node.js pinned in `.nvmrc` and `engines`; pnpm pinned in `packageManager`.
- **Quarantine for new versions:** pnpm refuses versions published less than one day ago (`minimumReleaseAge`); pin
  the previous version instead of opening an exception.
- **Install scripts** only for dependencies listed in `allowBuilds` (`pnpm-workspace.yaml`).

## 2. Monorepo

**Adopt**

- pnpm workspaces, with no additional build orchestrator.
- Internal packages referenced as `workspace:*`, named `@vuoo/<package>`.
- Root scripts: `dev`, `build`, `lint`, `typecheck`, `test`, `test:e2e`.
- Internal packages consumed from the TypeScript source, with no build step of their own. On the server, `tsx` in
  development and a single esbuild bundle for production (the image does not need `node_modules`).

**Dependency rules between packages**

```text
domain            ← does not depend on any internal package
contracts         ← domain (types only, if necessary)
multiplayer-core  ← domain, contracts
i18n              ← contracts (no React, DOM or transport)
experience-sdk    ← contracts, i18n (the client builds `context.t`, ADR-0011)
realtime-client   ← contracts (no React and no ws; used by the web apps)
apps/server       ← all of the above + Fastify + ws + database
apps/web, display ← contracts, ui, realtime-client, experience-sdk (client) and the UI entrypoints of experiences/* (ADR-0009)
experiences/*     ← experience-sdk, i18n; UIs use the `mount` contract in plain DOM, with no React or ui (ADR-0009)
```

- `apps/server` imports only the `server` entrypoint of each experience; the web apps import only `display`,
  `controller` or `editors` (ADR-0017), always through dynamic `import()` from the app's registry (ADR-0009).
- `domain`, `multiplayer-core` and `experience-sdk` do not import Fastify, `ws`, a database driver, React or
  transport-specific Node.js APIs.
- The rule is verified by lint (`no-restricted-imports`), not by convention. Full ring table:
  [architecture.md](architecture.md) §18.

**Do not adopt now:** Turborepo/Nx, publishing packages to a registry, independent versioning per package.

## 3. TypeScript

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: false`.
- ESM across the repository (`"type": "module"`, `NodeNext` on the server and `Bundler` in the Vite apps).
- One `tsconfig.base.json` at the root; each package extends it and adjusts only what is necessary.
- Explicit `any` is forbidden; use `unknown` and validate. Exceptions are commented.
- Payload types derived from the Zod schemas (`z.infer`), never duplicated by hand.
- Branded types for IDs where confusion is likely (`RoomId`, `RoomSessionId`, `ParticipantId`).

**Do not adopt now:** project references and incremental builds, code generation from schemas.

## 4. Lint, formatting and Git

- ESLint (flat config) + typescript-eslint with type-aware rules; Prettier for formatting.
- Mandatory rules: `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`
  and `no-restricted-imports` (§2).
- `scripts/check-source-language.mjs` (English-only) and `scripts/check-i18n.mjs` (catalog completeness) run in
  `pnpm lint`.
- Conventional Commits with the package or app as scope: `feat(server): ...`, `fix(contracts): ...`. Checked by the
  `commit-msg` hook in `.githooks/` (enabled by `pnpm install`) and again in CI.
- Short branches from `develop`, with a PR to `develop`; `main` receives `develop` on releases. Both always green in
  CI. Workflow details in [CONTRIBUTING.md](../CONTRIBUTING.md).

**Do not adopt now:** commitlint, husky, automatic changelog generation.

## 5. Contracts and validation (Zod)

- `packages/contracts` is the single source of HTTP, realtime and SDK schemas.
- One schema per message; discriminated union by `type` for the envelope.
- Input coming from the client uses strict objects (unknown fields rejected —
  [realtime-protocol.md](realtime-protocol.md) §14).
- Validate **only at the edge** (HTTP route, realtime handler, Runtime call). Internal code receives validated types.
- `safeParse` at the edge; failures become stable codes (`INVALID_MESSAGE`, `INVALID_EXPERIENCE_COMMAND`); the raw
  Zod message is never returned to the client.
- Contract tests carry valid and invalid examples ([testing.md](testing.md) §6.1).
- Environment variables validated with Zod at startup; the process does not start with invalid configuration.

## 6. Backend (Node.js)

### 6.1. Process and layers

A single Node.js process serves HTTP (REST, Fastify), WebSocket (`ws`) and the built web apps. Server layout and
layer rules: [architecture.md](architecture.md) §19.1.

- Routes and realtime handlers contain no business rule: they validate the input, call a use case and translate the
  result.
- Use cases are plain functions that receive their dependencies as parameters; composition is done by hand in
  `composition.ts`.
- Domain errors are typed values with a stable code ([realtime-protocol.md](realtime-protocol.md) §9); a single
  translator converts them to HTTP or realtime messages.
- `async`/`await` throughout; no floating promise (lint).

### 6.2. HTTP

- Fastify for the REST routes, with its native pino logger (§14).
- Input validated with the Zod schemas of `contracts` through an explicit `safeParse` in the route; no parallel JSON
  schemas by hand.
- Versioned routes under `/api/v1`.
- Error responses with the protocol code format: `{ "code": "...", "message": "..." }`.
- User session in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie (ADR-0005).

**Do not adopt now:** dependency injection container, CQRS, event sourcing, event bus, GraphQL, tRPC, generated
OpenAPI.

## 7. Realtime Core (`ws`)

The core is implemented by the application, in two parts:

| Part | Location | Responsibility | Knows `ws`? |
|---|---|---|---|
| Gateway | `apps/server/src/realtime` | HTTP upgrade, authentication, heartbeat, limits, JSON serialization, sending | Yes |
| LiveRoom | `packages/multiplayer-core` | Live state of a `RoomSession`: presence, sequence, snapshot, forwarding to the Runtime | No — receives an `Outbox` interface |

**Rules**

- `ws` server attached to the Fastify HTTP server at `/realtime`, handling the `upgrade` event directly (ADR-0002).
- **One `LiveRoom` per `RoomSession`**, in a `Map<RoomSessionId, LiveRoom>`. Restarting the room discards the
  LiveRoom and creates another ([domain-model.md](domain-model.md) §3.3).
- Authentication through the first message `connection.authenticate`
  ([realtime-protocol.md](realtime-protocol.md) §6.1). Before it, the gateway accepts only that message; after the
  deadline, it closes the connection. Client type, room and session are resolved by the server from the credential.
- Each authenticated connection is bound to exactly one LiveRoom; messages never choose the target room.
- Heartbeat through native ping/pong; a connection without pong within the interval is closed and the participant
  becomes DISCONNECTED.
- Reconnection: when the connection is lost, the LiveRoom schedules the participant's expiry for the configured
  window (60 s, ADR-0002); a new authenticated connection with the same credential cancels it and receives a snapshot.
- `maxPayload` (16 KB, ADR-0002) and an in-memory token-bucket rate limit per connection, both in the gateway.
- Commands of a LiveRoom are processed in series through one chained promise per room.
- Broadcast serializes the envelope once and sends the same buffer to all recipients of the room; snapshots and
  events are filtered by client type when necessary.
- `bufferedAmount` is checked before sending; a persistently slow client is disconnected.
- Graceful shutdown: on `SIGTERM`, stop accepting connections, send `room.closed`/close with an appropriate code and
  only then terminate the process.

**Do not adopt now:** Colyseus or another multiplayer framework, Socket.IO, binary encoding (MessagePack/Protobuf),
`permessage-deflate`, Redis pub/sub, multiple processes, sticky sessions.

## 8. Experience Runtime

- Experiences are internal TypeScript modules registered in code (a `key → factory` map), not loaded from disk.
- Core of the Runtime in `@vuoo/experience-sdk/runtime` (ADR-0007): `loadExperience` resolves the experience, validates
  the configuration and creates an `ExperienceRuntimeInstance`; the instance applies the lifecycle state machine
  ([domain-model.md](domain-model.md) §8), serializes all calls in its own queue and refuses invalid order with
  `INVALID_STATE_TRANSITION`. The binding with the LiveRoom lives in `apps/server/src/runtime`.
- Commands (ADR-0007): the definition declares `commands` (type → roles and Zod payload schema); the Runtime checks
  namespace, type, role and schema before calling the experience, deduplicates by actor and `commandId` and
  delivers the normalized payload.
- Events and state (ADR-0007): the definition declares `events`; `emit` checks namespace, type and schema, and
  `updateState`/`updateParticipantState` copy the state as JSON with a `stateVersion` per instance. The LiveRoom
  assigns `eventId` and `sequence` and sends private state only to its owner. Experiences do not import
  `@vuoo/experience-sdk/runtime` (lint).
- Snapshot state and instance per session (ADR-0007): the instance keeps the last public state and each participant's
  private state; `createExperienceSessions` (`apps/server/src/runtime/sessions.ts`) keeps one instance per
  `RoomSession`.
- Capabilities (ADR-0007): the registry checks at startup that the platform offers what each manifest declares.
- Timeouts: 2 s per command and 5 s per lifecycle call (ADR-0007). Experience state only in memory.
- Every call to the experience is wrapped in `try/catch` and a timeout; a failure takes the instance to STOPPED
  without bringing down the LiveRoom (ADR-0007). An exceeded deadline answers `EXPERIENCE_TIMEOUT`; whatever the
  experience publishes after the failure is discarded.
- The context given to the experience exposes only the functions of [experience-sdk.md](experience-sdk.md) §7; never
  the LiveRoom, connections or repositories.
- `runExperienceConformance(definition, options)` in `experience-sdk/testing` runs QA-S01…S10 for every game
  (ADR-0007).

**Do not adopt now:** worker threads, isolated processes, dynamic package loading, marketplace.

## 9. PostgreSQL and data access

- Drizzle ORM + drizzle-kit, with versioned SQL migrations in the repository (ADR-0010).
- Repositories in `apps/server/src/persistence`; the rest of the code does not import the database client.
- UUID v7 identifiers generated on the server (ADR-0006).
- `timestamptz` for all dates, stored in UTC.
- States as `text` with `CHECK` instead of PostgreSQL `ENUM` types.
- Constraints of [domain-model.md](domain-model.md) §11 implemented in the database, including a partial unique
  index for one active session per room.
- Transactions for composite operations (open, close and restart a room).
- Forward-only migrations; each migration tested on a clean database in CI.
- High-entropy tokens (≥ 32 random bytes, base64url) stored as a SHA-256 hash. Passwords with Argon2id through the
  native `crypto.argon2` of Node.js 24, OWASP minimum parameters (19 MiB, 2 iterations, parallelism 1), recorded in
  PHC format.

**Do not adopt now:** read replicas, partitioning, generic soft delete, query cache.

## 10. Frontends (React + Vite)

### 10.1. Structure

- Two Vite apps:
  - `apps/web`: sign-in, game menu, game pages, room creation and settings, the creator's screen and the player's
    phone (`src/player`). React Router.
  - `apps/display`: the big screen, a single screen with states (pairing, connection, room).
- Public variables only with the `VITE_` prefix; no secret in the bundle.

### 10.2. State

- **Realtime:** `packages/realtime-client` provides `createRealtimeConnection` (automatic reconnection with
  exponential backoff and jitter from 0.5 s to 10 s, ADR-0002), `resume()` (immediate reconnection when returning from
  the background or the network), `createSequenceGuard` (sequence rule of
  [realtime-protocol.md](realtime-protocol.md) §11) and `realtimeUrl` (WebSocket on the same origin). Each app has
  its own session object (`createDisplaySession`, `createControllerSession`, `createAdminSession`).
- **Experience interface (ADR-0009):** `createExperienceClient` (`@vuoo/experience-sdk/client`) receives the messages
  of the connection and builds the `mount` context; the `ExperienceView` component of each app loads the entrypoint
  through the `src/experiences.ts` registry and remounts when the session changes experience.
- **Display:** paired with a one-time code typed on the screen; the credential stays only in memory.
  `createDisplaySession` keeps the room name, state and limit and the connection status. The WebSocket goes through
  the same origin (`/realtime`). The root scales with the screen width (`clamp(16px, 1.25vw, 48px)`).
- **REST in the web app:** typed `fetch` wrapper with the schemas of `contracts` (`apps/web/src/api.ts`). The web
  app is served from the same origin as the API (session cookie): Vite forwards `/api` and `/realtime` to the server
  in development (`VUOO_API_URL`), and the server serves the built apps in production.
- **Creator connection:** `createAdminSession` connects the realtime client to `createExperienceClient` with role
  `host` (ADR-0008). The creator credential is single-use (ADR-0004), so each connection requests another through
  `POST .../realtime-credential`.
- **Room creation form:** the experience's `configurationSchema` arrives as JSON Schema and the form is built from
  it; a field that names an editor (`x-vuoo-editor`) mounts the game's editor from `experienceConfigEditors`, with
  the generic input as fallback (ADR-0017, ADR-0021). The server keeps validating. QR Codes are SVG generated in the browser with `qrcode-generator`, only from the
  join URL.
- Local state is always replaceable by the server snapshot; no component computes results or scores with authority.

**Do not adopt now:** Redux, Zustand, TanStack Query, SSR/Next.js, PWA/service worker.

### 10.3. Requirements per screen

| Screen | Requirements |
|---|---|
| Web app | Forms validated with the schemas of `contracts`; confirmation before closing or restarting a room |
| Display | 16:9 layout readable from a distance; no hover-dependent interaction; silent automatic reconnection with a discreet warning |
| Phone | Mobile-first; small bundle; generous touch areas; full-screen game; participant credential in the tab's `sessionStorage` (ADR-0004); a "Reconnecting…" band and `resume()` on `visibilitychange`, `pageshow` and `online` |

## 11. UI (Tailwind CSS + shadcn/ui)

- Tailwind configured once in `packages/ui`, with color, spacing and typography tokens in CSS variables.
- shadcn/ui-pattern components (ADR-0001) with `clsx`, `tailwind-merge` and `class-variance-authority`, without Radix;
  native `<label>` and `<dialog>`. Added only when used. React is a peer of `packages/ui`.
- Visual components make no network calls and do not know the protocol.
- Basic accessibility: adequate contrast, visible focus, labels on controls.

**Do not adopt now:** Storybook, per-client theme system, animation library.

## 12. Tests (Vitest + Playwright)

- Vitest with a *projects* configuration at the root, one project per package.
- Tests next to the code (`*.test.ts`); E2E in `apps/e2e`.
- Integration uses PostgreSQL (`pnpm db:up` locally, a service container in CI) when `DATABASE_URL` is set.
- Realtime tests start the server in process on a random port and simulate the Display, phones and creator with
  `ws` clients (`apps/server/src/realtime/test-support.ts`).
- The LiveRoom is tested without network, with a fake `Outbox` that records the messages sent.
- UI tests run in Node with `react-dom/server` (ADR-0001). When behaviour depends on React effects or the DOM, the
  test file uses `// @vitest-environment happy-dom` (ADR-0001).
- E2E: `pnpm test:e2e` runs `apps/e2e` (`*.e2e.ts`) against the in-memory server of
  `apps/server/scripts/e2e-server.ts` and the Vite apps on their own ports (3100, 5273, 5274, 5275), without
  colliding with `pnpm dev`. Requires `pnpm exec playwright install chromium`. QR Codes are decoded with `jsqr`.
- Playwright uses several browser contexts in the same test (big screen + N phones) and mobile emulation for phones.
- No fixed `sleep` in tests: wait for events or conditions with a timeout.

**Do not adopt now:** testcontainers, mutation testing, visual snapshot tests.

## 13. Docker and environments

- Multi-stage `infrastructure/docker/server.Dockerfile`: install with `--frozen-lockfile`, build, lean final image
  running as a non-root user.
- One image (ADR-0013): the server bundle plus the Vite apps compiled to static files, served by the server
  (`apps/server/src/http/static-mounts.ts`); migrations run in the entrypoint before the server.
- nginx in front (`deploy/v-multiplay.nginx.conf`, TLS by certbot) forwards everything to the server, with
  WebSocket upgrade on `/realtime`.
- `compose.yaml` (server) with `compose.local.yaml` (PostgreSQL, nginx, local build; `pnpm prod:local`) and
  `compose.production.yaml` (image from GHCR, host environment file).
- `HEALTHCHECK` on `/api/health`.
- Configuration only through environment variables; `.env*.example` versioned, real env files ignored.

**Do not adopt now:** Kubernetes, multi-host orchestration, full infrastructure as code.

## 14. Observability

- Structured JSON logs with pino, with `redact` for tokens, cookies, authorization headers and personal fields.
- Every room log includes `roomId`, `roomSessionId` and, when available, `participantId` and `correlationId`.
- `/api/health` checks the process and the database connection.

**Do not adopt now:** metrics endpoint, distributed tracing (OpenTelemetry), paid APM, own log aggregator.

## 15. Security — checklist per PR

- [ ] Input validated by schema at the edge.
- [ ] Authorization verified on the server for the client type and the room/session.
- [ ] No ID coming from the client used as proof of access.
- [ ] No token in URL, log or error response.
- [ ] Secrets only in environment variables.
- [ ] Participant data limited to what the recipient needs.
- [ ] New dependencies justified and audited (`pnpm audit` in CI).

## 16. Not adopted

| Item | Reassess when |
|---|---|
| Turborepo / Nx | Build or CI become measurably slow |
| DI container, CQRS, event sourcing | Never by default; only with a concrete requirement |
| Redis, queues and multiple instances | Load tests show the limit of one process |
| Microservices | Never by default |
| Binary encoding / message compression | Measurement shows bandwidth or latency as a bottleneck |
| Process isolation of experiences | Before accepting third-party code |
| Redux / Zustand / TanStack Query | Client state becomes hard to maintain with simple hooks |
| Storybook | More than one person working on the UI continuously |
| OpenTelemetry | More than one service in production |
| Kubernetes | Proven need for horizontal scaling |
| Third-party i18n frameworks | The own `@vuoo/i18n` no longer covers a concrete need |

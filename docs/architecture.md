# Architecture

How the platform is built: components, flows, isolation, persistence, security and the code rules that keep the
layers apart. Product scope is in [product.md](product.md); implementation patterns per technology are in
[stack.md](stack.md); the reasons behind each choice are in the [ADRs](adr/).

## 1. Objective

One server hosts the multiplayer games. A signed-in user picks a game and creates a room, players join from their
phones through a QR Code or link, and a big screen shows the game in real time. Games are plug-in experiences built
on the Experience SDK; the core knows nothing about any game.

## 2. Architectural principles

1. **Authoritative server:** the server validates commands and controls the shared state.
2. **Isolation per room:** participants and events of one room cannot affect another.
3. **Decoupled interfaces:** the web app, the Display and the game UIs are distinct clients of the backend.
4. **Pluggable experiences:** the core does not know the specific rules of games.
5. **Explicit contracts:** communication between components is defined by Zod schemas and versioned messages.
6. **Operational simplicity:** no distributed infrastructure before a proven need exists.
7. **Privacy by default:** collect only the data needed to run the game.

## 3. Logical view

```mermaid
flowchart TB
    Web[Web app<br/>sign-in, menu, room settings, player]
    Display[Display<br/>big screen]

    API[HTTP API]
    Realtime[Realtime Gateway / LiveRoom]
    Core[Multiplayer Core]
    Runtime[Experience Runtime]
    Games[Experiences]
    DB[(PostgreSQL)]

    Web -->|HTTPS + WebSocket| API
    Web -->|WebSocket| Realtime
    Display -->|HTTPS + WebSocket| Realtime
    API --> Core
    Realtime --> Core
    Core --> DB
    Core --> Runtime
    Runtime --> Games
```

### 3.1. Components

| Component | Responsibility |
|---|---|
| Web app (`apps/web`) | Sign-in, game menu, game page with public rooms, room creation and settings, the creator's screen and the player's phone |
| Display (`apps/display`) | Big screen paired with a one-time code; shows the room and the game's `display` view |
| HTTP API | Sign-in, rooms, public catalog, joining, Display pairing, host actions |
| Realtime Gateway | WebSocket connections, credential resolution and routing |
| LiveRoom | Realtime state and isolation of each open room session |
| Multiplayer Core | Common rules for rooms, participants, sessions and lifecycle |
| Experience Runtime | Runs one experience instance per room session through the SDK |
| Experiences (`experiences/*`) | The games: manifest, rules, server implementation and plain-DOM UIs |
| PostgreSQL | Users and their identities, rooms, sessions, participants and operational records |

## 4. Technology stack

| Layer | Choice |
|---|---|
| Language | TypeScript (strict, ESM) |
| Frontend | React + Vite for the apps; plain DOM for experience UIs |
| UI | Tailwind CSS + shadcn/ui |
| Backend | Node.js + Fastify |
| Multiplayer | Own Realtime Core over `ws` (no Colyseus, Socket.IO or other multiplayer framework) |
| Realtime transport | WebSocket |
| HTTP API | REST |
| Database | PostgreSQL + Drizzle |
| Validation | Zod |
| Infrastructure | Docker Compose |

The protocol ([realtime-protocol.md](realtime-protocol.md)) defines envelope, sequence, snapshot and reconnection,
and experience state is generic in the SDK ([experience-sdk.md](experience-sdk.md)); a multiplayer framework with its
own state model would add coupling without a proportional gain. Redis, queues and orchestration are introduced only
when tests or operations justify them ([stack.md](stack.md) §16).

## 5. Code organization

```text
v-multiplay/
├── apps/
│   ├── web/                   # Sign-in, menu, game pages, room settings, creator screen, player phone
│   ├── display/               # Big screen
│   ├── server/                # HTTP API, realtime server, Runtime hosting, persistence
│   └── e2e/                   # Playwright tests
├── packages/
│   ├── domain/                # Entities and state machines
│   ├── contracts/             # Zod schemas: HTTP, realtime, experience manifest
│   ├── multiplayer-core/      # Transport-independent room rules
│   ├── experience-sdk/        # Experience contract, Runtime core, client mount, conformance suite
│   ├── i18n/                  # Locale model, translator, platform catalogs
│   ├── realtime-client/       # Shared WebSocket client with reconnection
│   └── ui/                    # Shared visual components
├── experiences/
│   └── <game>/                # One directory per game
├── infrastructure/docker/     # Image and entrypoint
├── deploy/                    # nginx configuration
├── scripts/                   # Repository checks and smoke test
└── docs/
```

Each experience has a manifest, rules, a server implementation and `controller` (and, unless it has no big screen,
`display`) entrypoints. The game is chosen when the room is created (ADR-0006) and its interfaces are loaded on demand
by the web apps (ADR-0009). Connecting a new game: [experience-sdk.md](experience-sdk.md) §19.

## 6. Main flows

### 6.1. Room creation

1. The user signs in (local account or `api.ciatec.org`) and picks a game from the menu.
2. On the game page the user creates a public or private room through the API.
3. The backend generates a random public code, persists the room and opens its session; the game starts at once
   (an open room is a running game, ADR-0008).
4. The creator lands on the screen the game declares (`presentation.creator`): the big screen with the join QR Code,
   or the phone.
5. The room settings offer the join link and QR Code, Display pairing, visibility, the game's host actions, restart
   and close. When the creator's screen is the big screen, its Game controls also offer the host actions (ADR-0019).
   An action may offer a list of options the game derives from the room's configuration (ADR-0020).

### 6.2. Participant entry

1. The participant reads the QR Code, opens the shared link or picks a public room from the game page.
2. The web app opens the public URL of the room; no account is needed.
3. The backend checks that the room exists and accepts entries.
4. The participant provides a nickname.
5. The backend creates a participant and issues a temporary credential (ADR-0004).
6. The phone establishes a WebSocket connection.
7. The LiveRoom associates the connection with the room and publishes the entry event.
8. The big screen and the other phones receive the update.

### 6.3. Interaction in a game

1. The phone sends a typed command.
2. The server checks session, room, state and role.
3. The Runtime validates the payload against the game's schema and calls the game's rules.
4. The server updates the authoritative state.
5. The server publishes the resulting events and state to the authorized clients of the room.
6. The big screen and the phones update their interfaces.

The client is never the final authority for score, match state or result.

### 6.4. Reconnection

1. The client loses the connection.
2. The server marks the participant as temporarily disconnected.
3. The client reconnects with the still-valid credential.
4. The server validates the credential and reassociates the connection.
5. The server sends the current snapshot of the room.
6. The client resumes according to the current state.

Tolerance window, credential validity and expiry are in [domain-model.md](domain-model.md) and
[realtime-protocol.md](realtime-protocol.md).

## 7. Separation between HTTP and realtime

**HTTP REST** is used for:

- Sign-in and sign-out.
- Creating, listing and querying rooms, and changing a room's visibility.
- The public catalog: the listed experiences and the public rooms of one of them, without a session
  ([realtime-protocol.md](realtime-protocol.md) §6.5).
- Restarting and closing rooms, host actions and Display pairing.
- Joining a room and obtaining realtime credentials.

**WebSocket** is used for:

- Presence of participants, connection and disconnection events.
- Commands sent by the phones.
- Changes in the state of the experience.
- Synchronization and state recovery.

The same responsibility is never duplicated in both channels. HTTP manages operations and resources; realtime
distributes live interactions and state.

## 8. Isolation model

Each room is an independent logical context.

- Every connection is associated with a single room, resolved by the server from the credential.
- Every message is validated against the room of the authenticated session.
- The client cannot choose the internal identifier of another room.
- The LiveRoom distributes messages only to the authorized members of that room.
- Room operations verify that the signed-in user owns the room (ADR-0003); the operator flag does not widen it. The
  public room list is the one read of rooms without an owner filter besides the expiry process: it is limited to
  `visibility = 'public'` and selects no owner column.
- Automated tests try to access and alter other rooms.

The public code of the room never works as a credential.

## 9. Persistence and in-memory state

### PostgreSQL

- Users, their provider identities (`local`, `ciatec`) and the `local` credentials; for `ciatec`, only the provider
  subject, never the e-mail or a provider token (ADR-0005).
- Rooms and their configuration.
- Room sessions and lifecycle dates.
- Participants while they are in the room, with credentials stored as hashes; a participant's data is deleted as
  soon as they leave (ADR-0012).
- Minimal operational records for diagnosis.

### Realtime state

Kept in memory in the LiveRoom:

- Active connections and presence.
- Live state of the room.
- Current state of the experience instance.
- Transient interaction data.

High-frequency events are not persisted.

## 10. Security and privacy

- HTTPS and WSS in production.
- User sessions are never shared with participants. Every sign-in provider ends in the same server session
  (`HttpOnly` cookie, token stored as a SHA-256 hash, 12 h; ADR-0005), and the browser learns only the user id,
  display name and operator flag. The `ciatec` provider is relayed by the server to `api.ciatec.org`
  (`CIATEC_API_URL`; [realtime-protocol.md](realtime-protocol.md) §6.3): the password and the CIATEC tokens stay in
  memory during the request, and the CIATEC refresh token is revoked at once.
- Temporary participant credentials, scoped to the room and the session.
- Validation of all messages on the server.
- Rate limiting per connection, per join and per sign-in.
- Payload size limits.
- Protection against room enumeration. The public catalog (ADR-0006) exposes only public rooms with an active
  session, with no owner, room id or nickname, and is rate limited per IP; a private room is never listed. Room
  creation is limited per user ([domain-model.md](domain-model.md) §3.2), under a per-user lock so concurrent
  requests cannot pass the limit together.
- Secrets outside the repository.
- Logs without tokens, credentials or personal data.
- Minimal data collection, compatible with LGPD.

## 11. Capacity

- Default limit of 100 participants per room (ADR-0006), proven by the capacity tests
  ([testing.md](testing.md), ADR-0015).
- More than one active room at the same time, with no leakage of messages between rooms.
- Reconnection after a temporary interruption.

## 12. Deployment and environments

- **Development:** `pnpm dev` with a PostgreSQL container.
- **Local production topology:** `pnpm prod:local`.
- **Production:** `multiplay-game.ciatec.org` with paths (ADR-0013).

One Docker image holds the server and the built apps, and local and production share the topology
nginx → image → PostgreSQL (ADR-0013). Configuration comes from environment variables, migrations are versioned and
applied at start, and the server exposes health checks and structured logs. Environments, deploy workflow and host
setup are in [deploy.md](deploy.md).

## 13. Observability

- Structured logs (pino) with redaction of credentials and personal fields.
- Each room and session has correlation identifiers for diagnosis, without exposing credentials.
- Health endpoint and `pnpm smoke <baseUrl>` against a running deployment.

## 17. Invariants — never violate

1. **Server-authoritative.** The client never decides state, score or outcome.
2. **Room isolation.** Every connection belongs to one `RoomSession`, resolved by the server from the credential.
   Client-supplied IDs never grant access.
3. **Game-agnostic core.** Nothing specific to a game enters `domain`, `contracts` (outside the experience
   namespace) or `multiplayer-core`.
4. **Experiences speak only through the SDK.** No database, sockets, LiveRoom or other rooms.
5. **Validation at the edge** with Zod schemas from `packages/contracts`; types derived with `z.infer`.
6. **Secrets and tokens** never in URLs, logs, error responses or the repository. Persisted only as hashes.
7. **Transport-independent domain:** `domain`, `multiplayer-core`, `experience-sdk` and `i18n` do not import `ws`,
   Fastify, database drivers or React.
8. **MCP is not realtime transport.**

## 18. Dependency rings

Dependencies always point inwards. ESLint `no-restricted-imports` enforces the table; a change that needs an
exception is a design problem, not a lint problem.

```text
domain → contracts → multiplayer-core → experience-sdk, i18n → realtime-client, ui → apps/*, experiences/*
```

| Ring | Location | May import |
|---|---|---|
| Entities | `packages/domain` | nothing internal; no framework |
| Contracts | `packages/contracts` | `domain` (types only) |
| Use cases | `packages/multiplayer-core`, `apps/server/src/application`, `experiences/*/src/rules` | `domain`, `contracts` |
| SDK | `packages/experience-sdk`, `packages/i18n` | `contracts`; `experience-sdk` also `i18n` (ADR-0011) |
| Client libs | `packages/realtime-client`, `packages/ui` | `contracts`, `i18n` |
| Adapters | `apps/server/src/{http,realtime,persistence,runtime,security,identity}` | everything above + Fastify, `ws`, Drizzle |
| Adapters | `apps/{web,display}/src`, `experiences/*/src/{server,ui}` | SDK, `i18n`, `ui`, `realtime-client`; experiences only `@vuoo/experience-sdk` and `@vuoo/i18n` |

`domain`, `multiplayer-core`, `experience-sdk` and `i18n` never import `ws`, `fastify`, `pg`, `drizzle-orm`, `react`
or `node:*` transport APIs.

## 19. Use cases and adapters

- A use case is a plain function: it receives its dependencies as explicit parameters (repository interfaces,
  clock, random source) and returns a result or a typed error. No DI container, no service locator, no module-level
  singletons holding state.
- Routes (`http/`), realtime handlers (`realtime/`) and repositories (`persistence/`) are thin: parse with the
  contract schema, call the use case, map the result to a response. No business rule in them.
- The same applies to experiences: `rules/` is pure and shared with the UI as a library; `server/` adapts the
  Runtime to the rules; `ui/` renders state and sends commands.
- No business rule in a React component or a `mount()` function.

### 19.1. Server layout

Layering inside `apps/server/src`:

| Folder | Role | Rule |
|---|---|---|
| `application/` | Use cases | Pure orchestration over repository interfaces, clock and random source; no Fastify, `ws` or Drizzle imports |
| `http/` | HTTP adapters | Parse with `contracts` schemas, call a use case, map to status + body; errors through `http/errors.ts` |
| `realtime/` | Realtime adapters | Resolve the connection's credential and room, parse the envelope, dispatch; never trust IDs in payloads |
| `persistence/` | Repositories | Only place that imports `drizzle-orm`/`pg`; every query filters by the session scope received from the use case |
| `runtime/` | Experience Runtime hosting | Instance per room session; exceptions contained per room |
| `security/` | Hashing, tokens, rate limiting | Tokens persisted as hashes; constant-time comparison |
| `identity/` | Clients of external identity providers (`api.ciatec.org`) | Implement an `application/` port; native `fetch` with timeout and no redirects; never throw, never log bodies |
| `composition.ts` | Wiring | The only file that instantiates adapters and injects them into use cases |

- Every route and every realtime message type has an authorization check before any side effect.
- Commands with effects are deduplicated by `messageId`/`commandId`.
- Logs use the structured logger with `redact` for credentials, nicknames and any new personal field. Personal data
  about players never goes into a log line or error response; refer to a participant by its ID.
- Database integration tests run only when `DATABASE_URL` is set; keep them next to the repository they test.
- Migrations: one per logical change, forward-only, destructive changes in two steps.

## 20. State

- Every outcome (state, score, result, ranking) is computed on the server from validated inputs. The client sends
  intentions (commands), never results.
- Room and session scope comes from the credential resolved by the server, never from a client field.
- Experience state lives only in the instance created by `create()`; nothing module-level, nothing shared between
  rooms.

## 21. Keep it small

- Implement what is needed now; no abstraction for future use.
- No new dependency without a concrete need; check [stack.md](stack.md) §16 first.
- Prefer a parameter over a copy; prefer a pure function over a class with state.
- A change that needs something from the "not in the MVP" list starts with an ADR.

## 22. Documentation is part of the change

The docs describe the current state. A change to protocol, domain, SDK, catalog or localization behaviour updates
the governing doc ([realtime-protocol.md](realtime-protocol.md), [domain-model.md](domain-model.md),
[experience-sdk.md](experience-sdk.md), [localization.md](localization.md)) in the same PR. A change to the
baseline records an ADR.

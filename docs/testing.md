# Testing

How the platform is verified: test levels, the mandatory suites (`QA-*` ids referenced from the tests), capacity
tests and quality gates.

## 1. Objective

Every behaviour of the platform and of each game is covered by automated tests run locally and in CI. The `QA-*`
ids below name the suites; tests cite them so a reader can go from a requirement to its proof and back.

## 2. Principles

1. The server is tested as the authority: no test depends on the client "behaving well".
2. Isolation between rooms and authorization are tested with active violation attempts.
3. Contracts (protocol and SDK) are tested with schemas and valid and invalid examples.
4. Capacity is only declared on the basis of recorded measurements.
5. Automated tests run in CI; tests on a real network are complementary.
6. Test data never uses real personal data.

### 2.1. While developing

Run only the tests for what you changed (`pnpm vitest run <path>`, or one Playwright spec). Run the full suite —
`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:e2e` — before opening a PR.

## 3. Test levels

| Level | Tool | Scope | Executed in |
|---|---|---|---|
| Unit | Vitest | Domain, state machines, validations, game rules, utilities | CI on every PR |
| Integration | Vitest + PostgreSQL | HTTP API, persistence, migrations, Runtime (database tests run when `DATABASE_URL` is set) | CI on every PR |
| Protocol contract | Vitest + Zod schemas | Envelopes, messages, errors and versions ([realtime-protocol.md](realtime-protocol.md)) | CI on every PR |
| SDK conformance | Vitest | Lifecycle and rules of [experience-sdk.md](experience-sdk.md) §15, for every game | CI on every PR |
| Multi-client realtime | Vitest + real WebSocket clients | Presence, sequence, snapshot, reconnection, isolation | CI on every PR |
| Component | Vitest + happy-dom | Experience UIs and app screens | CI on every PR |
| End-to-end | Playwright, both locales | Web app, Display and phone flows in the browser | Locally, before a PR |
| Capacity | Node.js script with `ws` clients | Participants per room, concurrent rooms | On demand, never in production in use |
| Real network | Manual | Event Wi-Fi and mobile networks | Before each use at an event |

## 4. Environments

| Environment | Use |
|---|---|
| Local | Unit, integration and E2E during development (`pnpm db:up` for PostgreSQL) |
| CI | Mandatory automated suites (GitHub Actions) |
| Local production topology | `pnpm prod:local` for checks of the image and nginx |
| Production | `pnpm smoke <baseUrl>` after deploy |

## 6. Mandatory suites

### 6.1. Realtime protocol conformance

Origin: [realtime-protocol.md](realtime-protocol.md) §17.

| ID | Verification | Where |
|---|---|---|
| QA-P01 | Authentication of Display, phone and creator connections with distinct permissions | `realtime-auth.test.ts`, `gateway.test.ts` |
| QA-P02 | Entry and exit of participants, drop and return within the window, expiry at its end | `participant-realtime.test.ts`, `gateway.test.ts` |
| QA-P03 | Event distribution only within the correct room | `gateway.test.ts` |
| QA-P04 | Rejection of unauthorized commands | `gateway.test.ts` |
| QA-P05 | Rejection of invalid messages and incompatible versions | `contract.test.ts`, `gateway.test.ts` |
| QA-P06 | ACK and correlated errors | `gateway.test.ts`, `live-room.test.ts` |
| QA-P07 | Detection of duplicate messages | `gateway.test.ts`, `live-room.test.ts` |
| QA-P08 | Event ordering | `gateway.test.ts` |
| QA-P09 | Initial snapshot and recovery after gaps | `gateway.test.ts` |
| QA-P10 | Reconnection with a valid session, including a LiveRoom recreated after a server restart | `participant-realtime.test.ts`, `gateway.test.ts` |
| QA-P11 | Expiration and revocation of credentials | Not yet covered |
| QA-P12 | Load per room | §7 |
| QA-P13 | Multiple simultaneous rooms | §7 |
| QA-P14 | Latency on Wi-Fi and mobile networks | §8 |

### 6.2. Experience SDK conformance

Origin: [experience-sdk.md](experience-sdk.md) §15. Every game passes this suite through
`runExperienceConformance(factory, { validCommands, invalidCommands })`, with one valid example per declared command
and a `host` example for every command that allows the host.

| ID | Verification |
|---|---|
| QA-S01 | Validation of the manifest and configuration |
| QA-S02 | Correct lifecycle order; invalid order refused with `INVALID_STATE_TRANSITION` |
| QA-S03 | Rejection of invalid or unauthorized commands, without calling the experience |
| QA-S04 | Deduplication of repeated commands by `commandId` |
| QA-S05 | Published events are declared, in the namespace and pass their schema |
| QA-S06 | Consistent state update: JSON copy, increasing `stateVersion`, current state in the snapshot |
| QA-S07 | Isolation between rooms and instances |
| QA-S08 | Entry, exit and reconnection of participants, with 30 simultaneous participants sending commands |
| QA-S09 | Handling of timeout, exceptions and shutdown; the other rooms continue |
| QA-S10 | Compatibility with the declared SDK version |

A game with configuration editors ([experience-sdk.md](experience-sdk.md) §11.1) also checks that
`missingConfigEditors(definition, module)` is empty: every editor its schema names is exported by `./editors`.

### 6.3. Isolation and authorization

Origin: [architecture.md](architecture.md) §8.

| ID | Verification | Where |
|---|---|---|
| QA-I01 | A phone of room A tries to send a command to room B | `gateway.test.ts` |
| QA-I02 | A Display of room A tries to receive events from room B | `gateway.test.ts` |
| QA-I03 | A client sends a foreign `room_id` or `participant_id` in the payload | `gateway.test.ts`, `realtime-auth.test.ts` |
| QA-I04 | A credential of a closed or restarted session is reused | `gateway.test.ts`, `realtime-auth.test.ts` |
| QA-I05 | A Display tries to execute a participant or host command | `gateway.test.ts` |
| QA-I06 | A user tries to operate a room they do not own (`404`) | HTTP route tests |
| QA-I07 | An exception in the experience of one room does not affect other rooms | `sessions.test.ts`, `runtime.test.ts`, `live-room.test.ts` |
| QA-I08 | An experience tries to access the database, sockets or the state of another room | Enforced by lint boundaries; no runtime test |

An infinite synchronous loop inside an experience is not contained in the same process (ADR-0007).

### 6.4. Security and privacy

Origin: [architecture.md](architecture.md) §10; [realtime-protocol.md](realtime-protocol.md) §15.

| ID | Verification | Where |
|---|---|---|
| QA-X01 | Tokens do not appear in URLs, logs or error messages | `gateway.test.ts` (partial) |
| QA-X02 | Rate limit per connection and participant | `gateway.test.ts` |
| QA-X03 | Payload size limit and upgrade origin check | `gateway.test.ts` |
| QA-X04 | Protection against enumeration of public codes | Not yet covered |
| QA-X05 | Limit of authentication attempts (sign-in per IP and e-mail, realtime per IP) | `gateway.test.ts`, sign-in tests |
| QA-X06 | Errors do not expose stack traces or internal data | Not yet covered |
| QA-X07 | A snapshot contains only what its audience may know | `snapshot.test.ts`, `participant-realtime.test.ts` |
| QA-X08 | Passwords and tokens persisted only as hashes | Not yet covered as a dedicated suite |
| QA-X09 | A participant's data is deleted when they leave, expire or the session ends; they vanish from every game's public state | `participant-store.test.ts`, `participant-realtime.test.ts`, `live-room.test.ts`, conformance |

### 6.5. State machines

Origin: [domain-model.md](domain-model.md). Each machine has tests for all valid transitions and at least one
invalid transition per state.

| ID | Machine | Where |
|---|---|---|
| QA-M01 | Room | `room.test.ts` |
| QA-M02 | Room session | `room.test.ts` |
| QA-M03 | Participant (leaving and expiring delete) | `participant.test.ts` |
| QA-M04 | Experience lifecycle | `runtime.test.ts` |

### 6.6. End-to-end

Playwright specs in `apps/e2e/tests`, run in both locales.

| ID | Flow | Spec |
|---|---|---|
| QA-E01 | Sign-in, menu, room creation and the creator's big screen | `front-door.e2e.ts` |
| QA-E02 | Room settings: join link, QR Code, visibility, restart and close | `admin-rooms.e2e.ts` |
| QA-E03 | Phone on a mobile profile: join from the QR Code, refusals, repeated nickname, reload resuming the participant, drop and return, end of the room | `controller.e2e.ts` |
| QA-E04 | Display: pairing code, room, state and participants in real time, closing, layouts at 1280, 1920 and 3840 px | `display.e2e.ts` |
| QA-E05 | Each game end to end: creator screen, two phones joining by the QR Code, a host action | `typeshot.e2e.ts`, `stackles.e2e.ts`, `superautorama.e2e.ts`, `bandeja.e2e.ts`, `firewater.e2e.ts` |

## 7. Capacity tests

### 7.1. Scenarios

| ID | Scenario | Participants per room | Rooms |
|---|---|---|---|
| QA-C01 | Baseline | 30 | 1 |
| QA-C02 | Intermediate | 50 | 1 |
| QA-C03 | Room limit | 100 | 1 |
| QA-C04 | Concurrent rooms | 30 | 5 |
| QA-C05 | Mass simultaneous entry | 30 | 1 |
| QA-C06 | Mass drop and reconnection | 30 | 1 |
| QA-C07 | Game mix: each listed game at its declared `players.max` and command rate | per game | 1 per game |

Tool: our own Node.js script with `ws` clients (ADR-0015). Base probe:
`pnpm --filter @vuoo/server realtime:probe` measures authentication → `connection.accepted`, entry →
`room.participant.joined` on the Display and the round trip of `room.snapshot.request`.

### 7.2. Collected metrics

- Latency between a phone command and the update on the Display (p50, p95, p99), measured on one process clock.
- Rate of messages received, rejected and distributed.
- Server CPU and memory usage.
- Active connections, disconnections and reconnections.
- Errors by type.
- Messages delivered to wrong rooms (must be zero).

### 7.3. Approval thresholds

| Metric | Threshold |
|---|---|
| Messages between rooms | 0 |

Latency, error-rate and reconnection thresholds are set from recorded runs; until then results are recorded
without declaring approval.

### 7.4. Result log

Record each run here. The declared capacity of the platform is the highest approved load recorded.

| Date | Scenario | Commit | Infrastructure | p95 | CPU / memory | Errors | Result | Notes |
|---|---|---|---|---|---|---|---|---|

Never run against a production deployment in use; create rooms and credentials through the real API, not by
inserting into the database.

## 8. Real network tests

| ID | Condition |
|---|---|
| QA-R01 | Shared Wi-Fi in an event environment |
| QA-R02 | Mobile networks (4G/5G) |
| QA-R03 | Network switch during the session (Wi-Fi ↔ mobile) |
| QA-R04 | Screen lock and return to the browser |

The results guide the values of heartbeat, timeout and reconnection window
([realtime-protocol.md](realtime-protocol.md) §12 and §13).

## 9. Quality gates

### 9.1. Pull request

- CI green: commit messages, lint (ESLint, Prettier, language and i18n checks), typecheck, migrations on a clean
  database, tests, build, dependency audit and the server image.
- `pnpm test:e2e` passing locally.
- New tests for new or changed behaviour.
- A contract change comes with valid and invalid examples.

### 9.3. Release for use at an event

- Capacity scenario for the expected load run and recorded (§7.4).
- Real-network tests (§8) run on site or in an equivalent condition.
- Smoke test of the deployment passing.

## 10. Defect severity

| Severity | Definition | Example |
|---|---|---|
| Critical | Isolation breach, data leak or room unavailability | Event from one room delivered to another |
| High | Main flow blocked | Participant cannot join |
| Medium | Degraded functionality with a workaround | Reconnection requires reloading the page |
| Low | Visual or text problem | Misalignment on the Display |

Critical defects block any release.

## 11. Test data

- Nicknames and participants generated synthetically.
- No real personal data in fixtures, test logs or load reports.
- Integration tests create their own data and do not depend on each other.

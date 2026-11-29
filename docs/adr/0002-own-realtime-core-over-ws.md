# 0002 — Own realtime core over `ws`

Status: Accepted
Date: 2026-11-29

## Context

Games need rooms, presence, reconnection, ordered events and snapshots. The protocol
(`docs/realtime-protocol.md`) already specifies the envelope, sequence, snapshot, ACK and reconnection, and game
state is generic in the SDK. A framework with its own room and state model would become a second source of
truth.

## Decision

- An own Realtime Core over `ws`, attached to the Fastify HTTP server through the `upgrade` event at `/realtime`
  (no `@fastify/websocket`, no subprotocol: the version travels in `protocolVersion` of each envelope).
- One in-memory `LiveRoom` per `RoomSession`. The core owns: authentication by the first message
  (`connection.authenticate`, within 5 s), presence, heartbeat, reconnection, sequence, snapshot, broadcast
  restricted to the room, rate and payload limits.
- Sequence: global per `RoomSession`, monotonic from 1. A client sees increasing but not contiguous numbers; a
  message with a lower or equal sequence is discarded and the client requests a snapshot.
- Heartbeat: WebSocket ping every 15 s; no pong in 30 s closes the connection.
- Reconnection window: 60 s. Every reconnection receives a full snapshot.
- Deduplication by `messageId`, per participant or host, retained 60 s and kept across reconnection.
- Limits: 16 KB per message; 10 commands/s per participant with a burst of 20, inherited on reconnection.
- Every command with effect gets `command.ack` or `protocol.error`.
- Snapshot per audience: Display gets room, participants and public game state; a participant gets its own data,
  public and its own private state; the host gets the Display view plus room controls.
- Application close codes are in the 4000–4999 range (`CLOSE_CODES` in `packages/contracts`).
- REST carries administrative operations and credential issuance; WebSocket carries presence, commands, events and
  state. MCP is never a realtime transport.
- `packages/realtime-client` is the only client implementation: credential in the payload, messages parsed with
  the contract, reconnection with backoff `uniform(500 ms, min(10 s, 500 × 2^(n+1)))`, reset on acceptance,
  stop on a non-retryable refusal or final close code, and `resume()` for an immediate retry when a tab returns
  to the foreground or the network comes back.

All values are configurable through environment variables.

## Alternatives considered

- **Colyseus** or another multiplayer framework — own state and room model, coupling without proportional gain.
- **Socket.IO** — adds a protocol layer and fallbacks we do not need.
- **Stateless reconnection on the client deadline** — the server alone decides the window.

## Consequences

- The core is transport code; business rules stay in use cases and do not import `ws`.
- One process holds all live rooms; more than one process would need shared state and a new ADR.
- Integration and load tests (`docs/testing.md`, [0015](0015-capacity-testing.md)) are the proof of capacity.

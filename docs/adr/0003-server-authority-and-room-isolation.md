# 0003 — Server authority and room isolation

Status: Accepted
Date: 2026-11-29

## Context

Many rooms run in the same process, played by anonymous phones whose code anyone can modify. Scores and outcomes
must be trustworthy, and one room must never see or affect another.

## Decision

**Server authority**

- The server computes every state change, score, result and ranking from validated commands. Clients send
  intentions, never results.
- Commands are validated against the room, session, participant, role and the game's schema before they change
  anything.

**Room isolation**

- Every connection belongs to one `RoomSession`, resolved by the server from the credential. A room id, room code
  or participant id sent by a client never grants access.
- Events are published only to the connections of that room and, for private state, only to its owner.
- Persisted queries and changes always carry the room/session context.
- A room belongs to the user who created it. Operations on another user's room answer `404 ROOM_NOT_FOUND`
  without revealing that it exists. Sharing a room between users is out of scope.
- Automated tests try to read data and send commands across rooms.

**Games with client-side simulation** (TypeShot is the reference)

- When a game must render faster than the network, the server draws a seed and a pure rules library derives the
  game from it, so phone and server run the same deterministic simulation. The phone sends input batches with
  timestamps; the server replays them on its own simulation and decides the outcome. The client's score is never
  read.
- Each game bounds what a modified client can gain (tolerance window, maximum input rate, upper bound on score) and
  tests that bound. A bot that plays perfectly is accepted for event games.
- Participant ids may appear in public game payloads (rankings): they grant nothing, and foreign ids in commands
  are refused.

## Alternatives considered

- **Trust the client score** — any player can cheat.
- **Server-only simulation with a thin phone** — one message per keystroke exceeds the rate limit.
- **Shared visibility between hosts** — no use case; violates least privilege.

## Consequences

- Every new game must state how it keeps authority on the server; this is reviewed with the game.
- Isolation is logical, not process-level: one game's infinite synchronous loop would block all rooms
  ([0007](0007-experience-runtime-in-process.md)).

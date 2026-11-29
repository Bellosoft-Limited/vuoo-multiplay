# 0006 — Rooms: lifecycle, visibility and limits

Status: Accepted
Date: 2026-11-29

## Context

At an event the host picks a game, creates a room, shares a QR Code or link and closes the room at the end. Some
rooms are open to anyone signed in; others only to people with the link. The platform must bound how many rooms
each user keeps alive.

## Decision

**Game fixed at creation**

- `Room` stores `experience_key` and `experience_config`, validated by the game's `configurationSchema` at
  creation. Switching game means creating another room. Each `RoomSession` has at most one game instance.

**Lifecycle**

- Room states `DRAFT → OPEN → CLOSED → ARCHIVED`; session states `CREATED → ACTIVE → CLOSING → CLOSED`.
- The web app opens a room right after creating it. Restarting closes the session and starts a new one.
- Closing a room ends it for good: the web app closes and archives it in one action, it disappears from every list
  and its code is released.
- An open session closes automatically after 24 h.

**Visibility**

- `visibility` is `public` or `private`, chosen at creation (the experience page proposes `public`) and changeable
  while the room is live. Private rooms are never listed.
- The experience page lists, for a signed-in user, the open public rooms of that game plus the user's own rooms.
  A list item carries only name, public code, participant count, maximum, locale and whether it can be joined; no
  owner identity and no nicknames. The list is rate limited.

**Identifiers and limits**

- `public_code`: 6 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, unique among non-archived rooms.
- Nickname: 2–20 characters after trimming; compared lowercase without accents; duplicates get a suffix
  (`Ana`, `Ana 2`).
- Seats: the room's `maxParticipants` (default 100) capped by the game's `catalog.players.max`; a full room
  refuses with `ROOM_FULL`.
- Per user: at most 3 rooms in `DRAFT` or `OPEN` (`OPEN_ROOM_LIMIT_REACHED`) and 10 creations per hour.
- Room names (1–100 characters) are visible to other signed-in users in the list.

## Alternatives considered

- **Game chosen per session or switchable live** — complicates players already connected, no use case.
- **Every room listed** / **no list at all** — both needed: public and private rooms.
- **Limit on non-archived rooms** — a closed room kept occupying a place nobody could find how to free.

## Consequences

- One room, one game: simpler state and snapshots.
- Moderation of public room names is out of scope; revisit after real public events.
- Limits are first values, to be revisited with capacity results and event data.

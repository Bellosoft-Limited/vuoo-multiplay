# 0004 — Credentials, sessions and Display pairing

Status: Accepted
Date: 2026-11-29

## Context

Three kinds of clients connect to a room: participants (anonymous phones), the host (the signed-in creator) and
Displays (big screens). Each needs a credential limited to one room session, revocable at once when the room
closes, and never exposed in URLs, logs or storage that outlives its purpose.

## Decision

**Common rules**

- Every token is 32 random bytes in base64url, delivered only in a response body with `Cache-Control: no-store`
  and then in the payload of `connection.authenticate`. Never in a URL, query string, log or error.
- Only the SHA-256 hash is stored. Stateless signed tokens (JWT) are not used: immediate revocation would need a
  blocklist.
- The gateway hashes the token once and queries the participant, Display and host resolvers in parallel, so the
  response time does not reveal the credential type.

**Participant**

- Issued at join (`POST /api/v1/rooms/join`), one per participant, persisted by hash with a composite key to its
  `RoomSession`; at most one non-revoked credential per participant.
- The identity is the credential, not the nickname. Each join creates a new participant. One active connection per
  credential: a new one replaces the old.
- Revoked when the participant leaves, when the reconnection window expires, and when the room closes or restarts,
  in the same transaction.
- Kept in the tab's `sessionStorage` (validated on read), so a reload or a tab restored from the background resumes
  the same participant. Removed when the session ends for good. Never in `localStorage`.
- A join that carries the room owner's session cookie gets host rights on the participant credential.

**Host**

- Issued by an authenticated route (session cookie, origin check, owner filter), bound to user, room and session.
- Stored by hash in memory only, single use, 60 s TTL, capped in number. On authentication the resolver checks again
  that the session is active and the user still owns the room. A dropped host connection asks for a new credential.

**Display**

- The host asks for a one-time pairing code (6 characters from the room-code alphabet, 5-minute expiry, single use,
  rate limited). The person at the big screen types it, and `POST /api/v1/display/pair` exchanges it for the Display
  credential. On the host's own computer the web app hands the code to the Display window with `postMessage`,
  checking window and origin and parsing with Zod.
- The Display keeps its credential in memory only; reloading asks for a new code.

**Room code**

- The public code in a QR Code or link identifies the room; it is never a credential.

## Alternatives considered

- **JWT** — no immediate revocation without a blocklist.
- **Pasting the Display credential** — impractical from a phone; a short code is enough.
- **Host credential in a table** — unnecessary while one process serves everything.

## Consequences

- If the server runs more than one process, host credentials move to the database, hashed like the others.
- Whoever holds the open tab holds the participant credential; games are trusted code shipped with the platform.

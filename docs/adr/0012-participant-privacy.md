# 0012 — Participant privacy

Status: Accepted
Date: 2026-11-29

## Context

Participants are anonymous, but a nickname is personal data under the LGPD. Signed-in users are identified by an
external provider. The platform should keep the minimum data for the minimum time.

## Decision

- A participant row and its credentials are **deleted** when the participant leaves, when the reconnection window
  expires and when the room session ends or restarts. A short disconnection inside the window keeps the row, so
  reconnection works. Stored participant states are `JOINING`, `CONNECTED` and `DISCONNECTED`; leaving and expiry
  are deletion triggers, not stored states.
- Games drop the participant from their public state on the leave or expiry notice (not on a short disconnection),
  so the nickname disappears from the big screen too.
- Nothing personal is kept after the room ends; aggregate counts without nicknames may be logged.
- Users: only provider, subject, display name and operator flag are stored. E-mail is not stored; passwords of the
  `ciatec` provider are never stored ([0005](0005-identity-and-sign-in.md)).
- Participants are never linked to users, even when the person is signed in.
- Tokens, passwords and credentials never appear in logs, URLs or error responses.

## Alternatives considered

- **Keep participants until the room is archived plus a retention period** — no current use for the data.
- **Keep aggregate statistics per participant** — no current requirement.

## Consequences

- No result history or cross-room statistics per person. Revisit if results history or research use is wanted.
- A consent notice at join is still open and would be added in the join flow.

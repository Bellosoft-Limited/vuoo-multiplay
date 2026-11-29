# Isolation and security review

## Scope

Apply before merging any change that touches authentication, rooms, sessions, participants, realtime, the
Experience Runtime, persistence or game authority.

References: [architecture.md](../architecture.md) §8 and §10, [realtime-protocol.md](../realtime-protocol.md) §15,
[testing.md](../testing.md) §6.3 and §6.4.

## How to review

1. Read the full diff (`git diff develop...HEAD` unless another range is given) and list every entry point touched:
   HTTP route, realtime message type, Runtime call, database query, game command.
2. Answer the checklist for each entry point. Every "no" is a finding.
3. Verify each suspected finding against the surrounding code; drop what the code already handles.
4. For each finding, check whether an automated test would attempt the abuse. If not, the test is part of the fix.

## Checklist

### Isolation

- [ ] The room/session comes from the credential resolved on the server, not from a client field.
- [ ] Broadcasts use only the LiveRoom connections of that session.
- [ ] Database queries filter by the authenticated context's `room_session_id`.
- [ ] An exception in this room or game is contained and does not bring down other rooms.
- [ ] Restarting or closing the room revokes credentials and closes the old session's connections.

### Authorization

- [ ] This client type (HOST, DISPLAY, CONTROLLER) may perform this action.
- [ ] Host rights come only from the credential (the `HOST` credential, or a participant credential with
      `grants_host` issued at join to the room owner), never from a client field.
- [ ] The host owns this room.
- [ ] The Display remains read-only.
- [ ] A participant acts only on their own behalf (`participantId` from the session, never from the payload).

### Credentials

- [ ] No token in a URL, query string, log, error message or snapshot.
- [ ] Tokens have enough entropy and an expiry, and are persisted only as hashes.
- [ ] Token comparison is constant-time where applicable.
- [ ] The QR Code contains only the public URL.

### Input and abuse

- [ ] Payloads are validated by a strict schema at the edge.
- [ ] Size and rate limits apply before processing.
- [ ] Authentication and join attempts are limited (no enumeration of `public_code`).
- [ ] Duplicate `messageId`/`commandId` are handled.

### Game authority (`experiences/**`)

- [ ] Every outcome (score, result, miss, elapsed time) is computed on the server from intentions.
- [ ] Client timestamps are accepted only within a tolerance window and never move the server clock.
- [ ] Per-participant private data stays out of the public state.

### Privacy (LGPD)

- [ ] Only what is necessary is collected; any new personal data is justified.
- [ ] Each recipient receives only what it needs (the Display gets no internal participant data).
- [ ] The logger's `redact` covers new personal fields; players are referred to by ID in logs and errors.

## Output

Findings ordered Critical / High / Medium / Low. An isolation breach or credential leak is always Critical and
blocks the merge. Each finding:

```text
[Severity] path:line — rule — abuse scenario (who sends what, what they obtain) — fix (including the missing test)
```

With no findings, state explicitly which entry points and checks were verified.

# Realtime Protocol

Realtime communication between the host, the Display, the Controller (phone), the server and the running
experience, plus the REST routes that issue the credentials it uses. Game-specific commands and events are
declared by each experience ([experience-sdk.md](experience-sdk.md)); this document defines only the generic
contract.

## 1. Scope

Schemas for every message live in `packages/contracts/src/realtime`, with fixtures in
`packages/contracts/fixtures/realtime`. They are the source of truth for exact shapes.

## 2. Principles

1. The server is the authority over state, presence and permissions.
2. Every message has an envelope, a type and a version.
3. Every message is validated before being processed.
4. Every message is associated with an authenticated connection and a room context.
5. Clients do not choose the target room after authentication.
6. Events sent by the server carry a sequence to allow detection of gaps.
7. Reconnection always results in snapshot recovery before normal operations resume.
8. The protocol distinguishes commands, events and snapshots.

## 3. Transport and connection

- Transport: secure WebSocket (WSS) in production.
- Endpoint: `wss://<host>/realtime` (ADR-0002).
- Subprotocol: not used; the version goes in `protocolVersion` of each envelope (ADR-0002).
- Encoding: JSON UTF-8.
- Heartbeat: native WebSocket ping/pong (§13).
- Compression: not enabled.

The realtime server is implemented by the application on top of the `ws` library ([architecture.md](architecture.md) §4).

## 4. Client types

| Type | Identity | Permissions |
|---|---|---|
| HOST | The room owner's web session, without a seat (ADR-0008) | Host commands of the experience (`host.command`); receives the host snapshot |
| DISPLAY | Display-specific credential of the room | Receives state and events; no commands |
| CONTROLLER | Temporary participant session | Sends commands permitted to the participant; also host commands when its credential carries host rights (§6.1) |

Host, Display and Controller credentials have distinct scopes. The public QR Code never contains a credential.

**Host rights (ADR-0008).** Host rights come only from the credential, never from a client field: the `HOST` credential of the owner's web session (§6.3), or a participant credential issued at join to the room owner (§6.1). A connection with both rights (the owner who also plays) is one `CONTROLLER` connection that sends its player commands and its host commands as `controller.command`; the Runtime picks the actor among the roles the command declares: `participant` when the command allows participants, otherwise `host` ([experience-sdk.md](experience-sdk.md) §8).

## 5. Message envelope

All application messages follow a versioned envelope.

### 5.1. Client to server

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "controller.command",
  "sentAt": "2026-11-05T20:00:00.000Z",
  "payload": {}
}
```

| Field | Required | Description |
|---|---|---|
| protocolVersion | Yes | Main version of the protocol |
| messageId | Yes | Unique identifier of the message |
| type | Yes | Command type |
| sentAt | Recommended | Time declared by the client, informative only |
| payload | Yes | Data specific to the command |

The client's time is never used to order or validate events.

### 5.2. Server to client

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "room.participant.joined",
  "serverTime": "2026-11-05T20:00:00.000Z",
  "roomSessionId": "uuid",
  "sequence": 42,
  "payload": {}
}
```

`sequence` is a single monotonic counter per room session (§11).

## 6. Realtime authentication flow

### 6.1. Controller

1. The Controller obtains a participant credential through the join endpoint.
2. The client opens a WebSocket.
3. It sends `connection.authenticate` as the first message, with the credential in the payload. The server closes the connection if it does not arrive within 5 s (ADR-0002) or if any other message arrives first.
4. The server validates token, room and session.
5. The server associates the connection with the participant.
6. The server sends `connection.accepted`.
7. The server sends `room.snapshot`.
8. The Controller enables the permitted commands.

Tokens are never sent in query strings, as they may appear in logs and history. Authentication by first message applies to the three client types, each with a credential of its own scope.

Entry is `POST /api/v1/rooms/join`, with body `{publicCode, nickname}`. The response `201 {participantId, nickname, credential, locale}` comes with `Cache-Control: no-store`; `locale` is the room locale (ADR-0011), so the Controller renders its first screens in the room language before the first snapshot, which repeats it. Errors: `400 INVALID_MESSAGE`, `404 ROOM_NOT_FOUND` (nonexistent code or archived room), `409 ROOM_NOT_OPEN`, `409 ROOM_FULL` and `429 RATE_LIMITED`.

The manifest of the room's experience takes part in the join (ADR-0008): the seats are the room `maxParticipants` capped by the manifest `players.max` (`ROOM_FULL` beyond them); the experience status plays no part, since an open room always runs its game (ADR-0008). The rule is `joinRefusal` in `packages/contracts` (`experience/presentation.ts`), the same function behind `joinable` in the public room list (§6.5).

**Host rights at join (ADR-0008).** When the request carries a valid session cookie of the room owner (`Room.created_by`, ADR-0005) and comes from a trusted origin (the own site or a configured one), the participant credential also carries host rights; the response body is the same as anyone's. The cookie is read for nothing else: an absent, expired or foreign session, or a request from another origin, is an ordinary join, never an error. Only the flag is stored with the credential (`participant_sessions.grants_host`); the participant is not linked to the user (ADR-0005). The Controller learns its rights from the snapshot `viewer` (§10).

The credential is valid only for the session in which it was issued (ADR-0004). After the room is closed or restarted, after `controller.leave` or after the reconnection window expired, the participant and its credential are deleted (ADR-0012) and the credential is refused like any unknown token (`UNAUTHENTICATED`). `SESSION_EXPIRED` is what a LiveRoom answers to a late return while the deletion is still being recorded, and what a DISCONNECTED participant beyond the window receives after a server restart. If the session is not active, the refusal is `ROOM_NOT_OPEN`.

### 6.2. Display

The Display receives its own credential, bound to the room and read-only. After authentication, it receives the snapshot and subsequent events.

The credential is issued only by the pairing exchange (§6.6, ADR-0008): the host asks for a one-time code, the person at the big screen types it, and the server answers with the credential ([domain-model.md](domain-model.md) §3.3.1). It is valid only for the active session in which it was issued. After the room is closed or restarted, or after another screen is paired, the previous credential is refused with `SESSION_EXPIRED`. If the session is not active, the refusal is `ROOM_NOT_OPEN`. Commands sent by a Display connection receive `FORBIDDEN`.

No other response carries the Display credential: `open` and `restart` return only the room and the session. The credential stays in the Display app's memory only; reloading the page asks for a new code. A room whose experience declares `presentation.display: 'none'` (ADR-0008) issues no pairing code and therefore no Display credential.

### 6.3. Host (the owner's web session)

The owner's web session is authenticated by a cookie. The server checks authorization on each administrative request.

**Signing in (ADR-0005).** The session is opened over REST by one of two identity providers; afterwards it is the same session for both (`HttpOnly`, `SameSite=Lax` cookie, 12 h, only the SHA-256 hash stored). Every sign-in route checks the origin and shares one attempt limit across both providers and the sign-up (`429 RATE_LIMITED` with `Retry-After`): 5 per minute per client address (an IPv6 address counts by its /64 prefix), 5 per minute per e-mail from the same client address, and 30 per minute per e-mail from all addresses together. A stranger on another address therefore cannot lock a host out with wrong passwords (ADR-0005). The success body is `{"user":{"id","displayName","isOperator"},"expiresAt"}`: no e-mail, provider subject or token.

| Route | Provider | Body | Success | Errors |
|---|---|---|---|---|
| `POST /api/v1/admin/auth/login` | `local` | `{email, password}` | `200` | `400 INVALID_MESSAGE`, `401 UNAUTHENTICATED` (wrong e-mail or password, or disabled user) |
| `POST /api/v1/auth/sign-in` | `ciatec` | `{email, password}` | `200` | `400 INVALID_MESSAGE`, `401 INVALID_CREDENTIALS`, `403 GUEST_ACCOUNT_NOT_ALLOWED`, `403 FORBIDDEN` (disabled user or foreign origin), `503 IDENTITY_PROVIDER_UNAVAILABLE` with `Retry-After` |
| `POST /api/v1/auth/sign-up` | `ciatec` | `{email, password, displayName}` (display name 1–100) | `201` | as sign-in, plus `409 EMAIL_IN_USE` and `422 WEAK_PASSWORD` (fewer than 8 characters, no uppercase letter or no digit: the rules of api.ciatec.org, checked before relaying) |

The `ciatec` routes relay to `CIATEC_API_URL` (default `https://api.ciatec.org/api/v1`) on the server, never from the browser: `POST /auth/login` (or `POST /auth/register`, which creates a `PLAYER`), then `GET /auth/me` with the returned access token, then `POST /auth/logout` with the returned refresh token, which is revoked whatever the outcome of `/auth/me`. The user is found or created by the identity (`ciatec`, API user id); the display name comes from the API `name` and `isOperator` from the API role `ADMIN`, both refreshed at every sign-in. A CIATEC guest (e-mail domain `guest.ciatec.org`) is refused. Each call to the API times out after 5 s and follows no redirect; a network error, timeout, 5xx, `429` or an answer outside the documented contract is `503 IDENTITY_PROVIDER_UNAVAILABLE`, and the `local` provider stays available as the fallback. The password and the CIATEC tokens exist only in memory during the request: they are not stored, logged or returned, and a failed revocation is logged only as `{provider: "ciatec"}`. Sign-out (`POST /api/v1/admin/auth/logout`) and the session query (`GET /api/v1/admin/auth/session`) serve both providers.

For realtime, the owner's web session requests its `HOST` credential with `POST /api/v1/admin/rooms/:roomId/realtime-credential` (ADR-0004, ADR-0008). The route is in the administrative scope, with session and origin check, and the response `200 {credential, expiresAt}` comes with `Cache-Control: no-store`. A room of another user, nonexistent, or with a malformed id responds `404 ROOM_NOT_FOUND`. A room without an active session responds `409 ROOM_NOT_OPEN`. The credential is valid for 60 s, configurable, and serves a single `connection.authenticate`, which must arrive within that deadline. On authentication, the server rechecks whether the session is still active and whether the user is still the owner. A credential that is reused, expired, or revoked by closing or restarting the room is refused with `UNAUTHENTICATED`. If the lookup fails (`INTERNAL_ERROR`), the credential is not consumed and may be used again within the deadline. If the session changed between issuance and use, the refusal is `SESSION_EXPIRED`. The accepted connection remains bound to the credential's session, as `HOST` with the owner's user id (ADR-0005), which never reaches the experience. To reconnect, the web session requests another credential.

### 6.4. Credential resolution

The credentials of the three types have the same format: 32 bytes in base64url. The server computes the SHA-256 hash once and queries participant, Display and host in parallel. An unknown credential always receives `UNAUTHENTICATED`, without echoing the token and without a timing difference that reveals the type. Room, session, participant, owner and the room context (status, public code, limit and session number) come from the credential. No identifier sent by the client grants access: the payload of `connection.authenticate` accepts only `credential`, and fields such as `roomSessionId` lead to `INVALID_MESSAGE`.

The connection only starts sending commands after `room.snapshot`. Messages that arrive while the credential is being resolved receive `protocol.error` `UNAUTHENTICATED` with the `correlationId` and are not processed. After the attach, the order is always `connection.accepted` followed by `room.snapshot`.

Each IP may have a limited number of authentications refused with `UNAUTHENTICATED` per minute: 30 by default, in memory, configurable (QA-X05; §15). Above that, the connection receives `connection.rejected` `RATE_LIMITED` before any lookup and closes with `4401`. Authentications still in progress from the same IP count as possible refusals: a burst of parallel connections does not lead to more database queries than the limit. When the slot is occupied only by attempts in progress, the connection waits for one of them to finish instead of being refused, within the authentication deadline. Accepted authentications and refusals of real credentials (`SESSION_EXPIRED`, `ROOM_NOT_OPEN`) do not count, so a mass reconnection behind the same Wi-Fi is not blocked. An internal failure while resolving the credential (e.g., database unavailable) receives `connection.rejected` `INTERNAL_ERROR` and also does not count: the client tries again without discarding the credential. This also applies to the single-use host credential, which is reserved during the lookup and consumed only when there is a response.

### 6.5. Room visibility, creation limits and the public catalog (REST; ADR-0006)

None of these routes is a realtime message.

**Creation (`POST /api/v1/admin/rooms`).** The body accepts `visibility` (`public` | `private`, default `private`), and the response and every room summary carry it. Two limits per user ([domain-model.md](domain-model.md) §3.2) refuse a creation before anything is inserted:

| Status | Code | When |
|---|---|---|
| `409` | `OPEN_ROOM_LIMIT_REACHED` | The user already has 3 rooms in `DRAFT` or `OPEN` (close one to create another, ADR-0006). `POST .../open` of a closed room answers the same at the limit |
| `429` | `ROOM_CREATION_LIMIT_REACHED` | The user created 10 rooms in the last hour, archived ones included. `Retry-After` is the number of seconds until the oldest of them leaves the hour |

When both apply, the open room limit is reported. A request that fails validation is refused before the limits are looked at and costs nothing.

**Changing visibility (`PATCH /api/v1/admin/rooms/{roomId}`).** Body `{"visibility":"public"|"private"}` and nothing else (`400 INVALID_MESSAGE` for any other field, an unknown value or an empty body). `200` with the room summary. A room of another user, a missing room and a malformed id answer `404 ROOM_NOT_FOUND` alike (ADR-0003); an archived room answers `409 INVALID_STATE_TRANSITION`. The route is in the administrative scope: session and origin check.

**Catalog.** Two `GET` routes under `/api/v1/catalog` that require a valid user session (ADR-0005): `401 UNAUTHENTICATED` without one. They are rate limited per IP (120 requests per minute across both by default, `429 RATE_LIMITED` with `Retry-After`) and answered with `Cache-Control: no-store`. They change nothing, so they need no origin check. An operator also sees the hidden experiences (ADR-0005).

| Route | Success | Errors |
|---|---|---|
| `GET /api/v1/catalog/experiences` | `200 {"experiences":[{"key","name","titleKey","descriptionKey","icon","players":{"min","max"},"locales","visibility"}]}`, by `catalog.order` then key. Users get `listed` experiences only; operators also get `hidden` ones | `401 UNAUTHENTICATED`, `429 RATE_LIMITED` |
| `GET /api/v1/catalog/experiences/{key}/rooms` | `200 {"rooms":[{"name","publicCode","participantCount","maxParticipants","locale","joinable"}]}`, most recent first, at most 100 | `404 EXPERIENCE_NOT_FOUND` for an unknown key, a malformed key, and a hidden experience asked by someone who cannot see it (the three answers are identical); `401 UNAUTHENTICATED`; `429 RATE_LIMITED` |

`titleKey` and `descriptionKey` are keys of the experience catalogs ([localization.md](localization.md) §4), not text: the web app resolves them in its UI locale. `name` is the proper noun to show until then. `icon` is a path inside the experience package.

A room is in the list only if its `visibility` is `public`, its status is `OPEN` and it has an `ACTIVE` session. The payload has no owner, no room id and no nickname, and a private room never appears, whoever asks, its owner included. `participantCount` is the number of participants that hold a seat ([domain-model.md](domain-model.md) §7, the same count the join uses). `joinable` is what the join would answer now (ADR-0008): a seat is free within `maxParticipants` and the manifest `players.max`. `isJoinableNow` (`apps/server/src/application/public-catalog.ts`) and the join use case both call `joinRefusal` (§6.1), so the list never promises a seat the join refuses. `maxParticipants` in the item stays the room limit. To join from the list, the client uses `POST /api/v1/rooms/join` with the public code (ADR-0004); the code is not a credential (ADR-0006).

### 6.6. Display pairing (REST; ADR-0008)

Neither route is a realtime message.

**Asking for a code (`POST /api/v1/admin/rooms/{roomId}/pairing-code`).** Administrative scope (session and origin check), no body. `200 {"code","expiresAt"}` with `Cache-Control: no-store`. The code has 6 characters from the alphabet of ADR-0006, lives 5 minutes and works once. A room session has one usable code at a time: asking again makes the previous one answer `PAIRING_CODE_EXPIRED`, and so do closing or restarting the room. The server keeps only a keyed hash of the code, in memory (one process, ADR-0007): a restart only means asking for a new code. The web app shows it with a countdown, in memory only. The store never drops a live code to make room for another and each user may hold only a few entries, so one account cannot crowd out the codes of other hosts; when no room is left the request is answered `429 RATE_LIMITED` with `Retry-After`.

| Status | Code | When |
|---|---|---|
| `401` | `UNAUTHENTICATED` | No valid session |
| `404` | `ROOM_NOT_FOUND` | Another user's room, a missing room or a malformed id (ADR-0003) |
| `409` | `ROOM_NOT_OPEN` | The room has no active session |
| `409` | `DISPLAY_NOT_USED` | The experience declares `presentation.display: 'none'`: nothing to pair, and no Display credential is ever issued |
| `429` | `RATE_LIMITED` | More than 10 codes in a minute for the same user, `Retry-After` |

**Exchanging the code (`POST /api/v1/display/pair`).** Public, outside the administrative scope: the code is the credential. Body `{"code"}` and nothing else; case, spaces and hyphens are ignored (`abc-234` is `ABC234`). `200 {"credential"}` with `Cache-Control: no-store`: the Display credential of §6.2, in the ADR-0004 format, of which the database keeps only the SHA-256 hash. The room and session come from the code, never from the request. Pairing revokes the session's previous Display credentials, so a second screen replaces the first. The Display app sends the code in the body, never in a URL, and holds the credential in memory only.

| Status | Code | When |
|---|---|---|
| `400` | `INVALID_MESSAGE` | The body is not `{"code"}` with 6 characters of the alphabet |
| `404` | `PAIRING_CODE_INVALID` | No such code was ever issued (or it was forgotten, 10 minutes after it ended) |
| `410` | `PAIRING_CODE_EXPIRED` | The code lived its 5 minutes, was already used, was replaced by a newer one, or its session ended |
| `429` | `RATE_LIMITED` | Too many failures from this address, `Retry-After` |

**Brute force limits.** A code is one of 31^6 (about 887 million) values and lives 5 minutes. Every refused exchange (wrong, expired, reused or malformed code) counts against the caller's IP address (an IPv6 address by its /64 prefix, so rotating addresses inside one prefix does not multiply the limit), and at 10 failures in a minute the address is answered `429 RATE_LIMITED` for anything, a correct code included, until the window moves. Exchanges that succeed are not counted, so many screens behind one Wi-Fi address pair freely. The lookup compares the digest of the typed code with every stored one in constant time, without stopping at a match, and the hash is keyed with a secret that exists only in the process, so a memory dump holds nothing to search offline. The code and the credential never reach a log: a pairing logs only the room session identifier.

## 7. Client commands

Every command with effect receives an ACK or a correlated error (§9).

### 7.1. Realtime commands

| Command | Origin | Purpose |
|---|---|---|
| `connection.authenticate` | All | Mandatory first message of the connection, with the credential |
| `controller.command` | Controller | Action declared by the experience; also its host commands when the credential carries host rights (§4) |
| `host.command` | Host | Experience host command from a host without a seat (ADR-0008) |
| `controller.leave` | Controller | Explicit exit |
| `room.snapshot.request` | All | Requests a new snapshot (§10) |

The payload of an experience command is validated by the schema the experience declares. Arbitrary command names are never accepted.

Example:

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "controller.command",
  "payload": {
    "command": "typeshot.keys.typed",
    "data": {}
  }
}
```

### 7.2. Room and experience lifecycle (HTTP)

Room creation and lifecycle are HTTP; operation commands during a session are realtime.

| Logical command | Purpose |
|---|---|
| `room.open` | Open room and create session |
| `room.close` | Close session |
| `room.restart` | Close current session and create a new one |
| `experience.start` | Start experience |
| `experience.pause` | Pause, if supported |
| `experience.resume` | Resume, if supported |
| `experience.stop` | Interrupt experience |

**Room creation (ADR-0011):** `POST /api/v1/admin/rooms` accepts `locale` (`en-GB` or `pt-BR`, default `en-GB`) next to `name`, `experienceKey`, `experienceConfig`, `maxParticipants` and `visibility`. The creating UI sends its own UI locale as the default; the server never infers the room locale from participants or from `Accept-Language`. A value outside the two locales is `400 INVALID_MESSAGE`; a locale the experience manifest does not list is `400 LOCALE_NOT_SUPPORTED`. Room summaries return `locale`, and `GET /api/v1/admin/experiences` returns each experience's `locales`, so the UI offers only supported ones.

**Experience lifecycle (ADR-0008):** `POST /api/v1/admin/rooms/:roomId/experience/{start,pause,resume,stop}`, without a body, in the administrative session and with origin check. Response `200 {experience: {key, status}}`; errors `404 ROOM_NOT_FOUND` (room of another user or malformed id), `409 ROOM_NOT_OPEN`, `409 INVALID_STATE_TRANSITION` (includes pausing an experience without the `pause` capability, starting twice, and starting after interrupting in the same session), `409 DISPLAY_NOT_CONNECTED`, `504 EXPERIENCE_TIMEOUT` and `502 EXPERIENCE_INTERNAL_ERROR`.

**Start and presentation (ADR-0008).** Opening a room starts its experience automatically: an open room is a running game. A start by hand applies the manifest presentation through `startRefusal` (`packages/contracts`) before creating the instance: with `presentation.display: 'required'`, a Display must have connected at least once in the current room session (`DISPLAY_NOT_CONNECTED`). "A Display has connected" is kept in server memory per session, independent of the live room leaving memory; after a server restart the Display reconnects by itself. Nothing is created or announced when the start is refused. `start` creates the instance of the session and starts it; `stop` is idempotent. The change reaches the screens through the notices of §8.4.

Experience-specific host commands during the session are sent as `host.command` by a host without a seat, and as `controller.command` by the owner who also plays (§4), with the same format. The server passes the connection rights (participant and host) to the Runtime, which fills in the actor from them ([experience-sdk.md](experience-sdk.md) §8; ADR-0008). A `controller.command` from a Controller without host rights gets `FORBIDDEN` for a host-only command, and `host.command` from any client other than `HOST` gets `FORBIDDEN` from the LiveRoom.

## 8. Events emitted by the server

### 8.1. Connection and session

- `connection.accepted` — with `resumed: true` on reconnection
- `connection.rejected` — followed by closing the connection
- `command.ack` and `protocol.error` — correlated responses (§9)

Heartbeat uses the native WebSocket ping/pong, without an application message (ADR-0002).

### 8.2. Room

- `room.snapshot`
- `room.status.changed`
- `room.closed` — reason `closed`, `restarted`, `expired` or `shutdown`. Closing or restarting the room through the administrative API sends `room.closed` (`closed` or `restarted`) to all connections of the closed session, which then close with `4000`. A session open for 24 h is closed by the server in the same way, with reason `expired` (ADR-0006)

### 8.3. Participants

- `room.participant.joined`
- `room.participant.updated`
- `room.participant.disconnected`
- `room.participant.reconnected`
- `room.participant.left`
- `room.participant.expired`

### 8.4. Experience

- `experience.ready`
- `experience.started`
- `experience.paused`
- `experience.resumed`
- `experience.finished`
- `experience.stopped`
- `experience.state.updated` — public state
- `experience.participant_state.updated` — private state, sent only to the connections of the owning participant ([experience-sdk.md](experience-sdk.md) §7)
- `experience.event`

Lifecycle notices (ADR-0008): `experience.ready`, `experience.started`, `experience.paused`, `experience.resumed` and `experience.stopped` carry `{key, status}` and go to all connections of the room, with `sequence`. LOAD and INITIALIZE are a single step, so the server sends `experience.ready` and no separate loaded notice. `experience.stopped` is also emitted when the instance falls to STOPPED due to an exception or deadline (once per instance). `experience.finished` is part of the contract but has no emitter yet. Whoever receives the notice of an experience they do not know requests `room.snapshot.request` ([experience-sdk.md](experience-sdk.md) §10.1).

Experience events and state (ADR-0007): `experience.event` and `experience.state.updated` go to all connections of the room (Display, Host and Controllers); `experience.participant_state.updated` only to the Controller of the owning participant. The `eventId` and the `sequence` are assigned by the LiveRoom. `stateVersion` is a single counter per experience instance, shared by the public and private states: the client discards an update with a version less than or equal to the one it already has. What a command publishes is sent before its `command.ack`. The event type is always declared by the experience and the payload has already been validated by its schema in the Runtime.

## 9. ACK and error handling

Commands that change state receive a confirmation.

Example ACK:

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "command.ack",
  "serverTime": "2026-11-05T20:00:00.000Z",
  "payload": {
    "correlationId": "uuid",
    "status": "accepted"
  }
}
```

Example error:

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "protocol.error",
  "serverTime": "2026-11-05T20:00:00.000Z",
  "payload": {
    "correlationId": "uuid",
    "code": "ROOM_NOT_OPEN",
    "message": "The room is not accepting participants",
    "retryable": false
  }
}
```

Error codes (single list in `ERROR_CODES`, `packages/contracts`):

- `INVALID_MESSAGE`
- `UNSUPPORTED_PROTOCOL_VERSION`
- `UNAUTHENTICATED`
- `FORBIDDEN`
- `ROOM_NOT_FOUND`
- `ROOM_NOT_OPEN`
- `SESSION_EXPIRED`
- `PARTICIPANT_NOT_FOUND`
- `RATE_LIMITED`
- `INVALID_EXPERIENCE_COMMAND`
- `INVALID_STATE_TRANSITION`
- `INTERNAL_ERROR`
- `ROOM_FULL` — session reached its seats (ADR-0006, ADR-0008)
- `LOCALE_NOT_SUPPORTED` — room creation (HTTP `400`) chose a locale the experience manifest does not list (ADR-0011)
- `INVALID_CREDENTIALS`, `EMAIL_IN_USE`, `WEAK_PASSWORD`, `GUEST_ACCOUNT_NOT_ALLOWED`, `IDENTITY_PROVIDER_UNAVAILABLE` — HTTP only, sign-in and sign-up with a CIATEC account (§6.3; ADR-0005)
- `OPEN_ROOM_LIMIT_REACHED` (`409`), `ROOM_CREATION_LIMIT_REACHED` (`429`, retryable) and `EXPERIENCE_NOT_FOUND` (`404`) — HTTP only, room creation limits and the public catalog (§6.5; ADR-0006)
- `DISPLAY_NOT_CONNECTED` (`409`) — HTTP only, experience start by hand (§7.2; ADR-0008)
- `DISPLAY_NOT_USED` (`409`), `PAIRING_CODE_INVALID` (`404`) and `PAIRING_CODE_EXPIRED` (`410`) — HTTP only, Display pairing (§6.6; ADR-0008)

The SDK codes ([experience-sdk.md](experience-sdk.md) §13) use the same format.

WebSocket close codes (`CLOSE_CODES`): 4000 room closed, 4001 replaced by another connection, 4002 exit, 4400 invalid handshake, 4401 not authenticated, 4408 authentication deadline, 4409 heartbeat, 4429 slow client, 4503 server shutting down; 1009 for a message above the limit.

Error messages never reveal internal details, tokens or data of other participants.

Every command with effect (`controller.command`, `host.command`, `controller.leave`) receives exactly one response, `command.ack` or `protocol.error`, with `correlationId` equal to the `messageId` of the command. This also applies to `RATE_LIMITED`: the server decodes the JSON before applying the limit (the frame is already limited to 16 KB) only to read the `messageId`, without validating or processing the command. A message that is not JSON, or without a readable UUID `messageId`, receives the error with `correlationId: null`. An accepted experience command receives `command.ack`. The Runtime refuses with `INVALID_EXPERIENCE_COMMAND` a type outside the namespace or not declared by the experience and `data` outside the command's schema, and with `FORBIDDEN` a command whose sender has the rights of none of the roles the experience allows (ADR-0007, ADR-0008). Without an experience instance in RUNNING, an authorized command receives `EXPERIENCE_NOT_READY`. If the experience does not respond in 2 s, the command receives `EXPERIENCE_TIMEOUT`; if it throws an exception, `INTERNAL_ERROR`. In both cases the experience goes to STOPPED, and subsequent commands receive `EXPERIENCE_NOT_READY` (ADR-0007).

## 10. Snapshot and synchronization

The snapshot is the complete state the client needs to rebuild its interface.

Conceptual example:

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "room.snapshot",
  "serverTime": "2026-11-05T20:00:00.000Z",
  "roomSessionId": "uuid",
  "sequence": 42,
  "payload": {
    "room": {
      "status": "OPEN",
      "locale": "pt-BR"
    },
    "participants": [],
    "experience": {
      "key": "vuoo.typeshot",
      "status": "RUNNING",
      "stateVersion": 8,
      "state": {},
      "configuration": {},
      "privateState": {}
    }
  }
}
```

Content by client type (ADR-0002). The server builds each payload with pure functions per audience (`packages/multiplayer-core/src/snapshot.ts`); no field of another audience is sent, not even empty:

| Client | `room` | `participants` | `self` | `control` | `viewer` | `experience` | `experience.privateState` |
|---|---|---|---|---|---|---|---|
| Display | yes (with `locale`, `name`, `maxParticipants` and `publicCode`) | all (nickname and presence) | no | no | no | public state | no |
| Controller | yes (with `locale`) | no | the participant itself | no | `{participantId, isHost}` | public state | only its own |
| Host | yes (with `locale`, `name`, `maxParticipants` and `publicCode`) | all (nickname and presence) | no | yes | `{participantId: null, isHost: true}` | public state | no |

- `viewer` (ADR-0008): who is viewing, for Host and Controller. `participantId` is the participant of the connection (`null` for a host without a seat) and `isHost` whether the credential carries host rights (§4). The experience client hands it to the phone entrypoint as `context.viewer` ([experience-sdk.md](experience-sdk.md) §10.1), which renders player mode, host mode or both. It comes from the credential resolved by the server, never from a client field.
- `room.status` comes from the room context read by the server at authentication (ADR-0004). For Display and Host, `room` also carries `name` and `maxParticipants`; the Controller receives only `status` and `locale`.
- For Display and Host, `room.publicCode` is the room's public code, `null` when it has none (ADR-0004): the big screen shows the join QR Code with it. It is not a credential (ADR-0006).
- `room.locale` (ADR-0011) is the room locale (`en-GB` or `pt-BR`), sent to **every** audience: Display and Controller render in it whatever the device language is, and the experience client hands it to the interfaces as `context.locale`. It comes from the room record read by the server with the credential, never from a client field, and no command carries a locale. A client that receives a snapshot without it keeps the locale it already had (the join response, or `en-GB`).
- `participants` lists those who have already connected to the realtime in this LiveRoom. Those who made the HTTP entry and have not yet connected (`JOINING`) do not appear; they enter with `room.participant.joined` on the first connection.
- `control` (present only for the Host): `roomId`, `roomSessionId`, `sessionSequenceNumber`, `publicCode` (nullable), `maxParticipants` and `connectedCount` (participants `CONNECTED` at the time of the snapshot).
- `experience` is `null` while the session has no loaded experience. Otherwise (ADR-0007) it carries `key`, `status`, the last public state (`null` before the first) and the current version of the instance in `stateVersion`, which also covers the private states already published; the Controller additionally receives its own `privateState`, if any. The state is stored at the same instant it is sent, so the snapshot never falls behind an update already delivered. It also carries `configuration` (ADR-0009), the normalized configuration of the instance, equal for all screens and never containing a secret; the experience's interfaces receive it in the `mount` context.

Example of the Host snapshot:

```json
{
  "protocolVersion": 1,
  "messageId": "uuid",
  "type": "room.snapshot",
  "serverTime": "2026-11-06T20:00:00.000Z",
  "roomSessionId": "uuid",
  "sequence": 42,
  "payload": {
    "room": { "status": "OPEN", "name": "North Booth", "maxParticipants": 100, "locale": "en-GB", "publicCode": "ABC234" },
    "participants": [
      { "participantId": "uuid", "nickname": "Ana 2", "presence": "CONNECTED" }
    ],
    "control": {
      "roomId": "uuid",
      "roomSessionId": "uuid",
      "sessionSequenceNumber": 2,
      "publicCode": "ABC234",
      "maxParticipants": 100,
      "connectedCount": 1
    },
    "viewer": { "participantId": null, "isHost": true },
    "experience": null
  }
}
```

Rules:

- The snapshot is produced by the server.
- The client replaces its local state with the received snapshot.
- Subsequent events have a sequence greater than the sequence of the snapshot.
- If there is a gap in the sequence, the client requests a new snapshot.
- `room.snapshot.request` returns a snapshot with the sequence of the last event already distributed in the session (without incrementing it); every following event has a greater sequence. On connection and reconnection, `connection.accepted` and `room.snapshot` are always the first two messages, before any event. The request goes through the same rate limit as the other commands (§14).
- No personal or operational data that the client type does not need is sent.

## 11. Ordering, idempotency and concurrency

- `messageId` identifies a client message.
- Commands with effect are idempotent whenever possible.
- The server detects duplicate `messageId` per participant session, with 60 s retention (ADR-0002). The key is the participant for the Controller and the owner for the Host, so a resend after a reconnection, or through the connection that replaced the previous one, receives the identical response without a new effect. The Display does not send commands with effect, and its key is the connection. `INTERNAL_ERROR` is not memorized: the resend is processed again. Each room keeps at most `REALTIME_DEDUP_MAX_ENTRIES` responses (default 20,000); beyond that, the oldest is dropped. A room without connections is kept in memory while there is a Host response within the window, so that the resend finds the response.
- The server's events receive a monotonic global sequence per `RoomSession`, starting at 1 (ADR-0002). As each client receives only the events addressed to it, the sequence it sees is increasing but may have jumps; a client that receives a sequence less than or equal to the last one requests `room.snapshot.request` (ADR-0002).
- Each `LiveRoom` has a single queue: commands (including the experience's asynchronous ones), connection entry and exit, participant expiration and closing run in arrival order, one at a time. An exception becomes `INTERNAL_ERROR` for whoever sent the command and does not affect other rooms.
- Clients cannot impose the order using their local clocks.
- The server rejects commands incompatible with the current state.

## 12. Reconnection

Policy:

1. Detect connection loss.
2. Keep the participant session temporarily valid.
3. Try to reconnect with exponential backoff and jitter.
4. Reauthenticate using the session credential.
5. Validate that the room session is still active.
6. Reassociate the connection.
7. Send an updated snapshot.
8. Resume commands only after synchronization.

Values (ADR-0002), configurable:

- Reconnection window: 60 seconds.
- Attempts: exponential backoff from 0.5 s up to 10 s, with jitter.
- After expiration: a new entry is required, if the room still accepts entries.

**Drop and expiration (ADR-0010).** The drop and the expiration are recorded in the database, with `participants.last_seen_at`. At the end of the window, Display and Host receive `room.participant.expired`, the participant and its credential are deleted (ADR-0012), and the next authentication is refused, even in a recreated LiveRoom or after restarting the server. Snapshots never list a participant who left or expired.

**Return (ADR-0010).** Reconnection with the session credential receives `connection.accepted` with `resumed: true` and the same participant, followed by `room.snapshot`, and Display and Host receive `room.participant.reconnected`. It also applies in a LiveRoom recreated after restarting the server: the resolver reads from the database that the participant has already connected (CONNECTED or DISCONNECTED) and the connection is treated as a return, not as a new entry.

**Client backoff (ADR-0002).** The shared client `packages/realtime-client` reconnects by itself, waiting at attempt `n` (starting from 0) a uniform value between 0.5 s and `min(10 s, 0.5 s × 2^(n+1))`, and resets the count on every `connection.accepted`. It stops trying on receiving `connection.rejected` with a non-retryable code (outside `RETRYABLE_ERROR_CODES`, e.g., `SESSION_EXPIRED`) or on closing with `4000`, `4001`, `4002`, `4400` or `4401`; any other closing, including `4409` and `4503`, schedules a new attempt. The 60 s window is decided only by the server.

**Controller tab (ADR-0004).** The Controller keeps the participant credential only in the tab's `sessionStorage`, to resume the same entry when reloading the page or returning from the background within the window, and erases it at the end of the session. The shared client's `resume()` reconnects right away (without waiting for the backoff) when the page returns to the foreground or the network returns; the Controller applies the sequence rule of §11 with `createSequenceGuard`, accepting the gaps it sees because it does not receive presence events.

**Closing (ADR-0010).** The server limits the refused authentications per IP (§6.4) and revokes the credentials when the session is closed: closing, restarting or expiring the session revokes the Display and participant credentials in the same transaction, and the unused host ones right afterwards; the open connections receive `room.closed` and close with `4000`, and no authentication in progress reopens the closed session.

## 13. Heartbeat and timeouts

- WebSocket ping/pong.
- The absence of an application message is not a disconnection while the heartbeat works.
- `last_seen_at` is updated on presence changes, never at each heartbeat.

Values (ADR-0002): server ping every 15 s; without a pong in 30 s, the connection is closed and the participant moves to DISCONNECTED. `connection.authenticate` must arrive within 5 s after the socket opens. The heartbeat applies to the three client types. The server does not start if `REALTIME_HEARTBEAT_TIMEOUT_MS` is not greater than `REALTIME_HEARTBEAT_INTERVAL_MS`.

## 14. Limits and message validation

Values (ADR-0002), configurable:

- Maximum message size: 16 KB.
- Command limit per participant: 10 per second, with a burst of 20. The bucket belongs to the participant (Controller) or to the owner in that room (Host) and is inherited by reconnection and by the connection that replaces the previous one, so reconnecting does not reset the limit. Before authentication, and for the Display, the bucket belongs to the connection. Excess receives `protocol.error` `RATE_LIMITED`.
- Schema validation for each message type; unknown fields are rejected where the schema is strict.
- One active connection per participant credential.
- Participants per room limited by the room and the experience manifest.

## 15. Protocol security

- TLS in production.
- Origin check on the upgrade of `/realtime`: an `Origin` header outside `REALTIME_ALLOWED_ORIGINS` receives `403` before the upgrade, without logging the URL or credential. Without `Origin` (a client that is not a browser), the connection proceeds to authentication, which is the actual barrier.
- Every connection is authenticated.
- Every command is authorized by client type and scope.
- The session is bound to a room on the server; `room_id` from the client is never proof of authorization.
- Frequency, payload and authentication attempts are limited.
- No tokens in URLs or logs.
- Connections and credentials are closed when the session is closed.
- Replay and duplication are prevented with message IDs and validity windows.
- Scores, times and results are never trusted from the client.

## 16. Versioning and compatibility

- The main protocol is versioned (`protocolVersion`, currently 1).
- Payload schemas are versioned when necessary.
- Incompatible changes require a new major version.
- Clients and server reject unsupported versions with `UNSUPPORTED_PROTOCOL_VERSION`.
- TypeScript contracts and validation schemas live in `packages/contracts`, with valid and invalid examples for each message.
- `sdkVersion` is compatible when the major matches and the minor is less than or equal to the offered one.
- Additive fields (for example `room.locale`, `room.publicCode`, `viewer` and `experience.configuration` in the snapshot, and `locale` in the join response) are optional in the schema and always filled by the server; making one of them required would be an incompatible change.
- Every client currently lives in this repository and is deployed together with the server. Once a client is built outside the repository, any rename or removal needs a new major version.

## 17. Conformance tests

The implementation proves:

1. Authentication of Host, Display and Controller with distinct permissions, and host rights only from the credential (ADR-0008).
2. Entry and exit of participants.
3. Distribution of events only within the correct room.
4. Rejection of unauthorized commands.
5. Rejection of invalid messages and incompatible versions.
6. Correlated ACKs and errors.
7. Detection of duplicate messages.
8. Event ordering.
9. Initial snapshot and recovery after gaps.
10. Reconnection with a valid session.
11. Expiration and revocation of credentials.
12. Load tests with at least 30 participants per room.
13. Simultaneous tests in multiple rooms.
14. Latency measurement on Wi-Fi and mobile networks.

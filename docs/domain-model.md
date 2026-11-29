# Domain Model

Entities, relationships, responsibilities and state machines of the platform. Rules specific to a game live in
the game (`experiences/*`), never here.

## 1. Scope

This document covers the platform core: users, rooms, sessions, participants, credentials and the generic
experience lifecycle. Code is the source of truth for exact types: `packages/domain` and
`apps/server/src/persistence/schema.ts`.

## 2. Core concepts

- **User:** signed-in person, identified through an identity provider (ADR-0005). A user creates rooms and controls only their own (ADR-0003); an operator also sees experiences hidden from the catalog.
- **User Identity:** the pair (provider, subject) that vouches for a user: `local` (e-mail and password accounts created from the command line) or `ciatec` (`api.ciatec.org`).
- **Room:** logical isolation unit of an event experience.
- **Room Session:** operating period of a room, from opening to closing.
- **Participant:** person identified by a nickname who joins a room.
- **Participant Session:** temporary identity that keeps the participation and allows reconnection.
- **Connection:** active network connection between a client and the realtime server.
- **Experience:** game module plugged into the multiplayer core through the Experience SDK.
- **Experience Instance:** execution of an experience within a room session.
- **Realtime Event:** occurrence validated by the server and distributed to the authorized clients.

## 3. Entities and attributes

### 3.1. User

A signed-in person (ADR-0005). The user holds no credential: how the person proves who they are lives in the identities (§3.1.1). Rooms reference the user (`Room.created_by`).

| Field | Description |
|---|---|
| id | Internal identifier (UUID v7) |
| display_name | Display name, 1 to 100 characters. For `ciatec`, refreshed from the API at each sign-in |
| is_operator | Operator flag, the only role of the platform: sees experiences hidden from the catalog. It grants no access to rooms of other users (ADR-0003). For `local`, set when the account is created (`pnpm admin:create` creates operators); for `ciatec`, set from the API role `ADMIN` at each sign-in |
| status | `ACTIVE` or `DISABLED`. A disabled user cannot sign in, and their sessions stop authenticating |
| created_at | Creation date |
| updated_at | Last update |

Participants are not users: they stay anonymous, even when the person is signed in (ADR-0004, ADR-0005).

#### 3.1.1. UserIdentity

Who vouches for the user (ADR-0005). A person is the pair (`provider`, `subject`), never the e-mail.

| Field | Description |
|---|---|
| id | Identifier |
| user_id | User the identity belongs to |
| provider | `local` or `ciatec` |
| subject | Stable key of the person at the provider. `ciatec`: the API user id. `local`: the id the user received when the account was created. Never the e-mail, so a changed e-mail keeps the identity |
| created_at | Creation date |

`(provider, subject)` is unique. A second provider for the same person would be another row, without changing the model.

#### 3.1.2. LocalAccount

Credentials of the `local` provider (ADR-0005): one per `local` identity. Used for development, E2E and as the fallback when `api.ciatec.org` is unavailable during an event.

| Field | Description |
|---|---|
| identity_id | The `local` identity (primary key) |
| email | Sign-in name (unique, normalized to lowercase) |
| password_hash | Argon2id hash of the password (ADR-0005) |
| created_at | Creation date |
| updated_at | Last update |

Passwords are never stored in plain text and have 12 to 1024 characters. `local` accounts are created only by command line (`pnpm admin:create`); there is no public sign-up (ADR-0005). Only `local` accounts hold an e-mail; `ciatec` users never do (LGPD: minimum data, ADR-0005).

#### 3.1.3. UserSession

Session of a signed-in user, the same for every provider (ADR-0005). The provider verifies the person and resolves the user; the session starts only for an `ACTIVE` user.

| Field | Description |
|---|---|
| id | Identifier |
| user_id | Signed-in user |
| token_hash | SHA-256 hash of the token delivered in a cookie |
| created_at | Creation |
| expires_at | Expiration (12 h) |
| revoked_at | Sign-out or revocation, if any |

### 3.2. Room

A room created by a user.

| Field | Description |
|---|---|
| id | Internal identifier |
| public_code | Random public code, not sequential |
| name | Room name |
| status | Administrative state of the room (§5) |
| created_by | User who created the room; the only one with access to it (ADR-0003) |
| experience_key | Experience of the room, chosen at creation (ADR-0006) |
| experience_config | Experience configuration, validated by the `configurationSchema` (ADR-0006) |
| locale | Room locale, `en-GB` or `pt-BR` (ADR-0011). Chosen at creation, default the creator's UI locale, and one of the experience manifest `locales`. Display and Controller render in it; it is never inferred from participants |
| max_participants | Participant limit per session (default 100, ADR-0006) |
| visibility | `public` or `private` (ADR-0006). Chosen at creation, default `private`, and changeable by the owner while the room is not `ARCHIVED`. Only `public` rooms that are `OPEN` with an `ACTIVE` session appear in the public catalog; a `private` room is reached only by link, QR Code or code |
| settings | Permitted room settings |
| created_at | Creation date |
| updated_at | Last update |
| expires_at | Expiration date, if applicable |

The `public_code` identifies the room for public entry, but does not grant administrative permission.

The `visibility` is the only field of a room the owner edits after creation (`PATCH /api/v1/admin/rooms/{roomId}`, [realtime-protocol.md](realtime-protocol.md) §6.4). It does not change the state machine of §5 and takes effect on the next read of the public list. An archived room refuses the change (`INVALID_STATE_TRANSITION`): its code was released (ADR-0006).

**Creation limits per user (ADR-0006).** A user may have at most 3 rooms in `DRAFT` or `OPEN` (closing frees a place; reopening a closed room is refused with `OPEN_ROOM_LIMIT_REACHED` while the user is at the limit) and may create at most 10 rooms in any sliding hour. The hourly count includes rooms archived since, because rooms are never deleted and archiving must not be a way around the limit. The values live in `packages/domain/src/room.ts` (`MAX_OPEN_ROOMS_PER_USER`, `MAX_ROOM_CREATIONS_PER_WINDOW`, `ROOM_CREATION_WINDOW_MS`). The check and the insert run in one transaction that locks the user row, so concurrent creations cannot both pass. Both counts are read from `rooms` (`created_by`, `status`, `created_at`).

The `locale` is fixed at creation. Creation is refused with `LOCALE_NOT_SUPPORTED` when the experience manifest does not list the locale ([experience-sdk.md](experience-sdk.md) §4).

The active session is not stored in the room. It is the only non-closed `RoomSession` of the room, guaranteed by the partial unique index in §11; storing it in the room would create a circular foreign key and a second source of truth.

### 3.3. RoomSession

An execution of the room. A room may have successive sessions, for example after a restart.

| Field | Description |
|---|---|
| id | Session identifier |
| room_id | Owner room |
| sequence_number | Sequential number of the session within the room |
| status | Session state (§6) |
| opened_at | Opening date |
| closed_at | Closing date |
| created_at | Creation date |

Restarting a room closes the previous session and creates a new one, so participants and state of distinct executions never mix.

Opening the room creates the session already ACTIVE, and closing takes it to CLOSED in the same transaction. The transitions CREATED → ACTIVE and ACTIVE → CLOSING → CLOSED of §6 are validated by the domain but not visible in the database. CLOSING is not recorded (ADR-0010): the Display and participant credentials are revoked in the same transaction and, after the commit, the open realtime connections of the closed session receive `room.closed` and are closed.

#### 3.3.1. DisplayCredential

Display credential per session ([realtime-protocol.md](realtime-protocol.md) §6.2). It is read-only: the connection authenticated with it receives snapshots and events, but does not send commands.

| Field | Description |
|---|---|
| id | Identifier |
| room_session_id | Session to which the credential gives access |
| token_hash | SHA-256 hash of the token (unique) |
| created_at | Issuance |
| revoked_at | Revocation, if any |

It is issued when a pairing code is redeemed (ADR-0008; [realtime-protocol.md](realtime-protocol.md) §6.6), not when the room opens. The code is asked for by the room owner, is short lived and single use, and lives only in the server's memory (keyed hash). Redeeming revokes the previous Display credentials of the session, so a second screen replaces the first: Display connections already open in the session are closed with `4001` as soon as the exchange succeeds. A room whose experience has `presentation.display: 'none'` never issues one. Closing or restarting the room revokes the credentials of the closed session. The plain token appears only in the response of the exchange.

#### 3.3.2. Host realtime credential

Single-use credential with which the owner's web session authenticates on `/realtime` as a `HOST` client without a seat (ADR-0004, ADR-0008; [realtime-protocol.md](realtime-protocol.md) §6.3). It is not a table: it lives only in the server's memory, stored by its SHA-256 hash, with the owner's user id, `room_id`, `room_session_id` and `expires_at` (60 s by default).

It is issued to the room owner only while the session is ACTIVE. It stops being valid at the first authentication, on expiration, when the room is closed or restarted, and when the server restarts. On authentication, the server rechecks in the database whether the session is still ACTIVE and whether the user is still the owner.

### 3.4. Participant

The logical presence of a person in a room session. Table `participants`.

| Field | Description |
|---|---|
| id | Internal identifier (UUID v7) |
| room_session_id | Room session |
| nickname | Displayed nickname, already with the automatic suffix when there was a duplicate |
| normalized_nickname | Comparison key of the nickname (§9), unique per session |
| status | Presence state (§7) |
| joined_at | Entry |
| last_seen_at | Instant of the last recorded presence change (connection or drop); never updated at every heartbeat (ADR-0010) |

Nickname uniqueness is per room session, by the normalized key. No legal name is required. Each entry creates a new participant, even from the same device (ADR-0004). The row exists only while the person is in the room: it is deleted when they leave, when the tolerance window expires and when the session ends or restarts (§7, §10; ADR-0012), and the nickname is free again from then on.

The database records the entry (JOINING) and, through the `PresenceRecorder` port, the connection (CONNECTED, the first time and on return within the window) and the drop (DISCONNECTED), with `last_seen_at` (ADR-0010). Recording happens outside the critical path, in order per participant, and follows `transitionParticipant`: the update only happens from a valid source state. The explicit exit and the expiration of the tolerance window do not write an end state: they delete the participant, and its credentials go with it through the cascading foreign key (ADR-0012). The LiveRoom has already validated the exit and the expiration in memory, and the database may lag if a previous recording failed, so the deletion is accepted whatever the stored state is; deleting a participant that is already gone is only logged. On graceful server shutdown, whoever was connected is recorded as DISCONNECTED. A DISCONNECTED row with `last_seen_at` older than the window (server restarted during the window) is treated as expired: the credential is refused, it does not occupy a slot, and the next join in the session deletes the row.

### 3.5. ParticipantSession

Participant reconnection credential (ADR-0004). Table `participant_sessions`.

| Field | Description |
|---|---|
| id | Credential identifier |
| participant_id | Associated participant |
| room_session_id | Authorized room session; composite FK with the participant, so the credential is not valid in another session |
| token_hash | SHA-256 hash of the token (unique) |
| issued_at | Issuance |
| revoked_at | Revocation, if any |
| grants_host | Host rights (ADR-0008): `true` only when the room owner joined with the session cookie; default `false` |

The plain token appears only in the response to the entry. `grants_host` is the only trace of the owner's join: no user id is stored, so the participant stays unlinked from the user (ADR-0005), and the connection authenticated with it carries host rights ([realtime-protocol.md](realtime-protocol.md) §4). The credential is deleted with its participant (`ON DELETE CASCADE`): on explicit exit, on expiration of the tolerance window, and when the room is closed or restarted, in the same transaction that revokes the Display credentials (ADR-0012). A deleted credential is unknown to the server, so it is refused like any unknown token (`UNAUTHENTICATED`); the LiveRoom refuses a late return with `SESSION_EXPIRED` while the deletion is still being recorded. There is at most one non-revoked credential per participant (partial unique index). The credential has no `expires_at`: the deadline derives from `participants.last_seen_at` and the window (ADR-0010).

### 3.6. Connection

An active transport connection. It exists only in memory in the realtime server.

| Field | Description |
|---|---|
| connection_id | Connection identifier |
| participant_session_id | Participant session, when applicable |
| client_type | `HOST`, `DISPLAY` or `CONTROLLER` |
| connected_at | Start of the connection |
| last_message_at | Last message |
| status | Connected, closed or suspected |

A `Connection` is not a permanent identity. The connection may change without creating a new participant.

### 3.7. Experience

A game module registered in code (static registry, ADR-0009), not a table.

| Field | Description |
|---|---|
| key | Stable key of the experience |
| name | Localized title from the manifest catalog |
| version | Version of the implemented SDK contract |
| configuration_schema | Configuration schema, if applicable |

The manifest is described in [experience-sdk.md](experience-sdk.md).

### 3.8. ExperienceInstance

The execution of an experience within a room session. It lives only in memory (ADR-0007).

| Field | Description |
|---|---|
| room_session_id | Owner session |
| experience_key | Experience used |
| status | Execution state (§8) |
| state_version | Monotonic version of the state |
| configuration | Validated configuration |

An experience never controls entities of other rooms.

### 3.9. RealtimeEvent

An occurrence distributed by the server. Events stay in memory and are not persisted; logs record only selected, non-sensitive data.

Conceptual fields: `event_id`, `room_session_id`, `event_type`, `sequence`, `occurred_at`, `payload_version`, `payload`.

## 4. Relationships

```mermaid
erDiagram
    USER ||--|{ USER_IDENTITY : "vouched for by"
    USER_IDENTITY ||--o| LOCAL_ACCOUNT : "local credentials"
    USER ||--o{ USER_SESSION : "signs in"
    USER ||--o{ ROOM : creates
    ROOM ||--o{ ROOM_SESSION : has
    ROOM_SESSION ||--o{ PARTICIPANT : contains
    PARTICIPANT ||--o{ PARTICIPANT_SESSION : owns
    PARTICIPANT_SESSION ||--o{ CONNECTION : uses
    ROOM_SESSION ||--o| EXPERIENCE_INSTANCE : runs
    ROOM_SESSION ||--o{ REALTIME_EVENT : emits
```

Rules:

1. A room may have several sessions over time, but at most one active session.
2. A room session belongs to a single room.
3. A participant belongs to a specific room session.
4. A participant has at most one active credential and one active connection.
5. A participant session can only access the room session for which it was issued.
6. A room session runs at most one experience instance.
7. Events are always bound to the context of a room session.

## 5. Room state machine

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> OPEN: open
    OPEN --> CLOSED: close
    CLOSED --> OPEN: open new session
    DRAFT --> ARCHIVED: archive
    CLOSED --> ARCHIVED: archive
    ARCHIVED --> [*]
```

- **DRAFT:** room created, not yet available to participants.
- **OPEN:** room accepts participants, keeps an active session and runs its game (ADR-0008).
- **CLOSED:** session closed; new entries blocked.
- **ARCHIVED:** room removed from normal operation.

Restarting an OPEN room closes the current session, invalidates its credentials and creates a new OPEN session; the sessions stay distinct.

## 6. Room session state machine

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> ACTIVE: activate
    ACTIVE --> CLOSING: close
    CLOSING --> CLOSED: complete closing
    CLOSED --> [*]
```

A session never goes back from CLOSED to ACTIVE. A new opening creates another session.

## 7. Participant state machine

```mermaid
stateDiagram-v2
    [*] --> JOINING
    JOINING --> CONNECTED: connection established
    CONNECTED --> DISCONNECTED: connection lost
    DISCONNECTED --> CONNECTED: reconnect
    CONNECTED --> [*]: explicit exit (row deleted)
    DISCONNECTED --> [*]: deadline exceeded (row deleted)
```

There are no `LEFT` or `EXPIRED` states in the database (ADR-0012): leaving and expiring are triggers that delete the participant and its credentials. The wire values `LEFT` and `EXPIRED` of `ParticipantPresence` remain only in the `room.participant.left` and `room.participant.expired` notices, sent just before the deletion.

Rules:

- Disconnection does not immediately mean exit.
- The participant may reconnect within the tolerance window.
- An explicit exit ends the participation and deletes the participant and its credentials.
- Expiration ends the possibility of reconnection and deletes the participant and its credentials.
- The Runtime tells the experience about both (`participantLeft`), and the experience drops the participant from its public state, nickname included (ADR-0012). A short disconnection inside the window keeps the row and the participant's state.
- The tolerance window is 60 s, configurable through `REALTIME_RESUME_WINDOW_MS` (ADR-0002). At its end the participant is deleted with its credentials and the reconnection is refused (ADR-0010, ADR-0012).

## 8. Experience state machine

```mermaid
stateDiagram-v2
    [*] --> LOADED
    LOADED --> READY: initialize
    READY --> RUNNING: start
    RUNNING --> PAUSED: pause
    PAUSED --> RUNNING: resume
    RUNNING --> FINISHED: complete
    READY --> STOPPED: cancel
    RUNNING --> STOPPED: interrupt
    PAUSED --> STOPPED: interrupt
    FINISHED --> [*]
    STOPPED --> [*]
```

The cycle is generic. An experience may declare optional capabilities, but may not alter the fundamental transitions without versioning the contract.

The state machine lives only in memory (ADR-0007), in `ExperienceRuntimeInstance` (ADR-0007). Opening a room loads and starts its experience automatically (ADR-0008). Rules the diagram does not show:

- A call out of order is refused with `INVALID_STATE_TRANSITION`, without reaching the experience. `pause` and `resume` are also refused when the manifest does not declare `pause`.
- `interrupt` repeated in STOPPED or FINISHED does nothing.
- DISPOSE is valid in any state and ends the instance: in READY, RUNNING or PAUSED it interrupts first; in LOADED it does not call the experience. Repeated, it does nothing. After it, every step is refused, commands receive `EXPERIENCE_NOT_READY` and whatever the experience still publishes is discarded.
- Commands only reach the experience in RUNNING. Presence notices reach it in READY, RUNNING and PAUSED, are refused in LOADED and ignored after STOPPED.
- An exception from the experience in any stage leads to STOPPED ([stack.md](stack.md) §8). So does a call that does not respond in time: 2 s per command, 5 s per lifecycle stage and per presence notice (ADR-0007). After the failure, whatever the experience still publishes is discarded, and DISPOSE always completes.
- FINISHED has no trigger in the current SDK.

## 9. Business rules

### Rooms

- Only signed-in users can create and control rooms (ADR-0005).
- Each room is visible and controllable only by the user who created it (ADR-0003); being an operator does not change this.
- The experience is chosen when the room is created and does not change; switching games requires another room (ADR-0006).
- An OPEN room has exactly one active session.
- A session open for 24 h is closed automatically (ADR-0006). The deadline counts from the `opened_at` of the current session, and the closing is the same as the owner's: session CLOSED, credentials revoked, room CLOSED and `room.closed` with reason `expired`. The server checks at startup and every minute.
- A CLOSED room does not accept new entries.
- The public code is unpredictable and non-sequential.
- Closing a room invalidates the operational access of its participants.

### Participants

- Nicknames have 2 to 20 characters after removing spaces at the ends (ADR-0006). Implementation rules (`packages/domain/src/participant.ts`):
  - The stored and displayed nickname is normalized: Unicode NFC, any sequence of spaces (including non-breaking ones) becomes a single space, no spaces at the ends.
  - The length counts visible characters (graphemes): an emoji with a skin tone, a flag or a family emoji count as 1.
  - Control characters, invisible formatting (zero-width, marks and bidirectional isolates), line separators, private use, loose surrogates and unassigned code points are refused. ZWJ is accepted only joining emojis, and the variation selector only right after an emoji or keycap. Characters that appear blank without being a space (ignorable by default, such as Hangul fillers, and the empty braille U+2800) are also refused, and the nickname must have at least one visible letter, number or symbol. At most 2 combining marks per character after NFC, which covers accents and scripts such as Vietnamese and blocks "zalgo" text. Accents, non-Latin scripts and common emojis are accepted.
- A duplicate nickname in the same session, by the normalized comparison (lowercase, no accents), receives an automatic suffix: `Ana`, `Ana 2`, `Ana 3` (ADR-0006).
  - The comparison key is the normalized nickname in NFKC (which unifies forms that look the same, such as full-width `Ａｎａ` and mathematical alphanumerics), without variation selectors, decomposed (NFD), without combining marks and in lowercase; this key goes into `normalized_nickname`.
  - The suffix is the smallest number starting from 2 whose key is free; an `Ana 2` chosen by another participant is skipped.
  - The final nickname, with the suffix, also respects the limit of 20: the base is shortened by graphemes (without cutting an emoji) and loses trailing spaces before the suffix.
- Each participant credential has at most one active connection; a new connection closes the previous one (ADR-0006).
- Entry is refused when the session reaches its seats: `max_participants` capped by the `players.max` of the room's experience (ADR-0008). Every participant row occupies a slot, except a DISCONNECTED one with the tolerance window expired (ADR-0010). The count is made with the room locked, in the same transaction as the entry.
- Entry does not depend on the experience status: an open room runs its game and accepts players while a seat is free (ADR-0008).
- The room owner who joins as a player gets a credential with host rights (`grants_host`, ADR-0008); anybody else, signed in or not, gets none.
- Participants cannot choose their own `participant_id` or `room_session_id`.
- Reconnection credentials are limited to the corresponding session.
- The server determines the effective presence.

### Experiences

- An experience runs only in an active session; opening the room starts it (ADR-0008). Gathering players before a round is a phase of the game itself, started with a host action.
- A manual start waits for a connected Display when the manifest has `presentation.display: 'required'` (ADR-0008).
- Commands are validated by the server.
- Each state change increments `state_version`.
- Clients can request or receive a snapshot for synchronization.
- An experience cannot access or alter another room.

## 10. Persistence

| Entity | Persistence | Rationale |
|---|---|---|
| User, UserIdentity, LocalAccount, UserSession | PostgreSQL | Access control; the only personal data are the display name and, for `local` accounts, the e-mail (ADR-0005) |
| Room | PostgreSQL | Management. The public list reads only `visibility = 'public'` rooms and selects no owner column |
| RoomSession | PostgreSQL | Executions of a room |
| Participant | PostgreSQL | Nickname and presence while the person is in the room; deleted on leave, expiry and session end (ADR-0012) |
| ParticipantSession | PostgreSQL, hashed credential | Reconnection; deleted with the participant (ADR-0012) |
| Host realtime credential | Memory, hash only (ADR-0004) | Short-lived and single-use; reissuing is cheap |
| Pairing code | Memory, keyed hash only (ADR-0008) | Short-lived and single-use |
| Connection | Memory | Transient state |
| Experience | Code registry (ADR-0009) | Technical catalog |
| ExperienceInstance | Memory (ADR-0007) | Lives with the room session |
| RealtimeEvent | Not persisted | Logs keep selected, non-sensitive data only |

Retention (ADR-0012): a participant row, with its nickname and credentials, is deleted as soon as the participant leaves, when the reconnection window expires and when the room session ends or restarts. Nothing personal about a player is kept after the room ends. Logs refer to participants by id and may keep aggregate counts, never nicknames.

## 11. Indexes and constraints

- Internal identifiers in UUID v7 (ADR-0006).
- `Room.public_code`: 6 characters from the alphabet `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, unique among non-archived rooms (ADR-0006).
- `RoomSession(room_id, sequence_number)`: unique.
- At most one non-closed RoomSession (CREATED, ACTIVE or CLOSING) per Room: partial unique index on `room_sessions(room_id)`.
- `Room.created_by` indexed: administrative queries filter by it (ADR-0003).
- `Room.visibility`: `CHECK` in (`public`, `private`). Partial index `rooms(experience_key, created_at) WHERE visibility = 'public' AND status = 'OPEN'` serves the public list of one experience (ADR-0006).
- `Room.locale`: `CHECK` in the supported locales.
- `Participant(room_session_id, normalized_nickname)`: unique (the automatic suffix is already in the stored nickname).
- `ParticipantSession.token_hash` and `UserSession.token_hash`: unique.
- `ParticipantSession(participant_id, room_session_id)` references `Participant(id, room_session_id)`, and at most one non-revoked credential per participant: partial unique index on `participant_sessions(participant_id) WHERE revoked_at IS NULL`.
- `UserIdentity(provider, subject)`: unique (ADR-0005).
- `LocalAccount.email`: unique.
- `Room.experience_key` is validated against the code registry ([stack.md](stack.md) §8), not by foreign key.
- Foreign keys prevent orphan records.

# HTTP API

REST routes of the server. Request and response bodies are the Zod schemas in `packages/contracts/src/http`;
the realtime channel (`/realtime`) is described in [realtime-protocol.md](realtime-protocol.md).

## Conventions

- Errors are `{"code","message"}` with the protocol codes ([realtime-protocol.md](realtime-protocol.md) §9).
  An unknown route answers `404 INVALID_MESSAGE`; under `/api/v1/admin` without a session it answers `401`.
- Room routes take no body: the room comes from the path and the user from the session. Another user's room,
  a missing room and a malformed id all answer `404 ROOM_NOT_FOUND` (ADR-0003). An invalid transition answers
  `409 INVALID_STATE_TRANSITION`. Each room operation runs in a transaction with the room locked.
- Responses that carry a credential or code use `Cache-Control: no-store`.
- Error logs include neither query parameters nor database row details.

## Routes

| Method | Route | Response |
|---|---|---|
| GET | `/api/health` | `200 {"status":"ok"}` or `503 {"code":"DATABASE_UNAVAILABLE"}` |
| POST | `/api/v1/admin/auth/login` | Sign-in with the `local` provider (ADR-0005). Body `{"email","password"}`. `200 {"user":{"id","displayName","isOperator"},"expiresAt"}` and the session cookie; `401 UNAUTHENTICATED` (does not say which field is wrong); `400 INVALID_MESSAGE`; `429 RATE_LIMITED` with `Retry-After` |
| POST | `/api/v1/admin/auth/logout` | Revokes the cookie's session and clears it. Always `204` |
| GET | `/api/v1/admin/auth/session` | User of the current session: `200` (same body as the login) or `401 UNAUTHENTICATED` |
| POST | `/api/v1/auth/sign-in` | Sign-in with a CIATEC account, relayed to `CIATEC_API_URL` (ADR-0005). Body `{"email","password"}`. `200` like the `local` login; `401 INVALID_CREDENTIALS`; `403 GUEST_ACCOUNT_NOT_ALLOWED`; `403 FORBIDDEN` (disabled user); `503 IDENTITY_PROVIDER_UNAVAILABLE`; `400 INVALID_MESSAGE`; `429 RATE_LIMITED` (shared with the `local` login) |
| POST | `/api/v1/auth/sign-up` | Creates a CIATEC account (role `PLAYER`) and signs in. Body `{"email","password","displayName"}`. `201` like the sign-in; also `409 EMAIL_IN_USE` and `422 WEAK_PASSWORD` (at least 8 characters, an uppercase letter and a digit) |
| GET | `/api/v1/catalog/experiences` | Public, rate limited per IP. `200 {"experiences":[{"key","name","titleKey","descriptionKey","icon","players","locales","visibility"}]}`; operators with a session also get hidden experiences ([realtime-protocol.md](realtime-protocol.md) §6.5) |
| GET | `/api/v1/catalog/experiences/:key/rooms` | Public, rate limited per IP. `200 {"rooms":[{"name","publicCode","participantCount","maxParticipants","locale","joinable"}]}`: public rooms with an active session, without owner or nicknames; `404 EXPERIENCE_NOT_FOUND` for an unknown or hidden experience |
| GET | `/api/v1/admin/experiences` | `200 {"experiences":[{"key","name","titleKey","descriptionKey","locales","players","presentation","hostActions","configurationSchema"}]}`: experiences registered on the server, with what the room creation form needs (`titleKey` and `descriptionKey` are the manifest `catalog.title` and `catalog.description`, which the form resolves in its UI locale; `players` is the manifest `catalog.players`: with `min` equal to `max` the form asks for no participant limit and sends `max`) |
| POST | `/api/v1/admin/rooms` | Body `{"name","experienceKey","experienceConfig"?,"maxParticipants"?,"visibility"?}` (limit 1–100, default 100; `public` or `private`, default `private`). `201` with the room and its random `publicCode`. `400 INVALID_CONFIGURATION` if the configuration fails the experience schema; `400 INVALID_MESSAGE`; `409 OPEN_ROOM_LIMIT_REACHED`; `429 ROOM_CREATION_LIMIT_REACHED` (`Retry-After`) |
| GET | `/api/v1/admin/rooms` | The session user's rooms, newest first |
| GET | `/api/v1/admin/rooms/:roomId` | `200` with the room or `404 ROOM_NOT_FOUND` |
| PATCH | `/api/v1/admin/rooms/:roomId` | Body `{"visibility":"public"\|"private"}`. `200` with the room; `409 INVALID_STATE_TRANSITION` for a room that is no longer open |
| GET | `/api/v1/admin/rooms/:roomId/host-actions` | `200 {"hostActions":[{"command","label","confirm"?,"choice"?,"options"?}]}`: the game's host actions for this room (ADR-0020); an action with a `choice` carries `options` (`[{"value","label","params"?}]`) from the room's configuration, and one without options is left out; `[]` for a room whose stored configuration the game's schema refuses. `404 ROOM_NOT_FOUND` for another user's room |
| GET | `/api/v1/admin/rooms/:roomId/join-link` | `200 {"publicCode","joinUrl"}`: the public join URL (`PUBLIC_CONTROLLER_URL?code=…`), used for the QR Code; holds no credential |
| POST | `/api/v1/admin/rooms/:roomId/open` · `/restart` | Opens the room, or ends the current session and opens the next one. `200 {"room","session"}` |
| POST | `/api/v1/admin/rooms/:roomId/close` · `/archive` | Closes or archives the room. `200 {"room"}`; the session ends and its credentials are revoked |
| POST | `/api/v1/admin/rooms/:roomId/experience/{start,pause,resume,stop}` | Lifecycle of the running game. `200 {"experience"}`; `409 ROOM_NOT_OPEN`, `INVALID_STATE_TRANSITION` or `DISPLAY_NOT_CONNECTED`; `504 EXPERIENCE_TIMEOUT`; `502 EXPERIENCE_INTERNAL_ERROR` |
| POST | `/api/v1/admin/rooms/:roomId/pairing-code` | One-time code for the big screen (ADR-0008). `200 {"code","expiresAt"}`: 6 characters, 5 minutes, single use; `409 ROOM_NOT_OPEN`; `409 DISPLAY_NOT_USED` (the game has no big screen); `429 RATE_LIMITED` (10 a minute per user) |
| POST | `/api/v1/display/pair` | Public. Body `{"code"}`. `200 {"credential"}`: the Display credential, revoking the session's previous ones; `404 PAIRING_CODE_INVALID`; `410 PAIRING_CODE_EXPIRED` (expired, reused or replaced); `429 RATE_LIMITED` after 10 failures a minute from one address |
| POST | `/api/v1/admin/rooms/:roomId/realtime-credential` | Single-use host credential for `/realtime` (ADR-0004). `200 {"credential","expiresAt"}`; `409 ROOM_NOT_OPEN` if the room has no active session |
| POST | `/api/v1/rooms/join` | Public participant join. Body `{"publicCode","nickname"}`. `201 {"participantId","nickname","credential"}` with the final nickname (suffix added if repeated); `400 INVALID_MESSAGE`; `404 ROOM_NOT_FOUND`; `409 ROOM_NOT_OPEN`; `409 ROOM_FULL`; `429 RATE_LIMITED` with `Retry-After` |

## Sessions and authorization

- **User session (ADR-0005):** the token travels only in an `HttpOnly`, `SameSite=Lax` cookie valid for 12 h:
  `vuoo_admin_session` with `Path=/api` in development, `__Host-vuoo_admin_session` with `Path=/` and `Secure`
  in production. A repeated cookie does not authenticate. Only the SHA-256 hash is stored. Sign-in accepts
  5 attempts per minute per IP and per email (in memory).
- **Authorization:** every route under `/api/v1/admin` requires a session except login and logout; without
  one the answer is `401 UNAUTHENTICATED` before the body is read. New routes go into `registerAdminScope`
  (`apps/server/src/http/admin-scope.ts`); a test walks the route table to guarantee it. Room queries filter
  by owner in the repository.
- **Origin check:** login, logout and every non-GET/HEAD route under `/api/v1/admin` require an `Origin` equal
  to the server's own or listed in `ADMIN_ALLOWED_ORIGINS`, or `Sec-Fetch-Site: same-origin`; otherwise
  `403 FORBIDDEN`. A request with neither header comes from a non-browser client and is accepted.
- Behind the reverse proxy Fastify needs `trustProxy` to see the client IP. In production
  `PUBLIC_CONTROLLER_URL`, `ADMIN_ALLOWED_ORIGINS` and `REALTIME_ALLOWED_ORIGINS` are required.

## Credentials

- **Participant (ADR-0004):** issued only in the join response; only the hash is stored. Valid for the session
  it was issued in; revoked when the room closes or restarts and on explicit leave. The join accepts
  `JOIN_RATE_LIMIT_PER_MINUTE` attempts per minute per IP (default 30).
- **Display:** read-only, valid while the session is active, issued only by the pairing exchange and kept in
  memory by the Display. The pairing code never goes in a URL.
- **Host realtime credential:** kept in memory as a hash, valid for `REALTIME_ADMIN_CREDENTIAL_TTL_MS`
  (default 60 s), single use; on authentication the server checks again that the session is active and the
  user still owns the room.
- **Session expiry (ADR-0006):** a session open for `ROOM_SESSION_MAX_AGE_MS` (default 24 h) is ended by the
  server like a close, checked at startup and every `ROOM_SESSION_EXPIRY_CHECK_INTERVAL_MS` (default 60 s).

Realtime authentication, snapshots, presence, deduplication, rate limits and heartbeats are specified in
[realtime-protocol.md](realtime-protocol.md).

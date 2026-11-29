# 0005 — Identity and sign-in

Status: Accepted
Date: 2026-11-29

## Context

Any CIATEC person should be able to sign in and create a room. CIATEC already runs an identity service
(`api.ciatec.org`: e-mail and password login returning a short-lived token, `GET /auth/me`). Event audiences must
still play without an account.

## Decision

- Domain entities `User` (id, display name, `isOperator`, status) and `UserIdentity` (`provider`, `subject`,
  unique pair). A person is identified by provider and subject, never by e-mail; the e-mail is not stored.
- **`ciatec` provider**, server side: the web app posts e-mail and password to `POST /api/v1/auth/sign-in`; the
  server calls the CIATEC login and `GET /auth/me`, upserts user and identity, and revokes the CIATEC refresh token
  at once. CIATEC tokens and the password live only in memory during the request. Sign-up is relayed the same way.
  CIATEC guest accounts are refused. `CIATEC_API_URL` must be HTTPS in production.
- **`local` provider**: e-mail and password hashed with Argon2id, accounts created only by `pnpm admin:create`.
  Used for development, E2E and as a fallback when the CIATEC API is unavailable
  (`503 IDENTITY_PROVIDER_UNAVAILABLE`).
- Our own session after sign-in: random token in an `HttpOnly`, `SameSite=Lax`, `Secure` (production) cookie,
  stored by SHA-256 hash, 12 h expiry, revoked on logout.
- Rate limits on sign-in: 5/min per client address, 5/min per e-mail from one address, 30/min per e-mail across all
  addresses.
- Any CIATEC role may create rooms. `isOperator` follows the CIATEC `ADMIN` role at each sign-in and only lets the
  user see hidden catalog entries; it never grants access to other users' rooms.
- The web app opens at sign-in; menu and catalog routes require a session (`401 UNAUTHENTICATED`).
- Joining through a QR Code, link or code needs no account: nickname only. A signed-in person's nickname is
  prefilled with the display name. Participants stay anonymous and are never linked to a user.

## Alternatives considered

- **Own public accounts** — needs e-mail verification and recovery, and makes us hold public passwords.
- **External OIDC provider** (e.g. Google) — a second account for CIATEC people.
- **Browser talking to the CIATEC API directly** — CORS changes and CIATEC tokens in the browser.

## Consequences

- Sign-in depends on `api.ciatec.org`; `local` accounts are the fallback.
- If the CIATEC API offers OIDC later, it becomes another provider entry, not a model change.
- Linking participants to users is revisited only when results across rooms are wanted.

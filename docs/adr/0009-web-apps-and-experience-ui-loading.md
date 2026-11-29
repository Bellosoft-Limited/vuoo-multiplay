# 0009 — Web apps and experience UI loading

Status: Accepted
Date: 2026-11-29

## Context

The same person on the same phone signs in, browses the menu, creates a room and may play. Big screens run full
screen on TVs and monitors. Game interfaces must load only when a room uses that game, without the apps importing
game code statically.

## Decision

**Two apps**

- `apps/web`: sign-in, experience menu, experience page with rooms, room creation, room settings, the creator's
  screen and the player screen. `react-router` with lazy routes, so the player route does not download the rest.
- `apps/display`: a separate full-screen app with pairing, connection and room states, no routing. Sizes scale with
  the viewport (`font-size: clamp(16px, 1.25vw, 48px)`); the screen never scrolls.
- In production both share one origin ([0013](0013-environments-and-deployment.md)); the Display shows the room's
  join QR Code built on the web app origin.

**Loading game UIs**

- Each app keeps a static registry `experienceKey → () => import(entrypoint)`. Vite emits one chunk per game,
  downloaded only when needed. Static imports of games and SDK subpaths other than `client` are refused by lint.
- Every UI entrypoint implements `mount(element, context) → unmount` from `@vuoo/experience-sdk/client`. The SDK
  experience client applies snapshots, presence, lifecycle, state and events and correlates commands with their
  ACK or error. The shell handles join, connection and reconnection notices; after join the game owns the screen.
- Game UIs are plain DOM (`createElement`, `textContent`, never HTML strings) with their own scoped styles, no
  React. Using React inside a game would need a lint change and a new ADR.
- The game configuration travels in the snapshot to every screen; it must never contain secrets.

**Room creation form and QR Code**

- The server exposes each game's `configurationSchema` as JSON Schema 2020-12; the web app builds the form from it.
  The server alone validates (`INVALID_CONFIGURATION`).
- QR Codes are SVG generated in the browser (`qrcode-generator`) from the public join URL only; print layout shows
  QR Code, URL and code.

## Alternatives considered

- **Separate apps for host and player** — the same person would jump between origins; duplicated shell logic.
- **Display inside the web app** — the big screen needs its own minimal, full-screen shell.
- **Runtime-loaded bundles per game** — infrastructure (bundle versioning, CSP, shared React) without removing
  the deploy, since server code is registered in code anyway.

## Consequences

- Adding a game means registering it in the server and in both app registries.
- A future move to runtime bundles (with third-party isolation) keeps the same `mount` contract.

# 0019 — Host actions also on the creator's big screen

Status: Proposed
Date: 2026-12-07
Supersedes: 0008 (where the platform shows host actions only)

## Context

[0008](0008-experience-presentation-and-open-room-runs-its-game.md) puts the game's host actions in the room
settings, which are a dialog on the experience page. Most games declare the big screen as the creator's screen
(`presentation.creator: 'display'`), and the host starts each round from a lobby with a host action (Start level,
New round). So the host leaves the big screen, opens the settings, runs the action and comes back, at every round, in
front of the players. The big screen on the creator's window already travels on a host connection; only the screen
itself is a Display that cannot send commands.

## Decision

- When the creator's screen is the big screen, the platform also offers the game's `hostActions` on it: a small
  "Game controls" button under the "back" button opens a panel with one button per action. The room settings keep
  offering them as before.
- The platform renders the panel and sends the command on the creator's host connection, the same path as the room
  settings. The big screen stays a Display: `context.viewer` is `{ participantId: null, isHost: false }` and its
  `sendCommand` refuses, as before.
- An action runs on one click unless the game declares `confirm`; then it asks with the game's confirmation copy. A
  refusal (`COMMAND_NOT_ALLOWED`) stays in the panel; a success closes it.
- The button is an icon, as narrow as "back", so it covers nothing beside the corner. It and "back" show in full
  when the screen opens and while the creator moves the pointer, touches the screen or presses a key, like a video
  player's controls. A few seconds after the last input they fade, so they stay out of the way during play. Hover,
  focus and an open panel show the button in full, with its name. Esc closes the panel.
- A paired Display has no host rights and shows none of this. When the creator's screen is the phone in host mode,
  the game draws its own host controls (`context.viewer.isHost`), so the platform adds nothing there.

The other room controls (visibility, join link and QR Code, pairing, restart, close) stay in the room settings only.

## Alternatives considered

- **The big screen sends host commands itself** — breaks "the Display only watches" and puts game controls inside
  each game; every game would draw and localize its own copy.
- **All room controls on the big screen** — restart and close are rare and destructive; a projector is the wrong
  place for them.
- **Keep host actions in the room settings only** — the host leaves the big screen at every round.

## Consequences

- No manifest or SDK change: every game with `hostActions` and a big-screen creator screen gets the controls.
- The panel opens over the top-left corner of the game while it is open; games keep that corner free of anything the
  host must see while starting a round.
- Revisit if a game needs host actions that depend on its phase (shown or hidden), which would need the game to say
  which apply now.

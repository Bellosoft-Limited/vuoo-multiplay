# 0008 — Experience presentation; an open room runs its game

Status: Accepted; the `optional` value of `presentation.display` superseded by 0016; where host actions are shown
superseded by 0019; the empty payload of host actions superseded by 0020
Date: 2026-11-29

## Context

Games differ: some need a big screen, some run on phones only, some gather players before each round. The host is
usually a signed-in person on a phone or in front of the big screen, who may also play. The core must stay
game-agnostic and the flow must be one click from the menu to a running game.

## Decision

**Manifest presentation**

- `presentation.display`: `required` | `optional` | `none`. The `display` entrypoint exists if and only if it is
  not `none`; with `none` no Display credential is issued and the phone renders the whole game.
- `presentation.creator`: the screen the creator sees when opening their room, `display` (the big screen, in the
  same browser window over the host's own connection) or `controller` (the phone screen in host mode). Default:
  `display` when there is one.
- `hostActions`: up to 8 commands declared with the `host` actor and an empty payload, with catalog keys for label
  and optional confirmation. The platform shows them in the room settings.

**One phone entrypoint**

- UI entrypoints are `controller` (always) and `display`. The mount context carries
  `viewer: { participantId | null, isHost }`, filled from the server snapshot, never from the URL or storage.
- A `host` command is accepted only from a connection whose credential carries host rights
  ([0004](0004-credentials-and-display-pairing.md)). When the owner plays too, one connection carries both rights.
- Room controls (visibility, join link and QR Code, pair another screen, restart, host actions, close) belong to the
  platform's room settings, never to a game.

**An open room is a running game**

- When a room session starts (open, restart, or server boot for rooms still open) the server starts the game
  without waiting for the big screen. Players who join land straight in the game.
- Joining is refused only when the room is full. `catalog.players.min` is informative.
- A game that needs everyone before a round keeps a lobby phase in its own state and starts the round with a host
  action (Stackles: "Start level").
- The host can still stop and start the game over HTTP (`POST /api/v1/admin/rooms/:roomId/experience/{action}`);
  a manual start waits for a connected Display when the game requires one. Screens receive `experience.*`
  lifecycle notices.

## Alternatives considered

- **Platform-wide rule (always a big screen)** — excludes phone-only games.
- **Separate Admin and Controller entrypoints** — two screens for one person; host mode in the same screen is
  simpler.
- **Platform Start button and a `lateJoin` flag** — rooms of some games would never start; the game's own lobby
  covers the need.

## Consequences

- New manifest fields are added only when a game needs them.
- A game that must refuse newcomers while a round runs would need a new ADR.

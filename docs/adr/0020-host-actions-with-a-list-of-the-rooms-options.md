# 0020 — Host actions with a list of the room's options

Status: Proposed
Date: 2026-12-08
Supersedes: 0008 (only the rule that a host action sends an empty payload)

## Context

A host action is a fixed button: a command with an empty payload and a label from the game's catalogs, at most 8 per
game ([0008](0008-experience-presentation-and-open-room-runs-its-game.md)), shown in the room settings and in Game
controls on the creator's big screen ([0019](0019-host-actions-on-the-creators-big-screen.md)). The same buttons show
in every room of the game.

In Fire x Water a room plays the ten built-in levels and then up to five levels the creator made in the room form,
and the host must be able to play any of them at any moment. One button per level does not fit: fifteen levels with
Start, Next and Restart level pass the limit of 8; the labels are fixed per game while the levels, and their names,
differ per room; and a room without levels of its own would show buttons for levels it does not have.

## Decision

- A host action may declare `choice: { label }`, a key of the game's catalogs. The platform shows a list beside the
  action's button, named by that label for screen readers (not shown); the button sends the command with
  `{ choice: value }`, the value of the chosen option. An action without `choice` sends an empty payload, as before.
  `confirm` works the same for both.
- The options belong to the room. The experience definition gives them with `hostActionOptions(configuration)`, which
  returns `{ [command]: [{ value, label, params? }] }`: pure, from the room's validated configuration. `label` is a key
  of the game's catalogs and `params` (strings and numbers) fill it, so content the creator typed, such as a level
  name, shows as typed and the rest in the creator's language. At most 50 options per action
  (`MAX_HOST_ACTION_OPTIONS`).
- The server gives a room's actions, with their options, to the room's owner only:
  `GET /api/v1/admin/rooms/:roomId/host-actions`, and `404 ROOM_NOT_FOUND` for anyone else (ADR-0003). The room
  settings and Game controls load them from there. An action with a choice and no options is left out.
- The SDK checks at registration that an action with a choice has `hostActionOptions`, and that the options of the
  default configuration have labels in the game's namespace and values the command's payload schema accepts
  (`INVALID_MANIFEST`, `manifest.hostActions.<n>.choice`). For each room the same checks apply; an action whose options
  break them, or whose function throws, is left out, so the platform never offers a value the command would refuse.
  The room's stored configuration is validated first, as the Runtime does on load: one the schema refuses gets no host
  actions, since the game would not load in that room.
- The game still decides. The payload schema checks the value and the game refuses an option that does not apply now
  (`COMMAND_NOT_ALLOWED`); the list is presentation only.
- SDK 1.7.

## Alternatives considered

- **One host action per option** (Fire x Water's "Level 1" to "Level 5") — the limit of 8, labels fixed per game, and
  buttons for options a room does not have.
- **Raise the limit of 8** — the same problems, and a crowded panel on the big screen.
- **Previous level and Next level** — works for any number of levels, but the host steps through levels instead of
  choosing one.
- **Options in the manifest** — static: they cannot follow the room's configuration.
- **Options from the game's public state** — the platform cannot read a game's state; every game would need a part of
  its state the platform understands.

## Consequences

- Any game can offer a choice, such as a level, a round or a word list, without one action per option and within
  the limit of 8.
- The options follow the configuration, which does not change after the room is created; they cannot follow the game's
  phase or state. Revisit when a game needs that, together with the trigger in ADR-0019 (actions that depend on the
  phase).
- Opening the room settings or Game controls makes one more request.

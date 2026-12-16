# 0022 — Host action lists that apply as soon as an option is picked

Status: Proposed
Date: 2026-12-14

## Context

A host action with a choice shows the room's options as a list beside the action's button, and the button sends the
chosen option ([0020](0020-host-actions-with-a-list-of-the-rooms-options.md)). That fits an action, such as playing a
level: the host picks, then acts.

Some choices need no second step. In Fire x Water the host sets the hearts each player has and the time limit of the
next levels, and picks the level to play. A button beside each list ("Set hearts", "Set time") adds a step that does nothing but
repeat the pick, and the Game controls panel closes after each one, so setting both takes two trips.

## Decision

- `choice` takes an optional `immediate: true` ([experience-sdk.md](../experience-sdk.md) §4).
- An immediate list has no button: picking an option sends the command with `{ choice: value }` at once. The list
  shows `choice.label` as its visible name; the action's `label` names the group and the notice after it runs.
- In the room settings it runs without the generic confirmation, unless the action declares `confirm`. In Game
  controls the panel stays open after it, so the host can set the next one.
- Everything else in 0020 holds: the options, `choice.current`, the payload and the game's authority.
- SDK version 1.9.

## Alternatives considered

- **Keep the button** — one more click per setting for no decision the pick did not already make.
- **Configuration fields** — settings in the room form cannot change while the room is open.
- **Infer it from the absence of `confirm`** — the game decides per list; an action that must not run on a mistaken
  pick keeps its button.

## Consequences

Settings become one pick in both places. A mistaken pick is sent at once, so `immediate` suits only choices the game
applies harmlessly (for example from the next level on). Revisit if a game needs an immediate list whose pick must
be confirmed every time.

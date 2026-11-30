# 0016 — Two presentation modes: with or without a big screen

Status: Accepted
Date: 2026-11-30
Supersedes: 0008 (the `optional` value of `presentation.display` only)

## Context

[0008](0008-experience-presentation-and-open-room-runs-its-game.md) gave `presentation.display` three values:
`required`, `optional` and `none`. No game uses `optional`, and it cannot do what its name promises: the Controller
is not told whether a Display is connected, so a phone cannot switch between "controls only" and "the whole game"
when a big screen comes or goes. A game declaring `optional` ends up rendering everything on the phone, as with
`none`, while still offering pairing.

What a phone shows is a game decision, not a platform mode.

## Decision

- `presentation.display` is `required` (the game has a big screen) or `none` (it has none). `optional` is refused
  with `INVALID_MANIFEST`.
- Everything else in 0008 stands: the `display` entrypoint exists if, and only if, the value is not `none`; a start
  by hand waits for a Display only with `required`; the creator's screen defaults to the big screen when there is
  one and to the phone in host mode otherwise.
- What the phone renders in each mode (controls only, or the shared view too) is decided by the game.
- SDK version 1.5.

## Alternatives considered

- **Keep `optional`** — a third mode that behaves like `none` plus pairing, with no game using it.
- **Keep `optional` and tell the Controller whether a Display is connected** — a protocol and SDK addition for a
  need no game has.

## Consequences

- Game authors choose between two clear cases; the template (`experiences/template`) covers both.
- A game that must adapt to a big screen coming and going needs a new ADR, with the presence of the Display in the
  client context.

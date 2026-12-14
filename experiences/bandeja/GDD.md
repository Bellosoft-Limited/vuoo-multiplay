# Bandeja Cooperativa — Game Design Document

Two players, one bar, one ball. Each player holds one end of the bar from their phone, and together they lift and
balance it to carry the ball into the lit hole on the big screen. Nobody scores alone.

- Ticket: CIAT-359.
- Built as a VUOO experience: [adding-a-game.md](../../docs/guides/adding-a-game.md),
  [experience-sdk.md](../../docs/experience-sdk.md). Starting point: `experiences/template`. Closest reference game:
  `experiences/superautorama` (server physics loop, analog input from the phone, configurable level).
- Visual reference: the mockup attached to the ticket (dark panel with holes, the bar across it, one gauge per
  player at each side, the pair's score and the clock on top). There is no Figma; the UI is tuned with the team
  after the MVP.

## 1. Overview and pillars

|              |                                                               |
| ------------ | ------------------------------------------------------------- |
| Genre        | Cooperation, coordination, dexterity                          |
| Players      | Exactly 2, on the same team                                   |
| Match length | 90 s by default (configurable)                                |
| Screens      | Big screen (panel, bar, ball) + one phone per player (slider) |
| Language     | `pt-BR` and `en-GB` UI catalogs; no game content to translate |

Pillars:

1. **Only together.** Each player moves only their own end. The ball rolls towards the lower end, so any move by
   one player changes the other's problem. What researchers study is fine synchrony between two people who only
   score together.
2. **One target at a time, higher each time.** One hole is lit; the others are traps. Progress is visible and
   rising.
3. **Parameters, not code.** Panels (hole positions, target order and obstacles) and speed come from the room
   configuration, so researchers can build levels by hand (with the panel editor) or generate them without a new
   release.
4. **No personal data.** Players are a side (left or right) and the nickname they typed.

## 2. Platform fit

| Item                  | Decision                                                      |
| --------------------- | ------------------------------------------------------------- |
| Key / namespace       | `vuoo.bandeja` / `bandeja`                                    |
| Package / folder      | `@vuoo/bandeja` / `experiences/bandeja`                       |
| CSS prefix            | `bdj-`                                                        |
| Title                 | "Bandeja Cooperativa" (`pt-BR`), "Cooperative Tray" (`en-GB`) |
| Presentation          | `{ display: 'required', creator: 'display' }`                 |
| Capabilities          | `multiplayer`, `controller` (no `pause`)                      |
| Catalog               | `players: { min: 2, max: 2 }`, `locales: ['pt-BR', 'en-GB']`  |
| Host actions          | Start match; Panel list; End match (with confirmation)        |
| Phone shows the panel | No (`SHARED_ON_PHONE = false`)                                |

**Seats and sides.** The first player to join takes the **left** end, the second the **right** end. A player keeps
their side for the whole room session, across reconnections. `players.max: 2` caps the seats, so a third person
cannot join; the next pair joins when the current one leaves the room. A seat freed by a leaving player goes to the
next player who joins.

| Side  | Icon               | Colour           |
| ----- | ------------------ | ---------------- |
| Left  | Arrow pointing `▶` | Orange `#E8731A` |
| Right | Arrow pointing `◀` | Violet `#8B5CF6` |

The icon is the arrow of that end's handle on the bar, pointing into the panel, drawn in code with SVG DOM calls
(`src/ui/sides.ts`) and shared by the phone and the big screen; the platform has no avatars. The two colours are
equally bright on the dark panel, so neither side looks like the main one.

**Operational note.** A player who closes the browser instead of leaving keeps the seat for the platform's
reconnection window (60 s, `REALTIME_RESUME_WINDOW_MS`). Event staff should ask pairs to leave the room from the
phone.

## 3. Core loop and match flow

```text
LOBBY ──Start match (host)──▶ COUNTDOWN ──3 s──▶ PLAYING ──time up / all targets──▶ RESULTS ──10 s──▶ LOBBY
  ▲                                              │                 │  ▲
  │                                              │      disconnect │  │ back + 3 s countdown
  │                                              │                 ▼  │
  │                                              │               PAUSED
  └──────── End match (host) / a player leaves ──┴─────────────────┘        (match discarded, no results)
```

- **Lobby.** The room opens here (the platform starts the experience when the room opens). The big screen shows the
  panel, the join QR Code (large), both seats and the room leaderboard (§8). The bar stays at the bottom: there is
  no practice before a match, and `end.set` is refused. The room's owner runs the game: only the host action
  **Start match** starts a match. It needs both seats filled and connected (otherwise `COMMAND_NOT_ALLOWED`). The
  phones have no button: with the pair seated, the phones and the big screen say they are waiting for the host.
- **Countdown.** 3-2-1-go. Both ends are **locked at the bottom**, so every pair starts from the same position.
  Every match starts from level 0: the levels of the previous match are forgotten, and the phone's slider returns
  to the bottom. Slider moves during the countdown are stored and apply from "go". At "go" the ball appears at the
  centre of the bar and the first target lights up. A disconnect during the countdown cancels it and returns to the
  lobby (the match is discarded with reason `disconnected`).
- **Playing.** The clock runs from `durationSec` down to zero. One target is lit at a time, in the order of the panel
  (§6). Ball in the lit target: +1 point and the next target lights up. Ball in any other hole (or off a side, with
  `openSides`): the ball is lost and the lit target stays the same (§5).
- **Paused.** If a player disconnects, physics and the clock freeze and every screen shows "Waiting for partner".
  When the player is back, a 3 s countdown runs and play resumes from the frozen state. The ends do not move during
  the pause or its countdown; slider moves are stored and apply when play resumes.
- **End.** The match ends when the clock reaches zero, or as soon as the last target is scored; then the remaining
  time is recorded.
- **Results.** Shown for 10 s: targets scored of the total, the bombs and points when a bomb went off (§6), and the
  remaining time when the pair completed the panel. Then
  back to the lobby; the pair stays seated and plays again when the host starts the next match.
- **Stages.** Every room can play the six presets of §6 as stages ("Stage 3 · Zigzag"), and a custom room also its
  own panel, listed last by its name ("Custom: Rocket", or "Custom" without a name). It starts on its own panel
  (`panelPreset`). The host action **Panel** is a list of these panels with a **Play this panel** button (ADR-0020;
  the list shows the panel played now): it plays the panel picked, from the lobby or over the results (which it
  closes into the lobby of the new panel), and is refused during a match. So a pair that completes a panel climbs to
  the next when the host says so, and the host may also go back or jump. When a seated player leaves the room, the
  pair is broken and the room goes back to its own panel, where the next pair starts.
  The obstacles and the open sides are those of the room configuration (§9), for every panel.
- **Discarded matches.** **End match** (host action with confirmation, from countdown, playing or paused) and a
  player leaving the room (explicit exit or the reconnection window expiring) end the match without results: it is
  not shown and does not enter the leaderboard. An interrupted match is not comparable with the others.

## 4. Controls

The phone is portrait. One large **vertical slider** fills most of the screen: the higher the thumb, the higher the
player's end of the bar.

- The slider has two markers:
  - the **thumb**: the height the player asks for (where the finger put it);
  - the **end marker**: the real height of the player's end, read from the public state, which "chases" the thumb
    (about 100 ms behind, §5) and stops at the tilt limit.

  The gap between the two tells the player how much they are lifting or lowering, and that the bar is held by the
  tilt limit.

- The thumb **stays where it is released**; it does not spring back. Tapping the track moves the thumb there.
- The phone sends `bandeja.end.set { level: 0..1000, seq }`. `0` is the lowest height, `1000` the highest.
- Sent only when the level changes; the client coalesces to at most 10 commands per second (100 ms minimum gap,
  latest value wins): the platform limit per participant. Same pattern as Super Autorama's
  `ui/input-sender.ts` (copied and adapted; a game never imports another game).
- The server keeps the last level per side and accepts only a higher `seq` (out-of-order and duplicate sends are
  ignored).
- Pointer handling follows Super Autorama and Stackles (`pointerdown`/`pointermove`/`pointerup`/`pointercancel`/
  `lostpointercapture` with pointer capture).
- The phone vibrates (`navigator.vibrate`, where supported) when the pair scores and when the ball is lost.

## 5. Physics

The server is the only authority: it simulates at a fixed 60 Hz step and publishes state at 30 Hz. The phone sends
only the height it asks for.

**Space.** The panel is a fixed virtual space of **1000 × 1200** (width × height). `x` grows to the right and `y`
grows **upwards from the bottom**, so "higher" is a larger `y` in the configuration as well. The big screen scales
and flips it to fit.

**Bar.** The bar spans the whole width: its left end is at `x = 0`, its right end at `x = 1000`. Its state is the
height of each end, `hL` and `hR`, between `BAR_MIN` and `BAR_MAX`. Each step:

- target height of a side: `BAR_MIN + level / 1000 × (BAR_MAX − BAR_MIN)`;
- each end moves towards its target by at most `max(BAR_SPEED × speed × dt, catchUp)` per step. `catchUp` is set
  for each side when its level arrives: the distance from the end to the new target divided by `INPUT_TICKS`, so the
  end gets there about when the phone's next level is due (100 ms, §4). The phone sends at most 10 levels per second;
  spreading each one over the gap to the next keeps the bar moving at the pace of the finger instead of jumping and
  waiting. `BAR_SPEED` is the floor, for small moves;
- **tilt limit**: `|hR − hL| ≤ MAX_TILT`. If the proposed move exceeds it, every end that moved **away** from the
  other is pulled back by an equal share until the difference is exactly `MAX_TILT`; an end that moved towards the
  other is never pulled back. So the end of whoever tries to pass the limit stops, and it does not drag the
  partner's end. At the limit the big screen draws the bar in a warning colour.

**Ball.** The ball rests on the bar. Its state is its horizontal position `x` and its speed `v` along the bar. With
`θ = atan2(hR − hL, 1000)`:

- `a = −G × speed × sin θ − FRICTION × v` (it rolls towards the lower end);
- `v = clamp(v + a × dt, −V_MAX, V_MAX)`; `x += v × cos θ × dt`;
- its centre is on the bar at `x`, raised by `BALL_R + BAR_THICKNESS / 2` along the bar's normal.

**Sides.**

- `openSides: false` (default): walls. When the ball's edge reaches `x = BALL_R` or `x = 1000 − BALL_R`, it bounces
  back with `v = −v × WALL_RESTITUTION`. It never leaves the bar.
- `openSides: true`: no walls. When the ball's centre passes an end (`x < 0` or `x > 1000`), it is lost
  (cause `side`).

**Barriers** (obstacles, §6). A barrier is a vertical rail `BARRIER_HALF × 2` wide. When the ball's centre comes
within `BALL_R + BARRIER_HALF` of it, the ball is pushed back to the side it came from (to the nearer side when the
bar carried it into an end of the barrier from above or below) and, if it was rolling into the barrier, bounces with
`v = −v × BARRIER_RESTITUTION`. The bar itself passes the barriers: they stand on the panel, like the holes. Barriers
are checked before the walls.

**Capture.** The ball falls into a hole whenever its centre passes over the hole, whatever its speed: when the
segment its centre moved along during the step comes within `holeRadius` of the hole's centre. The segment check
covers both rolling and being carried up or down by the bar, so a fast ball cannot skip a hole. Bombs and moving
holes (§6) capture the same way, with the same radius; a moving hole is checked where it is at the end of the step.

- Lit target: +1 point (event `target.scored`), the next target lights up, and a new ball appears at once on the bar
  right under the scored hole (at its `x`, where the bar is). If that was the last target, the match ends.
- A scored target is **closed** for the rest of the match: the ball rolls over it without falling in, so the new
  ball does not drop back into it.
- Any other hole: the ball is lost (cause `hole`).
- A bomb: the ball is lost (cause `bomb`) and the pair loses 1 point while it has one; the score never goes below 0.
- A moving hole: the ball is lost (cause `mover`), as in a trap.

**Spawn protection.** A ball that appears with its centre over an open hole or a bomb is **protected from that one only**: it does
not fall into it. Every other hole captures it as usual. The protection ends at the first of:

- the ball's centre is no longer over that hole: from then on it is an ordinary ball;
- `SPAWN_GRACE_MS` pass with the ball still over that hole: it falls into it under the capture rule (lost in a trap;
  a point in the lit target, which the pair "kept" there).

A ball that appears clear of every open hole is never protected. The protection cannot be used to cross traps: it
covers only the hole the ball appeared over, and only until the ball leaves it. Balls appear at the bottom (go, after
a loss) or under a closed target, so in practice only a ball the bar carried to the very edge of a scored hole lands
over a neighbouring hole; the protection is the safety net for that case.

**Lost ball.** No ball is in play until **both ends are in the bottom zone** (`hL ≤ BOTTOM_ZONE` and
`hR ≤ BOTTOM_ZONE`); meanwhile the screens ask to lower the bar and say why: "Hole N was not the target" (and the big
screen rings that trap in red) or "The ball fell off the end". Once both have stayed down for `SPAWN_DELAY_MS`
in a row, the new ball appears at the centre of the bar; an end leaving the zone restarts the wait. The lit target stays the same; the only penalty is the time lost. No hole
lies in the bottom band (§6), so a ball after a loss never appears over a hole.

**Time.** All times are in server simulation time (steps × 1000 / 60), counted from "go". The clock does not run
while paused.

Starting values (all constants in `rules/physics.ts`, tuned in playtests; units are virtual pixels):

| Constant           | Start value | Notes                                            |
| ------------------ | ----------- | ------------------------------------------------ |
| `BAR_MIN`          | 60 px       | Lowest end height                                |
| `BAR_MAX`          | 1140 px     | Highest end height                               |
| `BAR_SPEED`        | 800 px/s    | Floor speed of an end, at `speed` 1              |
| `INPUT_TICKS`      | 6 steps     | 100 ms: the phone's minimum gap between levels   |
| `MAX_TILT`         | 500 px      | About 42% of the panel height (about 27°)        |
| `BAR_THICKNESS`    | 12 px       |                                                  |
| `BALL_R`           | 18 px       |                                                  |
| `G`                | 900 px/s²   | At the tilt limit the ball gains about 400 px/s² |
| `FRICTION`         | 0.6 /s      | Linear damping                                   |
| `V_MAX`            | 900 px/s    | 15 px per step: no tunnelling past a 24 px hole  |
| `WALL_RESTITUTION` | 0.3         |                                                  |
| `BOTTOM_ZONE`      | 120 px      | Both ends at or below it count as "down"         |
| `SPAWN_DELAY_MS`   | 500 ms      |                                                  |
| `SPAWN_GRACE_MS`   | 3000 ms     | Spawn protection                                 |
| `BARRIER_HALF`     | 8 px        | Half the width of a barrier                      |
| `BARRIER_RESTITUTION` | 0.4      |                                                  |
| `MOVER_SPEED`      | 150 px/s    | How fast a moving hole slides, at `speed` 1      |

`speed` (§9) multiplies `G`, `BAR_SPEED` and `MOVER_SPEED`: above 1 the whole game is faster and harder. It does
not change `catchUp`, which follows the finger.

## 6. Panel model

**Panel.** A panel is a list of holes with one radius for all of them, the order in which targets light up, and its
obstacles:

```json
{
  "holeRadius": 30,
  "holes": [
    [250, 380],
    [700, 420],
    [480, 560],
    [180, 700],
    [820, 760],
    [500, 900]
  ],
  "targets": [1, 3, 5],
  "bombs": [[800, 1000]],
  "barriers": [[350, 760, 900]],
  "movers": [[1100, 200, 700]]
}
```

- `holes`: `[x, y]` of each hole's centre, in the 1000 × 1200 space (`y` from the bottom), whole numbers.
- `holeRadius`: the radius of every hole.
- `targets`: indices into `holes` (0-based), in the order they light up. Every other hole is a trap. Targets do not
  have to rise; the presets rise.
- `bombs`, `barriers`, `movers` (optional): the obstacles below.

**Obstacles.** A match plays a panel's obstacles only when the room turns `obstacles` on (§9); off, the panel is its
holes and targets alone. The checkbox applies to every panel, the custom one included, so the same panel can be played
with and without them.

| Obstacle    | Written as                 | In play                                                                          |
| ----------- | -------------------------- | -------------------------------------------------------------------------------- |
| Bomb        | `[x, y]`                   | A hole that takes the ball and 1 point (never below 0); radius `holeRadius`      |
| Barrier     | `[x, bottom y, top y]`     | A vertical rail the ball bounces off (§5); the ball goes over or under it        |
| Moving hole | `[y, left x, right x]`     | A trap that slides along its track at `MOVER_SPEED × speed`, starting at the left end, in match time (it stands still in the lobby and while paused) |

Bombs and moving holes have no number on the panel: players name them by what they are.

**Validation** (thresholds in `PANEL_LIMITS`, `src/rules/panel.ts`; refused at room creation with
`INVALID_CONFIGURATION`, from a `superRefine` that `src/index.ts` adds to the configuration schema):

- 1–60 holes; `holeRadius` an integer from 24 to 50 (larger than the ball, so it can fall in);
- 1–30 targets, distinct, each a valid index;
- every hole entirely inside the panel horizontally (`holeRadius ≤ x ≤ 1000 − holeRadius`) and reachable
  (`y ≤ BAR_MAX`, `y + holeRadius ≤ 1200`);
- every hole entirely above the **bottom band** (`y − holeRadius ≥ 240`), where the ball appears after a loss;
- the edges of any two holes at least 20 px apart (no overlapping holes);
- at most 20 bombs, 12 barriers and 6 moving holes. Bombs follow the rules of holes. A barrier is 60–480 long, at
  least 80 from each side of the panel and above the bottom band. A moving hole's track is at least 120 long and
  inside the panel, reachable and above the band at every point;
- the edges of holes, bombs and moving holes' tracks (as swept by the hole) at least 20 apart; a barrier at least 50
  from the edge of any of them, and two barriers at least 60 apart, so the ball always fits between pieces.

Obstacles are validated even when `obstacles` is off.

Each issue has a stable `code` and an English `message`, a diagnostic for developers. The platform answers an invalid
configuration with the field path only.

**Presets.** Six built-in panels in `rules/panels/`, from the fewest targets to the most, each validated by tests with
and without its obstacles. Targets rise in all six. The form lists them by number and name; there are no difficulty
labels.

| Preset             | Form label (pt-BR / en-GB)        | Holes | Radius | Targets | Bombs | Barriers | Moving holes |
| ------------------ | --------------------------------- | ----- | ------ | ------- | ----- | -------- | ------------ |
| `warmup`           | 1 · Aquecimento / Warm-up         | 9     | 36     | 4       | 1     | 1        | 0            |
| `stroll`           | 2 · Passeio / Stroll              | 13    | 34     | 5       | 2     | 1        | 1            |
| `zigzag` (default) | 3 · Zigue-zague / Zigzag          | 18    | 32     | 7       | 2     | 2        | 1            |
| `climb`            | 4 · Escalada / Climb              | 29    | 30     | 9       | 3     | 2        | 1            |
| `maze`             | 5 · Labirinto / Maze              | 34    | 28     | 11      | 4     | 2        | 2            |
| `finale`           | 6 · Grande final / Grand finale   | 50    | 26     | 13      | 5     | 3        | 1            |

The coordinates are reviewed in the playtest (O2).

**Custom panels.** With `panelPreset: 'custom'`, the `panel` field must hold a panel. A panel with any preset other
than `custom` is refused, so a pasted panel is never silently ignored; with a preset, `panel` is `null` (a missing
`panel` reads as `null`). The form marks it required, so its title shows without "(optional)", and the editor writes
`null` when nothing is drawn. A custom panel may have a `name` (1–40 characters, trimmed): the room's Panel list and
the big screen's stage show it.

**Panel editor** (`ui/panel-editor.ts`, the `panel` editor of the `editors` entrypoint, ADR-0017). The room-creation
form shows it in place of the `panel` field's JSON (the form's toggle still shows the JSON):

- With a preset selected, only the field's title ("Panel preview") and a read-only preview of the preset, with its
  obstacles when `obstacles` is on. With `openSides` on, the preview (and the custom panel) shows the dashed open
  edges, as the big screen does.
- With Custom, the editing controls, their help and the empty panel. The creator picks what to place (Target, Hole, Bomb, Barrier, Moving hole) and clicks
  the panel; positions snap to a 10 px grid and are kept where the piece may be. A barrier or a track is drawn by
  dragging from where it is pressed (a click gives the default size, 160 and 300). Dragging a piece moves it; dragging
  an end of a barrier or of a track stretches it. With Target, a click on a hole makes it the next target; with Hole,
  a click on a target turns it back into a hole. Right-click or Erase removes. A slider sets the hole size; "Start
  from a ready-made panel" copies a preset or a saved panel to edit; Clear empties it.
- **Undo** and **Redo** step through the last 100 changes of the drawing (a drag and a slide of the hole size are one
  change each); Ctrl+Z (Cmd+Z) and Ctrl+Y or Ctrl+Shift+Z do the same while the editor has focus (a click on the
  board gives it focus), except in a text field, which keeps its own undo. The name is not part of the history.
- **Name and saved panels** (`ui/saved-panels.ts`). Below the board, **Panel name** names the room's panel (§6,
  "Custom panels"). **Save panel** keeps the drawing in the browser's local storage under that name (saving an
  existing name replaces it, after a confirmation in the editor); **Delete saved panel** removes the saved panel of
  that name. Saved panels appear in "Start from", by name, sorted, and bring their name. They are the creator's own,
  in that browser only: the server never sees them, and a room uses a copy made when the panel was picked, so
  changing or deleting a saved panel later changes no room. Up to 50 panels. An unreadable store reads as empty.
- Targets are ringed and numbered in the order they light up. Every change runs `validatePanel`: the issues are listed
  in the form's language and ringed on the board. Counts of every piece are shown.
- A note says when the drawn obstacles stay out of the match because `obstacles` is off, and another, with a Discard
  button, when the field holds a drawing while the preset is not Custom.

The editor only helps to fill the field: the server validates the configuration.

## 7. Screens

### Big screen (`ui/display.ts`)

Layout after the mockup:

- **Top bar**: both side icons and "Left nickname & Right nickname · cooperative mode" on the left; "Pair's score"
  and the score in the middle; the stage ("Stage 3 · Zigzag", or the custom panel's name), a "Speed ×1.0" badge and the
  clock (`m:ss`) on the right.
- **Side columns**: for each side, a card with the icon and the nickname ("Left end free" / "Right end free" while
  the seat is empty). A disconnected player's card is dimmed.
- **Gauges**: on each side of the panel, a vertical gauge with a marker at that end's current height. It spans the
  bar's travel, so the marker is level with the end of the bar it shows.
- **Panel** (centre, a canvas) inside a **frame**: a rail on top and at the bottom, and on the sides the walls the
  ball bounces off. With `openSides` the frame has no side walls, and the panel's edges are dashed in red. In the
  panel: the holes, drawn with depth (a raised rim and a dark well), each with its number centred in it (1, 2, 3… in
  the panel's order: bottom row first, left to right in the presets) so players can tell each other which hole they
  mean; the lit target with a pulsing ring and a "Target"
  label; scored targets closed, green with a check; the obstacles (§6): bombs as a hot, orange-rimmed hole with a
  bomb and a lit fuse in it, barriers as metal rails, moving holes as pink-rimmed holes sliding along a dashed track;
  the bar with a triangle handle at each end (warning colour at the tilt limit); the ball. A protected ball (§5)
  blinks, with a ring around it that closes as its protection runs out.
- **Effects** (from the events, drawn as late as the interpolated panel): a point pops a green ring out of the scored
  hole and a "+1" that rises and fades, and the pair's score in the top bar pops; a ball lost in a trap, a bomb or a
  moving hole slides into it and shrinks away while a red ring bursts out of it, and what took it keeps a red ring
  until a new ball is in play; a bomb also goes off with a yellow flash and an orange ring, and the point it took
  rises as a red "−1"; a ball lost off a side drops out past it.
- **Sound**: the big screen is the only screen with sound, synthesised with Web Audio (no audio files): a music-box
  waltz in the lobby and a light marimba groove (bossa bass, woodblock clave) during play (silence during countdowns,
  pauses and results); a beep for each of 3, 2, 1 and a higher one for "Go!", at the start and on resuming; a cheerful
  rising arpeggio for a point; a falling whistle and a thud for a lost ball; a fuse hiss and a deep boom for a bomb; a
  fanfare when the pair scores every
  target. Browsers start audio only after a gesture, so a button in the right column says "Click to turn the sound on"
  until then; afterwards it mutes and unmutes. Any click or key on the page also turns a blocked sound on, but never
  undoes a mute.
- **Overlays**: countdown 3-2-1-go; "Hole N was not the target! Lower the bar" (or "The ball fell off the end!",
  "Boom! A bomb took the ball." or "The moving hole took the ball!", each followed by "Lower the bar") in the bottom
  band while a lost ball waits; "Waiting for partner" while paused; results (with "Bombs: N · Points: P" when a bomb
  went off).
- **Lobby**: the join QR Code large (from `context.join` with `createJoinQr`), the two seats (empty, joined or
  offline), a hint (scan the QR Code; with the pair seated, "waiting for the host to start the match")
  and the room leaderboard (§8). During a match the QR Code is small in a corner.
- Interpolates the published states about 45 ms in the past for smooth motion (as Super Autorama and Stackles do).
- The panel geometry is not sent in the state: the state names the panel played now (`panel`), and the big screen
  resolves it from the configuration (`context.configuration`) with the same `rules/` code as the server.

### Phone (`ui/controller.ts`)

The background is the player's side colour, with the side icon. It shows:

| State              | Phone shows                                                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lobby, alone       | "You hold the left/right end", waiting for a partner                                                                                                                  |
| Lobby, pair seated | "Your partner: nickname" and "Waiting for the host to start the match" (or that the partner is offline)                                                               |
| Countdown          | The countdown over the whole phone; the slider is already live (stored until "go")                                                                                    |
| Playing            | The slider (§4), score and clock                                                                                                                                      |
| Paused             | A grey overlay over the whole phone with a clock icon and "Waiting for your partner", then the resume countdown; the slider stays live under it (stored until resume) |
| Results            | Targets scored of the total, and the remaining time (or the bombs and points when a bomb went off), until the lobby returns                                           |

- **Overlays** (countdowns, waiting for a partner) and the warning to lower the bar ("Not the target!", "The ball fell
  off the end!", "Boom! A bomb!" or "The moving hole got it!", each followed by "Lower the bar") float over the phone: they never take room from the slider, and
  touches go through them to it.
- **Slider**: a fixed margin from the header and the bottom edge; the thumb travels inside the track, never past
  its ends.

Every string goes through `context.t()`.

## 8. Results and leaderboard

- **Match result**: points (targets scored minus the points bombs took), targets scored and total, bombs, whether the
  panel was completed, the remaining time when it was, and the time of the last point.
- **Room leaderboard**, for the room session, shown on the big screen in the lobby and on the results. One entry
  per finished match: a pair that plays again gets a new entry each time. Order:
  1. the higher stage first (§3, "Stages"): the pair that climbed further;
  2. on the same stage, matches that scored every target first, by more points (bombs take points), then by more
     remaining time;
  3. then the others by more points;
  4. equal points: the earlier last point first.

  Each entry shows its stage ("–" for the custom panel, which ranks with stage 1), both nicknames, the score and the remaining time when completed. When a player of the pair leaves
  the room, the pair's entries keep their numbers but lose the nicknames and ids (ADR-0012: a departed player is
  removed from the public state); the screens show "Pair N" instead, numbered in the order pairs first appeared, so
  every entry of the same pair shows the same N. It resets when the room restarts. The speed, obstacles and sides are
  fixed for the room, so the entries differ only by their stage. The big screen shows the top 10.

## 9. Configuration

One flat `configurationSchema` (strict Zod object) in `src/contracts.ts`, so the room-creation form can render it. The
form shows the fields in this order. Empty fields take the defaults. Each field's label and help
(`.meta({ title, description })`) and each option's label (`x-vuoo-option-labels`) are keys of the game catalogs,
`bandeja.config.<field>.title`, `.description` and `.option.<value>` (ADR-0018); `panel` has a title only, since its
editor shows its own help. The conformance test checks that every key exists in both locales.

| Field         | Form input               | Default   | Range / values                                          |
| ------------- | ------------------------ | --------- | ------------------------------------------------------- |
| `panelPreset` | enum                     | `zigzag`  | the six presets of §6, `custom`                         |
| `panel`       | panel editor (§6)        | `null`    | §6; a panel if, and only if, `panelPreset` is `custom`  |
| `obstacles`   | boolean                  | `false`   | Plays the panel's bombs, barriers and moving holes (§6) |
| `openSides`   | boolean                  | `false`   | The ball is lost when it rolls off an end of the bar    |
| `durationSec` | integer                  | 90        | 30–300                                                  |
| `speed`       | number                   | 1.0       | 0.5–2.0; multiplies ball gravity and bar floor speed    |

Difficulty levels are combinations of these fields; there is no separate difficulty field.

## 10. Commands, events and state

| Name                      | Kind                  | Actor       | Payload                                                                                 |
| ------------------------- | --------------------- | ----------- | --------------------------------------------------------------------------------------- |
| `bandeja.end.set`         | command               | participant | `{ level: int 0..1000, seq: int ≥ 0 }`                                                  |
| `bandeja.match.start`     | command (host action) | host        | `{}`                                                                                    |
| `bandeja.match.end`       | command (host action) | host        | `{}`                                                                                    |
| `bandeja.panel.play`      | command (host list)   | host        | `{ choice: preset name \| 'custom' }`                                                   |
| `bandeja.match.started`   | event                 | —           | `{ matchId, left: participantId, right: participantId }`                                |
| `bandeja.target.scored`   | event                 | —           | `{ matchId, target: int, hole: int, elapsedMs }`                                        |
| `bandeja.ball.lost`       | event                 | —           | `{ matchId, cause: 'hole' \| 'side' \| 'bomb' \| 'mover', hole: int \| null, penalty: int, elapsedMs }` |
| `bandeja.match.finished`  | event                 | —           | `{ matchId, score, targetsScored, targetsTotal, bombs, completed, remainingMs \| null, lastScoreMs \| null }` |
| `bandeja.match.discarded` | event                 | —           | `{ matchId, reason: 'host' \| 'left' \| 'disconnected' }`                               |

Rejections (`COMMAND_NOT_ALLOWED`): `end.set` from a player without a seat, or outside countdown, playing and paused;
`match.start` outside the lobby or without both seats filled and connected; `match.end` in the lobby or the
results; `panel.play` during a match (countdown, playing, paused) or with a panel the room does not have (`custom`
in a preset room). Its list comes from `hostActionOptions` (ADR-0020): the presets by their form labels and, in a
custom room, `custom` by its name; `choice.current` names the public-state field `panel`.

Events are for the screens (effects, vibration); the public state alone must be enough to draw the match.
`match.started` is emitted when the countdown begins; "go" is the phase change to `playing`. In `target.scored`,
`target` is the index of the scored target in the panel's `targets` (0 for the first) and `hole` its index in
`holes`; screens show "Target N" as `target + 1`. In `ball.lost`, `hole` is the index of what took the ball in the
panel's `holes`, `bombs` or `movers`, by `cause` (`null` off a side), and `penalty` the points it took (1 for a bomb
while the pair had a point, else 0).

**No telemetry in this phase.** Research metrics will be defined by the researchers; there are no metrics events or
input logs now. The rules keep the ends, the ball and the levels per step, so recording can be added later without
changing them.

**State.** Public state, defined in `src/contracts.ts` (positions as integers): phase (`lobby`, `countdown`,
`playing`, `paused`, `results`), match id, tick, the countdown and resume end ticks, the clock (remaining ms), the
panel played now (`panel`: a preset name or `custom`), the seats (participant id, nickname, online, per side), `hL` and `hR`,
whether the bar is at the tilt limit, the
ball (`x`, `y`, and the tick its protection ends, if protected) or `null` with the "lower the bar" flag and the trap that
took it (`lostCause` and `lostHole`, `null` when it went off a side), the lit target index (also the number of
targets scored), the points and targets total, the match time played in ticks (where the moving holes are), the
result and the top 10 of the leaderboard. Private state per player: side, phase and match id: enough for a
reloaded phone to resume. The phone reads everything else, its end's real height and the result included, from the
public state.

## 11. Architecture mapping

Copied from `experiences/template` and renamed (`template` → `bandeja`, `Template*` → `Bandeja*`, `tpl-` → `bdj-`).

```text
experiences/bandeja/src/
├── index.ts                 # manifest (§2), commands, events, create(); panel validation in the configuration
├── contracts.ts             # configuration schema (§9), command/event schemas (§10), wire state
├── catalogs.ts, locales/    # pt-BR, en-GB
├── assets/                  # icon.svg (catalog)
├── rules/                   # pure: no timers, DOM or I/O
│   ├── panel.ts             # panel model, PANEL_LIMITS, validatePanel
│   ├── panels/              # the six presets, written as rows of holes plus obstacles (`rows.ts`)
│   ├── physics.ts           # one 60 Hz step: ends, tilt limit, ball, barriers, walls, capture; moving holes
│   ├── match.ts             # lobby → countdown → playing ⇄ paused → results; seats, panel list, end rules
│   └── leaderboard.ts       # one entry per match, ranking, pair numbering
├── server/bandeja.ts        # Experience adapter: injected scheduler and clock, commands, publishing
├── ui/
│   ├── display.ts           # mount() of the big screen
│   ├── display-view.ts      # HUD: top bar, side columns, gauges, QR Code, leaderboard, overlays; effects and sound
│   ├── display-model.ts     # pure: interpolation buffer, ~45 ms in the past
│   ├── configuration.ts     # the room configuration, as the screens read it
│   ├── scene.ts             # pure: (panel, state, effects, time) → Scene
│   ├── renderer.ts          # Renderer interface
│   ├── canvas2d-renderer.ts # the only Renderer for now
│   ├── editors.ts           # `editors` entrypoint: the panel editor of the room-creation form
│   ├── panel-editor.ts      # the panel editor: tools, board, preview, issues, undo and redo, name, saving (§6)
│   ├── panel-editor-model.ts # pure: place, move, stretch, erase, toggle targets, board → panel coordinates
│   ├── saved-panels.ts      # the creator's named panels in local storage (§6)
│   ├── controller.ts        # mount() of the phone
│   ├── controller-model.ts  # pure: snapshot → phone screen (§7)
│   ├── controller-view.ts   # the phone: slider, messages, vibration
│   ├── input-sender.ts      # coalesced level sending (§4)
│   ├── sound-board.ts       # the big screen's effects and music, synthesised with Web Audio (§7)
│   ├── sound-cues.ts        # pure: which countdown cue and which music for each state (§7)
│   ├── sides.ts             # side colours and arrow icons, drawn in code
│   ├── icons.ts             # SVG drawing helper and clock icon
│   └── dom.ts               # plain-DOM helpers and the clock format
└── conformance.test.ts
```

- The server loop follows Super Autorama: `setInterval` behind an injected `Scheduler`, a fixed-step accumulator
  with bounded catch-up, and timers cleared in `stop()` and `dispose()`. Tests drive it with a fake clock.
- Rendering seam as in Super Autorama §12: `ui/scene.ts` is pure and unit-tested; the canvas 2D renderer draws it.
  A rendering library would need an ADR.
- Registration: `apps/server/src/experiences.ts`, `apps/web/src/experiences.ts` (controller, display and editors),
  `apps/web/src/experience-catalogs.ts`, `apps/display/src/experiences.ts`; and `@vuoo/bandeja` as a `workspace:*`
  dependency of `apps/server`, `apps/web`, `apps/e2e` and `apps/display`.

## 12. Delivery

1. This GDD, reviewed before any code.
2. One pull request for the MVP, in commits by layer: skeleton (copy, rename, registered as `hidden`) → rules →
   server → phone → big screen → locales, `listed` in the menu and E2E. The game appears in the menu only in the
   last commit.

**Next**: a radius per hole, UI tuning with the team, and a **queue of pairs**: the next pair waits
in the room while one plays, and takes the seats when it leaves. The queue needs its own design (`players.max`
grows beyond 2, so seats and the waiting list become game rules), and it is the natural place to revisit keeping
pairs' nicknames on the leaderboard after they leave, which ADR-0012 does not allow today. Each new optional field
is a minor version.

**Out of scope**: research metrics (defined by the researchers later) and a leaderboard across rooms or events (a
platform feature).

## 13. Open questions

- **O1 — physics constants.** All values in §5 are starting points, tuned in playtests.
- **O2 — preset layouts.** Coordinates are designed during implementation and reviewed in the playtest.

## 14. Acceptance checklist

### MVP

- [ ] The creator opens a room; the big screen shows the `zigzag` panel, the QR Code and two empty seats.
- [ ] The first phone takes the left side (orange), the second the right (violet); a third cannot join; sides are kept
      across reconnection.
- [ ] Only Start match (host) starts a match, never with one seat empty or a player offline; with the pair seated
      the phones (which have no button) and the big screen wait for the host.
- [ ] During the countdown the ends stay at the bottom; the slider moved during it applies from "go".
- [ ] Each phone moves only its end, which follows the thumb about 100 ms behind and keeps moving smoothly between
      the phone's sends; the slider shows the thumb and the real end height.
- [ ] The tilt limit stops the end that tries to pass it, without moving the partner's end; the bar shows it.
- [ ] The ball rolls towards the lower end and bounces at the walls; with `openSides` it is lost off an end.
- [ ] Ball in the lit target: +1 (a "+1" pops on the big screen with a cheerful sound), next target lit, phones
      vibrate; the new ball appears under the scored hole, which stays closed (the ball rolls over it). Ball in
      another hole: lost (it falls in with a sound, and the trap is ringed in red), "Hole N was not the target! Lower
      the bar", a new ball only when both ends are down; same target.
- [ ] The panel has a frame with walls on the sides; with `openSides` the side walls are gone.
- [ ] A ball that appears over an open hole blinks with a closing ring and does not fall into that hole; it becomes
      ordinary once it leaves the hole, falls into it after 3 s still over it, and falls into any other hole as
      usual. A ball that appears clear of open holes does not blink.
- [ ] Every hole shows its number; the lit target reads "Target".
- [ ] The match ends at zero or when the last target is scored, recording the remaining time; results for 10 s,
      then the lobby.
- [ ] A disconnect pauses physics and clock; the return resumes after 3 s. A player leaving, or End match,
      discards the match.
- [ ] The leaderboard lists every finished match, orders them as in §8 and shows "Pair N" after a pair leaves.
- [ ] In the lobby the bar stays at the bottom whatever the sliders do.
- [ ] All six presets render; an invalid `custom` panel is refused at room creation.
- [ ] `durationSec`, `speed` and `openSides` change the match as specified.
- [ ] Conformance suite (`runExperienceConformance`), `rules/` unit tests, server tests with a fake clock, and an
      E2E in both locales pass.

### Panels and obstacles

- [ ] The form lists six panels by number and name, from the fewest targets to the most, plus Custom.
- [ ] With Obstacles on, every panel shows and plays its bombs, barriers and moving holes; off, none of them.
- [ ] A bomb takes the ball and 1 point (never below 0), goes off with its sound and a red "−1"; the screens say it
      was a bomb; results show the bombs and points.
- [ ] The ball bounces off a barrier and passes over or under it; a moving hole slides along its track and takes the
      ball like a trap; both screens say so.
- [ ] The panel editor previews the selected preset; with Custom, the mouse places, moves, stretches and removes
      targets, holes, bombs, barriers and moving holes, sets the target order and the hole size, starts from a preset
      or a saved panel, and lists and rings what is wrong.
- [ ] Undo and Redo (buttons, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z) step through the drawing's changes; a drag and a slide
      of the hole size are one change each; a new change empties Redo.
- [ ] A drawing saved by name appears in Start from after a reload, in the same browser, and brings its name; saving
      a name already saved asks first; a saved panel can be deleted.
- [ ] The editor shows only the "Panel preview" title and the preview with a preset; the form lists Panel, Panel
      preview, Obstacles, Open sides, Match length and Speed.

### Stages

- [ ] A room starts on its own panel; the host's Panel list offers the six presets and, in a custom room, the custom
      panel by its name, and plays the one picked from the lobby or the results, never during a match; the big
      screen draws the new panel and names the stage.
- [ ] A seated player leaving brings the room back to its own panel.
- [ ] The leaderboard ranks the higher stage first and shows each entry's stage.

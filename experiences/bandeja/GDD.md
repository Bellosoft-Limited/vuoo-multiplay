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
3. **Parameters, not code.** Panels (hole positions and target order) and speed come from the room configuration,
   so researchers can build levels by hand or generate them without a new release.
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
| Host actions          | Start match; End match (with confirmation)                    |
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
LOBBY ──both Ready, or Start match (host)──▶ COUNTDOWN ──3 s──▶ PLAYING ──time up / all targets──▶ RESULTS ──10 s──▶ LOBBY
  ▲                                              │                 │  ▲
  │                                              │      disconnect │  │ back + 3 s countdown
  │                                              │                 ▼  │
  │                                              │               PAUSED
  └──────── End match (host) / a player leaves ──┴─────────────────┘        (match discarded, no results)
```

- **Lobby.** The room opens here (the platform starts the experience when the room opens). The big screen shows the
  panel, the join QR Code (large), both seats and the room leaderboard (§8). The bar stays at the bottom: there is
  no practice before a match, and `end.set` is refused. Each phone has a **Ready** toggle; a
  player may take it back while in the lobby. When both seated players are connected and ready, the countdown
  starts. The host action **Start match** starts it without waiting for Ready, but still needs both seats filled
  and connected; otherwise it is `COMMAND_NOT_ALLOWED`. Ready survives a dropped connection (the private state
  survives a reconnection), so when a ready player comes back to a ready partner, the countdown starts. Ready flags
  are cleared when a match starts, so each match needs a new Ready.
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
- **Results.** Shown for 10 s: score, targets total, and the remaining time when the pair completed the panel. Then
  back to the lobby; the pair stays seated and may play again by pressing Ready.
- **Discarded matches.** **End match** (host action with confirmation, from countdown, playing or paused) and a
  player leaving the room (explicit exit or the reconnection window expiring) end the match without results: it is
  not shown and does not enter the leaderboard. An interrupted match is not comparable with the others.

## 4. Controls

The phone is portrait. One large **vertical slider** fills most of the screen: the higher the thumb, the higher the
player's end of the bar.

- The slider has two markers:
  - the **thumb**: the height the player asks for (where the finger put it);
  - the **end marker**: the real height of the player's end, read from the public state, which "chases" the thumb
    at the bar's speed and stops at the tilt limit (§5).

  The gap between the two tells the player how much they are lifting or lowering, and that the bar is held by the
  tilt limit.

- The thumb **stays where it is released**; it does not spring back. Tapping the track moves the thumb there.
- The phone sends `bandeja.end.set { level: 0..1000, seq }`. `0` is the lowest height, `1000` the highest.
- Sent only when the level changes; the client coalesces to at most 10 commands per second (100 ms minimum gap,
  latest value wins): the platform limit per participant, whose burst allowance covers the Ready toggle. Same pattern as Super Autorama's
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
- each end moves towards its target by at most `BAR_SPEED × speed × dt`;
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

**Capture.** The ball falls into a hole whenever its centre passes over the hole, whatever its speed: when the
segment its centre moved along during the step comes within `holeRadius` of the hole's centre. The segment check
covers both rolling and being carried up or down by the bar, so a fast ball cannot skip a hole.

- Lit target: +1 point (event `target.scored`), the next target lights up, and a new ball appears at once on the bar
  right under the scored hole (at its `x`, where the bar is). If that was the last target, the match ends.
- A scored target is **closed** for the rest of the match: the ball rolls over it without falling in, so the new
  ball does not drop back into it.
- Any other hole: the ball is lost (cause `hole`).

**Spawn protection.** A ball that appears with its centre over an open hole is **protected from that hole only**: it does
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
| `BAR_SPEED`        | 800 px/s    | Full height in about 1.35 s at `speed` 1         |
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

`speed` (§9) multiplies `G` and `BAR_SPEED`: above 1 the whole game is faster and harder.

## 6. Panel model

**Panel.** A panel is a list of holes with one radius for all of them, and the order in which targets light up:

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
  "targets": [1, 3, 5]
}
```

- `holes`: `[x, y]` of each hole's centre, in the 1000 × 1200 space (`y` from the bottom), whole numbers.
- `holeRadius`: the radius of every hole.
- `targets`: indices into `holes` (0-based), in the order they light up. Every other hole is a trap. Targets do not
  have to rise; the presets rise.

**Validation** (thresholds in `PANEL_LIMITS`, `src/rules/panel.ts`; refused at room creation with
`INVALID_CONFIGURATION`, from a `superRefine` that `src/index.ts` adds to the configuration schema):

- 1–60 holes; `holeRadius` an integer from 24 to 50 (larger than the ball, so it can fall in);
- 1–30 targets, distinct, each a valid index;
- every hole entirely inside the panel horizontally (`holeRadius ≤ x ≤ 1000 − holeRadius`) and reachable
  (`y ≤ BAR_MAX`, `y + holeRadius ≤ 1200`);
- every hole entirely above the **bottom band** (`y − holeRadius ≥ 240`), where the ball appears after a loss;
- the edges of any two holes at least 20 px apart (no overlapping holes).

Each issue has a stable `code` and an English `message`, a diagnostic for developers. The platform answers an invalid
configuration with the field path only.

**Presets.** Three built-in panels in `rules/panels/`, each validated by tests. Targets rise in all three:

| Preset              | Character                                                                  | Holes | Radius | Targets |
| ------------------- | -------------------------------------------------------------------------- | ----- | ------ | ------- |
| `easy`              | Few, widely spaced traps; targets alternate sides                          | ~12   | 34     | 5       |
| `classic` (default) | A mix of traps between targets, as in the mockup                           | ~24   | 30     | 8       |
| `hard`              | Dense traps, often right above the previous target; targets zig-zag across | ~36   | 28     | 10      |

The exact coordinates are designed during implementation and reviewed in the playtest (O2).

**Custom panels.** With `panelPreset: 'custom'`, the `panel` field is required and is filled as JSON in the
room-creation form (the visual editor comes in phase 2). `panel` with any preset other than `custom` is refused, so a
pasted panel is never silently ignored.

## 7. Screens

### Big screen (`ui/display.ts`)

Layout after the mockup:

- **Top bar**: both side icons and "Left nickname & Right nickname · cooperative mode" on the left; "Pair's score"
  and the score in the middle; the clock (`m:ss`) and a "Speed ×1.0" badge on the right.
- **Side columns**: for each side, a card with the icon and the nickname ("Left end free" / "Right end free" while
  the seat is empty). A disconnected player's card is dimmed.
- **Gauges**: on each side of the panel, a vertical gauge with a marker at that end's current height. It spans the
  bar's travel, so the marker is level with the end of the bar it shows.
- **Panel** (centre, a canvas) inside a **frame**: a rail on top and at the bottom, and on the sides the walls the
  ball bounces off. With `openSides` the frame has no side walls, and the panel's edges are dashed in red. In the
  panel: the holes, drawn with depth (a raised rim and a dark well), each with its number centred in it (1, 2, 3… in
  the panel's order: bottom row first, left to right in the presets) so players can tell each other which hole they
  mean; the lit target with a pulsing ring and a "Target"
  label; scored targets closed, green with a check; the bar with a triangle handle at each end (warning colour at the
  tilt limit); the ball. A protected ball (§5) blinks, with a ring around it that closes as its protection runs out.
- **Effects** (from the events, drawn as late as the interpolated panel): a point pops a green ring out of the scored
  hole and a "+1" that rises and fades, and the pair's score in the top bar pops; a ball lost in a trap slides into
  it and shrinks away while a red ring bursts out of it, and the trap keeps a red ring until a new ball is in play; a
  ball lost off a side drops out past it.
- **Sound**: the big screen is the only screen with sound, synthesised with Web Audio (no audio files): a music-box
  waltz in the lobby and a light marimba groove (bossa bass, woodblock clave) during play (silence during countdowns,
  pauses and results); a beep for each of 3, 2, 1 and a higher one for "Go!", at the start and on resuming; a cheerful
  rising arpeggio for a point; a falling whistle and a thud for a lost ball; a fanfare when the pair scores every
  target. Browsers start audio only after a gesture, so a button in the right column says "Click to turn the sound on"
  until then; afterwards it mutes and unmutes. Any click or key on the page also turns a blocked sound on, but never
  undoes a mute.
- **Overlays**: countdown 3-2-1-go; "Hole N was not the target! Lower the bar" (or "The ball fell off the end!
  Lower the bar") in the bottom band while a lost ball waits; "Waiting for partner" while paused; results.
- **Lobby**: the join QR Code large (from `context.join` with `createJoinQr`), the two seats (empty, joined, ready)
  and the room leaderboard (§8). During a match the QR Code is small in a corner.
- Interpolates the published states about 45 ms in the past for smooth motion (as Super Autorama and Stackles do).
- The panel geometry is not sent in the state: the big screen resolves it from the configuration
  (`context.configuration`) with the same `rules/` code as the server.

### Phone (`ui/controller.ts`)

The background is the player's side colour, with the side icon. It shows:

| State              | Phone shows                                                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lobby, alone       | "You hold the left/right end", waiting for a partner                                                                                                                  |
| Lobby, pair seated | The Ready toggle and the partner's status                                                                                                                             |
| Countdown          | The countdown over the whole phone; the slider is already live (stored until "go")                                                                                    |
| Playing            | The slider (§4), score and clock                                                                                                                                      |
| Paused             | A grey overlay over the whole phone with a clock icon and "Waiting for your partner", then the resume countdown; the slider stays live under it (stored until resume) |
| Results            | Score, targets total and remaining time, until the lobby returns                                                                                                      |

- **Ready toggle**: white before it is pressed; green with a check once the player is ready. Under a mouse pointer
  or keyboard focus it turns grey and reads "Not yet", and a tap undoes Ready.
- **Overlays** (countdowns, waiting for a partner) and the warning to lower the bar ("Not the target! Lower the bar"
  or "The ball fell off the end! Lower the bar") float over the phone: they never take room from the slider, and
  touches go through them to it.
- **Slider**: a fixed margin from the header and the bottom edge; the thumb travels inside the track, never past
  its ends.

Every string goes through `context.t()`.

## 8. Results and leaderboard

- **Match result**: score, targets total, whether the panel was completed, the remaining time when it was, and the
  time of the last point.
- **Room leaderboard**, for the room session, shown on the big screen in the lobby and on the results. One entry
  per finished match: a pair that plays again gets a new entry each time. Order:
  1. matches that scored every target first, by more remaining time;
  2. then the others by more points;
  3. equal points: the earlier last point first.

  Each entry shows both nicknames, the score and the remaining time when completed. When a player of the pair leaves
  the room, the pair's entries keep their numbers but lose the nicknames and ids (ADR-0012: a departed player is
  removed from the public state); the screens show "Pair N" instead, numbered in the order pairs first appeared, so
  every entry of the same pair shows the same N. It resets when the room restarts. The configuration is fixed for
  the room, so every entry is on the same panel and speed. The big screen shows the top 10.

## 9. Configuration

One flat `configurationSchema` (strict Zod object) in `src/contracts.ts`, so the room-creation form can render it.
Empty fields take the defaults. Each field's label and help (`.meta({ title, description })`) and each option's label
(`x-vuoo-option-labels`) are keys of the game catalogs, `bandeja.config.<field>.title`, `.description` and
`.option.<value>` (ADR-0018); the conformance test checks that every one exists in both locales.

| Field         | Form input               | Default   | Range / values                                          |
| ------------- | ------------------------ | --------- | ------------------------------------------------------- |
| `panelPreset` | enum                     | `classic` | `easy`, `classic`, `hard`, `custom`                     |
| `panel`       | JSON (editor in phase 2) | —         | §6; required if, and only if, `panelPreset` is `custom` |
| `durationSec` | integer                  | 90        | 30–300                                                  |
| `speed`       | number                   | 1.0       | 0.5–2.0; multiplies ball gravity and bar speed          |
| `openSides`   | boolean                  | `false`   | The ball is lost when it rolls off an end of the bar    |

Difficulty levels are combinations of these fields; there is no separate difficulty field.

## 10. Commands, events and state

| Name                      | Kind                  | Actor       | Payload                                                                                 |
| ------------------------- | --------------------- | ----------- | --------------------------------------------------------------------------------------- |
| `bandeja.end.set`         | command               | participant | `{ level: int 0..1000, seq: int ≥ 0 }`                                                  |
| `bandeja.ready.set`       | command               | participant | `{ ready: boolean }`                                                                    |
| `bandeja.match.start`     | command (host action) | host        | `{}`                                                                                    |
| `bandeja.match.end`       | command (host action) | host        | `{}`                                                                                    |
| `bandeja.match.started`   | event                 | —           | `{ matchId, left: participantId, right: participantId }`                                |
| `bandeja.target.scored`   | event                 | —           | `{ matchId, target: int, hole: int, elapsedMs }`                                        |
| `bandeja.ball.lost`       | event                 | —           | `{ matchId, cause: 'hole' \| 'side', hole: int \| null, elapsedMs }`                    |
| `bandeja.match.finished`  | event                 | —           | `{ matchId, score, targetsTotal, completed, remainingMs \| null, lastScoreMs \| null }` |
| `bandeja.match.discarded` | event                 | —           | `{ matchId, reason: 'host' \| 'left' \| 'disconnected' }`                               |

Rejections (`COMMAND_NOT_ALLOWED`): `end.set` from a player without a seat, or outside countdown, playing and paused;
`ready.set` outside the lobby; `match.start` outside the lobby or without both seats filled and connected;
`match.end` in the lobby or the results.

Events are for the screens (effects, vibration); the public state alone must be enough to draw the match.
`match.started` is emitted when the countdown begins; "go" is the phase change to `playing`. In `target.scored`,
`target` is the index of the scored target in the panel's `targets` (0 for the first) and `hole` its index in
`holes`; screens show "Target N" as `target + 1`.

**No telemetry in this phase.** Research metrics will be defined by the researchers; there are no metrics events or
input logs now. The rules keep the ends, the ball and the levels per step, so recording can be added later without
changing them.

**State.** Public state, defined in `src/contracts.ts` (positions as integers): phase (`lobby`, `countdown`,
`playing`, `paused`, `results`), match id, tick, the countdown and resume end ticks, the clock (remaining ms), the
seats (participant id, nickname, online, ready, per side), `hL` and `hR`, whether the bar is at the tilt limit, the
ball (`x`, `y`, and the tick its protection ends, if protected) or `null` with the "lower the bar" flag and the trap that
took it (`lostHole`, `null` when it went off a side), the lit target index, the score and targets total, the
result and the top 10 of the leaderboard. Private state per player: side, phase, match id and ready: enough for a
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
│   ├── panels/              # the three presets, written as rows of holes (`rows.ts`)
│   ├── physics.ts           # one 60 Hz step: ends, tilt limit, ball, walls, capture
│   ├── match.ts             # lobby → countdown → playing ⇄ paused → results; seats, ready, end rules
│   └── leaderboard.ts       # one entry per match, ranking, pair numbering
├── server/bandeja.ts        # Experience adapter: injected scheduler and clock, commands, publishing
├── ui/
│   ├── display.ts           # mount() of the big screen
│   ├── display-view.ts      # HUD: top bar, side columns, gauges, QR Code, leaderboard, overlays; effects and sound
│   ├── display-model.ts     # pure: interpolation buffer, ~45 ms in the past
│   ├── configuration.ts     # the room configuration and panel, as the screens read them
│   ├── scene.ts             # pure: (panel, state, effects, time) → Scene
│   ├── renderer.ts          # Renderer interface
│   ├── canvas2d-renderer.ts # the only Renderer for now
│   ├── controller.ts        # mount() of the phone
│   ├── controller-model.ts  # pure: snapshot → phone screen (§7)
│   ├── controller-view.ts   # the phone: slider, Ready, messages, vibration
│   ├── input-sender.ts      # coalesced level sending (§4)
│   ├── sound-board.ts       # the big screen's effects and music, synthesised with Web Audio (§7)
│   ├── sound-cues.ts        # pure: which countdown cue and which music for each state (§7)
│   ├── sides.ts             # side colours and arrow icons, drawn in code
│   ├── icons.ts             # SVG drawing helper, check and clock icons
│   └── dom.ts               # plain-DOM helpers and the clock format
└── conformance.test.ts
```

- The server loop follows Super Autorama: `setInterval` behind an injected `Scheduler`, a fixed-step accumulator
  with bounded catch-up, and timers cleared in `stop()` and `dispose()`. Tests drive it with a fake clock.
- Rendering seam as in Super Autorama §12: `ui/scene.ts` is pure and unit-tested; the canvas 2D renderer draws it.
  A rendering library would need an ADR.
- Registration: `apps/server/src/experiences.ts`, `apps/web/src/experiences.ts` (controller and display),
  `apps/web/src/experience-catalogs.ts`, `apps/display/src/experiences.ts`; and `@vuoo/bandeja` as a `workspace:*`
  dependency of `apps/server`, `apps/web`, `apps/e2e` and `apps/display`.

## 12. Delivery

1. This GDD, reviewed before any code.
2. One pull request for the MVP, in commits by layer: skeleton (copy, rename, registered as `hidden`) → rules →
   server → phone → big screen → locales, `listed` in the menu and E2E. The game appears in the menu only in the
   last commit.

**Phase 2** (after the MVP): a visual panel editor in the room-creation form (as Super Autorama's track editor),
obstacles, a radius per hole, more presets, UI tuning with the team, and a **queue of pairs**: the next pair waits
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

- [ ] The creator opens a room; the big screen shows the `classic` panel, the QR Code and two empty seats.
- [ ] The first phone takes the left side (orange), the second the right (violet); a third cannot join; sides are kept
      across reconnection.
- [ ] Both Ready → countdown → playing; Start match (host) starts without Ready; neither starts with one seat empty
      or a player offline.
- [ ] During the countdown the ends stay at the bottom; the slider moved during it applies from "go".
- [ ] Each phone moves only its end, which chases the thumb at the bar's speed; the slider shows the thumb and the
      real end height.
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
- [ ] All three presets render; an invalid `custom` panel is refused at room creation.
- [ ] `durationSec`, `speed` and `openSides` change the match as specified.
- [ ] Conformance suite (`runExperienceConformance`), `rules/` unit tests, server tests with a fake clock, and an
      E2E in both locales pass.

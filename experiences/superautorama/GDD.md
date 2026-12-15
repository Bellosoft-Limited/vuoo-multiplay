# Super Autorama — Game Design Document

A slot-car race in the browser. The big screen shows a top-down track; each phone is the throttle trigger of one
car. Too much throttle in a curve throws the car off the track and costs time; too little loses the race.

- Ticket: CIAT-363 (sub-task of CIAT-358).
- Built as a VUOO experience: [adding-a-game.md](../../docs/guides/adding-a-game.md),
  [experience-sdk.md](../../docs/experience-sdk.md). Starting point: `experiences/template`.
- Visual reference: the "Slot Circuit Sketch" p5.js artifact (flat, toy-like: grass, asphalt, red/white tyres,
  trees, checkered line). The game reproduces the look in plain canvas 2D, not p5.js (§12).

## 1. Overview and pillars

|              |                                                               |
| ------------ | ------------------------------------------------------------- |
| Genre        | Racing, timing, risk                                          |
| Players      | 1–5, one car per lane                                         |
| Match length | About 2–3 minutes a race; a cup (§14) is 2–8 races back to back |
| Screens      | Big screen (track) + one phone per player (trigger)           |
| Language     | `pt-BR` and `en-GB` UI catalogs; no game content to translate |

Pillars:

1. **One input, real decisions.** No steering: the car follows its slot. The only skill is when to accelerate and
   when to lift before a curve.
2. **Risk you can see.** Every player sees the rivals on the big screen and chooses between a strong pace and a
   safe one. What researchers study is timing under pressure and risk against safety given what the rival does.
3. **Parameters, not code.** Tracks, lanes, laps and difficulty come from the room configuration, so researchers
   can build levels without a new release.
4. **No personal data.** Players are a colour and the nickname they typed.

## 2. Platform fit

| Item                  | Decision                                                                             |
| --------------------- | ------------------------------------------------------------------------------------ |
| Key / namespace       | `vuoo.superautorama` / `superautorama`                                               |
| Package / folder      | `@vuoo/superautorama` / `experiences/superautorama`                                  |
| Presentation          | `{ display: 'required', creator: 'display' }`                                        |
| Capabilities          | `multiplayer`, `controller` (no `pause`)                                             |
| Catalog               | `players: { min: 5, max: 5 }`, `visibility: 'listed'`, `locales: ['pt-BR', 'en-GB']` |
| Host actions          | Start race; Abort race and End cup (§14), each with confirmation                     |
| Phone shows the track | No (`SHARED_ON_PHONE = false`)                                                       |

**Seats, lanes and colours.** The configuration sets `lanes` (1–5). On joining, a player takes the lowest free lane
and keeps it, with its colour, for the whole room session. Players beyond `lanes` wait in the lobby ("track full")
and take the next lane that frees up; there is no rotation. A player who joins during a race waits in the lobby for
the next one. A player who leaves in the lobby frees the lane at once; one who leaves during a race is marked DNF
and the lane frees when the race ends.

Car colours (one per lane, colour-blind-safe on grey asphalt and green grass; check contrast when implementing):

| Lane   | 1                | 2              | 3                | 4              | 5               |
| ------ | ---------------- | -------------- | ---------------- | -------------- | --------------- |
| Colour | Orange `#D55E00` | Blue `#0072B2` | Yellow `#F0E442` | Pink `#CC79A7` | White `#F5F5F5` |

## 3. Core loop and race flow

```text
LOBBY ──Start race (host)──▶ COUNTDOWN ──3 s──▶ RACING ──end rule──▶ RESULTS ──10 s──▶ LOBBY
  ▲                              │                  │
  └────────────Abort race (host)─┴──────────────────┘   (no results)
```

In a cup (§14) the lobby between races also shows the cup standings and the next track, and the last race's results
lead to the cup podium instead of the lobby. In the elimination mode (§15) the last car across the line on each lap is
out, and the race ends when one car is left.

- **Lobby.** The room opens here (the platform starts the experience when the room opens). The big screen shows
  the track, the join QR Code (large), the lanes with their players and the best-lap leaderboard. Start race needs
  at least one player in a lane; otherwise it is `COMMAND_NOT_ALLOWED`.
- **Countdown.** Lights 3-2-1-go. All cars sit side by side on the start line (§5 explains why no stagger is
  needed). There is no false start: throttle sent during the countdown is stored and applies from "go".
- **Racing.** `laps` laps (an elimination race, §15: one lap less than the cars on the grid). A lap is counted each time a car's distance passes a multiple of the track length.
- **End rule** (`finish`; an elimination race has none, §15):
  - `first`: the race ends when the first car finishes.
  - `grace`: after the first car finishes, the others have `graceMs` to finish.
  - `all`: the race ends when every car still in it has finished. The host's Abort race is how researchers end
    it whenever they decide.

  Under every rule, a car whose player left stops holding the race open at once. A car whose player is
  disconnected does so only after 15 s offline in a row, so a locked screen or a Wi-Fi blip does not end
  the race; on reconnecting the player carries on. Finished and DNF cars brake to a stop.

- **Results.** Finishing order, then unfinished cars by distance, marked DNF. Shows race time and best lap per car
  for 10 s, then back to the lobby. Cars that cross the line on the same step, the same distance past it, share a
  position (1, 1, 3); the same goes for the live positions. The lane never breaks a tie.
- **Abort race.** Host action with confirmation, from countdown or racing; back to the lobby, no results, best laps
  already set this race are discarded.

## 4. Controls

The phone is portrait, held in one hand like a trigger. `throttleMode` picks the control:

- **`hold`** (default): one big button (about 70% of the screen). Held = full throttle, released = none.
- **`analog`**: a vertical slider in 32 steps (a notch every 4); the higher the thumb, the more throttle.

Both send the same command, `superautorama.throttle.set { level: 0..32, seq }`; `hold` sends only 0 or 32, and in a
`hold` room the server applies any level above 0 as 32, so a modified phone cannot gain finer control than everyone
else.

With power-ups on (§13), a smaller **power-up button** sits above the trigger or slider. It shows the power-up the car
holds and sends `superautorama.powerup.use {}` when tapped; it is empty and disabled while the car holds none.

Off the track (§5) the control stays live, so the player can set the throttle to come back with. While the control is
live (countdown, off the track), the message is a card over the controls that touches pass through: the trigger,
the slider and the power-up button (disabled while off) keep their size and place, and the card goes away when the
car is back on the track. The slider must keep its size, because its level comes from where the finger is on it.

- Sent only when the level changes; the client coalesces to at most 8 commands per second (125 ms minimum gap,
  latest value wins), below the platform limit of 10 per second per participant.
- The server keeps the last level per car and accepts only a higher `seq` (out-of-order and duplicate sends are
  ignored). A disconnect sets the level to 0, so the car slows to a stop.
- Pointer handling follows Stackles (`pointerdown`/`pointerup`/`pointercancel`/`lostpointercapture` with pointer
  capture), so a finger sliding off the button releases the throttle.

## 5. Physics and the deslot rule

The server is the only authority: it simulates every car at a fixed 60 Hz step and publishes state at 20 Hz. The
phone sends only the throttle level.

**Centre-line simulation.** A car's position is its distance `s` along the track's centre line. Lanes are a
sideways offset used only for drawing. Every lane therefore has the same length, the same curve limits and the
same start/finish line, and the race is fair without a staggered grid. (On screen the inner car moves a few pixels
per second slower; crossovers swap inner and outer anyway.)

**Speed.** Each step, with `level` from 0 to 32:

- target speed `vT = vMax × level / 32`;
- if `v < vT`: `v = min(vT, v + ACCEL × dt)`;
- if `v > vT`: `v = max(vT, v − (level = 0 ? BRAKE : COAST) × dt)`;
- `s += v × dt`.

The inertia hides the network delay (about 100–150 ms between finger and screen) and lets tapping modulate speed.

**Curve limit.** Each point of the track has a speed limit from the centre line's curvature `κ(s)` (smoothed over a
short window so a single sample cannot spike):

```text
limit(s) = min(vMax, sqrt(GRIP / κ(s)) / difficulty)
```

`difficulty` above 1 lowers every limit (harder); below 1 raises them.

**Deslot.** As soon as `v > limit(s)`, the car deslots, unless it is deslot-immune (a boost, §13). A banana (§13)
deslots it the same way:

- it leaves along the tangent (a short "flying off" animation on the big screen) and the phone vibrates
  (`navigator.vibrate`, where supported);
- it sits out `deslotPenaltyMs`, then goes back on the track at the same `s` with `v = 0`;
- throttle during the penalty is stored but has no effect.

**Warning tell.** Above 85% of the limit the big screen shows a wobble and tyre marks on the car, so players can
learn each curve. A deslot-immune car shows no tell.

Starting values (all constants in `rules/physics.ts`, tuned in playtests; units are virtual pixels, §6):

| Constant          | Start value                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vMax`            | 600 px/s                                                                                                                                                                                                           |
| `ACCEL`           | 500 px/s²                                                                                                                                                                                                          |
| `BRAKE`           | 1200 px/s²                                                                                                                                                                                                         |
| `COAST`           | 300 px/s²                                                                                                                                                                                                          |
| `GRIP`            | ≈ 2531: a curve of radius 80 px allows 75% of `vMax` (the tightest preset bends are 76–81 px); fast by default, only hairpins need a lift (the `rectangle`'s corners, about 110 px, allow about 88%); stricter through `difficulty` (1.5 ≈ 50%, 2 ≈ 38%) |
| Warning threshold | 0.85                                                                                                                                                                                                               |

## 6. Track model

**Space.** Tracks live in a fixed virtual space of 1600 × 900 (16:9). The big screen scales it to fit.

**Geometry.** A track is a closed list of 4–64 control points joined by a closed Catmull-Rom spline, as in the
sketch. `rules/track.ts` samples it once at a fixed arc-length step into a lookup table: `s →` position, heading,
normal and curvature. The start/finish line is at the first control point; the race runs in point order.

**Width.** The track width depends on `lanes`: `lanes × LANE_SPACING` plus a border (start value: 22 px per lane).
Lane `i` is offset from the centre line by `(i − (lanes − 1) / 2) × LANE_SPACING`.

**Validation** (thresholds in `TRACK_LIMITS`, `src/rules/track.ts`; refused at room creation with `INVALID_CONFIGURATION`, from a `superRefine` that
`src/index.ts` adds to the configuration schema):

- 4–64 points; the whole track, with its width, inside the 1600 × 900 space with a margin;
- the radius of curvature never below half the track width plus a margin (lanes must not fold);
- parts of the track that are not a crossover never closer than the track width;
- crossovers at an angle of at least 30°, on a part with low curvature, away from the start/finish line; at most
  `MAX_CROSSINGS` (2) of them;
- every crossing that `flat` names exists on the track (`FLAT_MISSING`);
- a minimum lap length, so a track cannot be trivially short, and a maximum one (checked on the control points
  before anything is built), so a crafted track cannot make validation expensive.

The platform answers an invalid configuration with the field path only, so the form marks `track` as invalid
without saying which rule failed. The track editor says why while the track is drawn: each issue of
`validateTrack` has a stable `code`, the numbers it quotes (`params`) and the places it concerns (`places`), and the
editor phrases it in the creator's language and marks those places on the preview. The English `message` of an
issue is a diagnostic for developers.

**Crossovers.** A track may cross itself. Crossings are detected from the geometry and numbered from 0, in the order
the race first reaches them. Each one is a bridge unless the track's `flat` list names it:

- **Bridge.** The pass that comes later in point order goes over. The deck is drawn on top with a shadow, and cars on
  the two passes never touch.
- **Flat crossing.** Both passes meet on the ground. It is drawn as a yellow criss-cross box with the slots of both
  passes running through it. Two cars on different passes that come within `CONTACT_DISTANCE` (22 px) of each other
  inside the crossing both deslot (§5) with `cause: 'crash'`. Each flies off and serves the penalty, as after a
  curve. Only cars racing on the track (`run`) and connected can crash. Contact is measured on the two cars' moves
  during the step (`rules/crossing.ts`), so two fast cars cannot jump through each other. Two cars that are already
  touching when a step starts, such as two cars back on the track after a crash, do not crash again. A running
  shield (§13) takes the crash for its car and ends; the other car still deslots. Cars on the same pass run side by
  side in their lanes and never crash.

**Lanes.** Each lane shows its slot down the centre: a steel braid with a dark groove. Dashed white dividers run
between the lanes.

**Kerbs.** Red/white kerbs run on both edges of the track exactly where a car at top speed flies off: where the
curve limit (§5) drops below top speed at the room's difficulty. They follow the difficulty, so a bend taken flat out
has none, and a player sees where to lift and where to go flat out again. A kerb on a bridge is drawn on the deck.

**Scenery.** Red/white tyre rows on the outside of fast curves, trees and grass tufts on free ground. All are placed
by `ui/scene.ts` from the geometry with a seed derived from the track, so every screen draws the same scenery. None
of it is configured.

**Presets.** Seven built-in tracks in `rules/tracks/`, each validated by tests. Every preset with a bridge has a
`…Flat` version with the same points and a flat crossing instead:

| Preset              | Character                                                  | Crossing |
| ------------------- | ---------------------------------------------------------- | -------- |
| `classic` (default) | The sketch's circuit: medium, a mix of bends and an S      | None     |
| `rectangle` (named Rectangle) | For beginners: a rounded rectangle; a short lift before each of its four corners | None     |
| `figure8`           | A figure eight crossing itself once                        | 1 bridge |
| `figure8Flat`       | `figure8` with a flat crossing                             | 1 flat   |
| `hairpins`          | Technical: tight hairpins and short straights; the hardest | None     |
| `grandprix`         | Long and varied: fast sweepers, a chicane, one crossover   | 1 bridge |
| `grandprixFlat`     | `grandprix` with a flat crossing                           | 1 flat   |

**Custom tracks.** With `trackPreset: 'custom'`, the `track` field is required. Researchers draw it in the track
editor of the room-creation form; its value, which the form also shows as JSON, is:

```json
{
  "points": [
    [613, 124],
    [341, 144],
    [212, 256],
    [197, 409],
    [273, 523],
    [390, 504],
    [454, 363],
    [548, 309],
    [640, 368],
    [632, 505],
    [544, 606],
    [562, 722],
    [715, 770],
    [1021, 776],
    [1305, 770],
    [1402, 688],
    [1361, 579],
    [1225, 511],
    [1106, 409],
    [1038, 239],
    [919, 130]
  ]
}
```

These are the `classic` preset's points (`src/rules/tracks/classic.ts`): the sketch's circuit scaled into
1600 × 900, with the tight bends widened for five lanes; lap length about 3,600 px. A track with flat crossings
also lists them by number, for example `"flat": [0]`. Without `flat`, every crossing is a bridge.

**Track editor** (`ui/track-editor.ts`, the `track` editor of the `editors` entrypoint; SDK configuration field
editors, ADR-0017). The form mounts it in place of the JSON input of `track`; a toggle of the form still shows the raw
JSON, to paste a value. It only helps to fill the field: the server validates the configuration as above.

- **Preview.** The real look (grass, asphalt, kerbs, bridges, scenery) drawn by `buildStaticScene` and the canvas
  renderer, 16:9, as wide as the form, for the form's `lanes` and `difficulty` (the kerbs). Point 1 is the
  start/finish line (a dark handle) and arrows show the race direction. A track too tight or too tangled to measure
  crossings is drawn without bridges; with fewer than four points, or points too far apart, only the control polygon
  is drawn.
- **What it shows.** The editor always previews the track the form's Track field selects. With a preset, it draws
  that preset with its direction arrows and no handles, and says that choosing Custom lets the creator draw one
  (starting from the preset is one click). With Custom, it is the drawing board described below. With Cup, it only
  says that the rounds are set in the Cup field (§14). A drawing left in the field while Track is not Custom stays,
  with the notice that the room is refused with it and a Clear button.
- **Points.** Click or tap empty ground to add the next point: it always goes after the last one, so the race runs
  from point 1 in the order the points were added and the loop closes from the last point back to point 1. Drag a
  numbered handle to move it. A selected handle moves with the arrow keys (Shift: 10 px) and Delete or Backspace removes it. Points stay
  inside the 1600 × 900 space as whole numbers; at most 64.
- **Toolbar.** Start from a preset or a saved track (a copy of its points to modify), Undo, Redo, Clear, Delete point,
  Reverse direction (same start point, opposite way). Choosing an entry of Start from draws it at once. Undo and Redo
  step through the last 100 changes of the drawing shown (a drag is one change); Ctrl+Z (Cmd+Z) and Ctrl+Y or
  Ctrl+Shift+Z do the same while the board has focus. Showing another track starts a new history.
- **Crossings.** On a drawn track, each crossing has a button on the grass beside it, labelled Bridge or Flat
  (yellow when flat). Clicking it switches the crossing between the two. A line below the preview says what a flat
  crossing does. Flat crossings follow their crossing through edits: after a change, each one moves to
  the crossing nearest where it was, within 120 px (`CARRY_DISTANCE`), and is dropped when there is none. While the
  drawing is too tight or tangled to find its crossings, the list stays as it is and the checks judge it. Switching
  any crossing also drops a flat crossing the track no longer has. Start from copies a preset's or saved track's flat
  crossings, and Undo and Redo include them.
- **Saved tracks** (`ui/saved-tracks.ts`). Below the toolbar, a name and **Save track** keep the drawing (its points
  and flat crossings) in the
  browser's local storage under that name (saving an existing name replaces it, after a confirmation in the editor);
  **Delete saved track** removes the saved track of that name. Saved tracks appear in Start from and in the cup
  editor's track lists, by name, sorted. They are the creator's own, in that browser only: the server never sees
  them, and a room uses a copy of the points made when the track was picked, so changing or deleting a saved track
  later changes no room. Up to 50 tracks; a name has 1–40 characters. An unreadable store reads as empty.
- **Checks.** `validateTrack` runs on every change; the editor lists the issues or says the track is valid, and
  notes that the drawing is used only while Track is set to Custom (it cannot change that field).
- **Suggestions** (`ui/track-editor-suggest.ts`). While the track is invalid (from four points on), the editor looks
  for a few changes that make it valid together: points moved, added or removed, at most 10. The search is greedy.
  Each round tries single changes near the marked places (or at any point when no issue has a place), nearest
  first: the whole drawing moved, and scaled down only if it does not fit, so the track keeps its distance from the
  edges; a tight corner rounded off towards its neighbours or cut into two points; a point moved by 12 to 240 px in
  eight directions; a point added beside a side next to them; a point removed. It keeps the change that lowers
  `trackViolation` the most, which adds up how far every rule is missed over the whole track (0 exactly when
  `validateTrack` passes), so mending one of several bad spots counts as progress. Fewer changes, then shorter moves,
  win among changes that make the track valid. A round ends at the first distance that lowers the violation by a
  quarter. Between two points that stay, a point removed and one added count as one move. At most 2,500
  candidates are checked, in slices between frames, starting 250 ms after the last edit and dropped by any edit or
  drag. When the limits are reached first, the suggestion is the closest the search got, and applying it leads to
  the next one. The board draws the suggested track's centre line dashed in green, a green ring where each point
  goes (with a dashed line from where it was, or from its neighbours when it is new) and a green cross on each
  point to remove. The status describes the suggestion in whole sentences, and **Apply suggestion** applies all of
  it. When nothing helps, the editor says so.
- **Value.** Every edit sets the field to `{ "points": [[x, y], …] }`, plus `"flat": [index, …]` when a crossing is
  flat. A drag sets it when it ends. With no points the field is empty.

**Cup editor** (`ui/cup-editor.ts`, the `cup` editor of the `editors` entrypoint). The rounds of a cup (§14) in race
order, one row each: its number, a track list (the seven presets, the saved tracks and **Draw a new track**), and
buttons to move it up or down and remove it; **Add round** adds a copy of the last round. A cup has 2–8 rounds. The
selected row's track is previewed below with the same drawing board as the track editor: read-only for a preset,
editable for a drawn track, whose row then also has a name field (1–40 characters, shown on the big screen). A saved
track chosen in a row is copied into the round with its name and flat crossings, and from then on it is that round's
own drawing. The
editor checks every drawn round with `validateTrack` for the form's `lanes` and lists the issues by round. The value
is `{ "rounds": [{ "preset": "rectangle" }, { "name": "…", "points": [[x, y], …] }, …] }`, and a drawn round with a
flat crossing adds `"flat": [index, …]`. While Track is not Cup the
editor shows only a line saying to choose Cup in Track; rounds left in the field then show instead the notice that
they are used only with Cup, with a Clear rounds button.

## 7. Screens

### Big screen (`ui/display.ts`)

- Full-screen canvas: grass, track, bridges, scenery, cars. Interpolates the published states about 60 ms in the
  past for smooth motion (as Stackles does).
- HUD: a standings tower (position, colour swatch, nickname, lap or status, and the power-up held when power-ups
  are on), the lap counter, the countdown lights, and the results overlay.
- No asphalt under the HUD (`ui/track-view.ts`): the cards that stay up during a race (standings tower, phase card,
  round card, sound button, small QR Code) are measured, and the track is scaled down and moved just enough to keep
  clear of them, never below half size, as close to the centre as it can; the grass runs to the screen's edges. Each
  card keeps the largest box it had in the current race, so the track moves at most when a card grows, and between
  races (lobby, results) it stays where it was. Short-lived elements (countdown lights, banners) are left out.
- Elimination (§15): the phase card says so in the lobby and counts the cars left during the race ("Lap 2/4 · 3 cars
  left"); a car out is faded on the track and marked in the tower, and a banner names it for 2.5 s; the results give
  the lap each car went out on in place of its race time.
- Power-ups (§13): bananas lie across their lane, a thick curved yellow fruit about the size of a car, with a brown
  stem, a dark nub, shading along its inner curve and a highlight on its back; a shielded car has a ring around it; a boosted
  car has a glow and a trail, and no warning tell.
- Lobby: the join QR Code large (from `context.join` with `createJoinQr`), the lanes with their players, and the
  best-lap leaderboard. During a race the QR Code is small in a corner, stacked above "Scan to race" and the room
  code in a narrow card.
- The lobby cards sit in two columns on the left: the lanes and the waiting list, then the cup standings and the best
  laps, so a full cup lobby fits the screen.
- Cup (§14): the phase card names the round and its track ("Round 2 of 4 · Rectangle"); the lobby adds the cup standings;
  the results add the points each car scored; the podium shows the final standings with the points of every round.
  The canvas draws the track of the current round.
- The track geometry is not sent in the state: the big screen resolves it from the configuration
  (`context.configuration`) and, in a cup, the round in the state, with the same `rules/` code as the server.

### Sound

Only the big screen makes sound; the phones stay silent and vibrate. Every sound is synthesised with the Web Audio
API (`ui/sound-board.ts`), so the game ships no audio files. What to play is decided apart from playing it
(`ui/sound-cues.ts`, pure):

| Moment                                   | Sound                                               |
| ---------------------------------------- | --------------------------------------------------- |
| Each red countdown light; green          | A beep; a higher, longer one ("go")                 |
| `lap.completed`                          | A chime; a bell twice when the leader starts the last lap; an arpeggio on the line |
| `car.deslotted`                          | Tyre screech and a tumble into the grass            |
| `car.eliminated`                         | A falling "wah-wah-wah-waaah"                       |
| `banana.resolved`: `hit` / `blocked`     | A slip; a clang on the shield (`eased` is silent)   |
| `powerup.awarded` / `powerup.used`       | A pickup arpeggio; a shimmer (shield), a whoosh (boost) or a toss (banana) |
| `race.finished` / `race.aborted`         | A short fanfare; a falling tone                     |
| `cup.finished`                           | A longer fanfare                                    |

- **Motors:** each car still running (or coasting past the line) during the countdown and the race is an electric
  whine whose pitch follows its speed and the throttle, and whose volume follows the throttle. A car off the slot or
  out is silent.
- **Music:** an easy loop in the lobby and a faster one, quieter, under the motors during the race; none during the
  countdown, the results and the podium.
- The lights are heard from the drawn frame, so the beeps match the lights on screen; a Display that starts
  mid-countdown does not beep for lights already on.
- Browsers start audio only after a gesture. A button in the top-right corner says "Click to turn the sound on" until
  then; any click or key on the page also turns it on. Once on, the button only mutes and unmutes. Without Web Audio
  the button is hidden.

### Phone (`ui/controller.ts`)

The background is the player's car colour. It shows:

| State              | Phone shows                                       |
| ------------------ | ------------------------------------------------- |
| Lobby, with a lane | "You are <colour>", waiting for the race          |
| Lobby, track full  | Waiting for a free lane                           |
| Countdown          | The lights, mirrored; the trigger is already live |
| Racing             | The trigger (or slider), lap x/N, position, and the power-up button (§13) |
| Deslotted          | The penalty counting down; vibration on entry; "Banana!" or "Crash!" (a flat crossing, §6) when one did it |
| Finished / DNF     | Position and race time, until the lobby returns; in a cup, the points scored |
| Out (§15)          | "Eliminated", the position and the lap it went out on, until the lobby returns |
| Podium (cup)       | The player's cup position and points               |

In a cup, the lobby and race screens also show the round ("Round 2 of 4") and the player's cup points and position.

Every string goes through `context.t()`.

## 8. Results and leaderboard

- **Race results**: position, colour, nickname, race time (or DNF), best lap.
- **Room leaderboard**: the best lap time per player for the room session, shown on the big screen in the lobby
  (colour swatch, nickname, time). When a player leaves the room, their entry keeps the colour and the time but
  loses the nickname and id (ADR-0012: a departed player is removed from the public state); the screens show the
  colour name instead. It resets when the room restarts. A room without a cup races one track, so every entry is on
  that track; a cup keeps one leaderboard per round, and the lobby shows the one of the next round's track.
- **Cup standings** (§14): points per round and in total, by cup position.

## 9. Configuration

One flat `configurationSchema` (strict Zod object) in `src/contracts.ts`, so the room-creation form can render it.
Empty fields take the defaults. Each field's label and help (`.meta({ title, description })`) and each option's label
(`x-vuoo-option-labels`) are keys of the game catalogs, `superautorama.config.<field>.title`, `.description` and
`.option.<value>` (ADR-0018); the form shows them in the creator's language, and the conformance test checks that
every one exists in both locales.

| Field             | Form input | Default    | Range / values                                                                   |
| ----------------- | ---------- | ---------- | -------------------------------------------------------------------------------- |
| `trackPreset`     | enum       | `classic`  | `classic`, `rectangle`, `figure8`, `figure8Flat`, `hairpins`, `grandprix`, `grandprixFlat`, `custom`, `cup` |
| `track`           | track editor (§6), JSON as fallback | — | `{ "points": [[x, y], …], "flat"?: [index, …] }` (`flat`: distinct crossing numbers 0–1); required if, and only if, `trackPreset` is `custom` |
| `cup`             | cup editor (§6), JSON as fallback | — | `{ "rounds": [round, …] }`, 2–8 rounds, each `{ "preset": <preset> }` or `{ "name": 1–40 characters, "points": [[x, y], …], "flat"?: [index, …] }`; required if, and only if, `trackPreset` is `cup` |
| `lanes`           | integer    | 5          | 1–5                                                                              |
| `mode`            | enum       | `laps`     | `laps`, `elimination` (§15; ignores `laps`, `finish` and `graceMs`)              |
| `laps`            | integer    | 7 (see O1) | 1–20                                                                             |
| `difficulty`      | number     | 1.0        | 0.5–2.0                                                                          |
| `deslotPenaltyMs` | integer    | 2000       | 0–10000                                                                          |
| `throttleMode`    | enum       | `hold`     | `hold`, `analog`                                                                 |
| `finish`          | enum       | `grace`    | `first`, `grace`, `all`                                                          |
| `graceMs`         | integer    | 15000      | 1000–120000; used only with `grace`                                              |
| `powerUps`        | boolean    | `false`    | Power-ups (§13) on or off                                                        |

`track` with any preset other than `custom` is refused, and so is `cup` with any but `cup`, so a drawn or pasted
track is never silently ignored. Each drawn round of a cup passes `validateTrack` like `track`, refused with the path
of its points (`cup.rounds.<i>.points`). The fields name the game's editors with
`.meta({ [CONFIG_EDITOR_META_KEY]: 'track' })` and `'cup'`.

The game is for 5 players, one per lane (`catalog.players: { min: 5, max: 5 }`): the room creation form asks for no
participant limit and every room seats 5. `min` is information only: a race starts with one player.

## 10. Commands, events and state

| Name                          | Kind                  | Actor       | Payload                                                                                       |
| ----------------------------- | --------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `superautorama.throttle.set`  | command               | participant | `{ level: int 0..32, seq: int ≥ 0 }`                                                          |
| `superautorama.powerup.use`   | command               | participant | `{}`                                                                                          |
| `superautorama.race.start`    | command (host action) | host        | `{}`                                                                                          |
| `superautorama.race.abort`    | command (host action) | host        | `{}`                                                                                          |
| `superautorama.cup.end`       | command (host action) | host        | `{}`                                                                                          |
| `superautorama.race.started`  | event                 | —           | `{ raceId, round \| null, lanes: [{ participantId, lane }] }`                                 |
| `superautorama.car.deslotted` | event                 | —           | `{ raceId, participantId, lane, lap, s, cause: 'curve' \| 'banana' \| 'crash' }`              |
| `superautorama.car.eliminated` | event                | —           | `{ raceId, participantId, lane, lap, position }` (§15)                                        |
| `superautorama.powerup.awarded` | event               | —           | `{ raceId, participantId, lane, powerUp }`                                                    |
| `superautorama.powerup.used`  | event                 | —           | `{ raceId, participantId, lane, powerUp, targetLane \| null }`                                |
| `superautorama.banana.resolved` | event               | —           | `{ raceId, lane, outcome: 'hit' \| 'blocked' \| 'eased' }`                                     |
| `superautorama.lap.completed` | event                 | —           | `{ raceId, participantId, lap, lapMs }`                                                       |
| `superautorama.race.finished` | event                 | —           | `{ raceId, results: [{ participantId, lane, position, raceMs \| null, bestLapMs \| null, points \| null, outLap \| null }] }` |
| `superautorama.race.aborted`  | event                 | —           | `{ raceId }`                                                                                  |
| `superautorama.cup.finished`  | event                 | —           | `{ cupId, rounds, complete, standings: [{ participantId, lane, position, points }] }`         |

Rejections: `throttle.set` from a player without a car in the race, or outside countdown/racing, is
`COMMAND_NOT_ALLOWED`; so is `powerup.use` in a room without power-ups, outside racing, from a car that is not
running (`run`), that holds none, or with a banana and no car ahead to throw it at (the car keeps it). A host action
that does not apply now is `COMMAND_NOT_ALLOWED`; End cup in a room without a cup or on the podium is one.

Events are for the screens (effects, sounds, toasts); the public state alone must be enough to draw the race.
`race.started` is emitted when the countdown begins (it carries the lane map); "go" is the phase change to
`racing` at `goTick`.
Times are in server simulation time (steps × 1000 / 60) counted from "go", never the client clock.

**No telemetry in this phase.** Research metrics are out of scope for now: no per-lap throttle logs and no
metrics events. The rules keep `s`, `v` and the throttle level per step, so recording can be added later
without changing them.

**State.** Public state (readable keys: five cars make it small; distances as integers), defined in `src/contracts.ts`: phase, race id, tick, countdown/end ticks, the
lane map (participant id, lane, nickname), and per car `s`, `v`, lap, status (`run`, `off`, `fin`, `dnf`, `out`), the
warning flag, the penalty's remaining ticks, the power-up held, the shield and boost ticks left and the tick it went
out of an elimination race; the bananas on the
track (lane and distance); the results and leaderboard when relevant; and in a cup, the cup (id, round, rounds, the
standings and when the podium ends). Private state per player: lane, phase, lap, position, status, penalty remaining
and its cause, the lap it went out on (§15), the power-up held, shield and boost ticks left, result (with points in a cup) and, in a cup, the round
and the player's cup position and points: enough for a reloaded phone to resume.

## 11. Architecture mapping

Copied from `experiences/template` and renamed (`template` → `superautorama`, `Template*` → `Superautorama*`,
`tpl-` → `sa-`).

```text
experiences/superautorama/src/
├── index.ts                 # manifest (§2), commands, events, create()
├── contracts.ts             # configuration schema (§9), command/event schemas (§10), wire state
├── catalogs.ts, locales/    # pt-BR, en-GB (UI and track editor)
├── assets/icon.svg
├── rules/                   # pure: no timers, DOM or I/O
│   ├── track.ts             # spline, arc-length table, curvature, crossings, validation
│   ├── tracks/              # the seven presets
│   ├── crossing.ts          # crashes at flat crossings (§6)
│   ├── physics.ts           # one 60 Hz step: speed, limit, deslot, laps
│   ├── powerups.ts          # power-up draw, effects and bananas (§13)
│   ├── cup.ts               # cup points, standings and their order (§14)
│   └── race.ts              # lobby → countdown → racing → results (→ podium); lanes; end rules; ranking
├── server/superautorama.ts  # Experience adapter: injected scheduler and clock, commands, publishing
├── ui/
│   ├── display.ts           # mount(); HUD, QR Code, interpolation buffer
│   ├── scene.ts             # pure: (track, state, time) → Scene
│   ├── track-view.ts        # pure: the view that keeps the track clear of the HUD cards (§7)
│   ├── renderer.ts          # Renderer interface
│   ├── canvas2d-renderer.ts # the only Renderer for now
│   ├── controller.ts        # mount(); phone screens (§7)
│   ├── input-sender.ts      # coalesced throttle sending (§4)
│   ├── sound-cues.ts        # pure: events, lights and cars → cues, motor voices and music (§7, Sound)
│   ├── sound-board.ts       # Web Audio synthesis of every sound, the motors and the music loops
│   ├── icons.ts             # power-up pictograms shared by both screens (§13), the sound button's speakers
│   ├── editors.ts           # `editors` entrypoint: the `track` and `cup` editors of the room-creation form (§6)
│   ├── track-board.ts       # the drawing board both editors use: preview, handles, pointer and keyboard input
│   ├── track-editor.ts      # the `track` editor: the board for the track Track selects, saved tracks
│   ├── cup-editor.ts        # the `cup` editor: the rounds, and the board for the selected one
│   ├── saved-tracks.ts      # the creator's named tracks in local storage
│   └── track-editor-model.ts # pure: point edits, value parsing, issue messages
└── conformance.test.ts
```

- The server loop follows Stackles: `setInterval` behind an injected `Scheduler`, a fixed-step accumulator with
  bounded catch-up, and timers cleared in `stop()` and `dispose()`. Tests drive it with a fake clock.
- Registration: `apps/server/src/experiences.ts`, `apps/web/src/experiences.ts` (controller, display and editors),
  `apps/web/src/experience-catalogs.ts`, `apps/display/src/experiences.ts`; and `@vuoo/superautorama` as a
  `workspace:*` dependency of `apps/server`, `apps/web`, `apps/e2e` and `apps/display`.

## 12. Rendering seam

The renderer is replaceable (p5.js, Pixi, WebGL) without touching the game:

1. `ui/scene.ts` is pure. It turns the track, the interpolated state and the time into a `Scene`: layers (grass,
   track below bridges, bridges, scenery, cars, overlays), each a list of plain shapes with car poses already
   resolved. It can be unit-tested without a canvas.
2. `ui/renderer.ts` declares `Renderer { mount(host), draw(scene), resize(), destroy() }`. A scene may name the
   part of the virtual space to show (`view`); the renderer fits that to the surface instead of the whole space.
3. `ui/canvas2d-renderer.ts` implements it with the 2D canvas API (paths, circles, rects, `setLineDash`,
   transforms): everything the sketch used, without a dependency.

Replacing the engine means writing one new `Renderer`; adding p5.js or another library also needs an ADR
(`docs/adr/README.md`).

## 13. Power-ups

Optional: the room turns them on with `powerUps` (off by default, so a room without them races as in §3–§5). The
rules are in `rules/powerups.ts`; every constant below is a starting value for playtests.

**Earning.** Each lap a running car completes, except the last, gives it a random power-up if it holds none. A car
holds at most one. The draw favours cars further back: the weights depend on the car's place among the cars still
racing (`run` or `off`), taken once every car has moved in that step. A car with nobody still racing strictly ahead
of it is the leader (a car alone, one with only finished cars ahead, or one tied for the lead); one with nobody
strictly behind is last; any other is in the middle:

| Position | Shield | Banana | Boost |
| -------- | ------ | ------ | ----- |
| Leader   | 3      | 0      | 1     |
| Middle   | 1      | 2      | 2     |
| Last     | 1      | 2      | 3     |

The leader never draws a banana: there is nobody ahead to throw it at. The draw uses a random generator kept in the
race and seeded by the server when the room opens, so the rules stay deterministic for a given seed.

**Using.** The player taps the power-up button on the phone (§4) while racing and on the track (`run`). The
power-up is spent and its effect starts at once:

- **Shield** (6 s): the next banana the car reaches is removed without effect, or the next crash at a flat crossing
  (§6) leaves the car on the track; either way the shield ends.
- **Banana**: thrown at the nearest car strictly ahead that is still racing (`run` or `off`); among cars level
  there, the race's generator picks one, so no lane is the usual target. It lands on
  that car's lane, 600 px ahead of it (one second at `vMax`), and stays there until that car reaches it. Lanes hold
  one car each, so a banana is a per-lane hazard: only its target can reach it. If the car passes over it above 40%
  of `vMax` (240 px/s) without a shield, the car deslots (§5) with `cause: 'banana'`; slower, it eases over it.
  Either way the banana is gone. Bananas are drawn on the big screen, so the target can see it coming and lift.
  Bananas left when the race ends are cleared. With no car strictly ahead still racing, the command is refused and
  the car keeps the banana.
- **Boost** (3 s): the car is deslot-immune: no curve deslot and no warning tell. Bananas still hit it.

Shield and boost run independently; starting one that is already running restarts its time. A finished or DNF car
loses what it holds and any shield or boost; bananas on its lane stay, without effect, until the race ends.

| Constant            | Start value                  |
| ------------------- | ---------------------------- |
| `SHIELD_TICKS`      | 6 s                          |
| `BOOST_TICKS`       | 3 s                          |
| `BANANA_LEAD`       | 600 px                       |
| `BANANA_SAFE_SPEED` | 240 px/s (40% of `vMax`)     |
| `DRAW_WEIGHTS`      | the table above              |

## 14. Cup

A cup is a series of races on different tracks, back to back, with points per race. The room turns it on with
`trackPreset: 'cup'` and the `cup` field (§9): 2–8 rounds, each a preset or a drawn track, raced in order. Every
other setting (lanes, laps, difficulty, end rule, power-ups) is the same for every round. The rules are in
`rules/cup.ts` and `rules/race.ts`.

```text
LOBBY (round n) ──Start race──▶ COUNTDOWN ─▶ RACING ─▶ RESULTS (+points) ──10 s──▶ LOBBY (round n + 1)
                                                           │
                                                           └─ last round ──▶ PODIUM ──15 s──▶ LOBBY (new cup, round 1)
```

- **Rounds.** The host starts each round with Start race, as a single race. Between rounds the lobby shows the cup
  standings and the next track, which the big screen draws.
- **Abort race** aborts the current round only: no points, and the same round can be started again.
- **End cup** (host action, with confirmation) ends the cup early, from the lobby, a countdown, a race or the results,
  of any round, the first included: a round in progress is aborted without points, and the podium shows the
  standings so far (everyone on 0 before the first round has finished; `rounds` 0 in `cup.finished`). On the podium
  or in a room without a cup it is `COMMAND_NOT_ALLOWED`.
- **Podium.** After the last round's results, or End cup, the final standings stay up for 15 s; then the lobby
  returns with a new cup: round 1, every seated player on 0 points.

**Points.** Each round gives points by race position: 10, 8, 6, 4 and 2 for positions 1 to 5. Cars that share a
position share its points (1, 1, 3 → 10, 10, 6). Every car in the round's results scores by its position, finished
or not, so the `first` and `grace` end rules still rank the whole field; a car whose player left the room during the
round scores 0.

**Standings.** By total points, then most wins, then most second places, and so on (countback); cars still level
share the position. Every seated player has an entry from the moment they take a lane, on 0 points, so a player who
joins between rounds starts on 0 and races from the next round. A player who leaves keeps their points under their
colour, without nickname and id (ADR-0012), as the leaderboard does; one who leaves without points is dropped. A
player who takes a lane freed by another gets their own entry.

| Constant       | Value              |
| -------------- | ------------------ |
| `CUP_POINTS`   | 10, 8, 6, 4, 2     |
| `PODIUM_TICKS` | 15 s               |
| Rounds         | 2–8                |

## 15. Elimination

A race mode for "last one standing": the room turns it on with `mode: 'elimination'` (§9). The rules are in
`rules/race.ts`.

- **Laps.** The race lasts one lap less than the cars on the grid when it starts (5 cars: 4 laps); a lone car races
  one lap. `laps`, `finish` and `graceMs` are not used. The lobby shows the laps the seated players would race.
- **Who goes out.** Laps are judged in order. Once every car still in but one has completed the lap being judged,
  that one is out (`car.eliminated`); when the last ones complete it on the same step, the one with the least distance
  goes out, and cars level there are picked by the race's random generator, never by lane. One car goes out per lap.
- **A car out** stops being driven and rolls to a stop, faded; it loses its power-up and any banana on its lane, cannot
  use one, and no longer holds the race open. A car stopped by a lost connection is simply last across the next line.
- **The winner** is the car left when every other one is out or its player left the room. It finishes when it
  crosses the last line, or at once when it is the only car left before that.
- **Ranking.** The winner first, then cars out by the lap they went out on, the last to go out first, then cars whose
  player left during the race. A player who leaves after going out keeps their place.
- **Cup.** Every round of a cup (§14) is an elimination race; points go by this ranking (10, 8, 6, 4, 2).

## 16. Open questions

- **O1 — laps against match length.** The default is 7 laps. Laps take a few seconds each at the default
  difficulty, so a race lasts about a minute plus the countdown and results; rooms that want the ticket's 2–3
  minutes raise `laps` (up to 20) or `difficulty`. Check in playtests.
- **O2 — physics constants.** All values in §5 are starting points.
- **O3 — power-up details.** Closed: earned per lap, used from the phone, the banana thrown ahead and avoidable
  (§13). Durations, distances and weights are starting values (see O2).
- **O4 — form labels.** Closed: the configuration labels, help and option labels are catalog keys (§9, ADR-0018),
  shown in the creator's language; the track editor names the Track field and its Custom option as the form shows
  them.
- **O5 — why a track is invalid.** Closed: the track editor (§6) lists `validateTrack`'s issues in the creator's
  language and marks where they are. A configuration sent without the editor (raw JSON) is still refused with the
  field path only.

## 17. Acceptance checklist

### MVP

- [ ] The creator opens a room; the big screen shows the `classic` track, the QR Code and empty lanes.
- [ ] 1–5 phones join; each gets a lane and colour, kept across reconnection; a 6th, or more than `lanes`, waits.
- [ ] Start race → countdown → racing; holding during the countdown moves the car from "go", with no penalty.
- [ ] Too fast in a curve deslots the car: flying off on the big screen, vibration and countdown on the phone, back
      at the same point after `deslotPenaltyMs`.
- [ ] The warning tell appears above 85% of the limit.
- [ ] `finish` `first`, `grace` and `all` end the race as specified; disconnected cars do not block `all`.
- [ ] Abort race returns to the lobby from countdown and racing.
- [ ] Results and the room leaderboard show colour, nickname and times.
- [ ] All seven presets render, including bridges on `figure8` and `grandprix` and the flat crossing of their
      `…Flat` versions; an invalid `custom` track is refused
      at room creation.
- [ ] The track editor draws a custom track in the room-creation form (add, drag, delete, start from a preset,
      reverse, undo and redo) with points in the order they were added, shows why a track is invalid in both locales, suggests a
      change towards a valid track that **Apply suggestion** carries out, and the room races on the drawn track.
- [ ] `throttleMode: 'analog'` shows the slider and drives the car proportionally.
- [ ] Conformance suite (`runExperienceConformance`), `rules/` unit tests, server tests with a fake clock, and an
      E2E in both locales pass.

### Power-ups and analog tuning

- [ ] With `powerUps` off, nothing about power-ups appears on either screen and the race is as in the MVP.
- [ ] With `powerUps` on, each completed lap but the last gives a car without one a power-up, shown on its phone
      and in the standings tower; the leader never gets a banana.
- [ ] A shield shows a ring for 6 s and absorbs one banana.
- [ ] A banana lands ahead of the next car still racing, on its lane, and deslots it when passed too fast; lifting
      below 40% of `vMax` passes it safely. The phone of a car hit by a banana says so.
- [ ] A boost shows a glow and lets the car take any curve flat out for 3 s.
- [ ] `throttleMode: 'analog'` slides through 32 steps, and the slider keeps its size off the track, so the level
      set during the penalty is the one the car comes back with.
- [ ] Lanes are fair: the same throttle in every lane gives the same race, deslots included; cars level at the line
      share a position, and a power-up draw or banana target never depends on the lane.

### Cup and saved tracks

- [ ] Choosing a preset in Track previews it in the track editor; Custom shows the drawing board; Cup points to the
      Cup field.
- [ ] A drawing saved by name appears in Start from and in the cup editor after a reload, in the same browser;
      saving an existing name asks first; deleting removes it from both lists; a broken store reads as empty.
- [ ] The cup editor builds 2–8 rounds from presets, saved tracks and new drawings, previews the selected round,
      reorders and removes rounds, and lists invalid drawn rounds in both locales; the server refuses an invalid round
      with its path.
- [ ] A cup races its rounds in order on their tracks; the big screen names the round and track; results show the
      points (10-8-6-4-2, shared on ties, 0 for a player who left); the lobby shows the standings and the next track.
- [ ] Abort race reruns the same round without points; End cup goes to the podium with the standings so far, from any
      round (the first included), and is refused outside a cup.
- [ ] After the last round the podium shows the final standings for 15 s, then a new cup starts at round 1 on 0
      points.
- [ ] A player who joins between rounds starts on 0 points; one who leaves keeps their points under their colour.
- [ ] The phone shows the round, the player's cup points and position, the points scored in a round and the final
      cup position.
- [ ] A room without a cup races exactly as before.

### Elimination

- [ ] With `mode: 'elimination'`, the race lasts one lap less than the cars on the grid, whatever `laps` and `finish`
      say; the lobby and the lap counter show it.
- [ ] On each lap the last car across the line is out: faded on the track, marked in the tower, named in a banner,
      heard as a falling tone; its phone shows "Eliminated" with the position and the lap.
- [ ] The race ends when one car is left; the results rank the winner, then the cars out from the last to go, with
      the lap each went out on.
- [ ] A player who leaves, or whose phone loses its connection, never stalls the race.
- [ ] In a cup, every round is an elimination race scored by that ranking.
- [ ] A `laps` room races exactly as before.

### Flat crossings

- [ ] `figure8Flat` and `grandprixFlat` race on the same tracks as `figure8` and `grandprix`, with a yellow box
      instead of the bridge.
- [ ] Two cars that meet at a flat crossing both fly off and serve the penalty; their phones say "Crash!". A running
      shield keeps its car on the track and ends.
- [ ] Cars that pass the crossing apart, or on a bridge, never crash.
- [ ] The track editor switches each crossing of a drawn track between a bridge and a flat crossing with its button,
      keeps the choice through edits, saved tracks and cup rounds, and the room races on it.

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
| Match length | About 2–3 minutes (depends on the configuration)              |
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
| Catalog               | `players: { min: 1, max: 5 }`, `visibility: 'listed'`, `locales: ['pt-BR', 'en-GB']` |
| Host actions          | Start race; Abort race (with confirmation)                                           |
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

- **Lobby.** The room opens here (the platform starts the experience when the room opens). The big screen shows
  the track, the join QR Code (large), the lanes with their players and the best-lap leaderboard. Start race needs
  at least one player in a lane; otherwise it is `COMMAND_NOT_ALLOWED`.
- **Countdown.** Lights 3-2-1-go. All cars sit side by side on the start line (§5 explains why no stagger is
  needed). There is no false start: throttle sent during the countdown is stored and applies from "go".
- **Racing.** `laps` laps. A lap is counted each time a car's distance passes a multiple of the track length.
- **End rule** (`finish`):
  - `first`: the race ends when the first car finishes.
  - `grace`: after the first car finishes, the others have `graceMs` to finish.
  - `all`: the race ends when every car still in it has finished. The host's Abort race is how researchers end
    it whenever they decide.

  Under every rule, a car whose player left stops holding the race open at once. A car whose player is
  disconnected does so only after 15 s offline in a row, so a locked screen or a Wi-Fi blip does not end
  the race; on reconnecting the player carries on. Finished and DNF cars brake to a stop.

- **Results.** Finishing order, then unfinished cars by distance, marked DNF. Shows race time and best lap per car
  for 10 s, then back to the lobby.
- **Abort race.** Host action with confirmation, from countdown or racing; back to the lobby, no results, best laps
  already set this race are discarded.

## 4. Controls

The phone is portrait, held in one hand like a trigger. `throttleMode` picks the control:

- **`hold`** (default): one big button (about 70% of the screen). Held = full throttle, released = none.
- **`analog`**: a vertical slider in 8 steps; the higher the thumb, the more throttle.

Both send the same command, `superautorama.throttle.set { level: 0..8, seq }`; `hold` sends only 0 or 8, and in a `hold`
room the server applies any level above 0 as 8, so a modified phone cannot gain finer control than everyone else.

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

**Speed.** Each step, with `level` from 0 to 8:

- target speed `vT = vMax × level / 8`;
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

**Deslot.** As soon as `v > limit(s)`, the car deslots:

- it leaves along the tangent (a short "flying off" animation on the big screen) and the phone vibrates
  (`navigator.vibrate`, where supported);
- it sits out `deslotPenaltyMs`, then goes back on the track at the same `s` with `v = 0`;
- throttle during the penalty is stored but has no effect.

**Warning tell.** Above 85% of the limit the big screen shows a wobble and tyre marks on the car, so players can
learn each curve.

Starting values (all constants in `rules/physics.ts`, tuned in playtests; units are virtual pixels, §6):

| Constant          | Start value                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vMax`            | 600 px/s                                                                                                                                                                                                           |
| `ACCEL`           | 500 px/s²                                                                                                                                                                                                          |
| `BRAKE`           | 1200 px/s²                                                                                                                                                                                                         |
| `COAST`           | 300 px/s²                                                                                                                                                                                                          |
| `GRIP`            | ≈ 2531: a curve of radius 80 px allows 75% of `vMax` (the tightest preset bends are 76–81 px); fast by default, only hairpins need a lift (`oval` is flat out); stricter through `difficulty` (1.5 ≈ 50%, 2 ≈ 38%) |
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
- crossovers at an angle of at least 30°, on a part with low curvature, away from the start/finish line;
- a minimum lap length, so a track cannot be trivially short, and a maximum one (checked on the control points
  before anything is built), so a crafted track cannot make validation expensive.

The platform answers an invalid configuration with the field path only, so the form marks `track` as invalid
without saying which rule failed. The track editor says why while the track is drawn: each issue of
`validateTrack` has a stable `code`, the numbers it quotes (`params`) and the places it concerns (`places`), and the
editor phrases it in the creator's language and marks those places on the preview. The English `message` of an
issue is a diagnostic for developers.

**Crossovers.** A track may cross itself (a bridge). Crossings are detected from the geometry; the segment that
comes later in point order goes over. The bridge is drawn on top with a shadow. There is no collision and no flat
crossing.

**Scenery.** Kerbs on the tightest curves, red/white tyre rows on the outside of fast curves, trees and grass tufts
on free ground. All are placed by `ui/scene.ts` from the geometry with a seed derived from the track, so every
screen draws the same scenery. None of it is configured.

**Presets.** Five built-in tracks in `rules/tracks/`, each validated by tests:

| Preset              | Character                                                  | Bridge |
| ------------------- | ---------------------------------------------------------- | ------ |
| `classic` (default) | The sketch's circuit: medium, a mix of bends and an S      | No     |
| `oval`              | For beginners: two long straights, two wide bends          | No     |
| `figure8`           | A figure eight crossing itself once                        | 1      |
| `hairpins`          | Technical: tight hairpins and short straights; the hardest | No     |
| `grandprix`         | Long and varied: fast sweepers, a chicane, one crossover   | 1      |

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
1600 × 900, with the tight bends widened for five lanes; lap length about 3,600 px.

**Track editor** (`ui/track-editor.ts`, the `track` editor of the `editors` entrypoint; SDK configuration field
editors, ADR-0017). The form mounts it in place of the JSON input of `track`; a toggle of the form still shows the raw
JSON, to paste a value. It only helps to fill the field: the server validates the configuration as above.

- **Preview.** The real look (grass, asphalt, kerbs, bridges, scenery) drawn by `buildStaticScene` and the canvas
  renderer, 16:9, as wide as the form, for the form's `lanes`. Point 1 is the start/finish line (a dark handle) and
  arrows show the race direction. A track too tight or too tangled to measure crossings is drawn without bridges;
  with fewer than four points, or points too far apart, only the control polygon is drawn.
- **Points.** Click or tap empty ground to add the next point: it always goes after the last one, so the race runs
  from point 1 in the order the points were added and the loop closes from the last point back to point 1. Drag a
  numbered handle to move it. A selected handle moves with the arrow keys (Shift: 10 px) and Delete or Backspace removes it. Points stay
  inside the 1600 × 900 space as whole numbers; at most 64.
- **Toolbar.** Start from a preset (a copy of its points to modify), Clear, Delete point, Reverse direction (same
  start point, opposite way).
- **Checks.** `validateTrack` runs on every change; the editor lists the issues or says the track is valid, and
  notes that the drawing is used only while Track is set to Custom (it cannot change that field).
- **Suggestions** (`ui/track-editor-suggest.ts`). While the track is invalid (from four points on), the editor looks
  for the smallest single change that makes it valid: moving one point (near the marked places, or any point when
  the issue has no place) by up to 260 px, or adding one point beside a side next to them. Candidates are tried
  nearest first and checked with `validateTrack`, in slices between frames, starting 250 ms after the last edit and
  dropped by any edit or drag. A change that makes the track valid wins; otherwise the one that brings it closest
  (validation gets further through the rules, else the first failing rule is less far off, else fewer rules fail),
  and applying it leads to the next suggestion. The suggestion is drawn as a green mark with dashed lines from the
  point or its neighbours, described in the status, and applied only with **Apply suggestion**. With no single
  change that helps, the editor says so.
- **Value.** Every edit sets the field to `{ "points": [[x, y], …] }` (a drag sets it when it ends); with no points
  the field is empty.

## 7. Screens

### Big screen (`ui/display.ts`)

- Full-screen canvas: grass, track, bridges, scenery, cars. Interpolates the published states about 60 ms in the
  past for smooth motion (as Stackles does).
- HUD: a standings tower (position, colour swatch, nickname, lap or status), the lap counter, the countdown lights, and the results
  overlay.
- Lobby: the join QR Code large (from `context.join` with `createJoinQr`), the lanes with their players, and the
  best-lap leaderboard. During a race the QR Code is small in a corner.
- The track geometry is not sent in the state: the big screen resolves it from the configuration
  (`context.configuration`) with the same `rules/` code as the server.

### Phone (`ui/controller.ts`)

The background is the player's car colour. It shows:

| State              | Phone shows                                       |
| ------------------ | ------------------------------------------------- |
| Lobby, with a lane | "You are <colour>", waiting for the race          |
| Lobby, track full  | Waiting for a free lane                           |
| Countdown          | The lights, mirrored; the trigger is already live |
| Racing             | The trigger (or slider), lap x/N, position        |
| Deslotted          | The penalty counting down; vibration on entry     |
| Finished / DNF     | Position and race time, until the lobby returns   |

Every string goes through `context.t()`.

## 8. Results and leaderboard

- **Race results**: position, colour, nickname, race time (or DNF), best lap.
- **Room leaderboard**: the best lap time per player for the room session, shown on the big screen in the lobby
  (colour swatch, nickname, time). When a player leaves the room, their entry keeps the colour and the time but
  loses the nickname and id (ADR-0012: a departed player is removed from the public state); the screens show the
  colour name instead. It resets when the room restarts. The configuration is fixed for the room, so every entry is on the same track.

## 9. Configuration

One flat `configurationSchema` (strict Zod object) in `src/contracts.ts`, so the room-creation form can render it.
Empty fields take the defaults. Each field's label and help (`.meta({ title, description })`) and each option's label
(`x-vuoo-option-labels`) are keys of the game catalogs, `superautorama.config.<field>.title`, `.description` and
`.option.<value>` (ADR-0018); the form shows them in the creator's language, and the conformance test checks that
every one exists in both locales.

| Field             | Form input | Default    | Range / values                                                                   |
| ----------------- | ---------- | ---------- | -------------------------------------------------------------------------------- |
| `trackPreset`     | enum       | `classic`  | `classic`, `oval`, `figure8`, `hairpins`, `grandprix`, `custom`                  |
| `track`           | track editor (§6), JSON as fallback | — | `{ "points": [[x, y], …] }`; required if, and only if, `trackPreset` is `custom` |
| `lanes`           | integer    | 5          | 1–5                                                                              |
| `laps`            | integer    | 7 (see O1) | 1–20                                                                             |
| `difficulty`      | number     | 1.0        | 0.5–2.0                                                                          |
| `deslotPenaltyMs` | integer    | 2000       | 0–10000                                                                          |
| `throttleMode`    | enum       | `hold`     | `hold`, `analog`                                                                 |
| `finish`          | enum       | `grace`    | `first`, `grace`, `all`                                                          |
| `graceMs`         | integer    | 15000      | 1000–120000; used only with `grace`                                              |

`track` with any preset other than `custom` is refused, so a drawn or pasted track is never silently ignored. The
field names the game's `track` editor with `.meta({ [CONFIG_EDITOR_META_KEY]: 'track' })`.

## 10. Commands, events and state

| Name                          | Kind                  | Actor       | Payload                                                                                       |
| ----------------------------- | --------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `superautorama.throttle.set`  | command               | participant | `{ level: int 0..8, seq: int ≥ 0 }`                                                           |
| `superautorama.race.start`    | command (host action) | host        | `{}`                                                                                          |
| `superautorama.race.abort`    | command (host action) | host        | `{}`                                                                                          |
| `superautorama.race.started`  | event                 | —           | `{ raceId, lanes: [{ participantId, lane }] }`                                                |
| `superautorama.car.deslotted` | event                 | —           | `{ raceId, participantId, lap, s }`                                                           |
| `superautorama.lap.completed` | event                 | —           | `{ raceId, participantId, lap, lapMs }`                                                       |
| `superautorama.race.finished` | event                 | —           | `{ raceId, results: [{ participantId, lane, position, raceMs \| null, bestLapMs \| null }] }` |
| `superautorama.race.aborted`  | event                 | —           | `{ raceId }`                                                                                  |

Rejections: `throttle.set` from a player without a car in the race, or outside countdown/racing, is
`COMMAND_NOT_ALLOWED`; a host action that does not apply now is `COMMAND_NOT_ALLOWED`.

Events are for the screens (effects, sounds, toasts); the public state alone must be enough to draw the race.
`race.started` is emitted when the countdown begins (it carries the lane map); "go" is the phase change to
`racing` at `goTick`.
Times are in server simulation time (steps × 1000 / 60) counted from "go", never the client clock.

**No telemetry in this phase.** Research metrics are out of scope for now: no per-lap throttle logs and no
metrics events. The rules keep `s`, `v` and the throttle level per step, so recording can be added later
without changing them.

**State.** Public state (readable keys: five cars make it small; distances as integers), defined in `src/contracts.ts`: phase, race id, tick, countdown/end ticks, the
lane map (participant id, lane, nickname), and per car `s`, `v`, lap, status (`run`, `off`, `fin`, `dnf`), the
warning flag and the penalty's remaining ticks; the results and leaderboard when relevant. Private state per player:
lane, phase, lap, position, status, penalty remaining and result: enough for a reloaded phone to resume.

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
│   ├── tracks/              # the five presets
│   ├── physics.ts           # one 60 Hz step: speed, limit, deslot, laps
│   └── race.ts              # lobby → countdown → racing → results; lanes; end rules; ranking
├── server/superautorama.ts  # Experience adapter: injected scheduler and clock, commands, publishing
├── ui/
│   ├── display.ts           # mount(); HUD, QR Code, interpolation buffer
│   ├── scene.ts             # pure: (track, state, time) → Scene
│   ├── renderer.ts          # Renderer interface
│   ├── canvas2d-renderer.ts # the only Renderer for now
│   ├── controller.ts        # mount(); phone screens (§7)
│   ├── input-sender.ts      # coalesced throttle sending (§4)
│   ├── editors.ts           # `editors` entrypoint: the `track` editor of the room-creation form (§6)
│   ├── track-editor.ts      # the editor's DOM, pointer and keyboard input, preview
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
2. `ui/renderer.ts` declares `Renderer { mount(host), draw(scene), resize(), destroy() }`.
3. `ui/canvas2d-renderer.ts` implements it with the 2D canvas API (paths, circles, rects, `setLineDash`,
   transforms): everything the sketch used, without a dependency.

Replacing the engine means writing one new `Renderer`; adding p5.js or another library also needs an ADR
(`docs/adr/README.md`).

## 13. Phase 2 (not in the MVP)

- **Power-ups**:
  - **Shield**: protects against bananas.
  - **Banana**: deslots an opponent.
  - **Boost**: the car cannot deslot in curves while it lasts.

  How they are picked up and triggered is open. The rules should leave room for a per-car "deslot immune" flag
  and per-lane hazards.

- **Analog tuning**: a finer slider, or pressure input where the phone supports it.

## 14. Open questions

- **O1 — laps against match length.** The default is 7 laps. Laps take a few seconds each at the default
  difficulty, so a race lasts about a minute plus the countdown and results; rooms that want the ticket's 2–3
  minutes raise `laps` (up to 20) or `difficulty`. Check in playtests.
- **O2 — physics constants.** All values in §5 are starting points.
- **O3 — power-up details** (§13).
- **O4 — form labels.** Closed: the configuration labels, help and option labels are catalog keys (§9, ADR-0018),
  shown in the creator's language; the track editor names the Track field and its Custom option as the form shows
  them.
- **O5 — why a track is invalid.** Closed: the track editor (§6) lists `validateTrack`'s issues in the creator's
  language and marks where they are. A configuration sent without the editor (raw JSON) is still refused with the
  field path only.

## 15. MVP acceptance checklist

- [ ] The creator opens a room; the big screen shows the `classic` track, the QR Code and empty lanes.
- [ ] 1–5 phones join; each gets a lane and colour, kept across reconnection; a 6th, or more than `lanes`, waits.
- [ ] Start race → countdown → racing; holding during the countdown moves the car from "go", with no penalty.
- [ ] Too fast in a curve deslots the car: flying off on the big screen, vibration and countdown on the phone, back
      at the same point after `deslotPenaltyMs`.
- [ ] The warning tell appears above 85% of the limit.
- [ ] `finish` `first`, `grace` and `all` end the race as specified; disconnected cars do not block `all`.
- [ ] Abort race returns to the lobby from countdown and racing.
- [ ] Results and the room leaderboard show colour, nickname and times.
- [ ] All five presets render, including bridges on `figure8` and `grandprix`; an invalid `custom` track is refused
      at room creation.
- [ ] The track editor draws a custom track in the room-creation form (add, drag, delete, start from a preset,
      reverse) with points in the order they were added, shows why a track is invalid in both locales, suggests a
      change towards a valid track that **Apply suggestion** carries out, and the room races on the drawn track.
- [ ] `throttleMode: 'analog'` shows the slider and drives the car proportionally.
- [ ] Conformance suite (`runExperienceConformance`), `rules/` unit tests, server tests with a fake clock, and an
      E2E in both locales pass.

# Fire x Water — Game Design Document

A cooperative puzzle platformer for two. The big screen shows the whole level; each phone controls one character.
Fire walks through lava, Water through water, and acid kills both. Levers, hold buttons and moving platforms make
each player open the way for the other. Each collects their own gems to open their own door, and both must stand at
their open doors before the clock runs out.

- Ticket: CIAT-362 (sub-task of CIAT-358).
- Built as a VUOO experience: [adding-a-game.md](../../docs/guides/adding-a-game.md),
  [experience-sdk.md](../../docs/experience-sdk.md). Starting point: `experiences/template`. The platformer physics
  and the phone controls start from a copy of `experiences/stackles` (experiences cannot import each other).
- Visual reference: the mock attached to CIAT-362 (a flame and a droplet with faces, dark stone, a timer bar, pools
  sunk into the floor). Characters, levels and art are our own: nothing is copied from existing games in this genre
  (such as the Fireboy and Watergirl series).

## 1. Overview and pillars

|              |                                                                    |
| ------------ | ------------------------------------------------------------------ |
| Genre        | Cooperative puzzle platformer                                      |
| Players      | Exactly 2: one Fire, one Water                                     |
| Level length | Up to 180 s by default (60–600 s through the configuration)        |
| Screens      | Big screen (the whole level) + one phone per player (controller)   |
| Language     | `pt-BR` and `en-GB` UI catalogs; levels contain no text            |

Pillars:

1. **Each one opens the other's path.** Levers, hold buttons and moving platforms make one player wait for, and rely
   on, the other. What researchers study: division of tasks, waiting and trust in the partner.
2. **Readable at a glance.** The whole level fits the big screen. Fire and Water differ by shape as well as colour.
3. **Levels are data.** Every level is JSON in one format checked by one validator. The game ships ten built-in
   levels; a creator can add up to five of their own, made in the room form's level editor, which play after them,
   without code changes.
4. **No personal data.** Players are a character and the nickname they typed.

## 2. Platform fit

| Item                  | Decision                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Key / namespace       | `vuoo.firewater` / `firewater`                                                               |
| Package / folder      | `@vuoo/firewater` / `experiences/firewater`; CSS prefix `fw-`                                |
| Title                 | "Fire x Water" in both locales                                                               |
| Presentation          | `{ display: 'required', creator: 'display' }`; no single-device (`none`) version in the MVP  |
| Capabilities          | `multiplayer`, `controller` (no `pause`: the game freezes in its own Paused phase, for a disconnect or the host's Pause, §3) |
| Catalog               | `players: { min: 2, max: 2 }`, `order: 50`, `visibility: 'listed'`, `locales: ['pt-BR', 'en-GB']` |
| Host actions          | Start level; Pause level; Resume level; Restart level (with confirmation); Play level, with a list of the room's levels; Set hearts, Set time and Set respawn, each with a list (§3, ADR-0020): 8 actions, the most a manifest may declare; the platform offers them in the room settings and in Game controls on the creator's big screen |
| Phone shows the level | No (`SHARED_ON_PHONE = false`)                                                               |

**Seats and roles.** The first player to join is Fire, the second is Water; there is no swap. A third join is
refused by the platform (`ROOM_FULL`); with exactly two players (`players` 2–2), the room form asks for no participant
limit and the room is created for 2. A player keeps their role across reconnection. A player who leaves frees their
role: a participant already waiting without a role takes it at once, otherwise the next to join does. The creator
watches on the big screen and holds no seat.

## 3. Level flow

```text
LOBBY ──Start level──▶ COUNTDOWN ──3 s──▶ PLAYING ──both at open doors──▶ CLEARED ──Play level──▶ COUNTDOWN
                                             │                               └──(last level)──▶ FINISHED
                                             └──3rd death or clock at 0──▶ FAILED

any phase ──Play level N──▶ COUNTDOWN of level N (both players here), else LOBBY of level N
COUNTDOWN or PLAYING ──Pause level──▶ PAUSED ──Resume level──▶ COUNTDOWN (3-2-1, where it stopped)
```

- **Lobby.** The room opens here, on level 1, with 3 hearts and 3 minutes. The big screen shows the level, the join QR Code (large) and the
  two role slots. Start level needs both roles seated and online; otherwise it is `COMMAND_NOT_ALLOWED`.
- **Countdown.** 3-2-1 over the level, with both characters at their spawns. The clock does not run. Input sent
  during the countdown is stored and applies from "go".
- **Playing.** The clock runs from "go" (§5.6).
- **Cleared** (both characters stand in their own open doors at the same moment) or **Failed** (a player loses their
  last heart, or the clock reaches zero) show the level summary (§8). Play level goes on to another level; Restart level replays this one.
- **Finished.** Clearing the last level shows the final summary (§8). It stays until the host uses Restart level
  (replays the last level), plays a level, or uses the platform's room restart (back to the lobby of
  level 1).
- **Play level** (host): the host picks one of the room's levels from a list ("Level 3: The Crossing", or a custom
  level under its own name; the list shows the level being played) and the pick plays it at once, with no button, from
  any phase; no level waits for the ones before it to be cleared. With both roles seated and online, the level starts from its countdown with the level reset, full hearts
  and a fresh clock (the same level again is a new attempt); otherwise its lobby opens and waits for the players.
  The clears so far stay for the final summary.
- **Set hearts** and **Set time** (host, any phase): the host picks the hearts each player has (1 to 5) and the
  time limit (1 to 10 minutes) from a list; a pick applies at once, with no button. The lists start on 3 hearts and 3 minutes and show the
  values in effect. A new value
  applies from the next level set up (Start, Restart or Play level) for the rest of the room session; a level under
  way keeps its hearts and clock, and the level waiting in the lobby takes it at once.
- **Set respawn** (host, any phase): where a character comes back after a death (§5.5), picked from a list that
  applies at once, with no button: "At the level start" (its own spawn; the list starts here) or "Last safe spot". The
  next respawn follows the pick, a character already waiting to respawn included, for the rest of the room session.
- **Restart level** (host, with confirmation): from any phase except the lobby, back to the countdown of the same
  level with the level reset, full hearts and a fresh clock. If a player is offline, the restarted level waits in
  Paused. With a role empty, Restart level is refused (`COMMAND_NOT_ALLOWED`).
- **Paused.** A player disconnecting during Countdown or Playing freezes the level: simulation and clock stop, and
  the big screen shows "Waiting for <nickname>…". On reconnection a 3-2-1 countdown resumes it where it stopped.
- **Pause level** (host): freezes a level in Countdown or Playing the same way, and the screens say the host paused
  it. It stays paused until **Resume level** (host), even with everyone online; Resume level then carries on with a
  3-2-1 where it stopped, or keeps waiting for a player still offline. Pause level is also accepted while the level
  waits for a player, so it does not resume on their return. Start, Restart or Play level, and a player
  leaving, end the host's pause.
- **A player leaves** (left the room, or 60 s offline, the platform's reconnection window):
  - during Countdown, Playing, Paused or Failed: the level is abandoned and the game returns to the lobby on the
    same level;
  - during Cleared: back to the lobby on the next level (the clear counts);
  - in the lobby or Finished: the role just frees.

## 4. Controls

The phone is held in landscape; in portrait it shows a "rotate your phone" hint (as Stackles does). Four zones: ◀ and ▶
on the left (hold) under the left thumb, **Action** and **Jump** on the right under the right thumb. Multi-touch, so a player can run and jump at once. Pointer handling
follows Stackles (`setPointerCapture`, `touch-action: none`; `pointercancel` and `lostpointercapture` release the
button), so a finger sliding off a zone releases it.

- One command: `firewater.input.set { buttons, seq }`, a bitmask with left `1`, right `2`, jump `4`, action `8`.
- Sent on change, at least 50 ms apart, latest value wins (as Stackles' input sender), within the platform limit of
  10 commands per second per participant with a burst of 20. The sender never drops a press: a jump or action
  pressed and released inside one gap is still sent as pressed, then as released.
- The phone restarts `seq` at 1 on every mount. The server keeps the latest mask per character and applies an input
  whose `seq` is higher than the last one applied, or exactly 1: a fresh sender after a reload or a remount, which
  the platform does not always announce. Other late or repeated sends are ignored. The last `seq` resets on join,
  reconnect, disconnect, leave and every level setup. A disconnect clears the mask.
- The phone stops sending when the experience is not running, and after a restart it sends the buttons still held,
  because the server released them.
- Jump and action presses are latched until the next simulation step, so a tap shorter than a step is never lost.
- A jump buffer (about 100 ms) and coyote time (about 80 ms) hide the 100–150 ms between finger and screen.
- The phone vibrates on death (`navigator.vibrate`, where supported).

## 5. Rules

Everything in this section lives in `rules/`: pure functions, a fixed 60 Hz step, no randomness and no clock, so the
same inputs always give the same world. Units are tiles; positions are published in sixteenths of a tile.

### 5.1 Movement

Both characters move the same way; they differ only in which pools kill them.

- Bodies are axis-aligned boxes. Solid tiles block from every side; one-way platforms block only from above (a
  character jumps up through them and lands on top). The grid edges are solid.
- **Characters pass through each other**: no collision and no standing on each other.
- A character standing on a moving platform is carried by it.

Starting values (all constants in `rules/physics.ts`, tuned in playtests, O1):

| Constant            | Start value                 |
| ------------------- | --------------------------- |
| Body                | 0.8 × 1.2 tiles             |
| `MAX_SPEED`         | 6 tiles/s                   |
| `ACCEL`             | 40 tiles/s²                 |
| `FRICTION`          | 50 tiles/s²                 |
| `GRAVITY`           | 60 tiles/s²                 |
| `JUMP_SPEED`        | 19 tiles/s (apex ≈ 3 tiles) |
| `MAX_FALL`          | 20 tiles/s                  |
| `COYOTE_STEPS`      | 5 (≈ 83 ms)                 |
| `JUMP_BUFFER_STEPS` | 6 (100 ms)                  |
| `RESPAWN_STEPS`     | 90 (1.5 s)                  |

### 5.2 Pools and hazards

- A pool tile (`L` lava, `W` water, `A` acid) is floor sunk half a tile: a character walks across it standing in the
  liquid, as in the mock. Touching the liquid applies the rule:

  | Pool  | Fire  | Water |
  | ----- | ----- | ----- |
  | Lava  | safe  | dies  |
  | Water | dies  | safe  |
  | Acid  | dies  | dies  |

- Only pools kill. Moving platforms and gates never crush: a mover stops while a character blocks it and carries on
  when the way is free.

### 5.3 Devices and moving parts

- **Lever**: pressing Action while overlapping it toggles it on or off; it stays until toggled again.
- **Hold button**: active while at least one character stands on it.
- Either character can use any lever or button.
- **Movers** (platforms and gates; the kind only names its role in the level, and both are drawn alike) are solid
  boxes that move along a straight horizontal or vertical line from `from` to `to`. **Every change of one of its
  `triggeredBy` devices turns it around**: it moves toward `to` while an odd number of them is active, and back toward
  `from` while an even number is (none included); a device named twice counts once. With two hold buttons on one
  gate, one player on the first sends the gate to `to`; the other stepping on the second while the first is still
  held sends it back to `from`; either stepping off sends it to `to` again.

### 5.4 Gems and doors

- Each gem belongs to one element. A character collects a gem of their element by touching it; the other character
  passes through it.
- Each element has its own door. The door shows its owner's count (for example 2/4) and opens visibly once its owner
  has collected every gem of their element. With no gems of an element, that door is open from the start.

### 5.5 Hearts and respawn

- Each player starts every level with the hearts the host set (Set hearts, §3; 3 at first); Restart level refills
  them.
- A death costs one heart. While the player has hearts left:
  - the character vanishes with a short effect on the big screen; the phone vibrates and shows one heart fewer;
  - inputs are ignored and, after 1.5 s, the character reappears where the host's Set respawn says (§3): at its own
    spawn, or at its last safe spot, still facing the same way. The safe spot comes from the character's ground trail:
    the spots of the level's own ground it stood on alive (tiles or the floor of a pool that does not kill it, never a
    mover), half a tile apart, the newest 32 kept. It is the newest spot at least 3 tiles from where the character
    fell, or the farthest spot when none is that far. A spot a mover covers is skipped, so the character never comes
    back inside a platform or gate; when movers cover them all, it reappears at its spawn. The trail then ends where it
    reappeared;
  - everything else stays as it was: the partner, levers, movers, collected gems and the clock. A hold button the
    dead character stood on is released, so what it drives returns.
- The death that takes a player's last heart fails the level ("Out of hearts").

### 5.6 Clock and outcome

- Time limit: the host's Set time (§3), the same for every level; 180 s until the host sets another. Levels have no
  time limit of their own.
- The clock runs only in Playing; it stops in Countdown and Paused.
- **Cleared**: at the end of a step, both characters are alive and each overlaps their own open door. Checked before
  the clock, so a clear on the last step counts.
- **Failed**: a player's last heart is lost ("Out of hearts") or the clock reaches zero ("Time's up").
- Times are server simulation time (steps × 1000 / 60) counted from "go", never a phone's clock.

## 6. Level model

**Space.** A fixed grid of 32 × 18 tiles (16:9). The big screen scales it to fit. Coordinates are `[x, y]` in
tiles, origin at the top left, y pointing down.

**Format** (strict Zod schema in `src/contracts.ts`, re-exported by `src/rules/level.ts`):

```json
{
  "id": "hold-on",
  "tiles": ["################################", "#..............................#", "…16 more rows…"],
  "spawns": { "fire": [2, 15], "water": [4, 15] },
  "doors": { "fire": [27, 3], "water": [29, 3] },
  "gems": [
    { "element": "fire", "at": [10, 12] },
    { "element": "water", "at": [14, 12] }
  ],
  "devices": [
    { "id": "lever1", "kind": "lever", "at": [6, 9] },
    { "id": "button1", "kind": "button", "at": [20, 13] }
  ],
  "movers": [
    {
      "id": "lift1",
      "kind": "platform",
      "size": [3, 1],
      "from": [12, 14],
      "to": [12, 8],
      "speed": 2,
      "triggeredBy": ["lever1"]
    }
  ]
}
```

| Tile | Meaning                                  |
| ---- | ---------------------------------------- |
| `.`  | Empty                                    |
| `#`  | Solid                                    |
| `-`  | One-way platform (blocks from above)     |
| `L`  | Lava pool                                |
| `W`  | Water pool                               |
| `A`  | Acid pool                                |

Spawns, doors, gems and devices sit on cells. A door is 1 × 2 tiles and `at` is its lower cell. A mover's `from`
and `to` are the top-left cell of its box.

A custom level (§9) has the same format plus its `name`, 1–40 characters typed by the creator. The name is content,
shown as typed in every language; it is not a catalog entry. A room plays the ten built-in levels and then its
custom levels, in the order of the form, as levels 11 to 15 (`levelSetOf` in `src/rules/levels`).

**Validation** (`validateLevel` in `src/rules/level.ts`; the built-in levels are checked by unit tests, and the same
check refuses a custom level at room creation with `INVALID_CONFIGURATION` and the path of each broken rule, such as
`customLevels.1.spawns.fire`). Each issue carries a code from `LEVEL_ISSUE_CODES` and its numbers, so the level
editor (§7) says it in the creator's language and marks it on the board:

- exactly 18 rows of 32 characters, all from the legend;
- the border is wall all round, as in the built-in levels: the top and bottom rows and the first and last columns
  (`OPEN_BORDER`, one issue for the whole border; the editor marks each gap);
- exactly one spawn and one door per element, each on an empty cell with an empty cell above and solid or one-way
  ground below; none in a pool or on a mover's path;
- 0–20 gems per element, each on an empty cell;
- at most 10 devices and 10 movers; unique ids; every `triggeredBy` id names an existing device; devices on empty
  cells with ground below;
- mover `size` 1–8 tiles per side, `from` and `to` on the same row or column, the whole box inside the grid along
  its path, `speed` 0.5–8 tiles/s;
- no two pieces on the same tile: a spawn, a door (its tile and the one above), a gem, a device and a mover's box
  where it starts (`OVERLAP`, naming the piece that was there first). A spawn or door on a mover's box is already
  "on a mover's path"; a gem or a device on its path is allowed, as the mover passes by;

Not checked: whether a level can be solved. Playtests cover that for the built-in levels; a creator checks their
own.

**Built-in levels** (`src/rules/levels/*.json`, played in this order). Their names are entries in the locale
catalogs; the JSON holds no text.

| #   | Id            | What it teaches                                                                                  |
| --- | ------------- | ------------------------------------------------------------------------------------------------ |
| 1   | `first-steps` | Running, jumping, safe and deadly pools, gems and doors; no devices                              |
| 2   | `hold-on`     | A hold button keeps a gate open for the partner; a lever moves a platform; each waits once       |
| 3   | `crossing`    | Acid, a moving platform to time, two hold buttons used in turns; every element                   |
| 4   | `up-and-over` | Climbing one-way steps; each lever opens the partner's gate; the top gate held open in turns     |
| 5   | `together`    | A ferry and a lift each sent by one player and fetched by the other; a gate to the doors |
| 6   | `airlock`     | One hold button opens the outer gate and closes the inner one, so one player waits inside the airlock; a lever sends the partner up a lift; a held bridge |
| 7   | `counterweight` | One lever sends two lifts the opposite ways; a hold button at the top turns them around while held; a held gate into the vault, whose lever opens the partner's gate |
| 8   | `ferries`     | A river crossing on two ferries, each called from both of its ends, in a set order; a lid over acid held by one player, turned back by the other's lever and sent over again as the first steps off |
| 9   | `relay`       | The players start apart, one corridor each, and clear each other's way with buttons and levers; then back together, a button and a lever on the last gate |
| 10  | `grand-finale` | Finale: a ferry, an airlock, a counterweight and a vault, one floor at a time; every tile |

The exact layouts are drawn during implementation and reviewed in playtests (O2).

## 7. Screens

### Big screen (`ui/display.ts`)

- Full-screen canvas with the level in a frame of wall, one row above it and one column at each side (34 × 19 tiles,
  about 16:9), scaled to fit. Dark stone background, tiles, pools (lava with bubbles,
  water with waves, acid green and bubbling), levers and buttons (each in its own colour, on the lever's ball and the
  button's cap; drawn 1.3 times their tile, whole, so their colour reads at a glance, a lever rising a little above its
  tile), movers (platforms and gates alike: a steel block with a few wide diagonal stripes, about 3
  on a new platform and 2 or 3 on a new gate, in the colours of the levers and buttons that drive it, narrower only
  when more of them drive it than there are stripes, so every colour shows; with a light per device
  that glows while it is on, and arrows on the block, ▲▼ or ◀▶, for the ways it travels, the one it is going
  lit; nothing in the scenery marks its path), gems (angular for Fire, round for Water), doors (arched gateways
  drawn wider and taller than their 1 × 2 cells, so a character fits in the doorway, with their element's gems spread
  around the outline, lit once collected and dark until then), and the characters (a flame and a droplet with faces,
  turned toward where they move).
- Interpolates the published states about 80 ms in the past for smooth motion (as Stackles does).
- HUD: at the top, the level's title ("Level 6: Airlock"; a custom level's long name cut short with "…") and the
  timer bar with the seconds left, between the two player panels; for each player the element icon, nickname,
  hearts and gems x/y. Large enough to read across a room: pills a tile tall, in front of two rows of wall (the
  frame's row and the level's top row), clear of the level below them; room in each player panel for 5 hearts and
  "20/20".
- Lobby: the join QR Code large (`createJoinQr` with `context.join`), the two role slots (nickname, or "waiting for a
  player"), the level's number and name, and a hint for the host to start the level from Game controls. During play
  the QR Code is small in a corner.
- Overlays: the 3-2-1 countdown, "Waiting for <nickname>…" or "The host paused the level" while paused, the level
  summary and the final summary.
- The level layout is not in the state: the big screen looks it up from the public `levelIndex` in the room's
  levels (`levelSetOfRoom(context.configuration)` in `rules/levels`: the built-in ones, then the room's own, as the
  server does). A custom level is titled with its own name.

### Sound

Only the big screen makes sound; the phones stay silent and vibrate. Every sound is synthesised with the Web Audio
API (`ui/sound-board.ts`, adapted from Super Autorama's), so the game ships no audio files. What to play is decided
apart from playing it (`ui/sound-cues.ts`, pure). There are two channels, turned on and off apart: the **music**
and the **sound effects** (every sound of the characters and the scenery in the table below). There is no sound for
landings.

| Phase                     | Music                                                                         |
| ------------------------- | ----------------------------------------------------------------------------- |
| Lobby                     | A calm loop in A minor while the players join: a deep pulse, a rippling arpeggio and a drop now and then |
| Playing                   | An adventurous loop in D minor, kept under the effects: a soft kick and shaker, a walking bass and a plucked figure |
| 3-2-1, paused, a result   | None, so the beeps and fanfares stand alone; a loop starts again from its first bar |

The sound effects:

| Moment                         | Heard from                    | Sound                                                    |
| ------------------------------ | ----------------------------- | -------------------------------------------------------- |
| Each 3-2-1 digit; "Go!"        | The drawn frame               | A beep; a higher, longer one                             |
| A gem                          | `gem.collected`               | A chime: warm with a crackle for Fire, bubbly for Water  |
| A door opens                   | `door.opened`                 | A rising arpeggio, after the chime of the last gem       |
| A death                        | `player.died`, by `cause`     | Lava: a sizzle; water: a splash and steam; acid: a hiss with bubbles |
| A respawn                      | The drawn frame               | A soft rising tone                                       |
| Running                        | The drawn frame (the run bob) | A soft step on each footfall: a crackle of embers for Fire, a plip for Water |
| A jump                         | The drawn frame (the take-off) | A whoosh going up for Fire, a rising bloop for Water    |
| A lever; a hold button         | The drawn frame (`devices`)   | A click on and a lower clunk off; a thud down and a pop up |
| The last 10 seconds            | The drawn frame (the timer)   | A tick on each second the timer shows, down to 0:01      |
| Cleared; failed; finished      | The drawn frame (the phase)   | A short fanfare; a falling phrase; a longer fanfare      |

- An event's sound starts when the delayed drawing reaches the event (80 ms after it arrives), with its effect.
- Frame sounds follow what is drawn, so the beeps match the digits on screen. The state carries positions only, so
  movement is read from the drawn speed: a character runs faster than half the running speed along the ground (it
  bobs, and each bob is a step), and jumps when it starts rising faster than 12 tiles/s. Stepping up out of a pool
  and the moving platforms stay below both, so a rider standing on the ferry neither bobs nor steps. Footsteps vary a
  little in pitch so a run never repeats exactly. The first frame only sets the baseline: a big screen that opens
  mid-level does not replay what it already shows. Respawns, movement, devices and ticks count only within one attempt
  at a level, so a restart is silent until its 3-2-1.
- Two buttons on the stone border in the bottom-left corner, which every level keeps solid, turn the music (🎵, struck
  through when off) and the sound effects (🔊, 🔇 when off) on and off, each without touching the other. The browser
  keeps which are off (local storage), so a big screen that reloads stays as it was left; both are on at first.
- Browsers start audio only after a gesture. Until then each button that is on says "Click to turn the music on" or
  "Click to turn the sound effects on"; any click or key on the page also turns the sound on, but never a channel
  turned off. Once on, each button only turns its own channel off and on. Without Web Audio the buttons are hidden.

### Phone (`ui/controller.ts`)

The background is the player's element colour, with the character's shape.

| State            | Phone shows                                                 |
| ---------------- | ----------------------------------------------------------- |
| Lobby            | "You are Fire" or "You are Water"; waiting for the partner or the host |
| Countdown        | 3-2-1; the controls are already live                        |
| Playing          | The four controls                                           |
| Dead             | "Respawning…" for 1.5 s; vibration on entry |
| Paused           | "Waiting for <nickname>…", or "The host paused the level"   |
| Cleared / Failed | The level summary                                           |
| Finished         | The final summary                                           |

Every string goes through `context.t()`.

### Level editor (`ui/level-editor.ts`)

The editor of the `customLevels` field in the room-creation form (SDK configuration editors, ADR-0017), in plain
DOM, like Super Autorama's track editor. It only fills the field: it runs in the creator's browser, and the server
checks the configuration again (§9).

- **My levels**, in play order, numbered 11 to 15 after the ten built-in levels, as the room plays them; at most 5.
  A level is added new (a floor with both starts and both doors, valid
  as it is), as a copy of a built-in level, from the levels saved in this browser, or from a file; each row edits,
  moves up or down, or removes its level. Export downloads every level as `fire-x-water-levels.json`; import takes
  one level, a list or `{ "levels": [...] }`, names any level without a name, and stops at 5 levels.
- **The board** draws the level with the big screen's scene and renderer, without the HUD, under a grid and the
  editor's marks: where each platform or gate moves to (dashed), broken rules (red), the selected piece (yellow) and
  the cell under the pointer, or the piece the tool would place there. Above it are the level's name and the tools. Each tool's button
  shows its piece drawn with the big screen's art (an acid pool for Acid, the lever for Lever, Fire for Fire start)
  above its name; Select and Remove show a pointer and a cross. Beside them in Edit, Enlarge (four corners pointing
  out) is a button, not a tool:

  | Group      | Tools                                                    | A click on the board                                  |
  | ---------- | -------------------------------------------------------- | ----------------------------------------------------- |
  | Tiles      | Wall, One-way platform, Lava, Water, Acid                | Paints the tile; dragging paints a line               |
  | Players    | Fire start, Water start, Fire door, Water door, gems     | Moves the start or door; adds a gem, or removes it    |
  | Mechanisms | Lever, Button, Platform, Gate                            | Adds the piece and selects it, or selects one there   |
  | Edit       | Select, Remove                                           | Selects a piece; removes a gem, device or mover, else empties the tile; dragging removes along a line |

  A new platform or gate then asks where it moves to: the next click sets the end, along its row or column (its own
  place keeps it still), and Esc cancels. No edit breaks a rule of the level (Validation, §6): under the pointer,
  the board shows what a click would take (the piece placed, moved or removed, with a door's tile and the one above
  and a platform's or gate's box; the tile painted or cleared; the end of a platform's or gate's way) in green where
  the click does it, and in red where it would break a rule or pass a limit (a lever in the air or on a wall, a
  start on a gem, a wall over a lever, the floor cleared from under a start, a way over a door, a gap in the wall
  around the level), and a click there does nothing. The wall around the level is fixed, as in the built-in levels:
  no tile and no Remove opens it. A platform's or gate's width or height that would break one is refused: the field keeps the size, in
  red. A level that came with broken rules (imported, or saved before) can still be edited; its edits add none. The
  panel under the board edits the selected piece: a platform's or gate's
  size, speed, end and the levers and buttons that move it (a platform stays a platform and a gate a gate), and a
  lever's or button's platforms and gates; the Remove tool removes them. Each link is a button like the tools',
  pressed while linked, showing the linked piece in its colours: a lever or button in its own, a platform or gate
  striped in those of the levers and buttons that move it. Each device has its colour, as on the big screen. Enlarge
  gives the board the whole window and keeps the tool in use; Esc or the same button, now "Back to the form" with
  its corners pointing in, returns.
- **Checks.** Every edit runs `validateLevel`; each broken rule is listed in the creator's language, naming its piece
  ("Lever 2", "Water's start"), and marked on the board, and a level without a name is listed too. Under the list,
  the room's checks: Start level must be one of the room's levels (10 plus the custom ones), every level must follow
  the rules, and the levels must fit the room-creation request (the server takes at most 16 KB; the levels keep
  within 15 KB, and a meter shows their size). With no custom levels and nothing to fix, the checks are hidden.
- **Saved levels.** "Save in this browser" keeps the level under its name in local storage (`firewater.savedLevels`,
  at most 50 levels), never on the server; a level of the same name is replaced. Adding a saved level copies it into
  the field, so a room never depends on the browser that made it.

## 8. Summaries

- **Level cleared**: the level's name, its time (mm:ss) and the hearts each player has left.
- **Level failed**: the reason ("Out of hearts" or "Time's up") and the time played.
- **Final summary**, after the last level: each level's time (its latest clear in this room session) and the total.
  Its title is "You cleared every level!" once every level has a clear in the session, otherwise "You cleared the last
  level!" (the host can play the last level first).
- No score other than time and no leaderboard across rooms. Nothing is persisted: state lives in memory and
  departed players are removed (ADR-0012).

## 9. Configuration

One `configurationSchema` (strict Zod object) in `src/contracts.ts`, so the room-creation form can render it. Its
label (`.meta({ title })`, no help text) is a key of the game's catalogs, so the form shows it in the
creator's language (ADR-0018); the conformance test checks it with `configLabelProblems`. The level the room opens
on (level 1), the hearts and the time limit are not configuration: the host sets them in Game controls (Play level,
Set hearts, Set time; §3).

| Field          | Form input        | Default | Range / values                                             |
| -------------- | ----------------- | ------- | ---------------------------------------------------------- |
| `customLevels` | level editor (§7) | —       | 0–5 custom levels (§6), played after the ten built-in ones |

The manifest's schema (`src/index.ts`) adds `validateLevel` for each custom level, so the room is refused at creation
with the path of every broken rule (§6). Room settings do not change after creation, so a room keeps its levels for
its whole life. The cap of 5 custom levels keeps the levels within the 16 KB room-creation request
(`apps/server/src/http/rooms.ts`). The game names a custom level by its own name in titles, summaries and the Play
level list.

## 10. Commands, events and state

| Name                       | Kind                  | Actor       | Payload                                                       |
| -------------------------- | --------------------- | ----------- | ------------------------------------------------------------- |
| `firewater.input.set`      | command               | participant | `{ buttons: int 0..15, seq: int ≥ 0 }`                        |
| `firewater.level.start`    | command (host action) | host        | `{}`                                                          |
| `firewater.level.pause`    | command (host action) | host        | `{}`                                                          |
| `firewater.level.resume`   | command (host action) | host        | `{}`                                                          |
| `firewater.level.restart`  | command (host action) | host        | `{}`, with confirmation                                       |
| `firewater.level.play`     | command (host action) | host        | `{ choice: '1'…'15' }`, picked from a list (ADR-0020)         |
| `firewater.hearts.set`     | command (host action) | host        | `{ choice: '1'…'5' }`, picked from a list                     |
| `firewater.time.set`       | command (host action) | host        | `{ choice: '60'…'600' }`, picked from a list                  |
| `firewater.respawn.set`    | command (host action) | host        | `{ choice: 'start' \| 'safe-spot' }`, picked from a list       |
| `firewater.level.started`  | event                 | —           | `{ levelIndex, attempt }`                                     |
| `firewater.player.died`    | event                 | —           | `{ element, cause: 'lava' \| 'water' \| 'acid', heartsLeft }` |
| `firewater.gem.collected`  | event                 | —           | `{ element, gemIndex, collected, total }`                     |
| `firewater.door.opened`    | event                 | —           | `{ element }`                                                 |
| `firewater.level.cleared`  | event                 | —           | `{ levelIndex, timeMs, hearts: { fire, water } }`             |
| `firewater.level.failed`   | event                 | —           | `{ levelIndex, reason: 'hearts' \| 'time', timeMs }`          |

Rejections, all `COMMAND_NOT_ALLOWED`:

- `input.set` from a participant without a role, or outside Countdown, Playing and Paused (input in Paused is
  stored and applies on resume);
- `level.start` outside the lobby, or without both roles seated and online;
- `level.pause` outside Countdown, Playing and Paused, or when the host already paused the level;
- `level.resume` unless the host paused the level;
- `level.restart` in the lobby, or with a role empty;
- `level.play` for a level the room does not have.

Play level declares a `choice` (ADR-0020): the definition's `hostActionOptions` gives the room's levels from its
configuration, each with the value `'1'` to `'15'` and its title (a built-in level's catalog label, or
`firewater.level.title` with the number and the custom level's name), and the platform shows them as a list with
no button: a pick plays the level at once (`immediate`, ADR-0022). Its `choice.current` is the public state's `levelNumber`, so the list shows the level being played. Set hearts
lists `'1'` to `'5'` and Set time lists 1 to 10 minutes as their seconds (`'60'`, `'120'` … `'600'`); their `choice.current`
are `heartsChoice` and `timeChoice`. Set respawn lists `'start'` ("At the level start") and `'safe-spot'` ("Last safe
spot"), with `respawnChoice` as its `choice.current`. All three are `immediate` too. The other host actions send an
empty payload.

Events are for the screens (effects, sounds, vibration, toasts); the public state alone must be enough to draw the
game.
`level.started` is emitted when the countdown begins.

**Public state** (defined in `src/contracts.ts`; integers wherever possible):

- `phase`: `lobby`, `countdown`, `playing`, `paused`, `cleared`, `failed` or `finished`;
- `levelIndex` (0-based) and `levelNumber` (`levelIndex + 1`, the value of its option in Play level's list),
  `attempt`, `tick`, the countdown's end tick, and the clock (ms left);
- `heartsChoice` (`'1'`–`'5'`) and `timeChoice` (seconds): the hearts and time limit the next level is
  set up with, as Set hearts and Set time write them; `respawnChoice` (`'start'` or `'safe-spot'`): where the next
  respawn puts a character, as Set respawn writes it;
- `roles: { fire, water }`, each `{ participantId, nickname, online }` or `null`;
- per character: position in sixteenths of a tile, facing, alive, respawn steps left, hearts and gems collected;
- `devices`: one boolean per device, in level order (lever on, button pressed);
- `movers`: one position per mover, in level order;
- `gems`: one boolean per gem, in level order (collected);
- `waitingFor`: the participant id the game waits for while paused, or `null`;
- `pausedByHost`: the host paused the level, so it waits for Resume level (`false` outside Paused);
- `outcome` of the current level (cleared or failed, the reason and the time) and the clears of this room session,
  for the summaries.

It is published in full at 20 Hz, at once on deaths, toggles, gem pickups and phase changes, and after every
accepted host action (Play level from one lobby to another changes the level without an event).

**Private state** per player: role, phase, hearts, gems x/y, alive, respawn time left and the outcome: enough for a
reloaded phone to resume.

**What a modified phone can gain** (ADR-0003). Only its own character's buttons: payloads are strict and the role
comes from the Runtime. Resending `seq: 1` can only override its own newer input. Dropping its connection freezes the
level and the clock (§3), so a pair can pause to plan; times are shown only inside the room, so this is accepted. If
times are ever compared across rooms, count paused time or cap pauses.

**A game fault stops the instance.** If the step loop or one of its publications throws, the game stops its timer and the next command or
presence notice fails with a plain error, so the Runtime stops the experience and logs it instead of leaving the
screens frozen.

**No telemetry in this phase.** Research metrics are out of scope for now: no input logs and no metrics events.
The rules keep positions, inputs and device states per step, so recording can be added later without changing them.

## 11. Architecture mapping

Copied from `experiences/template` and renamed (`template` → `firewater`, `Template*` → `Firewater*`,
`tpl-` → `fw-`).

```text
experiences/firewater/src/
├── index.ts                 # manifest (§2), commands, events, Play level's options, create()
├── contracts.ts             # configuration (§9), level format (§6), command/event schemas and wire state (§10)
├── catalogs.ts, locales/    # pt-BR, en-GB (including the built-in level names)
├── assets/icon.svg
├── rules/                   # pure: no timers, DOM or I/O
│   ├── level.ts             # tile legend, validateLevel and its issue codes (§6)
│   ├── levels/              # the ten built-in levels as JSON, plus an index and the room's levels (§6, §9)
│   ├── physics.ts           # one 60 Hz step: movement, collisions, movers, pools (§5.1–5.3); adapted from Stackles
│   ├── input.ts             # button bitmask and press latching (§4)
│   ├── game.ts              # seats and presence, input acceptance, phases, hearts and respawn, clock, outcome
│   ├── state.ts             # wire-state helpers shared by server and screens (private state, total time)
│   └── test-support.ts      # test-only builders and scripted play; never imported by production code
├── server/firewater.ts      # thin Experience adapter: injected scheduler and clock, loop, publishing
├── ui/
│   ├── display.ts           # mount(); HUD, QR Code, overlays, interpolation buffer, music and effects buttons
│   ├── scene.ts             # pure: (level, state, time) → Scene
│   ├── renderer.ts          # Renderer interface
│   ├── canvas2d-renderer.ts # the only Renderer for now
│   ├── sound-cues.ts        # pure: events and drawn frames → sound cues, phase → music (§7, Sound)
│   ├── sound-board.ts       # Web Audio synthesis of every cue and both music loops, in two channels
│   ├── controller.ts        # mount(); phone screens (§7)
│   ├── input-sender.ts      # button sending (§4)
│   ├── text.ts              # level titles and m:ss times shared by both screens
│   ├── editors.ts           # `./editors`: the room form's `levels` editor (§7, Level editor)
│   ├── level-editor.ts      # the room's levels: list, adding, saving, import and export, checks
│   ├── level-board.ts       # one level's board: tools, marks, panel and broken rules
│   ├── tool-icons.ts        # pure: the icons of the tools and linked pieces, in the big screen's art
│   ├── level-editor-model.ts # pure: the edits of one level and its broken rules in words
│   └── saved-levels.ts      # levels saved in the browser's local storage
└── conformance.test.ts
```

- The server loop follows Stackles: `setInterval` behind an injected `Scheduler`, a fixed 60 Hz step with an
  accumulator and bounded catch-up, publishing every third step, and timers cleared in `stop()` and `dispose()`.
  Tests drive it with a fake clock.
- Registration: `apps/server/src/experiences.ts`, `apps/web/src/experiences.ts` (controller, display and the
  `./editors` export in `experienceConfigEditors`),
  `apps/web/src/experience-catalogs.ts`, `apps/display/src/experiences.ts`; and `@vuoo/firewater` as a
  `workspace:*` dependency of `apps/server`, `apps/web`, `apps/e2e` and `apps/display`.

## 12. Rendering seam

The renderer is replaceable without touching the game:

1. `ui/scene.ts` is pure. It turns the level, the interpolated state and the time into a `Scene`: layers
   (background, tiles, pools, devices, movers, gems, doors, characters, effects, overlays), each a list of plain
   shapes, in the space of the level inside its frame (the big screen's frame; none in the editor). It can be
   unit-tested without a canvas.
2. `ui/renderer.ts` declares `Renderer { mount(host), draw(scene), resize(), destroy() }`.
3. `ui/canvas2d-renderer.ts` implements it with the 2D canvas API, without a dependency.

Replacing the engine means writing one new `Renderer`; adding Phaser or another library also needs an ADR
(`docs/adr/README.md`).

## 13. Phase 2 (not in the MVP)

- **Try a level in the editor**: play it on one keyboard with the same `rules/` before creating the room.
- A single-device (`presentation.display: 'none'`) version.
- Pushable boxes and slopes.
- Research metrics.

## 14. Open questions

- **O1 — physics constants.** All values in §5.1 are starting points; check the jump height against the 32 × 18
  grid and the respawn delay in playtests.
- **O2 — level layouts.** Each built-in level has a scripted solution (`solutions.test.ts`); check in playtests that
  novice pairs finish each within the default time limit of 3 minutes, and note which levels need the host to set a
  longer one.
- **O3 — presence at start (platform gap).** `ParticipantInfo` carries no presence, so on a manual experience start
  the game seats every listed participant as online, including disconnected ones. Proposed SDK change: presence in
  `context.participants`, or a `participantDisconnected` notice after initialize.

## 15. MVP acceptance checklist

- [ ] The creator opens a room; the big screen shows level 1, the QR Code and two empty role slots.
- [ ] The first phone becomes Fire and the second Water; a third is refused; roles are kept across reconnection.
- [ ] Start level is refused until both players are present; then 3-2-1 and play.
- [ ] Running, jumping (about 3 tiles) and one-way platforms work; the characters pass through each other.
- [ ] Fire is safe in lava and dies in water, Water the opposite, and acid kills both.
- [ ] A death costs a heart and the character reappears after 1.5 s (at its spawn at first) with the rest of the level
      unchanged; losing the last heart fails the level ("Out of hearts").
- [ ] Levers toggle with Action, hold buttons work only while stood on, and movers follow their devices without
      crushing anyone.
- [ ] Every change of a lever or button turns its platforms and gates around: with two hold buttons on one gate, the
      second pressed while the first is held sends it back, and either let go sends it over again; its lit arrow
      follows.
- [ ] Each character collects only their own gems; a door opens only when all its gems are collected; both
      characters at their open doors clear the level.
- [ ] The clock stops the level at zero ("Time's up") and does not run during the countdown or a pause.
- [ ] A disconnect freezes the level with "Waiting for <nickname>…"; reconnecting resumes it after 3-2-1; leaving
      returns to the lobby.
- [ ] Pause level freezes the level with "The host paused the level" until Resume level, which carries on after
      3-2-1.
- [ ] Restart level works from play and from the summaries; clearing the room's last level shows the final summary
      with each time and the total.
- [ ] Play level plays the level picked from its list from any phase, the final summary included, with none of
      the others cleared; the list shows the level being played.
- [ ] Set hearts and Set time change the hearts and the limit from the next level set up; their lists show the
      values in effect.
- [ ] Set respawn "Last safe spot" brings a character back on the ground it walked, at least 3 tiles before the pool,
      and "At the level start" at its spawn, from the next respawn on; its list shows the choice in effect.
- [ ] The big screen shows the level's title beside the timer during play.
- [ ] The phone shows the role and the four controls in landscape, and vibrates on death.
- [ ] Once its sound is turned on, the big screen plays the music and the sounds of §7 (Sound); the phones stay
      silent. The music and the effects buttons each turn only their own sound off and on, and a reload keeps them.
- [ ] A room with custom levels plays them after the ten built-in levels, as levels 11 to 15, under their names;
      a sixth custom level, a level that breaks a rule, or a Start level beyond the levels is refused at room
      creation.
- [ ] The level editor paints, places, links and checks a level, saves it in the browser, and exports and imports
      the levels file, in both locales.
- [ ] The ten built-in levels pass `validateLevel`.
- [ ] Conformance suite (`runExperienceConformance`), `rules/` unit tests, server tests with a fake clock, and an
      E2E in both locales pass.

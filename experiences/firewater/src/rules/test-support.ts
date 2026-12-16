// Test support for the rules, server and UI tests; no production module imports it. Small levels in the level format
// (GDD §6), so no rules or server test depends on the built-in layouts; a game with both players seated; button
// scripts; and the lobby public state of a level, written out independently of the game so tests can compare.
//
// Driving a level from a script (rules tests, solution replays): `seatedGame`, `startLevel`, then `runScript` with one
// entry per 60 Hz step. Each entry holds the button masks of that step (`BUTTONS`; a missing element holds nothing),
// sent through `applyInput` as the phones would; a Jump or Action press is the step where its bit goes from 0 to 1, so
// holding Jump over several entries jumps once. The first `COUNTDOWN_STEPS` steps are the 3-2-1 (masks latched there
// apply from "go"); the next one is the first played step. `holdButtons` repeats one entry.
//
//   const game = seatedGame({ levels: BUILT_IN_LEVELS, startLevelIndex: 0, hearts: 3 });
//   startLevel(game);
//   runScript(game, [
//     ...holdButtons(COUNTDOWN_STEPS, {}),
//     ...holdButtons(30, { fire: BUTTONS.right, water: BUTTONS.right }),
//     { fire: BUTTONS.right | BUTTONS.jump },
//   ]);
//   expect(game.phase).toBe('cleared');
import {
  ELEMENTS,
  GRID_H,
  GRID_W,
  SUBTILE,
  type CharacterWire,
  type ClearWire,
  type Element,
  type FirewaterPublicState,
} from '../contracts.js';
import {
  applyInput,
  connectParticipant,
  createGame,
  stepGame,
  type ActionResult,
  type Game,
  type GameEvent,
  type GameSetup,
} from './game.js';
import { gemTotals, type Level } from './level.js';
import { BUILT_IN_LEVELS } from './levels/index.js';
import { spawnTopLeft, toWire } from './state.js';

// ---------------------------------------------------------------------------------------------------------------
// Levels.

/** Top of the floor: rows 16 and 17 are solid, and a character standing on them has its feet at y = 16. */
export const FLOOR_Y = 16;

export interface Paint {
  /** Cell of the first tile, `[x, y]`. */
  at: [x: number, y: number];
  /** Tiles written rightwards from `at`, in the legend of `TILES`. */
  tiles: string;
}

export type TestLevelOptions = Partial<Omit<Level, 'tiles'>> & { paint?: Paint[] };

/**
 * A walled room with a solid floor whose top is at y = 16; tests paint pools, platforms and walls into it. Fire spawns
 * at [2, 15], Water at [4, 15], and their doors are at [27, 15] and [29, 15].
 */
export function testLevel(options: TestLevelOptions = {}): Level {
  const rows = Array.from({ length: GRID_H }, (_, y) =>
    y === 0 || y >= FLOOR_Y ? '#'.repeat(GRID_W) : `#${'.'.repeat(GRID_W - 2)}#`,
  );
  for (const { at, tiles } of options.paint ?? []) {
    const [x, y] = at;
    const row = rows[y] ?? '';
    rows[y] = row.slice(0, x) + tiles + row.slice(x + tiles.length);
  }
  return {
    id: options.id ?? 'test',
    tiles: rows,
    spawns: options.spawns ?? { fire: [2, 15], water: [4, 15] },
    doors: options.doors ?? { fire: [27, 15], water: [29, 15] },
    gems: options.gems ?? [],
    devices: options.devices ?? [],
    movers: options.movers ?? [],
  };
}

/** The built-in level at a 0-based index; throws on an index outside the list. */
export function builtInLevel(levelIndex: number): Level {
  const level = BUILT_IN_LEVELS[levelIndex];
  if (!level) throw new RangeError(`no built-in level ${String(levelIndex)}`);
  return level;
}

// ---------------------------------------------------------------------------------------------------------------
// Players and scripts.

/** The two players `seatedGame` seats: Fire joins first, Water second. */
export const PLAYERS = {
  fire: { participantId: 'p-fia', nickname: 'Fia' },
  water: { participantId: 'p-wes', nickname: 'Wes' },
} as const satisfies Record<Element, { participantId: string; nickname: string }>;

/** A game in its lobby with both players seated and online, ready for `startLevel`. */
export function seatedGame(setup: GameSetup): Game {
  const game = createGame(setup);
  for (const element of ELEMENTS) connectParticipant(game, PLAYERS[element]);
  return game;
}

/** The seated player of `element` sends `buttons` with the next `seq`, as a phone does on a change. */
export function sendButtons(game: Game, element: Element, buttons: number): ActionResult {
  const participantId = game.seats[element];
  if (participantId === null) return { ok: false, reason: `no ${element} player` };
  return applyInput(game, participantId, { buttons, seq: game.lastSeq[element] + 1 });
}

/** One step of an input script: the buttons each player holds during that step; a missing element holds none. */
export type ScriptStep = Partial<Record<Element, number>>;

/** `steps` copies of one script entry. */
export function holdButtons(steps: number, masks: ScriptStep): ScriptStep[] {
  return Array.from({ length: steps }, () => ({ ...masks }));
}

/**
 * Plays a script: for each entry, both players send their buttons (refused outside the input phases, as on the
 * server), then one `stepGame` runs. Returns every event.
 */
export function runScript(game: Game, script: Iterable<ScriptStep>): GameEvent[] {
  const events: GameEvent[] = [];
  for (const masks of script) {
    for (const element of ELEMENTS) sendButtons(game, element, masks[element] ?? 0);
    events.push(...stepGame(game));
  }
  return events;
}

// ---------------------------------------------------------------------------------------------------------------
// Wire state.

/** A character at its spawn, alive, with full hearts and no gems: how every level and every restart begins. */
function spawnedCharacter(level: Level, element: Element, hearts: number): CharacterWire {
  const [x, y] = spawnTopLeft(level.spawns[element]);
  return {
    x: toWire(x),
    y: toWire(y),
    facing: 1,
    alive: true,
    respawnSteps: 0,
    hearts,
    gems: 0,
  };
}

export interface LobbyStateInput {
  level: Level;
  /** 0-based index of `level` in the level list. */
  levelIndex: number;
  /** Hearts each player starts the level with (configuration `hearts`). */
  hearts: number;
  /** The level's time limit (`levelTimeLimitMs`). */
  timeLimitMs: number;
  /** The Time list's value in effect; default `'180'`. */
  timeChoice?: string;
  /** Seated players; default both seats free. */
  roles?: FirewaterPublicState['roles'];
  /** Clears of the room session so far; default none. */
  clears?: ClearWire[];
  /** Current tick of the room session (it never goes back); default 0. */
  tick?: number;
}

/**
 * The public state of the lobby on a level: both characters at their spawns with full hearts, devices off, movers at
 * `from`, no gem collected, the clock full and each door open only when its element has no gems.
 */
export function lobbyPublicState(input: LobbyStateInput): FirewaterPublicState {
  const { level, hearts, timeLimitMs } = input;
  const totals = gemTotals(level);
  return {
    phase: 'lobby',
    levelIndex: input.levelIndex,
    levelNumber: input.levelIndex + 1,
    maxHearts: hearts,
    heartsChoice: String(hearts) as FirewaterPublicState['heartsChoice'],
    timeChoice: input.timeChoice ?? String(timeLimitMs / 1000),
    respawnChoice: 'start',
    attempt: 0,
    tick: input.tick ?? 0,
    countdownEndTick: null,
    clockMs: timeLimitMs,
    timeLimitMs,
    roles: input.roles ?? { fire: null, water: null },
    characters: {
      fire: spawnedCharacter(level, 'fire', hearts),
      water: spawnedCharacter(level, 'water', hearts),
    },
    devices: level.devices.map(() => false),
    movers: level.movers.map((mover) => [mover.from[0] * SUBTILE, mover.from[1] * SUBTILE]),
    gems: level.gems.map(() => false),
    doorsOpen: { fire: totals.fire === 0, water: totals.water === 0 },
    waitingFor: null,
    pausedByHost: false,
    outcome: null,
    clears: input.clears ?? [],
  };
}

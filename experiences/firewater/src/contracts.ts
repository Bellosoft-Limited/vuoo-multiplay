// Fire x Water contracts under the `firewater.*` namespace (GDD §9, §10): configuration, commands, events and the
// public/private state on the wire, plus the space and time units the wire uses. Schemas, types and constants only,
// no game rules: UIs import from here without pulling in server code.
import { CONFIG_OPTION_LABELS_META_KEY } from '@vuoo/experience-sdk';
import { z } from 'zod';

// ---------------------------------------------------------------------------------------------------------------
// Elements, phases and outcomes.

/** The two characters, in seat order: the first player to join is Fire, the second Water (GDD §2). */
export const ELEMENTS = ['fire', 'water'] as const;
export type Element = (typeof ELEMENTS)[number];
export const elementSchema = z.enum(ELEMENTS);

/** Level flow (GDD §3). `countdown` is both the 3-2-1 before "go" and the 3-2-1 that resumes a pause. */
export const PHASES = [
  'lobby',
  'countdown',
  'playing',
  'paused',
  'cleared',
  'failed',
  'finished',
] as const;
export type Phase = (typeof PHASES)[number];

/**
 * Phases in which a seated player's input is kept (GDD §10): the countdown (it applies from "go"), play, and a pause
 * (it applies on resume). Outside them `firewater.input.set` is refused and the phone shows no controls.
 */
export const INPUT_PHASES: ReadonlySet<string> = new Set<Phase>(['countdown', 'playing', 'paused']);

/** The three pool liquids (GDD §5.2); also the cause of a death, since only pools kill. */
export const POOLS = ['lava', 'water', 'acid'] as const;
export type Pool = (typeof POOLS)[number];
export type DeathCause = Pool;

/** Why a level failed: the last heart was lost ("Out of hearts") or the clock reached zero ("Time's up"). */
export const FAIL_REASONS = ['hearts', 'time'] as const;
export type FailReason = (typeof FAIL_REASONS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Space and time (GDD §5, §6). The rules work in tiles and fixed 60 Hz steps; the wire carries integers.

/** Level grid in tiles (16:9); coordinates `[x, y]` from the top left, y pointing down. */
export const GRID_W = 32;
export const GRID_H = 18;

/** Positions on the wire are integers in sixteenths of a tile (a screen divides by `SUBTILE`). */
export const SUBTILE = 16;

/** Simulation steps per second. `tick`, `countdownEndTick` and `respawnSteps` count these steps. */
export const TICKS_PER_SECOND = 60;

/**
 * Character body box in tiles (GDD §5.1). On the wire a character's `x`, `y` are the top-left corner of this box, so
 * a screen draws the character in `[x, x + BODY_W × SUBTILE] × [y, y + BODY_H × SUBTILE]`. The physics uses the same
 * values: change them here.
 */
export const BODY_W = 0.8;
export const BODY_H = 1.2;

// ---------------------------------------------------------------------------------------------------------------
// Limits shared by the configuration, the level format (GDD §6) and the wire.

export const MIN_HEARTS = 1;
export const MAX_HEARTS = 5;
export const DEFAULT_HEARTS = 3;
export const MIN_TIME_LIMIT_SECONDS = 60;
export const MAX_TIME_LIMIT_SECONDS = 600;
/** Limit of a level that sets none, when the configuration sets none either (GDD §5.6). */
export const DEFAULT_TIME_LIMIT_SECONDS = 180;
export const MAX_GEMS_PER_ELEMENT = 20;
export const MAX_GEMS = MAX_GEMS_PER_ELEMENT * ELEMENTS.length;
export const MAX_DEVICES = 10;
export const MAX_MOVERS = 10;
/** Upper bound of a level set: 3 built-in levels now, up to 5 custom ones in phase 2 (GDD §13). */
export const MAX_LEVELS = 10;

const MAX_INT32 = 2_147_483_647;
const MAX_TIME_MS = MAX_TIME_LIMIT_SECONDS * 1000;

// ---------------------------------------------------------------------------------------------------------------
// Configuration (GDD §9). Flat, so the room-creation form renders it. Each field's label and help, and each option of
// `startLevel`, are keys of the game's catalogs, which the form translates (ADR-0018). Empty fields take the defaults.

/** `startLevel` values: the form renders only string enums. One per built-in level, in play order. */
export const START_LEVELS = ['1', '2', '3', '4', '5'] as const;
export type StartLevel = (typeof START_LEVELS)[number];

/** The catalog keys of a field's label and help in the room-creation form. */
const formText = (field: string) => ({
  title: `firewater.config.${field}.title`,
  description: `firewater.config.${field}.description`,
});

export const firewaterConfigurationSchema = z.strictObject({
  startLevel: z
    .enum(START_LEVELS)
    .default('1')
    .meta({
      ...formText('startLevel'),
      [CONFIG_OPTION_LABELS_META_KEY]: Object.fromEntries(
        START_LEVELS.map((level) => [level, `firewater.config.startLevel.option.${level}`]),
      ),
    }),
  hearts: z.int().min(MIN_HEARTS).max(MAX_HEARTS).default(DEFAULT_HEARTS).meta(formText('hearts')),
  timeLimitSeconds: z
    .int()
    .min(MIN_TIME_LIMIT_SECONDS)
    .max(MAX_TIME_LIMIT_SECONDS)
    .optional()
    .meta(formText('timeLimitSeconds')),
});
export type FirewaterConfiguration = z.infer<typeof firewaterConfigurationSchema>;

/** 0-based index of the level the room opens on. */
export function startLevelIndex(configuration: Pick<FirewaterConfiguration, 'startLevel'>): number {
  return START_LEVELS.indexOf(configuration.startLevel);
}

// ---------------------------------------------------------------------------------------------------------------
// Commands and events (GDD §10).

export const FIREWATER_COMMANDS = {
  /** A phone's button state changed. */
  inputSet: 'firewater.input.set',
  /** Host action: start the lobby's level (both roles seated and online). */
  levelStart: 'firewater.level.start',
  /** Host action: after a clear, the next level. */
  levelNext: 'firewater.level.next',
  /** Host action (with confirmation): the current level again, from its countdown, with full hearts. */
  levelRestart: 'firewater.level.restart',
} as const;

/**
 * Host actions: play level 1, 2… (`START_LEVELS`, in play order) from any phase. One command per level, because a host
 * action sends an empty payload; with Start, Next and Restart level they fill the manifest's 8 host actions.
 */
export const levelPlayCommand = (level: StartLevel) => `firewater.level.play${level}` as const;
export const LEVEL_PLAY_COMMANDS = START_LEVELS.map(levelPlayCommand);

/** The level a play command opens (0-based), or `null` for any other command. */
export function levelOfPlayCommand(type: string): number | null {
  const index = (LEVEL_PLAY_COMMANDS as readonly string[]).indexOf(type);
  return index < 0 ? null : index;
}

export const FIREWATER_EVENTS = {
  /**
   * A level was set up from its start by Start, Next, Restart or Play level: its countdown began (or it waits in
   * `paused` while a player is offline). Not emitted for the countdown that resumes a pause.
   */
  levelStarted: 'firewater.level.started',
  playerDied: 'firewater.player.died',
  gemCollected: 'firewater.gem.collected',
  doorOpened: 'firewater.door.opened',
  levelCleared: 'firewater.level.cleared',
  levelFailed: 'firewater.level.failed',
} as const;

/** Button bits of `firewater.input.set` (GDD §4): the phone sends intentions, never positions. */
export const BUTTONS = { left: 1, right: 2, jump: 4, action: 8 } as const;
export type ButtonName = keyof typeof BUTTONS;
export const BUTTONS_MASK = BUTTONS.left | BUTTONS.right | BUTTONS.jump | BUTTONS.action;

/** Payload of commands that carry no data. Host actions always have an empty payload (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

/**
 * `firewater.input.set`: the full button state after a change, and a per-phone sequence number that restarts at 1 on
 * every mount (GDD §4). The server applies an input whose `seq` is higher than the last one it applied for that
 * character, or exactly 1 (a fresh sender after a reload or a remount, which the platform does not always announce);
 * other late or repeated sends are ignored, so they never override a newer one.
 */
export const inputSetPayloadSchema = z.strictObject({
  buttons: z.int().min(0).max(BUTTONS_MASK),
  seq: z.int().min(0).max(MAX_INT32),
});
export type InputSetPayload = z.infer<typeof inputSetPayloadSchema>;

const levelIndexSchema = z
  .int()
  .min(0)
  .max(MAX_LEVELS - 1);
const attemptSchema = z.int().min(1).max(MAX_INT32);
/** Server simulation time counted from "go" (steps × 1000 / 60, rounded), never a phone's clock. */
const timeMsSchema = z.int().min(0).max(MAX_TIME_MS);
const heartsSchema = z.int().min(0).max(MAX_HEARTS);
const gemCountSchema = z.int().min(0).max(MAX_GEMS_PER_ELEMENT);

/** `firewater.level.started`: a start, next or restart set the level up (screens reset their effects). */
export const levelStartedPayloadSchema = z.strictObject({
  levelIndex: levelIndexSchema,
  /** 1 for the first countdown of this level in a row; +1 on every restart. */
  attempt: attemptSchema,
});
export type LevelStartedPayload = z.infer<typeof levelStartedPayloadSchema>;

/** `firewater.player.died`: a character touched a pool that kills it; `heartsLeft` 0 means the level failed. */
export const playerDiedPayloadSchema = z.strictObject({
  element: elementSchema,
  cause: z.enum(POOLS),
  heartsLeft: heartsSchema,
});
export type PlayerDiedPayload = z.infer<typeof playerDiedPayloadSchema>;

/** `firewater.gem.collected`: `gemIndex` in level order (`level.gems`); counts are of the collector's element. */
export const gemCollectedPayloadSchema = z
  .strictObject({
    element: elementSchema,
    gemIndex: z
      .int()
      .min(0)
      .max(MAX_GEMS - 1),
    collected: gemCountSchema.min(1),
    total: gemCountSchema.min(1),
  })
  .refine((payload) => payload.collected <= payload.total, {
    message: 'collected exceeds total',
    path: ['collected'],
  });
export type GemCollectedPayload = z.infer<typeof gemCollectedPayloadSchema>;

/** `firewater.door.opened`: the element collected its last gem (not emitted for a door open from the start). */
export const doorOpenedPayloadSchema = z.strictObject({ element: elementSchema });
export type DoorOpenedPayload = z.infer<typeof doorOpenedPayloadSchema>;

/** `firewater.level.cleared`: both characters stood in their own open doors. */
export const levelClearedPayloadSchema = z.strictObject({
  levelIndex: levelIndexSchema,
  timeMs: timeMsSchema,
  /** Hearts each player had left. */
  hearts: z.strictObject({ fire: heartsSchema, water: heartsSchema }),
});
export type LevelClearedPayload = z.infer<typeof levelClearedPayloadSchema>;

/** `firewater.level.failed`: out of hearts or out of time. */
export const levelFailedPayloadSchema = z.strictObject({
  levelIndex: levelIndexSchema,
  reason: z.enum(FAIL_REASONS),
  timeMs: timeMsSchema,
});
export type LevelFailedPayload = z.infer<typeof levelFailedPayloadSchema>;

// ---------------------------------------------------------------------------------------------------------------
// State on the wire (GDD §10, "Public state"). The public state alone is enough to draw the game; events only add
// effects. The level layout is not in it: screens look the level up by `levelIndex` with the same `rules/levels`
// code as the server. Every array that follows the level (`devices`, `movers`, `gems`) is in level order, the
// order of the matching array in the level JSON. Published in full at 20 Hz and at once on deaths, toggles, gem
// pickups and phase changes.

const wireXSchema = z
  .int()
  .min(0)
  .max(GRID_W * SUBTILE);
const wireYSchema = z
  .int()
  .min(0)
  .max(GRID_H * SUBTILE);
const participantIdSchema = z.string().min(1).max(64);

/** A seated player. The creator watches the big screen and holds no seat. */
export const roleWireSchema = z.strictObject({
  participantId: participantIdSchema,
  nickname: z.string().max(64),
  /** `false` while disconnected: the seat is kept until the player leaves the room (GDD §2). */
  online: z.boolean(),
});
export type RoleWire = z.infer<typeof roleWireSchema>;

/** One character. Present in every phase, seated or not: in the lobby it stands at its spawn. */
export const characterWireSchema = z.strictObject({
  /** Top-left corner of the body box (`BODY_W` × `BODY_H` tiles), in integer sixteenths of a tile. */
  x: wireXSchema,
  y: wireYSchema,
  /** Where the character looks: -1 left, 1 right. Follows the last horizontal input; 1 at the spawn. */
  facing: z.union([z.literal(-1), z.literal(1)]),
  /** `false` from a death until the respawn; the position then stays where it died (for the vanish effect). */
  alive: z.boolean(),
  /** Steps left until the respawn while dead (90 = 1.5 s at the start of it); 0 while alive. */
  respawnSteps: z.int().min(0).max(MAX_INT32),
  /** Hearts left in this level. */
  hearts: heartsSchema,
  /** Gems of its own element collected in this level. The total is in the level (`gemTotals`). */
  gems: gemCountSchema,
});
export type CharacterWire = z.infer<typeof characterWireSchema>;

/** Outcome of the current level, for the summaries; `null` until it is cleared or failed. */
export const outcomeWireSchema = z.strictObject({
  result: z.enum(['cleared', 'failed']),
  /** Why it failed; `null` when cleared. */
  reason: z.enum(FAIL_REASONS).nullable(),
  /** Time played from "go" to the clear or failure (pauses and countdowns excluded). */
  timeMs: timeMsSchema,
});
export type OutcomeWire = z.infer<typeof outcomeWireSchema>;

/** A cleared level of this room session: its latest clear time. */
export const clearWireSchema = z.strictObject({
  levelIndex: levelIndexSchema,
  timeMs: timeMsSchema,
});
export type ClearWire = z.infer<typeof clearWireSchema>;

/** Public state (`updateState`): every screen receives it, the big screen and both phones. */
export const firewaterPublicStateSchema = z.strictObject({
  phase: z.enum(PHASES),
  /** 0-based absolute index into the level list (`BUILT_IN_LEVELS`), not relative to `startLevel`. */
  levelIndex: levelIndexSchema,
  /** Attempt at this level: 0 in the lobby, 1 on its first countdown, +1 on every restart; 1 again on the next level. */
  attempt: z.int().min(0).max(MAX_INT32),
  /**
   * Simulation tick of this state, monotonic for the room session (it never goes back, not even on a restart);
   * screens interpolate on it. It advances in `countdown` and `playing` only.
   */
  tick: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  /** Tick at which the running 3-2-1 ends ("go", or the resume after a pause); `null` outside `countdown`. */
  countdownEndTick: z.int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  /** Time left on the clock. Runs only in `playing`; `timeLimitMs` before "go", 0 once time is up. */
  clockMs: timeMsSchema,
  /** The level's time limit (GDD §5.6): configuration, else the level's own, else 180 s. */
  timeLimitMs: z
    .int()
    .min(MIN_TIME_LIMIT_SECONDS * 1000)
    .max(MAX_TIME_MS),
  /** Who plays each character; `null` while the seat is free. */
  roles: z.strictObject({ fire: roleWireSchema.nullable(), water: roleWireSchema.nullable() }),
  characters: z.strictObject({ fire: characterWireSchema, water: characterWireSchema }),
  /** One per device in level order: a lever on, or a hold button pressed. */
  devices: z.array(z.boolean()).max(MAX_DEVICES),
  /** One per mover in level order: the top-left corner of its box, `[x, y]` in sixteenths of a tile. */
  movers: z.array(z.tuple([wireXSchema, wireYSchema])).max(MAX_MOVERS),
  /** One per gem in level order: collected. */
  gems: z.array(z.boolean()).max(MAX_GEMS),
  /** Whether each door is open (all its gems collected, or none to collect), so screens never re-derive the rule. */
  doorsOpen: z.strictObject({ fire: z.boolean(), water: z.boolean() }),
  /** The participant the game waits for in `paused` (the nickname is in `roles`); `null` otherwise. */
  waitingFor: participantIdSchema.nullable(),
  /** Set in `cleared`, `failed` and `finished` (the last level's clear); `null` otherwise. */
  outcome: outcomeWireSchema.nullable(),
  /** One entry per level cleared in this room session, its latest clear, by `levelIndex` ascending. */
  clears: z.array(clearWireSchema).max(MAX_LEVELS),
});
export type FirewaterPublicState = z.infer<typeof firewaterPublicStateSchema>;

/**
 * Private state (`updateParticipantState`): only that participant's phone receives it. Enough for a reloaded phone to
 * resume (the phone also receives the public state). A participant without a role gets `role: null`, zero hearts and
 * gems and `alive: false`.
 */
export const firewaterPrivateStateSchema = z.strictObject({
  role: elementSchema.nullable(),
  phase: z.enum(PHASES),
  hearts: heartsSchema,
  /** Gems of the player's element: collected so far and in the level (`collected/total`). */
  gems: z.strictObject({ collected: gemCountSchema, total: gemCountSchema }),
  alive: z.boolean(),
  /** Time left until the respawn while dead (rounded from `respawnSteps`); 0 while alive. */
  respawnMs: z.int().min(0).max(MAX_INT32),
  /** Same as the public `outcome`. */
  outcome: outcomeWireSchema.nullable(),
});
export type FirewaterPrivateState = z.infer<typeof firewaterPrivateStateSchema>;

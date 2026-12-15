// Super Autorama contracts under the `superautorama.*` namespace (GDD §9, §10): configuration, commands, events
// and the public/private state on the wire. Schemas and types only: UIs import from here without server code.
import { CONFIG_EDITOR_META_KEY, CONFIG_OPTION_LABELS_META_KEY } from '@vuoo/experience-sdk';
import { z } from 'zod';

// ---------------------------------------------------------------------------------------------------------------
// Configuration (GDD §9). Flat, so the room-creation form renders it; its labels, help and option labels are keys of
// the catalogs (`superautorama.config.*`, ADR-0018), which the admin app shows in its interface language. This schema checks structure only; the track geometry (`validateTrack`)
// is checked where the experience is defined (`index.ts`), so screens can parse the configuration cheaply. The
// `track` field names the game's `track` editor (`ui/editors.ts`), which the form mounts in place of a JSON input.

/** The virtual space every track lives in (GDD §6); screens scale it to fit. */
export const TRACK_SPACE = { width: 1600, height: 900 } as const;

/**
 * Built-in tracks; their layouts are in `rules/tracks/`. Each track with a bridge also comes with its crossings flat
 * (`…Flat`), where cars that meet crash (GDD §6).
 */
export const TRACK_PRESET_NAMES = [
  'classic',
  'rectangle',
  'figure8',
  'figure8Flat',
  'hairpins',
  'grandprix',
  'grandprixFlat',
] as const;
export type TrackPresetName = (typeof TRACK_PRESET_NAMES)[number];

/** What the Track field selects: a preset, the custom `track`, or the rounds of a `cup` (GDD §14). */
export const TRACK_CHOICES = [...TRACK_PRESET_NAMES, 'custom', 'cup'] as const;
export type TrackChoice = (typeof TRACK_CHOICES)[number];
export const THROTTLE_MODES = ['hold', 'analog'] as const;
export const FINISH_RULES = ['first', 'grace', 'all'] as const;
/** `laps`: the race runs `laps` laps; `elimination`: the last car of each lap is out until one is left (GDD §15). */
export const RACE_MODES = ['laps', 'elimination'] as const;
export type RaceMode = (typeof RACE_MODES)[number];
export const MAX_LANES = 5;
/** Power-ups (GDD §13), when the room turns them on. */
export const POWER_UPS = ['shield', 'banana', 'boost'] as const;
export type PowerUp = (typeof POWER_UPS)[number];
/** Why a car left the slot: too fast in a curve, a banana, or another car met at a flat crossing (GDD §5, §6, §13). */
export const DESLOT_CAUSES = ['curve', 'banana', 'crash'] as const;
/** Most times a track may cross itself (GDD §6). */
export const MAX_CROSSINGS = 2;
export type DeslotCause = (typeof DESLOT_CAUSES)[number];

const trackPointsSchema = z
  .array(
    z.tuple([z.number().min(0).max(TRACK_SPACE.width), z.number().min(0).max(TRACK_SPACE.height)]),
  )
  .min(4)
  .max(64);

/**
 * The crossings of a track that are flat instead of bridges (GDD §6): indexes into its crossings in race order (by the
 * distance of their first pass from the start line). A flat crossing the track does not have is refused by
 * `validateTrack`.
 */
const trackFlatSchema = z
  .array(
    z
      .int()
      .min(0)
      .max(MAX_CROSSINGS - 1),
  )
  .max(MAX_CROSSINGS)
  .refine((indexes) => new Set(indexes).size === indexes.length, 'Each crossing at most once.');

export const trackSpecSchema = z.strictObject({
  points: trackPointsSchema,
  flat: trackFlatSchema.optional(),
});

/** Rounds of a cup (GDD §14). */
export const CUP_ROUNDS = { min: 2, max: 8 } as const;
/** Length of the name of a drawn track, in a cup round or saved in the browser (GDD §6). */
export const TRACK_NAME_LENGTH = { min: 1, max: 40 } as const;

export const trackNameSchema = z
  .string()
  .trim()
  .min(TRACK_NAME_LENGTH.min)
  .max(TRACK_NAME_LENGTH.max);

/** One round of a cup: a preset, or a drawn track with the name the big screen shows. */
export const cupRoundSchema = z.union([
  z.strictObject({ preset: z.enum(TRACK_PRESET_NAMES) }),
  z.strictObject({
    name: trackNameSchema,
    points: trackPointsSchema,
    flat: trackFlatSchema.optional(),
  }),
]);
export type CupRound = z.infer<typeof cupRoundSchema>;

export const cupSpecSchema = z.strictObject({
  rounds: z.array(cupRoundSchema).min(CUP_ROUNDS.min).max(CUP_ROUNDS.max),
});
export type CupSpec = z.infer<typeof cupSpecSchema>;

/** The form texts of a configuration field: catalog keys (ADR-0018). */
const formText = (field: string) => ({
  title: `superautorama.config.${field}.title`,
  description: `superautorama.config.${field}.description`,
});

/** The catalog key of the label of each option of an enum field. */
const optionLabels = (field: string, options: readonly string[]) => ({
  [CONFIG_OPTION_LABELS_META_KEY]: Object.fromEntries(
    options.map((option) => [option, `superautorama.config.${field}.option.${option}`]),
  ),
});

export const superautoramaConfigurationSchema = z
  .strictObject({
    trackPreset: z
      .enum(TRACK_CHOICES)
      .default('classic')
      .meta({
        ...formText('trackPreset'),
        ...optionLabels('trackPreset', TRACK_CHOICES),
      }),
    track: trackSpecSchema
      .optional()
      .meta({ ...formText('track'), [CONFIG_EDITOR_META_KEY]: 'track' }),
    cup: cupSpecSchema.optional().meta({ ...formText('cup'), [CONFIG_EDITOR_META_KEY]: 'cup' }),
    lanes: z.int().min(1).max(MAX_LANES).default(MAX_LANES).meta(formText('lanes')),
    mode: z
      .enum(RACE_MODES)
      .default('laps')
      .meta({ ...formText('mode'), ...optionLabels('mode', RACE_MODES) }),
    laps: z.int().min(1).max(20).default(7).meta(formText('laps')),
    difficulty: z.number().min(0.5).max(2).default(1).meta(formText('difficulty')),
    deslotPenaltyMs: z.int().min(0).max(10_000).default(2000).meta(formText('deslotPenaltyMs')),
    throttleMode: z
      .enum(THROTTLE_MODES)
      .default('hold')
      .meta({ ...formText('throttleMode'), ...optionLabels('throttleMode', THROTTLE_MODES) }),
    finish: z
      .enum(FINISH_RULES)
      .default('grace')
      .meta({ ...formText('finish'), ...optionLabels('finish', FINISH_RULES) }),
    graceMs: z.int().min(1000).max(120_000).default(15_000).meta(formText('graceMs')),
    powerUps: z.boolean().default(false).meta(formText('powerUps')),
  })
  .superRefine((config, ctx) => {
    if (config.trackPreset === 'custom' && !config.track) {
      ctx.addIssue({
        code: 'custom',
        path: ['track'],
        message: 'Track = custom needs a custom track.',
      });
      return;
    }
    if (config.trackPreset !== 'custom' && config.track) {
      ctx.addIssue({
        code: 'custom',
        path: ['track'],
        message: 'A custom track is used only with Track = custom.',
      });
      return;
    }
    if (config.trackPreset === 'cup' && !config.cup) {
      ctx.addIssue({ code: 'custom', path: ['cup'], message: 'Track = cup needs the cup rounds.' });
      return;
    }
    if (config.trackPreset !== 'cup' && config.cup) {
      ctx.addIssue({
        code: 'custom',
        path: ['cup'],
        message: 'Cup rounds are used only with Track = cup.',
      });
    }
  });
export type SuperautoramaConfiguration = z.infer<typeof superautoramaConfigurationSchema>;
export type ThrottleMode = (typeof THROTTLE_MODES)[number];
export type FinishRule = (typeof FINISH_RULES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Commands and events (GDD §10).

export const SUPERAUTORAMA_COMMANDS = {
  /** The phone's throttle level changed. */
  throttleSet: 'superautorama.throttle.set',
  /** Spend the power-up the car holds (GDD §13). */
  powerUpUse: 'superautorama.powerup.use',
  /** Host action: start a race from the lobby. */
  raceStart: 'superautorama.race.start',
  /** Host action: abort the countdown or the race and go back to the lobby. */
  raceAbort: 'superautorama.race.abort',
  /** Host action: end the cup now and show the podium with the standings so far (GDD §14). */
  cupEnd: 'superautorama.cup.end',
} as const;

export const SUPERAUTORAMA_EVENTS = {
  raceStarted: 'superautorama.race.started',
  carDeslotted: 'superautorama.car.deslotted',
  lapCompleted: 'superautorama.lap.completed',
  raceFinished: 'superautorama.race.finished',
  raceAborted: 'superautorama.race.aborted',
  powerUpAwarded: 'superautorama.powerup.awarded',
  powerUpUsed: 'superautorama.powerup.used',
  bananaResolved: 'superautorama.banana.resolved',
  cupFinished: 'superautorama.cup.finished',
  carEliminated: 'superautorama.car.eliminated',
} as const;

/** Throttle steps: `hold` sends 0 or `THROTTLE_MAX`; `analog` any step in between. */
export const THROTTLE_MAX = 32;

/** Payload of commands that carry no data. Host actions always have an empty payload (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

export const throttleSetPayloadSchema = z.strictObject({
  level: z.int().min(0).max(THROTTLE_MAX),
  /** Increases with every send from one phone; the server ignores anything not newer than the last. */
  seq: z.int().min(0).max(2_147_483_647),
});
export type ThrottleSetPayload = z.infer<typeof throttleSetPayloadSchema>;

const participantIdSchema = z.string().min(1).max(64);
const laneSchema = z
  .int()
  .min(0)
  .max(MAX_LANES - 1);
const raceIdSchema = z.int().min(1);

/** A round of a cup, from 0; `null` in a room without a cup. */
const roundSchema = z
  .int()
  .min(0)
  .max(CUP_ROUNDS.max - 1)
  .nullable();
/** Points of one cup round for one car (GDD §14). */
export const CUP_POINTS = [10, 8, 6, 4, 2] as const;

export const raceStartedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  round: roundSchema,
  lanes: z
    .array(z.strictObject({ participantId: participantIdSchema, lane: laneSchema }))
    .max(MAX_LANES),
});
export type RaceStartedPayload = z.infer<typeof raceStartedPayloadSchema>;

export const carDeslottedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  participantId: participantIdSchema,
  lane: laneSchema,
  /** Laps completed when it flew off. */
  lap: z.int().min(0),
  /** Distance along the centre line within the lap, in virtual pixels. */
  s: z.number().min(0),
  cause: z.enum(DESLOT_CAUSES),
});
export type CarDeslottedPayload = z.infer<typeof carDeslottedPayloadSchema>;

export const lapCompletedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  participantId: participantIdSchema,
  lane: laneSchema,
  /** The lap just completed, from 1. */
  lap: z.int().min(1),
  lapMs: z.int().min(0),
});
export type LapCompletedPayload = z.infer<typeof lapCompletedPayloadSchema>;

/** Elimination mode (GDD §15): the car was the last across the line on `lap` and is out of the race. */
export const carEliminatedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  participantId: participantIdSchema,
  lane: laneSchema,
  /** The lap it was the last to complete, from 1. */
  lap: z.int().min(1),
  /** The position it ends the race in. */
  position: z.int().min(1),
});
export type CarEliminatedPayload = z.infer<typeof carEliminatedPayloadSchema>;

export const raceResultRowSchema = z.strictObject({
  /** `''` for a car whose player left the room (ADR-0012). */
  participantId: z.string().max(64),
  lane: laneSchema,
  position: z.int().min(1),
  /** `null` when the car did not finish (DNF). */
  raceMs: z.int().min(0).nullable(),
  bestLapMs: z.int().min(0).nullable(),
  /** Cup points this race gave the car; `null` in a room without a cup. */
  points: z.int().min(0).nullable(),
  /** Elimination mode: the lap the car went out on; `null` for a car that did not go out, and in a laps race. */
  outLap: z.int().min(1).nullable(),
});
export type RaceResultRow = z.infer<typeof raceResultRowSchema>;

export const raceFinishedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  results: z.array(raceResultRowSchema).max(MAX_LANES),
});
export type RaceFinishedPayload = z.infer<typeof raceFinishedPayloadSchema>;

export const raceAbortedPayloadSchema = z.strictObject({ raceId: raceIdSchema });
export type RaceAbortedPayload = z.infer<typeof raceAbortedPayloadSchema>;

export const powerUpAwardedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  participantId: participantIdSchema,
  lane: laneSchema,
  powerUp: z.enum(POWER_UPS),
});
export type PowerUpAwardedPayload = z.infer<typeof powerUpAwardedPayloadSchema>;

export const powerUpUsedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  participantId: participantIdSchema,
  lane: laneSchema,
  powerUp: z.enum(POWER_UPS),
  /** The lane a banana was thrown onto; `null` for a shield or a boost. */
  targetLane: laneSchema.nullable(),
});
export type PowerUpUsedPayload = z.infer<typeof powerUpUsedPayloadSchema>;

/** `hit`: the car deslotted; `blocked`: its shield took it; `eased`: it passed slowly enough. */
export const BANANA_OUTCOMES = ['hit', 'blocked', 'eased'] as const;
export type BananaOutcome = (typeof BANANA_OUTCOMES)[number];

export const bananaResolvedPayloadSchema = z.strictObject({
  raceId: raceIdSchema,
  lane: laneSchema,
  outcome: z.enum(BANANA_OUTCOMES),
});
export type BananaResolvedPayload = z.infer<typeof bananaResolvedPayloadSchema>;

export const cupFinishedPayloadSchema = z.strictObject({
  /** Increases with every cup of the room, from 1. */
  cupId: z.int().min(1),
  /** Rounds raced: 0 when the host ended the cup before its first round finished. */
  rounds: z.int().min(0).max(CUP_ROUNDS.max),
  /** `false` when the host ended the cup before its last round. */
  complete: z.boolean(),
  standings: z
    .array(
      z.strictObject({
        /** `''` for a player who left the room (ADR-0012). */
        participantId: z.string().max(64),
        lane: laneSchema,
        position: z.int().min(1),
        points: z.int().min(0),
      }),
    )
    // Players can come and go between rounds, so a cup can have more entries than lanes.
    .max(64),
});
export type CupFinishedPayload = z.infer<typeof cupFinishedPayloadSchema>;

// ---------------------------------------------------------------------------------------------------------------
// State on the wire (GDD §10, "State"). Times are simulation ticks (60 per second) unless named `…Ms`.

/** Simulation steps per second. */
export const TICKS_PER_SECOND = 60;

/** Distances on the wire are integers in 1/`WIRE_SCALE` virtual pixel. */
export const WIRE_SCALE = 4;

/** `podium`: the final standings of a cup (GDD §14). */
export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'results' | 'podium';

/**
 * `run` racing, `off` deslotted (serving the penalty), `fin` finished, `dnf` did not finish, `out` last across the line
 * on a lap of an elimination race (GDD §15).
 */
export type CarStatus = 'run' | 'off' | 'fin' | 'dnf' | 'out';

/** A player with a lane for the room session. */
export interface SeatWire {
  participantId: string;
  nickname: string;
  /** 0-based; also picks the car colour. */
  lane: number;
  online: boolean;
}

/** A player waiting for a free lane ("track full"), in arrival order. */
export interface WaitingWire {
  participantId: string;
  nickname: string;
}

export interface CarWire {
  lane: number;
  /** `''` once the player left the room (ADR-0012): the car stays, DNF, without who drove it. */
  participantId: string;
  /** Total distance since "go" (laps included), × `WIRE_SCALE`. The lap position is `s mod track length`. */
  s: number;
  /** Speed in virtual pixels per second, rounded. */
  v: number;
  /** Laps completed. */
  lap: number;
  /** Current race position, from 1. */
  position: number;
  status: CarStatus;
  /** Above the warning threshold of the curve limit (GDD §5): the Display shows the wobble. */
  warn: boolean;
  /** While `off`: ticks left of the penalty. */
  penaltyTicks: number;
  /** Throttle level the server is applying, 0..`THROTTLE_MAX`. */
  throttle: number;
  /** Power-up held, not yet used; always `null` without power-ups. */
  powerUp: PowerUp | null;
  /** Ticks left of an active shield; 0 when none. */
  shieldTicks: number;
  /** Ticks left of an active boost (deslot-immune); 0 when none. */
  boostTicks: number;
  /** Tick when the car went out of an elimination race; `null` while it is in. */
  outTick: number | null;
}

/** A banana on the track (GDD §13): only the car of `lane` can reach it. */
export interface BananaWire {
  lane: number;
  /** Total distance since "go" where it lies, × `WIRE_SCALE`, in the same terms as `CarWire.s`. */
  s: number;
}

/** A player who left the room keeps the entry with `participantId` and `nickname` set to `''` (ADR-0012). */
export interface BestLapWire {
  participantId: string;
  nickname: string;
  lane: number;
  lapMs: number;
}

/** A player who left the room appears with `participantId` and `nickname` set to `''` (ADR-0012). */
export interface ResultWire extends RaceResultRow {
  nickname: string;
}

/** A player's line in the cup standings (GDD §14). One who left keeps it with `participantId` and `nickname` `''`. */
export interface StandingWire {
  participantId: string;
  nickname: string;
  lane: number;
  position: number;
  points: number;
  /** Points of each round raced so far, in order; `null` for a round the player did not race. */
  rounds: (number | null)[];
}

export interface CupWire {
  cupId: number;
  /** The round being raced or, in the lobby, the next one; from 0. On the podium, the last one raced. */
  round: number;
  rounds: number;
  /** Rounds finished in this cup. */
  done: number;
  /** By position. */
  standings: StandingWire[];
  /** Tick when the podium returns to the lobby; `null` outside the podium. */
  podiumEndTick: number | null;
}

/** Public state (`updateState`): every screen receives it. */
export interface SuperautoramaPublicState {
  phase: RacePhase;
  /** Increases with every race started; 0 before the first. */
  raceId: number;
  /** Simulation tick of this state (monotonic for the instance); screens interpolate on it. */
  tick: number;
  /** Tick of "go" (countdown ends) for the current race; `null` in the lobby. */
  goTick: number | null;
  /** Tick when the grace period ends (`finish: grace`, after the first finish); otherwise `null`. */
  graceEndTick: number | null;
  /** Tick when the results screen returns to the lobby; `null` outside results. */
  resultsEndTick: number | null;
  /** Laps of the race; in an elimination race (GDD §15), one less than the cars on the grid. */
  laps: number;
  seats: SeatWire[];
  waiting: WaitingWire[];
  /** Cars of the current race (countdown, racing, results); empty in the lobby. */
  cars: CarWire[];
  /** Bananas on the track; empty outside a race and without power-ups. */
  bananas: BananaWire[];
  /** Results of the race just finished, while `phase` is `results`. */
  results: ResultWire[] | null;
  /** Room leaderboard: best lap per player for the room session, fastest first; in a cup, of the current round. */
  bestLaps: BestLapWire[];
  /** The cup, in a room with one (GDD §14); otherwise `null`. */
  cup: CupWire | null;
}

/** Private state (`updateParticipantState`): enough for a reloaded phone to resume. */
export interface SuperautoramaPrivateState {
  phase: RacePhase;
  raceId: number;
  /** The player's lane (and colour), or `null` while waiting for one. */
  lane: number | null;
  /** Position in the waiting list, from 1, or `null` with a lane. */
  waitingPosition: number | null;
  /** Whether the player has a car in the current race (a lane taken mid-race waits for the next). */
  inRace: boolean;
  lap: number;
  laps: number;
  position: number | null;
  status: CarStatus | null;
  penaltyTicks: number;
  /** While `off`: what deslotted the car. */
  offCause: DeslotCause | null;
  /** Elimination mode: the lap the car went out on; `null` while it is in. */
  outLap: number | null;
  /** Power-up held, not yet used. */
  powerUp: PowerUp | null;
  shieldTicks: number;
  boostTicks: number;
  /** The player's result while `phase` is `results`; `points` only in a cup. */
  result: {
    position: number;
    raceMs: number | null;
    bestLapMs: number | null;
    points: number | null;
  } | null;
  /** In a cup: the round (from 0) and rounds, and the player's place in the standings. */
  cup: { round: number; rounds: number; position: number; points: number } | null;
}

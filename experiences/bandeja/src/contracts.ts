// Bandeja contracts under the `bandeja.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { CONFIG_EDITOR_META_KEY, CONFIG_OPTION_LABELS_META_KEY } from '@vuoo/experience-sdk';
import { z } from 'zod';

// ---------------------------------------------------------------------------------------------------------------
// Space, time and input (GDD §4, §5).

/** The panel's virtual space: `x` to the right, `y` upwards from the bottom. Screens scale and flip it. */
export const PANEL_SPACE = { width: 1000, height: 1200 } as const;

/** Simulation steps per second. */
export const TICKS_PER_SECOND = 60;

/** Highest level a phone sends for its end of the bar; `0` is the lowest height. */
export const LEVEL_MAX = 1000;

// ---------------------------------------------------------------------------------------------------------------
// Configuration (GDD §9). Flat, so the room-creation form renders it; its labels, help and option labels are keys of
// the catalogs (`bandeja.config.*`, ADR-0018). This schema checks structure only; the panel geometry
// (`validatePanel`, GDD §6) is checked where the experience is defined (`index.ts`), so screens can parse the
// configuration cheaply.

/** Built-in panels, from the fewest targets to the most; their holes are in `rules/panels/`. */
export const PANEL_PRESET_NAMES = [
  'warmup',
  'stroll',
  'zigzag',
  'climb',
  'maze',
  'finale',
] as const;
export type PanelPresetName = (typeof PANEL_PRESET_NAMES)[number];

export const PANEL_PRESETS_AND_CUSTOM = [...PANEL_PRESET_NAMES, 'custom'] as const;
/** A panel a room can play: a preset, or the room's custom panel. */
export type PanelName = (typeof PANEL_PRESETS_AND_CUSTOM)[number];

/**
 * The stage of a panel (GDD §3, "Stages"): a preset's number, 1 to 6; the custom panel has no number and ranks with
 * stage 1.
 */
export function stageOf(name: PanelName): number {
  return name === 'custom' ? 1 : PANEL_PRESET_NAMES.indexOf(name) + 1;
}

/** Length of a custom panel's name: the room's host action list and the big screen show it. */
export const PANEL_NAME_LENGTH = { min: 1, max: 40 } as const;

export const panelNameSchema = z
  .string()
  .trim()
  .min(PANEL_NAME_LENGTH.min)
  .max(PANEL_NAME_LENGTH.max);

/** Name of the panel editor of the room-creation form (`x-vuoo-editor`). */
export const PANEL_EDITOR = 'panel';

const panelX = z.int().min(0).max(PANEL_SPACE.width);
const panelY = z.int().min(0).max(PANEL_SPACE.height);

/**
 * A custom panel (GDD §6): an optional name, hole centres in the panel space, one radius, the targets in the order
 * they light, and the obstacles, which a match uses only with obstacles on: bombs (`[x, y]`), barriers
 * (`[x, bottom y, top y]`) and moving holes (`[y, left x, right x]`).
 */
export const panelSpecSchema = z.strictObject({
  name: panelNameSchema.optional(),
  holeRadius: z.int(),
  holes: z
    .array(z.tuple([panelX, panelY]))
    .min(1)
    .max(60),
  targets: z.array(z.int().min(0)).min(1).max(30),
  bombs: z
    .array(z.tuple([panelX, panelY]))
    .max(20)
    .optional(),
  barriers: z
    .array(z.tuple([panelX, panelY, panelY]))
    .max(12)
    .optional(),
  movers: z
    .array(z.tuple([panelY, panelX, panelX]))
    .max(6)
    .optional(),
});

/** The form texts of a configuration field: catalog keys (ADR-0018). */
const formText = (field: string) => ({
  title: `bandeja.config.${field}.title`,
  description: `bandeja.config.${field}.description`,
});

/** The catalog key of the label of each option of an enum field. */
const optionLabels = (field: string, options: readonly string[]) => ({
  [CONFIG_OPTION_LABELS_META_KEY]: Object.fromEntries(
    options.map((option) => [option, `bandeja.config.${field}.option.${option}`]),
  ),
});

export const bandejaConfigurationSchema = z
  .strictObject({
    panelPreset: z
      .enum(PANEL_PRESETS_AND_CUSTOM)
      .default('zigzag')
      .meta({
        ...formText('panelPreset'),
        ...optionLabels('panelPreset', PANEL_PRESETS_AND_CUSTOM),
      }),
    // The room-creation form fills it with the panel editor (`ui/editors.ts`, ADR-0017): the preview of the selected
    // preset (the editor writes `null`), or the drawing board for Custom. Title only: the editor shows its own help
    // for Custom. Required on the form, so it is not marked optional there; a missing panel still reads as `null`.
    panel: z
      .preprocess((value) => value ?? null, panelSpecSchema.nullable())
      .meta({ title: 'bandeja.config.panel.title', [CONFIG_EDITOR_META_KEY]: PANEL_EDITOR }),
    obstacles: z.boolean().default(false).meta(formText('obstacles')),
    openSides: z.boolean().default(false).meta(formText('openSides')),
    durationSec: z.int().min(30).max(300).default(90).meta(formText('durationSec')),
    speed: z.number().min(0.5).max(2).default(1).meta(formText('speed')),
  })
  .superRefine((config, ctx) => {
    // A pasted panel is never silently ignored: only `custom` takes one, and `custom` needs one.
    if (config.panelPreset === 'custom' && !config.panel) {
      ctx.addIssue({ code: 'custom', path: ['panel'], message: 'Panel = custom needs a panel.' });
    }
    if (config.panelPreset !== 'custom' && config.panel) {
      ctx.addIssue({
        code: 'custom',
        path: ['panel'],
        message: 'A custom panel is used only with Panel = custom.',
      });
    }
  });
export type BandejaConfiguration = z.infer<typeof bandejaConfigurationSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Commands and events (GDD §10).

export const BANDEJA_COMMANDS = {
  /** The height the phone asks for its end of the bar. */
  endSet: 'bandeja.end.set',
  /** Host action: start a match from the lobby. */
  matchStart: 'bandeja.match.start',
  /** Host action: end the match in progress, without results. */
  matchEnd: 'bandeja.match.end',
  /** Host action with a list: play one of the room's panels (stages). */
  panelPlay: 'bandeja.panel.play',
} as const;

/** Event types; each key matches the `kind` of the rule event it publishes (`rules/match.ts`). */
export const BANDEJA_EVENTS = {
  matchStarted: 'bandeja.match.started',
  targetScored: 'bandeja.target.scored',
  ballLost: 'bandeja.ball.lost',
  matchFinished: 'bandeja.match.finished',
  matchDiscarded: 'bandeja.match.discarded',
} as const;

const MAX_SEQ = 2_147_483_647;

/** Payload of commands that carry no data: host actions without a list (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

/** Payload of the host action with a list (ADR-0020): the panel picked. */
export const panelPlayPayloadSchema = z.strictObject({ choice: z.enum(PANEL_PRESETS_AND_CUSTOM) });
export type PanelPlayPayload = z.infer<typeof panelPlayPayloadSchema>;

export const endSetPayloadSchema = z.strictObject({
  level: z.int().min(0).max(LEVEL_MAX),
  /** Increases with every send from one phone; the server ignores anything not newer than the last. */
  seq: z.int().min(0).max(MAX_SEQ),
});
export type EndSetPayload = z.infer<typeof endSetPayloadSchema>;

const matchId = z.int().min(1);
const ms = z.int().min(0);

export const matchStartedPayloadSchema = z.strictObject({
  matchId,
  left: z.string().min(1),
  right: z.string().min(1),
});

export const targetScoredPayloadSchema = z.strictObject({
  matchId,
  /** Index of the scored target in the panel's `targets` (0 for the first). */
  target: z.int().min(0),
  /** Index of its hole in the panel's `holes`. */
  hole: z.int().min(0),
  elapsedMs: ms,
});

/** What took a lost ball: a trap, the edge of the bar, a bomb or a moving hole. */
export const LOSS_CAUSES = ['hole', 'side', 'bomb', 'mover'] as const;
export type LossCause = (typeof LOSS_CAUSES)[number];

export const ballLostPayloadSchema = z.strictObject({
  matchId,
  cause: z.enum(LOSS_CAUSES),
  /** Index of what took it in the panel's `holes`, `bombs` or `movers` (by `cause`); `null` off a side. */
  hole: z.int().min(0).nullable(),
  /** Points the loss took from the pair: 1 for a bomb while the pair has points, else 0. */
  penalty: z.int().min(0),
  elapsedMs: ms,
});

export const matchFinishedPayloadSchema = z.strictObject({
  matchId,
  /** Points: targets scored minus the points bombs took. */
  score: z.int().min(0),
  targetsScored: z.int().min(0),
  targetsTotal: z.int().min(1),
  /** Bombs the ball fell into. */
  bombs: z.int().min(0),
  completed: z.boolean(),
  remainingMs: ms.nullable(),
  lastScoreMs: ms.nullable(),
});
export type MatchFinishedPayload = z.infer<typeof matchFinishedPayloadSchema>;

export const matchDiscardedPayloadSchema = z.strictObject({
  matchId,
  reason: z.enum(['host', 'left', 'disconnected']),
});

// ---------------------------------------------------------------------------------------------------------------
// State on the wire (GDD §10, "State"). Positions are whole virtual pixels of the panel space; times are simulation
// ticks (60 per second) unless named `…Ms`.

export type MatchPhase = 'lobby' | 'countdown' | 'playing' | 'paused' | 'results';
export type Side = 'left' | 'right';

export interface SeatWire {
  participantId: string;
  nickname: string;
  online: boolean;
}

export interface BallWire {
  /** Centre of the ball. */
  x: number;
  y: number;
  /** Tick its spawn protection ends (GDD §5); `null` for an ordinary ball. */
  graceEndTick: number | null;
}

/** The result of the match just finished: the payload of `bandeja.match.finished`. */
export type ResultWire = MatchFinishedPayload;

/** One leaderboard entry. Nicknames are `''` once a player of the pair left the room (ADR-0012). */
export interface LeaderboardEntryWire {
  matchId: number;
  /** "Pair N". */
  pair: number;
  left: string;
  right: string;
  /** The panel the match was played on. */
  panel: PanelName;
  score: number;
  targetsScored: number;
  targetsTotal: number;
  completed: boolean;
  remainingMs: number | null;
}

/** Public state (`updateState`): every screen receives it. */
export interface BandejaPublicState {
  phase: MatchPhase;
  /** Increases with every match started; 0 before the first. */
  matchId: number;
  /** Simulation tick of this state (monotonic for the instance); screens interpolate on it. */
  tick: number;
  /** Tick the countdown, the resume countdown or the results end; `null` otherwise and while a pause waits. */
  phaseEndTick: number | null;
  /** Clock left in the match. */
  remainingMs: number;
  /** The panel played now: the host picks it among the room's stages (the list of the Panel host action). */
  panel: PanelName;
  seats: Record<Side, SeatWire | null>;
  /** Heights of the two ends, and whether they are at the tilt limit. */
  bar: { left: number; right: number; atLimit: boolean };
  ball: BallWire | null;
  /** A lost ball waits for both ends to come down. */
  lowerBar: boolean;
  /** While `lowerBar`: what took the ball; `null` otherwise. */
  lostCause: LossCause | null;
  /** While `lowerBar`: the index of what took the ball in the panel's `holes`, `bombs` or `movers` (by `lostCause`). */
  lostHole: number | null;
  /** Index of the lit target in the panel's `targets`: also how many targets the pair scored. */
  target: number;
  /** Points: targets scored minus the points bombs took. */
  score: number;
  /** Match time played, in ticks: where the moving holes are. */
  elapsedTicks: number;
  targetsTotal: number;
  /** While `phase` is `results`. */
  result: ResultWire | null;
  /** Ranked; the best `LEADERBOARD_SIZE` entries. */
  leaderboard: LeaderboardEntryWire[];
}

/** Entries of the leaderboard in the public state. */
export const LEADERBOARD_SIZE = 10;

/** Private state (`updateParticipantState`): enough for a reloaded phone to resume. */
export interface BandejaPrivateState {
  /** `null` for a participant without a seat. */
  side: Side | null;
  phase: MatchPhase;
  matchId: number;
}

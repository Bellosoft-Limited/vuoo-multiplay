// Stackles contracts under the `stackles.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { z } from 'zod';

/**
 * Experience configuration, flat so the room-creation form can render it. The room sets the locale (ADR-0011). Its
 * form texts are catalog keys (`stackles.config.*`, ADR-0018), shown in the admin interface language.
 */
export const stacklesConfigurationSchema = z.strictObject({
  /** Stackles on stage at once; the rest of the room waits in the rotation queue. */
  playersOnStage: z.int().min(2).max(8).default(8).meta({
    title: 'stackles.config.playersOnStage.title',
    description: 'stackles.config.playersOnStage.description',
  }),
});
export type StacklesConfiguration = z.infer<typeof stacklesConfigurationSchema>;

export const STACKLES_COMMANDS = {
  inputSet: 'stackles.input.set',
  levelStart: 'stackles.level.start',
  levelReset: 'stackles.level.reset',
} as const;

export const STACKLES_EVENTS = {
  levelStarted: 'stackles.level.started',
  moment: 'stackles.moment.happened',
} as const;

/** Payload of commands that carry no data. */
export const emptyPayloadSchema = z.strictObject({});

/** Button bits of the Controller: the client sends intentions, never positions. */
export const BUTTONS = { left: 1, right: 2, jump: 4, action: 8 } as const;
export const BUTTONS_MASK = BUTTONS.left | BUTTONS.right | BUTTONS.jump | BUTTONS.action;

/** Positions travel as integers in 1/16 of a tile (the Display divides by this). */
export const WIRE_SCALE = 16;

/**
 * `stackles.input.set`: the full button state after a change, plus a per-phone sequence number so a
 * late packet never overrides a newer one.
 */
export const inputSetPayloadSchema = z.strictObject({
  buttons: z.int().min(0).max(BUTTONS_MASK),
  seq: z.int().min(0).max(2_147_483_647),
});
export type InputSetPayload = z.infer<typeof inputSetPayloadSchema>;

/** `stackles.level.started`: the host started a level (drives the Display transition only). */
export const levelStartedPayloadSchema = z.strictObject({ level: z.int().positive() });
export type LevelStartedPayload = z.infer<typeof levelStartedPayloadSchema>;

/** `stackles.moment.happened`: one-off moments for sound and effects; `n` is the player number. */
export const momentPayloadSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fell'), n: z.int().min(1).max(8) }),
  z.strictObject({ kind: z.literal('checkpoint'), index: z.int().nonnegative() }),
  z.strictObject({ kind: z.literal('starTaken'), n: z.int().min(1).max(8) }),
  z.strictObject({ kind: z.literal('starDropped') }),
  z.strictObject({ kind: z.literal('gateOpened') }),
  z.strictObject({ kind: z.literal('entered'), n: z.int().min(1).max(8) }),
  z.strictObject({ kind: z.literal('levelComplete') }),
  z.strictObject({ kind: z.literal('levelRestarted') }),
]);
export type MomentPayload = z.infer<typeof momentPayloadSchema>;

/**
 * Public state (`updateState`), compact keys. Bodies: `id` is the player number 1-8 or 100+ for crates,
 * `x`/`y` the top-left corner in 1/16 tile, `d` horizontal intent, `g` grounded, `gh` ghost, `en` inside the gate.
 * Level geometry is not sent: the Display reads it from the shared rules by `level`.
 */
export const stacklesPublicStateSchema = z.strictObject({
  phase: z.enum(['lobby', 'playing', 'complete']),
  level: z.int().nonnegative(),
  tick: z.int().nonnegative(),
  cam: z.int().nonnegative(),
  cp: z.int().nonnegative(),
  open: z.boolean(),
  star: z.strictObject({ x: z.int(), y: z.int(), held: z.boolean() }),
  bodies: z.array(
    z.strictObject({
      id: z.int().positive(),
      x: z.int(),
      y: z.int(),
      d: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
      g: z.boolean(),
      gh: z.boolean(),
      en: z.boolean(),
    }),
  ),
  /** `n` is 0 for a participant waiting in the queue. */
  players: z.array(z.strictObject({ id: z.string(), n: z.int().min(0).max(8), on: z.boolean() })),
});
export type StacklesPublicState = z.infer<typeof stacklesPublicStateSchema>;

/** Private state (`updateParticipantState`): enough for a reloaded phone to show its identity. */
export const stacklesPrivateStateSchema = z.strictObject({
  /** Player number 1-8, or 0 while waiting in the queue. */
  n: z.int().min(0).max(8),
});
export type StacklesPrivateState = z.infer<typeof stacklesPrivateStateSchema>;

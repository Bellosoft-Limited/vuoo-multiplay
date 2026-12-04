// TypeShot contracts under the `typeshot.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { z } from 'zod';

/**
 * Experience configuration, flat so the Admin form can render it. Its form texts are catalog keys
 * (`typeshot.config.*`, ADR-0018), shown in the admin interface language.
 */
export const typeshotConfigurationSchema = z.strictObject({
  /** Words per round. */
  wordsPerGame: z.int().min(5).max(40).default(20).meta({
    title: 'typeshot.config.wordsPerGame.title',
    description: 'typeshot.config.wordsPerGame.description',
  }),
  /** How far back (ms) a keystroke may be timestamped relative to server time. */
  lateToleranceMs: z.int().min(500).max(10_000).default(3000).meta({
    title: 'typeshot.config.lateToleranceMs.title',
    description: 'typeshot.config.lateToleranceMs.description',
  }),
});
export type TypeshotConfiguration = z.infer<typeof typeshotConfigurationSchema>;

export const TYPESHOT_COMMANDS = {
  gameStart: 'typeshot.game.start',
  keysTyped: 'typeshot.keys.typed',
  roundReset: 'typeshot.round.reset',
} as const;

export const TYPESHOT_EVENTS = {
  wordDestroyed: 'typeshot.word.destroyed',
  gameFinished: 'typeshot.game.finished',
  roundReset: 'typeshot.round.reset',
} as const;

/** Payload of commands that carry no data (`game.start`, `round.reset`). */
export const emptyPayloadSchema = z.strictObject({});

/** A single letter key: 1-4 UTF-16 units that normalise (NFC, lower case) to exactly one letter. */
const keySchema = z
  .string()
  .min(1)
  .max(4)
  .refine((key) => /^\p{L}$/u.test(key.normalize('NFC').toLowerCase()), {
    message: 'key must be a single letter',
  });

/** One keystroke: the letter and its time in ms since the round started on the phone. */
export const typedKeySchema = z.strictObject({
  key: keySchema,
  at: z.int().min(0).max(3_600_000),
});
export type TypedKey = z.infer<typeof typedKeySchema>;

/** `typeshot.keys.typed`: a batch of 1-16 keystrokes with strictly increasing `at`. */
export const keysTypedPayloadSchema = z.strictObject({
  keys: z
    .array(typedKeySchema)
    .min(1)
    .max(16)
    .refine(
      (keys) =>
        keys.every((entry, index) => {
          const previous = keys[index - 1];
          return previous === undefined || entry.at > previous.at;
        }),
      { message: 'at must be strictly increasing' },
    ),
});
export type KeysTypedPayload = z.infer<typeof keysTypedPayloadSchema>;

const levelSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);

/** `typeshot.word.destroyed`: drives the Display arena animation only. */
export const wordDestroyedPayloadSchema = z.strictObject({
  participantId: z.string(),
  word: z.string(),
  level: levelSchema,
  categories: z.array(z.string()),
  patterns: z.array(z.string()),
  msPerLetter: z.int().nonnegative(),
});
export type WordDestroyedPayload = z.infer<typeof wordDestroyedPayloadSchema>;

/** `typeshot.game.finished`: a participant completed a round. */
export const gameFinishedPayloadSchema = z.strictObject({
  participantId: z.string(),
  score: z.int().nonnegative(),
  words: z.int().nonnegative(),
  missed: z.int().nonnegative(),
  accuracy: z.int().min(0).max(100),
});
export type GameFinishedPayload = z.infer<typeof gameFinishedPayloadSchema>;

/** `typeshot.round.reset` event: the Admin started a new round. */
export const roundResetPayloadSchema = z.strictObject({ roundNumber: z.int().positive() });
export type RoundResetPayload = z.infer<typeof roundResetPayloadSchema>;

/** Final numbers of one finished round (all integers). */
export const roundSummarySchema = z.strictObject({
  score: z.int().nonnegative(),
  words: z.int().nonnegative(),
  missed: z.int().nonnegative(),
  accuracy: z.int().min(0).max(100),
  bestCombo: z.int().nonnegative(),
  hits: z.int().nonnegative(),
  misses: z.int().nonnegative(),
});
export type RoundSummary = z.infer<typeof roundSummarySchema>;

/** Count and ms-per-letter aggregate for one category or syllable pattern. */
const aggregateSchema = z.strictObject({ n: z.int().nonnegative(), ms: z.int().nonnegative() });

/**
 * Public state (`updateState`), compact keys: `c` colour index, `s` ship index, `st` status,
 * `on` online flag, `best` best score of the round number, `acc` accuracy percentage.
 */
export const typeshotPublicStateSchema = z.strictObject({
  roundNumber: z.int().positive(),
  ranking: z.array(
    z.strictObject({
      id: z.string(),
      nick: z.string(),
      c: z.int().nonnegative(),
      s: z.int().nonnegative(),
      st: z.enum(['idle', 'playing', 'over']),
      on: z.boolean(),
      score: z.int().nonnegative(),
      best: z.int().nonnegative(),
      words: z.int().nonnegative(),
      missed: z.int().nonnegative(),
      acc: z.int().min(0).max(100),
    }),
  ),
  stats: z.strictObject({
    kills: z.int().nonnegative(),
    categories: z.record(z.string(), aggregateSchema),
    patterns: z.record(z.string(), aggregateSchema),
    recent: z
      .array(z.strictObject({ nick: z.string(), word: z.string(), ms: z.int().nonnegative() }))
      .max(4),
  }),
});
export type TypeshotPublicState = z.infer<typeof typeshotPublicStateSchema>;

/**
 * Private state (`updateParticipantState`): enough for a reloaded phone to rebuild its round with
 * `replay(schedule, keys)`. `accepted` and `dropped` count server decisions on submitted keys.
 */
export const typeshotPrivateStateSchema = z.strictObject({
  look: z.strictObject({ c: z.int().nonnegative(), s: z.int().nonnegative() }),
  roundNumber: z.int().positive(),
  round: z
    .strictObject({
      seed: z.int().nonnegative(),
      startedAt: z.int().nonnegative(),
      keys: z.array(z.tuple([z.string(), z.int().nonnegative()])),
      accepted: z.int().nonnegative(),
      dropped: z.int().nonnegative(),
      finished: z.boolean(),
    })
    .nullable(),
  last: roundSummarySchema.nullable(),
  best: roundSummarySchema.nullable(),
});
export type TypeshotPrivateState = z.infer<typeof typeshotPrivateStateSchema>;

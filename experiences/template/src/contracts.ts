// Template contracts under the `template.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { z } from 'zod';

/** Experience configuration, flat so the Admin form can render it. The template has no options. */
export const templateConfigurationSchema = z.strictObject({});
export type TemplateConfiguration = z.infer<typeof templateConfigurationSchema>;

export const TEMPLATE_COMMANDS = {
  /** A participant taps the button. */
  tap: 'template.tap',
  /** Host action: a new round with every score at zero. */
  roundReset: 'template.round.reset',
} as const;

export const TEMPLATE_EVENTS = {
  roundReset: 'template.round.reset',
} as const;

/** Payload of commands that carry no data. Host actions always have an empty payload (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

/** `template.round.reset` event: the number of the round that starts. */
export const roundResetPayloadSchema = z.strictObject({
  roundNumber: z.int().min(1),
});
export type RoundResetPayload = z.infer<typeof roundResetPayloadSchema>;

/** One ranking row. No participant id: the public state goes to every screen and needs only what is shown. */
export interface RankingRow {
  nickname: string;
  taps: number;
  online: boolean;
}

/** Public state (`updateState`): every screen receives it, the Display and all phones. */
export interface TemplatePublicState {
  roundNumber: number;
  total: number;
  players: number;
  ranking: RankingRow[];
}

/** Private state (`updateParticipantState`): only the phone of that participant receives it. */
export interface TemplatePrivateState {
  roundNumber: number;
  taps: number;
}

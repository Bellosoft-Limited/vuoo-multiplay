// Bandeja contracts under the `bandeja.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { CONFIG_OPTION_LABELS_META_KEY } from '@vuoo/experience-sdk';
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

/** Built-in panels; their holes are in `rules/panels/`. */
export const PANEL_PRESET_NAMES = ['easy', 'classic', 'hard'] as const;
export type PanelPresetName = (typeof PANEL_PRESET_NAMES)[number];

export const PANEL_PRESETS_AND_CUSTOM = [...PANEL_PRESET_NAMES, 'custom'] as const;

/** A custom panel (GDD §6): hole centres in the panel space, one radius, and the targets in the order they light. */
export const panelSpecSchema = z.strictObject({
  holeRadius: z.int(),
  holes: z
    .array(z.tuple([z.int().min(0).max(PANEL_SPACE.width), z.int().min(0).max(PANEL_SPACE.height)]))
    .min(1)
    .max(60),
  targets: z.array(z.int().min(0)).min(1).max(30),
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
      .default('classic')
      .meta({
        ...formText('panelPreset'),
        ...optionLabels('panelPreset', PANEL_PRESETS_AND_CUSTOM),
      }),
    panel: panelSpecSchema.optional().meta(formText('panel')),
    durationSec: z.int().min(30).max(300).default(90).meta(formText('durationSec')),
    speed: z.number().min(0.5).max(2).default(1).meta(formText('speed')),
    openSides: z.boolean().default(false).meta(formText('openSides')),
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

export const BANDEJA_COMMANDS = {
  /** A participant taps the button. */
  tap: 'bandeja.tap',
  /** Host action: a new round with every score at zero. */
  roundReset: 'bandeja.round.reset',
} as const;

export const BANDEJA_EVENTS = {
  roundReset: 'bandeja.round.reset',
} as const;

/** Payload of commands that carry no data. Host actions always have an empty payload (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

/** `bandeja.round.reset` event: the number of the round that starts. */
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
export interface BandejaPublicState {
  roundNumber: number;
  total: number;
  players: number;
  ranking: RankingRow[];
}

/** Private state (`updateParticipantState`): only the phone of that participant receives it. */
export interface BandejaPrivateState {
  roundNumber: number;
  taps: number;
}

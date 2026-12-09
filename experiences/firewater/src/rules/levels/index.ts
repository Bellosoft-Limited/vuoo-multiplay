// Built-in levels (GDD §6, "Built-in levels"), in play order, and the levels of a room (GDD §9): these, then the
// creator's custom levels from the configuration. Each built-in level is JSON in the level format, parsed with the
// level schema when this module loads; `levels.test.ts` checks that every one passes `validateLevel`. Their names are
// entries in the locale catalogs: the JSON holds no text. The server and every screen read a room's levels from here.
import { firewaterConfigurationSchema, type FirewaterConfiguration } from '../../contracts.js';
import { levelSchema, type Level } from '../level.js';
import airlock from './airlock.json' with { type: 'json' };
import counterweight from './counterweight.json' with { type: 'json' };
import crossing from './crossing.json' with { type: 'json' };
import ferries from './ferries.json' with { type: 'json' };
import firstSteps from './first-steps.json' with { type: 'json' };
import grandFinale from './grand-finale.json' with { type: 'json' };
import holdOn from './hold-on.json' with { type: 'json' };
import relay from './relay.json' with { type: 'json' };
import together from './together.json' with { type: 'json' };
import upAndOver from './up-and-over.json' with { type: 'json' };

/** Built-in level ids in play order: every room starts with these levels. */
export const BUILT_IN_LEVEL_IDS = [
  'first-steps',
  'hold-on',
  'crossing',
  'up-and-over',
  'together',
  'airlock',
  'counterweight',
  'ferries',
  'relay',
  'grand-finale',
] as const;
export type BuiltInLevelId = (typeof BUILT_IN_LEVEL_IDS)[number];

/** Deeply frozen: every room of the process shares these objects, so a stray write must fail, not leak. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const BUILT_IN_LEVELS: readonly Level[] = deepFreeze(
  [
    firstSteps,
    holdOn,
    crossing,
    upAndOver,
    together,
    airlock,
    counterweight,
    ferries,
    relay,
    grandFinale,
  ].map((raw) => levelSchema.parse(raw)),
);

/**
 * The levels a room plays, in play order: the built-in ones, then its custom ones. `levelIndex` on the wire is an
 * index into this list.
 */
export function levelSetOf(
  configuration: Pick<FirewaterConfiguration, 'customLevels'>,
): readonly Level[] {
  const custom = configuration.customLevels ?? [];
  return custom.length === 0 ? BUILT_IN_LEVELS : [...BUILT_IN_LEVELS, ...custom];
}

/**
 * A screen's view of the room's levels, from the configuration it received. The server validated it when the room
 * was created; one that does not parse here falls back to the built-in levels.
 */
export function levelSetOfRoom(configuration: unknown): readonly Level[] {
  const parsed = firewaterConfigurationSchema.safeParse(configuration ?? {});
  return parsed.success ? levelSetOf(parsed.data) : BUILT_IN_LEVELS;
}

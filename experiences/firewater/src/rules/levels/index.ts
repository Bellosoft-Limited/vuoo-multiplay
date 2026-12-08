// Built-in levels (GDD §6, "Built-in levels"), in play order. Each is JSON in the level format, parsed with the level
// schema when this module loads; `levels.test.ts` checks that every one passes `validateLevel`. Their names are
// entries in the locale catalogs: the JSON holds no text. The server and every screen read them from here.
import { levelSchema, type Level } from '../level.js';
import crossing from './crossing.json' with { type: 'json' };
import firstSteps from './first-steps.json' with { type: 'json' };
import holdOn from './hold-on.json' with { type: 'json' };
import together from './together.json' with { type: 'json' };
import upAndOver from './up-and-over.json' with { type: 'json' };

/** Level ids in play order; `levelIndex` on the wire is an index into this list. */
export const BUILT_IN_LEVEL_IDS = [
  'first-steps',
  'hold-on',
  'crossing',
  'up-and-over',
  'together',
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
  [firstSteps, holdOn, crossing, upAndOver, together].map((raw) => levelSchema.parse(raw)),
);

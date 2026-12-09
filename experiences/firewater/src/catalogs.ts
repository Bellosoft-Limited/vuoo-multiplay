// Fire x Water UI catalogs (ADR-0011). The en-GB file is the reference: the key type derives from it, and a pt-BR file
// that lacks a key fails `tsc`. The entrypoints export `catalogs` so the SDK merges them into `context.t`.
import type { Catalogs } from '@vuoo/i18n';

import type { ButtonName, DeathCause, Element, FailReason } from './contracts.js';
import enGB from './locales/en-GB.json' with { type: 'json' };
import ptBR from './locales/pt-BR.json' with { type: 'json' };
import type { BuiltInLevelId } from './rules/levels/index.js';

/** Every firewater message key, derived from the en-GB catalog. */
export type FirewaterKey = Extract<keyof typeof enGB, string>;

export const catalogs = {
  'en-GB': enGB,
  'pt-BR': ptBR,
} satisfies Catalogs<FirewaterKey>;

// Keys of the values a screen shows from the state, so a new element, level or reason fails `tsc` until it has text.

export const ROLE_NAME_KEYS: Readonly<Record<Element, FirewaterKey>> = {
  fire: 'firewater.role.fire',
  water: 'firewater.role.water',
};

/** "You are Fire" / "You are Water": whole sentences, so each locale keeps its own grammar. */
export const YOU_ARE_KEYS: Readonly<Record<Element, FirewaterKey>> = {
  fire: 'firewater.lobby.youAre.fire',
  water: 'firewater.lobby.youAre.water',
};

/** Which pools are safe for the role, shown on the phone in the lobby. */
export const ROLE_TIP_KEYS: Readonly<Record<Element, FirewaterKey>> = {
  fire: 'firewater.lobby.tip.fire',
  water: 'firewater.lobby.tip.water',
};

/** Level names by built-in level id (`BUILT_IN_LEVEL_IDS`); the level JSON holds no text. */
export const LEVEL_NAME_KEYS: Readonly<Record<BuiltInLevelId, FirewaterKey>> = {
  'first-steps': 'firewater.level.name.firstSteps',
  'hold-on': 'firewater.level.name.holdOn',
  crossing: 'firewater.level.name.crossing',
  'up-and-over': 'firewater.level.name.upAndOver',
  together: 'firewater.level.name.together',
  airlock: 'firewater.level.name.airlock',
  counterweight: 'firewater.level.name.counterweight',
  ferries: 'firewater.level.name.ferries',
  relay: 'firewater.level.name.relay',
  'grand-finale': 'firewater.level.name.grandFinale',
};

export const FAIL_REASON_KEYS: Readonly<Record<FailReason, FirewaterKey>> = {
  hearts: 'firewater.summary.outOfHearts',
  time: 'firewater.summary.timeUp',
};

export const DEATH_CAUSE_KEYS: Readonly<Record<DeathCause, FirewaterKey>> = {
  lava: 'firewater.death.lava',
  water: 'firewater.death.water',
  acid: 'firewater.death.acid',
};

/** Accessible names of the four phone controls. */
export const CONTROL_KEYS: Readonly<Record<ButtonName, FirewaterKey>> = {
  left: 'firewater.controls.left',
  right: 'firewater.controls.right',
  jump: 'firewater.controls.jump',
  action: 'firewater.controls.action',
};

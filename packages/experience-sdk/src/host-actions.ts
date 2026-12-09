import {
  experienceNamespace,
  hostActionOptionSchema,
  MAX_HOST_ACTION_OPTIONS,
  type HostAction,
  type HostActionOption,
  type RoomHostAction,
} from '@vuoo/contracts';

import type { ExperienceConfiguration, ExperienceDefinition } from './definition.js';

// Host actions with a choice (ADR-0020): the experience gives each room's options from its configuration; the platform
// shows them as a list and sends the chosen one as `{ choice: value }`. Pure: the server calls it with the room's
// validated configuration.

/** Why a host action's options cannot be offered: none given, or one the command would refuse. */
type OptionsResult = { ok: true; options: HostActionOption[] } | { ok: false };

/**
 * The options of `action` for `configuration`, checked: a list of at most `MAX_HOST_ACTION_OPTIONS`, each label a key
 * of the experience catalogs and each value one the command accepts as `{ choice: value }`. A function that throws or
 * returns anything else gives no options.
 */
export function hostActionOptionsOf(
  definition: ExperienceDefinition,
  configuration: ExperienceConfiguration,
  action: HostAction,
): OptionsResult {
  const declared = definition.commands[action.command];
  if (!action.choice || !declared || typeof definition.hostActionOptions !== 'function') {
    return { ok: false };
  }
  let given: unknown;
  try {
    given = definition.hostActionOptions(configuration)[action.command];
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(given) || given.length > MAX_HOST_ACTION_OPTIONS) return { ok: false };
  const prefix = `${experienceNamespace(definition.manifest.key)}.`;
  const options: HostActionOption[] = [];
  for (const entry of given as unknown[]) {
    const option = hostActionOptionSchema.safeParse(entry);
    if (
      !option.success ||
      !option.data.label.startsWith(prefix) ||
      !declared.payload.safeParse({ choice: option.data.value }).success
    ) {
      return { ok: false };
    }
    options.push(option.data);
  }
  return { ok: true, options };
}

/**
 * The host actions of a room with this stored configuration (ADR-0020), as the room settings and Game controls offer
 * them: every action of the manifest, an action with a choice with this room's options. The configuration is
 * validated first, as the Runtime does on load, and the game sees it as its schema parses it: none is offered for one
 * the schema refuses, since the game would not load in that room. An action with a choice and no valid options is
 * left out.
 */
export function roomHostActions(
  definition: ExperienceDefinition,
  stored: unknown,
): RoomHostAction[] {
  const validated = definition.configurationSchema.safeParse(stored);
  if (!validated.success) return [];
  return (definition.manifest.hostActions ?? []).flatMap((action) => {
    if (!action.choice) return [action];
    const result = hostActionOptionsOf(definition, validated.data, action);
    return result.ok && result.options.length > 0 ? [{ ...action, options: result.options }] : [];
  });
}

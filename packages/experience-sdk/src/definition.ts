import {
  EXPERIENCE_CAPABILITIES,
  experienceManifestSchema,
  experienceMessageNameSchema,
  isInExperienceNamespace,
  isSupportedSdkVersion,
  SDK_VERSION,
  type ExperienceCapability,
  type ExperienceManifest,
  type HostActionOption,
} from '@vuoo/contracts';
import type { z } from 'zod';

import { hostActionOptionsOf } from './host-actions.js';
import type { Experience, ExperienceActor } from './types.js';

/** Configuration persisted in `Room.experience_config` (jsonb): always an object. */
export type ExperienceConfiguration = Record<string, unknown>;

export type ExperienceActorRole = ExperienceActor['role'];
const ACTOR_ROLES: readonly ExperienceActorRole[] = ['participant', 'host'];

/**
 * Declaration of an experience command (05 §8; ADR-0007). Before calling `handleCommand`, the Runtime checks
 * that the type is declared, that the actor has the allowed role and that the payload passes the schema;
 * the experience receives the payload already normalized by the schema.
 */
export interface ExperienceCommandDefinition {
  /**
   * Roles that may send the command: `participant` and/or `host` (ADR-0008). A connection with both rights sends as a
   * participant when the command allows it, otherwise as the host.
   */
  actors: readonly ExperienceActorRole[];
  payload: z.ZodType;
}

/** Commands by type, always in the experience namespace (`typeshot.keys.typed`). */
export type ExperienceCommandDefinitions = Readonly<Record<string, ExperienceCommandDefinition>>;

/**
 * Declaration of an event the experience publishes via `context.emit` (05 §9; ADR-0007). The Runtime
 * rejects an undeclared type or a payload outside the schema, and publishes the payload normalized by the schema.
 */
export interface ExperienceEventDefinition {
  payload: z.ZodType;
}

/** Events by type, always in the experience namespace (`typeshot.word.destroyed`). */
export type ExperienceEventDefinitions = Readonly<Record<string, ExperienceEventDefinition>>;

/**
 * Server part of an experience, registered in code (`key → definition`, docs/stack.md §8).
 * `create` returns a new instance for each session: state lives only in memory in the instance (ADR-0007).
 */
export interface ExperienceDefinition<
  TConfig extends ExperienceConfiguration = ExperienceConfiguration,
> {
  manifest: ExperienceManifest;
  configurationSchema: z.ZodType<TConfig>;
  /** Accepted commands; a type outside this list is rejected by the Runtime without calling the experience. */
  commands: ExperienceCommandDefinitions;
  /** Publishable events; the Runtime rejects `emit` of a type outside this list (ADR-0007). */
  events: ExperienceEventDefinitions;
  /**
   * The options of each host action with a `choice`, by command, for a room with this configuration (ADR-0020). Pure:
   * the server calls it with the room's validated configuration whenever the room settings or Game controls open.
   * Required when a host action has a choice.
   */
  hostActionOptions?(configuration: TConfig): Readonly<Record<string, readonly HostActionOption[]>>;
  /**
   * New instance, without side effects: nothing starts before INITIALIZE. The registry calls `create`
   * once at startup to check `pause`/`resume` against the capabilities.
   */
  create(): Experience<TConfig>;
}

/** Typed identity: links the configuration type to the `configurationSchema`. */
export function defineExperience<TConfig extends ExperienceConfiguration>(
  definition: ExperienceDefinition<TConfig>,
): ExperienceDefinition<TConfig> {
  return definition;
}

export type DefinitionValidation =
  | { ok: true }
  | { ok: false; code: 'INVALID_MANIFEST'; fields: string[] }
  | { ok: false; code: 'INVALID_COMMANDS'; fields: string[] }
  | { ok: false; code: 'INVALID_EVENTS'; fields: string[] }
  | { ok: false; code: 'INVALID_CAPABILITIES'; fields: string[] }
  | { ok: false; code: 'UNSUPPORTED_SDK_VERSION'; declared: string; supported: string }
  | { ok: false; code: 'UNSUPPORTED_CAPABILITY'; capabilities: ExperienceCapability[] };

/**
 * Capabilities the platform offers in SDK 1.1 (ADR-0007 revised by ADR-0008): the required `multiplayer` and
 * `controller`, and the optional `pause`.
 */
export const PLATFORM_CAPABILITIES: readonly ExperienceCapability[] = EXPERIENCE_CAPABILITIES;

export interface DefinitionValidationOptions {
  /** SDK version supported by the platform; default `SDK_VERSION`. */
  sdkVersion?: string;
  /** Capabilities offered by the platform; default `PLATFORM_CAPABILITIES`. */
  capabilities?: readonly ExperienceCapability[];
}

/** Paths of the problematic fields, without values (the message never repeats the input). */
export function issuePaths(error: z.ZodError): string[] {
  const paths = error.issues.map((issue) => issue.path.map(String).join('.') || '(root)');
  return [...new Set(paths)];
}

/**
 * Paths (`commands.<type>`) of the invalid declarations: name outside the format of docs/realtime-protocol.md §7 or of the
 * experience namespace, empty, repeated or unknown roles, or a payload without a Zod schema.
 */
function invalidCommandPaths(definition: ExperienceDefinition, key: string): string[] {
  const commands: unknown = definition.commands;
  if (typeof commands !== 'object' || commands === null) return ['commands'];
  const fields: string[] = [];
  for (const [type, declaration] of Object.entries(commands as Record<string, unknown>)) {
    const command = declaration as Partial<ExperienceCommandDefinition> | null;
    const actors: unknown = command?.actors;
    const validName = isExperienceMessageName(key, type);
    const validActors =
      Array.isArray(actors) &&
      actors.length > 0 &&
      new Set(actors).size === actors.length &&
      actors.every((role) => ACTOR_ROLES.includes(role as ExperienceActorRole));
    const validPayload = isZodSchema(command?.payload);
    if (!validName || !validActors || !validPayload) fields.push(`commands.${type}`);
  }
  return fields;
}

/** Name in the format of docs/realtime-protocol.md §7 and in the experience namespace. */
function isExperienceMessageName(key: string, type: string): boolean {
  return experienceMessageNameSchema.safeParse(type).success && isInExperienceNamespace(key, type);
}

function isZodSchema(value: unknown): boolean {
  return typeof (value as { safeParse?: unknown } | undefined)?.safeParse === 'function';
}

/** Paths (`events.<type>`) of the declarations with a name outside the format or namespace, or without a schema. */
function invalidEventPaths(definition: ExperienceDefinition, key: string): string[] {
  const events: unknown = definition.events;
  if (typeof events !== 'object' || events === null) return ['events'];
  const fields: string[] = [];
  for (const [type, declaration] of Object.entries(events as Record<string, unknown>)) {
    const payload = (declaration as Partial<ExperienceEventDefinition> | null)?.payload;
    if (!isExperienceMessageName(key, type) || !isZodSchema(payload)) fields.push(`events.${type}`);
  }
  return fields;
}

/**
 * Consistency between the declared capabilities and what the experience does (05 §11): `pause` and
 * `resume` are implemented if, and only if, the `pause` capability is declared. Host commands need no capability:
 * the controller entrypoint sends them in host mode (ADR-0008).
 */
function invalidCapabilityPaths(definition: ExperienceDefinition, manifest: ExperienceManifest) {
  const declared = new Set(manifest.capabilities);
  const fields: string[] = [];
  const instance = definition.create();
  const implementsPause =
    typeof instance.pause === 'function' && typeof instance.resume === 'function';
  const implementsAnyPause =
    typeof instance.pause === 'function' || typeof instance.resume === 'function';
  if (declared.has('pause') ? !implementsPause : implementsAnyPause) {
    fields.push('capabilities.pause');
  }
  return fields;
}

/**
 * Validates the manifest, the SDK version, the capabilities and the declared commands and events before LOAD
 * (05 §4, §8, §9, §11, §14).
 */
export function validateExperienceDefinition(
  definition: ExperienceDefinition,
  options: DefinitionValidationOptions = {},
): DefinitionValidation {
  const supportedSdkVersion = options.sdkVersion ?? SDK_VERSION;
  const supportedCapabilities = options.capabilities ?? PLATFORM_CAPABILITIES;
  const manifest = experienceManifestSchema.safeParse(definition.manifest);
  if (!manifest.success) {
    return { ok: false, code: 'INVALID_MANIFEST', fields: issuePaths(manifest.error) };
  }
  if (!isSupportedSdkVersion(manifest.data.sdkVersion, supportedSdkVersion)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_SDK_VERSION',
      declared: manifest.data.sdkVersion,
      supported: supportedSdkVersion,
    };
  }
  const commandFields = invalidCommandPaths(definition, manifest.data.key);
  if (commandFields.length > 0)
    return { ok: false, code: 'INVALID_COMMANDS', fields: commandFields };
  // A host action (ADR-0008) sends a declared host command: with an empty payload, or with the chosen option of its
  // list (ADR-0020), and the options of the default configuration must be ones the command accepts.
  const defaults = definition.configurationSchema.safeParse({});
  const actionFields = (manifest.data.hostActions ?? []).flatMap((action, index) => {
    const declared = definition.commands[action.command];
    const path = `manifest.hostActions.${String(index)}`;
    if (declared === undefined || !declared.actors.includes('host')) return [`${path}.command`];
    if (!action.choice) return declared.payload.safeParse({}).success ? [] : [`${path}.command`];
    if (typeof definition.hostActionOptions !== 'function') return [`${path}.choice`];
    if (!defaults.success) return [];
    return hostActionOptionsOf(definition, defaults.data, action).ok ? [] : [`${path}.choice`];
  });
  if (actionFields.length > 0) return { ok: false, code: 'INVALID_MANIFEST', fields: actionFields };
  const eventFields = invalidEventPaths(definition, manifest.data.key);
  if (eventFields.length > 0) return { ok: false, code: 'INVALID_EVENTS', fields: eventFields };
  // The platform must offer everything the manifest declares, including the required ones (05 §11).
  const unsupported = manifest.data.capabilities.filter(
    (capability) => !supportedCapabilities.includes(capability),
  );
  if (unsupported.length > 0) {
    return { ok: false, code: 'UNSUPPORTED_CAPABILITY', capabilities: unsupported };
  }
  const capabilityFields = invalidCapabilityPaths(definition, manifest.data);
  if (capabilityFields.length > 0) {
    return { ok: false, code: 'INVALID_CAPABILITIES', fields: capabilityFields };
  }
  return { ok: true };
}

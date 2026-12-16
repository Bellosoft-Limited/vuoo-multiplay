import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CONFIG_EDITOR_META_KEY } from './config-editor-name.js';
import { describeExperienceConfig, validateExperienceConfig } from './configuration.js';
import {
  defineExperience,
  PLATFORM_CAPABILITIES,
  validateExperienceDefinition,
  type ExperienceDefinition,
} from './definition.js';
import { ExperienceError } from './errors.js';
import { roomHostActions } from './host-actions.js';
import { createExperienceRegistry, ExperienceDefinitionError } from './registry.js';
import { missingConfigEditors, runExperienceConformance, testCatalog } from './testing/index.js';
import type { Experience, ExperienceCommand, ExperienceContext } from './types.js';

const configurationSchema = z.strictObject({
  rounds: z.int().min(1).max(10).default(3),
});

function fixtureInstance(): Experience<z.infer<typeof configurationSchema>> {
  let context: ExperienceContext<z.infer<typeof configurationSchema>> | undefined;
  return {
    initialize: (received) => {
      context = received;
      return Promise.resolve();
    },
    start: async () => {
      await context?.emit({ type: 'fixture.round.started', payload: { round: 1 } });
    },
    handleCommand: (command: ExperienceCommand) =>
      command.type === 'fixture.answer.submit'
        ? Promise.resolve()
        : Promise.reject(new ExperienceError('COMMAND_NOT_ALLOWED', command.type)),
    stop: () => Promise.resolve(),
    dispose: () => Promise.resolve(),
  };
}

const fixture = defineExperience({
  manifest: {
    key: 'vuoo.fixture',
    name: 'Fixture',
    version: '1.0.0',
    sdkVersion: '1.1',
    locales: ['en-GB', 'pt-BR'],
    catalog: testCatalog('fixture'),
    presentation: { display: 'required' },
    capabilities: ['multiplayer', 'controller'],
    entrypoints: { server: 'server', display: 'display', controller: 'controller' },
  },
  configurationSchema,
  commands: {
    'fixture.answer.submit': {
      actors: ['participant'],
      payload: z.strictObject({ answer: z.string().trim().min(1).max(20) }),
    },
    'fixture.round.skip': { actors: ['host'], payload: z.strictObject({}) },
  },
  events: {
    'fixture.round.started': { payload: z.strictObject({ round: z.int().positive() }) },
  },
  create: fixtureInstance,
});

describe('validateExperienceDefinition', () => {
  it('accepts a valid definition', () => {
    expect(validateExperienceDefinition(fixture)).toEqual({ ok: true });
  });

  it('refuses an invalid manifest, reporting only the field paths', () => {
    const invalid = { ...fixture, manifest: { ...fixture.manifest, key: 'Fixture', version: 'x' } };
    expect(validateExperienceDefinition(invalid)).toEqual({
      ok: false,
      code: 'INVALID_MANIFEST',
      fields: ['key', 'version'],
    });
  });

  it('requires a non-empty list of distinct supported locales (SDK 1.1)', () => {
    const withLocales = (locales: unknown) =>
      ({ ...fixture, manifest: { ...fixture.manifest, locales } }) as never;
    for (const locales of [undefined, [], ['en-GB', 'en-GB'], ['fr-FR'], ['en-GB', 'pt-br']]) {
      const result = validateExperienceDefinition(withLocales(locales));
      expect(result).toMatchObject({ ok: false, code: 'INVALID_MANIFEST' });
      if (!result.ok && result.code === 'INVALID_MANIFEST') {
        expect(result.fields.every((field) => field.startsWith('locales'))).toBe(true);
      }
    }
    expect(validateExperienceDefinition(withLocales(['pt-BR']))).toEqual({ ok: true });
  });

  it('refuses an unsupported sdkVersion with UNSUPPORTED_SDK_VERSION', () => {
    const future = { ...fixture, manifest: { ...fixture.manifest, sdkVersion: '2.0' } };
    expect(validateExperienceDefinition(future)).toEqual({
      ok: false,
      code: 'UNSUPPORTED_SDK_VERSION',
      declared: '2.0',
      supported: '1.9',
    });
    const newerMinor = { ...fixture, manifest: { ...fixture.manifest, sdkVersion: '1.10' } };
    expect(validateExperienceDefinition(newerMinor)).toMatchObject({
      code: 'UNSUPPORTED_SDK_VERSION',
    });
  });
});

describe('host actions of the room settings (ADR-0008)', () => {
  it('refuses a host action whose command is not a declared host command', () => {
    const withAction = {
      ...fixture,
      manifest: {
        ...fixture.manifest,
        hostActions: [
          {
            command: 'nothing.declared',
            label: `${fixture.manifest.key.split('.').at(-1) ?? ''}.label`,
          },
        ],
      },
    };
    expect(validateExperienceDefinition(withAction as never)).toMatchObject({
      ok: false,
      code: 'INVALID_MANIFEST',
      fields: ['manifest.hostActions.0.command'],
    });
  });
});

describe('host actions with a choice (ADR-0020)', () => {
  /** A host action choosing a round: one option per round of the room's configuration. */
  const withChoice = (
    overrides: {
      payload?: z.ZodType;
      options?: (config: { rounds: number }) => Record<string, unknown>;
      noOptions?: boolean;
    } = {},
  ) =>
    defineExperience({
      ...fixture,
      manifest: {
        ...fixture.manifest,
        hostActions: [
          { command: 'fixture.round.skip', label: 'fixture.admin.skip' },
          {
            command: 'fixture.round.play',
            label: 'fixture.admin.play',
            // The public state's `round` holds the round in effect, which the list shows.
            choice: { label: 'fixture.admin.round', current: 'round' },
          },
        ],
      },
      commands: {
        ...fixture.commands,
        'fixture.round.play': {
          actors: ['host'],
          payload: overrides.payload ?? z.strictObject({ choice: z.string().regex(/^\d+$/) }),
        },
      },
      ...(overrides.noOptions
        ? {}
        : {
            // A test may give options of the wrong shape on purpose: the SDK must refuse them.
            hostActionOptions: (overrides.options ??
              ((config: { rounds: number }) => ({
                'fixture.round.play': Array.from({ length: config.rounds }, (_, index) => ({
                  value: String(index + 1),
                  label: 'fixture.admin.roundNumber',
                  params: { number: index + 1 },
                })),
              }))) as ExperienceDefinition<{ rounds: number }>['hostActionOptions'],
          }),
    }) as unknown as ExperienceDefinition;

  it('accepts an action whose options for the default configuration the command accepts', () => {
    expect(validateExperienceDefinition(withChoice())).toEqual({ ok: true });
  });

  it('refuses an action with a choice and no options, or options the command would refuse', () => {
    const refused = {
      ok: false,
      code: 'INVALID_MANIFEST',
      fields: ['manifest.hostActions.1.choice'],
    };
    expect(validateExperienceDefinition(withChoice({ noOptions: true }))).toEqual(refused);
    expect(
      validateExperienceDefinition(
        withChoice({ payload: z.strictObject({ choice: z.enum(['x']) }) }),
      ),
    ).toEqual(refused);
    expect(
      validateExperienceDefinition(
        withChoice({
          options: () => ({ 'fixture.round.play': [{ value: '1', label: 'other.round' }] }),
        }),
      ),
    ).toEqual(refused);
    expect(
      validateExperienceDefinition(
        withChoice({
          options: () => {
            throw new Error('broken');
          },
        }),
      ),
    ).toEqual(refused);
  });

  it('refuses a choice label outside the experience namespace', () => {
    const definition = withChoice();
    const outside = {
      ...definition,
      manifest: {
        ...definition.manifest,
        hostActions: [
          {
            command: 'fixture.round.play',
            label: 'fixture.admin.play',
            choice: { label: 'x.round' },
          },
        ],
      },
    };
    expect(validateExperienceDefinition(outside)).toMatchObject({
      ok: false,
      code: 'INVALID_MANIFEST',
    });
  });

  it('gives a room its own options, and leaves out an action without any', () => {
    const definition = withChoice();
    const actions = roomHostActions(definition, { rounds: 2 });
    expect(actions.map((action) => action.command)).toEqual([
      'fixture.round.skip',
      'fixture.round.play',
    ]);
    expect(actions[0]).not.toHaveProperty('options');
    expect(actions[1]?.choice).toEqual({ label: 'fixture.admin.round', current: 'round' });
    expect(actions[1]?.options).toEqual([
      { value: '1', label: 'fixture.admin.roundNumber', params: { number: 1 } },
      { value: '2', label: 'fixture.admin.roundNumber', params: { number: 2 } },
    ]);
    const none = withChoice({ options: () => ({ 'fixture.round.play': [] }) });
    expect(roomHostActions(none, { rounds: 2 }).map((action) => action.command)).toEqual([
      'fixture.round.skip',
    ]);
    const broken = withChoice({ options: () => ({ 'fixture.round.play': 'all' }) });
    expect(roomHostActions(broken, { rounds: 2 }).map((action) => action.command)).toEqual([
      'fixture.round.skip',
    ]);
  });

  it('gives the options of the room’s configuration as the schema parses it, defaults included', () => {
    const actions = roomHostActions(withChoice(), {});
    expect(actions[1]?.options?.map((option) => option.value)).toEqual(['1', '2', '3']);
  });

  it('offers no action for a stored configuration the schema refuses, without calling the game', () => {
    let called = false;
    const definition = withChoice({
      options: () => {
        called = true;
        return { 'fixture.round.play': [{ value: '1', label: 'fixture.admin.roundNumber' }] };
      },
    });
    expect(roomHostActions(definition, { rounds: 0 })).toEqual([]);
    expect(roomHostActions(definition, { rounds: 2, retired: true })).toEqual([]);
    expect(called).toBe(false);
  });
});

describe('declared commands (ADR-0007)', () => {
  const withCommands = (commands: unknown) => ({ ...fixture, commands }) as never;

  it('accepts an experience without commands', () => {
    expect(validateExperienceDefinition(withCommands({}))).toEqual({ ok: true });
  });

  it('refuses a type outside the namespace or format, invalid roles and a payload without a schema', () => {
    const payload = z.strictObject({});
    expect(
      validateExperienceDefinition(
        withCommands({
          'other.answer.submit': { actors: ['participant'], payload },
          'fixture.Answer': { actors: ['participant'], payload },
          'fixture.no.actors': { actors: [], payload },
          'fixture.bad.actor': { actors: ['display'], payload },
          'fixture.repeated.actor': { actors: ['host', 'host'], payload },
          'fixture.removed.role': { actors: ['admin'], payload },
          'fixture.no.schema': { actors: ['host'], payload: { type: 'object' } },
          'fixture.ok': { actors: ['participant', 'host'], payload },
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'INVALID_COMMANDS',
      fields: [
        'commands.other.answer.submit',
        'commands.fixture.Answer',
        'commands.fixture.no.actors',
        'commands.fixture.bad.actor',
        'commands.fixture.repeated.actor',
        'commands.fixture.removed.role',
        'commands.fixture.no.schema',
      ],
    });
    expect(validateExperienceDefinition(withCommands(null))).toMatchObject({
      code: 'INVALID_COMMANDS',
    });
  });

  it('the registry fails early with INVALID_COMMANDS', () => {
    const invalid = withCommands({ 'other.x': { actors: ['host'], payload: z.strictObject({}) } });
    expect(() => createExperienceRegistry([invalid])).toThrow(
      expect.objectContaining({ code: 'INVALID_COMMANDS' }) as Error,
    );
  });
});

describe('SDK 1.1 capabilities (ADR-0007, ADR-0008)', () => {
  const required = ['multiplayer', 'controller'] as const;
  const entrypoints = { server: 'server', display: 'display', controller: 'controller' };
  const withManifest = (
    capabilities: readonly string[],
    extra: Partial<ExperienceDefinition> = {},
  ): ExperienceDefinition =>
    ({
      ...fixture,
      commands: {},
      manifest: {
        ...fixture.manifest,
        capabilities,
        entrypoints,
      },
      ...extra,
    }) as never;
  const pausable = (): ReturnType<typeof fixtureInstance> => ({
    ...fixtureInstance(),
    pause: () => Promise.resolve(),
    resume: () => Promise.resolve(),
  });

  it('the platform offers the required ones and the optional pause; display and admin are gone', () => {
    expect(PLATFORM_CAPABILITIES).toEqual([...required, 'pause']);
    expect(validateExperienceDefinition(withManifest(required))).toEqual({ ok: true });
    for (const removed of ['display', 'admin']) {
      expect(validateExperienceDefinition(withManifest([...required, removed]))).toMatchObject({
        ok: false,
        code: 'INVALID_MANIFEST',
      });
    }
    const all = withManifest([...required, 'pause'], { create: pausable });
    expect(validateExperienceDefinition(all)).toEqual({ ok: true });
  });

  it('refuses a missing, unknown or repeated required capability as an invalid manifest', () => {
    for (const capabilities of [
      ['multiplayer', 'pause'],
      [...required, 'chat'],
      [...required, 'pause', 'pause'],
    ]) {
      expect(
        validateExperienceDefinition(withManifest(capabilities)),
        String(capabilities),
      ).toMatchObject({ ok: false, code: 'INVALID_MANIFEST' });
    }
  });

  it('refuses with UNSUPPORTED_CAPABILITY what the platform does not offer, including required ones', () => {
    const withPause = withManifest([...required, 'pause'], { create: pausable });
    expect(validateExperienceDefinition(withPause, { capabilities: required })).toEqual({
      ok: false,
      code: 'UNSUPPORTED_CAPABILITY',
      capabilities: ['pause'],
    });
    expect(
      validateExperienceDefinition(withManifest(required), {
        capabilities: ['multiplayer', 'pause'],
      }),
    ).toEqual({ ok: false, code: 'UNSUPPORTED_CAPABILITY', capabilities: ['controller'] });
  });

  it('requires pause and resume if, and only if, the pause capability is declared', () => {
    const declaredOnly = withManifest([...required, 'pause']);
    const halfPause = withManifest([...required, 'pause'], {
      create: () => ({ ...fixtureInstance(), pause: () => Promise.resolve() }),
    });
    const implementedOnly = withManifest(required, { create: pausable });
    for (const definition of [declaredOnly, halfPause, implementedOnly]) {
      expect(validateExperienceDefinition(definition)).toEqual({
        ok: false,
        code: 'INVALID_CAPABILITIES',
        fields: ['capabilities.pause'],
      });
    }
  });

  it('host commands need no capability (ADR-0008)', () => {
    const hostCommand = {
      'fixture.round.skip': { actors: ['host'], payload: z.strictObject({}) },
    };
    expect(
      validateExperienceDefinition(withManifest(required, { commands: hostCommand as never })),
    ).toEqual({ ok: true });
  });

  it('refuses a display entrypoint that does not match the presentation as an invalid manifest (ADR-0008)', () => {
    const phoneOnly = {
      ...fixture,
      manifest: { ...fixture.manifest, presentation: { display: 'none' } },
    } as never;
    expect(validateExperienceDefinition(phoneOnly)).toEqual({
      ok: false,
      code: 'INVALID_MANIFEST',
      fields: ['entrypoints.display'],
    });
    const coherent = {
      ...fixture,
      manifest: {
        ...fixture.manifest,
        presentation: { display: 'none' },
        entrypoints: { server: 'server', controller: 'controller' },
      },
    } as never;
    expect(validateExperienceDefinition(coherent)).toEqual({ ok: true });
  });

  it('the registry fails early, before any LOAD', () => {
    const attempts = [
      () => createExperienceRegistry([withManifest([...required, 'pause'])]),
      () =>
        createExperienceRegistry([withManifest([...required, 'pause'], { create: pausable })], {
          capabilities: required,
        }),
    ];
    const codes = attempts.map((attempt) => {
      try {
        attempt();
        return undefined;
      } catch (error) {
        return error instanceof ExperienceDefinitionError ? error.code : 'outro';
      }
    });
    expect(codes).toEqual(['INVALID_CAPABILITIES', 'UNSUPPORTED_CAPABILITY']);
  });
});

describe('declared events (ADR-0007)', () => {
  const withEvents = (events: unknown) => ({ ...fixture, events }) as never;

  it('accepts an experience without events', () => {
    expect(validateExperienceDefinition(withEvents({}))).toEqual({ ok: true });
  });

  it('refuses a type outside the namespace or format and a payload without a schema', () => {
    const payload = z.strictObject({});
    expect(
      validateExperienceDefinition(
        withEvents({
          'other.round.ended': { payload },
          'fixture.Round': { payload },
          'fixture.no.schema': { payload: { type: 'object' } },
          'fixture.ok': { payload },
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'INVALID_EVENTS',
      fields: ['events.other.round.ended', 'events.fixture.Round', 'events.fixture.no.schema'],
    });
    expect(validateExperienceDefinition(withEvents(undefined))).toMatchObject({
      code: 'INVALID_EVENTS',
    });
  });

  it('the registry fails early with INVALID_EVENTS', () => {
    const invalid = withEvents({ 'other.x': { payload: z.strictObject({}) } });
    expect(() => createExperienceRegistry([invalid])).toThrow(
      expect.objectContaining({ code: 'INVALID_EVENTS' }) as Error,
    );
  });
});

describe('validateExperienceConfig (ADR-0006)', () => {
  it('returns the normalized configuration, with defaults applied', () => {
    expect(validateExperienceConfig(fixture, {})).toEqual({ ok: true, config: { rounds: 3 } });
    expect(validateExperienceConfig(fixture, { rounds: 5 })).toEqual({
      ok: true,
      config: { rounds: 5 },
    });
  });

  it('refuses an invalid configuration with only the paths, without repeating values', () => {
    const result = validateExperienceConfig(fixture, { rounds: 'segredo-123', extra: true });
    expect(result).toEqual({
      ok: false,
      code: 'INVALID_CONFIGURATION',
      fields: ['rounds', '(root)'],
    });
    expect(JSON.stringify(result)).not.toContain('segredo-123');
  });

  it.each([null, 'texto', 42, []])('refuses a configuration that is not an object (%j)', (raw) => {
    expect(validateExperienceConfig(fixture, raw)).toMatchObject({ code: 'INVALID_CONFIGURATION' });
  });
});

describe('describeExperienceConfig (ADR-0009)', () => {
  it('describes the input in JSON Schema, with default and limits', () => {
    expect(describeExperienceConfig(fixture)).toMatchObject({
      type: 'object',
      properties: { rounds: { type: 'integer', minimum: 1, maximum: 10, default: 3 } },
      additionalProperties: false,
    });
  });

  it('does not fail with a type that has no JSON Schema representation', () => {
    const definition = { ...fixture, configurationSchema: z.object({ when: z.date() }) };
    expect(describeExperienceConfig(definition)).toMatchObject({ properties: { when: {} } });
  });

  it('carries the field editor marker (ADR-0017)', () => {
    const definition = {
      ...fixture,
      configurationSchema: z.object({
        path: z.array(z.number()).meta({ [CONFIG_EDITOR_META_KEY]: 'path' }),
      }),
    };
    expect(describeExperienceConfig(definition)).toMatchObject({
      properties: { path: { type: 'array', 'x-vuoo-editor': 'path' } },
    });
  });
});

describe('missingConfigEditors (ADR-0017)', () => {
  const mount = () => () => undefined;
  const withEditors = (names: unknown[]) => ({
    ...fixture,
    configurationSchema: z.object(
      Object.fromEntries(
        names.map((name, index) => [
          `field${index}`,
          z.unknown().meta({ [CONFIG_EDITOR_META_KEY]: name }),
        ]),
      ),
    ),
  });

  it('is empty when every named editor is exported, or when no field names one', () => {
    expect(missingConfigEditors(withEditors(['track']), { editors: { track: mount } })).toEqual([]);
    expect(missingConfigEditors(fixture, { editors: {} })).toEqual([]);
  });

  it('lists the editors the module does not export and the invalid names', () => {
    const definition = withEditors(['track', 'grid', 'two words', 'toString']);
    expect(missingConfigEditors(definition, { editors: { track: mount } })).toEqual([
      'grid',
      'two words',
      'toString',
    ]);
  });
});

describe('createExperienceRegistry', () => {
  it('finds the definition by key', () => {
    const registry = createExperienceRegistry([fixture]);
    expect(registry.get('vuoo.fixture')).toBe(fixture);
    expect(registry.get('vuoo.outra')).toBeUndefined();
    expect(registry.keys()).toEqual(['vuoo.fixture']);
  });

  it('fails at creation with an invalid manifest, unsupported sdkVersion or duplicate key', () => {
    const invalid = { ...fixture, manifest: { ...fixture.manifest, capabilities: ['display'] } };
    const future = { ...fixture, manifest: { ...fixture.manifest, sdkVersion: '2.0' } };
    const attempts = [[invalid], [future], [fixture, fixture]] as const;
    const codes = attempts.map((definitions) => {
      try {
        createExperienceRegistry(definitions as never);
        return undefined;
      } catch (error) {
        return error instanceof ExperienceDefinitionError ? error.code : 'outro';
      }
    });
    expect(codes).toEqual(['INVALID_MANIFEST', 'UNSUPPORTED_SDK_VERSION', 'DUPLICATE_KEY']);
  });

  it('refuses two experiences with the same namespace for commands and events', () => {
    const sameNamespace = { ...fixture, manifest: { ...fixture.manifest, key: 'acme.fixture' } };
    expect(() => createExperienceRegistry([fixture, sameNamespace])).toThrow(
      expect.objectContaining({ code: 'DUPLICATE_KEY' }) as Error,
    );
  });

  it('refuses a namespace reserved by the platform', () => {
    const reserved = { ...fixture, manifest: { ...fixture.manifest, key: 'acme.room' } };
    expect(() => createExperienceRegistry([reserved])).toThrow(
      expect.objectContaining({ code: 'INVALID_MANIFEST' }) as Error,
    );
  });
});

describe('ExperienceError', () => {
  it('uses the default message of the code; the detail stays out of the message', () => {
    const error = new ExperienceError('COMMAND_NOT_ALLOWED', 'negative balance of participant p-1');
    expect(error.message).toBe('The command is not allowed right now');
    expect(error.detail).toBe('negative balance of participant p-1');
  });
});

runExperienceConformance(fixture, {
  validConfigurations: [{}, { rounds: 10 }],
  invalidConfigurations: [{ rounds: 0 }, { rounds: 11 }, { other: 1 }],
  validCommands: [
    { type: 'fixture.answer.submit', actor: 'participant', payload: { answer: 'azul' } },
    { type: 'fixture.round.skip', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    { type: 'fixture.answer.submit', actor: 'participant', payload: { answer: '' } },
    { type: 'fixture.answer.submit', actor: 'participant', payload: { answer: 'a', extra: 1 } },
    { type: 'fixture.round.skip', actor: 'host', payload: { now: true } },
  ],
});

import { defineExperience, SDK_VERSION, type ExperienceManifest } from '@vuoo/experience-sdk';
import { testCatalog } from '@vuoo/experience-sdk/testing';
import { z } from 'zod';

export const SAMPLE_KEY = 'vuoo.sample';

/** Commands of the sample experience: one for participants, one for the host. */
export const SAMPLE_COMMANDS = {
  moveMake: 'sample.move.make',
  roundReset: 'sample.round.reset',
} as const;

/**
 * Minimal experience for tests that need a property TypeShot, the only shipped game, does not have (ADR-0008):
 * another locale, hidden catalog visibility, no big screen, no late join. It accepts its commands and keeps no
 * state. Its key is always `vuoo.sample` (catalog keys and commands live in its namespace); `manifest` overrides any
 * other field of the manifest, and the catalog is merged.
 */
export function defineSampleExperience(
  manifest: Partial<Omit<ExperienceManifest, 'key' | 'catalog'>> & {
    catalog?: Partial<ExperienceManifest['catalog']>;
  } = {},
) {
  const { catalog, ...rest } = manifest;
  return defineExperience({
    manifest: {
      key: SAMPLE_KEY,
      name: 'Sample',
      version: '1.0.0',
      sdkVersion: SDK_VERSION,
      locales: ['en-GB', 'pt-BR'],
      catalog: testCatalog('sample', catalog),
      presentation: { display: 'required' },
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
      ...rest,
    },
    configurationSchema: z.strictObject({}),
    commands: {
      [SAMPLE_COMMANDS.moveMake]: { actors: ['participant'], payload: z.strictObject({}) },
      [SAMPLE_COMMANDS.roundReset]: { actors: ['host'], payload: z.strictObject({}) },
    },
    events: {},
    create: () => ({
      initialize: () => Promise.resolve(),
      start: () => Promise.resolve(),
      handleCommand: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
    }),
  });
}

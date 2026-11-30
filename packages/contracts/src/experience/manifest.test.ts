import { describe, expect, it } from 'vitest';
import {
  experienceManifestSchema,
  experienceNamespace,
  isInExperienceNamespace,
} from './manifest.js';

describe('namespaces reservados', () => {
  it.each(['vuoo.room', 'acme.connection', 'x.protocol', 'x.admin', 'x.host', 'x.experience'])(
    'rejects the key %s',
    (key) => {
      expect(experienceManifestSchema.safeParse({ ...valid, key }).success).toBe(false);
    },
  );

  it('accepts a namespace that only starts with a reserved word', () => {
    const catalog = {
      ...valid.catalog,
      title: 'roomba.catalog.title',
      description: 'roomba.catalog.description',
    };
    expect(
      experienceManifestSchema.safeParse({ ...valid, key: 'acme.roomba', catalog }).success,
    ).toBe(true);
  });
});

const valid = {
  key: 'vuoo.sample',
  name: 'Sample',
  version: '0.1.0',
  sdkVersion: '1.1',
  locales: ['en-GB', 'pt-BR'],
  catalog: {
    title: 'sample.catalog.title',
    description: 'sample.catalog.description',
    icon: 'assets/icon.svg',
    players: { min: 1, max: 100 },
    order: 100,
    visibility: 'hidden',
  },
  presentation: { display: 'required' },
  capabilities: ['multiplayer', 'controller'],
  entrypoints: { server: 'server', display: 'display', controller: 'controller' },
};

describe('experienceManifestSchema', () => {
  it('accepts the example manifest from docs/experience-sdk.md §4', () => {
    expect(experienceManifestSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts a listed and a hidden catalog entry', () => {
    for (const visibility of ['listed', 'hidden']) {
      const catalog = { ...valid.catalog, visibility };
      expect(experienceManifestSchema.safeParse({ ...valid, catalog }).success).toBe(true);
    }
  });

  it('accepts every presentation with a coherent display entrypoint', () => {
    const bigScreen = { ...valid, presentation: { display: 'required' } };
    expect(experienceManifestSchema.safeParse(bigScreen).success).toBe(true);
    const phoneOnly = {
      ...valid,
      presentation: { display: 'none' },
      entrypoints: { server: 'server', controller: 'controller' },
    };
    expect(experienceManifestSchema.safeParse(phoneOnly).success).toBe(true);
  });

  it('refuses lateJoin (ADR-0008) and accepts the optional pause capability', () => {
    expect(experienceManifestSchema.safeParse({ ...valid, lateJoin: true }).success).toBe(false);
    const pausable = { ...valid, capabilities: ['multiplayer', 'controller', 'pause'] };
    expect(experienceManifestSchema.safeParse(pausable).success).toBe(true);
  });

  it('names the display entrypoint when it does not match the presentation', () => {
    const result = experienceManifestSchema.safeParse({
      ...valid,
      presentation: { display: 'none' },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'entrypoints.display',
    ]);
  });

  it.each([
    ['no locales', { locales: [] }],
    ['missing locales', { locales: undefined }],
    ['unsupported locale', { locales: ['fr-FR'] }],
    ['repeated locale', { locales: ['pt-BR', 'pt-BR'] }],
    ['key without namespace', { key: 'sample' }],
    ['key with uppercase letters', { key: 'vuoo.Sample' }],
    ['version outside semver', { version: '1.0' }],
    ['malformed sdkVersion', { sdkVersion: 'v1' }],
    ['missing catalog', { catalog: undefined }],
    [
      'catalog key outside the experience namespace',
      { catalog: { ...valid.catalog, title: 'other.catalog.title' } },
    ],
    ['catalog key that is not a key', { catalog: { ...valid.catalog, description: 'Plain text' } }],
    ['icon as a URL', { catalog: { ...valid.catalog, icon: 'https://example.com/icon.svg' } }],
    ['icon that leaves the package', { catalog: { ...valid.catalog, icon: '../icon.svg' } }],
    ['icon with an absolute path', { catalog: { ...valid.catalog, icon: '/icon.svg' } }],
    ['players with min above max', { catalog: { ...valid.catalog, players: { min: 5, max: 2 } } }],
    ['players with min below one', { catalog: { ...valid.catalog, players: { min: 0, max: 2 } } }],
    [
      'players above the platform limit',
      { catalog: { ...valid.catalog, players: { min: 1, max: 101 } } },
    ],
    ['negative catalog order', { catalog: { ...valid.catalog, order: -1 } }],
    ['unknown catalog visibility', { catalog: { ...valid.catalog, visibility: 'secret' } }],
    ['unknown catalog field', { catalog: { ...valid.catalog, tags: [] } }],
    ['unknown capability', { capabilities: ['multiplayer', 'controller', 'chat'] }],
    ['the removed display capability', { capabilities: ['multiplayer', 'controller', 'display'] }],
    ['the removed admin capability', { capabilities: ['multiplayer', 'controller', 'admin'] }],
    ['required capability missing', { capabilities: ['multiplayer', 'pause'] }],
    ['repeated capability', { capabilities: ['multiplayer', 'controller', 'controller'] }],
    ['unknown field', { install: 'curl | sh' }],
    ['missing presentation', { presentation: undefined }],
    ['unknown presentation display', { presentation: { display: 'tv' } }],
    ['optional big screen (ADR-0016)', { presentation: { display: 'optional' } }],
    ['unknown presentation field', { presentation: { display: 'none', audio: true } }],
    [
      'no display entrypoint with a required display',
      { entrypoints: { server: 's', controller: 'c' } },
    ],
    [
      'the removed admin entrypoint',
      { entrypoints: { server: 's', display: 'd', controller: 'c', admin: 'a' } },
    ],
    ['no controller entrypoint', { entrypoints: { server: 's', display: 'd' } }],
  ])('rejects %s', (_caso, override) => {
    expect(experienceManifestSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });
});

describe('experience namespace', () => {
  it('is the last segment of the key', () => {
    expect(experienceNamespace('vuoo.sample')).toBe('sample');
    expect(isInExperienceNamespace('vuoo.sample', 'sample.move.make')).toBe(true);
    expect(isInExperienceNamespace('vuoo.sample', 'samplex.move')).toBe(false);
    expect(isInExperienceNamespace('vuoo.sample', 'room.closed')).toBe(false);
  });
});

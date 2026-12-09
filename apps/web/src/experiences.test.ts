import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadConfigEditorModule, loadExperienceUi } from '@vuoo/experience-sdk/client';
import { describe, expect, it } from 'vitest';

import { experienceConfigEditors, experienceDisplayUis, experienceUis } from './experiences.js';

// ADR-0008 — the admin loads each experience's `controller` entrypoint (host mode) on demand via import() (ADR-0009).

/**
 * Experiences the repository ships: every `experiences/<game>` package except the unregistered `template`, with the
 * key `vuoo.<game>` and whether the package exports a `display` entrypoint. Derived from the packages, so adding or
 * removing a game never means editing this test.
 */
function shippedExperiences(): { key: string; hasDisplay: boolean }[] {
  // The Arena is a second experience of the tictaccrazy package, with a big screen of its own.
  const extra = [{ key: 'vuoo.tictacarena', hasDisplay: true }];
  const root = fileURLToPath(new URL('../../../experiences/', import.meta.url));
  const packages = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'template')
    .map((entry) => {
      const manifest = JSON.parse(readFileSync(`${root}${entry.name}/package.json`, 'utf8')) as {
        exports?: Record<string, unknown>;
      };
      return { key: `vuoo.${entry.name}`, hasDisplay: Boolean(manifest.exports?.['./display']) };
    });
  return [...packages, ...extra];
}

describe('admin interface registry', () => {
  it.each(Object.keys(experienceUis))('%s exports mount', async (key) => {
    await expect(loadExperienceUi(experienceUis, key)).resolves.toBeTypeOf('function');
  });

  it.each(Object.keys(experienceDisplayUis))('%s display entrypoint exports mount', async (key) => {
    await expect(loadExperienceUi(experienceDisplayUis, key)).resolves.toBeTypeOf('function');
  });

  it.each(Object.keys(experienceConfigEditors))(
    '%s editors entrypoint exports an object of editors (ADR-0017)',
    async (key) => {
      await expect(loadConfigEditorModule(experienceConfigEditors, key)).resolves.toMatchObject({
        editors: expect.any(Object) as unknown,
      });
    },
  );

  it.each(Object.keys(experienceConfigEditors))(
    '%s editors entrypoint exports an object of editors (ADR-0017)',
    async (key) => {
      await expect(loadConfigEditorModule(experienceConfigEditors, key)).resolves.toMatchObject({
        editors: expect.any(Object) as unknown,
      });
    },
  );

  it('registers every experience the repository ships, and a display only for those that export one (ADR-0008)', () => {
    const shipped = shippedExperiences();
    expect(Object.keys(experienceUis).sort()).toEqual(shipped.map((e) => e.key).sort());
    expect(Object.keys(experienceDisplayUis).sort()).toEqual(
      shipped
        .filter((e) => e.hasDisplay)
        .map((e) => e.key)
        .sort(),
    );
  });
});

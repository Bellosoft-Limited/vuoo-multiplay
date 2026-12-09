import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadExperienceUi } from '@vuoo/experience-sdk/client';
import { describe, expect, it } from 'vitest';

import { experienceUis } from './experiences.js';

// The display loads each experience's `display` entrypoint on demand via import() (ADR-0009).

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

describe('display interface registry', () => {
  it.each(Object.keys(experienceUis))('%s exports mount', async (key) => {
    await expect(loadExperienceUi(experienceUis, key)).resolves.toBeTypeOf('function');
  });

  it('registers exactly the experiences the repository ships with a display (ADR-0008)', () => {
    const withDisplay = shippedExperiences().filter((e) => e.hasDisplay);
    expect(Object.keys(experienceUis).sort()).toEqual(withDisplay.map((e) => e.key).sort());
  });
});

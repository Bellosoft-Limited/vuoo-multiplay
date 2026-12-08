import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { experienceRegistry } from './experiences.js';

// Catalog block of the experiences the repository ships (ADR-0006): the manifest is validated at registration by
// the SDK; what only the server package can see is that the icon is a real asset of the experience package.
describe('experience catalog assets', () => {
  const shipped = [
    ['@vuoo/typeshot', experienceRegistry.get('vuoo.typeshot')],
    ['@vuoo/stackles', experienceRegistry.get('vuoo.stackles')],
    ['@vuoo/superautorama', experienceRegistry.get('vuoo.superautorama')],
    ['@vuoo/bandeja', experienceRegistry.get('vuoo.bandeja')],
    ['@vuoo/firewater', experienceRegistry.get('vuoo.firewater')],
  ] as const;

  it.each(shipped)('%s icon resolves to a file of its package', (packageName, definition) => {
    expect(definition).toBeDefined();
    const icon = definition?.manifest.catalog.icon ?? '';
    const resolved = import.meta.resolve(`${packageName}/${icon}`);
    expect(existsSync(fileURLToPath(resolved))).toBe(true);
  });
});

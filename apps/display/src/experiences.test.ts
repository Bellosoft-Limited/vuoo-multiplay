import { loadExperienceUi } from '@vuoo/experience-sdk/client';
import { describe, expect, it } from 'vitest';

import { experienceUis } from './experiences.js';

// The display loads each experience's `display` entrypoint on demand via import() (ADR-0009).

describe('display interface registry', () => {
  it.each(Object.keys(experienceUis))('%s exports mount', async (key) => {
    await expect(loadExperienceUi(experienceUis, key)).resolves.toBeTypeOf('function');
  });

  it('includes every experience the repository ships (ADR-0008)', () => {
    expect(Object.keys(experienceUis)).toEqual([
      'vuoo.typeshot',
      'vuoo.stackles',
      'vuoo.superautorama',
      'vuoo.firewater',
    ]);
  });
});

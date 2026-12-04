import { loadConfigEditorModule, loadExperienceUi } from '@vuoo/experience-sdk/client';
import { describe, expect, it } from 'vitest';

import { experienceConfigEditors, experienceDisplayUis, experienceUis } from './experiences.js';

// ADR-0008 — the admin loads each experience's `controller` entrypoint (host mode) on demand via import() (ADR-0009).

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

  it('includes every experience the repository ships (ADR-0008)', () => {
    expect(Object.keys(experienceUis)).toEqual([
      'vuoo.typeshot',
      'vuoo.stackles',
      'vuoo.superautorama',
    ]);
    expect(Object.keys(experienceDisplayUis)).toEqual([
      'vuoo.typeshot',
      'vuoo.stackles',
      'vuoo.superautorama',
    ]);
  });
});

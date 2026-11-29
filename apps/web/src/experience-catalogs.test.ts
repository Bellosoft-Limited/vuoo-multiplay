import type { CatalogExperience } from '@vuoo/contracts';
import { describe, expect, it } from 'vitest';

import {
  describeExperience,
  experienceCatalogs,
  loadExperienceCatalogs,
} from './experience-catalogs.js';

const typeshot: CatalogExperience = {
  key: 'vuoo.typeshot',
  name: 'TypeShot',
  titleKey: 'typeshot.catalog.title',
  descriptionKey: 'typeshot.catalog.description',
  icon: 'assets/icon.svg',
  players: { min: 1, max: 100 },
  locales: ['pt-BR'],
  visibility: 'listed',
};

describe('experience catalogs of the menu', () => {
  it('includes TypeShot and loads its catalogs and icon', async () => {
    expect(Object.keys(experienceCatalogs)).toContain('vuoo.typeshot');
    const loaded = await loadExperienceCatalogs(['vuoo.typeshot', 'vuoo.unknown']);
    expect(Object.keys(loaded)).toEqual(['vuoo.typeshot']);
    expect(loaded['vuoo.typeshot']?.iconUrl).toBeTruthy();
  });

  it('includes Stackles and loads its catalogs and icon', async () => {
    const loaded = await loadExperienceCatalogs(['vuoo.stackles']);
    expect(loaded['vuoo.stackles']?.iconUrl).toBeTruthy();
    expect(loaded['vuoo.stackles']?.catalogs['pt-BR']).toHaveProperty('stackles.catalog.title');
  });

  it('resolves title and description in the UI locale', async () => {
    const loaded = await loadExperienceCatalogs(['vuoo.typeshot']);
    const english = describeExperience(typeshot, loaded['vuoo.typeshot'], 'en-GB');
    const portuguese = describeExperience(typeshot, loaded['vuoo.typeshot'], 'pt-BR');
    expect(english.title).toBe('TypeShot');
    expect(english.description).not.toBe('');
    expect(portuguese.description).not.toBe('');
    expect(portuguese.description).not.toBe(english.description);
  });

  it('falls back to the proper noun without a registry entry', () => {
    expect(describeExperience(typeshot, undefined, 'pt-BR')).toEqual({
      title: 'TypeShot',
      description: '',
      iconUrl: undefined,
    });
  });
});

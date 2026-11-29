import type { ExperienceCatalog } from '@vuoo/contracts';

/** Valid manifest `catalog` block for a test experience in `namespace` (the last segment of its key). */
export function testCatalog(
  namespace: string,
  overrides: Partial<ExperienceCatalog> = {},
): ExperienceCatalog {
  return {
    title: `${namespace}.catalog.title`,
    description: `${namespace}.catalog.description`,
    icon: 'assets/icon.svg',
    players: { min: 1, max: 100 },
    order: 100,
    visibility: 'listed',
    ...overrides,
  };
}

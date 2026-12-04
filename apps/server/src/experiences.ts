import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { stacklesExperience } from '@vuoo/stackles';
import { typeshotExperience } from '@vuoo/typeshot';
import { alinhamaniaExperience } from '@vuoo/alinhamania';

/** Experiences available on this server, registered in code (docs/stack.md §8). */
export const experienceRegistry = createExperienceRegistry([
  typeshotExperience,
  stacklesExperience,
  alinhamaniaExperience,
]);

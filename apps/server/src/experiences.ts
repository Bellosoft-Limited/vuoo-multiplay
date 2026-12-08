import { bandejaExperience } from '@vuoo/bandeja';
import { tictaccrazyExperience } from '@vuoo/tictaccrazy';
import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { firewaterExperience } from '@vuoo/firewater';
import { stacklesExperience } from '@vuoo/stackles';
import { superautoramaExperience } from '@vuoo/superautorama';
import { typeshotExperience } from '@vuoo/typeshot';

/** Experiences available on this server, registered in code (docs/stack.md §8). */
export const experienceRegistry = createExperienceRegistry([
  typeshotExperience,
  stacklesExperience,
  tictaccrazyExperience,
  superautoramaExperience,
  bandejaExperience,
  firewaterExperience,
]);

// Experience test utilities: `@vuoo/experience-sdk/testing` (docs/stack.md §8).
export { testCatalog } from './catalog.js';
export { missingConfigEditors } from './config-editors.js';
export { configLabelProblems } from './config-labels.js';
export {
  CONFORMANCE_CROWD_SIZE,
  runExperienceConformance,
  type ConformanceCommand,
  type ConformanceOptions,
} from './conformance.js';
export { createTestContext, type RecordedOutput, type TestContextOptions } from './context.js';
export { createTestTranslator } from './translator.js';

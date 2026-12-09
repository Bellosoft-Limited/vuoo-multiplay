// Experience integration contract (docs/experience-sdk.md). The Runtime (+) consumes these types.

export {
  SDK_VERSION,
  EXPERIENCE_CAPABILITIES,
  REQUIRED_EXPERIENCE_CAPABILITIES,
  isSupportedSdkVersion,
  experienceNamespace,
  isInExperienceNamespace,
  type ExperienceCapability,
  type ExperienceManifest,
  type ExperiencePresentation,
  type HostAction,
  type HostActionOption,
  type PresentationDisplay,
  type RoomHostAction,
} from '@vuoo/contracts';

export type {
  Experience,
  CommandSender,
  ExperienceActor,
  ExperienceCommand,
  ExperienceContext,
  ExperienceEvent,
  ExperienceEventInput,
  ParticipantInfo,
} from './types.js';
export { ExperienceError, isExperienceError, type ExperienceRejectionCode } from './errors.js';
export {
  defineExperience,
  PLATFORM_CAPABILITIES,
  validateExperienceDefinition,
  type DefinitionValidation,
  type DefinitionValidationOptions,
  type ExperienceActorRole,
  type ExperienceCommandDefinition,
  type ExperienceCommandDefinitions,
  type ExperienceConfiguration,
  type ExperienceDefinition,
  type ExperienceEventDefinition,
  type ExperienceEventDefinitions,
} from './definition.js';
export {
  describeExperienceConfig,
  validateExperienceConfig,
  type ConfigurationValidation,
} from './configuration.js';
export {
  createExperienceRegistry,
  ExperienceDefinitionError,
  type ExperienceRegistry,
} from './registry.js';
export { hostActionOptionsOf, roomHostActions } from './host-actions.js';
export { CONFIG_EDITOR_META_KEY } from './config-editor-name.js';
export { CONFIG_OPTION_LABELS_META_KEY } from './config-labels.js';

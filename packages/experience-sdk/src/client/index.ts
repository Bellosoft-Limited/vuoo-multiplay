// Client side of the SDK (docs/experience-sdk.md §10.1 and §11.1, ADR-0009, ADR-0017): the `mount` contract of the
// interfaces and of the configuration editors, and the experience client used by the web apps. No React and no
// connection of its own.

export type {
  ExperienceUiCommandResult,
  ExperienceUiContext,
  ExperienceUiInstanceStatus,
  ExperienceUiJoin,
  ExperienceUiModule,
  ExperienceUiParticipant,
  ExperienceUiRole,
  ExperienceUiSnapshot,
  ExperienceUiViewer,
  MountExperienceUi,
} from './ui.js';
export { createExperienceTranslator, type ExperienceCatalogs } from './translation.js';
export {
  CONFIG_EDITOR_META_KEY,
  configEditorName,
  loadConfigEditorModule,
  mountConfigEditor,
  type ConfigEditorContext,
  type ConfigEditorModule,
  type ConfigEditorRegistry,
  type ConfigEditorSource,
  type ConfigEditorValues,
  type MountConfigEditor,
  type MountConfigEditorOptions,
} from './config-editor.js';
export { CONFIG_OPTION_LABELS_META_KEY, configOptionLabels } from '../config-labels.js';
export { createJoinQr } from './join-qr.js';
export type { ExperienceEvent } from '../types.js';
export {
  createExperienceClient,
  type ExperienceClient,
  type ExperienceClientRole,
  type ExperienceClientMessageType,
  type ExperienceClientOptions,
  type ExperienceClientSend,
  type ExperienceUiSession,
} from './experience-client.js';
export {
  ExperienceUiLoadError,
  loadExperienceUi,
  loadExperienceUiModule,
  mountExperienceUi,
  type ExperienceUiLoadErrorCode,
  type ExperienceUiLoader,
  type ExperienceUiRegistry,
  type MountExperienceOptions,
} from './mount.js';

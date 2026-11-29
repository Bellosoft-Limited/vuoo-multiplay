// Client side of the SDK (docs/experience-sdk.md §10.1, ADR-0009): the `mount` contract of the interfaces and the experience client
// used by the web apps. No React and no connection of its own.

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
export type { ExperienceCatalogs } from './translation.js';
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

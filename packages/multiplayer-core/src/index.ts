// Transport-independent realtime rules: LiveRoom, presence, sequence and snapshot (docs/stack.md §7).
// This package never imports `ws`, Fastify or a database (invariant 7).
export { DEFAULT_DEDUP_MAX_ENTRIES, LiveRoom } from './live-room.js';
export type {
  AttachResult,
  CloseReason,
  ExperienceEventPublication,
  ExperienceLifecycleNotice,
  ExperienceStatePublication,
  LiveRoomOptions,
} from './live-room.js';
export type {
  CommandSender,
  ConnectionIdentity,
  ExperienceCommandOutcome,
  ExperienceCommandPort,
  ExperienceCommandRequest,
  ExperienceParticipant,
  ExperiencePresencePort,
  ExperiencePublicSnapshot,
  ExperienceSnapshotSource,
  Outbox,
  PresenceChange,
  PresenceRecorder,
  RoomContext,
  Scheduler,
} from './ports.js';
export {
  controllerSnapshot,
  displaySnapshot,
  hostSnapshot,
  snapshotFor,
  type SnapshotSource,
} from './snapshot.js';

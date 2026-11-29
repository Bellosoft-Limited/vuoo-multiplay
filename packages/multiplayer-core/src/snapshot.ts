import type {
  ClientType,
  ExperienceSnapshot,
  ParticipantSummary,
  RoomControlSnapshot,
  RoomSnapshotPayload,
} from '@vuoo/contracts';
import type { ParticipantId, RoomSessionId } from '@vuoo/domain';

import type { ExperienceSnapshotSource, RoomContext } from './ports.js';

/** Everything the LiveRoom knows at snapshot time; each audience receives only its own part (ADR-0002). */
export interface SnapshotSource {
  roomSessionId: RoomSessionId;
  room: RoomContext;
  participants: readonly ParticipantSummary[];
  experience: ExperienceSnapshotSource | undefined;
}

/** Display: room, participants and public experience state (docs/realtime-protocol.md §10). */
export function displaySnapshot(source: SnapshotSource): RoomSnapshotPayload {
  return {
    room: {
      status: source.room.status,
      locale: source.room.locale,
      name: source.room.name,
      maxParticipants: source.room.maxParticipants,
      publicCode: source.room.publicCode,
    },
    participants: source.participants.map((participant) => ({ ...participant })),
    experience: publicExperience(source),
  };
}

/** Host without a seat: the same as the Display, plus the control data and the viewer; never `privateState`. */
export function hostSnapshot(source: SnapshotSource): RoomSnapshotPayload {
  return {
    ...displaySnapshot(source),
    control: roomControl(source),
    viewer: { participantId: null, isHost: true },
  };
}

/**
 * Controller: room, its own participant, public state, only its own `privateState`, and the viewer with the host
 * rights of its credential (ADR-0008).
 */
export function controllerSnapshot(
  source: SnapshotSource,
  participantId: ParticipantId,
  isHost = false,
): RoomSnapshotPayload {
  const self = source.participants.find(
    (participant) => participant.participantId === participantId,
  );
  const experience = publicExperience(source);
  const privateState = experience ? source.experience?.getPrivate(participantId) : undefined;
  return {
    room: { status: source.room.status, locale: source.room.locale },
    ...(self ? { self: { ...self } } : {}),
    experience:
      experience && privateState !== undefined ? { ...experience, privateState } : experience,
    viewer: { participantId, isHost },
  };
}

export function snapshotFor(
  clientType: ClientType,
  source: SnapshotSource,
  participantId: ParticipantId | undefined,
  isHost = false,
): RoomSnapshotPayload {
  switch (clientType) {
    case 'DISPLAY':
      return displaySnapshot(source);
    case 'HOST':
      return hostSnapshot(source);
    case 'CONTROLLER':
      // Controller always has a participant (the LiveRoom refuses the attach without one).
      return participantId
        ? controllerSnapshot(source, participantId, isHost)
        : {
            room: { status: source.room.status, locale: source.room.locale },
            experience: publicExperience(source),
          };
  }
}

/** Copies only the public fields: a `privateState` mistakenly coming from the source does not leak. */
function publicExperience(source: SnapshotSource): ExperienceSnapshot | null {
  const snapshot = source.experience?.getPublic();
  if (!snapshot) return null;
  return {
    key: snapshot.key,
    status: snapshot.status,
    stateVersion: snapshot.stateVersion,
    state: snapshot.state,
    ...(snapshot.configuration !== undefined ? { configuration: snapshot.configuration } : {}),
  };
}

function roomControl(source: SnapshotSource): RoomControlSnapshot {
  return {
    roomId: source.room.roomId,
    roomSessionId: source.roomSessionId,
    sessionSequenceNumber: source.room.sessionSequenceNumber,
    publicCode: source.room.publicCode,
    maxParticipants: source.room.maxParticipants,
    connectedCount: source.participants.filter((p) => p.presence === 'CONNECTED').length,
  };
}

import {
  ExperiencePublicationError,
  type ExperienceRuntimeOutput,
} from '@vuoo/experience-sdk/runtime';
import type { LiveRoom } from '@vuoo/multiplayer-core';

/**
 * Connects what the experience publishes through the context to the session's LiveRoom (ADR-0007). The Runtime already
 * verificou namespace, tipo declarado e schema do evento, e copiou o estado como JSON; a LiveRoom
 * assigns `eventId` and `sequence` and chooses the recipients. The experience never sees the LiveRoom nor
 * connections (docs/experience-sdk.md §12). Without a LiveRoom in memory (room without connections), there is no one to send to.
 */
export function createRuntimeOutput(
  key: string,
  room: () => LiveRoom | undefined,
): ExperienceRuntimeOutput {
  return {
    emit(event) {
      room()?.publishExperienceEvent(key, event);
      return Promise.resolve();
    },
    updateState(update) {
      room()?.publishExperienceState(key, update);
      return Promise.resolve();
    },
    updateParticipantState(participantId, update) {
      const current = room();
      if (current && !current.publishParticipantState(key, participantId, update)) {
        return Promise.reject(
          new ExperiencePublicationError('UNKNOWN_PARTICIPANT', 'participant outside the room'),
        );
      }
      return Promise.resolve();
    },
  };
}

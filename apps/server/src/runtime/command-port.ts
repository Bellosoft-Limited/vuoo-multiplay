import {
  isExperienceTimeoutError,
  type ExperienceRuntimeInstance,
} from '@vuoo/experience-sdk/runtime';
import type { ExperienceCommandOutcome, ExperienceCommandPort } from '@vuoo/multiplayer-core';

/**
 * Connects the LiveRoom command port to the Runtime (ADR-0007). `current` returns the
 * experience instance of the session; without it, the command receives `EXPERIENCE_NOT_READY`.
 * The sender rights (participant and host, ADR-0008) go to the Runtime, which picks the actor among the roles the
 * command declares; the owner's user id never reaches the experience. Namespace, declared type, role, schema and
 * deduplication stay in the Runtime; an exception of the experience surfaces and the LiveRoom responds
 * `INTERNAL_ERROR`. A command that exceeds the 2 s deadline (ADR-0007) receives
 * `EXPERIENCE_TIMEOUT`, and the deadline goes to `onTimeout` (log). `onFailure` reports any command failure
 * (deadline or exception), after which the instance is already in STOPPED: the server uses it to tell the screens
 *.
 */
export function createRuntimeCommandPort(
  current: () => ExperienceRuntimeInstance | undefined,
  onTimeout: (error: unknown) => void = () => undefined,
  onFailure: () => void = () => undefined,
): ExperienceCommandPort {
  return {
    async execute(request): Promise<ExperienceCommandOutcome> {
      const instance = current();
      if (!instance) return { ok: false, code: 'EXPERIENCE_NOT_READY' };
      try {
        return await instance.handleCommand({
          type: request.command,
          commandId: request.commandId,
          sender: { participantId: request.sender.participantId, isHost: request.sender.isHost },
          payload: request.data,
        });
      } catch (error) {
        onFailure();
        if (!isExperienceTimeoutError(error)) throw error;
        onTimeout(error);
        return { ok: false, code: 'EXPERIENCE_TIMEOUT' };
      }
    },
  };
}

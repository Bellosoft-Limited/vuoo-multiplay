import {
  DEFAULT_LOCALE,
  REQUIRED_EXPERIENCE_CAPABILITIES,
  type ExperienceCapability,
  type Locale,
} from '@vuoo/contracts';

import type { ExperienceContext, ExperienceEventInput, ParticipantInfo } from '../types.js';

export interface RecordedOutput {
  events: ExperienceEventInput[];
  states: unknown[];
  participantStates: Map<string, unknown[]>;
}

export interface TestContextOptions<TConfig> {
  configuration: TConfig;
  participants?: ParticipantInfo[];
  capabilities?: ExperienceCapability[];
  roomId?: string;
  roomSessionId?: string;
  experienceInstanceId?: string;
  /** Room locale; default `en-GB`. */
  locale?: Locale;
  serverTime?: string;
}

/** In-memory context to test an experience without a Runtime: records what it publishes. */
export function createTestContext<TConfig>(options: TestContextOptions<TConfig>): {
  context: ExperienceContext<TConfig>;
  recorded: RecordedOutput;
} {
  const recorded: RecordedOutput = { events: [], states: [], participantStates: new Map() };
  const context: ExperienceContext<TConfig> = {
    roomId: options.roomId ?? 'room-test',
    roomSessionId: options.roomSessionId ?? 'session-test',
    experienceInstanceId: options.experienceInstanceId ?? 'instance-test',
    locale: options.locale ?? DEFAULT_LOCALE,
    configuration: options.configuration,
    participants: options.participants ?? [],
    serverTime: options.serverTime ?? '2026-11-06T10:00:00.000Z',
    capabilities: options.capabilities ?? [...REQUIRED_EXPERIENCE_CAPABILITIES],
    emit: (event) => {
      recorded.events.push(event);
      return Promise.resolve();
    },
    updateState: (state) => {
      recorded.states.push(state);
      return Promise.resolve();
    },
    updateParticipantState: (participantId, state) => {
      const list = recorded.participantStates.get(participantId) ?? [];
      list.push(state);
      recorded.participantStates.set(participantId, list);
      return Promise.resolve();
    },
  };
  return { context, recorded };
}

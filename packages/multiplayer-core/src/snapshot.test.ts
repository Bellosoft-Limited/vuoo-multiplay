import { describe, expect, it } from 'vitest';

import { roomSnapshotSchema, type ParticipantSummary } from '@vuoo/contracts';
import type { ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';

import type { ExperienceSnapshotSource, RoomContext } from './ports.js';
import {
  hostSnapshot,
  controllerSnapshot,
  displaySnapshot,
  snapshotFor,
  type SnapshotSource,
} from './snapshot.js';

// Snapshot content per client type (docs/realtime-protocol.md §10, ADR-0002; QA-X07).

const SESSION = '0195f3a2-0000-7000-8000-000000000001' as RoomSessionId;
const ANA = '0195f3a2-0000-7000-8000-0000000000aa' as ParticipantId;
const BIA = '0195f3a2-0000-7000-8000-0000000000bb' as ParticipantId;
const CONTEXT: RoomContext = {
  roomId: '0195f3a2-0000-7000-8000-0000000000c1' as RoomId,
  name: 'North Stand',
  status: 'OPEN',
  publicCode: 'ABC234',
  locale: 'pt-BR',
  maxParticipants: 30,
  sessionSequenceNumber: 3,
};
const PARTICIPANTS: ParticipantSummary[] = [
  { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
  { participantId: BIA, nickname: 'Bia', presence: 'DISCONNECTED' },
];

/** Fake experience with public and private state for two participants. */
const PRIVATE: Record<string, unknown> = {
  [ANA]: { balance: 200, secret: 'ana-secret' },
  [BIA]: { balance: 160, secret: 'bia-secret' },
};
const fakeExperience: ExperienceSnapshotSource = {
  getPublic: () => ({
    key: 'vuoo.sample',
    status: 'RUNNING',
    stateVersion: 8,
    state: { totalRolls: 3 },
    configuration: { stakePerDie: 40 },
  }),
  getPrivate: (participantId) => PRIVATE[participantId],
};

const source = (experience: ExperienceSnapshotSource | null = fakeExperience): SnapshotSource => ({
  roomSessionId: SESSION,
  room: CONTEXT,
  participants: PARTICIPANTS,
  experience: experience ?? undefined,
});

const keys = (value: object | null | undefined) => Object.keys(value ?? {}).sort();

describe('snapshot per audience (QA-X07)', () => {
  it('Display: room, participants and public state; no control, self or privateState', () => {
    const payload = displaySnapshot(source());
    expect(keys(payload)).toEqual(['experience', 'participants', 'room']);
    expect(payload.participants).toEqual(PARTICIPANTS);
    expect(payload.room).toEqual({
      status: 'OPEN',
      locale: 'pt-BR',
      name: 'North Stand',
      maxParticipants: 30,
      publicCode: 'ABC234',
    });
    expect(keys(payload.experience)).toEqual([
      'configuration',
      'key',
      'state',
      'stateVersion',
      'status',
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/secret|balance/);
  });

  it('Controller: room, self and only its own privateState; no participants or control', () => {
    const payload = controllerSnapshot(source(), ANA);
    expect(keys(payload)).toEqual(['experience', 'room', 'self', 'viewer']);
    expect(payload.self).toEqual(PARTICIPANTS[0]);
    // The Controller only receives the room status and locale; name and limit belong to the Display and the Host.
    expect(payload.room).toEqual({ status: 'OPEN', locale: 'pt-BR' });
    expect(keys(payload.experience)).toEqual([
      'configuration',
      'key',
      'privateState',
      'state',
      'stateVersion',
      'status',
    ]);
    expect(payload.experience?.privateState).toEqual(PRIVATE[ANA]);
    expect(JSON.stringify(payload)).not.toContain('bia-secreto');
    expect(JSON.stringify(payload)).not.toContain(BIA);
  });

  it('Host: the same as the Display plus control and viewer; no privateState or self', () => {
    const payload = hostSnapshot(source());
    expect(keys(payload)).toEqual(['control', 'experience', 'participants', 'room', 'viewer']);
    expect(payload.viewer).toEqual({ participantId: null, isHost: true });
    expect(payload.control).toEqual({
      roomId: CONTEXT.roomId,
      roomSessionId: SESSION,
      sessionSequenceNumber: 3,
      publicCode: 'ABC234',
      maxParticipants: 30,
      connectedCount: 1,
    });
    expect(keys(payload.experience)).toEqual([
      'configuration',
      'key',
      'state',
      'stateVersion',
      'status',
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/secret|balance/);
  });

  it('carries the room locale for every audience, including a Controller without a participant (ADR-0011)', () => {
    for (const payload of [
      displaySnapshot(source()),
      hostSnapshot(source()),
      controllerSnapshot(source(), ANA),
      snapshotFor('CONTROLLER', source(), undefined),
    ]) {
      expect(payload.room.locale).toBe('pt-BR');
    }
  });

  it('a privateState the source returns by mistake in the public state does not leak', () => {
    const leaky: ExperienceSnapshotSource = {
      getPublic: () =>
        ({ ...fakeExperience.getPublic(), privateState: { secret: 'vazou' } }) as ReturnType<
          ExperienceSnapshotSource['getPublic']
        >,
      getPrivate: () => undefined,
    };
    for (const payload of [
      displaySnapshot(source(leaky)),
      hostSnapshot(source(leaky)),
      controllerSnapshot(source(leaky), ANA),
    ]) {
      expect(JSON.stringify(payload)).not.toContain('vazou');
    }
  });

  it('no experience: experience null and no privateState, for every audience', () => {
    for (const payload of [
      displaySnapshot(source(null)),
      hostSnapshot(source(null)),
      controllerSnapshot(source(null), ANA),
    ]) {
      expect(payload.experience).toBeNull();
    }
  });

  it('viewer: the Controller sees itself and its host rights; the Display has no viewer (ADR-0008)', () => {
    expect(controllerSnapshot(source(), ANA).viewer).toEqual({ participantId: ANA, isHost: false });
    expect(controllerSnapshot(source(), ANA, true).viewer).toEqual({
      participantId: ANA,
      isHost: true,
    });
    expect(snapshotFor('CONTROLLER', source(), ANA, true).viewer).toEqual({
      participantId: ANA,
      isHost: true,
    });
    expect(keys(displaySnapshot(source()))).not.toContain('viewer');
  });

  it('Controller without private state does not receive the privateState key', () => {
    const payload = controllerSnapshot(
      source({ getPublic: () => fakeExperience.getPublic(), getPrivate: () => undefined }),
      ANA,
    );
    expect(keys(payload.experience)).not.toContain('privateState');
  });

  it('room.status comes from the session context', () => {
    const closed = { ...source(), room: { ...CONTEXT, status: 'CLOSED' as const } };
    expect(displaySnapshot(closed).room).toMatchObject({ status: 'CLOSED' });
  });

  it.each(['DISPLAY', 'CONTROLLER', 'HOST'] as const)(
    'snapshotFor(%s) respeita o contrato do room.snapshot',
    (clientType) => {
      const payload = snapshotFor(
        clientType,
        source(),
        clientType === 'CONTROLLER' ? BIA : undefined,
      );
      expect(
        roomSnapshotSchema.safeParse({
          protocolVersion: 1,
          messageId: '0195f3a2-7c1e-7b3a-9d4e-1a2b3c4d5e70',
          type: 'room.snapshot',
          serverTime: '2026-11-06T20:00:00.000Z',
          roomSessionId: SESSION,
          sequence: 0,
          payload,
        }).success,
      ).toBe(true);
    },
  );
});

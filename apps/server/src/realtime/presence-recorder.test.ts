import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';
import { describe, expect, it } from 'vitest';

import { inMemoryRooms } from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createParticipantCredentialResolver } from './participant-credentials.js';

import {
  createPresenceRecorder,
  type ParticipantPresenceStore,
  type PresenceRemoval,
  type PresenceTransition,
} from './presence-recorder.js';

const SESSION = '019a0000-0000-7000-8000-000000000001' as RoomSessionId;
const ANA = '019a0000-0000-7000-8000-0000000000aa' as ParticipantId;
const BIA = '019a0000-0000-7000-8000-0000000000bb' as ParticipantId;
const AT = new Date('2026-11-06T20:00:00.000Z');
const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000c001' as RoomId;

type Applied = PresenceTransition | (PresenceRemoval & { removed: true });

function recordingStore(
  behaviour: (change: Applied) => Promise<boolean> = () => Promise.resolve(true),
) {
  const applied: Applied[] = [];
  const store: ParticipantPresenceStore = {
    async transition(change) {
      const result = await behaviour(change);
      applied.push(change);
      return result;
    },
    async remove(change) {
      const removal = { ...change, removed: true as const };
      const result = await behaviour(removal);
      applied.push(removal);
      return result;
    },
  };
  return { store, applied };
}

describe('presence recording', () => {
  it('translates the actions through the domain state machine', async () => {
    const { store, applied } = recordingStore();
    const recorder = createPresenceRecorder({ store, logger: { error: () => {}, warn: () => {} } });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'connect', at: AT });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'leave', at: AT });
    await recorder.settled();

    expect(applied).toEqual([
      {
        roomSessionId: SESSION,
        participantId: ANA,
        from: ['JOINING', 'DISCONNECTED'],
        to: 'CONNECTED',
        at: AT,
      },
      // The exit deletes the participant (ADR-0012): no end state is written.
      { roomSessionId: SESSION, participantId: ANA, removed: true },
    ]);
  });

  it('drop, return and expiry follow the state machine', async () => {
    const { store, applied } = recordingStore();
    const recorder = createPresenceRecorder({ store, logger: { error: () => {}, warn: () => {} } });
    for (const action of ['disconnect', 'connect', 'disconnect', 'expire'] as const)
      recorder.record({ roomSessionId: SESSION, participantId: ANA, action, at: AT });
    await recorder.settled();

    expect(
      applied.map((change) => ('removed' in change ? 'removed' : [change.from, change.to])),
    ).toEqual([
      [['CONNECTED'], 'DISCONNECTED'],
      [['JOINING', 'DISCONNECTED'], 'CONNECTED'],
      [['CONNECTED'], 'DISCONNECTED'],
      // The LiveRoom already validated the expiry; the deletion is accepted whatever the stored state.
      'removed',
    ]);
  });

  it('a deletion that removes nothing goes to the log', async () => {
    const warnings: unknown[] = [];
    const { store } = recordingStore(() => Promise.resolve(false));
    const recorder = createPresenceRecorder({
      store,
      logger: { error: () => {}, warn: (object) => warnings.push(object) },
    });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'disconnect', at: AT });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'expire', at: AT });
    await recorder.settled();
    expect(warnings).toEqual([{ roomSessionId: SESSION, participantId: ANA, action: 'expire' }]);
  });

  it('does not block the caller and applies the changes of a participant in order', async () => {
    let releaseConnect = () => {};
    const connectGate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    const { store, applied } = recordingStore(async (change) => {
      if ('to' in change && change.to === 'CONNECTED' && change.participantId === ANA)
        await connectGate;
      return true;
    });
    const recorder = createPresenceRecorder({ store, logger: { error: () => {}, warn: () => {} } });

    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'connect', at: AT });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'leave', at: AT });
    recorder.record({ roomSessionId: SESSION, participantId: BIA, action: 'connect', at: AT });
    await new Promise((resolve) => setImmediate(resolve));
    // Bia does not wait for Ana; Ana's exit waits for her connection.
    expect(
      applied.map(
        (c) => `${c.participantId === ANA ? 'ana' : 'bia'}:${'to' in c ? c.to : 'removed'}`,
      ),
    ).toEqual(['bia:CONNECTED']);

    releaseConnect();
    await recorder.settled();
    expect(
      applied.map(
        (c) => `${c.participantId === ANA ? 'ana' : 'bia'}:${'to' in c ? c.to : 'removed'}`,
      ),
    ).toEqual(['bia:CONNECTED', 'ana:CONNECTED', 'ana:removed']);
  });

  it('failure only goes to the log, without personal data, and the next exit still revokes the credential', async () => {
    // Real in-memory store, which respects the origins: the CONNECTED does not reach the "database".
    const rooms = inMemoryRooms();
    await rooms.repository.insertRoom(newRoom({ id: ROOM, createdBy: ADMIN }));
    const opened = await rooms.roomLifecycle.open(ADMIN, ROOM);
    if (!opened.ok) throw new Error(opened.code);
    const ana = await rooms.participantJoin.join(opened.room.publicCode, 'Ana');
    if (!ana.ok) throw new Error(ana.code);

    const logged: object[] = [];
    let calls = 0;
    const store: ParticipantPresenceStore = {
      transition(change) {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error('database down'));
        return rooms.participants.transition(change);
      },
      remove: (change) => rooms.participants.remove(change),
    };
    const recorder = createPresenceRecorder({
      store,
      logger: { error: (object) => logged.push(object), warn: (object) => logged.push(object) },
    });
    const ids = { roomSessionId: ana.roomSessionId, participantId: ana.participantId, at: AT };
    recorder.record({ ...ids, action: 'connect' });
    recorder.record({ ...ids, action: 'leave' });
    await recorder.settled();

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      roomSessionId: ana.roomSessionId,
      participantId: ana.participantId,
      action: 'connect',
    });
    expect(JSON.stringify(logged)).not.toContain('Ana');
    // Deleted even though CONNECTED never reached the database; the credential went with it (ADR-0012).
    expect(rooms.participants.participantsOf(ana.roomSessionId)).toEqual([]);
    const resolver = createParticipantCredentialResolver(rooms.participants);
    expect(await resolver.resolve(ana.credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('an exit that deletes nothing goes to the log', async () => {
    const logged: object[] = [];
    const { store } = recordingStore(() => Promise.resolve(false));
    const recorder = createPresenceRecorder({
      store,
      logger: { error: () => {}, warn: (object) => logged.push(object) },
    });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'connect', at: AT });
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'leave', at: AT });
    await recorder.settled();
    expect(logged).toEqual([{ roomSessionId: SESSION, participantId: ANA, action: 'leave' }]);
  });

  it('reports the pending recordings per session', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { store } = recordingStore(async () => {
      await gate;
      return true;
    });
    const recorder = createPresenceRecorder({ store, logger: { error: () => {}, warn: () => {} } });
    const other = '019a0000-0000-7000-8000-000000000002' as RoomSessionId;
    expect(recorder.pendingFor(SESSION)).toBeUndefined();
    recorder.record({ roomSessionId: SESSION, participantId: ANA, action: 'leave', at: AT });
    const pending = recorder.pendingFor(SESSION);
    expect(pending).toBeInstanceOf(Promise);
    expect(recorder.pendingFor(other)).toBeUndefined();
    release();
    await pending;
    await recorder.settled();
    expect(recorder.pendingFor(SESSION)).toBeUndefined();
  });
});

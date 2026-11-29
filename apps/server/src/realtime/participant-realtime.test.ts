import { CLOSE_CODES } from '@vuoo/contracts';
import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { typeshotExperience } from '@vuoo/typeshot';
import { beforeEach, describe, expect, it } from 'vitest';

import { defineSampleExperience } from '../application/test-support-experiences.js';
import { describeWithBackends } from './integration-support.js';

// Presence of real participants (HTTP joining from then the WebSocket) seen by the Display
// and by the Admin, recorded in the database, and snapshot per client type (QA-P02, QA-X07)

describeWithBackends('presence and snapshot with real participants', (h) => {
  async function roomWithViewers() {
    const cookie = await h.administrator();
    const room = await h.openRoom(cookie, { maxParticipants: 2 });
    const display = await h.connect(room.displayCredential);
    const admin = await h.connect(await h.adminCredential(cookie, room.roomId));
    return { cookie, room, display, admin };
  }

  describe('entry, exit and disconnection', () => {
    it('joining without a connection does not appear; the first connection generates joined and records CONNECTED', async () => {
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      expect(await h.participantStatus(ana.participantId)).toBe('JOINING');

      // Minimal option: JOINING does not enter the snapshot.
      display.send('room.snapshot.request', {});
      expect((await display.next('room.snapshot')).payload.participants).toEqual([]);

      const controller = await h.connect(ana.credential);
      for (const viewer of [display, admin]) {
        const joined = await viewer.next('room.participant.joined');
        expect(joined.payload.participant).toEqual({
          participantId: ana.participantId,
          nickname: 'Ana',
          presence: 'CONNECTED',
        });
      }
      expect(await h.participantStatus(ana.participantId)).toBe('CONNECTED');
      expect(controller.types()).not.toContain('room.participant.joined');
    });

    it('controller.leave: Display and Admin receive left, the participant is deleted and the slot is freed', async () => {
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      const bia = await h.join(room.publicCode, 'Bia');
      const anaController = await h.connect(ana.credential);
      const biaController = await h.connect(bia.credential);

      const messageId = anaController.send('controller.leave', {});
      expect((await anaController.next('command.ack')).payload.correlationId).toBe(messageId);
      expect((await anaController.closed).code).toBe(CLOSE_CODES.LEFT);
      for (const viewer of [display, admin]) {
        const left = await viewer.next(
          'room.participant.left',
          (m) => m.payload.participant.participantId === ana.participantId,
        );
        expect(left.payload.participant.presence).toBe('LEFT');
      }
      await expect.poll(() => h.participantStatus(ana.participantId)).toBeUndefined();

      // Row and credential deleted (ADR-0012): it does not come back even in a new LiveRoom.
      const again = await h.authenticate(ana.credential);
      expect((await again.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
      // Room with 2 slots: Ana's exit opens space for Caio.
      await h.join(room.publicCode, 'Caio');
      // Another Controller does not see Ana's presence (ADR-0009).
      expect(JSON.stringify(biaController.received)).not.toContain(ana.participantId);
    });

    it('connection closing: Display and Admin receive disconnected', async () => {
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      const controller = await h.connect(ana.credential);
      controller.socket.close();

      for (const viewer of [display, admin]) {
        const event = await viewer.next('room.participant.disconnected');
        expect(event.payload.participant).toMatchObject({
          participantId: ana.participantId,
          presence: 'DISCONNECTED',
        });
      }
      // The drop is recorded: the participant stays in the tolerance window.
      expect(await h.participantStatus(ana.participantId)).toBe('DISCONNECTED');
    });

    it('heartbeat without pong: Display and Admin receive disconnected', async () => {
      await h.stop();
      await h.start({ heartbeatIntervalMs: 40, heartbeatTimeoutMs: 100 });
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      const silent = await h.connect(ana.credential, { autoPong: false });

      await silent.closed;
      for (const viewer of [display, admin]) {
        const event = await viewer.next('room.participant.disconnected');
        expect(event.payload.participant.participantId).toBe(ana.participantId);
      }
    });
  });

  describe('ADR-0011 — the room locale reaches every client from the server', () => {
    it.each(['pt-BR', 'en-GB'] as const)(
      'a %s room: join response and the snapshot of Admin, Display and Controller carry it',
      async (locale) => {
        // TypeShot plays only in pt-BR: a fixture in both locales lets the same flow run in each of them.
        await h.stop();
        await h.start({
          experiences: createExperienceRegistry([typeshotExperience, defineSampleExperience()]),
        });
        const cookie = await h.administrator();
        const room = await h.openRoom(cookie, { locale, experienceKey: 'vuoo.sample' });
        expect(room.locale).toBe(locale);
        const display = await h.connect(room.displayCredential);
        const admin = await h.connect(await h.adminCredential(cookie, room.roomId));
        const ana = await h.join(room.publicCode, 'Ana');
        // The Controller can render in the room language before its first snapshot.
        expect(ana.locale).toBe(locale);
        const controller = await h.connect(ana.credential);

        for (const client of [display, admin, controller]) {
          // `connect` already waited for the first snapshot.
          expect(client.first('room.snapshot').payload.room.locale).toBe(locale);
        }
        // A later snapshot request (e.g. after a sequence gap) repeats it.
        controller.send('room.snapshot.request', {});
        expect((await controller.next('room.snapshot')).payload.room.locale).toBe(locale);
      },
    );
  });

  describe('snapshot per client type with real data (QA-X07)', () => {
    it('Admin receives control of the session; Display does not; Controller only itself', async () => {
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      const bia = await h.join(room.publicCode, 'Bia');
      const anaController = await h.connect(ana.credential);
      await h.connect(bia.credential);
      await admin.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Bia');

      admin.send('room.snapshot.request', {});
      const adminSnapshot = await admin.next('room.snapshot');
      expect(Object.keys(adminSnapshot.payload).sort()).toEqual([
        'control',
        'experience',
        'participants',
        'room',
        'viewer',
      ]);
      expect(adminSnapshot.payload.viewer).toEqual({ participantId: null, isHost: true });
      expect(adminSnapshot.payload.room).toEqual({
        status: 'OPEN',
        locale: 'pt-BR',
        name: 'Test room',
        maxParticipants: 2,
        publicCode: expect.stringMatching(/^[A-Z0-9]{6}$/) as unknown,
      });
      expect(adminSnapshot.payload.control).toEqual({
        roomId: room.roomId,
        roomSessionId: room.sessionId,
        sessionSequenceNumber: room.sessionSequenceNumber,
        publicCode: room.publicCode,
        maxParticipants: 2,
        connectedCount: 2,
      });

      display.send('room.snapshot.request', {});
      const displaySnapshot = await display.next('room.snapshot');
      expect(Object.keys(displaySnapshot.payload).sort()).toEqual([
        'experience',
        'participants',
        'room',
      ]);
      expect(displaySnapshot.payload.participants).toHaveLength(2);

      anaController.send('room.snapshot.request', {});
      const controllerSnapshot = await anaController.next('room.snapshot');
      expect(Object.keys(controllerSnapshot.payload).sort()).toEqual([
        'experience',
        'room',
        'self',
        'viewer',
      ]);
      expect(controllerSnapshot.payload.viewer).toEqual({
        participantId: ana.participantId,
        isHost: false,
      });
      expect(controllerSnapshot.payload.self?.participantId).toBe(ana.participantId);
      expect(JSON.stringify(anaController.received)).not.toContain(bia.participantId);
      expect(JSON.stringify(anaController.received)).not.toContain(room.publicCode);
      expect(JSON.stringify(display.received)).not.toContain(room.roomId);
    });
  });

  describe('tolerance window and expiry', () => {
    const WINDOW_MS = 400;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    beforeEach(async () => {
      await h.stop();
      await h.start({ resumeWindowMs: WINDOW_MS });
    });

    it('within the window: records DISCONNECTED and the return is the same participant, CONNECTED again', async () => {
      const { room, display } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      const first = await h.connect(ana.credential);
      first.socket.close();
      await display.next('room.participant.disconnected');
      expect(await h.participantStatus(ana.participantId)).toBe('DISCONNECTED');

      const again = await h.authenticate(ana.credential);
      const accepted = await again.next('connection.accepted');
      expect(accepted.payload).toMatchObject({
        resumed: true,
        participant: { participantId: ana.participantId },
      });
      await display.next('room.participant.reconnected');
      expect(await h.participantStatus(ana.participantId)).toBe('CONNECTED');
    });

    it('expired window: participant deleted, slot freed and reconnection refused', async () => {
      const { room, display, admin } = await roomWithViewers();
      const ana = await h.join(room.publicCode, 'Ana');
      await h.join(room.publicCode, 'Bia');
      const controller = await h.connect(ana.credential);
      controller.socket.close();

      for (const viewer of [display, admin]) {
        const expired = await viewer.next('room.participant.expired');
        expect(expired.payload.participant).toMatchObject({
          participantId: ana.participantId,
          presence: 'EXPIRED',
        });
      }
      await expect.poll(() => h.participantStatus(ana.participantId)).toBeUndefined();
      // Room with 2 slots with Bia still inside: Ana's slot came back.
      await h.join(room.publicCode, 'Caio');

      const again = await h.authenticate(ana.credential);
      expect((await again.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');

      // With the LiveRoom out of memory, the database (credential deleted) refuses in the same way.
      display.socket.close();
      admin.socket.close();
      await expect.poll(() => h.server.gateway.roomCount).toBe(0);
      const late = await h.authenticate(ana.credential);
      expect((await late.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
    });

    it('server restarted during the window: the return is a return of the same participant, with snapshot', async () => {
      const cookie = await h.administrator();
      const room = await h.openRoom(cookie);
      const ana = await h.join(room.publicCode, 'Ana');
      await h.connect(ana.credential);

      // New gateway with the same stores: the LiveRoom is recreated and does not know Ana.
      await h.restartWith(h.assembled.resolver, { resumeWindowMs: WINDOW_MS });
      expect(await h.participantStatus(ana.participantId)).toBe('DISCONNECTED');
      const display = await h.connect(room.displayCredential);

      const again = await h.authenticate(ana.credential);
      const accepted = await again.next('connection.accepted');
      expect(accepted.payload).toMatchObject({
        resumed: true,
        participant: { participantId: ana.participantId, nickname: 'Ana' },
      });
      const snapshot = await again.next('room.snapshot');
      expect(snapshot.payload.self).toMatchObject({
        participantId: ana.participantId,
        presence: 'CONNECTED',
      });
      const back = await display.next('room.participant.reconnected');
      expect(back.payload.participant.participantId).toBe(ana.participantId);
      expect(display.types()).not.toContain('room.participant.joined');
      await expect.poll(() => h.participantStatus(ana.participantId)).toBe('CONNECTED');
    });

    it('server restarted during the window: after the deadline, refused and without taking a slot', async () => {
      const cookie = await h.administrator();
      const room = await h.openRoom(cookie, { maxParticipants: 1 });
      const ana = await h.join(room.publicCode, 'Ana');
      await h.connect(ana.credential);

      // New gateway with the same stores: there is no LiveRoom nor scheduled deadline for Ana.
      await h.restartWith(h.assembled.resolver, { resumeWindowMs: WINDOW_MS });
      expect(await h.participantStatus(ana.participantId)).toBe('DISCONNECTED');
      await wait(WINDOW_MS + 50);

      const again = await h.authenticate(ana.credential);
      expect((await again.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
      await h.join(room.publicCode, 'Bia');
    });
  });
});

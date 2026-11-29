import { typeshotPrivateStateSchema, typeshotPublicStateSchema } from '@vuoo/typeshot';
import { expect, it } from 'vitest';

import { describeWithBackends } from './integration-support.js';

// Admin lifecycle of TypeShot, with real HTTP and WebSocket (ADR-0008): the instance is born
// when the administrator starts the experience, the screens receive the `experience.*` notices, and game
// commands only pass while the instance is running. The same suite runs in memory and in PostgreSQL.

describeWithBackends('Admin experience lifecycle', (h) => {
  const {
    adminPost,
    administrator,
    connect,
    adminCredential,
    fullRoom,
    openRoom,
    join,
    pairDisplay,
  } = h;

  const lifecycle = (roomId: string, action: string, cookie: string) =>
    adminPost(cookie, `/${roomId}/experience/${action}`);

  it('an open room is a running game: opening starts a late-join experience by itself (ADR-0008)', async () => {
    await h.stop();
    await h.start({ autoStartExperience: true });
    const cookie = await administrator();
    const room = await openRoom(cookie);
    // Nothing was started by hand, and no big screen is connected yet.
    const display = await connect(room.displayCredential);
    await expect
      .poll(
        async () => (await lifecycle(room.roomId, 'start', cookie)).json<{ code?: string }>().code,
      )
      .toBe('INVALID_STATE_TRANSITION');
    display.send('room.snapshot.request', {});
    const snapshot = await display.next('room.snapshot');
    expect(snapshot.payload.experience).toMatchObject({ key: 'vuoo.typeshot', status: 'RUNNING' });
  });

  it('after a server restart, the open rooms get their game back (ADR-0008)', async () => {
    // Opened while the automatic start is off: the room is open and its game is not in memory.
    const cookie = await administrator();
    const room = await openRoom(cookie);
    const display = await connect(room.displayCredential);
    expect(display.first('room.snapshot').payload.experience).toBeNull();

    expect(await h.assembled.resumeOpenRooms()).toBeGreaterThanOrEqual(1);
    const started = await display.next('experience.started');
    expect(started.payload).toEqual({ key: 'vuoo.typeshot', status: 'RUNNING' });
  });

  it('before starting, the screens wait and the commands receive EXPERIENCE_NOT_READY', async () => {
    const { display, controller, admin } = await fullRoom();
    expect(display.first('room.snapshot').payload.experience).toBeNull();

    const play = controller.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    const refused = await controller.next(
      'protocol.error',
      (m) => m.payload.correlationId === play,
    );
    expect(refused.payload.code).toBe('EXPERIENCE_NOT_READY');
    const reset = admin.send('host.command', { command: 'typeshot.round.reset', data: {} });
    const adminRefused = await admin.next(
      'protocol.error',
      (m) => m.payload.correlationId === reset,
    );
    expect(adminRefused.payload.code).toBe('EXPERIENCE_NOT_READY');
  });

  it('starting loads the instance, notifies all screens and enables the commands; stopping ends it', async () => {
    const { cookie, room, ana, display, controller, admin } = await fullRoom();

    const started = await lifecycle(room.roomId, 'start', cookie);
    expect(started.statusCode).toBe(200);
    expect(started.json()).toEqual({ experience: { key: 'vuoo.typeshot', status: 'RUNNING' } });

    for (const [name, client] of [
      ['display', display],
      ['controller', controller],
      ['admin', admin],
    ] as const) {
      const ready = await client.next('experience.ready');
      expect(ready.payload, name).toEqual({ key: 'vuoo.typeshot', status: 'READY' });
      const running = await client.next('experience.started');
      expect(running.payload, name).toEqual({ key: 'vuoo.typeshot', status: 'RUNNING' });
      expect(running.sequence, name).toBeGreaterThan(ready.sequence);
    }
    // START published the first round's ranking and the private state of the participant already in the room.
    const ranking = display.first('experience.state.updated');
    expect(typeshotPublicStateSchema.parse(ranking.payload.state)).toMatchObject({
      roundNumber: 1,
      ranking: [{ id: ana.participantId, nick: 'Ana', st: 'idle', score: 0 }],
    });
    const own = controller.first('experience.participant_state.updated');
    expect(typeshotPrivateStateSchema.parse(own.payload.state)).toMatchObject({
      roundNumber: 1,
      round: null,
    });

    const play = controller.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    await controller.next('command.ack', (m) => m.payload.correlationId === play);

    const stopped = await lifecycle(room.roomId, 'stop', cookie);
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json()).toEqual({ experience: { key: 'vuoo.typeshot', status: 'STOPPED' } });
    for (const client of [display, controller, admin]) {
      expect((await client.next('experience.stopped')).payload).toEqual({
        key: 'vuoo.typeshot',
        status: 'STOPPED',
      });
    }
    const late = controller.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    const refused = await controller.next(
      'protocol.error',
      (m) => m.payload.correlationId === late,
    );
    expect(refused.payload.code).toBe('EXPERIENCE_NOT_READY');

    // Repeating is harmless and does not notify again; restarting in the same session is not possible.
    const again = await lifecycle(room.roomId, 'stop', cookie);
    expect(again.statusCode).toBe(200);
    const restart = await lifecycle(room.roomId, 'start', cookie);
    expect(restart.statusCode).toBe(409);
    expect(restart.json()).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect(display.types().filter((type) => type === 'experience.stopped')).toHaveLength(1);
  });

  it('whoever connects later receives the running experience in the snapshot', async () => {
    const { cookie, room } = await fullRoom();
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    const late = await connect(room.displayCredential);
    expect(late.first('room.snapshot').payload.experience).toMatchObject({
      key: 'vuoo.typeshot',
      status: 'RUNNING',
    });
  });

  it('a participant who joined before the experience existed already plays on connecting', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    const ana = await join(room.publicCode, 'Ana');
    // TypeShot needs the big screen to start (ADR-0008); Bia is connected and playing already.
    await connect(room.displayCredential);
    await connect((await join(room.publicCode, 'Bia')).credential);
    // Ana has not even connected when the host starts: she enters as a new participant later.
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    const controller = await connect(ana.credential);
    expect(controller.first('room.snapshot').payload.experience).toMatchObject({
      status: 'RUNNING',
    });
    const play = controller.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    await controller.next('command.ack', (m) => m.payload.correlationId === play);
    // The server drew her round: the private state now carries it.
    await expect
      .poll(() =>
        controller.received.some(
          (m) =>
            m.type === 'experience.participant_state.updated' &&
            typeshotPrivateStateSchema.parse(m.payload.state).round?.finished === false,
        ),
      )
      .toBe(true);
  });

  it('the owner who joins as a player plays and hosts over one connection; other players cannot host (ADR-0008)', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    const display = await connect(room.displayCredential);
    const owner = await connect((await join(room.publicCode, 'Owner', cookie)).credential);
    const guest = await connect((await join(room.publicCode, 'Guest')).credential);
    expect(owner.first('room.snapshot').payload.viewer).toMatchObject({ isHost: true });
    expect(guest.first('room.snapshot').payload.viewer).toMatchObject({ isHost: false });
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);

    const reset = owner.send('controller.command', { command: 'typeshot.round.reset', data: {} });
    await owner.next('command.ack', (m) => m.payload.correlationId === reset);
    const announced = await display.next('experience.event');
    expect(announced.payload.event).toMatchObject({
      type: 'typeshot.round.reset',
      payload: { roundNumber: 2 },
    });
    const play = owner.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    await owner.next('command.ack', (m) => m.payload.correlationId === play);

    const intrusion = guest.send('controller.command', {
      command: 'typeshot.round.reset',
      data: {},
    });
    const refused = await guest.next(
      'protocol.error',
      (m) => m.payload.correlationId === intrusion,
    );
    expect(refused.payload.code).toBe('FORBIDDEN');
  });

  it('a start by hand waits for the required Display (ADR-0008)', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    await connect((await join(room.publicCode, 'Ana')).credential);
    const withoutDisplay = await lifecycle(room.roomId, 'start', cookie);
    expect(withoutDisplay.statusCode).toBe(409);
    expect(withoutDisplay.json()).toMatchObject({ code: 'DISPLAY_NOT_CONNECTED' });

    // A Display that connected once counts for the session, even after it drops.
    const display = await connect(room.displayCredential);
    display.socket.close();
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
  });

  it('a game starts with nobody in the room yet (ADR-0004, ADR-0008)', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    await connect(room.displayCredential);
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
  });

  it('TypeShot does not declare pause: pausing and resuming are invalid transitions, without notices', async () => {
    const { cookie, room, display } = await fullRoom();
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    await display.next('experience.started');
    for (const action of ['pause', 'resume']) {
      const response = await lifecycle(room.roomId, action, cookie);
      expect(response.statusCode, action).toBe(409);
      expect(response.json(), action).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    }
    expect(display.types()).not.toContain('experience.paused');
    expect(display.types()).not.toContain('experience.resumed');
  });

  it('stopping without an instance and starting twice are invalid transitions', async () => {
    const { cookie, room } = await fullRoom();
    const early = await lifecycle(room.roomId, 'stop', cookie);
    expect(early.statusCode).toBe(409);
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    const twice = await lifecycle(room.roomId, 'start', cookie);
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('only the owner controls the experience, and only with the room open', async () => {
    const { cookie, room } = await fullRoom();
    const stranger = await administrator();
    const foreign = await lifecycle(room.roomId, 'start', stranger);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    expect((await lifecycle('nao-e-um-id', 'start', cookie)).statusCode).toBe(404);

    expect((await adminPost(cookie, `/${room.roomId}/close`)).statusCode).toBe(200);
    const closed = await lifecycle(room.roomId, 'start', cookie);
    expect(closed.statusCode).toBe(409);
    expect(closed.json()).toMatchObject({ code: 'ROOM_NOT_OPEN' });
  });

  it('restarting the room discards the instance: the new session starts without experience and can start', async () => {
    const { cookie, room, display } = await fullRoom();
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    const restarted = await adminPost(cookie, `/${room.roomId}/restart`);
    expect(restarted.statusCode).toBe(200);
    await display.next('room.closed');

    expect(restarted.json()).not.toHaveProperty('display');
    const screen = await connect(await pairDisplay(cookie, room.roomId));
    expect(screen.first('room.snapshot').payload.experience).toBeNull();
    const admin = await connect(await adminCredential(cookie, room.roomId));
    // The new session needs its own player: the Display connected again with the new credential (ADR-0008).
    await connect((await join(room.publicCode, 'Caio')).credential);
    expect((await lifecycle(room.roomId, 'start', cookie)).statusCode).toBe(200);
    expect((await admin.next('experience.started')).payload.status).toBe('RUNNING');
    expect((await screen.next('experience.started')).payload.status).toBe('RUNNING');
  });
});

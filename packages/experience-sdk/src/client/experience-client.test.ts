import { PROTOCOL_VERSION, type ServerMessage } from '@vuoo/contracts';
import { createPlatformTranslator } from '@vuoo/i18n';
import { describe, expect, it, vi } from 'vitest';

import {
  createExperienceClient,
  type ExperienceClientMessageType,
  type ExperienceClientRole,
} from './index.js';

// Experience client of the web apps and the `mount` context (docs/experience-sdk.md §10.1, ADR-0009).

const SESSION = '0b6b2f4e-5c1d-4a8e-9f3a-2d7c6b5a4e31';
const ANA = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
const BIA = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
let counter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

function server(type: string, payload: object): ServerMessage {
  return {
    protocolVersion: PROTOCOL_VERSION,
    messageId: uuid(),
    serverTime: new Date().toISOString(),
    roomSessionId: SESSION,
    sequence: ++counter,
    type,
    payload,
  } as ServerMessage;
}

function connection(type: string, payload: object): ServerMessage {
  return {
    protocolVersion: PROTOCOL_VERSION,
    messageId: uuid(),
    serverTime: new Date().toISOString(),
    type,
    payload,
  } as ServerMessage;
}

const participant = (participantId: string, nickname: string, presence = 'CONNECTED') => ({
  participantId,
  nickname,
  presence,
});

function snapshot(
  role: ExperienceClientRole,
  experience: object | null = {
    key: 'vuoo.sample',
    status: 'RUNNING',
    stateVersion: 4,
    state: { rolls: 1 },
    configuration: { stakePerDie: 40 },
    ...(role === 'controller' ? { privateState: { balance: 200 } } : {}),
  },
) {
  return server('room.snapshot', {
    room: { status: 'OPEN' },
    ...(role === 'controller'
      ? { self: participant(ANA, 'Ana') }
      : { participants: [participant(ANA, 'Ana'), participant(BIA, 'Bia')] }),
    ...(role === 'host' ? { viewer: { participantId: null, isHost: true } } : {}),
    ...(role === 'controller' ? { viewer: { participantId: ANA, isHost: false } } : {}),
    experience,
  });
}

function setup(role: ExperienceClientRole, connected = true) {
  const sent: { type: ExperienceClientMessageType; payload: unknown; messageId: string }[] = [];
  let online = connected;
  const client = createExperienceClient({
    role,
    send: (type, payload) => {
      if (!online) return null;
      const messageId = uuid();
      sent.push({ type, payload, messageId });
      return messageId;
    },
  });
  if (connected) {
    client.receive(
      connection('connection.accepted', {
        clientType: role.toUpperCase(),
        resumed: false,
        ...(role === 'controller' ? { participant: { participantId: ANA, nickname: 'Ana' } } : {}),
      }),
    );
  }
  return {
    client,
    sent,
    goOffline: () => {
      online = false;
      client.setConnection('reconnecting');
    },
  };
}

describe('experience client: snapshot', () => {
  it('no experience loaded: NOT_STARTED and no context to mount', () => {
    const { client } = setup('display');
    client.receive(snapshot('display', null));
    expect(client.experienceKey).toBeNull();
    expect(client.getSnapshot()).toMatchObject({
      instanceStatus: 'NOT_STARTED',
      connection: 'connected',
      publicState: null,
    });
    expect(client.createUiSession()).toBeNull();
  });

  it('Display: public state, participants and configuration; never privateState', () => {
    const { client } = setup('display');
    client.receive(snapshot('display'));
    const session = client.createUiSession();
    expect(session?.context).toMatchObject({
      role: 'display',
      experienceKey: 'vuoo.sample',
      configuration: { stakePerDie: 40 },
    });
    expect(session?.context.me).toBeUndefined();
    expect(session?.context.getSnapshot()).toEqual({
      instanceStatus: 'RUNNING',
      connection: 'connected',
      participants: [participant(ANA, 'Ana'), participant(BIA, 'Bia')],
      publicState: { rolls: 1 },
      privateState: null,
    });
  });

  it('Controller: only its own participant, its own private state and `me`', () => {
    const { client } = setup('controller');
    client.receive(snapshot('controller'));
    const context = client.createUiSession()?.context;
    expect(context?.me).toEqual({ participantId: ANA, nickname: 'Ana' });
    expect(context?.getSnapshot()).toMatchObject({
      participants: [participant(ANA, 'Ana')],
      privateState: { balance: 200 },
    });
  });

  it('viewer comes from the snapshot: player, host without a seat, owner playing, Display (ADR-0008)', () => {
    const player = setup('controller');
    player.client.receive(snapshot('controller'));
    expect(player.client.createUiSession()?.context).toMatchObject({
      role: 'controller',
      viewer: { participantId: ANA, isHost: false },
    });

    const host = setup('host');
    host.client.receive(snapshot('host'));
    const hostContext = host.client.createUiSession()?.context;
    expect(hostContext).toMatchObject({
      role: 'controller',
      viewer: { participantId: null, isHost: true },
    });
    expect(hostContext?.me).toBeUndefined();
    expect(hostContext?.getSnapshot()).toMatchObject({ privateState: null });

    const owner = setup('controller');
    const ownerSnapshot = snapshot('controller') as { payload: object };
    owner.client.receive({
      ...ownerSnapshot,
      payload: { ...ownerSnapshot.payload, viewer: { participantId: ANA, isHost: true } },
    } as ServerMessage);
    expect(owner.client.createUiSession()?.context.viewer).toEqual({
      participantId: ANA,
      isHost: true,
    });

    const display = setup('display');
    const displaySnapshot = snapshot('display') as { payload: object };
    display.client.receive({
      ...displaySnapshot,
      payload: { ...displaySnapshot.payload, viewer: { participantId: ANA, isHost: true } },
    } as ServerMessage);
    expect(display.client.createUiSession()?.context.viewer).toEqual({
      participantId: null,
      isHost: false,
    });
  });

  it('each change creates a new snapshot and notifies the subscribers', () => {
    const { client } = setup('display');
    client.receive(snapshot('display'));
    const before = client.getSnapshot();
    const listener = vi.fn();
    client.subscribe(listener);
    client.receive(server('experience.paused', { key: 'vuoo.sample', status: 'PAUSED' }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot()).not.toBe(before);
    expect(client.getSnapshot().instanceStatus).toBe('PAUSED');
    expect(before.instanceStatus).toBe('RUNNING');
  });
});

describe('experience client: updates', () => {
  it('public and private state discard a version lower than or equal to the one already applied (docs/realtime-protocol.md §8)', () => {
    const { client } = setup('controller');
    client.receive(snapshot('controller'));
    client.receive(
      server('experience.state.updated', { key: 'vuoo.sample', stateVersion: 4, state: 'velho' }),
    );
    client.receive(
      server('experience.participant_state.updated', {
        key: 'vuoo.sample',
        stateVersion: 3,
        state: 'velho',
      }),
    );
    expect(client.getSnapshot()).toMatchObject({
      publicState: { rolls: 1 },
      privateState: { balance: 200 },
    });
    client.receive(
      server('experience.participant_state.updated', {
        key: 'vuoo.sample',
        stateVersion: 5,
        state: { balance: 160 },
      }),
    );
    client.receive(
      server('experience.state.updated', {
        key: 'vuoo.sample',
        stateVersion: 6,
        state: { rolls: 2 },
      }),
    );
    expect(client.getSnapshot()).toMatchObject({
      publicState: { rolls: 2 },
      privateState: { balance: 160 },
    });
  });

  it('Display ignores private state; messages from another experience are ignored', () => {
    const { client } = setup('display');
    client.receive(snapshot('display'));
    client.receive(
      server('experience.participant_state.updated', {
        key: 'vuoo.sample',
        stateVersion: 9,
        state: { balance: 1 },
      }),
    );
    client.receive(
      server('experience.state.updated', { key: 'vuoo.outra', stateVersion: 9, state: 'x' }),
    );
    expect(client.getSnapshot()).toMatchObject({ privateState: null, publicState: { rolls: 1 } });
  });

  it('participant presence follows the room events', () => {
    const { client } = setup('host');
    client.receive(snapshot('host'));
    const carla = 'c0c0c0c0-0000-4000-8000-000000000001';
    client.receive(server('room.participant.joined', { participant: participant(carla, 'Carla') }));
    client.receive(
      server('room.participant.disconnected', {
        participant: participant(ANA, 'Ana', 'DISCONNECTED'),
      }),
    );
    client.receive(
      server('room.participant.left', { participant: participant(BIA, 'Bia', 'LEFT') }),
    );
    expect(client.getSnapshot().participants).toEqual([
      participant(ANA, 'Ana', 'DISCONNECTED'),
      participant(carla, 'Carla'),
    ]);
  });

  it('events reach only the listeners of the mounted experience, with `sequence`', () => {
    const { client } = setup('display');
    client.receive(snapshot('display'));
    const session = client.createUiSession();
    const events: unknown[] = [];
    session?.context.onEvent((event) => events.push(event));
    const eventId = uuid();
    const message = server('experience.event', {
      key: 'vuoo.sample',
      event: { type: 'sample.move.made', eventId, payload: { faces: [3, 6] } },
    });
    client.receive(message);
    client.receive(
      server('experience.event', {
        key: 'vuoo.outra',
        event: { type: 'outra.x', eventId: uuid(), payload: {} },
      }),
    );
    expect(events).toEqual([
      {
        type: 'sample.move.made',
        eventId,
        payload: { faces: [3, 6] },
        sequence: (message as { sequence: number }).sequence,
      },
    ]);
  });

  it('lifecycle notice of a new experience requests a snapshot (configuration and state)', () => {
    const { client, sent } = setup('display');
    client.receive(snapshot('display', null));
    client.receive(server('experience.loaded', { key: 'vuoo.sample', status: 'LOADED' }));
    expect(sent.map((m) => m.type)).toEqual(['room.snapshot.request']);
    expect(client.experienceKey).toBeNull();
  });
});

describe('experience client: sendCommand', () => {
  it('Controller sends controller.command and receives the server ACK', async () => {
    const { client, sent } = setup('controller');
    client.receive(snapshot('controller'));
    const context = client.createUiSession()?.context;
    const result = context?.sendCommand('sample.move.make', { die: 'A' });
    expect(sent).toEqual([
      {
        type: 'controller.command',
        payload: { command: 'sample.move.make', data: { die: 'A' } },
        messageId: sent[0]?.messageId,
      },
    ]);
    client.receive(
      connection('command.ack', { correlationId: sent[0]?.messageId, status: 'accepted' }),
    );
    await expect(result).resolves.toEqual({ ok: true });
  });

  it('a host without a seat sends host.command; the server error comes back with code and retryable', async () => {
    const { client, sent } = setup('host');
    client.receive(snapshot('host'));
    const result = client.createUiSession()?.context.sendCommand('sample.round.restart', {});
    expect(sent[0]?.type).toBe('host.command');
    client.receive(
      connection('protocol.error', {
        correlationId: sent[0]?.messageId,
        code: 'EXPERIENCE_NOT_READY',
        message: 'The experience is not ready',
        retryable: true,
      }),
    );
    await expect(result).resolves.toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
      message: 'The experience is not ready',
      retryable: true,
    });
  });

  it('Display sends no commands; a name or payload outside the format does not leave the client either', async () => {
    const display = setup('display');
    display.client.receive(snapshot('display'));
    await expect(
      display.client.createUiSession()?.context.sendCommand('sample.move.make', {}),
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(display.sent).toEqual([]);

    const controller = setup('controller');
    controller.client.receive(snapshot('controller'));
    const context = controller.client.createUiSession()?.context;
    await expect(context?.sendCommand('Without.Namespace', {})).resolves.toMatchObject({
      code: 'INVALID_EXPERIENCE_COMMAND',
    });
    await expect(context?.sendCommand('sample.move.make', [1])).resolves.toMatchObject({
      code: 'INVALID_EXPERIENCE_COMMAND',
    });
    expect(controller.sent).toEqual([]);
  });

  it('no connection: NOT_CONNECTED; drop before the reply: CONNECTION_LOST', async () => {
    const { client, goOffline } = setup('controller');
    client.receive(snapshot('controller'));
    const context = client.createUiSession()?.context;
    const pending = context?.sendCommand('sample.move.make', {});
    goOffline();
    await expect(pending).resolves.toMatchObject({ code: 'CONNECTION_LOST', retryable: true });
    expect(client.getSnapshot().connection).toBe('reconnecting');
    await expect(context?.sendCommand('sample.move.make', {})).resolves.toMatchObject({
      code: 'NOT_CONNECTED',
    });
  });

  it('closing the session releases the listeners the interface left behind and refuses new sends', async () => {
    const { client, sent } = setup('controller');
    client.receive(snapshot('controller'));
    const session = client.createUiSession();
    const listener = vi.fn();
    const onEvent = vi.fn();
    session?.context.subscribe(listener);
    session?.context.onEvent(onEvent);
    session?.close();
    client.receive(server('experience.paused', { key: 'vuoo.sample', status: 'PAUSED' }));
    client.receive(
      server('experience.event', {
        key: 'vuoo.sample',
        event: { type: 'sample.move.made', eventId: uuid(), payload: {} },
      }),
    );
    expect(listener).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
    await expect(session?.context.sendCommand('sample.move.make', {})).resolves.toMatchObject({
      ok: false,
    });
    expect(sent).toEqual([]);
  });
});

describe('experience client: room locale and translator (ADR-0011, SDK 1.1)', () => {
  function withLocale(message: ServerMessage, locale: string): ServerMessage {
    const { payload } = message as { payload: { room: object } };
    return {
      ...message,
      payload: { ...payload, room: { ...payload.room, locale } },
    } as ServerMessage;
  }

  it('starts from the locale option, then follows the snapshot, and falls back to en-GB', () => {
    const send = () => null;
    expect(createExperienceClient({ role: 'display', send }).locale).toBe('en-GB');

    const client = createExperienceClient({ role: 'controller', send, locale: 'pt-BR' });
    expect(client.locale).toBe('pt-BR');
    client.receive(snapshot('controller'));
    expect(client.locale).toBe('pt-BR');
    client.receive(withLocale(snapshot('controller'), 'en-GB'));
    expect(client.locale).toBe('en-GB');
  });

  it('the mount context carries the room locale and a translator for it', () => {
    const { client } = setup('display');
    client.receive(withLocale(snapshot('display'), 'pt-BR'));
    const context = client.createUiSession()?.context;
    expect(context?.locale).toBe('pt-BR');
    expect(context?.t.locale).toBe('pt-BR');
    // Platform namespaces are available even before the experience catalogs arrive.
    // Same text the platform catalog gives for the room locale, and not the en-GB one.
    const expected = createPlatformTranslator('pt-BR', ['common']);
    const reference = createPlatformTranslator('en-GB', ['common']);
    expect(context?.t('common.action.retry')).toBe(expected('common.action.retry'));
    expect(context?.t('common.action.retry')).not.toBe(reference('common.action.retry'));
    expect(context?.t('common.participants.count', { count: 2 })).toBe(
      expected('common.participants.count', { count: 2 }),
    );
  });

  it('merges the experience catalogs into the same translator function', () => {
    const { client } = setup('controller');
    client.receive(withLocale(snapshot('controller'), 'pt-BR'));
    const session = client.createUiSession();
    if (!session) throw new Error('no session');
    const { t } = session.context;
    expect(t('probe.title')).toBe('probe.title');

    session.useCatalogs({
      'en-GB': {
        'probe.title': 'Probe',
        'probe.rolls': { one: '{count} roll', other: '{count} rolls' },
      },
      'pt-BR': {
        'probe.title': 'Probe [pt-BR]',
        'probe.rolls': { one: '{count} roll [pt-BR]', other: '{count} rolls [pt-BR]' },
      },
    });
    expect(t('probe.title')).toBe('Probe [pt-BR]');
    expect(t('probe.rolls', { count: 1 })).toBe('1 roll [pt-BR]');
    expect(t('probe.rolls', { count: 3 })).toBe('3 rolls [pt-BR]');
    expect(t('common.action.close')).toBe(
      createPlatformTranslator('pt-BR', ['common'])('common.action.close'),
    );
    expect(t.has('probe.title')).toBe(true);
  });

  it('falls back to the en-GB catalog for a key missing in the room locale', () => {
    const { client } = setup('display');
    client.receive(withLocale(snapshot('display'), 'pt-BR'));
    const session = client.createUiSession();
    if (!session) throw new Error('no session');
    session.useCatalogs({
      'en-GB': { 'probe.only': 'Only in English' },
      'pt-BR': {},
    });
    expect(session.context.t('probe.only')).toBe('Only in English');
  });
});

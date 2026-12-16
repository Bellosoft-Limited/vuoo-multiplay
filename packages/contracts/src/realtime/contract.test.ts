import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SDK_VERSION, isSupportedSdkVersion } from '../sdk.js';
import {
  CLIENT_MESSAGE_TYPES,
  SERVER_MESSAGE_TYPES,
  correlationIdOf,
  parseClientMessage,
  parseServerMessage,
} from './parse.js';

// Contract tests driven by the valid/ and invalid/ fixtures (docs/testing.md §6.1, docs/stack.md §5).
const fixturesRoot = fileURLToPath(new URL('../../fixtures/realtime', import.meta.url));

function load(side: 'client' | 'server', kind: 'valid' | 'invalid'): [string, unknown][] {
  const dir = join(fixturesRoot, side, kind);
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file, JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown]);
}

interface InvalidFixture {
  expectedCode: string;
  message: unknown;
}

describe('client → server messages', () => {
  it.each(load('client', 'valid'))('accepts %s', (_, message) => {
    expect(parseClientMessage(message)).toMatchObject({ ok: true });
  });

  it.each(load('client', 'invalid'))('rejects %s with the expected code', (_, fixture) => {
    const { expectedCode, message } = fixture as InvalidFixture;
    expect(parseClientMessage(message)).toMatchObject({ ok: false, code: expectedCode });
  });

  it('correlates the error to the messageId when it is readable', () => {
    const result = parseClientMessage({
      protocolVersion: 1,
      messageId: '0195f3a2-7c1e-7b3a-9d4e-1a2b3c4d5e6f',
      type: 'room.delete',
      payload: {},
    });
    expect(result).toEqual({
      ok: false,
      code: 'INVALID_MESSAGE',
      correlationId: '0195f3a2-7c1e-7b3a-9d4e-1a2b3c4d5e6f',
    });
  });

  it('extracts only the readable messageId, without validating the rest (RATE_LIMITED correlation)', () => {
    const messageId = '0195f3a2-7c1e-7b3a-9d4e-1a2b3c4d5e6f';
    expect(correlationIdOf({ protocolVersion: 1, messageId, type: 'qualquer' })).toBe(messageId);
    expect(correlationIdOf({ protocolVersion: 1, messageId: 'nao-e-uuid' })).toBeNull();
    expect(correlationIdOf({ messageId })).toBeNull();
    expect(correlationIdOf('texto')).toBeNull();
  });
});

describe('server → client messages', () => {
  it.each(load('server', 'valid'))('accepts %s', (_, message) => {
    expect(parseServerMessage(message)).toMatchObject({ ok: true });
  });

  it.each(load('server', 'invalid'))('rejects %s', (_, fixture) => {
    const { expectedCode, message } = fixture as InvalidFixture;
    expect(parseServerMessage(message)).toMatchObject({ ok: false, code: expectedCode });
  });

  it('room.snapshot: control is optional and, when present, arrives intact (ADR-0002)', () => {
    const snapshots = load('server', 'valid').filter(
      ([, m]) => (m as { type: string }).type === 'room.snapshot',
    );
    const withControl = snapshots.flatMap(([file, m]) => {
      const parsed = parseServerMessage(m);
      if (!parsed.ok || parsed.message.type !== 'room.snapshot') throw new Error(file);
      return parsed.message.payload.control ? [parsed.message.payload.control] : [];
    });
    expect(snapshots.length).toBeGreaterThan(withControl.length);
    expect(withControl).toEqual([
      {
        roomId: '0195f3a2-0000-7000-8000-0000000000c1',
        roomSessionId: '0195f3a2-0000-7000-8000-000000000001',
        sessionSequenceNumber: 2,
        publicCode: 'ABC234',
        maxParticipants: 100,
        connectedCount: 1,
      },
    ]);
  });
});

describe('room locale in the snapshot (ADR-0011; docs/realtime-protocol.md §16)', () => {
  const snapshots = () =>
    load('server', 'valid').filter(([, m]) => (m as { type: string }).type === 'room.snapshot');

  it('every audience fixture carries the room locale', () => {
    expect(snapshots().length).toBe(3);
    for (const [file, message] of snapshots()) {
      const parsed = parseServerMessage(message);
      if (!parsed.ok || parsed.message.type !== 'room.snapshot') throw new Error(file);
      expect(parsed.message.payload.room.locale, file).toMatch(/^(en-GB|pt-BR)$/);
    }
  });

  it('the field is additive: a snapshot without it still parses, so the protocol version stays 1', () => {
    const [, message] = snapshots()[0] ?? [];
    const { room, ...rest } = (message as { payload: { room: { locale?: string } } }).payload;
    const roomWithoutLocale: object = { ...room, locale: undefined };
    const legacy = { ...(message as object), payload: { ...rest, room: roomWithoutLocale } };
    expect(parseServerMessage(legacy)).toMatchObject({ ok: true });
  });
});

describe('room.snapshot: viewer (ADR-0008)', () => {
  const viewerOf = (file: string) => {
    const parsed = parseServerMessage(
      (load('server', 'valid').find(([name]) => name === file) ?? [])[1],
    );
    if (!parsed.ok || parsed.message.type !== 'room.snapshot') throw new Error(file);
    return parsed.message.payload.viewer;
  };

  it('a Host without a seat has no participant; a Controller of the owner is a host participant', () => {
    expect(viewerOf('room-snapshot-host.json')).toEqual({ participantId: null, isHost: true });
    expect(viewerOf('room-snapshot-controller.json')).toEqual({
      participantId: '0195f3a2-0000-7000-8000-0000000000aa',
      isHost: true,
    });
  });

  it('is optional, so the Display snapshot has none', () => {
    expect(viewerOf('room-snapshot-display.json')).toBeUndefined();
  });
});

describe('catalogue', () => {
  it('exposes the protocol types without duplicates', () => {
    expect(new Set(CLIENT_MESSAGE_TYPES).size).toBe(CLIENT_MESSAGE_TYPES.length);
    expect(new Set(SERVER_MESSAGE_TYPES).size).toBe(SERVER_MESSAGE_TYPES.length);
    expect(CLIENT_MESSAGE_TYPES).toContain('connection.authenticate');
    expect(SERVER_MESSAGE_TYPES).toContain('room.snapshot');
  });

  it('every client type has a valid fixture', () => {
    const covered = load('client', 'valid').map(([, m]) => (m as { type: string }).type);
    expect(new Set(covered)).toEqual(new Set(CLIENT_MESSAGE_TYPES));
  });
});

describe('SDK version', () => {
  it.each([
    ['1.0', true],
    ['1.1', true],
    ['1.2', true],
    ['1.3', true],
    ['1.4', true],
    ['1.5', true],
    ['1.6', true],
    ['1.7', true],
    ['1.8', true],
    ['1.9', true],
    ['1.10', false],
    ['2.0', false],
    ['1', false],
    ['latest', false],
  ])('sdkVersion %s compatible with %s: %s', (declared, expected) => {
    expect(isSupportedSdkVersion(declared, SDK_VERSION)).toBe(expected);
  });
});

describe('room.snapshot: room identification', () => {
  it('Display and Host receive name and limit; the Controller keeps only the state', () => {
    const room = (file: string) => {
      const parsed = parseServerMessage(
        (load('server', 'valid').find(([name]) => name === file) ?? [])[1],
      );
      if (!parsed.ok || parsed.message.type !== 'room.snapshot') throw new Error(file);
      return parsed.message.payload.room;
    };
    expect(room('room-snapshot-display.json')).toEqual({
      status: 'OPEN',
      locale: 'pt-BR',
      name: 'North Stand',
      maxParticipants: 100,
    });
    expect(room('room-snapshot-controller.json')).toEqual({ status: 'OPEN', locale: 'pt-BR' });
  });
});

import { PROTOCOL_VERSION, type ServerMessage } from '@vuoo/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createSequenceGuard } from './sequence-guard.js';

// Room ordering rule shared by the apps (docs/realtime-protocol.md §11, ADR-0002).

const SESSION = '0b6b2f4e-5c1d-4a8e-9f3a-2d7c6b5a4e31';

function message(type: string, sequence?: number): ServerMessage {
  return {
    protocolVersion: PROTOCOL_VERSION,
    messageId: crypto.randomUUID(),
    serverTime: new Date().toISOString(),
    type,
    payload: {},
    ...(sequence === undefined ? {} : { roomSessionId: SESSION, sequence }),
  } as unknown as ServerMessage;
}

describe('createSequenceGuard', () => {
  it('applies messages without a sequence and those that advance after the snapshot', () => {
    const request = vi.fn(() => true);
    const guard = createSequenceGuard(request);
    expect(guard.accept(message('connection.accepted'))).toBe(true);
    expect(guard.accept(message('room.snapshot', 5))).toBe(true);
    expect(guard.accept(message('room.status.changed', 6))).toBe(true);
    expect(guard.accept(message('room.status.changed', 9))).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('discards a repeated or lower sequence and requests the snapshot only once', () => {
    const request = vi.fn(() => true);
    const guard = createSequenceGuard(request);
    guard.accept(message('room.snapshot', 5));
    expect(guard.accept(message('room.status.changed', 5))).toBe(false);
    expect(guard.accept(message('room.status.changed', 3))).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);

    // The new snapshot becomes the base and frees a new request.
    expect(guard.accept(message('room.snapshot', 10))).toBe(true);
    expect(guard.accept(message('room.status.changed', 8))).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('without a connection to request the snapshot, retries on the next message', () => {
    const request = vi.fn(() => false);
    const guard = createSequenceGuard(request);
    guard.accept(message('room.snapshot', 5));
    guard.accept(message('room.status.changed', 4));
    guard.accept(message('room.status.changed', 4));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('reset restores the base: a new connection accepts any sequence until the snapshot', () => {
    const guard = createSequenceGuard(() => true);
    guard.accept(message('room.snapshot', 50));
    guard.reset();
    expect(guard.accept(message('room.snapshot', 2))).toBe(true);
    expect(guard.accept(message('room.status.changed', 3))).toBe(true);
  });
});

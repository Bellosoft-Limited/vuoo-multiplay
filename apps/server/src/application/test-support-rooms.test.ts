import type { UserId, RoomId } from '@vuoo/domain';
import { describe, expect, it } from 'vitest';

import { InMemoryRoomRepository, newRoom } from './test-support-rooms.js';

// Ensures the in-memory repository used in the HTTP tests has the PostgreSQL semantics.
describe('InMemoryRoomRepository', () => {
  const adminA = 'a' as UserId;
  const adminB = 'b' as UserId;

  it('returns only rooms of the administrator itself', async () => {
    const repository = new InMemoryRoomRepository();
    await repository.insertRoom(newRoom({ id: 'r1' as RoomId, createdBy: adminA }));
    expect(await repository.findRoomForAdministrator(adminB, 'r1' as RoomId)).toBeUndefined();
    expect(await repository.listRoomsForAdministrator(adminB)).toEqual([]);
    expect(await repository.findRoomForAdministrator(adminA, 'r1' as RoomId)).toMatchObject({
      status: 'DRAFT',
    });
  });

  it('rejects a public_code in use, except for an archived room', async () => {
    const repository = new InMemoryRoomRepository();
    await repository.insertRoom(newRoom({ id: 'r1' as RoomId, createdBy: adminA }));
    expect(await repository.insertRoom(newRoom({ id: 'r2' as RoomId, createdBy: adminB }))).toBe(
      'PUBLIC_CODE_TAKEN',
    );
    repository.setStatus('r1' as RoomId, 'ARCHIVED');
    expect(await repository.insertRoom(newRoom({ id: 'r2' as RoomId, createdBy: adminB }))).toBe(
      'CREATED',
    );
  });
});

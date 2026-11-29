import type { RoomSessionId, RoomSessionStatus } from '@vuoo/domain';
import type { RoomContext } from '@vuoo/multiplayer-core';

import {
  UNAUTHENTICATED,
  withPlainCredential,
  type CredentialResolver,
  type CredentialResult,
  type HashedCredentialResolver,
} from './credentials.js';

export interface DisplayCredentialRecord {
  roomSessionId: RoomSessionId;
  sessionStatus: RoomSessionStatus;
  revokedAt: Date | null;
  room: RoomContext;
}

export interface DisplayCredentialLookup {
  findDisplayCredential(tokenHash: string): Promise<DisplayCredentialRecord | undefined>;
}

/**
 * Display credential (docs/realtime-protocol.md §6.2). The room and session come from the credential record,
 * never from the client. Read-only: the LiveRoom refuses commands from DISPLAY connections.
 */
export function createDisplayCredentialResolver(
  lookup: DisplayCredentialLookup,
): HashedCredentialResolver & CredentialResolver {
  return withPlainCredential({
    async resolveHash(tokenHash: string): Promise<CredentialResult> {
      const found = await lookup.findDisplayCredential(tokenHash);
      if (!found) return UNAUTHENTICATED;
      if (found.revokedAt !== null) return { ok: false, code: 'SESSION_EXPIRED' };
      if (found.sessionStatus !== 'ACTIVE') return { ok: false, code: 'ROOM_NOT_OPEN' };
      return {
        ok: true,
        identity: { clientType: 'DISPLAY', roomSessionId: found.roomSessionId, room: found.room },
      };
    },
  });
}

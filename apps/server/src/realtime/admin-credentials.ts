import type {
  AdminRealtimeCredentialStore,
  AdminRoomSessionLookup,
} from '../application/admin-realtime-credential.js';
import {
  UNAUTHENTICATED,
  withPlainCredential,
  type CredentialResolver,
  type CredentialResult,
  type HashedCredentialResolver,
} from './credentials.js';

/**
 * Host credential of the room owner's web session (ADR-0004, ADR-0008; docs/realtime-protocol.md §6.3): the connection is a
 * `HOST` without a seat. Consumed on the first authentication that
 * gets a response (a database failure returns it) and revalidated in the database: the session must still be ACTIVE and the administrator must still own the room.
 */
export function createAdminCredentialResolver(deps: {
  store: AdminRealtimeCredentialStore;
  lookup: AdminRoomSessionLookup;
}): HashedCredentialResolver & CredentialResolver {
  return withPlainCredential({
    async resolveHash(tokenHash: string): Promise<CredentialResult> {
      const grant = deps.store.claim(tokenHash);
      if (!grant) return UNAUTHENTICATED;
      let found: Awaited<ReturnType<AdminRoomSessionLookup['findRoomWithActiveSession']>>;
      try {
        found = await deps.lookup.findRoomWithActiveSession(grant.administratorId, grant.roomId);
      } catch (error) {
        // Without a response from the database the client retries with the same credential (docs/realtime-protocol.md §6.4).
        deps.store.release(tokenHash);
        throw error;
      }
      deps.store.finish(tokenHash);
      if (!found) return UNAUTHENTICATED;
      if (found.activeSession?.id !== grant.roomSessionId) {
        return { ok: false, code: 'SESSION_EXPIRED' };
      }
      return {
        ok: true,
        identity: {
          clientType: 'HOST',
          roomSessionId: grant.roomSessionId,
          hostUserId: grant.administratorId,
          room: {
            roomId: found.room.id,
            name: found.room.name,
            status: found.room.status,
            publicCode: found.room.publicCode,
            locale: found.room.locale,
            maxParticipants: found.room.maxParticipants,
            sessionSequenceNumber: found.activeSession.sequenceNumber,
          },
        },
      };
    },
  });
}

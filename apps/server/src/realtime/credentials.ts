import type { ConnectionIdentity } from '@vuoo/multiplayer-core';

import { generateToken, hashToken } from '../security/tokens.js';

export type CredentialRefusal = 'UNAUTHENTICATED' | 'SESSION_EXPIRED' | 'ROOM_NOT_OPEN';

export type CredentialResult =
  { ok: true; identity: ConnectionIdentity } | { ok: false; code: CredentialRefusal };

/** Resolves the credential sent in `connection.authenticate` to the connection's identity (docs/realtime-protocol.md §6). */
export interface CredentialResolver {
  resolve(credential: string): Promise<CredentialResult>;
}

/** Resolver of a credential type from the SHA-256 hash, computed once by the composite. */
export interface HashedCredentialResolver {
  resolveHash(tokenHash: string): Promise<CredentialResult>;
}

/** Also accepts the plain token, for tests and isolated uses. */
export function withPlainCredential(
  resolver: HashedCredentialResolver,
): HashedCredentialResolver & CredentialResolver {
  return {
    resolveHash: (tokenHash) => resolver.resolveHash(tokenHash),
    resolve: (credential) => resolver.resolveHash(hashToken(credential)),
  };
}

export const UNAUTHENTICATED: CredentialResult = { ok: false, code: 'UNAUTHENTICATED' };

/**
 * In-memory credentials, stored by hash. Used in the technical proof and in the tests.
 */
export class InMemoryCredentialStore implements CredentialResolver {
  private readonly byHash = new Map<string, { identity: ConnectionIdentity; revoked: boolean }>();

  issue(identity: ConnectionIdentity): string {
    const token = generateToken();
    this.byHash.set(hashToken(token), { identity, revoked: false });
    return token;
  }

  revoke(token: string): void {
    const entry = this.byHash.get(hashToken(token));
    if (entry) entry.revoked = true;
  }

  resolve(credential: string): Promise<CredentialResult> {
    const entry = this.byHash.get(hashToken(credential));
    if (!entry) return Promise.resolve(UNAUTHENTICATED);
    if (entry.revoked) return Promise.resolve({ ok: false, code: 'SESSION_EXPIRED' });
    return Promise.resolve({ ok: true, identity: entry.identity });
  }
}

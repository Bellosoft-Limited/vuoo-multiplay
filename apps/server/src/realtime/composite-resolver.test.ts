import type { RoomSessionId } from '@vuoo/domain';
import { describe, expect, it } from 'vitest';

import { hashToken } from '../security/tokens.js';
import { createCompositeCredentialResolver } from './composite-resolver.js';
import type { CredentialResult, HashedCredentialResolver } from './credentials.js';
import { display, roomSession } from './test-support.js';

const session: RoomSessionId = roomSession();

/** Fake resolver that records the received hashes and recognizes a single hash. */
function fake(known: string, answer: CredentialResult) {
  const seen: string[] = [];
  const resolver: HashedCredentialResolver = {
    resolveHash(tokenHash) {
      seen.push(tokenHash);
      return Promise.resolve(
        tokenHash === hashToken(known) ? answer : { ok: false, code: 'UNAUTHENTICATED' },
      );
    },
  };
  return { resolver, seen };
}

describe('resolvedor composto (ADR-0004)', () => {
  it('computes the hash once and queries all types with the same hash, never the token', async () => {
    const a = fake('token-do-display-0123456789', { ok: true, identity: display(session) });
    const b = fake('other-token-0123456789', { ok: false, code: 'SESSION_EXPIRED' });
    const c = fake('one-more-token-0123456789', { ok: false, code: 'ROOM_NOT_OPEN' });
    const resolver = createCompositeCredentialResolver(a.resolver, b.resolver, c.resolver);

    expect(await resolver.resolve('token-do-display-0123456789')).toMatchObject({ ok: true });
    const expected = hashToken('token-do-display-0123456789');
    expect([...a.seen, ...b.seen, ...c.seen]).toEqual([expected, expected, expected]);
  });

  it('keeps the response of whoever recognized the credential, in any position', async () => {
    const a = fake('x-0123456789abcdef', { ok: true, identity: display(session) });
    const b = fake('revogada-0123456789', { ok: false, code: 'SESSION_EXPIRED' });
    const resolver = createCompositeCredentialResolver(a.resolver, b.resolver);
    expect(await resolver.resolve('revogada-0123456789')).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
  });

  it('a failure of one type does not discard the credential recognized by another', async () => {
    const a = fake('x-0123456789abcdef', { ok: true, identity: display(session) });
    const broken: HashedCredentialResolver = {
      resolveHash: () => Promise.reject(new Error('database down')),
    };
    const resolver = createCompositeCredentialResolver(broken, a.resolver);
    expect(await resolver.resolve('x-0123456789abcdef')).toMatchObject({ ok: true });
    await expect(resolver.resolve('unknown-0123456789')).rejects.toThrow('database down');
  });

  it('an unknown credential always gets the same refusal, without echoing the token', async () => {
    const a = fake('x-0123456789abcdef', { ok: true, identity: display(session) });
    const resolver = createCompositeCredentialResolver(a.resolver);
    const result = await resolver.resolve('unknown-0123456789');
    expect(result).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect(JSON.stringify(result)).not.toContain('desconhecida');
  });
});

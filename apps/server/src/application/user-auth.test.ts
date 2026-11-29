import { USER_SESSION_TTL_MS, type UserId } from '@vuoo/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { hashToken } from '../security/tokens.js';
import type { LocalSignIn } from './local-sign-in.js';
import { fakeClock, inMemoryUserAuth, type InMemoryUserRepository } from './test-support.js';
import type { UserSessions } from './user-sessions.js';

const PASSWORD = 'strong-password-123';

describe('users: local sign-in and sessions (ADR-0005)', () => {
  let repository: InMemoryUserRepository;
  let clock: ReturnType<typeof fakeClock>;
  let sessions: UserSessions;
  let localSignIn: LocalSignIn;
  let anaId: UserId;

  beforeEach(async () => {
    clock = fakeClock();
    ({ repository, userSessions: sessions, localSignIn } = inMemoryUserAuth(clock.now));
    const created = await localSignIn.createUser({
      email: 'Ana@Exemplo.com',
      displayName: 'Ana',
      password: PASSWORD,
      isOperator: true,
    });
    if (!created.ok) throw new Error('user should be created');
    anaId = created.id;
  });

  const disable = () => {
    for (const user of repository.users.values()) user.status = 'DISABLED';
  };

  describe('createUser', () => {
    it('creates the user with a local identity whose subject is the user id, not the e-mail', () => {
      expect(repository.users.get(anaId)).toEqual({
        id: anaId,
        displayName: 'Ana',
        isOperator: true,
        status: 'ACTIVE',
      });
      expect([...repository.identities.values()]).toEqual([
        { userId: anaId, provider: 'local', subject: anaId },
      ]);
    });

    it('stores the normalized e-mail and only the password hash', () => {
      expect(repository.accounts.get('ana@exemplo.com')?.passwordHash).toBe(`hashed:${PASSWORD}`);
    });

    it('rejects an e-mail already registered, even with different capitalization', async () => {
      const result = await localSignIn.createUser({
        email: ' ANA@exemplo.com',
        displayName: 'Other',
        password: 'other-password-123',
        isOperator: false,
      });
      expect(result).toEqual({ ok: false, code: 'EMAIL_TAKEN' });
      expect(repository.users.size).toBe(1);
    });
  });

  describe('signIn', () => {
    it('creates a 12 h session with the user profile and stores only the token hash', async () => {
      const result = await localSignIn.signIn('ana@exemplo.com', PASSWORD);
      if (!result.ok) throw new Error('sign-in should succeed');

      expect(result.user).toEqual({ id: anaId, displayName: 'Ana', isOperator: true });
      expect(result.expiresAt.getTime() - clock.now().getTime()).toBe(USER_SESSION_TTL_MS);
      expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(repository.sessions.has(result.token)).toBe(false);
      expect(repository.sessions.get(hashToken(result.token))?.userId).toBe(anaId);
    });

    it('accepts the e-mail with different capitalization', async () => {
      expect((await localSignIn.signIn(' ANA@Exemplo.com ', PASSWORD)).ok).toBe(true);
    });

    it.each([
      ['a wrong password', 'ana@exemplo.com', 'wrong-password'],
      ['an unknown e-mail', 'bia@exemplo.com', PASSWORD],
    ])(
      'rejects %s with the same code, without creating a session',
      async (_case, email, password) => {
        expect(await localSignIn.signIn(email, password)).toEqual({
          ok: false,
          code: 'UNAUTHENTICATED',
        });
        expect(repository.sessions.size).toBe(0);
      },
    );

    it('rejects a disabled user with the same code', async () => {
      disable();
      expect(await localSignIn.signIn('ana@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'UNAUTHENTICATED',
      });
      expect(repository.sessions.size).toBe(0);
    });
  });

  describe('sessions', () => {
    async function signIn() {
      const result = await localSignIn.signIn('ana@exemplo.com', PASSWORD);
      if (!result.ok) throw new Error('sign-in should succeed');
      return result.token;
    }

    it('start is provider-agnostic: any verified active user gets a session', async () => {
      const started = await sessions.start({
        id: anaId,
        displayName: 'Ana',
        isOperator: false,
        status: 'ACTIVE',
      });
      expect(started?.user).toEqual({ id: anaId, displayName: 'Ana', isOperator: false });
      expect(
        await sessions.start({
          id: anaId,
          displayName: 'Ana',
          isOperator: true,
          status: 'DISABLED',
        }),
      ).toBeUndefined();
    });

    it('resolves the token to the user', async () => {
      const token = await signIn();
      expect((await sessions.authenticate(token))?.user).toEqual({
        id: anaId,
        displayName: 'Ana',
        isOperator: true,
      });
    });

    it('does not authenticate an unknown token', async () => {
      await signIn();
      expect(await sessions.authenticate('made-up-token')).toBeUndefined();
    });

    it('does not authenticate after 12 h', async () => {
      const token = await signIn();
      clock.advance(USER_SESSION_TTL_MS - 1);
      expect(await sessions.authenticate(token)).toBeDefined();
      clock.advance(1);
      expect(await sessions.authenticate(token)).toBeUndefined();
    });

    it('does not authenticate after sign-out, and sign-out is idempotent', async () => {
      const token = await signIn();
      await sessions.end(token);
      await sessions.end(token);
      expect(await sessions.authenticate(token)).toBeUndefined();
    });

    it('sign-out ends only its own session', async () => {
      const first = await signIn();
      const second = await signIn();
      await sessions.end(first);
      expect(await sessions.authenticate(second)).toBeDefined();
    });

    it('does not authenticate the session of a user disabled after sign-in', async () => {
      const token = await signIn();
      disable();
      expect(await sessions.authenticate(token)).toBeUndefined();
    });
  });
});

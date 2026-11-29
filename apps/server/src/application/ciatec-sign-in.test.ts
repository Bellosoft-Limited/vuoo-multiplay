import { USER_SESSION_TTL_MS } from '@vuoo/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { hashToken } from '../security/tokens.js';
import { createCiatecSignIn, type CiatecSignIn } from './ciatec-sign-in.js';
import { FakeCiatecApi, InMemoryUserRepository, fakeClock, sequentialId } from './test-support.js';
import { createUserSessions } from './user-sessions.js';

const PASSWORD = 'SenhaForte1';

describe('CIATEC sign-in and sign-up (ADR-0005)', () => {
  let api: FakeCiatecApi;
  let repository: InMemoryUserRepository;
  let clock: ReturnType<typeof fakeClock>;
  let signIn: CiatecSignIn;
  let revocationFailures: number;

  beforeEach(() => {
    api = new FakeCiatecApi();
    repository = new InMemoryUserRepository();
    clock = fakeClock();
    revocationFailures = 0;
    signIn = createCiatecSignIn({
      api,
      users: repository,
      sessions: createUserSessions({ repository, generateId: sequentialId, now: clock.now }),
      generateId: sequentialId,
      now: clock.now,
      onRevocationFailure: () => {
        revocationFailures += 1;
      },
    });
    api.addAccount(
      { id: 'api-42', email: 'ana@exemplo.com', name: 'Ana', role: 'PLAYER' },
      PASSWORD,
    );
  });

  describe('signIn', () => {
    it('creates the user with a ciatec identity keyed by the API id and opens a 12 h session', async () => {
      const result = await signIn.signIn('ana@exemplo.com', PASSWORD);
      if (!result.ok) throw new Error(`sign-in should succeed: ${result.code}`);

      expect(result.user).toEqual({ id: result.user.id, displayName: 'Ana', isOperator: false });
      expect(result.expiresAt.getTime() - clock.now().getTime()).toBe(USER_SESSION_TTL_MS);
      expect([...repository.identities.values()]).toEqual([
        { userId: result.user.id, provider: 'ciatec', subject: 'api-42' },
      ]);
      expect(repository.sessions.get(hashToken(result.token))?.userId).toBe(result.user.id);
    });

    it('revokes the CIATEC refresh token right after reading the user', async () => {
      await signIn.signIn('ana@exemplo.com', PASSWORD);
      expect(api.liveRefreshTokens.size).toBe(0);
      expect(revocationFailures).toBe(0);
    });

    it('stores no e-mail, password or CIATEC token', async () => {
      await signIn.signIn('ana@exemplo.com', PASSWORD);
      const stored = JSON.stringify([
        [...repository.users.values()],
        [...repository.identities.values()],
        [...repository.accounts.entries()],
        [...repository.sessions.entries()],
      ]);
      expect(stored).not.toContain('ana@exemplo.com');
      expect(stored).not.toContain(PASSWORD);
      expect(stored).not.toContain('ciatec-access');
      expect(stored).not.toContain('ciatec-refresh');
    });

    it('signs the same person in to the same user, refreshing name and operator flag', async () => {
      const first = await signIn.signIn('ana@exemplo.com', PASSWORD);
      const account = api.accounts.get('ana@exemplo.com');
      if (!account || !first.ok) throw new Error('setup');
      account.user.name = '  Ana Maria  ';
      account.user.role = 'ADMIN';

      const second = await signIn.signIn('ana@exemplo.com', PASSWORD);
      expect(second.ok && second.user).toEqual({
        id: first.user.id,
        displayName: 'Ana Maria',
        isOperator: true,
      });
      expect(repository.users.size).toBe(1);

      account.user.role = 'RESEARCHER';
      const third = await signIn.signIn('ana@exemplo.com', PASSWORD);
      expect(third.ok && third.user.isOperator).toBe(false);
    });

    it('cuts a display name above 100 characters', async () => {
      const account = api.accounts.get('ana@exemplo.com');
      if (!account) throw new Error('setup');
      // A two-byte letter: the limit counts characters, not UTF-16 units or bytes.
      account.user.name = '\u00E9'.repeat(150);
      const result = await signIn.signIn('ana@exemplo.com', PASSWORD);
      expect(result.ok && result.user.displayName).toBe('\u00E9'.repeat(100));
    });

    it('refuses a wrong password with INVALID_CREDENTIALS and creates nothing', async () => {
      expect(await signIn.signIn('ana@exemplo.com', 'Wrong1234')).toEqual({
        ok: false,
        code: 'INVALID_CREDENTIALS',
      });
      expect(repository.users.size).toBe(0);
      expect(repository.sessions.size).toBe(0);
    });

    it('refuses a guest e-mail without calling the API', async () => {
      api.failure = 'UNAVAILABLE';
      expect(await signIn.signIn('guest-1@Guest.Ciatec.org', PASSWORD)).toEqual({
        ok: false,
        code: 'GUEST_ACCOUNT_NOT_ALLOWED',
      });
    });

    it('refuses a guest user returned by /auth/me, still revoking the refresh token', async () => {
      api.addAccount(
        { id: 'api-guest', email: 'guest-9@guest.ciatec.org', name: 'Visitante', role: 'PLAYER' },
        PASSWORD,
      );
      // The e-mail typed differs from the one the API returns, as an alias would.
      const account = api.accounts.get('guest-9@guest.ciatec.org');
      if (!account) throw new Error('setup');
      api.accounts.set('alias@exemplo.com', account);

      expect(await signIn.signIn('alias@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'GUEST_ACCOUNT_NOT_ALLOWED',
      });
      expect(api.liveRefreshTokens.size).toBe(0);
      expect(repository.users.size).toBe(0);
    });

    it('reports an outage of the API as IDENTITY_PROVIDER_UNAVAILABLE', async () => {
      api.failure = 'UNAVAILABLE';
      expect(await signIn.signIn('ana@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'IDENTITY_PROVIDER_UNAVAILABLE',
      });
    });

    it('reports a failed /auth/me as unavailable and still revokes the refresh token', async () => {
      api.failMe = true;
      expect(await signIn.signIn('ana@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'IDENTITY_PROVIDER_UNAVAILABLE',
      });
      expect(api.liveRefreshTokens.size).toBe(0);
      expect(repository.users.size).toBe(0);
    });

    it('reports a blank name from the API as unavailable', async () => {
      const account = api.accounts.get('ana@exemplo.com');
      if (!account) throw new Error('setup');
      account.user.name = '   ';
      expect(await signIn.signIn('ana@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'IDENTITY_PROVIDER_UNAVAILABLE',
      });
    });

    it('signs in even when the revocation fails, and reports it', async () => {
      api.failRevocation = true;
      expect((await signIn.signIn('ana@exemplo.com', PASSWORD)).ok).toBe(true);
      expect(revocationFailures).toBe(1);
    });

    it('does not try to revoke when the API returns no refresh token', async () => {
      api.omitRefreshToken = true;
      api.failRevocation = true;
      expect((await signIn.signIn('ana@exemplo.com', PASSWORD)).ok).toBe(true);
      expect(revocationFailures).toBe(0);
    });

    it('refuses a disabled user with USER_DISABLED, without a session', async () => {
      await signIn.signIn('ana@exemplo.com', PASSWORD);
      for (const user of repository.users.values()) user.status = 'DISABLED';
      const sessionsBefore = repository.sessions.size;

      expect(await signIn.signIn('ana@exemplo.com', PASSWORD)).toEqual({
        ok: false,
        code: 'USER_DISABLED',
      });
      expect(repository.sessions.size).toBe(sessionsBefore);
    });
  });

  describe('signUp', () => {
    const input = { email: 'bia@exemplo.com', password: PASSWORD, displayName: 'Bia' };

    it('creates the CIATEC account as PLAYER and signs in', async () => {
      const result = await signIn.signUp(input);
      if (!result.ok) throw new Error(`sign-up should succeed: ${result.code}`);
      expect(result.user).toEqual({ id: result.user.id, displayName: 'Bia', isOperator: false });
      expect(api.accounts.get('bia@exemplo.com')?.user.role).toBe('PLAYER');
      expect(api.liveRefreshTokens.size).toBe(0);
    });

    it('refuses an e-mail already registered with EMAIL_IN_USE', async () => {
      expect(await signIn.signUp({ ...input, email: 'ana@exemplo.com' })).toEqual({
        ok: false,
        code: 'EMAIL_IN_USE',
      });
    });

    it.each(['Short1A', 'senhaforte1', 'SenhaForte'])(
      'refuses the weak password %s before calling the API',
      async (password) => {
        expect(await signIn.signUp({ ...input, password })).toEqual({
          ok: false,
          code: 'WEAK_PASSWORD',
        });
        expect(api.accounts.has('bia@exemplo.com')).toBe(false);
      },
    );

    it('maps a refusal of the password rules by the API to WEAK_PASSWORD', async () => {
      api.failure = 'WEAK_PASSWORD';
      expect(await signIn.signUp(input)).toEqual({ ok: false, code: 'WEAK_PASSWORD' });
    });

    it('refuses a guest e-mail domain', async () => {
      expect(await signIn.signUp({ ...input, email: 'x@guest.ciatec.org' })).toEqual({
        ok: false,
        code: 'GUEST_ACCOUNT_NOT_ALLOWED',
      });
    });

    it('reports an outage as IDENTITY_PROVIDER_UNAVAILABLE', async () => {
      api.failure = 'UNAVAILABLE';
      expect(await signIn.signUp(input)).toEqual({
        ok: false,
        code: 'IDENTITY_PROVIDER_UNAVAILABLE',
      });
    });
  });
});

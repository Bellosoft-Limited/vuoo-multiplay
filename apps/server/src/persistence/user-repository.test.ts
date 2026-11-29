import type { UserId } from '@vuoo/domain';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { createDatabase } from './database.js';
import { localAccounts, userIdentities, userSessions, users } from './schema.js';
import { createUserRepository } from './user-repository.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied.
const databaseUrl = process.env['DATABASE_URL'];

describe.skipIf(!databaseUrl)('user repository (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const { db } = database;
  const repository = createUserRepository(database);
  const createdUsers: string[] = [];
  const suffix = uuidv7().slice(-12);

  async function newLocalUser(local: string, isOperator = true) {
    const id = uuidv7() as UserId;
    const identityId = uuidv7();
    createdUsers.push(id);
    const email = `${local}-${suffix}@exemplo.com`;
    const result = await repository.insertAccount({
      user: { id, displayName: local, isOperator },
      identityId,
      email,
      passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$hash',
    });
    return { id, identityId, email, result };
  }

  function newUserRow(displayName = 'X') {
    const id = uuidv7();
    createdUsers.push(id);
    return { id, displayName };
  }

  afterAll(async () => {
    if (createdUsers.length > 0) {
      await db.delete(userSessions).where(inArray(userSessions.userId, createdUsers));
      const identities = await db
        .select({ id: userIdentities.id })
        .from(userIdentities)
        .where(inArray(userIdentities.userId, createdUsers));
      const identityIds = identities.map((identity) => identity.id);
      if (identityIds.length > 0) {
        await db.delete(localAccounts).where(inArray(localAccounts.identityId, identityIds));
        await db.delete(userIdentities).where(inArray(userIdentities.id, identityIds));
      }
      await db.delete(users).where(inArray(users.id, createdUsers));
    }
    await database.close();
  });

  it('creates user, local identity and account together, and finds the user by e-mail', async () => {
    const { id, identityId, email, result } = await newLocalUser('ana');
    expect(result).toBe('CREATED');
    expect(await repository.findAccountByEmail(email)).toEqual({
      passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$hash',
      user: { id, displayName: 'ana', isOperator: true, status: 'ACTIVE' },
    });
    const [identity] = await db
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.id, identityId));
    // The subject of a local identity is the user id, never the e-mail (ADR-0005).
    expect(identity).toMatchObject({ userId: id, provider: 'local', subject: id });
  });

  it('refuses a duplicate e-mail and leaves no user or identity behind', async () => {
    const { email } = await newLocalUser('bia');
    const id = uuidv7() as UserId;
    const identityId = uuidv7();
    createdUsers.push(id);
    expect(
      await repository.insertAccount({
        user: { id, displayName: 'other', isOperator: false },
        identityId,
        email,
        passwordHash: 'x',
      }),
    ).toBe('EMAIL_TAKEN');
    expect(await db.select().from(users).where(eq(users.id, id))).toEqual([]);
    expect(await db.select().from(userIdentities).where(eq(userIdentities.id, identityId))).toEqual(
      [],
    );
  });

  it('does not find an unknown e-mail', async () => {
    expect(await repository.findAccountByEmail(`nobody-${suffix}@exemplo.com`)).toBeUndefined();
  });

  it('the database refuses a duplicate (provider, subject), an unknown provider and an orphan identity', async () => {
    const user = newUserRow();
    await db.insert(users).values(user);
    const subject = `ciatec-${uuidv7()}`;
    await db
      .insert(userIdentities)
      .values({ id: uuidv7(), userId: user.id, provider: 'ciatec', subject });
    await expect(
      db
        .insert(userIdentities)
        .values({ id: uuidv7(), userId: user.id, provider: 'ciatec', subject }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(userIdentities)
        .values({ id: uuidv7(), userId: user.id, provider: 'google', subject: 'x' }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(userIdentities)
        .values({ id: uuidv7(), userId: uuidv7(), provider: 'ciatec', subject: `o-${uuidv7()}` }),
    ).rejects.toThrow();
  });

  it('the database refuses an unknown status, a blank display name and a non-normalized e-mail', async () => {
    await expect(db.insert(users).values({ ...newUserRow(), status: 'ROOT' })).rejects.toThrow();
    await expect(db.insert(users).values(newUserRow('  '))).rejects.toThrow();
    const { identityId } = await newLocalUser('caio');
    await expect(
      db
        .update(localAccounts)
        .set({ email: `Caio-${suffix}@Exemplo.com` })
        .where(eq(localAccounts.identityId, identityId)),
    ).rejects.toThrow();
  });

  it('stores the session by hash, finds it with the user and revokes it only once', async () => {
    const { id } = await newLocalUser('dani', false);
    const createdAt = new Date('2026-11-06T10:00:00Z');
    const expiresAt = new Date('2026-11-06T22:00:00Z');
    const tokenHash = `hash-${uuidv7()}`;
    await repository.insertSession({ id: uuidv7(), userId: id, tokenHash, createdAt, expiresAt });

    const found = await repository.findSessionByTokenHash(tokenHash);
    expect(found?.user).toEqual({ id, displayName: 'dani', isOperator: false, status: 'ACTIVE' });
    expect(found?.session).toEqual({ userId: id, expiresAt, revokedAt: null });

    const firstRevoke = new Date('2026-11-06T11:00:00Z');
    await repository.revokeSession(tokenHash, firstRevoke);
    await repository.revokeSession(tokenHash, new Date('2026-11-06T12:00:00Z'));
    expect((await repository.findSessionByTokenHash(tokenHash))?.session.revokedAt).toEqual(
      firstRevoke,
    );
  });

  it('does not find a session for an unknown hash', async () => {
    expect(await repository.findSessionByTokenHash(`unknown-${uuidv7()}`)).toBeUndefined();
  });

  it('the database refuses a duplicate token_hash and an orphan session', async () => {
    const { id } = await newLocalUser('edu');
    const session = {
      userId: id,
      tokenHash: `hash-${uuidv7()}`,
      createdAt: new Date('2026-11-06T10:00:00Z'),
      expiresAt: new Date('2026-11-06T22:00:00Z'),
    };
    await repository.insertSession({ id: uuidv7(), ...session });
    await expect(repository.insertSession({ id: uuidv7(), ...session })).rejects.toThrow();
    await expect(
      repository.insertSession({
        ...session,
        id: uuidv7(),
        tokenHash: `hash-${uuidv7()}`,
        userId: uuidv7() as UserId,
      }),
    ).rejects.toThrow();
  });

  describe('upsertProviderUser', () => {
    function upsert(
      subject: string,
      overrides: { displayName?: string; isOperator?: boolean } = {},
    ) {
      const newUserId = uuidv7() as UserId;
      createdUsers.push(newUserId);
      return repository.upsertProviderUser({
        provider: 'ciatec',
        subject,
        displayName: overrides.displayName ?? 'Ana',
        isOperator: overrides.isOperator ?? false,
        newUserId,
        newIdentityId: uuidv7(),
        now: new Date('2026-11-28T10:00:00Z'),
      });
    }

    it('creates the user and its ciatec identity, without e-mail', async () => {
      const subject = `ciatec-${uuidv7()}`;
      const user = await upsert(subject);
      expect(user).toEqual({
        id: expect.any(String) as string,
        displayName: 'Ana',
        isOperator: false,
        status: 'ACTIVE',
      });
      const identities = await db
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.subject, subject));
      expect(identities).toEqual([
        expect.objectContaining({ userId: user.id, provider: 'ciatec', subject }),
      ]);
    });

    it('refreshes the display name and the operator flag of the same user, keeping the status', async () => {
      const subject = `ciatec-${uuidv7()}`;
      const first = await upsert(subject);
      await db.update(users).set({ status: 'DISABLED' }).where(eq(users.id, first.id));

      const second = await upsert(subject, { displayName: 'Ana Maria', isOperator: true });
      expect(second).toEqual({
        id: first.id,
        displayName: 'Ana Maria',
        isOperator: true,
        status: 'DISABLED',
      });
    });

    it('two first sign-ins of the same person at once end with one user', async () => {
      const subject = `ciatec-${uuidv7()}`;
      const [a, b] = await Promise.all([upsert(subject), upsert(subject)]);
      expect(a.id).toBe(b.id);
      const identities = await db
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.subject, subject));
      expect(identities).toHaveLength(1);
    });
  });

  it('the former administrator tables are gone and the new ones use timestamptz', async () => {
    const tables = await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name IN ('administrators', 'admin_sessions')`,
    );
    expect(tables.rows).toEqual([]);
    const types = await db.execute<{ data_type: string }>(
      sql`SELECT DISTINCT data_type FROM information_schema.columns
          WHERE table_name IN ('users', 'user_identities', 'local_accounts', 'user_sessions')
            AND column_name LIKE '%_at'`,
    );
    expect(types.rows.map((row) => row.data_type)).toEqual(['timestamp with time zone']);
  });
});

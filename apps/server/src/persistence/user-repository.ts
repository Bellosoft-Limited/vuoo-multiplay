import type { UserId, UserStatus } from '@vuoo/domain';
import { and, eq, isNull } from 'drizzle-orm';

import type { ProviderUserRepository } from '../application/ciatec-sign-in.js';
import type { LocalAccountRepository } from '../application/local-sign-in.js';
import type { UserRecord, UserSessionRepository } from '../application/user-sessions.js';
import type { Database } from './database.js';
import { uniqueViolationConstraint } from './pg-errors.js';
import { localAccounts, userIdentities, userSessions, users } from './schema.js';

// Users, identities, `local` accounts and user sessions (docs/domain-model.md §3.1; ADR-0005).

function toUser(row: typeof users.$inferSelect): UserRecord {
  return {
    id: row.id as UserId,
    displayName: row.displayName,
    isOperator: row.isOperator,
    status: row.status as UserStatus,
  };
}

export type UserRepository = UserSessionRepository &
  LocalAccountRepository &
  ProviderUserRepository;

export function createUserRepository({ db }: Pick<Database, 'db'>): UserRepository {
  type Upsert = Parameters<ProviderUserRepository['upsertProviderUser']>[0];

  async function upsertOnce(input: Upsert): Promise<UserRecord> {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ userId: userIdentities.userId })
        .from(userIdentities)
        .where(
          and(
            eq(userIdentities.provider, input.provider),
            eq(userIdentities.subject, input.subject),
          ),
        );
      if (existing) {
        const [updated] = await tx
          .update(users)
          .set({
            displayName: input.displayName,
            isOperator: input.isOperator,
            updatedAt: input.now,
          })
          .where(eq(users.id, existing.userId))
          .returning();
        if (!updated) throw new Error('identity without user');
        return toUser(updated);
      }
      const [created] = await tx
        .insert(users)
        .values({
          id: input.newUserId,
          displayName: input.displayName,
          isOperator: input.isOperator,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .returning();
      if (!created) throw new Error('user not created');
      await tx.insert(userIdentities).values({
        id: input.newIdentityId,
        userId: input.newUserId,
        provider: input.provider,
        subject: input.subject,
        createdAt: input.now,
      });
      return toUser(created);
    });
  }

  return {
    async upsertProviderUser(input) {
      try {
        return await upsertOnce(input);
      } catch (error) {
        // Two first sign-ins of the same person at once: the loser finds the identity on the retry.
        if (uniqueViolationConstraint(error) !== 'user_identities_provider_subject_unique')
          throw error;
        return upsertOnce(input);
      }
    },

    async findAccountByEmail(email) {
      const [row] = await db
        .select({ passwordHash: localAccounts.passwordHash, user: users })
        .from(localAccounts)
        .innerJoin(userIdentities, eq(localAccounts.identityId, userIdentities.id))
        .innerJoin(users, eq(userIdentities.userId, users.id))
        .where(and(eq(localAccounts.email, email), eq(userIdentities.provider, 'local')));
      return row && { passwordHash: row.passwordHash, user: toUser(row.user) };
    },

    async insertAccount(account) {
      try {
        await db.transaction(async (tx) => {
          await tx.insert(users).values(account.user);
          await tx.insert(userIdentities).values({
            id: account.identityId,
            userId: account.user.id,
            provider: 'local',
            // The subject of a `local` identity is the id the user received at creation (docs/domain-model.md §3.1.1).
            subject: account.user.id,
          });
          await tx.insert(localAccounts).values({
            identityId: account.identityId,
            email: account.email,
            passwordHash: account.passwordHash,
          });
        });
        return 'CREATED';
      } catch (error) {
        if (uniqueViolationConstraint(error) === 'local_accounts_email_unique')
          return 'EMAIL_TAKEN';
        throw error;
      }
    },

    async insertSession(session) {
      await db.insert(userSessions).values(session);
    },

    async findSessionByTokenHash(tokenHash) {
      const [row] = await db
        .select()
        .from(userSessions)
        .innerJoin(users, eq(userSessions.userId, users.id))
        .where(eq(userSessions.tokenHash, tokenHash));
      if (!row) return undefined;
      return {
        session: {
          userId: row.user_sessions.userId as UserId,
          expiresAt: row.user_sessions.expiresAt,
          revokedAt: row.user_sessions.revokedAt,
        },
        user: toUser(row.users),
      };
    },

    async revokeSession(tokenHash, revokedAt) {
      await db
        .update(userSessions)
        .set({ revokedAt })
        .where(and(eq(userSessions.tokenHash, tokenHash), isNull(userSessions.revokedAt)));
    },
  };
}

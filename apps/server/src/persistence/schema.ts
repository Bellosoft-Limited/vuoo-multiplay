import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Domain tables (docs/domain-model.md). Changes go through the domain-migration skill.

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** docs/domain-model.md §3.1 (ADR-0005). Who the person is for the platform; how they sign in lives in the identities. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    displayName: text('display_name').notNull(),
    isOperator: boolean('is_operator').notNull().default(false),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check('users_status_check', sql`${table.status} IN ('ACTIVE', 'DISABLED')`),
    check(
      'users_display_name_check',
      sql`char_length(btrim(${table.displayName})) BETWEEN 1 AND 100`,
    ),
  ],
);

/**
 * docs/domain-model.md §3.1.1 (ADR-0005). A person is the pair (provider, subject), never the e-mail. For `ciatec` the
 * subject is the API user id; for `local` it is the id the user received when the account was created.
 */
export const userIdentities = pgTable(
  'user_identities',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    subject: text('subject').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    check('user_identities_provider_check', sql`${table.provider} IN ('local', 'ciatec')`),
    check('user_identities_subject_check', sql`char_length(${table.subject}) BETWEEN 1 AND 255`),
    unique('user_identities_provider_subject_unique').on(table.provider, table.subject),
  ],
);

/**
 * docs/domain-model.md §3.1.2. Credentials of the `local` provider (the former administrators of ADR-0005): one per
 * `local` identity. Only `local` accounts hold an e-mail; CIATEC users never do (ADR-0005).
 */
export const localAccounts = pgTable(
  'local_accounts',
  {
    identityId: uuid('identity_id')
      .primaryKey()
      .references(() => userIdentities.id),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'local_accounts_email_normalized_check',
      sql`${table.email} = lower(btrim(${table.email}))`,
    ),
  ],
);

/** docs/domain-model.md §3.1.3 (ADR-0005): the session of a signed-in user, whatever the provider. */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
  },
  (table) => [check('user_sessions_expiry_check', sql`${table.expiresAt} > ${table.createdAt}`)],
);

/**
 * docs/domain-model.md §3.2. No `active_session_id`: the active session is the only non-closed one in the room,
 * guaranteed by the partial index on room_sessions (avoids a circular FK).
 */
export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey(),
    publicCode: text('public_code').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('DRAFT'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    experienceKey: text('experience_key').notNull(),
    // Room locale (ADR-0011; docs/domain-model.md §3.2); rooms that predate the column were migrated to `en-GB`.
    locale: text('locale').notNull().default('en-GB'),
    experienceConfig: jsonb('experience_config').notNull(),
    // Who can find the room without its link, QR Code or code (ADR-0006; docs/domain-model.md §3.2). Private by default.
    visibility: text('visibility').notNull().default('private'),
    maxParticipants: integer('max_participants').notNull().default(100),
    settings: jsonb('settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at'),
  },
  (table) => [
    check('rooms_status_check', sql`${table.status} IN ('DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED')`),
    check(
      'rooms_public_code_check',
      sql`${table.publicCode} ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'`,
    ),
    check('rooms_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 100`),
    check('rooms_max_participants_check', sql`${table.maxParticipants} > 0`),
    check('rooms_locale_check', sql`${table.locale} IN ('en-GB', 'pt-BR')`),
    check('rooms_visibility_check', sql`${table.visibility} IN ('public', 'private')`),
    // ADR-0006: unique among non-archived rooms; the code of an archived room can be reused.
    uniqueIndex('rooms_public_code_active_unique')
      .on(table.publicCode)
      .where(sql`${table.status} <> 'ARCHIVED'`),
    index('rooms_created_by_idx').on(table.createdBy),
    // Public listing of one experience (ADR-0006): only open public rooms are ever read through it.
    index('rooms_public_listing_idx')
      .on(table.experienceKey, table.createdAt)
      .where(sql`${table.visibility} = 'public' AND ${table.status} = 'OPEN'`),
  ],
);

/** docs/domain-model.md §3.3 */
export const roomSessions = pgTable(
  'room_sessions',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id),
    sequenceNumber: integer('sequence_number').notNull(),
    status: text('status').notNull().default('CREATED'),
    openedAt: timestamptz('opened_at'),
    closedAt: timestamptz('closed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'room_sessions_status_check',
      sql`${table.status} IN ('CREATED', 'ACTIVE', 'CLOSING', 'CLOSED')`,
    ),
    check('room_sessions_sequence_number_check', sql`${table.sequenceNumber} > 0`),
    check(
      'room_sessions_closed_at_check',
      sql`(${table.status} = 'CLOSED') = (${table.closedAt} IS NOT NULL)`,
    ),
    unique('room_sessions_room_sequence_unique').on(table.roomId, table.sequenceNumber),
    // docs/domain-model.md §11: at most one non-closed session per room.
    uniqueIndex('room_sessions_one_unfinished_per_room')
      .on(table.roomId)
      .where(sql`${table.status} IN ('CREATED', 'ACTIVE', 'CLOSING')`),
  ],
);

/**
 * Display credential per session (docs/realtime-protocol.md §6.2). Only the SHA-256 hash of the token is stored.
 * Closing or restarting the room revokes the credentials of the closed session.
 */
export const displayCredentials = pgTable(
  'display_credentials',
  {
    id: uuid('id').primaryKey(),
    roomSessionId: uuid('room_session_id')
      .notNull()
      .references(() => roomSessions.id),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    revokedAt: timestamptz('revoked_at'),
  },
  (table) => [index('display_credentials_room_session_id_idx').on(table.roomSessionId)],
);

/**
 * docs/domain-model.md §3.4. `normalized_nickname` is the uniqueness key per session (ADR-0006); the nickname
 * shown already carries the automatic suffix. A participant who leaves or expires, or whose session ends, is
 * deleted with its credentials (ADR-0012), so the table holds only people still in the room. Presence is recorded by realtime off the critical path
 *; `last_seen_at` is the last presence change, not each heartbeat.
 */
export const participants = pgTable(
  'participants',
  {
    id: uuid('id').primaryKey(),
    roomSessionId: uuid('room_session_id')
      .notNull()
      .references(() => roomSessions.id),
    nickname: text('nickname').notNull(),
    normalizedNickname: text('normalized_nickname').notNull(),
    status: text('status').notNull().default('JOINING'),
    joinedAt: timestamptz('joined_at').notNull().defaultNow(),
    lastSeenAt: timestamptz('last_seen_at'),
  },
  (table) => [
    check(
      'participants_status_check',
      sql`${table.status} IN ('JOINING', 'CONNECTED', 'DISCONNECTED')`,
    ),
    // Defense: the 20-grapheme limit belongs to the domain; here it only blocks absurd values.
    check('participants_nickname_check', sql`char_length(${table.nickname}) BETWEEN 1 AND 256`),
    unique('participants_room_session_nickname_unique').on(
      table.roomSessionId,
      table.normalizedNickname,
    ),
    // Target of the composite FK from participant_sessions: the credential stays bound to the participant's session.
    unique('participants_id_room_session_unique').on(table.id, table.roomSessionId),
  ],
);

/**
 * Participant credential (docs/domain-model.md §3.5; ADR-0004). Only the SHA-256 hash of the token is stored. Valid only para
 * the session in which it was issued, and is revoked on closing or restarting the room and on explicit exit.
 */
export const participantSessions = pgTable(
  'participant_sessions',
  {
    id: uuid('id').primaryKey(),
    participantId: uuid('participant_id').notNull(),
    roomSessionId: uuid('room_session_id')
      .notNull()
      .references(() => roomSessions.id),
    tokenHash: text('token_hash').notNull().unique(),
    issuedAt: timestamptz('issued_at').notNull().defaultNow(),
    revokedAt: timestamptz('revoked_at'),
    /**
     * Host rights (ADR-0008): true only when the room owner joined with the session cookie. No user id is stored: the
     * participant stays unlinked from the user (ADR-0005).
     */
    grantsHost: boolean('grants_host').notNull().default(false),
  },
  (table) => [
    foreignKey({
      name: 'participant_sessions_participant_fk',
      columns: [table.participantId, table.roomSessionId],
      foreignColumns: [participants.id, participants.roomSessionId],
    }).onDelete('cascade'),
    index('participant_sessions_room_session_id_idx').on(table.roomSessionId),
    // docs/domain-model.md §4 rule 4: at most one valid credential per participant.
    uniqueIndex('participant_sessions_one_live_per_participant')
      .on(table.participantId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);

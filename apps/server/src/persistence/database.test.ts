import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from './database.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL (CI and local docker compose).
const databaseUrl = process.env['DATABASE_URL'];
const applicationName = 'vuoo-database-test';

describe.skipIf(!databaseUrl)('createDatabase (integration)', () => {
  const idleErrors: Error[] = [];
  // The describe body runs even when skipped: without a database, do not build the URL.
  const database = createDatabase(databaseUrl ? withApplicationName(databaseUrl) : '', (error) =>
    idleErrors.push(error),
  );

  afterAll(() => database.close());

  it('checks the database connection', async () => {
    await expect(database.check()).resolves.toBeUndefined();
  });

  it('survives the drop of an idle connection and responds again', async () => {
    await database.check();

    // Drops, from another connection, only the idle connections of this test.
    const admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE application_name = $1 AND state = 'idle'`,
      [applicationName],
    );
    await admin.end();

    await expect.poll(() => idleErrors.length).toBeGreaterThan(0);
    await expect(database.check()).resolves.toBeUndefined();
  });
});

function withApplicationName(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('application_name', applicationName);
  return parsed.toString();
}

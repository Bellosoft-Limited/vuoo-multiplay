import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

/**
 * @param onIdleClientError called when the database drops an idle pool connection.
 *   Without this handler the `pg.Pool` emits `error` with no listener and the whole process crashes.
 */
export function createDatabase(databaseUrl: string, onIdleClientError: (error: Error) => void) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  pool.on('error', onIdleClientError);
  const db = drizzle(pool, { schema });

  return {
    db,
    check: async (): Promise<void> => {
      await pool.query('SELECT 1');
    },
    close: (): Promise<void> => pool.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>;

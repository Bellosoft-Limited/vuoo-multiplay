import { sql } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createDatabase } from './database.js';

/**
 * Resets the local database to an empty state, to reapply the migrations from scratch.
 * Refuses to run in production: there, reverting means writing a new forward migration.
 */
const config = loadConfig(process.env);
if (config.NODE_ENV === 'production') {
  console.error('db:reset cannot be run in production.');
  process.exit(1);
}

const database = createDatabase(config.DATABASE_URL, (error) => {
  console.error('Database connection closed:', error.message);
});
try {
  await database.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await database.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await database.db.execute(sql`CREATE SCHEMA public`);
  console.log('Local database cleared. Run "pnpm db:migrate" to reapply the migrations.');
} finally {
  await database.close();
}

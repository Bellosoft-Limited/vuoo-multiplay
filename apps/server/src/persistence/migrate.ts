import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../config.js';
import { createDatabase } from './database.js';

/**
 * Applies pending migrations (forward only — docs/stack.md §9).
 * MIGRATIONS_DIR points to the folder copied into the Docker image.
 */
const migrationsFolder =
  process.env['MIGRATIONS_DIR'] ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

const config = loadConfig(process.env);
const database = createDatabase(config.DATABASE_URL, (error) => {
  console.error('Database connection closed:', error.message);
});
try {
  await migrate(database.db, { migrationsFolder });
  console.log('Migrations applied.');
} finally {
  await database.close();
}

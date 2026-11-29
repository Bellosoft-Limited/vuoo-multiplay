import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

import { localUserCreateInputSchema } from '@vuoo/contracts';
import { LOCAL_PASSWORD_MIN_LENGTH, normalizeEmail } from '@vuoo/domain';

import { createLocalSignIn } from '../application/local-sign-in.js';
import { createUserSessions } from '../application/user-sessions.js';
import { loadConfig } from '../config.js';
import { safeError } from '../logger.js';
import { createDatabase } from '../persistence/database.js';
import { createUserRepository } from '../persistence/user-repository.js';
import { uuidv7 } from '../persistence/uuid-v7.js';
import { argon2PasswordHasher } from '../security/password.js';

// Creates a `local` operator account (ADR-0005): pnpm admin:create --email <email> --name <name>
// The password never goes as an argument (shell history, process list): it is asked without echo
// in the terminal or read from standard input (e.g. docker compose run -T ... < file).

const USAGE = 'Usage: pnpm admin:create --email <email> --name <display name>';

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    let value = '';
    const finish = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          finish();
          return;
        }
        if (char === '\u0003') {
          finish(new Error('Cancelled.'));
          return;
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    stdout.write(prompt);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) return (await text(process.stdin)).replace(/\r?\n$/, '');
  const password = await readHidden(`Password (minimum ${LOCAL_PASSWORD_MIN_LENGTH} characters): `);
  if ((await readHidden('Confirm the password: ')) !== password) {
    throw new Error('The passwords do not match.');
  }
  return password;
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  if (!values.email || !values.name) {
    console.error(USAGE);
    return 2;
  }

  const input = localUserCreateInputSchema.safeParse({
    email: values.email,
    displayName: values.name,
    password: await readPassword(),
  });
  if (!input.success) {
    // Only the field names: the message never repeats the password.
    const fields = [...new Set(input.error.issues.map((issue) => issue.path.join('.')))];
    console.error(`Invalid data: ${fields.join(', ')}.`);
    return 2;
  }

  const config = loadConfig(process.env);
  const database = createDatabase(config.DATABASE_URL, (error) => {
    console.error('Database connection closed:', error.message);
  });
  try {
    const repository = createUserRepository(database);
    const generateId = () => uuidv7();
    const localSignIn = createLocalSignIn({
      accounts: repository,
      passwords: argon2PasswordHasher,
      sessions: createUserSessions({ repository, generateId, now: () => new Date() }),
      generateId,
    });
    const result = await localSignIn.createUser({ ...input.data, isOperator: true });
    if (!result.ok) {
      console.error('A local account with this e-mail already exists.');
      return 1;
    }
    console.log(`Operator created: ${normalizeEmail(input.data.email)} (user ${result.id}).`);
    return 0;
  } finally {
    await database.close();
  }
}

process.exitCode = await main().catch((error: unknown) => {
  const safe = safeError(error);
  console.error(
    `Failed to create the operator: ${safe.message}${safe.code ? ` (${safe.code})` : ''}.`,
  );
  return 1;
});

import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

import type { PasswordHasher } from '../application/local-sign-in.js';

// Native Argon2id of Node.js 24 (ADR-0005), without an extra native dependency.
// Minimum parameters recommended by OWASP: 19 MiB, 2 iterations, parallelism 1.
const DEFAULT_PARAMS = { memory: 19_456, passes: 2, parallelism: 1 } as const;
const TAG_LENGTH = 32;
const SALT_LENGTH = 16;

interface Argon2Params {
  memory: number;
  passes: number;
  parallelism: number;
}

function derive(password: string, salt: Buffer, params: Argon2Params, tagLength: number) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2(
      'argon2id',
      { message: password, nonce: salt, tagLength, ...params },
      (error, derived) => {
        if (error) reject(error);
        else resolve(derived);
      },
    );
  });
}

const b64 = (value: Buffer) => value.toString('base64').replace(/=+$/, '');

/** Hash in PHC format (`$argon2id$v=19$m=…,t=…,p=…$salt$hash`), with the parameters embedded. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const hash = await derive(password, salt, DEFAULT_PARAMS, TAG_LENGTH);
  const { memory, passes, parallelism } = DEFAULT_PARAMS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(hash)}`;
}

const PHC_PATTERN =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,2})\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{16,})$/;

/** Compares in constant time. A malformed hash is treated as an incorrect password. */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const match = PHC_PATTERN.exec(encoded);
  if (!match) return false;
  const [, memory, passes, parallelism, salt, hash] = match;
  const expected = Buffer.from(hash ?? '', 'base64');
  const actual = await derive(
    password,
    Buffer.from(salt ?? '', 'base64'),
    { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) },
    expected.length,
  );
  return timingSafeEqual(actual, expected);
}

export const argon2PasswordHasher: PasswordHasher = {
  hash: hashPassword,
  verify: verifyPassword,
  verifyAgainstDummy,
};

let dummyHash: Promise<string> | undefined;

/**
 * Verification when the e-mail does not exist: spends the same time as a real hash and always fails,
 * so that the response time does not reveal which e-mails are registered.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(password, await dummyHash);
  return false;
}

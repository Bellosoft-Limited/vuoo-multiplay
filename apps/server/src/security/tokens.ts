import { createHash, randomBytes } from 'node:crypto';

/** High-entropy token: 32 random bytes in base64url (docs/stack.md §9). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hash of the token; only the hash is stored (invariant 6). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

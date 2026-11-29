import { describe, expect, it } from 'vitest';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password.js';

describe('password hash (Argon2id)', () => {
  it('generates a PHC-format argon2id hash, without the password in clear text', async () => {
    const hash = await hashPassword('strong-password-123');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(hash).not.toContain('strong-password-123');
  });

  it('uses a random salt: the same password generates different hashes', async () => {
    expect(await hashPassword('strong-password-123')).not.toBe(
      await hashPassword('strong-password-123'),
    );
  });

  it('confirms the correct password and refuses the wrong one', async () => {
    const hash = await hashPassword('strong-password-123');
    expect(await verifyPassword('strong-password-123', hash)).toBe(true);
    expect(await verifyPassword('strong-password-124', hash)).toBe(false);
  });

  it('treats a malformed hash as an incorrect password', async () => {
    expect(await verifyPassword('qualquer', 'texto-qualquer')).toBe(false);
    expect(await verifyPassword('qualquer', '$argon2i$v=19$m=19456,t=2,p=1$abc$def')).toBe(false);
  });

  it('verification without an administrator always fails', async () => {
    expect(await verifyAgainstDummy('strong-password-123')).toBe(false);
  });
});

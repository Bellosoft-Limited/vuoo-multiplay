import { randomInt } from 'node:crypto';

import { PUBLIC_CODE_ALPHABET, PUBLIC_CODE_LENGTH } from '@vuoo/domain';

/** Random public code, not sequential (ADR-0006), with a cryptographic generator and no bias. */
export function generatePublicCode(): string {
  let code = '';
  for (let i = 0; i < PUBLIC_CODE_LENGTH; i++) {
    code += PUBLIC_CODE_ALPHABET.charAt(randomInt(PUBLIC_CODE_ALPHABET.length));
  }
  return code;
}

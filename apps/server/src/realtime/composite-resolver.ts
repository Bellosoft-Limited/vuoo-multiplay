import { hashToken } from '../security/tokens.js';
import {
  UNAUTHENTICATED,
  type CredentialResolver,
  type CredentialResult,
  type HashedCredentialResolver,
} from './credentials.js';

/**
 * Joins the participant, Display and Admin resolvers (ADR-0004). The hash is computed once and
 * all are queried in parallel: the response time does not reveal the order nor which type
 * recognized the credential, and an unknown token always gets the same refusal, without echoing it.
 * The tokens have the same format and each store has its own hash, so at most one recognizes it.
 */
export function createCompositeCredentialResolver(
  ...resolvers: HashedCredentialResolver[]
): CredentialResolver {
  return {
    async resolve(credential: string): Promise<CredentialResult> {
      const tokenHash = hashToken(credential);
      const settled = await Promise.allSettled(resolvers.map((r) => r.resolveHash(tokenHash)));
      const results = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
      // Whoever recognized the credential decides, even with a failure in another type: the Admin's was already
      // consumed and must not be lost due to someone else's error.
      const accepted = results.find((result) => result.ok);
      if (accepted) return accepted;
      const failure = settled.find((s) => s.status === 'rejected');
      if (failure) throw failure.reason;
      return (
        results.find((result) => !result.ok && result.code !== 'UNAUTHENTICATED') ?? UNAUTHENTICATED
      );
    },
  };
}

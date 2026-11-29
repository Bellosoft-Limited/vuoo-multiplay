import {
  displayPairResponseSchema,
  httpErrorResponseSchema,
  type DisplayPairRequest,
} from '@vuoo/contracts';

import type { PairingFailure } from './labels.js';

// The only HTTP call of the Display (ADR-0008): the code typed on the big screen is exchanged for the Display
// credential of ADR-0004. Same origin: Vite (dev and preview) and the production proxy forward `/api` to the server.

export const PAIR_URL = '/api/v1/display/pair';

export type PairingResult =
  { ok: true; credential: string } | { ok: false; failure: PairingFailure };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Exchanges the code for the credential. The code goes in the body of a POST, never in a URL; the response is not
 * cached and the credential is returned to the caller to keep in memory only (invariant 6).
 */
export async function pairDisplay(
  code: string,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): Promise<PairingResult> {
  const body: DisplayPairRequest = { code };
  let response: Response;
  try {
    response = await fetchImpl(PAIR_URL, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, failure: 'NETWORK_ERROR' };
  }
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = httpErrorResponseSchema.safeParse(payload);
    return { ok: false, failure: error.success ? error.data.code : 'INTERNAL_ERROR' };
  }
  const parsed = displayPairResponseSchema.safeParse(payload);
  return parsed.success
    ? { ok: true, credential: parsed.data.credential }
    : { ok: false, failure: 'INVALID_RESPONSE' };
}

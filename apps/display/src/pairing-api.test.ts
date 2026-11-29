import { describe, expect, it } from 'vitest';

import { PAIR_URL, pairDisplay } from './pairing-api.js';

// The exchange of the pairing code for the Display credential.

const CREDENTIAL = 'c'.repeat(43);

function respond(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { calls, fetchImpl };
}

describe('pairDisplay', () => {
  it('posts the code in the body, never in the URL, and returns the credential', async () => {
    const { calls, fetchImpl } = respond(200, { credential: CREDENTIAL });

    await expect(pairDisplay('ABC234', fetchImpl)).resolves.toEqual({
      ok: true,
      credential: CREDENTIAL,
    });

    expect(calls[0]?.url).toBe(PAIR_URL);
    expect(calls[0]?.url).not.toContain('ABC234');
    expect(calls[0]?.init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
    });
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ code: 'ABC234' });
  });

  it.each([
    [404, 'PAIRING_CODE_INVALID'],
    [410, 'PAIRING_CODE_EXPIRED'],
    [429, 'RATE_LIMITED'],
    [400, 'INVALID_MESSAGE'],
  ])('keeps the code of the server error (%i %s)', async (status, code) => {
    const { fetchImpl } = respond(status, { code, message: 'x' });
    await expect(pairDisplay('ABC234', fetchImpl)).resolves.toEqual({ ok: false, failure: code });
  });

  it('an error that is not ours is an internal error', async () => {
    const { fetchImpl } = respond(502, undefined);
    await expect(pairDisplay('ABC234', fetchImpl)).resolves.toEqual({
      ok: false,
      failure: 'INTERNAL_ERROR',
    });
  });

  it('a network failure is reported as such', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(pairDisplay('ABC234', fetchImpl)).resolves.toEqual({
      ok: false,
      failure: 'NETWORK_ERROR',
    });
  });

  it('a success without a credential is an invalid response', async () => {
    const { fetchImpl } = respond(200, { credential: 'short' });
    await expect(pairDisplay('ABC234', fetchImpl)).resolves.toEqual({
      ok: false,
      failure: 'INVALID_RESPONSE',
    });
  });
});

import { z } from 'zod';

import type {
  CiatecApi,
  CiatecApiFailure,
  CiatecApiResult,
  CiatecTokens,
} from '../application/ciatec-sign-in.js';

// Client of api.ciatec.org (ADR-0005), contract in ciatec-core docs/games/game-shared/AUTH.md.
// Native fetch with a timeout per call and no redirects, so the password is posted only to the configured
// origin. It never throws and never logs: request and response bodies hold the password and the tokens.

/** Each call gives up after this time and reports the provider unavailable. */
export const CIATEC_API_TIMEOUT_MS = 5000;

/** `/auth/login` and `/auth/register` return `{user, accessToken, refreshToken}`; only the tokens are read. */
const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
});

const userSchema = z.object({
  // The subject of the `ciatec` identity (docs/domain-model.md §3.1.1): 1–255 characters.
  id: z.string().min(1).max(255),
  email: z.string(),
  name: z.string(),
  role: z.string(),
});

export interface CiatecApiClientOptions {
  /** Base URL with the version prefix, e.g. `https://api.ciatec.org/api/v1` (`CIATEC_API_URL`). */
  baseUrl: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

type Outcome = { status: number; body: unknown } | undefined;

export function createCiatecApiClient(options: CiatecApiClientOptions): CiatecApi {
  const base = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? CIATEC_API_TIMEOUT_MS;
  const fetchFn = options.fetch ?? fetch;

  /** `undefined` on network error, timeout or redirect. A body that is not JSON reads as `undefined`. */
  async function call(
    method: 'GET' | 'POST',
    path: string,
    init: { body?: unknown; accessToken?: string },
  ): Promise<Outcome> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.accessToken !== undefined) headers['authorization'] = `Bearer ${init.accessToken}`;
    try {
      const response = await fetchFn(`${base}${path}`, {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      const text = await response.text();
      let body: unknown;
      try {
        body = text === '' ? undefined : JSON.parse(text);
      } catch {
        body = undefined;
      }
      return { status: response.status, body };
    } catch {
      return undefined;
    }
  }

  function tokensFrom(
    outcome: Outcome,
    success: readonly number[],
    refusal: (status: number) => CiatecApiFailure | undefined,
  ): CiatecApiResult<CiatecTokens> {
    if (!outcome) return { ok: false, reason: 'UNAVAILABLE' };
    if (success.includes(outcome.status)) {
      const parsed = tokensSchema.safeParse(outcome.body);
      return parsed.success
        ? {
            ok: true,
            value: {
              accessToken: parsed.data.accessToken,
              refreshToken: parsed.data.refreshToken,
            },
          }
        : { ok: false, reason: 'UNAVAILABLE' };
    }
    return { ok: false, reason: refusal(outcome.status) ?? 'UNAVAILABLE' };
  }

  return {
    async login(credentials) {
      const outcome = await call('POST', '/auth/login', { body: credentials });
      // 401 INVALID_CREDENTIALS; 400 and 422 refuse the input, so no account matches either.
      return tokensFrom(outcome, [200], (status) =>
        [400, 401, 422].includes(status) ? 'INVALID_CREDENTIALS' : undefined,
      );
    },

    async register(account) {
      const outcome = await call('POST', '/auth/register', { body: account });
      // E-mail and name were already validated by our contract: a 400 or 422 is the password rules.
      return tokensFrom(outcome, [200, 201], (status) => {
        if (status === 409) return 'EMAIL_IN_USE';
        if (status === 400 || status === 422) return 'WEAK_PASSWORD';
        return undefined;
      });
    },

    async me(accessToken) {
      const outcome = await call('GET', '/auth/me', { accessToken });
      if (outcome?.status !== 200) return { ok: false, reason: 'UNAVAILABLE' };
      const parsed = userSchema.safeParse(outcome.body);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, reason: 'UNAVAILABLE' };
    },

    async revokeRefreshToken(tokens) {
      const outcome = await call('POST', '/auth/logout', {
        accessToken: tokens.accessToken,
        body: { refreshToken: tokens.refreshToken },
      });
      return outcome !== undefined && outcome.status >= 200 && outcome.status < 300;
    },
  };
}

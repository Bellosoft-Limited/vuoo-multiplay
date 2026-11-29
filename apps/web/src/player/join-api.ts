import {
  httpErrorResponseSchema,
  participantJoinRequestSchema,
  participantJoinResponseSchema,
  type ErrorCode,
  type ParticipantJoinResponse,
} from '@vuoo/contracts';

// Controller join (docs/realtime-protocol.md §6.1): POST /api/v1/rooms/join, public route, no cookie. The response
// goes through the `contracts` schema; the credential comes only in the body and never goes in the URL (invariant 6).

/** Same origin: Vite (dev and preview) and the production proxy forward `/api` to the server. */
export const JOIN_PATH = '/api/v1/rooms/join';

export class JoinError extends Error {
  constructor(readonly code: ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE') {
    super(code);
    this.name = 'JoinError';
  }
}

export type JoinFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Joins the room by public code and nickname. The server decides the room, the session and the final
 * nickname; the returned nickname may carry a suffix (`Ana 2`).
 */
export async function joinRoom(
  input: { publicCode: string; nickname: string },
  fetchImpl: JoinFetch = (url, init) => fetch(url, init),
): Promise<ParticipantJoinResponse> {
  let response: Response;
  try {
    response = await fetchImpl(JOIN_PATH, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new JoinError('NETWORK_ERROR');
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = httpErrorResponseSchema.safeParse(body);
    throw new JoinError(error.success ? error.data.code : 'INTERNAL_ERROR');
  }
  const parsed = participantJoinResponseSchema.safeParse(body);
  if (!parsed.success) throw new JoinError('INVALID_RESPONSE');
  return parsed.data;
}

export type JoinFieldProblem =
  | { field: 'publicCode' }
  | { field: 'nickname'; reason: 'TOO_SHORT' | 'TOO_LONG' | 'INVALID_CHARACTERS' | 'OTHER' };

/**
 * Checks the fields before sending, with the same schema as the server (which remains the validation
 * that counts). `null` when they are valid.
 */
export function checkJoinInput(input: {
  publicCode: string;
  nickname: string;
}): JoinFieldProblem | null {
  const result = participantJoinRequestSchema.safeParse(input);
  if (result.success) return null;
  // The code takes precedence: without it there is no room, and the nickname only matters afterwards.
  const issues = result.error.issues;
  if (issues.some((issue) => issue.path[0] === 'publicCode')) return { field: 'publicCode' };
  const nickname = issues.find((issue) => issue.path[0] === 'nickname');
  const reason = nickname?.message;
  return {
    field: 'nickname',
    reason:
      reason === 'TOO_SHORT' || reason === 'TOO_LONG' || reason === 'INVALID_CHARACTERS'
        ? reason
        : 'OTHER',
  };
}

/** Public code coming from the QR Code (`?code=...`); empty if absent. Not a secret (ADR-0006). */
export function codeFromSearch(search: string): string {
  const code = new URLSearchParams(search).get('code');
  return code === null ? '' : code.trim().slice(0, 32);
}

import { z } from 'zod';

function isBareOrigin(url: string): boolean {
  return URL.canParse(url) && new URL(url).origin === url;
}

function isLocalHost(url: string): boolean {
  return ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
}

/**
 * This machine or a private IPv4 address of the local network (10/8, 172.16/12, 192.168/16): phones on the same
 * Wi-Fi reach a local deployment through the machine's LAN address. Local target only.
 */
function isLocalNetworkHost(url: string): boolean {
  if (isLocalHost(url)) return true;
  const octets = new URL(url).hostname.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return false;
  const [a, b] = octets as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Comma-separated list of origins; each one without a path, e.g. `https://admin.exemplo.com`. */
const originListSchema = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url().refine(isBareOrigin, 'origin without path')));

const baseConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Initial realtime parameters (ADR-0002), configurable after measurement.
  REALTIME_AUTH_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  REALTIME_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().default(15_000),
  REALTIME_HEARTBEAT_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  REALTIME_RESUME_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  REALTIME_DEDUP_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  // Cap on memorized responses for deduplication, per room (memory defense).
  REALTIME_DEDUP_MAX_ENTRIES: z.coerce.number().int().positive().default(20_000),
  REALTIME_RATE_LIMIT_PER_SECOND: z.coerce.number().positive().default(10),
  REALTIME_RATE_LIMIT_BURST: z.coerce.number().int().positive().default(20),
  REALTIME_MAX_MESSAGE_BYTES: z.coerce.number().int().positive().default(16_384),
  REALTIME_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(1_048_576),
  // Authentications refused with unknown credential, per IP per minute (QA-X05). Only the
  // refusals count: a mass reconnection behind the same Wi-Fi is not blocked.
  REALTIME_AUTH_FAILURES_PER_MINUTE: z.coerce.number().int().positive().default(30),
  // Validity of the Admin credential for realtime, single use (ADR-0004).
  REALTIME_ADMIN_CREDENTIAL_TTL_MS: z.coerce.number().int().positive().default(60_000),
  // Participant joins per IP per minute. At an event many phones
  // share the Wi-Fi or carrier IP; adjust after measurement.
  JOIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
  // Open session expiry (ADR-0006): maximum age and check interval.
  ROOM_SESSION_MAX_AGE_MS: z.coerce.number().int().positive().default(86_400_000),
  ROOM_SESSION_EXPIRY_CHECK_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  // Base of the Controller app in the join URL and in the QR Code. Defaults to PUBLIC_ORIGIN.
  PUBLIC_CONTROLLER_URL: z.url({ protocol: /^https?$/ }).optional(),
  // Origins accepted in administrative operations that change state, comma-separated.
  ADMIN_ALLOWED_ORIGINS: originListSchema.optional(),
  // Browser origins accepted on the realtime upgrade: Admin, Display and Controller apps.
  REALTIME_ALLOWED_ORIGINS: originListSchema.optional(),
  // Single public origin of the deployment (ADR-0013), e.g. `https://multiplay-game.ciatec.org`.
  // The join URL and both origin lists default to it. Required in production.
  PUBLIC_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine(isBareOrigin, 'origin without path')
    .optional(),
  // Base URL of the CIATEC API used for sign-in (ADR-0005). Local environments use the production API.
  CIATEC_API_URL: z.url({ protocol: /^https?$/ }).default('https://api.ciatec.org/api/v1'),
  // `local` relaxes only what cannot hold without TLS on this machine or its Wi-Fi: an HTTP origin on localhost or
  // a private LAN address, and cookies without `Secure`.
  DEPLOY_TARGET: z.enum(['local', 'production']).default('production'),
  // Behind the reverse proxy the client address comes from `X-Forwarded-For`, which the proxy overwrites.
  TRUST_PROXY: z.stringbool().default(false),
  // Folder with the built static apps, one subfolder per mount (static-mounts.ts). Unset in development.
  STATIC_ROOT: z.string().min(1).optional(),
});

// Without the margin, the heartbeat would drop healthy connections between two pings (ADR-0002).
const configSchema = baseConfigSchema
  .refine(
    (config) => config.REALTIME_HEARTBEAT_TIMEOUT_MS > config.REALTIME_HEARTBEAT_INTERVAL_MS,
    {
      path: ['REALTIME_HEARTBEAT_TIMEOUT_MS'],
      message: 'the heartbeat timeout must be greater than the interval',
    },
  )
  // In production a QR Code pointing to localhost, or origins that do not match the proxy, would fail
  // silently: every problem is reported at once, before the server listens.
  .superRefine((config, ctx) => {
    if (config.NODE_ENV !== 'production') return;
    const fail = (name: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [name], message });
    };
    if (config.PUBLIC_ORIGIN === undefined) fail('PUBLIC_ORIGIN', 'required in production');
    const local = config.DEPLOY_TARGET === 'local';
    // The URL goes into the printed QR Code: HTTPS only (HTTP on localhost or a LAN address for the local target),
    // without credentials, query or fragment.
    const urls = {
      PUBLIC_ORIGIN: config.PUBLIC_ORIGIN,
      PUBLIC_CONTROLLER_URL: config.PUBLIC_CONTROLLER_URL,
    };
    // Users' CIATEC passwords travel to this URL: never in clear text (HTTP only for localhost on the local target).
    const apiUrl = new URL(config.CIATEC_API_URL);
    if (apiUrl.protocol !== 'https:' && !(local && isLocalHost(config.CIATEC_API_URL))) {
      fail('CIATEC_API_URL', 'HTTPS URL');
    }
    for (const [name, value] of Object.entries(urls)) {
      if (value === undefined) continue;
      const url = new URL(value);
      const secure = url.protocol === 'https:' || (local && isLocalNetworkHost(value));
      if (!secure || url.username || url.password || url.search || url.hash) {
        fail(name, 'HTTPS URL without credentials, query or fragment');
      }
    }
  });

export type Config = z.infer<typeof configSchema>;

const DEVELOPMENT_SERVER_SETTINGS = {
  // The web app is also the player's join URL (ADR-0009).
  publicControllerUrl: 'http://localhost:5173',
  allowedOrigins: ['http://localhost:5173'],
  // Web and Display on the Vite development servers.
  realtimeAllowedOrigins: ['http://localhost:5173', 'http://localhost:5174'],
};

/**
 * Configuration used only by the HTTP server. `loadConfig` already refused a production environment
 * without `PUBLIC_ORIGIN`; the three settings default to it and each variable overrides its own setting.
 * Without `PUBLIC_ORIGIN` outside production, the development defaults apply.
 */
export function serverSettingsFrom(config: Config): ServerSettings {
  const origin = config.PUBLIC_ORIGIN;
  return {
    publicControllerUrl:
      config.PUBLIC_CONTROLLER_URL ?? origin ?? DEVELOPMENT_SERVER_SETTINGS.publicControllerUrl,
    allowedOrigins:
      config.ADMIN_ALLOWED_ORIGINS ??
      (origin === undefined ? DEVELOPMENT_SERVER_SETTINGS.allowedOrigins : [origin]),
    realtimeAllowedOrigins:
      config.REALTIME_ALLOWED_ORIGINS ??
      (origin === undefined ? DEVELOPMENT_SERVER_SETTINGS.realtimeAllowedOrigins : [origin]),
  };
}

export interface ServerSettings {
  publicControllerUrl: string;
  allowedOrigins: string[];
  realtimeAllowedOrigins: string[];
}

/** Converts the validated configuration into the realtime gateway options. */
export function realtimeOptionsFrom(config: Config, settings: ServerSettings) {
  return {
    allowedOrigins: settings.realtimeAllowedOrigins,
    authTimeoutMs: config.REALTIME_AUTH_TIMEOUT_MS,
    heartbeatIntervalMs: config.REALTIME_HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs: config.REALTIME_HEARTBEAT_TIMEOUT_MS,
    resumeWindowMs: config.REALTIME_RESUME_WINDOW_MS,
    dedupWindowMs: config.REALTIME_DEDUP_WINDOW_MS,
    dedupMaxEntries: config.REALTIME_DEDUP_MAX_ENTRIES,
    rateLimitPerSecond: config.REALTIME_RATE_LIMIT_PER_SECOND,
    rateLimitBurst: config.REALTIME_RATE_LIMIT_BURST,
    maxMessageBytes: config.REALTIME_MAX_MESSAGE_BYTES,
    maxBufferedBytes: config.REALTIME_MAX_BUFFERED_BYTES,
    authFailuresPerMinute: config.REALTIME_AUTH_FAILURES_PER_MINUTE,
    trustProxy: config.TRUST_PROXY,
  };
}

export class InvalidConfigError extends Error {
  constructor(
    readonly fields: string[],
    readonly missing: string[] = [],
  ) {
    const invalid = fields.filter((field) => !missing.includes(field));
    const parts = [
      missing.length > 0 ? `missing: ${missing.join(', ')}` : '',
      invalid.length > 0 ? `invalid: ${invalid.join(', ')}` : '',
    ].filter(Boolean);
    super(`Invalid configuration in the variables (${parts.join('; ')})`);
    this.name = 'InvalidConfigError';
  }
}

/**
 * Validates the environment variables at startup (docs/stack.md §5).
 * The error cites only the variable names, never the values, which may contain secrets.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    // Refinements do not run while a field is invalid: report the production requirement in the same list.
    if (
      env['NODE_ENV'] === 'production' &&
      !fields.includes('PUBLIC_ORIGIN') &&
      env['PUBLIC_ORIGIN'] === undefined
    ) {
      fields.push('PUBLIC_ORIGIN');
    }
    throw new InvalidConfigError(
      fields,
      fields.filter((field) => env[field] === undefined),
    );
  }
  return result.data;
}

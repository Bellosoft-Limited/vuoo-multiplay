import { describe, expect, it } from 'vitest';
import {
  InvalidConfigError,
  loadConfig,
  realtimeOptionsFrom,
  serverSettingsFrom,
} from './config.js';

const validEnv = { DATABASE_URL: 'postgres://user:secret@localhost:5432/vuoo' };

describe('loadConfig', () => {
  it('applies default values', () => {
    expect(loadConfig(validEnv)).toMatchObject({ PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info' });
  });

  it('expires open sessions after 24 h, checking every minute (ADR-0006)', () => {
    expect(loadConfig(validEnv)).toMatchObject({
      ROOM_SESSION_MAX_AGE_MS: 86_400_000,
      ROOM_SESSION_EXPIRY_CHECK_INTERVAL_MS: 60_000,
    });
  });

  it('rejects configuration without DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(InvalidConfigError);
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ ...validEnv, PORT: '99999' })).toThrow(/PORT/);
  });

  it('reads the comma-separated list of administrative origins', () => {
    const config = loadConfig({
      ...validEnv,
      ADMIN_ALLOWED_ORIGINS: 'https://admin.exemplo.com, http://localhost:5173',
    });
    expect(config.ADMIN_ALLOWED_ORIGINS).toEqual([
      'https://admin.exemplo.com',
      'http://localhost:5173',
    ]);
  });

  it.each(['https://admin.exemplo.com/painel', 'nao-e-url', 'https://admin.exemplo.com/'])(
    'rejects administrative origin that is not a bare origin (%s)',
    (origin) => {
      expect(() => loadConfig({ ...validEnv, ADMIN_ALLOWED_ORIGINS: origin })).toThrow(
        /ADMIN_ALLOWED_ORIGINS/,
      );
    },
  );

  it('exige timeout do heartbeat maior que o intervalo', () => {
    expect(() =>
      loadConfig({
        ...validEnv,
        REALTIME_HEARTBEAT_INTERVAL_MS: '15000',
        REALTIME_HEARTBEAT_TIMEOUT_MS: '15000',
      }),
    ).toThrow(/REALTIME_HEARTBEAT_TIMEOUT_MS/);
    expect(
      loadConfig({
        ...validEnv,
        REALTIME_HEARTBEAT_INTERVAL_MS: '10000',
        REALTIME_HEARTBEAT_TIMEOUT_MS: '25000',
      }),
    ).toMatchObject({
      REALTIME_HEARTBEAT_INTERVAL_MS: 10_000,
      REALTIME_HEARTBEAT_TIMEOUT_MS: 25_000,
    });
  });

  it('applies the initial realtime values of ADR-0002 and docs/realtime-protocol.md §14', () => {
    const config = loadConfig(validEnv);
    expect(realtimeOptionsFrom(config, serverSettingsFrom(config))).toMatchObject({
      heartbeatIntervalMs: 15_000,
      heartbeatTimeoutMs: 30_000,
      dedupWindowMs: 60_000,
      dedupMaxEntries: 20_000,
      rateLimitPerSecond: 10,
      rateLimitBurst: 20,
      maxMessageBytes: 16_384,
      allowedOrigins: ['http://localhost:5173', 'http://localhost:5174'],
    });
  });

  it('reads the origins accepted in realtime and rejects an origin with a path', () => {
    expect(
      loadConfig({
        ...validEnv,
        REALTIME_ALLOWED_ORIGINS: 'https://telao.exemplo.com,https://play.exemplo.com',
      }).REALTIME_ALLOWED_ORIGINS,
    ).toEqual(['https://telao.exemplo.com', 'https://play.exemplo.com']);
    expect(() =>
      loadConfig({ ...validEnv, REALTIME_ALLOWED_ORIGINS: 'https://play.exemplo.com/entrar' }),
    ).toThrow(/REALTIME_ALLOWED_ORIGINS/);
  });

  it('does not expose the values of the variables in the error', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://user:secret@localhost/db' })).toThrow(
      /^(?!.*secret).*DATABASE_URL/,
    );
  });
});

describe('serverSettingsFrom', () => {
  it('uses the development defaults outside production', () => {
    expect(serverSettingsFrom(loadConfig(validEnv))).toEqual({
      publicControllerUrl: 'http://localhost:5173',
      allowedOrigins: ['http://localhost:5173'],
      realtimeAllowedOrigins: ['http://localhost:5173', 'http://localhost:5174'],
    });
  });

  it('derives every setting from PUBLIC_ORIGIN', () => {
    const config = loadConfig({
      ...validEnv,
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://multiplay-game.ciatec.org',
    });
    expect(serverSettingsFrom(config)).toEqual({
      publicControllerUrl: 'https://multiplay-game.ciatec.org',
      allowedOrigins: ['https://multiplay-game.ciatec.org'],
      realtimeAllowedOrigins: ['https://multiplay-game.ciatec.org'],
    });
  });

  it('lets explicit variables override the settings derived from PUBLIC_ORIGIN', () => {
    const config = loadConfig({
      ...validEnv,
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://play.exemplo.com',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.exemplo.com',
      REALTIME_ALLOWED_ORIGINS: 'https://admin.exemplo.com,https://play.exemplo.com',
    });
    expect(serverSettingsFrom(config)).toEqual({
      publicControllerUrl: 'https://play.exemplo.com',
      allowedOrigins: ['https://admin.exemplo.com'],
      realtimeAllowedOrigins: ['https://admin.exemplo.com', 'https://play.exemplo.com'],
    });
  });

  it('defaults the CIATEC API URL and reads the deployment switches', () => {
    expect(loadConfig(validEnv)).toMatchObject({
      CIATEC_API_URL: 'https://api.ciatec.org/api/v1',
      DEPLOY_TARGET: 'production',
      TRUST_PROXY: false,
    });
    expect(loadConfig({ ...validEnv, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
  });
});

describe('production validation', () => {
  const production = { ...validEnv, NODE_ENV: 'production' };

  it('lists every missing or invalid variable at once, without values', () => {
    let error: unknown;
    try {
      loadConfig({ ...production, PUBLIC_CONTROLLER_URL: 'http://x.com' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidConfigError);
    const { message, missing } = error as InvalidConfigError;
    expect(missing).toEqual(['PUBLIC_ORIGIN']);
    expect(message).toMatch(/missing: PUBLIC_ORIGIN; invalid: PUBLIC_CONTROLLER_URL/);
    expect(message).not.toContain('x.com');
  });

  it('reports PUBLIC_ORIGIN together with other failures', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(
      /missing: DATABASE_URL, PUBLIC_ORIGIN/,
    );
  });

  it.each([
    ['without TLS', 'http://play.exemplo.com'],
    ['with user and password', 'https://u:pass@play.exemplo.com'],
  ])('rejects PUBLIC_ORIGIN %s (goes into the QR Code)', (_case, url) => {
    expect(() => loadConfig({ ...production, PUBLIC_ORIGIN: url })).toThrow(/PUBLIC_ORIGIN/);
  });

  it.each([
    ['without TLS', 'http://play.exemplo.com'],
    ['with query', 'https://play.exemplo.com/?x=1'],
    ['with fragment', 'https://play.exemplo.com/#y'],
  ])('rejects PUBLIC_CONTROLLER_URL %s', (_case, url) => {
    expect(() =>
      loadConfig({
        ...production,
        PUBLIC_ORIGIN: 'https://play.exemplo.com',
        PUBLIC_CONTROLLER_URL: url,
      }),
    ).toThrow(/PUBLIC_CONTROLLER_URL/);
  });

  it.each([['http://api.ciatec.org/api/v1'], ['http://localhost:4000/api/v1']])(
    'rejects CIATEC_API_URL %s in production: passwords would travel in clear text',
    (url) => {
      expect(() =>
        loadConfig({
          ...production,
          PUBLIC_ORIGIN: 'https://play.exemplo.com',
          CIATEC_API_URL: url,
        }),
      ).toThrow(/CIATEC_API_URL/);
    },
  );

  it('accepts an HTTP CIATEC_API_URL on localhost only for the local deploy target', () => {
    const env = {
      ...production,
      PUBLIC_ORIGIN: 'http://localhost:8080',
      CIATEC_API_URL: 'http://localhost:4000/api/v1',
    };
    expect(() => loadConfig(env)).toThrow(/CIATEC_API_URL/);
    expect(() => loadConfig({ ...env, DEPLOY_TARGET: 'local' })).not.toThrow();
    expect(() =>
      loadConfig({ ...env, DEPLOY_TARGET: 'local', CIATEC_API_URL: 'http://api.ciatec.org/x' }),
    ).toThrow(/CIATEC_API_URL/);
  });

  it('accepts HTTP on localhost or a private LAN address only for the local deploy target', () => {
    const env = { ...production, PUBLIC_ORIGIN: 'http://localhost:8080' };
    expect(() => loadConfig(env)).toThrow(/PUBLIC_ORIGIN/);
    expect(loadConfig({ ...env, DEPLOY_TARGET: 'local' }).PUBLIC_ORIGIN).toBe(
      'http://localhost:8080',
    );
    expect(() =>
      loadConfig({ ...env, DEPLOY_TARGET: 'local', PUBLIC_ORIGIN: 'http://play.exemplo.com' }),
    ).toThrow(/PUBLIC_ORIGIN/);
    expect(() =>
      loadConfig({ ...env, DEPLOY_TARGET: 'local', PUBLIC_ORIGIN: 'http://8.8.8.8:8080' }),
    ).toThrow(/PUBLIC_ORIGIN/);
    for (const lan of ['http://192.168.0.131:8095', 'http://10.1.2.3:8080', 'http://172.20.0.5']) {
      expect(loadConfig({ ...env, DEPLOY_TARGET: 'local', PUBLIC_ORIGIN: lan }).PUBLIC_ORIGIN).toBe(
        lan,
      );
      expect(() => loadConfig({ ...env, PUBLIC_ORIGIN: lan })).toThrow(/PUBLIC_ORIGIN/);
    }
    expect(() =>
      loadConfig({ ...env, DEPLOY_TARGET: 'local', PUBLIC_ORIGIN: 'http://172.32.0.1' }),
    ).toThrow(/PUBLIC_ORIGIN/);
  });
});

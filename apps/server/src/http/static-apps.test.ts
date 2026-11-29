import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { testAppDependencies } from '../application/test-support.js';
import { STATIC_MOUNTS } from './static-mounts.js';

let root: string;
let app: FastifyInstance;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vuoo-static-'));
  for (const dir of ['web', 'display']) {
    mkdirSync(path.join(root, dir, 'assets'), { recursive: true });
    writeFileSync(path.join(root, dir, 'index.html'), `<html>${dir}</html>`);
    writeFileSync(path.join(root, dir, 'assets', 'app-abc.js'), `// ${dir}`);
    writeFileSync(path.join(root, dir, 'favicon.ico'), 'icon');
  }
  writeFileSync(path.join(root, 'secret.txt'), 'outside the apps');
  app = buildApp(testAppDependencies({ staticApps: { root, mounts: STATIC_MOUNTS } }));
});

afterAll(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe('static apps', () => {
  it.each([
    ['/', 'web'],
    ['/join', 'web'],
    ['/rooms/1', 'web'],
    ['/experiences/vuoo.typeshot', 'web'],
    ['/display', 'display'],
    ['/display/', 'display'],
  ])('serves the index of the matching app at %s', async (url, app_) => {
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.body).toBe(`<html>${app_}</html>`);
  });

  it('serves hashed bundles as immutable', async () => {
    const response = await app.inject({ method: 'GET', url: '/display/assets/app-abc.js' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('immutable');
    expect(response.body).toBe('// display');
  });

  it('does not mark files outside assets/ as immutable: they keep their name when they change', async () => {
    const response = await app.inject({ method: 'GET', url: '/display/favicon.ico' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-cache');
  });

  it('forbids framing and sends no referrer', async () => {
    for (const url of ['/rooms/1', '/assets/app-abc.js']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.headers['content-security-policy']).toBe("frame-ancestors 'none'");
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('answers 404 for a missing file with a known extension and for unknown API paths', async () => {
    expect((await app.inject({ method: 'GET', url: '/assets/missing.js' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/missing.png' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/unknown' })).statusCode).toBe(404);
  });

  it('never serves files outside the app folder', async () => {
    for (const url of [
      '/display/../secret.txt',
      '/display/%2e%2e/secret.txt',
      '/%2e%2e/secret.txt',
    ]) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.body).not.toContain('outside the apps');
    }
  });

  it('does not intercept non-GET methods', async () => {
    expect((await app.inject({ method: 'POST', url: '/' })).statusCode).toBe(404);
  });
});

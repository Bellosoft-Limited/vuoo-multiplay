import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface StaticMount {
  /** URL prefix, `/` or `/name` without a trailing slash. */
  prefix: string;
  /** Subfolder of the static root holding the built app. */
  dir: string;
}

export interface StaticApps {
  root: string;
  mounts: readonly StaticMount[];
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** Paths owned by the API and the realtime gateway never fall through to an app. */
const RESERVED = /^\/(api|realtime)(\/|$)/;

function mountFor(pathname: string, mounts: readonly StaticMount[]) {
  return [...mounts]
    .sort((a, b) => b.prefix.length - a.prefix.length)
    .find(
      ({ prefix }) => prefix === '/' || pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
}

async function fileIfExists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * Serves the built apps with a single-page fallback to `index.html` for paths that do not end in a known file
 * extension (route parameters may hold dots, e.g. `/experiences/vuoo.typeshot`).
 * Returns `false` when the request is not for a static file, so the caller answers 404.
 */
export function createStaticHandler(apps: StaticApps) {
  const root = path.resolve(apps.root);
  return async (request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    } catch {
      return false;
    }
    if (RESERVED.test(pathname) || pathname.includes('\0')) return false;
    const mount = mountFor(pathname, apps.mounts);
    if (!mount) return false;

    const appDir = path.join(root, mount.dir);
    const relative = mount.prefix === '/' ? pathname : pathname.slice(mount.prefix.length);
    let file = path.join(appDir, relative);
    // Traversal guard: the resolved file must stay inside the app folder.
    if (file !== appDir && !file.startsWith(appDir + path.sep)) return false;

    const isAsset = path.extname(relative) in CONTENT_TYPES;
    if (!(await fileIfExists(file))) {
      if (isAsset) return false;
      file = path.join(appDir, 'index.html');
      if (!(await fileIfExists(file))) return false;
    }

    const immutable = relative.startsWith('/assets/') && path.basename(file) !== 'index.html';
    void reply
      .header('Content-Type', CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream')
      // Vite names what it emits under assets/ with a content hash: those never change under the same URL.
      // Files copied as they are from public/ (icons, manifest) keep their name when they change.
      .header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      .header('X-Content-Type-Options', 'nosniff')
      // No page of the apps may be framed: the host panel uses the cookie session (clickjacking).
      .header('Content-Security-Policy', "frame-ancestors 'none'")
      .header('X-Frame-Options', 'DENY')
      .header('Referrer-Policy', 'no-referrer')
      .send(request.method === 'HEAD' ? undefined : createReadStream(file));
    return true;
  };
}

import type { StaticMount } from './static-apps.js';

/**
 * Where each built web app is served (ADR-0013, ADR-0009). `dir` is a subfolder of `STATIC_ROOT`; the Vite
 * `base` of each app must equal its `prefix`. Longest prefix wins, so `/` is the fallback: `apps/web` serves
 * sign-in, the menu, the host panel and the player screen (the join URL is `/?code=`).
 */
export const STATIC_MOUNTS: readonly StaticMount[] = [
  { prefix: '/display', dir: 'display' },
  { prefix: '/', dir: 'web' },
];
